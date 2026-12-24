import { describe, expect, it } from 'vitest'
import {
  applyWithAnswers,
  choose,
  chooseAtMostOne,
  defineStrategy,
  defineTrap,
  defineUnit,
  discardTrapZoneCard,
  drawCards,
  emptyDuelState,
  instantiate,
  legalActions,
  perspectiveOf,
  placeInZone,
  putOnSquare,
  randomFromSeed,
} from '@revolution/engine'
import type { Card, CardInstance, DuelState, DuelView, Player, PlayerZone, Square } from '@revolution/engine'
import { actionViewOf, choiceViewOf } from './player.js'
import { probeEffect, probeEffectRun } from './probe.js'
import { scoredCpu } from './scored-cpu.js'

/**
 * CPU が、見えていない情報を使わずに見積もるか（ADR-0060・ADR-0086、#386）。
 *
 * 相手の手札、山札の並び、相手がトラップゾーンに伏せたカードは非公開情報である（総合ルール 第2部 第23章
 * 2-1）。自分がトラップゾーンに伏せたカードの表側は、自分にはいつでも見える。盤面は架空のカードで
 * 組み立てる（ADR-0002）。
 */

function unit(name: string, bp: number, sp: number): Card {
  return defineUnit({ name: `テスト・${name}`, level: 0, bp, sp, moveIcon: ['上'] })
}

function at(row: number, column: number): Square {
  return { row, column } as Square
}

function withZone(state: DuelState, player: Player, zone: PlayerZone, cards: readonly CardInstance[]): DuelState {
  return {
    ...state,
    zones: { ...state.zones, [player]: { ...state.zones[player], [zone]: [...state.zones[player][zone], ...cards] } },
  }
}

/** 先攻のメインフェイズで、先攻が優先権を持っている盤面。山札の並びは渡されたものにする。 */
function scene(libraries: Readonly<Record<Player, readonly Card[]>>): DuelState {
  const library = (player: Player): readonly CardInstance[] =>
    libraries[player].map((card, index) => instantiate({ id: `${player}-山札${index}`, card, owner: player }))
  const state = withZone(withZone(emptyDuelState(), '先攻', '山札', library('先攻')), '後攻', '山札', library('後攻'))
  return { ...state, turn: { ...state.turn, number: 3, active: '先攻', priority: '先攻', phase: 'メインフェイズ', passedBy: undefined } }
}

const filler = unit('山札', 1000, 0)
const realTrap = defineTrap({ name: 'テスト・本物のトラップ', level: 1, triggerIcon: { kind: 'プラン' } })
const anotherTrap = defineTrap({ name: 'テスト・捨札のトラップ', level: 1, triggerIcon: { kind: '捨札' } })

/** 「トラップを 1 枚選び、捨札に置く。それが本物のトラップなら、自分の捨札にあるトラップを 1 枚まで選び、手札に加える」。 */
const disarming = defineStrategy({
  name: 'テスト・トラップを捨札に置く',
  level: 0,
  effect: function* (duel) {
    const trap = yield* choose(duel.trapZone())
    if (trap === undefined) return

    const discarded = yield* discardTrapZoneCard(trap)
    if (discarded?.type !== 'トラップ') return

    const target = yield* chooseAtMostOne(duel.discardPile().filter((each) => each.card.type === 'トラップ'))
    if (target !== undefined) yield* placeInZone(target, '手札に加える')
  },
})

const plain = scene({ 先攻: Array.from({ length: 20 }, () => filler), 後攻: Array.from({ length: 20 }, () => filler) })

function settingOf(state: DuelState) {
  return { perspective: perspectiveOf(state, '先攻'), controller: '先攻' } as const
}

/**
 * トラップ以外のカードも、トラップとしてトラップゾーンに置ける。置かれている間は「トラップ」と呼ばれるが、
 * 本物のトラップではない（総合ルール 第2部 第20章 3-5）。
 */
describe('捨札に置いたトラップゾーンのカードが、本物のトラップだったかで続きが分かれる効果', () => {
  const withOwnDiscarded = withZone(plain, '先攻', '捨札', [instantiate({ id: '捨札のトラップ', card: anotherTrap, owner: '先攻' })])
  const setBy = (state: DuelState, player: Player, card: Card): DuelState =>
    withZone(state, player, 'トラップゾーン', [instantiate({ id: `${player}が伏せたカード`, card, owner: player })])

  it('自分が伏せた本物のトラップを捨札に置くなら、続きの、捨札のトラップを手札に加える分が点数に入る', () => {
    const real = probeEffectRun(settingOf(setBy(withOwnDiscarded, '先攻', realTrap)), disarming.effect)
    const bluff = probeEffectRun(settingOf(setBy(withOwnDiscarded, '先攻', filler)), disarming.effect)

    expect(real?.instructions.map((each) => each.kind)).toEqual(['トラップゾーンのカードを捨札に置く', 'ゾーンへ置く'])
    expect(bluff?.instructions.map((each) => each.kind)).toEqual(['トラップゾーンのカードを捨札に置く'])
    expect(real?.score ?? NaN).toBeGreaterThan(bluff?.score ?? NaN)
  })

  it('自分の捨札にトラップが無ければ、自分が伏せた本物のトラップを捨札に置いても、続きの点数は入らない', () => {
    const withTarget = probeEffect(settingOf(setBy(withOwnDiscarded, '先攻', realTrap)), disarming.effect)
    const withoutTarget = probeEffect(settingOf(setBy(plain, '先攻', realTrap)), disarming.effect)

    expect(withTarget ?? NaN).toBeGreaterThan(withoutTarget ?? NaN)
  })

  // 相手が伏せたカードの中身は見えない。本物のトラップである見込みで、続きの点数を割り引いて足す。
  it('相手が伏せたカードを捨札に置くなら、続きの点数を、本物のトラップである見込みの分だけ足す', () => {
    const withTarget = probeEffect(settingOf(setBy(withOwnDiscarded, '後攻', realTrap)), disarming.effect) ?? NaN
    const withoutTarget = probeEffect(settingOf(setBy(plain, '後攻', realTrap)), disarming.effect) ?? NaN
    // 続きの点数そのもの。自分が伏せた本物のトラップなら、見込みで割り引かずに入る。
    const whole =
      (probeEffect(settingOf(setBy(withOwnDiscarded, '先攻', realTrap)), disarming.effect) ?? NaN) -
      (probeEffect(settingOf(setBy(plain, '先攻', realTrap)), disarming.effect) ?? NaN)

    expect(whole).toBeGreaterThan(0)
    expect(withTarget - withoutTarget).toBeGreaterThan(0)
    expect(withTarget - withoutTarget).toBeLessThan(whole)
  })

  // エンジンは、トラップ以外のカードを置いた時にも、その表記を効果に返す。何も返さないのは、命令が実行
  // されなかった時だけである。本物でなかった場合の続きも、見込みの分だけ点数に入る。
  it('本物のトラップでなかった時に続きがある効果は、相手が伏せたカードなら、その続きも見込みの分だけ足す', () => {
    const drawingOnBluff = function* (duel: DuelView) {
      const [trap] = duel.trapZone()
      if (trap === undefined) return

      const discarded = yield* discardTrapZoneCard(trap)
      if (discarded !== undefined && discarded.type !== 'トラップ') yield* drawCards(duel.controller, 1)
    }
    const discardingOnly = function* (duel: DuelView) {
      const [trap] = duel.trapZone()
      if (trap !== undefined) yield* discardTrapZoneCard(trap)
    }
    const setting = settingOf(setBy(plain, '後攻', realTrap))
    const drawing = probeEffect(settingOf(plain), function* (duel) {
      yield* drawCards(duel.controller, 1)
    }) ?? NaN

    const extra = (probeEffect(setting, drawingOnBluff) ?? NaN) - (probeEffect(setting, discardingOnly) ?? NaN)
    expect(extra).toBeGreaterThan(0)
    expect(extra).toBeLessThan(drawing)
  })

  it('相手が伏せたカードが本物のトラップでも、そうでなくても、点数は同じ', () => {
    const real = probeEffect(settingOf(setBy(withOwnDiscarded, '後攻', realTrap)), disarming.effect)
    const bluff = probeEffect(settingOf(setBy(withOwnDiscarded, '後攻', filler)), disarming.effect)

    expect(real).toBeDefined()
    expect(real).toBe(bluff)
  })

  it('自分と相手の両方が伏せていれば、相手が伏せたカードを選ぶ', () => {
    const both = setBy(setBy(withZone(withOwnDiscarded, '先攻', '手札', [instantiate({ id: 's', card: disarming, owner: '先攻' })]), '先攻', realTrap), '後攻', filler)
    const play = legalActions(both).find((action) => action.kind === 'カードをプレイする')
    if (play === undefined) throw new Error('ストラテジーをプレイできるはずだった')
    const progress = applyWithAnswers(both, play, [])
    if (progress.kind !== '選んでほしい') throw new Error('トラップを選ばせるはずだった')

    for (let seed = 0; seed < 20; seed += 1) {
      const { answer } = scoredCpu.answer(choiceViewOf(progress.board, progress.choice), randomFromSeed(seed))
      const candidate = typeof answer === 'number' ? progress.choice.candidates[answer] : undefined
      expect(candidate).toMatchObject({ kind: '見えていない', at: { player: '後攻', zone: 'トラップゾーン' } })
    }
  })
})

describe('相手の見えない情報だけが異なる 2 つの盤面', () => {
  const strong = unit('強い', 5000, 1000)
  const weak = unit('弱い', 2000, 1000)
  const still = defineUnit({ name: 'テスト・動けないユニット', level: 0, bp: 3000, sp: 1000, moveIcon: [] })

  /**
   * 相手の手札・山札の並び・相手が伏せたカードを渡して、それ以外は同じ盤面を作成する。
   *
   * 先攻が選べる得な手は、手札のストラテジーを使うことだけにしてある。自分と相手の両方がトラップゾーンに
   * カードを伏せているので、使えば、どちらを捨札に置くかを選ぶことになる。
   */
  function board(hidden: {
    readonly hand: readonly Card[]
    readonly library: readonly Card[]
    readonly set: Card
  }): DuelState {
    let state = scene({ 先攻: Array.from({ length: 20 }, () => filler), 後攻: hidden.library })
    state = withZone(state, '後攻', '手札', hidden.hand.map((card, index) => instantiate({ id: `相手の手札${index}`, card, owner: '後攻' })))
    state = withZone(state, '後攻', 'トラップゾーン', [instantiate({ id: '相手が伏せたカード', card: hidden.set, owner: '後攻' })])
    state = withZone(state, '先攻', 'トラップゾーン', [instantiate({ id: '自分が伏せたカード', card: realTrap, owner: '先攻' })])
    state = withZone(state, '先攻', '手札', [instantiate({ id: 's', card: disarming, owner: '先攻' })])
    state = withZone(state, '先攻', '捨札', [instantiate({ id: '捨札のトラップ', card: anotherTrap, owner: '先攻' })])
    state = putOnSquare(state, at(0, 0), instantiate({ id: 'a', card: still, owner: '先攻' }))
    return putOnSquare(state, at(2, 2), instantiate({ id: 'x', card: still, owner: '後攻' }))
  }

  const one = board({ hand: [strong, strong], library: [...Array.from({ length: 10 }, () => strong), ...Array.from({ length: 10 }, () => weak)], set: realTrap })
  const other = board({ hand: [weak, realTrap], library: [...Array.from({ length: 10 }, () => weak), ...Array.from({ length: 10 }, () => strong)], set: weak })

  /** その盤面で、手札のストラテジーを使った時に聞かれる、どのトラップを捨札に置くかの選択。 */
  function asked(state: DuelState) {
    const play = legalActions(state).find((action) => action.kind === 'カードをプレイする')
    if (play === undefined) throw new Error('ストラテジーをプレイできるはずだった')
    const progress = applyWithAnswers(state, play, [])
    if (progress.kind !== '選んでほしい') throw new Error('トラップを選ばせるはずだった')
    return { play, view: choiceViewOf(progress.board, progress.choice) }
  }

  it('CPU に渡すものは同じである', () => {
    expect(actionViewOf(one, '先攻')).toEqual(actionViewOf(other, '先攻'))
    expect(asked(one).view).toEqual(asked(other).view)
  })

  it('CPU は、どちらの盤面でも、手札のストラテジーを使う手を選ぶ', () => {
    for (let seed = 0; seed < 10; seed += 1) {
      const first = scoredCpu.pickAction(actionViewOf(one, '先攻'), randomFromSeed(seed))?.action
      const second = scoredCpu.pickAction(actionViewOf(other, '先攻'), randomFromSeed(seed))?.action

      expect(first).toEqual(asked(one).play)
      expect(second).toEqual(first)
    }
  })

  // 相手が伏せたカードを捨札に置くと、その中身が公開される。比べるのは、公開される前に選ぶ答えまでである。
  it('CPU は、どちらの盤面でも、相手が伏せたカードを捨札に置くと答える', () => {
    for (let seed = 0; seed < 10; seed += 1) {
      const first = scoredCpu.answer(asked(one).view, randomFromSeed(seed)).answer
      const second = scoredCpu.answer(asked(other).view, randomFromSeed(seed)).answer

      expect(typeof first === 'number' ? asked(one).view.choice.candidates[first] : undefined).toMatchObject({
        kind: '見えていない',
        at: { player: '後攻', zone: 'トラップゾーン' },
      })
      expect(second).toEqual(first)
    }
  })
})

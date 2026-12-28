import { describe, expect, it } from 'vitest'
import {
  BATTLE_SPACE,
  activatedAbility,
  applyWithAnswers,
  areaOf,
  bpPlus,
  choose,
  chooseAtMostOne,
  chooseSeveral,
  createContinuousEffect,
  damagePlayer,
  defineStrategy,
  defineUnit,
  destroy,
  emptyDuelState,
  freeze,
  grantedTriggeredAbility,
  granting,
  guts,
  indexOfSquare,
  instantiate,
  legalActions,
  perspectiveOf,
  placeOnSquare,
  putOnSquare,
  randomFromSeed,
  release,
  replacingMoveDirection,
  swapSquares,
} from '@revolution/engine'
import type {
  Card,
  CardInstance,
  ChoiceAnswer,
  DuelState,
  DuelView,
  Effect,
  LegalAction,
  Phase,
  Player,
  PlayerZone,
  Square,
  UnitCard,
  WireCandidate,
} from '@revolution/engine'
import { MOVE_COST } from './arrival.js'
import { actionViewOf, choiceViewOf } from './player.js'
import { keyOfWire, probeChoice, probeEffect } from './probe.js'
import { scoreForChooser, scoredCpu } from './scored-cpu.js'

/**
 * 効果でユニットを置いた先のバトルを、CPU が見積もって手を選ぶか（ADR-0086、#386）。
 *
 * 盤面は架空のカードで組み立てる（ADR-0002）。CPU に渡すのは、組み立てた完全な盤面から
 * `actionViewOf`・`choiceViewOf` を通した射影だけである（ADR-0060）。
 */

const PASS = { kind: '優先権を放棄する' } as const

/** 先攻から見た、行（row）の呼び名。先攻の味方エリアは 0 行、敵エリアは 2 行である（`board.ts` の `areaOf`）。 */
const OWN_AREA = 0
const CENTER = 1
const ENEMY_AREA = 2

/** 移動できないユニット。移動の手と比べずに、効果を使うかどうかだけを確認するために、ムーブアイコンを持たせない。 */
function unit(name: string, bp: number, sp: number): Card {
  return defineUnit({ name: `テスト・${name}`, level: 0, bp, sp, moveIcon: [] })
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

/** 先攻のターンの、そのフェイズで先攻が優先権を持っている盤面。両方の山札にカードを置いておく。 */
function sceneAt(phase: Phase): DuelState {
  const library = (player: Player): readonly CardInstance[] =>
    Array.from({ length: 20 }, (_, index) => instantiate({ id: `${player}-山札${index}`, card: unit('山札', 0, 0), owner: player }))
  const state = withZone(withZone(emptyDuelState(), '先攻', '山札', library('先攻')), '後攻', '山札', library('後攻'))
  return { ...state, turn: { ...state.turn, number: 3, active: '先攻', priority: '先攻', phase, passedBy: undefined } }
}

function onSquare(state: DuelState, square: Square, id: string, card: Card, owner: Player): DuelState {
  return putOnSquare(state, square, instantiate({ id, card, owner }))
}

function inHand(state: DuelState, id: string, card: Card): DuelState {
  return withZone(state, '先攻', '手札', [instantiate({ id, card, owner: '先攻' })])
}

function picked(state: DuelState): LegalAction | undefined {
  return scoredCpu.pickAction(actionViewOf(state, state.turn.priority), randomFromSeed(1))?.action
}

/** その手を選び、効果が選ばせる所に CPU が答えた候補を、答えた順に返す。 */
function chosenBy(state: DuelState, action: LegalAction, seed = 1): readonly (WireCandidate | undefined)[] {
  const answers: ChoiceAnswer[] = []
  const chosen: (WireCandidate | undefined)[] = []
  for (;;) {
    const progress = applyWithAnswers(state, action, answers)
    if (progress.kind !== '選んでほしい') return chosen

    const { answer } = scoredCpu.answer(choiceViewOf(progress.board, progress.choice), randomFromSeed(seed))
    chosen.push(typeof answer === 'number' ? progress.choice.candidates[answer] : undefined)
    answers.push(answer)
  }
}

function play(state: DuelState, id: string): LegalAction {
  const action = legalActions(state).find((each) => each.kind === 'カードをプレイする' && each.declaration.card === id)
  if (action === undefined) throw new Error(`${id} をプレイできるはずだった`)
  return action
}

/** 支配者の味方エリアのうち、自分のユニットがいないスクエア。相手のユニットがいるスクエアは含む。 */
function homeSquaresWithoutAllies(duel: DuelView): readonly Square[] {
  const taken = duel.allies().map((ally) => indexOfSquare(ally.square))
  return BATTLE_SPACE.filter((square) => areaOf(duel.controller, square) === '味方エリア' && !taken.includes(indexOfSquare(square)))
}

/** 敵がいて、自分のユニットがいないスクエア。 */
function squaresWithEnemiesOnly(duel: DuelView): readonly Square[] {
  const taken = duel.allies().map((ally) => indexOfSquare(ally.square))
  const withEnemy = duel.enemies().map((enemy) => indexOfSquare(enemy.square))
  return BATTLE_SPACE.filter((square) => withEnemy.includes(indexOfSquare(square)) && !taken.includes(indexOfSquare(square)))
}

/** 「自分の捨札にあるユニットを 1 枚選び、味方エリアにリリースして置く」。 */
const fromDiscardPile = defineStrategy({
  name: 'テスト・捨札から味方エリアに置く',
  level: 0,
  effect: function* (duel) {
    const target = yield* choose(duel.discardPile().filter((each) => each.card.type === 'ユニット'))
    if (target === undefined) return

    const square = yield* choose(homeSquaresWithoutAllies(duel))
    if (square !== undefined) yield* placeOnSquare(target, square, 'リリースして置く')
  },
})

/** 「自分のプランゾーンにあるユニットを、味方エリアにリリースして置く」。 */
const fromPlanZone = defineStrategy({
  name: 'テスト・プランゾーンから味方エリアに置く',
  level: 0,
  effect: function* (duel) {
    const [plan] = duel.planZone()
    if (plan === undefined || plan.card.type !== 'ユニット') return

    const square = yield* choose(homeSquaresWithoutAllies(duel))
    if (square !== undefined) yield* placeOnSquare(plan, square, 'リリースして置く')
  },
})

/** 「味方を 1 枚選び、敵のいるスクエアに向きを変えずに置く」。 */
const ontoEnemy = defineStrategy({
  name: 'テスト・味方を敵のいるスクエアに置く',
  level: 0,
  effect: function* (duel) {
    const ally = yield* choose(duel.allies())
    if (ally === undefined) return

    const square = yield* choose(squaresWithEnemiesOnly(duel))
    if (square !== undefined) yield* placeOnSquare(ally, square, '向きを変えずに置く')
  },
})

/**
 * 置いた先に敵がいれば、バトルが発生する（総合ルール 第3部 第11章 1）。お互いに、その時点の BP と同じ
 * ダメージを与え（同 第13章 1、第15章 1）、BP と同じかそれ以上のダメージを受けたユニットは捨札に置かれる
 * （同 第4部 第14章 4-6）。
 */
describe('スクエアの外から味方エリアに置く効果', () => {
  const strong = unit('強い', 4000, 1000)
  const weak = unit('弱い', 2000, 1000)

  function withDiscardPile(state: DuelState, cards: readonly (readonly [string, Card])[]): DuelState {
    return withZone(state, '先攻', '捨札', cards.map(([id, card]) => instantiate({ id, card, owner: '先攻' })))
  }

  it('味方エリアにいる敵に勝てるユニットが捨札にあれば、効果を使い、その敵のいるスクエアに置く', () => {
    let state = inHand(sceneAt('メインフェイズ'), 's', fromDiscardPile)
    state = withDiscardPile(state, [['p', strong], ['q', weak]])
    state = onSquare(state, at(OWN_AREA, 0), 'x', unit('入り込んだ敵', 3000, 1000), '後攻')

    expect(picked(state)).toEqual(play(state, 's'))
    for (let seed = 0; seed < 20; seed += 1) {
      expect(chosenBy(state, play(state, 's'), seed)).toEqual([
        { kind: '見えている', card: 'p' },
        { kind: 'スクエア', square: at(OWN_AREA, 0) },
      ])
    }
  })

  it('勝てるユニットが無ければ、敵のいるスクエアを避けて、空いたスクエアに置く', () => {
    let state = inHand(sceneAt('メインフェイズ'), 's', fromDiscardPile)
    state = withDiscardPile(state, [['q', weak]])
    state = onSquare(state, at(OWN_AREA, 0), 'x', unit('入り込んだ敵', 3000, 1000), '後攻')

    expect(picked(state)).toEqual(play(state, 's'))
    for (let seed = 0; seed < 20; seed += 1) {
      // 捨札のユニットは 1 枚だけなので、選ばせるのは置き先だけである。
      const [square] = chosenBy(state, play(state, 's'), seed)
      expect(square?.kind).toBe('スクエア')
      expect(square).not.toEqual({ kind: 'スクエア', square: at(OWN_AREA, 0) })
    }
  })

  it('置けるスクエアのどこでもバトルに負け、ほかの得も無ければ、効果を使わない', () => {
    let state = inHand(sceneAt('メインフェイズ'), 's', fromDiscardPile)
    state = withDiscardPile(state, [['q', weak]])
    for (const column of [0, 1, 2]) {
      state = onSquare(state, at(OWN_AREA, column), `x${column}`, unit('入り込んだ敵', 5000, 1000), '後攻')
    }

    expect(legalActions(state)).toContainEqual(play(state, 's'))
    expect(picked(state)).toEqual(PASS)
  })

  it('プランゾーンのユニットが、味方エリアにいる敵に勝てれば、効果を使い、その敵のいるスクエアに置く', () => {
    let state = inHand(sceneAt('メインフェイズ'), 's', fromPlanZone)
    state = withZone(state, '先攻', 'プランゾーン', [instantiate({ id: 'plan', card: strong, owner: '先攻' })])
    state = onSquare(state, at(OWN_AREA, 2), 'x', unit('入り込んだ敵', 3000, 1000), '後攻')

    expect(picked(state)).toEqual(play(state, 's'))
    for (let seed = 0; seed < 20; seed += 1) {
      expect(chosenBy(state, play(state, 's'), seed)).toEqual([{ kind: 'スクエア', square: at(OWN_AREA, 2) }])
    }
  })

  it('プランゾーンのユニットが、置けるスクエアのどこでもバトルに負けるなら、効果を使わない', () => {
    let state = inHand(sceneAt('メインフェイズ'), 's', fromPlanZone)
    state = withZone(state, '先攻', 'プランゾーン', [instantiate({ id: 'plan', card: weak, owner: '先攻' })])
    for (const column of [0, 1, 2]) {
      state = onSquare(state, at(OWN_AREA, column), `x${column}`, unit('入り込んだ敵', 5000, 1000), '後攻')
    }

    expect(legalActions(state)).toContainEqual(play(state, 's'))
    expect(picked(state)).not.toEqual(play(state, 's'))
  })
})

describe('スクエアにいる味方を、敵のいるスクエアに置く効果', () => {
  it('バトルに勝てる味方がいれば、効果を使い、勝てる味方を敵のいるスクエアに置く', () => {
    let state = inHand(sceneAt('メインフェイズ'), 's', ontoEnemy)
    state = onSquare(state, at(OWN_AREA, 0), 'a', unit('勝てる味方', 5000, 1000), '先攻')
    state = onSquare(state, at(OWN_AREA, 1), 'b', unit('負ける味方', 1000, 1000), '先攻')
    state = onSquare(state, at(CENTER, 2), 'x', unit('敵', 3000, 1000), '後攻')

    expect(picked(state)).toEqual(play(state, 's'))
    for (let seed = 0; seed < 20; seed += 1) {
      // 敵のいるスクエアは 1 つだけなので、選ばせるのは置く味方だけである。
      expect(chosenBy(state, play(state, 's'), seed)).toEqual([{ kind: '見えている', card: 'a' }])
    }
  })

  it('勝てる敵と負ける敵がいれば、勝てる敵のいるスクエアに置く', () => {
    let state = inHand(sceneAt('メインフェイズ'), 's', ontoEnemy)
    state = onSquare(state, at(OWN_AREA, 0), 'a', unit('味方', 4000, 1000), '先攻')
    state = onSquare(state, at(CENTER, 1), 'big', unit('強い敵', 6000, 1000), '後攻')
    state = onSquare(state, at(ENEMY_AREA, 2), 'small', unit('弱い敵', 3000, 1000), '後攻')

    expect(picked(state)).toEqual(play(state, 's'))
    for (let seed = 0; seed < 20; seed += 1) {
      // 味方は 1 枚だけなので、選ばせるのは置き先だけである。
      expect(chosenBy(state, play(state, 's'), seed)).toEqual([{ kind: 'スクエア', square: at(ENEMY_AREA, 2) }])
    }
  })

  it('どの味方を置いてもバトルに負けるなら、効果を使わない', () => {
    let state = inHand(sceneAt('メインフェイズ'), 's', ontoEnemy)
    state = onSquare(state, at(OWN_AREA, 0), 'a', unit('負ける味方', 2000, 1000), '先攻')
    state = onSquare(state, at(CENTER, 2), 'x', unit('敵', 5000, 1000), '後攻')

    expect(legalActions(state)).toContainEqual(play(state, 's'))
    expect(picked(state)).toEqual(PASS)
  })

  // 置いた先のバトルは、効果を解決し終えた後に発生する。同じ効果が先に上げたＢＰで、バトルを見積もる。
  it('同じ効果がＢＰを上げてから置くなら、上げた後のＢＰでバトルを見積もる', () => {
    const raisingThenPlacing = defineStrategy({
      name: 'テスト・ＢＰを上げてから敵のいるスクエアに置く',
      level: 0,
      effect: function* (duel) {
        const ally = yield* choose(duel.allies())
        if (ally === undefined) return

        yield* createContinuousEffect('ターンの終わりまで', bpPlus(ally, 4000))
        const square = yield* choose(squaresWithEnemiesOnly(duel))
        if (square !== undefined) yield* placeOnSquare(ally, square, '向きを変えずに置く')
      },
    })
    let state = inHand(sceneAt('メインフェイズ'), 's', raisingThenPlacing)
    state = onSquare(state, at(OWN_AREA, 0), 'a', unit('上げれば勝てる味方', 2000, 1000), '先攻')
    state = onSquare(state, at(CENTER, 2), 'x', unit('敵', 5000, 1000), '後攻')

    expect(picked(state)).toEqual(play(state, 's'))
  })
})

/**
 * バトル終了ステップの開始時に、自分だけがそのスクエアに残っていれば、バトルの勝者になる（総合ルール 第3部
 * 第16章 1-1）。ユニットを移動できるのは、自分のメインフェイズである（同 第3部 第8章 2-5）。
 */
describe('「バトルに勝った時」に誘発する能力を与える効果', () => {
  const damagingWhenWinning = grantedTriggeredAbility('このカードがバトルに勝った時、相手に1000ダメージ！', 'バトルに勝った時', function* (duel) {
    yield* damagePlayer(duel.opponent, 1000)
  })

  /** 「ターンの終わりまで、味方全員に『このカードがバトルに勝った時、相手に 1000 ダメージ！』を与え、移動方向を↑にする」。 */
  const rallying = defineStrategy({
    name: 'テスト・勝った時に誘発する能力を与える',
    level: 0,
    effect: function* (duel) {
      const allies = duel.allies()
      yield* createContinuousEffect(
        'ターンの終わりまで',
        ...allies.map((ally) => granting(ally, damagingWhenWinning)),
        ...allies.map((ally) => replacingMoveDirection(ally, ['上'])),
      )
    },
  })

  const forward = (name: string, bp: number): Card => defineUnit({ name: `テスト・${name}`, level: 0, bp, sp: 1000, moveIcon: ['上'] })

  it('前にいる敵にバトルで勝てる味方がいれば、攻め込む前に効果を使う', () => {
    let state = inHand(sceneAt('メインフェイズ'), 's', rallying)
    state = onSquare(state, at(OWN_AREA, 0), 'a', forward('勝てる味方', 4000), '先攻')
    state = onSquare(state, at(CENTER, 0), 'y', unit('前の敵', 3000, 1000), '後攻')

    // 効果を使わなくても、攻め込む移動は選べる。
    expect(legalActions(state)).toContainEqual({ kind: 'ユニットを移動する', unit: 'a', destination: at(CENTER, 0) })
    expect(picked(state)).toEqual(play(state, 's'))

    // 効果を使った後に、相手が放棄して優先権が戻れば、能力を与えられた味方で攻め込む。
    const used = applyWithAnswers(state, play(state, 's'), [])
    if (used.kind !== '進んだ') throw new Error('この効果は選ばせない')
    const next: DuelState = { ...used.state, turn: { ...used.state.turn, priority: '先攻' } }
    expect(picked(next)).toEqual({ kind: 'ユニットを移動する', unit: 'a', destination: at(CENTER, 0) })
  })

  it('ムーブアイコンを持たない味方も、置き換えた後の移動方向で攻め込めるなら、効果を使う', () => {
    let state = inHand(sceneAt('メインフェイズ'), 's', rallying)
    state = onSquare(state, at(OWN_AREA, 0), 'a', unit('動けなかった味方', 4000, 1000), '先攻')
    state = onSquare(state, at(CENTER, 0), 'y', unit('前の敵', 3000, 1000), '後攻')

    expect(picked(state)).toEqual(play(state, 's'))
  })

  it('味方の前に敵がいなければ、効果を使わない', () => {
    let state = inHand(sceneAt('メインフェイズ'), 's', rallying)
    state = onSquare(state, at(OWN_AREA, 0), 'a', unit('味方', 4000, 1000), '先攻')
    state = onSquare(state, at(CENTER, 2), 'y', unit('別のラインの敵', 3000, 1000), '後攻')

    expect(legalActions(state)).toContainEqual(play(state, 's'))
    expect(picked(state)).toEqual(PASS)
  })

  it('前にいる敵にバトルで勝てなければ、効果を使わない', () => {
    let state = inHand(sceneAt('メインフェイズ'), 's', rallying)
    state = onSquare(state, at(OWN_AREA, 0), 'a', unit('負ける味方', 2000, 1000), '先攻')
    state = onSquare(state, at(CENTER, 0), 'y', unit('前の敵', 5000, 1000), '後攻')

    expect(picked(state)).toEqual(PASS)
  })

  it('相打ちになるだけなら、バトルに勝たないので、効果を使わない', () => {
    let state = inHand(sceneAt('メインフェイズ'), 's', rallying)
    state = onSquare(state, at(OWN_AREA, 0), 'a', unit('相打ちの味方', 3000, 1000), '先攻')
    state = onSquare(state, at(CENTER, 0), 'y', unit('前の敵', 3000, 1000), '後攻')

    expect(picked(state)).toEqual(PASS)
  })

  it('勝てる味方がフリーズ状態で移動できなければ、効果を使わない', () => {
    let state = inHand(sceneAt('メインフェイズ'), 's', rallying)
    state = putOnSquare(state, at(OWN_AREA, 0), instantiate({ id: 'a', card: unit('フリーズ状態の味方', 4000, 1000), owner: '先攻', orientation: 'フリーズ' }))
    state = onSquare(state, at(CENTER, 0), 'y', unit('前の敵', 3000, 1000), '後攻')

    expect(picked(state)).toEqual(PASS)
  })

  // 点数は、与えた能力の効果を空回しして出す。勝てるバトルを起こせる味方が多いほど、点数が高い。
  it('勝てるバトルを起こせる味方の分だけ、与えた能力の効果を点数にする', () => {
    let one = onSquare(sceneAt('メインフェイズ'), at(OWN_AREA, 0), 'a', unit('勝てる味方', 4000, 1000), '先攻')
    one = onSquare(one, at(CENTER, 0), 'y', unit('前の敵', 3000, 1000), '後攻')
    one = onSquare(one, at(OWN_AREA, 2), 'b', unit('前に敵がいない味方', 4000, 1000), '先攻')
    // 2 枚目の味方の前にも、勝てる敵がいる。敵の大きさは 1 枚目の前の敵より小さくして、攻め込む移動の得の
    // 大きいほうが変化しないようにする。
    const two = onSquare(one, at(CENTER, 2), 'z', unit('前の小さい敵', 1000, 0), '後攻')

    const settingOf = (state: DuelState) => ({ perspective: perspectiveOf(state, '先攻'), controller: '先攻' }) as const
    const single = probeEffect(settingOf(one), rallying.effect) ?? NaN
    const double = probeEffect(settingOf(two), rallying.effect) ?? NaN
    const once = probeEffect(settingOf(one), damagingWhenWinning.effect) ?? NaN

    expect(once).toBeGreaterThan(0)
    expect(single).toBeGreaterThan(0)
    // 与えた能力の効果（相手に 1000 ダメージ）1 回分だけ、点数が高い。
    expect(double - single).toBeCloseTo(once)
  })
})

describe('「バトルに勝った時」に誘発する能力を与える効果（見込む範囲）', () => {
  let started = 0
  const counted = grantedTriggeredAbility('このカードがバトルに勝った時、相手に1000ダメージ！', 'バトルに勝った時', function* (duel) {
    started += 1
    yield* damagePlayer(duel.opponent, 1000)
  })
  /** 味方全員に能力を与えるだけで、移動方向は変更しない。 */
  const grantingToAll = function* (duel: DuelView) {
    yield* createContinuousEffect('ターンの終わりまで', ...duel.allies().map((ally) => granting(ally, counted)))
  }
  const settingOf = (state: DuelState) => ({ perspective: perspectiveOf(state, '先攻'), controller: '先攻' }) as const
  const mover = (name: string, bp: number, moveIcon: readonly ('上' | '右')[]): Card =>
    defineUnit({ name: `テスト・${name}`, level: 0, bp, sp: 1000, moveIcon })

  // 1 体の敵に勝てるのは 1 枚だけである。同じ敵に攻め込める味方が 2 枚いても、能力が誘発するのは 1 回と見込む。
  it('同じ敵に攻め込める味方が 2 枚いても、与えた能力の効果は 1 回分だけ点数にする', () => {
    let one = onSquare(sceneAt('メインフェイズ'), at(OWN_AREA, 1), 'a', mover('下から攻め込む味方', 5000, ['上']), '先攻')
    one = onSquare(one, at(CENTER, 1), 'x', unit('敵', 3000, 1000), '後攻')
    // 2 枚目は、同じ敵に横から攻め込める。攻め込む移動の得は、1 枚目より小さい（ＢＰが低く、残る基礎点が小さい）。
    const two = onSquare(one, at(CENTER, 0), 'b', mover('横から攻め込む味方', 4000, ['右']), '先攻')

    const single = probeEffect(settingOf(one), grantingToAll) ?? NaN
    const double = probeEffect(settingOf(two), grantingToAll) ?? NaN
    expect(single).toBeGreaterThan(0)
    expect(double).toBeCloseTo(single)
  })

  // 与える効果が選ばせる所を持つと、答えの組み合わせの数だけ点数を付け直す。与えた能力の効果は、そのたびに
  // 空回しし直さない。
  it('与える効果が何通りに分かれても、与えた能力の効果を空回しするのは、与えられたユニットごとに 1 回だけ', () => {
    const choosingThenGranting = function* (duel: DuelView) {
      // 点数に関わらない選択を 2 回はさむ。答えの組み合わせは 9 通りになる。
      yield* choose(duel.enemies())
      yield* choose(duel.enemies())
      yield* createContinuousEffect('ターンの終わりまで', ...duel.allies().map((ally) => granting(ally, counted)))
    }
    let state = sceneAt('メインフェイズ')
    for (const column of [0, 1, 2]) {
      state = onSquare(state, at(OWN_AREA, column), `a${column}`, mover('味方', 5000, ['上']), '先攻')
      state = onSquare(state, at(CENTER, column), `x${column}`, unit('敵', 3000, 1000), '後攻')
    }

    started = 0
    expect(probeEffect(settingOf(state), choosingThenGranting)).toBeGreaterThan(0)
    expect(started).toBe(3)
  })

  // 味方をリリースする効果が先にあれば、リリースした後の向きで、攻め込めるかを判定する。
  it('同じ効果がリリースした味方は、攻め込めるものとして見込む', () => {
    const releasingThenGranting = function* (duel: DuelView) {
      for (const ally of duel.allies()) yield* release(ally)
      yield* createContinuousEffect('ターンの終わりまで', ...duel.allies().map((ally) => granting(ally, counted)))
    }
    let state = putOnSquare(sceneAt('メインフェイズ'), at(OWN_AREA, 0), instantiate({ id: 'a', card: mover('フリーズ状態の味方', 5000, ['上']), owner: '先攻', orientation: 'フリーズ' }))
    state = onSquare(state, at(CENTER, 0), 'x', unit('敵', 3000, 1000), '後攻')

    const withGrant = probeEffect(settingOf(state), releasingThenGranting) ?? NaN
    const releaseOnly = probeEffect(settingOf(state), function* (duel) {
      for (const ally of duel.allies()) yield* release(ally)
    }) ?? NaN
    expect(withGrant).toBeGreaterThan(releaseOnly)
  })
})

/**
 * カードをプレイできるのも、ユニットを移動できるのも、自分のメインフェイズだけである（総合ルール 第3部
 * 第8章 2-1・2-5）。プレイする時は、エネルギーを 1 枚フリーズする（同 第2部 第20章 2-3）。
 */
describe('負けるバトルの後の追い打ちを、効果で置く時に見込む条件', () => {
  /** 「自分の捨札にあるユニットを 1 枚選び、味方エリアにリリースして置く」のレベル 1 の形。 */
  const costly = defineStrategy({ name: 'テスト・捨札から味方エリアに置く（レベル 1）', level: 1, effect: fromDiscardPile.effect })
  const followUp = defineUnit({ name: 'テスト・追い打ちのユニット', level: 1, bp: 2500, sp: 0, moveIcon: [] })

  /** 捨札の弱いユニットを、入り込んだ敵のいるスクエアに置けば負けるが、手札のユニットで追い打ちすれば倒しきれる盤面。 */
  function scene(energy: number): DuelState {
    let state = inHand(inHand(sceneAt('メインフェイズ'), 's', costly), 'f', followUp)
    state = withZone(state, '先攻', '捨札', [instantiate({ id: 'q', card: unit('弱い', 2000, 1000), owner: '先攻' })])
    state = withZone(state, '先攻', 'エネルギーゾーン', Array.from({ length: energy }, (_, index) => instantiate({ id: `エネ${index}`, card: unit('エネ', 0, 0), owner: '先攻' })))
    for (const column of [0, 1, 2]) {
      state = onSquare(state, at(OWN_AREA, column), `x${column}`, unit('入り込んだ敵', 4000, 1000), '後攻')
    }
    return state
  }

  it('効果のカードと追い打ちの両方を支払えるエネルギーがあれば、負けるバトルでも効果を使う', () => {
    expect(picked(scene(2))).toEqual(play(scene(2), 's'))
  })

  it('効果のカードを支払うと追い打ちを支払えないなら、効果を使わない', () => {
    const state = scene(1)

    expect(legalActions(state)).toContainEqual(play(state, 's'))
    expect(picked(state)).not.toEqual(play(state, 's'))
  })

  // 相手のターンに発動するトラップの効果などである。手札のユニットをプレイして追い打ちすることはできない。
  it('自分のメインフェイズでなければ、手札に追い打ちできるユニットがあっても、負けるバトルに置く効果は得にならない', () => {
    const own = scene(2)
    const theirs: DuelState = { ...own, turn: { ...own.turn, active: '後攻' } }
    const placing = function* (duel: DuelView) {
      const [target] = duel.discardPile()
      if (target !== undefined) yield* placeOnSquare(target, at(OWN_AREA, 0), 'リリースして置く')
    }
    const settingOf = (state: DuelState) => ({ perspective: perspectiveOf(state, '先攻'), controller: '先攻' }) as const

    expect(probeEffect(settingOf(own), placing)).toBeGreaterThan(0)
    expect(probeEffect(settingOf(theirs), placing)).toBeLessThan(0)
  })
})

// ADR-0088。効果で置いても、スクエアにいるユニットの支配者は変わらない。
describe('スクエアにいる相手のユニットを置く効果', () => {
  const movingTo = (square: Square) =>
    function* (duel: DuelView) {
      const [enemy] = duel.enemies()
      if (enemy !== undefined) yield* placeOnSquare(enemy, square, '向きを変えずに置く')
    }
  const settingOf = (state: DuelState) => ({ perspective: perspectiveOf(state, '先攻'), controller: '先攻' }) as const

  it('相手の味方エリアにいる敵を、こちらの味方エリアへ置くと、損として点数にする', () => {
    const state = onSquare(sceneAt('メインフェイズ'), at(ENEMY_AREA, 0), 'x', unit('敵', 3000, 1000), '後攻')

    expect(probeEffect(settingOf(state), movingTo(at(OWN_AREA, 0)))).toBeLessThan(0)
  })

  it('勝てる味方のいるスクエアへ敵を置くと、倒せる分を得として点数にする', () => {
    let state = onSquare(sceneAt('メインフェイズ'), at(ENEMY_AREA, 0), 'x', unit('敵', 1000, 1000), '後攻')
    state = onSquare(state, at(OWN_AREA, 0), 'mine', unit('味方', 5000, 1000), '先攻')

    expect(probeEffect(settingOf(state), movingTo(at(OWN_AREA, 0)))).toBeGreaterThan(0)
  })
})

// ADR-0088
describe('フリーズ状態の味方を、効果で味方エリアから敵のいない中央エリアへ置く', () => {
  const advancing = function* (duel: DuelView) {
    const ally = duel.allies().find((each) => each.id === 'a' || each.id === 'new')
    if (ally !== undefined) yield* placeOnSquare(ally, at(CENTER, 1), '向きを変えずに置く')
  }
  const settingOf = (state: DuelState) => ({ perspective: perspectiveOf(state, '先攻'), controller: '先攻' }) as const

  /** 味方エリアの中央の味方を置く盤面。味方エリアのほかの 2 つのスクエアには、別の味方がいる。 */
  function boardWith(orientation: 'リリース' | 'フリーズ'): DuelState {
    let state = putOnSquare(
      sceneAt('メインフェイズ'),
      at(OWN_AREA, 1),
      instantiate({ id: 'a', card: unit('置く味方', 3000, 1000), owner: '先攻', orientation }),
    )
    state = onSquare(state, at(OWN_AREA, 0), 'b', unit('左の味方', 3000, 1000), '先攻')
    return onSquare(state, at(OWN_AREA, 2), 'c', unit('右の味方', 3000, 1000), '先攻')
  }

  it('手札のユニットで味方エリアの空きを埋められなければ、得に数えず、移動で引く点数の分だけ減点する', () => {
    expect(probeEffect(settingOf(boardWith('リリース')), advancing)).toBeGreaterThan(0)
    expect(probeEffect(settingOf(boardWith('フリーズ')), advancing)).toBe(-MOVE_COST)
  })

  it('置くだけで、減点より大きい損になる時は、その点数のままにする', () => {
    // 中央エリアへ進むと、敵に倒される。
    const reaching = defineUnit({ name: 'テスト・前へ出てくる敵', level: 0, bp: 9000, sp: 1000, moveIcon: ['上'] })
    const threatened = (orientation: 'リリース' | 'フリーズ') => onSquare(boardWith(orientation), at(ENEMY_AREA, 1), 'x', reaching, '後攻')
    const released = probeEffect(settingOf(threatened('リリース')), advancing)

    expect(released).toBeLessThan(-MOVE_COST)
    expect(probeEffect(settingOf(threatened('フリーズ')), advancing)).toBe(released)
  })

  /** 味方エリアのフリーズ状態の味方が 1 体だけいる盤面。手札にほかのユニットは無い。 */
  const loneAlly = (card: Card): DuelState =>
    putOnSquare(
      inHand(sceneAt('メインフェイズ'), 's', card),
      at(OWN_AREA, 1),
      instantiate({ id: 'a', card: unit('置く味方', 3000, 1000), owner: '先攻', orientation: 'フリーズ' }),
    )

  it('置くことを選ばないことができる効果では、置かないことを選ぶ', () => {
    const upToOne = defineStrategy({
      name: 'テスト・味方を 1 枚まで前に置く',
      level: 0,
      effect: function* (duel) {
        const ally = yield* chooseAtMostOne(duel.allies())
        if (ally !== undefined) yield* placeOnSquare(ally, at(CENTER, 1), '向きを変えずに置く')
      },
    })
    const state = loneAlly(upToOne)

    expect(chosenBy(state, play(state, 's'))).toEqual([undefined])
  })

  it('置くことが必須の効果では、効果のほかの得が減点を上回れば、カードを使う', () => {
    const destroyingAndPlacing = defineStrategy({
      name: 'テスト・敵を破壊して、そこに味方を置く',
      level: 0,
      effect: function* (duel) {
        const enemy = yield* choose(duel.enemies())
        if (enemy === undefined) return
        yield* destroy(enemy)

        const ally = yield* choose(duel.allies())
        if (ally !== undefined) yield* placeOnSquare(ally, enemy.square, '向きを変えずに置く')
      },
    })
    const state = onSquare(loneAlly(destroyingAndPlacing), at(CENTER, 1), 'x', unit('敵', 3000, 1000), '後攻')

    expect(picked(state)).toEqual(play(state, 's'))
  })

  it('手札のユニットで味方エリアの空きを埋められるなら、点数を付ける', () => {
    const state = inHand(boardWith('フリーズ'), 'h', unit('手札のユニット', 1000, 1000))

    expect(probeEffect(settingOf(state), advancing)).toBe(probeEffect(settingOf(boardWith('リリース')), advancing))
  })

  it('リリース状態の味方を置く点数と、敵を置く点数は、手札に左右されない', () => {
    const movingEnemy = function* (duel: DuelView) {
      const [enemy] = duel.enemies()
      if (enemy !== undefined) yield* placeOnSquare(enemy, at(CENTER, 1), '向きを変えずに置く')
    }
    const enemyBoard = putOnSquare(
      sceneAt('メインフェイズ'),
      at(ENEMY_AREA, 1),
      instantiate({ id: 'x', card: unit('敵', 3000, 1000), owner: '後攻', orientation: 'フリーズ' }),
    )

    expect([
      probeEffect(settingOf(boardWith('リリース')), advancing),
      probeEffect(settingOf(enemyBoard), movingEnemy),
    ]).toMatchInlineSnapshot(`
      [
        950,
        -950,
      ]
    `)
  })

  // 総合ルール 第2部 第20章 1-4、第5部 第6章 2
  it('これからプレイするユニット自身を置く時は、「根性」を持たなければ、フリーズ状態として見積もる', () => {
    const arrivingSetting = (card: Card) => {
      const arriving = {
        id: 'new',
        card: card as UnitCard,
        square: at(OWN_AREA, 1),
        controller: '先攻' as const,
        bp: 3000,
        sp: 1000,
        moveIcon: [],
        grantedKeywords: [],
        damage: 0,
        released: true,
      }
      return { perspective: perspectiveOf(sceneAt('メインフェイズ'), '先攻'), controller: '先攻' as const, arriving }
    }
    const spirited = defineUnit({ name: 'テスト・根性', level: 0, bp: 3000, sp: 1000, moveIcon: [], abilities: [guts] })

    expect(probeEffect(arrivingSetting(unit('根性を持たない', 3000, 1000)), advancing)).toBe(-MOVE_COST)
    expect(probeEffect(arrivingSetting(spirited), advancing)).toBeGreaterThan(0)
  })
})

// 置くユニットを選んでから置き先を選ぶ効果は、どのユニットを選んでも、置き先の候補が同じになることがある。
describe('置くユニットを選んだ後に、置き先の点数を出す', () => {
  const destinations = [at(OWN_AREA, 1), at(CENTER, 0)]
  const moving: Effect = function* (duel) {
    const target = yield* choose([...duel.allies(), ...duel.enemies()])
    if (target === undefined) return

    const square = yield* choose(destinations)
    if (square !== undefined) yield* placeOnSquare(target, square, '向きを変えずに置く')
  }

  it('実際に選んだユニットを置いた時の点数を返す', () => {
    let state = inHand(sceneAt('メインフェイズ'), 's', defineStrategy({ name: 'テスト・ユニットを置く', level: 0, effect: moving }))
    state = onSquare(state, at(OWN_AREA, 0), 'a', unit('味方', 3000, 1000), '先攻')
    state = onSquare(state, at(CENTER, 1), 'x', unit('敵1', 1000, 2000), '後攻')
    state = onSquare(state, at(CENTER, 2), 'y', unit('敵2', 3000, 1000), '後攻')
    state = onSquare(state, at(ENEMY_AREA, 1), 'z', unit('敵3', 3000, 1000), '後攻')
    const action = play(state, 's')
    const first = applyWithAnswers(state, action, [])
    if (first.kind !== '選んでほしい') throw new Error('置くユニットを聞かれるはずだった')
    const second = applyWithAnswers(state, action, [
      first.choice.candidates.findIndex((each) => each.kind === '見えている' && each.card === 'x'),
    ])
    if (second.kind !== '選んでほしい') throw new Error('置き先を聞かれるはずだった')
    const setting = { perspective: perspectiveOf(second.board, '先攻'), controller: '先攻' } as const
    const placingEnemy = (square: Square) =>
      probeEffect(setting, function* (duel) {
        const target = duel.enemies().find((each) => each.id === 'x')
        if (target !== undefined) yield* placeOnSquare(target, square, '向きを変えずに置く')
      })

    const probed = probeChoice(setting, moving, second.choice.candidates.map(keyOfWire))

    expect(probed?.scores).toEqual(destinations.map(placingEnemy))
  })
})

// ADR-0088
describe('2 枚のユニットを入れ替える効果', () => {
  const settingOf = (state: DuelState) => ({ perspective: perspectiveOf(state, '先攻'), controller: '先攻' }) as const
  const swapping = function* (duel: DuelView) {
    const [ally] = duel.allies()
    const [enemy] = duel.enemies()
    if (ally !== undefined && enemy !== undefined) yield* swapSquares(ally, enemy)
  }
  const boardWith = (ally: Square, enemy: Square) =>
    onSquare(
      onSquare(sceneAt('メインフェイズ'), ally, 'mine', unit('味方', 3000, 0), '先攻'),
      enemy,
      'x',
      unit('敵', 3000, 2000),
      '後攻',
    )

  it('こちらの味方エリアに入った敵を、中央エリアの味方と入れ替えると、得として点数にする', () => {
    expect(probeEffect(settingOf(boardWith(at(CENTER, 0), at(OWN_AREA, 0))), swapping)).toBeGreaterThan(0)
  })

  it('逆向きの入れ替えは、損として点数にする', () => {
    expect(probeEffect(settingOf(boardWith(at(OWN_AREA, 0), at(CENTER, 0))), swapping)).toBeLessThan(0)
  })

  it('盤面のユニットから 2 枚を選ぶ効果は、組ごとに点数を比べて、得な組を選ぶ', () => {
    // 前から 2 枚を選ぶと、味方どうしの入れ替えになる並びにする。
    let state = onSquare(sceneAt('メインフェイズ'), at(OWN_AREA, 0), 'a', unit('味方1', 3000, 3000), '先攻')
    state = onSquare(state, at(OWN_AREA, 1), 'b', unit('味方2', 3000, 3000), '先攻')
    state = onSquare(state, at(ENEMY_AREA, 2), 'x', unit('敵', 3000, 0), '後攻')
    const choosingTwo = function* (duel: DuelView) {
      const [first, second] = yield* chooseSeveral([...duel.allies(), ...duel.enemies()], 2)
      if (first !== undefined && second !== undefined) yield* swapSquares(first, second)
    }

    expect(probeEffect(settingOf(state), choosingTwo) ?? NaN).toBeGreaterThan(0)
  })
})

describe('空回しの点数を、選ぶプレイヤーの得にする', () => {
  it('相手が選ぶ時は、得の向きを反対にする', () => {
    expect([scoreForChooser(100, 1), scoreForChooser(100, -1)]).toEqual([100, -100])
  })

  it('選ばない点数と、見積もれなかった候補は、誰が選んでも最低点にする', () => {
    const lowest = [-Infinity, undefined].flatMap((score) => [scoreForChooser(score, 1), scoreForChooser(score, -1)])

    expect(lowest).toEqual([-Infinity, -Infinity, -Infinity, -Infinity])
  })
})

describe('相手が支配者の効果', () => {
  // 空回しの点数は、効果の支配者から見た損得である（ADR-0062）。相手の効果が相手のユニットを置く時は、
  // 相手から見たバトルの損得を出す。
  it('相手のユニットが置かれた先のバトルは、相手から見た損得で見積もる', () => {
    const placing = (id: string) =>
      function* (duel: DuelView) {
        const target = duel.discardPile().find((each) => each.id === id)
        if (target !== undefined) yield* placeOnSquare(target, at(ENEMY_AREA, 0), 'リリースして置く')
      }
    let state = withZone(sceneAt('メインフェイズ'), '後攻', '捨札', [
      instantiate({ id: 'winner', card: unit('勝つユニット', 5000, 1000), owner: '後攻' }),
      instantiate({ id: 'loser', card: unit('負けるユニット', 1000, 1000), owner: '後攻' }),
    ])
    // 先攻の敵エリア（後攻の味方エリア）に、先攻のユニットがいる。
    state = onSquare(state, at(ENEMY_AREA, 0), 'mine', unit('先攻のユニット', 3000, 1000), '先攻')
    const setting = { perspective: perspectiveOf(state, '先攻'), controller: '後攻' } as const

    const winning = probeEffect(setting, placing('winner'))
    const losing = probeEffect(setting, placing('loser'))
    expect(winning).toBeGreaterThan(0)
    expect(losing).toBeLessThan(0)
  })
})

// ADR-0088。2 枚を選ぶ効果は 1 枚ずつ聞かれるので、空回しした候補と、聞かれた候補を突き合わせる。
describe('盤面のユニットを 2 枚選んで入れ替える効果を、CPU が使う', () => {
  const exchanging = defineStrategy({
    name: 'テスト・2 枚を入れ替える',
    level: 0,
    effect: function* (duel) {
      const [first, second] = yield* chooseSeveral([...duel.allies(), ...duel.enemies()], 2)
      if (first !== undefined && second !== undefined) yield* swapSquares(first, second)
    },
  })

  it('得になる 2 枚を選ぶ', () => {
    let state = inHand(sceneAt('メインフェイズ'), 's', exchanging)
    state = onSquare(state, at(OWN_AREA, 0), 'a', unit('味方1', 3000, 0), '先攻')
    state = onSquare(state, at(OWN_AREA, 1), 'b', unit('味方2', 3000, 0), '先攻')
    state = onSquare(state, at(CENTER, 2), 'm', unit('中央の味方', 3000, 0), '先攻')
    state = onSquare(state, at(OWN_AREA, 2), 'x', unit('入り込んだ敵', 3000, 2000), '後攻')

    const chosen = chosenBy(state, play(state, 's')).map((candidate) =>
      candidate?.kind === '見えている' ? candidate.card : undefined,
    )

    expect(chosen).toContain('x')
    expect(chosen).toContain('m')
  })
})

// ADR-0088
describe('味方をフリーズすることをコストにする起動型能力を、CPU が使う', () => {
  const releasing = defineUnit({
    name: 'テスト・味方をフリーズしてリリースする',
    level: 0,
    bp: 3000,
    sp: 1000,
    moveIcon: ['上'],
    abilities: [
      activatedAbility({ energiesOfOwnColor: 0, discardsSelf: false, freezesAlly: (ally, self) => ally.id !== self.id }, function* (duel) {
        const self = duel.self()
        if (self !== undefined) yield* release(self)
      }),
    ],
  })
  const still = unit('動けない味方', 3000, 1000)
  const mover = defineUnit({ name: 'テスト・動ける味方', level: 0, bp: 3000, sp: 3000, moveIcon: ['上'] })

  const activation = (state: DuelState) => legalActions(state).find((each) => each.kind === '起動型能力を起動する')

  function sceneWith(selfOrientation: 'リリース' | 'フリーズ', allies: readonly (readonly [string, Card, Square])[]): DuelState {
    let state = putOnSquare(
      sceneAt('メインフェイズ'),
      at(OWN_AREA, 1),
      instantiate({ id: 'self', card: releasing, owner: '先攻', orientation: selfOrientation }),
    )
    for (const [id, card, square] of allies) state = onSquare(state, square, id, card, '先攻')
    return state
  }

  it('このユニットがフリーズ状態で、何もできない味方がいれば、起動する', () => {
    const state = sceneWith('フリーズ', [['still', still, at(OWN_AREA, 0)]])

    expect(picked(state)).toEqual(activation(state))
  })

  it('このユニットがリリース状態なら、得るものが無いので、起動しない', () => {
    const state = sceneWith('リリース', [['still', still, at(OWN_AREA, 0)]])

    expect(picked(state)).not.toEqual(activation(state))
  })

  it('フリーズする味方を失うほうが大きければ、起動しない', () => {
    const state = sceneWith('フリーズ', [['mover', mover, at(OWN_AREA, 0)]])

    expect(picked(state)).not.toEqual(activation(state))
  })

  it('フリーズする味方は、失うものが少ないほうを選ぶ', () => {
    const state = sceneWith('フリーズ', [
      ['mover', mover, at(OWN_AREA, 0)],
      ['still', still, at(OWN_AREA, 2)],
    ])
    const action = activation(state)
    if (action === undefined) throw new Error('起動できるはずだった')

    const chosen = chosenBy(state, action).map((candidate) => (candidate?.kind === '見えている' ? candidate.card : undefined))

    expect(chosen).toEqual(['still'])
  })

  it('敵の向きを変更する分は、敵の支配者から見た移動方向とスマッシュで見積もる', () => {
    const freezingEnemy = defineUnit({
      name: 'テスト・味方をフリーズして敵をフリーズする',
      level: 0,
      bp: 3000,
      sp: 1000,
      moveIcon: [],
      abilities: [
        activatedAbility({ energiesOfOwnColor: 0, discardsSelf: false, freezesAlly: (ally, self) => ally.id !== self.id }, function* (duel) {
          const [enemy] = duel.enemies()
          if (enemy !== undefined) yield* freeze(enemy)
        }),
      ],
    })
    let state = onSquare(sceneAt('メインフェイズ'), at(OWN_AREA, 1), 'self', freezingEnemy, '先攻')
    state = onSquare(state, at(OWN_AREA, 0), 'still', still, '先攻')
    // 先攻の味方エリアにいる敵。後攻から見れば敵エリアなので、スマッシュできる。
    state = onSquare(state, at(OWN_AREA, 2), 'x', unit('入り込んだ敵', 3000, 1000), '後攻')

    expect(picked(state)).toEqual(activation(state))
  })
})

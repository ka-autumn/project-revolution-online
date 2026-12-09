import { describe, expect, it } from 'vitest'
import { damagePlayer } from './duel.js'
import {
  applyWithAnswers,
  cardsIn,
  cardsOn,
  createContinuousEffect,
  bpPlus,
  defineUnit,
  instantiate,
  prepareDuel,
  putOnSquare,
  triggeredAbility,
} from './index.js'
import type { Chooser, Deck, DuelState, Phase, Player, Square } from './index.js'

/** 60 枚すべてが別々の名前のデッキ。同じカード名は 4 枚までという規定を避けるため。 */
function testDeck(prefix: string): Deck {
  return Array.from({ length: 60 }, (_, index) =>
    defineUnit({ name: `${prefix}${index}`, level: 1, bp: 1000, sp: 1000 }),
  )
}

function startedDuel(): DuelState {
  const preparation = prepareDuel({ decks: [testDeck('席0'), testDeck('席1')], seed: 20260809 })
  if (preparation.kind !== '準備完了') throw new Error('準備できるデッキのはずだった')
  return preparation.state
}

/** 優先権を放棄した結果。盤面と、その手の間に書き留めた切れ目の盤面。 */
interface Passed {
  readonly state: DuelState
  readonly phaseBreaks: readonly DuelState[]
}

/** 優先権を放棄する。選択は起きない盤面でだけ使う。 */
function pass(state: DuelState): Passed {
  const progress = applyWithAnswers(state, { kind: '優先権を放棄する' }, [])
  if (progress.kind !== '進んだ') throw new Error('選択は起きないはずだった')

  return progress
}

/**
 * 放棄を続けて、フェイズがちょうど `count` 回始まるまでの間に書き留めた切れ目を、始まった順に返す。
 * 1 回の放棄で始まるフェイズは 1 つなので、放棄ごとの切れ目を連ねる。
 */
function breaksOfPasses(state: DuelState, count: number): readonly DuelState[] {
  const collected: DuelState[] = []
  let current = state
  while (collected.length < count) {
    const passed = pass(current)
    current = passed.state
    collected.push(...passed.phaseBreaks)
  }
  return collected
}

/** `number` ターンの `phase` が始まるまで放棄を続けた盤面。 */
function advanceTo(state: DuelState, number: number, phase: Phase): DuelState {
  let current = state
  while (current.turn.number !== number || current.turn.phase !== phase) current = pass(current).state
  return current
}

const phasesOf = (breaks: readonly DuelState[]) => breaks.map(({ turn }) => `${turn.number}:${turn.phase}`)

// 総合ルール 第3部 第4章 6（ADR-0081）
describe('フェイズの切れ目の盤面', () => {
  it('フェイズが始まるたびに、フェイズの順に 1 つずつ書き留める', () => {
    const breaks = breaksOfPasses(startedDuel(), 5)

    expect(phasesOf(breaks)).toEqual([
      '1:エネルギーフェイズ',
      '1:メインフェイズ',
      '1:スマッシュフェイズ',
      '1:リカバリーフェイズ',
      '2:リリースフェイズ',
    ])
  })

  it('最後の盤面は並びに含めず、外へ返す盤面の並びは空', () => {
    const passed = pass(pass(advanceTo(startedDuel(), 1, 'エネルギーフェイズ')).state)

    expect(passed.state.turn.phase).toBe('メインフェイズ')
    expect(phasesOf(passed.phaseBreaks)).toEqual(['1:メインフェイズ'])
    expect(passed.phaseBreaks[0]?.turn).toEqual(passed.state.turn)
    expect(passed.state.phaseBreaks).toEqual([])
  })

  it('書き留めた盤面は、自分の並びを持たず、書き留めた時点のログを持つ', () => {
    const passed = pass(pass(advanceTo(startedDuel(), 1, 'エネルギーフェイズ')).state)

    expect(passed.phaseBreaks.every((each) => each.phaseBreaks.length === 0)).toBe(true)
    expect(passed.phaseBreaks[0]?.log).toEqual(passed.state.log)
  })

  it('フェイズをまたがない手では、並びが空', () => {
    // 先攻の放棄だけでは、優先権が相手へ移るだけで、フェイズは始まらない。
    expect(pass(startedDuel()).phaseBreaks).toEqual([])
  })

  it('次の手には、前の手の並びを持ち越さない', () => {
    const first = pass(pass(advanceTo(startedDuel(), 1, 'エネルギーフェイズ')).state)
    expect(first.phaseBreaks).toHaveLength(1)

    expect(pass(first.state).phaseBreaks).toEqual([])
  })

  // 総合ルール 第3部 第5章 1
  it('リリースフェイズの切れ目の盤面は、リリースの後である', () => {
    const unit = defineUnit({ name: 'テスト・リリース', level: 1, bp: 1000, sp: 1000 })
    const square: Square = { row: 2, column: 1 }
    const frozen = putOnSquare(
      startedDuel(),
      square,
      instantiate({ id: '先攻のスクエア', card: unit, owner: '先攻', orientation: 'フリーズ' }),
    )
    // 先攻の次のターン（第 3 ターン）のリリースフェイズが始まる直前まで進める。
    const before = advanceTo(frozen, 2, 'リカバリーフェイズ')
    const breaks = breaksOfPasses(before, 3)

    const release = breaks.find(({ turn }) => turn.number === 3 && turn.phase === 'リリースフェイズ')
    expect(release).toBeDefined()
    expect(cardsOn(before, square)[0]?.orientation).toBe('フリーズ')
    expect(cardsOn(release as DuelState, square)[0]?.orientation).toBe('リリース')
  })

  // 総合ルール 第3部 第6章 1-1
  it('ドローフェイズの切れ目の盤面は、引いた後である', () => {
    const before = advanceTo(startedDuel(), 2, 'リリースフェイズ')
    const breaks = breaksOfPasses(before, 2)
    const drawBreak = breaks.find(({ turn }) => turn.phase === 'ドローフェイズ')
    const releaseBreak = breaks.find(({ turn }) => turn.phase === 'リリースフェイズ')

    expect(cardsIn(drawBreak as DuelState, '後攻', '手札')).toHaveLength(6)
    expect(cardsIn(releaseBreak ?? before, '後攻', '手札')).toHaveLength(5)
  })

  // 総合ルール 第3部 第6章 1-2
  it('先攻の第 1 ターンはドローフェイズが飛ばされるので、その切れ目の盤面は無い', () => {
    const breaks = breaksOfPasses(startedDuel(), 4)

    expect(breaks.some(({ turn }) => turn.number === 1 && turn.phase === 'ドローフェイズ')).toBe(false)
    expect(phasesOf(breaks)[0]).toBe('1:エネルギーフェイズ')
  })

  // 総合ルール 第3部 第10章 1
  it('リカバリーフェイズの切れ目の盤面は、ダメージの除去の後である', () => {
    const damaged = damagePlayer(advanceTo(startedDuel(), 1, 'スマッシュフェイズ'), '先攻', 3)
    const before = pass(damaged).state
    const breaks = breaksOfPasses(before, 1)

    const recovery = breaks.find(({ turn }) => turn.phase === 'リカバリーフェイズ')
    expect(before.damage['先攻']).toBe(3)
    expect(recovery?.damage['先攻']).toBe(0)
  })

  // 総合ルール 第3部 第10章 1。切れ目は、「～の始め」の誘発より前である。
  it('切れ目の盤面は、フェイズの始めに誘発した能力がバンクに入る前の時点である', () => {
    const watcher = defineUnit({
      name: 'テスト・メインフェイズの始め',
      level: 1,
      bp: 1000,
      sp: 1000,
      abilities: [triggeredAbility('メインフェイズの始め', function* () {})],
    })
    const board = putOnSquare(
      startedDuel(),
      { row: 2, column: 1 },
      instantiate({ id: '先攻のユニット', card: watcher, owner: '先攻' }),
    )
    const breaks = breaksOfPasses(board, 2)
    const main = breaks.find(({ turn }) => turn.phase === 'メインフェイズ')

    expect(main?.triggered).toEqual([])
  })
})

// 総合ルール 第3部 第10章 4（ADR-0081）
describe('リカバリーフェイズのやり直しの切れ目の盤面', () => {
  const booster = defineUnit({
    name: 'テスト・ターンの終わりに強化',
    level: 1,
    bp: 1000,
    sp: 1000,
    abilities: [
      triggeredAbility('ターンの終わり', function* (duel) {
        const self = duel.self()
        if (self !== undefined) yield* createContinuousEffect('ターンの終わりまで', bpPlus(self, 1000))
      }),
    ],
  })

  it('やり直すたびに、その処理を終えた時点の盤面を 1 つ書き留める', () => {
    const board = putOnSquare(
      startedDuel(),
      { row: 2, column: 1 },
      instantiate({ id: '強化するユニット', card: booster, owner: '先攻' }),
    )
    // リカバリーフェイズが始まった盤面から、ターンが終わるまで放棄を続ける。
    let current = advanceTo(board, 1, 'リカバリーフェイズ')
    const kept: DuelState[] = []
    while (current.turn.number === 1) {
      const passed = pass(current)
      current = passed.state
      kept.push(...passed.phaseBreaks)
    }

    const recoveries = kept.filter(({ turn }) => turn.number === 1 && turn.phase === 'リカバリーフェイズ')
    // やり直しの回の切れ目では、「ターンの終わりまで」の効果がすでに終わっている。
    expect(recoveries).toHaveLength(1)
    expect(recoveries[0]?.createdContinuousEffects).toEqual([])
    expect(kept.at(-1)?.turn.number).toBe(2)
  })
})

// 総合ルール 第3部 第1章 6（ADR-0081）
describe('デュエルの準備の切れ目の盤面', () => {
  it('初手を配る前の盤面が、準備の結果に含まれる。準備した盤面の並びは空', () => {
    const preparation = prepareDuel({ decks: [testDeck('席0'), testDeck('席1')], seed: 20260809 })
    if (preparation.kind !== '準備完了') throw new Error('準備できるデッキのはずだった')
    const { state, beforeDealing } = preparation

    expect(state.phaseBreaks).toEqual([])
    for (const player of ['先攻', '後攻'] as const satisfies readonly Player[]) {
      expect(cardsIn(beforeDealing, player, '手札')).toHaveLength(0)
      expect(cardsIn(beforeDealing, player, '山札')).toHaveLength(60)
      // 配る前の山札の上から 5 枚が、そのまま初手になる。
      expect(cardsIn(beforeDealing, player, '山札').slice(0, 5)).toEqual(cardsIn(state, player, '手札'))
    }
    expect(beforeDealing.log).toEqual([])
    expect(beforeDealing.phaseBreaks).toEqual([])
  })
})

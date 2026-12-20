import type { CardId, WireCardInstance, WirePerspective } from '@revolution/engine'
import { describe, expect, it } from 'vitest'

import {
  arrivalOf,
  battleDamaged,
  battleEnded,
  battleStarted,
  battleStepped,
  endOfBattleResolved,
  judgmentEnded,
  judgmentStarted,
  ruleDiscarded,
  withEvents,
} from './act-test-support.js'
import { NO_TIMELINE, animationAt, receiveBoards, skipAnimations } from './animation-clock.js'
import type { AnimationTimeline, BoardArrival } from './animation-clock.js'
import { battleStepLabel, fallDelays, isBattleAct } from './battle-acts.js'
import { movingSpansOf } from './phase-acts.js'
import { emptyBoard, instance, unitFace } from './test-support.js'

/*
 * バトルの場面の割り方と時刻（ADR-0080・ADR-0081）。時刻はミリ秒で、対戦画面の仕様書の「バトル」と「捨札に置かれる
 * ユニット」のとおり。自分は先攻で、自分のユニットが、中央エリア・中にいる相手のユニットへ移動してバトルが始まる。
 *
 * ダメージステップでは、ユニットは自分の BP の値のバトルダメージを与え（総合ルール 第3部 第15章 1）、受けたダメージが
 * BP 以上になったユニットをルールで捨札に置く（同 第4部 第14章 4-6）。盤面は、どれもその決まりで成り立つ値にしてある。
 */

const unit = (name: string, owner: '先攻' | '後攻', trackingId: number, bp: number, keywords: readonly string[] = []): WireCardInstance =>
  instance(name, owner, { trackingId, card: unitFace(name, { bp, keywords: keywords as never }) })

/** BP 5000 の自分のユニット。 */
const OWN = unit('自分のユニット', '先攻', 11, 5000)
/** BP 5000 の相手のユニット。 */
const ENEMY = unit('相手のユニット', '後攻', 21, 5000)
/** BP 3000 の相手のユニット。自分のユニットとバトルすると、相手のユニットだけが倒れる。 */
const SMALL_ENEMY = unit('小さい相手のユニット', '後攻', 21, 3000)
/** 「元気」を持つ、BP 5000 の自分のユニット（総合ルール 第5部 第8章 2）。 */
const PEP = unit('元気な自分のユニット', '先攻', 11, 5000, ['元気'])
/** 「元気」を持つ、BP 3000 の自分のユニット。 */
const SMALL_PEP = unit('小さい元気な自分のユニット', '先攻', 11, 3000, ['元気'])

function duel(own: WireCardInstance = OWN, enemy: WireCardInstance = ENEMY): WirePerspective {
  const board = emptyBoard('先攻')
  return { ...board, squares: board.squares.map((cards, at) => (at === 4 ? [enemy] : at === 7 ? [own] : cards)) }
}

/** `before` を表示し終えた並びに、メッセージを時刻 0 に続けて届ける。 */
function playing(before: WirePerspective, arrivals: readonly BoardArrival[]): AnimationTimeline {
  const shown = receiveBoards(NO_TIMELINE, { perspective: before, eventBreaks: [], animateFrom: before.log.length }, -1)
  return arrivals.reduce((timeline, arrival) => receiveBoards(timeline, arrival, 0), shown)
}

/** 優先権の放棄ごとに、1 つずつ別のメッセージで届ける。1 つのメッセージに複数の盤面がある時は、最後以外が途中の盤面。 */
function inMessages(before: WirePerspective, messages: readonly (readonly WirePerspective[])[]): readonly BoardArrival[] {
  let last = before
  return messages.map((boards) => {
    const arrival = arrivalOf(last, ...boards)
    last = boards.at(-1)!
    return arrival
  })
}

const actAt = (timeline: AnimationTimeline, now: number): string | undefined => animationAt(timeline, now).act?.act.kind
const zoomAt = (timeline: AnimationTimeline, now: number): number => animationAt(timeline, now).battleZoom
const stepAt = (timeline: AnimationTimeline, now: number): string | undefined => animationAt(timeline, now).board!.battles.at(-1)?.step
const discardsAt = (timeline: AnimationTimeline, now: number, player: '先攻' | '後攻'): number => animationAt(timeline, now).board!.zones[player].捨札.length
const damageAt = (timeline: AnimationTimeline, now: number, id: CardId): number | undefined =>
  animationAt(timeline, now).board!.squares.flat().find((card) => card.id === id)?.damage
/** 操作ログに表示している、ルールの捨札の行の数。 */
const discardLinesAt = (timeline: AnimationTimeline, now: number): number =>
  animationAt(timeline, now).board!.log.filter(({ event }) => event.kind === 'ルールで捨札に置かれた').length
/** 並びにある場面の動き。 */
const actsOf = (timeline: AnimationTimeline): readonly (string | undefined)[] => timeline.scenes.map(({ act }) => act?.kind)

/** バトルの開始から、第2ダメージステップの前までのメッセージ（「元気」を持つユニットがいない）。 */
function untilSecondDamage(before: WirePerspective, own: WireCardInstance = OWN, enemy: WireCardInstance = ENEMY): readonly WirePerspective[][] {
  const started = battleStarted(before, own, enemy)
  const first = battleStepped(started, '第１ダメージステップ')
  return [[started], [first], [battleStepped(first, '第２バトルステップ')]]
}

/** 最後のメッセージの盤面から、バトル終了ステップと、バトルの終わりのメッセージ。 */
function ending(last: WirePerspective): readonly WirePerspective[][] {
  const endStep = battleStepped(last, 'バトル終了ステップ')
  return [[endStep], [battleEnded(endOfBattleResolved(endStep))]]
}

describe('バトルの場面の並び', () => {
  it('両方が倒れる: 広がる 0.25 秒・第1バトルステップ 0.6 秒・何も起きないステップ 0.3 秒ずつ・ぶつかって数字 1.1 秒・捨札へ 0.76 秒・バトル終了ステップ 0.6 秒・戻る 0.25 秒（総合ルール 第3部 第11章 3、第3部 第15章 1、第4部 第14章 4-6、第3部 第16章 1-1）', () => {
    const before = duel()
    const steps = untilSecondDamage(before)
    const damaged = battleDamaged(steps.at(-1)![0]!, '第２ダメージステップ', [
      { from: OWN.id, amount: 5000 },
      { from: ENEMY.id, amount: 5000 },
    ])
    const discarded = ruleDiscarded(damaged, [ENEMY.id, OWN.id])
    const timeline = playing(before, inMessages(before, [...steps, [damaged, discarded], ...ending(discarded)]))

    // 広がる。
    expect(actAt(timeline, 0)).toBe('バトルの開始')
    expect(zoomAt(timeline, 0)).toBe(0)
    expect(zoomAt(timeline, 125)).toBeCloseTo(0.5)
    expect(zoomAt(timeline, 250)).toBe(1)
    expect(actAt(timeline, 599)).toBe('バトルの開始')
    // 何も起きないステップ。
    expect(actAt(timeline, 600)).toBe('バトルのステップ')
    expect(actAt(timeline, 900)).toBe('バトルのステップ')
    // ぶつかってから、数字と一緒にダメージの表示を変更する。
    expect(actAt(timeline, 1200)).toBe('バトルダメージ')
    // 手順の帯とステップの一覧は、ぶつかる前から第2ダメージステップにする。
    expect(stepAt(timeline, 1200)).toBe('第２ダメージステップ')
    expect(damageAt(timeline, 1499, ENEMY.id)).toBe(0)
    expect(damageAt(timeline, 1500, ENEMY.id)).toBe(5000)
    // 数字が消える 0.3 秒前に暗くする。
    expect(animationAt(timeline, 1999).actedCards.get(ENEMY.trackingId!)).toBeUndefined()
    expect(animationAt(timeline, 2000).actedCards.get(ENEMY.trackingId!)).toBe('倒れる')
    // 数字が消えてから動く。同じスクエアの 2 枚は、持ち主が違ってもずらす。
    expect(actAt(timeline, 2300)).toBe('捨札へ動く')
    expect(animationAt(timeline, 2300).actedCards.get(ENEMY.trackingId!)).toBe('動いている')
    expect(animationAt(timeline, 2300).actedCards.get(OWN.trackingId!)).toBe('倒れる')
    expect(animationAt(timeline, 2360).actedCards.get(OWN.trackingId!)).toBe('動いている')
    // 着いた時に捨札の枚数が変化する。
    expect(discardsAt(timeline, 2799, '後攻')).toBe(0)
    expect(discardsAt(timeline, 2800, '後攻')).toBe(1)
    expect(discardsAt(timeline, 2859, '先攻')).toBe(0)
    expect(discardsAt(timeline, 2860, '先攻')).toBe(1)
    // 着いた後も、拡大は続ける。
    expect(zoomAt(timeline, 3000)).toBe(1)
    // バトル終了ステップは、場面の始めから、手順の帯とステップの一覧をバトル終了ステップにする。
    expect(actAt(timeline, 3060)).toBe('バトルのステップ')
    expect(stepAt(timeline, 3059)).toBe('第２ダメージステップ')
    expect(stepAt(timeline, 3060)).toBe('バトル終了ステップ')
    // 勝敗の行も、バトル終了ステップの場面の始めから操作ログに表示する（総合ルール 第3部 第16章 1-1）。
    expect(animationAt(timeline, 3060).board!.log.at(-1)?.event.kind).toBe('バトルの勝敗が決まった')
    // 戻る。
    expect(actAt(timeline, 3660)).toBe('バトルの終了')
    expect(zoomAt(timeline, 3660 + 125)).toBeCloseTo(0.5)
    expect(animationAt(timeline, 3909).board!.battles).toHaveLength(1)
    expect(zoomAt(timeline, 3910)).toBe(0)
    expect(animationAt(timeline, 3910).caughtUp).toBe(true)
  })

  it('捨札へ動いている間は、操作ログにルールの捨札の行を表示せず、最後の 1 枚が着いた時に表示する', () => {
    const before = duel()
    const steps = untilSecondDamage(before)
    const damaged = battleDamaged(steps.at(-1)![0]!, '第２ダメージステップ', [
      { from: OWN.id, amount: 5000 },
      { from: ENEMY.id, amount: 5000 },
    ])
    const discarded = ruleDiscarded(damaged, [ENEMY.id, OWN.id])
    const timeline = playing(before, inMessages(before, [...steps, [damaged, discarded]]))

    // 動き始める前・動いている間・1 枚目が着いた後。
    for (const now of [2000, 2299, 2300, 2800, 2859]) expect(discardLinesAt(timeline, now)).toBe(0)
    // 2 枚目が着いた後。
    expect(discardLinesAt(timeline, 2860)).toBe(1)
  })

  it('片方だけが倒れる: 倒れない側は暗くせず、動かさない（総合ルール 第3部 第15章 1、第4部 第14章 4-6）', () => {
    const before = duel(OWN, SMALL_ENEMY)
    const steps = untilSecondDamage(before, OWN, SMALL_ENEMY)
    const damaged = battleDamaged(steps.at(-1)![0]!, '第２ダメージステップ', [
      { from: OWN.id, amount: 5000 },
      { from: SMALL_ENEMY.id, amount: 3000 },
    ])
    const discarded = ruleDiscarded(damaged, [SMALL_ENEMY.id])
    const timeline = playing(before, inMessages(before, [...steps, [damaged, discarded], ...ending(discarded)]))

    expect(animationAt(timeline, 2000).actedCards.get(OWN.trackingId!)).toBeUndefined()
    expect(animationAt(timeline, 2300).actedCards.get(SMALL_ENEMY.trackingId!)).toBe('動いている')
    expect(animationAt(timeline, 2300).actedCards.get(OWN.trackingId!)).toBeUndefined()
    expect(discardsAt(timeline, 2800, '後攻')).toBe(1)
    // 1 枚だけなので、0.5 秒で着き、0.2 秒置いてバトル終了ステップへ進む。
    expect(actAt(timeline, 2999)).toBe('捨札へ動く')
    expect(actAt(timeline, 3000)).toBe('バトルのステップ')
  })

  it('「元気」を持つ自分のユニットが先に倒す: 第1ダメージステップで倒し、第2ダメージステップは「バトルダメージなし」を 1 秒表示する（総合ルール 第3部 第13章 1、第5部 第8章 2、第3部 第15章 1）', () => {
    const before = duel(PEP, ENEMY)
    const started = battleStarted(before, PEP, ENEMY)
    const damaged = battleDamaged(started, '第１ダメージステップ', [{ from: PEP.id, amount: 5000 }])
    const discarded = ruleDiscarded(damaged, [ENEMY.id])
    const second = battleStepped(discarded, '第２バトルステップ')
    const none = battleStepped(second, '第２ダメージステップ')
    const timeline = playing(before, inMessages(before, [[started], [damaged, discarded], [second], [none], ...ending(none)]))

    expect(actAt(timeline, 600)).toBe('バトルダメージ')
    expect(damageAt(timeline, 900, ENEMY.id)).toBe(5000)
    // 1 枚だけなので、数字の後 0.5 秒で着き、0.2 秒置く。
    expect(actAt(timeline, 1700)).toBe('捨札へ動く')
    expect(actAt(timeline, 2400)).toBe('バトルのステップ')
    expect(actAt(timeline, 2700)).toBe('バトルダメージなし')
    expect(actAt(timeline, 3699)).toBe('バトルダメージなし')
    expect(actAt(timeline, 3700)).toBe('バトルのステップ')
  })

  it('「元気」を持つ自分のユニットの BP が低い: 第1ダメージステップで自分だけが動き、第2ダメージステップで相手だけが動く（総合ルール 第3部 第13章 1、第5部 第8章 2、第3部 第15章 1）', () => {
    const before = duel(SMALL_PEP, ENEMY)
    const started = battleStarted(before, SMALL_PEP, ENEMY)
    const first = battleDamaged(started, '第１ダメージステップ', [{ from: SMALL_PEP.id, amount: 3000 }])
    const second = battleStepped(first, '第２バトルステップ')
    const damaged = battleDamaged(second, '第２ダメージステップ', [{ from: ENEMY.id, amount: 5000 }])
    const discarded = ruleDiscarded(damaged, [SMALL_PEP.id])
    const timeline = playing(before, inMessages(before, [[started], [first], [second], [damaged, discarded], ...ending(discarded)]))

    const hitsAt = (now: number) => {
      const act = animationAt(timeline, now).act?.act
      return act?.kind === 'バトルダメージ' ? act.hits.map(({ by }) => by) : undefined
    }
    expect(hitsAt(600)).toEqual(['先攻'])
    // 倒れない時は、数字の後 0.2 秒置いて次へ進む。
    expect(actAt(timeline, 600 + 1300 - 1)).toBe('バトルダメージ')
    expect(actAt(timeline, 1900)).toBe('バトルのステップ')
    expect(hitsAt(2200)).toEqual(['後攻'])
    expect(actAt(timeline, 3300)).toBe('捨札へ動く')
  })

  it('「元気」を持つユニットがいないバトルの第1ダメージステップは、何も表示せず 0.3 秒で進む（総合ルール 第3部 第13章 1）', () => {
    const before = duel()
    const timeline = playing(before, inMessages(before, untilSecondDamage(before)))
    const act = animationAt(timeline, 600).act?.act
    expect(act).toEqual({ kind: 'バトルのステップ', step: '第１ダメージステップ', long: false })
  })

  it('動きを減らす設定でも、長さは変更せず、ぶつからずにすぐ数字とダメージの表示を変更する', () => {
    const before = duel(OWN, SMALL_ENEMY)
    const steps = untilSecondDamage(before, OWN, SMALL_ENEMY)
    const damaged = battleDamaged(steps.at(-1)![0]!, '第２ダメージステップ', [
      { from: OWN.id, amount: 5000 },
      { from: SMALL_ENEMY.id, amount: 3000 },
    ])
    const discarded = ruleDiscarded(damaged, [SMALL_ENEMY.id])
    const timeline = playing(before, inMessages(before, [...steps, [damaged, discarded], ...ending(discarded)]))
    const still = { reducedMotion: true }

    expect(animationAt(timeline, 1, still).battleZoom).toBe(1)
    expect(animationAt(timeline, 1200, still).board!.squares[4]!.find(({ id }) => id === SMALL_ENEMY.id)?.damage).toBe(5000)
    expect(animationAt(timeline, 2300, still).act?.act.kind).toBe('捨札へ動く')
    expect(animationAt(timeline, 2300, still).actedCards.get(SMALL_ENEMY.trackingId!)).toBeUndefined()
    expect(animationAt(timeline, 2300, still).board!.zones.後攻.捨札).toHaveLength(1)
  })
})

/**
 * 中央エリアを指定してプレイした自分のユニットが、小さい相手のユニットとバトルして勝つ所。第2ダメージステップで相手の
 * ユニットだけが倒れ（総合ルール 第3部 第15章 1、第4部 第14章 4-6）、自分のユニットが勝者になる（同 第3部 第16章 1-1）。
 * 返すのは、バトル終了ステップを始めた盤面までのメッセージで、最後の盤面はバトル終了ステップの盤面である。
 */
function untilPlayedUnitWins(): { readonly before: WirePerspective; readonly messages: readonly WirePerspective[][]; readonly endStep: WirePerspective } {
  const before = { ...duel(OWN, SMALL_ENEMY), playedIntoCenter: [OWN.id] }
  const steps = untilSecondDamage(before, OWN, SMALL_ENEMY)
  const damaged = battleDamaged(steps.at(-1)![0]!, '第２ダメージステップ', [
    { from: OWN.id, amount: 5000 },
    { from: SMALL_ENEMY.id, amount: 3000 },
  ])
  const fallen = ruleDiscarded(damaged, [SMALL_ENEMY.id])
  const endStep = battleStepped(fallen, 'バトル終了ステップ')
  return { before, messages: [...steps, [damaged, fallen], [endStep]], endStep }
}

/** 第2ダメージステップ（1.2 秒から 1.1 秒）と、相手のユニットが捨札へ動く 0.7 秒の後、バトル終了ステップが始まる時刻。 */
const END_STEP_AT = 1200 + 1100 + 700

describe('バトル終了ステップでルールで捨札に置かれるユニット', () => {
  it('中央エリアを指定してプレイしたユニットは、数字を表示せず、暗くしてから捨札へ動かし、その後に枠を縮める（総合ルール 第3部 第16章 2-2、第4部 第14章 4-10）', () => {
    const { before, messages, endStep } = untilPlayedUnitWins()
    const discarded = ruleDiscarded(endStep, [OWN.id])
    const ended = battleEnded(endOfBattleResolved(discarded))
    const timeline = playing(before, inMessages(before, [...messages, [discarded, ended]]))

    // バトル終了ステップ 0.6 秒の後。
    const at = END_STEP_AT + 600
    expect(stepAt(timeline, END_STEP_AT)).toBe('バトル終了ステップ')
    expect(actAt(timeline, at)).toBe('捨札へ動く')
    expect(animationAt(timeline, at).act?.act).toMatchObject({ falls: [{ delay: 300 }] })
    expect(animationAt(timeline, at).actedCards.get(OWN.trackingId!)).toBe('倒れる')
    expect(animationAt(timeline, at + 300).actedCards.get(OWN.trackingId!)).toBe('動いている')
    expect(discardsAt(timeline, at + 799, '先攻')).toBe(0)
    expect(discardsAt(timeline, at + 800, '先攻')).toBe(1)
    // 暗くしている間と動いている間は、操作ログに捨札の行を表示しない。
    expect(discardLinesAt(timeline, at + 799)).toBe(1)
    expect(discardLinesAt(timeline, at + 800)).toBe(2)
    expect(zoomAt(timeline, at + 800)).toBe(1)
    expect(actAt(timeline, at + 1000)).toBe('バトルの終了')
  })

  it('バトルの終わりの処理を済ませた盤面が最後の盤面として届いても、捨札へ動かす（総合ルール 第3部 第16章 2-2）', () => {
    const { before, messages, endStep } = untilPlayedUnitWins()
    const resolved = endOfBattleResolved(ruleDiscarded(endStep, [OWN.id]))
    const timeline = playing(before, inMessages(before, [...messages, [resolved]]))
    expect(actAt(timeline, END_STEP_AT + 600)).toBe('捨札へ動く')
  })

  it('自動で優先権を放棄して 1 つのメッセージで届いても、バトル終了ステップを始めから表示し、捨札へ動かす（総合ルール 第3部 第16章 1-1、第3部 第16章 2-2）', () => {
    const { before, messages, endStep } = untilPlayedUnitWins()
    const [damaged, fallen] = messages.at(-2)!
    const discarded = ruleDiscarded(endStep, [OWN.id])
    const ended = battleEnded(endOfBattleResolved(discarded))
    // バトル終了ステップを始めた所は、途中の盤面として書き留められない。
    const timeline = playing(before, inMessages(before, [...messages.slice(0, -2), [damaged!, fallen!, discarded, ended]]))

    expect(stepAt(timeline, END_STEP_AT)).toBe('バトル終了ステップ')
    expect(actAt(timeline, END_STEP_AT + 600)).toBe('捨札へ動く')
    expect(animationAt(timeline, END_STEP_AT + 600).act?.act).toMatchObject({ falls: [{ delay: 300 }] })
  })

  it('勝って誘発した能力を解決した後に、両方が優先権を放棄して捨札に置いた時も、捨札へ動かす（総合ルール 第3部 第16章 1、第3部 第16章 2-2）', () => {
    const { before, messages, endStep } = untilPlayedUnitWins()
    const resolvedAbility = withEvents(endStep, { kind: '能力を解決した', controller: '先攻', source: undefined, via: '誘発' } as never)
    const discarded = ruleDiscarded(resolvedAbility, [OWN.id])
    const ended = battleEnded(endOfBattleResolved(discarded))
    const timeline = playing(before, inMessages(before, [...messages, [resolvedAbility], [discarded, ended]]))

    expect(actsOf(timeline).filter((kind) => kind === '捨札へ動く')).toHaveLength(2)
    expect(actsOf(timeline).at(-2)).toBe('捨札へ動く')
  })

  it('間に別のスクエアのバトルを挟んで元のバトルに戻った後も、捨札へ動かす（総合ルール 第3部 第11章 2-1、第3部 第16章 2-2）', () => {
    const second = unit('もう1体の自分', '先攻', 12, 2000)
    const third = unit('もう1体の相手', '後攻', 22, 2000)
    const before = { ...duel(), playedIntoCenter: [OWN.id] }
    const outerEnd = battleStepped(battleStarted(before, OWN, ENEMY), 'バトル終了ステップ')
    const inner = battleStarted({ ...outerEnd, squares: outerEnd.squares.map((cards, at) => (at === 3 ? [third] : at === 6 ? [second] : cards)) }, second, third, { row: 1, column: 0 })
    const innerEnd = battleStepped(inner, 'バトル終了ステップ')
    const resumed = battleEnded(endOfBattleResolved(innerEnd))
    const discarded = ruleDiscarded(resumed, [OWN.id])
    const ended = battleEnded(endOfBattleResolved(discarded))
    const timeline = playing(outerEnd, inMessages(outerEnd, [[inner], [innerEnd], [resumed], [discarded, ended]]))

    expect(actsOf(timeline)).toContain('捨札へ動く')
  })

  it('効果の後のルールの捨札は、効果の帯を見せてから、暗くして捨札へ動かす（総合ルール 第4部 第14章 2）', () => {
    const before = battleStepped(battleStarted(duel(), OWN, ENEMY), '第２バトルステップ')
    const resolved = withEvents(before, { kind: '能力を解決した', controller: '先攻', source: undefined, via: '発動' } as never)
    const discarded = ruleDiscarded(resolved, [ENEMY.id])
    const timeline = playing(before, inMessages(before, [[resolved, discarded]]))

    expect(actsOf(timeline).filter((kind) => kind !== undefined)).toEqual(['効果の帯', '捨札へ動く'])
    // 効果の帯の間は、まだスクエアにいる。
    expect(animationAt(timeline, 999).board!.squares.flat().map(({ id }) => id)).toContain(ENEMY.id)
    const ends = Math.max(...timeline.scenes.map(({ startsAt, durationMs }) => startsAt + durationMs))
    expect(animationAt(timeline, ends)).toMatchObject({ caughtUp: true, board: discarded })
  })
})

describe('バトルの途中で別のスクエアのバトルが始まった時', () => {
  it('前の枠を縮めてから新しい枠を広げ、新しいバトルが終わったら元の枠を広げ直す（総合ルール 第3部 第11章 2-1）', () => {
    const second = instance('もう1体の自分', '先攻', { trackingId: 12 })
    const third = instance('もう1体の相手', '後攻', { trackingId: 22 })
    const outer = battleStarted(duel(), OWN, ENEMY)
    const inner = battleStarted(outer, second, third, { row: 1, column: 0 })
    const innerEnd = battleStepped(inner, 'バトル終了ステップ')
    const resumed = battleEnded(innerEnd)
    const timeline = playing(outer, inMessages(outer, [[inner], [innerEnd], [resumed]]))

    expect(actAt(timeline, 0)).toBe('拡大をやめる')
    expect(animationAt(timeline, 0).board!.battles).toHaveLength(1)
    expect(zoomAt(timeline, 125)).toBeCloseTo(0.5)
    expect(actAt(timeline, 250)).toBe('バトルの開始')
    expect(animationAt(timeline, 250).board!.battles.at(-1)!.square).toEqual({ row: 1, column: 0 })
    expect(zoomAt(timeline, 500)).toBe(1)
    // 新しいバトルのバトル終了ステップ 0.6 秒の後に縮め、元のバトルの枠を広げ直す。
    expect(actAt(timeline, 850 + 600)).toBe('バトルの終了')
    expect(actAt(timeline, 850 + 600 + 250)).toBe('拡大に戻る')
    expect(animationAt(timeline, 850 + 600 + 250).board!.battles.at(-1)!.square).toEqual({ row: 1, column: 1 })
    expect(zoomAt(timeline, 850 + 600 + 500)).toBe(1)
  })
})

describe('複数のメッセージにまたがるバトル', () => {
  it('間が空いて届いても、拡大したまま止まり、続きが届いたら拡大し直さずに続ける', () => {
    const before = duel()
    const [started, first] = untilSecondDamage(before).map(([board]) => board!)
    const shown = receiveBoards(NO_TIMELINE, { perspective: before, eventBreaks: [], animateFrom: 0 }, -1)
    const waiting = receiveBoards(shown, arrivalOf(before, started!), 0)

    // 第1バトルステップの後、手を選べる間は拡大したまま追いつく。
    expect(animationAt(waiting, 5000)).toMatchObject({ caughtUp: true, battleZoom: 1 })
    const resumed = receiveBoards(waiting, arrivalOf(started!, first!), 5000)
    expect(animationAt(resumed, 5000).act?.act.kind).toBe('バトルのステップ')
    expect(animationAt(resumed, 5000).battleZoom).toBe(1)
  })

  it('飛ばすと、拡大した状態の最新の盤面にし、動きかけのものを残さない', () => {
    const before = duel(OWN, SMALL_ENEMY)
    const steps = untilSecondDamage(before, OWN, SMALL_ENEMY)
    const damaged = battleDamaged(steps.at(-1)![0]!, '第２ダメージステップ', [
      { from: OWN.id, amount: 5000 },
      { from: SMALL_ENEMY.id, amount: 3000 },
    ])
    const discarded = ruleDiscarded(damaged, [SMALL_ENEMY.id])
    const timeline = playing(before, inMessages(before, [...steps, [damaged, discarded]]))

    for (const now of [100, 1300, 1800, 2400, 2700]) {
      const skipped = animationAt(skipAnimations(timeline, now), now)
      expect(skipped).toMatchObject({ caughtUp: true, battleZoom: 1, act: undefined })
      expect(skipped.actedCards.size).toBe(0)
      expect(skipped.board!.zones.後攻.捨札).toHaveLength(1)
    }
  })

  it('バトル中に手を選べる状態で入り直すと、演出なしで拡大した状態にする', () => {
    const started = battleStarted(duel(), OWN, ENEMY)
    const timeline = receiveBoards(NO_TIMELINE, { perspective: started, eventBreaks: [], animateFrom: started.log.length }, 0)
    expect(animationAt(timeline, 0)).toMatchObject({ caughtUp: true, battleZoom: 1, act: undefined })
  })

  it('途中の盤面が省略された盤面（古いサーバ）は、例外を出さず、場面に割らず、拡大もしない（今までと同じ見え方）', () => {
    const before = duel(OWN, SMALL_ENEMY)
    const steps = untilSecondDamage(before, OWN, SMALL_ENEMY)
    const damaged = battleDamaged(steps.at(-1)![0]!, '第２ダメージステップ', [
      { from: OWN.id, amount: 5000 },
      { from: SMALL_ENEMY.id, amount: 3000 },
    ])
    const discarded = ruleDiscarded(damaged, [SMALL_ENEMY.id])
    const old = { perspective: discarded, animateFrom: before.log.length }
    const timeline = playing(before, [old])
    expect(animationAt(timeline, 0)).toMatchObject({ act: undefined, caughtUp: true, battleZoom: 0, battleStaged: false, battleUnstaged: true })
    // 飛ばしても、入り直しても（演出の起点が無い）、拡大しない。
    expect(animationAt(skipAnimations(timeline, 0), 0)).toMatchObject({ battleZoom: 0, battleUnstaged: true })
    expect(animationAt(receiveBoards(NO_TIMELINE, { perspective: discarded }, 0), 0)).toMatchObject({ battleZoom: 0, battleUnstaged: true })
    // 今のサーバは、入り直した時にも空の並びを送るので、拡大する。
    expect(animationAt(receiveBoards(NO_TIMELINE, { perspective: discarded, eventBreaks: [], animateFrom: discarded.log.length }, 0), 0)).toMatchObject({
      battleZoom: 1,
      battleUnstaged: false,
    })
  })
})

describe('バトルの途中のスマッシュ判定', () => {
  it('判定の前に拡大をやめ、判定の間は拡大せず、判定が終わったら拡大に戻る（総合ルール 第3部 第11章 2-2）', () => {
    const started = battleStarted({ ...duel(), damage: { 先攻: 1000, 後攻: 0 } }, OWN, ENEMY)
    const judging = judgmentStarted(started, '先攻')
    const ended = judgmentEnded(judging)
    const timeline = playing(started, inMessages(started, [[judging], [ended]]))

    expect(actAt(timeline, 0)).toBe('拡大をやめる')
    expect(zoomAt(timeline, 125)).toBeCloseTo(0.5)
    expect(actAt(timeline, 250)).toBe('判定の開始')
    expect(zoomAt(timeline, 250)).toBe(0)
    expect(actAt(timeline, 1750)).toBe('判定の終了')
    expect(zoomAt(timeline, 1750)).toBe(0)
    expect(actAt(timeline, 2750)).toBe('拡大に戻る')
    expect(zoomAt(timeline, 2750 + 125)).toBeCloseTo(0.5)
    expect(zoomAt(timeline, 3000)).toBe(1)
  })
})

describe('盤面を選ぶ選択の後', () => {
  it('拡大をやめていた時は、届いた盤面を拡大しないで見せ、見せ終えたら拡大に戻る', () => {
    const started = battleStarted(duel(), OWN, ENEMY)
    const shown = receiveBoards(NO_TIMELINE, { perspective: started, eventBreaks: [], animateFrom: started.log.length }, -1)
    const next = battleStepped(started, '第１ダメージステップ')
    const timeline = receiveBoards(shown, arrivalOf(started, next), 0, { aside: true })

    expect(zoomAt(timeline, 0)).toBe(0)
    expect(actAt(timeline, 299)).toBe('バトルのステップ')
    expect(zoomAt(timeline, 299)).toBe(0)
    expect(actAt(timeline, 300)).toBe('拡大に戻る')
    expect(zoomAt(timeline, 425)).toBeCloseTo(0.5)
    expect(animationAt(timeline, 550)).toMatchObject({ caughtUp: true, battleZoom: 1 })
  })
})

describe('捨札へ動く遅れ', () => {
  it('持ち主ごとに 0.12 秒ずつずらし、ずれの合計は 0.5 秒まで。同じスクエアの 2 枚は、持ち主が違ってもずらす', () => {
    const board = emptyBoard('先攻')
    const units = Array.from({ length: 6 }, (_, at) => instance(`相手の${at}`, '後攻', { trackingId: 30 + at }))
    const placed = { ...board, squares: board.squares.map((cards, at) => (at < 6 ? [units[at]!] : at === 6 ? [OWN] : cards)) }
    const delays = fallDelays(placed, [...units, OWN].map((card) => ({ card, trackingId: card.trackingId })))
    expect(delays.slice(0, 6).map(({ delay }) => delay)).toEqual([0, 100, 200, 300, 400, 500])
    expect(delays[6]!.delay).toBe(0)

    const both = { ...board, squares: board.squares.map((cards, at) => (at === 4 ? [ENEMY, OWN] : cards)) }
    expect(fallDelays(both, [ENEMY, OWN].map((card) => ({ card, trackingId: card.trackingId }))).map(({ delay }) => delay)).toEqual([0, 60])
  })
})

describe('毎フレーム塗り直す時間', () => {
  it('止めて表示している間・暗くしている間・広がる動きの間は、場面の中の動きを塗り直さない', () => {
    expect(movingSpansOf({ kind: 'バトルダメージなし' }, false)).toEqual([
      { from: 0, until: 150 },
      { from: 850, until: 1000 },
    ])
    // バトル終了ステップの捨札は、暗くしている 0.3 秒の後から動く。
    const falls = [{ card: OWN, trackingId: OWN.trackingId, delay: 300 }]
    expect(movingSpansOf({ kind: '捨札へ動く', falls }, false)).toEqual([{ from: 300, until: 800 }])
    // 広がる・戻る動きは、拡大した枠が塗る。
    for (const kind of ['バトルの開始', 'バトルの終了', '拡大をやめる', '拡大に戻る'] as const) expect(movingSpansOf({ kind }, false)).toEqual([])
  })
})

describe('手順の帯のステップの名前', () => {
  it('全角の数字を半角にする', () => {
    expect(battleStepLabel('第１ダメージステップ')).toBe('第1ダメージステップ')
    expect(battleStepLabel('バトル終了ステップ')).toBe('バトル終了ステップ')
  })
})

describe('バトルの動きの判定', () => {
  it('拡大の進み具合を計算する側と動きを塗る側が使う判定は、バトルの動きの 8 種類だけを、バトルの動きとする', () => {
    const battle = ['バトルの開始', 'バトルのステップ', 'バトルダメージ', 'バトルダメージなし', '捨札へ動く', 'バトルの終了', '拡大をやめる', '拡大に戻る']
    const others = ['スマッシュ', '判定の開始', 'めくる', '裏返す', '判定の終了', '効果の帯', '結果の帯']
    expect(battle.filter((kind) => isBattleAct({ kind }))).toEqual(battle)
    expect(others.filter((kind) => isBattleAct({ kind }))).toEqual([])
  })
})

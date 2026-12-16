import type { CardId, WirePerspective } from '@revolution/engine'
import { describe, expect, it } from 'vitest'

import { arrivalOf, battleDamaged, battleEnded, battleStarted, battleStepped, judgmentEnded, judgmentStarted, ruleDiscarded } from './act-test-support.js'
import { NO_TIMELINE, animationAt, receiveBoards, skipAnimations } from './animation-clock.js'
import type { AnimationTimeline, BoardArrival } from './animation-clock.js'
import { battleStepLabel, fallDelays } from './battle-acts.js'
import { emptyBoard, instance, unitFace } from './test-support.js'

/*
 * バトルの場面の割り方と時刻（ADR-0080・ADR-0081）。時刻はミリ秒で、対戦画面の仕様書の「バトル」と「捨札に置かれる
 * ユニット」のとおり。自分は先攻で、自分のユニットが、中央エリア・中にいる相手のユニットへ移動してバトルが始まる。
 */

const OWN = instance('自分のユニット', '先攻', { trackingId: 11, card: unitFace('自分のユニット', { bp: 4500 }) })
const ENEMY = instance('相手のユニット', '後攻', { trackingId: 21, card: unitFace('相手のユニット', { bp: 5000 }) })

function duel(): WirePerspective {
  const board = emptyBoard('先攻')
  return { ...board, squares: board.squares.map((cards, at) => (at === 4 ? [ENEMY] : at === 7 ? [OWN] : cards)) }
}

/** `before` を表示し終えた並びに、メッセージを時刻 0 に続けて届ける。 */
function playing(before: WirePerspective, arrivals: readonly BoardArrival[]): AnimationTimeline {
  const shown = receiveBoards(NO_TIMELINE, { perspective: before, animateFrom: before.log.length }, -1)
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
const discardsAt = (timeline: AnimationTimeline, now: number, player: '先攻' | '後攻'): number => animationAt(timeline, now).board!.zones[player].捨札.length
const damageAt = (timeline: AnimationTimeline, now: number, id: CardId): number | undefined =>
  animationAt(timeline, now).board!.squares.flat().find((card) => card.id === id)?.damage

/** バトルの開始から、第2ダメージステップの前までのメッセージ（「元気」を持つユニットがいない）。 */
function untilSecondDamage(before: WirePerspective): readonly WirePerspective[][] {
  const started = battleStarted(before, OWN, ENEMY)
  const first = battleStepped(started, '第１ダメージステップ')
  return [[started], [first], [battleStepped(first, '第２バトルステップ')]]
}

/** 最後のメッセージの盤面から、バトル終了ステップと、バトルの終わりのメッセージ。 */
function ending(last: WirePerspective): readonly WirePerspective[][] {
  const endStep = battleStepped(last, 'バトル終了ステップ')
  return [[endStep], [battleEnded(endStep)]]
}

describe('バトルの場面の並び', () => {
  it('両方が倒れる: 広がる 0.25 秒・第1バトルステップ 0.6 秒・何も起きないステップ 0.3 秒ずつ・ぶつかって数字 1.1 秒・捨札へ 0.76 秒・バトル終了ステップ 0.6 秒・戻る 0.25 秒（総合ルール 第3部 第11章 3、第3部 第15章 1、第4部 第14章 4-6）', () => {
    const before = duel()
    const steps = untilSecondDamage(before)
    const damaged = battleDamaged(steps.at(-1)![0]!, '第２ダメージステップ', [
      { from: OWN.id, amount: 4500 },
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
    expect(animationAt(timeline, 1200).board!.battles.at(-1)!.step).toBe('第２ダメージステップ')
    expect(damageAt(timeline, 1499, ENEMY.id)).toBe(0)
    expect(damageAt(timeline, 1500, ENEMY.id)).toBe(4500)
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
    expect(actAt(timeline, 3060)).toBe('バトルのステップ')
    // 戻る。
    expect(actAt(timeline, 3660)).toBe('バトルの終了')
    expect(zoomAt(timeline, 3660 + 125)).toBeCloseTo(0.5)
    expect(animationAt(timeline, 3909).board!.battles).toHaveLength(1)
    expect(zoomAt(timeline, 3910)).toBe(0)
    expect(animationAt(timeline, 3910).caughtUp).toBe(true)
  })

  it('片方だけが倒れる: 倒れない側は暗くせず、動かさない', () => {
    const before = duel()
    const steps = untilSecondDamage(before)
    const damaged = battleDamaged(steps.at(-1)![0]!, '第２ダメージステップ', [
      { from: OWN.id, amount: 4500 },
      { from: ENEMY.id, amount: 3000 },
    ])
    const discarded = ruleDiscarded(damaged, [ENEMY.id])
    const timeline = playing(before, inMessages(before, [...steps, [damaged, discarded], ...ending(discarded)]))

    expect(animationAt(timeline, 2000).actedCards.get(OWN.trackingId!)).toBeUndefined()
    expect(animationAt(timeline, 2300).actedCards.get(ENEMY.trackingId!)).toBe('動いている')
    expect(animationAt(timeline, 2300).actedCards.get(OWN.trackingId!)).toBeUndefined()
    expect(discardsAt(timeline, 2800, '後攻')).toBe(1)
    // 1 枚だけなので、0.5 秒で着き、0.2 秒置いてバトル終了ステップへ進む。
    expect(actAt(timeline, 2999)).toBe('捨札へ動く')
    expect(actAt(timeline, 3000)).toBe('バトルのステップ')
  })

  it('「元気」を持つ自分のユニットが先に倒す: 第1ダメージステップで倒し、第2ダメージステップは「バトルダメージなし」を 1 秒表示する（総合ルール 第3部 第13章 1、第5部 第8章 2、第3部 第15章 1）', () => {
    const before = duel()
    const started = battleStarted(before, OWN, ENEMY)
    const damaged = battleDamaged(started, '第１ダメージステップ', [{ from: OWN.id, amount: 4500 }])
    const discarded = ruleDiscarded(damaged, [ENEMY.id])
    const second = battleStepped(discarded, '第２バトルステップ')
    const none = battleStepped(second, '第２ダメージステップ')
    const timeline = playing(before, inMessages(before, [[started], [damaged, discarded], [second], [none], ...ending(none)]))

    expect(actAt(timeline, 600)).toBe('バトルダメージ')
    expect(damageAt(timeline, 900, ENEMY.id)).toBe(4500)
    // 1 枚だけなので、数字の後 0.5 秒で着き、0.2 秒置く。
    expect(actAt(timeline, 1700)).toBe('捨札へ動く')
    expect(actAt(timeline, 2400)).toBe('バトルのステップ')
    expect(actAt(timeline, 2700)).toBe('バトルダメージなし')
    expect(actAt(timeline, 3699)).toBe('バトルダメージなし')
    expect(actAt(timeline, 3700)).toBe('バトルのステップ')
  })

  it('「元気」を持つ自分のユニットの BP が低い: 第1ダメージステップで自分だけが動き、第2ダメージステップで相手だけが動く（総合ルール 第3部 第13章 1、第3部 第15章 1）', () => {
    const before = duel()
    const started = battleStarted(before, OWN, ENEMY)
    const first = battleDamaged(started, '第１ダメージステップ', [{ from: OWN.id, amount: 3000 }])
    const second = battleStepped(first, '第２バトルステップ')
    const damaged = battleDamaged(second, '第２ダメージステップ', [{ from: ENEMY.id, amount: 5000 }])
    const discarded = ruleDiscarded(damaged, [OWN.id])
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
    const before = duel()
    const steps = untilSecondDamage(before)
    const damaged = battleDamaged(steps.at(-1)![0]!, '第２ダメージステップ', [{ from: OWN.id, amount: 5000 }])
    const discarded = ruleDiscarded(damaged, [ENEMY.id])
    const timeline = playing(before, inMessages(before, [...steps, [damaged, discarded], ...ending(discarded)]))
    const still = { reducedMotion: true }

    expect(animationAt(timeline, 1, still).battleZoom).toBe(1)
    expect(animationAt(timeline, 1200, still).board!.squares[4]!.find(({ id }) => id === ENEMY.id)?.damage).toBe(5000)
    expect(animationAt(timeline, 2300, still).act?.act.kind).toBe('捨札へ動く')
    expect(animationAt(timeline, 2300, still).actedCards.get(ENEMY.trackingId!)).toBeUndefined()
    expect(animationAt(timeline, 2300, still).board!.zones.後攻.捨札).toHaveLength(1)
  })
})

describe('バトル終了ステップでルールで捨札に置かれるユニット', () => {
  it('両方が残った時の攻撃側のユニットは、数字を表示せず、暗くしてから捨札へ動かし、その後に枠を縮める（総合ルール 第3部 第16章 2-1）', () => {
    const before = duel()
    const steps = untilSecondDamage(before)
    const damaged = battleDamaged(steps.at(-1)![0]!, '第２ダメージステップ', [{ from: OWN.id, amount: 1000 }, { from: ENEMY.id, amount: 1000 }])
    const endStep = battleStepped(damaged, 'バトル終了ステップ')
    const discarded = ruleDiscarded(endStep, [OWN.id])
    const ended = battleEnded(discarded)
    const timeline = playing(before, inMessages(before, [...steps, [damaged], [endStep], [discarded], [ended]]))

    // 第2ダメージステップ 1.3 秒、バトル終了ステップ 0.6 秒の後。
    const at = 1200 + 1300 + 600
    expect(actAt(timeline, at)).toBe('捨札へ動く')
    expect(animationAt(timeline, at).act?.act).toMatchObject({ falls: [{ delay: 300 }] })
    expect(animationAt(timeline, at).actedCards.get(OWN.trackingId!)).toBe('倒れる')
    expect(animationAt(timeline, at + 300).actedCards.get(OWN.trackingId!)).toBe('動いている')
    expect(discardsAt(timeline, at + 799, '先攻')).toBe(0)
    expect(discardsAt(timeline, at + 800, '先攻')).toBe(1)
    expect(zoomAt(timeline, at + 800)).toBe(1)
    expect(actAt(timeline, at + 1000)).toBe('バトルの終了')
  })

  it('効果の後のルールの捨札は、今までどおり動かさない', () => {
    const before = battleStepped(battleStarted(duel(), OWN, ENEMY), '第２バトルステップ')
    const resolved = { ...before, log: [...before.log, { event: { kind: '能力を解決した', controller: '先攻', source: undefined, via: '発動' }, during: [] }] } as unknown as WirePerspective
    const discarded = ruleDiscarded(resolved, [ENEMY.id])
    const timeline = playing(before, inMessages(before, [[discarded]]))
    expect(actAt(timeline, 0)).not.toBe('捨札へ動く')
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
    const shown = receiveBoards(NO_TIMELINE, { perspective: before, animateFrom: 0 }, -1)
    const waiting = receiveBoards(shown, arrivalOf(before, started!), 0)

    // 第1バトルステップの後、手を選べる間は拡大したまま追いつく。
    expect(animationAt(waiting, 5000)).toMatchObject({ caughtUp: true, battleZoom: 1 })
    const resumed = receiveBoards(waiting, arrivalOf(started!, first!), 5000)
    expect(animationAt(resumed, 5000).act?.act.kind).toBe('バトルのステップ')
    expect(animationAt(resumed, 5000).battleZoom).toBe(1)
  })

  it('飛ばすと、拡大した状態の最新の盤面にし、動きかけのものを残さない', () => {
    const before = duel()
    const steps = untilSecondDamage(before)
    const damaged = battleDamaged(steps.at(-1)![0]!, '第２ダメージステップ', [{ from: OWN.id, amount: 4500 }])
    const discarded = ruleDiscarded(damaged, [ENEMY.id])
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
    const timeline = receiveBoards(NO_TIMELINE, { perspective: started, animateFrom: started.log.length }, 0)
    expect(animationAt(timeline, 0)).toMatchObject({ caughtUp: true, battleZoom: 1, act: undefined })
  })

  it('途中の盤面が省略された盤面（古いサーバ）は、例外を出さず、場面に割らない', () => {
    const before = duel()
    const steps = untilSecondDamage(before)
    const damaged = battleDamaged(steps.at(-1)![0]!, '第２ダメージステップ', [{ from: OWN.id, amount: 4500 }])
    const discarded = ruleDiscarded(damaged, [ENEMY.id])
    const old = { perspective: discarded, animateFrom: before.log.length }
    const timeline = playing(before, [old])
    expect(animationAt(timeline, 0)).toMatchObject({ act: undefined, caughtUp: true, battleZoom: 1 })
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
    const shown = receiveBoards(NO_TIMELINE, { perspective: started, animateFrom: started.log.length }, -1)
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

describe('手順の帯のステップの名前', () => {
  it('全角の数字を半角にする', () => {
    expect(battleStepLabel('第１ダメージステップ')).toBe('第1ダメージステップ')
    expect(battleStepLabel('バトル終了ステップ')).toBe('バトル終了ステップ')
  })
})

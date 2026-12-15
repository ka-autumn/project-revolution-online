import type { DuelEvent, Player, Progress, WirePerspective } from '@revolution/engine'
import { describe, expect, it } from 'vitest'

import { NO_TIMELINE, animationAt, receiveBoards, skipAnimations } from './animation-clock.js'
import type { AnimationTimeline, BoardArrival } from './animation-clock.js'
import { emptyBoard, instance, logged, withZone } from './test-support.js'

/*
 * 演出の時間の仕組み（ADR-0080）。届いた盤面の並びと時計から、ある時刻に表示するものを計算する。
 * 時刻はミリ秒で、テストが好きな値を渡す。長さは対戦画面の仕様書の「場面ごと」の表のとおり。
 */

/** ログを追加した盤面。`turn` はログの最後の進行に合わせなくてよい（演出はログだけを参照する）。 */
function boardWith(viewer: Player, events: readonly DuelEvent[]): WirePerspective {
  return { ...emptyBoard(viewer), log: logged(events) }
}

const at = (turn: number, active: Player, phase: Progress['phase']): Progress => ({ turn, active, phase })
const moved = (from: Progress | undefined, to: Progress): DuelEvent => ({ kind: '進行が変わった', from, to })
/** 見出しにもカットインにもならないできごと。 */
const passed = (player: Player): DuelEvent => ({ kind: 'ダメージを受けた', player, amount: 1000 })

/** ある時刻に表示している見出しの文。場所だけを空けている後の見出しは含めない。 */
function headingsAt(timeline: AnimationTimeline, now: number): readonly string[] {
  return animationAt(timeline, now)
    .headings.filter((heading) => !heading.pending)
    .map((heading) => heading.text)
}

/** ある時刻に表示する盤面のログの件数（どの盤面かを見分ける）。 */
function shownLogAt(timeline: AnimationTimeline, now: number): number | undefined {
  return animationAt(timeline, now).board?.log.length
}

/**
 * 相手がメインフェイズを終えてから、自分のメインフェイズまでを 1 通で受け取る場面。
 * 区切りの盤面は、相手のスマッシュ・リカバリー、自分のターンの始め（リリース）・ドロー・エネルギー・メインの 6 つ。
 */
function oppositeTurnArrival(): { readonly arrival: BoardArrival; readonly before: WirePerspective } {
  const opening: DuelEvent[] = [moved(undefined, at(1, '後攻', 'リリースフェイズ')), moved(at(1, '後攻', 'リリースフェイズ'), at(1, '後攻', 'メインフェイズ'))]
  const before = boardWith('先攻', opening)
  const steps: DuelEvent[][] = [
    [passed('後攻'), moved(at(1, '後攻', 'メインフェイズ'), at(1, '後攻', 'スマッシュフェイズ'))],
    [moved(at(1, '後攻', 'スマッシュフェイズ'), at(1, '後攻', 'リカバリーフェイズ'))],
    [moved(at(1, '後攻', 'リカバリーフェイズ'), at(2, '先攻', 'リリースフェイズ'))],
    [moved(at(2, '先攻', 'リリースフェイズ'), at(2, '先攻', 'ドローフェイズ')), { kind: 'カードを引いた', player: '先攻', card: '引いた' }],
    [moved(at(2, '先攻', 'ドローフェイズ'), at(2, '先攻', 'エネルギーフェイズ'))],
    [moved(at(2, '先攻', 'エネルギーフェイズ'), at(2, '先攻', 'メインフェイズ'))],
  ]
  const breaks: WirePerspective[] = []
  let events = [...opening]
  for (const step of steps) {
    events = [...events, ...step]
    const board = boardWith('先攻', events)
    breaks.push(step.some((event) => event.kind === 'カードを引いた') ? withZone(board, '先攻', '手札', [{ kind: '見えている', instance: instance('引いた', '先攻') }]) : board)
  }
  const final = boardWith('先攻', [...events, passed('後攻')])
  return { arrival: { perspective: final, phaseBreaks: breaks, animateFrom: before.log.length }, before }
}

/** `before` を表示し終えた並びに、`arrival` を時刻 `now` に届ける。 */
function arriveAfter(before: WirePerspective, arrival: BoardArrival, now: number): AnimationTimeline {
  const shown = receiveBoards(NO_TIMELINE, { perspective: before, animateFrom: before.log.length }, 0)
  return receiveBoards(shown, arrival, now)
}

describe('区切りの盤面を、見出しの開始の時刻ごとに切り替える', () => {
  const { arrival, before } = oppositeTurnArrival()
  const timeline = arriveAfter(before, arrival, 10_000)
  const breakLogs = arrival.phaseBreaks!.map((board) => board.log.length)

  it('届いた時刻に、最初の区切りの盤面と見出しへ切り替える', () => {
    expect(shownLogAt(timeline, 10_000)).toBe(breakLogs[0])
    expect(headingsAt(timeline, 10_000)).toEqual(['スマッシュフェイズ'])
  })

  it('各見出しの開始の時刻に、その区切りの盤面へ切り替わる', () => {
    // スマッシュ 1 秒 → リカバリー 1 秒 → ターンの境目 1.5 秒 → ドロー 2 秒 → エネルギー 1 秒 → メイン 1 秒
    const starts = [0, 1000, 2000, 3500, 5500, 6500].map((offset) => 10_000 + offset)

    expect(starts.map((start) => shownLogAt(timeline, start))).toEqual(breakLogs)
    expect(starts.map((start) => headingsAt(timeline, start)[0])).toEqual([
      'スマッシュフェイズ',
      'リカバリーフェイズ',
      '第2ターン：自分のターン',
      'ドローフェイズ',
      'エネルギーフェイズ',
      'メインフェイズ',
    ])
  })

  it('見出しの途中では、その前の区切りの盤面のまま', () => {
    expect(shownLogAt(timeline, 10_999)).toBe(breakLogs[0])
  })

  it('最後の見出しが終わったら、最新の盤面になり、追いつく', () => {
    const end = 10_000 + 7500

    expect(animationAt(timeline, end - 1).caughtUp).toBe(false)
    expect(animationAt(timeline, end)).toMatchObject({ board: arrival.perspective, headings: [], caughtUp: true, nextChangeAt: undefined })
  })

  it('ターンの境目は、0.5 秒からリリースフェイズを後の見出しに重ね、2 つ同時に消える', () => {
    const start = 12_000

    expect(headingsAt(timeline, start + 499)).toEqual(['第2ターン：自分のターン'])
    expect(animationAt(timeline, start + 500).headings).toMatchObject([
      { text: '第2ターン：自分のターン', follows: false },
      { text: 'リリースフェイズ', follows: true },
    ])
    expect(headingsAt(timeline, start + 1499)).toHaveLength(2)
    expect(headingsAt(timeline, start + 1500)).toEqual(['ドローフェイズ'])
  })

  it('後の見出しは、先の見出しと同時に場所を空けておき、0.5 秒に同じ要素（key）のまま表示する', () => {
    const [before, after] = [12_000, 12_500].map((now) => animationAt(timeline, now).headings)

    expect(before).toMatchObject([{ pending: false }, { text: 'リリースフェイズ', pending: true, shownFor: -500 }])
    expect(after).toMatchObject([{ pending: false }, { text: 'リリースフェイズ', pending: false, shownFor: 0 }])
    expect(after!.map(({ key }) => key)).toEqual(before!.map(({ key }) => key))
  })

  it('ドローフェイズは、0.5 秒から引いたカードの名前を後の見出しに重ねる', () => {
    expect(headingsAt(timeline, 13_500 + 500)).toEqual(['ドローフェイズ', 'テスト・引いたを引いた'])
  })

  it('次に描き直す時刻は、見出しの出入りと場面の境目になる', () => {
    expect(animationAt(timeline, 12_000).nextChangeAt).toBe(12_500)
    expect(animationAt(timeline, 12_500).nextChangeAt).toBe(13_500)
  })

  it('同じ文の見出しでも、場面ごとに別の値（key）になる', () => {
    const keys = [10_000, 11_000].map((now) => animationAt(timeline, now).headings[0]!.key)

    expect(new Set(keys).size).toBe(2)
  })
})

describe('場面の長さ', () => {
  const baseEvents: readonly DuelEvent[] = [moved(undefined, at(1, '先攻', 'リリースフェイズ'))]
  const base = boardWith('先攻', baseEvents)
  const after = (...events: DuelEvent[]): BoardArrival => ({
    perspective: boardWith('先攻', [...baseEvents, ...events]),
    phaseBreaks: [],
    animateFrom: base.log.length,
  })
  const endOf = (timeline: AnimationTimeline): number => {
    let now = 0
    while (!animationAt(timeline, now).caughtUp) now = animationAt(timeline, now).nextChangeAt!
    return now
  }

  it('ほかのフェイズは 1 秒、相手のドローフェイズは 2 秒で、相手が引いたカードは枚数だけを言う', () => {
    const phase = arriveAfter(base, after(moved(at(1, '先攻', 'メインフェイズ'), at(1, '先攻', 'スマッシュフェイズ'))), 0)
    const draw = arriveAfter(
      base,
      after(moved(at(2, '後攻', 'リリースフェイズ'), at(2, '後攻', 'ドローフェイズ')), { kind: 'カードを引いた', player: '後攻', card: undefined }),
      0,
    )

    expect(endOf(phase)).toBe(1000)
    expect(endOf(draw)).toBe(2000)
    expect(headingsAt(draw, 500)).toEqual(['ドローフェイズ', '相手がカードを1枚引いた'])
  })

  it('効果のカットインは 2 秒', () => {
    const timeline = arriveAfter(
      base,
      after(
        { kind: '能力を解決した', controller: '後攻', source: undefined, via: '起動' } as DuelEvent,
        { kind: '命令を実行した', controller: '後攻', instruction: { kind: '破壊する', card: undefined } } as DuelEvent,
      ),
      0,
    )

    expect(animationAt(timeline, 0).cutIns).toHaveLength(1)
    expect(endOf(timeline)).toBe(2000)
  })

  /** #115 の縮め方はやめた（ADR-0080）。 */
  it('溜まっても縮めない: 届いた見出しの数だけ、表の長さを足した時間がかかる', () => {
    let timeline = receiveBoards(NO_TIMELINE, { perspective: base, animateFrom: base.log.length }, 0)
    let events = baseEvents
    for (const [from, to] of [
      ['メインフェイズ', 'スマッシュフェイズ'],
      ['スマッシュフェイズ', 'リカバリーフェイズ'],
    ] as const) {
      const before = events.length
      events = [...events, moved(at(1, '先攻', from), at(1, '先攻', to))]
      timeline = receiveBoards(timeline, { perspective: boardWith('先攻', events), phaseBreaks: [], animateFrom: before }, 0)
    }

    expect(endOf(timeline)).toBe(2000)
    expect(headingsAt(timeline, 1000)).toEqual(['リカバリーフェイズ'])
  })

  /** 総合ルール 第3部 第10章 4。やり直しでも、盤面は見出しと一緒に切り替える（開発者の決定）。 */
  it('リカバリーフェイズのやり直しでも、リカバリーフェイズの見出しを 1 秒表示する', () => {
    const recovery = at(1, '先攻', 'リカバリーフェイズ')
    const timeline = arriveAfter(base, after(moved(recovery, recovery)), 0)

    expect(headingsAt(timeline, 0)).toEqual(['リカバリーフェイズ'])
    expect(endOf(timeline)).toBe(1000)
  })
})

describe('デュエル開始', () => {
  const board = boardWith('後攻', [moved(undefined, at(1, '先攻', 'リリースフェイズ'))])
  const timeline = receiveBoards(NO_TIMELINE, { perspective: board, phaseBreaks: [], animateFrom: 0 }, 0)

  it('0 秒に「デュエル開始」、1.5 秒からはターンの境目と同じ見出しで、3 秒で終わる', () => {
    expect(headingsAt(timeline, 0)).toEqual(['デュエル開始'])
    expect(headingsAt(timeline, 1500)).toEqual(['第1ターン：相手のターン'])
    expect(headingsAt(timeline, 2000)).toEqual(['第1ターン：相手のターン', 'リリースフェイズ'])
    expect(animationAt(timeline, 2999).caughtUp).toBe(false)
    expect(animationAt(timeline, 3000).caughtUp).toBe(true)
  })
})

describe('演出を見せない盤面', () => {
  const openingEvents: readonly DuelEvent[] = [moved(undefined, at(3, '先攻', 'メインフェイズ'))]
  const opening = boardWith('先攻', openingEvents)
  const later = boardWith('先攻', [...openingEvents, moved(at(3, '先攻', 'メインフェイズ'), at(3, '先攻', 'スマッシュフェイズ'))])

  it('入り直した盤面（演出の起点がログの件数と同じ）は、演出なしで最新の盤面を表示する', () => {
    const timeline = receiveBoards(NO_TIMELINE, { perspective: later, phaseBreaks: [], animateFrom: later.log.length }, 0)

    expect(animationAt(timeline, 0)).toMatchObject({ board: later, headings: [], caughtUp: true })
  })

  it('演出の起点が無い盤面（古いサーバ）は、入り直しとして扱い、演出中でも打ち切る', () => {
    const playing = arriveAfter(opening, { perspective: later, phaseBreaks: [], animateFrom: opening.log.length }, 0)
    const timeline = receiveBoards(playing, { perspective: later }, 100)

    expect(animationAt(timeline, 100)).toMatchObject({ board: later, headings: [], caughtUp: true })
  })

  it('ログが見せたログより短くなったら（巻き戻し）、演出を打ち切り、最新の盤面を表示する', () => {
    const playing = arriveAfter(opening, { perspective: later, phaseBreaks: [], animateFrom: opening.log.length }, 0)
    const timeline = receiveBoards(playing, { perspective: opening, phaseBreaks: [], animateFrom: opening.log.length }, 100)

    expect(animationAt(timeline, 100)).toMatchObject({ board: opening, headings: [], caughtUp: true })
  })

  it('見出しの無い盤面は、前の演出が終わった時に切り替わる', () => {
    const playing = arriveAfter(opening, { perspective: later, phaseBreaks: [], animateFrom: opening.log.length }, 0)
    const quiet = { ...later, log: [...later.log, ...logged([passed('先攻')])] }
    const timeline = receiveBoards(playing, { perspective: quiet, phaseBreaks: [], animateFrom: later.log.length }, 500)

    expect(animationAt(timeline, 999)).toMatchObject({ board: later, caughtUp: false })
    expect(animationAt(timeline, 1000)).toMatchObject({ board: quiet, caughtUp: true })
  })
})

describe('その場で飛ばす（ADR-0083）', () => {
  const { arrival, before } = oppositeTurnArrival()

  it('流れている演出を打ち切り、見出しを全部消して、最後に届いた盤面をすぐに表示する', () => {
    const playing = arriveAfter(before, arrival, 0)
    expect(animationAt(playing, 1200).caughtUp).toBe(false)

    const skipped = skipAnimations(playing, 1200)

    expect(animationAt(skipped, 1200)).toMatchObject({ board: arrival.perspective, headings: [], cutIns: [], caughtUp: true, nextChangeAt: undefined })
  })

  it('飛ばした後に届いた盤面は、その盤面の演出をいつもどおり流す', () => {
    const skipped = skipAnimations(arriveAfter(before, arrival, 0), 1200)
    const last = arrival.perspective
    const next = { ...last, log: [...last.log, ...logged([moved(at(2, '先攻', 'メインフェイズ'), at(2, '先攻', 'スマッシュフェイズ'))])] }

    const timeline = receiveBoards(skipped, { perspective: next, phaseBreaks: [], animateFrom: last.log.length }, 1500)

    expect(headingsAt(timeline, 1500)).toEqual(['スマッシュフェイズ'])
    expect(animationAt(timeline, 1500).caughtUp).toBe(false)
    expect(animationAt(timeline, 2500).caughtUp).toBe(true)
  })

  it('盤面がまだ届いていなければ、何も変化しない', () => {
    expect(skipAnimations(NO_TIMELINE, 0)).toBe(NO_TIMELINE)
  })
})

describe('時計', () => {
  const { arrival, before } = oppositeTurnArrival()
  const timeline = arriveAfter(before, arrival, 0)

  /** タブが裏に回っている間もタイマーに頼らず、表に戻った時刻で計算し直せば、時計どおりの位置になる。 */
  it('間を飛ばした時刻を渡しても、その時刻の場面を表示する', () => {
    expect(headingsAt(timeline, 5600)).toEqual(['エネルギーフェイズ'])
    expect(animationAt(timeline, 5600).headings[0]!.shownFor).toBe(100)
  })
})

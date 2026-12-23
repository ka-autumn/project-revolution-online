import type { WirePerspective } from '@revolution/engine'
import { describe, expect, it } from 'vitest'

import { NO_TIMELINE, receiveBoards, skipAnimations } from './animation-clock.js'
import type { AnimationTimeline } from './animation-clock.js'
import { arrivalOf, deckShuffled, effectBegun } from './act-test-support.js'
import { THINKING_MS, isWaitingForOpponent, showsThinking, thinkingShowsAt, waitingSinceAfter } from './opponent-thinking.js'
import { emptyBoard } from './test-support.js'

/*
 * 相手を待っている間の「考え中」（対戦画面の仕様書の「相手を待っている間」、ADR-0080）。時刻はミリ秒。
 */

const mine = emptyBoard('先攻')
const theirs: WirePerspective = { ...mine, turn: { ...mine.turn, priority: '後攻' } }

describe('相手を待っているか', () => {
  it('相手が優先権を持つ間は、相手の操作を待っている', () => {
    expect(isWaitingForOpponent({ board: theirs, choosing: false, opponentChoosing: false })).toBe(true)
  })

  it('自分が優先権を持っていても、相手が選んでいると知らされていれば待っている', () => {
    expect(isWaitingForOpponent({ board: mine, choosing: false, opponentChoosing: true })).toBe(true)
  })

  it('自分が優先権を持ち、相手が選んでいると知らされていなければ待っていない', () => {
    expect(isWaitingForOpponent({ board: mine, choosing: false, opponentChoosing: false })).toBe(false)
  })

  it('自分が選んでいる間は、相手が優先権を持っていても待っていない', () => {
    expect(isWaitingForOpponent({ board: theirs, choosing: true, opponentChoosing: false })).toBe(false)
  })

  it('決着した後は待っていない', () => {
    const ended: WirePerspective = { ...theirs, result: { kind: '引き分け' } as WirePerspective['result'] }
    expect(isWaitingForOpponent({ board: ended, choosing: false, opponentChoosing: true })).toBe(false)
  })
})

describe('表示するか', () => {
  const ready = { due: true, connected: true, opponentConnected: true, awaitingReply: false }

  it('表示し始める時刻を過ぎ、両方が繋がっていて、返事を待っていなければ表示する', () => {
    expect(showsThinking(ready)).toBe(true)
    expect(showsThinking({ ...ready, due: false })).toBe(false)
  })

  it('自分か相手の繋がりが切れている間は表示しない', () => {
    expect(showsThinking({ ...ready, connected: false })).toBe(false)
    expect(showsThinking({ ...ready, opponentConnected: false })).toBe(false)
  })

  // 繋ぎ直した直後の手元の盤面は、切れる前のものである。
  it('繋ぎ直して、入り直しの返事を待っている間は表示しない', () => {
    expect(showsThinking({ ...ready, awaitingReply: true })).toBe(false)
  })
})

describe('待ち始めた時刻', () => {
  it('待ち始めた時の時刻を覚え、待ち続けている間に届いた盤面では数え直さない', () => {
    const started = waitingSinceAfter(undefined, true, 1000)
    expect(started).toBe(1000)
    expect(waitingSinceAfter(started, true, 3000)).toBe(1000)
  })

  it('待つのをやめたら忘れ、次に待ち始めた時刻から数える', () => {
    expect(waitingSinceAfter(1000, false, 3000)).toBeUndefined()
    expect(waitingSinceAfter(undefined, true, 4000)).toBe(4000)
  })
})

describe('「考え中」を表示し始める時刻', () => {
  /** `theirs` を表示し終えた並びに、相手が効果を解決して山札をシャッフルした盤面を、時刻 `at` に届けた並び。 */
  const arrived = (at: number): AnimationTimeline => {
    const begun = effectBegun(theirs, '後攻', undefined, '起動')
    const shuffled = deckShuffled(begun, '後攻')
    const shown = receiveBoards(NO_TIMELINE, { perspective: theirs, animateFrom: theirs.log.length }, -1)
    return receiveBoards(shown, arrivalOf(theirs, begun, shuffled), at)
  }

  it('演出が無ければ、待ち始めて 0.5 秒後', () => {
    expect(THINKING_MS.delay).toBe(500)
    expect(thinkingShowsAt(1000, NO_TIMELINE)).toBe(1500)
  })

  it('演出の間は数えず、追いついてから 0.5 秒後', () => {
    const timeline = arrived(1000)
    const last = timeline.scenes.at(-1)!
    const caughtUp = last.startsAt + last.durationMs
    expect(caughtUp).toBeGreaterThan(1000)

    expect(thinkingShowsAt(1000, timeline)).toBe(caughtUp + THINKING_MS.delay)
  })

  it('演出を飛ばした時は、飛ばした時刻から数える', () => {
    const skipped = skipAnimations(arrived(1000), 1200)

    expect(thinkingShowsAt(1000, skipped)).toBe(1200 + THINKING_MS.delay)
  })

  it('待ち続けている間に演出の無い盤面が届き直しても、表示し始める時刻は動かない', () => {
    // 相手が選んでいる間は、答えを 1 つ追加するたびにも戻すたびにも、同じ盤面が届き直す。表示が途切れて出直すと、
    // 相手が何かしたことが分かってしまう。
    let timeline = receiveBoards(NO_TIMELINE, { perspective: theirs, animateFrom: theirs.log.length }, 0)
    let since = waitingSinceAfter(undefined, true, 0)
    expect(thinkingShowsAt(since, timeline)).toBe(THINKING_MS.delay)

    for (const at of [400, 600]) {
      timeline = receiveBoards(timeline, { perspective: theirs, animateFrom: theirs.log.length, eventBreaks: [] }, at)
      since = waitingSinceAfter(since, true, at)
      expect(thinkingShowsAt(since, timeline)).toBe(THINKING_MS.delay)
    }
  })

  it('待ち続けている間に、演出の無い巻き戻しの盤面が届いても、表示し始める時刻は動かない', () => {
    // 相手が選びかけてひとつ戻ると、ログの短い盤面が届く。演出は無いので、追いついた時刻は前のまま。
    const longer: WirePerspective = deckShuffled(theirs, '後攻')
    let timeline = receiveBoards(NO_TIMELINE, { perspective: longer, animateFrom: longer.log.length }, 0)
    timeline = receiveBoards(timeline, { perspective: theirs, animateFrom: theirs.log.length, eventBreaks: [] }, 600)

    expect(thinkingShowsAt(0, timeline)).toBe(THINKING_MS.delay)
  })

  it('演出の途中で巻き戻した時は、巻き戻した時刻から数える', () => {
    const rewound = receiveBoards(arrived(1000), { perspective: theirs, animateFrom: theirs.log.length, eventBreaks: [] }, 1200)

    expect(thinkingShowsAt(1000, rewound)).toBe(1200 + THINKING_MS.delay)
  })

  it('演出が追加された時は、その演出に追いついてから数え直す', () => {
    const timeline = arrived(1000)
    const last = timeline.scenes.at(-1)!

    expect(thinkingShowsAt(0, timeline)).toBe(last.startsAt + last.durationMs + THINKING_MS.delay)
  })

  it('待っていなければ表示しない', () => {
    expect(thinkingShowsAt(undefined, NO_TIMELINE)).toBeUndefined()
  })
})

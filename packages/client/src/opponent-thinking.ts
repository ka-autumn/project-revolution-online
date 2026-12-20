import type { WirePerspective } from '@revolution/engine'

import type { AnimationTimeline } from './animation-clock.js'

/*
 * 相手を待っている間の「考え中」（対戦画面の仕様書の「相手を待っている間」、ADR-0080）。
 *
 * 表示する時刻は、待ち始めた時刻・演出に追いついた時刻・今の時刻から、描くたびに計算する。タイマーを積まない。
 */

/**
 * 長さ（ミリ秒）。モックの `staged-mock.js` の値と同じにする。
 *
 * 枠の光り方と点の動きの長さは CSS の動き（`style.css` の `--thinking-glow`・`--thinking-dots`）にあり、ここには持たない。
 * 毎フレーム塗り直さないためである。
 */
export const THINKING_MS = {
  /** 待ち始めてから表示するまで。すぐに終わる時に、ちらつかないようにする。 */
  delay: 500,
} as const

/** 待っているかを決定する、届いたものの状態。 */
export interface WaitingInput {
  /** 最後に届いた盤面。 */
  readonly board: WirePerspective
  /** 自分が選択を求められているか（`選んでほしい` が届いている）。 */
  readonly choosing: boolean
  /** 最後に届いた盤面が、相手が選んでいることを知らせているか（`盤面` の `opponentChoosing`）。 */
  readonly opponentChoosing: boolean
}

/**
 * 相手の行動か選択を待っているか。
 *
 * 相手が優先権を持っている間は、相手が手を選んでいる。自分が優先権を持っていても、サーバが相手が選んでいると
 * 知らせていれば、自分の効果で相手が選んでいる。どちらも同じ表示にする（仕様書）。優先権の判断はしない。届いた
 * 盤面の値を参照するだけである（ADR-0010）。決着した後と、自分が選んでいる間は待っていない。
 */
export function isWaitingForOpponent({ board, choosing, opponentChoosing }: WaitingInput): boolean {
  if (board.result !== undefined || choosing) return false
  return opponentChoosing || board.turn.priority !== board.viewer
}

/**
 * 待ち始めた時刻を、届いたものに合わせて更新する。待ち続けているなら、前の時刻のままにする。相手が選んでいる間は、
 * 答えるたびにも戻すたびにも盤面が届くが、待っていることは続いているので、数え直さない。
 */
export function waitingSinceAfter(previous: number | undefined, waiting: boolean, now: number): number | undefined {
  if (!waiting) return undefined
  return previous ?? now
}

/** 最後に届いた盤面の演出を見せ終える時刻。演出が無ければ `-Infinity`。 */
function caughtUpAt(timeline: AnimationTimeline): number {
  const last = timeline.scenes.at(-1)
  return last === undefined ? Number.NEGATIVE_INFINITY : last.startsAt + last.durationMs
}

/**
 * 「考え中」を表示し始める時刻。待っていなければ `undefined`。
 *
 * 演出の間は表示せず、最新の盤面に追いついてから数え始める（仕様書）。飛ばした・表示しない・巻き戻した・入り直した時は、
 * 演出の並びがその時刻で終わるので、そこから数える。
 */
export function thinkingShowsAt(waitingSince: number | undefined, timeline: AnimationTimeline): number | undefined {
  if (waitingSince === undefined) return undefined
  return Math.max(waitingSince, caughtUpAt(timeline)) + THINKING_MS.delay
}

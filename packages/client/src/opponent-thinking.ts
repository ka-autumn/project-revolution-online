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

/** 「考え中」を表示するかを決定する、時刻のほかの状態。 */
export interface ThinkingInput {
  /** 表示し始める時刻（`thinkingShowsAt`）を過ぎたか。 */
  readonly due: boolean
  /** 自分が繋がっているか。 */
  readonly connected: boolean
  /** 相手が繋がっているか（`相手の繋がり`）。 */
  readonly opponentConnected: boolean
  /** 送った手か、繋ぎ直した後の入り直し（`部屋に入る`）の返事を待っているか（`reply-wait.ts`）。 */
  readonly awaitingReply: boolean
}

/**
 * 「考え中」を表示するか。
 *
 * 自分か相手の繋がりが切れている間は表示しない。止まっている理由は、繋がりの知らせの 1 行が言う。繋ぎ直した後、入り直しの
 * 返事が届くまでも表示しない。手元の盤面は切れる前のもので、相手を待っているかがまだ分からない。返事の盤面が届けば、
 * 追いついた時刻から数え直す。
 */
export function showsThinking({ due, connected, opponentConnected, awaitingReply }: ThinkingInput): boolean {
  return due && connected && opponentConnected && !awaitingReply
}

/**
 * 「考え中」を表示し始める時刻。待っていなければ `undefined`。
 *
 * 演出の間は表示せず、最新の盤面に追いついてから数え始める（仕様書）。追いついた時刻は演出の並びが持つ
 * （`AnimationTimeline` の `caughtUpAt`）。演出の無い盤面が届き直しても動かず、飛ばした・表示しない・巻き戻した・
 * 入り直した時は、打ち切った時刻まで早まる。
 */
export function thinkingShowsAt(waitingSince: number | undefined, timeline: AnimationTimeline): number | undefined {
  if (waitingSince === undefined) return undefined
  return Math.max(waitingSince, timeline.caughtUpAt ?? Number.NEGATIVE_INFINITY) + THINKING_MS.delay
}

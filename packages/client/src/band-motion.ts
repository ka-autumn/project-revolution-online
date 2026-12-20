import type { ShownBand } from './animation-clock.js'
import { BAND_MS, bandLeavingMs } from './effect-acts.js'
import { clamp, valuesAt } from './motion-curve.js'

/*
 * 効果の帯と結果の帯の位置と動き（対戦画面の仕様書の「効果の帯と結果の帯」）。`act-motion.ts` と同じく、描き直すたびと、
 * 帯が入る・消える間の `requestAnimationFrame` のたびに、時計の時刻から計算して塗る。帯の場所は塗るたびに測るので、
 * 画面の大きさが変化しても、盤面を縦に送っても、タブを裏に回して戻しても、測り直した場所に時計どおりの状態で表示する。
 */

/** 帯の要素の属性（`data-band`）。値は `ShownBand` の `key`。 */
export const BAND_ATTRIBUTE = 'band'

/** 拡大した枠と帯の間。 */
const STAGE_GAP = 10
/** 拡大した枠の下に収まるかを決定する時の、盤面の下の縁からはみ出してよい量。 */
const BELOW_BOARD_SLACK = 60
/** PC で、拡大した枠の上に置く時の、手順の帯との間。 */
const PROCEDURE_GAP = 8
/** 前の帯を押し上げる時の、帯どうしの間。 */
const PUSH_GAP = 4

export interface BandMotion {
  /** 描き直した後に、今の時刻の状態を塗る。帯が入る・消える間は、自分で塗り続ける。 */
  readonly show: (bands: readonly ShownBand[]) => void
  /** 画面の大きさが変化した時と、盤面を縦に送った時に、塗り直す。 */
  readonly repaint: () => void
  readonly stop: () => void
}

export function createBandMotion({ root, clock, isPhone, reducedMotion }: {
  readonly root: HTMLElement
  readonly clock: () => number
  readonly isPhone: () => boolean
  readonly reducedMotion: () => boolean
}): BandMotion {
  let bands: readonly ShownBand[] = []
  let frame: number | undefined

  const cancel = (): void => {
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
  }
  const run = (): void => {
    cancel()
    if (bands.length === 0) return
    const now = clock()
    paintBands(root, bands, now, isPhone(), reducedMotion())
    if (isBandMoving(bands, now, reducedMotion())) frame = requestAnimationFrame(run)
  }

  return {
    show: (next) => {
      bands = next
      run()
    },
    repaint: run,
    stop: cancel,
  }
}

/**
 * 帯が入ってくる途中か、消えていく途中か。この間だけ、毎フレーム塗り直す。消えきるまでの時間は、塗る時と同じ
 * `bandLeavingMs` で決定する。動きを減らす設定では、押し上げられる帯も動かずに早く消えるので、その後は塗り直さない。
 */
export function isBandMoving(bands: readonly ShownBand[], now: number, reducedMotion: boolean): boolean {
  return bands.some(({ from, leavesAt, pushedOut }) => now < from + BAND_MS.enter || (now >= leavesAt && now < leavesAt + bandLeavingMs(pushedOut, reducedMotion)))
}

/** 帯の上の縁の位置。`height` は帯の高さ。 */
export function bandTopOf(root: HTMLElement, height: number, phone: boolean): number {
  const board = root.querySelector<HTMLElement>('.duel .board')?.getBoundingClientRect()
  const stage = root.querySelector<HTMLElement>('.duel > .stage:not([aria-hidden])')
  // 拡大している間は、拡大した枠のすぐ下。収まらない時は、枠のすぐ上（PC では手順の帯の上）。枠の位置は、広がる動きの
  // 途中でも、広がり終えた位置で測る（`battle-motion.ts` が `left`・`top` に置く）。
  if (stage !== null && board !== undefined && stage.style.visibility !== 'hidden' && stage.style.top !== '') {
    const top = Number.parseFloat(stage.style.top)
    const below = top + stage.offsetHeight + STAGE_GAP
    if (below + height <= board.bottom + BELOW_BOARD_SLACK) return below
    const procedure = phone ? 0 : (root.querySelector<HTMLElement>('.duel .procedure--拡大')?.getBoundingClientRect().height ?? 0)
    return top - height - STAGE_GAP - (procedure === 0 ? 0 : procedure + PROCEDURE_GAP)
  }
  // 中央エリアと味方エリアの境目。測れない時と、画面の外にある時は、画面の真ん中。
  const center = root.querySelector<HTMLElement>('.duel .board .square--中央エリア')?.getBoundingClientRect()
  const own = root.querySelector<HTMLElement>('.duel .board .square--味方エリア')?.getBoundingClientRect()
  const line = center === undefined || own === undefined || center.height === 0 ? Number.NaN : (center.bottom + own.top) / 2
  const visible = Number.isFinite(line) && line > height / 2 && line < window.innerHeight - height / 2
  return (visible ? line : window.innerHeight / 2) - height / 2
}

/** 帯を、`now` の時刻の位置と濃さにする。 */
function paintBands(root: HTMLElement, bands: readonly ShownBand[], now: number, phone: boolean, reducedMotion: boolean): void {
  const nodes = new Map(bands.map((band) => [band, root.querySelector<HTMLElement>(`.duel [data-${BAND_ATTRIBUTE}="${band.key}"]`)]))
  for (const band of bands) {
    const node = nodes.get(band)
    if (node === null || node === undefined) continue
    const height = node.offsetHeight
    node.style.top = `${bandTopOf(root, height, phone)}px`
    node.style.visibility = 'visible'

    const entering = clamp((now - band.from) / BAND_MS.enter)
    const leaving = now - band.leavesAt
    let opacity = entering
    let shift = band.pushesIn && !reducedMotion ? height * (1 - entering) : 0
    if (leaving >= 0 && band.pushedOut && !reducedMotion) {
      // 次の帯の高さとの間だけ上へ動きながら、消える。
      const next = bands.find((each) => each.from === band.leavesAt)
      const nextNode = next === undefined ? undefined : nodes.get(next)
      const up = (height + (nextNode?.offsetHeight ?? height)) / 2 + PUSH_GAP
      const pushed = valuesAt(
        [
          { at: 0, values: { opacity: 1, y: 0 } },
          { at: 0.35, values: { opacity: 0.75, y: -up } },
          { at: 1, values: { opacity: 0, y: -up - height * 0.4 } },
        ],
        leaving / BAND_MS.push,
      )
      opacity = pushed.opacity
      shift = pushed.y
    } else if (leaving >= 0) {
      opacity = 1 - clamp(leaving / BAND_MS.fade)
      shift = 0
    }
    node.style.opacity = String(opacity)
    node.style.transform = shift === 0 ? '' : `translateY(${shift}px)`
  }
}

import { BATTLE_MS } from './battle-acts.js'
import { settling } from './motion-curve.js'

/*
 * バトルのスクエアを拡大した枠（`battle-stage.tsx`）の位置・大きさ・広がり方を塗る（対戦画面の仕様書の「バトル」）。
 * `act-motion.ts` と同じく、描き直すたびと `requestAnimationFrame` のたびに、時計の時刻から計算する。進み具合を溜めない
 * ので、途中で描き直しても、画面の大きさが変化しても、時計どおりの位置から続く。
 *
 * 拡大の進み具合は 2 つを掛け合わせる。場面が決定するもの（`animation-clock.ts` の `battleZoom`。広がる・戻る場面の
 * 途中の値）と、画面の側の操作が決定するもの（「盤面を見る」と、盤面を選ぶ選択の間は拡大をやめる）である。後者は、
 * 切り替えた時刻だけを覚えて、そこからの時間で計算する。
 */

/** 拡大した自分のトラップゾーンの大きさ（仕様書の「バトル中に自分が手を選ぶ時」）。`style.css` の `--trap-scale` と同じにする。 */
export const trapScale = (phone: boolean): number => (phone ? 2 : 1.8)
/** 枠と、盤面の縁・トラップゾーンとの間。 */
const GAP = 6
/** 枠の上に空けておく、手順の帯の場所（PC）。スマートフォンでは帯を盤面の上に置くので、少しだけ空ける。 */
const bandRoom = (phone: boolean): number => (phone ? 22 : 54)
/** 枠の下に空けておく、押したカードの詳細と確認の枠の場所（PC）。 */
const ASK_ROOM = 304

export interface BattleMotion {
  /**
   * 描き直した後に、今の時刻の状態を塗る。`zoomAt` は、場面が決定する拡大の進み具合を、時刻から返す。`away` は、
   * 画面の側の操作で拡大をやめているか。動いている間は、自分で塗り続ける。
   */
  readonly show: (zoomAt: (now: number) => number, away: boolean) => void
  /**
   * 演出を打ち切った（飛ばす・演出を表示しない・巻き戻す・入り直す）時に呼ぶ。画面の側の切り替えの途中なら済ませ、次に
   * 描く時に切り替わる分も、動かさずにその状態にする（ADR-0083）。
   */
  readonly settle: () => void
  /** 画面の大きさが変化した時に、塗り直す。 */
  readonly repaint: () => void
  readonly stop: () => void
}

export function createBattleMotion({ root, clock, isPhone, reducedMotion }: {
  readonly root: HTMLElement
  readonly clock: () => number
  readonly isPhone: () => boolean
  readonly reducedMotion: () => boolean
}): BattleMotion {
  let zoomAt: (now: number) => number = () => 0
  let away = false
  /** `away` を切り替えた時刻。最初の 1 回は、動かさずにその状態にする。 */
  let awaySince = Number.NEGATIVE_INFINITY
  /** 次に描く時の切り替えを、動かさずに済ませるか（`settle`）。 */
  let settled = false
  let frame: number | undefined

  const cancel = (): void => {
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
  }
  const run = (): void => {
    cancel()
    const now = clock()
    const turning = reducedMotion() ? 1 : Math.min(1, Math.max(0, (now - awaySince) / BATTLE_MS.zoom))
    const zoom = zoomAt(now) * (away ? 1 - turning : turning)
    paintStage(root, zoom, !away && zoomAt(now) > 0, isPhone())
    // 広がり始め（進み具合が 0）からも塗り続ける。進み具合が変化し続けている間と、画面の側の切り替えの途中だけ回す。
    if (zoomAt(now + 1) !== zoomAt(now) || turning < 1) frame = requestAnimationFrame(run)
  }

  return {
    show: (next, nextAway) => {
      zoomAt = next
      if (nextAway !== away) {
        away = nextAway
        awaySince = settled ? Number.NEGATIVE_INFINITY : clock()
      }
      settled = false
      run()
    },
    settle: () => {
      settled = true
      awaySince = Number.NEGATIVE_INFINITY
    },
    repaint: run,
    stop: cancel,
  }
}

/** 中心が枠の中心からずれる量と、幅の比。 */
interface StageFrame {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/**
 * 拡大した枠の置き場所。中心をバトルのスクエアに合わせ、盤面の中に収まるように内側へ寄せる。自分のトラップゾーン
 * （拡大した大きさ）・手順の帯の場所・押したカードの詳細の枠の場所は、最初から空けておく。
 */
export function stageFrameOf(
  { square, board, trap }: { readonly square: DOMRect; readonly board: DOMRect; readonly trap: DOMRect | undefined },
  { width, height }: { readonly width: number; readonly height: number },
  { phone, viewportHeight }: { readonly phone: boolean; readonly viewportHeight: number },
): StageFrame {
  const leftmost = trap === undefined ? board.left + GAP : trap.right + GAP + trap.width * (trapScale(phone) - 1)
  // 盤面の中に収めることを優先する。スマートフォンの幅で、拡大したトラップゾーンの分を空けると収まらない時は、
  // トラップゾーンの拡大した分に少し重ねる。重なる所では、トラップゾーンを手前に表示する（`style.css`）。
  const left = Math.max(board.left + GAP, Math.min(board.right - width - GAP, Math.max(leftmost, square.left + square.width / 2 - width / 2)))
  const top = board.top + bandRoom(phone)
  const bottom = Math.min(board.bottom - GAP, phone ? Number.POSITIVE_INFINITY : viewportHeight - ASK_ROOM)
  return { left, top: Math.max(top, Math.min(bottom - height, square.top + square.height / 2 - height / 2)), width, height }
}

function paintStage(root: HTMLElement, zoom: number, open: boolean, phone: boolean): void {
  const band = root.querySelector<HTMLElement>('.duel__center > .procedure')
  const stage = root.querySelector<HTMLElement>('.duel > .stage')
  const shade = root.querySelector<HTMLElement>('.duel > .stage-shade')
  const square = root.querySelector<HTMLElement>('.duel .board .square--バトル中')
  const board = root.querySelector<HTMLElement>('.duel .board')
  if (stage === null || shade === null || square === null || board === null) {
    placeBand(band, undefined)
    return
  }

  const from = square.getBoundingClientRect()
  const boardBox = board.getBoundingClientRect()
  const trap = unscaledTrapOf(root.querySelector<HTMLElement>('.duel .board .zone--トラップゾーン[data-region="own"]'), phone)
  const frame = stageFrameOf({ square: from, board: boardBox, trap }, { width: stage.offsetWidth, height: stage.offsetHeight }, { phone, viewportHeight: window.innerHeight })
  const eased = zoom <= 0 ? 0 : zoom >= 1 ? 1 : settling(zoom)
  const dx = from.left + from.width / 2 - (frame.left + frame.width / 2)
  const dy = from.top + from.height / 2 - (frame.top + frame.height / 2)
  const small = from.width / (frame.width || 1)

  stage.style.left = `${frame.left}px`
  stage.style.top = `${frame.top}px`
  stage.style.transform = eased === 1 ? '' : `translate(${dx * (1 - eased)}px, ${dy * (1 - eased)}px) scale(${small + (1 - small) * eased})`
  stage.style.opacity = String(eased)
  stage.style.visibility = eased === 0 ? 'hidden' : ''
  stage.classList.toggle('stage--動いている', eased < 1)
  Object.assign(shade.style, {
    left: `${boardBox.left}px`,
    top: `${boardBox.top}px`,
    width: `${boardBox.width}px`,
    height: `${boardBox.height}px`,
    opacity: String(eased),
    visibility: eased === 0 ? 'hidden' : '',
  })
  // PC では、手順の帯を枠のすぐ上に移す。戻り始めたら、いつもの場所に戻す。
  placeBand(band, open && !phone ? { x: frame.left + frame.width / 2, y: frame.top } : undefined)
}

/**
 * 自分のトラップゾーンの、拡大する前の矩形。使えるトラップがあって拡大している時は、`getBoundingClientRect` が拡大した後の
 * 矩形を返すので、拡大の基点（左下、`style.css`）から縮め戻す。拡大の前後で同じ矩形にして、トラップが光った時に枠が動かない
 * ようにするためである。
 */
function unscaledTrapOf(zone: HTMLElement | null, phone: boolean): DOMRect | undefined {
  if (zone === null) return undefined
  const box = zone.getBoundingClientRect()
  if (!zone.classList.contains('zone--大きい')) return box
  const scale = trapScale(phone)
  return new DOMRect(box.left, box.bottom - box.height / scale, box.width / scale, box.height / scale)
}

function placeBand(band: HTMLElement | null, spot: { readonly x: number; readonly y: number } | undefined): void {
  if (band === null) return
  band.classList.toggle('procedure--拡大', spot !== undefined)
  band.style.left = spot === undefined ? '' : `${spot.x}px`
  band.style.top = spot === undefined ? '' : `${spot.y}px`
}

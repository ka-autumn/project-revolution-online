import { clamp, easeIn, settling, valuesAt } from './motion-curve.js'

/*
 * 数値の変化（対戦画面の仕様書の「数値の変化」）。数値をその場で拡大し、増減の値が重なってから、新しい値まで
 * 数え上げる。
 *
 * 何の数値かは決定しない。位置・大きさ・変化の前後の値・時刻を、どれも引数で受け取る。時刻は、変化を見せ始めてからの
 * ミリ秒である。
 */

/** 数え上げる時間。 */
export const TALLY_COUNT_MS = 600
/** 拡大する時間。 */
const TALLY_GROW_MS = 200
/** 元の大きさに戻る時間。 */
const TALLY_SHRINK_MS = 180
/** 数え始める時に、数値が弾む時間。 */
const TALLY_BEAT_MS = 190
/** 数え上げる間に、表示する値を変更する回数。 */
const TALLY_TICKS = 24

export interface TallyTiming {
  /** 増減の値を表示し始める時刻。 */
  readonly gainAt: number
  /** 増減の値が重なり終えて、数え始める時刻。 */
  readonly countAt: number
  /** 元の大きさに戻り終える時刻。 */
  readonly endsAt: number
}

/** 数え始めてから `counting` ミリ秒の値。途中は 10 ずつの刻みにする。 */
export function countedValue(from: number, to: number, counting: number): number {
  const tick = Math.floor(clamp(counting / TALLY_COUNT_MS) * TALLY_TICKS)
  if (tick === TALLY_TICKS) return to

  return from + Math.round(((to - from) * tick) / TALLY_TICKS / 10) * 10
}

/** 画面の中の位置と大きさ（`getBoundingClientRect` の値）。 */
export interface Box {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

export const centerOf = ({ left, top, width, height }: Box): { readonly x: number; readonly y: number } => ({ x: left + width / 2, y: top + height / 2 })

export interface TallyPaint {
  /** 拡大した数値の要素。 */
  readonly number: HTMLElement
  /** 増減の値の要素。 */
  readonly gain: HTMLElement
  /** 元の数値の位置と大きさ。 */
  readonly home: Box
  /** 拡大した時の文字の大きさ（px）。 */
  readonly size: number
  readonly from: number
  readonly to: number
  readonly timing: TallyTiming
}

/** 拡大した数値と増減の値を、`elapsed` の時刻の状態にする。 */
export function paintTally({ number, gain, home, size, from, to, timing }: TallyPaint, elapsed: number): void {
  const { gainAt, countAt, endsAt } = timing
  const counted = elapsed >= countAt + TALLY_COUNT_MS
  const text = String(countedValue(from, to, elapsed - countAt))
  if (number.textContent !== text) number.textContent = text
  number.classList.toggle('tally--増えた', counted && to > from)
  number.style.fontSize = `${size}px`
  number.style.minWidth = `${Math.max(String(from).length, String(to).length) * 0.6}em`

  const { offsetWidth: width, offsetHeight: height } = number
  const middle = centerOf(home)
  // 増減の値を上に表示するので、その分と画面の端に重ならない所まで、数値ごとずらす。
  const x = Math.max(width / 2 + 6, Math.min(window.innerWidth - width / 2 - 6, middle.x))
  const y = Math.max(height * 1.5, middle.y)
  const small = { x: middle.x - x, y: middle.y - y, scale: Math.min(home.width, home.height) / (height || 1) }
  const full = { x: 0, y: 0, scale: 1 }
  const grown = valuesAt([{ at: 0, values: small }, { at: 1, values: full }], settling(elapsed / TALLY_GROW_MS))
  const shrunk = valuesAt([{ at: 0, values: full }, { at: 1, values: small }], settling((elapsed - endsAt + TALLY_SHRINK_MS) / TALLY_SHRINK_MS))
  const beat = valuesAt(
    [{ at: 0, values: { scale: 1 } }, { at: 0.4, values: { scale: 1.16 } }, { at: 1, values: { scale: 1 } }],
    settling((elapsed - countAt) / TALLY_BEAT_MS),
  )
  const pose = elapsed < countAt ? grown : elapsed < endsAt - TALLY_SHRINK_MS ? { ...full, scale: beat.scale } : shrunk
  number.style.left = `${x}px`
  number.style.top = `${y}px`
  number.style.transform = `translate(${pose.x}px, ${pose.y}px) scale(${pose.scale})`

  const gaining = elapsed >= gainAt && elapsed < countAt
  gain.style.visibility = gaining ? 'visible' : 'hidden'
  if (!gaining) return
  const gainText = `${to >= from ? '+' : '−'}${Math.abs(to - from)}`
  if (gain.textContent !== gainText) gain.textContent = gainText
  const { rise, scale, opacity } = valuesAt(
    [
      { at: 0, values: { rise: 1, scale: 1.4, opacity: 0 } },
      { at: 0.32, values: { rise: 1, scale: 1, opacity: 1 } },
      { at: 0.68, values: { rise: 1, scale: 1, opacity: 1 }, ease: easeIn },
      { at: 0.96, values: { rise: 0, scale: 0.9, opacity: 1 } },
      { at: 1, values: { rise: 0, scale: 0.7, opacity: 0 } },
    ],
    (elapsed - gainAt) / (countAt - gainAt),
  )
  gain.style.left = `${x}px`
  gain.style.top = `${y}px`
  gain.style.fontSize = `${size * 0.95}px`
  gain.style.opacity = String(opacity)
  gain.style.transform = `translateY(${-height * rise}px) scale(${scale})`
}

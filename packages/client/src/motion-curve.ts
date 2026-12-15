/*
 * 途中の値の計算。時刻を溜めず、進み具合（0〜1）から値を返す純粋な関数だけを置く（ADR-0080）。
 *
 * CSS の `animation` や `element.animate` に任せないのは、行き先（枠・ゾーン・数値の位置）が、動いている途中にも
 * 画面の大きさで変化するためである。
 */

/** 進み具合を、緩急を付けた進み具合にする関数。 */
export type Ease = (progress: number) => number

export const clamp = (value: number): number => Math.min(1, Math.max(0, value))

export const linear: Ease = clamp

/** CSS の `cubic-bezier(x1, y1, x2, y2)` と同じ緩急。 */
export function bezier(x1: number, y1: number, x2: number, y2: number): Ease {
  const along = (a: number, b: number, t: number): number => 3 * a * t * (1 - t) ** 2 + 3 * b * t ** 2 * (1 - t) + t ** 3
  return (progress) => {
    const x = clamp(progress)
    if (x === 0 || x === 1) return x
    // x は t に対して単調に増えるので、二分法で求まる。20 回で、誤差は 1/1000000 より小さくなる。
    let [low, high] = [0, 1]
    for (let step = 0; step < 20; step++) {
      const middle = (low + high) / 2
      if (along(x1, x2, middle) < x) low = middle
      else high = middle
    }
    return along(y1, y2, (low + high) / 2)
  }
}

/** 始めが速く、終わりが遅い。場所が変化する動きの既定。 */
export const settling = bezier(0.2, 0.7, 0.3, 1)
export const easeIn = bezier(0.42, 0, 1, 1)
export const easeOut = bezier(0, 0, 0.58, 1)

/** 途中の値の 1 点。`ease` は、次の点までの緩急（省略すると一定の速さ）。 */
export interface KeyPoint<K extends string> {
  /** この値になる進み具合。 */
  readonly at: number
  readonly values: Readonly<Record<K, number>>
  readonly ease?: Ease
}

/** `points` を、進み具合 `progress` の値にする。`points` は、`at` が 0 のものから 1 のものまで順に並べる。 */
export function valuesAt<K extends string>(points: readonly KeyPoint<K>[], progress: number): Readonly<Record<K, number>> {
  const at = clamp(progress)
  const after = Math.max(points.findIndex((point) => point.at >= at), 1)
  const [from, to] = [points[after - 1]!, points[after]!]
  const eased = (from.ease ?? linear)((at - from.at) / (to.at - from.at))
  const keys = Object.keys(from.values) as K[]

  return Object.fromEntries(keys.map((key) => [key, from.values[key] + (to.values[key] - from.values[key]) * eased])) as Record<K, number>
}

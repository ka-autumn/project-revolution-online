// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'

import { paintTally, TALLY_MS } from './number-tally.js'
import type { Box, TallyPaint } from './number-tally.js'

/*
 * 拡大した数値の位置（対戦画面の仕様書の「数値の変化」）。数値は、画面の上下左右の端と帯に重ならない所まで、数値ごとずらす。
 * happy-dom は要素の大きさを測らないので、数値の高さを 40 にした要素で確認する。
 */

const HEIGHT = 40
const TIMING = { gainAt: 0, countAt: TALLY_MS.gain, endsAt: TALLY_MS.total }

function element(): HTMLElement {
  const node = document.createElement('div')
  Object.defineProperty(node, 'offsetHeight', { value: HEIGHT })
  Object.defineProperty(node, 'offsetWidth', { value: 60 })
  document.body.append(node)
  return node
}

const homeAt = (y: number): Box => ({ left: 100, top: y - 5, width: 20, height: 10 })

function paintedTop(home: Box, avoid?: Box): number {
  const paint: TallyPaint = { number: element(), gain: element(), home, size: 40, from: 3000, to: 5000, timing: TIMING, avoid }
  return paintTally(paint, TALLY_MS.gain + 100).y
}

afterEach(() => {
  document.body.replaceChildren()
})

describe('拡大した数値の位置', () => {
  it('元の数値が画面の下の端にある時は、数値の下の端を画面に収める', () => {
    const y = paintedTop(homeAt(window.innerHeight - 2))
    expect(y + HEIGHT / 2).toBeLessThanOrEqual(window.innerHeight)
  })

  it('帯を避けて下へずらすと画面の下にはみ出す時は、帯の上へ移す', () => {
    const band: Box = { left: 0, top: window.innerHeight - 90, width: 300, height: 60 }
    const y = paintedTop(homeAt(window.innerHeight - 40), band)
    expect(y + HEIGHT / 2).toBeLessThanOrEqual(band.top)
  })

  it('元の数値が画面の上の端にある時は、上に表示する増減の値の分だけ下げる', () => {
    expect(paintedTop(homeAt(2))).toBeGreaterThanOrEqual(HEIGHT * 1.5)
  })
})

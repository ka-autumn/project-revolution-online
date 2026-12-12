import { expect, test } from '@playwright/test'
import type { Defeat, WireDuelResult, WirePerspective } from '@revolution/engine'
import { openDuel, show } from './delivered-board.js'
import { releasePlayers } from './players.js'

/*
 * 決着の帯の下に添える敗北の条件（ADR-0082、対戦画面の仕様書の「決着」）。折り返しと重なりは本物の並べ方でしか
 * 測れないので、決着した盤面を画面に届けて測る。
 */

test.afterEach(releasePlayers)

const BOTH: Defeat['conditions'] = ['スマッシュ', '山札']

/** 横向きで高さ 500px 以下の画面は、縦に戻すよう求める覆いが全面を塞ぐ（`rotate-cover.ts`）ので、測る大きさに含めない。 */
const SIZES = [{ width: 1280, height: 900 }, { width: 1280, height: 510 }, { width: 375, height: 667 }, { width: 320, height: 568 }]

/** 見る人から見た決着の種類ごとの、一番長い文になる決着。 */
function longestResults({ viewer }: WirePerspective): Readonly<Record<string, WireDuelResult>> {
  const rival = viewer === '先攻' ? '後攻' : '先攻'
  return {
    勝利: { kind: '勝利', winner: viewer, defeats: [{ player: rival, conditions: BOTH }] },
    敗北: { kind: '勝利', winner: rival, defeats: [{ player: viewer, conditions: BOTH }] },
    引き分け: { kind: '引き分け', defeats: [{ player: '先攻', conditions: BOTH }, { player: '後攻', conditions: BOTH }] },
  }
}

for (const { width, height } of SIZES) {
  test(`${width}×${height} で、敗北の条件の文は下地に収まり、「ロビーに戻る」と重ならない`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, width, height)

    for (const [kind, result] of Object.entries(longestResults(board))) {
      await show(page, { ...board, result })
      await expect(page.locator(`.result--${kind} .result__reason`)).toHaveCount(kind === '引き分け' ? 2 : 1)

      const measured = await page.evaluate(() => {
        const boxOf = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
        const [ribbon, burst, reasons, leave] = ['.result__ribbon', '.result__burst', '.result__reasons', '.result__leave button'].map(boxOf) as [DOMRect, DOMRect, DOMRect, DOMRect]
        const texts = [...document.querySelectorAll('.result__reason')].map((reason) => {
          const range = document.createRange()
          range.selectNodeContents(reason)
          return range.getBoundingClientRect()
        })
        return {
          top: ribbon.top,
          gapAbove: reasons.top - ribbon.bottom,
          gapBelow: leave.top - reasons.bottom,
          offScreen: Math.max(-reasons.left, reasons.right - innerWidth),
          spill: Math.max(...texts.map((text) => Math.max(reasons.left - text.left, text.right - reasons.right, reasons.top - text.top, text.bottom - reasons.bottom))),
          burstOffset: Math.abs(burst.top + burst.height / 2 - (ribbon.top + ribbon.height / 2)),
        }
      })
      expect(measured.top, kind).toBeGreaterThanOrEqual(0)
      expect(measured.gapAbove, kind).toBeGreaterThan(0)
      expect(measured.gapBelow, kind).toBeGreaterThan(0)
      expect(measured.offScreen, kind).toBeLessThanOrEqual(0)
      expect(measured.spill, kind).toBeLessThanOrEqual(0)
      expect(measured.burstOffset, kind).toBeLessThan(1)
    }
  })
}

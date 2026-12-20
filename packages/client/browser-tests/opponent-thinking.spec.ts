import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { WirePerspective } from '@revolution/engine'
import { arrivalOf, deckShuffled, effectBegun } from '../src/act-test-support.js'
import { openDuel, show } from './delivered-board.js'
import { releasePlayers } from './players.js'

/*
 * 相手を待っている間の「考え中」（対戦画面の仕様書の「相手を待っている間」）。表示し始める時刻は、画面の時計を止めて、
 * 時刻ごとに確認する。届ける盤面は、先攻・後攻のどちらで始まっても、見る人から見て言える形（自分の優先権）にする。
 */

test.afterEach(releasePlayers)

/** 自分の優先権の盤面。バトルとスマッシュ判定は無い。 */
const mineOf = (board: WirePerspective): WirePerspective => ({ ...board, battles: [], smashJudgments: [], turn: { ...board.turn, priority: board.viewer } })

/** 自分の効果で相手が選んでいる間の盤面を届ける。 */
const opponentChoosing = (page: Page, perspective: WirePerspective): Promise<void> =>
  page.evaluate((message) => window.deliver(message), { kind: '盤面', perspective, phaseBreaks: [], eventBreaks: [], animateFrom: perspective.log.length, actions: [], opponentChoosing: true })

async function frozen(page: Page, board: WirePerspective): Promise<void> {
  await show(page, board)
  await expect(page.locator('.board')).toBeVisible()
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 5000))
}

test('PC では、待ち始めて 0.5 秒後に相手の枠に「考え中」を重ね、枠の大きさを変更せず、選び終えたら消す', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 800)
  const mine = mineOf(board)
  await frozen(page, mine)
  const frame = page.locator('.player--相手')
  const before = (await frame.boundingBox())!

  await opponentChoosing(page, mine)
  await expect(page.locator('.controls__priority')).toHaveText(/のターン・相手が選択中$/)
  await page.clock.runFor(450)
  await expect(page.locator('.player__thinking')).toHaveCount(0)
  await page.clock.runFor(100)
  await expect(page.locator('.player--相手 .player__thinking')).toHaveText('考え中')
  await expect(frame).toHaveClass(/player--考え中/)
  expect(await frame.boundingBox()).toEqual(before)
  // 画面の中央（演出の層）と手順の帯には表示しない。
  await expect(page.locator('.overlay-layer .effect-band, .procedure__thinking')).toHaveCount(0)

  // 答えて選び終えた盤面（含まれない盤面）が届いたら消す。
  await show(page, mine)
  await expect(page.locator('.player__thinking')).toHaveCount(0)
  await expect(frame).not.toHaveClass(/player--考え中/)
})

test('0.5 秒より早く選び終えた時は、何も表示しない', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 800)
  const mine = mineOf(board)
  await frozen(page, mine)

  await opponentChoosing(page, mine)
  await page.clock.runFor(400)
  await expect(page.locator('.player__thinking')).toHaveCount(0)
  await show(page, mine)
  await page.clock.runFor(1000)
  await expect(page.locator('.player__thinking')).toHaveCount(0)
})

test('演出の間は表示せず、最新の盤面に追いついてから 0.5 秒後に表示する', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 800)
  const mine = mineOf(board)
  await frozen(page, mine)
  const begun = effectBegun(mine, board.viewer, undefined, 'プレイ')
  const shuffled = deckShuffled(begun, board.viewer)

  await page.evaluate((message) => window.deliver(message), { kind: '盤面', ...arrivalOf(mine, begun, shuffled), actions: [], opponentChoosing: true })
  // 効果の帯（1 秒）と結果の帯（0.9 秒）を見せている間は表示しない。
  await page.clock.runFor(1900 + 450)
  await expect(page.locator('.player__thinking')).toHaveCount(0)
  await page.clock.runFor(800)
  await expect(page.locator('.player__thinking')).toHaveText('考え中')
})

test('スマートフォンでは、手順の帯の場所に「相手 考えています」を表示する', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 375, 740)
  const mine = mineOf(board)
  await frozen(page, mine)

  await opponentChoosing(page, mine)
  await page.clock.runFor(600)
  await expect(page.locator('.procedure--考え中')).toHaveText('相手考えています')
  await expect(page.locator('.player__thinking')).toHaveCount(0)
  await expect(page.locator('.controls .actions__none')).toHaveText('相手の選択を待っています')
})

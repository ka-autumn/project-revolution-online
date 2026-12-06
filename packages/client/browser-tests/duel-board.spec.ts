import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { join, releasePlayers } from './players.js'
import { SCENARIO_SERVER } from './servers.js'

/*
 * 対戦画面（盤面・操作パネル・右の列）が、描き直されても手元の操作を壊さないこと（#242、ADR-0078）。
 * 対戦の始まりの演出は描き直しを何度も起こすので、人の操作なしに描き直しが続く場面として使う。
 */

test.afterEach(releasePlayers)

/** ロビーから CPU 戦を始め、対戦画面が表示されるまで待つ。 */
async function startCpuDuel(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'CPUと対戦する' }).click()
  await expect(page.locator('.duel')).toBeVisible()
}

test('手札のカードに手を置くと詳細が表示され、D キーで詳細へ、Escape でカードへ戻れる', async ({ browser }) => {
  const page = await join(browser, SCENARIO_SERVER, { viewport: { width: 1280, height: 800 } })
  await startCpuDuel(page)
  // 始まりの演出が済んで、手を置ける状態になるまで待つ。
  await expect(page.getByRole('button', { name: 'やめてロビーに戻る' })).toBeVisible()
  await expect(page.locator('.overlay-layer')).toHaveCount(0, { timeout: 15_000 })
  const card = page.locator('.hand--自分 .card').first()
  const name = (await card.locator('.card__name').first().innerText()).trim()

  await card.focus()

  await expect(page.locator('.detail')).toContainText(name)
  await page.keyboard.press('d')
  expect(await page.evaluate(() => document.activeElement?.closest('.detail') !== null)).toBe(true)
  await page.keyboard.press('Escape')
  expect(await card.evaluate((node) => node === document.activeElement)).toBe(true)
})

test('ボタンを押している最中に、始まりの演出で描き直されても、押したボタンが残り、離すと押した操作が効く', async ({ browser }) => {
  const page = await join(browser, SCENARIO_SERVER, { viewport: { width: 1280, height: 800 } })
  await startCpuDuel(page)
  const leave = page.getByRole('button', { name: 'やめてロビーに戻る' })
  await expect(leave).toBeVisible()
  const handle = await leave.elementHandle()
  await leave.hover()
  await page.mouse.down()

  // 演出が進むと、押している間にも描き直しが続く。手を置いたまま、いくつか描き直しを待つ。
  await page.waitForTimeout(2000)

  expect(await handle!.evaluate((node) => node.isConnected && node === document.activeElement)).toBe(true)
  await page.mouse.up()
  await expect(page.locator('.lobby__rooms')).toBeVisible()
})

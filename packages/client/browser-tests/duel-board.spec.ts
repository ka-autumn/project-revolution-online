import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createRoom, join, releasePlayers, uniqueName } from './players.js'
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

test('対人戦で、演出は両方の画面に表示され、表示している間は行える手のかわりに待つ案内が表示され、終わると行える手に戻る', async ({ browser }) => {
  const a = await join(browser, SCENARIO_SERVER, { viewport: { width: 1280, height: 800 } })
  const b = await join(browser, SCENARIO_SERVER, { viewport: { width: 1280, height: 800 } })
  const roomName = uniqueName('演出の部屋')
  await createRoom(a, roomName)
  await b.getByRole('button', { name: `「${roomName}」に参加する` }).click()
  await expect(a.locator('.duel')).toBeVisible()
  await expect(b.locator('.duel')).toBeVisible()

  // 演出の出入りを、両方の画面で数える。演出の層は表示されている間だけ要素がある。
  for (const page of [a, b]) {
    await page.evaluate(() => {
      const seen = { shown: 0, waitingWhileShown: 0, shownWithoutWaiting: 0 }
      Object.assign(window, { overlaySeen: seen })
      const check = (): void => {
        const shown = document.querySelector('.overlay-layer') !== null
        const waiting = document.body.textContent?.includes('演出が終わるまで待ってください') === true
        if (shown && waiting) seen.waitingWhileShown += 1
        if (shown && !waiting) seen.shownWithoutWaiting += 1
      }
      new MutationObserver(() => {
        const present = document.querySelector('.overlay-layer') !== null
        const before = (window as unknown as { overlayWas?: boolean }).overlayWas === true
        if (present && !before) seen.shown += 1
        Object.assign(window, { overlayWas: present })
        check()
      }).observe(document.body, { childList: true, subtree: true })
    })
  }

  // 優先権のある側が、いちばんよく押す手（フェイズを進める）を何度か押す。
  for (let step = 0; step < 12; step += 1) {
    await a.waitForTimeout(700)
    for (const page of [a, b]) {
      const primary = page.locator('.actions__list .button--primary:not([aria-disabled="true"])').first()
      if ((await primary.count()) > 0 && (await page.locator('.overlay-layer').count()) === 0) await primary.click().catch(() => undefined)
    }
  }

  for (const page of [a, b]) {
    const seen = await page.evaluate(() => (window as unknown as { overlaySeen: { shown: number; waitingWhileShown: number; shownWithoutWaiting: number } }).overlaySeen)
    expect(seen.shown).toBeGreaterThan(0)
    // 演出が表示されている間は、行える手の所に待つ案内があり、手は並んでいない。
    expect(seen.shownWithoutWaiting).toBe(0)
  }
  await expect(a.locator('.overlay-layer')).toHaveCount(0, { timeout: 15_000 })
  await expect(a.locator('.actions__list, .actions__none').first()).toBeVisible()
})

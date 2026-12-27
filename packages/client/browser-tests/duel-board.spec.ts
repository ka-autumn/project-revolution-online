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

  // 演出の出入りを、両方の画面で記録する。演出の層は表示されている間だけ要素がある。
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

/**
 * ページの時計を止める。始まりの演出はタイマーで消えるので、止めておけば、こちらが進めるまで
 * 演出が表示されたままになる。実際の経過時間に頼らずに、演出の間と、演出が消える描き直しを確認できる。
 */
async function freezeClock(page: Page): Promise<void> {
  await page.clock.install()
  await page.clock.pauseAt(new Date(Date.now() + 1000))
}

/** 演出のタイマーを進めて、演出の切り替わりによる描き直しを起こす。最初の演出は最長 2 秒で消える。 */
async function advanceOpening(page: Page): Promise<void> {
  await page.clock.runFor(2500)
}

/** 始まりの演出が表示されている間に手札のカードを表示し、演出で描き直されている間の、詳細を確認する土台。 */
async function startDuelDuringOpening(page: Page): Promise<{ card: ReturnType<Page['locator']>; name: string }> {
  await freezeClock(page)
  await startCpuDuel(page)
  // 初手の 5 枚は 1.3 秒で並び終わる。着く前のカードは表示されない。
  await page.clock.runFor(1400)
  const card = page.locator('.hand--自分 .card').first()
  await expect(card).toBeVisible()
  // 時計を止めてあるので、演出は進めるまで消えない。
  await expect(page.locator('.overlay-layer')).not.toHaveCount(0)
  const name = (await card.locator('.card__name').first().innerText()).trim()
  // 描き直しが起きた件数を、DOM の変更の件数として取得する。
  await page.evaluate(() => {
    const seen = { redraws: 0 }
    Object.assign(window, { redrawSeen: seen })
    new MutationObserver(() => {
      seen.redraws += 1
    }).observe(document.body, { childList: true, subtree: true })
  })

  return { card, name }
}

const redrawCount = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as { redrawSeen: { redraws: number } }).redrawSeen.redraws)

test('キーボードで手札のカードに手を置いた後、演出で描き直されても、詳細はそのカードのまま', async ({ browser }) => {
  const page = await join(browser, SCENARIO_SERVER, { viewport: { width: 1280, height: 800 } })
  const { card, name } = await startDuelDuringOpening(page)
  await card.focus()
  await expect(page.locator('.detail')).toContainText(name)
  const before = await redrawCount(page)
  // 詳細は読み上げの領域（aria-live）なので、描き直しのたびに中身が変化すると読み上げが起きる。中身の変化の件数を取得する。
  await page.evaluate(() => {
    const seen = { mutations: 0 }
    Object.assign(window, { detailSeen: seen })
    new MutationObserver((records) => {
      seen.mutations += records.length
    }).observe(document.querySelector('.detail')!, { childList: true, characterData: true, subtree: true })
  })

  await advanceOpening(page)

  expect(await redrawCount(page)).toBeGreaterThan(before)
  await expect(page.locator('.detail')).toContainText(name)
  await expect(page.locator('.detail .detail__none')).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { detailSeen: { mutations: number } }).detailSeen.mutations)).toBe(0)
})

test('マウスを手札のカードに乗せて外へ出した後、演出で描き直されても、詳細はそのカードのまま', async ({ browser }) => {
  const page = await join(browser, SCENARIO_SERVER, { viewport: { width: 1280, height: 800 } })
  const { card, name } = await startDuelDuringOpening(page)
  await card.hover()
  await expect(page.locator('.detail')).toContainText(name)
  // カーソルが外れても詳細は保持される。外れたあとに描き直されても、既定へ戻らない。
  await page.mouse.move(2, 2)
  await expect(page.locator('.detail')).toContainText(name)
  const before = await redrawCount(page)

  await advanceOpening(page)

  expect(await redrawCount(page)).toBeGreaterThan(before)
  await expect(page.locator('.detail')).toContainText(name)
  await expect(page.locator('.detail .detail__none')).toHaveCount(0)
})

test('操作ログを途中までスクロールしている時に、演出で描き直されても、位置が戻らない', async ({ browser }) => {
  // 画面を低くして、ログをはみ出させる。
  const page = await join(browser, SCENARIO_SERVER, { viewport: { width: 1280, height: 520 } })
  await freezeClock(page)
  await startCpuDuel(page)
  const list = page.locator('.log__list')
  await expect(list).toBeVisible()
  // 時計を止めてあるので、始まりの演出は進めるまで消えない。その間にスクロールして測り、あとで演出を進めて描き直す。
  await expect(page.locator('.overlay-layer')).not.toHaveCount(0)
  expect(await list.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeGreaterThan(40)
  await list.evaluate((node) => {
    node.scrollTop = 40
  })
  await page.evaluate(() => {
    const seen = { redraws: 0 }
    Object.assign(window, { redrawSeen: seen })
    // 手を触れていない間の描き直しを、DOM の変更の件数として取得する。
    new MutationObserver(() => {
      seen.redraws += 1
    }).observe(document.body, { childList: true, subtree: true, attributes: true })
  })

  await advanceOpening(page)

  expect(await redrawCount(page)).toBeGreaterThan(0)
  // 演出の間にログの行が増えると、ブラウザが見えている行を保つために位置を送るので、同じ値ではなく、戻っていないことを確認する。
  expect(await list.evaluate((node) => node.scrollTop)).toBeGreaterThanOrEqual(40)
})

test('CPU 戦では、S キーで始まりの演出を飛ばせ、ロビーで「演出を表示しない」を有効にすると演出が表示されない（ADR-0083）', async ({ browser }) => {
  const page = await join(browser, SCENARIO_SERVER, { viewport: { width: 1280, height: 800 } })
  const settings = page.getByRole('button', { name: '⚙ 設定' })
  const option = page.getByRole('checkbox', { name: '演出を表示しない' })
  await settings.click()
  await expect(option).not.toBeChecked()
  await page.keyboard.press('Escape')
  await expect(option).toHaveCount(0)

  // その場で飛ばす。時計を止めてあるので、始まりの演出は飛ばさない限り消えない。
  await freezeClock(page)
  await startCpuDuel(page)
  await expect(page.locator('.transition-banner')).toHaveText(['デュエル開始'])
  await expect(page.getByRole('button', { name: '演出を飛ばす ▸▸' })).toBeVisible()
  await page.keyboard.press('s')
  await expect(page.locator('.transition-banner', { hasText: 'デュエル開始' })).toHaveCount(0)
  // 飛ばした後にも CPU の手（見出しやカットインのある盤面）が届くことがあり、時計を止めているので、その演出は飛ばす
  // まで残る。届いた分も S で飛ばし、追いついた（飛ばすボタンが消えた）ところで戻る。
  const skip = page.locator('.skip-animation')
  await expect(async () => {
    if ((await skip.count()) > 0) await page.keyboard.press('s')
    await expect(skip).toHaveCount(0, { timeout: 500 })
  }).toPass()
  await page.getByRole('button', { name: 'やめてロビーに戻る' }).click()

  // 設定は人ごとにサーバが覚える。ほかの筋書きも同じ人を使うので、後片付け（`releasePlayers`）が、途中で
  // 失敗した時も含めて既定に戻す。
  await settings.click()
  await option.click()
  await expect(option).toBeChecked()
  await expect(option).not.toHaveAttribute('aria-disabled', 'true')
  await page.keyboard.press('Escape')

  await startCpuDuel(page)
  await expect(page.getByRole('button', { name: 'やめてロビーに戻る' })).toBeVisible()
  await expect(page.locator('.transition-banner')).toHaveCount(0)
  await expect(page.locator('.skip-animation')).toHaveCount(0)
})

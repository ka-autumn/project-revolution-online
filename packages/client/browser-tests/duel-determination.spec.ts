import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import type { LegalAction, WirePerspective } from '@revolution/engine'
import { openDuel, show } from './delivered-board.js'
import { join, releasePlayers } from './players.js'
import { SCENARIO_SERVER } from './servers.js'

/*
 * 「決意」を使用するかを聞くダイアログと、項目が 2 つある設定の窓（対戦画面の仕様書の「「決意」を使用するプレイ」）の
 * うち、重なり順・はみ出し・押せるかどうかは、本物の並べ方でしか確認できないので、ここで確認する。届けた盤面に、
 * 使用する手と使用しない手を付ける。ボタンは `element.click()` を使わず、座標を本物のクリックかタップで押す。
 */

test.afterEach(releasePlayers)

/** 中央エリアの左ライン。 */
const CENTER = { row: 1, column: 0 } as const

/** 盤面に重ねる前に、画面の好みで「決意」の使用を確認するようにする。 */
async function confirmingDetermination(page: Page): Promise<void> {
  await page.evaluate(() => window.deliver({ kind: '画面の好み', preferences: { skipAnimations: false, confirmDetermination: true } }))
}

/** 手札の先頭のカードを、中央エリアへ「決意」を使用する手と使用しない手でプレイできる盤面を届ける。 */
async function showDeterminationBoard(page: Page, board: WirePerspective): Promise<{ card: string; use: LegalAction; decline: LegalAction }> {
  const card = (await page.locator('.hand--自分 .card').first().getAttribute('data-card-id'))!
  const use: LegalAction = { kind: 'カードをプレイする', declaration: { card, square: CENTER, determination: true } }
  const decline: LegalAction = { kind: 'カードをプレイする', declaration: { card, square: CENTER } }
  // デュエルを始める間に画面が自分で送った手を除く。
  await page.evaluate(() => {
    window.sent = []
  })
  await show(page, board, board.log.length, [{ kind: '優先権を放棄する' }, use, decline])

  return { card, use, decline }
}

async function centerOf(target: Locator): Promise<{ x: number; y: number }> {
  const box = (await target.boundingBox())!

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

async function tap(page: Page, target: Locator): Promise<void> {
  const { x, y } = await centerOf(target)
  await page.touchscreen.tap(x, y)
}

async function click(page: Page, target: Locator): Promise<void> {
  const { x, y } = await centerOf(target)
  await page.mouse.click(x, y)
}

/** 全体が画面の中に収まっている。 */
async function expectInside(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeVisible()
  const box = (await target.boundingBox())!
  const viewport = page.viewportSize()!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width)
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height)
}

/** 画面が対戦サーバへ送った手。 */
async function sentMoves(page: Page): Promise<unknown[]> {
  return page.evaluate(() =>
    window.sent
      .map((data) => JSON.parse(data) as { readonly kind: string; readonly action?: unknown })
      .flatMap((each) => (each.kind === '行動する' ? [each.action] : [])),
  )
}

test('スマートフォンの幅で、確認のシートにカードの詳細・2 つの手・「キャンセル」が収まり、どれもタップできる', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 375, 812, { touch: true })
  await confirmingDetermination(page)
  const sheet = page.locator('.dialog__box')
  const button = (name: string) => sheet.getByRole('button', { name, exact: true })
  const openSheet = async () => {
    const moves = await showDeterminationBoard(page, board)
    await tap(page, page.locator(`.hand--自分 .card[data-card-id="${moves.card}"]`))
    await tap(page, page.locator('.square--置き先'))
    await expect(sheet.locator('.dialog__lead')).toHaveText('「決意」を使用しますか？')
    await expectInside(page, sheet)
    await expectInside(page, sheet.locator('.dialog__detail'))
    for (const name of ['使用する（中央エリアに残る）', '使用しない（捨札に置かれる）', 'キャンセル']) await expectInside(page, button(name))

    return moves
  }

  await openSheet()
  await tap(page, button('キャンセル'))
  await expect(page.locator('.dialog')).toHaveCount(0)
  expect(await sentMoves(page)).toEqual([])

  const first = await openSheet()
  await tap(page, button('使用しない（捨札に置かれる）'))
  await expect.poll(() => sentMoves(page)).toEqual([first.decline])

  const second = await openSheet()
  await tap(page, button('使用する（中央エリアに残る）'))
  await expect.poll(() => sentMoves(page)).toEqual([second.use])
})

test('PC の幅で、押したスクエアが光ったままダイアログが手前に重なり、手を押すと送る', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1366, 768)
  await confirmingDetermination(page)
  const { card, use } = await showDeterminationBoard(page, board)
  await click(page, page.locator(`.hand--自分 .card[data-card-id="${card}"]`))
  const square = page.locator('.square--置き先')
  const center = await centerOf(square)

  await page.mouse.click(center.x, center.y)

  await expect(page.locator('.dialog__lead')).toHaveText('「決意」を使用しますか？')
  await expect(square).toHaveCount(1)
  // 押したスクエアの位置には、ダイアログの層がある。
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.dialog') !== null, center)).toBe(true)
  await expectInside(page, page.locator('.dialog__box'))

  await click(page, page.locator('.dialog__box').getByRole('button', { name: '使用する（中央エリアに残る）', exact: true }))

  await expect.poll(() => sentMoves(page)).toEqual([use])
})

/** 2 つのチェックと「閉じる」が画面に収まり、タップして切り替え・閉じられる。 */
async function expectSettingsWindowUsable(page: Page, box: Locator): Promise<void> {
  await expectInside(page, box)
  expect(await box.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
  const checkboxes = box.getByRole('checkbox')
  await expect(checkboxes).toHaveCount(2)
  for (const at of [0, 1]) {
    const checkbox = checkboxes.nth(at)
    await expectInside(page, checkbox)
    await expect(checkbox).not.toBeChecked()
    await tap(page, checkbox)
    await expect(checkbox).toBeChecked()
    // 保存の返事が届くと、押せる状態に戻る。
    await expect(checkbox).not.toHaveAttribute('aria-disabled', 'true')
  }
  const close = box.getByRole('button', { name: '閉じる', exact: true }).last()
  await expectInside(page, close)
  await tap(page, close)
  await expect(box).toHaveCount(0)
}

test('スマートフォンの幅で、ロビーの設定の窓は画面に収まり、2 つのチェックと「閉じる」をタップできる', async ({ browser }) => {
  const page = await join(browser, SCENARIO_SERVER, { viewport: { width: 375, height: 812 }, touch: true })
  await tap(page, page.locator('.topbar__settings'))

  await expectSettingsWindowUsable(page, page.locator('.lobby__settings-window'))
})

test('スマートフォンの幅で、対戦画面の設定の窓は画面に収まり、2 つのチェックと「閉じる」をタップできる', async ({ browser }) => {
  const { page } = await openDuel(browser, 375, 812, { touch: true })
  await tap(page, page.locator('.phone-actions-open'))
  await tap(page, page.locator('.phone-sheet--open .leave__settings'))

  await expectSettingsWindowUsable(page, page.locator('.duel__settings'))
})

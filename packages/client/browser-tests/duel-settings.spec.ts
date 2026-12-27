import { expect, test } from '@playwright/test'
import { followServer, openDuel, show } from './delivered-board.js'
import { releasePlayers } from './players.js'

/*
 * 対戦画面の「設定」のボタンと窓（対戦画面の仕様書の「「設定」のボタンと窓」）のうち、層の重なり順と
 * `display: none` に左右される所は、本物の並べ方でしか確認できないので、ここで確認する。
 */

test.afterEach(releasePlayers)

test('決着の後は「設定」のボタンが無く、決着の帯の下の「ロビーに戻る」をクリックしてロビーに戻れる', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1366, 768)
  await expect(page.locator('.leave__settings')).toBeVisible()

  const rival = board.viewer === '先攻' ? '後攻' : '先攻'
  await show(page, { ...board, result: { kind: '勝利', winner: board.viewer, defeats: [{ player: rival, conditions: ['山札'] }] } })
  await expect(page.locator('.result__leave button')).toBeVisible()

  await expect(page.locator('.leave__settings')).toHaveCount(0)
  await expect(page.locator('.leave')).toHaveCount(0)

  await followServer(page)
  // 上に別の層が重なっていれば押せないように、ボタンの位置を直にクリックする。
  const box = (await page.locator('.result__leave button').boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)

  await expect(page.getByRole('heading', { name: '対戦ロビー' })).toBeVisible()
})

test('スマートフォンの幅で、キーボードで窓を開いて閉じると、盤面の押せるものの先頭にフォーカスが移る', async ({ browser }) => {
  const { page } = await openDuel(browser, 375, 812)
  await page.locator('.phone-actions-open').focus()
  await page.keyboard.press('Enter')
  const button = page.locator('.phone-sheet--open .leave__settings')
  await expect(button).toBeVisible()
  await button.focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.dialog--設定 input')).toBeFocused()

  await page.keyboard.press('Escape')

  await expect(page.locator('.dialog--設定')).toHaveCount(0)
  const focused = await page.evaluate(() => {
    const active = document.activeElement
    const pressable = '.card--押せる, .square--置き先, .zone--置き先, .pile--押せる'
    const center = document.querySelector('.duel__center')
    return {
      inCenter: active !== null && center !== null && center.contains(active),
      expectsPressable: center?.querySelector(pressable) != null,
      isPressable: active !== null && (active.matches(pressable) || active.querySelector(pressable) !== null),
    }
  })
  expect(focused.inCenter).toBe(true)
  expect(focused.isPressable).toBe(focused.expectsPressable)
})

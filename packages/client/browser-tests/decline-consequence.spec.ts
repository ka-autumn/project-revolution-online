import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import type { WirePerspective } from '@revolution/engine'
import { openDuel, show } from './delivered-board.js'
import { releasePlayers } from './players.js'

/*
 * 選ばない時に失うものがある選択（ADR-0089）のうち、スマートフォンの操作の帯にボタンが表示されること、文が切れない・
 * 重ならないこと、手札の段が隠れないことは、本物の並べ方でしか確認できないので、ここで確認する。届けた盤面の
 * 自分の手札の 1 枚をスクエアに置き、それを発生源にした選択を届ける。ボタンは座標を本物のクリックかタップで押す。
 */

test.afterEach(releasePlayers)

/** 中央エリアの中央ラインのスクエアの番号。 */
const CENTER_SQUARE = 4

/** 手札の先頭のカードを発生源としてスクエアに置き、残りの手札を候補にした選択を届ける。 */
async function showLosingChoice(page: Page, board: WirePerspective, { mayCancel }: { readonly mayCancel: boolean }): Promise<{ source: string }> {
  const hand = board.zones[board.viewer].手札.flatMap((each) => (each.kind === '見えている' ? [each] : []))
  const [first, ...rest] = hand
  const source = first!.instance
  const placed: WirePerspective = {
    ...board,
    zones: { ...board.zones, [board.viewer]: { ...board.zones[board.viewer], 手札: rest } },
    squares: board.squares.map((each, index) => (index === CENTER_SQUARE ? [source] : each)),
  }
  await show(page, placed)
  await page.evaluate((message) => window.deliver(message), {
    kind: '選んでほしい',
    choice: {
      player: board.viewer,
      purpose: '効果の対象',
      source: source.id,
      mayDecline: true,
      answered: 0,
      mayGoBack: mayCancel,
      mayCancel,
      candidates: rest.map((each) => ({ kind: '見えている', card: each.instance.id })),
      declineConsequence: '手札を捨てないなら自身を捨札に置く',
    },
  })
  await page.evaluate(() => {
    window.sent = []
  })

  return { source: source.card.name }
}

async function centerOf(target: Locator): Promise<{ x: number; y: number }> {
  const box = (await target.boundingBox())!

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** 全体が画面の中に収まり、文が切れず、中央を押すとそのボタンに届く。 */
async function expectReadableButton(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeVisible()
  const box = (await target.boundingBox())!
  const viewport = page.viewportSize()!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width)
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height)
  expect(await target.evaluate((element) => element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight)).toBe(true)
  expect(await target.evaluate((element) => {
    const { left, top, width, height } = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(left + width / 2, top + height / 2))
  })).toBe(true)
}

/** 画面が対戦サーバへ送った、選択の答え。 */
async function sentAnswers(page: Page): Promise<unknown[]> {
  return page.evaluate(() =>
    window.sent
      .map((data) => JSON.parse(data) as { readonly kind: string; readonly answer?: unknown })
      .flatMap((each) => (each.kind === '選ぶ' ? [each.answer] : [])),
  )
}

for (const { width, height } of [{ width: 360, height: 740 }, { width: 430, height: 932 }]) {
  test(`スマートフォンの幅 ${width}px で、帯の「捨てない」と、手札のシートの「捨てる」が読めて、押すと答える`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, width, height, { touch: true })
    const band = page.locator('.duel .controls')
    const decline = band.getByRole('button', { name: '捨てない（捨札に置かれる）', exact: true })
    const handCard = page.locator('.hand--自分 .card--押せる').last()

    // 実際の対戦では「この行動をやめる」の行も表示されるので、帯が一番高くなる形で確認する。
    const { source } = await showLosingChoice(page, board, { mayCancel: true })

    await expect(band.locator('.choice__title')).toHaveText(`${source} の効果で、捨てる手札を 1 枚選んでください`)
    await expect(band.locator('.choice__note')).toBeHidden()
    await expectReadableButton(page, decline)
    await expectReadableButton(page, band.getByRole('button', { name: 'この行動をやめる', exact: true }))
    // 手札の段は、全体が帯より上にある。
    const bandTop = (await band.boundingBox())!.y
    const hand = (await page.locator('.hand--自分').boundingBox())!
    expect(hand.y + hand.height).toBeLessThanOrEqual(bandTop)

    const { x, y } = await centerOf(handCard)
    await page.touchscreen.tap(x, y)
    const sheet = page.locator('.dialog--カード選択 .dialog__box')
    await expect(sheet.locator('.dialog__lead')).toHaveText('このカードを捨てますか')
    const choose = sheet.getByRole('button', { name: '捨てる（スクエアに残る）', exact: true })
    await expectReadableButton(page, choose)
    expect(await sentAnswers(page)).toEqual([])
    const chooseAt = await centerOf(choose)
    await page.touchscreen.tap(chooseAt.x, chooseAt.y)
    await expect.poll(async () => (await sentAnswers(page)).map((answer) => typeof answer)).toEqual(['number'])

    await showLosingChoice(page, board, { mayCancel: true })
    const declineAt = await centerOf(decline)
    await page.touchscreen.tap(declineAt.x, declineAt.y)
    await expect.poll(() => sentAnswers(page)).toEqual(['選ばない'])
  })
}

test('PC の幅で、聞く文の下に結果の 1 文を表示し、手札を 1 回押すと答える', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 800)
  const panel = page.locator('.duel .controls')

  // 「この行動をやめる」は表示しない形で確認する。PC の操作パネルは、この行もあると、高さ 800px で候補の
  // ボタンの段が詰まり、「捨てない」が押せなくなる。
  const { source } = await showLosingChoice(page, board, { mayCancel: false })

  await expect(panel.locator('.choice__title')).toHaveText(`${source} の効果で、捨てる手札を 1 枚選んでください`)
  await expect(panel.locator('.choice__note')).toHaveText(`捨てると、${source}はスクエアに残ります`)
  await expectReadableButton(page, panel.getByRole('button', { name: '捨てない（捨札に置かれる）', exact: true }))

  const { x, y } = await centerOf(page.locator('.hand--自分 .card--押せる').last())
  await page.mouse.click(x, y)

  await expect.poll(async () => (await sentAnswers(page)).map((answer) => typeof answer)).toEqual(['number'])
})

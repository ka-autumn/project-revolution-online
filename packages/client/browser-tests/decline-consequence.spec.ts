import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import type { WirePerspective } from '@revolution/engine'
import { openDuel, show } from './delivered-board.js'
import { releasePlayers } from './players.js'

/*
 * 選ばない時に失うものがある選択（ADR-0089）のうち、スマートフォンの操作の帯にボタンが表示されること、文が切れない・
 * 重ならないこと、手札の段が隠れないこと、PC の操作パネルで高さが足りない時にもボタンが押せることは、本物の並べ方
 * でしか確認できないので、ここで確認する。届けた盤面の自分の手札の 1 枚をスクエアに置き、それを発生源にした選択を
 * 届ける。ボタンは座標を本物のクリックかタップで押す。
 */

test.afterEach(releasePlayers)

/** 中央エリアの中央ラインのスクエアの番号。 */
const CENTER_SQUARE = 4

/** 手札の先頭のカードを発生源としてスクエアに置き、残りの手札を候補にした選択を届ける。 */
async function showLosingChoice(page: Page, board: WirePerspective, { sourceName, withBoard = true }: { readonly sourceName?: string; readonly withBoard?: boolean } = {}): Promise<{ source: string }> {
  const hand = board.zones[board.viewer].手札.flatMap((each) => (each.kind === '見えている' ? [each] : []))
  const [first, ...rest] = hand
  const { instance } = first!
  const source = sourceName === undefined ? instance : { ...instance, card: { ...instance.card, name: sourceName } }
  const placed: WirePerspective = {
    ...board,
    zones: { ...board.zones, [board.viewer]: { ...board.zones[board.viewer], 手札: rest } },
    squares: board.squares.map((each, index) => (index === CENTER_SQUARE ? [source] : each)),
  }
  if (withBoard) await show(page, placed)
  await page.evaluate((message) => window.deliver(message), {
    kind: '選んでほしい',
    choice: {
      player: board.viewer,
      purpose: '効果の対象',
      source: source.id,
      mayDecline: true,
      answered: 0,
      mayGoBack: true,
      mayCancel: true,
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
    const { source } = await showLosingChoice(page, board)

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

    await showLosingChoice(page, board)
    const declineAt = await centerOf(decline)
    await page.touchscreen.tap(declineAt.x, declineAt.y)
    await expect.poll(() => sentAnswers(page)).toEqual(['選ばない'])
  })
}

test('PC で、聞く文の側を送った位置は、同じ選択の描き直しでは残り、次の選択には残らない', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 720)
  const panel = page.locator('.duel .controls')
  const text = panel.locator('.choice__text')
  const scrollTopOf = () => text.evaluate((element) => element.scrollTop)
  await showLosingChoice(page, board, { sourceName: LONG_NAME })
  // 下の 1 文の先頭まで送る。下の内容が足りない時は、末尾で止まる。
  await text.evaluate((element) => {
    element.scrollTop += element.querySelector('.choice__note')!.getBoundingClientRect().top - element.getBoundingClientRect().top
  })
  await text.focus()
  expect(await scrollTopOf()).toBeGreaterThan(0)

  // 読んでいる位置は、聞く文の側の上端に見えている要素が、領域のどの高さにあるかで比べる。ブラウザはこの要素の位置を
  // 保つように送った量を調整するので、送った量は比べられない。繋がりの知らせでは領域ごと下がるので、画面の中の位置も
  // 比べられない。上端に見えるのは、文字の幅と行の高さによって、下の 1 文のことも見出しの行のこともある。
  const topmostClass = await text.evaluate((element) => {
    const { top } = element.getBoundingClientRect()
    return [...element.children].find((child) => child.getBoundingClientRect().bottom > top)!.className
  })
  const topmost = text.locator(`.${topmostClass}`)
  const readingAt = async (): Promise<number> => Math.round((await topmost.boundingBox())!.y - (await text.boundingBox())!.y)
  const readAt = await readingAt()

  // 「通信中…」が表示されると案内の文が消える。案内の文の行が多い環境では、消える高さのほうが大きく、同じ位置まで
  // 送れなくなる。その場合は末尾で止まり、読んでいた要素は下がる。末尾でない時は、同じ位置のままになる。
  const expectReadingKept = async (): Promise<void> => {
    expect(await scrollTopOf()).toBeGreaterThan(0)
    const remaining = await text.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop)
    if (remaining < 1) expect(await readingAt()).toBeGreaterThanOrEqual(readAt)
    else expect(await readingAt()).toBe(readAt)
  }

  await page.evaluate(() => window.deliver({ kind: '相手の繋がり', connected: false }))
  await expect(text).toBeFocused()
  await expectReadingKept()

  await panel.getByRole('button', { name: '捨てない（捨札に置かれる）', exact: true }).evaluate((element: HTMLElement) => element.click())
  await expect(text).toContainText('通信中')
  await expect(text).toBeFocused()
  await expectReadingKept()

  // 盤面を挟まずに次の選択を届ける。盤面が先に届く時は、その時点でパネルが外れる。
  await showLosingChoice(page, board, { sourceName: LONG_NAME, withBoard: false })
  await expect.poll(scrollTopOf).toBe(0)
  // 聞く文は領域より高いことがあるので、先頭の位置だけを確認する。
  const head = (await panel.locator('.choice__title').boundingBox())!
  expect(head.y).toBeGreaterThanOrEqual((await text.boundingBox())!.y)
})

/** 要素の全体が、縦に送る領域の見えている範囲に収まっている。 */
async function isShownInside(target: Locator, region: Locator): Promise<boolean> {
  const inner = (await target.boundingBox())!
  const outer = (await region.boundingBox())!

  return inner.y >= outer.y && inner.y + inner.height <= outer.y + outer.height
}

// 発生源の名前が長いほど聞く文が長くなり、ボタンに使える高さが減る。
const LONG_NAME = '見本の長い名前を持つ架空のユニット霧島透の試作版'

for (const { width, height } of [{ width: 1280, height: 800 }, { width: 1280, height: 720 }]) {
  test(`PC の ${width}×${height} で、名前が長くても、答えるボタンと戻るボタンが押せて、聞く文の下の 1 文は縦に送って読める`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, width, height)
    const panel = page.locator('.duel .controls')
    const decline = panel.getByRole('button', { name: '捨てない（捨札に置かれる）', exact: true })

    const { source } = await showLosingChoice(page, board, { sourceName: LONG_NAME })

    await expect(panel.locator('.choice__title')).toHaveText(`${source} の効果で、捨てる手札を 1 枚選んでください`)
    await expectReadableButton(page, decline)
    await expectReadableButton(page, panel.getByRole('button', { name: 'この行動をやめる', exact: true }))
    await expectReadableButton(page, panel.getByRole('button', { name: 'やめてロビーに戻る', exact: true }))

    const note = panel.locator('.choice__note')
    const text = panel.locator('.choice__text')
    await expect(note).toHaveText(`捨てると、${source}はスクエアに残ります`)
    await text.hover()
    // 下の 1 文の後ろにも案内の文があるので、少しずつ送って、下の 1 文の全体が見える位置で止める。
    await expect
      .poll(async () => {
        if (await isShownInside(note, text)) return true
        await page.mouse.wheel(0, 8)
        return false
      }, { intervals: [50] })
      .toBe(true)

    const { x, y } = await centerOf(page.locator('.hand--自分 .card--押せる').last())
    await page.mouse.click(x, y)
    await expect.poll(async () => (await sentAnswers(page)).map((answer) => typeof answer)).toEqual(['number'])

    await showLosingChoice(page, board, { sourceName: LONG_NAME })
    const declineAt = await centerOf(decline)
    await page.mouse.click(declineAt.x, declineAt.y)
    await expect.poll(() => sentAnswers(page)).toEqual(['選ばない'])
  })
}

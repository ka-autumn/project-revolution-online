import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import {
  createRoom,
  join,
  openDeckEditor,
  openShareDialog,
  releasePlayers,
  seatWaitingPlayer,
  uniqueName,
  waitForMessage,
} from './players.js'
import { SCENARIO_SERVER } from './servers.js'

/*
 * ほかの人の操作で画面が描き直されても、手元の操作が壊れないこと（#242、ADR-0078）。
 */

test.afterEach(releasePlayers)

/** 部屋の一覧の「すべて」の件数。描き直しが済んだかを、画面の上で確認する。 */
const roomCount = (page: Page) => page.getByRole('button', { name: /^すべて/ }).locator('.lobby__tab-count')

test('一覧を途中までスクロールしている時に、ほかの人が部屋を作っても、位置が戻らない', async ({ browser }) => {
  // 一覧は 1 ページ 6 部屋なので、画面を低くして、はみ出させる。
  const a = await join(browser, SCENARIO_SERVER, { viewport: { width: 1280, height: 600 } })
  await Promise.all(Array.from({ length: 6 }, (_, at) => seatWaitingPlayer(SCENARIO_SERVER, `並ぶ部屋${at}`)))
  const b = await join(browser, SCENARIO_SERVER)
  const list = a.locator('.lobby__rooms')
  await expect(list.locator('tbody tr')).toHaveCount(6)
  await expect(roomCount(a)).toHaveText('6')
  expect(await list.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeGreaterThan(40)
  await list.evaluate((node) => {
    node.scrollTop = 40
  })

  await createRoom(b, uniqueName('あとの部屋'))

  await expect(roomCount(a)).toHaveText('7')
  expect(await list.evaluate((node) => node.scrollTop)).toBe(40)
})

test('ボタンを押している最中に、ほかの人の操作で描き直されても、離すと押した操作が効く', async ({ browser }) => {
  const a = await join(browser, SCENARIO_SERVER)
  const b = await join(browser, SCENARIO_SERVER)
  // 要素は描き直しをまたいで残るので、押している最中に描き直しても押下は失われない（押下の後まで描き直しを待つ処理は無い）。
  await openDeckEditor(a)
  const row = a.locator('.decklist .cardrow').first()
  const count = row.locator('.counter__count')
  await expect(count).toHaveText('×4')
  // 組み始めると確認を送るので、その返事の描き直しが済んでから押す。
  await waitForMessage(a, '"kind":"デッキを確かめた"')
  await row.locator('.counter button').first().hover()
  await a.mouse.down()

  const roomName = uniqueName('押下中の部屋')
  await createRoom(b, roomName)
  await waitForMessage(a, roomName)
  await a.mouse.up()

  await expect(count).toHaveText('×3')
})

test('ロビーでボタンを押している最中に、ほかの人の操作で描き直されても、離すと押した操作が効く', async ({
  browser,
}) => {
  const a = await join(browser, SCENARIO_SERVER)
  const b = await join(browser, SCENARIO_SERVER)
  const tab = a.getByRole('button', { name: /^待機中/ })
  await tab.hover()
  await a.mouse.down()

  const roomName = uniqueName('押下中の部屋')
  await createRoom(b, roomName)
  await waitForMessage(a, roomName)
  await a.mouse.up()

  await expect(tab).toHaveAttribute('aria-pressed', 'true')
})

test('カードの一覧を下へスクロールし続けている間に続きが描き足されても、スクロールが止まらない', async ({ browser }) => {
  const a = await join(browser, SCENARIO_SERVER)
  await openDeckEditor(a)
  const list = a.locator('.deckbuild .pool')
  const items = list.locator('.pool__item')
  await expect(items).toHaveCount(24)
  // 組み始めると確認を送るので、その返事の描き直しが済んでから始める。
  await waitForMessage(a, '"kind":"デッキを確かめた"')
  const box = (await list.boundingBox())!

  // 途中で間の空かない 1 つのスクロール操作にする。`mouse.wheel` は 1 回ずつが別の操作になり、描き足しの後も
  // 次の回から動くので、スクロールが止まる不具合を再現できない。
  const input = await a.context().newCDPSession(a)
  await input.send('Input.synthesizeScrollGesture', {
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
    yDistance: -20000,
    speed: 4000,
    gestureSourceType: 'mouse',
  })

  await expect(items).toHaveCount(150)
  await expect.poll(() => list.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop)).toBeLessThan(2)
})

test('デッキ構築のカード表示で枚数を変更して描き直しても、カーソルを合わせたカードの詳細が表示され続ける', async ({ browser }) => {
  const a = await join(browser, SCENARIO_SERVER)
  await openDeckEditor(a)
  await waitForMessage(a, '"kind":"デッキを確かめた"')
  const item = a.locator('.pool__item').nth(1)
  const name = await item.locator('.card__title').innerText()
  const detail = a.locator('.panel--detail .detail')
  const count = item.locator('.counter__count')
  const before = await count.innerText()
  await item.locator('.card').hover()
  await expect(detail).toContainText(name)

  // 抜く方を押す。デッキが 4 枚ずつなら、増やす方は押せないことがある。
  await item.locator('.counter button').first().click()

  await expect(count).not.toHaveText(before)
  await expect(detail).toContainText(name)
})

test('1 行表示で名前を 2 回押してピン留めを外した後に枚数を変更しても、詳細が表示され続ける', async ({ browser }) => {
  const a = await join(browser, SCENARIO_SERVER)
  await openDeckEditor(a)
  await waitForMessage(a, '"kind":"デッキを確かめた"')
  const row = a.locator('.decklist .cardrow').first()
  const name = row.locator('.cardrow__name')
  const text = await name.innerText()
  const detail = a.locator('.panel--detail .detail')
  await name.click()
  await expect(name).toHaveAttribute('aria-pressed', 'true')
  await name.click()
  await expect(name).toHaveAttribute('aria-pressed', 'false')

  await row.locator('.counter button').first().click()

  await expect(row.locator('.counter__count')).toHaveText('×3')
  await expect(detail).toContainText(text)
})

test('日本語入力の変換中に、ほかの人の操作で描き直されても、変換が切れない', async ({ browser }) => {
  const a = await join(browser, SCENARIO_SERVER)
  const b = await join(browser, SCENARIO_SERVER)
  const input = a.locator('.lobby__name')
  await input.click()
  await input.evaluate((node: HTMLInputElement) => {
    const events: string[] = []
    Object.assign(window, { composingInput: node, compositionEvents: events })
    for (const type of ['compositionstart', 'compositionend']) node.addEventListener(type, () => events.push(type))
  })
  const ime = await a.context().newCDPSession(a)
  const compose = (text: string) =>
    ime.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
  const state = () =>
    a.evaluate(() => {
      const held = window as unknown as { composingInput: HTMLInputElement; compositionEvents: string[] }
      return {
        sameInput: held.composingInput === document.querySelector('.lobby__name'),
        focused: document.activeElement === held.composingInput,
        value: held.composingInput.value,
        events: [...held.compositionEvents],
      }
    })
  await compose('たいせん')
  const before = Number(await roomCount(a).textContent())

  const roomName = uniqueName('変換中の部屋')
  await createRoom(b, roomName)
  await waitForMessage(a, roomName)
  await compose('たいせんべや')

  expect(await state()).toEqual({ sameInput: true, focused: true, value: 'たいせんべや', events: ['compositionstart'] })

  await ime.send('Input.insertText', { text: '対戦部屋' })

  // 確定した後も、入力欄は同じ要素のまま、打った文字とフォーカスが残る。
  await expect(roomCount(a)).toHaveText(String(before + 1))
  await expect(input).toHaveValue('対戦部屋')
  expect(await state()).toMatchObject({ sameInput: true, focused: true })
})

test('使用するデッキの一覧を途中までスクロールしている時に、ほかの人が部屋を作成しても、位置とフォーカスが残る', async ({
  browser,
}) => {
  const a = await join(browser, SCENARIO_SERVER)
  const b = await join(browser, SCENARIO_SERVER)
  // 最初から持っているデッキは 1 つなので、枠の高さを行より小さくしてはみ出させる。
  await a.addStyleTag({ content: '.lobby .lobby__decks { flex: none; height: 40px; min-height: 0; overflow: auto }' })
  const list = a.locator('.lobby__decks')
  const deck = list.getByRole('radio').first()
  await expect(deck).toBeVisible()
  expect(await list.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeGreaterThan(10)
  await deck.evaluate((node: HTMLElement) => node.focus({ preventScroll: true }))
  await list.evaluate((node) => {
    node.scrollTop = 10
  })

  const roomName = uniqueName('デッキ選びの間の部屋')
  await createRoom(b, roomName)
  await waitForMessage(a, roomName)

  expect(await list.evaluate((node) => node.scrollTop)).toBe(10)
  await expect(deck).toBeFocused()
})

test('名前を決定する画面の入力欄を日本語入力で変換している時に描き直されても、変換が切れない', async ({ browser }) => {
  // 名前の無い人は用意していないので、対戦サーバとの通信の間に入り、名前を尋ねるメッセージを画面へ送る。
  let ask = (): void => {}
  const a = await join(browser, SCENARIO_SERVER, {
    prepare: (page) =>
      page.routeWebSocket(
        (url) => url.port === String(SCENARIO_SERVER.port),
        (socket) => {
          socket.connectToServer()
          ask = () => socket.send(JSON.stringify({ kind: '名前を決めてほしい' }))
        },
      ),
  })
  ask()
  const input = a.locator('.naming__input')
  await input.click()
  await input.evaluate((node: HTMLInputElement) => {
    const events: string[] = []
    Object.assign(window, { composingInput: node, compositionEvents: events })
    for (const type of ['compositionstart', 'compositionend']) node.addEventListener(type, () => events.push(type))
  })
  const ime = await a.context().newCDPSession(a)
  const compose = (text: string) =>
    ime.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
  await compose('なまえ')
  const asked = await a.evaluate(() => window.handled.length)

  ask()
  await a.waitForFunction((before) => window.handled.length > before, asked)
  await compose('なまえらん')
  await ime.send('Input.insertText', { text: '名前欄' })

  await expect(input).toHaveValue('名前欄')
  await expect(input).toBeFocused()
  expect(
    await a.evaluate(() => {
      const held = window as unknown as { composingInput: HTMLInputElement; compositionEvents: string[] }
      return { connected: held.composingInput.isConnected, events: held.compositionEvents }
    }),
  ).toEqual({ connected: true, events: ['compositionstart', 'compositionend'] })
})

test('デッキの一覧を途中までスクロールしている時に、ほかの人が部屋を作っても、位置とフォーカスが残る', async ({ browser }) => {
  const a = await join(browser, SCENARIO_SERVER)
  const b = await join(browser, SCENARIO_SERVER)
  await a.getByRole('button', { name: 'デッキ一覧' }).click()
  // 最初から持っているデッキは 1 つで、画面を低くしただけでは枠からはみ出さないので、枠の高さを小さくする。
  await a.addStyleTag({ content: '.deckbuild--list .decklist { flex: none; height: 80px }' })
  const list = a.locator('.deckbuild--list .decklist')
  await expect(list.locator('.deckcard')).toHaveCount(1)
  expect(await list.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeGreaterThan(20)
  const search = a.getByRole('searchbox', { name: 'デッキの名前で探す' })
  await search.focus()
  await list.evaluate((node) => {
    node.scrollTop = 20
  })

  const roomName = uniqueName('一覧の間の部屋')
  await createRoom(b, roomName)
  await waitForMessage(a, roomName)

  expect(await list.evaluate((node) => node.scrollTop)).toBe(20)
  await expect(search).toBeFocused()
})

test('共有のダイアログをスクロールして解説を選択している時に、ほかの人が部屋を作っても、位置と選択範囲が残る', async ({
  browser,
}) => {
  const a = await join(browser, SCENARIO_SERVER)
  const b = await join(browser, SCENARIO_SERVER)
  await openShareDialog(a)
  // スマートフォンの幅で画面を低くして、ダイアログの中をはみ出させる。
  await a.setViewportSize({ width: 390, height: 420 })
  const box = a.locator('.confirm__box.share')
  const description = a.getByRole('textbox', { name: '共有する解説' })
  await description.fill('打ちかけの解説')
  await description.evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(2, 5))
  expect(await box.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeGreaterThan(20)
  await box.evaluate((node) => {
    node.scrollTop = 20
  })

  const roomName = uniqueName('共有の間の部屋')
  await createRoom(b, roomName)
  await waitForMessage(a, roomName)

  expect(await box.evaluate((node) => node.scrollTop)).toBe(20)
  await expect(description).toBeFocused()
  await expect(description).toHaveValue('打ちかけの解説')
  expect(await description.evaluate((node: HTMLTextAreaElement) => [node.selectionStart, node.selectionEnd])).toEqual([2, 5])
})

for (const [name, open, field] of [
  ['部屋を探す欄', async () => {}, '.lobby__rooms-panel input[type="search"]'],
  [
    'デッキの名前の絞り込み',
    async (page: Page) => page.getByRole('button', { name: 'デッキ一覧' }).click(),
    '.deckbuild--list input[type="search"]',
  ],
  ['共有する名前', openShareDialog, '.share__name'],
  ['共有する解説', openShareDialog, '.share__description'],
  [
    'デッキの名前の編集',
    async (page: Page) => {
      await openDeckEditor(page)
      await waitForMessage(page, '"kind":"デッキを確かめた"')
      await page.getByRole('button', { name: 'デッキの名前を変える' }).click()
    },
    'input[aria-label="デッキの名前"]',
  ],
  [
    'デッキの解説',
    async (page: Page) => {
      await openDeckEditor(page)
      await waitForMessage(page, '"kind":"デッキを確かめた"')
      await page.getByRole('button', { name: /解説/ }).first().click()
    },
    '.confirm textarea',
  ],
  ['カードの絞り込みの欄', openDeckEditor, 'input[aria-label="名前・テキストで探す"]'],
] as const) {
  test(`${name}を日本語入力で変換している時に、ほかの人の操作で描き直されても、変換が切れない`, async ({ browser }) => {
    const a = await join(browser, SCENARIO_SERVER)
    const b = await join(browser, SCENARIO_SERVER)
    await open(a)
    const input = a.locator(field)
    await input.fill('')
    await input.evaluate((node: HTMLInputElement) => {
      const events: string[] = []
      Object.assign(window, { composingInput: node, compositionEvents: events })
      for (const type of ['compositionstart', 'compositionend']) node.addEventListener(type, () => events.push(type))
    })
    const ime = await a.context().newCDPSession(a)
    const compose = (text: string) =>
      ime.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
    await compose('たいせん')

    const roomName = uniqueName('変換中の部屋')
    await createRoom(b, roomName)
    await waitForMessage(a, roomName)
    await compose('たいせんよう')
    await ime.send('Input.insertText', { text: '対戦用' })

    await expect(input).toHaveValue('対戦用')
    await expect(input).toBeFocused()
    expect(
      await a.evaluate(() => {
        const held = window as unknown as { composingInput: HTMLInputElement; compositionEvents: string[] }
        return { connected: held.composingInput.isConnected, events: held.compositionEvents }
      }),
    ).toEqual({ connected: true, events: ['compositionstart', 'compositionend'] })
  })
}

test('確認の問いの文をマウスで押した後でも Escape でやめられ、枠にフォーカスの枠線は表示されない', async ({ browser }) => {
  const a = await join(browser, SCENARIO_SERVER)
  await a.getByRole('button', { name: 'デッキ一覧' }).click()
  await a.getByRole('button', { name: /を削除する/ }).click()
  const box = a.getByRole('alertdialog')
  await expect(box.getByRole('button').first()).toBeFocused()
  const outlineOf = () =>
    box.evaluate((node) => {
      const style = getComputedStyle(node)
      return { focusVisible: node.matches(':focus-visible'), outline: style.outlineStyle, border: style.borderColor, shadow: style.boxShadow }
    })
  const before = await outlineOf()

  await a.locator('.confirm__message').click()

  await expect(box).toBeFocused()
  expect(await outlineOf()).toEqual(before)
  expect(before.outline).toBe('none')

  await a.keyboard.press('Escape')

  await expect(box).toHaveCount(0)
})

test('「…」のメニューの余白をマウスで押した後でも Escape で閉じて「…」へ戻り、枠にフォーカスの枠線は表示されない', async ({ browser }) => {
  const a = await join(browser, SCENARIO_SERVER)
  const more = a.locator('.lobby__deck-menu').first()
  const menu = a.locator('.lobby__menu')
  const looksOf = () =>
    menu.evaluate((node) => {
      const style = getComputedStyle(node)
      return { outline: style.outlineStyle, border: style.borderColor, shadow: style.boxShadow }
    })
  // キーボードで開いた後でも枠線が表示されないことを確認するため、Enter で開く。
  await more.press('Enter')
  await expect(menu.getByRole('button').first()).toBeFocused()
  const before = await looksOf()

  // 枠の内側の余白（左上の角の近く）を押す。
  await menu.click({ position: { x: 2, y: 8 } })

  await expect(menu).toBeFocused()
  expect(await looksOf()).toEqual(before)
  expect(before.outline).toBe('none')

  await a.keyboard.press('Escape')

  await expect(menu).toHaveCount(0)
  await expect(more).toBeFocused()
})

/**
 * デッキ構築で名前を打ち込んでいる途中に、別のボタンを押す。名前の入力欄を離れた時の描き直しで、押したボタンが
 * 入れ替わらず、押した操作が効く。
 */
for (const how of ['マウス', 'タッチ'] as const) {
  for (const target of ['保存する', '← デッキ一覧に戻る'] as const) {
    test(`デッキの名前を打ち込んでいる途中に、「${target}」を${how}で押すと、その操作が効く`, async ({ browser }) => {
      const page = await join(browser, SCENARIO_SERVER, how === 'タッチ' ? { touch: true } : {})
      await openDeckEditor(page)
      await waitForMessage(page, '"kind":"デッキを確かめた"')
      await page.getByRole('button', { name: 'デッキの名前を変える' }).click()
      const name = uniqueName('保存する名前')
      const input = page.getByRole('textbox', { name: 'デッキの名前' })
      await input.fill(name)
      const button = page.getByRole('button', { name: target })
      await expect(button).toBeEnabled()

      if (how === 'タッチ') await button.tap()
      else {
        await button.hover()
        await page.mouse.down()
        await page.mouse.up()
      }

      await expect(input).toHaveCount(0)
      // 保存は打ち込んだ名前で通信まで進み、戻るは、保存していない変更を捨てるかの問いになる。
      if (target === '保存する') await waitForMessage(page, name)
      else await expect(page.locator('.confirm__box')).toBeVisible()
    })
  }
}

/**
 * 変換中に、欄ごと閉じられても、閉じた後に変換中の文字が状態へ反映されない（`text-binding.ts`）。
 * 欄を取り除く時にブラウザが `blur` を送っても、`useTextBinding` の片付けが先に済んでいる。
 */
test('共有のダイアログの名前を変換している途中にダイアログを閉じても、例外は起きず、開き直した名前は元のまま', async ({ browser }) => {
  const a = await join(browser, SCENARIO_SERVER)
  const errors: string[] = []
  a.on('pageerror', (error) => errors.push(error.message))
  await openShareDialog(a)
  const input = a.locator('.share__name')
  const original = await input.inputValue()
  await input.click()
  const ime = await a.context().newCDPSession(a)
  await ime.send('Input.imeSetComposition', { text: 'へんかんちゅう', selectionStart: 7, selectionEnd: 7 })

  // 手を動かさずに閉じる（`blur` は欄が取り除かれる時に送られる）。
  await a.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>('.share button')].find((node) => node.textContent === 'やめる')!.click())
  await expect(a.locator('.share__name')).toHaveCount(0)
  await a.getByRole('button', { name: '🔗 共有' }).click()

  await expect(a.locator('.share__name')).toHaveValue(original)
  expect(errors).toEqual([])
})

test('デッキの名前の編集を変換している途中に閉じても、例外は起きず、デッキの名前は元のまま', async ({ browser }) => {
  const a = await join(browser, SCENARIO_SERVER)
  const errors: string[] = []
  a.on('pageerror', (error) => errors.push(error.message))
  await openDeckEditor(a)
  await waitForMessage(a, '"kind":"デッキを確かめた"')
  await a.getByRole('button', { name: 'デッキの名前を変える' }).click()
  const input = a.getByRole('textbox', { name: 'デッキの名前' })
  const original = await input.inputValue()
  await input.click()
  const ime = await a.context().newCDPSession(a)
  await ime.send('Input.imeSetComposition', { text: 'へんかんちゅう', selectionStart: 7, selectionEnd: 7 })

  await input.evaluate((node) => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  await expect(input).toHaveCount(0)
  await a.getByRole('button', { name: 'デッキの名前を変える' }).click()

  await expect(a.getByRole('textbox', { name: 'デッキの名前' })).toHaveValue(original)
  expect(errors).toEqual([])
})

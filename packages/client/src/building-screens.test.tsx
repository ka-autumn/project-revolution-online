// @vitest-environment happy-dom
import type { ToClient, WireOwnedDeck, WirePoolCard, WireShare } from '@revolution/engine'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ConfirmDialog, ShareDialog } from './building-dialogs.js'
import { DeckList } from './deck-list.js'
import type { DeckListView } from './deck-list.js'
import { mount } from './index.js'
import { MyShareList, RecipeList, RecipeScreen } from './recipe-screens.js'
import { BUILD_FAILED, removeScreen, showScreen } from './screen-root.js'
import { commitComposition, composeText, unitFace } from './test-support.js'

/*
 * デッキの一覧・自分の共有・レシピの一覧・レシピ・確認と共有のダイアログが部品であること（#242、ADR-0078）。
 * 要素が描き直しをまたいで残ることを、対戦サーバの代わりの偽の WebSocket へ流すメッセージで確認する。
 */

class FakeSocket extends EventTarget {
  static latest: FakeSocket | undefined
  static readonly OPEN = 1
  readyState = 1
  sent: string[] = []

  constructor() {
    super()
    FakeSocket.latest = this
  }

  send(data: string): void {
    this.sent.push(data)
  }
  close(): void {}

  opened(): void {
    this.dispatchEvent(new Event('open'))
  }

  receive(message: ToClient): void {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) }))
  }
}

const pool: WirePoolCard[] = [
  { key: 'A', face: unitFace('見本・赤', { level: 1, colors: ['赤'] }), expansions: [] },
  { key: 'B', face: unitFace('見本・青', { level: 3, colors: ['青'] }), expansions: [] },
]
const decks = [
  { id: '1', name: '赤のデッキ', description: '', cards: Array<string>(40).fill('A') },
  { id: '2', name: '青のデッキ', description: '', cards: Array<string>(40).fill('B') },
] as unknown as WireOwnedDeck[]
const presets = [{ id: 'p1', name: '既製', cards: ['A'], cover: 'A' }]

const share = (id: string, changed: Partial<Record<keyof WireShare, unknown>> = {}): WireShare =>
  ({
    id,
    key: `key${id}`,
    recipe: 'rec1',
    sharer: 'ほかの人',
    name: `共有${id}`,
    description: '',
    visibility: 'リンクを知っている人だけ',
    revoked: false,
    format: '構築戦',
    restriction: undefined,
    ...changed,
  }) as unknown as WireShare

const lobby = { kind: 'ロビー', rooms: [], presets, chosen: '1', cpuChosen: '1', restrictions: [], own: 'じぶん' } as unknown as ToClient

let close: (() => void) | undefined
let root: HTMLElement
let socket: FakeSocket

beforeEach(() => {
  vi.stubGlobal('WebSocket', FakeSocket)
  sessionStorage.clear()
  localStorage.clear()
  history.replaceState(null, '', '/')
  root = document.createElement('main')
  document.body.append(root)
})

afterEach(() => {
  close?.()
  close = undefined
  removeScreen(root)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

/** ロビーに着いたところから始める。 */
function start(): void {
  close = mount(root, { url: 'ws://localhost:1', signInUrl: 'http://localhost:1/sign-in', participant: 'じぶん' })
  socket = FakeSocket.latest!
  socket.opened()
  socket.receive({ kind: 'カードプール', cards: pool } as unknown as ToClient)
  socket.receive({ kind: '自分のデッキ', decks } as unknown as ToClient)
  socket.receive({ kind: '自分の共有', shares: [share('1'), share('2')] } as unknown as ToClient)
  socket.receive(lobby)
}

/** ほかの人の操作で届くロビー。画面はこれで描き直される。 */
const redraw = (): void => socket.receive(lobby)

const find = <T extends HTMLElement = HTMLElement>(selector: string): T => root.querySelector<T>(selector)!
const all = (selector: string): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(selector)]

function press(label: string, scope = ''): HTMLButtonElement {
  const button = [...root.querySelectorAll<HTMLButtonElement>(`${scope} button`)].find(
    (node) => node.textContent === label || node.getAttribute('aria-label') === label,
  )
  if (button === undefined) throw new Error(`ボタンがありません: ${label}`)
  button.focus()
  button.click()
  return button
}

function type(node: HTMLInputElement | HTMLTextAreaElement, value: string, composing = false): void {
  node.focus()
  node.value = value
  node.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: composing }))
}

const deckNames = (): string[] => all('.deckcard__name').map((node) => node.textContent!)

describe('デッキの一覧の部品', () => {
  beforeEach(() => {
    start()
    press('デッキ一覧')
  })

  it('描き直しても、行と枠の要素は同じままで、枠のスクロール位置が残る', () => {
    const cards = all('.deckcard')
    const preset = find('.preset')
    const list = find('.decklist')
    list.scrollTop = 120

    redraw()

    expect(all('.deckcard')).toHaveLength(2)
    all('.deckcard').forEach((card, index) => expect(card).toBe(cards[index]))
    expect(find('.preset')).toBe(preset)
    expect(find('.decklist')).toBe(list)
    expect(list.scrollTop).toBe(120)
  })

  it('名前の絞り込みを変更しても、残る行と入力欄の要素は同じままで、フォーカスも残る', () => {
    const blue = all('.deckcard')[1]!
    const search = find<HTMLInputElement>('input[type="search"]')

    type(search, '青')

    expect(deckNames()).toEqual(['青のデッキ'])
    expect(find('.deckcard')).toBe(blue)
    expect(find('input[type="search"]')).toBe(search)
    expect(document.activeElement).toBe(search)
  })

  it('色の絞り込みを変更しても、残る行と押したチップは同じままで、フォーカスも残る', () => {
    const blue = all('.deckcard')[1]!
    const chip = all('.panel__body .filter__row:first-of-type button').find((node) => node.textContent === '青')!

    chip.focus()
    chip.click()

    expect(deckNames()).toEqual(['青のデッキ'])
    expect(find('.deckcard')).toBe(blue)
    expect(chip.isConnected).toBe(true)
    expect(document.activeElement).toBe(chip)
  })

  it('名前を日本語入力で変換している間は絞り込まず、描き直されても文字が残り、確定してから絞り込む', async () => {
    const search = find<HTMLInputElement>('input[type="search"]')
    search.focus()
    search.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    type(search, 'あお', true)

    redraw()

    expect(search.value).toBe('あお')
    expect(deckNames()).toHaveLength(2)

    search.value = '青'
    search.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(deckNames()).toEqual(['青のデッキ'])
    expect(find('input[type="search"]')).toBe(search)
    expect(search.value).toBe('青')
  })
})

describe('スマートフォンの幅のデッキの一覧の部品', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(max-width: 768px)',
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }))
    start()
    press('使用するデッキを変更する')
    press('デッキ一覧')
  })

  it('「絞り込み」を押した後と、その後の描き直しの後も、フォーカスは同じボタンにある', () => {
    const toggle = find<HTMLButtonElement>('.phone-filter-toggle')

    toggle.focus()
    toggle.click()

    expect(find('.deckbuild--list input[type="search"]')).not.toBeNull()
    expect(document.activeElement).toBe(toggle)

    redraw()

    expect(document.activeElement).toBe(toggle)
    expect(find('.phone-filter-toggle')).toBe(toggle)
  })
})

describe('自分の共有の部品', () => {
  beforeEach(() => {
    start()
    press('デッキ一覧')
    press('自分の共有')
  })

  it('公開の段階を選んだ後、返事の前に描き直されても、選んだ値のままで、行の要素も同じままである', () => {
    const row = find('.share__row')
    const select = find<HTMLSelectElement>('.share__visibility-select')
    select.focus()
    select.value = '一覧に載せる'
    select.dispatchEvent(new Event('change', { bubbles: true }))

    redraw()

    expect(find('.share__row')).toBe(row)
    expect(find('.share__visibility-select')).toBe(select)
    expect(select.value).toBe('一覧に載せる')
    expect(document.activeElement).toBe(select)
  })

  it('断られた後の描き直しでは、サーバの値に戻り、要素とフォーカスは残る。同じ理由で続けて断られても戻る', () => {
    const select = find<HTMLSelectElement>('.share__visibility-select')
    const choose = (): void => {
      select.focus()
      select.value = '一覧に載せる'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    }

    for (const _ of [1, 2]) {
      choose()
      expect(select.value).toBe('一覧に載せる')

      socket.receive({ kind: '行えなかった', reason: 'その共有はありません' })

      expect(find('.share__visibility-select')).toBe(select)
      expect(select.value).toBe('リンクを知っている人だけ')
      expect(document.activeElement).toBe(select)
    }
    expect(find('.refusal')).toBeNull()
  })

  it('返事で段階が変化したら、その値を表示する', () => {
    const select = find<HTMLSelectElement>('.share__visibility-select')

    socket.receive({ kind: '自分の共有', shares: [share('1', { visibility: '一覧に載せる' }), share('2')] } as unknown as ToClient)

    expect(find('.share__visibility-select')).toBe(select)
    expect(select.value).toBe('一覧に載せる')
  })

  it('公開の鍵が無い共有が届いたら、白い画面にせず、断りの 1 行を表示する', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    socket.receive({ kind: '自分の共有', shares: [share('1', { key: undefined })] } as unknown as ToClient)

    expect(root.textContent).toBe(BUILD_FAILED)
  })
})

describe('レシピの一覧とレシピの部品', () => {
  const summaries = [
    { key: 'rec1', name: 'レシピ一', description: '', copies: 3 },
    { key: 'rec2', name: 'レシピ二', description: '', copies: 5 },
  ]
  const listOf = (order: string, recipes: unknown): ToClient => ({ kind: 'レシピの一覧', order, recipes }) as unknown as ToClient

  beforeEach(() => {
    start()
    press('デッキ一覧')
    press('共有されたレシピ')
    socket.receive(listOf('新着', summaries))
  })

  it('並べ方を変更しても、行の要素は同じままで、順番だけが変化する', () => {
    const [first, second] = all('.decks__row')

    press('コピー数')
    socket.receive(listOf('コピー数', [summaries[1], summaries[0]]))

    expect(all('.decks__row')[0]).toBe(second)
    expect(all('.decks__row')[1]).toBe(first)
  })

  it('レシピの画面は、描き直しても行の要素が同じままである', () => {
    press('見る')
    socket.receive({ kind: 'レシピ', recipe: { key: 'rec1', cards: ['A', 'A', 'B'], shares: [share('1', { key: undefined })] } } as unknown as ToClient)
    const rows = all('.decks__row')
    expect(rows).toHaveLength(3)

    redraw()

    all('.decks__row').forEach((row, index) => expect(row).toBe(rows[index]))
  })
})

describe('確認と共有のダイアログの部品', () => {
  /** `#board` の中身を、上から並べる。 */
  const boardOrder = (): string[] => [...root.children].map((node) => node.classList[0]!)

  it('ロビーの上に開いたダイアログは、#board の中でロビーより前に来る', () => {
    start()
    const lobbyOrder = boardOrder()

    press('「赤のデッキ」の操作')
    press('共有', '.lobby__menu')

    expect(boardOrder()).toEqual(['confirm', ...lobbyOrder])

    press('やめる', '.share')
    press('「赤のデッキ」の操作')
    press('削除', '.lobby__menu')

    expect(boardOrder()).toEqual(['confirm', ...lobbyOrder])
  })

  it('確認を表示した時はやめる側へフォーカスし、描き直しではフォーカスを移さない', async () => {
    start()
    press('デッキ一覧')
    press('「赤のデッキ」を削除する')
    await Promise.resolve()
    const dialog = find('.confirm')
    const [cancel, danger] = all('.confirm button')
    expect(document.activeElement).toBe(cancel)
    danger!.focus()

    redraw()
    await Promise.resolve()

    expect(find('.confirm')).toBe(dialog)
    expect(document.activeElement).toBe(danger)
  })

  it('確認の問いの文を押した後でも、Escape でやめられる', async () => {
    start()
    press('デッキ一覧')
    press('「赤のデッキ」を削除する')
    await Promise.resolve()
    const box = find('.confirm__box')
    expect(box.getAttribute('tabindex')).toBe('-1')
    // テスト環境は、押した所に応じたフォーカスの移動をしないので、ブラウザが移す先（枠）へ移す。
    // 本物のブラウザでの移動は `redraw.spec.ts` で確認する。
    box.focus()

    find('.confirm__message').click()
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

    expect(find('.confirm')).toBeNull()
  })

  it.each([
    ['名前', '.share__name'],
    ['解説', '.share__description'],
  ])('共有の%sの欄は、描き直しても要素が同じままで、フォーカスと打った文字と選択範囲が残る', (_, selector) => {
    start()
    press('デッキ一覧')
    press('🔗 共有')
    const field = find<HTMLInputElement>(selector)
    type(field, '打ちかけの文字')
    field.setSelectionRange(2, 5)

    redraw()

    expect(find(selector)).toBe(field)
    expect(document.activeElement).toBe(field)
    expect(field.value).toBe('打ちかけの文字')
    expect([field.selectionStart, field.selectionEnd]).toEqual([2, 5])
    expect(field.closest('[data-keep-focus]')).toBeNull()
  })

  it('共有の名前を日本語入力で変換している間に描き直されても、打っている文字が残る', () => {
    start()
    press('デッキ一覧')
    press('🔗 共有')
    const field = find<HTMLInputElement>('.share__name')
    field.focus()
    field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    type(field, 'なまえ', true)

    redraw()

    expect(find('.share__name')).toBe(field)
    expect(field.value).toBe('なまえ')
  })
})

describe('共有のダイアログの名前と解説（ADR-0078）', () => {
  it('名前を日本語入力で変換している間に描き直されても、打っている文字が残り、確定した文字が残る', () => {
    start()
    press('デッキ一覧')
    press('🔗 共有')
    const field = find<HTMLInputElement>('.share__name')
    composeText(field, 'なまえ')

    redraw()

    expect(find('.share__name')).toBe(field)
    expect(field.value).toBe('なまえ')
    expect(document.activeElement).toBe(field)

    commitComposition(field, '名前')
    redraw()

    expect(field.value).toBe('名前')
  })

  it('解説を日本語入力で変換している間に描き直されても、打っている文字が残り、確定した文字が残る', () => {
    start()
    press('デッキ一覧')
    press('🔗 共有')
    const field = find<HTMLTextAreaElement>('.share__description')
    composeText(field, 'せつめい')

    redraw()

    expect(find('.share__description')).toBe(field)
    expect(field.value).toBe('せつめい')
    expect(document.activeElement).toBe(field)

    commitComposition(field, '説明')
    redraw()

    expect(field.value).toBe('説明')
  })
})

describe('部品が描画の中で投げた時（ADR-0078）', () => {
  const handlers = new Proxy({}, { get: () => () => {} }) as never
  const missing = undefined as never

  it.each([
    ['デッキの一覧', <DeckList view={{} as DeckListView} handlers={handlers} makerCatalog={{}} />],
    ['自分の共有', <MyShareList rows={missing} refusalCount={0} linkOf={missing} handlers={handlers} />],
    ['レシピの一覧', <RecipeList rows={missing} order="新着" handlers={handlers} />],
    ['レシピ', <RecipeScreen cards={missing} shares={missing} copying={false} handlers={handlers} />],
    ['確認のダイアログ', <ConfirmDialog view={missing} onConfirm={() => {}} onCancel={() => {}} />],
    ['共有のダイアログ', <ShareDialog state={missing} restrictions={[]} link={undefined} handlers={handlers} />],
  ])('%sは、白い画面にせず、断りの 1 行を表示する', async (_, component) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    showScreen(root, { kind: '画面', component })
    await Promise.resolve()

    expect(root.textContent).toBe(BUILD_FAILED)
  })
})

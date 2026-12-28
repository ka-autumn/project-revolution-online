// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AwaitingScreen } from './awaiting-screen.js'
import type { LobbyDeck } from './deck-builder.js'
import { LobbyScreen } from './lobby-screen.js'
import type { LobbyHandlers, LobbyView } from './lobby-screen.js'
import { NamingScreen } from './naming-screen.js'
import type { NamingScreenProps } from './naming-screen.js'
import { initialNotices } from './notices-view.js'
import { settlePhoneFocus } from './phone-focus.js'
import { initialPhone } from './phone.js'
import type { PhoneControl, PhoneState } from './phone.js'
import { BUILD_FAILED, removeScreen, showScreen } from './screen-root.js'
import { commitComposition, composeText } from './test-support.js'
import type { RoomView } from './view-model.js'

/*
 * ロビー・名前を決定する画面・相手を待っている画面の部品（ADR-0078）。要素が描き直しをまたいで残ることを
 * 確認する。スクロールの慣性・押している間の描き直し・日本語入力の変換のように本物のブラウザでしか
 * 起きないことは、`browser-tests/redraw.spec.ts` で確認する。
 */

const root = (): HTMLElement => {
  const found = document.querySelector<HTMLElement>('#board')
  if (found !== null) return found

  const node = document.createElement('main')
  node.id = 'board'
  document.body.append(node)
  return node
}

afterEach(() => {
  removeScreen(root())
  settlePhoneFocus(root(), undefined)
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

const deck = (index: number, changed: Partial<LobbyDeck> = {}): LobbyDeck => ({
  id: `d${index}`,
  name: `見本のデッキ${index}`,
  cover: undefined,
  colors: [],
  labels: [],
  manageable: true,
  hasUnusable: false,
  faces: [],
  refusal: undefined,
  ...changed,
})

const room = (index: number): RoomView => ({
  code: `合言葉${index}`,
  name: `架空の部屋${index}`,
  status: '待機中',
  joinable: true,
  seats: ['あいて', undefined],
  rules: '',
  refusal: undefined,
})

const handlers = (changed: Partial<LobbyHandlers> = {}): LobbyHandlers => ({
  onCreate: vi.fn(),
  onJoin: vi.fn(),
  onName: vi.fn(),
  onDeck: vi.fn(),
  onCpuDeck: vi.fn(),
  onFormat: vi.fn(),
  onRestriction: vi.fn(),
  onBuild: vi.fn(),
  deckActions: { onOpen: vi.fn(), onDuplicate: vi.fn(), onShare: vi.fn(), onDelete: vi.fn() },
  onDeckPage: vi.fn(),
  onMenu: vi.fn(),
  onRoomTab: vi.fn(),
  onRoomQuery: vi.fn(),
  onRoomPage: vi.fn(),
  ...changed,
})

const viewOf = (changed: Partial<LobbyView> = {}): LobbyView => ({
  own: 'じぶん',
  rooms: Array.from({ length: 12 }, (_, index) => room(index)),
  name: '',
  decks: Array.from({ length: 8 }, (_, index) => deck(index)),
  chosenDeck: 'd0',
  chosenCpuDeck: 'd0',
  restrictions: [],
  rules: { format: undefined, restriction: undefined },
  deckPage: 0,
  menu: undefined,
  roomTab: 'すべて',
  roomQuery: '',
  roomPage: 0,
  waiting: false,
  phone: undefined,
  notices: { state: initialNotices(), pending: undefined, send: vi.fn() },
  settings: {
    open: false,
    skipAnimations: undefined,
    confirmDetermination: { checked: false, waiting: false },
    keptByServer: false,
    onOpen: vi.fn(),
    onClose: vi.fn(),
    onSkipAnimations: vi.fn(),
    onConfirmDetermination: vi.fn(),
  },
  ...changed,
})

const show = (view: LobbyView, given: LobbyHandlers = handlers()): void =>
  showScreen(root(), { kind: '画面', component: <LobbyScreen view={view} handlers={given} makerCatalog={{}} /> })

const find = <T extends HTMLElement = HTMLElement>(selector: string): T => {
  const node = root().querySelector<T>(selector)
  if (node === null) throw new Error(`見つからない: ${selector}`)
  return node
}

const rowOfRoom = (index: number): HTMLElement => find(`[aria-label="「架空の部屋${index}」に参加する"]`).closest('tr')!
const rowOfDeck = (index: number): HTMLElement => find(`[role="radio"][aria-label="見本のデッキ${index}"]`)

const pressEscape = (on: Element): void => {
  on.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
}

const phoneOf = (changed: Partial<PhoneState>, send = vi.fn()): PhoneControl => ({
  state: { ...initialPhone(), ...changed },
  send,
  settle: vi.fn(),
})

const notice = (index: number) => ({
  id: `n${index}`,
  kind: '修正' as const,
  date: '2026-01-02',
  title: `お知らせの題${index}`,
  summary: '要約',
  body: ['本文'],
})

const noticesOf = (window: LobbyView['notices']['state']['window']) => ({
  state: { ...initialNotices(), load: { kind: '読めた' as const, notices: [notice(0), notice(1)] }, window },
  pending: undefined,
  send: vi.fn(),
})

describe('ロビーの要素は描き直しをまたいで残る（ADR-0078）', () => {
  it('対戦部屋の行は、ほかの部屋が増えても同じ要素のまま', () => {
    show(viewOf())
    const row = rowOfRoom(1)
    const body = row.closest('table')!.parentElement!
    body.scrollTop = 40

    show(viewOf({ rooms: [room(100), ...viewOf().rooms] }))

    expect(rowOfRoom(1)).toBe(row)
    expect(body.isConnected).toBe(true)
    expect(body.scrollTop).toBe(40)
  })

  it('部屋のページを送って戻しても、探す欄と一覧の枠は同じ要素のまま', () => {
    show(viewOf())
    const search = find('input[type="search"]')
    const frame = find('.lobby__rooms-panel')
    const next = find('[aria-label="部屋のページ"] [aria-label="次のページ"]')

    show(viewOf({ roomPage: 1 }))

    expect(find('input[type="search"]')).toBe(search)
    expect(find('.lobby__rooms-panel')).toBe(frame)
    expect(find('[aria-label="部屋のページ"] [aria-label="次のページ"]')).toBe(next)
  })

  it('部屋の行は、探す文字とタブで絞り込んでも残る行が同じ要素のまま', () => {
    show(viewOf())
    const row = rowOfRoom(1)

    show(viewOf({ roomQuery: '架空の部屋1' }))
    expect(rowOfRoom(1)).toBe(row)

    show(viewOf({ roomTab: '待機中' }))
    expect(rowOfRoom(1)).toBe(row)
  })

  it('デッキの行と一覧の枠は、「…」を開いても同じ要素のまま、スクロールした位置も残る', () => {
    show(viewOf())
    const row = rowOfDeck(1)
    const list = row.closest<HTMLElement>('.lobby__decks')!
    const thumbs = find('.lobby__thumbs')
    list.scrollTop = 25
    thumbs.scrollLeft = 30

    show(viewOf({ menu: 'd1' }))

    expect(rowOfDeck(1)).toBe(row)
    expect(list.isConnected).toBe(true)
    expect(list.scrollTop).toBe(25)
    expect(find('.lobby__thumbs')).toBe(thumbs)
    expect(thumbs.scrollLeft).toBe(30)
  })

  it.each([
    ['部屋名', '.lobby__name', 'name'],
    ['部屋を探す欄', 'input[type="search"]', 'roomQuery'],
  ] as const)('%s は、描き直してもフォーカス・打った文字・選んだ範囲が残る', (_, selector, key) => {
    show(viewOf())
    const input = find<HTMLInputElement>(selector)
    input.focus()
    input.value = '架空の部屋'
    input.setSelectionRange(1, 3)

    show(viewOf({ [key]: '架空の部屋', rooms: [room(100), ...viewOf().rooms] }))

    expect(document.activeElement).toBe(input)
    expect(input.value).toBe('架空の部屋')
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3])
  })

  it('相手を待っている部屋の「参加」を押すと、その部屋の合言葉を渡す', () => {
    const onJoin = vi.fn()
    show(viewOf(), handlers({ onJoin }))

    find('[aria-label="「架空の部屋0」に参加する"]').click()

    expect(onJoin).toHaveBeenCalledWith('合言葉0')
  })

  it('「対戦部屋を作成する」は、押した時の入力欄の中身を渡す', () => {
    const onCreate = vi.fn()
    show(viewOf(), handlers({ onCreate }))
    find<HTMLInputElement>('.lobby__name').value = '打ちかけ'

    find('.lobby__mode--human .lobby__go').click()

    expect(onCreate).toHaveBeenCalledWith('打ちかけ', '人間')
  })
})

describe('ロビーのページ送りとお知らせ（ADR-0078）', () => {
  it('お知らせのパネルの一覧と、全件の窓の本文の枠は、描き直してもスクロールした位置が残る', () => {
    show(viewOf({ notices: noticesOf({ kind: '一覧', tab: 'すべて' }) }))
    const panel = find('.lobby__news-panel .lobby__news-list')
    const body = find('.lobby__news-window-body')
    panel.scrollTop = 15
    body.scrollTop = 35

    show(viewOf({ notices: noticesOf({ kind: '一覧', tab: 'すべて' }), rooms: [room(100), ...viewOf().rooms] }))

    expect(find('.lobby__news-panel .lobby__news-list')).toBe(panel)
    expect(find('.lobby__news-window-body')).toBe(body)
    expect(panel.scrollTop).toBe(15)
    expect(body.scrollTop).toBe(35)
  })

  it.each([
    ['次のページ', 0, 1, '2 ページ'],
    ['前のページ', 1, 0, '1 ページ'],
  ] as const)('端のページに着いて「%s」が押せなくなると、フォーカスは今のページの番号へ移る', (label, from, to, current) => {
    const pagerButton = (name: string): HTMLButtonElement => find(`[aria-label="部屋のページ"] [aria-label="${name}"]`)
    show(viewOf({ roomPage: from }))
    pagerButton(label).focus()

    show(viewOf({ roomPage: to }))

    expect(pagerButton(label).disabled).toBe(true)
    expect(document.activeElement).toBe(pagerButton(current))
  })

  const detailOf = (id: string, count = 2) => ({
    state: { ...noticesOf({ kind: '中身', id, origin: { kind: 'パネル' } }).state, load: { kind: '読めた' as const, notices: [notice(0), notice(1)].slice(0, count) } },
    pending: undefined,
    send: vi.fn(),
  })
  const footButton = (text: string): HTMLButtonElement =>
    [...root().querySelectorAll<HTMLButtonElement>('.lobby__news-window-foot button')].find((node) => node.textContent!.includes(text))!

  it.each([
    ['前のお知らせ', 'n0', 'n1', '次のお知らせ'],
    ['次のお知らせ', 'n1', 'n0', '前のお知らせ'],
  ] as const)('端のお知らせに着いて「%s」が押せなくなると、フォーカスは反対側へ移る', (label, from, to, other) => {
    show(viewOf({ notices: detailOf(from) }))
    footButton(label).focus()

    show(viewOf({ notices: detailOf(to) }))

    expect(footButton(label).disabled).toBe(true)
    expect(document.activeElement).toBe(footButton(other))
  })

  it('前後のどちらへも移れなくなると、フォーカスは「閉じる」へ移る', () => {
    show(viewOf({ notices: detailOf('n0') }))
    footButton('前のお知らせ').focus()

    show(viewOf({ notices: detailOf('n0', 1) }))

    expect(document.activeElement).toBe(footButton('閉じる'))
  })
})

describe('ロビーの Escape', () => {
  it('「…」のメニューは、メニューの中の Escape で閉じる', () => {
    const onMenu = vi.fn()
    show(viewOf({ menu: 'd1' }), handlers({ onMenu }))

    pressEscape(find('.lobby__menu-item'))

    expect(onMenu).toHaveBeenCalledWith(undefined)
  })

  it.each([
    ['全件の窓', { kind: '一覧', tab: 'すべて' }, '.lobby__news-window-body'],
    ['中身の窓', { kind: '中身', id: 'n0', origin: { kind: 'パネル' } }, '.lobby__news-detail-title'],
  ] as const)('お知らせの%sは、ボタン以外のところからの Escape でも閉じる', (_, window, selector) => {
    const notices = noticesOf(window as LobbyView['notices']['state']['window'])
    show(viewOf({ notices }))

    pressEscape(find(selector))

    expect(notices.send).toHaveBeenCalledWith({ kind: '閉じる' })
  })

  it('お知らせの窓を開いている間は、上の帯と列を操作できなくし、閉じると戻す', () => {
    show(viewOf({ notices: noticesOf({ kind: '一覧', tab: 'すべて' }) }))
    expect(find('.topbar').inert).toBe(true)
    expect(find('.lobby__columns').inert).toBe(true)

    show(viewOf({ notices: noticesOf(undefined) }))
    expect(find('.topbar').inert).toBeFalsy()
    expect(find('.lobby__columns').inert).toBeFalsy()
  })

  it('スマホの使用するデッキのシートは、ボタン以外のところからの Escape で閉じる', () => {
    const send = vi.fn()
    show(viewOf({ phone: phoneOf({ deckSheet: true }, send) }))

    pressEscape(find('.lobby__decks-panel .panel__title'))

    expect(send).toHaveBeenCalledWith({ kind: 'デッキのシートを閉じる' })
  })

  it('スマホのシートを閉じて描き直すと、ほかを操作できなくした指定は残らない', () => {
    show(viewOf({ phone: phoneOf({ deckSheet: true }) }))
    settlePhoneFocus(root(), undefined)
    expect(find('.topbar').inert).toBe(true)

    show(viewOf({ phone: phoneOf({ deckSheet: false }) }))
    settlePhoneFocus(root(), undefined)

    expect([...root().querySelectorAll<HTMLElement>('*')].filter((node) => node.inert)).toEqual([])
  })

  it('PC の幅に戻ると、スマホのタブと中身の結び付きは属性ごと無くなる', () => {
    show(viewOf({ phone: phoneOf({}) }))
    expect(find('.lobby__mode--human').getAttribute('role')).toBe('tabpanel')

    show(viewOf())

    for (const selector of ['.lobby__mode--human', '.lobby__mode--cpu', '.lobby__rooms-panel']) {
      expect(find(selector).hasAttribute('id')).toBe(false)
      expect(find(selector).hasAttribute('role')).toBe(false)
    }
  })
})

describe('名前を決定する画面（ADR-0020・ADR-0078）', () => {
  const showNaming = (changed: Partial<NamingScreenProps> = {}): NamingScreenProps => {
    const props: NamingScreenProps = { draft: '', reason: undefined, refused: false, handlers: { onDraft: vi.fn(), onDecide: vi.fn() }, ...changed }
    showScreen(root(), { kind: '画面', component: <NamingScreen {...props} /> })
    return props
  }

  it('打ち込むと文字数の表示が更新され、「これにする」で打ち込んだ中身を渡す', () => {
    const { handlers } = showNaming()
    const input = find<HTMLInputElement>('.naming__input')

    input.value = 'なまえ'
    input.dispatchEvent(new Event('input'))
    find('.naming button').click()

    expect(find('.naming__count').textContent).toMatch(/^3 \//)
    expect(handlers.onDraft).toHaveBeenLastCalledWith('なまえ')
    expect(handlers.onDecide).toHaveBeenCalledWith('なまえ')
  })

  it('描き直してもフォーカス・打った文字・選んだ範囲が残る', () => {
    showNaming()
    const input = find<HTMLInputElement>('.naming__input')
    input.focus()
    input.value = 'なまえ'
    input.setSelectionRange(1, 2)

    showNaming({ draft: 'なまえ' })

    expect(find('.naming__input')).toBe(input)
    expect(document.activeElement).toBe(input)
    expect(input.value).toBe('なまえ')
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 2])
  })

  it('断りの返事が届いた描き直しでは、ボタンにあったフォーカスを入力欄の末尾へ移す', () => {
    showNaming({ draft: 'なまえ' })
    find('.naming button').focus()

    showNaming({ draft: 'なまえ', reason: 'その名前は使えません', refused: true })

    const input = find<HTMLInputElement>('.naming__input')
    expect(document.activeElement).toBe(input)
    expect(input.selectionStart).toBe(3)
    expect(find('.naming__refusal').textContent).toBe('その名前は使えません')
  })
})

describe('日本語入力の変換中（ADR-0078）', () => {
  it('部屋名は、状態が古いまま描き直されても変換中の文字が残り、確定した文字が状態へ渡る', () => {
    const onName = vi.fn()
    show(viewOf(), handlers({ onName }))
    const input = find<HTMLInputElement>('.lobby__name')

    composeText(input, 'へや')
    show(viewOf({ rooms: [room(100), ...viewOf().rooms] }), handlers({ onName }))

    expect(find('.lobby__name')).toBe(input)
    expect(input.value).toBe('へや')
    expect(document.activeElement).toBe(input)

    commitComposition(input, '部屋')
    show(viewOf({ name: '部屋' }), handlers({ onName }))

    expect(onName).toHaveBeenLastCalledWith('部屋')
    expect(input.value).toBe('部屋')
  })

  it('部屋を探す欄は、変換中は絞り込まず、描き直されても文字が残り、確定してから絞り込む', () => {
    const onRoomQuery = vi.fn()
    show(viewOf(), handlers({ onRoomQuery }))
    const input = find<HTMLInputElement>('input[type="search"]')

    composeText(input, 'へや')
    show(viewOf({ rooms: [room(100), ...viewOf().rooms] }), handlers({ onRoomQuery }))

    expect(find('input[type="search"]')).toBe(input)
    expect(input.value).toBe('へや')
    expect(onRoomQuery).not.toHaveBeenCalled()

    commitComposition(input, '部屋')
    show(viewOf({ roomQuery: '部屋' }), handlers({ onRoomQuery }))

    expect(onRoomQuery).toHaveBeenCalledTimes(1)
    expect(onRoomQuery).toHaveBeenCalledWith('部屋')
    expect(input.value).toBe('部屋')
  })

  it('名前を決定する画面は、状態が古いまま描き直されても変換中の文字が残り、文字数の表示は変換中も更新される', () => {
    const onDraft = vi.fn()
    const props: NamingScreenProps = { draft: '', reason: undefined, refused: false, handlers: { onDraft, onDecide: vi.fn() } }
    showScreen(root(), { kind: '画面', component: <NamingScreen {...props} /> })
    const input = find<HTMLInputElement>('.naming__input')

    composeText(input, 'なまえ')
    showScreen(root(), { kind: '画面', component: <NamingScreen {...props} /> })

    expect(find('.naming__input')).toBe(input)
    expect(input.value).toBe('なまえ')
    expect(find('.naming__count').textContent).toMatch(/^3 \//)

    commitComposition(input, '名前')
    showScreen(root(), { kind: '画面', component: <NamingScreen {...props} draft="名前" /> })

    expect(onDraft).toHaveBeenLastCalledWith('名前')
    expect(input.value).toBe('名前')
    expect(find('.naming__count').textContent).toMatch(/^2 \//)
  })
})

describe('相手を待っている画面', () => {
  it('「やめてロビーに戻る」を押すと、呼ぶ側へ伝える', () => {
    const onLeave = vi.fn()
    showScreen(root(), { kind: '画面', component: <AwaitingScreen onLeave={onLeave} /> })

    find('.awaiting button').click()

    expect(onLeave).toHaveBeenCalled()
  })
})

describe('部品が投げた時（ADR-0078）', () => {
  it('根の部品が受け止めて、断りの 1 行を表示する', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const broken = viewOf({ rooms: null as unknown as readonly RoomView[] })

    show(broken)

    await vi.waitFor(() => expect(root().textContent).toBe(BUILD_FAILED))
  })
})

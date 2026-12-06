// @vitest-environment happy-dom
import { NOT_SIGNED_IN } from '@revolution/engine'
import type { ToClient } from '@revolution/engine'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from './index.js'
import { settlePhoneScroll } from './phone-scroll.js'
import { focusBefore } from './dialog-focus.js'
import { BUILD_FAILED } from './screen-root.js'

/*
 * `mount` が画面を根の部品を通して表示すること（ADR-0078）。対戦サーバの代わりに、サーバから
 * 届いたことにするメッセージを流せる偽の WebSocket を置く。
 */

// 描く前の処理（`redraw` の中、Preact の外）で投げる場面を作成するために差し替える。ふだんは本物を呼ぶ。
vi.mock('./dialog-focus.js', async (load) => {
  const original = await load<typeof import('./dialog-focus.js')>()
  return { ...original, focusBefore: vi.fn(original.focusBefore) }
})

// 描いた後の処理（Preact の外）で投げる場面を作成するために差し替える。ふだんは本物を呼ぶ。
vi.mock('./phone-scroll.js', async (load) => {
  const original = await load<typeof import('./phone-scroll.js')>()
  return { ...original, settlePhoneScroll: vi.fn(original.settlePhoneScroll) }
})

class FakeSocket extends EventTarget {
  static latest: FakeSocket | undefined
  static readonly OPEN = 1
  readyState = 1

  constructor() {
    super()
    FakeSocket.latest = this
  }

  send(): void {}
  close(): void {}

  opened(): void {
    this.dispatchEvent(new Event('open'))
  }

  receive(message: ToClient): void {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) }))
  }
}

let close: (() => void) | undefined
let root: HTMLElement

beforeEach(() => {
  vi.stubGlobal('WebSocket', FakeSocket)
  sessionStorage.clear()
  root = document.createElement('main')
  document.body.append(root)
})

afterEach(() => {
  close?.()
  close = undefined
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.mocked(settlePhoneScroll).mockClear()
  document.body.replaceChildren()
})

const start = (): FakeSocket => {
  close = mount(root, { url: 'ws://localhost:1', signInUrl: 'http://localhost:1/sign-in', participant: 'じぶん' })
  return FakeSocket.latest!
}

describe('根の部品を通して表示する（ADR-0078）', () => {
  it('ログインが要る時は、#board を直に書き換えずに「ログインへ移動しています」を表示する', () => {
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined)
    const socket = start()
    const replaced = vi.spyOn(root, 'replaceChildren')

    socket.receive({ kind: '行えなかった', reason: NOT_SIGNED_IN })

    expect(assign).toHaveBeenCalledWith('http://localhost:1/sign-in')
    expect(root.children).toHaveLength(1)
    expect(root.querySelector('p.status')!.textContent).toBe('ログインへ移動しています')
    expect(replaced).not.toHaveBeenCalled()
  })

  it('描いた後の処理で投げても、白い画面にせず、#board を直に書き換えずに断りの 1 行を表示する', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const failure = new Error('寸法を測れなかった')
    vi.mocked(settlePhoneScroll).mockImplementationOnce(() => {
      throw failure
    })
    const replaced = vi.spyOn(root, 'replaceChildren')

    start()

    expect(root.children).toHaveLength(1)
    expect(root.querySelector('p.status')!.textContent).toBe(BUILD_FAILED)
    expect(error).toHaveBeenCalledWith('画面を組み立てられませんでした:', failure)
    expect(replaced).not.toHaveBeenCalled()
  })

  it('後片付けをすると、#board から Preact の木を外す', () => {
    start()
    expect(root.children.length).toBeGreaterThan(0)

    close!()
    close = undefined

    expect(root.childNodes).toHaveLength(0)
  })

  it('組み立てで投げた時は、描いた後の処理へ進まない', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const socket = start()
    socket.opened()
    vi.mocked(settlePhoneScroll).mockClear()
    vi.mocked(focusBefore).mockImplementationOnce(() => {
      throw new Error('組み立てに失敗した')
    })

    socket.receive({ kind: '名前を決めてほしい' } as ToClient)

    await vi.waitFor(() => expect(root.textContent).toBe(BUILD_FAILED))
    expect(settlePhoneScroll).not.toHaveBeenCalled()
  })
})

/* 届いたことにする盤面。中身は空でよい。 */
const emptyZones = () => Object.fromEntries(['山札', 'プランゾーン', '手札', '捨札', 'エネルギーゾーン', 'スマッシュゾーン', 'トラップゾーン', 'リムーブゾーン', 'パートナーゾーン'].map((zone) => [zone, []]))
const emptyBoard = {
  viewer: '先攻',
  squares: Array.from({ length: 9 }, () => []),
  effective: [],
  effectiveKeywords: [],
  zones: { 先攻: emptyZones(), 後攻: emptyZones() },
  damage: { 先攻: 0, 後攻: 0 },
  turn: { number: 1, active: '先攻', phase: 'メインフェイズ', priority: '先攻', passedBy: undefined, endOfTurnTriggered: false, energyPlaced: false },
  bank: [],
  resolveZone: [],
  triggered: [],
  createdAbilities: [],
  playedIntoCenter: [],
  trapConditionsMet: [],
  courageConditionsMet: [],
  battles: [],
  smashJudgments: [],
  result: undefined,
  log: [],
  namedInLog: [],
}

const lobbyMessages = [
  { kind: 'カードプール', cards: [] },
  {
    kind: '自分のデッキ',
    decks: [
      { id: 'd1', name: '見本の1', description: '', cards: [] },
      { id: 'd2', name: '見本の2', description: '', cards: [] },
    ],
  },
  { kind: 'ロビー', rooms: [], presets: [], chosen: 'd1', cpuChosen: 'd1', restrictions: [{ id: 'r1', name: '見本のリスト', limits: [] }], own: 'じぶん' },
] as unknown as readonly ToClient[]

const startWith = (...messages: readonly unknown[]): FakeSocket => {
  const socket = start()
  socket.opened()
  for (const message of messages) socket.receive(message as ToClient)
  return socket
}

const childrenOf = (): string[] => [...root.children].map((node) => node.className)

const find = <T extends HTMLElement = HTMLElement>(selector: string): T => root.querySelector<T>(selector)!

const pressByText = (selector: string, text: string): void => {
  ;[...root.querySelectorAll<HTMLElement>(selector)].find((node) => node.textContent === text)!.click()
}

describe('#board の子の並び（ADR-0078）', () => {
  it('名前を決定する画面だけを置く', () => {
    startWith({ kind: '名前を決めてほしい' })

    expect(childrenOf()).toEqual(['naming'])
  })

  it('相手を待っている画面だけを置く', () => {
    startWith({ kind: '相手を待っている', room: '合言葉' })

    expect(childrenOf()).toEqual(['awaiting'])
  })

  it('対戦中に切断すると、状態の 1 行を対戦画面の前に置く', () => {
    const socket = startWith({ kind: '席についた', seat: '先攻', room: '合言葉', opponent: { kind: 'CPU' }, own: 'じぶん' }, { kind: '盤面', perspective: emptyBoard, actions: [] })

    socket.dispatchEvent(new Event('close'))

    expect(childrenOf()).toEqual(['status', 'duel'])
    expect(find('.duel')).not.toBeNull()
  })

  it('対戦中に盤面が届いて描き直しても、対戦画面の枠・盤面・手札・右の列の要素は同じままである', () => {
    const socket = startWith({ kind: '席についた', seat: '先攻', room: '合言葉', opponent: { kind: 'CPU' }, own: 'じぶん' }, { kind: '盤面', perspective: emptyBoard, actions: [] })
    const kept = ['.duel', '.duel__center', '.hand--自分', '.log', '.detail', '.phases'].map((selector) => [selector, find(selector)] as const)

    socket.receive({ kind: '盤面', perspective: emptyBoard, actions: [] } as unknown as ToClient)

    for (const [selector, node] of kept) expect(find(selector), selector).toBe(node)
  })

  it('ロビーから開いた確認のダイアログはロビーより前に置き、ロビーの要素は作成し直さない', () => {
    startWith(...lobbyMessages)
    const lobby = find('.lobby')
    expect(childrenOf()).toEqual(['lobby'])

    find('[aria-label="「見本の1」の操作"]').click()
    pressByText('.lobby__menu-item', '削除')

    expect(childrenOf()).toEqual(['confirm', 'lobby'])
    expect(find('.lobby')).toBe(lobby)
  })
})

describe('ロビーと名前を決定する画面の選んだ値は、断りの返事の後も残る', () => {
  it('選んだ使用デッキと禁止／制限リストは、断りの返事で描き直しても変化しない', () => {
    const socket = startWith(...lobbyMessages)
    find('[role="radio"][aria-label="見本の2"]').click()
    const restriction = root.querySelectorAll<HTMLSelectElement>('.lobby__rule-select')[1]!
    restriction.value = '制限なし'
    restriction.dispatchEvent(new Event('change'))

    socket.receive({ kind: '行えなかった', reason: '部屋がありません' })

    expect(find('[role="radio"][aria-label="見本の2"]').getAttribute('aria-checked')).toBe('true')
    expect(restriction.isConnected).toBe(true)
    expect(restriction.value).toBe('制限なし')
  })

  it('選んだ CPU が使用するデッキは、断りの返事で描き直しても変化しない', () => {
    // 見本の自分のデッキはカードが無く CPU に選べないので、自分のデッキを届けず、既製デッキを 2 つ届ける。
    const presets = [
      { id: 'p1', name: '既製の1' },
      { id: 'p2', name: '既製の2' },
    ]
    const socket = startWith({ ...lobbyMessages[2], presets, chosen: 'p1', cpuChosen: 'p1' })
    const thumb = (name: string): HTMLElement => find(`.lobby__thumb[aria-label="${name}"]`)
    thumb('既製の2').click()
    const chosen = thumb('既製の2')
    expect(chosen.getAttribute('aria-checked')).toBe('true')

    socket.receive({ kind: '行えなかった', reason: '部屋がありません' })

    expect(thumb('既製の2')).toBe(chosen)
    expect(chosen.getAttribute('aria-checked')).toBe('true')
    expect(thumb('既製の1').getAttribute('aria-checked')).toBe('false')
  })

  it('打ち込んだ部屋名は、返事を待たずに届いた描き直しでも残る', () => {
    const socket = startWith(...lobbyMessages)
    const input = find<HTMLInputElement>('.lobby__name')
    input.focus()
    input.value = '打ちかけ'
    input.dispatchEvent(new Event('input'))

    socket.receive(lobbyMessages[2]!)

    expect(find('.lobby__name')).toBe(input)
    expect(input.value).toBe('打ちかけ')
    expect(document.activeElement).toBe(input)
  })

  it('「これにする」を押した後の断りでは、打った名前が残り、入力欄にフォーカスが戻る', () => {
    const socket = startWith({ kind: '名前を決めてほしい' })
    const input = find<HTMLInputElement>('.naming__input')
    input.value = 'なまえ'
    input.dispatchEvent(new Event('input'))
    const decide = find('.naming button')
    decide.focus()
    decide.click()

    socket.receive({ kind: '名前を決めてほしい', reason: 'その名前は使えません' } as ToClient)

    expect(find('.naming__input')).toBe(input)
    expect(input.value).toBe('なまえ')
    expect(document.activeElement).toBe(input)
  })
})

describe('お知らせの窓の Escape', () => {
  it('フォーカスが窓の外（body）にあっても、画面全体で受けた Escape で閉じる', async () => {
    vi.stubEnv('VITE_NOTICES_URL', 'http://localhost:1/notices.json')
    const notices = [{ id: 'n0', kind: '修正', date: '2026-01-02', title: '見本のお知らせ', summary: '要約', body: ['本文'] }]
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ notices }))))
    startWith(...lobbyMessages)
    await vi.waitFor(() => expect(root.querySelector('.lobby__news-all')).not.toBeNull())
    find('.lobby__news-all').click()
    ;(document.activeElement as HTMLElement).blur()
    expect(document.activeElement).toBe(document.body)

    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

    expect(root.querySelector('.lobby__news-window')).toBeNull()
    vi.unstubAllEnvs()
  })
})

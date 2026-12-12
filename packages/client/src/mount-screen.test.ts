// @vitest-environment happy-dom
import { NOT_SIGNED_IN } from '@revolution/engine'
import type { ToClient } from '@revolution/engine'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from './index.js'
import { settlePhoneScroll } from './phone-scroll.js'
import { focusBefore } from './dialog-focus.js'
import { BUILD_FAILED } from './screen-root.js'
import { PHONE_WIDTH_QUERY } from './phone.js'
import { emptyBoard as testBoard, instance } from './test-support.js'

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

describe('スマートフォンで、選ぶのを待たれている間に表向きのカードを押す（ADR-0084、#453）', () => {
  /** 幅をスマートフォンにする。`mount` は `matchMedia` で並べ方を決定する。 */
  const asPhone = (): void => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === PHONE_WIDTH_QUERY,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }))
  }
  /** 真ん中のスクエアに相手のユニットが 1 体いる盤面。 */
  const withUnit = () => {
    const base = testBoard('先攻')
    return { ...base, squares: base.squares.map((each, index) => (index === 4 ? [instance('相手', '後攻')] : each)) }
  }
  const target = {
    kind: '選んでほしい',
    choice: { player: '先攻', purpose: '効果の対象', mayDecline: false, answered: 0, mayGoBack: false, mayCancel: false, candidates: [{ kind: '見えている', card: '相手' }] },
  }
  const seated = { kind: '席についた', seat: '先攻', room: '合言葉', opponent: { kind: 'CPU' }, own: 'じぶん' }
  const sentMoves = (send: { readonly mock: { readonly calls: readonly (readonly unknown[])[] } }): unknown[] =>
    send.mock.calls.map(([data]) => JSON.parse(String(data)) as { readonly kind: string }).filter((each) => each.kind === '選ぶ')
  const unit = (): HTMLElement => find('.square .card[data-card-id="相手"]')
  const buttonOf = (label: string): HTMLButtonElement => [...root.querySelectorAll<HTMLButtonElement>('.dialog button')].find((each) => each.textContent === label)!

  it('タップしても答えを送らず、詳細と「選択する」のシートを表示し、「選択する」で答えを送る', async () => {
    asPhone()
    const send = vi.spyOn(FakeSocket.prototype, 'send')
    startWith(seated, { kind: '盤面', perspective: withUnit(), actions: [] }, target)

    unit().click()

    expect(sentMoves(send)).toEqual([])
    expect(find('.dialog--カード選択 .dialog__title')?.textContent).toBe('テスト・相手')
    expect(find('.dialog--カード選択 .dialog__lead')?.textContent).toBe('このカードを選びますか')

    buttonOf('選択する').click()

    expect(sentMoves(send)).toEqual([{ kind: '選ぶ', answer: 0 }])
    await vi.waitFor(() => expect(find('.dialog--カード選択 .dialog__sending')?.textContent).toBe('通信中…'))
  })

  it('答えが受け入れられて選択が終わったら、シートを閉じ、押したカードの詳細のシートも残らない', () => {
    asPhone()
    const socket = startWith(seated, { kind: '盤面', perspective: withUnit(), actions: [] }, target)
    unit().click()
    buttonOf('選択する').click()

    socket.receive({ kind: '盤面', perspective: withUnit(), actions: [] } as unknown as ToClient)

    expect(root.querySelector('.dialog')).toBeNull()
  })

  it('「閉じる」で、何も送らずに閉じ、続けて選べる', () => {
    asPhone()
    const send = vi.spyOn(FakeSocket.prototype, 'send')
    startWith(seated, { kind: '盤面', perspective: withUnit(), actions: [] }, target)
    unit().click()

    buttonOf('閉じる').click()

    expect(root.querySelector('.dialog')).toBeNull()
    expect(sentMoves(send)).toEqual([])
    expect(unit().classList.contains('card--押せる')).toBe(true)
  })

  it('送った答えが断られたら、シートを閉じる', () => {
    asPhone()
    const socket = startWith(seated, { kind: '盤面', perspective: withUnit(), actions: [] }, target)
    unit().click()
    buttonOf('選択する').click()

    socket.receive({ kind: '行えなかった', reason: 'テストの断り' } as unknown as ToClient)

    expect(root.querySelector('.dialog--カード選択')).toBeNull()
  })

  const pressEscape = (): void => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  }

  it('送る前は画面全体で受けた Escape で閉じ、何も送らない', () => {
    asPhone()
    const send = vi.spyOn(FakeSocket.prototype, 'send')
    startWith(seated, { kind: '盤面', perspective: withUnit(), actions: [] }, target)
    unit().click()
    expect(root.querySelector('.dialog--カード選択')).not.toBeNull()

    pressEscape()

    expect(root.querySelector('.dialog--カード選択')).toBeNull()
    expect(sentMoves(send)).toEqual([])
  })

  it('送った後は、Escape でも閉じない', () => {
    asPhone()
    startWith(seated, { kind: '盤面', perspective: withUnit(), actions: [] }, target)
    unit().click()
    buttonOf('選択する').click()

    pressEscape()

    expect(root.querySelector('.dialog--カード選択')).not.toBeNull()
  })

  it('送った後に相手の繋がりの知らせで描き直されても、閉じず、もう一度は送らない', () => {
    asPhone()
    const send = vi.spyOn(FakeSocket.prototype, 'send')
    const socket = startWith(seated, { kind: '盤面', perspective: withUnit(), actions: [] }, target)
    unit().click()
    buttonOf('選択する').click()

    socket.receive({ kind: '相手の繋がり', connected: false } as unknown as ToClient)
    // 知らせを受けて描き直したことは、操作パネルの切断の 1 行で分かる。
    expect(root.querySelector('.controls__offline')).not.toBeNull()
    buttonOf('選択する').click()

    expect(root.querySelector('.dialog--カード選択')).not.toBeNull()
    expect(buttonOf('選択する').disabled).toBe(true)
    expect(sentMoves(send)).toEqual([{ kind: '選ぶ', answer: 0 }])
  })

  it('同じカードが別の番号の候補として届き直したら、前に開いたシートを閉じる', () => {
    asPhone()
    const send = vi.spyOn(FakeSocket.prototype, 'send')
    const socket = startWith(seated, { kind: '盤面', perspective: withUnit(), actions: [] }, target)
    unit().click()
    expect(root.querySelector('.dialog--カード選択')).not.toBeNull()

    socket.receive({
      ...target,
      choice: { ...target.choice, candidates: [{ kind: '見えている', card: 'ほか' }, { kind: '見えている', card: '相手' }] },
    } as unknown as ToClient)

    expect(root.querySelector('.dialog--カード選択')).toBeNull()
    expect(sentMoves(send)).toEqual([])
  })
})

describe('ロビーの「演出を表示しない」（ADR-0083）', () => {
  const checkbox = (): HTMLInputElement | null => root.querySelector<HTMLInputElement>('.lobby__cpu-option input')
  const savedPreferences = (send: { readonly mock: { readonly calls: readonly (readonly unknown[])[] } }): unknown[] =>
    send.mock.calls.map(([data]) => JSON.parse(String(data)) as { readonly kind: string }).filter((each) => each.kind === '画面の好みを保存する')

  it('画面の好みが届くまでは、チェックを表示しない', () => {
    startWith(...lobbyMessages)

    expect(checkbox()).toBeNull()
  })

  it('届いたら、CPU戦の欄の「CPUと対戦する」のすぐ上に、届いた値で表示する。対人戦の欄には表示しない', () => {
    startWith({ kind: '画面の好み', preferences: { skipAnimations: true } }, ...lobbyMessages)

    expect(checkbox()?.checked).toBe(true)
    expect(checkbox()!.closest('.lobby__mode--cpu')).not.toBeNull()
    expect(root.querySelector('.lobby__mode--human .lobby__cpu-option')).toBeNull()
    expect(checkbox()!.closest('label')!.nextElementSibling?.textContent).toContain('CPUと対戦する')
    expect(root.querySelector(`#${checkbox()!.getAttribute('aria-describedby')}`)?.textContent).toBe('CPU戦で、フェイズの切り替わりなどの演出を表示せずに進めます')
  })

  it('切り替えるとすぐ保存を頼み、返事が届くまでは押せない状態にし、返事の値で表示する', () => {
    const socket = startWith({ kind: '画面の好み', preferences: { skipAnimations: false } }, ...lobbyMessages)
    const send = vi.spyOn(socket, 'send')

    checkbox()!.click()

    expect(savedPreferences(send)).toEqual([{ kind: '画面の好みを保存する', preferences: { skipAnimations: true } }])
    expect(checkbox()!.checked).toBe(true)
    expect(checkbox()!.getAttribute('aria-disabled')).toBe('true')

    // 返事を待っている間に押しても、切り替わらず、重ねて送らない。
    checkbox()!.click()
    expect(checkbox()!.checked).toBe(true)
    expect(savedPreferences(send)).toHaveLength(1)

    socket.receive({ kind: '画面の好み', preferences: { skipAnimations: true } })
    expect(checkbox()!.checked).toBe(true)
    expect(checkbox()!.hasAttribute('aria-disabled')).toBe(false)
  })

  it('断られたら、チェックを元の値に戻す', () => {
    const socket = startWith({ kind: '画面の好み', preferences: { skipAnimations: false } }, ...lobbyMessages)

    checkbox()!.click()
    expect(checkbox()!.checked).toBe(true)

    socket.receive({ kind: '行えなかった', reason: 'ログインしていないと設定を保存できません' })

    expect(checkbox()!.checked).toBe(false)
    expect(checkbox()!.hasAttribute('aria-disabled')).toBe(false)
  })
})

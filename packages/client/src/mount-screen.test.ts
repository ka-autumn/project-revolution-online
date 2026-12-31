// @vitest-environment happy-dom
import { NOT_SIGNED_IN } from '@revolution/engine'
import type { ToClient, WirePerspective } from '@revolution/engine'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { delayBeforeAttempt } from './connection.js'
import { mount } from './index.js'
import { settlePhoneScroll } from './phone-scroll.js'
import { focusBefore } from './dialog-focus.js'
import { BUILD_FAILED } from './screen-root.js'
import { PHONE_WIDTH_QUERY } from './phone.js'
import { emptyBoard as testBoard, instance, unitFace, withZone } from './test-support.js'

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
  // 偽のタイマーを使ったテストが途中で失敗しても、後のテストは本物のタイマーで走らせる。
  vi.useRealTimers()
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

// ADR-0088。同じ名前の味方が 2 枚いる盤面でも、どのスクエアのユニットを選んだかが分かるように、盤面で 1 枚ずつ選ぶ。
describe('盤面のユニットを 2 枚続けて選ぶ', () => {
  const twins = unitFace('テスト・同じ名前')
  const boardWithTwins = {
    ...emptyBoard,
    squares: emptyBoard.squares.map((_, index) =>
      index === 0 ? [instance('a', '先攻', { card: twins })] : index === 1 ? [instance('b', '先攻', { card: twins })] : index === 4 ? [instance('x', '後攻')] : [],
    ),
  }
  const asked = (nth: number, candidates: readonly string[]) => ({
    kind: '選んでほしい',
    choice: {
      player: '先攻',
      purpose: '効果の対象',
      mayDecline: false,
      candidates: candidates.map((card) => ({ kind: '見えている', card })),
      answered: nth - 1,
      mayCancel: true,
      mayGoBack: true,
      series: { nth, of: 2 },
    },
  })
  const seated = () =>
    startWith(
      { kind: '席についた', seat: '先攻', room: '合言葉', opponent: { kind: 'CPU' }, own: 'じぶん' },
      { kind: '盤面', perspective: boardWithTwins, actions: [] },
      asked(1, ['a', 'b', 'x']),
    )
  const cardOnBoard = (id: string): HTMLElement => find(`.duel .square [data-card-id="${id}"]`)
  const selected = (): string[] => [...root.querySelectorAll<HTMLElement>('.duel .square .card--選択中')].map((card) => card.dataset.cardId!)
  const sentBy = (socket: FakeSocket): unknown[] => {
    const sent: unknown[] = []
    vi.spyOn(socket, 'send').mockImplementation((data?: unknown) => void sent.push(JSON.parse(String(data))))
    return sent
  }

  it('手札から 2 枚を選ぶ時は、今までどおり一覧を出す', () => {
    startWith(
      { kind: '席についた', seat: '先攻', room: '合言葉', opponent: { kind: 'CPU' }, own: 'じぶん' },
      { kind: '盤面', perspective: withZone(boardWithTwins as unknown as WirePerspective, '先攻', '手札', [
        { kind: '見えている', instance: instance('h1', '先攻') },
        { kind: '見えている', instance: instance('h2', '先攻') },
      ]), actions: [] },
      asked(1, ['h1', 'h2']),
    )

    expect(root.querySelector('.picker')).not.toBeNull()
  })

  it('一覧を出さず、盤面のユニットを押して 1 枚ずつ答える', () => {
    const socket = seated()
    const sent = sentBy(socket)

    expect(root.querySelector('.picker')).toBeNull()
    cardOnBoard('b').click()

    expect(sent).toEqual([{ kind: '選ぶ', answer: 1 }])
  })

  it('2 枚目を選ぶ間は、1 枚目に選んだユニットだけを選んでいる見た目にする', () => {
    const socket = seated()
    cardOnBoard('b').click()

    socket.receive(asked(2, ['a', 'x']) as unknown as ToClient)

    expect(selected()).toEqual(['b'])
    expect(cardOnBoard('b').classList.contains('card--押せる')).toBe(false)
    expect(cardOnBoard('b').getAttribute('aria-label')).toContain('（選択中）')
    expect(cardOnBoard('a').classList.contains('card--押せる')).toBe(true)
  })

  it('ボタンモードで番号のボタンから答えても、選んだユニットを選んでいる見た目にする', () => {
    const socket = seated()
    pressByText('.duel button', 'ボタン')
    ;[...root.querySelectorAll<HTMLElement>('.duel .controls button')].find((button) => button.textContent!.startsWith('2'))!.click()

    socket.receive(asked(2, ['a', 'x']) as unknown as ToClient)

    expect(selected()).toEqual(['b'])
  })

  it('「ひとつ戻る」で 1 枚目に戻ると、選んでいる見た目を外す', () => {
    const socket = seated()
    cardOnBoard('b').click()
    socket.receive(asked(2, ['a', 'x']) as unknown as ToClient)

    socket.receive(asked(1, ['a', 'b', 'x']) as unknown as ToClient)

    expect(selected()).toEqual([])
  })

  it('席につき直した後は、前に選んだユニットを引き継がない', () => {
    const socket = seated()
    cardOnBoard('b').click()

    socket.receive({ kind: '席についた', seat: '先攻', room: '合言葉', opponent: { kind: 'CPU' }, own: 'じぶん' } as unknown as ToClient)
    socket.receive({ kind: '盤面', perspective: boardWithTwins, actions: [] } as unknown as ToClient)
    socket.receive(asked(2, ['a', 'x']) as unknown as ToClient)

    expect(selected()).toEqual([])
  })
})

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

/** 幅をスマートフォンにする。`mount` は `matchMedia` で並べ方を決定する。 */
const asPhone = (): void => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === PHONE_WIDTH_QUERY,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
}

describe('スマートフォンで、選ぶのを待たれている間に表向きのカードを押す（ADR-0084、#453）', () => {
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

  // ADR-0089。候補と発生源のカードは、ここでは盤面の同じ 1 体を使う。
  it('選ばない時に失うものがある選択は、シートに結果を書き、「選ばない」を帯のボタンとして表示する', () => {
    asPhone()
    const send = vi.spyOn(FakeSocket.prototype, 'send')
    const losing = {
      ...target,
      choice: { ...target.choice, source: '相手', mayDecline: true, declineConsequence: '手札を捨てないなら自身を捨札に置く' },
    }
    startWith(seated, { kind: '盤面', perspective: withUnit(), actions: [] }, losing)

    const decline = find('.controls .choice__button--失うものがある')
    expect(decline.textContent).toBe('捨てない（捨札に置かれる）')

    unit().click()

    expect(find('.dialog--カード選択 .dialog__lead')?.textContent).toBe('このカードを捨てますか')
    buttonOf('捨てる（スクエアに残る）').click()
    expect(sentMoves(send)).toEqual([{ kind: '選ぶ', answer: 0 }])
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

describe('「決意」を使用するプレイ（ADR-0087）', () => {
  const center = { row: 1, column: 0 } as const
  const use = { kind: 'カードをプレイする', declaration: { card: '手札の1枚', square: center, determination: true } }
  const decline = { kind: 'カードをプレイする', declaration: { card: '手札の1枚', square: center } }
  const seated = { kind: '席についた', seat: '先攻', room: '合言葉', opponent: { kind: 'CPU' }, own: 'じぶん' }
  const board = () => {
    const card = instance('手札の1枚', '先攻')
    return { kind: '盤面', perspective: withZone(testBoard('先攻'), '先攻', '手札', [{ kind: '見えている', instance: card }]), actions: [use, decline] }
  }
  const preferences = (confirmDetermination: boolean) => ({ kind: '画面の好み', preferences: { skipAnimations: false, confirmDetermination } })
  const sentActions = (send: { readonly mock: { readonly calls: readonly (readonly unknown[])[] } }): unknown[] =>
    send.mock.calls
      .map(([data]) => JSON.parse(String(data)) as { readonly kind: string; readonly action?: unknown })
      .flatMap((each) => (each.kind === '行動する' ? [each.action] : []))
  const pressCenter = (): void => {
    find('.card[data-card-id="手札の1枚"]').click()
    find('.square--置き先').click()
  }

  it('確認しない間は、中央エリアのスクエアを押すと、そのまま使用する手を送る', () => {
    const send = vi.spyOn(FakeSocket.prototype, 'send')
    startWith(preferences(false), seated, board())

    pressCenter()

    expect(sentActions(send)).toEqual([use])
  })

  it('確認する間は、押した後に聞き、選んだ手を送る', () => {
    const send = vi.spyOn(FakeSocket.prototype, 'send')
    startWith(preferences(true), seated, board())

    pressCenter()

    expect(sentActions(send)).toEqual([])
    expect(find('.dialog__lead').textContent).toBe('「決意」を使用しますか？')
    pressByText('.dialog button', '使用しない（捨札に置かれる）')
    expect(sentActions(send)).toEqual([decline])
  })

  it('確認のダイアログで「キャンセル」を押すと、何も送らずに閉じ、選びかけを外す', () => {
    const send = vi.spyOn(FakeSocket.prototype, 'send')
    startWith(preferences(true), seated, board())
    pressCenter()

    pressByText('.dialog button', 'キャンセル')

    expect(root.querySelector('.dialog')).toBeNull()
    expect(root.querySelector('.square--置き先')).toBeNull()
    expect(sentActions(send)).toEqual([])
  })

  it('スマートフォンの幅では、行き先の低い帯から、押した後に下からのシートで聞き、選んだ手を送る', () => {
    asPhone()
    const send = vi.spyOn(FakeSocket.prototype, 'send')
    startWith(preferences(true), seated, board())
    find('.card[data-card-id="手札の1枚"]').click()
    expect(root.querySelector('.peek')).not.toBeNull()
    expect(root.querySelector('.dialog')).toBeNull()

    find('.square--置き先').click()

    expect(root.querySelector('.peek')).toBeNull()
    expect(find('.dialog .dialog__lead').textContent).toBe('「決意」を使用しますか？')
    expect(find('.dialog .dialog__detail').textContent).toContain('テスト・手札の1枚')
    pressByText('.dialog button', '使用する（中央エリアに残る）')
    expect(sentActions(send)).toEqual([use])
  })

  it('確認のダイアログを開いている間に切断すると、何も送らずに閉じる', () => {
    const send = vi.spyOn(FakeSocket.prototype, 'send')
    const socket = startWith(preferences(true), seated, board())
    pressCenter()
    expect(root.querySelector('.dialog')).not.toBeNull()

    socket.dispatchEvent(new Event('close'))

    expect(root.querySelector('.dialog')).toBeNull()
    expect(sentActions(send)).toEqual([])
  })

  const resulted = () => {
    const { perspective } = board()
    return { kind: '盤面', perspective: { ...perspective, result: { kind: '勝利', winner: '後攻' } }, actions: [] }
  }

  it.each([
    ['その手が無くなった盤面', () => ({ ...board(), actions: [] })],
    ['決着した盤面', resulted],
  ])('確認のダイアログを開いている間に%sが届くと、何も送らずに閉じる', (_, arriving) => {
    const send = vi.spyOn(FakeSocket.prototype, 'send')
    const socket = startWith(preferences(true), seated, board())
    pressCenter()
    expect(root.querySelector('.dialog')).not.toBeNull()

    socket.receive(arriving() as unknown as ToClient)

    expect(root.querySelector('.dialog__lead')).toBeNull()
    expect(sentActions(send)).toEqual([])
  })

  /** 対戦画面の「設定」の窓で、「決意」の確認を切り替え、サーバの返事を届けて、窓を閉じる。 */
  const toggleInDuel = (socket: FakeSocket, confirm: boolean): void => {
    find('.duel .leave__settings').click()
    const boxes = root.querySelectorAll<HTMLInputElement>('.dialog--設定 input[type="checkbox"]')
    boxes[1]!.click()
    socket.receive(preferences(confirm) as unknown as ToClient)
    pressByText('.dialog--設定 button', '閉じる')
  }

  it('対戦中に確認を有効にすると、切り替えた後のプレイから聞き、無効に戻した後は聞かない', () => {
    const send = vi.spyOn(FakeSocket.prototype, 'send')
    const socket = startWith(preferences(false), seated, board())

    toggleInDuel(socket, true)
    pressCenter()
    expect(find('.dialog__lead').textContent).toBe('「決意」を使用しますか？')
    pressByText('.dialog button', 'キャンセル')
    expect(sentActions(send)).toEqual([])

    toggleInDuel(socket, false)
    pressCenter()
    expect(root.querySelector('.dialog')).toBeNull()
    expect(sentActions(send)).toEqual([use])
  })

  // 保存の返事を待つ間は、頼んだ値で聞く。断られると、届いている値（確認しない）に戻る。
  it('保存の返事を待つ間に開いた確認は、保存が断られると閉じて行き先が光り、もう一度押すと使用する手を送る', () => {
    const send = vi.spyOn(FakeSocket.prototype, 'send')
    const socket = startWith(preferences(false), seated, board())
    find('.duel .leave__settings').click()
    root.querySelectorAll<HTMLInputElement>('.dialog--設定 input[type="checkbox"]')[1]!.click()
    pressByText('.dialog--設定 button', '閉じる')
    pressCenter()
    expect(find('.dialog__lead').textContent).toBe('「決意」を使用しますか？')

    socket.receive({ kind: '行えなかった', reason: 'テストの断り' } as unknown as ToClient)

    expect(root.querySelector('.dialog')).toBeNull()
    expect(sentActions(send)).toEqual([])
    find('.square--置き先').click()
    expect(sentActions(send)).toEqual([use])
  })

  it('保存が断られて確認が閉じた後は、設定の窓で確認を有効にし直しても自分では開かず、スクエアを押すと開く', () => {
    const send = vi.spyOn(FakeSocket.prototype, 'send')
    const socket = startWith(preferences(false), seated, board())
    const toggle = (): void => {
      find('.duel .leave__settings').click()
      root.querySelectorAll<HTMLInputElement>('.dialog--設定 input[type="checkbox"]')[1]!.click()
    }
    toggle()
    pressByText('.dialog--設定 button', '閉じる')
    pressCenter()
    expect(find('.dialog__lead').textContent).toBe('「決意」を使用しますか？')
    socket.receive({ kind: '行えなかった', reason: 'テストの断り' } as unknown as ToClient)

    toggle()

    expect(root.querySelector('.dialog--設定')).not.toBeNull()
    expect(root.querySelector('.dialog__lead')).toBeNull()

    socket.receive(preferences(true) as unknown as ToClient)
    pressByText('.dialog--設定 button', '閉じる')
    expect(root.querySelector('.dialog__lead')).toBeNull()

    find('.square--置き先').click()
    expect(find('.dialog__lead').textContent).toBe('「決意」を使用しますか？')
    expect(sentActions(send)).toEqual([])
  })
})

describe('ロビーの設定の窓（ADR-0083、ADR-0087）', () => {
  const settingsButton = (): HTMLButtonElement | null => root.querySelector<HTMLButtonElement>('.topbar__settings')
  const settingsWindow = (): HTMLElement | null => root.querySelector<HTMLElement>('.lobby__settings-window')
  const checkbox = (): HTMLInputElement | null => root.querySelector<HTMLInputElement>('.lobby__settings-window input[type="checkbox"]')
  const savedPreferences = (send: { readonly mock: { readonly calls: readonly (readonly unknown[])[] } }): unknown[] =>
    send.mock.calls.map(([data]) => JSON.parse(String(data)) as { readonly kind: string }).filter((each) => each.kind === '画面の好みを保存する')
  const skipping = (skip: boolean) => ({ kind: '画面の好み', preferences: { skipAnimations: skip } })
  /** 画面の好みが届いたロビーで、設定の窓を開く。 */
  const openWindow = (skip = false): FakeSocket => {
    const socket = startWith(skipping(skip), ...lobbyMessages)
    settingsButton()!.click()
    return socket
  }

  // ADR-0087。画面の好みが届かない接続では、「決意」の確認だけを画面が覚える。
  it('画面の好みが届かない時は、窓に「決意」の確認だけを表示し、切り替えても保存を頼まず、閉じても覚えている', () => {
    const socket = startWith(...lobbyMessages)
    const send = vi.spyOn(socket, 'send')
    settingsButton()!.click()

    checkbox()!.click()
    ;[...settingsWindow()!.querySelectorAll('button')].find((each) => each.textContent === '閉じる')!.click()
    settingsButton()!.click()

    expect(settingsWindow()!.querySelectorAll('input[type="checkbox"]')).toHaveLength(1)
    expect(checkbox()!.closest('label')!.textContent).toContain('「決意」の使用を確認する')
    expect(checkbox()!.checked).toBe(true)
    expect(root.querySelector('.settings__saved')).toBeNull()
    expect(savedPreferences(send)).toEqual([])
  })

  it('届いたら、上の帯の自分の表示名の左に「設定」のボタンを表示し、CPU戦の欄にチェックを表示しない', () => {
    startWith(skipping(true), ...lobbyMessages)

    expect(settingsButton()!.textContent).toBe('⚙ 設定')
    expect(settingsButton()!.nextElementSibling?.className).toBe('lobby__me')
    expect(root.querySelector('.lobby__mode--cpu input[type="checkbox"]')).toBeNull()
    expect(settingsWindow()).toBeNull()
  })

  it('ボタンを押すと窓が開き、届いた値のチェックと説明、注記、「閉じる」を表示して、チェックに手を置く', async () => {
    openWindow(true)

    expect(checkbox()?.checked).toBe(true)
    expect(checkbox()!.closest('label')!.textContent).toContain('演出を表示しない')
    expect(root.querySelector(`#${checkbox()!.getAttribute('aria-describedby')}`)?.textContent).toBe('CPU戦で、フェイズの切り替わりなどの演出を表示せずに進めます')
    expect(find('.settings__saved').textContent).toBe('切り替えると、すぐ保存されます。別の端末でログインしても同じ設定になります')
    expect(settingsWindow()!.getAttribute('role')).toBe('dialog')
    expect(settingsWindow()!.textContent).toContain('閉じる')
    await vi.waitFor(() => expect(document.activeElement).toBe(checkbox()))
  })

  it('開いている間は、窓の外を操作できない', () => {
    openWindow()

    expect(find('.topbar').hasAttribute('inert')).toBe(true)
    expect(find('.lobby__columns').hasAttribute('inert')).toBe(true)
  })

  it.each([
    ['×', () => find('.lobby__settings-window [aria-label="閉じる"]').click()],
    ['「閉じる」', () => pressByText('.lobby__settings-window button', '閉じる')],
    ['窓の外', () => find('.lobby__settings-layer').click()],
    ['Escape', () => find('.lobby__settings-window').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))],
    ['画面全体で受けた Escape', () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))],
  ])('%s で閉じ、手を「設定」のボタンへ戻す', async (_, close) => {
    openWindow()
    await vi.waitFor(() => expect(document.activeElement).toBe(checkbox()))

    close()

    expect(settingsWindow()).toBeNull()
    expect(find('.lobby__columns').hasAttribute('inert')).toBe(false)
    await vi.waitFor(() => expect(document.activeElement).toBe(settingsButton()))
  })

  it('切り替えるとすぐ保存を頼み、返事が届くまでは押せない状態にし、返事の値で表示する', () => {
    const socket = openWindow()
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

  // ADR-0087。丸ごと保存すると、開いたままの古いタブの保存でほかの項目が元に戻るので、切り替えた項目だけ送る。
  it('「決意」の確認を切り替えると、その項目だけの保存を頼み、返事を待つ間は両方を押せない状態にする', () => {
    const socket = startWith({ kind: '画面の好み', preferences: { skipAnimations: false, confirmDetermination: false } }, ...lobbyMessages)
    settingsButton()!.click()
    const send = vi.spyOn(socket, 'send')
    const boxes = (): HTMLInputElement[] => [...settingsWindow()!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]

    boxes()[1]!.click()

    expect(savedPreferences(send)).toEqual([{ kind: '画面の好みを保存する', preferences: { confirmDetermination: true } }])
    expect(boxes().map((each) => each.checked)).toEqual([false, true])
    expect(boxes().map((each) => each.getAttribute('aria-disabled'))).toEqual(['true', 'true'])
  })

  it('断られたら、チェックを元の値に戻す', () => {
    const socket = openWindow()

    checkbox()!.click()
    expect(checkbox()!.checked).toBe(true)

    socket.receive({ kind: '行えなかった', reason: 'ログインしていないと設定を保存できません' })

    expect(checkbox()!.checked).toBe(false)
    expect(checkbox()!.hasAttribute('aria-disabled')).toBe(false)
  })

  it.each([
    ['演出を表示しない', 0],
    ['「決意」の使用を確認する', 1],
  ])('2 つの項目があって「%s」の保存が断られると、切り替えた項目だけが元の値に戻る', (_, at) => {
    const socket = startWith({ kind: '画面の好み', preferences: { skipAnimations: true, confirmDetermination: false } }, ...lobbyMessages)
    settingsButton()!.click()
    const boxes = (): HTMLInputElement[] => [...settingsWindow()!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    boxes()[at]!.click()
    expect(boxes()[at]!.checked).toBe(at === 0 ? false : true)

    socket.receive({ kind: '行えなかった', reason: 'テストの断り' })

    expect(boxes().map((each) => each.checked)).toEqual([true, false])
    expect(boxes().map((each) => each.hasAttribute('aria-disabled'))).toEqual([false, false])
  })

  it('繋がりが切れたら窓を閉じ、繋ぎ直しても開いたままにしない', async () => {
    vi.useFakeTimers()
    const socket = openWindow()

    socket.dispatchEvent(new Event('close'))
    expect(settingsWindow()).toBeNull()

    await vi.advanceTimersByTimeAsync(delayBeforeAttempt(1))
    const reconnected = FakeSocket.latest!
    reconnected.opened()
    for (const message of [skipping(false), ...lobbyMessages]) reconnected.receive(message as ToClient)

    expect(settingsButton()).not.toBeNull()
    expect(settingsWindow()).toBeNull()
  })
})

// @vitest-environment happy-dom
import type { DuelEvent, LegalAction, Orientation, Player, Progress, ToClient, WireChoice, WirePerspective } from '@revolution/engine'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { arrivalOf, cardFlipped, cardRevealed, decided, facedown, judgmentEnded, judgmentStarted, smashed, withEvents } from './act-test-support.js'
import { delayBeforeAttempt } from './connection.js'
import { mount } from './index.js'
import { emptyBoard, instance, logged, withZone } from './test-support.js'
import { logLines } from './view-model.js'

/*
 * 対戦画面の演出の時間の仕組み（ADR-0080）を、`mount` に盤面のメッセージを流して確認する。時計
 * （`performance.now`）はテストが進め、タイマーは偽物にして、進めた時だけ走らせる。
 */

class FakeSocket extends EventTarget {
  static latest: FakeSocket | undefined
  static readonly OPEN = 1
  readyState = 1
  readonly sent: unknown[] = []

  constructor() {
    super()
    FakeSocket.latest = this
  }

  send(data: string): void {
    this.sent.push(JSON.parse(data))
  }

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
let now = 0

beforeEach(() => {
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  sessionStorage.clear()
  root = document.createElement('main')
  document.body.append(root)
})

afterEach(() => {
  close?.()
  close = undefined
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

/** 時計を進め、その間に来るタイマー（描き直し）を走らせる。 */
function advance(ms: number): void {
  now += ms
  vi.advanceTimersByTime(ms)
}

const at = (turn: number, active: Player, phase: Progress['phase']): Progress => ({ turn, active, phase })
const moved = (from: Progress | undefined, to: Progress): DuelEvent => ({ kind: '進行が変わった', from, to })

const OPENING: readonly DuelEvent[] = [moved(undefined, at(1, '先攻', 'リリースフェイズ')), moved(at(1, '先攻', 'リリースフェイズ'), at(1, '先攻', 'メインフェイズ'))]
const TO_SMASH = moved(at(1, '先攻', 'メインフェイズ'), at(1, '先攻', 'スマッシュフェイズ'))
const TO_RECOVERY = moved(at(1, '先攻', 'スマッシュフェイズ'), at(1, '先攻', 'リカバリーフェイズ'))
const DAMAGED: DuelEvent = { kind: 'ダメージを受けた', player: '後攻', amount: 1000 }

function boardOf(events: readonly DuelEvent[], discarded = 0): WirePerspective {
  const cards = Array.from({ length: discarded }, (_, index) => ({ kind: '見えている', instance: instance(`捨てた${index}`, '先攻') }) as const)
  return withZone({ ...emptyBoard('先攻'), log: logged(events) }, '先攻', '捨札', cards)
}

const PASS: LegalAction = { kind: '優先権を放棄する' }
const PLAN: LegalAction = { kind: 'プランする' }

function boardMessage(
  perspective: WirePerspective,
  values: { phaseBreaks?: readonly WirePerspective[]; animateFrom?: number; actions?: readonly LegalAction[] },
): ToClient {
  return {
    kind: '盤面',
    perspective,
    actions: values.actions ?? [PASS, PLAN],
    passOutcome: undefined,
    ...(values.phaseBreaks === undefined ? {} : { phaseBreaks: values.phaseBreaks }),
    ...(values.animateFrom === undefined ? {} : { animateFrom: values.animateFrom }),
  } as ToClient
}

/**
 * 席について、演出なしで `OPENING` の盤面（`opening` で差し替えられる）まで表示した所から始める（入り直した時と同じ）。
 * `actions` を空にすると、相手の番の盤面になる。
 */
function seated(values: { opening?: WirePerspective; actions?: readonly LegalAction[] } = {}): FakeSocket {
  close = mount(root, { url: 'ws://localhost:1', signInUrl: 'http://localhost:1/sign-in', participant: 'じぶん' })
  const socket = FakeSocket.latest!
  socket.opened()
  socket.receive({ kind: '席についた', seat: '先攻', room: 'あいことば', opponent: { kind: 'CPU' }, own: 'わたし' })
  const opening = values.opening ?? boardOf(OPENING)
  socket.receive(boardMessage(opening, { animateFrom: opening.log.length, ...(values.actions === undefined ? {} : { actions: values.actions }) }))
  return socket
}

/** スマートフォンの幅で描く。`mount` より前に呼ぶ。 */
function asPhone(): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(max-width: 768px)',
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }))
}

/** 自分の手札に 1 枚（`手の札`）を追加した盤面。 */
const withHand = (board: WirePerspective): WirePerspective =>
  withZone(board, '先攻', '手札', [{ kind: '見えている', instance: instance('手の札', '先攻') }])
/** 自分のエネルギーゾーンに 1 枚（`エネルギーの1枚`）を追加した盤面。 */
const withEnergy = (board: WirePerspective): WirePerspective =>
  withZone(board, '先攻', 'エネルギーゾーン', [{ kind: '見えている', instance: instance('エネルギーの1枚', '先攻') }])

/** 区切りの盤面 2 つ（スマッシュ・リカバリー）と最後の盤面が 1 通で届く。捨札は 1 枚 → 2 枚 → 2 枚。 */
const SMASH = boardOf([...OPENING, TO_SMASH], 1)
const RECOVERY = boardOf([...OPENING, TO_SMASH, TO_RECOVERY], 2)
const LATEST = boardOf([...OPENING, TO_SMASH, TO_RECOVERY, DAMAGED], 2)
const TWO_BREAKS = boardMessage(LATEST, { phaseBreaks: [SMASH, RECOVERY], animateFrom: OPENING.length })

/** 効果の途中の選択（捨札の 1 枚を対象に選ぶ）。 */
const TARGET_CHOICE: WireChoice = {
  player: '先攻',
  purpose: '効果の対象',
  mayDecline: true,
  answered: 0,
  mayGoBack: false,
  mayCancel: false,
  candidates: [{ kind: '見えている', card: '捨てた0' }],
}

const banners = (): readonly string[] => [...root.querySelectorAll('.transition-banner:not(.transition-banner--表示前)')].map((each) => each.textContent ?? '')
const waiting = (): boolean => root.querySelector('.actions__none')?.textContent === '演出が終わるまで待ってください'
const logTitle = (): string | null | undefined => root.querySelector('.log__title')?.textContent

describe('盤面を見出しに合わせて切り替える', () => {
  it('区切りの盤面ごとに、見出しと操作ログが切り替わり、最後の見出しの後に最新の盤面になる', () => {
    const socket = seated()
    socket.receive(TWO_BREAKS)

    expect(banners()).toEqual(['スマッシュフェイズ'])
    expect(logTitle()).toBe(`操作ログ（${logLines(SMASH).length}）`)

    advance(1000)
    expect(banners()).toEqual(['リカバリーフェイズ'])
    expect(logTitle()).toBe(`操作ログ（${logLines(RECOVERY).length}）`)

    advance(1000)
    expect(banners()).toEqual([])
    expect(logTitle()).toBe(`操作ログ（${logLines(LATEST).length}）`)
  })

  it('見出しの途中で無関係な描き直し（選んでほしい・束を開く・カードの詳細・続く盤面）が起きても、見出しの要素は作成し直されない', () => {
    const socket = seated()
    socket.receive(TWO_BREAKS)
    const banner = root.querySelector('.transition-banner')
    expect(banner).not.toBeNull()

    advance(100)
    socket.receive({ kind: '選んでほしい', choice: TARGET_CHOICE })
    expect(root.querySelector('.transition-banner')).toBe(banner)

    root.querySelector<HTMLElement>('.pile--開ける')!.click()
    expect(root.querySelector('.transition-banner')).toBe(banner)

    root.querySelector('[data-card-id="捨てた0"]')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    expect(root.querySelector('.card--詳細中')).not.toBeNull()
    expect(root.querySelector('.transition-banner')).toBe(banner)

    // 続く盤面は、今の場面の後ろに並ぶ。今の見出しはそのまま流れる。
    const later = boardOf([...OPENING, TO_SMASH, TO_RECOVERY, DAMAGED, DAMAGED], 2)
    socket.receive(boardMessage(later, { phaseBreaks: [], animateFrom: LATEST.log.length }))
    expect(root.querySelector('.transition-banner')).toBe(banner)
    expect(banners()).toEqual(['スマッシュフェイズ'])
  })

  it('タブが裏に回っていた間の時間を進めて表に戻ると、その時刻の場面を表示する', () => {
    const socket = seated()
    socket.receive(TWO_BREAKS)

    // タイマーは走らせず（裏に回っている間は間引かれる）、時計だけを進める。
    now += 1500
    document.dispatchEvent(new Event('visibilitychange'))

    expect(banners()).toEqual(['リカバリーフェイズ'])
    expect(logTitle()).toBe(`操作ログ（${logLines(RECOVERY).length}）`)
  })
})

describe('演出の間の操作', () => {
  it('演出の間は行える手を表示せず、待つ文を表示する。追いついたら行える手を表示する', () => {
    const socket = seated()
    expect(waiting()).toBe(false)
    const handsBefore = root.querySelector('.controls__actions')!.textContent

    socket.receive(TWO_BREAKS)
    expect(waiting()).toBe(true)

    advance(2000)
    expect(waiting()).toBe(false)
    expect(root.querySelector('.controls__actions')!.textContent).toBe(handsBefore)
  })

  it('選択の問いは、演出の間は表示せず、追いついたら表示する', () => {
    const socket = seated()
    socket.receive(TWO_BREAKS)
    socket.receive({ kind: '選んでほしい', choice: TARGET_CHOICE })
    expect(root.querySelector('.picker, .choice')).toBeNull()
    expect(waiting()).toBe(true)

    advance(2000)
    expect(root.querySelector('.picker, .choice')).not.toBeNull()
  })

  it('自動で送る放棄は、演出を待たず、盤面が届いた時に送る', () => {
    const socket = seated()
    socket.sent.length = 0

    socket.receive(boardMessage(LATEST, { phaseBreaks: [SMASH, RECOVERY], animateFrom: OPENING.length, actions: [PASS] }))

    expect(banners()).toEqual(['スマッシュフェイズ'])
    expect(socket.sent).toContainEqual({ kind: '行動する', action: PASS })
  })

  it('演出の間に開いた束は、表示している盤面の中身で、盤面が切り替わると切り替えた後の中身になる', () => {
    const socket = seated()
    socket.receive(TWO_BREAKS)

    root.querySelector<HTMLElement>('.pile--開ける')!.click()
    expect(root.querySelector('.picker__title')?.textContent).toBe('捨札（1）')

    advance(1000)
    expect(root.querySelector('.picker__title')?.textContent).toBe('捨札（2）')
  })

  it('後の盤面で束が空になっても、表示している盤面に札がある間は一覧を開いたままにし、空の盤面を表示したら閉じる', () => {
    const socket = seated()
    const emptied = boardOf([...OPENING, TO_SMASH, TO_RECOVERY, DAMAGED], 0)
    socket.receive(boardMessage(emptied, { phaseBreaks: [SMASH, RECOVERY], animateFrom: OPENING.length }))

    root.querySelector<HTMLElement>('.pile--開ける')!.click()
    expect(root.querySelector('.picker__title')?.textContent).toBe('捨札（1）')

    advance(1000)
    expect(root.querySelector('.picker__title')?.textContent).toBe('捨札（2）')

    advance(1000)
    expect(root.querySelector('.picker__title')).toBeNull()
  })

  it('最新の盤面を表示して最後の場面が流れている間に効果の途中の選択が届いたら、選んだ行をログに表示しない', () => {
    const socket = seated()
    const resolved = { kind: '能力を解決した', controller: '先攻', source: undefined, via: '起動' } as DuelEvent
    const declined = {
      kind: '命令を実行した',
      controller: '先攻',
      instruction: { kind: '選ぶ', card: undefined, square: undefined, declined: true },
    } as DuelEvent
    const chosen = boardOf([...OPENING, TO_SMASH, resolved, declined], 1)
    socket.receive(boardMessage(chosen, { phaseBreaks: [SMASH], animateFrom: OPENING.length, actions: [] }))
    const log = (): string => root.querySelector('.log')?.textContent ?? ''

    // スマッシュフェイズの見出しの後、最新の盤面に切り替えて、カットインを流している。
    advance(1000)
    expect(waiting()).toBe(true)
    expect(log()).toContain('選択しなかった')

    socket.receive({ kind: '選んでほしい', choice: TARGET_CHOICE })
    expect(waiting()).toBe(true)
    expect(log()).not.toContain('選択しなかった')
  })
})

describe('スマートフォンの演出の間の一覧とシート', () => {
  const PAY_CHOICE: WireChoice = {
    player: '先攻',
    purpose: 'プレイのコスト',
    mayDecline: false,
    answered: 0,
    mayGoBack: true,
    mayCancel: true,
    candidates: [{ kind: '見えている', card: 'エネルギーの1枚' }],
  }
  const energyButton = (): HTMLButtonElement =>
    [...root.querySelectorAll<HTMLButtonElement>('.strip--自分 .zone__summary')].find((each) => each.textContent?.startsWith('エネルギー'))!

  it('演出の間に払う選択が届いても、束を押しても、払う一覧は開かず、追いついた時に開く', () => {
    asPhone()
    const socket = seated({ opening: withEnergy(boardOf(OPENING)) })
    socket.receive(
      boardMessage(withEnergy(LATEST), { phaseBreaks: [withEnergy(SMASH), withEnergy(RECOVERY)], animateFrom: OPENING.length, actions: [] }),
    )
    socket.receive({ kind: '選んでほしい', choice: PAY_CHOICE })
    expect(root.querySelector('.picker__zones')).toBeNull()

    // 押すと、表示している盤面の束として開く。
    energyButton().click()
    expect(root.querySelector('.picker')).not.toBeNull()
    expect(root.querySelector('.picker__zones')).toBeNull()

    advance(2000)
    expect(root.querySelector('.picker__zones')).not.toBeNull()
  })

  it('詳細を開いたカードが後の盤面で見えなくなっても、表示している盤面にある間は詳細を開いたままにする', () => {
    asPhone()
    const socket = seated({ opening: withHand(boardOf(OPENING)), actions: [PASS] })
    root.querySelector<HTMLElement>('[data-card-id="手の札"]')!.click()
    const detailOpen = (): boolean => root.querySelector('.dialog')?.textContent?.includes('カードの詳細') === true
    expect(detailOpen()).toBe(true)

    socket.receive(boardMessage(LATEST, { phaseBreaks: [withHand(SMASH), withHand(RECOVERY)], animateFrom: OPENING.length, actions: [] }))
    expect(detailOpen()).toBe(true)

    advance(1000)
    expect(detailOpen()).toBe(true)

    advance(1000)
    expect(detailOpen()).toBe(false)
  })

  it('相手の番に開いた行える手のシートは、演出の間だけ隠し、追いついたら開き直す', () => {
    asPhone()
    const socket = seated({ actions: [] })
    const sheetOpen = (): boolean => root.querySelector('.controls.phone-sheet--open') !== null
    root.querySelector<HTMLElement>('.phone-actions-open')!.click()
    expect(sheetOpen()).toBe(true)

    socket.receive(boardMessage(LATEST, { phaseBreaks: [SMASH, RECOVERY], animateFrom: OPENING.length, actions: [] }))
    expect(sheetOpen()).toBe(false)

    advance(2000)
    expect(sheetOpen()).toBe(true)
  })
})

describe('演出を見せない盤面', () => {
  it('入り直した盤面（演出の起点がログの件数と同じ）は、演出なしで最新の盤面を表示する', () => {
    seated()

    expect(banners()).toEqual([])
    expect(waiting()).toBe(false)
  })

  it('演出の起点が無い盤面（古いサーバ）は、演出なしで最新の盤面を表示する', () => {
    const socket = seated()
    socket.receive(boardMessage(LATEST, { phaseBreaks: [SMASH, RECOVERY] }))

    expect(banners()).toEqual([])
    expect(waiting()).toBe(false)
    expect(logTitle()).toBe(`操作ログ（${logLines(LATEST).length}）`)
  })

  it('デュエル開始（演出の起点が 0）では、「デュエル開始」とターンの境目の見出しを表示する', () => {
    close = mount(root, { url: 'ws://localhost:1', signInUrl: 'http://localhost:1/sign-in', participant: 'じぶん' })
    const socket = FakeSocket.latest!
    socket.opened()
    socket.receive({ kind: '席についた', seat: '先攻', room: 'あいことば', opponent: { kind: 'CPU' }, own: 'わたし' })
    socket.receive(boardMessage(boardOf(OPENING.slice(0, 1)), { phaseBreaks: [], animateFrom: 0 }))

    expect(banners()).toEqual(['デュエル開始'])
    advance(2000)
    expect(banners()).toEqual(['第1ターン：自分のターン', 'リリースフェイズ'])
  })

  it('巻き戻しでログが短くなったら、演出を打ち切り、最新の盤面を表示する', () => {
    const socket = seated()
    socket.receive(TWO_BREAKS)
    expect(banners()).toEqual(['スマッシュフェイズ'])

    const rewound = boardOf(OPENING)
    socket.receive(boardMessage(rewound, { phaseBreaks: [], animateFrom: rewound.log.length }))

    expect(banners()).toEqual([])
    expect(waiting()).toBe(false)
    expect(logTitle()).toBe(`操作ログ（${logLines(rewound).length}）`)
  })
})

describe('その場で飛ばす（CPU とのデュエルだけ。ADR-0083）', () => {
  const skipButton = (): HTMLButtonElement | null => root.querySelector<HTMLButtonElement>('.skip-animation')
  /** 操作パネルの行える手のボタンの文字。 */
  const actionButtons = (): readonly string[] =>
    [...root.querySelectorAll('.controls__actions button')]
      .map((each) => each.textContent ?? '')
      .filter((text) => !['クリック', 'ボタン', 'やめてロビーに戻る', '⚙ 設定'].includes(text))
  const pressKey = (init: KeyboardEventInit): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
    window.dispatchEvent(event)
    return event
  }

  /** 人とのデュエルで席について、演出なしで `OPENING` の盤面まで表示した所から始める。 */
  function seatedAgainstHuman(): FakeSocket {
    close = mount(root, { url: 'ws://localhost:1', signInUrl: 'http://localhost:1/sign-in', participant: 'じぶん' })
    const socket = FakeSocket.latest!
    socket.opened()
    socket.receive({ kind: '席についた', seat: '先攻', room: 'あいことば', opponent: { kind: '人間', name: 'あいて' }, own: 'わたし' })
    const opening = boardOf(OPENING)
    socket.receive(boardMessage(opening, { animateFrom: opening.log.length }))
    return socket
  }

  it('CPU とのデュエルでは、演出の間だけ飛ばすボタンを表示し、演出が終わると消す', () => {
    const socket = seated()
    expect(skipButton()).toBeNull()

    socket.receive(TWO_BREAKS)
    expect(skipButton()).not.toBeNull()
    expect(skipButton()!.getAttribute('aria-keyshortcuts')).toBe('S')

    advance(2000)
    expect(skipButton()).toBeNull()
  })

  it('人とのデュエルでは、演出の間も飛ばすボタンを表示せず、S を押しても演出は流れ続ける', () => {
    const socket = seatedAgainstHuman()
    socket.receive(TWO_BREAKS)
    expect(skipButton()).toBeNull()

    const event = pressKey({ key: 's' })

    expect(event.defaultPrevented).toBe(false)
    expect(banners()).toEqual(['スマッシュフェイズ'])
    expect(waiting()).toBe(true)
  })

  it('ボタンを押すと、見出しを全部消して最新の盤面を表示し、行える手のボタンを表示する', () => {
    const socket = seated()
    socket.receive(TWO_BREAKS)
    expect(actionButtons()).toEqual([])

    skipButton()!.click()

    expect(banners()).toEqual([])
    expect(waiting()).toBe(false)
    expect(logTitle()).toBe(`操作ログ（${logLines(LATEST).length}）`)
    expect(skipButton()).toBeNull()
    expect(actionButtons()).toEqual(['優先権を放棄する'])
  })

  it.each(['s', 'S'])('%s のキーを押すと、手がどこにあっても演出を飛ばす', (key) => {
    const socket = seated()
    socket.receive(TWO_BREAKS)

    const event = pressKey({ key })

    expect(event.defaultPrevented).toBe(true)
    expect(banners()).toEqual([])
    expect(waiting()).toBe(false)
    expect(logTitle()).toBe(`操作ログ（${logLines(LATEST).length}）`)
  })

  it.each([{ ctrlKey: true }, { altKey: true }, { metaKey: true }])('Ctrl・Alt・⌘ と一緒に押した S では飛ばさない（%o）', (modifier) => {
    const socket = seated()
    socket.receive(TWO_BREAKS)

    const event = pressKey({ key: 's', ...modifier })

    expect(event.defaultPrevented).toBe(false)
    expect(banners()).toEqual(['スマッシュフェイズ'])
  })

  it('演出の間でない時に S を押しても、何も起きず、キーも奪わない', () => {
    seated()
    const before = root.querySelector('.controls__actions')!.textContent

    const event = pressKey({ key: 's' })

    expect(event.defaultPrevented).toBe(false)
    expect(root.querySelector('.controls__actions')!.textContent).toBe(before)
  })

  it('決着した盤面まで飛ばすと、決着の帯を表示する', () => {
    const socket = seated()
    const decided: WirePerspective = { ...LATEST, result: { kind: '勝利', winner: '先攻' } }
    socket.receive(boardMessage(decided, { phaseBreaks: [SMASH, RECOVERY], animateFrom: OPENING.length, actions: [] }))
    expect(root.querySelector('.result')).toBeNull()

    pressKey({ key: 's' })

    expect(banners()).toEqual([])
    expect(root.querySelector('.result--勝利')).not.toBeNull()
  })

  it('決着した盤面まで飛ばすと、敗北の条件も一緒に表示する', () => {
    const socket = seated()
    const decided: WirePerspective = { ...LATEST, result: { kind: '勝利', winner: '後攻', defeats: [{ player: '先攻', conditions: ['スマッシュ'] }] } }
    socket.receive(boardMessage(decided, { phaseBreaks: [SMASH, RECOVERY], animateFrom: OPENING.length, actions: [] }))
    expect(root.querySelector('.result__reasons')).toBeNull()

    pressKey({ key: 's' })

    expect(root.querySelector('.result--敗北 .result__reasons')?.textContent).toBe('自分のスマッシュが 7 枚以上になった')
  })

  it('飛ばした後に次の盤面が届いたら、その盤面の演出はいつもどおり流れる', () => {
    const socket = seated()
    socket.receive(TWO_BREAKS)
    pressKey({ key: 's' })

    const next = boardOf([...OPENING, TO_SMASH, TO_RECOVERY, DAMAGED, moved(at(1, '先攻', 'リカバリーフェイズ'), at(2, '後攻', 'リリースフェイズ'))], 2)
    socket.receive(boardMessage(next, { phaseBreaks: [], animateFrom: LATEST.log.length }))

    expect(banners()).toEqual(['第2ターン：相手のターン'])
    expect(skipButton()).not.toBeNull()
    advance(1500)
    expect(banners()).toEqual([])
    expect(waiting()).toBe(false)
  })

  it('演出の間に選択が届いていたら、飛ばした時に選択の問いを表示する', () => {
    const socket = seated()
    socket.receive(TWO_BREAKS)
    socket.receive({ kind: '選んでほしい', choice: TARGET_CHOICE })
    expect(root.querySelector('.picker, .choice')).toBeNull()

    pressKey({ key: 's' })

    expect(root.querySelector('.picker, .choice')).not.toBeNull()
  })

  it('ボタンは左の列の先頭（盤面の次、相手のプレイヤーの枠の前）に置き、PC ではキーの札を添える', () => {
    const socket = seated()
    socket.receive(TWO_BREAKS)

    const left = root.querySelector('.duel__left')!
    expect(left.firstElementChild).toBe(skipButton())
    expect(skipButton()!.nextElementSibling?.matches('.player--相手')).toBe(true)
    // DOM の順は、盤面 → 左の列（ADR-0033）。Tab では盤面の区画の次に止まる。
    expect(root.querySelector('.duel__center')!.compareDocumentPosition(skipButton()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(skipButton()!.querySelector('kbd')?.textContent).toBe('S')
  })

  it('スマートフォンでは、キーの札を添えない', () => {
    asPhone()
    const socket = seated()
    socket.receive(TWO_BREAKS)

    expect(skipButton()).not.toBeNull()
    expect(skipButton()!.querySelector('kbd')).toBeNull()
  })

  /** 飛ばすボタンに手を置き、キーボードで押す（Enter の `keydown` の後に `click` が来る）。 */
  const pressSkipByKeyboard = (): void => {
    skipButton()!.focus()
    skipButton()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    skipButton()!.click()
  }
  /** 自分の手札の `手の札` をプレイできる手。 */
  const PLAY: LegalAction = { kind: 'カードをプレイする', declaration: { card: '手の札' } } as LegalAction
  /** 手札に 1 枚ある盤面で、演出のある盤面を届ける。 */
  const receiveWithHand = (socket: FakeSocket, actions: readonly LegalAction[]): void => {
    socket.receive(boardMessage(withHand(LATEST), { phaseBreaks: [withHand(SMASH), withHand(RECOVERY)], animateFrom: OPENING.length, actions }))
  }

  it('クリックのモードで、ボタンをキーボードで押すと、押せるものの先頭（手札のカード）へ手を置き直す', () => {
    const socket = seated({ opening: withHand(boardOf(OPENING)) })
    receiveWithHand(socket, [PASS, PLAY])

    pressSkipByKeyboard()

    expect(skipButton()).toBeNull()
    expect(document.activeElement).toBe(root.querySelector('.hand--自分 [data-card-id="手の札"]'))
  })

  it('クリックのモードで、押せる区画が無ければ、盤面の入れ物に手を置く', () => {
    const socket = seated({ opening: withHand(boardOf(OPENING)) })
    receiveWithHand(socket, [PASS])

    pressSkipByKeyboard()

    expect(skipButton()).toBeNull()
    expect(document.activeElement).toBe(root.querySelector('.duel__center'))
  })

  it('ボタンのモードで、ボタンに手がある時に S を押すと、行える手のボタンの先頭へ手を置き直す', () => {
    const socket = seated({ opening: withHand(boardOf(OPENING)) })
    root.querySelector<HTMLButtonElement>('.mode button:not([aria-pressed="true"])')!.click()
    receiveWithHand(socket, [PASS, PLAY])
    skipButton()!.focus()

    skipButton()!.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true, cancelable: true }))

    expect(skipButton()).toBeNull()
    expect(actionButtons().length).toBeGreaterThan(0)
    expect(document.activeElement?.textContent).toBe(actionButtons()[0])
    expect(document.activeElement?.closest('.controls__actions')).not.toBeNull()
  })

  it.each(['クリック', 'ボタン'] as const)('%sのモードで、飛ばした先が決着なら、決着の帯の「ロビーに戻る」へ手を置く', (mode) => {
    const socket = seated()
    if (mode === 'ボタン') root.querySelector<HTMLButtonElement>('.mode button:not([aria-pressed="true"])')!.click()
    const decided: WirePerspective = { ...LATEST, result: { kind: '勝利', winner: '先攻' } }
    socket.receive(boardMessage(decided, { phaseBreaks: [SMASH, RECOVERY], animateFrom: OPENING.length, actions: [] }))

    pressSkipByKeyboard()

    expect(skipButton()).toBeNull()
    expect(document.activeElement).toBe(root.querySelector('.result__leave button'))
  })

  it('マウスで押した時は、手を置き直さない', () => {
    const socket = seated({ opening: withHand(boardOf(OPENING)) })
    receiveWithHand(socket, [PASS, PLAY])
    skipButton()!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))

    skipButton()!.click()

    expect(skipButton()).toBeNull()
    expect(document.activeElement).not.toBe(root.querySelector('.hand--自分 [data-card-id="手の札"]'))
  })

  it('スマートフォンで、飛ばして「行える手」のシートが開き直したら、シートの中へ手を置く', () => {
    asPhone()
    const socket = seated({ actions: [] })
    root.querySelector<HTMLElement>('.phone-actions-open')!.click()
    socket.receive(boardMessage(LATEST, { phaseBreaks: [SMASH, RECOVERY], animateFrom: OPENING.length, actions: [] }))
    expect(root.querySelector('.controls.phone-sheet--open')).toBeNull()

    pressSkipByKeyboard()

    const sheet = root.querySelector('.controls.phone-sheet--open')
    expect(sheet).not.toBeNull()
    expect(sheet!.contains(document.activeElement)).toBe(true)
  })

  it('一覧（開いた束）に手がある時に S を押しても、飛ばす', () => {
    const socket = seated()
    socket.receive(TWO_BREAKS)
    root.querySelector<HTMLElement>('.pile--開ける')!.click()
    const inList = root.querySelector<HTMLElement>('.picker button')!
    inList.focus()
    expect(document.activeElement).toBe(inList)

    const event = new KeyboardEvent('keydown', { key: 's', bubbles: true, cancelable: true })
    inList.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(banners()).toEqual([])
    expect(waiting()).toBe(false)
  })

  it('カードの詳細に手がある時に S を押しても、飛ばす', () => {
    const socket = seated()
    socket.receive(TWO_BREAKS)
    const detail = root.querySelector<HTMLElement>('.detail')!
    detail.focus()
    expect(document.activeElement).toBe(detail)

    const event = new KeyboardEvent('keydown', { key: 's', bubbles: true, cancelable: true })
    detail.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(banners()).toEqual([])
    expect(waiting()).toBe(false)
  })

  it('S を押し続けた時のキーの繰り返しでは、飛ばした後に届いた次の盤面の演出を飛ばさず、キーも奪わない', () => {
    const socket = seated()
    socket.receive(TWO_BREAKS)
    pressKey({ key: 's' })
    const next = boardOf([...OPENING, TO_SMASH, TO_RECOVERY, DAMAGED, moved(at(1, '先攻', 'リカバリーフェイズ'), at(2, '後攻', 'リリースフェイズ'))], 2)
    socket.receive(boardMessage(next, { phaseBreaks: [], animateFrom: LATEST.log.length }))

    const event = pressKey({ key: 's', repeat: true })

    expect(event.defaultPrevented).toBe(false)
    expect(banners()).toEqual(['第2ターン：相手のターン'])
    expect(skipButton()).not.toBeNull()
  })
})

describe('演出を表示しない設定（ADR-0083）', () => {
  it('有効な時、CPU とのデュエルでは、盤面が届いてすぐ最新の盤面を表示し、見出しも飛ばすボタンも表示しない', () => {
    const socket = seated()
    socket.receive({ kind: '画面の好み', preferences: { skipAnimations: true } })

    socket.receive(TWO_BREAKS)

    expect(banners()).toEqual([])
    expect(waiting()).toBe(false)
    expect(root.querySelector('.skip-animation')).toBeNull()
    expect(logTitle()).toBe(`操作ログ（${logLines(LATEST).length}）`)
  })

  it('有効な時も、決着の帯と敗北の条件は表示する', () => {
    const socket = seated()
    socket.receive({ kind: '画面の好み', preferences: { skipAnimations: true } })
    const decided: WirePerspective = { ...LATEST, result: { kind: '勝利', winner: '先攻', defeats: [{ player: '後攻', conditions: ['山札'] }] } }

    socket.receive(boardMessage(decided, { phaseBreaks: [SMASH, RECOVERY], animateFrom: OPENING.length, actions: [] }))

    expect(root.querySelector('.result--勝利 .result__reasons')?.textContent).toBe('相手の山札が 0 枚になった')
  })

  it('人とのデュエルでは、有効でも演出が流れる', () => {
    close = mount(root, { url: 'ws://localhost:1', signInUrl: 'http://localhost:1/sign-in', participant: 'じぶん' })
    const socket = FakeSocket.latest!
    socket.opened()
    socket.receive({ kind: '画面の好み', preferences: { skipAnimations: true } })
    socket.receive({ kind: '席についた', seat: '先攻', room: 'あいことば', opponent: { kind: '人間', name: 'あいて' }, own: 'わたし' })
    socket.receive(boardMessage(boardOf(OPENING), { animateFrom: OPENING.length }))

    socket.receive(TWO_BREAKS)

    expect(banners()).toEqual(['スマッシュフェイズ'])
    expect(waiting()).toBe(true)
  })
})

describe('対戦画面の設定の窓（ADR-0083、ADR-0087）', () => {
  const settingsButton = (): HTMLButtonElement | null => root.querySelector<HTMLButtonElement>('.leave__settings')
  const settingsLayer = (): HTMLElement | null => root.querySelector<HTMLElement>('.duel > .dialog--設定')
  const checkbox = (): HTMLInputElement => settingsLayer()!.querySelector<HTMLInputElement>('input[type="checkbox"]')!
  const leaveButtons = (): readonly string[] => [...root.querySelectorAll('.leave button')].map((each) => each.textContent ?? '')
  const preferences = (skipAnimations: boolean): ToClient => ({ kind: '画面の好み', preferences: { skipAnimations } })
  const openSettings = (): void => settingsButton()!.click()
  const closeButton = (): HTMLButtonElement => [...settingsLayer()!.querySelectorAll('button')].find((each) => each.textContent === '閉じる')!
  const escape = (): void => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  }
  /** 保存を頼んだメッセージ。 */
  const saved = (socket: FakeSocket): readonly unknown[] => socket.sent.filter((each) => (each as { kind: string }).kind === '画面の好みを保存する')

  /** 相手が繋がっている人とのデュエル。部屋を出るボタンは表示されない。 */
  function seatedAgainstHuman(): FakeSocket {
    close = mount(root, { url: 'ws://localhost:1', signInUrl: 'http://localhost:1/sign-in', participant: 'じぶん' })
    const socket = FakeSocket.latest!
    socket.opened()
    socket.receive(preferences(false))
    socket.receive({ kind: '席についた', seat: '先攻', room: 'あいことば', opponent: { kind: '人間', name: 'あいて' }, own: 'わたし' })
    socket.receive(boardMessage(boardOf(OPENING), { animateFrom: OPENING.length }))
    return socket
  }

  // ADR-0087。画面の好みが届かない接続では、「決意」の確認だけを画面が覚える。
  it('画面の好みが届かない時は、窓に「決意」の確認だけを表示し、切り替えても保存を頼まない', () => {
    const socket = seated()
    expect(leaveButtons()).toEqual(['やめてロビーに戻る', '⚙ 設定'])

    openSettings()
    checkbox().click()

    expect(settingsLayer()!.querySelectorAll('input[type="checkbox"]')).toHaveLength(1)
    expect(settingsLayer()!.textContent).toContain('「決意」の使用を確認する')
    expect(settingsLayer()!.textContent).not.toContain('切り替えると、すぐ保存されます。')
    expect(checkbox().checked).toBe(true)
    expect(saved(socket)).toEqual([])
  })

  it('画面の好みに「決意」の項目が無ければ（古いサーバ）、「決意」の確認を表示しない', () => {
    const socket = seated()
    socket.receive(preferences(false))

    openSettings()

    expect(settingsLayer()!.querySelectorAll('input[type="checkbox"]')).toHaveLength(1)
    expect(settingsLayer()!.textContent).not.toContain('「決意」')
  })

  it('部屋を出るボタンが無い場面でも、「設定」のボタンを表示する', () => {
    seatedAgainstHuman()

    expect(leaveButtons()).toEqual(['⚙ 設定'])
  })

  it('押すと窓を開き、チェックにフォーカスを置いて、ほかの部分を操作できなくする', () => {
    const socket = seated()
    socket.receive(preferences(false))

    openSettings()

    expect(settingsLayer()!.querySelector('[role="dialog"]')?.getAttribute('aria-labelledby')).toBe('duel-settings-title')
    expect(settingsLayer()!.textContent).toContain('CPU戦で、フェイズの切り替わりなどの演出を表示せずに進めます')
    expect(settingsLayer()!.textContent).toContain('切り替えると、すぐ保存されます。')
    expect(document.activeElement).toBe(checkbox())
    expect(root.querySelector<HTMLElement>('.duel__left')!.inert).toBe(true)
  })

  it.each([
    ['「閉じる」', () => closeButton().click()],
    ['Esc', () => escape()],
    ['窓の外', () => settingsLayer()!.click()],
  ])('%s で閉じて、「設定」のボタンへフォーカスを戻す', (_, run) => {
    const socket = seated()
    socket.receive(preferences(false))
    openSettings()

    run()

    expect(settingsLayer()).toBeNull()
    expect(document.activeElement).toBe(settingsButton())
    expect(root.querySelector<HTMLElement>('.duel__left')!.inert).toBe(false)
    expect(saved(socket)).toEqual([])
  })

  it('人とのデュエルでも窓にチェックを表示し、有効にしても演出は流れる', () => {
    const socket = seatedAgainstHuman()
    openSettings()

    checkbox().click()
    socket.receive(TWO_BREAKS)

    expect(saved(socket)).toEqual([{ kind: '画面の好みを保存する', preferences: { skipAnimations: true } }])
    expect(banners()).toEqual(['スマッシュフェイズ'])
  })

  it('演出の間に有効にすると、流れている演出はそのままで、次に届いた盤面から演出を表示しない', () => {
    const socket = seated()
    socket.receive(preferences(false))
    socket.receive(TWO_BREAKS)
    openSettings()

    checkbox().click()

    expect(banners()).toEqual(['スマッシュフェイズ'])
    expect(waiting()).toBe(true)

    // 保存への返事より先に届いた盤面にも、切り替えた値を使う。
    const next = boardOf([...OPENING, TO_SMASH, TO_RECOVERY, DAMAGED, moved(at(1, '先攻', 'リカバリーフェイズ'), at(2, '後攻', 'リリースフェイズ'))], 2)
    socket.receive(boardMessage(next, { phaseBreaks: [], animateFrom: LATEST.log.length }))

    expect(banners()).toEqual([])
    expect(waiting()).toBe(false)
    expect(settingsLayer()).not.toBeNull()
  })

  it('無効に戻すと、その後に届いた盤面の演出を表示する', () => {
    const socket = seated()
    socket.receive(preferences(true))
    openSettings()

    checkbox().click()
    socket.receive(TWO_BREAKS)

    expect(saved(socket)).toEqual([{ kind: '画面の好みを保存する', preferences: { skipAnimations: false } }])
    expect(banners()).toEqual(['スマッシュフェイズ'])
  })

  it('開いている間に選ぶ一覧が届くと、一覧が上に重なり、窓は下で開いたまま残る', () => {
    const socket = seated({ opening: boardOf(OPENING, 1) })
    socket.receive(preferences(false))
    openSettings()

    socket.receive({ kind: '選んでほしい', choice: TARGET_CHOICE })

    const layers = [...root.querySelectorAll<HTMLElement>('.duel > .dialog, .duel > .picker')]
    expect(layers.map((each) => each.classList.contains('picker'))).toEqual([false, true])
    expect(layers.map((each) => each.inert)).toEqual([true, false])
    expect(layers[1]!.contains(document.activeElement)).toBe(true)
  })

  const WIN: WirePerspective['result'] = { kind: '勝利', winner: '先攻', defeats: [{ player: '後攻', conditions: ['山札'] }] }
  const decidedAfterLatest = boardMessage({ ...LATEST, result: WIN }, { animateFrom: LATEST.log.length, actions: [] })

  it('決着が届くと窓を閉じ、「設定」のボタンも、ボタンの行も表示しない', () => {
    const socket = seated()
    socket.receive(preferences(false))
    openSettings()

    socket.receive(decidedAfterLatest)

    expect(settingsLayer()).toBeNull()
    expect(settingsButton()).toBeNull()
    expect(root.querySelector('.leave')).toBeNull()
  })

  it('決着が届いた後は、最後の演出が流れている間も、「設定」のボタンを表示しない', () => {
    const socket = seated()
    socket.receive(preferences(false))

    socket.receive(boardMessage({ ...LATEST, result: WIN }, { phaseBreaks: [SMASH, RECOVERY], animateFrom: OPENING.length, actions: [] }))

    expect(waiting()).toBe(true)
    expect(settingsButton()).toBeNull()
  })

  it('スマートフォンでも、決着が届いた後は、操作パネルに「設定」のボタンが無い', () => {
    asPhone()
    const socket = seated()
    socket.receive(preferences(false))
    expect(root.querySelector('.panel.controls .leave__settings')).not.toBeNull()

    socket.receive(decidedAfterLatest)

    expect(settingsButton()).toBeNull()
    expect(root.querySelector('.leave')).toBeNull()
  })

  it('保存の返事を待つ間はチェックを押せない状態にし、断られたら元の値に戻す', () => {
    const socket = seated()
    socket.receive(preferences(false))
    openSettings()

    checkbox().click()

    expect(checkbox().checked).toBe(true)
    expect(checkbox().getAttribute('aria-disabled')).toBe('true')

    socket.receive({ kind: '行えなかった', reason: 'ログインしていないと設定を保存できません' })

    expect(checkbox().checked).toBe(false)
    expect(checkbox().hasAttribute('aria-disabled')).toBe(false)
  })

  it('演出の間も、PC では「設定」のボタンを押して窓を開ける', () => {
    const socket = seated()
    socket.receive(preferences(false))
    socket.receive(TWO_BREAKS)
    expect(waiting()).toBe(true)

    openSettings()

    expect(settingsLayer()).not.toBeNull()
  })

  it('スマートフォンでは、演出が始まると「行える手」のシートを閉じ、開くボタンも表示しないので、「設定」を押せない', () => {
    asPhone()
    const socket = seated()
    socket.receive(preferences(false))
    root.querySelector<HTMLButtonElement>('.phone-actions-open')!.click()
    expect(root.querySelector('.phone-sheet--open .leave__settings')).not.toBeNull()

    socket.receive(TWO_BREAKS)

    expect(root.querySelector('.phone-sheet--open')).toBeNull()
    expect(root.querySelector('.phone-actions-open')).toBeNull()
  })

  it('盤面で選んでいる間は、「設定」のボタンを Tab の止まる先から外す', () => {
    const socket = seated({ opening: withHand(boardOf(OPENING)) })
    socket.receive(preferences(false))
    expect(settingsButton()!.getAttribute('tabindex')).toBeNull()

    socket.receive({ kind: '選んでほしい', choice: { ...TARGET_CHOICE, mayDecline: false, candidates: [{ kind: '見えている', card: '手の札' }] } })

    expect(root.querySelector('.controls .choice')).not.toBeNull()
    expect(settingsButton()!.getAttribute('tabindex')).toBe('-1')
  })

  it('繋がりが切れると何も送らずに閉じ、ボタンも表示しない', () => {
    const socket = seated()
    socket.receive(preferences(false))
    openSettings()

    socket.dispatchEvent(new Event('close'))

    expect(settingsLayer()).toBeNull()
    expect(settingsButton()).toBeNull()
    expect(saved(socket)).toEqual([])
  })

  it('繋ぎ直して盤面が届くと、「設定」のボタンを表示し、切れる前に開いていた窓は開かない', () => {
    const socket = seated()
    socket.receive(preferences(false))
    openSettings()
    socket.dispatchEvent(new Event('close'))

    advance(delayBeforeAttempt(1))
    const reconnected = FakeSocket.latest!
    reconnected.opened()
    reconnected.receive(preferences(false))
    reconnected.receive({ kind: '席についた', seat: '先攻', room: 'あいことば', opponent: { kind: 'CPU' }, own: 'わたし' })
    reconnected.receive(boardMessage(boardOf(OPENING), { animateFrom: OPENING.length }))

    expect(reconnected).not.toBe(socket)
    expect(settingsButton()).not.toBeNull()
    expect(settingsLayer()).toBeNull()
  })

  it('スマートフォンでキーボードから開いて閉じると、隠れた「設定」のボタンではなく、盤面の押せるものの先頭にフォーカスを置く', () => {
    asPhone()
    const focus = HTMLElement.prototype.focus
    // スマートフォンの幅では、シートの外の「設定」のボタンは描画されず（`display: none`）、focus() を受け付けない。
    // happy-dom はそれを見分けないので、ここで再現する。
    vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, options) {
      if (this.classList.contains('leave__settings') && this.closest('.phone-sheet--open') === null) return
      focus.call(this, options)
    })
    const socket = seated()
    socket.receive(preferences(false))
    root.querySelector<HTMLButtonElement>('.phone-actions-open')!.click()
    settingsButton()!.focus()
    settingsButton()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    openSettings()

    escape()

    expect(settingsLayer()).toBeNull()
    expect(document.activeElement).toBe(root.querySelector('.duel__center .pile--押せる') ?? root.querySelector('.duel__center'))
  })

  it('スマートフォンでは「行える手」のシートの中にあり、押すとシートを捨てて窓を開く', () => {
    asPhone()
    const socket = seated()
    socket.receive(preferences(false))
    root.querySelector<HTMLButtonElement>('.phone-actions-open')!.click()
    expect(root.querySelector('.phone-sheet--open .leave__settings')).not.toBeNull()

    openSettings()

    expect(root.querySelector('.phone-sheet--open')).toBeNull()
    expect(settingsLayer()).not.toBeNull()
  })
})

describe('カードの向きの回転', () => {
  const NEXT_TURN = moved(at(1, '先攻', 'リカバリーフェイズ'), at(2, '先攻', 'リリースフェイズ'))
  const RELEASED: DuelEvent = { kind: 'リリースした', player: '先攻', released: [{ zone: 'エネルギーゾーン', count: 3, cards: [] }] }

  /** 自分のエネルギーを 3 枚（追跡の識別子は 1 から）と、裏向きのスマッシュを 1 枚（同じく 9）置いた盤面。 */
  function withOriented(board: WirePerspective, energies: readonly Orientation[], smash: Orientation): WirePerspective {
    const energy = withZone(
      board,
      '先攻',
      'エネルギーゾーン',
      energies.map((orientation, index) => ({
        kind: '見えている',
        instance: instance(`エネルギー${index}`, '先攻', { orientation }),
        trackingId: index + 1,
      })),
    )
    return withZone(energy, '先攻', 'スマッシュゾーン', [{ kind: '見えていない', orientation: smash, trackingId: 9 }])
  }
  const BEFORE = withOriented(boardOf(OPENING), ['フリーズ', 'リリース', 'フリーズ'], 'フリーズ')
  const AFTER = withOriented(boardOf([...OPENING, NEXT_TURN, RELEASED]), ['リリース', 'リリース', 'リリース'], 'リリース')
  const TURN_START = boardMessage(AFTER, { phaseBreaks: [], animateFrom: OPENING.length })
  /** リリースしている盤面から、1 枚目のエネルギーをコストとしてフリーズした盤面。 */
  const READY = withOriented(boardOf(OPENING), ['リリース', 'リリース', 'リリース'], 'リリース')
  const PAID_ONE = withOriented(boardOf([...OPENING, DAMAGED]), ['フリーズ', 'リリース', 'リリース'], 'リリース')
  const PAID_TWO = withOriented(boardOf([...OPENING, DAMAGED, DAMAGED]), ['フリーズ', 'フリーズ', 'リリース'], 'リリース')

  const energyCards = (): readonly HTMLElement[] => [...root.querySelectorAll<HTMLElement>('.strip--自分 .zone--エネルギーゾーン .card')]
  const smashCard = (): HTMLElement => root.querySelector<HTMLElement>('.strip--自分 .zone--スマッシュゾーン .card')!
  /** エネルギー 3 枚とスマッシュ 1 枚の状態。横は「横」、縦は「縦」、回っている間は「回」を付ける。 */
  const states = (): readonly string[] =>
    [...energyCards(), smashCard()].map(
      (card) => `${card.classList.contains('card--フリーズ') ? '横' : '縦'}${card.classList.contains('card--回転中') ? '回' : ''}`,
    )

  it('リリースフェイズに、自分の番が来るまで横向きのままで、0.5 秒から 1 枚ずつ回り、1.5 秒には全部縦になる', () => {
    const socket = seated({ opening: BEFORE })
    socket.receive(TURN_START)
    expect(states()).toEqual(['横', '縦', '横', '横'])

    advance(500)
    expect(states()).toEqual(['縦回', '縦', '横', '横'])
    advance(150)
    expect(states()).toEqual(['縦回', '縦', '縦回', '横'])
    advance(150)
    expect(states()).toEqual(['縦回', '縦', '縦回', '縦回'])
    expect(smashCard().classList.contains('card--back')).toBe(true)

    advance(700)
    expect(states()).toEqual(['縦', '縦', '縦', '縦'])
  })

  it('回っている途中で描き直しても、要素も遅れも変化せず、最初から回り直さない', () => {
    const socket = seated({ opening: BEFORE })
    socket.receive(TURN_START)
    advance(500)
    const card = energyCards()[0]!
    expect(card.style.getPropertyValue('--rotation-delay')).toBe('0ms')

    advance(100)
    socket.receive({ kind: '選んでほしい', choice: TARGET_CHOICE })

    expect(energyCards()[0]).toBe(card)
    expect(states()[0]).toBe('縦回')
    expect(card.style.getPropertyValue('--rotation-delay')).toBe('0ms')
  })

  it('タブが裏に回っていた間に回り始めたカードは、表に戻った時、時計どおりの位置から続きを回る', () => {
    const socket = seated({ opening: BEFORE })
    socket.receive(TURN_START)

    now += 700
    document.dispatchEvent(new Event('visibilitychange'))

    expect(states()).toEqual(['縦回', '縦', '縦回', '横'])
    expect(energyCards().map((card) => card.style.getPropertyValue('--rotation-delay'))).toEqual(['-200ms', '', '-50ms'])

    now += 5000
    document.dispatchEvent(new Event('visibilitychange'))
    expect(states()).toEqual(['縦', '縦', '縦', '縦'])
  })

  it('回っている途中で S を押すと、すぐに全部縦になり、回っているカードも残らない', () => {
    const socket = seated({ opening: BEFORE })
    socket.receive(TURN_START)
    advance(600)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true, cancelable: true }))

    expect(states()).toEqual(['縦', '縦', '縦', '縦'])
  })

  it('回っている途中で巻き戻すと、巻き戻した盤面の向きをすぐに表示する', () => {
    const socket = seated({ opening: BEFORE })
    socket.receive(TURN_START)
    advance(600)

    socket.receive(boardMessage(BEFORE, { phaseBreaks: [], animateFrom: OPENING.length }))

    expect(states()).toEqual(['横', '縦', '横', '横'])
  })

  it('回っている途中で入り直すと、リリースした盤面をすぐに表示する', () => {
    const socket = seated({ opening: BEFORE })
    socket.receive(TURN_START)
    advance(600)

    socket.receive({ kind: '席についた', seat: '先攻', room: 'あいことば', opponent: { kind: 'CPU' }, own: 'わたし' })
    socket.receive(boardMessage(AFTER, { phaseBreaks: [], animateFrom: AFTER.log.length }))

    expect(states()).toEqual(['縦', '縦', '縦', '縦'])
  })

  it('動きを減らす設定の端末では、0.5 秒に全部を一度に切り替え、回さない', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }))
    const socket = seated({ opening: BEFORE })
    socket.receive(TURN_START)
    advance(499)
    expect(states()).toEqual(['横', '縦', '横', '横'])

    advance(1)
    expect(states()).toEqual(['縦', '縦', '縦', '縦'])
  })

  it('スマートフォンでは、エネルギー・スマッシュの枚数と読み上げの名前を、0.5 秒に一度に切り替える', () => {
    asPhone()
    const socket = seated({ opening: BEFORE })
    const labels = (): readonly (string | null)[] =>
      [...root.querySelectorAll('.strip--自分 .zone__summary')].map((each) => each.getAttribute('aria-label'))
    const counts = (): readonly string[] =>
      [...root.querySelectorAll('.strip--自分 .zone__tally')].map((tally) => [...tally.querySelectorAll('b')].map((each) => each.textContent).join('/'))
    socket.receive(TURN_START)
    expect(counts()).toEqual(['1/2', '0/1'])
    expect(labels()).toEqual([
      'エネルギーゾーン（3、うちフリーズ 2。赤 1、フリーズの赤 2）の一覧を開く',
      'スマッシュゾーン（1、うちフリーズ 1）の一覧を開く',
    ])

    advance(499)
    expect(counts()).toEqual(['1/2', '0/1'])
    advance(1)
    expect(counts()).toEqual(['3/0', '1/0'])
    expect(labels()).toEqual(['エネルギーゾーン（3、うちフリーズ 0。赤 3）の一覧を開く', 'スマッシュゾーン（1、うちフリーズ 0）の一覧を開く'])
  })

  it.each([
    ['エネルギー', 0, 3],
    ['スマッシュ', 1, 1],
  ] as const)('スマートフォンで開いている%sの一覧は、0.5 秒に全部の向きを切り替える', (_, button, count) => {
    asPhone()
    const socket = seated({ opening: withOriented(boardOf(OPENING), ['フリーズ', 'フリーズ', 'フリーズ'], 'フリーズ') })
    const listed = (): readonly string[] => [...root.querySelectorAll('.picker .card')].map((card) => (card.classList.contains('card--フリーズ') ? '横' : '縦'))
    root.querySelectorAll<HTMLButtonElement>('.strip--自分 .zone__summary')[button]!.click()

    socket.receive(TURN_START)
    advance(499)
    expect(listed()).toEqual(Array(count).fill('横'))

    advance(1)
    expect(listed()).toEqual(Array(count).fill('縦'))
  })

  it('リリースフェイズの間に効果の途中の選択が届いたら、順番を待つカードがあっても、選んだ行をログに表示しない', () => {
    const resolved = { kind: '能力を解決した', controller: '先攻', source: undefined, via: '起動' } as DuelEvent
    const declined = {
      kind: '命令を実行した',
      controller: '先攻',
      instruction: { kind: '選ぶ', card: undefined, square: undefined, declined: true },
    } as DuelEvent
    const chosen = withOriented(boardOf([...OPENING, NEXT_TURN, RELEASED, resolved, declined]), ['リリース', 'リリース', 'リリース'], 'リリース')
    const socket = seated({ opening: BEFORE })
    socket.receive(boardMessage(chosen, { phaseBreaks: [], animateFrom: OPENING.length, actions: [] }))
    const log = (): string => root.querySelector('.log')?.textContent ?? ''
    expect(states()).toContain('横')
    expect(log()).toContain('選択しなかった')

    socket.receive({ kind: '選んでほしい', choice: TARGET_CHOICE })

    expect(states()).toContain('横')
    expect(log()).not.toContain('選択しなかった')
  })

  it('コストを払ったカードが回っている間も、行える手を表示し、続けて払っても前のカードは回り直さない', () => {
    const socket = seated({ opening: READY })
    socket.receive(boardMessage(PAID_ONE, { phaseBreaks: [], animateFrom: OPENING.length }))
    expect(states()).toEqual(['横回', '縦', '縦', '縦'])
    expect(waiting()).toBe(false)
    expect(root.querySelector('.skip-animation')).toBeNull()

    advance(150)
    socket.receive(boardMessage(PAID_TWO, { phaseBreaks: [], animateFrom: PAID_ONE.log.length }))
    expect(states()).toEqual(['横回', '横回', '縦', '縦'])
    expect(energyCards()[0]!.style.getPropertyValue('--rotation-delay')).toBe('0ms')

    advance(250)
    expect(states()[1]).toBe('横回')
    advance(150)
    expect(states()).toEqual(['横', '横', '縦', '縦'])
  })

  it('払う選択が届いたら、回っている間も候補のカードを押せて、答えを送る', () => {
    const payChoice: WireChoice = {
      player: '先攻',
      purpose: 'プレイのコスト',
      mayDecline: false,
      answered: 1,
      mayGoBack: true,
      mayCancel: true,
      candidates: [
        { kind: '見えている', card: 'エネルギー1' },
        { kind: '見えている', card: 'エネルギー2' },
      ],
    }
    const socket = seated({ opening: READY })
    root.querySelectorAll<HTMLButtonElement>('.mode button').forEach((each) => each.textContent === 'クリック' && each.click())
    socket.receive(boardMessage(PAID_ONE, { phaseBreaks: [], animateFrom: OPENING.length, actions: [] }))
    socket.receive({ kind: '選んでほしい', choice: payChoice })
    expect(states()[0]).toBe('横回')
    socket.sent.length = 0

    energyCards()[1]!.click()

    expect(socket.sent).toEqual([{ kind: '選ぶ', answer: 0 }])
  })

  it('「演出を表示しない」を有効にした CPU とのデュエルでは、回さずに切り替える', () => {
    const socket = seated({ opening: READY })
    socket.receive({ kind: '画面の好み', preferences: { skipAnimations: true } })

    socket.receive(boardMessage(PAID_ONE, { phaseBreaks: [], animateFrom: OPENING.length }))

    expect(states()).toEqual(['横', '縦', '縦', '縦'])
  })

  it('スマートフォンの、開いている一覧の中のカードは回さない', () => {
    asPhone()
    const socket = seated({ opening: READY })
    root.querySelector<HTMLButtonElement>('.strip--自分 .zone__summary')!.click()

    socket.receive(boardMessage(PAID_ONE, { phaseBreaks: [], animateFrom: OPENING.length }))

    expect(root.querySelectorAll('.picker .card--フリーズ')).toHaveLength(1)
    expect(root.querySelector('.card--回転中')).toBeNull()
  })
})

describe('カードを引いた時の移動と光', () => {
  const READY = boardOf([...OPENING])
  const TO_DRAW = moved(at(2, '先攻', 'リリースフェイズ'), at(2, '先攻', 'ドローフェイズ'))
  const handed = (board: WirePerspective, own: readonly string[], opponent: readonly number[], decks = 10): WirePerspective => {
    const unseen = (trackingId?: number) => ({ kind: '見えていない', orientation: 'リリース', ...(trackingId === undefined ? {} : { trackingId }) }) as const
    const library = Array.from({ length: decks }, () => unseen())
    const zones = [
      ['先攻', '手札', own.map((id) => ({ kind: '見えている', instance: instance(id, '先攻') }) as const)],
      ['後攻', '手札', opponent.map((id) => unseen(id))],
      ['先攻', '山札', library],
      ['後攻', '山札', library],
    ] as const
    return zones.reduce<WirePerspective>((made, [player, zone, cards]) => withZone(made, player, zone, cards), board)
  }
  const BEFORE = handed(READY, ['あ', 'い'], [1, 2])
  const OWN_DRAW = handed(boardOf([...OPENING, TO_DRAW, { kind: 'カードを引いた', player: '先攻', card: 'う' }]), ['あ', 'い', 'う'], [1, 2], 9)
  const OPPONENT_DRAW = handed(boardOf([...OPENING, moved(at(2, '後攻', 'リリースフェイズ'), at(2, '後攻', 'ドローフェイズ')), { kind: 'カードを引いた', player: '後攻', card: undefined }]), ['あ', 'い'], [1, 2, 3], 9)
  const drawn = (board: WirePerspective): ToClient => boardMessage(board, { phaseBreaks: [], animateFrom: OPENING.length })

  const flights = (): readonly HTMLElement[] => [...root.querySelectorAll<HTMLElement>('.draw-flights__card')]
  const cards = (whose: '自分' | '相手'): readonly HTMLElement[] => [...root.querySelectorAll<HTMLElement>(`.hand--${whose} > .card`)]
  const handLabel = (whose: '自分' | '相手') => root.querySelector(`.hand--${whose} .hand__label`)?.textContent
  const deckLabel = (): string | null | undefined => root.querySelector('.zone--山札[data-region="own"] .zone__title')?.textContent
  /** 動きかけ・光りかけの状態が、手札にも層にも残っていない。 */
  const expectSettled = (): void => {
    expect(root.querySelector('.draw-flights, .card--着く前, .card--引いた, .hand--動いている')).toBeNull()
    for (const card of [...cards('自分'), ...cards('相手')]) {
      expect(card.style.translate).toBe('')
      expect(card.style.getPropertyValue('--draw-glow')).toBe('')
    }
  }

  it('自分が引いた 1 枚は、着くまで手札に見えず、押せず、フォーカスできず、名前も無い。着くと表向きで光り、2 秒に戻る', () => {
    const socket = seated({ opening: BEFORE })
    socket.receive(drawn(OWN_DRAW))

    expect(flights()).toHaveLength(1)
    expect(flights()[0]!.querySelector('.card--back')).not.toBeNull()
    expect(flights()[0]!.textContent).toBe('')
    const arriving = cards('自分')[2]!
    expect(arriving.matches('.card--着く前[aria-hidden="true"]')).toBe(true)
    expect(['data-card-id', 'tabindex', 'aria-label', 'role'].filter((name) => arriving.hasAttribute(name))).toEqual([])
    expect(handLabel('自分')).toBe('自分の手札（2）')
    expect(deckLabel()).toBe('山札（9）')

    advance(500)
    expect(flights()).toEqual([])
    expect(cards('自分')[2]).toBe(arriving)
    expect(arriving.dataset.cardId).toBe('う')
    expect(arriving.matches('.card--引いた:not(.card--着く前)')).toBe(true)
    expect(handLabel('自分')).toBe('自分の手札（3）')

    advance(1500)
    expectSettled()
    expect(waiting()).toBe(false)
  })

  it('相手が引いた 1 枚は、裏向きのまま着き、光らない。途中の要素から、どのカードかは分からない（#95）', () => {
    const socket = seated({ opening: BEFORE })
    socket.receive(drawn(OPPONENT_DRAW))

    expect(flights()).toHaveLength(1)
    expect(flights()[0]!.innerHTML).toBe('<div class="card card--back"><div class="card__face"></div></div>')
    expect(handLabel('相手')).toBe('相手の手札（2）')

    advance(500)
    expectSettled()
    expect(handLabel('相手')).toBe('相手の手札（3）')
  })

  it('プランゾーンのカードは、相手が引いた時も表向きのまま動き、着くと裏向きになる（総合ルール 第2部 第21章 3-1・3-3）', () => {
    const plan = [{ kind: '見えている', instance: instance('プランの札', '後攻') }] as const
    const board = { ...OPPONENT_DRAW, log: logged([...OPENING, moved(at(2, '後攻', 'リリースフェイズ'), at(2, '後攻', 'ドローフェイズ')), { kind: 'カードを引いた', player: '後攻', card: 'プランの札' }]) }
    const socket = seated({ opening: withZone(BEFORE, '後攻', 'プランゾーン', plan) })
    socket.receive(drawn(board))

    expect(flights()[0]!.textContent).toContain('テスト・プランの札')
    expect(flights()[0]!.querySelector('[data-card-id], [tabindex]')).toBeNull()
    expect(banners()).toContain('ドローフェイズ')

    advance(500)
    expect(banners()).toContain('相手がカードを1枚引いた')
    expectSettled()
    expect(root.querySelector('.hand--相手')!.textContent).not.toContain('テスト・プランの札')
  })

  it('デュエル開始の初手は、1 枚ずつ山札から減り、手札の枚数が増える。光らない', () => {
    close = mount(root, { url: 'ws://localhost:1', signInUrl: 'http://localhost:1/sign-in', participant: 'じぶん' })
    const socket = FakeSocket.latest!
    socket.opened()
    socket.receive({ kind: '席についた', seat: '先攻', room: 'あいことば', opponent: { kind: 'CPU' }, own: 'わたし' })
    const dealt = handed(boardOf([OPENING[0]!]), ['あ', 'い', 'う', 'え', 'お'], [1, 2, 3, 4, 5], 55)
    socket.receive({ ...boardMessage(dealt, { phaseBreaks: [], animateFrom: 0 }), beforeDealing: handed(boardOf([]), [], [], 60) } as ToClient)

    expect([handLabel('自分'), handLabel('相手'), deckLabel()]).toEqual(['自分の手札（0）', '相手の手札（0）', '山札（59）'])
    expect(flights()).toHaveLength(2)

    advance(600)
    expect([handLabel('自分'), handLabel('相手'), deckLabel()]).toEqual(['自分の手札（1）', '相手の手札（1）', '山札（56）'])
    expect(root.querySelector('.card--引いた')).toBeNull()

    advance(700)
    expect([handLabel('自分'), handLabel('相手'), deckLabel()]).toEqual(['自分の手札（5）', '相手の手札（5）', '山札（55）'])
    expectSettled()
  })

  it('効果で引いたカードが選択の候補になった時は、着くまで押せず、着いた時から押して答えられる', () => {
    const drew: DuelEvent = { kind: '命令を実行した', controller: '先攻', instruction: { kind: 'カードを引く', player: '先攻', count: 1, cards: ['う'] } }
    const socket = seated({ opening: BEFORE })
    root.querySelectorAll<HTMLButtonElement>('.mode button').forEach((each) => each.textContent === 'クリック' && each.click())
    socket.receive(boardMessage(handed(boardOf([...OPENING, drew]), ['あ', 'い', 'う'], [1, 2], 9), { phaseBreaks: [], animateFrom: OPENING.length, actions: [] }))
    socket.receive({
      kind: '選んでほしい',
      choice: { ...TARGET_CHOICE, candidates: [{ kind: '見えている', card: 'い' }, { kind: '見えている', card: 'う' }] },
    })
    socket.sent.length = 0
    cards('自分')[2]!.click()
    expect(socket.sent).toEqual([])

    advance(500)
    cards('自分')[2]!.click()
    expect(socket.sent).toEqual([{ kind: '選ぶ', answer: 1 }])
  })

  it('効果で続けて引いて、先の 1 枚だけが光り終わった時は、そのカードに光と持ち上がり方の値が残らない', () => {
    const drew = (card: string): DuelEvent => ({ kind: '命令を実行した', controller: '先攻', instruction: { kind: 'カードを引く', player: '先攻', count: 1, cards: [card] } })
    const first = handed(boardOf([...OPENING, drew('う')]), ['あ', 'い', 'う'], [1, 2], 9)
    const second = handed(boardOf([...OPENING, drew('う'), drew('え')]), ['あ', 'い', 'う', 'え'], [1, 2], 8)
    const socket = seated({ opening: BEFORE })
    socket.receive(drawn(first))
    advance(1000)
    socket.receive(boardMessage(second, { phaseBreaks: [], animateFrom: first.log.length }))
    advance(500)
    advance(500)

    const values = (card: HTMLElement): readonly boolean[] => ['--draw-glow', '--draw-lift'].map((name) => card.style.getPropertyValue(name) !== '')
    expect(values(cards('自分')[2]!)).toEqual([false, false])
    expect(values(cards('自分')[3]!)).toEqual([true, true])
  })

  it('途中の無関係な描き直しでも、タブが裏に回っていた時も、時計どおりの続きになる', () => {
    const socket = seated({ opening: BEFORE })
    socket.receive(drawn(OWN_DRAW))
    const [flight] = flights()

    advance(200)
    socket.receive({ kind: '画面の好み', preferences: { skipAnimations: false } })
    expect(flights()).toEqual([flight])

    now += 500
    document.dispatchEvent(new Event('visibilitychange'))
    expect(flights()).toEqual([])
    expect(root.querySelectorAll('.card--引いた')).toHaveLength(1)
  })

  it('移動の途中と光っている途中で、飛ばした時・巻き戻した時・入り直した時は、すぐに最後の盤面になる', () => {
    const stops: readonly ((socket: FakeSocket) => void)[] = [
      () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true })),
      (socket) => socket.receive(boardMessage(handed(boardOf([OPENING[0]!]), ['あ'], [1]), { phaseBreaks: [], animateFrom: 1 })),
      (socket) => {
        socket.receive({ kind: '席についた', seat: '先攻', room: 'あいことば', opponent: { kind: 'CPU' }, own: 'わたし' })
        socket.receive(boardMessage(OWN_DRAW, { animateFrom: OWN_DRAW.log.length }))
      },
    ]
    for (const stop of stops) {
      for (const after of [200, 900]) {
        const socket = seated({ opening: BEFORE })
        socket.receive(drawn(OWN_DRAW))
        advance(after)
        expect(root.querySelector('.card--着く前, .card--引いた')).not.toBeNull()

        stop(socket)
        expectSettled()
        close?.()
      }
    }
  })

  it('「演出を表示しない」を有効にした CPU とのデュエルと、動きを減らす設定の端末では、すぐに手札へ並べる', () => {
    const hidden = seated({ opening: BEFORE })
    hidden.receive({ kind: '画面の好み', preferences: { skipAnimations: true } })
    hidden.receive(drawn(OWN_DRAW))
    expect(handLabel('自分')).toBe('自分の手札（3）')
    expectSettled()
    close?.()

    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }))
    const reduced = seated({ opening: BEFORE })
    reduced.receive(drawn(OWN_DRAW))
    expect(handLabel('自分')).toBe('自分の手札（3）')
    expect(cards('自分')[2]!.dataset.cardId).toBe('う')
    expect(root.querySelector('.draw-flights__card, .card--着く前, .card--引いた, .hand--動いている')).toBeNull()
  })
})

describe('スマッシュとスマッシュ判定', () => {
  const base = boardOf([...OPENING, TO_SMASH], 1)
  const BEFORE: WirePerspective = {
    ...base,
    squares: base.squares.map((each, index) => (index === 4 ? [{ ...instance('飛ぶユニット', '後攻'), trackingId: 11 }] : each)),
    damage: { 先攻: 500, 後攻: 0 },
  }
  // 最初・スマッシュ直後・回復後のダメージを全部違う値にして、どの盤面を表示しているかを見分けられるようにする。
  const HIT = smashed(BEFORE, '飛ぶユニット', 600)
  const STARTED = judgmentStarted(HIT, '先攻')
  const REVEALED = cardRevealed(STARTED, instance('めくった札', '先攻'), 21)
  const FLIPPED = cardFlipped(REVEALED)
  const ENDED = judgmentEnded(FLIPPED)
  const CHOOSING = withEvents(REVEALED, { kind: '能力を解決した', controller: '先攻', via: '希望', source: 'めくった札' })
  /** 戻った先の盤面。最初の盤面よりログが短い。 */
  const REWOUND: WirePerspective = { ...BEFORE, log: BEFORE.log.slice(0, -1), damage: { 先攻: 300, 後攻: 0 } }
  const send = (socket: FakeSocket, before: WirePerspective, ...boards: readonly WirePerspective[]): void =>
    socket.receive({ ...boardMessage(boards.at(-1)!, {}), ...arrivalOf(before, ...boards) } as ToClient)
  const damage = (): HTMLElement => root.querySelector('.player--自分 .player__damage strong')!
  const strip = (): string | undefined => root.querySelector('.procedure--出ている')?.textContent ?? undefined
  const currentStep = (): string | undefined => root.querySelector('.phases--手順 [aria-current="step"]')?.textContent ?? undefined
  const smashes = (): string | null | undefined => root.querySelector('.group--自分 .zone--スマッシュゾーン .zone__title')?.getAttribute('aria-label')
  const LEFTOVERS =
    '.draw-flights, .card--動いている, .card--めくった, .player--ダメージ, .player--回復, .player__counting, .tally, .gain, .burst'
  const expectNothingLeft = (): void => {
    expect(root.querySelector(LEFTOVERS)).toBeNull()
    expect([...root.querySelectorAll<HTMLElement>('.player')].map((panel) => panel.style.transform)).toEqual(['', ''])
    expect(damage().style.visibility).toBe('')
  }

  it('ぶつかるまでの間・数えている間・数え終わった後で、拡大した数値が前の値から新しい値になり、最後に枠の数値が変化する（総合ルール 第3部 第9章 1）', () => {
    const socket = seated({ opening: BEFORE })
    send(socket, BEFORE, HIT, STARTED)
    const tally = (): string | null | undefined => root.querySelector('.tally')?.textContent

    expect([tally(), damage().textContent, damage().style.visibility]).toEqual(['500', '500', 'hidden'])
    expect(root.querySelector('.player--ダメージ')).toBeNull()

    advance(900)
    expect(tally()).toBe('500')
    expect(root.querySelector('.player--ダメージ')).toBe(root.querySelector('.player--自分'))

    advance(330)
    send(socket, STARTED, STARTED)
    expect(Number(tally())).toBeGreaterThan(500)
    expect(Number(tally())).toBeLessThan(1100)

    advance(300)
    send(socket, STARTED, STARTED)
    expect(tally()).toBe('1100')
    expect(root.querySelector('.tally--増えた')).not.toBeNull()

    advance(450)
    expect(root.querySelector('.tally')).toBeNull()
    expect([damage().textContent, damage().style.visibility]).toEqual(['1100', ''])
    expect(banners()).toEqual(['スマッシュ判定 開始'])
  })

  it('手順の帯と左の列のステップの一覧が、判定の進み方に合わせて切り替わり、終わるとフェイズの一覧に戻る（総合ルール 第3部 第17章 3）', () => {
    const socket = seated({ opening: HIT })
    send(socket, HIT, STARTED)
    expect([strip(), currentStep()]).toEqual([undefined, undefined])

    advance(500)
    expect([strip(), currentStep()]).toEqual(['スマッシュ自分のダメージ・回復ステップ1000 回復 → 1 枚めくる', '回復ステップ1000 回復'])

    advance(1000)
    send(socket, STARTED, REVEALED)
    expect([strip(), currentStep()]).toEqual(['スマッシュ自分のダメージ・第1希望ステップ1／1 枚目', '第1希望ステップ'])

    advance(1050)
    send(socket, REVEALED, FLIPPED)
    advance(150)
    expect([strip(), currentStep()]).toEqual(['スマッシュ自分のダメージ・第1確定ステップ1／1 枚目', '第1確定ステップ'])

    advance(300)
    send(socket, FLIPPED, ENDED)
    expect([strip(), currentStep(), banners()]).toEqual([undefined, 'スマッシュ判定 終了', ['スマッシュ判定 終了']])

    advance(1000)
    expect(root.querySelector('.phases:not(.phases--隠す) [aria-current="step"]')?.textContent).toContain('メインフェイズ')
    expect(root.querySelector('.phases--手順')).toBeNull()
    expectNothingLeft()
  })

  it('めくってゾーンに置いた所で手を選べる時は、置いたまま行える手を表示し、続きが届いたら裏返す（総合ルール 第3部 第19章 1）', () => {
    const socket = seated({ opening: STARTED })
    const pass = (): HTMLButtonElement | null => root.querySelector('.controls__actions .button--primary')
    send(socket, STARTED, REVEALED)
    expect(waiting()).toBe(true)
    expect(root.querySelector('.zone--スマッシュゾーン .card--動いている')).not.toBeNull()
    expect(pass()).toBeNull()

    advance(1050)
    expect(waiting()).toBe(false)
    expect(root.querySelector('.draw-flights')).toBeNull()
    expect(root.querySelector('.zone--スマッシュゾーン .card--めくった')).not.toBeNull()
    socket.sent.length = 0
    pass()!.click()
    expect(socket.sent).toEqual([{ kind: '行動する', action: PASS }])

    advance(5000)
    send(socket, REVEALED, FLIPPED)
    expect(waiting()).toBe(true)
    advance(450)
    expect(waiting()).toBe(false)
    expectNothingLeft()
  })

  it('「希望」の選択の問いは、効果の帯の後に表示して答えられ、続きの盤面が届いたら、結果の帯を見せて裏返す（総合ルール 第3部 第19章 1）', () => {
    const socket = seated({ opening: STARTED })
    send(socket, STARTED, REVEALED, CHOOSING)
    socket.receive({ kind: '選んでほしい', choice: TARGET_CHOICE })
    const declining = (): HTMLButtonElement | undefined =>
      [...root.querySelectorAll<HTMLButtonElement>('.picker button, .choice button')].find((button) => button.textContent === '選ばない')

    advance(1050)
    expect(root.querySelector('.effect-band')).not.toBeNull()
    expect(root.querySelector('.picker, .choice')).toBeNull()

    advance(1250)
    expect(root.querySelector('.effect-band')).toBeNull()
    expect(waiting()).toBe(false)
    socket.sent.length = 0
    declining()!.click()
    expect(socket.sent).toEqual([expect.objectContaining({ kind: '選ぶ' })])

    const declined = withEvents(CHOOSING, { kind: '命令を実行した', controller: '先攻', instruction: { kind: '選ぶ', card: undefined, square: undefined, declined: true } })
    send(socket, CHOOSING, declined)
    expect(root.querySelector('.zone--スマッシュゾーン .card--めくった')).not.toBeNull()
    send(socket, declined, cardFlipped(declined))
    expect(root.querySelector('.effect-band')?.textContent).toBe('選択しなかった')
    advance(1150 + 150)
    expect(root.querySelector('[data-act="表"]')).not.toBeNull()
    advance(300)
    expectNothingLeft()
    expect(root.querySelector('.zone--スマッシュゾーン .card--back')).not.toBeNull()
  })

  it('動いている間の要素と、裏返した後の盤面から、どのカードかが分かる属性・名前を読み取れない（#95、総合ルール 第2部 第21章 7-3）', () => {
    const socket = seated({ opening: STARTED })
    send(socket, STARTED, REVEALED)
    const layer = root.querySelector('.draw-flights')!
    expect(layer.getAttribute('aria-hidden')).toBe('true')
    expect(layer.querySelector('[data-card-id], [tabindex], .card[aria-label]')).toBeNull()

    advance(1050)
    send(socket, REVEALED, FLIPPED)
    advance(450)
    const board = root.querySelector('.duel__center')!
    expect(board.outerHTML).not.toContain('めくった札')
    expect(root.querySelector('.zone--スマッシュゾーン .card--back')?.getAttribute('aria-label')).toBe('裏向きのカード（リリース）')
  })

  it('7 枚目のスマッシュで決着する時は、裏返り終えてから決着の帯を表示する（総合ルール 第3部 第3章 1）', () => {
    const socket = seated({ opening: REVEALED })
    send(socket, REVEALED, FLIPPED, decided(FLIPPED, '先攻'))
    expect(root.querySelector('.result')).toBeNull()

    advance(449)
    expect(root.querySelector('.result')).toBeNull()
    advance(1)
    expect(root.querySelector('.result__label')?.textContent).toBe('敗北')
    expect(banners()).toEqual([])
    expectNothingLeft()
  })

  /** ぶつかる前・ぶつかって枠が揺れている間・数えている間・回復している間・めくっている間・裏返している間。 */
  const MOMENTS = [100, 600, 1200, 2600, 3600, 4700]

  it.each(MOMENTS)('%d ミリ秒に、飛ばした時・巻き戻した時・入り直した時は、動きかけの要素も古い盤面も残さない', (moment) => {
    const latest = ['100', 'スマッシュゾーン（1）', '第1確定ステップ']
    const stops: readonly (readonly [readonly (string | undefined)[], (socket: FakeSocket) => void])[] = [
      [latest, () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true }))],
      [['300', 'スマッシュゾーン（0）', undefined], (socket) => socket.receive(boardMessage(REWOUND, { phaseBreaks: [], animateFrom: REWOUND.log.length }))],
      [
        latest,
        (socket) => {
          socket.receive({ kind: '席についた', seat: '先攻', room: 'あいことば', opponent: { kind: 'CPU' }, own: 'わたし' })
          socket.receive(boardMessage(FLIPPED, { animateFrom: FLIPPED.log.length }))
        },
      ],
    ]
    for (const [expected, stop] of stops) {
      const socket = seated({ opening: BEFORE })
      send(socket, BEFORE, HIT, STARTED)
      send(socket, STARTED, REVEALED)
      send(socket, REVEALED, FLIPPED)
      advance(moment)
      expect(waiting()).toBe(true)

      stop(socket)
      expectNothingLeft()
      expect([damage().textContent, smashes(), currentStep()]).toEqual(expected)
      expect(waiting()).toBe(false)
      close?.()
    }
  })

  it('「演出を表示しない」を有効にした CPU とのデュエルでは、すぐに最後の盤面を表示する', () => {
    const socket = seated({ opening: BEFORE })
    socket.receive({ kind: '画面の好み', preferences: { skipAnimations: true } })
    send(socket, BEFORE, HIT, STARTED)

    expect(waiting()).toBe(false)
    expect([damage().textContent, smashes(), currentStep()]).toEqual(['100', 'スマッシュゾーン（0）', '回復ステップ1000 回復'])
    expect(root.querySelector('.draw-flights, .player__counting, .player--ダメージ, .player--回復')).toBeNull()
  })

  it('動きを減らす設定の端末では、カードも数値も動かさず、めくったカードだけをゾーンの横に表示する', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }))
    const socket = seated({ opening: BEFORE })
    send(socket, BEFORE, HIT, STARTED)
    expect(damage().textContent).toBe('1100')
    expect(root.querySelector('.player--ダメージ')).not.toBeNull()
    expect(root.querySelector('.draw-flights, .tally')).toBeNull()

    advance(1980 + 500)
    expect(damage().textContent).toBe('100')
    expect(root.querySelector('.player__counting')).toBeNull()

    advance(1000)
    send(socket, STARTED, REVEALED)
    expect(root.querySelector('.draw-flights')).not.toBeNull()
    advance(800)
    expect(root.querySelector('.zone--スマッシュゾーン .card--動いている')).toBeNull()
  })

  it('タブが裏に回っていた間に進んだ分は、表に戻った時に、その時刻の状態になる', () => {
    const socket = seated({ opening: BEFORE })
    send(socket, BEFORE, HIT, STARTED)
    advance(100)

    now += 1980 + 500
    document.dispatchEvent(new Event('visibilitychange'))
    expect(banners()).toEqual(['スマッシュ判定 開始', '1000 回復・1 枚めくる'])
    expect(root.querySelector('.tally, .player--ダメージ')).toBeNull()
    expect(Number(damage().textContent)).toBeLessThan(1100)
  })

  it('スマートフォンでは、めくって置いたカードを、枚数のボタンに重ねる（総合ルール 第3部 第19章 1）', () => {
    asPhone()
    const socket = seated({ opening: { ...STARTED, zones: { ...STARTED.zones, 先攻: { ...STARTED.zones.先攻, スマッシュゾーン: [facedown(31)] } } } })
    send(socket, STARTED, REVEALED)
    expect(root.querySelector('.zone__revealed .card--動いている')).not.toBeNull()

    advance(1050)
    expect(root.querySelector('.zone__revealed .card--めくった')).not.toBeNull()
    send(socket, REVEALED, FLIPPED)
    advance(450)
    expect(root.querySelector('.zone__revealed')).toBeNull()
  })

  it('動く要素がある間だけ、次のフレームで塗り直す', () => {
    const frames = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1)
    const called = (): boolean => {
      const before = frames.mock.calls.length
      document.dispatchEvent(new Event('visibilitychange'))
      return frames.mock.calls.length > before
    }
    const socket = seated({ opening: HIT })
    send(socket, HIT, STARTED)
    expect(called()).toBe(false)
    advance(500)
    expect(called()).toBe(true)
    advance(600)
    expect(called()).toBe(false)

    advance(400)
    send(socket, STARTED, REVEALED)
    expect(called()).toBe(true)
    advance(1050)
    send(socket, REVEALED, FLIPPED)
    expect(called()).toBe(false)
    advance(150)
    expect(called()).toBe(true)
    advance(300)
    send(socket, FLIPPED, ENDED)
    expect(called()).toBe(false)
  })

  it('スマートフォンで、表向きのカードがある所で入り直しても、演出なしで、枚数のボタンに重ねて表示する（総合ルール 第3部 第19章 1）', () => {
    asPhone()
    seated({ opening: REVEALED })

    expect(root.querySelector('.draw-flights')).toBeNull()
    expect(root.querySelectorAll('.zone__revealed .card--めくった')).toHaveLength(1)
    expect(root.querySelector('.group--自分 .zone--スマッシュゾーン .zone__summary strong')?.textContent).toBe('0')
  })
})

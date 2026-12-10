// @vitest-environment happy-dom
import type { DuelEvent, LegalAction, Player, Progress, ToClient, WireChoice, WirePerspective } from '@revolution/engine'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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

/** 席について、演出なしで `OPENING` の盤面まで表示した所から始める（入り直した時と同じ）。 */
function seated(): FakeSocket {
  close = mount(root, { url: 'ws://localhost:1', signInUrl: 'http://localhost:1/sign-in', participant: 'じぶん' })
  const socket = FakeSocket.latest!
  socket.opened()
  socket.receive({ kind: '席についた', seat: '先攻', room: 'あいことば', opponent: { kind: 'CPU' }, own: 'わたし' })
  const opening = boardOf(OPENING)
  socket.receive(boardMessage(opening, { animateFrom: opening.log.length }))
  return socket
}

/** 区切りの盤面 2 つ（スマッシュ・リカバリー）と最後の盤面が 1 通で届く。捨札は 1 枚 → 2 枚 → 2 枚。 */
const SMASH = boardOf([...OPENING, TO_SMASH], 1)
const RECOVERY = boardOf([...OPENING, TO_SMASH, TO_RECOVERY], 2)
const LATEST = boardOf([...OPENING, TO_SMASH, TO_RECOVERY, DAMAGED], 2)
const TWO_BREAKS = boardMessage(LATEST, { phaseBreaks: [SMASH, RECOVERY], animateFrom: OPENING.length })

const banners = (): readonly string[] => [...root.querySelectorAll('.transition-banner')].map((each) => each.textContent ?? '')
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

  it('見出しの途中で無関係な描き直し（選んでほしい・束を開く）が起きても、見出しの要素は作り直されない', () => {
    const socket = seated()
    socket.receive(TWO_BREAKS)
    const banner = root.querySelector('.transition-banner')
    const choice: WireChoice = {
      player: '先攻',
      purpose: '効果の対象',
      mayDecline: true,
      answered: 0,
      mayGoBack: false,
      mayCancel: false,
      candidates: [{ kind: '見えている', card: '捨てた0' }],
    }

    advance(100)
    socket.receive({ kind: '選んでほしい', choice })
    root.querySelector<HTMLElement>('.pile--開ける')!.click()

    expect(root.querySelector('.transition-banner')).toBe(banner)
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
    socket.receive({
      kind: '選んでほしい',
      choice: {
        player: '先攻',
        purpose: '効果の対象',
        mayDecline: true,
        answered: 0,
        mayGoBack: false,
        mayCancel: false,
        candidates: [{ kind: '見えている', card: '捨てた0' }],
      },
    })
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

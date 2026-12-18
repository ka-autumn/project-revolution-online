// @vitest-environment happy-dom
import type { LegalAction, ToClient, WireChoice, WirePerspective, WireVisibleCard } from '@revolution/engine'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { arrivalOf, battleDamaged, battleEnded, battleStarted, battleStepped, ruleDiscarded } from './act-test-support.js'
import type { BoardArrival } from './animation-clock.js'
import { mount } from './index.js'
import { emptyBoard, instance, unitFace } from './test-support.js'

/*
 * バトルの演出の画面（対戦画面の仕様書の「バトル」「バトル中に自分が手を選ぶ時」「捨札に置かれるユニット」）を、`mount`
 * に盤面のメッセージを流して確認する。時計（`performance.now`）はテストが進め、タイマーは偽物にして、進めた時だけ走らせる。
 * 自分は先攻で、自分のユニットが中央エリア・中にいる相手のユニットへ移動してバトルが始まる。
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
  // 毎フレームの塗り直しは、描き直しのたびに塗る分で足りる。偽物のタイマーで回すと、時計が進まないまま回り続ける。
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1)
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

/** 時計を進め、その間に来るタイマー（描き直し）を走らせる。描き直しの時刻を飛び越さないように、少しずつ進める。 */
function advance(ms: number): void {
  for (let rest = ms; rest > 0; rest -= 50) {
    const step = Math.min(50, rest)
    now += step
    vi.advanceTimersByTime(step)
  }
}

const OWN = instance('自分のユニット', '先攻', { trackingId: 11, card: unitFace('テスト・とても長い名前の自分のユニット', { bp: 5000 }) })
const ENEMY = instance('相手のユニット', '後攻', { trackingId: 21, card: unitFace('テスト・とても長い名前の相手のユニット', { bp: 5000 }) })
const TRAP = instance('自分のトラップ', '先攻', { card: { ...unitFace('テスト・わな'), type: 'トラップ' } as unknown as WirePerspective['squares'][number][number]['card'] })
const HAND = instance('手札の1枚', '先攻')

const PASS: LegalAction = { kind: '優先権を放棄する' }
const ACTIVATE: LegalAction = { kind: 'トラップを発動する', card: TRAP.id }

/** 中央エリア・中に相手のユニット、味方エリア・中に自分のユニット、自分のトラップゾーンにトラップ、手札に 1 枚の盤面。 */
function duel(): WirePerspective {
  const board = emptyBoard('先攻')
  const trap: WireVisibleCard = { kind: '見えている', instance: TRAP, trackingId: 31 }
  const hand: WireVisibleCard = { kind: '見えている', instance: HAND, trackingId: 32 }
  return {
    ...board,
    squares: board.squares.map((cards, at) => (at === 4 ? [ENEMY] : at === 1 ? [OWN] : cards)),
    zones: { ...board.zones, 先攻: { ...board.zones.先攻, トラップゾーン: [trap], 手札: [hand] } },
  }
}

function seated(opening: WirePerspective, actions: readonly LegalAction[] = []): FakeSocket {
  close = mount(root, { url: 'ws://localhost:1', signInUrl: 'http://localhost:1/sign-in', participant: 'じぶん' })
  const socket = FakeSocket.latest!
  socket.dispatchEvent(new Event('open'))
  socket.receive({ kind: '席についた', seat: '先攻', room: 'あいことば', opponent: { kind: 'CPU' }, own: 'わたし' })
  socket.receive({ kind: '盤面', perspective: opening, actions, passOutcome: undefined, eventBreaks: [], animateFrom: opening.log.length } as ToClient)
  return socket
}

const deliver = (socket: FakeSocket, arrival: BoardArrival, actions: readonly LegalAction[] = []): void =>
  socket.receive({ kind: '盤面', ...arrival, actions, passOutcome: undefined } as ToClient)

/** 1 つずつのメッセージで届ける。最後のメッセージだけに `actions` を付ける。 */
function deliverAll(socket: FakeSocket, before: WirePerspective, messages: readonly (readonly WirePerspective[])[], actions: readonly LegalAction[] = []): void {
  let last = before
  messages.forEach((boards, at) => {
    deliver(socket, arrivalOf(last, ...boards), at === messages.length - 1 ? actions : [])
    last = boards.at(-1)!
  })
}

const procedureText = (): string | null | undefined => root.querySelector('.procedure')?.textContent
const stage = (): HTMLElement | null => root.querySelector<HTMLElement>('.duel > .stage')
const cardsWithId = (id: string): number => root.querySelectorAll(`[data-card-id="${id}"]`).length
const useMode = (mode: 'クリック' | 'ボタン'): void => [...root.querySelectorAll<HTMLButtonElement>('button')].find((each) => each.textContent === mode)?.click()
const useClickMode = (): void => useMode('クリック')

describe('バトルの拡大と手順の帯', () => {
  it('バトルの間は拡大した枠を置き、手順の帯は「場所・ステップ」でカード名を含めない。ステップの一覧はバトルのステップにする', () => {
    const before = duel()
    const socket = seated(before)
    deliver(socket, arrivalOf(before, battleStarted(before, OWN, ENEMY)))

    expect(procedureText()).toBe('バトル中央エリア・中・第1バトルステップ')
    expect(procedureText()).not.toContain('テスト・')
    expect(stage()?.getAttribute('aria-label')).toBe('バトル中（中央エリア・中）')
    const steps = root.querySelector('.phases--手順')
    expect(steps?.getAttribute('aria-label')).toBe('バトルのステップ')
    expect(steps?.querySelector('[aria-current="step"]')?.textContent).toBe('第1バトルステップ')
  })

  it('拡大の間も、カードの詳細・キーボード・読み上げを受け持つのは、ユニット 1 枚につき 1 つだけ', () => {
    const before = duel()
    const socket = seated(before)
    // クリックモードでは、キーボードの手をスクエアに置くので、スクエアの読み上げの名前にユニットの名前を添える。
    useClickMode()
    deliver(socket, arrivalOf(before, battleStarted(before, OWN, ENEMY)))

    expect(cardsWithId(OWN.id)).toBe(1)
    expect(cardsWithId(ENEMY.id)).toBe(1)
    expect(stage()!.querySelectorAll('[data-card-id]')).toHaveLength(2)
    // 盤面のスクエアのユニットは、場所だけを残した飾りになる。
    const hidden = root.querySelectorAll('.board .square--バトル中 .card--拡大中')
    expect(hidden).toHaveLength(2)
    expect([...hidden].every((each) => each.getAttribute('aria-hidden') === 'true' && !each.hasAttribute('tabindex'))).toBe(true)
    // 元のスクエアの読み上げの名前にも、ユニットの名前を含めない。
    expect(root.querySelector('.board .square--バトル中')?.getAttribute('aria-label')).not.toContain('テスト・')
    // 拡大した枠のカードには、盤面と同じく「自分」「相手」の札を付ける。
    expect([...stage()!.querySelectorAll('.card__whose')].map((each) => each.textContent)).toEqual(['相手', '自分'])
  })

  it('バトル終了ステップの場面の始めから、手順の帯とステップの一覧をバトル終了ステップにする（総合ルール 第3部 第16章 1-1）', () => {
    const before = duel()
    const socket = seated(before)
    const started = battleStarted(before, OWN, ENEMY)
    deliverAll(socket, before, [[started], [battleStepped(started, 'バトル終了ステップ')]])

    advance(599)
    expect(procedureText()).toContain('第1バトルステップ')
    advance(1)
    expect(procedureText()).toContain('バトル終了ステップ')
    expect(root.querySelector('.phases--手順 [aria-current="step"]')?.textContent).toBe('バトル終了ステップ')
  })

  it('バトルが終わると、拡大した枠を外し、フェイズの一覧に戻す', () => {
    const before = duel()
    const socket = seated(before)
    const started = battleStarted(before, OWN, ENEMY)
    const ending = battleStepped(started, 'バトル終了ステップ')
    deliverAll(socket, before, [[started], [ending], [battleEnded(ending)]])

    advance(600 + 600 + 249)
    expect(stage()).not.toBeNull()
    advance(1)
    expect(stage()).toBeNull()
    expect(root.querySelector('.phases--手順')).toBeNull()
    expect(procedureText()).toBe('')
  })

  it('演出の間は、まだ見せていないできごとを操作ログに表示しない', () => {
    const before = duel()
    const socket = seated(before)
    const started = battleStarted(before, OWN, ENEMY)
    const damaged = battleDamaged(battleStepped(battleStepped(started, '第１ダメージステップ'), '第２バトルステップ'), '第２ダメージステップ', [
      { from: OWN.id, amount: 5000 },
      { from: ENEMY.id, amount: 5000 },
    ])
    deliverAll(socket, before, [[started], [damaged]])

    const logText = (): string => root.querySelector('.log')?.textContent ?? ''
    expect(logText()).not.toContain('バトルダメージ')
    // 第1ダメージステップと第2バトルステップを 0.3 秒ずつ見せてから、第2ダメージステップになる。
    // 第2ダメージステップは、ぶつかった時に盤面を切り替える。
    advance(1499)
    expect(logText()).not.toContain('バトルダメージ')
    advance(1)
    expect(logText()).toContain('バトルダメージ')
  })
})

describe('ぶつかる動きと、捨札へ動くユニット', () => {
  /**
   * BP 5000 どうしで両方が与え、両方が倒れる（総合ルール 第3部 第15章 1、第4部 第14章 4-6）。第2ダメージステップは
   * 時刻 1200 から。
   */
  function fought(): { readonly socket: FakeSocket } {
    const before = duel()
    const socket = seated(before)
    const started = battleStarted(before, OWN, ENEMY)
    const second = battleStepped(battleStepped(started, '第１ダメージステップ'), '第２バトルステップ')
    const damaged = battleDamaged(second, '第２ダメージステップ', [
      { from: OWN.id, amount: 5000 },
      { from: ENEMY.id, amount: 5000 },
    ])
    deliverAll(socket, before, [[started], [second], [damaged, ruleDiscarded(damaged, [ENEMY.id, OWN.id])]])
    return { socket }
  }

  it('数字はぶつかってから表示し、動かす要素にカードの識別子を含めない（#95）', () => {
    fought()
    advance(1200)
    const numbers = (): readonly HTMLElement[] => [...root.querySelectorAll<HTMLElement>('[data-act="ダメージ"]')]
    expect(numbers().map((each) => each.textContent)).toEqual(['5000', '5000'])
    // ぶつかる（時刻 1500）直前までは表示せず、ぶつかった後に表示する。
    advance(299)
    expect(numbers().map((each) => each.style.visibility)).toEqual(['hidden', 'hidden'])
    advance(51)
    expect(numbers().map((each) => each.style.visibility)).toEqual(['visible', 'visible'])
    for (const part of root.querySelectorAll('.draw-flights, .draw-flights *')) {
      expect(part.hasAttribute('data-card-id')).toBe(false)
      expect(part.getAttribute('aria-hidden') === 'true' || part.closest('[aria-hidden="true"]') !== null).toBe(true)
    }
  })

  it('数字が消える 0.3 秒前に暗くし、数字が消えてから捨札へ動かす', () => {
    fought()
    advance(1200 + 800 - 1)
    expect(root.querySelector('.stage .card--倒れる')).toBeNull()
    advance(1)
    expect(root.querySelectorAll('.stage .card--倒れる')).toHaveLength(2)
    advance(300)
    expect(root.querySelectorAll('[data-act="捨札へ"]')).toHaveLength(2)
  })

  it('飛ばすと、拡大した状態の最新の盤面にし、暗くしかけ・動きかけのユニットや数字を残さない（ADR-0083）', () => {
    for (const elapsed of [100, 1300, 2100, 2500]) {
      close?.()
      document.body.replaceChildren()
      root = document.createElement('main')
      document.body.append(root)
      now = 0
      fought()
      advance(elapsed)
      root.querySelector<HTMLButtonElement>('.skip-animation')!.click()
      expect(root.querySelector('.draw-flights')).toBeNull()
      expect(root.querySelector('.card--倒れる, .card--動いている, .card--打たれた')).toBeNull()
      expect(stage()?.hasAttribute('aria-hidden')).toBe(false)
      expect(stage()!.querySelectorAll('.card')).toHaveLength(0)
    }
  })
})

describe('バトル中に自分が手を選ぶ時（クリックモード）', () => {
  function choosing(): FakeSocket {
    const before = duel()
    const socket = seated(before, [PASS])
    useClickMode()
    deliver(socket, arrivalOf(before, battleStarted(before, OWN, ENEMY)), [ACTIVATE, PASS])
    advance(600)
    return socket
  }

  it('拡大したまま、使えるトラップのあるトラップゾーンを拡大して光らせ、トラップも光らせる', () => {
    choosing()
    const zone = root.querySelector('.board .zone--トラップゾーン.zone--使える')
    expect(zone?.classList.contains('zone--大きい')).toBe(true)
    expect(zone?.querySelector('.card--使える')).not.toBeNull()
    expect(stage()?.querySelector('.stage__look')?.textContent).toBe('盤面を見る')
  })

  it('トラップを押すと、確認の上に別の枠でカードの詳細を表示する', () => {
    choosing()
    root.querySelector<HTMLElement>('.zone--使える .card')!.click()
    const dialog = root.querySelector('.dialog--バトル')
    expect(dialog?.querySelector('.dialog__detail--枠')).not.toBeNull()
    expect(dialog?.querySelector('.dialog__lead')?.textContent).toBe('トラップを発動しますか？')
  })

  it('「盤面を見る」で拡大をやめ、手順の帯とバトルのスクエアで拡大に戻る。光っているカードは、拡大に戻らなくても押せる', () => {
    choosing()
    stage()!.querySelector<HTMLButtonElement>('.stage__look')!.click()

    expect(stage()?.getAttribute('aria-hidden')).toBe('true')
    expect(root.querySelector('.procedure--戻る .procedure__return')?.textContent).toBe('バトルに戻る')
    expect(root.querySelector('.square--戻る .square__expand')).not.toBeNull()
    expect(root.querySelector('.zone--使える')?.classList.contains('zone--大きい')).toBe(false)
    // 盤面のスクエアのユニットが、カードの詳細などを受け持つ。
    expect(root.querySelector(`.board [data-card-id="${OWN.id}"]`)).not.toBeNull()
    expect(cardsWithId(OWN.id)).toBe(1)
    expect(root.querySelector('.zone--使える .card--押せる')).not.toBeNull()

    root.querySelector<HTMLElement>('.procedure--戻る')!.click()
    expect(stage()?.hasAttribute('aria-hidden')).toBe(false)
    expect(root.querySelector('.procedure--戻る')).toBeNull()

    stage()!.querySelector<HTMLButtonElement>('.stage__look')!.click()
    root.querySelector<HTMLElement>('.square--戻る')!.click()
    expect(stage()?.hasAttribute('aria-hidden')).toBe(false)
  })

  it('ボタンモードでは、今までどおり光らせず、行える手をボタンで並べる', () => {
    const before = duel()
    const socket = seated(before, [PASS])
    useMode('ボタン')
    deliver(socket, arrivalOf(before, battleStarted(before, OWN, ENEMY)), [ACTIVATE, PASS])
    advance(600)
    expect(root.querySelector('.zone--使える, .card--使える, .stage__look')).toBeNull()
    expect([...root.querySelectorAll('.controls__actions button')].some((each) => each.textContent?.includes('トラップを発動する'))).toBe(true)
  })
})

describe('盤面を選ぶ選択', () => {
  const CHOICE: WireChoice = {
    player: '先攻',
    purpose: '効果の対象',
    mayDecline: false,
    answered: 0,
    mayGoBack: false,
    mayCancel: false,
    candidates: [{ kind: '見えている', card: ENEMY.id }],
  }

  it('手札やゾーンのカードから選ぶ選択（コストの支払いなど）では、拡大をやめない', () => {
    const before = duel()
    const socket = seated(before)
    useClickMode()
    deliver(socket, arrivalOf(before, battleStarted(before, OWN, ENEMY)))
    advance(600)
    socket.receive({ kind: '選んでほしい', choice: { ...CHOICE, purpose: 'プレイのコスト', candidates: [{ kind: '見えている', card: TRAP.id }] } } as ToClient)
    expect(stage()?.hasAttribute('aria-hidden')).toBe(false)
  })

  it('選択の間は拡大をやめ、答えた後の盤面を見せ終えてから拡大に戻る', () => {
    const before = duel()
    const socket = seated(before)
    useClickMode()
    const started = battleStarted(before, OWN, ENEMY)
    deliver(socket, arrivalOf(before, started))
    advance(600)
    socket.receive({ kind: '選んでほしい', choice: CHOICE } as ToClient)
    expect(stage()?.getAttribute('aria-hidden')).toBe('true')

    root.querySelector<HTMLElement>(`.board [data-card-id="${ENEMY.id}"]`)!.click()
    deliver(socket, arrivalOf(started, battleStepped(started, '第１ダメージステップ')))
    // 答えた後の盤面（何も起きないステップ 0.3 秒）は、拡大をやめたまま見せる。
    expect(stage()).toBeNull()
    advance(300)
    expect(stage()).not.toBeNull()
    expect(stage()?.hasAttribute('aria-hidden')).toBe(false)
  })

  /** ボタンモードで、操作パネルのボタンから答える。答えた後の盤面を拡大をやめたまま見せ、見せ終えてから拡大に戻る。 */
  function answeredWithButton(label: string, choice: WireChoice): void {
    const before = duel()
    const socket = seated(before)
    useMode('ボタン')
    const started = battleStarted(before, OWN, ENEMY)
    deliver(socket, arrivalOf(before, started))
    advance(600)
    socket.receive({ kind: '選んでほしい', choice } as ToClient)
    const button = [...root.querySelectorAll<HTMLButtonElement>('.controls button')].find((each) => each.textContent?.includes(label))
    button!.click()
    expect(FakeSocket.latest!.sent.at(-1)).toMatchObject({ kind: '選ぶ' })
    deliver(socket, arrivalOf(started, battleStepped(started, '第１ダメージステップ')))
    expect(stage()).toBeNull()
    advance(300)
    expect(stage()?.hasAttribute('aria-hidden')).toBe(false)
  }

  it('ボタンモードで操作パネルから答えても、答えた後の盤面を見せ終えてから拡大に戻る', () => {
    answeredWithButton('テスト・とても長い名前の相手のユニット', CHOICE)
  })

  it('ボタンモードで「選ばない」と答えても、答えた後の盤面を見せ終えてから拡大に戻る', () => {
    answeredWithButton('選ばない', { ...CHOICE, mayDecline: true })
  })

  it('盤面を選ぶ選択が続いて届いたら、間で拡大に戻らず、盤面全体を見せたままにする', () => {
    const before = duel()
    const socket = seated(before)
    useClickMode()
    const started = battleStarted(before, OWN, ENEMY)
    deliver(socket, arrivalOf(before, started))
    advance(600)
    socket.receive({ kind: '選んでほしい', choice: CHOICE } as ToClient)
    root.querySelector<HTMLElement>(`.board [data-card-id="${ENEMY.id}"]`)!.click()
    // サーバは、答えた結果の盤面の後に、続きの選択を送る。
    deliver(socket, arrivalOf(started, battleStepped(started, '第１ダメージステップ')))
    socket.receive({ kind: '選んでほしい', choice: { ...CHOICE, answered: 1 } } as ToClient)
    for (let at = 0; at <= 600; at += 50) {
      expect(stage() === null || stage()!.getAttribute('aria-hidden') === 'true').toBe(true)
      advance(50)
    }
    expect(root.querySelector(`.board [data-card-id="${ENEMY.id}"].card--押せる`)).not.toBeNull()
  })

  it('選んでいる途中に取り消して巻き戻した盤面は、拡大に戻る動きを残さず、すぐ拡大した状態にする（ADR-0083）', () => {
    const before = duel()
    const socket = seated(before)
    useClickMode()
    const started = battleStarted(before, OWN, ENEMY)
    const stepped = battleStepped(started, '第１ダメージステップ')
    deliverAll(socket, before, [[started], [stepped]])
    advance(900)
    socket.receive({ kind: '選んでほしい', choice: CHOICE } as ToClient)
    expect(stage()?.getAttribute('aria-hidden')).toBe('true')
    // 取り消した結果、ログが短い盤面が届く。
    deliver(socket, { perspective: started, eventBreaks: [], animateFrom: started.log.length })
    expect(stage()?.hasAttribute('aria-hidden')).toBe(false)
    expect(stage()?.style.visibility).toBe('')
    expect(stage()?.style.opacity).toBe('1')
  })
})

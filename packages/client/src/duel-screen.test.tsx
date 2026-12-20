// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/preact'
import { indexOfSquare } from '@revolution/engine'
import type { WirePerspective } from '@revolution/engine'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { BoardPicking } from './board-picking.js'
import { focusBefore, identityOf, settleFocus } from './dialog-focus.js'
import { ShownPicker } from './duel-pickers.js'
import { DuelScreen } from './duel-screen.js'
import type { DuelScreenProps } from './duel-screen.js'
import { initialPhone } from './phone.js'
import type { PhoneControl } from './phone.js'
import { faceUpCards } from './layer-test-support.js'
import { battleStarted } from './act-test-support.js'
import { emptyBoard, instance, unitFace, withZone } from './test-support.js'
import { boardView, visibleCardViewsIn, zoneOf } from './view-model.js'
import type { CardView } from './view-model.js'

/*
 * 対戦画面の枠の部品（ADR-0027・ADR-0078）。盤面・手札・プレイヤーのパネル・スマートフォンの帯とシートが view に応じた
 * 内容を表示すること、押すと渡した関数が呼ばれること、描き直しをまたいで要素と手の置き場所が残ること。
 */

afterEach(cleanup)

const MIDDLE = indexOfSquare({ row: 1, column: 1 })

/** 手札 2 枚・盤上のユニット 1 枚・相手の手札 1 枚（裏向き）・自分のトラップゾーンの裏向き 1 枚を持つ盤面。 */
function board(damage = 0): WirePerspective {
  const base = emptyBoard('先攻')
  const withHand = withZone(base, '先攻', '手札', [
    { kind: '見えている', instance: instance('手札一', '先攻', { card: unitFace('テスト・手札一') }) },
    { kind: '見えている', instance: instance('手札二', '先攻', { card: unitFace('テスト・手札二') }) },
  ])
  const withOpponent = withZone(withHand, '後攻', '手札', [{ kind: '見えていない', orientation: 'リリース' }])
  const withTrap = withZone(withOpponent, '先攻', 'トラップゾーン', [{ kind: '見えていない', orientation: 'リリース' }])
  const onSquare = instance('盤上', '先攻', { card: unitFace('テスト・盤上の戦士') })

  return {
    ...withTrap,
    squares: withTrap.squares.map((each, index) => (index === MIDDLE ? [onSquare] : each)),
    damage: { 先攻: damage, 後攻: 0 },
  }
}

function propsOf(source: WirePerspective, values: Partial<DuelScreenProps> = {}): DuelScreenProps {
  return {
    view: boardView(source),
    ownName: 'じぶん',
    opponentName: 'あいて',
    makerCatalog: {},
    controls: <p class="controls__body">操作</p>,
    actionCount: 2,
    clickMode: false,
    onOpenPile: () => undefined,
    layerSources: [],
    cardsById: visibleCardViewsIn(source),
    ...values,
  }
}

const screen = (source: WirePerspective, values: Partial<DuelScreenProps> = {}) => <DuelScreen {...propsOf(source, values)} />

// 対戦画面の仕様書の「相手を待っている間」
describe('相手を待っている間の「考え中」', () => {
  it('PC では、相手のプレイヤーの枠に「考え中」を重ねて光らせ、手順の帯と画面の中央には表示しない', () => {
    const { container } = render(screen(board(), { opponentThinking: true }))

    expect(container.querySelector('.player--相手')?.classList.contains('player--考え中')).toBe(true)
    expect(container.querySelector('.player--相手 .player__thinking')?.textContent).toBe('考え中')
    expect(container.querySelector('.player--自分 .player__thinking')).toBeNull()
    expect(container.querySelector('.procedure__thinking')).toBeNull()
  })

  it('スマートフォンでは、手順の帯の場所に「相手 考えています」を表示し、プレイヤーの枠には重ねない', () => {
    const { container } = render(screen(board(), { clickMode: true, phone: phoneControl(), opponentThinking: true }))

    expect(container.querySelector('.procedure--考え中')?.textContent).toBe('相手考えています')
    expect(container.querySelector('.player__thinking')).toBeNull()
  })

  it('スマートフォンでバトルの途中なら、手順の帯の文に続けて「考え中」を表示する', () => {
    const attacker = instance('攻撃', '先攻', { card: unitFace('テスト・攻撃') })
    const attacked = instance('守備', '後攻', { card: unitFace('テスト・守備') })
    const inBattle = { ...battleStarted(board(), attacker, attacked) }
    const { container } = render(screen(inBattle, { clickMode: true, phone: phoneControl(), opponentThinking: true }))

    expect(container.querySelector('.procedure--バトル .procedure__thinking')?.textContent).toBe('考え中')
    expect(container.querySelector('.procedure--考え中')).toBeNull()
  })

  it('表示しない時は、どこにも表示しない', () => {
    const pc = render(screen(board(), { opponentThinking: false }))
    expect(pc.container.querySelector('.player--考え中, .player__thinking, .procedure__thinking')).toBeNull()
    cleanup()
    const phone = render(screen(board(), { clickMode: true, phone: phoneControl(), opponentThinking: false }))
    expect(phone.container.querySelector('.procedure__thinking')).toBeNull()
  })
})

describe('盤面の表示', () => {
  it('手札・盤上のユニット・プレイヤーのパネル・左の列を、view に応じて表示する', () => {
    const { container } = render(screen(board(3)))

    expect(container.querySelector('.hand--自分')?.textContent).toContain('自分の手札（2）')
    expect([...container.querySelectorAll('.hand--自分 .card__name')].map((node) => node.textContent?.trim())).toEqual(['テスト・手札一', 'テスト・手札二'])
    expect(container.querySelector('.hand--相手')?.textContent).toContain('相手の手札（1）')
    expect(container.querySelectorAll('.hand--相手 .card--back')).toHaveLength(1)
    expect(container.querySelector('.square .card__name')?.textContent?.trim()).toBe('テスト・盤上の戦士')
    expect(container.querySelector('.player--自分 .player__name')?.textContent).toBe('じぶん')
    expect(container.querySelector('.player--自分 .player__damage strong')?.textContent).toBe('3')
    expect(container.querySelector('.player--相手 .player__name')?.textContent).toBe('あいて')
    expect(container.querySelector('.controls__body')?.textContent).toBe('操作')
    expect(container.querySelector('.controls__turn')?.textContent).toBe(boardView(board()).turnNumber)
  })

  it('スマートフォンでは、右の列を置かず、ログと操作の帯を開くボタンを表示する', () => {
    const { container } = render(screen(board(), { clickMode: true, phone: phoneControl() }))

    expect(container.querySelector('.duel__right')).toBeNull()
    expect(container.querySelector('.phone-log-open')?.textContent).toBe('ログ')
    expect(container.querySelector('.phone-actions-open')?.textContent).toBe('行える手（2）')
    expect(container.querySelector('.phone-turn')?.textContent).toContain(boardView(board()).turnNumber)
  })

  it('行える手のシートが開いている間は、操作パネルがシートになり、閉じるボタンを表示する', () => {
    const phone = phoneControl()
    const { container, getByRole } = render(screen(board(), { clickMode: true, phone, sheet: '行える手' }))

    expect(container.querySelector('.controls')?.classList.contains('phone-sheet--open')).toBe(true)
    expect(container.querySelector('.phone-actions-open')).toBeNull()
    fireEvent.click(getByRole('button', { name: '閉じる' }))

    expect(phone.send).toHaveBeenCalledWith({ kind: '対戦のシートを閉じる' })
  })

  it('ログのシートが開いている間は、ログを表示し、背面を押すとシートを閉じる', () => {
    const phone = phoneControl()
    const { container } = render(screen(board(), { clickMode: true, phone, sheet: 'ログ' }))

    expect(container.querySelector('.duel__right .log.phone-sheet--open')).not.toBeNull()
    fireEvent.click(container.querySelector('.phone-sheet-backdrop')!)

    expect(phone.send).toHaveBeenCalledWith({ kind: '対戦のシートを閉じる' })
  })

  it('行き先を選んでいる間の帯（Peek）に、選んでいるカードの名前を表示し、詳細とやめるを押せる', () => {
    const source = board()
    const card = visibleCardViewsIn(source).get('手札一')
    const onDetail = vi.fn()
    const onCancel = vi.fn()
    const { container, getByRole } = render(
      screen(source, {
        clickMode: true,
        phone: phoneControl(),
        peek: { card: card as CardView & { readonly kind: '表' }, place: '手札など', aim: 'カードをプレイする', onDetail, onCancel },
      }),
    )

    expect(container.querySelector('.peek__name')?.textContent).toBe('テスト・手札一')
    fireEvent.click(getByRole('button', { name: 'テスト・手札一の詳細を全部見る' }))
    fireEvent.click(getByRole('button', { name: '選択をやめる' }))

    expect(onDetail).toHaveBeenCalledTimes(1)
    expect(onCancel).toHaveBeenCalledTimes(1)
  })
})

describe('盤面を押すと、渡した関数が呼ばれる', () => {
  const picked = (values: Partial<BoardPicking> = {}): BoardPicking => ({
    pickable: ['手札一', '盤上'],
    picked: undefined,
    onCard: vi.fn(),
    ...values,
  })

  it('押せるカード（手札・スクエアの上のユニット）を押すと、そのカードで onCard が呼ばれる', () => {
    const picking = picked()
    const { container } = render(screen(board(), { picking, clickMode: true }))

    fireEvent.click(container.querySelector('.hand--自分 .card')!)
    fireEvent.click(container.querySelector('.square .card')!)

    expect(picking.onCard).toHaveBeenNthCalledWith(1, '手札一')
    expect(picking.onCard).toHaveBeenNthCalledWith(2, '盤上')
  })

  it('光っているスクエアを押すと onSquare が呼ばれる', () => {
    const onSquare = vi.fn()
    const picking = picked({ pickable: [], squares: [{ square: { row: 0, column: 0 }, label: '置く' }], onSquare })
    const { container } = render(screen(board(), { picking, clickMode: true }))

    const target = container.querySelector('.square--置き先')!
    expect(target.getAttribute('aria-label')).toContain('押せます: 置く')
    fireEvent.click(target)

    expect(onSquare).toHaveBeenCalledWith({ row: 0, column: 0 })
  })

  it('押せる裏向きのカードを押すと、その置き場所で onHidden が呼ばれる', () => {
    const onHidden = vi.fn()
    const at = { player: '後攻', zone: '手札', index: 0 } as const
    const picking = picked({ pickable: [], hidden: [at], onHidden })
    const { container } = render(screen(board(), { picking, clickMode: true }))

    fireEvent.click(container.querySelector('.hand--相手 .card--押せる')!)

    expect(onHidden).toHaveBeenCalledWith(at)
  })

  it('光っている自分のトラップゾーンを押すと onTrapZone が呼ばれる', () => {
    const onTrapZone = vi.fn()
    const picking = picked({ pickable: [], trapZone: { label: 'トラップとしてプレイする' }, onTrapZone })
    const { container } = render(screen(board(), { picking, clickMode: true }))

    const zone = container.querySelector('.zone--トラップゾーン.zone--置き先')!
    expect(zone.getAttribute('aria-label')).toContain('トラップとしてプレイする')
    fireEvent.click(zone)

    expect(onTrapZone).toHaveBeenCalledTimes(1)
  })

  it('押せるもの以外を押すと選びかけを外し、押せるカードを押した時は外さない', () => {
    const onBlank = vi.fn()
    const picking = picked({ onBlank })
    const { container } = render(screen(board(), { picking, clickMode: true }))

    fireEvent.click(container.querySelector('.hand--自分 .card')!)
    expect(onBlank).not.toHaveBeenCalled()
    fireEvent.click(container.querySelector('.duel__center')!)

    expect(onBlank).toHaveBeenCalledTimes(1)
  })
})

describe('描き直しをまたいだ要素と手の置き場所', () => {
  it('手札のカードにフォーカスしたまま、view が変更されて描き直しても、同じ要素にフォーカスが残る', () => {
    const { container, rerender } = render(screen(board(0), { clickMode: true }))
    const card = container.querySelector<HTMLElement>('.hand--自分 .card')!
    card.focus()

    rerender(screen(board(5), { clickMode: true }))

    expect(container.querySelector('.hand--自分 .card')).toBe(card)
    expect(document.activeElement).toBe(card)
    expect(container.querySelector('.player--自分 .player__damage strong')?.textContent).toBe('5')
  })

  it('ログをスクロールしたまま描き直しても、スクロールの位置とログの要素が残る', () => {
    const { container, rerender } = render(screen(board(0)))
    const list = container.querySelector<HTMLElement>('.log__list')!
    list.scrollTop = 40

    rerender(screen(board(1)))

    expect(container.querySelector('.log__list')).toBe(list)
    expect(list.scrollTop).toBe(40)
  })

  it('乗せたカードの詳細は、そのカードが盤面に残っている間は描き直しをまたいで表示され、無くなると案内へ戻る', () => {
    const { container, rerender } = render(screen(board()))
    fireEvent.mouseOver(container.querySelector('.hand--自分 .card')!)
    expect(container.querySelector('.detail')?.textContent).toContain('テスト・手札一')

    rerender(screen(board(2)))
    expect(container.querySelector('.detail')?.textContent).toContain('テスト・手札一')

    const gone = withZone(board(), '先攻', '手札', [])
    rerender(screen(gone))
    expect(container.querySelector('.detail__none')).not.toBeNull()
  })
})

describe('盤面のキーボードの止まる先（ADR-0033）', () => {
  const stops = (container: Element): Map<Element, string | null> =>
    new Map([...container.querySelectorAll('.duel *')].map((node) => [node, node.getAttribute('tabindex')]))

  it('クリックモードをやめて描き直すと、置き直した tabindex が残らず、最初の状態へ戻る', () => {
    const { container, rerender } = render(screen(board(), { clickMode: false }))
    const before = stops(container)

    rerender(screen(board(), { clickMode: true }))
    const changed = stops(container)
    rerender(screen(board(), { clickMode: false }))

    expect([...changed].some(([node, value]) => before.get(node) !== value)).toBe(true)
    expect([...stops(container)].filter(([node, value]) => before.get(node) !== value)).toEqual([])
  })

  it('クリックモードの間は、手札の止まる先を 1 つに絞る', () => {
    const { container } = render(screen(board(), { clickMode: true }))

    const reachable = [...container.querySelectorAll('.hand--自分 .card')].filter((node) => node.getAttribute('tabindex') === '0')

    expect(reachable).toHaveLength(1)
  })
})

describe('層の見分けと、層の外の止め方', () => {
  it('見る一覧・確認の問いの層に、開いた単位ごとの data-dialog-id を付ける', () => {
    const first = {}
    const second = {}
    const { container } = render(
      screen(board(), {
        layerSources: [first, second],
        viewingPile: <section class="picker" />,
        dialog: <section class="dialog" />,
      }),
    )

    expect(container.querySelector<HTMLElement>(':scope .picker')?.dataset['dialogId']).toBe(identityOf(first))
    expect(container.querySelector<HTMLElement>(':scope .dialog')?.dataset['dialogId']).toBe(identityOf(second))
    expect(identityOf(first)).not.toBe(identityOf(second))
  })

  it('層が開いている間は盤面を操作できなくし、層が閉じたら inert が残らない', () => {
    const source = {}
    const { container, rerender } = render(screen(board()))
    const root = container.parentElement as HTMLElement
    const open = screen(board(), { layerSources: [source], dialog: <section class="dialog" aria-label="問い"><button>はい</button></section> })

    rerender(open)
    settleFocus(root, focusBefore(root))
    expect(container.querySelector<HTMLElement>('.duel__center')?.inert).toBe(true)

    rerender(screen(board()))
    settleFocus(root, focusBefore(root))

    expect([...container.querySelectorAll<HTMLElement>('.duel > *')].filter((node) => node.inert)).toEqual([])
  })
})

describe('スマートフォンでカードをタップする', () => {
  it('押せないカードをタップすると、詳細を見る操作を送り、選びかけを外す', () => {
    const phone = phoneControl()
    const onBlank = vi.fn()
    // 手札一だけが押せる。手札二は押せない。
    const picking: BoardPicking = { pickable: ['手札一'], picked: '手札一', onCard: vi.fn(), onBlank }
    const { container } = render(screen(board(), { picking, clickMode: true, phone }))
    const cards = container.querySelectorAll('.hand--自分 .card')
    expect(zoneOf(boardView(board()).own, '手札').cards).toHaveLength(2)

    fireEvent.click(cards[1]!)

    expect(phone.send).toHaveBeenCalledWith({ kind: '対戦のカードを見る', card: '手札二' })
    expect(onBlank).toHaveBeenCalledTimes(1)
  })

  it('押せるカードをタップしても、詳細を見る操作は送らず、選びかけも外さない', () => {
    const phone = phoneControl()
    const onBlank = vi.fn()
    const picking: BoardPicking = { pickable: ['手札一'], picked: undefined, onCard: vi.fn(), onBlank }
    const { container } = render(screen(board(), { picking, clickMode: true, phone }))

    fireEvent.click(container.querySelector('.hand--自分 .card')!)

    expect(phone.send).not.toHaveBeenCalled()
    expect(onBlank).not.toHaveBeenCalled()
  })

  // 押した処理は、答えや手を送ってその場で描き直し、返事を待つ間は押せるものを表示しない（#253）。
  // 描き直しで「押せる」のクラスが外れても、同じタップで詳細のシートを開かない（#453）。
  it('押せるカードの処理がその場で押せないカードに描き直しても、詳細を見る操作は送らない', () => {
    const phone = phoneControl()
    const waiting = screen(board(), { picking: { pickable: [], picked: undefined, onCard: vi.fn() }, clickMode: true, phone })
    const onCard = vi.fn(() => rerender(waiting))
    const picking: BoardPicking = { pickable: ['盤上'], picked: undefined, onCard }
    const { container, rerender } = render(screen(board(), { picking, clickMode: true, phone }))

    fireEvent.click(container.querySelector('.square .card')!)

    expect(onCard).toHaveBeenCalledWith('盤上')
    expect(container.querySelector('.square .card')?.classList.contains('card--押せる')).toBe(false)
    expect(phone.send).not.toHaveBeenCalled()
  })

  it('置き先のスクエアの処理がその場で置き先でないスクエアに描き直しても、中のユニットの詳細を見る操作は送らない', () => {
    const phone = phoneControl()
    const waiting = screen(board(), { picking: { pickable: [], picked: undefined, onCard: vi.fn(), squares: [], onSquare: vi.fn() }, clickMode: true, phone })
    const onSquare = vi.fn(() => rerender(waiting))
    const picking: BoardPicking = {
      pickable: [],
      picked: undefined,
      onCard: vi.fn(),
      squares: [{ square: { row: 1, column: 1 }, label: '中央のスクエアに移動する' }],
      onSquare,
    }
    const { container, rerender } = render(screen(board(), { picking, clickMode: true, phone }))
    expect(container.querySelector('.square--置き先 .card')).not.toBeNull()

    fireEvent.click(container.querySelector('.square .card')!)

    expect(onSquare).toHaveBeenCalledTimes(1)
    expect(container.querySelector('.square--置き先')).toBeNull()
    expect(phone.send).not.toHaveBeenCalled()
  })

  it('押せないカードは、押した処理が無いので、今までどおり詳細を見る操作を送る（キーボードの Enter も同じ）', () => {
    const phone = phoneControl()
    const { container } = render(screen(board(), { picking: { pickable: [], picked: undefined, onCard: vi.fn() }, clickMode: true, phone }))
    const unit = container.querySelector<HTMLElement>('.square .card')!

    fireEvent.click(unit)
    fireEvent.keyDown(unit, { key: 'Enter' })

    expect(phone.send).toHaveBeenNthCalledWith(1, { kind: '対戦のカードを見る', card: '盤上' })
    expect(phone.send).toHaveBeenNthCalledWith(2, { kind: '対戦のカードを見る', card: '盤上' })
  })
})

describe('詳細に表示しているカードのマーク', () => {
  it('一覧の中のカードの詳細を表示している間、そのカードを押して一覧だけが描き直されても、card--詳細中 と aria-keyshortcuts が残る', () => {
    const cards = faceUpCards('テスト・一', 'テスト・二')
    const onPick = vi.fn()
    const handlers = { onPick, onConfirm: vi.fn(), onDecline: vi.fn(), onRewind: vi.fn(), onCancel: vi.fn() }
    const picker = (
      <ShownPicker
        title="山札"
        asking="手札に加えるカード"
        shown={cards.map((card, candidate) => ({ card, candidate }))}
        confirmIndex={undefined}
        picked={undefined}
        mayDecline={false}
        mayRewind={false}
        mayCancel={false}
        handlers={handlers}
        makerCatalog={{}}
      />
    )
    const source = board()
    const cardsById = new Map([...visibleCardViewsIn(source), ...cards.map((card) => [card.id, card] as const)])
    const { container } = render(screen(source, { viewingPile: picker, layerSources: [{}], cardsById }))
    const card = container.querySelector<HTMLElement>('.picker .card')!
    fireEvent.mouseOver(card)
    expect(card.classList.contains('card--詳細中')).toBe(true)
    expect(card.getAttribute('aria-keyshortcuts')).toBe('d')

    // 押すと、一覧の中の状態（送信の止め）だけが更新され、枠は描き直されない。
    fireEvent.click(card)

    expect(onPick).toHaveBeenCalledTimes(1)
    expect(container.querySelector('.picker__sending')).not.toBeNull()
    expect(card.classList.contains('card--詳細中')).toBe(true)
    expect(card.getAttribute('aria-keyshortcuts')).toBe('d')
  })
})

function phoneControl(): PhoneControl & { readonly send: ReturnType<typeof vi.fn> } {
  return { state: initialPhone(), send: vi.fn(), settle: vi.fn() } as PhoneControl & { readonly send: ReturnType<typeof vi.fn> }
}

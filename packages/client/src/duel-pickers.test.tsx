// @vitest-environment happy-dom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ChooseZoneList, ChoosePicker, MayDialog, SeriesPicker, ShownPicker, ViewPile } from './duel-pickers.js'
import type { ChoosePickerHandlers, SeriesPickerHandlers } from './duel-pickers.js'
import { faceUpCards } from './layer-test-support.js'
import { renderDetachedElement } from './detached-render.js'
import type { ZoneView } from './view-model.js'

const handlersOf = (): ChoosePickerHandlers => ({ onPick: vi.fn(), onConfirm: vi.fn(), onDecline: vi.fn(), onRewind: vi.fn(), onCancel: vi.fn() })

const buttonOf = (root: ParentNode, label: string): HTMLButtonElement =>
  [...root.querySelectorAll('button')].find((each) => each.textContent === label)!

const cards = faceUpCards('テスト・一', 'テスト・二')
const cardOf = (id: string) => cards.find((card) => card.id === id)
const candidates = cards.map((card, index) => ({ index, candidate: { kind: '見えている' as const, card: card.id } }))
const zone: ZoneView = { zone: '捨札', count: 2, cards }

describe('中身を見る一覧', () => {
  afterEach(cleanup)

  it('ゾーンの名前と枚数を見出しにして、カードを並べる', () => {
    const { container } = render(<ViewPile zone={zone} onClose={() => undefined} makerCatalog={{}} />)

    expect(container.querySelector('.picker__title')?.textContent).toBe('捨札（2）')
    expect([...container.querySelectorAll<HTMLElement>('.picker__cards > .card')].map((each) => each.dataset['cardId'])).toEqual(['card-1', 'card-2'])
  })

  it('「閉じる」を押すと閉じる', () => {
    const onClose = vi.fn()
    const { container } = render(<ViewPile zone={zone} onClose={onClose} makerCatalog={{}} />)

    fireEvent.click(buttonOf(container, '閉じる'))

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('スマートフォンでは、持ち主を見出しに追加して、押したカードを知らせる', () => {
    const onShow = vi.fn()
    const { container } = render(<ViewPile zone={zone} onClose={() => undefined} phone={{ whose: '相手', shown: undefined, onShow }} makerCatalog={{}} />)

    fireEvent.click(container.querySelector('[data-card-id="card-2"]')!)

    expect(container.querySelector('.picker__title')?.textContent).toBe('相手の捨札（2）')
    expect(onShow).toHaveBeenCalledWith('card-2', true)
  })
})

describe('候補から選ぶ一覧', () => {
  afterEach(cleanup)

  const pickerOf = (handlers: ChoosePickerHandlers, picked: number | undefined, sent = false) => (
    <ChoosePicker asking="捨てるカード" candidates={candidates} cardOf={cardOf} picked={picked} mayDecline mayRewind mayCancel handlers={handlers} sent={sent} makerCatalog={{}} />
  )

  it('カードを押すと選びかけにし、選びかけをもう一度押すと外す', () => {
    const handlers = handlersOf()
    const { container } = render(pickerOf(handlers, 1))

    fireEvent.click(container.querySelector('[data-card-id="card-1"]')!)
    fireEvent.click(container.querySelector('[data-card-id="card-2"]')!)

    expect(handlers.onPick).toHaveBeenNthCalledWith(1, 0)
    expect(handlers.onPick).toHaveBeenNthCalledWith(2, undefined)
  })

  it('答えを送った後は、二度押しを止めて、すべて押せなくして「通信中…」を表示する', async () => {
    const handlers = handlersOf()
    const { container } = render(pickerOf(handlers, 0))
    const confirm = buttonOf(container, 'これに決める')

    fireEvent.click(confirm)
    fireEvent.click(confirm)
    fireEvent.click(buttonOf(container, '選ばない'))
    fireEvent.click(container.querySelector('[data-card-id="card-2"]')!)

    expect(handlers.onConfirm).toHaveBeenCalledTimes(1)
    expect(handlers.onDecline).not.toHaveBeenCalled()
    expect(handlers.onPick).not.toHaveBeenCalled()
    await waitFor(() => expect(container.querySelector('.picker__sending')?.textContent).toBe('通信中…'))
    expect([...container.querySelectorAll('button')].every((each) => each.disabled)).toBe(true)
    expect(container.querySelector('[data-card-id="card-2"]')?.getAttribute('aria-disabled')).toBe('true')
    expect(container.querySelector('[data-card-id="card-2"]')?.getAttribute('aria-label')).not.toContain('（押せます）')
  })

  it('送った後の描き直しでは、最初から押せない', () => {
    const { container } = render(pickerOf(handlersOf(), 0, true))

    expect(container.querySelector('.picker__sending')?.textContent).toBe('通信中…')
    expect([...container.querySelectorAll('button')].every((each) => each.disabled)).toBe(true)
  })

  it('能力の候補は呼び名の札にし、裏向きの候補は裏面と何番目かの読み上げにする', () => {
    const { container } = render(
      <ChoosePicker
        asking="解決する能力"
        candidates={[
          { index: 0, candidate: { kind: '能力', source: 'card-1' } },
          { index: 1, candidate: { kind: '見えていない', at: { player: '先攻', zone: 'スマッシュゾーン', index: 0 } } },
        ]}
        cardOf={cardOf}
        picked={0}
        mayDecline={false}
        mayRewind={false}
        mayCancel={false}
        handlers={handlersOf()}
        abilityLabels={['テスト・一の能力']}
        makerCatalog={{}}
      />,
    )

    const ability = container.querySelector('.picker__ability--選択中')
    expect(ability?.textContent).toBe('テスト・一の能力')
    expect(ability?.getAttribute('data-card-id')).toBe('card-1')
    expect(ability?.getAttribute('aria-label')).toBe('テスト・一の能力（選択中）')
    expect(container.querySelector('.card--back > .card__face')).not.toBeNull()
    expect(container.querySelector('.card--back')?.getAttribute('aria-label')).toBe('2 番目（裏向き）（押せます）')
  })

  it('取り出して別の要素に置いた後も、送ると「通信中…」を表示する', async () => {
    const parent = document.createElement('div')
    parent.append(renderDetachedElement(pickerOf(handlersOf(), 0)))
    const picker = parent.firstElementChild!

    buttonOf(parent, 'これに決める').click()

    await waitFor(() => expect(picker.querySelector('.picker__sending')?.textContent).toBe('通信中…'))
    expect(picker.parentElement).toBe(parent)
  })
})

describe('払う一覧', () => {
  afterEach(cleanup)

  it('払う候補を押すと 1 回だけ払い、候補でないカードは詳細を表示するだけにする', () => {
    const onCard = vi.fn()
    const onShow = vi.fn()
    const { container } = render(
      <ChooseZoneList
        zones={[{ zone: 'エネルギーゾーン', count: 2, cards }]}
        whose="自分"
        picking={{ pickable: ['card-1'], picked: undefined, onCard }}
        handlers={{ onClose: () => undefined }}
        phone={{ shown: undefined, onShow }}
        makerCatalog={{}}
      />,
    )

    fireEvent.click(container.querySelector('[data-card-id="card-2"]')!)
    fireEvent.click(container.querySelector('[data-card-id="card-1"]')!)
    fireEvent.click(container.querySelector('[data-card-id="card-1"]')!)

    expect(onShow).toHaveBeenNthCalledWith(1, 'card-2', true)
    expect(onCard).toHaveBeenCalledTimes(1)
  })

  it('払った後は、ほかの押す先も止めて、「通信中…」を表示して押せなくする', async () => {
    const onCard = vi.fn()
    const onClose = vi.fn()
    const onCancel = vi.fn()
    const { container } = render(
      <ChooseZoneList
        zones={[{ zone: 'エネルギーゾーン', count: 2, cards }]}
        whose="自分"
        picking={{ pickable: ['card-1', 'card-2'], picked: undefined, onCard }}
        handlers={{ onClose, onCancel }}
        phone={{ shown: undefined, onShow: () => undefined }}
        makerCatalog={{}}
      />,
    )

    fireEvent.click(container.querySelector('[data-card-id="card-1"]')!)
    fireEvent.click(container.querySelector('[data-card-id="card-2"]')!)
    fireEvent.click(buttonOf(container, 'この行動をやめる'))
    fireEvent.click(buttonOf(container, '閉じる'))

    expect(onCard.mock.calls).toEqual([['card-1']])
    expect(onCancel).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    await waitFor(() => expect(container.querySelector('.picker__sending')?.textContent).toBe('通信中…'))
    expect([...container.querySelectorAll('button')].every((each) => each.disabled)).toBe(true)
  })
})

describe('「してもよい」のダイアログ', () => {
  afterEach(cleanup)

  it('「はい」「いいえ」の答えを 1 回だけ渡す', () => {
    const onAnswer = vi.fn()
    const { container } = render(
      <MayDialog
        view={{ heading: '確認', lead: '手札に加えますか？', mayRewind: false, mayCancel: false, target: undefined }}
        handlers={{ onAnswer, onRewind: () => undefined, onCancel: () => undefined }}
        makerCatalog={{}}
      />,
    )

    fireEvent.click(buttonOf(container, 'いいえ'))
    fireEvent.click(buttonOf(container, 'はい'))

    expect(onAnswer.mock.calls).toEqual([[false]])
  })

  it('答えた後は、「通信中…」を表示して、すべてのボタンを押せなくする', async () => {
    const onRewind = vi.fn()
    const onCancel = vi.fn()
    const { container } = render(
      <MayDialog
        view={{ heading: '確認', lead: '手札に加えますか？', mayRewind: true, mayCancel: true, target: undefined }}
        handlers={{ onAnswer: () => undefined, onRewind, onCancel }}
        makerCatalog={{}}
      />,
    )

    fireEvent.click(buttonOf(container, 'はい'))
    fireEvent.click(buttonOf(container, 'ひとつ戻る'))
    fireEvent.click(buttonOf(container, 'この行動をやめる'))

    expect(onRewind).not.toHaveBeenCalled()
    expect(onCancel).not.toHaveBeenCalled()
    await waitFor(() => expect(container.querySelector('.picker__sending')?.textContent).toBe('通信中…'))
    expect([...container.querySelectorAll('button')].every((each) => each.disabled)).toBe(true)
  })
})

describe('N 枚をまとめて選ぶ一覧', () => {
  afterEach(cleanup)

  const seriesOf = (handlers: SeriesPickerHandlers, sendingFromStart: boolean) => (
    <SeriesPicker
      asking="捨てるカード"
      candidates={candidates}
      cardOf={cardOf}
      marked={['card-1', 'card-2']}
      count={2}
      mayRewind
      mayCancel
      handlers={handlers}
      sendingFromStart={sendingFromStart}
      makerCatalog={{}}
    />
  )
  const seriesHandlersOf = (): SeriesPickerHandlers => ({ onToggle: vi.fn(), onConfirm: vi.fn(), onRewind: vi.fn(), onCancel: vi.fn() })

  it('「これに決める」を 1 回だけ渡し、送った後は「通信中…」を表示して押せなくする', async () => {
    const handlers = seriesHandlersOf()
    const { container } = render(seriesOf(handlers, false))

    fireEvent.click(buttonOf(container, 'これに決める'))
    fireEvent.click(buttonOf(container, 'これに決める'))
    fireEvent.click(container.querySelector('[data-card-id="card-1"]')!)

    expect(handlers.onConfirm).toHaveBeenCalledTimes(1)
    expect(handlers.onToggle).not.toHaveBeenCalled()
    await waitFor(() => expect(container.querySelector('.picker__sending')?.textContent).toBe('通信中…'))
    expect([...container.querySelectorAll('button')].every((each) => each.disabled)).toBe(true)
  })

  it('続きを自動で送っている間は、最初から「通信中…」を表示して押せない', () => {
    const handlers = seriesHandlersOf()
    const { container } = render(seriesOf(handlers, true))

    fireEvent.click(container.querySelector('[data-card-id="card-1"]')!)

    expect(handlers.onToggle).not.toHaveBeenCalled()
    expect(container.querySelector('.picker__sending')?.textContent).toBe('通信中…')
    expect([...container.querySelectorAll('button')].every((each) => each.disabled)).toBe(true)
  })
})

describe('見せる一覧', () => {
  afterEach(cleanup)

  it('「これに決める」を 1 回だけ渡し、送った後は「通信中…」を表示して押せなくする', async () => {
    const handlers = handlersOf()
    const { container } = render(
      <ShownPicker
        title="山札の上から 2 枚"
        asking="手札に加えるカード"
        shown={cards.map((card, at) => ({ card, candidate: at }))}
        confirmIndex={undefined}
        picked={0}
        mayDecline
        mayRewind={false}
        mayCancel={false}
        handlers={handlers}
        makerCatalog={{}}
      />,
    )

    fireEvent.click(buttonOf(container, 'これに決める'))
    fireEvent.click(buttonOf(container, 'これに決める'))
    fireEvent.click(buttonOf(container, '選ばない'))
    fireEvent.click(container.querySelector('[data-card-id="card-2"]')!)

    expect(handlers.onConfirm).toHaveBeenCalledTimes(1)
    expect(handlers.onDecline).not.toHaveBeenCalled()
    expect(handlers.onPick).not.toHaveBeenCalled()
    await waitFor(() => expect(container.querySelector('.picker__sending')?.textContent).toBe('通信中…'))
    expect([...container.querySelectorAll('button')].every((each) => each.disabled)).toBe(true)
  })
})

// @vitest-environment happy-dom
import { defineUnit, faceOf } from '@revolution/engine'
import type { WirePoolCard } from '@revolution/engine'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LevelBadge, LEVEL_ICON_URL, PoolCardFace } from './card-face.js'
import { autoLabelsOf, cardDetailOf, deckRows, levelBreakdownOf, poolRows, starTotalOf, typeCountsOf, withCard } from './deck-builder.js'
import type { DeckDraft } from './deck-builder.js'
import { DeckEditor } from './deck-editor.js'
import type { DeckEditorHandlers, DeckEditorView } from './deck-editor.js'
import { settlePhoneFocus } from './phone-focus.js'
import { initialPhone } from './phone.js'
import type { PhoneControl } from './phone.js'
import { emptyFilter, filterChoicesOf, filterPool } from './pool-filter.js'
import { removeScreen, showScreen } from './screen-root.js'
import { commitComposition, composeText, renderDetachedElement } from './test-support.js'

// デッキ構築の部品（ADR-0028・ADR-0078）。要素が描き直しをまたいで残ることを確認する。

const card = (index: number): WirePoolCard => ({
  key: `見本-${index}`,
  face: faceOf(defineUnit({ name: `見本${index}`, level: (index % 3) + 1, bp: 1000, sp: 500, colors: ['赤'] })),
  expansions: [],
})

const pool: readonly WirePoolCard[] = Array.from({ length: 40 }, (_, index) => card(index))

const emptyDraft: DeckDraft = { deck: undefined, name: '見本のデッキ', description: '', cards: ['見本-0'] }

function viewOf(changed: Partial<DeckEditorView> = {}, draft: DeckDraft = emptyDraft): DeckEditorView {
  const filter = changed.filter ?? emptyFilter()

  return {
    name: draft.name,
    editingName: undefined,
    saved: false,
    description: draft.description,
    count: draft.cards.length,
    unsaved: true,
    savable: true,
    check: { kind: '確かめている' },
    pool: poolRows(filterPool(pool, filter), draft),
    poolTotal: pool.length,
    poolView: 'カード',
    poolShown: 24,
    filter,
    filterChoices: filterChoicesOf(pool),
    filterOpen: false,
    openFolds: new Set(),
    detailOpen: true,
    deck: deckRows(pool, draft),
    detail: (key) => cardDetailOf(pool, key),
    pinned: undefined,
    restrictions: [],
    rules: { format: undefined, restriction: undefined },
    refusal: undefined,
    labels: autoLabelsOf(pool, draft, undefined),
    levelBars: levelBreakdownOf(pool, draft),
    typeCounts: typeCountsOf(pool, draft),
    starTotal: starTotalOf(pool, draft),
    modal: undefined,
    phone: undefined,
    ...changed,
  }
}

const handlers = new Proxy({}, { get: () => () => {} }) as DeckEditorHandlers

/** 作成されて、まだ止められていない見張り。 */
let watching: Set<object>

beforeEach(() => {
  watching = new Set()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe(): void {
        watching.add(this)
      }
      disconnect(): void {
        watching.delete(this)
      }
    },
  )
})

let root: HTMLElement

afterEach(() => {
  removeScreen(root)
  root.remove()
  vi.unstubAllGlobals()
})

function mountEditor() {
  root = document.createElement('div')
  document.body.append(root)

  return (view: DeckEditorView): void =>
    showScreen(root, { kind: '画面', component: <DeckEditor view={view} handlers={handlers} makerCatalog={{}} expansionCodes={{}} /> })
}

const itemOf = (name: string): HTMLElement => root.querySelector<HTMLElement>(`.pool__item .card[aria-label^="${name}（"]`)!.parentElement!
const countOf = (item: HTMLElement): string => item.querySelector('.counter__count')!.textContent!

describe('デッキ構築の部品', () => {
  it('枚数が増減しても、カードの要素は同じままで、枚数の表示だけが変化する', () => {
    const draw = mountEditor()
    draw(viewOf())
    const item = itemOf('見本1')
    const face = item.querySelector('.card__face')!
    expect(countOf(item)).toBe('×0')

    draw(viewOf({}, withCard(emptyDraft, '見本-1')))

    expect(itemOf('見本1')).toBe(item)
    expect(item.querySelector('.card__face')).toBe(face)
    expect(countOf(item)).toBe('×1')
    expect(item.classList.contains('pool__item--入っている')).toBe(true)
  })

  it('絞り込みを変更しても、残るカードの要素は同じままである', () => {
    const draw = mountEditor()
    draw(viewOf())
    const item = itemOf('見本1')

    draw(viewOf({ filter: { ...emptyFilter(), text: '見本1' } }))

    expect(root.querySelectorAll('.pool__item').length).toBeLessThan(24)
    expect(itemOf('見本1')).toBe(item)
  })

  it('一覧の枠のスクロール位置は、描き直しても変化しない', () => {
    const draw = mountEditor()
    draw(viewOf())
    const scroller = root.querySelector<HTMLElement>('.pool')!
    scroller.scrollTop = 300

    draw(viewOf({ poolShown: 40 }, withCard(emptyDraft, '見本-1')))

    expect(root.querySelector('.pool')).toBe(scroller)
    expect(scroller.scrollTop).toBe(300)
  })

  it.each([
    ['枚数を増やすボタン', '.pool__item .counter button:last-of-type'],
    ['絞り込みの文字の入力欄', '.panel--filter input[type="search"]'],
    ['数の入力欄', '.filter__number'],
    ['表示の形のボタン', '.viewswitch button'],
  ])('フォーカスした%sは、描き直してもフォーカスを持ち続ける', (_, selector) => {
    const draw = mountEditor()
    draw(viewOf({ filterOpen: true }))
    const node = root.querySelector<HTMLElement>(selector)!
    node.focus()

    draw(viewOf({ filterOpen: true }, withCard(emptyDraft, '見本-1')))

    expect(document.activeElement).toBe(node)
  })

  it('スマートフォンのシートで抜ききると、フォーカスは「1 枚抜く」から「1 枚入れる」へ移る', () => {
    const draw = mountEditor()
    const phone: PhoneControl = { state: { ...initialPhone(), sheetCard: '見本-0' }, send: () => {}, settle: () => {} }
    draw(viewOf({ phone }))
    const [minus, plus] = root.querySelectorAll<HTMLButtonElement>('.phone-sheet__counter button')
    minus!.focus()

    draw(viewOf({ phone }, { ...emptyDraft, cards: [] }))

    expect(minus!.disabled).toBe(true)
    expect(document.activeElement).toBe(plus)
  })

  // ADR-0028。happy-dom は `:hover` を扱えないので、カーソルがある要素は `matches` を差し替えて表す。
  // 本物のカーソルでの確認は `browser-tests/redraw.spec.ts` にある。
  const detailName = (): string => root.querySelector('.panel--detail .detail')!.textContent!

  it('カード表示で、カーソルがカードの枠にある間は、枚数を増やして描き直しても詳細の仮の表示が続く', async () => {
    const draw = mountEditor()
    draw(viewOf())
    const item = itemOf('見本1')
    item.dispatchEvent(new MouseEvent('mouseenter'))
    await vi.waitFor(() => expect(detailName()).toContain('見本1'))
    const matches = item.matches.bind(item)
    vi.spyOn(item, 'matches').mockImplementation((selector) => selector === ':hover' || matches(selector))

    draw(viewOf({}, withCard(emptyDraft, '見本-1')))
    await Promise.resolve()

    expect(detailName()).toContain('見本1')
  })

  it('カード表示で、面にフォーカスした後に同じカードの「＋」へ移って描き直しても、詳細の仮の表示が続き、外へ移ると消える', async () => {
    const draw = mountEditor()
    draw(viewOf())
    const item = itemOf('見本1')
    item.querySelector<HTMLElement>('.card')!.focus()
    await vi.waitFor(() => expect(detailName()).toContain('見本1'))
    item.querySelector<HTMLElement>('.counter button:last-of-type')!.focus()

    draw(viewOf({}, withCard(emptyDraft, '見本-1')))
    await Promise.resolve()
    expect(detailName()).toContain('見本1')

    root.querySelector<HTMLElement>('.viewswitch button')!.focus()
    draw(viewOf())
    await vi.waitFor(() => expect(detailName()).not.toContain('見本1'))
  })

  it.each([
    ['カード一覧', '.pool .cardrow'],
    ['デッキの列', '.decklist .cardrow'],
  ])('%sの 1 行表示で、名前を押してから外し、同じ行の枚数のボタンを押して描き直しても、詳細の仮の表示が続く', async (_, selector) => {
    const draw = mountEditor()
    const rows = { poolView: '一覧' } as const
    draw(viewOf(rows))
    const line = [...root.querySelectorAll<HTMLElement>(selector)].find((each) => each.querySelector('.cardrow__name')!.textContent === '見本0')!
    // 名前を押すとフォーカスが当たってピン留めされ、もう一度押すと外れる。
    line.querySelector<HTMLElement>('.cardrow__name')!.focus()
    draw(viewOf({ ...rows, pinned: '見本-0' }))
    draw(viewOf(rows))
    line.querySelector<HTMLElement>('.counter button:last-of-type')!.focus()

    draw(viewOf(rows, withCard(emptyDraft, '見本-0')))
    await Promise.resolve()

    expect(detailName()).toContain('見本0')
  })

  // ADR-0034。要素が描き直しをまたいで残るので、操作できなくした指定は、閉じた後に外す必要がある。
  it('スマートフォンのシートを閉じて描き直すと、残っている要素は操作できる状態に戻る', () => {
    const draw = mountEditor()
    const phoneOf = (sheetCard: string | undefined): PhoneControl => ({ state: { ...initialPhone(), sheetCard }, send: () => {}, settle: () => {} })
    const behind = () => [root.querySelector<HTMLElement>('.topbar')!, root.querySelector<HTMLElement>('.columns')!]
    draw(viewOf({ phone: phoneOf('見本-0') }))
    settlePhoneFocus(root, { kind: 'シートの中へ' })
    const [topbar, columns] = behind()
    expect([topbar!.inert, columns!.inert]).toEqual([true, true])

    draw(viewOf({ phone: phoneOf(undefined) }))
    settlePhoneFocus(root, undefined)

    expect(behind()[0]).toBe(topbar)
    expect(behind()[1]).toBe(columns)
    expect([topbar!.inert, columns!.inert]).toEqual([false, false])
  })

  it('デッキの名前を日本語入力で変換している間は、状態が古いまま描き直されても文字が残る', () => {
    const onEditName = vi.fn()
    const given = new Proxy({}, { get: (_, key) => (key === 'onEditName' ? onEditName : () => {}) }) as DeckEditorHandlers
    root = document.createElement('div')
    document.body.append(root)
    const draw = (view: DeckEditorView): void =>
      showScreen(root, { kind: '画面', component: <DeckEditor view={view} handlers={given} makerCatalog={{}} expansionCodes={{}} /> })
    draw(viewOf({ editingName: '見本のデッキ' }))
    const input = root.querySelector<HTMLInputElement>('input[aria-label="デッキの名前"]')!

    composeText(input, 'でっき')
    draw(viewOf({ editingName: '見本のデッキ' }))

    expect(root.querySelector('input[aria-label="デッキの名前"]')).toBe(input)
    expect(input.value).toBe('でっき')

    commitComposition(input, 'デッキ')
    draw(viewOf({ editingName: 'デッキ' }))

    expect(onEditName).toHaveBeenLastCalledWith('デッキ')
    expect(input.value).toBe('デッキ')
  })

  it('デッキの解説を日本語入力で変換している間は、状態が古いまま描き直されても文字が残る', () => {
    const onDescription = vi.fn()
    const given = new Proxy({}, { get: (_, key) => (key === 'onDescription' ? onDescription : () => {}) }) as DeckEditorHandlers
    root = document.createElement('div')
    document.body.append(root)
    const draw = (view: DeckEditorView): void =>
      showScreen(root, { kind: '画面', component: <DeckEditor view={view} handlers={given} makerCatalog={{}} expansionCodes={{}} /> })
    draw(viewOf({ modal: '解説' }))
    const textarea = root.querySelector<HTMLTextAreaElement>('.confirm textarea')!

    composeText(textarea, 'かいせつ')
    draw(viewOf({ modal: '解説' }))

    expect(root.querySelector('.confirm textarea')).toBe(textarea)
    expect(textarea.value).toBe('かいせつ')

    commitComposition(textarea, '解説')
    draw(viewOf({ modal: '解説', description: '解説' }))

    expect(onDescription).toHaveBeenLastCalledWith('解説')
    expect(textarea.value).toBe('解説')
  })

  it('カードの絞り込みの欄を日本語入力で変換している間は、絞り込まず、描き直されても文字が残り、確定してから絞り込む', () => {
    const onFilter = vi.fn()
    const given = new Proxy({}, { get: (_, key) => (key === 'onFilter' ? onFilter : () => {}) }) as DeckEditorHandlers
    root = document.createElement('div')
    document.body.append(root)
    const draw = (view: DeckEditorView): void =>
      showScreen(root, { kind: '画面', component: <DeckEditor view={view} handlers={given} makerCatalog={{}} expansionCodes={{}} /> })
    draw(viewOf())
    const search = root.querySelector<HTMLInputElement>('input[aria-label="名前・テキストで探す"]')!

    composeText(search, 'けん')
    draw(viewOf())

    expect(root.querySelector('input[aria-label="名前・テキストで探す"]')).toBe(search)
    expect(search.value).toBe('けん')
    expect(onFilter).not.toHaveBeenCalled()

    commitComposition(search, '見本')

    expect(onFilter).toHaveBeenCalledTimes(1)
    expect(onFilter).toHaveBeenCalledWith({ ...emptyFilter(), text: '見本' })
    draw(viewOf({ filter: { ...emptyFilter(), text: '見本' } }))
    expect(search.value).toBe('見本')
  })

  it('続きの見張りは、描き直しを繰り返しても 1 つだけで、画面を閉じると止まる', () => {
    const draw = mountEditor()
    draw(viewOf())
    draw(viewOf({}, withCard(emptyDraft, '見本-1')))
    draw(viewOf())
    expect(watching.size).toBe(1)

    showScreen(root, { kind: '一行', text: '次の画面' })

    expect(watching.size).toBe(0)
  })

  it('続きが無くなったら、見張りを止める', () => {
    const draw = mountEditor()
    draw(viewOf())

    draw(viewOf({ poolShown: 40 }))

    expect(watching.size).toBe(0)
  })
})

describe('レベルの表示の部品', () => {
  const colors = ['赤'] as const
  const inside = `<img src="${LEVEL_ICON_URL['赤']}" alt=""><span class="">3</span>`

  it('1 行表示のバッジは、読み上げの名前を持つ', () => {
    const badge = renderDetachedElement(<LevelBadge colors={colors} level={3} spoken />)

    // 属性の値は、書き出すと文字参照になることがあるので、要素どうしで比べる。
    const expected = document.createElement('div')
    expected.innerHTML = `<span class="card__level" role="img" aria-label="レベル 3">${inside}</span>`
    expect(badge.outerHTML).toBe(expected.innerHTML)
  })

  it('面の中のレベルは、読み上げの名前を持たない', () => {
    const face = faceOf(defineUnit({ name: '見本', level: 3, bp: 1000, sp: 500, colors: [...colors] }))
    const node = renderDetachedElement(<PoolCardFace face={face} makerCatalog={{}} />)

    const expected = document.createElement('div')
    expected.innerHTML = `<span class="card__level">${inside}</span>`
    expect(node.querySelector('.card__level')!.outerHTML).toBe(expected.innerHTML)
  })
})

import type { MakerCatalog } from '@revolution/engine'

import { FOCUS_KEY_ATTRIBUTE, REGION_ATTRIBUTE, type Region, wireBoardKeyboard } from './board-keyboard.js'
import { highlightedSquares } from './area-highlight.js'
import { BoardCard } from './board-card.js'
import { hasPressable, isPickable } from './board-picking.js'
import type { BoardPicking, PickableSquare } from './board-picking.js'
import { CardDetailParts } from './card-detail.js'
import { LEVEL_ICON_URL } from './card-face.js'
import { Flavor } from './card-notes.js'
import type { FaceOptions } from './card-face.js'
import { cardTextParagraphs } from './card-text.js'
import { renderDetachedElement, renderDetachedElements } from './detached-render.js'
import { AreaSheet, AskDialog } from './duel-dialogs.js'
import type { AreaSheetHandlers, AskHandlers } from './duel-dialogs.js'
import { DuelOverlay } from './duel-overlay.js'
import { ChooseZoneList, ChoosePicker, MayDialog, SeriesPicker, ShownPicker, ViewPile } from './duel-pickers.js'
import type { ChooseZoneHandlers, ChoosePickerHandlers, MayHandlers, PhoneListOptions, PhoneViewList, SeriesPickerHandlers } from './duel-pickers.js'
import { KEEP_FOCUS } from './keep-attributes.js'
import { markPhoneSheet, PhoneBackdrop, PhoneClose, PhoneOpen } from './phone-parts.js'
import { keywordsElement } from './granted-keyword.js'
import type { AreaPointerStore } from './area-highlight.js'
import type {
  Area,
  CardId,
  ChoiceAnswer,
  Color,
  LegalAction,
  Player,
  PublicShare,
  PublicShareCard,
  Square,
  WireCandidate,
  WireCardFace,
  WireCardPosition,
} from '@revolution/engine'
import { h } from 'preact'
import cardBackMini from './assets/card-back-mini.svg'
import { printedDetailsOf } from './deck-builder.js'
import type { ActionView, AimKind, AskOption, AskView, ChoiceView, MayView, PickView } from './input-model.js'
import { zoneTally } from './zone-tally.js'
import type { TallySymbol, TallyZone } from './zone-tally.js'
import type { DuelSheet, PhoneControl } from './phone.js'
import { peekGuide, peekStats } from './phone-peek.js'
import type { PeekPlace } from './phone-peek.js'
import type { CopyState, PublicCardSection } from './recipe.js'
import type {
  AbilityView,
  BattleView,
  BoardView,
  CardView,
  Overlay,
  PhaseView,
  ResultView,
  SideView,
  ShownCardView,
  SmashJudgmentView,
  SquareView,
  ZoneView,
} from './view-model.js'
import {
  primaryColorOf,
  zoneOf,
} from './view-model.js'

/**
 * 画面に出す値（`view-model.ts`）を DOM にする。
 *
 * ここに判断を置かない。 何を出すかはビューモデルがすでに決めていて、ここは要素を作って
 * 並べるだけである。テストがあるのはビューモデルまでで、この層は薄く保つ（#14）。
 *
 * 対戦画面のカードの詳細（`detailElement`）だけは例外で、乗せた・フォーカスしたカードを
 * 覚えておくという状態を持つ（ADR-0027）。盤面の外枠を組み立てるたびに作り直すので、
 * ビューモデルに状態を持たせる必要は無い。
 */

let makerCatalog: MakerCatalog = {}

// 部品のファイルに移した型の再エクスポート。橋渡しと一緒に、対戦画面を部品へ移すプルリクエストで消す（ADR-0078）。
export type { BoardPicking, PickableSquare } from './board-picking.js'
export type { AreaSheetHandlers, AskHandlers } from './duel-dialogs.js'
export type { ChooseZoneHandlers, ChoosePickerHandlers, MayHandlers, PhoneListOptions, PhoneViewList, SeriesPickerHandlers } from './duel-pickers.js'

export function configureCardMetadata(makers: MakerCatalog): void {
  makerCatalog = makers
}


function element(tag: string, className: string, text?: string): HTMLElement {
  const node = document.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text

  return node
}

/**
 * カードを選んでいる間の「押せるもの」の目印。押されたものがこれらの中にあれば、選びかけを外さない。
 *
 * 中身は ADR-0031 の「押せるもの」の一覧と 1 対 1 で対応する。どれが押せるかはここで決めず、
 * 描いた側の目印に頼る——押せるかどうかを 2 か所で決めない（ADR-0010、`input-model.ts` の
 * `choicePicking` と同じ考え方）。
 */
const KEEPS_PICKING = [
  'button', // ボタン
  '[role="button"]', // ボタンのように振る舞うもの全般（捨札・リムーブの束を開くもの、山札、トラップゾーン）
  '.card--押せる', // 押せるカード
  '.square--置き先', // 光っている行き先（スクエア）
  '.zone--置き先', // 光っている行き先（自分のトラップゾーン）
  '.pile--押せる', // 押せる山札
  '.picker', // カードの一覧（捨札・リムーブを見る一覧と、効果で選ぶ一覧）
  '.dialog', // 手を聞くダイアログ
  '.duel__right', // 右の列（カードの詳細）
  '.peek', // スマートフォンで、行き先を選んでいる間の帯（案内の文やカードの絵を押しても、選びかけを外さない）
  '.phone-sheet--open', // スマートフォンで開いているシート（操作パネル・ログ）
  '.phone-sheet-backdrop', // 同じシートの外の暗い背面（押すとシートを閉じる）
].join(', ')

/** 押されたものが、カードを選んでいる間の「押せるもの」か。そうなら選びかけを外さない。 */
function keepsPicking(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(KEEPS_PICKING) !== null
}

/** そのスクエアが押せるなら、その 1 つ。押せなければ `undefined`。 */
function pickableAt(picking: BoardPicking | undefined, square: Square): PickableSquare | undefined {
  return picking?.squares?.find((each) => each.square.row === square.row && each.square.column === square.column)
}

/** 区画の目印を付ける（`board-keyboard.ts`）。 */
function inRegion<T extends HTMLElement>(node: T, region: Region): T {
  node.dataset[REGION_ATTRIBUTE] = region

  return node
}

/* ---------- SVG の要素 ---------- */

const SVG_NS = 'http://www.w3.org/2000/svg'

function svgElement(tag: string, attributes: Readonly<Record<string, string>>): SVGElement {
  const node = document.createElementNS(SVG_NS, tag)
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value)

  return node
}

/* ---------- カードの面（ADR-0027） ---------- */

/** 盤面のカード 1 枚（`BoardCard`）の橋渡し。対戦画面を部品へ移すプルリクエストで消す（ADR-0078）。 */
function cardElement(card: CardView, picking?: BoardPicking, options: FaceOptions = {}): HTMLElement {
  return renderDetachedElement(h(BoardCard, { card, makerCatalog, picking, options }))
}

/** 裏面（山札の見せ方）。 */
function backCardElement(): HTMLElement {
  const node = element('div', 'card card--back')
  node.append(element('div', 'card__face'))

  return node
}

/**
 * 中のカードから選ぶ（コストなど）ゾーン。選べるカードがあるあいだ、枠ごと目立たせ、盤面のほかを
 * 暗くする。重ねて小さく並べるので、カードの縁の光だけだと、どこを見ればよいか分かりにくい。
 */
const CHOOSING_ZONES = ['エネルギーゾーン', 'スマッシュゾーン'] as const
type ChoosingZone = (typeof CHOOSING_ZONES)[number]

function isChoosingZone(zone: ZoneView['zone']): zone is ChoosingZone {
  return (CHOOSING_ZONES as readonly string[]).includes(zone)
}

/** そのゾーンの中のカードから選ぶか。どのカードが押せるかはここで決めず、カードの側と同じ `isPickable` で引く。 */
export function choosesFrom(zone: ZoneView, picking: BoardPicking | undefined): boolean {
  return isChoosingZone(zone.zone) && zone.cards.some((card) => isPickable(card, picking))
}

/**
 * 強調した枠の上端に付ける札。どこから選ぶかを文字で言い、行動をやめるボタンを枠のすぐ近くに置く
 * （盤面を暗くしても押せる）。やめられない場面ではボタンを出さない。
 *
 * スマートフォンでは、やめる口は開いた一覧の下に置く（ADR-0034）ので、文字だけにする。
 */
function choosingTabElement(picking: BoardPicking | undefined, withCancel = true): HTMLElement {
  const tab = element('div', 'choosing-tab')
  tab.append(element('span', 'choosing-tab__label', 'ここから選択'))
  if (withCancel && picking?.onCancelChoice !== undefined) tab.append(button('この行動をやめる', picking.onCancelChoice))

  return tab
}

/**
 * エネルギー・スマッシュの印 1 つ（スマートフォン、ADR-0034）。エネルギーはその色のレベルアイコン、
 * スマッシュはカードの裏面を小さくしたもの。フリーズの印は、白で縁取った太い赤い × を重ねる
 * （縁取りは、赤のアイコンに重なっても埋もれないようにするため）。
 */
function zoneSymbolElement(symbol: TallySymbol, frozen: boolean): HTMLElement {
  const node = element('span', 'zone__symbol')
  const icon = document.createElement('img')
  icon.alt = ''
  icon.src = symbol === '裏' ? cardBackMini : LEVEL_ICON_URL[symbol]
  node.append(icon)

  if (frozen) {
    const cross = svgElement('svg', { class: 'zone__cross', viewBox: '0 0 24 24', 'aria-hidden': 'true' })
    const line = { d: 'M5 5 19 19M19 5 5 19', fill: 'none', 'stroke-linecap': 'round' }
    cross.append(
      svgElement('path', { ...line, stroke: '#fff', 'stroke-width': '7' }),
      svgElement('path', { ...line, stroke: '#e01818', 'stroke-width': '3.6' }),
    )
    node.append(cross)
  }

  return node
}

/**
 * エネルギー・スマッシュを、カードを並べずに押すボタンにする（スマートフォン、ADR-0034）。左端に名前と枚数を
 * 縦に積み、右に種類ごとの「印＋枚数」を置く（数え方は `zone-tally.ts`）。押すと中のカードを大きく並べた一覧を
 * 開く。読み上げの名前には、枚数とフリーズしている枚数、種類ごとの枚数を出す。
 */
function zoneSummaryElement(zone: ZoneView, name: TallyZone, onOpen: () => void): HTMLElement {
  const tally = zoneTally(name, zone.cards)
  const node = button('', onOpen)
  node.classList.add('phone-only', 'zone__summary')
  // 0 枚なら開いても見るものが無い。捨札・リムーブのつまみと同じく、押せない。
  node.toggleAttribute('disabled', zone.count === 0)
  node.setAttribute('aria-label', tally.label)
  const head = element('span', 'zone__summary-head')
  head.append(element('span', 'zone__summary-name', zone.zone.replace(/ゾーン$/, '')), element('strong', '', String(zone.count)))
  node.append(head)

  if (tally.kinds.length > 0) {
    const kinds = element('span', `zone__tally zone__tally--${name.replace(/ゾーン$/, '')}`)
    for (const kind of tally.kinds) {
      const each = element(
        'span',
        `zone__kind${kind.frozen ? ' zone__kind--フリーズ' : ''}${kind.count === 0 ? ' zone__kind--無し' : ''}`,
      )
      each.style.gridColumn = String(kind.column)
      each.style.gridRow = String(kind.row)
      each.append(zoneSymbolElement(kind.symbol, kind.frozen), element('b', '', String(kind.count)))
      kinds.append(each)
    }
    node.append(kinds)
  }

  return node
}

/** スマートフォンで、エネルギー・スマッシュのボタンを押したとき、そのゾーンの一覧を開く動き。 */
type ZoneOpener = (zone: ChoosingZone) => () => void

/**
 * 置き場の見出し。見た目は「ゾーン」を外した呼び名（「リムーブ（0）」）で、読み上げはゾーンの
 * 正式名のまま（「リムーブゾーン（0）」）にする（ADR-0027）。
 */
function zoneTitleElement(zone: ZoneView): HTMLElement {
  const title = element('h3', 'zone__title', zone.zone.replace(/ゾーン$/, ''))
  title.append(element('span', '', `（${zone.count}）`))
  title.setAttribute('aria-label', `${zone.zone}（${zone.count}）`)

  return title
}

/**
 * ゾーンを 1 つ描く。`framed` が偽のとき、ゾーン単独では強調しない（まとめて囲む枠が強調する）。
 */
function zoneElement(
  zone: ZoneView,
  picking?: BoardPicking,
  options: FaceOptions = {},
  framed = true,
  phoneOpener?: ZoneOpener,
): HTMLElement {
  const choosing = framed && choosesFrom(zone, picking)
  const node = element('section', `zone zone--${zone.zone}${choosing ? ' zone--候補あり' : ''}`)
  // スマートフォンでは、エネルギー・スマッシュはカードを並べずに、一覧を開くボタンにする（ADR-0034）。
  if (phoneOpener !== undefined && isChoosingZone(zone.zone)) {
    node.append(zoneSummaryElement(zone, zone.zone, phoneOpener(zone.zone)))
    if (choosing) node.append(choosingTabElement(picking, false))

    return node
  }
  node.append(zoneTitleElement(zone))

  const cards = element('div', 'zone__cards')
  if (zone.cards.length === 0) cards.append(element('div', 'zone__empty'))
  // 重ねて並べるゾーンは、枚数に応じて重なり幅を詰める（`style.css` の `--fit`）ので、枚数と
  // フリーズしている枚数を渡す。
  if (isChoosingZone(zone.zone)) {
    cards.style.setProperty('--n', String(zone.cards.length))
    cards.style.setProperty('--nf', String(zone.cards.filter((card) => card.orientation === 'フリーズ').length))
  }
  for (const card of zone.cards) cards.append(cardElement(card, picking, options))
  node.append(cards)
  if (choosing) node.append(choosingTabElement(picking))

  return node
}

/**
 * エネルギーとスマッシュを囲む枠。選べるカードがあるゾーンが両方なら（プランのコスト）、2 つを
 * 1 つの枠で囲んで強調する。片方だけなら（プレイ・移動・起動のコスト）、そのゾーンだけを囲む。
 */
function energyGroupElement(
  whose: '自分' | '相手',
  zones: readonly ZoneView[],
  picking?: BoardPicking,
  phoneOpener?: ZoneOpener,
): HTMLElement {
  const lit = zones.filter((zone) => choosesFrom(zone, picking))
  const together = lit.length > 1 && lit.length === zones.length
  const node = groupElement(
    whose,
    'エネルギーゾーン',
    zones.map((zone) => zoneElement(zone, picking, {}, !together, phoneOpener)),
  )
  // ボタンの名前は枚数の言い方だけなので、どちらのものかは枠の名前で伝える（ADR-0034）。
  if (phoneOpener !== undefined) {
    node.setAttribute('role', 'group')
    node.setAttribute('aria-label', `${whose}のエネルギー・スマッシュ`)
  }
  if (together) {
    node.classList.add('group--候補あり')
    node.append(choosingTabElement(picking, phoneOpener === undefined))
  }

  return node
}

/**
 * 自分のトラップゾーン。`トラップとしてプレイする` を行える間は、ここが行き先として光り、押すと
 * その手を行う（#249）。スクエアと同じく、押せることを色だけで区別させず、読み上げにも出す。
 */
function ownTrapZoneElement(zone: ZoneView, picking: BoardPicking | undefined): HTMLElement {
  const node = zoneElement(zone, picking)
  const lit = picking?.trapZone
  const onTrapZone = picking?.onTrapZone
  if (lit === undefined || onTrapZone === undefined) return node

  node.classList.add('zone--置き先')
  node.setAttribute('role', 'button')
  node.tabIndex = 0
  node.dataset[FOCUS_KEY_ATTRIBUTE] = 'trap:自分'
  node.setAttribute('aria-label', `自分のトラップゾーン（押せます: ${lit.label}）`)
  // 光るのは、トラップとしてプレイする手が届いている間だけで、その手はトラップゾーンが空の時にしか
  // 行えない（総合ルール 第2部 第20章 3-1）。ゾーンの中に押せるカードは無いので、カードの click との
  // 重なりは考えない。
  node.addEventListener('click', onTrapZone)
  node.addEventListener('keydown', (event) => {
    // 中のカードにフォーカスがある時の Enter は、そのカードのものである。
    if (event.target !== node || (event.key !== 'Enter' && event.key !== ' ')) return
    event.preventDefault()
    onTrapZone()
  })

  return node
}

/**
 * 束（捨札・リムーブ）。見せるのは一番上の 1 枚と枚数だけ（ADR-0027）。中身があれば押せ、
 * 押すと中身の一覧が開く（`duel-pickers.tsx` の `ViewPile`）。
 */
function pileZoneElement(zone: ZoneView, whose: '自分' | '相手', onOpen: (() => void) | undefined): HTMLElement {
  const node = element('section', `zone zone--${zone.zone}`)
  node.append(zoneTitleElement(zone))

  const cardsWrap = element('div', 'zone__cards')
  const pile = element('div', 'pile')
  const top = zone.cards[0]
  if (onOpen !== undefined && zone.count > 0) {
    pile.classList.add('pile--開ける')
    pile.setAttribute('role', 'button')
    pile.tabIndex = 0
    pile.dataset[FOCUS_KEY_ATTRIBUTE] = `pile:${whose}:${zone.zone}`
    pile.setAttribute('aria-label', `${zone.zone}の一覧を開く（${zone.count} 枚）`)
    pile.addEventListener('click', onOpen)
    pile.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      onOpen()
    })
  }
  pile.append(top !== undefined ? cardElement(top) : element('div', 'zone__empty'))
  if (zone.count > 0) pile.append(element('span', 'pile__count', String(zone.count)))
  cardsWrap.append(pile)
  node.append(cardsWrap)

  return node
}

/**
 * 山札。プランゾーンにカードがあれば、裏面のかわりにそのカードを表で見せる（ADR-0027）。
 * 有る・無しで山札の位置は動かさない。
 */
function deckZoneElement(
  deck: ZoneView,
  plan: CardView | undefined,
  picking: BoardPicking | undefined,
  own: boolean,
): HTMLElement {
  const node = element('section', 'zone zone--山札')
  const title = element('h3', 'zone__title', '山札')
  title.append(element('span', '', `（${deck.count}）`))
  node.append(title)

  const cardsWrap = element('div', 'zone__cards')
  const pile = element('div', 'pile')
  // プランゾーンにカードが無い間の山札は、押してプランを始められる（#249）。カードがあれば、
  // そのカードを押す（`cardElement`）。
  const pressable = own && plan === undefined && picking?.deck !== undefined && picking.onDeck !== undefined
  if (pressable) {
    const onDeck = picking.onDeck
    pile.classList.add('pile--押せる')
    pile.dataset[FOCUS_KEY_ATTRIBUTE] = `deck:${own ? '自分' : '相手'}`
    if (picking.deck?.picked === true) pile.classList.add('pile--選択中')
    pile.setAttribute('role', 'button')
    pile.tabIndex = 0
    pile.setAttribute('aria-label', `山札（${picking.deck?.picked === true ? '選択中' : '押せます'}）`)
    if (onDeck !== undefined) {
      pile.addEventListener('click', onDeck)
      pile.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        onDeck()
      })
    }
  }
  // プランゾーンのカードは公開情報だが、念のため見えている時だけ表で見せる。見えていなければ
  // 裏面のままにする（表に出せないものを表として描かない）。
  const hasCard = plan !== undefined || deck.count > 0
  if (plan !== undefined && plan.kind === '表') {
    pile.append(cardElement(plan, picking))
    pile.append(element('span', 'pile__plan', 'プラン（1）'))
    // プランのカードのキーワード能力は、カードの下に大きく並べる。枚数は上の見出しに出ている。
    const keywords = keywordsElement(plan.keywords, plan.grantedKeywords)
    if (keywords !== undefined) {
      keywords.classList.add('pile__keywords')
      pile.append(keywords)
    }
  } else if (hasCard) {
    pile.append(backCardElement())
  } else {
    pile.append(element('div', 'zone__empty'))
  }
  cardsWrap.append(pile)
  node.append(cardsWrap)

  return node
}

/** 置き場のまとまりを囲む枠。エネルギー・スマッシュ／捨札・リムーブをまとめる（ADR-0027）。 */
function groupElement(whose: '自分' | '相手', kind: string, children: readonly HTMLElement[]): HTMLElement {
  const node = element('div', `group group--${whose} group--${kind}`)
  for (const child of children) node.append(child)

  return node
}

function areaLabelElement(area: Area): HTMLElement {
  return element('div', `area-label area-label--${area}`, area)
}

/**
 * 中身を一覧で開ける置き場。捨札・リムーブは PC でも開ける。エネルギー・スマッシュは、スマートフォンだけが
 * 一覧で開く（PC は盤面でカードを並べて見せる、ADR-0034）。
 */
export type ListZone = '捨札' | 'リムーブゾーン' | 'エネルギーゾーン' | 'スマッシュゾーン'

/**
 * 画面の端の引き出しのつまみ（スマートフォン、ADR-0034）。その側の捨札とリムーブを、名前と枚数を書いた
 * ボタンにする。自分は右端、相手は左端で、縦の位置はそれぞれのエネルギーの段に合わせる（`phone-board.ts`）。
 * 0 枚なら押せない。並びは PC の盤面と同じ（相手はリムーブ・捨札、自分は捨札・リムーブ）。
 */
function drawerElement(side: SideView, onOpen: (zone: '捨札' | 'リムーブゾーン') => void): HTMLElement {
  const node = element('div', `phone-only drawer drawer--${side.whose}`)
  node.dataset.side = side.whose
  node.setAttribute('role', 'group')
  node.setAttribute('aria-label', `${side.whose}の捨札とリムーブ`)

  const zones: readonly ('捨札' | 'リムーブゾーン')[] = side.whose === '自分' ? ['捨札', 'リムーブゾーン'] : ['リムーブゾーン', '捨札']
  for (const name of zones) {
    const zone = zoneOf(side, name)
    const each = button('', () => onOpen(name))
    each.classList.add('drawer__knob')
    each.toggleAttribute('disabled', zone.count === 0)
    each.setAttribute('aria-label', `${side.whose}の${name}（${zone.count}）の一覧を開く`)
    each.append(element('span', '', name.replace(/ゾーン$/, '')), element('strong', '', String(zone.count)))
    node.append(each)
  }

  return node
}

/** バンク・誘発した能力。どちらも両者で共有する「解決を待つ能力」（ADR-0027）。 */
function waitingElement(title: string, abilities: readonly AbilityView[]): HTMLElement {
  const node = element('section', 'waiting')
  const heading = element('h3', 'waiting__title', title)
  heading.append(element('span', '', `（${abilities.length}）`))
  node.append(heading)

  if (abilities.length === 0) {
    node.append(element('p', 'waiting__none', 'なし'))
    return node
  }

  const list = element('ol', 'waiting__list')
  for (const ability of abilities) {
    list.append(element('li', `waiting--${ability.whose}`, `${ability.whose}: ${ability.source ?? '発生源なし'}`))
  }
  node.append(list)

  return node
}

/**
 * スクエア 1 つ。バトルが起きているスクエアには、上端にも「バトル中」の帯を出し、枠を
 * 赤く光らせる（ADR-0027）。
 */
function squareElement(
  square: SquareView,
  picking: BoardPicking | undefined,
  battle: BattleView | undefined,
  keyboard: boolean,
  areas: AreaHighlight | undefined,
): HTMLElement {
  const pickable = pickableAt(picking, square.square)
  const inBattle =
    battle !== undefined && battle.square.row === square.square.row && battle.square.column === square.square.column
  const wholeArea = pickable?.wholeArea === true
  const node = element(
    'div',
    `square square--${square.area}${pickable === undefined ? '' : ' square--置き先'}${wholeArea ? ' square--エリア選択' : ''}${inBattle ? ' square--バトル中' : ''}`,
  )
  if (inBattle) node.append(element('span', 'square__battle', 'バトル中'))
  // 押せることを色だけで区別させない。読み上げにも出す。
  const onSquare = picking?.onSquare
  if (keyboard) {
    // クリックモードのキーボードでは、ユニットごとではなくスクエアに手を置くので、そこにいる
    // ユニットの名前も添える。押せないスクエアも手を置ける先なので、押せないことも言う（ADR-0033）。
    const units = square.cards.map((card) => (card.kind === '表' ? `${card.controlledBy}の${card.name}` : '裏向きのカード'))
    const unitsPressable = square.cards.some((card) => isPickable(card, picking))
    const where =
      pickable !== undefined
        ? `（押せます: ${pickable.label}）`
        : unitsPressable
          ? '（押せます）'
          : hasPressable(picking)
            ? '（押せません）'
            : ''
    const inside = units.length === 0 ? '' : `：${units.join('、')}`
    node.setAttribute('aria-label', `${square.area} ${square.square.row}-${square.square.column}${inside}${where}`)
    node.tabIndex = 0
    node.setAttribute('role', 'group')
    if (pickable !== undefined && onSquare !== undefined) node.setAttribute('role', 'button')
  } else {
    const where = pickable === undefined ? '' : `（押せます: ${pickable.label}）`
    node.setAttribute('aria-label', `${square.area} ${square.square.row}-${square.square.column}${where}`)
    if (pickable !== undefined && onSquare !== undefined) node.tabIndex = 0
  }
  if (pickable !== undefined && onSquare !== undefined) {
    const picked = pickable.square
    node.addEventListener('click', () => onSquare(picked))
    if (wholeArea && areas !== undefined) areas.wire(node, picked)
  }
  for (const card of square.cards) node.append(cardElement(card, picking))

  return node
}

/** エリアごと選んでいる間、カーソルを載せた（またはフォーカスした）スクエアと同じエリアの 3 つに付ける class。 */
export const AREA_HIGHLIGHT = 'square--エリア強調'

/** 盤面 1 枚を描く間だけ持つ、エリアを選ぶスクエアの束ね役。 */
interface AreaHighlight {
  /** 押せるエリアのスクエアに、カーソル・フォーカスの出入りを聞かせる。 */
  readonly wire: (node: HTMLElement, square: Square) => void
  /** 覚えている位置から、強調する class を全スクエアに写す。 */
  readonly apply: () => void
}

/**
 * エリアを選んでいる間、カーソルを載せた（またはフォーカスした）スクエアと同じエリアの 3 つのスクエアを
 * まとめて強調する（ADR-0031）。行単位で選んでいることが、押す前に見えるようにするため。
 *
 * どのエリアを強調するかは `area-highlight.ts` が決める。ここは、出入りを覚え先へ渡し、結果を class に
 * 写すだけである。カーソルとフォーカスの位置は要素ではなくスクエアで覚えるので、描き直して要素が
 * 作り直されても、描いた直後（`apply`）に同じ強調が付く。
 */
function areaHighlightOf(store: AreaPointerStore, sheet: Square | undefined): AreaHighlight {
  const nodes: { readonly square: Square; readonly node: HTMLElement }[] = []
  const apply = (): void => {
    const lit = highlightedSquares(
      store.read(),
      nodes.map((each) => each.square),
      sheet,
    )
    for (const each of nodes) {
      each.node.classList.toggle(
        AREA_HIGHLIGHT,
        lit.some((square) => square.row === each.square.row && square.column === each.square.column),
      )
    }
  }

  return {
    apply,
    wire: (node, square) => {
      nodes.push({ square, node })
      const enter = (pointer: 'カーソル' | 'フォーカス') => (): void => {
        store.send({ kind: '入った', pointer, square })
        apply()
      }
      const leave = (pointer: 'カーソル' | 'フォーカス') => (): void => {
        store.send({ kind: '出た', pointer })
        apply()
      }
      node.addEventListener('mouseenter', enter('カーソル'))
      node.addEventListener('mouseleave', leave('カーソル'))
      node.addEventListener('focusin', enter('フォーカス'))
      node.addEventListener('focusout', leave('フォーカス'))
    },
  }
}

/**
 * 盤面の空間配置（ADR-0027）。バトルスペースの 3×3 を狭め、その両脇と上下に置き場を並べる。
 * 相手の側は自分の側と点対称にする（向かい合って座った卓の見え方）。自分から見て：
 *
 * | 行 | 左の脇 | | 3×3 | 右の脇 |
 * | 1 | ［相手：リムーブ｜捨札］ | ［相手：スマッシュ｜エネルギー］ | | |
 * | 2 | 相手の山札 | 敵エリア | □□□ | 相手のトラップ |
 * | 3 | バンク | 中央エリア | □□□ | 誘発した能力 |
 * | 4 | 自分のトラップ | 味方エリア | □□□ | 自分の山札 |
 * | 5 | ［自分：エネルギー｜スマッシュ］ | | | ［自分：捨札｜リムーブ］ |
 */
function boardGridElement(
  view: BoardView,
  picking: BoardPicking | undefined,
  onOpenPile: (player: Player, zone: ListZone) => void,
  keyboard: boolean,
  phone: boolean,
): HTMLElement {
  const node = element('div', 'board')
  const place = (child: HTMLElement, area: string): HTMLElement => {
    child.style.gridArea = area
    return child
  }
  const openerOf = (side: SideView, zone: ListZone): (() => void) => () => onOpenPile(side.player, zone)
  const planOf = (side: SideView): CardView | undefined => zoneOf(side, 'プランゾーン').cards[0]
  // スマートフォンでは、捨札・リムーブは盤面から外して画面の端のつまみにする（`drawerElement`）。
  // エネルギー・スマッシュは、カードを並べずに一覧を開くボタンにする（`zoneSummaryElement`）。
  const phoneOpener = (side: SideView): ZoneOpener | undefined =>
    phone ? (zone) => openerOf(side, zone) : undefined

  const opponentStrip = element('div', 'strip strip--相手')
  if (!phone) {
    opponentStrip.append(
      groupElement('相手', '捨札', [
        pileZoneElement(zoneOf(view.opponent, 'リムーブゾーン'), '相手', openerOf(view.opponent, 'リムーブゾーン')),
        pileZoneElement(zoneOf(view.opponent, '捨札'), '相手', openerOf(view.opponent, '捨札')),
      ]),
    )
  }
  opponentStrip.append(
    energyGroupElement(
      '相手',
      [zoneOf(view.opponent, 'スマッシュゾーン'), zoneOf(view.opponent, 'エネルギーゾーン')],
      picking,
      phoneOpener(view.opponent),
    ),
  )
  inRegion(opponentStrip, 'opp')

  const ownStrip = element('div', 'strip strip--自分')
  ownStrip.append(
    energyGroupElement(
      '自分',
      [zoneOf(view.own, 'エネルギーゾーン'), zoneOf(view.own, 'スマッシュゾーン')],
      picking,
      phoneOpener(view.own),
    ),
  )
  if (!phone) {
    ownStrip.append(
      groupElement('自分', '捨札', [
        pileZoneElement(zoneOf(view.own, '捨札'), '自分', openerOf(view.own, '捨札')),
        pileZoneElement(zoneOf(view.own, 'リムーブゾーン'), '自分', openerOf(view.own, 'リムーブゾーン')),
      ]),
    )
  }
  inRegion(ownStrip, 'own')

  const opponentDeck = inRegion(
    place(deckZoneElement(zoneOf(view.opponent, '山札'), planOf(view.opponent), picking, false), '2 / 1'),
    'opp',
  )
  const opponentTrap = inRegion(place(zoneElement(zoneOf(view.opponent, 'トラップゾーン'), picking), '2 / 6'), 'opp')
  const ownTrap = inRegion(place(ownTrapZoneElement(zoneOf(view.own, 'トラップゾーン'), picking), '4 / 1'), 'own')
  const ownDeck = inRegion(place(deckZoneElement(zoneOf(view.own, '山札'), planOf(view.own), picking, true), '4 / 6'), 'own')
  const bank = place(waitingElement('バンク', view.bank), '3 / 1')
  const triggered = place(waitingElement('誘発した能力', view.triggered), '3 / 6')

  const areas = picking?.areaPointer === undefined ? undefined : areaHighlightOf(picking.areaPointer, picking.areaSheet)
  const grid: HTMLElement[] = []
  view.squares.forEach((row, r) => {
    const first = row[0]
    if (first === undefined) return
    grid.push(place(areaLabelElement(first.area), `${r + 2} / 2`))
    row.forEach((square, i) => {
      const squareNode = inRegion(squareElement(square, picking, view.battle, keyboard, areas), 'battle')
      // 矢印キーで、画面で見える向きのまま隣へ移るための位置。
      squareNode.dataset.screenRow = String(r)
      squareNode.dataset.screenColumn = String(i)
      grid.push(place(squareNode, `${r + 2} / ${i + 3}`))
    })
  })

  // 置く順は、キーボードでたどる順（自分の置き場 → バトルスペース → 相手の置き場）にする。
  // 画面の位置は `gridArea` で決めているので、見た目は変わらない。ボタンモードでは、これまでの順の
  // ままにする（ADR-0033）。
  if (keyboard) node.append(ownStrip, ownTrap, ownDeck, ...grid, bank, triggered, opponentStrip, opponentDeck, opponentTrap)
  else node.append(opponentStrip, ownStrip, opponentDeck, opponentTrap, ownTrap, ownDeck, bank, triggered, ...grid)

  if (areas !== undefined) {
    // 描き直しの前にカーソル・フォーカスのあったエリアの強調を、作り直した盤面にも付ける。
    areas.apply()
    // 盤面の外へ出たら、カーソルは離れたことにする。描き直しで消えた要素の `mouseleave` は届かない。
    node.addEventListener('mouseleave', () => {
      picking?.areaPointer?.send({ kind: '出た', pointer: 'カーソル' })
      areas.apply()
    })
  }

  return node
}

function button(label: string, onPress: () => void, primary = false): HTMLElement {
  const node = element('button', `choice__button${primary ? ' button--primary' : ''}`, label)
  node.addEventListener('click', onPress)

  return node
}

/**
 * 行える手を並べる。
 *
 * 並べるのは届いたものだけである。押せない手は画面に出ない（ADR-0010）。
 */
/**
 * 見出しの行（#128）。
 *
 * `aside` を渡すと、見出しと同じ行の右端に置く。操作するところは器ひとつにまとめてあり
 * （`index.ts` の `controls`）、その高さは決め打ちなので、行を増やさずに済ませたい。
 * 操作のしかたの切り替え（#94）は行える手に添えるものなので、ここに入る。
 */
function titleRow(className: string, text: string, aside: HTMLElement | undefined): HTMLElement {
  const row = element('div', 'panel__head')
  row.append(element('h2', className, text))
  if (aside !== undefined) row.append(aside)

  return row
}

export function actionsElement(
  views: readonly ActionView[],
  onAction: (action: LegalAction) => void,
  aside?: HTMLElement,
): HTMLElement {
  const node = element('section', 'actions')
  node.append(titleRow('actions__title', '行える手', aside))
  if (views.length === 0) {
    node.append(element('p', 'actions__none', 'いまは行えることがありません'))
    return node
  }

  const list = element('div', 'actions__list')
  for (const view of views) list.append(button(view.label, () => onAction(view.action), view.primary))
  node.append(list)

  return node
}

/*
 * スマートフォンの並べ方でだけ表示する部品（ADR-0034）は `phone-parts.tsx` にある。対戦画面はまだ命令的に
 * 組み立てているので、橋渡しを通して使う。
 */

/** シートの外を暗くした背面の橋渡し。 */
function phoneBackdropElement(onClose: () => void): HTMLElement {
  return renderDetachedElement(h(PhoneBackdrop, { onClose }))
}

/** シートの一番下の閉じるボタンの橋渡し。対戦画面は描き直しで作成し直すので、フォーカスを戻すための属性を付ける。 */
function phoneCloseElement(label: string, focusKey: string, onClose: () => void): HTMLElement {
  const node = renderDetachedElement(h(PhoneClose, { label, onClose }))
  node.dataset[KEEP_FOCUS] = focusKey

  return node
}

/** ログ・行える手のシートを開くボタンの橋渡し。 */
function phoneOpenElement(label: string, className: string, sheet: DuelSheet, phone: PhoneControl): HTMLElement {
  return renderDetachedElement(h(PhoneOpen, { label, className, sheet, phone }))
}

/** 行き先を選んでいる間の帯（スマートフォン、ADR-0034）の材料。 */
export interface PeekProps {
  readonly card: CardView & { readonly kind: '表' }
  readonly place: PeekPlace
  /** 行き先を絞る手の種類。案内の文を決める。 */
  readonly aim: AimKind
  /** 「詳細」を押した。いつものシートに詳細だけを出す。 */
  readonly onDetail: () => void
  /** 「選択をやめる」を押した。「カードの選択をやめる」と同じ処理。 */
  readonly onCancel: () => void
}

/**
 * 行き先を選んでいる間の、盤面を隠さない低い帯（スマートフォン、ADR-0034）。画面の下に付け、操作の帯のかわりに
 * なる。左にカードの絵、右に上から、名前と特徴・「詳細」、数値の札、テキスト、案内の文と「選択をやめる」。
 *
 * 数値や案内の文は `phone-peek.ts` が決める。ここは並べるだけ。大きさ（上は自分の手札の段の上端まで、カードの絵は
 * 右の中身の高さ）は、描いたあとに測って置く（`phone-board.ts`）。出たことが読み上げに伝わるよう、名前を付けた
 * 領域にして、更新を丁寧に読ませる（`aria-live`）。手は帯の中へ移さない（選びかけの手の置き場所を崩さない）。
 */
export function peekElement(props: PeekProps): HTMLElement {
  const { card } = props
  const node = element('section', 'phone-only peek')
  node.setAttribute('role', 'region')
  node.setAttribute('aria-label', '選んでいるカード')
  node.setAttribute('aria-live', 'polite')

  // カードの絵。読み上げは右の中身が受け持つので、絵は隠す。手の止まる先にも、押す先にもしない。
  const mini = cardElement(card)
  mini.removeAttribute('tabindex')
  mini.removeAttribute('aria-label')
  mini.setAttribute('aria-hidden', 'true')
  delete mini.dataset.cardId

  const body = element('div', 'peek__body')

  const title = element('div', 'peek__title')
  const traits = [...card.attributes, ...(card.modified?.addedAttributes ?? []).map((attribute) => `+${attribute}`)]
  title.append(element('p', 'peek__name', card.name), element('p', 'peek__kind', traits.join(' | ')))
  const more = button('詳細', props.onDetail)
  more.classList.add('peek__more')
  more.setAttribute('aria-label', `${card.name}の詳細を全部見る`)
  const head = element('div', 'peek__head')
  head.append(title, more)

  const stats = element('dl', 'peek__stats')
  for (const stat of peekStats(card, props.place)) {
    const each = element('div', `peek__stat${stat.change === undefined ? '' : ` peek__stat--${stat.change}`}`)
    // 色と ▲▼ だけに頼らない。読み上げには、元の値も添えた文を読ませる。
    const value = element('dd', '', String(stat.value))
    if (stat.valueReading !== String(stat.value)) value.setAttribute('aria-label', stat.valueReading)
    each.append(element('dt', '', stat.label), value)
    stats.append(each)
  }

  const text = element('div', 'peek__text')
  if (card.text.length > 0) text.append(...cardTextParagraphs(card.text))
  else text.textContent = '（テキストなし）'

  // 2 行になるときに割ってよい位置（「を」の後ろ）にだけ、切れ目を入れる。
  const [first, second] = peekGuide(props.aim)
  const guide = element('p', 'peek__guide')
  guide.append(first, document.createElement('wbr'), second)
  const cancel = button('選択をやめる', props.onCancel)
  cancel.classList.add('peek__cancel')
  const foot = element('div', 'peek__foot')
  foot.append(guide, cancel)

  body.append(head, stats, text, foot)
  node.append(mini, body)

  return node
}

/** 画面の隅に置く、ターンとフェイズの 1 行（「第3ターン・メイン」）。 */
function phoneTurnLine(view: Pick<BoardView, 'turnNumber' | 'phases'>): string {
  const phase = view.phases.find((each) => each.status === '今')?.phase

  return phase === undefined ? view.turnNumber : `${view.turnNumber}・${phase.replace(/フェイズ$/, '')}`
}

/** カード 1 種の行。`detail` があれば表記の全部を出し、無ければレベル・色だけの要約にする。 */
function publicShareCardElement(card: PublicShareCard): HTMLElement {
  const item = element('div', 'decks__row public-share__card')
  item.append(element('span', 'decks__name', card.name), element('span', 'decks__count', `${card.count} 枚`))

  if (card.detail !== undefined) {
    // 能力テキストとその他の表記は、ログインした人にだけ入る（ADR-0022）。`deck-builder.ts`
    // の `printedDetailsOf`・`fillDetail` と同じ書き出し方に揃える——詳しく出す形をここで
    // 作り直さない。
    const detail = element('div', 'public-share__detail')
    const rows = element('dl', 'card__panel-rows')
    for (const row of printedDetailsOf(card.detail, [], makerCatalog)) {
      rows.append(element('dt', 'card__panel-label', row.label), element('dd', 'card__panel-value', row.value))
    }
    detail.append(rows)
    if (card.detail.artwork?.flavor) detail.append(flavorElement(card.detail.artwork.flavor, card.detail.colors, card.detail.type))
    // 改行ごとに別の能力になる（総合ルール 第2部 第10章 1、第4部 第1章 3）ので、1 行ずつ出す。
    if (card.detail.text.length > 0) {
      const text = element('div', 'card__panel-text')
      text.append(...cardTextParagraphs(card.detail.text, 'card__panel-line'))
      detail.append(text)
    }
    item.append(detail)
  } else if (card.type !== undefined) {
    const colors = card.colors.length === 0 ? '無色' : card.colors.join('・')
    item.append(element('span', 'public-share__summary', `Lv.${card.level}・${colors}`))
  }

  return item
}

/**
 * 「コピーする」の進み具合を出す（ADR-0022、#197）。
 *
 * 押すまでは `onCopy` を呼ぶだけのボタンで、繋ぐのは呼ぶ側（`public-share.ts`）の仕事。
 * ここは `CopyState` をそのまま描き分けるだけで、いつ繋ぐかの判断は持たない。
 */
function publicShareCopyElement(copyState: CopyState, onCopy: () => void): HTMLElement {
  const node = element('div', 'public-share__copy')

  if (copyState.kind === 'コピーできた') {
    node.append(element('p', 'public-share__copy-done', 'コピーしました。自分のデッキに入っています'))
    return node
  }
  if (copyState.kind === '名前が要る') {
    // この公開ページの中に名前を決める口は作らない。名前は ADR-0020 の持ち物で、入口を
    // 増やすと決め方が 2 か所になる。ふだんの画面（`/`）への導線だけを添える。
    node.append(element('p', 'public-share__copy-refusal', 'コピーするには、まず表示名を決めてください'))
    const link = document.createElement('a')
    link.className = 'public-share__copy-link'
    link.href = '/'
    link.textContent = 'ふだんの画面を開く'
    node.append(link)
    return node
  }
  if (copyState.kind === '行えなかった') {
    node.append(element('p', 'public-share__copy-refusal', copyState.reason))
    return node
  }

  const copyButton = button(copyState.kind === '繋いでいます' ? '繋いでいます…' : 'コピーする', onCopy)
  copyButton.toggleAttribute('disabled', copyState.kind === '繋いでいます')
  node.append(copyButton)
  return node
}

/**
 * `/share/<鍵>` の公開ページ（ADR-0022、#197）。ここだけ、ログインしていなくても開ける。
 *
 * 未ログインでは、名前・枚数・色・レベル・種別と、共有者・解説までしか出ない
 * （`PublicShareCard.detail` が無い）。ログインしていれば、能力テキストとその他の表記まで
 * 出る——出してよい量を決めるのは対戦サーバ（`server` の `recipe.ts` の `publicShareOf`）で、
 * ここは届いた形をそのまま描くだけである。
 */
export function publicShareElement(
  share: PublicShare,
  sections: readonly PublicCardSection[],
  signInUrl: string,
  onLogin: () => void,
  copyState: CopyState,
  onCopy: () => void,
): HTMLElement {
  const node = element('section', 'decks public-share')
  const head = element('div', 'decks__head')
  head.append(element('h2', 'decks__title', share.name))
  node.append(head)

  node.append(element('p', 'public-share__sharer', `共有者: ${share.sharer}`))
  if (share.description !== '') node.append(element('p', 'public-share__description', share.description))

  const rules = share.restriction === undefined ? share.format : `${share.format}・${share.restriction.name}`
  node.append(element('p', 'public-share__rules', `確かめた規定: ${rules}`))

  if (!share.authenticated) {
    const invite = element('div', 'public-share__invite')
    invite.append(element('p', 'public-share__invite-text', 'ログインすると、能力テキストまで見られます'))
    const link = document.createElement('a')
    link.className = 'public-share__invite-link'
    link.href = signInUrl
    link.textContent = 'ログインする'
    // 移る前に、開いている共有の鍵を預ける（ADR-0022、#197）。既定のナビゲーションは
    // 止めない——`href` どおりに Google へ移りつつ、`onLogin` は同期で先に済ませる。
    link.addEventListener('click', onLogin)
    invite.append(link)
    node.append(invite)
  }

  // 未ログインには出ない（`share.share` が無い）。「コピーする」はログインした人にだけ出す。
  if (share.share !== undefined) node.append(publicShareCopyElement(copyState, onCopy))

  for (const section of sections) {
    node.append(element('h3', 'decks__title', section.type ?? '取り下げられたカード'))
    const list = element('div', 'decks__list')
    for (const card of section.cards) list.append(publicShareCardElement(card))
    node.append(list)
  }

  return node
}

/** `/share/<鍵>` を読んでいる間（`public-share.ts` の `mountPublicShare`）。 */
export function publicShareLoadingElement(): HTMLElement {
  return element('section', 'decks public-share', '読み込んでいます…')
}

/**
 * `/share/<鍵>` が開けなかった時（ADR-0022、#197）。取り消された共有と、知らない鍵は同じ形で
 * 出す——対戦サーバの返事（404）の時点ですでに見分けが付かない（`serve.ts`）。
 */
export function publicShareNotFoundElement(): HTMLElement {
  return element('section', 'decks public-share', 'この共有は見つかりませんでした。取り消されたか、URL が違います。')
}

/** ロビーに戻る口（#175）。レシピの画面と、投げ出せる対戦の操作欄に出す。 */
export function leaveElement(label: string, onLeave: () => void): HTMLElement {
  const node = element('div', 'leave')
  node.append(button(label, onLeave))

  return node
}

/** クリックで操作する時に、行える手のところへ出すもの（#94）。 */
export interface PickHandlers {
  readonly onAction: (action: LegalAction) => void
  /** 選びかけをやめる。 */
  readonly onCancel: () => void
}

/**
 * クリックで操作する時の、行える手のところ（#94）。
 *
 * パネルに出す手のボタンは、カードを選んでいない間の優先権の放棄だけである。カードを選んだ後の手は、
 * 行き先（盤面）とダイアログ（`askElement`）で出す。
 */
export function pickElement(view: PickView, handlers: PickHandlers, aside?: HTMLElement): HTMLElement {
  const node = element('section', 'actions')
  node.append(titleRow('actions__title', '行える手', aside))

  if (view.guide !== undefined) node.append(element('p', 'actions__none', view.guide))

  const list = element('div', 'actions__list')
  for (const view_ of view.untargeted) {
    list.append(button(view_.label, () => handlers.onAction(view_.action), view_.primary))
  }
  node.append(list)

  if (view.picked !== undefined) {
    const back = element('div', 'choice__back')
    // 選択中の「この行動をやめる」（始めた行動を取り消す）と区別する。こちらは押す前の選びかけを
    // 外すだけで、何も送らない。
    back.append(button('カードの選択をやめる', handlers.onCancel))
    node.append(back)
  }

  return node
}

/** 選んだカードの手を聞くダイアログ（`AskDialog`）の橋渡し。対戦画面を部品へ移すプルリクエストで消す（ADR-0078）。 */
export function askElement(view: AskView, handlers: AskHandlers, detailCard?: CardView, sentBefore = false): HTMLElement {
  return renderDetachedElement(h(AskDialog, { view, handlers, detailCard, sentBefore, makerCatalog }))
}

/** 「このエリアを選ぶ」のシート（`AreaSheet`）の橋渡し。対戦画面を部品へ移すプルリクエストで消す（ADR-0078）。 */
export function areaSheetElement(heading: string, cards: readonly CardView[], sent: boolean, handlers: AreaSheetHandlers): HTMLElement {
  return renderDetachedElement(h(AreaSheet, { heading, cards, sent, handlers, makerCatalog }))
}

/**
 * 演出が出ている間、行える手のかわりに出すもの（#115）。
 *
 * 待ち行列は実際の盤面より遅れているので、出ている演出のフェイズと、行える手が指すフェイズが
 * 食い違う。手を出さないことで、画面が実際と違うことを言っている状態を作らない。
 */
export function waitingForOverlayElement(aside?: HTMLElement): HTMLElement {
  const node = element('section', 'actions')
  node.append(titleRow('actions__title', '行える手', aside))
  node.append(element('p', 'actions__none', '演出が終わるまで待ってください'))

  return node
}

/**
 * 手を送ったあと、返事が届くまでの操作パネル（#253）。`node` は行える手・選ぶところ（`pickElement`・
 * `actionsElement`・`choiceElement`）で、その中のボタンを薄くし、見出しのすぐ下に「通信中…」を出す。
 * 案内文（「山札を選択してください」など）は外す。待っている間は盤面の何も押せないので、残すと
 * 押せるもののように読める。
 *
 * 押せなくするのではなく、押しても空振りにする（`aria-disabled`）。押す口は呼ぶ側（`index.ts` の
 * `move`）で止めている。`disabled` にすると、キーボードで押した人の手がボタンから外れて `body` へ落ち、
 * 返事が届いて描き直したあとに置き直す先（同じ見出しのボタン、`board-keyboard.ts` の
 * `restoreBoardFocus`）を失う。操作のしかたの切り替え（`.mode`）は何も送らないので、そのままにする。
 */
export function lockForReply(node: HTMLElement): HTMLElement {
  node.setAttribute('aria-busy', 'true')
  for (const guide of node.querySelectorAll(':scope > .actions__none, :scope > .choice__none')) guide.remove()
  for (const each of node.querySelectorAll('button')) {
    if (each.closest('.mode') !== null) continue
    each.setAttribute('aria-disabled', 'true')
  }
  const sending = element('p', 'controls__sending', '通信中…')
  sending.setAttribute('role', 'status')
  const head = node.querySelector(':scope > .panel__head')
  if (head === null) node.prepend(sending)
  else head.after(sending)

  return node
}

/** 選ぶところで押せる、答える以外のもの。 */
export interface ChoiceHandlers {
  readonly onAnswer: (answer: ChoiceAnswer) => void
  /** 直前に答えたものを取り消す。 */
  readonly onRewind: () => void
  /** 行動そのものを取り消す。 */
  readonly onCancel: () => void
}

/**
 * 選ぶ候補を並べる。答えるのは番号である（ADR-0008）。
 *
 * クリックで操作している間、盤面から押せる候補はここに出ない（#150、`input-model.ts` の
 * `choiceView`）。どれを出すかはすでに決まっているので、ここでは残ったものを並べるだけで
 * ある（#14）。
 */
export function choiceElement(view: ChoiceView, handlers: ChoiceHandlers, aside?: HTMLElement): HTMLElement {
  const node = element('section', 'choice')
  node.append(titleRow('choice__title', view.asking, aside))
  if (view.guide !== undefined) node.append(element('p', 'choice__none', view.guide))

  const list = element('div', 'choice__list')
  for (const candidate of view.candidates) {
    list.append(button(candidate.label, () => handlers.onAnswer(candidate.index)))
  }
  if (view.mayDecline) list.append(button('選ばない', () => handlers.onAnswer('選ばない')))
  node.append(list)

  // 戻る側は、答える側と並べない。押し間違えると選びかけたものが消える。
  //
  // 戻れない場面ではどちらも出さない（#142）。押せば断られるボタンを並べない。
  const back = element('div', 'choice__back')
  if (view.mayRewind) back.append(button('ひとつ戻る', handlers.onRewind))
  if (view.mayCancel) back.append(button('この行動をやめる', handlers.onCancel))
  node.append(back)

  return node
}

/**
 * 進行中の手順の帯（バトル・スマッシュ判定）。出ていない時も高さを取っておく（ADR-0027）。
 * 帯が出た時に盤面が上下に跳ねないようにするためと、盤面を常に縦いっぱいに広げるためである。
 *
 * バトルとスマッシュ判定が同時に進行することもある（総合ルール 第3部 第17章 2-2）が、帯は
 * 1 つしか無いので、バトルを優先する——バトルが起きているスクエアは `square--バトル中` で
 * 別に示している（`squareElement`）ので、ここで両方言わなくても手順が見えなくなることはない。
 */
function procedureElement(battle: BattleView | undefined, smashJudgments: readonly SmashJudgmentView[]): HTMLElement {
  const node = element('div', 'procedure')
  const judgment = smashJudgments.at(-1)
  if (battle === undefined && judgment === undefined) return node

  node.classList.add('procedure--出ている')
  if (battle !== undefined) {
    node.append(element('span', 'procedure__kind', 'バトル'))
    node.append(document.createTextNode(`${battle.where}：${battle.attacker} と ${battle.attacked} がバトル中`))
    return node
  }

  // ここに来る時点で judgment は必ずある（上の早期リターンで battle・judgment 両方無い場合を外している）。
  if (judgment === undefined) return node
  const round = judgment.round === undefined ? '' : `・${judgment.repeats} 回中 ${judgment.round} 回目`
  const faceUp = judgment.faceUp === undefined ? '' : `・規定により表向き: ${judgment.faceUp}`
  node.append(element('span', 'procedure__kind', 'スマッシュ'))
  node.append(document.createTextNode(`${judgment.whose}のダメージ・${judgment.step}${round}${faceUp}`))

  return node
}

/**
 * 起きたできごとを並べる（#95）。新しいものを先頭に置く（#111）。
 *
 * 出せるのは届いた分だけである。見てはならないカードは名指しされないまま届く
 * （`perspective.ts` の `DuelPerspective.log`）ので、ここで隠すことは無い。
 *
 * 並びを逆にしても番号は起きた順のままにするため、`<ol>` の `reversed` 属性に任せる
 * （`lines` の並びは `view-model.ts` の `logLines` がすでに新しい順にしている）。
 */
function logElement(lines: BoardView['log']): HTMLElement {
  const node = element('section', 'log')
  node.append(element('h2', 'log__title', `操作ログ（${lines.length}）`))

  const list = element('ol', 'log__list')
  list.setAttribute('reversed', '')
  for (const line of lines) {
    // 区切りの行は、進行の切れ目として中央寄せの見た目にする（ADR-0027）。誰のものかは
    // whose のクラスと重ねて付く——区切りの中にも「自分の第2ターン終了」のように持ち主はいる。
    const kindClass = line.kind === '区切り' ? ' log__item--区切り' : ''
    const item = element('li', `log__item${line.whose === undefined ? '' : ` log__item--${line.whose}`}${kindClass}`)
    // 入れ子になった手順の中を字下げする（#133）。深さに上限が無いので、深さごとの
    // クラスを並べるかわりに数として渡す（`style.css` の `.log__item`）。
    item.style.setProperty('--log-depth', String(line.depth))
    // 誰のできごとかを色だけで区別させない。文字でも出す。区切りの行は文の中で言っている
    // （`view-model.ts` の `separator`）ので、重ねて添えない。
    if (line.whose !== undefined && line.kind === 'できごと') {
      item.append(element('span', 'log__whose', line.whose))
    }
    item.append(element('span', 'log__text', line.text))
    list.append(item)
  }
  node.append(list)

  return node
}

/** 演出・決着の層（`DuelOverlay`）の橋渡し。対戦画面を部品へ移すプルリクエストで消す（ADR-0078）。 */
export function overlayElement(overlay: Overlay, result?: ResultView, onLeave?: () => void): HTMLElement {
  return renderDetachedElement(h(DuelOverlay, { overlay, result, onLeave }))
}

/** フェイズの一覧。済んだもの・今のものを見分けられるようにする（ADR-0027）。 */
function phasesElement(phases: readonly PhaseView[]): HTMLElement {
  const node = element('ol', 'phases')
  node.setAttribute('aria-label', 'フェイズ')
  for (const phase of phases) {
    const className = phase.status === 'これから' ? 'phases__item' : `phases__item phases__item--${phase.status}`
    const item = element('li', className, phase.phase)
    if (phase.status === '今') {
      item.setAttribute('aria-current', 'step')
      item.append(element('span', 'phases__now', 'いま'))
    }
    node.append(item)
  }

  return node
}

/** 立ち絵の場所に置く、胸から上のシルエット（画像は使わない、ADR-0027）。塗りは `style.css` が決める。 */
function silhouetteElement(): SVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 100 100')
  const path = document.createElementNS(SVG_NS, 'path')
  path.setAttribute(
    'd',
    'M50 18c-11 0-19 8-19 19 0 7 3 13 8 16-2 3-5 5-10 6-11 3-17 12-19 24l-1 17h82l-1-17c-2-12-8-21-19-24-5-1-8-3-10-6 5-3 8-9 8-16 0-11-8-19-19-19z',
  )
  svg.append(path)

  return svg
}

/**
 * プレイヤーの枠（ADR-0027）。立ち絵の場所（胸から上のシルエット）・名前・ダメージを置く。
 *
 * パートナーゾーンが空ならパートナーの場所ごと詰める——パートナーバトルでない対局では
 * このゾーンが常に空になるので、呼ぶ側で対局の形式を気にしなくてよい。
 */
function playerPanelElement(side: SideView, name: string, picking: BoardPicking | undefined): HTMLElement {
  const node = element('section', `panel player player--${side.whose}`)
  const tag = `${side.whose}・${side.player}`
  node.setAttribute('aria-label', tag)

  const portrait = element('div', 'player__portrait')
  portrait.setAttribute('aria-hidden', 'true')
  portrait.append(silhouetteElement())
  node.append(portrait)

  const body = element('div', 'player__body')
  body.append(element('span', 'player__whose', tag))
  body.append(element('p', 'player__name', name))
  const damageLine = element('p', 'player__damage', 'ダメージ ')
  damageLine.append(element('strong', '', String(side.damage)))
  body.append(damageLine)
  node.append(body)

  const partner = partnerOf(side)
  if (partner !== undefined) {
    const wrap = element('div', 'player__partner')
    wrap.append(element('span', 'player__partner-label', 'パートナー'))
    wrap.append(cardElement(partner, picking))
    node.append(wrap)
  }

  return node
}

/**
 * 手札。画面の端から上半分だけを出す扇（ADR-0027）。乗せる・フォーカスすると全体が浮き上がる
 * （`style.css` の `:hover`/`:focus-within`）。
 *
 * 相手の手札は表側が見えていない（`裏`）カードの並びとして届く（`zoneOf` がそのまま返す）ので、
 * ここで裏向きを作り出す必要は無い。
 */
function handElement(whose: '自分' | '相手', hand: ZoneView, picking: BoardPicking | undefined, phone: boolean): HTMLElement {
  const node = element('div', `hand hand--${whose}`)
  if (whose === '自分') inRegion(node, 'hand')
  node.setAttribute('aria-label', `${whose}の手札`)
  // スマートフォンでは、枚数に応じてカードの重なりを決める（`style.css`）ので、枚数を渡す。PC の DOM は変えない。
  if (phone) node.style.setProperty('--n', String(hand.cards.length))
  node.append(element('span', 'hand__label', `${whose}の手札（${hand.count}）`))

  const step = whose === '相手' ? -3 : 4
  const mid = (hand.cards.length - 1) / 2
  hand.cards.forEach((card, i) => {
    const cardNode = cardElement(card, picking)
    const offset = i - mid
    cardNode.style.setProperty('--r', `${offset * step}deg`)
    cardNode.style.setProperty('--y', `${offset * offset * 0.12}rem`)
    node.append(cardNode)
  })

  return node
}

/** 何も乗せていない時に、カードの詳細に出す案内。 */
function detailGuideElement(): HTMLElement {
  return element('p', 'detail__none', 'カードにマウスを乗せるか、フォーカスすると、ここに詳細が出ます。')
}

/**
 * カードの詳細（右の列、ADR-0027）。カードの詳細を浮かせて出す仕組みは要らない——固定の
 * 高さで 1 か所に置く。中身の出し入れは `wireCardDetailHover` が行う。
 */
function detailPanelElement(): HTMLElement {
  const node = element('section', 'panel detail')
  node.setAttribute('aria-label', 'カードの詳細')
  node.setAttribute('aria-live', 'polite')
  node.tabIndex = -1
  node.append(detailGuideElement())

  return node
}

/** フレーバーの文（`Flavor`）の橋渡し（ADR-0078）。 */
function flavorElement(flavor: string, colors: readonly Color[], type: WireCardFace['type']): HTMLElement {
  return renderDetachedElement(h(Flavor, { flavor, colors, type }))
}

function fillDetailPanel(node: HTMLElement, card: (CardView & { readonly kind: '表' }) | undefined): void {
  if (card === undefined) {
    node.replaceChildren(detailGuideElement())
    return
  }

  // 中身は部品（`CardDetailParts`）にある。橋渡しは対戦画面を部品へ移すプルリクエストで消す（ADR-0078）。
  node.replaceChildren(...renderDetachedElements(h(CardDetailParts, { card, makerCatalog })), element('p', 'detail__read-guide', 'Dキーで詳細へ・Escキーでカードへ'))
  for (const [selector, label] of [['.card__lines', 'カードの本文'], ['.detail__annotations', '注記・誘発待ち・与えられた能力']] as const) {
    const region = node.querySelector<HTMLElement>(selector)
    if (region === null || region.childElementCount === 0) continue
    region.tabIndex = 0
    region.setAttribute('role', 'region')
    region.setAttribute('aria-label', label)
  }
}

/**
 * 乗せた・フォーカスしたカードをカードの詳細に出す配線（ADR-0027）。選んでいる間は、
 * 選んでいるカードが既定になる。別のカードに乗せる（フォーカスする）とそれに切り替わり、
 * 外れた後も保持し、詳細へ移動して長文を読めるようにする。
 *
 * 組み終わった DOM 全体から、識別子（`data-card-id`）を頼りに拾う。面を組み立てる関数
 * （`cardElement`）ごとに配線すると、盤面・手札・一覧のどこに出てきても同じ動きにするための
 * 配線を何か所にも書くことになる。
 */
function wireCardDetailHover(
  root: HTMLElement,
  detail: HTMLElement,
  cardsById: ReadonlyMap<CardId, CardView>,
  defaultId: CardId | undefined,
): void {
  const nodes = [...root.querySelectorAll<HTMLElement>('[data-card-id]')]
  const elementsById = new Map<CardId, HTMLElement[]>()
  for (const node of nodes) {
    const id = node.dataset.cardId
    if (id === undefined) continue
    elementsById.set(id, [...(elementsById.get(id) ?? []), node])
  }

  let shownId: CardId | undefined
  let source: HTMLElement | undefined
  const show = (id: CardId | undefined): void => {
    if (id === shownId && detail.querySelector('.card--拡大') !== null) return
    shownId = id
    for (const marked of root.querySelectorAll('.card--詳細中')) marked.classList.remove('card--詳細中')
    if (id !== undefined) for (const node of elementsById.get(id) ?? []) node.classList.add('card--詳細中')
    const card = id === undefined ? undefined : cardsById.get(id)
    fillDetailPanel(detail, card?.kind === '表' ? card : undefined)
  }
  show(defaultId)
  detail.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || source === undefined) return
    event.preventDefault()
    event.stopPropagation()
    source.focus({ preventScroll: true })
  })

  for (const node of nodes) {
    const id = node.dataset.cardId
    if (id === undefined) continue
    const reveal = (): void => { source = node; show(id) }
    node.addEventListener('mouseenter', reveal)
    node.addEventListener('focus', reveal)
    node.setAttribute('aria-keyshortcuts', 'd')
    node.addEventListener('keydown', (event) => {
      if (event.key.toLowerCase() !== 'd' || event.altKey || event.ctrlKey || event.metaKey) return
      event.preventDefault()
      event.stopPropagation()
      reveal()
      const firstRegion = detail.querySelector<HTMLElement>('.card__lines[tabindex], .detail__annotations[tabindex]') ?? detail
      firstRegion.focus({ preventScroll: true })
    })
  }
}

/*
 * 盤面の上に重ねる一覧の橋渡し。中身は `duel-pickers.tsx` の部品にある。呼ぶ側（`index.ts`）が
 * まだ要素を受け取るので置いてある。対戦画面を部品へ移すプルリクエストで消す（ADR-0078）。
 */

/** 中身を見る一覧（`ViewPile`）の橋渡し。 */
export function viewPileElement(zone: ZoneView, onClose: () => void, phone?: PhoneViewList): HTMLElement {
  return renderDetachedElement(h(ViewPile, { zone, onClose, phone, makerCatalog }))
}

/** エネルギー・スマッシュから払う一覧（`ChooseZoneList`）の橋渡し。 */
export function chooseZoneListElement(
  zones: readonly ZoneView[],
  whose: '自分' | '相手',
  picking: BoardPicking | undefined,
  handlers: ChooseZoneHandlers,
  phone: PhoneListOptions,
  sent = false,
): HTMLElement {
  return renderDetachedElement(h(ChooseZoneList, { zones, whose, picking, handlers, phone, sent, makerCatalog }))
}

/** 「選ぶ」一覧（`ChoosePicker`）の橋渡し。 */
export function choosePickerElement(
  asking: string,
  candidates: readonly { readonly index: number; readonly candidate: WireCandidate }[],
  cardOf: (id: CardId) => CardView | undefined,
  picked: number | undefined,
  mayDecline: boolean,
  mayRewind: boolean,
  mayCancel: boolean,
  handlers: ChoosePickerHandlers,
  abilityLabels: readonly string[] = [],
  phone?: PhoneListOptions,
  sent = false,
): HTMLElement {
  return renderDetachedElement(
    h(ChoosePicker, { asking, candidates, cardOf, picked, mayDecline, mayRewind, mayCancel, handlers, abilityLabels, phone, sent, makerCatalog }),
  )
}

/** 「してもよい」のダイアログ（`MayDialog`）の橋渡し。 */
export function mayElement(view: MayView, handlers: MayHandlers, detailCard?: CardView, sent = false): HTMLElement {
  return renderDetachedElement(h(MayDialog, { view, handlers, detailCard, sent, makerCatalog }))
}

/** N 枚をまとめて選ぶ一覧（`SeriesPicker`）の橋渡し。 */
export function seriesPickerElement(
  asking: string,
  candidates: readonly { readonly index: number; readonly candidate: WireCandidate }[],
  cardOf: (id: CardId) => CardView | undefined,
  marked: readonly CardId[],
  count: number,
  mayRewind: boolean,
  mayCancel: boolean,
  handlers: SeriesPickerHandlers,
  sendingFromStart: boolean,
  phone?: PhoneListOptions,
): HTMLElement {
  return renderDetachedElement(
    h(SeriesPicker, { asking, candidates, cardOf, marked, count, mayRewind, mayCancel, handlers, sendingFromStart, phone, makerCatalog }),
  )
}

/** 選択の要求が見せる一覧（`ShownPicker`）の橋渡し。 */
export function shownPickerElement(
  title: string,
  asking: string,
  shown: readonly ShownCardView[],
  confirmIndex: number | undefined,
  picked: number | undefined,
  mayDecline: boolean,
  mayRewind: boolean,
  mayCancel: boolean,
  handlers: ChoosePickerHandlers,
  phone?: PhoneListOptions,
  sent = false,
): HTMLElement {
  return renderDetachedElement(
    h(ShownPicker, { title, asking, shown, confirmIndex, picked, mayDecline, mayRewind, mayCancel, handlers, phone, sent, makerCatalog }),
  )
}

/** 対戦画面で押せるもの・出すものをまとめて渡す（ADR-0027）。 */
export interface DuelElementProps {
  readonly view: BoardView
  readonly ownName: string
  readonly opponentName: string
  /**
   * 操作するところの中身（見出し・フェイズの下）。行える手・選ぶ候補・演出待ちのいずれかと、
   * 部屋を出る口を、届いた状況に応じて呼ぶ側（`index.ts`）が組み立てて渡す。
   */
  readonly controlsChildren: readonly HTMLElement[]
  readonly picking?: BoardPicking
  /**
   * 操作のしかたがクリックか（演出・繋がっていない間も含む）。キーボードの配線（盤面の区画・矢印キー・
   * DOM の順）はクリックモードにだけ掛ける。ボタンモードは変えない（ADR-0033）。
   */
  readonly clickMode: boolean
  readonly onOpenPile: (player: Player, zone: ListZone) => void
  /**
   * スマートフォンの並べ方の状態と窓口（ADR-0034）。PC の幅では渡さない。渡されたときだけ、1 列に積む
   * ための部品（ログ・行える手のボタン、シート、捨札・リムーブのつまみ、エネルギー・スマッシュのボタン）を作る。
   * 渡すときは `clickMode` も真にする（スマートフォンはクリックモードで描く）。
   */
  readonly phone?: PhoneControl
  /**
   * 行き先を選んでいる間の低い詳細の帯（スマートフォン、ADR-0034）の材料。行える手が「行き先を押して決まる 1 種類」
   * だけのカードを選んでいる間だけ渡す（`phone` も渡されているときだけ作る）。
   */
  readonly peek?: PeekProps
  /** 開いている「見る」一覧。無ければ `undefined`。 */
  readonly viewingPile?: HTMLElement
  /** 開いている「選ぶ」一覧。無ければ `undefined`。 */
  readonly choosePicker?: HTMLElement
  /** 選んだカードの手を聞くダイアログ（#249）。無ければ `undefined`。 */
  readonly dialog?: HTMLElement
  /** 演出・決着の層。出すものが無ければ `undefined`。 */
  readonly overlay?: HTMLElement
  /** 表側が見えているカードすべて（`view-model.ts` の `visibleCardViewsIn`）。詳細の配線に使う。 */
  readonly cardsById: ReadonlyMap<CardId, CardView>
  /**
   * カードの詳細の既定に出すカード。盤面で選んでいるカード（`picking.picked`）のかわりに使う。
   * 能力を選ぶ一覧で選びかけの札があるとき、その発生源のカードを出す（ADR-0031）。
   */
  readonly detailDefault?: CardId
}

function partnerOf(side: SideView): (CardView & { readonly kind: '表' }) | undefined {
  const card = zoneOf(side, 'パートナーゾーン').cards[0]
  return card?.kind === '表' ? card : undefined
}

/**
 * 対戦画面ひととおり（ADR-0027）。3 列に分け、画面の高さにぴったり収める。
 *
 * `picking` を渡すと、押せるカードと置き先が盤面の上で分かるようになる（#94）。渡さなければ
 * これまで通り、盤面はただ見るだけのものになる。
 */
export function duelElement(props: DuelElementProps): HTMLElement {
  const { view, phone } = props
  const root = element('main', 'duel')

  // スマートフォンで確認・選ぶシートや一覧、決着が出ている間は、ログ・行える手のシートは開かない（重ねない）。
  // シートの状態も捨てる。層が閉じても出し直さない（状態の捨て方は `phone.ts`）。
  const layered =
    props.viewingPile !== undefined || props.choosePicker !== undefined || props.dialog !== undefined || view.result !== undefined
  if (layered && phone?.state.duelSheet !== undefined) phone.settle({ kind: '対戦の層が開いた' })
  const sheet = phone === undefined || layered ? undefined : phone.state.duelSheet
  const closeSheet = (): void => phone?.send({ kind: '対戦のシートを閉じる' })

  const left = element('aside', 'duel__left')
  left.append(playerPanelElement(view.opponent, props.opponentName, props.picking))

  const controls = element('section', 'panel controls')
  controls.append(element('p', 'controls__turn', view.turnNumber))
  controls.append(element('p', 'controls__priority', view.priority))
  controls.append(phasesElement(view.phases))
  const actions = element('div', 'controls__actions')
  for (const child of props.controlsChildren) actions.append(child)
  controls.append(actions)
  if (phone !== undefined) {
    if (sheet === '行える手') {
      // 操作パネルがそのままシートになる（見た目は `style.css`）。閉じる口は一番下に置く。
      markPhoneSheet(controls, '行える手', closeSheet, () => false)
      controls.classList.add('phone-sheet--open')
      controls.append(phoneCloseElement('閉じる', 'シート-閉じる', closeSheet))
      // 手のボタンを押したら、シートを閉じる（送ったあとの様子は、操作の帯と盤面で見える）。手のボタン自身の
      // 動きのあとに閉じるよう、あとから足す。
      // 返事を待っている間の空振りのボタン（`lockForReply`）では閉じない。
      for (const each of actions.querySelectorAll('button')) {
        if (each.getAttribute('aria-disabled') === 'true') continue
        each.addEventListener('click', () => phone.send({ kind: '対戦の手を押した' }))
      }
    } else {
      // 操作の帯には、優先権の 1 行・一番よく押す手のボタンと、一覧を開く口だけを出す。
      const count = props.controlsChildren.reduce(
        (total, child) => total + child.querySelectorAll('.actions__list > button, .choice__list > button').length,
        0,
      )
      actions.append(phoneOpenElement(`行える手（${count}）`, 'phone-actions-open', '行える手', phone))
    }
  }
  left.append(controls)

  left.append(playerPanelElement(view.own, props.ownName, props.picking))

  const center = element('section', 'duel__center')
  center.setAttribute('aria-label', '盤面')
  // 区画の中に手を置ける先が無いときの、手の戻し先（`board-keyboard.ts`）。Tab の止まる先には加えない。
  if (props.clickMode) center.tabIndex = -1
  const opponentHand = handElement('相手', zoneOf(view.opponent, '手札'), props.picking, phone !== undefined)
  const procedure = procedureElement(view.battle, view.smashJudgments)
  const board = boardGridElement(view, props.picking, props.onOpenPile, props.clickMode, phone !== undefined)
  const ownHand = handElement('自分', zoneOf(view.own, '手札'), props.picking, phone !== undefined)
  // クリックモードでは、自分の手札を盤面より先に置く。キーボードでたどる順を、手札 → 盤面にするため
  // （行は `style.css` で決めているので、画面の位置は動かない、ADR-0033）。
  if (props.clickMode) center.append(ownHand, procedure, board, opponentHand)
  else center.append(opponentHand, procedure, board, ownHand)
  // クリックモードでは、DOM の順を盤面 → 左の列 → 右の列にする。キーボードでたどる順を、盤面の
  // あとに操作パネルにするため（`style.css` の `order` で画面の位置は動かさない、ADR-0033）。
  // ボタンモードは、これまでの順（左の列が先）のまま。
  // 捨札・リムーブは盤面から外し、画面の端のつまみにする（スマートフォン）。Tab の順は、盤面のすぐあとにする。
  const openPile = (side: SideView) => (zone: '捨札' | 'リムーブゾーン') => props.onOpenPile(side.player, zone)
  const drawers =
    phone === undefined ? [] : [drawerElement(view.own, openPile(view.own)), drawerElement(view.opponent, openPile(view.opponent))]
  if (props.clickMode) root.append(center, ...drawers, left)
  else root.append(left, center, ...drawers)

  // 行き先を選んでいる間の帯は、操作の帯のかわりなので、操作の帯（左の列）のすぐあとに置く。
  const peek = phone === undefined || props.peek === undefined ? undefined : peekElement(props.peek)
  // 帯の出入りは、選びかけと送信の状態から描き直しで決まる。行き先を押すと、選びかけを外してから手を送る
  // （`index.ts`）ので、返事（盤面・断り・切断）で描き直されるまで、帯と行き先の光は同じ時点まで残り、同時に消える。
  // PC のクリックモードで行き先を押した直後と同じ見え方。
  if (peek !== undefined) root.append(peek)

  // スマートフォンでは、ログとカードの詳細は押したときだけ出すシートにする。ログは開いている間だけ作る。
  // カードの詳細の置き場（右の列）は無く、押したカードの詳細は別のシートに出す（`index.ts`）。
  const detail = detailPanelElement()
  const right = element('aside', 'duel__right')
  if (phone === undefined) {
    right.append(logElement(view.log), detail)
    root.append(right)
  } else {
    root.append(
      phoneOpenElement('ログ', 'phone-log-open', 'ログ', phone),
      element('p', 'phone-only phone-turn', phoneTurnLine(view)),
    )
    if (sheet === 'ログ') {
      const log = logElement(view.log)
      markPhoneSheet(log, 'ログ', closeSheet, () => false)
      log.classList.add('phone-sheet--open')
      log.append(phoneCloseElement('閉じる', 'シート-閉じる', closeSheet))
      right.append(log)
      root.append(right)
    }
  }

  if (props.overlay !== undefined) root.append(props.overlay)
  if (props.viewingPile !== undefined) root.append(props.viewingPile)
  if (props.choosePicker !== undefined) root.append(props.choosePicker)
  if (props.dialog !== undefined) root.append(props.dialog)

  if (phone !== undefined) {
    // 開いているシートの外を暗くした背面。押すとシートを閉じる（確認・選ぶシートは自分の層で受ける）。
    if (sheet !== undefined) root.append(phoneBackdropElement(closeSheet))
    // カードを 1 回タップすると、詳細と、そのカードで行える手のシートを出す。押せるカードは、選びかけに入って
    // シートが開く（`index.ts`）。ここで付けるのは、押せないカードの詳細だけを見るシートである。
    // 光っているスクエアの中のユニットには付けない。置き先のスクエアなら、押すとそのスクエアに置く手になる。
    // エリアのスクエアなら、押すとそのスクエアのシートが開き、ユニットの詳細はそのシートが出す。
    for (const node of root.querySelectorAll<HTMLElement>('.card[data-card-id]')) {
      const id = node.dataset.cardId
      if (id === undefined || node.matches('.card--押せる') || node.closest('.picker, .dialog, .square--置き先') !== null) continue

      const showDetail = (): void => phone.send({ kind: '対戦のカードを見る', card: id })
      node.addEventListener('click', showDetail)
      node.addEventListener('keydown', (event) => {
        if (event.repeat || event.target !== node || (event.key !== 'Enter' && event.key !== ' ')) return
        event.preventDefault()
        showDetail()
      })
    }
  }

  if (props.clickMode) wireBoardKeyboard(root)
  // スマートフォンには、乗せたカードを出す詳細の置き場（右の列）が無い。カードの詳細はシートと一覧の上の段に出す。
  if (phone === undefined) wireCardDetailHover(root, detail, props.cardsById, props.detailDefault ?? props.picking?.picked)

  // 押せるもの以外のところを押したら、選びかけを外す（#249）。押せるカードを押した時は、その
  // カードが次の選択になるので外さない。
  const onBlank = props.picking?.onBlank
  if (onBlank !== undefined) {
    root.addEventListener('click', (event) => {
      if (!keepsPicking(event.target)) onBlank()
    })
  }

  return root
}

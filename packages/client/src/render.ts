import { metadataRowsOf } from './card-metadata.js'
import type { MakerCatalog } from '@revolution/engine'

import { FOCUS_KEY_ATTRIBUTE, REGION_ATTRIBUTE, type Region, wireBoardKeyboard } from './board-keyboard.js'
import { highlightedSquares } from './area-highlight.js'
import { CardFace, LEVEL_ICON_URL } from './card-face.js'
import { Flavor, OperationalNote } from './card-notes.js'
import type { FaceOptions } from './card-face.js'
import { starElement } from './card-icons.js'
import { cardTextParagraphs } from './card-text.js'
import { renderDetachedElement } from './detached-render.js'
import { markPhoneSheet, PhoneBackdrop, PhoneClose, PhoneOpen } from './phone-parts.js'
import { grantedAbilitiesBox, grantedParagraphs, keywordsElement } from './granted-keyword.js'
import type { AreaPointerStore } from './area-highlight.js'
import { INITIAL_FOCUS_ATTRIBUTE, ignoreKeyRepeat, onLayerEscape } from './dialog-focus.js'
import type {
  Area,
  CardId,
  ChoiceAnswer,
  Color,
  LegalAction,
  MoveDirection,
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
  PendingAbilityView,
  PhaseView,
  ResultView,
  SideView,
  ShownCardView,
  SmashJudgmentView,
  SquareView,
  TransitionView,
  ZoneView,
} from './view-model.js'
import {
  answersOnlyByDeclining,
  cardInfoRowsOf,
  dimsUnselectable,
  keyOfPosition,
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
 * 盤面をクリックして操作するための手がかり（#94）。押していない時は `undefined`。
 *
 * どれを押せるかはここで決めない。 届いた手が指しているところを `input-model.ts` が
 * すでに並べていて（`pickView`）、ここはそれを描くだけである。
 */
/**
 * 押せるスクエア 1 つ。押した時に何を送るかはここに無い。 置き先なら手を送り
 * （`input-model.ts` の `DestinationView`）、効果が選ばせているなら候補の番号で答える
 * （同 `ChoiceSquareView`）。どちらかは渡す側が知っている。
 */
export interface PickableSquare {
  readonly square: Square
  readonly label: string
  /** エリアごと選んでいる（効果がエリアを選ばせている場面、#278）。`input-model.ts` の同名の型と同じ。 */
  readonly wholeArea?: true
}

export interface BoardPicking {
  readonly pickable: readonly CardId[]
  readonly picked: CardId | undefined
  /** 光らせるスクエア。押す先がカードだけの場面では空か、渡されない。 */
  readonly squares?: readonly PickableSquare[]
  /**
   * エリアごと選んでいる間の、カーソルとフォーカスのあるスクエアの覚え先（`area-highlight.ts`）。
   * 描き直しをまたいで持つので、呼ぶ側（`index.ts`）が渡す。エリアを選ぶ場面でだけ渡される。
   */
  readonly areaPointer?: AreaPointerStore
  /**
   * 「このエリアを選ぶ」のシート（スマートフォン、ADR-0034）が開いている間の、シートを出したスクエア。
   * そのエリアは、カーソルとフォーカスに関わらず強調する。閉じていれば渡されない。
   */
  readonly areaSheet?: Square
  /**
   * 押せる裏向きのカードの置き場所（#127）。行える手を選ぶ場面では渡されない。
   *
   * 裏向きのカードは識別子を持たない（`view-model.ts` の `CardView`）ので、押せるかどうかも
   * 置き場所で引く。どれが押せるかはここで決めないのは、表向きのカードと同じである。
   */
  readonly hidden?: readonly WireCardPosition[]
  /**
   * 光らせる自分のトラップゾーン（#249）。`トラップとしてプレイする` を行える時だけ渡される。
   * 押した時に何を送るかはここに無い（`onTrapZone`）。
   */
  readonly trapZone?: { readonly label: string }
  readonly onTrapZone?: () => void
  /**
   * 山札を押せる（#249）。プランゾーンにカードが無く、プランする手が届いている時だけ渡される。
   * プランゾーンにカードがあれば、山札の場所に見えているそのカードを押す（`pickable`）。
   */
  readonly deck?: { readonly picked: boolean }
  readonly onDeck?: () => void
  readonly onCard: (card: CardId) => void
  /**
   * 選んでいる行動をやめる。コストなど中のカードから選ぶゾーンの枠の近くに出す。やめられない場面
   * （戻れない選択）では渡されない。
   */
  readonly onCancelChoice?: () => void
  readonly onSquare?: (square: Square) => void
  readonly onHidden?: (at: WireCardPosition) => void
  /**
   * 押せるもの以外のところが押された。カードを選んでいる間だけ渡され、選びかけを外す（#249）。
   * 何を押せるかはここで決めない（`keepsPicking` が DOM の目印で見分ける）。
   */
  readonly onBlank?: () => void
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

/** その置き場所の裏向きのカードが押せるか。 */
function picksHidden(picking: BoardPicking | undefined, at: WireCardPosition): boolean {
  const key = keyOfPosition(at)
  return picking?.hidden?.some((each) => keyOfPosition(each) === key) ?? false
}

/** そのカードが押せるか。表向きは識別子で、裏向きは置き場所で引く。 */
function isPickable(card: CardView, picking: BoardPicking | undefined): boolean {
  return card.kind === '裏' ? picksHidden(picking, card.at) : (picking?.pickable.includes(card.id) ?? false)
}

/**
 * 押せるものが 1 つでもあるか。ある間だけ、押せないカード・スクエアを読み上げで「押せません」と
 * 言う（ADR-0033）。何も押せない間（相手の番など）は、全部に付けると耳障りになる。
 */
function hasPressable(picking: BoardPicking | undefined): boolean {
  return (
    picking !== undefined &&
    (picking.pickable.length > 0 ||
      (picking.squares?.length ?? 0) > 0 ||
      (picking.hidden?.length ?? 0) > 0 ||
      picking.trapZone !== undefined ||
      picking.deck !== undefined)
  )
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

/** 盤面のカードの見える面（`CardFace`）の橋渡し（ADR-0078）。 */
function faceElement(card: CardView, options: FaceOptions = {}): HTMLElement {
  return renderDetachedElement(h(CardFace, { card, makerCatalog, ...options }))
}

function cardElement(card: CardView, picking?: BoardPicking, options: FaceOptions = {}): HTMLElement {
  if (card.kind === '裏') {
    // 裏向きのカードも候補になる（プランのコストのスマッシュ、#127）。押せるかどうかは
    // 置き場所で引く。識別子は届いていない。
    const pickable = isPickable(card, picking)
    // `backCardElement()` を使わないのは、向き・押せるかどうかのクラスを付け、中も `faceElement` で
    // 作る盤面のカードだから（山札やデッキの表紙の、飾りだけの裏面とは作りが違う）。
    const back = element('div', `card card--back card--${card.orientation}${pickable ? ' card--押せる' : ''}`)
    // 押せることを色だけで区別させないのは、表向きのカードと同じである（#94）。
    back.setAttribute('aria-label', `裏向きのカード（${card.orientation}）${pickable ? '（押せます）' : ''}`)
    if (pickable && picking?.onHidden !== undefined) {
      const at = card.at
      const onHidden = picking.onHidden
      back.addEventListener('click', () => onHidden(at))
      // 押せる裏向きのカードは、キーボードでも押せる（ADR-0033）。
      back.setAttribute('role', 'button')
      back.tabIndex = 0
      back.dataset[FOCUS_KEY_ATTRIBUTE] = `h:${keyOfPosition(at)}`
    }
    back.append(faceElement(card))
    return back
  }

  // 継続効果でデータが変わっていることは、文字（`BP1000→2000`）で分かる。色は添えるだけで、
  // それだけに頼らない（#91）。
  const modified = card.modified === undefined ? '' : ' card--変更あり'
  // 押せるかどうかも色だけで区別させない。押せるカードは `aria-label` にもそう出す（#94）。
  const pickable = isPickable(card, picking)
  const picked = picking?.picked === card.id
  const state = `${pickable ? ' card--押せる' : ''}${picked ? ' card--選択中' : ''}`
  const color = `card--色-${primaryColorOf(card.colors)}`
  const node = element('div', `card card--${card.orientation} card--${card.controlledBy}${modified}${state} ${color}`)
  // 乗せた・フォーカスしたカードをカードの詳細に出すための手がかり（`wireCardDetailHover`）。
  node.dataset.cardId = card.id
  // キーボードでも詳細を出せるようにする。マウスを乗せるだけの形にすると触れない人が出る。
  node.tabIndex = 0
  const how = picked ? '（選択中）' : pickable ? '（押せます）' : hasPressable(picking) ? '（押せません）' : ''
  node.setAttribute('aria-label', `${card.controlledBy}の${card.name}${how}`)
  if (pickable && picking !== undefined) {
    const id = card.id
    node.addEventListener('click', () => picking.onCard(id))
  }

  node.append(faceElement(card, options))
  // 色だけで区別させない。色を見分けられない人にも分かるように、文字でも出す。面の外側に
  // 置くので、フリーズで面が寝ても札は寝ない（ADR-0027）。
  node.append(element('span', 'card__whose', card.controlledBy))

  return node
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
 * 押すと中身の一覧が開く（`pickerElement` の「見る」）。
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

/**
 * 描き直しても、スクロールした位置を戻す印（`index.ts` の `draw`）。
 *
 * 命令的に組み立てる対戦画面は、描き直すたびに要素を作成し直す。長い一覧が毎回先頭へ戻ると続けて
 * 選べないので、属性の付いた要素の位置を戻す。縦（`scrollTop`）だけでなく横（`scrollLeft`）も戻す
 * （`index.ts` の `scrollPositions`）。要素が残る部品の画面には付けない（ADR-0078）。
 */
export const KEEP_SCROLL = 'keepScroll'

/**
 * 描き直しても、手を置いていた要素に手を戻す印（`index.ts` の `draw`）。
 *
 * 付けるのは入力欄だけではない。押したあとに画面が作成し直される要素にも付ける。戻さないと、押すたびに
 * フォーカスが文書の先頭へ移る。入力欄なら、打っていた位置も戻す。値は画面の中で重ならない名前にする。
 * 要素が残る部品の画面には付けない（ADR-0078）。
 */
export const KEEP_FOCUS = 'keepFocus'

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

/** 聞くダイアログで押せるもの。 */
export interface AskHandlers {
  readonly onChoose: (option: AskOption) => void
  /** やめる。ダイアログを閉じて、カードを選んでいない状態に戻る。何も送らない。 */
  readonly onCancel: () => void
}

/**
 * 選んだカードの手を聞くダイアログ（#249）。画面の中に重ねる。ブラウザの確認ダイアログは
 * 使わない（`building-dialogs.tsx` の `ConfirmDialog` と同じ）。
 *
 * 手が 1 つなら確認（左にキャンセル、右に手）、2 つ以上なら選ぶ（手を縦に並べ、最後にキャンセル）。
 * 見出し（カード名）と何を聞いているかは、読み上げに結び付ける。最初の手に手を置く——デッキ構築の
 * 確認は戻せないことを聞くのでキャンセルに置くが、ここは手を行うために出しているので、Enter で
 * そのまま進める。Esc・暗くしたところを押すのは、キャンセルと同じ。
 *
 * 手を送ったあとは、返事（盤面など）が届いて描き直されるまで、このダイアログは古い画面のまま残る。
 * その間に押されると 2 通目が送られるので、送った時点ですべてのボタンを押せなくし、通信中であることを
 * 出す。送った手は取り消せないので、キャンセルも Esc も効かせない。アニメーションは使わない（描き直しで
 * 作り直されるため、ADR-0027）。返事より先に描き直されたときは、送ったかどうかを呼ぶ側が `sentBefore` で渡し、
 * 作った時点から止めておく（#253）。
 *
 * スマートフォン（ADR-0034）では、下からのシートになる（見た目は `style.css`）。右の列が無いので、`detail`
 * （カードの詳細）を一番上の段に一緒に出す。手が 1 つも無いときは、カードの詳細を見るだけのシートで、
 * 閉じる口は「閉じる」にする。
 */
export function askElement(view: AskView, handlers: AskHandlers, detail?: HTMLElement, sentBefore = false): HTMLElement {
  const layer = element('div', 'dialog')
  const box = element('div', 'dialog__box')
  box.setAttribute('role', 'dialog')
  box.setAttribute('aria-modal', 'true')
  const title = element('h2', 'dialog__title', view.heading)
  title.id = 'dialog-title'
  const lead = element('p', 'dialog__lead', view.lead)
  lead.id = 'dialog-lead'
  // 見出しが場所の名前のときだけ、そこにあるカードの名前を見出しと聞く文の間に置く。
  const subject = view.subject === undefined ? undefined : element('p', 'dialog__subject', view.subject)
  if (subject !== undefined) subject.id = 'dialog-subject'
  box.setAttribute('aria-labelledby', title.id)
  box.setAttribute('aria-describedby', subject === undefined ? lead.id : `${subject.id} ${lead.id}`)
  // 送っている間の表示の場所。読み上げに伝わるよう、中身が空のうちから置いておく。
  const sending = element('p', 'dialog__sending')
  sending.setAttribute('role', 'status')
  if (detail !== undefined) box.append(detail)
  box.append(title, ...(subject === undefined ? [] : [subject]), lead, sending)

  let sent = false
  // 手を置ける箱にする（Tab の止まる先には加えない）。送ったあと、押せなくしたボタンから手を移す先。
  box.tabIndex = -1
  const onSent = (): void => {
    sent = true
    // ボタンを押せなくすると、そこにあった手が外れる。先に箱へ移して、「通信中…」を読み上げさせる。
    if (box.contains(document.activeElement)) box.focus({ preventScroll: true })
    box.setAttribute('aria-busy', 'true')
    sending.textContent = '通信中…'
    for (const each of box.querySelectorAll('button')) each.disabled = true
  }
  const choose = (option: AskOption): HTMLElement =>
    button(
      option.label,
      () => {
        if (sent) return
        // 行き先を絞るだけの選択肢は何も送らず、すぐ描き直されるので、待つことが無い。
        if ('send' in option) onSent()
        handlers.onChoose(option)
      },
      view.options.length === 1,
    )
  const onCancel = (): void => {
    if (!sent) handlers.onCancel()
  }
  const cancel = button(view.options.length === 0 ? '閉じる' : 'キャンセル', onCancel)
  const first = view.options[0]
  if (view.options.length === 1 && first !== undefined) {
    const row = element('div', 'dialog__row')
    row.append(cancel, choose(first))
    box.append(row)
  } else {
    const actions = element('div', 'dialog__actions')
    for (const option of view.options) actions.append(choose(option))
    if (view.options.length > 0) box.append(actions)
    const foot = element('div', 'dialog__cancel')
    foot.append(cancel)
    box.append(foot)
  }
  layer.append(box)
  // 描き直しの前に送っていたなら、作った時点で止める（#253）。
  if (sentBefore) onSent()

  // Esc は、手がどこにあっても一番上の層が受ける（`index.ts` の窓全体の Esc が、ここへ回す）。
  onLayerEscape(layer, onCancel)
  ignoreKeyRepeat(layer)
  // 重ねた層の外側（暗くしたところ）を押しても、やめる。
  layer.addEventListener('click', (event) => {
    if (event.target === layer) onCancel()
  })
  // 手を置くのは、開いたときの 1 回だけ（`dialog-focus.ts`）。ここで毎回置くと、描き直すたびに先頭へ戻る。

  return layer
}

/** 「このエリアを選ぶ」のシートで押せるもの。 */
export interface AreaSheetHandlers {
  /** 「このエリアを選ぶ」を押した。答え（候補の番号）を送る。 */
  readonly onChoose: () => void
  /** 閉じる。何も送らない。 */
  readonly onClose: () => void
}

/**
 * 効果がエリアを選ばせている間、光っているスクエアを押したときの下からのシート（スマートフォン、ADR-0034）。
 *
 * 並びは、見出し（そのエリアの呼び名）→ そのスクエアにいるユニットの詳細（空きスクエアなら無い）→ 聞く文 →
 * 「通信中…」→ ボタン。詳細が先に来る確認・選ぶシートと違い、見出しを一番上に置く。見出しがカードでなくエリアを
 * 指し、何を選ぶシートかを最初に伝えるため。強調したエリアがシートに隠れる場面でも、見出しが選ぶ対象を伝える。
 * 一番下に「このエリアを選ぶ」と「閉じる」を縦に並べ、「このエリアを選ぶ」を押して初めて答えを送る。
 *
 * 詳細が多くても見出しとボタンが画面から出ないよう、詳細だけを包む枠（`dialog__details`）が縦に送れる。
 * 開いた直後の手は「閉じる」に置く。送った答えは取り消せないので、戻せないことを聞く確認として扱う。
 *
 * 送ったかどうか（`sent`）は呼ぶ側の状態（`phone.ts` の `areaSheetSent`）が持つ。送ったあとは返事が届くまで、
 * ボタンを押せなくして「通信中…」を出し、閉じる口（閉じる・Esc・背面）も効かせない。描き直されても同じ。
 */
export function areaSheetElement(
  heading: string,
  details: readonly HTMLElement[],
  sent: boolean,
  handlers: AreaSheetHandlers,
): HTMLElement {
  const layer = element('div', 'dialog dialog--エリア')
  const box = element('div', 'dialog__box')
  box.setAttribute('role', 'dialog')
  box.setAttribute('aria-modal', 'true')
  const title = element('h2', 'dialog__title', heading)
  title.id = 'dialog-title'
  const lead = element('p', 'dialog__lead', 'このエリアを選びますか')
  lead.id = 'dialog-lead'
  box.setAttribute('aria-labelledby', title.id)
  box.setAttribute('aria-describedby', lead.id)
  const sending = element('p', 'dialog__sending')
  sending.setAttribute('role', 'status')
  box.append(title)
  if (details.length > 0) {
    const frame = element('div', 'dialog__details')
    frame.append(...details)
    box.append(frame)
  }
  box.append(lead, sending)

  // 手を置ける箱にする（Tab の止まる先には加えない）。送ったあと、押せなくしたボタンから手を移す先。
  box.tabIndex = -1
  // 押した直後から、描き直しを待たずに止める。描き直したあとの分は、呼ぶ側の状態が `sent` で渡す。
  let locked = sent
  const onClose = (): void => {
    if (!locked) handlers.onClose()
  }
  const lockSent = (): void => {
    // ボタンを押せなくすると、そこにあった手が外れる。先に箱へ移して、「通信中…」を読み上げさせる。
    if (box.contains(document.activeElement)) box.focus({ preventScroll: true })
    box.setAttribute('aria-busy', 'true')
    sending.textContent = '通信中…'
    for (const each of box.querySelectorAll('button')) each.disabled = true
  }
  const onChoose = (): void => {
    if (locked) return
    locked = true
    lockSent()
    handlers.onChoose()
  }
  const choose = button('このエリアを選ぶ', onChoose, true)
  const actions = element('div', 'dialog__actions')
  actions.append(choose)
  const close = button('閉じる', onClose)
  close.setAttribute(INITIAL_FOCUS_ATTRIBUTE, '')
  const foot = element('div', 'dialog__cancel')
  foot.append(close)
  box.append(actions, foot)
  layer.append(box)
  if (sent) lockSent()

  onLayerEscape(layer, onClose)
  ignoreKeyRepeat(layer)
  layer.addEventListener('click', (event) => {
    if (event.target === layer) onClose()
  })

  return layer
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

/** フェイズ・ターンの切り替わりを知らせる 1 行（#96）。 */
function transitionElement(view: TransitionView): HTMLElement {
  return element('p', 'transition-banner', view.heading)
}

/** 決着。画面全体を暗くし、光条を背負った大きな文字と帯で出す（ADR-0027）。 */
function resultElement(result: ResultView): HTMLElement {
  const node = element('div', `result result--${result.kind}`)
  const burst = element('div', 'result__burst')
  burst.setAttribute('aria-hidden', 'true')
  node.append(burst)

  const ribbon = element('div', 'result__ribbon')
  ribbon.append(element('p', 'result__label', result.label))
  node.append(ribbon)

  return node
}

/**
 * 演出を重ねる層（#96・#104）。
 *
 * 盤面の上に重ねるだけで、押せる場所は塞がない（`style.css` の `.overlay-layer` の
 * `pointer-events: none`）。いつ消すかはここでは決めない。溜めない出し方の管理は
 * `index.ts` のタイマーの仕事である——フェイズ・ターンの切り替わりも効果解決のカットインも、
 * 同じ待ち行列を通って出る（`view-model.ts` の `Overlay`）。
 *
 * `result` を渡すと、決着の帯も同じ層に重ねる。こちらは溜めない演出とは別で、消えずに
 * 出続ける——決着した後は打てる手が無くなる（ADR-0010）ので、時間で消す理由が無い。
 *
 * `onLeave` を渡すと、決着の帯の下、画面の中央下部に「ロビーに戻る」を出す（ADR-0027）。
 * 決着した後に押すのはこれだけなので、左の列の操作パネルではなく目に入る所に置く。層は
 * 押せない作りなので、このボタンだけ押せるようにしてある（`style.css` の `.result__leave`）。
 */
export function overlayElement(overlay: Overlay, result?: ResultView, onLeave?: () => void): HTMLElement {
  const kind = result === undefined ? '' : ` overlay-layer--結果-${result.kind}`
  const node = element('div', `overlay-layer${kind}`)
  for (const view of overlay.transitions) node.append(transitionElement(view))

  for (const view of overlay.cutIns) {
    const cutIn = element('div', `cut-in cut-in--${view.whose}`)
    // 誰の効果かを色だけで区別させない。文字でも出す。
    cutIn.append(element('span', 'cut-in__whose', view.whose))
    cutIn.append(element('p', 'cut-in__heading', view.heading))

    const lines = element('div', 'cut-in__lines')
    for (const line of view.lines) lines.append(element('p', 'cut-in__line', line))
    cutIn.append(lines)

    node.append(cutIn)
  }

  if (result !== undefined) node.append(resultElement(result))
  if (result !== undefined && onLeave !== undefined) {
    const leave = element('div', 'result__leave')
    leave.append(button('ロビーに戻る', onLeave, true))
    node.append(leave)
  }

  return node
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

/** 移動方向の表示。ムーブアイコンを持たなければ「なし」。 */
function moveIconLabel(directions: readonly MoveDirection[]): string {
  return directions.length === 0 ? 'なし' : directions.join('・')
}

/** カードの詳細の、拡大した面の下に添える補足の 1 行。 */
function detailNoteOf(card: CardView & { readonly kind: '表' }): string {
  const notes = [`${card.controlledBy}のカード`]
  if (card.ownedBy !== undefined) notes.push(`持ち主：${card.ownedBy}`)
  if (card.orientation === 'フリーズ') notes.push('フリーズ')
  if (card.modified?.bp !== undefined) notes.push(`BP ${card.bp}→${card.modified.bp}`)
  if (card.modified?.sp !== undefined) notes.push(`SP ${card.sp}→${card.modified.sp}`)
  if (card.modified?.moveIcon !== undefined) notes.push(`移動方向 ${moveIconLabel(card.moveIcon)}→${moveIconLabel(card.modified.moveIcon)}`)
  if (card.damage > 0) notes.push(`ダメージ ${card.damage}`)

  return notes.join('／')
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

/** 運用の注記の枠（`OperationalNote`）の橋渡し。 */
function operationalNoteElement(lines: readonly string[]): HTMLElement {
  return renderDetachedElement(h(OperationalNote, { lines }))
}

/**
 * 誘発待ちの枠（ADR-0063）。そのカードを対象にしている、作成された誘発型能力を 1 つにつき 1 行で並べる。
 * 作成したカードが対象のカード自身と違う時だけ、行の末に名前を添える。印刷されたテキストではないので、
 * 面の外に、注記の枠と違う色の枠で表示する。
 */
function pendingAbilitiesElement(pending: readonly PendingAbilityView[]): HTMLElement {
  const box = element('div', 'detail__pending')
  box.append(element('p', 'detail__pending-title', '誘発待ち'))
  for (const each of pending) box.append(element('p', '', each.by === undefined ? each.text : `${each.text}（${each.by}）`))

  return box
}

/** 拡大した面と、運用の注記・誘発待ち（持つカードだけ）と、その下の補足の 1 行。 */
function detailParts(card: CardView & { readonly kind: '表' }): HTMLElement[] {
  const noted = card.operationalNote.length > 0
  const waiting = card.pending.length > 0
  const granted = card.modified?.grantedAbilities ?? []
  const big = element(
    'div',
    `card card--${card.controlledBy} card--色-${primaryColorOf(card.colors)} card--拡大${noted ? ' card--注記つき' : ''}${waiting ? ' card--誘発待ちつき' : ''}`,
  )
  big.append(faceElement(card, { big: true }))

  const annotations = element('div', 'detail__annotations')
  const metadata = element('dl', 'detail__metadata')
  for (const row of metadataRowsOf(card, makerCatalog)) metadata.append(element('dt', '', row.label), element('dd', '', row.value))
  if (metadata.childElementCount > 0) annotations.append(metadata)
  if (noted) annotations.append(operationalNoteElement(card.operationalNote))
  if (waiting) annotations.append(pendingAbilitiesElement(card.pending))
  if (granted.length > 0) annotations.append(grantedAbilitiesBox(granted))

  return [big, annotations, element('p', 'detail__note', detailNoteOf(card))]
}

/**
 * スマートフォンのカードの詳細。左にカードの面、右に文字でカードの情報を全部書く（デッキを組む画面の
 * 詳細と同じ並べ方、ADR-0028）。右の列が無く、面だけでは能力テキストが読み切れないため。
 *
 * 面は、カードの一覧と同じ小さな面（拡大しない）にする。拡大した面は、小さい枠では内容が収まらず潰れる。
 * 能力テキストと運用の注記を含む情報は、右の欄で読む。
 * 面の高さを超える分は、右の欄だけを縦に送る（面と欄が枠をはみ出さない）。
 */
function phoneDetailParts(card: CardView & { readonly kind: '表' }): HTMLElement[] {
  const noted = card.operationalNote.length > 0
  const face = element('div', `card card--${card.controlledBy} card--色-${primaryColorOf(card.colors)}`)
  face.append(faceElement(card))

  const info = element('div', 'detail__info')
  // スターは名前の前に出す（デッキを組む画面の詳細と同じ。行を増やさない）。
  const name = element('div', 'detail__name')
  name.append(
    ...[starElement(card.stars, false), starElement(card.reverseStars, true)].filter(
      (each): each is HTMLElement => each !== undefined,
    ),
    document.createTextNode(card.name),
  )
  info.append(name)
  const rows = element('dl', 'detail__rows')
  for (const row of [...cardInfoRowsOf(card), ...metadataRowsOf(card, makerCatalog)]) rows.append(element('dt', '', row.label), element('dd', '', row.value))
  info.append(rows)
  if (card.artwork?.flavor) info.append(flavorElement(card.artwork.flavor, card.colors, card.type))
  if (card.text.length > 0 || card.grantedKeywords.length > 0) {
    const text = element('div', 'detail__text')
    text.append(...cardTextParagraphs(card.text), ...grantedParagraphs(card.grantedKeywords))
    info.append(text)
  }
  if (noted) info.append(operationalNoteElement(card.operationalNote))
  if (card.pending.length > 0) info.append(pendingAbilitiesElement(card.pending))
  const granted = card.modified?.grantedAbilities ?? []
  if (granted.length > 0) info.append(grantedAbilitiesBox(granted))
  info.append(element('p', 'detail__note', detailNoteOf(card)))

  return [face, info]
}

function fillDetailPanel(node: HTMLElement, card: (CardView & { readonly kind: '表' }) | undefined): void {
  if (card === undefined) {
    node.replaceChildren(detailGuideElement())
    return
  }

  node.replaceChildren(...detailParts(card), element('p', 'detail__read-guide', 'Dキーで詳細へ・Escキーでカードへ'))
  for (const [selector, label] of [['.card__lines', 'カードの本文'], ['.detail__annotations', '注記・誘発待ち・与えられた能力']] as const) {
    const region = node.querySelector<HTMLElement>(selector)
    if (region === null || region.childElementCount === 0) continue
    region.tabIndex = 0
    region.setAttribute('role', 'region')
    region.setAttribute('aria-label', label)
  }
}

/**
 * カードの詳細（スマートフォン、ADR-0034）。右の列が無いので、シートの上の段・一覧の上の段に出す。
 * 見せるカードが無いとき（表が見えていない、まだ何も押していない）は、`guide` があればその案内を出し、
 * 無ければ何も出さない（`undefined`）。
 */
function phoneDetailElement(card: CardView | undefined, className: string, guide?: string): HTMLElement | undefined {
  const shown = card?.kind === '表' ? card : undefined
  if (shown === undefined && guide === undefined) return undefined

  const node = element('div', `phone-only ${className}`)
  node.setAttribute('aria-live', 'polite')
  if (shown === undefined) node.append(element('p', 'detail__none', guide))
  else node.append(...phoneDetailParts(shown))

  return node
}

/** 選んだカードで行える手を並べるシートの上の段に出す、カードの詳細。 */
export function sheetDetailElement(card: CardView | undefined): HTMLElement | undefined {
  return phoneDetailElement(card, 'dialog__detail')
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

/** 一覧の問いの文の `id`。一覧が重なっても、同じ `id` を持たないようにする。 */
let pickerSequence = 0

/**
 * カードの一覧を包む枠（ADR-0027）。捨札・リムーブを見る一覧と、効果で選ばせる一覧の両方が使う。
 * ブラウザ標準のダイアログは使わず、画面の中に重ねる。右の列（カードの詳細）は覆わない
 * ——一覧のカードに乗せて詳細を読みながら選べる（`wireCardDetailHover` が拾う）。
 */
function pickerElement(
  kind: '見る' | '選ぶ',
  title: string,
  lead: string | undefined,
  cards: readonly HTMLElement[],
  foot: HTMLElement,
  sending?: HTMLElement,
  /** Esc を押したときの動き。手がどこにあっても、一番上の層が受ける（ADR-0033）。 */
  onEscape?: () => void,
  /** スマートフォンで、見出しの下に出す、最後に押したカードの詳細（ADR-0034）。 */
  detail?: HTMLElement,
): HTMLElement {
  const node = element('div', `picker picker--${kind}`)
  node.setAttribute('role', 'dialog')
  node.setAttribute('aria-modal', 'true')
  node.setAttribute('aria-label', title)
  // 手を置ける箱にする（Tab の止まる先には加えない）。
  node.tabIndex = -1
  if (onEscape !== undefined) onLayerEscape(node, onEscape)
  ignoreKeyRepeat(node)

  const box = element('div', 'picker__box')
  const head = element('div', 'picker__head')
  head.append(element('h2', 'picker__title', title))
  if (lead !== undefined) {
    const leadNode = element('p', 'picker__lead', lead)
    // 続けて届いた選択で問いの文が変わっても、読み上げで伝わるように、箱の説明に結ぶ。
    leadNode.id = `picker-lead-${++pickerSequence}`
    node.setAttribute('aria-describedby', leadNode.id)
    head.append(leadNode)
  }
  if (sending !== undefined) head.append(sending)
  box.append(head)
  if (detail !== undefined) box.append(detail)

  const list = element('div', 'picker__cards')
  for (const card of cards) list.append(card)
  box.append(list)

  box.append(foot)
  node.append(box)

  return node
}

/**
 * スマートフォンで、カードの一覧の上の段に出す詳細と、カードを押したときの動き（ADR-0034）。
 * 一覧は画面いっぱいに出て右の列が無いので、最後に押したカードの詳細を一覧の上に出す。
 */
export interface PhoneListOptions {
  /** 最後に押したカード。まだ押していなければ `undefined`（案内を出す）。 */
  readonly shown: CardView | undefined
  /**
   * カードを押した。覚えるだけで、描き直すかは `redraw` で言う。押すことがそのまま描き直しになる
   * 一覧（選ぶ一覧）は、`redraw` を偽にして二重に描かない。
   */
  readonly onShow: (card: CardId, redraw: boolean) => void
}

/** 捨札・リムーブ・エネルギー・スマッシュの中身を見る一覧で、スマートフォンだけが足すもの。 */
export interface PhoneViewList extends PhoneListOptions {
  readonly whose: '自分' | '相手'
}

const LIST_DETAIL_GUIDE = 'カードを押すと、ここに詳細が出ます。'

function listDetailElement(phone: PhoneListOptions): HTMLElement | undefined {
  return phoneDetailElement(phone.shown, 'picker__detail', LIST_DETAIL_GUIDE)
}

/** 指でも、Enter・Space でも押せるものにする。 */
function pressable(node: HTMLElement, onPress: () => void): void {
  node.setAttribute('role', 'button')
  node.tabIndex = 0
  node.addEventListener('click', onPress)
  node.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    onPress()
  })
}

/** 指で押せるカードにする。押すと詳細に出す（`id` が無い裏向きは、押せるものにしない）。 */
function tapToShow(node: HTMLElement, onTap: (id: CardId) => void): void {
  const id = node.dataset.cardId
  if (id === undefined) return

  pressable(node, () => onTap(id))
}

/** 一覧の問いの文。ゾーンによって、見るときに知っておくことが違う。 */
function viewLeadOf(zone: ZoneView['zone']): string {
  switch (zone) {
    case 'エネルギーゾーン':
      return 'フリーズしているカードは横向き'
    case 'スマッシュゾーン':
      return '裏向きのカードは中身を見られません'
    default:
      return '上にあるカードほど後から置かれたカード'
  }
}

/**
 * 捨札・リムーブの中身を見る一覧（ADR-0027）。並べて、「閉じる」だけを置く。
 *
 * スマートフォン（ADR-0034）では、エネルギー・スマッシュの中身もこの一覧で見る。誰のものかを見出しに足し、
 * 上の段に最後に押したカードの詳細を出す。
 */
export function viewPileElement(zone: ZoneView, onClose: () => void, phone?: PhoneViewList): HTMLElement {
  const cards = zone.cards.map((card) => cardElement(card))
  const foot = element('div', 'picker__foot')
  foot.append(button('閉じる', onClose))
  if (phone === undefined) {
    return pickerElement('見る', `${zone.zone}（${zone.count}）`, viewLeadOf(zone.zone), cards, foot, undefined, onClose)
  }

  for (const node of cards) tapToShow(node, (id) => phone.onShow(id, true))

  return pickerElement(
    '見る',
    `${phone.whose}の${zone.zone}（${zone.count}）`,
    viewLeadOf(zone.zone),
    cards,
    foot,
    undefined,
    onClose,
    listDetailElement(phone),
  )
}

/**
 * 送ったあと、返事が届いて描き直されるまで、押す先をすべて押せなくする（ADR-0031）。「選ぶ」一覧と
 * エネルギー・スマッシュから払う一覧が同じ止め方をする。残ったままの一覧で押されると、2 通目が
 * 送られる。返事より先に描き直されたときは、呼ぶ側が送ったかどうかを渡し、作った時点で `lock` する（#253）。
 */
function senderLock(): {
  readonly sending: HTMLElement
  readonly isSent: () => boolean
  readonly bind: (root: HTMLElement) => void
  /** すぐに押せなくする（人が押したのではなく、続きを自動で送っている時）。 */
  readonly lock: () => void
  readonly once: <Args extends unknown[]>(run: (...args: Args) => void) => (...args: Args) => void
} {
  const sending = element('p', 'picker__sending')
  sending.setAttribute('role', 'status')
  let sent = false
  let root: HTMLElement | undefined
  const lock = (): void => {
    sent = true
    // 押せなくしたボタンから手が外れる。先に一覧の箱へ移して、「通信中…」を読み上げさせる。
    if (root?.contains(document.activeElement) === true) root.focus({ preventScroll: true })
    sending.textContent = '通信中…'
    // `role="dialog"` を持つ外側の要素に付ける（確認ダイアログと同じ、`askElement`）。
    root?.setAttribute('aria-busy', 'true')
    for (const each of root?.querySelectorAll<HTMLElement>('button, [role="button"]') ?? []) {
      if (each instanceof HTMLButtonElement) {
        each.disabled = true
        continue
      }
      each.setAttribute('aria-disabled', 'true')
      // 押せなくしたあとも「押せます」と読み上げない。選びかけの「（選択中）」は残す。
      const label = each.getAttribute('aria-label')
      if (label !== null) each.setAttribute('aria-label', label.replace('（押せます）', ''))
    }
  }

  return {
    sending,
    isSent: () => sent,
    bind: (node) => {
      root = node
    },
    lock,
    once:
      <Args extends unknown[]>(run: (...args: Args) => void) =>
      (...args: Args): void => {
        if (sent) return
        lock()
        run(...args)
      },
  }
}

/** 払う一覧で押せるもの。 */
export interface ChooseZoneHandlers {
  /** 行動をやめる。やめられない場面では渡されない。 */
  readonly onCancel?: () => void
  /** 何も送らずに一覧を閉じる。選ぶのを待たれている間は、囲んだゾーンのボタンから開き直せる。 */
  readonly onClose: () => void
}

/**
 * エネルギー・スマッシュから払うカードを選ぶ一覧（スマートフォン、ADR-0034）。コストの選択中に、
 * 払うカードがあるゾーンのボタンから開く。払えるゾーンが両方なら（プランのコスト）、2 つを「エネルギー」
 * 「スマッシュ」の見出しで分けて 1 つにまとめる。
 *
 * 払うカードを 1 回押すと、その 1 枚を払う。答えは 1 枚ずつ送る（ADR-0008）ので、PC のクリックモードで
 * 盤面のカードを押したときと同じく、確かめる段を挟まない。払う候補でないカード（フリーズしているなど）は、
 * 詳細を上の段に出すだけ。裏向きのスマッシュも、払う候補なら押せる（置き場所で答える、#127）。
 * 答えたあとの盤面でいったん閉じ、選択が続けば開き直す（`pay-list.ts`）ので、続けて次の 1 枚を選べる。
 *
 * 一覧の下には、「この行動をやめる」（やめられるときだけ）と、何も送らずに戻る「閉じる」を置く。
 * 送ったあとの止め方は「選ぶ」一覧と同じ（`senderLock`）。`picking` が無いとき（演出が出ている間、
 * 繋がっていない間）は、押せるカードの無い一覧になる。
 */
export function chooseZoneListElement(
  zones: readonly ZoneView[],
  whose: '自分' | '相手',
  picking: BoardPicking | undefined,
  rawHandlers: ChooseZoneHandlers,
  phone: PhoneListOptions,
  /** 描き直しの前に、もう答えを送っていたか（#253）。作った時点から止めておく。 */
  sent = false,
): HTMLElement {
  const lock = senderLock()
  const handlers: ChooseZoneHandlers = {
    onClose: () => {
      if (!lock.isSent()) rawHandlers.onClose()
    },
    ...(rawHandlers.onCancel === undefined ? {} : { onCancel: lock.once(rawHandlers.onCancel) }),
  }

  const sectionOf = (zone: ZoneView): HTMLElement => {
    const name = zone.zone.replace(/ゾーン$/, '')
    const section = element('section', 'picker__section')
    section.dataset.zone = zone.zone
    section.setAttribute('role', 'group')
    const title = element('h3', 'picker__section-title', name)
    title.id = `picker-zone-${++pickerSequence}`
    section.setAttribute('aria-labelledby', title.id)

    const cards = element('div', 'picker__cards')
    for (const card of zone.cards) {
      const node = cardElement(card)
      const pickable = isPickable(card, picking)
      if (card.kind === '表') {
        const id = card.id
        node.classList.toggle('card--押せる', pickable)
        node.classList.toggle('card--選べない', !pickable)
        node.setAttribute('aria-label', `${card.controlledBy}の${card.name}${pickable ? '（押せます）' : '（選べません）'}`)
        pressable(node, () => {
          // 払う候補でないカードは、詳細を見るだけ。何も送らない。
          if (!pickable) return phone.onShow(id, true)

          // 払うと描き直すので、詳細は覚えるだけにして二重に描かない。
          phone.onShow(id, false)
          lock.once(() => picking?.onCard(id))()
        })
      } else if (pickable) {
        // 裏向きは識別子が無いので、置き場所で答える。候補でない札は、押せるものにしない。
        const at = card.at
        node.classList.add('card--押せる')
        pressable(node, () => lock.once(() => picking?.onHidden?.(at))())
      }
      cards.append(node)
    }
    section.append(title, cards)

    return section
  }

  const names = zones.map((zone) => zone.zone.replace(/ゾーン$/, ''))
  const area = element('div', 'picker__zones')
  area.dataset[KEEP_SCROLL] = '払う一覧'
  area.append(...zones.map(sectionOf))

  const foot = element('div', 'picker__foot')
  if (handlers.onCancel !== undefined) foot.append(button('この行動をやめる', handlers.onCancel))
  foot.append(button('閉じる', handlers.onClose))

  // Esc は「閉じる」と同じ。何も送らない。行動そのものを取り消すのは「この行動をやめる」だけ（ADR-0033）。
  const root = pickerElement(
    '選ぶ',
    `${whose}の${names.join('・')}`,
    '支払うカードを押してください（押すとその 1 枚を払います。フリーズしているカードは選べません）',
    [],
    foot,
    lock.sending,
    handlers.onClose,
    listDetailElement(phone),
  )
  // 見出しで分けた並びを、カードの並びの代わりに置く（カードの並びの箱は、各ゾーンの中にある）。
  root.querySelector('.picker__box > .picker__cards')?.replaceWith(area)
  lock.bind(root)
  if (sent) lock.lock()

  return root
}

/** 「選ぶ」一覧で押せるもの。 */
export interface ChoosePickerHandlers {
  /** カードを押した。もう一度押すと選び直しになる（`choosePickerElement` が渡す番号）。 */
  readonly onPick: (index: number | undefined) => void
  readonly onConfirm: (index: number) => void
  readonly onDecline: () => void
  readonly onRewind: () => void
  readonly onCancel: () => void
}

/**
 * 効果で山札などから選ばせる一覧（ADR-0027）。盤面に見えていない置き場から選ぶ場面だけに
 * 使う。盤面のユニットを選ぶ場合は盤面・ボタンのままである（`showsChoicePicker`）。
 *
 * 見えている候補はカードの面をそのまま並べる。見えていない候補（`WireCandidate` の
 * `見えていない`）は中身を見せられないので、裏面と位置を示す読み上げの文だけにする。
 *
 * 押すと選びかけになり（`onPick`）、もう一度「これに決める」を押して答える（ADR-0008）。
 *
 * 候補が全部能力のとき（`isAbilityChoice`、ADR-0031）は、カードの面のかわりに文字の札を並べる。
 * 呼び名は `abilityLabels` が候補と同じ並びで渡す。
 *
 * 答えを送ったあとは、返事が届いて描き直されるまで、すべての押す先を押せなくして「通信中…」を
 * 出す（ADR-0031）。残ったままの一覧で押されると、2 通目がサーバに断られる。
 */
export function choosePickerElement(
  asking: string,
  candidates: readonly { readonly index: number; readonly candidate: WireCandidate }[],
  cardOf: (id: CardId) => CardView | undefined,
  picked: number | undefined,
  mayDecline: boolean,
  mayRewind: boolean,
  mayCancel: boolean,
  rawHandlers: ChoosePickerHandlers,
  abilityLabels: readonly string[] = [],
  /**
   * スマートフォンのときだけ渡す（ADR-0034）。一覧の上の段に出す、最後に押した札・カードの詳細
   * （能力なら発生源のカード）。
   */
  phone?: PhoneListOptions,
  /** 描き直しの前に、もう答えを送っていたか（#253）。作った時点から止めておく。 */
  sent = false,
): HTMLElement {
  const lock = senderLock()
  const { sending, once } = lock
  const handlers: ChoosePickerHandlers = {
    // 選びかけは何も送らない。もう送ったあとは動かさない。
    onPick: (index) => {
      if (!lock.isSent()) rawHandlers.onPick(index)
    },
    onConfirm: once(rawHandlers.onConfirm),
    onDecline: once(rawHandlers.onDecline),
    onRewind: once(rawHandlers.onRewind),
    onCancel: once(rawHandlers.onCancel),
  }

  const abilityOnly = candidates.length > 0 && candidates.every(({ candidate }) => candidate.kind === '能力')
  const cards = candidates.map(({ index, candidate }) => {
    const isPicked = picked === index
    const how = isPicked ? '（選択中）' : '（押せます）'
    const node =
      candidate.kind === '能力'
        ? (() => {
            const built = element('div', 'picker__ability', abilityLabels[index] ?? '発生源のない能力')
            built.setAttribute('aria-label', `${abilityLabels[index] ?? '発生源のない能力'}${how}`)
            // 乗せた・フォーカスした札の発生源のカードを、右の列の詳細に出す（`wireCardDetailHover`）。
            // 何をする能力かは通信に載らないので、出せるのはカードのテキストまでである。
            if (candidate.source !== undefined) built.dataset.cardId = candidate.source
            return built
          })()
        : candidate.kind === '見えている'
        ? (() => {
            const found = cardOf(candidate.card)
            const card = found?.kind === '表' ? found : undefined
            const built = card !== undefined ? cardElement(card) : backCardElement()
            if (card !== undefined) built.setAttribute('aria-label', `${card.controlledBy}の${card.name}${how}`)
            return built
          })()
        : (() => {
            const built = backCardElement()
            built.setAttribute('aria-label', `${index + 1} 番目（裏向き）${how}`)
            return built
          })()

    // 能力の札は文字だけなので、カードの面の光り方（`card--`）ではなく専用の見た目にする。
    const isAbility = candidate.kind === '能力'
    node.classList.add(isAbility ? 'picker__ability--押せる' : 'card--押せる')
    node.classList.toggle(isAbility ? 'picker__ability--選択中' : 'card--選択中', isPicked)
    node.setAttribute('role', 'button')
    node.tabIndex = 0
    // 押した札・カードの詳細を、一覧の上の段に出す。選び直すと描き直すので、覚えるだけにする。
    const shownId = candidate.kind === '能力' ? candidate.source : candidate.kind === '見えている' ? candidate.card : undefined
    const pick = (): void => {
      if (phone !== undefined && shownId !== undefined) phone.onShow(shownId, false)
      handlers.onPick(isPicked ? undefined : index)
    }
    node.addEventListener('click', pick)
    // Tab でたどり着けても、Enter・Space が無ければキーボードでは選べない（#207）。
    node.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      pick()
    })

    return node
  })

  const foot = element('div', 'picker__foot')
  // 何枚目を選んでいるかは出さない（ADR-0055）。この一覧が出すのは `series` を持たない選択で、エンジンが
  // N 枚続けて選ぶと知らないので、数えられるのは続けて答えた数（`WireChoice.answered`）にすぎない。
  // コストの答えも含むので、実際の枚数とずれる。N 枚続けて選ぶ選択（`series`）は、`seriesPickerElement`
  // が「印を付けた数 / N 枚」で出す。
  if (mayDecline) foot.append(button('選ばない', handlers.onDecline))
  if (mayRewind) foot.append(button('ひとつ戻る', handlers.onRewind))
  if (mayCancel) foot.append(button('この行動をやめる', handlers.onCancel))
  const decide = button('これに決める', () => {
    if (picked !== undefined) handlers.onConfirm(picked)
  })
  decide.classList.add('button--primary')
  decide.toggleAttribute('disabled', picked === undefined)
  foot.append(decide)

  // Esc は、選びかけを外すだけにする。行動そのものを取り消すのは「この行動をやめる」を押したときだけで、
  // Esc 1 回で行動全体を取り消さない（ADR-0033）。
  const root = pickerElement(
    '選ぶ',
    '候補から選ぶ',
    asking,
    cards,
    foot,
    sending,
    () => {
      if (picked !== undefined) handlers.onPick(undefined)
    },
    phone === undefined ? undefined : listDetailElement(phone),
  )
  lock.bind(root)
  if (sent) lock.lock()
  // 能力の札は文字だけなので、枠の幅は中身に合わせて狭める（ADR-0031）。
  if (abilityOnly) root.classList.add('picker--ability')

  return root
}

/** 「してもよい」のダイアログで押せるもの。 */
export interface MayHandlers {
  /** 「はい」「いいえ」。答えは、候補の 0 番と「選ばない」である（ADR-0064）。 */
  readonly onAnswer: (yes: boolean) => void
  readonly onRewind: () => void
  readonly onCancel: () => void
}

/**
 * 「してもよい」を聞く「はい／いいえ」のダイアログ（ADR-0064）。カードの一覧と同じ枠に、聞く文と足もとの
 * ボタンだけを置く（カードは並べない）。
 *
 * 足もとは、左から「ひとつ戻る」「この行動をやめる」（行える場面だけ）、「いいえ」、「はい」（金の主ボタン）。
 * 最初の手は「はい」に置く。答えが必ず要るので、Esc・暗くしたところを押す、は何もしない。行動そのものを
 * 取り消すのは「この行動をやめる」だけである（ADR-0033）。
 *
 * 答えを送ったあとは、返事が届いて描き直されるまで、すべてのボタンを押せなくして「通信中…」を表示する
 * （`choosePickerElement` と同じ、ADR-0031）。返事より先に描き直されたときは、呼ぶ側が `sent` で渡す。
 */
export function mayElement(
  view: MayView,
  rawHandlers: MayHandlers,
  /** スマートフォンのときだけ渡す（ADR-0034）。見出しの下に表示する、対象のカードの詳細。 */
  detail?: HTMLElement,
  sent = false,
): HTMLElement {
  const lock = senderLock()
  const handlers: MayHandlers = {
    onAnswer: lock.once(rawHandlers.onAnswer),
    onRewind: lock.once(rawHandlers.onRewind),
    onCancel: lock.once(rawHandlers.onCancel),
  }

  const foot = element('div', 'picker__foot')
  if (view.mayRewind) foot.append(button('ひとつ戻る', handlers.onRewind))
  if (view.mayCancel) foot.append(button('この行動をやめる', handlers.onCancel))
  foot.append(button('いいえ', () => handlers.onAnswer(false)))
  const yes = button('はい', () => handlers.onAnswer(true), true)
  yes.setAttribute(INITIAL_FOCUS_ATTRIBUTE, '')
  foot.append(yes)

  const root = pickerElement('選ぶ', view.heading, view.lead, [], foot, lock.sending, undefined, detail)
  root.classList.add('picker--may')
  lock.bind(root)
  if (sent) lock.lock()

  return root
}

/** N 枚をまとめて選ぶ一覧で押せるもの。 */
export interface SeriesPickerHandlers {
  /** カードの印を付ける・外す。 */
  readonly onToggle: (card: CardId) => void
  /** 「これに決める」。印を付けた N 枚が揃っている時だけ押せる。 */
  readonly onConfirm: () => void
  readonly onRewind: () => void
  readonly onCancel: () => void
}

/**
 * N 枚をまとめて選ぶ一覧（`WireChoice.series`、ADR-0052）。相手が自分の手札から N 枚を選んで捨てる時のように、
 * サーバは答えを 1 枚ずつ N 回受け取るが、画面は N 枚に印を付けさせ、「これに決める」を 1 回押させる。
 *
 * 足もとは「n 枚目を選んでいます」の代わりに「{印を付けた数} / {N} 枚」を出す。「これに決める」は N 枚に
 * 印が付いた時だけ押せる。押した後に続きの選択を送るのは呼ぶ側で、`sendingFromStart` は、続きを人の操作なしに
 * 送っている間、最初から押せなくして「通信中…」を出すために使う。
 */
export function seriesPickerElement(
  asking: string,
  candidates: readonly { readonly index: number; readonly candidate: WireCandidate }[],
  cardOf: (id: CardId) => CardView | undefined,
  marked: readonly CardId[],
  /** いま選ぶ枚数（N）。 */
  count: number,
  mayRewind: boolean,
  mayCancel: boolean,
  rawHandlers: SeriesPickerHandlers,
  sendingFromStart: boolean,
  phone?: PhoneListOptions,
): HTMLElement {
  const lock = senderLock()
  const { sending, once } = lock
  const handlers: SeriesPickerHandlers = {
    onToggle: (card) => {
      if (!lock.isSent()) rawHandlers.onToggle(card)
    },
    onConfirm: once(rawHandlers.onConfirm),
    onRewind: once(rawHandlers.onRewind),
    onCancel: once(rawHandlers.onCancel),
  }

  const cards = candidates.flatMap(({ candidate }) => {
    if (candidate.kind !== '見えている') return []

    const id = candidate.card
    const isMarked = marked.includes(id)
    const found = cardOf(id)
    const face = found?.kind === '表' ? found : undefined
    const node = face !== undefined ? cardElement(face) : backCardElement()
    const how = isMarked ? '（印を付けています）' : '（押せます）'
    if (face !== undefined) node.setAttribute('aria-label', `${face.controlledBy}の${face.name}${how}`)
    node.classList.add('card--押せる')
    node.classList.toggle('card--選択中', isMarked)
    node.setAttribute('role', 'button')
    node.tabIndex = 0
    const toggle = (): void => {
      if (phone !== undefined) phone.onShow(id, false)
      handlers.onToggle(id)
    }
    node.addEventListener('click', toggle)
    node.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      toggle()
    })
    return [node]
  })

  const foot = element('div', 'picker__foot')
  foot.append(element('span', 'picker__count', `${marked.length} / ${count} 枚`))
  if (mayRewind) foot.append(button('ひとつ戻る', handlers.onRewind))
  if (mayCancel) foot.append(button('この行動をやめる', handlers.onCancel))
  const decide = button('これに決める', handlers.onConfirm)
  decide.classList.add('button--primary')
  decide.toggleAttribute('disabled', marked.length !== count)
  foot.append(decide)

  // Esc は、印を全部外す。行動は取り消さない。行動を取り消すのは「この行動をやめる」だけである（ADR-0033）。
  const root = pickerElement(
    '選ぶ',
    '候補から選ぶ',
    asking,
    cards,
    foot,
    sending,
    () => {
      for (const id of marked) handlers.onToggle(id)
    },
    phone === undefined ? undefined : listDetailElement(phone),
  )
  lock.bind(root)
  if (sendingFromStart) lock.lock()

  return root
}

/**
 * 選択の要求が見せる一覧（ADR-0041）。カードの一覧（ADR-0027）と同じ枠に、見せるカードを並べる。
 *
 * 選べるカードが 1 枚でもあれば、選べるカードを橙の枠で押せるようにし、見えるだけのカードは薄くして
 * 見分けられるようにする。選べるカードが 1 枚も無い一覧（相手の手札を見る確認、相手の手札を見て選ぶ選択で合うカードが無い時）は、見せるための
 * 一覧なので薄くしない。足もとは、確認の候補があれば「確認した」だけになる。
 *
 * 押すと選びかけになり（`onPick`）、もう一度「これに決める」を押して答える（ADR-0008）。
 * 答えを送ったあとは、返事が届くまで押せなくする（ADR-0031）。
 */
export function shownPickerElement(
  title: string,
  asking: string,
  shown: readonly ShownCardView[],
  /** 「確認した」にあたる候補の番号。確認の選択でなければ `undefined`。 */
  confirmIndex: number | undefined,
  picked: number | undefined,
  mayDecline: boolean,
  mayRewind: boolean,
  mayCancel: boolean,
  rawHandlers: ChoosePickerHandlers,
  phone?: PhoneListOptions,
  /** 描き直しの前に、もう答えを送っていたか（#253）。作った時点から止めておく。 */
  sent = false,
): HTMLElement {
  const lock = senderLock()
  const { sending, once } = lock
  const handlers: ChoosePickerHandlers = {
    onPick: (index) => {
      if (!lock.isSent()) rawHandlers.onPick(index)
    },
    onConfirm: once(rawHandlers.onConfirm),
    onDecline: once(rawHandlers.onDecline),
    onRewind: once(rawHandlers.onRewind),
    onCancel: once(rawHandlers.onCancel),
  }

  const anySelectable = dimsUnselectable(shown)
  const cards = shown.map(({ card, candidate }) => {
    const node = cardElement(card)

    if (candidate === undefined) {
      // 選べるかどうかを色や濃さだけで区別させない。読み上げにも出す（#94）。選べるカードが 1 枚も
      // 無い一覧は、見せるための一覧なので、薄くも「選べません」ともしない。
      if (anySelectable) {
        node.classList.add('card--見るだけ')
        node.setAttribute('aria-label', `${card.controlledBy}の${card.name}（選べません）`)
      }
      // スマートフォンは右の列が無いので、押すと上の段に詳細を出す。押しても答えは送らない。
      if (phone !== undefined) tapToShow(node, (id) => phone.onShow(id, true))
      return node
    }

    const isPicked = picked === candidate
    node.classList.add('card--押せる')
    node.classList.toggle('card--選択中', isPicked)
    node.setAttribute('aria-label', `${card.controlledBy}の${card.name}${isPicked ? '（選択中）' : '（押せます）'}`)
    node.setAttribute('role', 'button')
    const pick = (): void => {
      if (phone !== undefined) phone.onShow(card.id, false)
      handlers.onPick(isPicked ? undefined : candidate)
    }
    node.addEventListener('click', pick)
    node.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      pick()
    })
    return node
  })

  const foot = element('div', 'picker__foot')
  // 選べるカードも確認も無い一覧（条件に合うカードが無い山札）は、「選ばない」だけが答えになる。
  const declineOnly = answersOnlyByDeclining(shown, confirmIndex)
  if (mayDecline) {
    const decline = button('選ばない', handlers.onDecline)
    if (declineOnly) {
      decline.classList.add('button--primary')
      decline.setAttribute(INITIAL_FOCUS_ATTRIBUTE, '')
    }
    foot.append(decline)
  }
  if (mayRewind) foot.append(button('ひとつ戻る', handlers.onRewind))
  if (mayCancel) foot.append(button('この行動をやめる', handlers.onCancel))
  if (declineOnly) {
    // 「これに決める」は置かない。
  } else if (confirmIndex !== undefined) {
    const confirmation = confirmIndex
    const confirm = button('確認した', () => handlers.onConfirm(confirmation))
    confirm.classList.add('button--primary')
    confirm.setAttribute(INITIAL_FOCUS_ATTRIBUTE, '')
    foot.append(confirm)
  } else {
    const decide = button('これに決める', () => {
      if (picked !== undefined) handlers.onConfirm(picked)
    })
    decide.classList.add('button--primary')
    decide.toggleAttribute('disabled', picked === undefined)
    foot.append(decide)
  }

  // 見るだけの確認では、Esc で閉じるものが無い。選びかけがある時だけ、それを外す。
  const root = pickerElement(
    '選ぶ',
    title,
    asking,
    cards,
    foot,
    sending,
    () => {
      if (picked !== undefined) handlers.onPick(undefined)
    },
    phone === undefined ? undefined : listDetailElement(phone),
  )
  // カードを押すと選びかけの印が変わって描き直す。数十枚の山札を押すたびに先頭へ戻らないよう、
  // スクロールした位置を戻す（`KEEP_SCROLL`）。相手の手札の確認も同じ部品である。
  const cardList = root.querySelector<HTMLElement>('.picker__cards')
  if (cardList !== null) cardList.dataset[KEEP_SCROLL] = '見せる一覧'
  lock.bind(root)
  if (sent) lock.lock()

  return root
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

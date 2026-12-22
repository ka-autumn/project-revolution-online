import type { Area, MakerCatalog, Player, Square, TrackingId } from '@revolution/engine'
import { createContext } from 'preact'
import type { ComponentChildren } from 'preact'
import { useContext, useLayoutEffect, useRef } from 'preact/hooks'

import { highlightedSquares } from './area-highlight.js'
import { battleStepLabel } from './battle-acts.js'
import { BoardCard, cardKeyOf } from './board-card.js'
import type { BoardCardProps } from './board-card.js'
import { FOCUS_KEY_ATTRIBUTE, REGION_ATTRIBUTE } from './board-keyboard.js'
import type { Region } from './board-keyboard.js'
import { hasPressable, isPickable } from './board-picking.js'
import type { BoardPicking, PickableSquare } from './board-picking.js'
import { fanOf, isOnTheWay } from './card-draw.js'
import type { ShownDraw } from './card-draw.js'
import { LEVEL_ICON_URL } from './card-face.js'
import type { FaceOptions } from './card-face.js'
import type { CardRotation } from './card-orientation.js'
import { FLIGHT_ATTRIBUTE } from './draw-motion.js'
import type { ActedCard, PlayerEffect } from './phase-acts.js'
import { Keywords } from './granted-keyword.js'
import { dataAttributeNameOf } from './phone.js'
import { drawnCardView, zoneOf } from './view-model.js'
import type { AbilityView, BattleView, BoardView, CardView, SideView, SquareView, ZoneView } from './view-model.js'
import { zoneTally } from './zone-tally.js'
import type { TallySymbol, TallyZone } from './zone-tally.js'
import cardBackMini from './assets/card-back-mini.svg'

/*
 * 対戦画面の盤面（ADR-0027・ADR-0078）。状態を受け取って要素を返す関数だったものを、差分を当てる部品へ
 * 移したもの。判断はここに置かない。何を表示するかはビューモデルがすでに決定していて、ここは並べるだけである（#14）。
 *
 * 描き直しをまたいで要素が残るので、スクロールした位置・フォーカス・押している最中の要素は、戻さなくても保たれる。
 */

/** カードの面が使う、制作者の名簿。盤面の部品すべてが同じものを参照するので、文脈に置く。 */
export const MakerCatalogContext = createContext<MakerCatalog>({})

/**
 * いま向きが回っているカード（ADR-0080）。参照するのは盤面のカード（`Card`）だけで、一覧・選択の画面・カードの
 * 詳細のカードは回さない。
 */
export const CardRotationsContext = createContext<ReadonlyMap<TrackingId, CardRotation>>(new Map())

/**
 * 場面の中の動き（スマッシュと、スマッシュ判定）の途中のカード（ADR-0080）。参照するのは、回っているカードと同じく
 * 盤面のカードだけである。
 */
export const ActedCardsContext = createContext<ReadonlyMap<TrackingId, ActedCard>>(new Map())

/** 別の要素で動かしている間の、盤面のカードのクラス。隠しておき、動かす先の位置を測るのに使う（`act-motion.ts`）。 */
export const MOVING_CARD = 'card--動いている'
const ACTED_CLASS: Readonly<Record<ActedCard, string>> = {
  動いている: MOVING_CARD,
  置いた: 'card--めくった',
  倒れる: 'card--倒れる',
  // 数え上げている数値は、拡大した数値（`number-tally.ts`）を別に描くので、カードの数値を隠す。
  BPを数えている: 'card--BPを数えている',
  SPを数えている: 'card--SPを数えている',
  BPとSPを数えている: 'card--BPを数えている card--SPを数えている',
}

/** 中身を一覧で開ける置き場。捨札・リムーブは PC でも開ける。エネルギー・スマッシュは、スマートフォンだけが一覧で開く（ADR-0034）。 */
export type ListZone = '捨札' | 'リムーブゾーン' | 'エネルギーゾーン' | 'スマッシュゾーン'

type FaceUpCard = CardView & { readonly kind: '表' }

/** 区画の属性を付ける（`board-keyboard.ts`）。 */
const regionAttributes = (region: Region | undefined): Record<string, string> =>
  region === undefined ? {} : { [dataAttributeNameOf(REGION_ATTRIBUTE)]: region }

/** 盤面の格子の中の置き場所。 */
const placed = (area: string | undefined): { gridArea: string } | undefined => (area === undefined ? undefined : { gridArea: area })

/** 盤面のカード 1 枚。 */
export function Card({ card, picking, options, style, extraClasses, decorative }: {
  readonly card: CardView
  readonly picking?: BoardPicking | undefined
  readonly options?: FaceOptions | undefined
  readonly style?: Readonly<Record<string, string>> | undefined
  readonly extraClasses?: BoardCardProps['extraClasses']
  readonly decorative?: boolean | undefined
}) {
  const makerCatalog = useContext(MakerCatalogContext)
  const rotations = useContext(CardRotationsContext)
  const acted = useContext(ActedCardsContext)
  const rotation = card.trackingId === undefined ? undefined : rotations.get(card.trackingId)
  const state = card.trackingId === undefined ? undefined : acted.get(card.trackingId)

  return (
    <BoardCard
      card={card}
      makerCatalog={makerCatalog}
      picking={picking}
      options={options}
      style={style}
      rotation={rotation}
      extraClasses={state === undefined ? extraClasses : [...(extraClasses ?? []), ACTED_CLASS[state]]}
      decorative={decorative}
    />
  )
}

/** 押すと動くボタン。 */
function Button({ label, onPress }: { readonly label: string; readonly onPress: () => void }) {
  return (
    <button class="choice__button" onClick={onPress}>
      {label}
    </button>
  )
}

/** 山札の裏面。 */
export function BackCard() {
  return (
    <div class="card card--back">
      <div class="card__face" />
    </div>
  )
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

/** そのゾーンの中のカードから選ぶか。どのカードが押せるかはここで決定せず、カードの側と同じ `isPickable` で取得する。 */
export function choosesFrom(zone: ZoneView, picking: BoardPicking | undefined): boolean {
  return isChoosingZone(zone.zone) && zone.cards.some((card) => isPickable(card, picking))
}

/**
 * 強調した枠の上端に付ける札。どこから選ぶかを文字で言い、行動をやめるボタンを枠のすぐ近くに置く
 * （盤面を暗くしても押せる）。やめられない場面ではボタンを出さない。
 *
 * スマートフォンでは、やめるボタンは開いた一覧の下に置く（ADR-0034）ので、文字だけにする。
 */
function ChoosingTab({ picking, withCancel = true }: { readonly picking: BoardPicking | undefined; readonly withCancel?: boolean }) {
  return (
    <div class="choosing-tab">
      <span class="choosing-tab__label">ここから選択</span>
      {withCancel && picking?.onCancelChoice !== undefined && <Button label="この行動をやめる" onPress={picking.onCancelChoice} />}
    </div>
  )
}

/**
 * エネルギー・スマッシュのマーク 1 つ（スマートフォン、ADR-0034）。エネルギーはその色のレベルアイコン、
 * スマッシュはカードの裏面を小さくしたもの。フリーズのマークは、白で縁取った太い赤い × を重ねる
 * （縁取りは、赤のアイコンに重なっても埋もれないようにするため）。
 */
function ZoneSymbol({ symbol, frozen }: { readonly symbol: TallySymbol; readonly frozen: boolean }) {
  const cross = { d: 'M5 5 19 19M19 5 5 19', fill: 'none', 'stroke-linecap': 'round' } as const

  return (
    <span class="zone__symbol">
      <img alt="" src={symbol === '裏' ? cardBackMini : LEVEL_ICON_URL[symbol]} />
      {frozen && (
        <svg class="zone__cross" viewBox="0 0 24 24" aria-hidden="true">
          <path {...cross} stroke="#fff" stroke-width="7" />
          <path {...cross} stroke="#e01818" stroke-width="3.6" />
        </svg>
      )}
    </span>
  )
}

/**
 * エネルギー・スマッシュを、カードを並べずに押すボタンにする（スマートフォン、ADR-0034）。左端に名前と枚数を
 * 縦に積み、右に種類ごとの「マーク＋枚数」を置く（算出方法は `zone-tally.ts`）。押すと中のカードを大きく並べた一覧を
 * 開く。読み上げの名前には、枚数とフリーズしている枚数、種類ごとの枚数を表示する。
 *
 * スマッシュ判定でめくったカードは、裏返るまで、ボタンの真ん中に小さく重ねる。カードを並べないので、めくったカードの
 * 行き先が無いためである。
 */
function ZoneSummary({ zone, name, onOpen }: { readonly zone: ZoneView; readonly name: TallyZone; readonly onOpen: () => void }) {
  const tally = zoneTally(name, zone.cards)
  const acted = useContext(ActedCardsContext)
  const revealed = zone.cards.filter((card) => card.trackingId !== undefined && acted.has(card.trackingId))

  return (
    // 0 枚なら開いても見るものが無い。捨札・リムーブのつまみと同じく、押せない。
    <button class="choice__button phone-only zone__summary" disabled={zone.count === 0} aria-label={tally.label} onClick={onOpen}>
      <span class="zone__summary-head">
        <span class="zone__summary-name">{zone.zone.replace(/ゾーン$/, '')}</span>
        <strong class="">{String(zone.count)}</strong>
      </span>
      {tally.kinds.length > 0 && (
        <span class={`zone__tally zone__tally--${name.replace(/ゾーン$/, '')}`}>
          {tally.kinds.map((kind) => (
            <span
              key={`${kind.symbol}:${kind.frozen}`}
              class={`zone__kind${kind.frozen ? ' zone__kind--フリーズ' : ''}${kind.count === 0 ? ' zone__kind--無し' : ''}`}
              style={{ gridColumn: String(kind.column), gridRow: String(kind.row) }}
            >
              <ZoneSymbol symbol={kind.symbol} frozen={kind.frozen} />
              <b class="">{String(kind.count)}</b>
            </span>
          ))}
        </span>
      )}
      {revealed.length > 0 && (
        <span class="zone__revealed" aria-hidden="true">
          {revealed.map((card) => (
            <Card key={card.trackingId} card={card} decorative />
          ))}
        </span>
      )}
    </button>
  )
}

/** スマートフォンで、エネルギー・スマッシュのボタンを押したとき、そのゾーンの一覧を開く動き。 */
type ZoneOpener = (zone: ChoosingZone) => () => void

/**
 * 置き場の見出し。見た目は「ゾーン」を外した呼び名（「リムーブ（0）」）で、読み上げはゾーンの
 * 正式名のまま（「リムーブゾーン（0）」）にする（ADR-0027）。
 */
function ZoneTitle({ zone }: { readonly zone: ZoneView }) {
  return (
    <h3 class="zone__title" aria-label={`${zone.zone}（${zone.count}）`}>
      {zone.zone.replace(/ゾーン$/, '')}
      <span class="">{`（${zone.count}）`}</span>
    </h3>
  )
}

/** 自分のトラップゾーンが、行き先として光る時に追加する、クラスと属性。 */
interface TrapLight {
  readonly label: string
  readonly onPress: () => void
}

/** Enter・Space で押す。 */
const onActivateKey = (press: () => void) => (event: KeyboardEvent) => {
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  press()
}

/**
 * ゾーンを 1 つ描く。`framed` が偽のとき、ゾーン単独では強調しない（まとめて囲む枠が強調する）。
 *
 * 自分のトラップゾーンは、`トラップとしてプレイする` を行える間、ここが行き先として光り、押すとその手を行う
 * （#249）。スクエアと同じく、押せることを色だけで区別させず、読み上げにも表示する。光るのは、その手が届いている
 * 間だけで、その手はトラップゾーンが空の時にしか行えない（総合ルール 第2部 第20章 3-1）。ゾーンの中に押せる
 * カードは無いので、カードの click との重なりは考えない。
 */
function Zone({ zone, picking, framed = true, phoneOpener, trap, area, region }: {
  readonly zone: ZoneView
  readonly picking?: BoardPicking | undefined
  readonly framed?: boolean
  readonly phoneOpener?: ZoneOpener | undefined
  readonly trap?: TrapLight | undefined
  readonly area?: string
  readonly region?: Region
}) {
  const choosing = framed && choosesFrom(zone, picking)
  // バトル中に手を選んでいる間は、押せるトラップのある自分のトラップゾーンを光らせ、どこを押してもそのトラップを押す
  // （トラップゾーンには 1 枚しか置かれない。総合ルール 第2部 第20章 3-1・第4部 第14章 4-8）。
  const usable = region === 'own' && zone.zone === 'トラップゾーン' && picking?.usable !== undefined ? zone.cards.find((card) => isPickable(card, picking)) : undefined
  const usableClass = usable === undefined ? '' : ` zone--使える${picking?.usable?.largeTrap === true ? ' zone--大きい' : ''}`
  const className = `zone zone--${zone.zone}${choosing ? ' zone--候補あり' : ''}${trap === undefined ? '' : ' zone--置き先'}${usableClass}`
  const trapAttributes =
    usable?.kind === '表' && picking !== undefined
      ? {
          // 中のカードが押せるカードとして止まる先になるので、ゾーンは押す範囲を広げるだけにする。
          onClick: (event: MouseEvent) => {
            if ((event.target as Element).closest('.card') === null) picking.onCard(usable.id)
          },
        }
      : trap === undefined
      ? {}
      : {
          role: 'button' as const,
          tabIndex: 0,
          [dataAttributeNameOf(FOCUS_KEY_ATTRIBUTE)]: 'trap:自分',
          'aria-label': `自分のトラップゾーン（押せます: ${trap.label}）`,
          onClick: trap.onPress,
          onKeyDown: (event: KeyboardEvent) => {
            // 中のカードにフォーカスがある時の Enter は、そのカードのものである。
            if (event.target !== event.currentTarget) return
            onActivateKey(trap.onPress)(event)
          },
        }
  // スマートフォンでは、エネルギー・スマッシュはカードを並べずに、一覧を開くボタンにする（ADR-0034）。
  if (phoneOpener !== undefined && isChoosingZone(zone.zone)) {
    return (
      <section class={className} style={placed(area)} {...regionAttributes(region)} {...trapAttributes}>
        <ZoneSummary zone={zone} name={zone.zone} onOpen={phoneOpener(zone.zone)} />
        {choosing && <ChoosingTab picking={picking} withCancel={false} />}
      </section>
    )
  }

  // 重ねて並べるゾーンは、枚数に応じて間隔を詰める（`style.css` の `--card-step`）ので、枚数を渡す。
  const count = isChoosingZone(zone.zone) ? { '--n': String(zone.cards.length) } : undefined

  return (
    <section class={className} style={placed(area)} {...regionAttributes(region)} {...trapAttributes}>
      <ZoneTitle zone={zone} />
      <div class="zone__cards" style={count}>
        {zone.cards.length === 0 && <div class="zone__empty" />}
        {zone.cards.map((card) => (
          <Card key={cardKeyOf(card)} card={card} picking={picking} />
        ))}
      </div>
      {choosing && <ChoosingTab picking={picking} />}
    </section>
  )
}

/** 置き場のまとまりを囲む枠。エネルギー・スマッシュ／捨札・リムーブをまとめる（ADR-0027）。 */
function Group({ whose, kind, extraClass, attributes, children }: {
  readonly whose: '自分' | '相手'
  readonly kind: string
  readonly extraClass?: string | undefined
  readonly attributes?: Readonly<Record<string, string>> | undefined
  readonly children: ComponentChildren
}) {
  return (
    <div class={`group group--${whose} group--${kind}${extraClass === undefined ? '' : ` ${extraClass}`}`} {...attributes}>
      {children}
    </div>
  )
}

/**
 * エネルギーとスマッシュを囲む枠。選べるカードがあるゾーンが両方なら（プランのコスト）、2 つを
 * 1 つの枠で囲んで強調する。片方だけなら（プレイ・移動・起動のコスト）、そのゾーンだけを囲む。
 */
function EnergyGroup({ whose, zones, picking, phoneOpener }: {
  readonly whose: '自分' | '相手'
  readonly zones: readonly ZoneView[]
  readonly picking?: BoardPicking | undefined
  readonly phoneOpener?: ZoneOpener | undefined
}) {
  const lit = zones.filter((zone) => choosesFrom(zone, picking))
  const together = lit.length > 1 && lit.length === zones.length

  return (
    <Group
      whose={whose}
      kind="エネルギーゾーン"
      extraClass={together ? 'group--候補あり' : undefined}
      // ボタンの名前は枚数の言い方だけなので、どちらのものかは枠の名前で伝える（ADR-0034）。
      attributes={phoneOpener === undefined ? undefined : { role: 'group', 'aria-label': `${whose}のエネルギー・スマッシュ` }}
    >
      {zones.map((zone) => (
        <Zone key={zone.zone} zone={zone} picking={picking} framed={!together} phoneOpener={phoneOpener} />
      ))}
      {together && <ChoosingTab picking={picking} withCancel={phoneOpener === undefined} />}
    </Group>
  )
}

/**
 * 束（捨札・リムーブ）。見せるのは一番上の 1 枚と枚数だけ（ADR-0027）。中身があれば押せ、
 * 押すと中身の一覧が開く（`duel-pickers.tsx` の `ViewPile`）。
 */
function PileZone({ zone, whose, onOpen }: { readonly zone: ZoneView; readonly whose: '自分' | '相手'; readonly onOpen: () => void }) {
  const top = zone.cards[0]
  const openable = zone.count > 0

  return (
    <section class={`zone zone--${zone.zone}`}>
      <ZoneTitle zone={zone} />
      <div class="zone__cards">
        <div
          class={`pile${openable ? ' pile--開ける' : ''}`}
          {...(openable
            ? {
                role: 'button',
                tabIndex: 0,
                [dataAttributeNameOf(FOCUS_KEY_ATTRIBUTE)]: `pile:${whose}:${zone.zone}`,
                'aria-label': `${zone.zone}の一覧を開く（${zone.count} 枚）`,
                onClick: () => onOpen(),
                onKeyDown: onActivateKey(onOpen),
              }
            : {})}
        >
          {top !== undefined ? <Card card={top} /> : <div class="zone__empty" />}
          {zone.count > 0 && <span class="pile__count">{String(zone.count)}</span>}
        </div>
      </div>
    </section>
  )
}

/**
 * 山札。プランゾーンにカードがあれば、裏面のかわりにそのカードを表で見せる（ADR-0027）。
 * 有る・無しで山札の位置は動かさない。
 */
function DeckZone({ deck, waiting, plan, picking, own, area, region }: {
  readonly deck: ZoneView
  /** 引いたカードのうち、まだ動き始めていない枚数。動き始めるまでは、山札にあるものとして表示する。 */
  readonly waiting: number
  readonly plan: CardView | undefined
  readonly picking: BoardPicking | undefined
  readonly own: boolean
  readonly area: string
  readonly region: Region
}) {
  // プランゾーンにカードが無い間の山札は、押してプランを始められる（#249）。カードがあれば、
  // そのカードを押す（`Card`）。
  const onDeck = picking?.onDeck
  const pressable = own && plan === undefined && picking?.deck !== undefined && onDeck !== undefined
  const picked = pressable && picking?.deck?.picked === true
  // プランゾーンのカードは公開情報だが、念のため見えている時だけ表で見せる。見えていなければ
  // 裏面のままにする（表に出せないものを表として描かない）。
  const count = deck.count + waiting
  const hasCard = plan !== undefined || count > 0

  return (
    <section class="zone zone--山札" style={placed(area)} {...regionAttributes(region)}>
      <h3 class="zone__title">
        山札
        <span class="">{`（${count}）`}</span>
      </h3>
      <div class="zone__cards">
        <div
          class={`pile${pressable ? ' pile--押せる' : ''}${picked ? ' pile--選択中' : ''}`}
          {...(pressable
            ? {
                [dataAttributeNameOf(FOCUS_KEY_ATTRIBUTE)]: 'deck:自分',
                role: 'button',
                tabIndex: 0,
                'aria-label': `山札（${picked ? '選択中' : '押せます'}）`,
                onClick: () => onDeck(),
                onKeyDown: onActivateKey(onDeck),
              }
            : {})}
        >
          {plan !== undefined && plan.kind === '表' ? (
            <>
              <Card card={plan} picking={picking} />
              <span class="pile__plan">プラン（1）</span>
              {/* プランのカードのキーワード能力は、カードの下に大きく並べる。枚数は上の見出しに表示されている。 */}
              <Keywords keywords={plan.keywords} granted={plan.grantedKeywords} className="pile__keywords" />
            </>
          ) : hasCard ? (
            <BackCard />
          ) : (
            <div class="zone__empty" />
          )}
        </div>
      </div>
    </section>
  )
}

/**
 * 画面の端の引き出し式のつまみ（スマートフォン、ADR-0034）。その側の捨札とリムーブを、名前と枚数を書いた
 * ボタンにする。自分は右端、相手は左端で、縦の位置はそれぞれのエネルギーの段に合わせる（`phone-board.ts`）。
 * 0 枚なら押せない。並びは PC の盤面と同じ（相手はリムーブ・捨札、自分は捨札・リムーブ）。
 */
export function Drawer({ side, onOpen }: { readonly side: SideView; readonly onOpen: (zone: '捨札' | 'リムーブゾーン') => void }) {
  const zones: readonly ('捨札' | 'リムーブゾーン')[] = side.whose === '自分' ? ['捨札', 'リムーブゾーン'] : ['リムーブゾーン', '捨札']

  return (
    <div class={`phone-only drawer drawer--${side.whose}`} data-side={side.whose} role="group" aria-label={`${side.whose}の捨札とリムーブ`}>
      {zones.map((name) => {
        const zone = zoneOf(side, name)

        return (
          <button
            key={name}
            class="choice__button drawer__knob"
            disabled={zone.count === 0}
            aria-label={`${side.whose}の${name}（${zone.count}）の一覧を開く`}
            onClick={() => onOpen(name)}
          >
            <span class="">{name.replace(/ゾーン$/, '')}</span>
            <strong class="">{String(zone.count)}</strong>
          </button>
        )
      })}
    </div>
  )
}

/** バンク・誘発した能力。どちらも両者で共有する「解決を待つ能力」（ADR-0027）。 */
function Waiting({ title, abilities, area }: { readonly title: string; readonly abilities: readonly AbilityView[]; readonly area: string }) {
  return (
    <section class="waiting" style={placed(area)}>
      <h3 class="waiting__title">
        {title}
        <span class="">{`（${abilities.length}）`}</span>
      </h3>
      {abilities.length === 0 ? (
        <p class="waiting__none">なし</p>
      ) : (
        <ol class="waiting__list">
          {abilities.map((ability) => (
            <li class={`waiting--${ability.whose}`}>{`${ability.whose}: ${ability.source ?? '発生源なし'}`}</li>
          ))}
        </ol>
      )}
    </section>
  )
}

/** そのスクエアが押せるなら、その 1 つ。押せなければ `undefined`。 */
function pickableAt(picking: BoardPicking | undefined, square: Square): PickableSquare | undefined {
  return picking?.squares?.find((each) => each.square.row === square.row && each.square.column === square.column)
}

/** エリアごと選んでいる間、カーソルを乗せた（またはフォーカスした）スクエアと同じエリアの 3 つに付ける class。 */
export const AREA_HIGHLIGHT = 'square--エリア強調'

/**
 * スクエア 1 つ。バトルが起きているスクエアには、上端にも「バトル中」の帯を表示し、枠を
 * 赤く光らせる（ADR-0027）。
 */
function SquareBlock({ square, picking, battle, staged, onReturn, keyboard, row, column, area, nodeRef }: {
  readonly square: SquareView
  readonly picking: BoardPicking | undefined
  readonly battle: BattleView | undefined
  /** バトルのスクエアを拡大した枠（`battle-stage.tsx`）が、このスクエアのユニットを受け持っているか。 */
  readonly staged: boolean
  /** 「盤面を見る」で拡大をやめている間だけ渡す。バトルのスクエアを押すと、拡大に戻る。 */
  readonly onReturn: (() => void) | undefined
  readonly keyboard: boolean
  /** 画面での位置。矢印キーで、画面で見える向きのまま隣へ移るために付ける。 */
  readonly row: number
  readonly column: number
  readonly area: string
  readonly nodeRef: (node: HTMLElement | null) => void
}) {
  const pickable = pickableAt(picking, square.square)
  const inBattle = battle !== undefined && battle.square.row === square.square.row && battle.square.column === square.square.column
  // 拡大した枠が受け持つ間は、ここのユニットを見えない飾りにする。場所は残し、枠の広がり始めと戻り終わりの位置を測る。
  const hidden = staged && inBattle
  const returning = inBattle && onReturn !== undefined
  const wholeArea = pickable?.wholeArea === true
  // 押せることを色だけで区別させない。読み上げにも表示する。
  const onSquare = picking?.onSquare
  const pressable = pickable !== undefined && onSquare !== undefined
  const base = `${square.area} ${square.square.row}-${square.square.column}`

  let attributes: Record<string, unknown>
  if (keyboard) {
    // クリックモードのキーボードでは、ユニットごとではなくスクエアに手を置くので、そこにいる
    // ユニットの名前も添える。押せないスクエアも手を置ける先なので、押せないことも言う（ADR-0033）。
    // 拡大した枠がユニットを受け持つ間は、名前を添えない。同じユニットの名前を 2 か所から読み上げないためである。
    const units = hidden ? [] : square.cards.map((card) => (card.kind === '表' ? `${card.controlledBy}の${card.name}` : '裏向きのカード'))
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
    attributes = { 'aria-label': `${base}${inside}${where}`, tabIndex: 0, role: pressable ? 'button' : 'group' }
  } else {
    const where = pickable === undefined ? '' : `（押せます: ${pickable.label}）`
    attributes = { 'aria-label': `${base}${where}`, ...(pressable ? { tabIndex: 0 } : {}) }
  }

  return (
    <div
      ref={nodeRef}
      class={`square square--${square.area}${pickable === undefined ? '' : ' square--置き先'}${wholeArea ? ' square--エリア選択' : ''}${inBattle ? ' square--バトル中' : ''}${returning ? ' square--戻る' : ''}`}
      style={placed(area)}
      {...regionAttributes('battle')}
      data-screen-row={String(row)}
      data-screen-column={String(column)}
      {...attributes}
      onClick={pressable ? () => onSquare(pickable.square) : returning ? onReturn : undefined}
    >
      {inBattle && <span class="square__battle">バトル中</span>}
      {returning && (
        <button type="button" class="square__expand" aria-label="バトルに戻る">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M9.5 2H14v4.5M14 2 9 7M6.5 14H2V9.5M2 14l5-5" />
          </svg>
        </button>
      )}
      {square.cards.map((card) =>
        hidden ? (
          <Card key={cardKeyOf(card)} card={card} decorative extraClasses={['card--拡大中']} />
        ) : (
          <Card key={cardKeyOf(card)} card={card} picking={picking} />
        ),
      )}
    </div>
  )
}

function AreaLabel({ label, area }: { readonly label: Area; readonly area: string }) {
  return (
    <div class={`area-label area-label--${label}`} style={placed(area)}>
      {label}
    </div>
  )
}

/**
 * エリアを選んでいる間、カーソルを乗せた（またはフォーカスした）スクエアと同じエリアの 3 つのスクエアを
 * まとめて強調する（ADR-0031）。行単位で選んでいることが、押す前に見えるようにするため。
 *
 * どのエリアを強調するかは `area-highlight.ts` が決定する。ここは、出入りを覚え先へ渡し、結果を class に
 * 写すだけである。カーソルとフォーカスの位置は要素ではなくスクエアで覚えるので、描き直しをまたいでも、
 * 描いた直後（`apply`）に同じ強調が付く。
 */
function useAreaHighlight(picking: BoardPicking | undefined): {
  readonly nodeRefOf: (square: Square) => (node: HTMLElement | null) => void
  readonly onLeaveBoard: (() => void) | undefined
} {
  const nodes = useRef(new Map<string, HTMLElement>())
  const keyOf = (square: Square): string => `${square.row}-${square.column}`
  const store = picking?.areaPointer
  const targets = (picking?.squares ?? []).filter((each) => each.wholeArea === true)
  const apply = (): void => {
    if (store === undefined) return
    const lit = highlightedSquares(store.read(), targets.map((each) => each.square), picking?.areaSheet)
    for (const target of targets) {
      nodes.current.get(keyOf(target.square))?.classList.toggle(
        AREA_HIGHLIGHT,
        lit.some((square) => square.row === target.square.row && square.column === target.square.column),
      )
    }
  }

  useLayoutEffect(() => {
    if (store === undefined) return undefined

    const removers = targets.flatMap((target) => {
      const node = nodes.current.get(keyOf(target.square))
      if (node === undefined) return []
      const enter = (pointer: 'カーソル' | 'フォーカス') => (): void => {
        store.send({ kind: '入った', pointer, square: target.square })
        apply()
      }
      const leave = (pointer: 'カーソル' | 'フォーカス') => (): void => {
        store.send({ kind: '出た', pointer })
        apply()
      }
      const listeners = [
        ['mouseenter', enter('カーソル')],
        ['mouseleave', leave('カーソル')],
        ['focusin', enter('フォーカス')],
        ['focusout', leave('フォーカス')],
      ] as const
      for (const [name, run] of listeners) node.addEventListener(name, run)

      return [() => listeners.forEach(([name, run]) => node.removeEventListener(name, run))]
    })
    // 描き直しの前にカーソル・フォーカスのあったエリアの強調を、いまの盤面にも付ける。
    apply()

    return () => removers.forEach((remove) => remove())
  })

  return {
    nodeRefOf: (square) => (node) => {
      if (node === null) nodes.current.delete(keyOf(square))
      else nodes.current.set(keyOf(square), node)
    },
    // 盤面の外へ移ったら、カーソルは離れたことにする。
    onLeaveBoard:
      store === undefined
        ? undefined
        : () => {
            store.send({ kind: '出た', pointer: 'カーソル' })
            apply()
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
export function BoardGrid({ view, draws, picking, onOpenPile, keyboard, phone, staged = false, onReturnToBattle }: {
  readonly view: BoardView
  readonly draws: readonly ShownDraw[]
  /** バトルのスクエアを拡大した枠が、そのスクエアのユニットを受け持っているか（`battle-stage.tsx`）。 */
  readonly staged?: boolean
  /** 「盤面を見る」で拡大をやめている間だけ渡す。バトルのスクエアを押すと、拡大に戻る。 */
  readonly onReturnToBattle?: (() => void) | undefined
  readonly picking: BoardPicking | undefined
  readonly onOpenPile: (player: Player, zone: ListZone) => void
  readonly keyboard: boolean
  readonly phone: boolean
}) {
  const openerOf = (side: SideView, zone: ListZone): (() => void) => () => onOpenPile(side.player, zone)
  const planOf = (side: SideView): CardView | undefined => zoneOf(side, 'プランゾーン').cards[0]
  // スマートフォンでは、捨札・リムーブは盤面から外して画面の端のつまみにする（`Drawer`）。
  // エネルギー・スマッシュは、カードを並べずに一覧を開くボタンにする（`ZoneSummary`）。
  const phoneOpener = (side: SideView): ZoneOpener | undefined => (phone ? (zone) => openerOf(side, zone) : undefined)
  const { nodeRefOf, onLeaveBoard } = useAreaHighlight(picking)
  const waitingOf = (side: SideView): number => draws.filter(({ player, state }) => player === side.player && state === '待ち').length

  const opponentStrip = (
    <div key="opponent-strip" class="strip strip--相手" {...regionAttributes('opp')}>
      {!phone && (
        <Group whose="相手" kind="捨札">
          <PileZone zone={zoneOf(view.opponent, 'リムーブゾーン')} whose="相手" onOpen={openerOf(view.opponent, 'リムーブゾーン')} />
          <PileZone zone={zoneOf(view.opponent, '捨札')} whose="相手" onOpen={openerOf(view.opponent, '捨札')} />
        </Group>
      )}
      <EnergyGroup
        whose="相手"
        zones={[zoneOf(view.opponent, 'スマッシュゾーン'), zoneOf(view.opponent, 'エネルギーゾーン')]}
        picking={picking}
        phoneOpener={phoneOpener(view.opponent)}
      />
    </div>
  )
  const ownStrip = (
    <div key="own-strip" class="strip strip--自分" {...regionAttributes('own')}>
      <EnergyGroup
        whose="自分"
        zones={[zoneOf(view.own, 'エネルギーゾーン'), zoneOf(view.own, 'スマッシュゾーン')]}
        picking={picking}
        phoneOpener={phoneOpener(view.own)}
      />
      {!phone && (
        <Group whose="自分" kind="捨札">
          <PileZone zone={zoneOf(view.own, '捨札')} whose="自分" onOpen={openerOf(view.own, '捨札')} />
          <PileZone zone={zoneOf(view.own, 'リムーブゾーン')} whose="自分" onOpen={openerOf(view.own, 'リムーブゾーン')} />
        </Group>
      )}
    </div>
  )
  const opponentDeck = (
    <DeckZone
      key="opponent-deck"
      deck={zoneOf(view.opponent, '山札')}
      waiting={waitingOf(view.opponent)}
      plan={planOf(view.opponent)}
      picking={picking}
      own={false}
      area="2 / 1"
      region="opp"
    />
  )
  const opponentTrap = (
    <Zone key="opponent-trap" zone={zoneOf(view.opponent, 'トラップゾーン')} picking={picking} area="2 / 6" region="opp" />
  )
  const ownTrapLight: TrapLight | undefined =
    picking?.trapZone === undefined || picking.onTrapZone === undefined
      ? undefined
      : { label: picking.trapZone.label, onPress: picking.onTrapZone }
  const ownTrap = <Zone key="own-trap" zone={zoneOf(view.own, 'トラップゾーン')} picking={picking} trap={ownTrapLight} area="4 / 1" region="own" />
  const ownDeck = (
    <DeckZone
      key="own-deck"
      deck={zoneOf(view.own, '山札')}
      waiting={waitingOf(view.own)}
      plan={planOf(view.own)}
      picking={picking}
      own
      area="4 / 6"
      region="own"
    />
  )
  const bank = <Waiting key="bank" title="バンク" abilities={view.bank} area="3 / 1" />
  const triggered = <Waiting key="triggered" title="誘発した能力" abilities={view.triggered} area="3 / 6" />

  const grid = view.squares.flatMap((row, r) => {
    const first = row[0]
    if (first === undefined) return []

    return [
      <AreaLabel key={`label-${r}`} label={first.area} area={`${r + 2} / 2`} />,
      ...row.map((square, i) => (
        <SquareBlock
          key={`square-${r}-${i}`}
          square={square}
          picking={picking}
          battle={view.battle}
          staged={staged}
          onReturn={onReturnToBattle}
          keyboard={keyboard}
          row={r}
          column={i}
          area={`${r + 2} / ${i + 3}`}
          nodeRef={nodeRefOf(square.square)}
        />
      )),
    ]
  })

  // 置く順は、キーボードでたどる順（自分の置き場 → バトルスペース → 相手の置き場）にする。
  // 画面の位置は `gridArea` で決定しているので、見た目は変更されない。ボタンモードでは、これまでの順の
  // ままにする（ADR-0033）。
  return (
    <div class="board" onMouseLeave={onLeaveBoard}>
      {keyboard
        ? [ownStrip, ownTrap, ownDeck, ...grid, bank, triggered, opponentStrip, opponentDeck, opponentTrap]
        : [opponentStrip, ownStrip, opponentDeck, opponentTrap, ownTrap, ownDeck, bank, triggered, ...grid]}
    </div>
  )
}

/** 「考え中」の後ろで動く 3 つの点。読み上げには文の「…」で足りるので、隠す。 */
function ThinkingDots() {
  return (
    <span class="thinking-dots" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  )
}

/**
 * スマートフォンで、相手を待っている間に手順の帯に表示する文（対戦画面の仕様書の「相手を待っている間」）。
 * 「…」は、動く点で表示する。
 *
 * 手順の帯の場所に単独で表示する時は、「相手」の札に「考えています」を続ける。バトルかスマッシュ判定の帯の文に続ける時は、
 * PC の枠と同じ「考え中」にする。幅 375px のスマッシュ判定の帯に「相手 考えています」を続けると、帯が画面の幅から
 * はみ出すためである。帯の高さと配置は変更しない。
 */
function PhoneThinking({ withKind }: { readonly withKind: boolean }) {
  return (
    <span class="procedure__count procedure__thinking">
      {withKind ? '考えています' : '考え中'}
      <ThinkingDots />
    </span>
  )
}

/**
 * 進行中の手順の帯。バトルとスマッシュ判定が両方ある時は、後から始まったほう（`procedure`）だけを表示する。
 * どちらの帯にもカード名を含めない。名前が長いと、スマートフォンで帯が折り返してはみ出すためである。
 *
 * `thinking` は、スマートフォンで相手を待っている間の「考え中…」を表示するか。手順の帯が出ている時は、その文に続け、
 * 出ていない時は、手順の帯の場所に「相手」の帯として表示する。PC では渡さない（プレイヤーの枠に表示する）。
 */
export function Procedure({ battle, smashJudgments, procedure, onReturn, thinking = false }: Pick<BoardView, 'battle' | 'smashJudgments' | 'procedure'> & {
  /** 「盤面を見る」で拡大をやめている間だけ渡す。帯のどこを押しても、拡大に戻る。 */
  readonly onReturn?: (() => void) | undefined
  readonly thinking?: boolean
}) {
  if (procedure === 'バトル' && battle !== undefined) {
    return (
      <div class={`procedure procedure--出ている procedure--バトル${onReturn === undefined ? '' : ' procedure--戻る'}`} onClick={onReturn}>
        <span class="procedure__kind">バトル</span>
        {/* 場所は、スマートフォンでは表示しない（`style.css`）。拡大した枠と、光っているスクエアで分かる。 */}
        <span>
          <span class="procedure__place">{`${battle.place}・`}</span>
          {battleStepLabel(battle.step)}
        </span>
        {thinking && <PhoneThinking withKind={false} />}
        {onReturn !== undefined && (
          <button type="button" class="procedure__return">
            バトルに戻る
          </button>
        )}
      </div>
    )
  }
  const judgment = smashJudgments.at(-1)
  if (procedure !== 'スマッシュ判定' || judgment === undefined) {
    return thinking ? (
      <div class="procedure procedure--出ている procedure--考え中">
        <span class="procedure__kind">相手</span>
        <PhoneThinking withKind />
      </div>
    ) : (
      <div class="procedure" />
    )
  }

  const { whose, step, round, repeats } = judgment
  return (
    <div class="procedure procedure--出ている procedure--スマッシュ判定">
      <span class="procedure__kind">スマッシュ</span>
      {/*
        「のダメージ」と、回復ステップの回復する量は、スマートフォンでは表示しない（`style.css`）。かなを全角の幅で
        表示する字体では、「考え中」を続けると画面の幅に収まらない。回復ステップで残すのは、遊ぶ人が知りたい
        めくる枚数のほうである。
      */}
      <span>
        {whose}
        <span class="procedure__damage">のダメージ</span>
        {`・${round === undefined ? step : `第${round}${step}`}`}
        <b class="procedure__count">
          {round === undefined ? (
            <>
              <span class="procedure__recovered">{`${repeats * 1000} 回復 → `}</span>
              {`${repeats} 枚めくる`}
            </>
          ) : (
            `${round}／${repeats} 枚目`
          )}
        </b>
      </span>
      {thinking && <PhoneThinking withKind={false} />}
    </div>
  )
}

/** 立ち絵の場所に置く、胸から上のシルエット（画像は使わない、ADR-0027）。塗りは `style.css` が決定する。 */
function Silhouette() {
  return (
    <svg viewBox="0 0 100 100">
      <path d="M50 18c-11 0-19 8-19 19 0 7 3 13 8 16-2 3-5 5-10 6-11 3-17 12-19 24l-1 17h82l-1-17c-2-12-8-21-19-24-5-1-8-3-10-6 5-3 8-9 8-16 0-11-8-19-19-19z" />
    </svg>
  )
}

/** その場で数えている間の、ダメージの数値のクラス。 */
export const COUNTING_NUMBER = 'player__counting'

function partnerOf(side: SideView): FaceUpCard | undefined {
  const card = zoneOf(side, 'パートナーゾーン').cards[0]
  return card?.kind === '表' ? card : undefined
}

/**
 * プレイヤーの枠（ADR-0027）。立ち絵の場所（胸から上のシルエット）・名前・ダメージを置く。
 *
 * パートナーゾーンが空ならパートナーの場所ごと詰める——パートナーバトルでない対局では
 * このゾーンが常に空になるので、呼ぶ側で対局の形式を気にしなくてよい。
 *
 * `effect` は、ダメージを受けた時と回復した時の演出の途中の状態。数えている間の数値は、`act-motion.ts` が時計から計算
 * して設定するので、中身の無い別の要素にする。同じ要素の文字を書き換えると、数え終わった後に元の値が残る。
 */
export function PlayerPanel({ side, name, picking, effect, thinking = false }: {
  readonly side: SideView
  readonly name: string
  readonly picking: BoardPicking | undefined
  readonly effect?: PlayerEffect | undefined
  /**
   * 相手を待っている間の「考え中…」を、立ち絵の下の縁に重ね、枠をゆっくり光らせるか（PC。対戦画面の仕様書の
   * 「相手を待っている間」）。重ねるだけで、枠の大きさは変化しない。
   */
  readonly thinking?: boolean
}) {
  const tag = `${side.whose}・${side.player}`
  const partner = partnerOf(side)
  const glow = effect?.glow === undefined ? '' : ` player--${effect.glow}`

  return (
    <section class={`panel player player--${side.whose}${glow}${thinking ? ' player--考え中' : ''}`} aria-label={tag}>
      <div class="player__portrait" aria-hidden="true">
        <Silhouette />
      </div>
      {/* 立ち絵は円に切り抜いてあるので、その外に置いて、立ち絵の下の縁に重ねる（`style.css`）。 */}
      {thinking && (
        <span class="player__thinking">
          考え中
          <ThinkingDots />
        </span>
      )}
      <div class="player__body">
        <span class="player__whose">{tag}</span>
        <p class="player__name">{name}</p>
        <p class="player__damage">
          ダメージ{' '}
          {effect?.number === '数えている' ? (
            <strong key="counting" class={COUNTING_NUMBER} />
          ) : (
            <strong key="number" class="" style={effect?.number === '隠す' ? { visibility: 'hidden' } : undefined}>
              {String(side.damage)}
            </strong>
          )}
        </p>
      </div>
      {partner !== undefined && (
        <div class="player__partner">
          <span class="player__partner-label">パートナー</span>
          <Card card={partner} picking={picking} />
        </div>
      )}
    </section>
  )
}

/**
 * 手札。画面の端から上半分だけを表示する扇（ADR-0027）。乗せる・フォーカスすると全体が浮き上がる
 * （`style.css` の `:hover`/`:focus-within`）。
 *
 * 相手の手札は表側が見えていない（`裏`）カードの並びとして届く（`zoneOf` がそのまま返す）ので、
 * ここで裏向きを作成する必要は無い。
 *
 * 引いて山札から動いている途中のカード（`draws`）は、着いた後の場所に、見えず、押せず、名前も無い要素として並べる。
 * 行き先の位置を、着いた後の並びから測るためである。動いて見えるカードは `DrawFlights` が別に描く。
 */
export function Hand({ whose, hand, draws, picking, phone }: {
  readonly whose: '自分' | '相手'
  readonly hand: ZoneView
  /** このプレイヤーが引いたカードのうち、動いている・光っているもの。 */
  readonly draws: readonly ShownDraw[]
  readonly picking: BoardPicking | undefined
  readonly phone: boolean
}) {
  const drawnAt = new Map(draws.map((draw) => [draw.index, draw]))
  const onTheWay = draws.filter(isOnTheWay).length

  return (
    <div
      class={`hand hand--${whose}`}
      {...regionAttributes(whose === '自分' ? 'hand' : undefined)}
      aria-label={`${whose}の手札`}
      // スマートフォンでは、枚数に応じてカードの重なりを決定する（`style.css`）ので、枚数を渡す。PC の DOM は変更しない。
      style={phone ? { '--n': String(hand.cards.length) } : undefined}
    >
      <span class="hand__label">{`${whose}の手札（${hand.count - onTheWay}）`}</span>
      {hand.cards.map((card, i) => {
        const { tilt, drop } = fanOf(whose, i, hand.cards.length)
        const drawn = drawnAt.get(i)
        const hidden = drawn !== undefined && isOnTheWay(drawn)

        return (
          <Card
            key={cardKeyOf(card)}
            card={card}
            picking={hidden ? undefined : picking}
            style={{ '--r': `${tilt}deg`, '--y': `${drop}rem` }}
            extraClasses={[hidden && 'card--着く前', drawn?.glows === true && drawn.state !== '着いた' && 'card--引いた']}
            decorative={hidden}
          />
        )
      })}
    </div>
  )
}

/**
 * 山札から手札へ動いているカードの層。手札の段は上下を切り、山札と手札ではカードの大きさも違うので、手札のカードを
 * 動かさずに、別の要素を重ねる。置く場所は `draw-motion.ts` が時刻ごとに決定する。
 *
 * 絵だけの飾りで、名前も識別子も持たない。プランゾーンにあったカードだけを表向きで描く。
 */
export function DrawFlights({ draws, viewer }: { readonly draws: readonly ShownDraw[]; readonly viewer: Player }) {
  return (
    <div class="draw-flights" aria-hidden="true">
      {draws
        .filter(({ state }) => state === '移動中')
        .map(({ key, faceUp }) => (
          <div key={key} class="draw-flights__card" {...{ [dataAttributeNameOf(FLIGHT_ATTRIBUTE)]: key }}>
            {faceUp === undefined ? <BackCard /> : <Card card={drawnCardView(faceUp, viewer)} decorative />}
          </div>
        ))}
    </div>
  )
}

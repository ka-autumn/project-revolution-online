import type { CardId, MakerCatalog, WireCandidate } from '@revolution/engine'
import { useRef } from 'preact/hooks'

import { BoardCard, cardKeyOf, labelWhileLocked, pressableAttributes } from './board-card.js'
import { isPickable } from './board-picking.js'
import type { BoardPicking } from './board-picking.js'
import { ListDetail, SheetDetail } from './card-detail.js'
import { ChoiceButton } from './choice-button.js'
import { INITIAL_FOCUS_ATTRIBUTE } from './dialog-focus.js'
import type { MayView } from './input-model.js'
import { KEEP_SCROLL } from './keep-attributes.js'
import { dataAttributeNameOf } from './phone.js'
import { nextPickerId, Picker, useLayerKeys, useSenderLock } from './picker.js'
import { answersOnlyByDeclining, dimsUnselectable } from './view-model.js'
import type { CardView, ShownCardView, ZoneView } from './view-model.js'

/*
 * 盤面の上に重ねるカードの一覧の部品（ADR-0027・ADR-0031・ADR-0041・ADR-0052・ADR-0064・ADR-0078）。
 * 捨札などの中身を見る一覧と、そこから払う一覧、効果で選ばせる一覧（候補・「してもよい」・N 枚まとめて・
 * 見せる一覧）である。
 */

/**
 * スマートフォンで、カードの一覧の上の段に表示する詳細と、カードを押したときの動き（ADR-0034）。
 * 一覧は画面いっぱいに表示されて右の列が無いので、最後に押したカードの詳細を一覧の上に表示する。
 */
export interface PhoneListOptions {
  /** 最後に押したカード。まだ押していなければ `undefined`（案内を表示する）。 */
  readonly shown: CardView | undefined
  /**
   * カードを押した。覚えるだけで、描き直すかは `redraw` で指定する。押すことがそのまま描き直しになる
   * 一覧（選ぶ一覧）は、`redraw` を偽にして二重に描かない。
   */
  readonly onShow: (card: CardId, redraw: boolean) => void
}

/** 捨札・リムーブ・エネルギー・スマッシュの中身を見る一覧で、スマートフォンだけが追加するもの。 */
export interface PhoneViewList extends PhoneListOptions {
  readonly whose: '自分' | '相手'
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

const zoneNameOf = (zone: ZoneView): string => zone.zone.replace(/ゾーン$/, '')

/**
 * 捨札・リムーブの中身を見る一覧（ADR-0027）。並べて、「閉じる」だけを置く。
 *
 * スマートフォン（ADR-0034）では、エネルギー・スマッシュの中身もこの一覧で見る。誰のものかを見出しに追加し、
 * 上の段に最後に押したカードの詳細を表示する。
 */
export function ViewPile({ zone, onClose, phone, makerCatalog }: {
  readonly zone: ZoneView
  readonly onClose: () => void
  readonly phone?: PhoneViewList | undefined
  readonly makerCatalog: MakerCatalog
}) {
  const box = useLayerKeys<HTMLDivElement>(onClose)

  return (
    <Picker
      boxRef={box}
      kind="見る"
      title={phone === undefined ? `${zone.zone}（${zone.count}）` : `${phone.whose}の${zone.zone}（${zone.count}）`}
      lead={viewLeadOf(zone.zone)}
      detail={phone !== undefined && <ListDetail card={phone.shown} makerCatalog={makerCatalog} />}
      foot={<ChoiceButton label="閉じる" onClick={onClose} />}
    >
      {zone.cards.map((card) => (
        <BoardCard
          key={cardKeyOf(card)}
          card={card}
          makerCatalog={makerCatalog}
          // 指で押すと上の段に詳細を表示する。裏向きは、押せるものにしない。
          onPress={phone === undefined || card.kind === '裏' ? undefined : () => phone.onShow(card.id, true)}
        />
      ))}
    </Picker>
  )
}

/** 払う一覧で押せるもの。 */
export interface ChooseZoneHandlers {
  /** 行動をやめる。やめられない場面では渡されない。 */
  readonly onCancel?: (() => void) | undefined
  /** 何も送らずに一覧を閉じる。選ぶのを待たれている間は、囲んだゾーンのボタンから開き直せる。 */
  readonly onClose: () => void
}

/**
 * エネルギー・スマッシュから払うカードを選ぶ一覧（スマートフォン、ADR-0034）。コストの選択中に、
 * 払うカードがあるゾーンのボタンから開く。払えるゾーンが両方なら（プランのコスト）、2 つを「エネルギー」
 * 「スマッシュ」の見出しで分けて 1 つにまとめる。
 *
 * 払うカードを 1 回押すと、その 1 枚を払う。答えは 1 枚ずつ送る（ADR-0008）ので、PC のクリックモードで
 * 盤面のカードを押したときと同じく、確認の段階を挟まない。払う候補でないカード（フリーズしているなど）は、
 * 詳細を上の段に表示するだけ。裏向きのスマッシュも、払う候補なら押せる（置き場所で答える、#127）。
 * 答えたあとの盤面でいったん閉じ、選択が続けば開き直す（`pay-list.ts`）ので、続けて次の 1 枚を選べる。
 *
 * 一覧の下には、「この行動をやめる」（やめられるときだけ）と、何も送らずに戻る「閉じる」を置く。
 * 送ったあとの止め方は「選ぶ」一覧と同じ（`useSenderLock`）。`picking` が無いとき（演出が表示されている間、
 * 繋がっていない間）は、押せるカードの無い一覧になる。
 */
export function ChooseZoneList({ zones, whose, picking, handlers, phone, sent = false, makerCatalog }: {
  readonly zones: readonly ZoneView[]
  readonly whose: '自分' | '相手'
  readonly picking: BoardPicking | undefined
  readonly handlers: ChooseZoneHandlers
  readonly phone: PhoneListOptions
  /** 描き直しの前に、もう答えを送っていたか（#253）。最初から止めておく。 */
  readonly sent?: boolean | undefined
  readonly makerCatalog: MakerCatalog
}) {
  // 見出しの `id` は、一覧の問いの文の `id` より先に取る。ゾーンごとに 1 つ取り、ゾーンが増減しても、残るゾーンは同じ値のままにする。
  const titleIdOf = useRef(new Map<string, string>())
  for (const zone of zones) if (!titleIdOf.current.has(zone.zone)) titleIdOf.current.set(zone.zone, nextPickerId('picker-zone'))
  const onClose = (): void => {
    if (!lock.isSent()) handlers.onClose()
  }
  // Esc は「閉じる」と同じ。何も送らない。行動そのものを取り消すのは「この行動をやめる」だけ（ADR-0033）。
  const box = useLayerKeys<HTMLDivElement>(onClose)
  const lock = useSenderLock(box, sent)
  const onCancel = handlers.onCancel === undefined ? undefined : lock.once(handlers.onCancel)

  const rowOf = (card: CardView) => {
    const pickable = isPickable(card, picking)
    if (card.kind === '表') {
      return (
        <BoardCard
          key={cardKeyOf(card)}
          card={card}
          makerCatalog={makerCatalog}
          extraClasses={[pickable ? 'card--押せる' : 'card--選べない']}
          label={`${card.controlledBy}の${card.name}${pickable ? '（押せます）' : '（選べません）'}`}
          locked={lock.sent}
          onPress={() => {
            // 払う候補でないカードは、詳細を見るだけ。何も送らない。
            if (!pickable) return phone.onShow(card.id, true)

            // 払うと描き直すので、詳細は覚えるだけにして二重に描かない。
            phone.onShow(card.id, false)
            lock.once(() => picking?.onCard(card.id))()
          }}
        />
      )
    }

    // 裏向きは識別子が無いので、置き場所で答える。候補でない札は、押せるものにしない。
    return (
      <BoardCard
        key={cardKeyOf(card)}
        card={card}
        makerCatalog={makerCatalog}
        extraClasses={[pickable && 'card--押せる']}
        locked={lock.sent}
        onPress={pickable ? () => lock.once(() => picking?.onHidden?.(card.at))() : undefined}
      />
    )
  }

  return (
    <Picker
      boxRef={box}
      kind="選ぶ"
      title={`${whose}の${zones.map(zoneNameOf).join('・')}`}
      lead="支払うカードを押してください（押すとその 1 枚を払います。フリーズしているカードは選べません）"
      sending={lock.sent}
      detail={<ListDetail card={phone.shown} makerCatalog={makerCatalog} />}
      // 見出しで分けた並びを、カードの並びの代わりに置く（カードの並びの箱は、各ゾーンの中にある）。
      list={
        <div class="picker__zones" {...{ [dataAttributeNameOf(KEEP_SCROLL)]: '払う一覧' }}>
          {zones.map((zone) => (
            <section key={zone.zone} class="picker__section" data-zone={zone.zone} role="group" aria-labelledby={titleIdOf.current.get(zone.zone)}>
              <h3 class="picker__section-title" id={titleIdOf.current.get(zone.zone)}>
                {zoneNameOf(zone)}
              </h3>
              <div class="picker__cards">{zone.cards.map(rowOf)}</div>
            </section>
          ))}
        </div>
      }
      foot={
        <>
          {onCancel !== undefined && <ChoiceButton label="この行動をやめる" onClick={onCancel} disabled={lock.sent} />}
          <ChoiceButton label="閉じる" onClick={onClose} disabled={lock.sent} />
        </>
      }
    />
  )
}

/** 「選ぶ」一覧で押せるもの。 */
export interface ChoosePickerHandlers {
  /** カードを押した。もう一度押すと選び直しになる（`ChoosePicker` が渡す番号）。 */
  readonly onPick: (index: number | undefined) => void
  readonly onConfirm: (index: number) => void
  readonly onDecline: () => void
  readonly onRewind: () => void
  readonly onCancel: () => void
}

type Candidate = { readonly index: number; readonly candidate: WireCandidate }

/** 表面を見せられない候補の裏面。 */
function BackCandidate({ extraClasses, label, onPress, locked }: {
  readonly extraClasses: readonly (string | false)[]
  readonly label: string | undefined
  readonly onPress: () => void
  readonly locked: boolean
}) {
  return (
    <div
      class={['card card--back', ...extraClasses.filter((each) => each !== false)].join(' ')}
      aria-label={labelWhileLocked(label, locked)}
      {...pressableAttributes(onPress)}
      aria-disabled={locked ? 'true' : undefined}
    >
      <div class="card__face" />
    </div>
  )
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
 * 表示する（ADR-0031）。残ったままの一覧で押されると、2 通目がサーバに断られる。
 */
export function ChoosePicker({ asking, candidates, cardOf, picked, mayDecline, mayRewind, mayCancel, handlers, abilityLabels = [], phone, sent = false, makerCatalog }: {
  readonly asking: string
  readonly candidates: readonly Candidate[]
  readonly cardOf: (id: CardId) => CardView | undefined
  readonly picked: number | undefined
  readonly mayDecline: boolean
  readonly mayRewind: boolean
  readonly mayCancel: boolean
  readonly handlers: ChoosePickerHandlers
  readonly abilityLabels?: readonly string[] | undefined
  /**
   * スマートフォンのときだけ渡す（ADR-0034）。一覧の上の段に表示する、最後に押した札・カードの詳細
   * （能力なら発生源のカード）。
   */
  readonly phone?: PhoneListOptions | undefined
  /** 描き直しの前に、もう答えを送っていたか（#253）。最初から止めておく。 */
  readonly sent?: boolean | undefined
  readonly makerCatalog: MakerCatalog
}) {
  // 選びかけは何も送らない。もう送ったあとは動かさない。
  const onPick = (index: number | undefined): void => {
    if (!lock.isSent()) handlers.onPick(index)
  }
  // Esc は、選びかけを外すだけにする。行動そのものを取り消すのは「この行動をやめる」を押したときだけで、
  // Esc 1 回で行動全体を取り消さない（ADR-0033）。
  const box = useLayerKeys<HTMLDivElement>(() => {
    if (picked !== undefined) onPick(undefined)
  })
  const lock = useSenderLock(box, sent)
  const { once } = lock
  const abilityOnly = candidates.length > 0 && candidates.every(({ candidate }) => candidate.kind === '能力')

  const rowOf = ({ index, candidate }: Candidate) => {
    const isPicked = picked === index
    const how = isPicked ? '（選択中）' : '（押せます）'
    // 押した札・カードの詳細を、一覧の上の段に表示する。選び直すと描き直すので、覚えるだけにする。
    const shownId = candidate.kind === '能力' ? candidate.source : candidate.kind === '見えている' ? candidate.card : undefined
    const pick = (): void => {
      if (phone !== undefined && shownId !== undefined) phone.onShow(shownId, false)
      onPick(isPicked ? undefined : index)
    }

    // 能力の札は文字だけなので、カードの面の光り方（`card--`）ではなく専用の見た目にする。
    if (candidate.kind === '能力') {
      const label = abilityLabels[index] ?? '発生源のない能力'
      return (
        <div
          key={index}
          class={`picker__ability picker__ability--押せる${isPicked ? ' picker__ability--選択中' : ''}`}
          aria-label={labelWhileLocked(`${label}${how}`, lock.sent)}
          // 乗せた・フォーカスした札の発生源のカードを、右の列の詳細に表示する（`render.ts` の `wireCardDetailHover`）。
          // 何をする能力かは通信に含まれないので、表示できるのはカードのテキストまでである。
          data-card-id={candidate.source}
          {...pressableAttributes(pick)}
          aria-disabled={lock.sent ? 'true' : undefined}
        >
          {label}
        </div>
      )
    }

    const extraClasses = ['card--押せる', isPicked && 'card--選択中']
    const found = candidate.kind === '見えている' ? cardOf(candidate.card) : undefined
    if (found?.kind === '表') {
      return (
        <BoardCard
          key={index}
          card={found}
          makerCatalog={makerCatalog}
          extraClasses={extraClasses}
          label={`${found.controlledBy}の${found.name}${how}`}
          onPress={pick}
          locked={lock.sent}
        />
      )
    }

    return (
      <BackCandidate
        key={index}
        extraClasses={extraClasses}
        label={candidate.kind === '見えている' ? undefined : `${index + 1} 番目（裏向き）${how}`}
        onPress={pick}
        locked={lock.sent}
      />
    )
  }

  // 何枚目を選んでいるかは表示しない（ADR-0055）。この一覧が表示するのは `series` を持たない選択で、エンジンが
  // N 枚続けて選ぶと知らないので、分かるのは続けて答えた数（`WireChoice.answered`）にすぎない。
  // コストの答えも含むので、実際の枚数とずれる。N 枚続けて選ぶ選択（`series`）は、`SeriesPicker`
  // が「マークを付けた数 / N 枚」で表示する。
  return (
    <Picker
      boxRef={box}
      kind="選ぶ"
      title="候補から選ぶ"
      lead={asking}
      sending={lock.sent}
      // 能力の札は文字だけなので、枠の幅は中身に合わせて狭める（ADR-0031）。
      className={abilityOnly ? 'picker--ability' : undefined}
      detail={phone !== undefined && <ListDetail card={phone.shown} makerCatalog={makerCatalog} />}
      foot={
        <>
          {mayDecline && <ChoiceButton label="選ばない" onClick={once(handlers.onDecline)} disabled={lock.sent} />}
          {mayRewind && <ChoiceButton label="ひとつ戻る" onClick={once(handlers.onRewind)} disabled={lock.sent} />}
          {mayCancel && <ChoiceButton label="この行動をやめる" onClick={once(handlers.onCancel)} disabled={lock.sent} />}
          <ChoiceButton
            label="これに決める"
            primary
            disabled={picked === undefined || lock.sent}
            onClick={() => {
              if (picked !== undefined) once(handlers.onConfirm)(picked)
            }}
          />
        </>
      }
    >
      {candidates.map(rowOf)}
    </Picker>
  )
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
 * 最初のフォーカスは「はい」に置く。答えが必ず要るので、Esc・暗くしたところを押す、は何もしない。行動そのものを
 * 取り消すのは「この行動をやめる」だけである（ADR-0033）。
 *
 * 答えを送ったあとは、返事が届いて描き直されるまで、すべてのボタンを押せなくして「通信中…」を表示する
 * （`ChoosePicker` と同じ、ADR-0031）。返事より先に描き直されたときは、呼ぶ側が `sent` で渡す。
 */
export function MayDialog({ view, handlers, detailCard, sent = false, makerCatalog }: {
  readonly view: MayView
  readonly handlers: MayHandlers
  /** スマートフォンのときだけ渡す（ADR-0034）。見出しの下に表示する、対象のカード。 */
  readonly detailCard?: CardView | undefined
  readonly sent?: boolean | undefined
  readonly makerCatalog: MakerCatalog
}) {
  const box = useLayerKeys<HTMLDivElement>(undefined)
  const lock = useSenderLock(box, sent)
  const answer = lock.once(handlers.onAnswer)

  return (
    <Picker
      boxRef={box}
      kind="選ぶ"
      title={view.heading}
      lead={view.lead}
      sending={lock.sent}
      className="picker--may"
      detail={<SheetDetail card={detailCard} makerCatalog={makerCatalog} />}
      foot={
        <>
          {view.mayRewind && <ChoiceButton label="ひとつ戻る" onClick={lock.once(handlers.onRewind)} disabled={lock.sent} />}
          {view.mayCancel && <ChoiceButton label="この行動をやめる" onClick={lock.once(handlers.onCancel)} disabled={lock.sent} />}
          <ChoiceButton label="いいえ" onClick={() => answer(false)} disabled={lock.sent} />
          <ChoiceButton label="はい" onClick={() => answer(true)} primary initialFocus disabled={lock.sent} />
        </>
      }
    />
  )
}

/** N 枚をまとめて選ぶ一覧で押せるもの。 */
export interface SeriesPickerHandlers {
  /** カードのマークを付ける・外す。 */
  readonly onToggle: (card: CardId) => void
  /** 「これに決める」。マークを付けた N 枚が揃っている時だけ押せる。 */
  readonly onConfirm: () => void
  readonly onRewind: () => void
  readonly onCancel: () => void
}

/**
 * N 枚をまとめて選ぶ一覧（`WireChoice.series`、ADR-0052）。相手が自分の手札から N 枚を選んで捨てる時のように、
 * サーバは答えを 1 枚ずつ N 回受け取るが、画面は N 枚にマークを付けさせ、「これに決める」を 1 回押させる。
 *
 * 足もとは「n 枚目を選んでいます」の代わりに「{マークを付けた数} / {N} 枚」を表示する。「これに決める」は N 枚に
 * マークが付いた時だけ押せる。押した後に続きの選択を送るのは呼ぶ側で、`sendingFromStart` は、続きを人の操作なしに
 * 送っている間、最初から押せなくして「通信中…」を表示するために使う。
 */
export function SeriesPicker({ asking, candidates, cardOf, marked, count, mayRewind, mayCancel, handlers, sendingFromStart, phone, makerCatalog }: {
  readonly asking: string
  readonly candidates: readonly Candidate[]
  readonly cardOf: (id: CardId) => CardView | undefined
  readonly marked: readonly CardId[]
  /** いま選ぶ枚数（N）。 */
  readonly count: number
  readonly mayRewind: boolean
  readonly mayCancel: boolean
  readonly handlers: SeriesPickerHandlers
  readonly sendingFromStart: boolean
  readonly phone?: PhoneListOptions | undefined
  readonly makerCatalog: MakerCatalog
}) {
  const onToggle = (card: CardId): void => {
    if (!lock.isSent()) handlers.onToggle(card)
  }
  // Esc は、マークを全部外す。行動は取り消さない。行動を取り消すのは「この行動をやめる」だけである（ADR-0033）。
  const box = useLayerKeys<HTMLDivElement>(() => {
    for (const id of marked) onToggle(id)
  })
  const lock = useSenderLock(box, sendingFromStart)
  const { once } = lock

  const rows = candidates.flatMap(({ candidate }) => {
    if (candidate.kind !== '見えている') return []

    const id = candidate.card
    const isMarked = marked.includes(id)
    const found = cardOf(id)
    const extraClasses = ['card--押せる', isMarked && 'card--選択中']
    const toggle = (): void => {
      if (phone !== undefined) phone.onShow(id, false)
      onToggle(id)
    }
    if (found?.kind !== '表') {
      return [<BackCandidate key={id} extraClasses={extraClasses} label={undefined} onPress={toggle} locked={lock.sent} />]
    }

    return [
      <BoardCard
        key={id}
        card={found}
        makerCatalog={makerCatalog}
        extraClasses={extraClasses}
        label={`${found.controlledBy}の${found.name}${isMarked ? '（印を付けています）' : '（押せます）'}`}
        onPress={toggle}
        locked={lock.sent}
      />,
    ]
  })

  return (
    <Picker
      boxRef={box}
      kind="選ぶ"
      title="候補から選ぶ"
      lead={asking}
      sending={lock.sent}
      detail={phone !== undefined && <ListDetail card={phone.shown} makerCatalog={makerCatalog} />}
      foot={
        <>
          <span class="picker__count">{`${marked.length} / ${count} 枚`}</span>
          {mayRewind && <ChoiceButton label="ひとつ戻る" onClick={once(handlers.onRewind)} disabled={lock.sent} />}
          {mayCancel && <ChoiceButton label="この行動をやめる" onClick={once(handlers.onCancel)} disabled={lock.sent} />}
          <ChoiceButton label="これに決める" primary disabled={marked.length !== count || lock.sent} onClick={once(handlers.onConfirm)} />
        </>
      }
    >
      {rows}
    </Picker>
  )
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
export function ShownPicker({ title, asking, shown, confirmIndex, picked, mayDecline, mayRewind, mayCancel, handlers, phone, sent = false, makerCatalog }: {
  readonly title: string
  readonly asking: string
  readonly shown: readonly ShownCardView[]
  /** 「確認した」にあたる候補の番号。確認の選択でなければ `undefined`。 */
  readonly confirmIndex: number | undefined
  readonly picked: number | undefined
  readonly mayDecline: boolean
  readonly mayRewind: boolean
  readonly mayCancel: boolean
  readonly handlers: ChoosePickerHandlers
  readonly phone?: PhoneListOptions | undefined
  /** 描き直しの前に、もう答えを送っていたか（#253）。最初から止めておく。 */
  readonly sent?: boolean | undefined
  readonly makerCatalog: MakerCatalog
}) {
  const onPick = (index: number | undefined): void => {
    if (!lock.isSent()) handlers.onPick(index)
  }
  // 見るだけの確認では、Esc で閉じるものが無い。選びかけがある時だけ、それを外す。
  const box = useLayerKeys<HTMLDivElement>(() => {
    if (picked !== undefined) onPick(undefined)
  })
  const lock = useSenderLock(box, sent)
  const { once } = lock
  const anySelectable = dimsUnselectable(shown)
  // 選べるカードも確認も無い一覧（条件に合うカードが無い山札）は、「選ばない」だけが答えになる。
  const declineOnly = answersOnlyByDeclining(shown, confirmIndex)

  const rowOf = ({ card, candidate }: ShownCardView) => {
    if (candidate === undefined) {
      // 選べるかどうかを色や濃さだけで区別させない。読み上げにも表示する（#94）。選べるカードが 1 枚も
      // 無い一覧は、見せるための一覧なので、薄くも「選べません」ともしない。
      return (
        <BoardCard
          key={card.id}
          card={card}
          makerCatalog={makerCatalog}
          extraClasses={[anySelectable && 'card--見るだけ']}
          label={anySelectable ? `${card.controlledBy}の${card.name}（選べません）` : undefined}
          // スマートフォンは右の列が無いので、押すと上の段に詳細を表示する。押しても答えは送らない。
          onPress={phone === undefined ? undefined : () => phone.onShow(card.id, true)}
          locked={lock.sent}
        />
      )
    }

    const isPicked = picked === candidate
    return (
      <BoardCard
        key={card.id}
        card={card}
        makerCatalog={makerCatalog}
        extraClasses={['card--押せる', isPicked && 'card--選択中']}
        label={`${card.controlledBy}の${card.name}${isPicked ? '（選択中）' : '（押せます）'}`}
        onPress={() => {
          if (phone !== undefined) phone.onShow(card.id, false)
          onPick(isPicked ? undefined : candidate)
        }}
        locked={lock.sent}
      />
    )
  }

  const decide =
    confirmIndex === undefined ? (
      <ChoiceButton
        label="これに決める"
        primary
        disabled={picked === undefined || lock.sent}
        onClick={() => {
          if (picked !== undefined) once(handlers.onConfirm)(picked)
        }}
      />
    ) : (
      <ChoiceButton label="確認した" primary initialFocus disabled={lock.sent} onClick={() => once(handlers.onConfirm)(confirmIndex)} />
    )

  return (
    <Picker
      boxRef={box}
      kind="選ぶ"
      title={title}
      lead={asking}
      sending={lock.sent}
      detail={phone !== undefined && <ListDetail card={phone.shown} makerCatalog={makerCatalog} />}
      // カードを押すと選びかけのマークが変化して描き直す。数十枚の山札を押すたびに先頭へ戻らないよう、
      // スクロールした位置を戻す（`KEEP_SCROLL`）。相手の手札の確認も同じ部品である。
      listAttributes={{ [dataAttributeNameOf(KEEP_SCROLL)]: '見せる一覧' }}
      foot={
        <>
          {mayDecline && (
            <ChoiceButton label="選ばない" primary={declineOnly} initialFocus={declineOnly} disabled={lock.sent} onClick={once(handlers.onDecline)} />
          )}
          {mayRewind && <ChoiceButton label="ひとつ戻る" onClick={once(handlers.onRewind)} disabled={lock.sent} />}
          {mayCancel && <ChoiceButton label="この行動をやめる" onClick={once(handlers.onCancel)} disabled={lock.sent} />}
          {/* 「選ばない」だけが答えになる一覧には、「これに決める」を置かない。 */}
          {!declineOnly && decide}
        </>
      }
    >
      {shown.map(rowOf)}
    </Picker>
  )
}

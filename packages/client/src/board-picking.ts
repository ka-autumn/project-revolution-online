import type { CardId, Square, WireCardPosition } from '@revolution/engine'

import type { AreaPointerStore } from './area-highlight.js'
import { keyOfPosition } from './view-model.js'
import type { CardView } from './view-model.js'

/*
 * 盤面をクリックして操作するための手がかり（#94）。盤面（`duel-board.tsx`）と、盤面の上に重ねる層の
 * 部品（`board-card.tsx`・`duel-pickers.tsx`）の両方が使う。
 */

/**
 * 押せるスクエア 1 つ。押した時に何を送るかはここに無い。置き先なら手を送り
 * （`input-model.ts` の `DestinationView`）、効果が選ばせているなら候補の番号で答える
 * （同 `ChoiceSquareView`）。どちらかは渡す側が知っている。
 */
export interface PickableSquare {
  readonly square: Square
  readonly label: string
  /** エリアごと選んでいる（効果がエリアを選ばせている場面、#278）。`input-model.ts` の同名の型と同じ。 */
  readonly wholeArea?: true
}

/**
 * 盤面をクリックして操作するための手がかり（#94）。押していない時は `undefined`。
 *
 * どれを押せるかはここで決定しない。届いた手が指しているところを `input-model.ts` がすでに
 * 並べていて（`pickView`）、描く側はそれを描くだけである。
 */
export interface BoardPicking {
  readonly pickable: readonly CardId[]
  readonly picked: CardId | undefined
  /**
   * 何枚かを続けて選んでいる間の、答えを送り終えたユニット（ADR-0088）。`picked` と同じ「選んでいる」見た目に
   * する。候補からは外れているので、押せない。
   */
  readonly chosen?: readonly CardId[]
  /** 光らせるスクエア。押す先がカードだけの場面では空か、渡されない。 */
  readonly squares?: readonly PickableSquare[]
  /**
   * エリアごと選んでいる間の、カーソルとフォーカスのあるスクエアの覚え先（`area-highlight.ts`）。
   * 描き直しをまたいで持つので、呼ぶ側（`index.ts`）が渡す。エリアを選ぶ場面でだけ渡される。
   */
  readonly areaPointer?: AreaPointerStore
  /**
   * 「このエリアを選ぶ」のシート（スマートフォン、ADR-0034）が開いている間の、シートを表示したスクエア。
   * そのエリアは、カーソルとフォーカスに関わらず強調する。閉じていれば渡されない。
   */
  readonly areaSheet?: Square
  /**
   * 押せる裏向きのカードの置き場所（#127）。行える手を選ぶ場面では渡されない。
   *
   * 裏向きのカードは識別子を持たない（`view-model.ts` の `CardView`）ので、押せるかどうかも
   * 置き場所で判定する。どれが押せるかはここで決定しないのは、表向きのカードと同じである。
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
  /**
   * バトル中に手を選んでいる（クリックモード、対戦画面の仕様書の「バトル中に自分が手を選ぶ時」）。押せるカードを
   * 橙の実線で光らせ、押せる自分のトラップのあるトラップゾーンを、ゾーンのどこを押しても押せるようにする。
   * `largeTrap` は、トラップゾーンを拡大して置くか（「盤面を見る」の間は元の大きさに戻す）。
   */
  readonly usable?: { readonly largeTrap: boolean }
  readonly onCard: (card: CardId) => void
  /**
   * 選んでいる行動をやめる。コストなど中のカードから選ぶゾーンの枠の近くに表示する。やめられない場面
   * （戻れない選択）では渡されない。
   */
  readonly onCancelChoice?: () => void
  readonly onSquare?: (square: Square) => void
  readonly onHidden?: (at: WireCardPosition) => void
  /**
   * 押せるもの以外のところが押された。カードを選んでいる間だけ渡され、選びかけを外す（#249）。
   * 何を押せるかはここで決定しない（`duel-screen.tsx` の `keepsPicking` が DOM のクラスや属性で見分ける）。
   */
  readonly onBlank?: () => void
}

/** その置き場所の裏向きのカードが押せるか。 */
function picksHidden(picking: BoardPicking | undefined, at: WireCardPosition): boolean {
  const key = keyOfPosition(at)
  return picking?.hidden?.some((each) => keyOfPosition(each) === key) ?? false
}

/** そのカードが押せるか。表向きは識別子で、裏向きは置き場所で判定する。 */
export function isPickable(card: CardView, picking: BoardPicking | undefined): boolean {
  return card.kind === '裏' ? picksHidden(picking, card.at) : (picking?.pickable.includes(card.id) ?? false)
}

/**
 * 押せるものが 1 つでもあるか。ある間だけ、押せないカード・スクエアを読み上げで「押せません」と
 * 言う（ADR-0033）。何も押せない間（相手の番など）は、全部に付けると耳障りになる。
 */
export function hasPressable(picking: BoardPicking | undefined): boolean {
  return (
    picking !== undefined &&
    (picking.pickable.length > 0 ||
      (picking.squares?.length ?? 0) > 0 ||
      (picking.hidden?.length ?? 0) > 0 ||
      picking.trapZone !== undefined ||
      picking.deck !== undefined)
  )
}

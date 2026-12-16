import type { MakerCatalog, MoveDirection } from '@revolution/engine'

import { CardFace } from './card-face.js'
import { Star } from './card-icons.js'
import { metadataRowsOf } from './card-metadata.js'
import { Flavor, OperationalNote } from './card-notes.js'
import { CardTextParagraphs } from './card-text.js'
import { GrantedAbilitiesBox, GrantedParagraphs } from './granted-keyword.js'
import { cardInfoRowsOf, primaryColorOf } from './view-model.js'
import type { CardView, PendingAbilityView } from './view-model.js'

/*
 * 対戦画面のカードの詳細（ADR-0027・ADR-0034・ADR-0078）。右の列の詳細（`duel-side.tsx`）と、
 * 盤面の上に重ねる層（`duel-pickers.tsx`・`duel-dialogs.tsx`）の両方が、同じ中身をここから作成する。
 */

type FaceUpCard = CardView & { readonly kind: '表' }

interface DetailProps {
  readonly card: FaceUpCard
  readonly makerCatalog: MakerCatalog
}

/** 移動方向の表示。ムーブアイコンを持たなければ「なし」。 */
function moveIconLabel(directions: readonly MoveDirection[]): string {
  return directions.length === 0 ? 'なし' : directions.join('・')
}

/** カードの詳細の、拡大した面の下に添える補足の 1 行。 */
function detailNoteOf(card: FaceUpCard): string {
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
 * 誘発待ちの枠（ADR-0063）。そのカードを対象にしている、作成された誘発型能力を 1 つにつき 1 行で並べる。
 * 作成したカードが対象のカード自身と違う時だけ、行の末に名前を添える。印刷されたテキストではないので、
 * 面の外に、注記の枠と違う色の枠で表示する。
 */
function PendingAbilities({ pending }: { readonly pending: readonly PendingAbilityView[] }) {
  return (
    <div class="detail__pending">
      <p class="detail__pending-title">誘発待ち</p>
      {pending.map((each) => (
        <p class="">{each.by === undefined ? each.text : `${each.text}（${each.by}）`}</p>
      ))}
    </div>
  )
}

const frameClassOf = (card: FaceUpCard): string => `card card--${card.controlledBy} card--色-${primaryColorOf(card.colors)}`

/** 拡大した面と、運用の注記・誘発待ち（持つカードだけ）と、その下の補足の 1 行。 */
export function CardDetailParts({ card, makerCatalog }: DetailProps) {
  const noted = card.operationalNote.length > 0
  const waiting = card.pending.length > 0
  const granted = card.modified?.grantedAbilities ?? []
  const metadata = metadataRowsOf(card, makerCatalog)

  return (
    <>
      <div class={`${frameClassOf(card)} card--拡大${noted ? ' card--注記つき' : ''}${waiting ? ' card--誘発待ちつき' : ''}`}>
        <CardFace card={card} makerCatalog={makerCatalog} big />
      </div>
      <div class="detail__annotations">
        {metadata.length > 0 && (
          <dl class="detail__metadata">
            {metadata.map((row) => (
              <>
                <dt class="">{row.label}</dt>
                <dd class="">{row.value}</dd>
              </>
            ))}
          </dl>
        )}
        {noted && <OperationalNote lines={card.operationalNote} />}
        {waiting && <PendingAbilities pending={card.pending} />}
        {granted.length > 0 && <GrantedAbilitiesBox abilities={granted} />}
      </div>
      <p class="detail__note">{detailNoteOf(card)}</p>
    </>
  )
}

/**
 * スマートフォンのカードの詳細。左にカードの面、右に文字でカードの情報を全部表示する（デッキを組む画面の
 * 詳細と同じ並べ方、ADR-0028）。右の列が無く、面だけでは能力テキストが読み切れないため。
 *
 * 面は、カードの一覧と同じ小さな面（拡大しない）にする。拡大した面は、小さい枠では内容が収まらず潰れる。
 * 能力テキストと運用の注記を含む情報は、右の側で読む。面の高さを超える分は、右の側だけを縦に送る
 * （面と右の側が枠をはみ出さない）。
 */
function PhoneDetailParts({ card, makerCatalog }: DetailProps) {
  const rows = [...cardInfoRowsOf(card), ...metadataRowsOf(card, makerCatalog)]
  const granted = card.modified?.grantedAbilities ?? []

  return (
    <>
      <div class={frameClassOf(card)}>
        <CardFace card={card} makerCatalog={makerCatalog} />
      </div>
      <div class="detail__info">
        {/* スターは名前の前に表示する（デッキを組む画面の詳細と同じ。行を増やさない）。 */}
        <div class="detail__name">
          <Star count={card.stars} reverse={false} />
          <Star count={card.reverseStars} reverse />
          {card.name}
        </div>
        <dl class="detail__rows">
          {rows.map((row) => (
            <>
              <dt class="">{row.label}</dt>
              <dd class="">{row.value}</dd>
            </>
          ))}
        </dl>
        {card.artwork?.flavor ? <Flavor flavor={card.artwork.flavor} colors={card.colors} type={card.type} /> : null}
        {(card.text.length > 0 || card.grantedKeywords.length > 0) && (
          <div class="detail__text">
            <CardTextParagraphs lines={card.text} />
            <GrantedParagraphs granted={card.grantedKeywords} />
          </div>
        )}
        {card.operationalNote.length > 0 && <OperationalNote lines={card.operationalNote} />}
        {card.pending.length > 0 && <PendingAbilities pending={card.pending} />}
        {granted.length > 0 && <GrantedAbilitiesBox abilities={granted} />}
        <p class="detail__note">{detailNoteOf(card)}</p>
      </div>
    </>
  )
}

/**
 * スマートフォンのカードの詳細の枠（ADR-0034）。右の列が無いので、シートの上の段・一覧の上の段に表示する。
 * 表示するカードが無いとき（表が見えていない、まだ何も押していない）は、`guide` があればその案内を表示し、
 * 無ければ何も表示しない。
 */
function PhoneDetail({ card, makerCatalog, className, guide }: {
  readonly card: CardView | undefined
  readonly makerCatalog: MakerCatalog
  readonly className: string
  readonly guide?: string
}) {
  const shown = card?.kind === '表' ? card : undefined
  if (shown === undefined && guide === undefined) return null

  return (
    <div class={`phone-only ${className}`} aria-live="polite">
      {shown === undefined ? <p class="detail__none">{guide}</p> : <PhoneDetailParts card={shown} makerCatalog={makerCatalog} />}
    </div>
  )
}

/**
 * バトル中に手を選ぶ時の確認の上に、別の枠で表示するカードの詳細（対戦画面の仕様書の「バトル中に自分が手を選ぶ時」）。
 * PC でも表示する。表が見えていなければ何も表示しない。
 */
export function BattleDetail({ card, makerCatalog }: { readonly card: CardView | undefined; readonly makerCatalog: MakerCatalog }) {
  if (card?.kind !== '表') return null
  return (
    <div class="dialog__detail dialog__detail--枠" aria-live="polite">
      <PhoneDetailParts card={card} makerCatalog={makerCatalog} />
    </div>
  )
}

/** 選んだカードで行える手を並べるシートなどの上の段に表示する、カードの詳細。表が見えていなければ何も表示しない。 */
export function SheetDetail({ card, makerCatalog }: { readonly card: CardView | undefined; readonly makerCatalog: MakerCatalog }) {
  return <PhoneDetail card={card} makerCatalog={makerCatalog} className="dialog__detail" />
}

const LIST_DETAIL_GUIDE = 'カードを押すと、ここに詳細が出ます。'

/** カードの一覧の上の段に表示する、最後に押したカードの詳細（スマートフォン、ADR-0034）。まだ押していなければ案内を表示する。 */
export function ListDetail({ card, makerCatalog }: { readonly card: CardView | undefined; readonly makerCatalog: MakerCatalog }) {
  return <PhoneDetail card={card} makerCatalog={makerCatalog} className="picker__detail" guide={LIST_DETAIL_GUIDE} />
}

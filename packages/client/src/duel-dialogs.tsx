import type { MakerCatalog } from '@revolution/engine'
import type { ComponentChildren, RefObject } from 'preact'
import { useRef } from 'preact/hooks'

import { BattleDetail, SheetDetail } from './card-detail.js'
import { ChoiceButton } from './choice-button.js'
import type { DeclineWording } from './decline-wording.js'
import type { AskOption, AskView } from './input-model.js'
import { Sending, useLayerKeys, useSenderLock } from './picker.js'
import type { CardView } from './view-model.js'

/*
 * 盤面の上に重ねる確認の問いと、「このエリアを選ぶ」「選択する」のシートの部品（#249・ADR-0034・ADR-0078・ADR-0084）。
 * ブラウザの確認ダイアログは使わない（`building-dialogs.tsx` の `ConfirmDialog` と同じ）。
 */

/** 聞くダイアログで押せるもの。 */
export interface AskHandlers {
  readonly onChoose: (option: AskOption) => void
  /** やめる。ダイアログを閉じて、カードを選んでいない状態に戻る。何も送らない。 */
  readonly onCancel: () => void
}

/**
 * 層（暗くしたところ）と、その中の箱。箱は、フォーカスを置ける要素にする（Tab の止まる先には加えない）。
 * 送ったあと、押せなくしたボタンからフォーカスを移す先である。暗くしたところを押すのは、閉じる操作と同じ。
 * Esc は、フォーカスがどこにあっても一番上の層が受ける。
 */
function DialogLayer({ layer, box, className, describedBy, sent, onDismiss, above, children }: {
  readonly layer: RefObject<HTMLDivElement | null>
  readonly box: RefObject<HTMLDivElement | null>
  readonly className?: string
  readonly describedBy: string
  readonly sent: boolean
  readonly onDismiss: () => void
  /** 箱の上に、別の枠で重ねるもの（バトル中のカードの詳細）。 */
  readonly above?: ComponentChildren
  readonly children: ComponentChildren
}) {
  return (
    <div
      ref={layer}
      class={className === undefined ? 'dialog' : `dialog ${className}`}
      onClick={(event) => {
        if (event.target === event.currentTarget) onDismiss()
      }}
    >
      {above}
      <div
        ref={box}
        class="dialog__box"
        role="dialog"
        aria-modal="true"
        aria-labelledby="dialog-title"
        aria-describedby={describedBy}
        tabIndex={-1}
        aria-busy={sent ? 'true' : undefined}
      >
        {children}
      </div>
    </div>
  )
}

/** 行える手の 1 つを見分ける値。送る手か、行き先を絞る手の種類である。 */
const optionKeyOf = (option: AskOption): string => ('send' in option ? JSON.stringify(option.send) : `aim:${option.aim}`)

/**
 * 選んだカードの手を聞くダイアログ（#249）。画面の中に重ねる。
 *
 * 手が 1 つなら確認（左にキャンセル、右に手）、2 つ以上なら選ぶ（手を縦に並べ、最後にキャンセル）。
 * 見出し（カード名）と何を聞いているかは、読み上げに結び付ける。最初の手にフォーカスを置く——デッキ構築の
 * 確認は戻せないことを聞くのでキャンセルに置くが、ここは手を行うために表示しているので、Enter で
 * そのまま進める。Esc・暗くしたところを押すのは、キャンセルと同じ。
 *
 * 手を送ったあとは、返事（盤面など）が届いて描き直されるまで、このダイアログは古い画面のまま残る。
 * その間に押されると 2 通目が送られるので、送った時点ですべてのボタンを押せなくし、通信中であることを
 * 表示する。送った手は取り消せないので、キャンセルも Esc も効かせない。アニメーションは使わない（ADR-0027）。
 * 返事より先に描き直されたときは、送ったかどうかを呼ぶ側が `sentBefore` で渡し、
 * 最初から止めておく（#253）。
 *
 * スマートフォン（ADR-0034）では、下からのシートになる（見た目は `style.css`）。右の列が無いので、
 * `detailCard` の詳細を一番上の段に一緒に表示する。手が 1 つも無いときは、カードの詳細を見るだけのシートで、
 * 閉じるボタンは「閉じる」にする。
 */
export function AskDialog({ view, handlers, detailCard, sentBefore = false, makerCatalog, inBattle = false }: {
  readonly view: AskView
  readonly handlers: AskHandlers
  readonly detailCard?: CardView | undefined
  readonly sentBefore?: boolean | undefined
  readonly makerCatalog: MakerCatalog
  /**
   * バトル中に手を選んでいる時の確認か（対戦画面の仕様書の「バトル中に自分が手を選ぶ時」）。画面の下に、カードの詳細と
   * 確認を、別々の枠で上下に重ねて表示する。拡大した枠と盤面が隠れないように、背面は暗くしない。PC もスマートフォンも同じ。
   */
  readonly inBattle?: boolean
}) {
  const onCancel = (): void => {
    if (!lock.isSent()) handlers.onCancel()
  }
  // フォーカスを置くのは、開いたときの 1 回だけ（`dialog-focus.ts`）。ここで毎回置くと、描き直すたびに先頭へ戻る。
  const layer = useLayerKeys<HTMLDivElement>(onCancel)
  const box = useRef<HTMLDivElement>(null)
  const lock = useSenderLock(box, sentBefore)
  const subject = view.subject
  const choose = (option: AskOption) => (
    <ChoiceButton
      key={optionKeyOf(option)}
      label={option.label}
      primary={view.options.length === 1}
      disabled={lock.sent}
      onClick={() => {
        if (lock.isSent()) return
        // 行き先を絞るだけの選択肢は何も送らず、すぐ描き直されるので、待つことが無い。
        if ('send' in option) lock.lock()
        handlers.onChoose(option)
      }}
    />
  )
  const cancel = <ChoiceButton key="cancel" label={view.options.length === 0 ? '閉じる' : 'キャンセル'} disabled={lock.sent} onClick={onCancel} />
  const first = view.options[0]

  return (
    <DialogLayer
      layer={layer}
      box={box}
      {...(inBattle ? { className: 'dialog--バトル', above: <BattleDetail card={detailCard} makerCatalog={makerCatalog} /> } : {})}
      describedBy={subject === undefined ? 'dialog-lead' : 'dialog-subject dialog-lead'}
      sent={lock.sent}
      onDismiss={onCancel}
    >
      {!inBattle && <SheetDetail card={detailCard} makerCatalog={makerCatalog} />}
      <h2 class="dialog__title" id="dialog-title">
        {view.heading}
      </h2>
      {/* 見出しが場所の名前のときだけ、そこにあるカードの名前を見出しと聞く文の間に置く。 */}
      {subject !== undefined && (
        <p class="dialog__subject" id="dialog-subject">
          {subject}
        </p>
      )}
      <p class="dialog__lead" id="dialog-lead">
        {view.lead}
      </p>
      <Sending sent={lock.sent} className="dialog__sending" />
      {view.options.length === 1 && first !== undefined ? (
        <div class="dialog__row">
          {cancel}
          {choose(first)}
        </div>
      ) : (
        <>
          {view.options.length > 0 && <div class="dialog__actions">{view.options.map(choose)}</div>}
          <div class="dialog__cancel">{cancel}</div>
        </>
      )}
    </DialogLayer>
  )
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
 * 開いた直後のフォーカスは「閉じる」に置く。送った答えは取り消せないので、戻せないことを聞く確認として扱う。
 *
 * 送ったかどうか（`sent`）は呼ぶ側の状態（`phone.ts` の `areaSheetSent`）が持つ。送ったあとは返事が届くまで、
 * ボタンを押せなくして「通信中…」を表示し、閉じる操作（閉じる・Esc・背面）も効かせない。描き直されても同じ。
 */
export function AreaSheet({ heading, cards, sent, handlers, makerCatalog }: {
  readonly heading: string
  /** そのスクエアにいるカード。表が見えていないものは、詳細を表示しない。 */
  readonly cards: readonly CardView[]
  readonly sent: boolean
  readonly handlers: AreaSheetHandlers
  readonly makerCatalog: MakerCatalog
}) {
  const onClose = (): void => {
    if (!lock.isSent()) handlers.onClose()
  }
  const layer = useLayerKeys<HTMLDivElement>(onClose)
  const box = useRef<HTMLDivElement>(null)
  // 押した直後から、描き直しを待たずに止める。描き直したあとの分は、呼ぶ側の状態が `sent` で渡す。
  const lock = useSenderLock(box, sent)
  const shown = cards.filter((card) => card.kind === '表')

  return (
    <DialogLayer layer={layer} box={box} className="dialog--エリア" describedBy="dialog-lead" sent={lock.sent} onDismiss={onClose}>
      <h2 class="dialog__title" id="dialog-title">
        {heading}
      </h2>
      {shown.length > 0 && (
        <div class="dialog__details">
          {shown.map((card) => (
            <SheetDetail key={card.id} card={card} makerCatalog={makerCatalog} />
          ))}
        </div>
      )}
      <p class="dialog__lead" id="dialog-lead">
        このエリアを選びますか
      </p>
      <Sending sent={lock.sent} className="dialog__sending" />
      <div class="dialog__actions">
        <ChoiceButton label="このエリアを選ぶ" primary disabled={lock.sent} onClick={lock.once(() => handlers.onChoose())} />
      </div>
      <div class="dialog__cancel">
        <ChoiceButton label="閉じる" initialFocus disabled={lock.sent} onClick={onClose} />
      </div>
    </DialogLayer>
  )
}

/** 「選択する」のシートで押せるもの。 */
export interface TargetSheetHandlers {
  /** 「選択する」を押した。答え（候補の番号）を送る。 */
  readonly onChoose: () => void
  /** 閉じる。何も送らない。 */
  readonly onClose: () => void
}

/**
 * 選ぶのを待たれている間、押せる表向きのカードを押したときの下からのシート（スマートフォン、ADR-0084）。
 *
 * 並びは、カードの詳細 → 見出し（カードの名前）→ 聞く文 → 「通信中…」→ ボタン。詳細と見出しの並びは、詳細だけを
 * 見るシートと同じ。一番下に「選択する」と「閉じる」を縦に並べ、「選択する」を押して初めて答えを送る。
 * 開いた直後のフォーカスは「閉じる」に置く。送った答えは取り消せないので、戻せないことを聞く確認として扱う
 * （エリアのシートと同じ）。
 *
 * 送ったかどうか（`sent`）は呼ぶ側の状態（`phone.ts` の `targetSheetSent`）が持つ。送ったあとは返事が届くまで、
 * ボタンを押せなくして「通信中…」を表示し、閉じる操作（閉じる・Esc・背面）も効かせない。描き直されても同じ。
 *
 * 選ばない時に失うものがある選択では、聞く文と「選択する」のボタンを、結果を書いた文言にする（ADR-0089）。
 */
export function TargetSheet({ card, declineWording, sent, handlers, makerCatalog }: {
  /** 押したカード。表向きのカードだけがこのシートを開く（裏向きは詳細が無く、1 回のタップで答える）。 */
  readonly card: Extract<CardView, { readonly kind: '表' }>
  readonly declineWording?: DeclineWording | undefined
  readonly sent: boolean
  readonly handlers: TargetSheetHandlers
  readonly makerCatalog: MakerCatalog
}) {
  const onClose = (): void => {
    if (!lock.isSent()) handlers.onClose()
  }
  const layer = useLayerKeys<HTMLDivElement>(onClose)
  const box = useRef<HTMLDivElement>(null)
  // 押した直後から、描き直しを待たずに止める。描き直したあとの分は、呼ぶ側の状態が `sent` で渡す。
  const lock = useSenderLock(box, sent)

  return (
    <DialogLayer layer={layer} box={box} className="dialog--カード選択" describedBy="dialog-lead" sent={lock.sent} onDismiss={onClose}>
      <SheetDetail card={card} makerCatalog={makerCatalog} />
      <h2 class="dialog__title" id="dialog-title">
        {card.name}
      </h2>
      <p class="dialog__lead" id="dialog-lead">
        {declineWording?.sheetAsking ?? 'このカードを選びますか'}
      </p>
      <Sending sent={lock.sent} className="dialog__sending" />
      <div class="dialog__actions">
        <ChoiceButton label={declineWording?.sheetChooseLabel ?? '選択する'} primary disabled={lock.sent} onClick={lock.once(() => handlers.onChoose())} />
      </div>
      <div class="dialog__cancel">
        <ChoiceButton label="閉じる" initialFocus disabled={lock.sent} onClick={onClose} />
      </div>
    </DialogLayer>
  )
}

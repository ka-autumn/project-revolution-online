import type { DuelFormat, RestrictionChoice, ShareVisibility, WireRestrictionList } from '@revolution/engine'
import { useLayoutEffect, useRef } from 'preact/hooks'

import { DECK_DESCRIPTION_LIMIT, DECK_NAME_LIMIT } from './deck-builder.js'
import type { ConfirmView } from './deck-builder.js'
import { Chip } from './filter-chips.js'
import { SHARE_VISIBILITIES } from './recipe-screens.js'
import type { ShareDraft, SharingState } from './recipe.js'
import { RulesPicker } from './rules-picker.js'
import { useTextBinding } from './text-binding.js'

/*
 * デッキ構築の上に重ねるダイアログ（確認と共有）の部品（#193、ADR-0022・ADR-0078）。ロビーのデッキの「…」からも開くので、
 * ロビーの上にも重なる（ADR-0029）。
 */

export interface ConfirmDialogProps {
  readonly view: ConfirmView
  readonly onConfirm: () => void
  readonly onCancel: () => void
}

/**
 * 押す前に尋ねるところ（#193）。ブラウザの確認ダイアログは使わない。
 *
 * 画面の上に重ね、答えるまで下を押せなくする。尋ねている間に描き直されても、呼ぶ側が状態として
 * 持っているので消えない（`deck-builder.ts` の `BuilderConfirm`）。表示した時にやめる側へフォーカスを移す——
 * 戻せないことを尋ねているので、Enter を押しただけで進まないようにする。Escape でもやめられる。枠もフォーカスを
 * 受け取れるようにして、問いの文などボタン以外の所を押した後でも Escape が届くようにする。
 */
export function ConfirmDialog({ view, onConfirm, onCancel }: ConfirmDialogProps) {
  const cancel = useRef<HTMLButtonElement>(null)
  // 描き直しをまたいで要素が残るので、フォーカスを移すのは表示した時の 1 度だけである。同じ描き直しの中の
  // ほかの処理がフォーカスを移した後に移したいので、1 拍おく。
  useLayoutEffect(() => {
    queueMicrotask(() => cancel.current?.focus())
  }, [])

  return (
    <div
      class="confirm"
      onKeyDown={(event) => {
        if (event.key === 'Escape') onCancel()
      }}
      // 重ねた層の外側（暗くしたところ）を押しても、やめる。
      onClick={(event) => {
        if (event.target === event.currentTarget) onCancel()
      }}
    >
      <div class="confirm__box" role="alertdialog" aria-modal="true" aria-describedby="confirm-message" tabIndex={-1}>
        <p class="confirm__message" id="confirm-message">
          {view.message}
        </p>
        <div class="confirm__buttons">
          <button ref={cancel} class="choice__button" onClick={onCancel}>
            {view.cancelLabel}
          </button>
          <button class="choice__button confirm__danger" onClick={onConfirm}>
            {view.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

/** 共有するダイアログで押せるもの（ADR-0022）。 */
export interface ShareDialogHandlers {
  readonly onName: (name: string) => void
  readonly onDescription: (description: string) => void
  readonly onVisibility: (visibility: ShareVisibility) => void
  readonly onFormat: (format: DuelFormat) => void
  readonly onRestriction: (restriction: RestrictionChoice) => void
  readonly onShare: () => void
  /** リンクをコピーする。組み立てるのは呼ぶ側（`recipe.ts` の `recipeLinkOf`）。 */
  readonly onCopyLink: (link: string) => void
  readonly onClose: () => void
}

export interface ShareDialogProps {
  readonly state: SharingState
  readonly restrictions: readonly WireRestrictionList[]
  /** 共有できた時に表示するリンク。呼ぶ側が組み立てる。 */
  readonly link: string | undefined
  readonly handlers: ShareDialogHandlers
}

/** 公開の段階を選ぶところ（ADR-0022）。選べるのは 2 つだけなので、`select` ではなくボタンで選ばせる。 */
function VisibilityPicker({ chosen, onVisibility }: {
  readonly chosen: ShareVisibility
  readonly onVisibility: (visibility: ShareVisibility) => void
}) {
  return (
    <div class="share__visibility">
      <span class="share__visibility-label">公開の段階</span>
      {SHARE_VISIBILITIES.map((option) => (
        <Chip key={option} pressed={option === chosen} onPress={() => onVisibility(option)}>
          {option}
        </Chip>
      ))}
    </div>
  )
}

/** 名前・解説・公開の段階・ルールを打ち込むところ。 */
function ShareDraftBox({ draft, sending, refusal, restrictions, handlers }: {
  readonly draft: ShareDraft
  readonly sending: boolean
  readonly refusal: string | undefined
  readonly restrictions: readonly WireRestrictionList[]
  readonly handlers: ShareDialogHandlers
}) {
  const name = useTextBinding<HTMLInputElement>({ value: draft.name, onValue: handlers.onName })
  const description = useTextBinding<HTMLTextAreaElement>({ value: draft.description, onValue: handlers.onDescription })

  return (
    <div class="confirm__box share" role="dialog" aria-modal="true">
      <h2 class="share__title">デッキを共有する</h2>
      <input
        ref={name.ref}
        class="share__name"
        type="text"
        maxLength={DECK_NAME_LIMIT}
        aria-label="共有する名前"
        onInput={name.onInput}
        onCompositionStart={name.onCompositionStart}
        onCompositionEnd={name.onCompositionEnd}
      />
      <textarea
        ref={description.ref}
        class="share__description"
        maxLength={DECK_DESCRIPTION_LIMIT}
        rows={2}
        placeholder="解説（無くてもかまいません）"
        aria-label="共有する解説"
        onInput={description.onInput}
        onCompositionStart={description.onCompositionStart}
        onCompositionEnd={description.onCompositionEnd}
      />
      <VisibilityPicker chosen={draft.visibility} onVisibility={handlers.onVisibility} />
      {/* 共有する人が形式と禁止／制限リストを選んで規定を確認する（ADR-0022）。部屋を作成する時と同じ選び方を使う。 */}
      <RulesPicker
        restrictions={restrictions}
        chosen={{ format: draft.format, restriction: draft.restriction }}
        onFormat={handlers.onFormat}
        onRestriction={handlers.onRestriction}
      />
      {refusal !== undefined && <p class="refusal">行えませんでした: {refusal}</p>}
      <div class="confirm__buttons">
        <button class="choice__button" onClick={handlers.onClose}>
          やめる
        </button>
        <button class="choice__button" disabled={sending} onClick={handlers.onShare}>
          共有する
        </button>
      </div>
    </div>
  )
}

/** 共有できた後の、リンクを表示するところ。 */
function ShareDoneBox({ link, handlers }: Pick<ShareDialogProps, 'link' | 'handlers'>) {
  return (
    <div class="confirm__box share" role="dialog" aria-modal="true">
      <p class="share__done">共有しました。このリンクを渡せます</p>
      {link !== undefined && <input class="share__link" type="text" readOnly value={link} aria-label="共有のリンク" />}
      <div class="confirm__buttons">
        <button class="choice__button" onClick={() => link !== undefined && handlers.onCopyLink(link)}>
          リンクをコピーする
        </button>
        <button class="choice__button" onClick={handlers.onClose}>
          閉じる
        </button>
      </div>
    </div>
  )
}

/**
 * デッキを共有するダイアログ（ADR-0022）。確認ダイアログと同じく、画面の中に重ねる——ブラウザの
 * 確認ダイアログは使わない（`ConfirmDialog` と同じ理由）。
 *
 * 共有できたら、打ち込むところの代わりにリンクを表示する。リンクは呼ぶ側が組み立てて渡す——渡す人が
 * アドレスバーをコピーすると `?participant=` まで付いてきて、席に座れる合言葉を渡すことになる
 * （ADR-0022）ため、ここでは打ち込んだ値をそのまま表示しない。
 */
export function ShareDialog({ state, restrictions, link, handlers }: ShareDialogProps) {
  return (
    <div class="confirm">
      {state.kind === '共有した' ? (
        <ShareDoneBox link={link} handlers={handlers} />
      ) : (
        <ShareDraftBox
          draft={state.draft}
          sending={state.sending}
          refusal={state.refusal}
          restrictions={restrictions}
          handlers={handlers}
        />
      )}
    </div>
  )
}

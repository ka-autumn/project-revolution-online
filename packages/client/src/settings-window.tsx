import type { RefObject } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'

import { CloseMark } from './lobby-parts.js'

/*
 * 設定の窓（ADR-0087）。対戦の始め方に関わらない設定を 1 つの窓にまとめ、ロビーの上の帯の「設定」のボタンから開く。
 * 項目の値は画面の好みとしてサーバが覚える（ADR-0083）。
 */

/** 設定の 1 つの項目のチェック。 */
export interface SettingChoice {
  /** 保存の返事を待っている間は、頼んだ値。 */
  readonly checked: boolean
  /** 保存の返事を待っているか。待っている間は押せない状態にする。 */
  readonly waiting: boolean
}

/**
 * 設定の窓の状態とメソッド。表示する項目が 1 つも無い時は、これ自体を渡さず、「設定」のボタンも表示しない。
 */
export interface SettingsControl {
  /**
   * 「演出を表示しない」（ADR-0083）。サーバから届いた画面の好みに、この項目が無ければ `undefined` で、チェックを
   * 表示しない。
   */
  readonly skipAnimations: SettingChoice | undefined
  readonly open: boolean
  readonly onOpen: () => void
  readonly onClose: () => void
  /** 「演出を表示しない」を切り替えた。保存を頼むのは呼ぶ側である。 */
  readonly onSkipAnimations: (skip: boolean) => void
}

/** 設定の窓を開くボタン。 */
export function SettingsButton({ className, buttonRef, onOpen }: {
  readonly className: string
  readonly buttonRef: RefObject<HTMLButtonElement | null>
  readonly onOpen: () => void
}) {
  return (
    <button ref={buttonRef} type="button" class={`choice__button ${className}`} aria-haspopup="dialog" onClick={onOpen}>
      ⚙ 設定
    </button>
  )
}

/**
 * 設定の 1 つの項目。切り替えたらすぐ保存を頼み、返事が届くまでは押せない状態（`aria-disabled`）にする。
 * `disabled` にしないのは、手（フォーカス）がチェックから外れないようにするため。押せない間に押された時は、
 * ブラウザがチェックを切り替える前に止める。
 */
function SettingOption({ noteId, label, note, choice, onChange }: {
  readonly noteId: string
  readonly label: string
  readonly note: string
  readonly choice: SettingChoice
  readonly onChange: (checked: boolean) => void
}) {
  return (
    <label class="settings__option">
      <input
        type="checkbox"
        checked={choice.checked}
        aria-disabled={choice.waiting ? 'true' : undefined}
        aria-describedby={noteId}
        onClick={(event) => {
          if (choice.waiting) event.preventDefault()
        }}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
      <span>{label}</span>
      <span class="settings__note" id={noteId}>
        {note}
      </span>
    </label>
  )
}

/** 設定の窓の中身。 */
function SettingsItems({ settings }: { readonly settings: SettingsControl }) {
  return (
    <div class="settings">
      {settings.skipAnimations !== undefined && (
        <SettingOption
          noteId="setting-skip-animations-note"
          label="演出を表示しない"
          note="CPU戦で、フェイズの切り替わりなどの演出を表示せずに進めます"
          choice={settings.skipAnimations}
          onChange={settings.onSkipAnimations}
        />
      )}
      <p class="settings__saved">切り替えると、すぐ保存されます。別の端末でログインしても同じ設定になります</p>
    </div>
  )
}

/**
 * ロビーの設定の窓。画面の中に重ね、×・「閉じる」・窓の外・Esc で閉じる。ブラウザの確認ダイアログは使わない。
 * 開いた時は最初のチェックに手を置き、閉じたら `opener`（「設定」のボタン）へ戻す。
 */
export function LobbySettingsWindow({ settings, opener }: {
  readonly settings: SettingsControl
  readonly opener: RefObject<HTMLButtonElement | null>
}) {
  const layer = useRef<HTMLDivElement>(null)
  // 外側の描き直し（`inert` が外れるのもその中）が済んでから手を置くので、1 拍おく。ロビーごと外れた時は、
  // `opener` も外れていて何もしない。
  useLayoutEffect(() => {
    queueMicrotask(() => layer.current?.querySelector('input')?.focus())
    return () => queueMicrotask(() => opener.current?.focus())
  }, [])

  return (
    <div
      ref={layer}
      class="confirm lobby__settings-layer"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        // 全体の Esc（`index.ts` の `onKeyDown`）へ流さない。窓を閉じたあとに、選びかけの解除などへ続かせない。
        event.stopPropagation()
        settings.onClose()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) settings.onClose()
      }}
    >
      {/* 枠もフォーカスを受け取れるようにして、項目の間の余白を押した後でも Escape が届くようにする。 */}
      <section class="confirm__box lobby__settings-window" role="dialog" aria-modal="true" aria-labelledby="lobby-settings-title" tabIndex={-1}>
        <div class="lobby__settings-window-head">
          <h2 class="confirm__title" id="lobby-settings-title">
            設定
          </h2>
          <CloseMark onClose={settings.onClose} />
        </div>
        <SettingsItems settings={settings} />
        <div class="confirm__buttons lobby__settings-window-foot">
          <button class="choice__button" onClick={settings.onClose}>
            閉じる
          </button>
        </div>
      </section>
    </div>
  )
}

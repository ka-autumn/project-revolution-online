import { INITIAL_FOCUS_ATTRIBUTE } from './dialog-focus.js'

/** 対戦画面の操作のボタン。盤面の上に重ねる層の部品（ADR-0078）が使う。 */
export function ChoiceButton({ label, onClick, primary, initialFocus, disabled, className }: {
  readonly label: string
  readonly onClick: (event: Event) => void
  /** 一番よく押す手。金の地で目立たせる。 */
  readonly primary?: boolean | undefined
  /** 開いた直後のフォーカスの置き先にする（`dialog-focus.ts`）。 */
  readonly initialFocus?: boolean | undefined
  readonly disabled?: boolean | undefined
  readonly className?: string | undefined
}) {
  return (
    <button
      class={`choice__button${primary === true ? ' button--primary' : ''}${className === undefined ? '' : ` ${className}`}`}
      {...(initialFocus === true ? { [INITIAL_FOCUS_ATTRIBUTE]: '' } : {})}
      disabled={disabled}
      onClick={onClick}
    >
      {label}
    </button>
  )
}

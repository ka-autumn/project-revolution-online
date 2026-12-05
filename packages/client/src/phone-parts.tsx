import { useLayoutEffect, useRef } from 'preact/hooks'

import { PHONE_BACKDROP, PHONE_OPENER, PHONE_SHEET, phonePanelId, phoneTabId, tabAfterKey } from './phone.js'
import type { DuelSheet, PhoneControl } from './phone.js'

/*
 * スマートフォンの並べ方でだけ表示する部品（ADR-0034、`phone.ts`・ADR-0078）。開閉ボタン・タブ・下からのシートを、
 * ここだけで組み立てる。
 *
 * `PhoneControl` が渡されたとき（幅 768px 以下）にだけ使う。PC の幅では使わないので、PC の DOM には
 * 入り込まない。押した元・閉じる操作・フォーカスの扱いは、既存のダイアログ（`building-dialogs.tsx` の
 * `ConfirmDialog`）に合わせる。開いたら中へ、閉じたら開いた元へフォーカスを移す（置き直しは `phone-focus.ts`）。
 */

/** `dataset` の名前（camelCase）を、属性の名前にする。 */
const dataAttribute = (name: string): string => `data-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`

/** 畳んだ欄を開閉する、幅いっぱいのボタン。 */
export function PhoneToggle({ label, open, className, onPress }: {
  readonly label: string
  readonly open: boolean
  readonly className: string
  readonly onPress: () => void
}) {
  return (
    <button class={`choice__button phone-only phone-toggle ${className}`} aria-expanded={open} onClick={onPress}>
      <span class="">{label}</span>
      <span class="phone-toggle__mark" aria-hidden="true">
        {open ? '▲' : '▼'}
      </span>
    </button>
  )
}

export interface PhoneTab<T extends string> {
  readonly value: T
  readonly label: string
  /** そのタブが表示する中身の塊の数。中身には `phoneTabpanelAttributes` で同じ順に属性を付ける。 */
  readonly panels: number
  readonly className?: string
}

/**
 * タブの並び。押したタブが選ばれ、左右の矢印・Home・End で移る。矢印で移った時は、移った先のタブへ
 * フォーカスを移す。
 */
export function PhoneTabs<T extends string>({ name, className, tabs, current, onChoose }: {
  readonly name: string
  readonly className: string
  readonly tabs: readonly PhoneTab<T>[]
  readonly current: T
  readonly onChoose: (tab: T) => void
}) {
  const nodes = useRef(new Map<T, HTMLButtonElement>())
  const moveTo = useRef<T | undefined>(undefined)
  // 選んだタブでの描き直しが済んでから移す。移る先が Tab で止まれる（`tabIndex` が 0 になる）のは、その後である。
  useLayoutEffect(() => {
    const to = moveTo.current
    if (to === undefined) return
    moveTo.current = undefined
    nodes.current.get(to)?.focus()
  })

  return (
    <div class={`phone-only ${className}`} role="tablist" aria-label={name}>
      {tabs.map((tab) => (
        <button
          key={tab.value}
          ref={(node: HTMLButtonElement | null) => {
            if (node !== null) nodes.current.set(tab.value, node)
          }}
          class={`choice__button phone-tab${tab.className === undefined ? '' : ` ${tab.className}`}`}
          id={phoneTabId(name, tab.value)}
          role="tab"
          aria-controls={Array.from({ length: tab.panels }, (_, at) => phonePanelId(name, tab.value, at)).join(' ')}
          aria-selected={tab.value === current}
          tabIndex={tab.value === current ? 0 : -1}
          onClick={() => onChoose(tab.value)}
          onKeyDown={(event) => {
            const to = tabAfterKey(
              tabs.map((each) => each.value),
              tab.value,
              event.key,
            )
            if (to === undefined) return

            event.preventDefault()
            moveTo.current = to
            onChoose(to)
          }}
        >
          {tab.label}
        </button>
      ))}
    </div>
  )
}

/**
 * タブが表示する中身に付ける属性。中身の名前はタブの文字になり、タブからは `aria-controls` で指される。
 * 1 つのタブが複数の塊を表示するときは、`at` で塊ごとに別の `id` にする。PC の幅では何も付けない。
 */
export function phoneTabpanelAttributes(phone: PhoneControl | undefined, name: string, value: string, at: number) {
  return phone === undefined
    ? {}
    : { id: phonePanelId(name, value, at), role: 'tabpanel' as const, 'aria-labelledby': phoneTabId(name, value) }
}

/**
 * タブの中身の要素へ渡す `ref`。幅が PC に戻った時、Preact は `id` を空にするだけで属性を残すので、取り除く。
 */
export function usePhoneTabpanelRef<T extends HTMLElement>(phone: PhoneControl | undefined) {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    if (phone === undefined) ref.current?.removeAttribute('id')
  })

  return ref
}

/**
 * 下からせり上がるシートにする属性。ダイアログとして名前を付ける。部品はこれを要素に広げて渡し、まだ
 * 命令的に組み立てている対戦画面は `markPhoneSheet` で同じものを付ける。
 */
export function phoneSheetAttributes(label: string) {
  return {
    role: 'dialog' as const,
    'aria-modal': 'true' as const,
    'aria-label': label,
    tabIndex: -1,
    [dataAttribute(PHONE_SHEET)]: '',
  }
}

/** シートを Esc で閉じる。`canEscape` が偽の間は見送る（シートの中で開いている別のものを先に閉じる）。 */
export function phoneSheetEscape(onClose: () => void, canEscape: () => boolean = () => true) {
  return (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && canEscape()) onClose()
  }
}

/**
 * 命令的に組み立てた要素（対戦画面のログ・行える手）を、下からせり上がるシートにする。対戦画面を部品へ
 * 移すプルリクエストで消す（ADR-0078）。
 */
export function markPhoneSheet(sheet: HTMLElement, label: string, onClose: () => void, canEscape?: () => boolean): HTMLElement {
  for (const [name, value] of Object.entries(phoneSheetAttributes(label))) sheet.setAttribute(name, String(value))
  sheet.addEventListener('keydown', phoneSheetEscape(onClose, canEscape))

  return sheet
}

/** シートの外を暗くした背面。押すと閉じる。 */
export function PhoneBackdrop({ onClose }: { readonly onClose: () => void }) {
  return <div class={`phone-only phone-sheet-backdrop ${PHONE_BACKDROP}`} onClick={onClose} />
}

/** シートの一番下の閉じるボタン。片手の親指が届く位置に置く。 */
export function PhoneClose({ label, onClose }: { readonly label: string; readonly onClose: () => void }) {
  return (
    <button class="choice__button phone-sheet__close" onClick={onClose}>
      {label}
    </button>
  )
}

/** 対戦画面で、ログ・行える手のシートを開くボタン。閉じたとき、フォーカスをここへ戻す。 */
export function PhoneOpen({ label, className, sheet, phone }: {
  readonly label: string
  readonly className: string
  readonly sheet: DuelSheet
  readonly phone: PhoneControl
}) {
  return (
    <button
      class={`choice__button phone-only ${className}`}
      aria-haspopup="dialog"
      {...{ [dataAttribute(PHONE_OPENER)]: sheet }}
      onClick={() => phone.send({ kind: '対戦のシートを開く', sheet, opener: sheet })}
    >
      {label}
    </button>
  )
}

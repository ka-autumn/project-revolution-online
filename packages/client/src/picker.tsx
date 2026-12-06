import type { ComponentChildren, RefObject } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'

import { ignoreKeyRepeat, onLayerEscape } from './dialog-focus.js'

/*
 * 盤面の上に重ねるカードの一覧の枠（ADR-0027）と、返事を待つ間の止め方（ADR-0031）の部品（ADR-0078）。
 * 一覧と確認の問い（`duel-pickers.tsx`・`duel-dialogs.tsx`）が使う。
 */

/** 一覧の問いの文と見出しの `id` に使う通し番号。一覧が重なっても、同じ `id` を持たないようにする。 */
let pickerSequence = 0

export const nextPickerId = (prefix: string): string => `${prefix}-${++pickerSequence}`

/**
 * 層（一覧の枠・確認の問いの箱）のフォーカスと Escape の扱い。Esc はフォーカスがどこにあっても一番上の層が受け
 * （`index.ts` の窓全体の Esc が回す）、キーリピートの Enter・Space は層の中のものに届かせない。
 * layout effect は `render` が返るまでに走るので、橋渡しで取り出した要素にも付いている。
 */
export function useLayerKeys<T extends HTMLElement>(onEscape: (() => void) | undefined): RefObject<T | null> {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    if (onEscape !== undefined) onLayerEscape(ref.current!, onEscape)
  })
  useLayoutEffect(() => ignoreKeyRepeat(ref.current!), [])

  return ref
}

/** 返事を待つ間の止め方。 */
export interface SenderLock {
  /** 押せなくなっている（送った後）。 */
  readonly sent: boolean
  /** 送ったかどうか。描き直しを待たず、押した時点で変化する。 */
  readonly isSent: () => boolean
  /** すぐに押せなくする（人が押したのではなく、続きを自動で送っている時にも使う）。 */
  readonly lock: () => void
  /** 1 回だけ呼ぶ。呼ぶ前に押せなくする。 */
  readonly once: <Args extends unknown[]>(run: (...args: Args) => void) => (...args: Args) => void
}

/**
 * 送ったあと、返事が届いて描き直されるまで、押す先をすべて押せなくする（ADR-0031）。残ったままの層で
 * 押されると、2 通目が送られる。返事より先に描き直されたときは、呼ぶ側が送ったかどうかを `initiallySent`
 * で渡し、最初から押せない形で描く（#253）。止まっている間は、部品の状態で持つ。
 *
 * 二度押しは、描き直しを待たず `once` の中で止める。見た目（`disabled`・`aria-disabled`・「通信中…」）は、
 * 状態の変更による描き直しで付く。
 *
 * `box` は、押せなくしたボタンからフォーカスが外れる前に、フォーカスを移す先（層の箱）である。
 */
export function useSenderLock(box: RefObject<HTMLElement | null>, initiallySent: boolean): SenderLock {
  const [sent, setSent] = useState(initiallySent)
  const sentNow = useRef(initiallySent)
  const lock = (): void => {
    sentNow.current = true
    // 押せなくしたボタンからフォーカスが外れる。先に箱へ移して、「通信中…」を読み上げさせる。
    if (box.current?.contains(document.activeElement) === true) box.current.focus({ preventScroll: true })
    setSent(true)
  }

  return {
    sent,
    isSent: () => sentNow.current,
    lock,
    once:
      <Args extends unknown[]>(run: (...args: Args) => void) =>
      (...args: Args): void => {
        if (sentNow.current) return
        lock()
        run(...args)
      },
  }
}

/** 通信中の表示。読み上げに伝わるよう、送る前から中身が空のまま置いておく。 */
export function Sending({ sent, className }: { readonly sent: boolean; readonly className: string }) {
  return (
    <p class={className} role="status">
      {sent && '通信中…'}
    </p>
  )
}

/**
 * カードの一覧を包む枠（ADR-0027）。捨札・リムーブを見る一覧と、効果で選ばせる一覧の両方が使う。
 * ブラウザ標準のダイアログは使わず、画面の中に重ねる。右の列（カードの詳細）は覆わない
 * （一覧のカードに乗せて詳細を読みながら選べる、`render.ts` の `wireCardDetailHover` が拾う）。
 */
export function Picker({ kind, title, lead, sending, boxRef, className, detail, list, listAttributes, children, foot }: {
  readonly kind: '見る' | '選ぶ'
  readonly title: string
  readonly lead?: string | undefined
  /** 返事を待つ間の表示を持つ一覧は、送ったかどうかを渡す。持たない一覧は渡さない。 */
  readonly sending?: boolean | undefined
  /** `useLayerKeys` の戻り値。 */
  readonly boxRef: RefObject<HTMLDivElement | null>
  readonly className?: string | undefined
  /** 見出しの下に表示する、カードの詳細（スマートフォン、ADR-0034）。 */
  readonly detail?: ComponentChildren
  /** カードの並びの箱の代わりに置くもの。 */
  readonly list?: ComponentChildren
  /** カードの並びの箱に付ける属性。 */
  readonly listAttributes?: Readonly<Record<string, string>>
  readonly children?: ComponentChildren
  readonly foot: ComponentChildren
}) {
  const [leadId] = useState(() => (lead === undefined ? undefined : nextPickerId('picker-lead')))

  return (
    <div
      ref={boxRef}
      class={`picker picker--${kind}${className === undefined ? '' : ` ${className}`}`}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      tabIndex={-1}
      // 続けて届いた選択で問いの文が変化しても、読み上げで伝わるように、箱の説明に結ぶ。
      aria-describedby={leadId}
      aria-busy={sending === true ? 'true' : undefined}
    >
      <div class="picker__box">
        <div class="picker__head">
          <h2 class="picker__title">{title}</h2>
          {lead !== undefined && (
            <p class="picker__lead" id={leadId}>
              {lead}
            </p>
          )}
          {sending !== undefined && <Sending sent={sending} className="picker__sending" />}
        </div>
        {detail}
        {list ?? (
          <div class="picker__cards" {...listAttributes}>
            {children}
          </div>
        )}
        <div class="picker__foot">{foot}</div>
      </div>
    </div>
  )
}

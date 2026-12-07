import type { RefObject } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'

/*
 * 状態の文字列と、打ち込む欄（`input`・`textarea`）を結ぶ（ADR-0078）。
 *
 * 欄に `value` を渡すと、描き直すたびに、欄の中身が状態の値に書き戻される。日本語入力の変換中に
 * 書き戻すと、組み立て中の文字が消えるので、欄には `value` を渡さず、書き戻しはここの effect が行う。
 * 変換中は書き戻さない。変換が確定したら、状態へ反映してから書き戻す。
 */

type TextElement = HTMLInputElement | HTMLTextAreaElement

export interface TextBindingOptions {
  /** 状態の値。描き直すたびに、欄の中身がこれと異なれば書き戻す（変換中を除く）。 */
  readonly value: string
  /** 欄の値を状態へ反映する。 */
  readonly onValue: (value: string) => void
  /**
   * 真なら、変換中は `onValue` を呼ばず、確定した時に 1 回呼ぶ（文字ごとに絞り込み直さない欄）。
   * 偽なら、変換中も入力のたびに呼ぶ。
   */
  readonly holdWhileComposing?: boolean
  /** 変換中かどうかによらず、入力のたびに呼ぶ（状態を介さずに欄から直接取得する表示を更新する時に使う）。 */
  readonly onEveryInput?: () => void
}

export interface TextBinding<E extends TextElement> {
  readonly ref: RefObject<E | null>
  readonly onInput: (event: Event) => void
  readonly onCompositionStart: () => void
  readonly onCompositionEnd: (event: Event) => void
}

/** 欄に展開して使う。`ref` は、呼ぶ側が欄の中身を直接取得する時にも使える。 */
export function useTextBinding<E extends TextElement>({
  value,
  onValue,
  holdWhileComposing = false,
  onEveryInput,
}: TextBindingOptions): TextBinding<E> {
  const ref = useRef<E>(null)
  const composing = useRef(false)
  // 欄を離れた時に呼ぶので、描くたびに最新の `onValue` を持っておく。
  const latestOnValue = useRef(onValue)
  latestOnValue.current = onValue

  useLayoutEffect(() => {
    const element = ref.current!
    if (!composing.current && element.value !== value) element.value = value
  })

  // 変換が確定しないまま（`compositionend` が届かないまま）欄を離れた時は、変換中と見なすのをやめ、その時点で
  // 欄に見えている値を確定したものとして状態へ反映する。変換中のままにすると、その後に外から渡された値が書き戻されない。
  // 遅れて `compositionend` が届いても、同じ値を渡し直すだけで食い違わない。
  useLayoutEffect(() => {
    const element = ref.current!
    const onBlur = (): void => {
      if (!composing.current) return

      composing.current = false
      latestOnValue.current(element.value)
    }
    element.addEventListener('blur', onBlur)

    return () => element.removeEventListener('blur', onBlur)
  }, [])

  return {
    ref,
    onInput: (event) => {
      // `compositionend` が届かないまま入力が続いた時に、変換中のまま取り残されないようにする。
      composing.current = event instanceof InputEvent && event.isComposing
      onEveryInput?.()
      if (composing.current && holdWhileComposing) return

      onValue((event.currentTarget as E).value)
    },
    onCompositionStart: () => {
      composing.current = true
    },
    onCompositionEnd: (event) => {
      composing.current = false
      onEveryInput?.()
      // 確定で文字が変化しても、状態が古いまま書き戻して確定した文字を消さないよう、どちらの欄でも反映する。
      onValue((event.currentTarget as E).value)
    },
  }
}

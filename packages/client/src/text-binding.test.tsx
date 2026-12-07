// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useTextBinding } from './text-binding.js'
import { commitComposition, composeText } from './test-support.js'

afterEach(cleanup)

/** 状態の値を `value`、状態への反映を `onValue` として結んだ入力欄。 */
function Field({ value, onValue, hold = false, onEveryInput }: {
  readonly value: string
  readonly onValue: (value: string) => void
  readonly hold?: boolean
  readonly onEveryInput?: () => void
}) {
  const binding = useTextBinding<HTMLInputElement>({ value, onValue, holdWhileComposing: hold, onEveryInput })

  return <input ref={binding.ref} onInput={binding.onInput} onCompositionStart={binding.onCompositionStart} onCompositionEnd={binding.onCompositionEnd} />
}

const inputOf = (container: Element): HTMLInputElement => container.querySelector('input')!

describe('文字列と入力欄の結びつき（ADR-0078）', () => {
  it('最初の描画で、状態の値を入力欄に置く', () => {
    const { container } = render(<Field value="はじめの値" onValue={vi.fn()} />)

    expect(inputOf(container).value).toBe('はじめの値')
  })

  it('状態の値が変化したら、描き直しで入力欄に書き戻す。入力欄の要素は同じものが残る', () => {
    const { container, rerender } = render(<Field value="前" onValue={vi.fn()} />)
    const input = inputOf(container)

    rerender(<Field value="後" onValue={vi.fn()} />)

    expect(inputOf(container)).toBe(input)
    expect(input.value).toBe('後')
  })

  it('入力のたびに入力欄の値を渡す', () => {
    const onValue = vi.fn()
    const { container } = render(<Field value="" onValue={onValue} />)
    const input = inputOf(container)

    input.value = 'あ'
    input.dispatchEvent(new InputEvent('input', { bubbles: true }))

    expect(onValue).toHaveBeenCalledWith('あ')
  })

  describe('変換中に反映する欄', () => {
    it('変換中は状態が古いまま描き直されても、入力欄の文字・フォーカス・選択範囲を書き換えない', () => {
      const onValue = vi.fn()
      const { container, rerender } = render(<Field value="" onValue={onValue} />)
      const input = inputOf(container)

      composeText(input, 'かな')
      input.setSelectionRange(1, 2)
      rerender(<Field value="" onValue={onValue} />)

      expect(inputOf(container)).toBe(input)
      expect(input.value).toBe('かな')
      expect(document.activeElement).toBe(input)
      expect([input.selectionStart, input.selectionEnd]).toEqual([1, 2])
      expect(onValue).toHaveBeenCalledWith('かな')
    })

    it('確定したら、確定した値を状態へ反映できて、その後の描き直しで書き戻された値が一致する', () => {
      let state = ''
      const onValue = (value: string): void => {
        state = value
      }
      const { container, rerender } = render(<Field value={state} onValue={onValue} />)
      const input = inputOf(container)

      composeText(input, 'かな')
      commitComposition(input, '仮名')
      rerender(<Field value={state} onValue={onValue} />)

      expect(state).toBe('仮名')
      expect(input.value).toBe('仮名')
    })
  })

  describe('変換が確定してから反映する欄（絞り込みなど）', () => {
    it('変換中は状態へ反映せず、状態が古いまま描き直されても入力欄の文字を書き換えない', () => {
      const onValue = vi.fn()
      const { container, rerender } = render(<Field value="" onValue={onValue} hold />)
      const input = inputOf(container)

      composeText(input, 'あお')
      rerender(<Field value="" onValue={onValue} hold />)

      expect(input.value).toBe('あお')
      expect(onValue).not.toHaveBeenCalled()
    })

    it('確定した時に、確定した値を 1 回だけ状態へ反映し、描き直しでそのまま残る', () => {
      let state = ''
      const onValue = vi.fn((value: string) => {
        state = value
      })
      const { container, rerender } = render(<Field value={state} onValue={onValue} hold />)
      const input = inputOf(container)

      composeText(input, 'あお')
      commitComposition(input, '青')
      rerender(<Field value={state} onValue={onValue} hold />)

      expect(onValue).toHaveBeenCalledTimes(1)
      expect(onValue).toHaveBeenCalledWith('青')
      expect(input.value).toBe('青')
    })

    it('確定の直前に状態が古いまま描き直されても、確定した値が状態と入力欄の両方に残る', () => {
      let state = ''
      const onValue = (value: string): void => {
        state = value
      }
      const { container, rerender } = render(<Field value={state} onValue={onValue} hold />)
      const input = inputOf(container)

      composeText(input, 'あお')
      rerender(<Field value={state} onValue={onValue} hold />)
      commitComposition(input, '青')
      rerender(<Field value={state} onValue={onValue} hold />)

      expect(state).toBe('青')
      expect(input.value).toBe('青')
    })

    it('確定の後に、変換中でない入力が続いても、同じ値を渡して残る（`compositionend` の後に `input` が続くブラウザ）', () => {
      let state = ''
      const { container, rerender } = render(<Field value={state} onValue={(value) => (state = value)} hold />)
      const input = inputOf(container)

      composeText(input, 'あお')
      commitComposition(input, '青')
      input.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: false }))
      rerender(<Field value={state} onValue={(value) => (state = value)} hold />)

      expect(state).toBe('青')
      expect(input.value).toBe('青')
    })

    it('`compositionend` が届かないまま変換中でない入力が来たら、変換中のままにせず、状態の値を書き戻す', () => {
      let state = ''
      const { container, rerender } = render(<Field value={state} onValue={(value) => (state = value)} hold />)
      const input = inputOf(container)

      composeText(input, 'あお')
      input.value = 'ab'
      input.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: false }))
      rerender(<Field value="外から置いた値" onValue={(value) => (state = value)} hold />)

      expect(state).toBe('ab')
      expect(input.value).toBe('外から置いた値')
    })
  })

  describe.each([false, true])('変換が確定しないまま欄を離れた時（変換が確定してから反映する欄=%s）', (hold) => {
    it('その時点の欄の値で onValue を呼び、その後に外から渡した値が欄へ書き戻される', () => {
      const onValue = vi.fn()
      const { container, rerender } = render(<Field value="" onValue={onValue} hold={hold} />)
      const input = inputOf(container)

      composeText(input, 'あお')
      onValue.mockClear()
      input.blur()

      expect(onValue).toHaveBeenCalledTimes(1)
      expect(onValue).toHaveBeenCalledWith('あお')

      rerender(<Field value="外から渡した値" onValue={onValue} hold={hold} />)

      expect(input.value).toBe('外から渡した値')
    })

    it('離れた後に遅れて `compositionend` が届いても、同じ値を渡し直すだけで食い違わない', () => {
      let state = ''
      const onValue = vi.fn((value: string) => {
        state = value
      })
      const { container, rerender } = render(<Field value={state} onValue={onValue} hold={hold} />)
      const input = inputOf(container)

      composeText(input, 'あお')
      input.blur()
      commitComposition(input, 'あお')
      rerender(<Field value={state} onValue={onValue} hold={hold} />)

      expect(onValue.mock.calls.at(-1)).toEqual(['あお'])
      expect(state).toBe('あお')
      expect(input.value).toBe('あお')
    })

    it('変換中でなければ、離れても onValue を呼ばない', () => {
      const onValue = vi.fn()
      const { container } = render(<Field value="" onValue={onValue} hold={hold} />)
      const input = inputOf(container)

      input.focus()
      input.blur()

      expect(onValue).not.toHaveBeenCalled()
    })
  })

  it('変換中かどうかによらず、入力のたびに onEveryInput を呼ぶ', () => {
    const onEveryInput = vi.fn()
    const { container } = render(<Field value="" onValue={vi.fn()} hold onEveryInput={onEveryInput} />)

    composeText(inputOf(container), 'あ')

    expect(onEveryInput).toHaveBeenCalledTimes(1)
  })
})

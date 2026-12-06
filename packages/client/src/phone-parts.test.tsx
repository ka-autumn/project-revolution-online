// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { phoneSheetAttributes, phoneSheetEscape } from './phone-parts.js'

afterEach(cleanup)

/* 対戦画面の「行える手」と「ログ」のシートは、部品の要素へ同じ属性を広げて渡す。 */
describe('シート（ADR-0034）', () => {
  const sheetOf = (canEscape?: () => boolean) => {
    const onClose = vi.fn()
    const { container } = render(<section {...phoneSheetAttributes('ログ')} onKeyDown={phoneSheetEscape(onClose, canEscape)} />)
    const sheet = container.firstElementChild as HTMLElement

    return { sheet, onClose, escape: () => fireEvent.keyDown(sheet, { key: 'Escape' }) }
  }

  it('名前の付いたダイアログになり、フォーカスを受け取れる', () => {
    const { sheet } = sheetOf()

    expect(sheet.getAttributeNames().map((name) => [name, sheet.getAttribute(name)])).toEqual([
      ['role', 'dialog'],
      ['aria-modal', 'true'],
      ['aria-label', 'ログ'],
      ['tabindex', '-1'],
      ['data-phone-sheet', ''],
    ])
  })

  it('Escape で閉じる', () => {
    const { onClose, escape } = sheetOf()

    escape()

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('閉じるのを見送る間は、Escape で閉じない', () => {
    const { onClose, escape } = sheetOf(() => false)

    escape()

    expect(onClose).not.toHaveBeenCalled()
  })
})

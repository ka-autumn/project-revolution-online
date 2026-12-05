// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

import { markPhoneSheet } from './phone-parts.js'

afterEach(() => document.body.replaceChildren())

/* 対戦画面の「行える手」と「ログ」のシートは、命令的に組み立てた要素にこの関数で同じ性質を付ける。 */
describe('対戦画面のシート（ADR-0034）', () => {
  const sheetOf = (canEscape?: () => boolean) => {
    const onClose = vi.fn()
    const sheet = markPhoneSheet(document.createElement('div'), 'ログ', onClose, canEscape)
    document.body.append(sheet)

    return { sheet, onClose, escape: () => sheet.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) }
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

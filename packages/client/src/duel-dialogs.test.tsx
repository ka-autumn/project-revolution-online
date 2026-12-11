// @vitest-environment happy-dom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AreaSheet, AskDialog, TargetSheet } from './duel-dialogs.js'
import type { AskView } from './input-model.js'
import { faceUpCards } from './layer-test-support.js'

const buttonOf = (root: ParentNode, label: string): HTMLButtonElement =>
  [...root.querySelectorAll('button')].find((each) => each.textContent === label)!

const view: AskView = { heading: 'テスト・一', lead: 'プレイしますか', options: [{ label: 'プレイする', send: { kind: '優先権を放棄する' } }] }
const [card] = faceUpCards('テスト・一')

describe('手を聞くダイアログ', () => {
  afterEach(cleanup)

  it('手を押すと 1 回だけ渡し、送った後は押せなくして「通信中…」を表示し、キャンセルも Escape も効かせない', async () => {
    const onChoose = vi.fn()
    const onCancel = vi.fn()
    const { container } = render(<AskDialog view={view} handlers={{ onChoose, onCancel }} makerCatalog={{}} />)

    fireEvent.click(buttonOf(container, 'プレイする'))
    fireEvent.click(buttonOf(container, 'プレイする'))
    fireEvent.click(container.querySelector('.dialog')!)

    expect(onChoose).toHaveBeenCalledTimes(1)
    expect(onCancel).not.toHaveBeenCalled()
    await waitFor(() => expect(container.querySelector('.dialog__sending')?.textContent).toBe('通信中…'))
    expect([...container.querySelectorAll('button')].every((each) => each.disabled)).toBe(true)
  })

  it('手が 2 つ以上なら、手を縦に並べ、その下に「キャンセル」を置く', () => {
    const twoOptions: AskView = { ...view, options: [...view.options, { label: '移動する', aim: 'ユニットを移動する' }] }
    const { container } = render(<AskDialog view={twoOptions} handlers={{ onChoose: () => undefined, onCancel: () => undefined }} makerCatalog={{}} />)

    expect([...container.querySelectorAll('.dialog__actions button')].map((each) => each.textContent)).toEqual(['プレイする', '移動する'])
    expect(container.querySelector('.dialog__cancel button')?.textContent).toBe('キャンセル')
    expect(container.querySelector('.dialog__row')).toBeNull()
  })

  it('「キャンセル」と、暗くしたところを押すと、やめる', () => {
    const onCancel = vi.fn()
    const { container } = render(<AskDialog view={view} handlers={{ onChoose: () => undefined, onCancel }} makerCatalog={{}} />)

    fireEvent.click(buttonOf(container, 'キャンセル'))
    fireEvent.click(container.querySelector('.dialog')!)

    expect(onCancel).toHaveBeenCalledTimes(2)
  })

  it('詳細のカードを渡すと、一番上の段に詳細を表示する', () => {
    const { container } = render(<AskDialog view={view} handlers={{ onChoose: () => undefined, onCancel: () => undefined }} detailCard={card} makerCatalog={{}} />)

    expect(container.querySelector('.dialog__box > .dialog__detail .detail__name')?.textContent).toContain('テスト・一')
  })
})

describe('「このエリアを選ぶ」のシート', () => {
  afterEach(cleanup)

  it('「このエリアを選ぶ」を 1 回だけ渡し、送った後は「通信中…」を表示して、押せなくして閉じられない', async () => {
    const onChoose = vi.fn()
    const onClose = vi.fn()
    const { container } = render(<AreaSheet heading="中央のエリア" cards={[card!]} sent={false} handlers={{ onChoose, onClose }} makerCatalog={{}} />)

    fireEvent.click(buttonOf(container, 'このエリアを選ぶ'))
    fireEvent.click(buttonOf(container, 'このエリアを選ぶ'))
    fireEvent.click(container.querySelector('.dialog')!)

    expect(onChoose).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
    await waitFor(() => expect(container.querySelector('.dialog__sending')?.textContent).toBe('通信中…'))
    expect([...container.querySelectorAll('button')].every((each) => each.disabled)).toBe(true)
  })

  it('空きスクエアでは詳細の枠を置かず、「閉じる」で閉じる', () => {
    const onClose = vi.fn()
    const { container } = render(<AreaSheet heading="中央のエリア" cards={[]} sent={false} handlers={{ onChoose: () => undefined, onClose }} makerCatalog={{}} />)

    fireEvent.click(buttonOf(container, '閉じる'))

    expect(container.querySelector('.dialog__details')).toBeNull()
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('「選択する」のシート（ADR-0084）', () => {
  afterEach(cleanup)

  const faceUp = card!.kind === '表' ? card! : undefined

  it('上から、詳細・見出し（カードの名前）・聞く文・ボタンの順に並べ、開いた直後の手を「閉じる」に置く', () => {
    const { container } = render(<TargetSheet card={faceUp!} sent={false} handlers={{ onChoose: () => undefined, onClose: () => undefined }} makerCatalog={{}} />)

    const box = container.querySelector('.dialog__box')!
    expect([...box.children].map((each) => each.className)).toEqual([
      expect.stringContaining('dialog__detail'),
      'dialog__title',
      'dialog__lead',
      expect.stringContaining('dialog__sending'),
      'dialog__actions',
      'dialog__cancel',
    ])
    expect(box.querySelector('.dialog__title')?.textContent).toBe('テスト・一')
    expect(box.querySelector('.dialog__lead')?.textContent).toBe('このカードを選びますか')
    expect(buttonOf(container, '閉じる').hasAttribute('data-initial-focus')).toBe(true)
  })

  it('「選択する」を 1 回だけ渡し、送った後は「通信中…」を表示して、押せなくして閉じられない', async () => {
    const onChoose = vi.fn()
    const onClose = vi.fn()
    const { container } = render(<TargetSheet card={faceUp!} sent={false} handlers={{ onChoose, onClose }} makerCatalog={{}} />)

    fireEvent.click(buttonOf(container, '選択する'))
    fireEvent.click(buttonOf(container, '選択する'))
    fireEvent.click(container.querySelector('.dialog')!)
    fireEvent.keyDown(container.querySelector('.dialog')!, { key: 'Escape' })

    expect(onChoose).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
    await waitFor(() => expect(container.querySelector('.dialog__sending')?.textContent).toBe('通信中…'))
    expect([...container.querySelectorAll('button')].every((each) => each.disabled)).toBe(true)
  })

  it('送ったことを呼ぶ側が渡すと、描き直した後も最初から押せない', () => {
    const { container } = render(<TargetSheet card={faceUp!} sent={true} handlers={{ onChoose: () => undefined, onClose: () => undefined }} makerCatalog={{}} />)

    expect(container.querySelector('.dialog__sending')?.textContent).toBe('通信中…')
    expect([...container.querySelectorAll('button')].every((each) => each.disabled)).toBe(true)
  })

  it('「閉じる」と、暗くしたところを押すと、何も送らずに閉じる', () => {
    const onChoose = vi.fn()
    const onClose = vi.fn()
    const { container } = render(<TargetSheet card={faceUp!} sent={false} handlers={{ onChoose, onClose }} makerCatalog={{}} />)

    fireEvent.click(buttonOf(container, '閉じる'))
    fireEvent.click(container.querySelector('.dialog')!)

    expect(onClose).toHaveBeenCalledTimes(2)
    expect(onChoose).not.toHaveBeenCalled()
  })
})

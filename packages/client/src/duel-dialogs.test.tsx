// @vitest-environment happy-dom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AreaSheet, AskDialog } from './duel-dialogs.js'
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

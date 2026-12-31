// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ActionsPanel, ChoicePanel, ModeSwitch, WaitingForOverlayPanel } from './duel-controls.js'
import type { ActionView, ChoiceView } from './input-model.js'

afterEach(cleanup)

const pass: ActionView = { action: { kind: '優先権を放棄する' }, label: '優先権を放棄する', primary: true }

describe('行える手のパネル（ADR-0027・ADR-0078）', () => {
  it('手のボタンを押すと、その手を渡し、そのあとに押したあとの動きを呼ぶ', () => {
    const calls: string[] = []
    const { getByRole } = render(
      <ActionsPanel views={[pass]} onAction={() => calls.push('action')} locked={false} afterPress={() => calls.push('after')} />,
    )

    fireEvent.click(getByRole('button', { name: '優先権を放棄する' }))

    expect(calls).toEqual(['action', 'after'])
  })

  it('返事を待っている間は、ボタンを薄くして「通信中…」を表示し、押したあとの動きは呼ばない', () => {
    const afterPress = vi.fn()
    const onAction = vi.fn()
    const { container, getByRole } = render(
      <ActionsPanel views={[pass]} onAction={onAction} locked reason="相手が行動した" afterPress={afterPress} />,
    )

    const button = getByRole('button', { name: '優先権を放棄する' })
    fireEvent.click(button)

    expect(container.querySelector('.actions')?.getAttribute('aria-busy')).toBe('true')
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(button.hasAttribute('disabled')).toBe(false)
    expect(container.querySelector('.controls__sending')?.textContent).toBe('通信中…')
    // 見出しのすぐ下に、通信中、理由の順に並ぶ。
    expect([...container.querySelectorAll('.controls__sending, .controls__reason')].map((node) => node.className)).toEqual(['controls__sending', 'controls__reason'])
    expect(afterPress).not.toHaveBeenCalled()
  })

  it('返事を待ち始めても待ち終わっても、手のボタンの要素は同じままである', () => {
    const { container, rerender } = render(<ActionsPanel views={[pass]} onAction={() => undefined} locked={false} />)
    const button = container.querySelector('button')

    rerender(<ActionsPanel views={[pass]} onAction={() => undefined} locked />)

    expect(container.querySelector('button')).toBe(button)
  })

  it('行える手が無ければ案内を表示し、返事を待っている間は案内を表示しない', () => {
    const { container, rerender } = render(<ActionsPanel views={[]} onAction={() => undefined} locked={false} />)
    expect(container.querySelector('.actions__none')?.textContent).toBe('いまは行えることがありません')

    rerender(<ActionsPanel views={[]} onAction={() => undefined} locked />)

    expect(container.querySelector('.actions__none')).toBeNull()
  })
})

describe('選ぶところ', () => {
  const view: ChoiceView = {
    asking: '対象を選んでください',
    mayDecline: true,
    mayRewind: true,
    mayCancel: false,
    candidates: [{ index: 0, label: '一つ目' }, { index: 1, label: '二つ目' }],
    guide: undefined,
    declineWording: undefined,
  } as ChoiceView

  it('候補は番号で答え、選ばない・ひとつ戻るも並ぶ', () => {
    const answers: unknown[] = []
    const onRewind = vi.fn()
    const { getByRole, queryByRole } = render(
      <ChoicePanel view={view} handlers={{ onAnswer: (answer) => answers.push(answer), onRewind, onCancel: () => undefined }} locked={false} />,
    )

    fireEvent.click(getByRole('button', { name: '二つ目' }))
    fireEvent.click(getByRole('button', { name: '選ばない' }))
    fireEvent.click(getByRole('button', { name: 'ひとつ戻る' }))

    expect(answers).toEqual([1, '選ばない'])
    expect(onRewind).toHaveBeenCalledTimes(1)
    expect(queryByRole('button', { name: 'この行動をやめる' })).toBeNull()
  })

  // ADR-0089
  it('選ばない時に失うものがあれば、聞く文の下に 1 文を置き、「選ばない」に結果を書いて、帯に表示するクラスを付ける', () => {
    const answers: unknown[] = []
    const losing: ChoiceView = {
      ...view,
      declineWording: {
        asking: '捨てる手札を 1 枚選んでください',
        note: '捨てると、テスト・本人はスクエアに残ります',
        declineLabel: '捨てない（捨札に置かれる）',
        sheetAsking: 'このカードを捨てますか',
        sheetChooseLabel: '捨てる（スクエアに残る）',
      },
    }
    const { container, getByRole, queryByRole } = render(
      <ChoicePanel view={losing} handlers={{ onAnswer: (answer) => answers.push(answer), onRewind: () => undefined, onCancel: () => undefined }} locked={false} />,
    )

    expect(container.querySelector('.choice__note')?.textContent).toBe('捨てると、テスト・本人はスクエアに残ります')
    expect(queryByRole('button', { name: '選ばない' })).toBeNull()
    const decline = getByRole('button', { name: '捨てない（捨札に置かれる）' })
    expect(decline.classList.contains('choice__button--失うものがある')).toBe(true)

    fireEvent.click(decline)

    expect(answers).toEqual(['選ばない'])
  })

  it('失うものが無ければ、下の 1 文も、帯に表示するクラスも付けない', () => {
    const { container, getByRole } = render(
      <ChoicePanel view={view} handlers={{ onAnswer: () => undefined, onRewind: () => undefined, onCancel: () => undefined }} locked={false} />,
    )

    expect(container.querySelector('.choice__note')).toBeNull()
    expect(getByRole('button', { name: '選ばない' }).classList.contains('choice__button--失うものがある')).toBe(false)
  })
})

describe('操作のしかたの切り替え', () => {
  it('選んでいる方を aria-pressed で示し、押した方を渡す', () => {
    const onMode = vi.fn()
    const { getByRole } = render(<ModeSwitch mode="クリック" onMode={onMode} />)

    expect(getByRole('button', { name: 'クリック' }).getAttribute('aria-pressed')).toBe('true')
    expect(getByRole('button', { name: 'ボタン' }).getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(getByRole('button', { name: 'ボタン' }))

    expect(onMode).toHaveBeenCalledWith('ボタン')
  })
})

describe('演出を待つ間のパネル', () => {
  it('行える手のかわりに、待つよう案内する', () => {
    const { container } = render(<WaitingForOverlayPanel mode={undefined} />)

    expect(container.querySelector('.actions__none')?.textContent).toBe('演出が終わるまで待ってください')
    expect(container.querySelector('.actions__list')).toBeNull()
  })
})

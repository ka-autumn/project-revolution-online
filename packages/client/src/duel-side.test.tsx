// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/preact'
import { afterEach, describe, expect, it } from 'vitest'

import { DetailPanel, LogPanel, Phases, newDetailStore, phoneTurnLine } from './duel-side.js'
import { faceUpCards } from './layer-test-support.js'
import type { LogLine, PhaseView } from './view-model.js'

afterEach(cleanup)

const line = (text: string, whose: LogLine['whose'] = '自分'): LogLine => ({ kind: 'できごと', whose, text, depth: 0 })

describe('操作ログ', () => {
  it('新しい行が先頭に増えても、古い行の要素は同じままで、番号は起きた順のままである', () => {
    const { container, rerender } = render(<LogPanel lines={[line('二番目'), line('最初')]} />)
    const first = container.querySelector('.log__item:last-child')
    expect(container.querySelector('.log__list')?.hasAttribute('reversed')).toBe(true)

    rerender(<LogPanel lines={[line('三番目'), line('二番目'), line('最初')]} />)

    expect(container.querySelector('.log__item:last-child')).toBe(first)
    expect(container.querySelector('.log__title')?.textContent).toBe('操作ログ（3）')
    expect([...container.querySelectorAll('.log__text')].map((node) => node.textContent)).toEqual(['三番目', '二番目', '最初'])
  })

  it('スマートフォンのシートとして開いている時は、名前の付いたダイアログになり、閉じるボタンを持つ', () => {
    let closed = 0
    const { container, getByRole } = render(<LogPanel lines={[line('最初')]} sheet={{ onClose: () => closed++ }} />)

    expect(container.querySelector('.log')?.getAttribute('aria-label')).toBe('ログ')
    expect(container.querySelector('.log')?.getAttribute('role')).toBe('dialog')
    fireEvent.click(getByRole('button', { name: '閉じる' }))

    expect(closed).toBe(1)
  })
})

describe('フェイズの一覧', () => {
  it('今のフェイズだけに aria-current と「いま」を付ける', () => {
    const phases: PhaseView[] = [
      { phase: 'リリースフェイズ', status: '済み' },
      { phase: 'メインフェイズ', status: '今' },
      { phase: 'スマッシュフェイズ', status: 'これから' },
    ]
    const { container } = render(<Phases phases={phases} />)

    expect([...container.querySelectorAll('li')].map((node) => node.getAttribute('aria-current'))).toEqual([null, 'step', null])
    expect(container.querySelectorAll('.phases__now')).toHaveLength(1)
  })

  it('スマートフォンの行は、ターンと「フェイズ」を除いたフェイズ名を並べる', () => {
    expect(phoneTurnLine({ turnNumber: '第3ターン', phases: [{ phase: 'メインフェイズ', status: '今' }] })).toBe('第3ターン・メイン')
    expect(phoneTurnLine({ turnNumber: '第3ターン', phases: [] })).toBe('第3ターン')
  })
})

describe('カードの詳細', () => {
  const cards = faceUpCards('テスト・一', 'テスト・二')
  const byId = new Map(cards.map((card) => [card.id, card]))

  it('乗せたカードが無ければ、既定のカードを表示し、既定も無ければ案内を表示する', () => {
    const store = newDetailStore()
    const { container, rerender } = render(<DetailPanel store={store} defaultId={cards[0]!.id} cardsById={byId} makerCatalog={{}} />)
    expect(container.querySelector('.detail')?.textContent).toContain('テスト・一')

    rerender(<DetailPanel store={store} defaultId={undefined} cardsById={byId} makerCatalog={{}} />)

    expect(container.querySelector('.detail__none')?.textContent).toContain('マウスを乗せるか')
  })

  it('乗せたカードを `notify` で伝えると、そのカードへ替わり、カードが替わると中身を作成し直す', async () => {
    const store = newDetailStore()
    const { container } = render(<DetailPanel store={store} defaultId={cards[0]!.id} cardsById={byId} makerCatalog={{}} />)
    const guide = container.querySelector('.detail__read-guide')

    store.hover = cards[1]!.id
    store.notify?.()
    await Promise.resolve()

    expect(container.querySelector('.detail')?.textContent).toContain('テスト・二')
    expect(container.querySelector('.detail__read-guide')).not.toBe(guide)
  })

  it('詳細で Escape を押すと、乗せた・フォーカスした元の要素へ手を戻す', () => {
    const store = newDetailStore()
    const source = document.createElement('button')
    document.body.append(source)
    store.source = source
    const { container } = render(<DetailPanel store={store} defaultId={cards[0]!.id} cardsById={byId} makerCatalog={{}} />)

    fireEvent.keyDown(container.querySelector('.detail')!, { key: 'Escape' })

    expect(document.activeElement).toBe(source)
    source.remove()
  })
})

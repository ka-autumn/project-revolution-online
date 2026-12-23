// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/preact'
import { afterEach, describe, expect, it } from 'vitest'

import { DetailPanel, LogPanel, Phases, newDetailStore, phoneTurnLine } from './duel-side.js'
import { faceUpCards } from './layer-test-support.js'
import { judgmentStepViews } from './view-model.js'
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

describe('操作ログのまとめの行（対戦画面の仕様書の「操作ログの効果の行」）', () => {
  const grouped = (key: number): readonly LogLine[] => [
    { ...line('敵エリアの敵2体に5000ダメージ'), fold: { key, role: 'まとめ', count: 2 } },
    { ...line('テスト・Bに5000ダメージ'), fold: { key, role: '1体', count: 2 } },
    { ...line('テスト・Aに5000ダメージ'), fold: { key, role: '1体', count: 2 } },
    line('テスト・Sをプレイした'),
  ]
  /** 画面の側と同じく、開いているまとまりを覚えて描き直す。 */
  function mounted(lines: readonly LogLine[]) {
    let open: ReadonlySet<number> = new Set()
    const view = (next: readonly LogLine[]) => <LogPanel lines={next} fold={{ open, onToggle: (key) => { const set = new Set(open); if (!set.delete(key)) set.add(key); open = set; result.rerender(view(next)) } }} />
    const result = render(view(lines))
    return { ...result, redraw: (next: readonly LogLine[]) => result.rerender(view(next)) }
  }
  const members = (container: Element) => [...container.querySelectorAll<HTMLElement>('.log__item--1体')]

  it('最初は閉じていて、まとめの行を押すと 1 体ずつの行を開閉し、開いているかを aria-expanded で伝える', () => {
    const { container, getByRole } = mounted(grouped(3))
    const fold = getByRole('button', { name: /敵エリアの敵2体に5000ダメージ/ })

    expect(fold.getAttribute('aria-expanded')).toBe('false')
    expect(members(container).every((node) => node.hidden)).toBe(true)
    expect(fold.getAttribute('aria-controls')?.split(' ')).toEqual(members(container).map((node) => node.id))
    fireEvent.click(fold)
    expect(fold.getAttribute('aria-expanded')).toBe('true')
    expect(members(container).some((node) => node.hidden)).toBe(false)
    fireEvent.click(fold)
    expect(members(container).every((node) => node.hidden)).toBe(true)
  })

  it('新しい行が届いて描き直しても、開いたまとまりは開いたまま、別のまとまりは閉じたままである', () => {
    const { container, getAllByRole, redraw } = mounted(grouped(3))
    fireEvent.click(getAllByRole('button', { name: /敵エリア/ })[0]!)

    redraw([...grouped(9), ...grouped(3)])

    const folds = container.querySelectorAll('.log__fold')
    expect([...folds].map((node) => node.getAttribute('aria-expanded'))).toEqual(['false', 'true'])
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

  it('判定のステップの一覧を渡すと、その一覧だけを読み上げの対象にし、フェイズの一覧は見えないまま残す', () => {
    const phases: PhaseView[] = [{ phase: 'スマッシュフェイズ', status: '今' }]
    const steps = judgmentStepViews({ repeats: 2, step: '希望ステップ', round: 1 })
    const { container, rerender } = render(<Phases phases={phases} procedure={{ kind: 'スマッシュ判定', title: '相手のダメージ', steps }} />)
    const [kept, list] = [...container.querySelectorAll('ol')]

    expect(kept!.getAttribute('aria-hidden')).toBe('true')
    expect(list!.getAttribute('aria-label')).toBe('スマッシュ判定のステップ')
    expect(list!.querySelector('[aria-current="step"]')?.textContent).toBe('第1希望ステップ')
    expect(list!.querySelector('.phases__procedure')?.textContent).toBe('スマッシュ判定相手のダメージ')

    rerender(<Phases phases={phases} />)
    expect([...container.querySelectorAll('ol')]).toEqual([kept])
    expect(kept!.hasAttribute('aria-hidden')).toBe(false)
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

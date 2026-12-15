// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ShownCutIn, ShownHeading } from './animation-clock.js'
import { DuelOverlay } from './duel-overlay.js'
import { BUILD_FAILED, ScreenRoot } from './screen-root.js'

const turn: ShownHeading = { key: '0:0', text: '第3ターン：自分のターン', follows: false, shownFor: 0, pending: false, lifetime: 1500 }
const release: ShownHeading = { key: '0:1', text: 'リリースフェイズ', follows: true, shownFor: 200, pending: false, lifetime: 1000 }
const cutIns: readonly ShownCutIn[] = [{ key: '1:0', view: { whose: '相手', heading: 'テスト・一の効果', lines: ['1 行目', '2 行目'] } }]

describe('演出と決着の層', () => {
  afterEach(cleanup)

  it('切り替わりの見出しと、持ち主を文字でも表示するカットインを重ねる', () => {
    const { container } = render(<DuelOverlay headings={[turn]} cutIns={cutIns} />)

    expect(container.querySelector('.transition-banner')?.textContent).toBe('第3ターン：自分のターン')
    expect(container.querySelector('.cut-in--相手 .cut-in__whose')?.textContent).toBe('相手')
    expect([...container.querySelectorAll('.cut-in__line')].map((each) => each.textContent)).toEqual(['1 行目', '2 行目'])
    expect(container.querySelector('.result')).toBeNull()
  })

  it('後の見出しは、小さめに並べるクラスを持つ', () => {
    const { container } = render(<DuelOverlay headings={[turn, release]} cutIns={[]} />)

    expect([...container.querySelectorAll('.transition-banner')].map((each) => each.classList.contains('transition-banner--後'))).toEqual([
      false,
      true,
    ])
  })

  /** 出入りの `animation` は、要素を作成した時点で表示していた時間だけ先へ進めて始める（タブが裏に回っていた時など）。 */
  it('見出しの出入りの遅れは、表示していた時間だけ早めて、抜ける時刻を消える時刻の 0.3 秒前にする', () => {
    const { container } = render(<DuelOverlay headings={[release]} cutIns={[]} />)

    expect(container.querySelector<HTMLElement>('.transition-banner')!.style.animationDelay).toBe('-200ms, 500ms')
  })

  it('描き直しても、同じ見出しの要素と遅れは作成し直さない', () => {
    const { container, rerender } = render(<DuelOverlay headings={[release]} cutIns={[]} />)
    const before = container.querySelector('.transition-banner')

    rerender(<DuelOverlay headings={[{ ...release, shownFor: 600 }]} cutIns={[]} />)

    const after = container.querySelector<HTMLElement>('.transition-banner')
    expect(after).toBe(before)
    expect(after!.style.animationDelay).toBe('-200ms, 500ms')
  })

  /** happy-dom は `animation` を動かさないので、当てる規則を CSS の文で確認する。 */
  it('動きを減らす設定の端末では、見出しの出入りがフェードだけになる', () => {
    const css = readFileSync(join(import.meta.dirname, 'style.css'), 'utf8')
    const reduced = /@media \(prefers-reduced-motion: reduce\) \{\s*\.duel \.transition-banner \{\s*animation-name: ([^;]+);/.exec(css)

    expect(css).toMatch(/\.duel \.transition-banner \{[^}]*animation-name: banner-in, banner-out;/)
    expect(reduced?.[1]).toBe('banner-fade-in, banner-fade-out')
    expect(css).toMatch(/@keyframes banner-fade-in \{\s*from \{\s*opacity: 0;\s*\}\s*to \{\s*opacity: 1;\s*\}\s*\}/)
  })

  it('決着の帯の下の「ロビーに戻る」を押すと、ロビーに戻る', () => {
    const onLeave = vi.fn()
    const { container } = render(<DuelOverlay headings={[]} cutIns={[]} result={{ kind: '勝利', label: '勝利', reasons: [] }} onLeave={onLeave} />)

    fireEvent.click(container.querySelector('.result__leave button')!)

    expect(container.querySelector('.overlay-layer--結果-勝利 .result__label')?.textContent).toBe('勝利')
    expect(onLeave).toHaveBeenCalledTimes(1)
  })

  it('負けた決着は、敗北の帯を表示する', () => {
    const { container } = render(<DuelOverlay headings={[]} cutIns={[]} result={{ kind: '敗北', label: '敗北', reasons: [] }} />)

    expect(container.querySelector('.overlay-layer--結果-敗北 .result__label')?.textContent).toBe('敗北')
  })

  it('敗北の条件の文を、帯の下に 1 つの一覧で並べる', () => {
    const { container } = render(<DuelOverlay headings={[]} cutIns={[]} result={{ kind: '引き分け', label: '引き分け', reasons: ['1 人目', '2 人目'] }} />)

    expect(container.querySelector('.result__ribbon')?.nextElementSibling).toBe(container.querySelector('.result__reasons'))
    expect([...container.querySelectorAll('.result__reasons > .result__reason')].map((each) => each.textContent)).toEqual(['1 人目', '2 人目'])
  })

  it('敗北の条件の文が無ければ、空の下地を残さない', () => {
    const { container } = render(<DuelOverlay headings={[]} cutIns={[]} result={{ kind: '勝利', label: '勝利', reasons: [] }} />)

    expect(container.querySelector('.result__reasons')).toBeNull()
  })

  it('戻る先を渡さなければ、「ロビーに戻る」を置かない', () => {
    const { container } = render(<DuelOverlay headings={[]} cutIns={[]} result={{ kind: '引き分け', label: '引き分け', reasons: [] }} />)

    expect(container.querySelector('.result__leave')).toBeNull()
  })

  it('部品が描画の途中で例外を投げても、`ScreenRoot` が受け止める', async () => {
    const broken = new Proxy(turn, {
      get: () => {
        throw new Error('テストの例外')
      },
    })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { container } = render(<ScreenRoot screen={{ kind: '画面', component: <DuelOverlay headings={[broken]} cutIns={[]} /> }} />)

    await waitFor(() => expect(container.textContent).toContain(BUILD_FAILED))
  })
})

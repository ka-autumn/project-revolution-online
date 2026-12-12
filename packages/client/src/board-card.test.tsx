// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/preact'
import { afterEach, describe, expect, it } from 'vitest'

import { BoardCard } from './board-card.js'
import type { CardRotation } from './card-orientation.js'
import type { CardView } from './view-model.js'

afterEach(cleanup)

/* 対戦画面のカード 1 枚の、向きの回転（ADR-0080）。 */
describe('裏向きのカードの回転', () => {
  const card: CardView = { kind: '裏', orientation: 'フリーズ', at: { player: '先攻', zone: 'スマッシュゾーン', index: 0 } }
  const cardWith = (rotation: CardRotation | undefined) => <BoardCard card={card} makerCatalog={{}} rotation={rotation} />

  it('同じ置き場所で別の回転になったら、面を作成し直し、遅れもその回転の時刻から決定し直す', () => {
    const { container, rerender } = render(cardWith({ startedAt: 0, elapsed: 0 }))
    const face = container.querySelector('.card__face')

    rerender(cardWith({ startedAt: 100, elapsed: 50 }))

    expect(container.querySelector('.card__face')).not.toBe(face)
    expect(container.querySelector<HTMLElement>('.card')!.style.getPropertyValue('--rotation-delay')).toBe('-50ms')
  })

  it('同じ回転の間に描き直しても、面を残し、遅れを変更しない', () => {
    const { container, rerender } = render(cardWith({ startedAt: 0, elapsed: 0 }))
    const face = container.querySelector('.card__face')

    rerender(cardWith({ startedAt: 0, elapsed: 150 }))

    expect(container.querySelector('.card__face')).toBe(face)
    expect(container.querySelector<HTMLElement>('.card')!.style.getPropertyValue('--rotation-delay')).toBe('0ms')
  })
})

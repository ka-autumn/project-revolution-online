// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/preact'
import { afterEach, describe, expect, it } from 'vitest'

import { ShownPicker } from './duel-pickers.js'
import { faceUpCards } from './layer-test-support.js'

/**
 * 見せる一覧（山札を読んで選ぶ一覧、相手の手札の確認。ADR-0041・ADR-0042）のスクロールした位置が、
 * カードを押して描き直した後も保たれること。一覧の要素は描き直しをまたいで残るので、位置を戻す仕組みは要らない。
 */
describe('見せる一覧のスクロールした位置', () => {
  afterEach(cleanup)

  const cards = faceUpCards('テスト・一', 'テスト・二')
  const shownOf = (picked: number | undefined) => (
    <ShownPicker
      title="山札"
      asking="手札に加えるカード"
      shown={cards.map((card, candidate) => ({ card, candidate }))}
      confirmIndex={undefined}
      picked={picked}
      mayDecline={false}
      mayRewind={false}
      mayCancel={false}
      handlers={{ onPick: () => undefined, onConfirm: () => undefined, onDecline: () => undefined, onRewind: () => undefined, onCancel: () => undefined }}
      makerCatalog={{}}
    />
  )

  it('カードを選びかけにして描き直しても、スクロールした位置も、枠の要素も残る', () => {
    const { container, rerender } = render(shownOf(undefined))
    const list = container.querySelector<HTMLElement>('.picker__cards')!
    list.scrollTop = 120
    list.scrollLeft = 30

    rerender(shownOf(1))

    expect(container.querySelector('.picker__cards')).toBe(list)
    expect(list.scrollTop).toBe(120)
    expect(list.scrollLeft).toBe(30)
  })
})

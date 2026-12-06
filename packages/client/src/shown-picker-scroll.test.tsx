// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/preact'
import { afterEach, describe, expect, it } from 'vitest'

import { ShownPicker } from './duel-pickers.js'
import { KEEP_SCROLL } from './keep-attributes.js'
import { faceUpCards } from './layer-test-support.js'

/**
 * 見せる一覧（山札を読んで選ぶ一覧、相手の手札の確認。ADR-0041・ADR-0042）のスクロールした位置が、
 * カードを押して描き直した後も保たれること。
 *
 * 位置を戻す仕組み（`index.ts` の `restoreScroll`）は、`KEEP_SCROLL` の属性が付いた要素だけを引き継ぐ。
 */
describe('見せる一覧のスクロールした位置', () => {
  afterEach(cleanup)

  it('スクロールする枠（カードの並び）に、位置を引き継ぐ属性を付けている', () => {
    const cards = faceUpCards('テスト・一', 'テスト・二')
    const { container } = render(
      <ShownPicker
        title="山札"
        asking="手札に加えるカード"
        shown={cards.map((card, candidate) => ({ card, candidate }))}
        confirmIndex={undefined}
        picked={undefined}
        mayDecline={false}
        mayRewind={false}
        mayCancel={false}
        handlers={{ onPick: () => undefined, onConfirm: () => undefined, onDecline: () => undefined, onRewind: () => undefined, onCancel: () => undefined }}
        makerCatalog={{}}
      />,
    )

    expect(container.querySelector<HTMLElement>('.picker__cards')?.dataset[KEEP_SCROLL]).toBe('見せる一覧')
  })
})

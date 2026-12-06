// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/preact'
import { afterEach, describe, expect, it } from 'vitest'

import { ChoosePicker, SeriesPicker, ShownPicker } from './duel-pickers.js'
import type { ChoosePickerHandlers } from './duel-pickers.js'
import { faceUpCards } from './layer-test-support.js'

/**
 * カードを選ぶ一覧の足もとに、何枚目かを表示するのは `series` がある選択（N 枚をまとめて選ぶ一覧）だけであること
 * （ADR-0055）。
 *
 * `series` が無い選択で数えられるのは、この行動の中で続けて答えた数（`WireChoice.answered`）にすぎず、
 * コストのエネルギーを選んだ答えも含むので、実際の枚数とずれる（#347）。
 */
type Takes<Component extends (props: never) => unknown, Key extends string> = Key extends keyof Parameters<Component>[0] ? true : false

const handlers: ChoosePickerHandlers = {
  onPick: () => undefined,
  onConfirm: () => undefined,
  onDecline: () => undefined,
  onRewind: () => undefined,
  onCancel: () => undefined,
}

describe('カードを選ぶ一覧の足もとの枚数', () => {
  afterEach(cleanup)
  const cards = faceUpCards('テスト・一', 'テスト・二', 'テスト・三')
  const cardOf = (id: string) => cards.find((card) => card.id === id)
  const candidates = cards.map((card, index) => ({ index, candidate: { kind: '見えている' as const, card: card.id } }))

  it('series が無い選択の一覧（カード・見せる一覧）は、何枚目を選んでいるかを表示しない', () => {
    const choose = render(
      <ChoosePicker asking="捨てるカード" candidates={candidates} cardOf={cardOf} picked={0} mayDecline mayRewind mayCancel handlers={handlers} makerCatalog={{}} />,
    )
    const shown = render(
      <ShownPicker
        title="山札"
        asking="手札に加えるカード"
        shown={cards.map((card, candidate) => ({ card, candidate }))}
        confirmIndex={undefined}
        picked={0}
        mayDecline
        mayRewind
        mayCancel
        handlers={handlers}
        makerCatalog={{}}
      />,
    )

    for (const { container } of [choose, shown]) {
      expect(container.querySelector('.picker__count')).toBeNull()
      expect(container.querySelector('.picker__foot')?.textContent).not.toContain('枚')
    }
  })

  it('series が無い選択の一覧は、続けて答えた数を受け取らない', () => {
    // 部品が `answered` を受け取る形に変更されると、型検査で落ちる。
    const choose: Takes<typeof ChoosePicker, 'answered'> = false
    const shown: Takes<typeof ShownPicker, 'answered'> = false

    expect([choose, shown]).toEqual([false, false])
  })

  it('series がある選択の一覧は、マークを付けた数と N 枚を表示する', () => {
    const { container } = render(
      <SeriesPicker
        asking="捨てるカード"
        candidates={candidates}
        cardOf={cardOf}
        marked={[cards[0]!.id]}
        count={2}
        mayRewind={false}
        mayCancel={false}
        handlers={{ onToggle: () => undefined, onConfirm: () => undefined, onRewind: () => undefined, onCancel: () => undefined }}
        sendingFromStart={false}
        makerCatalog={{}}
      />,
    )

    expect(container.querySelector('.picker__count')?.textContent).toBe('1 / 2 枚')
  })
})

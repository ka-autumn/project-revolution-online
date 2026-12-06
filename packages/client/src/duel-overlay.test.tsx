// @vitest-environment happy-dom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DuelOverlay } from './duel-overlay.js'
import { overlayElement } from './render.js'
import { BUILD_FAILED, ScreenRoot } from './screen-root.js'
import type { Overlay } from './view-model.js'

const overlay: Overlay = { transitions: [{ heading: '自分のメインフェイズ' }], cutIns: [{ whose: '相手', heading: 'テスト・一の効果', lines: ['1 行目', '2 行目'] }] }

describe('演出と決着の層', () => {
  afterEach(cleanup)

  it('切り替わりの 1 行と、持ち主を文字でも表示するカットインを重ねる', () => {
    const { container } = render(<DuelOverlay overlay={overlay} />)

    expect(container.querySelector('.transition-banner')?.textContent).toBe('自分のメインフェイズ')
    expect(container.querySelector('.cut-in--相手 .cut-in__whose')?.textContent).toBe('相手')
    expect([...container.querySelectorAll('.cut-in__line')].map((each) => each.textContent)).toEqual(['1 行目', '2 行目'])
    expect(container.querySelector('.result')).toBeNull()
  })

  it('決着の帯の下の「ロビーに戻る」を押すと、ロビーに戻る', () => {
    const onLeave = vi.fn()
    const { container } = render(<DuelOverlay overlay={{ transitions: [], cutIns: [] }} result={{ kind: '勝利', label: '勝利' }} onLeave={onLeave} />)

    fireEvent.click(container.querySelector('.result__leave button')!)

    expect(container.querySelector('.overlay-layer--結果-勝利 .result__label')?.textContent).toBe('勝利')
    expect(onLeave).toHaveBeenCalledTimes(1)
  })

  it('負けた決着は、敗北の帯を表示する', () => {
    const { container } = render(<DuelOverlay overlay={{ transitions: [], cutIns: [] }} result={{ kind: '敗北', label: '負け' }} />)

    expect(container.querySelector('.overlay-layer--結果-敗北 .result__label')?.textContent).toBe('負け')
  })

  it('戻る先を渡さなければ、「ロビーに戻る」を置かない', () => {
    const { container } = render(<DuelOverlay overlay={{ transitions: [], cutIns: [] }} result={{ kind: '引き分け', label: '引き分け' }} />)

    expect(container.querySelector('.result__leave')).toBeNull()
  })

  it('部品が描画の途中で例外を投げても、`ScreenRoot` が受け止める', async () => {
    const broken = new Proxy(overlay, {
      get: () => {
        throw new Error('テストの例外')
      },
    })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { container } = render(<ScreenRoot screen={{ kind: 'かたまり', build: () => undefined, component: <DuelOverlay overlay={broken} /> }} />)

    await waitFor(() => expect(container.textContent).toContain(BUILD_FAILED))
  })

  it('かたまりの組み立ての中で橋渡しが描いた層が最初の描画で例外を投げても、`ScreenRoot` が受け止める', async () => {
    const broken = new Proxy(overlay, {
      get: () => {
        throw new Error('テストの例外')
      },
    })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { container } = render(<ScreenRoot screen={{ kind: 'かたまり', build: (chunk) => chunk.append(overlayElement(broken)) }} />)

    await waitFor(() => expect(container.textContent).toContain(BUILD_FAILED))
  })
})

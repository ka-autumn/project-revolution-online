// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/preact'
import { useRef } from 'preact/hooks'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ReplyEpochContext, useSenderLock } from './picker.js'

afterEach(cleanup)

function Probe({ awaiting, onSend }: { readonly awaiting: boolean; readonly onSend: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const lock = useSenderLock(box, awaiting)

  return (
    <div ref={box} tabIndex={-1}>
      <button onClick={lock.once(onSend)}>送る</button>
      <p class="state">{lock.sent ? '送った' : '送っていない'}</p>
    </div>
  )
}

const tree = (epoch: number, awaiting: boolean, onSend: () => void) => (
  <ReplyEpochContext.Provider value={epoch}>
    <Probe awaiting={awaiting} onSend={onSend} />
  </ReplyEpochContext.Provider>
)

describe('手を送ったあとの止め（ADR-0078）', () => {
  it('押すと、同じ返事を待つ間は二度押しを送らない', () => {
    const onSend = vi.fn()
    const { getByRole, container } = render(tree(0, false, onSend))

    fireEvent.click(getByRole('button'))
    fireEvent.click(getByRole('button'))

    expect(onSend).toHaveBeenCalledTimes(1)
    expect(container.querySelector('.state')?.textContent).toBe('送った')
  })

  it('返事が届いて待ちが解けたら（返事の回数が変更されたら）、要素を作成し直さなくても、また押せる', () => {
    const onSend = vi.fn()
    const { getByRole, container, rerender } = render(tree(0, false, onSend))
    const button = getByRole('button')
    fireEvent.click(button)

    rerender(tree(1, false, onSend))

    expect(container.querySelector('.state')?.textContent).toBe('送っていない')
    expect(getByRole('button')).toBe(button)
    fireEvent.click(button)
    expect(onSend).toHaveBeenCalledTimes(2)
  })

  it('返事を待っている間は、押す前から止まっていて、待ちが解けると押せる', () => {
    const onSend = vi.fn()
    const { getByRole, container, rerender } = render(tree(0, true, onSend))

    fireEvent.click(getByRole('button'))
    expect(onSend).not.toHaveBeenCalled()
    expect(container.querySelector('.state')?.textContent).toBe('送った')

    rerender(tree(1, false, onSend))
    fireEvent.click(getByRole('button'))

    expect(onSend).toHaveBeenCalledTimes(1)
  })
})

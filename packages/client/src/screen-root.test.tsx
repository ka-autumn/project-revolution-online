// @vitest-environment happy-dom
import { cleanup } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useLayoutEffect } from 'preact/hooks'
import { BUILD_FAILED, showScreen } from './screen-root.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

/** `#board` の代わりの要素。 */
const board = (): HTMLElement => {
  const node = document.createElement('main')
  document.body.append(node)
  return node
}

describe('画面の部品が投げた時（ADR-0078）', () => {
  const failure = new Error('描画に失敗した')
  function Broken(): never {
    throw failure
  }

  it('マイクロタスク 1 つの後に断りの 1 行を表示し、次に渡した画面は表示する', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const root = board()

    showScreen(root, { kind: '画面', component: <Broken /> })
    await Promise.resolve()

    expect(root.textContent).toBe(BUILD_FAILED)
    expect(error).toHaveBeenCalledWith('画面を組み立てられませんでした:', failure)

    showScreen(root, { kind: '画面', component: <p>直った部品</p> })

    expect(root.textContent).toBe('直った部品')
  })
})

describe('部品の layout effect が投げた時（ADR-0078）', () => {
  const failure = new Error('描いた後の処理に失敗した')
  function BrokenEffect() {
    useLayoutEffect(() => {
      throw failure
    }, [])
    return <p>途中まで</p>
  }

  it('断りの 1 行を表示し、投げたものを console.error に出力する', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const root = board()

    showScreen(root, { kind: '画面', component: <BrokenEffect /> })
    await Promise.resolve()

    expect(root.textContent).toBe(BUILD_FAILED)
    expect(error).toHaveBeenCalledWith('画面を組み立てられませんでした:', failure)
  })
})

describe('1 行だけの画面', () => {
  it('部品を、同じ根の 1 行に替える', () => {
    const root = board()
    showScreen(root, { kind: '画面', component: <p>前の画面</p> })

    showScreen(root, { kind: '一行', text: 'ログインへ移動しています' })

    expect(root.children).toHaveLength(1)
    expect(root.querySelector('p.status')!.textContent).toBe('ログインへ移動しています')
  })
})

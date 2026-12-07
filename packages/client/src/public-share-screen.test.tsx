// @vitest-environment happy-dom
import type { PublicShare, PublicShareCard, ShareId, ShareKey } from '@revolution/engine'
import { cleanup, fireEvent, render } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mountPublicShare } from './public-share.js'
import { PublicShareLoading, PublicShareNotFound, PublicShareView } from './public-share-screen.js'
import type { PublicShareViewProps } from './public-share-screen.js'
import type { CopyState } from './recipe.js'
import { BUILD_FAILED } from './screen-root.js'
import { strategyFace, unitFace } from './test-support.js'

/*
 * 公開ページ（`/share/<鍵>`）が根の部品を通して表示すること（ADR-0078）。対戦サーバの代わりに、
 * 偽の `fetch` と WebSocket を置く。
 */

class FakeSocket extends EventTarget {
  static readonly OPEN = 1
  readyState = 1
  send(): void {}
  close(): void {}
}

const share: PublicShare = {
  sharer: 'わけた人',
  name: '架空のデッキ',
  description: '',
  format: '構築戦',
  restriction: undefined,
  cards: [],
  authenticated: true,
  share: 'share-1' as ShareId,
}

let root: HTMLElement

beforeEach(() => {
  vi.stubGlobal('WebSocket', FakeSocket)
  root = document.createElement('main')
  document.body.append(root)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

/** 対戦サーバの返事を、テストが決定した時点で届ける。 */
function pendingReply(): (response: Response) => void {
  let reply: (response: Response) => void = () => undefined
  vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => (reply = resolve)))
  return (response) => reply(response)
}

const open = (): Promise<void> =>
  mountPublicShare(root, {
    serverOrigin: 'http://localhost:1',
    wsUrl: 'ws://localhost:1',
    participant: 'じぶん',
    key: 'key-1' as ShareKey,
    signInUrl: 'http://localhost:1/sign-in',
  })

describe('公開ページを根の部品を通して表示する（ADR-0078）', () => {
  it('返事が届くまでは「読み込んでいます…」を表示し、届いたら本体に替える。#board は直に書き換えない', async () => {
    const reply = pendingReply()
    const replaced = vi.spyOn(root, 'replaceChildren')

    const mounted = open()
    expect(root.textContent).toBe('読み込んでいます…')

    reply(Response.json(share))
    await mounted

    expect(root.querySelector('.public-share .decks__title')!.textContent).toBe('架空のデッキ')
    expect(root.querySelectorAll('.public-share')).toHaveLength(1)
    expect(replaced).not.toHaveBeenCalled()
  })

  it('開けなかった時は、見つからないことを表示する。#board は直に書き換えない', async () => {
    const reply = pendingReply()
    const replaced = vi.spyOn(root, 'replaceChildren')

    const mounted = open()
    reply(new Response('', { status: 404 }))
    await mounted

    expect(root.querySelector('.public-share')!.textContent).toContain('この共有は見つかりませんでした')
    expect(root.querySelectorAll('.public-share')).toHaveLength(1)
    expect(replaced).not.toHaveBeenCalled()
  })

  it('「コピーする」を押すと、本体の要素を残したまま進み具合を表示する', async () => {
    const reply = pendingReply()
    const mounted = open()
    reply(Response.json(share))
    await mounted

    root.querySelector<HTMLButtonElement>('.public-share__copy button')!.click()

    expect(root.querySelector('.public-share__copy button')!.textContent).toBe('繋いでいます…')
    expect(root.querySelectorAll('.public-share')).toHaveLength(1)
  })

  it('カードの一覧を欠いた共有が届いても、読み込み中のまま止まらず、断りの 1 行を表示する', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const reply = pendingReply()

    const mounted = open()
    const { cards: _omitted, ...withoutCards } = share
    reply(Response.json(withoutCards))
    await mounted

    await vi.waitFor(() => expect(root.textContent).toBe(BUILD_FAILED))
  })

  it('部品の描画で投げても白い画面にせず、断りの 1 行を表示する', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const reply = pendingReply()

    const mounted = open()
    // 詳しい表記の形式が壊れた共有を届かせて、部品の描画の中で投げさせる。
    const broken = { count: 1, name: '壊れたカード', type: 'ユニット', level: 1, colors: [], detail: {} }
    reply(Response.json({ ...share, cards: [broken] }))
    await mounted

    await vi.waitFor(() => expect(root.textContent).toBe(BUILD_FAILED))
    expect(error).toHaveBeenCalledWith('画面を組み立てられませんでした:', expect.any(Error))
  })
})

describe('公開ページの部品（ADR-0078）', () => {
  const cards: PublicShareCard[] = [
    {
      count: 3,
      name: '見本のユニット',
      type: 'ユニット',
      level: 3,
      colors: ['緑'],
      detail: { ...unitFace('見本のユニット', { level: 3, colors: ['緑'], text: ['一行め', '二行め'] }), artwork: { flavor: '見本のフレーバー' } } as never,
    },
    { count: 2, name: '見本のストラテジー', type: 'ストラテジー', level: 1, colors: [], detail: strategyFace('見本のストラテジー') },
    { count: 1, name: '取り下げられた', type: undefined, level: 0, colors: [], detail: undefined },
  ]
  const summaryCards: PublicShareCard[] = cards.map((card) => ({ ...card, detail: undefined }))

  const viewProps = (overrides: Partial<PublicShareViewProps> = {}, shared: Partial<PublicShare> = {}): PublicShareViewProps => {
    const value = { ...share, cards, description: '説明の文', ...shared }
    return {
      share: value,
      makers: {},
      signInUrl: 'http://localhost:1/sign-in',
      onLogin: () => undefined,
      copyState: { kind: '未着手' },
      onCopy: () => undefined,
      ...overrides,
    }
  }

  it('読み込み中と見つからなかった時は、1 つの枠に文だけを表示する', () => {
    const loading = render(<PublicShareLoading />)
    expect(loading.container.innerHTML).toBe('<section class="decks public-share">読み込んでいます…</section>')
    cleanup()

    const missing = render(<PublicShareNotFound />)
    expect(missing.container.querySelector('.public-share')!.textContent).toContain('この共有は見つかりませんでした')
  })

  it('ログイン済みでは、能力テキスト・その他の表記・フレーバーを表示し、ログインへの誘いは表示しない', () => {
    const { container } = render(<PublicShareView {...viewProps()} />)

    expect(container.querySelector('.public-share__invite')).toBeNull()
    expect([...container.querySelectorAll('.public-share__card .decks__name')].map((node) => node.textContent)).toEqual(['見本のユニット', '見本のストラテジー', '取り下げられた'])
    expect([...container.querySelectorAll('.card__panel-line')].map((node) => node.textContent)).toEqual(['●一行め', '●二行め'])
    expect(container.querySelector('.card-art-caption')!.textContent).toBe('【見本のフレーバー】')
    expect(container.querySelector('.public-share__description')!.textContent).toBe('説明の文')
    expect([...container.querySelectorAll('h3')].map((node) => node.textContent)).toEqual(['ユニット', 'ストラテジー', '取り下げられたカード'])
  })

  it('未ログインでは、要約だけを表示して、ログインへの誘いを表示する。説明が空なら説明の行を表示しない', () => {
    const { container } = render(
      <PublicShareView {...viewProps({}, { authenticated: false, share: undefined, cards: summaryCards, description: '' })} />,
    )

    expect(container.querySelector('.public-share__detail')).toBeNull()
    expect(container.querySelector('.public-share__description')).toBeNull()
    expect(container.querySelector('.public-share__copy')).toBeNull()
    expect([...container.querySelectorAll('.public-share__summary')].map((node) => node.textContent)).toEqual(['Lv.3・緑', 'Lv.1・無色'])
    expect(container.querySelector<HTMLAnchorElement>('.public-share__invite-link')!.getAttribute('href')).toBe('http://localhost:1/sign-in')
  })

  it('ログインへの誘いを押すと onLogin を呼ぶ。移動は止めない', () => {
    const onLogin = vi.fn()
    const { container } = render(<PublicShareView {...viewProps({ onLogin }, { authenticated: false, share: undefined, cards: summaryCards })} />)

    const proceeded = fireEvent.click(container.querySelector('.public-share__invite-link')!)

    expect(onLogin).toHaveBeenCalledTimes(1)
    expect(proceeded).toBe(true)
  })

  it.each<[CopyState, string]>([
    [{ kind: '未着手' }, 'コピーする'],
    [{ kind: '繋いでいます' }, '繋いでいます…'],
  ])('「コピーする」の進み具合: %j', (copyState, label) => {
    const { container } = render(<PublicShareView {...viewProps({ copyState })} />)

    const button = container.querySelector<HTMLButtonElement>('.public-share__copy button')!
    expect(button.textContent).toBe(label)
    expect(button.disabled).toBe(copyState.kind === '繋いでいます')
  })

  it('「コピーする」を押すと onCopy を呼ぶ', () => {
    const onCopy = vi.fn()
    const { container } = render(<PublicShareView {...viewProps({ onCopy })} />)

    fireEvent.click(container.querySelector('.public-share__copy button')!)

    expect(onCopy).toHaveBeenCalledTimes(1)
  })

  it.each<[CopyState, string]>([
    [{ kind: 'コピーできた' }, 'コピーしました。自分のデッキに入っています'],
    [{ kind: '名前が要る' }, 'コピーするには、まず表示名を決めてください'],
    [{ kind: '行えなかった', reason: '見本の理由' }, '見本の理由'],
  ])('結果が出たら、ボタンの代わりに文を表示する: %j', (copyState, text) => {
    const { container } = render(<PublicShareView {...viewProps({ copyState })} />)

    expect(container.querySelector('.public-share__copy button')).toBeNull()
    expect(container.querySelector('.public-share__copy p')!.textContent).toBe(text)
    expect(container.querySelector('.public-share__copy-link') !== null).toBe(copyState.kind === '名前が要る')
  })

  it('販売元の表を props で受け取り、その他の表記の「ブロック」に販売元の名前を表示する', () => {
    const detail = { ...unitFace('見本のユニット'), makerSymbols: ['M9'] } as never
    const card: PublicShareCard = { count: 1, name: '見本のユニット', type: 'ユニット', level: 1, colors: ['赤'], detail }
    const makers = { M9: { name: '架空の販売元', reading: 'かくうのはんばいもと' } }

    const { container } = render(<PublicShareView {...viewProps({ makers }, { cards: [card] })} />)

    const labels = [...container.querySelectorAll('.card__panel-label')].map((node) => node.textContent)
    const values = [...container.querySelectorAll('.card__panel-value')].map((node) => node.textContent)
    expect(values[labels.indexOf('ブロック')]).toBe('架空の販売元')
  })

  it('進み具合が替わって描き直しても、本体の要素は同じものが残る', () => {
    const { container, rerender } = render(<PublicShareView {...viewProps()} />)
    const section = container.querySelector('.public-share')
    const row = container.querySelector('.public-share__card')
    const button = container.querySelector('.public-share__copy button')

    rerender(<PublicShareView {...viewProps({ copyState: { kind: '繋いでいます' } })} />)

    expect(container.querySelector('.public-share')).toBe(section)
    expect(container.querySelector('.public-share__card')).toBe(row)
    expect(container.querySelector('.public-share__copy button')).toBe(button)
  })
})

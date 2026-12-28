import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { LegalAction, WirePerspective } from '@revolution/engine'
import { join } from './players.js'
import { SCENARIO_SERVER } from './servers.js'

/*
 * CPU とのデュエルを始め、サーバから届いた盤面を書き換えて画面に届ける道具。枚数や向きを好きに決定したい演出の
 * 筋書きが使う。
 */

declare global {
  interface Window {
    /** 対戦サーバから届いたものとして、メッセージを画面に渡す。 */
    deliver: (message: unknown) => void
    /** `deliver` の後で止めている、サーバからの続きを、再び画面に渡す。 */
    followServer: () => void
    /** 画面が対戦サーバへ送ったメッセージ。 */
    sent: string[]
    /** 真の間、`visualViewport` の `resize` を画面に届けない。 */
    quietViewport: boolean
  }
}

/** CPU 戦を始め、演出が済んでサーバから何も届かなくなった所で、自分の優先権の盤面を返す。 */
async function startDuel(page: Page): Promise<WirePerspective> {
  await page.getByRole('button', { name: 'CPUと対戦する' }).click()
  await expect(page.locator('.duel')).toBeVisible()
  await expect(async () => {
    if ((await page.locator('.skip-animation').count()) > 0) await page.keyboard.press('s')
    await expect(page.locator('.actions__list button').first()).toBeVisible({ timeout: 500 })
  }).toPass()
  const boards = await page.evaluate(() =>
    window.handled.map((data) => JSON.parse(data) as { kind: string; perspective?: unknown }).filter(({ kind }) => kind === '盤面'),
  )

  return boards.at(-1)!.perspective as WirePerspective
}

/** 対戦画面を開く。画面の時計は差し替えてある。`touch` を付けると、`tap` を使える端末として開く。 */
export async function openDuel(
  browser: Parameters<typeof join>[0],
  width: number,
  height: number,
  { touch = false }: { readonly touch?: boolean } = {},
): Promise<{ page: Page; board: WirePerspective }> {
  const page = await join(browser, SCENARIO_SERVER, {
    touch,
    // スマートフォンの幅のロビーはタブに分かれているので、PC の幅で始めてから、幅を変更する。
    viewport: { width: 1280, height },
    prepare: async (opened) => {
      // 対戦の途中で画面の時計を差し替えると、経過時間の起点がずれて、済んだ演出が途中に戻る。開く前に差し替える。
      await opened.clock.install()
      await opened.addInitScript(() => {
        // 画面の大きさを変更すると、`window` と `visualViewport` の両方から `resize` が届く。描き直しの順番を確認する
        // 筋書きが、片方だけを届けられるよう、`visualViewport` の分を止められるようにしておく。
        window.quietViewport = false
        const add = EventTarget.prototype.addEventListener
        const remove = EventTarget.prototype.removeEventListener
        const wrapped = new WeakMap<object, EventListener>()
        EventTarget.prototype.addEventListener = function (this: EventTarget, type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) {
          if (this !== window.visualViewport || type !== 'resize' || typeof listener !== 'function') return add.call(this, type, listener, options)
          const quiet: EventListener = (event) => {
            if (!window.quietViewport) listener.call(this, event)
          }
          wrapped.set(listener, quiet)
          return add.call(this, type, quiet, options)
        }
        // 外す時も、差し替えたのと同じ対象と種類の時だけ、差し替えた関数を外す。画面は同じ関数を `window` の `resize` にも
        // 登録するので、対象を見ずに差し替えると、`window` に登録した元の関数が外れずに残る。
        EventTarget.prototype.removeEventListener = function (this: EventTarget, type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) {
          const viewport = this === window.visualViewport && type === 'resize' && listener !== null
          return remove.call(this, type, (viewport && wrapped.get(listener)) || listener, options)
        }
        const Original = window.WebSocket
        window.sent = []
        window.WebSocket = class extends Original {
          constructor(url: string | URL, protocols?: string | string[]) {
            super(url, protocols)
            // 差し替えた盤面を届けた後は、サーバからの続きを画面に渡さない。元の盤面に戻ってしまうためである。
            let replaced = false
            this.addEventListener('message', (event) => {
              if (replaced && event.isTrusted) event.stopImmediatePropagation()
            })
            window.deliver = (message) => {
              replaced = true
              this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) }))
            }
            window.followServer = () => {
              replaced = false
            }
          }

          override send(data: string): void {
            window.sent.push(data)
            super.send(data)
          }
        }
      })
    },
  })

  const board = await startDuel(page)
  if (width !== 1280) await page.setViewportSize({ width, height })

  return { page, board }
}

/** `show` で止めた、サーバからの続きを画面に渡すように戻す。画面の操作がサーバに届くことを確認する筋書きが使う。 */
export async function followServer(page: Page): Promise<void> {
  await page.evaluate(() => window.followServer())
}

/**
 * 盤面のメッセージを画面に届ける。`animateFrom` を渡すと、その件数より後のログを演出で見せる。`actions` は行える手で、
 * 渡さなければ、何も行えない盤面になる。
 */
export async function show(
  page: Page,
  perspective: WirePerspective,
  animateFrom = perspective.log.length,
  actions: readonly LegalAction[] = [],
): Promise<void> {
  await page.evaluate((message) => window.deliver(message), { kind: '盤面', perspective, phaseBreaks: [], animateFrom, actions })
}

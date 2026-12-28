import { randomBytes } from 'node:crypto'
import { expect } from '@playwright/test'
import type { Browser, BrowserContext, Page } from '@playwright/test'
import { sessionToken } from './servers.js'
import type { GameServer } from './servers.js'

declare global {
  interface Window {
    /** 画面が受け取って、処理し終えたメッセージ。`join` が仕込む。 */
    handled: string[]
  }
}

/** サーバがログイン済みの人を見分ける Cookie の名前（`sign-in.ts`）。 */
const SESSION_COOKIE = 'revolution_session'

const serverUrl = (server: GameServer): string => `ws://localhost:${server.port}`

/** テストをまたいで重ならない部屋の名前を作成する。名前の上限（20 文字）に収める。 */
export function uniqueName(base: string): string {
  return `${base}-${randomBytes(3).toString('hex')}`
}

/** いまのテストで使っている人と接続。`releasePlayers` が片付ける。 */
const seated: { readonly server: GameServer; readonly token: string }[] = []
const opened: (BrowserContext | WebSocket)[] = []

/** まだ使っていない人を 1 人選んで、そのセッションの合言葉を返す。 */
function takeSession(server: GameServer): string {
  const seat = seated.filter((each) => each.server === server).length
  if (seat >= server.people) {
    throw new Error(`${server.port} 番のサーバに用意した人数（${server.people} 人）では足りません`)
  }
  const token = sessionToken(seat)
  seated.push({ server, token })

  return token
}

/** 画面を使わずに、その人として対戦サーバへ接続する。 */
function connect(server: GameServer, token: string): WebSocket {
  const cookie = `${SESSION_COOKIE}=${token}`

  // Node の `WebSocket` は 2 つ目の引数でヘッダーを渡せるが、DOM の型には無い。
  return new WebSocket(serverUrl(server), { headers: { cookie } } as unknown as string[])
}

/**
 * `wanted` の種類のメッセージが届くまで待つ。届いたメッセージの種類は `onKind` にも渡す。届く前に接続が閉じたら
 * 失敗にする（`nextOfKind` と同じ理由）。
 */
function waitForKind(socket: WebSocket, wanted: string, onKind: (kind: string) => void = () => {}): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.addEventListener('error', () => reject(new Error('対戦サーバに接続できませんでした')))
    socket.addEventListener('close', () => reject(new Error(`「${wanted}」が届く前に、対戦サーバとの接続が閉じました`)))
    socket.addEventListener('message', (event) => {
      const { kind } = JSON.parse(String(event.data)) as { readonly kind: string }
      onKind(kind)
      if (kind === wanted) resolve()
    })
  })
}

/** 部屋は接続を切っても残るので、部屋にいる人は出てロビーに戻る。 */
async function returnToLobby(server: GameServer, token: string): Promise<void> {
  const socket = connect(server, token)
  // ロビーにいる人には接続した時にロビーが届く。部屋にいる人には、出た後に届く。
  socket.addEventListener('open', () => socket.send(JSON.stringify({ kind: 'ロビーに戻る' })))
  try {
    await waitForKind(socket, 'ロビー')
  } finally {
    socket.close()
  }
}

/**
 * 届いたメッセージのうち、`wanted` の種類の最初のもの。届く前に接続が閉じたら（`error` が来ない閉じ方も含む）、
 * 失敗にする。待ち続けると、後片付けが `afterEach` の時間切れまで止まる。
 */
function nextOfKind(socket: WebSocket, wanted: string): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    socket.addEventListener('error', () => reject(new Error('対戦サーバに接続できませんでした')))
    socket.addEventListener('close', () => reject(new Error(`「${wanted}」が届く前に、対戦サーバとの接続が閉じました`)))
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as Record<string, unknown>
      if (message['kind'] === wanted) resolve(message)
    })
  })
}

/**
 * 画面の好み（ADR-0083・ADR-0087）を既定の値（演出を表示する・「決意」の使用を確認しない）に戻す。サーバは人ごとに
 * 覚えるので、筋書きが有効にしたまま終わると、同じ人を使う後の筋書きの動きが変化する。サーバは接続した直後に画面の
 * 好みを送ってくる。
 */
async function resetScreenPreferences(server: GameServer, token: string): Promise<void> {
  const socket = connect(server, token)
  try {
    const { preferences } = (await nextOfKind(socket, '画面の好み')) as {
      readonly preferences: { readonly skipAnimations: boolean; readonly confirmDetermination: boolean }
    }
    if (preferences.skipAnimations || preferences.confirmDetermination) {
      const saved = nextOfKind(socket, '画面の好み')
      socket.send(JSON.stringify({ kind: '画面の好みを保存する', preferences: { skipAnimations: false, confirmDetermination: false } }))
      await saved
    }
  } finally {
    socket.close()
  }
}

/**
 * テストで使った接続を閉じて、全員をロビーに戻し、画面の好みを既定に戻す。次のテストが同じ人を使うためである。
 * テストが失敗した時も呼ぶように、`test.afterEach` に渡す。
 */
export async function releasePlayers(): Promise<void> {
  for (const connection of opened.splice(0)) await connection.close()
  // 1 人の後片付けが失敗しても、残りの人の後片付けは続ける。失敗は最後にまとめて知らせる。
  const failures: unknown[] = []
  for (const { server, token } of seated.splice(0)) {
    try {
      await returnToLobby(server, token)
      await resetScreenPreferences(server, token)
    } catch (error) {
      failures.push(error)
    }
  }
  if (failures.length > 0) throw new AggregateError(failures, `${failures.length} 人の後片付けに失敗しました`)
}

export interface PlayerOptions {
  readonly viewport?: { readonly width: number; readonly height: number }
  /** 触って操作する端末として開く（`tap` を使えるようにする）。 */
  readonly touch?: boolean
  /** 画面を開く前に行う準備。 */
  readonly prepare?: (page: Page) => Promise<void>
}

/** 別のコンテキストで、ログイン済みの人として画面を開き、ロビーに着く。 */
export async function join(browser: Browser, server: GameServer, options: PlayerOptions = {}): Promise<Page> {
  const context = await browser.newContext({
    ...(options.viewport === undefined ? {} : { viewport: options.viewport }),
    ...(options.touch === true ? { hasTouch: true } : {}),
  })
  opened.push(context)
  // Cookie はポートを区別しないので、`localhost` に置けば対戦サーバとの握手に付く。
  await context.addCookies([{ name: SESSION_COOKIE, value: takeSession(server), domain: 'localhost', path: '/' }])
  const page = await context.newPage()
  // 通信の間に入る準備は、下の仕込みより先に行う。後にすると、仕込んだ `WebSocket` が置き換えられて、
  // 受け取ったメッセージを書き留められない。
  await options.prepare?.(page)
  await page.addInitScript(() => {
    window.handled = []
    const Original = window.WebSocket
    window.WebSocket = class extends Original {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols)
        // 画面より先に登録されるので、1 拍おいて、画面がこのメッセージを処理し終えてから書き留める。
        this.addEventListener('message', (event) => {
          setTimeout(() => window.handled.push(String(event.data)), 0)
        })
      }
    }
  })
  await page.goto(`/?server=${encodeURIComponent(serverUrl(server))}`)
  // ロビーが表示されるまで待つ。対戦部屋一覧ではなく見出しで待つのは、低い画面（高さ 520px）では、一覧が CPU戦の欄に
  // 押されて高さ 0 になり、見えないものとして扱われるため。
  await expect(page.getByRole('heading', { name: '対戦ロビー' })).toBeVisible()

  return page
}

/** デッキ一覧を開いて、最初に配られるデッキを組み始める。 */
export async function openDeckEditor(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'デッキ一覧' }).click()
  await page.getByRole('button', { name: '✏️ 編集' }).click()
  await expect(page.locator('.pool__item').first()).toBeVisible()
}

/** デッキ一覧を開いて、最初から持っているデッキの共有のダイアログを開く。 */
export async function openShareDialog(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'デッキ一覧' }).click()
  await page.getByRole('button', { name: '🔗 共有' }).click()
  await expect(page.locator('.confirm__box.share')).toBeVisible()
}

/** ロビーの入力欄から、対人戦の部屋を作成する。 */
export async function createRoom(page: Page, roomName: string): Promise<void> {
  await page.locator('.lobby__name').fill(roomName)
  await page.getByRole('button', { name: '対戦部屋を作成する' }).click()
}

/** その文字列を含むメッセージが画面に届いて、処理し終わるまで待つ。 */
export async function waitForMessage(page: Page, text: string): Promise<void> {
  await page.waitForFunction((needle) => window.handled.some((data) => data.includes(needle)), text)
}

/** 画面を使わずに、部屋を 1 つ作成して接続したままにする人。一覧に部屋を並べるためだけに使う。 */
export async function seatWaitingPlayer(server: GameServer, roomName: string): Promise<void> {
  const socket = connect(server, takeSession(server))
  opened.push(socket)
  await waitForKind(socket, '相手を待っている', (kind) => {
    if (kind === 'ロビー') socket.send(JSON.stringify({ kind: '部屋を作る', name: roomName, against: '人間' }))
  })
}

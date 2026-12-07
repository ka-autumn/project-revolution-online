import { configureArtworkOrigin } from './card-art.js'
import './style.css'
import { SIGN_IN_PATH } from '@revolution/engine'
import { mount } from './index.js'
import { mountPublicShare } from './public-share.js'
import { watchRotateCover } from './rotate-cover.js'
import { recipeKeyFromPath, shareKeyFromPath, takePendingRecipe, takePendingShare } from './recipe.js'

/**
 * ブラウザで開いた時の入口。`index.html` が読み込む。
 *
 * 開くだけで始められる（#175）。誰であるかは画面が用意し、どの部屋に入るかはロビーで選ぶ。
 * URL に付けて指すこともできる。
 *
 *     /?participant=わたし&room=あいことば
 *
 * サーバの場所は 3 つの順で決まる。手元では何も要らず、離れた場所に置いた画面では
 * 毎回打たなくてよいようにするため。
 */

const DEFAULT_SERVER_PORT = 8787

/**
 * 繋ぎに行く先。
 *
 * 1. `?server=` — その場で差し替えたい時。ビルドし直さずに向き先を変えられる
 * 2. ビルド時に渡された `VITE_SERVER_URL` — 画面とサーバを別々の場所に置いた時
 * 3. 同じホストの 8787 番 — 手元で両方立てている時
 *
 * 画面とサーバは同じ場所に無くてよい（ADR-0013）。WebSocket 1 本を直に張るだけで
 * （ADR-0009）、画面はただの静的なファイルだからである。
 */
function serverUrl(params: URLSearchParams): string {
  const named = params.get('server')
  if (named !== null && named !== '') return named

  const built = import.meta.env.VITE_SERVER_URL
  if (built !== undefined && built !== '') return built

  const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${scheme}//${location.hostname}:${DEFAULT_SERVER_PORT}`
}

/**
 * 対戦サーバの HTTP の置き場（ADR-0019）。WebSocket の URL から作る——同じポートに HTTP が
 * 同居している（`server` の `serve.ts`）ので、向き先をもう 1 つ設定に持つ必要が無い。
 * 2 つ持つと、片方だけ直した時に食い違う。
 */
function httpOrigin(server: string): string {
  const url = new URL(server)
  url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:'
  return url.origin
}

/** ログインを始める先（ADR-0019）。サーバと同じところにある（`httpOrigin`）。 */
function signInUrl(server: string): string {
  const url = new URL(httpOrigin(server))
  url.pathname = SIGN_IN_PATH
  return url.toString()
}

/** 名乗りを覚えておく先の名前。 */
const PARTICIPANT_KEY = 'revolution.participant'

/**
 * この画面の名乗り（ADR-0009、#175）。無ければ作って覚える。
 *
 * ブラウザごとに覚える（`localStorage`）。閉じても同じ人として戻れるようにするためで
 * ある。名乗りは席に座れる合言葉であり、それを忘れると自分の席に戻る手立てが無くなる——画面が
 * 作った名乗りは、人が控えることもできない。
 *
 * そのぶん、同じブラウザで開いた 2 つのタブは同じ人になる。 手元で 2 人ぶん試すときは、
 * `?participant=` で名乗り分けるか、別のブラウザで開く。
 *
 * 覚えられない場合（保存を断っているブラウザ）は、その場限りのものを使う。読み込み直すと別人に
 * なるが、打てないよりはよい。 席に戻りたい人は `?participant=` で名乗れる。
 */
function participantId(): string {
  const made = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  try {
    const remembered = localStorage.getItem(PARTICIPANT_KEY)
    if (remembered !== null && remembered !== '') return remembered

    localStorage.setItem(PARTICIPANT_KEY, made)
  } catch {
    return made
  }

  return made
}

const params = new URLSearchParams(location.search)
const root = document.getElementById('board')
if (root === null) throw new Error('#board が無い')

const server = serverUrl(params)
configureArtworkOrigin(server)

// 横向きのスマートフォンでは、どの画面も案内で覆う（ADR-0034）。公開ページも含めるので、分岐の前に置く。
watchRotateCover(root)

/**
 * ログインへ送られて戻ってきた時、`location.pathname` はもう `SIGN_IN_RETURN_TO`（ふつうは
 * サイトの根）になっており、そこからは開こうとしていた先の鍵が読めない（ADR-0022）。
 * `sessionStorage` に預けておいたものを、ここで拾う（`recipe.ts` の `rememberPendingRecipe` /
 * `takePendingRecipe`、`rememberPendingShare` / `takePendingShare`）。
 *
 * どちらも先に、無条件で呼ぶ。必ず取り出して忘れる。下の分岐の中に置いて片方だけ呼ぶと、
 * 呼ばれなかったほうの預かりものが残り続け、次に無関係な理由でログインへ送られた時に古い鍵を
 * 誤って開いてしまう。
 */
const pendingRecipe = takePendingRecipe(sessionStorage)
const pendingShare = takePendingShare(sessionStorage)

/**
 * `/share/<鍵>` は、ふだんの画面（`mount`）とは別の、軽い公開ページである（ADR-0022、#197）。
 *
 * 読み込みは WebSocket を張らず、名乗りも部屋も要らない。ログインしていない人にも開ける
 * ——対戦サーバの公開 HTTP の口（`serve.ts`）へ 1 回 `fetch` するだけで完結する
 * （`public-share.tsx`）。「コピーする」を押した時だけ繋ぐ——閲覧するだけで満足する人にまで、
 * カードプール・既製デッキ・表示名の確認を引き受けさせないため。指していれば、ふだんの
 * `mount` の手前でここに分岐して終える。
 */
const named = params.get('participant')
const participant = named === null || named === '' ? participantId() : named

const shareKey = shareKeyFromPath(location.pathname) ?? pendingShare
if (shareKey !== undefined) {
  void mountPublicShare(root, {
    serverOrigin: httpOrigin(server),
    wsUrl: server,
    participant,
    key: shareKey,
    signInUrl: signInUrl(server),
  })
} else {
  const room = params.get('room')
  const recipe = recipeKeyFromPath(location.pathname) ?? pendingRecipe

  mount(root, {
    url: server,
    signInUrl: signInUrl(server),
    participant,
    // 指していなければロビーから始める。合言葉を知っている相手と待ち合わせる時だけ要る。
    ...(room === null || room === '' ? {} : { room }),
    // レシピの画面を直に開いた時だけ渡す。ふだんはロビーから始める。
    ...(recipe === undefined ? {} : { recipe }),
  })
}

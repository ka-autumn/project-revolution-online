// 対戦サーバを 1 ファイルに束ねる。
//
// 立てるとき（`serve.mjs`）と持ち出すとき（`build-server.mjs`）で、同じものが要る。
// 手元で走らせたものと置き場へ運ぶものが別物にならないよう、束ね方はここにしか置かない。
//
// 束ねてから走らせるのは、node が `.js` で終わる import を `.ts` に読み替えないためである
// （リポジトリ全体がその書き方をしている）。エンジンを検証するところ（`verify-engine.mjs`）と
// 同じ esbuild を使う。CommonJS で出すのは `ws` が CommonJS だからで、ESM で束ねるとその中の
// `require` が動かない。
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'

export const DEFAULT_PORT = 8787

// 供給モジュールが読み込むメーカーの SVG を文字列として扱う。対戦サーバと CPU の各コマンドで共用する。
export const supplyLoaders = { '.svg': 'text' }

/**
 * 書いたものを置く先の既定（ADR-0018）。
 *
 * 束ねたものと同じところには置かない。 束ねたものは置き直すたびに差し替わる（ADR-0015）
 * ので、そこに置くと消える。立てる側が `--store` か `STORE` で決める。
 */
export const DEFAULT_STORE = 'revolution.sqlite'

const repoRoot = fileURLToPath(new URL('../', import.meta.url))

/**
 * import に書ける形にしたパス。
 *
 * パッケージ名では指せない。 pnpm のワークスペースのリンクは各パッケージの
 * `node_modules` にしかなく、リポジトリのルートから `@revolution/server` は解決できない。
 * ソースを絶対パスで指せば、その中の import はそのパッケージから解決される。
 *
 * Windows の `\` はそのままだと文字列の中で潰れるので、`/` に直す。
 */
function specifier(path) {
  return resolve(path).replaceAll('\\', '/')
}

const serverEntry = specifier(resolve(repoRoot, 'packages/server/src/index.ts'))

/** `--<名前> <値>` を読む。無ければ `undefined`。 */
export function readFlag(argv, name) {
  const at = argv.indexOf(`--${name}`)
  return at === -1 ? undefined : argv[at + 1]
}

/**
 * 束ねる対象になる入口。
 *
 * ここに置くのは繋ぐところだけで、デッキの組み方も不備の見方もサーバの側にある
 * （`packages/server/src/deck.ts`）。この文字列は型検査を通らないので、判断を持たせない。
 *
 * ポートは焼き付けた値を既定にしつつ、`PORT` で上書きできるようにしてある。
 * 置き場では、待つポートを常駐の設定の側で決めたい。 束ね直さずに変えられる余地を残す。
 */
function entryPoint(decksModule, port, store) {
  return `
import { checkPresets, createSignIn, deckChoicesOf, deckSourceFrom, newSetup, openStore, readSupply, serve, signInConfigFrom } from ${JSON.stringify(serverEntry)}
import * as supplied from ${JSON.stringify(specifier(decksModule))}

// 渡されたものを読むのはサーバの側である（\`packages/server/src/deck.ts\`）。この文字列は型検査を
// 通らないので、判断を持たせない。
const reading = readSupply(supplied)
if (reading.kind === '断る') {
  console.error(reading.reason)
  process.exit(1)
}
const supply = reading.supply

const violations = checkPresets(supply)
if (violations.length > 0) {
  console.error('既製デッキが構築戦の規定を満たしていません:')
  for (const { deck, violation } of violations) console.error(\`  \${deck}: \${JSON.stringify(violation)}\`)
  process.exit(1)
}
const decks = deckSourceFrom(supply)
const deckChoices = deckChoicesOf(supply)

// 書いたものが残る置き場（ADR-0018）。置き場は束ね直さずに変えられるようにする——
// 待つポートと同じ理由で、置く先を決めるのは常駐の設定の側である（ADR-0015）。
// 渡さなければ何も残らず、立て直せば対戦は消える（ADR-0018 より前と同じ）。
const storePath = process.env.STORE ?? ${JSON.stringify(store)}
const store = storePath === '' ? undefined : openStore(storePath)

// ログイン（ADR-0019）。秘密は束ねたものに焼き込まず、環境変数で受け取る（ADR-0015 が
// 宛先について決めたのと同じ形）。設定が揃っていれば Cookie のセッションで席が決まり、
// 無ければ今までどおり \`?participant=\` で名乗る。半分だけ揃っていれば立ち上がらない。
let signInConfig
try {
  signInConfig = signInConfigFrom(process.env)
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
}
if (signInConfig !== undefined && store === undefined) {
  console.error('ログインを持つなら置き場が要ります（STORE を空にしないでください）')
  process.exit(1)
}
const signIn = signInConfig === undefined ? undefined : createSignIn({ config: signInConfig, store })

serve({ port: Number(process.env.PORT ?? ${port}), setup: newSetup, decks, deckChoices, supply, store, signIn })
  .then((running) => {
    console.log(\`ポート \${running.port} で待っています\`)
    if (store !== undefined) console.log(\`置き場: \${storePath}\`)
    console.log(signIn === undefined ? 'ログイン: 無し（名乗りで入ります）' : \`ログイン: \${signInConfig.callback}\`)
  })
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
`
}

/**
 * `outfile` に束ねたものを書き出す。
 *
 * 失敗したときは `false` を返す。呼ぶ側で言い直さない。 esbuild がすでに読める形で
 * 書いているので、同じことを二度言わないため。
 */
export async function bundleServer({ decks, port = DEFAULT_PORT, store = DEFAULT_STORE, outfile }) {
  try {
    await esbuild.build({
      stdin: { contents: entryPoint(decks, port, store), resolveDir: repoRoot, loader: 'ts' },
      outfile,
      absWorkingDir: repoRoot,
      bundle: true,
      loader: supplyLoaders,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      logLevel: 'warning',
    })
    return true
  } catch {
    return false
  }
}

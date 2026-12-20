// デッキの評価・再生と分析。供給モジュールは対戦サーバと同様、実行する時にだけ読み込む。
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import { readFlag, supplyLoaders } from './bundle-server.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const argv = process.argv.slice(2)
const analyzing = argv[0] === 'analyze'
if (analyzing) argv.shift()
const decks = readFlag(argv, 'decks')
if (argv.includes('--help') || !decks) {
  console.log(analyzing ? `pnpm deck-analyze bundle --decks <供給モジュール> (--evaluation <評価フォルダ> | --replay <replays.jsonl>) [--candidates <キー一覧.json>]
pnpm deck-analyze verify --decks <供給モジュール> --bundle <束のフォルダ> --proposals <提案.json> [--seeds 1..100] [--trials 100]`
    : `pnpm deck-evaluate --decks <供給モジュール> --deck <評価デッキ> [--after <差し替え後>] --opponent <相手> [--seeds 1..100]
pnpm deck-evaluate --decks <供給モジュール> --replay <replays.jsonl>

デッキは既製の ID または .json のパス。--opponent は複数回指定できます。
--cpu scored  --opponent-cpu scored  --max-actions 5000  --max-answers 256  --timeout-ms 30000
--restriction <禁止／制限リストの ID>（既定は先頭のリスト）`)
  process.exit(argv.includes('--help') ? 0 : 1)
}

function revision(dir) {
  return execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

let supply = null
try {
  supply = revision(dirname(resolve(decks)))
} catch {
  // Git 管理外の供給モジュールにはコミットがない。
}
const version = { code: revision(root), supply }
const dir = await mkdtemp(join(tmpdir(), 'revolution-deck-evaluation-'))
const outfile = join(dir, 'evaluate.cjs')
try {
  const contents = `
    import { run } from './packages/server/src/${analyzing ? 'deck-analysis' : 'deck-evaluation'}/command.ts'
    import * as supplied from ${JSON.stringify(resolve(decks).replaceAll('\\', '/'))}
    run(supplied, ${JSON.stringify(version)}, ${JSON.stringify(root)}).catch((error) => {
      console.error(error.message)
      process.exitCode = 1
    })
  `
  await esbuild.build({
    stdin: { contents, resolveDir: root, loader: 'ts' },
    bundle: true, outfile, loader: supplyLoaders, platform: 'node', format: 'cjs', target: 'node22',
  })
  const child = spawnSync(process.execPath, [outfile, ...argv], { stdio: 'inherit' })
  if (child.error) throw child.error
  process.exitCode = child.status ?? 1
} finally {
  await rm(dir, { recursive: true, force: true })
}

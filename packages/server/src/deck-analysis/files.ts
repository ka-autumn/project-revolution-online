import { createHash } from 'node:crypto'
import { createReadStream, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { CardSupply } from '../deck.js'
import { collectMatches, recordsFrom } from '../deck-evaluation/command.js'
import type { RecordOfMatch } from '../deck-evaluation/duel.js'
import type { Match, Version } from '../deck-evaluation/input.js'
import { buildBundle } from './bundle.js'
import type { Bundle } from './bundle.js'
import { isStringList } from './schema.js'

export function createOutput(root: string, prefix: 'bundle' | 'verify') {
  const base = join(root, 'temp', 'deck-evaluation')
  mkdirSync(base, { recursive: true })
  return mkdtempSync(join(base, prefix + '-'))
}

export function loadJson(file: string): unknown {
  const text = readFileSync(file, 'utf8').replace(/^\uFEFF/u, '')
  return JSON.parse(text)
}

async function fingerprint(file: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

export async function replayForAnalysis(
  supply: CardSupply, version: Version, replay: string, filter?: unknown, records?: Map<Match, RecordOfMatch>,
) {
  const digest = await fingerprint(replay)
  async function* captureMatches() {
    for await (const request of recordsFrom(replay, version)) {
      records?.set(request.match, request.saved)
      yield request
    }
  }
  const games = await collectMatches(supply, captureMatches())
  if (await fingerprint(replay) !== digest) throw new Error('再生中に原本が変更されました')
  const bundle = buildBundle(supply, games, filter)
  const mapping = { replay, digest, keys: bundle.keys, locations: bundle.locations }
  return { bundle, mapping, games }
}

export function saveBundle(dir: string, analysis: Awaited<ReturnType<typeof replayForAnalysis>>) {
  const { bundle, mapping } = analysis
  const folder = join(dir, 'bundle')
  mkdirSync(folder)
  let characters = 0
  for (const [name, text] of Object.entries(bundle.files)) {
    writeFileSync(join(folder, name), text, { flag: 'wx' })
    for (const _ of text) characters++
  }
  writeFileSync(join(dir, 'mapping.json'), JSON.stringify(mapping, null, 2) + '\n', { flag: 'wx' })
  return { folder, characters }
}

export function verifyFiles(folder: string, bundle: Bundle) {
  for (const [name, text] of Object.entries(bundle.files)) {
    if (readFileSync(join(folder, name), 'utf8') !== text) throw new Error(`原本と束が一致しません（${name}）`)
  }
}

export async function restoreBundle(supply: CardSupply, version: Version, folder: string) {
  const file = join(dirname(folder), 'mapping.json')
  const mapping = loadJson(file)
  if (!mapping || typeof mapping !== 'object' || !('replay' in mapping) || typeof mapping.replay !== 'string' ||
    !('keys' in mapping) || !isStringList(mapping.keys)) throw new Error('場面の対応表が不正です')
  // 提案と一緒に合法手の一覧を書き換えても受理しない。必ず原本から再現した候補を使う。
  const records = new Map<Match, RecordOfMatch>()
  const analysis = await replayForAnalysis(supply, version, mapping.replay, mapping.keys, records)
  if (JSON.stringify(analysis.mapping) !== JSON.stringify(mapping)) throw new Error('原本と対応表が一致しません')
  verifyFiles(folder, analysis.bundle)
  return { ...analysis, records }
}

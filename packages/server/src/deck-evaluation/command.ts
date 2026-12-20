import { appendFileSync, closeSync, createReadStream, mkdirSync, mkdtempSync, openSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { isDeepStrictEqual } from 'node:util'
import { isMainThread } from 'node:worker_threads'
import { CPU_PLAYERS } from '@revolution/cpu'
import { readSupply } from '../deck.js'
import type { CardSupply } from '../deck.js'
import type { RecordOfMatch } from './duel.js'
import { isDeck, readOptions } from './input.js'
import type { Match, Version } from './input.js'
import { summarize, tableOf } from './summary.js'
import type { Finished } from './summary.js'
import { listen, MatchWorker } from './worker.js'

// 既製デッキの同じ ID が後から別の構成を指しても、記録に残った並びで再生する。
// 1 つの集計に複数の条件を混ぜない。比較する 2 デッキは同じ ID でもよい。
export async function* recordsFrom(file: string, version: Version) {
  const lines = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity })
  const conditions = new Map<string, string>()
  const seen = new Set<string>()
  function check(key: string, value: unknown) {
    const signature = JSON.stringify(value)
    if (conditions.has(key) && conditions.get(key) !== signature) {
      throw new Error(`${line} 行目の記録の条件が異なります: ${key}`)
    }
    conditions.set(key, signature)
  }
  let line = 0
  for await (const text of lines) {
    line++
    if (!text.trim()) continue
    const saved: RecordOfMatch = JSON.parse(text)
    const { match } = saved
    if (!match || match.random !== '用途別' || !Array.isArray(saved.steps) || !saved.result ||
      !Array.isArray(match.decks) || match.decks.length !== 2 || !match.decks.every(isDeck) ||
      !Array.isArray(match.cpus) || match.cpus.length !== 2 ||
      !match.cpus.every((name) => typeof name === 'string' && Object.hasOwn(CPU_PLAYERS, name)) ||
      (match.restriction !== null && typeof match.restriction !== 'string') ||
      !saved.steps.every((step) => step?.action && Array.isArray(step.answers)) ||
      ![0, 1].includes(match.seat) || !Number.isSafeInteger(match.seed) || match.seed < 0 || match.seed > 0xffffffff ||
      ![match.maxActions, match.maxAnswers, match.timeoutMs].every((n) => Number.isSafeInteger(n) && n > 0) ||
      match.timeoutMs > 0x7fffffff || !['元', '差し替え後'].includes(match.variant)) {
      throw new Error(`${line} 行目の試合の記録が不正です`)
    }
    if (!isDeepStrictEqual(match.version, version)) throw new Error(`${line} 行目の記録とコードまたは供給モジュールの版が異なります`)
    const other = match.seat === 0 ? 1 : 0
    const target = match.decks[match.seat]
    const opponent = match.decks[other]
    check('CPU・禁止／制限・上限', [
      match.cpus[match.seat], match.cpus[other], match.restriction, match.maxActions, match.maxAnswers, match.timeoutMs,
    ])
    check(match.variant, [target.id, target.cards])
    check(`相手 ${opponent.id}`, opponent.cards)
    const key = JSON.stringify([match.variant, opponent.id, match.seat, match.seed])
    if (seen.has(key)) continue
    seen.add(key)
    yield { match, saved }
  }
}

export async function run(module: unknown, version: Version, root: string) {
  const reading = readSupply(module)
  if (reading.kind === '断る') throw new Error(reading.reason)
  const { supply } = reading
  if (!isMainThread) return listen(supply)

  const options = readOptions(process.argv.slice(2), supply, version)
  const requests = options.kind === '評価' ? options.matches : recordsFrom(options.file, version)
  const base = join(root, 'temp', 'deck-evaluation')
  mkdirSync(base, { recursive: true })
  const dir = mkdtempSync(join(base, options.kind === '評価' ? 'run-' : 'replay-'))
  const output = join(dir, 'analysis')
  console.log(`保存先: ${dir}`)
  const started = performance.now()
  const { summary, scenes } = summarize(await collectMatches(supply, requests, options.kind === '評価' ? dir : undefined))
  mkdirSync(output)
  writeFileSync(join(output, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
  writeFileSync(join(output, 'scenes.jsonl'), scenes.map((scene) => JSON.stringify(scene) + '\n').join(''))
  console.log(tableOf(summary))
  console.log(`${options.kind} ${summary.games} 戦、${scenes.length} 場面、${((performance.now() - started) / 1000).toFixed(2)} 秒`)
}

export async function collectMatches(
  supply: CardSupply,
  requests: Iterable<Match> | AsyncIterable<{ match: Match; saved: RecordOfMatch }>,
  dir?: string,
) {
  // 試合ごとに開き直すと、Windows で進捗を確認する読み取りと競合し、以降の試合を保存できなくなる。
  const recording = dir === undefined ? undefined : openSync(join(dir, 'replays.jsonl'), 'ax')
  const worker = new MatchWorker(__filename)
  const games: Finished[] = []
  try {
    for await (const item of requests) {
      const request = 'match' in item ? item : { match: item }
      const { match } = request
      const { record, analysis } = await worker.run(supply, request)
      const id = `M${String(games.length + 1).padStart(6, '0')}`
      if ('saved' in request && !isDeepStrictEqual(request.saved.result, record.result)) {
        throw new Error(`${id} の再生結果が記録と一致しません`)
      }
      if (recording !== undefined) appendFileSync(recording, JSON.stringify({ id, ...record }) + '\n')
      games.push({ id, match, ...analysis })
    }
  } finally {
    if (recording !== undefined) closeSync(recording)
    await worker.close()
  }
  return games
}

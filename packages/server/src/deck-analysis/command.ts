import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { isMainThread } from 'node:worker_threads'
import { readSupply } from '../deck.js'
import type { CardSupply, PresetDeck } from '../deck.js'
import { collectMatches } from '../deck-evaluation/command.js'
import { parseSeeds, scheduleMatches } from '../deck-evaluation/input.js'
import type { Version } from '../deck-evaluation/input.js'
import { summarize } from '../deck-evaluation/summary.js'
import { listen } from '../deck-evaluation/worker.js'
import { createOutput, loadJson, replayForAnalysis, restoreBundle, saveBundle } from './files.js'
import { reviewProposals } from './proposals.js'
import type { Review } from './proposals.js'
import { renderReport, serializeFindings } from './report.js'
import type { Comparison, Finding } from './report.js'

type Analysis = Awaited<ReturnType<typeof replayForAnalysis>>

export function parseCommand(argv: string[]) {
  const [operation, ...args] = argv
  const option = { type: 'string' } as const
  if (operation === 'bundle') {
    const { values } = parseArgs({
      args, options: { decks: option, evaluation: option, replay: option, candidates: option },
    })
    const replay = values.evaluation ? join(values.evaluation, 'replays.jsonl') : values.replay
    if (!replay || (values.evaluation !== undefined && values.replay !== undefined)) {
      throw new Error('--evaluation または --replay を一つ指定してください')
    }
    if (values.candidates === '') throw new Error('候補のファイル名を指定してください')
    return { operation, replay: resolve(replay), candidates: values.candidates } as const
  }
  if (operation === 'verify') {
    const { values } = parseArgs({
      args, options: { decks: option, bundle: option, proposals: option, seeds: option },
    })
    if (!values.bundle || !values.proposals) throw new Error('--bundle と --proposals が必要です')
    const range = parseSeeds(values.seeds ?? '1..100')
    return { operation, folder: resolve(values.bundle), proposals: values.proposals, range } as const
  }
  throw new Error('bundle または verify を指定してください')
}

function readProposals(file: string, supply: CardSupply, { bundle }: Analysis): Review[] {
  try {
    return reviewProposals(supply, bundle, loadJson(file))
  } catch (error) {
    if (error instanceof SyntaxError) return [{ kind: '除外', reason: '書式違反。提案の JSON を解析できません' }]
    throw error
  }
}

async function evaluateDeck(
  supply: CardSupply, { bundle, games }: Analysis, after: PresetDeck, range: [number, number], dir: string,
): Promise<Comparison[]> {
  const { original: match } = bundle
  const opponents = new Map<string, PresetDeck>()
  for (const { match } of games) {
    const opponent = match.decks[match.seat === 0 ? 1 : 0]
    opponents.set(opponent.id, opponent)
  }
  const matches = scheduleMatches(supply, {
    version: match.version, restriction: match.restriction, maxActions: match.maxActions, maxAnswers: match.maxAnswers,
    timeoutMs: match.timeoutMs, original: match.decks[match.seat], after, range, opponents: [...opponents.values()],
    cpu: match.cpus[match.seat], opponentCpu: match.cpus[match.seat === 0 ? 1 : 0],
  })
  mkdirSync(dir)
  const { summary } = summarize(await collectMatches(supply, matches, dir))
  const totals = summary.rows.filter(({ position }) => position === '全体')
  return totals.filter(({ variant }) => variant === '元').map((before) => {
    const { opponent } = before
    const updated = totals.find((row) => row.variant === '差し替え後' && row.opponent === opponent)
    if (!updated) throw new Error('入れ替え後の集計がありません')
    const reversed = summary.reversals.filter((pair) => pair.opponent === opponent)
    const won = reversed.filter((pair) => pair.after.outcome === '勝ち').length
    return { opponent, before, after: updated, reversals: { won, lost: reversed.length - won } }
  })
}

export async function run(module: unknown, version: Version, root: string) {
  const reading = readSupply(module)
  if (reading.kind === '断る') throw new Error(reading.reason)
  const { supply } = reading
  if (!isMainThread) return listen(supply)
  const command = parseCommand(process.argv.slice(2))
  if (command.operation === 'bundle') {
    const filter = command.candidates === undefined ? undefined : loadJson(command.candidates)
    const analysis = await replayForAnalysis(supply, version, command.replay, filter)
    const { folder, characters } = saveBundle(createOutput(root, 'bundle'), analysis)
    console.log(`束: ${folder}`)
    console.log(`${analysis.games.length} 戦、${analysis.bundle.decisions.length} 場面、候補 ${analysis.bundle.keys.length} 種、${characters} 文字`)
    return
  }
  const analysis = await restoreBundle(supply, version, command.folder)
  const reviews = readProposals(command.proposals, supply, analysis)
  const dir = createOutput(root, 'verify')
  console.log(`保存先: ${dir}`)
  const findings: Finding[] = []
  for (const [index, review] of reviews.entries()) {
    const started = performance.now()
    const number = index + 1
    const comparisons = review.kind === 'deck'
      ? await evaluateDeck(supply, analysis, review.after, command.range, join(dir, `deck-${number}`))
      : []
    findings.push({ review, comparisons })
    console.log(`案 ${number} ${review.kind} ${((performance.now() - started) / 1000).toFixed(2)} 秒`)
  }
  const report = renderReport(findings)
  writeFileSync(join(dir, 'results.json'), serializeFindings(findings), { flag: 'wx' })
  writeFileSync(join(dir, 'proposals.md'), report, { flag: 'wx' })
  console.log(report)
}

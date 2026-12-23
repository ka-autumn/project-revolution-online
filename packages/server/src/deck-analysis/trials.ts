import { createHash } from 'node:crypto'
import { appendFileSync, closeSync, openSync } from 'node:fs'
import { parentPort, Worker } from 'node:worker_threads'
import { continueCpuDuel } from '@revolution/cpu'
import { splitRandom } from '@revolution/engine'
import type { DuelState } from '@revolution/engine'
import type { CardSupply } from '../deck.js'
import { AnswerLimit, interrupted, limitAnswers, summarizeDuel } from '../deck-evaluation/duel.js'
import type { Result } from '../deck-evaluation/duel.js'
import type { Step } from '../deck-evaluation/scenes.js'
import { tally } from '../deck-evaluation/summary.js'
import { restoreBranch, sampleBranch } from './branch.js'
import type { Branch, BranchRequest } from './branch.js'

function playFromDecision(branch: Branch, state: DuelState, opening: Step): Result {
  const { match, first, actionsTaken } = branch
  const limited = limitAnswers(match, opening.answers.length)
  try {
    const played = continueCpuDuel({
      ...limited, state, first, actionsTaken, maxActions: match.maxActions, opening, random: splitRandom(state.random),
    })
    return summarizeDuel(match, first, played.state, played.actionsTaken)
  } catch (error) {
    if (error instanceof AnswerLimit) return interrupted(first, '回答上限').result
    throw error
  }
}

export function playPair(branch: Branch, seed: number) {
  const state = sampleBranch(branch, seed)
  const ids = (player: '先攻' | '後攻') => state.zones[player].山札.map(({ id }) => id)
  const hand = state.zones[branch.viewer === '先攻' ? '後攻' : '先攻'].手札.map(({ id }) => id)
  const layout = createHash('sha256').update(JSON.stringify([ids('先攻'), ids('後攻'), hand])).digest('hex')
  return {
    seed, layout,
    before: playFromDecision(branch, state, branch.original),
    after: playFromDecision(branch, state, branch.proposed),
  }
}

export interface TrialRequest {
  readonly branch: BranchRequest
  readonly trials: number
}

type Reply = ReturnType<typeof playPair> | { error: string }

export class TrialInterrupted extends Error {}

export function runTrials(supply: CardSupply, request: TrialRequest) {
  const port = parentPort
  if (!port) throw new Error('ワーカーで起動してください')
  try {
    const branch = restoreBranch(supply, request.branch)
    for (let seed = 1; seed <= request.trials; seed++) {
      port.postMessage(playPair(branch, seed))
    }
  } catch (error) {
    port.postMessage({ error: error instanceof Error ? error.message : '場面を再現できません' })
  }
}

export async function measureTrials(request: TrialRequest, file: string, workerFile = __filename) {
  const { trials, branch } = request
  const before: Result[] = []
  const after: Result[] = []
  // 1 手の中で停止しても、通常の評価と同様に親側のタイマーで打ち切る。
  const limit = Math.min(0x7fffffff, branch.match.timeoutMs * 2)
  const output = openSync(file, 'ax')
  try {
    const worker = new Worker(workerFile, { workerData: request })
    let timeout: NodeJS.Timeout | undefined
    try {
      await new Promise<void>((resolve, reject) => {
        timeout = setTimeout(() => reject(new TrialInterrupted('元の手と別の手の比較が時間切れになりました')), limit)
        worker.once('error', reject)
        worker.once('exit', (code) => {
          if (code === 0 && before.length === trials) resolve()
          else reject(new Error(`手筋の検証が途中で終了しました（${code}）`))
        })
        worker.on('message', (reply: Reply) => {
          if ('error' in reply) return reject(new TrialInterrupted(reply.error))
          try {
            appendFileSync(output, JSON.stringify(reply) + '\n')
            before.push(reply.before)
            after.push(reply.after)
            timeout?.refresh()
          } catch (error) {
            reject(error)
          }
        })
      })
    } finally {
      clearTimeout(timeout)
      worker.removeAllListeners('message')
      await worker.terminate()
    }
  } finally {
    closeSync(output)
  }
  return { before: tally(before), after: tally(after) }
}

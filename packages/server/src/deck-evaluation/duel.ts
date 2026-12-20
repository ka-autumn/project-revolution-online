import { CPU_PLAYERS, playCpuDuel } from '@revolution/cpu'
import type { CpuDuelResult, CpuPlayer } from '@revolution/cpu'
import { prepareDuel } from '@revolution/engine'
import type { Deck, DefeatCondition, DuelState, Player, Seat } from '@revolution/engine'
import type { CardSupply } from '../deck.js'
import { resolveDeck } from './input.js'
import type { Match } from './input.js'
import { replaySteps } from './scenes.js'
import type { Scene, Step } from './scenes.js'

type Interruption = '回答上限' | '時間切れ' | '例外'

export interface Result {
  readonly first: Seat
  readonly winner: Seat | null
  readonly outcome: '勝ち' | '負け' | '引き分け' | '手数上限' | Interruption
  readonly actions: number | null
  readonly defeats: readonly DefeatCondition[] | null
}

export interface RecordOfMatch {
  readonly match: Match
  readonly steps: readonly Step[]
  readonly result: Result
}

export interface Analysis {
  readonly result: Result
  readonly scenes: readonly Scene[]
}

export function interrupted(first: Seat, outcome: Interruption): Analysis {
  return { result: { first, winner: null, outcome, actions: null, defeats: null }, scenes: [] }
}

export function setupFor(match: Match, supply: CardSupply) {
  const deck = (seat: Seat) => resolveDeck(supply, match.decks[seat], match.restriction)
  const decks: [Deck, Deck] = [deck(0), deck(1)]
  const prepared = prepareDuel({ decks, seed: match.seed, separateRandom: true })
  if (prepared.kind !== '準備完了') throw new Error('デッキの準備に失敗しました')
  return { decks, first: prepared.first, initial: prepared.state }
}

export class AnswerLimit extends Error {}

// 行動の途中で回答者が交代しても、回答上限は両席の合計に適用する。
export function limitAnswers(match: Match, answered = 0) {
  let count = answered
  function limited(index: Seat): CpuPlayer {
    const cpu = CPU_PLAYERS[match.cpus[index]]
    if (!cpu) throw new Error('指定した CPU がありません')
    return {
      pickAction: cpu.pickAction,
      answer(view, random) {
        if (count >= match.maxAnswers) throw new AnswerLimit('1 手内の回答上限です')
        count++
        return cpu.answer(view, random)
      },
    }
  }
  return { cpus: [limited(0), limited(1)] as const, onStep() { count = 0 } }
}

function playRecorded(match: Match, decks: [Deck, Deck], confirm: (step: Step) => void): CpuDuelResult {
  const limited = limitAnswers(match)
  return playCpuDuel({
    seats: [{ cpu: limited.cpus[0], deck: decks[0] }, { cpu: limited.cpus[1], deck: decks[1] }],
    seed: match.seed, maxActions: match.maxActions, separateRandom: true,
    onStep(action, answers) {
      limited.onStep()
      confirm({ action, answers })
    },
  })
}

export function analyze(
  supply: CardSupply, match: Match, confirm: (step: Step) => void, saved?: RecordOfMatch,
): Analysis {
  const { decks, first, initial } = setupFor(match, supply)
  const viewer: Player = first === match.seat ? '先攻' : '後攻'
  const recorded: Step[] = []
  let played: CpuDuelResult | undefined
  if (!saved) {
    try {
      played = playRecorded(match, decks, (step) => {
        recorded.push(step)
        confirm(step)
      })
    } catch (error) {
      if (error instanceof AnswerLimit) return interrupted(first, '回答上限')
      throw error
    }
  }
  const steps = saved?.steps ?? recorded
  if (steps.length > match.maxActions || steps.some((step) => step.answers.length > match.maxAnswers)) {
    throw new Error('再生手順が上限を超えています')
  }
  const { state, scenes } = replaySteps(initial, steps, viewer)
  const previous = saved?.result.outcome
  if (previous === '例外' || previous === '回答上限' || previous === '時間切れ') {
    // 中断時に残った確定手だけを検査する。時間切れや例外そのものを再現する必要はない。
    return interrupted(first, previous)
  }
  const result = summarizeDuel(match, first, state, steps.length)
  if (played && (played.first !== first || played.actionsTaken !== steps.length ||
    (played.kind === '決着') !== !!state.result || (played.kind === '決着' && (played.winner ?? null) !== result.winner))) {
    throw new Error('CPU 対戦と再生の結果が一致しません')
  }
  return { result, scenes }
}

export function summarizeDuel(match: Match, first: Seat, state: DuelState, actions: number): Result {
  const end = state.result
  if (!end && actions !== match.maxActions) throw new Error('決着前に再生手順が途切れました')
  const viewer: Player = first === match.seat ? '先攻' : '後攻'
  const winner = end?.kind === '勝利' ? (end.winner === '先攻' ? first : first === 0 ? 1 : 0) : null
  return {
    first, winner, actions,
    outcome: !end ? '手数上限' : winner === null ? '引き分け' : winner === match.seat ? '勝ち' : '負け',
    defeats: end ? end.defeats.find((defeat) => defeat.player === viewer)?.conditions ?? [] : null,
  }
}

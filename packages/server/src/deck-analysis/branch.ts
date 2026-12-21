import { isDeepStrictEqual } from 'node:util'
import { applyWithAnswers, legalActions, perspectiveOf, randomFromSeed, splitRandom, toWire } from '@revolution/engine'
import type { CardId, ChoiceAnswer, DuelState, Player, WireChoice } from '@revolution/engine'
import type { CardSupply } from '../deck.js'
import { setupFor } from '../deck-evaluation/duel.js'
import type { Match } from '../deck-evaluation/input.js'
import type { Step } from '../deck-evaluation/scenes.js'
import type { Location } from './bundle.js'
import { rememberAtChoice } from './choice-shuffle.js'
import type { ChoiceShuffle } from './choice-shuffle.js'
import { rememberFaces, rememberPositions, sampleHiddenCards } from './hidden-cards.js'
import type { SearchOptions } from './library-search.js'

export interface BranchRequest {
  readonly match: Match
  readonly steps: readonly Step[]
  readonly location: Location
  readonly alternative: number
}

function visibleBoard(board: DuelState, viewer: Player) {
  return toWire(perspectiveOf(board, viewer))
}

function requireAnswer(choice: WireChoice, index: ChoiceAnswer | undefined) {
  if (index === '選ばない' && choice.mayDecline) return index
  if (typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < choice.candidates.length) return index
  throw new Error('選択への回答が候補にありません')
}

// 途中の盤面は再開点にはできない（ADR-0008）。回答者の交代をたどり、対象の回答の直前で止める。
function traceChoice(state: DuelState, step: Step, viewer: Player, target: number, known?: Set<CardId>) {
  const answers: ChoiceAnswer[] = []
  const observations = []
  const shuffles: ChoiceShuffle[] = []
  let before = state
  let index = 0
  for (;;) {
    const progress = applyWithAnswers(state, step.action, answers)
    if (progress.kind === '進んだ') throw new Error('指定した選択がありません')
    const { choice, board } = progress
    if (choice.player === viewer) {
      observations.push({ choice, board: visibleBoard(board, viewer) })
      if (known) {
        rememberPositions(known, viewer, before, board, progress.eventBreaks, { shuffles })
        before = board
        const visible = new Set<CardId>()
        rememberFaces(visible, board, viewer)
        // 山札から選ぶときに見えるのは中身だけで、並びは分からない（ADR-0042）。
        if (choice.purpose !== '山札から選ぶ') {
          for (const shown of choice.shown ?? []) visible.add(shown.instance.id)
        }
        for (const id of visible) rememberAtChoice(known, shuffles, id)
      }
      if (index++ === target) return { answers, observations, choice, shuffles }
    } else {
      observations.push({ player: choice.player, purpose: choice.purpose })
    }
    answers.push(requireAnswer(choice, step.answers[answers.length]))
  }
}

export function restoreBranch(supply: CardSupply, request: BranchRequest) {
  const { match, steps, location, alternative } = request
  const { first, initial } = setupFor(match, supply)
  const viewer: Player = first === match.seat ? '先攻' : '後攻'
  const known = new Set<CardId>()
  const searches: SearchOptions = new Map()
  const actionsTaken = location.step - 1
  const step = steps[actionsTaken]
  if (!step || actionsTaken >= match.maxActions) throw new Error('場面に対応する手がありません')
  let state = initial
  for (const prior of steps.slice(0, actionsTaken)) {
    const progress = applyWithAnswers(state, prior.action, prior.answers)
    if (progress.kind !== '進んだ') throw new Error('場面より前の回答が不足しています')
    rememberPositions(known, viewer, state, progress.state, progress.eventBreaks, { step: prior, searches })
    state = progress.state
  }
  if (state.result) throw new Error('既に決着した試合です')
  const actions = state.turn.priority === viewer ? legalActions(state) : undefined
  const position = { match, first, viewer, known, searches, state, actions, actionsTaken, view: visibleBoard(state, viewer) }
  const { action } = step
  if (location.choice === undefined) {
    const proposed = actions?.[alternative]
    if (!proposed || isDeepStrictEqual(action, proposed)) {
      throw new Error('本人が選べる別の行動ではありません')
    }
    return {
      ...position, original: { action, answers: [] }, proposed: { action: proposed, answers: [] },
      choiceIndex: undefined, observations: [], shuffles: [],
    }
  }
  const { answers, observations, choice, shuffles } = traceChoice(state, step, viewer, location.choice, known)
  const prior = requireAnswer(choice, step.answers[answers.length])
  const replacement = requireAnswer(choice, alternative === choice.candidates.length ? '選ばない' : alternative)
  if (prior === replacement) throw new Error('元の回答と同じです')
  return {
    ...position, choiceIndex: location.choice, observations, shuffles,
    original: { action, answers: [...answers, prior] },
    proposed: { action, answers: [...answers, replacement] },
  }
}

export type Branch = ReturnType<typeof restoreBranch>

export function sampleBranch(branch: Branch, seed: number) {
  const { known, searches, shuffles, viewer, original, proposed, choiceIndex } = branch
  const state = sampleHiddenCards(branch.state, viewer, known, splitRandom(randomFromSeed(seed)), searches, shuffles)
  const actions = legalActions(state)
  if (!isDeepStrictEqual(visibleBoard(state, viewer), branch.view) ||
    (branch.actions && !isDeepStrictEqual(branch.actions, actions)) ||
    ![original, proposed].every((step) => actions.some((action) => isDeepStrictEqual(action, step.action)))) {
    throw new Error('混ぜ直した盤面が本人の視点または合法手と一致しません')
  }
  if (choiceIndex !== undefined) {
    const { observations } = traceChoice(state, original, viewer, choiceIndex)
    if (!isDeepStrictEqual(observations, branch.observations)) {
      throw new Error('混ぜ直すと選択までに見える盤面または候補が変化します')
    }
  }
  return state
}

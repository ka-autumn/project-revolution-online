import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { describe, expect, it } from 'vitest'
import { continueCpuDuel, scoredCpu } from '@revolution/cpu'
import {
  applyWithAnswers, chooseAtMostOne, chooseAtMostOneFromLibrary, defineUnit, legalActions, letOpponentChooseFromMyHand,
  triggeredAbility,
} from '@revolution/engine'
import type { Player, Seat, WireChoice } from '@revolution/engine'
import type { CardSupply } from '../deck.js'
import { analyze, setupFor } from '../deck-evaluation/duel.js'
import type { Match } from '../deck-evaluation/input.js'
import type { Step } from '../deck-evaluation/scenes.js'
import { restoreBranch, sampleBranch } from './branch.js'
import { measureTrials, playPair, TrialInterrupted } from './trials.js'

// 総合ルール 第4部 第8章 2-3、ADR-0008・ADR-0042・ADR-0052
const pool = Object.fromEntries(Array.from({ length: 60 }, (_, index) => [
  String(index), defineUnit({
    name: `緑の鳥${index}`, level: 1, colors: ['緑'], bp: 2000, sp: 7000, moveIcon: ['上'],
    abilities: [triggeredAbility('登場した時', function* (duel) {
      yield* chooseAtMostOne(duel.allies())
      yield* letOpponentChooseFromMyHand(duel)
      yield* chooseAtMostOneFromLibrary(() => true)
      yield* chooseAtMostOne(duel.allies())
    })],
  }),
]))
const deck = { id: '緑', name: '鳥', cards: Object.keys(pool) }
const supply: CardSupply = { pool, presets: [], restrictions: [] }
const match: Match = {
  version: { code: '公開', supply: '供給' }, seed: 2, random: '用途別', seat: 0,
  decks: [deck, { ...deck, id: '相手' }], cpus: ['scored', 'scored'], maxActions: 60, maxAnswers: 256,
  timeoutMs: 30000, variant: '元', restriction: null,
}

// 異なる回答者を含む 1 手を原本から探す。番号は本人の回答だけに付く。
function example() {
  const steps: Step[] = []
  analyze(supply, match, (step) => steps.push(step))
  const { first, initial } = setupFor(match, supply)
  function request(viewer: Player, index: number) {
    const seat: Seat = viewer === '先攻' ? first : first === 0 ? 1 : 0
    return { match: { ...match, seat }, steps, location: { game: 'M000001', step: index + 1 } }
  }
  let state = initial
  let action
  for (const [index, step] of steps.entries()) {
    const actions = legalActions(state)
    if (!action && actions.length > 1) {
      const original = actions.findIndex((item) => isDeepStrictEqual(item, step.action))
      action = { request: request(state.turn.priority, index), actions, original }
    }
    const choices: WireChoice[] = []
    for (let i = 0; i < step.answers.length; i++) {
      const progress = applyWithAnswers(state, step.action, step.answers.slice(0, i))
      if (progress.kind !== '進んだ') choices.push(progress.choice)
    }
    const current = choices[0]
    if (action && current && choices.length === 4 && choices[1]?.player !== current.player &&
      choices[2]?.purpose === '山札から選ぶ') {
      function answer(at: number) {
        const choice = choices[at]
        if (!choice) throw new Error('選択がありません')
        const prior = step.answers[at]
        const alternative = prior === '選ばない' ? 0 : choice.candidates.length
        const ordinal = choices.slice(0, at).filter(({ player }) => player === choice.player).length
        const target = request(choice.player, index)
        return { ...target, location: { ...target.location, choice: ordinal }, alternative }
      }
      return { answer, step, action, index }
    }
    const progress = applyWithAnswers(state, step.action, step.answers)
    if (progress.kind !== '進んだ') throw new Error('原本が途切れています')
    state = progress.state
  }
  throw new Error('回答者が交代する手がありません')
}

describe('選んだ場面から CPU 同士の対戦を続ける', () => {
  const { answer, step, action, index } = example()

  it('行動を指定すると、回答は空から開始し、行動を CPU に選び直させない', () => {
    const { request, original, actions } = action
    const alternative = original === 0 ? 1 : 0
    const branch = restoreBranch(supply, { ...request, alternative })
    expect(branch.original).toEqual({ action: actions[original], answers: [] })
    expect(branch.proposed).toEqual({ action: actions[alternative], answers: [] })
    const sampled = sampleBranch(branch, 1)
    const cpu = { ...scoredCpu, pickAction() { throw new Error('行動の選び直し') } }
    const played: Step[] = []
    const result = continueCpuDuel({
      cpus: [cpu, cpu], first: branch.first, state: sampled,
      actionsTaken: branch.actionsTaken, maxActions: request.location.step,
      opening: branch.proposed, random: sampled.random,
      onStep(action, answers) { played.push({ action, answers }) },
    })
    expect(result.actionsTaken).toBe(request.location.step)
    expect(played.map(({ action }) => action)).toEqual([branch.proposed.action])
  })

  it.each([0, 1, 2, 3])('回答者が交代する途中で回答 %i を変更し、前の回答だけを維持する', (at) => {
    const request = answer(at)
    const branch = restoreBranch(supply, request)
    expect(branch.original).toEqual({ action: step.action, answers: step.answers.slice(0, at + 1) })
    expect(branch.proposed.answers.slice(0, -1)).toEqual(step.answers.slice(0, at))
    expect(branch.proposed.answers[at]).not.toEqual(step.answers[at])
    const trial = playPair(branch, 1)
    expect(playPair(restoreBranch(supply, { ...request, steps: request.steps.slice(0, index + 1) }), 1)).toEqual(trial)
    expect(playPair(branch, 2).layout).not.toEqual(trial.layout)
    expect(trial.before.actions).toBeGreaterThan(index)
    expect(trial.after.actions).toBeGreaterThan(index)
  })

  it('指定した回答の後は CPU が答え、最初の手では既に指定した分も回答上限に含める', () => {
    const request = answer(1)
    const branch = restoreBranch(supply, { ...request, match: { ...request.match, maxAnswers: 2 } })
    const trial = playPair(branch, 3)
    expect([trial.before.outcome, trial.after.outcome]).toEqual(['回答上限', '回答上限'])
  })

  it('元の手と同じ、または候補にない行動・回答では再開しない', () => {
    const { request, original } = action
    expect(() => restoreBranch(supply, { ...request, alternative: original })).toThrow('別の行動')
    expect(() => restoreBranch(supply, { ...request, alternative: 10000 })).toThrow('別の行動')
    expect(() => restoreBranch(supply, { ...answer(1), alternative: 10000 })).toThrow('候補')
    expect(() => restoreBranch(supply, { ...answer(1), location: { ...answer(1).location, choice: 99 } })).toThrow('選択')
  })

  it('試行が途切れたときは勝率を返さず、保存先のエラーも手筋の除外と区別する', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'trial-worker-'))
    try {
      const worker = join(dir, 'trial.cjs')
      const branch = answer(1)
      const request = { branch, trials: 2 }
      const pair = playPair(restoreBranch(supply, branch), 1)
      const file = join(dir, 'partial.jsonl')
      writeFileSync(worker, `require('node:worker_threads').parentPort.postMessage(${JSON.stringify(pair)})`)
      await expect(measureTrials(request, file, worker)).rejects.toThrow('途中で終了')
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(pair)
      await expect(measureTrials(request, file, worker)).rejects.toMatchObject({ code: 'EEXIST' })
      writeFileSync(worker, `require('node:worker_threads').parentPort.postMessage({ error: '候補が一致しません' })`)
      await expect(measureTrials(request, join(dir, 'failed.jsonl'), worker)).rejects.toThrow(TrialInterrupted)
      writeFileSync(worker, 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0)')
      const short = { ...branch, match: { ...branch.match, timeoutMs: 100 } }
      await expect(measureTrials({ ...request, branch: short }, join(dir, 'timeout.jsonl'), worker))
        .rejects.toThrow('時間切れ')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

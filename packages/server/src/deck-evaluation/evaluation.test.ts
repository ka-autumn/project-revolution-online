import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { chooseAtMostOne, defineUnit, triggeredAbility } from '@revolution/engine'
import type { CardSupply } from '../deck.js'
import { recordsFrom } from './command.js'
import { analyze, interrupted, setupFor } from './duel.js'
import type { Result } from './duel.js'
import { readOptions, resolveDeck } from './input.js'
import type { Match } from './input.js'
import type { Step } from './scenes.js'
import { summarize, tally } from './summary.js'
import type { Finished } from './summary.js'
import { MatchWorker } from './worker.js'

const version = { code: '公開側の版', supply: '供給側の版' }
const pool = Object.fromEntries(Array.from({ length: 61 }, (_, i) => [
  String(i), defineUnit({
    name: `青い鳥${i}`, level: 1, colors: ['青'], bp: 2000, sp: 7000, moveIcon: ['上'],
    abilities: [triggeredAbility('登場した時', function* (duel) {
      yield* chooseAtMostOne(duel.allies())
      yield* chooseAtMostOne(duel.allies())
    })],
  }),
]))
const keys = Object.keys(pool)
const original = { id: 'a', name: '元のデッキ', cards: keys.slice(0, 60) }
const after = { id: 'b', name: '追加したデッキ', cards: keys }
const opponent = { id: 'x', name: '相手のデッキ', cards: [...original.cards].reverse() }
const supply: CardSupply = { pool, presets: [original, after, opponent], restrictions: [] }
const args = ['--deck', 'a', '--opponent', 'x', '--seeds', '2']

function matches(extra: string[] = [], source = supply) {
  const options = readOptions([...args, ...extra], source, version)
  if (options.kind !== '評価') throw new Error('評価の指定が必要です')
  return [...options.matches]
}

function firstMatch(): Match {
  const [match] = matches()
  if (!match) throw new Error('試合がありません')
  return match
}

describe('評価前の検査と試合の組み合わせ', () => {
  it('JSON の順序と枚数を保ち、両方の CPU をデッキに対応させる。同じ相手の再指定は重複しない', () => {
    const dir = mkdtempSync(join(tmpdir(), 'deck-input-'))
    try {
      const file = join(dir, '変更後.json')
      writeFileSync(file, JSON.stringify(after))
      const games = matches(['--after', file, '--cpu', 'random', '--opponent', 'x'])
      expect(games.map(({ seed, seat, decks, cpus }) => [seed, seat, decks, cpus])).toEqual([
        [2, 0, [original, opponent], ['random', 'scored']],
        [2, 0, [after, opponent], ['random', 'scored']],
        [2, 1, [opponent, original], ['scored', 'random']],
        [2, 1, [opponent, after], ['scored', 'random']],
      ])
      expect(new Set(games.map((game) => setupFor(game, supply).first)).size).toBe(1)
      writeFileSync(file, JSON.stringify({ ...after, cards: [3] }))
      expect(() => matches(['--opponent', file])).toThrow('カードキーの配列')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  // 総合ルール 第3部 第1章 3-1、フロアルール Version 1.12 第2部 第1章 1-1
  it('未知のキーを先に拒否し、構築戦と選択した禁止／制限リストを適用する', () => {
    for (const key of ['未知', 'constructor', '__proto__']) {
      expect(() => resolveDeck(supply, { ...original, cards: [key] }, null)).toThrow('未知のカードキー')
    }
    expect(() => resolveDeck(supply, { ...original, cards: [] }, null)).toThrow('枚数不足')
    const lists: CardSupply = {
      ...supply, restrictions: [
        { id: '禁止', name: '禁止', limits: { 青い鳥60: 0 } },
        { id: '制限', name: '制限', limits: { 青い鳥60: 1 } },
      ],
    }
    expect(() => matches(['--opponent', 'b'], lists)).toThrow('禁止／制限の入れすぎ')
    expect(matches(['--after', 'b', '--restriction', '制限'], lists)).toHaveLength(4)
    expect(() => matches(['--restriction', 'その他'], lists)).toThrow('未知の禁止／制限リスト')
  })

  it('空の相手、未知の CPU、無効な範囲、上限を拒否する', () => {
    expect(() => readOptions(['--deck', 'a'], supply, version)).toThrow('--opponent')
    expect(() => matches(['--cpu', 'constructor'])).toThrow('未知の CPU')
    for (const range of ['4..1', '-1', '4294967296', '', '1..2.5']) {
      expect(() => readOptions(['--deck', 'a', '--opponent', 'x', `--seeds=${range}`], supply, version)).toThrow()
    }
    expect(() => matches(['--max-answers', '0'])).toThrow('--max-answers')
    expect(() => matches(['--timeout-ms', '2147483648'])).toThrow('--timeout-ms')
  })
})

describe('デッキごとの集計', () => {
  const win: Result = { first: 0, winner: 0, outcome: '勝ち', defeats: [], actions: 50 }
  const loss: Result = { first: 0, winner: 1, outcome: '負け', defeats: ['スマッシュ', '山札'], actions: 60 }
  const draw: Result = { first: 0, winner: null, outcome: '引き分け', defeats: ['スマッシュ'], actions: 55 }
  const limit: Result = { first: 0, winner: null, outcome: '手数上限', defeats: null, actions: 100 }

  it('勝敗がなければ勝率と区間は未算出。欠測の手数を中央値に入れない', () => {
    const errors = [interrupted(0, '例外').result, interrupted(0, '時間切れ').result, interrupted(0, '回答上限').result]
    expect(tally(errors)).toMatchObject({
      total: 3, decided: 0, exceptions: 1, timeouts: 1, answerLimit: 1, medianActions: null, winRate: null, wilson95: null,
    })
    expect(tally([...errors, draw, limit])).toMatchObject({ draws: 1, actionLimit: 1, winRate: null, medianActions: 77.5 })
    const result = tally([...errors, win, win, win, loss, draw, limit])
    expect(result).toMatchObject({ decided: 4, winRate: 0.75, medianActions: 52.5, defeats: { スマッシュ: 1, 山札: 1 } })
    expect(result.wilson95?.lower).toBeCloseTo(0.3006, 4)
    expect(result.wilson95?.upper).toBeCloseTo(0.9544, 4)
    expect(tally([{ ...loss, defeats: null }]).defeats).toBeNull()
  })

  it('同じ条件の勝敗逆転だけを抽出し、勝ち例は逆転した対、次に同じ席と先後から選ぶ', () => {
    const match = firstMatch()
    function game(id: string, seed: number, result: Result, changed = false): Finished {
      return {
        id, result, scenes: [],
        match: { ...match, seed, variant: changed ? '差し替え後' : '元', decks: [changed ? after : original, opponent] },
      }
    }
    const { summary } = summarize([
      game('A', 1, loss), game('B', 1, win, true),
      game('C', 2, win), game('D', 2, draw, true),
      game('E', 3, loss), game('F', 3, limit, true),
      game('G', 4, { ...loss, first: 1 }),
    ])
    expect(summary.pairs).toHaveLength(3)
    expect(summary.reversals).toEqual([{ opponent: 'x', seat: 0, position: '先攻',
      before: { id: 'A', outcome: '負け' }, after: { id: 'B', outcome: '勝ち' } }])
    expect(summary.examples).toEqual([{ loss: 'A', win: 'B' }, { loss: 'E', win: 'C' }, { loss: 'G', win: null }])
    expect(summary.rows[0]).toMatchObject({ total: 4, wins: 1, losses: 3 })
    expect(JSON.stringify(summary)).not.toMatch(/"seed"|"steps"|"cards"|公開側の版|供給側の版/u)
  })
})

describe('対戦の記録と中断', () => {
  it('同一条件の再試行を再集計せず、別の版や CPU、同じ ID で並びが異なるデッキを混ぜない', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'deck-replay-'))
    const file = join(dir, 'replays.jsonl')
    try {
      const match = firstMatch()
      const line = (game: Match) => JSON.stringify({ match: game, steps: [], result: interrupted(0, '例外').result })
      async function read(second: Match) {
        writeFileSync(file, [line(match), line(second)].join('\n'))
        const games = []
        for await (const request of recordsFrom(file, version)) games.push(request.match)
        return games
      }
      await expect(read(match)).resolves.toEqual([match])
      await expect(read({ ...match, seed: 3 })).resolves.toHaveLength(2)
      await expect(read({ ...match, version: { ...version, supply: '別の版' } })).rejects.toThrow('版が異なります')
      await expect(read({ ...match, cpus: ['random', 'scored'] })).rejects.toThrow('条件が異なります')
      await expect(read({ ...match, decks: [{ ...original, cards: opponent.cards }, opponent] })).rejects.toThrow('条件が異なります')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('同じ入力から同じ行動と回答が確定し、保存した手順だけで決着と候補を再現できる', () => {
    const match = firstMatch()
    const play = () => {
      const steps: Step[] = []
      const analysis = analyze(supply, match, (step) => steps.push(step))
      return { steps, analysis }
    }
    const first = play()
    const { result, scenes } = first.analysis
    expect(result.outcome).toMatch(/勝ち|負け/u)
    expect(first.steps).toHaveLength(result.actions ?? 0)
    expect(first.steps.some((step) => step.answers.length > 0)).toBe(true)
    expect(scenes.length).toBeGreaterThan(0)
    expect(play()).toEqual(first)
    const saved = JSON.parse(JSON.stringify({ match, steps: first.steps, result }))
    const replayed = analyze(supply, match, () => { throw new Error('再生中に CPU が手を選びました') }, saved)
    expect(JSON.stringify(replayed)).toEqual(JSON.stringify(first.analysis))
    expect(() => analyze(supply, match, () => {}, { ...saved, steps: first.steps.slice(0, -1) })).toThrow('途切れ')
  })

  it('手数上限と回答上限を区別し、未確定の手は保存しない', () => {
    const steps: Step[] = []
    const match = firstMatch()
    const limit = analyze(supply, { ...match, maxActions: 2 }, (step) => steps.push(step))
    expect(limit.result).toMatchObject({ outcome: '手数上限', actions: 2, winner: null, defeats: null })
    expect(steps).toHaveLength(2)
    // 登場した時の能力が 2 回続けて選択を求める（総合ルール 第4部 第8章 2-3）。
    const confirmed: Step[] = []
    const interruptedGame = analyze(supply, { ...match, maxAnswers: 1 }, (step) => confirmed.push(step))
    expect(interruptedGame.result.outcome).toBe('回答上限')
    expect(confirmed.length).toBeGreaterThan(0)
    expect(confirmed.every(({ answers }) => answers.length <= 1)).toBe(true)
    const saved = { match: { ...match, maxAnswers: 1 }, steps: confirmed, result: interruptedGame.result }
    expect(analyze(supply, saved.match, () => {}, saved)).toEqual(interruptedGame)
  })

  it('同期処理が停止した場合もその試合で打ち切り、次の試合を処理できる', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'deck-worker-'))
    const file = join(dir, 'worker.cjs')
    const worker = new MatchWorker(file)
    try {
      writeFileSync(file, `
        const { parentPort } = require('node:worker_threads')
        parentPort.on('message', ({ match }) => {
          if (match.seed === 2) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0)
          else parentPort.postMessage({
            kind: '終了',
            analysis: { result: { first: 0, winner: null, outcome: '手数上限', actions: 1, defeats: null }, scenes: [] }
          })
        })
      `)
      const match = firstMatch()
      const timeout = await worker.run(supply, { match: { ...match, timeoutMs: 250 } })
      expect(timeout.record.result.outcome).toBe('時間切れ')
      const next = await worker.run(supply, { match: { ...match, seed: 3 } })
      expect(next.record.result.outcome).toBe('手数上限')
    } finally {
      await worker.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

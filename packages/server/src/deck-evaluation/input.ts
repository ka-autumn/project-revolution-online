import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { CPU_PLAYERS } from '@revolution/cpu'
import { checkCardLimits, checkConstructedDeck } from '@revolution/engine'
import type { Deck, Seat } from '@revolution/engine'
import type { CardSupply, PresetDeck } from '../deck.js'

export interface Version {
  readonly code: string
  readonly supply: string | null
}

/** 試合の再生に必要な条件。デッキと CPU は先後順ではなく席順で保存する。 */
export interface Match {
  readonly version: Version
  readonly random: '用途別'
  readonly seed: number
  readonly seat: Seat
  readonly variant: '元' | '差し替え後'
  readonly decks: readonly [PresetDeck, PresetDeck]
  readonly cpus: readonly [string, string]
  readonly restriction: string | null
  readonly maxActions: number
  readonly maxAnswers: number
  readonly timeoutMs: number
}

export function resolveDeck(supply: CardSupply, deck: PresetDeck, restriction: string | null): Deck {
  const cards = deck.cards.map((key) => {
    const card = supply.pool[key]
    if (!Object.hasOwn(supply.pool, key) || card === undefined) throw new Error(`${deck.id}: 未知のカードキー ${key}`)
    return card
  })
  const list = supply.restrictions.find((item) => item.id === restriction)
  if (restriction !== null && !list) throw new Error(`未知の禁止／制限リスト: ${restriction}`)
  const violations = [...checkConstructedDeck(cards), ...(list ? checkCardLimits(cards, list.limits) : [])]
  if (violations.length > 0) throw new Error(`${deck.id}: ${JSON.stringify(violations)}`)
  return cards
}

export function isDeck(deck: unknown): deck is PresetDeck {
  return typeof deck === 'object' && deck !== null &&
    'id' in deck && typeof deck.id === 'string' && deck.id.trim() !== '' &&
    'name' in deck && typeof deck.name === 'string' && deck.name.trim() !== '' &&
    'cards' in deck && Array.isArray(deck.cards) && deck.cards.every((key) => typeof key === 'string')
}

function deckFrom(supply: CardSupply, ref: string): PresetDeck {
  const preset = supply.presets.find((item) => item.id === ref)
  if (preset) return preset
  if (!ref.endsWith('.json')) throw new Error(`未知の既製デッキ: ${ref}`)
  const deck: unknown = JSON.parse(readFileSync(ref, 'utf8').replace(/^\uFEFF/u, ''))
  if (!isDeck(deck)) throw new Error(`${ref}: id、name、カードキーの配列 cards が必要です`)
  return { id: deck.id, name: deck.name, cards: deck.cards }
}

function positive(name: string, value: string): number {
  const n = Number(value)
  if (!/^\d+$/u.test(value) || !Number.isSafeInteger(n) || n < 1) throw new Error(`--${name} には正の整数が必要です`)
  return n
}

export function parseSeeds(range: string): [number, number] {
  const match = /^(\d+)(?:\.\.(\d+))?$/u.exec(range)
  const start = Number(match?.[1])
  const end = Number(match?.[2] ?? start)
  // randomFromSeed は 32 ビットで扱う。同じ列を別のシードとして集計しない。
  if (!match || end < start || end > 0xffffffff) throw new Error('--seeds は 0〜4294967295 の範囲で指定してください（例 1..100）')
  return [start, end]
}

export function readOptions(argv: string[], supply: CardSupply, version: Version) {
  const { values } = parseArgs({
    args: argv,
    options: {
      decks: { type: 'string' },
      deck: { type: 'string' },
      after: { type: 'string' },
      opponent: { type: 'string', multiple: true },
      seeds: { type: 'string' },
      cpu: { type: 'string' },
      'opponent-cpu': { type: 'string' },
      'max-actions': { type: 'string' },
      'max-answers': { type: 'string' },
      'timeout-ms': { type: 'string' },
      restriction: { type: 'string' },
      replay: { type: 'string' },
    },
  })
  if (values.replay !== undefined) {
    if (!values.replay || Object.keys(values).some((key) => key !== 'replay' && key !== 'decks')) {
      throw new Error('再生時は --decks と --replay にファイルを指定してください')
    }
    return { kind: '再生', file: values.replay } as const
  }
  if (!values.deck || !values.opponent?.length) throw new Error('--deck と --opponent が必要です')
  const original = deckFrom(supply, values.deck)
  const after = values.after === undefined ? undefined : deckFrom(supply, values.after)
  const opponents = values.opponent.map((ref) => deckFrom(supply, ref))
  const restriction = values.restriction ?? supply.restrictions[0]?.id ?? null
  const cpu = values.cpu ?? 'scored'
  const opponentCpu = values['opponent-cpu'] ?? 'scored'
  for (const name of [cpu, opponentCpu]) {
    if (!Object.hasOwn(CPU_PLAYERS, name)) throw new Error(`未知の CPU: ${name}`)
  }
  const range = parseSeeds(values.seeds ?? '1..100')
  const maxActions = positive('max-actions', values['max-actions'] ?? '5000')
  const maxAnswers = positive('max-answers', values['max-answers'] ?? '256')
  const timeoutMs = positive('timeout-ms', values['timeout-ms'] ?? '30000')
  if (timeoutMs > 0x7fffffff) throw new Error('--timeout-ms がタイマーの上限を超えています')

  // 末尾の相手だけが規定違反でも、最初の試合を始める前に断る。
  const matches = scheduleMatches(supply, {
    version, restriction, cpu, opponentCpu, maxActions, maxAnswers, timeoutMs, range, original, after, opponents,
  })
  return { kind: '評価', matches } as const
}

interface Evaluation {
  readonly version: Version
  readonly restriction: string | null
  readonly cpu: string
  readonly opponentCpu: string
  readonly maxActions: number
  readonly maxAnswers: number
  readonly timeoutMs: number
  readonly range: [number, number]
  readonly original: PresetDeck
  readonly after?: PresetDeck
  readonly opponents: readonly PresetDeck[]
}

export function scheduleMatches(supply: CardSupply, evaluation: Evaluation): Generator<Match> {
  const { version, restriction, cpu, opponentCpu, maxActions, maxAnswers, timeoutMs,
    range: [start, end], original, after, opponents } = evaluation
  const targets = after ? [original, after] : [original]
  for (const deck of [...targets, ...opponents]) resolveDeck(supply, deck, restriction)
  const unique = new Map<string, PresetDeck>()
  for (const opponent of opponents) {
    const previous = unique.get(opponent.id)
    if (previous && JSON.stringify(previous.cards) !== JSON.stringify(opponent.cards)) {
      throw new Error(`相手のデッキ ID が重複しています: ${opponent.id}`)
    }
    unique.set(opponent.id, opponent)
  }

  function* matches(): Generator<Match> {
    for (const opponent of unique.values()) {
      for (let seed = start; seed <= end; seed++) {
        // 先攻の席はシードごとに一定。CPU は使うデッキと一緒に席を移る。
        for (const seat of [0, 1] as const) {
          for (const [index, deck] of targets.entries()) {
            yield {
              version, random: '用途別', seed, seat, restriction, maxActions, maxAnswers, timeoutMs,
              variant: index === 0 ? '元' : '差し替え後',
              decks: seat === 0 ? [deck, opponent] : [opponent, deck],
              cpus: seat === 0 ? [cpu, opponentCpu] : [opponentCpu, cpu],
            }
          }
        }
      }
    }
  }
  return matches()
}

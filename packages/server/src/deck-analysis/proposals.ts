import type { CardSupply, PresetDeck } from '../deck.js'
import { resolveDeck } from '../deck-evaluation/input.js'
import type { Bundle, Decision } from './bundle.js'
import { isProposal } from './schema.js'
import type { DeckProposal, PlayProposal } from './schema.js'

export type Accepted =
  | { kind: 'deck'; proposal: DeckProposal; after: PresetDeck }
  | { kind: 'play'; proposal: PlayProposal; decision: Decision; alternative: number }

export type Review = Accepted | { kind: '除外'; reason: string }

function substituteCards(supply: CardSupply, bundle: Bundle, proposal: DeckProposal): PresetDeck {
  const { original, keys } = bundle
  const deck = original.decks[original.seat]
  for (const key of [...proposal.out, ...proposal.in]) {
    if (!Object.hasOwn(supply.pool, key)) throw new Error(`未知のカードキー ${key}`)
  }
  for (const key of proposal.in) {
    if (!keys.includes(key)) throw new Error(`候補の範囲外のカードキー ${key}`)
  }
  // 末尾に並べ直すと、同じ枚数の差し替えでも無関係なカードの初手が変化する（ADR-0085）。
  const slots: (string | undefined)[] = [...deck.cards]
  const positions = proposal.out.map((key) => {
    const position = slots.indexOf(key)
    if (position < 0) throw new Error(`元のデッキに外せる ${key} がありません`)
    slots[position] = undefined
    return position
  })
  proposal.in.forEach((key, index) => {
    slots[positions[index] ?? slots.length] = key
  })
  const cards = slots.filter((key) => key !== undefined)
  const removed = [...proposal.out].sort()
  if (removed.length === proposal.in.length && [...proposal.in].sort().every((key, i) => key === removed[i])) {
    throw new Error('入れ替え前後の構成が同じです')
  }
  const after = { ...deck, cards }
  resolveDeck(supply, after, original.restriction)
  return after
}

export function reviewProposals(supply: CardSupply, bundle: Bundle, input: unknown): Review[] {
  if (!Array.isArray(input)) return [{ kind: '除外', reason: '書式違反。提案は JSON 配列で指定してください' }]
  const decisions = new Map(bundle.decisions.map((decision) => [decision.scene.scene_id, decision]))
  function findDecision(id: string) {
    const decision = decisions.get(id)
    if (!decision) throw new Error(`束にない場面番号 ${id}`)
    return decision
  }

  return input.map((proposal: unknown): Review => {
    try {
      if (!isProposal(proposal)) throw new Error('書式違反。proposal.schema.json と項目・値が一致しません')
      if (proposal.kind === 'deck') {
        for (const id of proposal.evidence_scene_ids) findDecision(id)
        return { kind: 'deck', proposal, after: substituteCards(supply, bundle, proposal) }
      }
      const decision = findDecision(proposal.scene_id)
      const { candidates, selected } = decision.scene
      const alternative = candidates.indexOf(proposal.instead)
      if (alternative < 0 || selected === null) throw new Error('その場面の合法手・回答の候補にありません')
      if (selected === proposal.instead) throw new Error('元の手と同じです')
      return { kind: 'play', proposal, decision, alternative }
    } catch (error) {
      return { kind: '除外', reason: error instanceof Error ? error.message : '提案を検査できません' }
    }
  })
}

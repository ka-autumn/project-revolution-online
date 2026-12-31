import { describe, expect, it } from 'vitest'
// 山札と手札を組み立てるためだけに使う。engine の中からゾーンを差し替えるための関数であり、
// 公開する API ではない（`battle.test.ts` と同じ）。
import { putInZone } from './duel.js'
import {
  PLAYERS,
  applyWithAnswers,
  cardsIn,
  cardsOn,
  defineUnit,
  discardFromHandOrDestroySelf,
  emptyDuelState,
  instantiate,
  passPriority,
  putOnSquare,
  triggeredAbility,
} from './index.js'
import type { ChoiceAnswer, Chooser, DuelState, LegalAction, Square, WireChoice } from './index.js'

/**
 * 選ばない時に失うものがある選択（ADR-0089）。
 *
 * 「手札を 1 枚選び、捨ててよい。そうしないなら、このカードを捨札に置く」の形で、選ばないと何を失うかを
 * 選択の要求に含める。カードはどれも架空のものである（ADR-0002）。
 */

const chooseFirst: Chooser = (candidates) => candidates[0]

const vanilla = defineUnit({ name: 'テスト・バニラ', level: 1, colors: ['赤'], bp: 3000, sp: 1000 })

const paying = defineUnit({
  name: 'テスト・手札で残る',
  level: 1,
  colors: ['赤'],
  bp: 3000,
  sp: 1000,
  abilities: [triggeredAbility('このカードが参加したバトルの始め', discardFromHandOrDestroySelf)],
})

const square: Square = { row: 0, column: 1 }
const PASS: LegalAction = { kind: '優先権を放棄する' }

/**
 * 先攻の「手札で残る」が攻撃して、能力がバンクに入ったところ。先攻の手札は `手札A` の 1 枚である。
 */
function battled(): DuelState {
  const stocked = PLAYERS.reduce(
    (state, player) =>
      putInZone(
        state,
        player,
        '山札',
        Array.from({ length: 10 }, (_, index) =>
          instantiate({ id: `${player}の山札${index}`, card: vanilla, owner: player }),
        ),
      ),
    emptyDuelState(),
  )
  const withHand = putInZone(stocked, '先攻', '手札', [instantiate({ id: '手札A', card: vanilla, owner: '先攻' })])
  const attacked = putOnSquare(withHand, square, instantiate({ id: '攻撃された', card: vanilla, owner: '後攻' }))
  const attacking = putOnSquare(attacked, square, instantiate({ id: '本人', card: paying, owner: '先攻' }))

  return passPriority(attacking, chooseFirst)
}

/** 能力の解決より前に、本人がスクエアを離れた盤面。 */
function withoutSelf(state: DuelState): DuelState {
  return { ...state, squares: state.squares.map((cards) => cards.filter((each) => each.id !== '本人')) }
}

/** 能力が手札を選ばせるところまで進めた盤面と、その選択の要求。 */
function asked(state: DuelState): { readonly state: DuelState; readonly choice: WireChoice } {
  let current = state
  for (let steps = 0; steps < 10; steps += 1) {
    const progress = applyWithAnswers(current, PASS, [])
    if (progress.kind === '選んでほしい') return { state: current, choice: progress.choice }
    current = progress.state
  }
  throw new Error('選択が届かなかった')
}

function answered(state: DuelState, answer: ChoiceAnswer): DuelState {
  const progress = applyWithAnswers(asked(state).state, PASS, [answer])
  if (progress.kind !== '進んだ') throw new Error(`進んだはずだった: ${progress.kind}`)
  return progress.state
}

const isOnSquare = (state: DuelState) => cardsOn(state, square).some((each) => each.id === '本人')
const idsIn = (state: DuelState, zone: '手札' | '捨札') => cardsIn(state, '先攻', zone).map((card) => card.id)

// 総合ルール 第1部 第1章 3、第4部 第8章 2-3（ADR-0089）
describe('discardFromHandOrDestroySelf', () => {
  it('本人がスクエアにいる時は、選ばないと失うものを選択の要求に含める', () => {
    const { choice } = asked(battled())

    expect([choice.player, choice.mayDecline, choice.purpose]).toEqual(['先攻', true, '効果の対象'])
    expect(choice.declineConsequence).toBe('手札を捨てないなら自身を捨札に置く')
  })

  it('本人が解決より前にスクエアを離れていた時は、含めない', () => {
    const { choice } = asked(withoutSelf(battled()))

    expect(choice.mayDecline).toBe(true)
    expect(choice).not.toHaveProperty('declineConsequence')
  })

  it('手札を選ぶと捨てて、本人はスクエアに残る', () => {
    const after = answered(battled(), 0)

    expect(idsIn(after, '手札')).toEqual([])
    expect(idsIn(after, '捨札')).toEqual(['手札A'])
    expect(isOnSquare(after)).toBe(true)
  })

  it('選ばないと、本人を捨札に置き、手札は残る', () => {
    const after = answered(battled(), '選ばない')

    expect(idsIn(after, '手札')).toEqual(['手札A'])
    expect(idsIn(after, '捨札')).toEqual(['本人'])
    expect(isOnSquare(after)).toBe(false)
  })
})

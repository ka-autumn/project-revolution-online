import { describe, expect, it } from 'vitest'
// 盤面を組み立てるためだけに `putInZone` を使う。engine の中からゾーンを差し替えるための
// 関数であり、公開する API ではない。
import { putInZone } from './duel.js'
import { continuousData } from './continuous.js'
import {
  PLAYERS,
  abilityGranting,
  cardsOn,
  createContinuousEffect,
  defineUnit,
  emptyDuelState,
  grantedMovePreventingAbility,
  granting,
  instantiate,
  legalActions,
  passPriority,
  pep,
  perspectiveOf,
  putOnSquare,
  resolveEffect,
  toWire,
} from './index.js'
import type {
  CardId,
  Chooser,
  DuelState,
  Effect,
  GrantableAbility,
  Player,
  ResolutionVia,
  Square,
  UnitCard,
} from './index.js'

// 総合ルール 第4部 第12章 3・5-2 の(2)、第5部 第8章 2（ADR-0088）。与えられる能力の「元気」と、移動を妨げる
// 常在型能力。カードはすべてテスト用の架空のもの。

const chooseFirst: Chooser = (candidates) => candidates[0]
const VIA: ResolutionVia = '誘発'

const plain = defineUnit({
  name: 'テスト・ユニット',
  level: 1,
  colors: ['赤'],
  bp: 1000,
  sp: 1000,
  moveIcon: ['上', '下', '左', '右'],
})

/** 「元気」が書かれたユニット。 */
const lively = defineUnit({
  name: 'テスト・元気ユニット',
  level: 1,
  colors: ['赤'],
  bp: 1000,
  sp: 1000,
  abilities: [pep],
})

/** 敵エリア（後攻から見れば先攻の味方エリア）へ移動できなくする、与える能力。 */
const stayOut = grantedMovePreventingAbility('テスト・敵エリアに移動できない。', (duel, occasion) => {
  const self = duel.self()
  const enemyRow = duel.controller === '先攻' ? 2 : 0
  return self !== undefined && self.id === occasion.unit.id && occasion.destination.row === enemyRow
})

const centerSquare: Square = { row: 1, column: 1 }
const otherSquare: Square = { row: 0, column: 0 }

const unit = (id: CardId, card: UnitCard, owner: Player = '先攻') => instantiate({ id, card, owner })

function stocked(): DuelState {
  return PLAYERS.reduce(
    (state, player) =>
      putInZone(state, player, '山札', Array.from({ length: 10 }, (_, index) => unit(`${player}の山札${index}`, plain, player))),
    emptyDuelState(),
  )
}

/** 先攻が行動できる、第 1 ターンのメインフェイズの盤面。 */
function mainPhase(): DuelState {
  let state = stocked()
  while (state.turn.phase !== 'メインフェイズ') state = passPriority(state, chooseFirst)
  return passPriority(state, chooseFirst)
}

const resolved = (state: DuelState, effect: Effect): DuelState =>
  resolveEffect(state, effect, { controller: '先攻', via: VIA, chooser: chooseFirst })

/** 味方全員に、ターンの終わりまで、その能力を与える効果。 */
const grantToAllies = (ability: GrantableAbility): Effect =>
  function* (duel) {
    yield* createContinuousEffect('ターンの終わりまで', ...duel.allies().map((ally) => granting(ally, ability)))
  }

/** バトルが終わるまで、両方のプレイヤーが優先権を放棄し続ける。 */
function afterBattle(state: DuelState): DuelState {
  let current = passPriority(state, chooseFirst)
  for (let step = 0; step < 40 && current.battles.length > 0; step++) current = passPriority(current, chooseFirst)
  if (current.battles.length > 0) throw new Error('バトルが終わらない')

  return current
}

/** 中央の攻撃されたユニットのスクエアに、攻撃するユニットを置いて、バトルが終わった後のスクエアの識別子。 */
const survivorsOfBattle = (state: DuelState, attacker: UnitCard = plain): readonly CardId[] =>
  cardsOn(afterBattle(putOnSquare(state, centerSquare, unit('攻撃した', attacker, '後攻'))), centerSquare).map((card) => card.id)

/** 攻撃されるユニットが、中央に 1 枚ある盤面。 */
const facing = (card: UnitCard = plain) => putOnSquare(mainPhase(), centerSquare, unit('攻撃された', card))

describe('与えられた「元気」', () => {
  it('与えられていなければ、同じステップで与え合って、両方が捨札に置かれる', () => {
    expect(survivorsOfBattle(facing())).toEqual([])
  })

  it('与えられたユニットは、第１ダメージステップにダメージを与える', () => {
    expect(survivorsOfBattle(resolved(facing(), grantToAllies(pep)))).toEqual(['攻撃された'])
  })

  it('両方が「元気」を持てば、同じステップで与え合う。与えられた分も書かれた分も同じである', () => {
    expect(survivorsOfBattle(resolved(facing(), grantToAllies(pep)), lively)).toEqual([])
    expect(survivorsOfBattle(facing(lively), lively)).toEqual([])
  })

  it('書かれた「元気」を持つユニットに与えても、書かれた「元気」だけの時と同じになる', () => {
    expect(survivorsOfBattle(resolved(facing(lively), grantToAllies(pep)))).toEqual(survivorsOfBattle(facing(lively)))
  })

  it('視点のデータには、書かれていない分だけが、与えられたキーワード能力として含まれる', () => {
    const board = putOnSquare(facing(), otherSquare, unit('書かれた元気', lively))
    const { effective } = perspectiveOf(resolved(board, grantToAllies(pep)), '後攻')

    expect(effective.find((each) => each.card === '攻撃された')?.grantedKeywords).toEqual(['元気'])
    expect(effective.find((each) => each.card === '書かれた元気')?.grantedKeywords ?? []).toEqual([])
  })

  // 総合ルール 第4部 第12章 4-1。
  it('常在型能力が与えた「元気」は、与える側がスクエアを離れると無くなる', () => {
    const giver = defineUnit({
      name: 'テスト・元気を与えるユニット',
      level: 1,
      colors: ['赤'],
      bp: 1000,
      sp: 1000,
      abilities: [abilityGranting((duel) => duel.allies().map((ally) => granting(ally, pep)))],
    })
    const board = putOnSquare(facing(), otherSquare, unit('与える', giver))

    expect(continuousData(board)('攻撃された', plain).abilities).toContain(pep)
    const left = { ...board, squares: board.squares.map((cards) => cards.filter((card) => card.id !== '与える')) }
    expect(continuousData(left)('攻撃された', plain).abilities).not.toContain(pep)
  })
})

describe('与えられた、移動を妨げる常在型能力', () => {
  const destinations = (state: DuelState, id: CardId) =>
    legalActions(state).flatMap((action) => (action.kind === 'ユニットを移動する' && action.unit === id ? [action.destination] : []))

  const board = () => resolved(putOnSquare(mainPhase(), centerSquare, unit('味方', plain)), grantToAllies(stayOut))

  it('敵エリアへ移動する手だけが、行える手に含まれない', () => {
    expect(destinations(putOnSquare(mainPhase(), centerSquare, unit('味方', plain)), '味方')).toContainEqual({ row: 2, column: 1 })
    expect(destinations(board(), '味方')).toEqual([
      { row: 0, column: 1 },
      { row: 1, column: 0 },
      { row: 1, column: 2 },
    ])
  })

  it('解決した後に置かれたユニットには及ばない', () => {
    const state = putOnSquare(board(), { row: 1, column: 0 }, unit('後から置かれた味方', plain))

    expect(destinations(state, '後から置かれた味方')).toContainEqual({ row: 2, column: 0 })
  })

  it('操作ログは、能力の文を持つ', () => {
    const changes = board().log.flatMap(({ event }) =>
      event.kind === '命令を実行した' && event.instruction.kind === '継続効果を作成する' ? [event.instruction.change] : [],
    )

    expect(changes).toEqual([{ kind: '移動を妨げる能力の付与', description: stayOut.description }])
  })

  it('視点のデータは、与えられた能力と文を持ち、通信では能力そのものを含まない', () => {
    const projected = perspectiveOf(board(), '後攻')

    expect(projected.grantedMovePreventers).toEqual([{ card: '味方', abilities: [stayOut] }])
    expect(projected.effective.find((each) => each.card === '味方')?.grantedAbilities).toEqual([
      { text: stayOut.description, until: 'ターンの終わりまで', effectController: '先攻' },
    ])
    expect(toWire(projected)).not.toHaveProperty('grantedMovePreventers')
  })

  // ADR-0088。画面が期限を見る人に合わせて言うので、能力を持つユニットの支配者ではなく、効果の支配者を送る。
  it('視点のデータの支配者は、能力を与えた継続効果の支配者で、能力を持つユニットの支配者ではない', () => {
    const grantToEnemies: Effect = function* (duel) {
      yield* createContinuousEffect('次の相手のターンの終わりまで', ...duel.enemies().map((enemy) => granting(enemy, stayOut)))
    }
    const state = resolveEffect(putOnSquare(mainPhase(), centerSquare, unit('相手のユニット', plain, '後攻')), grantToEnemies, {
      controller: '先攻',
      via: VIA,
      chooser: chooseFirst,
    })

    for (const viewer of PLAYERS) {
      expect(perspectiveOf(state, viewer).effective.find((each) => each.card === '相手のユニット')?.grantedAbilities).toEqual([
        { text: stayOut.description, until: '次の相手のターンの終わりまで', effectController: '先攻' },
      ])
    }
  })

  it('常在型能力が与えた分は、支配者も期限も持たない', () => {
    const giver = defineUnit({
      name: 'テスト・移動を妨げる能力を与えるユニット',
      level: 1,
      colors: ['赤'],
      bp: 1000,
      sp: 1000,
      abilities: [abilityGranting((duel) => duel.allies().map((ally) => granting(ally, stayOut)))],
    })
    const state = putOnSquare(mainPhase(), otherSquare, unit('与える', giver))

    expect(perspectiveOf(state, '先攻').effective.find((each) => each.card === '与える')?.grantedAbilities).toEqual([{ text: stayOut.description }])
  })
})

describe('効果に見せる盤面の、今が誰のターンか', () => {
  // 総合ルール 第3部 第4章 1。
  it('アクティブプレイヤーを返す。能力の支配者が誰かによらない', () => {
    const seen: Player[] = []
    const reading: Effect = function* (duel) {
      seen.push(duel.activePlayer())
    }
    let state = mainPhase()
    resolved(state, reading)
    while (state.turn.number === 1) state = passPriority(state, chooseFirst)
    resolved(state, reading)

    expect(seen).toEqual(['先攻', '後攻'])
  })
})

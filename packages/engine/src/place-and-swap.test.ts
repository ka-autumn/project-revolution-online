import { describe, expect, it } from 'vitest'
// 手札・捨札・トラップゾーンを組み立てるためだけに `putInZone` を使う。engine の中からゾーンを
// 差し替えるための関数であり、公開する API ではない。
import { pendingBattle } from './battle.js'
import { putInZone } from './duel.js'
import {
  bpModification,
  bpOf,
  bpPlus,
  cardsOn,
  choose,
  courage,
  createContinuousEffect,
  damageUnit,
  defineTrap,
  defineUnit,
  destroy,
  emptyDuelState,
  instantiate,
  legalActions,
  passPriority,
  placeOnSquare,
  putOnSquare,
  resolveEffect,
  swapSquares,
} from './index.js'
import type {
  CardInstance,
  Chooser,
  DuelState,
  Effect,
  Orientation,
  Phase,
  Player,
  ResolutionVia,
  Square,
} from './index.js'

/** どの経路で解決されたかはこのファイルでは参照しないので、決め打ちで 1 つ使い回す。 */
const VIA: ResolutionVia = '誘発'

const chooseFirst: Chooser = (candidates) => candidates[0]

const vanilla = defineUnit({ name: 'テスト・バニラ', level: 1, colors: ['赤'], bp: 1000, sp: 1000 })

const courageCard = defineUnit({
  name: 'テスト・勇気',
  level: 1,
  colors: ['赤'],
  bp: 1000,
  sp: 1000,
  abilities: [courage(4000)],
})

/** 先攻の味方エリアのスクエア。 */
const homeSquare: Square = { row: 0, column: 1 }
const nextHomeSquare: Square = { row: 0, column: 2 }
const middleSquare: Square = { row: 1, column: 0 }
/** 後攻の味方エリアのスクエア。 */
const farSquare: Square = { row: 2, column: 1 }

function unit(id: string, owner: Player, orientation: Orientation = 'リリース'): CardInstance {
  return instantiate({ id, card: vanilla, owner, orientation })
}

function boardOf(...placements: readonly (readonly [Square, CardInstance])[]): DuelState {
  return placements.reduce((state, [square, card]) => putOnSquare(state, square, card), emptyDuelState())
}

/** 先攻が支配する効果として解決する。 */
const resolve = (state: DuelState, effect: Effect): DuelState =>
  resolveEffect(state, effect, { controller: '先攻', via: VIA, chooser: chooseFirst })

/** 敵を 1 枚選び、そのユニットをそのスクエアに向きを変えずに置く効果。 */
const moveEnemyTo = (square: Square): Effect =>
  function* (duel) {
    const enemy = yield* choose(duel.enemies())
    if (enemy === undefined) throw new Error('敵がいる盤面で試すこと')
    yield* placeOnSquare(enemy, square, '向きを変えずに置く')
  }

/** 先攻の味方と後攻の敵を、入れ替える効果。 */
const swapAllyAndEnemy: Effect = function* (duel) {
  const [ally] = duel.allies()
  const [enemy] = duel.enemies()
  if (ally === undefined || enemy === undefined) throw new Error('味方と敵がいる盤面で試すこと')
  yield* swapSquares(ally, enemy)
}

/** そのプレイヤーが支配するトラップで、そのスクエアが赤く塗られたものをトラップゾーンに置いた盤面。 */
function withTrap(state: DuelState, owner: Player, square: Square): DuelState {
  const card = defineTrap({
    name: 'テスト・侵入トラップ',
    level: 1,
    colors: ['赤'],
    // 印刷されたスクエアは持ち主から見た向きで書く。後攻のものは行を折り返す。
    triggerIcon: {
      kind: '侵入',
      squares: [owner === '先攻' ? square : { row: (2 - square.row) as Square['row'], column: square.column }],
    },
  })
  return putInZone(state, owner, 'トラップゾーン', [instantiate({ id: `${owner}のトラップ`, card, owner })])
}

/** そのプレイヤーの手札に「勇気」を、エネルギーゾーンに同じ色のカードを 1 枚置いた盤面。 */
function withCourage(state: DuelState, owner: Player): DuelState {
  const withHand = putInZone(state, owner, '手札', [instantiate({ id: `${owner}の勇気`, card: courageCard, owner })])
  return putInZone(withHand, owner, 'エネルギーゾーン', [
    instantiate({ id: `${owner}のエネルギー`, card: vanilla, owner }),
  ])
}

const onSquare = (state: DuelState, square: Square) => cardsOn(state, square)

/** 優先権を放棄して、そのフェイズのアクティブプレイヤーが行動できる盤面まで進める。 */
function advanceTo(state: DuelState, phase: Phase): DuelState {
  let current = state
  while (current.turn.phase !== phase) current = passPriority(current, chooseFirst)
  // フェイズの始めには非アクティブプレイヤーに優先権が発生する（総合ルール 第3部 第7章 1・第8章 1）。
  return passPriority(current, chooseFirst)
}

/** 先攻が行動できる、第 1 ターンのメインフェイズの盤面。どちらの山札にもカードがある。 */
function mainPhaseOfFirstPlayer(): DuelState {
  const stocked = (['先攻', '後攻'] as const).reduce(
    (state, player) =>
      putInZone(
        state,
        player,
        '山札',
        Array.from({ length: 10 }, (_, index) => unit(`${player}の山札${index}`, player)),
      ),
    emptyDuelState(),
  )
  return advanceTo(stocked, 'メインフェイズ')
}

// ADR-0088、総合ルール 第2部 第20章 1-4-a（ADR-0006）。敵は相手のユニットである。
describe('スクエアにいるユニットを効果で別のスクエアへ置く', () => {
  it('敵を置いても、相手のユニットのままである', () => {
    const after = resolve(boardOf([farSquare, unit('敵', '後攻')]), moveEnemyTo(middleSquare))

    expect(onSquare(after, middleSquare).map((card) => card.controller)).toEqual(['後攻'])
    expect(onSquare(after, farSquare)).toEqual([])
  })

  // 第3部 第8章 2-5、第3部 第9章 1。どちらも、ユニットの支配者がアクティブの時に行える行動である。
  it('相手の効果で置かれた後も、移動とスマッシュを行えるのは支配者である', () => {
    const resolveByOpponent = (state: DuelState): DuelState =>
      resolveEffect(state, moveEnemyTo(farSquare), { controller: '後攻', via: VIA, chooser: chooseFirst })
    const walker = defineUnit({
      name: 'テスト・移動できる',
      level: 1,
      colors: ['赤'],
      bp: 1000,
      sp: 1000,
      moveIcon: ['上', '下', '左', '右'],
    })
    const card = instantiate({ id: 'ユニット', card: walker, owner: '先攻' })
    // 先攻のユニットを、後攻の効果で、後攻の味方エリア（先攻から見た敵エリア）に置く。
    const moved = resolveByOpponent(putOnSquare(mainPhaseOfFirstPlayer(), homeSquare, card))

    expect(legalActions(moved).filter((action) => action.kind === 'ユニットを移動する')).not.toEqual([])

    const smashable = advanceTo(moved, 'スマッシュフェイズ')

    expect(legalActions(smashable)).toContainEqual({ kind: 'スマッシュする', unit: 'ユニット' })
  })

  it('フリーズしている敵は、フリーズしたまま置かれる', () => {
    const after = resolve(boardOf([farSquare, unit('敵', '後攻', 'フリーズ')]), moveEnemyTo(middleSquare))

    expect(onSquare(after, middleSquare)[0]?.orientation).toBe('フリーズ')
  })

  // 第3部 第11章 4
  it('敵を味方のいるスクエアに置くと、置かれた敵が攻撃したユニットになる', () => {
    const after = resolve(
      boardOf([homeSquare, unit('味方', '先攻')], [farSquare, unit('敵', '後攻')]),
      moveEnemyTo(homeSquare),
    )

    expect(pendingBattle(after)?.attacker.id).toBe('敵')
    expect(pendingBattle(after)?.attacked.id).toBe('味方')
  })

  // ADR-0039。侵入は、置き方を問わず確認する。
  it('敵を自分のトラップの赤く塗られたスクエアに置くと、侵入になる', () => {
    const state = withTrap(boardOf([farSquare, unit('敵', '後攻')]), '先攻', middleSquare)

    const after = resolve(state, moveEnemyTo(middleSquare))

    expect(after.trapConditionsMet).toMatchObject([
      { trap: '先攻のトラップ', occasion: { kind: '侵入', invader: { id: '敵', controller: '後攻' } } },
    ])
  })

  // 第5部 第2章 2
  it('敵を自分の味方エリアに置くと、自分の「勇気」の起動条件が満たされる', () => {
    const state = withCourage(boardOf([farSquare, unit('敵', '後攻')]), '先攻')

    const after = resolve(state, moveEnemyTo(homeSquare))

    expect(after.courageConditionsMet).toMatchObject([{ player: '先攻', placed: { id: '敵', controller: '後攻' } }])
  })
})

// ADR-0088（ADR-0006）
describe('2 枚のユニットを入れ替える', () => {
  const board = () => boardOf([homeSquare, unit('味方', '先攻', 'フリーズ')], [farSquare, unit('敵', '後攻')])

  it('互いがいたスクエアに置かれる', () => {
    const after = resolve(board(), swapAllyAndEnemy)

    expect(onSquare(after, homeSquare).map((card) => card.id)).toEqual(['敵'])
    expect(onSquare(after, farSquare).map((card) => card.id)).toEqual(['味方'])
  })

  // 総合ルール 第2部 第24章 1-2
  it('リリース状態とフリーズ状態は変更されない', () => {
    const after = resolve(board(), swapAllyAndEnemy)

    expect(onSquare(after, homeSquare)[0]?.orientation).toBe('リリース')
    expect(onSquare(after, farSquare)[0]?.orientation).toBe('フリーズ')
  })

  it('支配者は変更されない', () => {
    const after = resolve(board(), swapAllyAndEnemy)

    expect(onSquare(after, homeSquare)[0]?.controller).toBe('後攻')
    expect(onSquare(after, farSquare)[0]?.controller).toBe('先攻')
  })

  it('2 枚が重なる盤面にはならないので、バトルは発生しない', () => {
    expect(pendingBattle(resolve(board(), swapAllyAndEnemy))).toBeUndefined()
  })

  it('命令の記録は 1 件で、2 枚を指す', () => {
    const after = resolve(board(), swapAllyAndEnemy)

    const instructions = after.log.flatMap(({ event }) => (event.kind === '命令を実行した' ? [event.instruction] : []))
    expect(instructions).toEqual([{ kind: '入れ替える', cards: ['味方', '敵'] }])
  })

  // ADR-0039
  it('置いた後に、2 枚それぞれの侵入を確認する', () => {
    const state = withTrap(withTrap(board(), '先攻', homeSquare), '後攻', farSquare)

    const after = resolve(state, swapAllyAndEnemy)

    expect(after.trapConditionsMet.map((met) => met.trap).sort()).toEqual(['先攻のトラップ', '後攻のトラップ'].sort())
  })

  // 第5部 第2章 2
  it('置いた後に、2 枚それぞれの「勇気」の起動条件を確認する', () => {
    const state = withCourage(withCourage(board(), '先攻'), '後攻')

    const after = resolve(state, swapAllyAndEnemy)

    expect(after.courageConditionsMet.map((met) => [met.player, met.placed.id])).toEqual([
      ['後攻', '味方'],
      ['先攻', '敵'],
    ])
  })

  // 総合ルール 第1部 第1章 3
  it('入れ替える時にどちらかがスクエアにいなければ、実行されない', () => {
    const destroyedBeforeSwapping: Effect = function* (duel) {
      const [ally] = duel.allies()
      const [enemy] = duel.enemies()
      if (ally === undefined || enemy === undefined) throw new Error('味方と敵がいる盤面で試すこと')
      yield* destroy(enemy)
      yield* swapSquares(ally, enemy)
    }

    const after = resolve(board(), destroyedBeforeSwapping)

    expect(onSquare(after, homeSquare).map((card) => card.id)).toEqual(['味方'])
    expect(after.log.some(({ event }) => event.kind === '命令を実行した' && event.instruction.kind === '入れ替える')).toBe(
      false,
    )
  })

  // 総合ルール 第2部 第21章 1-4
  it('入れ替えた後も、ダメージと継続効果は残る', () => {
    const damageAndBoostAlly: Effect = function* (duel) {
      const [ally] = duel.allies()
      if (ally === undefined) throw new Error('味方がいる盤面で試すこと')
      yield* damageUnit(ally, 500)
      yield* createContinuousEffect('ターンの終わりまで', bpPlus(ally, 1000))
    }

    const after = resolve(resolve(board(), damageAndBoostAlly), swapAllyAndEnemy)
    const [swapped] = onSquare(after, farSquare)
    if (swapped === undefined || swapped.card.type !== 'ユニット') throw new Error('味方のユニットは、敵がいたスクエアにいる')

    expect(swapped.id).toBe('味方')
    expect(swapped.damage).toBe(500)
    expect(bpOf(swapped.card, bpModification(after)(swapped.id))).toBe(2000)
  })

  it('味方どうしも入れ替えられる', () => {
    const swapAllies: Effect = function* (duel) {
      const [first, second] = duel.allies()
      if (first === undefined || second === undefined) throw new Error('味方が 2 枚いる盤面で試すこと')
      yield* swapSquares(first, second)
    }

    const after = resolve(boardOf([homeSquare, unit('甲', '先攻')], [nextHomeSquare, unit('乙', '先攻')]), swapAllies)

    expect(onSquare(after, homeSquare).map((card) => card.id)).toEqual(['乙'])
    expect(onSquare(after, nextHomeSquare).map((card) => card.id)).toEqual(['甲'])
  })
})

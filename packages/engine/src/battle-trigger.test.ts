import { describe, expect, it } from 'vitest'
// 継続効果を適用した後のデータを直接取得するために使う。効果の外からこのデータを取得する必要が
// まだ無いので、engine の公開 API には含まれない。
import { continuousData } from './continuous.js'
// 山札を組み立てるためだけに使う。engine の中からゾーンを差し替えるための関数であり、
// 公開する API ではない（`battle.test.ts` と同じ）。
import { putInZone } from './duel.js'
import {
  PLAYERS,
  alsoTreatedAs,
  attributeAdding,
  bpPlus,
  cardsOn,
  createContinuousEffect,
  defineUnit,
  destroy,
  emptyDuelState,
  instantiate,
  modifying,
  passPriority,
  putOnSquare,
  triggeredAbility,
} from './index.js'
import type {
  Chooser,
  DuelState,
  JoinedBattleOccasion,
  Player,
  Square,
  UnitAttackOccasion,
  UnitCard,
} from './index.js'

/**
 * スクエアのユニットの攻撃で誘発する能力と、参加したバトルの始めに誘発する能力（ADR-0088）。
 *
 * 誘発するのは、バトルの第１バトルステップの始め（総合ルール 第3部 第12章 1）である。
 * カードはどれも架空のものである（ADR-0002）。
 */

const chooseFirst: Chooser = (candidates) => candidates[0]

const vanilla = defineUnit({ name: 'テスト・バニラ', level: 1, colors: ['赤'], bp: 3000, sp: 1000 })

/** 「このカードが参加したバトルの始め」に誘発する能力を持つユニット。 */
const joining = defineUnit({
  name: 'テスト・参加したバトル',
  level: 1,
  colors: ['赤'],
  bp: 3000,
  sp: 1000,
  abilities: [triggeredAbility('このカードが参加したバトルの始め', function* () {})],
})

/** 「ユニットが攻撃した時」に誘発する能力を持つユニット。 */
const onlooker = defineUnit({
  name: 'テスト・攻撃の見物',
  level: 1,
  colors: ['赤'],
  bp: 3000,
  sp: 1000,
  abilities: [triggeredAbility('ユニットが攻撃した時', function* () {})],
})

/** 渡した能力を持つだけの、架空のユニットを作成する。 */
function unitWith(...abilities: UnitCard['abilities']): UnitCard {
  return defineUnit({ name: 'テスト・能力持ち', level: 1, colors: ['赤'], bp: 3000, sp: 1000, abilities })
}

const homeSquare: Square = { row: 0, column: 1 }
const otherSquare: Square = { row: 0, column: 2 }
const centerSquare: Square = { row: 1, column: 1 }
const farSquare: Square = { row: 1, column: 2 }

function pass(state: DuelState): DuelState {
  return passPriority(state, chooseFirst)
}

/** 山札を積んだ盤面。山札が 0 枚以下のプレイヤーは次に優先権が発生した時に敗北する。 */
function stocked(): DuelState {
  return PLAYERS.reduce(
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
}

interface Placement {
  readonly id: string
  readonly card: UnitCard
  readonly owner: Player
  readonly square: Square
}

const at = (id: string, card: UnitCard, owner: Player, square: Square): Placement => ({ id, card, owner, square })

/** 並びの順にユニットを置いた盤面。同じスクエアでは、後から置いたほうが攻撃したユニットになる。 */
function boardWith(...placements: readonly Placement[]): DuelState {
  return placements.reduce(
    (state, { id, card, owner, square }) => putOnSquare(state, square, instantiate({ id, card, owner })),
    stocked(),
  )
}

/** バトルが発生したところの盤面。バトル発生のルールエフェクトは、優先権の獲得の時に解決される。 */
function battled(...placements: readonly Placement[]): DuelState {
  return pass(boardWith(...placements))
}

/** 後攻の `attacked` のいるスクエアへ、先攻の `attacker` が後から置かれる。 */
function duelingPair(attacked: UnitCard, attacker: UnitCard, square: Square = homeSquare): readonly Placement[] {
  return [at('攻撃された', attacked, '後攻', square), at('攻撃した', attacker, '先攻', square)]
}

/** バンクに入った能力の発生源を整列して並べたもの。このファイルの盤面に、作成された能力は無い。 */
function sourcesOf(banked: DuelState['bank']): readonly string[] {
  return banked.flatMap((each) => (each.source === undefined ? [] : [each.source])).sort()
}

/** バンクが空になるまで、優先権の放棄で能力を解決した盤面。 */
function resolved(state: DuelState): DuelState {
  let current = state
  let guard = 0
  while (current.bank.length > 0 || current.triggered.length > 0) {
    current = pass(current)
    guard += 1
    if (guard > 20) throw new Error('能力を解決しきれなかった')
  }
  return current
}

/** そのユニットの、継続効果を適用した後のＢＰ。スクエアに無ければ `undefined`。 */
function bpOn(state: DuelState, square: Square, id: string): number | undefined {
  const instance = cardsOn(state, square).find((each) => each.id === id)
  if (instance === undefined || instance.card.type !== 'ユニット') return undefined
  return continuousData(state)(id, instance.card).bp
}

// 総合ルール 第3部 第12章 1、ADR-0088
describe('このカードが参加したバトルの始め', () => {
  it('攻撃したユニットと攻撃されたユニットの能力が、1 つずつ誘発する', () => {
    const state = battled(...duelingPair(joining, joining))

    expect(sourcesOf(state.bank)).toEqual(['攻撃された', '攻撃した'])
  })

  it('バトルに参加していないユニットの能力は、誘発しない', () => {
    const state = battled(
      ...duelingPair(vanilla, vanilla),
      at('味方の見物', joining, '先攻', otherSquare),
      at('敵の見物', joining, '後攻', centerSquare),
    )

    expect(state.battles).toHaveLength(1)
    expect(state.bank).toEqual([])
  })

  it('きっかけは、バトル相手を、継続効果を適用した後のデータで持つ', () => {
    const seen: JoinedBattleOccasion[] = []
    const watching = unitWith(
      triggeredAbility('このカードが参加したバトルの始め', function* (_duel, occasion) {
        seen.push(occasion)
      }),
    )
    const booster = unitWith(
      modifying((duel) => duel.allies().map((ally) => bpPlus(ally, 2000))),
      attributeAdding((duel) => duel.allies().map((ally) => alsoTreatedAs(ally, 'テスト属性'))),
    )

    resolved(battled(...duelingPair(watching, vanilla), at('強化役', booster, '先攻', otherSquare)))

    expect(seen.map((occasion) => [occasion.kind, occasion.opponent.id, occasion.opponent.controller])).toEqual([
      ['参加したバトル', '攻撃した', '先攻'],
    ])
    expect(seen[0]?.opponent.card.bp).toBe(5000)
    expect(seen[0]?.opponent.card.attributes).toContain('テスト属性')
  })

  it('`when` がきっかけを受け付けなければ、誘発しない', () => {
    const picky = unitWith(
      triggeredAbility('このカードが参加したバトルの始め', function* () {}, {
        when: (occasion) => occasion.opponent.card.bp >= 4000,
      }),
    )

    expect(battled(...duelingPair(picky, vanilla)).bank).toEqual([])
  })

  // 総合ルール 第3部 第11章 1-3・2-1、ADR-0039。同時に発生した 2 つのバトルは 1 つずつ始めるので、
  // 先のバトルの能力は、後のバトルが終わるまで待機する。
  it('2 つのスクエアで同時にバトルが発生すると、それぞれのバトルのユニットの能力だけが誘発する', () => {
    const state = battled(
      ...duelingPair(joining, joining),
      at('2 つ目の攻撃された', joining, '後攻', otherSquare),
      at('2 つ目の攻撃した', joining, '先攻', otherSquare),
    )
    const [first, second] = state.battles

    expect(state.battles).toHaveLength(2)
    expect(sourcesOf(state.bank)).toEqual([second?.attacked, second?.attacker].sort())
    expect(sourcesOf([...(second?.heldBank ?? []), ...(second?.heldTriggered ?? [])])).toEqual(
      [first?.attacked, first?.attacker].sort(),
    )
    // きっかけのバトル相手も、同じバトルのもう一方である。
    const opponents = state.bank.map((each) =>
      'occasion' in each && each.occasion?.kind === '参加したバトル' ? each.occasion.opponent.id : undefined,
    )
    expect(opponents.sort()).toEqual([second?.attacked, second?.attacker].sort())
  })
})

// 総合ルール 第3部 第12章 1、ADR-0088
describe('ユニットが攻撃した時', () => {
  it('支配者を問わず、攻撃したユニットと攻撃されたユニットも含めて、スクエアのすべてのユニットの能力が誘発する', () => {
    const state = battled(
      ...duelingPair(onlooker, onlooker),
      at('味方の見物', onlooker, '先攻', otherSquare),
      at('敵の見物', onlooker, '後攻', centerSquare),
    )

    expect(sourcesOf(state.bank)).toEqual(['味方の見物', '攻撃された', '攻撃した', '敵の見物'].sort())
  })

  // 総合ルール 第3部 第11章 2-1、第3部 第12章 1。
  it('2 つのスクエアで同時にバトルが発生すると、バトルごとの攻撃で 1 回ずつ誘発する', () => {
    const state = battled(
      ...duelingPair(vanilla, vanilla),
      at('2 つ目の攻撃された', vanilla, '後攻', otherSquare),
      at('2 つ目の攻撃した', vanilla, '先攻', otherSquare),
      at('見物', onlooker, '後攻', centerSquare),
    )
    const attackersOf = (banked: DuelState['bank']) =>
      banked.flatMap((each) =>
        'occasion' in each && each.occasion?.kind === 'ユニットの攻撃' ? [each.occasion.attacker.id] : [],
      )
    const [first, second] = state.battles

    expect(attackersOf(state.bank)).toEqual([second?.attacker])
    expect(attackersOf([...(second?.heldBank ?? []), ...(second?.heldTriggered ?? [])])).toEqual([first?.attacker])
    expect([first?.attacker, second?.attacker].sort()).toEqual(['2 つ目の攻撃した', '攻撃した'])
  })

  it('きっかけは、攻撃したユニットと攻撃されたユニットを、継続効果を適用した後のデータで持つ', () => {
    const seen: UnitAttackOccasion[] = []
    const watching = unitWith(
      triggeredAbility('ユニットが攻撃した時', function* (_duel, occasion) {
        seen.push(occasion)
      }),
    )
    const booster = unitWith(modifying((duel) => duel.allies().map((ally) => bpPlus(ally, 2000))))

    resolved(
      battled(
        ...duelingPair(vanilla, vanilla),
        at('見物', watching, '後攻', centerSquare),
        at('強化役', booster, '先攻', otherSquare),
      ),
    )

    expect(seen.map((occasion) => [occasion.kind, occasion.attacker.id, occasion.attacked.id])).toEqual([
      ['ユニットの攻撃', '攻撃した', '攻撃された'],
    ])
    expect([seen[0]?.attacker.card.bp, seen[0]?.attacked.card.bp]).toEqual([5000, 3000])
    expect(seen[0]?.square).toEqual(homeSquare)
  })

  it('条件に合う攻撃で誘発し、効果は攻撃したユニットを対象にできる', () => {
    const weakening = unitWith(
      triggeredAbility(
        'ユニットが攻撃した時',
        function* (_duel, occasion) {
          yield* createContinuousEffect('ターンの終わりまで', bpPlus(occasion.attacker, -1000))
        },
        { when: (occasion) => occasion.attacker.card.bp > occasion.attacked.card.bp },
      ),
    )
    const big = defineUnit({ name: 'テスト・大ＢＰ', level: 1, colors: ['赤'], bp: 5000, sp: 1000 })
    const watcher = at('見物', weakening, '後攻', centerSquare)

    const matched = resolved(battled(...duelingPair(vanilla, big), watcher))
    const unmatched = battled(...duelingPair(big, vanilla), watcher)

    expect(bpOn(matched, homeSquare, '攻撃した')).toBe(4000)
    expect(unmatched.bank).toEqual([])
  })

  // 総合ルール 第1部 第1章 3（実行できない命令は実行されない）、ADR-0088
  describe('渡されたユニットがスクエアを離れている時', () => {
    const weakening = unitWith(
      triggeredAbility('ユニットが攻撃した時', function* (_duel, occasion) {
        yield* createContinuousEffect('ターンの終わりまで', bpPlus(occasion.attacker, -1000))
        yield* createContinuousEffect('ターンの終わりまで', bpPlus(occasion.attacked, -1000))
      }),
    )
    const destroying = unitWith(
      triggeredAbility('ユニットが攻撃した時', function* (_duel, occasion) {
        yield* destroy(occasion.attacker)
      }),
    )

    /** アクティブプレイヤー（先攻）の能力が先に解決される（総合ルール 第4部 第8章 1-1）。 */
    const state = () =>
      resolved(
        battled(
          ...duelingPair(vanilla, vanilla),
          at('破壊役', destroying, '先攻', farSquare),
          at('弱体化役', weakening, '後攻', centerSquare),
        ),
      )

    it('そのユニットを対象にする命令は実行されず、残りの対象への命令は実行される', () => {
      const after = state()

      expect(after.createdContinuousEffects.map((effect) => effect.target)).toEqual(['攻撃された'])
    })

    it('実行しなかった命令は、操作ログに残らない', () => {
      const logged = state().log.flatMap(({ event }) =>
        event.kind === '命令を実行した' && event.instruction.kind === '継続効果を作成する' ? [event.instruction.card] : [],
      )

      expect(logged).toEqual(['攻撃された'])
    })
  })
})

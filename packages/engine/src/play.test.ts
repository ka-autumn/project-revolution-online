import { describe, expect, it } from 'vitest'
// 手札やエネルギーゾーンを組み立てるためだけに `putInZone` を使う。engine の中から
// ゾーンを差し替えるための関数であり、公開する API ではない。
import { putInZone } from './duel.js'
import {
  PLAYERS,
  activateTrap,
  alsoTreatedAs,
  areaOf,
  attributeAdding,
  modifying,
  bpPlus,
  cardsIn,
  cardsInResolveZone,
  cardsOn,
  choose,
  defineStrategy,
  defineTrap,
  courage,
  defineUnit,
  destroy,
  determination,
  dream,
  emptyDuelState,
  guts,
  instantiate,
  legalActions,
  passPriority,
  playAsTrap,
  placeOnSquare,
  playCard,
  putOnSquare,
  spirit,
  triggeredAbility,
  trust,
  wit,
} from './index.js'
import type {
  ActionOutcome,
  CardInstance,
  Chooser,
  CreatedContinuousEffect,
  DuelState,
  Phase,
  PlayDeclaration,
  Square,
  TrapCard,
  TrapConditionMet,
  UnitCard,
  UnitOnSquare,
} from './index.js'

/** 選択を求められたら常に最初の候補を選ぶ。どれを選ぶかを問わないテストで使う。 */
const chooseFirst: Chooser = (candidates) => candidates[0]

/** レベル 2 の赤いユニット。 */
const redUnit = defineUnit({ name: 'テスト・赤ユニット', level: 2, colors: ['赤'], bp: 1000, sp: 1000 })

/** 「夢」を持つレベル 2 の赤いユニット（総合ルール 第5部 第1章）。 */
const dreamingUnit = defineUnit({
  name: 'テスト・夢ユニット',
  level: 2,
  colors: ['赤'],
  bp: 1000,
  sp: 1000,
  abilities: [dream],
})

/** 「根性」を持つレベル 2 の赤いユニット（総合ルール 第5部 第6章）。 */
const gutsyUnit = defineUnit({
  name: 'テスト・根性ユニット',
  level: 2,
  colors: ['赤'],
  bp: 1000,
  sp: 1000,
  abilities: [guts],
})

/** 「登場した時」に誘発する能力を持つレベル 2 の赤いユニット。 */
const appearingUnit = defineUnit({
  name: 'テスト・登場ユニット',
  level: 2,
  colors: ['赤'],
  bp: 1000,
  sp: 1000,
  abilities: [triggeredAbility('登場した時', function* () {})],
})

/**
 * 「プランゾーンから登場した時」に誘発する能力を持つ、「夢」も持つレベル 2 の赤いユニット。
 *
 * 絞り込みは誘発イベントの値ではなく述語で表す（`ability.ts` の `TriggeredAbility.when`）。
 */
const fromPlanUnit = defineUnit({
  name: 'テスト・プランから登場ユニット',
  level: 2,
  colors: ['赤'],
  bp: 1000,
  sp: 1000,
  abilities: [
    dream,
    triggeredAbility('登場した時', function* () {}, (occasion) => occasion.from === 'プランゾーン'),
  ],
})

/** 「味方エリアに登場した時」に誘発する能力を持つレベル 2 の赤いユニット。 */
const inHomeAreaUnit = defineUnit({
  name: 'テスト・味方エリア登場ユニット',
  level: 2,
  colors: ['赤'],
  bp: 1000,
  sp: 1000,
  abilities: [
    triggeredAbility(
      '登場した時',
      function* () {},
      (occasion, controller) => areaOf(controller, occasion.square) === '味方エリア',
    ),
  ],
})

/** 敵を 1 枚選んで破壊するレベル 2 の赤いストラテジー。 */
const redStrategy = defineStrategy({
  name: 'テスト・赤ストラテジー',
  level: 2,
  colors: ['赤'],
  effect: function* (duel) {
    const enemy = yield* choose(duel.enemies())
    if (enemy !== undefined) yield* destroy(enemy)
  },
})

/** 敵を 1 枚選んで破壊するレベル 2 の赤いトラップ。 */
const redTrap = defineTrap({
  name: 'テスト・赤トラップ',
  level: 2,
  colors: ['赤'],
  triggerIcon: { kind: '侵入', squares: [] },
  effect: function* (duel) {
    const enemy = yield* choose(duel.enemies())
    if (enemy !== undefined) yield* destroy(enemy)
  },
})

/** 先攻から見た味方エリア・中央エリア・敵エリアのスクエア（`areaOf` の決めた向き）。 */
const homeSquare: Square = { row: 0, column: 1 }
/** 味方エリアのもう 1 つのスクエア。2 枚目を置く先として使う。 */
const otherHomeSquare: Square = { row: 0, column: 0 }
const centerSquare: Square = { row: 1, column: 1 }
const enemySquare: Square = { row: 2, column: 1 }

/** 侵入してきたことにするユニット。誰がどこに侵入したかを問わないところで使う。 */
function someIntruder(square: Square = centerSquare): UnitOnSquare {
  return { id: '侵入したユニット', square, card: redUnit, controller: '後攻' }
}

/**
 * そのトラップの発動条件が、侵入によって満たされている状態。
 *
 * 権利をどう得るか（総合ルール 第2部 第20章 3-6・3-8）を検証しないテストで、権利がある
 * 前提を作るために使う。
 */
function conditionMet(trap: string, invader: UnitOnSquare = someIntruder()): TrapConditionMet {
  return { trap, occasion: { kind: '侵入', invader }, metAt: 0 }
}

/** 発動条件が満たされているトラップの id。 */
function trapsMet(state: DuelState): readonly string[] {
  return state.trapConditionsMet.map((met) => met.trap)
}

/** エネルギーに使う、その色のカード 1 枚。 */
function energy(id: string, color: '赤' | '青'): CardInstance {
  return instantiate({
    id,
    card: defineUnit({ name: `テスト・${color}`, level: 1, colors: [color], bp: 1000, sp: 1000 }),
    owner: '先攻',
  })
}

/**
 * そのフェイズが始まったところの、第 1 ターンの盤面。
 *
 * フェイズの始めには非アクティブプレイヤーに優先権が発生している（総合ルール 第3部
 * 第7章 1・第8章 1）。
 */
function phaseBegun(phase: Phase): DuelState {
  let current = stockedDuelState()
  while (current.turn.phase !== phase) current = passPriority(current, chooseFirst)
  return current
}

/**
 * 山札を積んだ、カードの置かれていない盤面。山札が 0 枚以下のプレイヤーは次に優先権が
 * 発生した時に敗北する（総合ルール 第3部 第3章 2）ので、優先権を動かすテストでは積んでおく。
 */
function stockedDuelState(): DuelState {
  return PLAYERS.reduce(
    (state, player) =>
      putInZone(
        state,
        player,
        '山札',
        Array.from({ length: 10 }, (_, index) =>
          instantiate({ id: `${player}の山札${index}`, card: redUnit, owner: player }),
        ),
      ),
    emptyDuelState(),
  )
}

/** そのフェイズで、アクティブプレイヤー（先攻）に優先権が移ったところの盤面。 */
function phaseReadyToAct(phase: Phase): DuelState {
  return passPriority(phaseBegun(phase), chooseFirst)
}

/** アクティブプレイヤー（先攻）が行動できる、第 1 ターンのメインフェイズの盤面。 */
function mainPhase(): DuelState {
  return phaseReadyToAct('メインフェイズ')
}

/** 先攻の手札とエネルギーゾーンを整えた、メインフェイズの盤面。 */
function readyToPlay(hand: readonly CardInstance[], energies: readonly CardInstance[] = []): DuelState {
  return putInZone(putInZone(mainPhase(), '先攻', '手札', hand), '先攻', 'エネルギーゾーン', energies)
}

/** 赤 1 枚を含む 2 枚のエネルギー。レベル 2 の赤いカードのレベルを満たす。 */
function twoEnergies(): readonly CardInstance[] {
  return [energy('赤エネ', '赤'), energy('青エネ', '青')]
}

/** 行えたはずの行動の結果の盤面。 */
function stateOf(outcome: ActionOutcome): DuelState {
  if (outcome.kind !== '行った') throw new Error(`行えなかった: ${outcome.violation}`)
  return outcome.state
}

/** 行えなかったはずの行動の理由。 */
function violationOf(outcome: ActionOutcome): string {
  if (outcome.kind !== '行えない') throw new Error('行えてしまった')
  return outcome.violation
}

function play(state: DuelState, declaration: PlayDeclaration): ActionOutcome {
  return playCard(state, declaration, chooseFirst)
}

const idsOf = (cards: readonly CardInstance[]) => cards.map((card) => card.id)

// 総合ルール 第2部 第20章 1（ADR-0006）
describe('ユニットのプレイ', () => {
  const unit = () => instantiate({ id: 'ユニット', card: redUnit, owner: '先攻' })

  /** レベルを満たしたうえで、そのスクエアを指定してユニットをプレイした盤面。 */
  function played(square: Square): ActionOutcome {
    return play(readyToPlay([unit()], twoEnergies()), { card: 'ユニット', square })
  }

  // 総合ルール 第2部 第20章 1-4、第21章 8-3
  it('指定した味方エリアのスクエアにフリーズ状態で置かれる', () => {
    const [placed] = cardsOn(stateOf(played(homeSquare)), homeSquare)

    expect(placed?.id).toBe('ユニット')
    expect(placed?.orientation).toBe('フリーズ')
  })

  /**
   * 総合ルール 第5部 第6章 2。
   *
   * 3 の「効果によってスクエアに置かれる時には働かない」は、効果がユニットをスクエアに
   * 置く手段をまだ持っていないため試せない。その区別は、この判定をプレイの経路
   * （`placePlayedUnit`）にだけ置いてあることで保たれている。
   */
  it('「根性」を持つユニットは、フリーズ状態のかわりにリリース状態で置かれる', () => {
    const state = readyToPlay([instantiate({ id: '根性ユニット', card: gutsyUnit, owner: '先攻' })], twoEnergies())

    const after = stateOf(play(state, { card: '根性ユニット', square: homeSquare }))

    expect(cardsOn(after, homeSquare)[0]?.orientation).toBe('リリース')
  })

  it('プレイしたプレイヤーの支配下で置かれる', () => {
    expect(cardsOn(stateOf(played(homeSquare)), homeSquare)[0]?.controller).toBe('先攻')
  })

  it('プレイされたカードは手札を離れる', () => {
    expect(cardsIn(stateOf(played(homeSquare)), '先攻', '手札')).toEqual([])
  })

  // 総合ルール 第1部 第2章 3-2、第2部 第20章 1-3
  it('コストとして同じ色のエネルギーが 1 枚フリーズされる', () => {
    const energies = cardsIn(stateOf(played(homeSquare)), '先攻', 'エネルギーゾーン')

    expect(energies.find((each) => each.id === '赤エネ')?.orientation).toBe('フリーズ')
    expect(energies.find((each) => each.id === '青エネ')?.orientation).toBe('リリース')
  })

  // 総合ルール 第4部 第6章 1-5
  it('解決した後、非アクティブプレイヤーが優先権を獲得する', () => {
    const after = stateOf(played(homeSquare))

    expect(after.turn.priority).toBe('後攻')
    // 行動が行われたので、連続した放棄はそこで途切れる。
    expect(after.turn.passedBy).toBeUndefined()
  })

  // 総合ルール 第2部 第20章 1-3
  it('敵エリアのスクエアは指定できない', () => {
    expect(violationOf(played(enemySquare))).toBe('指定できないスクエア')
  })

  it('スクエアを指定しなければプレイできない', () => {
    const state = readyToPlay([unit()], twoEnergies())

    expect(violationOf(play(state, { card: 'ユニット' }))).toBe('指定できないスクエア')
  })

  it('自分のユニットがいるスクエアは指定できない', () => {
    const occupied = putOnSquare(
      readyToPlay([unit()], twoEnergies()),
      homeSquare,
      instantiate({ id: '先客', card: redUnit, owner: '先攻' }),
    )

    expect(violationOf(play(occupied, { card: 'ユニット', square: homeSquare }))).toBe('指定できないスクエア')
  })

  // 総合ルール 第5部 第4章 3。「信頼」が制限するのは移動だけである（`move.ts`）。
  it('相手の「信頼」の左右に接するスクエアでも、プレイなら指定できる', () => {
    const trusted = defineUnit({
      name: 'テスト・信頼ユニット',
      level: 1,
      colors: ['赤'],
      bp: 1000,
      sp: 1000,
      abilities: [trust],
    })
    const beside = putOnSquare(
      readyToPlay([unit()], twoEnergies()),
      // `homeSquare` の左に接するスクエア。
      { row: 0, column: 0 },
      instantiate({ id: '信頼持ち', card: trusted, owner: '後攻' }),
    )

    const after = stateOf(play(beside, { card: 'ユニット', square: homeSquare }))

    expect(cardsOn(after, homeSquare)[0]?.id).toBe('ユニット')
  })

  // 総合ルール 第1部 第2章 3-1
  it('レベルを満たしていなければプレイできない', () => {
    const state = readyToPlay([unit()], [energy('赤エネ', '赤')])

    expect(violationOf(play(state, { card: 'ユニット', square: homeSquare }))).toBe('レベルを満たしていない')
  })

  // 総合ルール 第2部 第24章 1-1: フリーズ状態のカードをフリーズすることはできない。
  it('リリース状態の同じ色のエネルギーが無ければプレイできない', () => {
    const frozen = twoEnergies().map((each) => ({ ...each, orientation: 'フリーズ' }) as const)
    const state = readyToPlay([unit()], frozen)

    expect(violationOf(play(state, { card: 'ユニット', square: homeSquare }))).toBe('コストを支払えない')
  })

  // 総合ルール 第4部 第14章 4-9
  it('中央エリアを指定してプレイされたユニットは、ルールエフェクトで持ち主の捨札に置かれる', () => {
    const after = stateOf(played(centerSquare))

    expect(cardsOn(after, centerSquare)).toEqual([])
    expect(idsOf(cardsIn(after, '先攻', '捨札'))).toEqual(['ユニット'])
  })

  /**
   * 総合ルール 第5部 第2章 2（ADR-0006）。
   *
   * 登場も、ユニットがスクエアに置かれることである。中央エリアはどちらのプレイヤーから見ても
   * 中央エリアなので、相手が「勇気」を起動する権利を得る。置かれたユニットは写して持つので、
   * 直後にルールエフェクトで捨札に置かれても（同 第4部 第14章 4-9）起動条件は残る。
   */
  it('中央エリアに登場すると、相手が「勇気」の起動条件を満たす', () => {
    const after = stateOf(playedAgainstCourage(centerSquare))

    expect(after.courageConditionsMet.map((met) => met.player)).toEqual(['後攻'])
    expect(after.courageConditionsMet[0]?.placed.id).toBe('ユニット')
    expect(after.courageConditionsMet[0]?.satisfied).toEqual(['相手の勇気'])
  })

  it('味方エリアに登場しても、相手の起動条件は満たされない', () => {
    expect(stateOf(playedAgainstCourage(homeSquare)).courageConditionsMet).toEqual([])
  })

  /**
   * 後攻が「勇気」を手札に持ち、エネルギーの条件も満たしている状態で、先攻がユニットを
   * プレイした盤面。起動条件にはエネルギーの部分も含まれる（第5部 第2章 2）ので、相手の側も
   * 整えておく必要がある。
   */
  function playedAgainstCourage(square: Square): ActionOutcome {
    const courageCard = defineUnit({
      name: 'テスト・勇気持ち',
      level: 1,
      colors: ['赤'],
      bp: 1000,
      sp: 1000,
      abilities: [courage(4000)],
    })
    const base = readyToPlay([unit()], twoEnergies())
    const held = putInZone(base, '後攻', '手札', [
      instantiate({ id: '相手の勇気', card: courageCard, owner: '後攻' }),
    ])
    const energized = putInZone(held, '後攻', 'エネルギーゾーン', [
      { ...energy('相手の赤エネ', '赤'), owner: '後攻' as const, controller: '後攻' as const },
    ])
    return play(energized, { card: 'ユニット', square })
  }
})

// 総合ルール 第2部 第20章 1-4-a（ADR-0006）
describe('登場', () => {
  it('プレイされたユニットが置かれると、そのユニット自身の「登場した時」の能力が誘発する', () => {
    const unit = instantiate({ id: 'ユニット', card: appearingUnit, owner: '先攻' })
    const after = stateOf(play(readyToPlay([unit], twoEnergies()), { card: 'ユニット', square: homeSquare }))

    expect(after.bank.map((banked) => banked.source)).toEqual(['ユニット'])
  })

  it('他のユニットの「登場した時」の能力は誘発しない', () => {
    const newUnit = instantiate({ id: '新入り', card: appearingUnit, owner: '先攻' })
    const already = instantiate({ id: '先客', card: appearingUnit, owner: '先攻' })
    const state = putOnSquare(readyToPlay([newUnit], twoEnergies()), centerSquare, already)

    const after = stateOf(play(state, { card: '新入り', square: homeSquare }))

    expect(after.bank.map((banked) => banked.source)).toEqual(['新入り'])
  })

  // CONTEXT.md「登場」: 「置かれる」の一部でしかない――効果によってスクエアに置かれる場合と
  // 区別する。効果によるスクエアへの配置は `putOnSquare` を直接使う（`duel.ts` 参照）。
  // `putOnSquare` はどこからも「登場した時」を誘発させないことそのものを保証する
  // （`bank.ts` の `triggerAppearance` を呼ぶのは `play.ts` だけ）。将来、効果の実装時に
  // 誰かが誤って `putOnSquare` の側に誘発を足してしまわないよう、その境目をここで固定する。
  it('効果でスクエアに置かれた場合は誘発しない', () => {
    const unit = instantiate({ id: 'ユニット', card: appearingUnit, owner: '先攻' })
    const state = putOnSquare(emptyDuelState(), homeSquare, unit)

    expect(state.triggered).toEqual([])
    expect(state.bank).toEqual([])
  })
})

/**
 * 総合ルール 第2部 第20章 1-4-a（ADR-0006、ADR-0037）。
 *
 * 「味方が登場した時」は、登場した本人だけでなく、同じ支配者のスクエアのユニット全員が見る。
 * プレイされてスクエアに置かれたユニットは、その時点でスクエアにある自分のユニットなので、
 * 本人も数に入る。
 */
describe('味方の登場', () => {
  /** 「味方が登場した時」に誘発する能力を持つレベル 2 の赤いユニット。 */
  const allyWatcher = defineUnit({
    name: 'テスト・味方の登場を見るユニット',
    level: 2,
    colors: ['赤'],
    bp: 1000,
    sp: 1000,
    abilities: [triggeredAbility('味方が登場した時', function* () {})],
  })

  /** 「他の味方が登場した時」に誘発する能力を持つレベル 2 の赤いユニット。自分自身の登場は除く。 */
  const otherAllyWatcher = defineUnit({
    name: 'テスト・他の味方の登場を見るユニット',
    level: 2,
    colors: ['赤'],
    bp: 1000,
    sp: 1000,
    abilities: [
      triggeredAbility(
        '味方が登場した時',
        function* () {},
        (occasion, _controller, self) => occasion.appeared.id !== self.id,
      ),
    ],
  })

  /** 誘発した能力の発生源。並びはルール上の意味を持たない（総合ルール 第4部 第7章 3）ので揃える。 */
  const sourcesOf = (state: DuelState) => state.bank.map((banked) => banked.source).sort()

  function resolvedAbilities(state: DuelState): number {
    return state.log.filter((recorded) => recorded.event.kind === '能力を解決した').length
  }

  /** 先攻が次に行動できるところまで、互いに優先権を放棄する。バンクにある能力はその間に解決される。 */
  function untilActiveMayAct(state: DuelState): DuelState {
    let current = state
    while (current.bank.length > 0 || current.turn.priority !== '先攻') current = passPriority(current, chooseFirst)
    return current
  }

  it('同じ支配者のスクエアのユニット全員の「味方が登場した時」の能力が誘発する', () => {
    const newUnit = instantiate({ id: '新入り', card: redUnit, owner: '先攻' })
    const state = [
      [otherHomeSquare, instantiate({ id: '見張り1', card: allyWatcher, owner: '先攻' })] as const,
      [centerSquare, instantiate({ id: '見張り2', card: allyWatcher, owner: '先攻' })] as const,
    ].reduce((board, [square, card]) => putOnSquare(board, square, card), readyToPlay([newUnit], twoEnergies()))

    const after = stateOf(play(state, { card: '新入り', square: homeSquare }))

    expect(sourcesOf(after)).toEqual(['見張り1', '見張り2'])
  })

  it('登場した本人が持つ「味方が登場した時」の能力も誘発する', () => {
    const unit = instantiate({ id: '新入り', card: allyWatcher, owner: '先攻' })

    const after = stateOf(play(readyToPlay([unit], twoEnergies()), { card: '新入り', square: homeSquare }))

    expect(sourcesOf(after)).toEqual(['新入り'])
  })

  // 相手のユニットから見れば、登場したのは敵である。
  it('相手の支配するユニットの能力は誘発しない', () => {
    const newUnit = instantiate({ id: '新入り', card: redUnit, owner: '先攻' })
    const theirs = instantiate({ id: '相手の見張り', card: allyWatcher, owner: '後攻' })
    const state = putOnSquare(readyToPlay([newUnit], twoEnergies()), enemySquare, theirs)

    const after = stateOf(play(state, { card: '新入り', square: homeSquare }))

    expect(sourcesOf(after)).toEqual([])
  })

  describe('きっかけの絞り込みで「他の味方が登場した時」に限る', () => {
    it('他の味方が登場したなら誘発する', () => {
      const newUnit = instantiate({ id: '新入り', card: redUnit, owner: '先攻' })
      const already = instantiate({ id: '見張り', card: otherAllyWatcher, owner: '先攻' })
      const state = putOnSquare(readyToPlay([newUnit], twoEnergies()), otherHomeSquare, already)

      const after = stateOf(play(state, { card: '新入り', square: homeSquare }))

      expect(sourcesOf(after)).toEqual(['見張り'])
    })

    it('自分自身が登場しても誘発しない', () => {
      const unit = instantiate({ id: '新入り', card: otherAllyWatcher, owner: '先攻' })

      const after = stateOf(play(readyToPlay([unit], twoEnergies()), { card: '新入り', square: homeSquare }))

      expect(sourcesOf(after)).toEqual([])
    })
  })

  it('きっかけは、置かれたスクエア・プレイされたゾーン・登場したユニットを持つ', () => {
    const seen: unknown[] = []
    const recorder = defineUnit({
      name: 'テスト・きっかけを写すユニット',
      level: 2,
      colors: ['赤'],
      bp: 1000,
      sp: 1000,
      abilities: [
        triggeredAbility(
          '味方が登場した時',
          function* () {},
          ({ square, from, appeared }) => {
            seen.push({ square, from, id: appeared.id, controller: appeared.controller, at: appeared.square })
            return true
          },
        ),
      ],
    })
    const newUnit = instantiate({ id: '新入り', card: redUnit, owner: '先攻' })
    const already = instantiate({ id: '見張り', card: recorder, owner: '先攻' })
    const state = putOnSquare(readyToPlay([newUnit], twoEnergies()), otherHomeSquare, already)

    play(state, { card: '新入り', square: homeSquare })

    expect(seen).toEqual([{ square: homeSquare, from: '手札', id: '新入り', controller: '先攻', at: homeSquare }])
  })

  // 総合ルール 第2部 第21章 3-3。プレイされたゾーンは、登場した本人の「登場した時」と同じく
  // 出来事の瞬間に捕まえて渡す。
  it('プランゾーンからプレイされた味方の登場では、きっかけのプレイされたゾーンがプランゾーンになる', () => {
    const fromPlanWatcher = defineUnit({
      name: 'テスト・プランゾーンからの味方の登場を見るユニット',
      level: 2,
      colors: ['赤'],
      bp: 1000,
      sp: 1000,
      abilities: [triggeredAbility('味方が登場した時', function* () {}, (occasion) => occasion.from === 'プランゾーン')],
    })
    const already = instantiate({ id: '見張り', card: fromPlanWatcher, owner: '先攻' })
    const board = putOnSquare(readyToPlay([], twoEnergies()), otherHomeSquare, already)
    const dreamer = (id: string) => instantiate({ id, card: dreamingUnit, owner: '先攻' })

    const fromPlan = play(putInZone(board, '先攻', 'プランゾーン', [dreamer('プランの主')]), {
      card: 'プランの主',
      square: homeSquare,
    })
    const fromHand = play(putInZone(board, '先攻', '手札', [dreamer('手札の主')]), { card: '手札の主', square: homeSquare })

    expect(sourcesOf(stateOf(fromPlan))).toEqual(['見張り'])
    expect(sourcesOf(stateOf(fromHand))).toEqual([])
  })

  // 総合ルール 第4部 第12章 2。登場したユニットは、置かれた直後の、継続効果を適用した後のデータで渡る。
  it('継続効果で属性とＢＰが変わる盤面に登場した時は、変わった後の値を絞り込みが読める', () => {
    const seen: { readonly bp: number; readonly attributes: readonly string[] }[] = []
    const strengtheningWatcher = defineUnit({
      name: 'テスト・味方を強くして登場を見るユニット',
      level: 2,
      colors: ['赤'],
      bp: 1000,
      sp: 1000,
      abilities: [
        modifying((duel) => duel.allies().map((ally) => bpPlus(ally, 500))),
        attributeAdding((duel) => duel.allies().map((ally) => alsoTreatedAs(ally, 'テスト属性'))),
        triggeredAbility(
          '味方が登場した時',
          function* () {},
          ({ appeared }) => {
            seen.push({ bp: appeared.card.bp, attributes: appeared.card.attributes })
            return true
          },
        ),
      ],
    })
    const newUnit = instantiate({ id: '新入り', card: redUnit, owner: '先攻' })
    const already = instantiate({ id: '見張り', card: strengtheningWatcher, owner: '先攻' })
    const state = putOnSquare(readyToPlay([newUnit], twoEnergies()), otherHomeSquare, already)

    play(state, { card: '新入り', square: homeSquare })

    expect(seen).toEqual([{ bp: 1500, attributes: ['テスト属性'] }])
  })

  // 総合ルール 第4部 第7章 6。誘発イベントを満たすたびに 1 度ずつ誘発する。
  it('同じターンに味方が 2 回登場すれば、2 回誘発して 2 回解決される', () => {
    const hand = ['新入り1', '新入り2'].map((id) => instantiate({ id, card: redUnit, owner: '先攻' }))
    const energies = [...twoEnergies(), energy('赤エネ2', '赤'), energy('青エネ2', '青')]
    const already = instantiate({ id: '見張り', card: allyWatcher, owner: '先攻' })
    const state = putOnSquare(readyToPlay(hand, energies), centerSquare, already)

    const once = untilActiveMayAct(stateOf(play(state, { card: '新入り1', square: homeSquare })))
    const twice = untilActiveMayAct(stateOf(play(once, { card: '新入り2', square: otherHomeSquare })))

    expect(resolvedAbilities(once)).toBe(1)
    expect(resolvedAbilities(twice)).toBe(2)
    expect(twice.turn).toEqual(state.turn)
  })

  describe('これまでの「登場した時」は変わらない', () => {
    it('「登場した時」だけを持つユニットが、能力を持たない味方のいる盤面に登場すれば、誘発するのは本人の 1 件だけ', () => {
      const newUnit = instantiate({ id: '新入り', card: appearingUnit, owner: '先攻' })
      const already = instantiate({ id: '先客', card: redUnit, owner: '先攻' })
      const state = putOnSquare(readyToPlay([newUnit], twoEnergies()), otherHomeSquare, already)

      const after = stateOf(play(state, { card: '新入り', square: homeSquare }))

      expect(after.bank.map(({ source, ability }) => [source, ability.kind === '誘発型能力' && ability.event])).toEqual(
        [['新入り', '登場した時']],
      )
    })

    it('味方の「登場した時」は、「味方が登場した時」が足されても誘発しない', () => {
      const newUnit = instantiate({ id: '新入り', card: allyWatcher, owner: '先攻' })
      const already = instantiate({ id: '先客', card: appearingUnit, owner: '先攻' })
      const state = putOnSquare(readyToPlay([newUnit], twoEnergies()), otherHomeSquare, already)

      const after = stateOf(play(state, { card: '新入り', square: homeSquare }))

      expect(sourcesOf(after)).toEqual(['新入り'])
    })

    // 総合ルール 第4部 第7章 3、第8章 1-1。同時にバンクに入り、どれから解決するかは支配者が選ぶ。
    it.each(['新入り', '見張り'])(
      '本人の「登場した時」と味方の「味方が登場した時」は同時にバンクに入り、支配者は %s の能力から解決できる',
      (first) => {
        const newUnit = instantiate({ id: '新入り', card: appearingUnit, owner: '先攻' })
        const already = instantiate({ id: '見張り', card: allyWatcher, owner: '先攻' })
        const state = putOnSquare(readyToPlay([newUnit], twoEnergies()), otherHomeSquare, already)
        const chooseThat: Chooser = (candidates, _player, purpose) =>
          purpose === '解決する能力'
            ? candidates.find((candidate) => (candidate as { source?: string }).source === first)
            : candidates[0]

        const banked = stateOf(play(state, { card: '新入り', square: homeSquare }))
        // 優先権は非アクティブプレイヤーにある。両者が続けて放棄すると、能力が 1 つ解決される。
        const resolved = passPriority(passPriority(banked, chooseThat), chooseThat)

        expect(sourcesOf(banked)).toEqual(['新入り', '見張り'].sort())
        expect(sourcesOf(resolved)).toEqual(['新入り', '見張り'].filter((source) => source !== first))
      },
    )
  })
})

// 総合ルール 第2部 第20章 1-1（ADR-0006）
describe('カードをプレイできる時', () => {
  const unit = () => instantiate({ id: 'ユニット', card: redUnit, owner: '先攻' })
  const declaration: PlayDeclaration = { card: 'ユニット', square: homeSquare }

  /** 先攻の手札にユニット 1 枚とエネルギー 2 枚を置いた盤面。 */
  function ready(state: DuelState): DuelState {
    return putInZone(putInZone(state, '先攻', '手札', [unit()]), '先攻', 'エネルギーゾーン', twoEnergies())
  }

  it('メインフェイズでなければプレイできない', () => {
    expect(violationOf(play(ready(phaseReadyToAct('エネルギーフェイズ')), declaration))).toBe('行える時ではない')
  })

  it('優先権を持っていなければプレイできない', () => {
    // メインフェイズの始めには非アクティブプレイヤーに優先権が発生している。
    expect(violationOf(play(ready(phaseBegun('メインフェイズ')), declaration))).toBe('行える時ではない')
  })

  // 総合ルール 第3部 第8章 2: バンクが空の時にだけ行える。
  it('バンクに能力があればプレイできない', () => {
    const state = readyToPlay([unit()], twoEnergies())
    const banked: DuelState = {
      ...state,
      bank: [
        {
          ability: { kind: '誘発型能力', event: 'ターンの終わり', effect: function* () {} },
          source: 'x',
          controller: '先攻',
          self: { id: 'x', square: homeSquare, card: redUnit, controller: '先攻' },
        },
      ],
    }

    expect(violationOf(play(banked, declaration))).toBe('行える時ではない')
  })

  it('手札にもプランゾーンにもないカードはプレイできない', () => {
    expect(violationOf(play(readyToPlay([], twoEnergies()), declaration))).toBe('そのゾーンにない')
  })
})

// 総合ルール 第2部 第20章 2（ADR-0006）
describe('ストラテジーのプレイ', () => {
  /** 敵が 1 枚いる盤面で、ストラテジーをプレイした結果。 */
  function played(): ActionOutcome {
    const strategy = instantiate({ id: 'ストラテジー', card: redStrategy, owner: '先攻' })
    const enemy = instantiate({ id: '敵', card: redUnit, owner: '後攻' })
    const state = putOnSquare(readyToPlay([strategy], twoEnergies()), enemySquare, enemy)

    return play(state, { card: 'ストラテジー' })
  }

  // 総合ルール 第2部 第20章 2-4
  it('リゾルブゾーンで解決され、テキストの効果が実行される', () => {
    const after = stateOf(played())

    expect(cardsOn(after, enemySquare)).toEqual([])
    expect(idsOf(cardsIn(after, '後攻', '捨札'))).toEqual(['敵'])
  })

  // 総合ルール 第4部 第8章 2-7、第2部 第21章 12-3
  it('解決の最後にリゾルブゾーンから持ち主の捨札に置かれる', () => {
    const after = stateOf(played())

    expect(cardsInResolveZone(after)).toEqual([])
    expect(idsOf(cardsIn(after, '先攻', '捨札'))).toEqual(['ストラテジー'])
  })

  // 総合ルール 第1部 第2章 3-2
  it('コストとしてエネルギーが 1 枚フリーズされる', () => {
    const energies = cardsIn(stateOf(played()), '先攻', 'エネルギーゾーン')

    expect(energies.filter((each) => each.orientation === 'フリーズ')).toHaveLength(1)
  })
})

// 総合ルール 第2部 第20章 3-1〜3-4（ADR-0006）
describe('トラップとしてのプレイ', () => {
  const trap = () => instantiate({ id: 'トラップ', card: redTrap, owner: '先攻' })

  // 総合ルール 第2部 第20章 3-2: レベルを満たす必要も、コストを支払う必要もない。
  it('エネルギーが 1 枚も無くてもプレイできる', () => {
    const after = stateOf(playAsTrap(readyToPlay([trap()]), 'トラップ'))

    expect(idsOf(cardsIn(after, '先攻', 'トラップゾーン'))).toEqual(['トラップ'])
    expect(cardsIn(after, '先攻', 'エネルギーゾーン')).toEqual([])
  })

  // 総合ルール 第2部 第20章 3-4
  it('自分のトラップゾーンにリリース状態で置かれる', () => {
    const after = stateOf(playAsTrap(readyToPlay([trap()]), 'トラップ'))

    expect(cardsIn(after, '先攻', 'トラップゾーン')[0]?.orientation).toBe('リリース')
  })

  // 総合ルール 第2部 第20章 3-1: トラップ以外のカードもトラップとしてプレイできる。
  it('ユニットもトラップとしてプレイできる', () => {
    const unit = instantiate({ id: 'ユニット', card: redUnit, owner: '先攻' })

    const after = stateOf(playAsTrap(readyToPlay([unit]), 'ユニット'))

    expect(idsOf(cardsIn(after, '先攻', 'トラップゾーン'))).toEqual(['ユニット'])
  })

  // 総合ルール 第2部 第20章 3-1: 自分のトラップゾーンにカードがなければプレイできる。
  it('トラップゾーンにすでにカードがあればプレイできない', () => {
    const set = stateOf(playAsTrap(readyToPlay([trap()]), 'トラップ'))
    const another = instantiate({ id: '2 枚目', card: redTrap, owner: '先攻' })
    // 1 枚目をプレイした時点で優先権が非アクティブプレイヤーに移っているので戻す。
    const ready = putInZone(passPriority(set, chooseFirst), '先攻', '手札', [another])

    expect(violationOf(playAsTrap(ready, '2 枚目'))).toBe('トラップゾーンが空ではない')
  })

  // 総合ルール 第2部 第20章 3-1: 夢のあるカードであっても、プランゾーンからプレイして
  // トラップゾーンに置くことはできない。
  it('プランゾーンからはプレイできない', () => {
    const dreaming = instantiate({ id: '夢', card: dreamingUnit, owner: '先攻' })
    const state = putInZone(readyToPlay([]), '先攻', 'プランゾーン', [dreaming])

    expect(violationOf(playAsTrap(state, '夢'))).toBe('そのゾーンにない')
  })

  it('トラップは種別のままではプレイできない', () => {
    expect(violationOf(play(readyToPlay([trap()], twoEnergies()), { card: 'トラップ' }))).toBe(
      'トラップとしてしかプレイできない',
    )
  })
})

// 総合ルール 第2部 第20章 3-8〜3-11（ADR-0006）
describe('トラップの発動', () => {
  /**
   * トラップゾーンに、発動する権利を得ているトラップがあり、敵が 1 枚いる盤面。
   *
   * 権利をどう得るか（侵入、総合ルール 3-6・3-8）はここでは検証しない。コスト・レベル・
   * 優先権の挙動を見るテストなので、`trapConditionsMet` に直接足して権利がある前提にする。
   */
  function armed(energies: readonly CardInstance[] = twoEnergies()): DuelState {
    const trap = instantiate({ id: 'トラップ', card: redTrap, owner: '先攻' })
    const enemy = instantiate({ id: '敵', card: redUnit, owner: '後攻' })
    const state = putInZone(putInZone(mainPhase(), '先攻', 'トラップゾーン', [trap]), '先攻', 'エネルギーゾーン', energies)
    return { ...putOnSquare(state, enemySquare, enemy), trapConditionsMet: [conditionMet('トラップ')] }
  }

  // 総合ルール 第2部 第20章 3-11
  it('リゾルブゾーンで解決され、持ち主の捨札に置かれる', () => {
    const after = stateOf(activateTrap(armed(), 'トラップ', chooseFirst))

    expect(cardsIn(after, '先攻', 'トラップゾーン')).toEqual([])
    expect(cardsInResolveZone(after)).toEqual([])
    expect(idsOf(cardsIn(after, '先攻', '捨札'))).toEqual(['トラップ'])
  })

  it('テキストの効果が実行される', () => {
    expect(cardsOn(stateOf(activateTrap(armed(), 'トラップ', chooseFirst)), enemySquare)).toEqual([])
  })

  // 総合ルール 第2部 第20章 3-10
  it('コストとしてエネルギーが 1 枚フリーズされる', () => {
    const energies = cardsIn(stateOf(activateTrap(armed(), 'トラップ', chooseFirst)), '先攻', 'エネルギーゾーン')

    expect(energies.filter((each) => each.orientation === 'フリーズ')).toHaveLength(1)
  })

  // 総合ルール 第2部 第20章 3-9
  it('レベルを満たしていなければ発動できない', () => {
    expect(violationOf(activateTrap(armed([energy('赤エネ', '赤')]), 'トラップ', chooseFirst))).toBe(
      'レベルを満たしていない',
    )
  })

  // 総合ルール 第2部 第20章 3-8: 自分のメインフェイズ中に限らず、優先権を持った時に
  // 発動できる。
  it('優先権を持っていれば、自分のメインフェイズでなくても発動できる', () => {
    // メインフェイズの始めは非アクティブプレイヤーである後攻に優先権がある。
    const trap = instantiate({ id: 'トラップ', card: redTrap, owner: '後攻' })
    const state = putInZone(
      putInZone(phaseBegun('メインフェイズ'), '後攻', 'トラップゾーン', [trap]),
      '後攻',
      'エネルギーゾーン',
      [energy('赤エネ', '赤'), energy('青エネ', '青')].map((each) => ({ ...each, owner: '後攻' }) as const),
    )

    expect(
      stateOf(activateTrap({ ...state, trapConditionsMet: [conditionMet('トラップ')] }, 'トラップ', chooseFirst))
        .turn.priority,
    ).toBe('後攻')
  })

  it('優先権を持っていないプレイヤーのトラップは発動されない', () => {
    // 先攻に優先権がある盤面で、後攻のトラップゾーンにあるトラップを発動しようとする。
    const trap = instantiate({ id: '相手のトラップ', card: redTrap, owner: '後攻' })
    const state = putInZone(mainPhase(), '後攻', 'トラップゾーン', [trap])

    expect(violationOf(activateTrap(state, '相手のトラップ', chooseFirst))).toBe('そのゾーンにない')
  })

  // 総合ルール 第2部 第20章 3-6: 発動条件が有効になるのはトラップだけである。
  it('トラップ以外のカードは、トラップゾーンにあっても発動できない', () => {
    const unit = instantiate({ id: 'ユニット', card: redUnit, owner: '先攻' })
    const state = putInZone(
      putInZone(mainPhase(), '先攻', 'トラップゾーン', [unit]),
      '先攻',
      'エネルギーゾーン',
      twoEnergies(),
    )

    expect(violationOf(activateTrap(state, 'ユニット', chooseFirst))).toBe('発動できるカードではない')
  })
})

// 総合ルール 第2部 第20章 3-6・3-11、第4部 第8章 2-5（ADR-0006）
describe('発動したトラップの効果に渡されるきっかけ', () => {
  /** 後攻が支配する、そのスクエアにいるユニット。先攻から見た敵になる。 */
  function enemyAt(id: string, square: Square): UnitOnSquare {
    return { id, square, card: redUnit, controller: '後攻' }
  }

  /** 先攻から見た味方エリアの、`homeSquare` 以外の 2 つのスクエア。 */
  const besideHome: Square = { row: 0, column: 0 }
  const alsoBesideHome: Square = { row: 0, column: 2 }

  /**
   * 侵入してきた敵と同じエリアにいる敵全員を破壊する、レベル 1 の赤いトラップ。
   *
   * エリアは、解決する時の盤面ではなくきっかけの写しから取る。侵入してきたユニットは
   * 発動するまでにスクエアを離れうるためである（`ability.ts` の `IntrusionOccasion`）。
   * 対象になる敵のほうは、解決する時の盤面から取る。
   */
  const areaTrap = defineTrap({
    name: 'テスト・エリアトラップ',
    level: 1,
    colors: ['赤'],
    triggerIcon: { kind: '侵入', squares: [] },
    effect: function* (duel, occasion) {
      const invaded = areaOf(duel.controller, occasion.invader.square)
      for (const enemy of duel.enemies().filter((each) => areaOf(duel.controller, each.square) === invaded)) {
        yield* destroy(enemy)
      }
    },
  })

  /**
   * 侵入してきた敵そのものを破壊する、レベル 1 の赤いトラップ。
   *
   * トリガーアイコンは後攻が支配することを想定した向きで持つ。盤面に固定すると
   * `homeSquare` になる（`board.ts` の `squareFromView`）。
   */
  const invaderTrap = defineTrap({
    name: 'テスト・侵入者トラップ',
    level: 1,
    colors: ['赤'],
    triggerIcon: { kind: '侵入', squares: [{ row: 2, column: 1 }] },
    effect: function* (_duel, occasion) {
      yield* destroy(occasion.invader)
    },
  })

  /**
   * そのトラップが先攻のトラップゾーンにあり、そのきっかけで発動条件が満たされている盤面。
   *
   * `onSquares` に渡したユニットだけがスクエアにいる。侵入してきたユニットを渡さなければ、
   * 発動するまでにスクエアを離れていた場合になる。
   */
  function armedWith(
    card: TrapCard,
    invader: UnitOnSquare,
    onSquares: readonly UnitOnSquare[],
  ): DuelState {
    const trap = instantiate({ id: 'トラップ', card, owner: '先攻' })
    const armed = putInZone(
      putInZone(mainPhase(), '先攻', 'トラップゾーン', [trap]),
      '先攻',
      'エネルギーゾーン',
      twoEnergies(),
    )
    const placed = onSquares.reduce(
      (state, unit) =>
        putOnSquare(state, unit.square, instantiate({ id: unit.id, card: unit.card, owner: unit.controller })),
      armed,
    )
    return { ...placed, trapConditionsMet: [conditionMet('トラップ', invader)] }
  }

  it('侵入されたスクエアを見て、そのエリアにいる敵全員を対象にできる', () => {
    const invader = enemyAt('侵入者', besideHome)
    const state = armedWith(areaTrap, invader, [
      invader,
      enemyAt('同じエリアの敵', alsoBesideHome),
      enemyAt('別のエリアの敵', centerSquare),
    ])

    const after = stateOf(activateTrap(state, 'トラップ', chooseFirst))

    expect(cardsOn(after, besideHome)).toEqual([])
    expect(cardsOn(after, alsoBesideHome)).toEqual([])
    expect(idsOf(cardsOn(after, centerSquare))).toEqual(['別のエリアの敵'])
  })

  // 盤面に残っていても、どのユニットが引き金だったかは盤面からは見分けられない。きっかけに
  // 載せて手渡したものは、効果から対象にできる（`resolve.ts` の `EffectContext.handed`）。
  it('侵入してきた敵そのものを対象にできる', () => {
    const invader = enemyAt('侵入者', besideHome)
    const state = armedWith(invaderTrap, invader, [invader, enemyAt('別の敵', alsoBesideHome)])

    const after = stateOf(activateTrap(state, 'トラップ', chooseFirst))

    expect(cardsOn(after, besideHome)).toEqual([])
    expect(idsOf(cardsOn(after, alsoBesideHome))).toEqual(['別の敵'])
  })

  // ここまでは発動条件が満たされた状態を直接組み立てているので、登場から発動までを通して
  // 1 本確かめる。侵入させた側（`placePlayedUnit`）が写したユニットが、そのまま効果に
  // 渡ることを見る。
  it('登場によって侵入した敵を、発動したトラップの効果が対象にできる', () => {
    const trap = instantiate({ id: 'トラップ', card: invaderTrap, owner: '後攻' })
    const state = putInZone(
      putInZone(
        putInZone(putInZone(mainPhase(), '後攻', 'トラップゾーン', [trap]), '先攻', '手札', [
          instantiate({ id: '侵入するユニット', card: redUnit, owner: '先攻' }),
        ]),
        '先攻',
        'エネルギーゾーン',
        twoEnergies(),
      ),
      '後攻',
      'エネルギーゾーン',
      [{ ...energy('後攻エネ', '赤'), owner: '後攻', controller: '後攻' }],
    )

    const played = stateOf(play(state, { card: '侵入するユニット', square: homeSquare }))
    const after = stateOf(activateTrap(played, 'トラップ', chooseFirst))

    expect(idsOf(cardsOn(played, homeSquare))).toEqual(['侵入するユニット'])
    expect(cardsOn(after, homeSquare)).toEqual([])
  })

  // 総合ルール 第4部 第8章 2-5 は誘発型能力についての規定で、トラップの発動（同 第2部
  // 第20章 3-8）に対応する条文は無い。侵入してきたユニットが退場していても発動し、エリアは
  // きっかけに写した侵入時のスクエアから取る、と決めている。
  it('侵入してきたユニットが退場していても、そのエリアの敵は対象になる', () => {
    const gone = enemyAt('退場した侵入者', besideHome)
    const state = armedWith(areaTrap, gone, [
      enemyAt('同じエリアの敵', alsoBesideHome),
      enemyAt('別のエリアの敵', centerSquare),
    ])

    const after = stateOf(activateTrap(state, 'トラップ', chooseFirst))

    expect(cardsOn(after, alsoBesideHome)).toEqual([])
    expect(idsOf(cardsOn(after, centerSquare))).toEqual(['別のエリアの敵'])
  })
})

// 総合ルール 第2部 第20章 3-6・3-8（ADR-0006）
describe('トラップの発動条件（侵入）', () => {
  // 中央エリアのスクエアは先攻・後攻どちらから見ても同じ位置なので、トリガーアイコンが
  // 支配者から見た向きで解釈されること（`board.ts` の `squareFromView`）に関わらず、
  // ここでは絶対のスクエアとして中央エリアのスクエアを使う。
  const intrusionTrap = defineTrap({
    name: 'テスト・侵入トラップ',
    level: 1,
    triggerIcon: { kind: '侵入', squares: [centerSquare] },
  })

  /** 後攻のトラップゾーンに侵入トラップがある、先攻が行動できるメインフェイズの盤面。 */
  function readyWithOpponentTrap(): DuelState {
    const trap = instantiate({ id: 'トラップ', card: intrusionTrap, owner: '後攻' })
    return putInZone(
      putInZone(putInZone(mainPhase(), '後攻', 'トラップゾーン', [trap]), '先攻', '手札', [
        instantiate({ id: 'ユニット', card: redUnit, owner: '先攻' }),
      ]),
      '先攻',
      'エネルギーゾーン',
      twoEnergies(),
    )
  }

  it('相手のユニットがトリガーアイコンのスクエアに登場すると、発動する権利を得る', () => {
    const after = stateOf(play(readyWithOpponentTrap(), { card: 'ユニット', square: centerSquare }))

    expect(trapsMet(after)).toEqual(['トラップ'])
  })

  it('トリガーアイコンに描かれていないスクエアに登場しても権利を得ない', () => {
    const after = stateOf(play(readyWithOpponentTrap(), { card: 'ユニット', square: homeSquare }))

    expect(trapsMet(after)).toEqual([])
  })

  // 「相手のユニットが」なので、トラップの支配者自身が自分のユニットをそのスクエアに
  // 置いても侵入にならない。
  it('自分のユニットが同じスクエアに登場しても権利を得ない', () => {
    const trap = instantiate({ id: 'トラップ', card: intrusionTrap, owner: '先攻' })
    const state = putInZone(
      putInZone(putInZone(mainPhase(), '先攻', 'トラップゾーン', [trap]), '先攻', '手札', [
        instantiate({ id: 'ユニット', card: redUnit, owner: '先攻' }),
      ]),
      '先攻',
      'エネルギーゾーン',
      twoEnergies(),
    )

    const after = stateOf(play(state, { card: 'ユニット', square: centerSquare }))

    expect(trapsMet(after)).toEqual([])
  })

  // 総合ルール 第4部 第6章 1-5: 解決の後、非アクティブプレイヤーが優先権を獲得する。
  // 権利を得たのはそのトラップの支配者である後攻なので、そのまま発動できる。
  it('権利を得た直後、優先権を得た支配者はそのトラップを発動できる', () => {
    const played = stateOf(play(readyWithOpponentTrap(), { card: 'ユニット', square: centerSquare }))
    const state = putInZone(played, '後攻', 'エネルギーゾーン', [
      { ...energy('後攻エネ', '赤'), owner: '後攻', controller: '後攻' },
    ])

    expect(state.turn.priority).toBe('後攻')
    // 発動の後も、このターンの非アクティブプレイヤーである後攻に優先権が戻る
    // （総合ルール 第4部 第5章 2）。
    expect(stateOf(activateTrap(state, 'トラップ', chooseFirst)).turn.priority).toBe('後攻')
  })

  // 総合ルール 第2部 第20章 3-8「１度でも優先権をパスすると...権利を失います」
  it('権利を得たプレイヤーが優先権をパスすると、権利を失って発動できなくなる', () => {
    const played = stateOf(play(readyWithOpponentTrap(), { card: 'ユニット', square: centerSquare }))
    // 後攻がパスし、続けて先攻もパスして、後攻に優先権が戻ってくる（次のフェイズの始め）。
    const passedTwice = passPriority(passPriority(played, chooseFirst), chooseFirst)

    expect(passedTwice.turn.priority).toBe('後攻')
    expect(violationOf(activateTrap(passedTwice, 'トラップ', chooseFirst))).toBe('発動する権利がない')
  })

  // 攻撃はバトルで、スマッシュはスマッシュの行動で、発動条件が満たされる（ADR-0039）。ユニットが
  // 置かれただけ（バトルが発生しない場面）では権利を得ず、発動もできない。
  it.each([
    ['攻撃', defineTrap({ name: 'テスト・攻撃トラップ', level: 1, triggerIcon: { kind: '攻撃' } })],
    ['スマッシュ', defineTrap({ name: 'テスト・スマッシュトラップ', level: 1, triggerIcon: { kind: 'スマッシュ' } })],
  ])('%sのトラップは、相手のユニットが登場しても権利を得ず、発動できない', (_kind, card) => {
    const trap = instantiate({ id: 'トラップ', card, owner: '後攻' })
    const state = putInZone(
      putInZone(putInZone(mainPhase(), '後攻', 'トラップゾーン', [trap]), '先攻', '手札', [
        instantiate({ id: 'ユニット', card: redUnit, owner: '先攻' }),
      ]),
      '先攻',
      'エネルギーゾーン',
      twoEnergies(),
    )

    const played = stateOf(play(state, { card: 'ユニット', square: centerSquare }))

    expect(trapsMet(played)).toEqual([])
    expect(violationOf(activateTrap(played, 'トラップ', chooseFirst))).toBe('発動する権利がない')
  })
})

// 総合ルール 第2部 第20章 3-8 ただし書き、第3部 第11章 5（ADR-0006）
describe('侵入と同時にバトルが発生した場合の権利', () => {
  /** 中央エリアのスクエアにトリガーアイコンを持つ、効果を持たない赤いレベル 1 のトラップ。 */
  const redIntrusionTrap = defineTrap({
    name: 'テスト・侵入トラップ（赤）',
    level: 1,
    colors: ['赤'],
    triggerIcon: { kind: '侵入', squares: [centerSquare] },
  })

  /**
   * 後攻のトラップゾーンに侵入トラップがあり、中央エリアのそのスクエアに後攻のユニットが
   * いる、先攻が行動できるメインフェイズの盤面。
   *
   * 先攻がそのスクエアにユニットをプレイすると、侵入によってトラップの発動条件が満たされる
   * のと同時に、支配者の異なるユニットが重なってバトルが発生する。
   */
  function readyToIntrudeIntoBattle(): DuelState {
    const trap = instantiate({ id: 'トラップ', card: redIntrusionTrap, owner: '後攻' })
    const defender = instantiate({ id: '守るユニット', card: redUnit, owner: '後攻' })
    const state = putInZone(
      putInZone(putInZone(mainPhase(), '後攻', 'トラップゾーン', [trap]), '先攻', '手札', [
        instantiate({ id: 'ユニット', card: redUnit, owner: '先攻' }),
      ]),
      '先攻',
      'エネルギーゾーン',
      twoEnergies(),
    )
    // トラップを発動するのは後攻なので、後攻にもコストにするエネルギーを持たせておく。
    const energized = putInZone(state, '後攻', 'エネルギーゾーン', [
      { ...energy('後攻エネ', '赤'), owner: '後攻', controller: '後攻' },
    ])
    return putOnSquare(energized, centerSquare, defender)
  }

  /** バトルが終了するまで、両方のプレイヤーが優先権を放棄し続けた盤面。 */
  function passUntilBattleEnds(state: DuelState): DuelState {
    let current = state
    while (current.battles.length > 0) current = passPriority(current, chooseFirst)
    return current
  }

  it('侵入と同時にバトルが発生する', () => {
    const played = stateOf(play(readyToIntrudeIntoBattle(), { card: 'ユニット', square: centerSquare }))

    expect(trapsMet(played)).toEqual(['トラップ'])
    expect(played.battles).not.toEqual([])
  })

  it('バトル中は、発動条件が満たされていても発動できない', () => {
    const played = stateOf(play(readyToIntrudeIntoBattle(), { card: 'ユニット', square: centerSquare }))

    // バトルの始めには非アクティブプレイヤーである後攻に優先権が発生する
    // （総合ルール 第3部 第12章 1）ので、発動を妨げているのは優先権ではない。
    expect(played.turn.priority).toBe('後攻')
    expect(violationOf(activateTrap(played, 'トラップ', chooseFirst))).toBe('発動する権利がない')
  })

  it('バトルが終了すると権利が発生し、発動できる', () => {
    const played = stateOf(play(readyToIntrudeIntoBattle(), { card: 'ユニット', square: centerSquare }))
    // バトル中の放棄では権利を失わない。失うなら、バトルの終了まで遅らせる意味が無くなる。
    const ended = passUntilBattleEnds(played)

    expect(ended.battles).toEqual([])
    expect(ended.turn.priority).toBe('後攻')
    expect(cardsIn(stateOf(activateTrap(ended, 'トラップ', chooseFirst)), '後攻', 'トラップゾーン')).toEqual([])
  })
})

/**
 * 総合ルール 第2部 第20章 3-6・3-8、第5部 第2章 2、ADR-0039（ADR-0006）。
 *
 * 効果によってユニットがスクエアに置かれた場合も、登場と同じく、相手が発動する権利・起動する
 * 権利を得る。どちらの条文も置き方を限っていない。
 */
describe('効果によってスクエアに置かれた時の権利', () => {
  /** 中央エリアのスクエアにトリガーアイコンを持つ、効果を持たない赤いレベル 1 のトラップ。 */
  const redIntrusionTrap = defineTrap({
    name: 'テスト・侵入トラップ（赤）',
    level: 1,
    colors: ['赤'],
    triggerIcon: { kind: '侵入', squares: [centerSquare] },
  })

  /** レベル 1 の赤い「勇気」。 */
  const courageUnit = defineUnit({
    name: 'テスト・勇気',
    level: 1,
    colors: ['赤'],
    bp: 1000,
    sp: 1000,
    abilities: [courage(4000)],
  })

  /** 自分の捨札にあるユニットを 1 枚選び、中央エリアのスクエアに置くレベル 2 の赤いストラテジー。 */
  const reviveIntoCenter = defineStrategy({
    name: 'テスト・中央へ戻すストラテジー',
    level: 2,
    colors: ['赤'],
    effect: function* (duel) {
      const card = yield* choose(duel.discardPile())
      if (card !== undefined) yield* placeOnSquare(card, centerSquare, 'リリースして置く')
    },
  })

  /**
   * 先攻がストラテジーをプレイできるメインフェイズの盤面。後攻のトラップゾーンには侵入トラップが、
   * 手札には「勇気」があり、どちらのコストにもなる赤いエネルギーを後攻が持っている。
   */
  function readyToRevive(): DuelState {
    const strategy = instantiate({ id: 'ストラテジー', card: reviveIntoCenter, owner: '先攻' })
    const withDiscard = putInZone(readyToPlay([strategy], twoEnergies()), '先攻', '捨札', [
      instantiate({ id: '戻るユニット', card: redUnit, owner: '先攻' }),
    ])
    const prepared = putInZone(withDiscard, '後攻', 'トラップゾーン', [
      instantiate({ id: 'トラップ', card: redIntrusionTrap, owner: '後攻' }),
    ])
    const withHand = putInZone(prepared, '後攻', '手札', [instantiate({ id: '勇気', card: courageUnit, owner: '後攻' })])
    return putInZone(withHand, '後攻', 'エネルギーゾーン', [
      { ...energy('後攻エネ', '赤'), owner: '後攻', controller: '後攻' },
    ])
  }

  it('相手が、トラップを発動することも「勇気」を起動することもできる', () => {
    const played = stateOf(play(readyToRevive(), { card: 'ストラテジー' }))

    expect(cardsOn(played, centerSquare).map((card) => card.id)).toEqual(['戻るユニット'])
    expect(played.turn.priority).toBe('後攻')
    expect(legalActions(played)).toContainEqual({ kind: 'トラップを発動する', card: 'トラップ' })
    expect(legalActions(played)).toContainEqual({ kind: '「勇気」を起動する', card: '勇気' })
  })
})

/**
 * 総合ルール 第4部 第7章 8 の裏返し（ADR-0006）。
 *
 * 「プランゾーンから登場した時」「味方エリアに登場した時」は、「～した時、～ならば」と
 * 書かれた条件付誘発型能力ではなく、**誘発イベントそのものに絞り込みが付いたもの**として
 * 扱う。誘発する時に 1 度だけ判定し、解決する時には確かめ直さない。
 */
describe('誘発イベントの絞り込み', () => {
  function planned(card: CardInstance): DuelState {
    return putInZone(readyToPlay([], twoEnergies()), '先攻', 'プランゾーン', [card])
  }

  const sourcesOf = (state: DuelState) => state.bank.map((banked) => banked.source)

  it('プランゾーンからプレイされたなら誘発する', () => {
    const state = planned(instantiate({ id: 'プランの主', card: fromPlanUnit, owner: '先攻' }))

    const after = stateOf(play(state, { card: 'プランの主', square: homeSquare }))

    expect(sourcesOf(after)).toEqual(['プランの主'])
  })

  /**
   * **プレイされたゾーンは登場した後には分からない。** プランゾーンにあったカードが動くと
   * そのプランゾーンは無くなる（総合ルール 第2部 第21章 3-3）ので、置かれた後の盤面を見て
   * 判定することはできない。出来事の瞬間に捕まえていることが、この 2 つのテストで分かる。
   */
  it('手札からプレイされたなら誘発しない', () => {
    const unit = instantiate({ id: '手札の主', card: fromPlanUnit, owner: '先攻' })
    const state = readyToPlay([unit], twoEnergies())

    const after = stateOf(play(state, { card: '手札の主', square: homeSquare }))

    expect(sourcesOf(after)).toEqual([])
  })

  // 総合ルール 第2部 第22章 6-1。エリアは支配者から見て判断する。
  it('味方エリアに置かれたなら誘発する', () => {
    const unit = instantiate({ id: 'ユニット', card: inHomeAreaUnit, owner: '先攻' })
    const state = readyToPlay([unit], twoEnergies())

    const after = stateOf(play(state, { card: 'ユニット', square: homeSquare }))

    expect(sourcesOf(after)).toEqual(['ユニット'])
  })

  it('味方エリア以外に置かれたなら誘発しない', () => {
    const unit = instantiate({ id: 'ユニット', card: inHomeAreaUnit, owner: '先攻' })
    const state = readyToPlay([unit], twoEnergies())

    const after = stateOf(play(state, { card: 'ユニット', square: centerSquare }))

    expect(sourcesOf(after)).toEqual([])
  })

  /**
   * きっかけを持つ誘発イベントは限られている（`ability.ts` の `Occasion`）。それ以外の
   * イベントに絞り込みを付けても確かめようがないので、黙って誘発させたり誘発させなかったり
   * せずに投げる。盤面から起こり得る状態ではなく、カードの書き間違いである。
   */
  it('きっかけを持たない誘発イベントに絞り込みが付いていれば、投げる', () => {
    const broken = defineUnit({
      name: 'テスト・きっかけの無いイベントに絞り込み',
      level: 1,
      colors: ['赤'],
      bp: 1000,
      sp: 1000,
      abilities: [
        // 型が止める（`trigger-condition.test.ts`）。止まらないよう通して作る。実行時の守りを確かめるため。
        // @ts-expect-error きっかけを持たない誘発イベントには絞り込みを付けられない
        triggeredAbility('スマッシュフェイズの始め', function* () {}, () => true),
      ],
    })
    const state = putOnSquare(mainPhase(), homeSquare, instantiate({ id: '壊れた', card: broken, owner: '先攻' }))

    expect(() => passPriority(passPriority(state, chooseFirst), chooseFirst)).toThrowError(
      'きっかけを持たない誘発イベントに絞り込みが付いている',
    )
  })

  it('絞り込みを持たない能力は、これまで通り誘発する', () => {
    const unit = instantiate({ id: 'ユニット', card: appearingUnit, owner: '先攻' })
    const state = readyToPlay([unit], twoEnergies())

    const after = stateOf(play(state, { card: 'ユニット', square: homeSquare }))

    expect(sourcesOf(after)).toEqual(['ユニット'])
  })
})

// 総合ルール 第5部 第1章 2（ADR-0006）
describe('プランゾーンからのプレイ', () => {
  /** そのカードがプランゾーンにある、メインフェイズの盤面。 */
  function planned(card: CardInstance): DuelState {
    return putInZone(readyToPlay([], twoEnergies()), '先攻', 'プランゾーン', [card])
  }

  it('「夢」を持つカードはプランゾーンからプレイできる', () => {
    const state = planned(instantiate({ id: '夢', card: dreamingUnit, owner: '先攻' }))

    const after = stateOf(play(state, { card: '夢', square: homeSquare }))

    expect(idsOf(cardsOn(after, homeSquare))).toEqual(['夢'])
    // プランゾーンにあるカードが他のゾーンに動いたので、プランゾーンはなくなる
    // （総合ルール 第2部 第21章 3-3）。
    expect(cardsIn(after, '先攻', 'プランゾーン')).toEqual([])
  })

  // 総合ルール 第4部 第12章 5-2 の(2)。与えられた「夢」も、プランゾーンからのプレイを許す。
  describe('与えられた「夢」', () => {
    const granted = (target: string): CreatedContinuousEffect => ({
      target,
      change: { kind: '能力の付与', ability: dream },
      until: 'ターンの終わりまで',
      controller: '先攻',
      createdIn: 1,
    })

    const withGrant = (target: string): DuelState => ({
      ...planned(instantiate({ id: '夢なし', card: redUnit, owner: '先攻' })),
      createdContinuousEffects: [granted(target)],
    })

    it('書かれた「夢」を持たなくても、与えられていればプランゾーンからプレイできる', () => {
      const after = stateOf(play(withGrant('夢なし'), { card: '夢なし', square: homeSquare }))

      expect(idsOf(cardsOn(after, homeSquare))).toEqual(['夢なし'])
      expect(cardsIn(after, '先攻', 'プランゾーン')).toEqual([])
    })

    it('プレイしてスクエアへ移ると、与えられた能力は取り除かれる', () => {
      const after = stateOf(play(withGrant('夢なし'), { card: '夢なし', square: homeSquare }))

      expect(after.createdContinuousEffects).toEqual([])
    })

    it('別のカードに与えられていても、プランゾーンのカードはプレイできない', () => {
      expect(violationOf(play(withGrant('別のカード'), { card: '夢なし', square: homeSquare }))).toBe(
        'プランゾーンからプレイできない',
      )
    })

    it('押せる手に、そのカードのプレイが現れる。与えられていなければ現れない', () => {
      const playsFromPlan = (state: DuelState) =>
        legalActions(state).some((action) => action.kind === 'カードをプレイする' && action.declaration.card === '夢なし')

      expect(playsFromPlan(withGrant('夢なし'))).toBe(true)
      expect(playsFromPlan(withGrant('別のカード'))).toBe(false)
    })

    // 総合ルール 第2部 第20章 3-1。「夢」のあるカードであっても、プランゾーンからトラップとしては
    // プレイできない。与えられた「夢」も同じ。
    it('トラップとしては、与えられていてもプランゾーンからプレイできない', () => {
      expect(violationOf(playAsTrap(withGrant('夢なし'), '夢なし'))).toBe('そのゾーンにない')
    })
  })

  it('「夢」を持たないカードはプランゾーンからプレイできない', () => {
    const state = planned(instantiate({ id: '夢なし', card: redUnit, owner: '先攻' }))

    expect(violationOf(play(state, { card: '夢なし', square: homeSquare }))).toBe(
      'プランゾーンからプレイできない',
    )
  })
})

// 総合ルール 第5部 第7章（ADR-0006、ADR-0087）
describe('「決意」', () => {
  /** 「決意」を持つレベル 2 の赤いユニット。 */
  const determinedUnit = defineUnit({
    name: 'テスト・決意ユニット',
    level: 2,
    colors: ['赤'],
    bp: 1000,
    sp: 1000,
    abilities: [determination],
  })

  /** 「決意」と「味方エリアに登場した時」に誘発する能力を持つレベル 2 の赤いユニット。 */
  const determinedInHomeUnit = defineUnit({
    name: 'テスト・決意の味方エリア登場ユニット',
    level: 2,
    colors: ['赤'],
    bp: 1000,
    sp: 1000,
    abilities: [
      determination,
      triggeredAbility(
        '登場した時',
        function* () {},
        (occasion, controller) => areaOf(controller, occasion.square) === '味方エリア',
      ),
    ],
  })

  const inHand = (card: UnitCard) => readyToPlay([instantiate({ id: 'ユニット', card, owner: '先攻' })], twoEnergies())

  const useInCenter: PlayDeclaration = { card: 'ユニット', square: centerSquare, determination: true }

  // 総合ルール 第5部 第7章 2
  it('使用して中央エリアへプレイしたユニットは、バトルが無くても捨札に置かれない', () => {
    const after = stateOf(play(inHand(determinedUnit), useInCenter))

    expect(idsOf(cardsOn(after, centerSquare))).toEqual(['ユニット'])
    expect(cardsIn(after, '先攻', '捨札')).toEqual([])
    expect(after.playedIntoCenter).toEqual([])
  })

  // 総合ルール 第5部 第7章 3
  it('使用せずに中央エリアへプレイすると、ルールエフェクトで持ち主の捨札に置かれる', () => {
    const after = stateOf(play(inHand(determinedUnit), { card: 'ユニット', square: centerSquare }))

    expect(cardsOn(after, centerSquare)).toEqual([])
    expect(idsOf(cardsIn(after, '先攻', '捨札'))).toEqual(['ユニット'])
  })

  // 総合ルール 第5部 第7章 1-1
  it('「夢」でプランゾーンからプレイする時も使用できる', () => {
    const dreamingDetermined = defineUnit({
      name: 'テスト・夢と決意のユニット',
      level: 2,
      colors: ['赤'],
      bp: 1000,
      sp: 1000,
      abilities: [dream, determination],
    })
    const state = putInZone(readyToPlay([], twoEnergies()), '先攻', 'プランゾーン', [
      instantiate({ id: 'ユニット', card: dreamingDetermined, owner: '先攻' }),
    ])

    const after = stateOf(play(state, useInCenter))

    expect(idsOf(cardsOn(after, centerSquare))).toEqual(['ユニット'])
  })

  /**
   * 総合ルール 第5部 第7章 2（ADR-0087）。味方エリアにプレイされた時と同じ扱いをするのは捨札に置く
   * ルールエフェクトについてで、置いたスクエアは中央エリアのままである。
   */
  it('使用して中央エリアへプレイしても、「味方エリアに登場した時」は誘発しない', () => {
    const after = stateOf(play(inHand(determinedInHomeUnit), useInCenter))

    expect(after.bank).toEqual([])
  })

  // 総合ルール 第5部 第7章 2
  it('中央エリア以外のスクエアでは使用できない', () => {
    const declaration: PlayDeclaration = { card: 'ユニット', square: homeSquare, determination: true }

    expect(violationOf(play(inHand(determinedUnit), declaration))).toBe('「決意」を使用できない')
  })

  it('「決意」を持たないユニットは使用できない', () => {
    expect(violationOf(play(inHand(redUnit), useInCenter))).toBe('「決意」を使用できない')
  })

  it('ユニット以外のプレイでは使用できない', () => {
    const state = readyToPlay([instantiate({ id: 'ストラテジー', card: redStrategy, owner: '先攻' })], twoEnergies())

    expect(violationOf(play(state, { card: 'ストラテジー', determination: true }))).toBe('「決意」を使用できない')
  })

  // 総合ルール 第4部 第12章 5-2 の(2)、第5部 第7章 2（ADR-0036）
  it('継続効果で「決意」を与えられたユニットは使用できる', () => {
    const granted: CreatedContinuousEffect = {
      target: 'ユニット',
      // 与える命令はまだ無いので、適用した後のデータが「決意」を持つ盤面を直接組み立てる。
      change: { kind: '能力の付与', ability: determination as unknown as typeof dream },
      until: 'ターンの終わりまで',
      controller: '先攻',
      createdIn: 1,
    }
    const state = { ...inHand(redUnit), createdContinuousEffects: [granted] }

    const after = stateOf(play(state, useInCenter))

    expect(idsOf(cardsOn(after, centerSquare))).toEqual(['ユニット'])
  })

  // 総合ルール 第5部 第7章 3
  it('押せる手は、中央エリアのスクエアごとに、使用する手と使用しない手の 2 つになる', () => {
    const playsOf = (state: DuelState) =>
      legalActions(state).flatMap((action) =>
        action.kind === 'カードをプレイする' && action.declaration.card === 'ユニット' ? [action.declaration] : [],
      )
    const row = (plays: readonly PlayDeclaration[], at: number) => plays.filter((each) => each.square?.row === at)

    const determined = playsOf(inHand(determinedUnit))
    expect(row(determined, 0).map((each) => each.determination)).toEqual([undefined, undefined, undefined])
    expect(row(determined, 1).map((each) => each.determination)).toEqual([true, undefined, true, undefined, true, undefined])
    expect(row(determined, 0).every((each) => !('determination' in each))).toBe(true)

    expect(playsOf(inHand(redUnit))).toHaveLength(6)
  })

  // ADR-0087
  it('使用したプレイの手の記録にだけ、「決意」を使用したことが残る', () => {
    const actionEvent = (state: DuelState) => state.log.flatMap(({ event }) => (event.kind === '行動した' ? [event] : []))[0]

    expect(actionEvent(stateOf(play(inHand(determinedUnit), useInCenter)))?.determination).toBe(true)
    expect(actionEvent(stateOf(play(inHand(determinedUnit), { card: 'ユニット', square: centerSquare })))).not.toHaveProperty(
      'determination',
    )
  })

  // 総合ルール 第5部 第2章 2、第5部 第7章 2
  it('使用して中央エリアに登場しても、相手は「勇気」の起動条件を満たす', () => {
    const courageCard = defineUnit({
      name: 'テスト・勇気持ち',
      level: 1,
      colors: ['赤'],
      bp: 1000,
      sp: 1000,
      abilities: [courage(4000)],
    })
    const held = putInZone(inHand(determinedUnit), '後攻', '手札', [
      instantiate({ id: '相手の勇気', card: courageCard, owner: '後攻' }),
    ])
    const state = putInZone(held, '後攻', 'エネルギーゾーン', [
      { ...energy('相手の赤エネ', '赤'), owner: '後攻' as const, controller: '後攻' as const },
    ])

    const after = stateOf(play(state, useInCenter))

    expect(after.courageConditionsMet.map((met) => met.player)).toEqual(['後攻'])
  })
})

// 総合ルール 第5部 第9章（ADR-0006）
describe('「気合」', () => {
  const spiritedUnit = defineUnit({
    name: 'テスト・気合ユニット',
    level: 2,
    colors: ['赤'],
    bp: 1000,
    sp: 1000,
    abilities: [spirit],
  })

  /**
   * 「気合」を持つユニットをプレイし、両者が優先権を放棄して能力を解決したところの盤面。
   *
   * 誘発した能力はすぐには解決されず、バンクに入る（総合ルール 第4部 第7章 2）。
   * 連続して優先権が放棄されて初めて解決される（同 第8章 1-1）。
   */
  function afterResolved(): DuelState {
    const state = readyToPlay([instantiate({ id: '気合ユニット', card: spiritedUnit, owner: '先攻' })], twoEnergies())
    const played = stateOf(play(state, { card: '気合ユニット', square: homeSquare }))
    return passPriority(passPriority(played, chooseFirst), chooseFirst)
  }

  /**
   * 総合ルール 第5部 第9章 3。
   *
   * ここでダメージそのものを見ないのは、スマッシュ判定が始まると回復ステップで 1000
   * 回復する（同 第3部 第18章 1）ため、能力が解決された後の盤面ではダメージが残って
   * いないからである。1000 のダメージを与えていること自体は `resolve.test.ts` で見る。
   */
  it('登場した時、そのダメージによってスマッシュ判定が発生する', () => {
    expect(afterResolved().smashJudgments).toHaveLength(1)
  })

  // 総合ルール 第5部 第9章 2。ダメージを受けるのは「あなた」＝能力の支配者。
  it('スマッシュ判定を受けるのは能力の支配者であって、相手ではない', () => {
    expect(afterResolved().smashJudgments[0]?.player).toBe('先攻')
  })

  /**
   * 「気合」で発生したスマッシュ判定の最中に、アクティブプレイヤーへ優先権が戻ったところ。
   *
   * **メインフェイズの最中にスマッシュ判定が進む唯一の経路がここである。** 判定が発生する
   * のはスマッシュフェイズだけではない（総合ルール 第5部 第9章 3）。
   */
  function duringJudgment(): DuelState {
    const state = readyToPlay(
      [
        instantiate({ id: '気合ユニット', card: spiritedUnit, owner: '先攻' }),
        instantiate({ id: '別のユニット', card: redUnit, owner: '先攻' }),
      ],
      [energy('赤エネ', '赤'), energy('赤エネ2', '赤'), energy('青エネ', '青')],
    )
    const played = stateOf(play(state, { card: '気合ユニット', square: homeSquare }))
    // 2 回の放棄で能力が解決され、そのダメージで判定が始まる。もう 1 回で優先権が戻る。
    return passPriority(passPriority(passPriority(played, chooseFirst), chooseFirst), chooseFirst)
  }

  /**
   * 総合ルール 第3部 第8章 2、第2部 第20章 1-1（ADR-0012）。
   *
   * 条文が「バトル中以外」と断るのはバトルだけだが、スマッシュ判定の進行中もフェイズの
   * 行動は行えない。読み方の根拠は ADR-0012 に書いた。
   */
  it('判定が進行中なら、自分のメインフェイズで優先権を持っていてもプレイできない', () => {
    const during = duringJudgment()

    expect(during.smashJudgments).toHaveLength(1)
    expect(during.turn.phase).toBe('メインフェイズ')
    expect(during.turn.priority).toBe('先攻')
    expect(during.bank).toEqual([])
    expect(violationOf(play(during, { card: '別のユニット', square: otherHomeSquare }))).toBe('行える時ではない')
  })

  it('判定が終われば、同じメインフェイズでプレイできるようになる', () => {
    let current = duringJudgment()
    while (current.smashJudgments.length > 0) current = passPriority(current, chooseFirst)
    const ready = passPriority(current, chooseFirst)

    expect(ready.turn.phase).toBe('メインフェイズ')
    expect(idsOf(cardsOn(stateOf(play(ready, { card: '別のユニット', square: otherHomeSquare })), otherHomeSquare))).toEqual([
      '別のユニット',
    ])
  })
})

// 総合ルール 第5部 第9章 2、第4部 第3章 2（ADR-0006）
describe('「あなたの『気合』が誘発した時」', () => {
  const spiritedUnit = defineUnit({
    name: 'テスト・気合ユニット',
    level: 2,
    colors: ['赤'],
    bp: 1000,
    sp: 1000,
    abilities: [spirit],
  })
  const watchSpirit = triggeredAbility('あなたの「気合」が誘発した時', function* () {})
  /** 自分の「気合」を見張るだけのユニット。 */
  const watcher = defineUnit({
    name: 'テスト・気合を見張る',
    level: 1,
    colors: ['赤'],
    bp: 1000,
    sp: 1000,
    abilities: [watchSpirit],
  })
  /** 「気合」を持ち、「気合」を見張りもするユニット。 */
  const spiritedWatcher = defineUnit({
    name: 'テスト・気合を持ち見張る',
    level: 2,
    colors: ['赤'],
    bp: 1000,
    sp: 1000,
    abilities: [spirit, watchSpirit],
  })
  const wittyUnit = defineUnit({
    name: 'テスト・才気ユニット',
    level: 2,
    colors: ['赤'],
    bp: 1000,
    sp: 1000,
    abilities: [wit],
  })

  /** 手札のユニットをプレイした直後の、バンクにある能力の発生源。盤面には味方と敵の見張りを置く。 */
  function sourcesAfterPlaying(card: UnitCard): readonly string[] {
    const ready = readyToPlay([instantiate({ id: '登場', card, owner: '先攻' })], twoEnergies())
    const placed = putOnSquare(
      putOnSquare(ready, otherHomeSquare, instantiate({ id: '味方の見張り', card: watcher, owner: '先攻' })),
      enemySquare,
      instantiate({ id: '敵の見張り', card: watcher, owner: '後攻' }),
    )
    const played = stateOf(play(placed, { card: '登場', square: homeSquare }))
    return played.bank.map((banked) => banked.source ?? '').sort()
  }

  it('自分の「気合」が誘発した時、スクエアにいる味方の見張りが誘発する。相手の見張りは誘発しない', () => {
    expect(sourcesAfterPlaying(spiritedUnit)).toEqual(['味方の見張り', '登場'])
  })

  it('気合を持つユニット自身がスクエアに登場していれば、自分の気合でも誘発する', () => {
    expect(sourcesAfterPlaying(spiritedWatcher)).toEqual(['味方の見張り', '登場', '登場'])
  })

  it('気合を持たないユニットの登場では誘発しない', () => {
    expect(sourcesAfterPlaying(redUnit)).toEqual([])
  })

  it('才気が誘発しても誘発しない。同じ登場した時の誘発型能力でも、名前で見分ける', () => {
    expect(sourcesAfterPlaying(wittyUnit)).toEqual(['登場'])
  })
})

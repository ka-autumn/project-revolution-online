import { describe, expect, it } from 'vitest'
// 山札やゾーンを組み立てるためだけに `putInZone` を使う。engine の中からゾーンを差し替える
// ための関数であり、公開する API ではない（`rule-effect.test.ts` と同じ）。
import { putInZone } from './duel.js'
// できごとを積む `record` も engine の内部にある。積む時に見え方が決まる（#129）ので、
// 落とし方を見るテストはログを直接差し替えずにここを通す。
import { loggedInstruction, record } from './log.js'
import { activateCourage, checkCourageCondition } from './courage.js'
import {
  AREAS,
  PLAYERS,
  activatedAbility,
  activateAbility,
  activateTrap,
  applyLegalAction,
  applyWithAnswers,
  cardsIn,
  choose,
  chooseAtMostOne,
  courage,
  defineStrategy,
  defineTrap,
  defineUnit,
  destroy,
  drawCards,
  emptyDuelState,
  freeze,
  hope,
  instantiate,
  legalActions,
  passPriority,
  perspectiveOf,
  placeInZone,
  placeTopOfLibrary,
  playCard,
  putOnSquare,
  resolveEffect,
  smash,
  triggeredAbility,
} from './index.js'
import type {
  ActionOutcome,
  Card,
  CardId,
  CardInstance,
  Chooser,
  DuelEvent,
  DuelState,
  LegalAction,
  Phase,
  Player,
  PlayerZone,
  ResolutionVia,
  Square,
  UnitOnSquare,
} from './index.js'

/**
 * 起きたできごとの記録（#95、`log.ts`）。
 *
 * 盤面は「その時点のこと」しか持たないので、そこへ至る道筋は盤面を見比べても分からない。
 * ここで見るのは何が残るかと、視点ごとに何が落ちるかである。
 */

// 検証したいところだけを持つ架空のテストカード（ADR-0002）。
const vanilla = defineUnit({ name: 'テスト・バニラ', level: 1, colors: ['赤'], bp: 1000, sp: 500 })

/** 敵を 1 枚選んで破壊する。選ぶことと、その結果の 2 つが並ぶ。 */
const chooseAndDestroy = defineStrategy({
  name: 'テスト・選んで破壊',
  level: 0,
  colors: ['赤'],
  effect: function* (duel) {
    const enemy = yield* choose(duel.enemies())
    if (enemy !== undefined) yield* destroy(enemy)
  },
})

/** 敵を 1 枚まで選んで破壊する。選ばないことも選べる。 */
const chooseAtMostOneAndDestroy = defineStrategy({
  name: 'テスト・まで選んで破壊',
  level: 0,
  colors: ['赤'],
  effect: function* (duel) {
    const enemy = yield* chooseAtMostOne(duel.enemies())
    if (enemy !== undefined) yield* destroy(enemy)
  },
})

/** 味方と敵を 1 枚ずつ、それぞれの捨札に置く。置き先のゾーンの持ち主が、カードの持ち主になる。 */
const discardBoth = defineStrategy({
  name: 'テスト・両方を捨札へ',
  level: 0,
  colors: ['赤'],
  effect: function* (duel) {
    for (const unit of [...duel.allies(), ...duel.enemies()]) yield* placeInZone(unit, '捨札に置く')
  },
})

/** 山札の 1 番上を、エネルギーゾーンにフリーズして置く。 */
const topToEnergy = defineStrategy({
  name: 'テスト・山札の上をエネルギーへ',
  level: 0,
  colors: ['赤'],
  effect: function* () {
    yield* placeTopOfLibrary('エネルギーゾーンにフリーズして置く')
  },
})

/** 敵を 1 枚選んで山札の 1 番上に戻す。公開されているゾーンから非公開のゾーンへ動かす（#129）。 */
const chooseAndReturn = defineStrategy({
  name: 'テスト・選んで山札へ',
  level: 0,
  colors: ['赤'],
  effect: function* (duel) {
    const enemy = yield* choose(duel.enemies())
    if (enemy !== undefined) yield* placeInZone(enemy, '山札の1番上に裏向きで置く')
  },
})

/**
 * スクエアを 1 つ選ぶ（#159）。選ばれるのがカードではない場面。
 *
 * 効果が置き先を選ばせる場合、候補として並ぶのはスクエアそのものである（`board.ts` の
 * `Square`）。
 */
const chooseSquare = defineStrategy({
  name: 'テスト・スクエアを選ぶ',
  level: 0,
  colors: ['赤'],
  effect: function* () {
    yield* choose([centerSquare])
  },
})

/** エリアを 1 つ選ぶ（#278）。選ばれるのがカードでもスクエアでもない場面。 */
const chooseArea = defineStrategy({
  name: 'テスト・エリアを選ぶ',
  level: 0,
  colors: ['赤'],
  effect: function* () {
    yield* choose(AREAS)
  },
})

/** すでにフリーズ状態のユニットをフリーズしようとする。実行できない行動になる。 */
const freezeEnemies = defineStrategy({
  name: 'テスト・敵をフリーズ',
  level: 0,
  colors: ['赤'],
  effect: function* (duel) {
    for (const enemy of duel.enemies()) yield* freeze(enemy)
  },
})

/** エネルギーフェイズの始めに、敵を 1 枚選んで破壊する能力を持つユニット。 */
const beginningChooser = defineUnit({
  name: 'テスト・フェイズの始めに選ぶ',
  level: 1,
  colors: ['赤'],
  bp: 1000,
  sp: 500,
  abilities: [
    triggeredAbility('エネルギーフェイズの始め', function* (duel) {
      const enemy = yield* choose(duel.enemies())
      if (enemy !== undefined) yield* destroy(enemy)
    }),
  ],
})

/** 引くだけの能力を持つユニット。どの能力から出た命令かを見るのに使う。 */
const beginningDrawer = defineUnit({
  name: 'テスト・フェイズの始めに引く',
  level: 1,
  colors: ['赤'],
  bp: 1000,
  sp: 500,
  abilities: [
    triggeredAbility('エネルギーフェイズの始め', function* (duel) {
      yield* drawCards(duel.controller, 1)
    }),
  ],
})

const mySquare: Square = { row: 2, column: 1 }
const centerSquare: Square = { row: 1, column: 1 }
const enemySquare: Square = { row: 0, column: 1 }
const anotherEnemySquare: Square = { row: 0, column: 2 }

const PASS: LegalAction = { kind: '優先権を放棄する' }

const chooseFirst: Chooser = (candidates) => candidates[0]

/**
 * `resolveEffect` を直に呼ぶテストのうち、経路を見ていないものが使い回す（#104）。
 * 経路そのものを見るテストは `describe('解決の入口ごとの言葉')` に置く。
 */
const VIA: ResolutionVia = '誘発'

/**
 * 山札を積んだ、カードの置かれていない盤面。
 *
 * 山札が 0 枚以下のプレイヤーは次に優先権が発生した時に敗北する（総合ルール 第3部 第3章 2）
 * ので、優先権を動かすテストでは積んでおく。
 */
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

/**
 * アクティブプレイヤー（先攻）が行動できる、そのフェイズの盤面。
 *
 * フェイズの始めには非アクティブプレイヤーに優先権が発生する（総合ルール 第3部 第7章 1・
 * 第8章 1）ので、そこから 1 度放棄させてアクティブプレイヤーに優先権を移す。
 */
function readyToAct(phase: Phase, state: DuelState = stocked()): DuelState {
  let current = state
  while (current.turn.phase !== phase) current = passPriority(current, chooseFirst)
  return passPriority(current, chooseFirst)
}

/** カード 1 枚を、そのプレイヤーのそのゾーンに置く。 */
function inZone(state: DuelState, owner: Player, zone: PlayerZone, card: CardInstance): DuelState {
  return putInZone(state, owner, zone, [...state.zones[owner][zone], card])
}

/** 後攻のユニット 1 枚。効果の対象になる。 */
function enemy(id: string): CardInstance {
  return instantiate({ id, card: vanilla, owner: '後攻' })
}

/** 積まれたできごとだけを、見えていたかを外して順に取り出す（`log.ts` の `RecordedEvent`）。 */
function events(state: DuelState): readonly DuelEvent[] {
  return state.log.map((recorded) => recorded.event)
}

/** その種類のできごとだけを取り出す。ほかのできごとが増えても、見たいところがぶれないように。 */
function only<K extends DuelEvent['kind']>(state: DuelState, kind: K): readonly Extract<DuelEvent, { kind: K }>[] {
  return events(state).filter((event): event is Extract<DuelEvent, { kind: K }> => event.kind === kind)
}

/** 実行された命令だけを、順に取り出す。 */
function instructions(state: DuelState): readonly unknown[] {
  return only(state, '命令を実行した').map((event) => event.instruction)
}

describe('行った手の記録', () => {
  it('行われた順に残る', () => {
    const energy = instantiate({ id: '置くカード', card: vanilla, owner: '先攻' })
    const placed = applyLegalAction(
      readyToAct('エネルギーフェイズ', inZone(stocked(), '先攻', '手札', energy)),
      { kind: 'エネルギーを置く', card: energy.id },
      chooseFirst,
    )
    const planned = applyLegalAction(readyToAct('メインフェイズ', placed), { kind: 'プランする' }, chooseFirst)

    expect(only(planned, '行動した').map((event) => event.action)).toEqual(['エネルギーを置く', 'プランする'])
  })

  it('行ったプレイヤーが残る', () => {
    const energy = instantiate({ id: '置くカード', card: vanilla, owner: '先攻' })
    const state = readyToAct('エネルギーフェイズ', inZone(stocked(), '先攻', '手札', energy))

    const placed = applyLegalAction(state, { kind: 'エネルギーを置く', card: energy.id }, chooseFirst)

    expect(only(placed, '行動した')[0]?.player).toBe('先攻')
  })

  /**
   * バトルやスマッシュ判定の各ステップは連続した放棄で進む（総合ルール 第3部 第4章 4）ため、
   * これを積むとログがそれで埋まってしまう（#111）。
   */
  it('優先権を放棄する行動は残らない', () => {
    const passed = applyLegalAction(stocked(), PASS, chooseFirst)

    expect(only(passed, '行動した')).toEqual([])
  })

  it('指したカードが残る', () => {
    const energy = instantiate({ id: '置くカード', card: vanilla, owner: '先攻' })
    const state = readyToAct('エネルギーフェイズ', inZone(stocked(), '先攻', '手札', energy))

    const placed = applyLegalAction(state, { kind: 'エネルギーを置く', card: energy.id }, chooseFirst)

    expect(only(placed, '行動した').at(-1)).toEqual({
      kind: '行動した',
      player: '先攻',
      action: 'エネルギーを置く',
      card: energy.id,
      square: undefined,
    })
  })
})

describe('効果の記録', () => {
  const board = putOnSquare(putOnSquare(stocked(), enemySquare, enemy('敵')), mySquare, instantiate({ id: '味方', card: vanilla, owner: '先攻' }))

  it('選んだものと、その結果が並んで残る', () => {
    const resolved = resolveEffect(board, chooseAndDestroy.effect, { controller: '先攻', via: VIA, chooser: chooseFirst })

    expect(instructions(resolved)).toEqual([
      { kind: '選ぶ', card: '敵', square: undefined },
      { kind: '破壊する', card: '敵' },
    ])
  })

  // 選ばないことを選んだ時は、選ばなかったことが残る。カードなしで残る、選ばれたカードが見えなかった時
  // （名指しが落ちた時）と見分けるため（ADR-0042）。
  it('選ばないことを選んだなら、選ばなかったことが残る', () => {
    const decline: Chooser = () => undefined
    const resolved = resolveEffect(board, chooseAtMostOneAndDestroy.effect, { controller: '先攻', via: VIA, chooser: decline })

    expect(instructions(resolved)).toEqual([{ kind: '選ぶ', card: undefined, square: undefined, declined: true }])
  })

  it('選べるものが無く、聞かずに進んだ時は、何も残らない', () => {
    const resolved = resolveEffect(stocked(), chooseAtMostOneAndDestroy.effect, { controller: '先攻', via: VIA, chooser: chooseFirst })

    expect(instructions(resolved)).toEqual([])
  })

  it('選んだなら、選ばなかったことの印は付かない', () => {
    const resolved = resolveEffect(board, chooseAtMostOneAndDestroy.effect, { controller: '先攻', via: VIA, chooser: chooseFirst })

    expect(instructions(resolved)[0]).toEqual({ kind: '選ぶ', card: '敵', square: undefined })
  })

  // 総合ルール 第2部 第21章 1-2。置き先は持ち主のゾーンなので、自分のカードは自分の、相手のカードは相手の
  // ゾーンになる（ADR-0040）。
  it('ゾーンへ置いた記録に、置き先のゾーンのプレイヤーが残る', () => {
    const resolved = resolveEffect(board, discardBoth.effect, { controller: '先攻', via: VIA, chooser: chooseFirst })

    expect(instructions(resolved)).toEqual([
      { kind: 'ゾーンへ置く', action: '捨札に置く', card: '味方', to: '捨札', player: '先攻', from: { zone: 'スクエア', player: '先攻' } },
      { kind: 'ゾーンへ置く', action: '捨札に置く', card: '敵', to: '捨札', player: '後攻', from: { zone: 'スクエア', player: '後攻' } },
    ])
  })

  // 持ち主が分からないまま能力の支配者で埋めると、相手のカードを相手のゾーンへ置いた行が「自分の」と
  // 出てしまう（#349）ので、例外にする。動かなかったカードは `recorded` がログに積む前に戻るので、
  // ここへ来るのは不具合の時だけである。
  it('持ち主が分からないままゾーンへ置いた行を作ろうとすると、支配者で埋めずに例外になる', () => {
    const card = { id: '敵', zone: '手札', card: vanilla } as const

    for (const controller of PLAYERS) {
      expect(() =>
        loggedInstruction({ kind: 'ゾーンへ置く', card, action: '捨札に置く', to: '捨札', orientation: 'リリース', position: '1番上' }, undefined, controller),
      ).toThrow('持ち主の分からないカード')
    }
  })

  // ADR-0076。置く行のログのデータは、動きの値を持つ。画面が、テキストの動詞に合わせた文を値ごとの表から取得する。
  it('スクエアへ置く行と山札の 1 番上を置く行も、動きの値を持つ', () => {
    const card = { id: '敵', zone: '手札', card: vanilla } as const

    expect(
      loggedInstruction({ kind: 'スクエアへ置く', card, action: 'フリーズして置く', square: centerSquare, orientation: 'フリーズ' }, undefined, '先攻'),
    ).toEqual({ kind: 'スクエアへ置く', card: '敵', action: 'フリーズして置く', square: centerSquare })
    expect(
      loggedInstruction(
        { kind: '山札の1番上をゾーンへ置く', action: 'エネルギーゾーンにフリーズして置く', to: 'エネルギーゾーン', orientation: 'フリーズ' },
        card,
        '後攻',
      ),
    ).toEqual({ kind: '山札の1番上をゾーンへ置く', card: '敵', action: 'エネルギーゾーンにフリーズして置く', to: 'エネルギーゾーン', player: '後攻' })
  })

  // 総合ルール 第2部 第21章 1-2。置き先のゾーンのプレイヤーは持ち主で決まる。上の「ゾーンへ置いた記録に、
  // 置き先のゾーンのプレイヤーが残る」と同じ挙動を、`resolveEffect` を通さず `loggedInstruction` 単体で確かめる。
  it('loggedInstruction 単体で、持ち主が分かれば支配者ではなく持ち主のゾーンの行になる', () => {
    const card = { id: '敵', zone: '手札', card: vanilla } as const

    expect(
      loggedInstruction({ kind: 'ゾーンへ置く', card, action: '捨札に置く', to: '捨札', orientation: 'リリース', position: '1番上' }, undefined, '先攻', {
        owner: '後攻',
      }),
    ).toEqual({ kind: 'ゾーンへ置く', card: '敵', action: '捨札に置く', to: '捨札', player: '後攻' })
  })

  it('山札の 1 番上を置いた記録に、置き先のゾーンのプレイヤーが残る', () => {
    for (const controller of PLAYERS) {
      const resolved = resolveEffect(stocked(), topToEnergy.effect, { controller, via: VIA, chooser: chooseFirst })

      expect(instructions(resolved)).toEqual([
        expect.objectContaining({ kind: '山札の1番上をゾーンへ置く', action: 'エネルギーゾーンにフリーズして置く', to: 'エネルギーゾーン', player: controller }),
      ])
    }
  })

  /**
   * #159。選ばれるのはカードとは限らない。スクエアが選ばれたなら、どのスクエアかが残る。
   *
   * スクエアは盤面の位置であって、そこに何があるかを言っていない。落とすものは無い
   * （スクエアにあるカードは公開情報である、総合ルール 第2部 第23章 1-1）。
   */
  it('スクエアを選んだなら、どのスクエアかが残る', () => {
    const resolved = resolveEffect(board, chooseSquare.effect, { controller: '先攻', via: VIA, chooser: chooseFirst })

    expect(instructions(resolved)).toEqual([{ kind: '選ぶ', card: undefined, square: centerSquare }])
  })

  /**
   * #278。エリアが選ばれたなら、盤面に固定した行が残る。呼び名では残さない——呼び名は見るプレイヤーに
   * よって入れ替わる（総合ルール 第2部 第22章 6）ので、選んだ支配者から見た呼び名を行に直す。
   */
  it('エリアを選んだなら、どの行のエリアかが残る', () => {
    const resolved = resolveEffect(board, chooseArea.effect, { controller: '先攻', via: VIA, chooser: chooseFirst })
    const byRear = resolveEffect(board, chooseArea.effect, { controller: '後攻', via: VIA, chooser: chooseFirst })

    // 先頭の候補は味方エリア。先攻の味方エリアは row 0、後攻の味方エリアは row 2。
    expect(instructions(resolved)).toEqual([{ kind: '選ぶ', card: undefined, square: undefined, areaRow: 0 }])
    expect(instructions(byRear)).toEqual([{ kind: '選ぶ', card: undefined, square: undefined, areaRow: 2 }])
  })

  /** 盤面の行で持つので、相手の視点に写しても落ちず、同じ値で残る（呼び名にするのは読む側）。 */
  it('エリアを選んだ記録の行は、選んだ人にも相手にも同じ値で見える', () => {
    const resolved = resolveEffect(board, chooseArea.effect, { controller: '先攻', via: VIA, chooser: chooseFirst })
    const rowsSeenBy = (viewer: Player): unknown[] =>
      perspectiveOf(resolved, viewer).log.flatMap(({ event }) =>
        event.kind === '命令を実行した' && event.instruction.kind === '選ぶ' ? [event.instruction.areaRow] : [],
      )

    expect(rowsSeenBy('先攻')).toEqual([0])
    expect(rowsSeenBy('後攻')).toEqual([0])
  })

  /** カードが選ばれたなら、スクエアのほうは空のままである。どちらか一方だけが埋まる。 */
  it('カードを選んだなら、スクエアは空のままになる', () => {
    const resolved = resolveEffect(board, chooseAndDestroy.effect, { controller: '先攻', via: VIA, chooser: chooseFirst })

    expect(instructions(resolved)[0]).toEqual({ kind: '選ぶ', card: '敵', square: undefined })
  })

  /** 実行できない行動は実行されない（総合ルール 第1部 第1章 3）ので、何も起きていない。 */
  it('実行されなかった命令は残らない', () => {
    const frozen = putOnSquare(stocked(), enemySquare, { ...enemy('敵'), orientation: 'フリーズ' })

    const resolved = resolveEffect(frozen, freezeEnemies.effect, { controller: '先攻', via: VIA, chooser: chooseFirst })

    expect(instructions(resolved)).toEqual([])
  })

  /**
   * どの能力から出た命令かは、並びで分かる。解決を始めたことが先に残る
   * （総合ルール 第2部 第21章 11-3）。
   */
  it('能力の解決が、その命令より先に残る', () => {
    const drawer = instantiate({ id: '引く役', card: beginningDrawer, owner: '先攻' })
    const placed = putOnSquare(stocked(), mySquare, drawer)

    const resolved = resolveBank(readyToAct('エネルギーフェイズ', placed))

    const resolution = events(resolved).filter(
      (event) => event.kind === '能力を解決した' || event.kind === '命令を実行した',
    )
    expect(resolution).toEqual([
      { kind: '能力を解決した', controller: '先攻', via: '誘発', source: drawer.id },
      {
        kind: '命令を実行した',
        controller: '先攻',
        // 引いたカードを識別子で持つ（#157）。誰から見えるかを決めるのは射影である。
        instruction: { kind: 'カードを引く', player: '先攻', count: 1, cards: ['先攻の山札0'] },
      },
    ])
  })
})

/**
 * 「発動」はトラップの言葉である（総合ルール 第2部 第20章 3-10）。起動型能力の「起動」
 * （同 第4部 第2章 1）や誘発型能力の「誘発」（同 第3章 2）と取り違えると別のことを指す
 * （`log.ts` の `ResolutionVia`）。どれであるかは画面の側に推測させず、解決の入口 5 つの
 * どれを通ったかで決める。
 */
describe('解決の入口ごとの言葉', () => {
  /** 行えたはずの行動の結果の盤面。 */
  function stateOf(outcome: ActionOutcome): DuelState {
    if (outcome.kind !== '行った') throw new Error(`行えなかった: ${outcome.violation}`)
    return outcome.state
  }

  /** その解決で残った、最後の `能力を解決した` の経路。 */
  function lastVia(state: DuelState): ResolutionVia | undefined {
    return only(state, '能力を解決した').at(-1)?.via
  }

  // 総合ルール 第4部 第3章 2、第2部 第21章 11-3
  it('誘発型能力がバンクから解決されると「誘発」になる', () => {
    const drawer = instantiate({ id: '引く役', card: beginningDrawer, owner: '先攻' })
    const placed = putOnSquare(stocked(), mySquare, drawer)

    const resolved = resolveBank(readyToAct('エネルギーフェイズ', placed))

    expect(lastVia(resolved)).toBe('誘発')
  })

  // 総合ルール 第2部 第20章 3-10
  it('トラップが発動されると「発動」になる', () => {
    const activatingTrap = defineTrap({
      name: 'テスト・発動トラップ',
      level: 1,
      colors: ['赤'],
      triggerIcon: { kind: '侵入', squares: [] },
      effect: function* (duel) {
        const target = yield* choose(duel.enemies())
        if (target !== undefined) yield* destroy(target)
      },
    })
    const trap = instantiate({ id: 'トラップ', card: activatingTrap, owner: '先攻' })
    const invader: UnitOnSquare = { id: '敵', square: enemySquare, card: vanilla, controller: '後攻' }
    const state: DuelState = {
      ...putOnSquare(
        inZone(inZone(readyToAct('メインフェイズ'), '先攻', 'トラップゾーン', trap), '先攻', 'エネルギーゾーン', enemy('エネルギー')),
        enemySquare,
        enemy('敵'),
      ),
      trapConditionsMet: [{ trap: 'トラップ', occasion: { kind: '侵入', invader }, metAt: 0 }],
    }

    const resolved = stateOf(activateTrap(state, 'トラップ', chooseFirst))

    expect(lastVia(resolved)).toBe('発動')
  })

  // 総合ルール 第4部 第2章 1
  it('起動型能力が起動されると「起動」になる', () => {
    const activatingUnit = defineUnit({
      name: 'テスト・起動ユニット',
      level: 1,
      colors: ['赤'],
      bp: 1000,
      sp: 500,
      abilities: [
        activatedAbility({ energiesOfOwnColor: 1, discardsSelf: false }, function* (duel) {
          yield* drawCards(duel.controller, 1)
        }),
      ],
    })
    const unit = instantiate({ id: '起動役', card: activatingUnit, owner: '先攻' })
    const state = putOnSquare(
      inZone(readyToAct('メインフェイズ'), '先攻', 'エネルギーゾーン', instantiate({ id: 'エネルギー', card: vanilla, owner: '先攻' })),
      mySquare,
      unit,
    )

    const resolved = stateOf(activateAbility(state, '起動役', 0, chooseFirst))

    expect(lastVia(resolved)).toBe('起動')
  })

  // 総合ルール 第5部 第2章 1。「勇気」も起動型能力である。
  it('「勇気」が起動されると「起動」になる', () => {
    const courageCard = defineUnit({
      name: 'テスト・勇気',
      level: 1,
      colors: ['赤'],
      bp: 1000,
      sp: 1000,
      abilities: [courage(1000)],
    })
    const holding = inZone(
      inZone(stocked(), '後攻', '手札', instantiate({ id: 'テスト・勇気', card: courageCard, owner: '後攻' })),
      '後攻',
      'エネルギーゾーン',
      instantiate({ id: 'エネルギー', card: vanilla, owner: '後攻' }),
    )
    // 先攻のユニットが、後攻から見た味方エリア（`mySquare`、row 2）に置かれる
    // （総合ルール 第5部 第2章 2、`areaOf` の HOME_ROW_OF_FIRST は row 0 なので、
    // 後攻の味方エリアは反対側の row 2 になる）。
    const placed: UnitOnSquare = { id: '置かれたユニット', square: mySquare, card: vanilla, controller: '先攻' }
    const state = checkCourageCondition(putOnSquare(holding, mySquare, instantiate({ id: '置かれたユニット', card: vanilla, owner: '先攻' })), placed)

    const resolved = stateOf(activateCourage(state, 'テスト・勇気', chooseFirst))

    expect(lastVia(resolved)).toBe('起動')
  })

  // 総合ルール 第2部 第20章 2-3
  it('ストラテジーがプレイされて解決されると「プレイ」になる', () => {
    const strategy = defineStrategy({
      name: 'テスト・プレイストラテジー',
      level: 1,
      colors: ['赤'],
      effect: function* (duel) {
        const target = yield* choose(duel.enemies())
        if (target !== undefined) yield* destroy(target)
      },
    })
    const inHand = instantiate({ id: 'ストラテジー', card: strategy, owner: '先攻' })
    const state = putOnSquare(
      inZone(readyToAct('メインフェイズ'), '先攻', '手札', inHand),
      enemySquare,
      enemy('敵'),
    )

    const resolved = stateOf(playCard(inZone(state, '先攻', 'エネルギーゾーン', enemy('エネルギー')), { card: 'ストラテジー' }, chooseFirst))

    expect(lastVia(resolved)).toBe('プレイ')
  })

  // 総合ルール 第5部 第3章 1
  describe('「希望」の解決', () => {
    // ＳＰ 1000 のユニット。中央エリアからのスマッシュでちょうど 1000 のダメージ、つまり
    // 判定 1 回分になる（`vanilla` はＳＰ 500 なので、これとは別に持つ）。
    const smasher = defineUnit({ name: 'テスト・スマッシュ役', level: 1, colors: ['赤'], bp: 1000, sp: 1000 })

    const hopeful = defineUnit({
      name: 'テスト・希望',
      level: 1,
      colors: ['赤'],
      bp: 1000,
      sp: 1000,
      abilities: [
        hope(function* (duel) {
          const target = yield* choose(duel.enemies())
          if (target !== undefined) yield* destroy(target)
        }),
      ],
    })

    /** 先攻が中央エリアのユニットでスマッシュし、後攻の山札の 1 番上に `library` を積んだ盤面。 */
    function smashedFromCenter(library: readonly Card[]): DuelState {
      const stockedLibrary = [...library, ...Array.from({ length: 10 }, () => vanilla)]
      const withLibrary = putInZone(
        stocked(),
        '後攻',
        '山札',
        stockedLibrary.map((card, index) => instantiate({ id: `後攻の山札${index}`, card, owner: '後攻' })),
      )
      const board = putOnSquare(withLibrary, centerSquare, instantiate({ id: 'スマッシュ役', card: smasher, owner: '先攻' }))
      const ready = readyToAct('スマッシュフェイズ', board)
      return stateOf(smash(ready, 'スマッシュ役'))
    }

    /** 進行中のスマッシュ判定のステップが終わるまで、両方が優先権を放棄し続けた盤面。 */
    function endStep(state: DuelState): DuelState {
      const progress = (each: DuelState) => {
        const judgment = each.smashJudgments.at(-1)
        return judgment === undefined ? undefined : `${each.smashJudgments.length}／${judgment.step}`
      }
      const before = progress(state)
      let current = state
      while (current.result === undefined && progress(current) === before) current = passPriority(current, chooseFirst)
      return current
    }

    it('エネルギーの条件を満たしていれば「希望」になる', () => {
      const withEnergy = inZone(
        smashedFromCenter([hopeful]),
        '後攻',
        'エネルギーゾーン',
        instantiate({ id: '後攻のエネルギー', card: vanilla, owner: '後攻' }),
      )

      expect(lastVia(endStep(withEnergy))).toBe('希望')
    })

    /** レベルを満たさなければ解決しない（総合ルール 第5部 第3章 2）ので、能力を解決したが出ない。 */
    it('エネルギーの条件を満たしていなければ `能力を解決した` が出ない', () => {
      const resolved = endStep(smashedFromCenter([hopeful]))

      expect(only(resolved, '能力を解決した')).toEqual([])
    })

    /** 「希望」を持たないカードでは、そもそも解決が始まらない。 */
    it('「希望」を持たないカードでは `能力を解決した` が出ない', () => {
      const resolved = endStep(smashedFromCenter([vanilla]))

      expect(only(resolved, '能力を解決した')).toEqual([])
    })
  })
})

describe('ルールエフェクトの記録', () => {
  /** ユニット以外のカードがスクエアにある（総合ルール 第4部 第14章 4-3）。 */
  it('ルールで捨札に置かれたことが残る', () => {
    const stray = instantiate({ id: 'ユニットでないカード', card: chooseAndDestroy, owner: '先攻' })
    const board = putOnSquare(stocked(), centerSquare, stray)

    const settled = passPriority(board, chooseFirst)

    expect(only(settled, 'ルールで捨札に置かれた')).toEqual([{ kind: 'ルールで捨札に置かれた', cards: [stray.id] }])
  })

  /**
   * 山札が 0 枚以下のプレイヤーが敗北する（総合ルール 第3部 第3章 2、第4部 第14章 4-2）。
   * 両方が同時に敗北すれば引き分けになる（同 第3章 4）。
   */
  it('決着したことが残る', () => {
    const settled = passPriority(emptyDuelState(), chooseFirst)

    expect(only(settled, '決着した')).toEqual([
      {
        kind: '決着した',
        result: {
          kind: '引き分け',
          defeats: [
            { player: '先攻', conditions: ['山札'] },
            { player: '後攻', conditions: ['山札'] },
          ],
        },
      },
    ])
  })
})

/**
 * 総合ルール 第3部 第9章 1。
 *
 * 与える量はユニットのＳＰと置かれているエリアで決まるので、盤面を見比べても「なぜその
 * ダメージなのか」は分からない。量そのものを残す。
 */
describe('スマッシュの記録', () => {
  it('与えたダメージの量が残る', () => {
    const unit = instantiate({ id: 'スマッシュ役', card: vanilla, owner: '先攻' })
    const state = readyToAct('スマッシュフェイズ', putOnSquare(stocked(), centerSquare, unit))

    const smashed = applyLegalAction(state, { kind: 'スマッシュする', unit: unit.id }, chooseFirst)

    expect(only(smashed, 'ダメージを受けた')).toEqual([{ kind: 'ダメージを受けた', player: '後攻', amount: vanilla.sp }])
  })
})

// 総合ルール 第3部 第8章 2-3、CONTEXT.md「プランする」（#111）。
describe('プランの記録', () => {
  it('プランして山札の 1 番上をめくったことが残る', () => {
    const energy = instantiate({ id: 'エネルギー', card: vanilla, owner: '先攻' })
    const state = readyToAct('メインフェイズ', inZone(stocked(), '先攻', 'エネルギーゾーン', energy))

    const planned = applyLegalAction(state, { kind: 'プランする' }, chooseFirst)

    expect(only(planned, 'プランをめくった')).toEqual([
      { kind: 'プランをめくった', player: '先攻', card: '先攻の山札0', discarded: undefined },
    ])
  })

  /** すでにプランがあるなら、それを捨札に置いてから次のカードをめくる（CONTEXT.md「プランする」）。 */
  it('すでにプランゾーンにカードがあれば、それが捨札に置かれてから次がめくられる', () => {
    const withEnergies = [0, 1].reduce(
      (state, index) => inZone(state, '先攻', 'エネルギーゾーン', instantiate({ id: `エネルギー${index}`, card: vanilla, owner: '先攻' })),
      stocked(),
    )
    const firstPlanned = applyLegalAction(readyToAct('メインフェイズ', withEnergies), { kind: 'プランする' }, chooseFirst)
    const secondPlanned = applyLegalAction(
      readyToAct('メインフェイズ', firstPlanned),
      { kind: 'プランする' },
      chooseFirst,
    )

    expect(only(secondPlanned, 'プランをめくった').at(-1)).toEqual({
      kind: 'プランをめくった',
      player: '先攻',
      card: '先攻の山札1',
      discarded: '先攻の山札0',
    })
  })
})

/**
 * コストの支払いは `cost.ts` の `chooseAndFreeze` 1 か所に集まっている（プレイ・プラン・
 * 移動・起動の 4 つの公開関数がすべてここを通す）ので、代表として「プランのコスト」だけを
 * 見る（#111）。
 */
describe('コストの支払いの記録', () => {
  it('フリーズして支払ったカードが残る', () => {
    const energy = instantiate({ id: 'エネルギー', card: vanilla, owner: '先攻' })
    const state = readyToAct('メインフェイズ', inZone(stocked(), '先攻', 'エネルギーゾーン', energy))

    const planned = applyLegalAction(state, { kind: 'プランする' }, chooseFirst)

    expect(only(planned, 'コストを支払った')).toEqual([
      { kind: 'コストを支払った', player: '先攻', zone: 'エネルギーゾーン', card: 'エネルギー', purpose: 'プランのコスト' },
    ])
  })

  /**
   * プランはスマッシュでも支払える（総合ルール 第2部 第21章 7-5）。どちらのゾーンから
   * 支払ったかは、フリーズしたカードの枚数から誰でも分かる公開情報である（同 第23章 1-1）
   * ので、ゾーンは常に残す。
   */
  it('スマッシュをフリーズして支払った時は、ゾーンが残る', () => {
    const smashCard = instantiate({ id: 'スマッシュ', card: vanilla, owner: '先攻' })
    const state = readyToAct('メインフェイズ', inZone(stocked(), '先攻', 'スマッシュゾーン', smashCard))

    const planned = applyLegalAction(state, { kind: 'プランする' }, chooseFirst)

    expect(only(planned, 'コストを支払った')).toEqual([
      { kind: 'コストを支払った', player: '先攻', zone: 'スマッシュゾーン', card: 'スマッシュ', purpose: 'プランのコスト' },
    ])
  })

  /**
   * スマッシュは裏向きで、支払った本人を含めて誰からも見られない（同 第2部 第21章 7-3）。
   * エネルギーゾーンと違い、持ち主でも名指しできない。
   */
  it('スマッシュから支払ったカードは、支払った本人からも見えない', () => {
    const smashCard = instantiate({ id: 'スマッシュ', card: vanilla, owner: '先攻' })
    const state = readyToAct('メインフェイズ', inZone(stocked(), '先攻', 'スマッシュゾーン', smashCard))

    const planned = applyLegalAction(state, { kind: 'プランする' }, chooseFirst)

    expect(perspectiveOf(planned, '先攻').log.map(({ event }) => event).filter((event) => event.kind === 'コストを支払った')).toEqual([
      { kind: 'コストを支払った', player: '先攻', zone: 'スマッシュゾーン', card: undefined, purpose: 'プランのコスト' },
    ])
  })
})

describe('バトルの記録', () => {
  // バニラよりＢＰが大きく、バトルダメージで確実に相手を捨札に置くユニット。
  const strong = defineUnit({ name: 'テスト・強い', level: 1, colors: ['赤'], bp: 3000, sp: 500 })

  /** バトルが終わるまで、両方が優先権を放棄し続けた盤面。 */
  function afterBattle(state: DuelState): DuelState {
    let current = state
    while (current.battles.length > 0) current = passPriority(current, chooseFirst)
    return current
  }

  // 総合ルール 第3部 第16章 1-1。片方だけが残れば、そのユニットが勝者になる。
  it('勝ったユニットが残る', () => {
    const defended = instantiate({ id: '守った', card: vanilla, owner: '後攻' })
    const attacker = instantiate({ id: '攻めた', card: strong, owner: '先攻' })
    const attacking = putOnSquare(putOnSquare(stocked(), mySquare, defended), mySquare, attacker)

    const ended = afterBattle(passPriority(attacking, chooseFirst))

    expect(only(ended, 'バトルの勝敗が決まった')).toEqual([{ kind: 'バトルの勝敗が決まった', winner: '攻めた' }])
  })

  // 総合ルール 第3部 第16章 1-1。両方とも捨札に置かれれば、引き分けになる。
  it('両方とも捨札に置かれれば引き分けになる', () => {
    const first = instantiate({ id: '片方', card: vanilla, owner: '後攻' })
    const second = instantiate({ id: 'もう片方', card: vanilla, owner: '先攻' })
    const facing = putOnSquare(putOnSquare(stocked(), mySquare, first), mySquare, second)

    const ended = afterBattle(passPriority(facing, chooseFirst))

    expect(only(ended, 'バトルの勝敗が決まった')).toEqual([{ kind: 'バトルの勝敗が決まった', winner: undefined }])
  })
})

// 総合ルール 第3部 第19章 1。表向きなのはそこだけなので、この時にしか名指しできない。
describe('希望ステップの記録', () => {
  /**
   * 敵エリアからのスマッシュでちょうど 1000（ＳＰ 500 ＋敵エリアの 500）のダメージを与え、
   * 希望ステップまで進めた盤面。
   *
   * `mySquare`（row 2）は先攻の味方エリアではなく敵エリアになる（`areaOf` の
   * `HOME_ROW_OF_FIRST` は row 0 なので、先攻から見て反対側の row 2 が敵エリア）。
   */
  function atHopeStep(): DuelState {
    const library = Array.from({ length: 10 }, (_, index) =>
      instantiate({ id: index === 0 ? '後攻の山札の上' : `後攻の山札${index}`, card: vanilla, owner: '後攻' }),
    )
    const smasher = instantiate({ id: 'スマッシュ役', card: vanilla, owner: '先攻' })
    const board = putOnSquare(putInZone(stocked(), '後攻', '山札', library), mySquare, smasher)

    const smashed = applyLegalAction(readyToAct('スマッシュフェイズ', board), { kind: 'スマッシュする', unit: 'スマッシュ役' }, chooseFirst)

    let current = smashed
    while (current.smashJudgments.at(-1)?.step !== '希望ステップ') current = passPriority(current, chooseFirst)
    return current
  }

  it('表向きに置いたカードが残る', () => {
    expect(only(atHopeStep(), '希望ステップでめくった')).toEqual([
      { kind: '希望ステップでめくった', player: '後攻', card: '後攻の山札の上', name: vanilla.name },
    ])
  })
})

/**
 * どの手順の中で起きたかの記録（#133）。
 *
 * できごとの型を 1 つずつ広げない。手順は盤面が知っている（`log.ts` の `record`）ので、
 * 積むところを通ったできごとには、種類を問わずそのまま付く。
 */
describe('手順の中で起きたこと', () => {
  it('手順の外で起きたできごとには、何も付かない', () => {
    const energy = instantiate({ id: '置くカード', card: vanilla, owner: '先攻' })
    const board = inZone(stocked(), '先攻', '手札', energy)

    const placed = applyLegalAction(readyToAct('エネルギーフェイズ', board), { kind: 'エネルギーを置く', card: '置くカード' }, chooseFirst)

    expect(placed.log.map(({ during }) => during)).toEqual(placed.log.map(() => []))
  })

  /**
   * 射影と通信を通っても落ちない（`perspective.ts` の `DuelPerspective.log`）。進行中の
   * フェイズもステップも、誰のスマッシュ判定かも公開情報である（総合ルール 第2部 第23章 1-1）。
   */
  it('射影を通っても、どの手順の中かは残る', () => {
    const defended = instantiate({ id: '守った', card: vanilla, owner: '後攻' })
    const attacker = instantiate({ id: '攻めた', card: vanilla, owner: '先攻' })
    const attacking = putOnSquare(putOnSquare(stocked(), mySquare, defended), mySquare, attacker)

    const battling = passPriority(attacking, chooseFirst)
    const projected = perspectiveOf(battling, '後攻').log

    expect(projected.find(({ event }) => event.kind === 'バトルが始まった')?.during).toEqual([])
    expect(projected.find(({ event }) => event.kind === 'バトルのステップが変わった')?.during).toEqual([
      { kind: 'バトル' },
    ])
  })
})

/**
 * ADR-0004。見え方の決まりは射影ひとつしか無い（`perspective.ts` の `seesFace`）ので、
 * ログもそこから落ちる。
 */
describe('視点ごとの落とし方', () => {
  const hidden = instantiate({ id: '相手の手札', card: vanilla, owner: '後攻' })
  const shown = instantiate({ id: '捨札のカード', card: vanilla, owner: '後攻' })

  /**
   * できごとを直接積んだ盤面。落とし方だけを見たいので、どう起きたかは問わない。
   *
   * 積むところを通す。見え方が決まるのは積む時（`log.ts` の `record`）なので、ログを直接
   * 差し替えると何も見えていない盤面になる。
   */
  function logged(...events: readonly DuelEvent[]): DuelState {
    const board = inZone(inZone(stocked(), '後攻', '手札', hidden), '後攻', '捨札', shown)
    return events.reduce((state, event) => record(state, event), board)
  }

  function played(card: string): DuelEvent {
    return { kind: '行動した', player: '後攻', action: 'カードをプレイする', card, square: undefined }
  }

  /** 射影を通ったログの、できごとだけ。どの手順の中かはここでは見ない（`log.ts` の `LoggedEvent`）。 */
  function seen(state: DuelState, viewer: Player): readonly DuelEvent[] {
    return perspectiveOf(state, viewer).log.map(({ event }) => event)
  }

  it('相手の手札にあるカードは名指しされない', () => {
    const state = logged(played(hidden.id))

    expect(seen(state, '先攻')).toEqual([{ ...played(hidden.id), card: undefined }])
  })

  it('持ち主からは名指しされる', () => {
    const state = logged(played(hidden.id))

    expect(seen(state, '後攻')).toEqual([played(hidden.id)])
  })

  // 捨札はすべてのカードをいつでも見られる（総合ルール 第2部 第21章 5-2）。
  it('捨札にあるカードは、どちらからも名指しされる', () => {
    const state = logged(played(shown.id))

    expect(seen(state, '先攻')).toEqual([played(shown.id)])
  })

  /** 名指しは落ちても、できごとそのものは残る。何かを行ったことは相手にも見えている。 */
  it('名指しが落ちても、できごとは残る', () => {
    const state = logged(played(hidden.id))

    expect(seen(state, '先攻')).toHaveLength(1)
  })

  // 総合ルール 第4部 第7章 8
  it('能力が無効化されたことの発生源も、見えていなければ落ちる', () => {
    const event: DuelEvent = { kind: '能力が無効化された', controller: '後攻', source: hidden.id }

    const state = logged(event)

    expect(seen(state, '先攻')).toEqual([{ ...event, source: undefined }])
    expect(seen(state, '後攻')).toEqual([event])
  })

  it('命令の中のカードも落ちる', () => {
    const event: DuelEvent = {
      kind: '命令を実行した',
      controller: '後攻',
      instruction: { kind: 'ゾーンへ置く', card: hidden.id, action: '手札に加える', to: '手札', player: '後攻' },
    }

    const state = logged(event)

    expect(seen(state, '先攻')).toEqual([
      { ...event, instruction: { kind: 'ゾーンへ置く', action: '手札に加える', card: undefined, to: '手札', player: '後攻' } },
    ])
  })

  // #111。バトルの勝者も、見えていなければ名指しされない。
  it('バトルの勝者も落ちる', () => {
    const event: DuelEvent = { kind: 'バトルの勝敗が決まった', winner: hidden.id }

    const state = logged(event)

    expect(seen(state, '先攻')).toEqual([{ ...event, winner: undefined }])
  })

  // #111。プランをめくって手札に加える置換効果などで、めくったカードが手札に渡ることがある。
  it('プランをめくったカードも落ちる', () => {
    const event: DuelEvent = { kind: 'プランをめくった', player: '後攻', card: hidden.id, discarded: shown.id }

    const state = logged(event)

    expect(seen(state, '先攻')).toEqual([{ ...event, card: undefined }])
  })

  // #111。フリーズして支払ったカードも落ちうる（見えなくなった後の状態から判断するため）。
  it('コストで支払ったカードも落ちる', () => {
    const event: DuelEvent = {
      kind: 'コストを支払った',
      player: '後攻',
      zone: 'エネルギーゾーン',
      card: hidden.id,
      purpose: 'プランのコスト',
    }

    const state = logged(event)

    expect(seen(state, '先攻')).toEqual([{ ...event, card: undefined }])
  })

  /**
   * 一度公開されたことは取り消せない事実なので、他のできごとと違って「いま」見えるかどうか
   * では落ちない（`log.ts` の `希望ステップでめくった`）。`hidden` は相手の手札にあり、他の
   * できごとなら名指しが落ちる（`相手の手札にあるカードは名指しされない`）が、ここでは残る。
   */
  it('希望ステップでめくったカードは落ちない', () => {
    const event: DuelEvent = { kind: '希望ステップでめくった', player: '後攻', card: hidden.id, name: 'テスト・バニラ' }

    const state = logged(event)

    expect(seen(state, '先攻')).toEqual([event])
  })

  /**
   * 確定ステップで裏返したカードは、希望ステップで表向きに置いた時に両方のプレイヤーへ公開
   * 済みである（総合ルール 第3部 第19章 1・第3部 第20章 1、#467）。名前を焼き込んで持ち、カードを
   * 名指ししないので、どちらから見ても同じものが残る。
   */
  it('確定ステップで裏返した記録は、どちらから見ても同じものが残る', () => {
    const event: DuelEvent = { kind: '確定ステップで裏返した', player: '後攻', name: 'テスト・バニラ', smashes: 4 }

    const state = logged(event)

    expect(seen(state, '先攻')).toEqual([event])
    expect(seen(state, '後攻')).toEqual([event])
  })

  // #157。ドローフェイズで引いたカードは、引いた本人からは見えるが相手からは見えない。
  it('ドローフェイズで引いたカードも落ちる', () => {
    const event: DuelEvent = { kind: 'カードを引いた', player: '後攻', card: hidden.id }

    const state = logged(event)

    expect(seen(state, '先攻')).toEqual([{ ...event, card: undefined }])
    expect(seen(state, '後攻')).toEqual([event])
  })

  /**
   * #157。まとめて指すできごとでは、名指しだけが減って枚数は残る。何枚だったかは
   * 公開情報（総合ルール 第2部 第23章 1-1）なので、名前と一緒に落としてはいけない。
   */
  it('リリースは、名指しが落ちても枚数とゾーンが残る', () => {
    const event: DuelEvent = {
      kind: 'リリースした',
      player: '後攻',
      released: [{ zone: 'エネルギーゾーン', count: 2, cards: [hidden.id, shown.id] }],
    }

    const state = logged(event)

    expect(seen(state, '先攻')).toEqual([
      { ...event, released: [{ zone: 'エネルギーゾーン', count: 2, cards: [shown.id] }] },
    ])
    expect(seen(state, '後攻')).toEqual([event])
  })

  /** ゾーンごとに分かれているので、片方の名指しが落ちてももう片方には響かない（#157）。 */
  it('リリースは、ゾーンごとに分かれたまま落ちる', () => {
    const event: DuelEvent = {
      kind: 'リリースした',
      player: '後攻',
      released: [
        { zone: 'エネルギーゾーン', count: 1, cards: [shown.id] },
        { zone: 'スマッシュゾーン', count: 2, cards: [hidden.id] },
      ],
    }

    const state = logged(event)

    expect(seen(state, '先攻')).toEqual([
      {
        ...event,
        released: [
          { zone: 'エネルギーゾーン', count: 1, cards: [shown.id] },
          { zone: 'スマッシュゾーン', count: 2, cards: [] },
        ],
      },
    ])
  })

  it('効果で引いたカードも、名指しが落ちても枚数が残る', () => {
    const event: DuelEvent = {
      kind: '命令を実行した',
      controller: '後攻',
      instruction: { kind: 'カードを引く', player: '後攻', count: 2, cards: [hidden.id, shown.id] },
    }

    const state = logged(event)

    expect(seen(state, '先攻')).toEqual([
      { ...event, instruction: { kind: 'カードを引く', player: '後攻', count: 2, cards: [shown.id] } },
    ])
  })

  /** #157。自動で行われる処理のうち、ダメージの除去と回復は落とすものを持たない。 */
  it('ダメージの除去と回復は、どちらからも同じに見える', () => {
    const state = logged({ kind: 'ダメージが取り除かれた' }, { kind: 'ダメージを回復した', player: '後攻', amount: 1000 })

    expect(seen(state, '先攻')).toEqual(seen(state, '後攻'))
  })
})

/**
 * #129。ログは過去の記録であって、いまの見え方ではない。名指しを落とすかどうかは、
 * そのできごとが積まれた時の見え方で決まる（`log.ts` の `RecordedEvent`）。
 *
 * 見え方の決まりそのものは射影ひとつ（`perspective.ts` の `seesFace`）のままなので、
 * 一度も見えていないカードが漏れることはない。
 */
describe('その時の見え方で落とす', () => {
  const hidden = instantiate({ id: '相手の手札', card: vanilla, owner: '後攻' })

  /** 何かを行ったこと。名指しが残るかどうかだけを見るので、行動そのものは問わない。 */
  function played(card: CardId): DuelEvent {
    return { kind: '行動した', player: '後攻', action: 'カードをプレイする', card, square: undefined }
  }

  /** 先攻から見たログの、名指しされているカード。落ちていれば `undefined` が並ぶ。 */
  function namedTo(state: DuelState, viewer: Player): readonly (CardId | undefined)[] {
    return perspectiveOf(state, viewer).log.map(({ event }) => (event.kind === '行動した' ? event.card : undefined))
  }

  // 総合ルール 第2部 第21章 2-2: 持ち主であっても山札の中身を見てはならない。
  it('公開されているゾーンから山札へ戻したできごとが、戻した後も名前つきで残る', () => {
    const target = enemy('戻される')
    const board = putOnSquare(stocked(), enemySquare, target)

    const resolved = resolveEffect(board, chooseAndReturn.effect, { controller: '先攻', via: VIA, chooser: chooseFirst })

    // 戻した後の盤面から見れば、このカードはもう見えない。それでも、戻したできごとには
    // 名前が残る。誰の何が戻ったのかが後から読めなくなってはならない。
    expect(cardsIn(resolved, '後攻', '山札').map((card) => card.id)).toContain(target.id)
    expect(perspectiveOf(resolved, '先攻').log.flatMap(({ event }) => (event.kind === '命令を実行した' ? [event.instruction] : []))).toEqual([
      { kind: '選ぶ', card: target.id, square: undefined },
      { kind: 'ゾーンへ置く', action: '山札の1番上に裏向きで置く', card: target.id, to: '山札', player: '後攻', from: { zone: 'スクエア', player: '後攻' } },
    ])
  })

  // #139。名指しが残っていても、名前を引く先が無ければ画面には出せない。
  it('山札へ戻したカードの名前を、引けるように添える', () => {
    const target = enemy('戻される')
    const board = putOnSquare(stocked(), enemySquare, target)

    const resolved = resolveEffect(board, chooseAndReturn.effect, { controller: '先攻', via: VIA, chooser: chooseFirst })

    expect(perspectiveOf(resolved, '先攻').namedInLog.map((instance) => instance.id)).toEqual([target.id])
  })

  // 総合ルール 第2部 第21章 4-3: 相手の手札は見られず、枚数だけを数えられる。
  it('相手の手札にあり続けたカードの名前は現れない', () => {
    const board = inZone(stocked(), '後攻', '手札', hidden)

    const state = record(record(board, played(hidden.id)), played(hidden.id))

    expect(namedTo(state, '先攻')).toEqual([undefined, undefined])
    expect(namedTo(state, '後攻')).toEqual([hidden.id, hidden.id])
  })

  /**
   * 見えていた間のできごとにだけ名前が出る。前は見えず、後も見えない。総合ルール 第2部
   * 第21章 5-2（捨札はいつでも見られる）と 4-3（相手の手札は見られない）の境目にあたる。
   */
  it('公開ゾーンへ出て手札に戻ったカードは、公開されていた間のできごとにだけ名指しされる', () => {
    const inHand = inZone(stocked(), '後攻', '手札', hidden)
    const before = record(inHand, played(hidden.id))
    // 手札から捨札へ出て、また手札に戻る。
    const shown = record(inZone(putInZone(before, '後攻', '手札', []), '後攻', '捨札', hidden), played(hidden.id))
    const after = record(inZone(putInZone(shown, '後攻', '捨札', []), '後攻', '手札', hidden), played(hidden.id))

    expect(namedTo(after, '先攻')).toEqual([undefined, hidden.id, undefined])
  })
})

/**
 * #158。隠れているゾーンから公開されるゾーンへ動かした手は、動かした後に見えている。行った手の
 * 行はカードを行き先へ動かした時点で積まれ、名指しを残すかは動かす前と後の見え方で決まる。
 */
describe('行った手の、動かした後の見え方', () => {
  const freeUnit = defineUnit({ name: 'テスト・無色ユニット', level: 0, bp: 100, sp: 100 })

  /** 先攻から見たときと後攻から見たときの、行った手の行。 */
  function actionRows(state: DuelState): Record<Player, readonly DuelEvent[]> {
    const rows = (viewer: Player) => perspectiveOf(state, viewer).log.map(({ event }) => event).filter((event) => event.kind === '行動した')
    return { 先攻: rows('先攻'), 後攻: rows('後攻') }
  }

  /**
   * 先攻から見たときと後攻から見たときの、最後の行った手の行のすぐ次のできごと。
   *
   * 画面は、手の行のすぐ次が、その手のカードの解決を始めたできごとであることを前提に、解決を始めた行を
   * 出力しない（ADR-0077）。間に別のできごとが積まれるようになると、画面では同じ名前の 2 行に戻る。
   */
  function nextToAction(state: DuelState): Record<Player, DuelEvent | undefined> {
    const next = (viewer: Player) => {
      const log = perspectiveOf(state, viewer).log.map(({ event }) => event)
      const at = log.map((event) => event.kind).lastIndexOf('行動した')
      return at < 0 ? undefined : log[at + 1]
    }
    return { 先攻: next('先攻'), 後攻: next('後攻') }
  }

  /** 先攻の手札にそのカードを持たせて、そのフェイズで先攻が行動できる盤面。 */
  function holding(phase: Phase, card: CardInstance): DuelState {
    return readyToAct(phase, inZone(stocked(), '先攻', '手札', card))
  }

  // エネルギーゾーンは公開情報（総合ルール 第2部 第23章 1-1）、相手の手札は見られない（同 第21章 4-3）。
  it('エネルギーゾーンに置いたカードは、相手からも名指しされる', () => {
    const energy = instantiate({ id: '置くカード', card: freeUnit, owner: '先攻' })

    const placed = applyLegalAction(holding('エネルギーフェイズ', energy), { kind: 'エネルギーを置く', card: energy.id }, chooseFirst)

    const rows = actionRows(placed)
    expect(rows.後攻).toEqual([{ kind: '行動した', player: '先攻', action: 'エネルギーを置く', card: energy.id, square: undefined }])
    expect(rows.後攻).toEqual(rows.先攻)
  })

  // スクエアは公開情報（総合ルール 第2部 第23章 1-1）。
  it('スクエアに出したユニットは、相手からも名指しされる', () => {
    const unit = instantiate({ id: '出すユニット', card: freeUnit, owner: '先攻' })
    const state = holding('メインフェイズ', unit)
    const action = legalActions(state).find((each) => each.kind === 'カードをプレイする')
    if (action === undefined) throw new Error('プレイできるはずだった')

    const played = applyLegalAction(state, action, chooseFirst)

    const rows = actionRows(played)
    expect(rows.後攻).toEqual([
      { kind: '行動した', player: '先攻', action: 'カードをプレイする', card: unit.id, square: action.declaration.square },
    ])
    expect(rows.後攻).toEqual(rows.先攻)
  })

  // トラップゾーンのカードは裏向きで、相手から見てはならない（総合ルール 第2部 第21章 9-3）。
  it('トラップとしてプレイしたカードは、相手からは名指しされない', () => {
    const trap = instantiate({ id: '伏せるカード', card: freeUnit, owner: '先攻' })

    const set = applyLegalAction(holding('メインフェイズ', trap), { kind: 'トラップとしてプレイする', card: trap.id }, chooseFirst)

    const row = { kind: '行動した', player: '先攻', action: 'トラップとしてプレイする', card: trap.id, square: undefined } as const
    expect(actionRows(set)).toEqual({ 先攻: [row], 後攻: [{ ...row, card: undefined }] })
  })

  // 発動されたトラップはリゾルブゾーンで解決される（総合ルール 第2部 第20章 3-11）。裏向きの
  // トラップゾーン（同 第21章 9-3）を出て、表向きになっている。
  it('発動したトラップは、相手からも名指しされる', () => {
    const trapCard = defineTrap({ name: 'テスト・発動トラップ', level: 0, triggerIcon: { kind: '侵入', squares: [] } })
    const invader: UnitOnSquare = { id: '侵入したユニット', square: centerSquare, card: vanilla, controller: '後攻' }
    const board: DuelState = {
      ...inZone(readyToAct('メインフェイズ'), '先攻', 'トラップゾーン', instantiate({ id: '伏せたトラップ', card: trapCard, owner: '先攻' })),
      trapConditionsMet: [{ trap: '伏せたトラップ', occasion: { kind: '侵入', invader }, metAt: 0 }],
    }

    const activated = applyLegalAction(board, { kind: 'トラップを発動する', card: '伏せたトラップ' }, chooseFirst)

    const rows = actionRows(activated)
    expect(rows.後攻).toEqual([{ kind: '行動した', player: '先攻', action: 'トラップを発動する', card: '伏せたトラップ', square: undefined }])
    expect(rows.後攻).toEqual(rows.先攻)
    const resolved = { kind: '能力を解決した', controller: '先攻', via: '発動', source: '伏せたトラップ' } as const
    expect(nextToAction(activated)).toEqual({ 先攻: resolved, 後攻: resolved })
  })

  // 廃棄したカードは捨札に置かれ（総合ルール 第2部 第20章 3-12）、捨札はいつでも見られる（同 第21章 5-2）。
  it('廃棄したトラップは、相手からも名指しされる', () => {
    const board = inZone(readyToAct('メインフェイズ'), '先攻', 'トラップゾーン', instantiate({ id: '伏せたカード', card: freeUnit, owner: '先攻' }))

    const discarded = applyLegalAction(board, { kind: 'トラップを廃棄する', card: '伏せたカード' }, chooseFirst)

    const rows = actionRows(discarded)
    expect(rows.後攻).toEqual([{ kind: '行動した', player: '先攻', action: 'トラップを廃棄する', card: '伏せたカード', square: undefined }])
    expect(rows.後攻).toEqual(rows.先攻)
  })

  // 「勇気」はこのカードを公開し、コストとしてこのカードを捨札にして起動する（総合ルール 第5部 第2章 2）。
  it('起動した「勇気」は、相手からも名指しされる', () => {
    const courageCard = defineUnit({ name: 'テスト・勇気', level: 1, colors: ['赤'], bp: 1000, sp: 1000, abilities: [courage(1000)] })
    const holding = inZone(
      inZone(stocked(), '後攻', '手札', instantiate({ id: '勇気のカード', card: courageCard, owner: '後攻' })),
      '後攻',
      'エネルギーゾーン',
      instantiate({ id: 'エネルギー', card: vanilla, owner: '後攻' }),
    )
    // 後攻から見た味方エリアは row 2（`mySquare`）。「解決の入口ごとの言葉」の「勇気」と同じ置き方である。
    const placed: UnitOnSquare = { id: '置かれたユニット', square: mySquare, card: vanilla, controller: '先攻' }
    const board = checkCourageCondition(putOnSquare(holding, mySquare, instantiate({ id: '置かれたユニット', card: vanilla, owner: '先攻' })), placed)

    const activated = applyLegalAction(board, { kind: '「勇気」を起動する', card: '勇気のカード' }, chooseFirst)

    const rows = actionRows(activated)
    expect(rows.先攻).toEqual([{ kind: '行動した', player: '後攻', action: '「勇気」を起動する', card: '勇気のカード', square: undefined }])
    expect(rows.先攻).toEqual(rows.後攻)
    const resolved = { kind: '能力を解決した', controller: '後攻', via: '起動', source: '勇気のカード' } as const
    expect(nextToAction(activated)).toEqual({ 先攻: resolved, 後攻: resolved })
  })

  // 総合ルール 第3部 第8章 2-1: 使用コストを支払って、カードをプレイする。同 第2部 第20章 2-3:
  // プレイされたストラテジーは即座に解決される。
  it('行った手の行は、支払ったコストの後、その手が起こしたことより前に並ぶ', () => {
    const board = holdingStrategy()
    const before = board.log.length

    const played = applyLegalAction(board, { kind: 'カードをプレイする', declaration: { card: 'ストラテジー' } }, chooseFirst)

    const kinds = events(played).slice(before).map((event) => event.kind)
    expect(kinds.slice(0, 2)).toEqual(['コストを支払った', '行動した'])
    expect(kinds.slice(2)).toContain('能力を解決した')
    expect(kinds.slice(2)).toContain('命令を実行した')
  })

  // リゾルブゾーンにあるカードは表向きで置かれる（総合ルール 第2部 第21章 12-2）。
  it('プレイしたストラテジーは、相手からも名指しされる', () => {
    const played = applyLegalAction(holdingStrategy(), { kind: 'カードをプレイする', declaration: { card: 'ストラテジー' } }, chooseFirst)

    const rows = actionRows(played)
    expect(rows.後攻).toEqual([{ kind: '行動した', player: '先攻', action: 'カードをプレイする', card: 'ストラテジー', square: undefined }])
    expect(rows.後攻).toEqual(rows.先攻)
    const resolved = { kind: '能力を解決した', controller: '先攻', via: 'プレイ', source: 'ストラテジー' } as const
    expect(nextToAction(played)).toEqual({ 先攻: resolved, 後攻: resolved })
  })

  /**
   * もとから公開されているスクエアのユニットを指す手は、これまでどおり 1 行ずつ、同じ名指しで
   * 残る。積む場所が行動ごとに分かれた（ADR-0050）ので、写し方がずれていないかを見る。
   */
  describe('スクエアのユニットを指す手', () => {
    // 総合ルール 第3部 第9章 1
    it('スマッシュしたユニットが残る', () => {
      const board = putOnSquare(readyToAct('スマッシュフェイズ'), centerSquare, instantiate({ id: 'スマッシュ役', card: freeUnit, owner: '先攻' }))

      const smashed = applyLegalAction(board, { kind: 'スマッシュする', unit: 'スマッシュ役' }, chooseFirst)

      const row = { kind: '行動した', player: '先攻', action: 'スマッシュする', card: 'スマッシュ役', square: undefined } as const
      expect(actionRows(smashed)).toEqual({ 先攻: [row], 後攻: [row] })
    })

    // 総合ルール 第4部 第6章 2-1
    it('移動したユニットと移動先が残る', () => {
      const mover = defineUnit({ name: 'テスト・移動ユニット', level: 0, bp: 100, sp: 100, moveIcon: ['上', '下', '左', '右'] })
      const board = putOnSquare(readyToAct('メインフェイズ'), { row: 0, column: 1 }, instantiate({ id: '移動役', card: mover, owner: '先攻' }))
      const action = legalActions(board).find((each) => each.kind === 'ユニットを移動する')
      if (action === undefined) throw new Error('移動できるはずだった')

      const moved = applyLegalAction(board, action, chooseFirst)

      const row = { kind: '行動した', player: '先攻', action: 'ユニットを移動する', card: '移動役', square: action.destination } as const
      expect(actionRows(moved)).toEqual({ 先攻: [row], 後攻: [row] })
    })

    // 総合ルール 第4部 第2章 1
    it('起動型能力を起動したユニットが、支払ったコストの後に残る', () => {
      const activating = defineUnit({
        name: 'テスト・起動ユニット',
        level: 1,
        colors: ['赤'],
        bp: 1000,
        sp: 500,
        abilities: [
          activatedAbility({ energiesOfOwnColor: 1, discardsSelf: false }, function* (duel) {
            yield* drawCards(duel.controller, 1)
          }),
        ],
      })
      const board = putOnSquare(
        inZone(readyToAct('メインフェイズ'), '先攻', 'エネルギーゾーン', instantiate({ id: 'エネルギー', card: vanilla, owner: '先攻' })),
        mySquare,
        instantiate({ id: '起動役', card: activating, owner: '先攻' }),
      )
      const before = board.log.length

      const activated = applyLegalAction(board, { kind: '起動型能力を起動する', unit: '起動役', ability: 0 }, chooseFirst)

      const row = { kind: '行動した', player: '先攻', action: '起動型能力を起動する', card: '起動役', square: undefined } as const
      expect(actionRows(activated)).toEqual({ 先攻: [row], 後攻: [row] })
      expect(events(activated).slice(before, before + 2).map((event) => event.kind)).toEqual(['コストを支払った', '行動した'])
      const resolved = { kind: '能力を解決した', controller: '先攻', via: '起動', source: '起動役' } as const
      expect(nextToAction(activated)).toEqual({ 先攻: resolved, 後攻: resolved })
    })
  })

  /** 先攻の手札に、敵を 1 体選んで破壊するストラテジーを持たせ、払えるエネルギーと敵を置いた盤面。 */
  function holdingStrategy(): DuelState {
    const strategy = defineStrategy({
      name: 'テスト・順序ストラテジー',
      level: 1,
      colors: ['赤'],
      effect: function* (duel) {
        const target = yield* choose(duel.enemies())
        if (target !== undefined) yield* destroy(target)
      },
    })
    const inHand = instantiate({ id: 'ストラテジー', card: strategy, owner: '先攻' })
    return inZone(putOnSquare(holding('メインフェイズ', inHand), enemySquare, enemy('敵')), '先攻', 'エネルギーゾーン', enemy('エネルギー'))
  }
})

/**
 * ADR-0008。答えを 1 つずつ足しては同じ盤面に対して適用をやり直すので、途中まで積んだ
 * 記録が重なる余地は無い。
 */
describe('やり直しても二重にならない', () => {
  /** 敵が 2 枚あるので、能力の解決には答えが 1 つ要る（`protocol.ts` の `applyWithAnswers`）。 */
  function waitingForAnswer(): DuelState {
    const chooser = instantiate({ id: '選ぶ役', card: beginningChooser, owner: '先攻' })
    const placed = [
      [enemySquare, enemy('敵')],
      [anotherEnemySquare, enemy('もう 1 枚の敵')],
      [mySquare, chooser],
    ].reduce<DuelState>((state, [square, card]) => putOnSquare(state, square as Square, card as CardInstance), stocked())

    // すでに 1 度放棄されている（`readyToAct`）ので、次の放棄でバンクから 1 つ解決される
    // （総合ルール 第3部 第4章 4）。
    return readyToAct('エネルギーフェイズ', placed)
  }

  it('答えを待っている間は、まだ何も積まれない', () => {
    const state = waitingForAnswer()

    const asked = applyWithAnswers(state, PASS, [])

    expect(asked.kind).toBe('選んでほしい')
    expect(instructions(state)).toEqual([])
  })

  it('答えを足して適用し直しても、記録は 1 回分', () => {
    const state = waitingForAnswer()
    applyWithAnswers(state, PASS, [])

    const progress = applyWithAnswers(state, PASS, [0])

    if (progress.kind !== '進んだ') throw new Error('進んだはずだった')
    expect(instructions(progress.state)).toEqual([
      { kind: '選ぶ', card: '敵', square: undefined },
      { kind: '破壊する', card: '敵' },
    ])
  })
})

describe('山札の 1 番上を動かす命令が受け取る動きの値（ADR-0076）', () => {
  it('行き先が山札の動きの値は、型検査で弾かれる。命令が山札の上下を持たないため', () => {
    // 実行はしない。型検査（pnpm typecheck）が、下の 2 行の弾きを確認する。
    const typeOnly = () => {
      // @ts-expect-error 山札の中で動かす値は、山札の 1 番上を動かす命令では受け取れない。
      placeTopOfLibrary('山札の1番下に戻す')
      // @ts-expect-error 同上。
      placeTopOfLibrary('山札の1番上に裏向きで置く')
      // 行き先がプランゾーンの値は山札の中の動きではないので、受け取れる。
      placeTopOfLibrary('山札の1番上に表向きで置く')
    }

    expect(typeof typeOnly).toBe('function')
  })
})

/** バンクにある能力を 1 つ解決するところまで、連続して放棄する。 */
function resolveBank(state: DuelState): DuelState {
  return applyLegalAction(applyLegalAction(state, PASS, chooseFirst), PASS, chooseFirst)
}

import { describe, expect, it } from 'vitest'
import { putInZone } from './duel.js'
import { applyLegalActionRecording } from './legal-action.js'
import { passPriorityRecording } from './progress.js'
import { resolveEffectRecording } from './resolve.js'
import type { Chooser } from './resolve.js'
import {
  applyWithAnswers,
  cardIdsOf,
  cardsIn,
  cardsOn,
  checkBoardInvariants,
  choose,
  damagePlayer,
  damageUnit,
  defineUnit,
  destroy,
  drawCards,
  emptyDuelState,
  hope,
  instantiate,
  legalActions,
  lookAtOpponentHandAndDiscard,
  mayDo,
  passPriority,
  perspectiveOf,
  prepareDuel,
  putOnSquare,
  randomChooser,
  randomFromSeed,
  resolveEffect,
  smash,
  triggeredAbility,
} from './index.js'
import type { Card, CardInstance, ChoiceAnswer, Deck, DuelState, Effect, Player, Square, UnitCard } from './index.js'

/** 選択を求められたら常に最初の候補を選ぶ。 */
const chooseFirst: Chooser = (candidates) => candidates[0]

const vanilla = defineUnit({ name: 'テスト・バニラ', level: 1, colors: ['赤'], bp: 1000, sp: 1000 })
const sturdy = defineUnit({ name: 'テスト・大ＢＰ', level: 1, colors: ['赤'], bp: 5000, sp: 1000 })

/** 「希望」で敵を 1 枚破壊する赤いカード（総合ルール 第5部 第3章 2）。 */
const hopeful = defineUnit({
  name: 'テスト・希望',
  level: 1,
  colors: ['赤'],
  bp: 1000,
  sp: 1000,
  abilities: [
    hope(function* (duel) {
      const enemy = yield* choose(duel.enemies())
      if (enemy !== undefined) yield* destroy(enemy)
    }),
  ],
})

const homeSquare: Square = { row: 0, column: 1 }
const otherHomeSquare: Square = { row: 0, column: 2 }
const centerSquare: Square = { row: 1, column: 1 }

function unitOf(id: string, card: UnitCard, owner: Player): CardInstance {
  return instantiate({ id, card, owner })
}

/** どちらのプレイヤーも山札を切らさない盤面。`top` は後攻の山札の上に積む。 */
function stockedDuelState(top: readonly Card[] = []): DuelState {
  const libraryOf = (player: Player, cards: readonly Card[]) =>
    cards.map((card, index) => instantiate({ id: `${player}の山札${index}`, card, owner: player }))
  const ten = Array.from({ length: 10 }, () => vanilla)
  return putInZone(
    putInZone(emptyDuelState(), '先攻', '山札', libraryOf('先攻', ten)),
    '後攻',
    '山札',
    libraryOf('後攻', [...top, ...ten]),
  )
}

/** 盤面と、そこに至るまでの間に書き留めた途中の盤面。 */
interface Passed {
  readonly state: DuelState
  readonly eventBreaks: readonly DuelState[]
}

function pass(state: DuelState): Passed {
  const recorded = passPriorityRecording(state, chooseFirst)
  return { state: { ...recorded, phaseBreaks: [], eventBreaks: [] }, eventBreaks: recorded.eventBreaks }
}

/** `done` が真になるまで放棄を続け、最後の手の結果を返す。 */
function passUntil(state: DuelState, done: (state: DuelState) => boolean): Passed {
  let passed: Passed = { state, eventBreaks: [] }
  for (let count = 0; count < 50; count += 1) {
    passed = pass(passed.state)
    if (done(passed.state)) return passed
  }
  throw new Error('条件を満たすまで進まなかった')
}

const lastKinds = (breaks: readonly DuelState[]) => breaks.map(({ log }) => log.at(-1)?.event.kind)

const damageOn = (state: DuelState, square: Square) => cardsOn(state, square).map(({ id, damage }) => [id, damage])

describe('フェイズの中の途中の盤面: スマッシュと判定', () => {
  /** 先攻の中央エリアのユニットがスマッシュできる盤面。後攻の山札の上は「希望」を持つカードである。 */
  function smashReady(): DuelState {
    const board = putOnSquare(
      putInZone(stockedDuelState([hopeful]), '後攻', 'エネルギーゾーン', [unitOf('後攻のエネ', vanilla, '後攻')]),
      centerSquare,
      unitOf('スマッシュ役', vanilla, '先攻'),
    )
    return pass(passUntil(board, ({ turn }) => turn.phase === 'スマッシュフェイズ').state).state
  }

  const smashed = () => applyLegalActionRecording(smashReady(), { kind: 'スマッシュする', unit: 'スマッシュ役' }, chooseFirst)

  // 総合ルール 第3部 第9章 1、第3部 第18章 1
  it('ダメージを受けた盤面（判定の前）と、回復ステップで回復した盤面を書き留める', () => {
    const { eventBreaks, state } = smashed()

    expect(lastKinds(eventBreaks)).toEqual(['ダメージを受けた', 'ダメージを回復した'])
    expect(eventBreaks[0]?.damage.後攻).toBe(1000)
    expect(eventBreaks[0]?.smashJudgments).toEqual([])
    expect(eventBreaks[1]?.damage.後攻).toBe(0)
    expect(state.eventBreaks).toEqual([])
  })

  // 総合ルール 第3部 第19章 1
  it('希望ステップで表向きに置いた盤面は「希望」の解決より前で、その後に解決の途中が並ぶ', () => {
    const before = smashed().state
    const hopeStep = passUntil(before, ({ smashJudgments }) => smashJudgments[0]?.step === '希望ステップ')
    const [placed, resolving, destroyed] = hopeStep.eventBreaks

    expect(lastKinds(hopeStep.eventBreaks)).toEqual(['希望ステップでめくった', '能力を解決した', '命令を実行した'])
    expect(placed && cardsIn(placed, '後攻', 'スマッシュゾーン')).toHaveLength(1)
    expect(placed?.smashJudgments[0]?.faceUp).toBe('後攻の山札0')
    // 「希望」はまだ解決していないので、敵はスクエアにいる。最後の盤面では破壊されている。
    expect(placed && cardsOn(placed, centerSquare)).toHaveLength(1)
    expect(resolving && cardsOn(resolving, centerSquare)).toHaveLength(1)
    expect(destroyed && cardsOn(destroyed, centerSquare)).toHaveLength(0)
    expect(cardsOn(hopeStep.state, centerSquare)).toHaveLength(0)
  })

  // 総合ルール 第3部 第20章 1
  it('確定ステップは、裏返した後の盤面を書き留める', () => {
    const hopeStep = passUntil(smashed().state, ({ smashJudgments }) => smashJudgments[0]?.step === '希望ステップ')
    const confirm = passUntil(hopeStep.state, ({ smashJudgments }) => smashJudgments[0]?.step === '確定ステップ')

    expect(lastKinds(confirm.eventBreaks)).toEqual(['スマッシュ判定のステップが変わった'])
    expect(confirm.eventBreaks[0]?.smashJudgments[0]?.faceUp).toBeUndefined()
    expect(confirm.eventBreaks[0]?.log).toEqual(confirm.state.log)
  })
})

describe('フェイズの中の途中の盤面: バトルとルールエフェクト', () => {
  /** 同じＢＰのユニットどうしのバトルが始まった盤面。 */
  function battling(): DuelState {
    const facing = putOnSquare(
      putOnSquare(stockedDuelState(), homeSquare, unitOf('攻撃された', vanilla, '後攻')),
      homeSquare,
      unitOf('攻撃した', vanilla, '先攻'),
    )
    return pass(facing).state
  }

  // 総合ルール 第3部 第13章 2、第3部 第15章 2、第4部 第14章 2
  it('応酬が済んだ盤面は 2 体ともダメージを持ってスクエアにいて、次の盤面で捨札にある', () => {
    const exchanged = passUntil(battling(), ({ battles }) => battles[0]?.step === '第２ダメージステップ')
    const [damaged, discarded] = exchanged.eventBreaks

    expect(lastKinds(exchanged.eventBreaks)).toEqual(['バトルダメージを与えた', 'ルールで捨札に置かれた'])
    expect(damaged && damageOn(damaged, homeSquare)).toEqual([
      ['攻撃された', 1000],
      ['攻撃した', 1000],
    ])
    expect(discarded && cardsOn(discarded, homeSquare)).toEqual([])
    expect(discarded && cardsIn(discarded, '先攻', '捨札')).toHaveLength(1)
    expect(discarded && cardsIn(discarded, '後攻', '捨札')).toHaveLength(1)
  })
})

describe('フェイズの中の途中の盤面: 効果の命令', () => {
  /** 後攻の 2 体を並べた盤面で、先攻の効果を解決して書き留めた分を返す。 */
  function resolved(effect: Effect, chooser: Chooser = chooseFirst): readonly DuelState[] {
    const board = putOnSquare(
      putOnSquare(
        putInZone(stockedDuelState(), '後攻', '手札', [unitOf('後攻の手札', vanilla, '後攻')]),
        homeSquare,
        unitOf('的A', sturdy, '後攻'),
      ),
      otherHomeSquare,
      unitOf('的B', sturdy, '後攻'),
    )
    return resolveEffectRecording(board, effect, { controller: '先攻', via: '起動', source: undefined, chooser })
      .eventBreaks
  }

  const damages = (state: DuelState) =>
    [...cardsOn(state, homeSquare), ...cardsOn(state, otherHomeSquare)].map(({ damage }) => damage)

  // 総合ルール 第4部 第8章 2
  it('2 体に順にダメージを与える効果は、1 体目だけがダメージを受けた盤面が間に並ぶ', () => {
    const breaks = resolved(function* (duel) {
      const [first, second] = duel.enemies()
      if (first !== undefined) yield* damageUnit(first, 1000)
      if (second !== undefined) yield* damageUnit(second, 1000)
    })

    expect(breaks.map(damages)).toEqual([
      [0, 0],
      [1000, 0],
      [1000, 1000],
    ])
  })

  it('0 ダメージを与える命令は、盤面が変化しないので書き留めず、ログの行は残る', () => {
    const breaks = resolved(function* (duel) {
      const [first] = duel.enemies()
      if (first !== undefined) yield* damageUnit(first, 0)
      yield* damagePlayer('後攻', 0)
      if (first !== undefined) yield* damageUnit(first, 1000)
    })
    const last = breaks.at(-1)

    expect(breaks.map(damages)).toEqual([
      [0, 0],
      [1000, 0],
    ])
    expect(lastKinds(breaks)).toEqual(['能力を解決した', '命令を実行した'])
    // ユニットへの 2 回分の行が残る。プレイヤーへの 0 ダメージは、以前から盤面もログも変化しない。
    expect(last?.log.filter(({ event }) => event.kind === '命令を実行した')).toHaveLength(2)
  })

  it('選ぶ・見るだけで盤面が変化しない命令は、書き留めない', () => {
    const breaks = resolved(function* (duel) {
      yield* choose(duel.enemies())
      yield* lookAtOpponentHandAndDiscard([], { upTo: true })
    }, (candidates, _player, _purpose, _board, mayDecline) => (mayDecline === true ? undefined : candidates[0]))

    expect(lastKinds(breaks)).toEqual(['能力を解決した'])
  })

  it('命令が自分でログを積んで盤面を変化させた時も、書き留める', () => {
    const breaks = resolved(function* () {
      yield* lookAtOpponentHandAndDiscard([], { upTo: false })
    })

    expect(breaks).toHaveLength(2)
    expect(breaks[1] && cardsIn(breaks[1], '後攻', '捨札')).toHaveLength(1)
  })

  it('「してもよい」の「はい」の動きは 1 回だけ書き留め、「いいえ」は書き留めない', () => {
    const effect: Effect = function* () {
      yield* mayDo([], '1枚引く')
    }

    expect(resolved(effect)).toHaveLength(2)
    expect(resolved(effect, (_candidates, _player, _purpose, _board) => undefined)).toHaveLength(1)
  })

  it('命令を実行できず、盤面が変化しない時は、書き留めない', () => {
    const breaks = resolved(function* () {
      yield* drawCards('先攻', 0)
    })

    expect(breaks).toHaveLength(1)
  })
})

describe('フェイズの中の途中の盤面: 持ち方', () => {
  it('公開している関数が返す盤面では空で、書き留めた盤面は自分の並びを持たない', () => {
    const board = putOnSquare(stockedDuelState(), centerSquare, unitOf('スマッシュ役', vanilla, '先攻'))
    const ready = pass(passUntil(board, ({ turn }) => turn.phase === 'スマッシュフェイズ').state).state
    const outcome = smash(ready, 'スマッシュ役')
    // 放棄で確認するのは、途中の盤面が実際に書き留められる放棄である。
    const facing = putOnSquare(
      putOnSquare(stockedDuelState(), homeSquare, unitOf('攻撃された', vanilla, '後攻')),
      homeSquare,
      unitOf('攻撃した', vanilla, '先攻'),
    )
    let exchanging = pass(facing).state
    while (passPriorityRecording(exchanging, chooseFirst).eventBreaks.length === 0) exchanging = pass(exchanging).state
    const recorded = applyLegalActionRecording(ready, { kind: 'スマッシュする', unit: 'スマッシュ役' }, chooseFirst)

    expect(outcome.kind === '行った' && outcome.state.eventBreaks).toEqual([])
    expect(passPriority(exchanging, chooseFirst).eventBreaks).toEqual([])
    const effected = resolveEffect(ready, function* () {}, {
      controller: '先攻',
      via: '起動',
      source: undefined,
      chooser: chooseFirst,
    })
    expect(effected.eventBreaks).toEqual([])
    expect(recorded.eventBreaks.every((each) => each.eventBreaks.length === 0 && each.phaseBreaks.length === 0)).toBe(true)
  })
})

describe('フェイズの中の途中の盤面: 自動対戦', () => {
  const attacker = defineUnit({
    name: 'テスト・自動対戦A',
    level: 0,
    bp: 1000,
    sp: 1000,
    moveIcon: ['上', '下', '左', '右'],
  })
  const appearingAttacker = defineUnit({
    name: 'テスト・自動対戦B',
    level: 0,
    bp: 500,
    sp: 500,
    moveIcon: ['上', '下', '左', '右'],
    abilities: [
      triggeredAbility('登場した時', function* (duel) {
        for (const enemy of duel.enemies()) yield* damageUnit(enemy, 500)
      }),
    ],
  })
  const fillers = Array.from({ length: 13 }, (_, index) =>
    defineUnit({
      name: `テスト・自動対戦C${index}`,
      level: 0,
      bp: 500 + 500 * (index % 3),
      sp: 1000,
      moveIcon: ['上', '下', '左', '右'],
    }),
  )
  const deck: Deck = [attacker, appearingAttacker, ...fillers].flatMap((card) => [card, card, card, card])

  /** 手の前の盤面（`before`）から `after` に至るまでに書き留めた 2 つの並びが、決まりに合うことを確認する。 */
  function expectRecorded(
    before: DuelState,
    after: DuelState,
    recorded: Pick<Passed, 'eventBreaks'> & { readonly phaseBreaks: readonly DuelState[] },
    ids: ReturnType<typeof cardIdsOf>,
  ): void {
    // それぞれの並びは、並べ替える前からログの件数が増え続ける。
    for (const each of [recorded.phaseBreaks, recorded.eventBreaks]) {
      expect(each.every(({ log }, index) => index === 0 || log.length > (each[index - 1]?.log.length ?? 0))).toBe(true)
    }
    const breaks = [...recorded.phaseBreaks, ...recorded.eventBreaks]
    const lengths = breaks.map(({ log }) => log.length)

    // 2 つの並びを合わせて、ログの件数は重複せず、手の前より多い。
    expect(new Set(lengths).size).toBe(lengths.length)
    expect(lengths.every((length) => length > before.log.length && length <= after.log.length)).toBe(true)
    // 途中の盤面のログは、最後の盤面のログの先頭と同じで、見る人ごとに落としても同じである。
    for (const viewer of ['先攻', '後攻'] as const) {
      const finalLog = perspectiveOf(after, viewer).log
      for (const each of breaks) expect(perspectiveOf(each, viewer).log).toEqual(finalLog.slice(0, each.log.length))
    }
    for (const each of breaks) expect(checkBoardInvariants(each, ids)).toEqual([])
  }

  /** 1 本の自動対戦で書き留めた盤面の決まりを確認し、盤面ごとの最後のできごとの種類を返す。 */
  function selfPlay(seed: number): readonly string[] {
    const prepared = prepareDuel({ decks: [deck, deck], seed })
    if (prepared.kind !== '準備完了') throw new Error('準備できるデッキのはずだった')
    const ids = cardIdsOf(prepared.state)
    let state = prepared.state
    const picker = randomChooser(randomFromSeed(seed))
    const kinds: string[] = []

    for (let step = 0; step < 600 && state.result === undefined; step += 1) {
      const actions = legalActions(state)
      const action = picker.chooser(actions, '先攻', '効果の対象', state) as (typeof actions)[number]
      const answers: ChoiceAnswer[] = []
      let progress = applyWithAnswers(state, action, answers)
      // 選択で止まった盤面までの分も、同じ決まりに合う。
      while (progress.kind === '選んでほしい') {
        expect(progress.board.eventBreaks).toEqual([])
        expectRecorded(state, progress.board, progress, ids)
        const { candidates } = progress.choice
        const chosen = picker.chooser(candidates, '先攻', '効果の対象', state)
        answers.push(Math.max(0, candidates.indexOf(chosen as (typeof candidates)[number])))
        progress = applyWithAnswers(state, action, answers)
      }
      expectRecorded(state, progress.state, progress, ids)

      kinds.push(...progress.eventBreaks.map(({ log }) => log.at(-1)?.event.kind ?? ''))
      state = progress.state
    }
    return kinds
  }

  it('どの手でも、途中の盤面のログの件数は重複せず、カードはどこかのゾーンにある', () => {
    const kinds = new Set([1, 2, 3, 4, 5].flatMap(selfPlay))

    // 書き留める時点を、自動対戦がひととおり通っていること。
    expect([...kinds]).toEqual(
      expect.arrayContaining([
        'ダメージを受けた',
        'ダメージを回復した',
        '希望ステップでめくった',
        'スマッシュ判定のステップが変わった',
        '能力を解決した',
        '命令を実行した',
        'バトルダメージを与えた',
        'ルールで捨札に置かれた',
      ]),
    )
  }, 60_000)
})

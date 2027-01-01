import type { BattleStep, CardId, Duration, LoggedInstruction, Player, Square, SquareIndex, TrackingId, WireCardInstance, WireDuelEvent, WireEventBreak, WireLoggedEvent, WirePerspective, WireVisibleCard } from '@revolution/engine'

import type { BoardArrival } from './animation-clock.js'

/**
 * テストで、スマッシュ・スマッシュ判定・バトル・効果の解決が進む盤面を組み立てる道具。
 *
 * クライアントはエンジンを動かせない（ADR-0010）ので、エンジンが途中の盤面を書き留める時点（ADR-0081）と同じ順番で、
 * 1 つずつ進めた盤面を作成する。関数はどれも、渡した盤面を 1 段階進めた盤面を返す。
 */

const loggedIn = (board: WirePerspective, events: readonly WireDuelEvent[]): readonly WireLoggedEvent[] => [
  ...board.log,
  ...events.map((event) => ({ event, during: [] })),
]

/** できごとだけを積んだ盤面。 */
export const withEvents = (board: WirePerspective, ...events: readonly WireDuelEvent[]): WirePerspective => ({ ...board, log: loggedIn(board, events) })

const rivalOf = (player: Player): Player => (player === '先攻' ? '後攻' : '先攻')

const withSmashZone = (board: WirePerspective, player: Player, cards: readonly WireVisibleCard[]): WirePerspective => ({
  ...board,
  zones: { ...board.zones, [player]: { ...board.zones[player], スマッシュゾーン: cards } },
})

/** 裏向きのスマッシュ。 */
export const facedown = (trackingId: TrackingId): WireVisibleCard => ({ kind: '見えていない', orientation: 'リリース', trackingId })

/** `unit` がスマッシュして、相手に `amount` のダメージを与えた盤面（総合ルール 第3部 第9章 1）。 */
export function smashed(board: WirePerspective, unit: CardId, amount: number): WirePerspective {
  const smasher = board.squares.flat().find(({ id }) => id === unit)
  if (smasher === undefined) throw new Error(`ユニットがいない: ${unit}`)
  const target = rivalOf(smasher.controller)

  return {
    ...withEvents(
      board,
      { kind: '行動した', player: smasher.controller, action: 'スマッシュする', card: unit, square: undefined },
      { kind: 'ダメージを受けた', player: target, amount },
    ),
    squares: board.squares.map((cards) => cards.map((card) => (card.id === unit ? { ...card, orientation: 'フリーズ' } : card))),
    damage: { ...board.damage, [target]: board.damage[target] + amount },
  }
}

/** `player` の判定が始まり、回復した盤面（同 第3部 第17章 1、同 第3部 第18章 1）。進んでいる判定があれば、待機中にする。 */
export function judgmentStarted(board: WirePerspective, player: Player): WirePerspective {
  const repeats = Math.floor(board.damage[player] / 1000)
  const held = board.smashJudgments.at(-1)

  return {
    ...withEvents(
      board,
      ...(held === undefined ? [] : [{ kind: 'スマッシュ判定が待機中になった', player: held.player } as const]),
      { kind: 'スマッシュ判定が始まった', player, repeats },
      { kind: 'スマッシュ判定のステップが変わった', player, step: '回復ステップ', round: 0 },
      { kind: 'ダメージを回復した', player, amount: repeats * 1000 },
    ),
    damage: { ...board.damage, [player]: board.damage[player] - repeats * 1000 },
    smashJudgments: [
      ...board.smashJudgments,
      { player, step: '回復ステップ', repeats, round: 0, faceUp: undefined, heldBank: [], heldTriggered: [], startedAt: board.log.length },
    ],
  }
}

/** 今の判定で、山札の 1 番上の `card` をめくって、表向きに置いた盤面（同 第3部 第19章 1）。 */
export function cardRevealed(board: WirePerspective, card: WireCardInstance, trackingId: TrackingId): WirePerspective {
  const judgment = board.smashJudgments.at(-1)!
  const { player } = judgment
  const round = judgment.round + 1
  const next = withSmashZone(board, player, [{ kind: '見えている', instance: card, trackingId }, ...board.zones[player].スマッシュゾーン])

  return {
    ...next,
    log: loggedIn(board, [
      { kind: 'スマッシュ判定のステップが変わった', player, step: '希望ステップ', round },
      { kind: '希望ステップでめくった', player, card: card.id, name: card.card.name },
    ]),
    zones: { ...next.zones, [player]: { ...next.zones[player], 山札: board.zones[player].山札.slice(1) } },
    smashJudgments: [...board.smashJudgments.slice(0, -1), { ...judgment, step: '希望ステップ', round, faceUp: card.id }],
  }
}

/**
 * 裏返した盤面のログの形式。`新しいサーバ` は、ステップの見出しの後に裏返した行（#467）が続く。`古いサーバ` は
 * 見出しだけ。`知らない種類` は、見出しの後に、この画面が知らない種類のできごとが続く。古い画面が新しいサーバから
 * 裏返した行を受け取った時と同じ形式になる。
 */
export type FlippedLog = '新しいサーバ' | '古いサーバ' | '知らない種類'

/** 今の判定で、表向きに置いたカードを裏返した盤面（同 第3部 第20章 1）。 */
export function cardFlipped(board: WirePerspective, shape: FlippedLog = '新しいサーバ'): WirePerspective {
  const judgment = board.smashJudgments.at(-1)!
  const { player, faceUp, round } = judgment
  const flipping = board.zones[player].スマッシュゾーン.find((card) => card.kind === '見えている' && card.instance.id === faceUp)
  const cards = board.zones[player].スマッシュゾーン.map((card) =>
    card === flipping && card.kind === '見えている' ? facedown(card.trackingId!) : card,
  )
  const name = flipping?.kind === '見えている' ? flipping.instance.card.name : undefined
  // 待機中の判定が表向きに置いたカードは、まだスマッシュではない（総合ルール 第2部 第21章 7-2。エンジンの `smashesOf`）。
  const waiting = board.smashJudgments.slice(0, -1).map((each) => each.faceUp)
  const smashes = cards.filter((card) => card.kind !== '見えている' || !waiting.includes(card.instance.id)).length
  const confirmed = {
    新しいサーバ: [{ kind: '確定ステップで裏返した', player, name, smashes } as const],
    古いサーバ: [],
    知らない種類: [{ kind: 'この画面が知らないできごと', player } as unknown as WireDuelEvent],
  }[shape]

  return {
    ...withSmashZone(board, player, cards),
    log: loggedIn(board, [{ kind: 'スマッシュ判定のステップが変わった', player, step: '確定ステップ', round }, ...confirmed]),
    smashJudgments: [...board.smashJudgments.slice(0, -1), { ...judgment, step: '確定ステップ', faceUp: undefined }],
  }
}

/** 今の判定が終わった盤面（同 第3部 第17章 3）。待機中の判定があれば、そちらに戻る。 */
export function judgmentEnded(board: WirePerspective): WirePerspective {
  const { player } = board.smashJudgments.at(-1)!
  const rest = board.smashJudgments.slice(0, -1)
  const resumed = rest.at(-1)

  return {
    ...withEvents(
      board,
      { kind: 'スマッシュ判定が終わった', player },
      ...(resumed === undefined ? [] : [{ kind: 'スマッシュ判定が戻った', player: resumed.player } as const]),
    ),
    smashJudgments: rest,
  }
}

/** `player` のスマッシュが 7 枚になって決着した盤面（同 第3部 第3章 1）。 */
export function decided(board: WirePerspective, player: Player): WirePerspective {
  const result = { kind: '勝利', winner: rivalOf(player), defeats: [{ player, conditions: ['スマッシュ'] }] } as const
  return { ...withEvents(board, { kind: '決着した', result }), result }
}

const eventBreakOf = ({ log, namedInLog: _namedInLog, ...board }: WirePerspective): WireEventBreak => ({ ...board, logLength: log.length })

/** `boards` の最後を最後の盤面、それより前を途中の盤面にして届くメッセージ。`before` は、その前に届いていた盤面。 */
export function arrivalOf(before: WirePerspective, ...boards: readonly WirePerspective[]): BoardArrival & { readonly perspective: WirePerspective } {
  return { perspective: boards.at(-1)!, phaseBreaks: [], eventBreaks: boards.slice(0, -1).map(eventBreakOf), animateFrom: before.log.length }
}

/** バトルのスクエアの位置（`squares` の何番目か）。 */
const battleIndexOf = (board: WirePerspective): number => {
  const { square } = board.battles.at(-1)!
  return square.row * 3 + square.column
}

/**
 * `square`（既定は中央エリア・中）で、そこにいた `attacked` に `attacker` が重なってバトルが始まり、第1バトルステップに
 * なった盤面（総合ルール 第3部 第11章 1・3）。
 */
export function battleStarted(board: WirePerspective, attacker: WireCardInstance, attacked: WireCardInstance, square: Square = { row: 1, column: 1 }): WirePerspective {
  const index = square.row * 3 + square.column
  return {
    ...withEvents(
      board,
      // 処理中のバトルがあれば、待機中にする（総合ルール 第3部 第11章 2-1）。
      ...board.battles.slice(-1).map((held) => ({ kind: 'バトルが待機中になった', square: held.square }) as const),
      { kind: 'バトルが始まった', square, attacker: attacker.id, attacked: attacked.id },
      { kind: 'バトルのステップが変わった', step: '第１バトルステップ' },
    ),
    squares: board.squares.map((cards, at) => (at === index ? [attacked, attacker] : cards.filter(({ id }) => id !== attacker.id && id !== attacked.id))),
    battles: [
      ...board.battles,
      { square, attacker: attacker.id, attacked: attacked.id, step: '第１バトルステップ', dealtDamage: [], endOfBattleTriggered: false, heldBank: [], heldTriggered: [], startedAt: board.log.length },
    ],
  }
}

/**
 * バトルが `step` に進んだ盤面（同 第3部 第11章 3）。バトル終了ステップでは、エンジンと同じく、続けて勝敗の行を積む
 * （同 第16章 1-1）。スクエアに 1 体だけ残っていれば、それが勝者である。
 */
export function battleStepped(board: WirePerspective, step: BattleStep): WirePerspective {
  const battle = board.battles.at(-1)!
  const here = board.squares[battle.square.row * 3 + battle.square.column]!
  const remaining = [battle.attacker, battle.attacked].filter((id) => here.some((card) => card.id === id))
  const decided = { kind: 'バトルの勝敗が決まった', winner: remaining.length === 1 ? remaining[0] : undefined } as const
  return {
    ...withEvents(board, { kind: 'バトルのステップが変わった', step }, ...(step === 'バトル終了ステップ' ? [decided] : [])),
    battles: [...board.battles.slice(0, -1), { ...battle, step }],
  }
}

/**
 * バトル終了ステップのルールの捨札（同 第3部 第16章 2-1・2-2）を済ませた盤面。エンジンは、捨札に置いた時点の盤面を
 * 途中の盤面として書き留めてから、バトルの終わりの処理を済ませたことにする。`ruleDiscarded` の盤面が、書き留めた
 * 途中の盤面にあたる。
 */
export function endOfBattleResolved(board: WirePerspective): WirePerspective {
  const battle = board.battles.at(-1)!
  return { ...board, battles: [...board.battles.slice(0, -1), { ...battle, endOfBattleTriggered: true }] }
}

/** バトルが `step` に進み、`hits` のバトルダメージを与えた盤面（同 第3部 第13章 1・第15章 1）。`from` が与えるユニット。 */
export function battleDamaged(board: WirePerspective, step: BattleStep, hits: readonly { readonly from: CardId; readonly amount: number }[]): WirePerspective {
  const stepped = battleStepped(board, step)
  const here = stepped.squares[battleIndexOf(stepped)]!
  const targetOf = (from: CardId): CardId => here.find(({ id }) => id !== from)!.id
  const battle = stepped.battles.at(-1)!
  return {
    ...withEvents(stepped, ...hits.map(({ from, amount }) => ({ kind: 'バトルダメージを与えた', from, to: targetOf(from), amount }) as const)),
    squares: stepped.squares.map((cards) =>
      cards.map((card) => {
        const dealt = hits.filter(({ from }) => targetOf(from) === card.id && here.includes(card))
        return dealt.length === 0 ? card : { ...card, damage: card.damage + dealt.reduce((sum, { amount }) => sum + amount, 0) }
      }),
    ),
    battles: [...stepped.battles.slice(0, -1), { ...battle, dealtDamage: [...battle.dealtDamage, ...hits.map(({ from }) => from)] }],
  }
}

/** スクエアにいる `ids` のユニットを、ルールで持ち主の捨札に置いた盤面（同 第4部 第14章 4）。 */
export function ruleDiscarded(board: WirePerspective, ids: readonly CardId[], trackingOf: (card: WireCardInstance) => TrackingId = (card) => (card.trackingId ?? 0) + 500): WirePerspective {
  const gone = board.squares.flat().filter(({ id }) => ids.includes(id))
  let zones = board.zones
  for (const card of gone) {
    const discarded: WireVisibleCard = { kind: '見えている', instance: { ...card, damage: 0, orientation: 'リリース', trackingId: undefined }, trackingId: trackingOf(card) }
    zones = { ...zones, [card.owner]: { ...zones[card.owner], 捨札: [discarded, ...zones[card.owner].捨札] } }
  }
  return {
    ...withEvents(board, { kind: 'ルールで捨札に置かれた', cards: ids }),
    squares: board.squares.map((cards) => cards.filter(({ id }) => !ids.includes(id))),
    zones,
  }
}

/** バトルが終わった盤面（同 第3部 第16章 3・4）。待機中のバトルがあれば、そちらに戻る（同 第3部 第11章 2-1）。 */
export function battleEnded(board: WirePerspective): WirePerspective {
  const rest = board.battles.slice(0, -1)
  const resumed = rest.at(-1)
  return {
    ...withEvents(board, { kind: 'バトルが終わった' }, ...(resumed === undefined ? [] : [{ kind: 'バトルが戻った', square: resumed.square } as const])),
    battles: rest,
  }
}

/** `controller` が、`source` の効果の解決を始めた盤面（総合ルール 第4部 第8章 2）。 */
export function effectBegun(board: WirePerspective, controller: Player, source: CardId | undefined, via: '誘発' | '起動' | '発動' | 'プレイ' | '希望' = 'プレイ'): WirePerspective {
  return withEvents(board, { kind: '能力を解決した', controller, via, source })
}

const instructed = (board: WirePerspective, controller: Player, instruction: LoggedInstruction): WirePerspective =>
  withEvents(board, { kind: '命令を実行した', controller, instruction })

const mapUnit = (board: WirePerspective, id: CardId, change: (card: WireCardInstance) => WireCardInstance): WirePerspective['squares'] =>
  board.squares.map((cards) => cards.map((card) => (card.id === id ? change(card) : card)))

/** 効果が、盤面の `card`（カード・エリア）を選んだ盤面。 */
export function effectChose(board: WirePerspective, controller: Player, chosen: { readonly card?: CardId; readonly areaRow?: SquareIndex }): WirePerspective {
  return instructed(board, controller, { kind: '選ぶ', card: chosen.card, square: undefined, ...(chosen.areaRow === undefined ? {} : { areaRow: chosen.areaRow }) })
}

/** 効果が、ユニット `card` に `amount` のダメージを与えた盤面。 */
export function unitDamaged(board: WirePerspective, controller: Player, card: CardId, amount: number): WirePerspective {
  return { ...instructed(board, controller, { kind: 'ユニットにダメージを与える', card, amount }), squares: mapUnit(board, card, (unit) => ({ ...unit, damage: unit.damage + amount })) }
}

/** 効果が、プレイヤー `player` に `amount` のダメージを与えた盤面。 */
export function playerDamaged(board: WirePerspective, controller: Player, player: Player, amount: number): WirePerspective {
  return { ...instructed(board, controller, { kind: 'プレイヤーにダメージを与える', player, amount }), damage: { ...board.damage, [player]: board.damage[player] + amount } }
}

/** 効果が、ユニット `card` の BP か SP を、`duration` の間 `amount` 変更した盤面（総合ルール 第4部 第12章）。 */
export function statChanged(
  board: WirePerspective,
  controller: Player,
  card: CardId,
  part: 'bp' | 'sp',
  amount: number,
  duration: Duration = 'ターンの終わりまで',
): WirePerspective {
  const unit = board.squares.flat().find(({ id }) => id === card)!
  const face = unit.card.type === 'ユニット' ? unit.card : { bp: 0, sp: 0 }
  const current = board.effective.find((each) => each.card === card) ?? { card, bp: face.bp, sp: face.sp, attributes: [] }
  const applied = { ...current, [part]: current[part] + amount }
  return {
    ...instructed(board, controller, { kind: '継続効果を作成する', card, duration, change: { kind: part === 'bp' ? 'ＢＰの変更' : 'ＳＰの変更', amount } }),
    effective: [...board.effective.filter((each) => each.card !== card), applied],
  }
}

/** 効果が、ユニット `card` を破壊して、持ち主の捨札に置いた盤面（総合ルール 第2部 第21章 1-5・5-1）。 */
export function unitDestroyed(board: WirePerspective, controller: Player, card: CardId): WirePerspective {
  const unit = board.squares.flat().find(({ id }) => id === card)!
  const discarded: WireVisibleCard = { kind: '見えている', instance: { ...unit, damage: 0, orientation: 'リリース', trackingId: undefined }, trackingId: (unit.trackingId ?? 0) + 500 }
  return {
    ...instructed(board, controller, { kind: '破壊する', card }),
    squares: board.squares.map((cards) => cards.filter(({ id }) => id !== card)),
    zones: { ...board.zones, [unit.owner]: { ...board.zones[unit.owner], 捨札: [discarded, ...board.zones[unit.owner].捨札] } },
  }
}

/** 効果が、山札をシャッフルした盤面（盤面に動くものが無い結果）。 */
export function deckShuffled(board: WirePerspective, controller: Player): WirePerspective {
  return instructed(board, controller, { kind: '山札をシャッフルする', withPlan: false })
}

/** 効果が、ユニット `card` を `orientation` の向きにした盤面。 */
export function unitTurned(board: WirePerspective, controller: Player, card: CardId, orientation: 'リリース' | 'フリーズ'): WirePerspective {
  return { ...instructed(board, controller, { kind: '向きを変える', card, orientation }), squares: mapUnit(board, card, (unit) => ({ ...unit, orientation })) }
}

/** 効果が、ユニット `card` に、能力の付与や移動方向の変更の継続効果を作成した盤面。盤面の値は変化しない。 */
export function continuousCreated(board: WirePerspective, controller: Player, card: CardId, change: Extract<LoggedInstruction, { kind: '継続効果を作成する' }>['change']): WirePerspective {
  return instructed(board, controller, { kind: '継続効果を作成する', card, duration: 'ターンの終わりまで', change })
}

/** 効果が、ユニット `card` を、別のスクエア `square` へ置いた盤面。 */
export function unitPlaced(board: WirePerspective, controller: Player, card: CardId, square: Square): WirePerspective {
  const unit = board.squares.flat().find(({ id }) => id === card)!
  const index = square.row * 3 + square.column
  return {
    ...instructed(board, controller, { kind: 'スクエアへ置く', card, action: '向きを変えずに置く', square }),
    squares: board.squares.map((cards, at) => [...cards.filter(({ id }) => id !== card), ...(at === index ? [unit] : [])]),
  }
}

/** 効果が、ユニット `card` を、持ち主の手札に戻した盤面。 */
export function unitReturned(board: WirePerspective, controller: Player, card: CardId): WirePerspective {
  const unit = board.squares.flat().find(({ id }) => id === card)!
  const returned: WireVisibleCard = { kind: '見えている', instance: { ...unit, damage: 0, orientation: 'リリース', trackingId: undefined }, trackingId: (unit.trackingId ?? 0) + 500 }
  return {
    ...instructed(board, controller, { kind: 'ゾーンへ置く', card, action: '手札に加える', to: '手札', player: unit.owner }),
    squares: board.squares.map((cards) => cards.filter(({ id }) => id !== card)),
    zones: { ...board.zones, [unit.owner]: { ...board.zones[unit.owner], 手札: [...board.zones[unit.owner].手札, returned] } },
  }
}

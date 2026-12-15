import type { CardId, Player, TrackingId, WireCardInstance, WireDuelEvent, WireEventBreak, WireLoggedEvent, WirePerspective, WireVisibleCard } from '@revolution/engine'

import type { BoardArrival } from './animation-clock.js'

/**
 * テストで、スマッシュとスマッシュ判定が進む盤面を組み立てる道具。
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

/** 今の判定で、表向きに置いたカードを裏返した盤面（同 第3部 第20章 1）。 */
export function cardFlipped(board: WirePerspective): WirePerspective {
  const judgment = board.smashJudgments.at(-1)!
  const { player, faceUp, round } = judgment
  const cards = board.zones[player].スマッシュゾーン.map((card) =>
    card.kind === '見えている' && card.instance.id === faceUp ? facedown(card.trackingId!) : card,
  )

  return {
    ...withSmashZone(board, player, cards),
    log: loggedIn(board, [{ kind: 'スマッシュ判定のステップが変わった', player, step: '確定ステップ', round }]),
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

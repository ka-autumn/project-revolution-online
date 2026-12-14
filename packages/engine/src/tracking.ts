import type { CardId, CardInstance, DuelState } from './duel.js'
import { cardsIn } from './duel.js'
import { PLAYERS } from './player.js'
import type { Player } from './player.js'
import { PLAYER_ZONES } from './zone.js'

/**
 * 見る人ごとに振る、カードの追跡の識別子（ADR-0079）。
 *
 * 見る人がそのカードを目で追える間だけ同じ値になる。エンジンの識別子（`CardId`）と違って、
 * 見えていないカードにも付けて送れる。値はその見る人の中での通し番号で、番号そのものに
 * 意味は無い。
 */
export type TrackingId = number

/** エンジンの識別子から、見る人の追跡の識別子を取得する関数。盤面にあるカードのすべてに値を返す。 */
export type TrackingIdOf = (card: CardId) => TrackingId

/**
 * 1 人の見る人について、次の盤面の追跡の識別子を決定するのに要るもの。
 *
 * サーバが部屋の中に見る人ごとに持つ。置き場には書かない。
 */
export interface CardTracking {
  /** この人に最後に送った盤面。次の盤面との違いは、ここから参照する。 */
  readonly board: DuelState
  /** `board` にあるカードの、追跡の識別子。 */
  readonly ids: ReadonlyMap<CardId, TrackingId>
  /** これまでに振った数。振り直した番号は再び使わない。 */
  readonly issued: number
}

/**
 * この人に `board` を送る時の追跡の識別子を決定する（ADR-0079）。
 *
 * `previous` はこの人に最後に送った盤面の分で、まだ何も送っていなければ `undefined`（すべて新しく振る）。
 * 前の盤面にあったカードは、次のどれにも当たらない限り、同じ番号のままにする。戻る時（`ひとつ戻る`・
 * `取り消す`）も同じで、一度振り直した番号は前の番号へ戻らない。
 *
 * - 相手の手札に、前の盤面には無かったのに今はある。手札の中で他のカードと見分けが付かなくなる。
 * - 相手の手札から、前の盤面にあったカードが 1 枚でも出ていった。出ていったカードと、いま相手の
 *   手札にあるカードのすべてを振り直す。手札は、出入りのたびに混ぜる束として扱う。出ていったカードか
 *   手札に残ったカードの番号が続くと、どのカードが出ていったかが分かる。
 * - 前の盤面より後に山札がシャッフルされ、前の盤面かいまの盤面で、そのプレイヤーの山札
 *   （プランゾーンを含む。総合ルール 第2部 第21章 3-1）にあった。シャッフルより先に山札を離れた
 *   カードも、どれが抜き出されたかを見分けられない。
 *
 * `lastBoard` は、途中の盤面を順に通す時に、一緒に送る最後の盤面を渡す（ADR-0081）。シャッフルの有無を、
 * 前の盤面から `lastBoard` までのログで判定する。抜き出した直後の途中の盤面にはまだシャッフルが無く、`board`
 * までのログで判定すると、抜き出したカードの番号が続いて、山札の何枚目だったかが分かるためである。
 * 省略すると `board` までで判定する。
 *
 * 新しく振る番号は、`board` の並びの順の通し番号である。エンジンの識別子や、見えていない情報の順に
 * 振ると、番号の順から届いていない情報が分かる（#95）。
 */
export function trackCards(
  previous: CardTracking | undefined,
  board: DuelState,
  viewer: Player,
  lastBoard: DuelState = board,
): CardTracking {
  const lost = previous === undefined ? new Set<CardId>() : cardsLostSight(previous.board, board, viewer, lastBoard)
  let issued = previous?.issued ?? 0
  const ids = new Map<CardId, TrackingId>()
  for (const { id } of cardsOnBoard(board)) {
    const kept = lost.has(id) ? undefined : previous?.ids.get(id)
    ids.set(id, kept ?? (issued += 1))
  }
  return { board, ids, issued }
}

/** `tracking` の盤面にあるカードの追跡の識別子を取得する関数。 */
export function trackingIdOf(tracking: CardTracking): TrackingIdOf {
  return (card) => {
    const id = tracking.ids.get(card)
    if (id === undefined) throw new Error('追跡の識別子を振っていないカードがある')
    return id
  }
}

/** 盤面にあるすべてのカード。並びは、ゾーン（プレイヤーの順・ゾーンの順）、スクエア、解決ゾーン。 */
function cardsOnBoard(board: DuelState): readonly CardInstance[] {
  return [
    ...PLAYERS.flatMap((player) => PLAYER_ZONES.flatMap((zone) => cardsIn(board, player, zone))),
    ...board.squares.flat(),
    ...board.resolveZone,
  ]
}

/** 前の盤面からの変化で、`viewer` が見分けられなくなったカード。 */
function cardsLostSight(previous: DuelState, board: DuelState, viewer: Player, lastBoard: DuelState): ReadonlySet<CardId> {
  const mixedInHand = PLAYERS.filter((player) => player !== viewer).flatMap((player) =>
    cardsMixedInHand(previous, board, player),
  )

  const shuffled = shuffledSince(previous, lastBoard).flatMap((player) =>
    [previous, board].flatMap((state) =>
      [...cardsIn(state, player, 'プランゾーン'), ...cardsIn(state, player, '山札')].map((card) => card.id),
    ),
  )
  return new Set([...mixedInHand, ...shuffled])
}

/**
 * 前の盤面からの変化で、`owner` の手札を相手から見て、見分けられなくなったカード。何も出ていって
 * いなければ、入ったカードである。1 枚でも出ていったら、前の手札といまの手札にあるカードのすべてである。
 */
function cardsMixedInHand(previous: DuelState, board: DuelState, owner: Player): readonly CardId[] {
  const before = cardsIn(previous, owner, '手札').map((card) => card.id)
  const now = cardsIn(board, owner, '手札').map((card) => card.id)
  const stayed = new Set(now)
  if (before.some((card) => !stayed.has(card))) return [...before, ...now]

  const already = new Set(before)
  return now.filter((card) => !already.has(card))
}

/**
 * `previous` より後に積まれたログで、山札をシャッフルしたプレイヤー。
 *
 * ログは後ろに積むだけなので、後に積まれた行は `previous` の長さより後ろにある。`ひとつ戻る`・
 * `取り消す` で前の盤面へ戻る時は、いまのログが前のログの続きにならず短くなるので、ここは空になる。
 * 戻る範囲に山札のシャッフルがあれば、戻せない（`protocol.ts` の `blockerSince`）。
 */
function shuffledSince(previous: DuelState, board: DuelState): readonly Player[] {
  return board.log
    .slice(previous.log.length)
    .flatMap(({ event }) =>
      event.kind === '命令を実行した' && event.instruction.kind === '山札をシャッフルする' ? [event.controller] : [],
    )
}

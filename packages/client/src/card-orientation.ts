import { PLAYERS, indexOfSquare, squareFromView } from '@revolution/engine'
import type { Orientation, Player, TrackingId, WirePerspective, WireVisibleCard } from '@revolution/engine'

/*
 * 盤面のカードの向きの取得と、向きの回転のデータ（ADR-0079・ADR-0080）。いつ回すかは `animation-clock.ts` が決定する。
 */

/** 向きを持つカード 1 枚。 */
export interface OrientedCard {
  /** 置き場所（どのスクエアか、誰のどのゾーンか）。ゾーンの中の何番目かは含めない。 */
  readonly place: string
  readonly controller: Player
  readonly orientation: Orientation
}

/** 今回っているカード 1 枚の時刻。どちら向きに回るかは、カードの向きから分かる。 */
export interface CardRotation {
  /** 回り始めた時刻。同じカードの別の回転を見分ける。 */
  readonly startedAt: number
  /** 回り始めてからのミリ秒。 */
  readonly elapsed: number
}

/** 向きが変化するゾーンのうち、スクエア以外（総合ルール 第3部 第5章 1）。盤面の並び順。 */
const TURNING_ZONES = ['トラップゾーン', 'エネルギーゾーン', 'スマッシュゾーン'] as const

const orientationOf = (card: WireVisibleCard): Orientation => (card.kind === '見えている' ? card.instance.orientation : card.orientation)

/**
 * 向きを持つカードを、追跡の識別子ごとに取得する。並びは画面での順（スクエアは左上から右下へ、次に、先攻・後攻の
 * 順でトラップ → エネルギー → スマッシュ）。
 *
 * 追跡の識別子が無いカード（古いサーバの盤面）は含めない。前の盤面のどのカードかを結び付けられないためである。
 */
export function orientedCardsOf(board: WirePerspective): ReadonlyMap<TrackingId, OrientedCard> {
  const found = new Map<TrackingId, OrientedCard>()
  // 見る人から見た奥の行が、画面の上になる（`view-model.ts` の `squareViews`）。
  const rows = [2, 1, 0] as const
  const columns = [0, 1, 2] as const
  for (const row of rows) {
    for (const column of columns) {
      const at = indexOfSquare(squareFromView(board.viewer, { row, column }))
      for (const { trackingId, controller, orientation } of board.squares[at] ?? []) {
        if (trackingId !== undefined) found.set(trackingId, { place: `スクエア:${at}`, controller, orientation })
      }
    }
  }
  for (const player of PLAYERS) {
    for (const zone of TURNING_ZONES) {
      for (const card of board.zones[player][zone]) {
        if (card.trackingId !== undefined) {
          found.set(card.trackingId, { place: `${zone}:${player}`, controller: player, orientation: orientationOf(card) })
        }
      }
    }
  }

  return found
}

/** スマートフォンで、カードを並べずに枚数を表示するゾーン（エネルギー・スマッシュ。ADR-0034）にあるカードか。 */
export function isCountedOnPhone({ place }: OrientedCard): boolean {
  return place.startsWith('エネルギーゾーン:') || place.startsWith('スマッシュゾーン:')
}

/** `orientations` のカードだけを、その向きにした盤面。 */
export function withOrientations(board: WirePerspective, orientations: ReadonlyMap<TrackingId, Orientation>): WirePerspective {
  const given = (id: TrackingId | undefined): Orientation | undefined => (id === undefined ? undefined : orientations.get(id))
  const zonesOf = (player: Player): WirePerspective['zones'][Player] => {
    const zones = { ...board.zones[player] }
    for (const zone of TURNING_ZONES) {
      zones[zone] = zones[zone].map((card) => {
        const orientation = given(card.trackingId)
        if (orientation === undefined) return card
        return card.kind === '見えている' ? { ...card, instance: { ...card.instance, orientation } } : { ...card, orientation }
      })
    }

    return zones
  }

  return {
    ...board,
    squares: board.squares.map((cards) => cards.map((card) => ({ ...card, orientation: given(card.trackingId) ?? card.orientation }))),
    zones: { 先攻: zonesOf('先攻'), 後攻: zonesOf('後攻') },
  }
}

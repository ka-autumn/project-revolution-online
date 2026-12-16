import { PLAYERS } from '@revolution/engine'
import type { WirePerspective } from '@revolution/engine'

import type { BoardPicking } from './board-picking.js'
import { cardKeyOf } from './board-card.js'
import { Card } from './duel-board.js'
import type { ChoicePicking } from './input-model.js'
import type { BoardView, CardView } from './view-model.js'

/*
 * バトルのスクエアを拡大した枠（対戦画面の仕様書の「バトル」）。位置・大きさ・広がり方は、`battle-motion.ts` が
 * 時計から計算して塗る。ここは、中に置くものだけを決定する。
 */

/** 拡大した枠の、相手側と自分側の場所。ユニットがスクエアを離れても場所は残し、残ったユニットの位置を動かさない。 */
export type StageSide = '相手' | '自分'

/**
 * 拡大の間の、画面の側の操作（クリックモードでバトル中に手を選ぶ時）。`away` は「盤面を見る」で拡大をやめている間。
 */
export interface StageLook {
  readonly away: boolean
  readonly onLook: () => void
}

/**
 * 拡大した枠。相手のユニットを左、自分のユニットを右に並べる。
 *
 * `live` の間は、枠の中のカードがカードの詳細・キーボード・読み上げを受け持ち、盤面のスクエアのカードは飾りにする
 * （`BoardGrid` の `stagedSquare`）。1 枚につき 1 つだけ働くようにするためである。`live` でない間（「盤面を見る」で
 * 拡大をやめている間）は、枠を飾りにして、盤面のスクエアのカードを働かせる。
 */
export function BattleStage({ view, live, look, picking }: {
  readonly view: BoardView
  readonly live: boolean
  readonly look: StageLook | undefined
  readonly picking: BoardPicking | undefined
}) {
  const { battle } = view
  if (battle === undefined) return null
  const here = view.squares.flat().find(({ square }) => square.row === battle.square.row && square.column === battle.square.column)
  const unitOf = (side: StageSide): CardView | undefined => here?.cards.find((card) => card.kind === '表' && card.controlledBy === side)

  return (
    <>
      <div key="shade" class="stage-shade" aria-hidden="true" />
      <section
        key="stage"
        class="stage"
        aria-label={`バトル中（${battle.place}）`}
        aria-hidden={live ? undefined : 'true'}
        {...(live ? {} : { inert: true })}
      >
        <span class="square__battle">バトル中</span>
        {look !== undefined && !look.away && (
          <button type="button" class="stage__look" onClick={look.onLook}>
            盤面を見る
          </button>
        )}
        {(['相手', '自分'] as const).map((side) => {
          const unit = unitOf(side)
          return (
            <div key={side} class={`stage__slot stage__slot--${side}`} data-stage-side={side}>
              {unit !== undefined && <Card key={cardKeyOf(unit)} card={unit} picking={live ? picking : undefined} decorative={!live} />}
            </div>
          )
        })}
      </section>
    </>
  )
}

/**
 * 選択が、盤面のカードかスクエアを選ばせているか。手札だけから選ぶ選択は含めない。手札は拡大の間も暗くしないので、
 * 拡大をやめなくても見えるためである。
 */
export function picksOnBoard(board: WirePerspective, picking: Pick<ChoicePicking, 'pickable' | 'squares' | 'hidden'>): boolean {
  if (picking.squares.length > 0 || picking.hidden.some(({ zone }) => zone !== '手札')) return true
  const inHand = new Set(PLAYERS.flatMap((player) => board.zones[player].手札.flatMap((card) => (card.kind === '見えている' ? [card.instance.id] : []))))
  return picking.pickable.some((id) => !inHand.has(id))
}

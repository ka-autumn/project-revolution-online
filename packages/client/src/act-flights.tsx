import type { WireCardInstance } from '@revolution/engine'

import { BackCard, Card } from './duel-board.js'
import { dataAttributeNameOf } from './phone.js'
import type { ShownAct } from './phase-acts.js'
import { drawnCardView } from './view-model.js'
import type { BoardView, CardView } from './view-model.js'

/** 動かす要素の属性（`data-act`）。値は `ActPart`。 */
export const ACT_ATTRIBUTE = 'act'

/** 動かす要素の種類。どのカードかは含めない（#95）。 */
export type ActPart = '飛ぶカード' | '火花' | '数値' | '増減' | 'めくるカード' | '表' | '裏' | 'ダメージ' | 'ダメージなし' | '捨札へ' | '飛ぶ値' | 'BP0'

const part = (name: ActPart): Record<string, string> => ({ [dataAttributeNameOf(ACT_ATTRIBUTE)]: name })

/** 捨札へ動くカード。捨札に置いたカードと同じく、ダメージを持たない縦の向きで描く。横向きのカードは、動きながら縦に戻す（`act-motion.ts`）。 */
const fallingFlights = (falls: readonly { readonly card: WireCardInstance }[], view: BoardView) =>
  falls.map(({ card }, at) => (
    <div key={`fall:${at}`} class="draw-flights__card" {...part('捨札へ')}>
      <Card card={drawnCardView({ ...card, damage: 0, orientation: 'リリース', trackingId: undefined }, view.own.player)} decorative />
    </div>
  ))

/**
 * 場面の中の動き（スマッシュ・スマッシュ判定・バトル・効果の結果）で、盤面の上を動く要素の層。置く場所・大きさ・文字は、`act-motion.ts`
 * が時刻ごとに決定する。山札から手札へ動くカードの層（`DrawFlights`）と同じく、絵だけの飾りで、名前も識別子も持たない。
 *
 * 動きを減らす設定では、めくったカードだけを表示する。ほかは、枠の光と、数値・向きの切り替えで伝わる。
 */
export function ActFlights({ shown, view }: { readonly shown: ShownAct; readonly view: BoardView }) {
  const { key, act, reducedMotion } = shown
  const layer = (parts: preact.ComponentChildren) => (
    <div key={key} class={`draw-flights${act.kind === '結果の帯' ? ' draw-flights--効果' : ''}`} aria-hidden="true">
      {parts}
    </div>
  )

  switch (act.kind) {
    case 'スマッシュ': {
      if (reducedMotion) return null
      const unit = act.unit === undefined ? undefined : unitView(view, act.unit)
      return layer(
        <>
          {unit !== undefined && (
            <div key="unit" class="draw-flights__card draw-flights__card--ユニット" {...part('飛ぶカード')}>
              <Card card={unit} decorative />
            </div>
          )}
          {act.amount > 0 && (
            <>
              <div key="burst" class="burst" {...part('火花')} />
              <div key="tally" class="tally" {...part('数値')} />
              <div key="gain" class="gain" {...part('増減')} />
            </>
          )}
        </>,
      )
    }
    case 'めくる':
      return layer(
        <div class="draw-flights__card" {...part('めくるカード')}>
          <Card card={faceOf(act.card, view)} extraClasses={['card--めくった']} decorative />
        </div>,
      )
    case '裏返す':
      if (reducedMotion) return null
      return layer(
        <>
          <div key="front" class="draw-flights__card" {...part('表')}>
            <Card card={faceOf(act.card, view)} extraClasses={['card--めくった']} decorative />
          </div>
          <div key="back" class="draw-flights__card" {...part('裏')}>
            <BackCard />
          </div>
        </>,
      )
    case 'バトルダメージ':
      // 数字は、ダメージを受けたユニットの上に表示する。何番目の数字かは、`act.hits` の並びの順である。
      return layer(
        act.hits.map(({ amount }, at) => (
          <div key={`hit:${at}`} class="blow" {...part('ダメージ')}>
            {String(amount)}
          </div>
        )),
      )
    case 'バトルダメージなし':
      return layer(
        <div class="no-damage" {...part('ダメージなし')}>
          バトルダメージなし
        </div>,
      )
    case '捨札へ動く': {
      // BP が 0 になって倒れたユニットには、動く前に「BP 0」を表示する。動きを減らす設定でも表示する。
      const zeroed = (act.zeroed ?? []).map((card, at) => (
        <div key={`zero:${card}:${at}`} class="blow blow--BP0" {...part('BP0')}>
          BP 0
        </div>
      ))
      if (reducedMotion) return zeroed.length === 0 ? null : layer(zeroed)
      return layer([...zeroed, ...fallingFlights(act.falls, view)])
    }
    case '効果の帯':
      return null
    case '結果の帯': {
      const { result } = act
      switch (result.kind) {
        case 'ダメージ':
          // 数字は、ダメージを受けたユニットの上に表示する。何番目の数字かは、`result.hits` の並びの順である。
          return layer(
            result.hits.map(({ amount }, at) => (
              <div key={`hit:${at}`} class="blow" {...part('ダメージ')}>
                {String(amount)}
              </div>
            )),
          )
        case '数値':
          if (reducedMotion) return null
          return layer(
            result.changes.map((_, at) => (
              <>
                <div key={`tally:${at}`} class="tally tally--カード" {...part('数値')} />
                <div key={`gain:${at}`} class="gain" {...part('増減')} />
              </>
            )),
          )
        case 'プレイヤーへのダメージ':
          if (reducedMotion) return null
          return layer(
            <>
              <div key="shot" class="shot" {...part('飛ぶ値')}>
                {String(result.amount)}
              </div>
              <div key="burst" class="burst" {...part('火花')} />
              <div key="tally" class="tally" {...part('数値')} />
              <div key="gain" class="gain" {...part('増減')} />
            </>,
          )
        case '捨札へ':
          return reducedMotion ? null : layer(fallingFlights(result.falls, view))
        case '光る':
        case '帯だけ':
          return null
      }
    }
    case '判定の開始':
    case '判定の終了':
    case 'バトルの開始':
    case 'バトルのステップ':
    case 'バトルの終了':
    case '拡大をやめる':
    case '拡大に戻る':
      return null
  }
}

const faceOf = (card: WireCardInstance, view: BoardView): CardView => drawnCardView(card, view.own.player)

/**
 * 飛んでいるユニット。BP などは、スクエアにいる時と同じ値を表示する。追跡の識別子は外す。付けたままにすると、隠して
 * いるスクエアのカードと同じく、この要素も見えなくなる。
 */
function unitView(view: BoardView, { id }: WireCardInstance): CardView | undefined {
  const unit = view.squares
    .flat()
    .flatMap(({ cards }) => cards)
    .find((card) => card.kind === '表' && card.id === id)

  return unit === undefined ? undefined : { ...unit, trackingId: undefined, orientation: 'リリース' }
}

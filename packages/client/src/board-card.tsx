import type { MakerCatalog } from '@revolution/engine'
import { useRef } from 'preact/hooks'

import { FOCUS_KEY_ATTRIBUTE } from './board-keyboard.js'
import { hasPressable, isPickable } from './board-picking.js'
import type { BoardPicking } from './board-picking.js'
import { CardFace } from './card-face.js'
import type { FaceOptions } from './card-face.js'
import type { CardRotation } from './card-orientation.js'
import { dataAttributeNameOf } from './phone.js'
import { keyOfPosition, primaryColorOf } from './view-model.js'
import type { CardView } from './view-model.js'

/*
 * 対戦画面のカード 1 枚（枠と面、ADR-0027・ADR-0078）。盤面（`duel-board.tsx`）と、盤面の上に
 * 重ねる一覧（`duel-pickers.tsx`）の両方が使う。押せるかどうかのクラス・属性は、枠の要素に付ける。
 */

/** 押すと何かが起きる要素にする属性。指でも、Enter・Space でも押せる。 */
export function pressableAttributes(onPress: () => void) {
  return {
    role: 'button' as const,
    tabIndex: 0,
    onClick: () => onPress(),
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      onPress()
    },
  }
}

/** 一覧の行を見分ける値。表向きは識別子、裏向きは置き場所。Preact の `key` にする。 */
export function cardKeyOf(card: CardView): string {
  return card.kind === '表' ? card.id : keyOfPosition(card.at)
}

export interface BoardCardProps {
  readonly card: CardView
  readonly makerCatalog: MakerCatalog
  readonly picking?: BoardPicking | undefined
  readonly options?: FaceOptions | undefined
  /** 枠の要素の末尾に追加するクラス。 */
  readonly extraClasses?: readonly (string | false | undefined)[] | undefined
  /** 読み上げの名前。渡さなければ、盤面での名前にする。 */
  readonly label?: string | undefined
  /** 一覧で押せるカードにする（`pressableAttributes`）。 */
  readonly onPress?: (() => void) | undefined
  /** 返事を待っていて押せない。読み上げの名前から「（押せます）」を外す。 */
  readonly locked?: boolean | undefined
  /** 枠の要素に付けるカスタムプロパティ（手札の扇の傾きなど）。 */
  readonly style?: Readonly<Record<string, string>> | undefined
  /** 絵だけの飾りにする。識別子・読み上げの名前・フォーカスの止まる先を持たない（スマートフォンの帯の絵、引いて手札に着く前の
   * カード）。押せるカードにも使わない。 */
  readonly decorative?: boolean | undefined
  /** 向きが回っている途中なら、その回転（ADR-0080）。盤面のカードにだけ渡す。 */
  readonly rotation?: CardRotation | undefined
}

/** 読み上げの名前を、返事を待つ間のものにする。選びかけの「（選択中）」は残す。 */
export function labelWhileLocked(label: string | undefined, locked: boolean | undefined): string | undefined {
  return locked === true ? label?.replace('（押せます）', '') : label
}

const classesOf = (base: string, extra: BoardCardProps['extraClasses']): string =>
  [base, ...(extra ?? []).filter((each): each is string => typeof each === 'string')].join(' ')

/**
 * 回転の `animation` の遅れ（`animation-delay`）。回っていなければ `undefined`。
 *
 * 回る状態になった時に 1 度だけ決定する。描き直すたびに計算し直すと、動いている途中の `animation` の時刻が飛ぶ
 * （`duel-overlay.tsx` の `Banner` と同じ）。見出しと違い、カードの要素は回り始める前からあるので、要素を作成した
 * 時ではなく、別の回転になった時に決定し直す。
 */
function useRotationDelay(rotation: CardRotation | undefined): string | undefined {
  const decided = useRef<{ readonly startedAt: number; readonly delay: string } | undefined>(undefined)
  if (decided.current?.startedAt !== rotation?.startedAt) {
    decided.current = rotation === undefined ? undefined : { startedAt: rotation.startedAt, delay: `${-rotation.elapsed}ms` }
  }

  return decided.current?.delay
}

export function BoardCard(props: BoardCardProps) {
  const { card, makerCatalog, picking, options, label, onPress, locked, decorative } = props
  const rotationDelay = useRotationDelay(props.rotation)
  const extraClasses = [...(props.extraClasses ?? []), rotationDelay !== undefined && 'card--回転中']
  const style = rotationDelay === undefined ? props.style : { ...props.style, '--rotation-delay': rotationDelay }
  const pickable = isPickable(card, picking)
  const press = onPress === undefined ? undefined : pressableAttributes(onPress)
  const disabled = locked === true && press !== undefined ? 'true' : undefined

  if (card.kind === '裏') {
    // 裏向きのカードも候補になる（プランのコストのスマッシュ、#127）。識別子は届いていないので、
    // 押せるかどうかは置き場所で判定する。
    const onHidden = pickable ? picking?.onHidden : undefined
    const spoken = label ?? `裏向きのカード（${card.orientation}）${pickable ? '（押せます）' : ''}`
    const base = `card card--back card--${card.orientation}${pickable ? ' card--押せる' : ''}`

    return (
      <div
        class={classesOf(base, extraClasses)}
        style={style}
        {...(decorative === true ? { 'aria-hidden': 'true' as const } : { 'aria-label': labelWhileLocked(spoken, locked) })}
        // 押せる裏向きのカードは、キーボードでも押せる（ADR-0033）。
        {...(onHidden === undefined
          ? {}
          : {
              role: 'button' as const,
              tabIndex: 0,
              [dataAttributeNameOf(FOCUS_KEY_ATTRIBUTE)]: `h:${keyOfPosition(card.at)}`,
              onClick: () => onHidden(card.at),
            })}
        {...press}
        aria-disabled={disabled}
      >
        {/* 枠の key は置き場所なので、並びが詰まると、隣にあったカードがこの要素を使う。別の回転になったら面を
            作成し直し、前のカードの animation を残さない。 */}
        <CardFace key={props.rotation?.startedAt} card={card} makerCatalog={makerCatalog} />
      </div>
    )
  }

  // 継続効果でデータが変化していることは、文字（`BP1000→2000`）で分かる。色は添えるだけで、
  // それだけに頼らない（#91）。
  const modified = card.modified === undefined ? '' : ' card--変更あり'
  // 押せるかどうかも色だけで区別させない。押せるカードは読み上げの名前にもそう含める（#94）。
  const picked = picking?.picked === card.id || (picking?.chosen?.includes(card.id) ?? false)
  const state = `${pickable ? ' card--押せる' : ''}${pickable && picking?.usable !== undefined ? ' card--使える' : ''}${picked ? ' card--選択中' : ''}`
  const color = `card--色-${primaryColorOf(card.colors)}`
  const how = picked ? '（選択中）' : pickable ? '（押せます）' : hasPressable(picking) ? '（押せません）' : ''
  const spoken = label ?? `${card.controlledBy}の${card.name}${how}`
  const onClick = pickable && picking !== undefined ? () => picking.onCard(card.id) : undefined
  // 絵だけの飾りは、識別子・名前・止まる先を持たない。詳細の取得元にも、押す先にもならない。
  const decorativeAttributes =
    decorative === true ? { 'aria-hidden': 'true' as const } : { 'data-card-id': card.id, tabIndex: 0, 'aria-label': labelWhileLocked(spoken, locked) }

  return (
    <div
      class={classesOf(`card card--${card.orientation} card--${card.controlledBy}${modified}${state} ${color}`, extraClasses)}
      // 乗せた・フォーカスしたカードをカードの詳細に表示するための手がかり（`duel-screen.tsx` の `useCardDetail`）。
      // キーボードでも詳細を表示できるようにするため、止まる先にする。マウスを乗せるだけの実装にすると、操作できない人がいる。
      {...decorativeAttributes}
      style={style}
      onClick={onClick}
      {...press}
      aria-disabled={disabled}
    >
      <CardFace card={card} makerCatalog={makerCatalog} {...options} />
      {/* 色だけで区別させない。色を見分けられない人にも分かるように、文字でも表示する。面の外側に置くので、
          フリーズで面が寝ても札は寝ない（ADR-0027）。 */}
      <span class="card__whose">{card.controlledBy}</span>
    </div>
  )
}

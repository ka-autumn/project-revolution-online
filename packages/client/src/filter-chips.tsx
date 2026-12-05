import type { ComponentChild } from 'preact'

import { LEVEL_ICON_URL } from './card-face.js'
import type { DeckColor } from './deck-builder.js'
import { COLORLESS, toggled } from './pool-filter.js'

/*
 * 絞り込みの選択肢の部品（ADR-0028・ADR-0078）。デッキ構築の画面とダイアログは部品を直に並べる。
 */

/** 絞り込みの値 1 つ。選んでいるものは、色だけでなく太さでも分かる（`chip--選択中`、`aria-pressed` にも反映される）。 */
export function Chip({ pressed, onPress, all, description, children }: {
  readonly pressed: boolean
  readonly onPress: () => void
  /** 「すべて」の選択肢か。 */
  readonly all?: boolean
  /** アイコンだけの選択肢の、読み上げとカーソルを乗せた時の説明。 */
  readonly description?: string | undefined
  readonly children: ComponentChild
}) {
  return (
    <button
      class={`choice__button chip${pressed ? ' chip--選択中' : ''}${all === true ? ' chip--すべて' : ''}`}
      aria-pressed={pressed}
      {...(description === undefined ? {} : { 'aria-label': description, title: description })}
      onClick={onPress}
    >
      {children}
    </button>
  )
}

export interface ChipsProps<T> {
  readonly values: readonly T[]
  readonly chosen: readonly T[]
  readonly onChoose: (next: readonly T[]) => void
  /** 1 つの選択肢の中身（文字・アイコン）。 */
  readonly render: (value: T) => ComponentChild
  /** 渡せば、読み上げとカーソルを乗せた時の説明にそれを使う（アイコンだけの選択肢のため）。 */
  readonly ariaLabelOf?: ((value: T) => string) | undefined
}

/** 「すべて」＋選択肢の並び（ADR-0028）。「すべて」を押すと、その軸で絞らなくなる。 */
export function Chips<T>({ values, chosen, onChoose, render, ariaLabelOf }: ChipsProps<T>) {
  return (
    <div class="filter__chips">
      <Chip pressed={chosen.length === 0} all onPress={() => onChoose([])}>
        すべて
      </Chip>
      {values.map((value) => (
        <Chip
          key={String(value)}
          pressed={chosen.includes(value)}
          description={ariaLabelOf?.(value)}
          onPress={() => onChoose(toggled(chosen, value))}
        >
          {render(value)}
        </Chip>
      ))}
    </div>
  )
}

/** 折りたためない絞り込みの軸 1 つ（ADR-0028）。項目名と選択肢を同じ行に並べる。選べるものが無ければ表示しない。 */
export function FilterRow<T>({ label, render = (value: T) => String(value), ...chips }: { readonly label: string } & Omit<ChipsProps<T>, 'render'> & {
  readonly render?: ChipsProps<T>['render']
}) {
  if (chips.values.length === 0) return null

  return (
    <div class="filter__row">
      <span class="filter__label">{label}</span>
      <Chips {...chips} render={render} />
    </div>
  )
}

/**
 * 色の絞り込みの中身：色ごとのアイコン（レベルアイコンの形）＋色の名前（ADR-0028）。
 * 無色にはレベルアイコンが無いので、名前だけにする。
 */
export function ColorChipContent({ color }: { readonly color: DeckColor }) {
  if (color === COLORLESS) return <>{color}</>

  return (
    <>
      <img class="chip__color" src={LEVEL_ICON_URL[color]} alt="" />
      {color}
    </>
  )
}

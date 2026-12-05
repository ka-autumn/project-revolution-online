import { COLORS } from '@revolution/engine'

import { LEVEL_ICON_URL } from './card-face.js'
import type { AutoDeckLabel } from './deck-builder.js'

/*
 * デッキの中身から自動で付くラベルの部品（ADR-0028・ADR-0078）。デッキ構築では部品を直に並べ、ロビーは
 * `render.ts` の橋渡しを通して使う。
 */

/** ラベルの中身を表す絵文字（ADR-0028）。色の構成は色のアイコンで表すので、ここには多色だけを持つ。 */
const AUTO_LABEL_EMOJI: Readonly<Record<string, string>> = {
  アグロ: '⚡',
  ミッドレンジ: '⚖️',
  コントロール: '🛡️',
  多色: '🌈',
}

/**
 * ラベルの先頭に付けるもの（ADR-0028）。色の構成（「赤単」「赤黒」）は、その色のレベルアイコンを
 * 名前に現れる順に並べる。ほかは絵文字（`AUTO_LABEL_EMOJI`）。読み上げには含めない（名前で足りる）。
 */
export function LabelIcons({ label }: { readonly label: AutoDeckLabel }) {
  const emoji = AUTO_LABEL_EMOJI[label.label]
  if (emoji !== undefined) return <span class="tag__emoji">{emoji}</span>
  if (label.group !== '色の構成') return null

  return (
    <>
      {COLORS.filter((color) => label.label.includes(color))
        .sort((left, right) => label.label.indexOf(left) - label.label.indexOf(right))
        .map((color) => (
          <img key={color} class="tag__color" src={LEVEL_ICON_URL[color]} alt="" />
        ))}
    </>
  )
}

/** ラベル 1 つ（ADR-0028）。自動で付いたか選んだかは、画面に表示せず、読み上げにも含めない。 */
function LabelChip({ label }: { readonly label: AutoDeckLabel }) {
  return (
    <span class="tag" aria-label={`${label.group}：${label.label}`}>
      <LabelIcons label={label} />
      {label.label}
    </span>
  )
}

/** ラベルの並び。 */
export function LabelList({ labels, extraClass = '' }: { readonly labels: readonly AutoDeckLabel[]; readonly extraClass?: string }) {
  return (
    <div class={`taglist ${extraClass}`.trim()} aria-label="ラベル">
      {labels.map((label) => (
        <LabelChip key={`${label.group}:${label.label}`} label={label} />
      ))}
    </div>
  )
}

import type { Color, WireCardFace } from '@revolution/engine'

import { primaryColorOf } from './view-model.js'

/*
 * カードの面の外に添える文の部品（ADR-0027・ADR-0043・ADR-0078）。デッキ構築では部品を直に並べ、
 * 対戦画面は `card-detail.tsx` を通して使う。
 */

/** フレーバーの文。 */
export function Flavor({ flavor, colors, type }: { readonly flavor: string; readonly colors: readonly Color[]; readonly type: WireCardFace['type'] }) {
  return <p class={`card-art-caption card--色-${primaryColorOf(colors)}${type === 'ユニット' ? ' card-art-caption--unit' : ''}`}>{`【${flavor}】`}</p>
}

/**
 * 運用の注記の枠（ADR-0043）。見出しと、注記の行。印刷されたテキストではないので、面の外に、
 * 面とは違う色の枠で表示する。対戦画面とデッキを組む画面で同じ構造にする。
 */
export function OperationalNote({ lines }: { readonly lines: readonly string[] }) {
  return (
    <div class="detail__operational">
      <p class="detail__operational-title">注記</p>
      {lines.map((line) => (
        <p class="">{line}</p>
      ))}
    </div>
  )
}

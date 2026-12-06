import type { PlanKeyword } from '@revolution/engine'

import { renderDetachedElement } from './detached-render.js'
import { grantedKeywordText } from './view-model.js'
import type { GrantedAbilityView } from './view-model.js'

/**
 * 与えられたキーワード能力の表示（ADR-0073）。アイコンと、カードの詳細に追加する行を組み立てる。
 * 盤面の描画（`render.ts`）から切り出してあるのは、読み上げの文を、DOM を組み立てて確認するため。
 */

/** 太い十字（10 × 10 の中の、腕の太さ 2.8 の十字）。 */
const CROSS_PATH = 'M3.6 0.6h2.8v3h3v2.8h-3v3H3.6v-3h-3V3.6h3z'

/**
 * 太い十字の「＋」。与えられた能力の行頭に付ける。白い縁取りは、暗い地（黒いカードなど）でも読めるようにするためで、
 * CSS で付ける。
 */
function CrossMark() {
  return (
    <svg class="card__granted-mark" viewBox="-0.7 -0.7 11.4 11.4" aria-hidden="true">
      <path d={CROSS_PATH} />
    </svg>
  )
}

/**
 * キーワード能力のアイコン 1 つ。与えられた能力は、書かれたものと見分けるため、右下に「＋」の宝石を付ける
 * （スタイルは `style.css`）。読み上げでは「（与えられた能力）」を添える。
 */
function Keyword({ keyword, granted }: { readonly keyword: PlanKeyword; readonly granted: boolean }) {
  return (
    <span class={`keyword keyword--${keyword}${granted ? ' keyword--与えられた' : ''}`} role="img" aria-label={granted ? `${keyword}（与えられた能力）` : keyword}>
      <span class="">{keyword}</span>
    </span>
  )
}

/** キーワード能力のアイコンの並び。`granted` は、そのうち与えられたもの。持たなければ何も描かない。 */
export function Keywords({ keywords, granted = [], className }: {
  readonly keywords: readonly PlanKeyword[]
  readonly granted?: readonly PlanKeyword[] | undefined
  /** 追加するクラス（山札の下に大きく並べる時など）。 */
  readonly className?: string | undefined
}) {
  if (keywords.length === 0) return null

  return (
    <span class={className === undefined ? 'keywords' : `keywords ${className}`}>
      {keywords.map((keyword) => <Keyword keyword={keyword} granted={granted.includes(keyword)} />)}
    </span>
  )
}

/**
 * 与えられたキーワード能力の、カードの詳細に追加する行（1 つにつき 1 行）。行頭は「●」ではなく太い十字の「＋」で、
 * 書かれたテキストと見分ける。「与えられた能力」の注記は目には表示せず、読み上げにだけ伝える。
 */
export function GrantedParagraphs({ granted }: { readonly granted: readonly PlanKeyword[] }) {
  return (
    <>
      {granted.map((keyword) => (
        <p class="card__granted">
          <CrossMark />
          <span class="card__granted-reading">与えられた能力: </span>
          {grantedKeywordText(keyword)}
        </p>
      ))}
    </>
  )
}

/** `Keyword` の橋渡し（ADR-0078）。 */
export function keywordElement(keyword: PlanKeyword, granted = false): HTMLElement {
  return renderDetachedElement(<Keyword keyword={keyword} granted={granted} />)
}

/** `Keywords` の橋渡し。持たなければ `undefined`。 */
export function keywordsElement(keywords: readonly PlanKeyword[], granted: readonly PlanKeyword[] = []): HTMLElement | undefined {
  return keywords.length === 0 ? undefined : renderDetachedElement(<Keywords keywords={keywords} granted={granted} />)
}

/**
 * 継続効果が与えた誘発型能力の枠（ADR-0071）。面の外に、注記・誘発待ちの枠と同じ置き方で表示する。
 * 能力 1 つにつき 1 行で、行頭に太い十字の「＋」、続けて能力の文、末尾に期限を「（ターンの終わりまで）」の形で添える。
 * 常在型能力が与えた分は期限を持たないので、添えない。
 */
export function GrantedAbilitiesBox({ abilities }: { readonly abilities: readonly GrantedAbilityView[] }) {
  return (
    <div class="detail__granted">
      <p class="detail__granted-title">与えられた能力</p>
      {abilities.map((ability) => (
        <p>
          <CrossMark />
          {ability.until === undefined ? ability.text : `${ability.text}（${ability.until}）`}
        </p>
      ))}
    </div>
  )
}

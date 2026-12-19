import { useState } from 'preact/hooks'
import type { ShownBand, ShownCutIn, ShownHeading } from './animation-clock.js'
import { BAND_ATTRIBUTE } from './band-motion.js'
import { dataAttributeNameOf } from './phone.js'
import { ChoiceButton } from './choice-button.js'
import type { ResultView } from './view-model.js'

/*
 * 盤面の上に重ねる演出と決着の層の部品（#96・#104・ADR-0027・ADR-0078・ADR-0080）。
 */

/** 決着。画面全体を暗くし、光条を背負った大きな文字と帯で表示し、帯の下に敗北の条件を添える（ADR-0027・ADR-0082）。 */
function Result({ result }: { readonly result: ResultView }) {
  return (
    <div class={`result result--${result.kind}`}>
      <div class="result__ribbon">
        <div class="result__burst" aria-hidden="true" />
        <p class="result__label">{result.label}</p>
      </div>
      {result.reasons.length > 0 && (
        <ul class="result__reasons">
          {result.reasons.map((reason) => (
            <li class="result__reason">{reason}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** 見出しが滑り込む時間と、抜ける時間（`style.css` の `.transition-banner`）。 */
const BANNER_MOTION_MS = 300

/**
 * フェイズ・ターンの見出し 1 つ。出入りは CSS の `animation` で動かす（`style.css` の `.transition-banner`）。
 *
 * 遅れ（`animation-delay`）は、要素を作成した時に表示していた時間から 1 度だけ決定する。描き直すたびに
 * 計算し直すと、動いている途中の `animation` の時刻が飛ぶ。要素の作成が遅れた時（タブが裏に回って
 * いた）は、遅れを負にして、時計どおりの位置から動かす。後の見出しは、表示する前から見えない要素を置いて場所を
 * 空けておくので、遅れは正になる。
 */
function Banner({ heading }: { readonly heading: ShownHeading }) {
  const [delays] = useState(
    () => `${-heading.shownFor}ms, ${heading.lifetime - BANNER_MOTION_MS - heading.shownFor}ms`,
  )
  return (
    <p
      class={`transition-banner${heading.follows ? ' transition-banner--後' : ''}${heading.pending ? ' transition-banner--表示前' : ''}`}
      style={{ animationDelay: delays }}
    >
      {heading.text}
    </p>
  )
}

/**
 * 効果の帯・結果の帯 1 本（対戦画面の仕様書の「効果の帯と結果の帯」）。位置・濃さ・動きは、`band-motion.ts` が時刻ごとに
 * 設定する。塗るまでは見えない（`style.css` の `.effect-band`）。効果の帯には、誰の効果かを、色だけでなく札の文字でも
 * 表示する。
 */
function EffectBandLine({ shown }: { readonly shown: ShownBand }) {
  const { band } = shown
  return (
    <p class={`effect-band effect-band--${band.whose}${band.heading ? ' effect-band--見出し' : ''}`} {...{ [dataAttributeNameOf(BAND_ATTRIBUTE)]: shown.key }}>
      {band.heading && <span class="effect-band__whose">{band.whose}</span>}
      {band.text}
    </p>
  )
}

/**
 * 流れている演出を飛ばすボタン（CPU とのデュエルだけ。ADR-0083）。
 *
 * 演出の層の中には置かない。層は押せない作り（`pointer-events: none`）で、Tab でも止まらない。DOM では左の列の
 * 先頭に置いて Tab で止まるようにし、画面では盤面の右下に浮かべる（`style.css` の `.skip-animation`）。
 * 読み上げソフトの閲覧のモードでは、文字のキー（`S`）をソフトが先に取得するので、ボタンでも届くようにする。
 *
 * `keyHint` が真なら、キーの札（`S`）を添える。スマートフォンでは添えない（キーボードが無い）。
 */
export function SkipAnimationButton({ onSkip, keyHint }: { readonly onSkip: () => void; readonly keyHint: boolean }) {
  return (
    <button type="button" class="skip-animation" aria-keyshortcuts="S" onClick={onSkip}>
      演出を飛ばす ▸▸
      {keyHint && <kbd aria-hidden="true">S</kbd>}
    </button>
  )
}

/**
 * 演出を重ねる層（#96・#104）。
 *
 * 盤面の上に重ねるだけで、押せる場所は塞がない（`style.css` の `.overlay-layer` の
 * `pointer-events: none`）。何をいつまで表示するかはここでは決定しない。届いた盤面の並びと時計から、
 * `animation-clock.ts` の `animationAt` が計算する。層の要素は、描き直しをまたいで残る。見出しと
 * カットインは、場面ごとに別の `key` を持つので、無関係な描き直しで最初から表示し直されず、続く場面の
 * 同じ文の見出しは別の要素として滑り込む。
 *
 * `result` を渡すと、決着の帯も同じ層に重ねる。こちらは時計で消える演出とは別で、消えずに
 * 表示され続ける——決着した後は打てる手が無くなる（ADR-0010）ので、時間で消す理由が無い。
 *
 * `onLeave` を渡すと、決着の帯の下、画面の中央下部に「ロビーに戻る」を表示する（ADR-0027）。
 * 決着した後に押すのはこれだけなので、左の列の操作パネルではなく目に入る所に置く。層は
 * 押せないようにしているので、このボタンだけ押せるようにしてある（`style.css` の `.result__leave`）。
 */
export function DuelOverlay({ headings, cutIns, bands = [], result, onLeave }: {
  readonly headings: readonly ShownHeading[]
  readonly cutIns: readonly ShownCutIn[]
  readonly bands?: readonly ShownBand[] | undefined
  readonly result?: ResultView | undefined
  readonly onLeave?: (() => void) | undefined
}) {
  return (
    <div class={`overlay-layer${result === undefined ? '' : ` overlay-layer--結果-${result.kind}`}`}>
      {headings.map((heading) => (
        <Banner key={heading.key} heading={heading} />
      ))}
      {bands.map((shown) => (
        <EffectBandLine key={`band:${shown.key}`} shown={shown} />
      ))}
      {cutIns.map(({ key, view }) => (
        <div key={key} class={`cut-in cut-in--${view.whose}`}>
          {/* 誰の効果かを色だけで区別させない。文字でも表示する。 */}
          <span class="cut-in__whose">{view.whose}</span>
          <p class="cut-in__heading">{view.heading}</p>
          <div class="cut-in__lines">
            {view.lines.map((line) => (
              <p class="cut-in__line">{line}</p>
            ))}
          </div>
        </div>
      ))}
      {result !== undefined && <Result result={result} />}
      {result !== undefined && onLeave !== undefined && (
        <div class="result__leave">
          <ChoiceButton label="ロビーに戻る" primary onClick={onLeave} />
        </div>
      )}
    </div>
  )
}

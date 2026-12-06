import { ChoiceButton } from './choice-button.js'
import type { Overlay, ResultView } from './view-model.js'

/*
 * 盤面の上に重ねる演出と決着の層の部品（#96・#104・ADR-0027・ADR-0078）。
 */

/** 決着。画面全体を暗くし、光条を背負った大きな文字と帯で表示する（ADR-0027）。 */
function Result({ result }: { readonly result: ResultView }) {
  return (
    <div class={`result result--${result.kind}`}>
      <div class="result__burst" aria-hidden="true" />
      <div class="result__ribbon">
        <p class="result__label">{result.label}</p>
      </div>
    </div>
  )
}

/**
 * 演出を重ねる層（#96・#104）。
 *
 * 盤面の上に重ねるだけで、押せる場所は塞がない（`style.css` の `.overlay-layer` の
 * `pointer-events: none`）。いつ消すかはここでは決定しない。溜めない表示の管理は
 * `index.ts` のタイマーの仕事である——フェイズ・ターンの切り替わりも効果解決のカットインも、
 * 同じ待ち行列を通って表示される（`view-model.ts` の `Overlay`）。
 *
 * `result` を渡すと、決着の帯も同じ層に重ねる。こちらは溜めない演出とは別で、消えずに
 * 表示され続ける——決着した後は打てる手が無くなる（ADR-0010）ので、時間で消す理由が無い。
 *
 * `onLeave` を渡すと、決着の帯の下、画面の中央下部に「ロビーに戻る」を表示する（ADR-0027）。
 * 決着した後に押すのはこれだけなので、左の列の操作パネルではなく目に入る所に置く。層は
 * 押せないようにしているので、このボタンだけ押せるようにしてある（`style.css` の `.result__leave`）。
 */
export function DuelOverlay({ overlay, result, onLeave }: {
  readonly overlay: Overlay
  readonly result?: ResultView | undefined
  readonly onLeave?: (() => void) | undefined
}) {
  return (
    <div class={`overlay-layer${result === undefined ? '' : ` overlay-layer--結果-${result.kind}`}`}>
      {overlay.transitions.map((view) => (
        <p class="transition-banner">{view.heading}</p>
      ))}
      {overlay.cutIns.map((view) => (
        <div class={`cut-in cut-in--${view.whose}`}>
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

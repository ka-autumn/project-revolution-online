import { DUEL_FORMATS } from '@revolution/engine'
import type { DuelFormat, RestrictionChoice, WireRestrictionList } from '@revolution/engine'

import type { ChosenRules } from './render.js'

/*
 * 作成する部屋のルール・組むデッキのルールを選ぶ部品（ADR-0021・ADR-0078）。デッキ構築と共有のダイアログは部品を直に並べ、
 * ロビーは `render.ts` の橋渡しを通して使う。
 */

/** 禁止／制限リストを当てないことを指す `select` の値。リストの識別子とは重ならない——リストは番号で指す。 */
const UNRESTRICTED_VALUE = '制限なし'

/**
 * `option` に `value` の属性を付ける。JSX の `value` で渡すと、表示の文字と同じ値は属性として書き込まれない
 * （Preact は、要素がすでに同じ値を持つ時は何もしない）。
 */
export const valueAttribute = (value: string) => (node: HTMLOptionElement | null): void => node?.setAttribute('value', value)

export interface RulesPickerProps {
  readonly restrictions: readonly WireRestrictionList[]
  readonly chosen: ChosenRules
  readonly onFormat: (format: DuelFormat) => void
  readonly onRestriction: (restriction: RestrictionChoice) => void
  readonly caption?: string | undefined
  /** 作成し直す画面で、フォーカスを戻すための名前（`render.ts` の `KEEP_FOCUS`）の前半。 */
  readonly focusKey?: string | undefined
}

/**
 * 作成する部屋のルールを選ぶところ（ADR-0021）。選べるものは届いたものだけである。
 *
 * 形式が 1 つしか無くても表示する。どの形式で打つ部屋かは、部屋を作成する人にも分かっていなければならない。
 */
export function RulesPicker({ restrictions, chosen, onFormat, onRestriction, caption, focusKey }: RulesPickerProps) {
  return (
    <div class="lobby__rules">
      {caption !== undefined && <p class="lobby__rules-caption">{caption}</p>}
      <label class="lobby__rule">
        <span class="lobby__rule-label">形式</span>
        <select
          class="lobby__rule-select"
          {...(focusKey === undefined ? {} : { 'data-keep-focus': `${focusKey}-形式` })}
          onChange={(event) => {
            const format = DUEL_FORMATS.find((each) => each === event.currentTarget.value)
            if (format !== undefined) onFormat(format)
          }}
        >
          {/* 選ばれていなければ先頭が選ばれた状態になる。サーバも選ばれなかった形式を構築戦にする。 */}
          {DUEL_FORMATS.map((format) => (
            <option key={format} ref={valueAttribute(format)} selected={format === chosen.format}>
              {format}
            </option>
          ))}
        </select>
      </label>
      <label class="lobby__rule">
        <span class="lobby__rule-label">禁止／制限リスト</span>
        <select
          class="lobby__rule-select"
          {...(focusKey === undefined ? {} : { 'data-keep-focus': `${focusKey}-リスト` })}
          onChange={(event) => {
            const value = event.currentTarget.value
            if (value === UNRESTRICTED_VALUE) return onRestriction({ kind: '制限なし' })

            const list = restrictions[Number(value)]
            if (list !== undefined) onRestriction({ kind: '禁止／制限リスト', id: list.id })
          }}
        >
          {/*
            渡されたリストを先に、制限なしを後に並べる。 選ばれていなければ先頭が選ばれた状態になり、
            サーバも選ばれなかった部屋に渡された先頭のリストを当てる（リストが無ければ制限なし）ので、
            表示と当たるものがずれない。
          */}
          {restrictions.map((list, index) => (
            <option key={list.id} ref={valueAttribute(String(index))} selected={chosen.restriction?.kind === '禁止／制限リスト' && chosen.restriction.id === list.id}>
              {list.name}
            </option>
          ))}
          <option key={UNRESTRICTED_VALUE} ref={valueAttribute(UNRESTRICTED_VALUE)} selected={chosen.restriction?.kind === '制限なし'}>
            制限なし
          </option>
        </select>
      </label>
    </div>
  )
}

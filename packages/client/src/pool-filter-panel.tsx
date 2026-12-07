import type { MakerCatalog } from '@revolution/engine'

import { MoveIcon, Star } from './card-icons.js'
import { makerNameOf } from './card-metadata.js'
import type { DeckColor } from './deck-builder.js'
import type { DeckEditorHandlers, DeckEditorView } from './deck-editor.js'
import { Chips, ColorChipContent, FilterRow } from './filter-chips.js'
import { MOVE_SHAPES, emptyFilter, isFiltering, typeShownAs } from './pool-filter.js'
import type { NumberRange, PoolFilter, StarChoice } from './pool-filter.js'
import { useTextBinding } from './text-binding.js'

/*
 * デッキ構築の、プールを絞り込むところの部品（#193、ADR-0028・ADR-0078）。
 */

/**
 * 折りたためる絞り込みの軸 1 つ（ADR-0028）。閉じている間は、項目名の横に選んでいる値を
 * 「 | 」でつないで並べる（収まらなければ省略）。選べるものが無ければ表示しない。
 */
function Fold({ name, values, chosen, openFolds, onToggleFold, onChoose, shownAs = (value) => value, collapsedAs = shownAs }: {
  /** 項目名。開閉を覚える名前でもある。 */
  readonly name: string
  readonly values: readonly string[]
  readonly chosen: readonly string[]
  readonly openFolds: ReadonlySet<string>
  readonly onToggleFold: (key: string, open: boolean) => void
  readonly onChoose: (next: readonly string[]) => void
  readonly shownAs?: (value: string) => string
  readonly collapsedAs?: (value: string) => string
}) {
  if (values.length === 0) return null

  return (
    // 描き直しで `open` を入れたときにも `toggle` は発生する。反転させず、いまの開閉をそのまま渡す。
    <details class="fold" open={openFolds.has(name)} onToggle={(event) => onToggleFold(name, event.currentTarget.open)}>
      <summary>
        <span class="filter__label">{name}</span>
        <span class={`fold__picked${chosen.length === 0 ? ' fold__picked--すべて' : ''}`} title={chosen.join('・')}>
          {chosen.length === 0 ? 'すべて' : chosen.map(collapsedAs).join(' | ')}
        </span>
      </summary>
      <div class="fold__body">
        <Chips values={values} chosen={chosen} onChoose={onChoose} render={shownAs} />
      </div>
    </details>
  )
}

/** スターの絞り込みの中身。「なし」以外はアイコンだけで表示する（読み上げは `starChipAriaLabel`）。 */
function starChipContent(choice: StarChoice) {
  switch (choice) {
    case 'なし':
      return 'なし'
    case '★1':
      return <Star count={1} reverse={false} />
    case '★2':
      return <Star count={2} reverse={false} />
    case 'リバーススター':
      return <Star count={1} reverse />
  }
}

function starChipAriaLabel(choice: StarChoice): string {
  switch (choice) {
    case 'なし':
      return 'スターなし'
    case '★1':
      return 'スター 1'
    case '★2':
      return 'スター 2'
    case 'リバーススター':
      return 'リバーススター'
  }
}

/** 移動方向の絞り込みの中身：ムーブアイコンの形そのもの（ADR-0028）。読み上げは形の名前を渡す。 */
function moveShapeChipContent(label: string) {
  const shape = MOVE_SHAPES.find((each) => each.label === label)

  return <MoveIcon directions={shape?.directions ?? []} decorativeClass="chip__move" />
}

/** 数の範囲を打ち込むところ（ＢＰ・ＳＰ）。空にすると、その側は区切らない。 */
function RangeRow({ label, range, onRange }: { readonly label: string; readonly range: NumberRange; readonly onRange: (range: NumberRange) => void }) {
  const input = (side: 'min' | 'max') => (
    <input
      class="filter__number"
      type="number"
      min="0"
      step="500"
      placeholder={side === 'min' ? '下限' : '上限'}
      aria-label={`${label}の${side === 'min' ? '下限' : '上限'}`}
      value={range[side] === undefined ? '' : String(range[side])}
      onInput={(event) => {
        const text = event.currentTarget.value
        const value = text === '' ? undefined : Number(text)
        onRange({ ...range, [side]: value !== undefined && Number.isFinite(value) ? value : undefined })
      }}
    />
  )

  return (
    <div class="filter__row">
      <span class="filter__label">{label}</span>
      <div class="filter__range">
        {input('min')}
        <span class="">〜</span>
        {input('max')}
      </div>
    </div>
  )
}

/**
 * プールを絞り込むところ（#193、ADR-0028）。並びは ADR どおり：名前・テキスト → エキスパンション
 * → 色 → 種別 → レベル →（詳しく絞り込む）ＢＰ → ＳＰ → スター → 移動方向 → 発動条件
 * → キーワード能力 → ブロック → 作品名 → 属性。
 */
export function FilterPanel({ view, handlers, makerCatalog, expansionCodes }: {
  readonly view: DeckEditorView
  readonly handlers: DeckEditorHandlers
  readonly makerCatalog: MakerCatalog
  readonly expansionCodes: Readonly<Record<string, string>>
}) {
  const { filter, filterChoices: choices, openFolds } = view
  const change = (next: Partial<PoolFilter>): void => handlers.onFilter({ ...filter, ...next })
  const fold = { openFolds, onToggleFold: handlers.onToggleFold }
  // 変換している間は絞り込まない。確定してから絞り込む。
  const search = useTextBinding<HTMLInputElement>({ value: filter.text, onValue: (text) => change({ text }), holdWhileComposing: true })

  return (
    <section class="panel panel--filter">
      <div class="panel__head">
        <h2 class="panel__title">絞り込み</h2>
        {isFiltering(filter) && (
          <button class="choice__button button--small" onClick={() => handlers.onFilter(emptyFilter())}>
            すべて外す
          </button>
        )}
      </div>
      <div class="panel__body">
        <input
          type="search"
          placeholder="名前・テキストで探す"
          aria-label="名前・テキストで探す"
          ref={search.ref}
          onInput={search.onInput}
          onCompositionStart={search.onCompositionStart}
          onCompositionEnd={search.onCompositionEnd}
        />
        <Fold
          name="エキスパンション"
          values={choices.expansions}
          chosen={filter.expansions}
          {...fold}
          onChoose={(next) => change({ expansions: next })}
          collapsedAs={(value) => (Object.hasOwn(expansionCodes, value) ? expansionCodes[value]! : value)}
        />
        <FilterRow
          label="色"
          values={choices.colors}
          chosen={filter.colors}
          onChoose={(next) => change({ colors: next })}
          render={(color) => <ColorChipContent color={color as DeckColor} />}
        />
        <FilterRow
          label="種別"
          values={choices.types}
          chosen={filter.types}
          onChoose={(next) => change({ types: next })}
          render={typeShownAs}
          ariaLabelOf={(type) => type}
        />
        <FilterRow
          label="レベル"
          values={choices.levels}
          chosen={filter.levels}
          onChoose={(next) => change({ levels: next })}
          ariaLabelOf={(level) => `レベル${level}`}
        />
        <button class="choice__button button--small filter__more" aria-expanded={view.filterOpen} onClick={() => handlers.onFilterOpen(!view.filterOpen)}>
          {view.filterOpen ? '▴ 詳しい絞り込みを閉じる' : '▾ 詳しく絞り込む'}
        </button>
        {view.filterOpen && (
          <>
            <RangeRow label="ＢＰ" range={filter.bp} onRange={(bp) => change({ bp })} />
            <RangeRow label="ＳＰ" range={filter.sp} onRange={(sp) => change({ sp })} />
            <FilterRow
              label="スター"
              values={choices.stars}
              chosen={filter.stars}
              onChoose={(next) => change({ stars: next })}
              render={starChipContent}
              ariaLabelOf={starChipAriaLabel}
            />
            <FilterRow
              label="移動方向"
              values={choices.moveIcons}
              chosen={filter.moveIcons}
              onChoose={(next) => change({ moveIcons: next })}
              render={moveShapeChipContent}
              ariaLabelOf={(label) => `移動方向：${label}`}
            />
            <FilterRow label="発動条件" values={choices.triggerConditions} chosen={filter.triggerConditions} onChoose={(next) => change({ triggerConditions: next })} />
            <Fold name="キーワード能力" values={choices.keywords} chosen={filter.keywords} {...fold} onChoose={(next) => change({ keywords: next })} />
            <Fold
              name="ブロック"
              values={choices.blocks}
              chosen={filter.blocks}
              {...fold}
              onChoose={(next) => change({ blocks: next })}
              shownAs={(symbol) => makerNameOf(symbol, makerCatalog)}
            />
            <Fold name="作品名" values={choices.works} chosen={filter.works} {...fold} onChoose={(next) => change({ works: next })} />
            <Fold name="属性" values={choices.attributes} chosen={filter.attributes} {...fold} onChoose={(next) => change({ attributes: next })} />
          </>
        )}
      </div>
    </section>
  )
}

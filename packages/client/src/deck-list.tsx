import type { DeckId, MakerCatalog } from '@revolution/engine'

import { LEVEL_ICON_URL, PoolCard } from './card-face.js'
import { PhoneToggle } from './deck-editor.js'
import type { AutoDeckLabel, DeckColor, OwnedDeckRow, PresetRow } from './deck-builder.js'
import { LabelIcons, LabelList } from './deck-labels.js'
import { ColorChipContent, FilterRow } from './filter-chips.js'
import type { PhoneControl } from './phone.js'
import { COLORLESS } from './pool-filter.js'

/*
 * どのデッキを組むかを選ぶところの部品（#193、ADR-0028・ADR-0034・ADR-0078）。表示する値は `deck-builder.ts` が
 * すでに組み立てていて、ここは部品を並べるだけである。
 *
 * 一覧の行は、デッキの識別子を Preact の `key` にする。絞り込みを変更しても、残る行の要素は同じままである。
 */

/** デッキを選ぶところで押せるもの（#193、ADR-0028）。 */
export interface DeckListHandlers {
  readonly onOpen: (deck: DeckId) => void
  readonly onNew: () => void
  /** 既製デッキをコピーして、そのまま組み始める（ADR-0022）。 */
  readonly onCopy: (preset: DeckId) => void
  /** 自分のデッキを、新しいデッキとして保存し直す（ADR-0028）。 */
  readonly onDuplicate: (deck: DeckId) => void
  /** 共有する下書きを開く（ADR-0022・ADR-0028）。 */
  readonly onShare: (deck: DeckId) => void
  /** 自分のデッキを消す。最後の 1 つは消せないが、断るのはサーバである。 */
  readonly onDelete: (deck: DeckId, name: string) => void
  readonly onClose: () => void
  /** 自分が出した共有を並べるところを開く（ADR-0022）。 */
  readonly onMyShares: () => void
  /** 「一覧に載せる」共有があるレシピの一覧を開く（ADR-0022）。 */
  readonly onRecipeList: () => void
  readonly onSearch: (search: string) => void
  readonly onColorFilter: (colors: readonly string[]) => void
  readonly onLabelFilter: (labels: readonly string[]) => void
}

/** デッキ一覧に表示するもの（#193、ADR-0028）。探した後の絞り込み結果と、選べるものの両方を持つ。 */
export interface DeckListView {
  /** 探した後のデッキ。並べるのはこれだけ。 */
  readonly decks: readonly OwnedDeckRow[]
  /** 探す前のデッキの数。「何件のうち何件」を表示する。 */
  readonly total: number
  /** 「入っている色」で選べるもの。実際にどれかのデッキが持つ色だけ。 */
  readonly allColors: readonly string[]
  /** 「ラベル」で選べるもの。実際にどれかのデッキに付いているラベルだけ。 */
  readonly allLabels: readonly AutoDeckLabel[]
  readonly search: string
  readonly colorFilter: readonly string[]
  readonly labelFilter: readonly string[]
  readonly presets: readonly PresetRow[]
  /** コピー・複製・削除の返事を待っているか。重ねて押させない——2 度押すとデッキが 2 つできる。 */
  readonly waiting: boolean
  readonly refusal: string | undefined
  /** スマートフォンの並べ方の状態と窓口（ADR-0034）。PC の幅では `undefined`。 */
  readonly phone: PhoneControl | undefined
}

export interface DeckListProps {
  readonly view: DeckListView
  readonly handlers: DeckListHandlers
  readonly makerCatalog: MakerCatalog
}

/** デッキ一覧の上の帯（ADR-0028）。 */
function ListTopbar({ handlers }: { readonly handlers: DeckListHandlers }) {
  return (
    <header class="panel topbar">
      <button class="choice__button" onClick={handlers.onClose}>
        ← ロビーに戻る
      </button>
      <h1 class="topbar__title">デッキ一覧</h1>
      <span class="topbar__sub">自分のデッキを組む・共有する</span>
      <span class="topbar__spacer" />
      <button class="choice__button" onClick={handlers.onMyShares}>
        自分の共有
      </button>
      <button class="choice__button" onClick={handlers.onRecipeList}>
        共有されたレシピ
      </button>
      <button class="choice__button button--primary" onClick={handlers.onNew}>
        ＋ 新しく作る
      </button>
    </header>
  )
}

/** デッキを探すところ（ADR-0028）。名前・入っている色・自動のラベルで絞り込む。 */
function DeckSearchPanel({ view, handlers }: Pick<DeckListProps, 'view' | 'handlers'>) {
  const labelOf = (value: string): AutoDeckLabel | undefined => view.allLabels.find((label) => label.label === value)

  return (
    <section class="panel">
      <div class="panel__head">
        <h2 class="panel__title">デッキを探す</h2>
      </div>
      <div class="panel__body">
        <input
          type="search"
          placeholder="デッキの名前で探す"
          aria-label="デッキの名前で探す"
          value={view.search}
          onInput={(event) => {
            if (!(event instanceof InputEvent && event.isComposing)) handlers.onSearch(event.currentTarget.value)
          }}
          onCompositionEnd={(event) => handlers.onSearch(event.currentTarget.value)}
        />
        <FilterRow<string>
          label="入っている色"
          values={view.allColors}
          chosen={view.colorFilter}
          onChoose={handlers.onColorFilter}
          render={(color) => <ColorChipContent color={color as DeckColor} />}
        />
        <FilterRow<string>
          label="ラベル"
          values={view.allLabels.map((label) => label.label)}
          chosen={view.labelFilter}
          onChoose={handlers.onLabelFilter}
          render={(value) => {
            const label = labelOf(value)
            return label === undefined ? (
              value
            ) : (
              <>
                <LabelIcons label={label} />
                {value}
              </>
            )
          }}
          ariaLabelOf={(value) => {
            const label = labelOf(value)
            return label === undefined ? value : `${label.group}：${label.label}`
          }}
        />
      </div>
    </section>
  )
}

/** 裏面。表紙のカードが決まらない時に表示する。 */
function BackCard() {
  return (
    <div class="card card--back">
      <div class="card__face" />
    </div>
  )
}

/**
 * 既製デッキからコピーして作るところ（ADR-0022）。自分のデッキと同じく、表紙のカードを小さく添える
 * （ADR-0028）。表紙のカードが決まらないデッキはカードの裏面を表示する。読み上げにはデッキの名前があるので、隠す。
 */
function PresetsPanel({ view, handlers, makerCatalog }: DeckListProps) {
  return (
    <section class="panel">
      <div class="panel__head">
        <h2 class="panel__title">既製デッキからコピーして作る</h2>
      </div>
      <div class="presets">
        {view.presets.map((preset) => (
          <div key={preset.id} class="preset">
            <span class="preset__art" aria-hidden="true">
              {preset.cover !== undefined ? <PoolCard face={preset.cover} makerCatalog={makerCatalog} /> : <BackCard />}
            </span>
            <span class="preset__name">{preset.name}</span>
            <button class="choice__button button--small" disabled={view.waiting} onClick={() => handlers.onCopy(preset.id)}>
              コピーして組む
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}

/** 自分のデッキ 1 つのカード（ADR-0028）。 */
function DeckCard({ row, waiting, handlers, makerCatalog }: {
  readonly row: OwnedDeckRow
  readonly waiting: boolean
  readonly handlers: DeckListHandlers
  readonly makerCatalog: MakerCatalog
}) {
  // 複製できない理由。押せないボタンだけを表示すると、何が悪いのか分からない。
  const noteId = row.hasUnusable ? `deckcard-note-${row.id}` : undefined
  const remove = `「${row.name}」を削除する`

  return (
    <article class="deckcard">
      <div class="deckcard__face">{row.cover !== undefined && <PoolCard face={row.cover} makerCatalog={makerCatalog} />}</div>
      <div class="deckcard__main">
        <div class="deckcard__head">
          <h3 class="deckcard__name">{row.name}</h3>
        </div>
        <p class="deckcard__desc">{row.description === '' ? '（解説はありません）' : row.description}</p>
        <span class="deckcard__count">
          {String(row.count)}
          <small class=""> 枚</small>
        </span>
        <div class="colors" aria-label="色ごとの枚数">
          {row.colorCounts.map(({ color, count }) => (
            <span key={color} class="">
              {/* 無色にはレベルアイコンが無いので、名前で表示する。 */}
              {color === COLORLESS ? (
                `${color} ${count}`
              ) : (
                <>
                  <img src={LEVEL_ICON_URL[color]} alt={color} />
                  {String(count)}
                </>
              )}
            </span>
          ))}
        </div>
        <LabelList labels={row.labels} />
      </div>
      <div class="deckcard__actions">
        <button class="choice__button" onClick={() => handlers.onOpen(row.id)}>
          ✏️ 編集
        </button>
        <button
          class="choice__button"
          disabled={waiting || row.hasUnusable}
          aria-describedby={noteId}
          onClick={() => handlers.onDuplicate(row.id)}
        >
          ⧉ 複製
        </button>
        <button class="choice__button" onClick={() => handlers.onShare(row.id)}>
          🔗 共有
        </button>
        <button
          class="choice__button icon-button"
          aria-label={remove}
          title={remove}
          disabled={waiting}
          onClick={() => handlers.onDelete(row.id, row.name)}
        >
          🗑️
        </button>
      </div>
      {row.hasUnusable && (
        <p class="deckcard__note" id={noteId}>
          使えなくなったカードが入っているので複製できません。編集で抜いてください
        </p>
      )}
    </article>
  )
}

/**
 * どのデッキを組むかを選ぶところ（#193、ADR-0028）。上に帯、下に 2 列
 * （探す・既製デッキ／自分のデッキ）を並べる。
 */
export function DeckList({ view, handlers, makerCatalog }: DeckListProps) {
  const phone = view.phone
  const filtering = view.search !== '' || view.colorFilter.length > 0 || view.labelFilter.length > 0
  const presets = view.presets.length > 0 && <PresetsPanel view={view} handlers={handlers} makerCatalog={makerCatalog} />

  return (
    <div class="deckbuild deckbuild--list">
      <ListTopbar handlers={handlers} />
      <div class="columns">
        <div class="column column--left">
          {/* スマートフォンでは、絞り込みを畳んでおき、押すと開く。絞り込み中なら、畳んでいても分かるようにする（ADR-0034）。 */}
          {phone !== undefined && (
            <PhoneToggle
              label={filtering ? '絞り込み（絞り込み中）' : '絞り込み'}
              open={phone.state.listFilter}
              className="phone-filter-toggle"
              onPress={() => phone.send({ kind: '一覧の絞り込みを開閉' })}
            />
          )}
          {(phone === undefined || phone.state.listFilter) && <DeckSearchPanel view={view} handlers={handlers} />}
          {/*
            既製デッキの欄は、PC では左の列の下。スマートフォンでは自分のデッキの下に置く。見た目の順と Tab・読み上げの順を
            一致させるため、CSS の `order` ではなく DOM の順で並べる。
          */}
          {phone === undefined && presets}
        </div>
        <div class="column column--center">
          <section class="panel">
            <div class="panel__head">
              <h2 class="panel__title">自分のデッキ</h2>
              <span class="panel__aside">
                <strong class="">{String(view.decks.length)}</strong>
                {` / ${view.total} 件`}
              </span>
            </div>
            <div class="decklist">
              <div class="decklist__grid">
                {view.decks.map((deck) => (
                  <DeckCard key={deck.id} row={deck} waiting={view.waiting} handlers={handlers} makerCatalog={makerCatalog} />
                ))}
              </div>
              {view.decks.length === 0 && <p class="pool__none">条件に合うデッキがありません</p>}
            </div>
          </section>
        </div>
        {phone !== undefined && presets}
      </div>
      {view.refusal !== undefined && <p class="refusal">行えませんでした: {view.refusal}</p>}
    </div>
  )
}

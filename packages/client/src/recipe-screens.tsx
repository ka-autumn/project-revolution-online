import type { RecipeKey, RecipeListOrder, ShareId, ShareKey, ShareVisibility } from '@revolution/engine'

import { useLayoutEffect, useRef } from 'preact/hooks'

import { Chip } from './filter-chips.js'
import type { MyShareRow, RecipeCardRow, RecipeSummaryRow, ShareRow } from './recipe.js'
import { valueAttribute } from './rules-picker.js'

/*
 * 自分の共有・レシピの一覧・レシピの画面の部品（ADR-0022・ADR-0078）。表示する値は `recipe.ts` がすでに
 * 組み立てていて、ここは部品を並べるだけである。
 */

/** 公開の段階（ADR-0022）。選べる順に並べる。 */
export const SHARE_VISIBILITIES: readonly ShareVisibility[] = ['リンクを知っている人だけ', '一覧に載せる']

/** 自分の共有を並べるところで押せるもの（ADR-0022）。 */
export interface MyShareHandlers {
  readonly onVisibility: (share: ShareId, visibility: ShareVisibility) => void
  readonly onRevoke: (share: ShareId, name: string) => void
  readonly onCopyLink: (link: string) => void
  readonly onClose: () => void
}

/** レシピの一覧で押せるもの（ADR-0022）。 */
export interface RecipeListHandlers {
  readonly onOrder: (order: RecipeListOrder) => void
  readonly onOpen: (key: RecipeKey) => void
  readonly onClose: () => void
}

/** レシピの画面で押せるもの（ADR-0022）。 */
export interface RecipeViewHandlers {
  readonly onCopy: (share: ShareId) => void
  readonly onClose: () => void
}

/** 見出しと、デッキの一覧に戻るボタン。 */
function ScreenHead({ title, onClose }: { readonly title: string; readonly onClose: () => void }) {
  return (
    <div class="decks__head">
      <h2 class="decks__title">{title}</h2>
      <button class="choice__button" onClick={onClose}>
        デッキの一覧に戻る
      </button>
    </div>
  )
}

/** 自分の共有 1 つの、公開の段階を選ぶところ（ADR-0022）。 */
function VisibilitySelect({ row, refusalCount, onVisibility }: {
  readonly row: MyShareRow
  readonly refusalCount: number
  readonly onVisibility: MyShareHandlers['onVisibility']
}) {
  const select = useRef<HTMLSelectElement>(null)
  // 選んだ値は、サーバの返事が届くまで DOM に残す。描き直しのたびに値を入れ直すと、返事の前の描き直しで
  // 元の値に戻るので、`select` の `value` ではなく、`option` の `selected` で渡す。断られた時は共有が
  // 届き直さず、`selected` も変化しないので、断られた回数が変化した時だけサーバの値を入れ直す。
  useLayoutEffect(() => {
    select.current!.value = row.visibility
  }, [refusalCount])

  return (
    <select
      ref={select}
      class="share__visibility-select"
      aria-label={`「${row.name}」の公開の段階`}
      onChange={(event) => {
        const chosen = SHARE_VISIBILITIES.find((each) => each === event.currentTarget.value)
        if (chosen !== undefined) onVisibility(row.id, chosen)
      }}
    >
      {SHARE_VISIBILITIES.map((option) => (
        <option key={option} ref={valueAttribute(option)} selected={option === row.visibility}>
          {option}
        </option>
      ))}
    </select>
  )
}

export interface MyShareListProps {
  readonly rows: readonly MyShareRow[]
  /** 断られた回数（`Builder.refusalCount`）。 */
  readonly refusalCount: number
  readonly linkOf: (key: ShareKey) => string
  readonly handlers: MyShareHandlers
}

/**
 * 自分が出した共有を並べ、公開の段階を変更したり取り消したりするところ（ADR-0022）。
 *
 * 取り消したものも並べる——取り消した本人には、取り消したことが表示されたままでよい
 * （`Session.myShares`）。
 */
export function MyShareList({ rows, refusalCount, linkOf, handlers }: MyShareListProps) {
  return (
    <section class="decks">
      <ScreenHead title="自分の共有" onClose={handlers.onClose} />
      {rows.length === 0 && <p class="decks__none">まだ何も共有していません</p>}
      <div class="decks__list">
        {rows.map((row) => (
          <div key={row.id} class="decks__row share__row">
            <span class="decks__name">{row.name}</span>
            {row.revoked ? (
              <span class="share__revoked">取り消し済み</span>
            ) : (
              <>
                <button class="choice__button" onClick={() => handlers.onCopyLink(linkOf(row.key))}>
                  リンクをコピーする
                </button>
                <VisibilitySelect row={row} refusalCount={refusalCount} onVisibility={handlers.onVisibility} />
                <button class="choice__button" onClick={() => handlers.onRevoke(row.id, row.name)}>
                  取り消す
                </button>
              </>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}

export interface RecipeListProps {
  readonly rows: readonly RecipeSummaryRow[]
  readonly order: RecipeListOrder
  readonly handlers: RecipeListHandlers
}

/**
 * 「一覧に載せる」共有があるレシピの一覧（ADR-0022）。
 *
 * 絞り込みは実装しない（範囲外、ADR-0022）。並べ方だけ、新着順とコピー数順を切り替えられる。
 */
export function RecipeList({ rows, order, handlers }: RecipeListProps) {
  const orders: readonly RecipeListOrder[] = ['新着', 'コピー数']

  return (
    <section class="decks">
      <ScreenHead title="共有されたレシピ" onClose={handlers.onClose} />
      <div class="share__order">
        {orders.map((option) => (
          <Chip key={option} pressed={option === order} onPress={() => handlers.onOrder(option)}>
            {option}
          </Chip>
        ))}
      </div>
      {rows.length === 0 && <p class="decks__none">まだ一覧に載っているレシピがありません</p>}
      <div class="decks__list">
        {rows.map((row) => (
          <div key={row.key} class="decks__row">
            <span class="decks__name">{row.name}</span>
            {row.description !== '' && <span class="share__description-preview">{row.description}</span>}
            <span class="share__copies">{`コピー ${row.copies} 回`}</span>
            <button class="choice__button" onClick={() => handlers.onOpen(row.key)}>
              見る
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}

export interface RecipeScreenProps {
  readonly cards: readonly RecipeCardRow[]
  readonly shares: readonly ShareRow[]
  readonly copying: boolean
  readonly handlers: RecipeViewHandlers
}

/**
 * `/recipe/<鍵>` の画面（ADR-0022）。開けるのはログインしている人だけ——ここに渡す `cards` は
 * カードプールを参照した後の形式で、それが届くのは席に着ける人だけである。
 *
 * 共有を全部並べる。同じ中身に複数の人の読みが並びうる。共有ごとにコピーできる。
 */
export function RecipeScreen({ cards, shares, copying, handlers }: RecipeScreenProps) {
  return (
    <section class="decks">
      <ScreenHead title="レシピ" onClose={handlers.onClose} />
      <div class="decks__list">
        {/* レシピは作成した後に変化せず、絞り込みも並び替えも無いので、行は並びの位置で見分ける。 */}
        {cards.map((row, index) => (
          <div key={index} class="decks__row">
            <span class="decks__name">{row.name}</span>
            <span class="decks__count">{`${row.count} 枚`}</span>
          </div>
        ))}
      </div>
      <h2 class="decks__title">共有</h2>
      <div class="decks__list">
        {shares.map((share) => (
          <div key={share.id} class="decks__row">
            <span class="decks__name">{`${share.name}（${share.sharer}）`}</span>
            {share.description !== '' && <span class="share__description-preview">{share.description}</span>}
            {/* 書き込むだけで取得する経路が無かったので、確認した形式とリストを添える（ADR-0022）。 */}
            <span class="share__rules">{share.rulesLabel}</span>
            <button class="choice__button" disabled={copying} onClick={() => handlers.onCopy(share.id)}>
              コピーして自分のデッキにする
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}

/** 画面の中身を表示できない間の 1 行（読み込み中・開けない）と、必要なら戻るボタン。 */
export function RecipeNotice({ message, leave }: {
  readonly message: string
  readonly leave?: { readonly label: string; readonly onLeave: () => void }
}) {
  return (
    <>
      <p class="status">{message}</p>
      {leave !== undefined && (
        <div class="leave">
          <button class="choice__button" onClick={leave.onLeave}>
            {leave.label}
          </button>
        </div>
      )}
    </>
  )
}

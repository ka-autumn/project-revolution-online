import type { MakerCatalog } from '@revolution/engine'
import { useLayoutEffect, useRef } from 'preact/hooks'

import { LevelBadge, PoolCard } from './card-face.js'
import { Star } from './card-icons.js'
import type { PoolRow, PoolView } from './deck-builder.js'
import type { DeckEditorHandlers, DeckEditorView } from './deck-editor.js'
import { dataAttributeNameOf, PHONE_OPENER } from './phone.js'
import type { PhoneControl } from './phone.js'
import { primaryColorOf } from './view-model.js'

/*
 * デッキ構築のカードの一覧と、1 行表示の部品（ADR-0028・ADR-0078）。1 行表示はデッキの中身でも使う。
 */

type CardPlace = 'プール' | 'デッキ'

/** シートを閉じたときフォーカスを戻す先の属性（`data-phone-opener`）。同じカードがプールとデッキの両方に並ぶので、置き場所も入れる。 */
const cardOpener = (place: CardPlace, key: string): string => `カード-${place}-${key}`

/**
 * カードを 1 回押したときの動き。PC は詳細に表示したままにする（ADR-0028）。スマートフォンはマウスを乗せられないので、
 * 詳細を下からのシートで開く（ADR-0034）。
 */
function tapCard(key: string, place: CardPlace, handlers: DeckEditorHandlers, phone: PhoneControl | undefined): void {
  if (phone === undefined) {
    handlers.onPin(key)
    return
  }

  phone.send({ kind: 'カードのシートを開く', card: key, opener: cardOpener(place, key) })
}

/**
 * 押すとカードの詳細を表示するものの属性。スマートフォンでは、表示したままにするのではなく詳細のシートを開く。
 * 開いたままの状態を持たないので `aria-pressed` は付けない。
 */
const detailOpenerOf = (place: CardPlace, key: string, pinned: boolean, phone: PhoneControl | undefined) =>
  phone === undefined ? { 'aria-pressed': pinned } : { 'aria-haspopup': 'dialog' as const, [dataAttributeNameOf(PHONE_OPENER)]: cardOpener(place, key) }

/** カーソルを合わせた・フォーカスしたカードを知らせる。2 つ目はその要素。 */
export type OnPreview = (key: string, source: Element) => void

/** 1 種分の、増やす・減らすボタン。 */
function Counter({ rowKey, name, count, handlers }: { readonly rowKey: string; readonly name: string; readonly count: number; readonly handlers: DeckEditorHandlers }) {
  return (
    // 役割の無い span の aria-label は読まれないことが多いので、枚数は組（group）の名前で伝える。
    <div class="counter" role="group" aria-label={`「${name}」 デッキに ${count} 枚`}>
      <button class="choice__button" aria-label={`「${name}」を 1 枚抜く`} disabled={count === 0} onClick={() => handlers.onRemove(rowKey)}>
        −
      </button>
      <span class={`counter__count${count > 0 ? ' counter__count--入っている' : ''}`} aria-hidden="true">{`×${count}`}</span>
      <button class="choice__button" aria-label={`「${name}」を 1 枚入れる`} onClick={() => handlers.onAdd(rowKey)}>
        ＋
      </button>
    </div>
  )
}

interface CardEntryProps {
  readonly row: PoolRow
  readonly pinned: boolean
  readonly handlers: DeckEditorHandlers
  readonly onPreview: OnPreview
  readonly phone: PhoneControl | undefined
}

/** カード表示（面を並べる）の 1 枚。 */
function PoolCardItem({ row, pinned, handlers, onPreview, phone, makerCatalog }: CardEntryProps & { readonly makerCatalog: MakerCatalog }) {
  const tap = (): void => tapCard(row.key, 'プール', handlers, phone)
  // カーソルとフォーカスが残っているかは、＋・− も含むこの枠で判定する。面で判定すると、＋・− を押した描き直しで
  // 詳細の仮の表示が消える。
  const item = useRef<HTMLDivElement>(null)
  const preview = (): void => onPreview(row.key, item.current!)

  return (
    <div ref={item} class={`pool__item${row.count > 0 ? ' pool__item--入っている' : ''}`} onMouseEnter={preview}>
      <PoolCard
        face={row.face}
        pinned={pinned}
        makerCatalog={makerCatalog}
        // 面は div の組み合わせなので button には入れられない。押せることは role で伝え、キー操作も受ける。
        frame={{
          tabIndex: 0,
          role: 'button',
          ...detailOpenerOf('プール', row.key, pinned, phone),
          'aria-label': `${row.face.name}（押すと${phone === undefined ? '詳細に出したままにする' : '詳細を開く'}）`,
          onFocus: preview,
          onClick: tap,
          onKeyDown: (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            event.preventDefault()
            tap()
          },
        }}
      />
      <Counter rowKey={row.key} name={row.face.name} count={row.count} handlers={handlers} />
    </div>
  )
}

/**
 * 1 行表示の 1 種（ADR-0028）。プールでもデッキでも使う。
 *
 * ＢＰ／ＳＰはプールの行（`withStats`）にだけ表示する。デッキの行はレベル・種別・スター・名前・
 * 枚数だけにする（パートナーの ♥ は #228 が済んでから）。
 */
export function CardRow({ row, pinned, handlers, onPreview, phone, withStats }: CardEntryProps & { readonly withStats: boolean }) {
  const face = row.face
  const place: CardPlace = withStats ? 'プール' : 'デッキ'
  // カーソルとフォーカスが残っているかは行で判定する（カード表示の枠と同じ）。
  const line = useRef<HTMLDivElement>(null)
  const preview = (): void => onPreview(row.key, line.current!)

  return (
    <div ref={line} class={`cardrow card--色-${primaryColorOf(face.colors)}${pinned ? ' cardrow--詳細中' : ''}`} onMouseEnter={preview}>
      <LevelBadge colors={face.colors} level={face.level} spoken />
      <span class="card__kind">{face.type}</span>
      <Star count={face.stars} reverse={false} />
      <Star count={face.reverseStars} reverse />
      <button
        type="button"
        class="cardrow__name"
        {...detailOpenerOf(place, row.key, pinned, phone)}
        onClick={() => tapCard(row.key, place, handlers, phone)}
        onFocus={preview}
      >
        {face.name}
      </button>
      {/* 属性は表示しない（狭い幅でも収まるように、ADR-0028）。ＢＰ・ＳＰはユニットだけ持つ。 */}
      {withStats && <span class="cardrow__meta">{face.type === 'ユニット' ? `BP ${face.bp} ／ SP ${face.sp}` : ''}</span>}
      <Counter rowKey={row.key} name={face.name} count={row.count} handlers={handlers} />
    </div>
  )
}

/**
 * 使えないカード（プールに無いカード）の 1 行。
 *
 * 名前が分からないので、読み上げでは並び順（`ordinal`、使えないカードの中で 1 から順に番号を付ける）と枚数で
 * どの行の「抜く」かを区別する。識別子は意味の無い文字列なので、読み上げに含めない（ADR-0021）。
 */
export function UnusableCardRow({ rowKey, count, ordinal, handlers }: {
  readonly rowKey: string
  readonly count: number
  readonly ordinal: number
  readonly handlers: DeckEditorHandlers
}) {
  return (
    <div class="cardrow cardrow--使えない">
      <span class="cardrow__name">{`使えないカード ×${count}`}</span>
      <button class="choice__button button--small" aria-label={`使えないカード ${ordinal} つめ（${count} 枚）を抜く`} onClick={() => handlers.onRemove(rowKey)}>
        抜く
      </button>
    </div>
  )
}

/** カード表示・1 行表示の切り替え（ADR-0028）。 */
export function ViewSwitch({ current, onChoose }: { readonly current: PoolView; readonly onChoose: (view: PoolView) => void }) {
  const options: readonly { readonly view: PoolView; readonly label: string }[] = [
    { view: 'カード', label: '▦ カード' },
    { view: '一覧', label: '☰ 一覧' },
  ]

  return (
    <div class="viewswitch" role="group" aria-label="表示の形">
      {options.map(({ view, label }) => (
        <button key={view} class="choice__button" aria-pressed={current === view} onClick={() => onChoose(view)}>
          {label}
        </button>
      ))}
    </div>
  )
}

/**
 * カード一覧（ADR-0028）。最初の数十枚だけ面を描き、スクロールで描き足す——1000 種になった時、
 * 描き直すたびに全部の面を描くと重いため。描き足した枚数は状態として持ち（`poolShown`）、
 * 絞り込みを変更したら先頭に戻す（呼ぶ側、`index.ts`）。
 *
 * 枠の要素は描き直しをまたいで残る。描き足しても、続けているスクロールの操作は同じ枠に向いたままになる。
 */
export function PoolList({ view, handlers, onPreview, onLeave, makerCatalog }: {
  readonly view: DeckEditorView
  readonly handlers: DeckEditorHandlers
  readonly onPreview: OnPreview
  readonly onLeave: () => void
  readonly makerCatalog: MakerCatalog
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const more = useRef<HTMLParagraphElement>(null)
  const hasMore = view.pool.length > view.poolShown
  const shown = view.pool.slice(0, view.poolShown)

  // 末尾の 1 行が枠の下端に近づいたら描き足す。scroll を待つ形にすると、大きい画面で最初の
  // 数十枚が枠を埋めきらなかったときにスクロールが起きず、続きが描かれないまま止まる。
  // 描き直しのたびに見張り直す。見張り始めに、末尾の行が見えているかが改めて通知されるためである。
  useLayoutEffect(() => {
    if (!hasMore) return

    const watcher = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        watcher.disconnect()
        handlers.onShowMorePool()
      },
      // スマートフォンでは一覧は枠の中でスクロールせず、ページがスクロールする（ADR-0034）ので、見張るのは画面にする。
      { root: view.phone === undefined ? scroller.current : null, rootMargin: '0px 0px 200px 0px' },
    )
    watcher.observe(more.current!)

    return () => watcher.disconnect()
  })

  const entry = (row: PoolRow) => ({ row, pinned: row.key === view.pinned, handlers, onPreview, phone: view.phone })

  return (
    <div ref={scroller} class="pool" onMouseLeave={onLeave}>
      {view.poolView === 'カード' ? (
        <div class="pool__grid">
          {shown.map((row) => (
            <PoolCardItem key={row.key} {...entry(row)} makerCatalog={makerCatalog} />
          ))}
        </div>
      ) : (
        <div class="rows">
          {shown.map((row) => (
            <CardRow key={row.key} {...entry(row)} withStats />
          ))}
        </div>
      )}
      {view.pool.length === 0 && <p class="pool__none">条件に合うカードがありません</p>}
      {hasMore && <p ref={more} class="pool__more">{`続きを表示しています…（${view.poolShown} / ${view.pool.length} 種）`}</p>}
    </div>
  )
}

import type { MakerCatalog } from '@revolution/engine'

import { BackCard, LEVEL_ICON_URL, PoolCard } from './card-face.js'
import { isChoosable } from './deck-builder.js'
import type { DeckColor, LobbyDeck } from './deck-builder.js'
import { LabelList } from './deck-labels.js'
import { COLORLESS } from './pool-filter.js'
import type { HandRefusal, Paged } from './view-model.js'
import { useLayoutEffect, useRef } from 'preact/hooks'
import type { ComponentChildren, Ref } from 'preact'

/* ロビー（ADR-0029・ADR-0078）の中の、複数の列で使う部品。 */

/**
 * 選べないデッキに表示する札と、読み上げに添える言葉（ADR-0029）。使えないカードが入っているデッキと、
 * 選んでいるルールに合わないデッキで、札は同じにして、理由だけを添える。
 */
export const UNUSABLE_LABEL = '使用不可'

/** 札と理由を、読み上げと `title` に表示する 1 つの文にする。 */
export function unusableText(reason: string): string {
  return `${UNUSABLE_LABEL}：${reason}`
}

/**
 * `title` の無い要素へ渡す `ref`。要素は描き直しをまたいで残り、Preact は無くなった `title` を空の属性にして
 * 残すので、属性ごと取り除く。
 */
export const titleRef = (title: string | undefined) => (node: HTMLElement | null): void => {
  if (title === undefined) node?.removeAttribute('title')
}

/** 人型のシルエット。アイコンを選べるようにするのは別の Issue（#235）で、それまではこれを表示する。 */
export function Avatar() {
  // 絵だけで意味を持たない。名前は隣の文字が伝えるので、読み上げからは隠す。
  return (
    <span class="lobby__avatar" aria-hidden="true">
      <svg viewBox="0 0 40 40" aria-hidden="true">
        <circle cx="20" cy="15" r="7" fill="#c9a36a" />
        <path d="M6 40c0-9 6-15 14-15s14 6 14 15z" fill="#c9a36a" />
      </svg>
    </span>
  )
}

/** デッキの表紙のカード。カードの面か、面が無ければ裏面（ADR-0029）。読み上げにはデッキの名前があるので、隠す。 */
export function DeckCover({ deck, size, makerCatalog }: {
  readonly deck: LobbyDeck
  readonly size: 'large' | 'thumb' | 'normal'
  readonly makerCatalog: MakerCatalog
}) {
  return (
    <span class={`lobby__art${size === 'normal' ? '' : ` lobby__art--${size}`}`} aria-hidden="true">
      {deck.cover !== undefined ? <PoolCard face={deck.cover} makerCatalog={makerCatalog} /> : <BackCard />}
    </span>
  )
}

/** 入っている色（ADR-0029）。色ごとのアイコンで並べ、数は表示しない。 */
function DeckColors({ colors }: { readonly colors: readonly DeckColor[] }) {
  return (
    <span class="lobby__colors" role="img" aria-label={`色：${colors.join('・')}`}>
      {colors.map((color) =>
        // 無色にはレベルアイコンが無いので、名前で表示する。
        color === COLORLESS ? (
          <span key={color} class="lobby__colorless">
            {color}
          </span>
        ) : (
          <img key={color} src={LEVEL_ICON_URL[color]} alt="" />
        ),
      )}
    </span>
  )
}

/** デッキのラベルと色。両方無ければ（中身が届かないデッキ）何も表示しない。 */
export function DeckMeta({ deck }: { readonly deck: LobbyDeck }) {
  if (deck.labels.length === 0 && deck.colors.length === 0) return null

  return (
    <div class="lobby__deck-meta">
      {deck.labels.length > 0 && <LabelList labels={deck.labels} />}
      {deck.colors.length > 0 && <DeckColors colors={deck.colors} />}
    </div>
  )
}

/** 見出し（`panel__head`）を持つパネル。 */
export function SectionPanel({ extraClass, title, aside, children, frameRef, ...frame }: {
  readonly extraClass: string
  /** パネルの要素へ渡す `ref`。 */
  readonly frameRef?: Ref<HTMLElement>
  readonly title: ComponentChildren
  readonly aside?: ComponentChildren
  readonly children?: ComponentChildren
  readonly [attribute: string]: unknown
}) {
  return (
    <section ref={frameRef} class={`panel ${extraClass}`} {...frame}>
      <div class="panel__head">
        <h2 class="panel__title">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

/**
 * ページ送り。1 ページに収まるなら表示しない。
 *
 * 端のページへ移ると、フォーカスのある「‹」「›」は押せなくなる。押せない要素にはフォーカスを置けないので、
 * 今のページの番号へ移す。
 */
export function Pager({ paged, label, onPage }: {
  readonly paged: Paged<unknown>
  readonly label: string
  readonly onPage: (page: number) => void
}) {
  const nav = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const active = document.activeElement
    if (active instanceof HTMLButtonElement && active.disabled && nav.current?.contains(active)) {
      nav.current.querySelector<HTMLElement>('[aria-current="page"]')?.focus()
    }
  })
  if (paged.pages <= 1) return null

  return (
    <nav ref={nav} class="lobby__pager" aria-label={label}>
      <button class="choice__button" disabled={paged.page === 0} aria-label="前のページ" onClick={() => onPage(paged.page - 1)}>
        ‹
      </button>
      {Array.from({ length: paged.pages }, (_, page) => (
        <button
          key={page}
          class="choice__button"
          aria-label={`${page + 1} ページ`}
          aria-current={page === paged.page ? 'page' : undefined}
          onClick={() => onPage(page)}
        >
          {String(page + 1)}
        </button>
      ))}
      <button
        class="choice__button"
        disabled={paged.page >= paged.pages - 1}
        aria-label="次のページ"
        onClick={() => onPage(paged.page + 1)}
      >
        ›
      </button>
    </nav>
  )
}

/** ロビーの窓の右上の×。 */
export function CloseMark({ onClose }: { readonly onClose: () => void }) {
  return (
    <button class="choice__button icon-button" aria-label="閉じる" title="閉じる" onClick={onClose}>
      ×
    </button>
  )
}

/** 選べないデッキを示す、膜の上に重ねる斜線（ADR-0029）。絵なので、読み上げからは隠す。 */
export function UnusableSign() {
  return <span class="lobby__sign" aria-hidden="true" />
}

/** 理由がルールに合わないことのとき、ボタンの面に表示する文言（ADR-0029）。詳しい理由は `title` と読み上げに付ける。 */
const OUT_OF_RULES_COVER = '選択したデッキでは対戦できません'

/**
 * 押せないボタンに付ける属性（ADR-0029）。`disabled` にしない。Tab で飛ばされ、読み上げが理由に届かなくなる。
 * 理由は `title` と、`aria-describedby` で結ぶ文（ボタンの名前に混ざらないよう、隣に置く）で伝える。
 * 押された時に何もしないのは、呼ぶ側が決定する。
 */
export function refusedAttributes(reason: string | undefined, id: string) {
  return {
    'aria-disabled': reason === undefined ? undefined : ('true' as const),
    title: reason,
    'aria-describedby': reason === undefined ? undefined : id,
  }
}

/** 押せないボタンの隣に置く、読み上げだけの理由の文。 */
export function RefusalText({ reason, id }: { readonly reason: string; readonly id: string }) {
  return (
    <span class="lobby__hidden" id={id}>
      {reason}
    </span>
  )
}

/**
 * 作成・CPU戦の大きいボタン（ADR-0029）。押せないときは、ボタンの面に半透明の黒を重ねて文言を表示する。
 * 重ねるので枠の高さは変化せず、ほかの部品にも掛からない。重ねたものは押しを妨げない（押しても何も送らない）。
 * 文言は見せるためだけにあり、読み上げには詳しい理由（`RefusalText`）を渡す。
 */
export function HandButton({ label, refusal, id, onPress }: {
  readonly label: string
  readonly refusal: HandRefusal | undefined
  readonly id: string
  readonly onPress: () => void
}) {
  return (
    <div class="lobby__go-wrap">
      <button
        ref={titleRef(refusal?.reason)}
        class={`choice__button lobby__go${refusal === undefined ? '' : ' lobby__refused'}`}
        {...refusedAttributes(refusal?.reason, id)}
        onClick={() => {
          if (refusal === undefined) onPress()
        }}
      >
        {label}
      </button>
      {refusal !== undefined && (
        <span class="lobby__go-cover" aria-hidden="true">
          {refusal.outOfRules ? OUT_OF_RULES_COVER : refusal.reason}
        </span>
      )}
      {refusal !== undefined && <RefusalText reason={refusal.reason} id={id} />}
    </div>
  )
}

/**
 * ラジオボタンのまとまりで、矢印キーの向きにある、隣の選べるデッキ（ADR-0029）。選べないデッキは
 * 飛ばす。端で止まり、一周はしない。矢印でなければ `undefined`。使用するデッキの行と、CPU戦の
 * サムネイルで同じ動きにするため、ここに 1 つだけ置く。
 */
export function neighborByArrow(key: string, decks: readonly LobbyDeck[], index: number): LobbyDeck | undefined {
  const move = key === 'ArrowDown' || key === 'ArrowRight' ? 1 : key === 'ArrowUp' || key === 'ArrowLeft' ? -1 : 0
  if (move === 0) return undefined

  for (let at = index + move; at >= 0 && at < decks.length; at += move) {
    const deck = decks[at]
    if (deck !== undefined && isChoosable(deck)) return deck
  }

  return undefined
}

/**
 * 描き直した後に、決定した要素へフォーカスを移す。押した時点では移る先がまだ選べる状態になっていない
 * （`tabIndex` が -1、メニューがまだ無い）ので、描き直しが済んでから移す。
 */
export function useFocusAfterRender<K>() {
  const nodes = useRef(new Map<K, HTMLElement>())
  const to = useRef<K | undefined>(undefined)
  useLayoutEffect(() => {
    const key = to.current
    if (key === undefined) return
    to.current = undefined
    nodes.current.get(key)?.focus()
  })

  return {
    /** 要素に渡す `ref`。 */
    register: (key: K) => (node: HTMLElement | null): void => {
      if (node !== null) nodes.current.set(key, node)
    },
    /** 次の描き直しの後で、`key` の要素へ移す。 */
    move: (key: K): void => {
      to.current = key
    },
    node: (key: K): HTMLElement | undefined => nodes.current.get(key),
  }
}

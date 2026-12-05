import type { DeckId, MakerCatalog } from '@revolution/engine'
import type { TargetedKeyboardEvent } from 'preact'

import { isChoosable, noDeckReason, UNUSABLE_REASON } from './deck-builder.js'
import type { LobbyDeck } from './deck-builder.js'
import { DeckCover, DeckMeta, neighborByArrow, Pager, SectionPanel, titleRef, UNUSABLE_LABEL, unusableText, UnusableSign, useFocusAfterRender } from './lobby-parts.js'
import type { LobbyDeckActions, LobbyHandlers, LobbyView } from './lobby-screen.js'
import { PhoneClose, phoneSheetAttributes, phoneSheetEscape } from './phone-parts.js'
import { dataAttributeNameOf, PHONE_OPENER } from './phone.js'
import type { PhoneControl } from './phone.js'
import { RulesPicker } from './rules-picker.js'
import { DECKS_PER_PAGE, pagedOf } from './view-model.js'

/* ロビーの左の列：対戦ルールと使用するデッキ（ADR-0029・ADR-0078）。行はデッキの識別子を Preact の `key` にする。 */

/** スマートフォンの「変更」を指す名前（`PHONE_OPENER`）。押したシートを閉じたとき、フォーカスはここへ戻る。 */
const DECK_SHEET_OPENER = 'ロビーのデッキの変更'

/** 行の中でフォーカスを移す先。デッキの行（`radio`）、「…」のボタン、開いたメニューの最初の項目。 */
type RowFocus = `radio:${DeckId}` | `more:${DeckId}` | `first:${DeckId}`

type Focus = ReturnType<typeof useFocusAfterRender<RowFocus>>

/**
 * 「…」のメニュー。デッキ一覧の各デッキにある操作と同じもの（ADR-0029）。
 *
 * `menu`／`menuitem` の役割は名乗らない。名乗るなら矢印キーで移れなければならないが、これは
 * 「…」で開閉するボタンの並びである。中の項目は Tab でたどる。
 * 「ラベル」は #229 が済むまで表示しない（デッキの一覧にも、まだラベルを直す操作が無い）。
 */
function DeckMenu({ deck, actions, waiting, onMenu, opensUp, focus }: {
  readonly deck: LobbyDeck
  readonly actions: LobbyDeckActions
  readonly waiting: boolean
  readonly onMenu: LobbyHandlers['onMenu']
  readonly opensUp: boolean
  readonly focus: Focus
}) {
  const choose = (act: () => void) => (): void => {
    onMenu(undefined)
    act()
  }
  // 押せない理由を表示しないと、何が悪いのか分からない（デッキ一覧と同じ）。
  const duplicateReason = deck.hasUnusable ? '使えなくなったカードが入っているので複製できません。デッキ構築で抜いてください' : undefined

  return (
    // 枠もフォーカスを受け取れるようにする。余白などボタン以外の所を押した後も、フォーカスがメニューの中に残り、
    // Escape で閉じられる。
    <div class={`lobby__menu${opensUp ? ' lobby__menu--up' : ''}`} role="group" aria-label={`「${deck.name}」の操作`} tabIndex={-1}>
      {/* 使えないカードが入ったデッキでも「デッキ構築」は押せる（カードを抜ける）ので、最初の項目は常に押せる。 */}
      <button ref={focus.register(`first:${deck.id}`)} class="lobby__menu-item" onClick={choose(() => actions.onOpen(deck.id))}>
        デッキ構築
      </button>
      <button
        ref={titleRef(duplicateReason)}
        class="lobby__menu-item"
        disabled={waiting || deck.hasUnusable}
        title={duplicateReason}
        onClick={choose(() => actions.onDuplicate(deck.id))}
      >
        複製
      </button>
      <button class="lobby__menu-item" onClick={choose(() => actions.onShare(deck.id))}>
        共有
      </button>
      <hr class="lobby__menu-rule" />
      <button class="lobby__menu-item lobby__menu-danger" disabled={waiting} onClick={choose(() => actions.onDelete(deck.id, deck.name))}>
        削除
      </button>
    </div>
  )
}

/** 使用するデッキの 1 行。押して選ぶ（ADR-0029）。 */
function DeckRow({ deck, index, view, handlers, tabbable, siblings, focus, makerCatalog }: {
  readonly deck: LobbyDeck
  readonly index: number
  readonly view: LobbyView
  readonly handlers: LobbyHandlers
  readonly tabbable: boolean
  readonly siblings: readonly LobbyDeck[]
  readonly focus: Focus
  readonly makerCatalog: MakerCatalog
}) {
  const choosable = isChoosable(deck)
  const picked = choosable && deck.id === view.chosenDeck
  const open = view.menu === deck.id
  const reason = choosable ? undefined : unusableText(UNUSABLE_REASON)
  // スマートフォンでは、押す・Space・Enter で選んだらシートを閉じる（選んだデッキは、上の 1 行に表示される）。
  // 閉じるのは選んだことを描いたあと。矢印で隣へ移るのは見て回る動きなので、閉じない。
  const chooseAndClose = (): void => {
    handlers.onDeck(deck.id)
    view.phone?.send({ kind: 'デッキのシートを閉じる' })
  }
  const onKeyDown = (event: TargetedKeyboardEvent<HTMLDivElement>): void => {
    if (!choosable) return
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault()
      chooseAndClose()
      return
    }
    // ラジオボタンのまとまりと同じく、矢印で隣のデッキへ移って選ぶ。選べないデッキは飛ばす。
    const to = neighborByArrow(event.key, siblings, index)
    if (to !== undefined) {
      event.preventDefault()
      focus.move(`radio:${to.id}`)
      handlers.onDeck(to.id)
    }
  }

  return (
    <div class={`lobby__deckrow${picked ? ' lobby__deckrow--picked' : ''}${choosable ? '' : ' lobby__deckrow--unusable'}`}>
      <div
        ref={(node: HTMLDivElement | null) => {
          focus.register(`radio:${deck.id}`)(node)
          titleRef(reason)(node)
        }}
        class="lobby__deck"
        role="radio"
        aria-checked={String(picked) as 'true' | 'false'}
        aria-label={deck.name}
        tabIndex={tabbable && choosable ? 0 : -1}
        // 押せない行。読み上げでは、帯の「使用不可」と理由を結び付けて伝える。
        aria-disabled={choosable ? undefined : 'true'}
        aria-describedby={choosable ? undefined : `lobby-unusable-${deck.id}`}
        title={reason}
        onClick={() => {
          if (choosable) chooseAndClose()
        }}
        onKeyDown={onKeyDown}
      >
        <DeckCover deck={deck} size="normal" makerCatalog={makerCatalog} />
        <div class="lobby__deck-main">
          <span class="lobby__deck-name">{deck.name}</span>
          <DeckMeta deck={deck} />
        </div>
      </div>
      {picked && (
        <span class="lobby__picked" aria-hidden="true">
          選択中
        </span>
      )}
      {/* 膜（CSS）の上に、斜線と、下に重ねる帯を置く。帯は行の高さを増やさない。帯の字は「使用不可」だけ。理由は読み上げにだけ添える（`title` は行が持つ）。 */}
      {!choosable && <UnusableSign />}
      {!choosable && (
        <span class="lobby__unusable-band" id={`lobby-unusable-${deck.id}`}>
          {UNUSABLE_LABEL}
          <span class="lobby__hidden">{`：${UNUSABLE_REASON}`}</span>
        </span>
      )}
      {deck.manageable && handlers.deckActions !== undefined && (
        <button
          ref={focus.register(`more:${deck.id}`)}
          class="choice__button icon-button lobby__deck-menu"
          aria-label={`「${deck.name}」の操作`}
          aria-expanded={open}
          onClick={(event) => {
            // 開く時は、押した「…」にフォーカスがあれば、開いたメニューの最初の項目へ移す。
            if (!open && document.activeElement === event.currentTarget) focus.move(`first:${deck.id}`)
            handlers.onMenu(open ? undefined : deck.id)
          }}
        >
          …
        </button>
      )}
      {/* 下の方の行は、開いたメニューが一覧の下からはみ出してスクロールが表示されないよう、上へ開く。 */}
      {deck.manageable && handlers.deckActions !== undefined && open && (
        <DeckMenu
          deck={deck}
          actions={handlers.deckActions}
          waiting={view.waiting}
          onMenu={handlers.onMenu}
          opensUp={index >= 3}
          focus={focus}
        />
      )}
    </div>
  )
}

/** 左の列：対戦ルールと使用するデッキ（ADR-0029）。 */
export function LobbyDecksPanel({ view, handlers, makerCatalog }: {
  readonly view: LobbyView
  readonly handlers: LobbyHandlers
  readonly makerCatalog: MakerCatalog
}) {
  const focus = useFocusAfterRender<RowFocus>()
  const paged = pagedOf(view.decks, view.deckPage, DECKS_PER_PAGE)
  // 矢印で 1 つずつ移れるよう、選んだもの（無ければ先頭の選べるもの）だけを Tab で止まる場所にする。
  const stop = paged.items.some((deck) => deck.id === view.chosenDeck) ? view.chosenDeck : paged.items.find(isChoosable)?.id
  const none = handlers.onBuild === undefined ? 'デッキがありません' : 'デッキがありません。\n「デッキ一覧」から作れます'
  // スマートフォンでは、この枠そのものが下からのシートになる（ADR-0034）。閉じるボタンは一番下に置く。
  const phone = view.phone
  const close = (): void => phone?.send({ kind: 'デッキのシートを閉じる' })
  // 「…」のメニューが開いている間の Esc は、メニューを閉じるほうが先。
  const sheetEscape = phoneSheetEscape(close, () => view.menu === undefined)

  return (
    <SectionPanel
      extraClass={`lobby__decks-panel${phone === undefined ? '' : ' lobby__sheet'}`}
      title="使用するデッキ"
      aside={<span class="panel__aside">{`${view.decks.length} 個`}</span>}
      {...(phone === undefined ? {} : phoneSheetAttributes('使用するデッキ'))}
      // 「…」を開いている間、外を押したら閉じる。
      onClick={(event: MouseEvent) => {
        const inside = event.target instanceof Element && event.target.closest('.lobby__menu, .lobby__deck-menu') !== null
        if (view.menu !== undefined && !inside) handlers.onMenu(undefined)
      }}
      onKeyDown={(event: KeyboardEvent) => {
        if (phone !== undefined) sheetEscape(event)
        if (event.key !== 'Escape' || view.menu === undefined) return

        // メニューの中の項目にフォーカスがあれば、閉じる前に「…」へ移す。
        if (document.activeElement?.closest('.lobby__menu') != null) focus.node(`more:${view.menu}`)?.focus()
        handlers.onMenu(undefined)
      }}
    >
      {/* ルールを選ぶところは、デッキと同じ列の上に置く。選んだルールは、対人戦で作成する部屋にも CPU戦にも当たる（ADR-0021）。入る人は一覧に表示されている部屋のルールを見て選ぶ。 */}
      <RulesPicker
        restrictions={view.restrictions}
        chosen={view.rules}
        onFormat={handlers.onFormat}
        onRestriction={handlers.onRestriction}
        caption="対戦ルール"
      />
      <div class="lobby__decks" role="radiogroup" aria-label="使用するデッキ">
        {view.decks.length === 0 ? (
          <p class="lobby__none">{none}</p>
        ) : (
          <>
            {/* どれも選ばれていないなら、選ばれていないことを表示する（#194）。前に選んでいたデッキを消した人がここへ来る（`seatedChoice`）。サーバもこの席を断る（`server` の `room.ts` の `refusalOfDeck`）ので、表示されているものと座れるものがずれない。 */}
            {view.chosenDeck === undefined && <p class="lobby__notice">{noDeckReason(view.decks)}</p>}
            {paged.items.map((deck, index) => (
              <DeckRow
                key={deck.id}
                deck={deck}
                index={index}
                view={view}
                handlers={handlers}
                tabbable={deck.id === stop}
                siblings={paged.items}
                focus={focus}
                makerCatalog={makerCatalog}
              />
            ))}
          </>
        )}
      </div>
      <div class="lobby__foot">
        {paged.pages > 1 ? <Pager paged={paged} label="デッキのページ" onPage={handlers.onDeckPage} /> : <span class="" />}
        {handlers.onBuild !== undefined && (
          <button class="choice__button" onClick={handlers.onBuild}>
            デッキ一覧
          </button>
        )}
      </div>
      {phone !== undefined && <PhoneClose label="閉じる" onClose={close} />}
    </SectionPanel>
  )
}

/**
 * スマートフォンで、使用するデッキ（選んでいる 1 つ）を 1 行で表示する（ADR-0034）。「変更」を押すと、
 * デッキの一覧と対戦ルールをシートで表示する。選べているものだけを表示する（`chosenDeck` は選べないデッキを含まない）。
 */
export function LobbyDeckSummary({ view, phone, makerCatalog }: {
  readonly view: LobbyView
  readonly phone: PhoneControl
  readonly makerCatalog: MakerCatalog
}) {
  const chosen = view.decks.find((deck) => deck.id === view.chosenDeck)

  return (
    <section class="panel phone-only lobby__deckpick" aria-label="使用するデッキ">
      {chosen !== undefined && <DeckCover key={chosen.id} deck={chosen} size="thumb" makerCatalog={makerCatalog} />}
      <div class="lobby__deckpick-main">
        <span class="lobby__deckpick-label">使用するデッキ</span>
        {chosen === undefined ? (
          <span class="lobby__deckpick-name lobby__deckpick-name--none">{noDeckReason(view.decks)}</span>
        ) : (
          <span class="lobby__deckpick-name">{chosen.name}</span>
        )}
      </div>
      <button
        class="choice__button lobby__deckpick-change"
        aria-label="使用するデッキを変更する"
        aria-haspopup="dialog"
        {...{ [dataAttributeNameOf(PHONE_OPENER)]: DECK_SHEET_OPENER }}
        onClick={() => phone.send({ kind: 'デッキのシートを開く', opener: DECK_SHEET_OPENER })}
      >
        変更
      </button>
    </section>
  )
}

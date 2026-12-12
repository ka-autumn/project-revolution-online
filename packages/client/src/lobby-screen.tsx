import type { DeckId, DuelFormat, MakerCatalog, OpponentKind, RestrictionChoice, RoomCode, WireLobbyRestrictionList } from '@revolution/engine'
import { useLayoutEffect } from 'preact/hooks'

import { cpuRefusal, createRefusal, isCpuChoosable } from './deck-builder.js'
import type { LobbyDeck } from './deck-builder.js'
import type { DeckListHandlers } from './deck-list.js'
import { LobbyDecksPanel, LobbyDeckSummary } from './lobby-decks.js'
import { NewsWindow, openNoticeWindowOf, LobbyNewsPanel, useNoticeFocus } from './lobby-news.js'
import type { LobbyNotices } from './lobby-news.js'
import { Avatar, DeckCover, DeckMeta, HandButton, neighborByArrow, unusableText, UnusableSign, useFocusAfterRender } from './lobby-parts.js'
import { LobbyRoomsPanel } from './lobby-rooms.js'
import { PhoneBackdrop, PhoneTabs, phoneTabpanelAttributes, usePhoneTabpanelRef } from './phone-parts.js'
import type { LobbyMode, PhoneControl } from './phone.js'
import { useTextBinding } from './text-binding.js'
import type { RoomTab, RoomView } from './view-model.js'

/*
 * ロビー（#175、ADR-0029・ADR-0078）。上の帯の下を 3 列に分ける。使用するデッキ（左）、対人戦・CPU戦と
 * 対戦部屋一覧（真ん中）、お知らせ（右）。表示する値は `view-model.ts` と `deck-builder.ts` がすでに
 * 組み立てていて、ここは部品を並べるだけである。
 *
 * 打つ前に相手と合言葉を決定しておく必要が無いのがここの値である。合言葉を決定するのはサーバ
 * で（ADR-0009、#175）、画面が表示するのは名前と様子だけである。
 */

/** ロビーのデッキの「…」メニューで押せるもの（ADR-0029）。デッキ一覧の各デッキの操作と同じもの。 */
export type LobbyDeckActions = Pick<DeckListHandlers, 'onOpen' | 'onDuplicate' | 'onShare' | 'onDelete'>

/** ロビーで押せるもの（#175）。 */
export interface LobbyHandlers {
  /** 部屋を作成して入る。名前は空でもよい。 */
  readonly onCreate: (name: string, against: OpponentKind) => void
  /** 相手を待っている部屋に入る。 */
  readonly onJoin: (code: RoomCode) => void
  /** 打ち込んだ名前が変更された。覚えておくのは呼ぶ側である。 */
  readonly onName: (name: string) => void
  /** 使用するデッキを選び直した（ADR-0021）。名前と同じく、覚えておくのは呼ぶ側である。 */
  readonly onDeck: (deck: DeckId) => void
  /** CPU の席に座らせるデッキを選び直した（#195）。`onDeck` と同じく、覚えておくのは呼ぶ側である。 */
  readonly onCpuDeck: (deck: DeckId) => void
  /** 作成する部屋の形式を選び直した（ADR-0021）。覚えておくのは呼ぶ側である。 */
  readonly onFormat: (format: DuelFormat) => void
  /** 作成する部屋に当てる禁止／制限リストを選び直した（ADR-0021）。覚えておくのは呼ぶ側である。 */
  readonly onRestriction: (restriction: RestrictionChoice) => void
  /**
   * デッキ一覧を開く（#193、ADR-0029）。組めない立て方では渡さない。カードプールも自分のデッキも
   * 届かず、組んでも残す場所が無い（ADR-0021）。
   */
  readonly onBuild?: () => void
  /** 「…」のメニューの操作（ADR-0029）。`onBuild` と同じ理由で、組めない立て方では渡さない。 */
  readonly deckActions?: LobbyDeckActions
  /** 使用するデッキのページを送った。 */
  readonly onDeckPage: (page: number) => void
  /** 「…」のメニューを開いた・閉じた。`undefined` は閉じる。 */
  readonly onMenu: (deck: DeckId | undefined) => void
  readonly onRoomTab: (tab: RoomTab) => void
  readonly onRoomQuery: (query: string) => void
  readonly onRoomPage: (page: number) => void
  /** CPU戦の「演出を表示しない」を切り替えた（ADR-0083）。保存を頼むのは呼ぶ側である。 */
  readonly onSkipAnimations?: (skip: boolean) => void
}

/** CPU戦の「演出を表示しない」のチェック（ADR-0083）。 */
export interface SkipAnimationsChoice {
  readonly checked: boolean
  /** 保存の返事を待っているか。待っている間は押せない状態にする。 */
  readonly waiting: boolean
}

/**
 * 作成する部屋のルールとして、ロビーで選んでいるもの（ADR-0021）。まだ選んでいなければ `undefined`。
 *
 * 選ばないまま作成してもよい。選ばなかったものは、サーバが既定を当てる（`server` の `room.ts`
 * の `rulesFor`）。画面はどれが既定かを決定しない（ADR-0010）。
 */
export interface ChosenRules {
  readonly format: DuelFormat | undefined
  readonly restriction: RestrictionChoice | undefined
}

/** ロビーの描き分けに要るもの（ADR-0029）。 */
export interface LobbyView {
  /** 自分の表示名。届いていなければ空。 */
  readonly own: string
  /** 対戦部屋一覧に並ぶ部屋（`lobbyView`）。タブ・探す文字・ページを当てる前。 */
  readonly rooms: readonly RoomView[]
  /** 打ち込みかけの部屋名。呼ぶ側が覚えて渡す。 */
  readonly name: string
  readonly decks: readonly LobbyDeck[]
  readonly chosenDeck: DeckId | undefined
  readonly chosenCpuDeck: DeckId | undefined
  readonly restrictions: readonly WireLobbyRestrictionList[]
  readonly rules: ChosenRules
  readonly deckPage: number
  /** 「…」のメニューを開いているデッキ。 */
  readonly menu: DeckId | undefined
  readonly roomTab: RoomTab
  readonly roomQuery: string
  readonly roomPage: number
  /** コピー・複製・削除の返事を待っているか。重ねて押させない。2 度押すとデッキが 2 つできる。 */
  readonly waiting: boolean
  /** スマートフォンの並べ方の状態とメソッド（ADR-0034）。PC の幅では `undefined`。 */
  readonly phone: PhoneControl | undefined
  /** 右の列のお知らせ（ADR-0045）。 */
  readonly notices: LobbyNotices
  /**
   * CPU戦の「演出を表示しない」（ADR-0083）。サーバから画面の好みが届くまでは `undefined` で、チェックを表示しない
   * （ログインの無い立て方と古いサーバからは届かない）。
   */
  readonly skipAnimations?: SkipAnimationsChoice | undefined
}

export interface LobbyScreenProps {
  readonly view: LobbyView
  readonly handlers: LobbyHandlers
  readonly makerCatalog: MakerCatalog
}

/** 部屋の名前として受け取る長さの上限（`server` の `room.ts` の `NAME_LIMIT` と同じ）。 */
const NAME_LIMIT = 24

/** 自分の表示名が届いていない間に、上の帯に表示する名前（古いサーバは付けてこない）。 */
const GUEST_NAME = 'ゲスト'

/** スマートフォンの「対人戦」「CPU戦」のタブの並びの名前。タブと中身の両方が同じ名前で結ぶ。 */
const MODE_TABS = '対戦の始め方'

/** 上の帯（ADR-0029）。見出し・説明・自分の表示名。 */
function Topbar({ own, inert }: { readonly own: string; readonly inert: boolean }) {
  return (
    <header class="panel topbar" inert={inert}>
      <h1 class="topbar__title">対戦ロビー</h1>
      <span class="topbar__divider" />
      <span class="topbar__sub">デッキを選んで、ほかのプレイヤーやCPUと対戦しましょう</span>
      <span class="topbar__spacer" />
      {/* 役割の無い要素には名前を付けられないので、見えている名前の文字で伝える。 */}
      <div class="lobby__me">
        <Avatar />
        <span class="lobby__me-name">{own === '' ? GUEST_NAME : own}</span>
      </div>
    </header>
  )
}

/** 対人戦・CPU戦の枠の見出しの帯。枠ごとに色だけが違う。 */
function ModeHead({ title, sub }: { readonly title: string; readonly sub: string }) {
  return (
    <div class="lobby__mode-head">
      <h2 class="lobby__mode-title">{title}</h2>
      <span class="lobby__mode-sub">{sub}</span>
    </div>
  )
}

/** 対人戦：部屋を作成する（ADR-0029）。 */
function HumanMode({ view, handlers }: Pick<LobbyScreenProps, 'view' | 'handlers'>) {
  const binding = useTextBinding<HTMLInputElement>({ value: view.name, onValue: handlers.onName })
  const input = binding.ref
  const ref = usePhoneTabpanelRef<HTMLElement>(view.phone)
  // 押せない手は表示しない（ADR-0029）。使うデッキが選べていないか、選んでいるルールに合わなければ、
  // 押して断られる前に理由を表示する。
  const refusal = createRefusal(view.decks, view.chosenDeck)

  return (
    <section ref={ref} class="panel lobby__mode lobby__mode--human" {...phoneTabpanelAttributes(view.phone, MODE_TABS, '対人戦', 0)}>
      <ModeHead title="対人戦" sub="ほかのプレイヤーと対戦する" />
      <div class="lobby__mode-body">
        <label class="lobby__label">
          部屋名
          <input
            ref={input}
            class="lobby__name"
            type="text"
            maxLength={NAME_LIMIT}
            placeholder="空欄可"
            onInput={binding.onInput}
            onCompositionStart={binding.onCompositionStart}
            onCompositionEnd={binding.onCompositionEnd}
          />
        </label>
        <p class="lobby__note">作成した部屋は対戦部屋一覧に出て、ほかのプレイヤーが参加できます。</p>
        <span class="lobby__spacer" />
        {/* 押した時の入力欄の中身を取得する。渡された `name` は描き直した時点の値で、その後に打ち込まれた分が入っていない。 */}
        <HandButton label="対戦部屋を作成する" refusal={refusal} id="lobby-refusal-create" onPress={() => handlers.onCreate(input.current!.value, '人間')} />
      </div>
    </section>
  )
}

/** CPU が使用するデッキを並べる呼び名。 */
const CPU_PICKER = 'CPUが使用するデッキ'

/** CPU が使用するデッキを選ぶところ。大きく表示する今のデッキと、その下のサムネイルの列。 */
function CpuPicker({ view, handlers, makerCatalog }: LobbyScreenProps) {
  const focus = useFocusAfterRender<DeckId>()
  const decks = view.decks
  const at = decks.findIndex((deck) => deck.id === view.chosenCpuDeck)
  const step = (by: number): void => {
    // 選んでいなければ、どちらへ送っても先頭から始める。選べないデッキは飛ばして、端からは一周する。
    for (let count = 1; count <= decks.length; count += 1) {
      const to = at < 0 ? count - 1 : (((at + by * count) % decks.length) + decks.length) % decks.length
      const deck = decks[to]
      if (deck !== undefined && isCpuChoosable(deck)) {
        handlers.onCpuDeck(deck.id)
        return
      }
    }
  }
  const chosen = at < 0 ? undefined : decks[at]
  // 使用するデッキの行と同じく、Tab で止まるのは選んでいるもの（無ければ先頭の選べるもの）だけで、
  // 矢印で隣へ移って選ぶ。
  const stop = decks.some((deck) => deck.id === view.chosenCpuDeck) ? view.chosenCpuDeck : decks.find(isCpuChoosable)?.id

  return (
    <>
      <div class="lobby__carousel">
        <button class="choice__button lobby__carousel-arrow" aria-label={`${CPU_PICKER}：前のデッキ`} onClick={() => step(-1)}>
          ‹
        </button>
        <div class="lobby__carousel-current" aria-live="polite">
          {chosen === undefined ? (
            <span class="lobby__notice">デッキを選んでください</span>
          ) : (
            // 選び直したら、表紙ごと作成し直す。
            <CurrentDeck key={chosen.id} deck={chosen} makerCatalog={makerCatalog} />
          )}
        </div>
        <button class="choice__button lobby__carousel-arrow" aria-label={`${CPU_PICKER}：次のデッキ`} onClick={() => step(1)}>
          ›
        </button>
      </div>
      {/* 選び直した時に、選んだサムネイルが見えるところまで列を送るのは `index.ts`。 */}
      <div class="lobby__thumbs" role="radiogroup" aria-label={CPU_PICKER}>
        {decks.map((deck, index) => {
          const choosable = isCpuChoosable(deck)
          const picked = choosable && deck.id === view.chosenCpuDeck
          // 帯を表示しない小さな表紙なので、使えないことは読み上げと `title` に添える。
          const named = choosable ? deck.name : `${deck.name}（${unusableText(deck.refusal ?? '')}）`

          return (
            <button
              key={deck.id}
              ref={focus.register(deck.id)}
              class={`choice__button lobby__thumb${choosable ? '' : ' lobby__thumb--unusable'}`}
              role="radio"
              aria-checked={picked}
              aria-label={named}
              title={named}
              aria-disabled={choosable ? undefined : 'true'}
              tabIndex={choosable && deck.id === stop ? 0 : -1}
              onClick={() => {
                if (choosable) handlers.onCpuDeck(deck.id)
              }}
              onKeyDown={(event) => {
                const to = neighborByArrow(event.key, decks, index)
                if (to === undefined) return

                event.preventDefault()
                focus.move(to.id)
                handlers.onCpuDeck(to.id)
              }}
            >
              <DeckCover deck={deck} size="thumb" makerCatalog={makerCatalog} />
              {!choosable && <UnusableSign />}
            </button>
          )
        })}
      </div>
    </>
  )
}

/** CPU が使用するデッキとして今選んでいるもの。 */
function CurrentDeck({ deck, makerCatalog }: { readonly deck: LobbyDeck; readonly makerCatalog: MakerCatalog }) {
  return (
    <>
      <DeckCover deck={deck} size="large" makerCatalog={makerCatalog} />
      <div class="lobby__carousel-body">
        <span class="lobby__carousel-name">{deck.name}</span>
        <DeckMeta deck={deck} />
      </div>
    </>
  )
}

/**
 * CPU戦の「演出を表示しない」（ADR-0083）。切り替えたらすぐ保存を頼み、返事が届くまでは押せない状態
 * （`aria-disabled`）にする。`disabled` にしないのは、手（フォーカス）がチェックから外れないようにするため。
 * 押せない間に押された時は、ブラウザがチェックを切り替える前に止める。
 */
function SkipAnimationsOption({ choice, onChange }: { readonly choice: SkipAnimationsChoice; readonly onChange: (skip: boolean) => void }) {
  return (
    <label class="lobby__cpu-option">
      <input
        type="checkbox"
        checked={choice.checked}
        aria-disabled={choice.waiting ? 'true' : undefined}
        aria-describedby="lobby-cpu-option-note"
        onClick={(event) => {
          if (choice.waiting) event.preventDefault()
        }}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
      <span>演出を表示しない</span>
      <span class="lobby__cpu-option-note" id="lobby-cpu-option-note">
        CPU戦で、フェイズの切り替わりなどの演出を表示せずに進めます
      </span>
    </label>
  )
}

/** CPU戦：CPUが使用するデッキをカルーセルで選ぶ（ADR-0029、#195）。 */
function CpuMode({ view, handlers, makerCatalog }: LobbyScreenProps) {
  const ref = usePhoneTabpanelRef<HTMLElement>(view.phone)
  const decks = view.decks
  const none = handlers.onBuild === undefined ? 'デッキがありません' : 'デッキがありません。\n「デッキ一覧」から作れます'
  // 自分のデッキが選べていて選んでいるルールに合い、CPU のデッキも選べていなければ、押せない（ADR-0029）。
  const refusal = cpuRefusal(decks, view.chosenDeck, view.chosenCpuDeck)

  return (
    <section ref={ref} class="panel lobby__mode lobby__mode--cpu" {...phoneTabpanelAttributes(view.phone, MODE_TABS, 'CPU戦', 0)}>
      <ModeHead title="CPU戦" sub="CPUと対戦して腕を試す" />
      <div class="lobby__mode-body">
        <div class="lobby__picker">
          <p class="lobby__picker-label">{CPU_PICKER}</p>
          {decks.length === 0 ? <p class="lobby__none">{none}</p> : <CpuPicker view={view} handlers={handlers} makerCatalog={makerCatalog} />}
        </div>
        <span class="lobby__spacer" />
        {view.skipAnimations !== undefined && handlers.onSkipAnimations !== undefined && (
          <SkipAnimationsOption choice={view.skipAnimations} onChange={handlers.onSkipAnimations} />
        )}
        <HandButton label="CPUと対戦する" refusal={refusal} id="lobby-refusal-cpu" onPress={() => handlers.onCreate('', 'CPU')} />
      </div>
    </section>
  )
}

/** ロビー（#175、ADR-0029）。 */
export function LobbyScreen({ view, handlers, makerCatalog }: LobbyScreenProps) {
  const phone = view.phone
  const noticeFocus = useNoticeFocus()
  const news = view.notices
  const opened = openNoticeWindowOf(news)
  // フォーカスの置き直しは、描き直しの中の残りの処理（スマートフォンのシートなど）が済んでから行う。
  const pending = news.pending
  useLayoutEffect(() => {
    if (pending !== undefined) queueMicrotask(() => noticeFocus.settle(news, pending))
  }, [pending])
  // お知らせの窓を開いている間は、窓の外を押せず、Tab でも届かないようにする。
  const covered = opened !== undefined

  return (
    <section class="lobby">
      <Topbar own={view.own} inert={covered} />
      <div class="lobby__columns" inert={covered}>
        <div class="lobby__column">
          {/* スマートフォンでは、選んでいる 1 つを 1 行で表示し、一覧と対戦ルールは「変更」のシートに表示する。閉じている間は一覧を作成しない。PC の並べ方（3 列）に入り込む部品は、PC では作成しない。 */}
          {phone !== undefined && <LobbyDeckSummary view={view} phone={phone} makerCatalog={makerCatalog} />}
          {(phone === undefined || phone.state.deckSheet) && <LobbyDecksPanel view={view} handlers={handlers} makerCatalog={makerCatalog} />}
        </div>
        {/* スマートフォンでは、上に対人戦・CPU戦のタブを置き、選んだ方の中身だけを表示する（CSS が `data-phone-mode` で表示し分ける）。対人戦のタブが表示するのは、部屋を作成する欄と部屋の一覧の 2 つ。CPU戦のタブが表示するのは CPU戦の枠。 */}
        <div class="lobby__column" data-phone-mode={phone?.state.lobbyMode}>
          {phone !== undefined && (
            <PhoneTabs<LobbyMode>
              name={MODE_TABS}
              className="lobby__modetabs"
              tabs={[
                { value: '対人戦', label: '対人戦', panels: 2, className: 'lobby__modetab--human' },
                { value: 'CPU戦', label: 'CPU戦', panels: 1, className: 'lobby__modetab--cpu' },
              ]}
              current={phone.state.lobbyMode}
              onChoose={(mode) => phone.send({ kind: 'ロビーのモード', mode })}
            />
          )}
          <div class="lobby__modes">
            <HumanMode view={view} handlers={handlers} />
            <CpuMode view={view} handlers={handlers} makerCatalog={makerCatalog} />
          </div>
          <LobbyRoomsPanel view={view} handlers={handlers} phone={phone} tabsName={MODE_TABS} />
        </div>
        <div class="lobby__column">
          <LobbyNewsPanel news={news} phone={phone} focus={noticeFocus} />
        </div>
      </div>
      {phone !== undefined && phone.state.deckSheet && <PhoneBackdrop onClose={() => phone.send({ kind: 'デッキのシートを閉じる' })} />}
      {opened !== undefined && <NewsWindow news={news} opened={opened} focus={noticeFocus} />}
    </section>
  )
}

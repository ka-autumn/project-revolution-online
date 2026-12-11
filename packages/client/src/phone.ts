/**
 * スマートフォンの並べ方でだけ持つ、画面の中の状態（ADR-0034）。
 *
 * どのタブを見ているか・シートを開いているか・畳んだ欄を開いているか。通信にも、保存するデータにも
 * 混ぜない。幅 769px 以上（PC）では、この状態があっても何も出さない・何も変えない——呼ぶ側（`index.ts`）が
 * `isPhoneWidth` が偽の間は `PhoneControl` を渡さず、描く側（各画面の部品）は渡されなければスマートフォン向けの
 * 部品を作らない。幅を戻したときに PC の画面が壊れないのは、そのためである。
 */
import type { AreaSheetOpen } from './phone-area.js'
import type { TargetSheetOpen } from './phone-target.js'

/** `style.css` のスマートフォンの並べ方の境目と同じ。食い違うと、並べ方と部品の出入りがずれる。 */
export const PHONE_WIDTH_QUERY = '(max-width: 768px)'

/** いま、スマートフォンの並べ方か。描く環境に画面が無ければ（テスト）偽。 */
export function isPhoneWidth(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(PHONE_WIDTH_QUERY).matches
}

export type LobbyMode = '対人戦' | 'CPU戦'
export type BuilderTab = '探す' | 'デッキ'
/** 対戦画面で、下からのシートにして開くもの（操作パネルの中身とログ）。 */
export type DuelSheet = 'ログ' | '行える手'

/**
 * 対戦画面で、詳細だけを見ているカード。選んでいる（行える手がある）カードは選びかけ（`index.ts` の
 * `selection`）が持つので、ここには持たない。
 *
 * 値でなく入れ物にしているのは、開いた単位を見分けるため（同じカードを開き直しても別のシートとして
 * 手を置き直す、`dialog-focus.ts` の `markDialog`）。
 */
export interface ViewedCard {
  readonly card: string
}

/** 描き直したあとに 1 度だけ行う、手の置き直し。 */
export type PhonePending =
  /** 開いたシートの中へ。 */
  | { readonly kind: 'シートの中へ' }
  /** シートを閉じたので、開いた元の押せるものへ（`opener` は `data-phone-opener` の値）。 */
  | { readonly kind: '元へ'; readonly opener: string }

/**
 * デッキ構築でタブを押した時点の、ページの見え方。測るのは描く側（`phone-scroll.ts`）で、ここでは値として受け取る。
 * `stuck` は、タブの帯が画面の上に付いて残っているか（ページを帯の位置より下までスクロールしているか）。
 */
export interface ScrollSight {
  readonly top: number
  readonly stuck: boolean
}

/** 描き直したあとに 1 度だけ行う、ページのスクロールの置き直し。 */
export type PhoneScroll =
  /** 前に見ていた位置へ。 */
  | { readonly kind: '位置へ'; readonly top: number }
  /** タブの帯のすぐ下（タブの帯が上に付いた状態で、中身の先頭が出る位置）へ。 */
  | { readonly kind: 'タブの帯の下へ' }
  /** 確かめた結果の文が見える位置へ。 */
  | { readonly kind: '確かめた結果へ' }

export interface PhoneState {
  /** ロビーで、対人戦・CPU戦のどちらの中身を出すか。 */
  readonly lobbyMode: LobbyMode
  /** ロビーで、使用するデッキの一覧と対戦ルールのシートを開いているか。 */
  readonly deckSheet: boolean
  /** ロビーで、畳んだお知らせを開いているか。お知らせがあるときだけ畳む（件が無い間は畳まない）。 */
  readonly newsOpen: boolean
  /** デッキ一覧で、絞り込みを開いているか。 */
  readonly listFilter: boolean
  /** デッキ構築で、どちらのタブを見ているか。 */
  readonly builderTab: BuilderTab
  /** デッキ構築で、タブごとに前に見ていたスクロールの位置。見ていなければ（または上に付く前なら）持たない。 */
  readonly builderScroll: Readonly<Partial<Record<BuilderTab, number>>>
  /** デッキ構築で、描き直したあとに行うスクロールの置き直し。 */
  readonly scroll: PhoneScroll | undefined
  /** デッキ構築で、絞り込みを開いているか。 */
  readonly builderFilter: boolean
  /** デッキ構築で、上の段（解説・ラベル・形式・禁止／制限リスト）を開いているか。 */
  readonly builderSettings: boolean
  /** デッキ構築で、詳細のシートを開いているカード。 */
  readonly sheetCard: string | undefined
  /** 対戦画面で、開いているシート（ログ・行える手）。 */
  readonly duelSheet: DuelSheet | undefined
  /** 対戦画面で、詳細だけを見ているカード。 */
  readonly viewedCard: ViewedCard | undefined
  /** 対戦画面で、効果がエリアを選ばせている間に開いている「このエリアを選ぶ」のシート（`phone-area.ts`）。 */
  readonly areaSheet: AreaSheetOpen | undefined
  /**
   * エリアのシートで「このエリアを選ぶ」を押して答えを送り、返事を待っているか。描き直しをまたいで持つ。
   * シートの中（DOM）にだけ持つと、返事の前の描き直し（相手の繋がりの知らせなど）で押せる状態に戻り、
   * 答えを 2 通送れてしまう。`areaSheet` が無いときは偽。
   */
  readonly areaSheetSent: boolean
  /** 対戦画面で、選ぶのを待たれている間に押せる表向きのカードを押して開いた「選択する」のシート（`phone-target.ts`）。 */
  readonly targetSheet: TargetSheetOpen | undefined
  /** カードのシートで「選択する」を押して答えを送り、返事を待っているか。`areaSheetSent` と同じく描き直しをまたいで持つ。 */
  readonly targetSheetSent: boolean
  /** 開いているシートを開いた押せるものの印。閉じたとき、手をここへ戻す。 */
  readonly opener: string | undefined
  readonly pending: PhonePending | undefined
}

export function initialPhone(): PhoneState {
  return {
    lobbyMode: '対人戦',
    deckSheet: false,
    newsOpen: false,
    listFilter: false,
    builderTab: '探す',
    builderScroll: {},
    scroll: undefined,
    builderFilter: false,
    builderSettings: false,
    sheetCard: undefined,
    duelSheet: undefined,
    viewedCard: undefined,
    areaSheet: undefined,
    areaSheetSent: false,
    targetSheet: undefined,
    targetSheetSent: false,
    opener: undefined,
    pending: undefined,
  }
}

export type PhoneAction =
  | { readonly kind: 'ロビーのモード'; readonly mode: LobbyMode }
  | { readonly kind: 'デッキのシートを開く'; readonly opener: string }
  | { readonly kind: 'デッキのシートを閉じる' }
  | { readonly kind: 'お知らせを開閉' }
  | { readonly kind: '一覧の絞り込みを開閉' }
  | { readonly kind: 'デッキ構築のタブ'; readonly tab: BuilderTab; readonly sight: ScrollSight }
  /** 下の帯の規定外の印から、「デッキ」のタブの確かめた結果を見に行く。 */
  | { readonly kind: '確かめた結果を見る'; readonly sight: ScrollSight }
  | { readonly kind: '構築の絞り込みを開閉' }
  | { readonly kind: '構築の設定を開閉' }
  | { readonly kind: 'カードのシートを開く'; readonly card: string; readonly opener: string }
  | { readonly kind: 'カードのシートを閉じる' }
  | { readonly kind: '対戦のシートを開く'; readonly sheet: DuelSheet; readonly opener: string }
  | { readonly kind: '対戦のシートを閉じる' }
  /** 「行える手」のシートの中の手を押した。そのシートを閉じる（送ったあとの様子は、操作の帯と盤面で見える）。 */
  | { readonly kind: '対戦の手を押した' }
  /**
   * 確認・選ぶシート、払う一覧、能力・カードの一覧、決着などの層が開いた。「ログ」「行える手」のシートは
   * 捨て、層が閉じても出し直さない。層が手を受け持つので、開いた元へ手を戻す置き直しもしない。
   */
  | { readonly kind: '対戦の層が開いた' }
  | { readonly kind: '対戦のカードを見る'; readonly card: string }
  | { readonly kind: '対戦のカードを閉じる' }
  /** 効果がエリアを選ばせている間、光っているスクエアを押した。答えは送らず、そのエリアのシートを開く。 */
  | ({ readonly kind: 'エリアのシートを開く' } & AreaSheetOpen)
  | { readonly kind: 'エリアのシートを閉じる' }
  /** 「このエリアを選ぶ」を押して答えを送った。返事が届くまで、シートは押せず閉じられない。 */
  | { readonly kind: 'エリアの答えを送った' }
  /** サーバが答えを断った。送ったあとのシートを閉じて捨てる（送っていないシートには関係しない）。 */
  | { readonly kind: 'エリアの答えが断られた' }
  /** 選ぶのを待たれている間、押せる表向きのカードを押した。答えは送らず、そのカードのシートを開く。 */
  | ({ readonly kind: '選ぶカードのシートを開く' } & TargetSheetOpen)
  | { readonly kind: '選ぶカードのシートを閉じる' }
  /** 「選択する」を押して答えを送った。返事が届くまで、シートは押せず閉じられない。 */
  | { readonly kind: '選ぶカードの答えを送った' }
  /** サーバが答えを断った。送ったあとのシートを閉じて捨てる（送っていないシートには関係しない）。 */
  | { readonly kind: '選ぶカードの答えが断られた' }

/** 状態を進める。シートを開けば手は中へ、閉じれば開いた元へ戻す。 */
export function reducePhone(state: PhoneState, action: PhoneAction): PhoneState {
  switch (action.kind) {
    case 'ロビーのモード':
      return { ...state, lobbyMode: action.mode }
    case 'デッキのシートを開く':
      return { ...state, deckSheet: true, opener: action.opener, pending: { kind: 'シートの中へ' } }
    case 'デッキのシートを閉じる':
      return state.deckSheet ? closedSheet({ ...state, deckSheet: false }) : state
    case 'お知らせを開閉':
      return { ...state, newsOpen: !state.newsOpen }
    case '一覧の絞り込みを開閉':
      return { ...state, listFilter: !state.listFilter }
    case 'デッキ構築のタブ':
      return switchedBuilderTab(state, action.tab, action.sight, false)
    case '確かめた結果を見る':
      return switchedBuilderTab(state, 'デッキ', action.sight, true)
    case '構築の絞り込みを開閉':
      return { ...state, builderFilter: !state.builderFilter }
    case '構築の設定を開閉':
      return { ...state, builderSettings: !state.builderSettings }
    case 'カードのシートを開く':
      // 開いたままのシートで別のカードを開くことは無いが、あっても元は最初に開いた押せるものを残す。
      return { ...state, sheetCard: action.card, opener: state.sheetCard === undefined ? action.opener : state.opener, pending: { kind: 'シートの中へ' } }
    case 'カードのシートを閉じる':
      return state.sheetCard === undefined ? state : closedSheet({ ...state, sheetCard: undefined })
    case '対戦のシートを開く':
      return { ...state, duelSheet: action.sheet, opener: action.opener, pending: { kind: 'シートの中へ' } }
    case '対戦のシートを閉じる':
      return state.duelSheet === undefined ? state : closedSheet({ ...state, duelSheet: undefined })
    case '対戦の手を押した':
      return state.duelSheet === '行える手' ? closedSheet({ ...state, duelSheet: undefined }) : state
    case '対戦の層が開いた':
      return state.duelSheet === undefined ? state : { ...state, duelSheet: undefined, opener: undefined, pending: undefined }
    case '対戦のカードを見る':
      // 手を置き直すのは、層（`.dialog`）の手の置き直し（`dialog-focus.ts`）が受け持つ。
      return { ...state, viewedCard: { card: action.card } }
    case '対戦のカードを閉じる':
      return state.viewedCard === undefined ? state : { ...state, viewedCard: undefined }
    case 'エリアのシートを開く':
      // 手を置き直すのは、層（`.dialog`）の手の置き直し（`dialog-focus.ts`）が受け持つ。
      return { ...state, areaSheet: { square: action.square, choice: action.choice }, areaSheetSent: false }
    case 'エリアのシートを閉じる':
      // 送ったあとに閉じられないのは、シートの部品の側で止める。ここへ来るのは、返事で出してよくなくなったとき。
      return state.areaSheet === undefined ? state : { ...state, areaSheet: undefined, areaSheetSent: false }
    case 'エリアの答えを送った':
      return state.areaSheet === undefined || state.areaSheetSent ? state : { ...state, areaSheetSent: true }
    case 'エリアの答えが断られた':
      return state.areaSheet === undefined || !state.areaSheetSent ? state : { ...state, areaSheet: undefined, areaSheetSent: false }
    case '選ぶカードのシートを開く':
      // 手を置き直すのは、層（`.dialog`）の手の置き直し（`dialog-focus.ts`）が受け持つ。
      return { ...state, targetSheet: { card: action.card, choice: action.choice }, targetSheetSent: false }
    case '選ぶカードのシートを閉じる':
      // 送ったあとに閉じられないのは、シートの部品の側で止める。ここへ来るのは、返事で表示してよくなくなったとき。
      return state.targetSheet === undefined ? state : { ...state, targetSheet: undefined, targetSheetSent: false }
    case '選ぶカードの答えを送った':
      return state.targetSheet === undefined || state.targetSheetSent ? state : { ...state, targetSheetSent: true }
    case '選ぶカードの答えが断られた':
      return state.targetSheet === undefined || !state.targetSheetSent ? state : { ...state, targetSheet: undefined, targetSheetSent: false }
  }
}

/**
 * タブを切り替える。離れるタブの位置を覚え、着いたタブでは次の順で置く場所を決める。
 *
 * - 確かめた結果を見に来たなら、その文の位置（覚えていた位置より優先）。
 * - タブの帯がまだ上に付いていない（ページの上の方にいる）なら、動かさない。
 * - 前に見ていた位置があればそこ、無ければタブの帯のすぐ下。
 *
 * 帯が上に付く前の位置は覚えない。そこはタブの帯の下ではなく、ページの上の方だから。
 */
function switchedBuilderTab(state: PhoneState, tab: BuilderTab, sight: ScrollSight, reveal: boolean): PhoneState {
  if (tab === state.builderTab) return reveal ? { ...state, scroll: { kind: '確かめた結果へ' } } : state

  const { [state.builderTab]: _left, ...kept } = state.builderScroll
  const builderScroll = sight.stuck ? { ...kept, [state.builderTab]: sight.top } : kept
  const remembered = state.builderScroll[tab]
  const scroll: PhoneScroll | undefined = reveal
    ? { kind: '確かめた結果へ' }
    : !sight.stuck
      ? undefined
      : remembered === undefined
        ? { kind: 'タブの帯の下へ' }
        : { kind: '位置へ', top: remembered }

  return { ...state, builderTab: tab, builderScroll, scroll }
}

/** スクロールの置き直しを 1 度だけ渡す（渡したら消す）。 */
export function takeScroll(state: PhoneState): { readonly scroll: PhoneScroll | undefined; readonly state: PhoneState } {
  if (state.scroll === undefined) return { scroll: undefined, state }

  return { scroll: state.scroll, state: { ...state, scroll: undefined } }
}

function closedSheet(state: PhoneState): PhoneState {
  return { ...state, opener: undefined, pending: state.opener === undefined ? undefined : { kind: '元へ', opener: state.opener } }
}

/** どの画面を出しているか。出していない画面の状態は、次に開いたときに持ち越さない。 */
export interface ShownScreens {
  readonly lobby: boolean
  readonly deckList: boolean
  readonly editor: boolean
  readonly duel: boolean
}

/**
 * 出していない画面のスマートフォン向けの状態を、最初に戻す。部屋に入る・繋がりが切れる・デッキ一覧へ移るで
 * 画面を離れたあと、戻ったときにシートが開いたままになったり、前のデッキのタブが残ったりしない。
 * 変わらなければ同じ値を返す（呼ぶ側が変化を見分けられる）。
 */
export function settlePhone(state: PhoneState, shown: ShownScreens): PhoneState {
  const initial = initialPhone()
  let next = state
  if (!shown.lobby && (next.deckSheet || next.newsOpen || next.lobbyMode !== initial.lobbyMode)) {
    next = { ...next, deckSheet: false, newsOpen: false, lobbyMode: initial.lobbyMode }
  }
  if (!shown.deckList && next.listFilter) next = { ...next, listFilter: false }
  if (
    !shown.editor &&
    (next.sheetCard !== undefined ||
      next.builderTab !== initial.builderTab ||
      Object.keys(next.builderScroll).length > 0 ||
      next.scroll !== undefined ||
      next.builderFilter ||
      next.builderSettings)
  ) {
    next = {
      ...next,
      sheetCard: undefined,
      builderTab: initial.builderTab,
      builderScroll: initial.builderScroll,
      scroll: undefined,
      builderFilter: false,
      builderSettings: false,
    }
  }
  if (
    !shown.duel &&
    (next.duelSheet !== undefined || next.viewedCard !== undefined || next.areaSheet !== undefined || next.targetSheet !== undefined)
  ) {
    next = { ...next, duelSheet: undefined, viewedCard: undefined, areaSheet: undefined, areaSheetSent: false, targetSheet: undefined, targetSheetSent: false }
  }
  if (next !== state && !next.deckSheet && next.sheetCard === undefined && next.duelSheet === undefined) {
    next = { ...next, opener: undefined, pending: undefined }
  }

  return next
}

/** 手の置き直しを 1 度だけ渡す（渡したら消す）。 */
export function takePending(state: PhoneState): { readonly pending: PhonePending | undefined; readonly state: PhoneState } {
  if (state.pending === undefined) return { pending: undefined, state }

  return { pending: state.pending, state: { ...state, pending: undefined } }
}

/**
 * 幅が PC からスマートフォンへ戻った直後の状態。シートを開いたままだったなら、シートの中へ手を置き直す
 * （PC の幅の間に描き直されて、手はシートから離れている）。開いていなければ、そのまま返す。
 */
export function returnedToPhone(state: PhoneState): PhoneState {
  if (!state.deckSheet && state.sheetCard === undefined && state.duelSheet === undefined) return state

  return { ...state, pending: { kind: 'シートの中へ' } }
}

/** 呼ぶ側が描く側へ渡す窓口。PC の幅の間は渡さない（`isPhoneWidth`）。 */
export interface PhoneControl {
  readonly state: PhoneState
  readonly send: (action: PhoneAction) => void
  /**
   * 描き直さずに状態だけ進める。描いている最中に、層が開いたことを受けるためのもの
   * （そこで描き直すと、描き直しが終わらない）。
   */
  readonly settle: (action: PhoneAction) => void
}

/**
 * タブの並びの中で、矢印・Home・End で移る先。移らないキーなら `undefined`。端からは一周する。
 * 横に並べたタブなので、左右の矢印だけを見る。
 */
export function tabAfterKey<T>(tabs: readonly T[], current: T, key: string): T | undefined {
  const at = tabs.indexOf(current)
  if (at < 0 || tabs.length === 0) return undefined
  switch (key) {
    case 'ArrowRight':
      return tabs[(at + 1) % tabs.length]
    case 'ArrowLeft':
      return tabs[(at - 1 + tabs.length) % tabs.length]
    case 'Home':
      return tabs[0]
    case 'End':
      return tabs[tabs.length - 1]
    default:
      return undefined
  }
}

/**
 * 畳んでいても、いまの形式とリストが分かるようにする、デッキの設定の開閉のボタンの見出し。
 * 選んでいなければ、選ぶところ（`rules-picker.tsx` の `RulesPicker`）が先頭を選んだ形で表示するのと同じものを言う。
 */
export function rulesSummaryOf(
  formats: readonly string[],
  format: string | undefined,
  lists: readonly { readonly id: string; readonly name: string }[],
  restriction: { readonly kind: '制限なし' } | { readonly kind: '禁止／制限リスト'; readonly id: string } | undefined,
): string {
  const first = lists[0]?.name ?? '制限なし'
  const list =
    restriction === undefined
      ? first
      : restriction.kind === '制限なし'
        ? '制限なし'
        : (lists.find((each) => each.id === restriction.id)?.name ?? first)

  return `${format ?? formats[0] ?? ''}・${list}`
}

/** タブの要素の `id`。タブが表示する中身は `aria-labelledby` でこれを指す。 */
export const phoneTabId = (name: string, value: string): string => `phone-tab-${name}-${value}`
/** タブが表示する中身の `id`。1 つのタブが複数の塊を表示するので、`at` で塊を分ける。 */
export const phonePanelId = (name: string, value: string, at: number): string => `phone-panel-${name}-${value}-${at}`

/** シートを開いた押せるものに付ける印（`data-phone-opener`）。閉じたとき、手をここへ戻す。 */
export const PHONE_OPENER = 'phoneOpener'
/** 開いているシートに付ける印（`data-phone-sheet`）。手を中へ移す先と、外を止めるときの基点になる。 */
export const PHONE_SHEET = 'phoneSheet'
/** `dataset` の名前（camelCase）を、属性の名前にする。 */
export const dataAttributeNameOf = (name: string): string => `data-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`
/** シートの外を暗くした背面の class。外を止めても、押して閉じられるよう残す。 */
export const PHONE_BACKDROP = 'phone-backdrop'

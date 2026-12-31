import { areaPointerStore } from './area-highlight.js'
import type { AreaPointerStore } from './area-highlight.js'
import { MAX_ATTEMPTS, connect, connectingLink } from './connection.js'
import type { Connection, Link } from './connection.js'
import { NOT_SIGNED_IN, indexOfSquare } from '@revolution/engine'
import type {
  CardId,
  ChoiceAnswer,
  DeckId,
  DuelFormat,
  OpponentKind,
  Player,
  RecipeKey,
  RecipeListOrder,
  RestrictionChoice,
  RoomCode,
  Square,
  WirePerspective,
  WireRoomRules,
  WireShare,
} from '@revolution/engine'
import {
  applyToBuilder,
  autoLabelsOf,
  cardDetailOf,
  checkView,
  choosableDecks,
  closedBuilder,
  confirmView,
  deckColorChoices,
  deckLabelChoices,
  deckRefusal,
  deckRows,
  draftOf,
  draftToSave,
  duplicatedDeckName,
  filterOwnedDeckRows,
  hasUnsavedChanges,
  hasUnusableCards,
  isCpuChoosable,
  joinRefusal,
  judgedRulesOf,
  judgedRulesOfRoom,
  levelBreakdownOf,
  lobbyDecks,
  newDraft,
  ownedDeckRows,
  presetRows,
  poolRows,
  POOL_BATCH,
  seatableDecks,
  seatedChoice,
  sentChoice,
  startedEditing,
  starTotalOf,
  typeCountsOf,
  withCard,
  withoutCard,
} from './deck-builder.js'
import type { Builder, DeckDraft, LobbyDeck, PoolView } from './deck-builder.js'
import {
  abilityLabels,
  actionViews,
  automaticAction,
  choicePicking,
  choiceView,
  abilityListSource,
  isAbilityChoice,
  isEffectChoice,
  isMayChoice,
  isSeriesChoice,
  mayView,
  remainingOf,
  nextSeriesAnswer,
  shownTitleOf,
  offBoardCandidates,
  pickView,
  waitingGuideOf,
  showsChoicePicker,
  isBoardSeriesChoice,
  boardPicksBefore,
  withBoardPick,
} from './input-model.js'
import type { AimKind, PickSelection } from './input-model.js'
import { NOT_WAITING, WAITING, afterLinkChange, afterMessage, trySend } from './reply-wait.js'
import type { DuelMove, ReplyWait } from './reply-wait.js'
import { filterChoicesOf, filterPool } from './pool-filter.js'
import {
  closedRecipeUrlOf,
  myShareRows,
  recipeCardRows,
  recipeKeyFromPath,
  recipeSummaryRows,
  recipeUrlOf,
  rememberPendingRecipe,
  shareDraftOf,
  shareLinkOf,
  shareRowsOf,
} from './recipe.js'
import type { BoardPicking } from './board-picking.js'
import { ActionsPanel, ChoicePanel, LeaveRow, Line, ModeSwitch, PickPanel, WaitingForOverlayPanel } from './duel-controls.js'
import { AreaSheet, AskDialog, TargetSheet } from './duel-dialogs.js'
import type { AskHandlers } from './duel-dialogs.js'
import { DuelOverlay } from './duel-overlay.js'
import { ChoosePicker, ChooseZoneList, MayDialog, SeriesPicker, ShownPicker, ViewPile } from './duel-pickers.js'
import type { ChoosePickerHandlers, PhoneListOptions } from './duel-pickers.js'
import { DuelScreen } from './duel-screen.js'
import type { ListZone } from './duel-board.js'
import type { PeekProps } from './duel-side.js'
import { ReplyEpochContext } from './picker.js'
import { applyMessage, connecting, roomOf, screenPreferencesOf, sessionAfterLinkChange } from './session.js'
import type { ScreenPreferences, Session } from './session.js'
import {
  DECKS_PER_PAGE,
  boardView,
  lobbyView,
  openGroupsWithin,
  opponentName,
  pagedOf,
  priorityReason,
  roomListView,
  shownCardViewsIn,
  visibleCardViewsIn,
  zoneOf,
} from './view-model.js'
import type { HandRefusal, RoomTab } from './view-model.js'
import { NO_TIMELINE, animationAt, awaitChoice, isInBattle, latestBoardOf, receiveBoards, skipAnimations, withoutPendingReturn } from './animation-clock.js'
import type { AnimationFrame, AnimationTimeline } from './animation-clock.js'
import { isWaitingForOpponent, showsThinking, thinkingShowsAt, waitingSinceAfter } from './opponent-thinking.js'
import { closedByCancel, escapeTopLayer, focusBefore, identityOf, settleFocus, settleFocusAfterSkip } from './dialog-focus.js'
import { focusFirstPressable } from './board-keyboard.js'
import { PHONE_WIDTH_QUERY, initialPhone, isPhoneWidth, reducePhone, returnedToPhone, settlePhone, takePending, takeScroll } from './phone.js'
import type { PhoneControl, PhonePending, PhoneScroll, PhoneState } from './phone.js'
import { createNoticesFeed } from './notices-view.js'
import type { NoticesAction, NoticesPending, NoticesState } from './notices-view.js'
import { settlePhoneScroll } from './phone-scroll.js'
import { createActMotion } from './act-motion.js'
import { createBandMotion } from './band-motion.js'
import { createBattleMotion } from './battle-motion.js'
import { picksOnBoard } from './battle-stage.js'
import { createDrawMotion } from './draw-motion.js'
import { settlePhoneBoard, watchControls } from './phone-board.js'
import { areaSheetOf, forgetPointerWhenSheetClosed, tapOfSquare } from './phone-area.js'
import { tapOfCard, targetSheetOf } from './phone-target.js'
import { peekAimOf } from './phone-peek.js'
import { wireFingerOnHand } from './phone-touch.js'
import { settlePhoneFocus } from './phone-focus.js'
import { openPayList, settlePayState } from './pay-list.js'
import type { PayEvent, PayState } from './pay-list.js'
import { BUILD_FAILED, removeScreen, showScreen } from './screen-root.js'
import { ConfirmDialog, ShareDialog } from './building-dialogs.js'
import type { ShareDialogHandlers } from './building-dialogs.js'
import { DeckEditor } from './deck-editor.js'
import type { DeckEditorHandlers, DeckEditorProps } from './deck-editor.js'
import { DeckList } from './deck-list.js'
import type { DeckListHandlers } from './deck-list.js'
import { MyShareList, RecipeList, RecipeNotice, RecipeScreen } from './recipe-screens.js'
import type { MyShareHandlers, RecipeListHandlers, RecipeViewHandlers } from './recipe-screens.js'
import { Fragment, h } from 'preact'
import type { ComponentChild } from 'preact'
import { AwaitingScreen } from './awaiting-screen.js'
import { LobbyScreen } from './lobby-screen.js'
import type { ChosenRules, LobbyScreenProps } from './lobby-screen.js'
import { DuelSettingsWindow, type LobbySettingsControl, type SettingChoice, type SettingsControl } from './settings-window.js'
import { NamingScreen } from './naming-screen.js'
import type { NamingScreenProps } from './naming-screen.js'
import { StatusLine } from './status-line.js'

/**
 * クライアントの起動点。
 *
 * 受け取った盤面を描き、選んだものを送るだけで、対戦のルールの判断は持たない（ADR-0010）。
 * 行える手はサーバが盤面と一緒に送る。ロビーでのデッキの判定は、その範囲の外である（ADR-0029）。
 *
 * 4 つに分けている。届いたものを畳む純粋な関数（`session.ts`）、それを画面に出す値にする
 * 純粋な関数（`view-model.ts`）、DOM にするところ（画面の部品）、そしてソケットを張って
 * この 3 つを繋ぐところ（ここ）である。テストがあるのは前の 2 つまでで、DOM を触る層は
 * 薄く保っている。
 */

export interface MountOptions {
  /** サーバの WebSocket の URL。 */
  readonly url: string
  /** 誰であるかを名乗る合言葉（ADR-0009）。 */
  readonly participant: string
  /**
   * 直に入る部屋の合言葉。指していなければロビーから始める（#175）。
   *
   * 合言葉を知っている相手と待ち合わせる時だけ要る。ふだんはロビーで部屋を作るか選ぶので、
   * 打つ前に決めておくものは何も無い。
   */
  readonly room?: RoomCode
  /**
   * 直に開くレシピの鍵（ADR-0022）。`/recipe/<鍵>` を開いた時に、`main.ts` がここへ渡す。
   *
   * 指していなければ、ふだんどおりロビーから始める。ログインしている人にしか開けない
   * ——ログインを持たない立て方や、まだ名前を決めていない間は、開けない理由を出す。
   */
  readonly recipe?: RecipeKey
  /**
   * ログインを始める先（ADR-0019、`server` の `sign-in.ts`）。
   *
   * ログインしているかどうかを画面は判断しない。 繋ぎに行き、サーバが「ログインしていない」
   * と返したらここへ送るだけである。何を行えるかを決めるのはサーバである（ADR-0010）。
   */
  readonly signInUrl: string
}

/** ログインへ一度送ったことを覚えておく先の名前。 */
const SIGN_IN_TRIED = 'revolution.signInTried'

/**
 * ログインへ送る。同じタブでは一度だけ。 送ったなら `true`。
 *
 * 繰り返しを止めるためにある。ログインは通ったのに Cookie が握手に付いてこない場合
 * （同じ登録可能ドメインの下に無い、`SameSite` に弾かれる、ADR-0019）、送り続けると画面と
 * Google の間を往復し続け、何が悪いのかが読めないまま止まる。 一度で止めれば、断られた
 * 理由がそのまま画面に出る。
 *
 * 覚えられないブラウザでは繰り返しを防げないが、それでも送る。送らなければログインできない
 * のに対し、繰り返しはタブを閉じれば止まる。
 */
function goToSignIn(url: string): boolean {
  try {
    if (sessionStorage.getItem(SIGN_IN_TRIED) !== null) return false

    sessionStorage.setItem(SIGN_IN_TRIED, '送った')
  } catch {
    // 覚えられなかった。送るほうを採る。
  }

  location.assign(url)
  return true
}

/** 送ったことを忘れる。次にログインが要る場面では、また送れるようにするため。 */
function forgetSignIn(): void {
  try {
    sessionStorage.removeItem(SIGN_IN_TRIED)
  } catch {
    // 覚えていないなら忘れることも要らない。
  }
}

/**
 * 盤面より前の様子を 1 行で。
 *
 * 繋がっていない間は、サーバから届いたものより先にそれを出す。何回目かまで出すのは、
 * 止まって見える時間に、待てば戻るのか戻らないのかが分かるようにするためである（ADR-0016）。
 */
function statusOf(session: Session, link: Link): string | undefined {
  switch (link.kind) {
    case '諦めた':
      return '繋がりませんでした。ページを再読み込みしてください'
    case '繋ごうとしている':
      return link.attempt === 0
        ? '繋いでいます'
        : `繋がりが切れました。繋ぎ直しています（${link.attempt}/${MAX_ATTEMPTS} 回目）`
    case '繋がっている':
      break
  }

  switch (session.stage.kind) {
    case '繋いでいる':
      return '待っています'
    case '名前を決める':
      // 名前を決定するところが自分で全部を表示する（`naming-screen.tsx`）ので、上に追加する 1 行は要らない。
      return undefined
    case 'ロビー':
      // ロビーは自分で全部を表示する（`lobby-screen.tsx`）ので、上に追加する 1 行は要らない。
      return undefined
    case '相手を待っている':
      // 待っている画面が見出しを自分で表示する（`awaiting-screen.tsx`）ので、上に追加する 1 行は要らない。
      return undefined
    case '打っている':
      return session.stage.board === undefined ? '盤面を待っています' : undefined
  }
}

/**
 * 操作のしかた（#94）。
 *
 * ボタンの並びは一覧性があり、それはそれで分かりやすい。クリックは盤面と手を目で往復せずに
 * 済む。どちらがよいかは場面によるので、切り替えられるようにしている。
 */
type PickMode = 'クリック' | 'ボタン'

/** いま盤面をどう操作しているか。`selection` が選びかけ。 */
interface Picking {
  readonly mode: PickMode
  /** 選びかけ（カード・山札・聞いて選び終えた手）。何も選んでいなければ空。 */
  readonly selection: PickSelection
  readonly onAim: (aim: AimKind) => void
  /** 「決意」を使用できるスクエアを押した。使用するかを聞く（ADR-0087）。 */
  readonly onAskDetermination: (square: Square) => void
  readonly onCard: (card: CardId) => void
  /** 山札を押した（#249）。もう一度押したら外す。 */
  readonly onDeck: () => void
  /** 選びかけを捨てる。手を送る時に呼ぶ。描き直さない（届く盤面が描き直す）。 */
  readonly onCancel: () => void
  /**
   * 選びかけを外して描き直す（#249）。「カードの選択をやめる」・押せるもの以外を押す・Esc の
   * 共通の出口。何も送らない。
   */
  readonly onDeselect: () => void
  readonly onMode: (mode: PickMode) => void
}

/**
 * 対戦画面だけで使う、盤面をまたぐ選び方（ADR-0027）。カードの一覧の開閉と、「選ぶ」一覧での
 * 選びかけを持つ。盤面をクリックして操作する `Picking` とは別に持つ——一覧は行える手が
 * 何であっても（クリック・ボタンのどちらの操作のしかたでも）出るので、その状態を混ぜない。
 */
interface DuelInteraction {
  /**
   * 相手を待っている間の「考え中」を表示するか（対戦画面の仕様書の「相手を待っている間」）。待ち始めて、演出に追いついて
   * から 0.5 秒たった時に真になる（`opponent-thinking.ts`）。
   */
  readonly opponentThinking: boolean
  /**
   * 操作ログで開いている、まとめの行のまとまり（対戦画面の仕様書の「操作ログの効果の行」）。まとめの行のログでの位置で
   * 覚えるので、描き直しや新しい行の追加・入り直しをまたいで残る。ロビーに戻ると忘れる。
   */
  readonly logOpen: ReadonlySet<number>
  readonly onToggleLogGroup: (key: number) => void
  /**
   * 開いている一覧（捨札・リムーブの中身を見る。スマートフォンでは、エネルギー・スマッシュの中身も）。
   * 無ければ何も開いていない。
   */
  readonly viewingPile: { readonly player: Player; readonly zone: ListZone } | undefined
  readonly onOpenPile: (player: Player, zone: ListZone) => void
  readonly onClosePile: () => void
  /**
   * 一覧で最後に押したカード（スマートフォン、ADR-0034）。上の段に詳細を出す。まだ押していなければ
   * `undefined`。`redraw` が偽なら覚えるだけで描き直さない（押すことが描き直しになる一覧）。
   */
  readonly listShown: CardId | undefined
  readonly onListShow: (card: CardId, redraw: boolean) => void
  /**
   * 開いている、コストを払う一覧（スマートフォン、ADR-0034）。払うカードが無いゾーンの一覧は見るだけで、ここは
   * 空になる。答えたあとの盤面でいったん閉じ、選択が続けば開き直す（`pay-list.ts`）。
   */
  readonly payState: PayState | undefined
  /** 払う答えを 1 枚分送った。描き直さない（届く返事が描き直す）。 */
  readonly onPayAnswered: () => void
  /** 行動をやめる答えを送った。描き直さない。 */
  readonly onPayCancelled: () => void
  /** 「選ぶ」一覧で選びかけている候補の番号。まだ無ければ `undefined`。 */
  readonly pickerPicked: number | undefined
  readonly onPickerPick: (index: number | undefined) => void
  /** 答えて（選ばない・これに決める・戻る・取り消す）次の状況に移る。選びかけを捨てる。 */
  readonly onPickerAnswered: () => void
  /** 「設定」のボタンと設定の窓（ADR-0087）。繋がっていて、決着が届いていない間だけ渡す。 */
  readonly settings: SettingsControl | undefined
  /** 「決意」を使用するかを聞くか（ADR-0087）。 */
  readonly confirmDetermination: boolean
  /** 開いている設定の窓の、開いた単位を見分ける元。開いていなければ `undefined`。 */
  readonly settingsOpened: object | undefined
  /** 盤面のユニットを何枚か続けて選ぶ間（ADR-0088）に、この画面から答えを送ったユニット（選んだ順）。 */
  readonly boardPicks: readonly CardId[]
  /** 盤面のユニットを 1 枚分送った。描き直さない（届く返事が描き直す）。 */
  readonly onBoardPicked: (picked: readonly CardId[]) => void
  /** N 枚をまとめて選ぶ一覧（ADR-0052）で、印を付けているカード。 */
  readonly seriesMarks: readonly CardId[]
  /** 印を付けた残りを、続きの選択で人の操作なしに送っている間か。 */
  readonly seriesSending: boolean
  /** 印を付ける・外す。`limit` は N 枚で、それ以上は付けない。 */
  readonly onSeriesToggle: (card: CardId, limit: number) => void
  /** 1 枚目の答えを送る。印を付けた残りを、続きの選択が届くたびに送る分として覚える。 */
  readonly onSeriesAnswered: (rest: readonly CardId[]) => void
  /**
   * エリアを選んでいる間の、カーソルとフォーカスのあるスクエアの覚え先（`area-highlight.ts`）。描き直しを
   * またいで持つ。エリアの候補が無い描き直しでは捨てる（`duelOf`）。
   */
  readonly areaPointer: AreaPointerStore
  /**
   * 手を送って、返事を待っている間か（#253、`reply-wait.ts`）。描き直しをまたいで持つ。待っている間は、
   * 操作パネルのボタンを薄くし（`duel-controls.tsx`）、盤面の行き先を光らせず、ダイアログ・一覧は送ったあとの
   * 止めた形で作る。
   */
  readonly awaitingReply: boolean
  /**
   * 手を送って待っていた返事が届いた回数（`reply-wait.ts`）。層が押した時に覚えた止めは、これが変更された時に解く
   * （`picker.tsx` の `useSenderLock`）。
   */
  readonly replyEpoch: number
  /**
   * 対戦の手を送る（#253）。返事を待っている間は送らずに `false` を返す（空振り）。送ったら `true`。
   *
   * `redrawNow` が真なら、送ったあとすぐ描き直して、パネルのボタンを薄くする。ダイアログ・一覧から送る時は
   * 偽にする。そちらは押した時点で自分を止めて「通信中…」を表示しており、描き直すと選びかけを捨てた状態で
   * 作り直して閉じてしまう。
   */
  readonly move: (message: DuelMove, redrawNow: boolean) => boolean
  /** 流れている演出をその場で飛ばす（CPU とのデュエルだけ。ADR-0083）。飛ばせない時は何もしない。 */
  readonly onSkipAnimation: () => void
  /**
   * 「盤面を見る」で、バトルのスクエアの拡大をやめているか（クリックモードでバトル中に手を選ぶ時、対戦画面の仕様書の
   * 「バトル」）。行える手が入れ替わる時（盤面・選んでほしいが届いた時）に、拡大に戻す。
   */
  readonly battleAway: boolean
  readonly onLookAtBoard: () => void
  readonly onReturnToBattle: () => void
  /** バトル中に盤面のカードかスクエアを選ぶ選択に答えた。続きの盤面を、拡大をやめたまま見せる。 */
  readonly onAnsweredAside: () => void
  /** 描いた画面で、画面の側の操作で拡大をやめているか。描いた後に、拡大した枠を塗るのに使う（`battle-motion.ts`）。 */
  readonly onBattleAway: (away: boolean) => void
}

/**
 * ロビーで押せるものと、打ち込みかけている部屋の名前（#175）。
 *
 * 打ち込みかけた名前をここに持つのは、ロビーを離れて（デッキ一覧を開く、切断する）戻ると、入力欄が
 * 作成し直されるためである。
 */
interface Lobby {
  readonly name: string
  /**
   * 選んでいるデッキ（ADR-0021）。まだ選んでいなければ `undefined`。
   *
   * 名前と同じ理由でここに持つ。送る時にも、ここの値を取得する。
   */
  readonly deck: DeckId | undefined
  /** CPU の席に座らせるものとして選んでいるデッキ（#195）。`deck` と同じ理由でここに持つ。 */
  readonly cpuDeck: DeckId | undefined
  /** 作る部屋のルールとして選んでいるもの（ADR-0021）。デッキと同じ理由でここに持つ。 */
  readonly rules: ChosenRules
  /** 使用するデッキのページ（0 から）。描き直しても動かないよう、ここに持つ。 */
  readonly deckPage: number
  /** 「…」のメニューを開いているデッキ。 */
  readonly menu: DeckId | undefined
  /** 対戦部屋一覧のタブ・探す文字・ページ。 */
  readonly roomTab: RoomTab
  readonly roomQuery: string
  readonly roomPage: number
  /** 右の列のお知らせ（ADR-0045）。取れた結果・開いている窓・手の置き直し。 */
  readonly notices: NoticesState
  readonly noticesPending: NoticesPending | undefined
  readonly onNotices: (action: NoticesAction) => void
  readonly onDeckPage: (page: number) => void
  readonly onMenu: (deck: DeckId | undefined) => void
  readonly onRoomTab: (tab: RoomTab) => void
  readonly onRoomQuery: (query: string) => void
  readonly onRoomPage: (page: number) => void
  readonly onName: (name: string) => void
  readonly onDeck: (deck: DeckId) => void
  readonly onCpuDeck: (deck: DeckId) => void
  readonly onFormat: (format: DuelFormat) => void
  readonly onRestriction: (restriction: RestrictionChoice) => void
  readonly onCreate: (name: string, against: OpponentKind) => void
  readonly onJoin: (code: RoomCode) => void
  /** 部屋を出てロビーに戻る。断るのはサーバである（`server` の `room.ts` の `canLeave`）。 */
  readonly onLeave: () => void
  /** 設定の窓（ADR-0087）。 */
  readonly settings: LobbySettingsControl
}

/**
 * 表示名を決めるところで押せるものと、打ち込みかけている名前（ADR-0020）。
 *
 * 打ち込みかけをここに持つのは、部屋の名前と同じ理由である（`Lobby`）。繋ぎ直しの間はこの画面を
 * 表示しないので、入力欄に置いたままにすると消える。
 */
interface Naming {
  readonly draft: string
  readonly onDraft: (value: string) => void
  readonly onDecide: (name: string) => void
  /** 断りの返事が届いて、まだ描き直していないか。呼ぶと下ろす。 */
  readonly takeRefusalArrived: () => boolean
}

/**
 * デッキを組むところの状態と、押せるもの（#193）。
 *
 * `checking` は、いまの組みかけへの確かめた結果をまだ待っているか（`deck-builder.ts` の `checkView`）。
 */
interface DeckBuilding {
  readonly builder: Builder
  readonly checking: boolean
  readonly list: DeckListHandlers
  readonly editor: DeckEditorHandlers
  /** 尋ねていること（`Builder.confirming`）への答え。 */
  readonly confirm: { readonly onConfirm: () => void; readonly onCancel: () => void }
  /** ロビーから開く。組めない立て方では `undefined`。 */
  readonly onBuild: (() => void) | undefined
  /** 共有するダイアログで押せるもの（ADR-0022）。尋ねていなければ `undefined`。 */
  readonly sharing: ShareDialogHandlers | undefined
  readonly myShares: MyShareHandlers
  readonly recipeList: RecipeListHandlers
  readonly recipeView: RecipeViewHandlers
}

/**
 * 払う一覧を開いた直後に、押した方のゾーンの見出しが見える位置へ送る（ADR-0034）。片方のゾーンしか無ければ
 * 動かない。描いたあとに呼ぶ。
 */
function revealPayZone(root: HTMLElement, zone: ListZone): void {
  const sections = [...root.querySelectorAll<HTMLElement>('.picker__section')]
  sections.find((each) => each.dataset.zone === zone)?.scrollIntoView({ block: 'start' })
}

/**
 * 選び直した CPU のデッキのサムネイルが見えるところまで、列を横に送る（ADR-0029）。見えていれば動かさない。
 *
 * 描き直したあとに呼ぶ。
 * ページ全体や縦の位置は動かさないので、`scrollIntoView` ではなく、列の `scrollLeft` だけを動かす。
 */
function revealPickedCpuDeck(root: HTMLElement): void {
  const strip = root.querySelector<HTMLElement>('.lobby__thumbs')
  const thumb = strip?.querySelector<HTMLElement>('[aria-checked="true"]')
  if (strip === null || strip === undefined || thumb === null || thumb === undefined) return

  const area = strip.getBoundingClientRect()
  const at = thumb.getBoundingClientRect()
  if (at.left < area.left) strip.scrollLeft -= area.left - at.left
  else if (at.right > area.right) strip.scrollLeft += at.right - area.right
}

/**
 * ロビーを表示するか。組むところ・レシピを開いている間や、繋がっていない間は表示しない。
 * 部品へ渡す値を組み立てるところ（`lobbyPropsOf`）と、ロビーの見え方の状態を整えるところが、同じ判定を参照する。
 */
function lobbyIsShown(session: Session, link: Link, builder: Builder): boolean {
  const stage = session.stage
  const connected = link.kind === '繋がっている'
  const loaded = session.pool !== undefined && session.ownedDecks !== undefined
  const builderOpen = stage.kind === 'ロビー' && connected && builder.screen !== '閉じている' && loaded
  // `/recipe/<鍵>` を直に開いたが、ログインを持たない立て方だった（ADR-0022）。
  const viewingRecipeWithoutLogin = stage.kind === 'ロビー' && connected && builder.screen === 'レシピ' && session.pool === undefined

  return stage.kind === 'ロビー' && connected && !builderOpen && !viewingRecipeWithoutLogin
}

/**
 * 共有した本人に渡すリンク（ADR-0022、#197）。
 *
 * `共有した` は共有した本人にだけ届く返事で、サーバが必ず公開の鍵を添える
 * （`server` の `wireShareOf` の `ownerFacing`）。届かないのは通信の形が壊れている場合だけ
 * なので、投げて気付けるようにする（`recipe.ts` の `myShareRows` と同じ考え方）。
 */
function ownShareLinkOf(share: WireShare): string {
  if (share.key === undefined) throw new Error('自分の共有に公開の鍵がありません')

  return shareLinkOf(location.origin, share.key)
}

/**
 * デッキを組む画面の部品（`deck-editor.tsx`）に渡すもの。表示しない時は `undefined`。
 *
 * この画面は部品が描き、画面の根（`screen-root.tsx`）が表示する（ADR-0078）。
 */
function deckEditorPropsOf(session: Session, link: Link, building: DeckBuilding, phone: PhoneControl | undefined): DeckEditorProps | undefined {
  const stage = session.stage
  const { builder } = building
  const pool = session.pool
  const owned = session.ownedDecks
  // ロビーを離れたら表示しないが、組みかけは覚えたままにする。
  if (stage.kind !== 'ロビー' || link.kind !== '繋がっている' || pool === undefined || owned === undefined) return undefined
  if (builder.screen !== 'デッキを組む' || builder.draft === undefined) return undefined

  const draft = builder.draft

  return {
    view: {
      name: draft.name,
      editingName: builder.editingName,
      description: draft.description,
      count: draft.cards.length,
      unsaved: hasUnsavedChanges(draft, owned),
      saved: draft.deck !== undefined,
      savable: builder.waiting.kind === '無し' && !hasUnusableCards(pool, draft),
      check: checkView(draft, building.checking, session.checked, pool),
      // 絞り込むのはプールの一覧だけである。デッキに入っているカードは、条件に合わなくても表示する。
      pool: poolRows(filterPool(pool, builder.filter), draft),
      poolTotal: pool.length,
      poolView: builder.poolView,
      poolShown: builder.poolShown,
      filter: builder.filter,
      filterChoices: filterChoicesOf(pool, session.makers, session.workReadings),
      filterOpen: builder.filterOpen,
      openFolds: builder.openFilterFolds,
      detailOpen: builder.detailOpen,
      deck: deckRows(pool, draft),
      detail: (key) => cardDetailOf(pool, key, phone !== undefined, session.makers),
      pinned: builder.pinned,
      restrictions: stage.restrictions,
      rules: builder.rules,
      refusal: builder.refusal,
      labels: autoLabelsOf(pool, draft, undefined),
      levelBars: levelBreakdownOf(pool, draft),
      typeCounts: typeCountsOf(pool, draft),
      starTotal: starTotalOf(pool, draft),
      modal: builder.modal,
      phone,
    },
    handlers: building.editor,
    makerCatalog: session.makers ?? {},
    expansionCodes: session.expansionCodes ?? {},
  }
}

/**
 * デッキ構築の画面のうち、組むところの外（一覧・自分の共有・レシピの一覧・レシピ）の部品。表示しない時は `undefined`。
 */
function buildingListViewOf(session: Session, link: Link, building: DeckBuilding, phone: PhoneControl | undefined): ComponentChild {
  const stage = session.stage
  const { builder } = building
  const pool = session.pool
  const owned = session.ownedDecks
  const connected = link.kind === '繋がっている'
  // `/recipe/<鍵>` を直に開いたが、ログインを持たない立て方だった（ADR-0022）。プールが届かないので、識別子から
  // 名前を取得できない。
  if (stage.kind === 'ロビー' && connected && builder.screen === 'レシピ' && pool === undefined) {
    return h(RecipeNotice, {
      message: 'ログインしていないと開けません',
      leave: { label: 'ロビーに戻る', onLeave: building.recipeView.onClose },
    })
  }
  // ロビーを離れたら表示しないが、組みかけは覚えたままにする。
  if (stage.kind !== 'ロビー' || !connected || pool === undefined || owned === undefined) return undefined

  switch (builder.screen) {
    case 'デッキを選ぶ': {
      const allRows = ownedDeckRows(pool, owned)
      return h(DeckList, {
        view: {
          decks: filterOwnedDeckRows(allRows, builder.deckSearch, builder.deckColorFilter, builder.deckLabelFilter),
          total: allRows.length,
          allColors: deckColorChoices(allRows),
          allLabels: deckLabelChoices(allRows),
          search: builder.deckSearch,
          colorFilter: builder.deckColorFilter,
          labelFilter: builder.deckLabelFilter,
          presets: presetRows(pool, stage.presets),
          waiting: builder.waiting.kind !== '無し',
          refusal: builder.refusal,
          phone,
        },
        handlers: building.list,
        makerCatalog: session.makers ?? {},
      })
    }
    // 自分が出した共有を並べるところ（ADR-0022）。繋いだ時から届いているので、尋ね直さない。
    case '自分の共有':
      return h(MyShareList, {
        rows: myShareRows(session.myShares ?? []),
        refusalCount: builder.refusalCount,
        linkOf: (key) => shareLinkOf(location.origin, key),
        handlers: building.myShares,
      })
    // 「一覧に載せる」共有があるレシピの一覧（ADR-0022）。届くまでは読み込み中を表示する。
    case 'レシピの一覧': {
      const list = session.recipeList
      if (list === undefined) return h(RecipeNotice, { message: '読み込んでいます' })
      return h(RecipeList, { rows: recipeSummaryRows(list.recipes), order: list.order, handlers: building.recipeList })
    }
    // レシピの画面（ADR-0022、`/recipe/<鍵>`）。
    case 'レシピ': {
      const view = session.recipeView
      const leave = { label: 'デッキの一覧に戻る', onLeave: building.recipeView.onClose }
      if (builder.viewingRecipeLoading || view === undefined) return h(RecipeNotice, { message: '読み込んでいます', leave })
      // 鍵を知らない場合と、共有が 1 つも残っていない場合の両方がここに来る（ADR-0022）。
      if (view.recipe === undefined) return h(RecipeNotice, { message: 'このレシピは開けません', leave })
      return h(RecipeScreen, {
        cards: recipeCardRows(pool, view.recipe.cards),
        shares: shareRowsOf(view.recipe),
        copying: builder.waiting.kind !== '無し',
        handlers: building.recipeView,
      })
    }
    default:
      return undefined
  }
}

/**
 * デッキ構築のダイアログ（確認・共有）。ロビーのデッキの「…」からも開く（ADR-0029）ので、組むところが開いていなくても、
 * ロビーにいて組める立て方なら表示する。表示しないダイアログは `undefined` にして、並びの位置を保つ。
 */
function buildingDialogsOf(session: Session, link: Link, building: DeckBuilding): readonly [ComponentChild, ComponentChild] {
  const stage = session.stage
  const { builder } = building
  if (stage.kind !== 'ロビー' || link.kind !== '繋がっている' || session.pool === undefined || session.ownedDecks === undefined) {
    return [undefined, undefined]
  }

  // 尋ねている間は、組むところの上に重ねる。ブラウザの確認ダイアログは使わない（`ConfirmDialog`）。別の問いに
  // 替わった時は、やめる側へフォーカスを移し直すように、問いの文を `key` にする。
  const confirm =
    builder.confirming === undefined
      ? undefined
      : h(ConfirmDialog, {
          key: confirmView(builder.confirming).message,
          view: confirmView(builder.confirming),
          onConfirm: building.confirm.onConfirm,
          onCancel: building.confirm.onCancel,
        })

  // 共有するダイアログも、同じく画面の中に重ねる（ADR-0022）。
  const sharing = builder.sharing
  const share =
    sharing === undefined || building.sharing === undefined
      ? undefined
      : h(ShareDialog, {
          state: sharing,
          restrictions: stage.restrictions,
          link: sharing.kind === '共有した' ? ownShareLinkOf(sharing.share) : undefined,
          handlers: building.sharing,
        })

  return [confirm, share]
}

/** デッキ構築の画面と、その上に重ねるダイアログ。 */
function buildingViewOf(session: Session, link: Link, building: DeckBuilding, phone: PhoneControl | undefined): ComponentChild {
  const editor = deckEditorPropsOf(session, link, building, phone)
  const screen = editor === undefined ? buildingListViewOf(session, link, building, phone) : h(DeckEditor, editor)

  return h(Fragment, null, screen, ...buildingDialogsOf(session, link, building))
}

/**
 * 表示名を決定する画面の部品（`naming-screen.tsx`）に渡すもの。表示しない時は `undefined`。名前を決定するまで、
 * ほかへは進めない（ADR-0020）。ロビーと同じく、送れる間だけ表示する。
 */
function namingPropsOf(session: Session, link: Link, naming: Naming): NamingScreenProps | undefined {
  // 断りの返事は 1 度だけ使う。この画面を表示しない描き直しでも下ろし、後で表示した時に持ち越さない。
  const refused = naming.takeRefusalArrived()
  const stage = session.stage
  if (stage.kind !== '名前を決める' || link.kind !== '繋がっている') return undefined

  return { draft: naming.draft, reason: stage.reason, refused, handlers: { onDraft: naming.onDraft, onDecide: naming.onDecide } }
}

/** ロビーの部品（`lobby-screen.tsx`）に渡すもの。表示しない時は `undefined`。 */
function lobbyPropsOf(session: Session, link: Link, lobby: Lobby, building: DeckBuilding, phone: PhoneControl | undefined): LobbyScreenProps | undefined {
  const stage = session.stage
  const { builder } = building
  const pool = session.pool
  const owned = session.ownedDecks
  // ロビーは繋がっている間だけ表示する。作成する・入るは送らないと何も起きないので、押せる状態で表示しない。
  if (stage.kind !== 'ロビー' || !lobbyIsShown(session, link, builder)) return undefined

  // 席に着くのに選ぶのは自分のデッキである（ADR-0021、#194）。既製デッキはデッキを組む
  // ところでコピーしてから使う。デッキを持てない立て方でだけ、既製デッキがここに並ぶ。
  const seatable = seatableDecks(session.ownedDecks, stage.presets)
  // 選んでいるルールに合わないかは、CPU のデッキの選べる・選べないにだけ効く（ADR-0029、#243）。
  const judged = judgedRulesOf(lobby.rules, stage.restrictions)
  const shownDecks = lobbyDecks(pool, owned, stage.presets, judged)
  // 使用するデッキは、使えないカードが入っていなければ選べる。選べないものは選んだ状態にもしない。
  // 前に選んでいたデッキや、サーバが既定にしたデッキがそれなら、「デッキを選んでください」を表示する。
  const choosable = choosableDecks(seatable, shownDecks)
  const chosenDeck = seatedChoice(choosable, lobby.deck, stage.chosen)
  // 入れるかは、選んでいるデッキをその部屋のルールで判定する。部屋のルールが届いていない（古いサーバ）
  // なら判定しない。ロビーで選んでいるルールには左右されない。
  const refusalUnder = (rules: WireRoomRules): HandRefusal | undefined =>
    joinRefusal(shownDecks, chosenDeck, judgedRulesOfRoom(rules, stage.restrictions))
  return {
    view: {
      own: stage.own,
      rooms: lobbyView(stage.rooms, refusalUnder),
      name: lobby.name,
      decks: shownDecks,
      // 選んでいなければ、サーバが決定した既定を選んだ状態で表示する。どれを既定にするかを決定するのは
      // サーバである（ADR-0010）。前に選んだものが残っているかを判定するのもそちらで、ここは
      // もう無いデッキを選んだ状態にしないだけである。
      chosenDeck,
      // CPU の席に座らせるデッキも、選べるのは同じ棚である（#195）。
      chosenCpuDeck: seatedChoice(choosableDecks(seatable, shownDecks, isCpuChoosable), lobby.cpuDeck, stage.cpuChosen),
      restrictions: stage.restrictions,
      rules: lobby.rules,
      deckPage: lobby.deckPage,
      menu: lobby.menu,
      roomTab: lobby.roomTab,
      roomQuery: lobby.roomQuery,
      roomPage: lobby.roomPage,
      waiting: builder.waiting.kind !== '無し',
      phone,
      notices: { state: lobby.notices, pending: lobby.noticesPending, send: lobby.onNotices },
      settings: lobby.settings,
    },
    handlers: {
      onCreate: lobby.onCreate,
      onJoin: lobby.onJoin,
      onName: lobby.onName,
      onDeck: lobby.onDeck,
      onCpuDeck: lobby.onCpuDeck,
      onFormat: lobby.onFormat,
      onRestriction: lobby.onRestriction,
      onDeckPage: lobby.onDeckPage,
      onMenu: lobby.onMenu,
      onRoomTab: lobby.onRoomTab,
      onRoomQuery: lobby.onRoomQuery,
      onRoomPage: lobby.onRoomPage,
      ...(building.onBuild === undefined ? {} : { onBuild: building.onBuild }),
      // 「…」のメニューは、デッキ一覧の各デッキの操作と同じもの（ADR-0029）。組めない立て方では表示しない。
      ...(building.onBuild === undefined
        ? {}
        : {
            deckActions: {
              onOpen: building.list.onOpen,
              onDuplicate: building.list.onDuplicate,
              onShare: building.list.onShare,
              onDelete: building.list.onDelete,
            },
          }),
    },
    makerCatalog: session.makers ?? {},
  }
}

/**
 * 根の部品（`screen-root.tsx`、ADR-0078）に渡す画面ひととおり。状態の 1 行、名前を決定する画面、
 * デッキ構築の画面とそのダイアログ、ロビー、相手を待っている画面、対戦画面（と断られた理由の 1 行）の順に並べる。
 * ダイアログがロビーより前に来る順番と、状態の 1 行が対戦画面より前に来る順番は、この並びで保つ。
 * 表示しないものは `undefined` にして位置を変更しないので、前の画面が現れたり消えたりしても、後ろの要素は残る。
 * 部品へ渡す値の組み立てで投げたものは、根の部品ではなく、呼ぶ側の `redraw` の `catch` が受け止める。
 */
function screensOf(
  session: Session,
  link: Link,
  lobby: Lobby,
  naming: Naming,
  building: DeckBuilding,
  phone: PhoneControl | undefined,
  duel: ComponentChild,
): ComponentChild {
  const status = statusOf(session, link)
  const namingProps = namingPropsOf(session, link, naming)
  const lobbyProps = lobbyPropsOf(session, link, lobby, building, phone)
  // 待っている間は、やめて戻れる。相手が来ないまま閉じ込められない（#175）。
  const awaiting = session.stage.kind === '相手を待っている' && link.kind === '繋がっている'

  return h(
    Fragment,
    null,
    status === undefined ? undefined : h(StatusLine, { text: status }),
    namingProps === undefined ? undefined : h(NamingScreen, namingProps),
    buildingViewOf(session, link, building, phone),
    lobbyProps === undefined ? undefined : h(LobbyScreen, lobbyProps),
    awaiting ? h(AwaitingScreen, { onLeave: lobby.onLeave }) : undefined,
    duel,
  )
}

/**
 * 演出を飛ばすキー（`S`）か（ADR-0083）。Ctrl・Alt・⌘ と一緒に押した時は、ブラウザや OS の操作（Ctrl+S など）
 * なので取らない。Shift は、大文字を打つ時と同じ押し方なので取る。かな入力の途中で押した `S` も取らない。
 */
function isSkipKey(event: KeyboardEvent): boolean {
  return (event.key === 's' || event.key === 'S') && !event.ctrlKey && !event.altKey && !event.metaKey && !event.isComposing
}

/** 端末が動きを減らす設定か。描く環境に画面が無ければ（テスト）偽。 */
function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** 演出をその場で飛ばせるデュエルか。CPU とのデュエルだけ（ADR-0083）。 */
function animationsSkippable(session: Session): boolean {
  return session.stage.kind === '打っている' && session.stage.opponent.kind === 'CPU'
}

/**
 * 演出を表示しないデュエルか。CPU とのデュエルで、設定の「演出を表示しない」を有効にしている時（ADR-0083）。
 * 画面の好みが届く前は、既定の「表示する」で扱う。`saving` は保存を頼んで返事を待っている値で、あればこちらを
 * 使う。対戦中に切り替えた後の盤面は、保存への返事より先に届くことがある。
 */
function animationsHidden(session: Session, saving: ScreenPreferences | undefined): boolean {
  return animationsSkippable(session) && (saving ?? screenPreferencesOf(session)).skipAnimations
}

/**
 * 「決意」を使用するかを聞くか（ADR-0087）。画面の好みが届く接続では、届いた値（保存の返事を待つ間は
 * `saving`）を使う。古いサーバは項目を送らないので、聞かない。画面の好みが届かない接続（ログインを
 * 持たない立て方）では、接続の間だけ画面が覚えている `unsaved` を使う。
 */
function confirmsDetermination(session: Session, saving: ScreenPreferences | undefined, unsaved: boolean): boolean {
  if (session.screenPreferences === undefined) return unsaved
  return (saving ?? session.screenPreferences).confirmDetermination ?? false
}

/**
 * 表示している盤面。最後に届いた盤面に追いつくまでは演出の場面の盤面で、追いついたら最新の盤面
 * （ADR-0080）。見せ方に関わる判断（束・カードの詳細・ログの畳み方）は、こちらを参照する。
 */
function shownBoardOf(animation: AnimationFrame, latest: WirePerspective): WirePerspective {
  return animation.caughtUp ? latest : (animation.board ?? latest)
}

/**
 * 対戦画面（と、断られた理由の 1 行）を、いまの状態から組み立てる。
 *
 * 組み立てるのは部品に渡す値である。差分を当てるのは Preact で、要素は描き直しをまたいで残る。盤面も
 * 差分ではなくまるごと届く（`wire.ts`）が、画面の側で追いつかせるものは無く、同じ値なら何も書き換わらない。
 *
 * `animation` は、今の時刻に表示するもの（`animation-clock.ts` の `animationAt`）で、呼ぶ側（`mount`）が
 * 時計から計算して渡す。最後に届いた盤面に追いつくまでは、表示している盤面（`animation.board`）を描き、
 * 行える手も選択の問いも表示しない（ADR-0080）。
 *
 * 根の部品の組み立てとして呼ぶので、投げると根の部品が受け止める。
 */
function duelOf(
  session: Session,
  link: Link,
  animation: AnimationFrame,
  picking: Picking,
  lobby: Lobby,
  building: DeckBuilding,
  duel: DuelInteraction,
  phone: PhoneControl | undefined,
): ComponentChild {
  const makerCatalog = session.makers ?? {}

  // 繋がっていない間は打てない。送っても捨てられる（`connection.ts`）ので、押せる状態で表示しない。
  // 盤面は表示したままにする。見えているものは切れる前にサーバから届いたもので、読む分には
  // 正しい。繋ぎ直せばいまの盤面が届いて置き換わる（ADR-0016）。
  const connected = link.kind === '繋がっている'

  const stage = session.stage
  // 組むところを開いているか。断られた理由を、ここで表示するかを決定する。
  const { builder } = building
  const builderOpen =
    stage.kind === 'ロビー' && connected && builder.screen !== '閉じている' && session.pool !== undefined && session.ownedDecks !== undefined

  // 組むところは、断られた理由を自分で持って表示する（`Builder.refusal`）。二重に表示しない。
  const refusal =
    session.refusal !== undefined && !builderOpen ? h(Line, { key: 'refusal', className: 'refusal', text: `行えませんでした: ${session.refusal}` }) : undefined
  if (stage.kind !== '打っている' || stage.board === undefined) return refusal

  // 最後に届いた盤面に追いつくまでは、演出が表示している盤面を描く。行える手と選択は最後の盤面のもので、
  // 表示している盤面とは食い違うので、追いつくまでは無いものとして描く（ADR-0080）。見るだけの操作
  // （カードの詳細・束・操作ログ）は、表示している盤面の中身で行える。
  const animating = !animation.caughtUp
  const board = shownBoardOf(animation, stage.board)
  const liveChoice = animating ? undefined : stage.choice
  // 相手が選んでいるという知らせは、最新の盤面のものなので、追いついてから使う（ADR-0080）。
  const opponentChoosing = !animating && stage.opponentChoosing === true
  const opponentThinking = showsThinking({ due: duel.opponentThinking, connected, opponentConnected: stage.opponentConnected, awaitingReply: duel.awaitingReply })
  // スマートフォンでは、操作のしかたの切り替えを出さず、クリックモードで描く（ADR-0034）。切り替えた値
  // （`picking.mode`）は書き換えない。幅が PC に戻れば、その値で描く。
  const clickMode = phone !== undefined || picking.mode === 'クリック'
  // 演出の間は手を送れないので、盤面の上でも押せなくする。
  const clicking = connected && clickMode && !animating
  const view =
    clicking && liveChoice === undefined
      ? pickView(board, stage.actions, picking.selection, stage.passOutcome, opponentChoosing, duel.confirmDetermination)
      : undefined
  // 盤面に表示されている候補がどれかは、操作のしかた・繋がりとは関係なく決まる（#207）。
  // 一覧を表示するかどうか（`offBoard` 以下）はここから決定する。
  const structuralPicking = liveChoice !== undefined ? choicePicking(board, liveChoice) : undefined
  // バトル中に盤面のカードかスクエアを選ぶ選択の間は、拡大をやめて盤面全体を見せる。答えた後も、続きの盤面を
  // 見せ終えるまで拡大をやめたままにする（対戦画面の仕様書の「バトル」）。
  // 途中の盤面を省略した古いサーバの盤面は、拡大せず、これまでどおりの見え方にする。
  const inBattle = isInBattle(board) && !animation.battleUnstaged
  const boardAside = inBattle && structuralPicking !== undefined && picksOnBoard(board, structuralPicking)
  // クリックで選ぶのを待たれている間は、盤面に表示されている候補を盤面から押せるようにする（#94）。
  // 答えは番号のままで、押したところがどの番号かは `choicePicking` が持っている。
  const answering = clicking ? structuralPicking : undefined
  // 手を送って返事を待っている間（#253）。
  const awaiting = duel.awaitingReply
  // 選択に答える。盤面から押しても操作パネルのボタンで答えても（「選ばない」を含む）、送った後の処理を同じにする。
  // バトル中に盤面を選ぶ選択なら、続きの盤面を見せ終えるまで拡大をやめたままにする。
  const answerChoice = (answer: ChoiceAnswer, redrawNow: boolean): boolean => {
    const sent = duel.move({ kind: '選ぶ', answer }, redrawNow)
    if (sent && boardAside) duel.onAnsweredAside()
    // 盤面のユニットを何枚か続けて選ぶ間は、送ったユニットを覚えて、次の 1 枚を選ぶ間も「選んでいる」見た目にする。
    if (sent && typeof answer === 'number' && liveChoice !== undefined && isBoardSeriesChoice(board, liveChoice)) {
      duel.onBoardPicked(withBoardPick(duel.boardPicks, liveChoice, answer))
    }
    return sent
  }
  const chosen = liveChoice !== undefined && isBoardSeriesChoice(board, liveChoice) ? boardPicksBefore(duel.boardPicks, liveChoice) : []
  // 盤面から答える。払う一覧からは描き直さずに送る（一覧が自分で止めて「通信中…」を表示する）。
  const answer = (found: number | undefined, redrawNow = true): boolean => (found === undefined ? false : answerChoice(found, redrawNow))
  // 答えを待っている間は、選んだ行をログに表示しない（戻すと消えるため。`view-model.ts` の `foldedInstructions`）。
  // 演出の間でも、最新の盤面を表示している（最後の場面が流れている）なら、届いた選択に合わせて畳む。
  // 畳まないと、選んだ行を表示して、追いついた時に消すことになる（ADR-0064）。リリースフェイズの間は、順番を
  // 待つカードの向きを戻した別の盤面を表示しているので、届いたままの盤面で比べる。
  const foldingChoice = !animating || animation.arrivedBoard === stage.board ? stage.choice : undefined
  const boardData = boardView(board, foldingChoice !== undefined && isEffectChoice(foldingChoice), opponentChoosing)
  // 選択の要求が見せる一覧（相手の手札など）は盤面のどこにも含まれていないので、詳細の取得元に追加する。
  const shownCards = liveChoice?.shown === undefined ? [] : shownCardViewsIn(board, liveChoice)
  const cardsById = new Map([...visibleCardViewsIn(board), ...shownCards.map(({ card }) => [card.id, card] as const)])
  // エリアを選ぶ場面でなくなったら、カーソルとフォーカスの覚えは捨てる。次のエリアの選択に持ち越さない。
  const choosingArea = answering?.squares.some((each) => each.wholeArea === true) === true
  if (!choosingArea) duel.areaPointer.clear()
  // スマートフォンで、光っているエリアのスクエアを押して開いた「このエリアを選ぶ」のシート（ADR-0034）。
  // 表示してよいかは `areaSheetOf` が決定する。演出が表示されている間は押せないので、シートも表示しない。
  const areaSheet =
    phone === undefined || !clicking ? undefined : areaSheetOf(phone.state.areaSheet, board, liveChoice, connected, phone.state.areaSheetSent)
  // スマートフォンで、押せる表向きのカードを押して開いた「選択する」のシート（ADR-0084）。表示してよいかの判定はエリアのシートと同じ。
  const targetSheet =
    phone === undefined || !clicking
      ? undefined
      : targetSheetOf(phone.state.targetSheet, board, liveChoice, connected, phone.state.targetSheetSent)
  // クリックモードでバトル中に手を選ぶ間は、拡大したまま、使えるカードを光らせて直接押させる。「盤面を見る」で
  // 拡大をやめられる（対戦画面の仕様書の「バトル中に自分が手を選ぶ時」）。ボタンモードは今までどおりにする。
  const choosingInBattle = inBattle && view !== undefined && view.pickable.length > 0
  const lookingAway = choosingInBattle && duel.battleAway
  const battleAway = boardAside || lookingAway
  duel.onBattleAway(battleAway)
  const pressable: BoardPicking | undefined =
    view !== undefined
      ? {
          pickable: view.pickable,
          picked: view.picked,
          squares: view.destinations,
          ...(choosingInBattle ? { usable: { largeTrap: !lookingAway } } : {}),
          onCard: (card) => picking.onCard(card),
          ...(view.picked === undefined && !view.deck ? {} : { onBlank: picking.onDeselect }),
          ...(view.deckPickable ? { deck: { picked: view.deck }, onDeck: picking.onDeck } : {}),
          ...(view.trapZone === undefined
            ? {}
            : {
                trapZone: { label: view.trapZone.label },
                onTrapZone: () => {
                  const zone = view.trapZone
                  if (zone === undefined) return
                  picking.onCancel()
                  duel.move({ kind: '行動する', action: zone.action }, true)
                },
              }),
          onSquare: (square) => {
            const destination = view.destinations.find((each) => indexOfSquare(each.square) === indexOfSquare(square))
            if (destination === undefined) return
            if (destination.asksDetermination === true) {
              picking.onAskDetermination(destination.square)
              return
            }
            picking.onCancel()
            duel.move({ kind: '行動する', action: destination.action }, true)
          },
        }
      : answering !== undefined
        ? {
            pickable: answering.pickable,
            picked: undefined,
            squares: answering.squares,
            ...(choosingArea ? { areaPointer: duel.areaPointer } : {}),
            ...(areaSheet === undefined ? {} : { areaSheet: areaSheet.square }),
            // 裏向きのカードは識別子を持たないので、置き場所で押す（#127）。
            hidden: answering.hidden,
            onCard: (card) => {
              const choice = liveChoice
              // 表向きのカードは、スマートフォンでだけ答えを送らずにシートを表示する（`phone-target.ts`）。
              // 裏向きの候補は識別子を持たず `onHidden` で答えるので、ここへは来ない。
              if (tapOfCard(phone !== undefined) === '選ぶカードのシートを出す' && phone !== undefined && choice !== undefined && cardsById.get(card)?.kind === '表') {
                phone.send({ kind: '選ぶカードのシートを開く', card, choice })
                return
              }
              answer(answering.answerOf(card))
            },
            // やめられるかは、パネルの「この行動をやめる」と同じ判断（`choiceView` の `mayCancel`）。
            ...(liveChoice !== undefined && choiceView(board, liveChoice).mayCancel
              ? { onCancelChoice: () => duel.move({ kind: '取り消す' }, true) }
              : {}),
            onSquare: (square) => {
              const pickable = answering.squares.find((each) => indexOfSquare(each.square) === indexOfSquare(square))
              const choice = liveChoice
              // エリアは、スマートフォンでだけ答えを送らずにシートを表示する（`phone-area.ts`）。
              if (tapOfSquare(phone !== undefined, pickable) === 'エリアのシートを出す' && phone !== undefined && choice !== undefined) {
                phone.send({ kind: 'エリアのシートを開く', square, choice })
                return
              }
              answer(answering.answerOfSquare(square))
            },
            onHidden: (at) => answer(answering.answerOfHidden(at)),
          }
        : undefined
  // 返事を待っている間は、盤面の行き先を光らせず、押せるカードも出さない（#253）。押しても送らない
  // （`duel.move`）が、押せるように見せない。スマートフォンのエリアのシートが開いている間だけは残す——
  // シートが自分で止めて「通信中…」を表示しており、選んだエリアの強調はシートの見出しの裏付けである。
  const pressableNow = awaiting && areaSheet === undefined ? undefined : pressable
  // 選んだユニットの見た目は、押せるものが無い間（ボタンモード、返事を待っている間、繋がっていない間など）も出す。
  const boardPicking: BoardPicking | undefined =
    chosen.length === 0
      ? pressableNow
      : { ...(pressableNow ?? { pickable: [], picked: undefined, onCard: () => undefined }), chosen }

  // 操作のしかたの切り替えは、行える手の見出しに添える（`duel-controls.tsx` の `TitleRow`）。スマートフォンでは表示しない。
  const mode =
    phone === undefined ? h(ModeSwitch, { mode: picking.mode, onMode: picking.onMode }) : undefined

  const controls: ComponentChild[] = []
  let actionCount = 0

  // 相手が閉じたまま戻らないと、画面は相手の優先権のまま動かなくなる（#175）。止まって
  // いる理由を読み取れるようにする。 回線が切れただけなら戻ってくる（ADR-0016）ので、待つか
  // やめるかは人が決定する。
  if (connected && !stage.opponentConnected) {
    controls.push(h(Line, { key: 'offline-opponent', className: 'controls__offline', text: '相手の繋がりが切れています。戻るのを待つか、やめてロビーに戻れます' }))
  }

  // 相手が何をして優先権が回ってきたのかを、打つところに 1 行で表示する（#147）。
  //
  // 表示するのは、人が打つかどうかを決定する場面だけである。 放棄しか行えない場面は自動で送る
  // （`automaticAction`）ので、表示しても読む間が無い。演出中と選択中も、打つ手を決定する場面
  // ではない。
  const reason =
    !animating && liveChoice === undefined && automaticAction(session) === undefined
      ? priorityReason(board, stage.fresh)
      : undefined
  // 理由の 1 行は、行える手の見出しのすぐ下に置く。返事を待っている間は「通信中…」の下にする（仕様書・モック）。
  // 行える手を出さない場面（繋がっていない間など）は、これまでどおりここに積む。
  const reasonAt = controls.length
  let reasonPlaced = false

  // 選ぶのを待たれている間、盤面に見えていない置き場から選ぶ候補だけなら、番号のボタンの
  // かわりにカードの一覧を表示する（ADR-0027）。一覧は盤面の上に重ねるので、ここには積まない。
  const offBoard = liveChoice !== undefined ? offBoardCandidates(liveChoice, structuralPicking) : []
  // 繋がっていない間は「選ぶ」一覧も出さない。「繋がっていない間は手を出さない」と同じ決まりを、
  // 一覧にも適用する。
  //
  // 候補が全部能力の選択（`isAbilityChoice`）は、クリックモードのときだけ同じ一覧に表示する
  // （ADR-0031）。ボタンモードは番号のボタンのままである。演出の間は `liveChoice` が無いので表示しない。
  const showsPicker =
    connected &&
    liveChoice !== undefined &&
    (liveChoice.shown !== undefined ||
      isMayChoice(liveChoice) ||
      (isSeriesChoice(liveChoice) && !isBoardSeriesChoice(board, liveChoice)) ||
      showsChoicePicker(liveChoice, offBoard) ||
      (clickMode && isAbilityChoice(liveChoice)))

  // スマートフォンで、手のボタンを押したら、開いている行える手のシートを閉じる（送ったあとの様子は、操作の帯と
  // 盤面で見える）。シートが開いているかは、層の有無で決まる（下の `sheet`）ので、押された時に見る。
  let sheetOpen = false
  const closeSheetAfterPress =
    phone === undefined
      ? undefined
      : (): void => {
          if (sheetOpen) phone.send({ kind: '対戦の手を押した' })
        }

  // 選んでいる間は行える手が無い（`session.ts`）。どちらか一方だけが表示される。
  const panelKey = 'panel'
  if (!connected) {
    // 繋がっていない間は手を出さない。押せなくするだけでは足りない。 表示されている手は切れる
    // 前の盤面のもので、繋ぎ直した先でまだ行えるとは限らない（ADR-0016）。何が起きているかは
    // 一番上の 1 行に表示されている（`statusOf`）。
    controls.push(h(Line, { key: 'offline', className: 'controls__offline', text: '繋がるまで打てません' }))
  } else if (animating) {
    // 演出の間は、行える手も選択の問いも表示しない（ADR-0080）。行える手と選択は最後の盤面のもので、
    // 表示している盤面のフェイズと食い違う。押せなくするだけでは食い違いが画面に残るので、手そのものを
    // 出さない。最後の盤面に追いついたら表示する。
    controls.push(h(WaitingForOverlayPanel, { key: panelKey, mode }))
  } else if (liveChoice !== undefined && !showsPicker) {
    const choice = choiceView(
      board,
      liveChoice,
      // 盤面から押せる候補は、ここに二重に出さない（#150）。押せるかどうかを決定しているのは
      // `answering` そのものである。
      answering,
    )
    actionCount = choice.candidates.length + (choice.mayDecline ? 1 : 0)
    controls.push(
      h(ChoicePanel, {
        // 選択の要求ごとに別の要素にして、聞く文の側を送った位置が次の選択に残らないようにする。サーバは次の
        // 選択の前に盤面を送るので一度は外れるが、その順番には頼らない。同じ選択の描き直しは同じ要求なので、
        // 読んでいる位置とフォーカスは残る。
        key: `${panelKey}:${identityOf(liveChoice)}`,
        view: choice,
        handlers: {
          onAnswer: (answer) => answerChoice(answer, true),
          onRewind: () => duel.move({ kind: 'ひとつ戻る' }, true),
          onCancel: () => duel.move({ kind: '取り消す' }, true),
        },
        mode,
        locked: awaiting,
        afterPress: closeSheetAfterPress,
      }),
    )
  } else if (liveChoice === undefined && view !== undefined) {
    // クリックで操作する（#94）。パネルには、優先権の放棄と案内文だけを表示する。
    actionCount = view.untargeted.length
    reasonPlaced = true
    controls.push(
      h(PickPanel, {
        key: panelKey,
        view,
        handlers: {
          onAction: (action) => {
            picking.onCancel()
            duel.move({ kind: '行動する', action }, true)
          },
          onCancel: picking.onDeselect,
        },
        mode,
        locked: awaiting,
        reason,
        afterPress: closeSheetAfterPress,
      }),
    )
  } else if (liveChoice === undefined) {
    const views = actionViews(board, stage.actions, stage.passOutcome, duel.confirmDetermination)
    actionCount = views.length
    reasonPlaced = true
    controls.push(
      h(ActionsPanel, {
        key: panelKey,
        views,
        onAction: (action) => duel.move({ kind: '行動する', action }, true),
        // 自分の効果で相手が選んでいる間は、行える手の無い理由を言う（仕様書の「相手を待っている間」）。
        none: board.turn.priority === board.viewer && opponentChoosing ? waitingGuideOf(board, opponentChoosing) : undefined,
        mode,
        locked: awaiting,
        reason,
        afterPress: closeSheetAfterPress,
      }),
    )
  }
  if (reason !== undefined && !reasonPlaced) {
    controls.splice(reasonAt, 0, h(Line, { key: 'reason', className: 'controls__reason', text: reason }))
  }
  // `showsPicker` の間、行える手のかわりに一覧が表示されるので、ここには何も積まない。一覧は
  // 盤面・操作パネルの上に重なり、その中に戻る・取り消すボタンも持つ（`ChoosePicker`）。

  // ロビーに戻るボタンを表示するのは、投げ出せる対戦の間だけである（`server` の `room.ts` の
  // `canLeave`）。決着した後はどちらの対戦でも戻れて、CPU との対戦と、相手が繋がっていない
  // 対戦は途中でも戻れる。断るのはサーバである。 ここで決定しているのは、押すボタンを表示するか
  // どうかだけである。
  //
  // 決着した後のボタンは、左の列ではなく決着の帯の下（画面の中央下部）に表示する（`DuelOverlay`、
  // ADR-0027）。両方に表示すると、同じ名前のボタンが 2 つ並び、読み上げで区別がつかない。
  const leavesAfterResult = connected && board.result !== undefined
  const leaves = connected && board.result === undefined && (stage.opponent.kind === 'CPU' || !stage.opponentConnected)
  // 「設定」のボタンは、部屋を出るボタンが無い場面でも同じ位置に表示する（ADR-0087）。
  if (leaves || duel.settings !== undefined) {
    controls.push(
      h(LeaveRow, {
        key: 'leave',
        leave: leaves ? { label: 'やめてロビーに戻る', onLeave: lobby.onLeave, afterPress: closeSheetAfterPress } : undefined,
        onOpenSettings: duel.settings?.onOpen,
      }),
    )
  }

  // 選びかけの番号が、いま一覧に並んでいる候補に無ければ、選んでいない扱いにする。前の選択の
  // 番号が残っていても、「これに決める」で無効な番号を送らせない（#207）。
  const pickerPicked = offBoard.some(({ index }) => index === duel.pickerPicked) ? duel.pickerPicked : undefined

  // スマートフォンの一覧は画面いっぱいに表示されて右の列が無いので、最後に押したカードの詳細を上の行に表示する（ADR-0034）。
  const phoneList: PhoneListOptions | undefined =
    phone === undefined ? undefined : { shown: duel.listShown === undefined ? undefined : cardsById.get(duel.listShown), onShow: duel.onListShow }

  /** 開いた単位ごとに別の層（別の要素）にするための値（`key`）。 */
  const keyOf = (kind: string, source: object): string => `${kind}:${identityOf(source)}`
  const layerSources: object[] = []

  const choosePicker: ComponentChild =
    showsPicker && liveChoice !== undefined
      ? (() => {
          const choice = liveChoice as NonNullable<typeof liveChoice>
          const meta = choiceView(board, choice, answering)
          const handlers: ChoosePickerHandlers = {
            onPick: duel.onPickerPick,
            // 一覧が押した時点で自分を止める（`picker.tsx` の `useSenderLock`）ので、描き直さずに送る。
            onConfirm: (index) => {
              if (duel.move({ kind: '選ぶ', answer: index }, false)) duel.onPickerAnswered()
            },
            onDecline: () => {
              if (duel.move({ kind: '選ぶ', answer: '選ばない' }, false)) duel.onPickerAnswered()
            },
            onRewind: () => {
              if (duel.move({ kind: 'ひとつ戻る' }, false)) duel.onPickerAnswered()
            },
            onCancel: () => {
              if (duel.move({ kind: '取り消す' }, false)) duel.onPickerAnswered()
            },
          }
          // 続けて届いた選択は、見出しやボタンの文字が同じになりうる。届いた選択ごとに別のダイアログとして
          // 扱う（`dialog-focus.ts` の `markDialog`）。
          const key = keyOf('choose', choice)
          // 「してもよい」は、クリックモードでもボタンモードでも、「はい／いいえ」のダイアログで聞く（ADR-0064）。
          // 答えは候補の 0 番（はい）と「選ばない」（いいえ）で、通信の答えの形式は選ぶ選択と同じである。
          if (isMayChoice(choice)) {
            const may = mayView(board, choice)
            const target = may.target === undefined ? undefined : cardsById.get(may.target)

            return h(MayDialog, {
              key,
              view: may,
              handlers: {
                onAnswer: (yes) => {
                  if (duel.move({ kind: '選ぶ', answer: yes ? 0 : '選ばない' }, false)) duel.onPickerAnswered()
                },
                onRewind: handlers.onRewind,
                onCancel: handlers.onCancel,
              },
              detailCard: phone === undefined ? undefined : target,
              sent: awaiting,
              makerCatalog,
            })
          }
          // N 枚をまとめて選ぶ選択（ADR-0052）。候補が盤面にも含まれていても（自分の手札）、一覧で N 枚に
          // マークを付けさせる。1 枚目を送った後の続きは、届くたびにマークを付けたカードから取得し直して送る。
          if (isSeriesChoice(choice) && !isBoardSeriesChoice(board, choice)) {
            const limit = remainingOf(choice)

            return h(SeriesPicker, {
              key,
              asking: meta.asking,
              candidates: choice.candidates.map((candidate, index) => ({ index, candidate })),
              cardOf: (id: CardId) => cardsById.get(id),
              marked: duel.seriesMarks,
              count: limit,
              mayRewind: meta.mayRewind,
              mayCancel: meta.mayCancel,
              handlers: {
                onToggle: (card) => duel.onSeriesToggle(card, limit),
                onConfirm: () => {
                  const [first, ...rest] = duel.seriesMarks
                  const answer = choice.candidates.findIndex((candidate) => candidate.kind === '見えている' && candidate.card === first)
                  if (first === undefined || answer < 0) return
                  if (duel.move({ kind: '選ぶ', answer }, false)) duel.onSeriesAnswered(rest)
                },
                onRewind: handlers.onRewind,
                onCancel: handlers.onCancel,
              },
              // 続きを人の操作なしに送っている間と、返事を待っている間は、最初から止めておく。
              sendingFromStart: duel.seriesSending || awaiting,
              phone: phoneList,
              makerCatalog,
            })
          }
          // 候補とは別に見せる一覧が付いた選択（ADR-0041）。カードの面を並べ、選べるものと
          // 見えるだけのものを見分けられるようにする。
          if (choice.shown !== undefined) {
            const confirmIndex = choice.candidates.findIndex((candidate) => candidate.kind === '確認')
            const shownPicked = shownCards.some(({ candidate }) => candidate === duel.pickerPicked) ? duel.pickerPicked : undefined

            return h(ShownPicker, {
              key,
              title: shownTitleOf(choice),
              asking: meta.asking,
              shown: shownCards,
              confirmIndex: confirmIndex < 0 ? undefined : confirmIndex,
              picked: shownPicked,
              mayDecline: meta.mayDecline,
              mayRewind: meta.mayRewind,
              mayCancel: meta.mayCancel,
              handlers,
              phone: phoneList,
              sent: awaiting,
              makerCatalog,
            })
          }
          // 能力を選ぶ一覧は、開いた時点で発生源のカードの詳細を上の行に表示する。札を押したら、押した札の発生源に替わる。
          const source = isAbilityChoice(choice) ? abilityListSource(choice) : undefined
          const pickerList: PhoneListOptions | undefined =
            phoneList === undefined || phoneList.shown !== undefined || source === undefined
              ? phoneList
              : { ...phoneList, shown: cardsById.get(source) }

          return h(ChoosePicker, {
            key,
            asking: meta.asking,
            candidates: offBoard,
            cardOf: (id: CardId) => cardsById.get(id),
            picked: pickerPicked,
            mayDecline: meta.mayDecline,
            mayRewind: meta.mayRewind,
            mayCancel: meta.mayCancel,
            handlers,
            abilityLabels: isAbilityChoice(choice) ? abilityLabels(board, choice) : [],
            phone: pickerList,
            sent: awaiting,
            makerCatalog,
          })
        })()
      : undefined

  // 選んだカードの手を聞くダイアログ（#249）。表示するのは `view` が立つ間（繋がっていて、演出が
  // 表示されておらず、選ぶのを待たれていない）だけで、そうでなければ `view` が無いので開かない。
  const askHandlers: AskHandlers = {
    onChoose: (option) => {
      if ('send' in option) {
        // ダイアログが押した時点で自分を止める。描き直すと、選びかけを捨てたダイアログが閉じてしまう。
        if (duel.move({ kind: '行動する', action: option.send }, false)) picking.onCancel()
      } else {
        picking.onAim(option.aim)
      }
    },
    onCancel: () => {
      closedByCancel()
      picking.onDeselect()
    },
  }
  // スマートフォンでは、選んだカードで行える手を下からのシートで表示し、上の行にカードの詳細を一緒に表示する
  // （ADR-0034）。聞くことが無く、行き先を押して決まるだけの手も、先にシートで手を選ばせる。
  const sheetCard = view?.picked === undefined ? undefined : cardsById.get(view.picked)
  // 行える手が「行き先を押して決まる 1 種類」だけのカードは、シートを挟まず、すぐ行き先を光らせて、盤面を
  // 隠さない低い帯で詳細を見せる（ADR-0034）。帯の「詳細」から、いつものシートに詳細だけを出せる。
  const peekAim = phone === undefined ? undefined : peekAimOf(view?.sheet)
  const peek: PeekProps | undefined =
    phone !== undefined && peekAim !== undefined && view?.picked !== undefined && sheetCard?.kind === '表'
      ? {
          card: sheetCard,
          place: boardData.squares.some((row) => row.some((square) => square.cards.some((each) => each.kind === '表' && each.id === sheetCard.id)))
            ? 'スクエア'
            : '手札など',
          aim: peekAim,
          onDetail: () => phone.send({ kind: '対戦のカードを見る', card: sheetCard.id }),
          // 「カードの選択をやめる」と同じ処理。
          onCancel: askHandlers.onCancel,
        }
      : undefined
  // 詳細だけを見るシート（押せないカードをタップした）。手は無く、閉じるボタンは「閉じる」。選んでいる間は表示しない
  // （帯から開いた詳細は、選んでいる間も表示する。閉じても行き先の選択は続く）。
  const viewed = phone?.state.viewedCard
  const viewedCard = viewed === undefined ? undefined : cardsById.get(viewed.card)
  const viewedSheet: ComponentChild =
    phone !== undefined && viewed !== undefined && viewedCard?.kind === '表' && (view?.sheet === undefined || peek !== undefined)
      ? h(AskDialog, {
          key: keyOf('viewed', viewed),
          view: { heading: viewedCard.name, lead: 'カードの詳細', options: [] },
          handlers: { onChoose: () => undefined, onCancel: () => phone.send({ kind: '対戦のカードを閉じる' }) },
          detailCard: viewedCard,
          makerCatalog,
        })
      : undefined
  // 効果がエリアを選ばせている間に光っているスクエアを押した、「このエリアを選ぶ」のシート。見出し（エリアの
  // 呼び名）・そのスクエアにいるユニットの詳細（いれば）・聞く文・ボタン。答えはここで送る。
  const openedAreaSheet = phone?.state.areaSheet
  const areaSheetNode: ComponentChild =
    phone === undefined || areaSheet === undefined || openedAreaSheet === undefined
      ? undefined
      : h(AreaSheet, {
          // エリアのシートは、開くたびに作成する覚え（`PhoneState.areaSheet`）で、開いた単位を見分ける。
          key: keyOf('area', openedAreaSheet),
          heading: areaSheet.heading,
          cards: boardData.squares.flat().find((each) => indexOfSquare(each.square) === indexOfSquare(areaSheet.square))?.cards ?? [],
          sent: areaSheet.sent || awaiting,
          handlers: {
            onChoose: () => {
              // 送ったことを先に覚える。返事が届くまでに描き直されても、押せる状態に戻らない。
              phone.settle({ kind: 'エリアの答えを送った' })
              // シートが自分で止めて「通信中…」を表示するので、ほかの一覧と同じく描き直さずに送る。
              answer(areaSheet.answer, false)
            },
            onClose: () => {
              closedByCancel()
              phone.send({ kind: 'エリアのシートを閉じる' })
            },
          },
          makerCatalog,
        })
  // 選ぶのを待たれている間に押せる表向きのカードを押した、「選択する」のシート。詳細・見出し（カードの名前）・
  // 聞く文・ボタン。答えはここで送る。
  const openedTargetSheet = phone?.state.targetSheet
  const targetCard = targetSheet === undefined ? undefined : cardsById.get(targetSheet.card)
  const targetSheetNode: ComponentChild =
    phone === undefined || targetSheet === undefined || openedTargetSheet === undefined || targetCard?.kind !== '表'
      ? undefined
      : h(TargetSheet, {
          // 開くたびに作成する覚え（`PhoneState.targetSheet`）で、開いた単位を見分ける。
          key: keyOf('target', openedTargetSheet),
          card: targetCard,
          // 選ばない時に失うものがある選択では、聞く文と「選択する」に結果を書く（ADR-0089）。
          declineWording: liveChoice === undefined ? undefined : choiceView(board, liveChoice).declineWording,
          sent: targetSheet.sent || awaiting,
          handlers: {
            onChoose: () => {
              // 送ったことを先に覚える。返事が届くまでに描き直されても、押せる状態に戻らない。
              phone.settle({ kind: '選ぶカードの答えを送った' })
              // シートが自分で止めて「通信中…」を表示するので、エリアのシートと同じく描き直さずに送る。
              answer(targetSheet.answer, false)
            },
            onClose: () => {
              closedByCancel()
              phone.send({ kind: '選ぶカードのシートを閉じる' })
            },
          },
          makerCatalog,
        })
  // 選びかけが替わる（別のカードを選ぶ・行き先を絞る）たびに、別のダイアログとして扱う。
  const dialogSource: object | undefined =
    areaSheetNode !== undefined
      ? openedAreaSheet
      : targetSheetNode !== undefined
        ? openedTargetSheet
        : viewedSheet !== undefined && viewed !== undefined
          ? viewed
          : picking.selection
  const dialog: ComponentChild =
    phone !== undefined
      ? (areaSheetNode ??
        targetSheetNode ??
        (view?.sheet !== undefined && peek === undefined
          ? h(AskDialog, { key: keyOf('ask', picking.selection), view: view.sheet, handlers: askHandlers, detailCard: sheetCard, sentBefore: awaiting, makerCatalog, inBattle: choosingInBattle })
          : viewedSheet))
      : view?.ask !== undefined
        ? h(AskDialog, {
            key: keyOf('ask', picking.selection),
            view: view.ask,
            handlers: askHandlers,
            sentBefore: awaiting,
            makerCatalog,
            // バトル中は、押したカードの詳細を確認の上に重ねる。右の列の詳細と同じカードである。
            ...(choosingInBattle ? { inBattle: true, detailCard: view.picked === undefined ? undefined : cardsById.get(view.picked) } : {}),
          })
        : undefined

  // 設定の窓（ADR-0087）。見る一覧と同じ扱いの層で、この後に届く一覧や確認は上に重なる。
  const settingsWindow: ComponentChild =
    duel.settings === undefined || duel.settingsOpened === undefined
      ? undefined
      : h(DuelSettingsWindow, { key: keyOf('settings', duel.settingsOpened), settings: duel.settings })

  // 捨札・リムーブの中身を見る一覧（ADR-0027）。押す前に選んでいる（`duel.viewingPile`）ものだけ表示する。
  // スマートフォンでは、エネルギー・スマッシュの中身もこの一覧で見る。コストの選択中は、その一覧が
  // 払うカードを選ぶ一覧になる（ADR-0034）。払う一覧は、払い終えるまで開いたままにする（`pay-list.ts`）。
  const viewingPile: ComponentChild =
    duel.viewingPile === undefined
      ? undefined
      : (() => {
          const opened = duel.viewingPile
          const side = opened.player === stage.seat ? boardData.own : boardData.opponent
          const zone = zoneOf(side, opened.zone)
          const close = (): void => {
            closedByCancel()
            duel.onClosePile()
          }
          const key = keyOf('pile', opened)
          if (phoneList === undefined) return h(ViewPile, { key, zone, onClose: close, makerCatalog })

          const paying = duel.payState?.kind === '開いている' ? duel.payState.list : undefined
          if (paying === undefined) return h(ViewPile, { key, zone, onClose: close, phone: { ...phoneList, whose: side.whose }, makerCatalog })

          // 払えるゾーンは、開いたときに決定したものを並べる。払い終えて空になったゾーンは表示しない。
          const zones = paying.zones.map((each) => zoneOf(side, each)).filter((each) => each.cards.length > 0)
          if (zones.length === 0) return undefined

          // 答えを送ったあと返事を待つ間と、演出が表示されている間は、押せるカードの無い一覧になる。
          // 返事を待っている間（#253）も、押せる状態で作成してから一覧ごと止める（`sent`）。押せない一覧に替えると、
          // 「通信中…」が消えて、送っていないように見える。
          const choosing = answering !== undefined && pressable !== undefined && liveChoice !== undefined ? pressable : undefined
          const answeringNow = answering
          const paid: BoardPicking | undefined =
            choosing === undefined || answeringNow === undefined
              ? undefined
              : {
                  ...choosing,
                  // 一覧が押した時点で自分を止める（`picker.tsx` の `useSenderLock`）ので、描き直さずに送る。
                  onCard: (card) => {
                    if (answer(answeringNow.answerOf(card), false)) duel.onPayAnswered()
                  },
                  onHidden: (at) => {
                    if (answer(answeringNow.answerOfHidden(at), false)) duel.onPayAnswered()
                  },
                }

          return h(ChooseZoneList, {
            key,
            zones,
            whose: side.whose,
            picking: paid,
            handlers: {
              onClose: close,
              // やめられるかは、パネルの「この行動をやめる」と同じ判断（`choiceView` の `mayCancel`）。
              ...(choosing?.onCancelChoice === undefined
                ? {}
                : {
                    onCancel: () => {
                      if (duel.move({ kind: '取り消す' }, false)) duel.onPayCancelled()
                    },
                  }),
            },
            phone: phoneList,
            sent: awaiting,
            makerCatalog,
          })
        })()
  // 開くたびに別の一覧として扱う。盤面が届いて枚数が変更されても、同じ一覧の描き直しである。
  // 層の並びは、設定の窓・一覧・選ぶ一覧・確認の問いの順（DOM の並びと同じ）。
  if (settingsWindow !== undefined && duel.settingsOpened !== undefined) layerSources.push(duel.settingsOpened)
  if (viewingPile !== undefined && duel.viewingPile !== undefined) layerSources.push(duel.viewingPile)
  if (choosePicker !== undefined && liveChoice !== undefined) layerSources.push(liveChoice)
  if (dialog !== undefined && dialogSource !== undefined) layerSources.push(dialogSource)

  // スマートフォンで確認・選ぶシートや一覧、設定の窓、決着が表示されている間は、ログ・行える手のシートは開かない
  // （重ねない）。シートの状態も捨てる。層が閉じても表示し直さない（状態の捨て方は `phone.ts`）。
  const layered =
    settingsWindow !== undefined || viewingPile !== undefined || choosePicker !== undefined || dialog !== undefined || boardData.result !== undefined
  if (layered && phone?.state.duelSheet !== undefined) phone.settle({ kind: '対戦の層が開いた' })
  // 演出の間は、行える手のシートも開かない。操作ログのシートは、見るだけなので開ける。
  const sheet =
    phone === undefined || layered || (animating && phone.state.duelSheet === '行える手') ? undefined : phone.state.duelSheet
  sheetOpen = sheet === '行える手'

  // 演出・決着の層。決着は時計で消える演出とは別で、消えずに出続ける（`DuelOverlay`）。層の要素は、
  // 描き直しをまたいで残す（ADR-0080）。見出しとカットインは場面ごとの `key` で見分ける。
  const overlayNode: ComponentChild =
    animation.headings.length > 0 || animation.cutIns.length > 0 || animation.bands.length > 0 || boardData.result !== undefined
      ? h(DuelOverlay, {
          key: 'overlay',
          headings: animation.headings,
          cutIns: animation.cutIns,
          bands: animation.bands,
          result: boardData.result,
          onLeave: leavesAfterResult ? lobby.onLeave : undefined,
        })
      : undefined

  // 能力を選ぶ一覧で選びかけの札があれば、その発生源のカードを詳細の既定にする（ADR-0031）。
  const pickedCandidate = showsPicker && liveChoice !== undefined && pickerPicked !== undefined ? liveChoice.candidates[pickerPicked] : undefined
  const detailDefault = pickedCandidate?.kind === '能力' ? pickedCandidate.source : undefined

  return h(
    Fragment,
    null,
    h(
      ReplyEpochContext.Provider,
      { key: 'duel', value: duel.replyEpoch },
      h(DuelScreen, {
        view: boardData,
        ownName: stage.own,
        opponentName: opponentName(stage.opponent),
        makerCatalog,
        controls,
        actionCount,
        animating,
        rotations: animation.rotations,
        draws: animation.draws,
        act: animation.act,
        actedCards: animation.actedCards,
        playerEffects: animation.playerEffects,
        opponentThinking,
        logFold: { open: duel.logOpen, onToggle: duel.onToggleLogGroup },
        battleStage: animation.battleStaged
          ? { live: !battleAway, look: choosingInBattle ? { away: lookingAway, onLook: duel.onLookAtBoard } : undefined }
          : undefined,
        onReturnToBattle: lookingAway ? duel.onReturnToBattle : undefined,
        // 演出を飛ばすボタンは、CPU とのデュエルの演出の間だけ表示する（ADR-0083）。
        onSkipAnimation: animating && animationsSkippable(session) ? duel.onSkipAnimation : undefined,
        picking: boardPicking,
        clickMode,
        phone,
        sheet,
        peek,
        onOpenPile: duel.onOpenPile,
        overlay: overlayNode,
        settingsWindow,
        viewingPile,
        choosePicker,
        dialog,
        layerSources,
        cardsById,
        detailDefault,
      }),
    ),
    refusal,
  )
}

/** 組みかけのデッキを覚えておく先の名前（#193）。 */
const DRAFT_KEY = 'revolution.deckDraft'

/**
 * 覚えておいた組みかけ。無ければ `undefined`。
 *
 * 保存するまでサーバには無いので、読み込み直しで消えないようにブラウザに置く。読めないもの
 * （書き換えられた、形が変わった）は無かったものとして扱う——組みかけが消えるだけで、画面は開く。
 */
function rememberedDraft(): DeckDraft | undefined {
  try {
    const raw = localStorage.getItem(DRAFT_KEY)
    if (raw === null) return undefined

    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return undefined
    const { deck, name, description, cards } = parsed as Record<string, unknown>
    if (deck !== undefined && typeof deck !== 'string') return undefined
    if (typeof name !== 'string' || typeof description !== 'string') return undefined
    if (!Array.isArray(cards) || !cards.every((card) => typeof card === 'string')) return undefined

    return { deck, name, description, cards }
  } catch {
    return undefined
  }
}

/** 組みかけを覚える。`undefined` なら忘れる。覚えられないブラウザでは、読み込み直すと消える。 */
function rememberDraft(draft: DeckDraft | undefined): void {
  try {
    if (draft === undefined) localStorage.removeItem(DRAFT_KEY)
    else localStorage.setItem(DRAFT_KEY, JSON.stringify(draft))
  } catch {
    // 覚えられなかった。組むことはできる。
  }
}

/**
 * 組み替えてから確かめに行くまでの間（ミリ秒）。
 *
 * 続けて押している間は送らない。 1 枚ごとに送ると、60 枚入れる間に 60 回確かめることになる。
 * 手が止まったと読める程度に短くする。
 */
const CHECK_DELAY_MS = 300

/**
 * 画面を作って繋ぐ。返る関数を呼ぶと接続を閉じる。
 *
 * 繋がっているかは `Session` に入れていない。あれはサーバから届いたものを畳んだ形で、ソケットが
 * 生きているかはサーバの言い分ではないためである。
 */
export function mount(root: HTMLElement, options: MountOptions): () => void {
  let session = connecting()
  let link: Link = connectingLink()

  // ロビーで打ち込みかけている部屋の名前（#175）。
  let roomName = ''
  /**
   * ロビーで選んでいるデッキ（ADR-0021）。まだ選んでいなければ `undefined`。
   *
   * 選ばないまま作っても入っても構わない。 選ばれなかった席は、サーバが決めた既定のデッキに
   * 座る（`server` の `room.ts` の `start`）。画面はどれが既定かを決めない（ADR-0010）。
   *
   * 既定が決まらないこともある（#194）。前に選んでいたデッキを消した人がそれで、選ぶまで
   * 断られる。画面はそれを先回りして止めない——何が起きるかを決めるのはサーバである。
   */
  let chosenDeck: DeckId | undefined
  /** ロビーで選んでいる、CPU の席に座らせるデッキ（#195）。`chosenDeck` と同じ扱い。 */
  let chosenCpuDeck: DeckId | undefined
  /**
   * 保存を頼んで、返事を待っている画面の好み（ADR-0083）。待っていなければ `undefined`。返事（`画面の好み`）か
   * 断り（`行えなかった`）が届いたら捨てる。
   */
  let preferencesSaving: ScreenPreferences | undefined
  /**
   * 画面の好みが届かない接続で、「「決意」の使用を確認する」を付けているか（ADR-0087）。保存はしないので、
   * 接続が切れたら既定の値に戻る。
   */
  let unsavedConfirmDetermination = false
  /** ロビーで設定の窓を開いているか（ADR-0087）。 */
  let lobbySettingsOpen = false
  /**
   * 対戦画面で開いている設定の窓の、開いた単位を見分ける元。開いていなければ `undefined`。開くたびに別の値にして、
   * ダイアログの層の決まり（`dialog-focus.ts`）に、別の窓であることを伝える。
   */
  let duelSettingsOpened: object | undefined
  /**
   * ロビーで選んでいる、作る部屋のルール（ADR-0021）。まだ選んでいなければ `undefined`。
   *
   * デッキと同じく、選ばないまま作っても構わない。 選ばなかったものはサーバが既定を当てる
   * （`server` の `room.ts` の `rulesFor`）。
   */
  let chosenFormat: DuelFormat | undefined
  let chosenRestriction: RestrictionChoice | undefined
  // ロビーの見え方の状態（ADR-0029）。使用するデッキのページ、開いている「…」のメニュー、
  // 対戦部屋一覧のタブ・探す文字・ページ。ロビーを離れて戻っても残すので、ここに持つ。
  let lobbyDeckPage = 0
  let lobbyMenu: DeckId | undefined
  let lobbyRoomTab: RoomTab = 'すべて'
  let lobbyRoomQuery = ''
  let lobbyRoomPage = 0
  // スマートフォンの並べ方でだけ持つ状態（ADR-0034、`phone.ts`）。通信にも保存にも混ぜない。
  let phoneState: PhoneState = initialPhone()
  // 右の列のお知らせ（ADR-0045）。ロビーを出した時に 1 度だけ置き場から取りに行き、取れたら描き直す。
  // 置き場の URL はビルド時に渡す（`VITE_NOTICES_URL`、`env.d.ts`）。無ければ取りに行かない。
  const noticesFeed = createNoticesFeed({
    url: import.meta.env.VITE_NOTICES_URL,
    onChange: () => redraw(),
  })
  // 打ち込みかけている表示名（ADR-0020）。尋ねられるたびに、いま付いている名前から始める。
  let nameDraft = ''
  // 名前を断る返事が届いて、まだ描き直していない間は真。描き直しが入力欄へフォーカスを戻す印になる。
  let nameRefusalArrived = false
  // CPU のデッキを選び直した。次に描いたあと、選んだサムネイルが見えるところまで列を送る。
  let revealCpuDeck = false
  /**
   * 入ろうとしている部屋。届いたものがまだ無い間の入り先である（#175）。
   *
   * 入ってしまえば、いる部屋は届いたものから分かる（`session.ts` の `roomOf`）。ここに残るのは
   * 送ってから返事が来るまでの間と、合言葉を直に指して開いた時（`options.room`）だけである。
   */
  let pendingRoom: RoomCode | undefined = options.room
  /**
   * `/recipe/<鍵>` を直に開いて始まった時の、開こうとしているレシピ（ADR-0022）。
   *
   * ロビーに着いたところで開く。 名前を決める必要があるかもしれず（ADR-0020）、決まって
   * いなければそちらが先である。開いたら忘れる——`builder.viewingRecipe` が続きを持つ。
   */
  let pendingRecipe: RecipeKey | undefined = options.recipe

  // 盤面をクリックして操作する（#94）。選びかけは、行える手が入れ替わる時（盤面が届いた時など）に
  // 捨てる。届いた手は入れ替わっており、選びかけの手がまだ行えるとは限らないためである。
  let mode: PickMode = 'クリック'
  let selection: PickSelection = {}

  /**
   * 開いている一覧（捨札・リムーブの中身を見る、ADR-0027。スマートフォンでは、エネルギー・スマッシュの
   * 中身も、ADR-0034）。無ければ何も開いていない。
   */
  let viewingPile: { readonly player: Player; readonly zone: ListZone } | undefined
  /** 一覧で最後に押したカード（スマートフォン、ADR-0034）。開き直すたび、新しい選択が届くたびに捨てる。 */
  let listShown: CardId | undefined
  /**
   * いま開いている一覧が、コストの選択中に開いた「払うカードを選ぶ」一覧なら、その状態（スマートフォン、
   * ADR-0034）。答えたあとの盤面でいったん閉じ、選択が続けば開き直す予定を持つ。開閉は `pay-list.ts` が決める。
   */
  let payState: PayState | undefined
  /**
   * 演出の間に選択が届いて、払う一覧に伝えるのを追いついた時まで待っているか（ADR-0080）。演出の間は
   * 払う一覧を開かない。表示している盤面は、まだ選択の前のものだからである。
   */
  let payDeferred = false
  /** 操作の帯の高さの変わり方を見張るのを止める（スマートフォンの対戦画面。描き直すたびに付け直す）。 */
  let stopWatchingControls: () => void = () => undefined
  /** 払う一覧を開いた直後に、押した方のゾーンの見出しへ送る。描いたあとに 1 度だけ行う。 */
  let payReveal: ListZone | undefined
  /** 払う一覧を開き直したあと、一覧のスクロールを戻す位置。描いたあとに 1 度だけ行う。 */
  let payScroll: number | undefined
  /**
   * 「選ぶ」一覧で、いま選びかけている候補の番号（ADR-0027）。まだ何も選んでいなければ
   * `undefined`。答えて（選ばない・これに決める）次の状況に移るたびに捨てる。
   */
  let pickerPicked: number | undefined
  /**
   * N 枚をまとめて選ぶ一覧（`WireChoice.series`、ADR-0052）で、印を付けているカード。
   * 選択が届くたびに捨てる。
   */
  let seriesMarks: readonly CardId[] = []
  /** 盤面のユニットを何枚か続けて選ぶ間に送ったユニット（`boardPicksBefore`）。繋ぎ直した先では知らない。 */
  let boardPicks: readonly CardId[] = []
  /** 「これに決める」の後に、続きの選択が届くたびに送る分（カードの識別子。選んだ順）。 */
  let seriesQueue: readonly CardId[] = []
  /** 続きを人の操作なしに送っている間。一覧を最初から押せなくして描く。 */
  let seriesSending = false
  /** エリアを選ぶ間の、カーソルとフォーカスのあるスクエア（描き直しをまたいで強調を保つ、`area-highlight.ts`）。 */
  const areaPointer = areaPointerStore()

  // 届いた盤面を場面に割った並び（ADR-0080、`animation-clock.ts`）。今どの盤面と見出しを表示するかは、
  // 描くたびにこの並びと時計から計算する。演出の待ち行列は持たない。
  let timeline: AnimationTimeline = NO_TIMELINE
  /**
   * 相手の行動か選択を待ち始めた時刻（`opponent-thinking.ts`）。待っていなければ `undefined`。届いたもので更新し、
   * 「考え中」を表示する時刻は、描くたびにこれと演出の並びと時計から計算する。
   */
  let waitingSince: number | undefined
  /** 描き直した時点で「考え中」を表示するか。`redraw` が時計から計算して置く。 */
  let opponentThinking = false
  /** 次に表示が変化する時刻に描き直すタイマー。描き直すたびに張り直す。 */
  let animationTimer: ReturnType<typeof setTimeout> | undefined
  const clock = (): number => performance.now()
  const drawMotion = createDrawMotion({ root, clock, isPhone: isPhoneWidth })
  const actMotion = createActMotion({ root, clock, isPhone: isPhoneWidth })
  const bandMotion = createBandMotion({ root, clock, isPhone: isPhoneWidth, reducedMotion: prefersReducedMotion })
  const battleMotion = createBattleMotion({ root, clock, isPhone: isPhoneWidth, reducedMotion: prefersReducedMotion })
  /** 「盤面を見る」で拡大をやめているか（`DuelInteraction` の `battleAway`）。 */
  let battleLookAway = false
  /** バトル中に盤面を選ぶ選択に答えて、次に届く盤面を拡大をやめたまま見せるか。 */
  let answeredAside = false
  /** 操作ログで開いている、まとめの行のまとまり（`DuelInteraction` の `logOpen`）。 */
  let logOpen: ReadonlySet<number> = new Set()
  /** 最後に描いた画面で、画面の側の操作で拡大をやめていたか。 */
  let battleAwayDrawn = false
  /**
   * 手を送って、返事を待っている間か（#253、`reply-wait.ts`）。ダイアログや一覧の中ではなく、ここで
   * 描き直しをまたいで持つ。返事（盤面・選んでほしい・行えなかった）か、繋がりの様子が変わるまで解かない。
   */
  let replyWait: ReplyWait = NOT_WAITING
  /**
   * 待っていた返事が届いた（待ちが解けた）回数。層が押した時に覚えた止めを解く合図になる（`picker.tsx` の
   * `useSenderLock`）。届いた返事で解く時と、繋がりが変更されて解く時の両方で増やす。
   */
  let replyEpoch = 0
  const settleReplyWait = (next: ReplyWait): void => {
    if (replyWait && !next) replyEpoch += 1
    replyWait = next
  }

  const deselect = (): void => {
    if (selection.card === undefined && selection.deck !== true) return
    selection = {}
    redraw()
  }

  /**
   * 払う一覧に出来事を伝える。一覧は、開いているかどうかを見る一覧の状態（`viewingPile`）にも映す。
   * 開き直す予定は、閉じた状態で覚えておく。
   */
  const settlePay = (event: PayEvent): void => {
    const before = payState
    payState = settlePayState(before, event)
    if (payState?.kind === '開いている') {
      const { player, pressed } = payState.list
      if (before?.kind === '開き直す予定') {
        viewingPile = { player, zone: pressed }
        payScroll = before.scroll
      } else if (before === undefined) {
        // 届いた時点で開いた。押した方のゾーンの見出しから見せる。
        viewingPile = { player, zone: pressed }
        listShown = undefined
        payReveal = pressed
        payScroll = undefined
      }
    } else if (before?.kind === '開いている') {
      viewingPile = undefined
    }
  }

  /** 払う一覧も開き直す予定も捨てる。開いている一覧は閉じる。 */
  const dropPayList = (): void => {
    if (payState?.kind === '開いている') viewingPile = undefined
    payState = undefined
    payDeferred = false
    payReveal = undefined
    payScroll = undefined
  }

  const picking = (): Picking => ({
    mode,
    selection,
    onAim: (aim) => {
      selection = { ...selection, aim }
      redraw()
    },
    onAskDetermination: (square) => {
      selection = { ...selection, determinationAt: square }
      redraw()
    },
    onCard: (card) => {
      // 同じカードをもう一度押したら、選ぶのをやめる。選び直したら、聞いた答えも捨てる。
      selection = selection.card === card ? {} : { card }
      redraw()
    },
    onDeck: () => {
      selection = selection.deck === true ? {} : { deck: true }
      redraw()
    },
    onCancel: () => {
      selection = {}
    },
    onDeselect: deselect,
    onMode: (next) => {
      mode = next
      selection = {}
      redraw()
    },
  })

  /** 流れている演出をその場で飛ばす（ADR-0083）。CPU とのデュエルの演出の間でなければ、何もしない。 */
  const skipAnimationNow = (): void => {
    const now = clock()
    if (!animationsSkippable(session) || animationAt(timeline, now).caughtUp) return
    // ボタンに手があったなら、ボタンが消えたあとの置き場所を決定する（ボタンのモードでは、描き直しが覚えられない）。
    const fromButton = document.activeElement instanceof Element && document.activeElement.closest('.skip-animation') !== null
    timeline = skipAnimations(timeline, now)
    battleMotion.settle()
    redraw()
    if (fromButton) settleFocusAfterSkip(root)
  }

  const duelInteraction = (): DuelInteraction => ({
    opponentThinking,
    logOpen,
    onToggleLogGroup: (key) => {
      const next = new Set(logOpen)
      if (!next.delete(key)) next.add(key)
      logOpen = next
      redraw()
    },
    settings: duelSettingsControl(),
    settingsOpened: duelSettingsOpened,
    confirmDetermination: confirmsDetermination(session, preferencesSaving, unsavedConfirmDetermination),
    viewingPile,
    onOpenPile: (player, zone) => {
      viewingPile = { player, zone }
      listShown = undefined
      // コストの選択中に、払うカードがあるゾーンのボタンを押したなら、払う一覧にする。演出の間は、
      // 表示している盤面の束として開く（ADR-0080）。
      const stage = session.stage
      payState =
        stage.kind === '打っている' && stage.board !== undefined && animationAt(timeline, clock()).caughtUp
          ? openPayList(stage.board, stage.choice, player, zone)
          : undefined
      payReveal = payState === undefined ? undefined : zone
      payScroll = undefined
      redraw()
    },
    onClosePile: () => {
      viewingPile = undefined
      dropPayList()
      redraw()
    },
    listShown,
    onListShow: (card, again) => {
      listShown = card
      if (again) redraw()
    },
    payState,
    // 答えは送るだけで、描き直さない（`onPickerAnswered` と同じ）。次の選択が続くかは、届いたもので決める。
    onPayAnswered: () => {
      settlePay({ kind: '答えた' })
    },
    onPayCancelled: () => {
      settlePay({ kind: 'やめた' })
    },
    pickerPicked,
    onPickerPick: (index) => {
      pickerPicked = index
      redraw()
    },
    // 答えは送るだけで、描き直さない。届いた返事（新しい盤面か選んでほしい）が redraw を呼ぶ
    // （`applyMessage` 経由）——ここで呼ぶと、答えが届く前の古い状態のまま一瞬描き直される。
    onPickerAnswered: () => {
      pickerPicked = undefined
      seriesMarks = []
      seriesQueue = []
    },
    boardPicks,
    onBoardPicked: (picked) => {
      boardPicks = picked
    },
    seriesMarks,
    seriesSending,
    onSeriesToggle: (card, limit) => {
      seriesMarks = seriesMarks.includes(card)
        ? seriesMarks.filter((each) => each !== card)
        : seriesMarks.length < limit
          ? [...seriesMarks, card]
          : seriesMarks
      redraw()
    },
    onSeriesAnswered: (rest) => {
      seriesQueue = rest
      seriesMarks = []
    },
    areaPointer,
    awaitingReply: replyWait,
    replyEpoch,
    move: (message, redrawNow) => {
      const next = trySend(replyWait)
      if (!next.send) return false

      replyWait = next.waiting
      connection.send(message)
      if (redrawNow) redraw()
      return true
    },
    onSkipAnimation: skipAnimationNow,
    battleAway: battleLookAway,
    onLookAtBoard: () => {
      battleLookAway = true
      redraw()
    },
    onReturnToBattle: () => {
      battleLookAway = false
      redraw()
    },
    onAnsweredAside: () => {
      answeredAside = true
    },
    onBattleAway: (away) => {
      battleAwayDrawn = away
    },
  })

  const naming = (): Naming => ({
    draft: nameDraft,
    onDraft: (value) => {
      // 描き直さない。入力欄の値はブラウザが持っている（`lobby` の `onName` と同じ）。
      nameDraft = value
    },
    onDecide: (name) => {
      nameDraft = name
      connection.send({ kind: '名前を決める', name })
    },
    takeRefusalArrived: () => {
      const arrived = nameRefusalArrived
      nameRefusalArrived = false

      return arrived
    },
  })

  /**
   * デッキを組むところ（#193）。組みかけは、読み込み直す前のものから始める。
   *
   * 開くまでは出さない。開いた時に組みかけがあれば、一覧を挟まずにその続きから組む。
   */
  let builder: Builder = closedBuilder(rememberedDraft())
  /** 確かめに行くのを待っているタイマー。待っていなければ `undefined`（`CHECK_DELAY_MS`）。 */
  let checkTimer: ReturnType<typeof setTimeout> | undefined

  /** 組むところを変える。組みかけが変わったなら覚え直す。 */
  const updateBuilder = (next: Builder): void => {
    if (next.draft !== builder.draft) rememberDraft(next.draft)
    builder = next
  }

  /**
   * 少し間を置いて、いまの組みかけを確かめに行く。間を置いている間に組み替えたら、置き直す。
   *
   * 使えないカードが入っている間は送らない。サーバは断るだけで、何が足りないかは分からない。
   */
  const scheduleCheck = (): void => {
    if (checkTimer !== undefined) clearTimeout(checkTimer)
    checkTimer = undefined
    const draft = builder.draft
    const pool = session.pool
    if (builder.screen !== 'デッキを組む' || draft === undefined || pool === undefined) return
    if (hasUnusableCards(pool, draft)) return

    checkTimer = setTimeout(() => {
      checkTimer = undefined
      const current = builder.draft
      if (builder.screen !== 'デッキを組む' || current === undefined) return

      connection.send({
        kind: 'デッキを確かめる',
        cards: current.cards,
        format: builder.rules.format,
        restriction: builder.rules.restriction,
      })
      updateBuilder({ ...builder, checking: builder.checking + 1 })
      redraw()
    }, CHECK_DELAY_MS)
  }

  /** 組み始める。一覧から開いた時も、読み込み直した続きから始める時も通る。 */
  const startEditing = (draft: DeckDraft): void => {
    updateBuilder(startedEditing(builder, draft))
    scheduleCheck()
    redraw()
  }

  /** 組みかけを変える。描き直して、確かめに行く。 */
  const editCards = (change: (draft: DeckDraft) => DeckDraft): void => {
    if (builder.draft === undefined) return

    updateBuilder({ ...builder, draft: change(builder.draft), refusal: undefined })
    scheduleCheck()
    redraw()
  }

  /** ✏️ で打ち込んでいる名前を決める。空なら元の名前のまま。打ち込んでいなければ何もせず `false`。 */
  const commitEditingName = (name: string): boolean => {
    if (builder.editingName === undefined || builder.draft === undefined) return false

    const trimmed = name.trim()
    updateBuilder({
      ...builder,
      editingName: undefined,
      draft: { ...builder.draft, name: trimmed === '' ? builder.draft.name : trimmed },
    })
    return true
  }

  const building = (): DeckBuilding => ({
    builder,
    checking: checkTimer !== undefined || builder.checking > 0,
    onBuild:
      session.pool === undefined || session.ownedDecks === undefined
        ? undefined
        : () => {
            if (builder.draft !== undefined) return startEditing(builder.draft)

            updateBuilder({ ...builder, screen: 'デッキを選ぶ', refusal: undefined })
            redraw()
          },
    list: {
      onOpen: (id) => {
        const deck = session.ownedDecks?.find((each) => each.id === id)
        if (deck !== undefined) startEditing(draftOf(deck))
      },
      onNew: () => startEditing(newDraft()),
      onCopy: (preset) => {
        if (builder.waiting.kind !== '無し') return

        // コピーしたデッキが届いたら、そのまま組み始める（`deck-builder.ts` の `applyToBuilder`）。
        connection.send({ kind: 'デッキをコピーする', origin: { kind: '既製デッキ', id: preset } })
        updateBuilder({ ...builder, waiting: { kind: 'コピー' }, refusal: undefined })
        redraw()
      },
      onDuplicate: (id) => {
        // 自分のデッキを新しいデッキとして保存し直す（ADR-0028）。`デッキをコピーする` の
        // `DeckOrigin` は既製デッキ・共有レシピしか指せないので、`デッキを保存する` を
        // `deck` 無しで送る。届いたら「コピー」した時と同じくそのまま組み始める。
        // 使えないカードが入っているデッキはサーバが断るので、画面でも押せない形にしてある。
        if (builder.waiting.kind !== '無し') return
        const source = session.ownedDecks?.find((each) => each.id === id)
        if (source === undefined) return

        connection.send({
          kind: 'デッキを保存する',
          deck: undefined,
          name: duplicatedDeckName(source.name),
          description: source.description,
          cards: source.cards,
        })
        updateBuilder({ ...builder, waiting: { kind: 'コピー' }, refusal: undefined })
        redraw()
      },
      onShare: (id) => {
        // 共有できるのは保存してあるデッキだけである（ADR-0022）。デッキ一覧の各デッキから開く
        // （ADR-0028。組むところの帯からは外した）。
        const deck = session.ownedDecks?.find((each) => each.id === id)
        if (deck === undefined) return

        updateBuilder({ ...builder, sharing: { kind: '打ち込み中', draft: shareDraftOf(deck), sending: false, refusal: undefined } })
        redraw()
      },
      onDelete: (deck, name) => {
        // 消したデッキは戻らない。 押し間違いで消えないように尋ねる。消すのは答えてから。
        updateBuilder({ ...builder, confirming: { kind: 'デッキを消す', deck, name }, refusal: undefined })
        redraw()
      },
      onClose: () => {
        updateBuilder({ ...builder, screen: '閉じている', refusal: undefined })
        redraw()
      },
      onMyShares: () => {
        // 自分の共有は繋いだ時から届いている（`server` の `serve.ts`）ので、尋ね直さずに出す。
        updateBuilder({ ...builder, screen: '自分の共有', refusal: undefined })
        redraw()
      },
      onRecipeList: () => requestRecipeList(builder.recipeOrder),
      onSearch: (deckSearch) => {
        updateBuilder({ ...builder, deckSearch })
        redraw()
      },
      onColorFilter: (deckColorFilter) => {
        updateBuilder({ ...builder, deckColorFilter })
        redraw()
      },
      onLabelFilter: (deckLabelFilter) => {
        updateBuilder({ ...builder, deckLabelFilter })
        redraw()
      },
    },
    editor: {
      onEditNameStart: () => {
        if (builder.draft === undefined) return
        updateBuilder({ ...builder, editingName: builder.draft.name })
        redraw()
      },
      onEditName: (name) => {
        // 描き直さない。入力欄の値はブラウザが持っている（`onDescription` と同じ）。
        if (builder.editingName !== undefined) updateBuilder({ ...builder, editingName: name })
      },
      onEditNameCommit: (name) => {
        if (commitEditingName(name)) redraw()
      },
      onEditNameLeave: (name) => {
        if (!commitEditingName(name)) return

        // 入力欄を離れたのは、ほかのボタンを押したからかもしれない。押したボタンの要素は描き直しをまたいで
        // 残るので、ここで描き直しても押下は消えない。
        redraw()
      },
      onEditNameCancel: () => {
        updateBuilder({ ...builder, editingName: undefined })
        redraw()
      },
      onDescription: (description) => {
        // 描き直さない。解説の窓の入力欄の値はブラウザが持っている（`lobby` の `onName` と同じ）。
        if (builder.draft !== undefined) updateBuilder({ ...builder, draft: { ...builder.draft, description } })
      },
      onOpenModal: (modal) => {
        updateBuilder({ ...builder, modal })
        redraw()
      },
      onCloseModal: () => {
        // 解説の窓を閉じた時に、打ち込んだ内容を帯の「保存していない変更」に反映する。
        updateBuilder({ ...builder, modal: undefined })
        redraw()
      },
      onAdd: (key) => editCards((draft) => withCard(draft, key)),
      onRemove: (key) => editCards((draft) => withoutCard(draft, key)),
      onFormat: (format) => {
        updateBuilder({ ...builder, rules: { ...builder.rules, format } })
        scheduleCheck()
        redraw()
      },
      onRestriction: (restriction) => {
        updateBuilder({ ...builder, rules: { ...builder.rules, restriction } })
        scheduleCheck()
        redraw()
      },
      onPin: (key) => {
        updateBuilder({ ...builder, pinned: builder.pinned === key ? undefined : key })
        redraw()
      },
      onSave: () => {
        const draft = builder.draft
        const owned = session.ownedDecks
        if (draft === undefined || owned === undefined || builder.waiting.kind !== '無し') return

        const sending = draftToSave(draft, owned)
        connection.send({ kind: 'デッキを保存する', ...sending })
        updateBuilder({ ...builder, draft: sending, waiting: { kind: '保存', sent: sending }, refusal: undefined })
        redraw()
      },
      onFilter: (filter) => {
        // 一覧が変化するので、先頭から見せる。
        updateBuilder({ ...builder, filter, poolShown: POOL_BATCH[builder.poolView] })
        redraw()
        const list = root.querySelector<HTMLElement>('.deckbuild .pool')
        if (list !== null) list.scrollTop = 0
      },
      onFilterOpen: (filterOpen) => {
        updateBuilder({ ...builder, filterOpen })
        redraw()
      },
      onToggleFold: (key, open) => {
        // 描き直しで開いた状態を入れ直したときにも届く。覚えている開閉と同じなら何もしない。
        if (builder.openFilterFolds.has(key) === open) return
        const folds = new Set(builder.openFilterFolds)
        if (open) folds.add(key)
        else folds.delete(key)
        // 描き直さない。<details> の開閉はブラウザがすでに反映している。
        updateBuilder({ ...builder, openFilterFolds: folds })
      },
      onPoolView: (poolView) => {
        updateBuilder({ ...builder, poolView, poolShown: POOL_BATCH[poolView] })
        redraw()
        const list = root.querySelector<HTMLElement>('.deckbuild .pool')
        if (list !== null) {
          list.scrollTop = 0
          list.scrollLeft = 0
        }
      },
      onShowMorePool: () => {
        updateBuilder({ ...builder, poolShown: builder.poolShown + POOL_BATCH[builder.poolView] })
        redraw()
      },
      onToggleDetail: () => {
        // 描き直さない。開閉は詳細の部品（`pool-detail.tsx`）がその場で切り替えている。
        updateBuilder({ ...builder, detailOpen: !builder.detailOpen })
      },
      onBack: () => {
        const draft = builder.draft
        const owned = session.ownedDecks ?? []
        if (draft === undefined || !hasUnsavedChanges(draft, owned)) return backToList()

        // 保存していない変更は、ここで捨てると戻らない。 捨てるかどうかは人が決める。
        updateBuilder({ ...builder, confirming: { kind: '変更を捨てる' } })
        redraw()
      },
    },
    confirm: {
      onConfirm: () => {
        const confirming = builder.confirming
        updateBuilder({ ...builder, confirming: undefined })
        if (confirming?.kind === 'デッキを消す') {
          connection.send({ kind: 'デッキを消す', deck: confirming.deck })
          redraw()
        }
        if (confirming?.kind === '変更を捨てる') backToList()
        if (confirming?.kind === '共有を取り消す') {
          connection.send({ kind: '共有を取り消す', share: confirming.share })
          redraw()
        }
      },
      onCancel: () => {
        updateBuilder({ ...builder, confirming: undefined })
        redraw()
      },
    },
    sharing:
      builder.sharing === undefined
        ? undefined
        : {
            onName: (name) => {
              if (builder.sharing?.kind === '打ち込み中') {
                updateBuilder({ ...builder, sharing: { ...builder.sharing, draft: { ...builder.sharing.draft, name } } })
              }
            },
            onDescription: (description) => {
              if (builder.sharing?.kind === '打ち込み中') {
                updateBuilder({
                  ...builder,
                  sharing: { ...builder.sharing, draft: { ...builder.sharing.draft, description } },
                })
              }
            },
            onVisibility: (visibility) => {
              if (builder.sharing?.kind !== '打ち込み中') return
              updateBuilder({ ...builder, sharing: { ...builder.sharing, draft: { ...builder.sharing.draft, visibility } } })
              redraw()
            },
            onFormat: (format) => {
              if (builder.sharing?.kind !== '打ち込み中') return
              updateBuilder({ ...builder, sharing: { ...builder.sharing, draft: { ...builder.sharing.draft, format } } })
              redraw()
            },
            onRestriction: (restriction) => {
              if (builder.sharing?.kind !== '打ち込み中') return
              updateBuilder({
                ...builder,
                sharing: { ...builder.sharing, draft: { ...builder.sharing.draft, restriction } },
              })
              redraw()
            },
            onShare: () => {
              const sharing = builder.sharing
              if (sharing?.kind !== '打ち込み中' || sharing.sending) return

              connection.send({ kind: 'デッキを共有する', ...sharing.draft })
              updateBuilder({ ...builder, sharing: { ...sharing, sending: true, refusal: undefined } })
              redraw()
            },
            onCopyLink: copyLink,
            onClose: () => {
              updateBuilder({ ...builder, sharing: undefined })
              redraw()
            },
          },
    myShares: {
      onVisibility: (share, visibility) => connection.send({ kind: '共有の公開範囲を変える', share, visibility }),
      onRevoke: (share, name) => {
        // 取り消すと元に戻らない。 押し間違いで消えないように尋ねる。
        updateBuilder({ ...builder, confirming: { kind: '共有を取り消す', share, name } })
        redraw()
      },
      onCopyLink: copyLink,
      onClose: () => {
        updateBuilder({ ...builder, screen: 'デッキを選ぶ', refusal: undefined })
        redraw()
      },
    },
    recipeList: {
      onOrder: requestRecipeList,
      onOpen: (key) => openRecipe(key, true),
      onClose: () => {
        updateBuilder({ ...builder, screen: 'デッキを選ぶ', refusal: undefined })
        redraw()
      },
    },
    recipeView: {
      onCopy: (share) => {
        if (builder.waiting.kind !== '無し') return

        // コピーしたレシピが届いたら、既製デッキのコピーと同じくそのまま組み始める
        // （`deck-builder.ts` の `applyToBuilder`）。
        connection.send({ kind: 'デッキをコピーする', origin: { kind: '共有レシピ', share } })
        updateBuilder({ ...builder, waiting: { kind: 'コピー' }, refusal: undefined })
        redraw()
      },
      onClose: closeRecipeScreens,
    },
  })

  /** 組みかけを捨てて、デッキの一覧に戻る。 */
  function backToList(): void {
    if (checkTimer !== undefined) clearTimeout(checkTimer)
    checkTimer = undefined
    updateBuilder({
      ...builder,
      screen: 'デッキを選ぶ',
      draft: undefined,
      pinned: undefined,
      refusal: undefined,
      modal: undefined,
      editingName: undefined,
    })
    redraw()
  }

  /**
   * リンクをコピーする（ADR-0022）。組み立てるのは呼ぶ側（`recipe.ts` の `shareLinkOf`）——
   * ここはブラウザに渡すだけである。
   *
   * コピーの手立てが無い（対応していないブラウザ、`https` でない）場合は諦める。押した人には
   * 画面に出ている値が見えているので、選んで自分でコピーできる。
   */
  function copyLink(link: string): void {
    void navigator.clipboard?.writeText(link).catch(() => {
      // コピーできなくても、リンクは画面に出ている。
    })
  }

  /**
   * レシピの画面を開く（ADR-0022、`/recipe/<鍵>`）。
   *
   * `pushUrl` は、画面の中で移動した時だけ真にする——URL を直に開いて始まった時は、すでにそこを
   * 指しているので揃え直さない。
   */
  function openRecipe(key: RecipeKey, pushUrl: boolean): void {
    updateBuilder({ ...builder, screen: 'レシピ', viewingRecipe: key, viewingRecipeLoading: true, refusal: undefined })
    connection.send({ kind: 'レシピを見る', recipe: key })
    if (pushUrl) {
      try {
        // 問い合わせ文字列（`location.search`）は残す。 `?server=`・`?participant=` は README
        // が現役の手段として案内している値で、落とすと開いて閉じた後の読み込み直しで消える。
        history.pushState(null, '', recipeUrlOf(key, location.search))
      } catch {
        // URL を揃えられなくても、開くことはできる。
      }
    }
    redraw()
  }

  /** レシピにまつわる画面を出て、デッキの一覧に戻る。開いていた URL も戻す。 */
  function closeRecipeScreens(): void {
    updateBuilder({ ...builder, screen: 'デッキを選ぶ', viewingRecipe: undefined, refusal: undefined })
    // `/recipe/<鍵>` を直に開いていた時だけ戻す。 ほかの場所から来ていれば、URL は元から
    // 触っていない。
    if (location.pathname.startsWith('/recipe/')) {
      try {
        history.replaceState(null, '', closedRecipeUrlOf(location.search))
      } catch {
        // 戻せなくても、画面を閉じることはできる。
      }
    }
    redraw()
  }

  /**
   * ブラウザの「戻る」に応じて、いま出す画面を URL に合わせ直す（ADR-0022）。
   *
   * 一覧からレシピを開いた時にだけ URL を積む（`recipeList.onOpen` の `openRecipe(key, true)`）
   * ので、戻る先が `/recipe/<鍵>` でなくなったら、開いた元の画面（一覧）へ戻す。戻る操作その
   * ものに URL は積み直さない——ブラウザがすでに動かしている。
   */
  function onPopState(): void {
    const key = recipeKeyFromPath(location.pathname)
    if (key !== undefined) {
      openRecipe(key, false)
      return
    }
    if (builder.screen === 'レシピ') {
      updateBuilder({ ...builder, screen: 'レシピの一覧', viewingRecipe: undefined, refusal: undefined })
      redraw()
    }
  }

  /** 一覧を、選んだ並べ方で尋ね直す（ADR-0022）。 */
  function requestRecipeList(order: RecipeListOrder): void {
    updateBuilder({ ...builder, screen: 'レシピの一覧', recipeOrder: order, refusal: undefined })
    connection.send({ kind: 'レシピの一覧を見る', order })
    redraw()
  }

  /**
   * サーバへ送る、選んでいるデッキ。画面に出している選択と揃える（`deck-builder.ts` の `sentChoice`）。
   * 選べないデッキ（自分のデッキは使えないカードが入っているもの、CPU のデッキはそれに加えてルールに
   * 合わないもの）は、選んだままなら、選んでいないものとして送る（ADR-0029）。ルールに合わない自分のデッキは
   * 選べるので、選んでいればそのまま送る。
   */
  const sentDeck = (picked: DeckId | undefined, choosable?: (deck: LobbyDeck) => boolean): DeckId | undefined => {
    const stage = session.stage

    const presets = stage.kind === 'ロビー' ? stage.presets : []
    const restrictions = stage.kind === 'ロビー' ? stage.restrictions : []
    // 画面に出している選択と同じ判定で揃える。
    const judged = judgedRulesOf({ format: chosenFormat, restriction: chosenRestriction }, restrictions)

    return sentChoice(lobbyDecks(session.pool, session.ownedDecks, presets, judged), picked, choosable)
  }

  /**
   * ロビーの見え方の状態を、いま画面に表示するものに合わせる（ADR-0029）。描く前に呼ぶ——描く側は参照するだけにする。
   *
   * - ロビーを出していない間は、開いている「…」を閉じる。切断・繋ぎ直して部屋へ戻る・「デッキ一覧」を開く
   *   でロビーを離れても、戻った時に同じメニューが開いたままにならない。
   * - ページの番号は、描く時に収まる範囲（`pagedOf`）の値を覚え直す。覚え直さないと、範囲外になったあと
   *   件数が増えた時に、急に別のページへ飛ぶ。
   */
  const settleLobbyView = (): void => {
    const stage = session.stage
    const shown = stage.kind === 'ロビー' && lobbyIsShown(session, link, builder)
    // ロビーを出した時に取りに行き、離れたら捨てる。描き直しのたびに呼んでよい（変わった時だけ動く）。
    noticesFeed.settle(shown)
    // 設定の窓は、ロビーを離れたら閉じる。戻った時に開いたままにしない。
    if (!shown) lobbySettingsOpen = false
    if (stage.kind !== 'ロビー' || !shown) {
      lobbyMenu = undefined
      return
    }

    lobbyDeckPage = pagedOf(seatableDecks(session.ownedDecks, stage.presets), lobbyDeckPage, DECKS_PER_PAGE).page
    lobbyRoomPage = roomListView(lobbyView(stage.rooms), lobbyRoomTab, lobbyRoomQuery, lobbyRoomPage).paged.page
  }

  /**
   * スマートフォンの状態を差し替える。エリアのシートが閉じるときは、タップで覚えたカーソルとフォーカスも
   * 捨てる（`phone-area.ts` の `forgetPointerWhenSheetClosed`）。閉じ方はどれでもここを通る。
   */
  const commitPhone = (next: PhoneState): void => {
    forgetPointerWhenSheetClosed(phoneState, next, areaPointer)
    phoneState = next
  }

  /**
   * スマートフォンの状態を、いま画面に出るものに合わせる（ADR-0034）。画面を離れたら、開いていたシートや
   * 畳んだ欄の開閉を最初に戻す。描く前に呼ぶ——描く側は参照するだけにする。`animation` は、いま表示
   * するもの（`animationAt`）。
   */
  const settlePhoneView = (animation: AnimationFrame): void => {
    const stage = session.stage
    const loaded = session.pool !== undefined && session.ownedDecks !== undefined
    const builderOpen = stage.kind === 'ロビー' && link.kind === '繋がっている' && builder.screen !== '閉じている' && loaded
    const board = stage.kind === '打っている' ? stage.board : undefined
    commitPhone(
      settlePhone(phoneState, {
        lobby: lobbyIsShown(session, link, builder),
        deckList: builderOpen && builder.screen === 'デッキを選ぶ',
        editor: builderOpen && builder.screen === 'デッキを組む' && builder.draft !== undefined,
        duel: board !== undefined,
      }),
    )
    // 「このエリアを選ぶ」のシートは、出してよくなくなったら（切断・選択が入れ替わった・無くなった）捨てる。
    // 答えが受け入れられて選択が無くなったときも、ここで閉じる。送ったあとに描き直しが入っても、
    // 選択が同じ参照のうちは閉じない（`session.ts` の `相手の繋がり`）。
    const choice = stage.kind === '打っている' ? stage.choice : undefined
    if (
      phoneState.areaSheet !== undefined &&
      (board === undefined ||
        areaSheetOf(phoneState.areaSheet, board, choice, link.kind === '繋がっている', phoneState.areaSheetSent) === undefined)
    ) {
      commitPhone(reducePhone(phoneState, { kind: 'エリアのシートを閉じる' }))
    }
    // 「選択する」のシートも、同じ決まりで捨てる（`phone-target.ts` の `targetSheetOf`）。
    if (
      phoneState.targetSheet !== undefined &&
      (board === undefined ||
        targetSheetOf(phoneState.targetSheet, board, choice, link.kind === '繋がっている', phoneState.targetSheetSent) === undefined)
    ) {
      commitPhone(reducePhone(phoneState, { kind: '選ぶカードのシートを閉じる' }))
    }
    // 詳細を見ているカードが盤面から見えなくなった（手札に戻って裏向きになった、など）なら、閉じる。
    // 演出の間は、表示している盤面で決定する。後の盤面で見えなくなるカードも、表示している間は開いておく。
    const shown = board === undefined ? undefined : shownBoardOf(animation, board)
    if (phoneState.viewedCard !== undefined && (shown === undefined || !visibleCardViewsIn(shown).has(phoneState.viewedCard.card))) {
      commitPhone(reducePhone(phoneState, { kind: '対戦のカードを閉じる' }))
    }
  }

  /**
   * 対戦画面の、表示している盤面（ADR-0080）に合わせる状態を整える。描く前に呼ぶ。
   *
   * - 演出の間に届いた選択は、追いついた時に払う一覧へ伝える（届いた時点で開く判断も、この時に行う）。
   * - 開いている束が、表示している盤面で空になったら、見るものが無いので閉じる。後の盤面で空になる束も、
   *   表示している盤面に札がある間は開いておく。払う一覧は、払い終えて空になるのを待たずに閉じるかどうかを
   *   届いたもので決定している（`onMessage`）ので、ここでは閉じない。
   */
  const settleDuelView = (animation: AnimationFrame): void => {
    const stage = session.stage
    // 設定の窓は、対戦画面を離れた時と、繋がりが切れた時に、何も送らずに閉じる。戻った時に開いたままにしない（ADR-0087）。
    if (stage.kind !== '打っている' || link.kind !== '繋がっている') duelSettingsOpened = undefined
    // 聞かない設定に戻ったら（保存が断られた時など）、使用するかを聞いていたスクエアを忘れる。覚えたままだと、
    // 確認を有効にし直した時に、押していないのにダイアログが開く（ADR-0087）。
    if (selection.determinationAt !== undefined && !confirmsDetermination(session, preferencesSaving, unsavedConfirmDetermination)) {
      selection = { ...selection, determinationAt: undefined }
    }
    if (stage.kind !== '打っている' || stage.board === undefined) return
    if (payDeferred && animation.caughtUp) {
      payDeferred = false
      if (stage.choice !== undefined) {
        settlePay({ kind: '選んでほしい', board: stage.board, choice: stage.choice, autoOpen: isPhoneWidth() && link.kind === '繋がっている' })
      }
    }
    const shown = shownBoardOf(animation, stage.board)
    if (viewingPile !== undefined && payState === undefined && shown.zones[viewingPile.player][viewingPile.zone].length === 0) {
      viewingPile = undefined
    }
  }

  /** 描き直しに渡す窓口。押した動きで状態を進め、描き直す。 */
  const phoneControl = (): PhoneControl => ({
    state: phoneState,
    send: (action) => {
      commitPhone(reducePhone(phoneState, action))
      redraw()
    },
    settle: (action) => {
      commitPhone(reducePhone(phoneState, action))
    },
  })

  const lobby = (): Lobby => ({
    name: roomName,
    deck: chosenDeck,
    cpuDeck: chosenCpuDeck,
    rules: { format: chosenFormat, restriction: chosenRestriction },
    deckPage: lobbyDeckPage,
    menu: lobbyMenu,
    roomTab: lobbyRoomTab,
    roomQuery: lobbyRoomQuery,
    roomPage: lobbyRoomPage,
    notices: noticesFeed.state(),
    // 描き直しのたびに取り出す。取り出すのは描く時だけ（`redraw` が `lobby()` を呼ぶ時）で、待たされた描き直しには残る。
    noticesPending: noticesFeed.takePending(),
    onNotices: (action) => {
      noticesFeed.send(action)
      redraw()
    },
    onDeckPage: (page) => {
      lobbyDeckPage = page
      lobbyMenu = undefined
      redraw()
    },
    onMenu: (deck) => {
      lobbyMenu = deck
      redraw()
    },
    onRoomTab: (tab) => {
      lobbyRoomTab = tab
      lobbyRoomPage = 0
      redraw()
    },
    onRoomQuery: (query) => {
      lobbyRoomQuery = query
      lobbyRoomPage = 0
      redraw()
    },
    onRoomPage: (page) => {
      lobbyRoomPage = page
      redraw()
    },
    onName: (name) => {
      // 描き直さない。入力欄の値はブラウザが持っていて、覚えるのは描き直しに備えるためである。
      roomName = name
    },
    onDeck: (deck) => {
      // 押して選ぶ行（`lobby-decks.tsx`）は、選んだ行を描き直して表示する。
      chosenDeck = deck
      redraw()
    },
    onCpuDeck: (deck) => {
      chosenCpuDeck = deck
      revealCpuDeck = true
      redraw()
    },
    onFormat: (format) => {
      chosenFormat = format
      // 選んだルールに合わない CPU のデッキと、押せない手の理由が変わるので、描き直す（ADR-0029）。
      redraw()
    },
    onRestriction: (restriction) => {
      chosenRestriction = restriction
      redraw()
    },
    onCreate: (name, against) => {
      // 合言葉を決めるのはサーバなので、入る先はここで決められない（#175）。届いてから分かる。
      pendingRoom = undefined
      lobbyMenu = undefined
      connection.send({
        kind: '部屋を作る',
        name,
        against,
        deck: sentDeck(chosenDeck),
        cpuDeck: sentDeck(chosenCpuDeck, isCpuChoosable),
        format: chosenFormat,
        restriction: chosenRestriction,
      })
    },
    onJoin: (code) => {
      pendingRoom = code
      lobbyMenu = undefined
      connection.send({ kind: '部屋に入る', room: code, deck: sentDeck(chosenDeck) })
    },
    onLeave: () => {
      pendingRoom = undefined
      connection.send({ kind: 'ロビーに戻る' })
    },
    settings: lobbySettingsControl(),
  })

  /** 画面の好みのうち、切り替えた項目の保存を頼む（ADR-0087）。 */
  const savePreferences = (changes: Partial<ScreenPreferences>): void => {
    // 返事を待っている間は、押せない状態で表示している（`settings-window.tsx`）。重ねて送らない。
    if (preferencesSaving !== undefined) return
    preferencesSaving = { ...screenPreferencesOf(session), ...changes }
    connection.send({ kind: '画面の好みを保存する', preferences: changes })
    redraw()
  }

  /** 設定の窓の項目（ADR-0087）。ロビーと対戦画面で同じもの。 */
  const settingsItems = (): Omit<SettingsControl, 'onOpen' | 'onClose'> => {
    const received = session.screenPreferences
    // 返事を待っている間は、頼んだ値で表示する。断られたら頼んだ値を捨てるので、届いている値に戻る。
    const shown = preferencesSaving ?? received
    const choiceOf = (checked: boolean | undefined): SettingChoice | undefined =>
      checked === undefined ? undefined : { checked, waiting: preferencesSaving !== undefined }

    return {
      skipAnimations: choiceOf(shown?.skipAnimations),
      // 画面の好みが届かない接続でも、「決意」の確認は切り替えられる。古いサーバは項目を送らないので表示しない。
      confirmDetermination:
        shown === undefined ? { checked: unsavedConfirmDetermination, waiting: false } : choiceOf(shown.confirmDetermination),
      keptByServer: received !== undefined,
      onSkipAnimations: (skip) => savePreferences({ skipAnimations: skip }),
      onConfirmDetermination: (confirm) => {
        if (session.screenPreferences !== undefined) {
          savePreferences({ confirmDetermination: confirm })
          return
        }
        unsavedConfirmDetermination = confirm
        redraw()
      },
    }
  }

  /** ロビーの設定の窓の状態とメソッド（ADR-0087）。 */
  const lobbySettingsControl = (): LobbySettingsControl => ({
    ...settingsItems(),
    open: lobbySettingsOpen,
    onOpen: () => {
      lobbySettingsOpen = true
      redraw()
    },
    onClose: () => {
      lobbySettingsOpen = false
      redraw()
    },
  })

  /** 対戦画面の設定の窓のメソッド（ADR-0087）。繋がっていて、決着が届いていない間だけ渡す。 */
  const duelSettingsControl = (): SettingsControl | undefined => {
    if (link.kind !== '繋がっている') return undefined
    // 決着の帯は設定の窓より手前に重なるので、決着の後に開くと、帯の奥に表示されて「ロビーに戻る」が押せなく
    // なる。表示している盤面ではなく届いた盤面を参照するのは、最後の演出の間に開いた窓も、帯が表示された時に
    // 奥へ隠れるため。
    if (session.stage.kind === '打っている' && session.stage.board?.result !== undefined) return undefined

    return {
      ...settingsItems(),
      onOpen: () => {
        duelSettingsOpened = {}
        redraw()
      },
      onClose: () => {
        closedByCancel()
        duelSettingsOpened = undefined
        redraw()
        // いつも「設定」のボタンへフォーカスを戻す。ボタンのモードとマウスの操作では、ダイアログの層の決まり
        // （`dialog-focus.ts`）がフォーカスを戻さないため。
        const button = root.querySelector<HTMLElement>('.duel .leave__settings')
        button?.focus({ preventScroll: true })
        // スマートフォンの幅では、ボタンは捨てた「行える手」のシートの中にあり、表示されていないので `focus()` を
        // 受け付けない。もとが無くなっていた時と同じく、押せるものの先頭へ移す。
        const duel = root.querySelector<HTMLElement>('.duel')
        if (duel !== null && document.activeElement !== button) focusFirstPressable(duel)
      },
    }
  }

  /**
   * 描き直す。組み立てられなくても、白い画面にしない。
   *
   * 何が起きたか読み取れないまま止まるのが一番重い（#175 が繋がりについて書いたのと同じことである）。
   * 届いたものが思っていた内容と違うことは起こりうる——画面とサーバは別々に配られ、同時には入れ替わらない
   * （ADR-0013、ADR-0015）。
   *
   * 画面の部品で投げたものは根の部品が受け止める。その外（状態を整える、描いた後に寸法を測る）で
   * 投げたものは根の部品には届かないので、ここで受け止める。
   */
  const redraw = (): void => {
    try {
      settleLobbyView()
      const now = clock()
      const animation = animationAt(timeline, now, { reducedMotion: prefersReducedMotion(), zonesAsCounts: isPhoneWidth() })
      settleDuelView(animation)
      settlePhoneView(animation)
      // 手の置き直しは 1 度だけ。幅が PC のときは、状態を持っていても渡さず、使いもしない——取り出して捨てることもしない。
      let pending: PhonePending | undefined
      let scroll: PhoneScroll | undefined
      if (isPhoneWidth()) {
        const taken = takePending(phoneState)
        pending = taken.pending
        const scrolled = takeScroll(taken.state)
        phoneState = scrolled.state
        scroll = scrolled.scroll
      }
      const phone: PhoneControl | undefined = isPhoneWidth() ? phoneControl() : undefined
      const deckBuilding = building()
      const lobbyControls = lobby()
      // 手の置き場所の目印は、描き直す前に取る。要素は残るので、外れた時だけ戻す（`dialog-focus.ts`）。
      const focusMemory = focusBefore(root)
      // 次に表示が変化する時刻に描き直す。タブが裏に回っている間にタイマーが間引かれても、表に戻った時に
      // 描き直す（`onVisibilityChange`）ので、時計どおりの位置になる。
      // 「考え中」を表示し始める時刻も、同じように描き直す時刻に含める（タイマーを積まない）。
      const thinkingAt = thinkingShowsAt(waitingSince, timeline)
      opponentThinking = thinkingAt !== undefined && animation.caughtUp && now >= thinkingAt
      const changesAt = [animation.nextChangeAt, thinkingAt].filter((at): at is number => at !== undefined && at > now)
      if (animationTimer !== undefined) clearTimeout(animationTimer)
      animationTimer =
        changesAt.length === 0
          ? undefined
          : setTimeout(() => {
              animationTimer = undefined
              redraw()
            }, Math.min(...changesAt) - now)
      const duelNode = duelOf(session, link, animation, picking(), lobbyControls, deckBuilding, duelInteraction(), phone)
      showScreen(root, { kind: '画面', component: screensOf(session, link, lobbyControls, naming(), deckBuilding, phone, duelNode) })
      // スマートフォンのシートの手の置き直しと、外の止め方（ADR-0034）。
      settlePhoneFocus(root, pending)
      settleFocus(root, focusMemory)
      // デッキ構築のタブを替えたあとのページのスクロール。描いて高さが決まってから置く。
      settlePhoneScroll(root, scroll)
      // 対戦画面の盤面を画面に合わせて縮め、捨札・リムーブのつまみの縦の位置を合わせる。描いて高さが決まってから測る。
      // 操作の帯の高さが描き直さずに変わったときも、測り直す。描き直すたびに新しい帯へ付け直す。
      stopWatchingControls()
      stopWatchingControls = () => undefined
      if (phone !== undefined) {
        settlePhoneBoard(root)
        stopWatchingControls = watchControls(root, () => {
          if (isPhoneWidth()) settlePhoneBoard(root)
        })
      }
      // 引いたカードの位置と光を、今の時刻の状態にする。盤面の大きさを合わせた後に測る。
      drawMotion.show(animation.draws, animation.board?.viewer)
      // 拡大した枠は、場面が決定する進み具合を、塗るたびに時計から計算し直す。帯の位置は拡大した枠の位置から測るので、
      // 枠を先に塗る。数値は、帯に重ならない所までずらすので、帯の後に塗る。
      const zoomOptions = { reducedMotion: prefersReducedMotion(), zonesAsCounts: isPhoneWidth() }
      const shownTimeline = timeline
      battleMotion.show((at) => animationAt(shownTimeline, at, zoomOptions).battleZoom, battleAwayDrawn)
      bandMotion.show(animation.bands)
      actMotion.show(animation.act, animation.board?.viewer)
      // 払う一覧を開いた直後は、押した方のゾーンの見出しが見える位置から出す。開き直したときは、前の位置へ戻す。
      if (payScroll !== undefined) {
        const top = payScroll
        payScroll = undefined
        payReveal = undefined
        const area = root.querySelector<HTMLElement>('.picker__zones')
        if (area !== null) area.scrollTop = top
      } else if (payReveal !== undefined) {
        const zone = payReveal
        payReveal = undefined
        revealPayZone(root, zone)
      }
      // 描いたあとに送る。先に送ると、選び直したサムネイルが、まだ選んだ状態に描き直されていない。
      if (revealCpuDeck) {
        revealCpuDeck = false
        revealPickedCpuDeck(root)
      }
    } catch (error) {
      console.error('画面を組み立てられませんでした:', error)
      showScreen(root, { kind: '一行', text: BUILD_FAILED })
    }
  }

  /** 繋がった時に入り直す部屋。ロビーにいるなら無い（ADR-0016、#175）。 */
  const rejoiningRoom = (): RoomCode | undefined => roomOf(session) ?? pendingRoom

  /** 一度でも断られずに何かが届いたか。ログインへ送ったことを忘れるのは一度でよい。 */
  let signedIn = false

  const connection: Connection = connect({
    url: options.url,
    participant: options.participant,
    // 繋ぎ直した時に入り直す先。ロビーにいるなら何も送らない（ADR-0016、#175）。
    rejoining: rejoiningRoom,
    onMessage: (message) => {
      // ログインが要るなら、ログインへ送る（ADR-0019）。
      //
      // 送る前に繋ぎ直しを止める。 サーバは断ったあと接続を閉じるので、止めずにおくと
      // `connection.ts` がそれを切れたものとして扱い、Google へ移るまでの間に「繋がりが
      // 切れました。繋ぎ直しています」を出す。 断られたのは繋がったうえでのことなので、
      // 繋ぎ直しても同じ理由で断られる。送らなかった場合も止めるのは同じ理由である。
      if (message.kind === '行えなかった' && message.reason === NOT_SIGNED_IN) {
        connection.close()
        // 開こうとしていたレシピがあれば、ログインへ送る前に預ける（ADR-0022）。ログインは
        // 別ページ（Google の画面）を経由するので、この画面の JS のメモリ（`pendingRecipe`）は
        // 戻ってきた時には残っていない。`main.ts` が戻ってきたところで拾う。
        if (pendingRecipe !== undefined) rememberPendingRecipe(sessionStorage, pendingRecipe)
        if (goToSignIn(options.signInUrl)) {
          // 移るまでの間、この画面は生きている。 断られたことは出さない——人がすることは
          // 何も無く、次に起きることだけが読めればよい。
          showScreen(root, { kind: '一行', text: 'ログインへ移動しています' })
          return
        }
      } else if (!signedIn) {
        // 断られていないなら入れている。次にログインが要る場面で、また送れるようにしておく。
        signedIn = true
        forgetSignIn()
      }

      session = applyMessage(session, message, nameDraft)
      // 送った手の返事が届いたら、また押せる（#253）。描き直す前に解く。
      settleReplyWait(afterMessage(replyWait, message))
      // 送ったエリア・カードの答えが断られたら、シートを閉じて捨てる。選択は残るので、届いた選択の比べ
      // （`areaSheetOf`・`targetSheetOf`）では閉じない。断りの文は、閉じたあとの画面に表示される（`session.refusal`）。
      if (message.kind === '行えなかった') {
        const refused = reducePhone(reducePhone(phoneState, { kind: 'エリアの答えが断られた' }), { kind: '選ぶカードの答えが断られた' })
        if (refused !== phoneState) {
          closedByCancel()
          commitPhone(refused)
        }
      }
      const wasEditing = builder.screen === 'デッキを組む'
      // コピー・複製の返事は、ロビーにいる時だけ組み始める（ADR-0029）。
      updateBuilder(applyToBuilder(builder, message, session.stage.kind === 'ロビー'))
      // コピーしたデッキが届いて組み始めたなら、そこから確かめる。
      if (!wasEditing && builder.screen === 'デッキを組む') scheduleCheck()
      // ロビーが届いたなら、どの部屋にもいない。入ろうとしていた先は残さない（#175）。
      if (session.stage.kind === 'ロビー' || message.kind === '行えなかった') pendingRoom = undefined
      // `/recipe/<鍵>` を直に開いていた時は、ロビーに着いたところで開く（ADR-0022）。名前を
      // 決める必要があれば（ADR-0020）、そちらが先に済んでからここへ来る。
      if (pendingRecipe !== undefined && session.stage.kind === 'ロビー') {
        const key = pendingRecipe
        pendingRecipe = undefined
        // ログインを持たない立て方では開けない（ADR-0022）。尋ねずに、開けない理由だけを出す
        // （`buildingListViewOf` が `session.pool` を参照して決定する）。
        const loading = session.pool !== undefined
        updateBuilder({ ...builder, screen: 'レシピ', viewingRecipe: key, viewingRecipeLoading: loading, refusal: undefined })
        if (loading) connection.send({ kind: 'レシピを見る', recipe: key })
      }
      // 名前を尋ねられたら、いま付いているものから打ち始められるようにする（ADR-0020）。
      // 打ち込みかけがあれば消さない。 断られて尋ね直された時に、直そうとしていたものが
      // 消えてしまう。
      if (message.kind === '名前を決めてほしい' && nameDraft === '') nameDraft = message.current ?? ''
      if (message.kind === '名前を決めてほしい' && message.reason !== undefined) nameRefusalArrived = true
      // 行える手が入れ替わる時（盤面・選んでほしい・席についた）は、選びかけを捨てる（#94）。届いた
      // 手が変わると、選びかけの手がまだ行えるとは限らない。`相手の繋がり` のような、行える手を変えない
      // ものでは捨てない——ダイアログを読んでいる途中で閉じてしまう。
      if (message.kind === '盤面' || message.kind === '選んでほしい' || message.kind === '席についた') selection = {}
      // 「見る」「選ぶ」の状態は、席についた時点（入り直しを含む）で前の対局のものを持ち越さない。
      // 席は覚えているだけの値なので、次の対局で入れ替わると別の置き場を指してしまう（#207）。
      // 設定の窓も、次の対局には持ち越さない。
      if (message.kind === '席についた') {
        duelSettingsOpened = undefined
        viewingPile = undefined
        pickerPicked = undefined
        boardPicks = []
        listShown = undefined
        dropPayList()
      }
      // 新しい選択が届いたら、選びかけの番号は前の選択のものなので捨てる。番号は選択ごとに
      // 振り直される（ADR-0008）ので、残すと範囲外や別の候補を指しうる。
      if (message.kind === '選んでほしい') {
        pickerPicked = undefined
        listShown = undefined
      }
      // N 枚をまとめて選ばせた続きの選択（ADR-0052）。印を付けたカードを識別子で候補から引き直し、
      // 人の操作なしに送る。見つからなければ（繋ぎ直した先で候補が替わった）、送らずに人に任せる。
      const series = nextSeriesAnswer({ queue: seriesQueue, sending: seriesSending }, message)
      if (message.kind === '選んでほしい' || message.kind === '盤面' || message.kind === '席についた') seriesMarks = []
      seriesQueue = series.queue
      seriesSending = series.sending
      const queuedAnswer = series.answer
      // 決着したら、どちらの状態も残さない。決着後は答えることも束を開くこともできる意味が
      // 無くなる（ADR-0010）うえ、次の対局に持ち越させないための重ねの備えでもある。
      // 開いていた設定の窓も、見る一覧と同じく閉じる（ADR-0087）。
      if (message.kind === '盤面' && message.perspective.result !== undefined) {
        duelSettingsOpened = undefined
        viewingPile = undefined
        pickerPicked = undefined
        listShown = undefined
        dropPayList()
      }
      // 払う一覧は、答えたあとの盤面でいったん閉じ、続く選択が一覧のゾーンの候補を含めば開き直す（ADR-0034）。
      // 盤面だけでは選択が続くか行動が終わったのか分からないので、待たずに、次に届くもので決める。
      // 候補が全部自分のエネルギー・スマッシュにある選択は、何も開いていなくても、届いた時点で払う一覧を開く
      // （スマートフォンの並べ方で、繋がっている間だけ）。
      const stage = session.stage
      if (payState !== undefined && stage.kind !== '打っている') dropPayList()
      else if (stage.kind === '打っている') {
        if (message.kind === '盤面') {
          if (payState !== undefined) {
            const scroll = root.querySelector<HTMLElement>('.picker__zones')?.scrollTop ?? 0
            settlePay({ kind: '盤面', actions: message.actions.length, scroll })
          }
        } else if (message.kind === '選んでほしい' && stage.board !== undefined) {
          // 演出の間は払う一覧を開かず、追いついた時に伝える（`settleDuelView`、ADR-0080）。
          if (!animationAt(timeline, clock()).caughtUp) payDeferred = true
          else {
            settlePay({
              kind: '選んでほしい',
              board: stage.board,
              choice: message.choice,
              autoOpen: isPhoneWidth() && link.kind === '繋がっている',
            })
          }
        } else if (message.kind === '行えなかった') settlePay({ kind: '断られた' })
      }
      // 選択を待たずに盤面が届いたら、待っていた選択はもう続いていない。
      if (message.kind === '盤面') payDeferred = false
      // 開いている束が空になった時に閉じるのは、表示している盤面で決定する（`settleDuelView`）。
      // 席についた時（入り直しを含む）は、前の盤面の並びを持ち越さない。続いて届く盤面の演出の起点
      // （`animateFrom`）で、デュエルの始まりから見せるか、すぐに最新の盤面を表示するかが決まる（ADR-0080）。
      // 開いたまとまりは、入り直しでは忘れず、ロビーに戻った時に忘れる。別のデュエルのログの位置を持ち越さないためである。
      if (message.kind === 'ロビー') logOpen = new Set()
      // 巻き戻した盤面が届いたら、巻き戻された位置のまとまりを閉じる。続く別の手で同じ位置にできたまとまりを、
      // 勝手に開かないためである。
      if (message.kind === '盤面') logOpen = openGroupsWithin(logOpen, message.perspective.log.length)
      if (message.kind === '席についた' || message.kind === 'ロビー') {
        timeline = NO_TIMELINE
        answeredAside = false
        battleMotion.settle()
      }
      // 行える手が入れ替わったら、「盤面を見る」をやめて拡大に戻す。
      if (message.kind === '盤面' || message.kind === '選んでほしい') battleLookAway = false
      // 効果の選択が届いたら、直前の盤面の演出から、まだ確定していない選択の帯を除く。答えは「ひとつ戻る」で取り消せる
      // ので、選んだ行は、操作ログと同じく、確定するまで見せない（ADR-0064）。
      if (message.kind === '選んでほしい' && session.stage.kind === '打っている' && isEffectChoice(message.choice)) {
        timeline = awaitChoice(timeline)
      }
      // バトル中に盤面を選ぶ選択が続いて届いたら、答えた後の「拡大に戻る」を取りやめ、盤面全体を見せたままにする。
      if (message.kind === '選んでほしい' && session.stage.kind === '打っている' && session.stage.board !== undefined) {
        const latest = session.stage.board
        if (isInBattle(latest) && picksOnBoard(latest, choicePicking(latest, message.choice))) timeline = withoutPendingReturn(timeline, clock())
      }
      if (message.kind === '盤面' && session.stage.kind === '打っている') {
        const now = clock()
        // 巻き戻した（`ひとつ戻る`・`取り消す`）盤面と、演出の起点が無い盤面は、`receiveBoards` が演出を打ち切る。
        const shown = latestBoardOf(timeline)
        const atOnce = message.animateFrom === undefined || (shown !== undefined && message.perspective.log.length < shown.log.length)
        timeline = receiveBoards(timeline, message, now, { aside: answeredAside })
        answeredAside = false
        // 演出を表示しない設定なら、届いた盤面の演出をそのまま飛ばす。飛ばした時と同じ扱いにして、表示しない時に
        // だけ通る道を作らない（ADR-0083）。
        const hidden = animationsHidden(session, preferencesSaving)
        if (hidden) timeline = skipAnimations(timeline, now)
        // 打ち切った時は、拡大をやめる・拡大に戻る画面の側の切り替えも、動かさずに済ませる。
        if (atOnce || hidden) battleMotion.settle()
      }
      // 相手を待ち始めた時刻を更新する。待ち続けている間に届いた盤面では、数え直さない（`waitingSinceAfter`）。
      const waitingStage = session.stage
      waitingSince =
        waitingStage.kind === '打っている' && waitingStage.board !== undefined
          ? waitingSinceAfter(
              waitingSince,
              isWaitingForOpponent({ board: waitingStage.board, choosing: waitingStage.choice !== undefined, opponentChoosing: waitingStage.opponentChoosing === true }),
              clock(),
            )
          : undefined
      // 保存を頼んだ画面の好みは、返事か断りが届いたら捨てる。断られた時は、届いている値に戻る（ADR-0083）。
      if (message.kind === '画面の好み' || message.kind === '行えなかった') preferencesSaving = undefined

      // 放棄しか行えない場面は押させずに送る。描いてから送るので、進む前の盤面が一度は
      // 画面に出る。送った結果は次の盤面として届き、そこでまた同じ判断をする。
      //
      // 見るのは盤面が届いた時だけである。 行える手が変わるのは盤面が届いた時だけ
      // （`session.ts`）で、ほかのものが届くたびに見ると、送った手が断られた（`行えなかった`）
      // 後にもう一度同じ手を送ることになり、断られ続ける。
      const automatic = message.kind === '盤面' ? automaticAction(session) : undefined
      const autoMoves: readonly DuelMove[] = [
        ...(automatic === undefined ? [] : [{ kind: '行動する', action: automatic } as const]),
        ...(queuedAnswer === undefined ? [] : [{ kind: '選ぶ', answer: queuedAnswer } as const]),
      ]
      // 人の操作なしに送る手も、返事を待つ（#253）。描く前に待ちに入る。描いた画面には放棄のボタンが
      // 出ており、そのまま押せると、自動で送った放棄に 2 通目が続く。
      if (autoMoves.length > 0) replyWait = WAITING
      redraw()
      for (const move of autoMoves) connection.send(move)
    },
    onLinkChanged: (value) => {
      link = value
      // 画面の好みは、繋がるたびに消して、届くのを待つ（ADR-0083）。
      session = sessionAfterLinkChange(session, value)
      // 保存を頼んでいた分も、繋がりが変化したら返事は来ない。届いた値で表示し直す。
      preferencesSaving = undefined
      // 画面だけが覚える値は、接続の間だけのものなので、既定の値に戻す（ADR-0087）。
      unsavedConfirmDetermination = false
      // 切れたら返事を待つのをやめ、繋ぎ直して入り直す部屋があれば、入り直しの返事が届くまで待つ
      // （#253、`reply-wait.ts` の `afterLinkChange`）。入り直す先は `connection.ts` が送るものと同じに決める。
      settleReplyWait(afterLinkChange(value, rejoiningRoom() !== undefined))
      // 切れたら、聞いている途中のダイアログは何も送らずに閉じる（#249）。繋ぎ直した先で、その手が
      // まだ行えるとは限らない（ADR-0016）。
      if (value.kind !== '繋がっている') {
        selection = {}
        seriesQueue = []
        seriesSending = false
        // 繋ぎ直した先で、払っていた選択が続いているとは限らない。開き直す予定も残さない。
        dropPayList()
      }
      // 切れている間に送ったものは届いていない（`connection.ts`）ので、返事も来ない。待つのを
      // やめて、繋がり直したら確かめ直す。組みかけは画面が持っているので消えない。
      if (value.kind !== '繋がっている') updateBuilder({ ...builder, waiting: { kind: '無し' }, checking: 0 })
      else scheduleCheck()
      redraw()
    },
  })

  // Esc は、ダイアログ・一覧が開いていれば、手がどこにあっても一番上の層の動きに回す（ADR-0033）。
  // 開いていなければ、選びかけを外す（#249）。何も選んでいなければ何もしない。
  const onKeyDown = (event: KeyboardEvent): void => {
    if (isSkipKey(event)) {
      // 押し続けた時のキーの繰り返しでは飛ばさない。飛ばした後に届いた次の盤面の演出まで飛んでしまう。
      if (event.repeat) return
      // CPU とのデュエルの演出の間だけ効く。手がどこにあっても効かせる（対戦画面に文字の入力欄は無い）。
      // それ以外の時は、押したキーを奪わない。
      if (animationsSkippable(session) && !animationAt(timeline, clock()).caughtUp) {
        event.preventDefault()
        skipAnimationNow()
      }
      return
    }
    if (event.key !== 'Escape') return
    // お知らせの窓は、手が窓の外（`body` など）にあっても閉じる。
    if (noticesFeed.state().window !== undefined) {
      noticesFeed.send({ kind: '閉じる' })
      redraw()
      return
    }
    // 設定の窓も、お知らせの窓と同じく閉じる。
    if (lobbySettingsOpen) {
      lobbySettingsOpen = false
      redraw()
      return
    }
    if (escapeTopLayer(root)) return
    // スマートフォンで開いているシート（ログ・行える手）があれば、それを閉じる。選びかけは外さない。
    if (isPhoneWidth() && phoneState.duelSheet !== undefined) {
      phoneState = reducePhone(phoneState, { kind: '対戦のシートを閉じる' })
      redraw()
      return
    }
    deselect()
  }

  // スマートフォンの幅と PC の幅を行き来したら、部品の出入りが変わるので描き直す（ADR-0034）。
  const phoneQuery = window.matchMedia(PHONE_WIDTH_QUERY)
  const onPhoneWidthChange = (): void => {
    // シートを開いたまま PC の幅を経て戻ったら、シートの中へ手を置き直す。
    if (isPhoneWidth()) phoneState = returnedToPhone(phoneState)
    redraw()
  }
  phoneQuery.addEventListener('change', onPhoneWidthChange)
  // 画面の大きさが変わったら、盤面を縮める率とつまみの位置を測り直す（描き直しは要らない）。
  const onResize = (): void => {
    if (isPhoneWidth()) settlePhoneBoard(root)
    drawMotion.repaint()
    // 描き直しと同じく、拡大した枠 → 帯 → 数値の順に塗る。帯の位置は枠の位置から、数値の位置は帯の位置から測る。
    battleMotion.repaint()
    bandMotion.repaint()
    actMotion.repaint()
  }
  window.addEventListener('resize', onResize)
  // 盤面を縦に送った時は、帯の場所（中央エリアと味方エリアの境目）を測り直す。送る要素は画面の幅で違うので、捕捉で受ける。
  const onScroll = (): void => bandMotion.repaint()
  document.addEventListener('scroll', onScroll, { capture: true, passive: true })
  // アドレスバーが出入りしても window の resize は届かないことがある。いま見えている高さ（visualViewport）の
  // 変わり方を見て、測り直す。
  window.visualViewport?.addEventListener('resize', onResize)
  // 手札に触れた指の下のカードを目立たせる（ADR-0034）。root に付けるので、描き直しても付いたまま。
  const unwireFinger = wireFingerOnHand(root, isPhoneWidth)

  // タブが表に戻ったら、その時刻で表示する位置を計算し直す（ADR-0080）。演出は裏に回っている間も
  // 時計どおりに進んでいる。
  const onVisibilityChange = (): void => {
    if (document.visibilityState === 'visible') redraw()
  }
  document.addEventListener('visibilitychange', onVisibilityChange)

  redraw()
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('popstate', onPopState)

  return () => {
    if (animationTimer !== undefined) clearTimeout(animationTimer)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    if (checkTimer !== undefined) clearTimeout(checkTimer)
    dropPayList()
    phoneQuery.removeEventListener('change', onPhoneWidthChange)
    window.removeEventListener('resize', onResize)
    document.removeEventListener('scroll', onScroll, { capture: true })
    window.visualViewport?.removeEventListener('resize', onResize)
    stopWatchingControls()
    drawMotion.stop()
    actMotion.stop()
    bandMotion.stop()
    battleMotion.stop()
    unwireFinger()
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('popstate', onPopState)
    connection.close()
    removeScreen(root)
  }
}

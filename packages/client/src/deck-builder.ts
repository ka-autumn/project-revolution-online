import { CARD_TYPES, COLORS, checkCardLimits, checkDeckForFormat, deckCoverKeyOf } from '@revolution/engine'
import { metadataRowsOf } from './card-metadata.js'
import type {
  CardLimits,
  Color,
  DeckCard,
  DeckId,
  DeckViolation,
  DuelFormat,
  RecipeKey,
  RecipeListOrder,
  ShareId,
  RestrictionChoice,
  ToClient,
  WireCardFace,
  WireDeck,
  WireLobbyRestrictionList,
  WireOwnedDeck,
  WirePoolCard,
  WirePresetDeck,
  WireRoomRules,
} from '@revolution/engine'
import { COLORLESS, emptyFilter } from './pool-filter.js'
import type { PoolFilter } from './pool-filter.js'
import type { SharingState } from './recipe.js'
import type { ChosenRules } from './lobby-screen.js'
import { squareLabel, triggerIconLabel } from './view-model.js'
import type { DetailRow, HandRefusal } from './view-model.js'

/**
 * デッキを組むところ（ADR-0021、#193）。
 *
 * 組んでいるデッキに、ルールの判断は無い。規定を満たしているかを確かめるのはサーバで
 * （`デッキを確かめる`）、ここは届いた不備を読める形にするだけである。保存済みのデッキをロビーで
 * 押す前に示す判定だけは、画面が当てる（`lobbyDecks`、ADR-0029）。数えるのは「いま何枚入れているか」だけで、それは
 * 画面が自分で組んでいるものだからである。
 *
 * 識別子から何も読み取らない（ADR-0021）。引く鍵としてだけ使い、並べる順はカードに印刷されて
 * いる項目で決める。
 */

/**
 * 組みかけのデッキ。保存するまで、サーバの自分のデッキは変わらない。
 *
 * 画面が持ち、読み込み直しても消えないようにブラウザにも置く（`index.ts`）。
 */
export interface DeckDraft {
  /** 上書きする自分のデッキ。まだ保存していない新しいデッキなら `undefined`。 */
  readonly deck: DeckId | undefined
  readonly name: string
  readonly description: string
  /** カードを指す識別子の並び。同じ識別子を並べた数がその枚数になる（`WireOwnedDeck` と同じ）。 */
  readonly cards: readonly string[]
}

/** 新しく作るデッキに、最初から付いている名前。サーバは名前の無いデッキを断る。 */
export const NEW_DECK_NAME = '新しいデッキ'

/**
 * デッキを組むところで、いまどこを見ているか（ADR-0022 で共有とレシピが増えた）。
 *
 * - `閉じている` — ロビーを出している
 * - `デッキを選ぶ` — 自分のデッキと既製デッキを並べ、どれを組むかを選ぶ
 * - `デッキを組む` — 組みかけ（`Builder.draft`）を組んでいる
 * - `自分の共有` — 自分が出した共有を並べ、公開の段階を変えたり取り消したりする
 * - `レシピの一覧` — 「一覧に載せる」共有があるレシピを並べる
 * - `レシピ` — 1 つのレシピ（`Builder.viewingRecipe`）を開き、共有ごとにコピーできる。
 *   `/recipe/<鍵>` を直に開いた時もここに来る
 */
export type BuilderScreen = '閉じている' | 'デッキを選ぶ' | 'デッキを組む' | '自分の共有' | 'レシピの一覧' | 'レシピ'

/**
 * 送ってまだ返事の来ていないもの。
 *
 * 数え上げられるので、列挙で持つ。 保存とコピーを同時に待つことは無い（待っている間は押す口を
 * 出さない）。
 */
export type BuilderWaiting =
  | { readonly kind: '無し' }
  /** 保存の返事を待っている。`sent` は送った時の組みかけで、返ってきたものと見比べる。 */
  | { readonly kind: '保存'; readonly sent: DeckDraft }
  /** コピーの返事を待っている。 */
  | { readonly kind: 'コピー' }

/**
 * 押す前に尋ねていること。戻せないことだけを尋ねる。
 *
 * 画面の中に表示する（`building-dialogs.tsx` の `ConfirmDialog`）。ブラウザの確認ダイアログは使わない。
 * 描き直しをまたいで覚えておけるように、尋ねていることは状態として持つ。
 */
export type BuilderConfirm =
  /** 自分のデッキを消す。消したデッキは戻らない。 */
  | { readonly kind: 'デッキを消す'; readonly deck: DeckId; readonly name: string }
  /** 保存していない変更を捨てて、デッキの一覧に戻る。 */
  | { readonly kind: '変更を捨てる' }
  /** 自分の共有を取り消す（ADR-0022）。取り消した共有は取り消されたまま残り、復活しない。 */
  | { readonly kind: '共有を取り消す'; readonly share: ShareId; readonly name: string }

/**
 * 尋ねる文と、2 つのボタンの見出し。
 *
 * 見出しは、押すと何が起きるかをそのまま書く。 「はい」「いいえ」では、文を読み返さないと
 * どちらを押せばよいかが分からない。
 */
export interface ConfirmView {
  readonly message: string
  /** 進める側。戻せないことをする。 */
  readonly confirmLabel: string
  /** やめる側。何もせずに閉じる。 */
  readonly cancelLabel: string
}

export function confirmView(confirm: BuilderConfirm): ConfirmView {
  switch (confirm.kind) {
    case 'デッキを消す':
      return {
        message: `「${confirm.name}」を削除しますか？ 削除したデッキは戻せません`,
        confirmLabel: '削除する',
        cancelLabel: 'やめる',
      }
    case '変更を捨てる':
      return {
        message: '保存していない変更があります。保存せずに、デッキの一覧に戻りますか？',
        confirmLabel: '保存せずに戻る',
        cancelLabel: '編集を続ける',
      }
    case '共有を取り消す':
      return {
        message: `「${confirm.name}」の共有を取り消しますか？ すでにコピーした人のデッキは残ります`,
        confirmLabel: '取り消す',
        cancelLabel: 'やめる',
      }
  }
}

/** デッキを組むところの状態。サーバから届いたものは持たない——それは `Session` にある。 */
export interface Builder {
  readonly screen: BuilderScreen
  /** 組みかけ。組んでいなければ `undefined`。 */
  readonly draft: DeckDraft | undefined
  /**
   * 確かめる時に当てるルール（ADR-0021）。ロビーで部屋を作る時に選ぶものとは別に持つ。
   *
   * 選ばなければサーバが既定を当てる。部屋を作る時と同じ既定である（`server` の `room.ts` の
   * `rulesFor`）。
   */
  readonly rules: ChosenRules
  /** 詳しく出したままにしているカード。クリックで決める。 */
  readonly pinned: string | undefined
  readonly waiting: BuilderWaiting
  /**
   * 確かめてほしいと送って、まだ返事の来ていない数。0 なら、出ている結果がいまの組みかけのもの
   * である。返事は送った順に届く（`protocol.ts` の `デッキを確かめた`）。
   */
  readonly checking: number
  /** 直前に断られた理由。`Session.refusal` はロビーが届くたびに消えるので、組むところで別に持つ。 */
  readonly refusal: string | undefined
  /** 断られた（`行えなかった`）回数。断りの理由が前と同じでも、新しく断られたことを部品が見分けられるようにする。 */
  readonly refusalCount: number
  /** 尋ねていること。尋ねていなければ `undefined`。 */
  readonly confirming: BuilderConfirm | undefined
  /**
   * プールの絞り込み（`pool-filter.ts`）。別のデッキを開いても外さない——同じ条件で探し続ける
   * ことが多い。
   */
  readonly filter: PoolFilter
  /** 詳しく絞り込むところを開いているか。 */
  readonly filterOpen: boolean
  /**
   * 共有する下書き（ADR-0022）。尋ねていなければ `undefined`。
   *
   * `confirming` と同じ理由でここに持つ——画面は丸ごと描き直されるので、打ち込みかけを状態として
   * 持つ。
   */
  readonly sharing: SharingState | undefined
  /** `レシピの一覧` で選んでいる並べ方（ADR-0022）。 */
  readonly recipeOrder: RecipeListOrder
  /** `レシピ` で開いているレシピの鍵（ADR-0022）。開いていなければ `undefined`。 */
  readonly viewingRecipe: RecipeKey | undefined
  /**
   * `viewingRecipe` を尋ねて、まだ返事が届いていないか（ADR-0022）。
   *
   * `デッキを確かめる` の `checking` と同じ理由でここに持つ。 `レシピ` の返事はどの鍵を尋ねたかを
   * 添えない（送った順に届く前提、`protocol.ts`）ので、違う鍵を続けて開いた時に前の答えを出さない
   * ためにここで待っているかを覚える。
   */
  readonly viewingRecipeLoading: boolean
  /** カード一覧の表示の形（ADR-0028）。 */
  readonly poolView: PoolView
  /**
   * カード一覧で、面を描いている枚数（ADR-0028）。最初の数十枚だけ描き、スクロールで描き足す
   * ——1000 種になったとき、描き直すたびに全部の面を作ると重いため。絞り込みを変えたり表示の形を
   * 切り替えたりしたら、`POOL_BATCH` まで戻す。
   */
  readonly poolShown: number
  /** カードの詳細を開いているか（ADR-0028）。畳んでも中身は保つ——描き直さず class を切り替えるだけ。 */
  readonly detailOpen: boolean
  /** 折りたためる絞り込みの項目のうち、開いているものの名前（ADR-0028）。 */
  readonly openFilterFolds: ReadonlySet<string>
  /**
   * デッキの名前をその場で打ち込んでいる途中の値（ADR-0028）。打ち込んでいなければ `undefined`。
   * ✏️ を押すと入り、Enter で決め、Esc でやめる。
   *
   * `sharing` と同じ理由でここに持つ——打っている最中にロビーの更新などで描き直されても、
   * 打ちかけが消えないようにする。
   */
  readonly editingName: string | undefined
  /**
   * 組むところの帯から開いている窓（ADR-0028）。「ラベル」の窓は #229 が済むまで無い。
   *
   * `confirming` と同じ理由でここに持つ——画面は丸ごと描き直されるので、開いている窓を状態として持つ。
   */
  readonly modal: DeckEditorModal | undefined
  /** デッキ一覧の「デッキを探す」の打ち込み（ADR-0028）。 */
  readonly deckSearch: string
  /** デッキ一覧の「入っている色」の絞り込み。 */
  readonly deckColorFilter: readonly string[]
  /** デッキ一覧の「ラベル」の絞り込み。 */
  readonly deckLabelFilter: readonly string[]
}

/** カード一覧の表示の形（ADR-0028）。 */
export type PoolView = 'カード' | '一覧'

/** 組むところの帯から開く窓（ADR-0028）。 */
export type DeckEditorModal = '解説'

/**
 * カード一覧の表示の形ごとの、一度に描く枚数（ADR-0028）。
 *
 * 1 行表示はカード表示より 1 件が軽いので、多めに描く。枠を埋めきらなくてもよい——末尾が見えて
 * いれば続けて描き足す（`pool-list.tsx` の `PoolList`）。
 */
export const POOL_BATCH: Readonly<Record<PoolView, number>> = { カード: 24, 一覧: 60 }

export function closedBuilder(draft: DeckDraft | undefined = undefined): Builder {
  return {
    screen: '閉じている',
    draft,
    rules: { format: undefined, restriction: undefined },
    pinned: undefined,
    waiting: { kind: '無し' },
    checking: 0,
    refusal: undefined,
    refusalCount: 0,
    confirming: undefined,
    filter: emptyFilter(),
    filterOpen: false,
    sharing: undefined,
    recipeOrder: '新着',
    viewingRecipe: undefined,
    viewingRecipeLoading: false,
    poolView: 'カード',
    poolShown: POOL_BATCH.カード,
    detailOpen: true,
    openFilterFolds: new Set(),
    editingName: undefined,
    modal: undefined,
    deckSearch: '',
    deckColorFilter: [],
    deckLabelFilter: [],
  }
}

/**
 * デッキを開いて組み始める。一覧から開く・新しく作る・コピーや複製が届く、のどの経路でも通す。
 *
 * 窓と名前の打ち込みは前に開いていたデッキのものなので、閉じた状態で始める。
 */
export function startedEditing(builder: Builder, draft: DeckDraft): Builder {
  return {
    ...builder,
    screen: 'デッキを組む',
    draft,
    pinned: undefined,
    refusal: undefined,
    modal: undefined,
    editingName: undefined,
  }
}

/** 空の新しいデッキ。 */
export function newDraft(): DeckDraft {
  return { deck: undefined, name: NEW_DECK_NAME, description: '', cards: [] }
}

/** デッキの名前の長さの上限（`server` の `owned-deck.ts` の `DECK_NAME_LIMIT` と同じ。数えるのはコードポイント）。 */
export const DECK_NAME_LIMIT = 40

/** デッキの解説として受け取る長さの上限（`server` の `owned-deck.ts` の `DECK_DESCRIPTION_LIMIT` と同じ）。 */
export const DECK_DESCRIPTION_LIMIT = 1000

const DUPLICATE_SUFFIX = '（コピー）'

/**
 * 複製したデッキの名前（ADR-0028）。元の名前に「（コピー）」を付ける。
 *
 * 付けると上限を超えるなら、元の名前の末尾を削って収める。利用者は名前を打っていないので、
 * サーバに「40 文字までです」と断られても何を直せばよいか分からないためである。
 */
export function duplicatedDeckName(name: string): string {
  const room = DECK_NAME_LIMIT - [...DUPLICATE_SUFFIX].length
  const kept = [...name.normalize('NFC')].slice(0, room).join('').trimEnd()

  return `${kept}${DUPLICATE_SUFFIX}`
}

/** 自分のデッキを組み直す時の組みかけ。 */
export function draftOf(deck: WireOwnedDeck): DeckDraft {
  return { deck: deck.id, name: deck.name, description: deck.description, cards: deck.cards }
}

/** 識別子ごとの枚数。 */
export function countsOf(cards: readonly string[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>()
  for (const card of cards) counts.set(card, (counts.get(card) ?? 0) + 1)

  return counts
}

/** 1 枚入れる。 */
export function withCard(draft: DeckDraft, key: string): DeckDraft {
  return { ...draft, cards: [...draft.cards, key] }
}

/** 1 枚抜く。入っていなければそのまま。 */
export function withoutCard(draft: DeckDraft, key: string): DeckDraft {
  const index = draft.cards.lastIndexOf(key)
  if (index === -1) return draft

  return { ...draft, cards: draft.cards.filter((_, at) => at !== index) }
}

/** 同じ識別子を同じ枚数ずつ持っているか。並びは比べない——サーバは揃えて残す。 */
function sameCards(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false

  const counts = countsOf(left)
  const others = countsOf(right)
  return [...counts].every(([key, count]) => others.get(key) === count)
}

function sameDraft(left: DeckDraft, right: DeckDraft): boolean {
  return (
    left.deck === right.deck &&
    left.name === right.name &&
    left.description === right.description &&
    sameCards(left.cards, right.cards)
  )
}

/**
 * 保存していない変更があるか。
 *
 * 見比べる先は、届いている自分のデッキである。上書きする先がもう無い（ほかの画面で消した）
 * なら、残っているのは組みかけだけなので、変更があるものとして扱う。
 */
export function hasUnsavedChanges(draft: DeckDraft, owned: readonly WireOwnedDeck[]): boolean {
  if (draft.deck === undefined) return !sameDraft(draft, newDraft())

  const saved = owned.find((deck) => deck.id === draft.deck)
  return saved === undefined || !sameDraft(draft, draftOf(saved))
}

/**
 * 送る前の組みかけ。上書きする先がもう無ければ、新しいデッキとして保存する。
 *
 * 置いておくと、サーバが「そのデッキはありません」と断り続けて、組みかけを残す手立てが無くなる。
 */
export function draftToSave(draft: DeckDraft, owned: readonly WireOwnedDeck[]): DeckDraft {
  if (draft.deck === undefined || owned.some((deck) => deck.id === draft.deck)) return draft

  return { ...draft, deck: undefined }
}

/**
 * 届いたものを、組むところの状態に畳む。
 *
 * 返事は送った順に届くので、何を待っているか（`waiting`・`checking`）を覚えておけば、届いた
 * ものがどれへの返事かが分かる。断られた（`行えなかった`）ら、待っていたものは全部やめる——どれを
 * 断られたかは添えられていないが、どれも、もう返事は来ない。
 *
 * `デッキを保存した` は中身をまるごと添えて届く（ADR-0026）ので、`自分のデッキ` を待たずに
 * ここで組みかけへ反映できる。
 *
 * `inLobby` は、届いた時にロビーにいるか。コピー・複製の返事は、ロビーにいる時だけ組み始める
 * （ADR-0029）——返事を待つ間に部屋へ入っていると、ロビーへ戻った時にロビーではなく組むところが
 * 開いてしまう。待っている状態は解く。複製したデッキは `自分のデッキ` として届くので、組み始めなくても
 * 使用するデッキとデッキの一覧に並ぶ。
 */
export function applyToBuilder(builder: Builder, message: ToClient, inLobby = true): Builder {
  const { waiting } = builder
  switch (message.kind) {
    case 'カードプール': {
      const { filter } = builder
      if (filter.keywords.length === 0) return builder
      const available = new Set<string>(message.cards.flatMap((card) => card.filterKeywords ?? []))
      const keywords = filter.keywords.filter((keyword) => available.has(keyword))
      return keywords.length === filter.keywords.length ? builder : { ...builder, filter: { ...filter, keywords } }
    }
    case 'デッキを保存した':
      if (waiting.kind === '保存') {
        const idAssigned =
          builder.draft === undefined ? undefined : { ...builder.draft, deck: message.deck.id }
        // 送った後に手を加えていなければ、残ったものに合わせる。 サーバは名前の前後の空白を
        // 落とすので、合わせないと保存した直後から変更があるように見える。手を加えていれば、
        // 新しく作ったデッキの識別子だけ受け取り、組みかけはそのまま残す——次からは上書きになる。
        const synced =
          idAssigned !== undefined && sameDraft(idAssigned, { ...waiting.sent, deck: message.deck.id })
            ? draftOf(message.deck)
            : idAssigned
        return { ...builder, draft: synced, waiting: { kind: '無し' } }
      }
      if (waiting.kind === 'コピー') {
        if (!inLobby) return { ...builder, waiting: { kind: '無し' } }
        // コピーした時点では組みかけを触れないので、届いたものをそのまま組み始める。
        return { ...startedEditing(builder, draftOf(message.deck)), waiting: { kind: '無し' } }
      }
      return builder
    case 'デッキを確かめた':
      return { ...builder, checking: Math.max(0, builder.checking - 1) }
    case '共有した':
      // 待っていたのがこの下書きへの返事である時だけ、共有できた画面に切り替える。
      return builder.sharing?.kind === '打ち込み中' && builder.sharing.sending
        ? { ...builder, sharing: { kind: '共有した', share: message.share } }
        : builder
    case 'レシピ':
      // どの鍵への返事かは添えられていない（送った順に届く前提）ので、待っていたことだけを覚える。
      return { ...builder, viewingRecipeLoading: false }
    case '行えなかった': {
      // 尋ねている最中の共有があれば、そこにも理由を出す。 下に出る `refusal`（画面の外）とは
      // 別に、ダイアログの中に出す必要がある——重なった画面の裏に断られた理由が隠れてしまう。
      const sharing =
        builder.sharing?.kind === '打ち込み中' && builder.sharing.sending
          ? { ...builder.sharing, sending: false, refusal: message.reason }
          : builder.sharing
      const refusalCount = builder.refusalCount + 1
      return { ...builder, waiting: { kind: '無し' }, checking: 0, refusal: message.reason, refusalCount, sharing }
    }
    default:
      return builder
  }
}

/** プールのカード 1 種を、組むところに並べる形。 */
export interface PoolRow {
  readonly key: string
  readonly face: WireCardFace
  /** いまデッキに入れている枚数。 */
  readonly count: number
}

/** デッキに入っているカード 1 種。 */
export type DeckRow =
  | ({ readonly kind: '使える' } & PoolRow)
  /**
   * プールに無いカード（取り下げられたもの）。消さずに並べる（ADR-0021）——抜くまで、確かめる
   * ことも保存することもできない（`server` の `owned-deck.ts`）。
   */
  | { readonly kind: '使えない'; readonly key: string; readonly count: number }

/**
 * 並べる順（#193）。種別 → 色 → レベル → 名前。
 *
 * どれもカードに印刷されている項目で、識別子は使わない（ADR-0021）。種別と色の順は engine が
 * 数え上げている順（`CARD_TYPES`・`COLORS`）で、無色は色のあるカードの後に置く。色を 2 つ以上
 * 持つカードは、持っている色を順に比べる。
 */
export function comparePrinted(left: WireCardFace, right: WireCardFace): number {
  return (
    CARD_TYPES.indexOf(left.type) - CARD_TYPES.indexOf(right.type) ||
    compareColors(left.colors, right.colors) ||
    left.level - right.level ||
    left.name.localeCompare(right.name, 'ja')
  )
}

function compareColors(left: readonly string[], right: readonly string[]): number {
  const rank = (colors: readonly string[]): readonly number[] =>
    colors.length === 0 ? [COLORS.length] : colors.map((color) => COLORS.indexOf(color as (typeof COLORS)[number]))
  const [a, b] = [rank(left), rank(right)]
  for (let at = 0; at < Math.min(a.length, b.length); at += 1) {
    const difference = (a[at] ?? 0) - (b[at] ?? 0)
    if (difference !== 0) return difference
  }

  return a.length - b.length
}

function sortedPool(pool: readonly WirePoolCard[]): readonly WirePoolCard[] {
  return [...pool].sort((left, right) => comparePrinted(left.face, right.face))
}

/** プールの一覧。並ぶのはプールにあるものだけ（ADR-0021）。 */
export function poolRows(pool: readonly WirePoolCard[], draft: DeckDraft): readonly PoolRow[] {
  const counts = countsOf(draft.cards)

  return sortedPool(pool).map((card) => ({
    key: card.key,
    face: card.face,
    count: counts.get(card.key) ?? 0,
  }))
}

/** デッキの中身。プールと同じ順に並べ、使えないカードは最後に置く。 */
export function deckRows(pool: readonly WirePoolCard[], draft: DeckDraft): readonly DeckRow[] {
  const counts = countsOf(draft.cards)
  const usable: DeckRow[] = poolRows(pool, draft)
    .filter((row) => row.count > 0)
    .map((row) => ({ kind: '使える', ...row }))
  const known = new Set(pool.map((card) => card.key))
  // 使えないカードは表記が無く、印刷されている項目で並べようがない。入れた順のまま置く。
  const unusable: DeckRow[] = [...counts]
    .filter(([key]) => !known.has(key))
    .map(([key, count]) => ({ kind: '使えない', key, count }))

  return [...usable, ...unusable]
}

/** プールに無いカード（使えなくなったカード）の枚数。同じ識別子の重複はそれぞれ 1 枚と数える。 */
export function unusableCardCount(pool: readonly WirePoolCard[], draft: DeckDraft): number {
  const known = new Set(pool.map((card) => card.key))

  return draft.cards.filter((key) => !known.has(key)).length
}

/** 使えないカードが入っているか。入っていれば、確かめることも保存することもできない。 */
export function hasUnusableCards(pool: readonly WirePoolCard[], draft: DeckDraft): boolean {
  return unusableCardCount(pool, draft) > 0
}

/**
 * デッキに入っている、プールにあるカードの面。枚数ぶん重複する（総合ルール上のカードの実体を
 * 表す）。使えないカード（プールに無いカード）は、印刷されている項目が分からないため含めない。
 */
function usableFacesOf(pool: readonly WirePoolCard[], draft: DeckDraft): readonly WireCardFace[] {
  const byKey = new Map(pool.map((card) => [card.key, card.face] as const))

  return draft.cards.flatMap((key) => {
    const face = byKey.get(key)
    return face === undefined ? [] : [face]
  })
}

/**
 * デッキの内訳・色ごとの枚数・色の構成で数える色（ADR-0028）。無色は黒とは別に数える。
 *
 * 盤面の面の色（`view-model.ts` の `primaryColorOf`）は無色を黒の面で描くが、数えるときに
 * 黒へ寄せると、赤と無色だけのデッキが「赤黒」になってしまう。
 */
export type DeckColor = Color | typeof COLORLESS

/** 数える順。無色は色のあるものの後に置く（`comparePrinted` と同じ）。 */
const DECK_COLORS: readonly DeckColor[] = [...COLORS, COLORLESS]

/** カード 1 種を数える色。複数の色を持つカードは、いまのカードプールに無いので 1 つ目で決める。 */
function deckColorOf(face: WireCardFace): DeckColor {
  return face.colors[0] ?? COLORLESS
}

/** デッキの内訳で使うレベルの段（ADR-0028）。 */
export const LEVEL_BUCKETS: readonly { readonly label: string; readonly matches: (level: number) => boolean }[] = [
  { label: '2-', matches: (level) => level <= 2 },
  { label: '3', matches: (level) => level === 3 },
  { label: '4', matches: (level) => level === 4 },
  { label: '5', matches: (level) => level === 5 },
  { label: '6', matches: (level) => level === 6 },
  { label: '7+', matches: (level) => level >= 7 },
]

/** レベルの段 1 つぶんの、色ごとの枚数。 */
export interface LevelBar {
  readonly label: string
  readonly total: number
  readonly byColor: readonly { readonly color: DeckColor; readonly count: number }[]
}

/**
 * デッキの内訳：レベルの段ごとに、色別の枚数を積み上げグラフにする形で数える（ADR-0028）。
 * 使えないカードは数えない。
 */
export function levelBreakdownOf(pool: readonly WirePoolCard[], draft: DeckDraft): readonly LevelBar[] {
  const faces = usableFacesOf(pool, draft)

  return LEVEL_BUCKETS.map(({ label, matches }) => {
    const inBucket = faces.filter((face) => matches(face.level))
    const byColor = DECK_COLORS.map((color) => ({ color, count: inBucket.filter((face) => deckColorOf(face) === color).length }))

    return { label, total: inBucket.length, byColor }
  })
}

/** 種別 1 つぶんの枚数。 */
export interface TypeCount {
  readonly type: (typeof CARD_TYPES)[number]
  readonly count: number
}

/** デッキの内訳：種別ごとの枚数（ADR-0028）。プールに無い種別も 0 枚として出す。使えないカードは数えない。 */
export function typeCountsOf(pool: readonly WirePoolCard[], draft: DeckDraft): readonly TypeCount[] {
  const faces = usableFacesOf(pool, draft)

  return CARD_TYPES.map((type) => ({ type, count: faces.filter((face) => face.type === type).length }))
}

/** デッキの内訳：スターの合計（ADR-0028）。リバーススターは含めない。使えないカードは数えない。 */
export function starTotalOf(pool: readonly WirePoolCard[], draft: DeckDraft): number {
  return usableFacesOf(pool, draft).reduce((sum, face) => sum + face.stars, 0)
}

/** アーキタイプの自動ラベル（持ち主が選べるのは #229。それまでは自動の分だけ）。 */
export type Archetype = 'アグロ' | 'ミッドレンジ' | 'コントロール'

/**
 * アーキタイプを自動で決めるしきい値（仮の値、ADR-0028）。
 *
 * デッキの平均レベルで区切る。平均が 3.6 以下ならアグロ、4.6 以上ならコントロール、その間は
 * ミッドレンジ。実際のデッキを見て調整する。
 */
const ARCHETYPE_AGGRO_MAX_AVERAGE_LEVEL = 3.6
const ARCHETYPE_CONTROL_MIN_AVERAGE_LEVEL = 4.6

function archetypeOf(faces: readonly WireCardFace[]): Archetype {
  const average = faces.reduce((sum, face) => sum + face.level, 0) / faces.length
  if (average <= ARCHETYPE_AGGRO_MAX_AVERAGE_LEVEL) return 'アグロ'
  if (average >= ARCHETYPE_CONTROL_MIN_AVERAGE_LEVEL) return 'コントロール'

  return 'ミッドレンジ'
}

/**
 * 色の構成：単色なら「◯単」、2 色なら 2 色を並べた名前、3 色以上は「多色」（ADR-0028）。
 * 無色は色に含めない。色のあるカードが 1 枚も無ければ、色の構成は付かない（`undefined`）。
 */
function colorCompositionOf(faces: readonly WireCardFace[]): string | undefined {
  const present = COLORS.filter((color) => faces.some((face) => deckColorOf(face) === color))
  if (present.length === 0) return undefined
  if (present.length === 1) return `${present[0]}単`
  if (present.length === 2) return present.join('')

  return '多色'
}

/** デッキの中身から数えて決まる自動ラベル 1 つ（ADR-0028）。持ち主が選ぶラベル（#229）とは別。 */
export interface AutoDeckLabel {
  readonly group: 'アーキタイプ' | '色の構成'
  readonly label: string
}

/**
 * デッキの中身から自動で付くラベル（ADR-0028）。数えるだけで決まるものだけを付け、ルールの
 * 判断が要るものは付けない。
 *
 * `chosenArchetype` は持ち主がアーキタイプを選んでいるか（#229）。選んでいれば、自動の
 * アーキタイプは付けない。持ち主が選ぶ手段はまだこの画面に無いので、いまは常に `undefined`
 * を渡すことになる。
 */
export function autoLabelsOf(
  pool: readonly WirePoolCard[],
  draft: DeckDraft,
  chosenArchetype: string | undefined,
): readonly AutoDeckLabel[] {
  const faces = usableFacesOf(pool, draft)
  if (faces.length === 0) return []

  const labels: AutoDeckLabel[] = []
  if (chosenArchetype === undefined) labels.push({ group: 'アーキタイプ', label: archetypeOf(faces) })
  const composition = colorCompositionOf(faces)
  if (composition !== undefined) labels.push({ group: '色の構成', label: composition })

  return labels
}

/** 詳しく出すカード 1 種。 */
export interface CardDetail {
  readonly name: string
  /** 面を描くのに要る項目（ADR-0028）。左に出す面はここから組む。 */
  readonly face: WireCardFace
  readonly rows: readonly DetailRow[]
  /** 本文と注記の後に出す属性・収録の行。持たなければ空。 */
  readonly metadataRows: readonly DetailRow[]
  /** 印刷されているテキスト。改行ごとに 1 行（`view-model.ts` の `CardView` と同じ）。 */
  readonly text: readonly string[]
  /** 運用の注記（ADR-0043）。持たなければ空。テキストの下に、別の枠で出す（ADR-0028）。 */
  readonly operationalNote: readonly string[]
}

/** プールに無ければ `undefined`。`isCompact` はスマートフォン用に複数項目を同じ行へまとめる指定。 */
export function cardDetailOf(pool: readonly WirePoolCard[], key: string, isCompact = false, makers: import('@revolution/engine').MakerCatalog = {}): CardDetail | undefined {
  const card = pool.find((each) => each.key === key)
  if (card === undefined) return undefined

  return {
    name: card.face.name,
    face: card.face,
    rows: composeDeckDetailRows(card.face, isCompact),
    metadataRows: composeDeckMetadataRows(card.face, card.expansions, makers),
    text: card.face.text,
    // 持たないカードには項目ごと載らない。古いサーバも送らない。どちらも注記なしとして扱う。
    operationalNote: card.face.operationalNote ?? [],
  }
}

function composeDeckDetailRows(face: WireCardFace, isCompact: boolean): readonly DetailRow[] {
  const colors = face.colors.length === 0 ? '無色' : face.colors.join('・')
  const rows: DetailRow[] = isCompact
    ? [{ label: '種別／レベル／色', value: `${face.type}／${face.level}／${colors}` }]
    : [
        { label: '種別', value: face.type },
        { label: 'レベル', value: String(face.level) },
        { label: '色', value: colors },
      ]
  if (face.type === 'ユニット') {
    if (isCompact) rows.push({ label: 'ＢＰ／ＳＰ', value: `${face.bp}／${face.sp}` })
    else rows.push({ label: 'ＢＰ', value: String(face.bp) }, { label: 'ＳＰ', value: String(face.sp) })
    if (face.moveIcon.length > 0) rows.push({ label: '移動方向', value: face.moveIcon.join('・') })
  }
  return rows
}

function composeDeckMetadataRows(face: WireCardFace, expansions: readonly string[], makers: import('@revolution/engine').MakerCatalog): readonly DetailRow[] {
  const rows: DetailRow[] = []
  if (face.attributes.length > 0) rows.push({ label: '属性', value: face.attributes.join(' | ') })
  rows.push(...metadataRowsOf(face, makers))
  if (expansions.length > 0) rows.push({ label: '収録', value: expansions.join('・') })
  return rows
}

/**
 * カードに書かれていることの全部（詳しく出すところ）。
 *
 * 印刷されている表記だけを持つ。盤面に置かれて初めて決まるもの——支配者・向き・ダメージ・
 * 変更——は持たない。持っていない項目は行ごと出さない。
 *
 * `expansions` は収録（ADR-0028）。エキスパンションは名前で出す——コードは #230 が済むまで無い。
 * 呼ぶ側がエキスパンションを持たない場合（公開ページなど）は省いてよい。
 */
export function printedDetailsOf(face: WireCardFace, expansions: readonly string[] = [], makers: import('@revolution/engine').MakerCatalog = {}): readonly DetailRow[] {
  const rows: DetailRow[] = [
    { label: '種別', value: face.type },
    { label: 'レベル', value: String(face.level) },
    { label: '色', value: face.colors.length === 0 ? '無色' : face.colors.join('・') },
  ]
  if (face.type === 'ユニット') {
    rows.push({ label: 'ＢＰ', value: String(face.bp) }, { label: 'ＳＰ', value: String(face.sp) })
    if (face.moveIcon.length > 0) rows.push({ label: 'ムーブアイコン', value: face.moveIcon.join('・') })
  }
  if (face.type === 'トラップ') {
    rows.push({ label: 'トリガーアイコン', value: triggerIconLabel(face.triggerIcon, (square) => squareLabel('先攻', square)) })
  }
  if (face.stars > 0) rows.push({ label: 'スター', value: String(face.stars) })
  if (face.reverseStars > 0) rows.push({ label: 'リバーススター', value: String(face.reverseStars) })
  // 古いサーバは `keywords` を送らない（`view-model.ts` の `faceFieldsOf` と同じ備え）。
  const keywords = (face.keywords as WireCardFace['keywords'] | undefined) ?? []
  if (keywords.length > 0) rows.push({ label: 'キーワード', value: keywords.join('・') })
  if (face.attributes.length > 0) rows.push({ label: '属性', value: face.attributes.join(' | ') })
  rows.push(...metadataRowsOf(face, makers))
  if (expansions.length > 0) rows.push({ label: '収録', value: expansions.join('・') })

  return rows
}

/**
 * 確かめた結果の出し方。
 *
 * 数え上げられるので、列挙で持つ。 「まだ分からない」と「満たしている」を空の並びで兼ねると、
 * 返事を待っている間に満たしているように見える。
 */
export type CheckView =
  | { readonly kind: '確かめている' }
  | { readonly kind: '確かめられない'; readonly reason: string }
  | { readonly kind: '満たしている' }
  | { readonly kind: '満たしていない'; readonly lines: readonly string[] }

/**
 * 確かめた結果を、組むところに出す形にする。
 *
 * `checking` は、いまの組みかけへの返事をまだ待っているか。送った数（`Builder.checking`）だけで
 * なく、送る前に間を置いている間も待っている（`index.ts`）。
 */
export function checkView(
  draft: DeckDraft,
  checking: boolean,
  checked: readonly DeckViolation[] | undefined,
  pool: readonly WirePoolCard[],
): CheckView {
  const unusableCount = unusableCardCount(pool, draft)
  if (unusableCount > 0) {
    return {
      kind: '確かめられない',
      reason: `使えなくなったカードが ${unusableCount} 枚入っています。下の一覧の「抜く」で外すまで、規定を確かめることも保存することもできません`,
    }
  }
  if (checking || checked === undefined) return { kind: '確かめている' }
  if (checked.length === 0) return { kind: '満たしている' }

  return { kind: '満たしていない', lines: checked.map(violationLine) }
}

/** 不備 1 つを読める文にする。「あと何枚」をそのまま出す（ADR-0021）。 */
export function violationLine(violation: DeckViolation): string {
  switch (violation.kind) {
    case '枚数不足':
      return `あと ${violation.minimum - violation.count} 枚足りません（${violation.minimum} 枚以上）`
    case '同名の入れすぎ':
      return `「${violation.name}」が ${violation.count} 枚入っています（${violation.maximum} 枚まで）`
    case 'スターアイコンの入れすぎ':
      return `スターアイコンが ${violation.stars} 個あります（${violation.maximum} 個まで）`
    case '禁止／制限の入れすぎ':
      return violation.maximum === 0
        ? `禁止カード「${violation.name}」が入っています`
        : `制限カード「${violation.name}」が ${violation.count} 枚入っています（${violation.maximum} 枚まで）`
    // この画面が知らない種類（#285）。サーバが先に新しくなると、開いたままの画面に届く。
    // 規定を満たしていないことと件数は種類を見ずに出るので、行だけが空になる。件数と行の数が
    // 合うよう、読めなかったことを 1 行にする。
    default:
      violation satisfies never
      return '（表示できない不備）'
  }
}

/** デッキ 1 つの、色ごとの枚数。0 枚の色は持たない。 */
export interface DeckColorCount {
  readonly color: DeckColor
  readonly count: number
}

/**
 * 自分のデッキの表紙のカード（ADR-0028）。一番多く入れたカード（同じ枚数ならレベルの高いもの）。
 *
 * パートナーカードを表紙のカードにする分は #228 が済むまで無い——それまではこれだけで決める。使えない
 * カード（プールに無いカード）は、印刷されている項目が分からないので表紙にはしない。
 */
function coverCardOf(pool: readonly WirePoolCard[], cards: readonly string[]): WireCardFace | undefined {
  const byKey = new Map(pool.map((card) => [card.key, card.face] as const))
  const key = deckCoverKeyOf(cards, (each) => byKey.get(each)?.level)

  return key === undefined ? undefined : byKey.get(key)
}

/** コピー元に並べる既製デッキ 1 つ（ADR-0028）。 */
export interface PresetRow {
  readonly id: DeckId
  readonly name: string
  /** 表紙のカードの面。`undefined` ならカードの裏面を出す。 */
  readonly cover: WireCardFace | undefined
}

/**
 * 既製デッキの表紙のカードを、プールから引く。選ぶのはサーバで、届くのは識別子だけ（`WirePresetDeck`）。
 * 付いていない時（表紙にできるカードが無い・古いサーバ）と、プールに無い識別子を指している時、
 * プールがまだ届いていない時は、`cover` を `undefined` にして裏面を出す。
 */
export function presetRows(pool: readonly WirePoolCard[] | undefined, presets: readonly WirePresetDeck[]): readonly PresetRow[] {
  const byKey = new Map((pool ?? []).map((card) => [card.key, card.face] as const))

  return presets.map((preset) => ({
    id: preset.id,
    name: preset.name,
    cover: preset.cover === undefined ? undefined : byKey.get(preset.cover),
  }))
}

function colorCountsOf(pool: readonly WirePoolCard[], cards: readonly string[]): readonly DeckColorCount[] {
  const faces = usableFacesOf(pool, { deck: undefined, name: '', description: '', cards })

  return DECK_COLORS.map((color) => ({ color, count: faces.filter((face) => deckColorOf(face) === color).length })).filter(
    (each) => each.count > 0,
  )
}

/** 自分のデッキを選ぶところに並べる 1 つ（ADR-0028）。 */
export interface OwnedDeckRow {
  readonly id: DeckId
  readonly name: string
  readonly description: string
  readonly count: number
  readonly cover: WireCardFace | undefined
  readonly colorCounts: readonly DeckColorCount[]
  readonly labels: readonly AutoDeckLabel[]
  /**
   * 使えないカード（プールに無いカード）が入っているか。入っていると、サーバは保存を断るので
   * 複製できない（`duplicatedDeckName` と同じく ADR-0028 の複製の項）。
   */
  readonly hasUnusable: boolean
}

/** 自分のデッキの一覧。届いた順のまま並べる。 */
export function ownedDeckRows(pool: readonly WirePoolCard[], decks: readonly WireOwnedDeck[]): readonly OwnedDeckRow[] {
  return decks.map((deck) => ({
    id: deck.id,
    name: deck.name,
    description: deck.description,
    count: deck.cards.length,
    cover: coverCardOf(pool, deck.cards),
    colorCounts: colorCountsOf(pool, deck.cards),
    // 持ち主が選ぶアーキタイプは #229 が済むまで無いので、自動の分だけになる。
    labels: autoLabelsOf(pool, draftOf(deck), undefined),
    hasUnusable: hasUnusableCards(pool, draftOf(deck)),
  }))
}

/** デッキ一覧の「入っている色」で選べるもの。実際にどれかのデッキが持つ色だけを並べる。 */
export function deckColorChoices(rows: readonly OwnedDeckRow[]): readonly DeckColor[] {
  return DECK_COLORS.filter((color) => rows.some((row) => row.colorCounts.some((each) => each.color === color)))
}

/** デッキ一覧の「ラベル」で選べるもの。実際にどれかのデッキに付いているラベルだけを並べる。 */
export function deckLabelChoices(rows: readonly OwnedDeckRow[]): readonly AutoDeckLabel[] {
  const seen: AutoDeckLabel[] = []
  for (const label of rows.flatMap((row) => row.labels)) {
    if (!seen.some((each) => each.label === label.label)) seen.push(label)
  }

  return seen
}

/**
 * デッキ一覧の探す（ADR-0028）。名前・入っている色・自動のラベルで絞り込む。同じ軸の中は
 * 「どれか」（`pool-filter.ts` と同じ考え方）。
 */
export function filterOwnedDeckRows(
  rows: readonly OwnedDeckRow[],
  search: string,
  colors: readonly string[],
  labels: readonly string[],
): readonly OwnedDeckRow[] {
  const term = search.trim()

  return rows.filter(
    (row) =>
      (term === '' || row.name.includes(term)) &&
      (colors.length === 0 || row.colorCounts.some((each) => colors.includes(each.color))) &&
      (labels.length === 0 || row.labels.some((each) => labels.includes(each.label))),
  )
}

/**
 * 席に着く時に選べるデッキ（ADR-0021、#194）。並ぶのは自分のデッキである。
 *
 * 既製デッキは並ばない。コピーして自分のデッキにしてから使う（ADR-0022）。
 *
 * 自分のデッキが届いていなければ、既製デッキを並べる。 届かないのは、デッキを持てない
 * 立て方だからである（ログインが無い、ADR-0021）。そこで何も並べないと、手元で 2 人ぶん試す時に
 * 両方の席が同じデッキに固定される。サーバもその人には既製デッキを引かせるので、出るものと
 * 座れるものがずれない。
 */
export function seatableDecks(
  decks: readonly WireOwnedDeck[] | undefined,
  presets: readonly WireDeck[],
): readonly WireDeck[] {
  return decks === undefined ? presets : decks.map((deck) => ({ id: deck.id, name: deck.name }))
}

/**
 * ロビーで選んだ状態にするデッキ（#194）。もう無いデッキは選ばない。
 *
 * 自分で選んだものを優先し、選んでいなければサーバが決めた既定（`ロビー` の `chosen`）を使う。
 * どちらも、いま並んでいるもの（`seatableDecks`）の中にある時だけ選ぶ——消したデッキを
 * 選んだ状態のままにすると、座れないものが選ばれて見える。デッキを消した後にロビーが届き直すまでの
 * 間がそれにあたる。
 */
export function seatedChoice(
  shown: readonly WireDeck[],
  picked: DeckId | undefined,
  standing: DeckId | undefined,
): DeckId | undefined {
  const alive = (id: DeckId | undefined): boolean => id !== undefined && shown.some((deck) => deck.id === id)
  if (alive(picked)) return picked

  return alive(standing) ? standing : undefined
}

/**
 * ロビーで選べる、自分のデッキか（ADR-0029）。使えないカードが入っているデッキは選べない。
 *
 * どのルールでも、席に着く時にサーバが断る（`server` の `room.ts` の `refusalOfDeck`）。押せる形で出すと、
 * 押して初めて断られる。選んでいるルールに合わないことは、ここでは理由にしない——自分のデッキは作る時にも
 * 入る時にも使い、合うかどうかは着く先のルールで変わる。中身が届かないデッキ（組めない立て方の既製デッキ）は、
 * 判定できないので選べるものとして扱う。
 */
export function isChoosable(deck: LobbyDeck): boolean {
  return !deck.hasUnusable
}

/**
 * ロビーで選べる、CPU のデッキか（ADR-0029）。使えないカードが入っているか、選んでいるルールに合わない
 * デッキは選べない。CPU のデッキは CPU 戦でしか使わず、そのルールは選んでいるルールだけだからである。
 */
export function isCpuChoosable(deck: LobbyDeck): boolean {
  return deck.refusal === undefined
}

/** `seatableDecks` のうち、`choosable` で選べるもの。`seatedChoice` に渡して、選べないデッキを選んだ状態にしない。 */
export function choosableDecks(
  shown: readonly WireDeck[],
  decks: readonly LobbyDeck[],
  choosable: (deck: LobbyDeck) => boolean = isChoosable,
): readonly WireDeck[] {
  const unchoosable = new Set(decks.filter((deck) => !choosable(deck)).map((deck) => deck.id))

  return shown.filter((deck) => !unchoosable.has(deck.id))
}

/**
 * サーバへ送る、選んでいるデッキ。画面に出している選択と揃える。
 *
 * 選べないデッキ（`choosable` が偽）を選んだままなら、選んでいないものとして送る（画面は選んでいない
 * ものとして出している）。そのあとにどのデッキで座るかは、選んでいない時と同じくサーバが決める。
 * ルールに合わない自分のデッキは選べるので、選んでいればそのまま送る。
 */
export function sentChoice(
  decks: readonly LobbyDeck[],
  picked: DeckId | undefined,
  choosable: (deck: LobbyDeck) => boolean = isChoosable,
): DeckId | undefined {
  const deck = decks.find((each) => each.id === picked)

  return deck !== undefined && !choosable(deck) ? undefined : picked
}

/**
 * ロビーの使用するデッキ・CPUが使用するデッキに並べる 1 つ（ADR-0029）。
 *
 * 表紙のカード・色・ラベルはデッキ一覧と同じもの（ADR-0028）だが、「色の構成」のラベルは出さない——すぐ横に
 * 色のアイコンを出していて、同じことを 2 度言うことになるためである。
 */
export interface LobbyDeck {
  readonly id: DeckId
  readonly name: string
  /** 表紙のカードの面。`undefined` ならカードの裏面を出す。 */
  readonly cover: WireCardFace | undefined
  /** 入っている色。色ごとのアイコンで並べる。数は出さない。 */
  readonly colors: readonly DeckColor[]
  readonly labels: readonly AutoDeckLabel[]
  /**
   * デッキ構築・複製・共有・削除ができるか。デッキを持てない立て方で並ぶ既製デッキは、中身が
   * 届かず、組んでも残す場所が無い（ADR-0021）のでできない。
   */
  readonly manageable: boolean
  /** 使えないカードが入っているか。入っていると、サーバは保存を断るので複製できない。 */
  readonly hasUnusable: boolean
  /**
   * 入っているカードの面（枚数ぶん重複する）。部屋のルールで判定し直すために持つ
   * （`deckRefusal`）。中身が届かないデッキは `undefined`。使えないカードは含まない。
   */
  readonly faces: readonly WireCardFace[] | undefined
  /**
   * 選んでいるルールで通らない理由 1 つ。通るなら `undefined`（ADR-0029）。使えないカードを先に見て、
   * そうでなければルールの不備の先頭を出す（`deckRefusal`）。CPU のデッキが選べるかを決める
   * （`isCpuChoosable`）。自分のデッキの行には出さず、作る・CPU戦の押せない理由に使う。
   */
  readonly refusal: string | undefined
}

/**
 * ロビーでデッキを判定するルール（ADR-0029、#243）。席に着く時にサーバが当てる判定
 * （`server` の `room.ts` の `violationsUnder`）の、画面から見える分である。
 *
 * サーバが通すデッキを、画面が断らない。材料が足りない時は、判定しないほうへ倒す。
 * `limits` が `undefined` なのは、当てる上限が無い（制限なし）か、届いていない（古いサーバ・
 * ロビーに載っていないリスト）時である。
 */
export interface JudgedRules {
  readonly format: DuelFormat
  readonly limits: CardLimits | undefined
}

/** 届いた上限の並びを、判定が読む形（カード名 → 枚数）にする。届いていなければ `undefined`。 */
function limitsOf(list: WireLobbyRestrictionList | undefined): CardLimits | undefined {
  // 古いサーバは `limits` を付けてこない。型の上では必ずあることになっているが、届いたものは何でもありうる。
  const limits = list?.limits as WireLobbyRestrictionList['limits'] | undefined
  if (limits === undefined) return undefined

  return Object.fromEntries(limits.map((each) => [each.name, each.limit]))
}

/**
 * ロビーで選んでいるルールを、判定するルールにする。選ばなかったものは、サーバと同じ既定にする
 * （`room.ts` の `rulesFor`）——形式は構築戦、リストは先頭のもの（無ければ制限なし）。選ぶところ
 * （`rules-picker.tsx` の `RulesPicker`）も同じ既定を選んだ形で表示するので、表示と判定がずれない。
 */
export function judgedRulesOf(chosen: ChosenRules, restrictions: readonly WireLobbyRestrictionList[]): JudgedRules {
  const format = chosen.format ?? '構築戦'
  const restriction: RestrictionChoice | undefined = chosen.restriction ?? (restrictions[0] === undefined ? undefined : { kind: '禁止／制限リスト', id: restrictions[0].id })
  if (restriction === undefined || restriction.kind === '制限なし') return { format, limits: undefined }

  return { format, limits: limitsOf(restrictions.find((each) => each.id === restriction.id)) }
}

/** 部屋のルールを、判定するルールにする。部屋のリストの上限は、ロビーに載っているものから引く。 */
export function judgedRulesOfRoom(rules: WireRoomRules, restrictions: readonly WireLobbyRestrictionList[]): JudgedRules {
  if (rules.restriction.kind === '制限なし') return { format: rules.format, limits: undefined }

  const id = rules.restriction.id
  return { format: rules.format, limits: limitsOf(restrictions.find((each) => each.id === id)) }
}

/** 使えないカードが入っているデッキの、選べない理由（ADR-0029）。 */
export const UNUSABLE_REASON = '使えないカードが入っています'

/**
 * 自分のデッキを選べていないことの理由（ADR-0029）。デッキが 1 つも無ければ無いことを、あっても
 * 全部が使用不可なら選べるものが無いことを、選べるものがあれば選ぶことを言う。
 */
export function noDeckReason(decks: readonly LobbyDeck[]): string {
  if (decks.length === 0) return 'デッキがありません'

  return decks.some(isChoosable) ? 'デッキを選んでください' : '使えるデッキがありません'
}

/** CPU のデッキを選べていないことの理由（ADR-0029）。選べるものが無ければ無いことを、あれば選ぶことを言う。 */
export function noCpuDeckReason(decks: readonly LobbyDeck[]): string {
  return decks.some(isCpuChoosable) ? 'CPUが使用するデッキを選んでください' : 'CPUが使用できるデッキがありません'
}

/**
 * 「対戦部屋を作成する」を押せない理由。押せるなら `undefined`（ADR-0029）。選んでいる自分のデッキを、
 * 選んでいるルールで判定する（`decks` の `refusal` が、そのルールで当てた結果である）。
 */
export function createRefusal(decks: readonly LobbyDeck[], chosenDeck: DeckId | undefined): HandRefusal | undefined {
  const seated = decks.find((deck) => deck.id === chosenDeck)
  if (seated === undefined) return { reason: noDeckReason(decks), outOfRules: false }

  return seated.refusal === undefined ? undefined : { reason: seated.refusal, outOfRules: true }
}

/**
 * 「CPUと対戦する」を押せない理由 1 つ。押せるなら `undefined`（ADR-0029）。自分のデッキを選べているか、
 * 選んでいるルールに合うか、CPU のデッキを選べているか、の順に見る。CPU のデッキは選べた時点で選んでいる
 * ルールに合っているので、ルールは見ない。
 */
export function cpuRefusal(
  decks: readonly LobbyDeck[],
  chosenDeck: DeckId | undefined,
  chosenCpuDeck: DeckId | undefined,
): HandRefusal | undefined {
  const own = createRefusal(decks, chosenDeck)
  if (own !== undefined) return own

  return chosenCpuDeck === undefined ? { reason: noCpuDeckReason(decks), outOfRules: false } : undefined
}

/**
 * 「参加」を押せない理由。押せるなら `undefined`（ADR-0029）。選んでいる自分のデッキを、その部屋のルールで
 * 判定する。ロビーで選んでいるルールには左右されない。
 */
export function joinRefusal(
  decks: readonly LobbyDeck[],
  chosenDeck: DeckId | undefined,
  rules: JudgedRules,
): HandRefusal | undefined {
  const seated = decks.find((deck) => deck.id === chosenDeck)
  if (seated === undefined) return { reason: noDeckReason(decks), outOfRules: false }

  const reason = deckRefusal(seated, rules)

  return reason === undefined ? undefined : { reason, outOfRules: true }
}

/**
 * デッキがルールで通らない理由 1 つ。通るか、判定する材料が無ければ `undefined`（ADR-0029）。
 *
 * 使えないカードを先に見る。どのルールでも使えないので、ルールの不備より先に言う。ルールの不備は、
 * サーバが並べる順（形式の規定、禁止／制限リスト）の先頭を、デッキを組む画面と同じ書き方で出す。
 */
export function deckRefusal(deck: Pick<LobbyDeck, 'hasUnusable' | 'faces'>, rules: JudgedRules): string | undefined {
  if (deck.hasUnusable) return UNUSABLE_REASON
  if (deck.faces === undefined) return undefined

  const faces: readonly DeckCard[] = deck.faces
  const [first] = [...checkDeckForFormat(faces, rules.format), ...(rules.limits === undefined ? [] : checkCardLimits(faces, rules.limits))]

  return first === undefined ? undefined : violationLine(first)
}

/**
 * ロビーに並べるデッキ（ADR-0029）。並びは `seatableDecks` と同じで、選べるものは届いたものだけ
 * である（ADR-0021）。
 *
 * 中身が届かないデッキ（組めない立て方で並ぶ既製デッキ）は、表紙のカードをカードの裏面にし、
 * 色・ラベルを出さない。既製デッキの `cover` は届くが、ここでは使わない。色とラベルは届かないので、
 * 表紙のカードだけ出しても、自分のデッキの行と並びが揃わないため。
 */
export function lobbyDecks(
  pool: readonly WirePoolCard[] | undefined,
  owned: readonly WireOwnedDeck[] | undefined,
  presets: readonly WireDeck[],
  rules: JudgedRules,
): readonly LobbyDeck[] {
  const nameOnly = (deck: WireDeck): LobbyDeck => ({
    id: deck.id,
    name: deck.name,
    cover: undefined,
    colors: [],
    labels: [],
    manageable: false,
    hasUnusable: false,
    faces: undefined,
    refusal: undefined,
  })
  if (owned === undefined) return presets.map(nameOnly)
  if (pool === undefined) return owned.map(nameOnly)

  const rows = ownedDeckRows(pool, owned)

  return owned.map((deck, index) => {
    const row = rows[index]
    // `ownedDeckRows` は届いた順のまま、同じ数だけ返す。
    if (row === undefined) return nameOnly(deck)

    const judged = { hasUnusable: row.hasUnusable, faces: usableFacesOf(pool, draftOf(deck)) }

    return {
      id: row.id,
      name: row.name,
      cover: row.cover,
      colors: row.colorCounts.map((each) => each.color),
      labels: row.labels.filter((label) => label.group !== '色の構成'),
      manageable: true,
      ...judged,
      refusal: deckRefusal(judged, rules),
    }
  })
}

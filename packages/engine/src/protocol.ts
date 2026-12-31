import type { CourageAbility, HopeAbility, NamedKeyword } from './ability.js'
import type { Square, SquareIndex } from './board.js'
import type { CardType, Color } from './card.js'
import type { DeckViolation, DuelFormat } from './deck.js'
import { cardsIn } from './duel.js'
import type { CardId, CardInstance, CourageConditionMet, DuelState, TrapConditionMet } from './duel.js'
import type { DeclineConsequence, MayAction, UnitOnSquare } from './effect.js'
import { applyLegalActionRecording } from './legal-action.js'
import type { LegalAction } from './legal-action.js'
import { areaRowOf, cardIdOf, squareOf } from './log.js'
import type { DuelEvent } from './log.js'
import { isRevealingHidden, visibleIdsOf } from './perspective.js'
import type { PassOutcome } from './progress.js'
import { PLAYERS } from './player.js'
import type { Player } from './player.js'
import { CONFIRMATION } from './resolve.js'
import type { ChoiceMay, ChoicePurpose, ChoiceSeries, Chooser } from './resolve.js'
import { instanceToWire } from './wire.js'
import type { WireCardFace, WireCardInstance, WireEventBreak, WirePerspective } from './wire.js'
import { PLAYER_ZONES } from './zone.js'
import type { PlayerZone } from './zone.js'

/**
 * サーバとクライアントがやりとりする値（ADR-0008）。
 *
 * ここにあるのは形だけで、送る手立ては持たない。エンジンは I/O を持てない（ADR-0001）。
 * それでもエンジンに置いているのは、サーバとクライアントが共有しているのがエンジンだけで
 * あり、両側が同じ語彙を持てる場所がほかに無いためである。
 *
 * `LegalAction` がそのまま載るのは、カードを識別子で、スクエアを行と列で指しているからで
 * ある（`legal-action.ts`）。盤面と違って、カードそのものを含んでいない。
 */

/** 2 人を繋ぐための合言葉。最初の完走ではアカウント認証を作らない（#17）。 */
export type RoomCode = string

/** 部屋を作る時に決める、どちらを相手にするか。 */
export type OpponentKind = '人間' | 'CPU'

/**
 * 席に持ち込めるデッキ 1 つを指す識別子（ADR-0021）。
 *
 * 公開側にとってはただの文字列である。 何を指すかも、どんなデッキがあるかも知らない
 * （ADR-0002）。読み取らずに、そのまま返す鍵として扱う——並べ替えにも絞り込みにも使わない。
 */
export type DeckId = string

/**
 * 席に着く時に選べるデッキ 1 つ（ADR-0021）。
 *
 * 名前が付いているのは人が選ぶためで、指すのは識別子のほうである。名前は重なりうるし、
 * 渡す側が変えれば次に繋いだ時から変わる（カードの表記と同じで、値はサーバから届く）。
 */
export interface WireDeck {
  readonly id: DeckId
  readonly name: string
}

/**
 * コピー元として並ぶ既製デッキ 1 つ（ADR-0028）。`WireDeck` に、表紙のカードを添える。
 *
 * 既製デッキの中身は画面に届かないので、表紙のカードはサーバが選んで識別子で渡す（選び方は engine の
 * `deckCoverKeyOf`。自分のデッキの表紙のカードと同じ）。付いてこないことがある——表紙にできるカードが
 * 無い時と、古いサーバの時。その時は裏面を出す。
 */
export interface WirePresetDeck extends WireDeck {
  /** 表紙のカードの識別子（プールの `WirePoolCard.key`）。 */
  readonly cover?: string
}

/**
 * 持ち主が組んだデッキ 1 つ（ADR-0021）。持ち主にだけ届く。
 *
 * 持つのはカードを指す識別子の並びだけで、カードのデータは写し取らない。カードの実装が直れば、
 * 既にあるデッキも直ったデータで見える。並びは保存したときに揃えてあるので、置いた順ではない。
 *
 * どのルールで組んだかを持たない。 ルールを持つのは部屋の側である（ADR-0021）。
 */
export interface WireOwnedDeck {
  readonly id: DeckId
  readonly name: string
  /** 持ち主が書いた解説。空でよい。 */
  readonly description: string
  /** カードを指す識別子の並び。同じ識別子を並べた数がその枚数になる。 */
  readonly cards: readonly string[]
}

export interface MakerEntry {
  readonly name: string
  readonly reading: string
  readonly logo?: string
}

/** 記号から表示名・読み仮名・ロゴを参照する表。実在する値は実行時に供給する。 */
export type MakerCatalog = Readonly<Record<string, MakerEntry>>

/** デッキ構築の絞り込みで、エンジンの判定を参照できるキーワード能力。 */
export type CardFilterKeyword = NamedKeyword | HopeAbility['keyword'] | CourageAbility['keyword']

/**
 * カードプールのカード 1 種（ADR-0021）。識別子・表記・絞り込み用の情報をまとめる。
 *
 * 表記は盤面に載るものと同じ形（`WireCardFace`、ADR-0010）で、配るために新しい形を作らない。
 * デッキが持つのは識別子の並び（`WireOwnedDeck.cards`）なので、画面はこれを引いてカードの
 * データを出す。
 *
 * 識別子はただの文字列である。 何を指すかを読み取らず、引く鍵としてだけ使う——並べ替えにも
 * 絞り込みにも使わない。
 *
 * 識別子で引ける表（`Record`）にせず、組の並びで持つ。 識別子は渡す側が決める任意の文字列で、
 * オブジェクトのキーにすると `__proto__` のようなものがそのまま鍵になる。
 */
export interface WirePoolCard {
  readonly key: string
  readonly face: WireCardFace
  /** アイコン用の能力とは別に渡す、絞り込み用の能力名。旧サーバからは届かない（#227）。 */
  readonly filterKeywords?: readonly CardFilterKeyword[]
  /**
   * 収録されているエキスパンションの名前（#193）。どこにも入っていなければ空。 1 枚が複数に
   * 入りうる。
   *
   * カードに書かれていることではないので、表記（`face`）には入れない。盤面には要らないもので、
   * デッキを組む画面が絞り込むのに使う。名前は渡す側が決めた値で、識別子から読み取ったものでは
   * ない（ADR-0021）。
   */
  readonly expansions: readonly string[]
}

/**
 * 禁止／制限リスト 1 つを指す識別子（ADR-0021）。
 *
 * 公開側にとってはただの文字列である。 どのリストがあるかは渡す側が決める（`server` の
 * `deck.ts` の `RestrictionList`）。
 */
export type RestrictionListId = string

/**
 * 部屋に当てられる禁止／制限リスト 1 つ（ADR-0021）。中身（どのカードが何枚までか）は載せない。
 *
 * 名前が付いているのは人が選ぶためで、指すのは識別子のほうである（`WireDeck` と同じ）。
 */
export interface WireRestrictionList {
  readonly id: RestrictionListId
  readonly name: string
}

/** 禁止／制限リストの 1 行。カード名と、デッキに入れてよい枚数（`0` が禁止カード）。 */
export interface WireCardLimit {
  readonly name: string
  readonly limit: number
}

/**
 * ロビーに載る禁止／制限リスト（ADR-0029）。`WireRestrictionList` に、上限の中身を足したもの。
 *
 * 中身を載せるのは、ロビーが選べないデッキを押す前に示すため（#243）。席に着く時にサーバが
 * 当てる判定と同じもの（engine の `checkCardLimits`）を、画面でも同じ材料で当てる。部屋のルールや
 * レシピに載るリストは識別子と名前だけのままで、中身は持たない。
 *
 * 並びは組にする。カード名は渡す側が決める任意の文字列で、オブジェクトのキーにすると
 * `__proto__` のようなものがそのまま鍵になる（`WirePoolCard` と同じ）。
 */
export interface WireLobbyRestrictionList extends WireRestrictionList {
  readonly limits: readonly WireCardLimit[]
}

/**
 * 部屋を作る人が選ぶ禁止／制限リスト（ADR-0021）。
 *
 * `制限なし` は、リストを 1 つも当てないことである。 禁止カードも制限カードも無く、確かめるのは
 * 形式の規定だけになる。「選ばなかった」とは別のもので、こちらは `部屋を作る` の `restriction` が
 * `undefined` であることで表す——JSON にすると値の無いものは消えるので、同じ形では見分けられない。
 */
export type RestrictionChoice =
  | { readonly kind: '制限なし' }
  | { readonly kind: '禁止／制限リスト'; readonly id: RestrictionListId }

/**
 * 部屋のルール（ADR-0021）。部屋がルールを持つので、同じデッキがある部屋では通り、別の部屋では
 * 通らない。
 *
 * 席に着くデッキは、形式の規定と、禁止／制限リストの上限の両方で確かめる（`server` の `room.ts`）。
 */
export interface WireRoomRules {
  readonly format: DuelFormat
  readonly restriction: { readonly kind: '制限なし' } | ({ readonly kind: '禁止／制限リスト' } & WireRestrictionList)
}

/**
 * レシピを指す識別子（ADR-0022）。中身（揃えた識別子の並び）から決まる鍵で、誰のものでもない。
 *
 * 公開側にとってはただの文字列である。 作り方はサーバの `recipe.ts` に 1 か所だけ閉じてある
 * ——ここでは読み取らず、そのまま返す鍵として扱う。
 */
export type RecipeKey = string

/** 共有 1 つを指す識別子（ADR-0022）。レシピとは別に持つ——レシピ 1 つに共有がいくつもぶら下がる。 */
export type ShareId = string

/**
 * 共有 1 つを指す、ログインしていない人にも渡してよい識別子（ADR-0022、#197）。
 *
 * `ShareId` とは別のものである。`ShareId` は認証済みの接続の上でしか使わない
 * （共有を取り消す・公開範囲を変える。持ち主を確かめてから当てるので、連番のままで構わない）。
 * こちらは `/share/<鍵>` として未ログインの人にも渡る URL に載るので、総当たりで踏み当てられ
 * ない値でなければならない。作り方はサーバの `store.ts` に 1 か所だけ閉じる。
 */
export type ShareKey = string

/**
 * 共有の公開の段階（ADR-0022）。共有ごとに持ち、あとから変えられる。
 *
 * - `リンクを知っている人だけ` — URL を知っている人だけが開ける。一覧には出ない
 * - `一覧に載せる` — それに加えて、一覧からも見つけられる
 */
export type ShareVisibility = 'リンクを知っている人だけ' | '一覧に載せる'

/**
 * コピーして自分のデッキにできるもの（ADR-0022）。
 *
 * 数え上げられるので、列挙で持つ。 既製デッキと、人が共有したレシピの共有 1 つ。対戦が終わった
 * 相手のデッキは、まだこの並びに無い。どれも同じ操作で自分のデッキになる（同）。
 *
 * 共有のほうは共有そのもの（`ShareId`）を指す——レシピの鍵ではない。名前と解説はコピーした共有の
 * ものが付く（ADR-0022）ので、どの共有からコピーしたかが分からなければ何を写すか決まらない。
 */
export type DeckOrigin = { readonly kind: '既製デッキ'; readonly id: DeckId } | { readonly kind: '共有レシピ'; readonly share: ShareId }

/**
 * いま誰と打っているか（ADR-0020）。
 *
 * 部屋を作る時に選ぶ種類（`OpponentKind`）とは別のものである。 作る時に決まるのは人か CPU
 * かだけで、相手が誰かは座ってみるまで分からない。
 *
 * 人が相手なら表示名が入る。その名前は呼ぶためのもので、人を指す識別子ではない
 * （ADR-0020）。重複しうるし、相手が変えれば次に届くものから変わる。
 */
export type Opponent = { readonly kind: 'CPU' } | { readonly kind: '人間'; readonly name: string }

/**
 * ロビーに並ぶ部屋 1 つ。
 *
 * そこにいる人の表示名を載せる（ADR-0020）。名乗りが席に座れる合言葉だった頃は出せなかった
 * （出すと居合わせた誰でも他人の席に着けた、ADR-0009）が、席はログインから来る身元で決まる
 * ようになった（ADR-0019）ので、その理由は消えている。
 */
export interface WireRoom {
  readonly code: RoomCode
  /** 作った人が付けた名前。付いていなければ合言葉がそのまま入る。 */
  readonly name: string
  readonly status: '相手を待っている' | '対戦中' | '終わった'
  /** CPU が座っているか。座っているなら、人が入れる席はもう無い。 */
  readonly cpu: boolean
  /**
   * そこに座っている人の表示名。入ってきた順に並ぶ（ADR-0020）。
   *
   * CPU は入らない。 座っているかどうかは `cpu` が持っており、CPU に表示名は無い。
   */
  readonly occupants: readonly string[]
  /**
   * その部屋のルール（ADR-0021）。選ぶ場所はルールが分かる場所と同じでなければならないので、
   * 入る前に見えるロビーに載せる。
   */
  readonly rules: WireRoomRules
}

/**
 * レシピにぶら下がる共有 1 つ（ADR-0022）。中身は持たない——中身はレシピ側（`WireRecipe.cards`）
 * にある。持つのは「誰が、どんな名前・解説で、どこまで公開したか」だけである。
 */
export interface WireShare {
  readonly id: ShareId
  /**
   * `/share/<鍵>` として、ログインしていない人にも渡せるこの共有の URL の鍵（ADR-0022、#197）。
   *
   * `id` とは別に持つ。`id` は認証済みの接続の上でしか使わない値なので、連番のままでも
   * 問題ないが、`key` はそのまま公開の URL に載るので、総当たりで踏み当てられない値である。
   *
   * 持ち主向けの返事にしか入らない。`ShareKey` は「共有した人が渡すリンク」——渡す相手を
   * 選ぶのは共有した本人であるべき値で、レシピの画面（`/recipe/<鍵>`、共有を全部並べる）に
   * 並ぶ他人の共有にまで載せると、レシピの鍵を知っている人なら誰でも他人の共有鍵を未ログインの
   * 世界へ再配布できてしまう。持ち主向けでない返事では `undefined`（`server` の `recipe.ts` の
   * `wireShareOf` の `ownerFacing`）。
   */
  readonly key: ShareKey | undefined
  readonly recipe: RecipeKey
  /**
   * 共有した人のいまの表示名（ADR-0020、ADR-0022）。
   *
   * 共有した時点のものではない。 表示名は見るたびに引き直す——本人が後で名前を変えれば、
   * 過去に出した共有の表示もそちらに追随する。
   */
  readonly sharer: string
  readonly name: string
  readonly description: string
  readonly visibility: ShareVisibility
  /**
   * 取り消されているか。
   *
   * 取り消した本人にだけ、取り消された後も見える（`自分の共有`）。レシピの画面や一覧には、
   * 取り消されていない共有しか載らない。
   */
  readonly revoked: boolean
  /**
   * 共有する人が確かめた形式（ADR-0022）。レシピ本体は持たない値——共有ごとに残す。
   *
   * 出さないと、確かめたことを確かめる手立てが無くなる。「構築戦・○○リストで確かめて共有」の
   * ように、レシピの画面が共有ごとに出す。
   */
  readonly format: DuelFormat
  /**
   * 共有する人が当てた禁止／制限リスト。`制限なし` で確かめたなら `undefined`（`WireRoomRules`
   * と同じ形）。中身（何が何枚までか）は載せない——名前だけでよい。
   */
  readonly restriction: { readonly id: RestrictionListId; readonly name: string } | undefined
}

/**
 * レシピ 1 つの中身と、そこにぶら下がる共有全部（ADR-0022）。`/recipe/<鍵>` の画面が受け取る。
 *
 * カードのデータは持たない。持つのは識別子の並びだけで、画面はカードプール（`WirePoolCard`）を
 * 引いて名前を出す——このためレシピの画面はカードプールが届く人（ログインしている人）にしか
 * 開けない。
 */
export interface WireRecipe {
  readonly key: RecipeKey
  /** カードを指す識別子の並び。同じ識別子を並べた数がその枚数になる（`WireOwnedDeck` と同じ）。 */
  readonly cards: readonly string[]
  /** 取り消されていない共有全部。新着順。 */
  readonly shares: readonly WireShare[]
}

/**
 * `/share/<鍵>` が返す、共有 1 つの中身（ADR-0022、#197）。
 *
 * `WireRecipe` とは別の形である。`WireRecipe` はその鍵で繋いだ WebSocket の上で読む——
 * ログインしている人にしか届かない前提で、能力テキストまで出しても線を破らない。こちらは
 * ログインしていない人にも答える口（`serve.ts` の HTTP）が返す形なので、出してよい量が形
 * そのものに書かれていなければならない。カード名・枚数・色・レベル・種別と、共有者・解説
 * までは常に載る。能力テキストとその他の表記は `PublicShareCard.detail` にしか無く、
 * それはログインした人への返事にしか入らない。
 */
export interface PublicShare {
  readonly makers?: MakerCatalog
  readonly sharer: string
  readonly name: string
  readonly description: string
  readonly format: DuelFormat
  readonly restriction: { readonly id: RestrictionListId; readonly name: string } | undefined
  readonly cards: readonly PublicShareCard[]
  /** ログインした人からの要求だったか。`cards[].detail` が入っているかどうかと対応する。 */
  readonly authenticated: boolean
  /**
   * この共有を指す識別子。ログインした人にしか渡さない（ADR-0022、#197）。
   *
   * `DeckOrigin`（`共有レシピ`）が指すのは `ShareKey` ではなく `ShareId` である——`ShareId` は
   * 認証済みの接続の上でしか使わない値という取り決め（`ShareId` のコメント）を、この形でも
   * 崩さない。未ログインには渡さないので、「コピーする」もログインした人にしか出さない。
   */
  readonly share: ShareId | undefined
}

/**
 * `PublicShare` にぶら下がるカード 1 種（ADR-0022、#197）。
 *
 * 取り下げられたカードは `type` を持たない（`recipeCardRows` と同じ扱い）——プールに無い
 * 識別子は、何が書かれていたかをもう引けない。`level`・`colors` にはその場合も既定値（`0`・
 * 空の並び）が入る——JSON では項目を消せないので、無いことを型で表せるのは `type` だけである。
 */
export interface PublicShareCard {
  readonly count: number
  readonly name: string
  readonly type: CardType | undefined
  readonly level: number
  readonly colors: readonly Color[]
  /**
   * 能力テキストとその他の表記（ADR-0022）。ログインした人にだけ入る——未ログインへ渡す
   * 口は、識別子からここまでの項目までである。取り下げられたカードでは、ログインしていても
   * `undefined`（表記を引く先が無い）。
   */
  readonly detail: WireCardFace | undefined
}

/** 一覧の並べ方（ADR-0022）。 */
export type RecipeListOrder = '新着' | 'コピー数'

/**
 * 一覧に並ぶレシピ 1 つの要約（ADR-0022）。
 *
 * 出るのは一番新しい「一覧に載せる」共有の名前と解説である。 誰が共有したかは一覧には出さない
 * ——同じレシピに複数の共有がぶら下がりうるので、代表 1 人を選んでも読み違えるだけである。
 */
export interface WireRecipeSummary {
  readonly key: RecipeKey
  readonly name: string
  readonly description: string
  /** コピーされた回数。レシピ単位で数える——どの共有からコピーされたかは数えない。 */
  readonly copies: number
}

/**
 * 候補の何番目を選んだか（ADR-0008）。
 *
 * 選ばないことを選べる場面（効果の中の「◯枚まで選び」、`resolve.ts` の `Chooser` の
 * `mayDecline`）では `'選ばない'` を返す。`undefined` にしていないのは、JSON にすると
 * 値の無いものが消えて「答えていない」と見分けが付かなくなるためである。
 */
export type ChoiceAnswer = number | '選ばない'

/**
 * 盤面での置き場所（#127）。ゾーンと、そのゾーンの何番目か。
 *
 * 並び順は届く盤面（`wire.ts` の `WirePerspective.zones`）と同じである。射影はゾーンの中身を
 * 並べ替えも間引きもしない（`perspective.ts` の `project`）ので、同じ番号が同じ札を指す。
 *
 * 識別子の代わりではない。 指しているのは盤面の枠であって、そこにあるカードが何であるかは
 * 何も言っていない。画面上の並びでもない。 どこに描くかを決めるのは受け取った側である
 * （ADR-0001）。
 */
export interface WireCardPosition {
  readonly player: Player
  readonly zone: PlayerZone
  readonly index: number
}

/**
 * 選ぶ時に見せる候補 1 つ。
 *
 * どれを選んだかは番号で答える（ADR-0008）ので、ここに載るのは「何を選んでいるのか」を
 * 見せるための分だけである。表側が見えないカードは、見えないまま候補になる。プランのコスト
 * として自分の裏向きのスマッシュをフリーズできる（総合ルール 第2部 第21章 7-5）が、スマッシュは
 * どちらのプレイヤーにも見えない（同 7-3）。
 *
 * 能力そのものを選ぶ場面（バンクにある能力、プランのめくりを置き換える置換効果）では、カード
 * ではなく能力が並ぶ。どのカードから出た能力かまでは見せられるので、裏向きのカードと同じ
 * 扱いにはしない。何をする能力かは見せられない（効果は関数なので通信に載らない）。
 *
 * カードが並ばない場面もある。効果が置き先を選ばせる場合（「◯◯に登場させる」）に並ぶのは
 * スクエアで、そこに何があるかではなく、盤面のどこかが選ばれている。エリアを選ばせる
 * 効果（「エリアを 1 つ選び、そのエリアの〜」）なら、並ぶのはエリアである。
 */
export type WireCandidate =
  | { readonly kind: '見えている'; readonly card: CardId }
  /**
   * 「確認した」という、ただ 1 つの候補（ADR-0041）。見せる一覧（`WireChoice.shown`）を見た
   * うえで、答えるだけの選択である。何も指していないので、盤面は光らない。
   */
  | { readonly kind: '確認' }
  /**
   * カードそのものではなく、解決を待っている能力。
   *
   * `source` は発生源のカード。作成された誘発型能力（`duel.ts` の `CreatedAbilityInstance`）は、
   * 作成したカードである（ADR-0063）。見えていないか、発生源を持たない能力なら `undefined` になる。
   */
  | { readonly kind: '能力'; readonly source: CardId | undefined }
  /**
   * カードではなく、盤面のスクエアそのもの。
   *
   * 行と列で指す（`board.ts` の `Square`）。エリア・ラインの呼び名は見るプレイヤーによって
   * 入れ替わる（総合ルール 第2部 第22章 4・6）ので、呼び名にするのは受け取った側である。
   */
  | { readonly kind: 'スクエア'; readonly square: Square }
  /**
   * カードでもスクエアでもなく、バトルスペースの横 1 列（エリア）そのもの。
   *
   * 呼び名（味方エリア・中央エリア・敵エリア）では送らない。呼び名は見るプレイヤーによって
   * 入れ替わる（総合ルール 第2部 第22章 6）。効果の中のエリアは選ぶプレイヤー（能力の支配者）から
   * 見た呼び名なので、`describeCandidate` がその行に直して載せる。受け取った側は、`Square.row` と
   * 同じ盤面に固定した行として読み、自分から見た呼び名にする。スクエアと同じく盤面の位置であって、
   * 隠すものは無い。
   */
  | { readonly kind: 'エリア'; readonly row: SquareIndex }
  /**
   * 表側が見えていないカード。盤面のどこにあるかだけを持つ（#127）。
   *
   * 位置があると、番号のボタンだけでなく盤面のその札を押しても答えられる。見えないままで
   * あることは崩れない——どのゾーンの何番目かは、ゾーンごとの枚数・並び・向きとして今も
   * 届いている（`wire.ts` の `WireVisibleCard`）ものの言い直しである。いま見えていない候補が
   * 並ぶのは、コストの支払い（`cost.ts` の `chooseAndFreeze`）と、効果がスマッシュ・トラップ
   * ゾーンのカードを選ぶ時（`effect.ts` の `SmashCard`・`CardInTrapZone`）である。絞り込むのは
   * 向き（公開情報、総合ルール 第2部 第23章 1-1）とゾーンだけなので、どれが候補かは位置が無くても
   * 数えられる。効果はトラップゾーンのカードの中身を受け取らない（ADR-0040）ので、中身で絞り込む
   * ことはできない。
   *
   * 見えていないカードを、中身で絞り込んで候補にすることはしない。 位置を出すと「どの札が
   * その条件を満たしているか」が読み取れるようになるためである。中身で絞り込む候補（山札から
   * 条件に合うカードを選ぶ時）は、見せる一覧（`WireChoice.shown`）に載せ、その選択の中では
   * 「見えている」候補として送る（ADR-0042）。選ぶ人は一覧で山札の全体を見ていて、選択の要求は
   * その人にしか届かない。
   *
   * 山札にあるカードは位置を持たない。中身を見てはならないゾーンであり（総合ルール 第2部
   * 第21章 2-2）、1 枚ずつ並べる場所も画面に無いので、押す先が無い。
   */
  | { readonly kind: '見えていない'; readonly at: WireCardPosition | undefined }
  /**
   * 発動条件・起動条件を満たしたできごと 1 件（ADR-0039）。トラップの発動と「勇気」の起動が、
   * 権利の発生しているきっかけが複数ある時に選ばせる。
   *
   * できごとが起きた時点のデータの写しなので、いまの盤面のカードではなく、置かれたユニットの識別子と
   * スクエアで指す。発動までにそのユニットがスクエアを離れていても、同じユニットが 2 度置かれて
   * いても、候補として並べられる。スクエアにいるユニットは公開情報（総合ルール 第2部 第23章
   * 1-1）なので、隠すものは無い。
   *
   * `occasion` の種類は、トラップの `侵入`（トリガーアイコンに描かれたスクエアに置かれたこと）と、
   * 「勇気」の `置かれた`（味方エリアか中央エリアに置かれたこと）。後者はトリガーアイコンと関係が
   * 無く、用語「侵入」とは呼べない（CONTEXT.md）。トラップには、ほかに `攻撃`（攻撃したユニットと
   * 攻撃されたユニット）と `スマッシュ`（スマッシュしたユニット）がある（ADR-0039）。
   */
  | {
      readonly kind: 'きっかけ'
      readonly occasion:
        | { readonly kind: '侵入'; readonly invader: WireCandidateUnit }
        | { readonly kind: '攻撃'; readonly attacker: WireCandidateUnit; readonly attacked: WireCandidateUnit }
        | { readonly kind: 'スマッシュ'; readonly smasher: WireCandidateUnit }
        | { readonly kind: 'プラン'; readonly card: CardId; readonly name: string; readonly level: number }
        | { readonly kind: '捨札'; readonly unit: WireCandidateUnit; readonly name: string; readonly level: number }
        | { readonly kind: '置かれた'; readonly unit: WireCandidateUnit }
    }

/** きっかけの候補が指すユニット。できごとの写しなので、カードの識別子とスクエアで指す。 */
interface WireCandidateUnit {
  readonly card: CardId
  readonly square: Square
}

/**
 * 見せる一覧の 1 枚（ADR-0041）。候補とは別に、選ぶプレイヤーへ見せるカードである。
 *
 * 一覧のうち選べるものだけが候補になっていて、その番号を `candidate` に持つ。見えるだけの
 * カードは持たない。
 */
export interface WireShownCard {
  readonly instance: WireCardInstance
  /** このカードを指す候補の番号。選べないカードには無い。 */
  readonly candidate?: number
}

/** 「してもよい」で聞く内容（`WireChoice.may`）。 */
export interface WireMay {
  /** 「はい」の時に実行される動き。画面は、値ごとの言い方の表から問いの文を取得する。 */
  readonly action: MayAction
  /** 対象のカード。選ぶ人から見えているものだけ。 */
  readonly targets: readonly CardId[]
}

/** 選んでほしいこと 1 つ。選ぶプレイヤーにだけ送る（ADR-0008）。 */
export interface WireChoice {
  readonly player: Player
  /**
   * 何のために選ばせているか（`resolve.ts` の `ChoicePurpose`）。
   *
   * 候補だけを見せても、それがコストの支払いなのか効果の対象なのかは分からない。何を
   * 聞かれているかが分からないまま選ばせないために載せる。
   */
  readonly purpose: ChoicePurpose
  /**
   * 選ばせている当のカード（#122）。無い場面と、見えていない場面では載らない。
   *
   * `purpose` だけでは、効果が選ばせる場面がどれも `効果の対象` になってしまう。どのカードの
   * 効果かが分かれば、何を聞かれているのかは絞れる。engine は表示を持たない（ADR-0001）
   * ので、載せるのは識別子だけであって、名前も文言もここには無い。
   *
   * 選ぶ人から見えていないカードなら落とす。 見えていないものの名前を作らない（#95）のと
   * 同じ理由で、識別子も渡さない。判定は候補と同じ盤面・同じ射影を通る（`describeChoice`）。
   */
  readonly source?: CardId
  /** 選ばないことを選べるか。 */
  readonly mayDecline: boolean
  readonly candidates: readonly WireCandidate[]
  /**
   * 候補とは別に、選ぶプレイヤーへ見せるカードの一覧（ADR-0041）。見せるものが無い選択には
   * 載らない。古い画面は知らない項目として読まずに済ませ、候補だけで答えられる。
   */
  readonly shown?: readonly WireShownCard[]
  /**
   * いま選んでいる人が、この行動の中で続けて答えた数（ADR-0052）。
   *
   * どこまで戻れるかがここで決まる。0 なら戻る先が無い。行動の途中で選ぶ人が替わったら、0 から
   * 数え直す——相手が選んだ答えを、行動した側は戻せないし、行動した側の答えを相手は戻せない。
   * 行動した側しか答えない行動では、その行動でここまでに答えた数と同じになる。
   * 数えるのはエンジンであって、クライアントが覚えておくのではない。切れて入り直しても
   * 同じ数が届く（`room.ts` の `pendingChoice`）ため。聞かずに済んだ選択（候補が 1 つ）は
   * 答えに数えない。
   */
  readonly answered: number
  /**
   * 行動そのものを取り消せるか（ADR-0052）。`取り消す` にかかる。
   *
   * 真になるのは、選んでいる人が行動した側で、行動していない側がこの行動の中でまだ 1 つも答えて
   * いない時だけである。相手の答えを見てから行動を取り消してやり直せると、相手の選び方を探る手立て
   * になってしまう。`mayGoBack` は、これとは別に上から重ねてかかる。
   */
  readonly mayCancel: boolean
  /**
   * N 枚を続けて選ぶうちの何枚目か（ADR-0052）。`nth` は 1 から数え、`of` が N である。1 枚だけ選ぶ
   * 選択には載らない。
   *
   * 画面は、これを見て N 枚をまとめて選ばせ、決定の後に 1 枚ずつ送る。繋ぎ直した後は、続きの選択だけが
   * 届くので、残りの枚数は `of - nth + 1` で分かる。古い画面は知らない項目として読まずに済ませ、
   * 1 枚ずつ選べる。
   */
  readonly series?: ChoiceSeries
  /**
   * 選ばない時に失うものがある選択の内容（ADR-0089）。失うものが無い選択には含まれない。画面は、値ごとの
   * 言い方の表から、聞く文と答えるボタンの文言を取得する。このプロパティを知らない古い画面と、知らない値を
   * 受け取った画面は、値が無い時と同じに表示する。
   */
  readonly declineConsequence?: DeclineConsequence
  /**
   * 「してもよい」で聞く内容（ADR-0064）。`purpose` が `してもよい` の選択にだけ含まれる。
   *
   * 候補は「確認した」の 1 つで、「はい」は候補の 0 番、「いいえ」は「選ばない」で答える。画面は、これを見て
   * 「はい／いいえ」のダイアログを表示する。`targets` は、選ぶ人に見えているカードだけである。古い画面は知らない
   * 選択の目的として、「選んでください」と表示する（ADR-0038）。
   */
  readonly may?: WireMay
  /**
   * この行動を戻せるか。`ひとつ戻る` と `取り消す` の両方にかかる（#142）。
   *
   * 次のどれかに当たれば戻せない。
   *
   * - 新しく見えたものがある。その後に見えなくなっても同じである。見てから取り消して別の手を
   *   打てることになり、山札の 1 番上を覗く手立てになってしまう。
   * - 相手の手札を見た・見せた、または山札を読んだ（ADR-0041・ADR-0042）。相手の手札を見て選ぶ
   *   選択そのものも含む（ADR-0069）。
   * - 選ぶ人から見て相手の手札にカードが入った（#433）。相手の手札に混ざったカードは、実際の卓では
   *   見分けて取り戻せないので、新しく見えたものが無くても戻せない。
   * - 山札をシャッフルした。シャッフルは通常は戻せない操作なので、新しく見えたものが無くても
   *   戻せない。
   *
   * どこから後のことで判定するかは、取り消せるかで異なる（ADR-0052）。取り消せる人（`mayCancel`）は
   * 行動を始める前の盤面と比べる。取り消せない人（行動していない側と、その答えの後の行動した側）は、
   * いま続けて答えている分の最初の選択が起きた盤面と比べる。取り消せない人は、答え始める前に見えた
   * ものを、戻っても見なかったことにはできないので、答え始めた後のことだけで足りる。
   *
   * 答えが 1 つ以上あっても閉じる。手前の選択が「めくるかどうか」を左右していた場合、そこまで
   * 戻れば見たうえでめくらずに済ませられるためである。
   *
   * 偽になる理由（`GoBackBlocker`）はここに含めない。断る時に `goBackBlocker` で取得する。
   *
   * これは画面のためだけの値ではない。 断るのはサーバである（ADR-0010、`room.ts` の
   * `rewind`）。ここに載せるのは、押せないボタンを出させないためである。
   */
  readonly mayGoBack: boolean
}

/** クライアントからサーバへ送るもの。 */
export type FromClient =
  | {
      readonly kind: '部屋に入る'
      readonly room: RoomCode
      /**
       * どのデッキで座るか（ADR-0021）。選ばなければ `undefined`。
       *
       * 入り直し（繋ぎ直し、ADR-0016）でも同じものが飛ぶので、選ばなかった時に選び直させない。
       * `undefined` で入ってきた人は、その部屋で前に選んでいたものに座る。まだ何も選んでいなければ、
       * ロビーで既定になっていたデッキ（`ToClient` の `ロビー` の `chosen`）である。
       */
      readonly deck: DeckId | undefined
    }
  /**
   * 新しい部屋を作って、そこに入る（#175）。
   *
   * 合言葉を決めるのはサーバである。 打つ前に相手と合言葉を決めておかなくても、ロビーに
   * 並んだ部屋を選べば入れる。付けられるのは名前だけで、これは席とは関係が無い（`WireRoom`）。
   *
   * `against` が `CPU` なら、もう一方の席にはサーバが座り、そのまま始まる。
   */
  | {
      readonly kind: '部屋を作る'
      readonly name: string
      readonly against: OpponentKind
      /**
       * どのデッキで座るか（ADR-0021）。選ばなければ、ロビーで既定になっていたデッキ
       * （`ToClient` の `ロビー` の `chosen`）になる。
       */
      readonly deck: DeckId | undefined
      /**
       * CPU の席に座らせるデッキ（ADR-0021、#195）。`against` が `CPU` の時だけ読まれる。
       * 選ばなければ、ロビーで既定になっていたデッキ（`ToClient` の `ロビー` の `cpuChosen`）になる。
       *
       * 引くのは作る人の自分のデッキである。 他人のデッキの識別子を送っても引けない。
       * 自分のデッキを持てない立て方では、人の席と同じく既製デッキから引く。
       */
      readonly cpuDeck: DeckId | undefined
      /** どの形式で打つか（ADR-0021）。選ばなければ構築戦になる。 */
      readonly format: DuelFormat | undefined
      /**
       * どの禁止／制限リストを当てるか（ADR-0021）。選ばなければ、渡された最初のリストになる。
       * リストが 1 つも渡されていなければ `制限なし` になる。
       */
      readonly restriction: RestrictionChoice | undefined
    }
  /**
   * 自分の表示名を決める（ADR-0020）。すでに付いていれば付け替える。
   *
   * 決まりを見るのはサーバである（`server` の `name.ts`）。長さも使える文字も、通らなければ
   * `名前を決めてほしい` が理由を添えて返る。画面は断らない（ADR-0010）。
   */
  | { readonly kind: '名前を決める'; readonly name: string }
  /**
   * 自分のデッキを保存する（ADR-0021）。`deck` が `undefined` なら新しく作り、あれば上書きする。
   *
   * 構築戦の規定を満たしていなくても保存できる。 断られるのは防御の上限と、使えないカードを
   * 含むときだけである（`server` の `owned-deck.ts`）。並びは揃えて残るので、送った順では
   * 返ってこない。
   *
   * ログインを持たない立て方ではデッキを持てないので、断られる（ADR-0021）。
   */
  | {
      readonly kind: 'デッキを保存する'
      readonly deck: DeckId | undefined
      readonly name: string
      readonly description: string
      readonly cards: readonly string[]
    }
  /** 自分のデッキを消す（ADR-0021）。最後の 1 つは消せない。 */
  | { readonly kind: 'デッキを消す'; readonly deck: DeckId }
  /** コピーして、新しい自分のデッキにする（ADR-0022）。名前はコピー元のものが付く。 */
  | { readonly kind: 'デッキをコピーする'; readonly origin: DeckOrigin }
  /**
   * 自分のデッキを共有する（ADR-0022）。中身を写し取った不変のレシピができる——元のデッキを
   * 直しても、共有したものは変わらない。
   *
   * 共有する人が形式と禁止／制限リストを選んで規定を確かめる。 満たしていなければ、理由を
   * 添えて断る（判定はサーバ側、ADR-0010）。選び方は `部屋を作る` と同じで、選ばなければ既定に
   * なる。満たすかどうかを確かめるだけで、レシピにも共有にも残さない——レシピはどのルールで
   * 組んだかを持たない（ADR-0021）。
   */
  | {
      readonly kind: 'デッキを共有する'
      readonly deck: DeckId
      /** 初期値はそのデッキの名前と解説。書式は持たない。 */
      readonly name: string
      readonly description: string
      readonly visibility: ShareVisibility
      readonly format: DuelFormat | undefined
      readonly restriction: RestrictionChoice | undefined
    }
  /** 自分の共有を取り消す（ADR-0022）。取り消せるのは自分の共有だけ。 */
  | { readonly kind: '共有を取り消す'; readonly share: ShareId }
  /** 自分の共有の公開の段階を変える（ADR-0022）。あとから変えられる。 */
  | { readonly kind: '共有の公開範囲を変える'; readonly share: ShareId; readonly visibility: ShareVisibility }
  /**
   * レシピの画面を開く（ADR-0022、`/recipe/<鍵>`）。
   *
   * ログインしている人にしか答えない。 ログインを持たない立て方では断る——カードプールが
   * 届かないので、識別子から名前を出す手立てが無い。
   */
  | { readonly kind: 'レシピを見る'; readonly recipe: RecipeKey }
  /** 「一覧に載せる」共有が 1 つ以上あるレシピの一覧を見る（ADR-0022）。 */
  | { readonly kind: 'レシピの一覧を見る'; readonly order: RecipeListOrder }
  /**
   * 組んでいるデッキが、選んだルールで通るかを確かめる（ADR-0021）。保存はしない。
   *
   * 確かめるのはサーバである。組んでいるデッキは保存前のもので、画面が持つ材料は
   * カードの表記だけである。ここでは画面が規定を当てず（ADR-0010）、組み替えるたびに送れば、その場で
   * 不備が分かる。ロビーが保存済みのデッキを押す前に示す判定は別で、`ロビー` の `restrictions` に
   * 載る上限を使って画面が当てる（ADR-0029）。
   *
   * 形式とリストの選び方は `部屋を作る` と同じで、選ばなければ部屋を作る時と同じ既定になる。
   * 使えないカードを含むときと、ログインを持たない立て方では断られる。
   */
  | {
      readonly kind: 'デッキを確かめる'
      readonly cards: readonly string[]
      readonly format: DuelFormat | undefined
      readonly restriction: RestrictionChoice | undefined
    }
  /**
   * いる部屋を出てロビーに戻る（#175）。
   *
   * 出られるのは、まだ相手を待っているだけの部屋と、決着した部屋である（`server` の `room.ts` の
   * `canLeave`）。打っている途中では断られる。
   */
  | { readonly kind: 'ロビーに戻る' }
  | { readonly kind: '行動する'; readonly action: LegalAction }
  | { readonly kind: '選ぶ'; readonly answer: ChoiceAnswer }
  /**
   * 直前に答えたものを取り消して、その選択をやり直す（ADR-0008）。
   *
   * 答えていなければ、行動そのものを取り消す（`取り消す` と同じになる）。
   */
  | { readonly kind: 'ひとつ戻る' }
  /**
   * 行動そのものを取り消して、行動する前に戻る。
   *
   * 戻れるのは、盤面をまだ進めていないからである。 答えが足りているところまで進めては
   * やり直す形（ADR-0008）なので、行動が終わるまで `DuelState` は動かない。貯めた答えを
   * 捨てれば、行動を始める前と同じ盤面がそこにある。
   */
  | { readonly kind: '取り消す' }
  /**
   * 画面の好みを保存する（ADR-0083）。受けたサーバは保存して、`画面の好み` を送り返す。
   *
   * ログインした人ごとに覚えるので、ログインを持たない立て方では断られる。この種類を知らない
   * 古いサーバは「読めないメッセージ」として断り、何も保存されない。
   */
  | {
      readonly kind: '画面の好みを保存する'
      /**
       * 切り替えた項目だけを持つ（ADR-0087）。サーバは届いた項目だけを書き換える。古いタブから
       * 丸ごと保存すると、ほかの項目が元に戻るためである。項目が 1 つも無いものは断る。
       */
      readonly preferences: { readonly skipAnimations?: boolean; readonly confirmDetermination?: boolean }
    }

/** サーバからクライアントへ送るもの。 */
export type ToClient =
  /**
   * いま開いている部屋の一覧。どの部屋にもいない人にだけ届く。
   *
   * 部屋の様子が変わるたびに送り直す。受け取った側は覚えておくだけでよく、尋ね直す手立ては
   * 要らない。
   */
  | {
      readonly kind: 'ロビー'
      readonly rooms: readonly WireRoom[]
      /**
       * コピーして自分のデッキにできる既製デッキ（ADR-0021、ADR-0022）。渡す側が決めたものが
       * そのまま並ぶ。
       *
       * 席に着く時に選べるものではない。 座るのは自分のデッキで（`chosen`）、既製デッキは
       * コピーしてから使う。ここに並ぶのはコピー元としてである。
       */
      readonly presets: readonly WirePresetDeck[]
      /**
       * 何も選ばずに座った時に使われるデッキ（ADR-0021）。画面はこれを選んだ状態で出す。
       *
       * 前に選んだものが残っていればそれ、無ければ自分のデッキの先頭である。自分のデッキを
       * 持てない立て方では既製デッキの先頭で、その時は選ぶところにも既製デッキが並ぶ。
       *
       * 決まらないこともある（`undefined`）。前に選んだデッキが消えていた時がそれで、選び直す
       * まで席に着けない。消えたデッキを指さない。
       *
       * 選べる自分のデッキそのものは `自分のデッキ` で届く。持ち主にしか送らないものなので、
       * ここに並べ直さない（ロビーは部屋にいない人みなに送られる形をしている）。
       */
      readonly chosen: DeckId | undefined
      /**
       * CPU の席に何も選ばずに座らせた時に使われるデッキ（ADR-0021、#195）。`chosen` とは別に
       * 覚える——自分が座るデッキと、CPU に持たせるデッキは違ってよい。
       *
       * 決まり方は `chosen` と同じで、前に選んだものが残っていればそれ、無ければ自分のデッキの先頭
       * （持てない立て方では既製デッキの先頭）。消えていれば決まらない（`undefined`）。
       */
      readonly cpuChosen: DeckId | undefined
      /**
       * 部屋を作る時に選べる禁止／制限リスト（ADR-0021）。渡す側が決めた順のまま並ぶ。 空でよい。
       *
       * デッキと同じく、選ぶ場所がここだから部屋の一覧と一緒に届く。`制限なし` はここに入らない
       * ——リストではなく、リストを当てないことである（`RestrictionChoice`）。
       *
       * 上限の中身も載る（`WireLobbyRestrictionList`）。ロビーが、選んでいるルールや部屋のルールに
       * 合わないデッキを押す前に示すため（ADR-0029）。古いサーバは上限を付けてこない（画面は
       * `limits` が無ければ、禁止／制限の判定をしない）。
       */
      readonly restrictions: readonly WireLobbyRestrictionList[]
      /**
       * 受け取った人自身の表示名（ADR-0020、ADR-0029）。ロビーの上の帯に出す。
       *
       * 名前を決めた後でなければロビーは届かない（ADR-0020）ので、必ず決まっている。
       */
      readonly own: string
    }
  /**
   * 部屋に入って、相手が来るのを待っている。
   *
   * どの部屋かを添えるのは、合言葉を決めたのがサーバだからである（`部屋を作る`）。切れて
   * 繋ぎ直す時に入り直す先は、これで分かる（ADR-0016）。
   */
  | { readonly kind: '相手を待っている'; readonly room: RoomCode }
  | {
      readonly kind: '席についた'
      readonly seat: Player
      readonly room: RoomCode
      /**
       * 誰と打っているか。人が相手なら、その表示名も入る（ADR-0020）。
       *
       * 部屋が続く限り変わらないので、席と一緒に届く。CPU との対戦は打っている途中でも
       * 投げ出せる（`server` の `room.ts` の `canLeave`）ので、その口を出すかどうかがこれで
       * 決まる（#175）。
       */
      readonly opponent: Opponent
      /**
       * 受け取った人自身の表示名（ADR-0020、ADR-0027）。
       *
       * 対戦画面のプレイヤーの枠に出す（ADR-0027）。名前を決めた後でなければ席に着けない
       * （ADR-0020）ので、必ず決まっている。
       */
      readonly own: string
    }
  | {
      readonly kind: '盤面'
      readonly perspective: WirePerspective
      /**
       * 受け取ったプレイヤーがいま行える行動（ADR-0010）。行えることが無ければ空になる。
       *
       * クライアントはルールの判断を持たないので、行える手を数え上げられるのはサーバだけ
       * である（`legalActions` は完全な盤面を要る）。盤面と一緒に送ることで、UI は打てる手だけを
       * 並べればよくなり、打てない手を描いて断られる経路が無くなる。
       *
       * 優先権を持っていないプレイヤーには空で届く。優先権を持つのは 1 人だけ（総合ルール 第3部
       * 第3章 1）で、相手が何を行えるかはその人が知る筋合いの無いことである。
       */
      readonly actions: readonly LegalAction[]
      /**
       * いま優先権を放棄したら何が起きるか（`progress.ts` の `passOutcome`、#130）。放棄が
       * 行えない場面では意味を持たない。
       *
       * `actions` と同じ理由でここにある。進行の規則を知っているのはサーバだけなので
       * （ADR-0010）、「このボタンを押すと何が起きるか」も数え上げて送る。押すものは
       * `優先権を放棄する` のまま変わらない。
       */
      readonly passOutcome: PassOutcome | undefined
      /**
       * この盤面に至るまでの途中の盤面（ADR-0081）。古いものから並ぶ。この盤面そのものは含まない。
       *
       * エンジンがフェイズの始めの自動の処理を終えるたびに書き留めた盤面である。受け取るプレイヤーに
       * 見えている範囲に落とし（`perspective` と同じ射影）、追跡の識別子（ADR-0079）も、この並びの順に、
       * 最後の盤面より前に振っている。
       *
       * 受け取るプレイヤーにまだ送っていない分だけが含まれる（その席に最後に送った盤面のログの
       * 件数より後に書き留めたもの）。この盤面より後の時点のものは含まれない。入り直した時は空になる。
       *
       * 古いサーバからは届かない。古い画面は知らないプロパティとして無視する。
       */
      readonly phaseBreaks?: readonly WirePerspective[]
      /**
       * この盤面に至るまでの、フェイズの中で起きたことの途中の盤面（ADR-0081）。古いものから並ぶ。
       *
       * エンジンが、スマッシュで受けたダメージ・効果の解決の始まり・盤面が変化した命令・バトルダメージの応酬・
       * ルールエフェクトによる捨札・スマッシュ判定の各ステップを反映し終えるたびに書き留めた盤面である。
       * `phaseBreaks` と同じく、受け取るプレイヤーに見えている範囲に落とし、ログの件数の順に `phaseBreaks` と
       * 合わせて追跡の識別子（ADR-0079）を振っている。要素はログを持たない（`WireEventBreak`）。
       *
       * 受け取るプレイヤーにまだ送っていない分のうち、この盤面よりログが少ないものだけが含まれる。ログの件数が
       * 同じものは、この盤面で足りるので含めない。入り直した時は空になる。
       *
       * 古いサーバからは届かない。古い画面は知らないプロパティとして無視する。
       */
      readonly eventBreaks?: readonly WireEventBreak[]
      /**
       * 演出をログの何件目から見せてよいか（ADR-0080）。これより前のログの演出は見せない。
       *
       * デュエルを始めた時は 0、入り直した時は、その時点のログの件数である。それ以外の盤面では、
       * その席に最後に送った盤面のログの件数（盤面のログより多い時は、盤面のログの件数）になる。
       * 古いサーバからは届かない。その時は、入り直しとして扱う。
       */
      readonly animateFrom?: number
      /**
       * 両者の初手を配る前の盤面（ADR-0081）。デュエルを始めた時の盤面のメッセージにだけ含まれる。
       * 初手 5 枚が山札から手札へ動く演出の出発点で、見る人に見えている範囲に落とし、追跡の識別子も付いている。
       * `phaseBreaks` には入れない。`phaseBreaks` は、見出しの出来事が済んだ直後の盤面だけを並べる。
       * 古いサーバからは届かない。
       */
      readonly beforeDealing?: WirePerspective
      /**
       * 受け取った人の行動の途中で、相手が選択に答えるのを待っている（#134、ADR-0080）。受け取った人が優先権を持っていて、
       * 選ぶ人でない時だけ真で含まれ、それ以外では含まれない。
       *
       * 選ぶ人にだけ届く `選んでほしい` の代わりに、選ばない人に、相手が選んでいることだけを知らせる。選択の中身（候補・
       * 選びかけたもの）は含めない（#95）。選んでいる間は、答えを 1 つ追加するたびにも戻すたびにも盤面を送り直すので、その
       * たびに含まれる。
       *
       * 相手が自分の行動の途中で選んでいる時は含めない。受け取る側は優先権から相手を待っていると分かる。含めると、相手が
       * 選び始めたことと、選びかけて取り消したこと（取り消した行動はログに残らない）が分かってしまう。含める場面では、
       * 相手は行動を取り消せないので、問いが出たことは解決の後のログ（選んだ行・「選択しなかった」）で分かる事実である。
       * 古いサーバからは届かない。古い画面は知らないプロパティとして無視する。
       */
      readonly opponentChoosing?: true
    }
  | { readonly kind: '選んでほしい'; readonly choice: WireChoice }
  /**
   * 相手がいま繋がっているか（#175）。変わるたびに、同じ部屋のもう 1 人に届く。
   *
   * 止まっている理由が読めるようにするためにある。 相手が画面を閉じると、待っている側の
   * 画面は相手の優先権のまま動かなくなる。回線が切れただけなら戻ってくる（ADR-0016）が、
   * 待っている側からはどちらか分からない。
   *
   * 繋がっていない間は、その対戦を投げ出してロビーに戻れる（`server` の `room.ts` の
   * `canLeave`）。CPU が相手の部屋には届かない。繋がらないのが当たり前であり、投げ出せるかは
   * 相手が CPU であることから決まっている。
   */
  | { readonly kind: '相手の繋がり'; readonly connected: boolean }
  /**
   * 表示名を決めてほしい（ADR-0020）。決めるまで、ほかのことは受け付けない。
   *
   * 繋いだ時に名前が無ければ届き、送った名前が決まりに通らなくても理由を添えて届く。
   * 画面はログインしているかどうかも、名前が要るかどうかも判断しない（ADR-0019、
   * ADR-0010）。繋いだ結果としてこれが届き、従うだけである。
   *
   * 断って閉じないのは、閉じると名前を送り返す口が無くなるからである。画面とサーバは
   * 出所が違う（ADR-0019）ので、HTTP の口を開けば CORS が 1 つ増える。同じ接続の上で決めさせる。
   */
  | {
      readonly kind: '名前を決めてほしい'
      /** いま付いている名前。まだ決めていなければ `undefined`。 */
      readonly current: string | undefined
      /** 送ったものが通らなかった理由。初めて尋ねる時は `undefined`。 */
      readonly reason: string | undefined
    }
  /**
   * いま持っている自分のデッキ全部（ADR-0021）。持ち主にだけ届く。
   *
   * 繋いだ時にだけ届く（ADR-0026）。保存・コピー・削除で中身が変わった時は、変わった 1 件
   * だけを `デッキを保存した`・`デッキを消した` で届ける——全件を送り直さない。受け取った側は
   * 覚えておくものに差分を当てればよく、尋ね直す手立ては要らない。ログインを持たない立て方では
   * 届かない。
   */
  | { readonly kind: '自分のデッキ'; readonly decks: readonly WireOwnedDeck[] }
  /**
   * デッキに入れられるカード全部（ADR-0021）。並ぶのは実装済みのカードだけである。
   *
   * 繋いで名前が決まっていれば、ロビーや部屋の様子より先に 1 度だけ届く。プールは立てている間
   * 変わらないので、送り直さない。並び順に意味は無い。 画面は識別子で引いて使う。
   *
   * 席に着ける人にだけ届く——名前を決めるまでは届かず、ログインを持たない立て方でも届かない
   * （デッキを持てないので、組む場所が無い）。能力テキストも載るが、それは席に着いた人に盤面で
   * 見えているものである。
   */
  | { readonly kind: 'カードプール'; readonly cards: readonly WirePoolCard[] }
  | { readonly kind: 'カード分類'; readonly workReadings?: Readonly<Record<string, string>>; readonly makers: MakerCatalog; readonly expansionCodes: Readonly<Record<string, string>> }
  /**
   * デッキを保存した（ADR-0021）。コピーして新しくできた時も届く。
   *
   * 新しく作ったなら、ここで初めて識別子が分かる。 構築戦の規定を満たしていない点も添える
   * ——保存は断らないが、確かめはする（同）。
   *
   * 中身をまるごと添える（ADR-0026）。`自分のデッキ` を送り直さずに一覧へ反映できるように
   * するためで、保存した本人がその場で見るのも、あとから合わせるのも、これ 1 通で足りる。
   */
  | { readonly kind: 'デッキを保存した'; readonly deck: WireOwnedDeck; readonly violations: readonly DeckViolation[] }
  /**
   * 自分のデッキを消した（ADR-0021、ADR-0026）。持ち主にだけ届く。
   *
   * `自分のデッキ` を送り直さずに、消えた 1 件だけを伝える。添えるのは識別子だけでよい——
   * 消えたものの中身を、消した後の画面が読み返すことは無い。
   */
  | { readonly kind: 'デッキを消した'; readonly deck: DeckId }
  /**
   * 確かめた結果（ADR-0021）。選んだルールで通らない点の並びで、通るなら空である。
   *
   * どのデッキをどのルールで確かめたかは添えない。送ったものへの返事は送った順に届くので、
   * 画面は最後に送ったものへの返事を待てばよい。
   */
  | { readonly kind: 'デッキを確かめた'; readonly violations: readonly DeckViolation[] }
  /** 共有した（ADR-0022）。ここで初めて共有の識別子が分かる。画面はここからリンクを組み立てる。 */
  | { readonly kind: '共有した'; readonly share: WireShare }
  /**
   * いま持っている自分の共有全部（ADR-0022）。持ち主にだけ届く。
   *
   * `自分のデッキ` と同じく、繋いだ時と、共有・取り消し・公開範囲の変更で中身が変わるたびに
   * まるごと届く。取り消したものも入っている——取り消した本人には、取り消したことが見える
   * ままでよい。
   */
  | { readonly kind: '自分の共有'; readonly shares: readonly WireShare[] }
  /**
   * `レシピを見る` への返事（ADR-0022）。
   *
   * 無ければ `undefined`。 鍵を知らない場合と、共有が 1 つも残っていない（全部取り消された）
   * 場合のどちらも同じ形になる——見分けても、開けないことは変わらない。
   */
  | { readonly kind: 'レシピ'; readonly recipe: WireRecipe | undefined }
  /** `レシピの一覧を見る` への返事（ADR-0022）。 */
  | { readonly kind: 'レシピの一覧'; readonly order: RecipeListOrder; readonly recipes: readonly WireRecipeSummary[] }
  | { readonly kind: '行えなかった'; readonly reason: string }
  /**
   * その人の画面の好み（ADR-0083、ADR-0087）。ログインした人にだけ、入った直後と、`画面の好みを保存する`
   * への返事として届く。保存した後の全部の項目を持つ。
   *
   * - `skipAnimations` は、CPU とのデュエルで演出を表示しないかである。
   * - `confirmDetermination` は、「決意」を持つユニットを中央エリアにプレイする時に、使用するかを
   *   聞くかである。画面とサーバは別々にデプロイされるので、古いサーバからは届かない。
   *
   * 画面から尋ねる方式にしないのは、古いサーバに尋ねると断りの文が画面に表示されるためである。
   * 届かなければ、画面は既定の値（演出を表示する、「決意」は聞かない）のまま動く。
   */
  | { readonly kind: '画面の好み'; readonly preferences: { readonly skipAnimations: boolean; readonly confirmDetermination?: boolean } }

/**
 * ログインしていないので繋げない（ADR-0019）。`行えなかった` の `reason` に載る。
 *
 * 理由の中で 1 つだけ、受け取った側が見分けるものである。 ほかの理由は人に見せるための
 * 文言だが、これはログインへ送るという次の手に繋がる。両側が同じ文字列を指せる場所がここ
 * しか無いので、語彙としてここに置く（`protocol.ts` の説明）。
 *
 * ログインしているかどうかを画面が判断するのではない（ADR-0019）。繋ぎに行った結果として
 * サーバがこれを返し、画面はそれに従うだけである。
 */
export const NOT_SIGNED_IN = 'ログインしていない'

/**
 * ログインを始める道筋（ADR-0019）。サーバが待ち、画面がそこへ送る。
 *
 * 同じポートに WebSocket と HTTP が同居している（`server` の `serve.ts`）ので、画面は繋ぎ先
 * からこの URL を作れる。向き先を 2 つ持たずに済む。両側が指す同じ 1 つの文字列なので、
 * 断る理由（`NOT_SIGNED_IN`）と同じくここに置く。
 */
export const SIGN_IN_PATH = '/auth/google'

/**
 * 共有 1 つの公開ページが叩く先の道筋（ADR-0022、#197）。`SIGN_IN_PATH` と同じ理由でここに
 * 置く——サーバと画面の両方が指す同じ 1 つの文字列である。
 *
 * `${SHARE_PATH_PREFIX}${key}` が実際に叩く URL（`GET`）になる。`SIGN_IN_PATH` と違い、
 * ログインしていなくても答える。Cookie を見て、載せる量（`PublicShare.authenticated`）を
 * 変えるだけである。
 */
export const SHARE_PATH_PREFIX = '/share/'

/** 行動を適用しようとした結果（ADR-0008）。 */
export type ActionProgress =
  | {
      readonly kind: '進んだ'
      readonly state: DuelState
      /**
       * 適用の間に書き留めた、演出の切れ目の盤面（ADR-0081）。古いものから並ぶ。`state` は含まない。
       * 初手を配る前の盤面は含まない（デュエルの準備が返す）。
       */
      readonly phaseBreaks: readonly DuelState[]
      /**
       * 適用の間に書き留めた、フェイズの中で起きたことの途中の盤面（`DuelState.eventBreaks`、ADR-0081）。
       * 古いものから並ぶ。ログの件数が `state` と同じものが、末尾に含まれることがある。
       */
      readonly eventBreaks: readonly DuelState[]
    }
  | {
      readonly kind: '選んでほしい'
      readonly choice: WireChoice
      /**
       * その選択が起きている盤面（#142）。
       *
       * 確定した盤面ではない。 答えが揃うまで行動は終わっておらず、これは適用を途中で
       * 止めたところの盤面である。答えを 1 つ足して呼び直せば作り直せる（ADR-0008）ので、
       * 呼んだ側はこれを覚え込まず、選ぶ人に見せるためだけに使う。 ここから次の盤面を
       * 進めてはならない。
       */
      readonly board: DuelState
      /** `board` に至るまでに書き留めた、演出の切れ目の盤面（ADR-0081）。`board` は含まない。 */
      readonly phaseBreaks: readonly DuelState[]
      /** `board` に至るまでに書き留めた、フェイズの中で起きたことの途中の盤面（ADR-0081）。 */
      readonly eventBreaks: readonly DuelState[]
    }

const CHOICE_NEEDED = '選択が要る'

interface ChoiceNeeded {
  readonly kind: typeof CHOICE_NEEDED
  readonly choice: WireChoice
  readonly board: DuelState
  readonly blocker: GoBackBlocker | undefined
}

function isChoiceNeeded(thrown: unknown): thrown is ChoiceNeeded {
  return typeof thrown === 'object' && thrown !== null && (thrown as Partial<ChoiceNeeded>).kind === CHOICE_NEEDED
}

/**
 * その候補が能力であるとき、その発生源のカードの識別子。持たなければ `undefined`。
 *
 * 解決を待っている能力は発生源を覚えている（`duel.ts` の `TriggeredInstance.source`）。
 * プランのめくりの置換効果は、生み出しているユニットと組にして選ばせる（`action.ts` の
 * `PlanReplacementCandidate`）ので、同じ形で読める。
 *
 * 作成された誘発型能力は発生源のカードを持たない（同 `CreatedAbilityInstance.source`）ので、
 * 作成したカード（同 `createdBy`）を発生源として扱う（ADR-0063）。バンクと誘発した能力の一覧の
 * 発生源（`perspective.ts` の `visibleAbility`）と同じにするためである。作成したカードも無ければ
 * `undefined` になる。
 */
function sourceOf(candidate: unknown): CardId | undefined {
  if (typeof candidate !== 'object' || candidate === null) return undefined

  const { source, createdBy } = candidate as { readonly source?: unknown; readonly createdBy?: unknown }
  if (typeof source === 'string') return source
  return typeof createdBy === 'string' ? createdBy : undefined
}

/**
 * 見えていないカードが盤面のどこにあるか（#127）。ゾーンに無ければ `undefined`。
 *
 * スクエアとリゾルブゾーンは見ない。どちらも表向きのカードしか置かれない（総合ルール 第2部
 * 第23章 1-1・第21章 12-2）ので、見えていないカードがそこに居ることは無い。
 *
 * 山札だけは位置も出さない。 持ち主であっても中身を見てはならないゾーンであり（同 第21章
 * 2-2）、画面にも 1 枚ずつは並ばない（`view-model.ts` の `COUNTED_ZONES`）。押す先が無いのに
 * 深さだけが分かると、そこだけ新しく読み取れるものが増える。
 */
function positionOf(board: DuelState, id: CardId): WireCardPosition | undefined {
  const found = PLAYERS.flatMap((player) =>
    PLAYER_ZONES.filter((zone) => zone !== '山札').flatMap((zone): readonly WireCardPosition[] => {
      const index = cardsIn(board, player, zone).findIndex((card) => card.id === id)
      return index === -1 ? [] : [{ player, zone, index }]
    }),
  )

  return found[0]
}

/**
 * 候補 1 つを、送れる形にする。
 *
 * 候補の型は選ばせる場面ごとに違う。 `Chooser` が候補を `unknown` として受け取るのはその
 * ためで、候補そのものからは何であるか尋ねられない。何が来るかを知っているのは呼んだ側なので、
 * 何のための選択か（`ChoicePurpose`）から読み方を決める。効果が選ばせている場面
 * （`効果の対象`）だけは、カード・スクエア・エリアのどれも来るので、候補の形で見分ける。
 * エリアの呼び名は選ぶプレイヤー（`chooser`）から見たものとして、盤面の行に直す。
 */
function describeCandidate(
  candidate: unknown,
  purpose: ChoicePurpose,
  visible: ReadonlySet<CardId>,
  board: DuelState,
  chooser: Player,
): WireCandidate {
  // 確認だけの選択。候補は何も指さない。
  if (purpose === '見たカードの確認' || purpose === 'してもよい') return { kind: '確認' }
  // 絞り込みに合うカードが無い時は、確認だけの選択になる（ADR-0069）。
  if (purpose === '相手の手札から選ぶ' && candidate === CONFIRMATION) return { kind: '確認' }

  // 能力が並ぶ場面。カードではないので、発生源のカードで指す。
  if (purpose === '解決する能力' || purpose === 'プランの置き換え') {
    const source = sourceOf(candidate)
    return { kind: '能力', source: source !== undefined && visible.has(source) ? source : undefined }
  }

  // きっかけが並ぶ場面。満たされた発動条件・起動条件そのものが候補になる。
  if (purpose === 'トラップのきっかけ') {
    const { occasion } = candidate as TrapConditionMet
    const unit = ({ id, square }: UnitOnSquare): WireCandidateUnit => ({ card: id, square })
    switch (occasion.kind) {
      case '侵入':
        return { kind: 'きっかけ', occasion: { kind: '侵入', invader: unit(occasion.invader) } }
      case '攻撃':
        return {
          kind: 'きっかけ',
          occasion: { kind: '攻撃', attacker: unit(occasion.attacker), attacked: unit(occasion.attacked) },
        }
      case 'スマッシュ':
        return { kind: 'きっかけ', occasion: { kind: 'スマッシュ', smasher: unit(occasion.smasher) } }
      case 'プラン':
        // めくれたカードは、プランゾーンか、次のめくりで置かれた捨札にある。どちらも公開されている。
        // 名前とレベルは、できごとの時点のデータから取得して含める。発動するまでにカードが別の場所へ動いても、
        // 画面と CPU が盤面から取得し直さずに済むようにするためである（ADR-0072）。
        return { kind: 'きっかけ', occasion: { kind: 'プラン', card: occasion.id, name: occasion.card.name, level: occasion.card.level } }
      case '捨札':
        return {
          kind: 'きっかけ',
          occasion: { kind: '捨札', unit: unit(occasion), name: occasion.card.name, level: occasion.card.level },
        }
    }
  }
  if (purpose === '勇気のきっかけ') {
    const { placed } = candidate as CourageConditionMet
    return { kind: 'きっかけ', occasion: { kind: '置かれた', unit: { card: placed.id, square: placed.square } } }
  }

  const id = cardIdOf(candidate)
  if (id !== undefined) {
    return visible.has(id) ? { kind: '見えている', card: id } : { kind: '見えていない', at: positionOf(board, id) }
  }

  // スクエアは盤面の位置なので、隠すものが無い。誰がどこを選べるかは、候補として並んだ時点で
  // 決まっている。
  const square = squareOf(candidate)
  if (square !== undefined) return { kind: 'スクエア', square }

  // エリアも盤面の位置なので、隠すものが無い。
  const row = areaRowOf(candidate, chooser)
  if (row !== undefined) return { kind: 'エリア', row }

  return { kind: '見えていない', at: undefined }
}

/**
 * 戻れない理由（ADR-0052・#142・#433）。`見た` は、見てはいけないはずのものを新しく見たこと、
 * `相手の手札に入った` は、選ぶ人から見て相手の手札にカードが入ったこと、`シャッフルした` は、
 * 山札をシャッフルしたことである。2 つ以上に当たる時は、この順で先のものを 1 つだけ返す。
 */
export type GoBackBlocker = '見た' | '相手の手札に入った' | 'シャッフルした'

/**
 * そのできごとでカードが手札に移ったプレイヤー。手札に移っていなければ `undefined`。
 *
 * 手札に移る操作を新しく作成する時は、ここにも追加する。戻れるかの判定（`blockerSince`）が使う。
 */
function handEnteredBy(event: DuelEvent): Player | undefined {
  if (event.kind === 'カードを引いた') return event.player
  if (event.kind !== '命令を実行した') return undefined

  const { instruction } = event
  switch (instruction.kind) {
    case 'カードを引く':
      return instruction.player
    case 'ゾーンへ置く':
    case '山札の1番上をゾーンへ置く':
      return instruction.to === '手札' ? instruction.player : undefined
    default:
      return undefined
  }
}

/**
 * その選択から戻れない理由。戻れるなら `undefined`。
 *
 * 戻れるかどうかは、比べる先の盤面（`started`）より後に起きたことで判定する。
 * 比べる先は、取り消せる人（`mayCancel`）なら行動を始める前の盤面、取り消せない人なら、その人が
 * 続けて答え始めた時の盤面である（ADR-0052）。取り消せない人は、答え始める前に見えたものを、
 * 戻っても見なかったことにできないためで、戻せるかを分けるのは、答え始めた後のことだけである。
 * 新しく見えたものが 1 枚でもあれば戻せない。見てから取り消せると、山札の 1 番上を覗く手立てになる。
 * 見えるようになったかを決めるのは射影ひとつ（`perspective.ts` の `visibleIdsOf`）である。
 *
 * 新しく見えたかは、いまの盤面と、比べる先の盤面より後に積まれたログの見え方（`log.ts` の
 * `RecordedEvent.seenBy`）の両方で判定する。いまの盤面だけだと、見えたカードが山札へ戻った後は
 * 何も見ていないことになる。選択の盤面を順に比べる方法では、選択を挟まずに見えて隠れたカードを
 * 取りこぼす。いまの盤面を比べるのは、ログに名指しされずに見えるようになったカードのためである。
 *
 * 見たことのある選択も戻せない（ADR-0041）。盤面の見え方は変わらないので、見えるように
 * なったかでは決められない。確認の選択そのもの（相手の手札を見て選ぶ選択を含む。見たことのログは
 * 答えの後に積まれるので、目的で判定する、ADR-0069）と、同じ行動の中でそれより後に出る選択は、
 * 比べる先の盤面より後に積まれたログに、相手の手札を見たこと・見せたこと・山札を読んだこと
 * （`isRevealingHidden`、ADR-0042・ADR-0052）があるかで決める。0 枚なら何も見えて
 * いないので、戻せる。
 *
 * 比べる先の盤面より後に、`player` から見て相手の手札にカードが入っていても戻せない（#433）。相手の
 * 手札に混ざったカードは、実際の卓では見分けて取り戻せないためである。どこから入ったかは問わない。
 * 同じ行動の中でまた出ていっていても戻せないので、いまの手札ではなく、積まれたログで判定する。
 *
 * 比べる先の盤面より後に山札をシャッフルしていても戻せない。シャッフルは通常は戻せない操作だから
 * で、新しく見えたものがあるかとは別の条件である。
 */
function blockerSince(
  board: DuelState,
  started: DuelState,
  player: Player,
  purpose: ChoicePurpose,
): GoBackBlocker | undefined {
  const visible = visibleIdsOf(board, player)
  const before = visibleIdsOf(started, player)
  // 比べる先の盤面より後に起きたこと。山札へ戻るなどして、いまは見えないカードを見たかは、ここに残る。
  const since = board.log.slice(started.log.length)
  const seenSince = since.flatMap(({ seenBy }) => seenBy[player])
  // 相手の手札を見て選ぶ選択（ADR-0069）も、見た選択そのものなので戻せない。見たことは答えの後に積まれる
  // ため、ログでは判定できず、目的で判定する。
  const looked =
    purpose === '見たカードの確認' ||
    purpose === '相手の手札から選ぶ' ||
    since.some(({ event }) => isRevealingHidden(event))
  if (looked || ![...visible, ...seenSince].every((card) => before.has(card))) return '見た'

  const enteredOpponentHand = since.some(({ event }) => {
    const owner = handEnteredBy(event)
    return owner !== undefined && owner !== player
  })
  if (enteredOpponentHand) return '相手の手札に入った'

  const shuffled = since.some(
    ({ event }) => event.kind === '命令を実行した' && event.instruction.kind === '山札をシャッフルする',
  )
  return shuffled ? 'シャッフルした' : undefined
}

/**
 * 選んでほしいことを、送れる形にする。
 *
 * 見えているかどうかはその選択が起きている盤面（`board`）で判定する。選ぶ人が見るのも
 * その盤面である（#142）ので、候補の説明と食い違わない。
 *
 * 戻れるかは、呼ぶ側が `blockerSince` で判定して渡す。
 *
 * 発生源（`source`）も同じ盤面から見る。見えていなければ落とす（#122）。見えていない
 * カードの識別子を渡さないのは候補と同じ扱いである。
 */
function describeChoice(
  board: DuelState,
  blocker: GoBackBlocker | undefined,
  candidates: readonly unknown[],
  player: Player,
  purpose: ChoicePurpose,
  mayDecline: boolean,
  answered: number,
  mayCancel: boolean,
  source: CardId | undefined,
  shown: readonly CardInstance[] | undefined,
  series: ChoiceSeries | undefined,
  may: ChoiceMay | undefined,
  declineConsequence: DeclineConsequence | undefined,
): WireChoice {
  const visible = visibleIdsOf(board, player)
  // 見せる一覧に載ったカードは、その選択の中では選ぶ人に見えているものとして送る（ADR-0042）。
  // 山札のカードが候補になる時、候補を位置のない「見えていない」で送ると、見ているものと記述が
  // 食い違う。戻れるかの判定には使わない（見せたことは、ログで見分ける）。
  const seen = shown === undefined ? visible : new Set([...visible, ...shown.map(({ id }) => id)])
  return {
    player,
    purpose,
    ...(source !== undefined && visible.has(source) ? { source } : {}),
    mayDecline,
    answered,
    mayCancel,
    mayGoBack: blocker === undefined,
    candidates: candidates.map((candidate) => describeCandidate(candidate, purpose, seen, board, player)),
    ...(shown === undefined ? {} : { shown: describeAllShown(shown, candidates) }),
    ...(series === undefined ? {} : { series }),
    // 選ぶ人に見えているカードだけを送る。見えていないカードの識別子は渡さない（候補と同じ扱い）。
    ...(may === undefined ? {} : { may: { action: may.action, targets: may.targets.filter((card) => visible.has(card)) } }),
    ...(declineConsequence === undefined ? {} : { declineConsequence }),
  }
}

/**
 * 見せる一覧を、送れる形にする。
 *
 * 画面は、見せる一覧つきの選択を一覧だけで出し、押せるのは一覧のカードのうち候補の番号を持つものと
 * 「確認した」だけである。一覧に載っていない候補があると、答える口が無くなるので、ここで断る
 * （ADR-0041）。候補は、「確認した」か、一覧のカードのどれかでなければならない。
 */
export function describeAllShown(shown: readonly CardInstance[], candidates: readonly unknown[]): readonly WireShownCard[] {
  const listed = new Set(shown.map((instance) => instance.id))
  if (candidates.some((candidate) => candidate !== CONFIRMATION && !listed.has(cardIdOf(candidate) ?? ''))) {
    throw new Error('見せる一覧に載っていない候補がある')
  }

  return orderShown(shown.map((instance) => describeShown(instance, candidates)))
}

/**
 * 見せる一覧の並べ方。選べるカードを先に、見えるだけのカードを後に並べ、それぞれの中は
 * カード名の順、同じ名前の中は識別子の順にする（ADR-0042）。
 *
 * 持ち順を使わない。 山札の順序は隠れた情報で、一覧に持ち順が残ると読み取れてしまう。
 * 渡された並びに依らず、中身だけで並びが決まる。識別子はシャッフルする前のデッキの並びから
 * 決まる（`setup.ts` の `library`）ので、山札の順序を表さない。選べるカードが無い一覧（相手の手札）は
 * カード名の順になる。
 */
export function orderShown(shown: readonly WireShownCard[]): readonly WireShownCard[] {
  const selectable = (one: WireShownCard): number => (one.candidate === undefined ? 1 : 0)
  return [...shown].sort((a, b) => {
    if (selectable(a) !== selectable(b)) return selectable(a) - selectable(b)
    const [nameA, nameB] = [a.instance.card.name, b.instance.card.name]
    if (nameA !== nameB) return nameA < nameB ? -1 : 1
    return a.instance.id < b.instance.id ? -1 : a.instance.id > b.instance.id ? 1 : 0
  })
}

/** 見せる一覧の 1 枚を、送れる形にする。候補になっているカードには、その番号を付ける。 */
function describeShown(instance: CardInstance, candidates: readonly unknown[]): WireShownCard {
  const candidate = candidates.findIndex((one) => cardIdOf(one) === instance.id)
  return { instance: instanceToWire(instance), ...(candidate < 0 ? {} : { candidate }) }
}

/**
 * 答えの並びを使って行動を適用する（ADR-0008）。
 *
 * 答えが足りているうちは進み、足りなくなったところで適用をやめて選んでほしいことを返す。
 * 呼んだ側は答えを 1 つ受け取り、それを末尾に足して同じ盤面に対してもう一度呼ぶ。エンジンは
 * 純粋なので、同じ盤面と同じ答えの並びからは必ず同じところまで進む。
 *
 * 答えが候補の範囲外のときと、行動が終わっても答えが余ったときは、例外を投げる。どちらも、
 * 答えの並びがこの盤面と合っていないことを表す（ADR-0053）。
 *
 * 途中で止めて待てるようにエンジンを作り替えるかわりに、やり直している。1 つの行動あたりの
 * 選択は多くて数回なので、やり直しの費用は問題にならない。
 */
export function applyWithAnswers(
  state: DuelState,
  action: LegalAction,
  answers: readonly ChoiceAnswer[],
): ActionProgress {
  return runWithAnswers(state, action, answers).progress
}

/**
 * その答えの並びで止まった選択から、戻れない理由。戻れる時と、選択を待っていない時は
 * `undefined`。引数は `applyWithAnswers` と同じで、`WireChoice.mayGoBack` が偽になるのは、これが
 * 値を返す時である。
 *
 * 戻る操作を断る側が、断る理由を選ぶために使う。盤面の並びに含めず、聞かれた時にやり直して判定する
 * （ADR-0008）。
 */
export function goBackBlocker(
  state: DuelState,
  action: LegalAction,
  answers: readonly ChoiceAnswer[],
): GoBackBlocker | undefined {
  return runWithAnswers(state, action, answers).blocker
}

/** 答えの並びで行動を適用し、進み具合と、止まった選択から戻れない理由を返す。 */
function runWithAnswers(
  state: DuelState,
  action: LegalAction,
  answers: readonly ChoiceAnswer[],
): { readonly progress: ActionProgress; readonly blocker?: GoBackBlocker | undefined } {
  let remaining = answers
  // 答えた人の並び。行動の途中で選ぶ人が替わるので（ADR-0052）、答えた数だけでなく、誰が答えたかを
  // 毎回、答えの並びから数える。記録に答えた人は残らない（ADR-0018）が、誰に聞くかはエンジンが同じに
  // 決めるので、打ち直しでも同じ並びになる。
  const answeredBy: Player[] = []
  // いま選んでいる人が続けて答え始めた、最初の選択が出た盤面（ADR-0052）。行動を取り消せない人は、
  // 戻っても、答え始める前に見えたものを見なかったことにはできない。戻れるかは、ここから見る。
  const runStart: { player: Player | undefined; board: DuelState | undefined } = { player: undefined, board: undefined }
  // 行動したのは優先権を持つプレイヤーである（`room.ts` の `act`）。
  const actor = state.turn.priority
  const chooser: Chooser = (
    candidates, player, purpose, board, mayDecline = false, source, shown, series, may, declineConsequence,
  ) => {
    // 選ぶ余地が無いなら聞かない。候補が 1 つで、選ばないことも選べないなら、答えは 1 通りしか
    // 無く、押させても盤面は同じところへ進む。答えとして数えないので、`ひとつ戻る`
    // （ADR-0008）はこの手前の選択まで戻る。確認の選択だけは別で、答えることが見せる一覧を
    // 届ける手段になっている（ADR-0041）ので、候補が 1 つでも聞く。
    const [only] = candidates
    // 相手の手札を見て選ぶ選択（ADR-0069）も同じで、手札が 1 枚の時に聞かずに進むと、一覧が届かないまま捨てられる。
    if (candidates.length === 1 && !mayDecline && purpose !== '見たカードの確認' && purpose !== '相手の手札から選ぶ') return only

    if (runStart.player !== player) {
      runStart.player = player
      runStart.board = board
    }
    const [answer, ...rest] = remaining
    if (answer === undefined) {
      // 答えが尽きたところで止まる。続けて答えた数は、末尾から同じ人が何個並ぶかである。
      let run = 0
      while (run < answeredBy.length && answeredBy[answeredBy.length - 1 - run] === player) run += 1
      // 取り消せるのは、行動した側が、行動していない側の答えを受け取る前だけである。
      const mayCancel = player === actor && answeredBy.every((who) => who === actor)
      // 取り消せる人は、行動を始める前の盤面と比べる。取り消せない人は、続けて答え始めた盤面と比べる。
      const base = mayCancel ? state : (runStart.board ?? state)
      const blocker = blockerSince(board, base, player, purpose)
      const choice = describeChoice(
        board, blocker, candidates, player, purpose, mayDecline, run, mayCancel, source, shown, series, may,
        declineConsequence,
      )
      throw { kind: CHOICE_NEEDED, choice, board, blocker } satisfies ChoiceNeeded
    }

    remaining = rest
    answeredBy.push(player)
    if (answer === '選ばない') return undefined
    if (!Number.isInteger(answer) || answer < 0 || answer >= candidates.length) {
      throw new Error(`候補にない番号が答えられた: ${answer}`)
    }

    return candidates[answer]
  }

  try {
    const advanced = applyLegalActionRecording(state, action, chooser)
    // 対戦の最中は、選んでほしいと返したところで答えを 1 つ足すだけなので、余らない。余るのは、
    // 記録した時より聞かれる選択が減った打ち直しである（#337）。黙って進めると、打った人が
    // 知らない盤面になる。
    if (remaining.length > 0) throw new Error(`行動が終わっても答えが余った: ${remaining.length} 個`)

    const { state: advancedState, phaseBreaks, eventBreaks } = advanced
    return { progress: { kind: '進んだ', state: advancedState, phaseBreaks, eventBreaks } }
  } catch (thrown) {
    if (isChoiceNeeded(thrown)) {
      const { board } = thrown
      return {
        progress: {
          kind: '選んでほしい',
          choice: thrown.choice,
          board: { ...board, phaseBreaks: [], eventBreaks: [] },
          phaseBreaks: board.phaseBreaks,
          eventBreaks: board.eventBreaks,
        },
        blocker: thrown.blocker,
      }
    }

    throw thrown
  }
}

import {
  DUEL_FORMATS,
  PLAYERS,
  applyWithAnswers,
  checkCardLimits,
  checkDeckForFormat,
  goBackBlocker,
  hasEnded,
  legalActions,
  passOutcome,
  perspectiveOf,
  prepareDuel,
  toWire,
  trackCards,
  trackingIdOf,
} from '@revolution/engine'
import { actionViewOf, choiceViewOf } from '@revolution/cpu'
import type {
  ActionProgress,
  CardPresentationOf,
  CardTracking,
  ChoiceAnswer,
  Deck,
  DeckId,
  DeckViolation,
  DuelFormat,
  DuelState,
  FromClient,
  GoBackBlocker,
  LegalAction,
  Opponent,
  OpponentKind,
  Player,
  Random,
  RestrictionChoice,
  RestrictionListId,
  RoomCode,
  Square,
  ToClient,
  WireEventBreak,
  WirePerspective,
  WireRoom,
  WireRoomRules,
} from '@revolution/engine'
import { ROOM_CPU, cpuParticipantOf, isCpu } from './cpu.js'
import type { RestrictionList } from './deck.js'

/**
 * ルームコードで 2 人を繋いで 1 つのデュエルを進めるところ（ADR-0004 / ADR-0008、#13）。
 *
 * 通信の手立ては持たない。 受け取ったメッセージ 1 つから、次の部屋の状態と「誰に何を送るか」を
 * 返すだけの純粋な関数である。ソケットを張るのも、受け取ったバイト列を組み立て直すのも、これを
 * 呼ぶ側の仕事になる。盤面を進めるところと同じように（ADR-0001）、決まりごとと I/O を分けている。
 *
 * カードを知らない。 使うデッキは外から渡してもらう（`RoomSetup`）。サーバがカードの実装に
 * 依存すると、カードを持たない環境（ADR-0002）で組み立てられなくなる。盤面に載せるカードの
 * 表記は engine が自分で書き出す（ADR-0010、`wire.ts`）ので、ここで読むことは無い。
 */

/** 部屋にいる 1 人。誰であるかを決めるのは通信の側なので、識別子だけを受け取る。 */
export type ParticipantId = string

/**
 * 参加者の表示名を引く（ADR-0020）。
 *
 * 部屋は名前を持たない。 預かっているのは置き場で（`store.ts`）、部屋が知っているのは席に
 * いる人の識別子だけである。ここでも決まりごとと I/O を分けている——引き方を渡してもらえば、
 * 部屋は置き場を知らないままロビーに名前を出せる。
 *
 * 渡されなければ、識別子をそのまま名前として使う。手元で立てたときは名乗りがそのまま表示名に
 * なる（ADR-0020）ので、そこがちょうど既定になる。
 */
export type Names = (participant: ParticipantId) => string

const asNamed: Names = (participant) => participant

/**
 * 席に持ち込まれたデッキ 1 つ（ADR-0021）。
 *
 * 識別子の並びと、その中身の両方を持つ。 打つのに要るのはカードのほうで、記録に残すのは
 * 識別子のほうである——カードそのものは非公開で（ADR-0002）、置き場に持ち込めない。
 */
export interface SeatedDeck {
  readonly cards: Deck
  /** カードを指す識別子の並び。部屋はこれを読み取らず、そのまま記録へ渡す。 */
  readonly keys: readonly string[]
}

/**
 * デッキを引いた結果（ADR-0021）。
 *
 * なりうる形を数え上げる。 引けたかどうかを真偽で返すと、なぜ引けなかったのかが落ちる——
 * 席に着けないデッキは理由が分かる形で断る（#194）ので、断り分けられる形で返す。
 */
export type SeatedDeckReading =
  | { readonly kind: '引けた'; readonly deck: SeatedDeck }
  /** その人のデッキにも既製デッキにも無い識別子。 */
  | { readonly kind: '無い' }
  /**
   * 取り下げられたカードを含む（ADR-0021）。
   *
   * 置き場からは消えないが、席には着けない。 デッキは識別子の並びで、指す先がプールから
   * 無くなれば組み直せない。抜けば、また席に着ける。
   */
  | { readonly kind: '使えないカードがある' }

/**
 * 席に持ち込めるデッキの引き方（ADR-0021）。
 *
 * 部屋はカードを知らないので、引くところを渡してもらう。何が引けるかを決めるのは、立てる時に
 * 渡されたものである（`deck.ts` の `deckSourceFrom`）。
 */
export interface DeckSource {
  readonly presentationOf?: CardPresentationOf
  /**
   * 座る人のデッキを識別子で引く。
   *
   * 誰が座るかを一緒に渡す。 自分のデッキは持ち主のものなので（ADR-0021）、識別子だけでは
   * 引けない。他人のデッキの識別子を送っても引けないのは、ここで持ち主を見るからである。
   */
  readonly of: (participant: ParticipantId, id: DeckId) => SeatedDeckReading
  /**
   * 選ばずに座った人が使うデッキ（ADR-0021）。人によって違うので、値ではなく引くところを
   * 渡してもらう。
   *
   * 既定が決まらないこともある（`undefined`）。前に選んだデッキが消えていた時がそれで、
   * その人は選び直すまで席に着けない。黙って別のデッキを差し込まない——選んだ覚えのない
   * デッキで相手の前に座ることになる。
   */
  readonly fallbackFor: (participant: ParticipantId) => DeckId | undefined
  /**
   * CPU の席に、何も選ばずに座らせる時のデッキ（ADR-0021、#195）。部屋を作る人ごとに決まる。
   *
   * `fallbackFor` とは別に覚える——自分が座るデッキと CPU に持たせるデッキは違ってよい。決まらない
   * こともあり（`undefined`）、その時は黙って別のものを差し込まずに断る。
   */
  readonly cpuFallbackFor: (owner: ParticipantId) => DeckId | undefined
  /** 識別子の並びから組み直す。1 つでも引けなければ `undefined`（`restore`）。 */
  readonly from: (keys: readonly string[]) => SeatedDeck | undefined
  /**
   * 部屋に当てられる禁止／制限リスト（ADR-0021）。渡された順で、先頭が既定になる（`rulesFor`）。
   *
   * デッキと一緒に渡してもらうのは、どちらも立てる時に渡されたものから決まり、部屋ごとに変わら
   * ないからである。
   */
  readonly restrictions: readonly RestrictionList[]
}

/**
 * 部屋のルール（ADR-0021）。部屋を作る人が決め、席に着くデッキはこれで確かめる。
 *
 * デッキはどのルールで組んだかを持たない（同）ので、同じデッキがある部屋では通り、別の部屋では
 * 通らない。
 */
export interface RoomRules {
  readonly format: DuelFormat
  /** 当てる禁止／制限リスト。`制限なし` はリストを 1 つも当てないことである。 */
  readonly restriction:
    | { readonly kind: '制限なし' }
    | { readonly kind: '禁止／制限リスト'; readonly list: RestrictionList }
}

/**
 * 記録に残す部屋のルール（ADR-0018）。リストは識別子だけを残す——中身は立てるたびに渡される
 * もので、残すと渡す側が直したリストと食い違う。
 */
export interface RecordedRules {
  readonly format: DuelFormat
  /** 当てていたリストの識別子。`制限なし` なら `undefined`。 */
  readonly restriction: RestrictionListId | undefined
}

/**
 * 部屋を作ってデュエルを始めるのに要るもの。呼ぶ側が用意する。
 *
 * デッキは入っていない。 どのデッキで座るかは座る人が決める（ADR-0021）ので、部屋ごとに
 * 引くのはシードと合言葉だけである。
 */
export interface RoomSetup {
  /** シャッフルと先攻・後攻の決定に使うシード（ADR-0005）。部屋ごとに変える。 */
  readonly seed: number
  /**
   * 新しい部屋に付ける合言葉（`部屋を作る`、#175）。すでに使われていれば、これを元に別のものを作る。
   *
   * シードから作ってはならない。 合言葉はロビーにいる全員に見える（`WireRoom`）ので、
   * シードが読み取れると山札の並びまで読み取れてしまう（ADR-0005）。
   */
  readonly code: RoomCode
}

/** 適用しかけている行動と、そこまでに受け取った答え（ADR-0008）。 */
interface PendingAction {
  readonly action: LegalAction
  readonly answers: readonly ChoiceAnswer[]
  /** いま答えを待っているプレイヤー。この人以外の答えは受け取らない。 */
  readonly player: Player
}

/** 始まっているデュエル。 */
interface DuelInRoom {
  readonly presentationOf?: CardPresentationOf
  readonly state: DuelState
  /** どちらの席に誰がいるか。 */
  readonly seats: Readonly<Record<Player, ParticipantId>>
  readonly pending: PendingAction | undefined
  /**
   * CPU が次の手を選ぶのに使う乱数列（`cpu.ts`、#175）。準備で使った続きから始める。
   *
   * 盤面が持つ乱数列（途中のシャッフル用、`DuelState.random`、ADR-0042）とは別の列である。CPU が
   * いない部屋では最初から動かない。
   */
  readonly random: Random
  /**
   * 席ごとの、最後に送った盤面と、その追跡の識別子（ADR-0079）。まだ送っていない席の分は無い。
   *
   * 置き場には書かない。立て直した部屋は空で始まり、最初に送る盤面で全部を新しく振る。CPU の席の分も
   * 持つ（届く先が無いだけで、人の席と同じに扱う）。
   */
  readonly tracking: Readonly<Partial<Record<Player, CardTracking>>>
}

/** 1 つの部屋。 */
export interface Room {
  readonly code: RoomCode
  /**
   * ロビーに出す名前（#175）。付けられていなければ合言葉がそのまま入る。
   *
   * 席とは関係が無い。 誰がいるかは出せない（名乗りは席に座れる合言葉である、ADR-0009）
   * ので、ロビーで部屋を見分けるためだけにある。
   */
  readonly name: string
  /** 入ってきた順の参加者。2 人目が来たところでデュエルが始まる。 */
  readonly participants: readonly ParticipantId[]
  /** 始まっていなければ `undefined`。 */
  readonly duel: DuelInRoom | undefined
  /**
   * 待っている人が選んだデッキ（ADR-0021）。選んでいなければ `undefined`。
   *
   * 始まるまでの預かりものである。 相手が来た時に、待っていた人がどのデッキで座るかはここから
   * 決まる。席に着いた後は使わない——デッキはもう盤面の中にある。
   *
   * 相手を待っている部屋には 1 人しかいないので、1 つで足りる。
   */
  readonly deck: DeckId | undefined
  /** その部屋のルール（ADR-0021）。作った時に決まり、部屋が続く限り変わらない。 */
  readonly rules: RoomRules
  /**
   * CPU が座っている席の名乗り（#175）。座っていなければ `undefined`。
   *
   * 部屋から見れば人と変わらない 1 人の参加者で、違うのは繋がっていないことだけである。
   * 送るものは届く先が無いので捨てる（`receive`）。
   */
  readonly cpu: ParticipantId | undefined
}

/** 開いているすべての部屋。ルームコードで引く。 */
export type Rooms = ReadonlyMap<RoomCode, Room>

/** 送り先の付いたメッセージ 1 つ。 */
export interface Delivery {
  readonly to: ParticipantId
  readonly message: ToClient
}

/**
 * 置き場へ書き足すもの 1 つ（ADR-0018）。
 *
 * 盤面は入っていない。 残すのはデッキとシードと「行動と答えの並び」で、そこから同じ盤面を
 * いつでも作り直せる（ADR-0008）。盤面を残すと 3 桁大きくなる。
 *
 * ここは値を作るだけで、書かない。 書くのは接続を持つ側である（`serve.ts`）。部屋の
 * 決まりごとが I/O を持たないのは、送るものについてと同じである。
 */
export type DuelRecord =
  | {
      readonly kind: '始まった'
      readonly code: RoomCode
      readonly name: string
      readonly seats: Readonly<Record<Player, ParticipantId>>
      readonly cpu: ParticipantId | undefined
      readonly seed: number
      /**
       * 席の順に並べた、デッキに入っていたカードの識別子（ADR-0021）。
       *
       * カードそのものは残せない（非公開である、ADR-0002）ので、指すものだけを残す。
       * その対戦で使われたデッキそのものである——サーバに渡されているデッキと突き合わせて
       * いた頃（#105）は、デッキが 1 組しか無い前提の作りだった。座る人がデッキを選ぶように
       * なれば、その前提は消える。
       *
       * 戻すときは識別子からカードを引き直す（`restore`）。プールから取り下げられたカードを
       * 含む記録は作り直せない——それは避けられない（ADR-0018）。
       */
      readonly decks: readonly [readonly string[], readonly string[]]
      /** その部屋のルール（ADR-0021）。立て直した部屋も同じルールになる（`restore`）。 */
      readonly rules: RecordedRules
    }
  | {
      readonly kind: '打たれた'
      readonly code: RoomCode
      readonly action: LegalAction
      readonly answers: readonly ChoiceAnswer[]
    }
  | {
      /**
       * その部屋がもう無い。記録は消さない（ADR-0018）が、戻す先が無い。
       *
       * 打っている途中に投げ出された対戦も、決着して全員が出た部屋も、ここへ来る（ADR-0017）。
       */
      readonly kind: '閉じた'
      readonly code: RoomCode
    }

/** 置き場から読み出した対戦 1 つ。立て直したときに、ここから部屋を作り直す。 */
export interface StoredDuel {
  readonly code: RoomCode
  readonly name: string
  readonly seats: Readonly<Record<Player, ParticipantId>>
  readonly cpu: ParticipantId | undefined
  readonly seed: number
  readonly decks: readonly [readonly string[], readonly string[]]
  readonly rules: RecordedRules
  readonly steps: readonly { readonly action: LegalAction; readonly answers: readonly ChoiceAnswer[] }[]
}

/**
 * 置き場から読み出した、開いている対戦 1 つ（`Store.openDuels`）。
 *
 * JSON として読めない列があれば、合言葉と理由だけになる（#342）。読み出しで落とさずに
 * 返すのは、作り直さない対戦を飛ばしてログに出すのを `restore` の 1 か所に集めるためである。
 */
export type OpenDuel = (StoredDuel & { readonly kind: '読めた' }) | UnreadableDuel

/** JSON として読めない列があった対戦（`OpenDuel`）。理由は列の名前までで、読めなかった文字列は持たない。 */
export interface UnreadableDuel {
  readonly kind: '読めない'
  readonly code: RoomCode
  readonly reason: string
}

/** メッセージ 1 つを受け取った結果。 */
export interface RoomOutcome {
  readonly rooms: Rooms
  readonly deliveries: readonly Delivery[]
  /** 置き場へ書き足すもの。書くのは呼ぶ側である（ADR-0018）。 */
  readonly records: readonly DuelRecord[]
}

export function emptyRooms(): Rooms {
  return new Map()
}

/**
 * 置き場に残っていた対戦から、部屋を作り直す（ADR-0018）。
 *
 * 立て直しても対戦が消えなくなる。 ADR-0009 と ADR-0014 と ADR-0015 が「置き直せばそのとき
 * 進んでいた対戦は消える」と書いてきたのは、残す先が無かったからである。
 *
 * 作り直すのは、記録した入力をもう一度打ち直すことである。エンジンが純粋で、同じ盤面と同じ
 * 答えの並びからは必ず同じところへ進む（ADR-0001、ADR-0008）ので、盤面を残しておく必要が無い。
 *
 * 選びかけていたものは戻らない。 答えは行動が終わるまで確定しないので書いていない
 * （`advance`）。繋ぎ直した人は、その行動をもう一度選ぶところから始める。貯めた答えを
 * 覚えておく仕組みは要らない（ADR-0008）。
 *
 * 作り直せなかった対戦は捨てる。消すのではない。 記録は置き場に残っており、戻す先の部屋が
 * できないだけである。使われていたカードがプールから取り下げられていれば、同じところへ進まない
 * ——これは避けられない（ADR-0018）。
 *
 * 捨てた対戦は `skipped` で知らせる（#308）。受けた側がログに出す。ルールの結果を変えた
 * サーバで、変える前の記録を打ち直すと、エンジンが例外を投げうる。例外も捨てる理由の 1 つ
 * として受け止める——受け止めなければ、1 つの対戦のために立ち上がれなくなる。置き場で
 * JSON として読めなかった対戦も、同じく捨てて知らせる（#342）。
 */
export function restore(
  stored: readonly OpenDuel[],
  decks: DeckSource,
  skipped: (skip: SkippedDuel) => void = () => {},
): Rooms {
  const rooms = new Map<RoomCode, Room>()
  for (const duel of stored) {
    if (duel.kind === '読めない') {
      skipped({ code: duel.code, reason: duel.reason })
      continue
    }

    const replayed = replayCaught(duel, decks)
    if (replayed.kind === '作り直した') rooms.set(replayed.room.code, replayed.room)
    else skipped({ code: duel.code, reason: replayed.reason })
  }

  return rooms
}

/**
 * 作り直さずに捨てた対戦（`restore`）。
 *
 * 理由は、決まった言い回しか、投げられた例外のメッセージか、置き場で読めなかった列の名前
 * （`UnreadableDuel`）である。エンジンが自分で投げるメッセージが含むのは、行えなかった理由の
 * 種類か、答えの番号か、余った答えの数だけで、手札・カード名などの対戦の中身は含まない。
 *
 * 想定外の例外（エンジンの不具合で起きる `TypeError` など）も、メッセージをそのまま使う。
 * そのメッセージは実行環境が作るので、読もうとしたキー（カードの識別子など）が入りうる。
 * 種類の名前だけにしないのは、不具合を調べる手がかりを残すためである（#308）。
 */
export interface SkippedDuel {
  readonly code: RoomCode
  readonly reason: string
}

/** 打ち直した結果。作り直せなければ、その理由。 */
type Replayed = { readonly kind: '作り直した'; readonly room: Room } | { readonly kind: '捨てた'; readonly reason: string }

/** `replay` が投げたものも、捨てる理由にする。 */
function replayCaught(stored: StoredDuel, source: DeckSource): Replayed {
  try {
    return replay(stored, source)
  } catch (thrown) {
    return { kind: '捨てた', reason: thrown instanceof Error ? thrown.message : '例外ではない値が投げられた' }
  }
}

/** 記録した入力を打ち直して部屋を作る。同じところへ進まなければ、捨てる理由を返す。 */
function replay(stored: StoredDuel, source: DeckSource): Replayed {
  // 記録が持っているデッキで打ち直す（ADR-0021）。識別子の並びが残っているので、いま渡されて
  // いるものと突き合わせる必要は無い。並び順まで残すのは、それがシャッフルの入力そのもの
  // だからである（`prepareDuel`）。
  const first = source.from(stored.decks[0])
  const second = source.from(stored.decks[1])
  // 引けないカードを含むなら、その対戦は作り直せない。記録は消さない（ADR-0018）。
  if (first === undefined || second === undefined) return { kind: '捨てた', reason: 'デッキが引けない' }

  const decks: readonly [Deck, Deck] = [first.cards, second.cards]
  const prepared = prepareDuel({ decks, seed: stored.seed })
  if (prepared.kind !== '準備完了') return { kind: '捨てた', reason: '準備できない' }

  let state = prepared.state
  for (const step of stored.steps) {
    const progress = applyWithAnswers(state, step.action, step.answers)
    // 答えが足りないなら、そこから先は作り直せない。途中まで作った盤面は使わない——打った
    // 人が知らない盤面を席に出すことになる。行えない行動、範囲外の答え、余った答えは、エンジンが
    // 例外を投げる（`replayCaught`）。
    if (progress.kind !== '進んだ') return { kind: '捨てた', reason: '答えが足りない' }

    state = progress.state
  }

  const seated = [stored.seats.先攻, stored.seats.後攻]
  const room: Room = {
    code: stored.code,
    name: stored.name,
    // 席に着いた後の部屋なので、選びかけのデッキは持たない。
    deck: undefined,
    rules: rulesRestored(stored.rules, source.restrictions),
    // 入ってきた順は残していない。席に着いている 2 人であることだけが要る。
    participants: seated,
    duel: {
      state,
      seats: stored.seats,
      presentationOf: source.presentationOf,
      pending: undefined,
      // 準備で使った続きから始める。CPU がこの先どう打つかは、立て直す前とは変わる
      // （選ぶのに使った乱数は記録していない）。打たれた手は変わらない。
      random: prepared.random,
      tracking: {},
    },
    cpu: stored.cpu,
  }
  return { kind: '作り直した', room }
}

/**
 * 記録に残っていたルールを、いま渡されているリストに当て直す（ADR-0021）。
 *
 * 残っていた識別子のリストがもう渡されていなければ、渡されたリストの先頭を当てる。 1 つも
 * 無ければ `制限なし` にする。渡す側がリストを差し替えた後に立て直した場合がこれにあたる。
 *
 * デッキは確かめ直さない。 立て直す部屋はもう打ち始めていて、席に着いた時のリストで確かめて
 * ある。当て直しで変わるのは、ロビーに出るルールだけである。
 */
function rulesRestored(recorded: RecordedRules, lists: readonly RestrictionList[]): RoomRules {
  if (recorded.restriction === undefined) return { format: recorded.format, restriction: { kind: '制限なし' } }

  const list = lists.find((each) => each.id === recorded.restriction) ?? lists[0]
  return {
    format: recorded.format,
    restriction: list === undefined ? { kind: '制限なし' } : { kind: '禁止／制限リスト', list },
  }
}

/** 記録に残す形にする。リストは識別子だけを残す（`RecordedRules`）。 */
function recordedRulesOf(rules: RoomRules): RecordedRules {
  return {
    format: rules.format,
    restriction: rules.restriction.kind === '制限なし' ? undefined : rules.restriction.list.id,
  }
}

/** 禁止／制限リストの選び方を読んだ結果（`CardsReading`（`owned-deck.ts`）と同じ形）。 */
export type RestrictionChoiceReading =
  | { readonly kind: '決まった'; readonly choice: RestrictionChoice | undefined }
  | { readonly kind: '断る'; readonly reason: string }

/**
 * 送られてきたものを、禁止／制限リストの選び方として読む。
 *
 * `parse`（`serve.ts`）は `kind` しか見ないので、ここに来る値は画面が送ったとおりとは限らない
 * （ADR-0010）。`rulesFor` は `choice.kind` を直に読むため、確かめずに渡すと `null` などで投げて
 * 接続ごと落ちる（#215）。部屋を作る・デッキを確かめる・デッキを共有する、3 つの経路すべてが
 * ここを通ってから `rulesFor` に渡す。
 */
export function readRestrictionChoice(raw: unknown): RestrictionChoiceReading {
  const refuse = (): RestrictionChoiceReading => ({ kind: '断る', reason: '禁止／制限リストの選び方が読めません' })
  if (raw === undefined) return { kind: '決まった', choice: undefined }
  if (typeof raw !== 'object' || raw === null) return refuse()

  const { kind } = raw as { readonly kind?: unknown }
  if (kind === '制限なし') return { kind: '決まった', choice: { kind: '制限なし' } }
  if (kind !== '禁止／制限リスト') return refuse()

  const { id } = raw as { readonly id?: unknown }
  if (typeof id !== 'string') return refuse()

  return { kind: '決まった', choice: { kind: '禁止／制限リスト', id } }
}

/**
 * 部屋を作る人が選んだものから、部屋のルールを決める（ADR-0021）。決められなければ断る理由を返す。
 *
 * 選ばなければ、形式は構築戦、リストは渡された先頭のものになる。 リストが 1 つも渡されて
 * いなければ `制限なし` である。
 *
 * 形式もリストも送られてきた値なので、知らないものは断る。画面は選択肢の中からしか送らない
 * はずだが、それを信じない（ADR-0010）。
 *
 * デッキを組みながら確かめる時も、ここで決める（`serve.ts`）。部屋を作る時と既定が食い違うと、
 * 組んでいる時に通ったデッキが、何も選ばずに作った部屋で断られる。
 */
export function rulesFor(
  format: DuelFormat | undefined,
  choice: RestrictionChoice | undefined,
  lists: readonly RestrictionList[],
): RoomRules | string {
  const chosenFormat = format ?? '構築戦'
  if (!DUEL_FORMATS.includes(chosenFormat)) return 'その形式はありません'

  if (choice === undefined) {
    const [first] = lists
    return {
      format: chosenFormat,
      restriction: first === undefined ? { kind: '制限なし' } : { kind: '禁止／制限リスト', list: first },
    }
  }
  if (choice.kind === '制限なし') return { format: chosenFormat, restriction: { kind: '制限なし' } }

  const list = lists.find((each) => each.id === choice.id)
  if (list === undefined) return 'その禁止／制限リストはありません'

  return { format: chosenFormat, restriction: { kind: '禁止／制限リスト', list } }
}

/** 何も選ばずに決まる部屋のルール。合言葉を直に指して作られた部屋が使う（`enter`）。 */
function defaultRules(lists: readonly RestrictionList[]): RoomRules {
  const rules = rulesFor(undefined, undefined, lists)
  // 何も選ばなければ、知らないものを指すことは無い。
  if (typeof rules === 'string') throw new Error(rules)

  return rules
}

/**
 * デッキがルールで通らない点（ADR-0021）。通るなら空。
 *
 * 形式の規定と、禁止／制限リストの上限の両方を当てる。 席に着く時（`refusalOfDeck`）と、
 * 組みながら確かめる時（`serve.ts`）で同じものを当てる。
 */
export function violationsUnder(deck: Deck, rules: RoomRules): readonly DeckViolation[] {
  return [
    ...checkDeckForFormat(deck, rules.format),
    ...(rules.restriction.kind === '制限なし' ? [] : checkCardLimits(deck, rules.restriction.list.limits)),
  ]
}

/**
 * 持ち込もうとしているデッキが、部屋のルールで通らない理由（ADR-0021）。通るなら `undefined`。
 *
 * 席に着く時に確かめる。 形式の規定と、禁止／制限リストの上限の両方を当てる。デッキを選び
 * 直せば通るかもしれないので、何が足りないかを添えて返す。
 */
function refusalOfDeck(
  rules: RoomRules,
  participant: ParticipantId,
  chosen: DeckId | undefined,
  decks: DeckSource,
): string | undefined {
  return refusalOfSeating(rules, participant, chosen ?? decks.fallbackFor(participant), decks, '人')
}

/**
 * 席に着こうとしているデッキが、部屋のルールで通らない理由。通るなら `undefined`。
 * デッキの識別子は決まったものを受け取る——何を既定にするかは席ごとに違う（CPU の席は
 * `cpuFallbackFor`）ので、呼ぶ側が決めてから渡す。
 */
function refusalOfSeating(
  rules: RoomRules,
  shelf: ParticipantId,
  id: DeckId | undefined,
  decks: DeckSource,
  seat: SeatKind,
): string | undefined {
  const whose = whoseOf(seat)
  if (id === undefined) return `${whose}デッキが選ばれていません`

  const reading = decks.of(shelf, id)
  if (reading.kind !== '引けた') return refusalOfReading(reading, seat)

  return refusalOfViolations(violationsUnder(reading.deck.cards, rules), seat)
}

/** デッキがルールで通らない点を、断る理由として読める文にする。通るなら `undefined`。 */
function refusalOfViolations(violations: readonly DeckViolation[], seat: SeatKind): string | undefined {
  if (violations.length === 0) return undefined

  return `${whoseOf(seat)}デッキがこの部屋のルールを満たしていません: ${violations.map(describeViolation).join('、')}`
}

/** 引けなかったデッキを、断る理由として読める文にする（#194）。 */
function refusalOfReading(
  reading: Exclude<SeatedDeckReading, { readonly kind: '引けた' }>,
  seat: SeatKind,
): string {
  const whose = whoseOf(seat)
  switch (reading.kind) {
    case '無い':
      return `${whose}デッキが見つかりません`
    case '使えないカードがある':
      return `${whose}デッキに、いまは使えないカードが入っています`
  }
}

/**
 * デッキの不備 1 つを、断る理由として読める文にする。
 *
 * `serve.ts` の共有（ADR-0022）からも使う。 共有する時に規定を満たしているかを確かめるのは
 * 席に着く時と同じ判定（`violationsUnder`）なので、断る理由の書き方も揃える。
 */
export function describeViolation(violation: DeckViolation): string {
  switch (violation.kind) {
    case '枚数不足':
      return `${violation.minimum} 枚に ${violation.minimum - violation.count} 枚足りません`
    case '同名の入れすぎ':
      return `「${violation.name}」が ${violation.count} 枚入っています（${violation.maximum} 枚まで）`
    case 'スターアイコンの入れすぎ':
      return `スターアイコンが ${violation.stars} 個あります（${violation.maximum} 個まで）`
    case '禁止／制限の入れすぎ':
      return violation.maximum === 0
        ? `禁止カード「${violation.name}」が入っています`
        : `制限カード「${violation.name}」が ${violation.count} 枚入っています（${violation.maximum} 枚まで）`
  }
}

/** ロビーに出す形にする。リストの中身は出さない（`WireRoomRules`）。 */
function wireRulesOf(rules: RoomRules): WireRoomRules {
  const restriction = rules.restriction
  return {
    format: rules.format,
    restriction:
      restriction.kind === '制限なし'
        ? restriction
        : { kind: '禁止／制限リスト', id: restriction.list.id, name: restriction.list.name },
  }
}

/**
 * メッセージを 1 つ受け取り、次の部屋の状態と送るものを返す。
 *
 * 受け取れないメッセージ（部屋にいない、優先権が無い、行えない行動）には `行えなかった` を
 * 送り主にだけ返し、部屋はそのままにする。相手には何も送らない。 何を試したかは、相手に
 * とっては知る筋合いの無いことである。
 */
export function receive(
  rooms: Rooms,
  participant: ParticipantId,
  message: FromClient,
  setup: RoomSetup,
  decks: DeckSource,
  connected: ReadonlySet<ParticipantId>,
  names: Names = asNamed,
): RoomOutcome {
  const outcome = handle(rooms, participant, message, setup, decks, connected, names)

  // 相手が CPU なら、そのまま打てるところまで打つ（#175）。送り主のいる部屋だけを進める。
  // ほかの部屋の CPU は、その部屋で手が打たれた時に動く。
  const code = roomOf(outcome.rooms, participant)?.code
  const played = code === undefined ? outcome : withCpu(outcome, code)

  // CPU は繋がっていないので、宛てたものは届く先が無い（`serve.ts`）。ここで落とす。
  // 記録は落とさない。 CPU が打った手も、その対戦を作り直すのに要る（ADR-0018）。
  return { ...played, deliveries: played.deliveries.filter((delivery) => !isCpu(delivery.to)) }
}

function handle(
  rooms: Rooms,
  participant: ParticipantId,
  message: FromClient,
  setup: RoomSetup,
  decks: DeckSource,
  connected: ReadonlySet<ParticipantId>,
  names: Names,
): RoomOutcome {
  switch (message.kind) {
    case '部屋に入る':
      return enter(rooms, participant, message.room, message.deck, setup, decks, connected, names)
    case '部屋を作る':
      return open(rooms, participant, message, setup, decks, connected, names)
    // 表示名を決めるのは部屋の外のことである（ADR-0020）。預かるのは置き場で、決まりを見るのは
    // `name.ts`、受けるのは `serve.ts` である。部屋に届く頃には名前は決まっている。
    case '名前を決める':
      return { rooms, deliveries: [], records: [] }
    // 自分のデッキも部屋の外のことである（ADR-0021）。預かるのは置き場で、決まりを見るのは
    // `owned-deck.ts`、受けるのは `serve.ts` である。組みながら確かめるのも同じで、部屋を
    // 作らずに部屋のルールを当てるだけである（`violationsUnder`）。
    case 'デッキを保存する':
    case 'デッキを消す':
    case 'デッキをコピーする':
    case 'デッキを確かめる':
    // レシピと共有も部屋の外のことである（ADR-0022）。預かるのは置き場で、決まりを見るのは
    // `recipe.ts`、受けるのは `serve.ts` である。
    case 'デッキを共有する':
    case '共有を取り消す':
    case '共有の公開範囲を変える':
    case 'レシピを見る':
    case 'レシピの一覧を見る':
    // 画面の好みも部屋の外のことである（ADR-0083）。預かるのは置き場で、受けるのは `serve.ts` である。
    case '画面の好みを保存する':
      return { rooms, deliveries: [], records: [] }
    case 'ロビーに戻る':
      return leave(rooms, participant, connected)
    case '行動する':
      return act(rooms, participant, message.action)
    case '選ぶ':
      return answer(rooms, participant, message.answer)
    case 'ひとつ戻る':
      return rewind(rooms, participant, 'ひとつ')
    case '取り消す':
      return rewind(rooms, participant, 'すべて')
  }
}

/**
 * いま開いている部屋の一覧（#175）。作られた順に並ぶ。
 *
 * そこにいる人の表示名を出す（ADR-0020）。名乗りが席に座れる合言葉だった頃は出せなかった
 * （ADR-0009）が、席はログインから来る身元で決まるようになった（ADR-0019）。
 *
 * CPU の名乗りは出さない。 座っているかどうかは `cpu` が持っており、CPU に表示名は無い。
 */
export function lobbyOf(rooms: Rooms, names: Names = asNamed): readonly WireRoom[] {
  return [...rooms.values()].map((room) => ({
    code: room.code,
    name: room.name,
    status: statusOf(room),
    cpu: room.cpu !== undefined,
    occupants: room.participants.filter((each) => !isCpu(each)).map((each) => names(each)),
    rules: wireRulesOf(room.rules),
  }))
}

function statusOf(room: Room): WireRoom['status'] {
  if (room.duel === undefined) return '相手を待っている'

  return hasEnded(room.duel.state) ? '終わった' : '対戦中'
}

/**
 * その部屋で誰と打っているか（ADR-0020）。
 *
 * 見る人ごとに違う。 相手が誰かは席によって変わるので、相手そのものを受け取る。部屋から
 * 引き当てない——`席についた` は 2 人ぶん作られ、それぞれの相手はもう一方である。
 */
function opponentOf(room: Room, partner: ParticipantId, names: Names): Opponent {
  return room.cpu === undefined ? { kind: '人間', name: names(partner) } : { kind: 'CPU' }
}

function refuse(rooms: Rooms, participant: ParticipantId, reason: string): RoomOutcome {
  return { rooms, deliveries: [{ to: participant, message: { kind: '行えなかった', reason } }], records: [] }
}

function withRoom(rooms: Rooms, room: Room): Rooms {
  return new Map([...rooms, [room.code, room]])
}

/**
 * 先に起きたことを、後から起きたことの前に足す（ADR-0018）。
 *
 * 部屋を移るときは、出たことと入ったことが 1 つのメッセージで両方起きる。書く順は起きた順で
 * なければならない——閉じたことを後に書くと、新しく始まった対戦のほうが閉じられる。
 */
function after(records: readonly DuelRecord[], outcome: RoomOutcome): RoomOutcome {
  return records.length === 0 ? outcome : { ...outcome, records: [...records, ...outcome.records] }
}

/**
 * その部屋から 1 人を抜けさせる。誰もいなくなった部屋は取り除く。
 *
 * 打っている途中に抜けられたら、部屋ごと取り除く（#175）。席は 2 つで（ADR-0004）、抜けた
 * 席に誰かが座り直すことはない（`enter` が断る）ので、その対戦はもう続けられない。 残して
 * おくと、動かない対戦がロビーに「対戦中」として残り、戻ってきた相手は誰も来ない席に座り続ける
 * ことになる。
 *
 * 終わった対戦の部屋は残す。 終わった盤面はもう動かない（総合ルール 第3部 第3章 3）ので、
 * 残ったほうが入り直せば、同じ席で終わった盤面を見られる。席の並び（`duel.seats`）から抜かない
 * のもそのためである。
 */
function withoutParticipant(
  rooms: Rooms,
  room: Room,
  participant: ParticipantId,
): { readonly rooms: Rooms; readonly records: readonly DuelRecord[] } {
  const next = new Map(rooms)
  // 部屋が無くなったことは置き場にも伝える（ADR-0018）。記録そのものは消さない。 戻す先が
  // 無くなっただけで、そこで何が打たれたかは残る。
  const closed: readonly DuelRecord[] = [{ kind: '閉じた', code: room.code }]

  if (room.duel !== undefined && !hasEnded(room.duel.state)) {
    next.delete(room.code)
    return { rooms: next, records: closed }
  }

  const remaining = room.participants.filter((each) => each !== participant)
  // 残ったのが CPU だけなら、その部屋にはもう誰もいない（#175）。CPU は繋がっておらず、
  // 入り直してくることも無いので、待たせておく先が無い。
  if (remaining.every((each) => isCpu(each))) {
    next.delete(room.code)
    return { rooms: next, records: closed }
  }

  next.set(room.code, { ...room, participants: remaining })
  return { rooms: next, records: [] }
}

/**
 * その部屋を抜けられるか（#92）。
 *
 * 抜けられるのは、まだ相手を待っているだけの部屋と、決着した部屋である。打っている途中の
 * 部屋は抜けられない。 合言葉を打ち間違えただけで対戦が消えることになるためである。人を
 * 相手に意図して投げ出す経路は、席をどう扱うかを決めてから別に足す。
 *
 * 打っている途中でも抜けられるのは 2 つの場合だけである（#175）。
 *
 * - CPU との対戦。 抜けられなくしているのは相手の対戦を消さないためであり、CPU の側には
 *   消えて困るものが無い。1 人で始めた対戦を終えるまでロビーに戻れないのはおかしい。
 * - 相手が繋がっていない対戦。 相手が画面を閉じるとその席には誰も戻ってこない（名乗りは
 *   画面が覚えているもので、閉じれば消える、ADR-0009）。残された側が永久に待たされ、その部屋も
 *   ロビーに残り続けることになる。回線が切れただけなら相手は戻ってくる（ADR-0016）ので、
 *   抜けるかどうかは人が決める。ここでは口を開けるだけである。
 */
function canLeave(room: Room, participant: ParticipantId, connected: ReadonlySet<ParticipantId>): boolean {
  if (room.duel === undefined || hasEnded(room.duel.state)) return true
  if (room.cpu !== undefined) return true

  return room.participants.every((each) => each === participant || !connected.has(each))
}

/** その参加者がいる部屋。どこにもいなければ `undefined`（＝ロビーにいる）。 */
export function roomOf(rooms: Rooms, participant: ParticipantId): Room | undefined {
  return [...rooms.values()].find((room) => room.participants.includes(participant))
}

/**
 * その人の向かいの席にいる相手。まだデュエルが始まっていなければ `undefined`（#175）。
 *
 * 席から引く。部屋にいる人から引くのではない。 相手が部屋を出た後も席の並びは残る
 * （`withoutParticipant`）ので、出ていった相手もここでは分かる。 出ていったかどうかは、
 * その名乗りが `participants` にあるかで見る。
 */
export function partnerOf(room: Room, participant: ParticipantId): ParticipantId | undefined {
  const duel = room.duel
  if (duel === undefined) return undefined

  return seats(duel).find(([, who]) => who !== participant)?.[1]
}

/** ロビーに出す名前の長さの上限。一覧が読めなくなるほど長い名前を置かせない。 */
const NAME_LIMIT = 24

/** 付けられた名前。空なら合言葉をそのまま名前にする。 */
function nameOf(name: string, code: RoomCode): string {
  const trimmed = name.trim().slice(0, NAME_LIMIT)

  return trimmed === '' ? code : trimmed
}

/** まだ使われていない合言葉。渡されたものが空いていればそれを使う。 */
function unusedCode(rooms: Rooms, code: RoomCode): RoomCode {
  let candidate = code
  for (let n = 2; rooms.has(candidate); n += 1) candidate = `${code}-${n}`

  return candidate
}

/**
 * 新しい部屋を作って、そこに入る（#175）。
 *
 * 合言葉を決めるのはサーバである。 打つ前に相手と決めておかなくても、ロビーに並んだ部屋を
 * 選べば入れる。相手が `CPU` なら、もう一方の席には繋がっていない参加者（`cpu.ts`）が座り、
 * 2 人揃ったものとしてそのまま始まる。
 *
 * いま打っている途中の部屋にいるなら断る。抜けられる部屋にいるなら、そこを出てから作る
 * （`enter` と同じ扱い、#92）。
 *
 * 作る人が選んだルールで、その人のデッキを確かめる（ADR-0021）。通らなければ部屋を作らずに
 * 断り、いる部屋からも出さない。相手が CPU なら、CPU の席のデッキも確かめる——通らないまま
 * 作ると、始まらない部屋ができる。
 */
function open(
  rooms: Rooms,
  participant: ParticipantId,
  opening: Extract<FromClient, { readonly kind: '部屋を作る' }>,
  setup: RoomSetup,
  decks: DeckSource,
  connected: ReadonlySet<ParticipantId>,
  names: Names,
): RoomOutcome {
  const { name, against } = opening
  const current = roomOf(rooms, participant)
  if (current !== undefined && !canLeave(current, participant, connected)) {
    return refuse(rooms, participant, 'ほかの部屋にいる')
  }

  const restriction = readRestrictionChoice(opening.restriction)
  if (restriction.kind === '断る') return refuse(rooms, participant, restriction.reason)
  const rules = rulesFor(opening.format, restriction.choice, decks.restrictions)
  if (typeof rules === 'string') return refuse(rooms, participant, rules)

  // 合言葉と CPU の席を、デッキを確かめる前に決める。 CPU のデッキも誰が座るかで引くので
  // （`DeckSource`）、席に着く人が分かっていないと確かめられない。どちらも部屋を作らずに
  // 決まるので、断る時は今までどおり何も変えずに返る。
  const leaving = current === undefined ? undefined : withoutParticipant(rooms, current, participant)
  const left = leaving?.rooms ?? rooms
  const closed = leaving?.records ?? []
  const code = unusedCode(left, setup.code)
  const cpu = against === 'CPU' ? cpuParticipantOf(code) : undefined

  // CPU の席のデッキは、作る人の棚から引く（#195）。既定も作る人ごとに決まる。
  // 人の部屋では使わないので、既定も引かない（置き場への問い合わせを増やさない）。
  const cpuDeck = cpu === undefined ? undefined : (opening.cpuDeck ?? decks.cpuFallbackFor(participant))
  const refusal =
    refusalOfDeck(rules, participant, opening.deck, decks) ??
    (cpu === undefined ? undefined : refusalOfSeating(rules, participant, cpuDeck, decks, 'CPU'))
  if (refusal !== undefined) return refuse(rooms, participant, refusal)

  const opened: Room = {
    code,
    name: nameOf(name, code),
    participants: [participant],
    duel: undefined,
    deck: opening.deck,
    rules,
    cpu,
  }
  if (opened.cpu === undefined) {
    return {
      rooms: withRoom(left, opened),
      deliveries: [{ to: participant, message: { kind: '相手を待っている', room: code } }],
      records: closed,
    }
  }

  // 確かめたデッキと座るデッキは同じものである。 既定を決めたあとの識別子をそのまま渡す
  // ——`start` に既定を決め直させると、CPU の席が人の席の既定で引かれてしまう。
  const seating: Seating = { participant, deck: opening.deck, seat: '人' }
  const cpuSeating: Seating = { participant: opened.cpu, deck: cpuDeck, seat: 'CPU', shelf: participant }
  return after(closed, start(left, opened, seating, cpuSeating, setup, decks, names))
}

/**
 * いる部屋を出てロビーに戻る（#175）。
 *
 * 出られる部屋は `canLeave` が決める。何も送らない。 部屋から出たことは、ロビーが届くこと
 * そのもので分かる（`serve.ts`）。
 */
function leave(rooms: Rooms, participant: ParticipantId, connected: ReadonlySet<ParticipantId>): RoomOutcome {
  const room = roomOf(rooms, participant)
  if (room === undefined) return { rooms, deliveries: [], records: [] }
  if (!canLeave(room, participant, connected)) return refuse(rooms, participant, '打っている途中の部屋')

  const left = withoutParticipant(rooms, room, participant)
  return { rooms: left.rooms, deliveries: [], records: left.records }
}

/**
 * 部屋に入る。
 *
 * 空いていれば作って待ち、1 人いれば 2 人目として入ってデュエルが始まる。定員は 2 人で、
 * 観戦は扱わない。相手の非公開情報を見てよい人がいない（ADR-0004）ためである。
 *
 * すでにその部屋にいる参加者が入り直した場合は、再入場として扱う（ADR-0009）。接続が
 * 切れて繋ぎ直した場合がこれにあたる。
 *
 * 違う合言葉が来た場合は、抜けてよい部屋にいるなら移る（#92）。入れなかった場合は元の部屋に
 * いるままにする。移れないことが分かった時点で抜けたことにすると、どこにもいない参加者が
 * できてしまう。
 */
function enter(
  rooms: Rooms,
  participant: ParticipantId,
  code: RoomCode,
  chosen: DeckId | undefined,
  setup: RoomSetup,
  decks: DeckSource,
  connected: ReadonlySet<ParticipantId>,
  names: Names,
): RoomOutcome {
  const current = roomOf(rooms, participant)
  if (current !== undefined) {
    if (current.code === code) return rejoin(rooms, current, participant, chosen, decks, names)
    if (!canLeave(current, participant, connected)) return refuse(rooms, participant, 'ほかの部屋にいる')
  }
  const leaving = current === undefined ? undefined : withoutParticipant(rooms, current, participant)
  const left = leaving?.rooms ?? rooms
  const closed = leaving?.records ?? []

  const room = left.get(code)
  if (room === undefined) {
    // 合言葉を直に指して入った部屋。ロビーで見分けるものが無いので、合言葉を名前にする。
    // ルールを選ぶ場所が無い（ロビーを通っていない）ので、何も選ばなかったものとして決める。
    const rules = defaultRules(decks.restrictions)
    const refusal = refusalOfDeck(rules, participant, chosen, decks)
    if (refusal !== undefined) return refuse(rooms, participant, refusal)

    const opened: Room = {
      code,
      name: code,
      participants: [participant],
      duel: undefined,
      deck: chosen,
      rules,
      cpu: undefined,
    }
    return {
      rooms: withRoom(left, opened),
      deliveries: [{ to: participant, message: { kind: '相手を待っている', room: code } }],
      records: closed,
    }
  }
  const [waiting] = room.participants
  if (waiting === undefined || room.participants.length >= 2) {
    return refuse(rooms, participant, '部屋がいっぱい')
  }
  // 決着した部屋から片方だけが抜けると、デュエルを持ったまま 1 人になった部屋が残る。そこへ
  // 席に着いていない人を入れると、始まっているデュエルを上書きしてしまう。
  if (room.duel !== undefined) {
    return refuse(rooms, participant, '対戦が終わっている部屋')
  }
  // 入る人のデッキを、その部屋のルールで確かめる（ADR-0021）。通らなければ入れず、待っている
  // 人には何も送らない——デッキを選び直せば入れるかもしれず、相手が知る筋合いのことではない。
  const refusal = refusalOfDeck(room.rules, participant, chosen, decks)
  if (refusal !== undefined) return refuse(rooms, participant, refusal)

  return after(
    closed,
    start(
      left,
      room,
      { participant: waiting, deck: room.deck, seat: '人' },
      { participant, deck: chosen, seat: '人' },
      setup,
      decks,
      names,
    ),
  )
}

/**
 * 入り直した人に、いまの様子を送り直す（ADR-0009）。部屋は、送った盤面の追跡の識別子（ADR-0079）の
 * ほかは変更しない。
 *
 * 盤面は差分ではなく毎回まるごと送っている（`wire.ts`）ので、追いつかせる仕組みは要らない。
 * いまの盤面をもう一度送れば足りる。
 *
 * 選択の途中で切れていた場合は、貯めた答えの並びで適用をやり直せば同じ「選んでほしい」が
 * 返る（ADR-0008）。送ったメッセージを覚えておく必要は無い。
 *
 * 相手を待っている間なら、持ち込むデッキは選び直せる（ADR-0021）。選ばずに入り直した人の
 * ものは変えない——繋ぎ直した時に飛ぶのも同じメッセージで、そこには選んだものが入っていない
 * （`FromClient` の `部屋に入る`）。選び直したデッキがその部屋のルールで通らなければ断り、前に
 * 選んでいたものを残す。
 */
function rejoin(
  rooms: Rooms,
  room: Room,
  participant: ParticipantId,
  chosen: DeckId | undefined,
  decks: DeckSource,
  names: Names,
): RoomOutcome {
  const duel = room.duel
  if (duel === undefined) {
    const refusal = chosen === undefined ? undefined : refusalOfDeck(room.rules, participant, chosen, decks)
    if (refusal !== undefined) return refuse(rooms, participant, refusal)

    return {
      rooms: chosen === undefined ? rooms : withRoom(rooms, { ...room, deck: chosen }),
      deliveries: [{ to: participant, message: { kind: '相手を待っている', room: room.code } }],
      records: [],
    }
  }

  const seat = seatOf(duel, participant)
  if (seat === undefined) return refuse(rooms, participant, '席に着いていない')

  const facing = duel.seats[seat === '先攻' ? '後攻' : '先攻']
  // 選ぶのを待っているなら、選ぶ人にはその選択が起きている盤面（#142）を、選ばないほうには
  // 戻れる最も前の盤面（ADR-0081）を送り直す。入り直す前に届いたものと同じになる。
  const progress = pendingProgress(duel)
  const sent =
    progress === undefined
      ? boards(duel, undefined, [seat], { rejoining: true })
      : boardsWhileChoosing(duel, progress, [seat], true)

  return {
    rooms: withRoom(rooms, { ...room, duel: sent.duel }),
    deliveries: [
      {
        to: participant,
        message: {
          kind: '席についた',
          seat,
          room: room.code,
          opponent: opponentOf(room, facing, names),
          own: names(participant),
        },
      },
      ...sent.deliveries,
      ...pendingChoice(duel, seat),
    ],
    // 入り直しは、その人に送り直しているだけである。新しく起きたことは何も無い。
    records: [],
  }
}

/**
 * `player` の行動の途中で、相手が選んでいるか（#134、ADR-0080）。行動するのは優先権を持つ人なので、選ぶ人ではないほうが
 * 優先権を持っている時である。
 */
function choosingForOpponentOf(duel: DuelInRoom, player: Player): boolean {
  return duel.pending !== undefined && duel.pending.player !== player && duel.state.turn.priority === player
}

/**
 * 選ぶのを待っているなら、いまその選択がどうなっているか。待っていなければ `undefined`。
 *
 * 覚えておく必要が無い。 貯めた答えの並びで適用をやり直せば同じところへ進む（ADR-0008）
 * ので、送った候補も、見せた盤面も、尋ねるたびにここで作り直せる。
 */
function pendingProgress(duel: DuelInRoom): Extract<ActionProgress, { kind: '選んでほしい' }> | undefined {
  const pending = duel.pending
  if (pending === undefined) return undefined

  const progress = applyWithAnswers(duel.state, pending.action, pending.answers)
  return progress.kind === '選んでほしい' ? progress : undefined
}

/** その席のプレイヤーが答えを待たれているなら、その「選んでほしい」を作り直す。 */
function pendingChoice(duel: DuelInRoom, seat: Player): readonly Delivery[] {
  const progress = duel.pending?.player === seat ? pendingProgress(duel) : undefined
  if (progress === undefined) return []

  return [{ to: duel.seats[seat], message: { kind: '選んでほしい', choice: progress.choice } }]
}


/**
 * 2 人が揃ったのでデュエルを始める（総合ルール 第3部 第1章）。
 *
 * 先攻・後攻を決めるのは `prepareDuel` である（同 4）。席の並びは入ってきた順で、どちらが先攻に
 * なるかはそこで決まる。
 */
function start(
  rooms: Rooms,
  room: Room,
  first: Seating,
  second: Seating,
  setup: RoomSetup,
  decks: DeckSource,
  names: Names,
): RoomOutcome {
  const waiting = first.participant
  const joining = second.participant
  const refusal = (reason: string): RoomOutcome => ({
    rooms,
    deliveries: [waiting, joining].map((to) => ({ to, message: { kind: '行えなかった', reason } as const })),
    records: [],
  })

  // 席に着く時にも確かめる（ADR-0021）。渡された時に確かめただけでは、その後にプールが
  // 変わったデッキがそのまま席に着ける。
  //
  // 引き直すのは、部屋を作った時や入った時と同じものとは限らないからである。 選ばずに座った
  // 人のデッキはその人の既定から決まり（`fallbackFor`）、既定は待っている間に変わりうる。
  // だから部屋のルールもここで当て直す——確かめた時のデッキのまま座るとは限らない。
  const brought = [first, second].map((seating) => {
    const id = seating.deck ?? decks.fallbackFor(seating.participant)
    return id === undefined ? ({ kind: '無い' } as const) : decks.of(seating.shelf ?? seating.participant, id)
  })
  const [firstReading, secondReading] = brought
  if (firstReading === undefined || secondReading === undefined) throw new Error('席が 2 つ揃っていません')
  if (firstReading.kind !== '引けた') return refusal(refusalOfReading(firstReading, first.seat))
  if (secondReading.kind !== '引けた') return refusal(refusalOfReading(secondReading, second.seat))

  const firstDeck = firstReading.deck
  const secondDeck = secondReading.deck

  const unfit = [
    refusalOfViolations(violationsUnder(firstDeck.cards, room.rules), first.seat),
    refusalOfViolations(violationsUnder(secondDeck.cards, room.rules), second.seat),
  ].find((reason) => reason !== undefined)
  if (unfit !== undefined) return refusal(unfit)

  const prepared = prepareDuel({ decks: [firstDeck.cards, secondDeck.cards], seed: setup.seed })
  if (prepared.kind !== '準備完了') {
    return refusal(`デッキ不備: ${JSON.stringify(prepared.violations)}`)
  }

  const duel: DuelInRoom = {
    presentationOf: decks.presentationOf,
    state: prepared.state,
    seats: prepared.first === 0 ? { 先攻: waiting, 後攻: joining } : { 先攻: joining, 後攻: waiting },
    pending: undefined,
    random: prepared.random,
    tracking: {},
  }
  // 最初の盤面には、初手を配る前の盤面を途中の盤面として付ける（ADR-0081）。
  const opening = boards(duel, undefined, PLAYERS, { starting: true, beforeDealing: prepared.beforeDealing })
  // 席に着いたので、選びかけの預かりものは要らない。デッキはもう盤面の中にある。
  const seated: Room = { ...room, participants: [waiting, joining], duel: opening.duel, deck: undefined }

  return {
    rooms: withRoom(rooms, seated),
    deliveries: [
      ...seats(duel).map(([player, to]) => ({
        to,
        message: {
          kind: '席についた',
          seat: player,
          room: room.code,
          // 相手は、もう一方の席にいる人である。2 人ぶんで別のものになる。
          opponent: opponentOf(seated, duel.seats[player === '先攻' ? '後攻' : '先攻'], names),
          own: names(to),
        } as const,
      })),
      ...opening.deliveries,
    ],
    // ここから先の手を書き足していく先ができる（ADR-0018）。デッキは識別子の並びだけ残す
    // ——カードそのものは非公開で（ADR-0002）、置き場に持ち込めない。席の順で並べる
    // （先攻・後攻の順ではない、`prepareDuel`）。
    records: [
      {
        kind: '始まった',
        code: room.code,
        name: seated.name,
        seats: duel.seats,
        cpu: seated.cpu,
        seed: setup.seed,
        decks: [firstDeck.keys, secondDeck.keys],
        rules: recordedRulesOf(seated.rules),
      },
    ],
  }
}

/** 席に着こうとしている 1 人と、その人が選んだデッキ（ADR-0021）。選んでいなければ `undefined`。 */
interface Seating {
  readonly participant: ParticipantId
  readonly deck: DeckId | undefined
  /** 席に座るのが人か CPU か。断る理由に誰のデッキかを添えるのに使う（`whoseOf`）。 */
  readonly seat: SeatKind
  /**
   * デッキを引く棚の持ち主（#195）。CPU の席は、部屋を作った人の棚から引く——CPU は自分の
   * デッキを持たない。省くと、座る人自身の棚である。誰のデッキと書くかは決めない（`seat`）。
   */
  readonly shelf?: ParticipantId
}

/** 断る理由に添える、誰のデッキか。人の席には何も付けない（既存の言い回しのまま）。 */
function whoseOf(seat: SeatKind): '' | 'CPU の' {
  return seat === 'CPU' ? 'CPU の' : ''
}

/** 席に座るのが人か CPU か。 */
type SeatKind = '人' | 'CPU'

/** 席と、そこにいる参加者の組。 */
function seats(duel: DuelInRoom): readonly (readonly [Player, ParticipantId])[] {
  return [
    ['先攻', duel.seats.先攻],
    ['後攻', duel.seats.後攻],
  ]
}

/**
 * いまの盤面を、それぞれの視点で射影して両方に送る（ADR-0004）。
 *
 * 行える手も一緒に送る（ADR-0010）。数え上げるのは優先権を持っているプレイヤーのぶんだけで、
 * もう 1 人には空で届く。優先権を持たないプレイヤーは何も行えない（総合ルール 第3部 第3章 1）
 * ので、送るものが無い。
 *
 * 選ぶのを待っている間も空で届く。行動の途中であり、次に受け取るのは答えだけだからである
 * （`act` が `選ぶのを待っている` として断る）。打てない手を並べさせないために、断る側と
 * 送る側で同じ判断をしている。
 *
 * `showing` は、送る盤面をプレイヤーごとに差し替えるためにある。選ぶのを待っている間の指定は
 * `boardsWhileChoosing` が持つ。差し替えるのは送るものだけで、`duel.state` は動かさない。
 * やり直しの起点がそこにある。
 *
 * カードには、席ごとの追跡の識別子を付ける（ADR-0079）。比べる先はその席に最後に送った盤面なので、
 * 返す `duel` は送った分を書き換えたものになる。呼ぶ側はそれを部屋に残す。`recipients` に無い席には
 * 送らず、識別子も進めない。
 */
function boards(
  duel: DuelInRoom,
  showing: (player: Player) => DuelState = () => duel.state,
  recipients: readonly Player[] = PLAYERS,
  delivering: Delivering = {},
): Sending {
  const actions = duel.pending === undefined ? legalActions(duel.state) : []

  const sent = seats(duel)
    .filter(([player]) => recipients.includes(player))
    .map(([player, to]) => {
      const board = showing(player)
      const previous = duel.tracking[player]
      const rejoining = delivering.rejoining === true
      const phases = breaksToSend(delivering.phaseBreaks ?? [], board, previous, rejoining)
      const events = eventBreaksToSend(delivering.eventBreaks ?? [], board, previous, rejoining)
      // 初手を配る前の盤面、途中の盤面（2 つの並びを合わせてログの件数の順）、最後の盤面の順に通す。同じ盤面を 2 度通すと、古い盤面が
      // 巻き戻りとして扱われ、追跡の識別子が振り直される（ADR-0079）。途中の盤面には、最後の盤面（`board`）も渡す。
      // この後のシャッフルを知らないと、抜き出したカードの番号が続くためである。
      let tracking = previous
      const beforeDealing =
        delivering.starting === true && delivering.beforeDealing !== undefined
          ? delivering.beforeDealing
          : undefined
      const beforeDealingWire =
        beforeDealing === undefined
          ? undefined
          : toWire(
              perspectiveOf(beforeDealing, player, trackingIdOf((tracking = trackCards(tracking, beforeDealing, player)))),
              duel.presentationOf,
            )
      // 2 つの並びは、ログの件数が重複しない（`DuelState.eventBreaks`）。並びごとに通すと、古い盤面が後から
      // 通って、追跡の識別子が振り直される。
      const wires = new Map(
        [...phases, ...events]
          .sort((a, b) => a.log.length - b.log.length)
          .map((each) => {
            tracking = trackCards(tracking, each, player, board)
            return [each, toWire(perspectiveOf(each, player, trackingIdOf(tracking)), duel.presentationOf)] as const
          }),
      )
      const phaseBreaks = phases.map((each) => wires.get(each)!)
      const eventBreaks = events.map((each) => eventBreakOf(wires.get(each)!))
      tracking = trackCards(tracking, board, player)
      const message: SentBoard = {
        kind: '盤面',
        perspective: toWire(perspectiveOf(board, player, trackingIdOf(tracking)), duel.presentationOf),
        actions: player === duel.state.turn.priority ? actions : [],
        // 放棄したら何が起きるかは、進行中の盤面ではなく確定した盤面から決まる。押すのは
        // これから（`duel.state` に対して）だからである（#130）。
        passOutcome: passOutcome(duel.state),
        phaseBreaks,
        eventBreaks,
        animateFrom: animateFromOf(board, previous, delivering),
        ...(beforeDealingWire === undefined ? {} : { beforeDealing: beforeDealingWire }),
        // 自分の行動の途中で相手が選んでいる間だけ、相手が選んでいることを知らせる。中身は含めない（#95）。相手が自分の
        // 行動の途中で選んでいる時は、優先権から待っていると分かるので知らせない。知らせると、相手が選び始めたことと、
        // 選びかけて取り消したことが分かってしまう。
        ...(choosingForOpponentOf(duel, player) ? { opponentChoosing: true as const } : {}),
      }
      return { player, tracking, delivery: { to, message } satisfies Delivery }
    })

  return {
    duel: {
      ...duel,
      tracking: { ...duel.tracking, ...Object.fromEntries(sent.map(({ player, tracking }) => [player, tracking])) },
    },
    deliveries: sent.map(({ delivery }) => delivery),
  }
}

/**
 * サーバが作成する盤面のメッセージ。画面が受け取る型と違って、途中の盤面と演出の起点を省略できない。
 * 初手を配る前の盤面（`beforeDealing`）は、デュエルを始めた時のメッセージにだけ含まれる。
 */
type SentBoard = Extract<ToClient, { readonly kind: '盤面' }> &
  Required<Pick<Extract<ToClient, { readonly kind: '盤面' }>, 'phaseBreaks' | 'eventBreaks' | 'animateFrom'>>

/**
 * 盤面を送る時の、途中の盤面と演出の起点の扱い（ADR-0080・ADR-0081）。
 *
 * - `starting`: デュエルを始めた時。演出の起点は 0 にし、初手を配る前の盤面（`beforeDealing`）を含める。
 *   配る前の盤面は途中の盤面の並びに入れない。並びに入るのは、見出しの出来事が済んだ直後の盤面だけで、
 *   配る前の盤面は出来事の前の盤面（初手を配る演出の出発点）だからである。
 * - `rejoining`: 入り直した時（サーバの立て直しの後の最初の盤面も同じ）。過去の途中の盤面は送らず、
 *   演出の起点はその時点のログの件数にする。
 *
 * どれでもなければ、その席に最後に送った盤面（`CardTracking.board`）のログの件数より後に書き留めた
 * 途中の盤面だけを送る（`breaksToSend`）。送った数などの新しい状態は、部屋に持たない。
 */
interface Delivering {
  readonly starting?: boolean
  readonly rejoining?: boolean
  /** デュエルを始めた時の、初手を配る前の盤面。 */
  readonly beforeDealing?: DuelState
  /** 送ってよい途中の盤面の候補（エンジンが、その手の間に書き留めたもの）。送った分は、さらに落とす。 */
  readonly phaseBreaks?: readonly DuelState[]
  /** 送ってよい、フェイズの中の途中の盤面の候補（`DuelState.eventBreaks`）。扱いは `phaseBreaks` と同じ。 */
  readonly eventBreaks?: readonly DuelState[]
}

/**
 * `board` と一緒に送る途中の盤面。`candidates` は、エンジンがその手の間に書き留めた盤面（古いものから）。
 *
 * - 送る盤面（`board`）より後の時点（ログが長い）の分は、まだ送らない。選択の盤面は手の途中なので、戻せる間に
 *   選ばないほうへ送る盤面（`earliestReturnableBoard`）は、それより後の区切りを含まない。それより前の区切りは、
 *   選ぶ人がどう戻しても取り消されないので送る。
 * - その席に最後に送った盤面のログの件数以下の分は、もう送った（または、その盤面より前に済んだ）ので送らない。
 *   この判定は、区切りごとにログが少なくとも 1 件増えること（フェイズの区切りは `進行が変わった` を積んだ後に
 *   書き留める。フェイズの中の盤面は `DuelState.eventBreaks` の決まり）に頼っている。ログを積まない区切りを
 *   追加すると、直前の盤面と同じ件数になって、送り損ねる。
 * - 入り直した時と、最後に送った盤面が無い席（サーバの立て直しの後）には、送らない。
 */
export function breaksToSend(
  candidates: readonly DuelState[],
  board: DuelState,
  previous: CardTracking | undefined,
  rejoining: boolean,
): readonly DuelState[] {
  if (rejoining || previous === undefined) return []
  const sentLogLength = previous.board.log.length
  return candidates.filter((each) => each.log.length <= board.log.length && each.log.length > sentLogLength)
}

/**
 * `board` と一緒に送る、フェイズの中の途中の盤面（`DuelState.eventBreaks`）。`breaksToSend` の分から、ログの件数が
 * `board` と同じものも除く。同じ時点のことは `board` で足りるためである。
 */
function eventBreaksToSend(
  candidates: readonly DuelState[],
  board: DuelState,
  previous: CardTracking | undefined,
  rejoining: boolean,
): readonly DuelState[] {
  return breaksToSend(candidates, board, previous, rejoining).filter((each) => each.log.length < board.log.length)
}

/** 見る人ごとに落とした途中の盤面を、通信の形式（`WireEventBreak`）にする。 */
function eventBreakOf(wire: WirePerspective): WireEventBreak {
  const { log, namedInLog: _namedInLog, ...shown } = wire
  return { ...shown, logLength: log.length }
}

/** 盤面のメッセージの `animateFrom`。 */
function animateFromOf(board: DuelState, previous: CardTracking | undefined, delivering: Delivering): number {
  if (delivering.starting === true) return 0
  if (delivering.rejoining === true || previous === undefined) return board.log.length
  return Math.min(previous.board.log.length, board.log.length)
}

/** 盤面を送るもの（`boards`）と、送った後の部屋のデュエル。 */
interface Sending {
  readonly duel: DuelInRoom
  readonly deliveries: readonly Delivery[]
}

/** 行動の途中で、選んでほしいと言っているところ（`applyWithAnswers`）。 */
type Choosing = Extract<ActionProgress, { kind: '選んでほしい' }>

/**
 * 選ぶのを待っている間の盤面を、それぞれに送る。
 *
 * 選ぶ人には、その選択が起きている盤面を送る（#142）。行動が終わるまで `duel.state` は動かない
 * （ADR-0008）ので、そのまま送ると、選ぶ人が見るのは行動を始める前の盤面になる。
 *
 * 選ばないほうには、選ぶ人が戻れる最も前の盤面を送る（ADR-0081）。途中の盤面を送ると、選ぶ人が
 * 戻した時に、進んで見えた盤面が前へ戻る。
 *
 * 誰が選んでいるかは参照しない。CPU が選ぶ時も同じに止める。CPU が答えを戻さないのは今の CPU の
 * 実装によるもので、仕組みとして決定してはいないためである（ADR-0081）。
 */
function boardsWhileChoosing(
  duel: DuelInRoom,
  progress: Choosing,
  recipients?: readonly Player[],
  rejoining = false,
): Sending {
  const held = earliestReturnableBoard(duel, progress)
  // 選ばないほうの途中の盤面は、送る盤面（held）より前の分だけが送られる（`breaksToSend`）。戻せる間は、
  // held が行動を始める前か選ぶ人が答え始めた時点なので、戻すと取り消される盤面は、それより後になり、
  // 送られない。
  const chooser = progress.choice.player
  return boards(duel, (player) => (player === chooser ? progress.board : held), recipients, {
    rejoining,
    phaseBreaks: progress.phaseBreaks,
    eventBreaks: progress.eventBreaks,
  })
}

/**
 * 選ぶ人が戻れる、最も前の盤面（ADR-0081）。
 *
 * いまの選択から、戻れる（`mayGoBack`）間は、直前の答えを 1 つずつ外してさかのぼる。戻れない
 * 選択に着いたら、その盤面である。続けて答え始めた選択（`answered` が 0）まで着いたら、取り消せる
 * 人（`mayCancel`）は行動を始める前の盤面、取り消せない人は、その選択の盤面である（ADR-0052）。
 *
 * エンジンは、見えたカードが山札へ戻った後も戻れないと判定するので、通常は、戻れない選択の後に
 * 戻れる選択は来ない。それでも念のため、戻れない選択に着いたら、そこでさかのぼるのをやめる。
 *
 * 選択の盤面は、答えの並びを前から当て直せば再現できる（ADR-0008）ので、送った盤面は覚えて
 * おかない。入り直しにも同じものを送れる。
 */
function earliestReturnableBoard(duel: DuelInRoom, current: Choosing): DuelState {
  const pending = duel.pending
  if (pending === undefined) throw new Error('選ぶのを待っていない')

  let reached = current
  let answers = pending.answers
  while (reached.choice.mayGoBack && reached.choice.answered > 0) {
    answers = answers.slice(0, -1)
    const earlier = applyWithAnswers(duel.state, pending.action, answers)
    if (earlier.kind !== '選んでほしい') throw new Error('答えを外したのに、選択が無い')
    reached = earlier
  }

  return reached.choice.mayGoBack && reached.choice.mayCancel ? duel.state : reached.board
}

/** その参加者が着いている席。着いていなければ `undefined`。 */
function seatOf(duel: DuelInRoom, participant: ParticipantId): Player | undefined {
  return seats(duel).find(([, who]) => who === participant)?.[0]
}

/**
 * 行動する。
 *
 * 行えるのは優先権を持っているプレイヤーだけで、行えるのは合法手だけである。どちらも
 * 確かめるのはサーバの側である。クライアントはルールの判断を持たない（ADR-0010）ので、
 * ここが唯一の関門になる。
 */
function act(rooms: Rooms, participant: ParticipantId, action: LegalAction): RoomOutcome {
  const room = roomOf(rooms, participant)
  if (room?.duel === undefined) return refuse(rooms, participant, 'デュエルが始まっていない')

  const duel = room.duel
  if (duel.pending !== undefined) return refuse(rooms, participant, '選ぶのを待っている')

  const seat = seatOf(duel, participant)
  if (seat === undefined) return refuse(rooms, participant, '席に着いていない')
  if (seat !== duel.state.turn.priority) return refuse(rooms, participant, '優先権が無い')
  if (!legalActions(duel.state).some((each) => sameAction(each, action))) {
    return refuse(rooms, participant, '行えない行動')
  }

  return advance(rooms, room, duel, { action, answers: [], player: seat })
}

/** 選んだ答えを受け取る。答えるのは、選んでほしいと言われたプレイヤーだけである。 */
function answer(rooms: Rooms, participant: ParticipantId, chosen: ChoiceAnswer): RoomOutcome {
  const room = roomOf(rooms, participant)
  if (room?.duel === undefined) return refuse(rooms, participant, 'デュエルが始まっていない')

  const duel = room.duel
  const pending = duel.pending
  if (pending === undefined) return refuse(rooms, participant, '選ぶところではない')
  if (seatOf(duel, participant) !== pending.player) return refuse(rooms, participant, '選ぶ人ではない')

  return advance(rooms, room, duel, { ...pending, answers: [...pending.answers, chosen] })
}

/** 戻れない理由ごとの、戻ろうとした人に伝える文言。 */
const NO_GO_BACK_REASONS: Readonly<Record<GoBackBlocker, string>> = {
  見た: 'この行動で、非公開情報のカードを見たため、戻れません。',
  相手の手札に入った: 'この行動で、カードが相手の手札に入ったため、戻れません。',
  シャッフルした: 'この行動で、山札をシャッフルしたため、戻れません。',
}

/** 戻れない選択で戻ろうとした人に伝える理由。どれに当たるかはエンジンに聞く。 */
function noGoBackReason(duel: DuelInRoom, pending: NonNullable<DuelInRoom['pending']>): string {
  const blocker = goBackBlocker(duel.state, pending.action, pending.answers)
  if (blocker === undefined) throw new Error('戻れる選択に、戻れない理由を尋ねた')
  return NO_GO_BACK_REASONS[blocker]
}

/** どこまで戻すか。 */
type Rewind = 'ひとつ' | 'すべて'

/**
 * 選びかけているものを戻す（ADR-0008）。
 *
 * 戻れるのは、盤面をまだ進めていないからである。 答えが足りているところまで進めては
 * やり直す形なので、行動が終わるまで `duel.state` は動かない。貯めた答えを捨てれば、行動を
 * 始める前と同じ盤面がそこにある。取り消すために巻き戻す仕組みは要らない。
 *
 * 見たものを見なかったことにはできないので、戻せるかどうかは `protocol.ts` の `blockerSince`
 * （`mayGoBack`）が決める。比べる先は、取り消せる人なら行動を始める前の盤面、取り消せない人なら続けて
 * 答え始めた時の盤面である。そこから新しく見えたもの（その後に見えなくなったものも含む）があるか、
 * 相手の手札を見たこと・見せたことと山札を読んだこと（ADR-0041・ADR-0042・ADR-0052）か、
 * 相手の手札にカードが入ったこと（#433）か、山札のシャッフルがログにあれば、戻せない。どの理由で
 * 戻れないかもエンジンが決定する（`protocol.ts` の `goBackBlocker`）。ここは、それをそのまま尋ねて
 * 従うだけで、理由を文言にするだけである。
 *
 * 続けて答えた数が 0 なら、`ひとつ` でも行動そのものを取り消す。戻る先が無いためである。ただし取り消せる
 * のは、行動した側が、行動していない側の答えを受け取る前だけである（`mayCancel`、ADR-0052）。
 */
function rewind(rooms: Rooms, participant: ParticipantId, how: Rewind): RoomOutcome {
  const room = roomOf(rooms, participant)
  if (room?.duel === undefined) return refuse(rooms, participant, 'デュエルが始まっていない')

  const duel = room.duel
  const pending = duel.pending
  if (pending === undefined) return refuse(rooms, participant, '選ぶところではない')
  if (seatOf(duel, participant) !== pending.player) return refuse(rooms, participant, '選ぶ人ではない')

  // 戻れるか・取り消せるかを決めるのはエンジンである（`protocol.ts` の `applyWithAnswers`。戻れるかの
  // 中身は `blockerSince`）。ここはそれを尋ねて従うだけで、自分では数えない。画面に載せる値
  // （`WireChoice`）と、ここで断るかどうかが食い違わないための形である（#142、ADR-0052）。選択が
  // もう要らないところまで進んでいれば、戻る話にならない。
  const choice = pendingProgress(duel)?.choice
  if (choice === undefined) return refuse(rooms, participant, '選ぶところではない')

  const actor = duel.state.turn.priority
  // 続けて答えた分があれば、`ひとつ` はその直前の答えを戻す。
  if (how === 'ひとつ' && choice.answered > 0) {
    // 戻せないとエンジンが判定したら断る。
    if (!choice.mayGoBack) return refuse(rooms, participant, noGoBackReason(duel, pending))

    return advance(rooms, room, duel, { ...pending, answers: pending.answers.slice(0, -1) })
  }

  // 行動ごと取り消す（`ひとつ` で戻る答えが無い時と、`すべて`）。取り消せるのは、行動した側が、行動して
  // いない側の答えを受け取る前だけである。行動していない側には、取り消すものも、戻す自分の答えも無い。
  // 行動した側が取り消せないのは、相手が答えた後だからである。
  if (!choice.mayCancel) {
    return refuse(rooms, participant, pending.player === actor ? '相手が答えたので戻れない' : '戻せる答えが無い')
  }
  if (!choice.mayGoBack) return refuse(rooms, participant, noGoBackReason(duel, pending))

  const cleared = boards({ ...duel, pending: undefined })
  return { rooms: withRoom(rooms, { ...room, duel: cleared.duel }), deliveries: cleared.deliveries, records: [] }
}

/**
 * 答えの並びで行動を適用し、進んだか、まだ選ぶことがあるかで分かれる（ADR-0008）。
 *
 * 進んだなら両方に新しい盤面を送る。まだ選ぶことがあるなら、選ぶプレイヤーにだけ候補を送る。
 * 候補にはそのプレイヤーだけが見てよいものが含まれる（総合ルール 第2部 第23章 3）。
 *
 * 止まった時は、両方に盤面も送り直す（#141）。選んでいる間は誰も何も行えない（`act` が
 * 断り、`boards` が `actions` を空にする）ので、選ばないほうのプレイヤーに 1 つ前の盤面と
 * 一緒に届いた手が並んだままになってはならない。どの盤面を送るかは、選ぶ人かどうかで違う
 * （`boardsWhileChoosing`）。
 */
function advance(rooms: Rooms, room: Room, duel: DuelInRoom, pending: PendingAction): RoomOutcome {
  const progress = applyWithAnswers(duel.state, pending.action, pending.answers)
  if (progress.kind === '選んでほしい') {
    const choice = progress.choice
    const waiting: DuelInRoom = { ...duel, pending: { ...pending, player: choice.player } }
    // 答えが増えれば進む先も戻れる盤面も変化するので、毎回送り直す。
    const sent = boardsWhileChoosing(waiting, progress)
    return {
      rooms: withRoom(rooms, { ...room, duel: sent.duel }),
      deliveries: [
        ...sent.deliveries,
        // 盤面より後に送る。 受け取った側は盤面が届くと選択を畳む（`session.ts`）ので、
        // 先に送ると選んでほしいことが消える。`rejoin` も同じ順で送っている。
        { to: waiting.seats[choice.player], message: { kind: '選んでほしい', choice } },
      ],
      // まだ書かない。 答えは戻せる（`rewind`）ので、行動が終わるまでは決まっていない。
      // 途中の答えを書くと、戻された答えまで記録に残る。
      records: [],
    }
  }

  const advanced = boards({ ...duel, state: progress.state, pending: undefined }, undefined, PLAYERS, {
    phaseBreaks: progress.phaseBreaks,
    eventBreaks: progress.eventBreaks,
  })
  return {
    rooms: withRoom(rooms, { ...room, duel: advanced.duel }),
    deliveries: advanced.deliveries,
    // 行動が終わったところで、1 手として書く（ADR-0008、ADR-0018）。ここまでの答えは
    // もう戻せないので、これが確定した 1 手である。
    records: [{ kind: '打たれた', code: room.code, action: pending.action, answers: pending.answers }],
  }
}

/**
 * CPU が 1 度に打つ手数の上限（#175）。
 *
 * 終わらない手順に落ちてもサーバが止まらないようにするためだけにある。 打つのは自分の
 * 優先権がある間だけで、1 手ごとに相手へ優先権が渡る（`play.ts` の `grantPriorityToInactive`）
 * ため、実際に続けて打つのは数手である。ここに届くのはエンジンの穴であり、その時は打ち切って
 * 盤面を止める——回り続けて応答を返さないよりは、止まって見えるほうがましである。
 */
const CPU_STEP_LIMIT = 200

/**
 * CPU の番である限り、CPU に打たせる（#175）。
 *
 * 人が打った後に呼ぶ。 1 手ごとに盤面が両方に送られる（`advance`）ので、人の画面には
 * CPU が何をしたかが順に届く。CPU 宛てのものを落とすのは呼ぶ側（`receive`）である。
 */
function withCpu(outcome: RoomOutcome, code: RoomCode): RoomOutcome {
  let rooms = outcome.rooms
  let deliveries = outcome.deliveries
  let records = outcome.records

  for (let step = 0; step < CPU_STEP_LIMIT; step += 1) {
    const room = rooms.get(code)
    const played = room === undefined ? undefined : cpuStep(rooms, room)
    if (played === undefined) break

    rooms = played.rooms
    deliveries = [...deliveries, ...played.deliveries]
    records = [...records, ...played.records]
  }

  return { rooms, deliveries, records }
}

/**
 * CPU の番なら 1 手だけ進める。CPU の番でなければ `undefined`。
 *
 * 打つのも答えるのも、人が送ってきた時と同じ道筋（`advance`）を通す。CPU のために別の
 * 進め方を作らない。 通り道が分かれると、片方だけで起きる違いが生まれる。
 */
function cpuStep(rooms: Rooms, room: Room): RoomOutcome | undefined {
  const duel = room.duel
  if (duel === undefined || room.cpu === undefined || hasEnded(duel.state)) return undefined

  const seat = seatOf(duel, room.cpu)
  if (seat === undefined) return undefined

  const pending = duel.pending
  if (pending !== undefined) {
    if (pending.player !== seat) return undefined

    const progress = pendingProgress(duel)
    if (progress === undefined) return undefined

    // 答える人に見せるのと同じ、その選択が起きている盤面の射影を渡す（#142、ADR-0060）。
    const picked = ROOM_CPU.answer(choiceViewOf(progress.board, progress.choice), duel.random)
    const stepped: DuelInRoom = { ...duel, random: picked.random }
    return advance(rooms, { ...room, duel: stepped }, stepped, {
      ...pending,
      answers: [...pending.answers, picked.answer],
    })
  }

  if (duel.state.turn.priority !== seat) return undefined

  // 人の画面に送る盤面（`boards`）と同じものを渡す。完全な盤面は渡さない（ADR-0060）。
  const picked = ROOM_CPU.pickAction(actionViewOf(duel.state, seat), duel.random)
  if (picked === undefined) return undefined

  const stepped: DuelInRoom = { ...duel, random: picked.random }
  return advance(rooms, { ...room, duel: stepped }, stepped, { action: picked.action, answers: [], player: seat })
}

/**
 * 同じ行動か。
 *
 * 送られてきた値と `legalActions` が返したものを見比べて、合法かどうかを決める。`JSON.stringify`
 * では比べられない。通信を通ると項目の並びは送り主の書いた順のままになるので、同じ行動でも
 * 文字列としては違いうる。種類ごとに、指しているものを並べて比べる。
 */
function sameAction(one: LegalAction, other: LegalAction): boolean {
  if (one.kind !== other.kind) return false

  switch (one.kind) {
    case '優先権を放棄する':
    case 'プランする':
      return true
    case 'エネルギーを置く':
    case 'トラップを廃棄する':
    case 'トラップとしてプレイする':
    case 'トラップを発動する':
    case '「勇気」を起動する':
      return one.card === (other as typeof one).card
    case 'スマッシュする':
      return one.unit === (other as typeof one).unit
    case 'カードをプレイする': {
      const declaration = (other as typeof one).declaration
      return (
        one.declaration.card === declaration.card &&
        sameSquare(one.declaration.square, declaration.square) &&
        one.declaration.determination === declaration.determination
      )
    }
    case 'ユニットを移動する': {
      const moving = other as typeof one
      return one.unit === moving.unit && sameSquare(one.destination, moving.destination)
    }
    case '起動型能力を起動する': {
      const activating = other as typeof one
      return one.unit === activating.unit && one.ability === activating.ability
    }
  }
}

function sameSquare(one: Square | undefined, other: Square | undefined): boolean {
  return one === undefined || other === undefined
    ? one === other
    : one.row === other.row && one.column === other.column
}

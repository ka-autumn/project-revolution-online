import type { MoveDirection, Square } from './board.js'
import type { Attribute, Card, CardType, Color, PlanKeyword, TriggerIcon, UnitCard } from './card.js'
import { planKeywordsOf } from './card.js'
import type { CardId, CardInstance, Defeat, DuelResult } from './duel.js'
import type { TrapOccasion } from './ability.js'
import type { UnitOnSquare } from './effect.js'
import type { DuelEvent, LoggedEvent } from './log.js'
import type { Orientation } from './orientation.js'
import type {
  DuelPerspective,
  EffectiveKeywords,
  EffectiveUnitData,
  MaybeTracked,
  VisibleAbility,
  VisibleBattle,
  VisibleCard,
  VisibleCreatedAbility,
  VisibleSmashJudgment,
} from './perspective.js'
import type { TrackingId } from './tracking.js'
import { PLAYERS } from './player.js'
import type { Player } from './player.js'
import type { Turn } from './turn.js'
import { PLAYER_ZONES } from './zone.js'
import type { PlayerZone } from './zone.js'

/**
 * どの種別のカードにも書かれていることのうち、通信に載せる分（総合ルール 第2部 第2章 1）。
 *
 * 載せるのは、継続効果を適用した後のデータではなく、カードに印刷されている値そのものである。
 * 変更を適用するのは `view.ts` の仕事で、それには完全な盤面が要る。変更を適用した後のＢＰと
 * 属性は、カードの表記とは別の項目として盤面の側に載っている（`WirePerspective.effective`、#91）。
 */
export interface WireCardPresentation {
  readonly key?: string
  readonly artwork?: { readonly url?: string; readonly flavor?: string }
}

export type CardPresentationOf = (card: Card) => WireCardPresentation
const withoutPresentation: CardPresentationOf = () => ({})

interface WireWrittenCard extends WireCardPresentation {
  readonly works?: readonly string[]
  readonly makerSymbols?: readonly string[]
  readonly printedMakerSymbols?: readonly string[]
  readonly name: string
  readonly level: number
  readonly colors: readonly Color[]
  readonly stars: number
  readonly reverseStars: number
  readonly attributes: readonly Attribute[]
  /**
   * プランゾーンにあることが効果に関わるキーワード能力（対戦画面のカードの面のアイコン、
   * ADR-0027）。持たなければ空。
   *
   * 能力そのものは送らない（`WirePerspective` の説明どおり）が、どのキーワードを持つかは
   * カードに書かれている表記であって、能力の効果ではないので、名前だけをここに載せる。
   */
  readonly keywords: readonly PlanKeyword[]
  /**
   * カードに印刷されているテキスト（総合ルール 第2部 第10章）。#93
   *
   * 改行ごとに別の能力になる（同 第4部 第1章 3）ので、行の並びで載せる。engine が読まない
   * 表示のためだけのデータ（`card.ts` の `WrittenCard.text`）だが、印刷されている表記で
   * ある以上、載せるところは他の項目と同じである。
   *
   * 見えていないカードには載らない。 表記が載るのは表側が見えているカードだけで
   * （`perspective.ts` の `VisibleCard`）、テキストもその中の 1 項目だからである。
   */
  readonly text: readonly string[]
  /**
   * 運用の注記（ADR-0043）。カードに印刷されていない、このサービスでの扱いを知らせる行
   * （`card.ts` の `WrittenCard.operationalNote`）。
   *
   * 持たないカードには、項目ごと載らない。空の並びを載せないのは、持たないカードの表記を
   * この項目が増える前と同じ形に保つためである。項目を送らない古いサーバの表記も、同じ
   * 読み方（無ければ注記なし）で読める。
   *
   * `text` と同じく、見えていないカードには載らない。
   */
  readonly operationalNote?: readonly string[]
}

/** 通信に載せる `UnitCard` の表記。 */
export interface WireUnitFace extends WireWrittenCard {
  readonly type: 'ユニット'
  readonly bp: number
  readonly sp: number
  readonly moveIcon: readonly MoveDirection[]
}

/** 通信に載せる `StrategyCard` の表記。 */
export interface WireStrategyFace extends WireWrittenCard {
  readonly type: 'ストラテジー' | '超必殺ストラテジー！'
}

/** 通信に載せる `TrapCard` の表記。 */
export interface WireTrapFace extends WireWrittenCard {
  readonly type: 'トラップ'
  readonly triggerIcon: TriggerIcon
}

/**
 * カードに書かれていることのうち、画面に出すもの（ADR-0010）。
 *
 * カードの同一性を指すものではない。 同じ名前のカードは複数あり（総合ルール 第3部 第1章 3-1
 * の「同名のカードはデッキに 4 枚まで」が成り立つのはそのためである）、表記では 1 枚を指せない。
 * 盤面の 1 枚を指すのは識別子（`CardInstance.id`）であって、こちらは「その 1 枚に何が書かれて
 * いるか」だけを持つ。
 *
 * 能力を持たない。 能力は関数（`Ability` の `Effect`）なので通信に載らない。落としても
 * 困らないのは、クライアントがルールの判断を持たない（ADR-0010）ためである。何が起こるかは、
 * 解決した結果が次の盤面として届く。
 *
 * 種別ごとに書かれていることが違う（ムーブアイコンはユニットだけ、トリガーアイコンはトラップ
 * だけが持つ）ので、`Card` と同じく種別で分けた組にしている。持たない項目を `undefined` に
 * しないのは、JSON にすると値の無い項目が消えてしまうためである。
 */
export type WireCardFace = WireUnitFace | WireStrategyFace | WireTrapFace

/** 通信に載せる形にした `CardInstance`。カードそのものの代わりに表記を持つ。 */
export interface WireCardInstance {
  readonly id: CardId
  readonly card: WireCardFace
  readonly owner: Player
  readonly controller: Player
  readonly orientation: Orientation
  readonly damage: number
  /**
   * 見る人ごとの追跡の識別子（ADR-0079）。スクエアと解決ゾーンのカードに付く。盤面の外のカード
   * （`namedInLog`）は位置を持たないので、付けない。ゾーンのカードの分は `WireVisibleCard` の側にある。
   *
   * 画面とサーバは別々にデプロイされ、古いサーバからは届かない。受ける側は、無ければカードを前の
   * 盤面と結び付けられないものとして扱う。
   */
  readonly trackingId?: TrackingId
}

/**
 * 通信の形式にした `VisibleCard`。見えていない側は元から表記を持たない。
 *
 * `trackingId` は見る人ごとの追跡の識別子（ADR-0079）で、見えていないカードにも付く。古いサーバ
 * からは届かない（`WireCardInstance.trackingId`）。
 */
export type WireVisibleCard = (
  | { readonly kind: '見えている'; readonly instance: WireCardInstance }
  | { readonly kind: '見えていない'; readonly orientation: Orientation }
) &
  MaybeTracked

/** 通信に載せる形にした `UnitOnSquare`。 */
export interface WireUnitOnSquare {
  readonly id: CardId
  readonly square: Square
  readonly card: WireUnitFace
  readonly controller: Player
}

/**
 * 通信用の形式にした `TrapOccasion`。種類は、トリガーアイコンの種類と同じ 5 つである
 * （ADR-0039、ADR-0072）。ユニットは、できごとが起きた時点の、カードに書かれているデータの写しを持つ。
 * 捨札の `discarded` は、置かれる直前の、継続効果を適用した後のデータと、いたスクエアを持つ。
 */
export type WireTrapOccasion =
  | { readonly kind: '侵入'; readonly invader: WireUnitOnSquare }
  | { readonly kind: '攻撃'; readonly attacker: WireUnitOnSquare; readonly attacked: WireUnitOnSquare }
  | { readonly kind: 'スマッシュ'; readonly smasher: WireUnitOnSquare }
  | { readonly kind: 'プラン'; readonly id: CardId; readonly card: WireUnitFace }
  | { readonly kind: '捨札'; readonly discarded: WireUnitOnSquare }

/** 通信に載せる形にした `TrapConditionMet`。 */
export interface WireTrapConditionMet {
  readonly trap: CardId
  readonly occasion: WireTrapOccasion
}

/** 通信に載せる形にした `CourageConditionMet`。 */
export interface WireCourageConditionMet {
  readonly player: Player
  readonly satisfied: readonly CardId[]
  readonly placed: WireUnitOnSquare
}

/**
 * サーバがクライアントへ送る、視点ごとの盤面（ADR-0004 / ADR-0010）。
 *
 * `DuelPerspective` が「誰に何が見えてよいか」を決めた形であるのに対して、これは「それをどう
 * 送るか」を決めた形である。違いはカードの持ち方だけで、それ以外はそのまま写している。
 * 能力の効果はすでに射影の側で落ちている（`perspective.ts` の `VisibleAbility`）。
 *
 * 残っていた `CardInstance.card` は、カードのデータと効果（関数）を持つ `Card` そのものなので
 * 送れない。かわりにカードに書かれていること（`WireCardFace`）を載せる。表記はどれもただの
 * 値なので、engine がカードを知らないまま（ADR-0002）自分で書き出せる。受け取った側にカードの
 * 実装は要らず、クライアントは公開のまま作れる（ADR-0010）。
 *
 * この型は JSON にできるものだけでできている。 関数も `Map` も `Set` も含まない。
 */
export interface WirePerspective {
  readonly viewer: Player
  readonly squares: readonly (readonly WireCardInstance[])[]
  /**
   * 継続効果を適用した後の、スクエアにいるユニットのデータ（#91）。
   *
   * 射影がすでに集めた形（`perspective.ts` の `EffectiveUnitData`）がそのまま載る。数値と
   * 属性の並びだけなので、書き出す必要が無い。
   */
  readonly effective: readonly EffectiveUnitData[]
  /**
   * 継続効果を適用した後の、プランゾーンのカードのキーワード能力（`perspective.ts` の
   * `EffectiveKeywords`）。書かれた能力と違うカードの分だけ。
   *
   * 後から足した項目なので、これを知らないサーバの送ったデータには無い。受ける側は、無ければ
   * 書かれたキーワード能力のままとして扱う。
   */
  readonly effectiveKeywords: readonly EffectiveKeywords[]
  readonly zones: Readonly<Record<Player, Readonly<Record<PlayerZone, readonly WireVisibleCard[]>>>>
  readonly damage: Readonly<Record<Player, number>>
  readonly turn: Turn
  readonly bank: readonly VisibleAbility[]
  readonly resolveZone: readonly WireCardInstance[]
  readonly triggered: readonly VisibleAbility[]
  readonly createdAbilities: readonly VisibleCreatedAbility[]
  readonly playedIntoCenter: readonly CardId[]
  readonly trapConditionsMet: readonly WireTrapConditionMet[]
  readonly courageConditionsMet: readonly WireCourageConditionMet[]
  readonly battles: readonly VisibleBattle[]
  readonly smashJudgments: readonly VisibleSmashJudgment[]
  readonly result: WireDuelResult | undefined
  /**
   * ここまでに起きたできごと（#95）。射影が落とした後のものがそのまま載る。
   *
   * 形を変えずに済むのは、できごとがカードを識別子でしか指していないためである
   * （`log.ts` の `DuelEvent`）。カードそのものを持っていないので、表記に書き出す必要が無い。
   * 名前を出したければ、受け取った側が引き直す。引く先は、盤面に載っているカードと
   * `namedInLog` の 2 つである。
   *
   * どの手順の中で起きたかも組にして載る（`log.ts` の `LoggedEvent`、#133）。字下げに
   * 直すのは受け取った側（`view-model.ts` の `logLines`）である。
   */
  readonly log: readonly WireLoggedEvent[]
  /**
   * `log` が名指ししているカードのうち、盤面に載っていないもの（#139）。
   *
   * 射影がすでに選んだもの（`perspective.ts` の `DuelPerspective.namedInLog`）を、盤面の
   * カードと同じ形に書き出して載せる。ここで新しく見せているものは無い。 載るのは射影を
   * 通ったログに名指しが残っている識別子だけで、その時点で見てよいことは決まっている。
   */
  readonly namedInLog: readonly WireCardInstance[]
}

/**
 * フェイズの中で起きたことの途中の盤面（ADR-0081）。見る人に見えている範囲に落とした盤面から、ログ（`log`）と
 * 名指しされたカード（`namedInLog`）を除き、その時点のログの件数（`logLength`）を追加したものである。
 *
 * ログを除くのは、送る量を抑えるためである。途中の盤面のログは、一緒に届く盤面（`perspective`）のログの先頭
 * `logLength` 件と同じなので、受け取る側はそこから切り出せる。
 */
export type WireEventBreak = Omit<WirePerspective, 'log' | 'namedInLog'> & { readonly logLength: number }

/**
 * 受け取る側から見た決着のデータ（ADR-0082）。エンジンの `DuelResult` との違いは、`defeats` を
 * 省略できることだけである。画面とサーバは別々にデプロイされ、`defeats` は古いサーバからは
 * 届かない。受ける側は、無ければ敗北の理由が分からないものとして扱う。
 */
export type WireDuelResult = WithOptionalDefeats<DuelResult>

/** 勝敗の種類ごとに分けたまま、`defeats` だけを省略できるようにする。 */
type WithOptionalDefeats<R extends DuelResult> = R extends DuelResult
  ? Omit<R, 'defeats'> & { readonly defeats?: readonly Defeat[] }
  : never

/** 受け取る側から見たできごと。`決着した` の決着のデータは、盤面の `result` と同じく `WireDuelResult` である。 */
export type WireDuelEvent =
  | Exclude<DuelEvent, { readonly kind: '決着した' }>
  | { readonly kind: '決着した'; readonly result: WireDuelResult }

/** 受け取る側から見たログの 1 件（`log.ts` の `LoggedEvent`）。 */
export interface WireLoggedEvent extends Omit<LoggedEvent, 'event'> {
  readonly event: WireDuelEvent
}

/**
 * `toWire` が作成する盤面。決着のデータは、受け取る側の型（`WirePerspective`）と違って `defeats` を
 * 省略できない。送る側で `defeats` を落としたら、型の検査で止まる。
 *
 * 追跡の識別子も同じで、渡した盤面のカードに付いていれば（`T` が `Tracked`）、作成する盤面でも
 * 省略できない。
 */
type SentPerspective<T extends MaybeTracked> = Omit<
  WirePerspective,
  'result' | 'log' | 'squares' | 'zones' | 'resolveZone'
> &
  Pick<DuelPerspective, 'result' | 'log'> & {
    readonly squares: readonly (readonly (WireCardInstance & T)[])[]
    readonly zones: Readonly<Record<Player, Readonly<Record<PlayerZone, readonly (WireVisibleCard & T)[]>>>>
    readonly resolveZone: readonly (WireCardInstance & T)[]
  }

/** 種別によらず書かれていることを写す。能力と効果は写さない。 */
function written(card: Card): WireWrittenCard & { readonly type: CardType } {
  return {
    type: card.type,
    name: card.name,
    level: card.level,
    colors: card.colors,
    stars: card.stars,
    reverseStars: card.reverseStars,
    attributes: card.attributes,
    works: card.works,
    makerSymbols: card.makerSymbols,
    ...(card.printedMakerSymbols === undefined ? {} : { printedMakerSymbols: card.printedMakerSymbols }),
    keywords: planKeywordsOf(card),
    text: card.text,
    ...(card.operationalNote === undefined ? {} : { operationalNote: card.operationalNote }),
  }
}

/** ユニットに書かれていることを写す。 */
function unitFaceOf(card: UnitCard): WireUnitFace {
  return { ...written(card), type: 'ユニット', bp: card.bp, sp: card.sp, moveIcon: card.moveIcon }
}

/**
 * カードに書かれていることを写す（ADR-0010）。
 *
 * `{ ...card }` で写していないのは、そうすると能力と効果まで載ってしまうためである。関数は
 * `JSON.stringify` で黙って落ちるので、混ざっていても通信の相手からは見えない。混ぜないこと
 * を型で保てるように、項目を 1 つずつ書き写している。
 *
 * 盤面ができる前にも使う（ADR-0021）。デッキを組む人に配るカードプールも、盤面に載るのと
 * 同じこの形で書き出す（`server` の `deck.ts` の `poolFacesOf`）。別の書き出し方を作らない。
 */
export function faceOf(card: Card): WireCardFace {
  switch (card.type) {
    case 'ユニット':
      return unitFaceOf(card)
    case 'トラップ':
      return { ...written(card), type: 'トラップ', triggerIcon: card.triggerIcon }
    case 'ストラテジー':
    case '超必殺ストラテジー！':
      return { ...written(card), type: card.type }
  }
}

export function instanceToWire<T extends MaybeTracked = MaybeTracked>(
  instance: CardInstance & T,
  presentationOf: CardPresentationOf = withoutPresentation,
): WireCardInstance & T {
  return { ...instance, card: { ...faceOf(instance.card), ...presentationOf(instance.card) } }
}

function unitToWire(unit: UnitOnSquare, presentationOf: CardPresentationOf): WireUnitOnSquare {
  return { ...unit, card: { ...unitFaceOf(unit.card), ...presentationOf(unit.card) } }
}

function occasionToWire(occasion: TrapOccasion, presentationOf: CardPresentationOf): WireTrapOccasion {
  switch (occasion.kind) {
    case '侵入':
      return { kind: '侵入', invader: unitToWire(occasion.invader, presentationOf) }
    case '攻撃':
      return { kind: '攻撃', attacker: unitToWire(occasion.attacker, presentationOf), attacked: unitToWire(occasion.attacked, presentationOf) }
    case 'スマッシュ':
      return { kind: 'スマッシュ', smasher: unitToWire(occasion.smasher, presentationOf) }
    case 'プラン':
      return { kind: 'プラン', id: occasion.id, card: { ...unitFaceOf(occasion.card), ...presentationOf(occasion.card) } }
    case '捨札': {
      // きっかけの種類を表す `kind` は、ユニットの写しに混ぜない。
      const { id, square, card, controller } = occasion
      return { kind: '捨札', discarded: unitToWire({ id, square, card, controller }, presentationOf) }
    }
  }
}

function visibleToWire<T extends MaybeTracked>(
  visible: VisibleCard<T>,
  presentationOf: CardPresentationOf,
): WireVisibleCard & T {
  return visible.kind === '見えている'
    ? { ...visible, instance: instanceToWire(visible.instance, presentationOf) }
    : visible
}

/**
 * 視点ごとの盤面を、通信に載せる形にする（ADR-0004）。
 *
 * 射影（`perspectiveOf`）を通した後のものを渡す。完全な盤面をここに渡してはならない。
 * 落とす仕事はこの関数ではなく射影が持っていて、ここは形を変えるだけである。
 *
 * 逆向きの変換は無い。 表記からカードには戻せず、戻せる必要も無い。受け取ったクライアントは
 * 盤面を描いて選んだものを送るだけで、デュエルを進めるのは完全な盤面を持つサーバだけである
 * （ADR-0010）。
 */
export function toWire<T extends MaybeTracked>(
  perspective: DuelPerspective<T>,
  presentationOf: CardPresentationOf = withoutPresentation,
): SentPerspective<T> {
  const zonesOf = (owner: Player): Readonly<Record<PlayerZone, readonly (WireVisibleCard & T)[]>> =>
    Object.fromEntries(
      PLAYER_ZONES.map((zone): readonly [PlayerZone, readonly (WireVisibleCard & T)[]] => [
        zone,
        perspective.zones[owner][zone].map((visible) => visibleToWire(visible, presentationOf)),
      ]),
    ) as Record<PlayerZone, readonly (WireVisibleCard & T)[]>

  // 画面は使わないので、通信には載せない（ADR-0068）。CPU が読む視点にだけある。
  // `grantedMovePreventers` は能力（関数）を持つので、通信に含まれない。
  const { movedThisTurn: _movedThisTurn, grantedMovePreventers: _grantedMovePreventers, ...shown } = perspective

  return {
    ...shown,
    squares: perspective.squares.map((square) => square.map((instance) => instanceToWire(instance, presentationOf))),
    namedInLog: perspective.namedInLog.map((instance) => instanceToWire(instance, presentationOf)),
    effective: perspective.effective,
    effectiveKeywords: perspective.effectiveKeywords,
    zones: Object.fromEntries(PLAYERS.map((owner) => [owner, zonesOf(owner)])) as SentPerspective<T>['zones'],
    resolveZone: perspective.resolveZone.map((instance) => instanceToWire(instance, presentationOf)),
    // `metAt` は権利の判定にだけ使う値（`priority.ts` の `deferringRights`）なので、載せない。
    // 発動できるかどうかは行える手に現れる（ADR-0010）。
    trapConditionsMet: perspective.trapConditionsMet.map(({ trap, occasion }) => ({
      trap,
      occasion: occasionToWire(occasion, presentationOf),
    })),
    courageConditionsMet: perspective.courageConditionsMet.map(({ player, satisfied, placed }) => ({
      player,
      satisfied,
      placed: unitToWire(placed, presentationOf),
    })),
  }
}

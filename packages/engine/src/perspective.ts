import type { CreatedTrigger, MovePreventingAbility } from './ability.js'
import type { Battle } from './battle.js'
import type { MoveDirection } from './board.js'
import { hasKeyword, planKeywordsOf } from './card.js'
import type { Attribute, PlanKeyword } from './card.js'
import { appliedCard, continuousData, grantedEntriesOn } from './continuous.js'
import { cardsIn, findAnywhere } from './duel.js'
import type {
  BankedAbility,
  CardId,
  CardInstance,
  CourageConditionMet,
  DuelResult,
  DuelState,
  TrapConditionMet,
} from './duel.js'
import type { DuelEvent, LoggedEvent, LoggedInstruction, RecordedEvent, SeenBy } from './log.js'
import type { Duration, GrantableKeyword } from './effect.js'
import type { Orientation } from './orientation.js'
import { PLAYERS } from './player.js'
import type { Player } from './player.js'
import type { SmashJudgment } from './smash.js'
import type { TrackingId, TrackingIdOf } from './tracking.js'
import type { Turn } from './turn.js'
import { unitsOnSquares } from './view.js'
import { PLAYER_ZONES } from './zone.js'
import type { PlayerZone } from './zone.js'

/**
 * 与えられた、名前を持たない能力（誘発型能力と、移動を妨げる常在型能力）の、画面に見せる文と期限
 * （`EffectiveUnitData.grantedAbilities`）。
 */
export interface GrantedAbilityText {
  readonly text: string
  readonly until?: Duration
  /**
   * その能力を与えた継続効果の支配者。画面が、期限が誰のターンかを見る人に合わせて言うために使う（ADR-0088）。
   * 能力を持つユニットの支配者とは別の値になりうる。常在型能力が与えた分と、古いサーバのデータには無い。
   */
  readonly effectController?: Player
}

/**
 * 継続効果を適用した後の、スクエアにいるユニット 1 体のデータ（総合ルール 第4部 第12章 2）。#91
 *
 * どちらのプレイヤーにも同じものを送る。スクエアにあるカードは公開情報であり（同 第2部
 * 第23章 1-1）、継続効果が変えた後のデータもそれを見れば分かるものだからである。
 *
 * 対象はスクエアにいるユニットだけでよい。継続効果がデータを変えるのはそこにいるユニットで
 * ある（`view.ts` の `unitsOnSquares`）。
 */
export interface EffectiveUnitData {
  readonly card: CardId
  /** 変更を適用した後のＢＰ（総合ルール 第4部 第12章 5-2 の(5)）。 */
  readonly bp: number
  /**
   * 変更を適用した後のＳＰ（同 5-2 の(5)）。
   *
   * 後から足した項目なので、これを知らないサーバの送ったデータには無い。受ける側は、無ければ
   * 変わっていないものとして扱う。
   */
  readonly sp: number
  /** 加わったものを含む属性（同 5-2 の(3)）。 */
  readonly attributes: readonly Attribute[]
  /**
   * 継続効果を適用した後の移動方向（同 5-2 の(4)、ADR-0071）。変更を受けているユニットの分だけ含まれる。
   * 無ければ、カードに書かれたムーブアイコンのままである。
   */
  readonly moveIcon?: readonly MoveDirection[]
  /**
   * 継続効果が与えた、名前を持たない能力の文と期限（ADR-0071・ADR-0088）。与えられたユニットの分だけ
   * 含まれる。能力そのものは関数で、通信に含まれないため、画面に見せる文と期限、効果の支配者を送る。
   * 常在型能力が与えた分は期限も支配者も持たない。
   */
  readonly grantedAbilities?: readonly GrantedAbilityText[]
  /**
   * 継続効果や常在型能力が与えたキーワード能力の名前（ADR-0070）。与えられたユニットの分だけ含まれる。
   * カードに書かれた能力と同じ名前は含めず、同じ名前は 1 回だけ並ぶ。CPU は空回しで「その能力を持つか」を
   * 尋ねるために参照し、画面はカードの詳細の「＋」の行にする（ADR-0073・ADR-0088）。
   */
  readonly grantedKeywords?: readonly GrantableKeyword[]
}

/**
 * 継続効果を適用した後の、プランゾーンのカードのキーワード能力（総合ルール 第4部 第12章 2、
 * ADR-0027・ADR-0036）。
 *
 * カードに書かれた能力と違うカードの分だけを送る。プランゾーンのカードは公開情報であり（同
 * 第2部 第23章 1-1）、どちらのプレイヤーにも同じものを送る。`EffectiveUnitData` と対になる項目で、
 * 受ける側は、ここに無いカードは書かれたキーワード能力のままとして扱う。
 */
export interface EffectiveKeywords {
  readonly card: CardId
  readonly keywords: readonly PlanKeyword[]
}

/** 与えられた、移動を妨げる常在型能力を持つユニット 1 体（`DuelPerspective.grantedMovePreventers`）。 */
export interface GrantedMovePreventer {
  readonly card: CardId
  readonly abilities: readonly MovePreventingAbility[]
}

/**
 * ある視点から見た 1 枚のカード（ADR-0004）。
 *
 * 表側が見えていなければ、そのカードが何であるかを持たない。識別子も持たない。識別子は
 * シャッフル前のデッキでの番号から作られている（`setup.ts` の `library`）ため、自分のデッキの
 * 並びを知っているプレイヤーには、識別子がそのままカードの正体になる。見せてよいのは総合ルール
 * 第2部 第23章 1-1 が公開情報として挙げているもの、つまり枚数と向きだけである。
 *
 * 向きが意味を持つのはスクエア・トラップゾーン・エネルギーゾーン・スマッシュゾーンにある
 * カードだけである（同 第24章 1）。それ以外のゾーンで持っている値に意味が無いのは
 * `CardInstance.orientation` と同じで、写す側で消し込んではいない。
 *
 * 見えているかどうかによらず、追跡の識別子（`Tracked`）は付けられる。追跡の識別子は、見る人が
 * 目で追える間だけ同じ値になる番号で、カードの正体を表さない（ADR-0079）。
 */
export type VisibleCard<T extends MaybeTracked = MaybeTracked> = (
  | { readonly kind: '見えている'; readonly instance: CardInstance }
  | { readonly kind: '見えていない'; readonly orientation: Orientation }
) &
  T

/** 追跡の識別子が付いた、盤面の上のカード（ADR-0079）。 */
export interface Tracked {
  readonly trackingId: TrackingId
}

/**
 * 追跡の識別子が付いていることも、付いていないこともある。`perspectiveOf` に追跡の識別子を取得する
 * 関数を渡さなければ、どのカードにも付かない（CPU が手を選ぶ時）。
 */
export interface MaybeTracked {
  readonly trackingId?: TrackingId
}

/**
 * ある視点から見た、解決を待っている能力 1 つ（ADR-0004）。
 *
 * 効果そのものを持たない。効果は関数（`Effect`）なので通信に載らず、クライアントに渡す
 * 手立てが無い。作成された誘発型能力（`duel.ts` の `CreatedAbilityInstance`）は、効果が実行中に
 * 作成した能力なので発生源のカードを持たないが、作成したカードが見えていれば、それを発生源として
 * 渡す（`visibleAbility`、ADR-0063）。
 *
 * 落としても困らないのは、バンクについて両方のプレイヤーが必要とするのが「誰が支配している
 * 能力がいくつあるか」までだからである。どれを解決するかは支配者で決まり（総合ルール 第2部
 * 第21章 11-3）、バンクに能力があるかどうかがスマッシュを行えるかを左右する（`priority.ts` の
 * `activePlayerMayAct`）。効果が何をするかは、解決した結果が次の盤面として届く。
 */
export interface VisibleAbility {
  readonly controller: Player
  /**
   * 発生源のカード。作成された誘発型能力は、作成したカードが見えていればそのカード、見えていなければ
   * 無い（ADR-0063）。
   */
  readonly source: CardId | undefined
}

/**
 * ある視点から見た、まだ誘発していない、作成された誘発型能力（総合ルール 第4部 第3章 4）。
 *
 * `VisibleAbility` と同じ理由で効果を持たない。影響を与える特定のカード（同 4-1）は、スクエアか
 * 捨札にあるカードなので公開情報である（ADR-0057）。非公開のゾーンのカードを対象にできるように
 * する時は、ここで送る内容を見直す。
 */
export interface VisibleCreatedAbility {
  readonly controller: Player
  readonly affecting: CardId
  /** いつ誘発するか。誰のターンかは、`controller` を基に、見る人ごとに画面が言い換える（ADR-0063）。 */
  readonly trigger: CreatedTrigger
  /** 何をするかの文。支配者の行動として書かれた述語で、`affecting` のカードは含まない（`CreatedTriggeredAbility.description`）。 */
  readonly description: string
  /**
   * この能力を作成したカード（ADR-0063）。見る人から見えていなければ無い。
   *
   * 名前を表示するためだけに送る。見えているかどうかは、いまの盤面で決定する（ログと違い、
   * これは過去の記録ではなく、いま盤面にある能力だからである）。
   */
  readonly createdBy: CardId | undefined
}

/**
 * ある視点から見たバトル。待機中のバンクだけが形を変える。
 *
 * バトルが持つそれ以外のもの（スクエア・2 つのユニット・ステップ）は公開情報である。
 */
export type VisibleBattle = Omit<Battle, 'heldBank' | 'heldTriggered'> & {
  readonly heldBank: readonly VisibleAbility[]
  readonly heldTriggered: readonly VisibleAbility[]
}

/**
 * ある視点から見たスマッシュ判定。バトルと同じく、待機中のバンクだけが形を変える（#103）。
 *
 * 判定が持つそれ以外のもの（誰の判定か・ステップ・繰り返しの回数・表向きに置かれたカード）は
 * 公開情報である。表向きに置かれるカードは、規定によって表向きである（総合ルール 第3部
 * 第19章 1）。
 */
export type VisibleSmashJudgment = Omit<SmashJudgment, 'heldBank' | 'heldTriggered'> & {
  readonly heldBank: readonly VisibleAbility[]
  readonly heldTriggered: readonly VisibleAbility[]
}

/**
 * 完全な盤面から導いた、あるプレイヤーが見てよい盤面（ADR-0004）。
 *
 * サーバだけが完全な盤面（`DuelState`）を持ち、クライアントにはこれを送る。全体を送れば
 * それだけでカンニングが成立するため、送る前に落とすのではなく、落としたものだけを作る。
 *
 * `DuelState` と同じ形をしているところと、違う形をしているところがある。違うのは、視点に
 * よって見え方が変わりうるところだけである。
 *
 * - `zones` は `VisibleCard` になる。ゾーンと持ち主と視点で見え方が変わる（`seesFace`）
 * - `trapConditionsMet` と `courageConditionsMet` は視点のプレイヤーのぶんだけになる。どちらも
 *   非公開のカードを名指しするうえ、相手の権利は視点のプレイヤーが行える行動を左右しない
 * - `squares` と `resolveZone` は `CardInstance` のまま。スクエアにあるカードは公開情報であり
 *   （同 第23章 1-1）、リゾルブゾーンにあるカードは表向きで置かれる（同 第21章 12-2）
 * - `bank`・`triggered`・`createdAbilities`、そしてバトルとスマッシュ判定が持つ待機中のバンクは、効果を落とした
 *   `VisibleAbility` になる。効果は関数なので渡す手立てが無く、落としても困らない（同型の doc）
 * - `turn`・`damage`・`result` はそのまま。どれもカードの位置ではなく、どちらの
 *   プレイヤーにも見せてよい（`DuelState.turn` の doc）
 *
 * これは通信の形式そのものではない。残っている `CardInstance.card` も効果を関数として持つ
 * ので、そのままでは送れない。カードをどう名指しし、クライアントがどう引き直すかは `wire.ts`
 * が決める。ここで決めているのは「誰に何が見えてよいか」である。
 */
export interface DuelPerspective<T extends MaybeTracked = MaybeTracked> {
  /** この盤面を見ているプレイヤー。 */
  readonly viewer: Player
  readonly squares: readonly (readonly (CardInstance & T)[])[]
  /**
   * 継続効果を適用した後の、スクエアにいるユニットのデータ（#91）。
   *
   * `squares` に載っている `CardInstance.card` はカードに書かれているデータを持つ
   * （総合ルール 第2部 第2章 2）。継続効果による変更（同 第4部 第12章）は盤面に書き込まれて
   * いないので、そのまま写すと画面に出るのは印刷された数字になる。変更を集められるのは完全な
   * 盤面を持つここだけなので、書かれている値とは別のものとして添える。
   */
  readonly effective: readonly EffectiveUnitData[]
  /**
   * 継続効果を適用した後の、プランゾーンのカードのキーワード能力。書かれた能力と違うカードの分
   * だけ。能力を与える効果が、スクエアの外のカードに及ぶためである。
   */
  readonly effectiveKeywords: readonly EffectiveKeywords[]
  readonly zones: Readonly<Record<Player, Readonly<Record<PlayerZone, readonly VisibleCard<T>[]>>>>
  readonly damage: Readonly<Record<Player, number>>
  readonly turn: Turn
  readonly bank: readonly VisibleAbility[]
  readonly resolveZone: readonly (CardInstance & T)[]
  readonly triggered: readonly VisibleAbility[]
  readonly createdAbilities: readonly VisibleCreatedAbility[]
  readonly playedIntoCenter: readonly CardId[]
  /**
   * このターンに移動したユニット。移動のたびに 1 件ずつ並ぶ（`DuelState.movedThisTurn`、ADR-0068）。
   * 移動を妨げる常在型能力の判定を、CPU が空回しで再現するために渡す。スクエアにいるユニットが
   * 動いたことは両方のプレイヤーに見えているので、視点によって落とすものは無い。
   */
  readonly movedThisTurn: readonly CardId[]
  /**
   * 継続効果が与えた、移動を妨げる常在型能力（与えられたユニットの分だけ）。能力は関数なので、通信には
   * 含めない（`wire.ts` の `toWire`）。CPU が空回しで移動できるかどうかを判定するためにある。
   * 与えられた能力の文は `effective` の `grantedAbilities` に含まれていて、画面はそちらを使う。
   * 与えられたことは両方のプレイヤーに見えているので、視点によって省くものは無い。
   */
  readonly grantedMovePreventers: readonly GrantedMovePreventer[]
  /** 視点のプレイヤーが持っている、発動条件が満たされているトラップ。きっかけごとに 1 件ずつ並び、同じトラップの件が複数あってよい（ADR-0039）。 */
  readonly trapConditionsMet: readonly TrapConditionMet[]
  /** 視点のプレイヤーの、「勇気」の起動条件が満たされていること。きっかけごとに 1 件ずつ並ぶ（ADR-0039）。 */
  readonly courageConditionsMet: readonly CourageConditionMet[]
  readonly battles: readonly VisibleBattle[]
  readonly smashJudgments: readonly VisibleSmashJudgment[]
  readonly result: DuelResult | undefined
  /**
   * ここまでに起きたできごと（ADR-0011）。見てはならないカードは名指ししない。
   *
   * 落とすかどうかは、そのできごとが積まれた時にこのプレイヤーから見えていたかで決まる
   * （`log.ts` の `RecordedEvent.seenBy`）。見え方の決まりそのものは射影ひとつ（`seesFace`）の
   * ままで、それを読むのが「いま」ではなく「その時」になる。
   *
   * 一度も見えていないカードは、後から見えるようになっても過去の行に現れない。逆に、公開
   * されているゾーンから山札や手札へ移ったカードは、移った後も過去の行では名指しされたまま
   * になる（#129）。ログは過去の記録であって、いまの見え方ではない。
   *
   * どの手順の中で起きたかは落とさずに載る（`log.ts` の `LoggedEvent.during`、#133）。
   * 進行中のフェイズもステップも、誰のスマッシュ判定かも公開情報である（総合ルール
   * 第2部 第23章 1-1）。
   */
  readonly log: readonly LoggedEvent[]
  /**
   * `log` が名指ししているカードのうち、盤面に載っていないもの（#139）。
   *
   * ログはカードを識別子でしか指さない（ADR-0011）ので、名前を出す側は同じ盤面から引く。
   * ところが、名指しが残るのはその時見えていたかで決まる（`log.ts` の `RecordedEvent`）
   * のに対して、盤面に載っているのはいま見えているカードだけである。山札に戻ったカードの
   * ように、名指しは残っているのに引く先が無い、というずれがここで埋まる。
   *
   * 落とす判断はここでは増えない。載せるのは射影を通った後の `log` に残っている識別子
   * だけであり、そこに残っている時点で、このプレイヤーが見てよいことは決まっている。
   *
   * 盤面に載っているカードは含めない。二度送らずに済むからで、名前を引く側は盤面とここの
   * 両方から引く（`view-model.ts` の `namesIn`）。
   */
  readonly namedInLog: readonly CardInstance[]
}

/**
 * そのカードの表側が、その視点から見えるか。
 *
 * 表向きか裏向きかを盤面が持っていない（`play.ts` の `playAsTrap`）ので、置かれている場所から
 * 決まる。スマッシュゾーンだけは、希望ステップで表向きに置かれた 1 枚を判定が覚えている
 * （`smash.ts` の `SmashJudgment.faceUp`）ので、そこを見る。
 */
function seesFace(state: DuelState, viewer: Player, owner: Player, zone: PlayerZone, card: CardInstance): boolean {
  switch (zone) {
    // 持ち主であっても山札の中身を見てはならない（総合ルール 第2部 第21章 2-2）。
    case '山札':
      return false
    // 自分の手札は見られる。相手の手札は見られず、枚数だけを数えられる（同 4-3）。
    case '手札':
      return owner === viewer
    // どちらのスマッシュゾーンであっても、裏向きのカードの表側は見られない（同 7-3）。
    // 希望ステップの間だけ表向きに置かれる 1 枚は見える（同 第3部 第19章 1）。
    case 'スマッシュゾーン':
      return state.smashJudgments.some((judgment) => judgment.faceUp === card.id)
    // 自分のトラップゾーンにあるカードの表側はいつでも見られる。相手のトラップゾーンに
    // 裏向きで置かれているカードの表側は見られない（同 第2部 第21章 9-3）。
    case 'トラップゾーン':
      return owner === viewer
    // プランは山札の 1 番上が表向きになったものである（同 3-1）。
    case 'プランゾーン':
    // 捨札はすべてのカードをいつでも見られる（同 5-2）。
    case '捨札':
    // 両方のエネルギーゾーンにあるカードを見られる（同 6-3）。
    case 'エネルギーゾーン':
    // リムーブゾーンに置かれたカードは表向きである（同 10-2）。裏向きで置く経路は無い。
    case 'リムーブゾーン':
    // パートナーアバターは開始から終わりまで置かれたままになる（同 13-2）。パートナーバトル
    // 自体が未実装（#18）なので、いまはどの盤面でも空である。
    case 'パートナーゾーン':
      return true
  }
}

/** 盤面のカード 1 枚に付けるもの。追跡の識別子を付けない射影では、空のオブジェクトである。 */
type Tag<T extends MaybeTracked> = (card: CardId) => T

const untracked: Tag<MaybeTracked> = () => ({})

function project<T extends MaybeTracked>(
  state: DuelState,
  viewer: Player,
  owner: Player,
  zone: PlayerZone,
  tag: Tag<T>,
): readonly VisibleCard<T>[] {
  return cardsIn(state, owner, zone).map((instance) =>
    seesFace(state, viewer, owner, zone, instance)
      ? { kind: '見えている' as const, instance, ...tag(instance.id) }
      : { kind: '見えていない' as const, orientation: instance.orientation, ...tag(instance.id) },
  )
}

function projectZones<T extends MaybeTracked>(state: DuelState, viewer: Player, tag: Tag<T>): DuelPerspective<T>['zones'] {
  const zonesOf = (owner: Player): Readonly<Record<PlayerZone, readonly VisibleCard<T>[]>> =>
    Object.fromEntries(PLAYER_ZONES.map((zone) => [zone, project(state, viewer, owner, zone, tag)])) as Record<
      PlayerZone,
      readonly VisibleCard<T>[]
    >

  return Object.fromEntries(PLAYERS.map((owner) => [owner, zonesOf(owner)])) as DuelPerspective<T>['zones']
}

/**
 * 解決を待っている能力から、効果を落とす。
 *
 * 作成された誘発型能力は発生源を持たないので、作成したカード（ADR-0063）を発生源として送る。
 * 見る人に見えていなければ送らない。
 */
function visibleAbility(banked: BankedAbility, visible: VisibleCards): VisibleAbility {
  const named = 'createdBy' in banked && banked.createdBy !== undefined && visible().has(banked.createdBy) ? banked.createdBy : undefined
  return { controller: banked.controller, source: banked.source ?? named }
}

/**
 * 見る人から見えているカードの識別子。必要になった時に 1 度だけ求める。
 *
 * 射影は対戦のあいだ何度も呼ばれ、作成された誘発型能力が無い盤面がほとんどなので、毎回求めない。
 */
type VisibleCards = () => ReadonlySet<CardId>

function visibleBattle(battle: Battle, visible: VisibleCards): VisibleBattle {
  return {
    ...battle,
    heldBank: battle.heldBank.map((banked) => visibleAbility(banked, visible)),
    heldTriggered: battle.heldTriggered.map((banked) => visibleAbility(banked, visible)),
  }
}

/** バトルと同じく、待機中のバンクから効果を落とす（#103）。 */
function visibleSmashJudgment(judgment: SmashJudgment, visible: VisibleCards): VisibleSmashJudgment {
  return {
    ...judgment,
    heldBank: judgment.heldBank.map((banked) => visibleAbility(banked, visible)),
    heldTriggered: judgment.heldTriggered.map((banked) => visibleAbility(banked, visible)),
  }
}

/**
 * その射影から表側が見えているカードの識別子すべて。
 *
 * 見え方の決まり（`seesFace`）を二度書かずに済むよう、射影した結果から取り出す。選ぶ時の
 * 候補を落とすのにも（`protocol.ts` の `describeChoice`）、できごとを積む時に見え方を凍らせる
 * のにも（`visibleIdsOf`）、同じここを通す。
 */
export function visibleIds(
  perspective: Pick<DuelPerspective, 'zones' | 'squares' | 'resolveZone'>,
): ReadonlySet<CardId> {
  return new Set([
    ...Object.values(perspective.zones).flatMap((zones) =>
      Object.values(zones).flatMap((cards) =>
        cards.flatMap((card) => (card.kind === '見えている' ? [card.instance.id] : [])),
      ),
    ),
    ...perspective.squares.flat().map((card) => card.id),
    ...perspective.resolveZone.map((card) => card.id),
  ])
}

/**
 * そのプレイヤーから表側が見えているカードの識別子すべて（#129）。
 *
 * 射影した盤面から取り出すので、見え方の決まり（`seesFace`）はここでも二度書かれない。
 * できごとを積む時に見え方を凍らせるのに使う（`log.ts` の `record`）。
 *
 * 盤面をまるごと射影するかわりに、見え方が変わりうるところ（`zones`）だけを射影する。
 * できごとを積むたびに通るので、継続効果の計算（`effectiveUnitData`）まで走らせない。
 */
export function visibleIdsOf(state: DuelState, viewer: Player): ReadonlySet<CardId> {
  const { squares, resolveZone } = state
  return visibleIds({ zones: projectZones(state, viewer, untracked), squares, resolveZone })
}

/**
 * そのできごとが名指しするカードのうち、そのできごとの前後どちらかでそのプレイヤーから
 * 見えていたもの（`log.ts` の `SeenBy`）。
 *
 * ここだけが「そのできごとが起きた時にどう見えていたか」を決める。後から盤面を読み直す
 * 手立ては無い——見えなくなったカードがどこから来たのかは、いまの盤面には残らない。
 *
 * 戻せるかの判定（`protocol.ts` の `blockerSince`）のうち、見えたカードの判定は、ここの結果を使う。
 * 見えるようになったカードは、見せるできごとか隠すできごとのどちらかが必ず名指しすることに頼っている。
 * どちらも名指しせずに見え方を変更するできごとを追加する時は、戻せるかへの影響を確認する。
 * 相手の手札にカードが入ることと、山札のシャッフルで戻せなくなるのは、これとは別の条件である。
 */
export function seenByOf(state: DuelState, before: DuelState, event: DuelEvent): SeenBy {
  const named = cardsNamedBy(event)
  // 相手の手札を見たことと、相手に手札を見せたことだけは、盤面が何も変わらないのに、見た側にだけ
  // 新しく見えたものがある。見たカードの名前は 2 人に同じ内容で出す（ADR-0041・ADR-0052）。見られた
  // 側には自分の手札である。
  if (isLookAtHand(event)) return { 先攻: named, 後攻: named }

  const seenBy = PLAYERS.map((viewer): readonly [Player, readonly CardId[]] => {
    if (named.length === 0) return [viewer, []]

    const after = visibleIdsOf(state, viewer)
    const visible = before === state ? after : new Set([...visibleIdsOf(before, viewer), ...after])
    return [viewer, named.filter((card) => visible.has(card))]
  })
  return Object.fromEntries(seenBy) as SeenBy
}

/**
 * 手札を見たことを積んだできごと。見たカードの数え方は、ここを通して決める。支配者が相手の手札を
 * 見た（`相手の手札を見る`）のと、相手が支配者の手札を見た（`相手に手札を見せる`、ADR-0052）のが
 * ある。
 */
export type LookAtHandEvent = Extract<DuelEvent, { readonly kind: '命令を実行した' }> & {
  readonly instruction: Extract<LoggedInstruction, { readonly kind: '相手の手札を見る' | '相手に手札を見せる' }>
}

/** 手札を見たことを積んだできごとか。 */
export function isLookAtHand(event: DuelEvent): event is LookAtHandEvent {
  return (
    event.kind === '命令を実行した' &&
    (event.instruction.kind === '相手の手札を見る' || event.instruction.kind === '相手に手札を見せる')
  )
}

/**
 * 本来見えないものを見せたことを積んだできごとか（ADR-0041・ADR-0042）。相手の手札を見たことと、
 * 山札を読んだことである。0 枚なら何も見えていないので含めない。
 *
 * 盤面の見え方は変わらないのに、選ぶ人にだけ新しく見えたものがあるので、戻れるかの判定
 * （`protocol.ts` の `blockerSince`）は、見えるようになったかでは決められず、ここで決める。
 * 本来見えないものを見せる操作を足す時は、ここに加える。
 */
export function isRevealingHidden(event: DuelEvent): boolean {
  if (event.kind !== '命令を実行した') return false

  const { instruction } = event
  return (
    (instruction.kind === '相手の手札を見る' ||
      instruction.kind === '相手に手札を見せる' ||
      instruction.kind === '自分の山札を読む') &&
    instruction.count > 0
  )
}

/** そのできごとが名指ししているカード。落とせるところだけを数える（`mapEventCards`）。 */
function cardsNamedBy(event: DuelEvent): readonly CardId[] {
  const named: CardId[] = []
  mapEventCards(event, (card) => {
    if (card !== undefined) named.push(card)
    return card
  })
  return named
}

/**
 * できごと 1 つから、見えていなかったカードの名指しを落とす。
 *
 * 落とすかどうかは、積まれた時の見え方（`log.ts` の `RecordedEvent.seenBy`）で決まる。
 * いまの盤面からは決めない。ログは過去の記録であって、いまの見え方ではない（#129）。
 *
 * 落とした結果は「そのできごとがカードを指していない」場合と同じ形になる。読む側から見れば
 * どちらも「名指しできるカードが無い」ことであり、区別する必要は無い。
 */
function projectEvent(recorded: RecordedEvent, viewer: Player): DuelEvent {
  const seen = new Set(recorded.seenBy[viewer])
  return mapEventCards(recorded.event, (card) => (card !== undefined && seen.has(card) ? card : undefined))
}

/** できごとが名指しするカードに手を入れる関数。`undefined` を返すと、その名指しが落ちる。 */
type CardMapping = (card: CardId | undefined) => CardId | undefined

/**
 * できごと 1 つが名指ししているカードすべてに、同じ手当てをする。
 *
 * どのできごとがどこでカードを名指ししているかを知っているのはここだけである。名指しを
 * 落とすのにも（`projectEvent`）、見え方を凍らせるのに数えるのにも（`cardsNamedBy`）同じ
 * ここを通す。二度書くと、片方だけ直した時に漏れる。
 *
 * `希望ステップでめくった` だけはカードを渡さない。一度表向きに置かれたことは取り消せない
 * 事実なので、裏返された後もそのまま残る（`log.ts` の `希望ステップでめくった`）。
 */
function mapEventCards(event: DuelEvent, map: CardMapping): DuelEvent {
  switch (event.kind) {
    case '行動した':
      return { ...event, card: map(event.card) }
    case '能力を解決した':
    case '能力が無効化された':
      return { ...event, source: map(event.source) }
    case '命令を実行した':
      return { ...event, instruction: mapInstructionCard(event.instruction, map) }
    case 'バトルが始まった':
      return { ...event, attacker: map(event.attacker), attacked: map(event.attacked) }
    case 'バトルダメージを与えた':
      return { ...event, from: map(event.from), to: map(event.to) }
    case 'ルールで捨札に置かれた':
      return { ...event, cards: event.cards.flatMap((card) => mapped(map(card))) }
    case 'バトルの勝敗が決まった':
      return { ...event, winner: map(event.winner) }
    case 'コストを支払った':
      return { ...event, card: map(event.card) }
    case 'プランをめくった':
      return { ...event, card: map(event.card), discarded: map(event.discarded) }
    // 落とすのは名指しだけで、枚数（`count`）もゾーンもそのまま残る（`log.ts` の
    // `ReleasedFromZone`）。どのゾーンから何枚リリースされたかは公開情報である。
    case 'リリースした':
      return {
        ...event,
        released: event.released.map((from) => ({
          ...from,
          cards: from.cards.flatMap((card) => mapped(map(card))),
        })),
      }
    case 'カードを引いた':
      return { ...event, card: map(event.card) }
    // 終わった効果の対象。落とすのは名指しだけで、見えない対象の分は並びから外れる。
    case '継続効果が終了した':
      return {
        ...event,
        effects: event.effects.flatMap((ended) => mapped(map(ended.card)).map((card) => ({ ...ended, card }))),
      }
    // 進行そのもののできごと（#133）はカードを名指ししない。フェイズもステップも誰の
    // スマッシュ判定かも公開情報である（総合ルール 第2部 第23章 1-1）。
    case '進行が変わった':
    case 'バトルが終わった':
    case 'バトルのステップが変わった':
    case 'バトルが待機中になった':
    case 'バトルが戻った':
    case 'スマッシュ判定が始まった':
    case 'スマッシュ判定が終わった':
    case 'スマッシュ判定のステップが変わった':
    case 'スマッシュ判定が待機中になった':
    case 'スマッシュ判定が戻った':
    case '希望ステップでめくった':
    // 名前は焼き込んであり、カードは名指ししない（`log.ts` の `確定ステップで裏返した`）。
    case '確定ステップで裏返した':
    case 'ダメージを受けた':
    // リリース以外の自動で行われる処理（#157）はカードを名指ししない。ダメージの除去も
    // 回復も、量が公開情報である（総合ルール 第2部 第23章 1-1）だけである。
    case 'ダメージが取り除かれた':
    case 'ダメージを回復した':
    case '決着した':
      return event
  }
}

/** 有るならその 1 つ、無いなら空。有無で伸び縮みする並びを `flatMap` でつなぐのに使う。 */
function mapped<T>(value: T | undefined): readonly T[] {
  return value === undefined ? [] : [value]
}

/**
 * 命令 1 つが名指ししているカードに、同じ手当てをする。
 *
 * カードを指すところの名前が `card` に揃えてある（`log.ts` の `LoggedInstruction`）ので、
 * 命令の種類ごとに書き分ける必要が無い。何枚かをまとめて指すものだけが `cards` を持ち、
 * そちらは名指しだけが減って枚数（`count`）は残る（同 `カードを引く`）。
 */
function mapInstructionCard(instruction: LoggedInstruction, map: CardMapping): LoggedInstruction {
  if ('cards' in instruction) {
    return { ...instruction, cards: instruction.cards.flatMap((card) => mapped(map(card))) }
  }
  return 'card' in instruction ? { ...instruction, card: map(instruction.card) } : instruction
}

/**
 * そのトラップが視点のプレイヤーのものか。トラップゾーンにあるか、視点のプレイヤーが発動して
 * リゾルブゾーンで解決している最中である（`play.ts` の `activateTrap`）。後者は、効果の途中の
 * 選択で、CPU が発動に使ったきっかけを効果に渡せるようにするために残している。
 */
function ownsTrap(state: DuelState, viewer: Player, met: TrapConditionMet): boolean {
  return (
    cardsIn(state, viewer, 'トラップゾーン').some((card) => card.id === met.trap) ||
    state.resolveZone.some((card) => card.id === met.trap && card.controller === viewer)
  )
}

/**
 * 完全な盤面から、そのプレイヤーが見てよい盤面を導く（ADR-0004）。
 *
 * サーバがクライアントへ送る前に必ず通す。盤面を変える側はこれを知らない。射影は読み取り
 * だけで、ここを通した結果からデュエルを進めることはできない。進められるのは完全な盤面を持つ
 * サーバだけである。
 */
export function perspectiveOf(state: DuelState, viewer: Player): DuelPerspective
/** 盤面の上のすべてのカードに、追跡の識別子を付ける（ADR-0079、`tracking.ts`）。 */
export function perspectiveOf(state: DuelState, viewer: Player, trackingIdOf: TrackingIdOf): DuelPerspective<Tracked>
export function perspectiveOf(state: DuelState, viewer: Player, trackingIdOf?: TrackingIdOf): DuelPerspective {
  return trackingIdOf === undefined
    ? perspectiveWith(state, viewer, untracked)
    : perspectiveWith(state, viewer, (card): Tracked => ({ trackingId: trackingIdOf(card) }))
}

function perspectiveWith<T extends MaybeTracked>(state: DuelState, viewer: Player, tag: Tag<T>): DuelPerspective<T> {
  const board = projectBoard(state, viewer, tag)
  // `during` はそのまま写す。落とすものが無い（`DuelPerspective.log`）ので、射影を通す先は
  // できごとの側だけである。
  const log = state.log.map((recorded): LoggedEvent => ({
    event: projectEvent(recorded, viewer),
    during: recorded.during,
  }))
  return { ...board, log, namedInLog: namedInLogOf(state, board, log) }
}

/** 名前を引くための写しに載せる向き。実際の向きは載せない。 */
const NAMED_IN_LOG_ORIENTATION = 'リリース'

/**
 * 射影したログが名指ししているカードのうち、盤面に載っていないもの
 * （`DuelPerspective.namedInLog`）。
 *
 * 渡すログは射影を通った後のものでなければならない。落とす判断はそこで済んでおり、ここは
 * 残った識別子を引き直すだけである。完全なログから作ると、そのまま漏れる。
 *
 * 載せるのは名前と支配者を引くのに要る分だけで、向きとダメージは固定の値にする。裏向きのゾーンの
 * カードは盤面で向きを公開している（`WireVisibleCard`）ので、いまの向きをそのまま載せると、名指しされた
 * カードがそこへ移った後に、盤面の札と向きの変わり方で結びつけられる（ADR-0041）。
 */
function namedInLogOf(
  state: DuelState,
  board: Pick<DuelPerspective, 'zones' | 'squares' | 'resolveZone'>,
  log: readonly LoggedEvent[],
): readonly CardInstance[] {
  const onBoard = visibleIds(board)
  const named = new Set(log.flatMap(({ event }) => cardsNamedBy(event)))
  return [...named].flatMap((id) => {
    if (onBoard.has(id)) return []
    const found = findAnywhere(state, id)
    return found === undefined ? [] : [{ ...found, orientation: NAMED_IN_LOG_ORIENTATION, damage: 0 }]
  })
}

/**
 * 継続効果を適用した後の、スクエアにいるユニットのデータ（#91）。
 *
 * 適用するのは `continuous.ts` である。ここでするのは、それをスクエアにいるユニットの分だけ
 * 呼んで並べることだけで、変更の集め方をここに書き直さない。
 */
function effectiveUnitData(state: DuelState): readonly EffectiveUnitData[] {
  const data = continuousData(state)
  const granted = grantedEntriesOn(state)

  return unitsOnSquares(state).map((unit) => {
    const applied = data(unit.id, unit.card)
    const entries = granted(unit.id)
    // 名前を持たない能力（誘発型能力と、移動を妨げる常在型能力）は文で、キーワード能力は名前で送る。
    const texts = entries.flatMap(({ ability, until, effectController }): GrantedAbilityText[] =>
      'description' in ability
        ? [
            {
              text: ability.description,
              ...(until === undefined ? {} : { until }),
              ...(effectController === undefined ? {} : { effectController }),
            },
          ]
        : [],
    )
    const keywords = [
      ...new Set(
        entries.flatMap(({ ability }) =>
          'description' in ability || hasKeyword(unit.card, ability.keyword) ? [] : [ability.keyword],
        ),
      ),
    ]
    return {
      card: unit.id,
      bp: applied.bp,
      sp: applied.sp,
      attributes: applied.attributes,
      // 変更を受けていない分は含めない。受ける側は、無ければ書かれた値として扱う。
      ...(applied.moveIcon === unit.card.moveIcon ? {} : { moveIcon: applied.moveIcon }),
      ...(texts.length === 0 ? {} : { grantedAbilities: texts }),
      ...(keywords.length === 0 ? {} : { grantedKeywords: keywords }),
    }
  })
}

/**
 * 継続効果を適用した後の、プランゾーンのカードのキーワード能力。書かれた能力と違うカードの分だけ。
 *
 * 与えられた能力を足すのは `continuous.ts` の `appliedCard` で、ここでは並べるだけである。
 * 見比べるのは、アイコンを `planKeywordsOf` の同じ判定で作り、書かれた分と同じ見た目で出すため。
 */
function effectiveKeywordsOf(state: DuelState): readonly EffectiveKeywords[] {
  return PLAYERS.flatMap((player) =>
    cardsIn(state, player, 'プランゾーン').flatMap(({ id, card }) => {
      const keywords = planKeywordsOf(appliedCard(state, id, card))
      const written = planKeywordsOf(card)
      const same = keywords.length === written.length && keywords.every((keyword, index) => keyword === written[index])
      return same ? [] : [{ card: id, keywords }]
    }),
  )
}

/** 与えられた、移動を妨げる常在型能力を、スクエアにいるユニットごとに並べる。与えられていなければ含めない。 */
function grantedMovePreventersOf(state: DuelState): readonly GrantedMovePreventer[] {
  const granted = grantedEntriesOn(state)
  return unitsOnSquares(state).flatMap((unit) => {
    const abilities = granted(unit.id).flatMap(({ ability }) => ('preventsMove' in ability ? [ability] : []))
    return abilities.length === 0 ? [] : [{ card: unit.id, abilities }]
  })
}

/** ログ以外の射影。 */
function projectBoard<T extends MaybeTracked>(state: DuelState, viewer: Player, tag: Tag<T>): DuelPerspective<T> {
  const zones = projectZones(state, viewer, tag)
  const tagged = (cards: readonly CardInstance[]): readonly (CardInstance & T)[] =>
    cards.map((instance) => ({ ...instance, ...tag(instance.id) }))
  let seen: ReadonlySet<CardId> | undefined
  const visible: VisibleCards = () => (seen ??= visibleIds({ zones, squares: state.squares, resolveZone: state.resolveZone }))
  return {
    viewer,
    squares: state.squares.map(tagged),
    effective: effectiveUnitData(state),
    effectiveKeywords: effectiveKeywordsOf(state),
    zones,
    damage: state.damage,
    turn: state.turn,
    bank: state.bank.map((banked) => visibleAbility(banked, visible)),
    resolveZone: tagged(state.resolveZone),
    triggered: state.triggered.map((banked) => visibleAbility(banked, visible)),
    // 対象を持たない能力（ADR-0065）は、画面に表示する場所が無いので送らない。
    createdAbilities: state.createdAbilities.flatMap(({ controller, affecting, ability, createdBy }) =>
      affecting === undefined
        ? []
        : [
            {
              controller,
              affecting,
              trigger: ability.trigger,
              description: ability.description,
              createdBy: createdBy !== undefined && visible().has(createdBy) ? createdBy : undefined,
            },
          ],
    ),
    playedIntoCenter: state.playedIntoCenter,
    movedThisTurn: state.movedThisTurn,
    grantedMovePreventers: grantedMovePreventersOf(state),
    trapConditionsMet: state.trapConditionsMet.filter((met) => ownsTrap(state, viewer, met)),
    courageConditionsMet: state.courageConditionsMet.filter((met) => met.player === viewer),
    battles: state.battles.map((battle) => visibleBattle(battle, visible)),
    smashJudgments: state.smashJudgments.map((judgment) => visibleSmashJudgment(judgment, visible)),
    result: state.result,
    // ログと、それが名指しするカードは `perspectiveOf` が足す。ログを落とすのに、落とし
    // 終えた盤面が要る（`namedInLogOf`）ので、盤面を先に組み立てる。
    log: [],
    namedInLog: [],
  }
}

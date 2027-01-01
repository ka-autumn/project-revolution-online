import type {
  BattleOccasion,
  CreatedInDiscardPileAbility,
  CreatedOnSquareAbility,
  CreatedTriggeredAbility,
  CreatedUntargetedAbility,
  IntrusionOccasion,
  TrapOccasion,
  TriggeredAbility,
} from './ability.js'
import type { Battle } from './battle.js'
import { BATTLE_SPACE, indexOfSquare } from './board.js'
import type { Square } from './board.js'
import type { Card } from './card.js'
import type { CardInDiscardPile, ContinuousChange, Duration, UnitOnSquare } from './effect.js'
import type { RecordedEvent } from './log.js'
import { ORIENTED_ZONES } from './orientation.js'
import type { Orientation, OrientedZone } from './orientation.js'
import { PLAYERS } from './player.js'
import type { Player } from './player.js'
import { randomFromSeed } from './random.js'
import type { Random } from './random.js'
import type { SmashJudgment } from './smash.js'
import { firstTurn } from './turn.js'
import type { Turn } from './turn.js'
import { PLAYER_ZONES } from './zone.js'
import type { PlayerZone } from './zone.js'

/**
 * デュエル中、1 枚のカードを指し続ける識別子。
 *
 * カード名では指せない。構築戦では同じカード名のカードをデッキに 4 枚まで入れられる
 * （総合ルール 第3部 第1章 3-1）ため、盤面に持ち込む時に 1 枚ずつ与える。
 */
export type CardId = string

/**
 * デュエル中に存在している 1 枚のカード。
 *
 * 「どのカードか」（`card`）と「誰のカードか」を分けて持つ。
 */
export interface CardInstance {
  readonly id: CardId
  readonly card: Card
  /** 持ち主。デュエル開始時にどちらのデッキにあったかで決まり、デュエル中に変化しない。 */
  readonly owner: Player
  /** 支配者。効果によって持ち主と食い違うことがある。 */
  readonly controller: Player
  /**
   * リリース状態かフリーズ状態か。
   *
   * 向きを持つのはスクエア・トラップゾーン・エネルギーゾーン・スマッシュゾーンにある
   * カードだけである（総合ルール 第2部 第24章 1）。それ以外のゾーンにある間、この値に
   * 意味はない。ゾーンごとに持たせず 1 枚のカードの属性にしているのは、どの向きで置かれる
   * かがゾーン移動のたびに決まる（同 第21章 6-3・7-3・8-3・9-3）ためで、置く側が指定した
   * 向きをそのまま持たせるほうが取り違えにくい。
   */
  readonly orientation: Orientation
  /**
   * そのカードが受けているダメージの量（総合ルール 第4部 第14章 4-6）。
   *
   * 意味を持つのはスクエアにあるカードだけである。ダメージはリカバリーフェイズの始めに
   * 取り除かれる（同 第3部 第10章 1）ほか、「スクエアからスクエア」以外のゾーン移動をした
   * カードは新しいカードとして扱われる（同 第2部 第21章 1-4）ので、そこでも失われる。
   * 移動でスクエアからスクエアへ動いた場合は維持される。
   */
  readonly damage: number
}

/**
 * デュエルの進行中の状態すべて。ADR-0001 でいう「盤面」。
 *
 * すべての要素が読み取り専用で、盤面を変える関数は新しい盤面を返す。
 */
export interface DuelState {
  /**
   * バトルスペースの 9 つのスクエアそれぞれにあるカード。`BATTLE_SPACE` と同じ並び。
   *
   * スクエア 1 つにつき 1 枚ではなくカードの並びを持つのは、同じスクエアに複数のカードが
   * 置かれることがあるためである。同じプレイヤーのユニットが重なった場合や、ユニット以外の
   * カードが置かれた場合に、それらを捨札に置くのはルールエフェクトの仕事であって、置くこと
   * 自体は起こる（総合ルール 第4部 第14章 4-7、第2部 第21章 8-4）。並びの後ろが後から
   * 置かれたカードで、ルールエフェクトはこの前後を見る。
   */
  readonly squares: readonly (readonly CardInstance[])[]
  /**
   * プレイヤーごとに存在するゾーンの中身。
   *
   * 山札・捨札のように順番のあるゾーンでは、配列の先頭が「一番上」である
   * （総合ルール 第2部 第21章 2-2・5-2）。
   */
  readonly zones: Readonly<Record<Player, Readonly<Record<PlayerZone, readonly CardInstance[]>>>>
  /**
   * プレイヤーが受けているダメージの量（総合ルール 第3部 第9章 1）。
   *
   * カードが受けているダメージ（`CardInstance.damage`）と同じく蓄積する。合計 1000 以上に
   * なるとスマッシュ判定が発生し（同 第4部 第14章 4-12）、その回復ステップで 1000 の
   * 倍数の分だけ回復する（同 第3部 第18章 1）ため、1000 未満の端数はそこに残る。残った
   * ダメージはリカバリーフェイズの始めに取り除かれる（同 第10章 1）。
   */
  readonly damage: Readonly<Record<Player, number>>
  /**
   * 進行中のターンとフェイズ、そして優先権。
   *
   * カードの位置ではないがここに置いている。どちらのプレイヤーにも見せてよい公開情報
   * であり、視点ごとに射影した盤面（ADR-0004）にもそのまま載るためである。乱数列の続き
   * （`random`）は盤面が持つが送らない。送ると先の山札が読めてしまうからであって、
   * 「カードの位置ではないから」ではない。
   */
  readonly turn: Turn
  /**
   * バンクにある、解決を待っている能力（総合ルール 第2部 第21章 11-1）。
   *
   * 後から入った能力もすでにある能力と同列に扱われる（同 11-2）ため、並びに意味はない。
   * どれを解決するかは、積まれた順ではなく支配者で決まる（同 11-3）。
   */
  readonly bank: readonly BankedAbility[]
  /**
   * リゾルブゾーンにあるカード（総合ルール 第2部 第21章 12-1）。
   *
   * プレイされたストラテジー・超必殺ストラテジー！と、発動されたトラップが、解決されて
   * いる間だけここに置かれる。解決の最後にリゾルブゾーンにあるなら持ち主の捨札に置かれる
   * （同 12-3）が、解決の途中で効果によって別のゾーンへ動かされることもあるため、解決中の
   * 置き場所を盤面が持つ必要がある。
   *
   * 両方のプレイヤーが共有するゾーンなので、`zones` ではなくここに置いている。
   */
  readonly resolveZone: readonly CardInstance[]
  /**
   * 誘発したが、まだバンクに入っていない能力。
   *
   * 誘発した時点では何も起こらず、次にどちらかのプレイヤーが優先権を獲得する時に
   * まとめてバンクに入る（総合ルール 第4部 第7章 2・3）。その間の置き場所がここになる。
   */
  readonly triggered: readonly BankedAbility[]
  /**
   * カードや能力によって作成された、まだ誘発していない誘発型能力
   * （総合ルール 第4部 第3章 4）。
   *
   * どのカードにも書かれていない能力なので、スクエアにあるカードを走査しても見つからない
   * （`trigger.ts` の `triggeredOnSquares`）。盤面が直接持つ場所がここになる。
   */
  readonly createdAbilities: readonly CreatedAbility[]
  /**
   * カードや能力の解決が作った、期限まで続く継続効果（総合ルール 第4部 第12章 3）。
   *
   * 常在型能力の継続効果は盤面に書き込まず読むたびに集め直す（`continuous.ts`）が、解決が
   * 残すものは、作ったカードがすぐ捨札へ行くので集め直す元が無い。盤面が値として持つ。
   * 発生した順を保つ（同 第12章 5-4 の順序を扱う時に要る）。取り除くのは、期限が来た時
   * （リカバリーフェイズの始めの処理、`progress.ts`）と、対象が「スクエアからスクエア」以外の
   * ゾーン移動をした時（`moveToZoneWithoutTriggers` ほか）である。
   */
  readonly createdContinuousEffects: readonly CreatedContinuousEffect[]
  /**
   * スクエアにいるカードが、スクエアに置かれた順（総合ルール 第4部 第12章 5-5）。
   *
   * 常在型能力の継続効果は、能力を持つカードが必要なゾーンに置かれた時に発生する（同）。移動方向の
   * 変更のように発生した順に適用する種類（同 5-4）では、作成された継続効果の発生順
   * （`CreatedContinuousEffect.occurredAt`）と比べる値が要る。スクエアからスクエアへ動いても
   * 値は変化せず、スクエアを離れてゾーンへ動いたカードは、次に置かれた時の値を新しく持つ。
   *
   * 効果や画面には見せない。engine の中で継続効果の順序を決定するためだけに使う。
   */
  readonly squarePlacements: readonly SquarePlacement[]
  /**
   * リカバリーフェイズの手順（総合ルール 第3部 第10章 4・5）の途中経過。
   *
   * `turn` に持たせないのは、`turn` はそのまま通信に載る（`perspective.ts`）ためである。ここは
   * 進行の記録で、画面が読むものではない。リカバリーフェイズを出る時に初期値へ戻す
   * （`progress.ts` の `beginNextPhase`）。
   */
  readonly recovery: RecoveryProgress
  /**
   * 中央エリアのスクエアを指定してプレイされ、そのスクエアに置かれたユニット
   * （総合ルール 第4部 第14章 4-9・4-10）。
   *
   * 中央エリアに置かれたことではなく「中央エリアを指定してプレイされた」ことが条件なので、
   * 効果によって中央エリアに置かれたユニットと区別できるように、プレイした側が覚えておく
   * 必要がある。
   *
   * ここにあるのは、いずれかのスクエアにあるユニットだけである。対象になるのは
   * 「いずれかのスクエアに置かれていれば」（同 第3部 第16章 2-2）なので、スクエアを
   * 離れてゾーンへ動いた時点でここから落ちる（`moveToZoneWithoutTriggers`）。スクエアからスクエアへ
   * 動いただけなら残る。読む側は、まだスクエアにあるかどうかを確かめ直さなくてよい。
   */
  readonly playedIntoCenter: readonly CardId[]
  /**
   * このターンに移動したユニット（総合ルール 第3部 第8章 2-5。ADR-0068）。移動のたびに 1 件ずつ
   * 並ぶので、同じユニットが 2 回移動していれば 2 件ある。ターンが替わる時に空にする。
   *
   * 効果による配置は移動ではないので、ここには並ばない。スクエアを離れてゾーンへ動いたカードは
   * 新しいカードとして扱われる（同 第2部 第21章 1-4）ため、その時点でそのカードの分を取り除く
   * （`withoutEffectsCreatedOn`）。スクエアからスクエアへ動いただけなら残る。
   */
  readonly movedThisTurn: readonly CardId[]
  /**
   * トラップゾーンにあり、発動条件が満たされているカード（総合ルール 第2部 第20章 3-8）。
   *
   * 発動条件が満たされたこと（`trap.ts` の `checkIntrusion`・`checkAttack`・`checkSmash`）を
   * 持続する状態として持たせ、
   * 優先権をパスした時（`loseTrapRightOnPass`）や、そのカードがトラップゾーンを離れた時
   * （`detach`）に取り除く。
   *
   * 発動する権利そのものではない。権利は「優先権を得る時」に発生するもので、その時に
   * バトルまたはスマッシュ判定が発生していれば、それが終了するまで発生しない（同 3-8 の
   * ただし書き）。権利があるかどうかは、この並びと進行中のバトル・スマッシュ判定から
   * `trap.ts` の `trapRightsOf` が決める。
   *
   * 1 枚のトラップが何件でも持てる。満たされるたびに 1 件ずつ足す（ADR-0039）。
   */
  readonly trapConditionsMet: readonly TrapConditionMet[]
  /**
   * 「勇気」の起動条件が満たされているプレイヤーと、そのできごと
   * （総合ルール 第5部 第2章 2）。
   *
   * `trapConditionsMet` と同じく、満たされたことを持続する状態として持ち、優先権をパスした時
   * （`courage.ts` の `loseCourageRightOnPass`）に取り除く。置かれるたびに 1 件ずつ足し、
   * 件はきっかけごとに並ぶ（ADR-0039）。権利が発生している件だけを失う。
   *
   * 入れ物を分けているのは、紐づく先が違うためである。トラップの発動条件はトラップ
   * ゾーンにある 1 枚に紐づき、発動すればそのカードがゾーンを離れて消える。「勇気」の起動
   * 条件は手札を持つプレイヤーに紐づき、起動しても消えない。同一のイベントによって複数の
   * 勇気を起動できる（同 3）ためである。
   */
  readonly courageConditionsMet: readonly CourageConditionMet[]
  /**
   * 進行しているバトル（総合ルール 第3部 第11章）。発生していなければ空。
   *
   * バトルはルールエフェクトによって発生する特別な手順であり（同 1）、5 つのステップの間、
   * フェイズに代わって優先権のやりとりを受け持つ（同 3、第4章 4）。フェイズと違って
   * 起きていないこともあるので、`turn` とは別にここに持つ。
   *
   * 並びの最後が処理中のバトルで、その前にあるものは「待機中のバトル」である（同 2-1）。
   * バトル中にバトルが発生した場合、先に発生していたほうが待機中になり、後から発生した
   * ほうを先に処理する。`smashJudgments` と同じ形（同 第17章 2-2）。
   */
  readonly battles: readonly Battle[]
  /**
   * 発生しているスマッシュ判定（総合ルール 第3部 第17章）。発生していなければ空。
   *
   * バトルと同じく、ルールエフェクトによって発生し、バンクを使用しない特別な手順である
   * （同 1）。ステップの間、フェイズに代わって優先権のやりとりを受け持つ。
   *
   * 並びの最後が処理中のスマッシュ判定で、その前にあるものは「待機中のスマッシュ判定」で
   * ある（同 2-2）。スマッシュ判定中にスマッシュ判定が発生した場合、先に発生していたほうが
   * 待機中になり、後から発生したほうを先に処理する。判定の最中にスマッシュはできない
   * （ADR-0012）ので、これが起こる経路は判定の中で解決される効果が与えるダメージ——希望
   * （同 第19章 1）と、判定中の新しいバンクで解決される能力（同 第17章 2）——である。
   * 同 第20章 1 の【例】にある「相手に1000ダメージ！」の希望がその形にあたる。
   *
   * バトル中のスマッシュ判定（同 第11章 2-2）とスマッシュ判定中のバトル（同 第17章 2-1）も、
   * 同じく効果から起こりうる。効果はプレイヤーにダメージを与えられ（`effect.ts` の
   * `damagePlayer`）、ユニットをスクエアに置ける（同 `placeOnSquare`）ためである。
   *
   * バトルとスマッシュ判定のどちらが今処理中かは、それぞれの並びの最後どうしを
   * `Battle.startedAt` と `SmashJudgment.startedAt` で比べて決める（`progress.ts` の
   * `passPriority`）。
   */
  readonly smashJudgments: readonly SmashJudgment[]
  /**
   * 決まった勝敗（総合ルール 第3部 第3章）。まだ決まっていなければ `undefined`。
   *
   * 勝敗が決まったデュエルは即座に終了する（同 3）ので、これが `undefined` でなくなった
   * 後の盤面はもう動かない。
   */
  readonly result: DuelResult | undefined
  /**
   * ここまでに起きたできごと（ADR-0011、`log.ts`）。古いものから並ぶ。
   *
   * 盤面の一部として持つ。できごとを外へ知らせる口をエンジンに生やすことはできない
   * （ADR-0001）ので、積んでおいて盤面と同じ道で届ける。ルールの判断には使わない。
   * 読むのは射影（`perspective.ts`）だけで、ここを見て盤面が変わることは無い。
   *
   * できごとと一緒に、その時どちらのプレイヤーに何が見えていたかを持つ（`RecordedEvent`）。
   * 名指しを落とすのは射影のままだが、落とすかどうかは後から盤面を読み直しても分からない
   * （#129）。
   */
  readonly log: readonly RecordedEvent[]
  /**
   * 対戦の途中のシャッフルが使う、乱数列の続き（ADR-0042）。
   *
   * 盤面は持つが、送らない。 乱数列の続きは、これから先の山札の並びを決めるので、山札の並びと
   * 同じ種類の隠れた情報である。視点ごとに射影した盤面（ADR-0004）には載せない（`perspective.ts` の
   * `projectBoard`）。盤面の一部であるから、行動と答えの並びから対戦を作り直しても、選択のたびに
   * 行動を最初からやり直しても、同じ盤面から同じ並びが出る（ADR-0005・ADR-0008・ADR-0018）。
   *
   * 自己対戦や CPU が手を選ぶ乱数列（`setup.ts` の `DuelPreparation.random`）とは別の列で、
   * 準備で使った列から切り出して始める（`random.ts` の `splitRandom`）。
   */
  readonly random: Random
  /**
   * 1 つの手を適用する間に書き留めている、演出の切れ目の盤面（ADR-0081）。古いものから並ぶ。
   *
   * 切れ目は、フェイズの始めの自動の処理（リリース・ドロー・リカバリーのダメージの除去と継続効果の
   * 終了）を終えた時点である（`progress.ts` の `beginCurrentPhase`）。両者が初手を配られる前の盤面は、
   * 準備が別に返す（`setup.ts` の `DuelPreparation.beforeDealing`）。ここに並ぶ盤面は、それぞれ自分の
   * `phaseBreaks` を空にしたものである。
   *
   * 最後の盤面（これを持つ盤面そのもの）は並びに含まない。手の適用の間だけ持つ途中経過で、外へ返す盤面では
   * 空にする（`progress.ts` の `passPriority`、`legal-action.ts` の `applyLegalActionRecording`）。外へは、
   * 適用の結果とは別に返す（`protocol.ts` の `ActionProgress.phaseBreaks`）。切れ目の盤面を持つ盤面は、
   * 関数や能力の実体を含むので、同じ行動を打ち直した盤面どうしの比較に混ざると食い違う。ルールの判断には
   * 使わず、視点ごとに射影した盤面にも含めない。サーバが見る人ごとに落として送る。置き場にも書かない
   * （記録は行動と答えだけで、打ち直せば同じ並びになる）。
   */
  readonly phaseBreaks: readonly DuelState[]
  /**
   * 1 つの手を適用する間に書き留めている、フェイズの中で起きたことの途中の盤面（ADR-0081）。古いものから並ぶ。
   *
   * 書き留めるのは、スマッシュで受けたダメージ・効果の解決の始まり・盤面が変化した命令・バトルダメージの応酬・
   * ルールエフェクトによる捨札・スマッシュ判定の各ステップを、それぞれ反映し終えた時点である（`withEventBreak` を
   * 呼ぶ所）。並ぶ盤面のログの件数は、重複せず必ず増える。サーバがどこまで送ったかをログの件数で判定するためである。
   *
   * `phaseBreaks` と同じく、手の適用の間だけ持つ途中経過で、公開している関数が返す盤面では空にする。
   * `phaseBreaks` に混ぜないのは、画面が `phaseBreaks` を見出し 1 つにつき 1 つ並ぶ前提で使っているためである。
   */
  readonly eventBreaks: readonly DuelState[]
}

/** 書き留める盤面。途中の盤面の並びを持たない。 */
function boardAtBreak(state: DuelState): DuelState {
  return { ...state, phaseBreaks: [], eventBreaks: [] }
}

/** いまの盤面を、フェイズの切れ目として書き留める（`DuelState.phaseBreaks`）。 */
export function withPhaseBreak(state: DuelState): DuelState {
  return { ...state, phaseBreaks: [...state.phaseBreaks, boardAtBreak(state)] }
}

/** いまの盤面を、フェイズの中の途中の盤面として書き留める（`DuelState.eventBreaks`）。 */
export function withEventBreak(state: DuelState): DuelState {
  return { ...state, eventBreaks: [...state.eventBreaks, boardAtBreak(state)] }
}

/** 公開している関数が返す盤面。書き留めた途中の盤面が無ければ、同じ盤面を返す。 */
export function withoutEventBreaks(state: DuelState): DuelState {
  return state.eventBreaks.length === 0 ? state : { ...state, eventBreaks: [] }
}

/**
 * デュエルの勝敗（総合ルール 第3部 第3章）。
 *
 * 勝敗は、敗北したプレイヤーではなく勝利したプレイヤーで表す。敗北の条件を満たしたプレイヤーが
 * 敗北し、相手が勝利する（同 1・2）という形しかなく、両方が同時に敗北した場合は引き分けに
 * なる（同 4）ためである。
 *
 * `defeats` は、敗北の理由である（ADR-0082）。敗北したプレイヤーごとに 1 つあり、引き分けでは
 * 2 人分になる。並びは先攻・後攻の順。
 */
export type DuelResult =
  | { readonly kind: '勝利'; readonly winner: Player; readonly defeats: readonly Defeat[] }
  | { readonly kind: '引き分け'; readonly defeats: readonly Defeat[] }

/**
 * 敗北の条件。`スマッシュ` はスマッシュが 7 枚以上になったこと（総合ルール 第3部 第3章 1、
 * 第4部 第14章 4-1）、`山札` は山札にあるカードが 0 枚以下になったこと（同 第3部 第3章 2、
 * 第4部 第14章 4-2）を指す。
 */
export type DefeatCondition = 'スマッシュ' | '山札'

/**
 * 敗北したプレイヤー 1 人と、そのプレイヤーが敗北した時に満たしていた条件。
 *
 * `conditions` は 1 つ以上あり、2 つとも満たした場合は `スマッシュ`・`山札` の順に並ぶ。
 */
export type Defeat = {
  readonly player: Player
  readonly conditions: readonly DefeatCondition[]
}

/**
 * そのデュエルが終了しているか（総合ルール 第3部 第3章 3）。
 *
 * 勝敗が決まった場合や引き分けになった場合、そのデュエルは即座に終了する。そこから先は
 * ルールエフェクトも優先権も発生せず、どの行動も行えない。「終わったなら何も起こらない」と
 * いう同じ判定を各所で書かずに済むように、ここに 1 つ置く。
 */
export function hasEnded(state: DuelState): boolean {
  return state.result !== undefined
}

/**
 * 誘発した誘発型能力 1 つ。
 *
 * カードではなく能力がバンクに入る（総合ルール 第2部 第21章 11-1）ため、`CardInstance`
 * とは別に持つ。同じカードの同じ能力が誘発イベントを満たすたびに 1 つずつでき
 * （同 第4部 第7章 6）、解決の最後にバンクから取り除かれて消滅する（同 第8章 2-7）。
 *
 * 誘発してからバンクに入るまでの間も、バンクにある間も、同じ形で持つ。どちらであるかは
 * 盤面のどちらの並びにいるかで決まる。
 */
/**
 * 盤面が持っている、作成された誘発型能力 1 つ（総合ルール 第4部 第3章 4）。
 *
 * まだ誘発していない。誘発すると `CreatedAbilityInstance` になってバンクへ向かう。特別に規定された
 * 期限が無ければ次に 1 度だけ誘発する（同 4）ので、誘発と同時にここから取り除けばそれが守られる。
 * 期限を持つ能力（ADR-0065）は、誘発しても取り除かず、期限が終了するまで何度でも誘発する。
 *
 * `TriggeredInstance` と違って発生源のカードを持たない。作った効果はすでに解決を終えて
 * いて、作ったカードもたいていは捨札にある。支配者は作った効果の支配者を写して持つ。
 */
export interface CreatedAbility {
  readonly ability: CreatedTriggeredAbility
  /** 能力の支配者。作った効果の支配者である（総合ルール 第4部 第7章 1）。 */
  readonly controller: Player
  /**
   * 影響を与える特定のカード（総合ルール 第4部 第3章 4-1）。対象を持たない能力（ADR-0065）は無い。
   *
   * 作られた後、誘発イベントが満たされる前に、このカードが「スクエアからスクエア」以外の
   * ゾーン移動をした場合、この能力は消滅する（同 4-1）。取り除くのは `duel.ts` の
   * `moveToZoneWithoutTriggers` と `moveToSquare` である。
   */
  readonly affecting: CardId | undefined
  /**
   * この能力を作成したカード（作成した効果の発生源。ADR-0063）。発生源を持たない効果が作成した
   * 場合は無い。作成された誘発型能力の効果が、さらに能力を作成した場合も無い（その効果は発生源を
   * 持たないため。決定していない、ADR-0063 の未決定事項）。
   *
   * ログと一覧に、誰の能力かを表示するためだけに持つ。効果を実行する時に効果へ渡す発生源
   * （`EffectContext.source`）には入れない。入れると、効果の中で「このカード」を参照する処理の
   * 動きが変化しうる。
   */
  readonly createdBy: CardId | undefined
  /**
   * この能力が作成されたターンの番号。
   *
   * 「ターンの終わり」の能力（誰のターンとも書かれていないもの）は、作成されたターンの終わりに
   * だけ誘発する（ADR-0058）ので、どのターンかを覚えておく。期限を持つ能力は、期限の終了を決定する
   * ために参照する（ADR-0065）。ほかの能力は読まない。通信には含めない（`perspective.ts` の
   * `VisibleCreatedAbility`）。
   */
  readonly createdIn: number
}

/**
 * 盤面が持っている、作成された継続効果 1 件（総合ルール 第4部 第12章 3）。
 *
 * 「どのカードに・何を・いつまで・誰の効果か」を値で持つ。対象は必ずカードを名指しする。
 * 盤面を見て対象を決め直す形は持たない——値は解決の時に 1 度だけ決まり（同 3-3）、発生した
 * 時点で影響を受けなかったカードには影響しない（同 3-2）ので、名指しと値で持てば、書く側が
 * 気をつけなくてもそれが守られる。
 */
export interface CreatedContinuousEffect {
  /** 影響を受けるカード。 */
  readonly target: CardId
  readonly change: ContinuousChange
  readonly until: Duration
  /** 効果の支配者。作った効果の支配者である（同 第4部 第7章 1）。 */
  readonly controller: Player
  /** 作成されたターンの番号。期限の終了を決定するために参照する（`durationEnds`、ADR-0065）。 */
  readonly createdIn: number
  /**
   * 継続効果が発生した順（総合ルール 第4部 第12章 5-4・5-5）。`DuelState.squarePlacements` の値と
   * 比べる。解決が作成した効果は必ず持つ。省けるのは、盤面を直接組み立てる場合のためで、その効果は
   * どの配置よりも前に発生したものとして扱う。
   */
  readonly occurredAt?: number
}

/** スクエアに置かれた順の 1 件（`DuelState.squarePlacements`）。 */
export interface SquarePlacement {
  readonly card: CardId
  readonly occurredAt: number
}

/** 次に発生するもの（配置・作成された継続効果）が持つ順の値。いまある値のどれよりも大きい。 */
export function nextOccurrence(state: DuelState): number {
  return (
    1 +
    Math.max(
      0,
      ...state.squarePlacements.map((placement) => placement.occurredAt),
      ...state.createdContinuousEffects.map((effect) => effect.occurredAt ?? 0),
    )
  )
}

/**
 * リカバリーフェイズの手順の途中経過（`DuelState.recovery`）。
 *
 * 4 は、1〜3 の間に誘発イベントかルールエフェクトが発生していたら、1 からやり直すと決めている。
 * 5 は、「リカバリーフェイズの始め」と「ターンの終わり」の能力は、そのターン中に 1 度だけ誘発
 * すると決めている。やり直しが終わるのは、この 2 つが揃っているからである。
 */
export interface RecoveryProgress {
  /**
   * 1〜3 の間に、能力が実際に誘発したか、ルールエフェクトが発生したか。
   * `priority.ts` の `settleBeforePriority` が立て、やり直す時に倒す。
   */
  readonly occurred: boolean
  /** すでにやり直しの回か。やり直しの回では、3 で誘発する能力が無ければ放棄を挟まない。 */
  readonly repeated: boolean
  /** このターンにすでに誘発した、1 度だけ誘発する能力（`trigger.ts`）。 */
  readonly triggered: readonly TriggeredOnce[]
}

/**
 * そのターンにすでに誘発した、1 度だけ誘発する能力 1 つ。カードに書かれた能力を、発生源の
 * カードと能力そのもので指す（`DuelState` は保存されず、入力から作り直される。ADR-0018）。
 */
export interface TriggeredOnce {
  readonly source: CardId
  readonly ability: TriggeredAbility
}

/**
 * 誘発した、作成された誘発型能力 1 つ。
 *
 * `TriggeredInstance` と同じく、誘発してからバンクに入るまでの間も、バンクにある間も同じ形で
 * 持つ。違うのは、発生源のカードを持たないことと、影響を与える対象を誘発した時点のまま
 * 写して持つことである。
 *
 * 対象がどこにあるかで 2 つに分かれる（ADR-0057）。見分けるのは `ability.place` で、
 * 述語 `isInDiscardPile` を通して絞り込む。
 */
export type CreatedAbilityInstance = CreatedOnSquareInstance | CreatedInDiscardPileInstance | CreatedUntargetedInstance

interface CreatedAbilityInstanceBase {
  readonly controller: Player
  /**
   * 発生源のカードを持たない、ということを型に書いたもの。値は常に無い。
   *
   * こう書いておくと、バンクの中身を種類で分けずに `source` を読めて、返るのは `undefined`
   * になる。「発生源のカードがあるとは限らない」という事実がそのまま型に出る。
   */
  readonly source?: undefined
  /**
   * この能力を作成したカード（`CreatedAbility.createdBy`）。`source` と違い、ログと一覧に名前を
   * 表示するためだけに持つ。効果を実行する時に効果へ渡す発生源にはならない（ADR-0063）。
   */
  readonly createdBy: CardId | undefined
}

/** 対象がスクエアにいるユニットである、誘発した作成された誘発型能力。 */
export interface CreatedOnSquareInstance extends CreatedAbilityInstanceBase {
  readonly ability: CreatedOnSquareAbility
  /**
   * 誘発した時点の対象。解決する時に効果へ手渡される（`effect.ts` の `CreatedAbilityEffect`）。
   *
   * 誘発してから解決するまでの間に対象がスクエアを離れることはありうる。その場合、対象への
   * 命令が実行されないだけである（総合ルール 第1部 第1章 3）。消滅する（同 第4部 第3章 4-1）
   * のは誘発するまでの間だけなので、誘発した後は残る。
   */
  readonly affected: UnitOnSquare
}

/** 対象が捨札にあるカードである、誘発した作成された誘発型能力。 */
export interface CreatedInDiscardPileInstance extends CreatedAbilityInstanceBase {
  readonly ability: CreatedInDiscardPileAbility
  /**
   * 誘発した時点の対象。解決する時に効果へ手渡される（`effect.ts` の
   * `CreatedDiscardAbilityEffect`）。誘発した後に捨札を離れていても、対象への命令が実行
   * されないだけである。
   */
  readonly affected: CardInDiscardPile
}

/** 対象を持たない、誘発した作成された誘発型能力（ADR-0065）。誘発した時点の対象が無い。 */
export interface CreatedUntargetedInstance extends CreatedAbilityInstanceBase {
  readonly ability: CreatedUntargetedAbility
}

/** その作成された誘発型能力が、対象を持たないものか。 */
export function isUntargeted(instance: CreatedAbilityInstance): instance is CreatedUntargetedInstance {
  return instance.ability.place === 'なし'
}

/** その作成された誘発型能力が、捨札のカードを対象にするものか。 */
export function isInDiscardPile(instance: CreatedAbilityInstance): instance is CreatedInDiscardPileInstance {
  return instance.ability.place === '捨札'
}

/**
 * 誘発して、バンクへ向かう能力 1 つ。
 *
 * カードに書かれている誘発型能力（`TriggeredInstance`）と、作成された誘発型能力
 * （`CreatedAbilityInstance`）の 2 つがある。どちらもバンクに入って解決される
 * （総合ルール 第2部 第21章 11-1）ので、盤面は 1 つの並びで持つ。見分けるのは
 * `ability.kind` である。
 */
export type BankedAbility = TriggeredInstance | CreatedAbilityInstance

export interface TriggeredInstance {
  readonly ability: TriggeredAbility
  /** 発生源のカード。 */
  readonly source: CardId
  /**
   * 能力の支配者。発生源の支配者である（総合ルール 第4部 第7章 1）。
   *
   * バンクにある能力の支配者は、その能力が誘発した時に発生源を支配していたプレイヤーで
   * ある（同 第2部 第1章 5-1）ため、誘発した時点の支配者を写して持つ。発生源がスクエアを
   * 離れても能力は残るので、解決する時に発生源から引き直すことはできない。
   */
  readonly controller: Player
  /**
   * 誘発した時点の発生源。効果が「自分の位置」を見るために使う（`resolve.ts` の `duelView`）。
   *
   * 解決する時にはまず盤面から引き直し、発生源がスクエアを離れていた場合にだけこれを
   * 使う。ゾーン移動をしていた場合は移動する直前の情報を使用する（総合ルール 第4部
   * 第8章 2-5）という規定にあたる。
   *
   * 厳密には「移動する直前」ではなく「誘発した時点」を写している。両者が食い違うのは、
   * 誘発してからスクエアからスクエアへ移動し、そのうえでスクエアを離れた場合だけである。
   * その並びが起こせるようになった時に、移動の側で写し直す。
   *
   * `source` と `controller` を別に持っているのは、バンクからどれを解決するかを選ぶ側
   * （`bank.ts`）が位置を必要としないためである。
   *
   * 「このカードが捨札に置かれた時」の能力では持たない。置かれるカードはスクエアの外から
   * 置かれることがあり、その場合は位置が無い。かわりに `placed` を持つ。
   */
  readonly self?: UnitOnSquare
  /**
   * 「このカードが捨札に置かれた時」の能力で、捨札に置かれたそのカード（ADR-0059）。
   *
   * 効果へ第 2 引数として手渡される（`effect.ts` の `OwnDiscardEffect`）。誘発した時点で
   * 置かれていたものを保持する。ほかの誘発イベントの能力は持たない。
   */
  readonly placed?: CardInDiscardPile
  /**
   * 「ユニットが攻撃した時」と「このカードが参加したバトルの始め」の能力で、誘発した時点の
   * きっかけ（ADR-0088）。
   *
   * 効果へ第 2 引数として手渡される（`effect.ts` の `UnitAttackEffect`・`JoinedBattleEffect`）。
   * ほかの誘発イベントの能力は持たない。
   */
  readonly occasion?: BattleOccasion
}

/**
 * 発動条件が満たされているトラップ 1 枚と、そのきっかけ
 * （総合ルール 第2部 第20章 3-8・3-8-a・3-8-b）。
 *
 * `TriggeredInstance` が誘発した時点の事情を写して持つのと同じ形である。どちらも、
 * 解決される時には盤面から引き直せないことを持つ。
 */
export interface TrapConditionMet {
  readonly trap: CardId
  /** 発動条件を満たしたできごと。発動した効果に渡される（`play.ts` の `activateTrap`）。 */
  readonly occasion: TrapOccasion
  /**
   * 満たされた時の `DuelState.log` の長さ。
   *
   * バトルとスマッシュ判定が始まった時の長さ（`Battle.startedAt`・`SmashJudgment.startedAt`）と
   * 比べて、この条件が満たされた後に発生した手順かどうかを決める（`priority.ts` の
   * `deferringRights`）ためだけに持つ。ログは単調に伸び、手順が始まる時には必ずその見出しが
   * 積まれるので、先に始まっていた手順の `startedAt` はここより小さく、後から始まった手順の
   * `startedAt` はここ以上になる。ルールの判断にしか使わないので通信には載せない。
   */
  readonly metAt: number
}

/**
 * 「勇気」の起動条件が満たされていること（総合ルール 第5部 第2章 2）。
 *
 * 起動条件は 2 つの部分からできている。「相手のユニットが味方エリアか中央エリアに置かれた時」
 * というできごとと、「このカードと同じ色のカードがあなたのエネルギーゾーンにあり、かつこの
 * カードのレベルと同じかそれ以上の枚数のカードがあなたのエネルギーゾーンにあるならば」という
 * エネルギーの条件である。どちらも、できごとが起きたその瞬間に判定される。
 *
 * トラップとは形が違う。あちらは発動条件（同 第2部 第20章 3-6）とレベルの充足・コストの支払い
 * （同 3-9・3-10）が別の条文に分かれているので、後者は発動しようとする時に見る。「勇気」は
 * エネルギーの条件が起動条件の中にあり、権利を失うのは優先権をパスした時だけである。
 */
export interface CourageConditionMet {
  /** 起動する権利を得るプレイヤー。置いた側から見た相手にあたる。 */
  readonly player: Player
  /**
   * その時点でエネルギーの条件を満たしていた、手札にある「勇気」を持つカード。
   *
   * エネルギーの条件は「このカード」の色とレベルを見るので、カードごとに答えが変わる。
   * だからカードの並びで持つ。この後にエネルギーが減っても、ここに入っているカードは
   * 起動できる。権利を失うのは優先権をパスした時だけだからである（同 第5部 第2章 2）。
   *
   * 逆に、この後に引いた「勇気」は起動できない。そのカードについて起動条件が満たされた
   * ことが無いためである。
   */
  readonly satisfied: readonly CardId[]
  /**
   * そのプレイヤーの味方エリアか中央エリアに置かれた、相手のユニット。
   *
   * 置かれたその瞬間のデータを写して持つ。`IntrusionOccasion.invader` と同じ理由で、起動
   * するまでにそのユニットがスクエアを離れていても、後から盤面を見てどれだったのかを
   * 見分ける手立てが無いためである。効果はこのユニットにダメージを与える（同 2）。
   */
  readonly placed: UnitOnSquare
  /** 満たされた時の `DuelState.log` の長さ。`TrapConditionMet.metAt` と同じ。 */
  readonly metAt: number
}

interface InstanceSpec {
  readonly id: CardId
  readonly card: Card
  readonly owner: Player
  /** 省略した場合は持ち主が支配する。 */
  readonly controller?: Player
  /** 省略した場合はリリース状態。カードは通常リリース状態で置かれる（総合ルール 第2部 第21章 6-3・7-3・9-3）。 */
  readonly orientation?: Orientation
}

/** カードをデュエルに持ち込む。 */
export function instantiate(spec: InstanceSpec): CardInstance {
  return {
    id: spec.id,
    card: spec.card,
    owner: spec.owner,
    controller: spec.controller ?? spec.owner,
    orientation: spec.orientation ?? 'リリース',
    damage: 0,
  }
}

/** リカバリーフェイズに入る前の、手順の途中経過。 */
export const INITIAL_RECOVERY: RecoveryProgress = { occurred: false, repeated: false, triggered: [] }

/**
 * カードが 1 枚も置かれていない、デュエルの最初のターンの盤面。
 *
 * デッキを山札にして初手を引くところまでは、デュエルの準備の仕事なのでここではやらない。
 */
export function emptyDuelState(): DuelState {
  return {
    squares: BATTLE_SPACE.map(() => []),
    zones: { 先攻: emptyZones(), 後攻: emptyZones() },
    damage: { 先攻: 0, 後攻: 0 },
    turn: firstTurn(),
    bank: [],
    resolveZone: [],
    triggered: [],
    createdAbilities: [],
    createdContinuousEffects: [],
    squarePlacements: [],
    recovery: INITIAL_RECOVERY,
    playedIntoCenter: [],
    movedThisTurn: [],
    trapConditionsMet: [],
    courageConditionsMet: [],
    battles: [],
    smashJudgments: [],
    result: undefined,
    log: [],
    // 準備を通さずに組む盤面（テスト用）でも、途中のシャッフルが毎回同じ並びになるように固定する。
    random: randomFromSeed(0),
    phaseBreaks: [],
    eventBreaks: [],
  }
}

// ゾーンを 1 つずつ書いているのは、`PlayerZone` に足したゾーンを埋め忘れたら
// 型検査で落とすため。
function emptyZones(): Record<PlayerZone, readonly CardInstance[]> {
  return {
    山札: [],
    プランゾーン: [],
    手札: [],
    捨札: [],
    エネルギーゾーン: [],
    スマッシュゾーン: [],
    トラップゾーン: [],
    リムーブゾーン: [],
    パートナーゾーン: [],
  }
}

/** そのスクエアにあるカード。後から置かれたものほど後ろにある。 */
export function cardsOn(state: DuelState, square: Square): readonly CardInstance[] {
  return state.squares[indexOfSquare(square)] ?? []
}

/** そのプレイヤーのそのゾーンにあるカード。先頭が「一番上」。 */
export function cardsIn(state: DuelState, player: Player, zone: PlayerZone): readonly CardInstance[] {
  return state.zones[player][zone]
}

/**
 * そのプレイヤーのスマッシュ（総合ルール 第2部 第21章 7-2）。
 *
 * スマッシュゾーンにある「裏向きの」カードだけがスマッシュである。希望ステップで表向きに
 * 置かれているカードはスマッシュではない（同 第3部 第19章 1）ので、7 枚以上で敗北する
 * ルールエフェクト（同 第4部 第14章 4-1）はこれを数える。
 *
 * ここに置くのは、効果に盤面を見せる `view.ts` が読むためである。`smash.ts` に置くと、
 * `view.ts` から `smash.ts`、`resolve.ts` を経て `view.ts` へ戻る import の輪ができる。
 * `smash.ts` からも同じ名前で使える（再公開している）。
 */
export function smashesOf(state: DuelState, player: Player): readonly CardInstance[] {
  const faceUp = state.smashJudgments.map((judgment) => judgment.faceUp)
  return cardsIn(state, player, 'スマッシュゾーン').filter((card) => !faceUp.includes(card.id))
}

/**
 * カードをスクエアに置く。
 *
 * プレイされたユニットがスクエアに置かれることは「登場」と呼ばれ（総合ルール 第2部
 * 第20章 1-4-a）、効果によって置かれる場合と区別される。この関数は置くことそのものだけを
 * 行い、登場かどうかは呼ぶ側が決める。
 */
export function putOnSquare(state: DuelState, square: Square, card: CardInstance): DuelState {
  const index = indexOfSquare(square)
  // スクエアからスクエアへの移動は、すでに値を持っているので、置かれた順を変更しない。
  const squarePlacements = state.squarePlacements.some((placement) => placement.card === card.id)
    ? state.squarePlacements
    : [...state.squarePlacements, { card: card.id, occurredAt: nextOccurrence(state) }]
  return {
    ...state,
    squares: state.squares.map((cards, i) => (i === index ? [...cards, card] : cards)),
    squarePlacements,
  }
}

/** そのプレイヤーのそのゾーンにあるそのカード。そこになければ `undefined`。 */
export function findInZone(
  state: DuelState,
  player: Player,
  zone: PlayerZone,
  id: CardId,
): CardInstance | undefined {
  return cardsIn(state, player, zone).find((card) => card.id === id)
}

/** リゾルブゾーンにあるカード（総合ルール 第2部 第21章 12-1）。 */
export function cardsInResolveZone(state: DuelState): readonly CardInstance[] {
  return state.resolveZone
}

/**
 * そのカードが盤面のどこにあっても、その 1 枚。どこにも無ければ `undefined`。
 *
 * カードが同時に 2 か所にあることはないので、見つかったところで返してよい。どこにあるかは
 * 返さない。場所まで要るのは取り除く時（`detach`）だけで、そちらは自分で探す。
 *
 * これが見つけたカードを、そのまま誰かに見せてはならない。見えてよいかを決めるのは射影
 * （`perspective.ts`）ひとつである（ADR-0004）。
 */
export function findAnywhere(state: DuelState, id: CardId): CardInstance | undefined {
  const onSquare = findOnSquares(state, id)
  if (onSquare !== undefined) return onSquare

  const resolving = state.resolveZone.find((card) => card.id === id)
  if (resolving !== undefined) return resolving

  for (const player of PLAYERS) {
    for (const zone of PLAYER_ZONES) {
      const found = findInZone(state, player, zone, id)
      if (found !== undefined) return found
    }
  }
  return undefined
}

/** ゾーンへ置く前にカードがあった場所（ログに残す。ADR-0076）。 */
export interface MovedFrom {
  /** スクエアにいたなら「スクエア」。どのスクエアかは言わない。 */
  readonly zone: PlayerZone | 'スクエア'
  /** そのゾーンのプレイヤー。スクエアなら、カードの持ち主。 */
  readonly player: Player
}

/**
 * そのカードが今ある場所。リゾルブゾーンや、どこにも無ければ `undefined`。
 * 動かす前に呼んで、ログに「どこから動かしたか」を残すために使う。
 */
export function locateAnywhere(state: DuelState, id: CardId): MovedFrom | undefined {
  const onSquare = findOnSquares(state, id)
  if (onSquare !== undefined) return { zone: 'スクエア', player: onSquare.owner }

  for (const player of PLAYERS) {
    for (const zone of PLAYER_ZONES) {
      if (findInZone(state, player, zone, id) !== undefined) return { zone, player }
    }
  }
  return undefined
}

/**
 * カードをいまある場所から取り除いて、持ち主のゾーンの 1 番上に置く。どこにもなければ
 * 盤面はそのまま。
 *
 * 持ち主以外のゾーンには動かせない。持ち主以外のゾーンに動かされる場合、代わりに持ち主の
 * 該当するゾーンに動かされる（総合ルール 第2部 第21章 1-2）ためである。
 *
 * 動いたカードの支配者は持ち主に戻る。「スクエアからスクエア」以外のゾーン移動をした
 * カードは新しいカードとして扱われ、以前のゾーンに関連した効果は失われる（同 1-4）ため、
 * 支配者を移し替えていた効果もそこで切れる。
 *
 * 置かれる向きは、指定しなければリリース状態になる。エネルギーゾーン・スマッシュゾーン・
 * トラップゾーンのいずれも、カードは通常リリース状態で置かれる（同 6-3・7-3・9-3）。
 * 「フリーズして置く」効果はこれを変えるので、向きを指定して呼ぶ。
 *
 * 受けていたダメージも失われる。新しいカードとして扱われる（同 1-4）以上、以前のゾーンで
 * 与えられていたダメージは残らない。
 *
 * 置く位置は、指定しなければそのゾーンの 1 番上になる。山札の 1 番下に戻す効果はこれを
 * 変えるので、位置を指定して呼ぶ。山札・プランゾーン・捨札にあるカードの順番は効果か
 * ルールによらなければ並べ替えられない（同 1-3）ので、位置は置く側が決める。
 *
 * 山札の 1 番上に置く場合、そのプレイヤーにプランがあれば先に裏向きにする（同 3-4）。
 * プランゾーンにあるカードは同時に山札の 1 番上のカードでもある（同 3-1）ため、裏向きに
 * しないまま上に別のカードを置くと、山札の 1 番上が 2 枚あることになってしまう。
 */
export function moveToZoneWithoutTriggers(
  state: DuelState,
  id: CardId,
  zone: PlayerZone,
  orientation: Orientation = 'リリース',
  position: LibraryPosition = '1番上',
): DuelState {
  const detached = detach(state, id)
  if (detached === undefined) return state

  const { card } = detached
  // 行き先がスクエアではないので、これは必ず「スクエアからスクエア」以外のゾーン移動である。
  const vanished = withoutPlayedIntoCenter(withoutEffectsCreatedOn(detached.state, id), id)
  const flipped = zone === '山札' && position === '1番上' ? faceDownPlan(vanished, card.owner) : vanished

  const moved: CardInstance = { ...card, controller: card.owner, orientation, damage: 0 }
  const rest = cardsIn(flipped, card.owner, zone)
  return putInZone(flipped, card.owner, zone, position === '1番上' ? [moved, ...rest] : [...rest, moved])
}

/** ゾーンの中で置く位置。順番に意味があるのは山札・プランゾーン・捨札だけである。 */
export type LibraryPosition = '1番上' | '1番下'

/**
 * プランを裏向きにする（総合ルール 第2部 第21章 3-4）。プランが無ければ盤面はそのまま。
 *
 * 山札の 1 番上のカードが表向きの場合にそれをプランゾーンと呼ぶ（同 3-1）ので、裏向きに
 * することはプランゾーンから山札へ移すことにあたる。表向きかどうかを盤面が別に持って
 * いないのは、それが置かれている場所から決まるためである（`play.ts` 参照）。
 */
export function faceDownPlan(state: DuelState, player: Player): DuelState {
  const [plan] = cardsIn(state, player, 'プランゾーン')
  if (plan === undefined) return state

  // 山札へ移すので、ほかのゾーン移動と同じく `moveToZoneWithoutTriggers` を通す（そのカードあての作成された
  // 継続効果を取り除くため）。`moveToZoneWithoutTriggers` は山札の 1 番上に置く時にもう一度これを呼ぶが、
  // その時にはプランがもう無いので、そこで終わる。
  return moveToZoneWithoutTriggers(state, plan.id, '山札', plan.orientation)
}

/**
 * カードをいまある場所から取り除いてリゾルブゾーンに置く（総合ルール 第4部 第8章 2-1）。
 * どこにもなければ盤面はそのまま。
 *
 * リゾルブゾーンは両方のプレイヤーが共有するゾーンなので、持ち主のゾーンに置き換える
 * 規定（同 第2部 第21章 1-2）は働かない。支配者は、そのカードをプレイまたは発動した
 * プレイヤーのまま変わらない。
 */
export function moveToResolveZone(state: DuelState, id: CardId): DuelState {
  const detached = detach(state, id)
  if (detached === undefined) return state

  const vanished = withoutEffectsCreatedOn(detached.state, id)
  return { ...vanished, resolveZone: [...vanished.resolveZone, detached.card] }
}

/**
 * カードをいまある場所から取り除いてスクエアに置く。どこにもなければ盤面はそのまま。
 *
 * スクエアに置かれる時、支配者と向きはその場で決まる。プレイされたユニットならプレイした
 * プレイヤーの支配下でフリーズ状態（総合ルール 第2部 第20章 1-4、第21章 8-3）になる。
 * 置くことそのものだけを行い、それが登場かどうかは呼ぶ側が決める（同 第20章 1-4-a）。
 *
 * 受けているダメージはそのまま持って動く。「スクエアからスクエア」のゾーン移動をしても
 * そのカードは新しいカードにならない（同 第21章 1-4）ためである。
 *
 * 同じ理由で、そのカードに影響を与える作成された誘発型能力も、スクエアから来た場合には
 * 消滅しない（同 第4部 第3章 4-1）。このスクエアへの移動だけが、消滅しないゾーン移動で
 * ある。
 */
export function moveToSquare(
  state: DuelState,
  id: CardId,
  square: Square,
  placement: { readonly controller: Player; readonly orientation: Orientation },
): DuelState {
  const fromSquare = findOnSquares(state, id) !== undefined
  const detached = detach(state, id)
  if (detached === undefined) return state

  const vanished = fromSquare ? detached.state : withoutEffectsCreatedOn(detached.state, id)
  return putOnSquare(vanished, square, { ...detached.card, ...placement })
}

/**
 * スクエアにいる 2 枚を、同時に、互いがいたスクエアに置き直す。支配者も向きも、そのまま持っていく
 * （ADR-0088）。どちらかがスクエアにいない、または 2 枚が同じスクエアにいる場合は、盤面はそのまま。
 *
 * 置く操作を 2 回続けない。途中で 2 枚が同じスクエアに重なった盤面ができ、演出に表示されてしまう
 * ためである。「スクエアからスクエア」のゾーン移動なので、受けているダメージや、そのカードに影響を
 * 与える効果は残る（`moveToSquare` と同じ、総合ルール 第2部 第21章 1-4）。
 */
export function swapOnSquares(state: DuelState, first: CardId, second: CardId): DuelState {
  const a = locateOnSquares(state, first)
  const b = locateOnSquares(state, second)
  if (a === undefined || b === undefined) return state

  const from = indexOfSquare(a.square)
  const to = indexOfSquare(b.square)
  if (from === to) return state

  return {
    ...state,
    squares: state.squares.map((cards, index) => {
      if (index === from) return [...cards.filter((each) => each !== a.instance), b.instance]
      if (index === to) return [...cards.filter((each) => each !== b.instance), a.instance]
      return cards
    }),
  }
}

/**
 * カードをいまある場所から取り除く。どのゾーンにもスクエアにもなければ `undefined`。
 *
 * カードが同時に 2 か所にあることはないので、見つかったところから取り除けばよい。
 *
 * トラップゾーンを離れる経路はすべてここを通るので、`trapConditionsMet` に残っていれば
 * ここで一緒に取り除く（総合ルール 第2部 第20章 3-8 の発動条件は、そのカードがトラップ
 * ゾーンにあってこそ意味を持つ）。トラップゾーン以外のカードの id が `trapConditionsMet`
 * にあることは無いので、無条件に取り除いてよい。
 */
function detach(state: DuelState, id: CardId): { readonly state: DuelState; readonly card: CardInstance } | undefined {
  const onSquare = findOnSquares(state, id)
  if (onSquare !== undefined) {
    return {
      state: withoutTrapCondition(
        {
          ...state,
          squares: state.squares.map((cards) => cards.filter((each) => each !== onSquare)),
        },
        id,
      ),
      card: onSquare,
    }
  }

  const resolving = state.resolveZone.find((card) => card.id === id)
  if (resolving !== undefined) {
    return {
      state: withoutTrapCondition(
        { ...state, resolveZone: state.resolveZone.filter((card) => card !== resolving) },
        id,
      ),
      card: resolving,
    }
  }

  for (const player of PLAYERS) {
    for (const zone of PLAYER_ZONES) {
      const cards = cardsIn(state, player, zone)
      const found = cards.find((card) => card.id === id)
      if (found !== undefined) {
        return {
          state: withoutTrapCondition(putInZone(state, player, zone, cards.filter((card) => card !== found)), id),
          card: found,
        }
      }
    }
  }
  return undefined
}

/**
 * そのカードに影響を与える、作成された誘発型能力を消滅させ（総合ルール 第4部 第3章 4-1）、
 * そのカードあての作成された継続効果を取り除く（同 第12章。ADR-0036）。このターンに移動した
 * 記録も取り除く（ADR-0068）。無ければ盤面はそのまま。
 *
 * ゾーンを移ったカードは新しいカードとして扱われる（同 第2部 第21章 1-4）。engine の中では
 * 同じ識別子を持ち続ける（#284）ので、取り除かなければ、手札に戻って同じターンに出し直した
 * ユニットに効果がまた付く。作ったカードの側が動いても、ここでは何もしない——効果は
 * 期限まで続く（同 第12章 3-1）。
 *
 * 呼ぶのは「スクエアからスクエア」以外のゾーン移動をした時だけである。`detach` の中ではなく
 * 呼ぶ側に置いているのは、`detach` からはどこへ動かすのかが見えないためで、スクエアから
 * スクエアへの移動（`moveToSquare`）だけがこれを呼ばない。
 */
function withoutEffectsCreatedOn(state: DuelState, id: CardId): DuelState {
  const abilities = state.createdAbilities.filter((created) => created.affecting !== id)
  const effects = state.createdContinuousEffects.filter((created) => created.target !== id)
  // 新しいカードの能力は、このターンにまだ誘発していない（総合ルール 第3部 第10章 5）。
  const once = state.recovery.triggered.filter((fired) => fired.source !== id)
  // このターンに移動した回数も、新しいカードには引き継がれない（ADR-0068）。
  const moved = state.movedThisTurn.filter((each) => each !== id)
  // スクエアに置かれた順も、次に置かれた時の新しい値にする。
  const placements = state.squarePlacements.filter((placement) => placement.card !== id)
  if (
    abilities.length === state.createdAbilities.length &&
    effects.length === state.createdContinuousEffects.length &&
    once.length === state.recovery.triggered.length &&
    moved.length === state.movedThisTurn.length &&
    placements.length === state.squarePlacements.length
  ) {
    return state
  }
  return {
    ...state,
    createdAbilities: abilities,
    createdContinuousEffects: effects,
    recovery: { ...state.recovery, triggered: once },
    movedThisTurn: moved,
    squarePlacements: placements,
  }
}

/**
 * `playedIntoCenter` からそのカードを取り除く。無ければ盤面はそのまま。
 *
 * 呼ぶのは、そのカードがスクエアを離れてゾーンへ動く時だけである。中央エリア指定の
 * ルールエフェクトが見るのは「いずれかのスクエアに置かれていれば」（総合ルール 第3部
 * 第16章 2-2）なので、スクエアからスクエアへ動いたユニットは対象のままでなければ
 * ならない。`withoutEffectsCreatedOn` と同じく `detach` の中に置けないのは
 * このためである。
 */
function withoutPlayedIntoCenter(state: DuelState, id: CardId): DuelState {
  if (!state.playedIntoCenter.includes(id)) return state
  return { ...state, playedIntoCenter: state.playedIntoCenter.filter((each) => each !== id) }
}

/** `trapConditionsMet` からそのカードのぶんを取り除く。無ければ盤面はそのまま。 */
function withoutTrapCondition(state: DuelState, id: CardId): DuelState {
  if (!state.trapConditionsMet.some((met) => met.trap === id)) return state
  return { ...state, trapConditionsMet: state.trapConditionsMet.filter((met) => met.trap !== id) }
}

/**
 * そのプレイヤーのそのゾーンの中身を入れ替える。
 *
 * ゾーンの入れ物の形を知っているのはこのファイルだけにして、ゾーンを変える側が
 * 盤面の作り直し方を書かずに済むようにする。
 */
export function putInZone(
  state: DuelState,
  player: Player,
  zone: PlayerZone,
  cards: readonly CardInstance[],
): DuelState {
  return {
    ...state,
    zones: { ...state.zones, [player]: { ...state.zones[player], [zone]: cards } },
  }
}

/**
 * 山札の 1 番上のカード。山札が空なら `undefined`。
 *
 * プランゾーンにカードがあれば、それが同時に山札の 1 番上のカードでもある
 * （総合ルール 第2部 第21章 3-1）。
 */
export function topOfLibrary(state: DuelState, player: Player): CardInstance | undefined {
  return cardsIn(state, player, 'プランゾーン')[0] ?? cardsIn(state, player, '山札')[0]
}

/**
 * 山札の 1 番上のカードを手札に加える。これを「カードを 1 枚引く」と表現する
 * （総合ルール 第2部 第21章 1-5）。
 *
 * プランゾーンにカードがあるなら、それが山札の 1 番上なのでそれを手札に加える。その後
 * プランゾーンはなくなり、次に現れる山札の 1 番上のカードは裏向きのままになる（同 3-3）。
 *
 * 山札が空なら何も起こらない。山札が 0 枚になったプレイヤーが次に優先権が発生した時に
 * 敗北すること（総合ルール 第3部 第3章 2）は、引けないこととは別のルールエフェクトで
 * あり、`rule-effect.ts` が見る。
 */
export function draw(state: DuelState, player: Player): DuelState {
  const top = topOfLibrary(state, player)
  if (top === undefined) return state

  // 手札の末尾に加える。ゾーンを移るので、`moveToZoneWithoutTriggers` を通して、そのカードあての作成された
  // 継続効果も取り除く（総合ルール 第2部 第21章 1-4）。
  return moveToZoneWithoutTriggers(state, top.id, '手札', top.orientation, '1番下')
}

/**
 * スクエアにあるカードにダメージを与える。スクエアになければ盤面はそのまま。
 *
 * ダメージはそのカードに載って蓄積する。ＢＰと同じかそれ以上のダメージを受けたユニットが
 * 捨札に置かれること（総合ルール 第4部 第14章 4-6）はルールエフェクトの仕事なので、
 * ここでは与えるだけである。
 */
export function dealDamage(state: DuelState, id: CardId, amount: number): DuelState {
  if (findOnSquares(state, id) === undefined) return state

  return {
    ...state,
    squares: state.squares.map((cards) =>
      cards.map((card) => (card.id === id ? { ...card, damage: card.damage + amount } : card)),
    ),
  }
}

/**
 * プレイヤーにダメージを与える（総合ルール 第3部 第9章 1）。
 *
 * ダメージはそのプレイヤーに載って蓄積する。合計 1000 以上になった時にスマッシュ判定が
 * 発生すること（同 第4部 第14章 4-12）はルールエフェクトの仕事なので、ここでは与えるだけ
 * である。
 */
export function damagePlayer(state: DuelState, player: Player, amount: number): DuelState {
  if (amount === 0) return state

  return { ...state, damage: { ...state.damage, [player]: state.damage[player] + amount } }
}

/**
 * プレイヤーが受けているダメージを回復する（総合ルール 第3部 第18章 1）。
 *
 * 受けている量より多くは回復しない。ダメージは受けている量として持つもので、負の量を
 * 持つことに意味は無いためである。
 */
export function recoverDamage(state: DuelState, player: Player, amount: number): DuelState {
  const recovered = Math.max(state.damage[player] - amount, 0)
  if (recovered === state.damage[player]) return state

  return { ...state, damage: { ...state.damage, [player]: recovered } }
}

/**
 * すべてのカードとすべてのプレイヤーからダメージを取り除く（総合ルール 第3部 第10章 1）。
 * どこにもダメージが無ければ盤面はそのまま。
 */
export function removeAllDamage(state: DuelState): DuelState {
  const damaged =
    state.squares.some((cards) => cards.some((card) => card.damage > 0)) ||
    PLAYERS.some((player) => state.damage[player] > 0)
  if (!damaged) return state

  return {
    ...state,
    squares: state.squares.map((cards) => cards.map((card) => (card.damage === 0 ? card : { ...card, damage: 0 }))),
    damage: { 先攻: 0, 後攻: 0 },
  }
}

/**
 * スクエアにあるカードの向きを変える（総合ルール 第2部 第24章 1）。スクエアに無ければ
 * 盤面はそのまま。
 *
 * リリース状態のカードをフリーズ状態にすることを「フリーズする」、フリーズ状態のカードを
 * リリース状態にすることを「リリースする」と呼ぶ（同 1）。すでにその向きのカードに対して
 * それを行うことはできない（同 1-1）ので、その場合は盤面をそのまま返す。
 *
 * 行えるかどうかを条件やコストにする側は、ここではなく自分で確かめる。この関数は
 * 行える時だけ変えて、行えなければ何もしないというところまでしか引き受けない。スマッシュ
 * （`action.ts` の `smash`）はフリーズできることを選べる条件にしているので、そちらが
 * 先に確かめている。
 */
export function setOrientationOnSquare(state: DuelState, id: CardId, orientation: Orientation): DuelState {
  const found = findOnSquares(state, id)
  if (found === undefined || found.orientation === orientation) return state

  return {
    ...state,
    squares: state.squares.map((cards) =>
      cards.map((card) => (card.id === id ? { ...card, orientation } : card)),
    ),
  }
}

/**
 * そのプレイヤーのエネルギーゾーンにあるカードの向きを変える（総合ルール 第2部 第24章 1）。
 * そのプレイヤーのエネルギーゾーンに無ければ盤面はそのまま。
 *
 * `setOrientationOnSquare` と同じく、すでにその向きのカードに対して行うことはできない
 * （同 1-1）ので、その場合も盤面をそのまま返す。効果が向きを変えられるのは支配者自身の
 * エネルギーだけ（`effect.ts` の `DuelView.energyZone`）なので、プレイヤーは呼ぶ側が言う。
 * 相手のエネルギーゾーンにあるカードの識別子を渡されても、触れない。
 */
export function setOrientationInEnergyZone(
  state: DuelState,
  player: Player,
  id: CardId,
  orientation: Orientation,
): DuelState {
  const found = findInZone(state, player, 'エネルギーゾーン', id)
  if (found === undefined || found.orientation === orientation) return state

  return putInZone(
    state,
    player,
    'エネルギーゾーン',
    cardsIn(state, player, 'エネルギーゾーン').map((card) => (card.id === id ? { ...card, orientation } : card)),
  )
}

/**
 * そのプレイヤーが支配する、フリーズ状態のカードをすべてリリースする
 * （総合ルール 第3部 第5章 1）。
 *
 * リリースするのはスクエア・トラップゾーン・エネルギーゾーン・スマッシュゾーンにある
 * カードだけである。向きを持つのはこの 4 つのゾーンにあるカードだけ（総合ルール 第2部
 * 第24章 1）だからである。
 *
 * トラップゾーン・エネルギーゾーン・スマッシュゾーンはプレイヤーごとに分かれたゾーンで、
 * そこにあるカードは常にそのプレイヤー自身が支配する（`moveToZoneWithoutTriggers` がそこへ動かす時に
 * 支配者を持ち主へ戻すため）。スクエアは両者のカードが混在するので、支配者で選ぶ。
 */
export function releaseAll(state: DuelState, player: Player): DuelState {
  const released = ORIENTED_PLAYER_ZONES.reduce((current, zone) => releaseZone(current, player, zone), state)
  return releaseSquares(released, player)
}

/** 向きを持つゾーン（`ORIENTED_ZONES`）のうち、プレイヤーごとに分かれている 3 つ。 */
const ORIENTED_PLAYER_ZONES = ['トラップゾーン', 'エネルギーゾーン', 'スマッシュゾーン'] as const

/** そのゾーンにあってリリースされることになるカード（`frozenCardsOf`）。 */
export interface FrozenInZone {
  readonly zone: OrientedZone
  readonly cards: readonly CardId[]
}

/**
 * `releaseAll` がリリースすることになるカードを、ゾーンごとにまとめたもの。
 * リリースするものが無いゾーンは並びに現れず、どこにも無ければ空。
 *
 * リリースしたことをログに残す側（`progress.ts`）のために分けてある。リリースは向きを
 * 変えるだけなので、盤面を後から見比べても「どれが変わったか」は読めない。かといって
 * `releaseAll` に「何を変えたか」を返させると、盤面を返すだけという他の関数と形が揃わなく
 * なるため、リリースする対象の決め方だけをここに置いて両方から通す。
 *
 * ゾーンで分けるのは、枚数と名指しの出方がゾーンごとに違うためである。スマッシュゾーン
 * のカードは裏向きで持ち主からも見られない（総合ルール 第2部 第21章 7-3）ので枚数しか
 * 出ないが、スクエアやエネルギーゾーンのカードは公開情報（同 第23章 1-1）で名前が出る。
 * ひとまとめにすると、名前の出ない分がどこの何枚だったのかが読めなくなる。
 */
export function frozenCardsOf(state: DuelState, player: Player): readonly FrozenInZone[] {
  return ORIENTED_ZONES.flatMap((zone) => {
    const cards = frozenIn(state, player, zone)
    return cards.length === 0 ? [] : [{ zone, cards }]
  })
}

/** そのゾーンにある、そのプレイヤーが支配するフリーズ状態のカード。 */
function frozenIn(state: DuelState, player: Player, zone: OrientedZone): readonly CardId[] {
  // スクエアは両者のカードが混在するので、支配者で選ぶ（`releaseAll`）。
  const cards =
    zone === 'スクエア'
      ? state.squares.flat().filter((card) => card.controller === player)
      : cardsIn(state, player, zone)
  return cards.filter((card) => card.orientation === 'フリーズ').map((card) => card.id)
}

/** そのプレイヤーのそのゾーンにあるフリーズ状態のカードをすべてリリースする。 */
function releaseZone(state: DuelState, player: Player, zone: PlayerZone): DuelState {
  const cards = cardsIn(state, player, zone)
  if (!cards.some((card) => card.orientation === 'フリーズ')) return state

  return putInZone(
    state,
    player,
    zone,
    cards.map((card) => (card.orientation === 'フリーズ' ? { ...card, orientation: 'リリース' } : card)),
  )
}

/** そのプレイヤーが支配する、スクエアにあるフリーズ状態のカードをすべてリリースする。 */
function releaseSquares(state: DuelState, player: Player): DuelState {
  const frozen = state.squares.some((cards) =>
    cards.some((card) => card.controller === player && card.orientation === 'フリーズ'),
  )
  if (!frozen) return state

  return {
    ...state,
    squares: state.squares.map((cards) =>
      cards.map((card) =>
        card.controller === player && card.orientation === 'フリーズ' ? { ...card, orientation: 'リリース' } : card,
      ),
    ),
  }
}

/**
 * そのプレイヤーの山札にあるカードの枚数。
 *
 * プランゾーンにあるカードも山札の 1 番上のカードなので数える（総合ルール 第2部
 * 第21章 3-1）。山札が 0 枚以下になったプレイヤーは敗北する（同 第3部 第3章 2）ので、
 * その判定を `topOfLibrary` の有無で代用せず枚数で行えるようにしている。
 */
export function librarySize(state: DuelState, player: Player): number {
  return cardsIn(state, player, '山札').length + cardsIn(state, player, 'プランゾーン').length
}

/** スクエアにあるそのカード。どのスクエアにもなければ `undefined`。 */
export function findOnSquares(state: DuelState, id: CardId): CardInstance | undefined {
  for (const cards of state.squares) {
    const found = cards.find((card) => card.id === id)
    if (found !== undefined) return found
  }
  return undefined
}

/**
 * スクエアにあるそのカードと、置かれているスクエア。どのスクエアにもなければ `undefined`。
 *
 * カードと位置の両方が要る呼び出し側（`move.ts`）が、`findOnSquares` とスクエアを探す走査を
 * 別々に 2 度行わずに済むように、まとめて 1 回の走査で返す。
 */
export function locateOnSquares(
  state: DuelState,
  id: CardId,
): { readonly instance: CardInstance; readonly square: Square } | undefined {
  const index = state.squares.findIndex((cards) => cards.some((card) => card.id === id))
  const square = BATTLE_SPACE[index]
  const instance = state.squares[index]?.find((card) => card.id === id)
  return instance === undefined || square === undefined ? undefined : { instance, square }
}

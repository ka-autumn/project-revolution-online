import { areaOf, BATTLE_STEPS, indexOfSquare, LINES, lineOf, PHASES, PLAYERS, squareFromView } from '@revolution/engine'
import { battleStepLabel } from './battle-acts.js'
import { isKnownMayAction, mayDoneLine, maySkippedLine } from './may-wording.js'
import { squarePlacePredicateOf, zonePlaceWordingOf } from './place-wording.js'
import type {
  Area,
  Attribute,
  BattleStep,
  CardId,
  CardType,
  Color,
  CreatedTrigger,
  EffectiveKeywords,
  EffectiveUnitData,
  Duration,
  LegalAction,
  GrantableKeyword,
  LoggedContinuousChange,
  LoggedInstruction,
  MoveDirection,
  Opponent,
  Orientation,
  OrientedZone,
  Phase,
  PlanKeyword,
  Player,
  PlayerZone,
  Procedure,
  Progress,
  ResolutionVia,
  RoomCode,
  SmashJudgmentStep,
  Square,
  SquareIndex,
  TrackingId,
  TriggerFilter,
  TriggerIcon,
  WireCardFace,
  WireCardInstance,
  WireCardPosition,
  WireChoice,
  WireDuelEvent,
  WireDuelResult,
  WireLoggedEvent,
  WirePerspective,
  WireRoom,
  WireVisibleCard,
} from '@revolution/engine'

/**
 * 届いた盤面から、画面に出す値を作る（#14）。
 *
 * 画面に表示する内容の判断をテストする層である。 DOM を触るところ（画面の部品）はこれを参照して DOM にするだけ
 * にして、画面に何が出るかの判断はすべてここに寄せている。
 *
 * 隠す判断は持たない。 見えていないカードは `見えていない` として届く（ADR-0004）ので、
 * ここでできるのは届いたものを描く形に直すことだけである。届いていないものは、描きようがない
 * から画面に出ない。
 */

/**
 * カードの詳細に出す 1 行。
 *
 * 対戦画面のカードでは使わない。対戦画面のカードの詳細は項目ごとに構造化した値を持つ
 * （`CardView` の `表`、ADR-0027）。この行と値の組は、デッキを組むところ・共有ページのように、
 * 盤面の外でカードの表記を一覧にする画面（`deck-builder.ts` の `printedDetailsOf`）のためのもの
 * として残す。
 */
export interface DetailRow {
  readonly label: string
  readonly value: string
}

/**
 * 継続効果によって、カードに書かれているのとは違うデータになっているところ（#91）。
 *
 * 書かれている値を置き換えない。 画面には印刷された数字も残す。バトルで比べられるのは
 * 変更後の数字（総合ルール 第4部 第12章、`card.ts` の `bpOf`）なので、打つ人が見る数字が
 * 印刷のままだと判断材料が嘘をつくが、どちらがカードに書かれている値かも要る。
 */
export interface ModifiedData {
  /** 変更後のＢＰ。書かれている数字と同じなら `undefined`。 */
  readonly bp: number | undefined
  /**
   * `bp` が書かれている数字から上がったか、下がったか。`bp` が `undefined` なら、これも
   * `undefined`。上がった・下がったの色と▲▼（対戦画面、ADR-0027）は、この値だけで決める
   * （部品に判断を持たせない）。
   */
  readonly bpDirection: '上' | '下' | undefined
  /** 変更後のＳＰ。書かれている数字と同じなら `undefined`。 */
  readonly sp: number | undefined
  /** `sp` が書かれている数字から上がったか、下がったか。`bpDirection` と同じ決まり。 */
  readonly spDirection: '上' | '下' | undefined
  /** 継続効果によって加わった属性だけ。加わっていなければ空。 */
  readonly addedAttributes: readonly Attribute[]
  /**
   * 継続効果を適用した後の移動方向（ADR-0071）。書かれたムーブアイコンと同じなら `undefined`。
   * 画面は、書かれた `moveIcon` ではなくこちらを優先して表示する（`appliedMoveIconOf`）。
   */
  readonly moveIcon: readonly MoveDirection[] | undefined
  /** 継続効果が与えた、名前を持たない能力の、表示のための文と期限（ADR-0071・ADR-0088）。与えられていなければ空。 */
  readonly grantedAbilities: readonly GrantedAbilityView[]
}

/**
 * 与えられた、名前を持たない能力（誘発型能力と、移動を妨げる常在型能力）1 つ。カードの詳細の
 * 「与えられた能力」の枠の 1 行になる。
 */
export interface GrantedAbilityView {
  readonly text: string
  /** 見る人に向けた期限の言葉（`durationForViewer`）。常在型能力が与えた分は期限を持たない。 */
  readonly until: string | undefined
}

/**
 * 継続効果が移動方向を置き換えて、書かれていたのに失った向き（ADR-0071）。変更が無ければ空。
 * ムーブアイコンに、破線の矢印として残して示す。
 */
export function lostMoveIconOf(card: {
  readonly moveIcon: readonly MoveDirection[]
  readonly modified?: ModifiedData | undefined
}): readonly MoveDirection[] {
  const applied = card.modified?.moveIcon
  return applied === undefined ? [] : card.moveIcon.filter((direction) => !applied.includes(direction))
}

/**
 * 表示する移動方向。継続効果が変更していれば変更後、そうでなければカードに書かれた向きである。
 * 画面に移動方向を表示する所（ムーブアイコン、「移動方向」の行）は、すべてここを通る。
 */
export function appliedMoveIconOf(card: {
  readonly moveIcon: readonly MoveDirection[]
  readonly modified?: ModifiedData | undefined
}): readonly MoveDirection[] {
  return card.modified?.moveIcon ?? card.moveIcon
}

/** 画面に出す 1 枚。 */
export type CardView =
  | {
      /** 表側が見えている。 */
      readonly kind: '表'
      /** 見る人ごとの追跡の識別子（ADR-0079）。回っているカードを見分けるのに使う。古いサーバからは届かない。 */
      readonly trackingId?: TrackingId | undefined
      readonly works?: readonly string[]
      readonly makerSymbols?: readonly string[]
      readonly printedMakerSymbols?: readonly string[]
      readonly key?: string
      readonly artwork?: WireCardFace['artwork']
      readonly id: CardId
      readonly name: string
      /**
       * 支配者が見る人自身か、相手か（総合ルール 第4部 第7章 1）。
       *
       * 持ち主ではなく支配者で決める。 スクエアにいるユニットが「味方」か「敵」かを分ける
       * のは支配者である（同 第2部 第21章 8-2）。持ち主と支配者は食い違いうる（`duel.ts` の
       * `instantiate`）ので、食い違っていれば詳細のほうに両方出る。
       *
       * 1 枚ごとに持つ。 バトル中は支配者の違う 2 体が同じスクエアに並ぶ（同 第3部 第11章 1）
       * ので、スクエア単位では決まらない。
       */
      readonly controlledBy: '自分' | '相手'
      /**
       * 持ち主が支配者と違う時だけ、その持ち主（総合ルール 第4部 第7章 1）。同じなら `undefined`。
       *
       * 支配者と食い違うのは稀な場面（`duel.ts` の `instantiate`）なので、いつも出す項目にはせず、
       * 違う時だけ画面に出す（対戦画面ではカードの詳細の補足の 1 行に添える、ADR-0027）。
       */
      readonly ownedBy: '自分' | '相手' | undefined
      readonly level: number
      readonly colors: readonly Color[]
      readonly type: CardType
      /** ユニットだけが持つ（総合ルール 第2部 第14章 1）。ユニットでなければ `undefined`。 */
      readonly bp: number | undefined
      /** ユニットだけが持つ（総合ルール 第2部 第15章 1）。ユニットでなければ `undefined`。 */
      readonly sp: number | undefined
      /**
       * 継続効果を適用した後のＢＰ・ＳＰと属性（#91）。変更を受けていなければ `undefined`。
       *
       * 持つのはスクエアにいるユニットだけである。継続効果がデータを変えるのはそこに
       * いるユニットで（総合ルール 第4部 第12章）、盤面もその分だけを送ってくる
       * （`perspective.ts` の `EffectiveUnitData`）。
       */
      readonly modified: ModifiedData | undefined
      readonly stars: number
      readonly reverseStars: number
      /** ユニットだけが持つ（総合ルール 第2部 第11章）。持たなければ空。 */
      readonly moveIcon: readonly MoveDirection[]
      /** トラップだけが持つ（同 第12章）。持たなければ `undefined`。種類つきの値（ADR-0039）。 */
      readonly triggerIcon: TriggerIcon | undefined
      /** プランゾーンに関わるキーワード能力（対戦画面のカードの面のアイコン、ADR-0027）。 */
      readonly keywords: readonly PlanKeyword[]
      /**
       * カードに書かれておらず、継続効果や常在型能力が与えたキーワード能力（見分けて表示する決定は ADR-0073）。
       * 書かれたものと見分けて表示するための項目で、無ければ空。通信のデータの形式は変更せず、プランゾーンの
       * カードは適用した後の並びから書かれた並びを引いて、スクエアのユニットは盤面が送る与えられた分から
       * 取得する。「元気」はアイコンが無いので、`keywords` には含まれない。
       */
      readonly grantedKeywords: readonly GrantedKeyword[]
      /** カードに書かれている属性（総合ルール 第2部 第13章）。持たなければ空。 */
      readonly attributes: readonly Attribute[]
      /**
       * カードに印刷されているテキスト（#93）。改行ごとに 1 行（総合ルール 第2部 第10章 1、
       * 第4部 第1章 3）。書かれていなければ空。
       *
       * そのまま読ませる文である。行の並びのまま渡して、改行を潰さずに出す。
       */
      readonly text: readonly string[]
      /**
       * 運用の注記（ADR-0043）。カードに印刷されていない、このサービスでの扱いを知らせる行。
       * 持たなければ空。テキストとは別の枠に出す（ADR-0027）。
       */
      readonly operationalNote: readonly string[]
      /**
       * このカードを対象にしている、作成された誘発型能力（ADR-0063）。作成された順。無ければ空。
       * 誘発した時や、このカードが捨札・スクエアを離れて能力が消滅した時は、盤面から無くなるので空に戻る。
       */
      readonly pending: readonly PendingAbilityView[]
      readonly orientation: Orientation
      /** 乗っているダメージ（総合ルール 第2部 第16章）。 */
      readonly damage: number
    }
  | {
      /**
       * 表側が見えていない。
       *
       * 識別子を持たない。 識別子はシャッフル前のデッキでの番号から作られている
       * （`setup.ts` の `library`）ので、自分のデッキの並びを知っていればそれがカードの正体に
       * なる。そもそも届いていない（`perspective.ts` の `VisibleCard`）。
       */
      readonly kind: '裏'
      /** 見る人ごとの追跡の識別子（ADR-0079）。`表` と同じ。押す時に指すのには使わない（下の `at`）。 */
      readonly trackingId?: TrackingId | undefined
      readonly orientation: Orientation
      /**
       * 盤面での置き場所（#127）。
       *
       * 識別子の代わりに押すところを指す。 裏向きのカードも候補になる（プランのコストの
       * スマッシュ、総合ルール 第2部 第21章 7-5）が、識別子が無いので盤面のどの札のことかを
       * 結び付けられなかった。ゾーンと何番目かなら、見えないままで結び付けられる。
       *
       * 持つのはゾーンに並ぶカードだけである。スクエアにあるカードは公開情報（同 第23章 1-1）
       * なので、裏で並ぶことがない。
       */
      readonly at: WireCardPosition
    }

/**
 * まだ誘発していない、作成された誘発型能力 1 つ（ADR-0063）。カードの詳細の「誘発待ち」の枠の 1 行になる。
 */
export interface PendingAbilityView {
  /** 「ターンの終わりに、このカードを手札に加える」のように、いつ誘発し何が起こるか。表示しているカード自身は「このカード」と言う。 */
  readonly text: string
  /**
   * 能力を作成したカードの名前。対象のカード自身が作成した時と、名前が見えない時は無い。
   * 行の末に「（〈名前〉）」と添える。
   */
  readonly by: string | undefined
}

/** 画面に出すスクエア 1 つ。 */
export interface SquareView {
  /** 盤面に固定した位置。行動を送るときに使う（`board.ts` の `Square`）。 */
  readonly square: Square
  /** 見る人から見たエリア（総合ルール 第2部 第22章 6）。 */
  readonly area: Area
  readonly cards: readonly CardView[]
}

/** 画面に出すゾーン 1 つ。 */
export interface ZoneView {
  readonly zone: PlayerZone
  /** 枚数。公開情報である（総合ルール 第2部 第23章 1-1）。 */
  readonly count: number
  /**
   * 並べるカード。山札だけは空になる。
   *
   * 山札は持ち主であっても中身を見てはならない（総合ルール 第2部 第21章 2-2）ので、届くのは
   * 裏向きばかりである。1 枚ずつ並べても見分けが付かず、意味があるのは枚数だけである。
   */
  readonly cards: readonly CardView[]
}

/** 画面に出す、片方のプレイヤーの持ち物。 */
export interface SideView {
  readonly player: Player
  /** 見る人自身か、相手か。 */
  readonly whose: '自分' | '相手'
  /** 受けているダメージ（総合ルール 第2部 第17章）。 */
  readonly damage: number
  /** 並べる順に並んだゾーン。 */
  readonly zones: readonly ZoneView[]
}

/**
 * その側の、名前で指した 1 つのゾーン（対戦画面の盤面の並べ方、ADR-0027）。
 *
 * `ZONE_ORDER` にある名前しか渡さない。どのプレイヤーもすべての種類のゾーンを持つ
 * （`sideView`）ので、無い名前を渡さない限り見つからないことは無い。
 */
export function zoneOf(side: SideView, zone: PlayerZone): ZoneView {
  const found = side.zones.find((each) => each.zone === zone)
  if (found === undefined) throw new Error(`ゾーンが無い: ${zone}`)

  return found
}

/**
 * 解決を待っている能力 1 つ（総合ルール 第2部 第21章 11）。
 *
 * 何をする能力かは出せない。 効果は関数なので射影の時点で落としてある
 * （`perspective.ts` の `VisibleAbility`）。出せるのは誰の能力で、どのカードから出たかまで。
 * それでも「バンクに何か積まれている」はスマッシュを行えるかを左右する（`priority.ts` の
 * `activePlayerMayAct`）ので、見えるだけで判断に効く。
 */
export interface AbilityView {
  readonly whose: '自分' | '相手'
  /**
   * 発生源のカードの名前。指せないものは `undefined`。作成された誘発型能力は、作成したカードの名前を
   * 持つ（ADR-0063）。見えていなければ `undefined`。
   */
  readonly source: string | undefined
}

/** 発生しているバトル（総合ルール 第3部 第11章）。 */
export interface BattleView {
  /**
   * 発生しているスクエア（見る人の向きに直した後、`squareViews` と同じ座標）。
   *
   * 進行中の手順の帯をどのスクエアに重ねて出すか（ADR-0027）を、盤面の側で結び付けるために持つ。
   */
  readonly square: Square
  /** 見る人から見たスクエアの呼び名。 */
  readonly where: string
  /**
   * 手順の帯とステップの一覧に表示する、短い呼び名（「中央エリア・中」）。カード名は表示しない。スマートフォンの帯で、
   * 長いカード名が折り返してはみ出すためである（対戦画面の仕様書の「バトル」）。名前は、拡大した枠のユニットで見る。
   */
  readonly place: string
  readonly step: BattleStep
}

/**
 * 発生しているスマッシュ判定 1 つ（総合ルール 第3部 第17章）。#102。
 *
 * バトル（`BattleView`）と同じ扱いにしている。進行中であることが画面に出ないと、正しい
 * 挙動が誤りに見える——スマッシュゾーンにカードが置かれるのは希望ステップ（同 第19章 1）で、
 * そこへ進むには優先権のやり取りが要るので、判定が始まったことが分からないと「スマッシュ
 * したのに増えない」ように見える。
 */
export interface SmashJudgmentView {
  /** 誰のスマッシュ判定か。ダメージを受けたプレイヤーである（総合ルール 第3部 第17章 1）。 */
  readonly whose: '自分' | '相手'
  readonly step: SmashJudgmentStep
  /**
   * 希望ステップと確定ステップを繰り返す回数（総合ルール 第3部 第17章 3）。回復ステップで
   * 回復する量もこの回数で決まる（同 第18章 1）。
   */
  readonly repeats: number
  /** いま何回目か（同 3 の「第１希望ステップ」）。回復ステップの間はまだ始まっていない。 */
  readonly round: number | undefined
}

/**
 * 操作ログの 1 行（#95）。
 *
 * 落とす判断はここには無い。 見てはならないカードは、名指しされないまま届く
 * （`perspective.ts` の `DuelPerspective.log`）。ここでできるのは、届いたできごとを読める
 * 文に直すことだけである。
 */
export interface LogLine {
  /**
   * 起きたことを述べる行か、進行の切れ目を示す行か（#133）。
   *
   * 区切りは `===` や `---` で囲まれていて、誰のものかを文の中で言っている
   * （`separator`）。だから「自分」「相手」の見出しを重ねて添えない（画面の部品）。
   * 色は `whose` から付くので、囲みの種類で書き分ける必要はここには無い。
   */
  readonly kind: 'できごと' | '区切り'
  /**
   * 誰のできごとか。どちらのものでもなければ `undefined`。
   *
   * ルールエフェクトはどちらのプレイヤーにも支配されない（総合ルール 第4部 第14章 1）ので、
   * 誰のものでもない行になる。バトルもそうである——攻撃した側とされた側はいるが
   * （同 第3部 第11章 4）、バトルそのものはどちらのものでもない。スマッシュ判定はダメージを
   * 受けたプレイヤーのもの（同 第17章 1）、ターンとフェイズはアクティブプレイヤーのもの
   * （同 第4章 1）である。
   */
  readonly whose: '自分' | '相手' | undefined
  readonly text: string
  /**
   * その行をいくつ字下げするか（#133）。字下げしないなら 0。
   *
   * 字下げが表すのは入れ子だけである（`depthOf`）。進行中の手順が 1 つあるだけなら
   * それは進行の本筋なので、中の行も字下げしない。どの手順の中かをここで言い当てることも
   * しない——深さは届いた並び（`log.ts` の `LoggedEvent.during`）から決まる。
   */
  readonly depth: number
  /**
   * まとめて対象になる効果の、まとめの行と 1 体ずつの行のまとまり（対戦画面の仕様書の「操作ログの効果の行」）。まとめの行を
   * 見出しにして、1 体ずつの行をその下に並べ、開閉する。`key` は、まとめの行を置いたできごとのログでの位置で、描き直しや
   * 新しい行の追加をまたいで、開いたまとまりを見分けるのに使う。`count` は、まとまりの中の 1 体ずつの行の数。
   */
  readonly fold?: { readonly key: number; readonly role: 'まとめ' | '1体'; readonly count: number } | undefined
}

/**
 * 効果の解決 1 つ分のカットイン（#104）。
 *
 * 落とす判断はここに無い。 見てはならないカードは名指しされないまま届く。盤面の一部
 * ではなく、盤面より上に一時的に重なるものなので `BoardView` には持たせない。
 */
export interface CutInView {
  readonly whose: '自分' | '相手'
  /** 「◯◯の効果、誘発！」のような 1 行。 */
  readonly heading: string
  /** 効果が何をしたか。命令 1 つが 1 行。 */
  readonly lines: readonly string[]
}

/**
 * フェイズ 1 つが、いま進行のどこにあるか（対戦画面のフェイズの一覧、ADR-0027）。
 *
 * ターンはこの 6 つを順に進む（`turn.ts` の `PHASES`）。判定はここでする。一覧の並べ方
 * （済んだもの・今のもの・これからのものを見分けられるようにする）は画面の決まりだが、その並びを
 * 決定する材料は届いた `Turn.phase` の 1 つだけなので、見比べる判断を部品に持たせない。
 */
export interface PhaseView {
  readonly phase: Phase
  readonly status: '済み' | '今' | 'これから'
}

/** スマッシュ判定のステップの一覧の 1 行（左の列。フェイズの一覧の代わりに表示する）。 */
export interface JudgmentStepView {
  readonly text: string
  /** 回復ステップに添える、回復する量。 */
  readonly note?: string | undefined
  /** 1 行に 2 つ並べるステップの、どちら側か。`横いっぱい` は 1 行に 1 つ。 */
  readonly side: '左' | '右' | '横いっぱい'
  readonly status: PhaseView['status']
}

/**
 * スマッシュ判定のステップを、めくる枚数の分だけ全部並べる（総合ルール 第3部 第17章 3）。`step` が `終了` の時は、
 * 判定が終わったことを知らせている間である。
 */
export function judgmentStepViews(judgment: Pick<SmashJudgmentView, 'repeats' | 'round'> & { readonly step: SmashJudgmentStep | '終了' }): readonly JudgmentStepView[] {
  const { repeats, step, round = 1 } = judgment
  const steps: readonly Omit<JudgmentStepView, 'status'>[] = [
    { text: '回復ステップ', note: `${repeats * 1000} 回復`, side: '横いっぱい' },
    ...Array.from({ length: repeats }, (_, at): readonly Omit<JudgmentStepView, 'status'>[] => [
      { text: `第${at + 1}希望ステップ`, side: '左' },
      { text: `第${at + 1}確定ステップ`, side: '右' },
    ]).flat(),
    { text: 'スマッシュ判定 終了', side: '横いっぱい' },
  ]
  const current = { 回復ステップ: 0, 希望ステップ: round * 2 - 1, 確定ステップ: round * 2, 終了: steps.length - 1 }[step]

  return steps.map((each, at) => ({ ...each, status: at < current ? '済み' : at === current ? '今' : 'これから' }))
}

/** バトルのステップを全部並べる（総合ルール 第3部 第11章 3）。 */
export function battleStepViews(step: BattleStep): readonly JudgmentStepView[] {
  const current = BATTLE_STEPS.indexOf(step)
  return BATTLE_STEPS.map((each, at) => ({
    text: battleStepLabel(each),
    side: '横いっぱい',
    status: at < current ? '済み' : at === current ? '今' : 'これから',
  }))
}

/** フェイズの一覧。いまのフェイズより前を「済み」、同じものを「今」、後を「これから」にする。 */
function phaseViews(current: Phase): readonly PhaseView[] {
  const index = PHASES.indexOf(current)

  return PHASES.map((phase, i): PhaseView => ({
    phase,
    status: i < index ? '済み' : i === index ? '今' : 'これから',
  }))
}

/** 決着の言い方と種類。色や配色は部品が種類だけから決定する（部品に判断を持たせない）。 */
export interface ResultView {
  readonly label: string
  readonly kind: '勝利' | '敗北' | '引き分け'
  /** 敗北の条件の文。敗北した 1 人につき 1 つで、自分が先。条件が届かなければ空（ADR-0082）。 */
  readonly reasons: readonly string[]
}

/** 画面に出す盤面ひととおり。 */
export interface BoardView {
  readonly seat: Player
  /** 「第3ターン」の 1 行。 */
  readonly turnNumber: string
  /** 「自分のターン・相手の優先権」のような 1 行。 */
  readonly priority: string
  /** フェイズの一覧（ADR-0027）。 */
  readonly phases: readonly PhaseView[]
  /** 発生しているバトル。無ければ `undefined`。 */
  readonly battle: BattleView | undefined
  /**
   * 発生しているスマッシュ判定（#102）。無ければ空。
   *
   * 進行中にもう 1 つ発生しうる（総合ルール 第3部 第17章 2-2）ので、1 つではなく並びで持つ。
   */
  readonly smashJudgments: readonly SmashJudgmentView[]
  /**
   * 今進めている手順。バトルとスマッシュ判定が両方あれば、後から始まったほうである（総合ルール 第3部 第11章 2-2、
   * 第3部 第17章 2-1）。どちらも無ければ `undefined`。
   */
  readonly procedure: 'バトル' | 'スマッシュ判定' | undefined
  /** バンクで解決を待っている能力（総合ルール 第2部 第21章 11-1）。 */
  readonly bank: readonly AbilityView[]
  /** 誘発したが、まだバンクに置かれていない能力（同 第4部 第3章 3）。 */
  readonly triggered: readonly AbilityView[]
  /** 相手の持ち物。画面の上に出す。 */
  readonly opponent: SideView
  /** 自分の持ち物。画面の下に出す。 */
  readonly own: SideView
  /**
   * 3×3 のスクエア。見る人の向きに直してある（上が敵エリア、下が味方エリア）。
   *
   * 外側が上から下の行、内側が左から右の列である。
   */
  readonly squares: readonly (readonly SquareView[])[]
  /** 決着していれば、その言い方と勝敗の種類。まだなら `undefined`。 */
  readonly result: ResultView | undefined
  /** 起きたできごと。新しいものから並ぶ（#95、#111）。 */
  readonly log: readonly LogLine[]
}

/** ゾーンを並べる順。届く順ではなく、画面での置き場所である。 */
const ZONE_ORDER: readonly PlayerZone[] = [
  '手札',
  'エネルギーゾーン',
  'トラップゾーン',
  'スマッシュゾーン',
  'プランゾーン',
  '捨札',
  '山札',
  'リムーブゾーン',
  'パートナーゾーン',
]

/** 中身を並べず、枚数だけを出すゾーン。 */
const COUNTED_ZONES: readonly PlayerZone[] = ['山札']

/**
 * 一番上の 1 枚しか押せない束（ADR-0027）。押すと「見る」一覧が開くので、盤面から答える
 * 先にはしない（束を押した時に選んだことになると、開く動作と重なってしまう）。2 枚目以降は
 * そもそも盤面に描かれない。候補になったときは「選ぶ」一覧に回す（`offBoardCandidates`）。
 */
const PILE_ZONES: readonly PlayerZone[] = ['捨札', 'リムーブゾーン']

const SQUARE_INDEXES: readonly SquareIndex[] = [0, 1, 2]

/**
 * 名前を出してよいカードすべて。盤面に載っているものと、ログが名指ししているものの両方。
 *
 * 2 つある理由は、名前が要る時と見えている時がずれるためである（#139）。ログの名指しは
 * そのできごとの時に見えていたかで残る（#129）ので、山札に戻ったカードのように、名指しは
 * 残っているのに盤面から引けないことがある。届く側で足りないぶんを補うのではなく、
 * 引ける先をサーバが揃えて送ってくる（`wire.ts` の `namedInLog`）。
 */
function namableInstances(board: WirePerspective): readonly WireCardInstance[] {
  return [...visibleInstances(board), ...board.namedInLog]
}

/** 表側が見えているカードすべて。盤面のどこかに載っているものだけである。 */
export function visibleInstances(board: WirePerspective): readonly WireCardInstance[] {
  return [
    ...board.squares.flat(),
    ...board.resolveZone,
    ...Object.values(board.zones).flatMap((zones) =>
      Object.values(zones).flatMap((cards) =>
        cards.flatMap((card) => (card.kind === '見えている' ? [card.instance] : [])),
      ),
    ),
  ]
}

/**
 * 表側が見えているカードすべてを、識別子で引ける形にする（対戦画面のカードの一覧、ADR-0027）。
 *
 * `zoneOf` で引けるものだけでは足りない。山札は枚数しか出さない（`COUNTED_ZONES`）ので、
 * 効果で山札から選ばせる候補（`WireCandidate` の `見えている`）はどのゾーンの一覧にも載って
 * いない。`visibleInstances` は `COUNTED_ZONES` を気にせず届いたものをすべて拾うので、そこから
 * 引き直す。
 */
export function visibleCardViewsIn(board: WirePerspective): ReadonlyMap<CardId, CardView> {
  const pending = pendingAbilitiesIn(board)
  return new Map(
    visibleInstances(board).map((instance) => [
      instance.id,
      faceUpView(instance, board.viewer, board.effective, effectiveKeywordsOf(board), pending),
    ]),
  )
}

/**
 * 山札から手札へ表向きのまま動いているカード（プランゾーンにあったカード）。切り替えた後の盤面には、相手の手札の
 * カードの面が無いので、盤面ではなく、引く前の盤面から取得した 1 枚で作成する。
 */
export function drawnCardView(instance: WireCardInstance, viewer: Player): CardView {
  return faceUpView(instance, viewer)
}

/**
 * 選択の要求が見せる一覧の 1 枚（ADR-0041）。表側が見えているカードで、選べるなら候補の番号を持つ。
 * 見えるだけのカードは `candidate` が無い。
 */
export interface ShownCardView {
  readonly card: Extract<CardView, { readonly kind: '表' }>
  readonly candidate: number | undefined
}

/**
 * 選択の要求が見せる一覧を、描ける形にする。一覧は盤面のどこにも載っていないカード（相手の
 * 手札など）を含むので、`visibleCardViewsIn` では引けない。
 */
export function shownCardViewsIn(board: WirePerspective, choice: WireChoice): readonly ShownCardView[] {
  const pending = pendingAbilitiesIn(board)
  return (choice.shown ?? []).map(({ instance, candidate }) => ({
    card: faceUpView(instance, board.viewer, board.effective, effectiveKeywordsOf(board), pending) as Extract<
      CardView,
      { readonly kind: '表' }
    >,
    candidate,
  }))
}

/**
 * 見せる一覧で、選べないカードを薄くするか（ADR-0041）。選べるカードが 1 枚でもある一覧だけで薄くし、
 * 選べるカードと見分けられるようにする。選べるカードが 1 枚も無い一覧（相手の手札を見る確認、条件に
 * 合うカードが無い山札、合うカードが無い相手の手札）は、見せるための一覧なので薄くしない。
 */
export function dimsUnselectable(shown: readonly ShownCardView[]): boolean {
  return shown.some(({ candidate }) => candidate !== undefined)
}

/**
 * 見せる一覧の答えが「選ばない」だけか（ADR-0042）。選べるカードが 1 枚も無く、確認の候補も無い一覧で、
 * 条件に合うカードが無い山札がこれにあたる。足もとは「選ばない」だけを主ボタンにし、「これに決める」は
 * 置かない（仕様書の「カードの一覧」）。
 */
export function answersOnlyByDeclining(shown: readonly ShownCardView[], confirmIndex: number | undefined): boolean {
  return confirmIndex === undefined && !dimsUnselectable(shown)
}

/** 盤面が実際に描いているもの（#150）。 */
export interface DrawnOnBoard {
  /** 表側が見えていて、押すところが盤面にあるカード。 */
  readonly ids: ReadonlySet<CardId>
  /** 裏向きのまま並んでいる札の置き場所（`keyOfPosition` の鍵）。 */
  readonly positions: ReadonlySet<string>
}

/**
 * 盤面のどこに描かれているかが分かるカードすべて（#150）。
 *
 * `visibleInstances` とは別物である。 あちらは名前を引くためのもので、盤面に描かれない
 * リゾルブゾーンまで見ている。押せるかどうかをそこから決めると、画面のどこにも無いカードが
 * 押せる扱いになる。 数えるのは実際に描いているところ——スクエア（`squareViews`）と、中身を
 * 並べるゾーン（`zoneView`）——だけである。山札は枚数しか出さない（`COUNTED_ZONES`）ので入らない。
 * 束（`PILE_ZONES`）は一番上の 1 枚しか描かず、押すと答えではなく「見る」一覧が開くので、
 * 盤面から答えられる扱いにはしない。
 */
export function drawnOnBoard(board: WirePerspective): DrawnOnBoard {
  const ids = new Set<CardId>(board.squares.flat().map((instance) => instance.id))
  const positions = new Set<string>()

  for (const player of PLAYERS) {
    for (const zone of ZONE_ORDER) {
      if (COUNTED_ZONES.includes(zone) || PILE_ZONES.includes(zone)) continue
      board.zones[player][zone].forEach((card, index) => {
        if (card.kind === '見えている') ids.add(card.instance.id)
        else positions.add(keyOfPosition({ player, zone, index }))
      })
    }
  }

  return { ids, positions }
}

/**
 * 名前を出してよいカードを、識別子で名前が引ける表にする。
 *
 * 行える手（`input-model.ts`）もバトルもバンクもログも、カードを識別子で指してくる。名前に
 * 直せるのは、届いているもの（`namableInstances`）だけである。
 */
export function namesIn(board: WirePerspective): ReadonlyMap<CardId, string> {
  return new Map(namableInstances(board).map((instance) => [instance.id, instance.card.name]))
}

/**
 * 名前を出してよいカード 1 枚。届いていなければ `undefined`。
 *
 * バトルの勝敗（#111）を「自分」「相手」の名前とカード名の両方で言うのに使う。名前も支配者も
 * 同じ 1 枚から引くので、届いているかどうかの判断が 1 回で済む。
 */
function namableInstanceOf(board: WirePerspective, id: CardId): WireCardInstance | undefined {
  return namableInstances(board).find((instance) => instance.id === id)
}

/**
 * その識別子のカードの名前。名前が届いていなければ、名前ではなく分からないことを返す。
 *
 * 名前を作り出さない。 識別子だけ届いて名前が届いていないカードが指されたら、そのまま分からないと
 * 出す。見え方の規則で隠したカードは、識別子ごと落ちて届く（`perspective.ts`）のでここには来ない。
 * 「見えていない」と言うと隠したように読めるので、届け漏れであることに合う「不明」と言う（ADR-0051）。
 */
export function nameOf(names: ReadonlyMap<CardId, string>, id: CardId): string {
  return names.get(id) ?? '不明なカード'
}

/**
 * 置き場所を 1 つの鍵に直す（#127）。
 *
 * 置き場所は組（`protocol.ts` の `WireCardPosition`）なので、そのままでは `Map` の鍵にできず、
 * 見比べるのにも項目を 3 つ突き合わせることになる。スクエアを盤面の並びの番号で引く
 * （`indexOfSquare`）のと同じ扱いである。画面に出すものではない。
 */
export function keyOfPosition(at: WireCardPosition): string {
  return `${at.player}/${at.zone}/${at.index}`
}

/** 見る人から見たスクエアの呼び方（総合ルール 第2部 第22章 4・6）。 */
export function squareLabel(viewer: Player, square: Square): string {
  return `${areaOf(viewer, square)}の${lineOf(viewer, square)}`
}

/**
 * 見る人から見たエリアの呼び方（総合ルール 第2部 第22章 6）。
 *
 * 通信にはエリアが盤面に固定した行で届く（`protocol.ts` の `WireCandidate` の `エリア`）。呼び名に
 * 直すのは受け取った側の仕事で、行のどの列のスクエアから見ても同じエリアなので、列は決め打ちでよい。
 */
export function areaLabel(viewer: Player, row: SquareIndex): string {
  return areaOf(viewer, { row, column: 0 })
}

/**
 * 印刷された図に描かれたスクエアの呼び方（トリガーアイコン）。
 *
 * 印刷は支配者の手前を基準にしている（`board.ts` の `squareFromView`）。先攻がその基準の向き
 * なので、先攻から見た呼び名がそのまま「カードに描かれている位置」の呼び名になる。盤面の
 * どこかを指しているのではないので、見る人が誰かとは関係しない。
 */
export function printedSquareLabel(printed: Square): string {
  return squareLabel('先攻', printed)
}

/**
 * 色の英語の表記。トリガーアイコンの絞り込みに色を書く時に使う（ADR-0039）。
 *
 * 色が増えたら、ここも足さないと型検査が止まる。
 */
const COLOR_ENGLISH = {
  赤: 'Red',
  黒: 'Black',
  青: 'Blue',
  白: 'White',
  緑: 'Green',
} as const satisfies Record<Color, string>

/**
 * 攻撃のトリガーアイコンの絞り込みを、アイコンの中に書く文字にする。メーカーシンボルと属性は
 * 値のまま、色は英語で書く（ADR-0039）。
 */
export function triggerFilterText(filter: TriggerFilter): string {
  switch (filter.axis) {
    case 'メーカーシンボル':
    case '属性':
      return filter.value
    case '色':
      // 配り終えた後の、知らない色も読めないと言う（ADR-0038）。
      return (COLOR_ENGLISH as Readonly<Record<string, string>>)[filter.value] ?? '？'
    default:
      // 配り終えた後の、知らない軸のための枝（ADR-0038）。読めないと言う。
      filter satisfies never
      return '？'
  }
}

/** 絞り込みを、読み上げと詳細の行に出す文にする。こちらは日本語で書く（色も日本語のまま）。 */
function triggerFilterLabel(filter: TriggerFilter): string {
  return `${filter.axis} ${filter.value}`
}

/**
 * トリガーアイコンの呼び方。読み上げと、デッキを組む画面の詳細の行に使う（ADR-0039）。
 *
 * 侵入のスクエアの呼び方は、呼ぶ側が渡す（図は印刷された向きのまま持つ、`printedSquareLabel`）。
 * 知らない種類は、読めないと言う（ADR-0038）。古いサーバが送るスクエアの並びも、種類を持たない
 * ので、ここに落ちる。
 */
export function triggerIconLabel(icon: TriggerIcon, squareName: (square: Square) => string): string {
  switch (icon.kind) {
    case '侵入':
      return icon.squares.map(squareName).join('・')
    case '攻撃':
      return icon.filter === undefined ? '攻撃' : `攻撃（${triggerFilterLabel(icon.filter)}）`
    case 'スマッシュ':
      return 'スマッシュ'
    case 'プラン':
      return 'プラン'
    case '捨札':
      return '捨札'
    default:
      icon satisfies never
      return '（表示できないトリガーアイコン）'
  }
}

/** カードの詳細の右に書く、項目と値の 1 行。 */
export interface CardInfoRow {
  readonly label: string
  readonly value: string
}

/**
 * スマートフォンのカードの詳細で、面の右に書く項目（デッキを組む画面の詳細と同じ並べ方、ADR-0028）。
 *
 * 持っていない項目は行ごと出さない。種別・レベル・色と、ＢＰとＳＰは、それぞれ 1 行にまとめる（能力
 * テキストが初めから見える高さに収めるため）。ＢＰ・ＳＰは継続効果を適用した後の数字があれば「書かれた数字→
 * 適用後の数字」にし、属性は加わった分も含める（対戦画面のカードの面と同じ、ADR-0027）。
 * スターは行にしない（名前の前に表示する、`card-detail.tsx` の `PhoneDetailParts`）。キーワードも行にしない
 * （能力テキストと重複するため）。ムーブアイコンは「移動方向」と呼ぶ。トリガーアイコンの行は書かない（能力テキストの《…》と重複するため。
 * 面にもアイコンが出ている）。
 */
export function cardInfoRowsOf(card: CardView & { readonly kind: '表' }): readonly CardInfoRow[] {
  const rows: CardInfoRow[] = [
    {
      label: '種別／レベル／色',
      value: `${card.type}／${card.level}／${card.colors.length === 0 ? '無色' : card.colors.join('・')}`,
    },
  ]
  // ＢＰ・ＳＰは 1 行にまとめる。能力テキストが初めから見える高さに収まるようにするため。
  if (card.bp !== undefined || card.sp !== undefined) {
    const after = (written: number | undefined, modified: number | undefined): string =>
      written === undefined ? '－' : modified === undefined ? String(written) : `${written}→${modified}`
    rows.push({ label: 'ＢＰ／ＳＰ', value: `${after(card.bp, card.modified?.bp)}／${after(card.sp, card.modified?.sp)}` })
  }
  const moveIcon = appliedMoveIconOf(card)
  if (moveIcon.length > 0) rows.push({ label: '移動方向', value: moveIcon.join('・') })
  const attributes = [...card.attributes, ...(card.modified?.addedAttributes ?? [])]
  if (attributes.length > 0) rows.push({ label: '属性', value: attributes.join(' | ') })

  return rows
}

/**
 * カードの面の色。複数の色を持つカード・無色のカードは、いまのカードプールに無いので
 * 考えない（ADR-0027）。持っている色のうち 1 つ目で決める。
 */
export function primaryColorOf(colors: readonly Color[]): Color {
  return colors[0] ?? '黒'
}

/**
 * カードの面のうち、面を描くのに要る項目だけを取り出した形（ADR-0028）。
 *
 * 盤面のカード（`CardView`）と、デッキ構築のプール・デッキのカードの両方がここから作れる
 * ——`card-face.tsx` の `CardFace`・`PoolCardFace` はこの項目だけを参照して、面の規則を共有する。
 * ユニット・トラップだけが持つ項目（ＢＰ・ＳＰ・移動方向・トリガーアイコン）は、持たない種別
 * では空・`undefined` にする。
 */
export interface FaceFields {
  readonly works?: readonly string[]
  readonly makerSymbols?: readonly string[]
  readonly printedMakerSymbols?: readonly string[]
  readonly key?: string
  readonly artwork?: WireCardFace['artwork']
  readonly name: string
  readonly level: number
  readonly colors: readonly Color[]
  readonly type: CardType
  readonly bp: number | undefined
  readonly sp: number | undefined
  readonly stars: number
  readonly reverseStars: number
  readonly moveIcon: readonly MoveDirection[]
  readonly triggerIcon: TriggerIcon | undefined
  readonly keywords: readonly PlanKeyword[]
  readonly attributes: readonly Attribute[]
  readonly text: readonly string[]
  readonly operationalNote: readonly string[]
}

export function faceFieldsOf(face: WireCardFace): FaceFields {
  return {
    works: face.works ?? [],
    makerSymbols: face.makerSymbols ?? [],
    ...(face.printedMakerSymbols === undefined ? {} : { printedMakerSymbols: face.printedMakerSymbols }),
    ...(face.key === undefined ? {} : { key: face.key }),
    ...(face.artwork === undefined ? {} : { artwork: face.artwork }),
    name: face.name,
    level: face.level,
    colors: face.colors,
    type: face.type,
    bp: face.type === 'ユニット' ? face.bp : undefined,
    sp: face.type === 'ユニット' ? face.sp : undefined,
    stars: face.stars,
    reverseStars: face.reverseStars,
    moveIcon: face.type === 'ユニット' ? face.moveIcon : [],
    triggerIcon: face.type === 'トラップ' ? face.triggerIcon : undefined,
    // 古いサーバは `keywords` を送らない。届かなければ空として扱う（#207、
    // `room.occupants ?? []` と同じ備え）。
    keywords: face.keywords ?? [],
    attributes: face.attributes,
    text: face.text,
    // 持たないカードには項目ごと載らない。古いサーバも送らない。どちらも注記なしとして扱う。
    operationalNote: face.operationalNote ?? [],
  }
}

/**
 * 継続効果によって、カードに書かれているのとは違うデータになっているところ（#91）。
 * 違いが無ければ `undefined`。
 *
 * 適用した後の値を送ってくるのは盤面の側（`perspective.ts` の `EffectiveUnitData`）である。
 * ここでするのは、書かれている値と見比べてどこが変わったかを取り出すことだけで、
 * 変更を計算しない（ADR-0010）。
 */
function modifiedDataOf(
  instance: WireCardInstance,
  viewer: Player,
  effective: readonly EffectiveUnitData[],
): ModifiedData | undefined {
  const applied = effective.find((each) => each.card === instance.id)
  if (applied === undefined) return undefined

  const face = instance.card
  const bp = face.type === 'ユニット' && applied.bp !== face.bp ? applied.bp : undefined
  const bpDirection: ModifiedData['bpDirection'] =
    face.type === 'ユニット' && bp !== undefined ? (bp > face.bp ? '上' : '下') : undefined
  // ＳＰは後から足した項目なので、古いサーバのデータには無い。無ければ変わっていないものとして扱う。
  const appliedSp: number | undefined = applied.sp
  const sp = face.type === 'ユニット' && appliedSp !== undefined && appliedSp !== face.sp ? appliedSp : undefined
  const spDirection: ModifiedData['spDirection'] =
    face.type === 'ユニット' && sp !== undefined ? (sp > face.sp ? '上' : '下') : undefined
  const addedAttributes = [...new Set(applied.attributes)].filter(
    (attribute) => !face.attributes.includes(attribute),
  )
  // 移動方向と与えられた能力は、後から追加した項目なので、古いサーバのデータには無い。無ければ変更が無いものとして扱う。
  // 書かれたムーブアイコンと同じ向きへの置き換えは、変更が無いものとして扱う（ＢＰ・ＳＰと同じく、値で比較する）。
  const moveIcon =
    face.type === 'ユニット' &&
    applied.moveIcon !== undefined &&
    (applied.moveIcon.length !== face.moveIcon.length || applied.moveIcon.some((direction) => !face.moveIcon.includes(direction)))
      ? applied.moveIcon
      : undefined
  // 効果の支配者は後から追加した項目で、古いサーバのデータには無い。無ければ、期限を元の文のまま表示する。
  const grantedAbilities = (applied.grantedAbilities ?? []).map(({ text, until, effectController }) => ({
    text,
    until: until === undefined || effectController === undefined ? until : (durationForViewer(until, effectController === viewer) ?? until),
  }))
  if (
    bp === undefined &&
    sp === undefined &&
    addedAttributes.length === 0 &&
    moveIcon === undefined &&
    grantedAbilities.length === 0
  ) {
    return undefined
  }

  return { bp, bpDirection, sp, spDirection, addedAttributes, moveIcon, grantedAbilities }
}

/**
 * 継続効果を適用した後のキーワード能力の並び（ADR-0036）。盤面が送ってきたものを、そのまま渡す。
 *
 * 後から足した項目なので、古いサーバのデータには無い。無ければ、どのカードも書かれた
 * キーワード能力のままとして扱う（`modifiedDataOf` の `sp` と同じ備え）。
 */
function effectiveKeywordsOf(board: WirePerspective): readonly EffectiveKeywords[] {
  const sent: readonly EffectiveKeywords[] | undefined = board.effectiveKeywords
  return sent ?? []
}

/**
 * 期限を、見る人に向けた言葉にする（ADR-0065・ADR-0088）。`mine` は、効果の支配者が見る人自身か。
 * 期限には「次の」を付けず、誰のターンかだけを言う。この画面が知らない値（#285）は `undefined` を返し、
 * どう扱うかは呼ぶ側が決定する。支配者の相手のターンに作成された効果の言い方は、決定していない。
 */
function durationForViewer(duration: Duration, mine: boolean): string | undefined {
  switch (duration) {
    case 'ターンの終わりまで':
      return 'ターンの終わりまで'
    case '次の相手のターンの終わりまで':
      return mine ? '相手のターンの終わりまで' : 'こちらのターンの終わりまで'
    default:
      duration satisfies never
      return undefined
  }
}

/** 操作ログと演出の帯の、継続効果の期限の言葉。この画面が知らない値は、届いた文のまま表示する。 */
function continuousDuration(duration: Duration, controller: Player, viewer: Player): string {
  return durationForViewer(duration, controller === viewer) ?? duration
}

/**
 * 作成された誘発型能力の、いつ何をするかの文を、見る人に向けた言葉にする（ADR-0063・ADR-0065）。
 *
 * 能力の支配者が見る人自身なら、主語を書かず、支配者を「自分の」、その相手を「相手の」と言う。支配者が
 * 見る人の相手なら、行頭に主語「相手は、」を書き、支配者を「自身の」、見る人を「こちらの」と言う
 * （主語を書いた文の「自分の」「相手の」は、主語から見た言い方にも読めるため）。
 *
 * 期限を持つ能力は「〈期限〉、〈誘発イベント〉、〈何をするか〉」と言い、期限には「次の」を付けない。
 * 誰のターンとも書かれていない「ターンの終わり」は「ターンの終わりに」。この画面が知らない種類（#285）は、
 * 読めなかったことを呼ぶ側に返す。`doing` は何をするかの文で、対象のカードがあれば、その名前を含む。
 */
export function createdAbilityText(
  trigger: CreatedTrigger,
  duration: Duration | undefined,
  controller: Player,
  viewer: Player,
  doing: string,
): string | undefined {
  const mine = controller === viewer
  const self = mine ? '自分' : '自身'
  const other = mine ? '相手' : 'こちら'

  let when: string
  switch (trigger) {
    case 'あなたのターンの終わり':
      when = `${self}のターンの終わりに`
      break
    case 'ターンの終わり':
      when = 'ターンの終わりに'
      break
    case 'あなたのカードがスマッシュゾーンに置かれた時':
      when = `${self}のカードがスマッシュゾーンに置かれるたびに`
      break
    default:
      trigger satisfies never
      return undefined
  }

  let until = ''
  if (duration !== undefined) {
    const phrase = durationForViewer(duration, mine)
    if (phrase === undefined) return undefined
    until = `${phrase}、`
  }

  return `${mine ? '' : '相手は、'}${until}${when}、${doing}`
}

/**
 * 盤面にある、作成された誘発型能力を、対象のカードごとにまとめる（ADR-0063）。作成された順を保つ。
 * 読めない種類の能力（#285）は含めない。能力が無ければ、名前の表を作成せずに空を返す。
 */
function pendingAbilitiesIn(
  board: WirePerspective,
  names?: ReadonlyMap<CardId, string>,
): ReadonlyMap<CardId, readonly PendingAbilityView[]> {
  const created: readonly WirePerspective['createdAbilities'][number][] = board.createdAbilities
  if (created.length === 0) return new Map()

  const known = names ?? namesIn(board)
  const grouped = new Map<CardId, PendingAbilityView[]>()
  for (const each of created) {
    const text = createdAbilityText(each.trigger, undefined, each.controller, board.viewer, `このカードを${each.description}`)
    if (text === undefined) continue

    const by = each.createdBy === undefined || each.createdBy === each.affecting ? undefined : known.get(each.createdBy)
    grouped.set(each.affecting, [...(grouped.get(each.affecting) ?? []), { text, by }])
  }

  return grouped
}

/** カードの詳細の「＋」の行で言うキーワード能力。プランに関わるものと、与えられる種類（`GrantableKeyword`）。 */
export type GrantedKeyword = PlanKeyword | GrantableKeyword

/**
 * 与えられたキーワード能力の、カードの詳細に追加する行の文（書かれたテキストと同じ文）。
 *
 * 与えられるのは「夢」と「元気」（エンジンの `GrantableAbility`）で、与えられる種類が増えたら、ここに文を追加する。
 * 知らない種類は、キーワードの名前だけを返す。
 */
export function grantedKeywordText(keyword: GrantedKeyword): string {
  switch (keyword) {
    case '夢':
      return '夢（プランゾーンからプレイできる）'
    case '元気':
      return '元気（元気がない敵に先にダメージを与える）'
    default:
      return keyword
  }
}

function faceUpView(
  instance: WireCardInstance,
  viewer: Player,
  effective: readonly EffectiveUnitData[] = [],
  effectiveKeywords: readonly EffectiveKeywords[] = [],
  pending: ReadonlyMap<CardId, readonly PendingAbilityView[]> = new Map(),
): CardView {
  const modified = modifiedDataOf(instance, viewer, effective)
  const face = instance.card
  // 与えられた能力を含めた並びで、書かれたキーワード能力と同じアイコンを表示する（ADR-0027）。与えられた分には宝石を付けて見分ける（ADR-0073）。
  const applied = effectiveKeywords.find((each) => each.card === instance.id)
  const written = face.keywords ?? []
  // プランゾーンのカードの分は、適用した後の並びのうち、書かれていないもの。スクエアのユニットの分は、盤面が
  // 与えられた分だけを送る。何が与えられるかは盤面が決定していて、ここでは並べるだけである（ADR-0010）。
  const grantedToPlan = applied === undefined ? [] : applied.keywords.filter((keyword) => !written.includes(keyword))
  const grantedOnSquare = effective.find((each) => each.card === instance.id)?.grantedKeywords ?? []
  const grantedKeywords: readonly GrantedKeyword[] = [...new Set<GrantedKeyword>([...grantedToPlan, ...grantedOnSquare])]

  return {
    kind: '表',
    id: instance.id,
    trackingId: instance.trackingId,
    controlledBy: whoseLabel(viewer, instance.controller),
    // 持ち主と支配者は食い違いうる。同じなら出さない（#91 と同じ「変わったところだけ出す」考え方）。
    ownedBy: instance.owner === instance.controller ? undefined : whoseLabel(viewer, instance.owner),
    modified,
    ...faceFieldsOf(face),
    ...(applied === undefined ? {} : { keywords: applied.keywords }),
    grantedKeywords,
    pending: pending.get(instance.id) ?? [],
    orientation: instance.orientation,
    damage: instance.damage,
  }
}

/**
 * ゾーンに並ぶ 1 枚。
 *
 * 裏向きのカードには置き場所を持たせる（#127）。届いた並びの何番目かがそのまま位置になる
 * （`protocol.ts` の `WireCardPosition`）ので、数え直さない。
 */
function cardView(
  card: WireVisibleCard,
  viewer: Player,
  at: WireCardPosition,
  effectiveKeywords: readonly EffectiveKeywords[],
  pending: ReadonlyMap<CardId, readonly PendingAbilityView[]>,
): CardView {
  return card.kind === '見えている'
    ? { ...faceUpView(card.instance, viewer, [], effectiveKeywords, pending), trackingId: card.trackingId }
    : { kind: '裏', trackingId: card.trackingId, orientation: card.orientation, at }
}

/**
 * いま規定によって表向きに置かれているカードの識別子（総合ルール 第3部 第19章 1）。#102。
 *
 * 希望ステップの間だけ、スマッシュゾーンに表向きのカードが 1 枚ある。これはスマッシュでは
 * ない（同 第2部 第21章 7-2）ので、枚数から外す。エンジンが数えるところ（`smash.ts` の
 * `smashesOf`）と同じ数え方にしている。
 */
function faceUpInSmashZone(board: WirePerspective): readonly CardId[] {
  return board.smashJudgments.flatMap((judgment) => (judgment.faceUp === undefined ? [] : [judgment.faceUp]))
}

function zoneView(
  board: WirePerspective,
  owner: Player,
  zone: PlayerZone,
  pending: ReadonlyMap<CardId, readonly PendingAbilityView[]>,
): ZoneView {
  const cards = board.zones[owner][zone]
  const faceUp = zone === 'スマッシュゾーン' ? faceUpInSmashZone(board) : []
  const counted = cards.filter((card) => !(card.kind === '見えている' && faceUp.includes(card.instance.id)))

  return {
    zone,
    count: counted.length,
    cards: COUNTED_ZONES.includes(zone)
      ? []
      : cards.map((card, index) =>
          cardView(card, board.viewer, { player: owner, zone, index }, effectiveKeywordsOf(board), pending),
        ),
  }
}

/** そのプレイヤーが見る人自身か、相手か。 */
function whoseLabel(viewer: Player, player: Player): '自分' | '相手' {
  return player === viewer ? '自分' : '相手'
}

/** 見る人自身のものか、相手のものか。 */
function whoseOf(board: WirePerspective, player: Player): '自分' | '相手' {
  return whoseLabel(board.viewer, player)
}

function sideView(
  board: WirePerspective,
  player: Player,
  pending: ReadonlyMap<CardId, readonly PendingAbilityView[]>,
): SideView {
  return {
    player,
    whose: whoseOf(board, player),
    damage: board.damage[player],
    zones: ZONE_ORDER.map((zone) => zoneView(board, player, zone, pending)),
  }
}

/**
 * 見る人の向きに直したスクエアの並び。
 *
 * 盤面はどちらのプレイヤーから見ても同じ行・列で届く（`board.ts` の `Square`）が、画面では
 * 見る人の味方エリアを下に置きたい。行と列を見る人から見た向きに折り返すのは
 * `squareFromView` がすでに知っているので、それを使う。折り返した後の行 0 が見る人の手前
 * なので、画面では上下を逆にして並べる。
 */
function squareViews(
  board: WirePerspective,
  pending: ReadonlyMap<CardId, readonly PendingAbilityView[]>,
): readonly (readonly SquareView[])[] {
  const seen = (row: SquareIndex, column: SquareIndex): Square => squareFromView(board.viewer, { row, column })

  return [...SQUARE_INDEXES].reverse().map((row) =>
    SQUARE_INDEXES.map((column): SquareView => {
      const square = seen(row, column)
      return {
        square,
        area: areaOf(board.viewer, square),
        // 継続効果を適用した後のデータを持つのは、スクエアにいるユニットだけである（#91）。
        cards: opponentFirst(
          board.squares[indexOfSquare(square)]?.map((card) =>
            faceUpView(card, board.viewer, board.effective, undefined, pending),
          ) ?? [],
        ),
      }
    }),
  )
}

/**
 * スクエアのユニットを、相手のもの・自分のものの順に並べ直す。同じ側どうしは届いた順のまま。
 *
 * 2 体が並ぶのはバトル中である。届く順は置かれた順で、攻撃したユニットが後に来る
 * （`putOnSquare`）。そのままだと、どちらが攻撃したかで上下が入れ替わる。盤面の相手の側が
 * 上なのに合わせて、相手を先にする（ADR-0027）。
 */
function opponentFirst(cards: readonly CardView[]): readonly CardView[] {
  const rank = (card: CardView): number => (card.kind === '表' && card.controlledBy === '自分' ? 1 : 0)
  return [...cards].sort((a, b) => rank(a) - rank(b))
}

/** 「第3ターン」の 1 行。 */
function turnNumberLine(board: WirePerspective): string {
  return `第${board.turn.number}ターン`
}

/**
 * 「自分のターン・相手の優先権」のような 1 行。
 *
 * フェイズの名前は一覧（`phaseViews`）のほうに出るので、ここでは重ねて言わない。
 *
 * 自分が優先権を持っていて、自分の効果で相手が選んでいる時は「自分のターン・相手が選択中」と言う（対戦画面の仕様書の
 * 「相手を待っている間」）。相手が優先権を持つ時は、相手が自分の手の途中で選んでいても、今のまま「相手の優先権」と
 * 言う。選びかけてやめたことを、表示の違いから分からないようにするためである。
 */
function priorityLine(board: WirePerspective, opponentChoosing: boolean): string {
  const whose = (player: Player): string => whoseOf(board, player)
  const holding = board.turn.priority === board.viewer && opponentChoosing ? '相手が選択中' : `${whose(board.turn.priority)}の優先権`

  return `${whose(board.turn.active)}のターン・${holding}`
}

/**
 * 発生しているバトル。
 *
 * バトル中のバトル（総合ルール 第3部 第11章 2-1）で複数が同時に進行している場合、並びの
 * 最後（今処理中のもの）だけを見せる。待機中のバトルも見せるのは #165 のスコープ。
 */
function battleView(board: WirePerspective): BattleView | undefined {
  const battle = board.battles.at(-1)
  if (battle === undefined) return undefined

  return {
    square: battle.square,
    where: squareLabel(board.viewer, battle.square),
    place: `${areaOf(board.viewer, battle.square)}・${'左中右'[LINES.indexOf(lineOf(board.viewer, battle.square))]}`,
    step: battle.step,
  }
}

/**
 * 発生しているスマッシュ判定（総合ルール 第3部 第17章）。#102。
 *
 * 届いているものをそのまま並べる（`wire.ts` の `smashJudgments`）。通信の形式は変えていない。
 */
function smashJudgmentViews(
  board: WirePerspective,
  names: ReadonlyMap<CardId, string>,
): readonly SmashJudgmentView[] {
  return board.smashJudgments.map((judgment) => ({
    whose: whoseOf(board, judgment.player),
    step: judgment.step,
    repeats: judgment.repeats,
    // 回復ステップの間は 0 で届く（`smash.ts` の `SmashJudgment.round`）。まだ 1 回目に
    // 入っていないので、回数として出さない。
    round: judgment.round === 0 ? undefined : judgment.round,
  }))
}

/**
 * 今進めている手順。後から始まったほうを先に処理する（総合ルール 第3部 第11章 2-2、第3部 第17章 2-1）。
 *
 * 始まった順は、エンジンが手順を進める時と同じ値（`startedAt`。始まった時のログの件数）で比べる。
 */
function currentProcedure({ battles, smashJudgments }: WirePerspective): BoardView['procedure'] {
  const [battle, judgment] = [battles.at(-1), smashJudgments.at(-1)]
  if (judgment !== undefined && (battle === undefined || judgment.startedAt > battle.startedAt)) return 'スマッシュ判定'

  return battle === undefined ? undefined : 'バトル'
}

/** 解決を待っている能力の並び。 */
function abilityViews(
  board: WirePerspective,
  abilities: readonly { readonly controller: Player; readonly source: CardId | undefined }[],
  names: ReadonlyMap<CardId, string>,
): readonly AbilityView[] {
  return abilities.map((ability) => ({
    whose: whoseOf(board, ability.controller),
    source: ability.source === undefined ? undefined : nameOf(names, ability.source),
  }))
}

/** 決着していれば、その言い方と勝敗の種類。 */
function resultLine(board: WirePerspective): ResultView | undefined {
  if (board.result === undefined) return undefined

  const kind = resultKindOf(board.result, board.viewer)
  return { label: kind, kind, reasons: defeatReasons(board.result, board.viewer) }
}

/** 決着した勝敗の種類を、見る人から見た言い方にする。勝利は金、敗北は寒色、引き分けは灰色の配色になる（ADR-0027）。 */
function resultKindOf(result: WireDuelResult, viewer: Player): ResultView['kind'] {
  if (result.kind === '引き分け') return '引き分け'

  return result.winner === viewer ? '勝利' : '敗北'
}

/**
 * 相手が何をして、いま優先権が回ってきたのか（#147）。読み取れなければ `undefined`。
 *
 * 出すのは 1 手だけである。 相手のユニットが味方エリアに移動してきた、のようなその場で
 * 割り込むかどうかを決める材料が要る場面のためのもので、そこまでの経過を並べるものではない。
 * 経過は操作ログ（#95）にあり、ログは過去の記録である（ADR-0011）。
 *
 * 行動の後は非アクティブプレイヤーが優先権を得る（`action.ts` の `grantPriorityToInactive`）
 * ので、相手のターンに優先権が来たなら、その直前の 1 手がここに入っている。バンクの解決や
 * ステップの進行で優先権が来た場合は行った手が無く、`undefined` になる——効果の解決は
 * カットイン（#104）が出しているので、ここで言うと二重になる。
 *
 * ログとは言い方を変えている。ログは起きたことを短く積む一覧で、こちらは打つ手を決める前に
 * 1 度だけ読む文である。
 *
 * 見えていないものの名前を作らない（#95）。名指しが落ちていれば（`perspective.ts`）、
 * 名前のところを省いた言い方になる。相手に伝わる情報は増えない（#97）。
 */
export function priorityReason(board: WirePerspective, fresh: readonly WireLoggedEvent[]): string | undefined {
  const names = namesIn(board)
  const taken = fresh
    .map(({ event }) => event)
    .filter((event) => event.kind === '行動した' && event.player !== board.viewer)
    .at(-1)
  if (taken === undefined || taken.kind !== '行動した') return undefined

  const name = taken.card === undefined ? undefined : names.get(taken.card)
  const where = taken.square === undefined ? undefined : squareLabel(board.viewer, taken.square)
  const did = didLine(taken.action, name, where, '優先権が来た理由')

  return did === undefined ? undefined : `相手が${did}`
}

/**
 * 行った手 1 つを、何をしたのかの文にする（#147）。
 *
 * 名前が落ちていれば、名前のところを省いた言い方にする。「不明なカード」とは書かない
 * （#95）——名指しが落ちたのか、そもそもカードを指していない手なのかは、届いたものからは
 * 見分けられない。
 *
 * 操作ログ（ADR-0051）と、優先権が来た理由の一文（#147）とで、同じ言葉を使う。ログは起きたことを
 * 積む一覧なので「〜した」で言い切り、優先権が来た理由は 1 度だけ読ませる文なので「〜しました」にする。
 */
function didLine(
  action: LegalAction['kind'],
  name: string | undefined,
  where: string | undefined,
  into: 'ログ' | '優先権が来た理由',
): string | undefined {
  const it = name === undefined ? undefined : `${name}を`
  const did = (polite: string, plain: string): string => (into === 'ログ' ? plain : polite)
  switch (action) {
    // 放棄はログに積まれない（engine の `log.ts` の `recordAction` が受け取らない）ので、ここには来ない。
    case '優先権を放棄する':
      return undefined
    case 'プランする':
      return did('プランしました', 'プランした')
    case 'エネルギーを置く':
      return `${it ?? 'カードを'}エネルギーゾーンに${did('置きました', '置いた')}`
    case 'カードをプレイする':
      return `${it ?? 'カードを'}${where === undefined ? '' : `${where}に`}${did('プレイしました', 'プレイした')}`
    case 'ユニットを移動する':
      return `${it ?? 'ユニットを'}${where === undefined ? '' : `${where}に`}${did('移動させました', '移動させた')}`
    case 'スマッシュする':
      return `${name === undefined ? '' : `${name}で`}${did('スマッシュしました', 'スマッシュした')}`
    case 'トラップとしてプレイする':
      return `${it ?? 'カードを'}トラップとして${did('プレイしました', 'プレイした')}`
    case 'トラップを発動する':
      return `${it ?? 'トラップを'}${did('発動しました', '発動した')}`
    case 'トラップを廃棄する':
      return `${it ?? 'トラップを'}${did('廃棄しました', '廃棄した')}`
    case '「勇気」を起動する':
      // 「勇気」は自身を捨札にして起動する（総合ルール 第5部 第2章 2）。捨札にした分はコストの行として
      // 積まれない（`activate.ts` の `payActivationCost`）ので、ログではここで言い、まとめた行から
      // 何を支払ったかが読めるようにする。優先権が来た理由は直前の手が分かれば足りるので言わない。
      if (into === 'ログ') return `${name === undefined ? '' : `${name}を捨札にして`}「勇気」を起動した`
      return `${name === undefined ? '' : `${name}の`}「勇気」を起動しました`
    case '起動型能力を起動する':
      return `${name === undefined ? '' : `${name}の`}能力を${did('起動しました', '起動した')}`
  }
}

/**
 * 届いたログの長さに合わせた、開いているまとまり（`LogLine` の `fold` の `key`）。巻き戻した（「ひとつ戻る」・
 * 「取り消す」）盤面が届いたら、巻き戻されたログの位置のまとまりを閉じたことにする。残すと、続く別の手で同じ位置に
 * できたまとまりが、勝手に開いて表示される。確定して残っている位置のまとまりは、開いたままにする。
 */
export function openGroupsWithin(open: ReadonlySet<number>, logLength: number): ReadonlySet<number> {
  const kept = [...open].filter((key) => key < logLength)
  return kept.length === open.size ? open : new Set(kept)
}

/**
 * 起きたできごとを、読める行にする（#95）。
 *
 * 名指しされていないカードは、そのまま出さない。「不明なカード」とも書かない。
 * 名指しが落ちたのか、そもそもカードを指していないできごとなのかは、届いたものからは
 * 見分けられない（`log.ts` の `DuelEvent`）。分からないことを書き分けようとしない。
 * ただし「選ぶ」だけは、選ばないことを選んだ時に印（`declined`）が付く（`log.ts`）ので、
 * 「選択しなかった」と出す。印が無く、カード・スクエア・エリアのどれも指していない行は、選ばれたのが
 * 見る人に見えないカードなので、行を出さない（`OMITTED`）。
 *
 * 新しいものを先頭にする（#111）。 `board.log` 自体は起きた順（古いものが先）のままで、
 * 並べ替えるのはここだけである。最新を確認するのに毎回下までスクロールしなくて済む。
 */
export function logLines(board: WirePerspective, choosing = false): readonly LogLine[] {
  const names = namesIn(board)
  const whose = (player: Player): '自分' | '相手' => whoseOf(board, player)
  /** 名指しされているなら、その名前。名指しされていなければ `undefined`。 */
  const named = (card: CardId | undefined): string | undefined =>
    card === undefined ? undefined : nameOf(names, card)

  // 落とす行とまとめる行は、まとめの行（`summaryLinesOf`）でも使うので、1 度だけ組み立てて渡す。
  const events = board.log.map(({ event }) => event)
  const grouped = continuousLineGroups(events)
  const into = new Map<WireDuelEvent, WireDuelEvent>()
  const folded = foldedInstructions(events, named, board.viewer, choosing, into, grouped)
  const headed = resolutionsHeadedByActions(events)
  const { summaries, members } = summaryLinesOf(board, choosing, { folded, into, grouped })

  const lines = withCostsJoined(board.log)
    .flatMap((entry) => {
      const { event, during } = entry.kind === '手' ? entry.action : entry.entry
      const summary = summaries.get(event)
      const member = members.get(event)
      const summaryLine: readonly LinePart[] =
        summary === undefined || event.kind !== '命令を実行した' ? [] : [{ whose: whose(event.controller), text: summary.text, fold: { key: summary.key, role: 'まとめ', count: summary.count } }]
      const own = (summary?.replaces === true ? [] : linesOf(event)).map((line) =>
        member === undefined ? line : { ...line, fold: { key: member.key, role: '1体' as const, count: member.count } },
      )
      const parts = entry.kind === '手' ? [paidActionLine(entry.costs, entry.action.event)] : [...summaryLine, ...own]
      return parts.map((line): LogLine => ({ ...line, kind: line.kind ?? 'できごと', depth: depthOf(event, during) }))
    })
    .reverse()
  return withSummariesOnTop(lines)

  /**
   * コストを支払って行った手を、1 行の文にする（ADR-0051）。
   *
   * コストは、手の文の前に「〜をフリーズし、」として付ける。スマッシュは持ち主からも名前が見えない
   * （総合ルール 第2部 第21章 7-3）ので、枚数で言う。名指しの落ちたコストも同じく枚数で言い、名前を
   * 作り出さない（#95）。名前の見えるものを記録の順に並べ、枚数で言うものはまとめてその後ろに置く。
   * 枚数は 1 か所にまとめないと、同じ「スマッシュ1枚」が何度も並ぶためである。
   *
   * 字下げは手の行の深さに合わせる。コストと手は同じ行動の中で続けて積まれるので、深さは変わらない。
   */
  function paidActionLine(costs: readonly CostPaid[], action: ActionTaken): LinePart {
    const smashes = costs.filter((cost) => cost.zone === 'スマッシュゾーン').length
    const shown = costs.flatMap((cost) => {
      const name = cost.zone === 'スマッシュゾーン' ? undefined : named(cost.card)
      return name === undefined ? [] : [name]
    })
    const hidden = costs.length - smashes - shown.length
    const paid = [
      ...shown,
      ...(hidden > 0 ? [`カード${hidden}枚`] : []),
      ...(smashes > 0 ? [`スマッシュ${smashes}枚`] : []),
    ]
    return { whose: whose(action.player), text: `${paid.join('、')}をフリーズし、${actionText(action)}` }
  }

  /** 行った手 1 つの文。 */
  function actionText(event: ActionTaken): string {
    const square = event.square === undefined ? undefined : squareLabel(board.viewer, event.square)
    // 「決意」を使用したプレイは、置き先の前に添える（ADR-0087）。使用していない手の文は変化しない。
    const where = square === undefined || event.determination !== true ? square : `「決意」で${square}`
    return didLine(event.action, named(event.card), where, 'ログ') ?? event.action
  }

  /**
   * できごと 1 つを、字下げを別にした行にする。
   *
   * 1 つのできごとが何行かになることがある。 進行はエンジンにとって 1 つの遷移
   * （`log.ts` の `進行が変わった`）だが、ターンの境目は「終わり」と「始まり」を分けて
   * 読ませたい。リリース（同 `リリースした`）も 1 つの特別な行動だが、ゾーンごとに分けて
   * 読ませたい。どちらも 1 件のできごとからまとめて作るので、行の前後が入れ替わることは
   * ない。何行で見せるかを決めるのはここである。
   */
  function linesOf(event: WireDuelEvent): readonly LinePart[] {
    switch (event.kind) {
      case '進行が変わった':
        return progressLines(event.from, event.to, whose)
      case 'リリースした':
        return event.released.map((from) => ({
          whose: whose(event.player),
          text: `リリース（${orientedZoneLabel(from.zone)}）：${cardsLabel(from.count, from.cards, named)}`,
        }))
      default: {
        const line = logLineOf(event)
        return line === undefined ? [] : [line]
      }
    }
  }

  /** 1 行にしかならないできごと 1 つを、字下げを別にした 1 行にする。 */
  function logLineOf(event: Exclude<WireDuelEvent, { kind: '進行が変わった' | 'リリースした' }>): LinePart | undefined {
    switch (event.kind) {
      case '行動した':
        return { whose: whose(event.player), text: actionText(event) }
      case '能力を解決した': {
        if (headed.has(event)) return undefined
        const source = named(event.source)
        return { whose: whose(event.controller), text: source === undefined ? event.via : `${event.via}：${source}` }
      }
      case '能力が無効化された': {
        const source = named(event.source)
        const subject = source === undefined ? '能力' : `${source}の能力`
        return { whose: whose(event.controller), text: `${subject}は、条件を満たさなかったため無効になった` }
      }
      case '命令を実行した': {
        if (folded.has(event)) return undefined
        // 知らない種類の命令は、知らない種類のできごとと同じ行にする。支配者は届いているが、
        // 同じ文が 2 通りの見た目で出ないよう、誰のものかは言わない。
        const text = instructionLine(event.instruction, board, named, whose, event.controller, grouped.first.get(event))
        if (text === OMITTED) return undefined
        return text === undefined
          ? { whose: undefined, text: UNREADABLE_LOG }
          : { whose: whose(event.controller), text }
      }
      case 'ダメージを受けた':
        return { whose: whose(event.player), text: `${event.amount}ダメージを受けた` }
      // フェイズやステップの始めに自動で行われる処理（#157）。行われた時しか届かない
      // ので、「行われなかった」を言い分ける必要はここに無い（`log.ts` の `リリースした`）。
      // リリースだけはゾーンごとに分けて何行かになるので、`linesOf` の側にある。
      case 'カードを引いた': {
        const name = named(event.card)
        return { whose: whose(event.player), text: `カードを引いた${name === undefined ? '' : `：${name}`}` }
      }
      // 両者のカードとプレイヤーからまとめて取り除かれるので、誰のものでもない。
      case 'ダメージが取り除かれた':
        return { whose: undefined, text: 'ダメージが取り除かれた' }
      // ダメージの除去と同時に起こるが、別のできごととして届く。名前は 1 度だけ出し、区切りは
      // 「、」にする（カード名に「・」が入るため。#171）。見えない対象は並びから外れて届くので、
      // 1 枚も名指しできなければ、名前を添えない。
      case '継続効果が終了した': {
        const cards = [...new Set(event.effects.map(({ card }) => named(card)))].filter(
          (name): name is string => name !== undefined,
        )
        return {
          whose: undefined,
          text: `ターンの終わりまでの効果が終わった${cards.length === 0 ? '' : `：${cards.join('、')}`}`,
        }
      }
      case 'ダメージを回復した':
        return { whose: whose(event.player), text: `${event.amount}ダメージを回復した` }
      case 'バトルが始まった': {
        const where = squareLabel(board.viewer, event.square)
        const units = [named(event.attacker), named(event.attacked)].filter((name) => name !== undefined)
        return separator('===', undefined, `バトル開始（${where}）${units.length === 0 ? '' : `：${units.join(' と ')}`}`)
      }
      case 'バトルダメージを与えた':
        return { whose: undefined, text: about(named(event.to), 'に', `${event.amount}バトルダメージ`) }
      case 'バトルが終わった':
        // 勝敗はここでは言わない。決まったのはバトル終了ステップの始めである（#160）。
        return separator('===', undefined, 'バトル終了')
      case 'バトルの勝敗が決まった': {
        // 勝者の支配者も引くので、名前だけでなく盤面のカードそのものを探す（#111）。
        const result = 'バトル結果'
        if (event.winner === undefined) return { whose: undefined, text: `${result}：引き分け` }
        const winner = namableInstanceOf(board, event.winner)
        const text =
          winner === undefined ? result : `${result}：${whose(winner.controller)}の${winner.card.name}の勝ち`
        return { whose: undefined, text }
      }
      case 'ルールで捨札に置かれた': {
        const cards = event.cards.map((card) => nameOf(names, card))
        return { whose: undefined, text: `ルールで捨札：${cards.join('、')}` }
      }
      case '決着した':
        return { whose: undefined, text: resultLogText(event.result, board.viewer) }
      case 'コストを支払った': {
        // スマッシュは裏向きで、持ち主からも見られない（総合ルール 第2部 第21章 7-3）ので
        // 名前を出しようが無い。かわりにゾーンの名前で言う。
        if (event.zone === 'スマッシュゾーン') {
          return { whose: whose(event.player), text: 'コストとしてスマッシュをフリーズした' }
        }
        return { whose: whose(event.player), text: about(named(event.card), 'を', 'コストとしてフリーズした') }
      }
      case 'プランをめくった': {
        const revealed = named(event.card)
        const discarded = named(event.discarded)
        const text = `${revealed === undefined ? 'プランをめくった' : `プランをめくった：${revealed}`}${
          discarded === undefined ? '' : `（${discarded}を捨札へ）`
        }`
        return { whose: whose(event.player), text }
      }
      // 裏返された後も名前を持ち続ける（`log.ts` の `DuelEvent`）ので、盤面から引き直さない。
      case '希望ステップでめくった':
        return { whose: whose(event.player), text: `${event.name}を希望ステップでめくった` }
      // スマッシュが確定するのはここである（総合ルール 第3部 第20章 1、#467）。数は、裏返した後のそのプレイヤーの
      // スマッシュの数。裏返すカードが無かった時も、増えなかったことが分かるように 1 行を出力する。
      case '確定ステップで裏返した':
        return {
          whose: whose(event.player),
          text:
            event.name === undefined
              ? `裏返すカードは無かった。スマッシュは${event.smashes}のまま`
              : `${event.name}を裏返した。スマッシュが${event.smashes}になった`,
        }
      // 手順とステップの区切り（#133）。誰のものかは文の中で言う。 区切りの行は
      // どちらのプレイヤーのものでもない（`separator`）ので、色や見出しには載らない。
      // バトルに持ち主はいないが、スマッシュ判定はダメージを受けたプレイヤーのものであり、
      // 入れ子になった判定どうしを見分けるのに要る（総合ルール 第3部 第17章 2-2）。
      case 'バトルのステップが変わった':
        return separator('---', undefined, event.step)
      // 待機と復帰は区切りではない。手順そのものは続いていて、進む先が入れ替わっただけである。
      case 'バトルが待機中になった':
        return { whose: undefined, text: `バトル（${squareLabel(board.viewer, event.square)}）が待機中になった` }
      case 'バトルが戻った':
        return { whose: undefined, text: `バトル（${squareLabel(board.viewer, event.square)}）が戻った` }
      case 'スマッシュ判定が始まった':
        return separator('===', whose(event.player), `${whose(event.player)}のスマッシュ判定開始（${event.repeats} 回）`)
      case 'スマッシュ判定が終わった':
        return separator('===', whose(event.player), `${whose(event.player)}のスマッシュ判定終了`)
      case 'スマッシュ判定のステップが変わった':
        return separator(
          '---',
          whose(event.player),
          `${whose(event.player)}の${judgmentStepLabel(event.step, event.round)}`,
        )
      // 待機と復帰は区切りではない。手順そのものは続いていて、進む先が入れ替わっただけである。
      case 'スマッシュ判定が待機中になった':
        return { whose: whose(event.player), text: 'スマッシュ判定が待機中になった' }
      case 'スマッシュ判定が戻った':
        return { whose: whose(event.player), text: 'スマッシュ判定が戻った' }
      // この画面が知らない種類（#285）。サーバが先に新しくなると、開いたままの画面に届く。
      // 中身を読めないので、誰のものかも言わない。黙って飛ばすと、盤面が動いたのにログに何も
      // 無いことになるので、読めなかったことだけを 1 行にする。
      default:
        event satisfies never
        return { whose: undefined, text: UNREADABLE_LOG }
    }
  }
}

/**
 * この画面が知らない種類のできごと・命令を受け取った時に、ログに出す文（#285）。
 *
 * 画面は `main` へのマージで配られ、サーバは手で配る。配る順を守っても、開いたままのタブは
 * 古い画面のまま新しいサーバと話す。型の上では起きないが、届く。種類ごとの分岐が何も返さないと、
 * 行を作るところで落ちて盤面ごと描けなくなるので、分岐の最後で受ける。
 */
const UNREADABLE_LOG = '（表示できないログ）'

/**
 * 組み立て途中の 1 行（#133）。字下げは後から付く（`depthOf`）ので、ここには無い。
 *
 * 種類を書かなかった行は `できごと` になる。ふつうの行のほうが多く、書き分けたいのは
 * 区切りの側だけだからである。
 */
type LinePart = Omit<LogLine, 'kind' | 'depth'> & { readonly kind?: LogLine['kind'] }

type CostPaid = Extract<WireDuelEvent, { kind: 'コストを支払った' }>
type ActionTaken = Extract<WireDuelEvent, { kind: '行動した' }>

/**
 * ログの 1 件か、コストを支払って行った手 1 つ（ADR-0051）。
 *
 * 手の行は、その手のコストを支払った後に積まれる（ADR-0050）。`手` は、手の行と、その直前に続く
 * 同じプレイヤーのコストの行をまとめたものである。
 */
type JoinedEntry =
  | { readonly kind: 'できごと'; readonly entry: WireLoggedEvent }
  | {
      readonly kind: '手'
      readonly costs: readonly CostPaid[]
      readonly action: WireLoggedEvent & { readonly event: ActionTaken }
    }

/**
 * 同じプレイヤーのコストの行が続き、その直後に同じプレイヤーの手の行があれば、それらを 1 つにまとめる
 * （ADR-0051）。
 *
 * 手の行が続かないコストの行は、そのまま残す。コストを選んでいる間は、手の行がまだ積まれていない
 * （ADR-0050）ので、コストの行だけが出て、手が終わるとまとめた形に変わる。
 */
function withCostsJoined(log: readonly WireLoggedEvent[]): readonly JoinedEntry[] {
  const joined: JoinedEntry[] = []
  let index = 0
  while (index < log.length) {
    const costs: CostPaid[] = []
    let next = index
    for (let entry = log[next]; entry !== undefined; entry = log[++next]) {
      const { event } = entry
      if (event.kind !== 'コストを支払った' || (costs.length > 0 && event.player !== costs[0]?.player)) break
      costs.push(event)
    }

    const following = log[next]
    if (costs.length > 0 && following !== undefined && isActionBy(following, costs[0]?.player)) {
      joined.push({ kind: '手', costs, action: following })
      index = next + 1
    } else {
      const entry = log[index]
      if (entry !== undefined) joined.push({ kind: 'できごと', entry })
      index += 1
    }
  }
  return joined
}

/**
 * 手の行に続けて、その手のカードの効果の解決を始める時の、手と経路の組み合わせ（ADR-0077）。
 *
 * 手の行の直後に解決を始めたできごとが並んでも、組み合わせが合わなければ、別の解決として
 * 行を残す。手を追加した時に、ここへ書き忘れると型検査で失敗する。
 */
const RESOLUTION_VIA_OF_ACTION: Readonly<Record<ActionTaken['action'], ResolutionVia | undefined>> = {
  エネルギーを置く: undefined,
  カードをプレイする: 'プレイ',
  ユニットを移動する: undefined,
  スマッシュする: undefined,
  プランする: undefined,
  トラップとしてプレイする: undefined,
  トラップを発動する: '発動',
  トラップを廃棄する: undefined,
  '「勇気」を起動する': '起動',
  起動型能力を起動する: '起動',
  優先権を放棄する: undefined,
}

/**
 * 手の行が見出しを兼ねるので、行を出力しない、解決を始めたできごと（ADR-0077）。
 *
 * 手の行の直後に、同じプレイヤーが支配する、その手のカードの解決を始めたできごとが続いたものである。
 * その手のカードかは識別子で比べる。名前は別のカードどうしで重なることがある。
 *
 * 落とすのは行だけで、解決のまとまりの区切り（`foldedInstructions`・`continuousLineGroups`）と
 * カットイン（`cutInViews`）は、できごとをそのまま参照するので変化しない。
 */
function resolutionsHeadedByActions(events: readonly WireDuelEvent[]): ReadonlySet<WireDuelEvent> {
  const headed = new Set<WireDuelEvent>()
  events.forEach((event, at) => {
    const action = events[at - 1]
    if (event.kind !== '能力を解決した' || action?.kind !== '行動した') return
    if (action.player !== event.controller || action.card !== event.source) return
    // 続く解決が無い手（`undefined`）の後では、何も落とさない。経路の無いできごとが届いても、
    // `undefined` どうしを一致とみなさない。
    const via = RESOLUTION_VIA_OF_ACTION[action.action]
    if (via === undefined || via !== event.via) return
    headed.add(event)
  })
  return headed
}

/** そのプレイヤーの手の行か。 */
function isActionBy(entry: WireLoggedEvent, player: Player | undefined): entry is WireLoggedEvent & { readonly event: ActionTaken } {
  return entry.event.kind === '行動した' && entry.event.player === player
}

/**
 * 手順そのものの始まりと終わりを告げるできごと（`log.ts` の `DuelEvent`）。
 *
 * この 4 つだけは、その手順自身の深さに立つ。 積まれた時点の `during` にはまだ（もう）
 * 自分が入っていない（`log.ts` の `record`）ので、そのまま長さが深さになる。
 */
const PROCEDURE_EDGES = [
  'バトルが始まった',
  'バトルが終わった',
  'スマッシュ判定が始まった',
  'スマッシュ判定が終わった',
] as const satisfies readonly WireDuelEvent['kind'][]

/**
 * その行を字下げする深さ（#133）。
 *
 * 字下げが表すのは入れ子だけである。 バトルやスマッシュ判定が 1 つ進行しているだけなら、
 * それは進行の本筋であって脇に逸れた話ではないので、字下げしない。手順の中でさらに手順が
 * 始まった時（総合ルール 第3部 第11章 2-2、第17章 2-2）にだけ 1 つ深くなり、外側の手順が
 * 待機しているあいだの行がまとめて右へ寄る。
 *
 * 手順の始まりと終わりの行は、囲んでいる手順の中ではなくその手順自身の深さに立つ
 * （`PROCEDURE_EDGES`）。それ以外の行は自分を囲む手順の中にいるので、1 つ引く。
 */
function depthOf(event: WireDuelEvent, during: readonly Procedure[]): number {
  const edge: readonly string[] = PROCEDURE_EDGES
  return edge.includes(event.kind) ? during.length : Math.max(0, during.length - 1)
}

/**
 * 区切りの 1 行（#133）。ログは行が並び続けるものなので、どこで切れているのかを目で
 * 追えるようにする。
 *
 * `===` は進行と手順の境目——フェイズ・ターンの切り替わりと、バトル・スマッシュ判定の
 * 開始と終了。`---` はその中のステップの境目に使う。囲みが 2 種類あることで、手順ごと
 * 終わったのか、手順の中で次のステップに進んだだけなのかが読み分けられる。
 *
 * 誰のものかは文の中で言う。 区切りには「自分」「相手」の見出しを添えない
 * （画面の部品）——`=== 自分の第 2 ターン終了 ===` の手前にもう一度「自分」と表示されると
 * 二重になる。色は付くが、色だけで区別させないという決まりは文が受け持つ。
 */
function separator(rule: '===' | '---', whose: '自分' | '相手' | undefined, text: string): LinePart {
  return { kind: '区切り', whose, text: `${rule} ${text} ${rule}` }
}

/**
 * 進行が移り変わった行（#133）。
 *
 * 同じターンの中なら 1 行で、終わったフェイズと始まったフェイズを並べる。ターンの境目は
 * 2 行に割る。 終わったのはターンで、始まったのもターンであり、そのどちらもフェイズの
 * 終わり・始まりを兼ねている——1 行に詰めると、ターンが変わったことがフェイズの名前に
 * 埋もれる。積まれているできごとは 1 件のまま（`log.ts` の `進行が変わった`）なので、
 * 並べる順はここで決まりきっていて、新しい順に出しても（#111）2 行の前後は狂わない。
 *
 * `from` が無いのはデュエルが始まった時だけである（`setup.ts` の `prepareDuel`）。
 * 終わったものが無いので、始まりの 1 行だけになる。
 *
 * どの行も、そのターンを持つプレイヤーのものになる（総合ルール 第3部 第4章 1）。
 * ターンの境目の 2 行は、終わるほうと始まるほうで持ち主が入れ替わる。フェイズの移り変わりも
 * そのターンのものなので、同じターンの中なら 6 行とも同じ持ち主が続く。リカバリーフェイズの
 * やり直しの行（同じフェイズへの移り変わり）も、そのターンを持つプレイヤーのものになる。
 */
function progressLines(
  from: Progress | undefined,
  to: Progress,
  whose: (player: Player) => '自分' | '相手',
): readonly LinePart[] {
  const turnLine = (at: Progress, edge: '開始' | '終了'): LinePart =>
    separator('===', whose(at.active), `${whose(at.active)}の第 ${at.turn} ターン${edge}（${at.phase}${edge}）`)

  if (from === undefined) return [turnLine(to, '開始')]
  // 同じターンの同じフェイズへの移り変わりは、リカバリーフェイズのやり直しである（`log.ts` の
  // `進行が変わった`）。フェイズは終わっていないので、「終了」とは言わない。
  if (from.turn === to.turn && from.active === to.active && from.phase === to.phase) {
    return [separator('===', whose(to.active), `${whose(to.active)}の${to.phase}開始（再）`)]
  }
  if (from.turn === to.turn && from.active === to.active) {
    return [separator('===', whose(to.active), `${whose(to.active)}の${from.phase}終了／${to.phase}開始`)]
  }
  return [turnLine(from, '終了'), turnLine(to, '開始')]
}

/**
 * スマッシュ判定のステップの呼び名（総合ルール 第3部 第17章 3）。
 *
 * 繰り返して区別が必要な希望ステップと確定ステップは「第１希望ステップ」のように表現する
 * （同）。条文の見た目に揃えて全角の数字を使う。 バトルのステップ（`battle.ts` の
 * `BATTLE_STEPS`）が条文の呼び名をそのまま値として持っているので、並べた時にそちらだけ
 * 全角になっていると別のものに見える。回復ステップは 1 回だけなので数字が付かない。
 */
function judgmentStepLabel(step: SmashJudgmentStep, round: number): string {
  return round === 0 ? step : `第${fullWidthDigits(round)}${step}`
}

/** 数字を全角にする。 */
function fullWidthDigits(value: number): string {
  return String(value).replace(/[0-9]/g, (digit) => '０１２３４５６７８９'[Number(digit)] ?? digit)
}

/**
 * 名前が分かっていれば「◯◯を破壊した」の形にする。名指しされていなければ、そのまま出す。
 *
 * 助詞を呼ぶ側から渡すのは、名前が落ちた時に助詞だけが残らないようにするためである。
 */
function about(name: string | undefined, particle: 'を' | 'に' | 'は', text: string): string {
  return name === undefined ? text : `${name}${particle}${text}`
}

/**
 * 継続効果が何を変えるか。ＢＰの変更は `BP+2000`、`BP-1000`、ＳＰの変更は `SP+1000` の形
 * （符号は常に付ける）。能力の付与は `「夢」を得た` の形で、期限と続けて
 * 「〈カード名〉はターンの終わりまで「夢」を得た」と読める。
 *
 * 種類ごとに分ける。エンジンが種類を足すと、ここで画面の型検査が止まる。この画面が知らない
 * 種類は、誤った文を作り出さず、読めなかったことを呼ぶ側に返す（#285、`UNREADABLE_LOG`）。
 */
function continuousChangeLabel(change: LoggedContinuousChange): string | undefined {
  switch (change.kind) {
    case 'ＢＰの変更':
      return `BP${signed(change.amount)}`
    case 'ＳＰの変更':
      return `SP${signed(change.amount)}`
    case '能力の付与':
      return `「${change.keyword}」を得た`
    case '誘発型能力の付与':
    case '移動を妨げる能力の付与':
      return `「${change.description}」を得た`
    case '移動方向の変更':
      return `移動方向が${arrowsOf(change.directions)}になった`
    default:
      change satisfies never
      return undefined
  }
}

/** 移動方向を矢印で言う。上は↑、下は↓、左は←、右は→である。 */
function arrowsOf(directions: readonly MoveDirection[]): string {
  return directions.map((direction) => MOVE_ARROW[direction]).join('')
}

const MOVE_ARROW: Readonly<Record<MoveDirection, string>> = { 上: '↑', 下: '↓', 左: '←', 右: '→' }

/** 符号を常に付けた絶対値。 */
function signed(amount: number): string {
  return `${amount < 0 ? '-' : '+'}${Math.abs(amount)}`
}

/**
 * 行を出さないことを言う値。読めなかった（`undefined`、`UNREADABLE_LOG`）のとは違い、読めた上で、
 * 見る人に出すものが無い。ログにもカットインにも並べない。
 */
const OMITTED = null

/**
 * 置いた先のゾーンのプレイヤーの言い方（ADR-0076）。いつも言う。支配者が見る人自身の行は「自分の／相手の」、
 * 支配者が見る人の相手の行は、行頭の主語「相手は、」（`withSubject`）から見て「自身の／こちらの」と言う
 * （ADR-0065 と同じ書き方）。
 */
function zoneOwnerLabel(
  zonePlayer: Player,
  controller: Player,
  whose: (player: Player) => '自分' | '相手',
): string {
  if (whose(controller) === '自分') return `${whose(zonePlayer)}の`
  return zonePlayer === controller ? '自身の' : 'こちらの'
}

/**
 * 名前の見えないカードを、動かす前にあった場所で指す（ADR-0076）。山札の 1 番上のカード・スマッシュ・トラップゾーンの
 * カードのように、中身が見えないカードがここに来る。場所が分からなければ「カード1枚」と言う。
 * 持ち主は、支配者以外のプレイヤーのゾーンの時だけ言う（支配者自身のゾーンは、行の主語が言っている）。
 */
function unnamedCard(
  from: { readonly zone: string; readonly player: Player } | undefined,
  controller: Player,
  whose: (player: Player) => '自分' | '相手',
): string {
  // スクエアのユニットは、見る人に名前が見える。見えない時は、場所を言っても分かることが増えないので言わない。
  if (from === undefined || from.zone === 'スクエア') return 'カード1枚'

  const owner = from.player === controller ? '' : zoneOwnerLabel(from.player, controller, whose)
  return from.zone === 'スマッシュゾーン' ? `${owner}スマッシュ1枚` : `${owner}${from.zone}のカード1枚`
}

/** 支配者が見る人の相手の行には、行頭に主語「相手は、」を付ける（ADR-0065・ADR-0076）。 */
function withSubject(line: string, controller: Player, whose: (player: Player) => '自分' | '相手'): string {
  return whose(controller) === '自分' ? line : `相手は、${line}`
}

/**
 * 同じことを 2 回言う行を落とす（ADR-0064）。落とす行は、できごとそのもので指す。
 *
 * - 選んだ行（「〈名前〉を選択した」）は、同じ解決の中で、後の命令の行が、選んだカード・スクエアを名指しする時に
 *   落とす。後の行がその見る人に名前を出力する時だけで、見る人が知る情報は減らない。「選択しなかった」は残す。
 * - 「してもよいか聞く」で「はい」と答えた直後の、手札へ置いた行は、「〈名前〉を手札に加えた」の行が言っているので
 *   落とす。
 *
 * - 答えを待っている間（`choosing`）は、いまの解決の中の、選んだ行をすべて落とす。答えは「ひとつ戻る」で戻せ、戻すと
 *   選んだ行は消える。確定する前の行を表示して、消えるのを避ける。効果が進んで、後の行が届いた時に、まとまった形で表示される。
 *
 * 解決のまとまりは、「能力を解決した」から、次の「能力を解決した」・手・進行の切り替わりまでである。
 * ログの行にもカットインにも、同じ集合を使う。
 */
function foldedInstructions(
  events: readonly WireDuelEvent[],
  named: (card: CardId | undefined) => string | undefined,
  viewer: Player,
  choosing: boolean,
  /** 落とした行を、その行の内容を言う行へ結び付けて書き込む先。結果の帯の盤面を決定するのに使う（`effectResolutionsOf`）。 */
  into?: Map<WireDuelEvent, WireDuelEvent>,
  /** 同じ `events` の `continuousLineGroups`。呼ぶ側が持っていれば、組み立て直さない。 */
  groups: ReturnType<typeof continuousLineGroups> = continuousLineGroups(events),
): ReadonlySet<WireDuelEvent> {
  const folded = new Set<WireDuelEvent>()

  /** 名前を取得できるカードだけ。行が名前を出力するものである。 */
  const nameable = (cards: readonly (CardId | undefined)[]): readonly CardId[] =>
    cards.flatMap((card) => (card !== undefined && named(card) !== undefined ? [card] : []))

  /** 後の命令の行が、見る人に名指しするもの。 */
  const namedBy = (instruction: LoggedInstruction, controller: Player): { readonly cards: readonly CardId[]; readonly squares: readonly number[] } => {
    switch (instruction.kind) {
      case 'ゾーンへ置く':
      case '山札の1番上をゾーンへ置く':
      case '破壊する':
      case 'ユニットにダメージを与える':
      case '向きを変える':
        return { cards: nameable([instruction.card]), squares: [] }
      // 画面が知らない種類の継続効果・きっかけ（古い画面）は、行が「読めなかった」になって名前を出力しないので、
      // 名指ししたことにしない。
      case '誘発型能力を作る':
        return {
          cards: createdAbilityText(instruction.trigger, undefined, controller, viewer, '') === undefined ? [] : nameable([instruction.card]),
          squares: [],
        }
      case '継続効果を作成する':
        return {
          cards: continuousChangeLabel(instruction.change) === undefined ? [] : nameable([instruction.card]),
          squares: [],
        }
      case 'スクエアへ置く':
        return { cards: nameable([instruction.card]), squares: [indexOfSquare(instruction.square)] }
      case '入れ替える':
        return { cards: nameable(instruction.cards), squares: [] }
      case 'してもよいか聞く':
        return { cards: nameable(instruction.cards), squares: [] }
      default:
        return { cards: [], squares: [] }
    }
  }

  const endsResolution = (event: WireDuelEvent): boolean =>
    event.kind === '能力を解決した' || event.kind === '行動した' || event.kind === '進行が変わった'

  if (choosing) {
    const boundary = events.reduce((last, event, at) => (endsResolution(event) ? at : last), -1)
    events.forEach((event, at) => {
      if (at > boundary && event.kind === '命令を実行した' && event.instruction.kind === '選ぶ') folded.add(event)
    })
  }

  events.forEach((event, at) => {
    if (event.kind !== '命令を実行した') return

    const { instruction } = event
    if (instruction.kind === '選ぶ' && instruction.declined !== true) {
      for (let next = at + 1; next < events.length; next += 1) {
        const later = events[next]
        if (later === undefined || endsResolution(later)) break
        if (later.kind !== '命令を実行した') continue
        // 選んだ人と後の行の持ち主が違う（相手が選んだ）時は、選んだのが誰かを、行頭のマークが言っているので、残す。
        if (later.controller !== event.controller) continue

        const names = namedBy(later.instruction, later.controller)
        const chosenSquare = instruction.square === undefined ? undefined : indexOfSquare(instruction.square)
        if (
          (instruction.card !== undefined && names.cards.includes(instruction.card)) ||
          (chosenSquare !== undefined && names.squares.includes(chosenSquare))
        ) {
          folded.add(event)
          into?.set(event, later)
          break
        }
      }
    }

    if (instruction.kind === 'してもよいか聞く' && instruction.answer === 'はい' && isKnownMayAction(instruction.action)) {
      // 行を言えない（名前を取得できない）時は、手札へ置いた行を残す。
      if (mayDoneLine(instruction.action, instruction.cards.flatMap((card) => named(card) ?? []), '') === undefined) return

      const remaining = new Set(instruction.cards)
      for (let next = at + 1; next < events.length; next += 1) {
        const later = events[next]
        if (later?.kind !== '命令を実行した') break
        if (later.instruction.kind !== 'ゾーンへ置く' || later.instruction.to !== '手札' || !remaining.has(later.instruction.card ?? '')) break

        remaining.delete(later.instruction.card ?? '')
        folded.add(later)
        into?.set(later, event)
      }
    }
  })

  for (const later of groups.later) folded.add(later)
  for (const [later, head] of groups.headOf) into?.set(later, head)

  return folded
}

/**
 * 能力の付与と移動方向の変更は、同じ解決の中で、同じカード・同じ期限・同じ支配者にかかったものを、対象のユニット
 * ごとに 1 行にまとめる（ADR-0071）。数値の変更（ＢＰ・ＳＰ）はまとめず、1 件ごとの行のままにする。
 *
 * まとめる行の先頭は、最初のできごとである。その行が全部の変更を言い、残りのできごとの行は落とす
 * （`foldedInstructions`）。解決のまとまりは、「能力を解決した」から、次の「能力を解決した」・手・進行の切り替わりまでである。
 */
function continuousLineGroups(events: readonly WireDuelEvent[]): {
  readonly first: ReadonlyMap<WireDuelEvent, readonly LoggedContinuousChange[]>
  readonly later: ReadonlySet<WireDuelEvent>
  /** 落とした行と、それをまとめて言う先頭の行。 */
  readonly headOf: ReadonlyMap<WireDuelEvent, WireDuelEvent>
} {
  const first = new Map<WireDuelEvent, LoggedContinuousChange[]>()
  const later = new Set<WireDuelEvent>()
  const headOf = new Map<WireDuelEvent, WireDuelEvent>()
  let open = new Map<string, WireDuelEvent>()

  for (const event of events) {
    if (event.kind === '能力を解決した' || event.kind === '行動した' || event.kind === '進行が変わった') {
      open = new Map()
      continue
    }
    if (event.kind !== '命令を実行した' || event.instruction.kind !== '継続効果を作成する') continue

    const { instruction } = event
    if (!MERGED_CHANGE_KINDS.has(instruction.change.kind)) continue
    // 名前の見えないカードは、別のカードどうしが同じ値になるので、まとめない。
    if (instruction.card === undefined) continue

    const key = `${instruction.card}／${instruction.duration}／${event.controller}`
    const head = open.get(key)
    if (head === undefined) {
      open.set(key, event)
      first.set(event, [instruction.change])
      continue
    }

    first.get(head)?.push(instruction.change)
    later.add(event)
    headOf.set(event, head)
  }

  return { first, later, headOf }
}

/** 1 行にまとめる継続効果の変更の種類（`continuousLineGroups`）。 */
const MERGED_CHANGE_KINDS: ReadonlySet<LoggedContinuousChange['kind']> = new Set([
  '能力の付与',
  '誘発型能力の付与',
  '移動を妨げる能力の付与',
  '移動方向の変更',
])

/**
 * まとめた継続効果の変更を、1 行の文にする。与えられた能力は「」で囲み、続けて移動方向を言う。
 * 移動方向の変更が重なれば、あとに発生したものの向きを言う。ログが持つ向きは、変更した後の向きである
 * （`LoggedContinuousChange`、総合ルール 第4部 第12章 5-4）。
 */
function mergedContinuousLabel(changes: readonly LoggedContinuousChange[]): string {
  const granted = changes.flatMap((change) =>
    change.kind === '能力の付与'
      ? [`「${change.keyword}」`]
      : change.kind === '誘発型能力の付与' || change.kind === '移動を妨げる能力の付与'
        ? [`「${change.description}」`]
        : [],
  )
  const moves = changes.flatMap((change) => (change.kind === '移動方向の変更' ? [change.directions] : []))
  const move = moves.at(-1)
  const moved = move === undefined ? undefined : `移動方向が${arrowsOf(move)}になった`

  if (granted.length === 0) return moved ?? ''
  return moved === undefined ? `${granted.join('、')}を得た` : `${granted.join('、')}を得て、${moved}`
}

/** 命令 1 つを 1 行にする。 */
function instructionLine(
  instruction: LoggedInstruction,
  board: WirePerspective,
  named: (card: CardId | undefined) => string | undefined,
  whose: (player: Player) => '自分' | '相手',
  controller: Player,
  /** この行が言う、まとめた継続効果の変更（`continuousLineGroups`）。まとめない行は渡さない。 */
  merged?: readonly LoggedContinuousChange[],
): string | undefined | typeof OMITTED {
  switch (instruction.kind) {
    case '選ぶ': {
      // 選ばないことを選んだ（`log.ts` の `選ぶ`）。
      if (instruction.declined === true) return '選択しなかった'

      // 選ばれたのはカード・スクエア・エリアのどれかである（`log.ts` の `選ぶ`）。スクエアと
      // エリアは見る人から見た呼び名で言う（総合ルール 第2部 第22章 6）。
      const where =
        instruction.square !== undefined
          ? squareLabel(board.viewer, instruction.square)
          : instruction.areaRow !== undefined
            ? areaLabel(board.viewer, instruction.areaRow)
            : undefined
      const chosen = named(instruction.card) ?? where
      // 選ばれたのが見る人に見えないカード（カード・スクエア・エリアのどれも指していない）なら、行を出さない。
      // 選んだカードの名前は、動かした先で見えるようになった時に、その行が言う（ADR-0042）。
      return chosen === undefined ? OMITTED : `${chosen}を選択した`
    }
    case '破壊する':
      return about(named(instruction.card), 'を', '破壊した')
    // カードのテキストと同じ、支配者の行動として言う（ADR-0064。ADR-0063 と同じ書き方）。対象は 2 人に見えている
    // カードなので、名前を取得できないことは無いはずだが、取得できなければ行を出力しない。「はい」の後の、手札へ置いた
    // 行は、この行が言っているので落とす（`foldedInstructions`）。
    case 'してもよいか聞く': {
      if (!isKnownMayAction(instruction.action)) return undefined

      const targets = instruction.cards.flatMap((card) => named(card) ?? [])
      const owner = instruction.player === undefined ? '' : zoneOwnerLabel(instruction.player, controller, whose)
      const line =
        instruction.answer === 'はい'
          ? mayDoneLine(instruction.action, targets, owner)
          : maySkippedLine(instruction.action, targets, owner)
      return line === undefined ? OMITTED : withSubject(line, controller, whose)
    }
    case 'プレイヤーにダメージを与える':
      return `${whose(instruction.player)}に${instruction.amount}ダメージ`
    case 'ユニットにダメージを与える':
      return about(named(instruction.card), 'に', `${instruction.amount}ダメージ`)
    case '向きを変える':
      return about(named(instruction.card), 'を', instruction.orientation)
    // カードのテキストと同じ、支配者の行動として言う（ADR-0076）。置いた先のゾーンのプレイヤーを、いつも言う。
    // 動きの値をこの画面が知らない時（新しいサーバが値を追加した時など）は、読めなかったことを返す（ADR-0038）。
    case 'ゾーンへ置く': {
      const wording = zonePlaceWordingOf(instruction.action)
      if (wording === undefined) return undefined

      const { zone, predicate } = wording
      const where = `${zoneOwnerLabel(instruction.player, controller, whose)}${zone}${predicate}`
      const card = named(instruction.card)
      return withSubject(`${card ?? unnamedCard(instruction.from, controller, whose)}を${where}`, controller, whose)
    }
    case '山札の1番上をゾーンへ置く': {
      const wording = zonePlaceWordingOf(instruction.action)
      if (wording === undefined) return undefined

      const { zone, predicate } = wording
      const where = `${zoneOwnerLabel(instruction.player, controller, whose)}${zone}${predicate}`
      const card = named(instruction.card)
      // 名前が見えない時は、動かしたカードを位置で言う。見える時は、名前に加えて位置を末尾で言う。
      const line = card === undefined ? `山札の1番上のカードを${where}` : `${card}を${where}（山札の1番上）`
      return withSubject(line, controller, whose)
    }
    case 'スクエアへ置く': {
      const predicate = squarePlacePredicateOf(instruction.action)
      if (predicate === undefined) return undefined

      const where = `${squareLabel(board.viewer, instruction.square)}${predicate}`
      return withSubject(about(named(instruction.card), 'を', where), controller, whose)
    }
    // 2 枚ともスクエアにいて、2 人に見えているので、名前は揃って届く。揃わなければ、名前を補わずに
    // 行を出力しない（ADR-0088）。
    case '入れ替える': {
      const [first, second] = instruction.cards.map((card) => named(card))
      if (first === undefined || second === undefined) return OMITTED
      return withSubject(`${first}と${second}を入れ替えた`, controller, whose)
    }
    // カードのテキストと同じ、支配者の行動として言う（ADR-0063）。対象のカードは「〜を」で行の途中に入れ、
    // 何をするかの文はその後に続ける。対象のカードの名前が見えない時は、行を出力しない。
    case '誘発型能力を作る': {
      const subject = named(instruction.card)
      if (subject === undefined) return OMITTED

      return createdAbilityText(instruction.trigger, undefined, controller, board.viewer, `${subject}を${instruction.description}`)
    }
    // 対象のカードが無いので、「〜を」を入れない。何をするかの文だけを続ける（ADR-0065）。
    case '対象を持たない誘発型能力を作る':
      return createdAbilityText(instruction.trigger, instruction.duration, controller, board.viewer, instruction.description)
    // 期限は、いつ戻るかが行から読めるように出す。ＢＰの数字は、画面のほかの所と同じく半角の
    // `BP` で書く（符号を添える。負の時は `-`）。
    case '継続効果を作成する': {
      const change = merged === undefined ? continuousChangeLabel(instruction.change) : mergedContinuousLabel(merged)
      if (change === undefined) return undefined

      const until = continuousDuration(instruction.duration, controller, board.viewer)
      return about(named(instruction.card), 'は', `${until}${change}`)
    }
    case 'プランを裏返す':
      return `${whose(instruction.player)}のプランを裏返した`
    case 'カードを引く':
      return `${whose(instruction.player)}が引いた：${cardsLabel(instruction.count, instruction.cards, named)}`
    // 見たのは支配者で、見られたのはその相手である。名前は 2 人に同じ内容で届く（ADR-0041）。
    case '相手の手札を見る': {
      const cards = cardsLabel(instruction.count, instruction.cards, named)
      return whose(controller) === '自分' ? `相手の手札を見た：${cards}` : `相手が手札を見た：${cards}`
    }
    // 捨てたのは支配者の相手で、見る人ごとに主語を入れ替える。捨札に表向きで置かれるので、名前は 2 人に出る
    // （ADR-0052）。
    case '相手に手札を捨てさせる': {
      const cards = cardsLabel(instruction.count, instruction.cards, named)
      return whose(controller) === '自分' ? `相手が手札を捨てた：${cards}` : `自分が手札を捨てた：${cards}`
    }
    // 見せたのは支配者で、見たのはその相手である。名前は 2 人に同じ内容で届く（ADR-0052）。
    case '相手に手札を見せる': {
      const cards = cardsLabel(instruction.count, instruction.cards, named)
      return whose(controller) === '自分' ? `相手に手札を見せた：${cards}` : `相手の手札を見た：${cards}`
    }
    // 山札の中身は、読んだ本人にも相手にも、ログには出さない（ADR-0042）。枚数だけを言う。
    case '自分の山札を読む':
      return whose(controller) === '自分' ? `山札を見た：${instruction.count}枚` : `相手が山札を見た：${instruction.count}枚`
    // プランゾーンのカードは公開されているので、混ぜたことは言うが、名前は出さない。
    case '山札をシャッフルする':
      return instruction.withPlan
        ? `${whose(controller)}のプランを裏返し、山札をシャッフルした`
        : `${whose(controller)}の山札をシャッフルした`
    // この画面が知らない種類の命令（#285、`UNREADABLE_LOG`）。文を作り出さず、読めなかったことを
    // 呼ぶ側に返す。ログとカットインで出し方が違うので、ここでは決めない。
    default:
      instruction satisfies never
      return undefined
  }
}

/**
 * 向きを持つ場所の呼び名（#157）。
 *
 * スクエアだけは「バトルスペース」と呼ぶ。 総合ルール 第2部 第21章 1-1 は「スクエアは
 * それぞれが単独のゾーンです」と定めているので、まとめてリリースされた分に「スクエア」と
 * 単数のゾーン名を貼ると、9 つの別々のゾーンを 1 つのように見せることになる。その 9 つを
 * まとめてとらえた場所の呼び名が「バトルスペース」である（同 第22章 1・2）。向きを持つ
 * 4 つを列挙する条文自身も「バトルスペースのスクエア」と書いている（同 第24章 1）。
 *
 * ゾーンでない呼び名を出すのは、ここが初めてではない。スクエア 1 つを指す時も「中央エリアの
 * 中央ライン」（`squareLabel`）と、エリアとラインで呼んでいる。どちらも同 第21章 1-1 が
 * ゾーンではないと名指ししている呼び方である。engine が持つ値は `スクエア` のままにする。
 * あちらは 12 種のゾーンの 1 つ（同 第21章 1）を指しており、呼び替えるのは画面の仕事である。
 */
function orientedZoneLabel(zone: OrientedZone): string {
  return zone === 'スクエア' ? 'バトルスペース' : zone
}

/**
 * 何枚かのカードをまとめて指す文言（#157）。
 *
 * 名前が落ちても枚数は言う。 名指しできないカードは射影が落としているが、何枚だったか
 * は落ちていない（`log.ts` の `リリースした`）ので、そこを黙ると届いているものより少なく
 * 見せることになる。名前が 1 つも分からなければ枚数だけで言う。
 *
 * 区切りに `・` を使わない。カード名そのものが `・` を含む（「ラムダ・ドライバ」）ため、
 * どこまでが 1 枚なのかが読めなくなる。
 */
function cardsLabel(
  count: number,
  cards: readonly CardId[],
  named: (card: CardId | undefined) => string | undefined,
): string {
  const names = cards.flatMap((card) => {
    const name = named(card)
    return name === undefined ? [] : [name]
  })
  const hidden = count - names.length
  if (names.length === 0) return `${hidden}枚`

  return hidden <= 0 ? names.join('、') : `${names.join('、')}ほか${hidden}枚`
}

/**
 * カットインの見出し（#104）。
 *
 * 「発動」はトラップの言葉である（総合ルール 第2部 第20章 3-10）。起動型能力の「起動」
 * （同 第4部 第2章 1）や誘発型能力の「誘発」（同 第3章 2）と取り違えると別のことを指すので、
 * 経路ごとに総合ルールの言葉づかいへ寄せる。画面の側で推測しない（`event.via` をそのまま
 * 使う）。
 *
 * 名前が分かっていなければ、助詞や「の効果」を伴わない形にする。`about` と同じ考え方で、
 * 名前が落ちた時にそれだけが浮かないようにする。
 */
function headingOf(via: ResolutionVia, name: string | undefined): string {
  switch (via) {
    case '誘発':
    case '起動':
      return name === undefined ? `効果、${via}！` : `${name}の効果、${via}！`
    case '発動':
      return name === undefined ? 'トラップを発動！' : `${name}を発動！`
    case 'プレイ':
      return name === undefined ? 'カードをプレイ！' : `${name}をプレイ！`
    case '希望':
      return name === undefined ? '希望！' : `${name}の希望！`
    // この画面が知らない経路（#285）。サーバが先に新しくなると、開いたままの画面に届く。
    // どの言葉づかいに寄せるかを決められないので、経路を言わない。誰のカードの効果かと、
    // 下に並ぶ命令は読めているので、カットインそのものは出す。
    default:
      via satisfies never
      return name === undefined ? '効果！' : `${name}の効果！`
  }
}

/** 効果の行 1 つと、その行が言うできごとの、`fresh` の中の位置。落とした行は、その内容を言う行に含める。 */
interface ResolutionLine {
  readonly text: string
  readonly events: readonly number[]
  /** 行そのもののできごとの位置。`events` には、この行にまとめた、前の選んだ行も含まれる。 */
  readonly at: number
}

/** 落とす行（`foldedInstructions`）と、落とした行をまとめて言う行、1 行にまとめる継続効果（`continuousLineGroups`）。 */
interface FoldedLines {
  readonly folded: ReadonlySet<WireDuelEvent>
  readonly into: ReadonlyMap<WireDuelEvent, WireDuelEvent>
  readonly grouped: ReturnType<typeof continuousLineGroups>
}

function foldedLinesOf(events: readonly WireDuelEvent[], named: (card: CardId | undefined) => string | undefined, viewer: Player, choosing: boolean): FoldedLines {
  const grouped = continuousLineGroups(events)
  const into = new Map<WireDuelEvent, WireDuelEvent>()
  return { folded: foldedInstructions(events, named, viewer, choosing, into, grouped), into, grouped }
}

/** 効果の解決 1 つ分の行。`heading` は、解決を始めた行が `fresh` に無い（解決の続きだけが届いた）時は `undefined`。 */
interface ResolutionLines {
  readonly whose: '自分' | '相手'
  readonly heading: string | undefined
  /** 解決を始めた行（続きなら最初の命令の行）の、`fresh` の中の位置。 */
  readonly begins: number
  readonly lines: readonly ResolutionLine[]
}

/**
 * 新しく届いた分を、効果の解決ごとの行に割る（#104）。
 *
 * 切り出し方は「`能力を解決した` から、次の別種のできごとまでの `命令を実行した`」。解決を始めた行が無い命令の並び
 * （選択に答えた後に届いた、解決の続き）は、見出しの無い解決にする。
 *
 * 本文は既存の `instructionLine` をそのまま使い回す。新しい言い換えを二度書かない。
 */
function resolutionLinesOf(
  board: WirePerspective,
  fresh: readonly WireLoggedEvent[],
  choosing: boolean,
  /** `fresh` が解決の続きから始まる時の、その解決の支配者。続きの命令の持ち主は、選んだ人のこともあるためである。 */
  continuing?: Player,
  /** 同じ `fresh` の、落とす行とまとめる行。呼ぶ側が持っていれば、組み立て直さない。 */
  analyzed?: FoldedLines,
): readonly ResolutionLines[] {
  const names = namesIn(board)
  const whose = (player: Player): '自分' | '相手' => whoseOf(board, player)
  const named = (card: CardId | undefined): string | undefined =>
    card === undefined ? undefined : nameOf(names, card)

  const events = fresh.map(({ event }) => event)
  const { folded, into, grouped } = analyzed ?? foldedLinesOf(events, named, board.viewer, choosing)
  const positions = new Map(events.map((event, at) => [event, at]))
  const views: { whose: '自分' | '相手'; heading: string | undefined; begins: number; lines: { text: string; event: WireDuelEvent }[]; omitted: boolean; unreadable: boolean }[] = []
  let open: (typeof views)[number] | undefined

  events.forEach((event, at) => {
    if (event.kind === '能力を解決した') {
      open = { whose: whose(event.controller), heading: headingOf(event.via, named(event.source)), begins: at, lines: [], omitted: false, unreadable: false }
      views.push(open)
      return
    }
    if (event.kind !== '命令を実行した') {
      open = undefined
      return
    }
    if (open === undefined) {
      const controller = at === 0 && continuing !== undefined ? continuing : event.controller
      open = { whose: whose(controller), heading: undefined, begins: at, lines: [], omitted: false, unreadable: false }
      views.push(open)
    }
    if (folded.has(event)) return
    // 知らない種類の命令（#285）は並べない。カットインは読める分を見せる演出で、読めなかった
    // ことはログの欄が言う（`UNREADABLE_LOG`）。全部が読めなければ、見出しだけになる。
    const line = instructionLine(event.instruction, board, named, whose, event.controller, grouped.first.get(event))
    if (line === OMITTED) open.omitted = true
    else if (line === undefined) open.unreadable = true
    else open.lines.push({ text: line, event })
  })

  // 行ごとの、その行が言うできごとの位置。落とした行のうち、その行が内容を言うものも含める。ログ全体を 1 度だけたどって
  // 集計する。行ごとにログ全体をたどると、長い対戦で、描き直すたびの手間がログの件数の 2 乗で増えるためである。
  const covering = new Map<WireDuelEvent, number[]>()
  events.forEach((event, at) => {
    let target: WireDuelEvent | undefined = event
    // 選んだ行は、手札へ加えた行のように、さらに別の行へまとめられることがある。たどった先の行は、どれもこの位置を言う。
    for (let hops = 0; target !== undefined && hops <= events.length; hops += 1) {
      const covered = covering.get(target)
      if (covered === undefined) covering.set(target, [at])
      else if (covered.at(-1) !== at) covered.push(at)
      target = into.get(target)
    }
  })
  /** 行が言うできごとの位置。 */
  const coveredBy = (head: WireDuelEvent): readonly number[] => covering.get(head) ?? [positions.get(head)!]

  // 並べる行が、出さない行（`OMITTED`）だけで空になった解決は、見出しだけのカットインを出さない。
  // 読めなかった行（#285）が 1 つでもあれば、出さない行が混ざって本文が空になっても、見出しを残す。
  // 読めないものを黙って飛ばさず、読めないと言うことを優先する（ADR-0038）。
  return views
    .filter((view) => view.lines.length > 0 || view.unreadable || !view.omitted)
    .map(({ whose: owner, heading, begins, lines }) => ({ whose: owner, heading, begins, lines: lines.map(({ text, event }) => ({ text, events: coveredBy(event), at: positions.get(event)! })) }))
}

/**
 * 新しく届いた分から、表示するカットインを作成する（#104）。途中の盤面を送らない古いサーバの盤面だけで使う。
 * 途中の盤面が届く時は、効果の帯と結果の帯（`effectResolutionsOf`）で見せる。
 *
 * 1 つの解決の中に含まれる `選んでほしい` の往復（複数の答えに分かれて届く盤面）はここでは扱わない
 * ——`fresh` は 1 つの盤面で新しく見せるログ（`animation-clock.ts` が、届いた盤面の並びの 1 つ分ずつ渡す）
 * でしかなく、答えを待っている間は次の盤面が届かないので、そこで途切れることはない。解決の続きだけが届いた
 * 命令の並び（見出しが無い）は、これまでどおり表示しない。
 */
export function cutInViews(board: WirePerspective, fresh: readonly WireLoggedEvent[], choosing = false): readonly CutInView[] {
  return resolutionLinesOf(board, fresh, choosing).flatMap(({ whose, heading, lines }) =>
    heading === undefined ? [] : [{ whose, heading, lines: lines.map(({ text }) => text) }],
  )
}

/** 結果の帯 1 本。`events` は、その帯が言うできごとの、`fresh` の中の位置。 */
export interface EffectBandView {
  readonly text: string
  readonly events: readonly number[]
}

/** 効果の解決 1 つ分の、効果の帯と結果の帯（対戦画面の仕様書の「効果の帯と結果の帯」）。 */
export interface EffectResolutionView {
  readonly whose: '自分' | '相手'
  /** 効果の帯の見出し。解決の続きだけが届いた時は `undefined` で、効果の帯は表示しない。 */
  readonly heading: string | undefined
  readonly begins: number
  readonly results: readonly EffectBandView[]
}

/**
 * 新しく届いた分を、効果の解決ごとの、効果の帯と結果の帯にする。結果の帯の文は、操作ログの効果の行と同じである。
 *
 * まとめて対象になる効果（エリア・敵の全部・条件に合う一部に及ぶもの）は、行が対象の数だけ並ぶ。結果の帯は、これを 1 本に
 * まとめる（`groupedBands`）。1 体ずつ選んだ効果は、1 体につき 1 本のままにする。
 *
 * `board` は、行の名前を取得する盤面で、`fresh` を全部済ませた後の盤面である（引いたカードの名前は、引いた後の盤面に
 * ある）。
 */
export function effectResolutionsOf(
  board: WirePerspective,
  fresh: readonly WireLoggedEvent[],
  { choosing = false, continuing }: { readonly choosing?: boolean; readonly continuing?: Player | undefined } = {},
): readonly EffectResolutionView[] {
  return resolutionLinesOf(board, fresh, choosing, continuing).map(({ whose, heading, begins, lines }) => ({
    whose,
    heading,
    begins,
    results: groupedBands(board, fresh, begins, lines),
  }))
}

/**
 * 操作ログの、まとめの行（仕様書の「操作ログの効果の行」）。まとめて対象になる効果と、同じユニットの BP と SP の変化は、
 * 結果の帯と同じ文の行を、1 体ずつの行の前に出力する。キーは、まとめの行を置く位置のできごとで、`replaces` が真なら、
 * そのできごとの行（エリアを選んだ行）の代わりに置く。
 *
 */
function summaryLinesOf(
  board: WirePerspective,
  choosing: boolean,
  analyzed: FoldedLines,
): {
  readonly summaries: ReadonlyMap<WireDuelEvent, { readonly text: string; readonly replaces: boolean; readonly key: number; readonly count: number }>
  readonly members: ReadonlyMap<WireDuelEvent, { readonly key: number; readonly count: number }>
} {
  const summaries = new Map<WireDuelEvent, { readonly text: string; readonly replaces: boolean; readonly key: number; readonly count: number }>()
  const members = new Map<WireDuelEvent, { readonly key: number; readonly count: number }>()
  const { log } = board
  for (const { begins, lines } of resolutionLinesOf(board, log, choosing, undefined, analyzed)) {
    for (const band of groupedBands(board, log, begins, lines)) {
      const covered = lines.filter(({ events }) => events.some((at) => band.events.includes(at)))
      if (covered.length < 2) continue
      // 位置は、行そのもののできごとで取る。行にまとめた、前の選んだ行の位置ではない。選んだ行は表示しないので、そこに
      // 置くと、まとめの行と 1 体ずつの行が結び付かない。
      const key = covered[0]!.at
      const event = log[key]!.event
      const replaces = event.kind === '命令を実行した' && event.instruction.kind === '選ぶ' && event.instruction.areaRow !== undefined
      const memberLines = replaces ? covered.slice(1) : covered
      summaries.set(event, { text: band.text, replaces, key, count: memberLines.length })
      for (const line of memberLines) members.set(log[line.at]!.event, { key, count: memberLines.length })
    }
  }
  return { summaries, members }
}

/**
 * まとめの行を、そのまとまりの 1 体ずつの行の上に置く。ログは新しい行が上に並ぶが、まとまりの中だけは、まとめの行を
 * 見出しとして先に読ませる（仕様書の「操作ログの効果の行」）。1 体ずつの行どうしは、新しい行が上のままにする。
 */
function withSummariesOnTop(lines: readonly LogLine[]): readonly LogLine[] {
  const summaries = new Map(lines.flatMap((line) => (line.fold?.role === 'まとめ' ? [[line.fold.key, line] as const] : [])))
  const placed: LogLine[] = []
  const emitted = new Set<number>()
  // まとまりの最初の 1 体ずつの行の直前に、まとめの行を置く。1 体ずつの行が無ければ、元の位置のままにする。
  for (const line of lines) {
    const { fold } = line
    if (fold === undefined) {
      placed.push(line)
    } else if (fold.role === 'まとめ') {
      // 1 体ずつの行の前に置いた後なら、元の位置には置かない。
      if (!emitted.has(fold.key)) placed.push(line)
      emitted.add(fold.key)
    } else {
      const summary = summaries.get(fold.key)
      if (!emitted.has(fold.key) && summary !== undefined) placed.push(summary)
      emitted.add(fold.key)
      placed.push(line)
    }
  }
  return placed
}

/** まとめる命令の種類と値。同じ値の命令が続いた時に、1 本の帯にまとめる。まとめない命令は `undefined`。 */
function groupKeyOf(instruction: LoggedInstruction): string | undefined {
  switch (instruction.kind) {
    case 'ユニットにダメージを与える':
      return `ダメージ／${instruction.amount}`
    case '破壊する':
      return '破壊'
    case '向きを変える':
      return `向き／${instruction.orientation}`
    case '継続効果を作成する':
      return instruction.change.kind === 'ＢＰの変更' || instruction.change.kind === 'ＳＰの変更'
        ? `継続／${instruction.duration}／${instruction.change.kind}／${instruction.change.amount}`
        : undefined
    default:
      return undefined
  }
}

/**
 * 結果の帯。同じ解決の中で、同じ種類・同じ値の命令が、1 体ずつ選ばれていないユニットに続けて起きた時は、1 本にまとめる
 * （仕様書の「効果の帯と結果の帯」）。
 *
 * - 1 体ずつか、まとめてかは、命令の前の選んだ行で決定する。対象のユニットを選んだ行（`選ぶ` の `card`）があれば、
 *   1 体ずつ選んだ効果なので、まとめない。
 * - 見る人から見た敵・味方ごとに、数で「敵3体」と言う。両方に及んだ時は「敵2体と味方2体」のように並べる。その解決の
 *   時点で、その側のスクエアにいたユニットの全部に及んだ時は「敵全員」「味方全員」、両方の全部なら「全員」と言う。
 *   エリアを選んだ行（`選ぶ` の `areaRow`）があれば、前にエリアを付けて「敵エリアの敵2体…」と言い、「全員」は言わない
 *   （`groupSubject`）。
 * - エネルギーの向きの変化は、ユニットと別にまとめ、「自分のエネルギー2枚をフリーズ」と言う（`groupedEnergyText`）。
 * - 同じユニットの BP と SP が続けて変化した時は、1 本にまとめる（「〈名前〉はターンの終わりまでBP+2000、SP+500」）。
 */
function groupedBands(
  board: WirePerspective,
  fresh: readonly WireLoggedEvent[],
  begins: number,
  lines: readonly ResolutionLine[],
): readonly EffectBandView[] {
  const instructionAt = (
    at: number,
  ): { readonly instruction: LoggedInstruction; readonly controller: Player; readonly unitsOnSquares?: Readonly<Record<Player, number>> } | undefined => {
    const event = fresh[at]?.event
    return event?.kind === '命令を実行した' ? event : undefined
  }
  /** 行そのものの命令（まとめた行の、落とした分を除く）。 */
  const ownOf = (line: ResolutionLine): ReturnType<typeof instructionAt> =>
    line.events.map(instructionAt).find((each) => each !== undefined && each.instruction.kind !== '選ぶ')
  /**
   * `card` を、`at` より前に、この解決の中で選んだか。後の選択で、先のまとめ方が変化しないように、行ごとにその行より前だけを
   * 参照する。
   */
  const firstChosen = new Map<CardId, number>()
  // カードを最初に選んだ位置を、解決ごとに 1 度だけ記録する。行ごとに解決の先頭からたどると、1 回の解決の命令が多い時に、
  // 手間が命令の数の 2 乗で増えるためである。
  for (let each = begins; each < fresh.length; each += 1) {
    const event = fresh[each]?.event
    if (each > begins && event?.kind !== '命令を実行した') break
    if (event?.kind === '命令を実行した' && event.instruction.kind === '選ぶ' && event.instruction.card !== undefined && !firstChosen.has(event.instruction.card)) {
      firstChosen.set(event.instruction.card, each)
    }
  }
  const chosenBefore = (card: CardId, at: number): boolean => (firstChosen.get(card) ?? Number.POSITIVE_INFINITY) < at
  const energiesNow = energyIdsIn(board)
  /**
   * 行の対象が、命令を実行した時点でエネルギーだったか。ログが持っていればそれを使う（`energy`）。ユニットを指した行は、
   * スクエアにいたユニットの数（`unitsOnSquares`）を持つ。どちらも無いのは古いサーバのログなので、今の盤面のエネルギーゾーンで
   * 判断する。今の盤面で判断すると、後でゾーンを離れたカードの、過去のまとめの行が変化してしまうためである。
   */
  const onEnergy = (line: ResolutionLine): boolean => {
    const own = ownOf(line)
    if (own === undefined || own.instruction.kind !== '向きを変える') return false
    if (own.instruction.energy === true) return true
    if (own.unitsOnSquares !== undefined) return false
    return own.instruction.card !== undefined && energiesNow.has(own.instruction.card)
  }
  const targetOf = (line: ResolutionLine): CardId | undefined => {
    const own = ownOf(line)?.instruction
    return own !== undefined && 'card' in own && typeof own.card === 'string' ? own.card : undefined
  }
  const keyOf = (line: ResolutionLine): string | undefined => {
    const own = ownOf(line)
    const card = targetOf(line)
    const key = own === undefined ? undefined : groupKeyOf(own.instruction)
    if (key === undefined || card === undefined || chosenBefore(card, line.at) || line.events.length !== 1) return undefined
    // エネルギーとユニットは、続けて同じ向きになっても別々にまとめる。言い方が違う（`groupedText`）。
    return `${key}／${own!.controller}${onEnergy(line) ? '／エネルギー' : ''}`
  }
  /** 行が言う、選ぶ命令を除いた命令の数。選んだ行をまとめた行も、命令が 1 つなら 1 である。 */
  const ownCountOf = (line: ResolutionLine): number => line.events.filter((at) => instructionAt(at)?.instruction.kind !== '選ぶ').length

  /** エリアを選んだ行の、選んだエリア。まとめた帯が「〈エリア〉の敵2体…」と言うので、その帯に含める。 */
  const chosenAreaOf = (line: ResolutionLine): SquareIndex | undefined => {
    if (line.events.length !== 1) return undefined
    const own = instructionAt(line.events[0]!)?.instruction
    return own?.kind === '選ぶ' ? own.areaRow : undefined
  }

  const bands: EffectBandView[] = []
  for (let at = 0; at < lines.length; ) {
    const line = lines[at]!
    const area = chosenAreaOf(line)
    const head = area !== undefined ? 1 : 0
    const first = lines[at + head]
    const key = first === undefined ? undefined : keyOf(first)
    const targets = new Set(first === undefined ? [] : [targetOf(first)])
    let until = at + head + 1
    // 同じユニットが再び対象になった所で分ける。同じユニットに続けて起きたことは、別々の結果である。
    while (key !== undefined && until < lines.length && keyOf(lines[until]!) === key && !targets.has(targetOf(lines[until]!))) {
      targets.add(targetOf(lines[until]!))
      until += 1
    }
    const members = lines.slice(at + head, until)
    if (members.length >= 2 || (head === 1 && members.length === 1 && key !== undefined)) {
      const own = ownOf(first!)!
      const cards = members.map(targetOf) as CardId[]
      const text = onEnergy(first!) ? groupedEnergyText(board, own.instruction, own.controller, cards.length) : groupedText(board, own.instruction, own.controller, cards, area, own.unitsOnSquares)
      bands.push({ text, events: lines.slice(at, until).flatMap(({ events }) => events) })
      at = until
      continue
    }
    const next = lines[at + 1]
    const statPair = next === undefined ? undefined : pairedStatText(board, ownOf(line), ownOf(next)?.instruction, ownCountOf(line) === 1 && ownCountOf(next) === 1)
    if (statPair !== undefined && next !== undefined) {
      bands.push({ text: statPair, events: [...line.events, ...next.events] })
      at += 2
      continue
    }
    bands.push({ text: line.text, events: line.events })
    at += 1
  }
  return bands
}

/**
 * まとめた帯の、対象の言い方（「敵エリアの敵2体」「敵3体」「敵2体と味方2体」「敵全員」「敵全員と味方2体」「全員」）。敵か味方かは、
 * カードの支配者で決定する。倒れて場を離れたユニットは、ログが名指ししているカード（`namedInLog`）から取得する。
 *
 * `unitsOnSquares` は、まとめた最初の命令を実行する前に、スクエアにいたユニットの数（`log.ts`）。その側の数と同じだけに
 * 及んだなら「全員」と言う（総合ルール 第2部 第21章 8-2 の「敵」「味方」）。数が届かない時（古いサーバ）は、全部に
 * 及んでも数で言う。
 */
function groupSubject(
  board: WirePerspective,
  cards: readonly CardId[],
  area: SquareIndex | undefined,
  unitsOnSquares: Readonly<Record<Player, number>> | undefined,
): string {
  const known = namableInstances(board)
  const sides = (['敵', '味方'] as const).flatMap((side) => {
    const own = (controller: Player): boolean => (controller === board.viewer) === (side === '味方')
    const hit = cards.filter((card) => known.some((unit) => unit.id === card && own(unit.controller))).length
    // エリアを選んだ時は「全員」と言わない。`unitsOnSquares` は盤面全体の数なので、そのエリアの全員かどうかは判断できない。
    const present = area !== undefined ? undefined : unitsOnSquares?.[side === '味方' ? board.viewer : PLAYERS.find((player) => player !== board.viewer)!]
    return hit === 0 ? [] : [{ side, hit, all: hit === present }]
  })
  // エリアを選んだ時も、及んだユニットを言う。エリアの呼び名だけにすると、「敵エリアを破壊した」のようにエリアそのものに
  // 起きたように読める。
  const where = area !== undefined ? `${areaLabel(board.viewer, area)}の` : ''
  if (sides.length === 0) return `${where}${cards.length}体`
  if (sides.length === 2 && sides.every(({ all }) => all)) return '全員'
  return where + sides.map(({ side, hit, all }) => (all ? `${side}全員` : `${side}${hit}体`)).join('と')
}

function groupedText(
  board: WirePerspective,
  instruction: LoggedInstruction,
  controller: Player,
  cards: readonly CardId[],
  area: SquareIndex | undefined,
  unitsOnSquares: Readonly<Record<Player, number>> | undefined,
): string {
  const subject = groupSubject(board, cards, area, unitsOnSquares)
  switch (instruction.kind) {
    case 'ユニットにダメージを与える':
      return `${subject}に${instruction.amount}ダメージ`
    case '破壊する':
      return `${subject}を破壊した`
    case '向きを変える':
      return `${subject}を${instruction.orientation}`
    case '継続効果を作成する':
      return `${subject}は${continuousDuration(instruction.duration, controller, board.viewer)}${continuousChangeLabel(instruction.change) ?? ''}`
    default:
      return subject
  }
}

/** 両方のエネルギーゾーンにある、表側が見えているカードの識別子。 */
function energyIdsIn(board: WirePerspective): ReadonlySet<CardId> {
  return new Set(
    PLAYERS.flatMap((player) => board.zones[player].エネルギーゾーン.flatMap((card) => (card.kind === '見えている' ? [card.instance.id] : []))),
  )
}

/**
 * エネルギーの向きをまとめて変更した帯（「自分のエネルギー2枚をフリーズ」）。「敵」「味方」はスクエアのユニットを指す言葉
 * （総合ルール 第2部 第21章 8-2）なので、エネルギーには使わず、誰のエネルギーかと枚数で言う。全部だったかは言わない。
 * 効果が向きを変更できるのは支配者のエネルギーだけ（エンジンの `resolve.ts`）なので、命令の支配者のエネルギーである。
 */
function groupedEnergyText(board: WirePerspective, instruction: LoggedInstruction, controller: Player, count: number): string {
  const subject = `${controller === board.viewer ? '自分' : '相手'}のエネルギー${count}枚`
  return instruction.kind === '向きを変える' ? `${subject}を${instruction.orientation}` : subject
}

/** 同じユニットの BP と SP が、同じ期限で続けて変化した時の 1 本の帯。当たらなければ `undefined`。 */
function pairedStatText(
  board: WirePerspective,
  firstLine: { readonly instruction: LoggedInstruction; readonly controller: Player } | undefined,
  second: LoggedInstruction | undefined,
  single: boolean,
): string | undefined {
  const first = firstLine?.instruction
  if (!single || firstLine === undefined || first?.kind !== '継続効果を作成する' || second?.kind !== '継続効果を作成する') return undefined
  if (first.card === undefined || first.card !== second.card || first.duration !== second.duration) return undefined
  const kinds = [first.change.kind, second.change.kind]
  if (!kinds.includes('ＢＰの変更') || !kinds.includes('ＳＰの変更')) return undefined
  const name = namesIn(board).get(first.card)
  const [a, b] = [continuousChangeLabel(first.change), continuousChangeLabel(second.change)]
  if (name === undefined || a === undefined || b === undefined) return undefined
  return `${name}は${continuousDuration(first.duration, firstLine.controller, board.viewer)}${a}、${b}`
}

/**
 * 敗北した 1 人につき 1 つの、敗北の条件の文（総合ルール 第3部 第3章 1・2）。見る人自身を先にする。
 *
 * 届いた条件を文にするだけで、枚数から敗北を判定しない（ADR-0010・ADR-0082）。`defeats` は先攻・後攻の順で
 * 届くので、並べ替える。知らない条件だけが届いた時（新しいサーバ）は、その人の文を作成しない。
 */
function defeatReasons(result: WireDuelResult, viewer: Player): readonly string[] {
  const defeats = result.defeats ?? []
  const ownFirst = [...defeats.filter(({ player }) => player === viewer), ...defeats.filter(({ player }) => player !== viewer)]

  return ownFirst.flatMap(({ player, conditions }) => {
    const owner = whoseLabel(viewer, player)
    const smash = conditions.includes('スマッシュ')
    const deck = conditions.includes('山札')
    if (smash && deck) return [`${owner}のスマッシュが 7 枚以上になり、山札も 0 枚になった`]
    if (smash) return [`${owner}のスマッシュが 7 枚以上になった`]
    if (deck) return [`${owner}の山札が 0 枚になった`]
    return []
  })
}

/** 操作ログの決着の行。ログの行は数字の前後に空白を入れない（対戦画面の仕様書「操作ログの効果の行」）。 */
function resultLogText(result: WireDuelResult, viewer: Player): string {
  const reasons = defeatReasons(result, viewer).map((reason) => reason.replaceAll(' ', ''))

  return `決着：${resultKindOf(result, viewer)}${reasons.length === 0 ? '' : `（${reasons.join('／')}）`}`
}

/** 対戦部屋一覧の状態の札に出す文言（ADR-0029）。通信の値（`相手を待っている`）は変えず、出す文言だけ変える。 */
export type RoomStatusLabel = '待機中' | '対戦中'

/** 対戦部屋一覧に並ぶ部屋 1 つの見え方（#175、ADR-0029）。CPU 戦と終わった部屋は並ばない。 */
export interface RoomView {
  readonly code: RoomCode
  /**
   * 部屋名。名前を付けずに作った部屋は「（作った人）の対戦部屋」と出す（`roomNameOf`）。
   */
  readonly name: string
  readonly status: RoomStatusLabel
  /** 入れるか。入れない部屋は押せる形で出さない（ADR-0010）。 */
  readonly joinable: boolean
  /**
   * 席ごとの表示名（ADR-0020）。入ってきた順で、空いている席は `undefined`。
   *
   * 1 人目・VS・2 人目の位置をどの行でも揃えるために、文字列 1 行ではなく席ごとに分ける。
   */
  readonly seats: readonly [string | undefined, string | undefined]
  /**
   * その部屋のルール、そのまま出す 1 行（ADR-0021）。届かなければ `undefined`。
   *
   * 入る前に分からなければならない。 部屋がルールを持つので、同じデッキがある部屋では通り、
   * 別の部屋では通らない。
   */
  readonly rules: string | undefined
  /**
   * 選んでいるデッキでは、この部屋に入れない理由。入れる（か、判定する材料が無い）なら
   * `undefined`（ADR-0029、#243）。入れない部屋は「参加」を押せない形で出し、理由を添える。
   */
  readonly refusal: HandRefusal | undefined
}

/**
 * 押せない手の理由（ADR-0029）。`reason` は詳しい理由で、`title` と読み上げに付ける。`outOfRules` は、
 * 選んでいるデッキがルールに合わないことが理由か。デッキを選べていないのが理由なら偽である。
 * 参加では、偽なら全部の部屋が一斉に押せなくなるだけなので、「参加」の文言を替えない。作成・CPU戦では、
 * 真なら「選択したデッキでは対戦できません」を、偽なら `reason` を、ボタンの面に出す。
 */
export interface HandRefusal {
  readonly reason: string
  readonly outOfRules: boolean
}

/**
 * その部屋のルール、見る人の言い方で（ADR-0021）。形式と、当てている禁止／制限リストを並べる。
 *
 * 届かなかったものを、在るものとして扱わない（`occupantsLine` と同じ）。サーバが古ければ
 * この列は付いてこない。
 */
function rulesLine(room: WireRoom): string | undefined {
  const rules = room.rules as WireRoom['rules'] | undefined
  if (rules === undefined) return undefined

  const restriction = rules.restriction.kind === '制限なし' ? '制限なし' : rules.restriction.name
  return `${rules.format}・${restriction}`
}

/**
 * 席ごとの表示名（ADR-0020）。
 *
 * 届かなかったものを、在るものとして扱わない。 画面とサーバは別々に配られ（ADR-0013、
 * ADR-0015）、同時には入れ替わらない。サーバが古ければ、この列は付いてこない。 型の上では
 * 必ずあることになっているが、届いたものは実際には何でもありうる（`connection.ts` の
 * `JSON.parse` が境目である）。ここで扱えないと、ロビーが 1 つでも並んだ時点で画面が使えなく
 * なる——根の部品は、組み立てで投げられると、画面全体を断りの 1 行に置き換えるためである。
 */
function seatsOf(room: WireRoom): RoomView['seats'] {
  const occupants = room.occupants ?? []

  return [occupants[0], occupants[1]]
}

/**
 * 部屋名（ADR-0029）。名前を付けずに作った部屋は、サーバが名前の代わりに部屋を指す符号を入れて
 * 送る（`RoomCode`）。符号は人に見せる意味が無いので、届いた名前が符号と同じなら、作った人
 * （座っている人の 1 人目）の名前で「〜の対戦部屋」と出す。誰も座っていなければ（古いサーバ）、
 * 届いたものをそのまま出す。
 */
function roomNameOf(room: WireRoom, owner: string | undefined): string {
  return room.name === room.code && owner !== undefined ? `${owner}の対戦部屋` : room.name
}

/**
 * 誰と打っているか、打つところに出す 1 行（ADR-0020）。
 *
 * 盤面から作らない。 相手が誰かは席についた時に届くもので、盤面には入っていない
 * （`session.ts`）。`boardView` を盤面だけから組み立てる切り分けを崩さないために、別に置く。
 *
 * 相手の名前は、届いた時のものである。 相手が後から変えても、次に席につくまで変わらない
 * （ADR-0020）。
 */
export function opponentLine(opponent: Opponent): string {
  return opponent.kind === 'CPU' ? 'CPU と対戦中' : `${opponent.name} と対戦中`
}

/** 相手の表示名だけ（対戦画面のプレイヤーの枠、ADR-0027）。`opponentLine` と違って文にしない。 */
export function opponentName(opponent: Opponent): string {
  return opponent.kind === 'CPU' ? 'CPU' : opponent.name
}

/**
 * ロビーの対戦部屋一覧を、画面に出す形にする（#175、ADR-0029）。
 *
 * CPU 戦の部屋と、終わった部屋は並べない。 並べるのは、人が相手を待っている部屋と、人同士で
 * 打っている部屋だけである。外すのは画面の側で行い、サーバは今までどおり全部の部屋を送る。
 *
 * 入れる部屋を先に出す。 一覧を見る人がまずしたいのは「打てる部屋に入る」ことで、対戦中の
 * 部屋はそのついでに見えていればよい。同じ様子の部屋どうしは届いた順（作られた順）のままにする。
 */
export function lobbyView(
  rooms: readonly WireRoom[],
  refusalUnder: (rules: WireRoom['rules']) => HandRefusal | undefined = () => undefined,
): readonly RoomView[] {
  const order: readonly WireRoom['status'][] = ['相手を待っている', '対戦中']

  return order.flatMap((status) =>
    rooms
      .filter((room) => room.status === status && !room.cpu)
      .map((room) => {
        const seats = seatsOf(room)

        return {
          code: room.code,
          name: roomNameOf(room, seats[0]),
          status: status === '相手を待っている' ? '待機中' : '対戦中',
          joinable: status === '相手を待っている',
          seats,
          rules: rulesLine(room),
          // 届かなかったものを、在るものとして扱わない（`rulesLine`）。ルールが無ければ判定しない。
          refusal: (room.rules as WireRoom['rules'] | undefined) === undefined ? undefined : refusalUnder(room.rules),
        }
      }),
  )
}

/** 対戦部屋一覧の絞り込みのタブ（ADR-0029）。 */
export type RoomTab = 'すべて' | RoomStatusLabel

export const ROOM_TABS: readonly RoomTab[] = ['すべて', '待機中', '対戦中']

/** 対戦部屋一覧の 1 ページの件数（ADR-0029）。1600×900 でスクロールが出ない数。 */
export const ROOMS_PER_PAGE = 6

/** ロビーで使用するデッキの 1 ページの件数（ADR-0029）。 */
export const DECKS_PER_PAGE = 5

/** 1 ページぶんに切り出したもの。 */
export interface Paged<T> {
  readonly items: readonly T[]
  /** 出しているページ（0 から）。ページ数を超えていたら、最後のページに収める。 */
  readonly page: number
  readonly pages: number
}

/** 並べたものを、1 ページの件数で切り出す。件数が減って、開いていたページが無くなっても最後に収める。 */
export function pagedOf<T>(items: readonly T[], page: number, perPage: number): Paged<T> {
  const pages = Math.max(1, Math.ceil(items.length / perPage))
  const shown = Math.min(Math.max(page, 0), pages - 1)

  return { items: items.slice(shown * perPage, (shown + 1) * perPage), page: shown, pages }
}

/** 対戦部屋一覧の見え方（タブ・探す・ページ送りを当てた後）。 */
export interface RoomListView {
  /** タブごとの件数。探す文字は数えない。 */
  readonly counts: Readonly<Record<RoomTab, number>>
  /** タブと探す文字を当てた後に当てはまる部屋の数。 */
  readonly matched: number
  readonly paged: Paged<RoomView>
}

/**
 * 部屋名・プレイヤーの名前で探す（ADR-0029）。前後の空白は無視する。
 * 空き席は名前を持たないので、どれとも一致しない。
 */
function roomMatches(view: RoomView, query: string): boolean {
  return query === '' || view.name.includes(query) || view.seats.some((seat) => seat?.includes(query) === true)
}

/** 並べた部屋に、タブ・探す文字・ページを当てる。 */
export function roomListView(views: readonly RoomView[], tab: RoomTab, query: string, page: number): RoomListView {
  const term = query.trim()
  const counts: Record<RoomTab, number> = {
    すべて: views.length,
    待機中: views.filter((view) => view.status === '待機中').length,
    対戦中: views.filter((view) => view.status === '対戦中').length,
  }
  const matched = views.filter((view) => (tab === 'すべて' || view.status === tab) && roomMatches(view, term))

  return { counts, matched: matched.length, paged: pagedOf(matched, page, ROOMS_PER_PAGE) }
}

/**
 * 届いた盤面を、画面に表示する形式にする。
 *
 * `opponentChoosing` は、サーバが、相手が選んでいると知らせているか（`盤面` の `opponentChoosing`、#134）。
 */
export function boardView(board: WirePerspective, choosing = false, opponentChoosing = false): BoardView {
  const opponent = board.viewer === '先攻' ? '後攻' : '先攻'
  const names = namesIn(board)
  const pending = pendingAbilitiesIn(board, names)

  return {
    seat: board.viewer,
    turnNumber: turnNumberLine(board),
    priority: priorityLine(board, opponentChoosing),
    phases: phaseViews(board.turn.phase),
    battle: battleView(board),
    smashJudgments: smashJudgmentViews(board, names),
    procedure: currentProcedure(board),
    bank: abilityViews(board, board.bank, names),
    triggered: abilityViews(board, board.triggered, names),
    opponent: sideView(board, opponent, pending),
    own: sideView(board, board.viewer, pending),
    squares: squareViews(board, pending),
    result: resultLine(board),
    log: logLines(board, choosing),
  }
}

import type { MoveDirection } from './board.js'
import type { Card, UnitCard } from './card.js'
import { continuousData } from './continuous.js'
import { checkCourageCondition } from './courage.js'
import {
  cardsIn,
  damagePlayer,
  dealDamage,
  draw,
  faceDownPlan,
  findAnywhere,
  findInZone,
  locateAnywhere,
  locateOnSquares,
  moveToSquare,
  nextOccurrence,
  putInZone,
  setOrientationInEnergyZone,
  setOrientationOnSquare,
  swapOnSquares,
  topOfLibrary,
  withEventBreak,
  withoutEventBreaks,
} from './duel.js'
import type { CardId, CardInstance, DuelState, MovedFrom, TriggeredInstance } from './duel.js'
import type {
  CardInDiscardPile,
  CardInTrapZone,
  CardInZone,
  DeclineConsequence,
  DuelView,
  Effect,
  HandCondition,
  Instruction,
  MayAction,
  SmashCard,
  UnitOnSquare,
} from './effect.js'
import { UNTARGETED_MAY_ACTIONS, ZONE_PLACE_SPECS } from './effect.js'
import { loggedInstruction, record } from './log.js'
import type { LoggedInstruction, ResolutionVia } from './log.js'
import { opponentOf, PLAYERS } from './player.js'
import type { Player } from './player.js'
import { shuffle } from './random.js'
import { checkIntrusion } from './trap.js'
import { duelView, unitsOnSquares } from './view.js'
import type { PlayerZone } from './zone.js'
import { discardedFromSquares, moveToZone } from './zone-move.js'

/**
 * 候補の中から 1 つ選ぶ役。
 *
 * エンジンは I/O を持てない（ADR-0001）ため、選択は外から渡してもらう。人間の入力でも
 * AI の思考でも、記録した対戦の再生でも、ここに差し込む形は同じになる。
 *
 * 誰が選ぶかは選ばせる場面ごとに決まる（効果の中ならテキストが指定した人で、指定が無ければその能力の
 * 支配者、相手を指定したテキストなら相手。バンクにある能力を選ぶならその能力の支配者）ため、`player` として渡す。どちらのプレイヤーに尋ねればよいか
 * を、受け取った側が盤面から組み立て直さずに済むようにする。
 *
 * `mayDecline` が真の時だけ、候補があっても `undefined`（選ばない）を返してよい
 * （効果の中の「◯枚まで選び」、`effect.ts` の `chooseAtMostOne`）。省略されている場合は
 * 必ず候補の中から 1 つ選ぶ。コストの支払いやバンクにある能力の選択のように、選ばない
 * ことが認められていない場面ではこの引数は渡されない。
 */
/**
 * 何のために選ばせているか。
 *
 * ルールの判断には使わない。 選ぶ人に「いま何を聞かれているのか」を伝えるためだけに持つ。
 * 候補だけを見せても、それがコストの支払いなのか効果の対象なのかは分からない。
 *
 * 述語をいくつも足すかわりに数え上げているのは、選ばせる場所が数えられるためである
 * （engine の中で `Chooser` を呼ぶのは 4 か所しかない）。
 *
 * 効果が選ばせる場合は、どれも `効果の対象` になる。何のための対象かはカードのテキストが
 * 決めることで、テキストは engine に無い（#93）。
 */
export const CHOICE_PURPOSES = [
  /** プレイするためのレベルの支払い（総合ルール 第1部 第2章 3-1、`cost.ts` の `payEnergyCost`）。 */
  'プレイのコスト',
  /** プランするためのコストの支払い（同 第3部 第8章 2-3）。スマッシュでも支払える（同 第2部 第21章 7-5）。 */
  'プランのコスト',
  /**
   * 相手の手札を見た内容の確認（ADR-0041）。候補は「確認した」の 1 つだけで、見せるカードの
   * 一覧が付く。候補が 1 つでも聞く——聞かなければ、見た側に一覧が届かない。
   */
  '見たカードの確認',
  /**
   * 相手の手札を見て、絞り込みに合うカードから選ぶ（`effect.ts` の `lookAtOpponentHandAndDiscard`、ADR-0069）。
   * 見せる一覧は相手の手札の全部で、候補は絞り込みに合うカード。合うカードが無い時は、候補が「確認した」の
   * 1 つだけになる。候補が 1 つでも聞く——聞かなければ、見た側に一覧が届かない。
   */
  '相手の手札から選ぶ',
  /**
   * 自分の山札を読んで、条件に合うカードを選ぶ（ADR-0042）。候補は条件に合うカードで、山札の
   * 全体が見せる一覧として付く。候補が無くても聞く（選ばないことを選ぶ）。
   */
  '山札から選ぶ',
  /**
   * 相手が自分の手札から選んで捨てる（`effect.ts` の `discardOpponentHand`、ADR-0052）。候補は選ぶ人
   * 自身の手札で、効果には見えない。N 枚を選ばせる時は、1 枚ずつ N 回聞く（`ChoiceSeries`）。
   */
  '捨てる手札',
  /**
   * 「してもよい」を「はい／いいえ」で聞く（`effect.ts` の `mayDo`、ADR-0064）。候補は「確認した」の
   * 1 つで、「はい」が候補の 0 番、「いいえ」が「選ばない」にあたる。聞く内容（動きと対象）は、
   * 選択の要求の `may` が持つ。
   */
  'してもよい',
  /** ユニットを移動するための追加コストの支払い（同 第4部 第6章 2-2）。 */
  '移動のコスト',
  /** 起動型能力のコストの支払い（同 第4部 第2章 1）。 */
  '起動のコスト',
  /**
   * 起動型能力のコストとして、味方を 1 枚選んでフリーズする（ADR-0088）。候補はスクエアにいる味方で、
   * エネルギーを選ぶ `起動のコスト` と分けるのは、画面の問いの文と CPU の選び方が違うためである。
   */
  '起動のコストの味方',
  /** バンクから解決する能力を選ぶ（同 第2部 第21章 11-3）。 */
  '解決する能力',
  /** プランのめくりを置き換える能力を適用するか（同 第4部 第13章）。 */
  'プランの置き換え',
  /** 効果が命令の中で選ばせている（`effect.ts` の `choose`・`chooseAtMostOne`）。 */
  '効果の対象',
  /**
   * 発動する権利が発生しているきっかけが複数ある時に、どれに対して発動するかを選ぶ（総合ルール
   * 第2部 第20章 3-8、ADR-0039）。候補は満たされた発動条件（`duel.ts` の `TrapConditionMet`）。
   */
  'トラップのきっかけ',
  /**
   * 起動する権利が発生しているきっかけが複数ある時に、どのユニットにダメージを与えるかを選ぶ
   * （同 第5部 第2章 2、ADR-0039）。候補は満たされた起動条件（`duel.ts` の `CourageConditionMet`）。
   */
  '勇気のきっかけ',
] as const

export type ChoicePurpose = (typeof CHOICE_PURPOSES)[number]

/**
 * N 枚を続けて選ばせる時の、何枚目か（ADR-0052、支配者が選ぶ形は ADR-0055）。`nth` は 1 から数える。1 枚だけ選ばせる時は渡さない。
 * 画面が N 枚をまとめて選ばせるために使う。返す答えを左右しない。
 */
export interface ChoiceSeries {
  readonly nth: number
  readonly of: number
}

/**
 * 「してもよい」で聞く内容（ADR-0064）。`Chooser` の `may` で渡し、選択の要求にそのまま含まれる。
 * `purpose` と同じく、返す答えを左右しない。
 */
export interface ChoiceMay {
  readonly action: MayAction
  /** 聞く時点で、効果が読んだ場所にあるカード。 */
  readonly targets: readonly CardId[]
}

/**
 * 選ばせる手立て。呼ぶ側が渡す。
 *
 * `purpose` は選ぶ人に見せるためのもので、返す答えを左右しない。答えを自動で決める実装
 * （`legal-action.ts` の `chooseFirst`、`self-play.ts` の `randomChooser`）は受け取らなくてよい。
 *
 * `board` はその選択が起きている盤面である。行動が終わるまで盤面は確定しない（ADR-0008）
 * ので、選ぶ人に見せてよいのはこれであって、行動を始める前の盤面ではない（#142）。戻れるか
 * どうかもここから決まる——行動を始めてから新しく見えたものがあれば、見たうえで取り消せて
 * しまうので戻せない（`protocol.ts` の `blockerSince`）。
 *
 * `source` は選ばせている当のカードである（#122）。`purpose` は種類しか言えず、効果が
 * 選ばせる場面はどれも `効果の対象` になる（何のための対象かはカードのテキストが決めることで、
 * テキストは engine に無い）。どのカードの効果かが分かれば場面は絞れるので、それだけを渡す。
 * `purpose` と同じく返す答えを左右しない。
 *
 * 渡すのは効果が選ばせる場面だけである。作成された誘発型能力は発生源を持たない
 * （`EffectContext.source`）ので、その時は渡らない。
 *
 * `shown` は、候補とは別に選ぶ人へ見せるカードの一覧である（ADR-0041）。一覧のうち候補に
 * なっているものが、選べるカードである。見せるだけで、返す答えを左右しない。
 *
 * `player` は、テキストが指定した選ぶ人である。効果の中なら、能力の支配者か、その相手（ADR-0052）。
 *
 * `series` は、N 枚を続けて選ばせる選択の何枚目かである。`purpose` と同じく返す答えを左右しない。
 *
 * `may` は、`してもよい` の選択で聞く内容である（ADR-0064）。それ以外の選択には渡さない。
 *
 * `declineConsequence` は、選ばない時に失うものがある選択の内容である（ADR-0089）。`may` と同じく、返す答えを
 * 左右しない。
 */
export type Chooser = (
  candidates: readonly unknown[],
  player: Player,
  purpose: ChoicePurpose,
  board: DuelState,
  mayDecline?: boolean,
  source?: CardId,
  shown?: readonly CardInstance[],
  series?: ChoiceSeries,
  may?: ChoiceMay,
  declineConsequence?: DeclineConsequence,
) => unknown

/**
 * 「確認した」という、ただ 1 つの候補（`見たカードの確認`）。カードでも場所でもないので、
 * 識別子も位置も持たない。
 */
export const CONFIRMATION = Object.freeze({ kind: '確認' } as const)

export interface EffectContext {
  /** 能力の支配者（総合ルール 第4部 第7章 1）。味方・敵はこのプレイヤーから見た呼び方になる。 */
  readonly controller: Player
  /** どの経路の解決か（#104）。入口が言う。ここで推測しない。 */
  readonly via: ResolutionVia
  /** 発生源のカード。作成された誘発型能力（`duel.ts` の `CreatedAbilityInstance`）は持たない。 */
  readonly source?: CardId
  /**
   * 「能力を解決した」のログにだけ記録する発生源（ADR-0063）。作成された誘発型能力が、作成した
   * カードを名指しするために使う。効果へ渡す発生源（`source`）は変更しないので、これを渡しても
   * `DuelView.self` や選択の問いの発生源は変化しない。無ければ `source` を記録する。
   */
  readonly loggedSource?: CardId
  readonly chooser: Chooser
  /**
   * 誘発した時点の発生源（`duel.ts` の `TriggeredInstance.self`）。
   *
   * 効果に `self` を見せるために使う。渡さなければ `DuelView.self` は常に `undefined` に
   * なる。プレイされたストラテジーや発動したトラップのように、発生源がスクエアにいない
   * 効果では渡さない。
   */
  readonly self?: UnitOnSquare
  /**
   * `DuelView` を通さずに効果へ直接手渡したユニット。
   *
   * 発動したトラップのきっかけに載っている、侵入してきた敵・攻撃したユニットと攻撃された
   * ユニット・スマッシュしたユニットがこれにあたる（`ability.ts` の `TrapOccasion`）。あれは
   * 盤面への問い合わせでは取れない。そのユニットが盤面に残っていても、どれが引き金だったかを
   * 盤面から見分ける手立ては無いためである。
   *
   * 効果が命令の対象にできるのは engine が見せたカードだけである（`resolveEffect` の
   * `shown`）。手渡したものも engine が見せたものなので、ここに渡して同じ扱いにする。
   * スクエアを離れていれば、その対象への命令は実行されないだけである
   * （総合ルール 第1部 第1章 3）。
   */
  readonly handed?: readonly (UnitOnSquare | CardInDiscardPile)[]
  /**
   * 解決する時にスクエアを離れていれば、そのユニットを対象にする命令を実行しないもの（ADR-0088）。
   * バトルのきっかけで手渡すユニットがこれにあたる。
   *
   * 能力を持つ本人は、きっかけで手渡すユニットでない限り、含まない。`duel.self()` は本人がスクエアを
   * 離れた後も値を返すので、本人がスクエアにいるかは、カードの側が確認する。
   *
   * 継続効果を作成する命令と、スクエアへ置く命令などは、対象がスクエアにいなくても盤面を変更して
   * しまうので、ここで指定したユニットは、命令を実行する前に居場所を確認する。
   */
  readonly onlyWhileOnSquares?: readonly CardId[]
}

/**
 * 効果を解決して、次の盤面を返す。
 *
 * 効果が出す命令をここだけが解釈する。カードの実装は盤面を書き換えられず、何をしたいかを
 * 命令として並べるだけである（ADR-0002）。
 *
 * 誘発型能力がバンクを経由して解決されるまでの流れ（総合ルール 第4部 第7章 2）は
 * まだ実装していない。この関数は、そこにたどり着いた後の 1 つの効果だけを扱う。
 *
 * 解決を始めたことを、その効果が出す命令より先に残す（#95・#104）。解決の入口はすべて
 * ここを通るので、出すところをここ 1 つに寄せている。入口ごとに書くと、足し忘れても型が
 * 通ってしまう。どの命令がどの能力から出たものかは、ログの並びで分かる。
 */
export function resolveEffect(state: DuelState, effect: Effect, context: EffectContext): DuelState {
  return withoutEventBreaks(resolveEffectRecording(state, effect, context))
}

/**
 * `resolveEffect` と同じ解決を行い、その間に書き留めた途中の盤面（`DuelState.eventBreaks`）を返す盤面に
 * 残す（ADR-0081）。外へは公開しない。
 */
export function resolveEffectRecording(state: DuelState, effect: Effect, context: EffectContext): DuelState {
  let current = withEventBreak(
    record(state, {
      kind: '能力を解決した',
      controller: context.controller,
      via: context.via,
      source: context.loggedSource ?? context.source,
    }),
  )
  // 効果に見せたユニット。効果は自分で盤面を探せないので、対象にできるのはここを
  // 通って渡したものだけである（ADR-0002）。
  const shown = new Set<CardId>()
  for (const unit of context.handed ?? []) shown.add(unit.id)
  const steps = effect(effectView(() => current, context, shown))

  let sent: unknown = undefined
  for (;;) {
    const step = steps.next(sent)
    if (step.done === true) return current

    const outcome = apply(current, step.value, context, shown)
    const next = recorded(current, outcome, step.value, context.controller)
    // 選ぶ・聞く・見るだけで盤面が変化しない命令は書き留めない。ログも積まれた時に限るのは、途中の盤面の
    // ログの件数が必ず増える決まり（`DuelState.eventBreaks`）を崩さないためである。
    current = next.log.length > current.log.length && changesBoard(current, next) ? withEventBreak(next) : next
    sent = outcome.value
  }
}

/**
 * 誘発した条件付誘発型能力の誘発条件を、解決する時の盤面で確かめる（総合ルール 第4部
 * 第7章 8）。条件を持たない能力は常に満たす。
 *
 * 盤面の見せ方は効果と同じ（`effectView`）で、発生源がスクエアを離れていれば誘発した
 * 時点の写しを使う（同 第8章 2-5）。確かめるだけで命令を出さないので、見せたカードの記録は
 * 捨てる。
 */
export function conditionHolds(state: DuelState, instance: TriggeredInstance): boolean {
  const { condition } = instance.ability
  if (condition === undefined) return true

  const context = { controller: instance.controller, self: instance.self }
  const duel = effectView(() => state, context, new Set())
  return condition(duel)
}

/**
 * 盤面のうち、ログと途中の盤面の並びの他に変化したところがあるか。
 *
 * 参照ではなく中身を比較する。0 ダメージを与える命令のように、盤面を作り直しても中身が同じになる命令があるためである。
 */
function changesBoard(before: DuelState, after: DuelState): boolean {
  return (Object.keys(after) as readonly (keyof DuelState)[]).some(
    (key) => key !== 'log' && key !== 'phaseBreaks' && key !== 'eventBreaks' && !hasSameContent(before[key], after[key]),
  )
}

/** 同じ中身か。関数は参照で比較する。盤面は `Map`・`Set` を持たないので、オブジェクトと配列だけをたどる。 */
function hasSameContent(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false

  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => key in b && hasSameContent((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]))
  )
}

interface Outcome {
  readonly state: DuelState
  /** その命令が効果に返す値。 */
  readonly value: unknown
  /**
   * その命令が実際に触れたもの。命令そのものには書かれていないものだけを持つ
   * （`log.ts` の `loggedInstruction`）。
   */
  readonly subject?: unknown
  /** 選ばないことを選んだ（`log.ts` の `選ぶ`）。盤面は変わらないが、聞いた事実は残す。 */
  readonly declined?: true
  /** 動かしたカードの持ち主。置き先のゾーンのプレイヤーにあたる（`log.ts` の `ゾーンへ置く`）。 */
  readonly owner?: Player
  /** 動かす前にカードがあった場所（`log.ts` の `ゾーンへ置く`・`山札の1番上をゾーンへ置く`）。 */
  readonly from?: MovedFrom
  /** 移動方向を「追加する」効果を作成した後の、対象の移動方向（`log.ts` の `継続効果を作成する`）。 */
  readonly moveDirections?: readonly MoveDirection[]
  /**
   * 命令が自分でログを積んだ。`recorded` はこの命令の行を足さない。聞かずに済んだ、見せただけの
   * 選択（`選ぶ` の相手に手札を見せる形で手札が 0 枚）で、選んだ行を残さないためと、`複数を選ぶ` が
   * 選んだカードごとに `選ぶ` の行を 1 行ずつ積むためと、`相手の手札を見て選ぶ` が見たことと捨てたカードの行を自分で積むために使う。
   */
  readonly logged?: true
}

/**
 * 移動方向を「追加する」効果を作成した後の、対象の移動方向。それ以外の命令と、対象がスクエアにいない
 * 場合は何も持たない（ログは指定された方向のままになる）。
 */
function moveDirectionsAfter(
  state: DuelState,
  instruction: Extract<Instruction, { readonly kind: '継続効果を作成する' }>,
): Pick<Outcome, 'moveDirections'> {
  if (instruction.change.kind !== '移動方向の変更' || instruction.change.method !== '追加する') return {}
  const unit = unitsOnSquares(state).find((each) => each.id === instruction.target)
  if (unit === undefined) return {}
  return { moveDirections: continuousData(state)(unit.id, unit.card).moveIcon }
}

/**
 * 実行した命令をログに残す（#95）。
 *
 * 盤面が変わらなかった命令は残さない。 実行できない行動は実行されない（総合ルール
 * 第1部 第1章 3）ので、対象がすでにその場を離れていれば何も起きていない。engine の中の
 * 手続きは、何も起こらない時に渡された盤面をそのまま返す（`duel.ts` の `moveToZoneWithoutTriggers`・
 * `dealDamage` ほか）ので、入れ替わったかどうかで見分けられる。
 *
 * 選ぶことだけは盤面を変えないので、選ばれたものがあったかどうかで見る。
 */
function recorded(before: DuelState, outcome: Outcome, instruction: Instruction, controller: Player): DuelState {
  if (outcome.logged === true) return outcome.state
  if (outcome.state === before && outcome.subject === undefined && outcome.declined !== true) return outcome.state

  // 命令が動かしたカードは、動いた先が非公開のゾーンだと後の盤面から見えない。名指しを
  // 残せるよう、動く前の盤面もあわせて渡す（`log.ts` の `record`、#129）。
  // 選んだ行は、実際に選んだ人の行にする（相手に選ばせた時は相手の行）。続く行は支配者の行のまま。
  const owner = instruction.kind === '選ぶ' && instruction.picker === '相手' ? opponentOf(controller) : controller
  const counted = pointsAtUnit(instruction) ? { unitsOnSquares: unitsOnSquaresByController(before) } : {}
  return record(
    outcome.state,
    {
      kind: '命令を実行した',
      controller: owner,
      instruction: loggedInstruction(instruction, outcome.subject, owner, outcome),
      ...counted,
    },
    before,
  )
}

/**
 * 実行する前の、スクエアにいたユニットの数を残す命令（`log.ts` の `unitsOnSquares`）。ユニットを 1 体ずつ指し、
 * 画面が 1 本の帯にまとめうる命令である。
 */
const COUNTS_UNITS_ON_SQUARES: readonly Instruction['kind'][] = ['ユニットにダメージを与える', '破壊する', '向きを変える', '継続効果を作成する']

/**
 * `COUNTS_UNITS_ON_SQUARES` の命令のうち、ユニットを指すものか。`向きを変える` の命令は、エネルギーゾーンのカードも指せる
 * （`effect.ts` の `EnergyInZone`）。エネルギーは「敵」「味方」に含まれない（総合ルール 第2部 第21章 8-2）ので、数を
 * 付けない。付けると、画面がエネルギーの向きの変化を「味方全員」と言ってしまう。
 */
function pointsAtUnit(instruction: Instruction): boolean {
  if (!COUNTS_UNITS_ON_SQUARES.includes(instruction.kind)) return false
  return instruction.kind !== '向きを変える' || !('zone' in instruction.target)
}

/** スクエアにいるユニットの数を、支配者ごとに取得する（総合ルール 第2部 第21章 8-2）。 */
function unitsOnSquaresByController(state: DuelState): Readonly<Record<Player, number>> {
  const units = unitsOnSquares(state)
  return Object.fromEntries(PLAYERS.map((player) => [player, units.filter((unit) => unit.controller === player).length])) as Record<Player, number>
}

/**
 * スクエアを離れたユニットを対象にする命令で、実行してはいけないもの（`EffectContext.onlyWhileOnSquares`）。
 *
 * 破壊する・ダメージを与える・向きを変更する・ゾーンへ置く・入れ替える命令は、対象がスクエアに
 * いなければ盤面を変更しないので、ここには含めない。
 */
function targetsDepartedUnit(state: DuelState, instruction: Instruction, context: EffectContext): boolean {
  const departed = (id: CardId) =>
    (context.onlyWhileOnSquares ?? []).includes(id) && locateOnSquares(state, id) === undefined
  switch (instruction.kind) {
    case '継続効果を作成する':
      return departed(instruction.target)
    case '誘発型能力を作る':
      return departed(instruction.affecting.id)
    case 'スクエアへ置く':
      return departed(instruction.card.id)
    default:
      return false
  }
}

/**
 * 命令を 1 つ実行する。
 *
 * 実行できない行動は実行されない（総合ルール 第1部 第1章 3）が、効果はそのまま続く。
 * 効果が途中で打ち切られることはない。 解決はテキストに書かれている順番の通りに
 * 指示に従うものであり（同 第4部 第8章 2-2）、実行できない指示があってもそれを飛ばして
 * 次へ進むだけだからである。
 */
function apply(
  state: DuelState,
  instruction: Instruction,
  context: EffectContext,
  shown: Set<CardId>,
): Outcome {
  if (targetsDepartedUnit(state, instruction, context)) return { state, value: undefined }

  switch (instruction.kind) {
    case '選ぶ': {
      // 選ぶのは、テキストが指定した人である（総合ルール 第4部 第8章 2-3、ADR-0052）。指定が無ければ
      // 能力の支配者。相手が選ぶ時の一覧は、支配者の手札である。
      const asksOpponent = instruction.picker === '相手'
      const chooserPlayer = asksOpponent ? opponentOf(context.controller) : context.controller

      // 見せる一覧を渡された時は、候補が無くても聞く。山札を見た人に、選ばないことを選ばせる
      // ためである（ADR-0042）。一覧が空（読める山札が無い、読んだカードが山札を離れた）なら、見せる
      // ものが無いので、一覧なしの選択として扱う。
      const listed =
        instruction.shown === undefined
          ? []
          : instancesOf(state, context.controller, instruction.shown, shown, asksOpponent ? ['手札'] : ['プランゾーン', '山札'])
      const shownCards = listed.length === 0 ? undefined : listed

      // 支配者の手札を相手に見せる（ADR-0052）。見せたことは、聞く前にログへ積む——戻れるかを決める
      // 判定が、積まれたログを見るためである（`protocol.ts` の `blockerSince`）。0 枚でも積む。
      const revealsHand = asksOpponent && instruction.shown !== undefined
      const board = revealsHand
        ? record(state, {
            kind: '命令を実行した',
            controller: context.controller,
            instruction: loggedRevealedHand([...listed].sort(byNameThenId)),
          })
        : state

      // 候補が空なら、選ぶという行動は実行できない（総合ルール 第1部 第1章 3）。効果は
      // そこで終わらせず、選ばれなかったものとして次の指示へ進む。解決はテキストに
      // 書かれている順番の通りに指示に従うものであり（同 第4部 第8章 2-2）、実行されない
      // のはその行動だけだからである。選んだものを対象にする後ろの指示を飛ばすかどうかは、
      // 効果の側が `undefined` を見て決める（`effect.ts` の `choose`）。
      if (instruction.candidates.length === 0 && shownCards === undefined) {
        return revealsHand ? { state: board, value: undefined, logged: true } : { state, value: undefined }
      }
      const chosen = context.chooser(
        instruction.candidates,
        chooserPlayer,
        shownCards === undefined || asksOpponent ? '効果の対象' : '山札から選ぶ',
        board,
        instruction.mayDecline,
        context.source,
        shownCards,
        undefined,
        undefined,
        instruction.declineConsequence,
      )
      // 選ばないことが認められている場面でだけ、候補にないもの（`undefined`）を受け取れる。
      if (instruction.mayDecline && chosen === undefined) return { state: board, value: undefined, declined: true }
      if (!instruction.candidates.includes(chosen)) {
        throw new Error('候補にないものが選ばれた')
      }
      return { state: board, value: chosen, subject: chosen }
    }
    case 'してもよいか聞く': {
      // 対象は、他の命令と同じく engine が見せたカードでなければならない。
      for (const target of instruction.targets) {
        if (!shown.has(target.id)) throw new Error('効果に見せていないカードが対象にされた')
      }
      // 聞く時点で効果が読んだ場所を離れているカードは、対象から外す。残らなければ、この行動は実行されない
      // （総合ルール 第1部 第1章 3）ので、聞かずに「いいえ」として進み、ログも積まない。
      // 対象を持たない動き（「1枚引く」など。ADR-0065）は、対象が残らないことで実行できなくならないので聞く。
      const untargeted = UNTARGETED_MAY_ACTIONS.includes(instruction.action)
      const targets = untargeted ? [] : instruction.targets.filter((target) => isWhereRead(state, target))
      if (!untargeted && targets.length === 0) return { state, value: false }
      // 引く・山札の 1 番上を置くは、山札が空なら実行できない（総合ルール 第1部 第1章 3）ので、聞かずに「いいえ」として進む。
      if (untargeted && topOfLibrary(state, context.controller) === undefined) return { state, value: false }

      const answered = context.chooser(
        [CONFIRMATION],
        context.controller,
        'してもよい',
        state,
        true,
        context.source,
        undefined,
        undefined,
        { action: instruction.action, targets: targets.map(({ id }) => id) },
      )
      const yes = answered !== undefined
      // 聞いたことと答えを、先に 1 行で積む。「はい」の後の動きの行（ゾーンへ置く）は、その後に続く。
      let current = record(state, {
        kind: '命令を実行した',
        controller: context.controller,
        instruction: {
          kind: 'してもよいか聞く',
          action: instruction.action,
          count: targets.length,
          cards: targets.map(({ id }) => id),
          // 置く先のゾーンのプレイヤーは、対象のカードの持ち主である（総合ルール 第2部 第21章 1-2）。
          player: targets[0] === undefined ? undefined : findAnywhere(state, targets[0].id)?.owner,
          answer: yes ? 'はい' : 'いいえ',
        },
      })
      if (!yes) return { state: current, value: false, logged: true }

      // 対象を持たない動きは、同じ動きの命令を実行する。その命令が自分の行をログに積む（ADR-0065）。
      if (instruction.action === '1枚引く') {
        const drawing: Instruction = { kind: 'カードを引く', player: context.controller, count: 1 }
        return { state: runInstruction(current, drawing, context, shown), value: true, logged: true }
      }
      if (instruction.action === '山札の1番上のカードをエネルギーゾーンにフリーズして置く') {
        const { to, orientation } = ZONE_PLACE_SPECS['エネルギーゾーンにフリーズして置く']
        const placing: Instruction = { kind: '山札の1番上をゾーンへ置く', action: 'エネルギーゾーンにフリーズして置く', to, orientation }
        return { state: runInstruction(current, placing, context, shown), value: true, logged: true }
      }

      // 動きは、手札へ置く（「加える」も「戻す」も同じ）。動かしたカードの名指しを残せるよう、動かす前の盤面を渡す。
      for (const target of targets) {
        const owner = findAnywhere(current, target.id)?.owner
        const from = locateAnywhere(current, target.id)
        const moved = moveToZone(current, [target.id], '手札', { orientation: 'リリース' })
        current =
          moved === current || owner === undefined
            ? moved
            : record(
                moved,
                {
                  kind: '命令を実行した',
                  controller: context.controller,
                  instruction: { kind: 'ゾーンへ置く', card: target.id, action: '手札に加える', to: '手札', player: owner, from },
                },
                current,
              )
      }
      return { state: current, value: true, logged: true }
    }
    case '複数を選ぶ': {
      // 選ぶのは能力の支配者で、1 枚ずつ聞く。選んだものは次の候補から外れる。途中で盤面は変わらない
      // （ADR-0055）。
      const { candidates, count } = instruction
      // 候補が無い、または 0 枚を選ばせるなら、選ぶという行動は実行できない（総合ルール 第1部 第1章 3）。
      // 効果はそこで終わらず、空の並びを受け取って続く。
      if (count <= 0 || candidates.length === 0) return { state, value: [] }

      const chosen: unknown[] = []
      if (candidates.length <= count) {
        // 選ぶ余地が無いので、聞かずに全部を選ぶ（相手に手札を捨てさせる命令と同じ扱い）。
        chosen.push(...candidates)
      } else {
        for (let nth = 1; nth <= count; nth += 1) {
          const remaining = candidates.filter((one) => !chosen.includes(one))
          const picked = context.chooser(
            remaining,
            context.controller,
            '効果の対象',
            state,
            false,
            context.source,
            undefined,
            count >= 2 ? { nth, of: count } : undefined,
          )
          if (!remaining.includes(picked)) throw new Error('候補にないものが選ばれた')

          chosen.push(picked)
        }
      }
      // 選んだカードごとに、`選ぶ` と同じ行を 1 行ずつ積む。ログの形は 1 枚を選ぶ命令と変わらない。
      const asChoice: Instruction = { kind: '選ぶ', candidates, mayDecline: false }
      const next = chosen.reduce<DuelState>(
        (current, one) =>
          record(current, {
            kind: '命令を実行した',
            controller: context.controller,
            instruction: loggedInstruction(asChoice, one, context.controller),
          }),
        state,
      )
      return { state: next, value: chosen, logged: true }
    }
    case '相手に手札を捨てさせる': {
      // 選ぶのは手札の持ち主である相手で、候補はその手札（ADR-0052）。効果は候補にも選ばれた
      // カードにも触れない。
      const opponent = opponentOf(context.controller)
      const hand = cardsIn(state, opponent, '手札')
      // 0 枚（または 0 枚を捨てさせる）なら何も起きない。ログも積まない（`recorded`）。
      if (instruction.count <= 0 || hand.length === 0) return { state, value: undefined }

      // 手札が足りなければ、聞かずにあるだけ捨てる（総合ルール 第4部 第10章 2）。
      const discarded: CardInstance[] = []
      if (hand.length <= instruction.count) {
        discarded.push(...hand)
      } else {
        // 1 枚ずつ選ばせる。選んだカードは次の候補から外れる。途中で盤面は変わらない。
        for (let nth = 1; nth <= instruction.count; nth += 1) {
          const candidates = hand.filter((one) => !discarded.includes(one))
          const chosen = context.chooser(
            candidates,
            opponent,
            '捨てる手札',
            state,
            false,
            context.source,
            undefined,
            instruction.count >= 2 ? { nth, of: instruction.count } : undefined,
          )
          if (!candidates.includes(chosen as CardInstance)) throw new Error('候補にないものが選ばれた')

          discarded.push(chosen as CardInstance)
        }
      }
      // 選び終えてから、まとめて捨札に置く。
      const next = moveToZone(state, discarded.map((one) => one.id), '捨札')
      return { state: next, value: undefined, subject: discarded }
    }
    case '相手の手札を見る': {
      // 見るのは能力の支配者で、見られるのはその相手の手札である（ADR-0041）。
      // 手札の並びは公開されていない。引いた順などが一覧から読めないよう、中身だけで並べる。
      // 同じ名前の中は識別子の順にする。見せる一覧の並び（`protocol.ts` の `orderShown`）と、ログの名指しの
      // 並びをそろえるためで、手札の持ち順（引いた順など）はどちらにも出ない。
      const hand = [...cardsIn(state, opponentOf(context.controller), '手札')].sort(byNameThenId)
      // 0 枚なら新しく見えるものが無い。聞かずに、見たことだけを積む（`subject` が空の並び）。
      if (hand.length === 0) return { state, value: undefined, subject: hand }

      context.chooser(
        [CONFIRMATION],
        context.controller,
        '見たカードの確認',
        state,
        false,
        context.source,
        hand,
      )
      // 見たカードは効果に返さない。効果が相手の手札の中身で分岐する口は作らない。
      return { state, value: undefined, subject: hand }
    }
    case '相手の手札を見て選ぶ': {
      // 見るのも選ぶのも能力の支配者で、見られるのはその相手の手札である（ADR-0069）。並びは
      // `相手の手札を見る` と同じく、中身だけで決める。
      const opponent = opponentOf(context.controller)
      const hand = [...cardsIn(state, opponent, '手札')].sort(byNameThenId)
      const looked = (current: DuelState): DuelState =>
        record(current, {
          kind: '命令を実行した',
          controller: context.controller,
          instruction: { kind: '相手の手札を見る', count: hand.length, cards: hand.map(({ id }) => id) },
        })
      // 0 枚なら新しく見えるものが無い。聞かずに、見たことだけを積む。
      if (hand.length === 0) return { state: looked(state), value: undefined, logged: true }

      // 絞り込みに合うカードが無くても、一覧は届ける（確認だけの選択）。見ることは絞り込みによらず起きる。
      const matching = hand.filter((one) => matchesHandConditions(one.card, instruction.conditions))
      const chosen = context.chooser(
        matching.length === 0 ? [CONFIRMATION] : matching,
        context.controller,
        '相手の手札から選ぶ',
        state,
        matching.length === 0 ? false : instruction.mayDecline,
        context.source,
        hand,
      )
      // 見たことは、答えを受け取ってから積む（`相手の手札を見る` と同じ）。選んだ行は積まない。
      const afterLook = looked(state)
      if (chosen === undefined || chosen === CONFIRMATION) return { state: afterLook, value: undefined, logged: true }
      if (!matching.includes(chosen as CardInstance)) throw new Error('候補にないものが選ばれた')

      // 処置は種類で持つ。今は「捨てる」だけで、相手の捨札に表向きで置かれる（名前は 2 人に出る）。
      const target = chosen as CardInstance
      const moved = moveToZone(afterLook, [target.id], '捨札')
      return {
        state: record(
          moved,
          {
            kind: '命令を実行した',
            controller: context.controller,
            instruction: { kind: 'ゾーンへ置く', card: target.id, action: '捨札に置く', to: '捨札', player: opponent, from: { zone: '手札', player: opponent } },
          },
          afterLook,
        ),
        value: undefined,
        logged: true,
      }
    }
    case '自分の山札を読む': {
      // 読むのは能力の支配者で、読まれるのはその山札である（ADR-0042）。山札の順序は効果に渡さない。
      // 並びは中身だけで決める——持ち順で返すと、山札の順序が読めてしまう。
      const read = [
        ...cardsIn(state, context.controller, 'プランゾーン').map((one) => inZone(one, 'プランゾーン')),
        ...cardsIn(state, context.controller, '山札').map((one) => inZone(one, '山札')),
      ].sort(byNameThenId)
      // 読んだカードは、効果が命令の対象にできる（選んだカードを動かす命令に渡せる）。
      for (const one of read) shown.add(one.id)
      // 0 枚でも読んだことは積む（`subject` が空の並び）。
      return { state, value: read, subject: read }
    }
    case '山札をシャッフルする': {
      // 混ぜるのは支配者の山札で、プランゾーンにカードがあれば、裏向きにしてから混ぜる
      // （総合ルール 第2部 第21章 3-5）。裏向きにすると山札の 1 番上に移り、プランゾーンは無くなる。
      const player = context.controller
      const plan = cardsIn(state, player, 'プランゾーン')
      const flipped = faceDownPlan(state, player)
      // 乱数は盤面が持つ列から取り、進めた続きを盤面に戻す（ADR-0042）。
      const mixed = shuffle(cardsIn(flipped, player, '山札'), state.random)
      return {
        state: { ...putInZone(flipped, player, '山札', mixed.value), random: mixed.random },
        value: undefined,
        subject: plan,
      }
    }
    case '破壊する': {
      if (!shown.has(instruction.target.id)) {
        throw new Error('効果に見せていないカードが対象にされた')
      }
      // 破壊されたユニットは持ち主の捨札の一番上に置かれる（総合ルール 第2部 第21章 5-1）。
      // すでにスクエアを離れていればこの行動は実行されない。
      return {
        state: moveToZone(state, discardedFromSquares(state, [instruction.target.id]), '捨札'),
        value: undefined,
      }
    }
    case 'プレイヤーにダメージを与える': {
      // スマッシュ判定はここでは始めない。効果の解決中はルールエフェクトがチェックされない
      // （総合ルール 第4部 第8章 4）ため、次に優先権が発生する時に `settleBeforePriority`
      // がまとめて処理する。
      return { state: damagePlayer(state, instruction.player, instruction.amount), value: undefined }
    }
    case 'ユニットにダメージを与える': {
      if (!shown.has(instruction.target.id)) {
        throw new Error('効果に見せていないカードが対象にされた')
      }
      // ＢＰと同じかそれ以上のダメージを受けたユニットが捨札に置かれること（総合ルール
      // 第4部 第14章 4-6）もルールエフェクトの仕事なので、ここでは始めない。すでに
      // スクエアを離れていればこの行動は実行されない（同 第1部 第1章 3）。`dealDamage` は
      // スクエアにないカードには何もしないので、ここでは何も足さない。
      return { state: dealDamage(state, instruction.target.id, instruction.amount), value: undefined }
    }
    case '向きを変える': {
      if (!shown.has(instruction.target.id)) {
        throw new Error('効果に見せていないカードが対象にされた')
      }
      // すでにその向きなら、リリースすることもフリーズすることもできない（総合ルール
      // 第2部 第24章 1-1）ので、この行動は実行されない（同 第1部 第1章 3）。スクエアや
      // エネルギーゾーンを離れていた場合も同じで、どちらの手続きも盤面をそのまま返す。
      // エネルギーを指す対象だけが `zone` を持つ（`effect.ts` の `EnergyInZone`）。向きを
      // 変えられるのは支配者のエネルギーだけで、相手のエネルギーゾーンにあるカードを指して
      // いても盤面は変わらない（見せたカードがそこへ移った場合など）。
      const { target, orientation } = instruction
      return {
        state:
          'zone' in target
            ? setOrientationInEnergyZone(state, context.controller, target.id, orientation)
            : setOrientationOnSquare(state, target.id, orientation),
        value: undefined,
      }
    }
    case 'ゾーンへ置く': {
      if (!shown.has(instruction.card.id)) {
        throw new Error('効果に見せていないカードが対象にされた')
      }
      // すでに写しが指していた場所を離れていればこの行動は実行されない（総合ルール 第1部 第1章 3）。
      // `moveToZone` は識別子だけで全ゾーンから探すので、移った先から動かさないよう、ここで何もせずに返す（#283）。
      if (!isWhereRead(state, instruction.card)) return { state, value: undefined }

      const owner = findAnywhere(state, instruction.card.id)?.owner
      const from = locateAnywhere(state, instruction.card.id)
      // スクエアから捨札へ置くことは「破壊する」にあたり（総合ルール 第2部 第21章 1-5）、
      // それを見て誘発する能力がある（同 第4部 第7章 6）。誘発は `moveToZone` が探す。
      return {
        owner,
        from,
        state: moveToZone(state, [instruction.card.id], instruction.to, {
          orientation: instruction.orientation,
          position: instruction.position,
        }),
        value: undefined,
      }
    }
    case 'トラップゾーンのカードを捨札に置く': {
      if (!shown.has(instruction.card.id)) {
        throw new Error('効果に見せていないカードが対象にされた')
      }
      // すでにトラップゾーンを離れていれば実行されない（総合ルール 第1部 第1章 3）。
      const found = findInZone(state, instruction.card.player, 'トラップゾーン', instruction.card.id)
      if (found === undefined) return { state, value: undefined }

      // 置いた後は捨札で公開されるので、その表記を効果に返す（ADR-0067）。
      return {
        owner: instruction.card.player,
        from: { zone: 'トラップゾーン', player: instruction.card.player },
        state: moveToZone(state, [instruction.card.id], '捨札', { orientation: 'リリース' }),
        value: found.card,
      }
    }
    case '山札の1番上をゾーンへ置く': {
      // 効果に見せていないカードだが、選ばれたものではなく位置で指定されたものなので
      // `shown` の検査は要らない。効果はどのカードが動いたかを知らないままである。
      const top = topOfLibrary(state, context.controller)
      // 山札が空ならこの行動は実行されない（総合ルール 第1部 第1章 3）。効果は続く。
      if (top === undefined) return { state, value: undefined }

      return {
        state: moveToZone(state, [top.id], instruction.to, { orientation: instruction.orientation }),
        value: undefined,
        subject: top,
      }
    }
    case 'スクエアへ置く': {
      if (!shown.has(instruction.card.id)) {
        throw new Error('効果に見せていないカードが対象にされた')
      }
      // 「登場」ではないので、`play.ts` の `placePlayedUnit` を通さない。ここを通らない
      // ことで、「登場した時」「味方が登場した時」の誘発（`triggerAppearance`・
      // `triggerAllyAppearance`）も「根性」による向きの置換
      // （総合ルール 第5部 第6章 3）も起こらない。指定された向きがそのまま使われる。
      // 「向きを変えない」なら、置く瞬間にスクエアにいるユニットの向きを使う。スクエアにいなければ
      // 実行されない（総合ルール 第1部 第1章 3）。
      const located = locateOnSquares(state, instruction.card.id)
      const orientation = instruction.orientation === '変えない' ? located?.instance.orientation : instruction.orientation
      if (orientation === undefined) return { state, value: undefined }

      // スクエアにいるユニットを置き直す時は、支配者を変更しない。ゾーンから置くカードは、能力の
      // 支配者のユニットになる（ADR-0088）。
      const moved = moveToSquare(state, instruction.card.id, instruction.square, {
        controller: located?.instance.controller ?? context.controller,
        orientation,
      })
      return { state: checkPlacedByEffect(moved, instruction.card.id), value: undefined }
    }
    case '入れ替える': {
      const [first, second] = instruction.cards
      if (!shown.has(first.id) || !shown.has(second.id)) {
        throw new Error('効果に見せていないカードが対象にされた')
      }
      // 2 枚を同時に置き直す。どちらも置いた後に、侵入と「勇気」の起動条件を確認する（ADR-0039）。
      // 置かれる順番は選ばせない（ADR-0088）。
      const swapped = swapOnSquares(state, first.id, second.id)
      if (swapped === state) return { state, value: undefined }
      return { state: checkPlacedByEffect(checkPlacedByEffect(swapped, first.id), second.id), value: undefined }
    }
    case '対象を持たない誘発型能力を作る': {
      // 作成された能力の支配者は、作成した効果の支配者である（総合ルール 第4部 第7章 1）。対象が無いので、
      // `shown` の検査も、対象の場所の検査も要らない。
      const created = {
        ability: instruction.ability,
        controller: context.controller,
        affecting: undefined,
        createdBy: context.source,
        createdIn: state.turn.number,
      }
      return { state: { ...state, createdAbilities: [...state.createdAbilities, created] }, value: undefined }
    }
    case '誘発型能力を作る': {
      // 対象を持つ命令なので、他と同じく engine が見せたカードでなければならない。
      if (!shown.has(instruction.affecting.id)) {
        throw new Error('効果に見せていないカードが対象にされた')
      }
      // 捨札のカードを対象にする能力は、作成する時に対象が捨札にある場合だけ作成する。捨札以外の
      // カード（手札など）を指す能力を盤面に持つと、その識別子が相手にも送られてしまう
      // （`perspective.ts` の `VisibleCreatedAbility`、ADR-0004）うえ、誘発することもない。
      // 実行できない行動は実行されない（総合ルール 第1部 第1章 3）。
      if (instruction.ability.place === '捨札' && !isInDiscardPileOfAnyone(state, instruction.affecting.id)) {
        return { state, value: undefined }
      }

      // 作られた能力の支配者は、作った効果の支配者である（総合ルール 第4部 第7章 1）。
      const created = {
        ability: instruction.ability,
        controller: context.controller,
        affecting: instruction.affecting.id,
        createdBy: context.source,
        createdIn: state.turn.number,
      }
      return { state: { ...state, createdAbilities: [...state.createdAbilities, created] }, value: undefined }
    }
    case '継続効果を作成する': {
      if (!shown.has(instruction.target)) {
        throw new Error('効果に見せていないカードが対象にされた')
      }
      // 支配者は作った効果の支配者である（総合ルール 第4部 第7章 1）。並びの末尾に足すので、
      // 発生した順が保たれる。常在型能力の継続効果と順を比べるための値も持たせる（同 第12章 5-4）。
      const created = {
        target: instruction.target,
        change: instruction.change,
        until: instruction.duration,
        controller: context.controller,
        createdIn: state.turn.number,
        occurredAt: nextOccurrence(state),
      }
      const after = { ...state, createdContinuousEffects: [...state.createdContinuousEffects, created] }
      return { state: after, value: undefined, ...moveDirectionsAfter(after, instruction) }
    }
    case 'プランを裏返す': {
      // プランが無ければこの行動は実行されない（総合ルール 第1部 第1章 3）。効果は続く。
      // `faceDownPlan` がプランの無い盤面をそのまま返すので、ここでは何も足さない。
      return { state: faceDownPlan(state, instruction.player), value: undefined }
    }
    case 'カードを引く': {
      // 引けない場合は何も起こらないだけで、効果は続く（総合ルール 第1部 第1章 3）。
      // 引けた分だけを積むので（`log.ts` の `カードを引く`）、引く前に 1 番上を控える。
      let current = state
      const drawn: CardInstance[] = []
      for (let count = 0; count < instruction.count; count += 1) {
        const top = topOfLibrary(current, instruction.player)
        if (top === undefined) break

        current = draw(current, instruction.player)
        drawn.push(top)
      }
      // 1 枚も引けなければ何も触れていない。空の並びを渡すと「0 枚引いた」が積まれる
      // （`recorded`）ので、触れなかったことを `undefined` で言う。
      return { state: current, value: undefined, subject: drawn.length === 0 ? undefined : drawn }
    }
  }
}

/** 命令を 1 つ実行し、ログに残す。「してもよい」の「はい」の動きが、同じ命令を使うために呼ぶ。 */
function runInstruction(
  state: DuelState,
  instruction: Instruction,
  context: EffectContext,
  shown: Set<CardId>,
): DuelState {
  return recorded(state, apply(state, instruction, context, shown), instruction, context.controller)
}

/** そのカードが、いずれかのプレイヤーの捨札にあるか。 */
function isInDiscardPileOfAnyone(state: DuelState, id: CardId): boolean {
  return PLAYERS.some((player) => findInZone(state, player, '捨札', id) !== undefined)
}

/**
 * 効果に見せた写しが指していた場所に、そのカードがいまもあるか。
 *
 * スクエアのユニットなら、どこかのスクエアにいるか。スクエアからスクエアへの移動は新しい
 * カードにならない（総合ルール 第2部 第21章 1-4）ので、どのスクエアかは問わない。ゾーンの
 * カードなら、写しが指していたゾーンにあるか。カードは持ち主のゾーンにしか置かれない
 * （同 1-2）ので、トラップゾーン以外はゾーンの種類だけで見る。トラップゾーンのカードは、
 * 写しが持つプレイヤーのトラップゾーンを見る。
 */
function isWhereRead(state: DuelState, card: CardInZone | UnitOnSquare | SmashCard | CardInTrapZone): boolean {
  if ('square' in card) return locateOnSquares(state, card.id) !== undefined
  if ('player' in card) return findInZone(state, card.player, card.zone, card.id) !== undefined
  return PLAYERS.some((player) => findInZone(state, player, card.zone, card.id) !== undefined)
}

/** 山札かプランゾーンにあるカードを、効果に見せる形に写す。 */
function inZone(instance: CardInstance, zone: '山札' | 'プランゾーン'): CardInZone {
  return { id: instance.id, zone, card: instance.card }
}

/**
 * カード名の順、同じ名前の中は識別子の順。持ち順を使わない並べ方である。
 *
 * 識別子はシャッフルする前のデッキの並びから決まる（`setup.ts` の `library`）ので、山札の
 * 順序を表さない。
 */
function byNameThenId(a: { readonly id: CardId; readonly card: Card }, b: { readonly id: CardId; readonly card: Card }): number {
  if (a.card.name !== b.card.name) return a.card.name < b.card.name ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/**
 * 手札のカードが、絞り込みの条件をすべて満たすか（ADR-0069）。空の並びは、絞り込まない。
 * 属性は、カードに書かれたものを参照する。手札のカードには継続効果が及ばない。
 */
function matchesHandConditions(card: Card, conditions: readonly HandCondition[]): boolean {
  return conditions.every((condition) =>
    condition.axis === '種別' ? card.type === condition.value : card.attributes.includes(condition.value),
  )
}

/**
 * 効果が見せる一覧に載せたカードを、盤面のカードに引き直す。
 *
 * 効果が読んだものだけを載せられる（`shown` に入っているもの）。`zones` のゾーンから探す。山札を
 * 見せる一覧はプランゾーンと山札、相手に見せる一覧は支配者の手札である。見つからなければ、その
 * カードはもうそこを離れているので、一覧には載せない。
 */
function instancesOf(
  state: DuelState,
  player: Player,
  listed: readonly CardInZone[],
  shown: ReadonlySet<CardId>,
  zones: readonly PlayerZone[],
): readonly CardInstance[] {
  const held = zones.flatMap((zone) => cardsIn(state, player, zone))
  return listed.flatMap(({ id }) => {
    if (!shown.has(id)) throw new Error('効果に見せていないカードが見せる一覧に載せられた')
    const found = held.find((one) => one.id === id)
    return found === undefined ? [] : [found]
  })
}

/** 支配者の手札を相手に見せたことを、ログに積む形にする。 */
function loggedRevealedHand(cards: readonly CardInstance[]): LoggedInstruction {
  return { kind: '相手に手札を見せる', count: cards.length, cards: cards.map(({ id }) => id) }
}

/**
 * 効果によってスクエアに置かれたユニットについて、トラップの発動条件（総合ルール 第2部
 * 第20章 3-6）と「勇気」の起動条件（同 第5部 第2章 2）を確かめる。どちらの条文も「相手の
 * ユニットが置かれた」とだけ書き、置き方を限っていないので、登場（`play.ts`）や移動
 * （`move.ts`）と同じく満たしうる。ゾーンから置いた場合も、別のスクエアから置き直した場合も
 * 同じに扱う。
 *
 * 置かれた後にスクエアにいなければ（カードがどこにも見つからず、`moveToSquare` が何も
 * しなかった）、何も起きていないので確かめない。ユニット以外のカードが置かれた場合も、
 * 「ユニットが」にあたらないので確かめない。
 */
function checkPlacedByEffect(state: DuelState, id: CardId): DuelState {
  const located = locateOnSquares(state, id)
  if (located === undefined) return state

  const { instance, square } = located
  if (instance.card.type !== 'ユニット') return state

  const placed: UnitOnSquare = { id, square, card: instance.card, controller: instance.controller }
  return checkCourageCondition(checkIntrusion(state, placed), placed)
}

/**
 * 効果に見せる盤面。写し方そのものは `view.ts` にあり、ここは効果の経路に固有のところ
 * （発生源の引き直しと、見せたカードの記録）だけを渡す。
 */
function effectView(
  currentState: () => DuelState,
  context: Pick<EffectContext, 'controller' | 'self'>,
  shown: Set<CardId>,
): DuelView {
  return duelView(currentState, {
    controller: context.controller,
    /**
     * 発生源を解決する時のデータで返す。スクエアを離れていれば誘発した時点の写しを使う
     * （総合ルール 第4部 第8章 2-5、`effect.ts` の `DuelView.self`）。
     */
    self: () => {
      if (context.self === undefined) return undefined

      const located = locateOnSquares(currentState(), context.self.id)
      if (located === undefined || located.instance.card.type !== 'ユニット') return context.self
      return {
        id: located.instance.id,
        square: located.square,
        card: located.instance.card,
        controller: located.instance.controller,
      }
    },
    show: (id) => shown.add(id),
    // 効果が見るのは継続効果を適用した後のデータである（総合ルール 第4部 第12章 2）。
    data: continuousData,
  })
}

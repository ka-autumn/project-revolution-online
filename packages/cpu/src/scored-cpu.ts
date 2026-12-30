import { activatedAbilitiesOf, courageOf, hasDetermination, hasDream, hopeOf, nextInt, squareInDirection } from '@revolution/engine'
import type {
  BattleOccasion,
  Card,
  CardId,
  CardInstance,
  ChoiceAnswer,
  DuelPerspective,
  DuelView,
  EffectStep,
  LegalAction,
  Player,
  Random,
  Square,
  UnitCard,
  WireCandidate,
  WireChoice,
} from '@revolution/engine'
import { NEVER, arrivalScore, moveGain, playCostOf, threatOf } from './arrival.js'
import type { Arrival, Viewpoint } from './arrival.js'
import { movePrevented, onSquare, viewFrom } from './effect-view.js'
import type { ProbeSetting } from './effect-view.js'
import { SQUARES, cardBasePoints, fighterOfCard, seenBasePoints, smashDamageFrom, unitBasePoints } from './forecast.js'
import type { ActionView, ChoiceView, CpuPlayer } from './player.js'
import { keyOfWire, probeChoice, probeEffect } from './probe.js'
import {
  areaFor,
  countIn,
  energyColorsOf,
  findVisible,
  levelSatisfied,
  opponentOf,
  releasedEnergyOf,
  sameSquare,
  smashCountOf,
  trustOf,
  unitsOf,
  visibleIn,
} from './sight.js'
import type { SeenUnit } from './sight.js'
import { nextSmasher } from './smash-order.js'

/**
 * 場面ごとに手へ点数を付けて選ぶ CPU（ADR-0060 の段階 2、#366）。
 *
 * 行える手それぞれに点数を付け、いちばん高い手を選ぶ。同じ点数の手が複数あれば、乱数で選ぶ。
 * `優先権を放棄する` は 0 点で、点数が正の手が残っている間は放棄しない。
 *
 * 効果の損得は、効果を空回しして出てくる命令から判定する（ADR-0062、`probe.ts`）。カードを
 * 名指ししない（ADR-0002）。
 */

/** エネルギーを 1 枚使うことの点数。得にならないプレイで優先権を放棄しないことを防ぐ。 */
const ENERGY_USE = 50
/** 目標の枚数に届くまでの、エネルギーを置く手の点数。ほかのどの手より先に置く。 */
const ENERGY_BELOW_TARGET = 5000
/** 目標の枚数を超えて、エネルギーを 1 枚増やすことの点数。 */
const ENERGY_ABOVE_TARGET = 300
/** 手札がエネルギーより多い時、その差 1 枚につき、エネルギーを増やす点数に足す点数。 */
const ENERGY_PER_SURPLUS_CARD = 200
/** 手札のほかのカードが要るのに、エネルギーゾーンに無い色を追加する点数。 */
const MISSING_COLOR = 400
/** デッキが分からない時の、エネルギーの目標の枚数。ほとんどのカードはレベル 7 以下である。 */
const DEFAULT_ENERGY_TARGET = 7
/** トラップを伏せる点数。 */
const SET_TRAP = 150
/** 起動型能力・トラップ・「勇気」を使う時に引く点数。使えば無くなるもの・支払うもの。 */
const ABILITY_COST = 100
/** 同じ点数とみなす差。 */
const EPSILON = 1e-6

/** 点数を付ける時に、何度も参照するもの。 */
interface Context extends Viewpoint {
  readonly view: ActionView
}

/** 盤面のどこかで見えているカード。 */
function cardOf(perspective: DuelPerspective, id: CardId): Card | undefined {
  return findVisible(perspective, id)?.card
}

// ---------------------------------------------------------------------------------------------
// エネルギー
// ---------------------------------------------------------------------------------------------

/**
 * エネルギーの目標の枚数。自分のデッキのカードの最大レベルである。
 *
 * それだけあれば、デッキのどのカードもレベルを満たせる（総合ルール 第1部 第2章 3-1）。
 */
export function energyTargetOf(deck: readonly Card[]): number {
  if (deck.length === 0) return DEFAULT_ENERGY_TARGET
  return Math.max(...deck.map((card) => card.level))
}

/**
 * エネルギーを置く手の点数。置けるのはエネルギーフェイズに 1 枚だけである（総合ルール 第3部 第7章 1）。
 *
 * 目標の枚数に届くまでは必ず置き、手札に持っておく基礎点が低いカードから置く。手札のほかのカードが
 * 要る色を追加するカードは、先に置く。目標を超えた後は、エネルギーを 1 枚増やす得が、そのカードを手札に
 * 持っておく基礎点を上回る時だけ置く。手札がエネルギーより多いほど、増やす得は大きい。
 */
function energyScore(context: Context, id: CardId): number {
  const { perspective, me } = context
  const card = cardOf(perspective, id)
  if (card === undefined) return NEVER

  const hand = visibleIn(perspective, me, '手札').filter((each) => each.id !== id)
  const colors = energyColorsOf(perspective, me)
  const missing = new Set(hand.flatMap((each) => each.card.colors).filter((color) => !colors.has(color)))
  const addsColor = card.colors.filter((color) => missing.has(color)).length * MISSING_COLOR
  const keep = keepBasePoints(card)

  const placed = countIn(perspective, me, 'エネルギーゾーン')
  if (placed < energyTargetOf(context.view.deck)) return ENERGY_BELOW_TARGET - keep + addsColor

  const surplus = Math.max(0, hand.length + 1 - placed)
  return ENERGY_ABOVE_TARGET + surplus * ENERGY_PER_SURPLUS_CARD - keep + addsColor
}

/** カードを手札に持っておく基礎点。エネルギーに置くカードを選ぶのに使う。 */
function keepBasePoints(card: Card): number {
  return cardBasePoints(card) * 0.5
}

// ---------------------------------------------------------------------------------------------
// ユニットのプレイと移動
// ---------------------------------------------------------------------------------------------

/** 登場した時に誘発する能力の損得。登場させたものとして効果を回す。 */
function appearanceScore(context: Context, card: UnitCard, square: Square, id: CardId): number {
  const arriving: SeenUnit = {
    id,
    card,
    square,
    controller: context.me,
    bp: card.bp,
    sp: card.sp,
    moveIcon: card.moveIcon,
    grantedKeywords: [],
    damage: 0,
    released: true,
  }
  const setting: ProbeSetting = {
    perspective: context.perspective,
    controller: context.me,
    self: onSquare(arriving),
    arriving,
    unpaidEnergy: playCostOf(card),
  }

  return card.abilities.reduce((sum, ability) => {
    if (ability.kind !== '誘発型能力' || ability.event !== '登場した時') return sum
    return sum + (probeEffect(setting, ability.effect) ?? 0)
  }, 0)
}

function playScore(context: Context, id: CardId, square: Square | undefined, usesDetermination = false): number {
  const card = cardOf(context.perspective, id)
  if (card === undefined) return NEVER

  if (card.type === 'ユニット') {
    if (square === undefined) return NEVER
    const arrival: Arrival = {
      card,
      bp: card.bp,
      sp: card.sp,
      fighter: fighterOfCard(card),
      from: { card: id, energyUsed: playCostOf(card) },
      played: true,
      usesDetermination,
    }
    return arrivalScore(context, arrival, square) + appearanceScore(context, card, square, id) - ENERGY_USE
  }

  if (card.type === 'トラップ') return NEVER

  const effect = probeEffect({ perspective: context.perspective, controller: context.me, unpaidEnergy: playCostOf(card) }, card.effect)
  return effect === undefined ? NEVER : effect - ENERGY_USE - keepBasePoints(card) * 0.2
}

/**
 * このメインフェイズに、そのユニットをもう移動したか。
 *
 * ユニットを移動できるのはメインフェイズだけである（総合ルール 第3部 第8章 2-5）。ログの、いまの
 * メインフェイズに入った後の行動を参照する。
 */
function movedThisPhase(perspective: DuelPerspective, id: CardId): boolean {
  const log = perspective.log
  for (let index = log.length - 1; index >= 0; index -= 1) {
    const event = log[index]?.event
    if (event === undefined) continue
    if (event.kind === '進行が変わった' && event.to.phase === 'メインフェイズ') return false
    if (event.kind === '行動した' && event.action === 'ユニットを移動する' && event.card === id) return true
  }
  return false
}

/** そのプレイヤーから見た、エリアの前後。味方エリアが 0、敵エリアが 2。 */
function depthOf(me: Player, square: Square): number {
  const area = areaFor(me, square)
  return area === '味方エリア' ? 0 : area === '中央エリア' ? 1 : 2
}

/** そのユニットを移動先へ動かした後の盤面の射影。点数を比べるためだけに使う。 */
function movedPerspective(perspective: DuelPerspective, id: CardId, destination: Square): DuelPerspective {
  const from = perspective.squares.findIndex((cards) => cards.some((card) => card.id === id))
  const moving = perspective.squares[from]?.find((card) => card.id === id)
  if (moving === undefined) return perspective

  const to = SQUARES.findIndex((square) => sameSquare(square, destination))
  return {
    ...perspective,
    squares: perspective.squares.map((cards, index) =>
      index === from ? cards.filter((card) => card.id !== id) : index === to ? [...cards, moving] : cards,
    ),
  }
}

/**
 * 手札のユニットをいまプレイした時の、いちばん高い点数。プレイできるユニットが無ければ 0。
 *
 * プレイできるのは、自分のユニットのいない味方エリアか中央エリアのスクエアである（総合ルール
 * 第2部 第20章 1-3）。
 */
function bestUnitPlay(context: Context): number {
  const { perspective, me } = context
  // レベル 0 のカードは、エネルギーをフリーズせずにプレイできる（総合ルール 第1部 第2章 3-4）。
  const released = releasedEnergyOf(perspective, me).length

  let best = 0
  for (const each of visibleIn(perspective, me, '手札')) {
    if (each.card.type !== 'ユニット' || !levelSatisfied(perspective, me, each.card)) continue
    if (each.card.level > 0 && released === 0) continue
    for (const square of SQUARES) {
      if (areaFor(me, square) === '敵エリア') continue
      if (context.units.some((unit) => unit.controller === me && sameSquare(unit.square, square))) continue
      // 「決意」を持つユニットは、中央エリアへは使用してプレイすると見込む。
      // 継続効果で与えられた「決意」を参照せず、カードに書かれた能力だけで判定するのは、自分の射影が、手札の
      // カードに与えられたキーワード能力を持たないため（持つのは、プランゾーンのカードの「夢」などだけ）。
      // 「決意」を与える効果を実装する時は、射影に持たせて、ここでも参照する。
      best = Math.max(best, playScore(context, each.id, square, hasDetermination(each.card)))
    }
  }
  return best
}

/** 「下がる」移動で、場所の基礎点がこれだけ上がらなければ移動しない。 */
const RETREAT_MARGIN = 100

/**
 * ユニットを移動する手の点数（総合ルール 第3部 第8章 2-5）。目的のある移動にだけ点数を付ける。
 *
 * - 攻め込む: 移動先に敵がいる。バトルの予測で点数を付ける。
 * - 前へ進む: 敵エリアに近づく。スマッシュのダメージが増える（同 第3部 第9章 1）。
 * - 場所を空ける: 横へ動く。空けたスクエアに手札のユニットをプレイすると、プレイの点数が上がる時だけ
 *   選ぶ。点数には、その後のプレイの点数を含める。信頼を持つユニットを中央のラインへ動かす時も選ぶ。
 * - 下がる: 味方エリアの側へ戻る。場所の基礎点が一定以上上がる時だけ選ぶ。BP が高く SP が低い
 *   ユニットが、敵を倒した後に味方エリアへ戻って守る、などである。
 *
 * 前へ進む移動と攻め込む移動は、同じメインフェイズに何回でも行う。場所を空ける移動と下がる移動は、
 * そのユニットがこのメインフェイズにまだ移動していない時だけにする。行ったり来たりしないためである。
 */
function moveScore(context: Context, id: CardId, destination: Square): number {
  const { perspective, me } = context
  const unit = context.units.find((each) => each.id === id)
  if (unit === undefined) return NEVER

  const gain = moveGain(context, unit, destination)

  const attacking = context.units.some((each) => each.controller !== me && sameSquare(each.square, destination))
  const step = depthOf(me, destination) - depthOf(me, unit.square)
  if (attacking || step > 0) return gain
  if (movedThisPhase(perspective, id)) return NEVER

  if (step < 0) return gain >= RETREAT_MARGIN ? gain : NEVER

  // 横へ動く。空けた後に手札のユニットをプレイした時の点数で比べる。
  const moved = movedPerspective(perspective, id, destination)
  const after = bestUnitPlay({ ...context, perspective: moved, units: unitsOf(moved) })
  const now = bestUnitPlay(context)
  const toMiddle = trustOf(unit.card) && destination.column === 1
  if (after <= now && !toMiddle) return NEVER
  return gain + after
}

// ---------------------------------------------------------------------------------------------
// トラップ・起動型能力・「勇気」・プラン
// ---------------------------------------------------------------------------------------------

/** 自分のトラップを、満たされたきっかけで発動した時の損得。きっかけが複数あれば、いちばん得なもの。 */
function trapScore(context: Context, id: CardId): number {
  const card = cardOf(context.perspective, id)
  if (card === undefined || card.type !== 'トラップ') return NEVER

  const effect = card.effect as (view: DuelView, occasion: unknown) => EffectStep<void>
  const scores = context.perspective.trapConditionsMet
    .filter((met) => met.trap === id)
    .flatMap((met) => {
      const score = probeEffect({ perspective: context.perspective, controller: context.me, unpaidEnergy: playCostOf(card) }, (view) =>
        effect(view, met.occasion),
      )
      return score === undefined ? [] : [score]
    })
  if (scores.length === 0) return NEVER
  return Math.max(...scores) - ABILITY_COST
}

/** リリース状態で動けることの点数。向きを変える命令の、味方をリリースする点数（`probe.ts`）と同じ値。 */
const ACTION_POINTS = 100

/**
 * リリース状態のユニットが、このターンにまだできることの点数（ADR-0088）。
 *
 * 移動とスマッシュはリリース状態のユニットだけが行える（総合ルール 第3部 第8章 2-5・第9章 1）。移動した
 * ユニットはリリース状態で置かれる（同 第4部 第8章 3）ので、移動した先でのスマッシュも含める。いまの
 * スクエアと、移動できるスクエアのどれかで与えられるダメージが大きいほどに、点数を大きくする。移動も
 * スマッシュもできないユニットは 0 点にする。
 */
function actionWorth(perspective: DuelPerspective, me: Player, units: readonly SeenUnit[], unit: SeenUnit): number {
  const reachable = unit.moveIcon.flatMap((direction) => {
    const destination = squareInDirection(me, unit.square, direction)
    if (destination === undefined) return []
    const blocked =
      units.some((other) => other.controller === me && sameSquare(other.square, destination)) ||
      movePrevented(perspective, unit, destination, false)
    return blocked ? [] : [destination]
  })
  const smash = Math.max(...[unit.square, ...reachable].map((square) => smashDamageFrom(me, square, unit.sp)))
  return reachable.length === 0 && smash === 0 ? 0 : ACTION_POINTS + smash
}

/**
 * 起動型能力の起動の損得。効果を空回しした点数から、起動で失うものを引く。
 *
 * 味方をフリーズするコストを持つ能力（ADR-0088）は、フリーズする味方が今できること（`actionWorth`）を失う。
 * フリーズする味方は、失うものが一番少ないものを選ぶと見込む。効果が向きを変更する分も、同じ物差しで見積もる。
 */
function activationScore(context: Context, id: CardId, index: number): number {
  const unit = context.units.find((each) => each.id === id)
  const ability = unit === undefined ? undefined : activatedAbilitiesOf(unit.card)[index]
  if (unit === undefined || ability === undefined) return NEVER

  const { perspective, me, units } = context
  const { freezesAlly } = ability.cost
  const worth = (each: SeenUnit): number => actionWorth(perspective, me, units, each)

  let loss = 0
  if (freezesAlly !== undefined) {
    const allies = viewFrom({ perspective, controller: me }).allies()
    const self = allies.find((ally) => ally.id === id)
    const payable = units.filter((each) => {
      const shown = allies.find((ally) => ally.id === each.id)
      return each.released && self !== undefined && shown !== undefined && freezesAlly(shown, self)
    })
    if (payable.length === 0) return NEVER
    loss = Math.min(...payable.map(worth))
  }

  const score = probeEffect(
    {
      perspective,
      controller: me,
      self: onSquare(unit),
      unpaidEnergy: ability.cost.energiesOfOwnColor,
      // 効果が向きを変更するユニットは、敵であることもある。移動方向とスマッシュは、そのユニットの支配者から見る。
      ...(freezesAlly === undefined ? {} : { releaseWorth: (each) => actionWorth(perspective, each.controller, units, each) }),
    },
    ability.effect,
  )
  return score === undefined ? NEVER : score - loss - ABILITY_COST
}

/**
 * 「勇気」の起動の損得（総合ルール 第5部 第2章 2）。置かれた相手のユニットに X のダメージを与える。
 * 起動したカードは手札から無くなる。
 */
function courageScore(context: Context, id: CardId): number {
  const card = cardOf(context.perspective, id)
  const courage = card === undefined ? undefined : courageOf(card)
  if (card === undefined || courage === undefined) return NEVER

  const targets = context.perspective.courageConditionsMet
    .filter((met) => met.satisfied.includes(id))
    .flatMap((met) => context.units.filter((unit) => unit.id === met.placed.id))
  const scores = targets.map((unit) =>
    unit.damage + courage.amount >= unit.bp ? seenBasePoints(unit) + threatOf(context.me, unit) : courage.amount * 0.2,
  )
  if (scores.length === 0) return NEVER
  return Math.max(...scores) - keepBasePoints(card) - ABILITY_COST
}

/** 山札がこの枚数以下なら、プランしない。山札が 0 枚になれば敗北する（総合ルール 第3部 第3章 2）。 */
const PLAN_LIBRARY_FLOOR = 10
/** 手札に加われば有利だとみなす、カードの基礎点。 */
const GOOD_CARD = 2000
/** 盤面のユニットの基礎点が、相手をこれだけ上回っていれば、勝てそうだとみなす。 */
const WINNING_MARGIN = 4000

/** そのユニットが、前（ムーブアイコンの上）へ進めるか。移動を妨げる常在型能力で動けなければ進めない（ADR-0068）。 */
function mayAdvance(perspective: DuelPerspective, controller: Player, unit: SeenUnit): boolean {
  if (!unit.moveIcon.includes('上')) return false
  const forward = squareInDirection(controller, unit.square, '上')
  return forward === undefined || !movePrevented(perspective, unit, forward, false)
}

/** 次の相手のターンに、相手にスマッシュされうるか。相手のユニットが、スマッシュできる場所にいるか、前へ進める。 */
function mayBeSmashed(context: Context): boolean {
  const opponent = opponentOf(context.me)
  return context.units.some(
    (unit) =>
      unit.controller === opponent &&
      (areaFor(opponent, unit.square) !== '味方エリア' || mayAdvance(context.perspective, opponent, unit)),
  )
}

/** そのカードの希望が、自分が受けたダメージで発動するか（総合ルール 第5部 第3章 2）。 */
function hopeFires(context: Context, card: Card): boolean {
  if (hopeOf(card) === undefined) return false
  return levelSatisfied(context.perspective, context.me, card)
}

/** 手札に加われば有利になりそうなカードか。次のターンにレベルを満たせて、基礎点が高い。 */
function goodInHand(context: Context, card: Card): boolean {
  const { perspective, me } = context
  const energy = countIn(perspective, me, 'エネルギーゾーン')
  if (card.level > energy + 1) return false

  if (card.type === 'ユニット') return unitBasePoints(card.bp, card.sp) >= GOOD_CARD
  if (card.type === 'トラップ') return false
  const effect = probeEffect({ perspective, controller: me, unpaidEnergy: playCostOf(card) }, card.effect)
  return (effect ?? 0) >= GOOD_CARD / 2
}

/**
 * 盤面と手札で勝てそうか。
 *
 * 次のターンのスマッシュで相手のスマッシュが 7 枚に届く見込みがあるか（総合ルール 第3部 第3章 1、
 * 第3部 第9章 1）、盤面のユニットの基礎点が相手を大きく上回っている。
 */
function winning(context: Context): boolean {
  const { perspective, me } = context
  const opponent = opponentOf(me)
  const damage = context.units
    .filter((unit) => unit.controller === me)
    .reduce((sum, unit) => sum + smashDamageFrom(me, unit.square, unit.sp), perspective.damage[opponent])
  if (smashCountOf(perspective, opponent) + Math.floor(damage / 1000) >= 7) return true

  const basePointsOf = (player: Player): number =>
    context.units.filter((unit) => unit.controller === player).reduce((sum, unit) => sum + seenBasePoints(unit), 0)
  return basePointsOf(me) - basePointsOf(opponent) >= WINNING_MARGIN
}

/**
 * そのプランゾーンのカードが、いま「夢」を持っているか。
 *
 * カードに書かれた「夢」だけでなく、継続効果や常在型能力が与えた「夢」も含める（ADR-0036・ADR-0070）。
 * 与えられた分は、書かれた能力と違うカードの分だけ視点が持つ（`DuelPerspective.effectiveKeywords`）。
 * 書かれたとおりのカードは含まれないので、その場合は書かれた能力を参照する。
 */
function hasDreamNow(perspective: DuelPerspective, plan: CardInstance): boolean {
  const applied = perspective.effectiveKeywords.find((each) => each.card === plan.id)
  return applied === undefined ? hasDream(plan.card) : applied.keywords.includes('夢')
}

/**
 * いまのプランを残す理由があるか。プランすると、いまのプランは捨札に置かれる（総合ルール 第3部
 * 第8章 2-3）。
 *
 * - 夢を持ち（与えられた「夢」を含む）、いまプレイできる。プランより先にプレイする（同 第2部 第21章 3、第5部 第1章）。
 * - 相手にスマッシュされうる時に、発動できる希望を持っている（同 第5部 第3章）。
 * - スマッシュされる見込みが低い時に、手札に加われば有利になりそう。プランは次のドローで手札に
 *   加わる（同 第2部 第21章 3-1）。
 * - 盤面と手札で勝てそうなので、山札を減らしてまで探す理由が無い。
 */
function keepsPlan(context: Context, planInstance: CardInstance): boolean {
  const { perspective, me } = context
  const plan = planInstance.card
  if (
    hasDreamNow(perspective, planInstance) &&
    levelSatisfied(perspective, me, plan) &&
    releasedEnergyOf(perspective, me).length > 0
  ) {
    return true
  }

  const threatened = mayBeSmashed(context)
  if (threatened && hopeFires(context, plan)) return true
  if (!threatened && goodInHand(context, plan)) return true
  return winning(context)
}

/**
 * プランする手の点数（総合ルール 第3部 第8章 2-3）。エネルギーかスマッシュを 1 枚フリーズして、
 * 山札の 1 番上を表にする。プランゾーンにカードがあれば、それを捨札に置いて次の 1 枚を表にする。
 *
 * リリース状態のスマッシュがあれば、それで支払える（同 第2部 第21章 7-5）ので、ほとんど損が無い。
 * エネルギーで支払うのは、手札にレベルを満たすカードが無く、エネルギーが余っている時だけにする。
 *
 * プランゾーンにカードがあれば、それを残す理由が無い時だけプランする（`keepsPlan`）。山札が少ない
 * 時はプランしない。
 */
function planScore(context: Context): number {
  const { perspective, me } = context
  if (countIn(perspective, me, '山札') <= PLAN_LIBRARY_FLOOR) return NEVER

  const releasedSmash = perspective.zones[me]['スマッシュゾーン'].some(
    (card) => card.kind === '見えていない' && card.orientation === 'リリース',
  )
  const playable = visibleIn(perspective, me, '手札').filter((each) => levelSatisfied(perspective, me, each.card))
  const spareEnergy = releasedEnergyOf(perspective, me).length > playable.length
  if (!releasedSmash && !spareEnergy) return NEVER

  const plan = visibleIn(perspective, me, 'プランゾーン')[0]
  if (plan !== undefined && keepsPlan(context, plan)) return NEVER

  const base = releasedSmash ? 120 : 60
  return plan === undefined ? base : base - 20
}

// ---------------------------------------------------------------------------------------------
// 手を選ぶ
// ---------------------------------------------------------------------------------------------

function scoreAction(context: Context, action: LegalAction): number {
  switch (action.kind) {
    case '優先権を放棄する':
      return 0
    case 'エネルギーを置く':
      return energyScore(context, action.card)
    case 'プランする':
      return planScore(context)
    case 'スマッシュする':
      // スマッシュする順番は `nextSmasher` が決定する。ここに来るのは、もうスマッシュしない時である。
      return NEVER
    case 'トラップを廃棄する':
      return NEVER
    case 'カードをプレイする':
      return playScore(context, action.declaration.card, action.declaration.square, action.declaration.determination === true)
    case 'トラップとしてプレイする':
      return cardOf(context.perspective, action.card)?.type === 'トラップ' ? SET_TRAP : NEVER
    case 'トラップを発動する':
      return trapScore(context, action.card)
    case 'ユニットを移動する':
      return moveScore(context, action.unit, action.destination)
    case '起動型能力を起動する':
      return activationScore(context, action.unit, action.ability)
    case '「勇気」を起動する':
      return courageScore(context, action.card)
  }
}

/**
 * 同じカードを同じスクエアへプレイする 2 つの手が、どちらもいちばん高い点数なら、「決意」を使用する手を残す
 * （ADR-0087）。人の操作の既定と向きをそろえる。相手の見えない情報で予測が外れても、使用していれば、
 * ユニットは捨札に置かれずに済む。
 */
function preferDetermination(best: readonly LegalAction[]): readonly LegalAction[] {
  const used = best.flatMap((action) =>
    action.kind === 'カードをプレイする' && action.declaration.determination === true ? [action.declaration] : [],
  )
  // 使用する手が無ければ突き合わせない。「決意」を持つカードの無いデュエルに、判断のたびの比較を追加しない。
  if (used.length === 0) return best

  return best.filter((action) => {
    if (action.kind !== 'カードをプレイする' || action.declaration.determination === true) return true
    const { card, square } = action.declaration
    return !used.some(
      (other) => other.card === card && other.square !== undefined && square !== undefined && sameSquare(other.square, square),
    )
  })
}

/** いちばん点数の高い手。同じ点数なら、`narrow` で絞ってから乱数で選ぶ。 */
function pickBest<T>(
  items: readonly T[],
  scoreOf: (item: T) => number,
  random: Random,
  narrow: (best: readonly T[]) => readonly T[] = (best) => best,
): { readonly item: T; readonly random: Random } | undefined {
  const scored = items.map((item) => ({ item, score: scoreOf(item) }))
  const top = Math.max(...scored.map((each) => each.score))
  const best = narrow(scored.filter((each) => each.score >= top - EPSILON).map((each) => each.item))
  const [first] = best
  if (first === undefined) return undefined
  if (best.length === 1) return { item: first, random }

  const picked = nextInt(random, best.length)
  const chosen = best[picked.value]
  return chosen === undefined ? undefined : { item: chosen, random: picked.random }
}

function pickAction(view: ActionView, random: Random): { readonly action: LegalAction; readonly random: Random } | undefined {
  if (view.actions.length === 0) return undefined

  const { perspective } = view
  const context: Context = { view, perspective, me: perspective.viewer, units: unitsOf(perspective) }

  const smashing = view.actions.flatMap((action) => (action.kind === 'スマッシュする' ? [action.unit] : []))
  if (smashing.length > 0) {
    const next = nextSmasher(perspective, context.me, smashing)
    const action = view.actions.find((each) => each.kind === 'スマッシュする' && each.unit === next)
    if (action !== undefined) return { action, random }
  }

  const picked = pickBest(view.actions, (action) => scoreAction(context, action), random, preferDetermination)
  return picked === undefined ? undefined : { action: picked.item, random: picked.random }
}

// ---------------------------------------------------------------------------------------------
// 選択に答える
// ---------------------------------------------------------------------------------------------

/** 候補が指すカード。見えていなければ `undefined`。 */
function candidateCard(perspective: DuelPerspective, candidate: WireCandidate): Card | undefined {
  return candidate.kind === '見えている' ? cardOf(perspective, candidate.card) : undefined
}

/**
 * コストとしてフリーズするエネルギーの点数。手札のほかのカードが要る色を持つエネルギーほど残す。
 */
function costScore(perspective: DuelPerspective, me: Player, candidate: WireCandidate): number {
  const card = candidateCard(perspective, candidate)
  if (card === undefined) return 0

  const needed = visibleIn(perspective, me, '手札').filter((each) =>
    each.card.colors.some((color) => card.colors.includes(color)),
  ).length
  return -needed
}

/**
 * 支配者の得で出した点数を、選ぶプレイヤーの得にする。`sign` は、支配者が選ぶなら 1、相手が選ぶなら -1。
 *
 * 見積もれなかった候補（`undefined`）と、選ばない点数（`NEVER`）の候補は、`sign` によらず最低点にする。
 * `sign * NEVER` は、支配者が相手の時に最高点になってしまう。
 */
export function scoreForChooser(score: number | undefined, sign: 1 | -1): number {
  return score === undefined || score === NEVER ? NEVER : sign * score
}

/**
 * バトルのきっかけを受け取る能力の効果を空回しする時に、渡すきっかけ（ADR-0088）。
 *
 * 射影した盤面は能力のきっかけを持たないので、進行中のバトルから作成する。能力は、それが誘発した
 * バトルの中で解決されるので、後から始まったバトルから順に参照する。ユニットは、効果に見せる盤面と
 * 同じ値を渡す。渡すユニットがもうスクエアにいなければ `undefined`。
 */
function battleOccasionOf(
  setting: ProbeSetting,
  source: CardId,
  event: 'ユニットが攻撃した時' | 'このカードが参加したバトルの始め',
): BattleOccasion | undefined {
  const view = viewFrom(setting)
  const units = [...view.allies(), ...view.enemies()]
  const unitOf = (id: CardId) => units.find((unit) => unit.id === id)
  for (const battle of [...setting.perspective.battles].reverse()) {
    const attacker = unitOf(battle.attacker)
    const attacked = unitOf(battle.attacked)
    if (event === 'ユニットが攻撃した時') {
      return attacker === undefined || attacked === undefined
        ? undefined
        : { kind: 'ユニットの攻撃', square: battle.square, attacker, attacked }
    }
    if (source !== battle.attacker && source !== battle.attacked) continue
    const opponent = source === battle.attacker ? attacked : attacker
    return opponent === undefined ? undefined : { kind: '参加したバトル', square: battle.square, opponent }
  }
  return undefined
}

/**
 * 効果が選ばせている候補ごとの点数（ADR-0062）。
 *
 * 発生源のカードの効果を空回しして、候補を 1 つずつ選んだ時の損得を比べる。支配者が相手の効果なら、
 * 損得の向きを反対にする（`letOpponentChooseFromMyHand` など）。回せなければ `undefined`。
 *
 * 限界: `ChoiceView` には、選択がどの能力から来たかが含まれない。そのため、発生源のカードの効果・
 * 能力を順に回し、候補の並びが同じ選択が最初に見つかった能力で点数を付ける。1 枚のカードに、同じ
 * 候補の並びから選ぶ能力が 2 つあり、効果の向きが逆（強化と破壊など）だと、別の能力の損得で答える
 * ことがある。この PR（#366）では直さず、限界として残すことを開発者と決定した。
 */
function probedTargets(
  perspective: DuelPerspective,
  choice: WireChoice,
): { readonly scores: readonly number[]; readonly declined: number } | undefined {
  if (choice.source === undefined) return undefined
  const instance = findVisible(perspective, choice.source)
  if (instance === undefined) return undefined

  const { card } = instance
  const controller = instance.controller
  const sign = controller === choice.player ? 1 : -1
  const unit = unitsOf(perspective).find((each) => each.id === instance.id)
  const setting: ProbeSetting = {
    perspective,
    controller,
    ...(unit === undefined ? {} : { self: onSquare(unit) }),
  }

  const starts: ((view: DuelView) => EffectStep<void>)[] = []
  if (card.type === 'ストラテジー' || card.type === '超必殺ストラテジー！') starts.push(card.effect)
  if (card.type === 'トラップ') {
    const effect = card.effect as (view: DuelView, occasion: unknown) => EffectStep<void>
    for (const met of perspective.trapConditionsMet.filter((each) => each.trap === instance.id)) {
      starts.push((view) => effect(view, met.occasion))
    }
    starts.push((view) => effect(view, undefined))
  }
  for (const ability of card.abilities) {
    if (!('effect' in ability) || typeof ability.effect !== 'function') continue
    if (ability.kind === '誘発型能力' && (ability.event === 'ユニットが攻撃した時' || ability.event === 'このカードが参加したバトルの始め')) {
      const occasion = battleOccasionOf(setting, instance.id, ability.event)
      if (occasion === undefined) continue
      const effect = ability.effect as unknown as (view: DuelView, occasion: BattleOccasion) => EffectStep<void>
      starts.push((view) => effect(view, occasion))
      continue
    }
    starts.push(ability.effect as (view: DuelView) => EffectStep<void>)
  }

  const keys = choice.candidates.map(keyOfWire)
  for (const start of starts) {
    const probed = probeChoice(setting, start, keys)
    if (probed === undefined) continue
    if (probed.scores.every((score) => score === undefined)) continue

    return {
      scores: probed.scores.map((score) => scoreForChooser(score, sign)),
      declined: scoreForChooser(probed.declined, sign),
    }
  }
  return undefined
}

/**
 * 効果の空回しができない時の、候補の点数。
 *
 * 候補に味方と敵が混ざっていれば、敵を選ぶ。効果の対象になるのは、倒す・ダメージを与えるなど、
 * 敵に向けたものが多い。候補が味方だけなら、味方の点数を負のまま残し、選ばないことを選べる時は
 * 選ばない（`scoreChoice`）。効果の向きが分からない時に、味方を破壊するような外れ方を避けるため
 * である。それ以外（敵だけ、ユニット以外が混ざる）は、候補どうしに差を付けない。
 */
function fallbackTargets(perspective: DuelPerspective, choice: WireChoice): readonly number[] {
  const units = unitsOf(perspective)
  const sides = choice.candidates.map((candidate) => {
    if (candidate.kind !== '見えている') return 0
    const unit = units.find((each) => each.id === candidate.card)
    if (unit === undefined) return 0
    return unit.controller === choice.player ? -seenBasePoints(unit) : seenBasePoints(unit)
  })
  const mixed = sides.some((side) => side > 0) && sides.some((side) => side < 0)
  const alliesOnly = sides.every((side) => side < 0)
  return mixed || alliesOnly ? sides : sides.map(() => 0)
}

/**
 * きっかけの候補の点数。きっかけになった相手のユニットの基礎点が高いほうを選ぶ。
 *
 * プランと捨札のきっかけ（ADR-0072）は、ユニットがスクエアにいない。効果の範囲が、めくれた・置かれた
 * カードのレベルで決まるので、レベルが高いほうを選ぶ。
 */
function occasionScore(perspective: DuelPerspective, candidate: WireCandidate): number {
  if (candidate.kind !== 'きっかけ') return 0

  const occasion = candidate.occasion
  // できごとの時点のレベルを、候補が持っている。盤面のカードは、発動するまでに別の場所へ動くことがある。
  if (occasion.kind === 'プラン' || occasion.kind === '捨札') return occasion.level

  const id =
    occasion.kind === '侵入'
      ? occasion.invader.card
      : occasion.kind === '攻撃'
        ? occasion.attacker.card
        : occasion.kind === 'スマッシュ'
          ? occasion.smasher.card
          : occasion.unit.card
  const unit = unitsOf(perspective).find((each) => each.id === id)
  return unit === undefined ? 0 : seenBasePoints(unit)
}

/** 選択の候補それぞれの点数と、選ばないことの点数。 */
function scoreChoice(view: ChoiceView): { readonly scores: readonly number[]; readonly declined: number } {
  const { perspective, choice } = view
  const me = choice.player
  const byCandidate = (scoreOf: (candidate: WireCandidate) => number): { scores: number[]; declined: number } => ({
    scores: choice.candidates.map(scoreOf),
    declined: NEVER,
  })

  switch (choice.purpose) {
    case 'プレイのコスト':
    case '移動のコスト':
    case '起動のコスト':
      return byCandidate((candidate) => costScore(perspective, me, candidate))
    // 起動型能力のコストとしてフリーズする味方（ADR-0088）。失うものが少ない味方を選ぶ。
    case '起動のコストの味方': {
      const units = unitsOf(perspective)
      return byCandidate((candidate) => {
        const unit = candidate.kind === '見えている' ? units.find((each) => each.id === candidate.card) : undefined
        return unit === undefined ? 0 : -actionWorth(perspective, me, units, unit)
      })
    }
    case 'プランのコスト':
      // スマッシュで支払えば、エネルギーを残せる（総合ルール 第2部 第21章 7-5）。
      return byCandidate((candidate) =>
        candidate.kind === '見えていない' && candidate.at?.zone === 'スマッシュゾーン'
          ? 1
          : costScore(perspective, me, candidate),
      )
    case '捨てる手札':
      return byCandidate((candidate) => -cardBasePoints(candidateCard(perspective, candidate) ?? DUMMY))
    case '山札から選ぶ':
      return byCandidate((candidate) => cardBasePoints(candidateCard(perspective, candidate) ?? DUMMY))
    // 相手の手札を見て選ぶ（ADR-0069）。候補のカードは盤面には載っていない（相手の手札は枚数だけ）ので、
    // 選択の要求が見せる一覧から取得する。候補のうち基礎点が最も高いカードを選ぶ。選ばないことは選ばない。
    case '相手の手札から選ぶ':
      return byCandidate((candidate) => {
        if (candidate.kind !== '見えている') return 0
        const shown = choice.shown?.find(({ instance }) => instance.id === candidate.card)
        return shown === undefined ? 0 : cardBasePoints(shown.instance.card)
      })
    // 「してもよい」（ADR-0064）。候補は「確認」の 1 つで、基本は「はい」と答える。効果を空回しして
    // 「はい」と「いいえ」を比べるのは、手の選び方の改善（#366）で扱う。
    // 同じターンのうちに、同じ動きを同じカードへ「はい」と答えていれば、「いいえ」と答える。EB1.0 の 069 は、
    // 手札に戻った自分を捨てるとまた誘発し、同じターンの終わりにまた聞かれる。エンジンはこの繰り返しを
    // 止めず、支配者が断れば止まる（ADR-0059）。いつも「はい」だと、CPU のターンが終わらない。
    case 'してもよい':
      return { scores: choice.candidates.map(() => 0), declined: hasAcceptedThisTurn(perspective, choice) ? 1 : NEVER }
    case 'トラップのきっかけ':
    case '勇気のきっかけ':
      return byCandidate((candidate) => occasionScore(perspective, candidate))
    case '効果の対象': {
      const probed = probedTargets(perspective, choice)
      if (probed !== undefined) return probed

      const scores = fallbackTargets(perspective, choice)
      return { scores, declined: scores.every((score) => score < 0) ? 0 : NEVER }
    }
    default:
      return byCandidate(() => 0)
  }
}

/**
 * 同じターンのうちに、同じ動きを同じカードへ「してもよい」かと聞かれ、「はい」と答えていたか。
 *
 * ログを新しい順にたどり、そのターンが始まった行（`進行が変わった` でターン数が変化した行）で止める。
 * リカバリーフェイズのやり直しはターン数が変化しないので、そこでは止めない。相手の答えは参照しない。
 * 対象を持たない動き（「1枚引く」など。ADR-0065）は、何度答えても繰り返しにならないので、対象のある
 * 問いだけを参照する。
 */
function hasAcceptedThisTurn(perspective: DuelPerspective, choice: WireChoice): boolean {
  const may = choice.may
  if (may === undefined || may.targets.length === 0) return false

  const sameCards = (cards: readonly CardId[]): boolean =>
    cards.length === may.targets.length && cards.every((card) => may.targets.includes(card))
  for (let index = perspective.log.length - 1; index >= 0; index--) {
    const event = perspective.log[index]?.event
    if (event === undefined) continue
    if (event.kind === '進行が変わった' && event.from?.turn !== event.to.turn) return false
    if (event.kind !== '命令を実行した' || event.controller !== choice.player) continue

    const instruction = event.instruction
    if (instruction.kind === 'してもよいか聞く' && instruction.action === may.action && instruction.answer === 'はい' && sameCards(instruction.cards)) {
      return true
    }
  }
  return false
}

/** 基礎点を見積もれないカードの代わり。基礎点は 0 として扱う。 */
const DUMMY: Card = {
  type: 'ストラテジー',
  name: '',
  level: 0,
  colors: [],
  stars: 0,
  reverseStars: 0,
  attributes: [],
  makerSymbols: [],
  abilities: [],
  text: [],
  effect: function* () {},
} as unknown as Card

function answer(view: ChoiceView, random: Random): { readonly answer: ChoiceAnswer; readonly random: Random } {
  const { choice } = view
  if (choice.candidates.length === 0) return { answer: '選ばない', random }

  const { scores, declined } = scoreChoice(view)
  const indexes = choice.candidates.map((_, index) => index)
  const picked = pickBest(indexes, (index) => scores[index] ?? NEVER, random)
  const index = picked?.item ?? 0
  const top = scores[index] ?? NEVER

  // 選ばないことは、どの候補を選ぶよりも得な時だけ選ぶ。
  if (choice.mayDecline && declined > top) return { answer: '選ばない', random: picked?.random ?? random }
  return { answer: index, random: picked?.random ?? random }
}

/** 場面ごとに手へ点数を付けて選ぶ CPU。 */
export const scoredCpu: CpuPlayer = { pickAction, answer }

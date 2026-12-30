import { moveCostingAbilitiesOf, squareInDirection } from '@revolution/engine'
import type { Card, CardId, CardInstance, DuelPerspective, Player, Square, UnitCard } from '@revolution/engine'
import { movePrevented, onSquare, viewFrom } from './effect-view.js'
import {
  fighterOf,
  fighterOfCard,
  forecastBattle,
  positionBasePoints,
  seenBasePoints,
  smashDamageFrom,
  SQUARES,
  unitBasePoints,
} from './forecast.js'
import type { Fighter } from './forecast.js'
import { areaFor, levelSatisfied, releasedEnergyOf, sameSquare, unitsOf, visibleIn } from './sight.js'
import type { SeenUnit } from './sight.js'

/**
 * ユニットがスクエアに入る時の損得の見積もり（ADR-0060 の段階 2、#366）。
 *
 * 手札からプレイする時、移動する時、効果で置く時の 3 つが、同じ見積もりを使う（ADR-0086）。入った先に
 * 敵がいればバトルになる（総合ルール 第3部 第11章 1）ので、バトルの予測（`forecast.ts`）で損得を出す。
 */

/** 選ばない手の点数。 */
export const NEVER = -Infinity
/** 負けるバトルの後に、続けて倒しきれる時に見込む割合。 */
const FOLLOW_UP_RATIO = 0.8
/** ユニットを移動するたびに引く点数。行ったり来たりしないようにする。効果で前へ置くことを得に数えない時の減点にも使う。 */
export const MOVE_COST = 20

/** 見積もりをする立場。誰から見た損得かと、その時にスクエアにいるユニット。 */
export interface Viewpoint {
  readonly perspective: DuelPerspective
  readonly me: Player
  readonly units: readonly SeenUnit[]
}

/**
 * いまが、その立場のプレイヤーのメインフェイズか。カードをプレイできるのも、ユニットを移動できるのも、
 * 自分のメインフェイズだけである（総合ルール 第3部 第8章 2-1・2-5）。
 */
function inOwnMainPhase({ perspective, me }: Viewpoint): boolean {
  return perspective.turn.active === me && perspective.turn.phase === 'メインフェイズ'
}

/** 攻め込む先にいる敵を倒した時の、上乗せの点数。味方エリアの敵は、次に＋500 でスマッシュしてくる。 */
export function threatOf(me: Player, enemy: SeenUnit): number {
  const opponent = enemy.controller
  return smashDamageFrom(opponent, enemy.square, enemy.sp) * (areaFor(me, enemy.square) === '味方エリア' ? 1 : 0.5)
}

/**
 * そのユニットをその移動先へ移動する時に、追加コストとしてフリーズするエネルギーの枚数
 * （総合ルール 第4部 第6章 2-2・2-3）。見積もれなければ `Infinity`（移動できないものとして扱う）。
 *
 * 追加コストを課す能力は、スクエアにいるユニットが持つ（`move.ts` の `payMoveCosts` と同じ取得方法）。
 */
export function moveCostOf(perspective: DuelPerspective, unit: SeenUnit, destination: Square): number {
  const occasion = { kind: '移動' as const, unit: onSquare(unit), destination }
  let total = 0
  for (const source of unitsOf(perspective)) {
    for (const ability of moveCostingAbilitiesOf(source.card)) {
      try {
        const view = viewFrom({ perspective, controller: source.controller, self: onSquare(source) })
        total += ability.moveCost(view, occasion)?.energiesFrozen ?? 0
      } catch {
        return Infinity
      }
    }
  }
  return total
}

/**
 * そのカードをプレイする・発動する時に、フリーズするエネルギーの枚数（総合ルール 第2部 第20章 1-3・2-3・3-10）。
 * レベル 0 のカードは、エネルギーをフリーズしない（同 第1部 第2章 3-4）。
 */
export function playCostOf(card: Card): number {
  return card.level === 0 ? 0 : 1
}

/** プレイするためのコストを、残りのリリース状態のエネルギーで支払えるか（総合ルール 第1部 第2章 3-2・3-4）。 */
function payableBy(card: Card, released: readonly CardInstance[], energyLeft: number): boolean {
  if (card.level === 0) return true
  if (energyLeft <= 0) return false
  return card.colors.length === 0 || released.some((energy) => energy.card.colors.some((color) => card.colors.includes(color)))
}

/**
 * 負けるバトルの後に、同じターンのうちに倒しきれるか。
 *
 * 手札のユニットを、残りのリリース状態のエネルギーでプレイするか（相手の敵エリアにはプレイ
 * できない、総合ルール 第2部 第20章 1-3）、すでにいる味方ユニットを移動して攻め込む。移動に追加
 * コストがあれば、それも残りのエネルギーで支払えなければならない（同 第4部 第6章 2-2・2-3）。移動を
 * 妨げる常在型能力で動けない味方は、移動して倒すものとして見込まない（ADR-0068）。
 * レベル 0 のカードは、エネルギーをフリーズせずにプレイできる（同 第1部 第2章 3-4）。プランで
 * めくれるカードは見込まない。
 *
 * どちらも、自分のメインフェイズにしか行えない（`inOwnMainPhase`）。相手のターンに発動するトラップの効果で
 * ユニットを置く時などは、追い打ちを見込まない。
 */
function canFinish(
  viewpoint: Viewpoint,
  enemy: SeenUnit,
  damage: number,
  exclude: { readonly card?: CardId; readonly unit?: CardId; readonly energyUsed: number },
): boolean {
  const { perspective, me } = viewpoint
  if (!inOwnMainPhase(viewpoint)) return false

  const target: Fighter = { ...fighterOf(enemy), damage }

  const released = releasedEnergyOf(perspective, me)
  const energyLeft = released.length - exclude.energyUsed
  if (areaFor(me, enemy.square) !== '敵エリア') {
    const byPlay = visibleIn(perspective, me, '手札').some(
      (each) =>
        each.id !== exclude.card &&
        each.card.type === 'ユニット' &&
        levelSatisfied(perspective, me, each.card) &&
        payableBy(each.card, released, energyLeft) &&
        !forecastBattle(fighterOfCard(each.card), target).defenderSurvives,
    )
    if (byPlay) return true
  }

  return viewpoint.units.some(
    (unit) =>
      unit.controller === me &&
      unit.released &&
      unit.id !== exclude.unit &&
      unit.moveIcon.some((direction) => {
        const reached = squareInDirection(me, unit.square, direction)
        return reached !== undefined && sameSquare(reached, enemy.square)
      }) &&
      // 移動を妨げる常在型能力で動けない味方は、追い打ちにならない（ADR-0068）。
      !movePrevented(perspective, unit, enemy.square, true) &&
      moveCostOf(perspective, unit, enemy.square) <= energyLeft &&
      !forecastBattle(fighterOf(unit), target).defenderSurvives,
  )
}

/** これから入るユニット。 */
export interface Arrival {
  readonly card: UnitCard
  readonly bp: number
  readonly sp: number
  readonly fighter: Fighter
  /** 手札から出すならそのカード、移動するならそのユニット。 */
  readonly from: { readonly card?: CardId; readonly unit?: CardId; readonly energyUsed: number }
  /** プレイして入るか。中央エリアにプレイしたユニットは、「決意」を使用しなければ、そこに残らない。 */
  readonly played: boolean
  /** 「決意」を使用してプレイするか。使用すると、中央エリアに残る（総合ルール 第5部 第7章 2）。 */
  readonly usesDetermination?: boolean
}

/**
 * そのカードをプレイした後に、手札のほかのユニットで、味方エリアの空きのスクエア（どちらのユニットもいない
 * スクエア）をすべて埋められる見込みがあるか。空きが無ければ、埋めるものが無いので、見込みがある。
 *
 * 残りのリリース状態のエネルギーで、コストの小さい順にプレイする。色の条件は `canFinish` と同じ判定で、
 * どのエネルギーをフリーズするかは追跡しない。プランゾーンのカードは含めない。
 */
export function canFillOwnAreaWithRestOfHand(viewpoint: Viewpoint, from: Arrival['from']): boolean {
  const { perspective, me } = viewpoint
  const emptyCount = SQUARES.filter(
    (square) => areaFor(me, square) === '味方エリア' && !viewpoint.units.some((unit) => sameSquare(unit.square, square)),
  ).length

  const released = releasedEnergyOf(perspective, me)
  const energyLeft = released.length - from.energyUsed
  const playable = visibleIn(perspective, me, '手札').filter(
    (each) =>
      each.id !== from.card &&
      each.card.type === 'ユニット' &&
      levelSatisfied(perspective, me, each.card) &&
      payableBy(each.card, released, energyLeft),
  )
  const paidCount = playable.filter((each) => playCostOf(each.card) > 0).length
  const freeCount = playable.length - paidCount

  return freeCount + Math.min(paidCount, energyLeft) >= emptyCount
}

/**
 * ユニットがそのスクエアに入る手の点数。プレイも移動も同じ。
 *
 * 敵がいればバトルになる（総合ルール 第3部 第11章 1）。倒せる敵の基礎点から、失う味方の基礎点を
 * 引く。相打ちも、得になれば選ぶ。勝って残るなら、そのスクエアにいることの基礎点を足す。敵がいなければ、そのスクエアにいることの基礎点だけである。
 *
 * 負けるバトルでも、同じターンのうちに続けて倒しきれる見込みがあれば選ぶ（`canFinish`）。BP で負ける
 * ユニットのいるスクエアにも、この時だけはユニットを出す。#366 の完了条件「BP で負けるユニットのいる
 * スクエアには、ユニットを出さない」の例外として、開発者と決定した。
 *
 * 中央エリアにプレイしたユニットは、バトルが発生しなければすぐに、発生すればバトルの終了時に、
 * 捨札に置かれる（総合ルール 第2部 第20章 1-5）。中央エリアへのプレイは、敵を倒すためにユニットを
 * 手放す手である。
 *
 * 「決意」を使用したプレイは捨札に置かれない（同 第5部 第7章 2）ので、敵がいれば、残るものとしてバトルを
 * 見積もる。敵がいなければ、手札のほかのユニットで味方エリアを埋められる時にだけ点数を付ける
 * （`canFillOwnAreaWithRestOfHand`）。それ以外の時に中央エリアを選ばないのは、中央エリアは相手もユニットを
 * プレイできて倒されやすく、味方エリアのユニットは次のターンに移動できるためである（ADR-0087）。
 */
export function arrivalScore(viewpoint: Viewpoint, arrival: Arrival, square: Square): number {
  const { perspective, me } = viewpoint
  const enemy = viewpoint.units.find((unit) => unit.controller !== me && sameSquare(unit.square, square))
  const staying = {
    card: arrival.card,
    bp: arrival.bp,
    sp: arrival.sp,
    fighter: arrival.fighter,
    ...(arrival.from.unit === undefined ? {} : { moving: arrival.from.unit }),
  }
  const discarded = arrival.played && arrival.usesDetermination !== true && areaFor(me, square) === '中央エリア'
  if (enemy === undefined) {
    if (discarded) return NEVER
    const determinedIntoCenter = arrival.usesDetermination === true && areaFor(me, square) === '中央エリア'
    if (determinedIntoCenter && !canFillOwnAreaWithRestOfHand(viewpoint, arrival.from)) return NEVER
    return positionBasePoints(perspective, me, square, staying)
  }

  const forecast = forecastBattle(arrival.fighter, fighterOf(enemy))
  const own = unitBasePoints(arrival.bp, arrival.sp)
  const loss = forecast.attackerSurvives && !discarded ? 0 : own

  if (!forecast.defenderSurvives) {
    const stay = forecast.attackerSurvives && !discarded ? positionBasePoints(perspective, me, square, staying) : 0
    return seenBasePoints(enemy) + threatOf(me, enemy) - loss + stay
  }

  const finish = canFinish(viewpoint, enemy, forecast.defenderDamage, arrival.from)
    ? (seenBasePoints(enemy) + threatOf(me, enemy)) * FOLLOW_UP_RATIO
    : 0
  return finish - loss
}

/**
 * スクエアにいるユニットを移動した時の得。移動先に入る点数から、いまいるスクエアにいることの基礎点と、
 * 移動するたびに引く点数を引く。
 */
export function moveGain(viewpoint: Viewpoint, unit: SeenUnit, destination: Square): number {
  const { perspective, me } = viewpoint
  const fighter = fighterOf(unit)
  const energyUsed = moveCostOf(perspective, unit, destination)
  const arrival: Arrival = { card: unit.card, bp: unit.bp, sp: unit.sp, fighter, from: { unit: unit.id, energyUsed }, played: false }
  const leaving = positionBasePoints(perspective, me, unit.square, { card: unit.card, bp: unit.bp, sp: unit.sp, fighter })
  return arrivalScore(viewpoint, arrival, destination) - leaving - MOVE_COST
}

/** 移動して攻め込み、バトルに勝てる移動 1 つ。 */
export interface WinningAdvance {
  /** 攻め込む先にいる敵。 */
  readonly enemy: CardId
  /** その移動の得（`moveGain`）。 */
  readonly gain: number
}

/**
 * そのユニットが、このターンのうちに移動して攻め込み、バトルに勝てる移動を、すべて返す。
 *
 * 「バトルに勝った時」に誘発する能力を与える効果が、空振りにならないかを判定するのに使う（ADR-0086）。
 * 参照するのは 1 回の移動先までである。バトルの勝者になるのは、バトル終了ステップの開始時に、自分だけが
 * そのスクエアに残っている時で、相打ちは引き分けである（総合ルール 第3部 第16章 1-1）。
 *
 * ユニットを移動できるのは、自分のメインフェイズだけである（同 第3部 第8章 2-5）。フリーズ状態のユニット、
 * 移動を妨げる常在型能力で動けないユニット（ADR-0068）、移動の追加コストを支払えないユニット（同 第4部
 * 第6章 2-2・2-3）は、攻め込めないものとして扱う。`energyUsed` は、移動の前に支払うエネルギーの枚数で、
 * 追加コストは、その残りで支払えなければならない。
 */
export function winningAdvances(viewpoint: Viewpoint, unit: SeenUnit, energyUsed: number): readonly WinningAdvance[] {
  const { perspective, me } = viewpoint
  if (!inOwnMainPhase(viewpoint) || !unit.released) return []

  const energyLeft = releasedEnergyOf(perspective, me).length - energyUsed
  return unit.moveIcon.flatMap((direction): WinningAdvance[] => {
    const reached = squareInDirection(me, unit.square, direction)
    if (reached === undefined) return []

    const enemy = viewpoint.units.find((each) => each.controller !== me && sameSquare(each.square, reached))
    if (enemy === undefined) return []
    if (movePrevented(perspective, unit, reached, true)) return []
    if (moveCostOf(perspective, unit, reached) > energyLeft) return []

    const battle = forecastBattle(fighterOf(unit), fighterOf(enemy))
    if (!battle.attackerSurvives || battle.defenderSurvives) return []

    return [{ enemy: enemy.id, gain: moveGain(viewpoint, unit, reached) }]
  })
}

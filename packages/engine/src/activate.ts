import type { ActivationCost, ActivationTiming } from './ability.js'
import { cannot, done, publicOutcome } from './action.js'
import type { ActionOutcome } from './action.js'
import { activatedAbilitiesOf } from './card.js'
import { continuousData } from './continuous.js'
import { payActivationEnergies } from './cost.js'
import { hasEnded, locateOnSquares, setOrientationOnSquare } from './duel.js'
import type { CardId, CardInstance, DuelState } from './duel.js'
import type { UnitOnSquare } from './effect.js'
import { record, recordAction } from './log.js'
import type { Player } from './player.js'
import { activePlayerMayAct, grantPriorityToInactive } from './priority.js'
import { resolveEffectRecording } from './resolve.js'
import type { Chooser } from './resolve.js'
import { duelView } from './view.js'
import { moveToZone } from './zone-move.js'

/**
 * スクエアにいるユニットが持つ起動型能力を 1 つ起動する（総合ルール 第4部 第2章）。
 *
 * 見るのはスクエアにいるユニットの能力だけである。ユニットのテキストはスクエアに置かれて
 * いる間だけ有効であり（同 第7章 10 に引かれているルール）、スクエアにあってもユニット以外の
 * カードはそこにある間テキストが有効にならない（同 第14章 4-3）。手札にある間に働く能力は
 * ここを通らない。 キーワード能力「勇気」（同 第5部 第2章 1）がそれにあたるが、あちらは
 * 手札にある時に効果を発揮するという規定を「勇気」自身が持っているので、その規定と一緒に足す。
 *
 * 起動できるのはそのカードの支配者だけである（同 第4部 第2章 2）。どの時に起動できるかは
 * 能力が名指しする（`ability.ts` の `ACTIVATION_TIMINGS`）。
 *
 * バンクを使用しない（同 5）。コストをすべて支払い（同 1）、その場で効果を解決する。
 * 行動を行った後、非アクティブプレイヤーが優先権を獲得する（同 第5章 2）。
 *
 * `ability` はそのカードが持つ起動型能力の並びの位置である（`card.ts` の
 * `activatedAbilitiesOf`）。1 枚が 2 つ以上持つことがありうるので、どれを起動するかを
 * 指せるようにしている。
 */
export function activateAbility(
  state: DuelState,
  card: CardId,
  ability: number,
  chooser: Chooser,
): ActionOutcome {
  return publicOutcome(activateAbilityRecording(state, card, ability, chooser))
}

/** `activateAbility` と同じ行動を行い、書き留めた途中の盤面（`DuelState.eventBreaks`）を残す。呼ぶのは `legal-action.ts` である。 */
export function activateAbilityRecording(
  state: DuelState,
  card: CardId,
  ability: number,
  chooser: Chooser,
): ActionOutcome {
  const located = locateOnSquares(state, card)
  if (located === undefined) return cannot('そのゾーンにない')

  const { instance, square } = located
  if (instance.card.type !== 'ユニット') return cannot('そのゾーンにない')

  const unit = instance.card
  const activated = activatedAbilitiesOf(unit)[ability]
  if (activated === undefined) return cannot('起動できる能力がない')
  if (!mayActivate(state, activated.timing, instance.controller)) return cannot('行える時ではない')

  const paid = payActivationCost(state, instance, activated.cost, chooser)
  if (paid === undefined) return cannot('コストを支払えない')

  // 発生源はコストを支払う前のデータを写して渡す。自身を捨札に置くコストを支払っていれば、
  // 解決する時にはもうスクエアにいない（総合ルール 第4部 第8章 2-5、`resolve.ts` の
  // `duelView`）。
  const self: UnitOnSquare = { id: instance.id, square, card: unit, controller: instance.controller }
  const resolved = resolveEffectRecording(recordAction(paid, state, '起動型能力を起動する', instance.id), activated.effect, {
    controller: instance.controller,
    via: '起動',
    source: instance.id,
    chooser,
    self,
  })
  return done(grantPriorityToInactive(resolved))
}

/**
 * いまその時に起動できるか（総合ルール 第4部 第2章 4）。
 *
 * 起動できるのは支配者だけである（同 2）。既定の時であれば、そのプレイヤーがアクティブ
 * プレイヤーであることまで `activePlayerMayAct` が見ている（優先権を持ち、バンクが空で、
 * バトルもスマッシュ判定も進行中でない自分のメインフェイズ。ADR-0012）。
 *
 * `'優先権を持っている時'` はキーワード能力「勇気」が既定を上書きしたもので、優先権を持って
 * いること以外は求めない（同 第5部 第2章 2）。バトルやスマッシュ判定の進行中に起動できない
 * のは、起動する権利がそもそも発生していない（同 2 ただし書き、`courage.ts` の
 * `courageRightsOf`）ためであって、行動そのものが禁じられているからではない。トラップの
 * 発動（`play.ts` の `activateTrap`）と同じ形である。
 *
 * 起動する経路は能力の種類ごとに分かれている（スクエアにいるユニットは `activateAbility`、
 * 「勇気」は `courage.ts` の `activateCourage`）が、どの時に起動できるかの判定はここ 1 つ
 * にまとめてある。engine が持つと決めたのはこの判定である。
 */
export function mayActivate(state: DuelState, timing: ActivationTiming, controller: Player): boolean {
  switch (timing) {
    case '自分のメインフェイズ':
      return activePlayerMayAct(state, 'メインフェイズ') && state.turn.active === controller
    case '優先権を持っている時':
      // 勝敗が決まったデュエルではそこから先に優先権が発生しない（同 第3部 第3章 3）。
      return !hasEnded(state) && state.turn.priority === controller
  }
}

/**
 * 起動のコストをすべて支払う（総合ルール 第4部 第2章 1）。支払えなければ `undefined`。
 *
 * 支払いかけた分が盤面に残ることはない。呼ぶ側は返ってきた盤面だけを使うためで、
 * `cost.ts` の `freezeEnergies` と同じ扱いである。
 *
 * どのゾーンにあるカードでも支払える。エネルギーをフリーズするのも、そのカード自身を捨札に
 * 置くのも、置かれている場所によらないためである。手札にある「勇気」もこれで支払う。味方を
 * フリーズするコストは、条件が自身を参照するので、スクエアにいるユニットの能力でだけ支払える。
 */
export function payActivationCost(
  state: DuelState,
  instance: CardInstance,
  cost: ActivationCost,
  chooser: Chooser,
): DuelState | undefined {
  const frozen = payActivationEnergies(
    state,
    instance.controller,
    instance.card,
    cost.energiesOfOwnColor,
    chooser,
  )
  if (frozen === undefined) return undefined

  const paidAlly = cost.freezesAlly === undefined ? frozen : payAllyFreeze(frozen, instance, cost, chooser)
  if (paidAlly === undefined) return undefined

  return cost.discardsSelf ? moveToZone(paidAlly, [instance.id], '捨札') : paidAlly
}

/**
 * 味方をフリーズするコストで、選べる味方（ADR-0088）。継続効果を適用した後のデータを持つ。
 *
 * 能力の支配者の味方のうち、リリース状態で、`cost.freezesAlly` を満たすもの。能力を持つユニットが
 * スクエアにいなければ、条件の参照する自身が決まらないので、空になる。
 */
function alliesPayableByFreezing(state: DuelState, id: CardId, cost: ActivationCost): readonly UnitOnSquare[] {
  const { freezesAlly } = cost
  const located = locateOnSquares(state, id)
  if (freezesAlly === undefined || located === undefined) return []

  const view = duelView(() => state, {
    controller: located.instance.controller,
    self: () => undefined,
    show: () => {},
    data: continuousData,
  })
  const allies = view.allies()
  const self = allies.find((ally) => ally.id === id)
  if (self === undefined) return []

  return allies.filter(
    (ally) => locateOnSquares(state, ally.id)?.instance.orientation === 'リリース' && freezesAlly(ally, self),
  )
}

/** 味方を 1 枚選んでフリーズする。選べる味方がいなければ `undefined`。 */
function payAllyFreeze(state: DuelState, instance: CardInstance, cost: ActivationCost, chooser: Chooser): DuelState | undefined {
  const candidates = alliesPayableByFreezing(state, instance.id, cost)
  if (candidates.length === 0) return undefined

  const chosen = chooser(candidates, instance.controller, '起動のコストの味方', state)
  const ally = candidates.find((candidate) => candidate === chosen)
  if (ally === undefined) throw new Error('候補にない味方が選ばれた')

  return record(setOrientationOnSquare(state, ally.id, 'フリーズ'), {
    kind: 'コストを支払った',
    player: instance.controller,
    zone: 'スクエア',
    card: ally.id,
    purpose: '起動のコストの味方',
  })
}

import type { AllyAppearanceOccasion, AppearanceOccasion, BattleOccasion, TriggerEvent, TriggerOccasion, UnitAttackOccasion } from './ability.js'
import { continuousData } from './continuous.js'
import { isInDiscardPile, isUntargeted, locateOnSquares } from './duel.js'
import type { BankedAbility, CardId, CreatedAbilityInstance, DuelState } from './duel.js'
import type { Effect, EffectStep, DuelView, OwnDiscardEffect, UnitOnSquare } from './effect.js'
import { record } from './log.js'
import { conditionHolds, resolveEffectRecording } from './resolve.js'
import type { Chooser } from './resolve.js'
import { addTriggered, triggeredBy, triggeredOnSquares } from './trigger.js'

/**
 * 誘発イベントを満たしたそのカード自身の能力だけを誘発させる。
 *
 * 誘発した能力に「気合」があれば、同じ支配者のスクエアにいるユニットの「あなたの「気合」が
 * 誘発した時」の能力も一緒に積まれる（`trigger.ts` の `addTriggered`）。
 *
 * 「登場した時」「移動が起動された時」は、誘発イベントを満たすのがそのカード自身の
 * できごとであって、盤面に同じ能力を持つ他のカードがあることではない。`trigger` は
 * イベントを満たすスクエアの全ユニットを見てしまうので、対象を 1 枚に絞れるようここを
 * 別に持つ。
 */
function triggerSelf(state: DuelState, id: CardId, event: TriggerEvent, occasion?: TriggerOccasion): DuelState {
  const located = locateOnSquares(state, id)
  if (located === undefined) return state

  return addTriggered(state, triggeredBy(state, located, event, occasion))
}

/**
 * プレイされたユニットがスクエアに置かれたことで、「登場した時」を誘発させる（総合ルール
 * 第2部 第20章 1-4-a）。
 *
 * 呼ぶのはプレイされたユニットを置いた側（`play.ts`）だけである。効果によってスクエアに
 * 置かれる場合はここを通らない。それは「登場」ではないため誘発しない（同 1-4-a、ADR-0003
 * の元になる CONTEXT.md「登場」）。
 *
 * きっかけ（置かれたスクエアとプレイされたゾーン）をここで受け取る。プレイされたゾーンは
 * この瞬間にしか分からない。 プランゾーンにあったカードが登場すると、そのプランゾーンは
 * 無くなる（同 第2部 第21章 3-3）ためである。
 */
export function triggerAppearance(state: DuelState, id: CardId, occasion: AppearanceOccasion): DuelState {
  return triggerSelf(state, id, '登場した時', occasion)
}

/**
 * プレイされたユニットがスクエアに置かれたことで、同じ支配者のスクエアのユニット全員の
 * 「味方が登場した時」を誘発させる（総合ルール 第2部 第20章 1-4-a、ADR-0037）。
 *
 * 登場した本人も、その時点でスクエアにある自分のユニットなので数に入る。`state` は
 * 登場したユニットをもうスクエアに置いた盤面である。相手のユニットの能力は誘発しない。
 *
 * 呼ぶのは `triggerAppearance` と同じく、プレイされたユニットを置いた側（`play.ts`）だけで
 * ある。効果によってスクエアに置かれる場合は「登場」ではないので、ここも通らない。
 *
 * 登場したユニットごとに 1 度ずつ誘発する（同 第4部 第7章 6）。能力の側は、登場したのが
 * 自分自身かどうかをきっかけ（`AllyAppearanceOccasion`）から確かめられる。
 */
export function triggerAllyAppearance(state: DuelState, id: CardId, from: AllyAppearanceOccasion['from']): DuelState {
  const located = locateOnSquares(state, id)
  if (located === undefined) return state

  // 置かれたスクエアは盤面から引く。引数で受け取ると、実際にいるスクエアと食い違いうる。
  const { instance, square } = located
  const { card, controller } = instance
  if (card.type !== 'ユニット') return state

  const occasion: AllyAppearanceOccasion = {
    kind: '味方の登場',
    square,
    from,
    appeared: { id, square, card: continuousData(state)(id, card), controller },
  }
  return addTriggered(
    state,
    triggeredOnSquares(state, '味方が登場した時', (each) => each.controller === controller, occasion),
  )
}

/**
 * ユニットの移動が起動されたことで、「移動が起動された時」を誘発させる（総合ルール
 * 第4部 第6章 2-5）。呼ぶのは移動を解決した側（`move.ts`）だけである。
 */
export function triggerMovement(state: DuelState, id: CardId): DuelState {
  return triggerSelf(state, id, '移動が起動された時')
}

/**
 * バトルが発生したことで、攻撃したユニットの「攻撃した時」と、攻撃されたユニットの
 * 「攻撃された時」を誘発させる（総合ルール 第3部 第12章 1）。同じ時点で、スクエアにいるユニット全員の
 * 「ユニットが攻撃した時」と、攻撃したユニットと攻撃されたユニットの「このカードが参加したバトルの
 * 始め」も誘発させる（ADR-0088）。
 *
 * 攻撃したのはそのスクエアに後から置かれたユニット、攻撃されたのは先に置かれていた
 * ユニットである（同 第11章 4）。「攻撃した時」「攻撃された時」と「このカードが参加したバトルの始め」は
 * そのユニット自身のできごとなので、盤面にある同じ能力を持つ他のカードは誘発しない。
 *
 * きっかけが持つのは、誘発する時点の、継続効果を適用した後のデータである。
 */
export function triggerAttack(state: DuelState, attacker: CardId, attacked: CardId): DuelState {
  const own = triggerSelf(triggerSelf(state, attacker, '攻撃した時'), attacked, '攻撃された時')

  const data = continuousData(state)
  const unitOf = (id: CardId): UnitOnSquare | undefined => {
    const located = locateOnSquares(state, id)
    if (located === undefined || located.instance.card.type !== 'ユニット') return undefined
    const { instance, square } = located
    return { id, square, card: data(id, located.instance.card), controller: instance.controller }
  }
  const attacking = unitOf(attacker)
  const defending = unitOf(attacked)
  // バトルが発生している時は、両方がスクエアにいる。守りとして置いている。
  if (attacking === undefined || defending === undefined) return own

  const attack: UnitAttackOccasion = {
    kind: 'ユニットの攻撃',
    square: attacking.square,
    attacker: attacking,
    attacked: defending,
  }
  const announced = addTriggered(own, triggeredOnSquares(own, 'ユニットが攻撃した時', () => true, attack))

  return [
    [attacker, defending] as const,
    [attacked, attacking] as const,
  ].reduce(
    (current, [id, opponent]) =>
      triggerSelf(current, id, 'このカードが参加したバトルの始め', { kind: '参加したバトル', square: attacking.square, opponent }),
    announced,
  )
}

/**
 * バトルの勝者が決まったことで、そのユニットの「バトルに勝った時」を誘発させる
 * （総合ルール 第3部 第16章 1・1-1）。
 */
export function triggerBattleWin(state: DuelState, winner: CardId): DuelState {
  return triggerSelf(state, winner, 'バトルに勝った時')
}

/**
 * ユニットがバトルダメージを受けたことで、そのユニット自身の「このカードがバトルダメージを
 * 受けた時」を誘発させる（総合ルール 第3部 第13章 1・第15章 1）。呼ぶのはバトルダメージを
 * 与えた側（`battle.ts`）だけである。効果によるダメージでは誘発しない。
 */
export function triggerBattleDamaged(state: DuelState, damaged: CardId): DuelState {
  return triggerSelf(state, damaged, 'このカードがバトルダメージを受けた時')
}

/**
 * 誘発していた能力をすべてバンクに入れる。
 *
 * 複数の誘発型能力が誘発していた場合、すべて同時にバンクに入る（総合ルール 第4部
 * 第7章 3）。バンクに入った能力はすでにあった能力と同列に扱われる（同 第2部 第21章
 * 11-2）ので、並べる順に意味はない。
 *
 * バンクに入る時にコストの支払いや選択が要ることがあり、適正な選択ができなければその
 * 能力はバンクから取り除かれる（同 第4部 第7章 4）。コストを持つ能力をまだ書けないため
 * ここでは扱わない。
 */
export function putTriggeredIntoBank(state: DuelState): DuelState {
  if (state.triggered.length === 0) return state

  return { ...state, bank: [...state.bank, ...state.triggered], triggered: [] }
}

/**
 * バンクにある能力を 1 つ解決する。バンクが空なら盤面はそのまま。
 *
 * 解決するのはアクティブプレイヤーの支配する能力が先で、それが無い場合にだけ非アクティブ
 * プレイヤーの支配する能力を解決する（総合ルール 第4部 第8章 1-1、第2部 第21章 11-3）。
 * どれを解決するかはその能力の支配者が選ぶ。
 *
 * 解決した能力はバンクから取り除かれて消滅する（同 第4部 第8章 2-7）。解決の間、
 * ルールエフェクトはチェックされない（同 第14章 3）。
 *
 * 解決した後に誰が優先権を獲得するかは、ここではなく `progress.ts` の仕事である。
 */
export function resolveFromBank(state: DuelState, chooser: Chooser): DuelState {
  const controlledByActive = state.bank.filter((banked) => banked.controller === state.turn.active)
  const candidates = controlledByActive.length > 0 ? controlledByActive : state.bank
  const [first] = candidates
  if (first === undefined) return state

  // 候補はすべて同じプレイヤーの支配する能力なので、選ぶプレイヤーはどれから見ても同じ。
  const choice = chooser(candidates, first.controller, '解決する能力', state)
  const chosen = candidates.find((banked) => banked === choice)
  if (chosen === undefined) throw new Error('バンクにない能力が選ばれた')

  const resolved = resolveBanked(state, chosen, chooser)
  return { ...resolved, bank: resolved.bank.filter((banked) => banked !== chosen) }
}

/**
 * バンクにある能力 1 つの効果を解決する。
 *
 * 作成された誘発型能力（総合ルール 第4部 第3章 4）は、発生源のカードを持たないかわりに
 * 影響を与える対象を持つ。対象は盤面への問い合わせでは取れないので効果へ手渡し、engine が
 * 見せたものとして命令の対象にできるようにする（`resolve.ts` の `EffectContext.handed`）。
 */
function resolveBanked(state: DuelState, banked: BankedAbility, chooser: Chooser): DuelState {
  if (isCreated(banked)) {
    return resolveEffectRecording(state, createdEffectOf(banked), {
      controller: banked.controller,
      via: '誘発',
      loggedSource: banked.createdBy,
      chooser,
      // 対象を持たない能力（ADR-0065）は、手渡すものが無い。
      handed: isUntargeted(banked) ? [] : [banked.affected],
    })
  }
  // 解決する時に誘発条件を満たしていなければ無効化される（総合ルール 第4部 第7章 8）。
  // 効果を実行せず、解決を始めたことも残さない。かわりに無効化されたことを残す。
  // バンクから取り除くのは呼び出し元である。
  if (!conditionHolds(state, banked)) {
    return record(state, { kind: '能力が無効化された', controller: banked.controller, source: banked.source })
  }

  // 「ユニットが攻撃した時」「このカードが参加したバトルの始め」の能力（ADR-0088）。きっかけが持つ
  // ユニットは効果へ手渡し、命令の対象にできるようにする。解決する時にスクエアを離れていれば、その
  // ユニットを対象にする命令は実行されない（`resolve.ts` の `EffectContext.onlyWhileOnSquares`）。
  const { occasion } = banked
  if (occasion !== undefined) {
    const effect = banked.ability.effect as unknown as (duel: DuelView, occasion: BattleOccasion) => EffectStep<void>
    const units = unitsOfBattleOccasion(occasion)
    return resolveEffectRecording(state, (duel) => effect(duel, occasion), {
      controller: banked.controller,
      via: '誘発',
      source: banked.source,
      chooser,
      self: banked.self,
      handed: units,
      onlyWhileOnSquares: units.map((unit) => unit.id),
    })
  }

  const { placed } = banked
  if (placed === undefined) {
    return resolveEffectRecording(state, banked.ability.effect, {
      controller: banked.controller,
      via: '誘発',
      source: banked.source,
      chooser,
      self: banked.self,
    })
  }

  // 「このカードが捨札に置かれた時」の能力。置かれたカードは効果へ手渡し、命令の対象にできる
  // ようにする（`resolve.ts` の `EffectContext.handed`）。解決する時までに捨札を離れていても
  // 効果は実行する。そのカードを対象にする命令が、実行されないだけである（総合ルール 第1部
  // 第1章 3）。ほかのことをする効果まで止めてしまわないためである。
  const effect = banked.ability.effect as unknown as OwnDiscardEffect
  return resolveEffectRecording(state, (duel) => effect(duel, placed), {
    controller: banked.controller,
    via: '誘発',
    source: banked.source,
    chooser,
    self: banked.self,
    handed: [placed],
  })
}

/** バトルのきっかけが持つ、すべてのユニット。 */
function unitsOfBattleOccasion(occasion: BattleOccasion): readonly UnitOnSquare[] {
  switch (occasion.kind) {
    case 'ユニットの攻撃':
      return [occasion.attacker, occasion.attacked]
    case '参加したバトル':
      return [occasion.opponent]
  }
}

/** 作成された誘発型能力の効果に、手渡す対象を渡して、盤面の効果にしたもの。 */
function createdEffectOf(banked: CreatedAbilityInstance): Effect {
  if (isUntargeted(banked)) {
    const { effect } = banked.ability
    return (duel) => effect(duel)
  }
  if (isInDiscardPile(banked)) {
    const { ability, affected } = banked
    return (duel) => ability.effect(duel, affected)
  }

  const { ability, affected } = banked
  return (duel) => ability.effect(duel, affected)
}

/**
 * バンクにあるそれが、作成された誘発型能力か。
 *
 * 見分けるのは能力の側の `kind` だが、そこを見ても入れ物のほうは絞り込まれないので、
 * 述語として書く。
 */
function isCreated(banked: BankedAbility): banked is CreatedAbilityInstance {
  return banked.ability.kind === '作成された誘発型能力'
}

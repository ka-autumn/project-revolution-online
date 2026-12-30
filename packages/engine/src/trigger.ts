import { phaseBeginning } from './ability.js'
import type { Ability, BattleOccasion, OwnDiscardCondition, OwnDiscardOccasion, TriggerCondition, TriggerEvent, TriggerOccasion, TriggeredAbility } from './ability.js'
import { BATTLE_SPACE } from './board.js'
import type { Square } from './board.js'
import type { Card } from './card.js'
import { continuousData, grantedAbilitiesOn } from './continuous.js'
import type { GrantedAbilities } from './continuous.js'
import { findInZone, locateOnSquares } from './duel.js'
import type {
  BankedAbility,
  CardId,
  CardInstance,
  CreatedAbility,
  CreatedAbilityInstance,
  DuelState,
  TriggeredInstance,
} from './duel.js'
import type { CardInDiscardPile, UnitOnSquare } from './effect.js'
import { PLAYERS } from './player.js'
import type { Player } from './player.js'
import type { Turn } from './turn.js'
import { duelView } from './view.js'

/**
 * その誘発イベントを満たしたことで、誘発型能力を誘発させる。
 *
 * 誘発しても即座には何も起こらない（総合ルール 第4部 第7章 2）。誘発した能力は盤面に
 * 積まれるだけで、バンクに入るのは次にどちらかのプレイヤーが優先権を獲得する時である。
 *
 * 見るのはスクエアにあるユニットの能力だけ。ユニットのテキストはスクエアに置かれている間
 * だけ有効である（総合ルール 第4部 第7章 10 に引かれているルール）。スクエアにあっても
 * ユニット以外のカードはそこにある間テキストが有効にならず、ルールエフェクトによって
 * 捨札に置かれる（同 第14章 4-3）。トラップゾーンや手札にあるカードの能力は、トラップの
 * 発動やカードのプレイを実装する時に足す。
 *
 * 誘発イベントを満たすたびに 1 度ずつ誘発する（同 第7章 6）ため、同じ能力が複数回
 * 誘発することもある。ここではイベント 1 つにつき 1 度ずつ積む。
 */
export function trigger(state: DuelState, event: TriggerEvent): DuelState {
  const created = triggerCreated(state, event)
  if (!isOncePerTurn(event)) return addTriggered(created, triggeredOnSquares(state, event))

  // 「リカバリーフェイズの始め」と「ターンの終わり」に誘発する能力は、そのターン中に 1 度だけ
  // 誘発する（総合ルール 第3部 第10章 5、第4部 第3章 4）。リカバリーフェイズのやり直しで、
  // 誘発済みの能力が誘発し直さないように、誘発した能力を覚える。
  const fresh = triggeredOnSquares(state, event).filter(
    (instance) => !hasTriggeredThisTurn(state, instance.source, instance.ability),
  )
  const remembered = fresh.map(({ source, ability }) => ({ source, ability }))
  return addTriggered(
    { ...created, recovery: { ...created.recovery, triggered: [...created.recovery.triggered, ...remembered] } },
    fresh,
  )
}

/** そのターン中に 1 度だけ誘発する、リカバリーフェイズの誘発イベント。 */
const ONCE_PER_TURN: readonly TriggerEvent[] = [phaseBeginning('リカバリーフェイズ'), 'ターンの終わり']

function isOncePerTurn(event: TriggerEvent): boolean {
  return ONCE_PER_TURN.includes(event)
}

function hasTriggeredThisTurn(state: DuelState, source: CardId, ability: TriggeredAbility): boolean {
  return state.recovery.triggered.some((fired) => fired.source === source && fired.ability === ability)
}

/**
 * 作成された誘発型能力のうち、そのできごとで誘発するものを誘発させ、盤面から取り除く
 * （総合ルール 第4部 第3章 4）。
 *
 * 特別に規定された期限が無ければ、次にそのできごとが起こった時に 1 度だけ誘発する（同 4）。
 * 誘発と同時に取り除くことがそのまま「1 度だけ」にあたる。期限を持つ能力（同 4 の 2 文目。
 * ADR-0065）は、取り除かずに残し、期限が終了するまで誘発イベントが起きるたびに誘発する。
 *
 * 誘発するできごとは、誰のターンかまで含んだ 1 つの値である（`CreatedTrigger`）。「あなたの
 * ターンの終わり」は、支配者がアクティブプレイヤーであるターンの終わりを指す。「ターンの
 * 終わり」は、能力が作られたターンの終わりを指す（ADR-0058）。
 *
 * 対象がスクエアにいなければ誘発しない。作られた後にスクエアを離れていれば能力は消滅して
 * いる（同 4-1）ので通常は起こらないが、まだスクエアに置かれていないカードを対象に能力を
 * 作った場合には起こりうる。実行できない行動は実行されない（同 第1部 第1章 3）。
 * 捨札のカードを対象にする能力は、対象がいまも捨札にある場合だけ誘発する（ADR-0057）。
 */
function triggerCreated(state: DuelState, event: TriggerEvent): DuelState {
  return fireCreated(state, (created) => matchesEvent(created, event, state.turn))
}

/**
 * そのプレイヤーのスマッシュゾーンにカードが置かれたことで、作成された誘発型能力を誘発させる
 * （ADR-0065）。カードは持ち主のスマッシュゾーンにしか置かれない（総合ルール 第2部 第21章 1-2）ので、
 * 「あなたのカード」は、支配者のスマッシュゾーンに置かれたカードを指す。1 枚置かれるたびに 1 度ずつ呼ぶ。
 */
export function triggerOnSmashZone(state: DuelState, owner: Player): DuelState {
  return fireCreated(
    state,
    (created) =>
      created.ability.trigger === 'あなたのカードがスマッシュゾーンに置かれた時' && created.controller === owner,
  )
}

/**
 * 条件に合う作成された誘発型能力を誘発させる。期限を持つ能力（ADR-0065）は誘発しても盤面に残す。
 * それ以外は、誘発と同時に取り除く。
 */
function fireCreated(state: DuelState, fires: (created: CreatedAbility) => boolean): DuelState {
  const firing = state.createdAbilities.filter(fires)
  if (firing.length === 0) return state

  const instances = firing.flatMap((created): CreatedAbilityInstance[] => {
    const { ability } = created
    if (ability.place === 'なし') {
      return [{ ability, controller: created.controller, createdBy: created.createdBy }]
    }
    if (created.affecting === undefined) return []
    if (ability.place === '捨札') {
      const found = locateInDiscardPile(state, created.affecting)
      return found === undefined
        ? []
        : [{ ability, controller: created.controller, createdBy: created.createdBy, affected: found }]
    }

    const located = locateOnSquares(state, created.affecting)
    if (located === undefined) return []

    const { instance, square } = located
    const { card } = instance
    if (card.type !== 'ユニット') return []

    const affected: UnitOnSquare = { id: instance.id, square, card, controller: instance.controller }
    return [{ ability, controller: created.controller, createdBy: created.createdBy, affected }]
  })

  const kept = state.createdAbilities.filter((created) => !firing.includes(created) || hasDuration(created))
  return addTriggered({ ...state, createdAbilities: kept }, instances)
}

/** 期限を持つ、作成された誘発型能力か。 */
function hasDuration(created: CreatedAbility): boolean {
  return created.ability.place === 'なし' && created.ability.duration !== undefined
}

/** 捨札にあるそのカードの、効果に手渡すもの。どちらのプレイヤーの捨札にも無ければ `undefined`。 */
function locateInDiscardPile(state: DuelState, id: CardId): CardInDiscardPile | undefined {
  for (const player of PLAYERS) {
    const found = findInZone(state, player, '捨札', id)
    if (found !== undefined) return { id: found.id, zone: '捨札', card: found.card }
  }
  return undefined
}

/** その作成された誘発型能力が、いま起きた誘発イベントで誘発するか。 */
function matchesEvent(created: CreatedAbility, event: TriggerEvent, turn: Turn): boolean {
  switch (created.ability.trigger) {
    case 'あなたのターンの終わり':
      return event === 'ターンの終わり' && created.controller === turn.active
    case 'ターンの終わり':
      return event === 'ターンの終わり' && created.createdIn === turn.number
    // スマッシュゾーンに置かれたことは、`triggerOnSmashZone` が直接誘発させる。
    case 'あなたのカードがスマッシュゾーンに置かれた時':
      return false
  }
}

/**
 * 誘発した能力を、まだバンクに入っていない能力の並びに積む。何も無ければ盤面はそのまま。
 *
 * 渡された中に「気合」（`TriggeredAbility.keyword`）があれば、同じ支配者のスクエアにいるユニットの
 * 「あなたの「気合」が誘発した時」の能力も一緒に積む。そのため、新しく誘発した能力だけを渡すこと。
 * すでに積まれている能力を渡し直すと、「気合」への反応が二重に積まれる。
 */
export function addTriggered(state: DuelState, triggered: readonly BankedAbility[]): DuelState {
  if (triggered.length === 0) return state

  return { ...state, triggered: [...state.triggered, ...triggered, ...triggeredBySpirit(state, triggered)] }
}

/**
 * 「気合」が誘発したことで誘発する、「あなたの「気合」が誘発した時」の能力。
 *
 * 誘発した「気合」の支配者のスクエアにいるユニットが参照する。能力を探す盤面は、「気合」を探した
 * 盤面と同じである。誘発した「気合」の持ち主自身も、スクエアにいれば数に入る。ここで積む能力は
 * 「気合」ではないので、さらに誘発することは無い。
 */
function triggeredBySpirit(state: DuelState, triggered: readonly BankedAbility[]): readonly TriggeredInstance[] {
  return triggered.flatMap((each) =>
    each.ability.kind === '誘発型能力' && each.ability.keyword === '気合'
      ? triggeredOnSquares(state, 'あなたの「気合」が誘発した時', (instance) => instance.controller === each.controller)
      : [],
  )
}

/**
 * そのカードが持つ能力のうち、その誘発イベントで誘発するもの。
 *
 * 能力が絞り込みの述語（`TriggeredAbility.when`）を持つ場合、きっかけを渡してそれが真の
 * ものだけが誘発する。きっかけを持つ誘発イベントは限られている（`TriggerOccasion`）ので、
 * それ以外のイベントでは `occasion` を渡さない。
 *
 * 誘発条件（`TriggeredAbility.condition`）を持つ場合は、`state` を読んでそれが真のものだけが
 * 誘発する（総合ルール 第4部 第7章 8）。`state` は能力を探している盤面である。
 */
export function triggeredBy(
  state: DuelState,
  located: { readonly instance: CardInstance; readonly square: Square },
  event: TriggerEvent,
  occasion?: TriggerOccasion,
  /** 与えられた能力の集計。何枚ものカードを続けて探す呼び出し側は、盤面ごとに 1 度だけ集計して渡す。 */
  granted?: GrantedAbilities,
): readonly TriggeredInstance[] {
  const { instance, square } = located
  const { card } = instance
  if (card.type !== 'ユニット') return []

  // 誘発した時点の発生源を写す。解決する時にスクエアを離れていた場合に使う
  // （`duel.ts` の `TriggeredInstance.self`）。
  const self: UnitOnSquare = { id: instance.id, square, card, controller: instance.controller }

  // 与えられた誘発型能力は、与えられたユニットの能力として、書かれたものと同じ経路で誘発する（ADR-0071）。
  return abilitiesOf(state, instance, granted).flatMap((ability) =>
    ability.kind === '誘発型能力' && ability.event === event && triggers(state, ability, occasion, self)
      ? [{ ability, source: instance.id, controller: instance.controller, self, ...occasionToResolve(occasion) }]
      : [],
  )
}

/**
 * 解決する時まで能力が保持するきっかけ（`duel.ts` の `TriggeredInstance.occasion`）。バトルの
 * きっかけだけを保持し、ほかのきっかけは誘発の判定にだけ使う。
 */
function occasionToResolve(occasion: TriggerOccasion | undefined): { readonly occasion?: BattleOccasion } {
  return occasion?.kind === 'ユニットの攻撃' || occasion?.kind === '参加したバトル' ? { occasion } : {}
}

/**
 * 誘発するか。絞り込みの述語（`when`）と誘発条件（`condition`）の両方を満たす必要がある。
 * どちらも持たない能力は、誘発イベントを満たすたびに誘発する。
 *
 * きっかけを持たない誘発イベントに述語が付いていた場合は、確かめようがないので投げる。
 * カードの書き間違いであって、盤面から起こり得る状態ではない。
 */
function triggers(
  state: DuelState,
  ability: TriggeredAbility,
  occasion: TriggerOccasion | undefined,
  self: UnitOnSquare,
): boolean {
  if (ability.when !== undefined) {
    if (occasion === undefined) {
      throw new Error('きっかけを持たない誘発イベントに絞り込みが付いている')
    }
    if (!(ability.when as TriggerCondition)(occasion, self.controller, self)) return false
  }
  return requirementHolds(state, ability, self.controller, self)
}

/**
 * 誘発条件（`TriggeredAbility.condition`）を、能力を探している盤面で満たすか。持たない能力は
 * 常に満たす。`self` は、スクエアにいるユニットが持つ能力ならそのユニット。
 */
function requirementHolds(
  state: DuelState,
  ability: TriggeredAbility,
  controller: Player,
  self: UnitOnSquare | undefined,
): boolean {
  if (ability.condition === undefined) return true

  // 誘発する時の条件は、能力を探しているこの盤面で確かめる。誘発してから解決するまでに
  // 盤面が変わっても、ここで見るのは誘発の瞬間の盤面である。確かめるだけで命令を出さない
  // ので、見せたカードは覚えない。ここで読んだカードが、効果の対象に取れるようになる
  // ことは無い。
  const duel = duelView(() => state, {
    controller,
    self: () => self,
    show: () => {},
    data: continuousData,
  })
  return ability.condition(duel)
}

/**
 * そのカードが持つ能力。カードに書かれた能力に続けて、継続効果や常在型能力が与えた能力を並べる（ADR-0071）。
 * 誘発の取得は、どの経路もここを通る。
 */
function abilitiesOf(
  state: DuelState,
  instance: CardInstance,
  granted: GrantedAbilities = grantedAbilitiesOn(state),
): readonly Ability[] {
  return [...instance.card.abilities, ...granted(instance.id)]
}

/**
 * そのカードが「このカードが捨札に置かれた時」の能力を持つか。与えられた能力も含める。持たないカードは、
 * きっかけを作成せずに済ませる。
 */
export function hasOwnDiscardAbility(state: DuelState, instance: CardInstance): boolean {
  return abilitiesOf(state, instance).some(
    (ability) => ability.kind === '誘発型能力' && ability.event === 'このカードが捨札に置かれた時',
  )
}

/**
 * 捨札に置かれるそのカード自身が持つ、「このカードが捨札に置かれた時」の能力（ADR-0059）。
 *
 * スクエアにいるユニットからではなく、置かれるカード自身の能力から探す。どのゾーンにある
 * カードでも探す。盤面は、そのカードを動かす前のものを渡す（総合ルール 第4部 第7章 10）。
 *
 * 能力の支配者は、きっかけが持つ置かれる直前の支配者である。誘発した能力は、置かれたカードを
 * 持つ（`TriggeredInstance.placed`）。スクエアにいたなら位置も保持する。
 */
export function triggeredByOwnDiscard(
  state: DuelState,
  instance: CardInstance,
  occasion: OwnDiscardOccasion,
): readonly TriggeredInstance[] {
  const placed: CardInDiscardPile = { id: instance.id, zone: '捨札', card: instance.card }
  const self: UnitOnSquare | undefined =
    occasion.from === 'スクエア'
      ? { id: occasion.id, square: occasion.square, card: occasion.card, controller: occasion.controller }
      : undefined

  return abilitiesOf(state, instance).flatMap((ability) =>
    ability.kind === '誘発型能力' &&
    ability.event === 'このカードが捨札に置かれた時' &&
    (ability.when === undefined || (ability.when as OwnDiscardCondition)(occasion, occasion.controller)) &&
    requirementHolds(state, ability, occasion.controller, self)
      ? [{ ability, source: instance.id, controller: occasion.controller, ...(self === undefined ? {} : { self }), placed }]
      : [],
  )
}

/**
 * スクエアにあるカードのうち、`matches` を満たすものが持つ、その誘発イベントで誘発する能力。
 *
 * `occasion` は、絞り込みの述語（`TriggeredAbility.when`）に渡すきっかけ。
 */
export function triggeredOnSquares(
  state: DuelState,
  event: TriggerEvent,
  matches: (instance: CardInstance) => boolean = () => true,
  occasion?: TriggerOccasion,
): readonly TriggeredInstance[] {
  // 与えられた能力の集計は、盤面のカードすべてに共通なので、1 度だけ行う。
  const granted = grantedAbilitiesOn(state)
  return state.squares.flatMap((cards, index) => {
    const square = BATTLE_SPACE[index]
    if (square === undefined) return []
    return cards.flatMap((instance) =>
      matches(instance) ? triggeredBy(state, { instance, square }, event, occasion, granted) : [],
    )
  })
}

import {
  UNTARGETED_MAY_ACTIONS,
  ZONE_PLACE_SPECS,
  changedMoveDirections,
  defineTrap,
  defineUnit,
  hasKeyword,
} from '@revolution/engine'
import type {
  Card,
  CardId,
  CardInTrapZone,
  CardInZone,
  DuelPerspective,
  DuelView,
  EffectStep,
  GrantableAbility,
  GrantedTriggeredAbility,
  Instruction,
  MoveDirection,
  Player,
  PlayerZone,
  SmashCard,
  Square,
  UnitOnSquare,
  WireCandidate,
} from '@revolution/engine'
import { MOVE_COST, arrivalScore, canFillOwnAreaWithRestOfHand, winningAdvances } from './arrival.js'
import type { Arrival, Viewpoint } from './arrival.js'
import { hiddenId, onSquare, viewFrom } from './effect-view.js'
import type { ProbeSetting } from './effect-view.js'
import { fighterOf, fighterOfCard, positionBasePoints, seenBasePoints, unitBasePoints } from './forecast.js'
import { areaFor, sameSquare, unitsOf } from './sight.js'
import type { SeenUnit } from './sight.js'

/**
 * 効果の空回し（ADR-0062）。
 *
 * 効果（`Effect`）は命令を順に出すジェネレータである。射影した盤面から効果に見せる問い合わせ
 * （`DuelView`）を作成して効果を回し、出てきた命令の並びに点数を付ける。盤面は変更しない。
 * 選択は、答えの並び（`script`）を決定して回し直すことで、答えごとの命令の並びを比べる。
 *
 * 効果に見せる問い合わせの作成は `effect-view.ts` にある。
 */

/** 候補を見分けるための文字列。通信の候補（`WireCandidate`）と、効果が並べた候補を同じ文字列にする。 */
export function keyOfWire(candidate: WireCandidate): string | undefined {
  switch (candidate.kind) {
    case '見えている':
      return `card:${candidate.card}`
    case '見えていない':
      return candidate.at === undefined
        ? undefined
        : `card:${hiddenId(candidate.at.player, candidate.at.zone, candidate.at.index)}`
    case 'スクエア':
      return `square:${candidate.square.row},${candidate.square.column}`
    case 'エリア':
      return `area:${candidate.row}`
    default:
      return undefined
  }
}

/** 効果が並べた候補の、見分けるための文字列。 */
export function keyOfProbe(candidate: unknown): string | undefined {
  if (typeof candidate === 'number') return `area:${candidate}`
  if (typeof candidate !== 'object' || candidate === null) return undefined
  if ('id' in candidate && typeof candidate.id === 'string') return `card:${candidate.id}`
  if ('row' in candidate && 'column' in candidate) return `square:${String(candidate.row)},${String(candidate.column)}`
  return undefined
}

/** 答えの並びの 1 つ。候補の番号か、選ばないこと。 */
export type ScriptStep = number | '選ばない'

/** 選んだものの並びで、何も選ばなかったことと、見分けられないものを表す値。 */
const UNCHOSEN = 'none'

type Run =
  | { readonly kind: '終わった'; readonly instructions: readonly Instruction[] }
  | {
      readonly kind: '選ぶ'
      readonly candidates: readonly unknown[]
      readonly mayDecline: boolean
      readonly picker: '支配者' | '相手'
      /** この選択より前に選んだものの並び。エンジンが操作ログに積む `選ぶ` の行 1 つにつき 1 つ。 */
      readonly past: readonly string[]
    }
  // 見えていないことで続きが分かれる所。誰も選ばないので、分かれた先それぞれの見込みを持つ。答えの並びには、
  // 分かれた先の番号を入れて回し直す。
  | { readonly kind: '見込み'; readonly chances: readonly number[] }
  | { readonly kind: '回せない' }

/** 1 回に回す命令の上限。終わらない効果で止まらないようにする。 */
const MAX_STEPS = 200

/**
 * 相手がトラップゾーンに伏せたカードが、本物のトラップである見込み（ADR-0086）。
 *
 * トラップ以外のカードも、トラップとしてトラップゾーンに置ける（総合ルール 第2部 第20章 3-5）。伏せて
 * あるのは本物のトラップであることが多い、という開発者の経験から決定した値で、測った値ではない。伏せて
 * あるカードそのものは参照しない。
 */
const REAL_TRAP_CHANCE = 0.8

/**
 * 見えていないカードを捨札に置いた時に、効果に返す仮の表記。本物のトラップだった場合と、そうでなかった場合。
 *
 * エンジンは、トラップ以外のカードを置いた時にも、そのカードの表記を返す。何も返さないのは、命令が実行
 * されなかった時だけである。種別のほかは中身を持たない（レベル 0・無色）。本物でなかった場合の種別は、
 * ユニットに固定する。レベルや色、トラップ以外のどの種別かで続きが分かれる効果は、その分だけ見積もりが偏る。
 */
const UNSEEN_TRAP: Card = defineTrap({ name: '', level: 0, triggerIcon: { kind: 'プラン' } })
const UNSEEN_NON_TRAP: Card = defineUnit({ name: '', level: 0, bp: 0, sp: 0 })

/** トラップゾーンのそのカードが、射影した盤面で見えていれば、その表記。見えていなければ `undefined`。 */
function seenInTrapZone(perspective: DuelPerspective, card: CardInTrapZone): Card | undefined {
  for (const each of perspective.zones[card.player]['トラップゾーン']) {
    if (each.kind === '見えている' && each.instance.id === card.id) return each.instance.card
  }
  return undefined
}

/** 候補が全部、スクエアにいるユニットか。 */
const allUnitsOnSquares = (candidates: readonly unknown[]): boolean =>
  candidates.every(
    (candidate) => typeof candidate === 'object' && candidate !== null && 'square' in candidate && 'controller' in candidate,
  )

/**
 * 答えの並びを決定して、効果を 1 回回す。
 *
 * 並びを使い切って、さらに選ぶことがあれば、そこで止めて候補を返す。`複数を選ぶ` は前から順に
 * 選ぶ。ただし、候補がスクエアにいるユニットで、選ぶ枚数より多い時は、1 枚ずつの選択として回し、
 * 組ごとの点数を比べる（2 枚のユニットを入れ替える効果など、ADR-0088）。それ以外の候補は前から順の
 * ままにする。既存のカードの点数を変更しないためである。山札を読む命令には、空の山札を返す
 * （山札の中身は見えない）。
 *
 * トラップゾーンのカードを捨札に置く命令には、エンジンと同じに、置いた後の表記を返す（`effect.ts` の
 * `discardTrapZoneCard`）。返すのは、射影した盤面で見えているカードの表記だけである。自分が伏せたカードが
 * これに当たる。見えていないカードは、本物のトラップだった場合とそうでなかった場合の 2 通りに分けて回す。
 * 捨札に置いたカードは、効果に見せる捨札には追加しない（空回しは盤面を変更しない）。
 */
function runScripted(
  start: () => EffectStep<void>,
  script: readonly ScriptStep[],
  { controller, perspective }: Pick<Budget, 'controller' | 'perspective'>,
): Run {
  const instructions: Instruction[] = []
  const past: string[] = []
  const chose = (chosen: unknown): void => {
    past.push(keyOfProbe(chosen) ?? UNCHOSEN)
  }
  let used = 0
  try {
    const effect = start()
    let reply: unknown = undefined
    for (let step = 0; step < MAX_STEPS; step += 1) {
      const next = effect.next(reply)
      if (next.done === true) return { kind: '終わった', instructions }

      const instruction = next.value
      reply = undefined
      switch (instruction.kind) {
        case '選ぶ': {
          if (used >= script.length) {
            return {
              kind: '選ぶ',
              candidates: instruction.candidates,
              mayDecline: instruction.mayDecline || instruction.candidates.length === 0,
              picker: instruction.picker ?? '支配者',
              past,
            }
          }
          const answer = script[used]
          used += 1
          reply = answer === '選ばない' || answer === undefined ? undefined : instruction.candidates[answer]
          chose(reply)
          break
        }
        case '複数を選ぶ': {
          // エンジンと同じに、候補が枚数以下なら、選ぶ余地が無いので全部を選ぶ（ADR-0055）。
          if (instruction.candidates.length <= instruction.count || !allUnitsOnSquares(instruction.candidates)) {
            const taken = instruction.candidates.slice(0, instruction.count)
            taken.forEach(chose)
            reply = taken
            break
          }
          const remaining = [...instruction.candidates]
          const picked: unknown[] = []
          while (picked.length < instruction.count) {
            if (used >= script.length) return { kind: '選ぶ', candidates: remaining, mayDecline: false, picker: '支配者', past }
            const answer = script[used]
            used += 1
            if (typeof answer !== 'number') return { kind: '回せない' }
            picked.push(...remaining.splice(answer, 1))
          }
          // 操作ログの行は、全部を選び終えてから積まれる。
          picked.forEach(chose)
          reply = picked
          break
        }
        // 「してもよい」は、「はい」（候補の 0 番）と「いいえ」（選ばない）の 2 通りとして回す（ADR-0064）。エンジンと
        // 同じに、対象が無ければ聞かずに「いいえ」で進む。「はい」の動き（手札へ置く）は、エンジンが実行するので、
        // ここで同じ命令を並べて、点数に反映する。
        case 'してもよいか聞く': {
          // 対象を持たない動き（「1枚引く」など。ADR-0065）は、対象が無くても聞く。
          const untargeted = UNTARGETED_MAY_ACTIONS.includes(instruction.action)
          if (instruction.targets.length === 0 && !untargeted) break
          if (used >= script.length) return { kind: '選ぶ', candidates: [{ kind: '確認' }], mayDecline: true, picker: '支配者', past }

          const answer = script[used]
          used += 1
          if (answer === '選ばない' || answer === undefined) break

          if (instruction.action === '1枚引く') {
            instructions.push({ kind: 'カードを引く', player: controller, count: 1 })
          } else if (instruction.action === '山札の1番上のカードをエネルギーゾーンにフリーズして置く') {
            const { to, orientation } = ZONE_PLACE_SPECS['エネルギーゾーンにフリーズして置く']
            instructions.push({ kind: '山札の1番上をゾーンへ置く', action: 'エネルギーゾーンにフリーズして置く', to, orientation })
          }
          for (const target of untargeted ? [] : instruction.targets) {
            instructions.push({ kind: 'ゾーンへ置く', card: target, action: '手札に加える', ...ZONE_PLACE_SPECS['手札に加える'] })
          }
          reply = true
          break
        }
        case '自分の山札を読む':
          reply = []
          break
        case 'トラップゾーンのカードを捨札に置く': {
          instructions.push(instruction)
          const seen = seenInTrapZone(perspective, instruction.card)
          if (seen !== undefined) {
            reply = seen
            break
          }
          if (used >= script.length) return { kind: '見込み', chances: [REAL_TRAP_CHANCE, 1 - REAL_TRAP_CHANCE] }

          // 分かれた先の 0 番は、本物のトラップだった場合である。
          reply = script[used] === 0 ? UNSEEN_TRAP : UNSEEN_NON_TRAP
          used += 1
          break
        }
        default:
          instructions.push(instruction)
      }
    }
    return { kind: '回せない' }
  } catch {
    // 射影した盤面からは用意できないものを効果が参照した。損得は分からない。
    return { kind: '回せない' }
  }
}

/** 1 回の見積もりで効果を回してよい回数。 */
const BUDGET = 300

interface Budget {
  remaining: number
  /** 空回しをする能力の支配者。引くなどの動きを、誰のものとして点数にするかを決定する。 */
  readonly controller: Player
  /** 効果に見せている、射影した盤面。命令に返す値を、見えているものから作成する。 */
  readonly perspective: DuelPerspective
}

/** その選択で選べる答え。 */
function stepsOf(run: Extract<Run, { kind: '選ぶ' }>): readonly ScriptStep[] {
  const indexes = run.candidates.map((_, index) => index)
  return run.mayDecline ? [...indexes, '選ばない'] : indexes
}

/** 点数と、その点数になった命令の並び。 */
export interface Scored {
  readonly score: number
  readonly instructions: readonly Instruction[]
}

/**
 * 答えの並びの続きを、いちばん得になるように選んだ時の点数。回せなければ `undefined`。
 *
 * 支配者が選ぶ所は支配者の得が大きい方を、相手が選ぶ所は小さい方を選ぶ。
 */
function best(
  start: () => EffectStep<void>,
  script: readonly ScriptStep[],
  score: (instructions: readonly Instruction[]) => number,
  budget: Budget,
): Scored | undefined {
  if (budget.remaining <= 0) return undefined
  budget.remaining -= 1

  const run = runScripted(start, script, budget)
  if (run.kind === '回せない') return undefined
  if (run.kind === '終わった') return { score: score(run.instructions), instructions: run.instructions }

  // 見えていないことで分かれる所は、誰も選ばないので、分かれた先の点数を見込みで均す。命令の並びは、見込みが
  // いちばん大きい先のものを返す。
  if (run.kind === '見込み') {
    let expected = 0
    let likeliest: { readonly chance: number; readonly scored: Scored } | undefined = undefined
    for (const [index, chance] of run.chances.entries()) {
      const each = best(start, [...script, index], score, budget)
      if (each === undefined) return undefined
      expected += chance * each.score
      if (likeliest === undefined || chance > likeliest.chance) likeliest = { chance, scored: each }
    }
    return likeliest === undefined ? undefined : { score: expected, instructions: likeliest.scored.instructions }
  }

  let found: Scored | undefined = undefined
  for (const step of stepsOf(run)) {
    const each = best(start, [...script, step], score, budget)
    if (each === undefined) continue
    const better = run.picker === '支配者' ? each.score > (found?.score ?? -Infinity) : each.score < (found?.score ?? Infinity)
    if (better) found = each
  }
  return found
}

/** 効果を回して、支配者から見た損得の点数と、その時の命令の並びを返す。回せなければ `undefined`。 */
export function probeEffectRun(setting: ProbeSetting, start: (view: DuelView) => EffectStep<void>): Scored | undefined {
  const view = viewFrom(setting)
  return best(() => start(view), [], (instructions) => scoreInstructions(setting, instructions), {
    remaining: BUDGET,
    controller: setting.controller,
    perspective: setting.perspective,
  })
}

/** 効果を回して、支配者から見た損得の点数を返す。回せなければ `undefined`。 */
export function probeEffect(setting: ProbeSetting, start: (view: DuelView) => EffectStep<void>): number | undefined {
  return probeEffectRun(setting, start)?.score
}

/**
 * いま解決している能力で、ここまでに選んだものの並び。操作ログの、最後の解決の始まりより後の `選ぶ` の行から作る。
 */
function chosenSoFar(perspective: DuelPerspective): readonly string[] {
  let chosen: string[] = []
  for (const { event } of perspective.log) {
    if (event.kind === '能力を解決した') chosen = []
    if (event.kind !== '命令を実行した' || event.instruction.kind !== '選ぶ') continue

    const { card, square, areaRow } = event.instruction
    if (card !== undefined) chosen.push(`card:${card}`)
    else if (square !== undefined) chosen.push(`square:${square.row},${square.column}`)
    else chosen.push(areaRow === undefined ? UNCHOSEN : `area:${areaRow}`)
  }
  return chosen
}

/**
 * 効果を回して、いま聞かれている選択の候補ごとの点数を返す。
 *
 * 効果が出す選択のうち、候補が `keys` と同じものを探し、そこで候補を 1 つずつ選んだ時の点数を
 * 返す。並びは `keys` の並び、`選ばない` の点数は `declined` に入る。見つからなければ `undefined`。
 *
 * 前の選択で違うものを選んでも、次の選択の候補が同じになることがある（置くユニットを選んでから、置き先を
 * 選ぶ効果など）。そのため、まず、操作ログに残っている、実際に選んだものの並びに沿って探す。見つからなければ
 * （ログから並びを読み取れない時）、並びを参照せずに探し直す。
 */
export function probeChoice(
  setting: ProbeSetting,
  start: (view: DuelView) => EffectStep<void>,
  keys: readonly (string | undefined)[],
): { readonly scores: readonly (number | undefined)[]; readonly declined: number | undefined } | undefined {
  if (keys.some((key) => key === undefined)) return undefined

  const view = viewFrom(setting)
  const begin = (): EffectStep<void> => start(view)
  const score = (instructions: readonly Instruction[]): number => scoreInstructions(setting, instructions)
  const wanted = [...keys].sort().join('|')

  /** `chosen` を渡した時は、その並びに沿う答えだけを探し、並びを全部たどった所の選択を探す。 */
  const searchAlong = (chosen: readonly string[] | undefined): ReturnType<typeof probeChoice> => {
    const budget: Budget = { remaining: BUDGET, controller: setting.controller, perspective: setting.perspective }

    const search = (script: readonly ScriptStep[]): ReturnType<typeof probeChoice> => {
      if (budget.remaining <= 0) return undefined
      budget.remaining -= 1

      const run = runScripted(begin, script, budget)
      // いま聞かれている選択は、見えていないことで分かれた先にあることがある。分かれた先を順に探す。
      if (run.kind === '見込み') {
        for (const index of run.chances.keys()) {
          const found = search([...script, index])
          if (found !== undefined) return found
        }
        return undefined
      }
      if (run.kind !== '選ぶ') return undefined
      if (chosen !== undefined && !run.past.every((key, index) => key === chosen[index])) return undefined

      const probeKeys = run.candidates.map(keyOfProbe)
      const reached = chosen === undefined || run.past.length === chosen.length
      if (reached && [...probeKeys].sort().join('|') === wanted) {
        return {
          scores: keys.map((key) => {
            const index = probeKeys.indexOf(key)
            return index < 0 ? undefined : best(begin, [...script, index], score, budget)?.score
          }),
          declined: run.mayDecline ? best(begin, [...script, '選ばない'], score, budget)?.score : undefined,
        }
      }

      for (const step of stepsOf(run)) {
        const found = search([...script, step])
        if (found !== undefined) return found
      }
      return undefined
    }

    return search([])
  }

  return searchAlong(chosenSoFar(setting.perspective)) ?? searchAlong(undefined)
}

/** 支配者から見て、そのユニットが味方なら -1、敵なら 1。失うと損、倒すと得。 */
function sideOf(setting: ProbeSetting, controller: Player): number {
  return controller === setting.controller ? -1 : 1
}

/** 継続効果の BP の変更 1 につき付ける点数。 */
const BP_CHANGE_WEIGHT = 0.3
/** 倒すまでに至らないダメージ 1 につき付ける点数。 */
const PARTIAL_DAMAGE_WEIGHT = 0.2
/** プレイヤーへのダメージ 1 につき付ける点数。1000 で 1 枚スマッシュになる。 */
const PLAYER_DAMAGE_WEIGHT = 0.6
/** 支配者自身のスマッシュを 1 枚、スマッシュゾーンから離す点数。 */
export const SMASH_REMOVAL_POINTS = 600
/** カード 1 枚を手札に加える点数。 */
const CARD_GAIN = 300

/**
 * 命令の並びに、支配者から見た損得の点数を付ける。
 *
 * ユニットを倒す命令はそのユニットの基礎点を、味方なら減点・敵なら加点する。ダメージは同じ
 * ユニットへの分を足し合わせ、BP に届けば倒したものとする。
 */
export function scoreInstructions(
  setting: ProbeSetting,
  instructions: readonly Instruction[],
  gone: Set<CardId> = new Set(),
): number {
  const units = new Map<CardId, SeenUnit>()
  for (const unit of unitsOf(setting.perspective)) units.set(unit.id, unit)
  if (setting.arriving !== undefined) units.set(setting.arriving.id, setting.arriving)

  const damage = new Map<CardId, number>()
  const bpChange = new Map<CardId, number>()
  const spChange = new Map<CardId, number>()
  const released = new Map<CardId, boolean>()
  const relocations: Relocation[] = []
  const grants: WinningGrant[] = []
  const moveIcons = new Map<CardId, readonly MoveDirection[]>()
  let total = 0

  const remove = (id: CardId, ratio: number): void => {
    const unit = units.get(id)
    if (unit === undefined || gone.has(id)) return
    gone.add(id)
    total += sideOf(setting, unit.controller) * seenBasePoints(unit) * ratio
  }
  const hurt = (id: CardId, amount: number): void => {
    const unit = units.get(id)
    if (unit === undefined || gone.has(id)) return
    const dealt = (damage.get(id) ?? 0) + amount
    damage.set(id, dealt)
    if (unit.damage + dealt >= unit.bp + (bpChange.get(id) ?? 0)) remove(id, 1)
    else total += sideOf(setting, unit.controller) * amount * PARTIAL_DAMAGE_WEIGHT
  }

  for (const instruction of instructions) {
    switch (instruction.kind) {
      case '破壊する':
        remove(instruction.target.id, 1)
        break
      case 'ユニットにダメージを与える':
        hurt(instruction.target.id, instruction.amount)
        break
      case 'プレイヤーにダメージを与える':
        total += (instruction.player === setting.controller ? -1 : 1) * instruction.amount * PLAYER_DAMAGE_WEIGHT
        break
      case '向きを変える': {
        const unit = units.get(instruction.target.id)
        const freezing = instruction.orientation === 'フリーズ'
        if (unit !== undefined) {
          if (setting.releaseWorth !== undefined) {
            // 味方をフリーズする起動型能力の見積もりでは、向きが変化する時だけ、リリース状態でできることの点数で
            // 数える（ADR-0088）。
            if ((released.get(unit.id) ?? unit.released) === freezing) {
              total += -sideOf(setting, unit.controller) * (freezing ? -1 : 1) * setting.releaseWorth(unit)
            }
          } else {
            // 敵をフリーズすれば動けなくなり、味方をリリースすれば動ける。
            total += sideOf(setting, unit.controller) * (freezing ? 150 : -100)
          }
          released.set(unit.id, !freezing)
        } else {
          // エネルギーをリリースすれば、もう 1 枚プレイできる。
          total += freezing ? -80 : 150
        }
        break
      }
      case 'ゾーンへ置く':
        total += scoreZoneMove(setting, units, instruction.card, instruction.to, remove)
        break
      case 'トラップゾーンのカードを捨札に置く':
        total += scoreZoneMove(setting, units, instruction.card, '捨札', remove)
        break
      case '山札の1番上をゾーンへ置く':
        total +=
          instruction.to === '手札' ? CARD_GAIN : instruction.to === 'エネルギーゾーン' ? 250 : instruction.to === 'スマッシュゾーン' ? -600 : 0
        break
      case 'カードを引く':
        total += (instruction.player === setting.controller ? 1 : -1) * CARD_GAIN * instruction.count
        break
      case '相手に手札を捨てさせる':
        total += CARD_GAIN * instruction.count
        break
      // 相手の手札を見て選んで捨てる（ADR-0069）。空回しでは相手の手札が空なので、絞り込みに合うカードが
      // あるかは分からない。絞り込みつきの形も、カード 1 枚分の得にそろえる（割り引く根拠が無い）。
      case '相手の手札を見て選ぶ':
        total += CARD_GAIN
        break
      // 置いた先のバトルは、効果を解決し終えた後に発生する（総合ルール 第3部 第11章 1）。同じ効果が後から与える
      // ダメージやＢＰの変更も反映できるように、命令を並べ終えてから見積もる。
      case 'スクエアへ置く':
      case '入れ替える':
        relocations.push(instruction)
        break
      case '継続効果を作成する': {
        const unit = units.get(instruction.target)
        if (unit === undefined) break
        const side = -sideOf(setting, unit.controller)
        const change = instruction.change
        if (change.kind === 'ＢＰの変更') {
          const changed = (bpChange.get(unit.id) ?? 0) + change.amount
          bpChange.set(unit.id, changed)
          if (unit.bp + changed <= unit.damage + (damage.get(unit.id) ?? 0)) remove(unit.id, 1)
          else total += side * change.amount * BP_CHANGE_WEIGHT
        } else if (change.kind === 'ＳＰの変更') {
          spChange.set(unit.id, (spChange.get(unit.id) ?? 0) + change.amount)
          total += side * change.amount * 0.5
        } else if (change.kind === '移動方向の変更') {
          // 移動方向の変更そのものは 0 点にする（ADR-0071）。同じ効果が与えた能力が誘発しそうかを見積もる時に、
          // 変更後の向きで、攻め込めるかを判定する。
          moveIcons.set(unit.id, changedMoveDirections(moveIcons.get(unit.id) ?? unit.moveIcon, change))
        } else if (triggersOnWinning(change.ability) && setting.nested !== true) {
          grants.push({ target: unit.id, ability: change.ability })
        } else if (!('preventsMove' in change.ability)) {
          // 移動を妨げる能力を与えることそのものは 0 点にする（ADR-0088）。与える相手が敵と味方の両方で、
          // 得か損かは盤面によって変化する。
          total += side * GRANT_POINTS
        }
        break
      }
      case '誘発型能力を作る':
      case '対象を持たない誘発型能力を作る':
        total += 50
        break
      default:
        break
    }
  }

  // 命令を並べ終えた時点の、スクエアにいるユニット。倒されたユニットを除き、ダメージ、ＢＰ・ＳＰの変更、向きの
  // 変更を反映する。置いた先のバトルの結果は反映しない。バトルで倒れるユニットも、残っているものとして扱う。
  const settled = new Map<CardId, SeenUnit>()
  for (const unit of units.values()) {
    if (gone.has(unit.id)) continue
    settled.set(unit.id, {
      ...unit,
      bp: unit.bp + (bpChange.get(unit.id) ?? 0),
      sp: unit.sp + (spChange.get(unit.id) ?? 0),
      damage: unit.damage + (damage.get(unit.id) ?? 0),
      released: released.get(unit.id) ?? unit.released,
    })
  }
  // 命令の順に、置いた後の場所を `settled` に反映しながら見積もる。
  for (const relocation of relocations) {
    if (relocation.kind === '入れ替える') {
      total += scoreSwap(setting, settled, relocation)
      continue
    }
    if (units.has(relocation.card.id) && !settled.has(relocation.card.id)) continue
    total += scorePlacement(setting, settled, relocation)
  }
  return total + scoreWinningGrants(setting, settled, grants, moveIcons)
}

/** 能力を与える効果の、与えたカード 1 枚につき付ける点数。誘発しそうかを見積もらない能力に使う（ADR-0071）。 */
const GRANT_POINTS = 200

/** 「バトルに勝った時」に誘発する能力を、スクエアにいるユニットに与えること。 */
interface WinningGrant {
  readonly target: CardId
  readonly ability: GrantedTriggeredAbility
}

/** 与える能力が、「バトルに勝った時」に誘発する能力か。 */
function triggersOnWinning(ability: GrantableAbility): ability is GrantedTriggeredAbility {
  return ability.kind === '誘発型能力' && ability.event === 'バトルに勝った時'
}

/**
 * 与えた能力の効果を空回しした点数の覚え書き。射影した盤面ごとに、能力・与えられたユニット・その場所で
 * 覚える。
 *
 * 与える効果が選ばせる所を持つと、答えの組み合わせの数だけ点数を付け直す（`best`）。そのたびに、与えた能力の
 * 効果を空回しし直すと、空回しの回数が掛け算で増える。与えた能力の効果の点数は、射影した盤面と、与えられた
 * ユニットで決まり、与える効果の答えには左右されないので、1 回だけ空回しして使い回す。
 */
const grantedWorths = new WeakMap<DuelPerspective, Map<GrantedTriggeredAbility, Map<string, number>>>()

/** 与えた能力の効果を、与えられたユニットの支配者から見た点数にする。 */
function grantedWorth(perspective: DuelPerspective, unit: SeenUnit, ability: GrantedTriggeredAbility): number {
  const byAbility = grantedWorths.get(perspective) ?? new Map<GrantedTriggeredAbility, Map<string, number>>()
  grantedWorths.set(perspective, byAbility)
  const byUnit = byAbility.get(ability) ?? new Map<string, number>()
  byAbility.set(ability, byUnit)

  // 同じ効果の答えによって、与えられるユニットの支配者や場所が違うことがあるので、どちらも見分ける。
  const key = `${unit.controller}:${unit.id}@${unit.square.row},${unit.square.column}`
  const known = byUnit.get(key)
  if (known !== undefined) return known

  const worth = probeEffect({ perspective, controller: unit.controller, self: onSquare(unit), nested: true }, ability.effect) ?? 0
  byUnit.set(key, worth)
  return worth
}

/**
 * 「バトルに勝った時」に誘発する能力を与える効果の点数（ADR-0086）。支配者から見た損得で返す。
 *
 * 能力を与えられたユニットが、このターンのうちに移動して攻め込み、バトルに勝てる時だけ、与えた能力の効果を
 * 空回しした点数を足す（`arrival.ts` の `winningAdvances`）。勝てるバトルを起こせないユニットの分は 0 点で、
 * どのユニットも起こせなければ、効果は空振りとして 0 点になる。攻め込めるかは、同じ効果が置き換えた後の
 * 移動方向で判定する。
 *
 * 1 体の敵に勝てるのは 1 枚だけなので、敵 1 体につき、攻め込むユニットを 1 枚だけ見込む。得の大きい移動から
 * 順に、まだ見込んでいないユニットと敵の組を割り当てる。
 *
 * 攻め込む移動の得も足す。足さなければ、移動の手のほうが点数が高くなり、CPU は先に攻め込んで、能力を
 * 与えるカードを使う時には勝てるバトルが残っていない。横へ移動して場所を空ける手が、空けた後のプレイの
 * 点数を含めるのと同じ考え方である（`scored-cpu.ts` の `moveScore`）。足すのは、プレイヤーごとに、いちばん
 * 得な移動 1 回分だけにする。
 */
function scoreWinningGrants(
  setting: ProbeSetting,
  settled: ReadonlyMap<CardId, SeenUnit>,
  grants: readonly WinningGrant[],
  moveIcons: ReadonlyMap<CardId, readonly MoveDirection[]>,
): number {
  const { perspective } = setting
  const units = [...settled.values()]
  const sideOfPlayer = (player: Player): number => (player === setting.controller ? 1 : -1)

  // 能力を与えられたユニットごとの、勝てる移動。1 枚に能力を 2 つ与えても、移動は 1 枚分である。
  const targets = [...new Set(grants.map((grant) => grant.target))]
  const advances = targets.flatMap((target) => {
    const unit = settled.get(target)
    if (unit === undefined) return []

    const moving = { ...unit, moveIcon: moveIcons.get(target) ?? unit.moveIcon }
    const energyUsed = unit.controller === setting.controller ? (setting.unpaidEnergy ?? 0) : 0
    return winningAdvances({ perspective, me: unit.controller, units }, moving, energyUsed).map((advance) => ({ unit, ...advance }))
  })
  // 並べ替えは安定なので、同じ得の移動は、命令に出てきた順のままになる。
  advances.sort((left, right) => right.gain - left.gain)

  let total = 0
  const advancing = new Set<CardId>()
  const beaten = new Set<CardId>()
  const followUps = new Map<Player, number>()
  for (const { unit, enemy, gain } of advances) {
    if (advancing.has(unit.id) || beaten.has(enemy)) continue
    advancing.add(unit.id)
    beaten.add(enemy)

    const me = unit.controller
    for (const grant of grants) {
      if (grant.target === unit.id) total += sideOfPlayer(me) * grantedWorth(perspective, unit, grant.ability)
    }
    followUps.set(me, Math.max(followUps.get(me) ?? 0, gain))
  }
  for (const [player, gain] of followUps) total += sideOfPlayer(player) * gain
  return total
}

type Placement = Extract<Instruction, { kind: 'スクエアへ置く' }>
type Swap = Extract<Instruction, { kind: '入れ替える' }>
type Relocation = Placement | Swap

/** 効果でスクエアの外から置いたユニットの基礎点のうち、ユニットが 1 枚増えたことの得として見込む割合。 */
const NEW_UNIT_RATIO = 0.8

/**
 * そのユニットが、置く時にフリーズ状態か。これからプレイするユニット（`ProbeSetting.arriving`）は、まだ盤面に
 * 無いので、プレイされたユニットが置かれる向きで判定する。「根性」を持たなければフリーズ状態で置かれる
 * （総合ルール 第2部 第20章 1-4、第5部 第6章 2）。
 */
function isFrozenAt(setting: ProbeSetting, unit: SeenUnit): boolean {
  if (unit.id === setting.arriving?.id) return !hasKeyword(unit.card, '根性')
  return !unit.released
}

/** 味方エリアのユニットを、敵のいない中央エリアのスクエアへ置くか。`viewpoint` は、置くユニットを除いた盤面。 */
function advancesIntoEmptyCenter({ me, units }: Viewpoint, from: Square, to: Square): boolean {
  return (
    areaFor(me, from) === '味方エリア' &&
    areaFor(me, to) === '中央エリア' &&
    !units.some((unit) => unit.controller !== me && sameSquare(unit.square, to))
  )
}

/**
 * ユニットをスクエアへ置く命令の点数。支配者から見た損得で返し、置いた後の場所を `settled` に反映する。
 *
 * 置いた先の損得は、プレイ・移動と同じ見積もりで出す（`arrival.ts` の `arrivalScore`、ADR-0086）。置いた先に
 * 敵がいれば、バトルの予測で、倒せる敵・失うユニット・勝って残る場所の基礎点を出す。これに、自分のユニットが
 * 1 枚増えるなら、増えたことの得を足し、スクエアにいた自分のユニットを置き直すなら、元のスクエアにいたことの
 * 基礎点を引く。
 *
 * スクエアにいるユニットの支配者は変わらない（engine の `resolve.ts`、ADR-0088）。相手のユニットを置いた時は、
 * 相手から見た見積もりを出して、向きを反対にする。ゾーンから置くカードは、効果の支配者のユニットになる。
 *
 * フリーズ状態の自分のユニットを、味方エリアから敵のいない中央エリアへ置く命令は、手札のほかのユニットで
 * 味方エリアの空きを埋められる見込みが無ければ、前へ進めることを得に数えず、小さく減点する（ADR-0088）。
 * 条件は、「決意」を使用して中央エリアへプレイする時（`arrival.ts` の `arrivalScore`）と同じである。
 * 選ばない点数（`NEVER`）にしないのは、置くことが必須の効果で、効果の全体が選ばない点数になり、
 * カードそのものを使えなくなるためである。
 */
function scorePlacement(setting: ProbeSetting, settled: Map<CardId, SeenUnit>, placement: Placement): number {
  const { card } = placement.card
  if (card.type !== 'ユニット') return 0

  const { perspective, controller } = setting
  const id = placement.card.id
  const standing = settled.get(id)
  const owner = standing?.controller ?? controller
  const bp = standing?.bp ?? card.bp
  const sp = standing?.sp ?? card.sp
  const fighter = standing === undefined ? fighterOfCard(card) : fighterOf(standing)
  const viewpoint: Viewpoint = {
    perspective,
    me: owner,
    units: [...settled.values()].filter((unit) => unit.id !== id),
  }
  const energyUsed = owner === controller ? (setting.unpaidEnergy ?? 0) : 0
  const unsupportedAdvance =
    standing !== undefined &&
    owner === controller &&
    isFrozenAt(setting, standing) &&
    advancesIntoEmptyCenter(viewpoint, standing.square, placement.square) &&
    !canFillOwnAreaWithRestOfHand(viewpoint, { card: id, energyUsed })
  const arrival: Arrival = {
    card,
    bp,
    sp,
    fighter,
    from: standing === undefined ? { card: id, energyUsed } : { unit: id, energyUsed },
    played: false,
  }

  const entering = arrivalScore(viewpoint, arrival, placement.square)
  const gain =
    standing === undefined
      ? entering + unitBasePoints(bp, sp) * NEW_UNIT_RATIO
      : entering - positionBasePoints(perspective, owner, standing.square, { card, bp, sp, fighter })
  // 元の点数が減点より低い時（倒される見込みなど）は、その値を保つ。
  const value = unsupportedAdvance ? Math.min(gain, -MOVE_COST) : gain

  settled.set(id, {
    id,
    card,
    square: placement.square,
    controller: owner,
    bp,
    sp,
    moveIcon: standing?.moveIcon ?? card.moveIcon,
    grantedKeywords: standing?.grantedKeywords ?? [],
    damage: standing?.damage ?? 0,
    released: placement.orientation === '変えない' ? (standing?.released ?? true) : placement.orientation === 'リリース',
  })
  return owner === controller ? value : -value
}

/** 射影した盤面の、2 枚のユニットがいるスクエアを入れ替えた盤面。見積もりで、入れ替えた後の脅威を判定する。 */
function swapped(perspective: DuelPerspective, first: CardId, second: CardId): DuelPerspective {
  const cards = perspective.squares.flat()
  const a = cards.find((card) => card.id === first)
  const b = cards.find((card) => card.id === second)
  if (a === undefined || b === undefined) return perspective
  return {
    ...perspective,
    squares: perspective.squares.map((square) =>
      square.map((card) => (card.id === first ? b : card.id === second ? a : card)),
    ),
  }
}

/**
 * 2 枚のユニットを入れ替える命令の点数。支配者から見た損得で返し、入れ替えた後の場所を `settled` に反映する。
 *
 * 2 枚それぞれについて、入れ替えた後のスクエアにいることの基礎点と、前のスクエアにいることの基礎点の差を、
 * そのユニットの支配者から見て出し、相手のユニットは向きを反対にする。2 枚が重ならないので、バトルは発生
 * しない（ADR-0088）。
 */
function scoreSwap(setting: ProbeSetting, settled: Map<CardId, SeenUnit>, swap: Swap): number {
  const [first, second] = swap.cards.map((card) => settled.get(card.id))
  if (first === undefined || second === undefined) return 0

  const { perspective, controller } = setting
  const after = swapped(perspective, first.id, second.id)
  let total = 0
  for (const [unit, square] of [
    [first, second.square],
    [second, first.square],
  ] as const) {
    const staying = { card: unit.card, bp: unit.bp, sp: unit.sp, fighter: fighterOf(unit) }
    const value =
      positionBasePoints(after, unit.controller, square, staying) -
      positionBasePoints(perspective, unit.controller, unit.square, staying)
    total += unit.controller === controller ? value : -value
    settled.set(unit.id, { ...unit, square })
  }
  return total
}

/** カードをゾーンへ置く命令の点数。 */
function scoreZoneMove(
  setting: ProbeSetting,
  units: ReadonlyMap<CardId, SeenUnit>,
  card: CardInZone | UnitOnSquare | SmashCard | CardInTrapZone,
  to: PlayerZone,
  remove: (id: CardId, ratio: number) => void,
): number {
  if (units.has(card.id)) {
    // スクエアから離す。手札へ戻すのは、相手がまたプレイできる分、倒すより少し劣る。
    remove(card.id, to === '手札' ? 0.8 : 1)
    return 0
  }
  if (!('zone' in card)) return 0

  switch (card.zone) {
    case 'スマッシュゾーン':
      // 自分のスマッシュが減れば、敗北から遠ざかる（総合ルール 第3部 第3章 1）。
      return to === 'スマッシュゾーン' ? 0 : SMASH_REMOVAL_POINTS
    case 'トラップゾーン':
      return 'player' in card && card.player !== setting.controller ? 300 : -200
    case '捨札':
      return to === '手札' ? CARD_GAIN : 0
    case '手札':
      return to === '手札' ? 0 : -CARD_GAIN
    case 'エネルギーゾーン':
      return to === 'エネルギーゾーン' ? 0 : -300
    case '山札':
    case 'プランゾーン':
      return to === '手札' ? CARD_GAIN : 0
    default:
      return 0
  }
}

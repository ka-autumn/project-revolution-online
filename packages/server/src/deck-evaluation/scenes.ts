import { isDeepStrictEqual } from 'node:util'
import { actionViewOf, choiceViewOf } from '@revolution/cpu'
import { applyWithAnswers, BATTLE_SPACE, legalActions, librarySize, perspectiveOf, smashesOf } from '@revolution/engine'
import type {
  CardId, CardInstance, ChoiceAnswer, DuelPerspective, DuelState, LegalAction, Player, VisibleCard, WireChoice, Zone,
} from '@revolution/engine'

export interface Step {
  readonly action: LegalAction
  readonly answers: readonly ChoiceAnswer[]
}

function cardOf({ id, card, controller, orientation, damage }: CardInstance) {
  return { id, name: card.name, controller, orientation, damage }
}

function visible(cards: readonly VisibleCard[]) {
  return cards.map((item) => item.kind === '見えている' ? cardOf(item.instance) : { orientation: item.orientation })
}

// 通常は枚数だけを載せるか省略するゾーンでも、候補や発生源になった表向きのカードは名前を添える。
function referencesOf(view: DuelPerspective, choice: WireChoice) {
  const ids = new Set<CardId>(choice.may?.targets)
  if (choice.source !== undefined) ids.add(choice.source)
  for (const candidate of choice.candidates) {
    if (candidate.kind === '見えている') ids.add(candidate.card)
    if (candidate.kind === '能力' && candidate.source !== undefined) ids.add(candidate.source)
    if (candidate.kind === 'きっかけ') {
      const { occasion } = candidate
      if (occasion.kind === '侵入') ids.add(occasion.invader.card)
      if (occasion.kind === '置かれた') ids.add(occasion.unit.card)
      if (occasion.kind === 'スマッシュ') ids.add(occasion.smasher.card)
      if (occasion.kind === '攻撃') {
        ids.add(occasion.attacker.card)
        ids.add(occasion.attacked.card)
      }
    }
  }
  const references: { id: CardId; name: string; zone: Zone }[] = []
  function include({ id, card }: CardInstance, zone: Zone) {
    if (ids.has(id)) references.push({ id, name: card.name, zone })
  }
  for (const player of ['先攻', '後攻'] as const) {
    for (const zone of ['捨札', 'スマッシュゾーン', 'リムーブゾーン', 'パートナーゾーン'] as const) {
      for (const item of view.zones[player][zone]) {
        if (item.kind === '見えている') include(item.instance, zone)
      }
    }
  }
  for (const card of view.resolveZone) include(card, 'リゾルブゾーン')
  return references
}

// 完全な盤面や CPU のデッキを受け取らない。手札は本人の分だけを記録する。
function boardOf(view: DuelPerspective, choice?: WireChoice) {
  const side = (player: Player) => {
    const zones = view.zones[player]
    return {
      hand: player === view.viewer ? visible(zones.手札) : zones.手札.length,
      library: zones.山札.length + zones.プランゾーン.length,
      energy: visible(zones.エネルギーゾーン),
      plan: visible(zones.プランゾーン),
      traps: visible(zones.トラップゾーン),
      smashes: zones.スマッシュゾーン.filter((item) => item.kind === '見えていない').length,
    }
  }
  const units = view.squares.flatMap((square, index) => square.map((unit) => {
    const effective = view.effective.find(({ card }) => card === unit.id)
    return { ...cardOf(unit), square: BATTLE_SPACE[index], bp: effective?.bp, sp: effective?.sp }
  }))
  const references = choice ? referencesOf(view, choice) : []
  return {
    viewer: view.viewer, turn: view.turn, 先攻: side('先攻'), 後攻: side('後攻'), units,
    ...(references.length ? { references } : {}),
  }
}

export function choiceOf(state: DuelState, request: WireChoice, answer: ChoiceAnswer) {
  const { choice, perspective } = choiceViewOf(state, request)
  const shown = choice.shown?.map(({ instance, candidate }) => ({ id: instance.id, name: instance.card.name, candidate }))
  return {
    board: boardOf(perspective, choice), purpose: choice.purpose, source: choice.source, may: choice.may,
    candidates: choice.candidates, mayDecline: choice.mayDecline, shown, answer,
  }
}

// 再適用の途中のログは採用しない。相手が行動した手で本人が選択する場合もある。
function advance(state: DuelState, step: Step, viewer: Player) {
  const answers: ChoiceAnswer[] = []
  const choices: ReturnType<typeof choiceOf>[] = []
  for (;;) {
    const progress = applyWithAnswers(state, step.action, answers)
    if (progress.kind === '進んだ') {
      if (answers.length !== step.answers.length) throw new Error('再生する回答が余りました')
      return { next: progress.state, choices }
    }
    const answer = step.answers[answers.length]
    const { choice, board } = progress
    if (answer === undefined || (answer === '選ばない' && !choice.mayDecline)) {
      throw new Error('再生する回答が不足または不正です')
    }
    if (choice.player === viewer) choices.push(choiceOf(board, choice, answer))
    answers.push(answer)
  }
}

function counts(state: DuelState, viewer: Player) {
  const other = viewer === '先攻' ? '後攻' : '先攻'
  return {
    smashGap: smashesOf(state, viewer).length - smashesOf(state, other).length,
    library: librarySize(state, viewer),
    opposingLibrary: librarySize(state, other),
  }
}

interface Decision {
  readonly step: number
  readonly before: DuelState
  readonly action: LegalAction | null
  readonly choices: ReturnType<typeof choiceOf>[]
  end: DuelState
  through: number
}

function sceneOf(decision: Decision, viewer: Player) {
  const { step, before, action, choices, end, through } = decision
  const start = actionViewOf(before, viewer)
  const after = perspectiveOf(end, viewer)
  return {
    step, through, board: boardOf(start.perspective),
    candidates: start.actions, action, choices,
    before: counts(before, viewer), after: counts(end, viewer),
    events: after.log.slice(before.log.length),
  }
}

interface Marker {
  readonly reason: string
  readonly step: number
  readonly before: ReturnType<typeof counts>
  readonly after: ReturnType<typeof counts>
}

export type Scene = ReturnType<typeof sceneOf> & { markers: Marker[] }

/**
 * 本人が選べた手から、次に選べる直前までをまとめる。放棄しかない区間も出来事は省かない。
 * 同じ理由では変化が最大の場面を 1 件、同点なら決着に近いほうを残す。敗因とは断定しない。
 */
export function replaySteps(initial: DuelState, steps: readonly Step[], viewer: Player) {
  let state = initial
  let current: Decision | undefined
  const selected = new Map<string, { weight: number; decision: Decision; marker: Marker }>()
  let before = counts(initial, viewer)
  for (const [index, step] of steps.entries()) {
    const number = index + 1
    const own = state.turn.priority === viewer
    const pass = step.action.kind === '優先権を放棄する'
    const actions = own || !pass ? legalActions(state) : []
    const legal = pass
      ? Object.keys(step.action).length === 1
      : actions.some((action) => isDeepStrictEqual(action, step.action))
    if (state.result || !legal) {
      throw new Error(`${number} 手目は再生時の合法手にありません`)
    }
    const { next, choices } = advance(state, step, viewer)
    if (!current || (own && actions.length > 1) || choices.length > 0) {
      current = { step: number, before: state, action: own ? step.action : null, choices, end: next, through: number }
    }
    current.end = next
    current.through = number
    const after = counts(next, viewer)
    const keep = (reason: string, weight: number) => {
      if (current && weight >= (selected.get(reason)?.weight ?? 0)) {
        selected.set(reason, { weight, decision: current, marker: { reason, step: number, before, after } })
      }
    }
    // 変化の量は 1 手ごとに測る。放棄しかない区間の長さが候補の選定に影響しないようにする。
    const gap = Math.abs(after.smashGap - before.smashGap)
    const loss = Math.max(before.library - after.library, before.opposingLibrary - after.opposingLibrary)
    if (gap > 0) keep('スマッシュ差の変化', gap)
    if (loss >= 2 || after.library === 0 || after.opposingLibrary === 0) keep('山札の減少', loss)
    if (own && pass && actions.length > 1) keep('ほかの合法手がある放棄', 1)
    if (next.result && selected.size === 0) keep('決着', 1)
    before = after
    state = next
  }
  if (!state.result) return { state, scenes: [] }
  const scenes = new Map<number, Scene>()
  for (const { decision, marker } of selected.values()) {
    const existing = scenes.get(decision.step)
    if (existing) existing.markers.push(marker)
    else scenes.set(decision.step, { ...sceneOf(decision, viewer), markers: [marker] })
  }
  return { state, scenes: [...scenes.values()].sort((a, b) => a.step - b.step) }
}

import { cardIdsOf, checkBoardInvariants, perspectiveOf, PLAYER_ZONES, shuffle, splitRandom } from '@revolution/engine'
import type { CardId, CardInstance, DuelState, Player, Random } from '@revolution/engine'
import type { Step } from '../deck-evaluation/scenes.js'
import { rememberAtChoice, rememberShuffle, replayShuffles } from './choice-shuffle.js'
import type { ChoiceShuffle } from './choice-shuffle.js'
import { librarySelection } from './library-search.js'
import type { SearchOptions } from './library-search.js'

// 完了した手では現在も追える位置だけを残す。回答を変更する手では、行動の開始時点から再現する。
type History = { step: Step; searches: SearchOptions } | { shuffles: ChoiceShuffle[] }

/** シャッフル後もログに名前が残るので、手を選ぶ前に分かっていた位置を出来事の順に更新する。 */
export function rememberPositions(
  known: Set<CardId>, viewer: Player, before: DuelState, after: DuelState, breaks: readonly DuelState[],
  history: History,
) {
  function observe(id: CardId) {
    if ('shuffles' in history) rememberAtChoice(known, history.shuffles, id)
    else known.add(id)
  }
  for (const player of ['先攻', '後攻'] as const) {
    for (const card of before.zones[player].プランゾーン) observe(card.id)
  }
  for (const card of before.zones[viewer].手札) observe(card.id)
  for (let index = before.log.length; index < after.log.length; index++) {
    const entry = after.log[index]
    if (!entry) continue
    for (const id of entry.seenBy[viewer]) observe(id)
    const { event } = entry
    // 希望でめくったカードは両者のログに残り、seenBy の対象外である。
    if (event.kind === '希望ステップでめくった') observe(event.card)
    if (event.kind !== '命令を実行した') continue
    const { instruction } = event
    if ('step' in history && instruction.kind === 'ゾーンへ置く' && instruction.from?.zone === '山札' &&
      (instruction.to === '山札' || instruction.to === '手札') &&
      instruction.card !== undefined && !known.has(instruction.card)) {
      const selected = librarySelection(before, history.step, after, viewer, instruction.card, index)
      if (selected === '本人') known.add(instruction.card)
      else history.searches.set(instruction.card, selected)
    }
    if (instruction.kind === '山札をシャッフルする') {
      if ('shuffles' in history) {
        rememberShuffle(history.shuffles, breaks, index, event.controller)
        continue
      }
      // 同じ手で続けて引いたカードも、その直前のシャッフルで位置が分からなくなっている。
      const shuffled = breaks.find((board) => board.log.length === index + 1) ?? after
      for (const card of shuffled.zones[event.controller].山札) {
        known.delete(card.id)
        history.searches.delete(card.id)
      }
    }
  }
}

export function rememberFaces(known: Set<CardId>, state: DuelState, viewer: Player) {
  const view = perspectiveOf(state, viewer)
  for (const player of ['先攻', '後攻'] as const) {
    for (const zone of PLAYER_ZONES) {
      for (const card of view.zones[player][zone]) {
        if (card.kind === '見えている') known.add(card.instance.id)
      }
    }
  }
  for (const card of [...view.squares.flat(), ...view.resolveZone]) known.add(card.id)
}

// 先に割り当てたカードが別の条件を満たす唯一の候補なら、先の割り当てをやり直す。
// 条件が重なっても同じカードを 2 枚として使わない。
function reserveCards(cards: readonly CardInstance[], options: SearchOptions) {
  const reserved = new Map<CardId, CardInstance>()
  if (options.size === 0) return { reserved, rest: cards }
  const assigned = new Map<CardId, CardId>()
  function assign(slot: CardId, tried: Set<CardId>): boolean {
    const eligible = options.get(slot)
    for (const { id } of cards) {
      if (!eligible?.has(id) || tried.has(id)) continue
      tried.add(id)
      const previous = assigned.get(id)
      if (previous === undefined || assign(previous, tried)) {
        assigned.set(id, slot)
        return true
      }
    }
    return false
  }
  for (const { id } of cards) {
    if (options.get(id)?.size === 0) throw new Error('山札からの移動と回答が対応せず、取得条件を再現できません')
    if (options.has(id) && !assign(id, new Set())) throw new Error('見えたカードと山札から選んだ条件を同時に再現できません')
  }
  const rest = cards.filter((card) => {
    const slot = assigned.get(card.id)
    if (slot === undefined) return true
    reserved.set(slot, card)
    return false
  })
  return { reserved, rest }
}

function mixCards(
  zones: DuelState['zones'][Player], own: boolean, known: ReadonlySet<CardId>, random: Random,
  options: SearchOptions,
) {
  const hand = own ? [] : zones.手札
  // 原本の並びにも、見えないカードが元々手札と山札のどちらにあったかにも依存させない。
  const unknown = [...zones.山札, ...hand].filter((card) => !known.has(card.id))
    .sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
  const { value } = shuffle(unknown, random)
  const { reserved, rest } = reserveCards(value, options)
  let index = 0
  function replace(card: CardInstance) {
    if (known.has(card.id)) return card
    const drawn = reserved.get(card.id) ?? rest[index++]
    if (!drawn) throw new Error('混ぜ直すカードが不足しています')
    // 裏向きでも向きは公開されている。枠の向きは変更しない（総合ルール 第2部 第23章 1-1）。
    return { ...drawn, orientation: card.orientation }
  }
  return { ...zones, 山札: zones.山札.map(replace), 手札: own ? zones.手札 : hand.map(replace) }
}

export function sampleHiddenCards(
  state: DuelState, viewer: Player, known: ReadonlySet<CardId>, random: Random,
  searches: SearchOptions = new Map(), shuffles: readonly ChoiceShuffle[] = [],
) {
  const second = splitRandom(random)
  let replay = { options: searches, random: splitRandom(second) }
  if (shuffles.length) {
    const opponent = viewer === '先攻' ? '後攻' : '先攻'
    const hidden = [...state.zones.先攻.山札, ...state.zones.後攻.山札, ...state.zones[opponent].手札]
    const movable = new Set(hidden.filter(({ id }) => !known.has(id)).map(({ id }) => id))
    replay = replayShuffles(shuffles, movable, searches, replay.random)
  }
  const board: DuelState = {
    ...state,
    zones: {
      先攻: mixCards(state.zones.先攻, viewer === '先攻', known, random, replay.options),
      後攻: mixCards(state.zones.後攻, viewer === '後攻', known, second, replay.options),
    },
    random: replay.random,
  }
  if (checkBoardInvariants(board, cardIdsOf(state)).length) throw new Error('混ぜ直した盤面のカードが不正です')
  return board
}

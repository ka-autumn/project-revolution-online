import { cardIdsOf, checkBoardInvariants, perspectiveOf, PLAYER_ZONES, shuffle, splitRandom } from '@revolution/engine'
import type { CardId, CardInstance, DuelState, Player, Random } from '@revolution/engine'

/** 手を選ぶ前に分かっていた位置。シャッフル後もログに名前が残るので、最後の盤面だけでは判定できない。 */
export function rememberPositions(
  known: Set<CardId>, viewer: Player, before: DuelState, after: DuelState, breaks: readonly DuelState[],
) {
  for (const player of ['先攻', '後攻'] as const) {
    for (const card of before.zones[player].プランゾーン) known.add(card.id)
  }
  for (const card of before.zones[viewer].手札) known.add(card.id)
  for (let index = before.log.length; index < after.log.length; index++) {
    const entry = after.log[index]
    if (!entry) continue
    for (const id of entry.seenBy[viewer]) known.add(id)
    const { event } = entry
    // 希望でめくったカードは両者のログに残り、seenBy の対象外である。
    if (event.kind === '希望ステップでめくった') known.add(event.card)
    if (event.kind === '命令を実行した' && event.instruction.kind === '山札をシャッフルする') {
      // 同じ手で続けて引いたカードも、その直前のシャッフルで位置が分からなくなっている。
      const shuffled = breaks.find((board) => board.log.length === index + 1) ?? after
      for (const card of shuffled.zones[event.controller].山札) known.delete(card.id)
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

function mixCards(
  zones: DuelState['zones'][Player], own: boolean, known: ReadonlySet<CardId>, random: Random,
) {
  const hand = own ? [] : zones.手札
  // 原本の並びにも、見えないカードが元々手札と山札のどちらにあったかにも依存させない。
  const unknown = [...zones.山札, ...hand].filter((card) => !known.has(card.id))
    .sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
  const { value } = shuffle(unknown, random)
  let index = 0
  function replace(card: CardInstance) {
    if (known.has(card.id)) return card
    const drawn = value[index++]
    if (!drawn) throw new Error('混ぜ直すカードが不足しています')
    // 裏向きでも向きは公開されている。枠の向きは変更しない（総合ルール 第2部 第23章 1-1）。
    return { ...drawn, orientation: card.orientation }
  }
  return { ...zones, 山札: zones.山札.map(replace), 手札: own ? zones.手札 : hand.map(replace) }
}

export function sampleHiddenCards(state: DuelState, viewer: Player, known: ReadonlySet<CardId>, random: Random) {
  const second = splitRandom(random)
  const board: DuelState = {
    ...state,
    zones: {
      先攻: mixCards(state.zones.先攻, viewer === '先攻', known, random),
      後攻: mixCards(state.zones.後攻, viewer === '後攻', known, second),
    },
    random: splitRandom(second),
  }
  if (checkBoardInvariants(board, cardIdsOf(state)).length) throw new Error('混ぜ直した盤面のカードが不正です')
  return board
}

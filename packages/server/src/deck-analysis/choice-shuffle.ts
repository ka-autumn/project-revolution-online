import { shuffle, splitRandom } from '@revolution/engine'
import type { CardId, DuelState, Player, Random } from '@revolution/engine'
import type { SearchOptions } from './library-search.js'

/** 回答より前のシャッフル。見えたカードを再現するために、混ぜる前後の位置を対応付ける。 */
export interface ChoiceShuffle {
  readonly input: readonly CardId[]
  readonly output: readonly CardId[]
  readonly observed: Set<CardId>
}

export function rememberShuffle(
  shuffles: ChoiceShuffle[], breaks: readonly DuelState[], index: number, player: Player,
) {
  const next = breaks.findIndex((board) => board.log.length === index + 1)
  const before = breaks[next - 1]?.zones[player]
  const after = breaks[next]?.zones[player]
  if (!before || !after) throw new Error('回答前のシャッフルの直前と直後を取得できません')
  shuffles.push({
    input: [...before.プランゾーン, ...before.山札].map(({ id }) => id),
    output: after.山札.map(({ id }) => id),
    observed: new Set(),
  })
}

// 見えたのがシャッフルの後なら、混ぜた後の位置にだけ条件を付ける。手の開始時の位置は固定しない。
export function rememberAtChoice(known: Set<CardId>, shuffles: readonly ChoiceShuffle[], id: CardId) {
  for (let i = shuffles.length - 1; i >= 0; i--) {
    const shuffle = shuffles[i]
    if (shuffle?.output.includes(id)) {
      shuffle.observed.add(id)
      return
    }
  }
  known.add(id)
}

// 同じ行動を最初から適用し直すため、試行の乱数で各位置がどこへ動くかを先に求める。
// 複数回混ぜる場合も、手の最初にどこにあったカードが見えた位置へ来るかをたどる。
function optionsFor(
  shuffles: readonly ChoiceShuffle[], movable: ReadonlySet<CardId>, searches: SearchOptions, random: Random,
) {
  const slots = new Map<CardId, CardId>()
  const options = new Map(searches)
  let current = random
  for (const { input, output, observed } of shuffles) {
    const mixed = shuffle(input.map((id) => slots.get(id) ?? id), current)
    current = mixed.random
    for (const [index, id] of output.entries()) {
      const slot = mixed.value[index]
      if (slot === undefined) throw new Error('回答前のシャッフルで山札の枚数が一致しません')
      slots.set(id, slot)
      if (!observed.has(id)) continue
      if (!movable.has(slot) || !movable.has(id)) {
        if (slot !== id) return undefined
        continue
      }
      const eligible = options.get(slot)
      if (eligible && !eligible.has(id)) return undefined
      options.set(slot, new Set([id]))
    }
  }
  return options
}

export function replayShuffles(
  shuffles: readonly ChoiceShuffle[], movable: ReadonlySet<CardId>, searches: SearchOptions, random: Random,
) {
  // 表向きだったプランなど、手の開始時に動かせないカードと衝突したら、別の乱数列を試す。
  let trial = random
  for (let attempt = 0; attempt < 1024; attempt++) {
    const options = optionsFor(shuffles, movable, searches, trial)
    if (options) return { options, random: trial }
    trial = splitRandom(trial)
  }
  throw new Error('回答前のシャッフルと本人が見たカードを同時に再現できません')
}

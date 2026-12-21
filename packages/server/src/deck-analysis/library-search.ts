import { isDeepStrictEqual } from 'node:util'
import { applyWithAnswers, perspectiveOf, toWire } from '@revolution/engine'
import type { CardId, CardInstance, DuelState, Player, WireChoice } from '@revolution/engine'
import type { Step } from '../deck-evaluation/scenes.js'

// キーは原本でカードが移った先をたどる識別子。値は同じ条件でそこへ移せるカードの集合。
export type SearchOptions = Map<CardId, ReadonlySet<CardId>>

// 相手の元の手札には、山札にあれば選べたカードも含まれる。選択前の位置を入れ替えて
// 同じ効果に候補を判定させる。名前などの条件をカードごとにここで定義し直さない。
function exchange(before: DuelState, player: Player, selected: CardId, other: CardId) {
  const zones = before.zones[player]
  const hidden = [...zones.山札, ...zones.手札]
  const from = hidden.find(({ id }) => id === selected)
  const to = hidden.find(({ id }) => id === other)
  if (!from || !to) return undefined
  const swap = (card: CardInstance) => card.id === selected ? to : card.id === other ? from : card
  const changed = { ...zones, 山札: zones.山札.map(swap), 手札: zones.手札.map(swap) }
  return { ...before, zones: { ...before.zones, [player]: changed } }
}

/** 山札の一覧は並びを示さない。実際に選んで動かしたカードについてだけ、回答時の条件を取得する。 */
export function librarySelection(
  before: DuelState, step: Step, after: DuelState, viewer: Player, selected: CardId, moveAt: number,
) {
  for (const [index, answer] of step.answers.entries()) {
    if (answer === '選ばない') continue
    const progress = applyWithAnswers(before, step.action, step.answers.slice(0, index))
    if (progress.kind !== '選んでほしい' || progress.board.log.length >= moveAt) break
    const { choice, board } = progress
    const picked = choice.candidates[answer]
    if (choice.purpose !== '山札から選ぶ' || picked?.kind !== '見えている' || picked.card !== selected) continue
    if (choice.player === viewer) return '本人'
    const zones = board.zones[choice.player]
    const expected = toWire(perspectiveOf(after, viewer))
    const eligible = new Set<CardId>([selected])
    // 候補に含まれても、選んだ後の条件で移動しない場合がある。本人に見える結果まで照合する。
    function check(state: DuelState, request: WireChoice, id: CardId) {
      const candidate = request.candidates.findIndex((item) => item.kind === '見えている' && item.card === id)
      if (candidate < 0 || id === selected) return
      const answers = [...step.answers]
      answers[index] = candidate
      const result = applyWithAnswers(state, step.action, answers)
      if (result.kind !== '進んだ') return
      const moved = result.state.log[moveAt]?.event
      if (moved?.kind !== '命令を実行した' || moved.instruction.kind !== 'ゾーンへ置く' || moved.instruction.card !== id) return
      if (isDeepStrictEqual(toWire(perspectiveOf(result.state, viewer)), expected)) eligible.add(id)
    }
    // 表向きのプランからの移動は公開される。裏向きの山札から選んだ場合の候補には含めない。
    for (const { id } of zones.山札) check(before, choice, id)
    for (const { id } of zones.手札) {
      const state = exchange(before, choice.player, selected, id)
      if (!state) continue
      const other = applyWithAnswers(state, step.action, step.answers.slice(0, index))
      if (other.kind === '選んでほしい' && other.choice.player === choice.player && other.choice.purpose === choice.purpose) {
        check(state, other.choice, id)
      }
    }
    return eligible
  }
  // 回答と対応付けられない移動は、位置が公開されるかシャッフルされるまで候補を保証できない。
  return new Set<CardId>()
}

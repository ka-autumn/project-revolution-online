import { boardView } from './view-model.js'
import type { CardView } from './view-model.js'
import { emptyBoard, instance, unitFace, withZone } from './test-support.js'

/** 重なる層の部品のテストで使う、架空のカード。捨札に置いた形で表向きの `CardView` にする。 */
export function faceUpCards(...names: readonly string[]): (CardView & { readonly kind: '表' })[] {
  const board = withZone(
    emptyBoard('先攻'),
    '先攻',
    '捨札',
    names.map((name, at) => ({ kind: '見えている' as const, instance: instance(`card-${at + 1}`, '先攻', { card: unitFace(name) }) })),
  )
  const zone = boardView(board).own.zones.find((each) => each.zone === '捨札')

  return (zone?.cards ?? []).filter((card): card is CardView & { readonly kind: '表' } => card.kind === '表')
}

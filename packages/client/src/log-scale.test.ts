import { describe, expect, it } from 'vitest'
import type { WirePerspective } from '@revolution/engine'

import { effectBegun, effectChose, unitDamaged } from './act-test-support.js'
import { emptyBoard, instance, unitFace } from './test-support.js'
import { logLines } from './view-model.js'

/*
 * 長い対戦の操作ログ（ADR-0080）。描き直すたびと、演出の時刻が進むたびに組み立て直すので、ログの件数に比例する程度の
 * 手間で済むことを、件数を増やした時の伸び方で確認する。時間そのものは端末で違うので、比で確認する。
 */

const ENEMY = instance('敵', '後攻', { card: unitFace('テスト・敵', { bp: 3000, sp: 1000 }), trackingId: 21 })

/** 1 体を選んで与えるダメージの解決が `count` 回続いた盤面。1 回につき、ログは 4 件ずつ伸びる。 */
function longDuel(count: number): WirePerspective {
  const empty = emptyBoard('先攻')
  let board: WirePerspective = { ...empty, squares: empty.squares.map((cards, at) => (at === 7 ? [ENEMY] : cards)) }
  for (let each = 0; each < count; each += 1) {
    board = effectBegun(board, '先攻', undefined, 'プレイ')
    board = effectChose(board, '先攻', { card: ENEMY.id })
    board = unitDamaged(board, '先攻', ENEMY.id, 0)
    board = effectChose(board, '先攻', { areaRow: 2 })
  }
  return board
}

/** 組み立てる時間。ほかの処理に割り込まれた分を除くため、何度か組み立てた中で最も短いものを取る。 */
const timed = (board: WirePerspective): number => {
  logLines(board)
  return Math.min(
    ...[0, 1, 2, 3, 4].map(() => {
      const started = performance.now()
      logLines(board)
      return performance.now() - started
    }),
  )
}

describe('長い対戦の操作ログ', () => {
  it('ログが 4 倍になっても、組み立てる時間は 8 倍を超えない', () => {
    // 2,000 件と 8,000 件。件数の 2 乗で増えると 16 倍になる。
    const ratio = timed(longDuel(2000)) / timed(longDuel(500))
    expect(ratio, `${ratio.toFixed(1)} 倍`).toBeLessThan(8)
  })
})

import { describe, expect, it } from 'vitest'
import type { WirePerspective } from '@revolution/engine'

import { effectBegun, effectChose, unitDamaged } from './act-test-support.js'
import { emptyBoard, instance, unitFace } from './test-support.js'
import { logLines } from './view-model.js'

/*
 * 長い対戦の操作ログ（ADR-0080）。描き直すたびと、演出の時刻が進むたびに組み立て直すので、ログの件数に比例する程度の
 * 手間で済むことを確認する。時間は端末や測る順番で揺れるので測らず、ログの何件目かを取得した回数と、`Map`・`Set` から
 * 取得した回数を記録する（行と行の対応は `Map`・`Set` から取得するので、ログ全体を行ごとにたどると、こちらが増える）。件数を
 * 4 倍にした時、件数に比例すれば回数も約 4 倍、件数の 2 乗で増えれば約 16 倍になる。
 */

const enemy = (at: number) => instance(`敵${at}`, '後攻', { card: unitFace(`テスト・敵${at}`, { bp: 3000, sp: 1000 }), trackingId: 100 + at })

/** 敵が `count` 体、敵エリア・中にいる盤面。 */
function withEnemies(count: number): WirePerspective {
  const empty = emptyBoard('先攻')
  const enemies = Array.from({ length: count }, (_, at) => enemy(at))
  return { ...empty, squares: empty.squares.map((cards, at) => (at === 7 ? enemies : cards)) }
}

/** 1 体を選んで与えるダメージの解決が `count` 回続いた盤面。1 回につき、ログは 4 件ずつ伸びる。 */
function manyResolutions(count: number): WirePerspective {
  let board = withEnemies(1)
  const [target] = board.squares[7]!
  for (let each = 0; each < count; each += 1) {
    board = effectBegun(board, '先攻', undefined, 'プレイ')
    board = effectChose(board, '先攻', { card: target!.id })
    board = unitDamaged(board, '先攻', target!.id, 0)
    board = effectChose(board, '先攻', { areaRow: 2 })
  }
  return board
}

/** 1 回の解決で、選ばずに `count` 体へダメージを与えた盤面（まとめて対象になる効果）。 */
function oneLongResolution(count: number): WirePerspective {
  const before = withEnemies(count)
  let board = effectBegun(before, '先攻', undefined, 'プレイ')
  for (const unit of before.squares[7]!) board = unitDamaged(board, '先攻', unit.id, 500)
  return board
}

/** `logLines` が、ログの何件目かと、`Map`・`Set` から取得した回数。 */
function readsOf(board: WirePerspective): number {
  let reads = 0
  const log = new Proxy(board.log, {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads += 1
      return Reflect.get(target, key, receiver)
    },
  })
  const originals = { mapGet: Map.prototype.get, mapHas: Map.prototype.has, setHas: Set.prototype.has }
  Map.prototype.get = function (this: Map<unknown, unknown>, key: unknown) {
    reads += 1
    return originals.mapGet.call(this, key)
  }
  Map.prototype.has = function (this: Map<unknown, unknown>, key: unknown) {
    reads += 1
    return originals.mapHas.call(this, key)
  }
  Set.prototype.has = function (this: Set<unknown>, value: unknown) {
    reads += 1
    return originals.setHas.call(this, value)
  }
  try {
    logLines({ ...board, log })
  } finally {
    Map.prototype.get = originals.mapGet
    Map.prototype.has = originals.mapHas
    Set.prototype.has = originals.setHas
  }
  return reads
}

describe('長い対戦の操作ログ', () => {
  it('解決の回数が 4 倍になっても、ログと対応表から取得する回数は 6 倍を超えない', () => {
    const ratio = readsOf(manyResolutions(400)) / readsOf(manyResolutions(100))
    expect(ratio, `${ratio.toFixed(1)} 倍`).toBeLessThan(6)
  })

  it('1 回の解決の命令が 4 倍になっても、ログと対応表から取得する回数は 6 倍を超えない', () => {
    const ratio = readsOf(oneLongResolution(400)) / readsOf(oneLongResolution(100))
    expect(ratio, `${ratio.toFixed(1)} 倍`).toBeLessThan(6)
  })
})

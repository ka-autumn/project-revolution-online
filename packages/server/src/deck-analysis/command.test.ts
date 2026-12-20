import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tally } from '../deck-evaluation/summary.js'
import { parseCommand } from './command.js'
import { renderReport, serializeFindings } from './report.js'
import type { Finding } from './report.js'

describe('材料と提案のコマンド', () => {
  it('評価フォルダと原本を直接指定した場合に同じ試合を使う', () => {
    const fromFolder = parseCommand(['bundle', '--evaluation', '1 回目'])
    const replay = resolve('1 回目', 'replays.jsonl')
    expect(fromFolder).toEqual(parseCommand(['bundle', '--replay', replay]))
    expect(() => parseCommand(['bundle', '--replay', replay, '--evaluation', '1 回目'])).toThrow('一つ')
    expect(() => parseCommand(['bundle'])).toThrow('一つ')
    expect(() => parseCommand(['bundle', '--evaluation', 'x', '--candidates='])).toThrow()
  })

  it('既定で 100 シード、範囲の指定もできる。束と提案はどちらも必要', () => {
    const args = ['verify', '--bundle', '束', '--proposals', '案.json']
    expect(parseCommand(args)).toMatchObject({ range: [1, 100], trials: 100 })
    expect(parseCommand([...args, '--seeds', '0..2'])).toMatchObject({ range: [0, 2] })
    expect(parseCommand([...args, '--trials', '12'])).toMatchObject({ range: [1, 100], trials: 12 })
    for (const invalid of ['0', '-1', '1.25', ' ', '4294967296']) {
      expect(() => parseCommand([...args, '--trials', invalid])).toThrow('trials')
    }
    expect(() => parseCommand([...args, '--seeds', '2..0'])).toThrow('seeds')
    expect(() => parseCommand(['verify', '--bundle', '束'])).toThrow('proposals')
    expect(() => parseCommand([...args, '--candidates', '別の候補.json'])).toThrow()
  })

  it('Markdown では提案の理由と除外理由を文章として表示し、結果 JSON に原本を含めない', () => {
    const win = tally([{ outcome: '勝ち', first: 0, winner: 0, defeats: [], actions: 2 }])
    const findings: Finding[] = [{
      review: {
        kind: 'deck',
        proposal: { kind: 'deck', out: ['a'], in: ['b'], reason: '候補\n## 改行|[リンク](URL)', evidence_scene_ids: [] },
        after: { id: '内部のデッキ', name: '内部の名前', cards: ['非公開の並び'] },
      },
      comparisons: [{ opponent: '青|空', before: tally([]), after: win, reversals: { won: 1, lost: 2 } }],
    }, { review: { kind: '除外', reason: '<img src="外部"> は未知のキー' }, comparisons: [] }]
    const report = renderReport(findings)
    expect(report).not.toMatch(/\n## 改行|<img|\[リンク\]|青\|空/u)
    expect(report).toContain('100.0%（20.7%〜100.0%）')
    expect(report).toContain('— 0勝0敗 / 0回')
    expect(report).toContain('1 / 2')
    expect(report).toContain('未知のキー')
    expect(serializeFindings(findings)).not.toMatch(/内部|非公開/u)
    expect(renderReport([])).toContain('提案はありません')
  })
})

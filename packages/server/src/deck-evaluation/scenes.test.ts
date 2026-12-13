import { describe, expect, it } from 'vitest'
import { defineUnit, emptyDuelState, instantiate } from '@revolution/engine'
import type { DuelState, Player } from '@revolution/engine'
import { replaySteps } from './scenes.js'
import type { Step } from './scenes.js'

function card(name: string, owner: Player) {
  return instantiate({ id: name, owner, card: defineUnit({ name, level: 1, bp: 1000, sp: 1000 }) })
}

function lastPlan(): DuelState {
  const state = emptyDuelState()
  return {
    ...state,
    turn: { ...state.turn, phase: 'メインフェイズ', priority: '先攻', passedBy: '後攻' },
    zones: {
      先攻: {
        ...state.zones.先攻, 手札: [card('先攻だけの手札', '先攻')],
        プランゾーン: [card('公開のプラン', '先攻')],
        エネルギーゾーン: [card('支払い候補A', '先攻'), card('支払い候補B', '先攻')],
      },
      後攻: {
        ...state.zones.後攻, 手札: [card('後攻だけの手札', '後攻')],
        山札: [card('未公開の山札', '後攻')], トラップゾーン: [card('伏せたトラップ', '後攻')],
      },
    },
  }
}

const plan: Step = { action: { kind: 'プランする' }, answers: [1] }
const pass: Step = { action: { kind: '優先権を放棄する' }, answers: [] }

describe('確定した行動と回答を本人の視点で再生する', () => {
  // 総合ルール 第2部 第21章 3-1、第3部 第8章 2-3、第3部 第3章 2
  it('最後のプラン 1 枚も山札に含める。コストを選び直す処理で出来事を重複記録しない', () => {
    const { state, scenes } = replaySteps(lastPlan(), [plan], '先攻')
    expect(state.result).toMatchObject({ kind: '勝利', winner: '後攻' })
    expect(scenes).toHaveLength(1)
    const [scene] = scenes
    expect(scene?.board.先攻.library).toBe(1)
    expect(scene?.markers).toMatchObject([{ step: 1, reason: '山札の減少', before: { library: 1 }, after: { library: 0 } }])
    expect(scene?.choices[0]?.candidates).toHaveLength(2)
    expect(scene?.choices[0]?.answer).toBe(1)
    expect(scene?.events.filter(({ event }) => event.kind === 'コストを支払った')).toHaveLength(1)
    expect(scene?.events.filter(({ event }) => event.kind === '決着した')).toHaveLength(1)
  })

  // 総合ルール 第2部 第21章 2-2、第2部 第21章 4-3、第2部 第21章 9-3、第2部 第23章 2-1
  it('相手の手札や伏せたカード、未来の山札、相手の選択候補を含めない', () => {
    const { scenes } = replaySteps(lastPlan(), [plan], '先攻')
    expect(JSON.stringify(scenes)).toContain('先攻だけの手札')
    expect(JSON.stringify(scenes)).not.toMatch(/後攻だけの手札|未公開の山札|伏せたトラップ|random|seenBy/u)
    const { scenes: other } = replaySteps(lastPlan(), [plan], '後攻')
    expect(JSON.stringify(other)).not.toMatch(/先攻だけの手札|未公開の山札/u)
    expect(other[0]).toMatchObject({ candidates: [], action: null, choices: [] })
  })

  // 総合ルール 第3部 第4章 4、第3部 第10章 3・4、第3部 第6章 1-1
  it('選べる手がある放棄に、次のドローでの決着までの出来事を対応させる', () => {
    // メインの最後 1 手、スマッシュ 2 手、リカバリー 4 手、次のリリース 2 手。
    const steps = Array.from({ length: 9 }, () => pass)
    const { scenes } = replaySteps(lastPlan(), steps, '先攻')
    expect(scenes).toHaveLength(1)
    expect(scenes[0]?.markers.map(({ reason }) => reason)).toContain('ほかの合法手がある放棄')
    expect(scenes[0]?.through).toBe(9)
    expect(scenes[0]?.events.some(({ event }) => event.kind === '決着した')).toBe(true)
  })

  it('回答の不足・余りと、盤面にない手を拒否する', () => {
    expect(() => replaySteps(lastPlan(), [{ ...plan, answers: [] }], '先攻')).toThrow('回答')
    expect(() => replaySteps(lastPlan(), [{ ...plan, answers: [0, 1] }], '先攻')).toThrow('余り')
    expect(() => replaySteps(lastPlan(), [{ action: { kind: 'スマッシュする', unit: 'なし' }, answers: [] }], '先攻')).toThrow('合法手')
  })
})

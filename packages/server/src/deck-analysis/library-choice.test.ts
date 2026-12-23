import { describe, expect, it } from 'vitest'
import {
  applyWithAnswers, chooseAtMostOne, chooseAtMostOneFromLibrary, defineUnit, drawCards, placeInZone, readLibrary,
  shuffleLibrary, triggeredAbility,
} from '@revolution/engine'
import type { DuelState } from '@revolution/engine'
import type { CardSupply } from '../deck.js'
import { analyze } from '../deck-evaluation/duel.js'
import type { Match } from '../deck-evaluation/input.js'
import type { Step } from '../deck-evaluation/scenes.js'
import { restoreBranch, sampleBranch } from './branch.js'
import type { Branch } from './branch.js'
import { buildBundle } from './bundle.js'
import { playPair } from './trials.js'

type Effect = '山札の上' | '上に置いてシャッフル' | '名前を指定' | '複数の候補' | '選んだ後に判定' | '元の手札にも候補' |
  '引いてから選ぶ' | '2回混ぜて選ぶ' | '回答なしで移動'

// CPU 同士の対戦で山札を操作し、実際に分析用の束に含まれる判断から再開する。
function decisionAfter(effect: Effect) {
  const pool = Object.fromEntries(Array.from({ length: 60 }, (_, index) => [
    `unit${index}`, defineUnit({
      name: `unit${index}`, level: 1, colors: ['緑'], bp: 2000, sp: 7000, moveIcon: ['上'],
      abilities: [triggeredAbility('登場した時', function* (duel) {
        if (effect === '回答なしで移動') {
          // 選択の回答と対応付けられない効果でも、不確かな配置で比較を開始しない。
          const found = (yield* readLibrary()).find(({ card }) => card.name === 'unit8')
          if (found) yield* placeInZone(found, '手札に加える')
          yield* shuffleLibrary()
          return
        }
        if (effect === '引いてから選ぶ' || effect === '2回混ぜて選ぶ') {
          if (duel.controller !== '後攻') return
          if (effect === '2回混ぜて選ぶ') {
            yield* shuffleLibrary()
            yield* drawCards(duel.controller, 1)
            yield* chooseAtMostOne(duel.allies())
          }
          yield* shuffleLibrary()
          yield* drawCards(duel.controller, 2)
          yield* chooseAtMostOne(duel.allies())
          return
        }
        const onTop = effect === '山札の上' || effect === '上に置いてシャッフル'
        const found = yield* chooseAtMostOneFromLibrary(({ card }) =>
          onTop || card.name === 'unit8' || (effect === '元の手札にも候補' && card.name === 'unit7') ||
          ((effect === '複数の候補' || effect === '選んだ後に判定') && card.name === 'unit9'))
        if (found && (effect !== '選んだ後に判定' || found.card.name === 'unit8')) {
          yield* placeInZone(found, onTop ? '山札の1番上に裏向きで置く' : '手札に加える')
        }
        if (effect !== '山札の上') yield* shuffleLibrary()
      })],
    }),
  ]))
  const supply: CardSupply = { pool, presets: [], restrictions: [] }
  const deck = { name: '例', id: 'a', cards: Object.keys(pool) }
  const match: Match = {
    version: { code: '公開', supply: null }, seed: 2, seat: 0, random: '用途別',
    maxActions: 2000, maxAnswers: 256, timeoutMs: 30000, cpus: ['scored', 'scored'],
    decks: [deck, { ...deck, id: 'b' }], variant: '元', restriction: null,
  }
  const steps: Step[] = []
  const result = analyze(supply, match, (step) => steps.push(step))
  const { decisions } = buildBundle(supply, [{ id: 'M000001', ...result, match }])
  const responding = effect === '引いてから選ぶ' || effect === '2回混ぜて選ぶ'
  // シード 2 では後攻の最初の登場時の回答は 30 手目、次に手を選ぶのは 32 手目。
  const focus = decisions.find(({ location }) => responding
    ? location.step === 30 && location.choice === (effect === '2回混ぜて選ぶ' ? 1 : 0)
    : location.step === 32 && location.choice === undefined)
  if (!focus) throw new Error(`${effect}の後に比較する場面がありません`)
  const { location, scene } = focus
  const alternative = scene.candidates.findIndex((candidate) => candidate !== scene.selected)
  return restoreBranch(supply, { match, steps: steps.slice(0, location.step), location, alternative })
}

function samples(branch: Branch) {
  return Array.from({ length: 100 }, (_, i) => sampleBranch(branch, i + 1))
}

function beforeAnswer(branch: Branch, state: DuelState) {
  const { action, answers } = branch.original
  const progress = applyWithAnswers(state, action, answers.slice(0, -1))
  if (progress.kind === '進んだ') throw new Error('回答がありません')
  return progress.board.zones[branch.viewer]
}

// 総合ルール 第2部 第21章 1-5-a・2-2・3-5・4-3、第4部 第8章 2-2、ADR-0042
describe('山札を操作した後の判断までに分かっていたこと', () => {
  it('自分で山札の上に置いたカードは維持し、一覧で見ただけのカードの順は固定しない', () => {
    const branch = decisionAfter('山札の上')
    const top = branch.state.zones[branch.viewer].山札[0]?.id
    const libraries = samples(branch).map(({ zones }) => zones[branch.viewer].山札)
    expect(top).toBe('後攻-59')
    expect(libraries.filter((cards) => cards[0]?.id === top)).toHaveLength(100)
    expect(new Set(libraries.map((cards) => cards.slice(1).map(({ id }) => id).join(','))).size).toBe(100)
  })

  it('自分で位置を指定しても、その後にシャッフルした山札の上は固定しない', () => {
    const branch = decisionAfter('上に置いてシャッフル')
    expect(new Set(samples(branch).map(({ zones }) => zones[branch.viewer].山札[0]?.id)).size).toBeGreaterThan(1)
  })

  it.each(['名前を指定', '選んだ後に判定'] as const)('手札に移せた相手のカードだけを維持する（%s）', (effect) => {
    const branch = decisionAfter(effect)
    expect(branch.state.zones.先攻.手札.some(({ card }) => card.name === 'unit8')).toBe(true)
    const hands = samples(branch).map(({ zones }) => zones.先攻.手札.map(({ card }) => card.name))
    expect(hands.filter((hand) => hand.includes('unit8'))).toHaveLength(100)
    expect(new Set(hands.map((hand) => hand.join(','))).size).toBeGreaterThan(1)
  })

  it.each(['複数の候補', '元の手札にも候補'] as const)('非公開の選択を固定せず、条件に合う両方を試せる（%s）', (effect) => {
    const branch = decisionAfter(effect)
    const other = effect === '複数の候補' ? 'unit9' : 'unit7'
    const names = samples(branch).map(({ zones }) => zones.先攻.手札
      .map(({ card }) => card.name).filter((name) => ['unit8', other].includes(name)))
    expect(names.every((hand) => hand.length >= 1)).toBe(true)
    expect(names).toContainEqual(['unit8'])
    expect(names).toContainEqual([other])
  })

  it('相手の取得条件を特定できない場合は理由を示し、勝率に含めない', () => {
    const branch = decisionAfter('回答なしで移動')
    expect(() => playPair(branch, 1)).toThrow('取得条件を再現できません')
  })

  it.each(['引いてから選ぶ', '2回混ぜて選ぶ'] as const)('引いたカードを維持し、山札の残りと乱数列は試行ごとに異なる（%s）', (effect) => {
    const branch = decisionAfter(effect)
    const expected = beforeAnswer(branch, branch.state)
    const trials = samples(branch)
    const atChoice = trials.map((state) => beforeAnswer(branch, state))
    expect(expected.手札.length - branch.state.zones[branch.viewer].手札.length).toBe(effect === '引いてから選ぶ' ? 2 : 3)
    const hand = expected.手札.map(({ id }) => id)
    for (const zones of atChoice) expect(zones.手札.map(({ id }) => id)).toEqual(hand)
    expect(new Set(atChoice.map(({ 山札 }) => 山札.map(({ id }) => id).join(','))).size).toBe(100)
    expect(new Set(trials.map(({ random }) => random.state)).size).toBe(100)
    expect(playPair(branch, 13)).toEqual(playPair(branch, 13))
  })
})

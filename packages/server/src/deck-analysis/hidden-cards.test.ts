import { describe, expect, it } from 'vitest'
import { cardIdsOf, defineUnit, emptyDuelState, instantiate, perspectiveOf, randomFromSeed, shuffle } from '@revolution/engine'
import type { DuelState, Player, RecordedEvent } from '@revolution/engine'
import { rememberFaces, rememberPositions, sampleHiddenCards } from './hidden-cards.js'

function cards(owner: Player, ids: string) {
  return [...ids].map((id) => instantiate({
    id, owner, card: defineUnit({ name: id, level: 2, sp: 1000, bp: 2000 }),
  }))
}

function boardOf(library: string, opposing: string, hand: string): DuelState {
  const initial = emptyDuelState()
  return {
    ...initial,
    zones: {
      先攻: { ...initial.zones.先攻, 山札: cards('先攻', library), 手札: cards('先攻', 'E'), プランゾーン: cards('先攻', 'F') },
      後攻: { ...initial.zones.後攻, 山札: cards('後攻', opposing), 手札: cards('後攻', hand), トラップゾーン: cards('後攻', 'g') },
    },
  }
}

// 総合ルール 第2部 第21章 2-2・3-1・4-3・9-3、第2部 第23章 1-1・2-1
describe('本人から見えない山札と相手の手札を混ぜ直す', () => {
  it('元の並びと相手の手札の内訳が異なっても、同じ乱数なら同じ続きを開始できる', () => {
    const first = boardOf('ABCD', 'abcd', 'ef')
    const other = boardOf('DCBA', 'ecaf', 'bd')
    const known = new Set<string>()
    rememberFaces(known, first, '先攻')
    const draw = (state: DuelState) => sampleHiddenCards(state, '先攻', known, randomFromSeed(12))
    expect(draw(first)).toEqual(draw(other))
    expect(known.has('F')).toBe(true)
    expect(known.has('g')).toBe(false)
    expect(first.zones.後攻.手札.map(({ id }) => id)).toEqual(['e', 'f'])
  })

  it('試行ごとに両方の山札と相手の手札の中身が変化し、本人の視点・既知の位置・カードの総数は一致する', () => {
    const state = boardOf('ABCD', 'abcd', 'ef')
    const known = new Set(['A', 'd', 'e'])
    const trials = Array.from({ length: 20 }, (_, index) => sampleHiddenCards(state, '先攻', known, randomFromSeed(index)))
    for (const sampled of trials) {
      expect(perspectiveOf(sampled, '先攻')).toEqual(perspectiveOf(state, '先攻'))
      expect(cardIdsOf(sampled)).toEqual(cardIdsOf(state))
      expect(sampled.zones.先攻.山札[0]?.id).toBe('A')
      expect(sampled.zones.後攻.山札[3]?.id).toBe('d')
      expect(sampled.zones.後攻.手札[0]?.id).toBe('e')
    }
    expect(new Set(trials.map(({ zones }) => zones.先攻.山札[1]?.id)).size).toBeGreaterThan(1)
    expect(new Set(trials.map(({ zones }) => zones.後攻.山札[0]?.id)).size).toBeGreaterThan(1)
    expect(new Set(trials.map(({ zones }) => zones.後攻.手札[1]?.id)).size).toBeGreaterThan(1)
    expect(new Set(trials.map(({ random }) => random.state)).size).toBe(20)
  })

  it('相手が探した2枚の候補が重なるときも、別々のカードを条件に合う位置へ置く', () => {
    const state = boardOf('ABCD', 'abcd', 'ef')
    const options = new Map([['e', new Set(['e', 'f'])], ['f', new Set(['f'])]])
    for (let seed = 1; seed <= 20; seed++) {
      const mixed = sampleHiddenCards(state, '先攻', new Set(), randomFromSeed(seed), options)
      expect(mixed.zones.後攻.手札.map(({ id }) => id)).toEqual(['e', 'f'])
      expect(cardIdsOf(mixed)).toEqual(cardIdsOf(state))
    }
    options.set('e', new Set(['f']))
    expect(() => sampleHiddenCards(state, '先攻', new Set(), randomFromSeed(1), options)).toThrow('同時に再現できません')
  })

  // 総合ルール 第2部 第21章 3-5、ADR-0042
  it('公開中のプランを混ぜて引いた場合も、行動前の位置と引いた順番を両立する', () => {
    const state = boardOf('ABCD', 'abcd', 'ef')
    const mixed = { input: [...'FABCD'], output: [...'FBACD'], observed: new Set(['F', 'B']) }
    const rest = new Set<string>()
    for (let seed = 1; seed <= 20; seed++) {
      const trial = sampleHiddenCards(state, '先攻', new Set(['A']), randomFromSeed(seed), new Map(), [mixed])
      const { プランゾーン, 山札 } = trial.zones.先攻
      expect(プランゾーン[0]?.id).toBe('F')
      expect(山札[0]?.id).toBe('A')
      const after = shuffle([...プランゾーン, ...山札], trial.random).value.map(({ id }) => id)
      expect(after.slice(0, 2)).toEqual(['F', 'B'])
      rest.add(after.slice(2).join(','))
    }
    expect(rest.size).toBeGreaterThan(1)
  })

  // 総合ルール 第2部 第21章 3-5、第3部 第19章 1、ADR-0041・ADR-0042
  it('見た相手の手札を保持する。シャッフルで位置が分からなくなったカードはそれ以降固定しない', () => {
    const initial = boardOf('ABCD', 'abcd', 'ef')
    const log: RecordedEvent[] = [{
      event: { kind: '希望ステップでめくった', player: '先攻', card: 'B', name: 'B' },
      seenBy: { 先攻: [], 後攻: [] }, during: [],
    }, {
      event: { kind: '命令を実行した', controller: '先攻', instruction: { kind: '相手の手札を見る', count: 2, cards: ['e', 'f'] } },
      seenBy: { 先攻: ['e', 'f'], 後攻: ['e', 'f'] }, during: [],
    }, {
      event: { kind: '命令を実行した', controller: '後攻', instruction: { kind: '山札をシャッフルする', withPlan: false } },
      seenBy: { 先攻: [], 後攻: [] }, during: [],
    }]
    const known = new Set(['a', 'd', 'A'])
    const shuffled = { ...initial, log }
    const step = { action: { kind: '優先権を放棄する' as const }, answers: [] }
    rememberPositions(known, '先攻', initial, { ...boardOf('ABCD', 'bcd', 'aef'), log }, [shuffled], {
      step, searches: new Map(),
    })
    expect([...known].sort()).toEqual(['A', 'B', 'E', 'F', 'e', 'f'])
  })
})

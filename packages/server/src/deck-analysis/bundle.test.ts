import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { defineStrategy, defineUnit, emptyDuelState, instantiate } from '@revolution/engine'
import type { DuelState, WireChoice } from '@revolution/engine'
import type { CardSupply } from '../deck.js'
import type { Match } from '../deck-evaluation/input.js'
import type { Finished } from '../deck-evaluation/summary.js'
import { choiceOf } from '../deck-evaluation/scenes.js'
import type { Scene } from '../deck-evaluation/scenes.js'
import { buildBundle } from './bundle.js'
import { saveBundle, verifyFiles } from './files.js'
import { reviewProposals } from './proposals.js'

const pool = Object.fromEntries(Array.from({ length: 62 }, (_, index) => [
  String(index), defineUnit({
    name: `鳥${index}`, level: 1, bp: 2000, sp: 1000, text: ['カードの効果'], operationalNote: ['非公開の注記'],
  }),
]))
const supply: CardSupply = {
  pool, presets: [], restrictions: [{ id: '大会', name: '大会', limits: { 鳥61: 0 } }],
}
const deck = { id: '青', name: '非公開のデッキ名', cards: Object.keys(pool).slice(0, 60) }
const match: Match = {
  version: { code: '非公開の版', supply: '非公開の供給元' }, seed: 87654321, random: '用途別', seat: 0,
  decks: [deck, { ...deck, id: '赤' }], cpus: ['scored', 'scored'], maxActions: 5000, maxAnswers: 256,
  timeoutMs: 30000, variant: '元', restriction: '大会',
}
const side = { hand: 2, library: 36, smashes: 2, energy: [], plan: [], traps: [] }
const board = {
  viewer: '先攻' as const, 先攻: { ...side, hand: [] }, 後攻: side, units: [],
  turn: { ...emptyDuelState().turn, number: 2, phase: 'メインフェイズ' as const, priority: '先攻' as const },
}
const choice = {
  purpose: '効果の対象' as const, board, answer: 0, candidates: [{ kind: '確認' as const }],
  source: undefined, may: undefined, mayDecline: true, shown: undefined,
}
const counts = { smashGap: 0, library: 36, opposingLibrary: 36 }
const scene: Scene = {
  board, step: 76, through: 84, action: { kind: '優先権を放棄する' },
  candidates: [{ kind: '優先権を放棄する' }, { kind: 'プランする' }],
  choices: [choice, choice], before: counts, after: counts, events: [], markers: [],
}
const loss: Finished = {
  id: '元の試合', match, scenes: [scene],
  result: { first: 0, outcome: '負け', winner: 1, actions: 134, defeats: ['スマッシュ'] },
}
const win: Finished = {
  ...loss, id: 'M907625', match: { ...match, seed: 87654322 },
  result: { first: 0, outcome: '勝ち', winner: 0, actions: 120, defeats: [] },
  scenes: [{ ...scene, action: null, candidates: [], choices: [choice] }],
}

describe('分析を依頼する束', () => {
  it('勝敗の区分と本人の放棄を残し、同じ手の解決後や次の手の結果を判断の材料から外す', () => {
    const markers = [
      { reason: 'ほかの合法手がある放棄', step: scene.step, before: counts, after: counts },
      { reason: '山札の減少', step: scene.step, before: counts, after: { ...counts, library: 32 } },
      { reason: 'スマッシュ差の変化', step: scene.step + 4, before: counts, after: { ...counts, smashGap: 1 } },
    ]
    const withResults = buildBundle(supply, [{ ...loss, scenes: [{ ...scene, markers }] }, win])
    const withoutResults = buildBundle(supply, [loss, win])
    expect(withResults.files).toEqual(withoutResults.files)
    expect(withResults.decisions.map(({ scene }) => scene.reasons)).toEqual([['ほかの合法手がある放棄'], [], [], []])
    expect(withResults.decisions.map(({ scene }) => scene.outcome)).toEqual(['負け', '負け', '負け', '勝ち'])
  })

  // 総合ルール 第2部 第21章 2-2・4-3・5-2・7-3・12-2、第3部 第19章 1
  it('本人に見える捨札の候補と希望の発生源だけを回答時の識別子に対応付ける', () => {
    const initial = emptyDuelState()
    const card = (id: string) => instantiate({
      id, owner: '後攻', card: defineUnit({ name: `名前${id}`, level: 1, bp: 1000, sp: 1000 }),
    })
    const targets = Array.from({ length: 9 }, (_, i) => card(`候補${i}`))
    const state: DuelState = {
      ...initial,
      zones: {
        ...initial.zones,
        後攻: {
          ...initial.zones.後攻, 手札: [card('相手手札')], 山札: [card('山札')],
          捨札: [...targets, card('対象外')], スマッシュゾーン: [card('表側'), card('裏側')],
        },
      },
      smashJudgments: [{
        player: '後攻', step: '希望ステップ', repeats: 1, round: 1, faceUp: '表側',
        heldBank: [], heldTriggered: [], startedAt: 0,
      }],
    }
    const request: WireChoice = {
      player: '先攻', purpose: '効果の対象', source: '表側', mayDecline: true,
      candidates: targets.map(({ id }) => ({ kind: '見えている', card: id })),
      mayGoBack: false, mayCancel: false, answered: 0,
    }
    const followUp: WireChoice = {
      ...request, source: '解決中', candidates: [{ kind: '確認' }],
      may: { action: '手札に加える', targets: ['候補6'] },
    }
    const resolving = instantiate({
      id: '解決中', owner: '先攻', card: defineStrategy({ name: '名前解決中', level: 1 }),
    })
    const choices = [
      choiceOf(state, request, 6),
      choiceOf({ ...state, resolveZone: [resolving] }, followUp, '選ばない'),
    ]
    const { files } = buildBundle(supply, [{ ...loss, scenes: [{ ...scene, choices }] }])
    const [action, response, confirmation] = files['scenes.jsonl'].trim().split('\n').map((line) => JSON.parse(line))
    expect(action.board.references).toBeUndefined()
    expect(response.board.references).toEqual([
      ...targets.map(({ id }) => ({ id, name: `名前${id}`, zone: '捨札' })),
      { id: '表側', name: '名前表側', zone: 'スマッシュゾーン' },
    ])
    expect(response.board.後攻).toMatchObject({ hand: 1, library: 1, smashes: 1 })
    expect(confirmation.board.references).toEqual([
      { id: '候補6', name: '名前候補6', zone: '捨札' },
      { id: '解決中', name: '名前解決中', zone: 'リゾルブゾーン' },
    ])
    expect(files['scenes.jsonl']).not.toMatch(/名前相手手札|名前山札|名前裏側|名前対象外/u)
  })

  it('本人の行動と各回答を別の番号で指し、相手の手で本人が選ぶ勝ち例とも対応する', () => {
    const bundle = buildBundle(supply, [loss, win])
    expect(bundle.decisions.map(({ location }) => location)).toEqual([
      { game: loss.id, step: 76 }, { game: loss.id, step: 76, choice: 0 }, { game: loss.id, step: 76, choice: 1 },
      { game: win.id, step: 76, choice: 0 },
    ])
    const ids = bundle.decisions.map(({ scene }) => scene.scene_id)
    expect(new Set(ids).size).toBe(4)
    expect(JSON.parse(bundle.files['summary.json']).examples).toEqual([{ loss: ids.slice(0, 3), win: ids.slice(3) }])
    expect(bundle.files).toEqual(buildBundle(supply, [loss, win]).files)
  })

  // 総合ルール 第2部 第21章 2-2・4-3、第2部 第23章 2-1
  it('分析用の全ファイルから原本・版・内部の試合番号・後続の出来事と定義を除く', () => {
    const { files } = buildBundle(supply, [loss, win])
    const text = Object.values(files).join('')
    expect(text).not.toMatch(/8765432|非公開|元の試合|M907625|replays[.]jsonl|private[/\\]/u)
    expect(text).not.toMatch(/"(seed|steps|random|version|abilities|effect|events|after|through|path|sourceCode)"\s*:/u)
    expect(JSON.parse(files['cards.json'])[0]).toMatchObject({ key: '0', name: '鳥0', text: ['カードの効果'] })
    expect(JSON.parse(files['cards.json'])).toHaveLength(61)
  })

  it('候補の指定と禁止リストを同時に適用し、未知のキーを拒否する', () => {
    const { files } = buildBundle(supply, [loss], ['60', '60', '61'])
    expect(JSON.parse(files['cards.json'])).toEqual([expect.objectContaining({ key: '60' })])
    expect(JSON.parse(files['summary.json']).examples[0].win).toBeNull()
    expect(() => buildBundle(supply, [loss], ['constructor'])).toThrow('未知')
    expect(() => buildBundle(supply, [loss], '0')).toThrow('配列')
    expect(JSON.parse(buildBundle(supply, [loss], []).files['cards.json'])).toEqual([])
  })

  it('勝ちだけなら場面は空で、構成はキーごとの枚数だけになる', () => {
    const { files } = buildBundle(supply, [win])
    expect(files['scenes.jsonl']).toBe('')
    expect(JSON.parse(files['summary.json']).composition).toContainEqual({ key: '0', count: 1 })
  })

  it('原本の場所と対応表は束の外だけに書き、候補の書き換えと同じ場所への再出力を拒否する', () => {
    const dir = mkdtempSync(join(tmpdir(), 'review-deck-'))
    try {
      const games = [loss, win]
      const bundle = buildBundle(supply, games)
      const mapping = { replay: '/local/replays.jsonl', digest: '原本の照合値', keys: bundle.keys, locations: bundle.locations }
      const { folder, characters } = saveBundle(dir, { bundle, mapping, games })
      expect(readdirSync(folder).sort()).toEqual(['cards.json', 'prompt.md', 'proposal.schema.json', 'scenes.jsonl', 'summary.json'])
      expect(characters).toBe([...Object.values(bundle.files).join('')].length)
      expect(JSON.parse(readFileSync(join(dir, 'mapping.json'), 'utf8'))).toEqual(mapping)
      verifyFiles(folder, bundle)
      expect(() => saveBundle(dir, { bundle, mapping, games })).toThrow()
      writeFileSync(join(folder, 'scenes.jsonl'), '書き換えた候補')
      expect(() => verifyFiles(folder, bundle)).toThrow('scenes.jsonl')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('検査に通る提案だけを個別に受け取る', () => {
  const bundle = buildBundle(supply, [loss, win], ['60', '1'])
  const swap = { kind: 'deck', out: ['5'], in: ['60'], reason: '入れ替え案', evidence_scene_ids: ['S000001'] }
  const play = { kind: 'play', scene_id: 'S000001', instead: '1 プランする', reason: '別の手' }

  it('入れ替え前の他の位置を保ち、同じキーを複数回指定した枚数を反映する', () => {
    const reviews = reviewProposals(supply, bundle, [
      swap, { ...swap, out: ['5', '6'], in: ['60', '60'] }, { ...swap, out: [] },
    ])
    expect(reviews.map((review) => review.kind === 'deck' && review.after.cards.slice(4, 8))).toEqual([
      ['4', '60', '6', '7'], ['4', '60', '60', '7'], ['4', '5', '6', '7'],
    ])
    expect(reviews[2]).toMatchObject({ after: { cards: [...deck.cards, '60'] } })
  })

  // 総合ルール 第3部 第1章 3-1、フロアルール Version 1.12 第2部 第1章 1-1
  it('書式・キー・根拠・構築・合法手の違反を理由付きで除外し、続く行動と回答を受理する', () => {
    const reviews = reviewProposals(supply, bundle, [
      null, { ...swap, in: '60' }, { ...swap, command: '実行しない' }, { ...play, reason: '  ' },
      { ...swap, in: ['constructor'] }, { ...swap, in: ['2'] }, { ...swap, out: ['5', '5'] },
      { ...swap, in: [] }, { ...swap, out: [], in: ['1', '1', '1', '1'] },
      { ...swap, evidence_scene_ids: ['S999999'] }, { ...swap, in: ['61'] },
      { ...play, instead: '選ばない' }, { ...play, instead: '0 優先権を放棄する' },
      { ...play, scene_id: 'S000004' }, { ...play, scene_id: 'S999999' },
      play, { ...play, scene_id: 'S000003', instead: '選ばない' },
      { ...play, scene_id: 'S000004', instead: '選ばない' }, swap,
    ])
    expect(reviews.filter((entry) => entry.kind === '除外').map(({ reason }) => reason)).toEqual([
      ...Array(4).fill(expect.stringContaining('書式違反')), expect.stringContaining('未知'),
      expect.stringContaining('範囲外'), expect.stringContaining('外せる'), expect.stringContaining('枚数不足'),
      expect.stringContaining('同名'), expect.stringContaining('場面番号'), expect.stringContaining('範囲外'),
      expect.stringContaining('合法手'), expect.stringContaining('元の手'), expect.stringContaining('合法手'),
      expect.stringContaining('場面番号'),
    ])
    expect(reviews.slice(-4)).toMatchObject([
      { kind: 'play', alternative: 1 }, { kind: 'play', decision: { location: { choice: 1 } } },
      { kind: 'play', decision: { location: { game: win.id, choice: 0 } } }, { kind: 'deck' },
    ])
  })

  it('壊れた外側の書式も理由付きで除外し、提案が一件もなければ空のまま返す', () => {
    expect(reviewProposals(supply, bundle, {})).toMatchObject([{ kind: '除外' }])
    expect(reviewProposals(supply, bundle, [])).toEqual([])
    expect(reviewProposals(supply, bundle, [{ ...swap, out: ['1'], in: ['1'] }])).toMatchObject([
      { kind: '除外', reason: expect.stringContaining('同じ') },
    ])
  })
})

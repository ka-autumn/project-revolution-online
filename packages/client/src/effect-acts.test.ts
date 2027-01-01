import type { Player, WirePerspective } from '@revolution/engine'
import { describe, expect, it } from 'vitest'

import {
  arrivalOf,
  battleStarted,
  continuousCreated,
  unitPlaced,
  unitReturned,
  deckShuffled,
  effectBegun,
  effectChose,
  playerDamaged,
  ruleDiscarded,
  statChanged,
  unitDamaged,
  unitDestroyed,
  unitTurned,
  withEvents,
} from './act-test-support.js'
import { NO_TIMELINE, animationAt, awaitChoice, receiveBoards, skipAnimations } from './animation-clock.js'
import type { AnimationTimeline, BoardArrival } from './animation-clock.js'
import { isBandMoving } from './band-motion.js'
import { BAND_MS, BURN_MS } from './effect-acts.js'
import { TALLY_MS } from './number-tally.js'
import { emptyBoard, instance, unitFace } from './test-support.js'
import { logLines, openGroupsWithin } from './view-model.js'

/*
 * 効果の解決の、効果の帯と結果の帯（ADR-0080、対戦画面の仕様書の「効果の帯と結果の帯」「数値の変化」「プレイヤーへの
 * ダメージ」「捨札に置かれるユニット」）。時刻はミリ秒。
 */

const ME: Player = '先攻'
const RIVAL: Player = '後攻'
const unit = (id: string, owner: Player, trackingId: number, bp = 3000) => instance(id, owner, { card: unitFace(`テスト・${id}`, { bp, sp: 1000 }), trackingId })
const OWN = unit('自分', ME, 11)
const ENEMY_A = unit('敵A', RIVAL, 21)
const ENEMY_B = unit('敵B', RIVAL, 22)
const ENEMY_C = unit('敵C', RIVAL, 23)

/** 自分（先攻）の味方エリア・中にユニットが 1 体、敵エリアに敵が 2 体（`third` なら 3 体）いる盤面。 */
function duel(third = false): WirePerspective {
  const board = emptyBoard(ME)
  // 先攻から見ると、盤面の 0 行目が味方エリア、2 行目が敵エリアである。
  const placed = new Map([[1, OWN], [6, ENEMY_A], [7, ENEMY_B], ...(third ? [[8, ENEMY_C] as const] : [])])
  return { ...board, squares: board.squares.map((cards, at) => { const card = placed.get(at); return card === undefined ? cards : [card] }) }
}

/** `before` を表示し終えた並びに、メッセージを時刻 0 に届ける。 */
function playing(before: WirePerspective, arrivals: readonly BoardArrival[], at = 0): AnimationTimeline {
  const shown = receiveBoards(NO_TIMELINE, { perspective: before, animateFrom: before.log.length }, -1)
  return arrivals.reduce((timeline, arrival) => receiveBoards(timeline, arrival, at), shown)
}

/** 1 つの手で、`steps` の順に盤面を進め、全部を 1 通で届けた並び。途中の盤面は、エンジンが書き留める時点と同じ。 */
function resolving(before: WirePerspective, ...steps: readonly ((board: WirePerspective) => WirePerspective)[]): { readonly timeline: AnimationTimeline; readonly boards: readonly WirePerspective[] } {
  const boards: WirePerspective[] = []
  for (const step of steps) boards.push(step(boards.at(-1) ?? before))
  return { timeline: playing(before, [arrivalOf(before, ...boards)]), boards }
}

/**
 * `step` の命令の行に、実行する前にスクエアにいたユニットの数を、支配者ごとに付ける（エンジンの `unitsOnSquares`。
 * 総合ルール 第2部 第21章 8-2）。付けない盤面は、数を送らない古いサーバの盤面である。
 */
const counted =
  (step: (board: WirePerspective) => WirePerspective) =>
  (before: WirePerspective): WirePerspective => {
    const after = step(before)
    const units = before.squares.flat().filter((card) => card.card.type === 'ユニット')
    const unitsOnSquares = { 先攻: units.filter((card) => card.controller === '先攻').length, 後攻: units.filter((card) => card.controller === '後攻').length }
    const last = after.log.at(-1)!
    return { ...after, log: [...after.log.slice(0, -1), { ...last, event: { ...last.event, unitsOnSquares } as typeof last.event }] }
  }

const bandsAt = (timeline: AnimationTimeline, now: number): readonly string[] => animationAt(timeline, now).bands.map(({ band }) => band.text)
const actAt = (timeline: AnimationTimeline, now: number): string | undefined => animationAt(timeline, now).act?.act.kind
const damageOf = (board: WirePerspective | undefined, id: string): number | undefined => board?.squares.flat().find((card) => card.id === id)?.damage
const play = (board: WirePerspective) => effectBegun(board, ME, undefined, 'プレイ')

describe('効果の帯と結果の帯の時刻（総合ルール 第4部 第8章 2-2）', () => {
  it('効果の帯を 1 秒、結果の帯を 0.9 秒ずつ見せ、最後の帯が 0.25 秒で消えてから追いつく', () => {
    const { timeline } = resolving(duel(), play, (b) => unitDamaged(b, ME, OWN.id, 1000), (b) => deckShuffled(b, ME))

    expect(actAt(timeline, 0)).toBe('効果の帯')
    expect(bandsAt(timeline, 0)).toEqual(['カードをプレイ！'])
    expect(actAt(timeline, 999)).toBe('効果の帯')
    expect(actAt(timeline, 1000)).toBe('結果の帯')
    expect(bandsAt(timeline, 1000)).toEqual(['カードをプレイ！', 'テスト・自分に1000ダメージ'])
    expect(bandsAt(timeline, 1900)).toEqual(['テスト・自分に1000ダメージ', '自分の山札をシャッフルした'])
    expect(animationAt(timeline, 2799).caughtUp).toBe(false)
    expect(bandsAt(timeline, 2800)).toEqual(['自分の山札をシャッフルした'])
    expect(animationAt(timeline, 3049).caughtUp).toBe(false)
    expect(animationAt(timeline, 3050)).toMatchObject({ caughtUp: true, bands: [] })
  })

  it('次の帯は、前の帯の終わりと同時に下から入り、前の帯は 0.7 秒で消える。最初の帯と最後の帯は押し上げない', () => {
    const { timeline } = resolving(duel(), play, (b) => deckShuffled(b, ME))
    const [heading] = animationAt(timeline, 0).bands

    expect(heading).toMatchObject({ pushesIn: false, pushedOut: true, from: 0, leavesAt: BAND_MS.heading })
    expect(animationAt(timeline, 1000).bands.map(({ pushesIn, pushedOut }) => ({ pushesIn, pushedOut }))).toEqual([
      { pushesIn: false, pushedOut: true },
      { pushesIn: true, pushedOut: false },
    ])
    expect(bandsAt(timeline, 1699)).toHaveLength(2)
    expect(bandsAt(timeline, 1700)).toHaveLength(1)
    expect(animationAt(timeline, 1000).nextChangeAt).toBe(1700)
  })

  it('結果が 1 つも無い解決は、効果の帯だけを見せる', () => {
    const { timeline } = resolving(duel(), play)

    expect(bandsAt(timeline, 0)).toEqual(['カードをプレイ！'])
    expect(animationAt(timeline, 1000).bands).toMatchObject([{ pushedOut: false }])
    expect(animationAt(timeline, 1250)).toMatchObject({ caughtUp: true, bands: [] })
  })

  it('盤面に動くものが無い結果は、帯だけを見せる', () => {
    const { timeline } = resolving(duel(), play, (b) => deckShuffled(b, ME))
    expect(animationAt(timeline, 1000).act?.act).toMatchObject({ kind: '結果の帯', result: { kind: '帯だけ' } })
  })

  it('長さは、動きを減らす設定でも変更しない', () => {
    const { timeline } = resolving(duel(), play, (b) => statChanged(b, ME, OWN.id, 'bp', 2000))
    const calm = (now: number) => animationAt(timeline, now, { reducedMotion: true })
    expect(calm(1000 + TALLY_MS.total - 1).act?.act.kind).toBe('結果の帯')
    expect(calm(1000 + TALLY_MS.total + BAND_MS.fade).caughtUp).toBe(true)
  })
})

describe('1 体ずつか、まとめてか', () => {
  it('1 体ずつ選んだ効果は、1 体につき 1 本の帯を順番に見せ、その 1 体の盤面だけを帯と同時に変化させる', () => {
    const { timeline } = resolving(
      duel(),
      play,
      (b) => effectChose(b, ME, { card: ENEMY_A.id }),
      (b) => unitDamaged(b, ME, ENEMY_A.id, 1000),
      (b) => effectChose(b, ME, { card: ENEMY_B.id }),
      (b) => unitDamaged(b, ME, ENEMY_B.id, 1000),
    )

    expect(bandsAt(timeline, 1000).at(-1)).toBe('テスト・敵Aに1000ダメージ')
    expect(bandsAt(timeline, 1900).at(-1)).toBe('テスト・敵Bに1000ダメージ')
    expect([999, 1000, 1899, 1900].map((now) => [damageOf(animationAt(timeline, now).board, ENEMY_A.id), damageOf(animationAt(timeline, now).board, ENEMY_B.id)])).toEqual([
      [0, 0],
      [1000, 0],
      [1000, 0],
      [1000, 1000],
    ])
  })

  it('エリアを選んだ効果は、1 本の帯で、全部のダメージを同時に見せる', () => {
    const { timeline } = resolving(
      duel(),
      play,
      (b) => effectChose(b, ME, { areaRow: 2 }),
      (b) => unitDamaged(b, ME, ENEMY_A.id, 1000),
      (b) => unitDamaged(b, ME, ENEMY_B.id, 1000),
    )

    expect(bandsAt(timeline, 1000).at(-1)).toBe('敵エリアの敵2体に1000ダメージ')
    expect(animationAt(timeline, 1000).act?.act).toMatchObject({ result: { kind: 'ダメージ', hits: [{ card: ENEMY_A.id }, { card: ENEMY_B.id }] } })
    expect(actAt(timeline, 1900)).toBeUndefined()
  })

  describe('エリアを選んだ効果は、エリアの後に、及んだユニットを敵・味方の数で言う', () => {
    it('破壊は「敵エリアの敵2体を破壊した」と言い、エリアそのものを破壊したようには言わない', () => {
      const { timeline } = resolving(
        duel(),
        play,
        (b) => effectChose(b, ME, { areaRow: 2 }),
        (b) => unitDestroyed(b, ME, ENEMY_A.id),
        (b) => unitDestroyed(b, ME, ENEMY_B.id),
      )

      expect(bandsAt(timeline, 1000).at(-1)).toBe('敵エリアの敵2体を破壊した')
    })

    // 総合ルール 第2部 第21章 8-2。数は盤面全体のスクエアにいたユニットの数なので、そのエリアの全員だったかは判断できない。
    it('敵の全部に及んでも「敵全員」と言わない', () => {
      const damage = (card: string) => counted((b) => unitDamaged(b, ME, card, 500))
      const { timeline } = resolving(duel(), play, (b) => effectChose(b, ME, { areaRow: 2 }), damage(ENEMY_A.id), damage(ENEMY_B.id))

      expect(bandsAt(timeline, 1000).at(-1)).toBe('敵エリアの敵2体に500ダメージ')
    })

    it('両方の側に及んだ時は「中央エリアの敵2体と味方1体」と並べ、両方の全部でも「全員」と言わない', () => {
      // 中央エリア（1 行目）に、敵 2 体と自分のユニット 1 体を置く。
      const board = duel()
      const central = { ...board, squares: board.squares.map((cards, at) => (at === 3 ? [ENEMY_A] : at === 4 ? [OWN] : at === 5 ? [ENEMY_B] : [1, 6, 7].includes(at) ? [] : cards)) }
      const { timeline } = resolving(
        central,
        play,
        (b) => effectChose(b, ME, { areaRow: 1 }),
        counted((b) => unitDamaged(b, ME, ENEMY_A.id, 1000)),
        counted((b) => unitDamaged(b, ME, OWN.id, 1000)),
        counted((b) => unitDamaged(b, ME, ENEMY_B.id, 1000)),
      )

      expect(bandsAt(timeline, 1000).at(-1)).toBe('中央エリアの敵2体と味方1体に1000ダメージ')
    })
  })

  // 総合ルール 第2部 第21章 8-2。「敵」「味方」は、スクエアにいるユニットである。
  it('選ばずに及んだ時は、その解決の時点で敵の全部なら「敵全員」、一部なら「敵2体」と言い、両方に及んだ時は並べて言う', () => {
    const damage = (card: string) => counted((b) => unitDamaged(b, ME, card, 500))
    const all = resolving(duel(), play, damage(ENEMY_A.id), damage(ENEMY_B.id))
    const some = resolving(duel(true), play, damage(ENEMY_A.id), damage(ENEMY_B.id))
    const allAndOwn = resolving(duel(), play, damage(ENEMY_A.id), damage(ENEMY_B.id), damage(OWN.id))
    const someAndOwn = resolving(duel(true), play, damage(ENEMY_A.id), damage(ENEMY_B.id), damage(OWN.id))

    expect(bandsAt(all.timeline, 1000).at(-1)).toBe('敵全員に500ダメージ')
    expect(bandsAt(some.timeline, 1000).at(-1)).toBe('敵2体に500ダメージ')
    expect(bandsAt(allAndOwn.timeline, 1000).at(-1)).toBe('全員に500ダメージ')
    expect(bandsAt(someAndOwn.timeline, 1000).at(-1)).toBe('敵2体と味方全員に500ダメージ')
  })

  it('片方の全部と、もう片方の一部に及んだ時は「敵全員と味方1体」と並べる', () => {
    const OWN_2 = unit('自分2', ME, 12)
    const withTwoOwn = { ...duel(), squares: duel().squares.map((cards, at) => (at === 2 ? [OWN_2] : cards)) }
    const damage = (card: string) => counted((b) => unitDamaged(b, ME, card, 500))
    const { timeline } = resolving(withTwoOwn, play, damage(ENEMY_A.id), damage(ENEMY_B.id), damage(OWN.id))

    expect(bandsAt(timeline, 1000).at(-1)).toBe('敵全員と味方1体に500ダメージ')
  })

  it('全部を破壊して場を離れても、解決の時点の数で「敵全員」と言う', () => {
    const destroy = (card: string) => counted((b) => unitDestroyed(b, ME, card))
    const { timeline } = resolving(duel(), play, destroy(ENEMY_A.id), destroy(ENEMY_B.id))

    expect(bandsAt(timeline, 1000).at(-1)).toBe('敵全員を破壊した')
  })

  describe('「全員」の言い方（総合ルール 第2部 第21章 8-2）', () => {
    const OWN_2 = unit('自分2', ME, 12)
    /** 味方が 2 体、敵が 2 体いる盤面。 */
    const twoEach = (): WirePerspective => ({ ...duel(), squares: duel().squares.map((cards, at) => (at === 2 ? [OWN_2] : cards)) })
    const damage = (card: string, by: Player = ME) => counted((b) => unitDamaged(b, by, card, 500))
    const turn = (card: string) => counted((b) => unitTurned(b, ME, card, 'フリーズ'))
    const lift = (card: string) => counted((b) => statChanged(b, ME, card, 'bp', 1000))
    const logOf = (boards: readonly WirePerspective[]) => logLines(boards.at(-1)!).map(({ text }) => text)

    it('味方の全部だけに及んだ時は「味方全員」と言う', () => {
      const { timeline, boards } = resolving(twoEach(), play, damage(OWN.id), damage(OWN_2.id))

      expect(bandsAt(timeline, 1000).at(-1)).toBe('味方全員に500ダメージ')
      expect(logOf(boards)[0]).toBe('味方全員に500ダメージ')
    })

    it('向きと継続効果でも、両方の全部に及んだ時は「全員」と言う', () => {
      const turned = resolving(duel(), play, turn(ENEMY_A.id), turn(ENEMY_B.id), turn(OWN.id))
      const lifted = resolving(duel(), play, lift(ENEMY_A.id), lift(ENEMY_B.id), lift(OWN.id))

      expect(bandsAt(turned.timeline, 1000).at(-1)).toBe('全員をフリーズ')
      expect(bandsAt(lifted.timeline, 1000).at(-1)).toBe('全員はターンの終わりまでBP+1000')
    })

    it('操作ログのまとめの行も、帯と同じ 4 つの言い方になる', () => {
      const enemies = resolving(duel(), play, damage(ENEMY_A.id), damage(ENEMY_B.id))
      const own = resolving(twoEach(), play, damage(OWN.id), damage(OWN_2.id))
      const everyone = resolving(duel(), play, damage(ENEMY_A.id), damage(ENEMY_B.id), damage(OWN.id))
      const mixed = resolving(twoEach(), play, damage(ENEMY_A.id), damage(ENEMY_B.id), damage(OWN.id))

      expect([enemies, own, everyone, mixed].map(({ boards }) => logOf(boards)[0])).toEqual([
        '敵全員に500ダメージ',
        '味方全員に500ダメージ',
        '全員に500ダメージ',
        '敵全員と味方1体に500ダメージ',
      ])
    })

    // 「敵を 2 体選び、それぞれに 5000 ダメージ」の効果で、相手が選んだのが、たまたま見る人の味方の全部だった時。1 体ずつ
    // 選んだ効果なので、まとめた帯にせず、「味方全員」とも言わない。
    it('1 体ずつ選んだ対象がたまたま味方の全部でも、まとめずに 1 体ずつ言う', () => {
      const chose = (card: string) => (b: WirePerspective) => effectChose(b, RIVAL, { card })
      const { timeline, boards } = resolving(
        twoEach(),
        (b) => effectBegun(b, RIVAL, undefined, '起動'),
        chose(OWN.id),
        chose(OWN_2.id),
        damage(OWN.id, RIVAL),
        damage(OWN_2.id, RIVAL),
      )
      const shown = [1000, 1900, 2800, 3700].flatMap((now) => bandsAt(timeline, now).slice(-1))

      expect(shown).toContain('テスト・自分に500ダメージ')
      expect(shown).toContain('テスト・自分2に500ダメージ')
      expect(shown.join('\n')).not.toMatch(/全員|2体/)
      expect(logOf(boards).join('\n')).not.toMatch(/全員|2体/)
      expect(logOf(boards)).toEqual(expect.arrayContaining(['テスト・自分に500ダメージ', 'テスト・自分2に500ダメージ']))
    })
  })

  describe('エネルギーの向き', () => {
    const OWN_2 = unit('自分2', ME, 12)
    const ENERGY_A = instance('エネルギーA', ME, { card: unitFace('テスト・エネルギーA') })
    const ENERGY_B = instance('エネルギーB', ME, { card: unitFace('テスト・エネルギーB') })
    /** 味方のユニットが 2 体、自分のエネルギーゾーンにエネルギーが 2 枚ある盤面。 */
    const withEnergies = (): WirePerspective => {
      const board = duel()
      return {
        ...board,
        squares: board.squares.map((cards, at) => (at === 2 ? [OWN_2] : cards)),
        zones: { ...board.zones, [ME]: { ...board.zones[ME], エネルギーゾーン: [ENERGY_A, ENERGY_B].map((card) => ({ kind: '見えている' as const, instance: card })) } },
      }
    }
    /**
     * 効果が、自分のエネルギー `card` をフリーズした盤面。エンジンは、エネルギーの行にスクエアの数を付けず、エネルギーだったことを
     * 付ける（`energy`）。`old` なら、どちらも付けない古いサーバの行にする。
     */
    const energyFrozen = (card: string, old = false) => (b: WirePerspective) =>
      withEvents(b, { kind: '命令を実行した', controller: ME, instruction: { kind: '向きを変える', card, orientation: 'フリーズ', ...(old ? {} : { energy: true as const }) } })
    /** `board` のエネルギーゾーンのカードを、全部捨札へ動かした盤面。 */
    const energiesDiscarded = (board: WirePerspective): WirePerspective => ({
      ...board,
      zones: { ...board.zones, [ME]: { ...board.zones[ME], エネルギーゾーン: [], 捨札: [...board.zones[ME].エネルギーゾーン, ...board.zones[ME].捨札] } },
    })

    // 総合ルール 第2部 第21章 8-2。「敵」「味方」はスクエアにいるユニットで、エネルギーは含まない。
    it('味方のユニットと同じ数のエネルギーをまとめてフリーズしても「味方全員」と言わず、「自分のエネルギー2枚」と言う', () => {
      const { timeline, boards } = resolving(withEnergies(), play, energyFrozen(ENERGY_A.id), energyFrozen(ENERGY_B.id))

      expect(bandsAt(timeline, 1000).at(-1)).toBe('自分のエネルギー2枚をフリーズ')
      expect(logLines(boards.at(-1)!).map(({ text }) => text)[0]).toBe('自分のエネルギー2枚をフリーズ')
    })

    it('相手の効果なら「相手のエネルギー2枚」と言う', () => {
      const theirs = { ...withEnergies(), viewer: RIVAL }
      const { timeline } = resolving(theirs, (b) => effectBegun(b, ME, undefined, '起動'), energyFrozen(ENERGY_A.id), energyFrozen(ENERGY_B.id))

      expect(bandsAt(timeline, 1000).at(-1)).toBe('相手のエネルギー2枚をフリーズ')
    })

    it('フリーズしたエネルギーが後でエネルギーゾーンを離れても、過去の操作ログのまとめの行は変化しない', () => {
      const { boards } = resolving(withEnergies(), play, energyFrozen(ENERGY_A.id), energyFrozen(ENERGY_B.id))
      const lines = (board: WirePerspective) => logLines(board).map(({ text }) => text)

      expect(lines(energiesDiscarded(boards.at(-1)!))).toEqual(lines(boards.at(-1)!))
      expect(lines(energiesDiscarded(boards.at(-1)!))[0]).toBe('自分のエネルギー2枚をフリーズ')
    })

    it('エネルギーだったことが届かない時（古いサーバ）は、今の盤面のエネルギーゾーンで判断する', () => {
      const { boards } = resolving(withEnergies(), play, energyFrozen(ENERGY_A.id, true), energyFrozen(ENERGY_B.id, true))

      expect(logLines(boards.at(-1)!).map(({ text }) => text)[0]).toBe('自分のエネルギー2枚をフリーズ')
    })

    it('ユニットとエネルギーが続けて同じ向きになっても、別々の帯にまとめる', () => {
      const turn = (card: string) => counted((b) => unitTurned(b, ME, card, 'フリーズ'))
      const { timeline } = resolving(withEnergies(), play, turn(OWN.id), turn(OWN_2.id), energyFrozen(ENERGY_A.id), energyFrozen(ENERGY_B.id))

      expect(bandsAt(timeline, 1000).at(-1)).toBe('味方全員をフリーズ')
      expect(bandsAt(timeline, 1900).at(-1)).toBe('自分のエネルギー2枚をフリーズ')
    })
  })

  it('解決の時点の数が届かない時（古いサーバ）は、全部に及んでも数で言う', () => {
    const { timeline } = resolving(duel(), play, (b) => unitDamaged(b, ME, ENEMY_A.id, 500), (b) => unitDamaged(b, ME, ENEMY_B.id, 500))

    expect(bandsAt(timeline, 1000).at(-1)).toBe('敵2体に500ダメージ')
  })

  it('相手の効果でも、敵・味方は見る人から見て言う', () => {
    const { timeline } = resolving(duel(), (b) => effectBegun(b, RIVAL, undefined, '発動'), (b) => unitDamaged(b, RIVAL, ENEMY_A.id, 500), (b) => unitDamaged(b, RIVAL, ENEMY_B.id, 500))
    expect(bandsAt(timeline, 1000).at(-1)).toBe('敵2体に500ダメージ')
    expect(animationAt(timeline, 0).bands[0]?.band).toEqual({ whose: '相手', text: 'トラップを発動！', heading: true })
  })
})

describe('効果で引いたカード（総合ルール 第2部 第21章 1-5）', () => {
  it('効果の帯ではなく、「引いた」の結果の帯と同時に、山札から手札へ動き始める', () => {
    const drawn = instance('引いた', ME)
    const draw = (b: WirePerspective): WirePerspective => ({
      ...withEvents(b, { kind: '命令を実行した', controller: ME, instruction: { kind: 'カードを引く', player: ME, count: 1, cards: [drawn.id] } }),
      zones: { ...b.zones, [ME]: { ...b.zones[ME], 手札: [...b.zones[ME].手札, { kind: '見えている', instance: drawn, trackingId: 77 }] } },
    })
    const { timeline } = resolving(duel(), play, (b) => deckShuffled(b, ME), draw)

    expect(bandsAt(timeline, 1900).at(-1)).toBe('自分が引いた：テスト・引いた')
    expect(timeline.draws.map(({ startsAt }) => startsAt)).toEqual([1900])
  })
})

// ADR-0065・ADR-0088。期限は、効果の支配者を見る人（ここでは先攻）に合わせて言う。
describe('期限が次の相手のターンの終わりまでの帯', () => {
  const cases = [
    [ME, '相手'],
    [RIVAL, 'こちら'],
  ] as const

  it.each(cases)('%s の効果の、まとめた帯は「%sのターンの終わりまで」と言う', (by, whose) => {
    const lift = (card: string) => counted((board) => statChanged(board, by, card, 'bp', 1000, '次の相手のターンの終わりまで'))
    const { timeline } = resolving(duel(), (b) => effectBegun(b, by, undefined, 'プレイ'), lift(ENEMY_A.id), lift(ENEMY_B.id))

    expect(bandsAt(timeline, 1000).at(-1)).toBe(`敵全員は${whose}のターンの終わりまでBP+1000`)
  })

  it.each(cases)('%s の効果の、BP と SP をまとめた帯も「%sのターンの終わりまで」と言う', (by, whose) => {
    const lift = (part: 'bp' | 'sp', amount: number) => (board: WirePerspective) => statChanged(board, by, OWN.id, part, amount, '次の相手のターンの終わりまで')
    const { timeline } = resolving(duel(), (b) => effectBegun(b, by, undefined, 'プレイ'), lift('bp', 2000), lift('sp', 500))

    expect(bandsAt(timeline, 1000).at(-1)).toBe(`テスト・自分は${whose}のターンの終わりまでBP+2000、SP+500`)
  })
})

describe('BP・SP の変化（総合ルール 第4部 第12章 5-2）', () => {
  it('数値を数え上げている 1.75 秒の間は、カードの数値を変化の前の値のまま隠し、終わったら新しい値にする', () => {
    const { timeline } = resolving(duel(), play, (b) => statChanged(b, ME, OWN.id, 'bp', 2000))
    const bpAt = (now: number) => animationAt(timeline, now).board?.effective.find(({ card }) => card === OWN.id)?.bp

    expect(animationAt(timeline, 1000).act?.act).toMatchObject({ result: { kind: '数値', changes: [{ part: 'bp', from: 3000, to: 5000, side: 0 }] } })
    expect(animationAt(timeline, 1000).actedCards.get(OWN.trackingId!)).toBe('BPを数えている')
    expect(bpAt(1000 + TALLY_MS.total - 1)).toBe(3000)
    expect(bpAt(1000 + TALLY_MS.total)).toBe(5000)
    expect(animationAt(timeline, 1000 + TALLY_MS.total).actedCards.has(OWN.trackingId!)).toBe(false)
  })

  it('同じカードの BP と SP が続けて変化した時は、1 本の帯にまとめ、カードの左右に分けて同時に見せる', () => {
    const { timeline } = resolving(duel(), play, (b) => statChanged(b, ME, OWN.id, 'bp', 2000), (b) => statChanged(b, ME, OWN.id, 'sp', 500))

    expect(bandsAt(timeline, 1000).at(-1)).toBe('テスト・自分はターンの終わりまでBP+2000、SP+500')
    expect(animationAt(timeline, 1000).act?.act).toMatchObject({ result: { changes: [{ part: 'bp', side: -1 }, { part: 'sp', side: 1 }] } })
    expect(animationAt(timeline, 1000).actedCards.get(OWN.trackingId!)).toBe('BPとSPを数えている')
  })

  it('動きを減らす設定では、帯と同時に新しい値へ切り替え、数値を隠さない', () => {
    const { timeline } = resolving(duel(), play, (b) => statChanged(b, ME, OWN.id, 'bp', -1000))
    const frame = animationAt(timeline, 1000, { reducedMotion: true })
    expect(frame.board?.effective.find(({ card }) => card === OWN.id)?.bp).toBe(2000)
    expect(frame.actedCards.size).toBe(0)
  })
})

describe('効果のダメージ', () => {
  it('1.5 秒の間、数え終わるまで枠の数値を前の値のまま隠し、0.45 秒にぶつかってから枠を光らせる', () => {
    const { timeline } = resolving(duel(), play, (b) => playerDamaged(b, ME, RIVAL, 500))

    expect(animationAt(timeline, 1000).act?.act).toMatchObject({ result: { kind: 'プレイヤーへのダメージ', player: RIVAL, from: 0, amount: 500 } })
    expect(animationAt(timeline, 1000).playerEffects.get(RIVAL)).toEqual({ glow: undefined, number: '隠す' })
    expect(animationAt(timeline, 1000 + BURN_MS.struck).playerEffects.get(RIVAL)).toEqual({ glow: 'ダメージ', number: '隠す' })
    expect(animationAt(timeline, 1000 + BURN_MS.total - 1).board?.damage[RIVAL]).toBe(0)
    expect(animationAt(timeline, 1000 + BURN_MS.total).board?.damage[RIVAL]).toBe(500)
    expect(animationAt(timeline, 1000 + BURN_MS.total).playerEffects.size).toBe(0)
  })
})

describe('捨札に置かれるユニット（総合ルール 第4部 第14章 2）', () => {
  it('ダメージで倒れたユニットは、全部の結果の帯を見せた後に、まとめて暗くしてから捨札へ動かす（総合ルール 第4部 第14章 4-6）', () => {
    const { timeline, boards } = resolving(
      duel(),
      play,
      (b) => effectChose(b, ME, { card: ENEMY_A.id }),
      (b) => unitDamaged(b, ME, ENEMY_A.id, 3000),
      (b) => effectChose(b, ME, { card: ENEMY_B.id }),
      (b) => unitDamaged(b, ME, ENEMY_B.id, 3000),
      (b) => ruleDiscarded(b, [ENEMY_A.id, ENEMY_B.id]),
    )
    const tail = 1000 + 900 * 2

    expect(actAt(timeline, tail - 1)).toBe('結果の帯')
    expect(animationAt(timeline, tail - 1).actedCards.has(ENEMY_A.trackingId!)).toBe(false)
    expect(actAt(timeline, tail)).toBe('捨札へ動く')
    expect(animationAt(timeline, tail).actedCards.get(ENEMY_A.trackingId!)).toBe('倒れる')
    expect(animationAt(timeline, tail + 300).actedCards.get(ENEMY_A.trackingId!)).toBe('動いている')
    // 同じ持ち主の 2 枚目は、0.12 秒ずらして動き始める。
    expect(animationAt(timeline, tail + 300).actedCards.get(ENEMY_B.trackingId!)).toBe('倒れる')
    expect(animationAt(timeline, tail + 420).actedCards.get(ENEMY_B.trackingId!)).toBe('動いている')
    const ends = Math.max(...timeline.scenes.map(({ startsAt, durationMs }) => startsAt + durationMs))
    expect(animationAt(timeline, ends)).toMatchObject({ caughtUp: true, board: boards.at(-1) })
  })

  it('BP が 0 になったユニットは、最後の帯の後に「BP 0」を 0.8 秒表示し、消えてから捨札へ動かす（総合ルール 第4部 第14章 4-5）', () => {
    const weak = unit('弱い敵', RIVAL, 31, 1000)
    const before = { ...duel(), squares: duel().squares.map((cards, at) => (at === 6 ? [weak] : at === 7 ? [] : cards)) }
    const { timeline } = resolving(before, play, (b) => statChanged(b, ME, weak.id, 'bp', -1000), (b) => ruleDiscarded(b, [weak.id]))
    const tail = 1000 + TALLY_MS.total

    expect(animationAt(timeline, tail).act?.act).toMatchObject({ kind: '捨札へ動く', zeroed: [weak.id] })
    expect(animationAt(timeline, tail + 499).actedCards.has(weak.trackingId!)).toBe(false)
    expect(animationAt(timeline, tail + 500).actedCards.get(weak.trackingId!)).toBe('倒れる')
    expect(animationAt(timeline, tail + 800).actedCards.get(weak.trackingId!)).toBe('動いている')
  })

  it('効果で破壊したユニットは、その結果の帯の中で、光らせてから 0.55 秒に動かし、着いた時に捨札へ置く', () => {
    const { timeline } = resolving(duel(), play, (b) => effectChose(b, ME, { card: ENEMY_A.id }), (b) => unitDestroyed(b, ME, ENEMY_A.id))
    const onSquare = (now: number) => animationAt(timeline, now).board!.squares.flat().some(({ id }) => id === ENEMY_A.id)

    expect(bandsAt(timeline, 1000).at(-1)).toBe('テスト・敵Aを破壊した')
    expect(animationAt(timeline, 1000).act?.act).toMatchObject({ result: { kind: '捨札へ', destroyed: true } })
    expect(onSquare(1000 + 549)).toBe(true)
    expect(animationAt(timeline, 1000 + 249).actedCards.has(ENEMY_A.trackingId!)).toBe(false)
    expect(animationAt(timeline, 1000 + 250).actedCards.get(ENEMY_A.trackingId!)).toBe('倒れる')
    expect(animationAt(timeline, 1000 + 550).actedCards.get(ENEMY_A.trackingId!)).toBe('動いている')
    expect(onSquare(1000 + 1049)).toBe(true)
    expect(onSquare(1000 + 1050)).toBe(false)
    expect(actAt(timeline, 1000 + 1050)).toBeUndefined()
  })
})

describe('バトル中の効果（総合ルール 第3部 第11章 2-2）', () => {
  const ATTACKER = unit('攻め', ME, 41)
  const battling = (): WirePerspective => battleStarted(duel(), ATTACKER, ENEMY_A, { row: 2, column: 0 })

  it('結果がバトルしているユニット以外のカードに起きる時は、効果の帯は拡大したまま見せ、結果の帯から拡大をやめ、見せ終えたら戻る', () => {
    const { timeline } = resolving(battling(), play, (b) => effectChose(b, ME, { card: ENEMY_B.id }), (b) => unitTurned(b, ME, ENEMY_B.id, 'フリーズ'))
    const zoom = (now: number) => animationAt(timeline, now).battleZoom

    expect(actAt(timeline, 0)).toBe('効果の帯')
    expect(zoom(0)).toBe(1)
    expect(actAt(timeline, 1000)).toBe('拡大をやめる')
    expect(actAt(timeline, 1250)).toBe('結果の帯')
    expect(zoom(1250)).toBe(0)
    expect(actAt(timeline, 2150)).toBeUndefined()
    expect(zoom(2150)).toBe(0)
    expect(actAt(timeline, 2400)).toBe('拡大に戻る')
    expect(zoom(2650)).toBe(1)
  })

  it('結果がバトルしているユニットに起きる時と、プレイヤーに起きる時は、拡大したまま見せる', () => {
    const toFighter = resolving(battling(), play, (b) => unitDamaged(b, ME, ENEMY_A.id, 500))
    const toPlayer = resolving(battling(), play, (b) => playerDamaged(b, ME, RIVAL, 500))

    for (const { timeline } of [toFighter, toPlayer]) {
      expect(timeline.scenes.map(({ act }) => act?.kind).filter((kind) => kind === '拡大をやめる' || kind === '拡大に戻る')).toEqual([])
      expect(animationAt(timeline, 1000).battleZoom).toBe(1)
    }
  })
})

describe('飛ばした時・巻き戻した時・途中の盤面が無い時', () => {
  it('飛ばすと、帯も動きも残さず、最後の盤面に追いつく（ADR-0083）', () => {
    const { timeline, boards } = resolving(duel(), play, (b) => statChanged(b, ME, OWN.id, 'bp', 2000))
    for (const at of [500, 1000, 1500, 2600]) {
      const skipped = animationAt(skipAnimations(timeline, at), at)
      expect(skipped).toMatchObject({ caughtUp: true, bands: [], act: undefined, board: boards.at(-1) })
      expect(skipped.actedCards.size).toBe(0)
    }
  })

  it('巻き戻した盤面が届いたら、帯を残さず、その盤面を表示する', () => {
    const { timeline } = resolving(duel(), play, (b) => deckShuffled(b, ME))
    const rewound = receiveBoards(timeline, { perspective: duel(), animateFrom: 0, eventBreaks: [] }, 1500)
    expect(animationAt(rewound, 1500)).toMatchObject({ caughtUp: true, bands: [] })
  })

  it('途中の盤面が省略された盤面（古いサーバ）は、帯を使わず、これまでのカットインで見せる', () => {
    const boards = [play(duel())]
    boards.push(unitDamaged(boards[0]!, ME, OWN.id, 1000))
    const timeline = playing(duel(), [{ ...arrivalOf(duel(), ...boards), eventBreaks: undefined }])
    expect(animationAt(timeline, 0)).toMatchObject({ bands: [], cutIns: [{ view: { heading: 'カードをプレイ！', lines: ['テスト・自分に1000ダメージ'] } }] })
  })
})

describe('操作ログと、見る人に届いていない情報（#95）', () => {
  it('結果の帯より先に、操作ログにその結果の行を表示しない', () => {
    const { timeline } = resolving(
      duel(),
      play,
      (b) => effectChose(b, ME, { card: ENEMY_A.id }),
      (b) => unitDamaged(b, ME, ENEMY_A.id, 1000),
      (b) => effectChose(b, ME, { card: ENEMY_B.id }),
      (b) => unitDamaged(b, ME, ENEMY_B.id, 1000),
    )
    const lines = (now: number) => logLines(animationAt(timeline, now).board!).map(({ text }) => text).join('\n')

    expect(lines(999)).not.toContain('ダメージ')
    expect(lines(1000)).toContain('テスト・敵Aに1000ダメージ')
    expect(lines(1000)).not.toContain('テスト・敵Bに1000ダメージ')
    expect(lines(1900)).toContain('テスト・敵Bに1000ダメージ')
  })

  it('まとめた帯と同じ文のまとめの行を見出しにして 1 体ずつの行の上に置き、エリアを選んだ行の代わりにする', () => {
    const { timeline, boards } = resolving(
      duel(),
      play,
      (b) => effectChose(b, ME, { areaRow: 2 }),
      (b) => unitDamaged(b, ME, ENEMY_A.id, 1000),
      (b) => unitDamaged(b, ME, ENEMY_B.id, 1000),
    )
    // まとめの行を見出しにして、その下に 1 体ずつの行を、新しい行が上の順に並べる。
    const logged = logLines(boards.at(-1)!).map(({ text }) => text)
    expect(logged.slice(0, 3)).toEqual(['敵エリアの敵2体に1000ダメージ', 'テスト・敵Bに1000ダメージ', 'テスト・敵Aに1000ダメージ'])
    expect(logged).not.toContain('敵エリアを選択した')
    // 帯を見せた時に、まとめの行と 1 体ずつの行がそろって出力される。
    const shownLog = logLines(animationAt(timeline, 1000).board!).map(({ text }) => text)
    expect(shownLog.slice(0, 3)).toEqual(logged.slice(0, 3))
    expect(bandsAt(timeline, 1000).at(-1)).toBe(logged[0])
  })

  // 総合ルール 第2部 第21章 8-2
  it('敵の全部に及んだ時は、操作ログのまとめの行も帯と同じ「敵全員」と言う', () => {
    const damage = (card: string) => counted((b) => unitDamaged(b, ME, card, 1000))
    const { boards } = resolving(duel(), play, damage(ENEMY_A.id), damage(ENEMY_B.id))
    const logged = logLines(boards.at(-1)!).map(({ text }) => text)

    expect(logged.slice(0, 3)).toEqual(['敵全員に1000ダメージ', 'テスト・敵Bに1000ダメージ', 'テスト・敵Aに1000ダメージ'])
  })

  it('1 本ずつの帯の文は、操作ログの効果の行と同じである', () => {
    const { timeline, boards } = resolving(duel(), play, (b) => unitDamaged(b, ME, OWN.id, 1000), (b) => deckShuffled(b, ME))
    const logged = logLines(boards.at(-1)!).map(({ text }) => text)
    for (const now of [1000, 1900]) expect(logged.some((line) => line.endsWith(bandsAt(timeline, now).at(-1)!))).toBe(true)
  })

  it('見えていない発生源（射影で名指しが落ちたもの）は、名前を言わない帯にし、帯の値にカードの識別子を含めない', () => {
    const { timeline } = resolving(duel(), (b) => effectBegun(b, RIVAL, undefined, '起動'), (b) => unitDamaged(b, RIVAL, OWN.id, 500))
    const frames = [0, 1000].map((now) => animationAt(timeline, now))
    expect(frames[0]?.bands[0]?.band.text).toBe('効果、起動！')
    for (const frame of frames) expect(JSON.stringify(frame.bands)).not.toMatch(new RegExp(`"${OWN.id}"`))
  })
})

describe('結果の帯の分け方と、帯より先に進めない盤面', () => {
  it('別の命令を挟んでまとめた継続効果の帯では、挟まれた命令の結果をまだ盤面に表示せず、その帯で数え上げる', () => {
    const { timeline } = resolving(
      duel(),
      play,
      (b) => continuousCreated(b, ME, OWN.id, { kind: '能力の付与', keyword: '夢' }),
      (b) => statChanged(b, ME, ENEMY_A.id, 'bp', -1000),
      (b) => continuousCreated(b, ME, OWN.id, { kind: '移動方向の変更', method: '置き換える', directions: ['上'] }),
    )
    const bpOf = (now: number) => animationAt(timeline, now).board?.effective.find(({ card }) => card === ENEMY_A.id)?.bp

    expect(bandsAt(timeline, 1000).at(-1)).toBe('テスト・自分はターンの終わりまで「夢」を得て、移動方向が↑になった')
    expect(bpOf(1000)).toBeUndefined()
    expect(logLines(animationAt(timeline, 1000).board!).map(({ text }) => text).join('\n')).not.toContain('BP-1000')
    expect(bandsAt(timeline, 1900).at(-1)).toBe('テスト・敵Aはターンの終わりまでBP-1000')
    expect(animationAt(timeline, 1900).act?.act).toMatchObject({ result: { kind: '数値', changes: [{ card: ENEMY_A.id, from: 3000, to: 2000 }] } })
  })

  it('対象を選んでから BP と SP を変更した時も、1 本の帯にまとめて同時に数え上げ、操作ログにもまとめの行を出力する', () => {
    const { timeline, boards } = resolving(
      duel(),
      play,
      (b) => effectChose(b, ME, { card: OWN.id }),
      (b) => statChanged(b, ME, OWN.id, 'bp', 2000),
      (b) => statChanged(b, ME, OWN.id, 'sp', 500),
    )

    expect(bandsAt(timeline, 1000).at(-1)).toBe('テスト・自分はターンの終わりまでBP+2000、SP+500')
    expect(animationAt(timeline, 1000).act?.act).toMatchObject({ result: { changes: [{ part: 'bp', side: -1 }, { part: 'sp', side: 1 }] } })
    const logged = logLines(boards.at(-1)!)
    expect(logged.slice(0, 3).map(({ text, fold }) => [text, fold?.role])).toEqual([
      ['テスト・自分はターンの終わりまでBP+2000、SP+500', 'まとめ'],
      ['テスト・自分はターンの終わりまでSP+500', '1体'],
      ['テスト・自分はターンの終わりまでBP+2000', '1体'],
    ])
  })

  it('選択に答えた後に届いた解決の続きは、選んだ人ではなく、解決を始めた効果の支配者の色の帯にする', () => {
    const begun = play(duel())
    const chose = effectChose(begun, RIVAL, { card: ENEMY_A.id })
    const timeline = playing(begun, [arrivalOf(begun, chose, deckShuffled(chose, ME))])

    expect(animationAt(timeline, 0).bands.map(({ band }) => band.whose)).toEqual(['自分'])
    expect(animationAt(timeline, 900).bands.at(-1)?.band.whose).toBe('自分')
  })

  it('同じユニットに続けてダメージを与えた時は、まとめずに 1 回ずつの帯にし、操作ログにもまとめの行を出力しない', () => {
    const { timeline, boards } = resolving(duel(), play, (b) => unitDamaged(b, ME, ENEMY_A.id, 500), (b) => unitDamaged(b, ME, ENEMY_A.id, 500))

    expect(bandsAt(timeline, 1000).at(-1)).toBe('テスト・敵Aに500ダメージ')
    expect(bandsAt(timeline, 1900).at(-1)).toBe('テスト・敵Aに500ダメージ')
    expect(logLines(boards.at(-1)!).filter(({ fold }) => fold !== undefined)).toEqual([])
  })

  it('同じ解決で別々のエリアを選んだ時は、それぞれの帯が、その直前に選んだエリアを言う', () => {
    const { timeline } = resolving(
      duel(),
      play,
      (b) => effectChose(b, ME, { areaRow: 0 }),
      (b) => unitDamaged(b, ME, OWN.id, 500),
      (b) => effectChose(b, ME, { areaRow: 2 }),
      (b) => unitDamaged(b, ME, ENEMY_A.id, 1000),
      (b) => unitDamaged(b, ME, ENEMY_B.id, 1000),
    )

    expect(bandsAt(timeline, 1000).at(-1)).toBe('味方エリアの味方1体に500ダメージ')
    expect(bandsAt(timeline, 1900).at(-1)).toBe('敵エリアの敵2体に1000ダメージ')
  })

  it('後で 1 体を選んでも、それより前に選ばずに及んだ効果のまとめ方は変化しない', () => {
    const { timeline } = resolving(
      duel(),
      play,
      (b) => unitDamaged(b, ME, ENEMY_A.id, 500),
      (b) => unitDamaged(b, ME, ENEMY_B.id, 500),
      (b) => effectChose(b, ME, { card: ENEMY_A.id }),
      (b) => unitDamaged(b, ME, ENEMY_A.id, 1000),
    )

    expect(bandsAt(timeline, 1000).at(-1)).toBe('敵2体に500ダメージ')
    expect(bandsAt(timeline, 1900).at(-1)).toBe('テスト・敵Aに1000ダメージ')
  })
})

describe('選択を待っている間・続けて捨札に置かれる時・バトルの外のカードが動く時', () => {
  it('「選んでほしい」が届いたら、まだ確定していない選択（「ひとつ戻る」で取り消せる）の帯を見せない（ADR-0064）', () => {
    const begun = play(duel())
    const chose = effectChose(begun, ME, { card: ENEMY_A.id })
    const timeline = playing(duel(), [arrivalOf(duel(), begun, chose)])

    expect(bandsAt(timeline, 1000).at(-1)).toBe('テスト・敵Aを選択した')
    const waiting = awaitChoice(timeline)
    expect(bandsAt(waiting, 0)).toEqual(['カードをプレイ！'])
    expect(waiting.scenes.some(({ act }) => act?.kind === '結果の帯')).toBe(false)
    // 置き先を選んだ後に届いた続きでは、置いた結果の帯を見せる。
    const placed = unitPlaced(chose, ME, ENEMY_A.id, { row: 2, column: 2 })
    const resumed = receiveBoards(waiting, arrivalOf(chose, placed), 5000)
    expect(bandsAt(resumed, 5000)).toHaveLength(1)
    expect(animationAt(resumed, 5000).act?.act.kind).toBe('結果の帯')
  })

  it('ルールで続けて捨札に置かれた時は、それぞれを、その時点の盤面から捨札へ動かす（総合ルール 第4部 第14章 2）', () => {
    const { timeline, boards } = resolving(
      duel(),
      play,
      (b) => unitDamaged(b, ME, ENEMY_A.id, 3000),
      (b) => ruleDiscarded(b, [ENEMY_A.id]),
      (b) => ruleDiscarded(b, [ENEMY_B.id]),
    )
    const falls = timeline.scenes.filter(({ act }) => act?.kind === '捨札へ動く')

    expect(falls.map(({ act }) => (act?.kind === '捨札へ動く' ? act.falls.map(({ card }) => card.id) : []))).toEqual([[ENEMY_A.id], [ENEMY_B.id]])
    const second = falls[1]!
    expect(animationAt(timeline, second.startsAt).board?.squares.flat().some(({ id }) => id === ENEMY_B.id)).toBe(true)
    expect(animationAt(timeline, second.startsAt + 300).actedCards.get(ENEMY_B.trackingId!)).toBe('動いている')
    const ends = Math.max(...timeline.scenes.map(({ startsAt, durationMs }) => startsAt + durationMs))
    expect(animationAt(timeline, ends)).toMatchObject({ caughtUp: true, board: boards.at(-1) })
  })

  it('効果で捨札に置いたユニットも、その結果の帯の中で捨札へ動かす', () => {
    const discard = (b: WirePerspective): WirePerspective => {
      const placed = withEvents(b, { kind: '命令を実行した', controller: ME, instruction: { kind: 'ゾーンへ置く', card: ENEMY_A.id, action: '捨札に置く', to: '捨札', player: RIVAL } })
      return { ...placed, squares: placed.squares.map((cards) => cards.filter(({ id }) => id !== ENEMY_A.id)) }
    }
    const { timeline } = resolving(duel(), play, discard)
    expect(animationAt(timeline, 1000).act?.act).toMatchObject({ result: { kind: '捨札へ', destroyed: false, falls: [{ card: { id: ENEMY_A.id } }] } })
  })

  it('バトル中に、バトルしていないユニットを手札に戻した時と別のスクエアへ置いた時は、結果の帯から拡大をやめる', () => {
    const ATTACKER = unit('攻め', ME, 41)
    const battling = battleStarted(duel(), ATTACKER, ENEMY_A, { row: 2, column: 0 })
    const returned = resolving(battling, play, (b) => unitReturned(b, ME, ENEMY_B.id))
    const moved = resolving(battling, play, (b) => unitPlaced(b, ME, ENEMY_B.id, { row: 1, column: 2 }))

    for (const { timeline } of [returned, moved]) {
      expect(actAt(timeline, 1000)).toBe('拡大をやめる')
      expect(animationAt(timeline, 1250).battleZoom).toBe(0)
    }
  })
})

describe('動きを減らす設定で、帯が消えた後', () => {
  it('押し上げられる帯も 0.25 秒で消し、消えた後は帯として扱わず、塗り直しも続けない', () => {
    const { timeline } = resolving(duel(), play, (b) => deckShuffled(b, ME))
    const calm = (now: number) => animationAt(timeline, now, { reducedMotion: true })

    expect(calm(1000).bands).toHaveLength(2)
    expect(calm(1000).nextChangeAt).toBe(1000 + BAND_MS.fade)
    expect(calm(1000 + BAND_MS.fade).bands.map(({ band }) => band.text)).toEqual(['自分の山札をシャッフルした'])
    expect(isBandMoving(calm(1000 + BAND_MS.fade).bands, 1000 + BAND_MS.fade, true)).toBe(false)
    // 動きを減らさない時は、0.7 秒かけて上へ動きながら消える。
    expect(isBandMoving(animationAt(timeline, 1000 + BAND_MS.fade).bands, 1000 + BAND_MS.fade, false)).toBe(true)
  })
})

describe('操作ログのまとまりの開閉', () => {
  /** 敵エリアを選んで、2 体にダメージを与えたログ。まとまりの `key` も返す。 */
  const grouped = (board: WirePerspective, amount: number) => {
    const begun = play(board)
    const chose = effectChose(begun, ME, { areaRow: 2 })
    const done = unitDamaged(unitDamaged(chose, ME, ENEMY_A.id, amount), ME, ENEMY_B.id, amount)
    const key = logLines(done).find(({ fold }) => fold?.role === 'まとめ')!.fold!.key
    return { done, key }
  }

  it('入り直して同じログが届いた時は、開いたまとまりを開いたままにする', () => {
    const { done, key } = grouped(duel(), 1000)
    expect(openGroupsWithin(new Set([key]), done.log.length)).toEqual(new Set([key]))
  })

  it('巻き戻した盤面が届いたら、巻き戻された位置のまとまりを閉じ、別の手で同じ位置にできたまとまりを開かない', () => {
    const { key } = grouped(duel(), 1000)
    const rewound = duel()
    const open = openGroupsWithin(new Set([key]), rewound.log.length)
    const { done: other, key: again } = grouped(rewound, 500)

    expect(again).toBe(key)
    expect(open.has(again)).toBe(false)
    expect(logLines(other).filter(({ fold }) => fold?.role === '1体').map(({ text }) => text)).toEqual(['テスト・敵Bに500ダメージ', 'テスト・敵Aに500ダメージ'])
  })

  it('巻き戻されなかった、それより前の位置のまとまりは開いたままにする', () => {
    const { done, key } = grouped(duel(), 1000)
    const { done: later, key: next } = grouped(done, 500)
    const open = openGroupsWithin(new Set([key, next]), done.log.length)
    expect([...open]).toEqual([key])
    expect(later.log.length).toBeGreaterThan(done.log.length)
  })
})

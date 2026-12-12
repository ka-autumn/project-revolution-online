import { indexOfSquare } from '@revolution/engine'
import type { DuelEvent, Orientation, OrientedZone, Player, Progress, WireCardInstance, WirePerspective, WireVisibleCard } from '@revolution/engine'
import { describe, expect, it } from 'vitest'

import { NO_TIMELINE, animationAt, receiveBoards, skipAnimations } from './animation-clock.js'
import type { AnimationTimeline } from './animation-clock.js'
import { orientedCardsOf } from './card-orientation.js'
import { emptyBoard, instance, logged } from './test-support.js'

/*
 * カードの向きの回転（ADR-0080、対戦画面の仕様書の「場面ごと」「リリースフェイズ以外の向きの変化」）。時刻はミリ秒で、
 * 盤面が届いた時刻を 0 とする。
 */

const at = (turn: number, active: Player, phase: Progress['phase']): Progress => ({ turn, active, phase })
const moved = (from: Progress, to: Progress): DuelEvent => ({ kind: '進行が変わった', from, to })
const other = (player: Player): Player => (player === '先攻' ? '後攻' : '先攻')
const DAMAGED: DuelEvent = { kind: 'ダメージを受けた', player: '後攻', amount: 1000 }

/** 盤面に置く 1 枚。`square` は、スクエアに置く時の位置。 */
interface Placed {
  readonly id: number | undefined
  readonly zone: OrientedZone
  readonly player: Player
  readonly orientation: Orientation
  readonly square?: { readonly row: 0 | 1 | 2; readonly column: 0 | 1 | 2 }
  readonly faceDown?: boolean
}

const frozen = (id: number | undefined, zone: OrientedZone, player: Player, rest: Partial<Placed> = {}): Placed => ({
  id,
  zone,
  player,
  orientation: 'フリーズ',
  ...rest,
})

function boardWith(cards: readonly Placed[], events: readonly DuelEvent[], viewer: Player = '先攻'): WirePerspective {
  const empty = emptyBoard(viewer)
  const squares: WireCardInstance[][] = empty.squares.map(() => [])
  const zones = { 先攻: { ...empty.zones.先攻 }, 後攻: { ...empty.zones.後攻 } }
  cards.forEach(({ id, zone, player, orientation, square = { row: 0, column: 0 }, faceDown }, index) => {
    const tracked = id === undefined ? {} : { trackingId: id }
    const card = instance(`札${index}`, player, { orientation })
    if (zone === 'スクエア') squares[indexOfSquare(square)]!.push({ ...card, ...tracked })
    else {
      const shown: WireVisibleCard =
        faceDown === true ? { kind: '見えていない', orientation, ...tracked } : { kind: '見えている', instance: card, ...tracked }
      zones[player][zone] = [...zones[player][zone], shown]
    }
  })
  return { ...empty, squares, zones, log: logged(events) }
}

const turnedTo = (cards: readonly Placed[], ids: readonly (number | undefined)[], orientation: Orientation): readonly Placed[] =>
  cards.map((card) => (ids.includes(card.id) ? { ...card, orientation } : card))

/** `before` を、演出なしで表示した並び。 */
const shown = (before: WirePerspective): AnimationTimeline =>
  receiveBoards(NO_TIMELINE, { perspective: before, animateFrom: before.log.length }, -1000)

/** `cards` を表示している所に、`active` のターンが始まってリリースした盤面が、時刻 0 に届いた並び。 */
function turnStarts(cards: readonly Placed[], active: Player = '先攻', viewer: Player = '先攻'): AnimationTimeline {
  const releasing = cards.filter((card) => card.player === active && card.orientation === 'フリーズ')
  const before = boardWith(cards, [DAMAGED], viewer)
  const after = boardWith(
    cards.map((card) => (releasing.includes(card) ? { ...card, orientation: 'リリース' } : card)),
    [
      DAMAGED,
      moved(at(1, other(active), 'リカバリーフェイズ'), at(2, active, 'リリースフェイズ')),
      // 見えないカードの名指しは届かないので、空にしておく。
      ...(releasing.length === 0 ? [] : [{ kind: 'リリースした', player: active, released: [{ zone: 'スマッシュゾーン', count: 1, cards: [] }] } as const]),
    ],
    viewer,
  )
  return receiveBoards(shown(before), { perspective: after, phaseBreaks: [], animateFrom: 1 }, 0)
}

/** `cards` を表示している所に、`next` の盤面が、見出しもカットインも無く、時刻 0 に届いた並び。 */
function boardChanges(cards: readonly Placed[], next: readonly Placed[]): AnimationTimeline {
  return receiveBoards(shown(boardWith(cards, [DAMAGED])), { perspective: boardWith(next, [DAMAGED, DAMAGED]), phaseBreaks: [], animateFrom: 1 }, 0)
}

/** カードごとの、回り始める時刻。並びは回り始める順。 */
const startsOf = (timeline: AnimationTimeline): readonly (readonly [number, number])[] =>
  timeline.rotations.map(({ card, startsAt }) => [card, startsAt] as const)

const orientationsAt = (timeline: AnimationTimeline, now: number, reduced = false): readonly Orientation[] =>
  [...orientedCardsOf(animationAt(timeline, now, { reducedMotion: reduced }).board!).values()].map(({ orientation }) => orientation)

const turningAt = (timeline: AnimationTimeline, now: number, reduced = false): readonly number[] => [...animationAt(timeline, now, { reducedMotion: reduced }).rotations.keys()]

/** 4 つのゾーンに、両者のフリーズしたカードとリリース状態のカードを 1 枚ずつ置く。先攻は 1〜8、後攻は 11〜18。 */
const EVERYWHERE: readonly Placed[] = (['先攻', '後攻'] as const).flatMap((player, side) =>
  (['スクエア', 'トラップゾーン', 'エネルギーゾーン', 'スマッシュゾーン'] as const).flatMap((zone, index) => {
    const id = side * 10 + index * 2 + 1
    const rest = { square: { row: 1, column: side === 0 ? 0 : 2 } as const, faceDown: zone === 'スマッシュゾーン' || zone === 'トラップゾーン' }
    return [frozen(id, zone, player, rest), { ...frozen(id + 1, zone, player, rest), orientation: 'リリース' } as const]
  }),
)

describe('リリースフェイズに回るカード', () => {
  it('アクティブプレイヤーの、4 つのゾーンのリリースしたカードだけが、裏向きも含めて回る（総合ルール 第3部 第5章 1）', () => {
    expect(startsOf(turnStarts(EVERYWHERE, '先攻')).map(([card]) => card)).toEqual([1, 3, 5, 7])
  })

  it('相手のターンでは、相手のリリースしたカードだけが回る（総合ルール 第3部 第5章 1）', () => {
    expect(startsOf(turnStarts(EVERYWHERE, '後攻')).map(([card]) => card)).toEqual([11, 13, 15, 17])
  })

  it('非アクティブプレイヤーのカードの向きも変化した時、順番にずらすのはアクティブプレイヤーのカードだけになる（総合ルール 第3部 第5章 1）', () => {
    const before = boardWith(EVERYWHERE, [DAMAGED])
    const after = boardWith(
      EVERYWHERE.map((card) => ({ ...card, orientation: 'リリース' })),
      [
        DAMAGED,
        moved(at(1, '後攻', 'リカバリーフェイズ'), at(2, '先攻', 'リリースフェイズ')),
        { kind: 'リリースした', player: '先攻', released: [{ zone: 'スマッシュゾーン', count: 1, cards: [] }] },
      ],
    )
    const timeline = receiveBoards(shown(before), { perspective: after, phaseBreaks: [], animateFrom: 1 }, 0)

    expect(new Map(startsOf(timeline))).toEqual(new Map([[11, 0], [13, 0], [15, 0], [17, 0], [1, 500], [3, 650], [5, 800], [7, 950]]))
  })

  const CORNERS: readonly Placed[] = ([0, 1, 2] as const).flatMap((row) =>
    ([0, 1, 2] as const).map((column) => frozen(row * 3 + column, 'スクエア', '先攻', { square: { row, column } })),
  )

  it('スクエアどうしは、見る人の画面の左上から右下へ回る', () => {
    expect(startsOf(turnStarts(CORNERS, '先攻', '先攻')).map(([card]) => card)).toEqual([6, 7, 8, 3, 4, 5, 0, 1, 2])
    expect(startsOf(turnStarts(CORNERS, '先攻', '後攻')).map(([card]) => card)).toEqual([2, 1, 0, 5, 4, 3, 8, 7, 6])
  })

  it('ゾーンの中は、届いた並びの順に回る', () => {
    const cards = [frozen(9, 'エネルギーゾーン', '先攻'), frozen(4, 'エネルギーゾーン', '先攻'), frozen(6, 'エネルギーゾーン', '先攻')]
    expect(startsOf(turnStarts(cards)).map(([card]) => card)).toEqual([9, 4, 6])
  })
})

describe('リリースフェイズの回転の時刻', () => {
  const energies = (count: number): readonly Placed[] => Array.from({ length: count }, (_, index) => frozen(index, 'エネルギーゾーン', '先攻'))

  it.each([
    { count: 1, step: 0 },
    { count: 2, step: 150 },
    { count: 5, step: 150 },
    { count: 20, step: 600 / 19 },
  ])('$count 枚なら、0.5 秒から $step ミリ秒ずつずらして回り始め、1.5 秒までに全部が回り終わる', ({ count, step }) => {
    const timeline = turnStarts(energies(count))
    const starts = startsOf(timeline).map(([, startsAt]) => startsAt)

    expect(starts).toHaveLength(count)
    starts.forEach((startsAt, index) => expect(startsAt).toBeCloseTo(500 + step * index))
    expect(Math.max(...starts) + 400).toBeLessThanOrEqual(1500)
    expect(animationAt(timeline, 1500)).toMatchObject({ caughtUp: true, nextChangeAt: undefined })
    expect(turningAt(timeline, 1500)).toEqual([])
    expect(new Set(orientationsAt(timeline, 1500))).toEqual(new Set(['リリース']))
  })

  it('順番が来るまではフリーズの向きで、順番が来たカードから回り、0.4 秒で回り終わる', () => {
    const timeline = turnStarts(energies(3))

    expect(orientationsAt(timeline, 0)).toEqual(['フリーズ', 'フリーズ', 'フリーズ'])
    expect(orientationsAt(timeline, 499)).toEqual(['フリーズ', 'フリーズ', 'フリーズ'])
    expect(turningAt(timeline, 499)).toEqual([])
    expect(orientationsAt(timeline, 500)).toEqual(['リリース', 'フリーズ', 'フリーズ'])
    expect(turningAt(timeline, 500)).toEqual([0])
    expect(orientationsAt(timeline, 650)).toEqual(['リリース', 'リリース', 'フリーズ'])
    expect(turningAt(timeline, 800)).toEqual([0, 1, 2])
    expect(turningAt(timeline, 900)).toEqual([1, 2])
    expect(animationAt(timeline, 900).rotations.get(1)!.elapsed).toBe(250)
  })

  it('次に描き直す時刻は、次の 1 枚が回り始める時刻になる', () => {
    const timeline = turnStarts(energies(2))

    expect(animationAt(timeline, 0).nextChangeAt).toBe(500)
    expect(animationAt(timeline, 500).nextChangeAt).toBe(650)
    expect(animationAt(timeline, 650).nextChangeAt).toBe(1050)
  })

  it('フリーズしたカードが 1 枚も無いターンは、見出しだけを表示する', () => {
    const timeline = turnStarts(turnedTo(energies(2), [0, 1], 'リリース'))

    expect(timeline.rotations).toEqual([])
    expect(animationAt(timeline, 600).headings.map(({ text }) => text)).toEqual(['第2ターン：自分のターン', 'リリースフェイズ'])
    expect(orientationsAt(timeline, 0)).toEqual(['リリース', 'リリース'])
  })

  it('動きを減らす設定では、0.5 秒に全部の向きを一度に切り替え、回さない', () => {
    const timeline = turnStarts(energies(3))

    expect(orientationsAt(timeline, 499, true)).toEqual(['フリーズ', 'フリーズ', 'フリーズ'])
    expect(animationAt(timeline, 499, { reducedMotion: true }).nextChangeAt).toBe(500)
    expect(orientationsAt(timeline, 500, true)).toEqual(['リリース', 'リリース', 'リリース'])
    expect(turningAt(timeline, 700, true)).toEqual([])
  })

  it('エネルギー・スマッシュを枚数で表示する時は、その 2 つを 0.5 秒に一度に切り替え、スクエア・トラップは順に回す', () => {
    const cards = [
      frozen(1, 'スクエア', '先攻'),
      frozen(2, 'トラップゾーン', '先攻'),
      frozen(3, 'エネルギーゾーン', '先攻'),
      frozen(4, 'エネルギーゾーン', '先攻'),
      frozen(5, 'スマッシュゾーン', '先攻', { faceDown: true }),
    ]
    const timeline = turnStarts(cards)
    const frameAt = (now: number) => animationAt(timeline, now, { zonesAsCounts: true })
    const stateAt = (now: number) => [...orientedCardsOf(frameAt(now).board!).values()].map(({ orientation }) => orientation)

    expect(stateAt(499)).toEqual(['フリーズ', 'フリーズ', 'フリーズ', 'フリーズ', 'フリーズ'])
    expect(stateAt(500)).toEqual(['リリース', 'フリーズ', 'リリース', 'リリース', 'リリース'])
    expect([...frameAt(500).rotations.keys()]).toEqual([1])
    expect([...frameAt(650).rotations.keys()]).toEqual([1, 2])
  })

  it('追跡の識別子が無い盤面では、回さずに、リリースした盤面をすぐに表示する', () => {
    const timeline = turnStarts([frozen(undefined, 'エネルギーゾーン', '先攻'), frozen(undefined, 'スクエア', '先攻')])
    const board = animationAt(timeline, 0).board!

    expect(timeline.rotations).toEqual([])
    expect(board.zones.先攻.エネルギーゾーン[0]).toMatchObject({ instance: { orientation: 'リリース' } })
    expect(board.squares[0]![0]!.orientation).toBe('リリース')
  })

  it('回っている途中で飛ばすと、回りかけのカードも順番を待つカードも残さず、リリースした盤面を表示する', () => {
    const skipped = skipAnimations(turnStarts(energies(5)), 700)

    expect(turningAt(skipped, 700)).toEqual([])
    expect(new Set(orientationsAt(skipped, 700))).toEqual(new Set(['リリース']))
    expect(animationAt(skipped, 700).nextChangeAt).toBeUndefined()
  })
})

describe('リリースフェイズ以外の向きの変化', () => {
  const CARDS: readonly Placed[] = [
    { ...frozen(1, 'エネルギーゾーン', '先攻'), orientation: 'リリース' },
    { ...frozen(2, 'エネルギーゾーン', '先攻'), orientation: 'リリース' },
    frozen(3, 'スクエア', '後攻', { square: { row: 1, column: 1 } }),
  ]

  it('向きが変化したカードだけが、自分のものも相手のものも、盤面に切り替えた時に同時に 0.4 秒で回る', () => {
    const timeline = boardChanges(CARDS, turnedTo(turnedTo(CARDS, [1], 'フリーズ'), [3], 'リリース'))

    expect(new Set(turningAt(timeline, 0))).toEqual(new Set([1, 3]))
    expect(orientedCardsOf(animationAt(timeline, 0).board!).get(1)!.orientation).toBe('フリーズ')
    expect(orientedCardsOf(animationAt(timeline, 0).board!).get(3)!.orientation).toBe('リリース')
    expect(turningAt(timeline, 399)).toHaveLength(2)
    expect(turningAt(timeline, 400)).toEqual([])
  })

  it('新しく置かれたカードと、場所が変化したカードは回らない', () => {
    const next = [
      { ...CARDS[0]!, zone: 'トラップゾーン', orientation: 'フリーズ' } as const,
      CARDS[1]!,
      { ...CARDS[2]!, square: { row: 1, column: 2 }, orientation: 'リリース' } as const,
      frozen(4, 'エネルギーゾーン', '先攻'),
    ]

    expect(turningAt(boardChanges(CARDS, next), 0)).toEqual([])
  })

  it('回っている間も、最後の盤面に追いついているので、操作を待たせない', () => {
    expect(animationAt(boardChanges(CARDS, turnedTo(CARDS, [1], 'フリーズ')), 0)).toMatchObject({ caughtUp: true, nextChangeAt: 400 })
  })

  it('回っている間に次の盤面が届いても、回りかけのカードは時計どおりに最後まで回る', () => {
    const first = boardChanges(CARDS, turnedTo(CARDS, [1], 'フリーズ'))
    const both = boardWith(turnedTo(CARDS, [1, 2], 'フリーズ'), [DAMAGED, DAMAGED, DAMAGED])
    const timeline = receiveBoards(first, { perspective: both, phaseBreaks: [], animateFrom: 2 }, 150)

    expect(animationAt(timeline, 150).rotations).toEqual(new Map([[1, { startedAt: 0, elapsed: 150 }], [2, { startedAt: 150, elapsed: 0 }]]))
    expect(turningAt(timeline, 400)).toEqual([2])
    expect(turningAt(timeline, 550)).toEqual([])
  })

  it('回っている間に向きがまた変化したカードは新しい回転を始め、場所が変化したカードは回転をやめる', () => {
    const first = boardChanges(CARDS, turnedTo(CARDS, [1, 2], 'フリーズ'))
    const next = [CARDS[0]!, { ...CARDS[1]!, zone: 'トラップゾーン', orientation: 'フリーズ' } as const, CARDS[2]!]
    const timeline = receiveBoards(first, { perspective: boardWith(next, [DAMAGED, DAMAGED, DAMAGED]), phaseBreaks: [], animateFrom: 2 }, 100)

    expect(animationAt(timeline, 100).rotations).toEqual(new Map([[1, { startedAt: 100, elapsed: 0 }]]))
  })

  it('回っている間に場所を離れたカードは、元の場所に同じ向きで戻っても、やめた回転を再開しない', () => {
    const turned = turnedTo(CARDS, [1], 'フリーズ')
    const away = [{ ...turned[0]!, zone: 'トラップゾーン' } as const, ...turned.slice(1)]
    const left = receiveBoards(boardChanges(CARDS, turned), { perspective: boardWith(away, [DAMAGED, DAMAGED, DAMAGED]), animateFrom: 2 }, 100)
    const back = receiveBoards(left, { perspective: boardWith(turned, [DAMAGED, DAMAGED, DAMAGED, DAMAGED]), animateFrom: 3 }, 200)

    expect(turningAt(back, 200)).toEqual([])
  })

  it('同じスクエアで支配者と向きが同時に変化したカードは回らない', () => {
    const next = [CARDS[0]!, CARDS[1]!, { ...CARDS[2]!, player: '先攻', orientation: 'リリース' } as const]

    expect(turningAt(boardChanges(CARDS, next), 0)).toEqual([])
  })

  it('演出の間に届いた分は、その盤面に切り替えた時に回り始める', () => {
    const playing = turnStarts(CARDS)
    const latest = boardWith(turnedTo(CARDS, [1], 'フリーズ'), [...animationAt(playing, 0).arrivedBoard!.log.map(({ event }) => event as DuelEvent), DAMAGED])
    const timeline = receiveBoards(playing, { perspective: latest, phaseBreaks: [], animateFrom: 2 }, 100)

    expect(turningAt(timeline, 1499)).toEqual([])
    expect(animationAt(timeline, 1500)).toMatchObject({ caughtUp: true })
    expect(turningAt(timeline, 1500)).toEqual([1])
  })

  it('表示しないまま次の盤面へ進む間に向きが往復したカードは、回らない', () => {
    const playing = turnStarts(CARDS)
    const log = animationAt(playing, 0).arrivedBoard!.log.map(({ event }) => event as DuelEvent)
    const turned = receiveBoards(playing, { perspective: boardWith(turnedTo(CARDS, [1], 'フリーズ'), [...log, DAMAGED]), phaseBreaks: [], animateFrom: 2 }, 100)
    const back = receiveBoards(turned, { perspective: boardWith(CARDS, [...log, DAMAGED, DAMAGED]), phaseBreaks: [], animateFrom: 3 }, 200)

    expect(turningAt(back, 1500)).toEqual([])
  })

  it('巻き戻した時・入り直した時・飛ばした時・動きを減らす設定・追跡の識別子が無い盤面では、回さずに切り替える', () => {
    const turned = turnedTo(CARDS, [1], 'フリーズ')
    const timeline = boardChanges(CARDS, turned)
    const rewound = receiveBoards(timeline, { perspective: boardWith(CARDS, [DAMAGED]), phaseBreaks: [], animateFrom: 1 }, 100)
    const rejoined = receiveBoards(NO_TIMELINE, { perspective: boardWith(turned, [DAMAGED]), animateFrom: 1 }, 0)
    const untracked = CARDS.map((card) => ({ ...card, id: undefined }))

    expect(turningAt(rewound, 100)).toEqual([])
    expect(turningAt(rejoined, 0)).toEqual([])
    expect(turningAt(skipAnimations(timeline, 0), 0)).toEqual([])
    expect(turningAt(timeline, 0, true)).toEqual([])
    expect(orientationsAt(timeline, 0, true)).toContain('フリーズ')
    expect(turningAt(boardChanges(untracked, turnedTo(untracked, [undefined], 'フリーズ')), 0)).toEqual([])
  })
})

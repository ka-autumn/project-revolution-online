import type { DuelEvent, LoggedInstruction, Player, Progress, WirePerspective, WireVisibleCard } from '@revolution/engine'
import { describe, expect, it } from 'vitest'

import { NO_TIMELINE, animationAt, receiveBoards, skipAnimations } from './animation-clock.js'
import type { AnimationTimeline } from './animation-clock.js'
import { drawGlow, drawLift, drawProgress, fanOf } from './card-draw.js'
import { emptyBoard, instance, logged, withZone } from './test-support.js'

/*
 * カードを引いた時の移動と光の時刻（ADR-0080、対戦画面の仕様書の「カードを引いた時の移動と光」）。時刻はミリ秒で、
 * 盤面が届いた時刻を 0 とする。見る人は先攻である。
 */

const DAMAGED: DuelEvent = { kind: 'ダメージを受けた', player: '後攻', amount: 1000 }
const at = (turn: number, active: Player, phase: Progress['phase']): Progress => ({ turn, active, phase })
const drawPhase = (active: Player, turn = 2): DuelEvent => ({
  kind: '進行が変わった',
  from: at(turn, active, 'リリースフェイズ'),
  to: at(turn, active, 'ドローフェイズ'),
})
const opened: DuelEvent = { kind: '進行が変わった', from: undefined, to: at(1, '先攻', 'リリースフェイズ') }
const ordered = (instruction: LoggedInstruction, controller: Player = '先攻'): DuelEvent => ({ kind: '命令を実行した', controller, instruction })
const drew = (player: Player, cards: readonly string[]): DuelEvent => ordered({ kind: 'カードを引く', player, count: cards.length, cards }, player)

const seen = (id: string, owner: Player = '先攻'): WireVisibleCard => ({ kind: '見えている', instance: instance(id, owner) })
const hidden = (trackingId?: number): WireVisibleCard => ({ kind: '見えていない', orientation: 'リリース', ...(trackingId === undefined ? {} : { trackingId }) })

interface Hands {
  readonly own?: readonly string[]
  readonly opponent?: readonly (number | undefined)[]
  readonly ownPlan?: string
  readonly opponentPlan?: string
}

function boardOf({ own = [], opponent = [], ownPlan, opponentPlan }: Hands, events: readonly DuelEvent[]): WirePerspective {
  const board = [
    ['先攻', '手札', own.map((id) => seen(id))],
    ['後攻', '手札', opponent.map((id) => hidden(id))],
    ['先攻', 'プランゾーン', ownPlan === undefined ? [] : [seen(ownPlan)]],
    ['後攻', 'プランゾーン', opponentPlan === undefined ? [] : [seen(opponentPlan, '後攻')]],
  ] as const
  return { ...board.reduce<WirePerspective>((made, [player, zone, cards]) => withZone(made, player, zone, cards), emptyBoard('先攻')), log: logged(events) }
}

/** `before` を演出なしで表示している所に、`events` を積んだ `after` が、時刻 0 に届いた並び。 */
function arrives(before: Hands, after: Hands, events: readonly DuelEvent[]): AnimationTimeline {
  const shown = receiveBoards(NO_TIMELINE, { perspective: boardOf(before, [DAMAGED]), animateFrom: 1 }, -1000)
  return receiveBoards(shown, { perspective: boardOf(after, [DAMAGED, ...events]), phaseBreaks: [], animateFrom: 1 }, 0)
}

/** 続けて届いた盤面。 */
const then = (timeline: AnimationTimeline, after: Hands, events: readonly DuelEvent[], now: number): AnimationTimeline => {
  const log = timeline.scenes.at(-1)!.board.log.map(({ event }) => event as DuelEvent)
  return receiveBoards(timeline, { perspective: boardOf(after, [...log, ...events]), phaseBreaks: [], animateFrom: log.length }, now)
}

/** 動くカードの、持ち主・カード・動き始める時刻。 */
const startsOf = (timeline: AnimationTimeline) => timeline.draws.map(({ player, card, startsAt }) => [player, card, startsAt])
const statesAt = (timeline: AnimationTimeline, now: number, reducedMotion = false) =>
  animationAt(timeline, now, { reducedMotion }).draws.map(({ index, state }) => [index, state])
const faceUpOf = (timeline: AnimationTimeline): readonly (string | undefined)[] => timeline.draws.map(({ faceUp }) => faceUp?.id)

describe('ドローフェイズ（総合ルール 第3部 第6章 1-1）', () => {
  const mine = () => arrives({ own: ['あ', 'い'] }, { own: ['あ', 'い', 'う'] }, [drawPhase('先攻'), { kind: 'カードを引いた', player: '先攻', card: 'う' }])
  const theirs = () => arrives({ opponent: [1, 2] }, { opponent: [1, 2, 3] }, [drawPhase('後攻'), { kind: 'カードを引いた', player: '後攻', card: undefined }])

  it('自分が引いた 1 枚は、0.5 秒に手札へ着き、2 秒まで光る', () => {
    expect(startsOf(mine())).toEqual([['先攻', 'う', 0]])
    expect(statesAt(mine(), 0)).toEqual([[2, '移動中']])
    expect(statesAt(mine(), 499)).toEqual([[2, '移動中']])
    expect(statesAt(mine(), 500)).toEqual([[2, '光']])
    expect(statesAt(mine(), 1999)).toEqual([[2, '光']])
    expect(statesAt(mine(), 2000)).toEqual([])
  })

  it('相手が引いた 1 枚は、手札の右端へ動き、着いた後は光らない', () => {
    expect(startsOf(theirs())).toEqual([['後攻', 3, 0]])
    expect(statesAt(theirs(), 499)).toEqual([[2, '移動中']])
    expect(statesAt(theirs(), 500)).toEqual([])
  })

  it('着く時刻と光り終わる時刻に描き直し、場面の長さは 2 秒のまま変化しない', () => {
    expect(animationAt(mine(), 0).nextChangeAt).toBe(500)
    expect(animationAt(mine(), 500).nextChangeAt).toBe(2000)
    expect(animationAt(mine(), 1999).caughtUp).toBe(false)
    expect(animationAt(mine(), 2000)).toMatchObject({ caughtUp: true, nextChangeAt: undefined })
  })

  it('先攻の第 1 ターンのようにドローフェイズが無い時（総合ルール 第3部 第6章 1-2）と、山札が無くて引けなかった時は、動かさない', () => {
    const skipped: DuelEvent = { kind: '進行が変わった', from: at(1, '先攻', 'リリースフェイズ'), to: at(1, '先攻', 'エネルギーフェイズ') }
    expect(startsOf(arrives({ own: ['あ'] }, { own: ['あ'] }, [skipped]))).toEqual([])
    expect(startsOf(arrives({ own: ['あ'] }, { own: ['あ'] }, [drawPhase('先攻')]))).toEqual([])
  })

  it('引いた後、同じ盤面のうちに手札から出ていたカードは動かさない', () => {
    expect(startsOf(arrives({ own: ['あ'] }, { own: ['あ'] }, [drawPhase('先攻'), { kind: 'カードを引いた', player: '先攻', card: 'う' }]))).toEqual([])
  })

  it('相手の手札に追跡の識別子が無い時（古いサーバ）は、動かさない', () => {
    expect(startsOf(arrives({ opponent: [undefined] }, { opponent: [undefined, undefined] }, [drawPhase('後攻'), { kind: 'カードを引いた', player: '後攻', card: undefined }]))).toEqual([])
  })

  it('動きを減らす設定の端末では、動かさず光らせず、着いた状態にする', () => {
    expect(statesAt(mine(), 0, true)).toEqual([[2, '着いた']])
    expect(statesAt(mine(), 600, true)).toEqual([[2, '着いた']])
  })
})

describe('プランゾーンのカードを引いた時（総合ルール 第2部 第21章 3-1・3-3）', () => {
  it('自分も相手も、表向きのまま動かす', () => {
    const mine = arrives({ ownPlan: 'う' }, { own: ['う'] }, [drawPhase('先攻'), { kind: 'カードを引いた', player: '先攻', card: 'う' }])
    const theirs = arrives({ opponent: [1], opponentPlan: 'ウ' }, { opponent: [1, 2] }, [drawPhase('後攻'), { kind: 'カードを引いた', player: '後攻', card: 'ウ' }])

    expect(faceUpOf(mine)).toEqual(['う'])
    expect(faceUpOf(theirs)).toEqual(['ウ'])
  })

  it('効果で 2 枚引いた時は、1 枚目だけを表向きにする', () => {
    expect(faceUpOf(arrives({ ownPlan: 'う' }, { own: ['う', 'え'] }, [drew('先攻', ['う', 'え'])]))).toEqual(['う', undefined])
    // 相手の 2 枚目の名指しは届かない。
    const theirs = ordered({ kind: 'カードを引く', player: '後攻', count: 2, cards: ['ウ'] }, '後攻')
    expect(faceUpOf(arrives({ opponentPlan: 'ウ' }, { opponent: [1, 2] }, [theirs]))).toEqual(['ウ', undefined])
  })

  it('引く前に山札をシャッフルするかプランを裏返した時は、同じカードを引いても裏向きで動かす', () => {
    const shuffled = ordered({ kind: '山札をシャッフルする', withPlan: true })
    const turned = ordered({ kind: 'プランを裏返す', player: '先攻' })
    for (const event of [shuffled, turned]) {
      expect(faceUpOf(arrives({ ownPlan: 'う' }, { own: ['う'] }, [event, drew('先攻', ['う'])]))).toEqual([undefined])
    }
  })

  it('相手が引いたプランのカードを捨て、別のカードを手札に加えた時は、枚数が引いた分だけ増えていても、裏向きで動かす', () => {
    const added = ordered({ kind: 'ゾーンへ置く', card: 'エ', action: '手札に加える', to: '手札', player: '後攻' }, '後攻')
    const drewPlan = ordered({ kind: 'カードを引く', player: '後攻', count: 1, cards: ['ウ'] }, '後攻')
    expect(faceUpOf(arrives({ opponentPlan: 'ウ' }, { opponent: [5] }, [drewPlan, added]))).toEqual([undefined])
  })

  it('相手の手札がほかにも増減していて、どれがプランのカードか言えない時は、裏向きで動かす', () => {
    const timeline = arrives({ opponent: [1, 2], opponentPlan: 'ウ' }, { opponent: [5, 6] }, [
      drawPhase('後攻'),
      { kind: 'カードを引いた', player: '後攻', card: 'ウ' },
    ])
    expect(faceUpOf(timeline)).toEqual([undefined])
  })
})

describe('デュエル開始の初手（総合ルール 第2部 第21章 4-1）', () => {
  const OWN = ['あ', 'い', 'う', 'え', 'お']
  const dealt = (beforeDealing: WirePerspective | undefined): AnimationTimeline =>
    receiveBoards(NO_TIMELINE, { perspective: boardOf({ own: OWN, opponent: [1, 2, 3, 4, 5] }, [opened]), phaseBreaks: [], beforeDealing, animateFrom: 0 }, 0)

  it('両者の 5 枚を、手札の左から 0.2 秒ずつずらして同時に動かし、光らせずに 1.3 秒に終わる', () => {
    const timeline = dealt(boardOf({}, []))

    expect(startsOf(timeline)).toEqual([
      ...OWN.map((card, index) => ['先攻', card, index * 200]),
      ...[1, 2, 3, 4, 5].map((card, index) => ['後攻', card, index * 200]),
    ])
    const each = [[1, '移動中'], [2, '移動中'], [3, '移動中'], [4, '待ち']]
    expect(statesAt(timeline, 600)).toEqual([...each, ...each])
    expect(statesAt(timeline, 1299)).toEqual([[4, '移動中'], [4, '移動中']])
    expect(statesAt(timeline, 1300)).toEqual([])
    expect(animationAt(timeline, 2999).caughtUp).toBe(false)
  })

  it('配る前の盤面が届かない時（古いサーバ）は、動かさない', () => {
    expect(startsOf(dealt(undefined))).toEqual([])
  })
})

describe('効果で引いた時', () => {
  const hand = (count: number): readonly string[] => Array.from({ length: count }, (_, index) => `引${index}`)
  const drawing = (count: number): AnimationTimeline => arrives({}, { own: hand(count) }, [drew('先攻', hand(count))])

  it('0.2 秒と「0.6 秒 ÷（枚数 − 1）」の短いほうずつずらし、何枚でも 1.1 秒までに着く', () => {
    expect(startsOf(drawing(1)).map(([, , start]) => start)).toEqual([0])
    expect(startsOf(drawing(2)).map(([, , start]) => start)).toEqual([0, 200])
    expect(startsOf(drawing(5)).map(([, , start]) => start)).toEqual([0, 150, 300, 450, 600])
    expect(statesAt(drawing(5), 1100).map(([, state]) => state)).toEqual(Array(5).fill('光'))
  })

  it('引いたうちの何枚かが同じ盤面のうちに手札から出ていても、引いた枚数の合計で間隔を計算する', () => {
    expect(startsOf(arrives({}, { own: hand(3) }, [drew('先攻', hand(5))])).map(([, , start]) => start)).toEqual([0, 150, 300])
  })

  it('引いて山札へ戻したカードを同じ盤面のうちに引き直しても、1 枚だけを動かす', () => {
    expect(startsOf(arrives({}, { own: ['う'] }, [drew('先攻', ['う']), drew('先攻', ['う'])]))).toEqual([['先攻', 'う', 0]])
  })

  it('何枚でも、1 枚目の動き始めから 2 秒に、全部が光り終わる', () => {
    expect(statesAt(drawing(5), 1999)).toHaveLength(5)
    expect(statesAt(drawing(5), 2000)).toEqual([])
  })

  it('1 つの盤面で 2 つの効果が引いた時は、続けて引いたものとしてずらす', () => {
    expect(startsOf(arrives({}, { own: hand(3) }, [drew('先攻', ['引0']), drew('先攻', ['引1', '引2'])])).map(([, , start]) => start)).toEqual([0, 200, 400])
  })

  it('操作を待たせない。行える手を表示する時刻は、引かない時と同じになる', () => {
    const caughtUpAt = (events: readonly DuelEvent[], after: Hands) => {
      const timeline = arrives({}, after, events)
      let now = 0
      while (!animationAt(timeline, now).caughtUp) now = animationAt(timeline, now).nextChangeAt!
      return now
    }
    const resolved = { kind: '能力を解決した', controller: '先攻', source: undefined, via: '起動' } as DuelEvent
    const damaged = ordered({ kind: 'プレイヤーにダメージを与える', player: '後攻', amount: 1000 })

    expect(caughtUpAt([resolved, damaged], {})).toBe(2000)
    expect(caughtUpAt([resolved, drew('先攻', hand(5))], { own: hand(5) })).toBe(2000)
    // カットインの無い盤面でも、届いてすぐ手を表示する。
    expect(animationAt(drawing(2), 0).caughtUp).toBe(true)
  })

  it('相手が引いた枚数が手札より多い時は、手札の枚数だけを右端から動かす', () => {
    const drewThree = ordered({ kind: 'カードを引く', player: '後攻', count: 3, cards: [] }, '後攻')
    expect(startsOf(arrives({ opponent: [1] }, { opponent: [7, 8] }, [drewThree]))).toEqual([['後攻', 7, 0], ['後攻', 8, 200]])
    expect(startsOf(arrives({ opponent: [1] }, { opponent: [1, 2, 3, 4] }, [drewThree])).map(([, card]) => card)).toEqual([2, 3, 4])
  })

  it('「引く」以外で手札に加わったカードは動かさない', () => {
    const returned = ordered({ kind: 'ゾーンへ置く', card: 'う', action: '手札に加える', to: '手札', player: '先攻' })
    expect(startsOf(arrives({}, { own: ['う'] }, [returned]))).toEqual([])
  })
})

describe('動いている間に次の盤面が届いた時', () => {
  const drewThree = ordered({ kind: 'カードを引く', player: '後攻', count: 3, cards: [] }, '後攻')

  it('手札にあるカードは、時計どおりに最後まで進む', () => {
    const timeline = then(arrives({}, { own: ['う'] }, [drew('先攻', ['う'])]), { own: ['う'] }, [DAMAGED], 200)

    expect(startsOf(timeline)).toEqual([['先攻', 'う', 0]])
    expect(statesAt(timeline, 200)).toEqual([[0, '移動中']])
    expect(statesAt(timeline, 500)).toEqual([[0, '光']])
  })

  it('手札から無くなったカードはやめ、後の盤面で手札に戻っても再開しない', () => {
    const left = then(arrives({}, { own: ['う'] }, [drew('先攻', ['う'])]), {}, [DAMAGED], 200)
    expect(statesAt(left, 200)).toEqual([])

    expect(statesAt(then(left, { own: ['う'] }, [DAMAGED], 300), 300)).toEqual([])
  })

  it('相手の手札の識別子が振り直されたら、まだ着いていない分を、残った手札の右端へ動かし続ける', () => {
    const first = arrives({ opponent: [1] }, { opponent: [1, 2, 3, 4] }, [drewThree])
    // 0.6 秒には 1 枚目が着いている。残りの 2 枚が続く。
    const timeline = then(first, { opponent: [11, 12, 13] }, [DAMAGED], 600)

    expect(animationAt(timeline, 600).draws.map(({ index, key, startsAt }) => [index, key, startsAt])).toEqual([
      [1, first.draws[1]!.key, 200],
      [2, first.draws[2]!.key, 400],
    ])
  })

  it('相手が続けて引いたカードが手札に残っていない時は、動いている途中のカードに、もう 1 つの移動を重ねない', () => {
    const drewOne = ordered({ kind: 'カードを引く', player: '後攻', count: 1, cards: [] }, '後攻')
    const timeline = then(arrives({}, { opponent: [1] }, [drewOne]), { opponent: [1] }, [drewOne], 100)

    expect(startsOf(timeline)).toEqual([['後攻', 1, 0]])
  })

  it('自分が動いている途中のカードを引き直した時は、新しい移動だけを表示する', () => {
    const timeline = then(arrives({}, { own: ['う'] }, [drew('先攻', ['う'])]), { own: ['う'] }, [drew('先攻', ['う'])], 100)

    expect(animationAt(timeline, 100).draws.map(({ startsAt }) => startsAt)).toEqual([100])
  })

  it('相手のプランゾーンにあったカードが動いている途中に、手札の識別子が振り直されたら、裏向きで動かし続ける。手札の外で見えていたら、やめる', () => {
    const first = arrives({ opponent: [1], opponentPlan: 'ウ' }, { opponent: [1, 2] }, [{ kind: 'カードを引いた', player: '後攻', card: 'ウ' }])
    expect(faceUpOf(first)).toEqual(['ウ'])

    const renumbered = then(first, { opponent: [11, 12] }, [DAMAGED], 100)
    expect(animationAt(renumbered, 100).draws.map(({ index, faceUp }) => [index, faceUp])).toEqual([[1, undefined]])

    const log = first.scenes.at(-1)!.board.log.map(({ event }) => event as DuelEvent)
    const discarded = withZone(boardOf({ opponent: [11] }, [...log, DAMAGED]), '後攻', '捨札', [seen('ウ', '後攻')])
    const left = receiveBoards(first, { perspective: discarded, phaseBreaks: [], animateFrom: log.length }, 100)
    expect(statesAt(left, 100)).toEqual([])
  })

  it('残った相手の手札が足りなければ、入る分だけを動かし続ける', () => {
    const timeline = then(arrives({}, { opponent: [1, 2, 3] }, [drewThree]), { opponent: [11] }, [DAMAGED], 100)

    expect(animationAt(timeline, 100).draws.map(({ index, startsAt }) => [index, startsAt])).toEqual([[0, 400]])
  })

  it('終わった移動は、次の盤面が届いた時に捨てる', () => {
    const timeline = then(arrives({}, { own: ['う'] }, [drew('先攻', ['う'])]), { own: ['う'] }, [DAMAGED], 2000)
    expect(timeline.draws).toEqual([])
  })
})

describe('演出を打ち切る時', () => {
  it('飛ばした時・巻き戻した時・入り直した時は、動きかけのカードも光りかけのカードも残らない', () => {
    const timeline = arrives({}, { own: ['う', 'え'] }, [drew('先攻', ['う', 'え'])])
    const rewound = receiveBoards(timeline, { perspective: boardOf({}, [DAMAGED]), phaseBreaks: [], animateFrom: 1 }, 100)
    const rejoined = receiveBoards(NO_TIMELINE, { perspective: boardOf({ own: ['う', 'え'] }, [DAMAGED, drew('先攻', ['う', 'え'])]), animateFrom: 2 }, 0)

    for (const stopped of [skipAnimations(timeline, 100), rewound, rejoined]) {
      expect(stopped.draws).toEqual([])
      expect(animationAt(stopped, 100)).toMatchObject({ draws: [], nextChangeAt: undefined })
    }
  })
})

describe('途中の値', () => {
  const draw = { begunAt: 0, startsAt: 0, glows: true }

  it('移動は、始めが速く、終わりが遅い', () => {
    expect([0, 250, 500].map((now) => drawProgress(draw, now))).toEqual([0, 0.875, 1])
  })

  it('光は、着いてから立ち上がり、1.4 秒まで保ち、2 秒に無くなる', () => {
    expect([499, 500, 650, 1400, 2000].map((now) => drawGlow(draw, now))).toEqual([0, 0, 1, 1, 0])
    expect(drawGlow(draw, 1600)).toBeGreaterThan(0)
    expect(drawGlow(draw, 1600)).toBeLessThan(1)
    expect(drawGlow({ ...draw, glows: false }, 1000)).toBe(0)
  })

  it('光るカードは、着く前から持ち上がっていて、1.4 秒から 2 秒に並びへ戻る。光らないカードは持ち上がらない', () => {
    expect([0, 500, 1400, 2000].map((now) => drawLift(draw, now))).toEqual([1, 1, 1, 0])
    expect(drawLift({ ...draw, glows: false }, 300)).toBe(0)
  })

  it('手札の扇は、真ん中で傾かず、枚数が増えるほど端が傾いて下がる。相手の手札は逆へ傾く', () => {
    expect(fanOf('自分', 1, 3)).toEqual({ tilt: 0, drop: 0 })
    expect(fanOf('自分', 2, 3)).toEqual({ tilt: 4, drop: 0.12 })
    expect(fanOf('自分', 2, 3.5).tilt).toBeCloseTo(3)
    expect(fanOf('相手', 2, 3).tilt).toBe(-3)
  })
})

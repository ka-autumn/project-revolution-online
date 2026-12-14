import { describe, expect, it } from 'vitest'
// 盤面を組み立てて、カードを 1 つずつ動かすためだけに使う。engine の中の部品で、公開する API では
// ない（`perspective.test.ts` と同じ）。
import { draw, moveToResolveZone, moveToSquare, moveToZoneWithoutTriggers, putInZone } from './duel.js'
import {
  PLAYERS,
  PLAYER_ZONES,
  applyWithAnswers,
  cardsIn,
  chooseAtMostOneFromLibrary,
  damagePlayer,
  defineStrategy,
  defineUnit,
  emptyDuelState,
  instantiate,
  passPriority,
  perspectiveOf,
  placeOnSquare,
  putOnSquare,
  shuffleLibrary,
  toWire,
  trackCards,
  trackingIdOf,
} from './index.js'
import type {
  ActionProgress,
  CardTracking,
  Chooser,
  DuelState,
  LegalAction,
  Player,
  PlayerZone,
  Square,
  TrackingId,
} from './index.js'

// 検証するのは番号の続き方だけなので、カードは名前しか違わない架空のもので足りる（ADR-0002）。
function unit(name: string) {
  return defineUnit({ name: `テスト・${name}`, level: 1, bp: 1000, sp: 1000 })
}

function card(id: string, owner: Player) {
  return instantiate({ id, card: unit(id), owner })
}

function put(state: DuelState, owner: Player, zone: PlayerZone, ...ids: readonly string[]): DuelState {
  return putInZone(state, owner, zone, [...cardsIn(state, owner, zone), ...ids.map((id) => card(id, owner))])
}

const FIRST: Square = { row: 0, column: 0 }
const SECOND: Square = { row: 1, column: 0 }

/** 両方のプレイヤーに山札・プラン・手札があり、スクエアに先攻のユニットがある盤面。 */
function filled(): DuelState {
  const zones = PLAYERS.reduce(
    (state, player) =>
      put(
        put(put(state, player, '山札', `${player}の山札0`, `${player}の山札1`, `${player}の山札2`), player, '手札', `${player}の手札0`, `${player}の手札1`),
        player,
        'プランゾーン',
        `${player}のプラン`,
      ),
    emptyDuelState(),
  )
  return putOnSquare(zones, FIRST, card('ユニット', '先攻'))
}

/** カードの識別子の並びに、振られている追跡の識別子。 */
function numbersOf(tracking: CardTracking, ids: readonly string[]): readonly (TrackingId | undefined)[] {
  return ids.map((id) => tracking.ids.get(id))
}

/** 両方の視点の追跡を、盤面を順に送ったものとして進める。 */
function follow(...boards: readonly DuelState[]): Readonly<Record<Player, readonly CardTracking[]>> {
  const through = (viewer: Player): readonly CardTracking[] =>
    boards.reduce<readonly CardTracking[]>((sent, board) => [...sent, trackCards(sent.at(-1), board, viewer)], [])
  return { 先攻: through('先攻'), 後攻: through('後攻') }
}

/** 最初の盤面と次の盤面の、そのカードの番号。 */
function across(tracking: readonly CardTracking[], id: string): readonly [TrackingId | undefined, TrackingId | undefined] {
  const [before, after] = tracking
  return [before?.ids.get(id), after?.ids.get(id)]
}

function expectKept(tracking: readonly CardTracking[], id: string): void {
  const [before, after] = across(tracking, id)
  expect(before).toBeDefined()
  expect(after).toBe(before)
}

function expectRenumbered(tracking: readonly CardTracking[], id: string): void {
  const [before, after] = across(tracking, id)
  expect(before).toBeDefined()
  expect(after).toBeDefined()
  // 振り直した番号は、前の盤面のどのカードの番号とも重ならない。
  expect([...(tracking[0]?.ids.values() ?? [])]).not.toContain(after)
}

// ADR-0079。見る人が目で追える間は同じ番号にし、見分けの付かないカードの中へ混ざる時に振り直す。
describe('追跡の識別子（ADR-0079）', () => {
  it('盤面にあるカードのすべてに、重ならない番号を振る', () => {
    const state = moveToResolveZone(filled(), '先攻の手札0')
    const tracking = trackCards(undefined, state, '先攻')

    const perspective = perspectiveOf(state, '先攻', trackingIdOf(tracking))
    const numbers = [
      ...PLAYERS.flatMap((player) => PLAYER_ZONES.flatMap((zone) => perspective.zones[player][zone].map((each) => each.trackingId))),
      ...perspective.squares.flat().map((each) => each.trackingId),
      ...perspective.resolveZone.map((each) => each.trackingId),
    ]

    expect(numbers.every((number) => typeof number === 'number')).toBe(true)
    expect(new Set(numbers).size).toBe(numbers.length)
    expect(numbers).toHaveLength(filled().zones.先攻.山札.length * 2 + 4 + 2 + 1)
  })

  it('新しい番号は、盤面の並び（プレイヤー・ゾーン・並び、スクエア、解決ゾーン）の順に振る', () => {
    const state = moveToResolveZone(filled(), '先攻の手札0')
    const tracking = trackCards(undefined, state, '後攻')
    const order = [
      ...PLAYERS.flatMap((player) => PLAYER_ZONES.flatMap((zone) => cardsIn(state, player, zone))),
      ...state.squares.flat(),
      ...state.resolveZone,
    ]

    expect(numbersOf(tracking, order.map((each) => each.id))).toEqual(order.map((_, index) => index + 1))
  })

  it('同じ盤面をもう一度送ると、番号は変化しない', () => {
    const state = filled()
    const { 先攻 } = follow(state, state)

    expect([...(先攻[1]?.ids ?? [])]).toEqual([...(先攻[0]?.ids ?? [])])
  })

  it('スクエアからスクエアへ移動したカードは、両方の見る人で同じ番号のまま', () => {
    const state = filled()
    const moved = moveToSquare(state, 'ユニット', SECOND, { controller: '先攻', orientation: 'フリーズ' })
    const tracked = follow(state, moved)

    for (const viewer of PLAYERS) expectKept(tracked[viewer], 'ユニット')
  })

  // 相手の手札は、出入りのたびに混ぜる束として扱う。出ていったカードと、手札に残ったカードを振り直す。
  it('手札からトラップゾーンへ裏向きで置いたカードは、持ち主では同じ番号のまま、相手では手札と一緒に振り直される', () => {
    const state = filled()
    const placed = moveToZoneWithoutTriggers(state, '先攻の手札0', 'トラップゾーン')
    const tracked = follow(state, placed)

    for (const id of ['先攻の手札0', '先攻の手札1']) {
      expectKept(tracked.先攻, id)
      expectRenumbered(tracked.後攻, id)
    }
  })

  it('山札の 1 番上や 1 番下へ置いたカードは、両方の見る人で同じ番号のまま', () => {
    const state = filled()
    for (const position of ['1番上', '1番下'] as const) {
      const placed = moveToZoneWithoutTriggers(state, 'ユニット', '山札', 'リリース', position)
      const tracked = follow(state, placed)

      for (const viewer of PLAYERS) expectKept(tracked[viewer], 'ユニット')
    }
  })

  it('山札の上から引いたカードは、引いた人では同じ番号のまま、相手では振り直される', () => {
    const state = filled()
    // 1 番上はプランゾーンのカードである（総合ルール 第2部 第21章 3-1）。
    const drawn = draw(draw(state, '先攻'), '先攻')
    const tracked = follow(state, drawn)

    for (const id of ['先攻のプラン', '先攻の山札0']) {
      expectKept(tracked.先攻, id)
      expectRenumbered(tracked.後攻, id)
    }
    expectKept(tracked.後攻, '先攻の手札0')
  })

  it('持ち主の手札に戻ったユニットは、持ち主では同じ番号のまま、相手では振り直される', () => {
    const state = filled()
    const returned = moveToZoneWithoutTriggers(state, 'ユニット', '手札')
    const tracked = follow(state, returned)

    expectKept(tracked.先攻, 'ユニット')
    expectRenumbered(tracked.後攻, 'ユニット')
  })

  it('相手の手札にカードが入るだけで出ていかなければ、手札に前からあったカードは同じ番号のまま', () => {
    const state = filled()
    const returned = moveToZoneWithoutTriggers(state, 'ユニット', '手札')
    const tracked = follow(state, returned)

    for (const id of ['先攻の手札0', '先攻の手札1']) expectKept(tracked.後攻, id)
  })

  it('相手の手札に戻ったユニットを相手が伏せると、戻った時の番号でも、手札に残ったカードの前の番号でもなくなる', () => {
    const state = filled()
    const returned = moveToZoneWithoutTriggers(state, 'ユニット', '手札')
    const trapped = moveToZoneWithoutTriggers(returned, 'ユニット', 'トラップゾーン')
    const [, entered, placed] = follow(state, returned, trapped).後攻
    const issued = [...(entered?.ids.values() ?? [])]

    for (const id of ['ユニット', '先攻の手札0', '先攻の手札1']) {
      expect(placed?.ids.get(id)).toBeDefined()
      expect(issued).not.toContain(placed?.ids.get(id))
    }
  })

  // 戻る操作も盤面の違いだけで決定する。戻ったカードは手札に入るので振り直し、手札から出る動きは
  // 無いので、手札にあったカードは直前の番号のままになる。どちらも前の番号へは戻らない。
  it('手札から出た後に前の盤面へ戻っても、前の番号へは戻らない', () => {
    const state = filled()
    const placed = moveToZoneWithoutTriggers(state, '先攻の手札0', 'トラップゾーン')
    const [first, second, back] = follow(state, placed, state).後攻

    expect([first?.ids.get('先攻の手札0'), second?.ids.get('先攻の手札0')]).not.toContain(back?.ids.get('先攻の手札0'))
    expect(back?.ids.get('先攻の手札1')).toBe(second?.ids.get('先攻の手札1'))
    expect(back?.ids.get('先攻の手札1')).not.toBe(first?.ids.get('先攻の手札1'))
  })

  // ADR-0079・総合ルール 第2部 第23章 1-1・2-1。番号の並びから、届いていない情報が分からない（#95）。
  it('公開されたできごとが同じで見えていないカードだけが違うデュエルでは、届く番号がすべて同じになる', () => {
    // 後攻の手札と山札は、識別子も中身も持ち順も違う。枚数と、公開された動きは同じにする。
    const duel = (hidden: readonly string[]) => {
      const [handA, handB, topA, topB] = hidden
      const state = put(
        put(putOnSquare(emptyDuelState(), FIRST, card('ユニット', '後攻')), '後攻', '手札', handA as string, handB as string),
        '後攻',
        '山札',
        topA as string,
        topB as string,
      )
      const drawn = draw(state, '後攻')
      return [state, drawn, moveToZoneWithoutTriggers(drawn, 'ユニット', '手札')]
    }
    const numbers = (boards: readonly DuelState[]) =>
      follow(...boards).先攻.map((tracking) => {
        const perspective = perspectiveOf(tracking.board, '先攻', trackingIdOf(tracking))
        return [
          ...PLAYER_ZONES.flatMap((zone) => perspective.zones.後攻[zone].map((each) => each.trackingId)),
          ...perspective.squares.flat().map((each) => each.trackingId),
        ]
      })

    expect(numbers(duel(['z', 'y', 'x', 'w']))).toEqual(numbers(duel(['a', 'b', 'c', 'd'])))
  })

  it('相手の手札の中身だけが違う 2 つのデュエルでは、相手が手札から出した後に届く番号が同じになる（#95）', () => {
    // 中身が違い、出したカードの手札の中の位置も違う。公開されたできごとは、1 枚を伏せたことだけである。
    const duel = (hand: readonly string[], placed: string) => {
      const state = put(emptyDuelState(), '後攻', '手札', ...hand)
      return [state, moveToZoneWithoutTriggers(state, placed, 'トラップゾーン')]
    }
    const numbers = (boards: readonly DuelState[]) =>
      follow(...boards).先攻.map((tracking) => {
        const perspective = perspectiveOf(tracking.board, '先攻', trackingIdOf(tracking))
        return PLAYER_ZONES.flatMap((zone) => perspective.zones.後攻[zone].map((each) => each.trackingId))
      })

    expect(numbers(duel(['z', 'y', 'x'], 'z'))).toEqual(numbers(duel(['a', 'b', 'c'], 'c')))
  })

  it('ログが前に送った盤面の続きでない時（戻る時）は、シャッフルが無いものとして扱う', () => {
    const state = shuffled(filledMain())
    const earlier = filledMain()
    const tracked = follow(state, earlier)

    for (const viewer of PLAYERS) expectKept(tracked[viewer], '先攻の山札0')
  })
})

describe('山札のシャッフルと追跡の識別子（ADR-0079・ADR-0042）', () => {
  it('シャッフルされた山札のカードは、両方の見る人で振り直される。もう 1 人の山札のカードは同じ番号のまま', () => {
    const state = filledMain()
    const after = shuffled(state)
    const tracked = follow(state, after)

    for (const viewer of PLAYERS) {
      // プランは裏向きになって一緒に混ざる（総合ルール 第2部 第21章 3-5）。
      for (const id of ['先攻の山札0', '先攻の山札1', '先攻の山札2', '先攻のプラン']) expectRenumbered(tracked[viewer], id)
      for (const id of cardsIn(state, '後攻', '山札').map((each) => each.id)) expectKept(tracked[viewer], id)
    }
  })

  it('山札の中身と並びだけが違う 2 つのデュエルでシャッフルすると、届く番号が同じになる（#95）', () => {
    const duel = (library: readonly string[]) => {
      const state = putInZone(filledMain(), '先攻', '山札', library.map((id) => card(id, '先攻')))
      return [state, shuffled(state)]
    }
    const numbers = (boards: readonly DuelState[]) =>
      PLAYERS.map((viewer) =>
        follow(...boards)[viewer].map((tracking) => {
          const perspective = perspectiveOf(tracking.board, viewer, trackingIdOf(tracking))
          return PLAYER_ZONES.flatMap((zone) => perspective.zones.先攻[zone].map((each) => each.trackingId))
        }),
      )

    expect(numbers(duel(['z', 'y', 'x']))).toEqual(numbers(duel(['a', 'b', 'c'])))
  })

  // 山札を読んで抜き出したカードは、シャッフルより先に山札を離れる。どれが抜き出されたかは見分けられない。
  it('シャッフルより先に山札から抜き出したカードも、移った先で振り直される', () => {
    const state = filledMain(extracting)
    const after = play(state, [0])
    const tracked = follow(state, after)

    expect(after.squares.flat().map((each) => each.id)).toContain('先攻の山札0')
    for (const viewer of PLAYERS) expectRenumbered(tracked[viewer], '先攻の山札0')
  })
})

describe('射影と通信の形式の追跡の識別子（ADR-0079）', () => {
  it('追跡の識別子を取得する関数を渡さなければ、どのカードにも付かない', () => {
    const sent = JSON.stringify(toWire(perspectiveOf(filled(), '先攻')))

    expect(sent).not.toContain('trackingId')
  })

  it('見えているカードの instance.id は届き、見えていないカードには追跡の識別子だけが付く', () => {
    const state = filled()
    const tracking = trackCards(undefined, state, '先攻')
    const sent = toWire(perspectiveOf(state, '先攻', trackingIdOf(tracking)))

    const [own] = sent.zones.先攻.手札
    expect(own).toMatchObject({ kind: '見えている', instance: { id: '先攻の手札0' }, trackingId: tracking.ids.get('先攻の手札0') })
    expect(sent.zones.後攻.手札[0]).toEqual({
      kind: '見えていない',
      orientation: 'リリース',
      trackingId: tracking.ids.get('後攻の手札0'),
    })
    expect(sent.squares.flat()[0]?.trackingId).toBe(tracking.ids.get('ユニット'))
  })

  it('盤面の外のカード（ログが名指しするカード）には、追跡の識別子を付けない', () => {
    // プレイしたストラテジーを山札へ戻す。ログは名指ししたままで、盤面では見えないので `namedInLog` に入る。
    const state = moveToZoneWithoutTriggers(play(filledMain()), 'ストラテジー', '山札')
    const sent = toWire(perspectiveOf(state, '先攻', trackingIdOf(trackCards(undefined, state, '先攻'))))

    expect(sent.namedInLog.map((each) => each.id)).toContain('ストラテジー')
    for (const each of sent.namedInLog) expect(each).not.toHaveProperty('trackingId')
  })
})

const shuffling = defineStrategy({
  name: 'テスト・シャッフル',
  level: 0,
  effect: function* () {
    yield* shuffleLibrary()
  },
})

/** 山札を読んで 1 枚をスクエアに置いてから、残りをシャッフルする。 */
const extracting = defineStrategy({
  name: 'テスト・抜き出してシャッフル',
  level: 0,
  effect: function* () {
    const found = yield* chooseAtMostOneFromLibrary((each) => each.card.name === 'テスト・先攻の山札0')
    if (found !== undefined) yield* placeOnSquare(found, SECOND, 'リリースして置く')
    yield* shuffleLibrary()
  },
})

const chooseFirst: Chooser = (candidates) => candidates[0]

const PLAY: LegalAction = { kind: 'カードをプレイする', declaration: { card: 'ストラテジー' } }

/** 先攻がストラテジーをプレイできるメインフェイズの盤面。山札の中身は `filled` と同じにする。 */
function filledMain(strategy: ReturnType<typeof defineStrategy> = shuffling): DuelState {
  // 進行を進める間に山札が尽きないよう、山札は後で差し替える。
  let current = PLAYERS.reduce(
    (state, player) => put(state, player, '山札', ...Array.from({ length: 10 }, (_, index) => `${player}の仮の山札${index}`)),
    emptyDuelState(),
  )
  while (current.turn.phase !== 'メインフェイズ') current = passPriority(current, chooseFirst)
  current = passPriority(current, chooseFirst)
  for (const player of PLAYERS) {
    current = putInZone(putInZone(current, player, '山札', []), player, '手札', [])
    current = put(current, player, '山札', `${player}の山札0`, `${player}の山札1`, `${player}の山札2`)
    current = putInZone(current, player, 'プランゾーン', [])
  }
  current = put(current, '先攻', 'プランゾーン', '先攻のプラン')
  return putInZone(current, '先攻', '手札', [instantiate({ id: 'ストラテジー', card: strategy, owner: '先攻' })])
}

/** ストラテジーをプレイして、`answers` で答えて進めた盤面。 */
function play(state: DuelState, answers: readonly number[] = []): DuelState {
  const progress: ActionProgress = applyWithAnswers(state, PLAY, answers)
  if (progress.kind !== '進んだ') throw new Error('進むはずだった')
  return progress.state
}

function shuffled(state: DuelState): DuelState {
  return play(state)
}

describe('途中の盤面を順に通す時の追跡の識別子（ADR-0079・ADR-0081）', () => {
  /** 山札を読んで `name` のカードをスクエアに置いてから、残りをシャッフルする。 */
  const extractingNamed = (name: string) =>
    defineStrategy({
      name: `テスト・抜き出してシャッフル${name}`,
      level: 0,
      effect: function* () {
        const found = yield* chooseAtMostOneFromLibrary((each) => each.card.name === name)
        if (found !== undefined) yield* placeOnSquare(found, SECOND, 'リリースして置く')
        yield* shuffleLibrary()
      },
    })

  const hasShuffled = ({ log }: DuelState) =>
    log.some(({ event }) => event.kind === '命令を実行した' && event.instruction.kind === '山札をシャッフルする')

  /** サーバと同じ順で、選択の盤面、途中の盤面、最後の盤面を通す。 */
  function sent(state: DuelState, viewer: Player): readonly CardTracking[] {
    const asked = applyWithAnswers(state, PLAY, [])
    const done = applyWithAnswers(state, PLAY, [0])
    if (asked.kind !== '選んでほしい' || done.kind !== '進んだ') throw new Error('1 回選んで終わるはずだった')
    const breaks = done.eventBreaks.filter(
      ({ log }) => log.length > asked.board.log.length && log.length < done.state.log.length,
    )

    let tracking = trackCards(trackCards(undefined, state, viewer), asked.board, viewer)
    const all = [tracking]
    for (const each of [...breaks, done.state]) {
      tracking = trackCards(tracking, each, viewer, done.state)
      all.push(tracking)
    }
    return all
  }

  /** 画面に届く番号を、位置の並びで取得する。 */
  const numbersSent = (tracking: CardTracking) => {
    const { zones, squares } = perspectiveOf(tracking.board, '後攻', trackingIdOf(tracking))
    return [
      ...PLAYERS.flatMap((player) => PLAYER_ZONES.map((zone) => zones[player][zone].map(({ trackingId }) => trackingId))),
      squares.flat().map(({ trackingId }) => trackingId),
    ]
  }

  // 総合ルール 第2部 第21章 3-1。
  it('山札のどの位置を抜き出してからシャッフルしても、届く番号は同じになる（#95）', () => {
    for (const viewer of PLAYERS) {
      const [top, middle, bottom] = [0, 1, 2].map((index) =>
        sent(filledMain(extractingNamed(`テスト・先攻の山札${index}`)), viewer),
      )
      // 前提: 抜き出した直後の、シャッフルする前の盤面を通している。
      expect(top?.some(({ board }) => board.squares.flat().length === 1 && !hasShuffled(board))).toBe(true)

      expect(middle?.map(numbersSent)).toEqual(top?.map(numbersSent))
      expect(bottom?.map(numbersSent)).toEqual(top?.map(numbersSent))
    }
  })

  it('シャッフルの無い手では、途中の盤面に最後の盤面を渡しても、番号が続く', () => {
    const state = filled()
    const drawn = draw(state, '先攻')
    const tracking = trackCards(undefined, state, '先攻')
    const next = trackCards(tracking, drawn, '先攻', draw(drawn, '先攻'))

    expect(numbersOf(next, ['先攻の山札0', '先攻の山札1'])).toEqual(numbersOf(tracking, ['先攻の山札0', '先攻の山札1']))
  })

  it('シャッフルした後の盤面では、番号がもう一度は振り直されない', () => {
    const shufflingThenHitting = defineStrategy({
      name: 'テスト・シャッフルしてダメージ',
      level: 0,
      effect: function* () {
        yield* shuffleLibrary()
        yield* damagePlayer('後攻', 10)
        yield* damagePlayer('後攻', 10)
      },
    })
    const state = filledMain(shufflingThenHitting)
    const done = applyWithAnswers(state, PLAY, [])
    if (done.kind !== '進んだ') throw new Error('進むはずだった')
    const boards = [...done.eventBreaks.filter(({ log }) => log.length < done.state.log.length), done.state]

    const tracked = boards.reduce<readonly CardTracking[]>(
      (all, board) => [...all, trackCards(all.at(-1), board, '先攻', done.state)],
      [trackCards(undefined, state, '先攻')],
    )
    const library = tracked.map((tracking) => numbersOf(tracking, ['先攻の山札0', '先攻の山札1', '先攻の山札2']))

    // 前提: 解決の始まり、シャッフルの後、1 回目のダメージの後の盤面がある。
    expect(boards).toHaveLength(4)
    expect(library[3]).toEqual(library[2])
    expect(library[4]).toEqual(library[2])
  })
})

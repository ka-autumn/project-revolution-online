import { PLAYERS } from '@revolution/engine'
import type { CardId, Player, TrackingId, WireCardInstance, WireLoggedEvent, WirePerspective, WireVisibleCard } from '@revolution/engine'
import { visibleInstances } from './view-model.js'

/*
 * カードを引いた時の移動と光の、時刻と値の計算（ADR-0080、対戦画面の仕様書の「カードを引いた時の移動と光」）。
 * どの盤面でどのカードを引いたかを、届いた盤面とログから決定する。ここにあるのは純粋な関数だけで、時計は持たない。
 * 並びに含めるのは `animation-clock.ts`、画面に塗るのは `draw-motion.ts` が行う。
 */

/** 1 枚が山札から手札へ動く時間。 */
export const DRAW_MOVE_MS = 500
/** 初手の 5 枚で、次の 1 枚が動き始めるまでの間隔。 */
export const DEAL_STEP_MS = 200
/** 効果で引いた時に、次の 1 枚が動き始めるまでの間隔の上限。 */
export const DRAW_STEP_MS = 200
/** 効果で引いた時に、最初の 1 枚が動き始めてから、最後の 1 枚が動き始めるまでの時間の上限。 */
export const DRAW_SPREAD_MS = 600
/** 引いたカードの光を保つ時間。1 枚目の動き始めから計る。 */
export const DRAW_GLOW_UNTIL_MS = 1400
/** 引いたカードの光が引き終わる時間。1 枚目の動き始めから計る。 */
export const DRAW_GLOW_END_MS = 2000
/** 着いたカードが持ち上がりきるまでの時間。 */
const DRAW_GLOW_RISE_MS = 150

/**
 * 手札のカードを見分ける値。自分の手札はカードの識別子、相手の手札は追跡の識別子（ADR-0079）にする。相手の手札の
 * カードの識別子は届かない。
 */
export type DrawnCard = CardId | TrackingId

/** 引いたカード 1 枚の移動と光。時刻は、時計の時刻である。 */
export interface TimedDraw {
  /** 画面の要素の `key`。引いたカードを言わない値にする。 */
  readonly key: string
  readonly player: Player
  readonly card: DrawnCard
  /** この移動を始める場面の通し番号。この場面が始まるまで、移動は無いものとして扱う。 */
  readonly scene: number
  /** 一緒に引いたカードのうち、最初の 1 枚が動き始める時刻。 */
  readonly begunAt: number
  /** この 1 枚が動き始める時刻。 */
  readonly startsAt: number
  /** 着いた時に光るか。 */
  readonly glows: boolean
  /** 表向きのまま動くカード（プランゾーンにあったカード）。無ければ裏向きで動く。 */
  readonly faceUp?: WireCardInstance | undefined
  /** この移動をやめる場面の通し番号。手札からこのカードが無くなった場面である。 */
  readonly endsAtScene?: number | undefined
}

/** 引いたカードのある場面。 */
export interface DrawingScene {
  readonly board: WirePerspective
  readonly serial: number
  readonly startsAt: number
}

/** その 1 枚の移動と光が終わる時刻。 */
export const drawEndsAt = ({ begunAt, startsAt, glows }: Pick<TimedDraw, 'begunAt' | 'startsAt' | 'glows'>): number =>
  glows ? begunAt + DRAW_GLOW_END_MS : startsAt + DRAW_MOVE_MS

const clamp = (value: number): number => Math.min(1, Math.max(0, value))

/** 始めが速く、終わりが遅い進み方。 */
const eased = (value: number): number => 1 - (1 - clamp(value)) ** 3

/** その 1 枚が手札までどこまで進んだか（0〜1）。 */
export const drawProgress = ({ startsAt }: Pick<TimedDraw, 'startsAt'>, now: number): number => eased((now - startsAt) / DRAW_MOVE_MS)

/** 並びへ戻る分だけ弱くなる強さ（0〜1）。一緒に引いたカードは、同じ時刻に戻る。 */
const fallingAt = ({ begunAt }: Pick<TimedDraw, 'begunAt'>, now: number): number =>
  1 - eased((now - begunAt - DRAW_GLOW_UNTIL_MS) / (DRAW_GLOW_END_MS - DRAW_GLOW_UNTIL_MS))

/**
 * 光る 1 枚の、PC での持ち上がり方（0〜1）。山札から持ち上がった位置へ直接動くので、着く前から 1 で、光が引く時に
 * 手札の並びへ戻る。
 */
export const drawLift = (draw: Pick<TimedDraw, 'begunAt' | 'glows'>, now: number): number => (draw.glows ? fallingAt(draw, now) : 0)

/** 着いた 1 枚の光の強さ（0〜1）。 */
export function drawGlow({ begunAt, startsAt, glows }: Pick<TimedDraw, 'begunAt' | 'startsAt' | 'glows'>, now: number): number {
  if (!glows || now < startsAt + DRAW_MOVE_MS) return 0
  const rising = eased((now - startsAt - DRAW_MOVE_MS) / DRAW_GLOW_RISE_MS)
  return Math.min(rising, fallingAt({ begunAt }, now))
}

/**
 * 手札の扇の、`index` 番目のカードの傾き（度）と下がり方（rem）。`count` は枚数で、カードが動いている間は端数になる。
 */
export function fanOf(whose: '自分' | '相手', index: number, count: number): { readonly tilt: number; readonly drop: number } {
  const offset = index - (count - 1) / 2
  return { tilt: offset * (whose === '相手' ? -3 : 4), drop: offset * offset * 0.12 }
}

/** 手札のカードを見分ける値。前の盤面のカードと結び付けられなければ `undefined`（古いサーバの相手の手札）。 */
export function handCardOf(card: WireVisibleCard, player: Player, viewer: Player): DrawnCard | undefined {
  return player === viewer && card.kind === '見えている' ? card.instance.id : card.trackingId
}

/** そのプレイヤーの手札を、見分ける値で並べる。 */
export const handOf = (board: WirePerspective, player: Player): readonly (DrawnCard | undefined)[] =>
  board.zones[player].手札.map((card) => handCardOf(card, player, board.viewer))

/**
 * 盤面に切り替えた場面で動き始めるカード。`before` は 1 つ前に届いた盤面、`segment` はその間のログである。
 *
 * - デュエルを始めた時: 両者の初手（総合ルール 第2部 第21章 4-1）。`beforeDealing` より増えた分を、手札の左から動かす。
 *   `beforeDealing` が無ければ（古いサーバ）動かさない。
 * - それ以外: ドローフェイズに引いたカード（同 第3部 第6章 1-1）と、効果で引いたカード。
 *
 * 切り替えた後の手札にあるカードだけを動かす。相手の引いたカードはどれか届かないので、新しく手札に入ったカードの右端
 * から、引いた枚数だけ動かす。前の盤面からずっと手札にあるカードは、追跡の識別子が同じなので見分けられる（ADR-0079）。
 */
export function drawsOf(
  before: WirePerspective | undefined,
  segment: readonly WireLoggedEvent[],
  beforeDealing: WirePerspective | undefined,
  scene: DrawingScene,
): readonly TimedDraw[] {
  const opening = segment.some(({ event }) => event.kind === '進行が変わった' && event.from === undefined)
  return PLAYERS.flatMap((player) =>
    opening ? dealtTo(player, beforeDealing, scene) : drawnBy(player, before, segment, scene),
  )
}

function dealtTo(player: Player, beforeDealing: WirePerspective | undefined, scene: DrawingScene): readonly TimedDraw[] {
  if (beforeDealing === undefined) return []

  const dealt = handOf(scene.board, player).slice(beforeDealing.zones[player].手札.length)
  return timed(player, dealt, scene, DEAL_STEP_MS, false)
}

function drawnBy(
  player: Player,
  before: WirePerspective | undefined,
  segment: readonly WireLoggedEvent[],
  scene: DrawingScene,
): readonly TimedDraw[] {
  const { count, cards } = drawnIn(segment, player)
  if (count === 0) return []

  const hand = handOf(scene.board, player)
  const own = player === scene.board.viewer
  const kept = new Set(before === undefined ? [] : handOf(before, player))
  // 引いて山札へ戻したカードを引き直した時は、同じカードの名指しが 2 つ並ぶ。
  const arriving = own
    ? [...new Set(cards)].filter((card) => card !== undefined && hand.includes(card))
    : hand.filter((card) => card === undefined || !kept.has(card)).slice(-count)
  const step = Math.min(DRAW_STEP_MS, DRAW_SPREAD_MS / Math.max(count - 1, 1))
  const draws = timed(player, arriving, scene, step, own)
  const plan = planDrawnBy(player, before, segment)
  // 相手の手札のどれがプランのカードかは、引いたほかに手札が増減していない時だけ言える。引く以外に手札へ入っておらず、
  // 引いた枚数だけ増えていれば、出ていったカードも無い。自分なら、識別子で分かる。
  const first = draws[0]
  const planArrives = own
    ? first?.card === plan?.id
    : before !== undefined && hand.length === before.zones[player].手札.length + count && !segment.some((each) => isPutIntoHand(each, player))
  return plan === undefined || first === undefined || !planArrives ? draws : [{ ...first, faceUp: plan }, ...draws.slice(1)]
}

/** 引く以外で、`player` の手札にカードが入ったログか。 */
function isPutIntoHand({ event }: WireLoggedEvent, player: Player): boolean {
  if (event.kind !== '命令を実行した') return false
  const { instruction } = event
  return (instruction.kind === 'ゾーンへ置く' || instruction.kind === '山札の1番上をゾーンへ置く') && instruction.to === '手札' && instruction.player === player
}

/** `player` がログの中で引いた枚数と、引いたカード（届いていなければ `undefined`）。 */
function drawnIn(segment: readonly WireLoggedEvent[], player: Player): { readonly count: number; readonly cards: readonly (CardId | undefined)[] } {
  let count = 0
  const cards: (CardId | undefined)[] = []
  for (const { event } of segment) {
    if (event.kind === 'カードを引いた' && event.player === player) {
      count += 1
      cards.push(event.card)
    } else if (event.kind === '命令を実行した' && event.instruction.kind === 'カードを引く' && event.instruction.player === player) {
      count += event.instruction.count
      cards.push(...event.instruction.cards)
    }
  }

  return { count, cards }
}

/**
 * ログの最初の 1 枚が、プランゾーンに表向きであったカードなら、そのカード（総合ルール 第2部 第21章 3-1・3-3）。
 * 確実に言えなければ `undefined`。
 *
 * プランゾーンのカードは、引く前の盤面から取得する。引くより前に裏返すかシャッフルした時は、同じカードを引いても
 * 裏向きである。引いたカードが名指しされているのは、そのカードが見る人に見えていた時だけである（`perspective.ts`）。
 */
function planDrawnBy(player: Player, before: WirePerspective | undefined, segment: readonly WireLoggedEvent[]): WireCardInstance | undefined {
  const shown = before?.zones[player].プランゾーン[0]
  if (shown?.kind !== '見えている') return undefined

  const plan = shown.instance
  for (const { event } of segment) {
    if (event.kind === 'カードを引いた' && event.player === player) return event.card === plan.id ? plan : undefined
    if (event.kind === 'プランをめくった' && event.player === player) return undefined
    if (event.kind !== '命令を実行した') continue
    const { instruction, controller } = event
    if (instruction.kind === 'カードを引く' && instruction.player === player && instruction.count > 0) {
      return instruction.cards[0] === plan.id ? plan : undefined
    }
    if (instruction.kind === 'プランを裏返す' && instruction.player === player) return undefined
    if (instruction.kind === '山札をシャッフルする' && controller === player) return undefined
    if (instruction.kind === 'ゾーンへ置く' && instruction.card === plan.id) return undefined
  }

  return undefined
}

function timed(
  player: Player,
  cards: readonly (DrawnCard | undefined)[],
  { serial, startsAt }: DrawingScene,
  step: number,
  glows: boolean,
): readonly TimedDraw[] {
  return cards.flatMap((card, at) =>
    card === undefined
      ? []
      : [{ key: `${serial}:${player}:${at}`, player, card, scene: serial, begunAt: startsAt, startsAt: startsAt + step * at, glows }],
  )
}

/**
 * 場面に切り替えた後も続ける移動。`started` は、その場面で動き始めるカードである。
 *
 * カードが手札から無くなったら、その場面でやめる。ただし、相手の手札から 1 枚でも出ていくと、残った手札の追跡の
 * 識別子が全部振り直され（ADR-0079）、引いたカードが出ていったかは判断できない。その時は、まだ着いていない分を、
 * 残った手札の右端のカードへ付け替える。付け替えた先がプランゾーンにあったカードかは言えないので、裏向きにする。
 * そのカードが手札の外で見えている時は、出ていったと分かるので、付け替えずにやめる。
 *
 * 自分が同じカードを引き直した時は、新しい移動だけを残す。手札の 1 枚に、移動は 1 つである。
 */
export function continuedDraws(draws: readonly TimedDraw[], scene: DrawingScene, started: readonly TimedDraw[]): readonly TimedDraw[] {
  return PLAYERS.flatMap((player) => {
    const hand = handOf(scene.board, player)
    const mine = draws.filter((draw) => draw.player === player)
    const restarted = started.filter((draw) => draw.player === player).map(({ card }) => card)
    const lost = mine.filter((draw) => draw.endsAtScene === undefined && (!hand.includes(draw.card) || restarted.includes(draw.card)))
    if (lost.length === 0) return mine

    const ended = mine.map((draw) => (lost.includes(draw) ? { ...draw, endsAtScene: scene.serial } : draw))
    if (player === scene.board.viewer) return ended

    const taken = new Set<DrawnCard | undefined>([
      ...restarted,
      ...ended.filter((draw) => draw.endsAtScene === undefined).map(({ card }) => card),
    ])
    const free = hand.filter((card): card is DrawnCard => card !== undefined && !taken.has(card))
    const pending = lost.filter((draw) => drawEndsAt(draw) > scene.startsAt && !isSeenOutsideHand(scene.board, player, draw.faceUp))
    // 残った手札が足りなければ、先に動き始めた分からやめる。
    const moving = pending.slice(Math.max(pending.length - free.length, 0))
    const targets = free.slice(free.length - moving.length)
    return [...ended, ...moving.map((draw, at) => ({ ...draw, card: targets[at]!, scene: scene.serial, faceUp: undefined }))]
  })
}

/** `card` が、`player` の手札の外で見えているか。 */
function isSeenOutsideHand(board: WirePerspective, player: Player, card: WireCardInstance | undefined): boolean {
  if (card === undefined) return false
  const inHand = board.zones[player].手札.some((each) => each.kind === '見えている' && each.instance.id === card.id)
  return !inHand && visibleInstances(board).some(({ id }) => id === card.id)
}

/** 表示している、引いたカード 1 枚。 */
export interface ShownDraw extends Pick<TimedDraw, 'key' | 'player' | 'begunAt' | 'startsAt' | 'glows' | 'faceUp'> {
  /** 手札の何番目か（0 から）。 */
  readonly index: number
  /** `待ち` は、まだ山札にある。`着いた` は、並べるだけの状態（動かさない時にだけ使う）。 */
  readonly state: '待ち' | '移動中' | '光' | '着いた'
}

/** 場面 `scene` の、ある時刻の引いたカード。`changesAt` は、その状態が変化する時刻。 */
export function shownDrawsAt(
  draws: readonly TimedDraw[],
  scene: DrawingScene,
  now: number,
  reducedMotion: boolean,
): { readonly draws: readonly ShownDraw[]; readonly changesAt: readonly number[] } {
  const shown: ShownDraw[] = []
  const changesAt: number[] = []
  for (const draw of draws) {
    const { key, player, card, begunAt, startsAt, glows, faceUp, endsAtScene } = draw
    if (draw.scene > scene.serial || (endsAtScene !== undefined && endsAtScene <= scene.serial) || now >= drawEndsAt(draw)) continue
    const index = handOf(scene.board, player).indexOf(card)
    if (index < 0) continue

    const arrivesAt = startsAt + DRAW_MOVE_MS
    const state = reducedMotion ? '着いた' : now < startsAt ? '待ち' : now < arrivesAt ? '移動中' : '光'
    shown.push({ key, player, begunAt, startsAt, glows, faceUp, index, state })
    if (!reducedMotion) changesAt.push(startsAt, arrivesAt, drawEndsAt(draw))
  }

  return { draws: shown, changesAt }
}

/** まだ着いていないか。着くまでは、手札に表示しない。 */
export const isOnTheWay = ({ state }: ShownDraw): boolean => state === '待ち' || state === '移動中'

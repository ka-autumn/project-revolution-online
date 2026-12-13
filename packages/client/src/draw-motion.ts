import type { Player } from '@revolution/engine'

import { drawEndsAt, drawGlow, drawLift, drawProgress, fanOf, isOnTheWay } from './card-draw.js'
import type { ShownDraw } from './card-draw.js'

/*
 * 引いたカードの移動と光を画面に塗る（ADR-0080、対戦画面の仕様書の「カードを引いた時の移動と光」）。
 *
 * 部品（`duel-board.tsx`）が置くのは、着いた後の並びの手札と、動いているカードの要素だけである。途中の位置・傾き・
 * 光の強さは、描き直すたびと `requestAnimationFrame` のたびに、時計の時刻から計算して、要素のスタイルに設定する。
 * 進み具合を溜めないので、途中で描き直しても、タブが裏に回っていても、時計どおりの位置になる。
 */

/** 動いているカードの要素の属性（`data-flight`）。値は `ShownDraw` の `key`。 */
export const FLIGHT_ATTRIBUTE = 'flight'
/** カードが動いている間の手札。塗った値がそのまま見えるように、カードの `transition` を止める（`hand-layout.css`）。 */
const MOVING_HAND = 'hand--動いている'

type Whose = '自分' | '相手'

export interface DrawMotion {
  /** 描き直した後に、今の時刻の状態を塗る。動いているカードがある間は、自分で塗り続ける。 */
  readonly show: (draws: readonly ShownDraw[], viewer: Player | undefined) => void
  /** 画面の大きさが変化した時に、塗り直す。 */
  readonly repaint: () => void
  readonly stop: () => void
}

/** スマートフォンの自分の手札の段を、右端まで送っている途中の状態。 */
interface RowScroll {
  /** 一緒に引いたカードの動き始める時刻。別の時に引いたカードと見分ける。 */
  readonly begunAt: number
  readonly from: number
  /** 前に塗った時に設定した位置。指で動かされたかを見分ける。 */
  readonly at: number
  /** 送り終えたか。 */
  readonly done: boolean
  /** 前に塗った時の右端の位置。 */
  readonly end: number
}

export function createDrawMotion({ root, clock, isPhone }: {
  readonly root: HTMLElement
  readonly clock: () => number
  readonly isPhone: () => boolean
}): DrawMotion {
  let shown: readonly ShownDraw[] = []
  let viewer: Player | undefined
  let frame: number | undefined
  let scroll: RowScroll | undefined
  const lefts = new Map<string, readonly number[]>()

  const paint = (): void => {
    const now = clock()
    for (const whose of ['自分', '相手'] as const) {
      const hand = root.querySelector<HTMLElement>(`.duel .hand--${whose}`)
      if (hand === null) continue
      const cards = cardsIn(hand)
      const draws = shown.filter(({ player }) => (player === viewer) === (whose === '自分'))
      paintHand(hand, whose, cards, draws.filter(({ state }) => state !== '着いた'), now, lefts)
      if (whose === '自分') scroll = isPhone() ? scrolledRow(hand, draws, scroll, now) : undefined
      paintFlights(root, hand, whose, cards, draws, now, isPhone())
    }
    if (root.querySelector('.duel') === null) scroll = undefined
  }
  const cancel = (): void => {
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
  }
  const run = (): void => {
    cancel()
    paint()
    const now = clock()
    if (shown.some((draw) => draw.state !== '着いた' && now < drawEndsAt(draw))) frame = requestAnimationFrame(run)
  }

  return {
    show: (draws, by) => {
      shown = draws
      viewer = by
      // 幅は文字の大きさなどでも変化するので、測った位置を使い回すのは、次に描き直すまでにする。
      lefts.clear()
      run()
    },
    repaint: () => {
      lefts.clear()
      run()
    },
    stop: cancel,
  }
}

/**
 * 手札のカード 1 枚ごとの位置・傾き・下がり方と、光の強さを塗る。動いているカードが無ければ、並べ終わった状態に戻す。
 * 光っているだけの間は、ほかのカードに乗せた時の `transition` を止めない。
 */
function paintHand(
  hand: HTMLElement,
  whose: Whose,
  cards: readonly HTMLElement[],
  draws: readonly ShownDraw[],
  now: number,
  lefts: Map<string, readonly number[]>,
): void {
  const lit = cards.some((card) => card.style.getPropertyValue('--draw-glow') !== '')
  if (draws.some(isOnTheWay)) slideHand(hand, whose, cards, draws, now, lefts)
  else if (hand.classList.contains(MOVING_HAND) || (draws.length === 0 && lit)) settleHand(hand, whose, cards)
  // 効果で続けて引いた時は、後のカードが動いている間に、先のカードの光が終わる。並べ直しを待たずに削除する。
  const drawnAt = new Set(draws.map(({ index }) => index))
  cards.forEach((card, at) => {
    if (drawnAt.has(at)) return
    card.style.removeProperty('--draw-glow')
    card.style.removeProperty('--draw-lift')
  })
  for (const draw of draws) {
    cards[draw.index]?.style.setProperty('--draw-glow', String(drawGlow(draw, now)))
    cards[draw.index]?.style.setProperty('--draw-lift', String(drawLift(draw, now)))
  }
}

/** 動いているカードが進んだ分だけ、ほかの手札を寄せる。 */
function slideHand(
  hand: HTMLElement,
  whose: Whose,
  cards: readonly HTMLElement[],
  draws: readonly ShownDraw[],
  now: number,
  lefts: Map<string, readonly number[]>,
): void {
  hand.classList.add(MOVING_HAND)
  // 動いているカードは、進んだ分だけ場所を取る。枚数が端数の間は、前後の枚数の並びの間に置く。
  const count = draws.filter(isOnTheWay).reduce((sum, draw) => sum - 1 + drawProgress(draw, now), cards.length)
  const measured = (cardCount: number): readonly number[] => {
    const found = lefts.get(`${whose}:${cardCount}`)
    if (found !== undefined) return found
    const positions = leftsOf(hand, cardCount)
    lefts.set(`${whose}:${cardCount}`, positions)
    return positions
  }
  cards.forEach((card, at) => {
    const among = Math.max(count, at + 1)
    const fewer = Math.floor(among)
    const left = mix(measured(fewer)[at] ?? 0, measured(Math.ceil(among))[at] ?? 0, among - fewer)
    setFan(card, whose, at, among)
    card.style.setProperty('--fan-n', String(among))
    card.style.translate = `${left - (measured(cards.length)[at] ?? 0)}px 0`
  })
}

/** 並べ終わった状態に戻す。`transition` を止めたまま戻して、途中の位置から動いて見えないようにする。 */
function settleHand(hand: HTMLElement, whose: Whose, cards: readonly HTMLElement[]): void {
  hand.classList.add(MOVING_HAND)
  cards.forEach((card, at) => {
    setFan(card, whose, at, cards.length)
    for (const name of ['translate', '--fan-n', '--draw-glow', '--draw-lift']) card.style.removeProperty(name)
  })
  // ここで並べ直させないと、ブラウザは途中の値から `transition` を始める。
  void hand.offsetWidth
  hand.classList.remove(MOVING_HAND)
}

function setFan(card: HTMLElement, whose: Whose, at: number, count: number): void {
  const { tilt, drop } = fanOf(whose, at, count)
  card.style.setProperty('--r', `${tilt}deg`)
  card.style.setProperty('--y', `${drop}rem`)
}

const cardsIn = (hand: HTMLElement): readonly HTMLElement[] => [...hand.querySelectorAll<HTMLElement>(':scope > .card')]

const mix = (from: number, to: number, at: number): number => from + (to - from) * at

/**
 * `count` 枚の手札を並べた時の、1 枚ごとの左端。重なり方は `style.css` が枚数と幅から決定するので、同じ計算を
 * ここに書かず、見えない手札を同じ場所に一瞬だけ並べて測る。
 */
function leftsOf(hand: HTMLElement, count: number): readonly number[] {
  const ghost = hand.cloneNode(false) as HTMLElement
  ghost.style.cssText += `;position:absolute;visibility:hidden;box-sizing:border-box;width:${hand.offsetWidth}px;--n:${count}`
  const label = Object.assign(document.createElement('span'), { className: 'hand__label' })
  const cards = Array.from({ length: count }, () => Object.assign(document.createElement('div'), { className: 'card' }))
  ghost.append(label, ...cards)
  hand.after(ghost)
  // `offsetLeft` は整数に丸められて、動き始めと終わりに 1px 近くずれる。
  const { left } = ghost.getBoundingClientRect()
  const positions = cards.map((card) => card.getBoundingClientRect().left - left)
  ghost.remove()

  return positions
}

/**
 * スマートフォンで、引いたカードの入る右端が段の外にある時に、1 枚目が動く間に右端まで送る。複数枚でも、1 枚目が
 * 着く時に見えているようにするためである。送った後も、右端にある間は右端に留める。持ち上がっている間は傾かない分だけ段の幅が
 * 縮み、ブラウザが段を手前へ戻すためである。送っている途中でも、送り終えた後でも、指で段を動かした後は触らない。途中でカードが無くなった時（演出を飛ばした時など）は、その場で右端まで送り終える。
 */
function scrolledRow(hand: HTMLElement, draws: readonly ShownDraw[], scroll: RowScroll | undefined, now: number): RowScroll | undefined {
  const end = Math.max(hand.scrollWidth - hand.clientWidth, 0)
  if (draws.length === 0) {
    if (scroll !== undefined && (scroll.done ? staysAtEnd(hand, scroll, end) : end > scroll.from && staysWhereSent(hand, scroll, end))) hand.scrollLeft = end
    return undefined
  }

  const begunAt = Math.max(...draws.map((draw) => draw.begunAt))
  const current = scroll?.begunAt === begunAt ? scroll : { begunAt, from: hand.scrollLeft, at: hand.scrollLeft, done: false, end }
  if (current.done) {
    if (!staysAtEnd(hand, current, end)) return { ...current, end: Number.NaN }
    hand.scrollLeft = end
    return { ...current, end }
  }

  if (!staysWhereSent(hand, current, end)) return { ...current, done: true, end: Number.NaN }

  const progress = draws.some(({ state }) => state === '着いた') ? 1 : drawProgress({ startsAt: begunAt }, now)
  if (end > current.from) hand.scrollLeft = mix(current.from, end, progress)

  return { ...current, at: hand.scrollLeft, done: progress === 1, end }
}

/** 送っている途中の段が、前に塗った位置（幅が縮んでいれば、今の右端）から動かされていないか。 */
const staysWhereSent = (hand: HTMLElement, scroll: RowScroll, end: number): boolean => Math.abs(hand.scrollLeft - Math.min(scroll.at, end)) <= 1

/** 段が、前に塗った時の右端（幅が縮んでいれば、今の右端）から動かされていないか。 */
const staysAtEnd = (hand: HTMLElement, scroll: RowScroll, end: number): boolean => Math.abs(hand.scrollLeft - Math.min(scroll.end, end)) <= 1

/** 動いているカードを、山札と、手札の入る位置の間に置く。 */
function paintFlights(
  root: HTMLElement,
  hand: HTMLElement,
  whose: Whose,
  cards: readonly HTMLElement[],
  draws: readonly ShownDraw[],
  now: number,
  phone: boolean,
): void {
  const flights = [...root.querySelectorAll<HTMLElement>(`[data-${FLIGHT_ATTRIBUTE}]`)]
  const moving = draws.flatMap((draw) => {
    const flight = flights.find((each) => each.dataset[FLIGHT_ATTRIBUTE] === draw.key)
    const target = cards[draw.index]
    return flight === undefined || target === undefined ? [] : [{ draw, flight, target }]
  })
  if (moving.length === 0) return

  const region = whose === '自分' ? 'own' : 'opp'
  const deck = root.querySelector<HTMLElement>(`.zone--山札[data-region="${region}"] .pile > :is(.card, .zone__empty)`)?.getBoundingClientRect()
  if (deck === undefined) return
  const row = hand.getBoundingClientRect()
  // 全部を測ってから設定する。交互に行うと、1 枚ごとに並べ直しが起きる。
  const placed = moving.map(({ draw, flight, target }) => {
    const progress = drawProgress(draw, now)
    const width = target.offsetWidth
    const box = target.getBoundingClientRect()
    const middle = box.left + box.width / 2
    // スマートフォンの段は左右を切るので、段の外の行き先へは、段の端まで動かす。
    const x = mix(deck.left + deck.width / 2, phone ? Math.min(Math.max(middle, row.left), row.right) : middle, progress)
    const y = mix(deck.top + deck.height / 2, box.top + box.height / 2, progress)
    const pose = poseOf(target)
    const scale = mix(deck.width / (width || 1), pose.scale, progress)
    const transform =
      `translate(${x}px, ${y}px) rotate(${pose.tilt * progress}deg) scale(${scale}) ` +
      `translate(${-width / 2}px, ${-target.offsetHeight / 2}px)`
    return { flight, width, transform }
  })
  for (const { flight, width, transform } of placed) {
    flight.style.setProperty('--flight-width', `${width}px`)
    flight.style.transform = transform
  }
}

/** 手札に並ぶカードの、今の傾き（度）と大きさの倍率。どちらも CSS が決定するので、並べた結果から取得する。 */
function poseOf(card: HTMLElement): { readonly tilt: number; readonly scale: number } {
  const matrix = /^matrix\(([^,]+),([^,]+)/.exec(getComputedStyle(card).transform)
  if (matrix === null) return { tilt: 0, scale: 1 }

  const [across, along] = [Number(matrix[1]), Number(matrix[2])]
  return { tilt: (Math.atan2(along, across) * 180) / Math.PI, scale: Math.hypot(across, along) }
}

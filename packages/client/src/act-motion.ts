import type { Player } from '@revolution/engine'

import { ACT_ATTRIBUTE } from './act-flights.js'
import type { ActPart } from './act-flights.js'
import { COUNTING_NUMBER, MOVING_CARD } from './duel-board.js'
import { bezier, clamp, easeIn, easeOut, settling, valuesAt } from './motion-curve.js'
import { centerOf, countedValue, paintTally } from './number-tally.js'
import type { Box } from './number-tally.js'
import {
  FLIP_REST_MS,
  FLIP_TURN_MS,
  JUDGMENT_RECOVER_AT_MS,
  REVEAL_MOVE_MS,
  REVEAL_SHOW_MS,
  REVEAL_TO_ZONE_MS,
  SMASH_BACK_MS,
  SMASH_DASH_MS,
  SMASH_HOME_AT_MS,
  SMASH_HOME_MS,
  SMASH_STRUCK_AT_MS,
  SMASH_TALLY,
  movingSpanOf,
} from './phase-acts.js'
import type { SceneAct, ShownAct } from './phase-acts.js'

/*
 * 場面の中の動き（スマッシュと、スマッシュ判定）を画面に塗る（ADR-0080、対戦画面の仕様書の「プレイヤーへのダメージ」と
 * 「スマッシュ判定」）。`draw-motion.ts` と同じく、描き直すたびと `requestAnimationFrame` のたびに、時計の時刻から位置を
 * 計算する。進み具合を溜めないので、途中で描き直しても、画面の大きさが変化しても、時計どおりの位置から続く。
 */

type Whose = '自分' | '相手'
/** 中心の位置と、幅。 */
interface Pose {
  readonly x: number
  readonly y: number
  readonly w: number
}

/** 拡大した数値の文字の大きさ（px）。 */
const tallySize = (phone: boolean): number => (phone ? 30 : 46)
/** めくったカードを見せる時の幅（px）。 */
const revealWidth = (phone: boolean): number => (phone ? 125 : 150)
/** 飛んでいるユニットの、スクエアにいる時に対する大きさ。 */
const flyingScale = (phone: boolean): number => (phone ? 1.7 : 1.12)
/** ぶつかった所に表示する光の長さ。 */
const BURST_MS = 380
/** ぶつかった枠が揺れる長さ。 */
const SHAKE_MS = 420
const dashing = bezier(0.6, 0, 1, 0.6)

export interface ActMotion {
  /** 描き直した後に、今の時刻の状態を塗る。動く要素がある間は、自分で塗り続ける。 */
  readonly show: (act: ShownAct | undefined, viewer: Player | undefined) => void
  /** 画面の大きさが変化した時に、塗り直す。 */
  readonly repaint: () => void
  readonly stop: () => void
}

export function createActMotion({ root, clock, isPhone }: {
  readonly root: HTMLElement
  readonly clock: () => number
  readonly isPhone: () => boolean
}): ActMotion {
  let shown: ShownAct | undefined
  let viewer: Player | undefined
  let frame: number | undefined
  /** ぶつかって揺らしている枠。 */
  let shaken: HTMLElement | undefined

  const cancel = (): void => {
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
  }
  const run = (): void => {
    cancel()
    // 揺れている枠の数値の位置を測らないように、先に戻す。動きが終わった後と、飛ばした後も、ここで戻る。
    shaken?.style.removeProperty('transform')
    shaken = undefined
    if (shown === undefined) return
    const elapsed = clock() - shown.startedAt
    const moving = movingSpanOf(shown.act, shown.reducedMotion)
    if (moving === undefined) return
    // 動き始める前にも 1 度塗る。塗るまでの要素は画面の左上にあるので、始めから隠しておくためである。
    shaken = paintAct(root, shown, elapsed, (player) => (player === viewer ? '自分' : '相手'), isPhone())
    if (elapsed >= moving.from && elapsed < moving.until) frame = requestAnimationFrame(run)
  }

  return {
    show: (act, by) => {
      shown = act
      viewer = by
      run()
    },
    repaint: run,
    stop: cancel,
  }
}

/** 動きを塗る。揺らした枠があれば返す。 */
function paintAct(
  root: HTMLElement,
  { act, reducedMotion }: ShownAct,
  elapsed: number,
  whoseOf: (player: Player) => Whose,
  phone: boolean,
): HTMLElement | undefined {
  switch (act.kind) {
    case 'スマッシュ':
      return paintSmash(root, act, elapsed, whoseOf(act.target), phone)
    case '判定の開始': {
      const number = root.querySelector<HTMLElement>(`.duel .player--${whoseOf(act.player)} .${COUNTING_NUMBER}`)
      if (number !== null) number.textContent = String(countedValue(act.from, act.to, elapsed - JUDGMENT_RECOVER_AT_MS))
      return undefined
    }
    case 'めくる':
      paintReveal(root, elapsed, whoseOf(act.player), phone, reducedMotion)
      return undefined
    case '裏返す':
      paintFlip(root, elapsed, whoseOf(act.player))
      return undefined
    case '判定の終了':
      return undefined
  }
}

const partOf = (root: HTMLElement, part: ActPart): HTMLElement | null => root.querySelector<HTMLElement>(`[data-${ACT_ATTRIBUTE}="${part}"]`)

/** 中心・幅・横の縮み方から、要素の変形を設定する。 */
function place(node: HTMLElement, { x, y, w }: Pose, squash = 1): void {
  const scale = w / (node.offsetWidth || 1)
  node.style.transform = `translate(${x}px, ${y}px) scale(${scale * squash}, ${scale}) translate(${-node.offsetWidth / 2}px, ${-node.offsetHeight / 2}px)`
}

const showing = (node: HTMLElement, visible: boolean): void => {
  node.style.visibility = visible ? 'visible' : 'hidden'
}

/** 2 つの位置の間。`progress` は、緩急を付けた後の進み具合。 */
const between = (from: Pose, to: Pose, progress: number): Pose => valuesAt([{ at: 0, values: { ...from } }, { at: 1, values: { ...to } }], progress)

/** ユニットが飛ぶ道筋。`back` は下がった所、`near` はぶつかった所、`contact` はカードと枠の縁が当たる点。 */
export function smashPath(unit: Box, panel: Box, phone: boolean): { readonly home: Pose; readonly back: Pose; readonly near: Pose; readonly contact: { readonly x: number; readonly y: number } } {
  const home = { ...centerOf(unit), w: unit.width }
  const aim = centerOf(panel)
  const [dx, dy] = [aim.x - home.x, aim.y - home.y]
  const far = Math.hypot(dx, dy) || 1
  const [ux, uy] = [dx / far, dy / far]
  // カードの縁が枠の縁に当たる所で止める。奥まで入ると、拡大した数値に重なるためである。
  const reach = Math.min(panel.width / 2 / Math.abs(dx || 1), panel.height / 2 / Math.abs(dy || 1))
  const contact = { x: aim.x - dx * reach, y: aim.y - dy * reach }
  const w = unit.width * flyingScale(phone)
  const half = Math.min(w / 2 / Math.max(Math.abs(ux), 0.001), (w * 0.75) / Math.max(Math.abs(uy), 0.001)) * 0.8

  return {
    home,
    back: { x: home.x - ux * unit.width * 0.35, y: home.y - uy * unit.width * 0.35, w },
    near: { x: contact.x - ux * half, y: contact.y - uy * half, w },
    contact,
  }
}

function paintSmash(root: HTMLElement, { from, amount }: Extract<SceneAct, { readonly kind: 'スマッシュ' }>, elapsed: number, target: Whose, phone: boolean): HTMLElement | undefined {
  const panel = root.querySelector<HTMLElement>(`.duel .player--${target}`)
  if (panel === null) return undefined
  const panelBox = panel.getBoundingClientRect()
  const unit = root.querySelector<HTMLElement>(`.duel .square .${MOVING_CARD}`)
  const flight = partOf(root, '飛ぶカード')
  // 戻り終えた後は、スクエアのカードを表示する。
  const path = unit === null ? undefined : smashPath(unit.getBoundingClientRect(), panelBox, phone)
  if (flight !== null) {
    showing(flight, path !== undefined)
    if (path !== undefined) {
      flight.style.setProperty('--flight-width', `${path.home.w}px`)
      place(flight, smashingPose(path, elapsed))
    }
  }
  if (amount === 0) return undefined

  const [number, gain, damage] = [partOf(root, '数値'), partOf(root, '増減'), panel.querySelector<HTMLElement>('.player__damage strong')]
  if (number !== null && gain !== null && damage !== null) {
    paintTally({ number, gain, home: damage.getBoundingClientRect(), size: tallySize(phone), from, to: from + amount, timing: SMASH_TALLY }, elapsed)
  }
  const struck = elapsed - SMASH_STRUCK_AT_MS
  const burst = partOf(root, '火花')
  if (burst !== null) {
    const bursting = path !== undefined && struck >= 0 && struck < BURST_MS
    showing(burst, bursting)
    if (bursting) {
      const { opacity, scale } = valuesAt(
        [
          { at: 0, values: { opacity: 1, scale: 0.3 } },
          { at: 0.5, values: { opacity: 0.9, scale: 1 } },
          { at: 1, values: { opacity: 0, scale: 1.35 } },
        ],
        settling(struck / BURST_MS),
      )
      burst.style.left = `${path.contact.x}px`
      burst.style.top = `${path.contact.y}px`
      burst.style.opacity = String(opacity)
      burst.style.transform = `scale(${scale})`
    }
  }
  if (struck < 0 || struck >= SHAKE_MS) return undefined
  const away = target === '相手' ? -1 : 1
  const points = [[0, 0], [-6, away * 9], [7, away * -4], [-4, 0], [0, 0]] as const
  const { x, y } = valuesAt(points.map(([dx, dy], at) => ({ at: at / (points.length - 1), values: { x: dx, y: dy } })), settling(struck / SHAKE_MS))
  panel.style.transform = `translate(${x}px, ${y}px)`
  return panel
}

function smashingPose({ home, back, near }: ReturnType<typeof smashPath>, elapsed: number): Pose {
  if (elapsed < SMASH_BACK_MS) return between(home, back, easeOut(elapsed / SMASH_BACK_MS))
  if (elapsed < SMASH_STRUCK_AT_MS) return between(back, near, dashing((elapsed - SMASH_BACK_MS) / SMASH_DASH_MS))
  return between(near, home, settling((elapsed - SMASH_HOME_AT_MS + SMASH_HOME_MS) / SMASH_HOME_MS))
}

const smashZoneOf = (root: HTMLElement, whose: Whose): HTMLElement | null => root.querySelector<HTMLElement>(`.duel .group--${whose} .zone--スマッシュゾーン`)

/** 置く先。盤面に置いたカードの位置を測る。 */
const spotOf = (zone: HTMLElement): Pose => {
  const box = (zone.querySelector<HTMLElement>(`.${MOVING_CARD}`) ?? zone).getBoundingClientRect()
  return { ...centerOf(box), w: box.width }
}

/** 山札の 1 番上から、ゾーンのすぐ盤面側へ動かして見せ、ゾーンへ入れる。 */
function paintReveal(root: HTMLElement, elapsed: number, whose: Whose, phone: boolean, reducedMotion: boolean): void {
  const flight = partOf(root, 'めくるカード')
  const zone = smashZoneOf(root, whose)
  if (flight === null || zone === null) return
  const ended = elapsed >= (reducedMotion ? REVEAL_SHOW_MS : REVEAL_SHOW_MS + REVEAL_TO_ZONE_MS)
  showing(flight, !ended)
  if (ended) return

  const w = revealWidth(phone)
  flight.style.setProperty('--flight-width', `${w}px`)
  const box = (zone.querySelector<HTMLElement>('.zone__summary') ?? zone).getBoundingClientRect()
  const height = flight.offsetHeight
  const beside = {
    x: Math.max(w / 2 + 8, Math.min(window.innerWidth - w / 2 - 8, box.left + box.width / 2)),
    // 盤面の側。自分のゾーンなら上、相手のゾーンなら下。
    y: whose === '自分' ? box.top - height / 2 - 10 : box.bottom + height / 2 + 10,
    w,
  }
  if (reducedMotion) {
    place(flight, beside)
    return
  }
  if (elapsed >= REVEAL_SHOW_MS) {
    place(flight, between(beside, spotOf(zone), settling((elapsed - REVEAL_SHOW_MS) / REVEAL_TO_ZONE_MS)))
    return
  }
  const region = whose === '自分' ? 'own' : 'opp'
  const deck = root.querySelector<HTMLElement>(`.zone--山札[data-region="${region}"] .pile > :is(.card, .zone__empty)`)?.getBoundingClientRect()
  const source = deck === undefined ? beside : { ...centerOf(deck), w: deck.width }
  place(flight, between(source, beside, settling(elapsed / REVEAL_MOVE_MS)))
}

/** ゾーンに置いたカードを、横に縮めて裏返す。 */
function paintFlip(root: HTMLElement, elapsed: number, whose: Whose): void {
  const [front, back, zone] = [partOf(root, '表'), partOf(root, '裏'), smashZoneOf(root, whose)]
  if (front === null || back === null || zone === null) return
  const turning = elapsed - FLIP_REST_MS
  const half = FLIP_TURN_MS / 2
  showing(front, turning >= 0 && turning < half)
  showing(back, turning >= half)
  if (turning < 0) return

  const spot = spotOf(zone)
  const side = turning < half ? front : back
  side.style.setProperty('--flight-width', `${spot.w}px`)
  place(side, spot, turning < half ? 1 - easeIn(turning / half) : easeOut(clamp((turning - half) / half)))
}

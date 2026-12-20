import type { Player } from '@revolution/engine'

import { ACT_ATTRIBUTE } from './act-flights.js'
import { BATTLE_MS, CLASH_RETURN_MS, FALL_MS, clashOf } from './battle-acts.js'
import type { BattleAct, FallingCard } from './battle-acts.js'
import { BURN_MS, BURN_TALLY, DISCARD_RING_MS, STAT_TALLY } from './effect-acts.js'
import type { EffectAct } from './effect-acts.js'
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
  movingSpansOf,
} from './phase-acts.js'
import type { SceneAct, ShownAct } from './phase-acts.js'

/*
 * 場面の中の動き（スマッシュ・スマッシュ判定・バトル）を画面に塗る（ADR-0080、対戦画面の仕様書の「プレイヤーへのダメージ」
 * 「スマッシュ判定」「バトル」「捨札に置かれるユニット」）。`draw-motion.ts` と同じく、描き直すたびと `requestAnimationFrame` のたびに、時計の時刻から位置を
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
/** 拡大した BP・SP の文字の大きさ（px）。 */
const statSize = (phone: boolean): number => (phone ? 19 : 30)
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
  /** バトルでぶつかって動かした・光らせたカード。次に塗る前に戻す。 */
  let touched: readonly HTMLElement[] = []

  const cancel = (): void => {
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
  }
  const run = (): void => {
    cancel()
    // 揺れている枠の数値の位置を測らないように、先に戻す。動きが終わった後と、飛ばした後も、ここで戻る。
    shaken?.style.removeProperty('transform')
    shaken = undefined
    for (const card of touched) {
      card.style.removeProperty('translate')
      card.style.removeProperty('z-index')
      card.style.removeProperty('--ring')
      card.classList.remove(STRUCK_CARD, RINGED_CARD)
    }
    touched = []
    if (shown === undefined) return
    const elapsed = clock() - shown.startedAt
    const spans = movingSpansOf(shown.act, shown.reducedMotion)
    const whoseOf = (player: Player): Whose => (player === viewer ? '自分' : '相手')
    // 動き始める前にも 1 度塗る。塗るまでの要素は画面の左上にあるので、始めから隠しておくためである。効果の結果は、
    // 動く要素が無い間も、カードを光らせる。
    if (isEffectAct(shown.act)) {
      const painted = paintEffect(root, shown.act, elapsed, whoseOf, isPhone(), shown.reducedMotion)
      touched = painted.touched
      shaken = painted.shaken
    } else if (spans.length === 0) {
      return
    } else if (isBattleAct(shown.act)) touched = paintBattle(root, shown.act, elapsed, whoseOf, isPhone(), shown.reducedMotion)
    else shaken = paintAct(root, shown, elapsed, whoseOf, isPhone())
    if (spans.some(({ from, until }) => elapsed >= from && elapsed < until)) frame = requestAnimationFrame(run)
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
    default:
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
  return shakePanel(panel, struck, target)
}

/** ぶつかってから `struck` ミリ秒の、プレイヤーの枠の揺れ。揺らしている間は枠を返す。 */
function shakePanel(panel: HTMLElement, struck: number, target: Whose): HTMLElement | undefined {
  if (struck < 0 || struck >= SHAKE_MS) return undefined
  const away = target === '相手' ? -1 : 1
  const points = [[0, 0], [-6, away * 9], [7, away * -4], [-4, 0], [0, 0]] as const
  const { x, y } = valuesAt(points.map(([dx, dy], at) => ({ at: at / (points.length - 1), values: { x: dx, y: dy } })), settling(struck / SHAKE_MS))
  panel.style.transform = `translate(${x}px, ${y}px)`
  return panel
}

/** ぶつかった所の光。 */
function paintBurst(root: HTMLElement, contact: { readonly x: number; readonly y: number } | undefined, struck: number): void {
  const burst = partOf(root, '火花')
  if (burst === null) return
  const bursting = contact !== undefined && struck >= 0 && struck < BURST_MS
  showing(burst, bursting)
  if (!bursting) return
  const { opacity, scale } = valuesAt(
    [
      { at: 0, values: { opacity: 1, scale: 0.3 } },
      { at: 0.5, values: { opacity: 0.9, scale: 1 } },
      { at: 1, values: { opacity: 0, scale: 1.35 } },
    ],
    settling(struck / BURST_MS),
  )
  burst.style.left = `${contact.x}px`
  burst.style.top = `${contact.y}px`
  burst.style.opacity = String(opacity)
  burst.style.transform = `scale(${scale})`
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

/** ダメージを受けたユニットの、光っている間のクラス。 */
const STRUCK_CARD = 'card--打たれた'
/** ダメージを受けたユニットが光る時間と、震える時間。 */
const STRUCK_GLOW_MS = 450
const SHIVER_MS = 350

/** 拡大した枠の中のユニットの、ダメージの数字のクラス。 */
const ZOOMED_BLOW = 'blow--拡大'
/** 光らせているカードのクラス。色は `--ring` に設定する。 */
const RINGED_CARD = 'card--光る'
/** 結果ごとの、カードの縁の光の色。 */
const RING = { 上がる: '#e08a00', 下がる: '#2f6fd0', フリーズ: '#2f7fd6', 効果: '#e08a00', 破壊: '#d81428', 捨札: '#ffd23a' } as const

const isEffectAct = (act: SceneAct): act is EffectAct => act.kind === '効果の帯' || act.kind === '結果の帯'

/** 盤面のカード。拡大した枠の中にいればそこの、いなければ盤面のスクエアのカード。 */
function cardElementOf(root: HTMLElement, id: string): HTMLElement | null {
  return (
    root.querySelector<HTMLElement>(`.duel > .stage:not([aria-hidden]) [data-card-id="${id}"]`) ??
    root.querySelector<HTMLElement>(`.duel .board .square [data-card-id="${id}"]`)
  )
}

/** カードの縁を光らせる。 */
function ring(card: HTMLElement | null, color: string, touched: HTMLElement[]): void {
  if (card === null) return
  card.classList.add(RINGED_CARD)
  card.style.setProperty('--ring', color)
  touched.push(card)
}

/** 今表示している帯（入ってくる途中のものを含む、いちばん新しいもの）の位置と大きさ。 */
function currentBandBox(root: HTMLElement): DOMRect | undefined {
  const bands = root.querySelectorAll<HTMLElement>('.duel .overlay-layer .effect-band')
  return bands[bands.length - 1]?.getBoundingClientRect()
}

/**
 * 結果の帯と同時に起こす盤面の動き（仕様書の「効果の帯と結果の帯」「数値の変化」「プレイヤーへのダメージ」「捨札に
 * 置かれるユニット」）。動かした・光らせたカードと、揺らしたプレイヤーの枠を返す（次に塗る前に戻す）。
 */
function paintEffect(
  root: HTMLElement,
  act: EffectAct,
  elapsed: number,
  whoseOf: (player: Player) => Whose,
  phone: boolean,
  reducedMotion: boolean,
): { readonly touched: readonly HTMLElement[]; readonly shaken: HTMLElement | undefined } {
  const touched: HTMLElement[] = []
  if (act.kind === '効果の帯') return { touched, shaken: undefined }
  const { result } = act
  switch (result.kind) {
    case 'ダメージ': {
      const numbers = partsOf(root, 'ダメージ')
      const shifts = new Map<HTMLElement, number>()
      result.hits.forEach(({ card }, at) => {
        const target = cardElementOf(root, card)
        const number = numbers[at]
        if (target === null) {
          if (number !== undefined) showing(number, false)
          return
        }
        if (elapsed < STRUCK_GLOW_MS) {
          target.classList.add(STRUCK_CARD)
          touched.push(target)
          const points = [0, -5, 5, -3, 0]
          if (!reducedMotion && elapsed < SHIVER_MS) {
            shifts.set(target, valuesAt(points.map((each, index) => ({ at: index / (points.length - 1), values: { x: each } })), elapsed / SHIVER_MS).x)
          }
        }
        if (number === undefined) return
        // 拡大した枠の中のユニットには、バトルダメージと同じ大きさの数字を表示する。
        number.classList.toggle(ZOOMED_BLOW, target.closest('.stage') !== null)
        paintBlow(number, centerOf(target.getBoundingClientRect()), elapsed, BATTLE_MS.number, reducedMotion)
      })
      for (const [card, x] of shifts) card.style.translate = `${x}px 0`
      return { touched, shaken: undefined }
    }
    case '数値': {
      const [numbers, gains] = [partsOf(root, '数値'), partsOf(root, '増減')]
      const avoid = currentBandBox(root)
      result.changes.forEach(({ card, part, from, to, side }, at) => {
        const unit = cardElementOf(root, card)
        ring(unit, to > from ? RING.上がる : RING.下がる, touched)
        const [number, gain, value] = [numbers[at], gains[at], unit?.querySelector<HTMLElement>(`.card__${part}`)]
        if (number === undefined || gain === undefined) return
        if (unit === null || value === null || value === undefined) {
          showing(number, false)
          showing(gain, false)
          return
        }
        showing(number, true)
        // SP の地は、カードの色の帯と同じにする。BP は黒のまま（仕様書の「数値の変化」）。
        // ユニットの SP の地は、要素自身ではなく `::before` に塗ってあり、要素の背景色は透明である。カードの色の帯と
        // 同じカスタムプロパティから取得し、半透明の所が透けないよう、下に白を敷く。
        if (part === 'sp') {
          const look = getComputedStyle(value)
          const band = look.getPropertyValue('--card-art-band-gradient').trim()
          const ink = look.getPropertyValue('--card-art-band-ink').trim()
          number.style.background = band === '' ? look.backgroundColor : `${band}, #fff`
          number.style.color = ink === '' ? look.color : ink
        }
        paintTally(
          {
            number,
            gain,
            home: value.getBoundingClientRect(),
            size: statSize(phone),
            from,
            to,
            timing: STAT_TALLY,
            beside: side === 0 ? undefined : { card: unit.getBoundingClientRect(), side },
            avoid,
          },
          elapsed,
        )
      })
      return { touched, shaken: undefined }
    }
    case 'プレイヤーへのダメージ': {
      const target = whoseOf(result.player)
      const panel = root.querySelector<HTMLElement>(`.duel .player--${target}`)
      const damage = panel?.querySelector<HTMLElement>('.player__damage strong')
      const [number, gain, shot] = [partOf(root, '数値'), partOf(root, '増減'), partOf(root, '飛ぶ値')]
      if (panel === null || panel === undefined || damage === null || damage === undefined || number === null || gain === null) return { touched, shaken: undefined }
      const spot = paintTally({ number, gain, home: damage.getBoundingClientRect(), size: tallySize(phone), from: result.from, to: result.from + result.amount, timing: BURN_TALLY }, elapsed)
      if (shot !== null) paintShot(shot, currentBandBox(root), spot, elapsed)
      const struck = elapsed - BURN_MS.struck
      paintBurst(root, spot, struck)
      return { touched, shaken: shakePanel(panel, struck, target) }
    }
    case '捨札へ': {
      if (elapsed < DISCARD_RING_MS) for (const { card } of result.falls) ring(cardElementOf(root, card.id), result.destroyed ? RING.破壊 : RING.捨札, touched)
      if (!reducedMotion) paintFalls(root, result, elapsed, whoseOf, phone)
      return { touched, shaken: undefined }
    }
    case '光る':
      for (const card of result.cards) ring(cardElementOf(root, card), result.tone === 'フリーズ' ? RING.フリーズ : RING.効果, touched)
      return { touched, shaken: undefined }
    case '帯だけ':
      return { touched, shaken: undefined }
  }
}

/** ダメージの数字と「BP 0」。`shownFor` の間、ユニットの上に表示する。 */
function paintBlow(number: HTMLElement, center: { readonly x: number; readonly y: number }, elapsed: number, shownFor: number, reducedMotion: boolean): void {
  const visible = elapsed >= 0 && elapsed < shownFor
  showing(number, visible)
  if (!visible) return
  const { opacity, scale } = valuesAt(
    [
      { at: 0, values: { opacity: 0, scale: reducedMotion ? 1 : 1.8 } },
      { at: 0.2, values: { opacity: 1, scale: 1 } },
      { at: 0.85, values: { opacity: 1, scale: 1 } },
      { at: 1, values: { opacity: 0, scale: reducedMotion ? 1 : 0.95 } },
    ],
    settling(elapsed / shownFor),
  )
  number.style.left = `${center.x}px`
  number.style.top = `${center.y}px`
  number.style.opacity = String(opacity)
  number.style.transform = `scale(${scale})`
}

/** 効果のダメージの値。結果の帯の上で大きくなり、プレイヤーの数値までまっすぐ飛んで、ぶつかったら消える。 */
function paintShot(shot: HTMLElement, band: DOMRect | undefined, spot: { readonly x: number; readonly y: number }, elapsed: number): void {
  const flying = elapsed < BURN_MS.struck
  showing(shot, flying)
  if (!flying) return
  const from = band === undefined ? { x: window.innerWidth / 2, y: window.innerHeight / 2 } : { x: band.left + band.width / 2, y: band.top + band.height / 2 }
  const rising = elapsed < BURN_MS.rise
  const progress = rising ? 0 : dashing((elapsed - BURN_MS.rise) / (BURN_MS.struck - BURN_MS.rise))
  const scale = rising ? 0.5 + 0.75 * easeOut(elapsed / BURN_MS.rise) : 1.25 - 0.3 * progress
  shot.style.left = `${from.x + (spot.x - from.x) * progress}px`
  shot.style.top = `${from.y + (spot.y - from.y) * progress}px`
  shot.style.opacity = String(rising ? easeOut(elapsed / BURN_MS.rise) : 1)
  shot.style.transform = `scale(${scale})`
}

const BATTLE_KINDS: ReadonlySet<SceneAct['kind']> = new Set(['バトルの開始', 'バトルのステップ', 'バトルダメージ', 'バトルダメージなし', '捨札へ動く', 'バトルの終了', '拡大をやめる', '拡大に戻る'])
const isBattleAct = (act: SceneAct): act is BattleAct => BATTLE_KINDS.has(act.kind)
const partsOf = (root: HTMLElement, part: ActPart): readonly HTMLElement[] => [...root.querySelectorAll<HTMLElement>(`[data-${ACT_ATTRIBUTE}="${part}"]`)]

/**
 * バトルのユニット。拡大した枠があればその中の、無ければ盤面のバトルのスクエアの、`whose` が支配するユニット。
 * 枠の中のカードも、盤面のカードも、支配者のクラス（`card--自分`・`card--相手`）を持つ。
 */
function fighterOf(root: HTMLElement, whose: Whose): HTMLElement | null {
  return (
    root.querySelector<HTMLElement>(`.duel > .stage:not([aria-hidden]) .stage__slot--${whose} > .card`) ??
    root.querySelector<HTMLElement>(`.duel .board .square--バトル中 > .card--${whose}:not(.card--拡大中)`)
  )
}

/** バトルの動きを塗る。動かした・光らせたカードを返す（次に塗る前に戻す）。 */
function paintBattle(root: HTMLElement, act: BattleAct, elapsed: number, whoseOf: (player: Player) => Whose, phone: boolean, reducedMotion: boolean): readonly HTMLElement[] {
  switch (act.kind) {
    case 'バトルダメージ':
      return paintClash(root, act, elapsed, whoseOf, reducedMotion)
    case 'バトルダメージなし': {
      const [label] = partsOf(root, 'ダメージなし')
      const stage = root.querySelector<HTMLElement>('.duel > .stage') ?? root.querySelector<HTMLElement>('.duel .board .square--バトル中')
      if (label === undefined || stage === null) return []
      const box = stage.getBoundingClientRect()
      label.style.left = `${box.left + box.width / 2}px`
      label.style.top = `${box.top + box.height / 2 + 12}px`
      const { opacity } = valuesAt(
        [
          { at: 0, values: { opacity: 0 } },
          { at: 0.15, values: { opacity: 1 } },
          { at: 0.85, values: { opacity: 1 } },
          { at: 1, values: { opacity: 0 } },
        ],
        elapsed / BATTLE_MS.none,
      )
      label.style.opacity = String(opacity)
      return []
    }
    case '捨札へ動く': {
      // BP が 0 になって倒れたユニットの「BP 0」。
      const labels = partsOf(root, 'BP0')
      ;(act.zeroed ?? []).forEach((card, at) => {
        const [label, unit] = [labels[at], cardElementOf(root, card)]
        if (label === undefined) return
        if (unit === null) showing(label, false)
        else paintBlow(label, centerOf(unit.getBoundingClientRect()), elapsed, BATTLE_MS.number, reducedMotion)
      })
      if (!reducedMotion) paintFalls(root, act, elapsed, whoseOf, phone)
      return []
    }
    default:
      return []
  }
}

/**
 * ぶつかる動きと、ダメージの数字。両方が与える時は両方が、片方だけが与える時は与える側だけが動く。数字は、ぶつかって
 * から、ダメージを受けたユニットの上に表示する。
 */
function paintClash(
  root: HTMLElement,
  act: Extract<BattleAct, { readonly kind: 'バトルダメージ' }>,
  elapsed: number,
  whoseOf: (player: Player) => Whose,
  reducedMotion: boolean,
): readonly HTMLElement[] {
  const touched: HTMLElement[] = []
  const numbers = partsOf(root, 'ダメージ')
  const clash = clashOf(reducedMotion)
  const reach = act.hits.length > 1 ? 0.3 : 0.4
  // 動かす前に、両方の元の位置を測っておく。1 枚目を動かしてから 2 枚目を測ると、近づいた相手との距離になる。
  const fighters = new Map<Whose, HTMLElement | null>((['自分', '相手'] as const).map((whose) => [whose, fighterOf(root, whose)]))
  const centers = new Map<HTMLElement, { readonly x: number; readonly y: number }>(
    [...fighters.values()].flatMap((fighter) => (fighter === null ? [] : [[fighter, centerOf(fighter.getBoundingClientRect())] as const])),
  )
  // 動く量は、ぶつかる動きと震えをカードごとに足してから、1 回ずつ塗る。
  const shifts = new Map<HTMLElement, number>()
  const shift = (card: HTMLElement, x: number): void => {
    shifts.set(card, (shifts.get(card) ?? 0) + x)
    if (!touched.includes(card)) touched.push(card)
  }
  act.hits.forEach((hit, at) => {
    const by = whoseOf(hit.by)
    const attacker = fighters.get(by) ?? null
    const target = fighters.get(by === '自分' ? '相手' : '自分') ?? null
    const number = numbers[at]
    if (attacker !== null && target !== null && !reducedMotion && elapsed < clash + CLASH_RETURN_MS) {
      const dx = centers.get(target)!.x - centers.get(attacker)!.x
      const { x } = valuesAt(
        [
          { at: 0, values: { x: 0 }, ease: easeIn },
          { at: 0.4, values: { x: -dx * 0.18 }, ease: easeIn },
          { at: 0.72, values: { x: dx * reach }, ease: easeIn },
          { at: 1, values: { x: 0 } },
        ],
        elapsed / (clash + CLASH_RETURN_MS),
      )
      attacker.style.zIndex = '5'
      shift(attacker, x)
    }
    const struck = elapsed - clash
    if (target !== null && struck >= 0 && struck < STRUCK_GLOW_MS) {
      target.classList.add(STRUCK_CARD)
      const points = [0, -5, 5, -3, 0]
      const shiver = !reducedMotion && struck < SHIVER_MS ? valuesAt(points.map((each, index) => ({ at: index / (points.length - 1), values: { x: each } })), struck / SHIVER_MS).x : 0
      shift(target, shiver)
    }
    if (number === undefined) return
    // 消える時刻は、動きを減らす設定でも同じにする（場面の長さを変更しない）。
    const shownFor = BATTLE_MS.clash + BATTLE_MS.number - clash
    const showing = target !== null && struck >= 0 && struck < shownFor
    number.style.visibility = showing ? 'visible' : 'hidden'
    if (!showing) return
    const center = centers.get(target)!
    const { opacity, scale } = valuesAt(
      [
        { at: 0, values: { opacity: 0, scale: reducedMotion ? 1 : 1.8 } },
        { at: 0.2, values: { opacity: 1, scale: 1 } },
        { at: 0.85, values: { opacity: 1, scale: 1 } },
        { at: 1, values: { opacity: 0, scale: reducedMotion ? 1 : 0.95 } },
      ],
      settling(struck / shownFor),
    )
    number.style.left = `${center.x}px`
    number.style.top = `${center.y}px`
    number.style.opacity = String(opacity)
    number.style.transform = `scale(${scale})`
  })
  for (const [card, x] of shifts) card.style.translate = `${x}px 0`
  return touched
}

/** 持ち主の捨札の置き場所。スマートフォンでは、画面の端の「捨札」のつまみ。 */
function pileOf(root: HTMLElement, whose: Whose, phone: boolean): Pose | undefined {
  if (phone) {
    const knob = root.querySelector<HTMLElement>(`.duel .drawer--${whose} .drawer__knob[aria-label^="${whose}の捨札（"]`)
    if (knob === null) return undefined
    return { ...centerOf(knob.getBoundingClientRect()), w: 24 }
  }
  const pile = root.querySelector<HTMLElement>(`.duel .group--${whose}.group--捨札 .zone--捨札 .pile > :is(.card, .zone__empty)`)
  if (pile === null) return undefined
  const box = pile.getBoundingClientRect()
  return { ...centerOf(box), w: box.width }
}

/**
 * 捨札へ動き始めるユニット。拡大した枠の中にいればそこの、いなければ盤面のスクエアのカードである。バトル終了ステップには、
 * 今のバトルのスクエアの外にいる、中央エリアを指定してプレイしたユニットも捨札に置く（総合ルール 第3部 第16章 2-2）ので、
 * 枠の中のどちら側かでは探さない。
 */
function fallingCardOf(root: HTMLElement, id: string): HTMLElement | null {
  return (
    root.querySelector<HTMLElement>(`.duel > .stage:not([aria-hidden]) [data-card-id="${id}"]`) ??
    root.querySelector<HTMLElement>(`.duel .board .square [data-card-id="${id}"]`)
  )
}

/** バトルダメージで倒れたユニットを、持ち主の捨札へ動かす。横向きのカードは、動きながら縦に戻す。 */
function paintFalls(root: HTMLElement, act: { readonly falls: readonly FallingCard[] }, elapsed: number, whoseOf: (player: Player) => Whose, phone: boolean): void {
  const flights = partsOf(root, '捨札へ')
  act.falls.forEach(({ card, delay }, at) => {
    const flight = flights[at]
    if (flight === undefined) return
    const progress = (elapsed - delay) / FALL_MS.move
    const source = progress >= 0 && progress < 1 ? fallingCardOf(root, card.id) : null
    const pile = progress >= 0 && progress < 1 ? pileOf(root, whoseOf(card.owner), phone) : undefined
    showing(flight, source !== null && pile !== undefined)
    if (source === null || pile === undefined) return
    const box = source.getBoundingClientRect()
    const turned = card.orientation === 'フリーズ'
    // 横向きのカードも、回っているのは面（`.card__face`）だけで、測るカードの外枠は縦長のままである。縦に戻した時の幅は、
    // 向きによらず外枠の幅である。
    const from = { ...centerOf(box), w: Math.max(box.width, 40) }
    const pose = between(from, pile, settling(progress))
    flight.style.setProperty('--flight-width', `${from.w}px`)
    const scale = pose.w / (flight.offsetWidth || 1)
    const turn = turned ? 90 * (1 - settling(progress)) : 0
    flight.style.transform = `translate(${pose.x}px, ${pose.y}px) rotate(${turn}deg) scale(${scale}) translate(${-flight.offsetWidth / 2}px, ${-flight.offsetHeight / 2}px)`
  })
}

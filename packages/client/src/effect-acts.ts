import type { CardId, LoggedInstruction, Player, TrackingId, WireCardInstance, WireLoggedEvent, WirePerspective } from '@revolution/engine'

import { BATTLE_MS, FALL_MS, fallDelays } from './battle-acts.js'
import type { FallingCard, MovingSpan } from './battle-acts.js'
import { TALLY_MS } from './number-tally.js'
import type { TallyTiming } from './number-tally.js'
import { effectResolutionsOf } from './view-model.js'
import type { EffectResolutionView } from './view-model.js'

/*
 * 効果の解決の演出（対戦画面の仕様書の「効果の帯と結果の帯」「数値の変化」「プレイヤーへのダメージ」「捨札に置かれる
 * ユニット」）。効果の帯で何の効果かを見せ、結果の帯で起きたことを 1 つずつ見せる。盤面のその場所の動きは、結果の帯と
 * 同時に始める。
 *
 * `phase-acts.ts` と同じく、純粋な関数だけを置き、時計は持たない。長さはどれも仕様書の値で、検証環境で遊んでから
 * 調整するので、変更する時は `BAND_MS` と `number-tally.ts` の `TALLY_MS` の値だけを変更すればよい。
 */

/** 効果の帯と結果の帯の長さ（ミリ秒）。モックの `staged-mock.js` の `MS.band` と同じ値にする。 */
export const BAND_MS = {
  /** 効果の帯を表示する時間。 */
  heading: 1000,
  /** 結果の帯 1 本を表示する時間（数値が変化する結果を除く）。 */
  result: 900,
  /** 次の帯が、下から入る時間。 */
  enter: 250,
  /** 前の帯が、上へ動きながら消える時間。 */
  push: 700,
  /** 最後の帯が、動かずに消える時間。 */
  fade: 250,
} as const

/**
 * 帯が表示を終えてから消えきるまでの時間。次の帯に押し上げられる帯は、上へ動きながら消える。最後の帯と、動きを減らす
 * 設定の帯は、動かずに消える。画面に塗る側（`band-motion.ts`）と、塗り直す時刻を決定する側（`animation-clock.ts`）で
 * 同じ値を使う。
 */
export const bandLeavingMs = (pushedOut: boolean, reducedMotion: boolean): number => (pushedOut && !reducedMotion ? BAND_MS.push : BAND_MS.fade)

/** 効果のダメージの長さ（ミリ秒）。値が結果の帯から飛んでぶつかり、そのまま数え上げる。 */
export const BURN_MS = {
  /** 値が結果の帯の上で大きくなる時間。 */
  rise: 180,
  /** 値がプレイヤーの数値にぶつかる時刻。ここから数え始める。 */
  struck: 450,
  /** 全体の長さ。 */
  total: 1500,
} as const

/** 効果で破壊した・捨札に置いたユニットを、光らせてから動かすまでの時間（ミリ秒）。 */
export const DISCARD_RING_MS = 500
/** 効果で破壊した・捨札に置いたユニットが、動き始める時刻。 */
export const DISCARD_MOVE_AT_MS = 550

/** BP・SP の変化の時刻（仕様書の「数値の変化」）。 */
export const STAT_TALLY: TallyTiming = { gainAt: 0, countAt: TALLY_MS.gain, endsAt: TALLY_MS.total }
/** 効果のダメージの、数値の変化の時刻。増減の値は表示せず、飛んでくる値がその代わりになる。 */
export const BURN_TALLY: TallyTiming = { gainAt: BURN_MS.struck, countAt: BURN_MS.struck, endsAt: BURN_MS.total }

/** 帯 1 本。 */
export interface EffectBand {
  /** 効果の支配者。帯の色と、効果の帯の札に使う。 */
  readonly whose: '自分' | '相手'
  readonly text: string
  /** 効果の帯（見出し）か、結果の帯か。 */
  readonly heading: boolean
}

/** BP・SP の変化 1 つ。 */
export interface StatChange {
  readonly card: CardId
  readonly trackingId: TrackingId | undefined
  readonly part: 'bp' | 'sp'
  readonly from: number
  readonly to: number
  /** 同じカードの BP と SP が同時に変化する時に、カードの左右のどちらに寄せるか。片方だけなら 0。 */
  readonly side: -1 | 0 | 1
}

/** 結果の帯 1 本と同時に起こす、盤面の動き。 */
export type EffectResult =
  /** 盤面に動くものが無い結果（手札を見た、山札をシャッフルした、誘発型能力を作成したなど）。 */
  | { readonly kind: '帯だけ' }
  /** ユニットにダメージを与えた。ダメージの数字を、そのユニットの上に表示する。 */
  | { readonly kind: 'ダメージ'; readonly hits: readonly { readonly card: CardId; readonly amount: number }[] }
  /** BP・SP が変化した。数値を拡大して数え上げる。 */
  | { readonly kind: '数値'; readonly changes: readonly StatChange[] }
  /** プレイヤーにダメージを与えた。値が結果の帯から飛んでぶつかる。 */
  | { readonly kind: 'プレイヤーへのダメージ'; readonly player: Player; readonly from: number; readonly amount: number }
  /** 効果で破壊した、または捨札に置いたユニット。光らせてから、持ち主の捨札へ動かす。 */
  | { readonly kind: '捨札へ'; readonly falls: readonly FallingCard[]; readonly destroyed: boolean }
  /** フリーズ・リリースや能力の付与など、カードの見た目が変化する結果。カードを光らせる。 */
  | { readonly kind: '光る'; readonly cards: readonly CardId[]; readonly tone: 'フリーズ' | '効果' }

/** 効果の場面の動き。 */
export type EffectAct =
  /** 効果の帯。何の効果か（総合ルール 第4部 第1章）。 */
  | { readonly kind: '効果の帯'; readonly band: EffectBand }
  /** 結果の帯 1 本と、同時に起こす盤面の動き。 */
  | { readonly kind: '結果の帯'; readonly band: EffectBand; readonly result: EffectResult }

/**
 * ログの `from` 件目から始まる、効果の解決の範囲の終わり。範囲は、解決を始めた行（解決の続きなら、最初の命令の行）
 * から、続く命令の行までである。直後にルールで捨札に置いた行があれば、続く分も全部含める（解決の後のルールエフェクト。
 * 総合ルール 第4部 第14章 2）。ルールエフェクトは、発生しなくなるまで繰り返すので、捨札の行が続くことがある（例: BP を
 * 上げていたユニットが倒れ、上がっていた別のユニットも倒れる）。`eventAt` は、まだ範囲に割っていない所のできごとである。
 */
export function effectRangeEnd(at: number, eventAt: (at: number) => WireLoggedEvent['event'] | undefined, falls: (at: number) => boolean): number {
  let to = at + 1
  while (eventAt(to)?.kind === '命令を実行した') to += 1
  // バトル終了ステップで勝って誘発した能力の後にルールで捨札に置いた行は、バトルの範囲で動かす（`battle-acts.ts` の
  // `fallingDiscardsOf`）。
  while (eventAt(to)?.kind === 'ルールで捨札に置かれた' && !falls(to)) to += 1
  return to
}

/** 範囲の最初のできごとが、効果の解決の範囲を始めるか。 */
export const beginsEffect = (event: WireLoggedEvent['event']): boolean => event.kind === '能力を解決した' || event.kind === '命令を実行した'

/** 効果の範囲から組み立てた場面の並び。 */
export interface EffectScenes {
  /** 効果の帯と結果の帯の場面。`board` は、その場面が済んだ盤面。 */
  readonly steps: readonly { readonly act: EffectAct; readonly before: WirePerspective; readonly board: WirePerspective; readonly segment: readonly WireLoggedEvent[] }[]
  /**
   * 全部の結果を見せた後に、ルールで捨札に置くユニット。捨札の行 1 つにつき 1 つで、それぞれ、その行の時点の盤面から
   * 動かす。無ければ空（帯が消えるのを待つ場面にする）。
   */
  readonly falls: readonly { readonly falls: readonly FallingCard[]; readonly zeroed: readonly CardId[]; readonly before: WirePerspective; readonly board: WirePerspective; readonly segment: readonly WireLoggedEvent[] }[]
  /** 範囲の最後の盤面。 */
  readonly last: WirePerspective
  /** 結果が、バトルしているユニット以外のスクエアのカードに起きるか（拡大をやめて見せる）。 */
  readonly outsideBattle: boolean
}

/**
 * 効果の範囲（ログの `from` 件目から `to` 件目まで）を、効果の帯と結果の帯の場面にする。
 *
 * どの場面を見せるかは、途中の盤面の有無ではなく、ログのできごとから決定する（ADR-0080）。結果の帯の盤面は、その帯が
 * 言う最後のできごとまでに書き留めた、最も新しい途中の盤面である（`boardAt`）。命令の後に盤面が変化しなければ途中の
 * 盤面は届かないので、前の盤面のログだけを伸ばしたものになる。
 */
export function effectScenesOf(
  log: readonly WireLoggedEvent[],
  from: number,
  to: number,
  before: WirePerspective,
  boardAt: (logLength: number) => WirePerspective,
  /** 範囲の最後で、選択に答えるのを待っているか。真なら、まだ確定していない選んだ行を、結果の帯にしない（ADR-0064）。 */
  { choosing = false }: { readonly choosing?: boolean } = {},
): EffectScenes {
  const fresh = log.slice(from, to)
  let resolutionEnd = to
  while (resolutionEnd > from && log[resolutionEnd - 1]?.event.kind === 'ルールで捨札に置かれた') resolutionEnd -= 1
  const [resolution] = effectResolutionsOf(boardAt(resolutionEnd), fresh.slice(0, resolutionEnd - from), { choosing, continuing: continuingControllerOf(log, from) })
  const steps: EffectScenes['steps'][number][] = []
  let shown = before
  let covered = from
  const push = (act: EffectAct, upTo: number): void => {
    const board = boardAt(upTo)
    steps.push({ act, before: shown, board, segment: log.slice(covered, Math.max(covered, upTo)) })
    shown = board
    covered = Math.max(covered, upTo)
  }

  if (resolution !== undefined) {
    const band = (text: string, heading: boolean): EffectBand => ({ whose: resolution.whose, text, heading })
    if (resolution.heading !== undefined) push({ kind: '効果の帯', band: band(resolution.heading, true) }, from + resolution.begins + 1)
    // 位置ごとの、それを言う結果の帯の番号。
    const ownerAt = new Map(resolution.results.flatMap(({ events }, index) => events.map((at) => [at, index] as const)))
    resolution.results.forEach((result, index) => {
      // 帯の盤面は、帯が言う最後のできごとまで進める。ただし、後の帯が言うできごとを挟む時（別の命令を挟んでまとめた
      // 継続効果）は、その手前で止める。まだ見せていない結果を、帯より先に盤面とログに表示しないためである。止めた所の
      // 後に残った、この帯が言うできごとは、後の帯の盤面で一緒に進める。
      let end = covered - from
      while (end <= Math.max(...result.events) && (ownerAt.get(end) ?? index) <= index) end += 1
      while ((ownerAt.get(end) ?? Number.POSITIVE_INFINITY) < index) end += 1
      const upTo = Math.max(covered, from + end)
      const after = boardAt(upTo)
      push({ kind: '結果の帯', band: band(result.text, false), result: resultOf(log, from, result, shown, after) }, upTo)
    })
  }
  // 見せる行が無い命令だけの範囲（選んだ行を落とした続きなど）も、盤面は範囲の終わりまで進める。
  if (covered < resolutionEnd) {
    shown = boardAt(resolutionEnd)
    covered = resolutionEnd
  }

  const falls: EffectScenes['falls'][number][] = []
  for (let discarded = resolutionEnd; discarded < to; discarded += 1) {
    const event = log[discarded]!.event
    const board = boardAt(discarded + 1)
    const cards = event.kind === 'ルールで捨札に置かれた' ? event.cards : []
    const units = shown.squares.flat().filter((card) => cards.includes(card.id))
    const zeroed = units.filter((unit) => effectiveOf(shown, unit, 'bp') <= 0).map(({ id }) => id)
    // BP が 0 になったユニットは「BP 0」を表示し、消えてから動かす。ダメージで倒れたユニットは、数字を結果の帯と一緒に
    // 表示し終えているので、暗くしてから動かす。
    const lead = zeroed.length > 0 ? BP_ZERO_MS : FALL_MS.dim
    const placed = fallDelays(shown, units.map((card) => ({ card, trackingId: card.trackingId })))
    falls.push({ falls: placed.map((fall) => ({ ...fall, delay: fall.delay + lead })), zeroed, before: shown, board, segment: log.slice(covered, discarded + 1) })
    shown = board
    covered = discarded + 1
  }

  return { steps, falls, last: shown, outsideBattle: steps.some(({ act, before: shownBefore, board }) => act.kind === '結果の帯' && touchesOutsideBattle(act.result, shownBefore, board)) }
}

/**
 * `from` 件目が解決の続き（選択に答えた後に届いた命令）なら、その解決を始めた行の支配者。続きの最初の命令は、選んだ人の
 * もので、効果の支配者とは限らない（相手に選ばせる効果）。続きでなければ `undefined`。
 */
function continuingControllerOf(log: readonly WireLoggedEvent[], from: number): Player | undefined {
  if (log[from]?.event.kind !== '命令を実行した') return undefined
  for (let at = from - 1; at >= 0; at -= 1) {
    const { event } = log[at]!
    if (event.kind === '能力を解決した') return event.controller
    if (event.kind !== '命令を実行した') return undefined
  }
  return undefined
}

/** 「BP 0」を表示する時間。バトルのダメージの数字と同じ長さにする。 */
export const BP_ZERO_MS = BATTLE_MS.number

/** 盤面の、継続効果を適用した後の BP・SP（総合ルール 第4部 第12章 5-2）。届かなければ、カードに書かれた値。 */
export function effectiveOf(board: WirePerspective, unit: WireCardInstance, part: 'bp' | 'sp'): number {
  const applied = board.effective.find((each) => each.card === unit.id)
  const written = unit.card.type === 'ユニット' ? unit.card[part] : 0
  return applied?.[part] ?? written
}

/** スクエアにいるユニット。 */
const unitOn = (board: WirePerspective, id: CardId): WireCardInstance | undefined => board.squares.flat().find((card) => card.id === id)

/** 結果の帯 1 本と同時に起こす動き。`before` はその帯の前に表示している盤面、`after` は帯が済んだ盤面である。 */
function resultOf(log: readonly WireLoggedEvent[], from: number, band: EffectResolutionView['results'][number], before: WirePerspective, after: WirePerspective): EffectResult {
  const instructions = band.events.flatMap((at) => {
    const event = log[from + at]?.event
    return event?.kind === '命令を実行した' ? [event.instruction] : []
  })
  const hits = instructions.flatMap((each) => (each.kind === 'ユニットにダメージを与える' && each.card !== undefined && each.amount > 0 ? [{ card: each.card, amount: each.amount }] : []))
  if (hits.length > 0) return { kind: 'ダメージ', hits }

  const burn = instructions.find((each) => each.kind === 'プレイヤーにダメージを与える')
  if (burn?.kind === 'プレイヤーにダメージを与える' && burn.amount > 0) {
    return { kind: 'プレイヤーへのダメージ', player: burn.player, from: before.damage[burn.player], amount: burn.amount }
  }

  const stats = statChangesOf(instructions, before, after)
  if (stats.length > 0) return { kind: '数値', changes: stats }

  const leaving = instructions.flatMap((each) => {
    if (each.kind === '破壊する' && each.card !== undefined) return [each.card]
    if (each.kind === 'ゾーンへ置く' && each.to === '捨札' && each.card !== undefined) return [each.card]
    return []
  })
  const falls = leaving.flatMap((id) => {
    const unit = unitOn(before, id)
    return unit === undefined || unitOn(after, id) !== undefined ? [] : [{ card: unit, trackingId: unit.trackingId }]
  })
  if (falls.length > 0) {
    return {
      kind: '捨札へ',
      destroyed: instructions.some((each) => each.kind === '破壊する'),
      falls: fallDelays(before, falls).map((fall) => ({ ...fall, delay: fall.delay + DISCARD_MOVE_AT_MS })),
    }
  }

  const turned = instructions.flatMap((each) => (each.kind === '向きを変える' && each.card !== undefined ? [each.card] : []))
  if (turned.length > 0) return { kind: '光る', cards: turned, tone: 'フリーズ' }
  const granted = instructions.flatMap((each) => (each.kind === '継続効果を作成する' && each.card !== undefined && unitOn(after, each.card) !== undefined ? [each.card] : []))
  if (granted.length > 0) return { kind: '光る', cards: granted, tone: '効果' }

  return { kind: '帯だけ' }
}

/** BP・SP の変化。前後の盤面の、継続効果を適用した後の値を比べる。変化していないものは含めない。 */
function statChangesOf(instructions: readonly LoggedInstruction[], before: WirePerspective, after: WirePerspective): readonly StatChange[] {
  const changed: { readonly card: CardId; readonly part: 'bp' | 'sp' }[] = []
  for (const each of instructions) {
    if (each.kind !== '継続効果を作成する' || each.card === undefined) continue
    const { card } = each
    const part = each.change.kind === 'ＢＰの変更' ? 'bp' : each.change.kind === 'ＳＰの変更' ? 'sp' : undefined
    if (part !== undefined && !changed.some((seen) => seen.card === card && seen.part === part)) changed.push({ card, part })
  }
  return changed.flatMap(({ card, part }) => {
    const [was, now] = [unitOn(before, card), unitOn(after, card)]
    if (was === undefined || now === undefined) return []
    const [fromValue, toValue] = [effectiveOf(before, was, part), effectiveOf(after, now, part)]
    if (fromValue === toValue) return []
    const both = changed.filter((each) => each.card === card).length > 1
    return [{ card, trackingId: now.trackingId, part, from: fromValue, to: toValue, side: both ? (part === 'bp' ? -1 : 1) : 0 }]
  })
}

/** 結果が起きるスクエアのカード。 */
export function cardsTouchedBy(result: EffectResult): readonly CardId[] {
  switch (result.kind) {
    case 'ダメージ':
      return result.hits.map(({ card }) => card)
    case '数値':
      return result.changes.map(({ card }) => card)
    case '捨札へ':
      return result.falls.map(({ card }) => card.id)
    case '光る':
      return result.cards
    case '帯だけ':
    case 'プレイヤーへのダメージ':
      return []
  }
}

/**
 * 結果が、今のバトルをしているユニット以外の、スクエアのカードに起きるか（仕様書の「バトル」）。拡大した枠が隠すのは
 * スクエアなので、手札・ゾーン・プレイヤーに起きる結果では、拡大をやめない。
 *
 * 数値や光の動きがあるカードのほかに、帯の前後でスクエアを離れたカードと、スクエアに置かれた・別のスクエアへ動いた
 * カードも含める。手札へ戻す・別のスクエアへ置く・入れ替える結果は「帯だけ」で、動かすカードを持たないためである。
 */
function touchesOutsideBattle(result: EffectResult, before: WirePerspective, after: WirePerspective): boolean {
  const battle = before.battles.at(-1)
  if (battle === undefined) return false
  const squareOf = (board: WirePerspective): ReadonlyMap<CardId, number> => new Map(board.squares.flatMap((cards, at) => cards.map(({ id }) => [id, at] as const)))
  const [was, now] = [squareOf(before), squareOf(after)]
  const moved = [...new Set([...was.keys(), ...now.keys()])].filter((card) => was.get(card) !== now.get(card))
  return [...cardsTouchedBy(result).filter((card) => was.has(card)), ...moved].some((card) => card !== battle.attacker && card !== battle.attacked)
}

/** 結果の帯の長さ。数値が変化する結果は、その動きを見せ終えるまで。動きを減らす設定でも、長さは変更しない。 */
export function effectDurationOf(act: EffectAct): number {
  if (act.kind === '効果の帯') return BAND_MS.heading
  const { result } = act
  switch (result.kind) {
    case '数値':
      return TALLY_MS.total
    case 'プレイヤーへのダメージ':
      return BURN_MS.total
    case '捨札へ':
      return Math.max(BAND_MS.result, fallsEndAt(result.falls))
    default:
      return BAND_MS.result
  }
}

/** 最後の 1 枚が着く時刻。 */
export const fallsEndAt = (falls: readonly FallingCard[]): number => Math.max(0, ...falls.map(({ delay }) => delay)) + FALL_MS.move

/** 次の盤面へ切り替える時刻。結果の帯と同時に切り替える。捨札へ動くユニットは、着いた時に 1 枚ずつ切り替える。 */
export function effectSwitchesAt(act: EffectAct): number {
  return act.kind === '結果の帯' && act.result.kind === '捨札へ' ? Number.POSITIVE_INFINITY : 0
}

/** 動きの途中で、要素の出入りか、盤面の切り替えが起きる時刻。 */
export function effectChangesAt(act: EffectAct, reducedMotion: boolean): readonly number[] {
  if (act.kind === '効果の帯') return []
  const { result } = act
  switch (result.kind) {
    case '数値':
      return reducedMotion ? [] : [TALLY_MS.total]
    case 'プレイヤーへのダメージ':
      return reducedMotion ? [] : [BURN_MS.struck, BURN_MS.total]
    case '捨札へ':
      return [DISCARD_RING_MS, DISCARD_MOVE_AT_MS - FALL_MS.dim, ...result.falls.flatMap(({ delay }) => [delay, delay + (reducedMotion ? 0 : FALL_MS.move)])]
    case 'ダメージ':
      return [BATTLE_MS.number]
    default:
      return []
  }
}

/** 動く要素がある時間。この間だけ、毎フレーム塗り直す。 */
export function effectMovingSpansOf(act: EffectAct, reducedMotion: boolean): readonly MovingSpan[] {
  if (act.kind === '効果の帯') return []
  const { result } = act
  switch (result.kind) {
    case 'ダメージ':
      return [{ from: 0, until: BATTLE_MS.number }]
    case '数値':
      return reducedMotion ? [] : [{ from: 0, until: TALLY_MS.total }]
    case 'プレイヤーへのダメージ':
      return reducedMotion ? [] : [{ from: 0, until: BURN_MS.total }]
    case '捨札へ':
      return reducedMotion ? [] : [{ from: Math.min(...result.falls.map(({ delay }) => delay)), until: fallsEndAt(result.falls) }]
    default:
      return []
  }
}

/** 数え上げている間、盤面の値の代わりに表示する、変化の前の値。数え終わったら `undefined`。 */
export function countingStatsAt(act: EffectAct, elapsed: number, reducedMotion: boolean): readonly StatChange[] {
  if (reducedMotion || act.kind !== '結果の帯' || act.result.kind !== '数値' || elapsed >= TALLY_MS.total) return []
  return act.result.changes
}

/** BP・SP を、変化の前の値にした盤面。拡大した数値が元の大きさに戻り終えるまで、隠した数値は前の値のままにする。 */
export function withStatsBefore(board: WirePerspective, changes: readonly StatChange[]): WirePerspective {
  if (changes.length === 0) return board
  const effective = board.effective.map((each) => {
    const own = changes.filter(({ card }) => card === each.card)
    if (own.length === 0) return each
    return own.reduce((applied, { part, from }) => ({ ...applied, [part]: from }), each)
  })
  return { ...board, effective }
}

/** 効果のダメージの、プレイヤーの枠の状態。`undefined` なら変化しない。 */
export function burnStateAt(
  act: EffectAct,
  elapsed: number,
  reducedMotion: boolean,
): { readonly player: Player; readonly glow: boolean; readonly hidden: boolean; readonly from: number } | undefined {
  if (act.kind !== '結果の帯' || act.result.kind !== 'プレイヤーへのダメージ') return undefined
  const { player, from } = act.result
  return { player, glow: reducedMotion || elapsed >= BURN_MS.struck, hidden: !reducedMotion, from }
}

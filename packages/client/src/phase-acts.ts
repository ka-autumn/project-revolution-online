import type { CardId, Player, TrackingId, WireCardInstance, WireLoggedEvent, WirePerspective } from '@revolution/engine'

import {
  battleActOf,
  battleChangesAt,
  battleDurationOf,
  battleMovingSpansOf,
  battleRangeAt,
  battleSwitchesAt,
  FALL_MS,
  fallingStatesAt,
} from './battle-acts.js'
import type { BattleAct, BattleRangeKind, FallingCard, FallingState, MovingSpan } from './battle-acts.js'
import {
  beginsEffect,
  countingStatsAt,
  effectChangesAt,
  effectDurationOf,
  effectMovingSpansOf,
  effectRangeEnd,
  effectSwitchesAt,
  DISCARD_MOVE_AT_MS,
} from './effect-acts.js'
import type { EffectAct } from './effect-acts.js'
import { TALLY_COUNT_MS } from './number-tally.js'
import type { TallyTiming } from './number-tally.js'

/*
 * フェイズの中の演出（スマッシュ・スマッシュ判定・バトル）の、場面の割り方と時刻の計算（ADR-0080・ADR-0081、対戦画面の
 * 仕様書の「プレイヤーへのダメージ」「スマッシュ判定」「バトル」）。バトルの動きの中身は `battle-acts.ts` に置く。
 *
 * ここにあるのは純粋な関数だけで、時計は持たない。並びに含めるのは `animation-clock.ts`、画面に塗るのは
 * `act-motion.ts` が行う。長さはどれも、仕様書の値である。変更する時は、定数の値だけを変更すればよい。
 */

/** スマッシュするユニットが、少し下がる時間。 */
export const SMASH_BACK_MS = 180
/** プレイヤーの枠まで飛ぶ時間。 */
export const SMASH_DASH_MS = 270
/** ぶつかった所で止まる時間。 */
export const SMASH_TOUCH_MS = 70
/** 元のスクエアへ戻る時間。 */
export const SMASH_HOME_MS = 330
/** ダメージの値が、ぶつかってから数値に重なり終えるまでの時間。 */
const SMASH_GAIN_MS = 480
/** 数え終わってから、元の大きさに戻り終えるまでの時間。 */
const SMASH_SETTLE_MS = 450
/** ダメージが 0 の時に、戻ったユニットがフリーズの向きに回る時間。`animation-clock.ts` の `ROTATION_MS` と同じにする。 */
const SMASH_FREEZE_MS = 400
/** ユニットがぶつかる時刻。 */
export const SMASH_STRUCK_AT_MS = SMASH_BACK_MS + SMASH_DASH_MS
/** ユニットが元のスクエアに戻り終える時刻。ここからフリーズの向きに回る。 */
export const SMASH_HOME_AT_MS = SMASH_STRUCK_AT_MS + SMASH_TOUCH_MS + SMASH_HOME_MS
/** スマッシュのダメージを数え始める時刻。 */
export const SMASH_COUNT_AT_MS = SMASH_STRUCK_AT_MS + SMASH_GAIN_MS
/** スマッシュの場面の長さ。 */
export const SMASH_MS = SMASH_COUNT_AT_MS + TALLY_COUNT_MS + SMASH_SETTLE_MS
/** ダメージが 0 のスマッシュの場面の長さ。 */
export const SMASH_WITHOUT_DAMAGE_MS = SMASH_HOME_AT_MS + SMASH_FREEZE_MS

/** 判定の開始の場面の長さ。 */
export const JUDGMENT_START_MS = 1500
/** 判定の開始の場面で、後の見出しを表示し、回復し始める時刻。 */
export const JUDGMENT_RECOVER_AT_MS = 500
/** 判定の終了の場面の長さ。 */
export const JUDGMENT_END_MS = 1000

/** めくったカードを、山札からゾーンのすぐ盤面側へ動かす時間。 */
export const REVEAL_MOVE_MS = 300
/** めくったカードを見せる時間（動かす時間を含む）。 */
export const REVEAL_SHOW_MS = 800
/** 見せたカードを、ゾーンへ入れる時間。 */
export const REVEAL_TO_ZONE_MS = 250
/** めくってゾーンに置くまでの場面の長さ。 */
export const REVEAL_MS = REVEAL_SHOW_MS + REVEAL_TO_ZONE_MS
/** ゾーンに置いてから、裏返し始めるまでの時間。 */
export const FLIP_REST_MS = 150
/** 裏返す時間。 */
export const FLIP_TURN_MS = 300
/** 置いたカードを裏返す場面の長さ。 */
export const FLIP_MS = FLIP_REST_MS + FLIP_TURN_MS

/** スマッシュのダメージの、数値の変化の時刻。 */
export const SMASH_TALLY: TallyTiming = { gainAt: SMASH_STRUCK_AT_MS, countAt: SMASH_COUNT_AT_MS, endsAt: SMASH_MS }

/** 場面の中で起こす動き。 */
export type SceneAct =
  /** ユニットがスマッシュして、`target` がダメージを受ける（総合ルール 第3部 第9章 1）。 */
  | {
      readonly kind: 'スマッシュ'
      readonly target: Player
      readonly from: number
      readonly amount: number
      /** スマッシュしたユニット。盤面に見つからなければ `undefined` で、ユニットを飛ばさない。 */
      readonly unit: WireCardInstance | undefined
    }
  /** スマッシュ判定が始まって回復する（同 第17章 1・第18章 1）。 */
  | { readonly kind: '判定の開始'; readonly player: Player; readonly repeats: number; readonly from: number; readonly to: number }
  /** 山札の 1 番上をめくって、スマッシュゾーンに表向きで置く（同 第19章 1）。 */
  | { readonly kind: 'めくる'; readonly player: Player; readonly card: WireCardInstance; readonly trackingId: TrackingId | undefined }
  /** 表向きに置いたカードを裏返す（同 第20章 1）。 */
  | { readonly kind: '裏返す'; readonly player: Player; readonly card: WireCardInstance; readonly trackingId: TrackingId | undefined }
  /** スマッシュ判定が終わる（同 第17章 3）。 */
  | { readonly kind: '判定の終了'; readonly player: Player; readonly repeats: number }
  /** バトルの動き（`battle-acts.ts`）。 */
  | BattleAct
  /** 効果の帯と結果の帯（`effect-acts.ts`）。 */
  | EffectAct

/**
 * ログの、場面 1 つ分の範囲（`from` 以上 `to` 未満）。`ほか` は、このファイルが動きを付けない範囲。`効果` は、効果の
 * 解決 1 つ分の範囲で、効果の帯と結果の帯の場面に割る（`effect-acts.ts` の `effectScenesOf`）。
 */
export interface LogRange {
  readonly kind: SceneAct['kind'] | 'ほか' | '決着' | '効果'
  readonly from: number
  readonly to: number
}

/**
 * ログの `from` 件目から `to` 件目までを、場面ごとの範囲に割る。
 *
 * 途中の盤面の有無からは割らない。ログの件数が最後の盤面と同じ途中の盤面は届かないので、回復した所や裏返した所の
 * 盤面が、最後の盤面になっていることが多いためである（ADR-0081）。
 *
 * `決着した` を分けるのは、同じ範囲に判定がある時だけである。分けないと、7 枚目のスマッシュが裏返る前に決着の帯が
 * 表示される。ほかの決着は、これまでどおり、その盤面の場面の始めに表示する。
 *
 * `falls` は、ログの `at` 件目のルールの捨札を、捨札へ動く場面にするか（`battle-acts.ts` の `fallingDiscardsOf`）。
 */
export function rangesOf(
  log: readonly WireLoggedEvent[],
  from: number,
  to: number,
  falls: (at: number) => boolean,
): readonly LogRange[] {
  const ranges: LogRange[] = []
  let rest = from
  const cut = (kind: LogRange['kind'], begins: number, ends: number): void => {
    if (rest < begins) ranges.push({ kind: 'ほか', from: rest, to: begins })
    ranges.push({ kind, from: begins, to: ends })
    rest = ends
  }
  const eventAt = (at: number) => (at >= rest && at < to ? log[at]?.event : undefined)

  for (let at = from; at < to; at = Math.max(at + 1, rest)) {
    const event = log[at]!.event
    const next = eventAt(at + 1)
    if (event.kind === '行動した' && event.action === 'スマッシュする' && next?.kind === 'ダメージを受けた') {
      cut('スマッシュ', at, at + 2)
    } else if (event.kind === 'スマッシュ判定が始まった') {
      // 処理中の判定が待機中になった行（総合ルール 第3部 第17章 2-2）も、新しい判定の始まりと一緒に見せる。
      const begins = eventAt(at - 1)?.kind === 'スマッシュ判定が待機中になった' ? at - 1 : at
      let ends = at + 1
      const stepped = eventAt(ends)
      if (stepped?.kind === 'スマッシュ判定のステップが変わった' && stepped.step === '回復ステップ') ends += 1
      if (eventAt(ends)?.kind === 'ダメージを回復した') ends += 1
      cut('判定の開始', begins, ends)
    } else if (event.kind === '希望ステップでめくった') {
      cut('めくる', eventAt(at - 1)?.kind === 'スマッシュ判定のステップが変わった' ? at - 1 : at, at + 1)
    } else if (event.kind === 'スマッシュ判定のステップが変わった' && event.step === '確定ステップ') {
      // 裏返した行（#467）は、裏返した盤面と一緒に書き留めてある。古いサーバからは届かない。
      cut('裏返す', at, next?.kind === '確定ステップで裏返した' ? at + 2 : at + 1)
    } else if (event.kind === 'スマッシュ判定が終わった') {
      cut('判定の終了', at, next?.kind === 'スマッシュ判定が戻った' ? at + 2 : at + 1)
    } else if (beginsEffect(event)) {
      cut('効果', at, effectRangeEnd(at, eventAt, falls))
    } else if (event.kind === '決着した' && ranges.length > 0) {
      cut('決着', at, at + 1)
    } else {
      const battle = battleRangeAt(event, at, eventAt, falls)
      if (battle !== undefined) cut(battle.kind, battle.from, battle.to)
    }
  }
  if (rest < to || ranges.length === 0) ranges.push({ kind: 'ほか', from: rest, to })

  return ranges
}

/**
 * 範囲の動き。`before` はその前に表示している盤面、`board` は範囲を済ませた盤面である。動かすカードが盤面に無い時など、
 * 動きを組み立てられなければ `undefined`。
 */
export function actOf(range: LogRange, log: readonly WireLoggedEvent[], before: WirePerspective, board: WirePerspective): SceneAct | undefined {
  const events = log.slice(range.from, range.to).map(({ event }) => event)
  switch (range.kind) {
    case 'ほか':
    case '決着':
    case '効果':
      return undefined
    case 'バトルの開始':
    case 'バトルのステップ':
    case 'バトルダメージ':
    case '捨札へ動く':
    case 'バトルの終了':
      return battleActOf(range.kind satisfies BattleRangeKind, events, { preceding: log[range.from - 1]?.event, following: log[range.to]?.event }, before, board)
    case 'スマッシュ': {
      const [smashed, damaged] = events
      if (smashed?.kind !== '行動した' || damaged?.kind !== 'ダメージを受けた') return undefined
      return {
        kind: 'スマッシュ',
        target: damaged.player,
        from: before.damage[damaged.player],
        amount: damaged.amount,
        unit: board.squares.flat().find(({ id }) => id === smashed.card),
      }
    }
    case '判定の開始': {
      const started = events.find((event) => event.kind === 'スマッシュ判定が始まった')
      if (started?.kind !== 'スマッシュ判定が始まった') return undefined
      const { player, repeats } = started
      return { kind: '判定の開始', player, repeats, from: before.damage[player], to: board.damage[player] }
    }
    case 'めくる': {
      const revealed = events.at(-1)
      if (revealed?.kind !== '希望ステップでめくった') return undefined
      const placed = faceUpCard(board, revealed.player, revealed.card)
      return placed === undefined ? undefined : { kind: 'めくる', player: revealed.player, ...placed }
    }
    case '裏返す': {
      const judgment = before.smashJudgments.at(-1)
      if (judgment?.faceUp === undefined) return undefined
      const placed = faceUpCard(before, judgment.player, judgment.faceUp)
      return placed === undefined ? undefined : { kind: '裏返す', player: judgment.player, ...placed }
    }
    case '効果の帯':
    case '結果の帯':
      return undefined
    case '判定の終了': {
      const ended = events[0]
      // 終わった判定は、範囲を済ませた盤面には残っていない。
      const judgment = before.smashJudgments.at(-1)
      if (ended?.kind !== 'スマッシュ判定が終わった' || judgment === undefined) return undefined
      return { kind: '判定の終了', player: ended.player, repeats: judgment.repeats }
    }
  }
}

/** スマッシュゾーンの、表側が見えているカード。 */
function faceUpCard(
  board: WirePerspective,
  player: Player,
  id: CardId,
): { readonly card: WireCardInstance; readonly trackingId: TrackingId | undefined } | undefined {
  for (const card of board.zones[player].スマッシュゾーン) {
    if (card.kind === '見えている' && card.instance.id === id) return { card: card.instance, trackingId: card.trackingId }
  }
  return undefined
}

/** 動きの長さ。 */
export function actDurationOf(act: SceneAct): number {
  switch (act.kind) {
    case 'スマッシュ':
      return act.amount === 0 ? SMASH_WITHOUT_DAMAGE_MS : SMASH_MS
    case '判定の開始':
      return JUDGMENT_START_MS
    case 'めくる':
      return REVEAL_MS
    case '裏返す':
      return FLIP_MS
    case '判定の終了':
      return JUDGMENT_END_MS
    case '効果の帯':
    case '結果の帯':
      return effectDurationOf(act)
    default:
      return battleDurationOf(act)
  }
}

/** 次の盤面へ切り替える時刻。それまでは、前の盤面を表示する。 */
export function boardSwitchesAt(act: SceneAct | undefined, reducedMotion: boolean): number {
  switch (act?.kind) {
    case 'スマッシュ':
      return reducedMotion ? 0 : SMASH_STRUCK_AT_MS
    case '判定の開始':
      return JUDGMENT_RECOVER_AT_MS
    case '裏返す':
      return FLIP_REST_MS
    case 'めくる':
    case '判定の終了':
      return 0
    case '効果の帯':
    case '結果の帯':
      return effectSwitchesAt(act)
    default:
      return act === undefined ? 0 : battleSwitchesAt(act, reducedMotion)
  }
}

/**
 * 規定によってスマッシュゾーンに表向きで置かれているカード（総合ルール 第3部 第19章 1）の、追跡の識別子。
 *
 * めくる演出を見せたかは参照しない。演出を見せずに表示した盤面（入り直した時、飛ばした時、古いサーバ）でも、表向きの
 * カードを同じように表示するためである。待機中の判定のカード（同 第3部 第17章 2-2）も含む。
 */
export function placedCardsOf(board: WirePerspective): readonly TrackingId[] {
  return board.smashJudgments.flatMap(({ player, faceUp }) => {
    const trackingId = faceUp === undefined ? undefined : faceUpCard(board, player, faceUp)?.trackingId
    return trackingId === undefined ? [] : [trackingId]
  })
}

/**
 * 盤面のカード 1 枚の状態。`動いている` は別の要素で描くので隠し、`置いた` はめくって表向きに置いてあるカード、
 * `倒れる` は捨札へ動く前に暗くしているユニット。
 */
export type ActedCard = '動いている' | '置いた' | FallingState | 'BPを数えている' | 'SPを数えている' | 'BPとSPを数えている'

/** 動きの途中の、プレイヤーの枠の状態。 */
export interface PlayerEffect {
  /** 枠の光。 */
  readonly glow: 'ダメージ' | '回復' | undefined
  /** ダメージの数値。`隠す` は拡大した数値を別に描いている間、`数えている` はその場で減らしている間。 */
  readonly number: '隠す' | '数えている' | undefined
}

/** ある時刻の、場面の中の動き。 */
export interface ShownAct {
  /** 画面の要素の `key`。どのカードかを言わない値にする（#95）。 */
  readonly key: string
  readonly act: SceneAct
  readonly startedAt: number
  /** 動かさずに、枠の光と、切り替えだけで見せるか。 */
  readonly reducedMotion: boolean
}

/** 動きが始まってから `elapsed` ミリ秒の、盤面と枠の状態。 */
export interface ActState {
  /** 別の要素で動かしている、盤面のカード。 */
  readonly moving: TrackingId | undefined
  readonly player: { readonly player: Player; readonly effect: PlayerEffect } | undefined
  /** 盤面の値の代わりに表示する、受けているダメージ。 */
  readonly damage: { readonly player: Player; readonly value: number } | undefined
  /** バトルダメージで倒れて、暗くしているユニットと、捨札へ動いているユニット。 */
  readonly falling?: ReadonlyMap<TrackingId, FallingState> | undefined
  /** 数え上げている BP・SP（`effect-acts.ts`）。盤面の値の代わりに、変化の前の値を表示して隠す。 */
  readonly counting?: ReturnType<typeof countingStatsAt> | undefined
}

/** 動きの途中で、要素の出入りか、盤面の切り替えが起きる時刻。 */
export function actChangesAt(act: SceneAct, reducedMotion: boolean): readonly number[] {
  switch (act.kind) {
    case 'スマッシュ':
      return reducedMotion ? [] : [SMASH_STRUCK_AT_MS, SMASH_HOME_AT_MS]
    case '判定の開始':
      return [JUDGMENT_RECOVER_AT_MS, JUDGMENT_RECOVER_AT_MS + TALLY_COUNT_MS]
    case 'めくる':
      return reducedMotion ? [REVEAL_SHOW_MS] : []
    case '裏返す':
      return [FLIP_REST_MS]
    case '判定の終了':
      return []
    case '効果の帯':
    case '結果の帯':
      return effectChangesAt(act, reducedMotion)
    default:
      return battleChangesAt(act, reducedMotion)
  }
}

/** ある時刻の、盤面のカード・プレイヤーの枠・数値の状態。 */
export function actStateAt(act: SceneAct, elapsed: number, reducedMotion: boolean): ActState {
  const none = { moving: undefined, player: undefined, damage: undefined }
  switch (act.kind) {
    case 'スマッシュ': {
      const moving = !reducedMotion && elapsed < SMASH_HOME_AT_MS ? act.unit?.trackingId : undefined
      if (act.amount === 0) return { ...none, moving }
      const glow = reducedMotion || elapsed >= SMASH_STRUCK_AT_MS ? 'ダメージ' : undefined
      return {
        moving,
        player: { player: act.target, effect: { glow, number: reducedMotion ? undefined : '隠す' } },
        // 拡大した数値が元の大きさに戻り終えるまで、隠した数値は前の値のままにする。桁が増えると、拡大した数値の戻る
        // 位置が、途中でずれるためである。
        damage: reducedMotion ? undefined : { player: act.target, value: act.from },
      }
    }
    case '判定の開始': {
      if (elapsed < JUDGMENT_RECOVER_AT_MS) return none
      const counting = !reducedMotion && elapsed < JUDGMENT_RECOVER_AT_MS + TALLY_COUNT_MS
      return { ...none, player: { player: act.player, effect: { glow: '回復', number: counting ? '数えている' : undefined } } }
    }
    case 'めくる':
      return elapsed < (reducedMotion ? REVEAL_SHOW_MS : REVEAL_MS) ? { ...none, moving: act.trackingId } : none
    case '裏返す':
      return reducedMotion || elapsed < FLIP_REST_MS ? none : { ...none, moving: act.trackingId }
    case '判定の終了':
      return none
    case '効果の帯':
      return none
    case '結果の帯':
      return { ...none, falling: act.result.kind === '捨札へ' ? discardStatesAt(act.result.falls, elapsed, reducedMotion) : undefined, counting: countingStatsAt(act, elapsed, reducedMotion) }
    default:
      return { ...none, falling: fallingStatesAt(act, elapsed, reducedMotion) }
  }
}

/**
 * 動く要素がある時間。この間だけ、毎フレーム位置を計算し直す。ほかの時間は、要素が出入りする時の描き直しで足りる。
 *
 * めくったカードを止めて見せている間も含める。スマートフォンで画面を縦に送ると、ゾーンの位置が動くので、塗り直さないと
 * カードだけが元の位置に残るためである。
 */
export function movingSpansOf(act: SceneAct, reducedMotion: boolean): readonly MovingSpan[] {
  switch (act.kind) {
    case 'スマッシュ':
      return reducedMotion ? [] : [{ from: 0, until: act.amount === 0 ? SMASH_HOME_AT_MS : SMASH_MS }]
    case '判定の開始':
      return reducedMotion ? [] : [{ from: JUDGMENT_RECOVER_AT_MS, until: JUDGMENT_RECOVER_AT_MS + TALLY_COUNT_MS }]
    case 'めくる':
      return [{ from: 0, until: reducedMotion ? REVEAL_SHOW_MS : REVEAL_MS }]
    case '裏返す':
      return reducedMotion ? [] : [{ from: FLIP_REST_MS, until: FLIP_MS }]
    case '判定の終了':
      return []
    case '効果の帯':
    case '結果の帯':
      return effectMovingSpansOf(act, reducedMotion)
    default:
      return battleMovingSpansOf(act, reducedMotion)
  }
}

/**
 * 効果で破壊した・捨札に置いたユニットの状態（仕様書の「捨札に置かれるユニット」）。光らせている間に暗くし、動き始めたら
 * 別の要素で描く。着いたユニットは含めない。
 */
function discardStatesAt(falls: readonly FallingCard[], elapsed: number, reducedMotion: boolean): ReadonlyMap<TrackingId, FallingState> {
  const states = new Map<TrackingId, FallingState>()
  for (const { trackingId, delay } of falls) {
    if (trackingId === undefined || elapsed < DISCARD_MOVE_AT_MS - FALL_MS.dim || elapsed >= delay + (reducedMotion ? 0 : FALL_MS.move)) continue
    states.set(trackingId, elapsed >= delay && !reducedMotion ? '動いている' : '倒れる')
  }
  return states
}

/** `player` の受けているダメージだけを `value` にした盤面。 */
export const withDamage = (board: WirePerspective, player: Player, value: number): WirePerspective =>
  board.damage[player] === value ? board : { ...board, damage: { ...board.damage, [player]: value } }

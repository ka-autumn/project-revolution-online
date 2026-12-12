import type { Phase, Player, TrackingId, WireLoggedEvent, WirePerspective } from '@revolution/engine'
import { continuedDraws, drawEndsAt, drawsOf, shownDrawsAt } from './card-draw.js'
import type { ShownDraw, TimedDraw } from './card-draw.js'
import { isCountedOnPhone, orientedCardsOf, withFrozenCards } from './card-orientation.js'
import type { CardRotation, OrientedCard } from './card-orientation.js'
import { cutInViews, nameOf, namesIn } from './view-model.js'
import type { CutInView } from './view-model.js'

/*
 * 演出の時間の仕組み（ADR-0080）。
 *
 * 画面が持つのは、届いた盤面を場面に割った並び（`AnimationTimeline`）だけである。今どの盤面を表示し、
 * どの見出し・カットインをどこまで表示するかは、この並びと今の時刻から、描くたびに `animationAt` が
 * 計算する。どちらも時刻を引数で受け取る純粋な関数で、時計は呼ぶ側（`index.ts`）が持つ。
 *
 * 長さは対戦画面の仕様書（`docs/screens/duel/spec.md` の「場面ごと」）のとおりで、溜まっても縮めない。
 */

/** 2 つ重ねる場面で、後の見出しが表示されるまでの時間。 */
export const FOLLOWING_HEADING_AT_MS = 500
/** デュエル開始の見出しを表示する時間。この後は、ターンの境目と同じ見出しになる。 */
export const DUEL_OPENING_MS = 1500
/** ターンの境目（ターンの見出しとリリースフェイズ）の長さ。 */
export const TURN_CHANGE_MS = 1500
/** ドローフェイズ（「ドローフェイズ」と、引いたカードの見出し）の長さ。 */
export const DRAW_PHASE_MS = 2000
/** ほかのフェイズの見出しの長さ。 */
export const PHASE_MS = 1000
/** 効果のカットインの長さ。 */
export const CUT_IN_MS = 2000
/** カード 1 枚の向きが回る時間。`style.css` の `.card--回転中` の長さと同じにする。 */
export const ROTATION_MS = 400
/** リリースフェイズで、次の 1 枚が回り始めるまでの間隔の上限。 */
export const RELEASE_STEP_MS = 150
/** リリースフェイズで、最初の 1 枚が回り始めてから、最後の 1 枚が回り始めるまでの時間の上限。 */
export const RELEASE_SPREAD_MS = 600

/** 場面の中の見出し 1 つ。時刻は、場面の始まりからのミリ秒。 */
export interface SceneHeading {
  readonly text: string
  /** 表示し始める時刻。滑り込む時間を含む。 */
  readonly from: number
  /** 消える時刻。抜ける時間を含む。 */
  readonly until: number
  /** 先の見出しの下に、小さめに並べる後の見出しか（ターンの境目のリリースフェイズ、ドローの引いたカード）。 */
  readonly follows: boolean
}

/**
 * 場面 1 つ。始まった時に `board` へ切り替え、`durationMs` の間、見出しとカットインを表示する。
 *
 * 長さが 0 の場面は、盤面を切り替えるだけである（見出しもカットインも無い盤面）。
 */
export interface Scene {
  readonly board: WirePerspective
  readonly durationMs: number
  readonly headings: readonly SceneHeading[]
  /** 場面の始めから終わりまで、まとめて表示するカットイン。 */
  readonly cutIns: readonly CutInView[]
  /**
   * リリースフェイズに `player` がリリースしたカードを回す場面か（ターンの境目）。`at` は、最初の 1 枚が回り始める
   * 時刻で、場面の始まりからのミリ秒。
   */
  readonly releases?: { readonly player: Player; readonly at: number } | undefined
}

/** 時刻を決定した場面。`serial` は、表示する要素を場面ごとに別にするための通し番号。 */
export interface TimedScene extends Scene {
  readonly serial: number
  readonly startsAt: number
}

/**
 * 盤面のカード 1 枚の向きの回転。時刻は、時計の時刻である。
 *
 * 場面の中に持たせないのは、リリースフェイズ以外の回転が場面より長く続くためである。盤面を切り替えるだけの場面は
 * 長さが 0 で、次の盤面が届くと捨てられるが、回りかけのカードは最後まで回す。
 */
export interface TimedRotation extends OrientedCard {
  readonly card: TrackingId
  /** この回転を始める場面の通し番号。この場面が始まるまで、回転は無いものとして扱う。 */
  readonly scene: number
  /** 回り始める時刻。 */
  readonly startsAt: number
  /** 回さない時（`TurningOptions`）に、向きを切り替える時刻。 */
  readonly switchesAt: number
  /**
   * この回転をやめる場面の通し番号。回り終わるより前に、カードの場所・支配者・向きのどれかが変化する場面である。
   * 後の場面で元の場所と向きに戻っても、やめた回転を再開しないために持つ。
   */
  readonly endsAtScene?: number | undefined
}

/**
 * 届いた盤面を場面に割った並び。古いものから並ぶ。最後の場面の盤面が、最後に届いた盤面である。
 *
 * 終わった場面は、次に盤面が届いた時に捨てる。今の場面（終わっていても、最後の場面）は残す。
 */
export interface AnimationTimeline {
  readonly scenes: readonly TimedScene[]
  /** カードの向きの回転。始まる順に並ぶ。回り終わったものは、次に盤面が届いた時に捨てる。 */
  readonly rotations: readonly TimedRotation[]
  /**
   * カードを引いた時の移動と光。回転と同じ理由で、場面の中に持たせない（効果で引いた時は、場面より長く続く）。
   * 終わったものは、次に盤面が届いた時に捨てる。
   */
  readonly draws: readonly TimedDraw[]
  /** 次の場面に振る通し番号。 */
  readonly nextSerial: number
}

/** 盤面がまだ届いていない並び。席についた時（入り直しを含む）もここから始める。 */
export const NO_TIMELINE: AnimationTimeline = { scenes: [], rotations: [], draws: [], nextSerial: 0 }

/** 届いた盤面のメッセージのうち、演出に使う所（`ToClient` の `盤面`）。 */
export interface BoardArrival {
  readonly perspective: WirePerspective
  readonly phaseBreaks?: readonly WirePerspective[] | undefined
  readonly beforeDealing?: WirePerspective | undefined
  readonly animateFrom?: number | undefined
}

/** 最後に届いた盤面。まだ届いていなければ `undefined`。 */
export function latestBoardOf(timeline: AnimationTimeline): WirePerspective | undefined {
  return timeline.scenes.at(-1)?.board
}

/**
 * 盤面のメッセージが届いた時の並び。届いた盤面の並び（途中の盤面と最後の盤面）を場面に割り、
 * 今表示している場面の後ろへ続ける。
 *
 * 次の 2 つでは、演出を打ち切り、最後の盤面だけを、すぐに表示する場面に置き換える。
 * - 演出の起点（`animateFrom`）が無い（古いサーバ）。入り直しとして扱う。
 * - ログが、見せたログより短い（`ひとつ戻る`・`取り消す` で巻き戻した）。
 *
 * 入り直した時は、サーバが起点をその時点のログの件数にして送るので、場面に見出しが無くなり、すぐに表示される。
 */
export function receiveBoards(timeline: AnimationTimeline, arrival: BoardArrival, now: number): AnimationTimeline {
  const board = arrival.perspective
  const previous = latestBoardOf(timeline)
  const { animateFrom } = arrival
  if (animateFrom === undefined || (previous !== undefined && board.log.length < previous.log.length)) {
    return shownAtOnce(timeline, board, now)
  }

  let seen = Math.max(previous?.log.length ?? 0, animateFrom)
  const scenes: FrameScene[] = []
  let before = previous
  for (const frame of [...(arrival.phaseBreaks ?? []), board]) {
    // 見せたログより前の時点の盤面は、もう表示した後なので並べない。最後の盤面は必ず並べる。
    if (frame !== board && frame.log.length <= seen) continue
    const segment = frame.log.slice(seen)
    seen = Math.max(seen, frame.log.length)
    // 盤面は最初の場面で切り替わるので、引いたカードもその場面で動き始める。
    const arrivingFrom = { before, segment }
    scenes.push(...scenesOfFrame(frame, segment).map((scene, at) => (at === 0 ? { ...scene, arrivingFrom } : scene)))
    before = frame
  }

  const kept = withoutFinished(timeline.scenes, now)
  const last = kept.at(-1)
  let startsAt = last === undefined ? now : Math.max(now, last.startsAt + last.durationMs)
  let serial = timeline.nextSerial
  const timed: TimedScene[] = [...kept]
  let rotations = timeline.rotations.filter((rotation) => rotation.startsAt + ROTATION_MS > now)
  let draws: readonly TimedDraw[] = timeline.draws.filter((draw) => drawEndsAt(draw) > now)
  for (const { arrivingFrom, ...scene } of scenes) {
    const each: TimedScene = { ...scene, serial, startsAt }
    const shown = shownBefore(timed, each, now)
    rotations = endedBy(rotations, each)
    if (shown !== undefined) rotations.push(...rotationsOf(shown, each))
    const started = arrivingFrom === undefined ? [] : drawsOf(arrivingFrom.before, arrivingFrom.segment, arrival.beforeDealing, each)
    draws = [...continuedDraws(draws, each, started), ...started]
    timed.push(each)
    serial += 1
    startsAt += scene.durationMs
  }

  return { scenes: timed, rotations, draws, nextSerial: serial }
}

/** 届いた盤面を割った場面。`arrivingFrom` は、盤面を切り替える場面だけが持つ、1 つ前に届いた盤面と、その間のログ。 */
interface FrameScene extends Scene {
  readonly arrivingFrom?: { readonly before: WirePerspective | undefined; readonly segment: readonly WireLoggedEvent[] } | undefined
}

/**
 * `scene` に切り替える直前に表示している盤面。無ければ `undefined`。
 *
 * まだ始まっていない長さ 0 の場面は、次の場面と同じ時刻に始まるので、1 度も表示されない。表示していない盤面と
 * 比べると、向きが往復しただけのカードも回ってしまうので、飛ばす。
 */
function shownBefore(scenes: readonly TimedScene[], scene: TimedScene, now: number): WirePerspective | undefined {
  return scenes.filter((each) => each.startsAt <= now || each.startsAt < scene.startsAt).at(-1)?.board
}

/** 場面に切り替えた時に、場所・支配者・向きのどれかが変化しているカードの回転を、その場面でやめる。 */
function endedBy(rotations: readonly TimedRotation[], { board, serial }: TimedScene): TimedRotation[] {
  if (rotations.length === 0) return []

  const shown = orientedCardsOf(board)
  return rotations.map((rotation) => {
    const current = shown.get(rotation.card)
    const continues =
      current?.place === rotation.place && current.controller === rotation.controller && current.orientation === rotation.orientation
    return continues || rotation.endsAtScene !== undefined ? rotation : { ...rotation, endsAtScene: serial }
  })
}

/**
 * 場面に切り替えた時に始まる回転。`before` は直前に表示している盤面で、両方の盤面にあり、同じ場所で向きだけが
 * 変化したカードが回る（支配者も変化したカードは回らない）。
 *
 * リリースフェイズにリリースしたカード（総合ルール 第3部 第5章 1）だけは、場面の `releases` の時刻から 1 枚ずつ
 * ずらす。どのカードがリリースしたかをログの `リリースした` の名指しから決定しないのは、見る人に見えないカード
 * （裏向きのスマッシュなど）の名指しが落ちているためである。
 */
function rotationsOf(before: WirePerspective, { board, releases, serial, startsAt }: TimedScene): readonly TimedRotation[] {
  if (before === board) return []

  const previous = orientedCardsOf(before)
  const turned = [...orientedCardsOf(board)].filter(([card, { place, controller, orientation }]) => {
    const was = previous.get(card)
    return was !== undefined && was.place === place && was.controller === controller && was.orientation !== orientation
  })
  const released = turned.filter(([, { controller, orientation }]) => controller === releases?.player && orientation === 'リリース')
  const others = turned.filter((each) => !released.includes(each))
  const releasedAt = startsAt + (releases?.at ?? 0)
  const last = Math.max(released.length - 1, 1)

  return [
    ...others.map(([card, oriented]) => ({ ...oriented, card, scene: serial, startsAt, switchesAt: startsAt })),
    ...released.map(([card, oriented], at) => ({
      ...oriented,
      card,
      scene: serial,
      startsAt: releasedAt + Math.min(RELEASE_STEP_MS * at, (RELEASE_SPREAD_MS * at) / last),
      switchesAt: releasedAt,
    })),
  ]
}

/**
 * 演出をその場で飛ばした並び（CPU とのデュエルだけ。ADR-0083）。流れている場面も、まだ始まっていない場面も
 * 打ち切り、最後に届いた盤面をすぐに表示する場面 1 つに置き換える。見出しとカットインは全部消える。
 *
 * 打ち切った場面が終わらせるはずだった変化は、最後の盤面に済んだ状態で含まれている。回りかけ・動きかけのカードも、
 * 順番を待っているカードも残さず、ここで最後の盤面に揃える（対戦画面の仕様書の「その場で飛ばす」）。
 *
 * 並びに盤面がまだ無ければ、そのまま返す。次に届いた盤面は、`receiveBoards` がいつもどおり場面に割る。
 */
export function skipAnimations(timeline: AnimationTimeline, now: number): AnimationTimeline {
  const latest = latestBoardOf(timeline)
  return latest === undefined ? timeline : shownAtOnce(timeline, latest, now)
}

/** `board` をすぐに表示する場面 1 つだけの並び。演出を打ち切る時に使う。 */
function shownAtOnce(timeline: AnimationTimeline, board: WirePerspective, now: number): AnimationTimeline {
  return {
    scenes: [{ board, durationMs: 0, headings: [], cutIns: [], serial: timeline.nextSerial, startsAt: now }],
    rotations: [],
    draws: [],
    nextSerial: timeline.nextSerial + 1,
  }
}

/** 終わった場面を捨てる。今表示している盤面の場面（終わった場面のうち最後のもの）は残す。 */
function withoutFinished(scenes: readonly TimedScene[], now: number): readonly TimedScene[] {
  const current = currentIndex(scenes, now)
  return current <= 0 ? scenes : scenes.slice(current)
}

/** 今の時刻に表示する場面の位置。始まった場面のうち最後のもの。まだどれも始まっていなければ 0。 */
function currentIndex(scenes: readonly TimedScene[], now: number): number {
  let index = 0
  scenes.forEach((scene, at) => {
    if (scene.startsAt <= now) index = at
  })
  return index
}

/**
 * 届いた盤面 1 つ分の場面。`segment` は、その盤面で新しく見せるログである。
 *
 * ログの順に、進行の切り替わり（`進行が変わった`）1 件ごとに見出しの場面を、その間に解決した効果ごとに
 * カットインの場面を並べる。盤面は、そのうち最初の場面で切り替える。見出しもカットインも無ければ、
 * 盤面を切り替えるだけの場面を 1 つ置く。
 *
 * 1 つの盤面に見出しの場面とカットインの場面が並ぶのは、今のエンジンでは起きない（フェイズの始めに誘発した
 * 能力は後の放棄で解決される、ADR-0081）。起きた時は、重ねずにログの順に続けて見せる。
 */
function scenesOfFrame(board: WirePerspective, segment: readonly WireLoggedEvent[]): readonly Scene[] {
  const scenes: Scene[] = []
  let run: WireLoggedEvent[] = []
  const flushCutIns = (): void => {
    const cutIns = run.length === 0 ? [] : cutInViews(board, run)
    if (cutIns.length > 0) scenes.push({ board, durationMs: CUT_IN_MS, headings: [], cutIns })
    run = []
  }

  segment.forEach((logged, at) => {
    const { event } = logged
    if (event.kind !== '進行が変わった') {
      run.push(logged)
      return
    }
    flushCutIns()
    scenes.push(progressScene(board, event.from, event.to, segment.slice(at + 1)))
  })
  flushCutIns()

  return scenes.length > 0 ? scenes : [{ board, durationMs: 0, headings: [], cutIns: [] }]
}

/** ターン・フェイズの位置（`log.ts` の `Progress`）。 */
interface Progress {
  readonly turn: number
  readonly active: Player
  readonly phase: Phase
}

/**
 * 進行の切り替わり 1 件の場面（仕様書の「場面ごと」）。`after` は、その後に積まれたログである。
 *
 * - デュエル開始（`from` が無い）: 「デュエル開始」の後、ターンの境目と同じ見出しを続ける。
 * - ターンの境目: ターンの見出しと、後の見出しに最初のフェイズ（リリースフェイズ）。
 * - ドローフェイズ: 「ドローフェイズ」と、後の見出しに引いたカード。
 * - ほかのフェイズ: フェイズの見出しだけ。リカバリーフェイズのやり直し（`from` と `to` が同じ。
 *   総合ルール 第3部 第10章 4）も、同じ見出しを表示する。盤面が切り替わるのは見出しと一緒、という
 *   決まりを崩さないためである。
 */
function progressScene(board: WirePerspective, from: Progress | undefined, to: Progress, after: readonly WireLoggedEvent[]): Scene {
  const turnHeading = `第${to.turn}ターン：${to.active === board.viewer ? '自分' : '相手'}のターン`
  const turnChange = (start: number): readonly SceneHeading[] => [
    { text: turnHeading, from: start, until: start + TURN_CHANGE_MS, follows: false },
    { text: to.phase, from: start + FOLLOWING_HEADING_AT_MS, until: start + TURN_CHANGE_MS, follows: true },
  ]

  if (from === undefined) {
    return {
      board,
      durationMs: DUEL_OPENING_MS + TURN_CHANGE_MS,
      headings: [{ text: 'デュエル開始', from: 0, until: DUEL_OPENING_MS, follows: false }, ...turnChange(DUEL_OPENING_MS)],
      cutIns: [],
    }
  }
  if (from.turn !== to.turn || from.active !== to.active) {
    const released = untilNextProgress(after).some(({ event }) => event.kind === 'リリースした' && event.player === to.active)
    return {
      board,
      durationMs: TURN_CHANGE_MS,
      headings: turnChange(0),
      cutIns: [],
      releases: released ? { player: to.active, at: FOLLOWING_HEADING_AT_MS } : undefined,
    }
  }
  if (to.phase === 'ドローフェイズ') {
    const drawn = drawnHeading(board, after)
    return {
      board,
      durationMs: DRAW_PHASE_MS,
      headings: [
        { text: to.phase, from: 0, until: DRAW_PHASE_MS, follows: false },
        ...(drawn === undefined ? [] : [{ text: drawn, from: FOLLOWING_HEADING_AT_MS, until: DRAW_PHASE_MS, follows: true }]),
      ],
      cutIns: [],
    }
  }
  return { board, durationMs: PHASE_MS, headings: [{ text: to.phase, from: 0, until: PHASE_MS, follows: false }], cutIns: [] }
}

/**
 * ドローフェイズで引いたカードの見出し。引いていなければ（山札が無い）`undefined`。
 *
 * 参照するのは、その切り替わりの後、次の切り替わりまでのログである。相手が何を引いたかは届かないので、
 * 相手なら枚数だけを言う。
 */
function drawnHeading(board: WirePerspective, after: readonly WireLoggedEvent[]): string | undefined {
  const drew = untilNextProgress(after).find(({ event }) => event.kind === 'カードを引いた')?.event
  if (drew?.kind !== 'カードを引いた') return undefined
  if (drew.player !== board.viewer) return '相手がカードを1枚引いた'

  return drew.card === undefined ? 'カードを1枚引いた' : `${nameOf(namesIn(board), drew.card)}を引いた`
}

/** 次の進行の切り替わりより前のログ。 */
function untilNextProgress(after: readonly WireLoggedEvent[]): readonly WireLoggedEvent[] {
  const next = after.findIndex(({ event }) => event.kind === '進行が変わった')
  return next < 0 ? after : after.slice(0, next)
}

/** 表示している見出し 1 つ。`shownFor` は、表示し始めてからのミリ秒。 */
export interface ShownHeading {
  /** 場面と見出しごとに別の値。同じ見出しが続く場面でも、別の要素にする。 */
  readonly key: string
  readonly text: string
  readonly follows: boolean
  readonly shownFor: number
  /** 表示し始めてから消えるまでの長さ。 */
  readonly lifetime: number
}

/** 表示しているカットイン 1 つ。 */
export interface ShownCutIn {
  readonly key: string
  readonly view: CutInView
}

/** ある時刻に表示するもの。 */
export interface AnimationFrame {
  /**
   * 表示する盤面。まだ盤面が届いていなければ `undefined`。リリースフェイズで順番を待っているカードは、まだ
   * フリーズの向きにしてある。
   */
  readonly board: WirePerspective | undefined
  /** 表示している場面の、届いたままの盤面。どの盤面まで進んだかを見分けるのに使う。 */
  readonly arrivedBoard: WirePerspective | undefined
  /** 今回っているカード。 */
  readonly rotations: ReadonlyMap<TrackingId, CardRotation>
  /** 山札から手札へ動いているカードと、着いて光っているカード。 */
  readonly draws: readonly ShownDraw[]
  readonly headings: readonly ShownHeading[]
  readonly cutIns: readonly ShownCutIn[]
  /** 最後に届いた盤面に追いつき、その場面も終わったか。追いつくまでは手を表示しない。 */
  readonly caughtUp: boolean
  /** 表示するものが次に変化する時刻。変化しなければ `undefined`。呼ぶ側はこの時刻に描き直す。 */
  readonly nextChangeAt: number | undefined
}

/** カードを回さずに向きを切り替える条件。 */
export interface TurningOptions {
  /** 端末が動きを減らす設定か。真なら、どのカードも回さない。 */
  readonly reducedMotion?: boolean
  /** エネルギー・スマッシュを、カードを並べずに枚数で表示するか（スマートフォン）。真なら、その枚数を一度に切り替える。 */
  readonly zonesAsCounts?: boolean
}

/** ある時刻に表示するものを計算する。 */
export function animationAt(timeline: AnimationTimeline, now: number, options: TurningOptions = {}): AnimationFrame {
  const { scenes } = timeline
  if (scenes.length === 0) {
    return {
      board: undefined,
      arrivedBoard: undefined,
      rotations: new Map(),
      draws: [],
      headings: [],
      cutIns: [],
      caughtUp: true,
      nextChangeAt: undefined,
    }
  }

  const index = currentIndex(scenes, now)
  const scene = scenes[index]!
  const elapsed = now - scene.startsAt
  const playing = elapsed >= 0 && elapsed < scene.durationMs
  const headings: ShownHeading[] = playing
    ? scene.headings.flatMap((heading, at) =>
        heading.from <= elapsed && elapsed < heading.until
          ? [
              {
                key: `${scene.serial}:${at}`,
                text: heading.text,
                follows: heading.follows,
                shownFor: elapsed - heading.from,
                lifetime: heading.until - heading.from,
              },
            ]
          : [],
      )
    : []
  const cutIns: ShownCutIn[] = playing ? scene.cutIns.map((view, at) => ({ key: `${scene.serial}:${at}`, view })) : []
  const turning = turningAt(timeline, scene, now, options)
  const drawing = shownDrawsAt(timeline.draws, scene, now, options.reducedMotion ?? false)

  // 次に変化する時刻: この場面の中で見出しが出入りする時刻、この場面の終わり、次の場面の始まり、カードの向きが
  // 変化する時刻、引いたカードが動き始める・着く・光り終わる時刻のうち、最も早いもの。
  const ahead = [
    ...scene.headings.flatMap((heading) => [heading.from, heading.until]).map((at) => scene.startsAt + at),
    scene.startsAt + scene.durationMs,
    ...(scenes[index + 1] === undefined ? [] : [scenes[index + 1]!.startsAt]),
    ...turning.changesAt,
    ...drawing.changesAt,
  ].filter((at) => at > now)
  const isLast = index === scenes.length - 1

  return {
    board: turning.waiting.size === 0 ? scene.board : withFrozenCards(scene.board, turning.waiting),
    arrivedBoard: scene.board,
    rotations: turning.rotations,
    draws: drawing.draws,
    headings,
    cutIns,
    // 回っているカードと引いたカードは条件に含めない。見出しのある場面の分は場面の中で終わり、それ以外は操作を
    // 待たせない。
    caughtUp: isLast && !playing && elapsed >= 0,
    nextChangeAt: ahead.length === 0 ? undefined : Math.min(...ahead),
  }
}

/** ある時刻の、順番を待っているカードと、回っているカード。`changesAt` は、それが変化する時刻。 */
function turningAt(
  timeline: AnimationTimeline,
  scene: TimedScene,
  now: number,
  { reducedMotion = false, zonesAsCounts = false }: TurningOptions,
): { readonly waiting: ReadonlySet<TrackingId>; readonly rotations: ReadonlyMap<TrackingId, CardRotation>; readonly changesAt: readonly number[] } {
  const waiting = new Set<TrackingId>()
  const rotations = new Map<TrackingId, CardRotation>()
  const changesAt: number[] = []
  for (const rotation of timeline.rotations) {
    const { card, scene: begunIn, startsAt, switchesAt, endsAtScene } = rotation
    if (begunIn > scene.serial || (endsAtScene !== undefined && endsAtScene <= scene.serial)) continue
    const atOnce = reducedMotion || (zonesAsCounts && isCountedOnPhone(rotation))
    const from = atOnce ? switchesAt : startsAt
    if (now < from) {
      waiting.add(card)
      rotations.delete(card)
      changesAt.push(from)
    } else if (!atOnce && now < startsAt + ROTATION_MS) {
      rotations.set(card, { startedAt: startsAt, elapsed: now - startsAt })
    }
  }
  // 回り終わった所で描き直すのは、最後の 1 枚の時だけにする。面は回り終わった向きで止まるので、1 枚ごとに描き直さなくてよい。
  if (rotations.size > 0) changesAt.push(Math.max(...[...rotations.values()].map(({ startedAt }) => startedAt + ROTATION_MS)))

  return { waiting, rotations, changesAt }
}

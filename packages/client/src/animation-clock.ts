import type { Orientation, Phase, Player, TrackingId, WireEventBreak, WireLoggedEvent, WirePerspective } from '@revolution/engine'
import { fallenBoardAt, fallingDiscardsOf, isBattleAct, withBattleStep, zoomOf } from './battle-acts.js'
import { continuedDraws, drawEndsAt, drawsOf, shownDrawsAt } from './card-draw.js'
import type { ShownDraw, TimedDraw } from './card-draw.js'
import { isCountedOnPhone, orientedCardsOf, withOrientations } from './card-orientation.js'
import type { CardRotation, OrientedCard } from './card-orientation.js'
import {
  JUDGMENT_END_MS,
  JUDGMENT_RECOVER_AT_MS,
  JUDGMENT_START_MS,
  SMASH_HOME_AT_MS,
  actChangesAt,
  actDurationOf,
  actOf,
  actStateAt,
  boardSwitchesAt,
  rangesOf,
  placedCardsOf,
  withDamage,
} from './phase-acts.js'
import type { ActedCard, PlayerEffect, SceneAct, ShownAct } from './phase-acts.js'
import type { BattleAct } from './battle-acts.js'
import { BAND_MS, bandLeavingMs, burnStateAt, effectScenesOf, withStatsBefore } from './effect-acts.js'
import type { EffectBand, StatChange } from './effect-acts.js'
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
  /**
   * 場面の中で起こす動き（スマッシュと、スマッシュ判定。`phase-acts.ts`）。`board` へは、動きの途中の決まった時刻に
   * 切り替え、それまでは `before` を表示する。
   */
  readonly act?: SceneAct | undefined
  readonly before?: WirePerspective | undefined
  /**
   * バトルの拡大をやめて、盤面全体を見せる場面か。バトル中に盤面のカードかスクエアを選んだ後、続きの盤面を
   * 見せ終えるまでの場面である（仕様書の「バトル」）。
   */
  readonly aside?: boolean | undefined
  /**
   * 途中の盤面（`eventBreaks`）を省略した、古いサーバの盤面の場面か。真なら、バトルのスクエアを拡大せず、これまでと
   * 同じ見え方にする。今のサーバは、入り直した時にも空の並びを送るので、こうならない。
   */
  readonly unstaged?: boolean | undefined
  /**
   * 効果の結果がバトルの外のカードに起きるので挟んだ、拡大をやめる・拡大に戻る場面か。盤面を選ぶ選択に答えた後の
   * 続き（`aside`）では、もう拡大をやめているので、挟まない。
   */
  readonly inEffect?: boolean | undefined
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
  /**
   * 演出を見せ終える時刻。盤面がまだ届いていなければ持たない。相手を待っている間の「考え中」は、ここから数える
   * （`opponent-thinking.ts`）。
   *
   * 演出の無い盤面が届いても動かさない。相手が選んでいる間は、答えるたびにも戻すたびにも同じ盤面が届き直すので、
   * 届いた時刻で動かすと「考え中」が消えて出直し、相手が何かしたことが分かってしまう。演出を打ち切った時（飛ばす・
   * 巻き戻す・入り直す）は、打ち切った時刻のほうが早ければ、そこまで早める。
   */
  readonly caughtUpAt?: number
  /**
   * 最後に届いた盤面と、それを受け取る前の並び（`receiveBoards`）。続いて「選んでほしい」が届いた時に、まだ確定していない
   * 選択の帯を除いて、同じ時刻で組み立て直すのに使う（`awaitChoice`）。演出を打ち切ったら持たない。
   */
  readonly lastArrival?: { readonly timeline: AnimationTimeline; readonly arrival: BoardArrival; readonly now: number; readonly options: ArrivalOptions } | undefined
}

/** 盤面がまだ届いていない並び。席についた時（入り直しを含む）もここから始める。 */
export const NO_TIMELINE: AnimationTimeline = { scenes: [], rotations: [], draws: [], nextSerial: 0 }

/** 盤面が届いた時の、画面の側の状態。 */
export interface ArrivalOptions {
  /**
   * バトル中に盤面のカードかスクエアを選ぶ選択に答えて、拡大をやめているか。真なら、届いた分を拡大をやめたまま
   * 見せる（仕様書の「バトル」）。
   */
  readonly aside?: boolean
  /**
   * 届いた盤面の続きで、選択に答えるのを待っているか（「選んでほしい」が届いた）。真なら、最後の解決の中の選んだ行は、
   * まだ確定していない（「ひとつ戻る」で取り消せる）ので、結果の帯にしない（ADR-0064）。
   */
  readonly choosing?: boolean
}

/**
 * 今進めている手順がバトルか。スマッシュ判定と両方ある時は、後から始まったほう（`view-model.ts` の
 * `currentProcedure` と同じ判定）。
 */
export function isInBattle({ battles, smashJudgments }: WirePerspective): boolean {
  const [battle, judgment] = [battles.at(-1), smashJudgments.at(-1)]
  return battle !== undefined && (judgment === undefined || judgment.startedAt < battle.startedAt)
}

/** 届いた盤面のメッセージのうち、演出に使う所（`ToClient` の `盤面`）。 */
export interface BoardArrival {
  readonly perspective: WirePerspective
  readonly phaseBreaks?: readonly WirePerspective[] | undefined
  readonly eventBreaks?: readonly WireEventBreak[] | undefined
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
export function receiveBoards(timeline: AnimationTimeline, arrival: BoardArrival, now: number, options: ArrivalOptions = {}): AnimationTimeline {
  const { aside = false, choosing = false } = options
  const board = arrival.perspective
  const previous = latestBoardOf(timeline)
  const { animateFrom } = arrival
  const unstaged = arrival.eventBreaks === undefined
  if (animateFrom === undefined || (previous !== undefined && board.log.length < previous.log.length)) {
    return shownAtOnce(timeline, board, now, unstaged)
  }

  const arrived = arrivingScenes(previous, arrival, Math.max(previous?.log.length ?? 0, animateFrom), choosing)
  const arriving = unstaged ? arrived.map((scene) => ({ ...scene, unstaged })) : arrived
  // 拡大をやめていた時は、届いた分を見せ終えるまで拡大をやめたままにして、バトルが続いていれば拡大に戻る。
  const scenes: readonly FrameScene[] = aside
    ? [
        ...arriving.filter((scene) => scene.inEffect !== true).map((scene) => ({ ...scene, aside: true })),
        ...(isInBattle(board) && !unstaged ? [actScene({ kind: '拡大に戻る' }, board, board)] : []),
      ]
    : arriving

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
  const staged = scenes.some((scene) => scene.durationMs > 0)
  const caughtUpAt = staged || timeline.caughtUpAt === undefined ? startsAt : timeline.caughtUpAt

  return { scenes: timed, rotations, draws, nextSerial: serial, caughtUpAt, lastArrival: { timeline: { ...timeline, lastArrival: undefined }, arrival, now, options } }
}

/**
 * 「選んでほしい」が届いた時の並び。直前に届いた盤面を、選択を待っているものとして、同じ時刻で組み立て直す。まだ確定して
 * いない選択の帯（「ひとつ戻る」で取り消せる）を見せないためである（ADR-0064）。盤面のメッセージは「選んでほしい」より
 * 先に届くので、受け取った時点では、選択が続くかが分からない。
 */
export function awaitChoice(timeline: AnimationTimeline): AnimationTimeline {
  const arrived = timeline.lastArrival
  if (arrived === undefined || arrived.options.choosing === true) return timeline
  return receiveBoards(arrived.timeline, arrived.arrival, arrived.now, { ...arrived.options, choosing: true })
}

/**
 * 届いたメッセージを割った場面。`from` 件目より後のログを見せる。
 *
 * 途中の盤面は、フェイズの切れ目の盤面と、フェイズの中の途中の盤面の 2 種類が届く（ADR-0081）。どちらもログの件数の順に
 * 並べる。フェイズの切れ目ごとにログを分け、その中を、スマッシュと判定の動きごとに分ける（`rangesOf`）。範囲の盤面は、
 * その範囲の終わりまでに書き留めた、最も新しい盤面である。
 *
 * 動きを付けない範囲は、途中の盤面が何枚あっても分けない。効果のカットインを命令ごとに分けず、これまでと同じ長さで
 * 見せるためである。
 */
function arrivingScenes(previous: WirePerspective | undefined, { perspective, phaseBreaks = [], eventBreaks }: BoardArrival, from: number, choosing: boolean): readonly FrameScene[] {
  // 見せたログより前の時点の盤面は、もう表示した後なので並べない。最後の盤面は必ず並べる。
  const frames = [...phaseBreaks.filter(({ log }) => log.length > from), perspective]
  const recorded = [...(eventBreaks ?? []).map((each) => eventBoardOf(each, perspective)), ...frames]
    .filter((each) => each === perspective || each.log.length > from)
    .sort((a, b) => a.log.length - b.log.length)
  const { log } = perspective
  const falls = fallingDiscardsOf(log, recorded, perspective)
  const scenes: FrameScene[] = []
  let before = previous
  let seen = from
  for (const frame of frames) {
    const until = Math.max(frame.log.length, seen)
    // 古いサーバからは途中の盤面が届かない。動きの前後の盤面が無いので、分けずに、これまでと同じ見え方にする。
    const ranges = eventBreaks === undefined ? [{ kind: 'ほか', from: seen, to: until } as const] : rangesOf(log, seen, until, falls)
    for (const range of ranges) {
      const last = range === ranges.at(-1)
      const board = last ? frame : (recorded.filter((each) => each.log.length > (before?.log.length ?? 0) && each.log.length <= range.to).at(-1) ?? before ?? frame)
      if (range.kind === '効果') {
        // 結果の帯の盤面は、その帯が言うできごとまでに書き留めた、最も新しい盤面。ログは、帯が言うできごとまで伸ばす。
        const shownFrom = before?.log.length ?? 0
        const boardAt = (logLength: number): WirePerspective => {
          const found = last && logLength >= range.to ? frame : (recorded.filter((each) => each.log.length > shownFrom && each.log.length <= logLength).at(-1) ?? before ?? frame)
          return found.log.length >= logLength ? found : { ...found, log: log.slice(0, logLength), namedInLog: perspective.namedInLog }
        }
        // 選択を待っているのは、届いたログの最後まで続く解決だけである。
        const awaiting = choosing && last && range.to === log.length
        const effect = effectSceneList(effectScenesOf(log, range.from, range.to, before ?? boardAt(range.from), boardAt, { choosing: awaiting }), before ?? board)
        scenes.push(...effect)
        before = effect.at(-1)?.board ?? before
        continue
      }
      const act = actOf(range, log, before ?? board, board)
      const segment = log.slice(range.from, range.to)
      const shown = act === undefined ? scenesOfFrame(board, range.kind === 'ほか' ? segment : []) : actScenes(act, before ?? board, board)
      // 盤面は最初の場面で切り替わるので、引いたカードもその場面で動き始める。
      const arrivingFrom = { before, segment }
      scenes.push(...shown.map((scene, at) => (at === 0 ? { ...scene, arrivingFrom } : scene)))
      before = board
    }
    seen = until
  }

  return scenes
}

/**
 * フェイズの中の途中の盤面を、ほかの盤面と同じ形式にしたもの。ログは、一緒に届いた最後の盤面の先頭から切り出す
 * （ADR-0081）。まだ見せていないできごとは含まれない。
 */
function eventBoardOf({ logLength, ...board }: WireEventBreak, { log, namedInLog }: WirePerspective): WirePerspective {
  return { ...board, log: log.slice(0, logLength), namedInLog }
}

/**
 * 効果の範囲の場面（仕様書の「効果の帯と結果の帯」）。効果の帯、結果の帯を 1 本ずつ、最後に倒れたユニットを捨札へ
 * 動かす場面か、帯が消えるのを待つ場面を並べる。
 *
 * バトルの途中で、結果がバトルしているユニット以外のスクエアのカードに起きる時は、効果の帯は拡大したまま見せ、結果の帯の
 * 前に拡大をやめて、見せ終えたら拡大に戻る（仕様書の「バトル」）。結果の帯の場面は、それぞれが言うできごとから、
 * 引いたカードを動かす。
 */
function effectSceneList({ steps, falls, last, outsideBattle }: ReturnType<typeof effectScenesOf>, start: WirePerspective): readonly FrameScene[] {
  if (steps.length === 0 && falls.length === 0) return [{ board: last, durationMs: 0, headings: [], cutIns: [], arrivingFrom: { before: start, segment: [] } }]

  const zoomedOut = outsideBattle && isInBattle(steps[0]?.before ?? start)
  const scenes: FrameScene[] = []
  steps.forEach(({ act, before, board, segment }, at) => {
    if (zoomedOut && act.kind === '結果の帯' && (at === 0 || steps[at - 1]!.act.kind === '効果の帯')) {
      scenes.push({ ...actScene({ kind: '拡大をやめる' }, before, before), inEffect: true })
    }
    const aside = zoomedOut && act.kind === '結果の帯'
    scenes.push({ ...actScene(act, before, board), arrivingFrom: { before, segment }, ...(aside ? { aside } : {}) })
  })
  const aside = zoomedOut ? { aside: true } : {}
  for (const fall of falls) {
    const act = { kind: '捨札へ動く', falls: fall.falls, zeroed: fall.zeroed } as const
    scenes.push({ ...actScene(act, fall.before, fall.board), arrivingFrom: { before: fall.before, segment: fall.segment }, ...aside })
  }
  if (falls.length === 0) {
    // 最後の帯が消えるのを待つ。
    scenes.push({ board: last, durationMs: BAND_MS.fade, headings: [], cutIns: [], ...aside })
  }
  if (zoomedOut) scenes.push({ ...actScene({ kind: '拡大に戻る' }, last, last), inEffect: true })
  return scenes
}

/** スマッシュ・判定・バトルの動き 1 つ分の場面。 */
function actScene(act: SceneAct, before: WirePerspective, board: WirePerspective): Scene {
  return { board, before, act, durationMs: actDurationOf(act), headings: actHeadings(act), cutIns: [] }
}

/**
 * 動き 1 つ分の場面と、その前後に挟む場面。バトルの途中でスマッシュ判定が始まった時は、判定の前に拡大をやめ、判定が
 * 終わってバトルに戻る時に、拡大に戻る（総合ルール 第3部 第11章 2-2、仕様書の「バトル」）。バトルの途中で別のスクエアの
 * バトルが始まった時（同 2-1）も、前の枠を縮めてから新しい枠を広げ、新しいバトルが終わったら、元のバトルの枠を広げ直す。
 */
function actScenes(act: SceneAct, before: WirePerspective, board: WirePerspective): readonly Scene[] {
  const scene = actScene(act, before, board)
  if ((act.kind === '判定の開始' || act.kind === 'バトルの開始') && isInBattle(before)) return [actScene({ kind: '拡大をやめる' }, before, before), scene]
  if ((act.kind === '判定の終了' || act.kind === 'バトルの終了') && isInBattle(board)) return [scene, actScene({ kind: '拡大に戻る' }, board, board)]
  return [scene]
}

/** 判定の開始と終了の見出し（仕様書の「スマッシュ判定」）。 */
function actHeadings(act: SceneAct): readonly SceneHeading[] {
  if (act.kind === '判定の開始') {
    return [
      { text: 'スマッシュ判定 開始', from: 0, until: JUDGMENT_START_MS, follows: false },
      { text: `${act.repeats * 1000} 回復・${act.repeats} 枚めくる`, from: JUDGMENT_RECOVER_AT_MS, until: JUDGMENT_START_MS, follows: true },
    ]
  }
  return act.kind === '判定の終了' ? [{ text: 'スマッシュ判定 終了', from: 0, until: JUDGMENT_END_MS, follows: false }] : []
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
 *
 * スマッシュしたユニット（同 第9章 1）は、プレイヤーの枠にぶつかって、元のスクエアに戻ってから回る。
 */
function rotationsOf(before: WirePerspective, { board, releases, serial, startsAt, act }: TimedScene): readonly TimedRotation[] {
  if (before === board) return []

  const previous = orientedCardsOf(before)
  const turned = [...orientedCardsOf(board)].filter(([card, { place, controller, orientation }]) => {
    const was = previous.get(card)
    return was !== undefined && was.place === place && was.controller === controller && was.orientation !== orientation
  })
  const released = turned.filter(([, { controller, orientation }]) => controller === releases?.player && orientation === 'リリース')
  const others = turned.filter((each) => !released.includes(each))
  const smashing = act?.kind === 'スマッシュ' ? act.unit?.trackingId : undefined
  const releasedAt = startsAt + (releases?.at ?? 0)
  const last = Math.max(released.length - 1, 1)

  return [
    ...others.map(([card, oriented]) => ({
      ...oriented,
      card,
      scene: serial,
      startsAt: startsAt + (card === smashing ? SMASH_HOME_AT_MS : 0),
      switchesAt: startsAt,
    })),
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
  return latest === undefined ? timeline : shownAtOnce(timeline, latest, now, timeline.scenes.at(-1)?.unstaged === true)
}

/**
 * まだ始まっていない「拡大に戻る」の場面を取りやめた並び。盤面を選ぶ選択に答えた後、続けて次の盤面を選ぶ選択が
 * 届いた時に使う。拡大に戻ってすぐにまた拡大をやめないよう、盤面全体を見せたままにする（仕様書の「バトル」）。
 */
export function withoutPendingReturn(timeline: AnimationTimeline, now: number): AnimationTimeline {
  const scenes = timeline.scenes.filter((scene) => scene.act?.kind !== '拡大に戻る' || scene.startsAt <= now)
  if (scenes.length === timeline.scenes.length) return timeline
  const last = scenes.at(-1)
  const endsAt = last === undefined ? undefined : last.startsAt + last.durationMs
  const caughtUpAt = endsAt === undefined || timeline.caughtUpAt === undefined ? timeline.caughtUpAt : Math.min(timeline.caughtUpAt, endsAt)
  return { ...timeline, scenes, ...(caughtUpAt === undefined ? {} : { caughtUpAt }) }
}

/** `board` をすぐに表示する場面 1 つだけの並び。演出を打ち切る時に使う。 */
function shownAtOnce(timeline: AnimationTimeline, board: WirePerspective, now: number, unstaged: boolean): AnimationTimeline {
  return {
    scenes: [{ board, durationMs: 0, headings: [], cutIns: [], serial: timeline.nextSerial, startsAt: now, ...(unstaged ? { unstaged } : {}) }],
    rotations: [],
    draws: [],
    nextSerial: timeline.nextSerial + 1,
    caughtUpAt: Math.min(timeline.caughtUpAt ?? now, now),
  }
}

/** 終わった場面を捨てる。今表示している盤面の場面（終わった場面のうち最後のもの）は残す。 */
function withoutFinished(scenes: readonly TimedScene[], now: number): readonly TimedScene[] {
  const current = currentIndex(scenes, now)
  // 前の帯が上へ動きながら消えている間は、その帯の場面も残す（`bandsAt`）。
  let keep = current
  for (let previous = scenes[keep - 1]; previous?.act !== undefined && isBandAct(previous.act) && previous.startsAt + previous.durationMs + BAND_MS.push > now; previous = scenes[keep - 1]) keep -= 1
  return keep <= 0 ? scenes : scenes.slice(keep)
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
  /** 先の見出しの下に場所だけを空けておく、まだ表示していない後の見出しか。先の見出しの位置を動かさないために置く。 */
  readonly pending: boolean
  /** 表示し始めてから消えるまでの長さ。 */
  readonly lifetime: number
}

/**
 * 表示している効果の帯・結果の帯 1 本（仕様書の「効果の帯と結果の帯」）。時刻は、どれも時計の時刻である。位置と動きは、
 * 描くたびに `band-motion.ts` が計算する。
 */
export interface ShownBand {
  /** 場面ごとに別の値。 */
  readonly key: string
  readonly band: EffectBand
  /** 表示し始めた時刻。 */
  readonly from: number
  /** 消え始める時刻。 */
  readonly leavesAt: number
  /** 前の帯を押し上げて、下から入るか。最初の帯は、その場でフェードで入る。 */
  readonly pushesIn: boolean
  /** 次の帯に押し上げられて消えるか。最後の帯は、動かずにフェードで消える。 */
  readonly pushedOut: boolean
}

/** 表示しているカットイン 1 つ。 */
export interface ShownCutIn {
  readonly key: string
  readonly view: CutInView
}

/** ある時刻に表示するもの。 */
export interface AnimationFrame {
  /**
   * 表示する盤面。まだ盤面が届いていなければ `undefined`。回る順番を待っているカードは回る前の向きに、数え上げて
   * いるダメージは前の値にしてある。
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
  /** 効果の帯と結果の帯。前の帯が消えている間は、2 本になる。 */
  readonly bands: readonly ShownBand[]
  /** 今の場面の中の動き。無ければ `undefined`。 */
  readonly act: ShownAct | undefined
  /**
   * バトルのスクエアの拡大の進み具合。0 は拡大していない、1 は拡大した枠。表示している盤面にバトルが無ければ 0 である。
   * 画面の側で拡大をやめている時（「盤面を見る」・盤面を選ぶ選択）は、呼ぶ側がさらに掛け合わせる。
   */
  readonly battleZoom: number
  /**
   * バトルのスクエアを拡大した枠を置くか。拡大している間と、広がり始める場面の始めから真になる。枠が置かれている間は、
   * 枠の中のカードがカードの詳細・キーボード・読み上げを受け持つ（`battle-stage.tsx`）。
   */
  readonly battleStaged: boolean
  /**
   * 表示している場面が、途中の盤面を省略した古いサーバの盤面か（`Scene` の `unstaged`）。真なら、バトル中でも拡大した枠を
   * 置かず、手を選ぶ時の見え方もこれまでどおりにする。
   */
  readonly battleUnstaged: boolean
  /** 動いている盤面のカードと、スマッシュ判定で表向きに置いてあるカード。 */
  readonly actedCards: ReadonlyMap<TrackingId, ActedCard>
  /** 動きの途中のプレイヤーの枠。 */
  readonly playerEffects: ReadonlyMap<Player, PlayerEffect>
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
      bands: [],
      act: undefined,
      battleZoom: 0,
      battleStaged: false,
      battleUnstaged: false,
      actedCards: new Map(),
      playerEffects: new Map(),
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
        isShownHeading(scene.headings, at, elapsed)
          ? [
              {
                key: `${scene.serial}:${at}`,
                text: heading.text,
                follows: heading.follows,
                shownFor: elapsed - heading.from,
                pending: elapsed < heading.from,
                lifetime: heading.until - heading.from,
              },
            ]
          : [],
      )
    : []
  const cutIns: ShownCutIn[] = playing ? scene.cutIns.map((view, at) => ({ key: `${scene.serial}:${at}`, view })) : []
  const turning = turningAt(timeline, scene, now, options)
  const drawing = shownDrawsAt(timeline.draws, scene, now, options.reducedMotion ?? false)

  const reducedMotion = options.reducedMotion ?? false
  const act = playing ? scene.act : undefined
  const state = act === undefined ? undefined : actStateAt(act, elapsed, reducedMotion)
  const unswitched = act !== undefined && elapsed < boardSwitchesAt(act, reducedMotion)
  const before = scene.before ?? scene.board
  // 手順の帯とステップの一覧は、場面の始めからそのステップにする。自動で優先権を放棄して、バトル終了ステップの後に
  // ルールの捨札まで続けて進んだ時は、途中の盤面が無く、場面の盤面が前のステップのままのためである。
  const switched = !unswitched
    ? act?.kind === 'バトルのステップ'
      ? withBattleStep(scene.board, act.step)
      : scene.board
    : act?.kind === 'バトルダメージ'
      ? withBattleStep(before, act.step)
      : before
  // 捨札へ動いている間は、着いたユニットから捨札に置く。
  const falling = act?.kind === '捨札へ動く' ? act : act?.kind === '結果の帯' && act.result.kind === '捨札へ' ? act.result : undefined
  const arrived = falling !== undefined ? fallenBoardAt(falling, elapsed, reducedMotion, scene.before ?? scene.board, scene.board) : switched
  const burn = act?.kind === '結果の帯' ? burnStateAt(act, elapsed, reducedMotion) : undefined
  const damage = state?.damage ?? (burn?.hidden === true ? { player: burn.player, value: burn.from } : undefined)
  const counted = state?.counting === undefined ? arrived : withStatsBefore(arrived, state.counting)
  const damaged = damage === undefined ? counted : withDamage(counted, damage.player, damage.value)
  const actedCards = new Map<TrackingId, ActedCard>(placedCardsOf(arrived).map((id) => [id, '置いた']))
  if (state?.moving !== undefined) actedCards.set(state.moving, '動いている')
  for (const [id, falling] of state?.falling ?? []) actedCards.set(id, falling)
  for (const [id, parts] of countingParts(state?.counting ?? [])) actedCards.set(id, parts)
  const bands = bandsAt(scenes, index, now, reducedMotion)
  const playerEffect = state?.player ?? (burn === undefined ? undefined : { player: burn.player, effect: { glow: burn.glow ? 'ダメージ' as const : undefined, number: burn.hidden ? '隠す' as const : undefined } })

  // 次に変化する時刻: この場面の中で見出しが出入りする時刻、この場面の終わり、次の場面の始まり、カードの向きが
  // 変化する時刻、引いたカードが動き始める・着く・光り終わる時刻、場面の中の動きで要素が出入りする時刻のうち、最も早いもの。
  const ahead = [
    ...scene.headings.flatMap((heading) => [heading.from, heading.until]).map((at) => scene.startsAt + at),
    scene.startsAt + scene.durationMs,
    ...(scenes[index + 1] === undefined ? [] : [scenes[index + 1]!.startsAt]),
    ...turning.changesAt,
    ...drawing.changesAt,
    ...(scene.act === undefined ? [] : actChangesAt(scene.act, reducedMotion).map((at) => scene.startsAt + at)),
    ...bands.map(({ leavesAt, pushedOut }) => leavesAt + bandLeavingMs(pushedOut, reducedMotion)),
  ].filter((at) => at > now)
  const isLast = index === scenes.length - 1
  const battleZoom = battleZoomOf(scene, act, elapsed, reducedMotion)

  return {
    board: turning.waiting.size === 0 ? damaged : withOrientations(damaged, turning.waiting),
    arrivedBoard: arrived,
    rotations: turning.rotations,
    draws: drawing.draws,
    headings,
    cutIns,
    bands,
    act:
      act === undefined
        ? undefined
        : { key: `${scene.serial}`, act, startedAt: scene.startsAt, reducedMotion },
    battleZoom,
    battleStaged: battleZoom > 0 || act?.kind === '拡大に戻る' || (act?.kind === 'バトルの開始' && scene.aside !== true),
    battleUnstaged: scene.unstaged === true,
    actedCards,
    playerEffects: new Map(playerEffect === undefined ? [] : [[playerEffect.player, playerEffect.effect]]),
    // 回っているカードと引いたカードは条件に含めない。見出しのある場面の分は場面の中で終わり、それ以外は操作を
    // 待たせない。
    caughtUp: isLast && !playing && elapsed >= 0,
    nextChangeAt: ahead.length === 0 ? undefined : Math.min(...ahead),
  }
}

/** 効果の帯・結果の帯の場面か。 */
const isBandAct = (act: SceneAct): boolean => act.kind === '効果の帯' || act.kind === '結果の帯'


/**
 * 表示している効果の帯・結果の帯（仕様書の「効果の帯と結果の帯」）。帯は、その場面の始めから、次の帯に押し上げられて
 * 消えるか、動かずに消えるまで表示する。次の帯が、前の帯の場面が終わるのと同時に始まる時だけ、押し上げる。選択を
 * 待った後の帯は、続けて見せないので、その場でフェードで入る。
 */
function bandsAt(scenes: readonly TimedScene[], index: number, now: number, reducedMotion: boolean): readonly ShownBand[] {
  const contiguous = (first: TimedScene | undefined, second: TimedScene | undefined): boolean =>
    first?.act !== undefined && second?.act !== undefined && isBandAct(first.act) && isBandAct(second.act) && first.startsAt + first.durationMs === second.startsAt
  const bands: ShownBand[] = []
  for (let at = Math.max(0, index - 2); at <= index; at += 1) {
    const scene = scenes[at]!
    if (scene.act === undefined || (scene.act.kind !== '効果の帯' && scene.act.kind !== '結果の帯')) continue
    const leavesAt = scene.startsAt + scene.durationMs
    const pushedOut = contiguous(scene, scenes[at + 1])
    if (now < scene.startsAt || now >= leavesAt + bandLeavingMs(pushedOut, reducedMotion)) continue
    bands.push({ key: `${scene.serial}`, band: scene.act.band, from: scene.startsAt, leavesAt, pushesIn: contiguous(scenes[at - 1], scene), pushedOut })
  }
  return bands
}

/** 数え上げている BP・SP を、カードごとの状態にする。 */
function countingParts(changes: readonly StatChange[]): ReadonlyMap<TrackingId, ActedCard> {
  const parts = new Map<TrackingId, Set<'bp' | 'sp'>>()
  for (const { trackingId, part } of changes) {
    if (trackingId === undefined) continue
    parts.set(trackingId, new Set([...(parts.get(trackingId) ?? []), part]))
  }
  return new Map([...parts].map(([id, each]) => [id, each.size === 2 ? 'BPとSPを数えている' : each.has('bp') ? 'BPを数えている' : 'SPを数えている']))
}

/**
 * バトルのスクエアの拡大の進み具合（仕様書の「バトル」）。広がる・戻る動きの場面ではその途中の値で、それ以外は、
 * 場面の盤面でバトルを進めていれば拡大し、そうでなければ拡大しない。拡大をやめて見せる場面（`aside`）と、
 * バトルに戻る前のスマッシュ判定の終了の場面は、拡大しない。
 */
function battleZoomOf(scene: Scene, act: SceneAct | undefined, elapsed: number, reducedMotion: boolean): number {
  if (scene.unstaged === true) return 0
  const moving = act === undefined || !isBattleAct(act) ? undefined : zoomOf(act, elapsed, reducedMotion)
  if (moving !== undefined && (scene.aside !== true || act?.kind === '拡大に戻る')) return moving
  if (scene.aside === true || act?.kind === '判定の終了') return 0
  // 盤面を切り替える前（判定の開始の回復の前など）も、場面の盤面で決定する。判定の開始と一緒に拡大へ戻らないためである。
  return isInBattle(scene.board) ? 1 : 0
}

/**
 * `elapsed` の時刻に、見出しを置くか。後の見出し（`follows`）は、先の見出しを表示している間は、まだ表示しない時刻でも
 * 場所だけを空けておく。
 */
function isShownHeading(headings: readonly SceneHeading[], at: number, elapsed: number): boolean {
  const heading = headings[at]!
  const from = heading.follows ? (headings[at - 1]?.from ?? heading.from) : heading.from
  return from <= elapsed && elapsed < heading.until
}

/** ある時刻の、順番を待っているカードと、回っているカード。`changesAt` は、それが変化する時刻。 */
function turningAt(
  timeline: AnimationTimeline,
  scene: TimedScene,
  now: number,
  { reducedMotion = false, zonesAsCounts = false }: TurningOptions,
): { readonly waiting: ReadonlyMap<TrackingId, Orientation>; readonly rotations: ReadonlyMap<TrackingId, CardRotation>; readonly changesAt: readonly number[] } {
  const waiting = new Map<TrackingId, Orientation>()
  const rotations = new Map<TrackingId, CardRotation>()
  const changesAt: number[] = []
  for (const rotation of timeline.rotations) {
    const { card, scene: begunIn, startsAt, switchesAt, endsAtScene } = rotation
    if (begunIn > scene.serial || (endsAtScene !== undefined && endsAtScene <= scene.serial)) continue
    const atOnce = reducedMotion || (zonesAsCounts && isCountedOnPhone(rotation))
    const from = atOnce ? switchesAt : startsAt
    if (now < from) {
      waiting.set(card, rotation.orientation === 'リリース' ? 'フリーズ' : 'リリース')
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

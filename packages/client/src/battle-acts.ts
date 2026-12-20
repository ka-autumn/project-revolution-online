import type { BattleStep, CardId, Player, TrackingId, WireCardInstance, WireLoggedEvent, WirePerspective } from '@revolution/engine'

/*
 * バトルの演出の、場面の割り方と時刻の計算（ADR-0080・ADR-0081、対戦画面の仕様書の「バトル」と「捨札に置かれる
 * ユニット」）。`phase-acts.ts` のスマッシュと判定の動きと同じく、純粋な関数だけを置き、時計は持たない。
 *
 * 長さはどれも、仕様書の値である。検証環境で遊んでから調整するので、変更する時は `BATTLE_MS` と `FALL_MS` の
 * 値だけを変更すればよい。
 */

/** バトルの長さ（ミリ秒）。モックの `staged-mock.js` の `MS.battle` と同じ値にする。 */
export const BATTLE_MS = {
  /** スクエアの位置から広がる・戻る時間。 */
  zoom: 250,
  /** 第1バトルステップと、バトル終了ステップを表示する時間（広がる時間を含む）。 */
  step: 600,
  /** 何も起きないステップを表示する時間。 */
  quiet: 300,
  /** 下がってから、ぶつかるまでの時間。 */
  clash: 300,
  /** ダメージの数字を表示する時間。 */
  number: 800,
  /** 「バトルダメージなし」を表示する時間。 */
  none: 1000,
  /** 数字が消えてから（倒れたユニットが着いてから）、次へ進むまでの間。 */
  settle: 200,
} as const

/** 捨札に置かれるユニットの長さ（ミリ秒）。モックの `MS.fall` と同じ値にする。 */
export const FALL_MS = {
  /** 捨札へ動く時間。 */
  move: 500,
  /** 持ち主ごとに、次の 1 枚が動き始めるまでの間隔の上限。 */
  step: 120,
  /** 持ち主ごとの、最初の 1 枚から最後の 1 枚が動き始めるまでの時間の上限。 */
  spread: 500,
  /** 動き始める前に、暗くしておく時間。 */
  dim: 300,
} as const

/** ぶつかる動きのうち、元の位置へ戻るまでの時間。ぶつかった後、少しだけ押し込んでから戻る。 */
export const CLASH_RETURN_MS = 120

/** バトルダメージ 1 つ（総合ルール 第3部 第13章 1・第15章 1）。 */
export interface BattleHit {
  /** ダメージを与えたユニットの支配者。拡大した枠の、どちら側のユニットが動くかを決定する。 */
  readonly by: Player
  readonly amount: number
}

/** 捨札へ動くユニット 1 枚。 */
export interface FallingCard {
  readonly card: WireCardInstance
  readonly trackingId: TrackingId | undefined
  /** 動き始めるまでの遅れ。持ち主ごと・同じスクエアどうしでずらす。 */
  readonly delay: number
}

/** バトルの場面の中で起こす動き。 */
export type BattleAct =
  /** バトルが始まり、スクエアを拡大する（総合ルール 第3部 第11章 1・第12章）。 */
  | { readonly kind: 'バトルの開始' }
  /** 何も起きないステップ（`long` は、バトル終了ステップのように長めに見せるもの）。 */
  | { readonly kind: 'バトルのステップ'; readonly step: BattleStep; readonly long: boolean }
  /** ダメージステップで、ユニットがぶつかってダメージを与える（同 第13章 1・第15章 1）。`falling` は、この後に倒れるユニット。 */
  | { readonly kind: 'バトルダメージ'; readonly step: BattleStep; readonly hits: readonly BattleHit[]; readonly falling: readonly TrackingId[] }
  /** ユニットがスクエアを離れていて、第2ダメージステップにダメージが発生しない（同 第15章 1）。 */
  | { readonly kind: 'バトルダメージなし' }
  /**
   * バトルダメージ・効果で倒れたユニットを、ルールで捨札に置く（同 第4部 第14章 2・4）。`zeroed` は、BP が 0 になって
   * 置かれるユニットで、動く前に「BP 0」を表示する。
   */
  | { readonly kind: '捨札へ動く'; readonly falls: readonly FallingCard[]; readonly zeroed?: readonly CardId[] | undefined }
  /** バトルが終わり、拡大をやめる（同 第3部 第16章 3・4）。 */
  | { readonly kind: 'バトルの終了' }
  /** バトルの途中で、拡大をやめて盤面全体を見せる（スマッシュ判定が始まる前）。 */
  | { readonly kind: '拡大をやめる' }
  /** 盤面全体を見せ終えて、拡大に戻る。 */
  | { readonly kind: '拡大に戻る' }

/**
 * バトルの動きの種類。`BattleAct` の種類を全部並べる（並べ漏らすと型の検査で落ちる）。拡大の進み具合を計算する側
 * （`animation-clock.ts`）と、動きを塗る側（`act-motion.ts`）が、同じ判定を使う。
 */
const BATTLE_ACT_KINDS: ReadonlySet<string> = new Set(
  Object.keys({
    バトルの開始: true,
    バトルのステップ: true,
    バトルダメージ: true,
    バトルダメージなし: true,
    捨札へ動く: true,
    バトルの終了: true,
    拡大をやめる: true,
    拡大に戻る: true,
  } satisfies Record<BattleAct['kind'], true>),
)

/** バトルの動きか。 */
export const isBattleAct = (act: { readonly kind: string }): act is BattleAct => BATTLE_ACT_KINDS.has(act.kind)

/** バトルの範囲の種類。`rangesOf` がログを割る時に使う。 */
export type BattleRangeKind = 'バトルの開始' | 'バトルのステップ' | 'バトルダメージ' | '捨札へ動く' | 'バトルの終了'

/**
 * ログの `at` 件目から始まるバトルの範囲。無ければ `undefined`。`eventAt` は、まだ範囲に割っていない所のできごとで、
 * `falls` は、ログの `at` 件目のルールの捨札を動かすか（`fallingDiscardsOf`）である。
 */
export function battleRangeAt(
  event: WireLoggedEvent['event'],
  at: number,
  eventAt: (at: number) => WireLoggedEvent['event'] | undefined,
  falls: (at: number) => boolean,
): { readonly kind: BattleRangeKind; readonly from: number; readonly to: number } | undefined {
  switch (event.kind) {
    case 'バトルが始まった': {
      // 処理中のバトルが待機中になった行（総合ルール 第3部 第11章 2-1）も、新しいバトルの始まりと一緒に見せる。
      const from = eventAt(at - 1)?.kind === 'バトルが待機中になった' ? at - 1 : at
      const stepped = eventAt(at + 1)
      return { kind: 'バトルの開始', from, to: stepped?.kind === 'バトルのステップが変わった' ? at + 2 : at + 1 }
    }
    case 'バトルのステップが変わった': {
      // バトル終了ステップは、始めに勝敗を判定してログに積む（総合ルール 第3部 第16章 1）。間に途中の盤面が無いので、
      // 勝敗の行も同じ範囲に含め、範囲の盤面をバトル終了ステップの盤面にする。
      if (event.step === 'バトル終了ステップ') return { kind: 'バトルのステップ', from: at, to: eventAt(at + 1)?.kind === 'バトルの勝敗が決まった' ? at + 2 : at + 1 }
      let to = at + 1
      while (eventAt(to)?.kind === 'バトルダメージを与えた') to += 1
      return { kind: to > at + 1 ? 'バトルダメージ' : 'バトルのステップ', from: at, to }
    }
    case 'ルールで捨札に置かれた':
      return falls(at) ? { kind: '捨札へ動く', from: at, to: at + 1 } : undefined
    case 'バトルが終わった':
      return { kind: 'バトルの終了', from: at, to: eventAt(at + 1)?.kind === 'バトルが戻った' ? at + 2 : at + 1 }
    default:
      return undefined
  }
}

/**
 * ルールの捨札のうち、動かすもの。バトルダメージの直後のもの（総合ルール 第4部 第14章 4-6）と、バトル終了ステップで
 * 勝敗の決定の後に置いたもの（同 第3部 第16章 2-1・2-2）だけを動かす。効果の後のものは、効果の帯と一緒に動かすまで、
 * 一瞬で切り替える。
 *
 * バトル終了ステップのものは、ログからは見分けられない。間に能力の解決を挟んでも、優先権の放棄はログに積まれないためで
 * ある。そこで、捨札に置いた時点の盤面と、その次の盤面とで、同じバトル（始まった時のログの件数で見分ける）を比べる。
 * エンジンは、捨札に置いた時点の盤面を書き留めてから、バトルの終わりの処理を済ませた（`endOfBattleTriggered`）ことにする。
 * 捨札に置いた時点ではバトル終了ステップで、まだ済ませておらず、次の盤面では済ませている（か、バトルが終わっている）なら、
 * バトル終了ステップのものである。
 *
 * `boards` は、届いたメッセージの途中の盤面と最後の盤面を、ログの件数の順に並べたもので、`latest` が最後の盤面である。
 * ログの件数が最後の盤面と同じ途中の盤面は届かない（ADR-0081）ので、捨札の行が最後の行なら、最後の盤面だけで判定する。
 */
export function fallingDiscardsOf(log: readonly WireLoggedEvent[], boards: readonly WirePerspective[], latest: WirePerspective): (at: number) => boolean {
  return (at) => {
    if (log[at - 1]?.event.kind === 'バトルダメージを与えた') return true
    const placed = boards.find((board) => board !== latest && board.log.length === at + 1)
    if (placed === undefined) {
      const battle = latest.log.length === at + 1 ? latest.battles.at(-1) : undefined
      return battle?.step === 'バトル終了ステップ' && battle.endOfBattleTriggered
    }
    const battle = placed.battles.at(-1)
    if (battle?.step !== 'バトル終了ステップ' || battle.endOfBattleTriggered) return false
    const next = boards.find((board) => board === latest || board.log.length > at + 1) ?? latest
    const continued = next.battles.find(({ startedAt }) => startedAt === battle.startedAt)
    return continued === undefined || continued.endOfBattleTriggered
  }
}

/**
 * 範囲の動き。`before` はその前に表示している盤面、`board` は範囲を済ませた盤面で、`preceding` と `following` は、
 * 範囲の直前と直後のできごとである。
 */
export function battleActOf(
  kind: BattleRangeKind,
  events: readonly WireLoggedEvent['event'][],
  { preceding, following }: { readonly preceding: WireLoggedEvent['event'] | undefined; readonly following: WireLoggedEvent['event'] | undefined },
  before: WirePerspective,
  board: WirePerspective,
): BattleAct | undefined {
  switch (kind) {
    case 'バトルの開始':
      return { kind: 'バトルの開始' }
    case 'バトルの終了':
      return { kind: 'バトルの終了' }
    case 'バトルのステップ': {
      const stepped = events[0]
      if (stepped?.kind !== 'バトルのステップが変わった') return undefined
      const { step } = stepped
      // バトルを発生させたユニットの一方がスクエアを離れていると、第2ダメージステップにダメージは発生しない
      // （総合ルール 第3部 第15章 1）。両方いて与えるユニットがいない時（両方が「元気」で与え終えている）は、何も表示しない。
      if (step === '第２ダメージステップ' && !bothRemain(board)) return { kind: 'バトルダメージなし' }
      return { kind: 'バトルのステップ', step, long: step === 'バトル終了ステップ' }
    }
    case 'バトルダメージ': {
      const [stepped, ...dealt] = events
      if (stepped?.kind !== 'バトルのステップが変わった') return undefined
      const hits = dealt.flatMap((event) => {
        if (event.kind !== 'バトルダメージを与えた' || event.from === undefined) return []
        const unit = unitOf(before, event.from) ?? unitOf(board, event.from)
        return unit === undefined ? [] : [{ by: unit.controller, amount: event.amount }]
      })
      if (hits.length === 0) return undefined
      const falling = following?.kind === 'ルールで捨札に置かれた' ? fallingIn(board, following.cards) : []
      return { kind: 'バトルダメージ', step: stepped.step, hits, falling: falling.flatMap(({ trackingId }) => (trackingId === undefined ? [] : [trackingId])) }
    }
    case '捨札へ動く': {
      const discarded = events[0]
      if (discarded?.kind !== 'ルールで捨札に置かれた') return undefined
      const falls = fallingIn(before, discarded.cards)
      if (falls.length === 0) return undefined
      // バトル終了ステップで置く時は、数字を表示しないので、場面の始めから暗くして、その後に動かす。範囲に割る時に、
      // 動かすのはバトルダメージの直後とバトル終了ステップのものだけにしてある（`fallingDiscardsOf`）。前の盤面の
      // ステップでは見分けない。自動で優先権を放棄した時は、前の盤面がダメージステップのものになるためである。
      const lead = preceding?.kind === 'バトルダメージを与えた' ? 0 : FALL_MS.dim
      return { kind: '捨札へ動く', falls: fallDelays(before, falls).map((fall) => ({ ...fall, delay: fall.delay + lead })) }
    }
  }
}

/** バトルを発生させた 2 体が、まだバトルのスクエアにいるか。 */
function bothRemain(board: WirePerspective): boolean {
  const battle = board.battles.at(-1)
  if (battle === undefined) return false
  const here = board.squares[battle.square.row * 3 + battle.square.column] ?? []
  return [battle.attacker, battle.attacked].every((id) => here.some((card) => card.id === id))
}

/** スクエアにいる、そのユニット。 */
function unitOf(board: WirePerspective, id: CardId): WireCardInstance | undefined {
  return board.squares.flat().find((card) => card.id === id)
}

/** スクエアにいるユニットのうち、捨札に置かれるもの。盤面の並び順（スクエアの順、その中の並び順）にする。 */
function fallingIn(board: WirePerspective, ids: readonly CardId[]): readonly { readonly card: WireCardInstance; readonly trackingId: TrackingId | undefined }[] {
  return board.squares.flat().filter((card) => ids.includes(card.id)).map((card) => ({ card, trackingId: card.trackingId }))
}

/**
 * 動き始めの遅れ（仕様書の「捨札に置かれるユニット」）。持ち主ごとに、盤面の並び順で `FALL_MS.step` ずつずらし、
 * ずれの合計は `FALL_MS.spread` までにする。同じスクエアから動く 2 枚は、持ち主が違っても、必ずずらす。
 */
export function fallDelays(board: WirePerspective, falls: readonly { readonly card: WireCardInstance; readonly trackingId: TrackingId | undefined }[]): readonly FallingCard[] {
  const counted = new Map<Player, number>()
  const squareOf = (card: WireCardInstance): number => board.squares.findIndex((square) => square.some((each) => each.id === card.id))
  const placed: FallingCard[] = []
  for (const fall of falls) {
    const owner = fall.card.owner
    const size = falls.filter((each) => each.card.owner === owner).length
    const index = counted.get(owner) ?? 0
    counted.set(owner, index + 1)
    const own = Math.min(FALL_MS.step, FALL_MS.spread / Math.max(size - 1, 1)) * index
    const beside = placed.find((each) => squareOf(each.card) === squareOf(fall.card))
    const delay = beside !== undefined && Math.abs(beside.delay - own) < FALL_MS.step / 2 ? beside.delay + FALL_MS.step / 2 : own
    placed.push({ ...fall, delay })
  }
  return placed
}

/** 最後の 1 枚が着くまでの時間。 */
const fallEndsAt = (falls: readonly FallingCard[]): number => Math.max(0, ...falls.map(({ delay }) => delay)) + FALL_MS.move

/** 動きの長さ。動きを減らす設定でも、長さは変更しない。 */
export function battleDurationOf(act: BattleAct): number {
  switch (act.kind) {
    case 'バトルの開始':
      return BATTLE_MS.step
    case 'バトルのステップ':
      return act.long ? BATTLE_MS.step : BATTLE_MS.quiet
    case 'バトルダメージ':
      return BATTLE_MS.clash + BATTLE_MS.number + (act.falling.length === 0 ? BATTLE_MS.settle : 0)
    case 'バトルダメージなし':
      return BATTLE_MS.none
    case '捨札へ動く':
      return fallEndsAt(act.falls) + BATTLE_MS.settle
    case 'バトルの終了':
    case '拡大をやめる':
    case '拡大に戻る':
      return BATTLE_MS.zoom
  }
}

/** 数字を表示し始める時刻。動きを減らす設定では、ぶつからずに、すぐ表示する（消える時刻は変更しない）。 */
export const clashOf = (reducedMotion: boolean): number => (reducedMotion ? 0 : BATTLE_MS.clash)

/** 次の盤面へ切り替える時刻。それまでは、前の盤面を表示する。 */
export function battleSwitchesAt(act: BattleAct, reducedMotion: boolean): number {
  switch (act.kind) {
    case 'バトルダメージ':
      // 数字と一緒に、カードのダメージの表示を変更する。
      return clashOf(reducedMotion)
    case 'バトルの終了':
      // 縮み終わるまで、バトルのある盤面を表示する。
      return BATTLE_MS.zoom
    case '捨札へ動く':
      // 1 枚ずつ着いた時に切り替えるので、場面の中では前の盤面を元にする（`fallenBoardAt`）。
      return Number.POSITIVE_INFINITY
    default:
      return 0
  }
}

/**
 * 拡大の進み具合（0 は盤面のスクエアの大きさ、1 は拡大した枠）。場面の中の動きで決まる時だけ値を返し、そうでなければ
 * `undefined`（盤面のバトルから決定する）。動きを減らす設定では、広がる・戻る動きを無くす。
 */
export function zoomOf(act: BattleAct | undefined, elapsed: number, reducedMotion: boolean): number | undefined {
  const growing = reducedMotion ? 1 : Math.min(1, Math.max(0, elapsed / BATTLE_MS.zoom))
  switch (act?.kind) {
    case 'バトルの開始':
    case '拡大に戻る':
      return growing
    case 'バトルの終了':
    case '拡大をやめる':
      return 1 - growing
    default:
      return undefined
  }
}

/** 動きの途中で、要素の出入りか、盤面の切り替えが起きる時刻。 */
export function battleChangesAt(act: BattleAct, reducedMotion: boolean): readonly number[] {
  switch (act.kind) {
    case 'バトルダメージ':
      return [clashOf(reducedMotion), BATTLE_MS.clash + BATTLE_MS.number - FALL_MS.dim, BATTLE_MS.clash + BATTLE_MS.number]
    case 'バトルダメージなし':
      // 止めて表示し始める時刻と、消え始める時刻。止まっている間は塗り直さない（`battleMovingSpansOf`）。
      return [NONE_SHOWN_MS, NONE_FADES_MS]
    case '捨札へ動く':
      return [
        ...(act.zeroed === undefined || act.zeroed.length === 0 ? [] : [BATTLE_MS.number, Math.min(...act.falls.map(({ delay }) => delay)) - FALL_MS.dim]),
        ...act.falls.flatMap(({ delay }) => [delay, delay + (reducedMotion ? 0 : FALL_MS.move)]),
      ]
    case 'バトルの終了':
      return [BATTLE_MS.zoom]
    default:
      return []
  }
}

/** 動く要素がある時間（`from` 以上 `until` 未満）。 */
export interface MovingSpan {
  readonly from: number
  readonly until: number
}

/** 「バトルダメージなし」が表示され終わる時刻と、消え始める時刻。この間は止めて表示する。 */
const NONE_SHOWN_MS = BATTLE_MS.none * 0.15
const NONE_FADES_MS = BATTLE_MS.none * 0.85

/**
 * 動く要素がある時間。この間だけ、毎フレーム塗り直す。止まっている間は、次に動き始める時刻（`battleChangesAt`）の
 * 描き直しで再開する。広がる・戻る動きは、拡大した枠（`battle-motion.ts`）が自分で塗るので、ここには含めない。
 */
export function battleMovingSpansOf(act: BattleAct, reducedMotion: boolean): readonly MovingSpan[] {
  switch (act.kind) {
    case 'バトルダメージ':
      return [{ from: 0, until: BATTLE_MS.clash + BATTLE_MS.number }]
    case 'バトルダメージなし':
      return [
        { from: 0, until: NONE_SHOWN_MS },
        { from: NONE_FADES_MS, until: BATTLE_MS.none },
      ]
    case '捨札へ動く':
      // バトル終了ステップで置く時は、暗くしている間は動かない。「BP 0」は、表示している間に大きさが変化する。
      return [
        ...(act.zeroed === undefined || act.zeroed.length === 0 ? [] : [{ from: 0, until: BATTLE_MS.number }]),
        ...(reducedMotion ? [] : [{ from: Math.min(...act.falls.map(({ delay }) => delay)), until: fallEndsAt(act.falls) }]),
      ]
    case 'バトルの開始':
    case 'バトルの終了':
    case '拡大をやめる':
    case '拡大に戻る':
    case 'バトルのステップ':
      return []
  }
}

/** 動きの途中の、倒れるユニットの状態。`倒れる` は暗くしてその場にいるもの、`動いている` は別の要素で動かしているもの。 */
export type FallingState = '倒れる' | '動いている'

/** ある時刻の、倒れるユニットの状態。着いたユニットは含めない。 */
export function fallingStatesAt(act: BattleAct, elapsed: number, reducedMotion: boolean): ReadonlyMap<TrackingId, FallingState> {
  const states = new Map<TrackingId, FallingState>()
  if (act.kind === 'バトルダメージ') {
    if (elapsed >= BATTLE_MS.clash + BATTLE_MS.number - FALL_MS.dim) for (const id of act.falling) states.set(id, '倒れる')
    return states
  }
  if (act.kind !== '捨札へ動く') return states
  // 暗くするのは、最初の 1 枚が動き始める `FALL_MS.dim` 前から。「BP 0」を表示している間は、まだ暗くしない。
  const dimsAt = Math.min(...act.falls.map(({ delay }) => delay)) - FALL_MS.dim
  for (const { trackingId, delay } of act.falls) {
    if (trackingId === undefined || elapsed < dimsAt || elapsed >= delay + (reducedMotion ? 0 : FALL_MS.move)) continue
    states.set(trackingId, elapsed >= delay && !reducedMotion ? '動いている' : '倒れる')
  }
  return states
}

/**
 * 捨札へ動いている途中の盤面。`before` は捨札に置く前の盤面、`board` は置いた後の盤面である。着いたユニットだけを
 * 捨札に置き、まだ着いていないユニットは、元のスクエアに残す。捨札の枚数は、着いた時に変化する。操作ログは、最後の
 * 1 枚が着くまで前の盤面のものにする。まだ見せていない結果を、ログで先に読めないようにするためである。
 */
export function fallenBoardAt(act: { readonly falls: readonly FallingCard[] }, elapsed: number, reducedMotion: boolean, before: WirePerspective, board: WirePerspective): WirePerspective {
  const pending = new Set(act.falls.filter(({ delay }) => elapsed < delay + (reducedMotion ? 0 : FALL_MS.move)).map(({ card }) => card.id))
  if (pending.size === 0) return board

  // まだ着いていないユニットは、前の盤面の並び順のまま、元のスクエアに残す。
  const squares = board.squares.map((cards, at) => {
    const kept = (before.squares[at] ?? []).flatMap((card) => (pending.has(card.id) ? [card] : cards.filter((each) => each.id === card.id)))
    return [...kept, ...cards.filter((card) => !kept.some((each) => each.id === card.id))]
  })
  const zones = Object.fromEntries(
    Object.entries(board.zones).map(([player, zones]) => [
      player,
      { ...zones, 捨札: zones.捨札.filter((card) => card.kind !== '見えている' || !pending.has(card.instance.id)) },
    ]),
  ) as unknown as WirePerspective['zones']

  return { ...board, squares, zones, log: before.log }
}

/** 手順の帯と一覧に表示する、ステップの名前（「第1バトルステップ」）。ルールの全角の数字を、画面のほかの所と同じく半角にする。 */
export const battleStepLabel = (step: BattleStep): string => step.replace(/[０-９]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) - 0xfee0))

/**
 * ステップだけを `step` に進めた盤面。ダメージステップでは、ぶつかるまで前の盤面（ダメージの前）を表示するが、手順の帯と
 * ステップの一覧は、場面の始めからそのステップにする。
 */
export function withBattleStep(board: WirePerspective, step: BattleStep): WirePerspective {
  const battle = board.battles.at(-1)
  return battle === undefined || battle.step === step ? board : { ...board, battles: [...board.battles.slice(0, -1), { ...battle, step }] }
}

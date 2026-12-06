import { render } from 'preact'
import type { ComponentChild } from 'preact'

import { BATTLE_SPACE, PLAYER_ZONES } from '@revolution/engine'
import type {
  DuelEvent,
  LoggedEvent,
  Player,
  PlayerZone,
  WireCardInstance,
  WirePerspective,
  WireStrategyFace,
  WireUnitFace,
  WireVisibleCard,
} from '@revolution/engine'

/**
 * テストで盤面を組み立てる道具。
 *
 * クライアントが受け取るのは通信に載った盤面（`WirePerspective`）だけで、エンジンを動かして
 * 作ることはできない（ADR-0010）。**手で組み立てるしかない**ので、空の盤面と、そこに 1 枚
 * 置くところをここにまとめている。
 */

/** カードが 1 枚も無い、ひとりぶんのゾーン。 */
function emptyZones(): Readonly<Record<PlayerZone, readonly WireVisibleCard[]>> {
  return Object.fromEntries(
    PLAYER_ZONES.map((zone): readonly [PlayerZone, readonly WireVisibleCard[]] => [zone, []]),
  ) as Record<PlayerZone, readonly WireVisibleCard[]>
}

/** カードが 1 枚も無い盤面。ここに置きたいものだけを足していく。 */
export function emptyBoard(viewer: Player): WirePerspective {
  return {
    viewer,
    squares: BATTLE_SPACE.map(() => []),
    effective: [],
    effectiveKeywords: [],
    zones: { 先攻: emptyZones(), 後攻: emptyZones() },
    damage: { 先攻: 0, 後攻: 0 },
    turn: {
      number: 1,
      active: '先攻',
      phase: 'メインフェイズ',
      priority: '先攻',
      passedBy: undefined,
      endOfTurnTriggered: false,
      energyPlaced: false,
    },
    bank: [],
    resolveZone: [],
    triggered: [],
    createdAbilities: [],
    playedIntoCenter: [],
    trapConditionsMet: [],
    courageConditionsMet: [],
    battles: [],
    smashJudgments: [],
    result: undefined,
    log: [],
    namedInLog: [],
  }
}

/** 表記だけを差し替えたユニット。ＢＰとＳＰ以外は使う側で気にしなくてよい。 */
export function unitFace(name: string, values: Partial<WireUnitFace> = {}): WireUnitFace {
  return {
    type: 'ユニット',
    name,
    level: 1,
    colors: ['赤'],
    stars: 0,
    reverseStars: 0,
    attributes: [],
    keywords: [],
    text: [],
    bp: 1000,
    sp: 1000,
    moveIcon: ['上'],
    ...values,
  }
}

/** 表記だけを差し替えたストラテジー。種別以外は使う側で気にしなくてよい。 */
export function strategyFace(name: string, type: WireStrategyFace['type'] = 'ストラテジー'): WireStrategyFace {
  return { type, name, level: 1, colors: ['赤'], stars: 0, reverseStars: 0, attributes: [], keywords: [], text: [] }
}

/** 盤面に置く 1 枚。 */
export function instance(id: string, owner: Player, values: Partial<WireCardInstance> = {}): WireCardInstance {
  return {
    id,
    card: unitFace(`テスト・${id}`),
    owner,
    controller: owner,
    orientation: 'リリース',
    damage: 0,
    ...values,
  }
}

/**
 * できごとの並びを、どの手順の中でもないものとしてログの形にする（#133）。
 *
 * 通信に載るログは、できごとと「どの手順の中で起きたか」の組である（`log.ts` の
 * `LoggedEvent`）。**字下げを見ないテストは `during` に用が無い**ので、ここでまとめて空に
 * しておく。手順の中を組みたいテストは、自分で `during` を書く。
 */
export function logged(events: readonly DuelEvent[]): readonly LoggedEvent[] {
  return events.map((event) => ({ event, during: [] }))
}

/** そのプレイヤーのそのゾーンを差し替える。 */
export function withZone(
  board: WirePerspective,
  owner: Player,
  zone: PlayerZone,
  cards: readonly WireVisibleCard[],
): WirePerspective {
  return {
    ...board,
    zones: { ...board.zones, [owner]: { ...board.zones[owner], [zone]: cards } },
  }
}

/**
 * 部品を使い捨ての入れ物に描き、描けた要素を取り出して返す。入れ物の要素は DOM に残らない。
 * 部品の中身をそのまま確認したいテストが使う（ADR-0078）。
 *
 * 入れ物に `render(null, …)` は呼ばない。呼ぶと要素が消え、部品の後片付けが走るためである。
 * layout effect は `render` が返るまでに走るので、返す要素には、部品の中の副作用（絵とロゴの
 * 当て始め）まで済んでいる。
 */
export function renderDetachedElements<T extends Element = HTMLElement>(children: ComponentChild): T[] {
  const container = document.createElement('div')
  render(children, container)
  const elements = Array.from(container.children) as T[]
  for (const element of elements) element.remove()

  return elements
}

/** 要素を 1 つだけ描く部品を描いて、その要素を取り出す。 */
export function renderDetachedElement<T extends Element = HTMLElement>(children: ComponentChild): T {
  return renderDetachedElements<T>(children)[0]!
}

/** 日本語入力で変換を始め、変換中の文字を打ち込む（`compositionstart` と、変換中の `input`）。 */
export function composeText(node: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  node.focus()
  node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
  node.value = value
  node.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }))
}

/** 日本語入力の変換を確定する（`compositionend`）。確定した文字を `value` に入れてから届ける。 */
export function commitComposition(node: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  node.value = value
  node.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
}

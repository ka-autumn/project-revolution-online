import type {
  Ability,
  AbilityGrantingAbility,
  ActivatedAbility,
  AttributeAddingAbility,
  CourageAbility,
  ModifyingAbility,
  HopeAbility,
  MoveCostingAbility,
  MovePreventingAbility,
  MoveDirectionChangingAbility,
  NamedKeyword,
  PlanReplacingAbility,
} from './ability.js'
import type { MoveDirection, Square } from './board.js'
import type {
  AttackTrapEffect,
  DiscardTrapEffect,
  Effect,
  PlanTrapEffect,
  SmashTrapEffect,
  TrapEffect,
} from './effect.js'

/**
 * カードの色。レベルに含まれるエネルギー・シンボルの色と同じであり、カードの背景や枠の色
 * とは関係がない（総合ルール 第2部 第3章 2）。
 *
 * 総合ルール 第2部 第3章 4。
 */
export const COLORS = ['赤', '黒', '青', '白', '緑'] as const

export type Color = (typeof COLORS)[number]

/**
 * カードの種別。カードに書かれている分類であり、カードのデータの 1 つである
 * （総合ルール 第2部 第2章 2）。
 *
 * トラップゾーンにあるカードは種別がトラップでなくても「トラップ」と呼ばれる
 * （総合ルール 第2部 第21章 9-2）。種別と、そのカードがいまどう扱われているかは別。
 *
 * 総合ルール 第2部 第4章 2。
 */
export const CARD_TYPES = ['ユニット', 'ストラテジー', 'トラップ', '超必殺ストラテジー！'] as const

export type CardType = (typeof CARD_TYPES)[number]

/**
 * カードの属性（総合ルール 第2部 第13章）。
 *
 * 総合ルールは属性の一覧を定義していない。存在する属性を確認するにはカードリストを見る
 * （同 5）ことになっており、`Color` や `CardType` のように閉じた集合として持てない。
 * したがって綴りの揺れを engine 側では検出できない。
 */
export type Attribute = string

/**
 * カードのメーカーシンボル（総合ルール 第2部 第13章 1-1）。
 *
 * 属性と同じく、総合ルールは一覧を定義しておらず閉じた集合として持てない（同 5 は属性
 * についての規定だが、メーカーシンボルも属性に含まれる、同 1）。綴りの揺れは engine 側では
 * 検出できない。
 */
export type MakerSymbol = string

/**
 * 種別によらず、どのカードにも書かれていること（総合ルール 第2部 第2章 1）。
 *
 * ムーブアイコンはユニットだけが持つので、ここではなく `UnitCard` に持たせている。
 * トリガーアイコンも同じ理由で `TrapCard` に持たせている。「トラップ以外のカードも
 * トラップとしてプレイできる」（総合ルール 第2部 第20章 3-1）が、発動して解決する効果
 * （`TrapCard.effect`）を持てるのはトラップだけなので、トリガーアイコンが意味を持つ
 * 場面も無い。
 */
interface WrittenCard {
  readonly type: CardType
  readonly name: string
  /**
   * プレイするために満たす必要がある数値（総合ルール 第2部 第20章 1-2）。
   * レベルに含まれるエネルギー・シンボルの個数でもある。
   */
  readonly level: number
  /** 空なら無色（総合ルール 第2部 第3章 3）。 */
  readonly colors: readonly Color[]
  /**
   * カード名の左に書かれた ★ の個数。デッキに入れられる合計に上限がある
   * （総合ルール 第2部 第7章 2）。
   *
   * 数字が書かれたスターアイコンは、その数字分のスターを持つカードとして扱う（同 4）
   * ため、アイコンの個数ではなくスターの個数を持つ。
   */
  readonly stars: number
  /**
   * リバーススターアイコンの個数。1 個につきスターアイコンの上限が 1 個増える
   * （総合ルール 第2部 第7章 3）。
   *
   * リバーススターアイコンはスターアイコンではない（同 5）ため、`stars` とは別に持つ。
   */
  readonly reverseStars: number
  /**
   * カードに書かれている属性（総合ルール 第2部 第13章）。
   *
   * 属性にはメーカーシンボル・メディアシンボル・詳細属性の 3 種類が含まれる（同 1）が、
   * ここに持つのは詳細属性だけである。メーカーシンボルは `makerSymbols` に分けた。メーカー
   * シンボルを参照するテキストが出てきたためで、属性の欄に混ぜると、属性を数える・加える
   * 効果がメーカーシンボルまで巻き込む。メディアシンボルは参照する側がまだいないので持たない
   * （ムーブアイコン・トリガーアイコンと同じ考え方）。区別が要るテキストが出てきた時に分ける。
   *
   * 効果によって属性が加わることがある（同 4）ので、いま何の属性を持っているかは
   * ここだけでは決まらない。効果から見えるのは継続効果を適用した後のデータで、それを写すのは
   * `view.ts` である。
   */
  readonly attributes: readonly Attribute[]
  /**
   * ルールで数えるメーカーシンボル（総合ルール 第2部 第13章 1-1）。読み替えた後の記号で、
   * 略号（アルファベット）を半角で書く。メーカー名は書かない。
   *
   * 効果と常在型能力が見るのは、この欄にあるシンボルを含むかどうかだけである
   * （`hasMakerSymbol`）。あるシンボルを別のシンボルとして扱う決まり（同 1-1-1）は、開発者が
   * 確認した読みでは、ゲーム上のあらゆる場面での読み替えである（条文の字面がそこまで書いている
   * わけではない。ADR-0035）。読み替えはカードのデータを書く時に済ませ、読み替えられるシンボルが
   * 印刷されたカードは、欄に読み替えた先のシンボルを書く。テキストが参照するシンボルも、読み替えた
   * 後のもので判定する。engine は読み替えをせず、実在のメーカー名も 1 つも知らない
   * （ADR-0001・ADR-0002）。読み替える前の記号や全角の綴りを書いても、検出はされず、黙って
   * 数えられなくなる。値を複数入れられる形で、1 枚のカードが複数のシンボルを持つ可能性は閉じない。
   *
   * メーカーシンボルを加える・失わせる効果を持つカードは無いので、書かれた欄がそのまま
   * 継続効果を適用した後のデータでもある（総合ルールは属性一般の変更・追加を認めている。
   * 同 第13章 3・4）。そうした効果が出てきた時は、属性と同じ形にする。
   */
  readonly makerSymbols: readonly MakerSymbol[]
  readonly works: readonly string[]
  /** ルール上の記号と異なるカードだけ、印刷された記号を指定する。 */
  readonly printedMakerSymbols?: readonly MakerSymbol[]
  /** テキストが定義する能力（総合ルール 第2部 第10章 1）。改行ごとに別の能力になる（同 第4部 第1章 3）。 */
  readonly abilities: readonly Ability[]
  /**
   * カードに印刷されているテキスト（総合ルール 第2部 第10章）。#93
   *
   * エンジンはこれを読まない。ルールの判断に使う能力は関数として `abilities`（と
   * ストラテジー・トラップの `effect`）が持っており、こちらは画面に出すためだけのデータ
   * である。読まないものを持たせているのは、テキストもカードに印刷されている表記
   * （同 第2章 2）だからで、表記を engine が自分で書き出せる形にしておくのは他の項目と
   * 同じ扱いである（ADR-0010）。
   *
   * 改行ごとに別の能力になる（同 第4部 第1章 3）ので、1 本の文字列ではなく行の並びで持つ。
   * `abilities` との対応は持たせていない。ストラテジー・トラップの効果テキスト
   * （同 第2部 第10章 3-1・3-2）は `abilities` ではなく `effect` にあり、まだ実装していない
   * 行には対応する `Ability` がそもそも無い。行と `abilities` は数からして揃わず、並び順で
   * 対にすると別の行に結び付く。対応づけが要る場面（どの能力の選択かを見出しに出す、など）
   * が出てきた時に決める。
   */
  readonly text: readonly string[]
  /**
   * 運用の注記（ADR-0043）。カードに印刷されていない、このサービスでの扱いを知らせる行。
   *
   * エンジンはこれを読まない。`text` と同じく、画面に出すためだけのデータである。`text` に
   * 書き足さないのは、テキストはカードに印刷されている表記（総合ルール 第2部 第2章 2）で、
   * 原本のままにしておくためである。
   *
   * 印刷されたテキストと違う扱いをしている行があるカードだけが持つ。持たないカードは欄ごと
   * 書かない。空の並びにしないのは、通信の表記（`wire.ts`）に項目を載せるかどうかを、欄の
   * 有無だけで決めるためである。
   */
  readonly operationalNote?: readonly string[]
}

/** スクエアに置いて使うカード（総合ルール 第2部 第20章 1）。 */
export interface UnitCard extends WrittenCard {
  readonly type: 'ユニット'
  /** バトルで比較される数値（総合ルール 第2部 第14章 1）。 */
  readonly bp: number
  /** スマッシュ時に相手プレイヤーに与えるダメージの数値（総合ルール 第2部 第15章 1）。 */
  readonly sp: number
  /**
   * ムーブアイコンの向き（総合ルール 第2部 第11章）。空ならムーブアイコンを持たず、
   * このユニットは移動できない（同 第3部 第8章 2-5）。
   */
  readonly moveIcon: readonly MoveDirection[]
}

/** プレイして効果を解決した後、持ち主の捨札に置かれるカード（総合ルール 第2部 第20章 2）。 */
export interface StrategyCard extends WrittenCard {
  readonly type: 'ストラテジー' | '超必殺ストラテジー！'
  /**
   * 解決された時に発揮する効果（総合ルール 第2部 第10章 3-1）。
   *
   * `abilities` に入れていないのは、これが起動型・誘発型・常在型のどれでもない
   * （同 第4部 第1章 2）ためである。プレイされて解決される時に、テキストに書かれている
   * 順番の通りに指示に従う（同 第8章 2-2）のがこの効果にあたる。
   *
   * テキストが段落に分かれている場合は段落ごとに宣言と実行を行う（同 2-4）が、それが
   * 見えるのは両方のプレイヤーが同時に選択や行動をする時だけなので、1 つの効果にまとめて
   * 持つ。段落を分けて持つのは、その規定を実装する時でよい。
   */
  readonly effect: Effect
}

/**
 * 攻撃のトリガーアイコンの絞り込み。アイコンの一部として、軸と値の組で持つ（ADR-0039）。
 *
 * 軸は数え上げられるので、述語にはしない。軸が増える時は、値を 1 つ足す。色と属性は、
 * 判定する時に継続効果を適用した後のデータで確かめる（ADR-0036、`trap.ts` の `checkAttack`）。
 */
export type TriggerFilter =
  | { readonly axis: 'メーカーシンボル'; readonly value: MakerSymbol }
  | { readonly axis: '色'; readonly value: Color }
  | { readonly axis: '属性'; readonly value: Attribute }

/**
 * 侵入のトリガーアイコン。赤く塗られたスクエアの並び（総合ルール 第2部 第12章、第20章 3-6）。
 *
 * トラップゾーンに裏向きで置かれている間、相手のユニットがここに置かれることを
 * 「侵入される」と表現し、発動条件になる（同 3-6・3-8-a、`trap.ts`）。
 *
 * 印刷された図なので、ムーブアイコンの矢印の向き（`board.ts` の `squareInDirection`）と
 * 同じ理由で、支配者の手前を基準にした向きで持つ。盤面に固定した絶対のスクエアに変換
 * するには `squareFromView` を使う（`trap.ts` の `checkIntrusion` 参照）。
 *
 * 空なら、どのスクエアに置かれても満たされない（ADR-0039）。スクエアの指定が無い発動条件は、
 * 侵入ではなく攻撃・スマッシュの種類で表す。
 */
export interface IntrusionIcon {
  readonly kind: '侵入'
  readonly squares: readonly Square[]
}

/**
 * 攻撃のトリガーアイコン。絞り込みを 1 つ持てる。持たなければ絞り込まない（ADR-0039）。
 *
 * 印刷されたトリガーアイコンが、攻撃のアイコンと絞り込みを合わせて表している。
 */
export interface AttackIcon {
  readonly kind: '攻撃'
  readonly filter?: TriggerFilter
}

/** スマッシュのトリガーアイコン。追加の値を持たない（ADR-0039）。 */
export interface SmashIcon {
  readonly kind: 'スマッシュ'
}

/**
 * プランのトリガーアイコン。追加の値を持たない（ADR-0072）。
 *
 * 相手がプランの行動を行い、山札の 1 番上のユニットが表向きになった時に満たされる
 * （`trap.ts` の `checkPlan`）。絞り込みは持たない。
 */
export interface PlanIcon {
  readonly kind: 'プラン'
}

/**
 * 捨札のトリガーアイコン。追加の値を持たない（ADR-0072）。
 *
 * 支配者でないプレイヤーのターンに、支配者のユニットがスクエアから捨札に置かれた時に満たされる
 * （`trap.ts` の `checkDiscard`）。絞り込みは持たない。
 */
export interface DiscardIcon {
  readonly kind: '捨札'
}

/**
 * トラップの発動条件を表すトリガーアイコン。種類で分けた値で、1 枚のトラップが持つのは
 * どれか 1 つである（ADR-0039、ADR-0072）。
 *
 * 発動条件は種類ごとに判定する（`trap.ts` の `checkIntrusion`・`checkAttack`・`checkSmash`・
 * `checkPlan`・`checkDiscard`）。
 */
export type TriggerIcon = IntrusionIcon | AttackIcon | SmashIcon | PlanIcon | DiscardIcon

/** トラップゾーンに裏向きで置き、後から発動するカードの、種類によらない部分（総合ルール 第2部 第20章 3）。 */
interface TrapCardOf<Icon extends TriggerIcon, Effect> extends WrittenCard {
  readonly type: 'トラップ'
  /**
   * 発動条件になるトリガーアイコン（総合ルール 第2部 第12章）。種類は 1 つに決まる。
   *
   * トラップは必ずトリガーアイコンを 1 つ持つ。総合ルール 第2部 第20章 3-8-b の「スクエアが
   * 書かれていない」トリガーアイコンは、スクエアを持たない種類（攻撃・スマッシュ）のことで、
   * アイコンを持たないトラップの規定ではない。
   */
  readonly triggerIcon: Icon
  /**
   * 発動して解決された時に発揮する効果（総合ルール 第2部 第10章 3-2）。
   *
   * 《 》でくくられた発動条件のテキストはまだ持っていない。発動条件はトリガーアイコンで表す。
   *
   * 効果が受け取るきっかけの型は、アイコンの種類から決まる（ADR-0039）。発動条件を満たした
   * できごとの写しを、第 2 引数で受け取る（`effect.ts` の `TrapEffect`・`AttackTrapEffect`・
   * `SmashTrapEffect`）。「侵入してきた敵」「攻撃したユニット」「スマッシュしたユニット」は
   * そこからしか取れない。
   */
  readonly effect: Effect
}

/** 侵入のトラップ。効果は、侵入してきたユニットをきっかけから受け取る。 */
export type IntrusionTrapCard = TrapCardOf<IntrusionIcon, TrapEffect>

/** 攻撃のトラップ。効果は、攻撃したユニットと攻撃されたユニットをきっかけから受け取る。 */
export type AttackTrapCard = TrapCardOf<AttackIcon, AttackTrapEffect>

/** スマッシュのトラップ。効果は、スマッシュしたユニットをきっかけから受け取る。 */
export type SmashTrapCard = TrapCardOf<SmashIcon, SmashTrapEffect>

/** プランのトラップ。効果は、プランでめくれたユニットをきっかけから受け取る（ADR-0072）。 */
export type PlanTrapCard = TrapCardOf<PlanIcon, PlanTrapEffect>

/** 捨札のトラップ。効果は、捨札に置かれたユニットをきっかけから受け取る（ADR-0072）。 */
export type DiscardTrapCard = TrapCardOf<DiscardIcon, DiscardTrapEffect>

/** トラップゾーンに裏向きで置き、後から発動するカード（総合ルール 第2部 第20章 3）。 */
export type TrapCard = IntrusionTrapCard | AttackTrapCard | SmashTrapCard | PlanTrapCard | DiscardTrapCard

/**
 * 侵入のトラップか。入れ子の `triggerIcon.kind` を見ても、カードそのものの型は絞れない
 * ので、効果の型（`TrapEffect`）まで絞りたい側は、これで絞ってから読む。
 */
export function isIntrusionTrap(card: TrapCard): card is IntrusionTrapCard {
  return card.triggerIcon.kind === '侵入'
}

export type Card = UnitCard | StrategyCard | TrapCard

/**
 * ストラテジーとして扱われるカードかどうか。
 *
 * 超必殺ストラテジー！はストラテジーとして扱う（総合ルール 第2部 第4章 2-1）ため、
 * 種別を直接比べるかわりにこれを使う。
 */
export function isStrategy(card: Card): boolean {
  return card.type === 'ストラテジー' || card.type === '超必殺ストラテジー！'
}

/**
 * `define*` に渡す記述。省略した項目は「持っていない」ものとして埋める。
 *
 * エンジンのテストは実カードではなく架空のテストカードで書く（ADR-0002）。検証したい
 * ルールに関係のない項目まで毎回書かせないために、能力と色は省略できるようにしている。
 */
interface CardSpec {
  readonly name: string
  readonly level: number
  readonly colors?: readonly Color[]
  readonly abilities?: readonly Ability[]
  readonly stars?: number
  readonly reverseStars?: number
  /** 省略した場合は属性を持たない。 */
  readonly attributes?: readonly Attribute[]
  /** 省略した場合はメーカーシンボルを持たない。 */
  readonly makerSymbols?: readonly MakerSymbol[]
  readonly works?: readonly string[]
  readonly printedMakerSymbols?: readonly MakerSymbol[]
  /**
   * 省略した場合はテキストを持たない（#93）。
   *
   * エンジンのテストで使う架空のテストカード（ADR-0002）には要らない。engine はテキストを
   * 読まないので、書かなくてもルールの検証には何の影響も無い。
   */
  readonly text?: readonly string[]
  /** 省略した場合は運用の注記を持たない（ADR-0043）。持たないカードは、欄ごと持たない。 */
  readonly operationalNote?: readonly string[]
}

interface UnitSpec extends CardSpec {
  readonly bp: number
  readonly sp: number
  /** 省略した場合はムーブアイコンを持たない。 */
  readonly moveIcon?: readonly MoveDirection[]
}

interface StrategySpec extends CardSpec {
  readonly type?: 'ストラテジー' | '超必殺ストラテジー！'
  /** 省略した場合は、解決しても何も起こらない。 */
  readonly effect?: Effect
}

/** トラップはトリガーアイコンを必ず持つので、省略できない（ADR-0039）。 */
interface TrapSpecOf<Icon extends TriggerIcon, Effect> extends CardSpec {
  readonly triggerIcon: Icon
  /** 省略した場合は、発動して解決しても何も起こらない。 */
  readonly effect?: Effect
}

/** 解決しても何も起こらない効果。効果を書いていないカードに使う。 */
function* noEffect(): ReturnType<Effect> {}

function written<T extends CardType>(type: T, spec: CardSpec) {
  return {
    type,
    name: spec.name,
    level: spec.level,
    colors: spec.colors ?? [],
    abilities: spec.abilities ?? [],
    stars: spec.stars ?? 0,
    reverseStars: spec.reverseStars ?? 0,
    attributes: spec.attributes ?? [],
    makerSymbols: spec.makerSymbols ?? [],
    works: spec.works ?? [],
    ...(spec.printedMakerSymbols === undefined ? {} : { printedMakerSymbols: spec.printedMakerSymbols }),
    text: spec.text ?? [],
    // 空の並びは、持たないものとして扱う。欄の有無だけで、通信の表記に載せるかが決まるためである。
    ...(spec.operationalNote === undefined || spec.operationalNote.length === 0
      ? {}
      : { operationalNote: spec.operationalNote }),
  }
}

export function defineUnit(spec: UnitSpec): UnitCard {
  return { ...written('ユニット', spec), bp: spec.bp, sp: spec.sp, moveIcon: spec.moveIcon ?? [] }
}

export function defineStrategy(spec: StrategySpec): StrategyCard {
  return { ...written(spec.type ?? 'ストラテジー', spec), effect: spec.effect ?? noEffect }
}

/**
 * トラップを書く。効果の型は、トリガーアイコンの種類で決まる（ADR-0039）ので、種類ごとに
 * 書き分けた形を重ねている。効果の引数の型は、アイコンの種類から決まる。
 */
export function defineTrap(spec: TrapSpecOf<IntrusionIcon, TrapEffect>): IntrusionTrapCard
export function defineTrap(spec: TrapSpecOf<AttackIcon, AttackTrapEffect>): AttackTrapCard
export function defineTrap(spec: TrapSpecOf<SmashIcon, SmashTrapEffect>): SmashTrapCard
export function defineTrap(spec: TrapSpecOf<PlanIcon, PlanTrapEffect>): PlanTrapCard
export function defineTrap(spec: TrapSpecOf<DiscardIcon, DiscardTrapEffect>): DiscardTrapCard
export function defineTrap(
  spec: TrapSpecOf<TriggerIcon, TrapEffect | AttackTrapEffect | SmashTrapEffect | PlanTrapEffect | DiscardTrapEffect>,
): TrapCard {
  return { ...written('トラップ', spec), triggerIcon: spec.triggerIcon, effect: spec.effect ?? noEffect } as TrapCard
}

/**
 * そのカードが、そのメーカーシンボルを持つか（総合ルール 第2部 第13章 1-1）。
 *
 * メーカーシンボルの欄（読み替えた後の記号）に含まれるかどうかだけを見る。メーカーシンボルを
 * 加える・失わせる効果を持つカードは無いので、継続効果を適用した後のデータを通す必要が無い。
 * 別のシンボルへの読み替えはカードのデータの側で済んでいる前提で、ここでは行わない
 * （`makerSymbols`、ADR-0035）。
 */
export function hasMakerSymbol(card: Card, symbol: MakerSymbol): boolean {
  return card.makerSymbols.includes(symbol)
}

/**
 * そのカードがそのキーワード能力を持つか。
 *
 * 常在型のキーワード能力と、名前を持つ誘発型能力（「気合」「才気」。`TriggeredAbility.keyword`）を
 * 参照する。テキストに書かれた能力のうち、名前だけで参照できて内容を持たないのは常在型の定義のものである
 * （`ability.ts` の `DreamAbility`・`PepAbility`）。常在型能力には内容を持つもの（`ModifyingAbility`）
 * もあるので、名前を取得する前に名前を持つ側であることを確認する。「友情」はその例で、ＢＰを変更する
 * 常在型能力に名前を追加した形（`FriendshipAbility`）で持つ。
 *
 * 見るのは、渡されたカードの `abilities` だけである。盤面から来た写し（`DuelView` の
 * `allies`・`enemies`・`self` が返す、継続効果を適用した後の `card`）を渡す限り、与えられた能力も含めて正しく答える
 * （与えられた能力は写しの `abilities` に載る形で表す。`effect.ts` の `DuelView.hasKeyword`）。
 * カードの定義そのもの（`defineUnit` が返したもの）を渡すと、書かれた能力しか見ない。
 * 盤面にいるユニットのことは `DuelView.hasKeyword` で尋ねるとよい。
 */
export function hasKeyword(card: Card, keyword: NamedKeyword): boolean {
  return card.abilities.some(
    (ability) =>
      (ability.kind === '常在型能力' || ability.kind === '誘発型能力') &&
      'keyword' in ability &&
      ability.keyword === keyword,
  )
}

/** そのカードが「夢」を持つか（総合ルール 第5部 第1章 2）。 */
export function hasDream(card: Card): boolean {
  return hasKeyword(card, '夢')
}

/** そのカードが「元気」を持つか（総合ルール 第5部 第8章 2）。 */
export function hasPep(card: Card): boolean {
  return hasKeyword(card, '元気')
}

/** そのカードが「信頼」を持つか（総合ルール 第5部 第4章 2）。 */
export function hasTrust(card: Card): boolean {
  return hasKeyword(card, '信頼')
}

/** そのカードが「根性」を持つか（総合ルール 第5部 第6章 2）。 */
export function hasGuts(card: Card): boolean {
  return hasKeyword(card, '根性')
}

/** そのカードが「決意」を持つか（総合ルール 第5部 第7章 2）。 */
export function hasDetermination(card: Card): boolean {
  return hasKeyword(card, '決意')
}

/** そのカードが「気合」を持つか（総合ルール 第5部 第9章 2）。 */
export function hasSpirit(card: Card): boolean {
  return hasKeyword(card, '気合')
}

/** そのカードが「友情」を持つか（総合ルール 第5部 第5章 2）。数値（友情－Ｘ のＸ）は問わない。 */
export function hasFriendship(card: Card): boolean {
  return hasKeyword(card, '友情')
}

/**
 * そのカードが持つ「希望」（総合ルール 第5部 第3章 2）。持たなければ `undefined`。
 *
 * 「夢」「元気」と違って効果を持つ能力なので、持つかどうかではなく能力そのものを返す。
 * 同じカードが「希望」を 2 つ持つことは無いので、最初に見つかったものを返す。
 */
export function hopeOf(card: Card): HopeAbility | undefined {
  return card.abilities.find(
    (ability): ability is HopeAbility => ability.kind === '特別な能力' && ability.keyword === '希望',
  )
}

/**
 * プランゾーンにあることが効果に関わるキーワード能力（対戦画面のカードの面に宝石のアイコンで
 * 出す、ADR-0027）。「幸運」「苦労」はまだ実装していないキーワードで、`hasKeyword` では検出
 * できない。実装され次第、ここに判定を足す。
 */
export type PlanKeyword = '夢' | '希望' | '幸運' | '苦労'

/**
 * そのカードが持つ、プランゾーンに関わるキーワード能力の並び（`PlanKeyword`）。
 *
 * カード名の下に並べるアイコンのためのもので、判定そのものは `hasDream`・`hopeOf` を使い回す。
 * 新しく判定を作らない。
 */
export function planKeywordsOf(card: Card): readonly PlanKeyword[] {
  const keywords: PlanKeyword[] = []
  if (hasDream(card)) keywords.push('夢')
  if (hopeOf(card) !== undefined) keywords.push('希望')

  return keywords
}

/**
 * そのカードが持つ起動型能力（総合ルール 第4部 第2章）。
 *
 * 並びの順に意味は無いが、どれを起動するかは位置で指す（`legal-action.ts` の
 * `LegalAction`）。1 枚が 2 つ以上持つことを禁じる規定は無いので、「希望」のように最初の
 * 1 つだけを返す形にはしない。
 *
 * キーワード能力の起動型能力は返さない。いまそれにあたるのは「勇気」だけで、起動できる
 * のは手札にある間（同 第5部 第2章 1）、しかも起動条件が満たされている間だけである（同 2）。
 * 走査してスクエアにいるユニットの能力を起動する経路（`activate.ts`）から起動できてしまわない
 * ように、ここで外す。「勇気」を起動する経路は `courage.ts` にある。
 */
export function activatedAbilitiesOf(card: Card): readonly ActivatedAbility[] {
  return card.abilities.filter(
    (ability): ability is ActivatedAbility => ability.kind === '起動型能力' && !('keyword' in ability),
  )
}

/**
 * そのカードが持つ「勇気」（総合ルール 第5部 第2章）。持たなければ `undefined`。
 *
 * 「希望」と同じく、同じカードが 2 つ持つことは無いので最初に見つかったものを返す。
 * 「勇気－Ｘ」は 1 枚につき 1 つのＸしか書かれない。
 */
export function courageOf(card: Card): CourageAbility | undefined {
  return card.abilities.find(
    (ability): ability is CourageAbility =>
      ability.kind === '起動型能力' && 'keyword' in ability && ability.keyword === '勇気',
  )
}

/**
 * そのカードが持つ、ＢＰ・ＳＰを変更する常在型能力（総合ルール 第4部 第12章 5-2 の(5)）。
 *
 * 「希望」と違って、同じカードが 2 つ以上持つことがあり得る（キーワード能力と、テキストに
 * 書かれた変更とを同時に持てる）ので、見つかったものをすべて返す。
 */
export function modifyingAbilitiesOf(card: Card): readonly ModifyingAbility[] {
  return card.abilities.filter(
    (ability): ability is ModifyingAbility => ability.kind === '常在型能力' && 'modifiers' in ability,
  )
}

/**
 * そのカードが持つ、属性を加える常在型能力（総合ルール 第4部 第12章 5-2 の(3)）。
 *
 * `modifyingAbilitiesOf` と同じ理由で、見つかったものをすべて返す。
 */
export function attributeAddingAbilitiesOf(card: Card): readonly AttributeAddingAbility[] {
  return card.abilities.filter(
    (ability): ability is AttributeAddingAbility => ability.kind === '常在型能力' && 'attributesAdded' in ability,
  )
}

/**
 * そのカードが持つ、能力を与える常在型能力（総合ルール 第4部 第12章 5-2 の(2)）。
 *
 * `modifyingAbilitiesOf` と同じ理由で、見つかったものをすべて返す。
 */
export function abilityGrantingAbilitiesOf(card: Card): readonly AbilityGrantingAbility[] {
  return card.abilities.filter(
    (ability): ability is AbilityGrantingAbility => ability.kind === '常在型能力' && 'abilitiesGranted' in ability,
  )
}

/**
 * そのカードが持つ、プランによるめくりを置き換える常在型能力（総合ルール 第4部 第13章）。
 *
 * 同じカードが 2 つ以上持つことはいまのところ無いが、能力の並びから種類で引く形は他と
 * 同じにしておく。
 */
export function planReplacingAbilitiesOf(card: Card): readonly PlanReplacingAbility[] {
  return card.abilities.filter(
    (ability): ability is PlanReplacingAbility => ability.kind === '常在型能力' && 'turnsUpUntil' in ability,
  )
}

/**
 * そのカードが持つ、ユニットの移動に追加コストを課す常在型能力
 * （総合ルール 第4部 第6章 2-2・2-3）。
 */
export function moveCostingAbilitiesOf(card: Card): readonly MoveCostingAbility[] {
  return card.abilities.filter(
    (ability): ability is MoveCostingAbility => ability.kind === '常在型能力' && 'moveCost' in ability,
  )
}

/** そのカードが持つ、移動方向を変更する常在型能力（総合ルール 第4部 第12章 5-2 の(4)）。 */
export function moveDirectionChangingAbilitiesOf(card: Card): readonly MoveDirectionChangingAbility[] {
  return card.abilities.filter(
    (ability): ability is MoveDirectionChangingAbility =>
      ability.kind === '常在型能力' && 'moveDirectionsChanged' in ability,
  )
}

/**
 * そのカードが持つ、ユニットの移動を妨げる常在型能力（総合ルール 第3部 第8章 2-5。ADR-0068）。
 */
export function movePreventingAbilitiesOf(card: Card): readonly MovePreventingAbility[] {
  return card.abilities.filter(
    (ability): ability is MovePreventingAbility => ability.kind === '常在型能力' && 'preventsMove' in ability,
  )
}

/**
 * そのユニットのＢＰ（総合ルール 第2部 第14章 1）。バトルで比較され、ダメージと比べられる
 * 数値である（同 第4部 第14章 4-5・4-6）。
 *
 * カードに書かれている数字に、継続効果による変更を足したものになる（同 第4部 第12章）。
 * 変更は盤面に書き込まれていないので、読む側が `continuous.ts` の `bpModification` で
 * 集めてから渡す。引数を省略できるようにしていない。省略できると、変更を渡し忘れた
 * 呼び出しが書かれている数字をＢＰとして読んでしまい、それが型では見つからないためである。
 *
 * 0 を下回る時は 0 として読む（総合ルール 第1部 第2章 2）。変更の合計は負のまま持ち、
 * 読む所（ここ）で切り上げる。「その数値が変更される時には、マイナスになった数値を元に計算」
 * が、足して持って読む時に切り上げる形で自然に満たされる。判定に使う値も、画面と効果に
 * 見せる値（`continuous.ts` の `continuousData`）も、ここを通す。
 */
export function bpOf(unit: UnitCard, modifier: number): number {
  return Math.max(0, unit.bp + modifier)
}

/**
 * そのユニットのＳＰ（総合ルール 第2部 第15章 1）。スマッシュした時に相手プレイヤーに
 * 与えるダメージの数値である（同 第3部 第9章 1）。
 *
 * カードに書かれている数字に、継続効果による変更を足したものになる（`bpOf` と同じ形）。
 * 読む側が `continuous.ts` の `spModification` で集めてから渡す。引数を省略できるように
 * していないのは、渡し忘れた呼び出しが書かれている数字をＳＰとして読むのを、型で防ぐ
 * ためである。
 *
 * 0 を下回る時は 0 として読む（総合ルール 第1部 第2章 2）。変更の合計は負のまま持つ。
 * ＢＰと違って、0 として読んだＳＰは実際のダメージに現れる（ＳＰが 0 以下でもユニットは
 * 捨札に置かれず、スマッシュのダメージは 0 に敵エリアのぶんを足したものになる）。
 */
export function spOf(unit: UnitCard, modifier: number): number {
  return Math.max(0, unit.sp + modifier)
}

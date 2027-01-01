import { indexOfSquare, squaresAdjacent } from './board.js'
import type { Square } from './board.js'
import type { Card, UnitCard } from './card.js'
import type { CardId } from './duel.js'
import { bpPlus, damagePlayer, discardOpponentHand } from './effect.js'
import type {
  AttributeAddition,
  BpModifier,
  CreatedAbilityEffect,
  CreatedDiscardAbilityEffect,
  CreatedUntargetedAbilityEffect,
  DuelView,
  Duration,
  Effect,
  GrantModifier,
  JoinedBattleEffect,
  MoveDirectionModifier,
  OwnDiscardEffect,
  SpModifier,
  UnitAttackEffect,
  UnitOnSquare,
} from './effect.js'
import type { Player } from './player.js'
import { PHASES } from './turn.js'
import type { Phase } from './turn.js'
import type { PlayerZone } from './zone.js'

/**
 * そのフェイズが始まったこと。
 *
 * どのフェイズにも「～フェイズの始め」に誘発する能力があり得る（総合ルール 第3部
 * 第5章 1・第6章 1-1・第7章 1・第8章 1・第9章 1・第10章 1）ため、フェイズの並びから
 * 作る。フェイズを足したのに誘発イベントを足し忘れる、ということが起こらないようにする。
 */
export function phaseBeginning(phase: Phase): `${Phase}の始め` {
  return `${phase}の始め`
}

/**
 * 誘発型能力を誘発させるできごと。
 *
 * テキストの「～の始めに」「～の終わりに」「～した時」にあたる語句
 * （総合ルール 第4部 第3章 1）。
 *
 * 並びは、ターンの進行に伴って起こるもの、ユニットの登場・移動、バトルの中で起こるもの、
 * ターンの中の一点に置けないもの、の順。はじめの 3 つは、ターンの中で起こる順に並ぶ。
 * スマッシュ判定のできごと、リリースした時（同 第3部 第5章 1）・カードを引いた時
 * （同 第6章 1-1）といった、そこで起きる行動に伴うできごとは、その行動を実装する時に足す。
 */
export const TRIGGER_EVENTS = [
  // 総合ルール 第3部 第5章 1。ターンの始めはリリースフェイズの始めに来る。
  'ターンの始め',
  ...PHASES.map(phaseBeginning),
  // 総合ルール 第3部 第10章 3。ターンの終わりはリカバリーフェイズの中に来る。
  'ターンの終わり',
  '登場した時',
  // 登場した本人だけでなく、同じ支配者のスクエアのユニット全員が見る（ADR-0037）。
  '味方が登場した時',
  // 総合ルール 第4部 第6章 2-5。
  '移動が起動された時',
  // バトルの中で起こる順（総合ルール 第3部 第12章 1、第14章 1、第16章 1・2-3）。
  // ダメージステップには「～の始め」に誘発する能力が無い（同 第13章・第15章）ので、
  // ステップの並びからは作らず、総合ルールが挙げているものだけを書く。
  'バトルの始め',
  '第１バトルステップの始め',
  '攻撃した時',
  '攻撃された時',
  // 次の 2 つは、「攻撃した時」と同じ時点で誘発する（総合ルール 第3部 第12章 1、ADR-0088）。
  // バトルが発生した時に、支配者を問わず、スクエアにいるユニット全員の能力が対象になる。
  'ユニットが攻撃した時',
  // そのバトルの、攻撃したユニットと攻撃されたユニット自身の能力だけが対象になる。
  'このカードが参加したバトルの始め',
  '第２バトルステップの始め',
  // 総合ルール 第3部 第16章 1-1。負けたユニットはスクエアに残っていないため、
  // 「バトルに負けた時」に誘発する能力は自分では誘発しようがない。誘発させる側が
  // 書けるようになるまで持たない。
  // 1 以上のバトルダメージ（総合ルール 第3部 第13章 1・第15章 1）を受けたユニット自身の能力。
  // ダメージが 0 の時は受けたことにならない。受けたユニットがそのダメージで捨札に置かれる場合も
  // 誘発するが、解決する時にはもうスクエアにいないので、実行できない行動は実行されない
  // （同 第1部 第1章 3）。
  'このカードがバトルダメージを受けた時',
  'バトルに勝った時',
  'バトル終了ステップの始め',
  'バトルの終わりに',
  // ルールエフェクトのチェックや効果の解決でも起こり得るため、ターンの順には並ばない。
  // 総合ルール 第4部 第7章 6 の【例】。
  'あなたのユニットがスクエアから捨札に置かれた時',
  // 置かれるカード自身の能力。スクエアにいるユニットからではなく、置かれるカードから探す。
  // どのゾーンから置かれても誘発する（ADR-0059）。
  'このカードが捨札に置かれた時',
  // 同じ支配者の「気合」（`TriggeredAbility.keyword`）が誘発したことで、スクエアのユニット全員が参照する。
  // 誘発した「気合」の持ち主自身も含む。誘発した時に積まれるもので、解決は待たない。
  'あなたの「気合」が誘発した時',
] as const

export type TriggerEvent = (typeof TRIGGER_EVENTS)[number]

/** 名前を持つ誘発型能力のキーワード（総合ルール 第5部 第9章・第10章）。 */
export type TriggeredKeyword = '気合' | '才気'

/**
 * 誘発イベントが満たされるたびに自動的に誘発する能力（総合ルール 第4部 第3章 2）。
 *
 * 誘発しても即座には何も起こらず、次にどちらかのプレイヤーが優先権を獲得した時に
 * バンクに入る（同 第4部 第7章 2）。誘発してからバンクに入るまでの間も含め、誘発した
 * 能力そのものは `TriggeredInstance`（`duel.ts`）として盤面が持つ。ここにあるのは
 * カードのテキストが定義している側で、何回誘発しても 1 つである。
 */
export interface TriggeredAbility {
  readonly kind: '誘発型能力'
  readonly event: TriggerEvent
  /**
   * キーワード能力としての名前（`気合`・`才気`）。キーワード能力でない誘発型能力は持たない。
   *
   * 「友情」（`FriendshipAbility`）と同じく、効果を持つ能力に名前を追加した形である。名前で
   * 判定するので、カードの側が能力の値そのものを比較する必要は無い。能力を与える効果で
   * 作成された「気合」のコピーも、名前で判定できる。
   */
  readonly keyword?: TriggeredKeyword
  /**
   * 効果。盤面への問い合わせだけを参照する `Effect` として持つ。
   *
   * 「このカードが捨札に置かれた時」の能力は、実装する時に第 2 引数で置かれたカードを受け取る
   * （`OwnDiscardEffect`）。「ユニットが攻撃した時」と「このカードが参加したバトルの始め」の能力は、
   * 第 2 引数できっかけを受け取る（`UnitAttackEffect`・`JoinedBattleEffect`）。実装できる型を
   * 誘発イベントごとに絞るのは `triggeredAbility` で、解決する時にその第 2 引数を渡すのは
   * `bank.ts` の `resolveBanked` だけである。それ以外の経路は、持っている効果をそのまま `Effect`
   * として解決してよい。
   */
  readonly effect: Effect
  /**
   * 誘発するかどうかの絞り込み。省略すれば、誘発イベントを満たすたびに誘発する。
   *
   * 「味方エリアに登場した時」「プランゾーンから登場した時」のように、誘発イベントに
   * 条件が付いたテキストがある。これを `TRIGGER_EVENTS` の値として足していく形は採らない。
   * 絞り込みの軸（エリア・元のゾーン・色・レベル・属性…）は組み合わせで増えるため、
   * 値が破裂するからである。かわりに、きっかけを見て答えるこの述語で表す。
   *
   * ここに書かれるのはテキストの読み方なので、カードの側にあるのが正しい。engine が
   * 読み方を列挙して持つと、カードのためのルールが engine に漏れる（ADR-0002）。
   *
   * 総合ルールの「誘発条件」（「～した時、～ならば」の「～ならば」）はこれではなく
   * `condition` である。名前が似ているが別のもので、こちらは誘発イベントの絞り込みにあたる。
   * `condition`（総合ルール 第4部 第7章 8）は誘発する時と解決する時の両方で盤面を見て
   * 確かめ、解決時に満たされていなければ無効化されるが、これは誘発イベントそのものの
   * 一部として誘発する時に 1 度だけ、きっかけを見て判定する。解決時に「プランゾーンから
   * 登場した」を確かめようとしても、その時点でプランゾーンは無くなっている（同 第2部
   * 第21章 3-3）ので成立しない。
   */
  readonly when?: TriggerCondition | OwnDiscardCondition
  /**
   * 条件付誘発型能力の誘発条件（総合ルール 第4部 第3章 3、第7章 8）。省略すれば無条件。
   *
   * 誘発する時に満たされていなければ誘発しない。満たされて誘発しても、解決する時にもう
   * 一度確かめ、満たされていなければ効果を実行せずにバンクから取り除く（無効化）。
   * `when` と違い、盤面を読んで答える。きっかけは受け取らない。誘発の瞬間にしか分からない
   * ことを確かめたいのなら `when` の仕事である。
   *
   * どの盤面を、どのデータで読むかは `TriggerCondition` の手前の表にまとめてある。
   */
  readonly condition?: TriggerRequirement
}

/*
 * 絞り込み（`when`）と誘発条件（`condition`）が、いつの盤面を、どのデータで読むか。
 *
 * 「継続効果を適用した後」とは、継続効果がカードのデータ（属性・ＢＰ）を変えた後のデータの
 * ことである（総合ルール 第4部 第12章 2、`continuous.ts`）。「書かれたまま」はそれを
 * 適用していない、カードに書かれているデータである。
 *
 * - `when` のきっかけ（`DiscardOccasion`）
 *   - いつ: 置かれる直前。置かれたユニットがまだスクエアにいる盤面（同 第7章 10）。
 *   - データ: 継続効果を適用した後（`zone-move.ts`）。
 * - `when` のきっかけ（`OwnDiscardOccasion`）
 *   - いつ: 置かれる直前。置かれるカードがまだ元のゾーンにある盤面（同 第7章 10）。
 *   - データ: スクエアから置かれるなら継続効果を適用した後、スクエアの外からなら書かれたまま
 *     （`zone-move.ts`）。
 * - `when` のきっかけ（`AllyAppearanceOccasion`）
 *   - いつ: 置かれた直後。登場したユニットがもうスクエアにいる盤面。
 *   - データ: 継続効果を適用した後（`bank.ts` の `triggerAllyAppearance`）。
 * - `when` のきっかけ（`UnitAttackOccasion`・`JoinedBattleOccasion`）
 *   - いつ: バトルが発生して第１バトルステップが始まった時。両方のユニットがスクエアにいる盤面。
 *   - データ: 継続効果を適用した後（`bank.ts` の `triggerAttack`）。解決する時に効果へ渡すのも、
 *     この時点のデータである。
 * - `when` の `self`
 *   - いつ: 能力を探している盤面。捨札に置かれる時は、置かれる前。味方が登場した時は、
 *     登場したユニットを置いた後。
 *   - データ: 書かれたまま。`self` の `id` を、きっかけの `id` と見比べる使い方を想定している。
 *     登場した本人が能力を持つ時は、同じユニットが `self` では書かれたまま、きっかけの
 *     `appeared` では継続効果を適用した後のデータになる。
 * - `condition` の `duel`（誘発する時）
 *   - いつ: 能力を探している盤面。捨札に置かれる時は、能力を持つユニットが同じ時に
 *     置かれるかどうかによらず、置かれる前の盤面（同 第7章 10。残る味方が持つ能力に
 *     ついては条文が明記していないので、全員を揃えた。運用が分かれば見直す）。
 *     味方が登場した時は、登場したユニットを置いた後の盤面。
 *   - データ: 継続効果を適用した後。`duel.self()` も同じ。
 * - `condition` の `duel`（解決する時）
 *   - いつ: 解決する時の盤面。捨札に置かれる時の誘発でも、置かれた後の盤面。
 *   - データ: 継続効果を適用した後。`duel.self()` は、スクエアに残っていれば引き直したデータ、
 *     離れていれば誘発した時点の写し（同 第8章 2-5）で、写しは書かれたまま。
 */

/**
 * きっかけを見て、その能力が誘発するかを答える。絞り込み（`when`）の型である。
 *
 * 総合ルールの「誘発条件」ではない。そちらは `TriggerRequirement`。
 *
 * 支配者を受け取るのは、エリアやラインの呼び名が見るプレイヤーによって入れ替わる
 * （総合ルール 第2部 第22章 4・6）ためである。「味方エリアに」は支配者から見た呼び方に
 * なる（同 6-1）。
 *
 * `self` は能力を持つユニット自身である。「自分自身が捨札に置かれた時」のように、きっかけが
 * 自分についてのものかを確かめるために使う。
 */
export type TriggerCondition<Occasion extends TriggerOccasion = TriggerOccasion> = (
  occasion: Occasion,
  controller: Player,
  self: UnitOnSquare,
) => boolean

/**
 * その誘発イベントが持つきっかけの型。きっかけを持たない誘発イベントは `never`。
 *
 * `triggeredAbility` が、書く述語に渡るきっかけを誘発イベントに合わせて絞るために使う。
 * 「登場した時」の述語が `from` を読めるのは、ここで `AppearanceOccasion` に決まるからである。
 */
export type OccasionOf<Event extends TriggerEvent> = Event extends '登場した時'
  ? AppearanceOccasion
  : Event extends '味方が登場した時'
    ? AllyAppearanceOccasion
    : Event extends 'あなたのユニットがスクエアから捨札に置かれた時'
      ? DiscardOccasion
      : Event extends 'ユニットが攻撃した時'
        ? UnitAttackOccasion
        : Event extends 'このカードが参加したバトルの始め'
          ? JoinedBattleOccasion
          : never

/**
 * その誘発イベントに付けられる絞り込み（`when`）の型。きっかけを持たない誘発イベントには
 * 付けられない（`never`）。
 *
 * 引数が `never` の関数型には、どんな述語も代入できてしまう。述語の型ごと `never` にして、
 * 付けた時点でコンパイルエラーになるようにしている。
 */
export type WhenFor<Event extends TriggerEvent> = Event extends 'このカードが捨札に置かれた時'
  ? OwnDiscardCondition
  : [OccasionOf<Event>] extends [never]
    ? never
    : TriggerCondition<OccasionOf<Event>>

/**
 * 誘発イベントごとに実装できる効果の型。「このカードが捨札に置かれた時」は置かれたカードを、
 * 「ユニットが攻撃した時」と「このカードが参加したバトルの始め」はきっかけを、第 2 引数で受け取る
 * （`OwnDiscardEffect`・`UnitAttackEffect`・`JoinedBattleEffect`）。ほかの誘発イベントは、盤面への
 * 問い合わせだけで実装する。
 */
export type EffectFor<Event extends TriggerEvent> = Event extends 'このカードが捨札に置かれた時'
  ? OwnDiscardEffect
  : Event extends 'ユニットが攻撃した時'
    ? UnitAttackEffect
    : Event extends 'このカードが参加したバトルの始め'
      ? JoinedBattleEffect
      : Effect

/** `triggeredAbility` に名前を付けて渡す、絞り込み（`when`）と誘発条件（`condition`）。 */
export interface TriggeredAbilityOptions<Event extends TriggerEvent> {
  readonly when?: WhenFor<Event>
  readonly condition?: TriggerRequirement
}

/**
 * 条件付誘発型能力の誘発条件（総合ルール 第4部 第3章 3、第7章 8 の「～ならば」）を、盤面を
 * 読んで答える。`TriggeredAbility.condition` の型である。絞り込み（`when`）ではない。
 *
 * `duel` は効果が盤面を読むのと同じ口である。支配者は `duel.controller`、能力を持つ
 * ユニット自身は `duel.self()` で読む。誘発する時も解決する時も同じ口から読めるので、
 * 発生源を別の引数で受け取る形にはしない（受け取ると、写しそのものと引き直したデータの
 * 2 通りの自分自身ができる）。いつの盤面かは `TriggerCondition` の手前の表にまとめてある。
 */
export type TriggerRequirement = (duel: DuelView) => boolean

/**
 * 誘発イベントのきっかけ。
 *
 * きっかけとは、できごとが起きたその瞬間の事情を写したものである。後から盤面を見ても
 * 復元できないことを持つ。プランゾーンにあったカードが登場するとそのプランゾーンは無くなる
 * （総合ルール 第2部 第21章 3-3）ので、「プランゾーンから登場した」は出来事の瞬間にしか
 * 分からない。侵入してきたユニットも、トラップが発動されるまでにスクエアを離れうる。
 * したがって、できごとの瞬間に捕まえて持ち回るしかない。
 *
 * 捕まえたきっかけの行き先は 2 つある。誘発型能力のものは誘発するかの判定
 * （`TriggerCondition`）に使い、トラップの発動条件のもの（`IntrusionOccasion`）は発動した
 * 効果に渡す（`effect.ts` の `TrapEffect`）。仕組みは同じなのでここに並べて置くが、経路が
 * 交わらないので 1 つの型にはまとめない。渡される形が経路ごとに決まっていれば、受け取る
 * カードの側にどのきっかけなのかを確かめる分岐が要らない。
 *
 * 誘発イベントごとに形式が決まっている。きっかけを持つのはいま「登場した時」「味方が登場した時」
 * 「あなたのユニットがスクエアから捨札に置かれた時」「ユニットが攻撃した時」「このカードが参加した
 * バトルの始め」だけで、他のイベントは誘発したこと自体以外に参照するものが無い。必要になった時に
 * 追加する（`card.ts` の属性・トリガーアイコンと同じ考え方）。
 *
 * どれも、置かれたスクエアかバトルのスクエアを `square` に持つ。スクエアで絞り込む述語を、
 * きっかけの種類を分けずに使えるようにするためである。
 *
 * 「このカードが捨札に置かれた時」のきっかけ（`OwnDiscardOccasion`）はここに含めない。置かれる
 * カードがスクエアの外にあることがあり、`square` を持たないためである。
 */
export type TriggerOccasion = AppearanceOccasion | AllyAppearanceOccasion | DiscardOccasion | BattleOccasion

/**
 * バトルが発生したことのきっかけ（ADR-0088）。
 *
 * ほかのきっかけと違い、誘発した能力が保持し、解決する時に効果へ第 2 引数で渡される
 * （`duel.ts` の `TriggeredInstance.occasion`）。渡されたユニットは、効果の命令の対象にできる。
 * 解決する時にスクエアを離れていれば、そのユニットを対象にする命令は実行されない（総合ルール
 * 第1部 第1章 3）。
 */
export type BattleOccasion = UnitAttackOccasion | JoinedBattleOccasion

/** 「ユニットが攻撃した時」のきっかけ（総合ルール 第3部 第11章 4・第12章 1、ADR-0088）。 */
export interface UnitAttackOccasion {
  readonly kind: 'ユニットの攻撃'
  /** バトルが発生したスクエア。 */
  readonly square: Square
  /** 攻撃したユニット。継続効果を適用した後のデータである。 */
  readonly attacker: UnitOnSquare
  /** 攻撃されたユニット。継続効果を適用した後のデータである。 */
  readonly attacked: UnitOnSquare
}

/** 「このカードが参加したバトルの始め」のきっかけ（ADR-0088）。 */
export interface JoinedBattleOccasion {
  readonly kind: '参加したバトル'
  /** バトルが発生したスクエア。 */
  readonly square: Square
  /** バトル相手。能力を持つユニットから見た、もう一方のユニットで、継続効果を適用した後のデータである。 */
  readonly opponent: UnitOnSquare
}

/**
 * 「このカードが捨札に置かれた時」のきっかけ（ADR-0059）。
 *
 * 置かれるカード自身についての、置かれる直前の事情である。能力を持つカード自身が置かれた
 * ことしか誘発しないので、置かれたのが自分かどうかを見分ける `self` は受け取らない
 * （`OwnDiscardCondition`）。「手札かスクエアから」のようなテキストは、`from` を参照して絞る。
 *
 * スクエアから置かれるなら継続効果を適用した後のデータ（置かれる直前の属性とＢＰ）を持ち、
 * 置かれたスクエアも持つ。スクエアの外から置かれるなら、カードに書かれているデータを持つ。
 */
export type OwnDiscardOccasion = OwnDiscardFromSquare | OwnDiscardFromOtherZone

/** スクエアから置かれた時の `OwnDiscardOccasion`。 */
export interface OwnDiscardFromSquare extends UnitOnSquare {
  readonly kind: '自身の捨札'
  readonly from: 'スクエア'
}

/**
 * スクエア以外から置かれた時の `OwnDiscardOccasion`。
 *
 * 解決が終わったストラテジー・トラップは、リゾルブゾーンから置かれる（総合ルール 第2部
 * 第21章 12-1）。リゾルブゾーンはプレイヤーごとのゾーンではないので、`PlayerZone` とは別に持つ。
 */
export interface OwnDiscardFromOtherZone {
  readonly kind: '自身の捨札'
  readonly from: Exclude<PlayerZone, '捨札'> | 'リゾルブゾーン'
  readonly id: CardId
  readonly card: Card
  /** 置かれる直前の支配者。スクエアの外にあるカードは、持ち主のゾーンにあるので持ち主である。 */
  readonly controller: Player
}

/**
 * 「このカードが捨札に置かれた時」の絞り込み（`when`）の型。置かれるカード自身のきっかけだけを
 * 受け取る。能力を持つカードが置かれた時にしか探さないので、`self` は要らない。
 */
export type OwnDiscardCondition = (occasion: OwnDiscardOccasion, controller: Player) => boolean

/**
 * 「あなたのユニットがスクエアから捨札に置かれた時」のきっかけ（総合ルール 第4部 第7章 6）。
 *
 * 捨札に置かれたユニットの、置かれる直前のデータである。継続効果を適用した後のデータ
 * （属性・ＢＰ）を持つ（総合ルール 第4部 第12章 2。いつの盤面でどのデータかは
 * `TriggerCondition` の手前の表を見る）。置かれたユニットごとに 1 度ずつ、そのユニットを
 * きっかけとして判定する。ユニット自身が持つ能力が「自分自身が置かれた時」だけ誘発する
 * ようにしたいときは、`TriggerCondition` が受け取る `self` と `id` を比べる。
 */
export interface DiscardOccasion extends UnitOnSquare {
  readonly kind: '捨札'
}

/** 「登場した時」のきっかけ（総合ルール 第2部 第20章 1-4-a）。 */
export interface AppearanceOccasion {
  readonly kind: '登場'
  /** 置かれたスクエア。エリアの判定は `areaOf` で行う。 */
  readonly square: Square
  /** プレイされたゾーン。手札かプランゾーンのいずれかである（同 第4部 第6章 1）。 */
  readonly from: PlayerZone
}

/**
 * 「味方が登場した時」のきっかけ（総合ルール 第2部 第20章 1-4-a、ADR-0037）。
 *
 * 「登場した時」のきっかけに、登場したユニットを足した形である。「登場した時」は登場した
 * 本人の能力だけが見るので誰が登場したかを持たなくてよいが、こちらは同じ支配者のスクエアの
 * ユニット全員が見るので、誰の登場かを持つ。「他の味方が登場した時」のように自分自身の
 * 登場を除きたいときは、`TriggerCondition` が受け取る `self` と `appeared` の `id` を比べる
 * （`DiscardOccasion` と同じ使い方）。
 */
export interface AllyAppearanceOccasion {
  readonly kind: '味方の登場'
  /** 置かれたスクエア。`appeared.square` と同じ。 */
  readonly square: Square
  /** プレイされたゾーン。手札かプランゾーンのいずれかである（同 第4部 第6章 1）。 */
  readonly from: PlayerZone
  /** 登場したユニット。置かれた直後の、継続効果を適用した後のデータである。 */
  readonly appeared: UnitOnSquare
}

/**
 * トラップの発動条件「侵入される」のきっかけ（総合ルール 第2部 第20章 3-6）。
 *
 * 発動条件が満たされた時に写して盤面が持ち（`duel.ts` の `trapConditionsMet`）、発動した
 * トラップの効果に渡される（`effect.ts` の `TrapEffect`）。誘発型能力ではないので、バンクも
 * `TriggeredInstance` も通らない。
 */
export interface IntrusionOccasion {
  readonly kind: '侵入'
  /**
   * 侵入してきたユニット。後から引き直すのではなく、置かれたその瞬間のデータを写して持つ。
   *
   * したがって `invader.square` が侵入されたスクエアである。トラップが発動されるまでに
   * そのユニットがスクエアを離れていても、エリアの判定はこの写しから行う。効果が解決される
   * 時の盤面から引き直さないのは、そもそも引き直せないからである。盤面に残っていても、
   * どのユニットが引き金だったかを盤面から見分ける手立ては無い。
   *
   * 誘発型能力の発生源（`DuelView.self`）とは違い、解決する時に盤面から引き直してからこれを
   * 使う、という形にはならない。引き直しの根拠である総合ルール 第4部 第8章 2-5 は誘発型能力に
   * ついての規定であって、トラップの発動（同 第2部 第20章 3-8）に対応する条文は無い。
   *
   * このユニットは効果から対象にできる。engine が手渡したものだからで、`resolve.ts` の
   * `EffectContext.handed` がその扱いを与える。
   */
  readonly invader: UnitOnSquare
}

/**
 * トラップの発動条件「攻撃された」のきっかけ（総合ルール 第3部 第11章 4、ADR-0039）。
 *
 * 発動条件が満たされた時に写して盤面が持ち（`duel.ts` の `trapConditionsMet`）、発動した
 * トラップの効果に渡される（`effect.ts` の `AttackTrapEffect`）。
 *
 * どちらのユニットも、満たされたその瞬間の、カードに書かれているデータを写して持つ（侵入の
 * `invader` と同じ）。継続効果を適用した後のデータは、絞り込みの判定にだけ使い（`trap.ts` の
 * `checkAttack`）、ここには持たせない。効果が発動の時点の色や属性を知りたければ、
 * `DuelView` から引き直す。
 *
 * 名前は `Battle.attacker`・`Battle.attacked` と同じである。
 */
export interface AttackOccasion {
  readonly kind: '攻撃'
  /** 攻撃したユニット。バトルが発生したスクエアにいる。 */
  readonly attacker: UnitOnSquare
  /** 攻撃されたユニット。トラップの支配者のユニットで、`attacker` と同じスクエアにいる。 */
  readonly attacked: UnitOnSquare
}

/**
 * トラップの発動条件「スマッシュされた」のきっかけ（総合ルール 第3部 第9章 1、ADR-0039）。
 *
 * スマッシュの行動を行った時点の、スマッシュしたユニットの、カードに書かれているデータの写しである。
 * 効果によるダメージではきっかけにならない。
 */
export interface SmashOccasion {
  readonly kind: 'スマッシュ'
  /** スマッシュしたユニット。 */
  readonly smasher: UnitOnSquare
}

/**
 * トラップの発動条件「相手がプランしてユニットがめくれた」のきっかけ（ADR-0072）。
 *
 * 「プランでカードがめくれた」できごとを写したもので、プランの処理が 1 か所で作成する
 * （`action.ts` の `turnUpTopOfLibrary`）。めくれたカードがユニットの時だけ作成される。
 * 置換で複数めくれた時は、めくれたユニット 1 枚ごとに作成される。
 *
 * めくれた時点の、カードに書かれているデータを写して持つ。プランゾーンのカードは継続効果を
 * 受けない。次のめくりで捨札に置かれても、効果はここからレベルを取得できる。スクエアには
 * いないので、`UnitOnSquare` ではない。
 */
export interface PlanOccasion {
  readonly kind: 'プラン'
  /** めくれたカード。 */
  readonly id: CardId
  /** めくれた時点のデータ。 */
  readonly card: UnitCard
}

/**
 * トラップの発動条件を満たしたできごと。トリガーアイコンの種類と同じ 5 種類である
 * （ADR-0039、ADR-0072）。捨札のきっかけは、「あなたのユニットがスクエアから捨札に置かれた時」の
 * 誘発型能力のきっかけ（`DiscardOccasion`）と同じ内容である。
 */
export type TrapOccasion = IntrusionOccasion | AttackOccasion | SmashOccasion | PlanOccasion | DiscardOccasion

/**
 * キーワード能力「夢」（総合ルール 第5部 第1章）。
 *
 * 「このカードは、プランゾーンからプレイできる。」という常在型能力であり、プランゾーンに
 * ある時に効果を発揮する（同 1・2）。効果を持たないのは、カードをプレイできるゾーンに
 * 関するルールを変更するだけで、解決される能力ではないためである。
 *
 * 総合ルール 第5部には 23 のキーワード能力があるが、それぞれ能力の種類も働き方も違う。
 * ひとまとめの「キーワード能力」型にせず、実装したものから 1 つずつ型を足していく。
 *
 * キーワード能力の識別子は、日本語名の直訳を名詞で書く（`dream`・`hope`・`trust`・
 * `guts`・`pep`）。能力が何をするかから名前を付けない。ADR-0003 が英語の識別子に
 * 求めているのは総合ルールの語と 1 対 1 に対応していることであって、働きを名前で
 * 説明することではないためである。内容から名前を付けると、どれが直訳でどれが内容ベース
 * かを 23 個ぶん覚える必要が出るうえ、総合ルールの改定で内容が変わった時に名前だけが
 * 取り残される。訳語が一意に定まらない場合もローマ字にはせず、そのキーワードを実装する
 * 時に名詞の直訳から選ぶ。
 */
export interface DreamAbility {
  readonly kind: '常在型能力'
  readonly keyword: '夢'
}

/**
 * キーワード能力「元気」（総合ルール 第5部 第8章）。
 *
 * 「このカードは、第１ダメージステップにダメージを与える」という常在型能力であり
 * （同 2）、バトルでダメージを与えるステップを変更する（同 1）。効果を持たないのは、
 * どのステップでバトルダメージを与えるかを変えるだけで、解決される能力ではないためである
 * （「夢」と同じ形）。
 */
export interface PepAbility {
  readonly kind: '常在型能力'
  readonly keyword: '元気'
}

/**
 * キーワード能力「信頼」（総合ルール 第5部 第4章）。
 *
 * 「相手は、このカードの左右に接するスクエアに自分のユニットを移動することができない」
 * という常在型能力である（同 1・2）。効果を持たないのは、移動先として指定できるスクエアを
 * 狭めるだけで、解決される能力ではないためである（「夢」「元気」と同じ形）。
 *
 * 制限されるのは移動だけで、ユニットのプレイやカードや能力によるゾーン移動は制限されない
 * （同 3）。そのため、これを見るのは移動の経路（`move.ts`）だけになる。
 */
export interface TrustAbility {
  readonly kind: '常在型能力'
  readonly keyword: '信頼'
}

/**
 * キーワード能力「根性」（総合ルール 第5部 第6章）。
 *
 * 「このカードが登場する時、フリーズ状態のかわりにリリース状態でスクエアに置かれる。」という
 * 常在型能力である（同 2）。ユニットがスクエアに置かれる時の状態を置換する（同 1）。効果を
 * 持たないのは、置かれる時の状態を変えるだけで、解決される能力ではないためである
 * （「夢」「元気」「信頼」と同じ形）。
 *
 * 働くのはプレイされてスクエアに置かれる時だけで、カードや能力の効果によってスクエアに
 * 置かれる時には働かない（同 3）。プレイの経路（`play.ts` の `placePlayedUnit`）だけが
 * これを見ることが、その区別にあたる。
 */
export interface GutsAbility {
  readonly kind: '常在型能力'
  readonly keyword: '根性'
}

/**
 * キーワード能力「決意」（総合ルール 第5部 第7章）。
 *
 * 「あなたは、このカードを中央エリアのスクエアに味方エリアであるかのようにプレイできる」という
 * 常在型能力である（同 2）。使用しないことも選べる（同 3）ので、能力を持つことと使用することは
 * 別で、使用するかはプレイの宣言（`PlayDeclaration.determination`）で伝える（ADR-0087）。
 */
export interface DeterminationAbility {
  readonly kind: '常在型能力'
  readonly keyword: '決意'
}

/**
 * キーワード能力「希望」（総合ルール 第5部 第3章）。
 *
 * 「このカードがスマッシュゾーンに表向きで置かれた時、このカードと同じ色のカードがあなたの
 * エネルギーゾーンにあり、かつこのカードのレベルと同じかそれ以上の枚数のカードがあなたの
 * エネルギーゾーンにあるならば、指定された効果を発揮する」という特別な能力である（同 2）。
 *
 * 誘発型能力に見えるが、種別は起動型・誘発型・常在型のいずれでもない「特別な能力」で
 * あり、バンクを使用せずただちに解決される（同 1）。誘発型能力として持たせるとバンクに
 * 入ってしまうので、別の種類として持つ。
 *
 * ユニットに限らずどの種別のカードも持てる。スマッシュゾーンに置かれるのは山札の 1 番上の
 * カードであって、種別を問わないためである。
 */
export interface HopeAbility {
  readonly kind: '特別な能力'
  readonly keyword: '希望'
  readonly effect: Effect
}

/**
 * 常在型能力が返せる変更（総合ルール 第4部 第12章 5-2 の(5)）。
 *
 * いまはＢＰとＳＰの変更だけである。能力の付与や移動方向の変更は、テキストを変更する継続効果
 * (2) と適用の段階が異なるので、返せるようにする時に、段階ごとに能力を呼び出す仕組みと
 * 一緒に追加する（ADR-0056）。
 */
export type PassiveModifier = BpModifier | SpModifier

/** 盤面を参照して、常在型能力がいま与えている変更を返す関数（`ModifyingAbility.modifiers`）。 */
export type PassiveModifiersFromBoard = (duel: DuelView) => readonly PassiveModifier[]

/**
 * ＢＰ・ＳＰを変更する継続効果を生み出す常在型能力（総合ルール 第4部 第4章 1、第12章 5-2 の(5)）。
 *
 * 「夢」「元気」「信頼」「根性」と違って効果を持つ。あちらはルールの側が能力の有無を見に
 * 行くだけで、解決されるものが何も無かったが、こちらは「他の味方のＢＰを＋500」のように
 * 内容がカードごとに違う。
 *
 * 変更の在りかは盤面ではない。engine は変更を盤面に書き込まず、ＢＰ・ＳＰを読むたびにここを
 * 呼んで集め直す（`continuous.ts`）。常在型能力の生み出す継続効果は、能力を持つカードが
 * 必要なゾーンに置かれている間ずっと続き（同 第12章 4-1）、その継続効果が発生した時点で
 * 影響を受けなかったカードにも影響を与える（同 4-2）。集め直す形にすれば、発生元が
 * 失われた時に変更を取り消す処理も、後から置かれたユニットに効かせる処理も要らない。
 * 「指定されたゾーンに置かれるカードはデータを変更された状態でそのゾーンに置かれる」
 * （同 第12章 2）も同じ理由で自動的に満たされる。
 */
export interface ModifyingAbility {
  readonly kind: '常在型能力'
  /**
   * この能力がいま与えている変更すべて。影響を与えるユニットが 1 枚も無ければ空になる。
   *
   * 「誰にいくつ」を能力の側が答える形にしている。engine が対象を 1 枚ずつ渡して
   * 「いくつか」を尋ねる形にしなかったのは、ＢＰを読む側がたいてい盤面にいる全ユニットの
   * ＢＰを一度に必要とするためである（`rule-effect.ts` は毎回すべてのユニットを見る）。
   * この形なら変更の表を 1 回で作れて、そのチェックの中の全ユニットが同じ写しで裁かれる
   * ことが構造として保証される。ルールエフェクトはすべて同時に発生する（同 第14章 2）。
   *
   * 渡される `DuelView` の `self` はこの能力を持つユニット自身で、味方・敵はその支配者から
   * 見た呼び方になる。
   */
  readonly modifiers: PassiveModifiersFromBoard
}

/**
 * キーワード能力「友情」（総合ルール 第5部 第5章）。
 *
 * ＢＰを変更する常在型能力そのものであり（`friendship`）、変更の動きは `ModifyingAbility`
 * と変わらない。違うのは `keyword` で名前を持つ点だけで、「そのユニットが友情を持つか」を
 * 他のキーワード能力と同じ流儀で答えられる（`card.ts` の `hasFriendship`、`DuelView.hasKeyword`）。
 * 「夢」などが専用の型を持つのとは違い、効果を持つ側に名前を足した形である。
 */
export interface FriendshipAbility extends ModifyingAbility {
  readonly keyword: '友情'
}

/**
 * 名前だけで参照できる、常在型のキーワード能力。
 *
 * 「そのカードがそのキーワード能力を持つか」を尋ねる側（`card.ts` の `hasKeyword`、
 * `DuelView.hasKeyword`）が、尋ねられるキーワードの範囲として使う。「希望」「勇気」は常在型
 * ではないのでここに含めない。
 */
export type PassiveKeywordAbility =
  | DreamAbility
  | PepAbility
  | TrustAbility
  | GutsAbility
  | FriendshipAbility
  | DeterminationAbility

export type PassiveKeyword = PassiveKeywordAbility['keyword']

/**
 * 名前で参照できるキーワード能力。常在型（`PassiveKeyword`）と、名前を持つ誘発型（`TriggeredKeyword`）の
 * 両方を含む。「そのカードがそのキーワード能力を持つか」を尋ねる範囲として使う。
 */
export type NamedKeyword = PassiveKeyword | TriggeredKeyword

/**
 * 属性を加える継続効果を生み出す常在型能力（総合ルール 第2部 第13章 4、
 * 第4部 第12章 5-2 の(3)）。
 *
 * `ModifyingAbility` と同じ形で、変更の在りかは盤面ではなく、読むたびに集め直す
 * （`continuous.ts`）。違うのは適用される順番だけで、属性を変更する継続効果 (3) は
 * ＢＰ・ＳＰを変更する継続効果 (5) より先に適用される（同 5-2）。
 */
export interface AttributeAddingAbility {
  readonly kind: '常在型能力'
  /**
   * この能力がいま加えている属性すべて。
   *
   * 渡される `DuelView` が写しているのは、属性がまだ加わっていない盤面である。
   * 同じ種類の継続効果どうしの順序（同 5-3・5-4）を扱えるようになるまで、加える属性を
   * 決める時に他の継続効果が加えた属性は見えない。
   */
  readonly attributesAdded: (duel: DuelView) => readonly AttributeAddition[]
}

/**
 * 能力を与える継続効果を生み出す常在型能力（総合ルール 第4部 第4章 1、第12章 5-2 の(2)、ADR-0070）。
 *
 * `AttributeAddingAbility` と同じ形で、与えた能力の在りかは盤面ではなく、参照するたびに集計し直す
 * （`continuous.ts` の `grantedAbilitiesOn`）。発生源がスクエアを離れれば、次に参照した時には
 * 与えられていない。プランゾーンに置かれるカードは、置かれた時点で能力を与えられている（同
 * 第12章 2）。テキストを変更する継続効果 (2) は最初に適用されるので（同 5-2）、渡される
 * `DuelView` が表すのは、能力も属性もまだ追加されていない、書かれたとおりの盤面である。
 *
 * 能力を与える能力どうしの順番（同 5-3〜5-5）は扱わない。与えられるのは「夢」「元気」・移動を妨げる常在型能力・
 * 誘発型能力で、それらを持つかを与える条件にするテキストが無いので、どの順に適用しても結果は変化しない。
 */
export interface AbilityGrantingAbility {
  readonly kind: '常在型能力'
  /**
   * この能力がいま与えている能力すべて。与える先が 1 枚も無ければ空になる。
   *
   * 与える先は `DuelView` で参照できるカード（スクエアのユニットと、支配者のプランゾーン・手札・
   * 捨札のカード）から選ぶ。
   */
  readonly abilitiesGranted: (duel: DuelView) => readonly GrantModifier[]
}

/**
 * ユニットの移動が宣言されたこと（総合ルール 第4部 第6章 2-1）のきっかけ。
 *
 * 移動に追加コストを課す常在型能力（`MoveCostingAbility`）に渡される。誘発イベントの
 * 「移動が起動された時」とは別で、あちらは移動が済んだ後（同 2-5）に誘発する。こちらは
 * 宣言とコストの支払い（同 2-2・2-3）の間なので、ユニットはまだ動いていない。
 */
export interface MovementOccasion {
  readonly kind: '移動'
  /** 移動するユニット。まだ動いていないので、位置は移動元のスクエアである。 */
  readonly unit: UnitOnSquare
  /** 移動先として指定されたスクエア。 */
  readonly destination: Square
}

/**
 * ユニットの移動に課される追加コスト（総合ルール 第4部 第6章 2-2・2-3）。
 *
 * 支払うのは移動するプレイヤーである。コストとしてカードのゾーン移動や向きの変化を要求
 * する場合、支払うプレイヤーのゾーンにあるカードでしか支払えない（同 第1部 第3章 1-1）。
 *
 * いま要求できるのはエネルギーをフリーズすることだけである。他のものを要求するテキストが
 * 出てきた時に、その消費者と一緒に足す。
 */
export interface MoveCost {
  /** フリーズするエネルギーの枚数（総合ルール 第2部 第21章 6-5）。 */
  readonly energiesFrozen: number
}

/**
 * ユニットの移動に追加コストを課す常在型能力（総合ルール 第4部 第6章 2-2・2-3）。
 *
 * 置換効果ではない。置換効果を生み出す能力のテキストは「〜する時、かわりに〜」という
 * 語句を含む（同 第13章 1）が、こちらは「〜する時、〜する。そうできないなら、〜できない」
 * という形で、出来事を別の出来事に置き換えてはいない。移動に追加コストが付き、支払えなければ
 * 行えなくなる（同 第1部 第1章 2。「できない」という効果が優先される）だけである。
 *
 * どの移動にコストが付くかはカードの読み方なので、きっかけを見て答えるこの関数で表す
 * （`TriggerCondition` と同じ形）。
 */
export interface MoveCostingAbility {
  readonly kind: '常在型能力'
  /** その移動に課すコスト。課さないなら `undefined`。 */
  readonly moveCost: (duel: DuelView, occasion: MovementOccasion) => MoveCost | undefined
}

/**
 * ユニットの移動を妨げる常在型能力（総合ルール 第3部 第8章 2-5。ADR-0068）。
 *
 * 「隣にいる敵と味方は移動できない」「このカードは１ターンに１回しか移動できない」のように、
 * 移動そのものを行えなくする。追加コストを課す `MoveCostingAbility` とは別で、コストを
 * 払えるかどうかではなく、その移動を行えるかどうかを返す。
 *
 * 妨げるのは移動の行動だけである。効果でスクエアからスクエアへ置くことは移動ではない
 * （同）ので、妨げない。どの移動を妨げるかはカードの読み方なので、きっかけを参照して返すこの
 * 関数で表す（`MoveCostingAbility` と同じ）。
 */
export interface MovePreventingAbility {
  readonly kind: '常在型能力'
  /** その移動を妨げるなら `true`。 */
  readonly preventsMove: (duel: DuelView, occasion: MovementOccasion) => boolean
}

/**
 * 継続効果が与える、移動を妨げる常在型能力（総合ルール 第4部 第12章 5-2 の(2)）。
 *
 * キーワード能力ではないので、画面に表示できる名前が無い。与えられた誘発型能力
 * （`GrantedTriggeredAbility`、ADR-0071）と同じく、能力のテキストを文としてカードの側が渡す。
 * engine は文の中身を参照しない。
 */
export interface GrantedMovePreventingAbility extends MovePreventingAbility {
  readonly description: string
}

/**
 * 継続効果が 1 枚のユニットの移動方向を変更する常在型能力（総合ルール 第4部 第4章、第12章 5-2 の(4)）。
 *
 * 変更の内容と対象はカードごとに違うので、盤面を参照して返すこの関数で表す（`ModifyingAbility` と同じ）。
 * 今の適用の順番は、能力を持つカード自身のデータを変更する効果を先に適用する決まり（総合ルール 第4部 第12章 5-3）を
 * 扱っておらず、今は該当するカードが無いので、自分自身の移動方向を変更する常在型能力を実装する時に、あわせて実装する。
 */
export interface MoveDirectionChangingAbility {
  readonly kind: '常在型能力'
  readonly moveDirectionsChanged: (duel: DuelView) => readonly MoveDirectionModifier[]
}

/**
 * プランによるめくりを置き換える置換効果を生み出す常在型能力
 * （総合ルール 第4部 第13章、第3部 第8章 2-3）。
 *
 * 置換効果を生み出す能力のテキストは「〜する時、かわりに〜」という語句を含む（同
 * 第13章 1）。「〜する時」にあたる置換イベントが、プランによって山札の 1 番上を表返すこと
 * である。置換効果は置換イベントが起きるまで待ち、それを「かわりに」の後に指定されている
 * 別のイベントに置き換える（同 2）。
 *
 * 置換イベントごとに型を分ける。誘発イベントに絞り込みを付けた時（`TriggerCondition`）
 * と同じ理由で、置き換えられるものを 1 つの型にまとめると、置き換えた後に何をするかを表す
 * 語彙を engine が持つことになり、カードのためのルールが engine に漏れる（ADR-0002）。
 * 置き換えられる出来事が増えるたびに、その出来事に合った形の型を足す。
 *
 * 常在型能力が生み出した置換効果は、その能力が存在する限り、置換イベントが起きるたびに
 * 何度でも置換する（同 3）。
 */
export interface PlanReplacingAbility {
  readonly kind: '常在型能力'
  /**
   * 「かわりに〜が出るまでめくる」の、めくるのをやめるカード。
   *
   * 繰り返すこと自体は engine の持ち分で、何が出たら止まるかがカードの読み方である。
   * 山札が尽きればそこで止まる。実行できない行動は実行されない（総合ルール 第1部
   * 第1章 3）。
   *
   * 置き換えるかどうかは支配者が選ぶ。いま書けるテキストが「〜してよい」の形だからで、
   * 選ばせるかどうかを能力の側が持ってはいない。選べないテキストが出てきた時に足す。
   */
  readonly turnsUpUntil: (card: Card) => boolean
  /**
   * 置換効果が働く条件（「自分の手札が１枚以下なら、かわりに〜」の「〜なら」）。省略すれば無条件。
   *
   * プランをしてカードをめくる時の盤面で、`duel` から取得して判定する。支配者は `duel.controller`、
   * 能力を持つユニット自身は `duel.self()` である。満たされていなければ、この置換効果は候補にも
   * ならず、ふつうに山札の 1 番上を 1 枚めくる。
   */
  readonly condition?: TriggerRequirement
}

/**
 * 起動型能力を起動できる時（総合ルール 第4部 第2章 4）。
 *
 * どの時に起動できるかは engine が持つ。能力はここにある値を 1 つ名指しするだけで、
 * その値が何を指すかを決めるのは engine の側である。取りうる時は数えられるほどしか無いので、
 * 盤面を見て答える述語にはしない（`CREATED_TRIGGERS` と同じ形）。
 *
 * `'優先権を持っている時'` はキーワード能力「勇気」が既定を上書きしたものである（同 第5部
 * 第2章 2「自分のメインフェイズ中に限らずいつでも……優先権を持った時に」）。「いつでも」と
 * 書かないのは、優先権は要るためである。値を足すのは、それを書くカードが出た時である。
 */
export const ACTIVATION_TIMINGS = ['自分のメインフェイズ', '優先権を持っている時'] as const

export type ActivationTiming = (typeof ACTIVATION_TIMINGS)[number]

/**
 * 起動型能力を起動するために支払うコスト（総合ルール 第4部 第2章 1）。
 *
 * 起動型能力のテキストは「［コスト］ 効果」という書式で書かれ、［ ］でくくられたコストを
 * すべて支払わなければならない（同 1）。支払うのは能力を起動するプレイヤーであり、コストと
 * してカードのゾーン移動や向きの変化を要求する場合、そのプレイヤーのゾーンにあるカードか、
 * そのプレイヤーが支配しているカードでしか支払えない（同 第1部 第3章 1-1）。
 *
 * `MoveCost` と同じ育て方をする。いま要求できるものだけを持ち、他のものを要求するテキストが
 * 出てきた時に、その消費者と一緒に足す。
 */
export interface ActivationCost {
  /**
   * フリーズするエネルギーの枚数（総合ルール 第2部 第21章 6-5）。
   *
   * その能力を持つカードと同じ色のエネルギーで支払う（同 第2部 第20章 1-3 と同じ読み方で、
   * 無色のカードなら色を問わない）。レベルの支払い（`cost.ts` の `payEnergyCost`）とは別で、
   * 枚数はレベルではなくテキストが決める。
   */
  readonly energiesOfOwnColor: number
  /**
   * その能力を持つカード自身を捨札に置くか。
   *
   * 支払うのはコストなので、効果が解決される時にはもうそのカードは捨札にある。スクエアを
   * 離れた発生源として扱われる（`resolve.ts` の `duelView`、総合ルール 第4部 第8章 2-5）。
   */
  readonly discardsSelf: boolean
  /**
   * 味方を 1 枚選んでフリーズするコストの、選べる味方の条件（ADR-0088）。無ければ、味方を
   * フリーズするコストは無い。
   *
   * 渡されるのは、継続効果を適用した後のデータを持つ味方と、その能力を持つユニット自身である。
   * 「他の〜の味方」は、自身を除く条件をここに書く。リリース状態かどうかは、engine が確認する
   * （すでにフリーズ状態のカードはフリーズできない、総合ルール 第2部 第24章 1-1）ので、
   * 条件に書かなくてよい。
   */
  readonly freezesAlly?: (ally: UnitOnSquare, self: UnitOnSquare) => boolean
}

/**
 * カードが持つ起動型能力（総合ルール 第4部 第2章）。
 *
 * ルールが認める起動型能力として「プランする」「ユニットを移動する」がある（同 3）が、
 * そちらは行動として実装してある（`action.ts` の `plan`、`move.ts` の `moveUnit`）。ここに
 * あるのはカードのテキストが定義する側である。
 *
 * バンクを使用しない（同 5）。コストを支払ったらその場で解決される。誘発型能力のように
 * `TriggeredInstance` になって盤面に積まれることはない。
 *
 * 起動できるのはそのカードの支配者だけである（同 2）。
 */
export interface ActivatedAbility {
  readonly kind: '起動型能力'
  readonly timing: ActivationTiming
  readonly cost: ActivationCost
  readonly effect: Effect
}

/**
 * キーワード能力「勇気」（総合ルール 第5部 第2章）。
 *
 * 「勇気－Ｘ」は「手札にある時に効果を発揮する常在型能力であり、同時に、条件を満たした時に
 * 起動できる起動型能力」である（同 1）。効果を持つので `ActivatedAbility` の仲間だが、
 * 起動する経路が別なので別の型にしている（`courage.ts` の `activateCourage`）。
 *
 * - 手札にある間だけ働く。ユニットのテキストがスクエアにある間だけ有効になる一般則
 *   （同 第4部 第7章 10）の例外であり、その規定を持っているのは「勇気」自身である
 * - 起動できるのは、起動条件が満たされて権利を得ている間だけである（同 第5部 第2章 2）
 * - 効果の対象は「その味方エリアか中央エリアに置かれた相手のユニット」で、起動条件を
 *   満たしたできごとから決まる。盤面への問い合わせでは取れないので engine が手渡す
 *
 * 効果そのものを持たないのは、テキストがキーワードによって決まっているためである。カードごとに
 * 違うのはＸだけなので、それだけを持つ。何をするかは `courage.ts` が知っている（「夢」
 * 「元気」などと同じく、ルールの側が能力を見に行く形）。
 *
 * `kind` が `ActivatedAbility` と同じなのは、種類としてはどちらも起動型能力だからである
 * （同 1）。走査する側は `keyword` の有無で見分ける（`card.ts` の `activatedAbilitiesOf`）。
 */
export interface CourageAbility {
  readonly kind: '起動型能力'
  readonly keyword: '勇気'
  /** 「勇気－Ｘ」のＸ。置かれた相手のユニットに与えるダメージ。 */
  readonly amount: number
  readonly timing: ActivationTiming
  readonly cost: ActivationCost
}

/**
 * 作成された誘発型能力が誘発するできごと（総合ルール 第4部 第3章 4）。
 *
 * カードが持つ誘発型能力の誘発イベント（`TRIGGER_EVENTS`）と違い、誰のターンかまで
 * 含んだ 1 つの値である。カードのテキストは「次のあなたのターンの終わりに」のように、
 * できごとと、それが誰のターンで起こるかを一続きに書くためである。
 *
 * 誘発イベントに絞り込みの述語（`TriggerCondition`）を添える形は採らない。ターンに
 * まつわるできごとで「誰の」が付きうる組み合わせは数えられるほどしかなく、述語にすると
 * 書ける形が広がりすぎるためである。ここに無いものは、それを書くカードと一緒に足す。
 *
 * 「次の」はここに含まれない。特別に規定された期限が無ければ、次にこのできごとが起こった
 * 時に 1 度だけ誘発する（同 4）ので、engine の側で決まる。
 *
 * 「ターンの終わり」は、誰のターンとも書かれていないテキスト（「そのターンの終わりに」）を
 * 表す。能力が作成されたターンの終わりにだけ誘発し、誘発しないままそのターンが終われば
 * 取り除かれる（ADR-0058）。「あなたのターンの終わり」は、次に来る自分のターンの終わりに
 * 誘発する。
 */
export const CREATED_TRIGGERS = [
  'あなたのターンの終わり',
  'ターンの終わり',
  // 支配者のスマッシュゾーンにカードが置かれるたびに誘発する（ADR-0065）。期限を持つ能力が使う。
  'あなたのカードがスマッシュゾーンに置かれた時',
] as const

export type CreatedTrigger = (typeof CREATED_TRIGGERS)[number]

/**
 * カードや能力によって作成された誘発型能力（総合ルール 第4部 第3章 4）。
 *
 * カードに書かれている誘発型能力（`TriggeredAbility`）とは別の型にしている。あちらは
 * カードが持ち、スクエアにある間だけ有効になるが、こちらはどのカードにも書かれておらず、
 * 作られた時点から盤面が直接持つ（`duel.ts` の `CreatedAbility`）。発生源のカードが無いので
 * `DuelView.self` も持たない。
 *
 * 影響を与える対象のカードは、能力ではなく作られたもの（同）の側が持つ。同じ能力でも作られる
 * たびに対象が違うためで、これはカードのテキストが定義する部分ではない。
 *
 * 影響を与える対象がどこにあるかは `place` で決まり、効果が受け取る対象の型もそれで決まる
 * （ADR-0057）。作成に使った関数が `place` を決める。
 */
export type CreatedTriggeredAbility = CreatedOnSquareAbility | CreatedInDiscardPileAbility | CreatedUntargetedAbility

/** 対象がスクエアにいるユニットである、作成された誘発型能力（`createTriggeredAbility`）。 */
export interface CreatedOnSquareAbility {
  readonly kind: '作成された誘発型能力'
  readonly place: 'スクエア'
  readonly trigger: CreatedTrigger
  /**
   * 何をするかの文（ADR-0063）。カードのテキストと同じ、支配者の行動として書く。影響を与える対象のカードを
   * 目的語（「〜を」）にした時に続く述語で、対象は含めない（「手札に加える」）。画面がログの行とカードの
   * 詳細に、誘発する時を表す言葉と対象のカードの名前を組み合わせて表示する。
   */
  readonly description: string
  readonly effect: CreatedAbilityEffect
}

/** 対象が捨札にあるカードである、作成された誘発型能力（`createTriggeredAbilityForDiscardedCard`）。 */
export interface CreatedInDiscardPileAbility {
  readonly kind: '作成された誘発型能力'
  readonly place: '捨札'
  readonly trigger: CreatedTrigger
  /**
   * 何をするかの文（ADR-0063）。カードのテキストと同じ、支配者の行動として書く。影響を与える対象のカードを
   * 目的語（「〜を」）にした時に続く述語で、対象は含めない（「手札に加える」）。画面がログの行とカードの
   * 詳細に、誘発する時を表す言葉と対象のカードの名前を組み合わせて表示する。
   */
  readonly description: string
  readonly effect: CreatedDiscardAbilityEffect
}

/**
 * 対象を持たない、作成された誘発型能力（`createUntargetedTriggeredAbility`。ADR-0065）。
 *
 * 影響を与える特定のカードが無いので、効果は対象を受け取らず、総合ルール 第4部 第3章 4-1 の消滅も無い。
 * 期限を持てば、期限まで誘発イベントが起きるたびに誘発する。
 */
export interface CreatedUntargetedAbility {
  readonly kind: '作成された誘発型能力'
  readonly place: 'なし'
  readonly trigger: CreatedTrigger
  /** 何をするかの文（ADR-0063）。対象のカードが無いので、「〜を」に続く述語ではなく、行動の文そのものを書く。 */
  readonly description: string
  /** 期限。無ければ、次に誘発イベントが起こった時に 1 度だけ誘発する。 */
  readonly duration?: Duration | undefined
  readonly effect: CreatedUntargetedAbilityEffect
}

/**
 * テキストによって決められた、カードが行うことまたは行えること
 * （総合ルール 第4部 第1章 1）。
 *
 * 能力には起動型・誘発型・常在型の 3 つがある（同 2）。常在型は「夢」「元気」「信頼」「根性」と、継続効果を
 * 生み出すもの（ＢＰの変更・属性の追加）、置換効果を生み出すもの、移動に追加コストを課す
 * ものがある。「希望」はそのどれでもない特別な能力である（同 第5部 第3章 1）。
 */
export type Ability =
  | ActivatedAbility
  | CourageAbility
  | TriggeredAbility
  | DreamAbility
  | PepAbility
  | TrustAbility
  | GutsAbility
  | DeterminationAbility
  | HopeAbility
  | ModifyingAbility
  | FriendshipAbility
  | AttributeAddingAbility
  | AbilityGrantingAbility
  | PlanReplacingAbility
  | MoveCostingAbility
  | MovePreventingAbility
  | MoveDirectionChangingAbility

/**
 * 誘発型能力を 1 つ書く。
 *
 * 3 番目の引数は、絞り込みの述語（`when`）そのものか、名前を付けた
 * `{ when, condition }` のどちらか。
 *
 * - `triggeredAbility(event, effect, when)`: 誘発イベントを満たしたうえで `when` が真の
 *   時だけ誘発する。渡せるのはきっかけを持つ誘発イベント（`TriggerOccasion`）に対してだけで、
 *   持たない誘発イベントに渡すとコンパイルエラーになる
 * - `triggeredAbility(event, effect, { condition })`: 条件付誘発型能力になる
 *   （総合ルール 第4部 第7章 8）。`{ when, condition }` で両方を渡すこともできる
 *
 * 位置で並べると述語どうしを取り違えるので、2 つを一緒に渡す時は名前を付けて渡す。
 */
export function triggeredAbility<Event extends TriggerEvent>(
  event: Event,
  effect: EffectFor<Event>,
  options?: WhenFor<Event> | TriggeredAbilityOptions<Event>,
): TriggeredAbility {
  // 述語が受け取るきっかけは誘発イベントごとに絞ってある（`WhenFor`）。能力として持つ
  // 側は、どのイベントのものかを忘れて、きっかけの和集合で呼ぶ（`trigger.ts`）。
  const { when, condition } = (
    typeof options === 'function' ? { when: options } : (options ?? {})
  ) as TriggeredAbilityOptions<TriggerEvent>
  return {
    kind: '誘発型能力',
    event,
    effect: effect as Effect,
    ...(when === undefined ? {} : { when: when as unknown as TriggerCondition }),
    ...(condition === undefined ? {} : { condition }),
  }
}

/**
 * 継続効果が与える誘発型能力（総合ルール 第4部 第12章 5-2 の(2)、ADR-0071）。
 *
 * 書かれた誘発型能力に、画面に表示するための文を追加したものである。効果は関数で、画面に見せられる
 * 情報を持たない。作成された誘発型能力（ADR-0063）と同じく、能力のテキストを文としてカードの側が
 * 渡す。engine は文の中身を参照しない。
 */
export interface GrantedTriggeredAbility extends TriggeredAbility {
  readonly description: string
}

/**
 * 与える誘発型能力を 1 つ実装する。引数は `triggeredAbility` と同じで、先頭に表示のための文を取る。
 */
export function grantedTriggeredAbility<Event extends TriggerEvent>(
  description: string,
  event: Event,
  effect: EffectFor<Event>,
  options?: WhenFor<Event> | TriggeredAbilityOptions<Event>,
): GrantedTriggeredAbility {
  return { ...triggeredAbility(event, effect, options), description }
}

/**
 * 起動型能力を 1 つ書く。
 *
 * 起動できる時（`ACTIVATION_TIMINGS`）は engine が持つ値の 1 つを名指しする。いまは既定の
 * 1 つしか無いので省略でき、渡すのはそれ以外の時に起動できるカードが出てからになる。
 */
export function activatedAbility(
  cost: ActivationCost,
  effect: Effect,
  timing: ActivationTiming = '自分のメインフェイズ',
): ActivatedAbility {
  return { kind: '起動型能力', timing, cost, effect }
}

/**
 * 「勇気－Ｘ」を 1 つ書く。カードごとに違うのはＸだけなので、それだけを受け取る。
 *
 * 起動できる時（総合ルール 第5部 第2章 2「自分のメインフェイズ中に限らずいつでも……優先権を
 * 持った時に」）とコスト（「このカードと同じ色のエネルギーを１支払い、このカードを捨札に
 * する」）は、キーワードによって決まっているのでここで埋める。
 */
export function courage(amount: number): CourageAbility {
  return {
    kind: '起動型能力',
    keyword: '勇気',
    amount,
    timing: '優先権を持っている時',
    cost: { energiesOfOwnColor: 1, discardsSelf: true },
  }
}

/** 「夢」。何回書いても同じものなので 1 つを使い回す。 */
export const dream: DreamAbility = { kind: '常在型能力', keyword: '夢' }

/** 「元気」。「夢」と同じく 1 つを使い回す。 */
export const pep: PepAbility = { kind: '常在型能力', keyword: '元気' }

/** 「信頼」。「夢」と同じく 1 つを使い回す。 */
export const trust: TrustAbility = { kind: '常在型能力', keyword: '信頼' }

/** 「根性」。「夢」と同じく 1 つを使い回す。 */
export const guts: GutsAbility = { kind: '常在型能力', keyword: '根性' }

/** 「決意」。「夢」と同じく 1 つを使い回す。 */
export const determination: DeterminationAbility = { kind: '常在型能力', keyword: '決意' }

/**
 * キーワード能力「気合」（総合ルール 第5部 第9章）。
 *
 * 「このカードが登場した時、あなたは1000 ダメージを受ける」という誘発型能力である
 * （同 1・2）。ここまでのキーワード能力と違って専用の型を持たないのは、種類も効果も
 * 誘発型能力そのものだからである。「夢」などが専用の型を必要としたのは、効果を持たず、
 * ルールの側が能力の有無を見に行く必要があったためで、「気合」にはその必要が無い。
 *
 * ダメージを受けるのは能力の支配者（「あなた」）であって、相手ではない。
 *
 * この効果によってスマッシュ判定が発生する（同 3）が、それはダメージが 1000 以上に
 * なったことをルールエフェクトが見て始めるもの（同 第4部 第14章 4-12）であり、この能力が
 * 自分で始めるわけではない。
 *
 * 「夢」と同じく、何回書いても同じものなので 1 つを使い回す。
 */
export const spirit: TriggeredAbility = {
  ...triggeredAbility('登場した時', function* (duel) {
    yield* damagePlayer(duel.controller, 1000)
  }),
  keyword: '気合',
}

/**
 * キーワード能力「才気」（総合ルール 第5部 第10章）。
 *
 * 「このカードが登場した時、相手は手札を１枚選んで捨てる」という誘発型能力である（同 2）。
 * 「気合」と同じく専用の型を持たず、誘発型能力を 1 つ使い回す。
 *
 * 捨てるカードを選ぶのは相手で（同 2。ランダムには捨てない、ADR-0052）、相手の手札が 1 枚以下なら
 * 聞かずにあるだけ捨てる。
 */
export const wit: TriggeredAbility = {
  ...triggeredAbility('登場した時', function* () {
    yield* discardOpponentHand(1)
  }),
  keyword: '才気',
}

/** 「希望―［効果］」を 1 つ書く。効果はカードごとに違うので受け取る。 */
export function hope(effect: Effect): HopeAbility {
  return { kind: '特別な能力', keyword: '希望', effect }
}

/** ＢＰ・ＳＰを変更する常在型能力を 1 つ書く。変更の内容はカードごとに違うので受け取る。 */
export function modifying(modifiers: PassiveModifiersFromBoard): ModifyingAbility {
  return { kind: '常在型能力', modifiers }
}

/**
 * プランによるめくりを「〜が出るまでめくる」に置き換える常在型能力を 1 つ書く。
 * 止まる条件はカードごとに違うので受け取る。置換効果が働く条件があるテキストは、第 2 引数で渡す。
 */
export function planReplacing(
  turnsUpUntil: (card: Card) => boolean,
  condition?: TriggerRequirement,
): PlanReplacingAbility {
  return { kind: '常在型能力', turnsUpUntil, ...(condition === undefined ? {} : { condition }) }
}

/**
 * ユニットの移動に追加コストを課す常在型能力を 1 つ書く。
 * どの移動にいくら課すかはカードごとに違うので受け取る。
 */
export function moveCosting(
  moveCost: (duel: DuelView, occasion: MovementOccasion) => MoveCost | undefined,
): MoveCostingAbility {
  return { kind: '常在型能力', moveCost }
}

/**
 * ユニットの移動を妨げる常在型能力を 1 つ実装する。
 * どの移動を妨げるかはカードごとに違うので受け取る。
 */
export function movePreventing(
  preventsMove: (duel: DuelView, occasion: MovementOccasion) => boolean,
): MovePreventingAbility {
  return { kind: '常在型能力', preventsMove }
}

/** 与える、移動を妨げる常在型能力を 1 つ実装する。引数は `movePreventing` に、表示のための文を先頭に追加したもの。 */
export function grantedMovePreventingAbility(
  description: string,
  preventsMove: (duel: DuelView, occasion: MovementOccasion) => boolean,
): GrantedMovePreventingAbility {
  return { ...movePreventing(preventsMove), description }
}

/** 移動方向を変更する常在型能力を 1 つ実装する。対象と方向はカードごとに違うので受け取る。 */
export function moveDirectionChanging(
  moveDirectionsChanged: (duel: DuelView) => readonly MoveDirectionModifier[],
): MoveDirectionChangingAbility {
  return { kind: '常在型能力', moveDirectionsChanged }
}

/** 属性を加える常在型能力を 1 つ書く。加える内容はカードごとに違うので受け取る。 */
export function attributeAdding(
  attributesAdded: (duel: DuelView) => readonly AttributeAddition[],
): AttributeAddingAbility {
  return { kind: '常在型能力', attributesAdded }
}

/** 能力を与える常在型能力を 1 つ実装する。与える先と能力はカードごとに違うので受け取る。 */
export function abilityGranting(
  abilitiesGranted: (duel: DuelView) => readonly GrantModifier[],
): AbilityGrantingAbility {
  return { kind: '常在型能力', abilitiesGranted }
}

/**
 * キーワード能力「友情」（総合ルール 第5部 第5章）。
 *
 * 「友情－Ｘ」は「このカードの上下左右の隣のスクエアにあるすべての味方のＢＰ＋Ｘ」という
 * 常在型能力である（同 1・2）。斜めに接しているスクエアには影響を与えない（同 3）。
 *
 * 種類も内容も「ＢＰを変更する常在型能力」そのものなので、専用の型が持つのは名前
 * （`FriendshipAbility`）だけである。「夢」などは、効果を持たず、ルールの側が能力の有無を
 * 見に行く必要があって専用の型を持ったが、「友情」は、他の効果（「他の、友情を持つ味方の
 * ＢＰを＋Ｎ」）が能力の有無を見に行く必要があって名前を持つ。
 *
 * 自分自身は影響を受けない。自分がいるのは隣のスクエアではないので、隣接で絞った時点で
 * 外れる。テキストが「他の」と書いていないのは、書く必要が無いからである。
 *
 * 返す能力は `keyword: '友情'` を持つ。ＢＰの変更としての動きは、`modifying` で書いた
 * ものと変わらない。
 */
export function friendship(amount: number): FriendshipAbility {
  return {
    ...modifying((duel) => {
      const self = duel.self()
      if (self === undefined) return []

      const adjacent = squaresAdjacent(self.square).map(indexOfSquare)
      return duel
        .allies()
        .filter((ally) => adjacent.includes(indexOfSquare(ally.square)))
        .map((ally) => bpPlus(ally, amount))
    }),
    keyword: '友情',
  }
}

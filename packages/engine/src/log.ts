import type { CreatedTrigger } from './ability.js'
import type { BattleStep } from './battle.js'
import { BATTLE_SPACE, isArea, rowOfArea } from './board.js'
import type { MoveDirection, Square, SquareIndex } from './board.js'
import type { CardId, DuelResult, DuelState, MovedFrom } from './duel.js'
import { loggedChangeOf } from './effect.js'
import type {
  Duration,
  Instruction,
  LoggedContinuousChange,
  MayAction,
  SquarePlaceAction,
  ZonePlaceAction,
} from './effect.js'
import type { LegalAction } from './legal-action.js'
import type { Orientation, OrientedZone } from './orientation.js'
import { seenByOf } from './perspective.js'
import type { Player } from './player.js'
import type { ChoicePurpose } from './resolve.js'
import type { SmashJudgmentStep } from './smash.js'
import type { Phase } from './turn.js'
import type { PlayerZone } from './zone.js'

/**
 * 能力がどの経路で解決されたか（#104）。
 *
 * 「発動」はトラップの言葉である（総合ルール 第2部 第20章 3-10）。起動型能力の「起動」
 * （同 第4部 第2章 1）や誘発型能力の「誘発」（同 第3章 2）と取り違えると別のことを指す。
 * どれであるかを知っているのはエンジンだけなので、画面に推測させずここで持つ。
 */
export type ResolutionVia =
  /** 誘発型能力がバンクから解決された（総合ルール 第4部 第3章 2、第2部 第21章 11-3）。 */
  | '誘発'
  /** トラップが発動された（同 第2部 第20章 3-10）。 */
  | '発動'
  /** 起動型能力が起動された（同 第4部 第2章 1）。「勇気」も起動型能力である（同 第5部 第2章 1）。 */
  | '起動'
  /** ストラテジー・超必殺ストラテジー！がプレイされて解決された（同 第2部 第20章 2-3）。 */
  | 'プレイ'
  /** 「希望」がバンクを使用せずただちに解決された（同 第5部 第3章 1）。 */
  | '希望'

/**
 * 進行がどこまで来ているか——何ターン目の、誰の、どのフェイズか（#133）。
 *
 * `Turn`（`turn.ts`）をそのまま持たない。優先権や連続放棄の途中経過は「いまどこを進んで
 * いるか」ではなく、ログに凍らせても読む相手がいないためである。
 */
export interface Progress {
  /** 通算のターン数（`turn.ts` の `Turn.number`）。 */
  readonly turn: number
  /** そのターンを持つプレイヤー。 */
  readonly active: Player
  readonly phase: Phase
}

/**
 * できごとが起きた時に進行していた特別な手順 1 つ（総合ルール 第3部 第4章 2、#133）。
 *
 * バトルもスマッシュ判定も、フェイズの中で始まって終わる手順であり、その間に起きたことは
 * 「その手順の中で起きたこと」である。できごとの型を 1 つずつ広げない。 どの手順の中に
 * いるかは盤面が知っている（`proceduresOf`）ので、`record` が押せば、バトルダメージや
 * ルールでの捨札のような既存のできごとにもそのまま付く。
 */
export type Procedure =
  /** バトル（総合ルール 第3部 第11章 1）。 */
  | { readonly kind: 'バトル' }
  /** スマッシュ判定（同 第17章 1）。誰の判定かで、入れ子になった判定どうしを見分けられる。 */
  | { readonly kind: 'スマッシュ判定'; readonly player: Player }

/**
 * 盤面に起きたできごとの記録（ADR-0011、#95）。
 *
 * 盤面は「その時点のこと」しか持たない。そこへ至る道筋——相手が何を行ったか、ルールが何を
 * したか、効果が何を選んだか——は、盤面を見比べても分からない。それを残す場所がここになる。
 *
 * `DuelState` の一部として持つ。 エンジンは I/O を持てない（ADR-0001）ので、できごとを
 * 外へ知らせる口を生やすことはできない。盤面に積んでおけば、盤面と同じ道（射影 → 通信）で
 * 届き、入り直した人にも同じものがそのまま届く（ADR-0009）。
 *
 * 行動をやり直して適用する形（ADR-0008）と噛み合っている。同じ盤面と同じ答えの並びからは
 * 同じログが積まれるので、選択のたびにやり直しても二重に積まれることはない。
 *
 * カードは識別子で指し、見えていなければ名指ししない。 どのカードを見てよいかを決めるのは
 * 射影（`perspective.ts` の `seesFace`）ひとつであり、ここでは判断しない。
 */
export type DuelEvent =
  /**
   * プレイヤーが行動を 1 つ行った。
   *
   * `LegalAction` をそのまま持たない。見えないカードを名指ししないためには、カードを指す
   * ところを落とせる必要がある（`LegalAction` は必ず識別子を持つ）ためである。行動が指した
   * ものはカード 1 枚とスクエア 1 つに収まるので、その 2 つだけを持つ。
   */
  | {
      readonly kind: '行動した'
      readonly player: Player
      readonly action: LegalAction['kind']
      /** その行動が指したカード。指していないか、見えていなければ `undefined`。 */
      readonly card: CardId | undefined
      /** その行動が指したスクエア。指していなければ `undefined`。 */
      readonly square: Square | undefined
      /**
       * 「決意」を使用してプレイした時だけ持つ（ADR-0087）。使用しなかった手と他の手は、
       * プロパティを持たない。プレイの仕方は両プレイヤーに公開される情報である。
       */
      readonly determination?: true
    }
  /**
   * 能力を 1 つ解決し始めた（総合ルール 第4部 第8章 2）。
   *
   * バンクを経由する解決（同 第2部 第21章 11-3）に限らない。プレイ・発動・起動・希望も、
   * バンクを使わずただちに解決される（同 第2部 第20章 2-3・3-10、第4部 第2章 5、
   * 第5部 第3章 1）だけで、解決であることに変わりはない。
   */
  | {
      readonly kind: '能力を解決した'
      readonly controller: Player
      readonly via: ResolutionVia
      /** 発生源のカード。持たないか、見えていなければ `undefined`。 */
      readonly source: CardId | undefined
    }
  /**
   * 条件付誘発型能力が、解決する時に誘発条件を満たしておらず、無効化された（総合ルール
   * 第4部 第7章 8）。
   *
   * 効果は実行されないので `能力を解決した` も `命令を実行した` も残らない。このできごとが
   * 無いと、バンクにあった能力が何も言わずに消えたように見える。無効化が起こりうるのは
   * バンクを経由する誘発型能力だけなので、経路は持たない。
   */
  | {
      readonly kind: '能力が無効化された'
      readonly controller: Player
      /** 発生源のカード。見えていなければ `undefined`。 */
      readonly source: CardId | undefined
    }
  /** 効果が命令を 1 つ実行した（総合ルール 第4部 第1章 1）。 */
  | {
      readonly kind: '命令を実行した'
      readonly controller: Player
      readonly instruction: LoggedInstruction
      /**
       * 命令を実行する前に、スクエアにいたユニットの数を、支配者ごとに持つ（総合ルール 第2部 第21章 8-2）。
       *
       * ユニットを 1 体ずつ指す命令（ダメージ・破壊・向き・継続効果の作成）にだけ付く。エネルギーの向きを変更した行には
       * 付かない（エネルギーは「敵」「味方」に含まれない）。画面は、まとめて対象に
       * なった効果が、その解決の時点で敵（味方）の全部に及んだかを、この数で判断する（「敵全員」）。ログは、
       * 後の盤面から行を組み立てるので、倒れて場を離れた後では、解決の時点に場にいた数を取得できない。
       * 場のユニットの数は公開情報である。古いサーバのログには無い。
       */
      readonly unitsOnSquares?: Readonly<Record<Player, number>>
    }
  /** プレイヤーがダメージを受けた（総合ルール 第3部 第9章 1）。 */
  | { readonly kind: 'ダメージを受けた'; readonly player: Player; readonly amount: number }
  /**
   * コストとして、カードをフリーズして支払った（総合ルール 第1部 第2章 3-2、第2部
   * 第24章 1、第4部 第2章 1、第3部 第8章 2-3、第4部 第6章 2-2）。
   *
   * フリーズしたカードは、エネルギーゾーンだけでなくスマッシュゾーンにもありうる
   * （プランのコスト、同 第2部 第21章 7-5）。`zone` は必ず持つ。 どちらのゾーンを
   * 使ったかはフリーズしたカードの枚数から誰でも分かる公開情報（同 第2部 第23章 1-1）
   * だが、`card` はそうではない——エネルギーゾーンのカードは表向きで公開情報だが、
   * スマッシュは裏向きで持ち主からも見られない（同 7-3）ので、`スマッシュゾーン` から
   * 支払った時の `card` は常に `undefined` になる。`purpose` はどのコストかを画面に
   * 伝えるためだけに持つ（`resolve.ts` の `ChoicePurpose` と同じ考え方）。
   */
  | {
      readonly kind: 'コストを支払った'
      readonly player: Player
      /** `スクエア` は、起動型能力のコストとして味方をフリーズした時（ADR-0088）。 */
      readonly zone: 'エネルギーゾーン' | 'スマッシュゾーン' | 'スクエア'
      readonly card: CardId | undefined
      readonly purpose: ChoicePurpose
    }
  /**
   * プランして山札の 1 番上をめくった（総合ルール 第3部 第8章 2-3）。
   *
   * すでにプランゾーンにカードがあったなら、それを捨札に置いてから次のカードをめくる
   * （同、CONTEXT.md「プランする」）ので、その 2 つを 1 つのできごとにまとめて持つ。
   * `card` は山札が尽きていれば `undefined`（同 第1部 第1章 3）。`discarded` は、めくる前の
   * プランゾーンにカードが無ければ `undefined`。
   */
  | {
      readonly kind: 'プランをめくった'
      readonly player: Player
      readonly card: CardId | undefined
      readonly discarded: CardId | undefined
    }
  /**
   * 希望ステップで、山札の 1 番上をスマッシュゾーンに表向きで置いた（総合ルール 第3部
   * 第19章 1）。
   *
   * 表向きなのはここだけの間で、確定ステップで裏返されればスマッシュとして誰からも
   * 見えなくなる（同 第20章 1、`smash.ts` の `SmashJudgment.faceUp`）。それでも、この
   * できごとは `card` と `name` を落とさず持ち続ける。他のできごとと違い、名前を「いま」
   * の見え方から引かない。 裏返された後に見えなくなるのは「これから先」の話であって、
   * すでに公開された事実を無かったことにはしない（`perspective.ts` の `projectEvent`）。
   * 山札が空で置けなければここへは来ない（`smash.ts` の `beginHopeStep`）ので、常に何かを
   * 指す。
   */
  | { readonly kind: '希望ステップでめくった'; readonly player: Player; readonly card: CardId; readonly name: string }
  /**
   * 確定ステップで、希望ステップに表向きで置いたカードを裏返した（総合ルール 第3部 第20章 1）。
   *
   * `name` は裏返したカードの名前で、裏返すカードが無かった時は `undefined` である。希望の効果で、
   * 表向きのカードがスマッシュゾーンを離れた時がそれにあたる。
   *
   * 名前は `希望ステップでめくった` と同じく焼き込んで持つ。裏返した後は誰からも見えないので、
   * 盤面から取得し直せない。カード（`CardId`）は持たない。この行が名指しする先は無く、名前で足りる。
   *
   * `smashes` は、裏返した後のそのプレイヤーのスマッシュの数である。裏返すカードが無かった時は、
   * その時点の数である。画面が後からログをたどって算出することはできない。スマッシュは、効果で
   * 捨札へ置かれるなどしても増減し、そのすべてがログに数として残るわけではないためである。
   *
   * 両方のプレイヤーが同時に確定ステップを処理する場合（同 1-1）は、プレイヤーごとに 1 件ずつ、
   * アクティブプレイヤーの分を先に積む。いまスマッシュ判定は 1 人にしか発生しない
   * （`smash.ts` の `startSmashJudgmentIfAny`）ので、1 件だけである。
   */
  | {
      readonly kind: '確定ステップで裏返した'
      readonly player: Player
      readonly name: string | undefined
      readonly smashes: number
    }
  /**
   * 進行が次のフェイズへ移った（総合ルール 第3部 第4章 4・6、#133）。
   *
   * ターンの境目も 1 件である。 エンジンにとってターンが変わることは「次のフェイズが
   * 無いのでもう一方のプレイヤーの最初のフェイズへ行く」という 1 つの遷移でしかない
   * （`progress.ts` の `turnAfter`）。2 件に割ると、同時に起きたことの前後関係をログの並びと
   * して作ることになり、新しい順に出る画面（#111）では逆さに見える。何行で見せるかは
   * 画面の側で決める（`view-model.ts` の `logLines`）。ターンの境目を 2 行に割っても、
   * 1 件のできごとから作られている限り並びは狂わない。
   *
   * `to` は行き着いた先をそのまま持つ。とばされるフェイズがある（同 5）ので、`from` の
   * 次に並んでいるフェイズとは限らない。
   *
   * リカバリーフェイズのやり直し（同 第10章 4）の時は、`from` も `to` も同じターンの同じ
   * フェイズを指す。フェイズは終わっておらず、始めの処理をもう一度行う、という意味である。
   *
   * `from` は、デュエルが始まって最初のターンに入った時だけ `undefined` になる
   * （`setup.ts` の `prepareDuel`、総合ルール 第3部 第2章）。そこには「前」が無い。
   */
  | { readonly kind: '進行が変わった'; readonly from: Progress | undefined; readonly to: Progress }
  /**
   * リリースフェイズの始めに、フリーズ状態のカードをすべてリリースした（総合ルール 第3部
   * 第5章 1、#157）。
   *
   * ゾーンごとに分けて持つ（`ReleasedFromZone`）。リリースするものが無いゾーンは
   * `released` に現れず、どこにも無いフェイズでは積まない。行われなかった処理を「行われ
   * なかった」と書く場所ではないためで、フェイズがあったこと自体は `進行が変わった` が
   * 言っている。
   *
   * 1 件のままにしておく。 リリースは 1 つの特別な行動で、4 つのゾーンから同時に
   * 起こる（同）。ゾーンの数だけできごとに割ると、同時に起きたことの前後関係をログの
   * 並びとして作ってしまう。何行で見せるかは画面の側で決める（`view-model.ts` の
   * `logLines`）——`進行が変わった` でターンの境目を 2 行に割っているのと同じ形である。
   */
  | {
      readonly kind: 'リリースした'
      readonly player: Player
      readonly released: readonly ReleasedFromZone[]
    }
  /**
   * ドローフェイズの始めに、カードを 1 枚引いた（総合ルール 第3部 第6章 1-1、#157）。
   *
   * `card` が `undefined` なのは、引いたカードがそのプレイヤーから見えていなかった時
   * だけである。山札が空で引けなかった時はこのできごと自体が積まれない。
   */
  | { readonly kind: 'カードを引いた'; readonly player: Player; readonly card: CardId | undefined }
  /**
   * リカバリーフェイズの始めに、すべてのカードとすべてのプレイヤーからダメージが取り除かれた
   * （総合ルール 第3部 第10章 1、#157）。
   *
   * 誰のできごとでもない。 両者のカードとプレイヤーからまとめて取り除かれるので、
   * プレイヤーを持たない。どこにもダメージが無ければ積まない。
   */
  | { readonly kind: 'ダメージが取り除かれた' }
  /**
   * リカバリーフェイズの始めに、期限が来た作成された継続効果が終わった（総合ルール 第3部
   * 第10章 1。ADR-0036）。
   *
   * ダメージの除去と同時に起こるが、`ダメージが取り除かれた` とは別のできごととして積む。終わった
   * 効果を、発生した順に「対象・何をいくつ」で持つ。終わる効果が無ければ積まない。
   * ダメージの除去と並べて積むので、どちらか一方だけが起きた時はそちらだけが積まれる。
   *
   * 対象のゾーン移動で取り除かれた時は積まない。カードが場を離れたことは、移動のできごとが
   * 言っている。
   */
  | { readonly kind: '継続効果が終了した'; readonly effects: readonly EndedContinuousEffect[] }
  /**
   * 回復ステップで、プレイヤーが受けたダメージを回復した（総合ルール 第3部 第18章 1、#157）。
   *
   * `amount` は実際に減った量である。回復量は希望ステップの回数から決まる（同）が、
   * 受けているダメージより多く回復することはないので、そのまま持つと減っていない分まで
   * 数えてしまう。0 になるなら積まない。
   */
  | { readonly kind: 'ダメージを回復した'; readonly player: Player; readonly amount: number }
  /** バトルが発生した（総合ルール 第3部 第11章 1）。 */
  | {
      readonly kind: 'バトルが始まった'
      readonly square: Square
      readonly attacker: CardId | undefined
      readonly attacked: CardId | undefined
    }
  /**
   * バトルのステップが始まった（総合ルール 第3部 第11章 3）。
   *
   * 始まりだけを積む。 ステップは一直線に置き換わるので、次の始まりが前の終わりを
   * 兼ねる。最後のステップの終わりは `バトルが終わった` が閉じる。
   */
  | { readonly kind: 'バトルのステップが変わった'; readonly step: BattleStep }
  /** バトルダメージ（総合ルール 第3部 第13章 1・第15章 1）。 */
  | {
      readonly kind: 'バトルダメージを与えた'
      readonly from: CardId | undefined
      readonly to: CardId | undefined
      readonly amount: number
    }
  /**
   * バトルの勝敗が決まった（総合ルール 第3部 第16章 1-1、#160）。
   *
   * バトル終了ステップの開始時に判定される（同）。勝敗によって誘発する能力もその場で
   * 誘発する（同 1）ので、決まった瞬間に積む。 バトルが終わるまで待つと、勝敗の決定後の
   * ルールエフェクト（同 2-1・2-2）で捨札に置かれた行のほうが先に並び、勝った結果として
   * 置かれたことが読み取れなくなる。
   *
   * `winner` は勝者のユニット。引き分けなら `undefined`。
   */
  | { readonly kind: 'バトルの勝敗が決まった'; readonly winner: CardId | undefined }
  /**
   * バトルが終わった（総合ルール 第3部 第16章 3・4）。
   *
   * 勝敗は持たない。 決まったのはバトル終了ステップの始めであって、ここではない
   * （`バトルの勝敗が決まった`）。この行が閉じるのはバトルという手順そのものである。
   */
  | { readonly kind: 'バトルが終わった' }
  /**
   * 処理中のバトルが待機中になった（総合ルール 第3部 第11章 2-1）。
   *
   * バトル中にバトルが発生した場合、先に発生したほうが待機中になり、後から発生したほうが
   * 先に処理される。`スマッシュ判定が待機中になった` と同じ形。待機は盤面に残らない。
   * 待機中かどうかは並び（`DuelState.battles`）の位置でしかなく、後から盤面を見ても、
   * どの時点でどちらが動いていたかは読めない。積んでおかなければ復元できない（ADR-0011）。
   */
  | { readonly kind: 'バトルが待機中になった'; readonly square: Square }
  /** 待機していたバトルが、通常のバトルに戻った（同 2-1）。 */
  | { readonly kind: 'バトルが戻った'; readonly square: Square }
  /**
   * スマッシュ判定が発生した（総合ルール 第3部 第17章 1）。
   *
   * `repeats` は、繰り返される希望ステップと確定ステップの回数（同 3）。始まりと終わりの
   * 両方を積む。 判定はフェイズの中で始まって終わり、終わってもそのフェイズが続くので、
   * 終わりが無いと区切りが閉じない。終わりはステップの並びからも読めない——最後が第何確定
   * ステップかは `repeats` と突き合わせないと決まらないためである。
   */
  | { readonly kind: 'スマッシュ判定が始まった'; readonly player: Player; readonly repeats: number }
  /** スマッシュ判定が終了した（総合ルール 第3部 第17章 3・4）。 */
  | { readonly kind: 'スマッシュ判定が終わった'; readonly player: Player }
  /**
   * スマッシュ判定のステップが始まった（総合ルール 第3部 第17章 3）。
   *
   * `round` は、希望ステップと確定ステップが何回目かである（同 3 の「第１希望ステップ」）。
   * 回復ステップは 1 回だけなので 0。バトルのステップと同じく始まりだけを積み、判定の
   * 終わりは `スマッシュ判定が終わった` が閉じる。
   */
  | {
      readonly kind: 'スマッシュ判定のステップが変わった'
      readonly player: Player
      readonly step: SmashJudgmentStep
      readonly round: number
    }
  /**
   * 処理中のスマッシュ判定が待機中になった（総合ルール 第3部 第17章 2-2）。
   *
   * スマッシュ判定中にスマッシュ判定が発生した場合、先に発生したほうが待機中になり、後から
   * 発生したほうが先に処理される。待機は盤面に残らない。 待機中かどうかは並び
   * （`DuelState.smashJudgments`）の位置でしかなく、後から盤面を見ても、どの時点でどちらが
   * 動いていたかは読めない。積んでおかなければ復元できない（ADR-0011）。
   */
  | { readonly kind: 'スマッシュ判定が待機中になった'; readonly player: Player }
  /** 待機していたスマッシュ判定が、通常のスマッシュ判定に戻った（同 2-2）。 */
  | { readonly kind: 'スマッシュ判定が戻った'; readonly player: Player }
  /** ルールエフェクトによって捨札に置かれた（総合ルール 第4部 第14章 4）。 */
  | { readonly kind: 'ルールで捨札に置かれた'; readonly cards: readonly CardId[] }
  /** 勝敗が決まった（総合ルール 第3部 第3章）。 */
  | { readonly kind: '決着した'; readonly result: DuelResult }

/**
 * 1 つのゾーンからリリースされたカード（`DuelEvent` の `リリースした`、#157）。
 *
 * 枚数と名指しを別に持つ。 何枚リリースされたかは向きから読める公開情報（総合ルール
 * 第2部 第23章 1-1）だが、どのカードかはそうではない——スマッシュゾーンのカードは裏向きで
 * 持ち主からも見られない（同 第21章 7-3）ので、そのゾーンの `cards` は誰から見ても空に
 * なる。射影が減らすのは `cards` だけで、`count` はそのまま残る（`perspective.ts` の
 * `mapEventCards`）。
 *
 * 並びに `undefined` を混ぜて長さで枚数を表すことはできない。通信は JSON を通る
 * （`wire.ts`）ので、並びの中の `undefined` は `null` に変わってしまう。落ちうるものは
 * 並びから外して数えるほうに持つ。
 */
export interface ReleasedFromZone {
  readonly zone: OrientedZone
  readonly count: number
  readonly cards: readonly CardId[]
}

/**
 * 終わった作成された継続効果 1 件（`継続効果が終了した`）。対象と、何をいくつ変えていたか。
 *
 * 対象が射影で見えなくなった時は、並びから外れる（`ReleasedFromZone` と同じく、並びの中に
 * `undefined` は混ぜない。通信は JSON を通る）。
 */
export interface EndedContinuousEffect {
  readonly card: CardId
  readonly change: LoggedContinuousChange
}

/**
 * ログに残す形にした命令 1 つ。
 *
 * `Instruction`（`effect.ts`）をそのまま持てない。命令はカードそのもの（`UnitOnSquare` や
 * `CardInZone`）を対象に持ち、カードは効果を関数として持つので通信に載らないためである。
 * かわりに、識別子と、何をしたかが分かるだけの値を持つ。
 *
 * カードを指すところの名前は、どの種類でも `card` に揃えている。 見えないカードを落とす
 * のが 1 か所で済む（`perspective.ts` の `projectInstruction`）ようにするためである。
 */
export type LoggedInstruction =
  /**
   * 効果が候補から 1 つ選んだ（総合ルール 第4部 第1章 1）。
   *
   * 選ばれるのはカードとは限らない。 効果が置き先を選ばせる場合、候補として並ぶのは
   * スクエアそのものである（`protocol.ts` の `describeCandidate`）。エリアを選ばせる場合は
   * エリアが並ぶ。`card`・`square`・`areaRow` のうち 1 つだけが埋まり、複数が埋まることは
   * ない。スクエアは落とさない——盤面の位置であって、そこに何があるかを言っていないためで、
   * スクエアにあるカードは公開情報でもある（同 第2部 第23章 1-1）。エリアも同じ盤面の位置
   * なので落とさない。
   *
   * `areaRow` は選ばれたエリアの盤面の行である。エリアの呼び名は見るプレイヤーによって
   * 入れ替わる（総合ルール 第2部 第22章 6）ので、呼び名のまま残すと、記録を読む側の
   * 見え方と食い違う。呼び名にするのは読む側である（`WireCandidate` の `エリア` と同じ）。
   *
   * `areaRow` だけ省略可にしてあるのは、`card`・`square` を必須のままにして、既存の記録とテストの形を
   * 変えないためである。
   */
  | {
      readonly kind: '選ぶ'
      readonly card: CardId | undefined
      readonly square: Square | undefined
      readonly areaRow?: SquareIndex
      /**
       * 選ばないことを選んだ。この時、`card`・`square`・`areaRow` は埋まらない。
       *
       * カードなしの `選ぶ` だけでは、選ばなかったのか、選ばれたカードが見る人に見えなかった
       * （名指しが落ちた）のかを見分けられないので、選ばなかったことは印で言う（ADR-0042）。
       * 選べるものが無く、聞かずに進んだ時は残らない。省略できるのは、既存の記録の形を変えない
       * ためである。
       */
      readonly declined?: true
    }
  | { readonly kind: '破壊する'; readonly card: CardId | undefined }
  | { readonly kind: 'プレイヤーにダメージを与える'; readonly player: Player; readonly amount: number }
  | { readonly kind: 'ユニットにダメージを与える'; readonly card: CardId | undefined; readonly amount: number }
  | {
      readonly kind: '向きを変える'
      readonly card: CardId | undefined
      readonly orientation: Orientation
      /**
       * 対象が、命令を実行した時点でエネルギーゾーンのカードだったか（効果の `EnergyInZone`）。エネルギーの時だけ真で含まれる。
       *
       * 画面は、エネルギーの向きの変化をユニットと別にまとめ、「自分のエネルギー2枚をフリーズ」と言う（ADR-0080）。後の盤面では、
       * そのカードがもうエネルギーゾーンにいないことがあるので、実行した時点のことをログに残す。古いサーバのログには無い。
       */
      readonly energy?: true
    }
  /**
   * `player` は、置いた先のゾーンのプレイヤー。カードの持ち主と同じである（総合ルール 第2部
   * 第21章 1-2。持ち主以外のゾーンには動かせない）。見る人が「自分の／相手の」を言えるように持つ
   * （ADR-0040）。
   */
  | {
      readonly kind: 'ゾーンへ置く'
      readonly card: CardId | undefined
      /** 動きの値（ADR-0076）。画面が、テキストの動詞に合わせた文を、値ごとの表から取得する。 */
      readonly action: ZonePlaceAction
      readonly to: PlayerZone
      readonly player: Player
      /** 動かす前にカードがあった場所。画面が、名前の見えないカードを「スマッシュ1枚」のように言うために持つ。分からなければ無い。 */
      readonly from?: MovedFrom
    }
  | {
      readonly kind: '山札の1番上をゾーンへ置く'
      readonly card: CardId | undefined
      readonly action: ZonePlaceAction
      readonly to: PlayerZone
      /** 置いた先のゾーンのプレイヤー。支配者の山札の 1 番上なので、支配者である。 */
      readonly player: Player
    }
  | {
      readonly kind: 'スクエアへ置く'
      readonly card: CardId | undefined
      readonly action: SquarePlaceAction
      readonly square: Square
    }
  /**
   * 2 枚のユニットを、互いがいたスクエアに入れ替えた（ADR-0088）。2 枚はスクエアにいるので、2 人に
   * 同じ名指しを出力する。並びは、効果が指定した順である。
   */
  | { readonly kind: '入れ替える'; readonly cards: readonly CardId[] }
  | {
      readonly kind: '誘発型能力を作る'
      /** 影響を与える対象のカード。見えていなければ `undefined`。 */
      readonly card: CardId | undefined
      /** いつ誘発するか。誰のターンかは、できごとの支配者を基に、見る人ごとに画面が言い換える（ADR-0063）。 */
      readonly trigger: CreatedTrigger
      /** 何をするかの文。支配者の行動として書かれた述語で、対象のカードは含まない。 */
      readonly description: string
    }
  | {
      readonly kind: '対象を持たない誘発型能力を作る'
      /** いつ誘発するか。誰のターンかは、できごとの支配者を基に、見る人ごとに画面が言い換える（ADR-0063）。 */
      readonly trigger: CreatedTrigger
      /** 何をするかの文。支配者の行動として書かれた文で、持ち主を言わない（ADR-0065）。 */
      readonly description: string
      /** 期限。無ければ、1 度だけ誘発する。 */
      readonly duration: Duration | undefined
    }
  /**
   * 解決が、作成された継続効果を 1 件作った（総合ルール 第4部 第12章 3）。
   *
   * 対象 1 枚、変更 1 つにつき 1 件である。複数のカードに作れば、その数だけ並ぶ。
   */
  | {
      readonly kind: '継続効果を作成する'
      readonly card: CardId | undefined
      readonly duration: Duration
      readonly change: LoggedContinuousChange
    }
  | { readonly kind: 'プランを裏返す'; readonly player: Player }
  /**
   * 効果がカードを引かせた（総合ルール 第2部 第21章 1-5）。
   *
   * 命令に書かれた枚数ではなく、実際に引けたカードを持つ。 山札が足りなければ引ける分
   * だけ引いて効果は続く（同 第1部 第1章 3）ので、書かれた枚数では起きたことと食い違う。
   *
   * 名前を落とすかどうかは射影に任せるが、枚数は落とさない。手札の枚数は公開情報である
   * （同 第2部 第23章 1-1）ため、枚数と名指しを別に持つ（`DuelEvent` の `リリースした` と
   * 同じ形）。
   */
  | {
      readonly kind: 'カードを引く'
      readonly player: Player
      readonly count: number
      readonly cards: readonly CardId[]
    }
  /**
   * 支配者が相手の手札を見た（ADR-0041）。見たのは能力の支配者で、見られたのはその相手である。
   *
   * 見たカードの名指しは、2 人のプレイヤーに同じ内容で出す（`perspective.ts` の `seenByOf`）。
   * 見られた側にとっては自分の手札なので、新しく知ることは無い。枚数は手札の枚数で、公開情報
   * である。0 枚でも積む。
   */
  | {
      readonly kind: '相手の手札を見る'
      readonly count: number
      readonly cards: readonly CardId[]
    }
  /**
   * 相手が自分の手札から選んで捨てた（ADR-0052）。捨てたのは能力の支配者の相手で、行の持ち主は
   * 能力の支配者である（見る人ごとに主語を入れ替えるのは画面）。
   *
   * 捨札に表向きで置かれ、2 人に見える。名指しを落とすかどうかは射影に任せるが、枚数は落とさない
   * （`カードを引く` と同じ形）。聞かずに済んだ時（手札が足りない）も、実際に捨てた分を持つ。
   */
  | {
      readonly kind: '相手に手札を捨てさせる'
      readonly count: number
      readonly cards: readonly CardId[]
    }
  /**
   * 支配者が、自分の手札を相手に見せた（ADR-0052）。選ぶのは相手で、見たのもその相手である。
   *
   * `相手の手札を見る` の向きを逆にしたもので、見たカードの名指しは 2 人に同じ内容で出す
   * （`perspective.ts` の `seenByOf`）。枚数は手札の枚数で、公開情報である。0 枚でも積む。
   */
  | {
      readonly kind: '相手に手札を見せる'
      readonly count: number
      readonly cards: readonly CardId[]
    }
  /**
   * 支配者が自分の山札を読んだ（ADR-0042）。
   *
   * カードの名指しを持たない。 山札の中身は、相手にも、読んだ本人のログにも載せない（本人には
   * 選択の要求の見せる一覧として届く）。持つのは枚数だけで、山札とプランゾーンの合計である。どちらも
   * 枚数は公開情報である。0 枚でも積む。
   */
  | { readonly kind: '自分の山札を読む'; readonly count: number }
  /**
   * 支配者が自分の山札をシャッフルした（ADR-0042）。
   *
   * `withPlan` は、プランゾーンのカードを裏向きにして混ぜたか。プランゾーンは公開されているので、
   * 誰のカードだったかは名指ししなくても盤面とログから分かる。名前は載せない。
   */
  | { readonly kind: '山札をシャッフルする'; readonly withPlan: boolean }
  /**
   * 支配者が「してもよい」かを聞かれ、答えた（ADR-0064）。答えは「はい」か「いいえ」で、「はい」の時の
   * 動き（ゾーンへ置く）は、この行の後に続く。
   *
   * 対象は 2 人から見えているカードだけなので、名指しは 2 人に同じ内容で出力する。名指しを落とすかどうかは
   * 射影に任せるが、枚数は落とさない（`カードを引く` と同じ構造）。聞かずに済んだ時（対象が場所を離れている）は
   * 積まない。
   */
  | {
      readonly kind: 'してもよいか聞く'
      readonly action: MayAction
      readonly count: number
      readonly cards: readonly CardId[]
      /**
       * 対象のカードが置かれる先のゾーンのプレイヤー（ADR-0076）。対象のカードの持ち主と同じである。
       * 対象が複数なら、先頭のカードのものである。対象を持たない動きでは、対象が無いので `undefined`。
       */
      readonly player: Player | undefined
      readonly answer: 'はい' | 'いいえ'
    }

/**
 * そのできごとが名指しするカードのうち、そのプレイヤーから表側が見えていたもの（#129）。
 *
 * 見えていた「時」は、そのできごとが起きた時である。ログは過去の記録であって、いまの
 * 見え方ではない。 公開されているゾーンから山札へ戻ったカードは、戻った後も、戻る前の
 * 行では名指しされたままでなければならない。
 */
export type SeenBy = Readonly<Record<Player, readonly CardId[]>>

/**
 * 起きたことと、それがどの手順の中で起きたかの組（#133）。
 *
 * 射影（`perspective.ts`）と通信（`wire.ts`）を通るのはこの形である。 `during` から
 * 落とすものは無い——進行中のフェイズもステップも、誰のスマッシュ判定かも公開情報である
 * （総合ルール 第2部 第23章 1-1）。
 */
export interface LoggedEvent {
  readonly event: DuelEvent
  /**
   * そのできごとが起きた時に進行していた手順。外側から順に並ぶ。手順の外なら空。
   *
   * 手順の始まりと終わりの行は、その手順の外側に立つ。 「バトルが始まった」は
   * `during` が空、その中のできごとが 1 つ深い、という形にすることで、画面は長さを
   * そのまま字下げに使える。
   */
  readonly during: readonly Procedure[]
}

/**
 * 積まれたできごと 1 つ。起きたことと、その時どちらのプレイヤーに何が見えていたかの組。
 *
 * 見え方をできごとと一緒に凍らせる。 名指しを落とすのは射影（`perspective.ts` の
 * `projectEvent`）のままだが、落とすかどうかを決めるのは「いま」ではなくここに残した
 * 見え方である。盤面から後で読み直すと、その後に見えなくなったカードが過去の行からも
 * 消えてしまう（#129）。
 */
export interface RecordedEvent extends LoggedEvent {
  readonly seenBy: SeenBy
}

/**
 * できごとを 1 つ積む。
 *
 * `before` は、そのできごとが起こる前の盤面。名指しを残すかどうかは、そのできごとの前後の
 * どちらかで見えていたかで決まる。カードを見えないところへ動かしたできごと（山札へ戻す）は
 * 動く前に見えており、めくって見えるようになったできごと（プランをめくる）は動いた後に
 * 見えているためで、片側だけでは足りない。盤面を動かさないできごとでは同じものになる。
 *
 * どの手順の中で起きたかは `state` から押す（`proceduresOf`）。押す側に選ばせない。
 * 手順の始まりと終わりの行を外側に立たせるのは、盤面へ手順を足す前・外した後に積むという
 * 呼ぶ順序であって、ここでの例外ではない（`battle.ts` の `startBattleIfAny`、`smash.ts` の
 * `startSmashJudgmentIfAny`）。
 */
export function record(state: DuelState, event: DuelEvent, before: DuelState = state): DuelState {
  const recorded = { event, seenBy: seenByOf(state, before, event), during: proceduresOf(state) }
  return { ...state, log: [...state.log, recorded] }
}

/**
 * 行った手を積む（#95）。
 *
 * 積むのは、行動の中でコストを支払い、カードを行き先へ動かした直後である（#158、ADR-0050）。
 * コストを支払ってからプレイする（総合ルール 第3部 第8章 2-1）ので、支払った行はこれより前に
 * 並び、手が起こしたこと（解決・誘発）はこれより後に並ぶ。名指しを残すかは、動かす前の
 * `before` と動かした後の `state` のどちらかで見えていたかで決まる。手札から公開されるゾーンへ
 * 動かしたカードは、動かした後にしか相手から見えていない。
 *
 * 行ったのは `before` で優先権を持っていたプレイヤーである。
 */
export function recordAction(
  state: DuelState,
  before: DuelState,
  action: Exclude<LegalAction['kind'], '優先権を放棄する'>,
  card?: CardId,
  square?: Square,
  usesDetermination = false,
): DuelState {
  const determination = usesDetermination ? ({ determination: true } as const) : {}
  return record(state, { kind: '行動した', player: before.turn.priority, action, card, square, ...determination }, before)
}

/**
 * その盤面で進行している特別な手順を、外側から順に並べたもの（総合ルール 第3部 第4章 2）。
 *
 * バトルもスマッシュ判定も、それぞれの並び（`DuelState.battles`・`smashJudgments`）の
 * 中では既に外側から順になっている（同 第11章 2-1・第17章 2-2）。2 つの並びを混ぜる
 * 順序は `startedAt` で決まる——先に始まったほうが外側に来る（同 第11章 2-2・第17章 2-1）。
 */
function proceduresOf(state: DuelState): readonly Procedure[] {
  const battles = state.battles.map((battle) => ({ startedAt: battle.startedAt, procedure: { kind: 'バトル' } as const }))
  const judgments = state.smashJudgments.map((judgment) => ({
    startedAt: judgment.startedAt,
    procedure: { kind: 'スマッシュ判定', player: judgment.player } as const,
  }))
  return [...battles, ...judgments]
    .sort((a, b) => a.startedAt - b.startedAt)
    .map(({ procedure }) => procedure)
}

/**
 * 候補や、選ばれたものが指しているカードの識別子。カードを指していなければ `undefined`。
 *
 * 選ばせる場面ごとに候補の型が違う（スクエアにあるユニット・ゾーンにあるカード・バンクに
 * ある能力・置換効果）ため、`Chooser` は候補を `unknown` として受け取る（`resolve.ts`）。
 * 記録するのにも通信に載せるのにも要るのは「どのカードのことか」だけなので、尋ねるのも
 * その 1 つだけにしている。
 */
export function cardIdOf(candidate: unknown): CardId | undefined {
  if (typeof candidate !== 'object' || candidate === null) return undefined

  const { id } = candidate as { readonly id?: unknown }
  return typeof id === 'string' ? id : undefined
}

/**
 * 実際に触れたものが何枚かのカードだったとき、その識別子。カードでなければ空。
 *
 * `cardIdOf` の複数版である。枚数を数えるのには使えない。 積んだ後で名指しが落ちる
 * （`perspective.ts`）ため、枚数は別に持たなければならない（`LoggedInstruction` の
 * `カードを引く`）。
 *
 * 盤面にあるカードを数え上げる `invariant.ts` の `cardIdsOf` とは別物なので、名前を
 * 分けている。こちらが見るのは、命令 1 つが触れたものだけである。
 */
function subjectCardIds(subject: unknown): readonly CardId[] {
  if (!Array.isArray(subject)) return []

  return subject.flatMap((one) => {
    const id = cardIdOf(one)
    return id === undefined ? [] : [id]
  })
}

/**
 * 候補や、選ばれたものがスクエアであるとき、そのスクエア。カードなら `undefined`。
 *
 * 効果が置き先を選ばせる場合、候補として並ぶのはスクエアそのものである（`board.ts` の
 * `Square`）。行と列で持つのはスクエアだけで、スクエアにいるユニットは自分の位置を
 * `square` として持つ（同 `UnitOnSquare`）ので、取り違えることはない。
 *
 * 行と列が 0・1・2 のいずれかであること（同 `SquareIndex`）は、同じ位置がバトルスペースに
 * あることで確かめる。
 *
 * `cardIdOf` と同じく、記録する側（`loggedInstruction`）と通信に載せる側（`protocol.ts` の
 * `describeCandidate`）の両方から通る。候補の読み方を二度書かない。
 */
export function squareOf(candidate: unknown): Square | undefined {
  if (typeof candidate !== 'object' || candidate === null) return undefined

  const { row, column } = candidate as { readonly row?: unknown; readonly column?: unknown }
  return BATTLE_SPACE.find((square) => square.row === row && square.column === column)
}

/**
 * 候補や、選ばれたものがエリアであるとき、そのエリアの盤面の行。エリアでなければ `undefined`。
 *
 * 効果が見るエリアの呼び名は、選ぶプレイヤーから見たものである（`board.ts` の `rowOfArea`。
 * ルールが指定するエリアは、それに従って行動するプレイヤーから見て判断する、総合ルール 第2部
 * 第22章 6-1）。呼び名のままでは見る人によって指す行が変わるので、盤面に固定した行に直して
 * 渡す。`squareOf` と同じく、記録する側（`loggedInstruction`）と通信に載せる側（`protocol.ts` の
 * `describeCandidate`）の両方から通る。
 */
export function areaRowOf(candidate: unknown, chooser: Player): SquareIndex | undefined {
  return isArea(candidate) ? rowOfArea(chooser, candidate) : undefined
}

/**
 * 実行した命令を、ログに残す形にする。
 *
 * 対象を持つ命令は、実行された時点で `resolve.ts` が engine の見せたカードであることを
 * 確かめている（`shown`）ので、ここでは識別子を写すだけでよい。
 *
 * `subject` は、命令そのものには書かれていない、実際に触れたものである。選ばれたものと、
 * 位置で指定されて動いたカードの 2 つがこれにあたり、どちらも実行してみないと分からない。
 *
 * `controller` は、その行の持ち主である。ふつうは効果の支配者だが、`選ぶ` は実際に選んだ人が渡される
 * （選ぶのはテキストが指定した人で、指定が無ければ支配者。総合ルール 第4部 第8章 2-3、ADR-0052）。
 * 選ばれたエリアの呼び名は、このプレイヤーから見たものとして行に直す（`areaRowOf`）。
 */
export function loggedInstruction(
  instruction: Instruction,
  subject: unknown,
  controller: Player,
  /** 実行してみないと分からない、命令そのものには書かれていないもの（`subject` 以外）。 */
  outcome: {
    readonly declined?: true
    readonly owner?: Player
    readonly from?: MovedFrom
    readonly moveDirections?: readonly MoveDirection[]
  } = {},
): LoggedInstruction {
  switch (instruction.kind) {
    case '選ぶ': {
      if (outcome.declined === true) return { kind: '選ぶ', card: undefined, square: undefined, declined: true }

      const areaRow = areaRowOf(subject, controller)
      return {
        kind: '選ぶ',
        card: cardIdOf(subject),
        square: squareOf(subject),
        ...(areaRow === undefined ? {} : { areaRow }),
      }
    }
    // 選んだ行は、命令が選んだカードごとに自分で積む（`resolve.ts`、ADR-0055）。この関数には来ない。
    case '複数を選ぶ':
      throw new Error('複数を選ぶ命令の行は、命令が自分で積む')
    // 見たことと捨てたカードは、命令が自分で積む（`resolve.ts`、ADR-0069）。この関数には来ない。
    case '相手の手札を見て選ぶ':
      throw new Error('相手の手札を見て選ぶ命令の行は、命令が自分で積む')
    // 聞いたことと答えは、命令が自分で積む（`resolve.ts`、ADR-0064）。この関数には来ない。
    case 'してもよいか聞く':
      throw new Error('してもよいか聞く命令の行は、命令が自分で積む')
    case '破壊する':
      return { kind: '破壊する', card: instruction.target.id }
    case 'プレイヤーにダメージを与える':
      return { kind: 'プレイヤーにダメージを与える', player: instruction.player, amount: instruction.amount }
    case 'ユニットにダメージを与える':
      return { kind: 'ユニットにダメージを与える', card: instruction.target.id, amount: instruction.amount }
    case '向きを変える':
      return { kind: '向きを変える', card: instruction.target.id, orientation: instruction.orientation, ...('zone' in instruction.target ? { energy: true as const } : {}) }
    case 'ゾーンへ置く':
      // 置いた先は持ち主のゾーンなので、動く前のカードの持ち主である（総合ルール 第2部 第21章 1-2）。
      // 持ち主が分からないのはカードが動かなかった時だけで、その時は盤面が変わらず、ログに積む前に
      // 戻る（`resolve.ts` の `recorded`）。それでもここへ来たなら不具合である。支配者で埋めると、
      // 相手のカードを相手のゾーンへ置いたのに「自分の」と出る気づきにくい誤りになるので、例外にする（#349）。
      if (outcome.owner === undefined) throw new Error('持ち主の分からないカードをゾーンへ置いた行を作ろうとした')
      return { kind: 'ゾーンへ置く', card: instruction.card.id, action: instruction.action, to: instruction.to, player: outcome.owner, from: outcome.from }
    case 'トラップゾーンのカードを捨札に置く':
      // ログの上では、トラップゾーンのカードをゾーンへ置いた行と同じに積む。
      if (outcome.owner === undefined) throw new Error('持ち主の分からないカードをゾーンへ置いた行を作ろうとした')
      return { kind: 'ゾーンへ置く', card: instruction.card.id, action: '捨札に置く', to: '捨札', player: outcome.owner, from: outcome.from }
    case '山札の1番上をゾーンへ置く':
      // どのカードが動いたかは命令に書かれていない（位置で指定されている）。
      return {
        kind: '山札の1番上をゾーンへ置く',
        card: cardIdOf(subject),
        action: instruction.action,
        to: instruction.to,
        player: controller,
      }
    case 'スクエアへ置く':
      return { kind: 'スクエアへ置く', card: instruction.card.id, action: instruction.action, square: instruction.square }
    case '入れ替える':
      return { kind: '入れ替える', cards: instruction.cards.map(({ id }) => id) }
    case '対象を持たない誘発型能力を作る':
      return {
        kind: '対象を持たない誘発型能力を作る',
        trigger: instruction.ability.trigger,
        description: instruction.ability.description,
        duration: instruction.ability.duration,
      }
    case '誘発型能力を作る':
      return {
        kind: '誘発型能力を作る',
        card: instruction.affecting.id,
        trigger: instruction.ability.trigger,
        description: instruction.ability.description,
      }
    case '継続効果を作成する':
      return {
        kind: '継続効果を作成する',
        card: instruction.target,
        duration: instruction.duration,
        change: loggedChangeOf(
          instruction.change.kind === '移動方向の変更' && outcome.moveDirections !== undefined
            ? { ...instruction.change, directions: outcome.moveDirections }
            : instruction.change,
        ),
      }
    case 'プランを裏返す':
      return { kind: 'プランを裏返す', player: instruction.player }
    case 'カードを引く': {
      // どのカードが引かれたかは命令に書かれていない（枚数で指定されている）。積む時点では
      // まだ何も落ちていないので、引けた枚数はここで数えられる。
      const cards = subjectCardIds(subject)
      return { kind: 'カードを引く', player: instruction.player, count: cards.length, cards }
    }
    case '相手の手札を見る': {
      // 見たカードは効果に返らないので、命令には書かれていない。実行してみて分かるものを
      // `subject` で受ける（空の並びも、0 枚見たこととして積む）。
      const cards = subjectCardIds(subject)
      return { kind: '相手の手札を見る', count: cards.length, cards }
    }
    case '相手に手札を捨てさせる': {
      // 捨てたカードは命令に書かれていない（相手が選ぶ）。実際に捨札へ置いたものを `subject` で受ける。
      const cards = subjectCardIds(subject)
      return { kind: '相手に手札を捨てさせる', count: cards.length, cards }
    }
    // 見せたカードは、聞く前に `resolve.ts` が積む（`相手に手札を見せる`）。この命令の行は、`選ぶ` が積む。
    case '自分の山札を読む':
      // 読んだカードの数だけを積む。名前は積まない（`LoggedInstruction` の同種の項）。
      return { kind: '自分の山札を読む', count: subjectCardIds(subject).length }
    case '山札をシャッフルする':
      // `subject` は、混ぜる前にプランゾーンにあったカード。有無だけを積む。
      return { kind: '山札をシャッフルする', withPlan: subjectCardIds(subject).length > 0 }
  }
}

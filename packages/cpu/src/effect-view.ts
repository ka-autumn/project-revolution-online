import { hasKeyword, movePreventingAbilitiesOf } from '@revolution/engine'
import type {
  CardId,
  CardInDiscardPile,
  CardInTrapZone,
  CardInZone,
  DuelPerspective,
  DuelView,
  EnergyInZone,
  Player,
  PlayerZone,
  Square,
  SmashCard,
  UnitOnSquare,
} from '@revolution/engine'
import { countIn, opponentOf, smashCountOf, unitsOf, visibleIn } from './sight.js'
import type { SeenUnit } from './sight.js'

/**
 * 効果に見せる問い合わせ（`DuelView`）を、射影した盤面から作成する（ADR-0062）。
 *
 * 見せるのは射影した盤面にあるものだけである。支配者が相手なら、相手の手札は空として見せる。
 * 効果の空回し（`probe.ts`）のほか、移動を妨げる常在型能力と、移動に追加コストを課す能力の判定にも使う。
 * 空回しから分けてあるのは、バトルの見積もり（`forecast.ts`・`arrival.ts`）がここを参照し、空回しが
 * その見積もりを参照するためである。同じファイルに置くと、読み込みが循環する。
 */

/** 効果に見せる盤面を作成する時の設定。 */
export interface ProbeSetting {
  readonly perspective: DuelPerspective
  /** 能力の支配者。 */
  readonly controller: Player
  /** 発生源のユニット。スクエアにいなければ渡さない。 */
  readonly self?: UnitOnSquare
  /** まだ盤面にいないが、いるものとして見せるユニット（これから登場させるユニット）。 */
  readonly arriving?: SeenUnit
  /**
   * この効果を使う手を選ぶと、これから支払うエネルギーの枚数。渡さなければ 0 枚として扱う。
   *
   * 手を選ぶ時点では、コストをまだ支払っていない。効果の後に続けて行う手（追い打ち、攻め込む移動）を見込む
   * 時に、そこで使えるエネルギーから引く。選択に答える時は、支払いが済んでいるので渡さない。
   */
  readonly unpaidEnergy?: number
  /**
   * ユニットの向きを変える命令を、このユニットがリリース状態でできることの点数で数える（ADR-0088）。
   *
   * 味方をフリーズすることをコストにする起動型能力の見積もりだけが渡す。渡さなければ、向きを変える命令の
   * 点数は、今までどおりの固定の値にする。
   */
  readonly releaseWorth?: (unit: SeenUnit) => number
  /**
   * 与えられた能力の効果を見積もるための空回しか。
   *
   * 「バトルに勝った時」に誘発する能力を与える効果は、与えた能力の効果をもう一度空回しして点数にする
   * （`probe.ts` の `scoreWinningGrants`）。その中でさらに能力を与える効果が出てきても、空回しを重ねない。
   */
  readonly nested?: boolean
}

/** 見えていないカードに付ける、空回しの中だけの識別子。通信の「見えていない」候補の位置と同じ組み立て。 */
export function hiddenId(player: Player, zone: PlayerZone, index: number): CardId {
  return `hidden:${player}:${zone}:${index}`
}

/** そのユニットを、効果に見せる値にする。カードのデータは書かれたままで、継続効果を適用した後の値にはしない。 */
export function onSquare(unit: SeenUnit): UnitOnSquare {
  return { id: unit.id, square: unit.square, card: unit.card, controller: unit.controller }
}

function onSquareOf(unit: SeenUnit): UnitOnSquare {
  // 継続効果を適用した後の BP を見せる。効果が書かれた BP を参照して判定するテキストもあるが、
  // 損得の見積もりにはこちらが近い。
  return { id: unit.id, square: unit.square, card: { ...unit.card, bp: unit.bp, sp: unit.sp, moveIcon: unit.moveIcon }, controller: unit.controller }
}

/**
 * そのユニットのその移動を、移動を妨げる常在型能力が妨げているか（ADR-0068）。
 *
 * エンジンの `moveUnit` が行う判定を、射影した盤面で再現する。見積もりのための空回しなので、
 * 能力が射影した盤面で見えないものを参照しようとして例外になることがある。その時の戻り値は `onError`
 * で指定する。動けるものと見込むと危険を大きく見積もり、動けないものと見込むと期待を小さく見積もる。
 */
export function movePrevented(
  perspective: DuelPerspective,
  mover: SeenUnit,
  destination: Square,
  onError: boolean,
): boolean {
  const occasion = { kind: '移動' as const, unit: onSquareOf(mover), destination }
  // 書かれた能力に、継続効果が与えた能力を追加して判定する（`DuelPerspective.grantedMovePreventers`）。
  const preventersOf = (source: SeenUnit) => [
    ...movePreventingAbilitiesOf(source.card),
    ...perspective.grantedMovePreventers.filter((each) => each.card === source.id).flatMap((each) => each.abilities),
  ]
  return unitsOf(perspective).some((source) =>
    preventersOf(source).some((ability) => {
      try {
        return ability.preventsMove(
          viewFrom({ perspective, controller: source.controller, self: onSquareOf(source) }),
          occasion,
        )
      } catch {
        return onError
      }
    }),
  )
}

/** 射影した盤面から、効果に見せる問い合わせを作成する。 */
export function viewFrom(setting: ProbeSetting): DuelView {
  const { perspective, controller } = setting
  const opponent = opponentOf(controller)
  const seen = [...unitsOf(perspective), ...(setting.arriving === undefined ? [] : [setting.arriving])]
  const units = seen.map(onSquareOf)
  const own = (zone: PlayerZone): readonly CardInZone[] =>
    visibleIn(perspective, controller, zone).map((instance) => ({ id: instance.id, zone, card: instance.card }))

  return {
    controller,
    opponent,
    self: () => setting.self,
    allies: () => units.filter((unit) => unit.controller === controller),
    enemies: () => units.filter((unit) => unit.controller !== controller),
    hand: () => (controller === perspective.viewer ? own('手札') : []),
    handCount: (player) => countIn(perspective, player, '手札'),
    movesThisTurn: (unit) => perspective.movedThisTurn.filter((each) => each === unit.id).length,
    activePlayer: () => perspective.turn.active,
    discardPile: () => own('捨札') as readonly CardInDiscardPile[],
    planZone: () => own('プランゾーン'),
    energyCount: (player) => countIn(perspective, player, 'エネルギーゾーン'),
    energyZone: () =>
      visibleIn(perspective, controller, 'エネルギーゾーン').map(
        (instance): EnergyInZone => ({
          id: instance.id,
          zone: 'エネルギーゾーン',
          card: instance.card,
          orientation: instance.orientation,
        }),
      ),
    smashCount: (player) => smashCountOf(perspective, player),
    smashZone: () =>
      perspective.zones[controller]['スマッシュゾーン'].map(
        (card, index): SmashCard => ({
          id: card.kind === '見えている' ? card.instance.id : hiddenId(controller, 'スマッシュゾーン', index),
          zone: 'スマッシュゾーン',
        }),
      ),
    trapZone: () =>
      [controller, opponent].flatMap((player) =>
        perspective.zones[player]['トラップゾーン'].map(
          (card, index): CardInTrapZone => ({
            id: card.kind === '見えている' ? card.instance.id : hiddenId(player, 'トラップゾーン', index),
            zone: 'トラップゾーン',
            player,
          }),
        ),
      ),
    // 書かれた能力に、継続効果や常在型能力が与えたキーワード能力を追加して尋ねる。与えられた分は、視点が持つ、
    // 継続効果を適用した後のデータ（`DuelPerspective.effective`）にある。
    hasKeyword: (unit, keyword) =>
      hasKeyword(unit.card, keyword) ||
      seen.some((each) => each.id === unit.id && each.grantedKeywords.some((granted) => granted === keyword)),
  }
}

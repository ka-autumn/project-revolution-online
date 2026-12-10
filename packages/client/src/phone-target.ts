/**
 * スマートフォンで、選ぶのを待たれている間の、押せる表向きのカードを押したあとの動きを決める（ADR-0084、#453）。
 *
 * 1 回のタップで答えると、候補のカードの詳細を選ぶ前に読めず、誤タップも送る前に直せない。そこで、スマートフォンで
 * だけ、押せる表向きのカードを押したら答えを送らずにシートを表示し、シートの「選択する」を押して初めて答える。
 * 作りはエリアのシート（`phone-area.ts`）にそろえる。裏向きの候補と置き先のスクエアは、1 回のタップのまま。
 * PC は右の列で詳細を読めるので変更しない。
 *
 * ここは DOM を持たない。どのカードが押せて、どの番号で答えるかは、届いた候補から作った `choicePicking` の結果
 * だけから取得し、ここで列挙しない（ADR-0010）。シートを作成するのは画面の部品、開いているシートを覚えるのは `phone.ts`。
 */
import type { CardId, WireChoice, WirePerspective } from '@revolution/engine'
import { choicePicking } from './input-model.js'

/** 押せる表向きのカードを押したあとの動き。 */
export type CardTap = '答える' | '選ぶカードのシートを出す'

/** 押せる表向きのカードを押したときの動き。スマートフォンでだけ、シートを挟む。 */
export function tapOfCard(phone: boolean): CardTap {
  return phone ? '選ぶカードのシートを出す' : '答える'
}

/**
 * 開いているシートの覚え（`PhoneState.targetSheet`）。どのカードを押したかと、どの選択の最中だったか。
 *
 * 選択は参照で覚える。届いた選択ごとに別の値になるので、候補が入れ替わったかを、中身の比べ合いなしで見分けられる。
 */
export interface TargetSheetOpen {
  readonly card: CardId
  readonly choice: WireChoice
}

/** 表示するシートの中身。 */
export interface TargetSheetView {
  /** シートを開いたカード。詳細を取得する。 */
  readonly card: CardId
  /** 「選択する」で送る候補の番号（ADR-0008）。 */
  readonly answer: number
  /**
   * 「選択する」を押して答えを送り、返事を待っているか。真の間、ボタンを押せなくして「通信中…」を表示し、
   * 閉じる操作（閉じる・Esc・背面）を効かせない。描き直しをまたいで持つ値なので、シートの側（DOM）で覚えない。
   */
  readonly sent: boolean
}

/**
 * 開いているシートを、いまも表示してよいなら、その中身。表示できないなら `undefined`（覚えは捨てる）。
 *
 * 表示できなくなるのは、繋がりが切れた、選択が入れ替わった・無くなった、押したカードがもう候補でない、のとき。
 * 送った答えが受け入れられて選択が無くなったときも、これで閉じる。サーバに断られたときは、選択が残るので
 * ここでは閉じられない（`phone.ts` の `カードの答えが断られた`）。
 */
export function targetSheetOf(
  open: TargetSheetOpen | undefined,
  board: WirePerspective,
  choice: WireChoice | undefined,
  connected: boolean,
  sent: boolean,
): TargetSheetView | undefined {
  if (open === undefined || choice === undefined || !connected || open.choice !== choice) return undefined

  const answer = choicePicking(board, choice).answerOf(open.card)
  if (answer === undefined) return undefined

  return { card: open.card, answer, sent }
}

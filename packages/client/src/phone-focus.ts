/**
 * スマートフォンのシートの、手の置き場所と外の止め方（ADR-0034）。
 *
 * 描き直したあとに呼び、次の 2 つを行う。画面によって、要素が作成し直されることも、残ることもある。
 *
 * - シートが開いている間は、シートと暗い背面の外を `inert` にする。Tab とスクリーンリーダーが外へ出ないように
 *   する（`aria-modal` だけでは Tab は止まらない）。描き直しをまたいで残る要素もあるので、付けたものは次に
 *   呼ばれた時に外してから、開いていれば付け直す。
 * - 開いた直後は手をシートの中へ、閉じた直後は開いた元の押せるものへ移す。それ以外の描き直しでは動かさない
 *   （シートの中の手は、要素が残る画面ではそのまま残り、作成し直す画面では `KEEP_FOCUS` が戻す）。
 */
import { dataAttributeNameOf, PHONE_BACKDROP, PHONE_OPENER, PHONE_SHEET, type PhonePending } from './phone.js'

const SHEET = `[${dataAttributeNameOf(PHONE_SHEET)}]`
const OPENER = `[${dataAttributeNameOf(PHONE_OPENER)}]`

/** `blockBehind` が操作できなくした要素。 */
let blocked: HTMLElement[] = []

function unblock(): void {
  for (const node of blocked.splice(0)) node.inert = false
}

/** シートとその背面だけを残して、同じ画面の残りを操作できなくする。 */
function blockBehind(sheet: HTMLElement): void {
  const screen = sheet.closest<HTMLElement>('.lobby, .deckbuild, .duel')
  if (screen === null) return

  let on: HTMLElement = sheet
  while (on !== screen && on.parentElement !== null) {
    for (const sibling of on.parentElement.children) {
      if (sibling !== on && sibling instanceof HTMLElement && !sibling.classList.contains(PHONE_BACKDROP) && !sibling.inert) {
        sibling.inert = true
        blocked.push(sibling)
      }
    }
    on = on.parentElement
  }
}

/** 開いた直後に手を置く先。選んでいるデッキの行があればそこ、無ければシートそのもの。 */
function firstFocusIn(sheet: HTMLElement): HTMLElement {
  return sheet.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ?? sheet
}

export function settlePhoneFocus(root: HTMLElement, pending: PhonePending | undefined): void {
  unblock()
  const sheet = root.querySelector<HTMLElement>(SHEET)
  if (sheet !== null) blockBehind(sheet)

  if (pending === undefined) return

  if (pending.kind === 'シートの中へ') {
    if (sheet !== null) firstFocusIn(sheet).focus({ preventScroll: true })
    return
  }

  // 開いた元が無くなっていたら（絞り込みで一覧から外れたカードなど）、何もしない。
  const opener = [...root.querySelectorAll<HTMLElement>(OPENER)].find((node) => node.dataset[PHONE_OPENER] === pending.opener)
  opener?.focus({ preventScroll: true })
}

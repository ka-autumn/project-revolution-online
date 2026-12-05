/**
 * 画面の一番上に表示する、状態の 1 行（`index.ts` の `statusOf`、ADR-0078）。対戦中に接続が切れた時は、
 * 対戦画面の前に表示する。
 */
export function StatusLine({ text }: { readonly text: string }) {
  return <p class="status">{text}</p>
}

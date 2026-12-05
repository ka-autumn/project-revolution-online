/**
 * 部屋に入って相手を待っている間の画面（ADR-0030・ADR-0078）。待っている間にやめてロビーへ戻れる（#175）。
 *
 * 部屋の名前やルールは表示しない。この画面の状態が持っているのは部屋の符号だけである。
 */
export function AwaitingScreen({ onLeave }: { readonly onLeave: () => void }) {
  return (
    <section class="awaiting">
      <div class="panel">
        <div class="panel__body">
          <h2 class="awaiting__title">相手を待っています</h2>
          <button class="choice__button" onClick={onLeave}>
            やめてロビーに戻る
          </button>
        </div>
      </div>
    </section>
  )
}

import { useLayoutEffect, useRef } from 'preact/hooks'

import { countName, DISPLAY_NAME_LIMIT } from './name-count.js'
import { useTextBinding } from './text-binding.js'

/** 名前を決定するところで押せるもの（ADR-0020）。 */
export interface NamingHandlers {
  /** 打ち込んだものが変更された。呼ぶ側が覚えておく。 */
  readonly onDraft: (value: string) => void
  /** これで決定する。通るかどうかを決定するのはサーバである（`server` の `name.ts`）。 */
  readonly onDecide: (name: string) => void
}

export interface NamingScreenProps {
  readonly draft: string
  /** 名前を断った理由。サーバから届いたものを表示する。 */
  readonly reason: string | undefined
  /** 名前を断る返事が届いて、この描き直しが最初か。真なら入力欄へフォーカスを移し、末尾にカーソルを置く。 */
  readonly refused: boolean
  readonly handlers: NamingHandlers
}

/**
 * 表示名を決定するところ（ADR-0020・ADR-0078）。決定するまで、ほかへは進めない。
 *
 * ここにルールの判断は無い。上限を入力欄に持たせているのは打ち込みかけを切るためだけで、
 * 断るのはサーバである（ADR-0010）。通らなかった理由も、こちらで作成せずに届いたものを表示する。
 */
export function NamingScreen({ draft, reason, refused, handlers }: NamingScreenProps) {
  // 欄は状態の値を書き戻さない方式で結ぶ（変換中の文字を消さないため）。件数の表示は、変換中も欄から直に更新する。
  const binding = useTextBinding<HTMLInputElement>({ value: draft, onValue: handlers.onDraft, onEveryInput: () => syncCount() })
  const input = binding.ref
  const count = useRef<HTMLSpanElement>(null)

  // 長さの算出方法はサーバに合わせる（`countName`）。入力欄の `maxLength` は UTF-16 の単位なので、絵文字では食い違う。
  // 打つたびに画面全体は描き直さないので、件数の表示はここで直に書き換える。子を JSX で置かないので、
  // Preact はこの要素の中身に差分を当てない。
  const syncCount = (): void => {
    const { length, full } = countName(input.current!.value)
    count.current!.textContent = `${length} / ${DISPLAY_NAME_LIMIT}`
    count.current!.classList.toggle('naming__count--full', full)
  }
  useLayoutEffect(() => {
    syncCount()
    // 「これにする」をマウスで押すとフォーカスはボタンにあるので、断りの返事では押した経路によらず戻す。
    if (!refused) return
    input.current!.focus()
    input.current!.setSelectionRange(input.current!.value.length, input.current!.value.length)
  })

  // 押した時の入力欄の中身を取得する。`draft` は描き直した時点の値である。
  const decide = (): void => handlers.onDecide(input.current!.value)

  return (
    <section class="naming">
      <h1 class="naming__brand">プロレヴォオンライン</h1>
      <div class="panel">
        <div class="panel__head">
          <h2 class="panel__title">プレイヤー名</h2>
        </div>
        <div class="panel__body">
          <p class="naming__lead">他のプレイヤーに公開される名前です。後から変えられます</p>
          <div class="naming__field">
            <input
              ref={input}
              class="naming__input"
              type="text"
              maxLength={DISPLAY_NAME_LIMIT}
              placeholder="名前"
              aria-describedby="naming-count"
              onInput={binding.onInput}
              onCompositionStart={binding.onCompositionStart}
              onCompositionEnd={binding.onCompositionEnd}
              // 打ち終わってそのまま押せるようにする。ボタンも残す。キーボードが表示されている画面では、
              // Enter が送るものだと読み取れないことがある。
              onKeyDown={(event) => {
                if (event.key === 'Enter') decide()
              }}
            />
            <button class="choice__button button--primary" onClick={decide}>
              これにする
            </button>
          </div>
          <span ref={count} class="naming__count" id="naming-count" />
          {reason !== undefined && <p class="naming__refusal">{reason}</p>}
        </div>
      </div>
    </section>
  )
}

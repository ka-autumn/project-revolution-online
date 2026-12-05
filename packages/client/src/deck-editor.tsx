import { DUEL_FORMATS } from '@revolution/engine'
import type { MakerCatalog, WireRestrictionList } from '@revolution/engine'
import type { ComponentChildren } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'

import { Star } from './card-icons.js'
import { DECK_DESCRIPTION_LIMIT, DECK_NAME_LIMIT } from './deck-builder.js'
import type { AutoDeckLabel, CardDetail, CheckView, DeckEditorModal, DeckRow, LevelBar, PoolRow, PoolView, TypeCount } from './deck-builder.js'
import { LabelList } from './deck-labels.js'
import { PHONE_BACKDROP, phonePanelId, phoneTabId, rulesSummaryOf, tabAfterKey } from './phone.js'
import type { BuilderTab, PhoneControl } from './phone.js'
import { builderSight } from './phone-scroll.js'
import { PoolDetailContent, PoolDetailPanel } from './pool-detail.js'
import type { DetailPreview } from './pool-detail.js'
import { FilterPanel } from './pool-filter-panel.js'
import { COLORLESS, isFiltering, typeShownAs } from './pool-filter.js'
import type { FilterChoices, PoolFilter } from './pool-filter.js'
import { CardRow, PoolList, UnusableCardRow, ViewSwitch } from './pool-list.js'
import type { OnPreview } from './pool-list.js'
import type { ChosenRules, LobbyHandlers } from './render.js'
import { RulesPicker } from './rules-picker.js'

/*
 * デッキを組むところの部品（#193、ADR-0028・ADR-0034・ADR-0078）。表示する値は `deck-builder.ts` がすでに
 * 組み立てていて、ここは部品を並べるだけである。
 *
 * 要素は描き直しをまたいで残る。スクロールした位置・フォーカス・打ち込みかけの場所は、手当てなしで保たれる。
 */

/** デッキを組むところで押せるもの（#193、ADR-0028）。 */
export interface DeckEditorHandlers extends Pick<LobbyHandlers, 'onFormat' | 'onRestriction'> {
  /** ✏️ を押して、名前をその場で打ち込めるようにする。 */
  readonly onEditNameStart: () => void
  /** 名前を 1 文字打った。描き直しても打ちかけが残るように、呼ぶ側が覚えておく。 */
  readonly onEditName: (name: string) => void
  /** Enter で決定する。 */
  readonly onEditNameCommit: (name: string) => void
  /** 入力欄を離れて決定する。離れたきっかけのボタンの操作が済むまで、描き直しを待つ（呼ぶ側）。 */
  readonly onEditNameLeave: (name: string) => void
  /** Esc でやめる。打ち込みかけは捨てる。 */
  readonly onEditNameCancel: () => void
  readonly onDescription: (description: string) => void
  /** 組むところの帯から窓を開く・閉じる。 */
  readonly onOpenModal: (modal: DeckEditorModal) => void
  readonly onCloseModal: () => void
  readonly onAdd: (key: string) => void
  readonly onRemove: (key: string) => void
  /** 詳しく表示したままにするカードを決定する。同じカードをもう一度押したら、やめる。 */
  readonly onPin: (key: string) => void
  readonly onSave: () => void
  /** デッキの一覧に戻る。保存していない変更を捨てるかを尋ねるのは呼ぶ側である。 */
  readonly onBack: () => void
  /** 絞り込みの条件を変更した。覚えておくのも、絞り込むのも呼ぶ側である（`pool-filter.ts`）。 */
  readonly onFilter: (filter: PoolFilter) => void
  /** 詳しく絞り込むところを開く・閉じる。 */
  readonly onFilterOpen: (open: boolean) => void
  /** 折りたためる絞り込みの項目が開いた・閉じた。`open` はブラウザが反映した後の開閉。 */
  readonly onToggleFold: (key: string, open: boolean) => void
  /** カード一覧の表示の形を切り替える。 */
  readonly onPoolView: (view: PoolView) => void
  /** スクロールで一覧の続きを描き足す。 */
  readonly onShowMorePool: () => void
  /** カードの詳細を開く・畳む。画面全体は描き直さず、詳細の部品がその場で切り替える。呼ぶ側は開閉を覚える。 */
  readonly onToggleDetail: () => void
}

/** デッキを組むところに表示するもの（#193、ADR-0028）。どれも `deck-builder.ts` がすでに組み立てている。 */
export interface DeckEditorView {
  readonly name: string
  /** ✏️ で名前をその場で打ち込んでいる途中の値。打ち込んでいなければ `undefined`。 */
  readonly editingName: string | undefined
  /** 一度でも保存したデッキか。保存したことが無ければ「保存しました」とは表示しない。 */
  readonly saved: boolean
  readonly description: string
  readonly count: number
  readonly unsaved: boolean
  /** 保存できるか。返事を待っている間と、使えないカードが入っている間は押せない。 */
  readonly savable: boolean
  readonly check: CheckView
  /** 絞り込んだ後のプール。並びはそのまま——描く枚数は `poolShown` で絞る。 */
  readonly pool: readonly PoolRow[]
  /** 絞り込む前のプールの種類の数。「何種のうち何種」を表示する。 */
  readonly poolTotal: number
  readonly poolView: PoolView
  /** カード一覧で、面（または行）を描いている枚数。 */
  readonly poolShown: number
  readonly filter: PoolFilter
  readonly filterChoices: FilterChoices
  /** 詳しく絞り込むところを開いているか。 */
  readonly filterOpen: boolean
  /** 折りたためる絞り込みの項目のうち、開いているものの名前。 */
  readonly openFolds: ReadonlySet<string>
  /** カードの詳細を開いているか。 */
  readonly detailOpen: boolean
  readonly deck: readonly DeckRow[]
  readonly detail: (key: string) => CardDetail | undefined
  readonly pinned: string | undefined
  readonly restrictions: readonly WireRestrictionList[]
  readonly rules: ChosenRules
  readonly refusal: string | undefined
  /** デッキの中身から自動で付くラベル（ADR-0028）。 */
  readonly labels: readonly AutoDeckLabel[]
  /** デッキの内訳：レベルの段ごとの、色別の枚数。 */
  readonly levelBars: readonly LevelBar[]
  /** デッキの内訳：種別ごとの枚数。 */
  readonly typeCounts: readonly TypeCount[]
  /** デッキの内訳：スターの合計。 */
  readonly starTotal: number
  /** 組むところの帯から開いている窓。「ラベル」は #229 が済むまで無い。 */
  readonly modal: DeckEditorModal | undefined
  /** スマートフォンの並べ方の状態と窓口（ADR-0034）。PC の幅では `undefined`。 */
  readonly phone: PhoneControl | undefined
}

/** デッキ構築のタブの並びの名前。タブと中身の両方が同じ名前で結ぶ。 */
const BUILDER_TABS = 'デッキ構築'

/* ---------- スマートフォンの並べ方でだけ表示する部品（ADR-0034、`phone.ts`） ---------- */

/** 畳んだ欄を開閉する、幅いっぱいのボタン。 */
export function PhoneToggle({ label, open, className, onPress }: { readonly label: string; readonly open: boolean; readonly className: string; readonly onPress: () => void }) {
  return (
    <button class={`choice__button phone-only phone-toggle ${className}`} aria-expanded={open} onClick={onPress}>
      <span class="">{label}</span>
      <span class="phone-toggle__mark" aria-hidden="true">
        {open ? '▲' : '▼'}
      </span>
    </button>
  )
}

/**
 * 「カードを探す」「デッキ」のタブ。押したタブが選ばれ、左右の矢印・Home・End で移る。矢印で移った時は、
 * 移った先のタブへフォーカスを移す。
 */
function BuilderTabs({ count, current, onChoose }: { readonly count: number; readonly current: BuilderTab; readonly onChoose: (tab: BuilderTab) => void }) {
  const tabs: readonly { readonly value: BuilderTab; readonly label: string; readonly panels: number }[] = [
    { value: '探す', label: 'カードを探す', panels: 2 },
    { value: 'デッキ', label: `デッキ（${count} 枚）`, panels: 1 },
  ]
  const nodes = useRef(new Map<BuilderTab, HTMLButtonElement>())
  const moveTo = useRef<BuilderTab | undefined>(undefined)
  // 選んだタブでの描き直しが済んでから移す。移る先が Tab で止まれる（`tabIndex` が 0 になる）のは、その後である。
  useLayoutEffect(() => {
    const to = moveTo.current
    if (to === undefined) return
    moveTo.current = undefined
    nodes.current.get(to)?.focus()
  })

  return (
    <div class="phone-only deckbuild__tabs" role="tablist" aria-label={BUILDER_TABS}>
      {tabs.map((tab) => (
        <button
          key={tab.value}
          ref={(node: HTMLButtonElement | null) => {
            if (node !== null) nodes.current.set(tab.value, node)
          }}
          class="choice__button phone-tab"
          id={phoneTabId(BUILDER_TABS, tab.value)}
          role="tab"
          aria-controls={Array.from({ length: tab.panels }, (_, at) => phonePanelId(BUILDER_TABS, tab.value, at)).join(' ')}
          aria-selected={tab.value === current}
          tabIndex={tab.value === current ? 0 : -1}
          onClick={() => onChoose(tab.value)}
          onKeyDown={(event) => {
            const to = tabAfterKey(
              tabs.map((each) => each.value),
              tab.value,
              event.key,
            )
            if (to === undefined) return

            event.preventDefault()
            moveTo.current = to
            onChoose(to)
          }}
        >
          {tab.label}
        </button>
      ))}
    </div>
  )
}

/** 3 つの列の 1 つ。スマートフォンでは、`tab` のタブが表示する中身の `at` 番目の塊になる。 */
function Column({ className, phone, tab, at, children }: {
  readonly className: string
  readonly phone: PhoneControl | undefined
  readonly tab: BuilderTab
  readonly at: number
  readonly children: ComponentChildren
}) {
  const ref = useRef<HTMLDivElement>(null)
  const marks =
    phone === undefined ? {} : { id: phonePanelId(BUILDER_TABS, tab, at), role: 'tabpanel' as const, 'aria-labelledby': phoneTabId(BUILDER_TABS, tab) }
  // 幅が PC に戻った時、Preact は `id` を空にするだけで属性を残すので、取り除く。
  useLayoutEffect(() => {
    if (phone === undefined) ref.current!.removeAttribute('id')
  })

  return (
    <div ref={ref} class={`column ${className}`} {...marks}>
      {children}
    </div>
  )
}

/* ---------- 上の帯 ---------- */

/** ✏️ で名前をその場で打ち込む欄。 */
function NameInput({ value, handlers }: { readonly value: string; readonly handlers: DeckEditorHandlers }) {
  const ref = useRef<HTMLInputElement>(null)
  // ✏️ を押した直後に手を移す。
  useLayoutEffect(() => {
    const input = ref.current!
    queueMicrotask(() => {
      if (document.activeElement !== input) input.focus()
    })
  }, [])

  return (
    <input
      ref={ref}
      type="text"
      maxLength={DECK_NAME_LIMIT}
      value={value}
      aria-label="デッキの名前"
      onInput={(event) => handlers.onEditName(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') handlers.onEditNameCommit(event.currentTarget.value)
        if (event.key === 'Escape') handlers.onEditNameCancel()
      }}
      // 決定した・やめたことで欄が無くなる時にも blur が発生する（Chrome）。そのときは欄がまだ画面に残っている
      // ので、描き直しが済むのを待ってから、画面に残っている欄を離れたときだけ決定する。
      onBlur={(event) => {
        const input = event.currentTarget
        queueMicrotask(() => {
          if (input.isConnected) handlers.onEditNameLeave(input.value)
        })
      }}
    />
  )
}

/** 組むところの上の帯（ADR-0028）。名前の編集・解説・付いているラベル・形式とリストを並べる。 */
function EditorTopbar({ view, handlers }: { readonly view: DeckEditorView; readonly handlers: DeckEditorHandlers }) {
  // スマートフォンでは、解説・ラベル・形式・禁止／制限リストを「デッキの設定」に畳む。上の段が大きいと、カードプールが
  // 1 段ほどしか見えなくなるため。畳んでいても、いまの形式とリストは見出しで分かる（ADR-0034）。
  const phone = view.phone

  return (
    <header class="panel topbar">
      <button class="choice__button" onClick={handlers.onBack}>
        ← デッキ一覧に戻る
      </button>
      <h1 class="topbar__title">デッキ構築</h1>
      <span class="topbar__divider" />
      <div class="deckname">
        {view.editingName !== undefined ? (
          <NameInput value={view.editingName} handlers={handlers} />
        ) : (
          <>
            <span class="deckname__text">{view.name}</span>
            <button class="choice__button icon-button" aria-label="デッキの名前を変える" title="デッキの名前を変える" onClick={handlers.onEditNameStart}>
              ✏️
            </button>
          </>
        )}
      </div>
      {phone !== undefined && (
        <PhoneToggle
          label={`デッキの設定（${rulesSummaryOf(DUEL_FORMATS, view.rules.format, view.restrictions, view.rules.restriction)}）`}
          open={phone.state.builderSettings}
          className="phone-settings-toggle"
          onPress={() => phone.send({ kind: '構築の設定を開閉' })}
        />
      )}
      {(phone === undefined || phone.state.builderSettings) && (
        <>
          <button class="choice__button button--small" aria-haspopup="dialog" onClick={() => handlers.onOpenModal('解説')}>
            {view.description ? '📝 解説' : '📝 解説を書く'}
          </button>
          <LabelList labels={view.labels} extraClass="taglist--bar" />
          <span class="topbar__spacer" />
          <RulesPicker restrictions={view.restrictions} chosen={view.rules} onFormat={handlers.onFormat} onRestriction={handlers.onRestriction} />
        </>
      )}
    </header>
  )
}

/* ---------- デッキの中身 ---------- */

/** 確認した結果（ADR-0021、ADR-0028）。 */
function CheckResult({ check }: { readonly check: CheckView }) {
  const lines =
    check.kind === '確かめている'
      ? ['確かめています']
      : check.kind === '確かめられない'
        ? [check.reason]
        : check.kind === '満たしている'
          ? ['規定を満たしています']
          : check.lines

  return (
    <div class={`check check--${check.kind}`}>
      {lines.map((line) => (
        <p class="">{line}</p>
      ))}
    </div>
  )
}

/**
 * スマートフォンの下の帯に表示する、規定を満たしていないことのマーク（ADR-0034）の中身。表示しない結果なら `undefined`。
 *
 * PC の右の列が文で表示するもの（`CheckResult`）のうち、読み手が動く必要があるものだけをマークにする。使えなくなった
 * カードがあって確認できないときも表示する。PC では不備と同じ見た目で表示していて、保存もできないので、
 * 「カードを探す」のタブにいる間に気づけないと困る。
 */
function checkNoticeOf(check: CheckView): { readonly label: string; readonly spoken: string } | undefined {
  switch (check.kind) {
    case '満たしていない':
      return { label: `規定外 ${check.lines.length} 件`, spoken: `規定を満たしていない点が ${check.lines.length} 件あります。押すとデッキのタブで見られます` }
    case '確かめられない':
      return { label: '確かめられません', spoken: '使えなくなったカードが入っています。押すとデッキのタブで見られます' }
    default:
      return undefined
  }
}

/** デッキの内訳：レベルの段ごとの、色別の積み上げ棒グラフ（ADR-0028）。 */
function LevelBreakdown({ bars }: { readonly bars: readonly LevelBar[] }) {
  const max = Math.max(1, ...bars.map((bar) => bar.total))
  const summary = bars
    .map((bar) => {
      const byColor = bar.byColor
        .filter((each) => each.count > 0)
        .map((each) => `${each.color} ${each.count}`)
        .join('・')
      return `レベル${bar.label} ${bar.total} 枚（${byColor === '' ? 'なし' : byColor}）`
    })
    .join('、')

  return (
    <figure class="levels" role="img" aria-label={`レベルごとの枚数：${summary}`}>
      <span class="levels__caption">レベルごとの枚数</span>
      <div class="levels__bars">
        {bars.map((bar) => (
          <div key={bar.label} class="levels__bar">
            <span class="">{String(bar.total)}</span>
            <div class="levels__stack" style={{ height: `${(bar.total / max) * 74}%` }}>
              {bar.byColor
                .filter(({ count }) => count > 0)
                .map(({ color, count }) => (
                  // 無色には面の色が無いので、灰色の段にする（`levels__seg--無色`）。
                  <div
                    key={color}
                    class={`levels__seg ${color === COLORLESS ? 'levels__seg--無色' : `card--色-${color}`}`}
                    style={{ flexGrow: String(count) }}
                    title={`${color} ${count} 枚`}
                  />
                ))}
            </div>
          </div>
        ))}
      </div>
      <div class="levels__axis">
        {bars.map((bar) => (
          <span key={bar.label} class="">
            {bar.label}
          </span>
        ))}
      </div>
    </figure>
  )
}

/** デッキの内訳：種別ごとの枚数と、その下にスターの合計（ADR-0028）。 */
function TypeCounts({ typeCounts, starTotal }: { readonly typeCounts: readonly TypeCount[]; readonly starTotal: number }) {
  return (
    <ul class="types" aria-label="種別ごとの枚数">
      {typeCounts.map(({ type, count }) => (
        <li key={type} class={count === 0 ? 'types__zero' : ''} {...(typeShownAs(type) !== type ? { 'aria-label': `${type} ${count}` } : {})}>
          <span class="">{typeShownAs(type)}</span>
          <span class="">{String(count)}</span>
        </li>
      ))}
      <li key="スター合計" class="types__stars" aria-label={`スターの合計 ${starTotal} 個`}>
        <span class="">
          <Star count={1} reverse={false} />
          スター合計
        </span>
        <span class="">{String(starTotal)}</span>
      </li>
    </ul>
  )
}

/** 右の列の「デッキ」のパネル。PC では、保存のボタンもこの下に置く。 */
function DeckPanel({ view, handlers, onPreview, onLeave, savebar }: {
  readonly view: DeckEditorView
  readonly handlers: DeckEditorHandlers
  readonly onPreview: OnPreview
  readonly onLeave: () => void
  readonly savebar: ComponentChildren
}) {
  let unusableOrdinal = 0

  return (
    <section class="panel panel--deck">
      <div class="panel__head">
        <h2 class="panel__title">デッキ</h2>
        <span class="panel__aside">
          <strong class="">{String(view.count)}</strong>
          {' 枚'}
        </span>
      </div>
      <div class="breakdown">
        <LevelBreakdown bars={view.levelBars} />
        <TypeCounts typeCounts={view.typeCounts} starTotal={view.starTotal} />
      </div>
      <CheckResult check={view.check} />
      {view.refusal !== undefined && <p class="refusal">{`行えませんでした: ${view.refusal}`}</p>}
      <div class="decklist__head">
        <span class="">カード</span>
        <span class="">枚数</span>
      </div>
      <div class="decklist rows" onMouseLeave={onLeave}>
        {view.deck.length === 0 && <p class="pool__none">まだカードが入っていません</p>}
        {view.deck.map((row) => {
          if (row.kind === '使える') {
            return (
              <CardRow key={row.key} row={row} pinned={row.key === view.pinned} handlers={handlers} onPreview={onPreview} phone={view.phone} withStats={false} />
            )
          }
          unusableOrdinal += 1

          return <UnusableCardRow key={row.key} rowKey={row.key} count={row.count} ordinal={unusableOrdinal} handlers={handlers} />
        })}
      </div>
      {savebar}
    </section>
  )
}

/** 保存の状態の文。一度も保存していない新しいデッキは、触っていなくても「保存しました」とは言えない。 */
function SaveState({ view }: { readonly view: DeckEditorView }) {
  return (
    <span class={`savebar__state${view.unsaved ? ' savebar__state--未保存' : ''}`}>{view.unsaved ? '保存していない変更があります' : view.saved ? '保存しました' : ''}</span>
  )
}

function SaveButton({ view, handlers }: { readonly view: DeckEditorView; readonly handlers: DeckEditorHandlers }) {
  return (
    <button class="choice__button button--primary" disabled={!view.savable} onClick={handlers.onSave}>
      保存する
    </button>
  )
}

/**
 * スマートフォンでは、枚数と保存を画面の下の帯に表示し、どちらのタブでも見えるようにする（ADR-0034）。
 * デッキの枚数は形式で決まった枚数が無いので、いまの枚数だけを表示する。
 *
 * 規定を満たしていないことは「デッキ」のタブの中にしか出ないので、「カードを探す」のタブでも気づけるよう、
 * 満たしていないときだけマークを表示する。帯を高くしないよう、保存の状態の文の場所に、その文の代わりに表示する。
 * 確認している間・満たしているときは表示せず、保存の状態の文を表示する。
 */
function PhoneBar({ view, handlers, phone }: { readonly view: DeckEditorView; readonly handlers: DeckEditorHandlers; readonly phone: PhoneControl }) {
  const notice = checkNoticeOf(view.check)

  return (
    <div class="phonebar">
      <span class="phonebar__count">
        <strong class="">{String(view.count)}</strong>
        {' 枚'}
      </span>
      {notice === undefined ? (
        <SaveState view={view} />
      ) : (
        // 押すと「デッキ」のタブへ移り、確認した結果の文が見える位置へ持っていく。
        <button
          class="choice__button phonebar__notice"
          aria-label={`${notice.label}。${notice.spoken}`}
          onClick={() => phone.send({ kind: '確かめた結果を見る', sight: builderSight() })}
        >
          <span class="phonebar__notice-mark" aria-hidden="true">
            ⚠
          </span>
          <span class="">{notice.label}</span>
        </button>
      )}
      <SaveButton view={view} handlers={handlers} />
    </div>
  )
}

/* ---------- 重ねて表示するもの ---------- */

/** 解説を読む・書く窓（ADR-0028）。押す前に尋ねるところ（`.confirm`）と同じ見た目にする。 */
function DescriptionModal({ view, handlers }: { readonly view: DeckEditorView; readonly handlers: DeckEditorHandlers }) {
  const textarea = useRef<HTMLTextAreaElement>(null)
  // 開いた時に 1 度だけ、入力欄へフォーカスを移す。
  useLayoutEffect(() => {
    const node = textarea.current!
    queueMicrotask(() => node.focus())
  }, [])

  return (
    <div
      class="confirm"
      onKeyDown={(event) => {
        if (event.key === 'Escape') handlers.onCloseModal()
      }}
      // 重ねた層の外側（暗くしたところ）を押すと閉じる。
      onClick={(event) => {
        if (event.target === event.currentTarget) handlers.onCloseModal()
      }}
    >
      <div class="confirm__box" role="dialog" aria-modal="true" aria-label="デッキの解説">
        <h2 class="confirm__title">{`「${view.name}」の解説`}</h2>
        <div class="confirm__body">
          <textarea
            ref={textarea}
            rows={8}
            maxLength={DECK_DESCRIPTION_LIMIT}
            placeholder="解説（無くてもかまいません）"
            value={view.description}
            onInput={(event) => handlers.onDescription(event.currentTarget.value)}
          />
          <p class="confirm__hint">保存するまで、デッキには残りません（1000 文字まで）</p>
        </div>
        <div class="confirm__buttons">
          <button class="choice__button button--primary" onClick={handlers.onCloseModal}>
            閉じる
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * スマートフォンで、カードを 1 回押したときの詳細のシート（ADR-0034）。カードの詳細と、1 枚抜く・今の枚数・1 枚入れるの
 * ボタン、一番下に閉じるボタンを置く。枚数の増減は一覧の下の＋・−と同じ操作（`onAdd`・`onRemove`）で、送るものは変化しない。
 */
function CardSheet({ cardKey, detail, view, handlers, phone, makerCatalog }: {
  readonly cardKey: string
  readonly detail: CardDetail
  readonly view: DeckEditorView
  readonly handlers: DeckEditorHandlers
  readonly phone: PhoneControl
  readonly makerCatalog: MakerCatalog
}) {
  const close = (): void => phone.send({ kind: 'カードのシートを閉じる' })
  const count = view.deck.find((row) => row.kind === '使える' && row.key === cardKey)?.count ?? 0
  const minus = useRef<HTMLButtonElement>(null)
  const plus = useRef<HTMLButtonElement>(null)
  // 抜ききると「1 枚抜く」は押せなくなる。押せない要素にはフォーカスを置けないので、「1 枚入れる」へ移す。
  useLayoutEffect(() => {
    if (count === 0 && document.activeElement === minus.current) plus.current!.focus()
  }, [count])

  return (
    <>
      {/* シートの外を暗くした背面。押すと閉じる。 */}
      <div class={`phone-only phone-sheet-backdrop ${PHONE_BACKDROP}`} onClick={close} />
      <section
        class="phone-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={`「${detail.name}」の詳細`}
        tabIndex={-1}
        data-phone-sheet=""
        onKeyDown={(event) => {
          if (event.key === 'Escape') close()
        }}
      >
        <div class="detail">
          <PoolDetailContent detail={detail} makerCatalog={makerCatalog} />
        </div>
        <div class="phone-sheet__counter" role="group" aria-label={`「${detail.name}」 デッキに ${count} 枚`}>
          <button ref={minus} class="choice__button" disabled={count === 0} onClick={() => handlers.onRemove(cardKey)}>
            1 枚抜く
          </button>
          <span class={`counter__count${count > 0 ? ' counter__count--入っている' : ''}`} aria-hidden="true">{`×${count}`}</span>
          <button ref={plus} class="choice__button button--primary" onClick={() => handlers.onAdd(cardKey)}>
            1 枚入れる
          </button>
        </div>
        <button class="choice__button phone-sheet__close" onClick={close}>
          閉じる
        </button>
      </section>
    </>
  )
}

/* ---------- 画面 ---------- */

export interface DeckEditorProps {
  readonly view: DeckEditorView
  readonly handlers: DeckEditorHandlers
  /** カードの面のブロックのロゴと、絞り込みのブロックの名前に使う。 */
  readonly makerCatalog: MakerCatalog
  /** 絞り込みを閉じている時に、エキスパンションの代わりに表示する略号。 */
  readonly expansionCodes: Readonly<Record<string, string>>
}

/**
 * デッキを組むところ（#193、ADR-0028）。上に帯、下に 3 列（絞り込みとカードの詳細／カード一覧／
 * デッキ）を並べ、画面の高さに収める。
 *
 * 不備があっても保存できる（ADR-0021）。確認した結果は読むためのもので、保存を止めない。
 */
export function DeckEditor({ view, handlers, makerCatalog, expansionCodes }: DeckEditorProps) {
  const phone = view.phone
  // カーソルを合わせている間は詳細に仮に表示し、離れたら押して決定したものに戻す。詳細のパネルが無ければ何もしない。
  const preview = useRef<DetailPreview>(null)
  const onPreview: OnPreview = (key, source) => preview.current?.show(key, source)
  const onLeave = (): void => preview.current?.showPinned()
  const sheetKey = phone?.state.sheetCard
  // 詳細を取得できないカード（プールから消えた）なら、シートを表示しない。
  const sheetDetail = sheetKey === undefined ? undefined : view.detail(sheetKey)

  return (
    // スマートフォンでは、「カードを探す」「デッキ」のタブで 2 つの見え方を切り替える（CSS が class で表示を分ける）。
    <div class={phone === undefined ? 'deckbuild' : `deckbuild deckbuild--tab-${phone.state.builderTab}`}>
      <EditorTopbar view={view} handlers={handlers} />
      {phone !== undefined && (
        <BuilderTabs
          count={view.count}
          current={phone.state.builderTab}
          // 押した時点のページの見え方を渡す。スクロールの置き直しは、描き直したあとに `index.ts` が行う。
          onChoose={(tab) => phone.send({ kind: 'デッキ構築のタブ', tab, sight: builderSight() })}
        />
      )}
      <div class="columns">
        {/*
          左列：絞り込み（上）とカードの詳細（下）。スマートフォンでは、絞り込みは畳んでおき、カードの詳細は
          表示しない（カードを押すと、シートで表示される）。
        */}
        <Column className="column--left" phone={phone} tab="探す" at={0}>
          {phone !== undefined && (
            <PhoneToggle
              label={isFiltering(view.filter) ? '絞り込み（絞り込み中）' : '絞り込み'}
              open={phone.state.builderFilter}
              className="phone-filter-toggle"
              onPress={() => phone.send({ kind: '構築の絞り込みを開閉' })}
            />
          )}
          {(phone === undefined || phone.state.builderFilter) && (
            <FilterPanel view={view} handlers={handlers} makerCatalog={makerCatalog} expansionCodes={expansionCodes} />
          )}
          {phone === undefined && <PoolDetailPanel view={view} onToggleDetail={handlers.onToggleDetail} preview={preview} makerCatalog={makerCatalog} />}
        </Column>
        {/* 中央列：カード一覧。 */}
        <Column className="column--center" phone={phone} tab="探す" at={1}>
          <section class="panel">
            <div class="panel__head">
              <h2 class="panel__title">カード一覧</h2>
              <div class="panel__aside panel__aside--tools">
                <span class="">
                  <strong class="">{String(view.pool.length)}</strong>
                  {` / ${view.poolTotal} 種`}
                </span>
                <ViewSwitch current={view.poolView} onChoose={handlers.onPoolView} />
              </div>
            </div>
            <PoolList view={view} handlers={handlers} onPreview={onPreview} onLeave={onLeave} makerCatalog={makerCatalog} />
          </section>
        </Column>
        {/* 右列：デッキ。 */}
        <Column className="column--right" phone={phone} tab="デッキ" at={0}>
          <DeckPanel
            view={view}
            handlers={handlers}
            onPreview={onPreview}
            onLeave={onLeave}
            savebar={
              phone === undefined && (
                <div class="savebar">
                  <SaveState view={view} />
                  <SaveButton view={view} handlers={handlers} />
                </div>
              )
            }
          />
        </Column>
      </div>
      {phone !== undefined && <PhoneBar view={view} handlers={handlers} phone={phone} />}
      {phone !== undefined && sheetKey !== undefined && sheetDetail !== undefined && (
        // 別のカードのシートは、作成し直す。
        <CardSheet key={sheetKey} cardKey={sheetKey} detail={sheetDetail} view={view} handlers={handlers} phone={phone} makerCatalog={makerCatalog} />
      )}
      {view.modal === '解説' && <DescriptionModal view={view} handlers={handlers} />}
    </div>
  )
}

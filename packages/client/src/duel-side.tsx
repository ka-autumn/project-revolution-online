import type { CardId, MakerCatalog } from '@revolution/engine'
import { Fragment } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'

import { BoardCard } from './board-card.js'
import { CardDetailParts } from './card-detail.js'
import { CardTextParagraphs } from './card-text.js'
import type { AimKind } from './input-model.js'
import { peekGuide, peekStats } from './phone-peek.js'
import type { PeekPlace } from './phone-peek.js'
import { PhoneClose, phoneSheetAttributes } from './phone-parts.js'
import type { BoardView, CardView, JudgmentStepView, PhaseView } from './view-model.js'

/*
 * 対戦画面の右の列（ログとカードの詳細）、フェイズの一覧、スマートフォンの帯（ADR-0027・ADR-0034・ADR-0078）。
 * 何を表示するかはビューモデルがすでに決定していて、ここは並べるだけである（#14）。
 */

type FaceUpCard = CardView & { readonly kind: '表' }

/** 左の列に、フェイズの一覧の代わりに表示する、手順（スマッシュ判定かバトル）のステップの一覧。 */
export interface ProcedureStepsProps {
  readonly kind: 'スマッシュ判定' | 'バトル'
  /** 札に続ける文。判定なら「相手のダメージ」、バトルなら場所（「中央エリア・中」）。 */
  readonly title: string
  readonly steps: readonly JudgmentStepView[]
}

const stepClass = (base: string, status: PhaseView['status']): string => (status === 'これから' ? base : `${base} ${base}--${status}`)

/**
 * 手順のステップの一覧。フェイズの一覧に重ねるので、枠の位置と大きさは変化しない。収まらない枚数の時は、
 * 今のステップと、その次の行が見える位置まで動かす。
 */
function ProcedureSteps({ kind, title, steps }: ProcedureStepsProps) {
  const node = useRef<HTMLOListElement>(null)
  useLayoutEffect(() => {
    const list = node.current
    const current = list?.querySelector<HTMLElement>('.phases__item--今')
    if (list === null || current === null || current === undefined) return
    list.scrollTop = current.offsetTop - list.clientHeight + current.offsetHeight * (steps.at(-1)?.status === '今' ? 1 : 2)
  })

  return (
    <ol ref={node} class="phases phases--手順" aria-label={`${kind}のステップ`}>
      <li class="phases__procedure">
        <span class="procedure__kind">{kind}</span>
        {title}
      </li>
      {steps.map(({ text, note, side, status }) => (
        <li key={text} class={`${stepClass('phases__item', status)} phases__item--${side}`} aria-current={status === '今' ? 'step' : undefined}>
          {text}
          {note !== undefined && <b class="phases__recover">{note}</b>}
        </li>
      ))}
    </ol>
  )
}

/**
 * フェイズの一覧。済んだもの・今のものを見分けられるようにする（ADR-0027）。`procedure` を渡すと、その上に手順の
 * ステップの一覧を重ねる。フェイズの一覧は、枠の大きさを保つために、見えない状態で残す。
 */
export function Phases({ phases, procedure }: { readonly phases: readonly PhaseView[]; readonly procedure?: ProcedureStepsProps | undefined }) {
  const list = (
    <ol key="phases" class={procedure === undefined ? 'phases' : 'phases phases--隠す'} aria-label="フェイズ" aria-hidden={procedure === undefined ? undefined : 'true'}>
      {phases.map((phase) => (
        <li
          key={phase.phase}
          class={stepClass('phases__item', phase.status)}
          aria-current={phase.status === '今' ? 'step' : undefined}
        >
          {phase.phase}
          {phase.status === '今' && <span class="phases__now">いま</span>}
        </li>
      ))}
    </ol>
  )

  return (
    <div class="phases-frame">
      {list}
      {/* 判定とバトルで別の要素にする。一覧の送り位置を、手順が替わった時に持ち越さないためである。 */}
      {procedure !== undefined && <ProcedureSteps key={procedure.kind} {...procedure} />}
    </div>
  )
}

/**
 * 起きたできごとを並べる（#95）。新しいものを先頭に置く（#111）。
 *
 * 出せるのは届いた分だけである。見てはならないカードは名指しされないまま届く
 * （`perspective.ts` の `DuelPerspective.log`）ので、ここで隠すことは無い。
 *
 * 並びを逆にしても番号は起きた順のままにするため、`<ol>` の `reversed` 属性に任せる
 * （`lines` の並びは `view-model.ts` の `logLines` がすでに新しい順にしている）。行を見分ける値は、
 * 起きた順の番号（先頭が最後の番号）にする。新しい行が先頭に増えても、古い行は同じ要素のまま残る。
 */
export function LogPanel({ lines, sheet, fold }: {
  readonly lines: BoardView['log']
  /** スマートフォンで、シートとして開いている時の閉じる動き。 */
  readonly sheet?: { readonly onClose: () => void } | undefined
  /**
   * まとめの行の開閉（仕様書の「操作ログの効果の行」）。開いているまとまりは画面の側が覚え（`index.ts`）、描き直しや
   * 新しい行の追加をまたいで残す。渡さなければ、どのまとまりも閉じたまま開閉できない。
   */
  readonly fold?: { readonly open: ReadonlySet<number>; readonly onToggle: (key: number) => void } | undefined
}) {
  // まとめの行ごとの、開閉する 1 体ずつの行の ID。まとめの行ごとに全部の行をたどらないよう、1 度だけ集計する。
  const memberIds = new Map<number, string[]>()
  lines.forEach((line, i) => {
    if (line.fold?.role !== '1体') return
    const ids = memberIds.get(line.fold.key) ?? []
    ids.push(`log-fold-${line.fold.key}-${lines.length - i}`)
    memberIds.set(line.fold.key, ids)
  })
  return (
    <section class={sheet === undefined ? 'log' : 'log phone-sheet--open'} {...(sheet === undefined ? {} : phoneSheetAttributes('ログ'))}>
      <h2 class="log__title">{`操作ログ（${lines.length}）`}</h2>
      <ol class="log__list" reversed>
        {lines.map((line, i) => {
          const whose = line.whose !== undefined && line.kind === 'できごと' && <span class="log__whose">{line.whose}</span>
          const open = line.fold !== undefined && fold?.open.has(line.fold.key) === true
          return (
            <li
              key={lines.length - i}
              id={line.fold?.role === '1体' ? `log-fold-${line.fold.key}-${lines.length - i}` : undefined}
              // 区切りの行は、進行の切れ目として中央寄せの見た目にする（ADR-0027）。誰のものかは
              // whose のクラスと重ねて付く——区切りの中にも「自分の第2ターン終了」のように持ち主はいる。
              class={`log__item${line.whose === undefined ? '' : ` log__item--${line.whose}`}${line.kind === '区切り' ? ' log__item--区切り' : ''}${line.fold === undefined ? '' : ` log__item--${line.fold.role}`}`}
              // 入れ子になった手順の中を字下げする（#133）。深さに上限が無いので、深さごとの
              // クラスを並べるかわりに数として渡す（`style.css` の `.log__item`）。
              style={{ '--log-depth': String(line.depth) }}
              // まとまりの 1 体ずつの行は、まとめの行を開いている間だけ表示する。
              hidden={line.fold?.role === '1体' && !open}
            >
              {line.fold?.role === 'まとめ' ? (
                // 行全体を押せるボタンにする。開いているかは、マークと `aria-expanded` で伝える。
                <button
                  type="button"
                  class="log__fold"
                  aria-expanded={open ? 'true' : 'false'}
                  aria-controls={(memberIds.get(line.fold.key) ?? []).join(' ')}
                  onClick={() => fold?.onToggle(line.fold!.key)}
                >
                  <span class="log__mark" aria-hidden="true" />
                  {whose}
                  <span class="log__text">{line.text}</span>
                </button>
              ) : (
                <>
                  {/* 誰のできごとかを色だけで区別させない。文字でも表示する。区切りの行は文の中で言っている
                      （`view-model.ts` の `separator`）ので、重ねて添えない。 */}
                  {whose}
                  <span class="log__text">{line.text}</span>
                </>
              )}
            </li>
          )
        })}
      </ol>
      {sheet !== undefined && <PhoneClose label="閉じる" onClose={sheet.onClose} />}
    </section>
  )
}

/** カードの詳細に表示するカードの持ち主。乗せた・フォーカスしたカードを覚える。そのカードが盤面から無くなったら忘れて、既定へ戻す（`duel-screen.tsx`）。 */
export interface DetailStore {
  /** 乗せたカードの識別子。乗せていなければ `undefined`（既定のカードを表示する）。 */
  hover: CardId | undefined
  /** 乗せた・フォーカスした要素。Esc でここへ戻す。 */
  source: HTMLElement | undefined
  /** 詳細の部品が、乗せたカードの変化を受け取る関数。 */
  notify: (() => void) | undefined
}

export function newDetailStore(): DetailStore {
  return { hover: undefined, source: undefined, notify: undefined }
}

const GUIDE = 'カードにマウスを乗せるか、フォーカスすると、ここに詳細が出ます。'

/**
 * カードの詳細（右の列、ADR-0027）。カードの詳細を浮かせて表示する仕組みは要らない——固定の
 * 高さで 1 か所に置く。中身の入れ替えは、`duel-screen.tsx` の `useCardDetail` が `store` を通して行う。
 *
 * 描く前の `cardsById` に無い、表側が見えないカードは、案内に戻す。
 */
export function DetailPanel({ store, defaultId, cardsById, makerCatalog }: {
  readonly store: DetailStore
  readonly defaultId: CardId | undefined
  readonly cardsById: ReadonlyMap<CardId, CardView>
  readonly makerCatalog: MakerCatalog
}) {
  const [, bump] = useState(0)
  const node = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    store.notify = () => bump((count) => count + 1)

    return () => {
      store.notify = undefined
    }
  }, [store])

  const shown = cardsById.get(store.hover ?? defaultId ?? '')
  const card = shown?.kind === '表' ? shown : undefined
  // 本文と注記の領域は、読むために手を置ける・名前を付けた領域にする。カードが替わったあと、空の領域には付けない。
  useLayoutEffect(() => {
    for (const [selector, label] of [['.card__lines', 'カードの本文'], ['.detail__annotations', '注記・誘発待ち・与えられた能力']] as const) {
      const region = node.current?.querySelector<HTMLElement>(selector)
      if (region === null || region === undefined) continue
      if (region.childElementCount === 0) {
        region.removeAttribute('tabindex')
        region.removeAttribute('role')
        region.removeAttribute('aria-label')
        continue
      }
      region.tabIndex = 0
      region.setAttribute('role', 'region')
      region.setAttribute('aria-label', label)
    }
  })

  return (
    <section
      ref={node}
      class="panel detail"
      aria-label="カードの詳細"
      aria-live="polite"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || store.source === undefined) return
        event.preventDefault()
        event.stopPropagation()
        store.source.focus({ preventScroll: true })
      }}
    >
      {card === undefined ? (
        <p class="detail__none">{GUIDE}</p>
      ) : (
        <Fragment key={card.id}>
          <CardDetailParts card={card} makerCatalog={makerCatalog} />
          <p class="detail__read-guide">Dキーで詳細へ・Escキーでカードへ</p>
        </Fragment>
      )}
    </section>
  )
}

/** 行き先を選んでいる間の帯（スマートフォン、ADR-0034）の材料。 */
export interface PeekProps {
  readonly card: FaceUpCard
  readonly place: PeekPlace
  /** 行き先を絞る手の種類。案内の文を決定する。 */
  readonly aim: AimKind
  /** 「詳細」を押した。いつものシートに詳細だけを表示する。 */
  readonly onDetail: () => void
  /** 「選択をやめる」を押した。「カードの選択をやめる」と同じ処理。 */
  readonly onCancel: () => void
}

/**
 * 行き先を選んでいる間の、盤面を隠さない低い帯（スマートフォン、ADR-0034）。画面の下に付け、操作の帯のかわりに
 * なる。左にカードの絵、右に上から、名前と特徴・「詳細」、数値の札、テキスト、案内の文と「選択をやめる」。
 *
 * 数値や案内の文は `phone-peek.ts` が決定する。ここは並べるだけ。大きさ（上は自分の手札の行の上端まで、カードの絵は
 * 右の中身の高さ）は、描いたあとに測って置く（`phone-board.ts`）。表示されたことが読み上げに伝わるよう、名前を付けた
 * 領域にして、更新を丁寧に読ませる（`aria-live`）。手は帯の中へ移さない（選びかけの手の置き場所を崩さない）。
 */
export function Peek({ card, place, aim, onDetail, onCancel, makerCatalog }: PeekProps & { readonly makerCatalog: MakerCatalog }) {
  const traits = [...card.attributes, ...(card.modified?.addedAttributes ?? []).map((attribute) => `+${attribute}`)]
  // 2 行になるときに割ってよい位置（「を」の後ろ）にだけ、切れ目を入れる。
  const [first, second] = peekGuide(aim)

  return (
    <section class="phone-only peek" role="region" aria-label="選んでいるカード" aria-live="polite">
      {/* カードの絵。読み上げは右の中身が受け持つので、絵は隠す。手の止まる先にも、押す先にもしない。 */}
      <BoardCard card={card} makerCatalog={makerCatalog} decorative />
      <div class="peek__body">
        <div class="peek__head">
          <div class="peek__title">
            <p class="peek__name">{card.name}</p>
            <p class="peek__kind">{traits.join(' | ')}</p>
          </div>
          <button class="choice__button peek__more" aria-label={`${card.name}の詳細を全部見る`} onClick={onDetail}>
            詳細
          </button>
        </div>
        <dl class="peek__stats">
          {peekStats(card, place).map((stat) => (
            <div key={stat.label} class={`peek__stat${stat.change === undefined ? '' : ` peek__stat--${stat.change}`}`}>
              <dt class="">{stat.label}</dt>
              {/* 色と ▲▼ だけに頼らない。読み上げには、元の値も添えた文を読ませる。 */}
              <dd class="" aria-label={stat.valueReading !== String(stat.value) ? stat.valueReading : undefined}>
                {String(stat.value)}
              </dd>
            </div>
          ))}
        </dl>
        <div class="peek__text">{card.text.length > 0 ? <CardTextParagraphs lines={card.text} /> : '（テキストなし）'}</div>
        <div class="peek__foot">
          <p class="peek__guide">
            {first}
            <wbr />
            {second}
          </p>
          <button class="choice__button peek__cancel" onClick={onCancel}>
            選択をやめる
          </button>
        </div>
      </div>
    </section>
  )
}

/** 画面の隅に置く、ターンとフェイズの 1 行（「第3ターン・メイン」）。 */
export function phoneTurnLine(view: Pick<BoardView, 'turnNumber' | 'phases'>): string {
  const phase = view.phases.find((each) => each.status === '今')?.phase

  return phase === undefined ? view.turnNumber : `${view.turnNumber}・${phase.replace(/フェイズ$/, '')}`
}

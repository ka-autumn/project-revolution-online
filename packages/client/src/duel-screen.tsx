import type { CardId, MakerCatalog, Player, TrackingId } from '@revolution/engine'
import type { ComponentChild, ComponentChildren } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'

import { applyBoardTabStops, listenBoardKeyboard } from './board-keyboard.js'
import type { BoardPicking } from './board-picking.js'
import type { ShownDraw } from './card-draw.js'
import type { CardRotation } from './card-orientation.js'
import { ActFlights } from './act-flights.js'
import { BattleStage } from './battle-stage.js'
import type { StageLook } from './battle-stage.js'
import { ActedCardsContext, BoardGrid, CardRotationsContext, DrawFlights, Drawer, Hand, MakerCatalogContext, PlayerPanel, Procedure } from './duel-board.js'
import type { ListZone } from './duel-board.js'
import { DetailPanel, LogPanel, Peek, Phases, newDetailStore, phoneTurnLine } from './duel-side.js'
import type { DetailStore, PeekProps, ProcedureStepsProps } from './duel-side.js'
import { markDialog } from './dialog-focus.js'
import { SkipAnimationButton } from './duel-overlay.js'
import type { ActedCard, PlayerEffect, ShownAct } from './phase-acts.js'
import { PhoneBackdrop, PhoneClose, PhoneOpen, phoneSheetAttributes } from './phone-parts.js'
import type { DuelSheet, PhoneControl } from './phone.js'
import { battleStepViews, judgmentStepViews, zoneOf } from './view-model.js'
import type { BoardView, CardView, SideView } from './view-model.js'

/*
 * 対戦画面の枠（ADR-0027・ADR-0078）。3 列に分け、画面の高さにぴったり収める。盤面・操作パネル・右の列・
 * スマートフォンの帯とシート・盤面の上に重ねる層を、ここで並べる。
 *
 * 要素は描き直しをまたいで残る。作成し直さないので、スクロールした位置・フォーカス・押している最中の要素は、
 * 戻さなくても保たれる。作成し直しに頼っていた初期化（カードの詳細を既定に戻す、キーボードの止まる先を
 * 置き直す）は、描くたびに走る効果（`useLayoutEffect`）に移してある。
 */

/**
 * カードを選んでいる間の「押せるもの」を見分けるクラス・属性。押されたものがこれらの中にあれば、選びかけを外さない。
 *
 * 中身は ADR-0031 の「押せるもの」の一覧と 1 対 1 で対応する。どれが押せるかはここで決定せず、
 * 描いた側のクラス・属性に頼る——押せるかどうかを 2 か所で決定しない（ADR-0010、`input-model.ts` の
 * `choicePicking` と同じ考え方）。
 */
const KEEPS_PICKING = [
  'button', // ボタン
  '[role="button"]', // ボタンのように振る舞うもの全般（捨札・リムーブの束を開くもの、山札、トラップゾーン）
  '.card--押せる', // 押せるカード
  '.square--置き先', // 光っている行き先（スクエア）
  '.zone--置き先', // 光っている行き先（自分のトラップゾーン）
  '.zone--使える', // バトル中に光っている、使えるトラップのある自分のトラップゾーン
  '.pile--押せる', // 押せる山札
  '.picker', // カードの一覧（捨札・リムーブを見る一覧と、効果で選ぶ一覧）
  '.dialog', // 手を聞くダイアログ
  '.duel__right', // 右の列（カードの詳細）
  '.peek', // スマートフォンで、行き先を選んでいる間の帯（案内の文やカードの絵を押しても、選びかけを外さない）
  '.phone-sheet--open', // スマートフォンで開いているシート（操作パネル・ログ）
  '.phone-sheet-backdrop', // 同じシートの外の暗い背面（押すとシートを閉じる）
].join(', ')

/** 回っているカードが無い時の値。描き直すたびに作成すると、盤面の部品が毎回描き直しになる。 */
const NO_ROTATIONS: ReadonlyMap<TrackingId, CardRotation> = new Map()
const NO_DRAWS: readonly ShownDraw[] = []
const NO_ACTED_CARDS: ReadonlyMap<TrackingId, ActedCard> = new Map()

/** 押されたものが、カードを選んでいる間の「押せるもの」か。そうなら選びかけを外さない。 */
function keepsPicking(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(KEEPS_PICKING) !== null
}

/** 対戦画面で押せるもの・表示するものをまとめて渡す（ADR-0027）。 */
export interface DuelScreenProps {
  readonly view: BoardView
  readonly ownName: string
  readonly opponentName: string
  readonly makerCatalog: MakerCatalog
  /** 操作するところの中身（見出し・フェイズの下）。部屋を出るボタンまで含める。スマートフォンの開くボタンは含めない。 */
  readonly controls: ComponentChildren
  /** スマートフォンの操作の帯に表示する、行える手の数。 */
  readonly actionCount: number
  /**
   * 演出の間か（ADR-0080）。演出の間は、スマートフォンの操作の帯に「行える手」を開くボタンを表示しない。
   * 帯には、優先権の 1 行と、`controls` の待つ文だけが残る。
   */
  readonly animating?: boolean | undefined
  /** いま向きが回っている盤面のカード（`animation-clock.ts` の `AnimationFrame`）。 */
  readonly rotations?: ReadonlyMap<TrackingId, CardRotation> | undefined
  /** 山札から手札へ動いているカードと、着いて光っているカード。 */
  readonly draws?: readonly ShownDraw[] | undefined
  /** 今の場面の中の動き（スマッシュと、スマッシュ判定）と、その途中の盤面のカード・プレイヤーの枠。 */
  readonly act?: ShownAct | undefined
  readonly actedCards?: ReadonlyMap<TrackingId, ActedCard> | undefined
  readonly playerEffects?: ReadonlyMap<Player, PlayerEffect> | undefined
  /**
   * 相手を待っている間の「考え中」を表示するか（対戦画面の仕様書の「相手を待っている間」）。PC は相手のプレイヤーの枠、
   * スマートフォンは手順の帯の場所に表示する。画面の中央には表示しない。
   */
  readonly opponentThinking?: boolean | undefined
  /** 操作ログのまとめの行の開閉（`duel-side.tsx` の `LogPanel`）。 */
  readonly logFold?: { readonly open: ReadonlySet<number>; readonly onToggle: (key: number) => void } | undefined
  /**
   * バトルのスクエアを拡大した枠（`battle-stage.tsx`）。`live` は、枠の中のカードがカードの詳細・キーボード・読み上げを
   * 受け持つか（拡大をやめている間は偽）。`look` は、クリックモードでバトル中に手を選ぶ時の「盤面を見る」の操作。
   */
  readonly battleStage?: { readonly live: boolean; readonly look?: StageLook | undefined } | undefined
  /** 「盤面を見る」で拡大をやめている間だけ渡す。手順の帯とバトルのスクエアを押すと、拡大に戻る。 */
  readonly onReturnToBattle?: (() => void) | undefined
  /**
   * 流れている演出を飛ばす（ADR-0083）。渡した時だけ、左の列の先頭に「演出を飛ばす」のボタンを置く（画面では
   * 右下に浮かぶ）。CPU とのデュエルの演出の間だけ渡す。
   */
  readonly onSkipAnimation?: (() => void) | undefined
  readonly picking?: BoardPicking | undefined
  /**
   * 操作のしかたがクリックか（演出・繋がっていない間も含む）。キーボードの配線（盤面の区画・矢印キー・
   * DOM の順）はクリックモードにだけ掛ける。ボタンモードは変更しない（ADR-0033）。
   */
  readonly clickMode: boolean
  readonly onOpenPile: (player: Player, zone: ListZone) => void
  /**
   * スマートフォンの並べ方の状態と、それを進める操作（`send`・`settle`、ADR-0034）。PC の幅では渡さない。渡すときは `clickMode` も真にする。
   */
  readonly phone?: PhoneControl | undefined
  /** 開いているシート。確認・選ぶシートや一覧、決着が表示されている間は開かない。 */
  readonly sheet?: DuelSheet | undefined
  /** 行き先を選んでいる間の低い詳細の帯（スマートフォン）の材料。 */
  readonly peek?: PeekProps | undefined
  /** 演出・決着の層、設定の窓、見る一覧、選ぶ一覧、確認の問い。それぞれ、開いた単位ごとに別の `key` を付けて渡す。 */
  readonly overlay?: ComponentChild
  readonly settingsWindow?: ComponentChild
  readonly viewingPile?: ComponentChild
  readonly choosePicker?: ComponentChild
  readonly dialog?: ComponentChild
  /** 設定の窓・見る一覧・選ぶ一覧・確認の問いの、開いた単位を見分ける元。表示されている層だけを、DOM の並びと同じ順に並べる。 */
  readonly layerSources: readonly object[]
  /** 表側が見えているカードすべて（`view-model.ts` の `visibleCardViewsIn`）。詳細の取得元に使う。 */
  readonly cardsById: ReadonlyMap<CardId, CardView>
  /**
   * カードの詳細の既定に表示するカード。盤面で選んでいるカード（`picking.picked`）のかわりに使う。
   * 能力を選ぶ一覧で選びかけの札があるとき、その発生源のカードを表示する（ADR-0031）。
   */
  readonly detailDefault?: CardId | undefined
}

/**
 * 乗せた・フォーカスしたカードをカードの詳細に表示する配線（ADR-0027）。選んでいる間は、選んでいる
 * カードが既定になる。別のカードに乗せる（フォーカスする）とそれに切り替わり、外れた後も保持し、
 * 詳細へ移動して長文を読めるようにする。
 *
 * 識別子（`data-card-id`）を頼りに、画面全体から拾う。面を組み立てる部品ごとに配線すると、盤面・手札・
 * 一覧のどこに表示されても同じ動きにするための配線を何か所にも実装することになる。
 *
 * カードは描き直しをまたいで残るので、乗せた・フォーカスした動きは、根の要素 1 つで受ける。
 * `mouseover` は、カードの外から中へ入った時だけ対象にする（かつての `mouseenter`）。
 */
function useCardDetail(
  root: { readonly current: HTMLElement | null },
  store: DetailStore,
  enabled: boolean,
  clickMode: boolean,
  cardsById: ReadonlyMap<CardId, CardView>,
  defaultId: CardId | undefined,
): void {
  const latest = useRef({ cardsById, defaultId })
  latest.current = { cardsById, defaultId }

  // 描くたびに、詳細に表示しているカード（乗せたカード、無ければ既定のカード）の枠へマークを付け直す。
  useLayoutEffect(() => {
    const node = root.current
    if (node === null || !enabled) return
    markShown(node, store.hover ?? defaultId)
    for (const each of node.querySelectorAll<HTMLElement>('[data-card-id]')) {
      if (each.closest('.detail') === null) each.setAttribute('aria-keyshortcuts', 'd')
    }
  })

  useLayoutEffect(() => {
    const node = root.current
    if (node === null || !enabled) return undefined

    const reveal = (card: HTMLElement): void => {
      const id = card.dataset.cardId
      if (id === undefined) return
      store.source = card
      if (id === (store.hover ?? latest.current.defaultId)) return
      store.hover = id
      markShown(node, id)
      store.notify?.()
    }
    const cardOf = (target: EventTarget | null): HTMLElement | undefined => {
      const found = target instanceof Element ? target.closest<HTMLElement>('[data-card-id]') : null

      return found === null || !node.contains(found) || found.closest('.detail') !== null ? undefined : found
    }
    const onOver = (event: MouseEvent): void => {
      const card = cardOf(event.target)
      if (card === undefined || (event.relatedTarget instanceof Node && card.contains(event.relatedTarget))) return
      reveal(card)
    }
    const onFocus = (event: FocusEvent): void => {
      const target = event.target
      if (!(target instanceof HTMLElement)) return
      // かつての `focus` は伝わらない。カード自身に手が置かれた時だけ対象にする。
      if (target.matches('[data-card-id]')) {
        const card = cardOf(target)
        if (card !== undefined) reveal(card)
      } else if (clickMode && target.matches('.square')) {
        // スクエアに手を置いたら、そこにいるユニットの詳細を表示する（`board-keyboard.ts`、ADR-0033）。
        const unit = target.querySelector<HTMLElement>('.card[data-card-id]')
        if (unit !== null) reveal(unit)
      }
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key.toLowerCase() !== 'd' || event.altKey || event.ctrlKey || event.metaKey) return
      const card = cardOf(event.target)
      if (card === undefined || event.target !== card) return
      event.preventDefault()
      event.stopPropagation()
      reveal(card)
      // 詳細の中身は、次の描き直しで表示される。表示されたあとで、最初の読める領域へ手を移す。
      queueMicrotask(() => {
        const detail = node.querySelector<HTMLElement>('.detail')
        const first = detail?.querySelector<HTMLElement>('.card__lines[tabindex], .detail__annotations[tabindex]') ?? detail
        first?.focus({ preventScroll: true })
      })
    }
    node.addEventListener('mouseover', onOver)
    node.addEventListener('focusin', onFocus)
    node.addEventListener('keydown', onKey, true)

    return () => {
      node.removeEventListener('mouseover', onOver)
      node.removeEventListener('focusin', onFocus)
      node.removeEventListener('keydown', onKey, true)
    }
  }, [enabled, clickMode, root, store])
}

/** 詳細に表示しているカードの枠（盤面・手札・一覧のどこにあっても）にマークを付ける。 */
function markShown(root: HTMLElement, id: CardId | undefined): void {
  for (const marked of root.querySelectorAll('.card--詳細中')) marked.classList.remove('card--詳細中')
  if (id === undefined) return
  for (const node of root.querySelectorAll<HTMLElement>('[data-card-id]')) {
    if (node.dataset.cardId === id && node.closest('.detail') === null) node.classList.add('card--詳細中')
  }
}

/**
 * スマートフォンで、カードを 1 回タップすると、詳細と、そのカードで行える手のシートを表示する。押せるカードは、
 * 選びかけに入ってシートが開く（`index.ts`）。ここで付けるのは、押せないカードの詳細だけを見るシートである。
 * 光っているスクエアの中のユニットには付けない。置き先のスクエアなら、押すとそのスクエアに置く手になる。
 * エリアのスクエアなら、押すとそのスクエアのシートが開き、ユニットの詳細はそのシートが表示する。
 *
 * 押された時に、押せるかどうかを取得し直す。カードは描き直しをまたいで残り、押せるかどうかは変化するため。
 *
 * 取得するのは、押したものの処理より前（捕捉の段階）である。押せるカード・置き先のスクエアの処理は、答えや手を
 * 送って、その場で描き直す。返事を待つ間は押せるものを表示しない（#253）ので、描き直しで `card--押せる`・
 * `square--置き先` のクラスが外れる。泡立ってから取得すると、答えたカードを押せないカードと判定し、詳細のシートが
 * 開いたまま残る（#453）。
 */
function usePhoneCardTap(root: { readonly current: HTMLElement | null }, phone: PhoneControl | undefined): void {
  const latest = useRef(phone)
  latest.current = phone
  const enabled = phone !== undefined
  useLayoutEffect(() => {
    const node = root.current
    if (node === null || !enabled) return undefined

    const tappable = (target: EventTarget | null): HTMLElement | undefined => {
      const card = target instanceof Element ? target.closest<HTMLElement>('.card[data-card-id]') : null
      if (card === null || !node.contains(card)) return undefined
      if (card.matches('.card--押せる') || card.closest('.picker, .dialog, .square--置き先') !== null) return undefined

      return card
    }
    // 捕捉の段階で判定した結果。同じイベントが泡立って戻ってきた時だけ使う。
    let decided: { readonly event: Event; readonly card: HTMLElement | undefined } | undefined
    const decide = (event: Event): void => {
      decided = { event, card: tappable(event.target) }
    }
    const decidedFor = (event: Event): HTMLElement | undefined => {
      const card = decided?.event === event ? decided.card : tappable(event.target)
      decided = undefined

      return card
    }
    const onClick = (event: MouseEvent): void => {
      const id = decidedFor(event)?.dataset.cardId
      if (id !== undefined) latest.current?.send({ kind: '対戦のカードを見る', card: id })
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.repeat || (event.key !== 'Enter' && event.key !== ' ')) return
      const card = decidedFor(event)
      const id = card?.dataset.cardId
      if (card === undefined || id === undefined || event.target !== card) return
      event.preventDefault()
      latest.current?.send({ kind: '対戦のカードを見る', card: id })
    }
    node.addEventListener('click', decide, true)
    node.addEventListener('keydown', decide, true)
    node.addEventListener('click', onClick)
    node.addEventListener('keydown', onKey)

    return () => {
      node.removeEventListener('click', decide, true)
      node.removeEventListener('keydown', decide, true)
      node.removeEventListener('click', onClick)
      node.removeEventListener('keydown', onKey)
    }
  }, [enabled, root])
}

/** 見る・選ぶの層と確認の問いの、開いた単位を見分ける属性を DOM に付ける（`dialog-focus.ts` の `markDialog`）。 */
function useLayerMarks(root: { readonly current: HTMLElement | null }, sources: readonly object[]): void {
  useLayoutEffect(() => {
    const layers = [...(root.current?.querySelectorAll<HTMLElement>(':scope > .picker, :scope > .dialog') ?? [])]
    layers.forEach((layer, at) => {
      const source = sources[at]
      if (source !== undefined) markDialog(layer, source)
    })
  })
}

/**
 * 左の列に表示する、手順のステップの一覧。判定を進めている間と、判定の終了を知らせている間は判定のステップを、
 * バトルを進めている間はバトルのステップを表示する。両方ある時は、後から始まったほう（`procedure`）を表示する。
 */
function procedureStepsOf(view: BoardView, shown: ShownAct | undefined): ProcedureStepsProps | undefined {
  const judgmentOf = (whose: '自分' | '相手', steps: ProcedureStepsProps['steps']): ProcedureStepsProps => ({ kind: 'スマッシュ判定', title: `${whose}のダメージ`, steps })
  if (shown?.act.kind === '判定の終了') {
    const { player, repeats } = shown.act
    return judgmentOf(player === view.own.player ? '自分' : '相手', judgmentStepViews({ repeats, step: '終了', round: repeats }))
  }
  const judgment = view.smashJudgments.at(-1)
  if (view.procedure === 'スマッシュ判定' && judgment !== undefined) return judgmentOf(judgment.whose, judgmentStepViews(judgment))
  const { battle } = view
  return view.procedure === 'バトル' && battle !== undefined ? { kind: 'バトル', title: battle.place, steps: battleStepViews(battle.step) } : undefined
}

/**
 * 対戦画面ひととおり（ADR-0027）。
 *
 * `picking` を渡すと、押せるカードと置き先が盤面の上で分かるようになる（#94）。渡さなければ
 * 盤面はただ見るだけのものになる。
 */
export function DuelScreen(props: DuelScreenProps) {
  const { view, phone, sheet } = props
  const root = useRef<HTMLElement>(null)
  const [store] = useState(newDetailStore)
  // 乗せた・フォーカスしたカードが盤面に残っている間は、描き直しをまたいで詳細にそのカードを表示し続ける。
  // 盤面から無くなったら忘れて、既定のカードへ戻す。
  if (store.hover !== undefined && !props.cardsById.has(store.hover)) {
    store.hover = undefined
    store.source = undefined
  }

  const defaultId = props.detailDefault ?? props.picking?.picked
  const closeSheet = (): void => phone?.send({ kind: '対戦のシートを閉じる' })

  useCardDetail(root, store, phone === undefined, props.clickMode, props.cardsById, defaultId)
  usePhoneCardTap(root, phone)
  useLayerMarks(root, props.layerSources)
  // 盤面のキーボードの止まる先は、描くたびに置き直す。矢印キーなどのリスナーは、1 回だけ付ける。
  useLayoutEffect(() => {
    if (root.current !== null) applyBoardTabStops(root.current, props.clickMode)
  })
  useLayoutEffect(() => {
    if (!props.clickMode || root.current === null) return undefined

    return listenBoardKeyboard(root.current)
  }, [props.clickMode])

  const phoneMode = phone !== undefined
  const steps = procedureStepsOf(view, props.act)
  const left = (
    <aside key="left" class="duel__left">
      {props.onSkipAnimation !== undefined && <SkipAnimationButton key="skip" onSkip={props.onSkipAnimation} keyHint={!phoneMode} />}
      <PlayerPanel
        side={view.opponent}
        name={props.opponentName}
        picking={props.picking}
        effect={props.playerEffects?.get(view.opponent.player)}
        thinking={!phoneMode && props.opponentThinking === true}
      />
      <section class={sheet === '行える手' ? 'panel controls phone-sheet--open' : 'panel controls'} {...(sheet === '行える手' ? phoneSheetAttributes('行える手') : {})}>
        <p class="controls__turn">{view.turnNumber}</p>
        <p class="controls__priority">{view.priority}</p>
        <Phases phases={view.phases} procedure={steps} />
        <div class="controls__actions">
          {props.controls}
          {/* 操作の帯には、優先権の 1 行・一番よく押す手のボタンと、一覧を開くボタンだけを表示する。 */}
          {phone !== undefined && sheet !== '行える手' && props.animating !== true && (
            <PhoneOpen label={`行える手（${props.actionCount}）`} className="phone-actions-open" sheet="行える手" phone={phone} />
          )}
        </div>
        {/* 操作パネルがそのままシートになる（見た目は `style.css`）。閉じるボタンは一番下に置く。 */}
        {phone !== undefined && sheet === '行える手' && <PhoneClose label="閉じる" onClose={closeSheet} />}
      </section>
      <PlayerPanel side={view.own} name={props.ownName} picking={props.picking} effect={props.playerEffects?.get(view.own.player)} />
    </aside>
  )

  const draws = props.draws ?? NO_DRAWS
  const handOf = (side: SideView) => (
    <Hand
      key={side.whose === '自分' ? 'own-hand' : 'opponent-hand'}
      whose={side.whose}
      hand={zoneOf(side, '手札')}
      draws={draws.filter(({ player }) => player === side.player)}
      picking={props.picking}
      phone={phoneMode}
    />
  )
  const ownHand = handOf(view.own)
  const opponentHand = handOf(view.opponent)
  // 判定の終了を知らせている間は、判定を済ませた盤面なので、元の手順の帯も表示しない。見出しが消えた後に表示する。
  const ending = props.act?.act.kind === '判定の終了'
  const procedure = (
    <Procedure
      key="procedure"
      battle={view.battle}
      smashJudgments={view.smashJudgments}
      procedure={ending ? undefined : view.procedure}
      onReturn={props.onReturnToBattle}
      thinking={phoneMode && props.opponentThinking === true}
    />
  )
  const board = (
    <CardRotationsContext.Provider key="board" value={props.rotations ?? NO_ROTATIONS}>
      <ActedCardsContext.Provider value={props.actedCards ?? NO_ACTED_CARDS}>
        <BoardGrid
          view={view}
          draws={draws}
          picking={props.picking}
          onOpenPile={props.onOpenPile}
          keyboard={props.clickMode}
          phone={phoneMode}
          staged={props.battleStage?.live === true}
          onReturnToBattle={props.onReturnToBattle}
        />
      </ActedCardsContext.Provider>
    </CardRotationsContext.Provider>
  )
  // クリックモードでは、自分の手札を盤面より先に置く。キーボードでたどる順を、手札 → 盤面にするため
  // （行は `style.css` で決定しているので、画面の位置は動かない、ADR-0033）。
  const center = (
    // 区画の中に手を置ける先が無いときの、手の戻し先（`board-keyboard.ts`）。Tab の止まる先には追加しない。
    <section key="center" class="duel__center" aria-label="盤面" tabIndex={props.clickMode ? -1 : undefined}>
      {props.clickMode ? [ownHand, procedure, board, opponentHand] : [opponentHand, procedure, board, ownHand]}
    </section>
  )
  // クリックモードでは、DOM の順を盤面 → 左の列 → 右の列にする。キーボードでたどる順を、盤面の
  // あとに操作パネルにするため（`style.css` の `order` で画面の位置は動かさない、ADR-0033）。
  // ボタンモードは、これまでの順（左の列が先）のまま。
  // 捨札・リムーブは盤面から外し、画面の端のつまみにする（スマートフォン）。Tab の順は、盤面のすぐあとにする。
  const openPile = (side: SideView) => (zone: '捨札' | 'リムーブゾーン') => props.onOpenPile(side.player, zone)
  const drawers = phone === undefined ? [] : [
    <Drawer key="drawer-own" side={view.own} onOpen={openPile(view.own)} />,
    <Drawer key="drawer-opponent" side={view.opponent} onOpen={openPile(view.opponent)} />,
  ]

  // スマートフォンでは、ログとカードの詳細は押したときだけ表示するシートにする。ログは開いている間だけ作成する。
  // カードの詳細の置き場（右の列）は無く、押したカードの詳細は別のシートに表示する（`index.ts`）。
  const right =
    phone === undefined ? (
      <aside key="right" class="duel__right">
        <LogPanel lines={view.log} fold={props.logFold} />
        <DetailPanel store={store} defaultId={defaultId} cardsById={props.cardsById} makerCatalog={props.makerCatalog} />
      </aside>
    ) : sheet === 'ログ' ? (
      <aside key="right" class="duel__right">
        <LogPanel lines={view.log} sheet={{ onClose: closeSheet }} fold={props.logFold} />
      </aside>
    ) : undefined

  return (
    <MakerCatalogContext.Provider value={props.makerCatalog}>
      <main
        ref={root}
        class="duel"
        onClick={
          props.picking?.onBlank === undefined
            ? undefined
            : (event) => {
                // 押せるもの以外のところを押したら、選びかけを外す（#249）。押せるカードを押した時は、その
                // カードが次の選択になるので外さない。
                if (!keepsPicking(event.target)) props.picking?.onBlank?.()
              }
        }
      >
        {props.clickMode ? [center, ...drawers, left] : [left, center, ...drawers]}
        {/* 行き先を選んでいる間の帯は、操作の帯のかわりなので、操作の帯（左の列）のすぐあとに置く。 */}
        {phone !== undefined && props.peek !== undefined && <Peek key="peek" {...props.peek} makerCatalog={props.makerCatalog} />}
        {phone === undefined ? right : [
          <PhoneOpen key="phone-log-open" label="ログ" className="phone-log-open" sheet="ログ" phone={phone} />,
          <p key="phone-turn" class="phone-only phone-turn">{phoneTurnLine(view)}</p>,
          right,
        ]}
        {draws.some(({ state }) => state === '移動中') && <DrawFlights key="flights" draws={draws} viewer={view.own.player} />}
        {/* 枠の中のカードも盤面のカードなので、向きの回転と、場面の中の動きの状態を受け取る。 */}
        {props.battleStage !== undefined && view.procedure === 'バトル' && (
          <CardRotationsContext.Provider key="stage" value={props.rotations ?? NO_ROTATIONS}>
            <ActedCardsContext.Provider value={props.actedCards ?? NO_ACTED_CARDS}>
              <BattleStage view={view} live={props.battleStage.live} look={props.battleStage.look} picking={props.picking} />
            </ActedCardsContext.Provider>
          </CardRotationsContext.Provider>
        )}
        {props.act !== undefined && <ActFlights key="act" shown={props.act} view={view} />}
        {props.overlay}
        {props.settingsWindow}
        {props.viewingPile}
        {props.choosePicker}
        {props.dialog}
        {/* 開いているシートの外を暗くした背面。押すとシートを閉じる（確認・選ぶシートは自分の層で受ける）。 */}
        {phone !== undefined && sheet !== undefined && <PhoneBackdrop key="backdrop" onClose={closeSheet} />}
      </main>
    </MakerCatalogContext.Provider>
  )
}

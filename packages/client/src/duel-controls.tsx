import type { ChoiceAnswer, LegalAction } from '@revolution/engine'
import type { ComponentChildren } from 'preact'

import type { ActionView, ChoiceView, PickView } from './input-model.js'
import { SettingsButton } from './settings-window.js'

/*
 * 対戦画面の操作パネル（行える手・選ぶところ・演出を待つ表示・ロビーに戻るボタンと「設定」のボタン、ADR-0027・ADR-0078）。
 * 何を表示するかは `index.ts` が届いた状況から決定していて、ここは並べるだけである（#14）。
 */

/**
 * 手を送ったあと、返事が届くまでのパネルの様子（#253）。
 *
 * ボタンを薄くし、見出しのすぐ下に「通信中…」を表示する。案内文（「山札を選択してください」など）は外す。
 * 待っている間は盤面の何も押せないので、残すと押せるもののように読める。押せなくするのではなく、押しても
 * 空振りにする（`aria-disabled`）。押すメソッドは呼ぶ側（`index.ts` の `move`）で止めている。`disabled` にすると、
 * キーボードで押した人の手がボタンから外れて `body` へ落ち、返事が届いたあとに置き直す先（同じ見出しの
 * ボタン、`board-keyboard.ts` の `restoreBoardFocus`）を失う。操作のしかたの切り替え（`.mode`）は何も
 * 送らないので、そのままにする。
 */
interface PanelState {
  /** 手を送って返事を待っている。 */
  readonly locked: boolean
  /** 優先権が回ってきた理由の 1 行。見出し（返事を待つ間は「通信中…」）のすぐ下に表示する。 */
  readonly reason?: string | undefined
  /** 見出しの右端に添える、操作のしかたの切り替え。 */
  readonly mode?: ComponentChildren
  /**
   * ボタンを押したあとに行う動き。スマートフォンで、手を押したら行える手のシートを閉じるために使う。
   * 返事を待っている間（`locked`）の空振りのボタンでは呼ばない。
   */
  readonly afterPress?: (() => void) | undefined
}

/** パネルのボタン。押したら `onPress`、そのあとに `afterPress`。 */
function PanelButton({ label, primary = false, extraClass, onPress, state }: {
  readonly label: string
  readonly primary?: boolean
  readonly extraClass?: string | undefined
  readonly onPress: () => void
  readonly state: PanelState
}) {
  return (
    <button
      class={`choice__button${primary ? ' button--primary' : ''}${extraClass === undefined ? '' : ` ${extraClass}`}`}
      aria-disabled={state.locked ? 'true' : undefined}
      onClick={() => {
        onPress()
        if (!state.locked) state.afterPress?.()
      }}
    >
      {label}
    </button>
  )
}

/**
 * 見出しの行（#128）。`aside` を渡すと、見出しと同じ行の右端に置く。操作するところは器ひとつにまとめてあり
 * （`duel-screen.tsx` の `controls`）、その高さは固定なので、行を増やさずに済ませたい。
 * 操作のしかたの切り替え（#94）は行える手に添えるものなので、ここに入る。
 */
function TitleRow({ className, text, mode }: { readonly className: string; readonly text: string; readonly mode: ComponentChildren }) {
  return (
    <div class="panel__head">
      <h2 class={className}>{text}</h2>
      {mode}
    </div>
  )
}

/** 返事を待つ間の「通信中…」と、優先権の理由の 1 行。見出しのすぐ下に並べる。 */
function Under({ state }: { readonly state: PanelState }) {
  return (
    <>
      {state.locked && (
        <p class="controls__sending" role="status">
          通信中…
        </p>
      )}
      {state.reason !== undefined && <p class="controls__reason">{state.reason}</p>}
    </>
  )
}

/**
 * 行える手を並べる。
 *
 * 並べるのは届いたものだけである。押せない手は画面に表示されない（ADR-0010）。
 */
export function ActionsPanel({ views, onAction, none, ...state }: PanelState & {
  readonly views: readonly ActionView[]
  readonly onAction: (action: LegalAction) => void
  /** 行える手が無い時の文。無ければ「いまは行えることがありません」。 */
  readonly none?: string | undefined
}) {
  return (
    <section class="actions" aria-busy={state.locked ? 'true' : undefined}>
      <TitleRow className="actions__title" text="行える手" mode={state.mode} />
      <Under state={state} />
      {views.length === 0 ? (
        !state.locked && <p class="actions__none">{none ?? 'いまは行えることがありません'}</p>
      ) : (
        <div class="actions__list">
          {views.map((view) => (
            <PanelButton key={JSON.stringify(view.action)} label={view.label} primary={view.primary} onPress={() => onAction(view.action)} state={state} />
          ))}
        </div>
      )}
    </section>
  )
}

/** クリックで操作する時に、行える手のところへ表示するもの（#94）。 */
export interface PickHandlers {
  readonly onAction: (action: LegalAction) => void
  /** 選びかけをやめる。 */
  readonly onCancel: () => void
}

/**
 * クリックで操作する時の、行える手のところ（#94）。
 *
 * パネルに表示する手のボタンは、カードを選んでいない間の優先権の放棄だけである。カードを選んだ後の手は、
 * 行き先（盤面）とダイアログ（`AskDialog`）で表示する。
 */
export function PickPanel({ view, handlers, ...state }: PanelState & { readonly view: PickView; readonly handlers: PickHandlers }) {
  return (
    <section class="actions" aria-busy={state.locked ? 'true' : undefined}>
      <TitleRow className="actions__title" text="行える手" mode={state.mode} />
      <Under state={state} />
      {view.guide !== undefined && !state.locked && <p class="actions__none">{view.guide}</p>}
      <div class="actions__list">
        {view.untargeted.map((each) => (
          <PanelButton key={JSON.stringify(each.action)} label={each.label} primary={each.primary} onPress={() => handlers.onAction(each.action)} state={state} />
        ))}
      </div>
      {view.picked !== undefined && (
        <div class="choice__back">
          {/* 選択中の「この行動をやめる」（始めた行動を取り消す）と区別する。こちらは押す前の選びかけを
              外すだけで、何も送らない。 */}
          <PanelButton label="カードの選択をやめる" onPress={handlers.onCancel} state={state} />
        </div>
      )}
    </section>
  )
}

/** 選ぶところで押せる、答える以外のもの。 */
export interface ChoiceHandlers {
  readonly onAnswer: (answer: ChoiceAnswer) => void
  /** 直前に答えたものを取り消す。 */
  readonly onRewind: () => void
  /** 行動そのものを取り消す。 */
  readonly onCancel: () => void
}

/**
 * 選ぶ候補を並べる。答えるのは番号である（ADR-0008）。
 *
 * クリックで操作している間、盤面から押せる候補はここに出ない（#150、`input-model.ts` の
 * `choiceView`）。どれを表示するかはすでに決定されているので、ここでは残ったものを並べるだけで
 * ある（#14）。
 */
export function ChoicePanel({ view, handlers, ...state }: PanelState & { readonly view: ChoiceView; readonly handlers: ChoiceHandlers }) {
  return (
    <section class="choice" aria-busy={state.locked ? 'true' : undefined}>
      {/* 高さが足りない時は、文の側だけを縮めて縦に送る。答えるボタンと戻るボタンは縮めない（`style.css`）。 */}
      <div class="choice__text">
        <TitleRow className="choice__title" text={view.asking} mode={state.mode} />
        <Under state={state} />
        {view.declineWording?.note !== undefined && <p class="choice__note">{view.declineWording.note}</p>}
        {view.guide !== undefined && !state.locked && <p class="choice__none">{view.guide}</p>}
      </div>
      <div class="choice__list">
        {view.candidates.map((candidate) => (
          <PanelButton key={candidate.index} label={candidate.label} onPress={() => handlers.onAnswer(candidate.index)} state={state} />
        ))}
        {view.mayDecline && (
          <PanelButton
            key="選ばない"
            label={view.declineWording?.declineLabel ?? '選ばない'}
            // 失うものがある「選ばない」は、スマートフォンの操作の帯にも表示する（ADR-0089、`style.css`）。
            extraClass={view.declineWording === undefined ? undefined : 'choice__button--失うものがある'}
            onPress={() => handlers.onAnswer('選ばない')}
            state={state}
          />
        )}
      </div>
      {/* 戻る側は、答える側と並べない。押し間違えると選びかけたものが消える。
          戻れない場面ではどちらも出さない（#142）。押せば断られるボタンを並べない。 */}
      <div class="choice__back">
        {view.mayRewind && <PanelButton label="ひとつ戻る" onPress={handlers.onRewind} state={state} />}
        {view.mayCancel && <PanelButton label="この行動をやめる" onPress={handlers.onCancel} state={state} />}
      </div>
    </section>
  )
}

/**
 * 演出の間（最後に届いた盤面に追いつくまで）、行える手のかわりに表示するもの（ADR-0080）。
 *
 * 表示している盤面は最後の盤面より遅れているので、表示している盤面のフェイズと、行える手が指すフェイズが
 * 食い違う。手を出さないことで、画面が実際と違うことを言っている状態を作らない。
 */
export function WaitingForOverlayPanel({ mode }: { readonly mode: ComponentChildren }) {
  return (
    <section class="actions">
      <TitleRow className="actions__title" text="行える手" mode={mode} />
      <p class="actions__none">演出が終わるまで待ってください</p>
    </section>
  )
}

/**
 * 部屋を出るボタンと「設定」のボタンの行。どちらも片方だけのことがあり、「設定」は部屋を出るボタンが無くても同じ
 * 位置（右端）に置く（ADR-0087）。
 */
export function LeaveRow({ leave, onOpenSettings }: {
  readonly leave?: { readonly label: string; readonly onLeave: () => void; readonly afterPress?: (() => void) | undefined } | undefined
  readonly onOpenSettings?: (() => void) | undefined
}) {
  return (
    <div class="leave">
      {leave !== undefined && <PanelButton key="leave" label={leave.label} onPress={leave.onLeave} state={{ locked: false, afterPress: leave.afterPress }} />}
      {onOpenSettings !== undefined && <SettingsButton key="settings" className="leave__settings" onOpen={onOpenSettings} />}
    </div>
  )
}

/** 一行の文（断り・繋がっていない表示）。 */
export function Line({ className, text }: { readonly className: string; readonly text: string }) {
  return <p class={className}>{text}</p>
}

/** 操作のしかた（#94）を切り替えるところ。 */
export function ModeSwitch({ mode, onMode }: { readonly mode: 'クリック' | 'ボタン'; readonly onMode: (mode: 'クリック' | 'ボタン') => void }) {
  return (
    // ラベルは見せず、グループの名前で読ませる（ADR-0027）。
    <div class="mode" role="group" aria-label="操作のしかた">
      {(['クリック', 'ボタン'] as const).map((each) => (
        <button key={each} class={mode === each ? 'mode--選択中' : ''} aria-pressed={mode === each} onClick={() => onMode(each)}>
          {each}
        </button>
      ))}
    </div>
  )
}

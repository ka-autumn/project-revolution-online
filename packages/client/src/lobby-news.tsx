import type { Notice } from '@revolution/notices'
import { useLayoutEffect, useRef } from 'preact/hooks'

import { SectionPanel } from './lobby-parts.js'
import {
  listItemKey,
  newsPanelKindOf,
  NOTICE_TABS,
  noticeLabelOf,
  noticeParagraphsOf,
  noticeRowOf,
  noticesInTab,
  noticesLoaded,
  panelNotices,
  sequenceOf,
  siblingsOf,
} from './notices-view.js'
import type { NoticeRow, NoticesAction, NoticesPending, NoticesState, NoticeTab, NoticeWindow } from './notices-view.js'
import { PhoneToggle } from './phone-parts.js'
import { tabAfterKey } from './phone.js'
import type { PhoneControl } from './phone.js'

/*
 * ロビーの右の列：お知らせ（ADR-0029・ADR-0045・ADR-0078）。
 *
 * 取れた結果・開いている窓・絞り込みは `notices-view.ts` が持ち、ここは描くだけ。行はお知らせの id を
 * Preact の `key` にする。
 */

/** お知らせの状態と、押した動きを進めるメソッド。ロビーの描き直しのたびに、呼ぶ側が渡す。 */
export interface LobbyNotices {
  readonly state: NoticesState
  /** 描き直したあとに 1 度だけ行うフォーカスの置き直し。呼ぶ側が `takePending` で取り出してから渡す。 */
  readonly pending: NoticesPending | undefined
  /** 状態を進めて描き直す。 */
  readonly send: (action: NoticesAction) => void
}

/* 窓を開いた元・一覧へ戻る先を指す名前。`notices-view.ts` が覚え、閉じる時に `NoticeFocus` から要素を取得する。 */
const NEWS_ALL_KEY = 'お知らせ-すべて見る'
const NEWS_TITLE_KEY = 'お知らせの題'
const newsPanelKey = (id: string): string => `お知らせパネル-${id}`
const newsTabKey = (tab: NoticeTab): string => `お知らせのタブ-${tab}`
const newsTabId = (tab: NoticeTab): string => `news-tab-${tab}`
const NEWS_TABPANEL_ID = 'news-tabpanel'

/** フォーカスを移せる要素と、全件の窓の一覧の枠。ロビーのお知らせの中で 1 つだけ持つ。 */
export interface NoticeFocus {
  readonly register: (key: string) => (node: HTMLElement | null) => void
  readonly list: { current: HTMLElement | null }
  /** 描き直した直後に、窓の中のフォーカスと、一覧のスクロールを整える。 */
  readonly settle: (news: LobbyNotices, pending: NoticesPending) => void
}

export function useNoticeFocus(): NoticeFocus {
  const nodes = useRef(new Map<string, HTMLElement>())
  const list = useRef<HTMLElement | null>(null)
  const find = (key: string): HTMLElement | undefined => {
    const node = nodes.current.get(key)

    return node?.isConnected === true ? node : undefined
  }

  return {
    register: (key) => (node) => {
      if (node !== null) nodes.current.set(key, node)
    },
    list,
    settle: (news, pending) => {
      if (pending.kind === '窓の中へ') {
        const shown = news.state.window
        find(shown?.kind === '一覧' ? newsTabKey(shown.tab) : NEWS_TITLE_KEY)?.focus()
        return
      }

      const target = find(pending.key)
      if (pending.scroll === undefined) {
        target?.focus()
        return
      }
      // 一覧へ戻る時は、押した時のスクロールの位置へ戻す。フォーカスを置いて動かされないよう、置いてから位置を戻す。
      target?.focus({ preventScroll: true })
      if (list.current?.isConnected === true) list.current.scrollTop = pending.scroll
    },
  }
}

/** 取りに行っている間、または件が無い間の 1 行。 */
function NewsNote({ text }: { readonly text: string }) {
  return (
    <div class="lobby__news-none">
      <span class="lobby__news-icon" aria-hidden="true">
        📣
      </span>
      <span class="">{text}</span>
    </div>
  )
}

/** 種別の札・版・日付。札は種別の分からない件には表示せず、版は無ければ表示しない（ADR-0045）。 */
function NoticeMeta({ row }: { readonly row: NoticeRow }) {
  return (
    <div class="lobby__news-meta">
      {row.badge !== undefined && <span class={`lobby__news-kind lobby__news-kind--${row.badge}`}>{row.badge}</span>}
      {row.version !== undefined && <span class="lobby__news-version">{row.version}</span>}
      <time class="" dateTime={row.date}>
        {row.date.replace(/-/g, '/')}
      </time>
    </div>
  )
}

/** パネルと全件の窓で使う、1 件の行。押すと中身の窓を開く。 */
function NoticeItem({ notice, focusKey, focus, onOpen }: {
  readonly notice: Notice
  readonly focusKey: string
  readonly focus: NoticeFocus
  readonly onOpen: () => void
}) {
  const row = noticeRowOf(notice)

  return (
    <li class="lobby__news-item">
      <button ref={focus.register(focusKey)} class="lobby__news-link" aria-haspopup="dialog" onClick={onOpen}>
        <div class="lobby__news-body">
          <NoticeMeta row={row} />
          <span class="lobby__news-title">{row.title}</span>
          <span class="lobby__news-summary">{row.summary}</span>
        </div>
        <span class="lobby__news-chevron" aria-hidden="true">
          ›
        </span>
      </button>
    </li>
  )
}

/** 右の列：お知らせ。取りに行っている間は「読み込んでいます」、件が無ければ「まだありません」を表示する。 */
export function LobbyNewsPanel({ news, phone, focus }: {
  readonly news: LobbyNotices
  readonly phone: PhoneControl | undefined
  readonly focus: NoticeFocus
}) {
  const kind = newsPanelKindOf(news.state)
  const notices = noticesLoaded(news.state)
  if (kind === '読み込み中' || notices === undefined) {
    return (
      <SectionPanel extraClass="lobby__news-panel" title="お知らせ" aria-busy="true">
        <NewsNote text="お知らせを読み込んでいます…" />
      </SectionPanel>
    )
  }
  if (kind === '件なし') {
    return (
      <SectionPanel extraClass="lobby__news-panel" title="お知らせ">
        <NewsNote text="お知らせはまだありません" />
      </SectionPanel>
    )
  }

  // スマートフォンでは、見出しごと押せる開閉のボタンにして、畳んでいる間は一覧もすべて見るも作成しない。
  const open = phone === undefined || phone.state.newsOpen

  return (
    <SectionPanel
      extraClass="lobby__news-panel"
      title={
        phone === undefined ? (
          'お知らせ'
        ) : (
          <PhoneToggle label="お知らせ" open={open} className="lobby__news-toggle" onPress={() => phone.send({ kind: 'お知らせを開閉' })} />
        )
      }
      aside={
        open && (
          <button
            ref={focus.register(NEWS_ALL_KEY)}
            class="choice__button lobby__news-all"
            aria-haspopup="dialog"
            onClick={() => news.send({ kind: '一覧を開く', opener: NEWS_ALL_KEY })}
          >
            すべて見る ›
          </button>
        )
      }
      data-open={phone === undefined ? undefined : String(open)}
    >
      {open && (
        <ul class="lobby__news-list">
          {panelNotices(notices).map((notice) => {
            const key = newsPanelKey(notice.id)

            return (
              <NoticeItem
                key={notice.id}
                notice={notice}
                focusKey={key}
                focus={focus}
                onOpen={() => news.send({ kind: 'パネルから開く', id: notice.id, opener: key })}
              />
            )
          })}
        </ul>
      )}
    </SectionPanel>
  )
}

/** 窓の右上の×。 */
function CloseMark({ onClose }: { readonly onClose: () => void }) {
  return (
    <button class="choice__button icon-button" aria-label="閉じる" title="閉じる" onClick={onClose}>
      ×
    </button>
  )
}

/** 全件の窓。上に種別で絞り込むタブ、その下に全件。 */
function ListWindow({ news, notices, tab, focus, onClose }: {
  readonly news: LobbyNotices
  readonly notices: readonly Notice[]
  readonly tab: NoticeTab
  readonly focus: NoticeFocus
  readonly onClose: () => void
}) {
  const body = useRef<HTMLDivElement>(null)
  const tabs = useRef(new Map<NoticeTab, HTMLButtonElement>())
  const moveTo = useRef<NoticeTab | undefined>(undefined)
  useLayoutEffect(() => {
    focus.list.current = body.current
    const to = moveTo.current
    if (to === undefined) return
    moveTo.current = undefined
    tabs.current.get(to)?.focus()
  })
  const shown = noticesInTab(notices, tab)

  return (
    <>
      <div class="lobby__news-window-head">
        <h2 class="confirm__title">お知らせ</h2>
        <CloseMark onClose={onClose} />
      </div>
      <div class="lobby__tabs lobby__news-tabs" role="tablist" aria-label="種別で絞り込む">
        {NOTICE_TABS.map((each) => (
          <button
            key={each}
            ref={(node: HTMLButtonElement | null) => {
              if (node !== null) tabs.current.set(each, node)
              focus.register(newsTabKey(each))(node)
            }}
            class="choice__button"
            id={newsTabId(each)}
            role="tab"
            aria-controls={NEWS_TABPANEL_ID}
            aria-selected={each === tab}
            tabIndex={each === tab ? 0 : -1}
            onClick={() => news.send({ kind: '絞り込む', tab: each })}
            onKeyDown={(event) => {
              const to = tabAfterKey(NOTICE_TABS, each, event.key)
              if (to === undefined) return

              event.preventDefault()
              moveTo.current = to
              news.send({ kind: '絞り込む', tab: to })
            }}
          >
            {each}
          </button>
        ))}
      </div>
      <div ref={body} class="lobby__news-window-body" id={NEWS_TABPANEL_ID} role="tabpanel" aria-labelledby={newsTabId(tab)}>
        {shown.length === 0 ? (
          <p class="lobby__news-empty">当てはまるお知らせがありません</p>
        ) : (
          <ul class="lobby__news-list">
            {shown.map((notice) => (
              <NoticeItem
                key={notice.id}
                notice={notice}
                focusKey={listItemKey(notice.id)}
                focus={focus}
                onOpen={() => news.send({ kind: '一覧から開く', id: notice.id, scroll: body.current!.scrollTop })}
              />
            ))}
          </ul>
        )}
      </div>
    </>
  )
}

/** 中身の窓。本文・「主な変更点」だけをスクロールさせ、見出しと下のボタンは動かさない。 */
function DetailWindow({ news, notice, shown, notices, focus, onClose }: {
  readonly news: LobbyNotices
  readonly notice: Notice
  readonly shown: Extract<NoticeWindow, { kind: '中身' }>
  readonly notices: readonly Notice[]
  readonly focus: NoticeFocus
  readonly onClose: () => void
}) {
  // 前のお知らせは 1 つ古い件、次のお知らせは 1 つ新しい件（ファイルは新しい順）。前後へ移る範囲は、開いた元によって決定される。
  const near = siblingsOf(sequenceOf(notices, shown.origin), notice.id)
  const older = useRef<HTMLButtonElement>(null)
  const newer = useRef<HTMLButtonElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  // 端に着くと、フォーカスのあるボタンは押せなくなる。押せない要素にはフォーカスを置けないので、反対側か「閉じる」へ移す。
  useLayoutEffect(() => {
    const active = document.activeElement
    if (active === older.current && older.current!.disabled) (near?.newer === undefined ? close : newer).current!.focus()
    else if (active === newer.current && newer.current!.disabled) (near?.older === undefined ? close : older).current!.focus()
  })

  return (
    <>
      <div class="lobby__news-window-head">
        {/* 「一覧へ」は、全件の窓から開いた時もパネルから開いた時も表示する（パネルから開いたなら、「すべて」の全件の窓を開く）。 */}
        <button class="choice__button button--small" onClick={() => news.send({ kind: '一覧へ', opener: NEWS_ALL_KEY })}>
          ‹ 一覧へ
        </button>
        <CloseMark onClose={onClose} />
      </div>
      {/* 別の件へ移ったら、枠を作成し直してスクロールを先頭にする。 */}
      <article key={notice.id} class="lobby__news-window-body lobby__news-detail">
        <NoticeMeta row={noticeRowOf(notice)} />
        <h3 ref={focus.register(NEWS_TITLE_KEY)} class="lobby__news-detail-title" tabIndex={-1}>
          {notice.title}
        </h3>
        {/* 引用の段落は枠で囲む。能力テキストを引用する時に使う（ADR-0045）。 */}
        {noticeParagraphsOf(notice).map((paragraph, at) =>
          paragraph.quoted ? (
            <blockquote key={at} class="lobby__news-quote">
              {paragraph.text}
            </blockquote>
          ) : (
            <p key={at} class="">
              {paragraph.text}
            </p>
          ),
        )}
        {notice.changes !== undefined && notice.changes.length > 0 && (
          <>
            <h4 class="lobby__news-detail-sub">主な変更点</h4>
            <ul class="lobby__news-changes">
              {notice.changes.map((change, at) => (
                <li key={at} class="">
                  {change}
                </li>
              ))}
            </ul>
          </>
        )}
      </article>
      <div class="lobby__news-window-foot">
        <button ref={older} class="choice__button button--small" disabled={near?.older === undefined} onClick={() => news.send({ kind: '移る', to: 'older' })}>
          ‹ 前のお知らせ
        </button>
        <button ref={newer} class="choice__button button--small" disabled={near?.newer === undefined} onClick={() => news.send({ kind: '移る', to: 'newer' })}>
          次のお知らせ ›
        </button>
        <span class="lobby__news-spacer" />
        <button ref={close} class="choice__button button--primary" onClick={onClose}>
          閉じる
        </button>
      </div>
    </>
  )
}

/** 開いている窓。開いていなければ（または開いている件が無ければ）`undefined`。 */
export function openNoticeWindowOf(news: LobbyNotices) {
  const notices = noticesLoaded(news.state)
  const shown = news.state.window
  if (notices === undefined || shown === undefined) return undefined
  if (shown.kind === '一覧') return { kind: '一覧' as const, notices, tab: shown.tab }

  const notice = notices.find((each) => each.id === shown.id)

  return notice === undefined ? undefined : { kind: '中身' as const, notices, notice, shown }
}

/**
 * お知らせの窓（全件・中身）。画面の中に重ね、×・「閉じる」・窓の外・Esc で閉じる。ブラウザの確認ダイアログは使わない。
 */
export function NewsWindow({ news, opened, focus }: {
  readonly news: LobbyNotices
  readonly opened: NonNullable<ReturnType<typeof openNoticeWindowOf>>
  readonly focus: NoticeFocus
}) {
  const onClose = (): void => news.send({ kind: '閉じる' })

  return (
    <div
      class="confirm lobby__news-layer"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        // 全体の Esc（`index.ts` の `onKeyDown`）へ流さない。窓を閉じたあとに、選びかけの解除などへ続かせない。
        event.stopPropagation()
        onClose()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        class="confirm__box lobby__news-window"
        role="dialog"
        aria-modal="true"
        aria-label={opened.kind === '一覧' ? 'お知らせの一覧' : noticeLabelOf(opened.notice)}
      >
        {opened.kind === '一覧' ? (
          <ListWindow news={news} notices={opened.notices} tab={opened.tab} focus={focus} onClose={onClose} />
        ) : (
          <DetailWindow news={news} notice={opened.notice} shown={opened.shown} notices={opened.notices} focus={focus} onClose={onClose} />
        )}
      </section>
    </div>
  )
}

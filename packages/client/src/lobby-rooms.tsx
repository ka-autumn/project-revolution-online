import { Fragment } from 'preact'

import { Avatar, Pager, RefusalText, refusedAttributes, SectionPanel, titleRef } from './lobby-parts.js'
import type { LobbyHandlers, LobbyView } from './lobby-screen.js'
import { phoneTabpanelAttributes, usePhoneTabpanelRef } from './phone-parts.js'
import type { PhoneControl } from './phone.js'
import { useTextBinding } from './text-binding.js'
import { ROOM_TABS, roomListView } from './view-model.js'
import type { RoomView } from './view-model.js'

/* ロビーの真ん中の下：対戦部屋一覧（ADR-0029・ADR-0078）。行は部屋の合言葉を Preact の `key` にする。 */

/** 部屋のプレイヤー 1 席。空いている席は「? 募集中」。名前が長ければ省略し、アイコンは縮めない。 */
function Seat({ name }: { readonly name: string | undefined }) {
  return (
    <span class="lobby__seat">
      {name === undefined ? (
        // 「?」は絵なので隠し、「募集中」とだけ読ませる。
        <Fragment key="empty">
          <span class="lobby__seat-empty" aria-hidden="true">
            ?
          </span>
          <span class="lobby__seat-name">募集中</span>
        </Fragment>
      ) : (
        <Fragment key="seated">
          <Avatar />
          <span class="lobby__seat-name" title={name}>
            {name}
          </span>
        </Fragment>
      )}
    </span>
  )
}

/** 対戦部屋一覧の 1 行。 */
function RoomRow({ room, onJoin }: { readonly room: RoomView; readonly onJoin: LobbyHandlers['onJoin'] }) {
  const seated = room.seats.filter((seat) => seat !== undefined).length
  const reason = room.refusal?.reason
  const id = `lobby-refusal-join-${room.code}`

  return (
    <tr role="row">
      <td role="cell" class="lobby__room-name" title={room.name}>
        {room.name}
      </td>
      <td role="cell" class="lobby__room-status">
        <span class={`lobby__badge lobby__badge--${room.status}`}>{room.status}</span>
      </td>
      <td role="cell" class="lobby__room-rules">
        {room.rules ?? ''}
      </td>
      <td role="cell" class="lobby__room-players">
        <span class="lobby__players">
          <Seat name={room.seats[0]} />
          <span class="lobby__vs">VS</span>
          <Seat name={room.seats[1]} />
        </span>
        <small class="">{`${seated}/2`}</small>
      </td>
      <td role="cell" class="lobby__room-action">
        {/* 入れない部屋にはボタンを表示しない。断られる手を画面に表示しないのは盤面と同じである。対戦中の部屋の「観戦」は、観戦ができるようになってから表示する（#238）。 */}
        {room.joinable && (
          <button
            ref={titleRef(reason)}
            class={`choice__button button--small lobby__join${reason === undefined ? '' : ' lobby__refused'}`}
            aria-label={`「${room.name}」に参加する`}
            {...refusedAttributes(reason, id)}
            onClick={() => {
              if (room.refusal === undefined) onJoin(room.code)
            }}
          >
            {room.refusal?.outOfRules === true ? 'ルール外' : '参加'}
          </button>
        )}
        {/* 選んでいるデッキでは入れない部屋は、押せない状態にする（ADR-0029）。ルールに合わないなら、ボタンの文言が「ルール外」になる。詳しい理由は `title` と読み上げに添える。 */}
        {room.joinable && reason !== undefined && <RefusalText reason={reason} id={id} />}
      </td>
    </tr>
  )
}

/** 対戦部屋一覧の表。 */
function RoomsTable({ rows, onJoin }: { readonly rows: readonly RoomView[]; readonly onJoin: LobbyHandlers['onJoin'] }) {
  return (
    // 表の役割を明示する。スマートフォンでは CSS でカード状の見た目にする（`display` を変更する）ので、ブラウザによっては表としての読み上げの構造が落ちる。役割を指定しておけば、1 部屋ずつの行と見出しのまとまりが保たれる（ADR-0034）。
    <table role="table">
      <thead role="rowgroup">
        <tr role="row">
          {['部屋名', 'ステータス', 'ルール', 'プレイヤー'].map((heading) => (
            <th key={heading} role="columnheader">
              {heading}
            </th>
          ))}
          <th role="columnheader">
            <span class="lobby__hidden">操作</span>
          </th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        {rows.map((room) => (
          <RoomRow key={room.code} room={room} onJoin={onJoin} />
        ))}
      </tbody>
    </table>
  )
}

/** 対戦部屋一覧のパネル。スマートフォンでは、`tabsName` のタブの「対人戦」が表示する 2 つ目の塊になる。 */
export function LobbyRoomsPanel({ view, handlers, phone, tabsName }: {
  readonly view: LobbyView
  readonly handlers: LobbyHandlers
  readonly phone: PhoneControl | undefined
  readonly tabsName: string
}) {
  const list = roomListView(view.rooms, view.roomTab, view.roomQuery, view.roomPage)
  const ref = usePhoneTabpanelRef<HTMLElement>(phone)
  // 変換している間は絞り込まない。確定してから絞り込む。
  const search = useTextBinding<HTMLInputElement>({ value: view.roomQuery, onValue: handlers.onRoomQuery, holdWhileComposing: true })

  return (
    <SectionPanel extraClass="lobby__rooms-panel" title="対戦部屋一覧" frameRef={ref} {...phoneTabpanelAttributes(phone, tabsName, '対人戦', 1)}>
      <div class="lobby__tools">
        <div class="lobby__tabs" role="group" aria-label="ステータスで絞り込む">
          {ROOM_TABS.map((tab) => (
            <button key={tab} class="choice__button" aria-pressed={tab === view.roomTab} onClick={() => handlers.onRoomTab(tab)}>
              {tab}
              <span class="lobby__tab-count">{String(list.counts[tab])}</span>
            </button>
          ))}
        </div>
        <label class="lobby__search">
          <input
            type="search"
            placeholder="部屋名・プレイヤーで探す"
            aria-label="部屋を探す"
            ref={search.ref}
            onInput={search.onInput}
            onCompositionStart={search.onCompositionStart}
            onCompositionEnd={search.onCompositionEnd}
          />
        </label>
      </div>
      <div class="lobby__rooms">
        {view.rooms.length === 0 ? (
          <p class="lobby__none">まだ部屋がありません</p>
        ) : list.matched === 0 ? (
          <p class="lobby__none">当てはまる部屋がありません</p>
        ) : (
          <RoomsTable rows={list.paged.items} onJoin={handlers.onJoin} />
        )}
      </div>
      <Pager paged={list.paged} label="部屋のページ" onPage={handlers.onRoomPage} />
    </SectionPanel>
  )
}

import { describe, expect, it } from 'vitest'
import {
  CONSTRUCTED_DECK_MINIMUM,
  applyWithAnswers,
  cardsIn,
  choose,
  chooseAtMostOneFromLibrary,
  createUntargetedTriggeredAbility,
  damagePlayer,
  defineStrategy,
  determination,
  defineTrap,
  defineUnit,
  discardOpponentHand,
  drawCards,
  hope,
  indexOfSquare,
  instantiate,
  legalActions,
  mayDo,
  perspectiveOf,
  placeInZone,
  placeOnSquare,
  placeTopOfLibrary,
  prepareDuel,
  putOnSquare,
  shuffleLibrary,
  toWire,
  triggeredAbility,
} from '@revolution/engine'
import type {
  Card,
  ChoiceAnswer,
  DuelState,
  FromClient,
  LegalAction,
  OpponentKind,
  Player,
  PlayerZone,
  RestrictionChoice,
  ToClient,
  WireChoice,
  WirePerspective,
  WireRoomRules,
} from '@revolution/engine'
import { deckSourceFrom } from './deck.js'
import type { RestrictionList } from './deck.js'
import { breaksToSend, emptyRooms, lobbyOf, partnerOf, receive, restore, roomOf } from './room.js'
import type { DeckSource, Delivery, OpenDuel, ParticipantId, RoomOutcome, RoomSetup, Rooms, SkippedDuel } from './room.js'

/**
 * 部屋を、メッセージだけで動かして確かめる。
 *
 * サーバはカードを知れない（ADR-0002）ので、カードは外から渡す。ここで使うのはエンジンの中で
 * 定義した架空のカードと、架空の識別子である（ADR-0021）。
 */

/**
 * 1 つの行動で 2 度選ばせるカード。
 *
 * `ひとつ戻る` が意味を持つのは、答えが 2 つ以上要る行動だけである。 レベル 0 のユニットは
 * コストを払わないので何も選ばせず、プランは 1 度で終わる。2 度聞かれる場面をここで作る。
 * 何を選んだかは使わない。聞かれる回数だけが要る。
 */
const STRATEGY_NAME = 'テスト・部屋のストラテジー'

const CARDS: Readonly<Record<string, Card>> = Object.fromEntries([
  ...Array.from({ length: 14 }, (_, index) => [
    `TEST-${index}`,
    defineUnit({ name: `テスト・部屋${index}`, level: 0, bp: 100, sp: 100, moveIcon: ['上'] }),
  ]),
  [
    'TEST-S',
    defineStrategy({
      name: STRATEGY_NAME,
      level: 0,
      effect: function* () {
        yield* choose(['ひとつめのア', 'ひとつめのイ'])
        yield* choose(['ふたつめのア', 'ふたつめのイ'])
      },
    }),
  ],
])

/** 構築戦の最小枚数（60 枚）を満たす、15 種類 × 4 枚の並び（総合ルール 第3部 第1章 3-1）。 */
function deckKeys(pool: Readonly<Record<string, Card>>): readonly string[] {
  return Object.keys(pool).flatMap((key) => Array.from({ length: 4 }, () => key))
}

/**
 * そのカードのまとまりから、席に持ち込めるデッキを引くところを作る（ADR-0021）。
 *
 * 既製デッキを 2 つ渡すのは、選べることを確かめるためである。中身は同じでよい——どちらを
 * 選んだかは記録に残る識別子で分かる。
 */
function deckSource(pool: Readonly<Record<string, Card>>): DeckSource {
  return deckSourceFrom({
    pool,
    presets: [
      { id: '既製1', name: 'ひとつめ', cards: deckKeys(pool) },
      { id: '既製2', name: 'ふたつめ', cards: [...deckKeys(pool)].reverse() },
    ],
    restrictions: [],
  })
}

const DECKS = deckSource(CARDS)

const SETUP: RoomSetup = { seed: 20260816, code: 'あたらしいへや' }

/**
 * 引くだけで山札を空にするストラテジー。支配者が自分で負ける（総合ルール 第3部 第3章 2）。
 *
 * 決着した部屋を作るために要る。部屋はメッセージだけで動かすので、終わった盤面を外から差し込む
 * 手立てが無い。誰が勝つかはここで確かめたいことではなく、部屋が終わっていることだけが要る。
 */
const DECKOUT_NAME = 'テスト・部屋の引き切り'

const DECKOUT: Card = defineStrategy({
  name: DECKOUT_NAME,
  level: 0,
  effect: function* (duel) {
    yield* drawCards(duel.controller, CONSTRUCTED_DECK_MINIMUM)
  },
})

/** 2 度選ばせるストラテジーを、引き切るストラテジーに差し替えたまとまり。ほかは同じ。 */
const ENDING_DECKS = deckSource({ ...CARDS, 'TEST-S': DECKOUT })

/**
 * 山札の 1 番上を捨札へ置いてから選ばせるストラテジー（#142）。
 *
 * 捨札はいつでも見られる（総合ルール 第2部 第21章 5-2）ので、選ばせる前に、それまで誰にも
 * 見えていなかったカードが 1 枚見えるようになる。見てから取り消せてはならない場面を作る。
 */
const REVEALING_NAME = 'テスト・部屋のめくるストラテジー'

const REVEALING: Card = defineStrategy({
  name: REVEALING_NAME,
  level: 0,
  effect: function* () {
    yield* placeTopOfLibrary('捨札に置く')
    yield* choose(['ア', 'イ'])
  },
})

/** 2 度選ばせるストラテジーを、めくってから選ばせるものに差し替えたまとまり。ほかは同じ。 */
const REVEALING_DECKS = deckSource({ ...CARDS, 'TEST-S': REVEALING })

/**
 * 山札をシャッフルするだけのストラテジー（ADR-0042）。途中のシャッフルの後の山札が、記録から
 * 作り直しても同じ並びになることを見る。
 */
const SHUFFLING_NAME = 'テスト・部屋のシャッフル'

const SHUFFLING: Card = defineStrategy({
  name: SHUFFLING_NAME,
  level: 0,
  effect: function* () {
    yield* shuffleLibrary()
  },
})

/** 2 度選ばせるストラテジーを、シャッフルするものに差し替えたまとまり。ほかは同じ。 */
const SHUFFLING_DECKS = deckSource({ ...CARDS, 'TEST-S': SHUFFLING })

/**
 * 山札をシャッフルしてから 2 度選ばせるストラテジー。新しく見えるものは無く、シャッフルだけで
 * 戻れなくなる場面を作成する（ADR-0052）。
 */
const SHUFFLE_THEN_CHOOSING_NAME = 'テスト・部屋の混ぜて選ぶ'

const SHUFFLE_THEN_CHOOSING: Card = defineStrategy({
  name: SHUFFLE_THEN_CHOOSING_NAME,
  level: 0,
  effect: function* () {
    yield* shuffleLibrary()
    yield* choose(['ア', 'イ'])
    yield* choose(['ウ', 'エ'])
  },
})

/** 2 度選ばせるストラテジーを、混ぜてから選ばせるものに差し替えたまとまり。ほかは同じ。 */
const SHUFFLE_THEN_CHOOSING_DECKS = deckSource({ ...CARDS, 'TEST-S': SHUFFLE_THEN_CHOOSING })

/** 選ばない時に失うものがある選択をさせるストラテジー（ADR-0089）。候補は支配者の手札である。 */
const LOSING_NAME = 'テスト・部屋の捨てないと失う'

const LOSING: Card = defineStrategy({
  name: LOSING_NAME,
  level: 0,
  effect: function* (duel) {
    yield { kind: '選ぶ', candidates: duel.hand(), mayDecline: true, declineConsequence: '手札を捨てないなら自身を捨札に置く' }
  },
})

const LOSING_DECKS = deckSource({ ...CARDS, 'TEST-S': LOSING })

/**
 * 味方を選び、相手に 2 枚捨てさせ、また選ぶストラテジー（ADR-0052）。1 つの行動の中で選ぶ人が
 * 行動した側 → 相手 → 行動した側と入れ替わる場面を作る。
 */
const ALTERNATING_NAME = 'テスト・部屋の交互'

const ALTERNATING: Card = defineStrategy({
  name: ALTERNATING_NAME,
  level: 0,
  effect: function* () {
    yield* choose(['ア', 'イ'])
    yield* discardOpponentHand(2)
    yield* choose(['ウ', 'エ'])
  },
})

/** 2 度選ばせるストラテジーを、選ぶ人が入れ替わるものに差し替えたまとまり。ほかは同じ。 */
const ALTERNATING_DECKS = deckSource({ ...CARDS, 'TEST-S': ALTERNATING })

/**
 * 期限を持つ、対象を持たない作成された誘発型能力を作り、すぐに自分のスマッシュゾーンへ山札の 1 番上を置くストラテジー
 * （ADR-0065）。置いたことで能力が誘発し、「してもよい」を聞く。期限が終了するターンまで対戦を進める場面を作る。
 */
const WATCHING_NAME = 'テスト・部屋の見張り'

const WATCHING: Card = defineStrategy({
  name: WATCHING_NAME,
  level: 0,
  effect: function* () {
    yield* createUntargetedTriggeredAbility(
      'あなたのカードがスマッシュゾーンに置かれた時',
      '1枚引いてもよい',
      function* () {
        yield* mayDo([], '1枚引く')
      },
      '次の相手のターンの終わりまで',
    )
    yield* placeTopOfLibrary('スマッシュゾーンにリリースして置く')
  },
})

/** 2 度選ばせるストラテジーを、期限を持つ作成された誘発型能力を作るものに差し替えたまとまり。ほかは同じ。 */
const WATCHING_DECKS = deckSource({ ...CARDS, 'TEST-S': WATCHING })

/**
 * 相手に 2 枚捨てさせてから、続けて 2 度選ぶストラテジー（ADR-0052）。相手の答えの後に、行動した側が
 * 自分の続けた分の中で戻れる場面を作る。
 */
const DISCARD_THEN_CHOOSING_NAME = 'テスト・部屋の捨てさせて選ぶ'

const DISCARD_THEN_CHOOSING: Card = defineStrategy({
  name: DISCARD_THEN_CHOOSING_NAME,
  level: 0,
  effect: function* () {
    yield* discardOpponentHand(2)
    yield* choose(['ア', 'イ'])
    yield* choose(['ウ', 'エ'])
  },
})

const DISCARD_THEN_CHOOSING_DECKS = deckSource({ ...CARDS, 'TEST-S': DISCARD_THEN_CHOOSING })

/**
 * 登場した時、相手に 2 枚捨てさせるユニット。能力はバンクを経由して解決される（総合ルール 第4部
 * 第8章 1-1）ので、解決するのは優先権を放棄した相手の行動になる。
 */
const WITTY_NAME = 'テスト・部屋の登場で捨てさせる'

const WITTY: Card = defineUnit({
  name: WITTY_NAME,
  level: 0,
  bp: 100,
  sp: 100,
  moveIcon: ['上'],
  abilities: [
    triggeredAbility('登場した時', function* () {
      yield* discardOpponentHand(2)
    }),
  ],
})

/** 2 度選ばせるストラテジーを、登場した時に捨てさせるユニットに差し替えたまとまり。ほかは同じ。 */
const WITTY_DECKS = deckSource({ ...CARDS, 'TEST-S': WITTY })

/**
 * 山札の 1 番上を捨札へ置いて選ばせ、そのカードを山札の 1 番下に戻してから、また選ばせるストラテジー。
 * 2 つ目の選択の時点では、一度見えたカードは山札にあって、誰からも見えない。
 */
const HIDING_NAME = 'テスト・部屋の戻して隠す'

const HIDING: Card = defineStrategy({
  name: HIDING_NAME,
  level: 0,
  effect: function* (duel) {
    yield* placeTopOfLibrary('捨札に置く')
    yield* choose(['ア', 'イ'])
    const [top] = duel.discardPile()
    if (top !== undefined) yield* placeInZone(top, '山札の1番下に戻す')
    yield* choose(['ウ', 'エ'])
  },
})

const HIDING_DECKS = deckSource({ ...CARDS, 'TEST-S': HIDING })

/**
 * 選んでから相手に 1 枚引かせて、また 2 度選ぶストラテジー。選ぶ人に新しく見えるものは無いが、相手の
 * 手札にカードが入るので、引かせた後の選択は戻れない（#433）。
 */
const DRAWING_NAME = 'テスト・部屋の引かせて選ぶ'

const DRAWING: Card = defineStrategy({
  name: DRAWING_NAME,
  level: 0,
  effect: function* (duel) {
    yield* choose(['ア', 'イ'])
    yield* drawCards(duel.opponent, 1)
    yield* choose(['ウ', 'エ'])
    yield* choose(['オ', 'カ'])
  },
})

const DRAWING_DECKS = deckSource({ ...CARDS, 'TEST-S': DRAWING })

/**
 * 選んでから自分の手札を 1 枚エネルギーゾーンへ置いて、また 2 度選ぶストラテジー。相手の手札にカードは
 * 入らず、選ぶ人に新しく見えるものも無いので、戻れる。
 */
const PLACING_NAME = 'テスト・部屋の置いて選ぶ'

const PLACING: Card = defineStrategy({
  name: PLACING_NAME,
  level: 0,
  effect: function* (duel) {
    yield* choose(['ア', 'イ'])
    const [first] = duel.hand()
    if (first !== undefined) yield* placeInZone(first, 'エネルギーゾーンにリリースして置く')
    yield* choose(['ウ', 'エ'])
    yield* choose(['オ', 'カ'])
  },
})

const PLACING_DECKS = deckSource({ ...CARDS, 'TEST-S': PLACING })

/**
 * 選んでから山札をシャッフルするストラテジー。選んでいる間は戻れて、選ばないほうには前の盤面が届き、
 * 答えると行動が確定してシャッフルされる。
 */
const CHOOSING_THEN_SHUFFLE_NAME = 'テスト・部屋の選んで混ぜる'

const CHOOSING_THEN_SHUFFLE: Card = defineStrategy({
  name: CHOOSING_THEN_SHUFFLE_NAME,
  level: 0,
  effect: function* () {
    yield* choose(['ア', 'イ'])
    yield* shuffleLibrary()
  },
})

const CHOOSING_THEN_SHUFFLE_DECKS = deckSource({ ...CARDS, 'TEST-S': CHOOSING_THEN_SHUFFLE })

/** 手札から裏向きでトラップゾーンへ置くためのトラップ。 */
const TRAP_NAME = 'テスト・部屋の罠'

const TRAPPING_DECKS = deckSource({
  ...CARDS,
  'TEST-S': defineTrap({ name: TRAP_NAME, level: 0, triggerIcon: { kind: 'スマッシュ' } }),
})

const CODE = 'あいことば'

/** 優先権を放棄する。部屋を進めるのに何度も送る。 */
const PASS: FromClient = { kind: '行動する', action: { kind: '優先権を放棄する' } }

/**
 * ここに出てくる人が全員繋がっている状態（#175）。
 *
 * 繋がりで変わるのは、打っている途中に抜けられるかだけ（`canLeave`）である。それ以外の
 * テストは、全員が繋がっているものとして書く。 相手が消えた場合を見るテストだけが、別の
 * ものを渡す。
 */
const ALL_LINKED: ReadonlySet<ParticipantId> = new Set(['あ', 'い', 'う', 'え'])

/** その部屋に入るメッセージ。デッキを選ばなければ、既定の既製デッキで座る（ADR-0021）。 */
function entering(room: string, deck?: string): FromClient {
  return { kind: '部屋に入る', room, deck }
}

type Making = Extract<FromClient, { readonly kind: '部屋を作る' }>

/** 部屋を作るメッセージ。デッキもルールも、選ばなければ既定のものになる（ADR-0021）。 */
function making(
  name: string,
  against: OpponentKind,
  chosen: Partial<Pick<Making, 'deck' | 'cpuDeck' | 'format' | 'restriction'>> = {},
): Making {
  return { kind: '部屋を作る', name, against, deck: undefined, cpuDeck: undefined, format: undefined, restriction: undefined, ...chosen }
}

/** 渡されたリストが 1 つも無い部屋のルール。`DECKS` で作った部屋はどれもこれになる。 */
const UNRESTRICTED: WireRoomRules = { format: '構築戦', restriction: { kind: '制限なし' } }

/** 2 人が入って、デュエルが始まったところ。 */
function started(decks: DeckSource = DECKS): RoomOutcome {
  const first = receive(emptyRooms(), 'あ', entering(CODE), SETUP, decks, ALL_LINKED)
  return receive(first.rooms, 'い', entering(CODE), SETUP, decks, ALL_LINKED)
}

/** その参加者に届いたメッセージ。 */
function to(deliveries: readonly Delivery[], participant: ParticipantId): readonly ToClient[] {
  return deliveries.filter((delivery) => delivery.to === participant).map((delivery) => delivery.message)
}

/** その参加者に届いた盤面。 */
function boardOf(deliveries: readonly Delivery[], participant: ParticipantId): WirePerspective {
  const board = to(deliveries, participant).find((message) => message.kind === '盤面')
  if (board === undefined) throw new Error('盤面が届いたはずだった')

  return board.perspective
}

type BoardMessage = Extract<ToClient, { readonly kind: '盤面' }>

/** その参加者に届いた最初の盤面のメッセージ。 */
function boardMessage(deliveries: readonly Delivery[], participant: ParticipantId): BoardMessage {
  const message = to(deliveries, participant).find((each) => each.kind === '盤面')
  if (message?.kind !== '盤面') throw new Error('盤面が届いたはずだった')

  return message
}

/**
 * その参加者に最後に届いた盤面。
 *
 * 1 度のやりとりで盤面が何度も届くことがある（CPU が続けて打つ、#175）。いまの盤面が要る時は
 * こちらを使う。
 */
function latestBoard(deliveries: readonly Delivery[], participant: ParticipantId): WirePerspective {
  const boards = to(deliveries, participant).filter((message) => message.kind === '盤面')
  const last = boards.at(-1)
  if (last === undefined) throw new Error('盤面が届いたはずだった')

  return last.perspective
}

/** その参加者に届いた、選んでほしいこと。 */
function choiceOf(deliveries: readonly Delivery[], participant: ParticipantId): WireChoice {
  const asked = to(deliveries, participant).find((message) => message.kind === '選んでほしい')
  if (asked === undefined) throw new Error('選んでほしいが届いたはずだった')

  return asked.choice
}

/** その参加者に届いた、行える手（ADR-0010）。 */
function actionsOf(deliveries: readonly Delivery[], participant: ParticipantId): readonly LegalAction[] {
  const board = to(deliveries, participant).find((message) => message.kind === '盤面')
  if (board === undefined) throw new Error('盤面が届いたはずだった')

  return board.actions
}

/** その参加者が着いた席。 */
function seatOf(deliveries: readonly Delivery[], participant: ParticipantId): string {
  const seated = to(deliveries, participant).find((message) => message.kind === '席についた')
  if (seated === undefined) throw new Error('席についたが届いたはずだった')

  return seated.seat
}

/** メッセージを 1 つ送る。 */
function send(
  rooms: Rooms,
  participant: ParticipantId,
  message: FromClient,
  connected: ReadonlySet<ParticipantId> = ALL_LINKED,
): RoomOutcome {
  return receive(rooms, participant, message, SETUP, DECKS, connected)
}

/**
 * 優先権を持っているほうに放棄させ続けて、そのフェイズまで進める。
 *
 * 部屋をメッセージだけで動かすので、いま誰が優先権を持っているかは届いた盤面から読む。
 */
function passUntil(outcome: RoomOutcome, phase: string): RoomOutcome {
  let current = outcome
  for (let steps = 0; steps < 200; steps += 1) {
    const board = boardOf(current.deliveries, 'あ')
    if (board.turn.phase === phase) return current

    const acting = participantAt(board.turn.priority, board.viewer)
    current = answerAll(send(current.rooms, acting, PASS))
  }
  throw new Error(`${phase} まで進まなかった`)
}

/** その席にいる参加者。`seatOfA` は参加者「あ」が着いた席。 */
function participantAt(player: string, seatOfA: string): ParticipantId {
  return player === seatOfA ? 'あ' : 'い'
}

/**
 * アクティブプレイヤーが行動できるところまで進める。
 *
 * フェイズの始めには非アクティブプレイヤーに優先権が発生する（総合ルール 第3部 第7章 1・
 * 第8章 1）ので、1 度放棄させてアクティブプレイヤーに移す。
 */
function readyToAct(outcome: RoomOutcome): RoomOutcome {
  const board = boardOf(outcome.deliveries, 'あ')
  if (board.turn.priority === board.turn.active) return outcome

  const waiting = participantAt(board.turn.priority, board.viewer)
  return answerAll(send(outcome.rooms, waiting, PASS))
}

/**
 * 選んでほしいと言われている間、最初の候補を選び続ける。
 *
 * 放棄でバンクにある能力が解決される（総合ルール 第2部 第21章 11-3）と、その効果が選択を
 * 求めることがある。ここで確かめたいのは進め方ではないので、どれを選ぶかは問わない。
 */
function answerAll(outcome: RoomOutcome): RoomOutcome {
  let current = outcome
  for (let steps = 0; steps < 100; steps += 1) {
    const refused = current.deliveries.find((delivery) => delivery.message.kind === '行えなかった')
    if (refused?.message.kind === '行えなかった') throw new Error(`行えなかった: ${refused.message.reason}`)

    const asked = current.deliveries.find((delivery) => delivery.message.kind === '選んでほしい')
    if (asked === undefined) return current

    current = send(current.rooms, asked.to, { kind: '選ぶ', answer: 0 })
  }
  throw new Error('選び終わらなかった')
}

// #13。ルームコードで 2 人を繋ぐ。
describe('部屋に入る', () => {
  it('1 人目は相手を待つ', () => {
    const outcome = receive(emptyRooms(), 'あ', entering(CODE), SETUP, DECKS, ALL_LINKED)

    expect(outcome.deliveries).toEqual([{ to: 'あ', message: { kind: '相手を待っている', room: CODE } }])
  })

  // 総合ルール 第3部 第1章 4。先攻・後攻はデュエルの準備で決まる。
  it('2 人目が入ると、それぞれが席につく', () => {
    const outcome = started()

    expect([seatOf(outcome.deliveries, 'あ'), seatOf(outcome.deliveries, 'い')].sort()).toEqual(['先攻', '後攻'])
  })

  it('2 人目が入ると、両方に盤面が届く', () => {
    const outcome = started()

    expect(boardOf(outcome.deliveries, 'あ').viewer).toBe(seatOf(outcome.deliveries, 'あ'))
    expect(boardOf(outcome.deliveries, 'い').viewer).toBe(seatOf(outcome.deliveries, 'い'))
  })

  // 観戦は扱わない。相手の非公開情報を見てよい人がいない（ADR-0004）。
  it('3 人目は入れない', () => {
    const outcome = send(started().rooms, 'う', entering(CODE))

    expect(outcome.deliveries).toEqual([{ to: 'う', message: { kind: '行えなかった', reason: '部屋がいっぱい' } }])
  })

  it('別のルームコードなら別の部屋になる', () => {
    const outcome = send(started().rooms, 'う', entering('べつのあいことば'))

    expect(outcome.deliveries).toEqual([{ to: 'う', message: { kind: '相手を待っている', room: 'べつのあいことば' } }])
    expect(outcome.rooms.size).toBe(2)
  })
})

// #13 の完了条件。部屋を通しても、相手の非公開情報は届かない。
describe('部屋が配る盤面', () => {
  it('相手の手札は見えないまま届く', () => {
    const outcome = started()
    const board = boardOf(outcome.deliveries, 'あ')
    const opponent = board.viewer === '先攻' ? '後攻' : '先攻'

    expect(board.zones[opponent].手札).toHaveLength(5) // 総合ルール 第3部 第1章 6
    expect(board.zones[opponent].手札.every((card) => card.kind === '見えていない')).toBe(true)
  })

  it('自分の手札は見えて届く', () => {
    const outcome = started()
    const board = boardOf(outcome.deliveries, 'あ')

    expect(board.zones[board.viewer].手札.every((card) => card.kind === '見えている')).toBe(true)
  })
})

// #14 の完了条件。打てない手が画面に出ない。クライアントは行える手を数え上げられない（ADR-0010）。
describe('盤面と一緒に届く、行える手', () => {
  it('優先権を持っているほうには届く', () => {
    const outcome = started()
    const board = boardOf(outcome.deliveries, 'あ')
    const acting = participantAt(board.turn.priority, board.viewer)

    // 優先権を持っていれば、少なくとも放棄はできる（総合ルール 第3部 第3章 2）。
    expect(actionsOf(outcome.deliveries, acting)).toContainEqual({ kind: '優先権を放棄する' })
  })

  /** 相手が何を行えるかは、そのプレイヤーが知る筋合いの無いことである。 */
  it('優先権を持っていないほうには届かない', () => {
    const outcome = started()
    const board = boardOf(outcome.deliveries, 'あ')
    const waiting = participantAt(board.turn.priority, board.viewer) === 'あ' ? 'い' : 'あ'

    expect(actionsOf(outcome.deliveries, waiting)).toEqual([])
  })

  /**
   * 届いた手はどれも、そのまま送り返せば通る。
   *
   * UI は届いた手だけを並べる（ADR-0010）ので、ここに断られるものが混ざっていれば、押しても
   * 何も起こらないボタンが画面に出ることになる。送る側と断る側が同じ `legalActions` を
   * 見ていることを、部屋の外側から確かめる。
   */
  it('届いた手はどれも断られない', () => {
    // メインフェイズまで進める。始まった直後は放棄しか行えず、断られる手が混ざる余地が無い。
    const outcome = readyToAct(passUntil(started(), 'メインフェイズ'))
    const board = boardOf(outcome.deliveries, 'あ')
    const acting = participantAt(board.turn.priority, board.viewer)
    const actions = actionsOf(outcome.deliveries, acting)
    expect(actions.length).toBeGreaterThan(1) // 前提: 放棄以外にも行えることがある

    const refused = actions.flatMap((action) =>
      send(outcome.rooms, acting, { kind: '行動する', action }).deliveries.filter(
        (delivery) => delivery.message.kind === '行えなかった',
      ),
    )

    expect(refused).toEqual([])
  })
})

describe('行動する', () => {
  it('優先権を持っていない人の行動は断られ、相手には何も届かない', () => {
    const outcome = started()
    const board = boardOf(outcome.deliveries, 'あ')
    const withoutPriority = board.turn.priority === board.viewer ? 'い' : 'あ'

    const refused = send(outcome.rooms, withoutPriority, PASS)

    expect(refused.deliveries).toEqual([
      { to: withoutPriority, message: { kind: '行えなかった', reason: '優先権が無い' } },
    ])
  })

  it('合法手でない行動は断られる', () => {
    const outcome = started()
    const board = boardOf(outcome.deliveries, 'あ')
    const acting = board.turn.priority === board.viewer ? 'あ' : 'い'

    const refused = send(outcome.rooms, acting, { kind: '行動する', action: { kind: 'プランする' } })

    expect(to(refused.deliveries, acting)).toEqual([{ kind: '行えなかった', reason: '行えない行動' }])
  })

  it('行動が通ると、両方に新しい盤面が届く', () => {
    const outcome = started()
    const board = boardOf(outcome.deliveries, 'あ')
    const acting = board.turn.priority === board.viewer ? 'あ' : 'い'

    const passed = send(outcome.rooms, acting, PASS)

    expect(passed.deliveries.map((delivery) => delivery.message.kind)).toEqual(['盤面', '盤面'])
  })

  it('部屋に入っていない人は行動できない', () => {
    const outcome = send(started().rooms, 'う', PASS)

    expect(to(outcome.deliveries, 'う')).toEqual([{ kind: '行えなかった', reason: 'デュエルが始まっていない' }])
  })
})

// ADR-0087。行える手の照合は、使用する手と使用しない手を区別する。
describe('「決意」を使用する手と使用しない手', () => {
  /** 全部が「決意」を持つレベル 0 のユニット。 */
  const DETERMINED = deckSource(
    Object.fromEntries(
      Array.from({ length: 15 }, (_, index) => [
        `KETSUI-${index}`,
        defineUnit({ name: `テスト・部屋の決意${index}`, level: 0, bp: 100, sp: 100, moveIcon: ['上'], abilities: [determination] }),
      ]),
    ),
  )

  /** メインフェイズで、手札のユニット 1 枚を中央エリアへ、使用するかを指定してプレイしたところ。 */
  function playingIntoCenter(usesDetermination: boolean): { readonly outcome: RoomOutcome; readonly acting: ParticipantId } {
    const ready = readyToAct(passUntil(started(DETERMINED), 'メインフェイズ'))
    const board = boardOf(ready.deliveries, 'あ')
    const acting = participantAt(board.turn.active, board.viewer)
    const action = actionsOf(ready.deliveries, acting).find(
      (each) =>
        each.kind === 'カードをプレイする' &&
        each.declaration.square?.row === 1 &&
        (each.declaration.determination === true) === usesDetermination,
    )
    if (action === undefined) throw new Error('中央エリアへのプレイが行える手に無かった')

    return { outcome: send(ready.rooms, acting, { kind: '行動する', action }), acting }
  }

  const eventsOf = (played: { readonly outcome: RoomOutcome; readonly acting: ParticipantId }) =>
    boardOf(played.outcome.deliveries, played.acting).log.map(({ event }) => event)

  // 総合ルール 第5部 第7章 2
  it('使用する手を送ると、使用したプレイになり、ユニットは中央エリアに残る', () => {
    const events = eventsOf(playingIntoCenter(true))

    expect(events.find((event) => event.kind === '行動した')).toMatchObject({ determination: true })
    expect(events.some((event) => event.kind === 'ルールで捨札に置かれた')).toBe(false)
  })

  // 総合ルール 第5部 第7章 3
  it('使用しない手を送ると、使用しないプレイになり、ユニットは捨札に置かれる', () => {
    const events = eventsOf(playingIntoCenter(false))

    expect(events.find((event) => event.kind === '行動した')).not.toHaveProperty('determination')
    expect(events.some((event) => event.kind === 'ルールで捨札に置かれた')).toBe(true)
  })

  // 総合ルール 第5部 第7章 2。ADR-0018・ADR-0053: 置き場は手を JSON で持つ。打ち直しで使用したことが落ちると、
  // ユニットが捨札に置かれて盤面がずれる。
  it('使用した手を含む記録を、JSON に通して打ち直すと、ユニットは中央エリアに残り、打った時と同じ盤面になる', () => {
    let current = started(DETERMINED)
    const records = [...current.records]
    const proceed = (next: RoomOutcome) => {
      current = next
      records.push(...next.records)
    }
    for (let count = 0; count < 100; count += 1) {
      const board = boardOf(current.deliveries, 'あ')
      if (board.turn.phase === 'メインフェイズ' && board.turn.priority === board.turn.active) break
      proceed(send(current.rooms, participantAt(board.turn.priority, board.viewer), PASS))
    }
    const board = boardOf(current.deliveries, 'あ')
    const acting = participantAt(board.turn.active, board.viewer)
    const action = actionsOf(current.deliveries, acting).find(
      (each) => each.kind === 'カードをプレイする' && each.declaration.determination === true && each.declaration.square?.row === 1,
    )
    if (action?.kind !== 'カードをプレイする') throw new Error('使用して中央エリアへプレイする手が無かった')
    proceed(send(current.rooms, acting, { kind: '行動する', action }))

    const start = records.find((record) => record.kind === '始まった')
    if (start?.kind !== '始まった') throw new Error('始まった記録があるはずだった')
    const steps = records.flatMap((record) => (record.kind === '打たれた' ? [{ action: record.action, answers: record.answers }] : []))
    const stored: OpenDuel = JSON.parse(JSON.stringify({ ...start, kind: '読めた', steps }))
    const restored = restore([stored], DETERMINED).get(CODE)?.duel?.state

    expect(restored).toEqual(current.rooms.get(CODE)?.duel?.state)
    const { card, square } = action.declaration
    expect(restored?.squares[indexOfSquare(square!)]?.map((each) => each.id)).toEqual([card])
  })
})

/**
 * メインフェイズまで進めて、アクティブプレイヤーにプランさせたところ。
 *
 * プランするコストはエネルギーかスマッシュを 1 枚フリーズすることである（総合ルール 第3部
 * 第8章 2-3）。フリーズできるカードが 2 枚以上ないと選択にならない（候補が 1 つで選ばない
 * ことも選べないなら聞かれない、`protocol.ts` の `applyWithAnswers`）ので、エネルギーが 2 枚
 * 貯まるまでターンを進める。エネルギーは 1 ターンに 1 枚しか置けない（同 第7章 1）ため、同じ
 * プレイヤーのエネルギーフェイズを 2 度通すことになる。
 */
function planning(): { readonly outcome: RoomOutcome; readonly acting: ParticipantId } {
  let current = started()
  for (let turns = 0; turns < 8; turns += 1) {
    current = placeEnergy(readyToAct(passUntil(current, 'エネルギーフェイズ')))

    const inMainPhase = readyToAct(passUntil(current, 'メインフェイズ'))
    const board = boardOf(inMainPhase.deliveries, 'あ')
    const acting = participantAt(board.turn.active, board.viewer)
    if (boardOf(inMainPhase.deliveries, acting).zones[board.turn.active].エネルギーゾーン.length >= 2) {
      return {
        outcome: send(inMainPhase.rooms, acting, { kind: '行動する', action: { kind: 'プランする' } }),
        acting,
      }
    }
    current = inMainPhase
  }
  throw new Error('エネルギーが 2 枚あるメインフェイズに届かなかった')
}

/** アクティブプレイヤーが手札を 1 枚エネルギーゾーンに置く（総合ルール 第3部 第7章 1）。 */
function placeEnergy(outcome: RoomOutcome): RoomOutcome {
  const board = boardOf(outcome.deliveries, 'あ')
  const acting = participantAt(board.turn.active, board.viewer)
  const [inHand] = boardOf(outcome.deliveries, acting).zones[board.turn.active].手札
  if (inHand?.kind !== '見えている') throw new Error('自分の手札は見えているはずだった')

  return send(outcome.rooms, acting, {
    kind: '行動する',
    action: { kind: 'エネルギーを置く', card: inHand.instance.id },
  })
}

/**
 * 2 度選ばせる行動を始めたところまで進める。
 *
 * 2 度聞くのは `TEST-S` のストラテジーだけなので、それを手札に持っているほうが自分のメイン
 * フェイズにプレイできるまで、放棄で進める。どちらが先に引くかはシードで決まるので、席を
 * 決め打ちにせず、持っているほうを探す。
 */
function choosingTwice(): { readonly outcome: RoomOutcome; readonly acting: ParticipantId } {
  return playingStrategy(DECKS, STRATEGY_NAME)
}

/** めくってから選ばせる行動を始めたところまで進める（#142）。 */
function revealingThenChoosing(): { readonly outcome: RoomOutcome; readonly acting: ParticipantId } {
  return playingStrategy(REVEALING_DECKS, REVEALING_NAME)
}

/**
 * そのストラテジーをプレイしたところまで進める。
 *
 * 手札に持っているほうが自分のメインフェイズにプレイできるまで、放棄で進める。どちらが先に
 * 引くかはシードで決まるので、席を決め打ちにせず、持っているほうを探す。
 */
function playingStrategy(
  decks: DeckSource,
  name: string,
): { readonly outcome: RoomOutcome; readonly acting: ParticipantId; readonly before: RoomOutcome } {
  let current = readyToAct(passUntil(started(decks), 'メインフェイズ'))
  for (let steps = 0; steps < 300; steps += 1) {
    const board = boardOf(current.deliveries, 'あ')
    const acting = participantAt(board.turn.priority, board.viewer)
    const play = playFromHand(current, acting, name)
    if (play !== undefined) {
      return { outcome: send(current.rooms, acting, { kind: '行動する', action: play }), acting, before: current }
    }

    current = readyToAct(answerAll(send(current.rooms, acting, PASS)))
  }
  throw new Error(`${name} をプレイできるところに届かなかった`)
}

/** その参加者が、その名前のカードを手札からプレイする手。行えなければ `undefined`。 */
function playFromHand(outcome: RoomOutcome, participant: ParticipantId, name: string): LegalAction | undefined {
  const inHand = cardInHand(outcome, participant, name)

  return actionsOf(outcome.deliveries, participant).find(
    (action) => action.kind === 'カードをプレイする' && action.declaration.card === inHand,
  )
}

/** その参加者の手札にある、その名前のカードの識別子。持っていなければ `undefined`。 */
function cardInHand(outcome: RoomOutcome, participant: ParticipantId, name: string): string | undefined {
  const board = boardOf(outcome.deliveries, participant)
  const found = board.zones[board.viewer].手札.find(
    (card) => card.kind === '見えている' && card.instance.card.name === name,
  )

  return found?.kind === '見えている' ? found.instance.id : undefined
}

/**
 * 決着するまで進めた部屋（#92）。
 *
 * 山札を引き切るストラテジーを持っているほうが、自分のメインフェイズにプレイできるまで放棄で
 * 進める。どちらが先に引くかはシードで決まるので、席を決め打ちにせず、持っているほうを探す。
 */
function ended(): RoomOutcome {
  let current = readyToAct(passUntil(started(ENDING_DECKS), 'メインフェイズ'))
  for (let steps = 0; steps < 300; steps += 1) {
    const board = boardOf(current.deliveries, 'あ')
    const acting = participantAt(board.turn.priority, board.viewer)
    const play = playFromHand(current, acting, DECKOUT_NAME)
    if (play !== undefined) {
      const over = answerAll(send(current.rooms, acting, { kind: '行動する', action: play }))
      if (boardOf(over.deliveries, 'あ').result === undefined) throw new Error('決着したはずだった')

      return over
    }

    current = readyToAct(answerAll(send(current.rooms, acting, PASS)))
  }
  throw new Error('決着に届かなかった')
}

// ADR-0008。選択は候補の番号で答え、行動はやり直して適用する。
describe('選ぶ', () => {
  it('選ぶ人にだけ、選んでほしいことが届く', () => {
    const { outcome, acting } = planning()
    const other = acting === 'あ' ? 'い' : 'あ'

    expect(to(outcome.deliveries, acting).map((message) => message.kind)).toEqual(['盤面', '選んでほしい'])
    expect(to(outcome.deliveries, other).map((message) => message.kind)).toEqual(['盤面'])
    // この手はフェイズをまたがないので、並びは空である。区切りを送るか止めるかの判定は、`breaksToSend` の
    // テスト（送る途中の盤面の判定）が合成した盤面で区別している。
    const message = to(outcome.deliveries, other).find((each) => each.kind === '盤面')
    expect(message?.kind === '盤面' ? message.phaseBreaks : undefined).toEqual([])
  })

  // ADR-0089、ADR-0004。
  it('選ばない時に失うものは、選ぶ人への選択の要求にだけ含まれ、相手には届かない', () => {
    const { outcome, acting } = playingStrategy(LOSING_DECKS, LOSING_NAME)
    const other = acting === 'あ' ? 'い' : 'あ'

    expect(choiceOf(outcome.deliveries, acting).declineConsequence).toBe('手札を捨てないなら自身を捨札に置く')
    expect(to(outcome.deliveries, other)).not.toEqual([])
    expect(JSON.stringify(to(outcome.deliveries, other))).not.toContain('declineConsequence')
  })

  /**
   * #141。選んでいる間は誰も何も行えない（`act` が `選ぶのを待っている` として断る）。
   *
   * 選ばないほうにも盤面を送る。 そちらには「選んでほしい」が届かないので、送らないと
   * 1 つ前の盤面と一緒に届いた手が並んだままになり、押しても断られるボタンが残る。
   */
  it('選び始めると、両方の行える手が空になる', () => {
    const { outcome, acting } = planning()
    const other = acting === 'あ' ? 'い' : 'あ'

    // 行動したほうは優先権を持っている。空になるのは、選ぶのを待っているからである。
    expect(actionsOf(outcome.deliveries, acting)).toEqual([])
    expect(actionsOf(outcome.deliveries, other)).toEqual([])
  })

  /**
   * 答え終わって行動が進めば、行える手も戻る。
   *
   * 手が戻るのは行動したほうではない。行動するとその時点で非アクティブプレイヤーが優先権を
   * 得る（総合ルール 第3部 第4章 3）ので、次に行えるのは相手である。
   */
  it('答え終わると、行える手が戻る', () => {
    const { outcome, acting } = planning()
    const other = acting === 'あ' ? 'い' : 'あ'

    const answered = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })

    expect(answered.deliveries.map((delivery) => delivery.message.kind)).toEqual(['盤面', '盤面'])
    expect(actionsOf(answered.deliveries, other)).not.toEqual([])
  })

  it('選ぶ人でなければ答えられない', () => {
    const { outcome, acting } = planning()
    const other = acting === 'あ' ? 'い' : 'あ'

    const refused = send(outcome.rooms, other, { kind: '選ぶ', answer: 0 })

    expect(to(refused.deliveries, other)).toEqual([{ kind: '行えなかった', reason: '選ぶ人ではない' }])
  })

  it('答えを待っている間は、行動を受け取らない', () => {
    const { outcome, acting } = planning()

    const refused = send(outcome.rooms, acting, PASS)

    expect(to(refused.deliveries, acting)).toEqual([{ kind: '行えなかった', reason: '選ぶのを待っている' }])
  })

  it('答えると行動が進み、両方に盤面が届く', () => {
    const { outcome, acting } = planning()

    const answered = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })

    expect(answered.deliveries.map((delivery) => delivery.message.kind)).toEqual(['盤面', '盤面'])
    // プランの効果として山札の 1 番上が表返り、プランゾーンに置かれる（総合ルール 第3部 第8章 2-3）。
    const board = boardOf(answered.deliveries, acting)
    expect(board.zones[board.viewer].プランゾーン).toHaveLength(1)
  })

  it('まだ何も答えていなければ、答えた数は 0 で届く', () => {
    const { outcome, acting } = planning()

    expect(choiceOf(outcome.deliveries, acting).answered).toBe(0)
  })
})

/**
 * ADR-0008。盤面をまだ進めていないので、選びかけたものは捨てれば元に戻る。
 *
 * 答えが足りているところまで進めてはやり直す形なので、行動が終わるまで盤面は動かない。
 * 巻き戻す仕組みを別に持つ必要が無い。
 */
describe('選ぶのをやめる', () => {
  it('取り消すと、行動する前の盤面が両方に届く', () => {
    const { outcome, acting } = planning()
    const before = boardOf(readyToAct(passUntil(started(), 'メインフェイズ')).deliveries, 'あ')

    const cancelled = send(outcome.rooms, acting, { kind: '取り消す' })

    expect(cancelled.deliveries.map((delivery) => delivery.message.kind)).toEqual(['盤面', '盤面'])
    // プランは解決していないので、プランゾーンは空のままである。
    expect(boardOf(cancelled.deliveries, acting).zones[before.turn.active].プランゾーン).toEqual([])
  })

  /** 取り消した後は、また行動できる。断られる状態に落ちない。 */
  it('取り消すと、行える手がまた届く', () => {
    const { outcome, acting } = planning()

    const cancelled = send(outcome.rooms, acting, { kind: '取り消す' })

    expect(actionsOf(cancelled.deliveries, acting)).toContainEqual({ kind: 'プランする' })
  })

  it('取り消した後は、同じ行動をやり直せる', () => {
    const { outcome, acting } = planning()
    const cancelled = send(outcome.rooms, acting, { kind: '取り消す' })

    const again = send(cancelled.rooms, acting, { kind: '行動する', action: { kind: 'プランする' } })

    expect(to(again.deliveries, acting).map((message) => message.kind)).toEqual(['盤面', '選んでほしい'])
  })

  /** まだ 1 つも答えていなければ、戻る先が無いので行動そのものを取り消す。 */
  it('ひとつ戻るは、答えていなければ取り消すのと同じになる', () => {
    const { outcome, acting } = planning()

    const back = send(outcome.rooms, acting, { kind: 'ひとつ戻る' })

    expect(back.deliveries.map((delivery) => delivery.message.kind)).toEqual(['盤面', '盤面'])
    expect(actionsOf(back.deliveries, acting)).toContainEqual({ kind: 'プランする' })
  })

  it('選ぶところでなければ断られる', () => {
    const outcome = readyToAct(passUntil(started(), 'メインフェイズ'))
    const board = boardOf(outcome.deliveries, 'あ')
    const acting = participantAt(board.turn.priority, board.viewer)

    const refused = send(outcome.rooms, acting, { kind: '取り消す' })

    expect(to(refused.deliveries, acting)).toEqual([{ kind: '行えなかった', reason: '選ぶところではない' }])
  })

  it('選ぶ人でなければ取り消せない', () => {
    const { outcome, acting } = planning()
    const other = acting === 'あ' ? 'い' : 'あ'

    const refused = send(outcome.rooms, other, { kind: '取り消す' })

    expect(to(refused.deliveries, other)).toEqual([{ kind: '行えなかった', reason: '選ぶ人ではない' }])
  })

  /** 取り消しは、相手には知らせない。何を試したかは相手の知る筋合いではない。 */
  it('取り消しても、相手に届くのは盤面だけ', () => {
    const { outcome, acting } = planning()
    const other = acting === 'あ' ? 'い' : 'あ'

    const cancelled = send(outcome.rooms, acting, { kind: '取り消す' })

    expect(to(cancelled.deliveries, other).map((message) => message.kind)).toEqual(['盤面'])
  })

  /**
   * 2 度聞かれる行動で、1 つ答えてから戻す。
   *
   * 貯めた答えの末尾を捨ててやり直すだけである（ADR-0008）。同じ盤面と同じ答えの並びからは
   * 必ず同じところまで進むので、1 つ前と同じことをもう一度聞かれる。
   */
  it('ひとつ戻ると、1 つ前の選択をやり直せる', () => {
    const { outcome, acting } = choosingTwice()
    expect(choiceOf(outcome.deliveries, acting).answered).toBe(0)

    const answered = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })
    expect(choiceOf(answered.deliveries, acting).answered).toBe(1)

    const back = send(answered.rooms, acting, { kind: 'ひとつ戻る' })

    expect(choiceOf(back.deliveries, acting)).toEqual(choiceOf(outcome.deliveries, acting))
  })

  /** 戻したあとは、違う答えを選べる。行動そのものは取り消されていない。 */
  it('ひとつ戻っても、行動は取り消されない', () => {
    const { outcome, acting } = choosingTwice()
    const answered = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })

    const back = send(answered.rooms, acting, { kind: 'ひとつ戻る' })
    const again = send(back.rooms, acting, { kind: '選ぶ', answer: 1 })

    expect(choiceOf(again.deliveries, acting).answered).toBe(1)
  })
})

// ADR-0009。接続が切れても部屋は残り、同じ合言葉で入り直せば続きから打てる。
describe('入り直す', () => {
  it('席と、いまの盤面が送り直される', () => {
    const outcome = started()
    const before = boardOf(outcome.deliveries, 'あ')

    const again = send(outcome.rooms, 'あ', entering(CODE))

    expect(seatOf(again.deliveries, 'あ')).toBe(before.viewer)
    expect(boardOf(again.deliveries, 'あ')).toEqual(before)
  })

  // 入り直したのは片方だけなので、相手には何も起こらない。
  it('相手には何も届かない', () => {
    const again = send(started().rooms, 'あ', entering(CODE))

    expect(again.deliveries.every((delivery) => delivery.to === 'あ')).toBe(true)
  })

  it('部屋も盤面もそのまま', () => {
    const outcome = started()

    const again = send(outcome.rooms, 'あ', entering(CODE))

    expect(again.rooms).toEqual(outcome.rooms)
  })

  it('入り直した後も、続きから打てる', () => {
    const outcome = started()
    const board = boardOf(outcome.deliveries, 'あ')
    const acting = participantAt(board.turn.priority, board.viewer)

    const again = send(outcome.rooms, 'あ', entering(CODE))
    const passed = send(again.rooms, acting, PASS)

    expect(passed.deliveries.map((delivery) => delivery.message.kind)).toEqual(['盤面', '盤面'])
  })

  /**
   * 選択の途中で切れても、同じ選択を求められる（ADR-0008 / ADR-0009）。
   *
   * 貯めた答えの並びで適用をやり直せば同じものが返るので、送ったメッセージを覚えておく必要は無い。
   */
  it('選択の途中で入り直すと、同じ選択が送り直される', () => {
    const { outcome, acting } = planning()
    const asked = choiceOf(outcome.deliveries, acting)

    const again = send(outcome.rooms, acting, entering(CODE))

    expect(to(again.deliveries, acting).map((message) => message.kind)).toEqual([
      '席についた',
      '盤面',
      '選んでほしい',
    ])
    expect(choiceOf(again.deliveries, acting)).toEqual(asked)
  })

  /**
   * #95。ログは盤面の一部として届く（`log.ts`）ので、追いつかせる仕組みは要らない。
   * 入り直した人にいまの盤面を送り直せば、それまでのできごともそのまま届く。
   */
  /**
   * `優先権を放棄する` はログに残らない（#111）ので、何か残る行動として `エネルギーを置く`
   * を使う。
   */
  it('それまでのログも送り直される', () => {
    const acted = placeEnergy(readyToAct(passUntil(started(), 'エネルギーフェイズ')))
    expect(boardOf(acted.deliveries, 'あ').log).not.toEqual([]) // 前提: 何か起きている

    const again = send(acted.rooms, 'あ', entering(CODE))

    expect(boardOf(again.deliveries, 'あ').log).toEqual(boardOf(acted.deliveries, 'あ').log)
  })

  it('選ぶ人でないほうが入り直しても、選んでほしいことは届かない', () => {
    const { outcome, acting } = planning()
    const other = acting === 'あ' ? 'い' : 'あ'

    const again = send(outcome.rooms, other, entering(CODE))

    expect(to(again.deliveries, other).map((message) => message.kind)).toEqual(['席についた', '盤面'])
  })

  it('まだ 1 人で待っている間に入り直すと、また待つ', () => {
    const waiting = receive(emptyRooms(), 'あ', entering(CODE), SETUP, DECKS, ALL_LINKED)

    const again = send(waiting.rooms, 'あ', entering(CODE))

    expect(again.deliveries).toEqual([{ to: 'あ', message: { kind: '相手を待っている', room: CODE } }])
  })
})

/**
 * #92。対戦を 1 回終えたら、同じ名乗りのまま別の部屋に入れる。
 *
 * 切断では部屋から抜けない（ADR-0009）ので、意図して抜ける口が別に要る。違う合言葉で入り直す
 * ことがそれにあたり、打っている途中の部屋だけは抜けられない。
 */
describe('別の部屋に移る', () => {
  const OTHER = 'べつのあいことば'

  it('決着した部屋にいた人は、別の部屋に入れる', () => {
    const moved = send(ended().rooms, 'あ', entering(OTHER))

    expect(to(moved.deliveries, 'あ')).toEqual([{ kind: '相手を待っている', room: OTHER }])
  })

  it('決着した部屋にいた 2 人が移ると、そこでまた始まる', () => {
    const first = send(ended().rooms, 'あ', entering(OTHER))

    const again = send(first.rooms, 'い', entering(OTHER))

    expect([seatOf(again.deliveries, 'あ'), seatOf(again.deliveries, 'い')].sort()).toEqual(['先攻', '後攻'])
  })

  it('相手を待っているだけの人は、別の部屋に入れる', () => {
    const waiting = receive(emptyRooms(), 'あ', entering(CODE), SETUP, DECKS, ALL_LINKED)

    const moved = send(waiting.rooms, 'あ', entering(OTHER))

    expect(to(moved.deliveries, 'あ')).toEqual([{ kind: '相手を待っている', room: OTHER }])
    expect([...moved.rooms.keys()]).toEqual([OTHER])
  })

  /** 合言葉の打ち間違いで、打っている途中の対戦が消えてはならない。 */
  it('打っている途中なら移れない', () => {
    const again = send(started().rooms, 'あ', entering(OTHER))

    expect(to(again.deliveries, 'あ')).toEqual([{ kind: '行えなかった', reason: 'ほかの部屋にいる' }])
  })

  it('誰もいなくなった部屋は残らない', () => {
    const first = send(ended().rooms, 'あ', entering(OTHER))

    const second = send(first.rooms, 'い', entering(OTHER))

    expect([...second.rooms.keys()]).toEqual([OTHER])
  })

  /** 片方が残っているなら、その人はまだ終わった盤面を見に入り直せる（ADR-0009）。 */
  it('片方が残っている間は、部屋も残る', () => {
    const moved = send(ended().rooms, 'あ', entering(OTHER))

    const again = send(moved.rooms, 'い', entering(CODE))

    expect([...moved.rooms.keys()].sort()).toEqual([CODE, OTHER].sort())
    expect(boardOf(again.deliveries, 'い').result).toBeDefined()
  })

  /** 席が 1 つ空いたように見えても、そこは始まっているデュエルの部屋である。 */
  it('決着した部屋に、席に着いていない人は入れない', () => {
    const moved = send(ended().rooms, 'あ', entering(OTHER))

    const outsider = send(moved.rooms, 'う', entering(CODE))

    expect(to(outsider.deliveries, 'う')).toEqual([{ kind: '行えなかった', reason: '対戦が終わっている部屋' }])
  })

  /** 入れなかった時に抜けたことにすると、どこにもいない参加者ができてしまう。 */
  it('移れなかったときは、元の部屋にいるまま', () => {
    const over = ended()
    const opened = receive(over.rooms, 'う', entering(OTHER), SETUP, DECKS, ALL_LINKED)
    const full = receive(opened.rooms, 'え', entering(OTHER), SETUP, DECKS, ALL_LINKED)

    const refused = send(full.rooms, 'あ', entering(OTHER))

    expect(to(refused.deliveries, 'あ')).toEqual([{ kind: '行えなかった', reason: '部屋がいっぱい' }])
    expect(refused.rooms).toEqual(full.rooms)
  })
})

/**
 * #142。選ぶ人が見るのは、その選択が起きている盤面である。
 *
 * 行動が終わるまで `duel.state` は動かない（ADR-0008）ので、そのまま送ると、選ぶ人が見るのは
 * 行動を始める前の盤面になる。何を見て選べばよいのか分からない。
 */
describe('選んでいる間に見せる盤面', () => {
  it('その行動が始まったことが、届く盤面に出ている', () => {
    const { outcome, acting } = revealingThenChoosing()

    const started = boardOf(outcome.deliveries, acting).log
    expect(started.some(({ event }) => event.kind === '行動した' && event.action === 'カードをプレイする')).toBe(true)
  })

  /**
   * ADR-0050。行った手の行は、コストを支払った後に積まれる。プランはコストとしてフリーズして
   * から効果として表返す（総合ルール 第3部 第8章 2-3）ので、コストを選んでいる間は、まだ行って
   * いない。
   */
  it('コストを選んでいる間は、行った手の行はまだ届かない', () => {
    const { outcome, acting } = planning()

    const started = boardOf(outcome.deliveries, acting).log
    expect(choiceOf(outcome.deliveries, acting).purpose).toBe('プランのコスト')
    expect(started.some(({ event }) => event.kind === '行動した' && event.action === 'プランする')).toBe(false)
  })

  it('選ばせる前にめくれたカードが、選んでいる間に見える', () => {
    const { outcome, acting } = revealingThenChoosing()

    const turned = boardOf(outcome.deliveries, acting).log.flatMap(({ event }) =>
      event.kind === '命令を実行した' && event.instruction.kind === '山札の1番上をゾーンへ置く'
        ? [event.instruction.card]
        : [],
    )
    expect(turned).toHaveLength(1)
    expect(turned[0]).not.toBeUndefined()
  })

  /** 見せるのは送るものだけである。やり直しの起点は動かない（ADR-0008）。 */
  it('取り消せば、めくる前の盤面に戻る', () => {
    const { outcome, acting } = choosingTwice()

    const cancelled = send(outcome.rooms, acting, { kind: '取り消す' })

    const back = boardOf(cancelled.deliveries, acting).log
    expect(back.some(({ event }) => event.kind === '行動した' && event.action === 'カードをプレイする')).toBe(false)
  })
})

/**
 * #142。行動を始めてから新しく見えたものがあれば、その行動は戻せない。見てから取り消して
 * 別の手を打てると、山札の 1 番上を覗く手立てになる。
 */
describe('見てしまったら戻れない', () => {
  it('新しく見えたものがあれば、戻れないと届く', () => {
    const { outcome, acting } = revealingThenChoosing()

    expect(choiceOf(outcome.deliveries, acting).mayGoBack).toBe(false)
  })

  it('新しく見えたものが無ければ、これまでどおり戻れる', () => {
    const { outcome, acting } = planning()

    expect(choiceOf(outcome.deliveries, acting).mayGoBack).toBe(true)
  })

  // 断るのはサーバである（ADR-0010）。画面がボタンを出さないことに頼らない。
  it.each([
    ['取り消す'],
    ['ひとつ戻る'],
  ] as const)('%s を断る', (kind) => {
    const { outcome, acting } = revealingThenChoosing()

    const refused = send(outcome.rooms, acting, { kind })

    expect(to(refused.deliveries, acting)).toEqual([
      { kind: '行えなかった', reason: 'この行動で、非公開情報のカードを見たため、戻れません。' },
    ])
  })
})

/** ADR-0052・#142。シャッフルは戻せない。断る理由は、見たためではなくシャッフルしたためと届く。 */
describe('シャッフルしたら戻れない', () => {
  it.each([['取り消す'], ['ひとつ戻る']] as const)('%s を、シャッフルしたことを理由に断る（ADR-0052・#142）', (kind) => {
    const { outcome, acting } = playingStrategy(SHUFFLE_THEN_CHOOSING_DECKS, SHUFFLE_THEN_CHOOSING_NAME)
    const second = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })
    expect(choiceOf(second.deliveries, acting)).toMatchObject({ answered: 1, mayCancel: true, mayGoBack: false })

    const refused = send(second.rooms, acting, { kind })

    expect(to(refused.deliveries, acting)).toEqual([{ kind: '行えなかった', reason: 'この行動で、山札をシャッフルしたため、戻れません。' }])
  })
})

/** 開発者の決定（#433、2026-11-29・2026-12-04）。行動の中で相手の手札にカードが入ったら、戻せない。 */
describe('相手の手札にカードが入ったら戻れない', () => {
  function drawnWhileChoosing() {
    const { outcome, acting, before } = playingStrategy(DRAWING_DECKS, DRAWING_NAME)
    expect(choiceOf(outcome.deliveries, acting).mayGoBack).toBe(true)
    const second = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })
    return { first: outcome, second, acting, before, other: acting === 'あ' ? 'い' : 'あ' }
  }

  it.each([['取り消す'], ['ひとつ戻る']] as const)('%s を、相手の手札に入ったことを理由に断る（#433、2026-12-04 の決定）', (kind) => {
    const { second, acting } = drawnWhileChoosing()
    expect(choiceOf(second.deliveries, acting)).toMatchObject({ answered: 1, mayCancel: true, mayGoBack: false })

    const refused = send(second.rooms, acting, { kind })

    expect(to(refused.deliveries, acting)).toEqual([
      { kind: '行えなかった', reason: 'この行動で、カードが相手の手札に入ったため、戻れません。' },
    ])
  })

  it('戻れなくなった時点で、選ばないほうに途中の盤面が届く（ADR-0081・#433）', () => {
    const { first, second, acting, before, other } = drawnWhileChoosing()
    // 前提: 引かせる前の選択では、選ばないほうには行動を始める前の盤面が届いている。
    expect(boardOf(first.deliveries, other)).toEqual(latestBoard(before.deliveries, other))

    const received = boardOf(second.deliveries, other)

    const previous = latestBoard(before.deliveries, other)
    expect(received.zones[received.viewer].手札).toHaveLength(previous.zones[received.viewer].手札.length + 1)
    expect(actionsOf(second.deliveries, other)).toEqual([])
    expect(choiceOf(second.deliveries, acting).mayGoBack).toBe(false)
  })
})

/**
 * ADR-0081。選ぶ人が答えを戻せる間（ADR-0052）は、選ばないほうのプレイヤーに途中の盤面を送らず、
 * 選ぶ人が戻れる最も前の盤面を送る。選ぶ人には、その選択が起きている盤面を送る（#142）。
 * 選んでいる間は、誰にも行える手を送らない（#141）。
 */
describe('選ばないほうのプレイヤーに送る盤面（ADR-0081）', () => {
  const otherOf = (participant: ParticipantId): ParticipantId => (participant === 'あ' ? 'い' : 'あ')
  /** その盤面のログに、手札からプレイしたことが含まれるか。 */
  const showsPlay = (board: WirePerspective): boolean =>
    board.log.some(({ event }) => event.kind === '行動した' && event.action === 'カードをプレイする')

  it('行動した人が選んでいて取り消せる間は、行動を始める前の盤面が届き、行える手は空（ADR-0081・#141）', () => {
    const { outcome, acting, before } = playingStrategy(DECKS, STRATEGY_NAME)
    const other = otherOf(acting)

    expect(choiceOf(outcome.deliveries, acting)).toMatchObject({ mayCancel: true, mayGoBack: true })
    expect(showsPlay(boardOf(outcome.deliveries, acting))).toBe(true)
    expect(boardOf(outcome.deliveries, other)).toEqual(latestBoard(before.deliveries, other))
    expect(actionsOf(outcome.deliveries, other)).toEqual([])
    expect(to(outcome.deliveries, other).map((message) => message.kind)).toEqual(['盤面'])
  })

  it('戻れる間は、答えを重ねても、届く盤面は進まない（ADR-0081）', () => {
    const { outcome, acting, before } = playingStrategy(DECKS, STRATEGY_NAME)
    const other = otherOf(acting)

    const second = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })

    expect(choiceOf(second.deliveries, acting)).toMatchObject({ answered: 1, mayCancel: true, mayGoBack: true })
    expect(boardOf(second.deliveries, other)).toEqual(latestBoard(before.deliveries, other))
    expect(actionsOf(second.deliveries, other)).toEqual([])
  })

  it('戻れなくなったら、その選択が起きている盤面が届く（ADR-0081・#142）', () => {
    const { outcome, acting, before } = playingStrategy(REVEALING_DECKS, REVEALING_NAME)
    const other = otherOf(acting)

    expect(choiceOf(outcome.deliveries, acting).mayGoBack).toBe(false)
    const received = boardOf(outcome.deliveries, other)
    expect(showsPlay(received)).toBe(true)
    // 捨札はどちらにも見えるので、めくれた 1 枚が、プレイの前の盤面より増えている。
    const previous = latestBoard(before.deliveries, other)
    const actor = boardOf(outcome.deliveries, acting).viewer
    expect(received.zones[actor].捨札).toHaveLength(previous.zones[actor].捨札.length + 1)
    expect(actionsOf(outcome.deliveries, other)).toEqual([])
  })

  it('見えたカードが山札へ戻った後も戻れず、選ばないほうの盤面は巻き戻らない（ADR-0052・ADR-0081・#142）', () => {
    const { outcome, acting, before } = playingStrategy(HIDING_DECKS, HIDING_NAME)
    const other = otherOf(acting)
    expect(choiceOf(outcome.deliveries, acting).mayGoBack).toBe(false)

    const second = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })

    expect(choiceOf(second.deliveries, acting)).toMatchObject({ answered: 1, mayCancel: true, mayGoBack: false })
    // 前提: 見えていたカードは山札へ戻っていて、盤面は 1 つ目の選択より進んでいる。
    const actor = boardOf(second.deliveries, acting).viewer
    const received = boardOf(second.deliveries, other)
    expect(received.zones[actor].捨札).toHaveLength(latestBoard(before.deliveries, other).zones[actor].捨札.length)
    expect(received).not.toEqual(boardOf(outcome.deliveries, other))

    for (const kind of ['ひとつ戻る', '取り消す'] as const) {
      const refused = send(second.rooms, acting, { kind })

      expect(to(refused.deliveries, acting)).toEqual([
        { kind: '行えなかった', reason: 'この行動で、非公開情報のカードを見たため、戻れません。' },
      ])
      expect(to(refused.deliveries, other)).toEqual([])
    }

    const again = send(second.rooms, other, entering(CODE))
    expect(boardOf(again.deliveries, other)).toEqual(received)
  })

  it('行動が確定したら、確定した盤面と行える手が届く（ADR-0081）', () => {
    const { outcome, acting } = playingStrategy(DECKS, STRATEGY_NAME)
    const other = otherOf(acting)
    const second = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })

    const done = send(second.rooms, acting, { kind: '選ぶ', answer: 0 })

    expect(showsPlay(boardOf(done.deliveries, other))).toBe(true)
    // ログの内容はプレイヤーごとに落とされる（#95）ので、行数で比べる。
    expect(boardOf(done.deliveries, other).log).toHaveLength(boardOf(done.deliveries, acting).log.length)
    // 行動すると、相手（非アクティブプレイヤー）が優先権を得る（総合ルール 第3部 第4章 3）。
    expect(actionsOf(done.deliveries, other)).not.toEqual([])
  })

  it('選択が回った人には、その選択が起きている盤面と「選んでほしい」が届く（ADR-0081・ADR-0052）', () => {
    const { outcome, acting, before } = playingStrategy(ALTERNATING_DECKS, ALTERNATING_NAME)
    const other = otherOf(acting)
    expect(boardOf(outcome.deliveries, other)).toEqual(latestBoard(before.deliveries, other))

    const asked = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })

    expect(to(asked.deliveries, other).map((message) => message.kind)).toEqual(['盤面', '選んでほしい'])
    expect(showsPlay(boardOf(asked.deliveries, other))).toBe(true)
    // 行動した側は、選択が回った所より前へは戻れないので、そこの盤面が届く。
    expect(showsPlay(boardOf(asked.deliveries, acting))).toBe(true)
  })

  it('選択が相手に回って答えが返った後も、行動が確定するまで、相手の盤面は前へ戻らない（ADR-0081・ADR-0052）', () => {
    const { outcome, acting } = playingStrategy(ALTERNATING_DECKS, ALTERNATING_NAME)
    const other = otherOf(acting)
    const asked = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })
    const first = send(asked.rooms, other, { kind: '選ぶ', answer: 0 })
    // 相手が選んでいる間に持っていた盤面のログの行数。
    const heldWhileChoosing = Math.max(
      boardOf(asked.deliveries, other).log.length,
      boardOf(first.deliveries, other).log.length,
    )

    const returned = send(first.rooms, other, { kind: '選ぶ', answer: 0 })
    expect(choiceOf(returned.deliveries, acting)).toMatchObject({ answered: 0, mayCancel: false })
    const afterAnswer = boardOf(returned.deliveries, other).log.length
    expect(afterAnswer).toBeGreaterThanOrEqual(heldWhileChoosing)

    const done = send(returned.rooms, acting, { kind: '選ぶ', answer: 0 })
    expect(to(done.deliveries, other).map((message) => message.kind)).toEqual(['盤面'])
    expect(boardOf(done.deliveries, other).log.length).toBeGreaterThanOrEqual(afterAnswer)
  })

  it('選択が行動した人に戻った後は、続けて答えても「ひとつ戻る」でも、相手の盤面は前へ戻らない（ADR-0081・ADR-0052）', () => {
    const { outcome, acting } = playingStrategy(DISCARD_THEN_CHOOSING_DECKS, DISCARD_THEN_CHOOSING_NAME)
    const other = otherOf(acting)
    const first = send(outcome.rooms, other, { kind: '選ぶ', answer: 0 })
    const returned = send(first.rooms, other, { kind: '選ぶ', answer: 0 })
    expect(choiceOf(returned.deliveries, acting)).toMatchObject({ answered: 0, mayCancel: false })
    const received = boardOf(returned.deliveries, other)
    // 前提: 相手が捨てた後の盤面で、行動を始める前の盤面ではない。
    expect(received.zones[received.viewer].捨札).toHaveLength(2)

    const answered = send(returned.rooms, acting, { kind: '選ぶ', answer: 0 })
    expect(boardOf(answered.deliveries, other)).toEqual(received)

    const back = send(answered.rooms, acting, { kind: 'ひとつ戻る' })
    expect(boardOf(back.deliveries, other)).toEqual(received)
    expect(actionsOf(back.deliveries, other)).toEqual([])

    const again = send(back.rooms, other, entering(CODE))
    expect(boardOf(again.deliveries, other)).toEqual(received)
  })

  it('「ひとつ戻る」と「取り消す」では、同じ盤面がもう一度届く（ADR-0081）', () => {
    const { outcome, acting, before } = playingStrategy(DECKS, STRATEGY_NAME)
    const other = otherOf(acting)
    const second = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })

    const back = send(second.rooms, acting, { kind: 'ひとつ戻る' })
    expect(boardOf(back.deliveries, other)).toEqual(latestBoard(before.deliveries, other))

    const cancelled = send(back.rooms, acting, { kind: '取り消す' })
    expect(boardOf(cancelled.deliveries, other)).toEqual(latestBoard(before.deliveries, other))
  })

  it('選ばないほうが入り直すと、行動を始める前の盤面が届き、途中の盤面は届かない（ADR-0081）', () => {
    const { outcome, acting, before } = playingStrategy(DECKS, STRATEGY_NAME)
    const other = otherOf(acting)
    const second = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })

    const again = send(second.rooms, other, entering(CODE))

    expect(to(again.deliveries, other).map((message) => message.kind)).toEqual(['席についた', '盤面'])
    expect(boardOf(again.deliveries, other)).toEqual(latestBoard(before.deliveries, other))
    expect(actionsOf(again.deliveries, other)).toEqual([])
  })

  it('選ぶ人が入り直すと、その選択が起きている盤面と「選んでほしい」が届く（ADR-0081・#142）', () => {
    const { outcome, acting } = playingStrategy(DECKS, STRATEGY_NAME)

    const again = send(outcome.rooms, acting, entering(CODE))

    expect(to(again.deliveries, acting).map((message) => message.kind)).toEqual(['席についた', '盤面', '選んでほしい'])
    expect(boardOf(again.deliveries, acting)).toEqual(boardOf(outcome.deliveries, acting))
    expect(choiceOf(again.deliveries, acting)).toEqual(choiceOf(outcome.deliveries, acting))
  })

  /**
   * CPU が選んでいる間も、人の側には途中の盤面を送らない（ADR-0081）。止めるかどうかは戻せるかだけで
   * 決定し、誰が選んでいるかは参照しない。CPU は答えを戻さないが、CPU が選ぶ時だけ途中の盤面を送る
   * 分岐を追加すると、このテストが落ちる。
   *
   * CPU は部屋の中で、その選択が起きている盤面を直に使って答える（`cpuStep`）。CPU 宛てに送るものは
   * 落とすので、確認するのは人の側に届く盤面である。ログは積むだけなので、短くなれば前へ戻っている。
   */
  it('CPU が選んでいる間も、人には行動を始める前の盤面が届き、その後も前へ戻らない（ADR-0081）', () => {
    const received: ToClient[] = []
    let current = receive(emptyRooms(), 'あ', making('ひとり', 'CPU'), SETUP, ALTERNATING_DECKS, ALL_LINKED)
    for (let steps = 0; steps < 300; steps += 1) {
      received.push(...to(current.deliveries, 'あ'))
      let message: FromClient = { kind: '選ぶ', answer: 0 }
      if (!current.deliveries.some((delivery) => delivery.message.kind === '選んでほしい')) {
        const last = to(current.deliveries, 'あ').filter((each) => each.kind === '盤面').at(-1)
        if (last === undefined || last.perspective.result !== undefined) break
        const handId = cardInHand({ ...current, deliveries: [{ to: 'あ', message: last }] }, 'あ', ALTERNATING_NAME)
        const play = last.actions.find(
          (each) => each.kind === 'カードをプレイする' && each.declaration.card === handId,
        )
        message = play === undefined ? PASS : { kind: '行動する', action: play }
      }
      current = receive(current.rooms, 'あ', message, SETUP, ALTERNATING_DECKS, ALL_LINKED)
    }

    let logLength = 0
    for (const message of received) {
      if (message.kind !== '盤面') continue
      expect(message.perspective.log.length).toBeGreaterThanOrEqual(logLength)
      logLength = message.perspective.log.length
    }

    // 人が捨てる手札を最初に聞かれるのは、CPU がプレイして 1 つ目を選んだ直後である。その 3 つ前からが、
    // CPU が打つ前の盤面、CPU が選んでいる間の盤面、選択が人に回った盤面の順になる。
    let askedAfterCpu = 0
    received.forEach((message, index) => {
      if (message.kind !== '選んでほしい' || message.choice.purpose !== '捨てる手札') return
      if (message.choice.answered !== 0) return
      const [before, whileChoosing, passed] = received.slice(index - 3, index)
      if (before?.kind !== '盤面' || whileChoosing?.kind !== '盤面' || passed?.kind !== '盤面') {
        throw new Error('盤面が 3 つ続いて届いたはずだった')
      }
      askedAfterCpu += 1
      expect(whileChoosing.perspective).toEqual(before.perspective)
      expect(whileChoosing.actions).toEqual([])
      // 前提: 選択が人に回った盤面には、CPU のプレイが含まれる。
      expect(passed.perspective.log.length).toBeGreaterThan(whileChoosing.perspective.log.length)
    })
    expect(askedAfterCpu).toBeGreaterThan(0)
  })
})

/**
 * #134（ADR-0080）。自分の行動の途中で相手が選んでいる間だけ、選ばないほう（行動した人）の盤面に、相手が選んでいることを
 * 含める。画面は、それで「考え中」を表示する。相手が自分の行動の途中で選んでいる時は、優先権から待っていると分かるので
 * 含めない。含めると、相手が選び始めたことと、選びかけて取り消したことが分かってしまう。選択の中身は含めない（#95）。
 */
describe('相手が選んでいることの知らせ', () => {
  const otherOf = (participant: ParticipantId): ParticipantId => (participant === 'あ' ? 'い' : 'あ')
  const boardMessageOf = (deliveries: readonly Delivery[], participant: ParticipantId) =>
    to(deliveries, participant).find((message) => message.kind === '盤面')
  const expectNeither = (deliveries: readonly Delivery[]): void => {
    expect(boardMessageOf(deliveries, 'あ')).not.toHaveProperty('opponentChoosing')
    expect(boardMessageOf(deliveries, 'い')).not.toHaveProperty('opponentChoosing')
  }

  it('相手が自分の行動の途中で選び始めても、どちらの盤面にも含まれない', () => {
    const { outcome, acting } = planning()

    expect(boardMessageOf(outcome.deliveries, otherOf(acting))).toBeDefined()
    expectNeither(outcome.deliveries)
  })

  it('相手が自分の行動の途中で、答えを追加しても・戻しても・選び終えても・取り消しても、どちらの盤面にも含まれない', () => {
    const { outcome, acting } = choosingTwice()

    const answered = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })
    const back = send(answered.rooms, acting, { kind: 'ひとつ戻る' })
    const cancelled = send(outcome.rooms, acting, { kind: '取り消す' })
    const done = send(answered.rooms, acting, { kind: '選ぶ', answer: 0 })

    for (const each of [answered, back, cancelled, done]) {
      expect(boardMessageOf(each.deliveries, otherOf(acting))).toBeDefined()
      expectNeither(each.deliveries)
    }
  })

  it('相手が自分の行動の途中で選び終えた時と取り消した時とで、選ばないほうに届くメッセージのプロパティが同じ', () => {
    const { outcome, acting } = planning()
    const other = otherOf(acting)

    const done = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })
    const cancelled = send(outcome.rooms, acting, { kind: '取り消す' })

    const keys = (deliveries: readonly Delivery[]) => to(deliveries, other).map((message) => Object.keys(message).sort())
    expect(keys(done.deliveries)).toEqual(keys(cancelled.deliveries))
  })

  it('自分の行動の途中で相手が選び始めると、行動した人の盤面にだけ含まれ、選ぶ人の盤面には含まれない', () => {
    const { outcome, acting } = playingStrategy(ALTERNATING_DECKS, ALTERNATING_NAME)
    const other = otherOf(acting)

    const asked = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })

    expect(boardMessageOf(asked.deliveries, acting)).toMatchObject({ opponentChoosing: true })
    expect(boardMessageOf(asked.deliveries, other)).not.toHaveProperty('opponentChoosing')
  })

  it('自分の行動の途中で相手が選んでいる間は、相手が答えを追加しても戻しても含まれ続け、選び終えると含まれなくなる', () => {
    const { outcome, acting } = playingStrategy(DISCARD_THEN_CHOOSING_DECKS, DISCARD_THEN_CHOOSING_NAME)
    const other = otherOf(acting)
    expect(boardMessageOf(outcome.deliveries, acting)).toMatchObject({ opponentChoosing: true })

    const first = send(outcome.rooms, other, { kind: '選ぶ', answer: 0 })
    const back = send(first.rooms, other, { kind: 'ひとつ戻る' })
    const again = send(back.rooms, other, { kind: '選ぶ', answer: 0 })
    const returned = send(again.rooms, other, { kind: '選ぶ', answer: 0 })

    expect(boardMessageOf(first.deliveries, acting)).toMatchObject({ opponentChoosing: true })
    expect(boardMessageOf(back.deliveries, acting)).toMatchObject({ opponentChoosing: true })
    // 選択が行動した人に戻ると、行動した人が選ぶので、どちらにも含まれない。
    expect(choiceOf(returned.deliveries, acting)).toBeDefined()
    expectNeither(returned.deliveries)
  })

  it('選ばないほうには、選択の中身を含まない盤面だけが届く', () => {
    const { outcome, acting } = playingStrategy(ALTERNATING_DECKS, ALTERNATING_NAME)
    const other = otherOf(acting)

    const asked = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })
    const first = send(asked.rooms, other, { kind: '選ぶ', answer: 0 })

    for (const each of [asked, first]) {
      expect(to(each.deliveries, acting).map((message) => message.kind)).toEqual(['盤面'])
      const sent = JSON.stringify(to(each.deliveries, acting))
      // 候補の並びも、選ぶ目的も、選ぶ人に届いた選択も、選ばないほうへは届かない。
      expect(sent).not.toContain('candidates')
      expect(sent).not.toContain(JSON.stringify(choiceOf(each.deliveries, other)))
    }
  })

  it('自分の行動の途中で相手が選んでいる時、行動した人が入り直すと含まれ、選ぶ人が入り直すと含まれない', () => {
    const { outcome, acting } = playingStrategy(ALTERNATING_DECKS, ALTERNATING_NAME)
    const other = otherOf(acting)
    const asked = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })

    expect(boardMessageOf(send(asked.rooms, acting, entering(CODE)).deliveries, acting)).toMatchObject({ opponentChoosing: true })
    expect(boardMessageOf(send(asked.rooms, other, entering(CODE)).deliveries, other)).not.toHaveProperty('opponentChoosing')
  })

  it('相手が自分の行動の途中で選んでいる時は、どちらが入り直しても含まれない', () => {
    const { outcome, acting } = planning()

    expect(boardMessageOf(send(outcome.rooms, otherOf(acting), entering(CODE)).deliveries, otherOf(acting))).not.toHaveProperty('opponentChoosing')
    expect(boardMessageOf(send(outcome.rooms, acting, entering(CODE)).deliveries, acting)).not.toHaveProperty('opponentChoosing')
  })

  it('選んでいない時の盤面には含まれない', () => {
    expectNeither(readyToAct(passUntil(started(), 'メインフェイズ')).deliveries)
  })
})

/**
 * ADR-0052。1 つの行動の途中で選ぶ人が入れ替わる時、行動していない側は自分が続けて答えた分の中だけ
 * 戻れる。行動した側は、行動していない側が答えた後は、それより前へ戻れない。サーバはエンジンの
 * 判定（`answered`・`mayCancel`・`mayGoBack`）を尋ねて従う。
 */
describe('選ぶ人が入れ替わる行動の戻る・取り消す', () => {
  /** 行動した側が 1 つ答え、相手が捨てる手札を聞かれているところ。 */
  function opponentAsked(): {
    readonly rooms: Rooms
    readonly acting: ParticipantId
    readonly other: ParticipantId
    readonly outcome: RoomOutcome
  } {
    const { outcome, acting } = playingStrategy(ALTERNATING_DECKS, ALTERNATING_NAME)
    const other = acting === 'あ' ? 'い' : 'あ'
    const answered = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })
    return { rooms: answered.rooms, acting, other, outcome: answered }
  }

  it('行動した側が最初に選ぶ時は取り消せ、相手に替わると 0 から数え直して取り消せなくなる', () => {
    const { outcome, acting } = playingStrategy(ALTERNATING_DECKS, ALTERNATING_NAME)
    expect(choiceOf(outcome.deliveries, acting)).toMatchObject({ answered: 0, mayCancel: true })

    const { outcome: asked, other } = opponentAsked()

    expect(choiceOf(asked.deliveries, other)).toMatchObject({
      purpose: '捨てる手札',
      answered: 0,
      mayCancel: false,
      series: { nth: 1, of: 2 },
    })
  })

  it('相手がまだ答えていない時は、相手からの「戻る」「取り消す」はどちらも断られる', () => {
    const { rooms, other } = opponentAsked()

    for (const kind of ['取り消す', 'ひとつ戻る'] as const) {
      const refused = send(rooms, other, { kind })
      expect(to(refused.deliveries, other)).toEqual([{ kind: '行えなかった', reason: '戻せる答えが無い' }])
    }
  })

  it('相手が選んでいる間、行動した側は答えも戻る操作もできない', () => {
    const { rooms, acting } = opponentAsked()

    const refused = send(rooms, acting, { kind: '取り消す' })

    expect(to(refused.deliveries, acting)).toEqual([{ kind: '行えなかった', reason: '選ぶ人ではない' }])
  })

  // ストラテジーを支配者がプレイした行動の中でも、相手は自分が続けて答えた分を戻せる（ADR-0052）。
  it('相手が 1 枚目を答えた後、「ひとつ戻る」で 1 枚目を戻せる。取り消しは断られる', () => {
    const { rooms, other } = opponentAsked()
    const asked = choiceOf(opponentAsked().outcome.deliveries, other)
    const first = send(rooms, other, { kind: '選ぶ', answer: 0 })
    expect(choiceOf(first.deliveries, other)).toMatchObject({ answered: 1, mayGoBack: true, mayCancel: false })

    const refused = send(first.rooms, other, { kind: '取り消す' })
    expect(to(refused.deliveries, other)).toEqual([{ kind: '行えなかった', reason: '戻せる答えが無い' }])

    const back = send(first.rooms, other, { kind: 'ひとつ戻る' })
    expect(choiceOf(back.deliveries, other)).toEqual(asked)
  })

  it('相手が答えた後、行動した側が選ぶ番になると、「戻る」「取り消す」は断られる', () => {
    const { rooms, acting, other } = opponentAsked()
    const first = send(rooms, other, { kind: '選ぶ', answer: 0 })
    const second = send(first.rooms, other, { kind: '選ぶ', answer: 0 })
    expect(choiceOf(second.deliveries, acting)).toMatchObject({ answered: 0, mayCancel: false })

    for (const kind of ['取り消す', 'ひとつ戻る'] as const) {
      const refused = send(second.rooms, acting, { kind })
      expect(to(refused.deliveries, acting)).toEqual([{ kind: '行えなかった', reason: '相手が答えたので戻れない' }])
    }
  })

  it('相手の答えの後でも、行動した側は自分の最後の答えまで進めて終えられる', () => {
    const { rooms, acting, other } = opponentAsked()
    const first = send(rooms, other, { kind: '選ぶ', answer: 0 })
    const second = send(first.rooms, other, { kind: '選ぶ', answer: 0 })

    const done = send(second.rooms, acting, { kind: '選ぶ', answer: 0 })

    expect(to(done.deliveries, acting).map((message) => message.kind)).toEqual(['盤面'])
  })

  // 相手の答えの後に、行動した側が自分の続けた分の中で戻れる。取り消しは断られる。
  it('相手が答えた後でも、行動した側は自分の続けた分の中なら「ひとつ戻る」で戻れる', () => {
    const { outcome, acting } = playingStrategy(DISCARD_THEN_CHOOSING_DECKS, DISCARD_THEN_CHOOSING_NAME)
    const other = acting === 'あ' ? 'い' : 'あ'
    const first = send(outcome.rooms, other, { kind: '選ぶ', answer: 0 })
    const second = send(first.rooms, other, { kind: '選ぶ', answer: 0 })
    const asked = choiceOf(second.deliveries, acting)
    expect(asked).toMatchObject({ answered: 0, mayCancel: false })

    const answered = send(second.rooms, acting, { kind: '選ぶ', answer: 0 })
    expect(choiceOf(answered.deliveries, acting)).toMatchObject({ answered: 1, mayCancel: false, mayGoBack: true })

    const refused = send(answered.rooms, acting, { kind: '取り消す' })
    expect(to(refused.deliveries, acting)).toEqual([{ kind: '行えなかった', reason: '相手が答えたので戻れない' }])

    const back = send(answered.rooms, acting, { kind: 'ひとつ戻る' })
    expect(choiceOf(back.deliveries, acting)).toEqual(asked)

    // 自分の続けた分より前（相手の答え）へは戻れない。
    const refusedAgain = send(back.rooms, acting, { kind: 'ひとつ戻る' })
    expect(to(refusedAgain.deliveries, acting)).toEqual([{ kind: '行えなかった', reason: '相手が答えたので戻れない' }])
  })

  // 記録は、打った手と、そこまでの答えの並びである（ADR-0018）。相手の答えも、選んだ順に並ぶ。
  it('相手に 2 枚捨てさせた行動の記録には、相手の答えが 2 つ並ぶ', () => {
    const { rooms, acting, other } = opponentAsked()
    const first = send(rooms, other, { kind: '選ぶ', answer: 1 })
    const second = send(first.rooms, other, { kind: '選ぶ', answer: 0 })

    const done = send(second.rooms, acting, { kind: '選ぶ', answer: 0 })

    const played = done.records.filter((record) => record.kind === '打たれた')
    expect(played).toHaveLength(1)
    // 行動した側の 1 つ目、相手の 2 つ、行動した側の最後の 1 つ。
    expect(played[0]?.answers).toEqual([0, 1, 0, 0])
  })

  // プレイの後は相手が先に優先権を持つ。相手が放棄し、続けて行動した側が放棄すると、バンクの能力が
  // 解決される。解決するのは行動した側の放棄なので、そこで選ぶ相手は行動していない側である。
  it('相手が続けて答えている最中に「ひとつ戻る」を押すと、その直前の答えだけが戻る', () => {
    const { outcome, acting } = playingStrategy(WITTY_DECKS, WITTY_NAME)
    const other = acting === 'あ' ? 'い' : 'あ'
    const passedByOther = send(outcome.rooms, other, PASS)
    const resolving = send(passedByOther.rooms, acting, PASS)
    expect(choiceOf(resolving.deliveries, other)).toMatchObject({
      purpose: '捨てる手札',
      answered: 0,
      mayCancel: false,
      series: { nth: 1, of: 2 },
    })

    const answered = send(resolving.rooms, other, { kind: '選ぶ', answer: 1 })
    expect(choiceOf(answered.deliveries, other)).toMatchObject({ answered: 1, series: { nth: 2, of: 2 } })

    const back = send(answered.rooms, other, { kind: 'ひとつ戻る' })
    expect(choiceOf(back.deliveries, other)).toEqual(choiceOf(resolving.deliveries, other))

    // 戻る答えが無くなれば、相手は行動ごとの取り消しもできない。
    const refused = send(back.rooms, other, { kind: 'ひとつ戻る' })
    expect(to(refused.deliveries, other)).toEqual([{ kind: '行えなかった', reason: '戻せる答えが無い' }])
  })
})

/**
 * #175。打つ前に合言葉を決めておかなくても、部屋を作れば入れる。
 *
 * 合言葉を決めるのはサーバである。ロビーに並んだものから選んで入るので、相手と申し合わせて
 * おく必要が無い。
 */
describe('部屋を作る', () => {
  const MAKE = making('てすとのへや', '人間')

  it('サーバが決めた合言葉の部屋に入って、相手を待つ', () => {
    const outcome = send(emptyRooms(), 'あ', MAKE)

    expect(outcome.deliveries).toEqual([{ to: 'あ', message: { kind: '相手を待っている', room: SETUP.code } }])
    expect([...outcome.rooms.keys()]).toEqual([SETUP.code])
  })

  it('付けた名前がロビーに出る', () => {
    const outcome = send(emptyRooms(), 'あ', MAKE)

    expect(lobbyOf(outcome.rooms)).toEqual([
      {
        code: SETUP.code,
        name: 'てすとのへや',
        status: '相手を待っている',
        cpu: false,
        occupants: ['あ'],
        rules: UNRESTRICTED,
      },
    ])
  })

  it('名前を付けなければ、合言葉が名前になる', () => {
    const outcome = send(emptyRooms(), 'あ', { ...MAKE, name: '   ' })

    expect(lobbyOf(outcome.rooms)[0]?.name).toBe(SETUP.code)
  })

  /** 合言葉は部屋を引く鍵なので、重なると先にある部屋を上書きしてしまう。 */
  it('合言葉が使われていたら、別のものになる', () => {
    const first = send(emptyRooms(), 'あ', MAKE)

    const second = send(first.rooms, 'い', MAKE)

    expect([...second.rooms.keys()]).toHaveLength(2)
    expect(to(second.deliveries, 'い')).toEqual([{ kind: '相手を待っている', room: `${SETUP.code}-2` }])
  })

  it('作った部屋に、ロビーから入って始められる', () => {
    const opened = send(emptyRooms(), 'あ', MAKE)

    const joined = send(opened.rooms, 'い', entering(SETUP.code))

    expect([seatOf(joined.deliveries, 'あ'), seatOf(joined.deliveries, 'い')].sort()).toEqual(['先攻', '後攻'])
  })

  it('打っている途中なら作れない', () => {
    const outcome = send(started().rooms, 'あ', MAKE)

    expect(to(outcome.deliveries, 'あ')).toEqual([{ kind: '行えなかった', reason: 'ほかの部屋にいる' }])
  })
})

/**
 * #175。CPU と対戦する。
 *
 * CPU は繋がっていないだけの参加者で、部屋から見れば人と変わらない（`cpu.ts`）。進め方も
 * 人と同じ道筋を通る。
 */
describe('CPU と対戦する', () => {
  const AGAINST_CPU = making('ひとり', 'CPU')

  it('作った時点で始まっている', () => {
    const outcome = send(emptyRooms(), 'あ', AGAINST_CPU)

    expect(seatOf(outcome.deliveries, 'あ')).toMatch(/先攻|後攻/)
    expect(boardOf(outcome.deliveries, 'あ').viewer).toBe(seatOf(outcome.deliveries, 'あ'))
  })

  /** 繋がっていない相手に送っても届く先が無い（`serve.ts`）ので、送るものから落とす。 */
  it('CPU 宛のメッセージは残らない', () => {
    const outcome = send(emptyRooms(), 'あ', AGAINST_CPU)

    expect(outcome.deliveries.map((delivery) => delivery.to)).toEqual(['あ', 'あ'])
  })

  it('ロビーには CPU がいる部屋として出る', () => {
    const outcome = send(emptyRooms(), 'あ', AGAINST_CPU)

    expect(lobbyOf(outcome.rooms)).toEqual([
      { code: SETUP.code, name: 'ひとり', status: '対戦中', cpu: true, occupants: ['あ'], rules: UNRESTRICTED },
    ])
  })

  /** 席が空いているように見えても、そこには CPU が座っている。 */
  it('CPU がいる部屋には入れない', () => {
    const opened = send(emptyRooms(), 'あ', AGAINST_CPU)

    const outsider = send(opened.rooms, 'い', entering(SETUP.code))

    expect(to(outsider.deliveries, 'い')).toEqual([{ kind: '行えなかった', reason: '部屋がいっぱい' }])
  })

  /**
   * 人が打ち終わったら、CPU の番が終わって人に優先権が戻るところまで進む。人は待たされない。
   *
   * 見るのは最後に届いた盤面である。CPU が打つたびに盤面が届く（`withCpu`）ので、途中のものは
   * まだ CPU の番でありうる。
   */
  it('打ち終わると、いつも人に優先権が戻っている', () => {
    let current = send(emptyRooms(), 'あ', AGAINST_CPU)
    const seat = seatOf(current.deliveries, 'あ')
    let cpuActed = false

    for (let steps = 0; steps < 30; steps += 1) {
      const board = latestBoard(current.deliveries, 'あ')
      if (board.result !== undefined) break

      expect(board.turn.priority).toBe(seat)
      cpuActed ||= board.log.some(({ event }) => event.kind === '行動した' && event.player !== seat)
      current = answerAll(send(current.rooms, 'あ', PASS))
    }

    expect(cpuActed).toBe(true)
  })

  /**
   * #366。部屋で打たせる CPU は、場面ごとに手へ点数を付けて選ぶ（ADR-0060 の段階 2）。人が放棄を
   * 続けても、CPU が打ち続けて対戦が決着する。
   */
  it('人が放棄を続けても、CPU との対戦が決着まで進む', () => {
    let current = send(emptyRooms(), 'あ', AGAINST_CPU)

    for (let steps = 0; steps < 2000; steps += 1) {
      if (latestBoard(current.deliveries, 'あ').result !== undefined) break
      current = answerAll(send(current.rooms, 'あ', PASS))
    }

    expect(latestBoard(current.deliveries, 'あ').result).toBeDefined()
  })

  /**
   * ADR-0052。相手が CPU の時は、CPU が自分で答えて対戦が進む。N 枚の時も、人が答えるのと同じ道筋を通る。
   * 人がプレイしても、CPU が先にプレイして人に聞いても、どちらでも止まらずに優先権が人に戻る。
   */
  it('相手に捨てさせる選択を、CPU が自分で答えて進む', () => {
    // CPU の手札が 3 枚以上ある間に、人がストラテジーをプレイできる配りになるシードを探す。レベル 0 の
    // ユニットばかりの CPU は、手札をすぐ出し切る。
    for (let seed = 1; seed <= 40; seed += 1) {
      let current = receive(emptyRooms(), 'あ', AGAINST_CPU, { ...SETUP, seed }, ALTERNATING_DECKS, ALL_LINKED)
      const seat = seatOf(current.deliveries, 'あ')
      const cpuSeat = seat === '先攻' ? '後攻' : '先攻'

      for (let steps = 0; steps < 40; steps += 1) {
        const lastBoard = to(current.deliveries, 'あ').filter((message) => message.kind === '盤面').at(-1)
        if (lastBoard === undefined || lastBoard.perspective.result !== undefined) break

        const handId = cardInHand(current, 'あ', ALTERNATING_NAME)
        const play = lastBoard.actions.find(
          (action) => action.kind === 'カードをプレイする' && action.declaration.card === handId,
        )
        // CPU の手札が 3 枚以上あって初めて、2 枚を選んで捨てる選択になる（足りなければ聞かずに捨てる）。
        if (play !== undefined && lastBoard.perspective.zones[cpuSeat].手札.length >= 3) {
          const played = send(current.rooms, 'あ', { kind: '行動する', action: play })
          // 人が最初の選択に答えると、CPU が 2 枚を選んで捨て、人の最後の選択まで進む。
          const answered = send(played.rooms, 'あ', { kind: '選ぶ', answer: 0 })
          expect(choiceOf(answered.deliveries, 'あ')).toMatchObject({ purpose: '効果の対象', answered: 0, mayCancel: false })
          const done = send(answered.rooms, 'あ', { kind: '選ぶ', answer: 0 })
          expect(latestBoard(done.deliveries, 'あ').zones[cpuSeat].捨札.length).toBeGreaterThanOrEqual(2)
          expect(latestBoard(done.deliveries, 'あ').turn.priority).toBe(seat)
          return
        }
        if (!lastBoard.actions.some((action) => action.kind === '優先権を放棄する')) break

        current = answerAll(send(current.rooms, 'あ', PASS))
      }
    }
    throw new Error('ストラテジーをプレイできるところに届かなかった')
  })

  /**
   * 1 人で始めた対戦を、終わるまで投げ出せないと、ロビーに戻れなくなる。人が相手の時と違って
   * 消えて困る対戦が無い（`canLeave`）。
   */
  it('打っている途中でも出られて、部屋ごと無くなる', () => {
    const opened = send(emptyRooms(), 'あ', AGAINST_CPU)

    const left = send(opened.rooms, 'あ', { kind: 'ロビーに戻る' })

    expect([...left.rooms.keys()]).toEqual([])
  })
})

/**
 * ADR-0021、#195。CPU の席のデッキは、部屋を作る人が決める。
 *
 * ここで使う `DECKS` は自分のデッキを持たない立て方（既製デッキから引く）である。自分のデッキを
 * 持てる立て方は、置き場を通す `serve.test.ts` で確かめている。
 */
describe('CPU の席のデッキ', () => {
  function cpuBrought(outcome: RoomOutcome): readonly string[] | undefined {
    const record = outcome.records.find((each) => each.kind === '始まった')
    if (record?.kind !== '始まった') return undefined

    return record.decks[1]
  }

  it('選ばなければ、既定（既製デッキの先頭）で CPU が座る', () => {
    const outcome = send(emptyRooms(), 'あ', making('', 'CPU'))

    expect(cpuBrought(outcome)).toEqual(deckKeys(CARDS))
  })

  it('選んだデッキで CPU が座る。人の席のデッキには影響しない', () => {
    const outcome = send(emptyRooms(), 'あ', making('', 'CPU', { deck: '既製1', cpuDeck: '既製2' }))

    expect(cpuBrought(outcome)).toEqual([...deckKeys(CARDS)].reverse())
    const record = outcome.records.find((each) => each.kind === '始まった')
    expect(record?.kind === '始まった' && record.decks[0]).toEqual(deckKeys(CARDS))
  })

  it('引けないデッキを選ぶと、CPU のデッキだと分かる理由で断られ、部屋は作られない', () => {
    const outcome = send(emptyRooms(), 'あ', making('', 'CPU', { cpuDeck: 'ない' }))

    expect(to(outcome.deliveries, 'あ')).toEqual([{ kind: '行えなかった', reason: 'CPU のデッキが見つかりません' }])
    expect([...outcome.rooms.keys()]).toEqual([])
  })

  it('部屋のルールを満たさない CPU のデッキは、人の席と同じ理由付きで断られる', () => {
    const short = deckSourceFrom({
      pool: CARDS,
      presets: [
        { id: '既製1', name: 'ひとつめ', cards: deckKeys(CARDS) },
        { id: '短い', name: 'みじかい', cards: deckKeys(CARDS).slice(0, 2) },
      ],
      restrictions: [],
    })

    const outcome = receive(emptyRooms(), 'あ', making('', 'CPU', { cpuDeck: '短い' }), SETUP, short, ALL_LINKED)

    // 総合ルール 第3部 第1章 3-1（ADR-0006）
    expect(to(outcome.deliveries, 'あ')).toEqual([
      { kind: '行えなかった', reason: 'CPU のデッキがこの部屋のルールを満たしていません: 60 枚に 58 枚足りません' },
    ])
    expect([...outcome.rooms.keys()]).toEqual([])
  })

  it('相手が人なら、CPU のデッキは読まれない', () => {
    const outcome = send(emptyRooms(), 'あ', making('', '人間', { cpuDeck: 'ない' }))

    expect(to(outcome.deliveries, 'あ')).toMatchObject([{ kind: '相手を待っている' }])
  })
})

/** #175。部屋を出てロビーに戻る。 */
describe('ロビーに戻る', () => {
  it('相手を待っているだけなら、出られる', () => {
    const waiting = send(emptyRooms(), 'あ', making('', '人間'))

    const left = send(waiting.rooms, 'あ', { kind: 'ロビーに戻る' })

    expect([...left.rooms.keys()]).toEqual([])
    expect(left.deliveries).toEqual([])
  })

  it('決着した部屋からも、出られる', () => {
    const left = send(ended().rooms, 'あ', { kind: 'ロビーに戻る' })

    expect(lobbyOf(left.rooms)).toEqual([
      { code: CODE, name: CODE, status: '終わった', cpu: false, occupants: ['い'], rules: UNRESTRICTED },
    ])
  })

  /** 投げ出す口はまだ無い（#92）。合言葉の打ち間違いと同じく、対戦が消えてはならない。 */
  it('打っている途中は、出られない', () => {
    const outcome = send(started().rooms, 'あ', { kind: 'ロビーに戻る' })

    expect(to(outcome.deliveries, 'あ')).toEqual([{ kind: '行えなかった', reason: '打っている途中の部屋' }])
  })

  /**
   * #175。相手が画面を閉じるとその席には誰も戻ってこない（名乗りは画面が覚えているもので、
   * 閉じれば消える、ADR-0009）。残された側が永久に待たされてはならない。
   */
  it('相手が繋がっていないなら、打っている途中でも出られる', () => {
    const alone: ReadonlySet<ParticipantId> = new Set(['あ'])

    const left = send(started().rooms, 'あ', { kind: 'ロビーに戻る' }, alone)

    expect(to(left.deliveries, 'あ')).toEqual([])
  })

  /**
   * #175。投げ出された対戦はもう続けられない。 席は 2 つで、抜けた席に座り直す人はいない
   * （`enter` が断る）。残しておくと、動かない対戦がロビーに「対戦中」として残る。
   */
  it('打っている途中で出られた部屋は、そのまま無くなる', () => {
    const left = send(started().rooms, 'あ', { kind: 'ロビーに戻る' }, new Set(['あ']))

    expect([...left.rooms.keys()]).toEqual([])
    expect(lobbyOf(left.rooms)).toEqual([])
  })

  /** 終わった対戦の部屋は残す。残ったほうが入り直せば、終わった盤面を見られる（ADR-0009）。 */
  it('決着した部屋は、片方が出ても残る', () => {
    const left = send(ended().rooms, 'あ', { kind: 'ロビーに戻る' })

    expect(left.rooms.get(CODE)?.participants).toEqual(['い'])
  })

  /** 回線が切れただけなら相手は戻ってくる（ADR-0016）。繋がっている限り、投げ出す口は開かない。 */
  it('相手が繋がっているなら、やはり出られない', () => {
    const outcome = send(started().rooms, 'あ', { kind: 'ロビーに戻る' }, new Set(['あ', 'い']))

    expect(to(outcome.deliveries, 'あ')).toEqual([{ kind: '行えなかった', reason: '打っている途中の部屋' }])
  })

  /**
   * #175。閉じていた側が後から戻ってくることはある。戻る先はもう無い。 投げ出された時点で
   * その対戦は続けられなくなっており、部屋ごと消えている。
   */
  it('出ていかれた後に戻っても、その対戦はもう無い', () => {
    const left = send(started().rooms, 'あ', { kind: 'ロビーに戻る' }, new Set(['あ']))

    expect(roomOf(left.rooms, 'い')).toBeUndefined()
  })

  /** 決着した部屋に残っている人からは、出ていった相手が席の相手として分かる（`serve.ts` が使う）。 */
  it('決着した部屋では、出ていった相手も席の相手として分かる', () => {
    const left = send(ended().rooms, 'あ', { kind: 'ロビーに戻る' })

    const room = left.rooms.get(CODE)
    if (room === undefined) throw new Error('部屋があるはずだった')
    expect(partnerOf(room, 'い')).toBe('あ')
    expect(room.participants).toEqual(['い'])
  })

  /** 出ていった人は、その席に戻れない。残っている人の対戦を、後から上書きさせない。 */
  it('決着した部屋を出ていった人は、その部屋に戻れない', () => {
    const left = send(ended().rooms, 'あ', { kind: 'ロビーに戻る' })

    const back = send(left.rooms, 'あ', entering(CODE))

    expect(to(back.deliveries, 'あ')).toEqual([{ kind: '行えなかった', reason: '対戦が終わっている部屋' }])
  })

  it('どこにもいないなら、何も起きない', () => {
    const outcome = send(emptyRooms(), 'あ', { kind: 'ロビーに戻る' })

    expect(outcome.deliveries).toEqual([])
  })
})

/** #175。ロビーには、いま開いている部屋が並ぶ。 */
describe('ロビー', () => {
  it('何も無ければ空', () => {
    expect(lobbyOf(emptyRooms())).toEqual([])
  })

  it('始まった部屋は対戦中になる', () => {
    expect(lobbyOf(started().rooms)).toEqual([
      { code: CODE, name: CODE, status: '対戦中', cpu: false, occupants: ['あ', 'い'], rules: UNRESTRICTED },
    ])
  })

  it('決着した部屋は終わったになる', () => {
    expect(lobbyOf(ended().rooms)).toEqual([
      { code: CODE, name: CODE, status: '終わった', cpu: false, occupants: ['あ', 'い'], rules: UNRESTRICTED },
    ])
  })

  /**
   * ADR-0020。部屋は名前を持たない。 預かっているのは置き場で、引き方を渡してもらう。
   * 渡されなければ、識別子がそのまま名前になる（手元で立てたときの形）。
   */
  it('そこにいる人の表示名が並ぶ', () => {
    const names = (participant: ParticipantId): string => (participant === 'あ' ? 'かずお' : 'あいて')

    expect(lobbyOf(started().rooms, names)[0]?.occupants).toEqual(['かずお', 'あいて'])
  })

  /** CPU に表示名は無い。座っているかどうかは `cpu` が持っている。 */
  it('CPU は並ばない', () => {
    const opened = send(emptyRooms(), 'あ', making('ひとり', 'CPU'))

    expect(lobbyOf(opened.rooms)[0]).toMatchObject({ cpu: true, occupants: ['あ'], rules: UNRESTRICTED })
  })
})

/** ADR-0020。誰と打っているかは、席についた時に届く。 */
describe('相手が誰か', () => {
  const names = (participant: ParticipantId): string => (participant === 'あ' ? 'かずお' : 'あいて')

  /** 2 人ぶんで別のものになる。 それぞれの相手はもう一方である。 */
  it('人が相手なら、その表示名が届く', () => {
    const outcome = receive(
      receive(emptyRooms(), 'あ', entering(CODE), SETUP, DECKS, ALL_LINKED).rooms,
      'い',
      entering(CODE),
      SETUP,
      DECKS,
      ALL_LINKED,
      names,
    )

    const seatedOf = (participant: ParticipantId): ToClient | undefined =>
      to(outcome.deliveries, participant).find((message) => message.kind === '席についた')

    expect(seatedOf('あ')).toMatchObject({ opponent: { kind: '人間', name: 'あいて' } })
    expect(seatedOf('い')).toMatchObject({ opponent: { kind: '人間', name: 'かずお' } })
  })

  /** 対戦画面のプレイヤーの枠に出す（ADR-0027）。相手とは別に、受け取った人自身の名前が届く。 */
  it('自分の表示名も届く', () => {
    const outcome = receive(
      receive(emptyRooms(), 'あ', entering(CODE), SETUP, DECKS, ALL_LINKED).rooms,
      'い',
      entering(CODE),
      SETUP,
      DECKS,
      ALL_LINKED,
      names,
    )

    const seatedOf = (participant: ParticipantId): ToClient | undefined =>
      to(outcome.deliveries, participant).find((message) => message.kind === '席についた')

    expect(seatedOf('あ')).toMatchObject({ own: 'かずお' })
    expect(seatedOf('い')).toMatchObject({ own: 'あいて' })
  })

  it('CPU が相手なら、名前は付かない', () => {
    const against: FromClient = making('ひとり', 'CPU')
    const outcome = receive(emptyRooms(), 'あ', against, SETUP, DECKS, ALL_LINKED, names)

    expect(to(outcome.deliveries, 'あ').find((message) => message.kind === '席についた')).toMatchObject({
      opponent: { kind: 'CPU' },
    })
  })

  /** 入り直した時にも届く（ADR-0016、`rejoin`）。その時のいまの名前で届く。 */
  it('入り直しても、相手の表示名が届く', () => {
    const outcome = receive(started().rooms, 'あ', entering(CODE), SETUP, DECKS, ALL_LINKED, names)

    expect(to(outcome.deliveries, 'あ').find((message) => message.kind === '席についた')).toMatchObject({
      opponent: { kind: '人間', name: 'あいて' },
    })
  })

  /**
   * `rejoin`（`room.ts`）は `own` を `start` とは別に組み立てているので、
   * 入り直しの経路にも同じテストが要る。
   */
  it('入り直しても、自分の表示名が届く', () => {
    const outcome = receive(started().rooms, 'あ', entering(CODE), SETUP, DECKS, ALL_LINKED, names)

    expect(to(outcome.deliveries, 'あ').find((message) => message.kind === '席についた')).toMatchObject({
      own: 'かずお',
    })
  })
})

/** ADR-0021。どのデッキで座るかは、座る人が決める。 */
describe('持ち込むデッキを選ぶ', () => {
  /** 記録は席の順に並ぶ（`prepareDuel` の先攻・後攻の順ではない）ので、入った順で引ける。 */
  function broughtDecks(outcome: RoomOutcome): readonly (readonly string[])[] {
    const record = outcome.records.find((each) => each.kind === '始まった')
    if (record?.kind !== '始まった') throw new Error('始まった記録があるはずだった')

    return record.decks
  }

  it('選んだ既製デッキで席に着く', () => {
    const first = send(emptyRooms(), 'あ', entering(CODE, '既製2'))

    const [brought] = broughtDecks(send(first.rooms, 'い', entering(CODE, '既製1')))

    expect(brought).toEqual([...deckKeys(CARDS)].reverse())
  })

  /** 60 枚を選び切るまで対戦できない入口にしない（ADR-0021）。 */
  it('選ばなければ、既定の既製デッキで席に着く', () => {
    const first = send(emptyRooms(), 'あ', entering(CODE))

    const [brought] = broughtDecks(send(first.rooms, 'い', entering(CODE)))

    expect(brought).toEqual(deckKeys(CARDS))
  })

  /** 2 人が別のデッキを持ち込める。どちらの席のものかは、記録の並びで分かる。 */
  it('2 人が別々のデッキで座れる', () => {
    const first = send(emptyRooms(), 'あ', entering(CODE, '既製1'))

    const brought = broughtDecks(send(first.rooms, 'い', entering(CODE, '既製2')))

    expect(brought[0]).not.toEqual(brought[1])
  })

  it('部屋を作る時にも選べる', () => {
    const opened = send(emptyRooms(), 'あ', making('ひとり', 'CPU', { deck: '既製2' }))

    expect(broughtDecks(opened)[0]).toEqual([...deckKeys(CARDS)].reverse())
  })

  /**
   * 相手を待っている間は選び直せる。繋ぎ直しでは上書きしない——入り直しに飛ぶのも同じ
   * メッセージで、そこに選んだものは入っていない（`FromClient` の `部屋に入る`）。
   */
  it('相手を待っている間に選び直せる', () => {
    const first = send(emptyRooms(), 'あ', entering(CODE, '既製1'))
    const again = send(first.rooms, 'あ', entering(CODE, '既製2'))
    const rejoined = send(again.rooms, 'あ', entering(CODE))

    const [brought] = broughtDecks(send(rejoined.rooms, 'い', entering(CODE)))

    expect(brought).toEqual([...deckKeys(CARDS)].reverse())
  })

  /** 画面が知らない識別子を送ってくることはありうる（棚が変わった後など、ADR-0013）。 */
  it('知らないデッキを選んだら、部屋に入れずに断られる', () => {
    const outcome = send(emptyRooms(), 'あ', entering(CODE, '知らないデッキ'))

    expect(to(outcome.deliveries, 'あ')).toEqual([{ kind: '行えなかった', reason: 'デッキが見つかりません' }])
    expect(outcome.rooms.size).toBe(0)
  })

  it('相手を待っている部屋に、知らないデッキを選んで入ろうとしても断られる', () => {
    const first = send(emptyRooms(), 'あ', entering(CODE))

    const outcome = send(first.rooms, 'い', entering(CODE, '知らないデッキ'))

    expect(to(outcome.deliveries, 'い')).toEqual([{ kind: '行えなかった', reason: 'デッキが見つかりません' }])
    expect(to(outcome.deliveries, 'あ')).toEqual([])
    expect(outcome.rooms.get(CODE)?.duel).toBeUndefined()
  })
})

/** ADR-0018・ADR-0021。記録に残した識別子から、同じ対戦を作り直す。 */
describe('記録から立て直す', () => {
  /** 置き場から読み出した形（`OpenDuel`）に直す。書くところは `store.ts` にある。 */
  function storedFrom(outcome: RoomOutcome): Extract<OpenDuel, { kind: '読めた' }>[] {
    const started = outcome.records.find((each) => each.kind === '始まった')
    if (started?.kind !== '始まった') throw new Error('始まった記録があるはずだった')

    return [{ ...started, kind: '読めた', steps: [] }]
  }

  it('記録が持っている識別子でデッキを組み直す', () => {
    const restored = restore(storedFrom(started()), DECKS)

    expect(restored.get(CODE)?.duel).toBeDefined()
  })

  /**
   * ADR-0005・ADR-0018・ADR-0042。途中のシャッフルの結果は記録に残らない。盤面が持つ乱数列の続きから
   * 取るので、行動を打ち直せば、同じ並びの山札になる。
   */
  it('途中でシャッフルした対戦も、記録を打ち直すと同じ山札の並びと乱数列の続きになる', () => {
    const record = started(SHUFFLING_DECKS).records.find((each) => each.kind === '始まった')
    if (record?.kind !== '始まった') throw new Error('始まった記録があるはずだった')
    const first = SHUFFLING_DECKS.from(record.decks[0])
    const second = SHUFFLING_DECKS.from(record.decks[1])
    if (first === undefined || second === undefined) throw new Error('デッキが引けるはずだった')
    const prepared = prepareDuel({ decks: [first.cards, second.cards], seed: record.seed })
    if (prepared.kind !== '準備完了') throw new Error('準備できるはずだった')

    // シャッフルのストラテジーをプレイするまで、放棄で進める。選択は最初の候補で答える。
    let state: DuelState = prepared.state
    const steps: { action: LegalAction; answers: ChoiceAnswer[] }[] = []
    let played = false
    for (let count = 0; count < 400 && !played; count += 1) {
      const actions = legalActions(state)
      const playing = actions.find((action) => {
        if (action.kind !== 'カードをプレイする') return false
        const hand = cardsIn(state, state.turn.priority, '手札')
        return hand.find((card) => card.id === action.declaration.card)?.card.name === SHUFFLING_NAME
      })
      const action = playing ?? actions.find((one) => one.kind === '優先権を放棄する')
      if (action === undefined) throw new Error('進められる手があるはずだった')

      const answers: ChoiceAnswer[] = []
      for (;;) {
        const progress = applyWithAnswers(state, action, answers)
        if (progress.kind === '進んだ') {
          state = progress.state
          break
        }
        answers.push(0)
      }
      steps.push({ action, answers })
      played = playing !== undefined
    }
    expect(played).toBe(true)

    const restored = restore([{ ...record, kind: '読めた', steps }], SHUFFLING_DECKS).get(record.code)?.duel?.state

    expect(restored).toBeDefined()
    for (const player of ['先攻', '後攻'] as const) {
      expect(cardsIn(restored as DuelState, player, '山札').map((card) => card.id)).toEqual(
        cardsIn(state, player, '山札').map((card) => card.id),
      )
    }
    expect(restored?.random).toEqual(state.random)
    // シャッフルが実際に起きている（開始時の乱数列の続きから進んでいる）。
    expect(state.random).not.toEqual(prepared.state.random)
  })

  /**
   * ADR-0018・ADR-0052。相手に選ばせた選択を含む対戦も、記録（行動と答えの番号の並び）を打ち直すと、
   * 打った時と同じ盤面になる。誰に聞くかはエンジンが同じに決める。
   */
  it('相手に選ばせた選択を含む対戦も、記録を打ち直すと同じ盤面になる', () => {
    const record = started(ALTERNATING_DECKS).records.find((each) => each.kind === '始まった')
    if (record?.kind !== '始まった') throw new Error('始まった記録があるはずだった')
    const first = ALTERNATING_DECKS.from(record.decks[0])
    const second = ALTERNATING_DECKS.from(record.decks[1])
    if (first === undefined || second === undefined) throw new Error('デッキが引けるはずだった')
    const prepared = prepareDuel({ decks: [first.cards, second.cards], seed: record.seed })
    if (prepared.kind !== '準備完了') throw new Error('準備できるはずだった')

    let state: DuelState = prepared.state
    const steps: { action: LegalAction; answers: ChoiceAnswer[] }[] = []
    let played = false
    for (let count = 0; count < 400 && !played; count += 1) {
      const actions = legalActions(state)
      const playing = actions.find((action) => {
        if (action.kind !== 'カードをプレイする') return false
        const hand = cardsIn(state, state.turn.priority, '手札')
        return hand.find((card) => card.id === action.declaration.card)?.card.name === ALTERNATING_NAME
      })
      const action = playing ?? actions.find((one) => one.kind === '優先権を放棄する')
      if (action === undefined) throw new Error('進められる手があるはずだった')

      const answers: ChoiceAnswer[] = []
      for (;;) {
        const progress = applyWithAnswers(state, action, answers)
        if (progress.kind === '進んだ') {
          state = progress.state
          break
        }
        answers.push(0)
      }
      steps.push({ action, answers })
      played = playing !== undefined
    }
    expect(played).toBe(true)
    // 答えは、行動した側 1 つ、相手 2 つ、行動した側 1 つの 4 つが並ぶ。
    expect(steps.at(-1)?.answers).toHaveLength(4)

    const restored = restore([{ ...record, kind: '読めた', steps }], ALTERNATING_DECKS).get(record.code)?.duel?.state as DuelState

    expect(restored).toBeDefined()
    for (const player of ['先攻', '後攻'] as const) {
      for (const zone of ['手札', '捨札', '山札'] as const) {
        expect(cardsIn(restored, player, zone).map((card) => card.id)).toEqual(cardsIn(state, player, zone).map((card) => card.id))
      }
    }
    expect(restored.log).toEqual(state.log)
  })

  /**
   * ADR-0018・ADR-0065。期限を持つ、対象を持たない作成された誘発型能力と、それが誘発して聞く「してもよい」を含み、
   * さらに期限が終了するターンをまたぐ対戦も、記録（行動と答えの番号の並び）を打ち直すと、同じ盤面になる。
   */
  it('期限を持つ作成された誘発型能力を含み、期限をまたぐ対戦も、記録を打ち直すと同じ盤面になる', () => {
    const record = started(WATCHING_DECKS).records.find((each) => each.kind === '始まった')
    if (record?.kind !== '始まった') throw new Error('始まった記録があるはずだった')
    const first = WATCHING_DECKS.from(record.decks[0])
    const second = WATCHING_DECKS.from(record.decks[1])
    if (first === undefined || second === undefined) throw new Error('デッキが引けるはずだった')
    const prepared = prepareDuel({ decks: [first.cards, second.cards], seed: record.seed })
    if (prepared.kind !== '準備完了') throw new Error('準備できるはずだった')

    let state: DuelState = prepared.state
    const steps: { action: LegalAction; answers: ChoiceAnswer[] }[] = []
    let played = false
    let triggered = false
    let expired = false
    for (let count = 0; count < 800 && state.turn.number < 6 && !expired; count += 1) {
      const actions = legalActions(state)
      const playing = actions.find((action) => {
        if (action.kind !== 'カードをプレイする' || played) return false
        const hand = cardsIn(state, state.turn.priority, '手札')
        return hand.find((card) => card.id === action.declaration.card)?.card.name === WATCHING_NAME
      })
      const action = playing ?? actions.find((one) => one.kind === '優先権を放棄する')
      if (action === undefined) throw new Error('進められる手があるはずだった')

      const answers: ChoiceAnswer[] = []
      for (;;) {
        const progress = applyWithAnswers(state, action, answers)
        if (progress.kind === '進んだ') {
          state = progress.state
          break
        }
        answers.push(0)
      }
      steps.push({ action, answers })
      if (playing !== undefined) played = true
      if (state.log.some(({ event }) => event.kind === '命令を実行した' && event.instruction.kind === 'してもよいか聞く')) triggered = true
      if (played && state.createdAbilities.length === 0) expired = true
    }
    // プレイして能力を作成し、置いたことで誘発して「してもよい」を聞き、期限が終了して盤面から無くなる。
    expect(played).toBe(true)
    expect(triggered).toBe(true)
    expect(expired).toBe(true)

    const restored = restore([{ ...record, kind: '読めた', steps }], WATCHING_DECKS).get(record.code)?.duel?.state as DuelState

    expect(restored).toBeDefined()
    for (const player of ['先攻', '後攻'] as const) {
      for (const zone of ['手札', '捨札', '山札', 'スマッシュゾーン'] as const) {
        expect(cardsIn(restored, player, zone).map((card) => card.id)).toEqual(cardsIn(state, player, zone).map((card) => card.id))
      }
    }
    expect(restored.createdAbilities).toHaveLength(state.createdAbilities.length)
    expect(restored.log).toEqual(state.log)
  })

  /** 取り下げられたカードを含むデッキは、使えないものとして扱う（ADR-0021）。 */
  it('引けないカードを含む記録は、作り直さない', () => {
    const withoutCards = deckSourceFrom({
      pool: { 'TEST-0': CARDS['TEST-0'] as Card },
      presets: [{ id: '既製1', name: 'ひとつめ', cards: ['TEST-0'] }],
      restrictions: [],
    })

    expect(restore(storedFrom(started()), withoutCards).size).toBe(0)
  })

  /**
   * #308。ルールを変えた後に、変える前の記録を打ち直すと、エンジンが例外を投げうる。1 つの対戦の
   * 例外で、ほかの部屋まで作り直せなくなってはいけない。
   */
  it('打ち直しで例外を受けた対戦だけを飛ばし、ほかの部屋は作り直す', () => {
    const [record] = storedFrom(started())
    if (record === undefined) throw new Error('記録があるはずだった')
    // 始まってすぐは優先権の放棄しか行えないので、エネルギーを置くのは合法手のはずが行えない。
    const impossible = { action: { kind: 'エネルギーを置く', card: '先攻-0' }, answers: [] } as const
    const skipped: SkippedDuel[] = []

    const restored = restore(
      [
        { ...record, code: 'まえ' },
        { ...record, code: 'こわれた', steps: [impossible] },
        { ...record, code: 'あと' },
      ],
      DECKS,
      (skip) => skipped.push(skip),
    )

    expect([...restored.keys()]).toEqual(['まえ', 'あと'])
    expect(skipped).toEqual([{ code: 'こわれた', reason: '合法手のはずが行えなかった: 行える時ではない' }])
  })

  /**
   * #337。答えの番号が新しい候補の範囲に収まると、例外にならずに違うところへ進む。そのうち、
   * 聞かれる選択が減って答えが余るものは、作り直さない。
   */
  it('打ち直しで答えが余った対戦は、作り直さない', () => {
    const [record] = storedFrom(started())
    if (record === undefined) throw new Error('記録があるはずだった')
    // 優先権の放棄は何も選ばせないので、記録に残った答えは使われずに余る。
    const leftover = { action: { kind: '優先権を放棄する' }, answers: [0] } as const
    const skipped: SkippedDuel[] = []

    const restored = restore([{ ...record, steps: [leftover] }], DECKS, (skip) => skipped.push(skip))

    expect(restored.size).toBe(0)
    expect(skipped).toEqual([{ code: CODE, reason: '行動が終わっても答えが余った: 1 個' }])
  })

  it('引けないカードで作り直せなかった対戦も、飛ばしたと知らせる', () => {
    const withoutCards = deckSourceFrom({
      pool: { 'TEST-0': CARDS['TEST-0'] as Card },
      presets: [{ id: '既製1', name: 'ひとつめ', cards: ['TEST-0'] }],
      restrictions: [],
    })
    const skipped: SkippedDuel[] = []

    restore(storedFrom(started()), withoutCards, (skip) => skipped.push(skip))

    expect(skipped).toEqual([{ code: CODE, reason: 'デッキが引けない' }])
  })

  /** #342。置き場で JSON として読めなかった対戦も、ほかの対戦を止めずに飛ばす。 */
  it('置き場で読めなかった対戦は作り直さず、理由を知らせ、ほかの対戦は作り直す', () => {
    const [record] = storedFrom(started())
    if (record === undefined) throw new Error('記録があるはずだった')
    const skipped: SkippedDuel[] = []

    const restored = restore(
      [
        { ...record, code: 'まえ' },
        { kind: '読めない', code: 'よめない', reason: '記録が読めない: decks' },
        { ...record, code: 'あと' },
      ],
      DECKS,
      (skip) => skipped.push(skip),
    )

    expect([...restored.keys()]).toEqual(['まえ', 'あと'])
    expect(skipped).toEqual([{ code: 'よめない', reason: '記録が読めない: decks' }])
  })
})

/**
 * ADR-0021。部屋がルールを持ち、席に着くデッキはその部屋のルールで確かめる。
 *
 * 禁止／制限リストの上限はフロアルール Version 1.12 第2部 第1章 1-1（ADR-0023）。
 */
describe('部屋のルール', () => {
  /** どの既製デッキにも入っていないカードの名前。これを名指すリストは、どのデッキも通す。 */
  const NOWHERE = 'テスト・どこにもないカード'

  /** 既製デッキ「既製1」「既製2」に 4 枚ずつ入っているカードの名前。 */
  const IN_PRESETS = 'テスト・部屋0'

  const LENIENT = { id: 'ゆるいリスト', name: 'テストのゆるいリスト', limits: { [NOWHERE]: 0 } }
  const OTHER = { id: 'もうひとつのリスト', name: 'テストのもうひとつのリスト', limits: { [NOWHERE]: 1 } }
  const BANNING = { id: '禁じるリスト', name: 'テストの禁じるリスト', limits: { [IN_PRESETS]: 0 } }

  /** `TEST-0` の代わりに入れるカード。「既製3」を 60 枚にするために要る。 */
  const SUBSTITUTE = defineUnit({ name: 'テスト・部屋の代わり', level: 0, bp: 100, sp: 100, moveIcon: ['上'] })
  const POOL = { ...CARDS, 'TEST-X': SUBSTITUTE }

  /**
   * 禁止／制限リストを渡したデッキの引き方。先頭のリストは、どの既製デッキも通す。
   *
   * 「既製3」だけが `IN_PRESETS` を含まない。既定のデッキ（先頭の既製1）は含むので、禁じる
   * リストの部屋に既定のデッキで座ろうとすると断られる。
   */
  const RESTRICTED: DeckSource = deckSourceFrom({
    pool: POOL,
    presets: [
      { id: '既製1', name: 'ひとつめ', cards: deckKeys(CARDS) },
      { id: '既製2', name: 'ふたつめ', cards: [...deckKeys(CARDS)].reverse() },
      { id: '既製3', name: 'みっつめ', cards: deckKeys(POOL).filter((key) => key !== 'TEST-0') },
    ],
    restrictions: [LENIENT, OTHER, BANNING],
  })

  const BANNING_CHOSEN = { restriction: { kind: '禁止／制限リスト', id: BANNING.id } } as const

  function sending(rooms: Rooms, participant: ParticipantId, message: FromClient, decks = RESTRICTED): RoomOutcome {
    return receive(rooms, participant, message, SETUP, decks, ALL_LINKED)
  }

  function rulesInLobby(rooms: Rooms): WireRoomRules | undefined {
    return lobbyOf(rooms)[0]?.rules
  }

  /** 禁止カードを含むデッキを断るときの理由。 */
  function bannedReason(whose: '' | 'CPU の'): string {
    return `${whose}デッキがこの部屋のルールを満たしていません: 禁止カード「${IN_PRESETS}」が入っています`
  }

  describe('部屋を作る時に選ぶ', () => {
    it('何も選ばなければ、構築戦で、渡された先頭の禁止／制限リストを当てる', () => {
      const outcome = sending(emptyRooms(), 'あ', making('へや', '人間'))

      expect(rulesInLobby(outcome.rooms)).toEqual({
        format: '構築戦',
        restriction: { kind: '禁止／制限リスト', id: LENIENT.id, name: LENIENT.name },
      })
    })

    it('禁止／制限リストが 1 つも渡されていなければ、何も選ばなかった部屋は制限なしになる', () => {
      const outcome = sending(emptyRooms(), 'あ', making('へや', '人間'), DECKS)

      expect(rulesInLobby(outcome.rooms)).toEqual(UNRESTRICTED)
    })

    it('渡されたリストの中から選べる', () => {
      const restriction = { kind: '禁止／制限リスト', id: OTHER.id } as const
      const outcome = sending(emptyRooms(), 'あ', making('へや', '人間', { format: '構築戦', restriction }))

      expect(rulesInLobby(outcome.rooms)).toEqual({
        format: '構築戦',
        restriction: { kind: '禁止／制限リスト', id: OTHER.id, name: OTHER.name },
      })
    })

    it('リストが渡されていても、制限なしを選べる', () => {
      const outcome = sending(emptyRooms(), 'あ', making('へや', '人間', { restriction: { kind: '制限なし' } }))

      expect(rulesInLobby(outcome.rooms)).toEqual(UNRESTRICTED)
    })

    /** 画面は選択肢の中からしか送らないはずだが、それを信じない（ADR-0010）。 */
    it('渡されていないリストを選ぶと、部屋を作らずに断る', () => {
      const restriction = { kind: '禁止／制限リスト', id: '知らないリスト' } as const
      const outcome = sending(emptyRooms(), 'あ', making('へや', '人間', { restriction }))

      expect(to(outcome.deliveries, 'あ')).toEqual([{ kind: '行えなかった', reason: 'その禁止／制限リストはありません' }])
      expect(outcome.rooms.size).toBe(0)
    })

    /** #215。画面が送ったとおりとは限らない値が来ても、`choice.kind` を直に読んで投げない。 */
    it('型どおりでない禁止／制限リストの選び方を送ると、部屋を作らずに断る', () => {
      const message = { ...making('へや', '人間'), restriction: null } as unknown as FromClient
      const outcome = sending(emptyRooms(), 'あ', message)

      expect(to(outcome.deliveries, 'あ')).toEqual([{ kind: '行えなかった', reason: '禁止／制限リストの選び方が読めません' }])
      expect(outcome.rooms.size).toBe(0)
    })

    it('知らない形式を選ぶと、部屋を作らずに断る', () => {
      const message = { ...making('へや', '人間'), format: '限定戦' } as unknown as FromClient
      const outcome = sending(emptyRooms(), 'あ', message)

      expect(to(outcome.deliveries, 'あ')).toEqual([{ kind: '行えなかった', reason: 'その形式はありません' }])
      expect(outcome.rooms.size).toBe(0)
    })

    it('合言葉を直に指して作った部屋は、何も選ばなかったルールになる', () => {
      const outcome = sending(emptyRooms(), 'あ', entering(CODE))

      expect(rulesInLobby(outcome.rooms)).toEqual({
        format: '構築戦',
        restriction: { kind: '禁止／制限リスト', id: LENIENT.id, name: LENIENT.name },
      })
    })
  })

  describe('席に着く時に確かめる', () => {
    it('作る人のデッキが選んだリストで通らなければ、理由を添えて、部屋を作らずに断る', () => {
      const outcome = sending(emptyRooms(), 'あ', making('へや', '人間', BANNING_CHOSEN))

      expect(to(outcome.deliveries, 'あ')).toEqual([{ kind: '行えなかった', reason: bannedReason('') }])
      expect(outcome.rooms.size).toBe(0)
    })

    it('リストに通るデッキを選べば、同じリストの部屋を作れる', () => {
      const outcome = sending(emptyRooms(), 'あ', making('へや', '人間', { ...BANNING_CHOSEN, deck: '既製3' }))

      expect(to(outcome.deliveries, 'あ')).toEqual([{ kind: '相手を待っている', room: SETUP.code }])
    })

    it('相手が CPU で、CPU の席のデッキが通らなければ、部屋を作らずに断る', () => {
      const outcome = sending(emptyRooms(), 'あ', making('ひとり', 'CPU', { ...BANNING_CHOSEN, deck: '既製3' }))

      expect(to(outcome.deliveries, 'あ')).toEqual([{ kind: '行えなかった', reason: bannedReason('CPU の') }])
      expect(outcome.rooms.size).toBe(0)
    })

    it('入る人のデッキが部屋のルールで通らなければ、入れずに断る。待っている人には何も送らない', () => {
      const waiting = sending(emptyRooms(), 'あ', making('へや', '人間', { ...BANNING_CHOSEN, deck: '既製3' }))

      const outcome = sending(waiting.rooms, 'い', entering(SETUP.code, '既製1'))

      expect(to(outcome.deliveries, 'い')).toEqual([{ kind: '行えなかった', reason: bannedReason('') }])
      expect(to(outcome.deliveries, 'あ')).toEqual([])
      expect(outcome.rooms.get(SETUP.code)?.participants).toEqual(['あ'])
    })

    it('入る人も、部屋のルールに通るデッキを選べば席に着ける', () => {
      const waiting = sending(emptyRooms(), 'あ', making('へや', '人間', { ...BANNING_CHOSEN, deck: '既製3' }))

      const outcome = sending(waiting.rooms, 'い', entering(SETUP.code, '既製3'))

      expect(outcome.rooms.get(SETUP.code)?.duel).toBeDefined()
    })

    it('相手を待っている間に、部屋のルールで通らないデッキへは選び直せない。前に選んだものが残る', () => {
      const waiting = sending(emptyRooms(), 'あ', making('へや', '人間', { ...BANNING_CHOSEN, deck: '既製3' }))

      const refused = sending(waiting.rooms, 'あ', entering(SETUP.code, '既製1'))

      expect(to(refused.deliveries, 'あ')).toEqual([{ kind: '行えなかった', reason: bannedReason('') }])
      expect(refused.rooms.get(SETUP.code)?.deck).toBe('既製3')
    })

    it('制限カードは、上限の枚数までなら通り、超えると断る', () => {
      const four = { id: '4枚まで', name: 'テストの4枚まで', limits: { [IN_PRESETS]: 4 } }
      const three = { id: '3枚まで', name: 'テストの3枚まで', limits: { [IN_PRESETS]: 3 } }
      const decks = deckSourceFrom({
        pool: CARDS,
        presets: [{ id: '既製1', name: 'ひとつめ', cards: deckKeys(CARDS) }],
        restrictions: [four, three],
      })
      const threeChosen = { restriction: { kind: '禁止／制限リスト', id: three.id } } as const

      const passing = sending(emptyRooms(), 'あ', making('へや', '人間'), decks)
      const failing = sending(emptyRooms(), 'あ', making('へや', '人間', threeChosen), decks)

      expect(to(passing.deliveries, 'あ')).toEqual([{ kind: '相手を待っている', room: SETUP.code }])
      expect(to(failing.deliveries, 'あ')).toEqual([
        {
          kind: '行えなかった',
          reason: `デッキがこの部屋のルールを満たしていません: 制限カード「${IN_PRESETS}」が 4 枚入っています（3 枚まで）`,
        },
      ])
    })
  })

  describe('記録と立て直し', () => {
    /** CPU を相手に作って、そのまま始まったところ。 */
    function startedWith(restriction: RestrictionChoice): RoomOutcome {
      return sending(emptyRooms(), 'あ', making('ひとり', 'CPU', { deck: '既製3', restriction }))
    }

    /** 置き場から読み出した形（`OpenDuel`）に直す。書くところは `store.ts` にある。 */
    function storedFrom(outcome: RoomOutcome): Extract<OpenDuel, { kind: '読めた' }>[] {
      const record = outcome.records.find((each) => each.kind === '始まった')
      if (record?.kind !== '始まった') throw new Error('始まった記録があるはずだった')

      return [{ ...record, kind: '読めた', steps: [] }]
    }

    /** 立て直す時に渡すもの。既製デッキは記録の側に並びが残っているので、要るのはリストだけである。 */
    function supplying(restrictions: readonly RestrictionList[]): DeckSource {
      return deckSourceFrom({
        pool: POOL,
        presets: [{ id: '既製1', name: 'ひとつめ', cards: deckKeys(CARDS) }],
        restrictions,
      })
    }

    it('始まった記録に、部屋のルールが残る。リストは識別子だけを残す', () => {
      const [stored] = storedFrom(startedWith({ kind: '禁止／制限リスト', id: OTHER.id }))

      expect(stored?.rules).toEqual({ format: '構築戦', restriction: OTHER.id })
    })

    it('制限なしの部屋は、リストの識別子を残さない', () => {
      const [stored] = storedFrom(startedWith({ kind: '制限なし' }))

      expect(stored?.rules).toEqual({ format: '構築戦', restriction: undefined })
    })

    it('立て直した部屋は、記録と同じルールになる', () => {
      const restored = restore(storedFrom(startedWith({ kind: '禁止／制限リスト', id: OTHER.id })), RESTRICTED)

      expect(rulesInLobby(restored)).toEqual({
        format: '構築戦',
        restriction: { kind: '禁止／制限リスト', id: OTHER.id, name: OTHER.name },
      })
    })

    it('制限なしで打っていた部屋は、リストが渡されていても、立て直した後も制限なしのまま', () => {
      const restored = restore(storedFrom(startedWith({ kind: '制限なし' })), RESTRICTED)

      expect(rulesInLobby(restored)).toEqual(UNRESTRICTED)
    })

    /**
     * 渡す側がリストを差し替えた後に立て直した場合。対戦中のデッキは確かめ直さない——差し替えた
     * 先のリストでは通らないデッキで打っていても、部屋は作り直せる。
     */
    it('記録されたリストがもう渡されていなければ、渡されたリストの先頭を当てる', () => {
      const restored = restore(storedFrom(startedWith({ kind: '禁止／制限リスト', id: OTHER.id })), supplying([BANNING]))

      expect(restored.get(SETUP.code)?.duel).toBeDefined()
      expect(rulesInLobby(restored)).toEqual({
        format: '構築戦',
        restriction: { kind: '禁止／制限リスト', id: BANNING.id, name: BANNING.name },
      })
    })

    it('記録されたリストが無く、リストが 1 つも渡されていなければ、制限なしにする', () => {
      const restored = restore(storedFrom(startedWith({ kind: '禁止／制限リスト', id: OTHER.id })), supplying([]))

      expect(rulesInLobby(restored)).toEqual(UNRESTRICTED)
    })
  })
})

// ADR-0079。サーバは部屋ごと・見る人ごとに、最後に送った盤面と追跡の識別子を持つ。
describe('追跡の識別子を付けて送る盤面（ADR-0079）', () => {
  const otherOf = (participant: ParticipantId): ParticipantId => (participant === 'あ' ? 'い' : 'あ')
  const opponentSeatOf = (seat: Player): Player => (seat === '先攻' ? '後攻' : '先攻')

  /** そのゾーンのカードに届いた番号。並びは届いた順。 */
  const numbersIn = (board: WirePerspective, player: Player, zone: PlayerZone): readonly (number | undefined)[] =>
    board.zones[player][zone].map((card) => card.trackingId)

  /** 盤面のすべてのカードに届いた番号。 */
  const allNumbers = (board: WirePerspective): readonly (number | undefined)[] => [
    ...(['先攻', '後攻'] as const).flatMap((player) =>
      Object.values(board.zones[player]).flatMap((cards) => cards.map((card) => card.trackingId)),
    ),
    ...board.squares.flat().map((card) => card.trackingId),
    ...board.resolveZone.map((card) => card.trackingId),
  ]

  /** 山札の 1 番上のカードの番号。プランがあれば、それが 1 番上である（総合ルール 第2部 第21章 3-1）。 */
  const topNumber = (board: WirePerspective, player: Player): number | undefined =>
    [...numbersIn(board, player, 'プランゾーン'), ...numbersIn(board, player, '山札')][0]

  it('両方の席に、盤面のすべてのカードへ重ならない番号が届く', () => {
    const outcome = started()

    for (const participant of ['あ', 'い'] as const) {
      const numbers = allNumbers(boardOf(outcome.deliveries, participant))
      expect(numbers.length).toBeGreaterThan(0)
      expect(numbers.every((number) => number !== undefined)).toBe(true)
      expect(new Set(numbers).size).toBe(numbers.length)
    }
  })

  /** そのトラップを手札から裏向きで置けるところまで放棄で進めて、置く。 */
  function trapping(): { readonly before: RoomOutcome; readonly placed: RoomOutcome; readonly acting: ParticipantId } {
    let current = readyToAct(passUntil(started(TRAPPING_DECKS), 'メインフェイズ'))
    for (let steps = 0; steps < 300; steps += 1) {
      const board = boardOf(current.deliveries, 'あ')
      const acting = participantAt(board.turn.priority, board.viewer)
      const card = cardInHand(current, acting, TRAP_NAME)
      const action = actionsOf(current.deliveries, acting).find(
        (each) => each.kind === 'トラップとしてプレイする' && each.card === card,
      )
      if (action !== undefined) {
        const placed = receive(current.rooms, acting, { kind: '行動する', action }, SETUP, TRAPPING_DECKS, ALL_LINKED)
        return { before: current, placed, acting }
      }
      current = readyToAct(answerAll(send(current.rooms, acting, PASS)))
    }
    throw new Error('トラップを置けるところに届かなかった')
  }

  // 相手の手札は、出入りのたびに混ぜる束として扱う。出ていったカードと、手札に残ったカードを振り直す。
  it('手札からトラップゾーンへ裏向きで置いたカードは、持ち主では同じ番号のまま、相手では手札と一緒に振り直される', () => {
    const { before, placed, acting } = trapping()
    const other = otherOf(acting)
    const own = latestBoard(before.deliveries, acting)
    const owner = own.viewer
    const placedAt = own.zones[owner].手札.findIndex(
      (card) => card.kind === '見えている' && card.instance.card.name === TRAP_NAME,
    )
    const [ownNumber] = numbersIn(boardOf(placed.deliveries, acting), owner, 'トラップゾーン')

    expect(ownNumber).toBe(numbersIn(own, owner, '手札')[placedAt])
    expect(numbersIn(boardOf(placed.deliveries, acting), owner, '手札')).toEqual(
      numbersIn(own, owner, '手札').filter((number) => number !== ownNumber),
    )

    const seen = latestBoard(before.deliveries, other)
    const received = boardOf(placed.deliveries, other)
    const earlier = new Set(allNumbers(seen))
    const after = [...numbersIn(received, owner, '手札'), ...numbersIn(received, owner, 'トラップゾーン')]
    expect(after.length).toBeGreaterThan(1)
    expect(after.some((number) => earlier.has(number))).toBe(false)
  })

  it('山札をシャッフルすると、その山札の番号は両方の席で振り直され、もう 1 人の山札は同じ番号のまま', () => {
    const { outcome, acting, before } = playingStrategy(SHUFFLING_DECKS, SHUFFLING_NAME)
    const done = answerAll(outcome)

    for (const participant of ['あ', 'い'] as const) {
      const previous = latestBoard(before.deliveries, participant)
      const current = latestBoard(done.deliveries, participant)
      const owner = latestBoard(done.deliveries, acting).viewer
      const old = new Set(numbersIn(previous, owner, '山札'))
      expect(old.size).toBeGreaterThan(0)
      expect(numbersIn(current, owner, '山札').some((number) => old.has(number))).toBe(false)
      expect(numbersIn(current, opponentSeatOf(owner), '山札')).toEqual(numbersIn(previous, opponentSeatOf(owner), '山札'))
    }
  })

  /**
   * 相手に引かせるストラテジーをプレイして 1 つ目の選択に答え、相手の手札にカードが入ったところまで
   * 進める。`drawn` は、引かれる前の山札の 1 番上に、各席で振られていた番号。
   */
  function opponentDrewWhileChoosing() {
    const { outcome, acting } = playingStrategy(DRAWING_DECKS, DRAWING_NAME)
    const other = otherOf(acting)
    const owner = boardOf(outcome.deliveries, other).viewer
    const drawn = {
      acting: topNumber(boardOf(outcome.deliveries, acting), owner),
      other: topNumber(boardOf(outcome.deliveries, other), owner),
    }
    const second = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })
    return { first: outcome, second, acting, other, owner, drawn }
  }

  it('選ぶ人には相手の手札に入ったカードが振り直して届き、選ばないほうには途中の盤面でも確定した後も番号が続く（ADR-0081・#433）', () => {
    const { first, second, acting, other, owner, drawn } = opponentDrewWhileChoosing()
    // 前提: 選ぶ人は戻れなくなったので、選ばないほうには途中の盤面が届いている。
    expect(choiceOf(second.deliveries, acting)).toMatchObject({ mayGoBack: false, mayCancel: true })
    expect(numbersIn(boardOf(second.deliveries, other), owner, '手札').at(-1)).toBe(drawn.other)

    const entered = numbersIn(boardOf(second.deliveries, acting), owner, '手札').at(-1)
    expect(entered).toBeDefined()
    expect(entered).not.toBe(drawn.acting)
    expect(allNumbers(boardOf(first.deliveries, acting))).not.toContain(entered)

    const third = send(second.rooms, acting, { kind: '選ぶ', answer: 0 })
    const done = send(third.rooms, acting, { kind: '選ぶ', answer: 0 })

    // 引いた人は、同じ番号のまま手札へ来る。
    expect(numbersIn(boardOf(done.deliveries, other), owner, '手札').at(-1)).toBe(drawn.other)
    // 選ぶ人は、途中の盤面と同じ番号で、確定した盤面を受け取る。
    expect(numbersIn(boardOf(done.deliveries, acting), owner, '手札').at(-1)).toBe(entered)
  })

  it('相手の手札へ引いた後は戻る操作が断られ、入り直しても番号は同じまま（ADR-0079・#433）', () => {
    const { second, acting } = opponentDrewWhileChoosing()

    for (const kind of ['ひとつ戻る', '取り消す'] as const) {
      const refused = send(second.rooms, acting, { kind })

      expect(to(refused.deliveries, acting).map((message) => message.kind)).toEqual(['行えなかった'])
      const again = send(refused.rooms, acting, entering(CODE))
      expect(allNumbers(boardOf(again.deliveries, acting))).toEqual(allNumbers(boardOf(second.deliveries, acting)))
    }
  })

  it('選ぶ人が「ひとつ戻る」をしても、選ばないほうに届く番号は、それまでに届いた番号のまま（ADR-0081）', () => {
    const { outcome, acting } = playingStrategy(PLACING_DECKS, PLACING_NAME)
    const other = otherOf(acting)
    const received = allNumbers(boardOf(outcome.deliveries, other))
    const second = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })
    // 前提: 選ぶ人の盤面では、手札のカードがエネルギーゾーンへ移っていて、まだ戻れる。
    expect(boardOf(second.deliveries, acting)).not.toEqual(boardOf(outcome.deliveries, acting))
    expect(choiceOf(second.deliveries, acting)).toMatchObject({ answered: 1, mayGoBack: true })

    const back = send(second.rooms, acting, { kind: 'ひとつ戻る' })

    expect(allNumbers(boardOf(second.deliveries, other))).toEqual(received)
    expect(allNumbers(boardOf(back.deliveries, other))).toEqual(received)
  })

  it('選ばないほうに前の盤面を送った後で確定した行動のシャッフルは、その山札の番号をすべて振り直す（ADR-0081）', () => {
    const { outcome, acting, before } = playingStrategy(CHOOSING_THEN_SHUFFLE_DECKS, CHOOSING_THEN_SHUFFLE_NAME)
    const other = otherOf(acting)
    const owner = boardOf(outcome.deliveries, acting).viewer
    const held = boardOf(outcome.deliveries, other)
    // 前提: 選ばないほうには、行動を始める前の盤面が届いている。
    expect(held).toEqual(latestBoard(before.deliveries, other))

    const done = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })

    const current = boardOf(done.deliveries, other)
    const old = new Set(numbersIn(held, owner, '山札'))
    expect(old.size).toBeGreaterThan(0)
    expect(numbersIn(current, owner, '山札').some((number) => old.has(number))).toBe(false)
    expect(numbersIn(current, opponentSeatOf(owner), '山札')).toEqual(numbersIn(held, opponentSeatOf(owner), '山札'))
  })

  it('部屋が残っている間に入り直した人には、続いた番号が届く（ADR-0009）', () => {
    const inPhase = readyToAct(passUntil(started(), 'エネルギーフェイズ'))
    const placed = placeEnergy(inPhase)

    const again = send(placed.rooms, 'い', entering(CODE))

    expect(boardOf(again.deliveries, 'い')).toEqual(latestBoard(placed.deliveries, 'い'))
  })

  it('選ぶ人が選んでいる途中で入り直しても、番号が続く', () => {
    const { second, acting } = opponentDrewWhileChoosing()

    const again = send(second.rooms, acting, entering(CODE))

    expect(boardOf(again.deliveries, acting)).toEqual(boardOf(second.deliveries, acting))
  })

  it('立て直した部屋は、最初に送る盤面で全部を新しく振り、その後は続ける', () => {
    const record = started().records.find((each) => each.kind === '始まった')
    if (record?.kind !== '始まった') throw new Error('始まった記録があるはずだった')
    const restored = restore([{ ...record, kind: '読めた', steps: [] }], DECKS)

    const first = send(restored, 'あ', entering(record.code))
    const numbers = allNumbers(boardOf(first.deliveries, 'あ'))
    expect([...numbers].sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual(numbers.map((_, index) => index + 1))

    const second = send(first.rooms, 'あ', entering(record.code))
    expect(allNumbers(boardOf(second.deliveries, 'あ'))).toEqual(numbers)
  })

  it('CPU との対戦でも、人に届く盤面の番号が続く', () => {
    const outcome = receive(emptyRooms(), 'あ', making('ひとり', 'CPU'), SETUP, DECKS, ALL_LINKED)
    const board = latestBoard(outcome.deliveries, 'あ')
    expect(allNumbers(board).every((number) => number !== undefined)).toBe(true)

    const again = receive(outcome.rooms, 'あ', entering(SETUP.code), SETUP, DECKS, ALL_LINKED)

    expect(latestBoard(again.deliveries, 'あ')).toEqual(board)
  })
})

// ADR-0080・ADR-0081。フェイズの切れ目の盤面と、演出の起点を、盤面と一緒に送る。
describe('途中の盤面と演出の起点', () => {
  /** 優先権を持っている人に、放棄させる。 */
  function passOnce(outcome: RoomOutcome): RoomOutcome {
    const board = boardOf(outcome.deliveries, 'あ')
    return answerAll(send(outcome.rooms, participantAt(board.turn.priority, board.viewer), PASS))
  }

  /** 次にフェイズが始まる放棄までを送り、その放棄の盤面が届いた outcome と、その前の outcome を返す。 */
  function passIntoNextPhase(outcome: RoomOutcome): { readonly before: RoomOutcome; readonly after: RoomOutcome } {
    let before = outcome
    for (let steps = 0; steps < 20; steps += 1) {
      const after = passOnce(before)
      if (boardMessage(after.deliveries, 'あ').phaseBreaks?.length) return { before, after }
      before = after
    }
    throw new Error('フェイズが始まらなかった')
  }

  it('デュエルを始めた時は、初手を配る前の盤面が別のプロパティで届き、途中の盤面の並びは空、演出の起点は 0', () => {
    const outcome = started()

    for (const participant of ['あ', 'い'] as const) {
      const message = boardMessage(outcome.deliveries, participant)
      const { beforeDealing } = message
      const viewer = message.perspective.viewer

      expect(message.phaseBreaks).toEqual([])
      expect(message.animateFrom).toBe(0)
      expect(beforeDealing?.zones[viewer].手札).toEqual([])
      expect(beforeDealing?.zones[viewer].山札).toHaveLength(message.perspective.zones[viewer].山札.length + 5)
      expect(beforeDealing?.log).toEqual([])
    }
  })

  it('配る前の盤面は、デュエルを始めた時のメッセージだけに含まれる', () => {
    const { before, after } = passIntoNextPhase(started())
    const again = receive(after.rooms, 'あ', entering(CODE), SETUP, DECKS, ALL_LINKED)

    for (const deliveries of [before.deliveries, after.deliveries, again.deliveries]) {
      expect(boardMessage(deliveries, 'あ').beforeDealing).toBeUndefined()
    }
  })

  it('フェイズが始まる放棄では、そのフェイズの切れ目の盤面が届く。起点は直前に送った盤面のログの件数', () => {
    const { before, after } = passIntoNextPhase(started())

    for (const participant of ['あ', 'い'] as const) {
      const message = boardMessage(after.deliveries, participant)
      const sent = boardMessage(before.deliveries, participant).perspective

      expect(message.phaseBreaks?.map(({ turn }) => turn.phase)).toEqual([message.perspective.turn.phase])
      expect(message.animateFrom).toBe(sent.log.length)
      // 切れ目の盤面は、最後の盤面より前の時点である。ログは同じか短い。
      expect(message.phaseBreaks?.[0]?.log.length).toBeLessThanOrEqual(message.perspective.log.length)
    }
  })

  it('同じ切れ目は 2 度送らない。次の盤面の途中の盤面は空になる', () => {
    const { after } = passIntoNextPhase(started())

    const next = passOnce(after)

    for (const participant of ['あ', 'い'] as const) {
      expect(boardMessage(next.deliveries, participant).phaseBreaks).toEqual([])
    }
  })

  it('入り直した時は、途中の盤面は空で、演出の起点はその時点のログの件数', () => {
    const { after } = passIntoNextPhase(started())

    const again = receive(after.rooms, 'あ', entering(CODE), SETUP, DECKS, ALL_LINKED)
    const message = boardMessage(again.deliveries, 'あ')

    expect(message.phaseBreaks).toEqual([])
    expect(message.animateFrom).toBe(message.perspective.log.length)
    expect(message.animateFrom).toBeGreaterThan(0)
  })

  it('入り直した後の盤面にも、入り直す前に届いた切れ目は含まれない', () => {
    const { after } = passIntoNextPhase(started())
    const again = receive(after.rooms, 'あ', entering(CODE), SETUP, DECKS, ALL_LINKED)

    const next = passOnce(again)

    expect(boardMessage(next.deliveries, 'あ').phaseBreaks).toEqual([])
  })

  // 総合ルール 第3部 第6章 1-1。相手が引いたカードの中身は、相手から見た途中の盤面にも含まれない（#95）。
  it('相手が引いたカードは、相手から見た途中の盤面では見えず、番号は最後の盤面と同じ', () => {
    let current = started()
    let drawing: RoomOutcome | undefined
    let previous = current
    for (let steps = 0; steps < 60 && drawing === undefined; steps += 1) {
      previous = current
      current = passOnce(current)
      const message = boardMessage(current.deliveries, 'あ')
      if (message.phaseBreaks?.some(({ turn }) => turn.phase === 'ドローフェイズ')) drawing = current
    }
    if (drawing === undefined) throw new Error('ドローフェイズが始まらなかった')

    const active = boardMessage(drawing.deliveries, 'あ').perspective.turn.active
    const watcher: ParticipantId = participantAt(active, boardOf(drawing.deliveries, 'あ').viewer) === 'あ' ? 'い' : 'あ'
    const message = boardMessage(drawing.deliveries, watcher)
    const drawBreak = message.phaseBreaks?.find(({ turn }) => turn.phase === 'ドローフェイズ')
    const seenBefore = new Set(
      boardMessage(previous.deliveries, watcher).perspective.zones[active].手札.map((card) => card.trackingId),
    )

    const hand = drawBreak?.zones[active].手札 ?? []
    expect(hand).toHaveLength(6)
    expect(hand.every((card) => card.kind !== '見えている')).toBe(true)
    // 相手の手札に入ったカードは、新しい番号が振られる（ADR-0079）。手札にあった 5 枚は同じ番号のまま。
    expect(hand.filter((card) => !seenBefore.has(card.trackingId))).toHaveLength(1)
    // 最後の盤面は、途中の盤面を通した後の番号を引き継ぐ。もう一度振り直さない。
    expect(message.perspective.zones[active].手札.map((card) => card.trackingId)).toEqual(
      hand.map((card) => card.trackingId),
    )
  })

  // 戻せる間に選ばないほうへ送る盤面（`earliestReturnableBoard`）より前の区切りは、選ぶ人がどう戻しても
  // 取り消されないので送る。後の区切りは送らない。ログの件数の境目を狙って確認するので、合成した盤面で直接試す。
  describe('送る途中の盤面の判定', () => {
    const logOf = (count: number): DuelState => ({ log: Array.from({ length: count }) }) as unknown as DuelState
    const trackedAt = (count: number) => ({ board: logOf(count), ids: new Map(), issued: 0 })

    it('送る盤面より前の区切りは送り、後の区切りは送らない', () => {
      const [early, late] = [logOf(4), logOf(7)]

      expect(breaksToSend([early, late], logOf(5), trackedAt(2), false)).toEqual([early])
    })

    it('最後に送った盤面のログの件数以下の区切りは、もう送ったので送らない', () => {
      const [sent, fresh] = [logOf(3), logOf(4)]

      expect(breaksToSend([sent, fresh], logOf(6), trackedAt(3), false)).toEqual([fresh])
    })

    it('入り直した時と、最後に送った盤面が無い席には送らない', () => {
      const candidates = [logOf(4)]

      expect(breaksToSend(candidates, logOf(5), trackedAt(2), true)).toEqual([])
      expect(breaksToSend(candidates, logOf(5), undefined, false)).toEqual([])
    })

    it('戻せる間（送る盤面が行動を始める前の盤面）は、この手の区切りは後の時点なので送らない', () => {
      // 行動を始める前の盤面のログは 5 件。この手の区切りは、それより後（6 件以上）に書き留める。
      expect(breaksToSend([logOf(6)], logOf(5), trackedAt(5), false)).toEqual([])
    })
  })

  describe('CPU との対戦', () => {
    it('人に、フェイズごとの区切りが 1 度ずつ、順に届き、演出の起点は届いた盤面のログの件数以下', () => {
      let current = receive(emptyRooms(), 'あ', making('ひとり', 'CPU'), SETUP, DECKS, ALL_LINKED)
      const phases: string[] = []
      for (let steps = 0; steps < 14; steps += 1) {
        for (const message of to(current.deliveries, 'あ')) {
          if (message.kind !== '盤面') continue
          expect(message.animateFrom).toBeLessThanOrEqual(message.perspective.log.length)
          phases.push(...(message.phaseBreaks ?? []).map(({ turn }) => `${turn.number}:${turn.phase}`))
        }
        if (latestBoard(current.deliveries, 'あ').result !== undefined) break
        current = answerAll(receive(current.rooms, 'あ', PASS, SETUP, DECKS, ALL_LINKED))
      }

      expect(phases.length).toBeGreaterThan(4)
      expect(new Set(phases).size).toBe(phases.length)
    })
  })

  describe('戻す・取り消した後', () => {
    /** 取り消した後に、次のフェイズが始まるまで放棄を続け、その間に届いた区切りのフェイズを並べる。 */
    function phasesAfter(outcome: RoomOutcome): readonly string[] {
      const phases: string[] = []
      let current = outcome
      for (let steps = 0; steps < 20 && phases.length === 0; steps += 1) {
        current = passOnce(current)
        phases.push(...(boardMessage(current.deliveries, 'あ').phaseBreaks ?? []).map(({ turn }) => turn.phase))
      }
      return phases
    }

    it('取り消した後の盤面には区切りが無く、その後に始まるフェイズの区切りは 1 つ届く', () => {
      const { outcome, acting } = planning()
      const cancelled = send(outcome.rooms, acting, { kind: '取り消す' })

      for (const participant of ['あ', 'い'] as const) {
        const message = boardMessage(cancelled.deliveries, participant)
        expect(message.phaseBreaks).toEqual([])
        expect(message.animateFrom).toBeLessThanOrEqual(message.perspective.log.length)
      }
      expect(phasesAfter(cancelled)).toHaveLength(1)
    })

    it('ひとつ戻った後の盤面にも区切りは無く、その後に始まるフェイズの区切りは 1 つ届く', () => {
      const { outcome, acting } = choosingTwice()
      const second = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })
      const back = send(second.rooms, acting, { kind: 'ひとつ戻る' })

      for (const participant of ['あ', 'い'] as const) {
        expect(boardMessage(back.deliveries, participant).phaseBreaks).toEqual([])
      }
      const cancelled = send(back.rooms, acting, { kind: '取り消す' })
      expect(phasesAfter(cancelled)).toHaveLength(1)
    })
  })

  describe('入り直しと立て直し', () => {
    it('追跡が残っていない席への入り直しでも、区切りは空で、演出の起点はログの件数', () => {
      const { after } = passIntoNextPhase(started())
      const room = roomOf(after.rooms, 'あ')
      if (room?.duel === undefined) throw new Error('デュエルがあるはずだった')
      const forgotten = { ...room, duel: { ...room.duel, tracking: {} } }
      const rooms = new Map(after.rooms).set(room.code, forgotten) as unknown as Rooms

      const again = receive(rooms, 'あ', entering(CODE), SETUP, DECKS, ALL_LINKED)
      const message = boardMessage(again.deliveries, 'あ')

      expect(message.phaseBreaks).toEqual([])
      expect(message.animateFrom).toBe(message.perspective.log.length)
    })

    it('サーバの立て直しの後の最初の盤面は、区切りが空で、演出の起点はログの件数', () => {
      let current = started()
      const steps: { action: LegalAction; answers: ChoiceAnswer[] }[] = []
      for (let count = 0; count < 6; count += 1) {
        current = passOnce(current)
        for (const record of current.records) {
          if (record.kind === '打たれた') steps.push({ action: record.action, answers: [...record.answers] })
        }
      }
      const begun = started().records.find((each) => each.kind === '始まった')
      if (begun?.kind !== '始まった') throw new Error('始まった記録があるはずだった')
      const restored = restore([{ ...begun, kind: '読めた', steps }], DECKS)

      const first = send(restored, 'あ', entering(begun.code))
      const message = boardMessage(first.deliveries, 'あ')

      expect(message.perspective.log.length).toBeGreaterThan(1)
      expect(message.phaseBreaks).toEqual([])
      expect(message.animateFrom).toBe(message.perspective.log.length)
      expect(message.beforeDealing).toBeUndefined()
    })
  })

  it('途中の盤面を送っても、置き場に書く記録は変化しない', () => {
    const { after } = passIntoNextPhase(started())

    for (const record of after.records) {
      expect(JSON.stringify(record)).not.toContain('phaseBreaks')
    }
    expect(after.records).toEqual([{ kind: '打たれた', code: CODE, action: { kind: '優先権を放棄する' }, answers: [] }])
  })
})

// ADR-0081。フェイズの中で起きたことの途中の盤面を、盤面と一緒に送る。
describe('フェイズの中の途中の盤面', () => {
  const otherOf = (participant: ParticipantId): ParticipantId => (participant === 'あ' ? 'い' : 'あ')
  const opponentSeatOf = (seat: Player): Player => (seat === '先攻' ? '後攻' : '先攻')

  const STEPPING_NAME = 'テスト・部屋の段階ごと'

  /**
   * 相手へのダメージを 2 回与えるごとに 1 回選ぶストラテジー。何も新しく見せないので、戻せる。
   * 1 回目の答えは、次の 2 回のダメージの量になる。
   */
  const STEPPING: Card = defineStrategy({
    name: STEPPING_NAME,
    level: 0,
    effect: function* (duel) {
      const hit = function* (amount: number) {
        yield* damagePlayer(duel.controller === '先攻' ? '後攻' : '先攻', amount)
      }
      yield* hit(10)
      yield* hit(10)
      const amount = (yield* choose([10, 20])) ?? 10
      yield* hit(amount)
      yield* hit(amount)
      yield* choose(['ウ', 'エ'])
      yield* hit(10)
      yield* hit(10)
    },
  })

  const STEPPING_DECKS = deckSource({ ...CARDS, 'TEST-S': STEPPING })

  const logLengthsOf = (message: BoardMessage) => message.eventBreaks?.map(({ logLength }) => logLength)

  /** 選択を 2 回とも答え、行動が終わるまでに両方に届いた盤面のメッセージと、エンジンが書き留めた盤面。 */
  function stepping() {
    const { outcome, acting, before } = playingStrategy(STEPPING_DECKS, STEPPING_NAME)
    const other = otherOf(acting)
    const first = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })
    const done = send(first.rooms, acting, { kind: '選ぶ', answer: 0 })
    const record = done.records.find((each) => each.kind === '打たれた')
    const state = roomOf(before.rooms, acting)?.duel?.state
    if (record?.kind !== '打たれた' || state === undefined) throw new Error('1 手として書かれたはずだった')
    const applied = applyWithAnswers(state, record.action, record.answers)
    if (applied.kind !== '進んだ') throw new Error('行動が終わるはずだった')

    const engine = applied.eventBreaks.map(({ log }) => log.length)
    return { outcome, first, done, acting, other, before, applied, engine }
  }

  it('選ぶ人には、戻れる盤面より後の分が順に届き、送った盤面と合わせて抜けも重複もない', () => {
    const { outcome, first, done, acting, engine } = stepping()
    const [start, one, two, three, four, five, six] = engine
    // 前提: 解決の始まりと、ダメージ 6 回の分がある。
    expect(engine).toHaveLength(7)

    const messages = [outcome, first, done].map((each) => boardMessage(each.deliveries, acting))

    expect(messages.map(logLengthsOf)).toEqual([[start, one], [three], [five]])
    expect(messages.map(({ perspective }) => perspective.log.length)).toEqual([two, four, six])
  })

  it('戻せる間は、選ばないほうには戻すと取り消される盤面が届かず、確定した時にまとめて届く', () => {
    const { outcome, first, done, other, engine } = stepping()

    expect(logLengthsOf(boardMessage(outcome.deliveries, other))).toEqual([])
    expect(logLengthsOf(boardMessage(first.deliveries, other))).toEqual([])
    const message = boardMessage(done.deliveries, other)
    // 最後のものはログの件数が最後の盤面と同じなので、含めない。
    expect(logLengthsOf(message)).toEqual(engine.slice(0, -1))
    expect(message.perspective.log.length).toBe(engine.at(-1))
  })

  it('戻してから別の答えで進め直すと、選ぶ人には戻った所より後の分が届き直し、選ばないほうには 1 度だけ届く', () => {
    const { outcome, acting } = playingStrategy(STEPPING_DECKS, STEPPING_NAME)
    const other = otherOf(acting)
    const first = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })
    const back = send(first.rooms, acting, { kind: 'ひとつ戻る' })
    const again = send(back.rooms, acting, { kind: '選ぶ', answer: 1 })
    const done = send(again.rooms, acting, { kind: '選ぶ', answer: 1 })

    expect(logLengthsOf(boardMessage(back.deliveries, acting))).toEqual([])
    expect(logLengthsOf(boardMessage(again.deliveries, acting))).toEqual(
      logLengthsOf(boardMessage(first.deliveries, acting)),
    )
    for (const each of [outcome, first, back, again]) {
      expect(logLengthsOf(boardMessage(each.deliveries, other))).toEqual([])
    }
    const lengths = logLengthsOf(boardMessage(done.deliveries, other))
    expect(lengths).toHaveLength(6)
    expect(lengths).toEqual([...new Set(lengths)].sort((a, b) => a - b))
  })

  it('途中の盤面はログと名指しを持たず、最後の盤面のログの先頭 logLength 件が、その時点のログと一致する', () => {
    const { done, acting, other, applied } = stepping()

    for (const participant of [acting, other]) {
      const message = boardMessage(done.deliveries, participant)
      const viewer = message.perspective.viewer
      for (const each of message.eventBreaks ?? []) {
        expect(each).not.toHaveProperty('log')
        expect(each).not.toHaveProperty('namedInLog')
        const atBreak = applied.eventBreaks.find(({ log }) => log.length === each.logLength)
        expect(atBreak).toBeDefined()
        expect(message.perspective.log.slice(0, each.logLength)).toEqual(
          toWire(perspectiveOf(atBreak as DuelState, viewer)).log,
        )
      }
    }
  })

  /** 途中の盤面のメッセージごとの、相手に与えたダメージ。 */
  const damagesIn = (message: BoardMessage, seat: Player) => message.eventBreaks?.map(({ damage }) => damage[seat])

  it('戻して別の答えを選んだ後、選ばないほうには、取り消した側のダメージの盤面が届かない', () => {
    const { outcome, acting } = playingStrategy(STEPPING_DECKS, STEPPING_NAME)
    const other = otherOf(acting)
    const defender = opponentSeatOf(boardOf(outcome.deliveries, acting).viewer)
    const first = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })
    const back = send(first.rooms, acting, { kind: 'ひとつ戻る' })
    const again = send(back.rooms, acting, { kind: '選ぶ', answer: 1 })
    const done = send(again.rooms, acting, { kind: '選ぶ', answer: 0 })

    expect(damagesIn(boardMessage(first.deliveries, acting), defender)).toEqual([30])
    expect(damagesIn(boardMessage(again.deliveries, acting), defender)).toEqual([40])
    expect(damagesIn(boardMessage(done.deliveries, other), defender)).toEqual([0, 10, 20, 40, 60, 70])
  })

  it('行動を取り消してやり直した時も、取り消した側の盤面は届かない', () => {
    const { outcome, acting } = playingStrategy(STEPPING_DECKS, STEPPING_NAME)
    const other = otherOf(acting)
    const defender = opponentSeatOf(boardOf(outcome.deliveries, acting).viewer)
    const first = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })
    const cancelled = send(first.rooms, acting, { kind: '取り消す' })
    const play = playFromHand(cancelled, acting, STEPPING_NAME)
    if (play === undefined) throw new Error('プレイし直せるはずだった')
    const replayed = send(cancelled.rooms, acting, { kind: '行動する', action: play })
    const again = send(replayed.rooms, acting, { kind: '選ぶ', answer: 1 })
    const done = send(again.rooms, acting, { kind: '選ぶ', answer: 0 })

    for (const participant of [acting, other]) {
      expect(damagesIn(boardMessage(cancelled.deliveries, participant), defender)).toEqual([])
    }
    expect(damagesIn(boardMessage(replayed.deliveries, acting), defender)).toEqual([0, 10])
    expect(damagesIn(boardMessage(done.deliveries, other), defender)).toEqual([0, 10, 20, 40, 60, 70])
  })

  const SWAPPED_NAME = 'テスト・部屋の選ぶ人の交代'

  it('選ぶ人が交代する行動でも、両方に抜けも重複もなく届く', () => {
    const SWAPPED: Card = defineStrategy({
      name: SWAPPED_NAME,
      level: 0,
      effect: function* (duel) {
        const opponent = duel.controller === '先攻' ? '後攻' : '先攻'
        yield* damagePlayer(opponent, 10)
        yield* choose(['ア', 'イ'])
        yield* damagePlayer(opponent, 10)
        yield* discardOpponentHand(1)
        yield* damagePlayer(opponent, 10)
      },
    })
    const { outcome, acting, before } = playingStrategy(deckSource({ ...CARDS, 'TEST-S': SWAPPED }), SWAPPED_NAME)
    const other = otherOf(acting)
    const handed = send(outcome.rooms, acting, { kind: '選ぶ', answer: 0 })
    const done = send(handed.rooms, other, { kind: '選ぶ', answer: 0 })
    const record = done.records.find((each) => each.kind === '打たれた')
    const state = roomOf(before.rooms, acting)?.duel?.state
    if (record?.kind !== '打たれた' || state === undefined) throw new Error('1 手として書かれたはずだった')
    const applied = applyWithAnswers(state, record.action, record.answers)
    if (applied.kind !== '進んだ') throw new Error('行動が終わるはずだった')

    for (const participant of [acting, other]) {
      const messages = [outcome, handed, done].map((each) => boardMessage(each.deliveries, participant))
      const breaks = messages.flatMap((message) => logLengthsOf(message) ?? [])
      const boards = messages.map(({ perspective }) => perspective.log.length)
      // 途中の盤面として届かない時点は、送った盤面が代表する。
      const missing = applied.eventBreaks
        .map(({ log }) => log.length)
        .filter((length) => !breaks.includes(length) && !boards.includes(length))

      expect(breaks).toEqual([...new Set(breaks)].sort((a, b) => a - b))
      expect(missing).toEqual([])
    }
  })

  const DRAWN_NAME = 'テスト・部屋の引かせて捨てさせる'

  // 総合ルール 第4部 第10章 2（ADR-0052・ADR-0079）。相手の手札にカードが入り、同じ手の中で手札から 1 枚出る。
  it('引いたカードと前から持っていたカードのどちらを捨てても、相手に届く番号は同じになる（#95）', () => {
    const DRAWN: Card = defineStrategy({
      name: DRAWN_NAME,
      level: 0,
      effect: function* (duel) {
        const opponent = duel.controller === '先攻' ? '後攻' : '先攻'
        yield* drawCards(opponent, 1)
        yield* discardOpponentHand(1)
        yield* damagePlayer(opponent, 10)
      },
    })
    const { outcome, acting, before } = playingStrategy(deckSource({ ...CARDS, 'TEST-S': DRAWN }), DRAWN_NAME)
    const opponent = opponentSeatOf(boardOf(before.deliveries, acting).viewer)
    const held = boardOf(before.deliveries, acting).zones[opponent].手札.length

    /** 捨てる手札の位置を答えて、行動した側に届いた番号と、捨てられたカードを返す。 */
    function discarding(answer: number) {
      const done = send(outcome.rooms, otherOf(acting), { kind: '選ぶ', answer })
      const messages = [outcome, done].map((each) => boardMessage(each.deliveries, acting))
      const numbers = messages
        .flatMap((message) => [...(message.eventBreaks ?? []), message.perspective])
        .map(({ zones }) =>
          (['手札', '捨札', '山札'] as const).map((zone) => zones[opponent][zone].map(({ trackingId }) => trackingId)),
        )
      const discarded = cardsIn(stateOf(done.rooms), opponent, '捨札').map(({ id }) => id)

      return { numbers, discarded }
    }
    // 引いたカードは手札の末尾に入るので、末尾を答えると引いたカードを捨てる。
    const [old, drawn] = [discarding(0), discarding(held)]

    expect(old.discarded).not.toEqual(drawn.discarded)
    expect(old.numbers).toEqual(drawn.numbers)
    // 捨てる前と後で、手札の番号は 1 つも続かない。
    const hands = old.numbers.map(([hand]) => hand ?? [])
    const [handBefore, handAfter] = [[...hands].reverse().find((hand) => hand.length === held + 1) ?? [], hands.at(-1) ?? []]
    expect(handBefore).toHaveLength(held + 1)
    expect(handAfter).toHaveLength(held)
    expect(handAfter.filter((id) => handBefore.includes(id))).toEqual([])
  })

  const EXTRACTING_NAME = 'テスト・部屋の抜き出してシャッフル'

  // 総合ルール 第2部 第21章 3-1（ADR-0079）。
  it('山札から抜き出してからシャッフルする効果は、どの位置を抜き出しても、両方に届く番号が同じになる（#95）', () => {
    const EXTRACTING: Card = defineStrategy({
      name: EXTRACTING_NAME,
      level: 0,
      effect: function* () {
        const found = yield* chooseAtMostOneFromLibrary(() => true)
        if (found !== undefined) yield* placeOnSquare(found, { row: 0, column: 0 }, 'リリースして置く')
        yield* shuffleLibrary()
      },
    })
    const { outcome, acting } = playingStrategy(deckSource({ ...CARDS, 'TEST-S': EXTRACTING }), EXTRACTING_NAME)

    /** 候補の位置を答えて、両方に届いた番号と、抜き出されたカードを返す。 */
    function extracting(answer: number) {
      const done = send(outcome.rooms, acting, { kind: '選ぶ', answer })
      const numbers = [acting, otherOf(acting)].map((participant) => {
        const message = boardMessage(done.deliveries, participant)
        // 前提: 抜き出した直後の、シャッフルする前の盤面が含まれる。
        expect(message.eventBreaks?.some(({ squares }) => squares.flat().length === 1)).toBe(true)

        return [...(message.eventBreaks ?? []), message.perspective].map(({ zones, squares }) => [
          (['先攻', '後攻'] as const).map((seat) =>
            (['プランゾーン', '山札'] as const).map((zone) => zones[seat][zone].map(({ trackingId }) => trackingId)),
          ),
          squares.flat().map(({ trackingId }) => trackingId),
        ])
      })
      const found = stateOf(done.rooms).squares.flat().map(({ id }) => id)

      return { numbers, found }
    }
    const [top, middle, bottom] = [extracting(0), extracting(5), extracting(10)]

    expect(new Set([top, middle, bottom].map(({ found }) => found.join())).size).toBe(3)
    expect(middle.numbers).toEqual(top.numbers)
    expect(bottom.numbers).toEqual(top.numbers)
  })

  /** 部屋の盤面を差し替える。確認したい局面まで、手を重ねて進めなくて済むようにする。 */
  function inject(rooms: Rooms, change: (state: DuelState) => DuelState): Rooms {
    const room = roomOf(rooms, 'あ')
    if (room?.duel === undefined) throw new Error('デュエルが始まっているはずだった')

    return new Map(rooms).set(room.code, { ...room, duel: { ...room.duel, state: change(room.duel.state) } })
  }

  const stateOf = (rooms: Rooms): DuelState => roomOf(rooms, 'あ')?.duel?.state as DuelState

  /** `done` が真になるまで放棄を続け、最後の手の結果を返す。`seatOfA` は参加者「あ」の席。 */
  function passingUntil(rooms: Rooms, seatOfA: string, done: (state: DuelState) => boolean): RoomOutcome {
    let current = rooms
    for (let count = 0; count < 30; count += 1) {
      const outcome = send(current, participantAt(stateOf(current).turn.priority, seatOfA), PASS)
      if (done(stateOf(outcome.rooms))) return outcome
      current = outcome.rooms
    }
    throw new Error('条件を満たすまで進まなかった')
  }

  const INJECTED = defineUnit({ name: 'テスト・部屋の置いたユニット', level: 1, bp: 1000, sp: 1000 })
  const injectedOf = (id: string, owner: Player) => instantiate({ id, card: INJECTED, owner })

  const HOPE_POOL: Readonly<Record<string, Card>> = Object.fromEntries(
    Array.from({ length: 15 }, (_, index) => [
      `TEST-H${index}`,
      defineUnit({
        name: `テスト・部屋の希望${index}`,
        level: 0,
        bp: 100,
        sp: 100,
        abilities: [
          hope(function* (duel) {
            yield* damagePlayer(duel.controller === '先攻' ? '後攻' : '先攻', 10)
          }),
        ],
      }),
    ]),
  )

  // 総合ルール 第3部 第19章 1
  it('希望ステップで表向きに置いた盤面は、両方に届く', () => {
    const ready = readyToAct(passUntil(started(deckSource(HOPE_POOL)), 'スマッシュフェイズ'))
    const seatOfA = boardOf(ready.deliveries, 'あ').viewer
    const { active } = stateOf(ready.rooms).turn
    const rooms = inject(ready.rooms, (state) => putOnSquare(state, { row: 1, column: 1 }, injectedOf('置いた', active)))
    const smashed = send(rooms, participantAt(active, seatOfA), {
      kind: '行動する',
      action: { kind: 'スマッシュする', unit: '置いた' },
    })
    const hoped = passingUntil(smashed.rooms, seatOfA, ({ smashJudgments }) => smashJudgments[0]?.step === '希望ステップ')

    for (const participant of ['あ', 'い'] as const) {
      const message = boardMessage(hoped.deliveries, participant)
      const [placed] = message.eventBreaks ?? []
      const cards = placed?.zones[opponentSeatOf(active)].スマッシュゾーン ?? []

      // 「希望」の解決より前の盤面である。
      expect(message.perspective.log[(placed?.logLength ?? 0) - 1]?.event.kind).toBe('希望ステップでめくった')

      expect(cards.filter((card) => card.kind === '見えている')).toHaveLength(1)
    }
  })

  // 総合ルール 第3部 第13章 2、第4部 第14章 2
  it('バトルダメージの応酬の後で捨札に置かれる前の盤面は、両方に届く', () => {
    const ready = readyToAct(passUntil(started(), 'メインフェイズ'))
    const seatOfA = boardOf(ready.deliveries, 'あ').viewer
    const square = { row: 0, column: 1 } as const
    const rooms = inject(ready.rooms, (state) =>
      putOnSquare(putOnSquare(state, square, injectedOf('攻撃された', '後攻')), square, injectedOf('攻撃した', '先攻')),
    )
    const exchanged = passingUntil(rooms, seatOfA, ({ battles }) => battles[0]?.step === '第２ダメージステップ')

    for (const participant of ['あ', 'い'] as const) {
      const message = boardMessage(exchanged.deliveries, participant)
      const [damaged] = message.eventBreaks ?? []

      expect(damaged?.squares.flat().map(({ damage }) => damage)).toEqual([1000, 1000])
      expect(message.perspective.squares.flat()).toEqual([])
    }
  })

  // 総合ルール 第4部 第14章 2（ADR-0081）。
  it('フェイズの切れ目とフェイズの中の盤面が 1 つの手に並ぶと、両方に抜けも重複もなく届き、番号が続く', () => {
    const ready = readyToAct(passUntil(started(), 'メインフェイズ'))
    const seatOfA = boardOf(ready.deliveries, 'あ').viewer
    const { active, passedBy } = stateOf(ready.rooms).turn
    // 非アクティブプレイヤーが放棄した後なので、次の放棄でフェイズが変化する。その後に、ダメージが BP 以上の
    // ユニットの捨札と、スマッシュ判定が起きる。
    expect(passedBy).toBeDefined()
    const rooms = inject(ready.rooms, (state) => {
      const survivor = putOnSquare(state, { row: 0, column: 2 }, injectedOf('残る', active))
      const damaged = putOnSquare(survivor, { row: 0, column: 0 }, { ...injectedOf('捨てられる', active), damage: 1000 })
      return { ...damaged, damage: { ...damaged.damage, [opponentSeatOf(active)]: 1000 } }
    })
    const waiting = participantAt(stateOf(rooms).turn.priority, seatOfA)
    const applied = applyWithAnswers(stateOf(rooms), { kind: '優先権を放棄する' }, [])
    if (applied.kind !== '進んだ') throw new Error('放棄が終わるはずだった')
    const outcome = send(rooms, waiting, PASS)

    const last = applied.state.log.length
    const expected = {
      phase: applied.phaseBreaks.map(({ log }) => log.length),
      event: applied.eventBreaks.map(({ log }) => log.length).filter((length) => length < last),
    }
    expect(expected.phase).toHaveLength(1)
    expect(expected.event.length).toBeGreaterThan(0)

    for (const participant of ['あ', 'い'] as const) {
      const message = boardMessage(outcome.deliveries, participant)
      const phases = message.phaseBreaks ?? []

      expect(phases.map(({ log }) => log.length)).toEqual(expected.phase)
      expect(logLengthsOf(message)).toEqual(expected.event)
      expect(message.perspective.log.length).toBe(last)

      const survivorNumbers = [...phases, ...(message.eventBreaks ?? []), message.perspective].map(
        ({ squares }) => squares.flat().find(({ damage }) => damage === 0)?.trackingId,
      )
      expect(survivorNumbers[0]).toBeDefined()
      expect(new Set(survivorNumbers).size).toBe(1)
    }
  })

  it('入り直した時は、選んでいる途中でも、行動が終わった後でも、途中の盤面は空', () => {
    const { outcome, done, acting, other } = stepping()

    for (const rooms of [outcome.rooms, done.rooms]) {
      for (const participant of [acting, other]) {
        const again = send(rooms, participant, entering(CODE))
        expect(boardMessage(again.deliveries, participant).eventBreaks).toEqual([])
      }
    }
  })

  // ADR-0018。置き場に書くのは行動と答えだけで、途中の盤面は打ち直せば同じものが並ぶ。
  it('置き場の記録は変化せず、記録から打ち直した盤面は打った盤面と同じで、立て直した後の最初の盤面の途中の盤面は空', () => {
    const { done, acting } = stepping()
    const written = done.records.find((each) => each.kind === '打たれた')
    if (written?.kind !== '打たれた') throw new Error('打たれた記録があるはずだった')
    expect(Object.keys(written).sort()).toEqual(['action', 'answers', 'code', 'kind'])

    // この手より前の記録は、同じ対戦をエンジンだけでたどって作成する。
    const begun = started(STEPPING_DECKS).records.find((each) => each.kind === '始まった')
    if (begun?.kind !== '始まった') throw new Error('始まった記録があるはずだった')
    const [first, second] = [STEPPING_DECKS.from(begun.decks[0]), STEPPING_DECKS.from(begun.decks[1])]
    if (first === undefined || second === undefined) throw new Error('デッキを取得できるはずだった')
    const prepared = prepareDuel({ decks: [first.cards, second.cards], seed: begun.seed })
    if (prepared.kind !== '準備完了') throw new Error('準備できるはずだった')

    let state: DuelState = prepared.state
    const steps: { action: LegalAction; answers: ChoiceAnswer[] }[] = []
    const isWritten = (action: LegalAction) => JSON.stringify(action) === JSON.stringify(written.action)
    while (!legalActions(state).some(isWritten)) {
      expect(steps.length).toBeLessThan(400)
      const pass = legalActions(state).find((action) => action.kind === '優先権を放棄する')
      if (pass === undefined) throw new Error('放棄できるはずだった')
      const answers: ChoiceAnswer[] = []
      for (;;) {
        const progress = applyWithAnswers(state, pass, answers)
        if (progress.kind === '進んだ') {
          state = progress.state
          break
        }
        answers.push(0)
      }
      steps.push({ action: pass, answers })
    }
    steps.push({ action: written.action, answers: [...written.answers] })

    const restored = restore([{ ...begun, kind: '読めた', steps }], STEPPING_DECKS)
    expect(restored.get(CODE)?.duel?.state).toEqual(roomOf(done.rooms, acting)?.duel?.state)
    const again = send(restored, acting, entering(CODE))
    expect(boardMessage(again.deliveries, acting).eventBreaks).toEqual([])
  })
})

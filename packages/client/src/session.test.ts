import { describe, expect, it } from 'vitest'
import type { DuelEvent, ToClient, WireChoice, WirePerspective } from '@revolution/engine'
import { applyMessage, connecting, roomOf, screenPreferencesOf, sessionAfterLinkChange } from './session.js'
import type { Session } from './session.js'
import { effectBegun, unitDamaged, withEvents } from './act-test-support.js'
import { emptyBoard, instance, logged, unitFace } from './test-support.js'
import { boardView, logLines } from './view-model.js'

/**
 * 届いたものを畳むところ（ADR-0010）。
 *
 * クライアントで確かめられるのはここまでである。ルールの判断はいっさい持たないので、
 * 「この盤面ならこの手が行える」を見ることはできないし、見てはならない。見るのは「届いたものが
 * どう画面に出る形になるか」だけである。
 */

/** 盤面の中身は畳むところに関係しないので、何ターン目かだけを違えて区別する。 */
function board(turn: number): WirePerspective {
  const empty = emptyBoard('先攻')
  return { ...empty, turn: { ...empty.turn, number: turn } }
}

/** ログを積んだ盤面。中身は問わないので、同じできごとを繰り返して使う。 */
function boardWithLog(turn: number, count: number): WirePerspective {
  const event: DuelEvent = { kind: 'バトルが終わった' }
  return { ...board(turn), log: logged(Array.from({ length: count }, () => event)) }
}

const CHOICE: WireChoice = {
  player: '先攻',
  purpose: '効果の対象',
  mayDecline: false,
  answered: 0,
  mayGoBack: true,
  mayCancel: true,
  candidates: [{ kind: '見えていない', at: undefined }, { kind: '見えている', card: 'あるカード' }],
}

/** 届いたものを順に畳む。 */
function fold(...messages: readonly ToClient[]): Session {
  return messages.reduce((session, message) => applyMessage(session, message), connecting())
}

const ROOM = 'あいことば'

const SEATED: ToClient = {
  kind: '席についた',
  seat: '先攻',
  room: ROOM,
  opponent: { kind: '人間', name: 'あいて' },
  own: 'わたし',
}

describe('届いたものを畳む', () => {
  it('繋いだ直後は、まだ何も届いていない', () => {
    expect(connecting()).toEqual({ stage: { kind: '繋いでいる' }, refusal: undefined })
  })

  /** #175。どの部屋にもいない間は、開いている部屋が届く。 */
  it('ロビーが届いたら、ロビーにいる', () => {
    const rooms = [
      {
        code: ROOM,
        name: 'てすとのへや',
        status: '相手を待っている',
        cpu: false,
        occupants: ['ぬし'],
        rules: { format: '構築戦', restriction: { kind: '制限なし' } },
      },
    ] as const

    const presets = [{ id: '既製1', name: 'ひとつめ' }] as const

    const restrictions = [{ id: 'リスト1', name: 'テストのリスト', limits: [{ name: 'テスト・カード', limit: 0 }] }] as const

    expect(fold({ kind: 'ロビー', rooms, presets, chosen: 'デッキ1', cpuChosen: 'デッキ2', restrictions, own: 'ぬし' }).stage).toEqual({
      kind: 'ロビー',
      rooms,
      presets,
      chosen: 'デッキ1',
      cpuChosen: 'デッキ2',
      restrictions,
      own: 'ぬし',
    })
  })

  /**
   * 画面とサーバは別々に配られ、同時には入れ替わらない（ADR-0013、ADR-0015）。サーバが古い
   * 間、選べる禁止／制限リストは付いてこない。
   */
  it('選べる禁止／制限リストが届かなくても、ロビーにいる。選べるものが無いだけである', () => {
    const old = { kind: 'ロビー', rooms: [], presets: [] } as unknown as ToClient

    expect(fold(old).stage).toEqual({ kind: 'ロビー', rooms: [], presets: [], chosen: undefined, cpuChosen: undefined, restrictions: [], own: '' })
  })

  /** 古いサーバは `own` を送らない。この端末が名前を決める画面で入れた名前で補う。 */
  it('ロビーに自分の名前が付いてこなければ、この端末で決めた名前で補う', () => {
    const old = { kind: 'ロビー', rooms: [], presets: [] } as unknown as ToClient

    expect(applyMessage(connecting(), old, 'ここで決めた').stage).toMatchObject({ kind: 'ロビー', own: 'ここで決めた' })
  })

  it('相手を待っていると言われたら、待っている', () => {
    expect(fold({ kind: '相手を待っている', room: ROOM }).stage).toEqual({ kind: '相手を待っている', room: ROOM })
  })

  /**
   * #175。繋ぎ直す時に入り直す先である（`connection.ts`）。合言葉を決めるのはサーバ
   * （部屋を作った時）なので、届いたものから覚えるほかに知る手立てが無い。
   */
  it('いる部屋の合言葉が分かる', () => {
    expect(roomOf(fold({ kind: '相手を待っている', room: ROOM }))).toBe(ROOM)
    expect(roomOf(fold(SEATED))).toBe(ROOM)
  })

  it('ロビーにいる間は、入り直す先が無い', () => {
    expect(roomOf(fold({ kind: 'ロビー', rooms: [], presets: [], chosen: undefined, cpuChosen: undefined, restrictions: [], own: 'ぬし' }))).toBeUndefined()
    expect(roomOf(connecting())).toBeUndefined()
  })

  /** #175。投げ出せる対戦かは、相手が誰かで決まる（`server` の `room.ts` の `canLeave`）。 */
  it('誰と打っているかが分かる', () => {
    const stage = fold({ ...SEATED, opponent: { kind: 'CPU' } }).stage
    if (stage.kind !== '打っている') throw new Error('打っているはずだった')

    expect(stage.opponent).toEqual({ kind: 'CPU' })
  })

  /** ADR-0020。人が相手なら、誰と打っているかが名前で分かる。 */
  it('人が相手なら、その表示名も届く', () => {
    const stage = fold(SEATED).stage
    if (stage.kind !== '打っている') throw new Error('打っているはずだった')

    expect(stage.opponent).toEqual({ kind: '人間', name: 'あいて' })
  })

  /** ADR-0020・ADR-0027。対戦画面のプレイヤーの枠に出す、自分の表示名。 */
  it('自分の表示名が届く', () => {
    const stage = fold(SEATED).stage
    if (stage.kind !== '打っている') throw new Error('打っているはずだった')

    expect(stage.own).toBe('わたし')
  })

  /**
   * `own` は新しく足した項目なので、画面が先に配られた時、古いサーバは
   * 送らない。届かなければ、この端末が名前を決める画面で入れた名前で補う。
   */
  it('own が届かなくても、この端末で決めた名前で補う', () => {
    const old = { ...SEATED, own: undefined } as unknown as ToClient
    const session = applyMessage(connecting(), old, 'ローカルの名前')
    if (session.stage.kind !== '打っている') throw new Error('打っているはずだった')

    expect(session.stage.own).toBe('ローカルの名前')
  })

  it('own も、補う名前も無ければ、空欄のままにする', () => {
    const old = { ...SEATED, own: undefined } as unknown as ToClient
    const session = applyMessage(connecting(), old)
    if (session.stage.kind !== '打っている') throw new Error('打っているはずだった')

    expect(session.stage.own).toBe('')
  })

  /** #175。席についた時点では相手も繋がっている。変わったらそう届く。 */
  it('相手は繋がっているものとして始まる', () => {
    const stage = fold(SEATED).stage
    if (stage.kind !== '打っている') throw new Error('打っているはずだった')

    expect(stage.opponentConnected).toBe(true)
  })

  it('相手の繋がりが切れたら、そう覚える', () => {
    const stage = fold(SEATED, { kind: '相手の繋がり', connected: false }).stage
    if (stage.kind !== '打っている') throw new Error('打っているはずだった')

    expect(stage.opponentConnected).toBe(false)
  })

  // 自分が繋ぎ直すと、サーバが入り直させた `席についた` と今の繋がりの後に、画面が送った `部屋に入る` の返事の
  // `席についた` がもう一度届く。サーバは変化していない繋がりを送り直さない。
  it('同じ部屋の同じ席に入り直しても、相手の繋がりは覚えている値のまま', () => {
    const stage = fold(SEATED, { kind: '相手の繋がり', connected: false }, SEATED).stage
    if (stage.kind !== '打っている') throw new Error('打っているはずだった')

    expect(stage.opponentConnected).toBe(false)
  })

  it('別の部屋で席についた時は、相手は繋がっているものとして始まる', () => {
    const stage = fold(SEATED, { kind: '相手の繋がり', connected: false }, { ...SEATED, room: 'べつのへや' } as ToClient).stage
    if (stage.kind !== '打っている') throw new Error('打っているはずだった')

    expect(stage.opponentConnected).toBe(true)
  })

  /** 盤面が届いても消えない。繋がりは 1 つ前の行動についてのことではない。 */
  it('相手の繋がりは、盤面が届いても残る', () => {
    const stage = fold(SEATED, { kind: '相手の繋がり', connected: false }, {
      kind: '盤面',
      perspective: board(1),
      actions: [],
      passOutcome: undefined,
    }).stage
    if (stage.kind !== '打っている') throw new Error('打っているはずだった')

    expect(stage.opponentConnected).toBe(false)
  })

  /**
   * エリアのシート（スマートフォン）は、開いた時点の選択を参照で覚え、同じ参照のうちは開いたままにする
   * （`phone-area.ts` の `areaSheetOf`）。相手の繋がりの知らせで選択が作り直されると、読んでいる途中でシートが閉じる。
   */
  it('相手の繋がりを受けても、選択は同じ参照のまま保たれる', () => {
    const asked = fold(SEATED, { kind: '選んでほしい', choice: CHOICE })
    const asking = asked.stage
    if (asking.kind !== '打っている') throw new Error('打っているはずだった')

    const stage = applyMessage(asked, { kind: '相手の繋がり', connected: false }).stage
    if (stage.kind !== '打っている') throw new Error('打っているはずだった')

    expect(stage.choice).toBe(asking.choice)
    expect(stage.choice).toBe(CHOICE)
    expect(stage.opponentConnected).toBe(false)
  })

  it('席についたら、盤面が届く前でも席は分かる', () => {
    const stage = fold(SEATED).stage
    if (stage.kind !== '打っている') throw new Error('打っているはずだった')

    expect(stage.seat).toBe('先攻')
    expect(stage.board).toBeUndefined()
  })

  it('盤面と行える手は一緒に届く', () => {
    const stage = fold(SEATED, {
      kind: '盤面',
      perspective: board(1),
      actions: [{ kind: '優先権を放棄する' }],
      passOutcome: undefined,
    }).stage
    if (stage.kind !== '打っている') throw new Error('打っているはずだった')

    expect(stage.board).toEqual(board(1))
    expect(stage.actions).toEqual([{ kind: '優先権を放棄する' }])
  })

  /**
   * 行える手を数えるのはサーバである（ADR-0010）。届いたものをそのまま持つだけで、優先権を
   * 持っていないほうには空で届く（`server` の `room.ts` の `boards`）。
   */
  it('行える手が空なら、行えることは無い', () => {
    const stage = fold(SEATED, { kind: '盤面', perspective: board(1), actions: [], passOutcome: undefined }).stage
    if (stage.kind !== '打っている') throw new Error('打っているはずだった')

    expect(stage.actions).toEqual([])
  })

  // #134。相手が選んでいることは、選ばないほうの盤面にだけ含まれる（`server` の `room.ts` の `boards`）。
  it('相手が選んでいると知らされた盤面ではそれを覚え、含まれない盤面（古いサーバを含む）では忘れる', () => {
    const told = fold(SEATED, { kind: '盤面', perspective: board(1), actions: [], passOutcome: undefined, opponentChoosing: true }).stage
    const after = fold(
      SEATED,
      { kind: '盤面', perspective: board(1), actions: [], passOutcome: undefined, opponentChoosing: true },
      { kind: '盤面', perspective: board(1), actions: [], passOutcome: undefined },
    ).stage
    if (told.kind !== '打っている' || after.kind !== '打っている') throw new Error('打っているはずだった')

    expect(told.opponentChoosing).toBe(true)
    expect(after.opponentChoosing).toBe(false)
  })

  it('選んでほしいと言われたら、候補を覚える', () => {
    const stage = fold(SEATED, { kind: '選んでほしい', choice: CHOICE }).stage
    if (stage.kind !== '打っている') throw new Error('打っているはずだった')

    expect(stage.choice).toEqual(CHOICE)
  })

  /**
   * 選んでいる間は行えることが無い。サーバも `選ぶのを待っている` として断る（`room.ts` の
   * `act`）ので、1 つ前の盤面と一緒に届いた手を並べ続けてはならない（#14 の完了条件）。
   */
  it('選んでほしいと言われたら、行える手は消える', () => {
    const acting = fold(SEATED, {
      kind: '盤面',
      perspective: board(1),
      actions: [{ kind: '優先権を放棄する' }],
      passOutcome: undefined,
    })

    const stage = applyMessage(acting, { kind: '選んでほしい', choice: CHOICE }).stage
    if (stage.kind !== '打っている') throw new Error('打っているはずだった')

    expect(stage.actions).toEqual([])
  })

  /** 選び終われば盤面が動く。答えるものはもう無い。 */
  it('盤面が届いたら、選ぶことは終わっている', () => {
    const stage = fold(SEATED, { kind: '選んでほしい', choice: CHOICE }, {
      kind: '盤面',
      perspective: board(2),
      actions: [],
      passOutcome: undefined,
    }).stage
    if (stage.kind !== '打っている') throw new Error('打っているはずだった')

    expect(stage.choice).toBeUndefined()
  })

  it('入り直して席についたら、前の盤面は残らない', () => {
    const played = fold(SEATED, { kind: '盤面', perspective: board(1), actions: [], passOutcome: undefined })
    const stage = applyMessage(played, SEATED).stage
    if (stage.kind !== '打っている') throw new Error('打っているはずだった')

    expect(stage.board).toBeUndefined()
  })
})

/**
 * この盤面で新しく届いたできごと（#104）。カットインが読む分で、盤面の中身そのものは
 * 問わないので、ログの長さの変化だけを見る。
 */
describe('この盤面で新しく届いたできごと', () => {
  it('最初の盤面では、まだ何も新しくない', () => {
    const stage = fold(SEATED, { kind: '盤面', perspective: boardWithLog(1, 2), actions: [], passOutcome: undefined }).stage
    if (stage.kind !== '打っている') throw new Error('打っているはずだった')

    expect(stage.fresh).toEqual([])
  })

  it('増えた分だけが新しく届いたことになる', () => {
    const stage = fold(
      SEATED,
      { kind: '盤面', perspective: boardWithLog(1, 2), actions: [], passOutcome: undefined },
      { kind: '盤面', perspective: boardWithLog(2, 5), actions: [], passOutcome: undefined },
    ).stage
    if (stage.kind !== '打っている') throw new Error('打っているはずだった')

    expect(stage.fresh).toEqual(boardWithLog(2, 5).log.slice(2))
  })

  // ADR-0009。入り直しても最初の盤面から届くので、それまでの履歴を演出し直してはならない。
  it('入り直して席についたら、空に戻る', () => {
    const played = fold(SEATED, { kind: '盤面', perspective: boardWithLog(1, 3), actions: [], passOutcome: undefined })
    const stage = applyMessage(played, SEATED).stage
    if (stage.kind !== '打っている') throw new Error('打っているはずだった')

    expect(stage.fresh).toEqual([])
  })

  // ADR-0008。やり直すとログが短くなることがあるが、その時は何も演出しない。
  it('ログが短くなっていたら、新しく届いた分は無い', () => {
    const stage = fold(
      SEATED,
      { kind: '盤面', perspective: boardWithLog(1, 5), actions: [], passOutcome: undefined },
      { kind: '盤面', perspective: boardWithLog(2, 2), actions: [], passOutcome: undefined },
    ).stage
    if (stage.kind !== '打っている') throw new Error('打っているはずだった')

    expect(stage.fresh).toEqual([])
  })

  // 選んでいる間に新しいできごとが増えることは無い（盤面が動いていないため）。参照が変わら
  // なければ、同じカットインを出し直すことも無い。
  it('選んでほしいが届いても、新しく届いた分は変わらない', () => {
    const acting = fold(SEATED, { kind: '盤面', perspective: boardWithLog(1, 2), actions: [], passOutcome: undefined })
    const before = acting.stage.kind === '打っている' ? acting.stage.fresh : undefined

    const stage = applyMessage(acting, {
      kind: '選んでほしい',
      choice: { player: '先攻', purpose: '効果の対象', mayDecline: false, answered: 0, mayGoBack: true, mayCancel: true, candidates: [] },
    }).stage
    if (stage.kind !== '打っている') throw new Error('打っているはずだった')

    expect(stage.fresh).toBe(before)
  })
})

describe('断られたこと', () => {
  it('断られた理由を覚える', () => {
    expect(fold(SEATED, { kind: '行えなかった', reason: '優先権が無い' }).refusal).toBe('優先権が無い')
  })

  /** 席につく前にも断られる。3 人目が入ろうとした場合がこれにあたる（`room.ts` の `enter`）。 */
  it('席につく前に断られても覚える', () => {
    const session = fold({ kind: '行えなかった', reason: '部屋がいっぱい' })

    expect(session.stage).toEqual({ kind: '繋いでいる' })
    expect(session.refusal).toBe('部屋がいっぱい')
  })

  it('盤面が動いたら消える', () => {
    const refused = fold(SEATED, { kind: '行えなかった', reason: '行えない行動' })

    const advanced = applyMessage(refused, { kind: '盤面', perspective: board(2), actions: [], passOutcome: undefined })

    expect(advanced.refusal).toBeUndefined()
  })
})

/** ADR-0020。名前を決めるまで、ほかへは進めない。 */
describe('名前を決める', () => {
  it('尋ねられたら、名前を決めるところにいる', () => {
    const session = fold({ kind: '名前を決めてほしい', current: undefined, reason: undefined })

    expect(session.stage).toEqual({ kind: '名前を決める', current: undefined, reason: undefined })
  })

  /** 断られた理由は名前についてのものである。1 つ前に送った手のことと混ざらない。 */
  it('通らなかった理由は、名前のところに出る', () => {
    const session = fold({ kind: '名前を決めてほしい', current: 'ふるいなまえ', reason: '使えない文字が入っています' })
    if (session.stage.kind !== '名前を決める') throw new Error('名前を決めるところにいるはずだった')

    expect(session.stage.reason).toBe('使えない文字が入っています')
    expect(session.stage.current).toBe('ふるいなまえ')
    expect(session.refusal).toBeUndefined()
  })

  /** 決まればロビーが届く。次に何が届くかを決めるのはサーバである（ADR-0010）。 */
  it('ロビーが届けば、そこから出る', () => {
    const session = fold({ kind: '名前を決めてほしい', current: undefined, reason: undefined }, {
      kind: 'ロビー',
      rooms: [],
      presets: [],
      chosen: undefined,
      cpuChosen: undefined,
      restrictions: [],
      own: 'ぬし',
    })

    expect(session.stage).toEqual({ kind: 'ロビー', rooms: [], presets: [], chosen: undefined, cpuChosen: undefined, restrictions: [], own: 'ぬし' })
  })
})

/** ADR-0021。デッキを組むのに要るものは、どの場面にいても覚えておく。 */
describe('デッキを組むのに要るもの', () => {
  const POOL = [
    {
      key: 'テストの識別子',
      face: {
        type: 'ストラテジー',
        name: 'テスト・プールのストラテジー',
        level: 0,
        colors: [],
        stars: 0,
        reverseStars: 0,
        attributes: [],
        keywords: [],
        text: [],
      },
      expansions: [],
    },
  ] as const

  const DECKS = [{ id: 'デッキ1', name: 'くみかけ', description: '', cards: ['テストの識別子'] }] as const

  const LOBBY: ToClient = { kind: 'ロビー', rooms: [], presets: [], chosen: undefined, cpuChosen: undefined, restrictions: [], own: 'ぬし' }

  /** ログインを持たない立て方では届かない。届いていないことが、組めないことである。 */
  it('繋いだ直後は、プールも自分のデッキも無い', () => {
    const session = connecting()

    expect(session.pool).toBeUndefined()
    expect(session.ownedDecks).toBeUndefined()
    expect(session.saved).toBeUndefined()
    expect(session.checked).toBeUndefined()
  })

  it('届いたプールと自分のデッキを覚える', () => {
    const session = fold({ kind: 'カードプール', cards: POOL }, { kind: '自分のデッキ', decks: DECKS })

    expect(session.pool).toEqual(POOL)
    expect(session.ownedDecks).toEqual(DECKS)
  })

  /** 名前を決めた後に 1 度しか届かない。場面が変わるたびに落とすと、届き直さない。 */
  it('ロビーに出ても、席についても、盤面が届いても残る', () => {
    const session = fold(
      { kind: 'カードプール', cards: POOL },
      { kind: '自分のデッキ', decks: DECKS },
      LOBBY,
      { kind: '相手を待っている', room: ROOM },
      SEATED,
      { kind: '盤面', perspective: board(1), actions: [], passOutcome: undefined },
      { kind: '選んでほしい', choice: CHOICE },
      { kind: '名前を決めてほしい', current: 'わたし', reason: undefined },
    )

    expect(session.pool).toEqual(POOL)
    expect(session.ownedDecks).toEqual(DECKS)
  })

  it('自分のデッキは、届き直したものに置き換わる', () => {
    const session = fold({ kind: '自分のデッキ', decks: DECKS }, { kind: '自分のデッキ', decks: [] })

    expect(session.ownedDecks).toEqual([])
  })

  /** 新しく作ったデッキの識別子は、保存した返事で初めて分かる。 */
  it('保存したデッキと、規定を満たしていない点を覚える', () => {
    // 総合ルール 第3部 第1章 3-1（ADR-0006）
    const violations = [{ kind: '枚数不足', count: 1, minimum: 60 }] as const

    const session = fold({ kind: 'デッキを保存した', deck: DECKS[0], violations })

    expect(session.saved).toEqual({ deck: DECKS[0].id, violations })
  })

  /** ADR-0026。保存した 1 件だけが差し替わり、他のデッキの内容には触らない。 */
  it('保存すると、その 1 件だけが自分のデッキに反映される', () => {
    const other = { id: 'デッキ2', name: 'べつのデッキ', description: '', cards: [] } as const
    const changed = { ...DECKS[0], name: 'なおしたくみかけ' }

    const session = fold(
      { kind: '自分のデッキ', decks: [DECKS[0], other] },
      { kind: 'デッキを保存した', deck: changed, violations: [] },
    )

    expect(session.ownedDecks).toEqual([changed, other])
  })

  /** ADR-0026。新しく作った時は、届いている一覧の末尾に足す。 */
  it('新しく作ったデッキは、自分のデッキの末尾に足される', () => {
    const created = { id: 'デッキ2', name: 'あたらしいデッキ', description: '', cards: [] } as const

    const session = fold(
      { kind: '自分のデッキ', decks: DECKS },
      { kind: 'デッキを保存した', deck: created, violations: [] },
    )

    expect(session.ownedDecks).toEqual([...DECKS, created])
  })

  /** ADR-0026。消した 1 件だけが自分のデッキから抜け、他のデッキは残る。 */
  it('消すと、その 1 件だけが自分のデッキから消える', () => {
    const other = { id: 'デッキ2', name: 'べつのデッキ', description: '', cards: [] } as const

    const session = fold({ kind: '自分のデッキ', decks: [DECKS[0], other] }, { kind: 'デッキを消した', deck: DECKS[0].id })

    expect(session.ownedDecks).toEqual([other])
  })

  it('確かめた結果は、最後に届いたものになる', () => {
    // 総合ルール 第3部 第1章 3-1（ADR-0006）
    const session = fold(
      { kind: 'デッキを確かめた', violations: [{ kind: '枚数不足', count: 1, minimum: 60 }] },
      { kind: 'デッキを確かめた', violations: [] },
    )

    expect(session.checked).toEqual([])
  })

  it('確かめても保存しても、いる場面は変わらない', () => {
    const before = fold(LOBBY)

    const after = fold(
      LOBBY,
      { kind: 'デッキを確かめた', violations: [] },
      { kind: 'デッキを保存した', deck: DECKS[0], violations: [] },
    )

    expect(after.stage).toEqual(before.stage)
  })
})

/** ADR-0022。共有とレシピ。 */
describe('共有とレシピ', () => {
  const SHARE = {
    id: '共有1',
    key: '公開鍵1',
    recipe: 'かぎ1',
    sharer: 'ぬし',
    name: 'わたしのレシピ',
    description: '',
    visibility: 'リンクを知っている人だけ',
    revoked: false,
    format: '構築戦',
    restriction: undefined,
  } as const

  it('繋いだ直後は、何も届いていない', () => {
    const session = connecting()

    expect(session.myShares).toBeUndefined()
    expect(session.sharedShare).toBeUndefined()
    expect(session.recipeView).toBeUndefined()
    expect(session.recipeList).toBeUndefined()
  })

  it('共有すると、そのままリンクを組み立てる分が届く', () => {
    const session = fold({ kind: '共有した', share: SHARE })

    expect(session.sharedShare).toEqual(SHARE)
  })

  it('自分の共有は、届き直したものに置き換わる', () => {
    const session = fold({ kind: '自分の共有', shares: [SHARE] }, { kind: '自分の共有', shares: [] })

    expect(session.myShares).toEqual([])
  })

  /** 取り消した本人の一覧にだけ、取り消されたものとして残る（ADR-0022）。落とさずにそのまま持つ。 */
  it('取り消された共有も、自分の共有にはそのまま残る', () => {
    const session = fold({ kind: '自分の共有', shares: [{ ...SHARE, revoked: true }] })

    expect(session.myShares).toEqual([{ ...SHARE, revoked: true }])
  })

  it('レシピが見つかれば、その中身と共有が届く', () => {
    const recipe = { key: 'かぎ1', cards: ['TEST-0'], shares: [SHARE] }

    const session = fold({ kind: 'レシピ', recipe })

    expect(session.recipeView).toEqual({ recipe })
  })

  /** 共有が1つも残っていない（全部取り消された）レシピは開けない（ADR-0022）。鍵を知らない時と同じ形。 */
  it('開けないレシピは、中身が無いものとして届く', () => {
    const session = fold({ kind: 'レシピ', recipe: undefined })

    expect(session.recipeView).toEqual({ recipe: undefined })
  })

  it('一覧は、並べ方と一緒に届く', () => {
    const recipes = [{ key: 'かぎ1', name: 'わたしのレシピ', description: '', copies: 3 }]

    const session = fold({ kind: 'レシピの一覧', order: 'コピー数', recipes })

    expect(session.recipeList).toEqual({ order: 'コピー数', recipes })
  })

  /**
   * サーバが先に新しくなると、開いたままの画面には、その画面が知らない種類のものが届く（#285）。
   * 読めないものは捨てる。置く先が無いだけで、いまの画面はそのまま使える。
   */
  it('この画面が知らない種類のものが届いても、何も変わらない', () => {
    const before = fold({ kind: '相手を待っている', room: 'あいことば' })

    const after = applyMessage(before, { kind: 'この画面が知らないもの' } as unknown as ToClient)

    expect(after).toBe(before)
  })

  /** ADR-0083。ログインを持たない立て方と古いサーバからは、画面の好みは届かない。 */
  it('画面の好みが届かなければ、演出を表示する', () => {
    const lobby: ToClient = { kind: 'ロビー', rooms: [], presets: [], chosen: undefined, cpuChosen: undefined, restrictions: [], own: 'ぬし' }

    const session = fold(lobby)

    expect(screenPreferencesOf(session)).toEqual({ skipAnimations: false })
    expect(session.refusal).toBeUndefined()
  })

  it('繋ぎ直すと、前の接続で届いた画面の好みは消える', () => {
    const before = fold({ kind: '画面の好み', preferences: { skipAnimations: true } })

    const cut = sessionAfterLinkChange(before, { kind: '繋ごうとしている', attempt: 1 })
    const reopened = sessionAfterLinkChange(cut, { kind: '繋がっている' })

    expect(reopened.screenPreferences).toBeUndefined()
    expect(screenPreferencesOf(reopened)).toEqual({ skipAnimations: false })
    expect(reopened.stage).toBe(before.stage)
  })

  it('届いた画面の好みは、場面を変更せずに覚え、場面が移っても持ち越す', () => {
    const before = fold({ kind: '相手を待っている', room: 'あいことば' })

    const received = applyMessage(before, { kind: '画面の好み', preferences: { skipAnimations: true } })
    const moved = applyMessage(received, SEATED)

    expect(received.stage).toBe(before.stage)
    expect(screenPreferencesOf(moved)).toEqual({ skipAnimations: true })
  })

  it('共有にまつわるものが届いても、いる場面は変わらない', () => {
    const lobby: ToClient = { kind: 'ロビー', rooms: [], presets: [], chosen: undefined, cpuChosen: undefined, restrictions: [], own: 'ぬし' }
    const before = fold(lobby)

    const after = fold(
      lobby,
      { kind: '共有した', share: SHARE },
      { kind: '自分の共有', shares: [SHARE] },
      { kind: 'レシピ', recipe: undefined },
      { kind: 'レシピの一覧', order: '新着', recipes: [] },
    )

    expect(after.stage).toEqual(before.stage)
  })
})

/**
 * 画面とサーバは別々にデプロイされ、同時には入れ替わらない（ADR-0013、ADR-0015）。新しいサーバと、それより前の画面の組み合わせ。
 */
describe('新しいサーバと古い画面の組み合わせ', () => {
  /**
   * #134。新しいサーバは、盤面のメッセージの直下に `opponentChoosing` を、ログの `命令を実行した` の中に `unitsOnSquares` を、
   * その `instruction`（`向きを変える`）の中に `energy` を含める。それより前の画面（古い画面）は、どれも読まない。
   *
   * 古い画面のコードはこのリポジトリに残していないので、今の画面で、古い画面が読む所が変化しないことを確かめる。今の画面は、
   * 古い画面が読む所をすべて同じように読み、そこに 3 つのプロパティを読む所を追加しただけである。3 つのプロパティを実際の位置に
   * 含めたメッセージと、含めないメッセージ（古い画面が知っている形）とで、席・盤面の表示・操作ログの行が同じになるなら、
   * プロパティが追加されたことで、プロパティを読まない処理（並びの比較や、できごとの丸ごとの比較など）が変化していない。
   * 操作ログは、「全員」と言わない（敵 3 体のうち 2 体に及ぶ）まとめの行になる形にして、数を読む所の違いが出ないようにする。
   */
  it('新しいサーバが追加したプロパティを実際の位置に含めた盤面を、含めない盤面と同じように畳み、同じ表示と操作ログにする', () => {
    const enemies = ['敵1', '敵2', '敵3'].map((id) => instance(id, '後攻', { card: unitFace(`テスト・${id}`) }))
    const energies = ['エネルギー1', 'エネルギー2'].map((id) => instance(id, '先攻', { card: unitFace(`テスト・${id}`) }))
    const empty = board(1)
    const before: WirePerspective = {
      ...empty,
      squares: empty.squares.map((cards, at) => (at >= 6 ? [enemies[at - 6]!] : cards)),
      zones: { ...empty.zones, 先攻: { ...empty.zones.先攻, エネルギーゾーン: energies.map((card) => ({ kind: '見えている' as const, instance: card })) } },
    }
    const begun = effectBegun(before, '先攻', undefined, 'プレイ')
    const damaged = [enemies[0]!, enemies[1]!].reduce((current, enemy) => unitDamaged(current, '先攻', enemy.id, 500), begun)
    const resolved = energies.reduce(
      (current, energy) => withEvents(current, { kind: '命令を実行した', controller: '先攻', instruction: { kind: '向きを変える', card: energy.id, orientation: 'フリーズ' } }),
      damaged,
    )
    // サーバが付けるのと同じ位置（ログの `命令を実行した` の中）に、実行する前にスクエアにいたユニットの数（ユニットの行）と、
    // エネルギーだったこと（エネルギーの向きの行）を含める。
    const counted: WirePerspective = {
      ...resolved,
      log: resolved.log.map((entry) => {
        const { event } = entry
        if (event.kind !== '命令を実行した') return entry
        if (event.instruction.kind === 'ユニットにダメージを与える') return { ...entry, event: { ...event, unitsOnSquares: { 先攻: 0, 後攻: 3 } } }
        if (event.instruction.kind === '向きを変える') return { ...entry, event: { ...event, instruction: { ...event.instruction, energy: true as const } } }
        return entry
      }),
    }
    const plain: ToClient = { kind: '盤面', perspective: resolved, actions: [], passOutcome: undefined }
    const added = { kind: '盤面', perspective: counted, actions: [], passOutcome: undefined, opponentChoosing: true } as ToClient

    // 効果の前の盤面に続けて届ける。新しく届いたできごと（`fresh`）も比べるためである。
    const first: ToClient = { kind: '盤面', perspective: before, actions: [], passOutcome: undefined }
    const [withAdded, withoutAdded] = [fold(SEATED, first, added).stage, fold(SEATED, first, plain).stage]
    if (withAdded.kind !== '打っている' || withoutAdded.kind !== '打っている') throw new Error('打っているはずだった')
    const { opponentChoosing: _told, board: addedBoard, fresh: addedFresh, ...addedRest } = withAdded
    const { opponentChoosing: _none, board: plainBoard, fresh: plainFresh, ...plainRest } = withoutAdded
    // 新しく届いたできごとは、追加したプロパティを除けば同じである。
    const withoutAddedProperties = (entries: typeof addedFresh) =>
      entries.map(({ event, ...entry }) => {
        if (event.kind !== '命令を実行した') return { ...entry, event }
        const { unitsOnSquares: _count, ...rest } = event
        const { energy: _energy, ...instruction } = rest.instruction as typeof rest.instruction & { readonly energy?: true }
        return { ...entry, event: { ...rest, instruction } }
      })

    expect(addedRest).toEqual(plainRest)
    expect(addedFresh).toHaveLength(plainFresh.length)
    expect(withoutAddedProperties(addedFresh)).toEqual(withoutAddedProperties(plainFresh))
    expect(boardView(addedBoard!)).toEqual(boardView(plainBoard!))
    const lines = (shown: WirePerspective) => logLines(shown).map(({ text }) => text)
    expect(lines(addedBoard!)).toEqual(lines(plainBoard!))
    expect(lines(addedBoard!)).toEqual(expect.arrayContaining(['敵2体に500ダメージ', '自分のエネルギー2枚をフリーズ']))
  })
})

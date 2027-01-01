import { describe, expect, it } from 'vitest'
import { ZONE_PLACE_ACTIONS, ZONE_PLACE_SPECS, indexOfSquare } from '@revolution/engine'
import type {
  DefeatCondition,
  DuelEvent,
  LoggedEvent,
  LoggedContinuousChange,
  LoggedInstruction,
  Player,
  PlayerZone,
  Procedure,
  Progress,
  ResolutionVia,
  Square,
  SquarePlaceAction,
  TriggerFilter,
  Turn,
  WireCardInstance,
  WireDuelResult,
  WirePerspective,
  WireRoom,
  WireRoomRules,
  WireUnitOnSquare,
  ZonePlaceAction,
} from '@revolution/engine'
import type { Opponent } from '@revolution/engine'
import { emptyBoard, instance, logged, unitFace, withZone } from './test-support.js'
import {
  appliedMoveIconOf,
  battleStepViews,
  boardView,
  cardInfoRowsOf,
  lostMoveIconOf,
  cutInViews,
  DECKS_PER_PAGE,
  grantedKeywordText,
  lobbyView,
  judgmentStepViews,
  logLines,
  opponentLine,
  opponentName,
  pagedOf,
  priorityReason,
  roomListView,
  triggerFilterText,
  squareLabel,
  triggerIconLabel,
  visibleCardViewsIn,
  zoneOf as sideZoneOf,
} from './view-model.js'
import type { BoardView, CardView, RoomView, SideView } from './view-model.js'

/**
 * 届いた盤面から画面に出す値を作るところ（#14）。
 *
 * 見せてはならないものが画面に出ないことを、ここで見る。隠す判断はクライアントに無い
 * （ADR-0004 / ADR-0010）ので、確かめられるのは「届いていないものを勝手に作り出していない」
 * ことである。
 */

/** そのスクエアにカードを置いた盤面。 */
function withSquare(board: WirePerspective, square: Square, cards: readonly WireCardInstance[]): WirePerspective {
  return {
    ...board,
    squares: board.squares.map((each, index) => (index === indexOfSquare(square) ? cards : each)),
  }
}

/** その持ち主の側。 */
function sideOf(view: BoardView, whose: '自分' | '相手'): SideView {
  return whose === '自分' ? view.own : view.opponent
}

/** その側のそのゾーン。 */
function zoneOf(view: BoardView, whose: '自分' | '相手', zone: PlayerZone) {
  const found = sideOf(view, whose).zones.find((each) => each.zone === zone)
  if (found === undefined) throw new Error(`${zone} が無い`)

  return found
}

/** 画面に出る文字すべて。出てはならないものが混ざっていないかを見るのに使う。 */
function shown(view: BoardView): string {
  return JSON.stringify(view)
}

describe('カード 1 枚', () => {
  it('見えているカードは、書かれていることが出る', () => {
    const card = instance('じぶんの1枚', '先攻', {
      card: unitFace('テスト・戦士', { level: 2, colors: ['赤', '白'], bp: 3000, sp: 2000 }),
    })
    const view = boardView(withZone(emptyBoard('先攻'), '先攻', '手札', [{ kind: '見えている', instance: card }]))

    expect(zoneOf(view, '自分', '手札').cards[0]).toMatchObject({
      kind: '表',
      id: 'じぶんの1枚',
      name: 'テスト・戦士',
      level: 2,
      colors: ['赤', '白'],
      bp: 3000,
      sp: 2000,
      orientation: 'リリース',
      damage: 0,
    })
  })

  /** 出るのは向きと置き場所だけである。置き場所は盤面の枠を指すもので、中身を何も言わない（#127）。 */
  it('見えていないカードは、向きと置き場所が出る', () => {
    const view = boardView(
      withZone(emptyBoard('先攻'), '後攻', '手札', [{ kind: '見えていない', orientation: 'リリース' }]),
    )

    expect(zoneOf(view, '相手', '手札').cards).toEqual([
      { kind: '裏', orientation: 'リリース', at: { player: '後攻', zone: '手札', index: 0 } },
    ])
  })

  it('乗っているダメージも出る', () => {
    const damaged = instance('傷ついた1枚', '先攻', { damage: 1000 })
    const view = boardView(withSquare(emptyBoard('先攻'), { row: 0, column: 0 }, [damaged]))
    const [card] = view.squares[2]?.[0]?.cards ?? []

    expect(card).toMatchObject({ kind: '表', damage: 1000 })
  })

  it('色の無いカードは、空の並びで出る（無色）', () => {
    const colorless = instance('無色の1枚', '先攻', { card: unitFace('テスト・無色', { colors: [] }) })
    const view = boardView(withZone(emptyBoard('先攻'), '先攻', '手札', [{ kind: '見えている', instance: colorless }]))
    const [card] = zoneOf(view, '自分', '手札').cards

    expect(card).toMatchObject({ colors: [], bp: 1000, sp: 1000 })
  })
})

// ADR-0063。作成された誘発型能力の対象になっているカードの詳細に、誘発待ちの枠の行を渡す。
describe('誘発待ちの作成された誘発型能力', () => {
  const SQUARE: Square = { row: 0, column: 0 }
  const target = instance('対象', '先攻', { card: unitFace('テスト・対象') })
  const maker = instance('作成元', '先攻', { card: unitFace('テスト・作成元') })

  const abilityOf = (
    overrides: Partial<WirePerspective['createdAbilities'][number]> = {},
  ): WirePerspective['createdAbilities'][number] => ({
    controller: '先攻',
    affecting: '対象',
    trigger: 'あなたのターンの終わり',
    description: '手札に戻す',
    createdBy: undefined,
    ...overrides,
  })

  /** 対象と作成元がスクエアにいて、能力が盤面にある盤面。 */
  function withCreated(...abilities: WirePerspective['createdAbilities']): WirePerspective {
    const board = withSquare(emptyBoard('先攻'), SQUARE, [target, maker])
    return { ...board, createdAbilities: abilities }
  }

  /** 対象のカードが渡される誘発待ち。 */
  function pendingOf(board: WirePerspective) {
    const found = boardView(board)
      .squares.flat()
      .flatMap((square) => square.cards)
      .find((card) => card.kind === '表' && card.id === '対象')
    if (found === undefined || found.kind !== '表') throw new Error('対象が無い')

    return found.pending
  }

  it('能力を持たないカードは、空', () => {
    expect(pendingOf(withCreated())).toEqual([])
  })

  it('いつ誘発し何が起こるかを、「このカードを」に続けた文で渡す', () => {
    expect(pendingOf(withCreated(abilityOf()))).toEqual([{ text: '自分のターンの終わりに、このカードを手札に戻す', by: undefined }])
  })

  it('作成したカードが対象と違う時は、その名前を添える', () => {
    expect(pendingOf(withCreated(abilityOf({ createdBy: '作成元' })))).toEqual([
      { text: '自分のターンの終わりに、このカードを手札に戻す', by: 'テスト・作成元' },
    ])
  })

  it('作成したカードが対象自身の時は、名前を添えない', () => {
    expect(pendingOf(withCreated(abilityOf({ createdBy: '対象' })))[0]?.by).toBeUndefined()
  })

  // 相手の視点でも表示する。支配者が相手の行は、主語「相手は、」を付け、支配者を「自身の」と言う（ADR-0065）。
  it('相手の能力は、主語を付け、自身のターンの終わりと言う', () => {
    expect(pendingOf(withCreated(abilityOf({ controller: '後攻' })))[0]?.text).toBe('相手は、自身のターンの終わりに、このカードを手札に戻す')
  })

  it('複数あれば、作成された順に並ぶ', () => {
    const view = pendingOf(
      withCreated(
        abilityOf({ trigger: 'ターンの終わり', description: '先に作成した' }),
        abilityOf({ trigger: 'ターンの終わり', description: '後に作成した' }),
      ),
    )

    expect(view.map((each) => each.text)).toEqual(['ターンの終わりに、このカードを先に作成した', 'ターンの終わりに、このカードを後に作成した'])
  })

  // 015・069 の実際の場面は、捨札のカードの詳細である。詳細は盤面の一覧から識別子で取得する（`visibleCardViewsIn`）。
  it('捨札のカードの詳細にも、誘発待ちが渡る', () => {
    const inDiscard = instance('対象', '先攻', { card: unitFace('テスト・対象') })
    const board = {
      ...withZone(emptyBoard('先攻'), '先攻', '捨札', [{ kind: '見えている', instance: inDiscard }]),
      createdAbilities: [abilityOf({ createdBy: '対象' })],
    }
    const view = visibleCardViewsIn(board).get('対象')

    expect(view?.kind === '表' ? view.pending : undefined).toEqual([{ text: '自分のターンの終わりに、このカードを手札に戻す', by: undefined }])
  })

  it('別のカードを対象にした能力は、混ざらない', () => {
    expect(pendingOf(withCreated(abilityOf({ affecting: '作成元' })))).toEqual([])
  })

  // この画面が知らない誘発イベント（#285）は、誤った文を作り出さず、その能力だけを含めない。
  it('知らない誘発イベントの能力は、含めない', () => {
    const unknown = abilityOf({ trigger: '未来の誘発' as unknown as 'ターンの終わり' })

    expect(pendingOf(withCreated(unknown, abilityOf()))).toHaveLength(1)
  })

  // 作成したカードの名前が届いていない時は、名前を作り出さず、添えない。
  it('作成したカードが届いていなければ、名前を添えない', () => {
    expect(pendingOf(withCreated(abilityOf({ createdBy: 'どこにも無い' })))[0]?.by).toBeUndefined()
  })
})

/**
 * #93。カードに印刷されているテキスト（総合ルール 第2部 第10章）を、詳細に出す。
 *
 * 落とす判断はここに無い。テキストが載るのは表側が見えているカードだけである
 * （`wire.ts` の `WireWrittenCard`）。
 */
describe('カードのテキスト', () => {
  const SQUARE: Square = { row: 0, column: 0 }
  const TEXT = ['登場した時、敵を１枚まで選び、3000ダメージ！', '根性（リリースして登場！）']

  function unitView(board: WirePerspective): CardView {
    const found = boardView(board)
      .squares.flat()
      .flatMap((square) => square.cards)[0]
    if (found === undefined) throw new Error('ユニットが無い')

    return found
  }

  /** 改行ごとに別の能力になる（同 第4部 第1章 3）ので、行の並びのまま渡す。 */
  it('印刷されたテキストが、行の並びのまま出る', () => {
    const unit = instance('テキストを持つ1枚', '先攻', { card: unitFace('テスト・テキストあり', { text: TEXT }) })
    const view = unitView(withSquare(emptyBoard('先攻'), SQUARE, [unit]))

    expect(view.kind === '表' && view.text).toEqual(TEXT)
  })

  it('テキストを持たないカードは、空のまま出る', () => {
    const unit = instance('テキストのない1枚', '先攻')
    const view = unitView(withSquare(emptyBoard('先攻'), SQUARE, [unit]))

    expect(view.kind === '表' && view.text).toEqual([])
  })

  // 総合ルール 第2部 第2章 2（ADR-0006）。テキストは印刷されている表記なので、注記を混ぜない。
  it('運用の注記を持つカードは、テキストとは別に注記が出て、テキストは書かれたままである', () => {
    const face = unitFace('テスト・注記あり', { text: TEXT, operationalNote: ['注記の行'] })
    // 相手のカードでも同じに出る（ADR-0043）。
    const unit = instance('注記を持つ1枚', '後攻', { card: face })
    const view = unitView(withSquare(emptyBoard('先攻'), SQUARE, [unit]))

    expect(view.kind === '表' && view.operationalNote).toEqual(['注記の行'])
    expect(view.kind === '表' && view.text).toEqual(TEXT)
  })

  /** 持たないカードには項目ごと載らない。古いサーバも送らない。どちらも注記なしとして読む。 */
  it('運用の注記が届かなければ、注記なしとして出す', () => {
    const unit = instance('注記のない1枚', '先攻')
    const view = unitView(withSquare(emptyBoard('先攻'), SQUARE, [unit]))

    expect(unit.card).not.toHaveProperty('operationalNote')
    expect(view.kind === '表' && view.operationalNote).toEqual([])
  })

  /** 裏向きのカードは表記そのものが届かないので、テキストも出しようがない。 */
  it('裏向きのカードには、テキストが無い', () => {
    const board = withZone(emptyBoard('先攻'), '後攻', '手札', [{ kind: '見えていない', orientation: 'リリース' }])
    const card = zoneOf(boardView(board), '相手', '手札').cards[0]

    expect(card?.kind).toBe('裏')
    expect(JSON.stringify(card)).not.toContain('テキスト')
  })
})

/**
 * カードの面に出す構造化した値（対戦画面のカードのアイコン、ADR-0027）。
 *
 * 以前は行と値の組（`DetailRow`）にまとめて渡していたが、面にアイコンとして描けるように
 * 項目ごとの値のまま渡す。呼び名（トリガーアイコンの図の読み上げなど）を文にするのは
 * `card-face.tsx` の仕事なので、ここでは値がそのまま渡ることだけを見る。
 */
describe('カードの構造化した値', () => {
  /** その 1 枚を自分の手札に置いた盤面。 */
  function inHand(card: WireCardInstance): BoardView {
    return boardView(withZone(emptyBoard('先攻'), '先攻', '手札', [{ kind: '見えている', instance: card }]))
  }

  /** 自分の手札の 1 枚目。 */
  function cardOf(view: BoardView): CardView & { readonly kind: '表' } {
    const [card] = zoneOf(view, '自分', '手札').cards
    if (card?.kind !== '表') throw new Error('自分の手札は見えるはずだった')

    return card
  }

  it('ユニットはＢＰ・ＳＰ・ムーブアイコンが出る', () => {
    const view = inHand(
      instance('ゆにっと', '先攻', { card: unitFace('テスト・戦士', { bp: 3000, sp: 2000, moveIcon: ['上', '右'] }) }),
    )

    expect(cardOf(view)).toMatchObject({ bp: 3000, sp: 2000, moveIcon: ['上', '右'] })
  })

  /**
   * トリガーアイコンはカードに印刷された図であって、盤面のどこかを指してはいない
   * （`board.ts` の `squareFromView`）。呼び名にするのは画面の部品（`printedSquareLabel`）
   * なので、ここでは印刷されたスクエアがそのまま渡ることだけを見る。
   */
  it('トラップはトリガーアイコンが出る', () => {
    const trap: WireCardInstance = {
      ...instance('とらっぷ', '先攻'),
      card: {
        type: 'トラップ',
        name: 'テスト・罠',
        level: 1,
        colors: [],
        text: [],
        stars: 0,
        reverseStars: 0,
        attributes: [],
        keywords: [],
        triggerIcon: { kind: '侵入', squares: [{ row: 0, column: 0 }] },
      },
    }

    expect(cardOf(inHand(trap)).triggerIcon).toEqual({ kind: '侵入', squares: [{ row: 0, column: 0 }] })
  })

  // 攻撃・スマッシュ・絞り込みつきのアイコンも、値のまま画面まで渡る（ADR-0039）。
  it.each([
    [{ kind: '攻撃' }],
    [{ kind: '攻撃', filter: { axis: 'メーカーシンボル', value: 'XY' } }],
    [{ kind: 'スマッシュ' }],
    [{ kind: 'プラン' }],
    [{ kind: '捨札' }],
  ] as const)('トラップの種類つきのトリガーアイコンは、値のまま出る', (icon) => {
    const trap: WireCardInstance = {
      ...instance('とらっぷ', '先攻'),
      card: {
        type: 'トラップ',
        name: 'テスト・罠',
        level: 1,
        colors: [],
        text: [],
        stars: 0,
        reverseStars: 0,
        attributes: [],
        keywords: [],
        triggerIcon: icon,
      },
    }

    expect(cardOf(inHand(trap)).triggerIcon).toEqual(icon)
  })

  /** 持っていなければ、空・0 のまま出る。ユニットのトリガーアイコンは持たない（`undefined`）。 */
  it('持っていない項目は空・0 のまま出る', () => {
    const plain = instance('すたーなし', '先攻', { card: unitFace('テスト・素', { stars: 0, attributes: [] }) })
    const view = inHand(plain)

    expect(cardOf(view)).toMatchObject({ stars: 0, attributes: [], triggerIcon: undefined })
  })

  /** 持ち主と支配者が同じなら、持ち主は出ない（`undefined`）。 */
  it('支配者が出る。持ち主が同じなら、持ち主は出ない', () => {
    const view = inHand(instance('じぶんの1枚', '先攻'))

    expect(cardOf(view)).toMatchObject({ controlledBy: '自分', ownedBy: undefined })
  })

  it('持ち主と支配者が食い違えば、両方出る', () => {
    const taken: WireCardInstance = { ...instance('とられた1枚', '後攻'), controller: '先攻' }
    const view = boardView(withZone(emptyBoard('先攻'), '先攻', '手札', [{ kind: '見えている', instance: taken }]))

    expect(cardOf(view)).toMatchObject({ controlledBy: '自分', ownedBy: '相手' })
  })

  it('スターと属性は、持っていれば出る', () => {
    const starred = instance('すたーあり', '先攻', {
      card: unitFace('テスト・星', { stars: 2, reverseStars: 1, attributes: ['属性ア', '属性イ'] }),
    })
    const view = inHand(starred)

    expect(cardOf(view)).toMatchObject({ stars: 2, reverseStars: 1, attributes: ['属性ア', '属性イ'] })
  })
})

/**
 * #91。継続効果を適用した後のＢＰと属性（総合ルール 第4部 第12章 2）を画面に出す。
 *
 * 変更を集めるのは盤面の側（`perspective.ts` の `EffectiveUnitData`）で、ここでするのは
 * 書かれている値と見比べてどこが変わったかを取り出すことだけである（ADR-0010）。
 */
describe('継続効果を適用した後のデータ', () => {
  const SQUARE: Square = { row: 0, column: 0 }
  const unit = instance('変更を受ける1枚', '先攻', { card: unitFace('テスト・変更を受ける', { bp: 1000 }) })

  /** そのユニットが、変更を適用した後のデータと一緒に届いた盤面。 */
  function withEffective(effective: WirePerspective['effective']): WirePerspective {
    return { ...withSquare(emptyBoard('先攻'), SQUARE, [unit]), effective }
  }

  /** 画面に出たそのユニット。スクエアは見る人の向きに直っている（`squareViews`）。 */
  function unitView(board: WirePerspective): CardView {
    const found = boardView(board)
      .squares.flat()
      .flatMap((square) => square.cards)[0]
    if (found === undefined) throw new Error('ユニットが無い')

    return found
  }

  it('変更を受けていれば、変更後のＢＰが出る', () => {
    const view = unitView(withEffective([{ card: unit.id, bp: 3000, sp: 1000, attributes: [] }]))

    expect(view.kind === '表' && view.modified?.bp).toBe(3000)
  })

  /** 印刷された数字を消さない。どちらがカードに書かれている値かも要る（別の項目として持つ）。 */
  it('印刷された数字と、変更後の数字が、どちらも出る', () => {
    const view = unitView(withEffective([{ card: unit.id, bp: 3000, sp: 1000, attributes: [] }]))

    expect(view.kind === '表' && view.bp).toBe(1000)
    expect(view.kind === '表' && view.modified?.bp).toBe(3000)
  })

  it('変更を受けていなければ、変更後のＢＰを出さない', () => {
    const view = unitView(withEffective([{ card: unit.id, bp: 1000, sp: 1000, attributes: [] }]))

    expect(view.kind === '表' && view.modified).toBeUndefined()
    expect(view.kind === '表' && view.bp).toBe(1000)
  })

  /**
   * 上がった・下がったの色と▲▼（対戦画面、ADR-0027）は、この値だけで決まる（部品に
   * 判断を持たせない）。
   */
  it.each([
    ['上がっていれば「上」', 3000, '上'],
    ['下がっていれば「下」', 200, '下'],
  ] as const)('%s', (_, bp, expected) => {
    const view = unitView(withEffective([{ card: unit.id, bp, sp: 1000, attributes: [] }]))

    expect(view.kind === '表' && view.modified?.bpDirection).toBe(expected)
  })

  // 総合ルール 第4部 第12章 5-2 の(5)。ＢＰと同じ決まりで、ＳＰの変わった値と向きを出す。
  it('ＳＰが変わっていれば、変更後のＳＰと向きが出る。ＢＰは変わっていないので出ない', () => {
    const raised = unitView(withEffective([{ card: unit.id, bp: 1000, sp: 1500, attributes: [] }]))
    const lowered = unitView(withEffective([{ card: unit.id, bp: 1000, sp: 0, attributes: [] }]))

    expect(raised.kind === '表' && raised.modified).toMatchObject({
      sp: 1500,
      spDirection: '上',
      bp: undefined,
      bpDirection: undefined,
    })
    expect(lowered.kind === '表' && lowered.modified).toMatchObject({ sp: 0, spDirection: '下' })
    expect(raised.kind === '表' && raised.sp).toBe(1000)
  })

  it('ＢＰとＳＰが別々の向きに変わっていれば、それぞれの向きが出る', () => {
    const view = unitView(withEffective([{ card: unit.id, bp: 3000, sp: 500, attributes: [] }]))

    expect(view.kind === '表' && view.modified).toMatchObject({ bpDirection: '上', spDirection: '下' })
  })

  it('ＳＰが書かれている数字と同じなら、変更後のＳＰを出さない', () => {
    const view = unitView(withEffective([{ card: unit.id, bp: 3000, sp: 1000, attributes: [] }]))

    expect(view.kind === '表' && view.modified?.sp).toBeUndefined()
    expect(view.kind === '表' && view.modified?.spDirection).toBeUndefined()
  })

  // ＳＰは後から足した項目。古いサーバのデータには無く、そのときは変わっていないものとして扱う。
  it('適用後のデータにＳＰが無くても（古いサーバ）、落ちず、ＳＰは変わっていないものとして扱う', () => {
    const oldWire = { card: unit.id, bp: 3000, attributes: [] } as unknown as WirePerspective['effective'][number]
    const view = unitView(withEffective([oldWire]))

    expect(view.kind === '表' && view.modified).toMatchObject({ bp: 3000, sp: undefined, spDirection: undefined })
  })

  // ADR-0071。移動方向と、与えられた誘発型能力は、変更を受けたユニットの分だけ届く。
  describe('移動方向と与えられた誘発型能力', () => {
    const base = { card: unit.id, bp: 1000, sp: 1000, attributes: [] }

    it('移動方向が変更されていれば、変更後の向きが表示される。書かれたムーブアイコンも残る', () => {
      const view = unitView(withEffective([{ ...base, moveIcon: ['下'] }]))

      expect(view.kind === '表' && view.modified?.moveIcon).toEqual(['下'])
      expect(view.kind === '表' && view.moveIcon).not.toEqual(['下'])
    })

    it('失った向きは、書かれた向きのうち、変更後に無いものである。変更が無ければ空', () => {
      const written = unitView(withEffective([base]))
      const changed = unitView(withEffective([{ ...base, moveIcon: ['下'] }]))

      expect(written.kind === '表' && lostMoveIconOf(written)).toEqual([])
      expect(changed.kind === '表' && lostMoveIconOf(changed)).toEqual(changed.kind === '表' ? changed.moveIcon.filter((each) => each !== '下') : undefined)
    })

    it('書かれた向きと同じ向きへの置き換えは、変更として表示しない', () => {
      const written = unitView(withEffective([base]))
      const same = unitView(withEffective([{ ...base, moveIcon: written.kind === '表' ? [...written.moveIcon].reverse() : [] }]))

      expect(same.kind === '表' && same.modified).toBeUndefined()
    })

    it('表示する移動方向は、変更後があればそれ、無ければ書かれた向きである', () => {
      const changed = unitView(withEffective([{ ...base, moveIcon: ['下'] }]))
      const unchanged = unitView(withEffective([base]))

      expect(changed.kind === '表' && appliedMoveIconOf(changed)).toEqual(['下'])
      expect(unchanged.kind === '表' && appliedMoveIconOf(unchanged)).toEqual(unchanged.kind === '表' ? unchanged.moveIcon : undefined)
    })

    it('「移動方向」の行は、変更後の値になる', () => {
      const view = unitView(withEffective([{ ...base, moveIcon: ['上', '右'] }]))

      expect(view.kind === '表' && cardInfoRowsOf(view).find((row) => row.label === '移動方向')?.value).toBe('上・右')
    })

    it('与えられた誘発型能力の文と期限が含まれる。ほかの項目が書かれたとおりのままでも、変更後のデータが付く', () => {
      const view = unitView(
        withEffective([{ ...base, grantedAbilities: [{ text: '与えられた文', until: 'ターンの終わりまで' }, { text: '期限のない文' }] }]),
      )

      expect(view.kind === '表' && view.modified?.grantedAbilities).toEqual([
        { text: '与えられた文', until: 'ターンの終わりまで' },
        { text: '期限のない文', until: undefined },
      ])
    })

    // ADR-0065・ADR-0088。期限は、能力を与えた効果の支配者を、見る人（先攻）に合わせて言う。能力の文はそのままにする。
    it('与えられた能力の期限は、効果の支配者が見る人自身か相手かで言い方が違う', () => {
      const text = 'このカードは中央のラインに移動できない。'
      const untilOf = (until: 'ターンの終わりまで' | '次の相手のターンの終わりまで', effectController?: '先攻' | '後攻') => {
        const ability = { text, until, ...(effectController === undefined ? {} : { effectController }) }
        const view = unitView(withEffective([{ ...base, grantedAbilities: [ability] }]))
        return view.kind === '表' ? view.modified?.grantedAbilities : undefined
      }

      expect(untilOf('次の相手のターンの終わりまで', '先攻')).toEqual([{ text, until: '相手のターンの終わりまで' }])
      expect(untilOf('次の相手のターンの終わりまで', '後攻')).toEqual([{ text, until: 'こちらのターンの終わりまで' }])
      expect(untilOf('ターンの終わりまで', '先攻')).toEqual([{ text, until: 'ターンの終わりまで' }])
      expect(untilOf('ターンの終わりまで', '後攻')).toEqual([{ text, until: 'ターンの終わりまで' }])
      // 効果の支配者が届かない時（古いサーバ）は、元の文のまま表示する。
      expect(untilOf('次の相手のターンの終わりまで')).toEqual([{ text, until: '次の相手のターンの終わりまで' }])
    })

    // ADR-0073・ADR-0088。「元気」はアイコンが無いので、アイコンの並び（`keywords`）には含まれない。
    it('スクエアのユニットの与えられたキーワード能力は、詳細の行にする分だけが含まれ、アイコンの並びは変化しない', () => {
      const view = unitView(withEffective([{ ...base, grantedKeywords: ['元気'] }]))
      const unchanged = unitView(withEffective([base]))

      expect(view.kind === '表' && view.grantedKeywords).toEqual(['元気'])
      expect(view.kind === '表' && view.keywords).toEqual(unchanged.kind === '表' ? unchanged.keywords : undefined)
      expect(unchanged.kind === '表' && unchanged.grantedKeywords).toEqual([])
    })

    it('何も与えられておらず、移動方向も変更されていなければ、変更後のデータは含まれない', () => {
      const view = unitView(withEffective([base]))

      expect(view.kind === '表' && view.modified).toBeUndefined()
    })
  })

  /** 加わった属性はカードに書かれていない（総合ルール 第4部 第12章 5-2 の(3)）ので、分けて出す。 */
  it('加わった属性が、書かれている属性と見分けられる形で出る', () => {
    const attributed = instance('属性を持つ1枚', '先攻', {
      card: unitFace('テスト・属性あり', { attributes: ['目印'] }),
    })
    const board: WirePerspective = {
      ...withSquare(emptyBoard('先攻'), SQUARE, [attributed]),
      effective: [{ card: attributed.id, bp: 1000, sp: 1000, attributes: ['目印', '夢'] }],
    }
    const view = unitView(board)

    expect(view.kind === '表' && view.attributes).toEqual(['目印'])
    expect(view.kind === '表' && view.modified?.addedAttributes).toEqual(['夢'])
  })

  /** 相手のユニットについても同じように見える（スクエアは公開情報、同 第2部 第23章 1-1）。 */
  it('相手のユニットでも同じように出る', () => {
    const enemy = instance('相手の1枚', '後攻', { card: unitFace('テスト・相手', { bp: 1000 }) })
    const board: WirePerspective = {
      ...withSquare(emptyBoard('先攻'), SQUARE, [enemy]),
      effective: [{ card: enemy.id, bp: 2000, sp: 1000, attributes: [] }],
    }
    const view = unitView(board)

    expect(view.kind === '表' && view.controlledBy).toBe('相手')
    expect(view.kind === '表' && view.modified?.bp).toBe(2000)
  })

  /** スクエアの外にいるカードは、変更後のデータを持たない。 */
  it('ゾーンにあるカードは、変更後のデータを持たない', () => {
    const board = withZone(emptyBoard('先攻'), '先攻', '手札', [{ kind: '見えている', instance: unit }])
    const card = zoneOf(boardView(board), '自分', '手札').cards[0]

    expect(card?.kind === '表' && card.modified).toBeUndefined()
  })
})

// #14 の完了条件。相手の手札・山札・裏向きのトラップ・スマッシュが画面に出ない。
describe('画面に出てはならないもの', () => {
  /**
   * 見えていないカードは、名前も識別子も持たずに届く（`perspective.ts` の `VisibleCard`）。
   * ここで確かめられるのは、届いていないものを画面に足していないことである。
   */
  it.each([
    ['相手の手札', '後攻', '手札'],
    ['相手の山札', '後攻', '山札'],
    ['相手のトラップゾーン', '後攻', 'トラップゾーン'],
    ['相手のスマッシュゾーン', '後攻', 'スマッシュゾーン'],
    ['自分の山札', '先攻', '山札'],
    ['自分のスマッシュゾーン', '先攻', 'スマッシュゾーン'],
  ] as const)('%sは、裏のまま出る', (_, owner: Player, zone: PlayerZone) => {
    const hidden = Array.from({ length: 3 }, () => ({ kind: '見えていない', orientation: 'リリース' }) as const)
    const view = boardView(withZone(emptyBoard('先攻'), owner, zone, hidden))
    const whose = owner === '先攻' ? '自分' : '相手'

    expect(zoneOf(view, whose, zone).cards.every((card: CardView) => card.kind === '裏')).toBe(true)
  })

  /**
   * 山札は枚数だけを出す。持ち主であっても中身を見てはならない（総合ルール 第2部 第21章 2-2）
   * ので、1 枚ずつ並べても見分けが付かない。
   */
  it('山札は枚数だけが出る', () => {
    const hidden = Array.from({ length: 30 }, () => ({ kind: '見えていない', orientation: 'リリース' }) as const)
    const view = boardView(withZone(emptyBoard('先攻'), '先攻', '山札', hidden))

    expect(zoneOf(view, '自分', '山札')).toEqual({ zone: '山札', count: 30, cards: [] })
  })

  /** スマッシュは枚数が要る。何点まで耐えられるかが、そこからしか分からない。 */
  it('スマッシュは枚数が出る', () => {
    const hidden = Array.from({ length: 4 }, () => ({ kind: '見えていない', orientation: 'リリース' }) as const)
    const view = boardView(withZone(emptyBoard('先攻'), '先攻', 'スマッシュゾーン', hidden))

    expect(zoneOf(view, '自分', 'スマッシュゾーン').count).toBe(4)
  })

  /**
   * 届いていないカードの名前が、どこからも湧いてこない。
   *
   * 見えないカードは名前を持たずに届くので、画面に出しようがない。出ていないことを、画面に
   * 出る文字すべてを見て確かめる。
   */
  it('見えないカードの名前は、画面のどこにも出ない', () => {
    const secret = unitFace('テスト・見えないはずのカード')
    const board = withZone(emptyBoard('先攻'), '後攻', '手札', [{ kind: '見えていない', orientation: 'リリース' }])
    // 同じ名前のカードが、見えるところに 1 枚もない盤面にしておく。
    expect(JSON.stringify(board)).not.toContain(secret.name)

    expect(shown(boardView(board))).not.toContain(secret.name)
  })
})

describe('スクエア', () => {
  /**
   * 味方エリアが下、敵エリアが上に並ぶ（総合ルール 第2部 第22章 6）。同じ盤面でも、見る人に
   * よって上下が入れ替わる。
   */
  it.each(['先攻', '後攻'] as const)('%s から見ると、自分の味方エリアが下に来る', (viewer: Player) => {
    const view = boardView(emptyBoard(viewer))

    expect(view.squares[0]?.map((square) => square.area)).toEqual(['敵エリア', '敵エリア', '敵エリア'])
    expect(view.squares[1]?.map((square) => square.area)).toEqual(['中央エリア', '中央エリア', '中央エリア'])
    expect(view.squares[2]?.map((square) => square.area)).toEqual(['味方エリア', '味方エリア', '味方エリア'])
  })

  /** 先攻の手前は行 0 である（`board.ts` の `HOME_ROW_OF_FIRST`）。 */
  it('先攻から見ると、左下は行 0・列 0 のスクエアになる', () => {
    const view = boardView(emptyBoard('先攻'))

    expect(view.squares[2]?.[0]?.square).toEqual({ row: 0, column: 0 })
  })

  /** 後攻から見ると、盤面は縦も横も折り返る（同 第22章 4・6）。 */
  it('後攻から見ると、左下は行 2・列 2 のスクエアになる', () => {
    const view = boardView(emptyBoard('後攻'))

    expect(view.squares[2]?.[0]?.square).toEqual({ row: 2, column: 2 })
  })

  it('スクエアにいるユニットが、そのマスに出る', () => {
    const unit = instance('まんなかの1枚', '先攻')
    const view = boardView(withSquare(emptyBoard('先攻'), { row: 1, column: 1 }, [unit]))

    expect(view.squares[1]?.[1]?.cards[0]).toMatchObject({
      kind: '表',
      id: 'まんなかの1枚',
      name: 'テスト・まんなかの1枚',
      level: 1,
      colors: ['赤'],
      bp: 1000,
      sp: 1000,
      orientation: 'リリース',
      damage: 0,
    })
  })

  /**
   * スクエアはどちらのユニットも同じ枠に並ぶので、どちらのものかが分からないと読めない。
   * 分けるのは支配者である（総合ルール 第2部 第21章 8-2 の「味方」「敵」）。
   */
  it.each(['先攻', '後攻'] as const)('%s から見て、自分のユニットと相手のユニットが分かれる', (viewer: Player) => {
    const mine = instance('じぶんの1枚', viewer)
    const theirs = instance('あいての1枚', viewer === '先攻' ? '後攻' : '先攻')
    const placed = withSquare(withSquare(emptyBoard(viewer), { row: 0, column: 0 }, [mine]), { row: 2, column: 2 }, [
      theirs,
    ])
    const view = boardView(placed)
    const all = view.squares.flat().flatMap((square) => square.cards)

    expect(all.map((card) => (card.kind === '表' ? [card.id, card.controlledBy] : []))).toEqual(
      expect.arrayContaining([
        ['じぶんの1枚', '自分'],
        ['あいての1枚', '相手'],
      ]),
    )
  })

  /**
   * バトル中は支配者の違う 2 体が同じスクエアに並ぶ（総合ルール 第3部 第11章 1）。
   * スクエア単位では決まらないので、1 枚ごとに持つ。
   */
  it('同じスクエアに並んでも、1 枚ずつ分かれる', () => {
    const attacker = instance('せめた1枚', '先攻')
    const attacked = instance('うけた1枚', '後攻')
    const view = boardView(withSquare(emptyBoard('先攻'), { row: 1, column: 1 }, [attacker, attacked]))

    expect(view.squares[1]?.[1]?.cards.map((card) => (card.kind === '表' ? card.id : '裏'))).toEqual(
      expect.arrayContaining(['せめた1枚', 'うけた1枚']),
    )
  })

  /**
   * バトル中のスクエアは、相手のユニット・自分のユニットの順に並ぶ。盤面の相手の側が上にあるのに
   * 合わせる（ADR-0027）。攻撃したユニットは後から置かれる（`putOnSquare`）ので、置かれた順の
   * ままだと、どちらが攻撃したかで上下が入れ替わる。
   */
  it.each([
    ['先攻', '自分が攻撃した'],
    ['先攻', '相手が攻撃した'],
    ['後攻', '自分が攻撃した'],
    ['後攻', '相手が攻撃した'],
  ] as const)('%s から見て、%s時も、相手・自分の順に並ぶ', (viewer: Player, who) => {
    const mine = instance('じぶんの1枚', viewer)
    const theirs = instance('あいての1枚', viewer === '先攻' ? '後攻' : '先攻')
    const placedInOrder = who === '自分が攻撃した' ? [theirs, mine] : [mine, theirs]
    const view = boardView(withSquare(emptyBoard(viewer), { row: 1, column: 1 }, placedInOrder))

    expect(view.squares[1]?.[1]?.cards.map((card) => (card.kind === '表' ? card.controlledBy : '裏'))).toEqual([
      '相手',
      '自分',
    ])
  })

  /** 分けるのは持ち主ではなく支配者である（同 8-2）。食い違えば支配者に従う。 */
  it('持ち主と支配者が食い違えば、支配者に従う', () => {
    const taken = instance('とられた1枚', '後攻', { controller: '先攻' })
    const view = boardView(withSquare(emptyBoard('先攻'), { row: 1, column: 1 }, [taken]))
    const [card] = view.squares[1]?.[1]?.cards ?? []

    expect(card).toMatchObject({ controlledBy: '自分' })
  })
})

describe('プレイヤーの様子', () => {
  it('ダメージが両方とも出る', () => {
    const board = { ...emptyBoard('先攻'), damage: { 先攻: 2000, 後攻: 1000 } }
    const view = boardView(board)

    expect(view.own.damage).toBe(2000)
    expect(view.opponent.damage).toBe(1000)
  })

  it('自分と相手が分かれて出る', () => {
    const view = boardView(emptyBoard('後攻'))

    expect(view.own).toMatchObject({ player: '後攻', whose: '自分' })
    expect(view.opponent).toMatchObject({ player: '先攻', whose: '相手' })
  })

  it('ターンの番号と、誰のターン・優先権かが出る', () => {
    const empty = emptyBoard('後攻')
    const board = { ...empty, turn: { ...empty.turn, number: 3, active: '先攻', priority: '後攻' } } as const
    const view = boardView(board)

    expect(view.turnNumber).toBe('第3ターン')
    expect(view.priority).toBe('相手のターン・自分の優先権')
  })

  // 対戦画面の仕様書の「相手を待っている間」
  it('自分の効果で相手が選んでいる時は「相手が選択中」と言い、相手が優先権を持つ時は今のまま言う', () => {
    const empty = emptyBoard('先攻')
    const theirs = { ...empty, turn: { ...empty.turn, priority: '後攻' } } as const

    expect(boardView(empty, false, true).priority).toBe('自分のターン・相手が選択中')
    expect(boardView(empty, false, false).priority).toBe('自分のターン・自分の優先権')
    expect(boardView(theirs, false, true).priority).toBe('自分のターン・相手の優先権')
  })

  /** フェイズの一覧（ADR-0027）。済んだもの・今のもの・これからのものを見分けられる。 */
  it('フェイズの一覧で、済んだもの・今のものが分かる', () => {
    const empty = emptyBoard('先攻')
    const board = { ...empty, turn: { ...empty.turn, phase: 'エネルギーフェイズ' } } as const
    const view = boardView(board)

    expect(view.phases).toEqual([
      { phase: 'リリースフェイズ', status: '済み' },
      { phase: 'ドローフェイズ', status: '済み' },
      { phase: 'エネルギーフェイズ', status: '今' },
      { phase: 'メインフェイズ', status: 'これから' },
      { phase: 'スマッシュフェイズ', status: 'これから' },
      { phase: 'リカバリーフェイズ', status: 'これから' },
    ])
  })

  it.each([
    [
      '勝った',
      { kind: '勝利', winner: '先攻', defeats: [{ player: '後攻', conditions: ['スマッシュ'] }] },
      { label: '勝利', kind: '勝利', reasons: ['相手のスマッシュが 7 枚以上になった'] },
    ],
    [
      '負けた',
      { kind: '勝利', winner: '後攻', defeats: [{ player: '先攻', conditions: ['山札'] }] },
      { label: '敗北', kind: '敗北', reasons: ['自分の山札が 0 枚になった'] },
    ],
    [
      '引き分けた',
      {
        kind: '引き分け',
        defeats: [
          { player: '先攻', conditions: ['山札'] },
          { player: '後攻', conditions: ['スマッシュ', '山札'] },
        ],
      },
      {
        label: '引き分け',
        kind: '引き分け',
        reasons: ['自分の山札が 0 枚になった', '相手のスマッシュが 7 枚以上になり、山札も 0 枚になった'],
      },
    ],
  ] as const)('%sことが出る', (_, result, expected) => {
    expect(boardView({ ...emptyBoard('先攻'), result }).result).toEqual(expected)
  })

  // 総合ルール 第3部 第3章 4。`defeats` は先攻・後攻の順で届く。
  it('引き分けの敗北の条件は、後攻から見ても自分の分が先になる', () => {
    const result = {
      kind: '引き分け',
      defeats: [
        { player: '先攻', conditions: ['山札'] },
        { player: '後攻', conditions: ['スマッシュ', '山札'] },
      ],
    } as const

    expect(boardView({ ...emptyBoard('後攻'), result }).result?.reasons).toEqual([
      '自分のスマッシュが 7 枚以上になり、山札も 0 枚になった',
      '相手の山札が 0 枚になった',
    ])
  })

  it('敗北の条件が届かなければ（古いサーバ）、勝敗だけになる', () => {
    expect(boardView({ ...emptyBoard('先攻'), result: { kind: '勝利', winner: '先攻' } }).result).toEqual({
      label: '勝利',
      kind: '勝利',
      reasons: [],
    })
  })

  // 画面より先にサーバが新しくなると、画面の知らない条件が届きうる。
  it.each([
    ['空の `defeats`', [], []],
    ['知らない条件だけ', ['知らない条件'], []],
    ['知らない条件と山札', ['知らない条件', '山札'], ['自分の山札が 0 枚になった']],
  ] as const)('%sが届いたら、知っている条件の文だけになり、ログに空の括弧を残さない', (_, conditions, reasons) => {
    const result: WireDuelResult = {
      kind: '勝利',
      winner: '後攻',
      defeats: conditions.length === 0 ? [] : [{ player: '先攻', conditions: conditions as readonly string[] as readonly DefeatCondition[] }],
    }
    const board: WirePerspective = { ...emptyBoard('先攻'), result, log: [{ during: [], event: { kind: '決着した', result } }] }

    expect(boardView(board).result?.reasons).toEqual(reasons)
    expect(logLines(board).map(({ text }) => text)).toEqual([reasons.length === 0 ? '決着：敗北' : '決着：敗北（自分の山札が0枚になった）'])
  })

  it('決着していなければ、結果は出ない', () => {
    expect(boardView(emptyBoard('先攻')).result).toBeUndefined()
  })
})

// 総合ルール 第3部 第11章。いまバトルのどの段階かが分かる。
describe('バトル', () => {
  /** 攻撃側と被攻撃側がスクエアにいる、バトル中の盤面。 */
  function inBattle(viewer: Player): WirePerspective {
    const square = { row: 1, column: 1 } as const
    const attacker = instance('せめた1枚', '先攻', { card: unitFace('テスト・攻め手') })
    const attacked = instance('うけた1枚', '後攻', { card: unitFace('テスト・受け手') })

    return {
      ...withSquare(emptyBoard(viewer), square, [attacker, attacked]),
      battles: [
        {
          square,
          attacker: 'せめた1枚',
          attacked: 'うけた1枚',
          step: '第１ダメージステップ',
          dealtDamage: [],
          endOfBattleTriggered: false,
          heldBank: [],
          heldTriggered: [],
          startedAt: 0,
        },
      ],
    }
  }

  it('どのステップかと、どこで起きているかを表示し、カード名は含めない', () => {
    expect(boardView(inBattle('先攻')).battle).toEqual({
      square: { row: 1, column: 1 },
      where: '中央エリアの中央ライン',
      place: '中央エリア・中',
      step: '第１ダメージステップ',
    })
  })

  it('ステップの一覧は、第1バトルステップからバトル終了ステップまでを並べ、今のステップを示す（総合ルール 第3部 第11章 3）', () => {
    expect(battleStepViews('第２バトルステップ').map(({ text, status }) => `${text}:${status}`)).toEqual([
      '第1バトルステップ:済み',
      '第1ダメージステップ:済み',
      '第2バトルステップ:今',
      '第2ダメージステップ:これから',
      'バトル終了ステップ:これから',
    ])
  })

  /** スクエアの呼び名は見る人によって入れ替わる（総合ルール 第2部 第22章 4・6）。 */
  it('起きている場所は、見る人から見た呼び名で出る', () => {
    expect(boardView(inBattle('後攻')).battle?.where).toBe('中央エリアの中央ライン')
  })

  it('バトルが起きていなければ出ない', () => {
    expect(boardView(emptyBoard('先攻')).battle).toBeUndefined()
  })
})

/**
 * #102。スマッシュ判定（総合ルール 第3部 第17章）が進行していることを画面に出す。
 *
 * 出ていないと、正しい挙動が誤りに見える。スマッシュゾーンにカードが置かれるのは希望ステップ
 * （同 第19章 1）で、そこへ進むには優先権のやり取りが要るためである。
 */
describe('スマッシュ判定', () => {
  const board = emptyBoard('先攻')

  describe('今進めている手順', () => {
    const battle = (startedAt: number) => ({ square: { row: 1, column: 1 }, step: '第1バトルステップ', attacker: 'a', attacked: 'b', heldBank: [], heldTriggered: [], startedAt }) as unknown as WirePerspective['battles'][number]
    const judgment = (startedAt: number) => ({ player: '後攻', step: '回復ステップ', repeats: 1, round: 0, faceUp: undefined, heldBank: [], heldTriggered: [], startedAt }) as WirePerspective['smashJudgments'][number]
    const procedureOf = (values: Partial<WirePerspective>) => boardView({ ...emptyBoard('先攻'), ...values }).procedure

    it('どちらか 1 つだけなら、それになる', () => {
      expect(procedureOf({})).toBeUndefined()
      expect(procedureOf({ battles: [battle(0)] })).toBe('バトル')
      expect(procedureOf({ smashJudgments: [judgment(0)] })).toBe('スマッシュ判定')
    })

    it('バトルの途中に始まったスマッシュ判定は、始まりのログが無くても、バトルより先になる（総合ルール 第3部 第11章 2-2）', () => {
      expect(procedureOf({ battles: [battle(3)], smashJudgments: [judgment(8)], log: [] })).toBe('スマッシュ判定')
    })

    it('スマッシュ判定の途中に始まったバトルは、スマッシュ判定より先になる（総合ルール 第3部 第17章 2-1）', () => {
      expect(procedureOf({ battles: [battle(8)], smashJudgments: [judgment(3)], log: [] })).toBe('バトル')
    })

    it('同じ種類が重なっている時は、最後の要素どうしを比べる（総合ルール 第3部 第17章 2-2）', () => {
      expect(procedureOf({ battles: [battle(5)], smashJudgments: [judgment(3), judgment(8)] })).toBe('スマッシュ判定')
    })
  })

  describe('スマッシュ判定のステップの一覧（総合ルール 第3部 第17章 3）', () => {
    it('めくる枚数の分を省略せずに並べ、今のステップより前を済みにする', () => {
      const steps = judgmentStepViews({ repeats: 2, step: '確定ステップ', round: 1 })

      expect(steps.map(({ text, status }) => `${text}:${status}`)).toEqual([
        '回復ステップ:済み',
        '第1希望ステップ:済み',
        '第1確定ステップ:今',
        '第2希望ステップ:これから',
        '第2確定ステップ:これから',
        'スマッシュ判定 終了:これから',
      ])
      expect(steps[0]?.note).toBe('2000 回復')
    })

    it('回復ステップと終了では、最初と最後が今になる', () => {
      const currentOf = (judgment: Parameters<typeof judgmentStepViews>[0]) => judgmentStepViews(judgment).filter(({ status }) => status === '今').map(({ text }) => text)

      expect(currentOf({ repeats: 3, step: '回復ステップ', round: undefined })).toEqual(['回復ステップ'])
      expect(currentOf({ repeats: 3, step: '終了', round: 3 })).toEqual(['スマッシュ判定 終了'])
    })
  })

  /** 判定 1 つが進行している盤面。届く形は変えていない（`wire.ts` の `smashJudgments`）。 */
  function judging(judgment: Partial<WirePerspective['smashJudgments'][number]> = {}): WirePerspective {
    return {
      ...board,
      smashJudgments: [
        {
          player: '後攻',
          step: '回復ステップ',
          repeats: 2,
          round: 0,
          faceUp: undefined,
          // 待機中のバンク（総合ルール 第3部 第17章 2）は画面に出さない。判定が終わるまで
          // 存在しないものとして扱われる。
          heldBank: [],
          heldTriggered: [],
          startedAt: 0,
          ...judgment,
        },
      ],
    }
  }

  it('発生していなければ、何も出ない', () => {
    expect(boardView(board).smashJudgments).toEqual([])
  })

  it('誰のスマッシュ判定かが出る', () => {
    expect(boardView(judging()).smashJudgments[0]?.whose).toBe('相手')
  })

  it('見る人が変われば、誰のものかの呼び方も変わる', () => {
    const opponentView: WirePerspective = { ...judging(), viewer: '後攻' }

    expect(boardView(opponentView).smashJudgments[0]?.whose).toBe('自分')
  })

  it('いまどのステップかが出る', () => {
    expect(boardView(judging({ step: '希望ステップ' })).smashJudgments[0]?.step).toBe('希望ステップ')
  })

  /** 繰り返しの何回目かは「第１希望ステップ」にあたる（総合ルール 第3部 第17章 3）。 */
  it('繰り返しの何回目かが出る', () => {
    const view = boardView(judging({ step: '希望ステップ', round: 1 })).smashJudgments[0]

    expect(view?.round).toBe(1)
    expect(view?.repeats).toBe(2)
  })

  /** 回復ステップの間はまだ 1 回目に入っていないので、回数として出さない。 */
  it('回復ステップの間は、何回目かを出さない', () => {
    expect(boardView(judging()).smashJudgments[0]?.round).toBeUndefined()
  })

  /**
   * 表向きに置かれているカードはスマッシュではない（総合ルール 第2部 第21章 7-2、第3部
   * 第19章 1）。エンジンが数えるところ（`smash.ts` の `smashesOf`）と同じ数え方にする。
   */
  it('表向きのカードは、スマッシュの枚数に数えられない', () => {
    const faceUp = instance('希望の1枚', '後攻')
    const withCards = withZone(judging({ step: '希望ステップ', round: 1, faceUp: faceUp.id }), '後攻', 'スマッシュゾーン', [
      { kind: '見えていない', orientation: 'リリース' },
      { kind: '見えている', instance: faceUp },
    ])

    const zone = zoneOf(boardView(withCards), '相手', 'スマッシュゾーン')
    expect(zone.count).toBe(1)
    // 数えないだけで、置かれていることは見える。
    expect(zone.cards).toHaveLength(2)
  })

  /** 確定ステップで裏返れば、そのカードはスマッシュになる（同 第20章 1）。 */
  it('表向きのカードが無ければ、そのまま数える', () => {
    const withCards = withZone(judging({ step: '確定ステップ', round: 1 }), '後攻', 'スマッシュゾーン', [
      { kind: '見えていない', orientation: 'リリース' },
      { kind: '見えていない', orientation: 'リリース' },
    ])

    expect(zoneOf(boardView(withCards), '相手', 'スマッシュゾーン').count).toBe(2)
  })
})

// 総合ルール 第2部 第21章 11。バンクに何が積まれているか。
describe('解決を待っている能力', () => {
  /** バンクに 2 つ、誘発した能力が 1 つある盤面。 */
  function withAbilities(): WirePerspective {
    const unit = instance('はっせいげん', '先攻', { card: unitFace('テスト・発生源') })

    return {
      ...withSquare(emptyBoard('先攻'), { row: 1, column: 1 }, [unit]),
      bank: [
        { controller: '先攻', source: 'はっせいげん' },
        { controller: '後攻', source: undefined },
      ],
      triggered: [{ controller: '先攻', source: 'はっせいげん' }],
    }
  }

  it('誰の能力で、どのカードから出たかが分かる', () => {
    expect(boardView(withAbilities()).bank).toEqual([
      { whose: '自分', source: 'テスト・発生源' },
      { whose: '相手', source: undefined },
    ])
  })

  /** 誘発したがまだバンクに置かれていない能力（総合ルール 第4部 第3章 3）も分かれて出る。 */
  it('誘発した能力は、バンクとは分かれて出る', () => {
    const view = boardView(withAbilities())

    expect(view.triggered).toEqual([{ whose: '自分', source: 'テスト・発生源' }])
  })

  /**
   * 何をする能力かは出せない。効果は関数なので射影の時点で落ちている（`perspective.ts` の
   * `VisibleAbility`）。出せないものを作り出していないことを見る。
   */
  it('何をする能力かは出ない', () => {
    const [ability] = boardView(withAbilities()).bank

    expect(Object.keys(ability ?? {}).sort()).toEqual(['source', 'whose'])
  })

  it('積まれていなければ空', () => {
    expect(boardView(emptyBoard('先攻')).bank).toEqual([])
  })
})

/**
 * 操作ログ（#95）。
 *
 * 落とす判断はここに無い。見てはならないカードは名指しされないまま届く
 * （`perspective.ts` の `DuelPerspective.log`）ので、ここで見るのは「届いたできごとを
 * どう読める行にするか」と、「名指しされていないものを勝手に補っていないか」である。
 */
describe('操作ログ', () => {
  const ON_SQUARE: Square = { row: 1, column: 1 }

  /** そのできごとだけを持つ盤面。スクエアに 1 枚置いて、名前を引けるようにしておく。 */
  function withLog(...events: readonly DuelEvent[]): WirePerspective {
    const board = withSquare(emptyBoard('先攻'), ON_SQUARE, [instance('置いてある', '先攻')])
    return { ...board, log: logged(events) }
  }

  /** 出た行の文だけ。 */
  function texts(board: WirePerspective): readonly string[] {
    return logLines(board).map((line) => line.text)
  }

  /** 新しいものが先頭に出る（#111）。 */
  it('行った手が、行われた順とは逆に出る', () => {
    const board = withLog(
      { kind: '行動した', player: '先攻', action: 'エネルギーを置く', card: undefined, square: undefined },
      { kind: '行動した', player: '後攻', action: 'プランする', card: undefined, square: undefined },
    )

    expect(logLines(board)).toEqual([
      { kind: 'できごと', whose: '相手', text: 'プランした', depth: 0 },
      { kind: 'できごと', whose: '自分', text: 'カードをエネルギーゾーンに置いた', depth: 0 },
    ])
  })

  it('指されたカードとスクエアが出る', () => {
    const board = withLog({
      kind: '行動した',
      player: '先攻',
      action: 'カードをプレイする',
      card: '置いてある',
      square: ON_SQUARE,
    })

    expect(texts(board)).toEqual(['テスト・置いてあるを中央エリアの中央ラインにプレイした'])
  })

  // ADR-0051。行った手は、コストを伴わない手も「〜した」で言い切る文にする。
  it.each([
    ['エネルギーを置く', '置いてある', undefined, 'テスト・置いてあるをエネルギーゾーンに置いた'],
    ['カードをプレイする', '置いてある', undefined, 'テスト・置いてあるをプレイした'],
    ['ユニットを移動する', '置いてある', ON_SQUARE, 'テスト・置いてあるを中央エリアの中央ラインに移動させた'],
    ['スマッシュする', '置いてある', undefined, 'テスト・置いてあるでスマッシュした'],
    ['プランする', undefined, undefined, 'プランした'],
    ['トラップとしてプレイする', '置いてある', undefined, 'テスト・置いてあるをトラップとしてプレイした'],
    ['トラップを発動する', '置いてある', undefined, 'テスト・置いてあるを発動した'],
    ['トラップを廃棄する', '置いてある', undefined, 'テスト・置いてあるを廃棄した'],
    ['「勇気」を起動する', '置いてある', undefined, 'テスト・置いてあるを捨札にして「勇気」を起動した'],
    ['起動型能力を起動する', '置いてある', undefined, 'テスト・置いてあるの能力を起動した'],
  ] as const)('%s は文で出る', (action, card, square, expected) => {
    const board = withLog({ kind: '行動した', player: '先攻', action, card, square })

    expect(texts(board)).toEqual([expected])
  })

  // ADR-0087
  it('「決意」を使用したプレイの行にだけ、「決意」を添える', () => {
    const board = withLog({
      kind: '行動した',
      player: '先攻',
      action: 'カードをプレイする',
      card: '置いてある',
      square: ON_SQUARE,
      determination: true,
    })

    expect(texts(board)).toEqual(['テスト・置いてあるを「決意」で中央エリアの中央ラインにプレイした'])
  })

  /**
   * 名指しされていなければ、名前のところは出ない。「不明なカード」とも書かない。
   * 名指しが落ちたのか、そもそもカードを指していないできごとなのかは、届いたものからは
   * 見分けられない。
   */
  it('名指しされていないカードは、名前を作り出さない', () => {
    const board = withLog({
      kind: '行動した',
      player: '後攻',
      action: 'トラップとしてプレイする',
      card: undefined,
      square: undefined,
    })

    expect(texts(board)).toEqual(['カードをトラップとしてプレイした'])
  })

  /**
   * 見出しの言葉が経路と取り違えられていないことを、操作ログの側でも確かめる（#104）。
   * 「発動」はトラップの言葉である（総合ルール 第2部 第20章 3-10）。
   */
  it('能力の解決は、経路の言葉で出る', () => {
    const board = withLog({ kind: '能力を解決した', controller: '先攻', via: '発動', source: '置いてある' })

    expect(texts(board)).toEqual(['発動：テスト・置いてある'])
  })

  it('能力の解決は、発生源が名指しされていなければ経路の言葉だけが出る', () => {
    const board = withLog({ kind: '能力を解決した', controller: '先攻', via: '誘発', source: undefined })

    expect(texts(board)).toEqual(['誘発'])
  })

  it('能力が無効化されたことは、発生源と理由が出る', () => {
    const board = withLog({ kind: '能力が無効化された', controller: '先攻', source: '置いてある' })

    expect(texts(board)).toEqual(['テスト・置いてあるの能力は、条件を満たさなかったため無効になった'])
  })

  it('能力が無効化されたことは、発生源が名指しされていなければ「能力」と出る', () => {
    const board = withLog({ kind: '能力が無効化された', controller: '先攻', source: undefined })

    expect(texts(board)).toEqual(['能力は、条件を満たさなかったため無効になった'])
  })

  it('効果が実行した命令が出る', () => {
    const board = withLog({
      kind: '命令を実行した',
      controller: '後攻',
      instruction: { kind: 'ユニットにダメージを与える', card: '置いてある', amount: 500 },
    })

    expect(logLines(board)).toEqual([
      { kind: 'できごと', whose: '相手', text: 'テスト・置いてあるに500ダメージ', depth: 0 },
    ])
  })

  /**
   * #159。効果が置き先を選ばせる場合、選ばれるのはスクエアそのものである（`log.ts` の
   * `選ぶ`）。見る人から見た呼び名で出す（総合ルール 第2部 第22章 6）。
   */
  describe('効果が選んだもの', () => {
    it('カードを選んだなら、そのカードの名前が出る', () => {
      const board = withLog({
        kind: '命令を実行した',
        controller: '先攻',
        instruction: { kind: '選ぶ', card: '置いてある', square: undefined },
      })

      expect(texts(board)).toEqual(['テスト・置いてあるを選択した'])
    })

    it('スクエアを選んだなら、どこを選んだのかが出る', () => {
      const board = withLog({
        kind: '命令を実行した',
        controller: '先攻',
        instruction: { kind: '選ぶ', card: undefined, square: ON_SQUARE },
      })

      expect(texts(board)).toEqual(['中央エリアの中央ラインを選択した'])
    })

    /**
     * #278。エリアは盤面の行で記録されている。呼び名にするのは読む側で、同じ行でも見る人によって
     * 呼び名が入れ替わる（総合ルール 第2部 第22章 6）。
     */
    it('エリアを選んだなら、見る人から見た呼び名で出る', () => {
      const chosen: DuelEvent = {
        kind: '命令を実行した',
        controller: '後攻',
        instruction: { kind: '選ぶ', card: undefined, square: undefined, areaRow: 0 },
      }

      expect(texts(withLog(chosen))).toEqual(['味方エリアを選択した'])
      expect(texts({ ...withLog(chosen), viewer: '後攻' })).toEqual(['敵エリアを選択した'])
    })

    /**
     * どちらも指していなければ、名前もスクエアも作り出さない（#95）。選ばれたのが見る人に見えないカードで、
     * 名指しが落ちた時にあたる。行を出さない。選んだカードは、動かした先で見えるようになった時に、その行が
     * 言う（ADR-0042）。
     */
    it('どちらも指していなければ、行を出さない', () => {
      const board = withLog({
        kind: '命令を実行した',
        controller: '先攻',
        instruction: { kind: '選ぶ', card: undefined, square: undefined },
      })

      expect(texts(board)).toEqual([])
    })

    it('選ばないことを選んだなら、選択しなかったと出る。見えないカードを選んだ時とは違う', () => {
      const board = withLog({
        kind: '命令を実行した',
        controller: '先攻',
        instruction: { kind: '選ぶ', card: undefined, square: undefined, declined: true },
      })

      expect(texts(board)).toEqual(['選択しなかった'])
      expect(texts({ ...board, viewer: '後攻' })).toEqual(['選択しなかった'])
    })

    it('見えないカードを選んだ行を飛ばしても、前後の行は並びのまま出る', () => {
      const board = withLog(
        { kind: '命令を実行した', controller: '先攻', instruction: { kind: '選ぶ', card: undefined, square: undefined } },
        { kind: '命令を実行した', controller: '先攻', instruction: { kind: '破壊する', card: '置いてある' } },
      )

      expect(texts(board)).toEqual([`テスト・置いてあるを破壊した`])
    })
  })

  /**
   * 効果がカードを置いた行は、支配者の行動の文で、置いた先のゾーンのプレイヤーをいつも言う（ADR-0076）。
   * 支配者が見る人の相手の行は、主語「相手は、」を付け、「自身の／こちらの」と言う（ADR-0065）。
   */
  describe('ゾーンへ置いた行', () => {
    const placed = (
      controller: '先攻' | '後攻',
      player: '先攻' | '後攻',
      action: ZonePlaceAction = '捨札に置く',
    ): DuelEvent => ({
      kind: '命令を実行した',
      controller,
      instruction: { kind: 'ゾーンへ置く', card: '置いてある', action, to: ZONE_PLACE_SPECS[action].to, player },
    })

    it('自分が支配者なら、自分のゾーンは「自分の」、相手のゾーンは「相手の」で言う（主語は付けない）', () => {
      expect(texts(withLog(placed('先攻', '先攻')))).toEqual(['テスト・置いてあるを自分の捨札に置いた'])
      expect(texts(withLog(placed('先攻', '後攻')))).toEqual(['テスト・置いてあるを相手の捨札に置いた'])
    })

    it('相手が支配者なら、行頭に「相手は、」を付け、相手のゾーンは「自身の」、見る人のゾーンは「こちらの」で言う', () => {
      expect(texts(withLog(placed('後攻', '後攻')))).toEqual(['相手は、テスト・置いてあるを自身の捨札に置いた'])
      expect(texts(withLog(placed('後攻', '先攻')))).toEqual(['相手は、テスト・置いてあるをこちらの捨札に置いた'])
    })

    it('見る人が入れ替われば、主語と「自分の／相手の」も入れ替わる', () => {
      expect(texts({ ...withLog(placed('先攻', '先攻')), viewer: '後攻' })).toEqual(['相手は、テスト・置いてあるを自身の捨札に置いた'])
      expect(texts({ ...withLog(placed('先攻', '後攻')), viewer: '後攻' })).toEqual(['相手は、テスト・置いてあるをこちらの捨札に置いた'])
      expect(texts({ ...withLog(placed('後攻', '後攻')), viewer: '後攻' })).toEqual(['テスト・置いてあるを自分の捨札に置いた'])
    })

    it('動きの値ごとに、テキストの動詞とゾーンの言い方になる', () => {
      expect(texts(withLog(placed('先攻', '先攻', '手札に加える')))).toEqual(['テスト・置いてあるを自分の手札に加えた'])
      expect(texts(withLog(placed('先攻', '先攻', 'スマッシュゾーンにリリースして置く')))).toEqual(['テスト・置いてあるを自分のスマッシュゾーンにリリースして置いた'])
      expect(texts(withLog(placed('先攻', '先攻', '山札の1番上に表向きで置く')))).toEqual([
        'テスト・置いてあるを自分の山札の1番上に表向きで置いた',
      ])
      expect(texts(withLog(placed('先攻', '先攻', '山札の1番上に裏向きで置く')))).toEqual([
        'テスト・置いてあるを自分の山札の1番上に裏向きで置いた',
      ])
      expect(texts(withLog(placed('先攻', '後攻', '山札の1番下に戻す')))).toEqual(['テスト・置いてあるを相手の山札の1番下に戻した'])
      expect(texts(withLog(placed('先攻', '先攻', 'エネルギーゾーンにフリーズして置く')))).toEqual([
        'テスト・置いてあるを自分のエネルギーゾーンにフリーズして置いた',
      ])
      expect(texts(withLog(placed('先攻', '後攻', 'エネルギーゾーンにリリースして置く')))).toEqual([
        'テスト・置いてあるを相手のエネルギーゾーンにリリースして置いた',
      ])
    })

    it('動きの値の言い方は、ゾーンへ置く動きのすべてにある', () => {
      for (const action of ZONE_PLACE_ACTIONS) {
        expect(texts(withLog(placed('先攻', '先攻', action)))[0]).toMatch(/^テスト・置いてあるを自分の.+た$/)
      }
    })

    it('山札の 1 番上を置いた行にも、同じ書き方で付く', () => {
      const board = withLog({
        kind: '命令を実行した',
        controller: '先攻',
        instruction: { kind: '山札の1番上をゾーンへ置く', card: '置いてある', action: '手札に加える', to: '手札', player: '先攻' },
      })

      expect(texts(board)).toEqual(['テスト・置いてあるを自分の手札に加えた（山札の1番上）'])
      expect(texts({ ...board, viewer: '後攻' })).toEqual(['相手は、テスト・置いてあるを自身の手札に加えた（山札の1番上）'])
    })

    it('スクエアへ置いた行は、誰のゾーンかを言わず、動きの値ごとに向きを言う。相手が支配者なら主語が付く', () => {
      const square: Square = { row: 1, column: 1 }
      const put = (controller: '先攻' | '後攻', action: SquarePlaceAction): DuelEvent => ({
        kind: '命令を実行した',
        controller,
        instruction: { kind: 'スクエアへ置く', card: '置いてある', action, square },
      })
      const label = squareLabel('先攻', square)

      expect(texts(withLog(put('先攻', 'フリーズして置く')))).toEqual([`テスト・置いてあるを${label}にフリーズして置いた`])
      expect(texts(withLog(put('先攻', 'リリースして置く')))).toEqual([`テスト・置いてあるを${label}にリリースして置いた`])
      expect(texts(withLog(put('先攻', '向きを変えずに置く')))).toEqual([`テスト・置いてあるを${label}に向きを変えずに置いた`])
      expect(texts(withLog(put('後攻', 'リリースして置く')))).toEqual([`相手は、テスト・置いてあるを${label}にリリースして置いた`])
    })

    it('名前が落ちていても、置き先は言う', () => {
      const board = withLog({
        kind: '命令を実行した',
        controller: '先攻',
        instruction: { kind: 'ゾーンへ置く', card: undefined, action: '手札に加える', to: '手札', player: '後攻' },
      })

      expect(texts(board)).toEqual(['カード1枚を相手の手札に加えた'])
      expect(texts({ ...board, viewer: '後攻' })).toEqual(['相手は、カード1枚をこちらの手札に加えた'])
    })

    // 名前の見えないカードは、動かす前にあった場所で言う（ADR-0076）。持ち主は、支配者以外のゾーンの時だけ言う。
    describe('名前が見えないカードは、動かす前の場所で言う', () => {
      const placing = (from: { zone: PlayerZone | 'スクエア'; player: Player } | undefined, player: Player = '先攻') =>
        withLog({
          kind: '命令を実行した',
          controller: '先攻',
          instruction: { kind: 'ゾーンへ置く', card: undefined, action: '捨札に置く', to: '捨札', player, from },
        })

      it('スマッシュは「スマッシュ1枚」と言う', () => {
        expect(texts(placing({ zone: 'スマッシュゾーン', player: '先攻' }))).toEqual(['スマッシュ1枚を自分の捨札に置いた'])
        expect(texts({ ...placing({ zone: 'スマッシュゾーン', player: '先攻' }), viewer: '後攻' })).toEqual(['相手は、スマッシュ1枚を自身の捨札に置いた'])
      })

      it('トラップゾーンのカードは、支配者以外のゾーンなら持ち主も言う', () => {
        expect(texts(placing({ zone: 'トラップゾーン', player: '先攻' }))).toEqual(['トラップゾーンのカード1枚を自分の捨札に置いた'])
        expect(texts(placing({ zone: 'トラップゾーン', player: '後攻' }, '後攻'))).toEqual(['相手のトラップゾーンのカード1枚を相手の捨札に置いた'])
        expect(texts({ ...placing({ zone: 'トラップゾーン', player: '後攻' }, '後攻'), viewer: '後攻' })).toEqual([
          '相手は、こちらのトラップゾーンのカード1枚をこちらの捨札に置いた',
        ])
      })

      it('場所が分からない時と、スクエアにいた時は「カード1枚」と言う', () => {
        expect(texts(placing(undefined))).toEqual(['カード1枚を自分の捨札に置いた'])
        expect(texts(placing({ zone: 'スクエア', player: '先攻' }))).toEqual(['カード1枚を自分の捨札に置いた'])
      })

      it('山札の1番上を動かす行は、「山札の1番上のカード」と言い、名前が見える時は末尾で位置を言う', () => {
        const top = (card: string | undefined) =>
          withLog({
            kind: '命令を実行した',
            controller: '先攻',
            instruction: { kind: '山札の1番上をゾーンへ置く', card, action: 'エネルギーゾーンにフリーズして置く', to: 'エネルギーゾーン', player: '先攻' },
          })

        expect(texts(top(undefined))).toEqual(['山札の1番上のカードを自分のエネルギーゾーンにフリーズして置いた'])
        expect(texts({ ...top(undefined), viewer: '後攻' })).toEqual(['相手は、山札の1番上のカードを自身のエネルギーゾーンにフリーズして置いた'])
      })
    })
  })

  /** ルールエフェクトはどちらのプレイヤーにも支配されない（総合ルール 第4部 第14章 1）。 */
  it('ルールが起こしたことは、誰のものにもならない', () => {
    const board = withLog({ kind: 'ルールで捨札に置かれた', cards: ['置いてある'] })

    expect(logLines(board)).toEqual([
      { kind: 'できごと', whose: undefined, text: 'ルールで捨札：テスト・置いてある', depth: 0 },
    ])
  })

  /** カード名には「・」が入るものが多いので、区切りに使うと何枚なのか読めなくなる（#171）。 */
  it('捨札に置かれたカードが複数でも、名前は「、」で区切られる', () => {
    const board = withSquare(emptyBoard('先攻'), ON_SQUARE, [
      { ...instance('置いてある', '先攻'), card: unitFace('テスト・アルファ・ベータ') },
      { ...instance('もう1枚', '先攻'), card: unitFace('テスト・ガンマ・デルタ・イプシロン') },
    ])

    expect(
      texts({ ...board, log: logged([{ kind: 'ルールで捨札に置かれた', cards: ['置いてある', 'もう1枚'] }]) }),
    ).toEqual(['ルールで捨札：テスト・アルファ・ベータ、テスト・ガンマ・デルタ・イプシロン'])
  })

  it('決着は、見る人から見た言い方で出る', () => {
    const board = withLog({
      kind: '決着した',
      result: { kind: '勝利', winner: '後攻', defeats: [{ player: '先攻', conditions: ['山札'] }] },
    })

    expect(texts(board)).toEqual(['決着：敗北（自分の山札が0枚になった）'])
  })

  it('引き分けの決着は、2 人分の敗北の条件を、自分の分を先にして 1 行に並べる', () => {
    const board = withLog({
      kind: '決着した',
      result: {
        kind: '引き分け',
        defeats: [
          { player: '先攻', conditions: ['スマッシュ'] },
          { player: '後攻', conditions: ['スマッシュ', '山札'] },
        ],
      },
    })

    expect(texts(board)).toEqual([
      '決着：引き分け（自分のスマッシュが7枚以上になった／相手のスマッシュが7枚以上になり、山札も0枚になった）',
    ])
  })

  it('敗北の条件が届かない決着（古いサーバ）は、勝敗だけを言う', () => {
    const event = { kind: '決着した', result: { kind: '勝利', winner: '先攻' } } as const
    const board: WirePerspective = { ...emptyBoard('先攻'), log: [{ during: [], event }] }

    expect(texts(board)).toEqual(['決着：勝利'])
  })

  // #111。使ったカードが分かるようにする。
  it('コストとして支払ったカードが出る', () => {
    const board = withLog({
      kind: 'コストを支払った',
      player: '先攻',
      zone: 'エネルギーゾーン',
      card: '置いてある',
      purpose: 'プランのコスト',
    })

    expect(texts(board)).toEqual(['テスト・置いてあるをコストとしてフリーズした'])
  })

  /**
   * スマッシュは裏向きで、支払った本人からも見られない（総合ルール 第2部 第21章 7-3）ので
   * 名前は出せない。かわりにゾーンの名前で言う。
   */
  it('コストとしてスマッシュをフリーズした時は、ゾーンの名前で出る', () => {
    const board = withLog({
      kind: 'コストを支払った',
      player: '先攻',
      zone: 'スマッシュゾーン',
      card: undefined,
      purpose: 'プランのコスト',
    })

    expect(texts(board)).toEqual(['コストとしてスマッシュをフリーズした'])
  })

  // ADR-0088。起動型能力のコストとしてフリーズした味方は、名前で言う。
  it('コストとして味方をフリーズした時は、その味方の名前が表示される', () => {
    const board = withLog({
      kind: 'コストを支払った',
      player: '先攻',
      zone: 'スクエア',
      card: '置いてある',
      purpose: '起動のコストの味方',
    })

    expect(texts(board)).toEqual(['テスト・置いてあるをコストとしてフリーズした'])
  })

  /**
   * ADR-0051。手の行は、その手のコストを支払った後に積まれる（ADR-0050）。同じプレイヤーのコストの行の
   * 直後に手の行があれば、1 行の文にまとめる。
   */
  describe('コストを支払って行った手', () => {
    /** 見る人ごとの盤面。先攻のユニットがスクエアにあり、先攻のエネルギーの名前が届いている。 */
    function seenBy(viewer: Player, ...events: readonly DuelEvent[]): WirePerspective {
      const board = withSquare(emptyBoard(viewer), ON_SQUARE, [instance('ユニット', '先攻')])
      return {
        ...board,
        namedInLog: [instance('エネルギーA', '先攻'), instance('エネルギーC', '先攻'), instance('勇気', '先攻')],
        log: logged(events),
      }
    }

    function paid(card: string | undefined, zone: 'エネルギーゾーン' | 'スマッシュゾーン' = 'エネルギーゾーン'): DuelEvent {
      return { kind: 'コストを支払った', player: '先攻', zone, card, purpose: 'プレイのコスト' }
    }

    const played: DuelEvent = {
      kind: '行動した',
      player: '先攻',
      action: 'カードをプレイする',
      card: 'ユニット',
      square: ON_SQUARE,
    }

    it('コストの後に同じプレイヤーの手が続けば、1 行にまとまる', () => {
      expect(logLines(seenBy('先攻', paid('エネルギーA'), played))).toEqual([
        {
          kind: 'できごと',
          whose: '自分',
          text: 'テスト・エネルギーAをフリーズし、テスト・ユニットを中央エリアの中央ラインにプレイした',
          depth: 0,
        },
      ])
    })

    /** 支払った側から見ても、相手から見ても、同じ形になる。 */
    it('相手から見ても、同じ形で出る', () => {
      expect(logLines(seenBy('後攻', paid('エネルギーA'), played))).toEqual([
        {
          kind: 'できごと',
          whose: '相手',
          text: 'テスト・エネルギーAをフリーズし、テスト・ユニットを中央エリアの中央ラインにプレイした',
          depth: 0,
        },
      ])
    })

    // ADR-0088。
    it('味方をフリーズするコストの行と、起動の行は、1 行にまとまる', () => {
      const freezesAlly: DuelEvent = {
        kind: 'コストを支払った',
        player: '先攻',
        zone: 'スクエア',
        card: 'エネルギーA',
        purpose: '起動のコストの味方',
      }
      const activated: DuelEvent = { kind: '行動した', player: '先攻', action: '起動型能力を起動する', card: 'ユニット', square: undefined }

      expect(texts(seenBy('先攻', freezesAlly, activated))).toEqual(['テスト・エネルギーAをフリーズし、テスト・ユニットの能力を起動した'])
    })

    // 区切りは「、」にする。カード名に「・」が入るため（#171）。
    it('コストが 2 枚以上なら、名前を「、」で並べる', () => {
      expect(texts(seenBy('先攻', paid('エネルギーA'), paid('エネルギーC'), played))).toEqual([
        'テスト・エネルギーA、テスト・エネルギーCをフリーズし、テスト・ユニットを中央エリアの中央ラインにプレイした',
      ])
    })

    /**
     * スマッシュは裏向きで、支払った本人からも見られない（総合ルール 第2部 第21章 7-3）ので、
     * どちらの席にも名指しされずに届く。名前の代わりに枚数で言う。
     */
    it.each(['先攻', '後攻'] as const)('スマッシュで払った手は、%s から見ても枚数で出る', (viewer) => {
      const planned: DuelEvent = { kind: '行動した', player: '先攻', action: 'プランする', card: undefined, square: undefined }

      expect(texts(seenBy(viewer, paid(undefined, 'スマッシュゾーン'), paid(undefined, 'スマッシュゾーン'), planned))).toEqual([
        'スマッシュ2枚をフリーズし、プランした',
      ])
    })

    it('名前の見えるコストとスマッシュが混ざれば、スマッシュは名前の後ろに枚数で並ぶ', () => {
      expect(texts(seenBy('先攻', paid(undefined, 'スマッシュゾーン'), paid('エネルギーA'), played))).toEqual([
        'テスト・エネルギーA、スマッシュ1枚をフリーズし、テスト・ユニットを中央エリアの中央ラインにプレイした',
      ])
    })

    /**
     * 名指しは射影で落ちる（`perspective.ts`）。落ちたコストは枚数で言い、名前を作り出さない（#95）。
     */
    it('名指しされていないコストは、名前を出さずに枚数で出る', () => {
      const lines = texts(seenBy('後攻', paid(undefined), played))

      expect(lines).toEqual(['カード1枚をフリーズし、テスト・ユニットを中央エリアの中央ラインにプレイした'])
      expect(lines.join()).not.toContain('不明なカード')
    })

    /** コストを選んでいる間は、手の行がまだ積まれていない（ADR-0050）。 */
    it('コストの後に手の行が続かなければ、コストの行が単独で出る', () => {
      expect(texts(seenBy('先攻', paid('エネルギーA'), paid(undefined, 'スマッシュゾーン')))).toEqual([
        'コストとしてスマッシュをフリーズした',
        'テスト・エネルギーAをコストとしてフリーズした',
      ])
    })

    it('コストと手の間に別のできごとがあれば、まとめない', () => {
      const resolved: DuelEvent = { kind: '能力を解決した', controller: '先攻', via: '誘発', source: undefined }

      expect(texts(seenBy('先攻', paid('エネルギーA'), resolved, played))).toEqual([
        'テスト・ユニットを中央エリアの中央ラインにプレイした',
        '誘発',
        'テスト・エネルギーAをコストとしてフリーズした',
      ])
    })

    it('コストの後に続くのが別のプレイヤーの手なら、まとめない', () => {
      const opponents: DuelEvent = { kind: '行動した', player: '後攻', action: 'プランする', card: undefined, square: undefined }

      expect(logLines(seenBy('先攻', paid('エネルギーA'), opponents))).toEqual([
        { kind: 'できごと', whose: '相手', text: 'プランした', depth: 0 },
        { kind: 'できごと', whose: '自分', text: 'テスト・エネルギーAをコストとしてフリーズした', depth: 0 },
      ])
    })

    it('手の前に、別のプレイヤーのコストの行があれば、それはまとめない', () => {
      const opponentsCost: DuelEvent = { kind: 'コストを支払った', player: '後攻', zone: 'エネルギーゾーン', card: undefined, purpose: 'プレイのコスト' }

      expect(texts(seenBy('先攻', opponentsCost, paid('エネルギーA'), played))).toEqual([
        'テスト・エネルギーAをフリーズし、テスト・ユニットを中央エリアの中央ラインにプレイした',
        'コストとしてフリーズした',
      ])
    })

    it('自分のコストと手の間に別のプレイヤーのコストが挟まれば、どれもまとめない', () => {
      const opponentsCost: DuelEvent = { kind: 'コストを支払った', player: '後攻', zone: 'エネルギーゾーン', card: undefined, purpose: 'プレイのコスト' }

      expect(texts(seenBy('先攻', paid('エネルギーA'), opponentsCost, played))).toEqual([
        'テスト・ユニットを中央エリアの中央ラインにプレイした',
        'コストとしてフリーズした',
        'テスト・エネルギーAをコストとしてフリーズした',
      ])
    })

    // 手順の中で行った手（総合ルール 第3部 第11章 2-2 の、バトルの中で始まったスマッシュ判定）は、手の行の深さで出る。
    it('まとめた行は、手の行と同じ深さに字下げされる', () => {
      const during: readonly Procedure[] = [{ kind: 'バトル' }, { kind: 'スマッシュ判定', player: '後攻' }]
      const board: WirePerspective = {
        ...seenBy('先攻'),
        log: [
          { event: paid('エネルギーA'), during },
          { event: played, during },
        ],
      }

      expect(logLines(board).map((line) => line.depth)).toEqual([1])
    })

    // 「勇気」は自身を捨札にして起動する（総合ルール 第5部 第2章 2）。捨札にした分はコストの行として届かない。
    it('「勇気」は、エネルギーのコストの後に、自身を捨札にしたことを言う', () => {
      const courage: DuelEvent = { kind: '行動した', player: '先攻', action: '「勇気」を起動する', card: '勇気', square: undefined }

      expect(texts(seenBy('後攻', paid('エネルギーA'), courage))).toEqual([
        'テスト・エネルギーAをフリーズし、テスト・勇気を捨札にして「勇気」を起動した',
      ])
    })

    /** どの能力を起動したかは届かないので、コストに捨札が含まれるかは画面から分からない（ADR-0051）。 */
    it('起動型能力は、捨札にしたことを言わない', () => {
      const activated: DuelEvent = { kind: '行動した', player: '先攻', action: '起動型能力を起動する', card: 'ユニット', square: undefined }

      expect(texts(seenBy('先攻', paid('エネルギーA'), activated))).toEqual([
        'テスト・エネルギーAをフリーズし、テスト・ユニットの能力を起動した',
      ])
    })
  })

  /**
   * フェイズやステップの始めに自動で行われる処理（#157）。
   *
   * 枚数と名指しは別に届く（`log.ts` の `リリースした`）。名指しが落ちても何枚だったか
   * は落ちていないので、名前が出せない分は枚数で言う。行が出るのは行われた時だけなので、
   * 「行われなかった」を言い分ける必要はここに無い。
   */
  describe('自動で行われる処理', () => {
    const ANOTHER_SQUARE: Square = { row: 0, column: 0 }

    /** そのできごとと、名前を引ける 2 枚が届いた盤面。 */
    function withTwoNamed(...events: readonly DuelEvent[]): WirePerspective {
      const board = withSquare(withLog(...events), ANOTHER_SQUARE, [instance('もう 1 枚', '先攻')])
      return board
    }

    // 総合ルール 第3部 第5章 1
    it('リリースされたカードの名前が、ゾーンとあわせて出る', () => {
      const board = withTwoNamed({
        kind: 'リリースした',
        player: '先攻',
        released: [{ zone: 'エネルギーゾーン', count: 2, cards: ['置いてある', 'もう 1 枚'] }],
      })

      // 区切りは `、` である。カード名そのものが `・` を含む（「テスト・置いてある」）ので、
      // `・` で繋ぐとどこまでが 1 枚なのか読めなくなる。
      expect(logLines(board)).toEqual([
        {
          kind: 'できごと',
          whose: '自分',
          text: 'リリース（エネルギーゾーン）：テスト・置いてある、テスト・もう 1 枚',
          depth: 0,
        },
      ])
    })

    /**
     * 1 件のできごとが、ゾーンの数だけの行になる（`view-model.ts` の `linesOf`）。
     *
     * 並びは届いたとおりのままである。1 件から作っているので、リリースした順と行の
     * 前後が入れ替わることはない（`log.ts` の `リリースした`）。
     */
    it('ゾーンをまたいだリリースは、ゾーンごとの行になる', () => {
      const board = withTwoNamed({
        kind: 'リリースした',
        player: '先攻',
        released: [
          { zone: 'スクエア', count: 1, cards: ['置いてある'] },
          { zone: 'エネルギーゾーン', count: 1, cards: ['もう 1 枚'] },
        ],
      })

      // 画面は新しい順に出す（#111）ので、届いた並びとは逆に出る。
      expect(texts(board)).toEqual([
        'リリース（エネルギーゾーン）：テスト・もう 1 枚',
        'リリース（バトルスペース）：テスト・置いてある',
      ])
    })

    /**
     * スクエアだけは「バトルスペース」と呼ぶ（`orientedZoneLabel`）。
     *
     * 総合ルール 第2部 第21章 1-1: スクエアはそれぞれが単独のゾーンである。まとめて
     * リリースされた分に単数のゾーン名を貼ると、9 つの別々のゾーンを 1 つのように見せる
     * ことになる。呼び替えるのは画面だけで、届くできごとは `スクエア` のままである。
     */
    it('スクエアからのリリースは、バトルスペースと出る', () => {
      const event: DuelEvent = {
        kind: 'リリースした',
        player: '先攻',
        released: [{ zone: 'スクエア', count: 1, cards: ['置いてある'] }],
      }
      const board = withLog(event)

      expect(texts(board)).toEqual(['リリース（バトルスペース）：テスト・置いてある'])
      // 届いたできごとは呼び替えられていない。
      expect(board.log[0]?.event).toEqual(event)
    })

    /**
     * スマッシュゾーンのカードは裏向きで、持ち主からも見られない（総合ルール 第2部
     * 第21章 7-3）。名前が出せない分を黙ると、届いているより少なく見せることになる。
     * ゾーンで分かれているので、名前の出ない分がどこの何枚だったのかが読める。
     */
    it('名指しされていない分は、そのゾーンの枚数で出る', () => {
      const board = withLog({
        kind: 'リリースした',
        player: '先攻',
        released: [
          { zone: 'エネルギーゾーン', count: 3, cards: ['置いてある'] },
          { zone: 'スマッシュゾーン', count: 2, cards: [] },
        ],
      })

      expect(texts(board)).toEqual([
        'リリース（スマッシュゾーン）：2枚',
        'リリース（エネルギーゾーン）：テスト・置いてあるほか2枚',
      ])
    })

    // 総合ルール 第3部 第6章 1-1
    it('ドローフェイズで引いたカードの名前が出る', () => {
      const board = withLog({ kind: 'カードを引いた', player: '先攻', card: '置いてある' })

      expect(texts(board)).toEqual(['カードを引いた：テスト・置いてある'])
    })

    /** 名指しが落ちていれば、名前のところは出ない。「不明なカード」とも書かない。 */
    it('名指しされていなければ、引いたことだけが出る', () => {
      const board = withLog({ kind: 'カードを引いた', player: '後攻', card: undefined })

      expect(logLines(board)).toEqual([{ kind: 'できごと', whose: '相手', text: 'カードを引いた', depth: 0 }])
    })

    /** 総合ルール 第3部 第10章 1: 取り除かれるのは両者のカードとプレイヤーのダメージである。 */
    it('ダメージの除去は、誰のものにもならない', () => {
      const board = withLog({ kind: 'ダメージが取り除かれた' })

      expect(logLines(board)).toEqual([
        { kind: 'できごと', whose: undefined, text: 'ダメージが取り除かれた', depth: 0 },
      ])
    })

    // 総合ルール 第4部 第12章 3（ADR-0036）。「〈カード名〉はターンの終わりまでBP+2000」。
    describe('作成された継続効果', () => {
      const created = (card: string | undefined, amount: number): DuelEvent => ({
        kind: '命令を実行した',
        controller: '先攻',
        instruction: {
          kind: '継続効果を作成する',
          card,
          duration: 'ターンの終わりまで',
          change: { kind: 'ＢＰの変更', amount },
        },
      })

      it('作ったことは、対象の名前と期限と変更の内容で出る', () => {
        expect(logLines(withLog(created('置いてある', 2000)))).toEqual([
          { kind: 'できごと', whose: '自分', text: 'テスト・置いてあるはターンの終わりまでBP+2000', depth: 0 },
        ])
      })

      it('下げる変更は、マイナスの符号で出る', () => {
        expect(texts(withLog(created('置いてある', -1000)))).toEqual(['テスト・置いてあるはターンの終わりまでBP-1000'])
      })

      it('名指しされていなければ、名前を添えない', () => {
        expect(texts(withLog(created(undefined, 2000)))).toEqual(['ターンの終わりまでBP+2000'])
      })

      it('ＳＰの変更は、SP の文で出る。符号の付け方はＢＰと同じ', () => {
        const spCreated = (amount: number): DuelEvent => ({
          kind: '命令を実行した',
          controller: '先攻',
          instruction: {
            kind: '継続効果を作成する',
            card: '置いてある',
            duration: 'ターンの終わりまで',
            change: { kind: 'ＳＰの変更', amount },
          },
        })

        expect(texts(withLog(spCreated(1000)))).toEqual(['テスト・置いてあるはターンの終わりまでSP+1000'])
        expect(texts(withLog(spCreated(-500)))).toEqual(['テスト・置いてあるはターンの終わりまでSP-500'])
      })

      it('能力の付与は、「〈カード名〉はターンの終わりまで「夢」を得た」の文で出る', () => {
        const granted: DuelEvent = {
          kind: '命令を実行した',
          controller: '先攻',
          instruction: {
            kind: '継続効果を作成する',
            card: '置いてある',
            duration: 'ターンの終わりまで',
            change: { kind: '能力の付与', keyword: '夢' },
          },
        }

        expect(texts(withLog(granted))).toEqual(['テスト・置いてあるはターンの終わりまで「夢」を得た'])
      })

      // ADR-0071。誘発型能力は、表示のための文を「」で囲んで言う。
      const change = (card: string, kind: LoggedContinuousChange, duration: 'ターンの終わりまで' | '次の相手のターンの終わりまで' = 'ターンの終わりまで'): DuelEvent => ({
        kind: '命令を実行した',
        controller: '先攻',
        instruction: { kind: '継続効果を作成する', card, duration, change: kind },
      })
      const wins: LoggedContinuousChange = { kind: '誘発型能力の付与', description: 'このカードがバトルに勝った時、カードを1枚引く。' }
      const onlyUp: LoggedContinuousChange = { kind: '移動方向の変更', method: '置き換える', directions: ['上'] }

      it('誘発型能力の付与は、与えられた能力の文を「」で囲んで言う', () => {
        expect(texts(withLog(change('置いてある', wins)))).toEqual([
          'テスト・置いてあるはターンの終わりまで「このカードがバトルに勝った時、カードを1枚引く。」を得た',
        ])
      })

      // ADR-0088。
      it('移動を妨げる能力の付与は、与えられた能力の文を「」で囲んで言う', () => {
        const prevents: LoggedContinuousChange = { kind: '移動を妨げる能力の付与', description: 'このカードは中央のラインに移動できない。' }

        expect(texts(withLog(change('置いてある', prevents)))).toEqual([
          'テスト・置いてあるはターンの終わりまで「このカードは中央のラインに移動できない。」を得た',
        ])
      })

      // ADR-0065・ADR-0088。期限は、効果の支配者（ここでは先攻）を見る人に合わせて言う。「」の中はカードの文のまま。
      it('期限が次の相手のターンの終わりまでの行は、支配者には「相手の」、その相手には「こちらの」と言う', () => {
        const prevents: LoggedContinuousChange = { kind: '移動を妨げる能力の付与', description: 'このカードは中央のラインに移動できない。' }
        const board = withLog(change('置いてある', prevents, '次の相手のターンの終わりまで'))

        expect(texts(board)).toEqual(['テスト・置いてあるは相手のターンの終わりまで「このカードは中央のラインに移動できない。」を得た'])
        expect(texts({ ...board, viewer: '後攻' })).toEqual([
          'テスト・置いてあるはこちらのターンの終わりまで「このカードは中央のラインに移動できない。」を得た',
        ])
      })

      it('数値の変更の行も、期限を見る人に合わせて言う', () => {
        const board = withLog(change('置いてある', { kind: 'ＢＰの変更', amount: 1000 }, '次の相手のターンの終わりまで'))

        expect(texts(board)).toEqual(['テスト・置いてあるは相手のターンの終わりまでBP+1000'])
        expect(texts({ ...board, viewer: '後攻' })).toEqual(['テスト・置いてあるはこちらのターンの終わりまでBP+1000'])
      })

      it('「元気」の付与は、「〈カード名〉はターンの終わりまで「元気」を得た」の文になる', () => {
        expect(texts(withLog(change('置いてある', { kind: '能力の付与', keyword: '元気' })))).toEqual([
          'テスト・置いてあるはターンの終わりまで「元気」を得た',
        ])
      })

      it('移動方向の追加は、追加した後の向きを矢印で言う', () => {
        const added: LoggedContinuousChange = { kind: '移動方向の変更', method: '追加する', directions: ['上', '下', '左', '右'] }

        expect(texts(withLog(change('置いてある', added)))).toEqual([
          'テスト・置いてあるはターンの終わりまで移動方向が↑↓←→になった',
        ])
      })

      it('移動方向の変更は、矢印で言う', () => {
        expect(texts(withLog(change('置いてある', onlyUp)))).toEqual(['テスト・置いてあるはターンの終わりまで移動方向が↑になった'])
        expect(
          texts(withLog(change('置いてある', { kind: '移動方向の変更', method: '置き換える', directions: ['上', '右', '左', '下'] }))),
        ).toEqual(['テスト・置いてあるはターンの終わりまで移動方向が↑→←↓になった'])
      })

      // 変更の種類を足したのに画面が古いと、BP の文として出てしまう（#285）。読めなかったことを出す。
      it('この画面が知らない種類の変更は、誤った文を出さず、表示できないログにする', () => {
        const unknown = {
          kind: '命令を実行した',
          controller: '先攻',
          instruction: {
            kind: '継続効果を作成する',
            card: '置いてある',
            duration: 'ターンの終わりまで',
            change: { kind: 'この画面が知らない変更', amount: 1000 },
          },
        } as unknown as DuelEvent

        expect(logLines(withLog(unknown))).toEqual([
          { kind: 'できごと', whose: undefined, text: '（表示できないログ）', depth: 0 },
        ])
      })

      // 同 第3部 第10章 1。ダメージの除去とは別のできごとで、誰のものにもならない。
      describe('終わったこと', () => {
        const ended = (...cards: readonly string[]): DuelEvent => ({
          kind: '継続効果が終了した',
          effects: cards.map((card) => ({ card, change: { kind: 'ＢＰの変更', amount: 1000 } as const })),
        })

        /** 名前を引けるカードが 2 枚スクエアにある盤面。 */
        function withTwoUnits(event: DuelEvent): WirePerspective {
          const board = withSquare(emptyBoard('先攻'), ON_SQUARE, [instance('置いてある', '先攻'), instance('別のユニット', '先攻')])
          return { ...board, log: logged([event]) }
        }

        it('名前を「、」で区切って出す。名前に「・」が入っていても紛れない', () => {
          expect(logLines(withTwoUnits(ended('置いてある', '別のユニット')))).toEqual([
            {
              kind: 'できごと',
              whose: undefined,
              text: 'ターンの終わりまでの効果が終わった：テスト・置いてある、テスト・別のユニット',
              depth: 0,
            },
          ])
        })

        it('同じカードの効果が重なっていても、名前は 1 度だけ出す', () => {
          expect(texts(withTwoUnits(ended('置いてある', '置いてある')))).toEqual([
            'ターンの終わりまでの効果が終わった：テスト・置いてある',
          ])
        })

        it('名指しされたカードが 1 枚も無ければ、名前を添えない', () => {
          expect(texts(withLog(ended()))).toEqual(['ターンの終わりまでの効果が終わった'])
        })
      })
    })

    // 総合ルール 第4部 第3章 4（ADR-0063）。「〈カード名〉は、いつ、どうなる」。
    describe('作成された誘発型能力', () => {
      const made = (
        card: string | undefined,
        trigger: 'あなたのターンの終わり' | 'ターンの終わり',
        controller: Player = '先攻',
      ): DuelEvent => ({
        kind: '命令を実行した',
        controller,
        instruction: { kind: '誘発型能力を作る', card, trigger, description: '手札に戻す' },
      })

      it('作成したことは、いつ誘発し、対象のカードをどうするかが出力される', () => {
        expect(logLines(withLog(made('置いてある', 'あなたのターンの終わり')))).toEqual([
          { kind: 'できごと', whose: '自分', text: '自分のターンの終わりに、テスト・置いてあるを手札に戻す', depth: 0 },
        ])
      })

      // 誰のターンかは、能力の支配者を基に見る人ごとに言い換える。支配者が相手の行は、主語「相手は、」を付け、
      // 支配者を「自身の」と言う（ADR-0065）。
      it('相手の能力は、主語を付け、自身のターンの終わりと言う', () => {
        expect(texts(withLog(made('置いてある', 'あなたのターンの終わり', '後攻')))).toEqual([
          '相手は、自身のターンの終わりに、テスト・置いてあるを手札に戻す',
        ])
      })

      it('誰のターンとも書かれていない「ターンの終わり」は、誰のターンとも言わない', () => {
        expect(texts(withLog(made('置いてある', 'ターンの終わり')))).toEqual([
          'ターンの終わりに、テスト・置いてあるを手札に戻す',
        ])
        expect(texts(withLog(made('置いてある', 'ターンの終わり', '後攻')))).toEqual([
          '相手は、ターンの終わりに、テスト・置いてあるを手札に戻す',
        ])
      })

      describe('対象を持たない能力（ADR-0065）', () => {
        const untargeted = (
          trigger: 'あなたのターンの終わり' | 'あなたのカードがスマッシュゾーンに置かれた時',
          duration: '次の相手のターンの終わりまで' | undefined,
          controller: Player = '先攻',
        ): DuelEvent => ({
          kind: '命令を実行した',
          controller,
          instruction: { kind: '対象を持たない誘発型能力を作る', trigger, description: '山札をシャッフルしてもよい', duration },
        })

        it('期限を持つ能力は、「〜まで、〜たびに、〜」と言い、期限に「次の」を付けない', () => {
          expect(texts(withLog(untargeted('あなたのカードがスマッシュゾーンに置かれた時', '次の相手のターンの終わりまで')))).toEqual([
            '相手のターンの終わりまで、自分のカードがスマッシュゾーンに置かれるたびに、山札をシャッフルしてもよい',
          ])
        })

        it('相手の能力は、主語「相手は、」を付け、支配者を「自身の」、見る人を「こちらの」と言う', () => {
          expect(
            texts(withLog(untargeted('あなたのカードがスマッシュゾーンに置かれた時', '次の相手のターンの終わりまで', '後攻'))),
          ).toEqual(['相手は、こちらのターンの終わりまで、自身のカードがスマッシュゾーンに置かれるたびに、山札をシャッフルしてもよい'])
        })

        it('期限を持たない能力は、期限を言わない', () => {
          expect(texts(withLog(untargeted('あなたのターンの終わり', undefined)))).toEqual([
            '自分のターンの終わりに、山札をシャッフルしてもよい',
          ])
        })
      })

      it('対象の名前が見えない時は、行を出力しない', () => {
        expect(texts(withLog(made(undefined, 'あなたのターンの終わり')))).toEqual([])
      })

      // この画面が知らない種類は、誤った文を作り出さず、読めなかったことを言う（#285）。
      it('知らない誘発イベントは、読めない行になる', () => {
        const unknown = made('置いてある', 'ターンの終わり')
        if (unknown.kind !== '命令を実行した' || unknown.instruction.kind !== '誘発型能力を作る') throw new Error('作成する行のはず')

        const sent = { ...unknown, instruction: { ...unknown.instruction, trigger: '未来の誘発' } } as unknown as DuelEvent

        expect(texts(withLog(sent))).toEqual(['（表示できないログ）'])
      })

      // 発生源は作成したカードで、ほかの能力の解決と同じ行（「誘発：〈名前〉」）になる。
      it('誘発して解決された行は、作成したカードの名前を言う', () => {
        const resolved: DuelEvent = { kind: '能力を解決した', controller: '先攻', via: '誘発', source: '置いてある' }

        expect(texts(withLog(resolved))).toEqual(['誘発：テスト・置いてある'])
      })
    })

    // 総合ルール 第3部 第18章 1
    it('回復ステップで回復した量が出る', () => {
      const board = withLog({ kind: 'ダメージを回復した', player: '後攻', amount: 2000 })

      expect(logLines(board)).toEqual([{ kind: 'できごと', whose: '相手', text: '2000ダメージを回復した', depth: 0 }])
    })

    /** 効果によるドロー（総合ルール 第2部 第21章 1-5）も、枚数と名指しの出し方は同じ。 */
    it('効果で引いたカードも、名前と枚数で出る', () => {
      const board = withLog({
        kind: '命令を実行した',
        controller: '後攻',
        instruction: { kind: 'カードを引く', player: '後攻', count: 2, cards: ['置いてある'] },
      })

      expect(texts(board)).toEqual(['相手が引いた：テスト・置いてあるほか1枚'])
    })

    it('効果で引いたカードが 1 枚も名指しされていなければ、枚数だけが出る', () => {
      const board = withLog({
        kind: '命令を実行した',
        controller: '後攻',
        instruction: { kind: 'カードを引く', player: '後攻', count: 2, cards: [] },
      })

      expect(texts(board)).toEqual(['相手が引いた：2枚'])
    })

    // ADR-0041。見た側にも見られた側にも、見たカードの名前が同じ内容で出る。
    describe('相手の手札を見た', () => {
      const looked = (controller: Player, cards: readonly string[], count = cards.length) =>
        withLog({
          kind: '命令を実行した',
          controller,
          instruction: { kind: '相手の手札を見る', count, cards },
        })

      it('見た側には「相手の手札を見た」と名前が出る', () => {
        expect(texts(looked('先攻', ['置いてある']))).toEqual(['相手の手札を見た：テスト・置いてある'])
      })

      it('見られた側には「相手が手札を見た」と、同じ名前が出る', () => {
        expect(texts(looked('後攻', ['置いてある']))).toEqual(['相手が手札を見た：テスト・置いてある'])
      })

      it('見た枚数が名指しより多ければ、残りは枚数で出す', () => {
        expect(texts(looked('先攻', ['置いてある'], 3))).toEqual(['相手の手札を見た：テスト・置いてあるほか2枚'])
      })

      it('0 枚を見たときは、0 枚と出す', () => {
        expect(texts(looked('先攻', []))).toEqual(['相手の手札を見た：0枚'])
      })

      it('行の持ち主は見た側である', () => {
        expect(logLines(looked('先攻', [])).map((line) => ('whose' in line ? line.whose : undefined))).toEqual(['自分'])
      })
    })

    // ADR-0052。捨てたのは支配者の相手で、見る人ごとに主語を入れ替える。名前は 2 人に出る。
    describe('相手に手札を捨てさせた・見せた', () => {
      const discarded = (controller: Player, cards: readonly string[], count = cards.length) =>
        withLog({ kind: '命令を実行した', controller, instruction: { kind: '相手に手札を捨てさせる', count, cards } })
      const revealed = (controller: Player, cards: readonly string[]) =>
        withLog({
          kind: '命令を実行した',
          controller,
          instruction: { kind: '相手に手札を見せる', count: cards.length, cards },
        })

      it('支配者には「相手が手札を捨てた」、相手には「自分が手札を捨てた」と、同じ名前が出る', () => {
        expect(texts(discarded('先攻', ['置いてある']))).toEqual(['相手が手札を捨てた：テスト・置いてある'])
        expect(texts(discarded('後攻', ['置いてある']))).toEqual(['自分が手札を捨てた：テスト・置いてある'])
      })

      it('支配者には「相手に手札を見せた」、相手には「相手の手札を見た」と出る', () => {
        expect(texts(revealed('先攻', ['置いてある']))).toEqual(['相手に手札を見せた：テスト・置いてある'])
        expect(texts(revealed('後攻', ['置いてある']))).toEqual(['相手の手札を見た：テスト・置いてある'])
      })

      it('0 枚の時は、今の「手札を見た」の行と同じ扱いで 0 枚と出す', () => {
        expect(texts(revealed('先攻', []))).toEqual(['相手に手札を見せた：0枚'])
      })
    })

    // ADR-0042。山札の中身は、見た側にも相手にも、ログには名前を出さない。
    describe('山札を見た・シャッフルした', () => {
      const read = (controller: Player, count: number) =>
        withLog({ kind: '命令を実行した', controller, instruction: { kind: '自分の山札を読む', count } })
      const shuffled = (controller: Player, withPlan: boolean) =>
        withLog({ kind: '命令を実行した', controller, instruction: { kind: '山札をシャッフルする', withPlan } })

      it('見た側には「山札を見た」と枚数だけが出る', () => {
        expect(texts(read('先攻', 32))).toEqual(['山札を見た：32枚'])
      })

      it('相手には「相手が山札を見た」と枚数だけが出る', () => {
        expect(texts(read('後攻', 32))).toEqual(['相手が山札を見た：32枚'])
      })

      it('シャッフルしたことは、持ち主ごとに出る', () => {
        expect(texts(shuffled('先攻', false))).toEqual(['自分の山札をシャッフルした'])
        expect(texts(shuffled('後攻', false))).toEqual(['相手の山札をシャッフルした'])
      })

      it('プランゾーンのカードも混ぜた時は、名前を出さずにプランを裏返したことを言う', () => {
        expect(texts(shuffled('先攻', true))).toEqual(['自分のプランを裏返し、山札をシャッフルした'])
        expect(texts(shuffled('後攻', true))).toEqual(['相手のプランを裏返し、山札をシャッフルした'])
      })
    })
  })

  // 総合ルール 第3部 第19章 1。表向きなのはそこだけなので、この時にしか名指しできない。
  it('希望ステップで表向きに置いたカードが出る', () => {
    const board = withLog({ kind: '希望ステップでめくった', player: '後攻', card: '置いてある', name: 'テスト・置いてある' })

    expect(texts(board)).toEqual(['テスト・置いてあるを希望ステップでめくった'])
  })

  /**
   * 総合ルール 第3部 第20章 1（#467）。スマッシュが確定するのは確定ステップなので、裏返したカードと、
   * 裏返した後のスマッシュの数を出力する。誰の行かは、希望ステップでめくった行と同じく見る人から言う。
   */
  describe('確定ステップで裏返した', () => {
    it('裏返したカードの名前と、裏返した後のスマッシュの数が出力される', () => {
      const board = withLog({ kind: '確定ステップで裏返した', player: '後攻', name: 'テスト・裏返された', smashes: 5 })

      expect(logLines(board)).toEqual([
        { kind: 'できごと', whose: '相手', text: 'テスト・裏返されたを裏返した。スマッシュが5になった', depth: 0 },
      ])
    })

    it('裏返すカードが無かった時は、スマッシュの数が変化しなかったことを出力する', () => {
      const board = withLog({ kind: '確定ステップで裏返した', player: '先攻', name: undefined, smashes: 5 })

      expect(logLines(board)).toEqual([
        { kind: 'できごと', whose: '自分', text: '裏返すカードは無かった。スマッシュは5のまま', depth: 0 },
      ])
    })

    // 総合ルール 第3部 第20章 1-1。同時に処理する時は、エンジンがアクティブプレイヤーの分を先に積む。
    // ログは新しいものが先頭に表示される（#111）ので、後から積んだ非アクティブプレイヤーの行が上に来る。
    it('同時に処理した時は、プレイヤーごとに 1 行ずつ、積まれた順に出力される', () => {
      const board = withLog(
        { kind: '確定ステップで裏返した', player: '先攻', name: 'テスト・先の', smashes: 3 },
        { kind: '確定ステップで裏返した', player: '後攻', name: 'テスト・後の', smashes: 6 },
      )

      expect(logLines(board).map(({ whose, text }) => `${whose}：${text}`)).toEqual([
        '相手：テスト・後のを裏返した。スマッシュが6になった',
        '自分：テスト・先のを裏返した。スマッシュが3になった',
      ])
    })
  })

  /**
   * #139。盤面から居なくなったカードの名前は、`namedInLog` から引く。
   *
   * ログの名指しはそのできごとの時に見えていたかで残る（#129）のに対して、盤面に載って
   * いるのはいま見えているカードだけである。山札に戻ったカードのように、名指しは残って
   * いるのに盤面から引けないものがあるので、引く先をサーバが揃えて送ってくる。
   */
  describe('盤面から居なくなったカード', () => {
    /** そのできごとと、盤面に載っていない 1 枚の名前が届いた盤面。 */
    function withNamedInLog(event: DuelEvent, ...named: readonly WireCardInstance[]): WirePerspective {
      return { ...withLog(event), namedInLog: named }
    }

    it('名前が届いていれば、その名前が出る', () => {
      const board = withNamedInLog(
        { kind: '行動した', player: '先攻', action: 'カードをプレイする', card: '戻された', square: undefined },
        instance('戻された', '先攻'),
      )

      expect(texts(board)).toEqual(['テスト・戻されたをプレイした'])
    })

    /** 届いていないものは、今までどおり補わない（#95）。 */
    it('名前が届いていなければ、不明なカードと出る', () => {
      const board = withLog({
        kind: '行動した',
        player: '先攻',
        action: 'カードをプレイする',
        card: '届いていない',
        square: undefined,
      })

      expect(texts(board)).toEqual(['不明なカードをプレイした'])
    })

    // #111。勝者は名前だけでなく支配者も引くので、そちらも同じところから引けている。
    it('バトルの勝者も、届いた名前と支配者で出る', () => {
      const board = withNamedInLog({ kind: 'バトルの勝敗が決まった', winner: '勝った' }, instance('勝った', '後攻'))

      expect(texts(board)).toEqual(['バトル結果：相手のテスト・勝ったの勝ち'])
    })
  })

  /**
   * 裏返された後は盤面のどこにも見えなくなる（`namesIn` が名前を引けない）ので、盤面から
   * 引き直さず、できごとが持つ名前をそのまま出すことを見る。
   */
  it('盤面に見えていなくても、持っている名前が出る', () => {
    const board = withLog({ kind: '希望ステップでめくった', player: '後攻', card: '見えなくなったカード', name: 'テスト・裏返された' })

    expect(texts(board)).toEqual(['テスト・裏返されたを希望ステップでめくった'])
  })

  // #111。CONTEXT.md「プランする」：山札の 1 番上をめくってプランゾーンに置く。
  describe('プランをめくった', () => {
    it('めくったカードが出る', () => {
      const board = withLog({ kind: 'プランをめくった', player: '先攻', card: '置いてある', discarded: undefined })

      expect(texts(board)).toEqual(['プランをめくった：テスト・置いてある'])
    })

    it('置き換えられた古いプランが捨札に置かれたことも出る', () => {
      const board: WirePerspective = {
        ...withSquare(emptyBoard('先攻'), ON_SQUARE, [instance('新しいプラン', '先攻'), instance('古いプラン', '先攻')]),
        log: logged([{ kind: 'プランをめくった', player: '先攻', card: '新しいプラン', discarded: '古いプラン' }]),
      }

      expect(texts(board)).toEqual(['プランをめくった：テスト・新しいプラン（テスト・古いプランを捨札へ）'])
    })
  })

  /**
   * #111、#160。総合ルール 第3部 第16章 1-1: バトルの勝敗はバトル終了ステップの開始時に
   * 判定される。決まった瞬間の行であって、バトルを閉じる行ではない。
   */
  describe('バトルの勝敗が決まった', () => {
    it('勝者が自分なら、カード名を添えて「勝ち」になる', () => {
      const board = withLog({ kind: 'バトルの勝敗が決まった', winner: '置いてある' })

      expect(texts(board)).toEqual(['バトル結果：自分のテスト・置いてあるの勝ち'])
    })

    it('勝者が相手なら、カード名を添えて「勝ち」になる', () => {
      const board: WirePerspective = {
        ...withSquare(emptyBoard('先攻'), ON_SQUARE, [instance('勝ったユニット', '後攻')]),
        log: logged([{ kind: 'バトルの勝敗が決まった', winner: '勝ったユニット' }]),
      }

      expect(texts(board)).toEqual(['バトル結果：相手のテスト・勝ったユニットの勝ち'])
    })

    it('引き分けなら「引き分け」になる', () => {
      const board = withLog({ kind: 'バトルの勝敗が決まった', winner: undefined })

      expect(texts(board)).toEqual(['バトル結果：引き分け'])
    })

    /** 勝者が名指しされていなければ、勝敗を作り出さない。 */
    it('勝者が見えていなければ勝敗を言わない', () => {
      const board = withLog({ kind: 'バトルの勝敗が決まった', winner: '見えていないカード' })

      expect(texts(board)).toEqual(['バトル結果'])
    })

    /** バトルを閉じる行は、勝敗を言わない区切りだけになる（#160）。 */
    it('バトルが終わった行は、勝敗を持たない区切りになる', () => {
      const board = withLog({ kind: 'バトルが終わった' })

      expect(logLines(board)).toEqual([{ kind: '区切り', whose: undefined, text: '=== バトル終了 ===', depth: 0 }])
    })
  })

  it('何も起きていなければ空', () => {
    expect(logLines(emptyBoard('先攻'))).toEqual([])
  })

  /**
   * サーバが先に新しくなると、開いたままの画面には、その画面が知らない種類のできごとが届く（#285）。
   * 型の上では起きないので、型を外して組む。
   */
  describe('この画面が知らない種類のできごと', () => {
    const UNKNOWN = { kind: 'この画面が知らないできごと', player: '後攻' } as unknown as DuelEvent

    it('表示できないことを言う 1 行になる。誰のものでもない', () => {
      expect(logLines(withLog(UNKNOWN))).toEqual([
        { kind: 'できごと', whose: undefined, text: '（表示できないログ）', depth: 0 },
      ])
    })

    it('前後の読めるできごとは、そのまま出る', () => {
      const board = withLog(
        { kind: 'ダメージを受けた', player: '先攻', amount: 1 },
        UNKNOWN,
        { kind: 'ダメージを受けた', player: '後攻', amount: 2 },
      )

      expect(texts(board)).toEqual(['2ダメージを受けた', '（表示できないログ）', '1ダメージを受けた'])
    })

    /** できごとの種類は読めても、中の命令の種類を知らないことがある。同じ行にする。 */
    it('知らない種類の命令も、同じ 1 行になる', () => {
      const instruction = { kind: 'この画面が知らない命令', card: '置いてある' } as unknown as LoggedInstruction
      const board = withLog({ kind: '命令を実行した', controller: '後攻', instruction })

      expect(logLines(board)).toEqual([
        { kind: 'できごと', whose: undefined, text: '（表示できないログ）', depth: 0 },
      ])
    })

    // ADR-0076・ADR-0038。新しいサーバが動きの値を追加した時や、値が届かなかった時に、表を引いて例外になると、
    // 盤面ごと描けなくなる。読めなかった行として扱う。
    it('置く行・「してもよい」の行で、動きの値を知らない、または値が無い時は、例外にせず表示できないログにする', () => {
      const unreadable = [{ kind: 'できごと', whose: undefined, text: '（表示できないログ）', depth: 0 }]
      const unknown = '知らない値'
      const instructions = [
        { kind: 'ゾーンへ置く', card: '置いてある', action: unknown, to: '手札', player: '先攻' },
        { kind: 'ゾーンへ置く', card: '置いてある', to: '手札', player: '先攻' },
        { kind: '山札の1番上をゾーンへ置く', card: '置いてある', action: unknown, to: '手札', player: '先攻' },
        { kind: 'スクエアへ置く', card: '置いてある', action: unknown, square: { row: 1, column: 1 } },
        { kind: 'スクエアへ置く', card: '置いてある', square: { row: 1, column: 1 } },
        { kind: 'してもよいか聞く', action: unknown, count: 1, cards: ['置いてある'], player: '先攻', answer: 'はい' },
        { kind: 'してもよいか聞く', action: unknown, count: 1, cards: ['置いてある'], player: '先攻', answer: 'いいえ' },
      ] as unknown as readonly LoggedInstruction[]

      for (const instruction of instructions) {
        expect(logLines(withLog({ kind: '命令を実行した', controller: '先攻', instruction }))).toEqual(unreadable)
      }
    })

    it('続けて届いても、まとめずに 1 件ずつ出る', () => {
      expect(texts(withLog(UNKNOWN, UNKNOWN))).toEqual(['（表示できないログ）', '（表示できないログ）'])
    })

    /** 字下げは他の行と同じ規則で決まる（手順の中の行は、囲む手順の深さに立つ）。 */
    it('入れ子の手順の中で届けば、他の行と同じだけ字下げされる', () => {
      const nested: readonly Procedure[] = [{ kind: 'バトル' }, { kind: 'スマッシュ判定', player: '先攻' }]
      const board = { ...emptyBoard('先攻'), log: [{ event: UNKNOWN, during: nested }] }

      expect(logLines(board)).toEqual([
        { kind: 'できごと', whose: undefined, text: '（表示できないログ）', depth: 1 },
      ])
    })

    /**
     * 画面が実際に通す道筋。届いた盤面は `boardView` で組まれ、新しく届いた分は演出と
     * 優先権の理由を作るところにも渡る。どこか 1 つでも投げれば、盤面ごと描けなくなる。
     */
    describe('盤面を組む道筋に通しても落ちない', () => {
      const RESOLVED: DuelEvent = { kind: '能力を解決した', controller: '先攻', via: '誘発', source: '置いてある' }
      const fresh: readonly DuelEvent[] = [
        RESOLVED,
        UNKNOWN,
        { kind: '命令を実行した', controller: '先攻', instruction: { kind: '破壊する', card: '置いてある' } },
      ]
      const board = withLog(...fresh)

      it('盤面の見た目が組めて、ログに表示できないことを言う行が入る', () => {
        expect(boardView(board).log.map((line) => line.text)).toContain('（表示できないログ）')
      })

      /** 知らない種類のできごとも「別種のできごと」なので、そこでカットインが切れる。 */
      it('カットインは見出しだけになり、後ろの命令は並ばない', () => {
        expect(cutInViews(board, logged(fresh))).toMatchObject([{ whose: '自分', lines: [] }])
      })

      it('優先権が来た理由は出ない', () => {
        expect(priorityReason(board, logged(fresh))).toBeUndefined()
      })
    })
  })

  /**
   * 進行そのもの（#133）。進行はどちらのプレイヤーのものでもない。ターンにも判定にも
   * 持ち主はいるが、進行させているのはルールである。
   */
  describe('進行', () => {
    /** 何ターン目の、誰の、どのフェイズか（`log.ts` の `Progress`）。 */
    function at(turn: number, active: Player, phase: Progress['phase']): Progress {
      return { turn, active, phase }
    }

    /** 同じターンの中で進むだけなら、フェイズだけを言えば足りる。 */
    it('同じターンの中では、フェイズだけが 1 行で出る', () => {
      const board = withLog({
        kind: '進行が変わった',
        from: at(2, '先攻', 'メインフェイズ'),
        to: at(2, '先攻', 'スマッシュフェイズ'),
      })

      expect(logLines(board)).toEqual([
        {
          kind: '区切り',
          whose: '自分',
          text: '=== 自分のメインフェイズ終了／スマッシュフェイズ開始 ===',
          depth: 0,
        },
      ])
    })

    /**
     * ターンの境目は、終わりと始まりを分けて読ませる。積まれているできごとは 1 件のまま
     * （`log.ts` の `進行が変わった`）なので、新しい順に出しても 2 行の前後は狂わない。
     */
    it('ターンの境目は、終わりと始まりの 2 行になる', () => {
      const board = withLog({
        kind: '進行が変わった',
        from: at(2, '先攻', 'リカバリーフェイズ'),
        to: at(3, '後攻', 'リリースフェイズ'),
      })

      // 新しいものが先頭に出る（#111）ので、始まりが上に来る。持ち主も入れ替わる。
      expect(logLines(board)).toEqual([
        { kind: '区切り', whose: '相手', text: '=== 相手の第 3 ターン開始（リリースフェイズ開始） ===', depth: 0 },
        { kind: '区切り', whose: '自分', text: '=== 自分の第 2 ターン終了（リカバリーフェイズ終了） ===', depth: 0 },
      ])
    })

    /**
     * デュエルは先攻のプレイヤーの第 1 ターンから始まる（総合ルール 第3部 第4章 1）ので、
     * 移ってくる元が無い。終わったものが無いぶん、始まりの 1 行だけになる。
     */
    it('デュエルの始まりは、終わりの行を伴わない', () => {
      const board = withLog({
        kind: '進行が変わった',
        from: undefined,
        to: at(1, '先攻', 'リリースフェイズ'),
      })

      expect(texts(board)).toEqual(['=== 自分の第 1 ターン開始（リリースフェイズ開始） ==='])
    })

    /**
     * 総合ルール 第3部 第10章 4。リカバリーフェイズのやり直しは、同じターンの同じフェイズへの
     * 移り変わりで届く。フェイズは終わっていないので、「終了」とは言わない。
     */
    it.each([
      ['先攻', '自分'],
      ['後攻', '相手'],
    ] as const)('リカバリーフェイズのやり直しは、%s のターンなら「%s」の開始（再）の 1 行になる', (active, whose) => {
      const board = withLog({
        kind: '進行が変わった',
        from: at(2, active, 'リカバリーフェイズ'),
        to: at(2, active, 'リカバリーフェイズ'),
      })

      expect(logLines(board)).toEqual([
        { kind: '区切り', whose, text: `=== ${whose}のリカバリーフェイズ開始（再） ===`, depth: 0 },
      ])
    })

    /**
     * 総合ルール 第3部 第11章 3。呼び名は条文の語をそのまま使う。ステップの区切りは
     * 手順の中にあるが、区切りとして読ませるので字下げしない。
     */
    it('バトルのステップは、条文の呼び名がそのまま出る', () => {
      const board = withLog({ kind: 'バトルのステップが変わった', step: '第１ダメージステップ' })

      expect(logLines(board)).toEqual([
        { kind: '区切り', whose: undefined, text: '--- 第１ダメージステップ ---', depth: 0 },
      ])
    })

    /** 誰の判定かは文の中で言う。区切りの行は、どちらのプレイヤーのものでもない。 */
    it('スマッシュ判定の始まりは、繰り返す回数とあわせて出る', () => {
      const board = withLog({ kind: 'スマッシュ判定が始まった', player: '後攻', repeats: 2 })

      expect(logLines(board)).toEqual([
        { kind: '区切り', whose: '相手', text: '=== 相手のスマッシュ判定開始（2 回） ===', depth: 0 },
      ])
    })

    it('スマッシュ判定の終わりも出る', () => {
      const board = withLog({ kind: 'スマッシュ判定が終わった', player: '先攻' })

      expect(logLines(board)).toEqual([
        { kind: '区切り', whose: '自分', text: '=== 自分のスマッシュ判定終了 ===', depth: 0 },
      ])
    })

    /**
     * 総合ルール 第3部 第17章 3: 繰り返して区別が必要な場合、「第１希望ステップ」のように
     * 表現する。回復ステップは 1 回だけなので数字が付かない。
     *
     * 誰の判定のステップかも言う。字下げが無いので、入れ子になった判定を見分けられるのは
     * これだけになる（同 2-2）。
     */
    it.each([
      ['回復ステップ', 0, '--- 自分の回復ステップ ---'],
      ['希望ステップ', 1, '--- 自分の第１希望ステップ ---'],
      ['確定ステップ', 2, '--- 自分の第２確定ステップ ---'],
    ] as const)('スマッシュ判定のステップは、何回目かとあわせて出る（%s）', (step, round, expected) => {
      const board = withLog({ kind: 'スマッシュ判定のステップが変わった', player: '先攻', step, round })

      expect(texts(board)).toEqual([expected])
    })

    it('待機中になったことと、戻ったことが出る', () => {
      const board = withLog(
        { kind: 'スマッシュ判定が待機中になった', player: '先攻' },
        { kind: 'スマッシュ判定が戻った', player: '先攻' },
      )

      // 新しいものが先頭に出る（#111）。
      expect(texts(board)).toEqual(['スマッシュ判定が戻った', 'スマッシュ判定が待機中になった'])
    })
  })

  /**
   * 字下げ（#133）。字下げが表すのは入れ子だけである。手順が 1 つ進行しているだけなら
   * それは進行の本筋なので、中の行も字下げしない。
   */
  describe('字下げ', () => {
    /** 進行中の手順を並べた盤面。深さだけを見るので、できごとの中身は問わない。 */
    function withDuring(...during: readonly (readonly Procedure[])[]): WirePerspective {
      return {
        ...emptyBoard('先攻'),
        log: during.map((each) => ({
          event: { kind: 'ダメージを受けた', player: '先攻', amount: 1000 },
          during: each,
        })),
      }
    }

    it('手順の外も、手順が 1 つ進行しているだけの中も、字下げしない', () => {
      const board = withDuring([], [{ kind: 'バトル' }], [{ kind: 'スマッシュ判定', player: '後攻' }])

      expect(logLines(board).map((line) => line.depth)).toEqual([0, 0, 0])
    })

    /** 総合ルール 第3部 第17章 2-2: スマッシュ判定中にスマッシュ判定が発生する。 */
    it('手順の中で始まった手順の中は、1 つ深くなる', () => {
      const board = withDuring([
        { kind: 'スマッシュ判定', player: '後攻' },
        { kind: 'スマッシュ判定', player: '先攻' },
      ])

      expect(logLines(board)[0]?.depth).toBe(1)
    })

    /**
     * 手順の始まりと終わりの行は、その手順自身の深さに立つ（`view-model.ts` の
     * `depthOf`）。外側の判定の中で始まった判定は、始まりの行から 1 つ深いところに出る。
     */
    it('入れ子になった手順は、始まりの行から深くなる', () => {
      const outer: readonly Procedure[] = [{ kind: 'スマッシュ判定', player: '後攻' }]
      const board: WirePerspective = {
        ...emptyBoard('先攻'),
        log: [
          // 外側の判定が始まり、そのステップが進み、待機して、内側の判定が始まる。
          { event: { kind: 'スマッシュ判定が始まった', player: '後攻', repeats: 1 }, during: [] },
          {
            event: { kind: 'スマッシュ判定のステップが変わった', player: '後攻', step: '希望ステップ', round: 1 },
            during: outer,
          },
          { event: { kind: 'スマッシュ判定が待機中になった', player: '後攻' }, during: outer },
          { event: { kind: 'スマッシュ判定が始まった', player: '先攻', repeats: 1 }, during: outer },
          {
            event: { kind: 'スマッシュ判定のステップが変わった', player: '先攻', step: '回復ステップ', round: 0 },
            during: [...outer, { kind: 'スマッシュ判定', player: '先攻' }],
          },
          { event: { kind: 'スマッシュ判定が終わった', player: '先攻' }, during: outer },
          { event: { kind: 'スマッシュ判定が戻った', player: '後攻' }, during: outer },
          { event: { kind: 'スマッシュ判定が終わった', player: '後攻' }, during: [] },
        ],
      }

      // 起きた順に戻して見る（`logLines` は新しい順に出す）。
      expect([...logLines(board)].reverse().map((line) => line.depth)).toEqual([0, 0, 0, 1, 1, 1, 0, 0])
    })

    /** 既存のできごとにも付く。できごとの型を 1 つずつ広げていないことが、ここに出る。 */
    it('もとからあるできごとも、入れ子の中なら字下げされる', () => {
      const board: WirePerspective = {
        ...emptyBoard('先攻'),
        log: [
          {
            event: { kind: 'ルールで捨札に置かれた', cards: [] },
            during: [{ kind: 'バトル' }, { kind: 'スマッシュ判定', player: '後攻' }],
          },
        ],
      }

      expect(logLines(board)[0]?.depth).toBe(1)
    })
  })
})

/**
 * 同じことを 2 回言う行を落とす（ADR-0064）。選んだ行は、同じ解決の中の後の命令の行が、選んだものを名指しする
 * 時に落とす。「してもよい」は、聞いた行と答えが 1 行で、その後の手札へ置いた行は落とす。
 */
describe('操作ログのまとめ', () => {
  const ON_SQUARE: Square = { row: 1, column: 1 }
  const OTHER_SQUARE: Square = { row: 1, column: 2 }
  const base = withSquare(withSquare(emptyBoard('先攻'), ON_SQUARE, [instance('A', '先攻')]), OTHER_SQUARE, [instance('B', '先攻')])
  const withLog = (...events: readonly DuelEvent[]): WirePerspective => ({ ...base, log: logged(events) })
  /** 出力された行の文。古いものが先（読む順）。 */
  const texts = (board: WirePerspective): readonly string[] =>
    logLines(board)
      .map((line) => line.text)
      .reverse()

  const RESOLVED: DuelEvent = { kind: '能力を解決した', controller: '先攻', via: '誘発', source: 'A' }
  const instruct = (instruction: LoggedInstruction): DuelEvent => ({ kind: '命令を実行した', controller: '先攻', instruction })
  /** 継続効果の変更 1 件のできごと（ADR-0071）。 */
  const change = (card: string, kind: LoggedContinuousChange, duration: 'ターンの終わりまで' | '次の相手のターンの終わりまで' = 'ターンの終わりまで'): DuelEvent => ({
    kind: '命令を実行した',
    controller: '先攻',
    instruction: { kind: '継続効果を作成する', card, duration, change: kind },
  })
  const wins: LoggedContinuousChange = { kind: '誘発型能力の付与', description: 'このカードがバトルに勝った時、カードを1枚引く。' }
  const onlyUp: LoggedContinuousChange = { kind: '移動方向の変更', method: '置き換える', directions: ['上'] }
  const choose = (card: string): DuelEvent => instruct({ kind: '選ぶ', card, square: undefined })
  const mayAsk = (answer: 'はい' | 'いいえ', action: '手札に加える', card = 'A'): DuelEvent =>
    instruct({ kind: 'してもよいか聞く', action, count: 1, cards: [card], player: '先攻', answer })
  const placeInHand = (card: string): DuelEvent => instruct({ kind: 'ゾーンへ置く', card, action: '手札に加える', to: '手札', player: '先攻' })

  // ADR-0088
  describe('2 枚を入れ替えた行', () => {
    const swap = instruct({ kind: '入れ替える', cards: ['A', 'B'] })

    it('2 枚を名指しする 1 行になり、選んだ行は出ない', () => {
      const board = withLog(RESOLVED, choose('A'), choose('B'), swap)

      expect(texts(board)).toEqual(['誘発：テスト・A', 'テスト・Aとテスト・Bを入れ替えた'])
    })

    it('支配者が相手の行は、主語を付ける', () => {
      const board = withLog({ kind: '命令を実行した', controller: '後攻', instruction: { kind: '入れ替える', cards: ['A', 'B'] } })

      expect(texts(board)).toEqual(['相手は、テスト・Aとテスト・Bを入れ替えた'])
    })
  })

  describe('選んだ行', () => {
    it('選んだカードを後の命令が名指しするなら、選んだ行は出ない', () => {
      const board = withLog(RESOLVED, choose('A'), instruct({ kind: '破壊する', card: 'A' }))

      expect(texts(board)).toEqual(['誘発：テスト・A', 'テスト・Aを破壊した'])
    })

    it('ゾーンへ置く行・ダメージの行も、選んだカードを名指しするなら同じ', () => {
      const board = withLog(
        RESOLVED,
        choose('A'),
        placeInHand('A'),
        choose('B'),
        instruct({ kind: 'ユニットにダメージを与える', card: 'B', amount: 3000 }),
      )

      expect(texts(board)).toEqual(['誘発：テスト・A', 'テスト・Aを自分の手札に加えた', 'テスト・Bに3000ダメージ'])
    })

    it('カードとスクエアを選んで、そのカードをそのスクエアへ置くなら、置く行だけになる', () => {
      const board = withLog(
        RESOLVED,
        choose('A'),
        instruct({ kind: '選ぶ', card: undefined, square: OTHER_SQUARE }),
        instruct({ kind: 'スクエアへ置く', card: 'A', action: 'リリースして置く', square: OTHER_SQUARE }),
      )

      expect(texts(board)).toHaveLength(2)
      expect(texts(board)[1]).toMatch(/^テスト・Aを.+にリリースして置いた$/)
    })

    it('後の命令が名指ししないなら、選んだ行は残る', () => {
      const board = withLog(RESOLVED, choose('A'), instruct({ kind: '破壊する', card: 'B' }))

      expect(texts(board)).toEqual(['誘発：テスト・A', 'テスト・Aを選択した', 'テスト・Bを破壊した'])
    })

    it('名指しする行が、次の手のあとにあるなら、選んだ行は残る', () => {
      const board = withLog(
        RESOLVED,
        choose('A'),
        { kind: '行動した', player: '先攻', action: 'プランする', card: undefined, square: undefined },
        instruct({ kind: '破壊する', card: 'A' }),
      )

      expect(texts(board)).toContain('テスト・Aを選択した')
    })

    it('選ばないことを選んだ行は、後の命令があっても残る', () => {
      const board = withLog(
        RESOLVED,
        instruct({ kind: '選ぶ', card: undefined, square: undefined, declined: true }),
        instruct({ kind: '破壊する', card: 'A' }),
      )

      expect(texts(board)).toEqual(['誘発：テスト・A', '選択しなかった', 'テスト・Aを破壊した'])
    })

    it('向きを変える行（リリース）・BP の変更の行も、選んだカードを名指しするなら同じ', () => {
      const board = withLog(
        RESOLVED,
        choose('A'),
        instruct({ kind: '向きを変える', card: 'A', orientation: 'リリース' }),
        choose('B'),
        instruct({ kind: '継続効果を作成する', card: 'B', duration: 'ターンの終わりまで', change: { kind: 'ＢＰの変更', amount: 1000 } }),
      )

      expect(texts(board)).toEqual(['誘発：テスト・A', 'テスト・Aをリリース', 'テスト・Bはターンの終わりまでBP+1000'])
    })

    // 画面が知らない種類の継続効果（古い画面）は、行が「読めなかった」になり、名前を出力しない。選んだ行を落とさない。
    it('後の行が名前を出力しない（読めない）なら、同じカードを名指ししていても、選んだ行は残る', () => {
      const unknownChange = { kind: 'この画面が知らない変更' } as unknown as LoggedContinuousChange
      const board = withLog(
        RESOLVED,
        choose('A'),
        instruct({ kind: '継続効果を作成する', card: 'A', duration: 'ターンの終わりまで', change: unknownChange }),
      )

      expect(texts(board)).toContain('テスト・Aを選択した')
    })

    // ADR-0052。相手が支配者の手札を見て選ぶ時、選んだ行の持ち主は相手、続く置く行の持ち主は支配者である。
    it('選んだ人と、名指しする行の持ち主が違うなら、選んだ行は残る（相手が選んだことが読める）', () => {
      const board = withLog(
        RESOLVED,
        { kind: '命令を実行した', controller: '後攻', instruction: { kind: '選ぶ', card: 'A', square: undefined } },
        instruct({ kind: 'ゾーンへ置く', card: 'A', action: '捨札に置く', to: '捨札', player: '先攻' }),
      )

      expect(logLines(board).map((line) => [line.whose, line.text]).reverse()).toEqual([
        ['自分', '誘発：テスト・A'],
        ['相手', 'テスト・Aを選択した'],
        ['自分', 'テスト・Aを自分の捨札に置いた'],
      ])
    })

    it('相手の視点でも、見えるカードなら同じようにまとまる', () => {
      const board = { ...withLog(RESOLVED, choose('A'), instruct({ kind: '破壊する', card: 'A' })), viewer: '後攻' as const }

      expect(texts(board)).toEqual(['誘発：テスト・A', 'テスト・Aを破壊した'])
    })
  })

  // 答えは「ひとつ戻る」で戻せ、戻すと選んだ行は消える。答えを待っている間は、確定する前の選んだ行を表示しない。
  describe('答えを待っている間', () => {
    const textsWhileChoosing = (board: WirePerspective): readonly string[] =>
      logLines(board, true)
        .map((line) => line.text)
        .reverse()

    it('いまの解決の選んだ行は、表示しない', () => {
      const board = withLog(RESOLVED, choose('A'))

      expect(texts(board)).toEqual(['誘発：テスト・A', 'テスト・Aを選択した'])
      expect(textsWhileChoosing(board)).toEqual(['誘発：テスト・A'])
    })

    it('選ばないことを選んだ行も、表示しない', () => {
      const board = withLog(RESOLVED, instruct({ kind: '選ぶ', card: undefined, square: undefined, declined: true }))

      expect(textsWhileChoosing(board)).toEqual(['誘発：テスト・A'])
    })

    it('前の解決の選んだ行は、確定しているので、そのまま表示する', () => {
      const board = withLog(
        RESOLVED,
        choose('A'),
        instruct({ kind: '破壊する', card: 'B' }),
        { kind: '能力を解決した', controller: '先攻', via: '誘発', source: 'B' },
        choose('B'),
      )

      expect(textsWhileChoosing(board)).toEqual(['誘発：テスト・A', 'テスト・Aを選択した', 'テスト・Bを破壊した', '誘発：テスト・B'])
    })

    it('選んだ行以外は、答えを待っていても表示する', () => {
      const board = withLog(RESOLVED, mayAsk('はい', '手札に加える'), placeInHand('A'), choose('B'))

      expect(textsWhileChoosing(board)).toEqual(['誘発：テスト・A', 'テスト・Aを自分の手札に加えた'])
    })

    it('カットインも、選んだ行は並べない（見出しは残る）', () => {
      const fresh: readonly DuelEvent[] = [RESOLVED, choose('A')]

      expect(cutInViews(base, logged(fresh), true)).toEqual([{ whose: '自分', heading: 'テスト・Aの効果、誘発！', lines: [] }])
      expect(cutInViews(base, logged(fresh))[0]?.lines).toEqual(['テスト・Aを選択した'])
    })
  })

  describe('してもよい', () => {
    it('「はい」なら、「手札に加える」の行が 1 行で出力され、続く手札へ置いた行は出力されない', () => {
      const board = withLog(RESOLVED, mayAsk('はい', '手札に加える'), placeInHand('A'))

      expect(texts(board)).toEqual(['誘発：テスト・A', 'テスト・Aを自分の手札に加えた'])
    })

    it('「いいえ」なら、「手札に加える」をしなかったことが 1 行で出力される', () => {
      const board = withLog(RESOLVED, mayAsk('いいえ', '手札に加える'))

      expect(texts(board)).toEqual(['誘発：テスト・A', 'テスト・Aを自分の手札に加えなかった'])
    })

    it('2 人の視点で同じ文が出力される。行の持ち主は、能力の支配者である', () => {
      const board = withLog(RESOLVED, mayAsk('はい', '手札に加える'))

      expect(logLines(board)[0]).toMatchObject({ whose: '自分', text: 'テスト・Aを自分の手札に加えた' })
      expect(logLines({ ...board, viewer: '後攻' })[0]).toMatchObject({ whose: '相手', text: '相手は、テスト・Aを自身の手札に加えた' })
    })

    // ADR-0076。置いた先のゾーンのプレイヤーは、対象のカードの持ち主で決まり、支配者とは限らない。
    it('対象が相手のカードなら、置いた先は相手のゾーンとして言う', () => {
      const board = withLog(
        RESOLVED,
        instruct({ kind: 'してもよいか聞く', action: '手札に加える', count: 1, cards: ['A'], player: '後攻', answer: 'はい' }),
      )

      expect(texts(board)).toEqual(['誘発：テスト・A', 'テスト・Aを相手の手札に加えた'])
      expect(texts({ ...board, viewer: '後攻' })).toEqual(['誘発：テスト・A', '相手は、テスト・Aをこちらの手札に加えた'])
    })

    it('対象を持たない動きの「いいえ」は、ゾーンを言わず、相手が支配者の行にだけ主語が付く', () => {
      const skipped: DuelEvent = {
        kind: '命令を実行した',
        controller: '後攻',
        instruction: { kind: 'してもよいか聞く', action: '1枚引く', count: 0, cards: [], player: undefined, answer: 'いいえ' },
      }

      expect(texts(withLog(skipped))).toEqual(['相手は、1枚引かなかった'])
      expect(texts({ ...withLog(skipped), viewer: '後攻' })).toEqual(['1枚引かなかった'])
    })

    it('相手の視点でも、「はい」の 1 行だけになる（手札へ置いた行は落ちる）', () => {
      const board = { ...withLog(RESOLVED, mayAsk('はい', '手札に加える'), placeInHand('A')), viewer: '後攻' as const }

      expect(texts(board)).toEqual(['誘発：テスト・A', '相手は、テスト・Aを自身の手札に加えた'])
    })

    it('続く別のカードの行は残る（手札に加えたあとに、手札のカードを選んで捨てる）', () => {
      const board = withLog(
        RESOLVED,
        mayAsk('はい', '手札に加える'),
        placeInHand('A'),
        choose('B'),
        instruct({ kind: 'ゾーンへ置く', card: 'B', action: '捨札に置く', to: '捨札', player: '先攻' }),
      )

      expect(texts(board)).toEqual(['誘発：テスト・A', 'テスト・Aを自分の手札に加えた', 'テスト・Bを自分の捨札に置いた'])
    })

    // 名指しが落ちたログ（見る人に見えていなかったカード）。枚数は残るが、名前が無いので行を言えない。
    it('名指しが落ちていたら、聞いた行は出さず、手札へ置いた行は落とさない', () => {
      const dropped = instruct({ kind: 'してもよいか聞く', action: '手札に加える', count: 1, cards: [], player: '先攻', answer: 'はい' })
      const board = withLog(RESOLVED, dropped, instruct({ kind: 'ゾーンへ置く', card: undefined, action: '手札に加える', to: '手札', player: '先攻' }))

      expect(texts(board)).toEqual(['誘発：テスト・A', 'カード1枚を自分の手札に加えた'])
    })
  })

    it('同じ解決の中で、同じ対象・同じ期限の、能力の付与と移動方向の変更は、1 行にまとめる', () => {
      const board = withLog(
        RESOLVED,
        change('A', wins),
        change('B', wins),
        change('A', onlyUp),
        change('B', onlyUp),
      )

      expect(texts(board)).toEqual([
        '誘発：テスト・A',
        'テスト・Aはターンの終わりまで「このカードがバトルに勝った時、カードを1枚引く。」を得て、移動方向が↑になった',
        'テスト・Bはターンの終わりまで「このカードがバトルに勝った時、カードを1枚引く。」を得て、移動方向が↑になった',
      ])
    })

    it('カットインでも、同じ解決の中の能力の付与と移動方向の変更を、1 行にまとめる', () => {
    const views = cutInViews(base, logged([RESOLVED, change('A', wins), change('A', onlyUp)]))

    expect(views.map((view) => view.lines)).toEqual([
      ['テスト・Aはターンの終わりまで「このカードがバトルに勝った時、カードを1枚引く。」を得て、移動方向が↑になった'],
    ])
  })

  it('後攻から見ても、先攻から見たのと同じ文になる', () => {
    const events = [RESOLVED, change('A', wins), change('A', onlyUp)]
    const fromFirst = texts({ ...base, viewer: '先攻', log: logged(events) })
    const fromSecond = texts({ ...base, viewer: '後攻', log: logged(events) })

    expect(fromSecond).toEqual(fromFirst)
    expect(fromSecond).toContain(
      'テスト・Aはターンの終わりまで「このカードがバトルに勝った時、カードを1枚引く。」を得て、移動方向が↑になった',
    )
  })

  it('名前の見えないカードあての変更は、別のカードどうしをまとめない', () => {
    const hidden = (card: string): DuelEvent => ({
      kind: '命令を実行した',
      controller: '先攻',
      instruction: { kind: '継続効果を作成する', card: undefined, duration: 'ターンの終わりまで', change: { kind: '能力の付与', keyword: '夢' } },
    })

    expect(texts(withLog(RESOLVED, hidden('X'), hidden('Y'))).filter((text) => text.includes('を得た'))).toHaveLength(2)
  })

  it('期限が違えば、まとめない', () => {
      const board = withLog(RESOLVED, change('A', wins), change('A', onlyUp, '次の相手のターンの終わりまで'))

      expect(texts(board)).toEqual([
        '誘発：テスト・A',
        'テスト・Aはターンの終わりまで「このカードがバトルに勝った時、カードを1枚引く。」を得た',
        'テスト・Aは相手のターンの終わりまで移動方向が↑になった',
      ])
    })

    // ADR-0065・ADR-0088。
    it('1 行にまとめた行も、期限を見る人に合わせて言う', () => {
      const until = '次の相手のターンの終わりまで'
      const board = withLog(RESOLVED, change('A', wins, until), change('A', onlyUp, until))
      const line = (whose: string) => `テスト・Aは${whose}のターンの終わりまで「このカードがバトルに勝った時、カードを1枚引く。」を得て、移動方向が↑になった`

      expect(texts(board)).toEqual(['誘発：テスト・A', line('相手')])
      expect(texts({ ...board, viewer: '後攻' })).toContain(line('こちら'))
    })

    it('解決が別なら、同じ対象でもまとめない', () => {
      const board = withLog(RESOLVED, change('A', wins), RESOLVED, change('A', onlyUp))

      expect(texts(board).filter((text) => text.startsWith('テスト・A'))).toEqual([
        'テスト・Aはターンの終わりまで「このカードがバトルに勝った時、カードを1枚引く。」を得た',
        'テスト・Aはターンの終わりまで移動方向が↑になった',
      ])
    })

    it('移動方向の置き換えが重なれば、あとのものだけを言う', () => {
      const board = withLog(
        RESOLVED,
        change('A', onlyUp),
        change('A', { kind: '移動方向の変更', method: '置き換える', directions: ['右'] }),
      )

      expect(texts(board)).toEqual(['誘発：テスト・A', 'テスト・Aはターンの終わりまで移動方向が→になった'])
    })

    it('数値の変更は、同じ対象・同じ期限でも 1 件ずつの行のまま残し、結果の帯と同じまとめの行を見出しにして、その下に並べる', () => {
      const board = withLog(
        RESOLVED,
        change('A', { kind: 'ＢＰの変更', amount: 1000 }),
        change('A', { kind: 'ＳＰの変更', amount: 500 }),
      )

      // ログは新しい行が上に並ぶ。まとまりの中だけは、まとめの行を上に置く。
      expect(logLines(board).map(({ text, fold }) => [text, fold?.role])).toEqual([
        ['テスト・Aはターンの終わりまでBP+1000、SP+500', 'まとめ'],
        ['テスト・Aはターンの終わりまでSP+500', '1体'],
        ['テスト・Aはターンの終わりまでBP+1000', '1体'],
        ['誘発：テスト・A', undefined],
      ])
      const keys = new Set(logLines(board).flatMap(({ fold }) => (fold === undefined ? [] : [fold.key])))
      expect(keys.size).toBe(1)
    })

  /**
   * 手の行の直後に、その手のカードの解決を始めた行が続く時は、手の行が見出しを兼ね、解決を始めた行は出力しない
   * （ADR-0077）。ストラテジーをプレイすると、エンジンは手の行を積んだ直後に、そのカードの効果の解決を始める
   * （`play.ts` の `resolveInResolveZone`）。トラップの発動・起動型能力・「勇気」も同じ並びになる。
   */
  describe('手の行が見出しを兼ねる解決', () => {
    /** 見る人ごとの盤面。S（ストラテジー）・T（トラップ）・C（「勇気」）・E（エネルギー）の名前が届いている。 */
    const seenBy = (viewer: Player, ...events: readonly DuelEvent[]): WirePerspective => ({
      ...withSquare(withSquare(emptyBoard(viewer), ON_SQUARE, [instance('A', '先攻')]), OTHER_SQUARE, [instance('B', '後攻')]),
      namedInLog: [instance('S', '先攻'), instance('T', '先攻'), instance('C', '先攻'), instance('E', '先攻')],
      log: logged(events),
    })
    /** 出力された行。古いものが先（読む順）。 */
    const linesOf = (board: WirePerspective): readonly (readonly [string | undefined, string])[] =>
      logLines(board)
        .map((line) => [line.whose, line.text] as const)
        .reverse()

    const cost: DuelEvent = { kind: 'コストを支払った', player: '先攻', zone: 'エネルギーゾーン', card: 'E', purpose: 'プレイのコスト' }
    const act = (action: Extract<DuelEvent, { kind: '行動した' }>['action'], card: string | undefined, player: Player = '先攻'): DuelEvent => ({
      kind: '行動した',
      player,
      action,
      card,
      square: undefined,
    })
    const resolve = (via: ResolutionVia, source: string | undefined, controller: Player = '先攻'): DuelEvent => ({
      kind: '能力を解決した',
      controller,
      via,
      source,
    })
    const damage = instruct({ kind: 'ユニットにダメージを与える', card: 'B', amount: 4000 })

    it('ストラテジーをプレイした手の行の後に、効果の行が続く', () => {
      const board = seenBy('先攻', cost, act('カードをプレイする', 'S'), resolve('プレイ', 'S'), damage)

      expect(linesOf(board)).toEqual([
        ['自分', 'テスト・Eをフリーズし、テスト・Sをプレイした'],
        ['自分', 'テスト・Bに4000ダメージ'],
      ])
    })

    it('相手から見ても、同じ形になる', () => {
      const board = seenBy('後攻', cost, act('カードをプレイする', 'S'), resolve('プレイ', 'S'), damage)

      expect(linesOf(board)).toEqual([
        ['相手', 'テスト・Eをフリーズし、テスト・Sをプレイした'],
        ['相手', 'テスト・Bに4000ダメージ'],
      ])
    })

    // 見る人に見えないカードは、射影で名指しごと落ちる（`perspective.ts`）。手の行と解決を始めた行の
    // どちらも名指しが無く、並びと組み合わせは同じ手のものなので、同じく出力しない。
    it('名前が見えないカードでも、解決を始めた行は出力しない', () => {
      const board = seenBy('後攻', act('カードをプレイする', undefined), resolve('プレイ', undefined), damage)

      expect(linesOf(board)).toEqual([
        ['相手', 'カードをプレイした'],
        ['相手', 'テスト・Bに4000ダメージ'],
      ])
    })

    // 効果を持たないカードでも、解決の入口（`resolveEffect`）は解決を始めたことを積む。
    it('効果の行が無い時は、手の行だけが残る', () => {
      const board = seenBy('先攻', cost, act('カードをプレイする', 'S'), resolve('プレイ', 'S'))

      expect(linesOf(board)).toEqual([['自分', 'テスト・Eをフリーズし、テスト・Sをプレイした']])
    })

    it.each([
      ['トラップを発動する', '発動', 'T', 'テスト・Tを発動した'],
      ['「勇気」を起動する', '起動', 'C', 'テスト・Cを捨札にして「勇気」を起動した'],
      ['起動型能力を起動する', '起動', 'A', 'テスト・Aの能力を起動した'],
    ] as const)('%s手の後の、%sの解決を始めた行も出力しない', (action, via, card, line) => {
      const board = seenBy('先攻', act(action, card), resolve(via, card), damage)

      expect(linesOf(board)).toEqual([
        ['自分', line],
        ['自分', 'テスト・Bに4000ダメージ'],
      ])
    })

    it('手と経路の組み合わせが合わない解決（ユニットのプレイの後の誘発）は、行を残す', () => {
      const board = seenBy('先攻', act('カードをプレイする', 'A'), resolve('誘発', 'A'))

      expect(linesOf(board)).toEqual([
        ['自分', 'テスト・Aをプレイした'],
        ['自分', '誘発：テスト・A'],
      ])
    })

    // 型の上では起きない（エンジンはいつも経路を付けて積む）ので、型を外して組む。
    it('続く解決が無い手の後に、経路の無い解決を始めたできごとが届いても、行を残す', () => {
      const unrouted = resolve(undefined as unknown as ResolutionVia, undefined)
      const board = seenBy('先攻', act('エネルギーを置く', undefined), unrouted)

      expect(logLines(board)).toHaveLength(2)
    })

    it('手の行と別のカードの解決は、行を残す', () => {
      const board = seenBy('先攻', act('カードをプレイする', 'S'), resolve('プレイ', 'T'))

      expect(linesOf(board)).toEqual([
        ['自分', 'テスト・Sをプレイした'],
        ['自分', 'プレイ：テスト・T'],
      ])
    })

    it('手を行ったプレイヤーと解決の支配者が違えば、行を残す', () => {
      const board = seenBy('先攻', act('カードをプレイする', 'S'), resolve('プレイ', 'S', '後攻'))

      expect(linesOf(board)).toEqual([
        ['自分', 'テスト・Sをプレイした'],
        ['相手', 'プレイ：テスト・S'],
      ])
    })

    it('手の行と解決を始めた行の間に、別のできごとがあれば、行を残す', () => {
      const board = seenBy('先攻', act('カードをプレイする', 'S'), damage, resolve('プレイ', 'S'))

      expect(linesOf(board)).toEqual([
        ['自分', 'テスト・Sをプレイした'],
        ['自分', 'テスト・Bに4000ダメージ'],
        ['自分', 'プレイ：テスト・S'],
      ])
    })

    it.each(['誘発', '希望'] as const)('手の行を伴わない%sの解決を始めた行は、今のまま出力する', (via) => {
      const board = seenBy('先攻', resolve(via, 'A'), damage)

      expect(linesOf(board)).toEqual([
        ['自分', `${via}：テスト・A`],
        ['自分', 'テスト・Bに4000ダメージ'],
      ])
    })

    // 出力しないのは行だけで、解決のまとまりの区切りは「能力を解決した」のまま（ADR-0064）。
    it('選んだ行の落とし方は変化しない', () => {
      const board = seenBy('先攻', act('カードをプレイする', 'S'), resolve('プレイ', 'S'), choose('B'), damage)

      expect(linesOf(board)).toEqual([
        ['自分', 'テスト・Sをプレイした'],
        ['自分', 'テスト・Bに4000ダメージ'],
      ])
    })

    // 解決のまとまりの区切りは「能力を解決した」のまま（ADR-0071）。
    it('継続効果の行のまとめ方は変化しない', () => {
      const board = seenBy('先攻', act('カードをプレイする', 'S'), resolve('プレイ', 'S'), change('B', wins), change('B', onlyUp))

      expect(linesOf(board)).toEqual([
        ['自分', 'テスト・Sをプレイした'],
        ['自分', 'テスト・Bはターンの終わりまで「このカードがバトルに勝った時、カードを1枚引く。」を得て、移動方向が↑になった'],
      ])
    })

    it('カットインの見出しは変化しない', () => {
      const board = seenBy('先攻')
      const fresh = logged([cost, act('カードをプレイする', 'S'), resolve('プレイ', 'S'), damage])

      expect(cutInViews(board, fresh)).toEqual([{ whose: '自分', heading: 'テスト・Sをプレイ！', lines: ['テスト・Bに4000ダメージ'] }])
    })
  })
})

/**
 * 効果の解決 1 つ分のカットイン（#104）。
 *
 * 見出しの言葉が経路と取り違えられていないこと、本文が命令から組み立てられること、
 * 見てはならないものが出ないことを見る。落とす判断はここに無いので、確かめられるのは
 * 「届いたできごとから作り出していないか」だけである。
 */
describe('カットイン', () => {
  const ON_SQUARE: Square = { row: 1, column: 1 }
  const board = withSquare(emptyBoard('先攻'), ON_SQUARE, [instance('置いてある', '先攻')])
  const NAME = 'テスト・置いてある'

  it.each([
    ['誘発', `${NAME}の効果、誘発！`],
    ['起動', `${NAME}の効果、起動！`],
    ['発動', `${NAME}を発動！`],
    ['プレイ', `${NAME}をプレイ！`],
    ['希望', `${NAME}の希望！`],
  ] as const)('見出しは経路ごとに変わる（%s）', (via, heading) => {
    const fresh: readonly DuelEvent[] = [{ kind: '能力を解決した', controller: '先攻', via, source: '置いてある' }]

    expect(cutInViews(board, logged(fresh)).map((view) => view.heading)).toEqual([heading])
  })

  it('発生源が名指しされていなければ、経路だけの見出しになる', () => {
    const fresh: readonly DuelEvent[] = [{ kind: '能力を解決した', controller: '先攻', via: '発動', source: undefined }]

    expect(cutInViews(board, logged(fresh))[0]?.heading).toBe('トラップを発動！')
  })

  /**
   * サーバが先に新しくなると、開いたままの画面には、その画面が知らない経路が届く（#285）。
   * 型の上では起きないので、型を外して組む。経路を言わない見出しにして、カットインは出す。
   */
  it.each([
    ['置いてある', `${NAME}の効果！`],
    [undefined, '効果！'],
  ] as const)('この画面が知らない経路なら、経路を言わない見出しになる（発生源 %s）', (source, heading) => {
    const via = 'この画面が知らない経路' as unknown as ResolutionVia
    const fresh: readonly DuelEvent[] = [
      { kind: '能力を解決した', controller: '先攻', via, source },
      { kind: '命令を実行した', controller: '先攻', instruction: { kind: '破壊する', card: '置いてある' } },
    ]

    expect(cutInViews(board, logged(fresh))).toEqual([{ whose: '自分', heading, lines: [`${NAME}を破壊した`] }])
  })

  it('本文は命令 1 つにつき 1 行になる', () => {
    const fresh: readonly DuelEvent[] = [
      { kind: '能力を解決した', controller: '先攻', via: '誘発', source: '置いてある' },
      { kind: '命令を実行した', controller: '先攻', instruction: { kind: '破壊する', card: '置いてある' } },
      { kind: '命令を実行した', controller: '先攻', instruction: { kind: 'プレイヤーにダメージを与える', player: '後攻', amount: 500 } },
    ]

    expect(cutInViews(board, logged(fresh))[0]?.lines).toEqual([`${NAME}を破壊した`, '相手に500ダメージ'])
  })

  // ADR-0064。選んだカードを、同じ解決の中の後の命令が名指しするなら、選んだ行は並べない。
  it('選んだカードを後の命令が名指しするなら、選んだ行は並べず、その命令の行だけになる', () => {
    const fresh: readonly DuelEvent[] = [
      { kind: '能力を解決した', controller: '先攻', via: '誘発', source: '置いてある' },
      { kind: '命令を実行した', controller: '先攻', instruction: { kind: '選ぶ', card: '置いてある', square: undefined } },
      { kind: '命令を実行した', controller: '先攻', instruction: { kind: '破壊する', card: '置いてある' } },
    ]

    expect(cutInViews(board, logged(fresh))[0]?.lines).toEqual([`${NAME}を破壊した`])
  })

  it('してもよいと答えた行は 1 行になり、続く手札へ置いた行は並べない', () => {
    const fresh: readonly DuelEvent[] = [
      { kind: '能力を解決した', controller: '先攻', via: '誘発', source: '置いてある' },
      {
        kind: '命令を実行した',
        controller: '先攻',
        instruction: { kind: 'してもよいか聞く', action: '手札に加える', count: 1, cards: ['置いてある'], player: '先攻', answer: 'はい' },
      },
      { kind: '命令を実行した', controller: '先攻', instruction: { kind: 'ゾーンへ置く', card: '置いてある', action: '手札に加える', to: '手札', player: '先攻' } },
    ]

    expect(cutInViews(board, logged(fresh))[0]?.lines).toEqual([`${NAME}を自分の手札に加えた`])
  })

  // 見えないカードを選んだ行は、カットインにも並べない。その行だけで本文が空になる解決は、空のカットインを出さない。
  it('見えないカードを選んだ行だけの解決は、カットインを出さない', () => {
    const fresh: readonly DuelEvent[] = [
      { kind: '能力を解決した', controller: '先攻', via: '誘発', source: '置いてある' },
      { kind: '命令を実行した', controller: '先攻', instruction: { kind: '選ぶ', card: undefined, square: undefined } },
    ]

    expect(cutInViews(board, logged(fresh))).toEqual([])
  })

  it('見えないカードを選んだ行は省かれ、ほかの行があればカットインは出る', () => {
    const fresh: readonly DuelEvent[] = [
      { kind: '能力を解決した', controller: '先攻', via: '誘発', source: '置いてある' },
      { kind: '命令を実行した', controller: '先攻', instruction: { kind: '選ぶ', card: undefined, square: undefined } },
      { kind: '命令を実行した', controller: '先攻', instruction: { kind: '破壊する', card: '置いてある' } },
    ]

    expect(cutInViews(board, logged(fresh))[0]?.lines).toEqual([`${NAME}を破壊した`])
  })

  // 読めない行（#285）が 1 つでもあれば、出さない行が混ざって本文が空になっても、見出しを残す（ADR-0038）。
  it('見えないカードを選んだ行と読めない行だけの解決は、見出しだけのカットインを出す', () => {
    const unknown = { kind: 'この画面が知らない命令', card: '置いてある' } as unknown as LoggedInstruction
    const fresh: readonly DuelEvent[] = [
      { kind: '能力を解決した', controller: '先攻', via: '誘発', source: '置いてある' },
      { kind: '命令を実行した', controller: '先攻', instruction: { kind: '選ぶ', card: undefined, square: undefined } },
      { kind: '命令を実行した', controller: '先攻', instruction: unknown },
    ]

    expect(cutInViews(board, logged(fresh))).toEqual([{ whose: '自分', heading: `${NAME}の効果、誘発！`, lines: [] }])
  })

  it('選択しなかった行は、カットインにも出る', () => {
    const fresh: readonly DuelEvent[] = [
      { kind: '能力を解決した', controller: '先攻', via: '誘発', source: '置いてある' },
      { kind: '命令を実行した', controller: '先攻', instruction: { kind: '選ぶ', card: undefined, square: undefined, declined: true } },
    ]

    expect(cutInViews(board, logged(fresh))[0]?.lines).toEqual(['選択しなかった'])
  })

  /**
   * この画面が知らない種類の命令（#285）。カットインは読める分を見せる演出なので、読めない行は
   * 並べない。読めなかったことはログの欄が言う。
   */
  describe('この画面が知らない種類の命令', () => {
    const UNKNOWN = { kind: 'この画面が知らない命令', card: '置いてある' } as unknown as LoggedInstruction
    const RESOLVED: DuelEvent = { kind: '能力を解決した', controller: '先攻', via: '誘発', source: '置いてある' }

    it('その行だけが省かれ、読める命令は並ぶ', () => {
      const fresh: readonly DuelEvent[] = [
        RESOLVED,
        { kind: '命令を実行した', controller: '先攻', instruction: UNKNOWN },
        { kind: '命令を実行した', controller: '先攻', instruction: { kind: '破壊する', card: '置いてある' } },
      ]

      expect(cutInViews(board, logged(fresh))[0]?.lines).toEqual([`${NAME}を破壊した`])
    })

    it('動きの値を知らない置く行も、その行だけが省かれる', () => {
      const unknownAction = {
        kind: 'ゾーンへ置く',
        card: '置いてある',
        action: '知らない値',
        to: '手札',
        player: '先攻',
      } as unknown as LoggedInstruction
      const fresh: readonly DuelEvent[] = [
        RESOLVED,
        { kind: '命令を実行した', controller: '先攻', instruction: unknownAction },
        { kind: '命令を実行した', controller: '先攻', instruction: { kind: '破壊する', card: '置いてある' } },
      ]

      expect(cutInViews(board, logged(fresh))[0]?.lines).toEqual([`${NAME}を破壊した`])
    })

    it('命令が全部読めなければ、見出しだけになる', () => {
      const fresh: readonly DuelEvent[] = [RESOLVED, { kind: '命令を実行した', controller: '先攻', instruction: UNKNOWN }]

      expect(cutInViews(board, logged(fresh))).toEqual([{ whose: '自分', heading: `${NAME}の効果、誘発！`, lines: [] }])
    })
  })

  /** 解決 → 命令 → 行動 → 解決 → 命令、で 2 つのカットインに切れる。 */
  it('次の別種のできごとが来ると切れる', () => {
    const fresh: readonly DuelEvent[] = [
      { kind: '能力を解決した', controller: '先攻', via: '誘発', source: '置いてある' },
      { kind: '命令を実行した', controller: '先攻', instruction: { kind: '選ぶ', card: '置いてある', square: undefined } },
      { kind: '行動した', player: '先攻', action: '優先権を放棄する', card: undefined, square: undefined },
      { kind: '能力を解決した', controller: '先攻', via: '起動', source: '置いてある' },
      { kind: '命令を実行した', controller: '先攻', instruction: { kind: '破壊する', card: '置いてある' } },
    ]

    const views = cutInViews(board, logged(fresh))

    expect(views).toHaveLength(2)
    expect(views[0]?.lines).toEqual([`${NAME}を選択した`])
    expect(views[1]?.lines).toEqual([`${NAME}を破壊した`])
  })

  it('無効化された能力は効果が実行されないので、カットインにならない', () => {
    const fresh: readonly DuelEvent[] = [{ kind: '能力が無効化された', controller: '先攻', source: '置いてある' }]

    expect(cutInViews(board, logged(fresh))).toEqual([])
  })

  it('「能力を解決した」で始まらない並びからは何も出ない', () => {
    const fresh: readonly DuelEvent[] = [
      { kind: '行動した', player: '先攻', action: '優先権を放棄する', card: undefined, square: undefined },
      { kind: '命令を実行した', controller: '先攻', instruction: { kind: '選ぶ', card: '置いてある', square: undefined } },
    ]

    expect(cutInViews(board, logged(fresh))).toEqual([])
  })

  it('誰のできごとかが出る', () => {
    const fresh: readonly DuelEvent[] = [{ kind: '能力を解決した', controller: '後攻', via: '誘発', source: undefined }]

    expect(cutInViews(board, logged(fresh))[0]?.whose).toBe('相手')
  })

  /** 見えないカードの名前は、画面のどこにも出ない（`view-model.test.ts` の他の描画と同じ）。 */
  it('見えないカードの名前は、カットインのどこにも出ない', () => {
    const secret = unitFace('テスト・見えないはずのカード')
    const secretBoard = withZone(board, '後攻', '手札', [{ kind: '見えていない', orientation: 'リリース' }])
    expect(JSON.stringify(secretBoard)).not.toContain(secret.name)

    const fresh: readonly DuelEvent[] = [
      { kind: '能力を解決した', controller: '先攻', via: '誘発', source: undefined },
      { kind: '命令を実行した', controller: '先攻', instruction: { kind: '破壊する', card: undefined } },
    ]

    expect(JSON.stringify(cutInViews(secretBoard, logged(fresh)))).not.toContain(secret.name)
  })

  it('新しく届いた分が空なら、カットインも空', () => {
    expect(cutInViews(board, [])).toEqual([])
  })
})

/**
 * 相手が何をして、いま優先権が回ってきたのか（#147）。
 *
 * 相手のユニットが味方エリアに移動してきた、のようなその場で割り込むかどうかを決める材料を
 * 打つところで読めるようにする。行える手を盤面の上に移した（#128）ので、確かめるのに操作ログ
 * まで目を往復させない。
 *
 * 出すのは直前の 1 手だけである。そこまでの経過はログ（#95）にある。
 */
describe('優先権が回ってきた理由', () => {
  const ON_SQUARE: Square = { row: 1, column: 1 }

  /** 相手のカードが 1 枚スクエアにある盤面。名前はそこから引ける。 */
  function board(): WirePerspective {
    return withSquare(emptyBoard('先攻'), ON_SQUARE, [instance('あいてのカード', '後攻')])
  }

  const moved: DuelEvent = {
    kind: '行動した',
    player: '後攻',
    action: 'ユニットを移動する',
    card: 'あいてのカード',
    square: ON_SQUARE,
  }

  /** 移動してきた先が分かることが、割り込むかどうかの判断に効く。 */
  it('相手が行った手が、何をしたのかの文で出る', () => {
    expect(priorityReason(board(), logged([moved]))).toBe('相手がテスト・あいてのカードを中央エリアの中央ラインに移動させました')
  })

  it.each([
    ['プランする', undefined, undefined, '相手がプランしました'],
    ['エネルギーを置く', 'あいてのカード', undefined, '相手がテスト・あいてのカードをエネルギーゾーンに置きました'],
    ['スマッシュする', 'あいてのカード', undefined, '相手がテスト・あいてのカードでスマッシュしました'],
    ['トラップを発動する', 'あいてのカード', undefined, '相手がテスト・あいてのカードを発動しました'],
    ['起動型能力を起動する', 'あいてのカード', undefined, '相手がテスト・あいてのカードの能力を起動しました'],
  ] as const)('%s も文になる', (action, card, square, expected) => {
    const event: DuelEvent = { kind: '行動した', player: '後攻', action, card, square }

    expect(priorityReason(board(), logged([event]))).toBe(expected)
  })

  /** 自分が打った手で優先権が動いたなら、読ませるものは無い。自分が何をしたかは知っている。 */
  it('自分が行った手では、何も出ない', () => {
    const mine: DuelEvent = { kind: '行動した', player: '先攻', action: 'プランする', card: undefined, square: undefined }

    expect(priorityReason(board(), logged([mine]))).toBeUndefined()
  })

  /**
   * バンクの解決やステップの進行で優先権が来た場合、行われた手は無い。効果の解決はカットイン
   * （#104）が出しているので、ここで言うと二重になる。
   */
  it('行われた手が無ければ、何も出ない', () => {
    const resolved: DuelEvent = { kind: '能力を解決した', controller: '後攻', source: 'あいてのカード', via: '誘発' }

    expect(priorityReason(board(), logged([resolved]))).toBeUndefined()
    expect(priorityReason(board(), logged([]))).toBeUndefined()
  })

  /** 1 回の盤面に手が複数あっても、優先権を渡してきたのは最後の 1 手である。 */
  it('手が複数あれば、直前の 1 手だけが出る', () => {
    const planned: DuelEvent = {
      kind: '行動した',
      player: '後攻',
      action: 'プランする',
      card: undefined,
      square: undefined,
    }

    expect(priorityReason(board(), logged([planned, moved]))).toBe(
      '相手がテスト・あいてのカードを中央エリアの中央ラインに移動させました',
    )
  })

  /**
   * 名指しは射影で落ちる（#129・#139）。相手の手札から出たカードのように、その時見えて
   * いなかったものは名前が出ない。見えていないものの名前を作らない（#95）。
   */
  it('名指しされていないカードは、名前を作り出さない', () => {
    const hidden: DuelEvent = {
      kind: '行動した',
      player: '後攻',
      action: 'トラップとしてプレイする',
      card: undefined,
      square: undefined,
    }

    expect(priorityReason(board(), logged([hidden]))).toBe('相手がカードをトラップとしてプレイしました')
  })

  /** ADR-0051。打つ手を決める前に読む文なので、直前の手だけを言う。コストは操作ログにある。 */
  it('コストを支払って行った手でも、コストは出ない', () => {
    const paid: DuelEvent = { kind: 'コストを支払った', player: '後攻', zone: 'エネルギーゾーン', card: 'あいてのカード', purpose: '移動のコスト' }

    expect(priorityReason(board(), logged([paid, moved]))).toBe(
      '相手がテスト・あいてのカードを中央エリアの中央ラインに移動させました',
    )
  })

  /** 自身を捨札にしたことは、操作ログでだけ言う（ADR-0051）。 */
  it('「勇気」は、捨札にしたことを言わない', () => {
    const courage: DuelEvent = { kind: '行動した', player: '後攻', action: '「勇気」を起動する', card: 'あいてのカード', square: undefined }

    expect(priorityReason(board(), logged([courage]))).toBe('相手がテスト・あいてのカードの「勇気」を起動しました')
  })
})

/** #175、ADR-0029。ロビーの対戦部屋一覧に並ぶ部屋。 */
describe('ロビー', () => {
  const UNRESTRICTED: WireRoomRules = { format: '構築戦', restriction: { kind: '制限なし' } }
  const RESTRICTED: WireRoomRules = {
    format: '構築戦',
    restriction: { kind: '禁止／制限リスト', id: 'リスト1', name: 'テストのリスト' },
  }
  const waiting = {
    code: 'ま',
    name: 'まっているへや',
    status: '相手を待っている',
    cpu: false,
    occupants: ['ぬし'],
    rules: UNRESTRICTED,
  } as const
  const playing = {
    code: 'う',
    name: 'うっているへや',
    status: '対戦中',
    cpu: false,
    occupants: ['ぬし', 'きゃく'],
    rules: RESTRICTED,
  } as const
  const withCpu = { code: 'し', name: 'ひとりのへや', status: '対戦中', cpu: true, occupants: ['ぬし'], rules: UNRESTRICTED } as const
  const over = {
    code: 'お',
    name: 'おわったへや',
    status: '終わった',
    cpu: false,
    occupants: ['ぬし', 'きゃく'],
    rules: UNRESTRICTED,
  } as const

  /** 一覧を見る人がまずしたいのは、打てる部屋に入ることである。 */
  it('入れる部屋が先に並ぶ', () => {
    expect(lobbyView([playing, waiting]).map((view) => view.code)).toEqual(['ま', 'う'])
  })

  it('入れるのは、相手を待っている部屋だけ', () => {
    expect(lobbyView([waiting, playing]).map((view) => view.joinable)).toEqual([true, false])
  })

  /** ADR-0029。人が相手を待っている部屋と、人同士で打っている部屋だけを並べる。外すのは画面の側。 */
  it('CPU との対戦と、終わった部屋は並ばない', () => {
    expect(lobbyView([withCpu, over, waiting]).map((view) => view.code)).toEqual(['ま'])
    expect(lobbyView([{ ...withCpu, status: '終わった' }])).toEqual([])
  })

  it('部屋が無ければ、並ぶものも無い', () => {
    expect(lobbyView([])).toEqual([])
  })

  /** ADR-0029。通信の値（`相手を待っている`）は変えず、出す文言だけ変える。 */
  it('状態は「待機中」「対戦中」の札の文言で出る', () => {
    expect(lobbyView([waiting, playing]).map((view) => view.status)).toEqual(['待機中', '対戦中'])
  })

  /**
   * ADR-0020、ADR-0029。誰がいるかを席ごとに出す。名乗りが席に座れる合言葉だった頃は出せなかった
   * （ADR-0009）が、席はログインから来る身元で決まるようになった（ADR-0019）。1 人目・VS・2 人目の
   * 位置を行ごとに揃えるために、1 行の文字列ではなく席で分ける。
   */
  it('席ごとの名前が入ってきた順に並び、空いている席は空になる', () => {
    expect(lobbyView([playing])[0]?.seats).toEqual(['ぬし', 'きゃく'])
    expect(lobbyView([waiting])[0]?.seats).toEqual(['ぬし', undefined])
  })

  it('誰もいなければ、どちらの席も空である', () => {
    expect(lobbyView([{ ...waiting, occupants: [] }])[0]?.seats).toEqual([undefined, undefined])
  })

  /** ADR-0029。サーバは名前の代わりに部屋を指す符号を入れて送る。符号は人に見せる意味が無い。 */
  it('名前を付けずに作った部屋は、作った人の名前で「〜の対戦部屋」と出る', () => {
    const unnamed = { ...waiting, name: waiting.code }

    expect(lobbyView([unnamed])[0]?.name).toBe('ぬしの対戦部屋')
    expect(lobbyView([{ ...unnamed, status: '対戦中', occupants: ['あ', 'い'] }])[0]?.name).toBe('あの対戦部屋')
  })

  it('名前を付けた部屋は、付けた名前のまま出る', () => {
    expect(lobbyView([waiting])[0]?.name).toBe('まっているへや')
  })

  /** ADR-0021。部屋がルールを持つので、入る前に分からなければならない。 */
  it('その部屋のルールが 1 行で並ぶ', () => {
    expect(lobbyView([playing])[0]?.rules).toBe('構築戦・テストのリスト')
  })

  it('禁止／制限リストを当てていない部屋は、制限なしと出る', () => {
    expect(lobbyView([waiting])[0]?.rules).toBe('構築戦・制限なし')
  })

  /** サーバが古い間、ルールは付いてこない（下の「誰がいるかが届かなくても」と同じ理由）。 */
  it('ルールが届かなくても、部屋は並ぶ', () => {
    const old = { ...waiting, rules: undefined } as unknown as WireRoom

    expect(lobbyView([old])[0]?.rules).toBeUndefined()
  })

  /** ADR-0029、#243。選んでいるデッキでは入れない部屋は、押す前に理由が分かる。判定は部屋のルールで当てる。 */
  it('入れない理由は、その部屋のルールで当てた結果が付く', () => {
    const seen: unknown[] = []
    const views = lobbyView([waiting, playing], (rules) => {
      seen.push(rules)
      return rules.restriction.kind === '制限なし' ? undefined : { reason: '入れない', outOfRules: true }
    })

    expect(views.map((view) => view.refusal)).toEqual([undefined, { reason: '入れない', outOfRules: true }])
    expect(seen).toEqual([waiting.rules, playing.rules])
  })

  it('入れない理由を尋ねなければ、どの部屋にも理由は付かない', () => {
    expect(lobbyView([waiting, playing]).map((view) => view.refusal)).toEqual([undefined, undefined])
  })

  /** サーバが古い間はルールが付いてこない。判定する材料が無い部屋は、押せるまま（押して断られる）にする。 */
  it('ルールが届かない部屋は、判定しない', () => {
    const old = { ...waiting, rules: undefined } as unknown as WireRoom

    expect(lobbyView([old], () => ({ reason: '入れない', outOfRules: true }))[0]?.refusal).toBeUndefined()
  })

  /** ADR-0020。誰と打っているかは、盤面ではなく席についた時に届いたものから出す。 */
  it('相手が誰かを 1 行で出す', () => {
    expect(opponentLine({ kind: '人間', name: 'かずお' })).toBe('かずお と対戦中')
    expect(opponentLine({ kind: 'CPU' })).toBe('CPU と対戦中')
  })

  /**
   * 画面とサーバは別々に配られ、同時には入れ替わらない（ADR-0013、ADR-0015）。サーバが古い
   * 間、この列は付いてこない。扱えずに投げると、ロビーが 1 つ並んだだけで画面が使えなくなる
   * ——根の部品は、組み立てで投げられると、画面全体を断りの 1 行に置き換えるためである。
   */
  it('誰がいるかが届かなくても、部屋は並ぶ', () => {
    const old = { code: 'ふ', name: 'ふるいサーバの部屋', status: '相手を待っている', cpu: false }

    const views = lobbyView([old as unknown as WireRoom])

    expect(views.map((view) => view.code)).toEqual(['ふ'])
    expect(views[0]?.seats).toEqual([undefined, undefined])
    // 作った人が分からなければ、符号を「〜の対戦部屋」にはできないので、届いた名前のまま出す。
    expect(views[0]?.name).toBe('ふるいサーバの部屋')
  })
})

describe('対戦部屋一覧の絞り込みとページ送り', () => {
  const room = (code: string, status: RoomView['status'], seats: RoomView['seats']): RoomView => ({
    code,
    name: `部屋${code}`,
    status,
    joinable: status === '待機中',
    seats,
    rules: undefined,
    refusal: undefined,
  })
  const views = [
    room('1', '待機中', ['ひより', undefined]),
    room('2', '対戦中', ['そら', 'ゆう']),
    room('3', '待機中', ['かず', undefined]),
  ]

  it('タブごとの件数は、探す文字に関わらず数える', () => {
    expect(roomListView(views, 'すべて', 'そら', 0).counts).toEqual({ すべて: 3, 待機中: 2, 対戦中: 1 })
  })

  it('タブで状態を絞り込む', () => {
    expect(roomListView(views, '待機中', '', 0).paged.items.map((view) => view.code)).toEqual(['1', '3'])
  })

  it('部屋名でもプレイヤーの名前でも探せる', () => {
    expect(roomListView(views, 'すべて', '部屋3', 0).paged.items.map((view) => view.code)).toEqual(['3'])
    expect(roomListView(views, 'すべて', ' ゆう ', 0).paged.items.map((view) => view.code)).toEqual(['2'])
  })

  it('当てはまる部屋が無ければ、0 件と数える', () => {
    expect(roomListView(views, 'すべて', 'いない', 0).matched).toBe(0)
  })

  /** ADR-0029。1 ページ 6 件。 */
  it('6 件ずつのページに分かれ、開いていたページが無くなれば最後のページに収める', () => {
    const many = Array.from({ length: 13 }, (_, index) => room(String(index), '待機中', ['あ', undefined]))

    const second = roomListView(many, 'すべて', '', 1).paged
    expect(second.items).toHaveLength(6)
    expect(second.pages).toBe(3)
    expect(roomListView(many, 'すべて', '', 9).paged.page).toBe(2)
    expect(roomListView(many, 'すべて', '', 9).paged.items).toHaveLength(1)
  })

  it('デッキは 5 件ずつのページに分かれる', () => {
    const decks = Array.from({ length: 7 }, (_, index) => index)

    expect(pagedOf(decks, 1, DECKS_PER_PAGE)).toEqual({ items: [5, 6], page: 1, pages: 2 })
    expect(pagedOf([], 0, DECKS_PER_PAGE)).toEqual({ items: [], page: 0, pages: 1 })
  })
})

/** 対戦画面のプレイヤーの枠に出す、相手の名前だけ（ADR-0027）。`opponentLine` と違って文にしない。 */
describe('opponentName', () => {
  it('人間が相手なら、その名前', () => {
    const opponent: Opponent = { kind: '人間', name: 'かずお' }

    expect(opponentName(opponent)).toBe('かずお')
  })

  it('CPU が相手なら「CPU」', () => {
    const opponent: Opponent = { kind: 'CPU' }

    expect(opponentName(opponent)).toBe('CPU')
  })
})

/** ゾーンを名前で引く（対戦画面の盤面組み立て、ADR-0027）。 */
describe('zoneOf（画面から呼ぶ形、`SideView` から直に引く）', () => {
  it('その名前のゾーンを返す', () => {
    const board = withZone(emptyBoard('先攻'), '先攻', '手札', [
      { kind: '見えている', instance: instance('てふだの1枚', '先攻') },
    ])
    const own = boardView(board).own

    expect(sideZoneOf(own, '手札').cards).toHaveLength(1)
  })

  /** `ZONE_ORDER` にある名前しか渡さないので、実際には起きない（`view-model.ts` の説明）。 */
  it('無い名前を渡すと、それと分かる形で壊れる', () => {
    const own = boardView(emptyBoard('先攻')).own

    expect(() => sideZoneOf({ ...own, zones: [] }, '手札')).toThrow('ゾーンが無い: 手札')
  })
})

/**
 * 表側が見えているカードを、識別子で引ける形にする（対戦画面のカードの一覧、ADR-0027）。
 * `zoneOf` だけでは引けない、山札から選ばせる候補の名前を引くのに使う（`view-model.ts` の
 * 説明）。
 */
describe('visibleCardViewsIn', () => {
  it('山札は枚数しか出さないゾーンだが、そこにいるカードも引ける', () => {
    const board = withZone(emptyBoard('先攻'), '先攻', '山札', [
      { kind: '見えている', instance: instance('山札の1枚', '先攻', { card: unitFace('テスト・山札の1枚') }) },
    ])

    const found = visibleCardViewsIn(board).get('山札の1枚')

    expect(found?.kind === '表' && found.name).toBe('テスト・山札の1枚')
  })

  it('スクエアのカードも引ける', () => {
    const unit = instance('スクエアの1枚', '先攻', { card: unitFace('テスト・盤上の1枚') })
    const board = withSquare(emptyBoard('先攻'), { row: 0, column: 0 }, [unit])

    expect(visibleCardViewsIn(board).get('スクエアの1枚')?.kind).toBe('表')
  })

  it('裏向きのカードは引けない', () => {
    const board = withZone(emptyBoard('先攻'), '先攻', '手札', [{ kind: '見えていない', orientation: 'リリース' }])

    expect(visibleCardViewsIn(board).size).toBe(0)
  })

  it('候補になっていないカードは引けない', () => {
    const board = withZone(emptyBoard('先攻'), '先攻', '手札', [
      { kind: '見えている', instance: instance('てふだの1枚', '先攻') },
    ])

    expect(visibleCardViewsIn(board).get('別のカード')).toBeUndefined()
  })
})

// ADR-0036。プランゾーンのカードに与えられたキーワード能力は、書かれたものと同じ並びで出る
// （アイコンを作る関数は同じ。ADR-0027）。
describe('継続効果を適用した後のキーワード能力', () => {
  const plan = instance('プラン', '先攻', { card: unitFace('テスト・プラン', { keywords: ['希望'] }) })
  const onPlanZone = (extra: Partial<WirePerspective> = {}): WirePerspective => ({
    ...withZone(emptyBoard('先攻'), '先攻', 'プランゾーン', [{ kind: '見えている', instance: plan }]),
    ...extra,
  })
  const planKeywords = (board: WirePerspective) => {
    const [card] = zoneOf(boardView(board), '自分', 'プランゾーン').cards
    return card?.kind === '表' ? card.keywords : undefined
  }

  it('与えられていなければ、書かれたキーワード能力が出る', () => {
    expect(planKeywords(onPlanZone())).toEqual(['希望'])
  })

  it('適用した後の並びが届けば、その並びが出る', () => {
    const board = onPlanZone({ effectiveKeywords: [{ card: 'プラン', keywords: ['夢', '希望'] }] })

    expect(planKeywords(board)).toEqual(['夢', '希望'])
  })

  it('別のカードの分は、効かない', () => {
    const board = onPlanZone({ effectiveKeywords: [{ card: '別のカード', keywords: ['夢'] }] })

    expect(planKeywords(board)).toEqual(['希望'])
  })

  // 画面とサーバは別々に配られる。古いサーバはこの項目を送らない。
  it('古いサーバでこの項目が届かなくても、落ちずに書かれたキーワード能力が出る', () => {
    const { effectiveKeywords: _, ...old } = onPlanZone()

    expect(planKeywords(old as unknown as WirePerspective)).toEqual(['希望'])
  })

  // 書かれたものと見分けるため、適用した後の並びから、書かれた分を引いた残りを「与えられた」とする。
  // 通信のデータの形式は変更しない（ADR-0070）。画面は、書かれたキーワード能力を面から取得する。
  describe('与えられた分', () => {
    const grantedKeywords = (board: WirePerspective) => {
      const [card] = zoneOf(boardView(board), '自分', 'プランゾーン').cards
      return card?.kind === '表' ? card.grantedKeywords : undefined
    }

    it('適用した後の並びのうち、書かれていないものが与えられた分になる', () => {
      const board = onPlanZone({ effectiveKeywords: [{ card: 'プラン', keywords: ['夢', '希望'] }] })

      expect(grantedKeywords(board)).toEqual(['夢'])
    })

    it('書かれたキーワード能力だけなら、与えられた分は無い', () => {
      expect(grantedKeywords(onPlanZone())).toEqual([])
    })

    // 書かれた「夢」に「夢」が重なっても、アイコンは 1 つのままで、強調も付かない（ADR-0073）。
    it('書かれたものと同じキーワード能力が与えられても、与えられた分にはならない', () => {
      const dreaming = instance('プラン', '先攻', { card: unitFace('テスト・夢のプラン', { keywords: ['夢'] }) })
      const board: WirePerspective = {
        ...withZone(emptyBoard('先攻'), '先攻', 'プランゾーン', [{ kind: '見えている', instance: dreaming }]),
        effectiveKeywords: [{ card: 'プラン', keywords: ['夢'] }],
      }

      expect(grantedKeywords(board)).toEqual([])
    })

    it('別のカードの分は、効かない', () => {
      const board = onPlanZone({ effectiveKeywords: [{ card: '別のカード', keywords: ['夢'] }] })

      expect(grantedKeywords(board)).toEqual([])
    })

    it('古いサーバでこの項目が届かなくても、落ちずに空になる', () => {
      const { effectiveKeywords: _, ...old } = onPlanZone()

      expect(grantedKeywords(old as unknown as WirePerspective)).toEqual([])
    })
  })

  // 詳細に追加する行の文。与えられるキーワード能力は「夢」と「元気」（エンジンの `GrantableAbility`）。
  it('与えられた「夢」と「元気」の文は、書かれたものと同じ文になる', () => {
    expect(grantedKeywordText('夢')).toBe('夢（プランゾーンからプレイできる）')
    expect(grantedKeywordText('元気')).toBe('元気（元気がない敵に先にダメージを与える）')
  })
})

// ADR-0039。印刷されたトリガーアイコンを、読み上げとデッキを組む画面の行に出す呼び方。
describe('トリガーアイコンの呼び方', () => {
  const squareName = (square: { row: number; column: number }) => `(${square.row},${square.column})`

  it('侵入は、スクエアの呼び方を「・」でつなぐ', () => {
    const icon = { kind: '侵入', squares: [{ row: 0, column: 1 }, { row: 2, column: 2 }] } as const

    expect(triggerIconLabel(icon, squareName)).toBe('(0,1)・(2,2)')
  })

  it('攻撃は、絞り込みがあれば軸と値を添える。色は日本語のまま読む', () => {
    expect(triggerIconLabel({ kind: '攻撃' }, squareName)).toBe('攻撃')
    expect(triggerIconLabel({ kind: '攻撃', filter: { axis: 'メーカーシンボル', value: 'XY' } }, squareName)).toBe(
      '攻撃（メーカーシンボル XY）',
    )
    expect(triggerIconLabel({ kind: '攻撃', filter: { axis: '色', value: '赤' } }, squareName)).toBe('攻撃（色 赤）')
    expect(triggerIconLabel({ kind: '攻撃', filter: { axis: '属性', value: 'テスト属性' } }, squareName)).toBe(
      '攻撃（属性 テスト属性）',
    )
  })

  it('スマッシュは、追加の値を持たない', () => {
    expect(triggerIconLabel({ kind: 'スマッシュ' }, squareName)).toBe('スマッシュ')
  })

  // ADR-0072
  it('プランと捨札は、追加の値を持たない', () => {
    expect(triggerIconLabel({ kind: 'プラン' }, squareName)).toBe('プラン')
    expect(triggerIconLabel({ kind: '捨札' }, squareName)).toBe('捨札')
  })

  // ADR-0038。古いサーバが送るスクエアの並びは種類を持たない。落とさず、読めないと言う。
  it('知らない形は、落ちずに読めないと言う', () => {
    const unknown = [{ row: 0, column: 1 }] as unknown as Parameters<typeof triggerIconLabel>[0]

    expect(triggerIconLabel(unknown, squareName)).toBe('（表示できないトリガーアイコン）')
  })
})

// ADR-0039。アイコンの中に書く文字。メーカーシンボルと属性は値のまま、色は英語で書く。
describe('トリガーアイコンの絞り込みの文字', () => {
  it('メーカーシンボルと属性は値のまま、色は英語で書く', () => {
    expect(triggerFilterText({ axis: 'メーカーシンボル', value: 'XY' })).toBe('XY')
    expect(triggerFilterText({ axis: '属性', value: 'テスト属性' })).toBe('テスト属性')
    expect(triggerFilterText({ axis: '色', value: '赤' })).toBe('Red')
    expect(triggerFilterText({ axis: '色', value: '緑' })).toBe('Green')
  })

  it('知らない色は、例外にせず読めないと言う（ADR-0038）', () => {
    const unknownColor = { axis: '色', value: '紫' } as unknown as TriggerFilter
    expect(triggerFilterText(unknownColor)).toBe('？')
  })
})

/**
 * 満たされた発動条件は、きっかけごとに 1 件ずつ並ぶ形になった（ADR-0039）。画面はこの欄を読んで
 * いない。発動できるかどうかは、サーバが送る行える手に現れる（ADR-0010）。古いサーバは 1 枚 1 件の
 * 形のまま送るので、その形を受けても表示が変わらないことを確かめる。
 */
describe('満たされた発動条件の欄', () => {
  const invader: WireUnitOnSquare = {
    id: 'しんにゅう',
    square: { row: 1, column: 1 },
    card: unitFace('テスト・侵入するユニット'),
    controller: '後攻',
  }
  const met = { trap: 'わな', occasion: { kind: '侵入' as const, invader } }

  it('1 枚 1 件でも、同じトラップの件が複数並んでも、盤面の表示は変わらない', () => {
    const plain = emptyBoard('先攻')

    expect(boardView({ ...plain, trapConditionsMet: [met] })).toEqual(boardView(plain))
    expect(boardView({ ...plain, trapConditionsMet: [met, met] })).toEqual(boardView(plain))
  })

  // 攻撃・スマッシュのきっかけも同じ欄に載る（ADR-0039）。画面は読まないので、載っても表示は変わらない。
  it('攻撃・スマッシュのきっかけが載っても、盤面の表示は変わらない', () => {
    const plain = emptyBoard('先攻')
    const attack = { trap: 'わな', occasion: { kind: '攻撃' as const, attacker: invader, attacked: invader } }
    const smashed = { trap: 'わな', occasion: { kind: 'スマッシュ' as const, smasher: invader } }

    expect(boardView({ ...plain, trapConditionsMet: [attack, smashed] })).toEqual(boardView(plain))
  })
})

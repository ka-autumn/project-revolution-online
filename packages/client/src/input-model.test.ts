import { describe, expect, it } from 'vitest'
import { CHOICE_PURPOSES, MAY_ACTIONS, UNTARGETED_MAY_ACTIONS, indexOfSquare } from '@revolution/engine'
import type {
  LegalAction,
  PassOutcome,
  Player,
  Square,
  ToClient,
  WireCandidate,
  WireCardFace,
  WireChoice,
  WirePerspective,
} from '@revolution/engine'
import {
  abilityLabels,
  abilityListSource,
  isAbilityChoice,
  isEffectChoice,
  isMayChoice,
  isSeriesChoice,
  mayView,
  nextSeriesAnswer,
  actionViews,
  automaticAction,
  choicePicking,
  choiceView,
  choosesFromZone,
  offBoardCandidates,
  pickView,
  showsChoicePicker,
  shownTitleOf,
} from './input-model.js'
import { isKnownMayAction, mayDoneLine, maySkippedLine, mayQuestion } from './may-wording.js'
import { applyMessage, connecting } from './session.js'
import { answersOnlyByDeclining, cardInfoRowsOf, dimsUnselectable, shownCardViewsIn, squareLabel } from './view-model.js'
import type { Session } from './session.js'
import { emptyBoard, instance, strategyFace, unitFace, withZone } from './test-support.js'

/**
 * 行える手と選ぶ候補を、画面に出す形にするところ（#14）。
 *
 * ここに「行えるか」の判断は無い（ADR-0010）。行える手はサーバが送ってきたものをそのまま
 * 並べ、候補は届いた並びのまま番号を振る。確かめるのは、間引いていないことと、見えない
 * ものを見せていないことである。
 */

/** 自分の手札に 1 枚、スクエアに 1 枚ある盤面。 */
function board(viewer: Player = '先攻'): WirePerspective {
  const inHand = instance('てふだの1枚', viewer, { card: unitFace('テスト・手札の戦士') })
  const onSquare = instance('スクエアの1枚', viewer, { card: unitFace('テスト・盤上の戦士') })
  const withHand = withZone(emptyBoard(viewer), viewer, '手札', [{ kind: '見えている', instance: inHand }])

  return {
    ...withHand,
    squares: withHand.squares.map((each, index) =>
      index === indexOfSquare({ row: 1, column: 1 }) ? [onSquare] : each,
    ),
  }
}

/** その手の見出し。放棄の見出しは場面で変わる（#130）ので、何が起きるかも渡せるようにする。 */
function labelOf(action: LegalAction, viewer: Player = '先攻', passOutcome?: PassOutcome): string {
  const [view] = actionViews(board(viewer), [action], passOutcome)
  if (view === undefined) throw new Error('1 つ返るはずだった')

  return view.label
}

describe('行える手', () => {
  /**
   * 届いたものを間引かない。
   *
   * どれを行えるかを決めているのはサーバである。ここが減らせば、行える手が画面から消える。
   */
  it('届いた数だけ並ぶ', () => {
    const actions: readonly LegalAction[] = [
      { kind: '優先権を放棄する' },
      { kind: 'プランする' },
      { kind: 'エネルギーを置く', card: 'てふだの1枚' },
    ]

    expect(actionViews(board(), actions, undefined)).toHaveLength(3)
  })

  /** 押したときに送るのは、届いたものそのままである。作り変えるとサーバに断られる。 */
  it('押したときに送る手は、届いたものそのまま', () => {
    const action: LegalAction = { kind: 'スマッシュする', unit: 'スクエアの1枚' }

    expect(actionViews(board(), [action], undefined)[0]?.action).toBe(action)
  })

  it('何も届かなければ、何も並ばない', () => {
    expect(actionViews(board(), [], undefined)).toEqual([])
  })

  /**
   * 一番よく押す「フェイズ・ステップを進める」手（ADR-0027）。金の地で
   * 目立たせるかどうかは、この値だけで決まる（部品に判断を持たせない）。
   */
  it('優先権を放棄する手だけが、目立たせる手になる', () => {
    const actions: readonly LegalAction[] = [
      { kind: '優先権を放棄する' },
      { kind: 'プランする' },
    ]

    expect(actionViews(board(), actions, undefined).map((view) => view.primary)).toEqual([true, false])
  })

  it.each([
    ['優先権を放棄する', { kind: '優先権を放棄する' }, '優先権を放棄する'],
    ['プランする', { kind: 'プランする' }, 'プランする'],
    ['エネルギーを置く', { kind: 'エネルギーを置く', card: 'てふだの1枚' }, 'エネルギーを置く: テスト・手札の戦士'],
    ['スマッシュする', { kind: 'スマッシュする', unit: 'スクエアの1枚' }, 'スマッシュする: テスト・盤上の戦士'],
    [
      'トラップとしてプレイする',
      { kind: 'トラップとしてプレイする', card: 'てふだの1枚' },
      'トラップとしてプレイする: テスト・手札の戦士',
    ],
    [
      '「勇気」を起動する',
      { kind: '「勇気」を起動する', card: 'てふだの1枚' },
      '「勇気」を起動する: テスト・手札の戦士',
    ],
    [
      '起動型能力を起動する',
      { kind: '起動型能力を起動する', unit: 'スクエアの1枚', ability: 0 },
      '能力を起動する: テスト・盤上の戦士（1 個目）',
    ],
  ] as const)('%sには、どのカードのことかが出る', (_, action: LegalAction, expected) => {
    expect(labelOf(action)).toBe(expected)
  })

  /** スクエアは見る人から見た呼び名で出す（総合ルール 第2部 第22章 4・6）。 */
  it('プレイする先のスクエアは、見る人から見た呼び名で出る', () => {
    const action: LegalAction = {
      kind: 'カードをプレイする',
      declaration: { card: 'てふだの1枚', square: { row: 0, column: 0 } },
    }

    expect(labelOf(action, '先攻')).toBe('プレイする: テスト・手札の戦士（味方エリアの左ラインへ）')
  })

  /** 同じスクエアでも、後攻から見れば敵エリアの右ラインになる（同 4・6）。 */
  it('同じスクエアでも、見る人が変われば呼び名が変わる', () => {
    const action: LegalAction = { kind: 'ユニットを移動する', unit: 'スクエアの1枚', destination: { row: 0, column: 0 } }

    expect(labelOf(action, '後攻')).toBe('移動する: テスト・盤上の戦士 → 敵エリアの右ライン')
  })

  it('置く先を指さないプレイには、スクエアが出ない', () => {
    const action: LegalAction = { kind: 'カードをプレイする', declaration: { card: 'てふだの1枚', square: undefined } }

    expect(labelOf(action)).toBe('プレイする: テスト・手札の戦士')
  })

  /** 名前を作り出さない。名前の届いていないカードが指されたら、分からないままにする。 */
  it('名前の届いていないカードが指されたら、名前を作らない', () => {
    expect(labelOf({ kind: 'エネルギーを置く', card: 'しらない1枚' })).toBe('エネルギーを置く: 不明なカード')
  })

  /**
   * #130。`優先権を放棄する` は総合ルールの語（第3部 第4章 4）そのままで、打っている側から
   * 見ると何が起きるのか分かりにくい。
   *
   * どれになるかを決めているのはサーバである（`progress.ts` の `passOutcome`、ADR-0010）。
   * ここは届いた答えを言葉にするだけなので、見るのもその対応づけだけである。
   */
  describe('放棄の見出し', () => {
    const PASS: LegalAction = { kind: '優先権を放棄する' }

    it.each([
      ['相手に渡るだけなら、パス', { kind: '相手に渡る' }, 'パス'],
      ['フェイズが変わるなら、その名前', { kind: 'フェイズが変わる', next: 'メインフェイズ' }, 'メインフェイズに進む'],
      ['ターンが終わるなら、そう出す', { kind: 'ターンが終わる' }, 'ターンを終える'],
    ] as const)('%s', (_, outcome, expected) => {
      expect(labelOf(PASS, '先攻', outcome)).toBe(expected)
    })

    /**
     * 何かが進行している間は、総合ルールの語のままにする。終わるのがフェイズではないので、
     * 「◯◯フェイズに進む」と言うと嘘になる。
     */
    it.each([
      ['バンクを解決する'],
      ['ステップが進む'],
      ['ターンの終わりの能力が誘発する'],
      // フェイズが終わらず、押した後にまた優先権が回ってくる（総合ルール 第3部 第10章 4）。
      ['リカバリーフェイズをやり直す'],
    ] as const)('%s 場面では、言い換えない', (kind) => {
      expect(labelOf(PASS, '先攻', { kind })).toBe('優先権を放棄する')
    })

    /** この画面が知らない種類の結果（#285）。何が起きるかを言えないので、言い換えない。 */
    it('知らない種類の結果が届いたら、総合ルールの語のまま', () => {
      expect(labelOf(PASS, '先攻', { kind: 'この画面が知らない結果' } as unknown as PassOutcome)).toBe('優先権を放棄する')
    })

    /** 届いていなければ作らない。放棄が行えない場面ではそもそもボタンが出ない。 */
    it('何が起きるか届いていなければ、総合ルールの語のまま', () => {
      expect(labelOf(PASS)).toBe('優先権を放棄する')
    })
  })
})

// ADR-0089
describe('選ばない時に失うものがある選択', () => {
  const losing: WireChoice = {
    player: '先攻',
    purpose: '効果の対象',
    source: 'スクエアの1枚',
    mayDecline: true,
    answered: 0,
    mayGoBack: false,
    mayCancel: false,
    candidates: [{ kind: '見えている', card: 'てふだの1枚' }],
    declineConsequence: '手札を捨てないなら自身を捨札に置く',
  }

  it('値があれば、聞く文と答えるボタンに、発生源を入れた結果を書く', () => {
    const view = choiceView(board(), losing)

    expect(view.asking).toBe('テスト・盤上の戦士 の効果で、捨てる手札を 1 枚選んでください')
    expect(view.declineWording).toEqual({
      asking: 'テスト・盤上の戦士 の効果で、捨てる手札を 1 枚選んでください',
      note: '捨てると、テスト・盤上の戦士はスクエアに残ります',
      declineLabel: '捨てない（捨札に置かれる）',
      sheetAsking: 'このカードを捨てますか',
      sheetChooseLabel: '捨てる（スクエアに残る）',
    })
  })

  it('発生源の名前が取得できなければ、名前を作り出さず、下の 1 文は省く', () => {
    const view = choiceView(board(), { ...losing, source: undefined } as unknown as WireChoice)

    expect(view.asking).toBe('捨てる手札を 1 枚選んでください')
    expect(view.declineWording?.note).toBeUndefined()
    expect(view.declineWording?.declineLabel).toBe('捨てない（捨札に置かれる）')
  })

  it.each([
    ['値が無い', undefined],
    ['この画面が知らない値', 'この画面が知らない結果'],
  ])('%s時は、値の無い選択と同じに表示する', (_case, declineConsequence) => {
    const view = choiceView(board(), { ...losing, declineConsequence } as unknown as WireChoice)

    expect(view.asking).toBe('テスト・盤上の戦士 の効果の対象を選んでください')
    expect(view.declineWording).toBeUndefined()
  })
})

describe('選ぶ候補', () => {
  /** どれを選んだかは番号で答える（ADR-0008）。 */
  it('届いた並びのまま番号が振られる', () => {
    const choice: WireChoice = {
      player: '先攻',
      purpose: '効果の対象',
      mayDecline: false,
      answered: 0,
      mayGoBack: true,
      mayCancel: true,
      candidates: [
        { kind: '見えていない', at: undefined },
        { kind: '見えている', card: 'スクエアの1枚' },
        { kind: '見えていない', at: undefined },
      ],
    }

    expect(choiceView(board(), choice).candidates.map((candidate) => candidate.index)).toEqual([0, 1, 2])
  })

  /**
   * 見えないものもそのまま候補になる。プランのコストとして自分の裏向きのスマッシュを
   * フリーズできる（総合ルール 第2部 第21章 7-5）が、スマッシュはどちらのプレイヤーにも
   * 見えない（同 7-3）。何であるかを出せないので、位置で示す。
   */
  it('見えない候補は、位置で示される', () => {
    const choice: WireChoice = {
      player: '先攻',
      purpose: '効果の対象',
      mayDecline: false,
      answered: 0,
      mayGoBack: true,
      mayCancel: true,
      candidates: [
        { kind: '見えていない', at: undefined },
        { kind: '見えていない', at: undefined },
        { kind: '見えていない', at: undefined },
      ],
    }

    expect(choiceView(board(), choice).candidates.map((candidate) => candidate.label)).toEqual([
      '1 番目（裏向き）',
      '2 番目（裏向き）',
      '3 番目（裏向き）',
    ])
  })

  /**
   * バンクの能力はカードではないので、どのカードから出た能力かで指す（総合ルール 第2部
   * 第21章 11-3）。裏向きのカードと同じ出し方にすると、何を選んでいるのか分からない。
   */
  it('能力の候補には、発生源のカードが出る', () => {
    const choice: WireChoice = {
      player: '先攻',
      purpose: '解決する能力',
      mayDecline: false,
      answered: 0,
      mayGoBack: true,
      mayCancel: true,
      candidates: [{ kind: '能力', source: 'スクエアの1枚' }],
    }

    expect(choiceView(board(), choice).candidates[0]?.label).toBe('1 番目: テスト・盤上の戦士 の能力')
  })

  /** 作成された誘発型能力は発生源のカードを持たない（`duel.ts` の `CreatedAbilityInstance`）。 */
  it('発生源を持たない能力は、位置で示される', () => {
    const choice: WireChoice = {
      player: '先攻',
      purpose: '解決する能力',
      mayDecline: false,
      answered: 0,
      mayGoBack: true,
      mayCancel: true,
      candidates: [{ kind: '能力', source: undefined }],
    }

    expect(choiceView(board(), choice).candidates[0]?.label).toBe('1 番目（発生源のない能力）')
  })

  /**
   * #113。効果が置き先を選ばせる場面では、候補として並ぶのはスクエアである。カードではないので
   * 名前が無く、どこのスクエアかを呼び名で出す（総合ルール 第2部 第22章 4・6）。
   */
  it('スクエアの候補には、どこのスクエアかが出る', () => {
    const choice: WireChoice = {
      player: '先攻',
      purpose: '効果の対象',
      mayDecline: false,
      answered: 0,
      mayGoBack: true,
      mayCancel: true,
      candidates: [
        { kind: 'スクエア', square: { row: 0, column: 0 } },
        { kind: 'スクエア', square: { row: 1, column: 1 } },
      ],
    }

    expect(choiceView(board(), choice).candidates.map((candidate) => candidate.label)).toEqual([
      '1 番目: 味方エリアの左ライン',
      '2 番目: 中央エリアの中央ライン',
    ])
  })

  /**
   * 呼び名は見る人によって入れ替わる（同 4・6）。選択は選ぶプレイヤーにだけ届く（ADR-0008）
   * ので、受け取った側から見た呼び名になる。
   */
  it('同じスクエアでも、選ぶ人が変われば呼び名が変わる', () => {
    const choice: WireChoice = {
      player: '後攻',
      purpose: '効果の対象',
      mayDecline: false,
      answered: 0,
      mayGoBack: true,
      mayCancel: true,
      candidates: [{ kind: 'スクエア', square: { row: 0, column: 0 } }],
    }

    expect(choiceView({ ...board(), viewer: '後攻' }, choice).candidates[0]?.label).toBe('1 番目: 敵エリアの右ライン')
  })

  it('見えている候補には、どのカードかが出る', () => {
    const choice: WireChoice = {
      player: '先攻',
      purpose: '効果の対象',
      mayDecline: false,
      answered: 0,
      mayGoBack: true,
      mayCancel: true,
      candidates: [{ kind: '見えている', card: 'てふだの1枚' }],
    }

    expect(choiceView(board(), choice).candidates[0]?.label).toBe('1 番目: テスト・手札の戦士')
  })

  /**
   * #122。効果が選ばせている場面は種類だけでは「効果の対象」にしかならない。どのカードの
   * 効果かが分かれば場面は絞れるので、発生源を見出しに出す。
   */
  it('効果が選ばせているなら、どのカードの効果かが見出しに出る', () => {
    const choice: WireChoice = {
      player: '先攻',
      purpose: '効果の対象',
      source: 'スクエアの1枚',
      mayDecline: false,
      answered: 0,
      mayGoBack: true,
      mayCancel: true,
      candidates: [{ kind: '見えている', card: 'てふだの1枚' }],
    }

    expect(choiceView(board(), choice).asking).toBe('テスト・盤上の戦士 の効果の対象を選んでください')
  })

  /**
   * 見えていない発生源は engine が落とす（`protocol.ts` の `WireChoice.source`）。届かなければ
   * 種類だけの見出しに戻る。名前を作り出さない（#95）。
   */
  it('発生源が届いていなければ、種類だけの見出しになる', () => {
    const choice: WireChoice = {
      player: '先攻',
      purpose: '効果の対象',
      source: undefined,
      mayDecline: false,
      answered: 0,
      mayGoBack: true,
      mayCancel: true,
      candidates: [{ kind: '見えている', card: 'てふだの1枚' }],
    }

    expect(choiceView(board(), choice).asking).toBe('効果の対象を選んでください')
  })

  // ADR-0052。相手のカードの効果で自分が選ばされている時は、聞く文に「相手の」を添える。
  describe('相手が選ぶ選択', () => {
    const asked = (overrides: Partial<WireChoice>): WireChoice => ({
      player: '先攻',
      purpose: '効果の対象',
      source: 'スクエアの1枚',
      mayDecline: false,
      answered: 0,
      mayGoBack: true,
      mayCancel: true,
      candidates: [{ kind: '見えている', card: 'てふだの1枚' }],
      ...overrides,
    })
    const resolvedBy = (controller: Player): WirePerspective => ({
      ...board(),
      log: [{ event: { kind: '能力を解決した', controller, via: '誘発', source: 'スクエアの1枚' }, during: [] }],
    })

    it('相手のカードの効果で選ぶ時は、聞く文に「相手の」が付く', () => {
      expect(choiceView(resolvedBy('後攻'), asked({})).asking).toBe('相手の テスト・盤上の戦士 の効果の対象を選んでください')
    })

    it('自分のカードの効果で選ぶ時は、付かない', () => {
      expect(choiceView(resolvedBy('先攻'), asked({})).asking).toBe('テスト・盤上の戦士 の効果の対象を選んでください')
    })

    it('捨てる手札は、発生源と枚数を聞く文に出す', () => {
      expect(choiceView(board(), asked({ purpose: '捨てる手札' })).asking).toBe(
        'テスト・盤上の戦士 の効果で、捨てる手札を 1 枚選んでください',
      )
    })

    it('捨てる手札の発生源が見えなければ、発生源を言わない', () => {
      expect(choiceView(board(), asked({ purpose: '捨てる手札', source: undefined })).asking).toBe(
        '捨てる手札を 1 枚選んでください',
      )
    })

    // 繋ぎ直した後は続きの選択だけが届く。残りの枚数は series から分かる。
    it('N 枚続けて選ぶ時は、残りの枚数を言う', () => {
      const first = asked({ purpose: '捨てる手札', series: { nth: 1, of: 2 } })
      const rejoined = asked({ purpose: '捨てる手札', series: { nth: 2, of: 2 } })

      expect(choiceView(board(), first).asking).toBe('テスト・盤上の戦士 の効果で、捨てる手札を 2 枚選んでください')
      expect(choiceView(board(), rejoined).asking).toBe('テスト・盤上の戦士 の効果で、捨てる手札を 1 枚選んでください')
    })

    // ADR-0052。series を持ち、候補が全部カードなら、盤面にも載っている手札でも一覧で N 枚に印を付けさせる。
    it('series を持つ選択は、カードの一覧で N 枚をまとめて選ばせる', () => {
      const withSeries = asked({ purpose: '捨てる手札', series: { nth: 1, of: 2 } })

      expect(isSeriesChoice(withSeries)).toBe(true)
      expect(isSeriesChoice(asked({ purpose: '捨てる手札' }))).toBe(false)
      expect(isSeriesChoice({ ...withSeries, candidates: [{ kind: '見えていない', at: undefined }] })).toBe(false)
    })

    it('「ひとつ戻る」は続けて答えた数が 1 以上の時、「この行動をやめる」は取り消せる時だけ出す', () => {
      expect(choiceView(board(), asked({ answered: 0, mayCancel: false }))).toMatchObject({ mayRewind: false, mayCancel: false })
      expect(choiceView(board(), asked({ answered: 1, mayCancel: false }))).toMatchObject({ mayRewind: true, mayCancel: false })
      expect(choiceView(board(), asked({ answered: 1, mayCancel: true }))).toMatchObject({ mayRewind: true, mayCancel: true })
      // 戻れない（見てしまった）なら、どちらも出ない。
      expect(choiceView(board(), asked({ answered: 1, mayGoBack: false }))).toMatchObject({ mayRewind: false, mayCancel: false })
    })
  })

  /**
   * 識別子が届いても、盤面にもログの名指しにも無ければ名前は引けない（`view-model.ts` の
   * `namesIn`）。「不明なカード」とは書かない。 何を聞かれているかを言うのが見出しで
   * あって、そこに見えていないものの居場所を作らない。
   */
  it('名前を引けない発生源なら、見出しに現れない', () => {
    const choice: WireChoice = {
      player: '先攻',
      purpose: '効果の対象',
      source: 'とどいていない1枚',
      mayDecline: false,
      answered: 0,
      mayGoBack: true,
      mayCancel: true,
      candidates: [{ kind: '見えている', card: 'てふだの1枚' }],
    }

    expect(choiceView(board(), choice).asking).toBe('効果の対象を選んでください')
  })

  /** 「◯枚まで選び」のように、選ばないことを選べる場面がある（`resolve.ts` の `Chooser`）。 */
  it('選ばないことを選べるかが伝わる', () => {
    const choice: WireChoice = {
      player: '先攻',
      purpose: '効果の対象',
      mayDecline: true,
      answered: 0,
      mayGoBack: true,
      mayCancel: true,
      candidates: [{ kind: '見えていない', at: undefined }],
    }

    expect(choiceView(board(), choice).mayDecline).toBe(true)
  })

  /**
   * 戻れるかどうかを数えているのはサーバである（ADR-0008）。クライアントは何度答えたかを
   * 覚えていない。切れて入り直しても正しく出るのはそのためである。
   */
  it.each([
    ['まだ答えていなければ、戻る先が無い', 0, false],
    ['1 つ答えていれば、戻れる', 1, true],
    ['2 つ答えていても、戻れる', 2, true],
  ] as const)('%s', (_, answered, expected) => {
    const choice: WireChoice = {
      player: '先攻',
      purpose: '効果の対象',
      mayDecline: false,
      answered,
      mayGoBack: true,
      mayCancel: true,
      candidates: [{ kind: '見えていない', at: undefined }],
    }

    expect(choiceView(board(), choice).mayRewind).toBe(expected)
  })

  /**
   * #142。行動を始めてから新しく見えたものがあれば、その行動は戻せない。決めるのはサーバで
   * （`WireChoice.mayGoBack`）、ここは届いた答えをそのまま使う（ADR-0010）。
   */
  it.each([
    ['戻れるなら、やめる側はいつでも押せる', true, true],
    ['戻れないなら、やめる側も出さない', false, false],
  ] as const)('%s', (_, mayGoBack, expected) => {
    const choice: WireChoice = {
      player: '先攻',
      purpose: '効果の対象',
      mayDecline: false,
      answered: 0,
      mayGoBack,
      mayCancel: true,
      candidates: [{ kind: '見えていない', at: undefined }],
    }

    expect(choiceView(board(), choice).mayCancel).toBe(expected)
  })

  it('戻れないなら、答えを 1 つ済ませていても「ひとつ戻る」を出さない', () => {
    const choice: WireChoice = {
      player: '先攻',
      purpose: '効果の対象',
      mayDecline: false,
      answered: 1,
      mayGoBack: false,
      mayCancel: true,
      candidates: [{ kind: '見えていない', at: undefined }],
    }

    expect(choiceView(board(), choice).mayRewind).toBe(false)
  })

  /**
   * 何を聞かれているかが出る。
   *
   * 候補だけを見せても、それがコストの支払いなのか効果の対象なのかは分からない。engine が
   * 持つのは種類だけ（`ChoicePurpose`）で、言葉にするのはクライアントの仕事である。
   */
  it.each([
    ['プレイのコスト', 'プレイのコストとしてフリーズするエネルギーを選んでください'],
    ['プランのコスト', 'プランのコストとしてフリーズするカードを選んでください'],
    ['移動のコスト', '移動のコストとしてフリーズするエネルギーを選んでください'],
    ['起動のコスト', '起動のコストとしてフリーズするエネルギーを選んでください'],
    ['起動のコストの味方', '起動のコストとしてフリーズする味方を選んでください'],
    ['解決する能力', '解決する能力を選んでください'],
    ['プランの置き換え', 'プランのめくりを置き換える能力を選んでください'],
    ['効果の対象', '効果の対象を選んでください'],
  ] as const)('%s なら、そう聞かれる', (purpose, expected) => {
    const choice: WireChoice = {
      player: '先攻',
      purpose,
      mayDecline: false,
      answered: 0,
      mayGoBack: true,
      mayCancel: true,
      candidates: [{ kind: '見えていない', at: undefined }],
    }

    expect(choiceView(board(), choice).asking).toBe(expected)
  })

  /** 種類を足したら言い回しも足す。足し忘れると型検査で落ちる（`askingFor` の `switch`）。 */
  it('どの種類にも言い回しがある', () => {
    const asked = CHOICE_PURPOSES.map((purpose) => {
      const choice: WireChoice = {
        player: '先攻',
        purpose,
        mayDecline: false,
        answered: 0,
        mayGoBack: true,
        mayCancel: true,
        candidates: [],
      }
      return choiceView(board(), choice).asking
    })

    expect(new Set(asked).size).toBe(CHOICE_PURPOSES.length)
  })

  /**
   * サーバが先に新しくなると、開いたままの画面には、その画面が知らない種類の目的が届く（#285）。
   * 何のための選択かを言えないので、目的を言わない文にする。空のままにしない。
   */
  it('この画面が知らない種類なら、目的を言わない文になる', () => {
    const choice: WireChoice = {
      player: '先攻',
      purpose: 'この画面が知らない目的' as unknown as WireChoice['purpose'],
      source: 'スクエアの1枚',
      mayDecline: false,
      answered: 0,
      mayGoBack: true,
      mayCancel: true,
      candidates: [{ kind: '見えている', card: 'てふだの1枚' }],
    }

    const view = choiceView(board(), choice)

    expect(view.asking).toBe('選んでください')
    expect(view.candidates.map((candidate) => candidate.label)).toEqual(['1 番目: テスト・手札の戦士'])
  })

  // 発動・起動の中で、権利が発生しているきっかけが複数ある時に選ばせる（ADR-0039）。
  describe('きっかけの選択', () => {
    const occasion = (card: string, square: Square): WireCandidate => ({
      kind: 'きっかけ',
      occasion: { kind: '侵入', invader: { card, square } },
    })

    /** 先攻が、きっかけの候補から選ぶ場面。 */
    const choice = (candidates: readonly WireCandidate[]): WireChoice => ({
      player: '先攻',
      purpose: 'トラップのきっかけ',
      mayDecline: false,
      answered: 0,
      mayGoBack: true,
      mayCancel: true,
      candidates,
    })

    it('トラップの発動では、発動するトラップを名指しして、きっかけを選ばせる', () => {
      const view = choiceView(board(), {
        ...choice([occasion('てふだの1枚', { row: 1, column: 1 })]),
        purpose: 'トラップのきっかけ',
        source: 'スクエアの1枚',
      })

      expect(view.asking).toBe('テスト・盤上の戦士 を発動するきっかけを選んでください')
    })

    it('「勇気」の候補は、トリガーアイコンと関係が無いので「侵入」ではなく「置かれた」と出す', () => {
      const asked = {
        ...choice([
          { kind: 'きっかけ', occasion: { kind: '置かれた', unit: { card: 'てふだの1枚', square: { row: 1, column: 1 } } } },
        ]),
        purpose: '勇気のきっかけ' as const,
      }

      expect(choiceView(board(), asked).candidates.map((candidate) => candidate.label)).toEqual([
        '1 番目: 置かれた テスト・手札の戦士（中央エリアの中央ライン）',
      ])
    })

    // ADR-0039。攻撃は攻撃したユニットから攻撃されたユニットへ、スマッシュはスマッシュしたユニットで指す。
    it('攻撃とスマッシュの候補は、ユニットの名前とスクエアで指す', () => {
      const asked = {
        ...choice([
          {
            kind: 'きっかけ',
            occasion: {
              kind: '攻撃',
              attacker: { card: 'てふだの1枚', square: { row: 0, column: 1 } },
              attacked: { card: 'スクエアの1枚', square: { row: 0, column: 1 } },
            },
          },
          { kind: 'きっかけ', occasion: { kind: 'スマッシュ', smasher: { card: 'てふだの1枚', square: { row: 1, column: 1 } } } },
        ]),
        purpose: 'トラップのきっかけ' as const,
      }

      expect(choiceView(board(), asked).candidates.map((candidate) => candidate.label)).toEqual([
        '1 番目: 攻撃 テスト・手札の戦士 → テスト・盤上の戦士（味方エリアの中央ライン）',
        '2 番目: スマッシュ テスト・手札の戦士（中央エリアの中央ライン）',
      ])
      expect(choicePicking(board(), asked).onBoard).toEqual([])
    })

    it('この画面が知らない種類のきっかけは、番号だけを出す', () => {
      const unknown = { kind: 'きっかけ', occasion: { kind: 'この画面が知らない種類' } } as unknown as WireCandidate

      expect(choiceView(board(), choice([unknown])).candidates.map((candidate) => candidate.label)).toEqual([
        '1 番目（表示できない候補）',
      ])
    })

    // ADR-0072。プランはめくれたカードの名前、捨札は置かれたユニットの名前といたスクエアで指す。名前は、
    // 候補が持つできごとの時点のものを使い、盤面のカードの名前と食い違っていてもそちらを使う。
    it('プランと捨札の候補は、候補が持つ名前で指し、捨札はいたスクエアも表示する', () => {
      const asked = {
        ...choice([
          { kind: 'きっかけ', occasion: { kind: 'プラン', card: 'てふだの1枚', name: 'めくれた時点の名前', level: 2 } },
          { kind: 'きっかけ', occasion: { kind: '捨札', unit: { card: 'スクエアの1枚', square: { row: 0, column: 1 } }, name: '置かれた時点の名前', level: 3 } },
        ]),
        purpose: 'トラップのきっかけ' as const,
      }

      expect(choiceView(board(), asked).candidates.map((candidate) => candidate.label)).toEqual([
        '1 番目: プラン めくれた時点の名前',
        '2 番目: 捨札 置かれた時点の名前（味方エリアの中央ライン）',
      ])
    })

    it('「勇気」の起動では、ダメージを与えるユニットを選ばせる', () => {
      const view = choiceView(board(), {
        ...choice([occasion('てふだの1枚', { row: 1, column: 1 })]),
        purpose: '勇気のきっかけ',
        source: 'スクエアの1枚',
      })

      expect(view.asking).toBe('テスト・盤上の戦士 でダメージを与えるユニットを選んでください')
    })

    it('候補は、侵入してきたユニットの名前とスクエアで指す。盤面のカードを押す形にはしない', () => {
      const asked = {
        ...choice([occasion('てふだの1枚', { row: 1, column: 1 }), occasion('スクエアの1枚', { row: 2, column: 1 })]),
        purpose: 'トラップのきっかけ' as const,
      }

      expect(choiceView(board(), asked).candidates.map((candidate) => candidate.label)).toEqual([
        '1 番目: 侵入 テスト・手札の戦士（中央エリアの中央ライン）',
        '2 番目: 侵入 テスト・盤上の戦士（敵エリアの中央ライン）',
      ])
      expect(choicePicking(board(), asked).onBoard).toEqual([])
    })
  })
})

/**
 * サーバが先に新しくなると、開いたままの画面には、その画面が知らない種類の手が届く（#285）。
 * 何をする手かも、どのカードを指すかも読めない。手は送ると取り消せないので、読めないものは
 * 押させない（ADR-0010）。型の上では起きないので、型を外して組む。
 */
describe('この画面が知らない種類の手', () => {
  const UNKNOWN = { kind: 'この画面が知らない手', card: 'てふだの1枚' } as unknown as LegalAction
  const PASS: LegalAction = { kind: '優先権を放棄する' }
  const PLACE: LegalAction = { kind: 'エネルギーを置く', card: 'てふだの1枚' }

  it('ボタンの並びに出ない。読める手は、届いた順のまま並ぶ', () => {
    const views = actionViews(board(), [PASS, UNKNOWN, PLACE], undefined)

    expect(views.map((view) => view.action)).toEqual([PASS, PLACE])
  })

  it('クリックで操作する時も、パネルにも、押せるカードにも出ない', () => {
    const view = pickView(board(), [PASS, UNKNOWN], {}, undefined)

    expect(view.untargeted.map((each) => each.action)).toEqual([PASS])
    expect(view.pickable).toEqual([])
  })

  it('選んだカードで行える手にも混じらない', () => {
    const view = pickView(board(), [UNKNOWN, PLACE], { card: 'てふだの1枚' }, undefined)

    expect(view.ask?.options).toEqual([{ label: 'エネルギーとして置く', send: PLACE }])
  })
})

/**
 * 押させずに送ってよい手。
 *
 * ルールの判断ではない（ADR-0010）。届いた並びの中身を見ているだけで、何が行えるかを
 * 決めているのはサーバである。
 */
describe('自動で送る手', () => {
  /** 席についたうえで、その手が届いた状態。 */
  function receiving(actions: readonly LegalAction[]): Session {
    const seated = applyMessage(connecting(), {
      kind: '席についた',
      seat: '先攻',
      room: 'あいことば',
      opponent: { kind: '人間', name: 'あいて' },
      own: 'わたし',
    })
    return applyMessage(seated, { kind: '盤面', perspective: board(), actions, passOutcome: undefined })
  }

  /** 放棄しか行えないなら、選ぶ余地が無い。 */
  it('放棄しか行えないなら、それを送る', () => {
    expect(automaticAction(receiving([{ kind: '優先権を放棄する' }]))).toEqual({ kind: '優先権を放棄する' })
  })

  it('ほかにも行えることがあれば、送らない', () => {
    const session = receiving([{ kind: '優先権を放棄する' }, { kind: 'プランする' }])

    expect(automaticAction(session)).toBeUndefined()
  })

  /**
   * この画面が知らない種類の手（#285）は画面に出さないが、サーバから見れば放棄のほかに行える手が
   * ある。選ぶ余地があるので、放棄を勝手に送らない。
   */
  it('放棄のほかに、この画面が知らない種類の手があれば、送らない', () => {
    const unknown = { kind: 'この画面が知らない手' } as unknown as LegalAction

    expect(automaticAction(receiving([{ kind: '優先権を放棄する' }, unknown]))).toBeUndefined()
  })

  /** 優先権を持っていない側には空で届く（`server` の `room.ts` の `boards`）。 */
  it('何も行えないなら、送らない', () => {
    expect(automaticAction(receiving([]))).toBeUndefined()
  })

  /** 1 つでも、放棄でなければ選ばせる。打つ手を勝手に打ってはならない。 */
  it('1 つでも放棄でなければ、送らない', () => {
    expect(automaticAction(receiving([{ kind: 'プランする' }]))).toBeUndefined()
  })

  /**
   * 選ぶのを待たれている間は送らない。サーバも `選ぶのを待っている` として断る（`room.ts` の
   * `act`）。
   */
  it('選ぶのを待たれている間は、送らない', () => {
    const acting = receiving([{ kind: '優先権を放棄する' }])
    const asked = applyMessage(acting, {
      kind: '選んでほしい',
      choice: {
        player: '先攻',
        purpose: '効果の対象',
        mayDecline: false,
        answered: 0,
        mayGoBack: true,
        mayCancel: true,
        candidates: [{ kind: '見えていない', at: undefined }],
      },
    })

    expect(automaticAction(asked)).toBeUndefined()
  })

  it('まだ席についていないなら、送らない', () => {
    expect(automaticAction(connecting())).toBeUndefined()
  })
})

/**
 * #94。盤面をクリックして操作する。
 *
 * ルールの判断は増やさない（ADR-0010）。押せるカードも光らせるスクエアも、届いた手が
 * 指しているところだけから決まる。ここで確かめるのは、届いた手に無いものを押させていない
 * ことである。
 */
describe('クリックで操作する', () => {
  const PASS: LegalAction = { kind: '優先権を放棄する' }
  const PLACE: LegalAction = { kind: 'エネルギーを置く', card: 'てふだの1枚' }
  const PLAY_LEFT: LegalAction = {
    kind: 'カードをプレイする',
    declaration: { card: 'てふだの1枚', square: { row: 0, column: 0 } },
  }
  const PLAY_RIGHT: LegalAction = {
    kind: 'カードをプレイする',
    declaration: { card: 'てふだの1枚', square: { row: 0, column: 2 } },
  }
  const SMASH: LegalAction = { kind: 'スマッシュする', unit: 'スクエアの1枚' }

  const pick = (actions: readonly LegalAction[], picked?: string) =>
    pickView(board(), actions, { card: picked }, undefined)

  it('手が紐づいているカードだけが押せる', () => {
    expect(pick([PASS, PLACE, PLAY_LEFT]).pickable).toEqual(['てふだの1枚'])
  })

  it('対象を持たない手は、カードとは別に出る', () => {
    const view = pick([PASS, PLACE])

    expect(view.untargeted.map((each) => each.action)).toEqual([PASS])
  })

  /** 何も選んでいなければ、盤面の上に置き先は出ない。 */
  it('カードを選ぶまでは、置き先を光らせない', () => {
    expect(pick([PLAY_LEFT, PLAY_RIGHT]).destinations).toEqual([])
  })

  it('カードを選ぶと、そのカードの手だけになる', () => {
    const view = pick([PLACE, SMASH], 'てふだの1枚')

    expect(view.picked).toBe('てふだの1枚')
    expect(view.ask?.options).toEqual([{ label: 'エネルギーとして置く', send: PLACE }])
  })

  /**
   * 選び直すのに、いま選んでいるカードをもう一度押して外させない。押したカードがそのまま
   * 次の選択になる。
   */
  it('カードを選んでいる間も、ほかのカードは押せる', () => {
    const view = pick([PLACE, SMASH], 'てふだの1枚')

    expect(view.pickable).toEqual(['てふだの1枚', 'スクエアの1枚'])
  })

  it('置き先を選ぶ手は、置ける先が盤面の上に出る', () => {
    const view = pick([PLAY_LEFT, PLAY_RIGHT], 'てふだの1枚')

    expect(view.destinations.map((each) => each.square)).toEqual([
      { row: 0, column: 0 },
      { row: 0, column: 2 },
    ])
    // 盤面の上で示せるので、ダイアログでは聞かない。
    expect(view.ask).toBeUndefined()
  })

  /** 光らせた場所を押したら、その手をそのまま送る。組み立て直さない。 */
  it('置き先には、そこを押した時に送る手が付いている', () => {
    const view = pick([PLAY_LEFT], 'てふだの1枚')

    expect(view.destinations[0]?.action).toBe(PLAY_LEFT)
  })

  /**
   * 届いた手が指していないスクエアは光らない。クライアントが「ここに置けるはず」を
   * 計算していないことがここで見える。
   */
  it('届いた手が指していないスクエアは光らない', () => {
    const view = pick([PLAY_LEFT], 'てふだの1枚')

    expect(view.destinations).toHaveLength(1)
    expect(view.destinations.some((each) => each.square.column === 1)).toBe(false)
  })

  /**
   * 同じスクエアを指す手が 2 つ以上あるなら、押した場所だけでは決まらない。選ぶダイアログで
   * 聞く。見分けがつくよう、行き先を添える。
   */
  it('同じ場所を指す手が 2 つあれば、盤面では示さず、選ぶダイアログで聞く', () => {
    const move: LegalAction = { kind: 'ユニットを移動する', unit: 'てふだの1枚', destination: { row: 0, column: 0 } }
    const view = pick([PLAY_LEFT, move], 'てふだの1枚')

    expect(view.destinations).toEqual([])
    expect(view.ask?.options.map((each) => ('send' in each ? each.send : undefined))).toEqual([PLAY_LEFT, move])
    // 行き先が呼び名に添わなければ、同じ種類の手が並んだときに見分けがつかない。
    expect(view.ask?.options.map((each) => each.label)).toEqual([
      `スクエアにプレイする（${squareLabel('先攻', { row: 0, column: 0 })}へ）`,
      `移動する（${squareLabel('先攻', { row: 0, column: 0 })}へ）`,
    ])
  })

  /** 選んだカードの手が届かなくなったら、選んでいない状態と同じになる。 */
  it('選んだカードに手が無くなれば、選んでいないことになる', () => {
    const view = pick([SMASH], 'てふだの1枚')

    expect(view.picked).toBeUndefined()
    expect(view.pickable).toEqual(['スクエアの1枚'])
  })

  /**
   * 反転した決まり（#249）。以前は「カードに紐づかない手は、カードを選んでいる間も押せる」
   * だった（#94）が、選んでいる間は、そのカードに関係ない手を出さない。優先権の放棄のボタンも
   * 出さない。選んでいる間に出ていると、押すつもりのないものが目に入り、選びかけの手と
   * 見分けにくい。送れる手が減るわけではなく、選択を外せば戻る（ルールの判断ではない、
   * ADR-0010）。
   */
  it('カードを選んでいる間は、カードに紐づかない手を出さない', () => {
    const view = pick([PASS, PLACE], 'てふだの1枚')

    expect(view.untargeted).toEqual([])
  })

  it('カードを選んでいなければ、カードに紐づかない手が出る', () => {
    const view = pick([PASS, PLACE])

    expect(view.untargeted.map((each) => each.action)).toEqual([PASS])
  })

  /**
   * 行き先の無い手が 1 つだけなら、確認ダイアログで聞く（#249）。見出しは何のカードの話かで、
   * 読み上げに結び付く。
   */
  it('行き先の無い手が 1 つだけなら、その手を確認する', () => {
    const view = pick([PLACE], 'てふだの1枚')

    expect(view.ask).toEqual({
      heading: 'テスト・手札の戦士',
      lead: 'エネルギーとして置きますか？',
      options: [{ label: 'エネルギーとして置く', send: PLACE }],
    })
    expect(view.destinations).toEqual([])
  })

  it('行き先の無い手が 2 つ以上あれば、選ぶダイアログで聞く', () => {
    const courage: LegalAction = { kind: '「勇気」を起動する', card: 'てふだの1枚' }
    const view = pick([PLACE, courage], 'てふだの1枚')

    expect(view.ask?.lead).toBe('どれにしますか？')
    expect(view.ask?.options).toEqual([
      { label: 'エネルギーとして置く', send: PLACE },
      { label: '「勇気」を起動する', send: courage },
    ])
  })

  /** 何も選んでいなければ、聞くことは無い。 */
  it('カードを選ぶまでは、聞かない', () => {
    expect(pick([PLACE, PLAY_LEFT]).ask).toBeUndefined()
  })

  /**
   * 行き先のある手と無い手が混じるなら、先に聞く。行き先を押して行う手は、種類ごとに 1 つの
   * 選択肢にまとめる（スクエアごとに並べない）。
   */
  it('行き先のある手と無い手が混じれば、先に聞き、行き先は光らせない', () => {
    const view = pick([PLACE, PLAY_LEFT, PLAY_RIGHT], 'てふだの1枚')

    expect(view.ask?.options).toEqual([
      { label: 'エネルギーとして置く', send: PLACE },
      { label: 'スクエアにプレイする', aim: 'カードをプレイする' },
    ])
    expect(view.destinations).toEqual([])
  })

  /** 聞いたあと、行き先を押して行う手を選んだなら、その種類の行き先だけが光る。聞き直さない。 */
  it('行き先を押して行う手を選び終えたら、その行き先だけが光る', () => {
    const view = pickView(board(), [PLACE, PLAY_LEFT, PLAY_RIGHT], { card: 'てふだの1枚', aim: 'カードをプレイする' }, undefined)

    expect(view.ask).toBeUndefined()
    expect(view.destinations.map((each) => each.square)).toEqual([
      { row: 0, column: 0 },
      { row: 0, column: 2 },
    ])
  })

  /** 選び終えた手が、盤面が新しく届いて無くなっていたら、また聞く。無い手の行き先は光らせない。 */
  it('選び終えた手が届いていなければ、聞き直す', () => {
    const view = pickView(board(), [PLACE, SMASH], { card: 'てふだの1枚', aim: 'カードをプレイする' }, undefined)

    expect(view.destinations).toEqual([])
    expect(view.ask?.options).toEqual([{ label: 'エネルギーとして置く', send: PLACE }])
  })

  /**
   * スマートフォンのシート（ADR-0034）。選んだカードで行える手を、届いた手から作って並べる。
   * PC の画面（行き先・ダイアログ）は、これに左右されない。
   */
  describe('スマートフォンのシートに並べる手', () => {
    it('何も選んでいなければ、シートは無い', () => {
      expect(pick([PLACE, PLAY_LEFT]).sheet).toBeUndefined()
    })

    it('聞くことがあるときは、ダイアログと同じ手が並ぶ', () => {
      const view = pick([PLACE, PLAY_LEFT, PLAY_RIGHT], 'てふだの1枚')

      expect(view.sheet).toEqual(view.ask)
    })

    it('行き先を押して決まるだけの手も、種類ごとに並べる。行き先は PC と同じに光る', () => {
      const view = pick([PLAY_LEFT, PLAY_RIGHT], 'てふだの1枚')

      expect(view.ask).toBeUndefined()
      expect(view.sheet?.options).toEqual([{ label: 'スクエアにプレイする', aim: 'カードをプレイする' }])
      expect(view.destinations.map((each) => each.square)).toEqual([
        { row: 0, column: 0 },
        { row: 0, column: 2 },
      ])
    })

    it('手を選び終えたら、シートは閉じて、選んだ種類の行き先だけが光る', () => {
      const view = pickView(board(), [PLAY_LEFT, PLAY_RIGHT], { card: 'てふだの1枚', aim: 'カードをプレイする' }, undefined)

      expect(view.sheet).toBeUndefined()
      expect(view.destinations).toHaveLength(2)
    })

    it('山札を選んだときも、聞く内容がシートに並ぶ', () => {
      const view = pickView(board(), [{ kind: 'プランする' }], { deck: true }, undefined)

      expect(view.sheet?.heading).toBe('山札')
      expect(view.sheet?.options).toEqual([{ label: 'プランする', send: { kind: 'プランする' } }])
    })

    it('届いた手に無いものは並ばない', () => {
      const view = pick([PLACE, SMASH], 'てふだの1枚')

      expect(view.sheet?.options.map((each) => each.label)).toEqual(['エネルギーとして置く'])
    })
  })

  /**
   * 「トラップとしてプレイする」は、自分のトラップゾーンを行き先にする（#249）。行える手が
   * それだけなら、聞かずにトラップゾーンを光らせる。
   */
  describe('トラップとしてプレイする', () => {
    const TRAP: LegalAction = { kind: 'トラップとしてプレイする', card: 'てふだの1枚' }
    const PLAY_STRATEGY: LegalAction = { kind: 'カードをプレイする', declaration: { card: 'てふだの1枚' } }

    it('それだけなら、聞かずに自分のトラップゾーンが光る', () => {
      const view = pick([TRAP], 'てふだの1枚')

      expect(view.ask).toBeUndefined()
      expect(view.trapZone?.action).toBe(TRAP)
      expect(view.destinations).toEqual([])
    })

    /** 手札のユニットは、スクエアにプレイするかトラップとしてプレイするかだけなら、同時に光らせる。 */
    it('スクエアにプレイする手と並ぶなら、聞かずに、スクエアとトラップゾーンが同時に光る', () => {
      const view = pick([PLAY_LEFT, PLAY_RIGHT, TRAP], 'てふだの1枚')

      expect(view.ask).toBeUndefined()
      expect(view.destinations.map((each) => each.square)).toEqual([
        { row: 0, column: 0 },
        { row: 0, column: 2 },
      ])
      expect(view.trapZone?.action).toBe(TRAP)
    })

    /** 行き先の無いプレイ（ストラテジー）と並ぶなら、選ぶダイアログで聞く。光るのはその後。 */
    it('行き先の無いプレイと並ぶなら、選ぶダイアログで聞き、選ぶまでは光らせない', () => {
      const view = pick([PLAY_STRATEGY, TRAP], 'てふだの1枚')

      expect(view.ask?.options).toEqual([
        { label: 'プレイする', send: PLAY_STRATEGY },
        { label: 'トラップとしてプレイする', aim: 'トラップとしてプレイする' },
      ])
      expect(view.trapZone).toBeUndefined()
    })

    it('トラップとしてプレイすると決めたら、トラップゾーンだけが光る', () => {
      const view = pickView(board(), [PLAY_STRATEGY, TRAP], { card: 'てふだの1枚', aim: 'トラップとしてプレイする' }, undefined)

      expect(view.ask).toBeUndefined()
      expect(view.trapZone?.action).toBe(TRAP)
    })

    /** ほかの手が混じるなら、ユニットでも選ぶダイアログを出す。 */
    it('エネルギーを置く手などが混じるなら、ユニットでも選ぶダイアログで聞く', () => {
      const view = pick([PLACE, PLAY_LEFT, TRAP], 'てふだの1枚')

      expect(view.ask?.options.map((each) => each.label)).toEqual([
        'エネルギーとして置く',
        'スクエアにプレイする',
        'トラップとしてプレイする',
      ])
      expect(view.destinations).toEqual([])
      expect(view.trapZone).toBeUndefined()
    })
  })

  /**
   * プランは、山札（プランゾーンにカードがあればそのカード）を押して始める（#249）。
   * 「プランする」はボタンとしては出ない。
   */
  describe('プラン', () => {
    const PLAN: LegalAction = { kind: 'プランする' }
    const PLAY_PLANNED: LegalAction = { kind: 'カードをプレイする', declaration: { card: 'プランの1枚' } }
    const PLAY_PLANNED_AT: LegalAction = {
      kind: 'カードをプレイする',
      declaration: { card: 'プランの1枚', square: { row: 0, column: 0 } },
    }

    /** プランゾーンにカードが 1 枚ある盤面。山札の場所にはそのカードが見える（ADR-0027）。 */
    const withPlanCard = (card: WireCardFace = unitFace('テスト・プランの戦士')): WirePerspective =>
      withZone(board(), '先攻', 'プランゾーン', [
        { kind: '見えている', instance: instance('プランの1枚', '先攻', { card }) },
      ])

    it('プランする手は、ボタンとしては出ない', () => {
      expect(pick([PASS, PLAN]).untargeted.map((each) => each.action)).toEqual([PASS])
    })

    it('プランゾーンにカードが無ければ、山札が押せる', () => {
      const view = pick([PASS, PLAN])

      expect(view.deckPickable).toBe(true)
      expect(view.pickable).toEqual([])
    })

    it('プランする手が届いていなければ、山札は押せない', () => {
      expect(pick([PASS]).deckPickable).toBe(false)
    })

    /** 押した瞬間に実行されないよう、毎回確認する。コストが自動で選ばれるかは届く手から分からない。 */
    it('山札を押したら、プランするかを確認する', () => {
      const view = pickView(board(), [PASS, PLAN], { deck: true }, undefined)

      expect(view.ask).toEqual({
        heading: '山札',
        lead: 'プランしますか？',
        options: [{ label: 'プランする', send: PLAN }],
      })
      expect(view.untargeted).toEqual([])
    })

    /** 山札を押せるのは、プランする手が届いている時だけ。無い手を聞かない。 */
    it('プランする手が無ければ、山札を選んでいても何も聞かない', () => {
      const view = pickView(board(), [PASS], { deck: true }, undefined)

      expect(view.deck).toBe(false)
      expect(view.ask).toBeUndefined()
    })

    it('プランゾーンにカードがあれば、山札のかわりにそのカードが押せる', () => {
      const view = pickView(withPlanCard(), [PASS, PLAN], {}, undefined)

      expect(view.deckPickable).toBe(false)
      expect(view.pickable).toEqual(['プランの1枚'])
    })

    it('プランゾーンのカードをプレイできないなら、プランするかを確認する', () => {
      const view = pickView(withPlanCard(), [PASS, PLAN], { card: 'プランの1枚' }, undefined)

      // 見出しは場所の名前、カード名は本文に出す。
      expect(view.ask).toEqual({
        heading: 'プランゾーン',
        subject: 'テスト・プランの戦士',
        lead: 'プランしますか？',
        options: [{ label: 'プランする', send: PLAN }],
      })
    })

    /** プランゾーンのカードをプレイすることもできるなら、選ぶダイアログで聞く。 */
    it('プランゾーンのカードをプレイすることもできるなら、プレイするかプランするかを選ばせる', () => {
      const view = pickView(
        withPlanCard(strategyFace('テスト・プランの策')),
        [PASS, PLAN, PLAY_PLANNED],
        { card: 'プランの1枚' },
        undefined,
      )

      expect(view.ask?.heading).toBe('プランゾーン')
      expect(view.ask?.subject).toBe('テスト・プランの策')
      expect(view.ask?.lead).toBe('どれにしますか？')
      expect(view.ask?.options).toEqual([
        { label: 'ストラテジーをプレイする', send: PLAY_PLANNED },
        { label: 'プランする', send: PLAN },
      ])
    })

    it('超必殺ストラテジー！も、ストラテジーをプレイすると呼ぶ', () => {
      const view = pickView(
        withPlanCard(strategyFace('テスト・プランの必殺', '超必殺ストラテジー！')),
        [PASS, PLAN, PLAY_PLANNED],
        { card: 'プランの1枚' },
        undefined,
      )

      expect(view.ask?.options.map((option) => option.label)).toEqual(['ストラテジーをプレイする', 'プランする'])
    })

    it('ユニットのプランゾーンのカードなら、ユニットをプレイするかプランするかを選ばせ、選んだあとに光らせる', () => {
      const asking = pickView(withPlanCard(), [PASS, PLAN, PLAY_PLANNED_AT], { card: 'プランの1枚' }, undefined)

      expect(asking.ask?.heading).toBe('プランゾーン')
      expect(asking.ask?.subject).toBe('テスト・プランの戦士')
      expect(asking.ask?.options).toEqual([
        { label: 'ユニットをプレイする', aim: 'カードをプレイする' },
        { label: 'プランする', send: PLAN },
      ])
      expect(asking.destinations).toEqual([])

      const aimed = pickView(
        withPlanCard(),
        [PASS, PLAN, PLAY_PLANNED_AT],
        { card: 'プランの1枚', aim: 'カードをプレイする' },
        undefined,
      )
      expect(aimed.ask).toBeUndefined()
      expect(aimed.destinations.map((each) => each.square)).toEqual([{ row: 0, column: 0 }])
    })

    /**
     * 相手のプランゾーンのカードは、山札の場所に見えていても、押せない。自分の山札は押せる。
     * 自分の側のプランゾーンだけを見ていることを押さえる。
     */
    it('相手のプランゾーンにカードがあっても、それは押せず、自分の山札は押せる', () => {
      const opponentPlans = withZone(board(), '後攻', 'プランゾーン', [
        { kind: '見えている', instance: instance('あいてのプラン', '後攻', { card: unitFace('テスト・相手の戦士') }) },
      ])
      const view = pickView(opponentPlans, [PASS, PLAN], {}, undefined)

      expect(view.pickable).toEqual([])
      expect(view.deckPickable).toBe(true)
    })

    /**
     * 山札を選んだあと、盤面が入れ替わってプランゾーンにカードが入ると、山札は押せなくなる。
     * 残った選びかけは、何も選んでいない状態に戻る。
     */
    it('プランゾーンにカードがあるのに山札を選んでいても、何も選んでいないことになる', () => {
      const view = pickView(withPlanCard(), [PASS, PLAN], { deck: true }, undefined)

      expect(view.deck).toBe(false)
      expect(view.picked).toBeUndefined()
      expect(view.ask).toBeUndefined()
      expect(view.pickable).toEqual(['プランの1枚'])
    })

    /** プランゾーンのカードと関係ない手札のカードに、プランの手は混じらない。 */
    it('プランゾーンのカード以外を選んだなら、プランの手は混じらない', () => {
      const view = pickView(withPlanCard(), [PASS, PLAN, PLACE], { card: 'てふだの1枚' }, undefined)

      expect(view.ask?.options).toEqual([{ label: 'エネルギーとして置く', send: PLACE }])
    })
  })

  /**
   * 行き先の無い手の聞き方（#249）。見出しは何のカードの話か、選択肢の呼び名は手の種類ごとに決まる。
   * 手が 1 つなら確認で、「その手」を行うかを聞く。
   */
  describe('行き先の無い手の聞き方', () => {
    const cases: readonly { readonly action: LegalAction; readonly card: string; readonly heading: string; readonly label: string; readonly lead: string }[] = [
      { action: PLACE, card: 'てふだの1枚', heading: 'テスト・手札の戦士', label: 'エネルギーとして置く', lead: 'エネルギーとして置きますか？' },
      {
        action: { kind: 'カードをプレイする', declaration: { card: 'てふだの1枚' } },
        card: 'てふだの1枚',
        heading: 'テスト・手札の戦士',
        label: 'プレイする',
        lead: 'プレイしますか？',
      },
      {
        action: { kind: '「勇気」を起動する', card: 'てふだの1枚' },
        card: 'てふだの1枚',
        heading: 'テスト・手札の戦士',
        label: '「勇気」を起動する',
        lead: '「勇気」を起動しますか？',
      },
      { action: SMASH, card: 'スクエアの1枚', heading: 'テスト・盤上の戦士', label: 'スマッシュする', lead: 'スマッシュしますか？' },
      {
        action: { kind: 'トラップを発動する', card: 'てふだの1枚' },
        card: 'てふだの1枚',
        heading: 'テスト・手札の戦士',
        label: 'トラップを発動する',
        lead: 'トラップを発動しますか？',
      },
      {
        action: { kind: 'トラップを廃棄する', card: 'てふだの1枚' },
        card: 'てふだの1枚',
        heading: 'テスト・手札の戦士',
        label: 'トラップを廃棄する',
        lead: 'トラップを廃棄しますか？',
      },
      {
        action: { kind: '起動型能力を起動する', unit: 'スクエアの1枚', ability: 0 },
        card: 'スクエアの1枚',
        heading: 'テスト・盤上の戦士',
        label: '能力を起動する（1 個目）',
        lead: '能力を起動しますか？（1 個目）',
      },
    ]

    it.each(cases)('$label は、1 つだけなら確認ダイアログで聞く', ({ action, card, heading, label, lead }) => {
      const view = pick([PASS, action], card)

      expect(view.ask).toEqual({ heading, lead, options: [{ label, send: action }] })
      expect(view.destinations).toEqual([])
      expect(view.trapZone).toBeUndefined()
    })

    /** 1 枚が起動型能力を 2 つ持つなら、何個目かで見分ける（`legal-action.ts`）。 */
    it('起動型能力が 2 つあれば、何個目かを添えて選ばせる', () => {
      const first: LegalAction = { kind: '起動型能力を起動する', unit: 'スクエアの1枚', ability: 0 }
      const second: LegalAction = { kind: '起動型能力を起動する', unit: 'スクエアの1枚', ability: 1 }
      const view = pick([PASS, first, second], 'スクエアの1枚')

      expect(view.ask?.lead).toBe('どれにしますか？')
      expect(view.ask?.options).toEqual([
        { label: '能力を起動する（1 個目）', send: first },
        { label: '能力を起動する（2 個目）', send: second },
      ])
    })

    /** ユニットの移動は行き先を押して行い、スマッシュは聞いて行う。混じるなら、先に聞く。 */
    describe('移動とスマッシュが混じるとき', () => {
      const move: LegalAction = { kind: 'ユニットを移動する', unit: 'スクエアの1枚', destination: { row: 0, column: 0 } }

      it('先に聞き、行き先は光らせない', () => {
        const view = pick([PASS, SMASH, move], 'スクエアの1枚')

        expect(view.ask?.options).toEqual([
          { label: 'スマッシュする', send: SMASH },
          { label: '移動する', aim: 'ユニットを移動する' },
        ])
        expect(view.destinations).toEqual([])
      })

      it('移動すると決めたら、移動先だけが光る', () => {
        const view = pickView(board(), [PASS, SMASH, move], { card: 'スクエアの1枚', aim: 'ユニットを移動する' }, undefined)

        expect(view.ask).toBeUndefined()
        expect(view.destinations.map((each) => each.square)).toEqual([{ row: 0, column: 0 }])
      })
    })
  })

  /**
   * パネルの案内文。「押す」ではなく「選択」で書く。山札は、「プランする」ボタンをやめたので、
   * 案内文が入口を示す。
   */
  describe('案内文', () => {
    const PLAN: LegalAction = { kind: 'プランする' }
    const opponentHasPriority = (): WirePerspective => {
      const own = board()
      return { ...own, turn: { ...own.turn, priority: '後攻' } }
    }

    it('押せるカードだけなら、カードを選ぶよう案内する', () => {
      expect(pick([PASS, PLACE]).guide).toBe('操作するカードを選択してください')
    })

    /** 手札にプレイできるカードが無くても、山札が押せることを案内する。 */
    it('山札だけが押せるなら、山札を選ぶよう案内する', () => {
      expect(pick([PASS, PLAN]).guide).toBe('プランするには、山札を選択してください')
    })

    it('カードと山札の両方が押せるなら、両方を案内する', () => {
      expect(pick([PASS, PLAN, PLACE]).guide).toBe(
        '操作するカードを選択してください。プランするには、山札を選択してください',
      )
    })

    it('押せるものが無く、自分に優先権があるなら、選択できるものが無いと案内する', () => {
      expect(pick([PASS]).guide).toBe('選択できるカードがありません')
    })

    /** 相手が優先権を持つ間は、自分の手は空で届く（サーバ）。詰んでいるのではなく、待っている。 */
    it('押せるものが無く、相手に優先権があるなら、待っていると案内する', () => {
      expect(pickView(opponentHasPriority(), [], {}, undefined).guide).toBe('相手の操作を待っています')
    })

    // 対戦画面の仕様書の「相手を待っている間」
    it('自分に優先権があっても、自分の効果で相手が選んでいるなら、相手の選択を待っていると案内する', () => {
      expect(pickView(opponentHasPriority(), [], {}, undefined, true).guide).toBe('相手の操作を待っています')
      const mine = { ...opponentHasPriority(), turn: { ...opponentHasPriority().turn, priority: opponentHasPriority().viewer } }
      expect(pickView(mine, [], {}, undefined, true).guide).toBe('相手の選択を待っています')
    })

    it('行き先が光っているなら、置く場所を選ぶよう案内する', () => {
      expect(pick([PLAY_LEFT], 'てふだの1枚').guide).toBe('置く場所を選択してください')
    })

    /** ダイアログが聞いている間は、ダイアログ自身が聞くので、案内文は出さない。 */
    it('ダイアログが聞いている間は、案内文を出さない', () => {
      expect(pick([PLACE], 'てふだの1枚').guide).toBeUndefined()
    })
  })

  /** 選んだカードの手が無くなって選んでいない状態に戻れば、放棄のボタンも戻る。 */
  it('選んだカードに手が無くなれば、カードに紐づかない手も戻る', () => {
    const view = pick([PASS, SMASH], 'てふだの1枚')

    expect(view.picked).toBeUndefined()
    expect(view.untargeted.map((each) => each.action)).toEqual([PASS])
  })
})

// ADR-0087。使用する手と使用しない手は、サーバが別々の手として送ってくる。
describe('「決意」を使用するプレイ', () => {
  const card = 'てふだの1枚'
  const center = { row: 1, column: 0 } as const
  const home = { row: 0, column: 0 } as const
  const USE: LegalAction = { kind: 'カードをプレイする', declaration: { card, square: center, determination: true } }
  const DECLINE: LegalAction = { kind: 'カードをプレイする', declaration: { card, square: center } }
  const HOME: LegalAction = { kind: 'カードをプレイする', declaration: { card, square: home } }
  const actions = [USE, DECLINE, HOME]
  const name = 'テスト・手札の戦士'
  const centerLabel = squareLabel('先攻', center)
  const pick = (confirm: boolean, determinationAt?: Square) =>
    pickView(board(), actions, { card, determinationAt }, undefined, false, confirm)

  it('確認しない間は、使用しない手を並べない', () => {
    const views = actionViews(board(), actions, undefined)

    expect(views.map((view) => view.action)).toEqual([USE, HOME])
    expect(views[0]?.label).toBe(`プレイする: ${name}（「決意」で${centerLabel}へ）`)
  })

  it('確認する間は、両方を並べ、呼び名で区別する', () => {
    const views = actionViews(board(), actions, undefined, true)

    expect(views.map((view) => view.label)).toEqual([
      `プレイする: ${name}（「決意」で${centerLabel}へ）`,
      `プレイする: ${name}（${centerLabel}へ。「決意」は使用しない）`,
      `プレイする: ${name}（${squareLabel('先攻', home)}へ）`,
    ])
  })

  /** 使用する手が無いスクエアの手は、確認する設定でも今までの呼び名である。 */
  it('使用する手と対になっていない手には、使用しないことを添えない', () => {
    const [view] = actionViews(board(), [DECLINE], undefined, true)

    expect(view?.label).toBe(`プレイする: ${name}（${centerLabel}へ）`)
  })

  it('確認しない間は、2 つの手を 1 つの行き先にして、押したら使用する手を送る', () => {
    const view = pick(false)

    expect(view.ask).toBeUndefined()
    expect(view.destinations.map((each) => [each.square, each.action, each.asksDetermination])).toEqual([
      [center, USE, undefined],
      [home, HOME, undefined],
    ])
  })

  it('確認する間は、行き先を押した後に聞く', () => {
    const view = pick(true)

    expect(view.ask).toBeUndefined()
    expect(view.destinations.map((each) => [each.square, each.asksDetermination])).toEqual([
      [center, true],
      [home, undefined],
    ])
    // 使用するかは押した後に聞くので、行き先の呼び名に「決意」を含めない。
    expect(view.destinations[0]?.label).toBe(`プレイする: ${name}（${centerLabel}へ）`)
  })

  it('確認する間に中央エリアのスクエアを押すと、使用するかを聞くダイアログを表示する', () => {
    const view = pick(true, center)
    const expected = {
      heading: name,
      subject: `${centerLabel}にプレイ`,
      lead: '「決意」を使用しますか？',
      options: [
        { label: '使用する（中央エリアに残る）', send: USE },
        { label: '使用しない（捨札に置かれる）', send: DECLINE },
      ],
    }

    expect(view.ask).toEqual(expected)
    expect(view.sheet).toEqual(expected)
    // 押したスクエアは光ったままにする。
    expect(view.destinations.map((each) => each.square)).toEqual([center])
  })

  /** 夢でプランゾーンからプレイする時も、そのカードのプレイについて聞く。 */
  it('プランゾーンのカードでも、見出しはカード名である', () => {
    const planned = instance('プランの1枚', '先攻', { card: unitFace('テスト・夢の戦士') })
    const withPlan = withZone(board(), '先攻', 'プランゾーン', [{ kind: '見えている', instance: planned }])
    const declaration = { card: 'プランの1枚', square: center }
    const plays: readonly LegalAction[] = [
      { kind: 'カードをプレイする', declaration: { ...declaration, determination: true } },
      { kind: 'カードをプレイする', declaration },
      { kind: 'プランする' },
    ]

    const view = pickView(withPlan, plays, { card: 'プランの1枚', aim: 'カードをプレイする', determinationAt: center }, undefined, false, true)

    expect(view.ask?.heading).toBe('テスト・夢の戦士')
  })

  it('確認しない間は、押したスクエアを渡されても聞かない', () => {
    expect(pick(false, center).ask).toBeUndefined()
  })
})

/**
 * 選ぶのを待たれている間、盤面のカードを押して答える（#94）。
 *
 * 答えるのは番号のまま（ADR-0008）で、押したカードがどの番号かを結び付けるだけである。
 */
describe('候補を盤面から押す', () => {
  const choice = (candidates: WireChoice['candidates']): WireChoice => ({
    player: '先攻',
    purpose: 'プレイのコスト',
    mayDecline: false,
    answered: 0,
    mayGoBack: true,
    mayCancel: true,
    candidates,
  })

  /**
   * 裏向きの札が 2 枚並んだスマッシュゾーン。
   *
   * 置き場所で押せるのは盤面が実際に描いている札だけである（#150）ので、押せることを
   * 確かめるには、そこに札が並んでいる盤面が要る。
   */
  const withSmashes = (): WirePerspective =>
    withZone(board(), '先攻', 'スマッシュゾーン', [
      { kind: '見えていない', orientation: 'リリース' },
      { kind: '見えていない', orientation: 'リリース' },
    ])

  it('見えている候補のカードが押せる', () => {
    const picking = choicePicking(
      board(),
      choice([
        { kind: '見えている', card: 'てふだの1枚' },
        { kind: '見えている', card: 'スクエアの1枚' },
      ]),
    )

    expect(picking.pickable).toEqual(['てふだの1枚', 'スクエアの1枚'])
  })

  it('押したカードは、その候補の番号で答える', () => {
    const picking = choicePicking(
      board(),
      choice([{ kind: '見えていない', at: undefined }, { kind: '見えている', card: 'スクエアの1枚' }]),
    )

    expect(picking.answerOf('スクエアの1枚')).toBe(1)
  })

  it('候補になっていないカードは押せない', () => {
    const picking = choicePicking(board(), choice([{ kind: '見えている', card: 'スクエアの1枚' }]))

    expect(picking.pickable).not.toContain('てふだの1枚')
    expect(picking.answerOf('てふだの1枚')).toBeUndefined()
  })

  /**
   * #127。裏向きのスマッシュも候補になる（プランのコスト、総合ルール 第2部 第21章 7-5）。
   * 識別子は届かないので、置き場所で盤面の札と結び付ける。
   */
  it('見えていない候補は、置き場所で押せる', () => {
    const picking = choicePicking(
      withSmashes(),
      choice([
        { kind: '見えていない', at: { player: '先攻', zone: 'スマッシュゾーン', index: 0 } },
        { kind: '見えていない', at: { player: '先攻', zone: 'スマッシュゾーン', index: 1 } },
      ]),
    )

    expect(picking.hidden).toEqual([
      { player: '先攻', zone: 'スマッシュゾーン', index: 0 },
      { player: '先攻', zone: 'スマッシュゾーン', index: 1 },
    ])
  })

  /**
   * 効果がトラップゾーンのカードを選ばせる時（ADR-0040）。自分のカードは表側が見えていて識別子で、
   * 相手のカードは裏向きのまま置き場所で、盤面の札と結び付ける（総合ルール 第2部 第21章 9-3）。
   */
  describe('トラップゾーンのカードの候補', () => {
    const withTraps = (): WirePerspective => {
      const own = withZone(board(), '先攻', 'トラップゾーン', [
        { kind: '見えている', instance: instance('自分の伏せ札', '先攻') },
      ])
      return withZone(own, '後攻', 'トラップゾーン', [{ kind: '見えていない', orientation: 'リリース' }])
    }
    const asked: WireChoice = {
      ...choice([
        { kind: '見えている', card: '自分の伏せ札' },
        { kind: '見えていない', at: { player: '後攻', zone: 'トラップゾーン', index: 0 } },
      ]),
      purpose: '効果の対象',
      mayDecline: true,
    }

    it('自分のカードは識別子で、相手のカードは置き場所で押せ、それぞれの番号で答える', () => {
      const picking = choicePicking(withTraps(), asked)

      expect(picking.pickable).toEqual(['自分の伏せ札'])
      expect(picking.answerOf('自分の伏せ札')).toBe(0)
      expect(picking.hidden).toEqual([{ player: '後攻', zone: 'トラップゾーン', index: 0 }])
      expect(picking.answerOfHidden({ player: '後攻', zone: 'トラップゾーン', index: 0 })).toBe(1)
    })

    it('どちらも盤面から押せるので、番号のボタンもカードの一覧も出さない', () => {
      const offBoard = offBoardCandidates(asked, choicePicking(withTraps(), asked))

      expect(offBoard).toEqual([])
      expect(showsChoicePicker(asked, offBoard)).toBe(false)
    })
  })

  /** スマートフォンで、エネルギー・スマッシュの一覧を「払うカードを選ぶ一覧」にするか、閉じるかの見分け（ADR-0034）。 */
  describe('エネルギー・スマッシュから選ばれているか', () => {
    it('候補にそのゾーンの札が入っていれば、真', () => {
      const asked = choice([{ kind: '見えていない', at: { player: '先攻', zone: 'スマッシュゾーン', index: 1 } }])

      expect(choosesFromZone(withSmashes(), asked, '先攻', 'スマッシュゾーン')).toBe(true)
    })

    it('候補が別のゾーンや別のプレイヤーなら、偽', () => {
      const asked = choice([{ kind: '見えていない', at: { player: '先攻', zone: 'スマッシュゾーン', index: 1 } }])

      expect(choosesFromZone(withSmashes(), asked, '先攻', 'エネルギーゾーン')).toBe(false)
      expect(choosesFromZone(withSmashes(), asked, '後攻', 'スマッシュゾーン')).toBe(false)
    })

    it('見えている札は、識別子で突き合わせる', () => {
      const energy = withZone(board(), '先攻', 'エネルギーゾーン', [
        { kind: '見えている', instance: instance('エネルギーの1枚', '先攻') },
      ])

      expect(choosesFromZone(energy, choice([{ kind: '見えている', card: 'エネルギーの1枚' }]), '先攻', 'エネルギーゾーン')).toBe(true)
      expect(choosesFromZone(energy, choice([{ kind: '見えている', card: 'てふだの1枚' }]), '先攻', 'エネルギーゾーン')).toBe(false)
    })

    it('選ぶのを待たれていても、候補が空なら偽', () => {
      expect(choosesFromZone(withSmashes(), choice([]), '先攻', 'スマッシュゾーン')).toBe(false)
    })
  })

  /** 押した札と答えた番号が一致していること。ずれると別の札をフリーズすることになる。 */
  it('押した裏向きの札は、その候補の番号で答える', () => {
    const picking = choicePicking(
      withSmashes(),
      choice([
        { kind: '見えている', card: 'てふだの1枚' },
        { kind: '見えていない', at: { player: '先攻', zone: 'スマッシュゾーン', index: 0 } },
        { kind: '見えていない', at: { player: '先攻', zone: 'スマッシュゾーン', index: 1 } },
      ]),
    )

    expect(picking.answerOfHidden({ player: '先攻', zone: 'スマッシュゾーン', index: 1 })).toBe(2)
  })

  /** 同じゾーンの、候補になっていない札は押せない。番号の並びに無いものには答えられない。 */
  it('候補になっていない置き場所は押せない', () => {
    const picking = choicePicking(
      withSmashes(),
      choice([{ kind: '見えていない', at: { player: '先攻', zone: 'スマッシュゾーン', index: 0 } }]),
    )

    expect(picking.answerOfHidden({ player: '先攻', zone: 'スマッシュゾーン', index: 1 })).toBeUndefined()
    expect(picking.answerOfHidden({ player: '後攻', zone: 'スマッシュゾーン', index: 0 })).toBeUndefined()
  })

  /**
   * #150。候補は届いたものから作るので、見えてはいるが盤面には描かれないカードが混じり
   * うる。リゾルブゾーンは名前を引くためだけに見ている（`view-model.ts` の `visibleInstances`）
   * ところで、盤面に置き場所が無い。押せる扱いにすると、光る先が無いままボタンだけが消える。
   */
  it('盤面に描かれないカードは、押せない', () => {
    const inResolveZone = instance('リゾルブの1枚', '先攻', { card: unitFace('テスト・解決中の1枚') })
    const picking = choicePicking(
      { ...board(), resolveZone: [inResolveZone] },
      choice([{ kind: '見えている', card: 'リゾルブの1枚' }]),
    )

    expect(picking.pickable).toEqual([])
    expect(picking.answerOf('リゾルブの1枚')).toBeUndefined()
  })

  /**
   * 山札は枚数しか出さない（`view-model.ts` の `COUNTED_ZONES`、総合ルール 第2部 第21章 2-2）。
   * 置き場所が届いたとしても、押す先が画面に無い。
   */
  it('中身を並べないゾーンの置き場所は、押せない', () => {
    const picking = choicePicking(
      board(),
      choice([{ kind: '見えていない', at: { player: '先攻', zone: '山札', index: 0 } }]),
    )

    expect(picking.hidden).toEqual([])
    expect(picking.answerOfHidden({ player: '先攻', zone: '山札', index: 0 })).toBeUndefined()
  })

  /**
   * 置き場所が届かない候補もある（山札の中、`protocol.ts` の `positionOf`）。押す先が盤面に
   * 無いので、ボタンのままである。
   */
  it('置き場所を持たない候補は、盤面からは押せない', () => {
    const picking = choicePicking(
      board(),
      choice([
        { kind: '見えていない', at: undefined },
        { kind: '見えていない', at: undefined },
      ]),
    )

    expect(picking.pickable).toEqual([])
    expect(picking.hidden).toEqual([])
  })

  /** 能力の候補は、押す先が盤面に無い。 */
  it('能力の候補は、盤面からは押せない', () => {
    const picking = choicePicking(board(), choice([{ kind: '能力', source: 'スクエアの1枚' }]))

    expect(picking.pickable).toEqual([])
    expect(picking.squares).toEqual([])
    expect(picking.hidden).toEqual([])
  })

  /**
   * #113。効果が置き先を選ばせている場面では、候補として並ぶのはスクエアである。カードを
   * 置く時（`pickView` の `destinations`）と同じように、盤面のそこを押して答えられる。
   */
  it('スクエアの候補は、盤面のそこが押せる', () => {
    const picking = choicePicking(
      board(),
      choice([
        { kind: 'スクエア', square: { row: 0, column: 0 } },
        { kind: 'スクエア', square: { row: 1, column: 1 } },
      ]),
    )

    expect(picking.squares.map((each) => each.square)).toEqual([
      { row: 0, column: 0 },
      { row: 1, column: 1 },
    ])
  })

  it('押したスクエアは、その候補の番号で答える', () => {
    const picking = choicePicking(
      board(),
      choice([{ kind: '見えていない', at: undefined }, { kind: 'スクエア', square: { row: 1, column: 1 } }]),
    )

    expect(picking.answerOfSquare({ row: 1, column: 1 })).toBe(1)
  })

  it('候補になっていないスクエアは押せない', () => {
    const picking = choicePicking(board(), choice([{ kind: 'スクエア', square: { row: 1, column: 1 } }]))

    expect(picking.answerOfSquare({ row: 0, column: 0 })).toBeUndefined()
  })

  /** 呼び名は見る人によって入れ替わる（総合ルール 第2部 第22章 4・6）。 */
  it('スクエアの見出しは、選ぶ人から見た呼び名になる', () => {
    const forFirst = choicePicking(board(), choice([{ kind: 'スクエア', square: { row: 0, column: 0 } }]))
    const forSecond = choicePicking(
      { ...board(), viewer: '後攻' },
      choice([{ kind: 'スクエア', square: { row: 0, column: 0 } }]),
    )

    expect(forFirst.squares[0]?.label).toBe('味方エリアの左ラインを選ぶ')
    expect(forSecond.squares[0]?.label).toBe('敵エリアの右ラインを選ぶ')
  })
})

/**
 * #278。効果がエリアを選ばせる場面では、候補として並ぶのはエリアである。通信では盤面の行で届く
 * （`protocol.ts` の `WireCandidate`）ので、呼び名にするのは受け取った側（総合ルール 第2部 第22章 6）。
 * 光らせる行は、届いた候補の行そのものである（ADR-0010）。
 *
 * 押せるスクエアが番号を答えるところまでが、ここで確かめられる範囲である。スクエアを押す・
 * キーボードの Enter・Space・スマートフォンのタップは、どれも光っているスクエア（`square--置き先`）の
 * 同じ押下に行き着く（`duel-board.tsx` の `SquareBlock`、`board-keyboard.ts` の `activate`）ので、
 * ここで返す番号がそのまま答えになる。
 */
describe('エリアの候補', () => {
  const choice = (candidates: WireChoice['candidates']): WireChoice => ({
    player: '先攻',
    purpose: '効果の対象',
    mayDecline: false,
    answered: 0,
    mayGoBack: true,
    mayCancel: true,
    candidates,
  })

  it('番号のボタンには、選ぶ人から見たエリアの呼び名が出る', () => {
    const asked = choice([
      { kind: 'エリア', row: 2 },
      { kind: 'エリア', row: 1 },
    ])

    expect(choiceView(board(), asked).candidates.map((each) => each.label)).toEqual([
      '1 番目: 敵エリア',
      '2 番目: 中央エリア',
    ])
    expect(choiceView({ ...board(), viewer: '後攻' }, asked).candidates.map((each) => each.label)).toEqual([
      '1 番目: 味方エリア',
      '2 番目: 中央エリア',
    ])
  })

  it('押せるスクエアは、候補の数の 3 倍になる', () => {
    const picking = choicePicking(board(), choice([{ kind: 'エリア', row: 0 }, { kind: 'エリア', row: 2 }]))

    expect(picking.squares).toHaveLength(6)
    expect(picking.squares.map((each) => each.square)).toEqual([
      { row: 0, column: 0 },
      { row: 0, column: 1 },
      { row: 0, column: 2 },
      { row: 2, column: 0 },
      { row: 2, column: 1 },
      { row: 2, column: 2 },
    ])
    expect(picking.squares.every((each) => each.wholeArea === true)).toBe(true)
  })

  it('エリアのどのスクエアを押しても、そのエリアの候補の番号で答える', () => {
    const picking = choicePicking(board(), choice([{ kind: 'エリア', row: 0 }, { kind: 'エリア', row: 2 }]))

    for (const column of [0, 1, 2] as const) {
      expect(picking.answerOfSquare({ row: 0, column })).toBe(0)
      expect(picking.answerOfSquare({ row: 2, column })).toBe(1)
    }
  })

  it('候補になっていないエリアのスクエアは押せない', () => {
    const picking = choicePicking(board(), choice([{ kind: 'エリア', row: 0 }]))

    expect(picking.answerOfSquare({ row: 1, column: 1 })).toBeUndefined()
    expect(picking.answerOfSquare({ row: 2, column: 0 })).toBeUndefined()
  })

  /** 読み上げに出る「押したら何が起きるか」。呼び名は選ぶ人から見たものになる。 */
  it('スクエアの見出しは、エリアの呼び名で何を選ぶかを言う', () => {
    const asked = choice([{ kind: 'エリア', row: 0 }])

    expect(choicePicking(board(), asked).squares[0]?.label).toBe('味方エリアを選ぶ')
    expect(choicePicking({ ...board(), viewer: '後攻' }, asked).squares[0]?.label).toBe('敵エリアを選ぶ')
  })

  it('候補が盤面から押せるので、番号のボタンは出さず、カードの一覧も出さない', () => {
    const asked = choice([{ kind: 'エリア', row: 0 }, { kind: 'エリア', row: 1 }])
    const picking = choicePicking(board(), asked)
    const offBoard = offBoardCandidates(asked, picking)

    expect(picking.onBoard).toEqual([0, 1])
    expect(offBoard).toEqual([])
    expect(showsChoicePicker(asked, offBoard)).toBe(false)
  })

  /** 盤面から押さない時（ボタンモード）も、`index.ts` は押せる候補の結びつけ（`choicePicking`）を渡す。 */
  it('盤面から押さない時（ボタンモード）も、エリアの候補にカードの一覧は出さない', () => {
    const asked = choice([{ kind: 'エリア', row: 0 }])

    expect(showsChoicePicker(asked, offBoardCandidates(asked, choicePicking(board(), asked)))).toBe(false)
  })
})

/**
 * #150。クリックで操作している間、盤面から押せる候補は操作パネルに出さない。行える手のほうは
 * すでにそうなっている（`pickView`、盤面の上で示せない手は、パネルの優先権の放棄とダイアログに出る）。
 *
 * 押せるかどうかを決めるのは `choicePicking` である。 ここで確かめるのは、その結果どおりに
 * ボタンが消えることと、番号が元のままであること（ADR-0008）である。
 */
describe('盤面から押せる候補は、ボタンに出さない', () => {
  const choice = (candidates: WireChoice['candidates']): WireChoice => ({
    player: '先攻',
    purpose: 'プレイのコスト',
    mayDecline: false,
    answered: 0,
    mayGoBack: true,
    mayCancel: true,
    candidates,
  })

  const viewWithPicking = (board_: WirePerspective, choice_: WireChoice): ReturnType<typeof choiceView> =>
    choiceView(board_, choice_, choicePicking(board_, choice_))

  it('盤面に出ている候補は、ボタンにならない', () => {
    const asked = choice([
      { kind: '見えている', card: 'てふだの1枚' },
      { kind: '見えている', card: 'スクエアの1枚' },
    ])

    expect(viewWithPicking(board(), asked).candidates).toEqual([])
  })

  /** 押す先が盤面に無い候補は残る。バンクの能力はカードではない（総合ルール 第2部 第21章 11-3）。 */
  it('盤面から押せない候補は、ボタンとして残る', () => {
    const asked = choice([
      { kind: '見えている', card: 'スクエアの1枚' },
      { kind: '能力', source: 'スクエアの1枚' },
    ])

    expect(viewWithPicking(board(), asked).candidates.map((candidate) => candidate.label)).toEqual([
      '2 番目: テスト・盤上の戦士 の能力',
    ])
  })

  /** 答えるのは候補の番号（ADR-0008）なので、外した分は飛び番になる。詰め直さない。 */
  it('残ったボタンの番号は、外す前と変わらない', () => {
    const asked = choice([
      { kind: '能力', source: undefined },
      { kind: '見えている', card: 'スクエアの1枚' },
      { kind: '見えていない', at: undefined },
    ])

    expect(viewWithPicking(board(), asked).candidates.map((candidate) => candidate.index)).toEqual([0, 2])
  })

  /**
   * ボタンで操作している間と、演出が出ている間（`index.ts` の `clicking`）は盤面から押せない。
   * その時は `choicePicking` が渡らないので、今までどおり全部並ぶ。
   */
  it('盤面から押せない場面では、候補が全部並ぶ', () => {
    const asked = choice([
      { kind: '見えている', card: 'てふだの1枚' },
      { kind: '見えている', card: 'スクエアの1枚' },
    ])

    expect(choiceView(board(), asked).candidates.map((candidate) => candidate.index)).toEqual([0, 1])
    expect(choiceView(board(), asked).guide).toBeUndefined()
  })

  /**
   * サーバが先に新しくなると、開いたままの画面には、その画面が知らない形の候補が届く（#285）。
   * 型の上では起きないので、型を外して組む。何を指す候補かが読めないので盤面からは押せないが、
   * 答えは候補の番号なので（ADR-0008）、番号のボタンがあれば答えられる。
   */
  describe('この画面が知らない形の候補', () => {
    const UNKNOWN = { kind: 'この画面が知らない形', somewhere: 1 } as unknown as WireCandidate

    it('番号と、表示できないことを言うボタンになる', () => {
      const asked = choice([{ kind: '見えている', card: 'てふだの1枚' }, UNKNOWN])

      expect(choiceView(board(), asked).candidates).toEqual([
        { index: 0, label: '1 番目: テスト・手札の戦士' },
        { index: 1, label: '2 番目（表示できない候補）' },
      ])
    })

    it('盤面から押して答えている間も、ボタンとして残る。番号は届いたまま', () => {
      const asked = choice([{ kind: '見えている', card: 'スクエアの1枚' }, UNKNOWN])

      expect(viewWithPicking(board(), asked).candidates).toEqual([{ index: 1, label: '2 番目（表示できない候補）' }])
    })

    it('読める候補は、今までどおり盤面から押せる', () => {
      const asked = choice([UNKNOWN, { kind: '見えている', card: 'スクエアの1枚' }])

      expect(choicePicking(board(), asked).onBoard).toEqual([1])
    })
  })

  /** ボタンが 1 つも残らないと、押すところが無いように見える。どこを押すのかを 1 行で言う。 */
  it('ボタンが残らなければ、盤面を押すよう案内する', () => {
    const asked = choice([{ kind: '見えている', card: 'スクエアの1枚' }])

    expect(viewWithPicking(board(), asked).guide).toBe('盤面の光っているところを押して選んでください')
  })

  it('ボタンが残っていれば、案内は出さない', () => {
    const asked = choice([
      { kind: '見えている', card: 'スクエアの1枚' },
      { kind: '能力', source: undefined },
    ])

    expect(viewWithPicking(board(), asked).guide).toBeUndefined()
  })

  /**
   * 見出しと戻る側は残る。何を聞かれているか（#122）と、やめる手立て（#142）は候補の数と
   * 関わりが無い。
   */
  it('見出しと戻る側は、候補が消えても残る', () => {
    const asked = { ...choice([{ kind: '見えている', card: 'スクエアの1枚' }] as const), answered: 1 }
    const view = viewWithPicking(board(), asked)

    expect(view.asking).toBe('プレイのコストとしてフリーズするエネルギーを選んでください')
    expect(view.mayRewind).toBe(true)
    expect(view.mayCancel).toBe(true)
  })
})

/**
 * 束（捨札・リムーブ）は一番上の 1 枚しか盤面に描かず、押しても「見る」一覧が開くだけで
 * 答えたことにはならない。盤面から答えられる扱いにすると、実際にはクリックの手当てが無い
 * ので、候補は盤面ではなく「選ぶ」一覧（`offBoardCandidates`）に回す。
 */
describe('束（捨札・リムーブ）は盤面から押せない', () => {
  const choice = (candidates: WireChoice['candidates']): WireChoice => ({
    player: '先攻',
    purpose: 'プレイのコスト',
    mayDecline: false,
    answered: 0,
    mayGoBack: true,
    mayCancel: true,
    candidates,
  })

  const withDiscard = (): WirePerspective =>
    withZone(board(), '先攻', '捨札', [
      { kind: '見えている', instance: instance('捨札の1枚', '先攻', { card: unitFace('テスト・捨札の1枚') }) },
    ])

  it.each(['捨札', 'リムーブゾーン'] as const)('%s の一番上の札も押せない', (zone) => {
    const withPile = (): WirePerspective =>
      withZone(board(), '先攻', zone, [
        { kind: '見えている', instance: instance('束の1枚', '先攻', { card: unitFace('テスト・束の1枚') }) },
      ])
    const picking = choicePicking(withPile(), choice([{ kind: '見えている', card: '束の1枚' }]))

    expect(picking.pickable).toEqual([])
    expect(picking.answerOf('束の1枚')).toBeUndefined()
  })

  it('候補としては、「選ぶ」一覧に回る', () => {
    const asked = choice([{ kind: '見えている', card: '捨札の1枚' }])
    const picking = choicePicking(withDiscard(), asked)

    expect(offBoardCandidates(asked, picking)).toEqual([{ index: 0, candidate: asked.candidates[0] }])
  })
})

/**
 * 「選ぶ」一覧（`showsChoicePicker`）を出すかどうかは、盤面のどこに何があるかだけで決まる。
 * 操作のしかた（クリック・ボタン）や演出・繋がりの状態とは関係が無い——それらは `choicePicking` を渡すかどうかで区別するもので、渡す判断そのものは
 * `index.ts` の役目である。ここで確かめるのは、渡された `choicePicking` の結果から一覧を
 * 出すかどうかを決める部分だけである。
 */
describe('offBoardCandidates・showsChoicePicker', () => {
  const choice = (candidates: WireChoice['candidates']): WireChoice => ({
    player: '先攻',
    purpose: 'プレイのコスト',
    mayDecline: false,
    answered: 0,
    mayGoBack: true,
    mayCancel: true,
    candidates,
  })

  it('候補が空なら、一覧は出さない', () => {
    const asked = choice([])

    expect(offBoardCandidates(asked, choicePicking(board(), asked))).toEqual([])
    expect(showsChoicePicker(asked, [])).toBe(false)
  })

  it('候補が全部盤面にあるなら、一覧は出さない', () => {
    const asked = choice([{ kind: '見えている', card: 'スクエアの1枚' }])
    const picking = choicePicking(board(), asked)

    expect(offBoardCandidates(asked, picking)).toEqual([])
    expect(showsChoicePicker(asked, offBoardCandidates(asked, picking))).toBe(false)
  })

  it('候補が全部盤面の外（カードだけ）なら、一覧を出す', () => {
    const asked = choice([{ kind: '見えていない', at: undefined }])
    const picking = choicePicking(board(), asked)
    const offBoard = offBoardCandidates(asked, picking)

    expect(offBoard).toEqual([{ index: 0, candidate: asked.candidates[0] }])
    expect(showsChoicePicker(asked, offBoard)).toBe(true)
  })

  /**
   * 盤面の候補と盤面の外の候補が混ざる場面。一覧を出すと、盤面の候補を押す場所が一覧に
   * 覆われてしまうので、
   * 候補が全部盤面の外にあるのでない限り出さない。
   */
  it('盤面の候補と盤面の外の候補が混ざるなら、一覧は出さない', () => {
    const asked = choice([
      { kind: '見えている', card: 'スクエアの1枚' },
      { kind: '見えていない', at: undefined },
    ])
    const picking = choicePicking(board(), asked)
    const offBoard = offBoardCandidates(asked, picking)

    expect(offBoard).toEqual([{ index: 1, candidate: asked.candidates[1] }])
    expect(showsChoicePicker(asked, offBoard)).toBe(false)
  })

  it('盤面の外でも、能力やスクエアが混じるなら、一覧は出さない（描く先が無い）', () => {
    const asked = choice([{ kind: '見えていない', at: undefined }, { kind: '能力', source: undefined }])
    const picking = choicePicking(board(), asked)
    const offBoard = offBoardCandidates(asked, picking)

    expect(showsChoicePicker(asked, offBoard)).toBe(false)
  })

  /**
   * `choicePicking` が渡らない場面（ボタン操作・演出中・繋がっていない間）でも、候補が全部
   * 盤面の外にあるかどうかの判定そのものは変わらない。`picking` が無ければ、`offBoardCandidates`
   * は全部を返す——その全部が盤面の外にあるべき候補と一致していれば、一覧は出る。
   */
  it('picking を渡さなくても、候補の中身から一覧の要否が決まる', () => {
    const asked = choice([{ kind: '見えていない', at: undefined }])

    expect(showsChoicePicker(asked, offBoardCandidates(asked, undefined))).toBe(true)
  })
})

/**
 * 選択の中の能力の候補を、ダイアログに書く形にするところ（#250、ADR-0031）。答えは候補の番号
 * のままなので、呼び名は候補と同じ並びで返る。
 */
describe('isAbilityChoice・abilityLabels', () => {
  const choice = (candidates: WireChoice['candidates']): WireChoice => ({
    player: '先攻',
    purpose: '解決する能力',
    mayDecline: false,
    answered: 0,
    mayGoBack: false,
    mayCancel: true,
    candidates,
  })

  it('候補が全部能力なら、能力の選択', () => {
    expect(isAbilityChoice(choice([{ kind: '能力', source: undefined }, { kind: '能力', source: 'スクエアの1枚' }]))).toBe(true)
  })

  it('カードやスクエアが混じるなら、能力の選択とは見なさない（番号のボタンのまま）', () => {
    expect(isAbilityChoice(choice([{ kind: '能力', source: undefined }, { kind: '見えていない', at: undefined }]))).toBe(false)
  })

  it('候補が空なら、能力の選択とは見なさない', () => {
    expect(isAbilityChoice(choice([]))).toBe(false)
  })

  it('発生源のカード名で「〇〇 の能力」と呼び、発生源が無ければ「発生源のない能力」と呼ぶ', () => {
    const asked = choice([{ kind: '能力', source: 'スクエアの1枚' }, { kind: '能力', source: undefined }])

    expect(abilityLabels(board(), asked)).toEqual(['テスト・盤上の戦士 の能力', '発生源のない能力'])
  })

  it('同じ呼び名が重なるときだけ、並びの順に「n つ目」を添える', () => {
    const asked = choice([
      { kind: '能力', source: 'スクエアの1枚' },
      { kind: '能力', source: undefined },
      { kind: '能力', source: 'スクエアの1枚' },
      { kind: '能力', source: undefined },
    ])

    expect(abilityLabels(board(), asked)).toEqual([
      'テスト・盤上の戦士 の能力（1 つ目）',
      '発生源のない能力（1 つ目）',
      'テスト・盤上の戦士 の能力（2 つ目）',
      '発生源のない能力（2 つ目）',
    ])
  })

  it('候補が 1 件なら、「n つ目」は付かない', () => {
    expect(abilityLabels(board(), choice([{ kind: '能力', source: 'スクエアの1枚' }]))).toEqual(['テスト・盤上の戦士 の能力'])
    expect(abilityLabels(board(), choice([{ kind: '能力', source: undefined }]))).toEqual(['発生源のない能力'])
  })

  it('同じ呼び名が 3 件以上重なるときは、並びの順に「3 つ目」まで振る', () => {
    const asked = choice([
      { kind: '能力', source: 'スクエアの1枚' },
      { kind: '能力', source: 'スクエアの1枚' },
      { kind: '能力', source: 'スクエアの1枚' },
    ])

    expect(abilityLabels(board(), asked)).toEqual([
      'テスト・盤上の戦士 の能力（1 つ目）',
      'テスト・盤上の戦士 の能力（2 つ目）',
      'テスト・盤上の戦士 の能力（3 つ目）',
    ])
  })

  it('重なる呼び名と重ならない呼び名が混じるときは、重ならないほうには付かない', () => {
    const asked = choice([
      { kind: '能力', source: 'スクエアの1枚' },
      { kind: '能力', source: 'てふだの1枚' },
      { kind: '能力', source: 'スクエアの1枚' },
    ])

    expect(abilityLabels(board(), asked)).toEqual([
      'テスト・盤上の戦士 の能力（1 つ目）',
      'テスト・手札の戦士 の能力',
      'テスト・盤上の戦士 の能力（2 つ目）',
    ])
  })

  it('発生源の識別子が違っても、カード名が同じなら重なったものとして両方に付ける', () => {
    const twin = instance('そっくりな1枚', '先攻', { card: unitFace('テスト・盤上の戦士') })
    const base = board()
    const withTwin = withZone(base, '先攻', '手札', [...base.zones['先攻']['手札'], { kind: '見えている', instance: twin }])
    const asked = choice([
      { kind: '能力', source: 'スクエアの1枚' },
      { kind: '能力', source: 'そっくりな1枚' },
    ])

    expect(abilityLabels(withTwin, asked)).toEqual(['テスト・盤上の戦士 の能力（1 つ目）', 'テスト・盤上の戦士 の能力（2 つ目）'])
  })

  it('カードだけの候補・能力とカードが混じる候補は、能力の選択とは見なさない', () => {
    expect(isAbilityChoice(choice([{ kind: '見えている', card: 'スクエアの1枚' }]))).toBe(false)
    expect(isAbilityChoice(choice([{ kind: '能力', source: undefined }, { kind: '見えている', card: 'スクエアの1枚' }]))).toBe(false)
  })
})

/** 能力を選ぶ一覧を開いた時点で、上の段に出す詳細のカード（スマートフォン、ADR-0034）。 */
describe('abilityListSource', () => {
  const choice = (candidates: WireChoice['candidates'], source?: string): WireChoice => ({
    player: '先攻',
    purpose: '解決する能力',
    mayDecline: false,
    answered: 0,
    mayGoBack: false,
    mayCancel: true,
    candidates,
    ...(source === undefined ? {} : { source }),
  })

  it('届いた選択の発生源があれば、それ', () => {
    expect(abilityListSource(choice([{ kind: '能力', source: undefined }], 'スクエアの1枚'))).toBe('スクエアの1枚')
  })

  it('選択に発生源が無くても、能力の候補の発生源が 1 つにそろっていれば、それ', () => {
    expect(
      abilityListSource(choice([{ kind: '能力', source: 'スクエアの1枚' }, { kind: '能力', source: 'スクエアの1枚' }])),
    ).toBe('スクエアの1枚')
  })

  it('発生源が分かれている・無いなら、出すカードは無い', () => {
    expect(
      abilityListSource(choice([{ kind: '能力', source: 'スクエアの1枚' }, { kind: '能力', source: 'てふだの1枚' }])),
    ).toBeUndefined()
    expect(abilityListSource(choice([{ kind: '能力', source: undefined }]))).toBeUndefined()
    expect(abilityListSource(choice([]))).toBeUndefined()
  })
})

// ADR-0041。見せる一覧つきの選択。
describe('見せる一覧つきの選択', () => {
  /** 先攻が、相手の手札を見て確認する場面。相手の手札の 2 枚を、選べないまま見せる。 */
  const confirming: WireChoice = {
    player: '先攻',
    purpose: '見たカードの確認',
    mayDecline: false,
    answered: 0,
    mayGoBack: false,
    mayCancel: true,
    candidates: [{ kind: '確認' }],
    shown: [
      { instance: instance('相手の1枚目', '後攻', { card: unitFace('テスト・あ') }) },
      { instance: instance('相手の2枚目', '後攻', { card: unitFace('テスト・い') }) },
    ],
  }

  it('確認の候補は「確認した」と出る', () => {
    expect(choiceView(board(), confirming).candidates).toEqual([{ index: 0, label: '1 番目: 確認した' }])
  })

  it('何を聞かれているかを言う', () => {
    expect(choiceView(board(), confirming).asking).toBe('相手の手札を見ています')
  })

  it('確認の一覧の見出しは、相手の手札と枚数を言う', () => {
    expect(shownTitleOf(confirming)).toBe('相手の手札（2）')
  })

  it('相手の効果で自分が選ぶ一覧も、相手の手札と枚数を言う', () => {
    expect(shownTitleOf({ ...confirming, purpose: '効果の対象' })).toBe('相手の手札（2）')
  })

  it('それ以外の一覧は、候補から選ぶ一覧と同じ見出しにする', () => {
    expect(shownTitleOf({ ...confirming, purpose: '捨てる手札' })).toBe('候補から選ぶ')
  })

  it('一覧は、盤面のどこにも載っていないカードも描ける形になる', () => {
    const views = shownCardViewsIn(board(), confirming)

    expect(views.map(({ card }) => [card.id, card.name, card.controlledBy])).toEqual([
      ['相手の1枚目', 'テスト・あ', '相手'],
      ['相手の2枚目', 'テスト・い', '相手'],
    ])
  })

  it('選べるカードは候補の番号を持ち、見えるだけのカードは持たない', () => {
    const mixed: WireChoice = {
      ...confirming,
      purpose: '効果の対象',
      candidates: [{ kind: '見えている', card: '相手の2枚目' }],
      shown: [
        { instance: instance('相手の1枚目', '後攻', { card: unitFace('テスト・あ') }) },
        { instance: instance('相手の2枚目', '後攻', { card: unitFace('テスト・い') }), candidate: 0 },
      ],
    }

    expect(shownCardViewsIn(board(), mixed).map(({ candidate }) => candidate)).toEqual([undefined, 0])
  })

  // ADR-0069。相手の手札を見て、絞り込みに合うカードを選ぶ。
  describe('相手の手札から選ぶ', () => {
    const choosing: WireChoice = {
      player: '先攻',
      purpose: '相手の手札から選ぶ',
      source: 'スクエアの1枚',
      mayDecline: true,
      answered: 0,
      mayGoBack: false,
      mayCancel: true,
      candidates: [{ kind: '見えている', card: '相手の1枚目' }],
      shown: [
        { instance: instance('相手の1枚目', '後攻', { card: unitFace('テスト・あ') }), candidate: 0 },
        { instance: instance('相手の2枚目', '後攻', { card: unitFace('テスト・い') }) },
      ],
    }

    it('見出しは、相手の手札と枚数を言う', () => {
      expect(shownTitleOf(choosing)).toBe('相手の手札（2）')
    })

    it('何を聞かれているかを、発生源と一緒に言う', () => {
      expect(choiceView(board(), choosing).asking).toBe('テスト・盤上の戦士 の効果で、相手の手札から捨札にするカードを選んでください')
    })

    it('発生源が見えなければ、発生源を言わない', () => {
      const { source: _source, ...withoutSource } = choosing

      expect(choiceView(board(), withoutSource).asking).toBe('相手の手札から捨札にするカードを選んでください')
    })

    it('選べるカードが混じる一覧では、選べないカードを薄くする', () => {
      expect(dimsUnselectable(shownCardViewsIn(board(), choosing))).toBe(true)
    })

    // 合うカードが無い時は、確認だけの選択が届く。選べるものが無いので、見せるための一覧にする。
    describe('絞り込みに合うカードが無い時', () => {
      const noMatch: WireChoice = {
        ...choosing,
        mayDecline: false,
        candidates: [{ kind: '確認' }],
        shown: [
          { instance: instance('相手の1枚目', '後攻', { card: unitFace('テスト・あ') }) },
          { instance: instance('相手の2枚目', '後攻', { card: unitFace('テスト・い') }) },
        ],
      }

      it('無いことを言う', () => {
        expect(choiceView(board(), noMatch).asking).toBe('相手の手札に条件に合うカードはありません')
      })

      it('候補は「確認した」と出る', () => {
        expect(choiceView(board(), noMatch).candidates).toEqual([{ index: 0, label: '1 番目: 確認した' }])
      })

      it('一覧は薄くしない', () => {
        expect(dimsUnselectable(shownCardViewsIn(board(), noMatch))).toBe(false)
      })
    })
  })

  // ADR-0042。山札の全体を見せて、条件に合うカードを選ぶ。
  describe('山札から選ぶ', () => {
    const searching: WireChoice = {
      player: '先攻',
      purpose: '山札から選ぶ',
      mayDecline: true,
      answered: 0,
      mayGoBack: false,
      mayCancel: true,
      candidates: [{ kind: '見えている', card: '山札の1枚目' }],
      shown: [
        { instance: instance('山札の1枚目', '先攻', { card: unitFace('テスト・あ') }), candidate: 0 },
        { instance: instance('山札の2枚目', '先攻', { card: unitFace('テスト・い') }) },
        { instance: instance('山札の3枚目', '先攻', { card: unitFace('テスト・う') }) },
      ],
    }

    it('見出しは、山札と、全体の枚数と、選ぶことを言う', () => {
      expect(shownTitleOf(searching)).toBe('山札（3）からカードを選択')
    })

    it('何を聞かれているかを言う', () => {
      expect(choiceView(board(), searching).asking).toBe('カードを選択してください')
    })

    it('条件に合うカードが無い時は、無いことを言う', () => {
      expect(choiceView(board(), { ...searching, candidates: [], shown: [] }).asking).toBe('条件に合うカードはありません')
    })

    it('選べるカードが混じる一覧では、選べないカードを薄くする', () => {
      expect(dimsUnselectable(shownCardViewsIn(board(), searching))).toBe(true)
    })

    it('選べるカードが 1 枚も無い一覧は薄くしない', () => {
      const noMatch: WireChoice = {
        ...searching,
        candidates: [],
        shown: (searching.shown ?? []).map(({ instance: one }) => ({ instance: one })),
      }

      expect(dimsUnselectable(shownCardViewsIn(board(), noMatch))).toBe(false)
      expect(choiceView(board(), noMatch).candidates).toEqual([])
    })

    it('選べるカードが 1 枚も無く、確認も無い一覧は、選ばないだけが答えになる', () => {
      const noMatch: WireChoice = {
        ...searching,
        candidates: [],
        shown: (searching.shown ?? []).map(({ instance: one }) => ({ instance: one })),
      }

      expect(answersOnlyByDeclining(shownCardViewsIn(board(), noMatch), undefined)).toBe(true)
      expect(answersOnlyByDeclining(shownCardViewsIn(board(), searching), undefined)).toBe(false)
      // 確認の選択は、選べるカードが無くても「確認した」で答える。
      expect(answersOnlyByDeclining(shownCardViewsIn(board(), confirming), 0)).toBe(false)
    })

    // 山札の 1 番上がプランゾーンにあり、盤面にも描かれていて、それが候補になる場面。
    it('プランが候補でも、盤面から押せる候補は空になる', () => {
      const withPlan = withZone(board(), '先攻', 'プランゾーン', [
        { kind: '見えている', instance: instance('山札の1枚目', '先攻', { card: unitFace('テスト・あ') }) },
      ])

      const picking = choicePicking(withPlan, searching)

      expect(picking.pickable).toEqual([])
      expect(picking.onBoard).toEqual([])
      expect(picking.answerOf('山札の1枚目')).toBeUndefined()
      // 見せる一覧を持たない選択なら、同じプランは盤面から押せる。
      expect(choicePicking(withPlan, { ...searching, shown: undefined }).pickable).toEqual(['山札の1枚目'])
    })

    it('一覧は届いた順のまま描く（並べるのは送る側）', () => {
      expect(shownCardViewsIn(board(), searching).map(({ card }) => card.id)).toEqual([
        '山札の1枚目',
        '山札の2枚目',
        '山札の3枚目',
      ])
    })
  })

  // スマートフォンのカードの詳細は、左に面、右に文字で情報を全部書く（ADR-0028 と同じ並べ方）。
  describe('カードの詳細の右に書く項目', () => {
    const viewOf = (face: ReturnType<typeof unitFace> | ReturnType<typeof strategyFace>) => {
      const [only] = shownCardViewsIn(board(), {
        ...confirming,
        shown: [{ instance: instance('詳細の1枚', '先攻', { card: face }) }],
      })
      if (only === undefined) throw new Error('見せる一覧に 1 枚あるはずだった')
      return only.card
    }

    it('ユニットは、種別・レベル・色（1 行）・ＢＰとＳＰ（1 行）・移動方向・属性を書く', () => {
      const card = viewOf(
        unitFace('テスト・詳細', { level: 3, colors: ['黒'], bp: 3000, sp: 1500, moveIcon: ['上', '下'], attributes: ['見本'] }),
      )

      expect(cardInfoRowsOf(card)).toEqual([
        { label: '種別／レベル／色', value: 'ユニット／3／黒' },
        { label: 'ＢＰ／ＳＰ', value: '3000／1500' },
        { label: '移動方向', value: '上・下' },
        { label: '属性', value: '見本' },
      ])
    })

    it('持っていない項目は、行ごと出さない', () => {
      const labels = cardInfoRowsOf(viewOf(strategyFace('テスト・ストラテジー'))).map(({ label }) => label)

      expect(labels).toEqual(['種別／レベル／色'])
    })
  })

  it('一覧が無い選択は、一覧を持たない', () => {
    const plain: WireChoice = { ...confirming, shown: undefined }

    expect(shownCardViewsIn(board(), plain)).toEqual([])
  })
})

// ADR-0052。N 枚をまとめて選ばせた後の、続きの選択に自動で送る分。
describe('続きの選択に自動で送る分', () => {
  const series = (nth: number, candidates: readonly WireCandidate[]): ToClient => ({
    kind: '選んでほしい',
    choice: {
      player: '後攻',
      purpose: '捨てる手札',
      mayDecline: false,
      answered: nth - 1,
      mayGoBack: true,
      mayCancel: false,
      series: { nth, of: 2 },
      candidates,
    },
  })
  const withoutSeries: ToClient = {
    kind: '選んでほしい',
    choice: {
      player: '後攻',
      purpose: '効果の対象',
      mayDecline: false,
      answered: 0,
      mayGoBack: true,
      mayCancel: false,
      candidates: [{ kind: '見えている', card: '手札の2枚目' }],
    },
  }
  const hand: readonly WireCandidate[] = [
    { kind: '見えている', card: '手札の1枚目' },
    { kind: '見えている', card: '手札の2枚目' },
    { kind: '見えている', card: '手札の3枚目' },
  ]
  const idle = { queue: [], sending: false }
  const waiting = { queue: ['手札の2枚目', '手札の3枚目'], sending: false }

  it('続きの選択が届いたら、先頭のカードを識別子で引き直した番号を送り、残りを持つ', () => {
    // 1 枚目を送った後に候補の並びが替わっても、識別子で引くので同じカードを指す。
    const reordered = [hand[2], hand[1], hand[0]] as readonly WireCandidate[]

    expect(nextSeriesAnswer(waiting, series(2, reordered))).toEqual({
      answer: 1,
      queue: ['手札の3枚目'],
      sending: true,
    })
  })

  it('最後の 1 枚を送った後は、送る分が空になる', () => {
    expect(nextSeriesAnswer({ queue: ['手札の3枚目'], sending: true }, series(2, hand))).toEqual({
      answer: 2,
      queue: [],
      sending: true,
    })
  })

  it('候補に無いカードなら、送らずに残りも捨てて、人に任せる', () => {
    expect(nextSeriesAnswer({ queue: ['消えた札', '手札の3枚目'], sending: true }, series(2, hand))).toEqual({
      answer: undefined,
      queue: [],
      sending: false,
    })
  })

  it('series を持たない選択が届いたら、送らずに捨てる', () => {
    expect(nextSeriesAnswer(waiting, withoutSeries)).toEqual({ answer: undefined, queue: [], sending: false })
  })

  it('送る分が無ければ、続きの選択が届いても何も送らない', () => {
    expect(nextSeriesAnswer(idle, series(2, hand))).toEqual({ answer: undefined, queue: [], sending: false })
  })

  it('行えなかった時と席についた時は、送る分を捨てる', () => {
    const refused: ToClient = { kind: '行えなかった', reason: 'テスト' }
    const seated = { kind: '席についた', seat: '後攻', room: 'テスト', own: 'テスト' } as unknown as ToClient

    expect(nextSeriesAnswer({ queue: ['手札の2枚目'], sending: true }, refused)).toEqual({
      answer: undefined,
      queue: [],
      sending: true,
    })
    expect(nextSeriesAnswer({ queue: ['手札の2枚目'], sending: true }, seated)).toEqual({
      answer: undefined,
      queue: [],
      sending: false,
    })
  })

  it('盤面が届いたら、押せなくする間は終わるが、送る分は残る', () => {
    const arrived: ToClient = { kind: '盤面', perspective: board(), actions: [], passOutcome: undefined }

    expect(nextSeriesAnswer({ queue: ['手札の2枚目'], sending: true }, arrived)).toEqual({
      answer: undefined,
      queue: ['手札の2枚目'],
      sending: false,
    })
  })

  it('関係の無いものが届いても、状態は変わらない', () => {
    const other = { kind: '相手の繋がり' } as unknown as ToClient

    expect(nextSeriesAnswer({ queue: ['手札の2枚目'], sending: true }, other)).toEqual({
      answer: undefined,
      queue: ['手札の2枚目'],
      sending: true,
    })
  })
})

// ADR-0064。「してもよい」は、候補が「確認」の 1 つで、「はい／いいえ」のダイアログで聞く。
describe('isMayChoice・mayView', () => {
  const asked = (overrides: Partial<WireChoice> = {}): WireChoice => ({
    player: '先攻',
    purpose: 'してもよい',
    mayDecline: true,
    answered: 0,
    mayGoBack: false,
    mayCancel: true,
    candidates: [{ kind: '確認' }],
    may: { action: '手札に加える', targets: ['スクエアの1枚'] },
    ...overrides,
  })

  it('目的が「してもよい」で、聞く内容を持つ選択だけが、「してもよい」の選択', () => {
    expect(isMayChoice(asked())).toBe(true)
    expect(isMayChoice(asked({ may: undefined }))).toBe(false)
    expect(isMayChoice(asked({ purpose: '効果の対象' }))).toBe(false)
  })

  it('聞く文は、対象の名前と、動きの値ごとの言い方から作成する', () => {
    const view = mayView(board(), asked() as Parameters<typeof mayView>[1])

    expect(view.lead).toBe('テスト・盤上の戦士を手札に加えますか？')
    expect(view.target).toBe('スクエアの1枚')
  })

  it('発生源が分からなければ、見出しは「確認」', () => {
    expect(mayView(board(), asked() as Parameters<typeof mayView>[1]).heading).toBe('確認')
  })

  it('発生源の名前を取得できるなら、「〇〇 の効果」を見出しにする', () => {
    const view = mayView(board(), asked({ source: 'スクエアの1枚' }) as Parameters<typeof mayView>[1])

    expect(view.heading).toBe('テスト・盤上の戦士 の効果')
  })

  it('名前を取得できない対象は、文に入れない（名前を作り出さない）', () => {
    const view = mayView(board(), asked({ may: { action: '手札に加える', targets: [] } }) as Parameters<typeof mayView>[1])

    expect(view.lead).toBe('手札に加えますか？')
    expect(view.target).toBeUndefined()
  })

  it('戻れるか・やめられるかは、届いた値をそのまま重ねる（判断はサーバ）', () => {
    const none = mayView(board(), asked({ mayGoBack: false, answered: 2 }) as Parameters<typeof mayView>[1])
    const rewind = mayView(board(), asked({ mayGoBack: true, answered: 1, mayCancel: false }) as Parameters<typeof mayView>[1])
    const cancel = mayView(board(), asked({ mayGoBack: true, answered: 0, mayCancel: true }) as Parameters<typeof mayView>[1])

    expect([none.mayRewind, none.mayCancel]).toEqual([false, false])
    expect([rewind.mayRewind, rewind.mayCancel]).toEqual([true, false])
    expect([cancel.mayRewind, cancel.mayCancel]).toEqual([false, true])
  })
})

describe('isEffectChoice', () => {
  const choiceOf = (purpose: WireChoice['purpose']): WireChoice => ({
    player: '先攻',
    purpose,
    mayDecline: false,
    answered: 0,
    mayGoBack: false,
    mayCancel: false,
    candidates: [],
  })

  it('効果の途中の選択だけが、対象になる', () => {
    const effectPurposes = new Set(['効果の対象', '山札から選ぶ', '捨てる手札', 'してもよい', '見たカードの確認', '相手の手札から選ぶ'])

    for (const purpose of CHOICE_PURPOSES) {
      expect(isEffectChoice(choiceOf(purpose))).toBe(effectPurposes.has(purpose))
    }
  })
})

describe('「してもよい」の言い方の表', () => {
  it('動きの値のすべてに、聞く・した・しなかったの 3 つの言い方がある', () => {
    for (const action of MAY_ACTIONS) {
      if (UNTARGETED_MAY_ACTIONS.includes(action)) continue

      expect(mayQuestion(action, ['名前'])).toMatch(/^名前を.+ますか？$/)
      expect(mayDoneLine(action, ['名前'], '自分の')).toMatch(/^名前を自分の.+た$/)
      expect(maySkippedLine(action, ['名前'], '自分の')).toMatch(/^名前を自分の.+なかった$/)
    }
  })

  // 対象を持たない動き（ADR-0065）。聞く文と「いいえ」の行は、対象の「〜を」を入れない。「はい」の行は、動きの命令が
  // 自分の行を積むので、言わない。
  it('対象を持たない動きは、「〜を」を入れずに聞き、「はい」の行を言わない', () => {
    expect(mayQuestion('1枚引く', [])).toBe('1枚引きますか？')
    expect(maySkippedLine('1枚引く', [], '')).toBe('1枚引かなかった')
    expect(mayDoneLine('1枚引く', [], '')).toBeUndefined()
    expect(mayQuestion('山札の1番上のカードをエネルギーゾーンにフリーズして置く', [])).toBe(
      '山札の1番上のカードをエネルギーゾーンにフリーズして置きますか？',
    )
  })

  // ADR-0038。新しいサーバが追加した動きの値は、この画面の表に無い。例外にせず、「はい／いいえ」で聞かない
  // （一般の選択として聞く）。
  it('知らない動きの値の「してもよい」は、「はい／いいえ」の選択として扱わない', () => {
    const unknown = { purpose: 'してもよい', may: { action: '知らない値', targets: [] } } as unknown as Parameters<typeof isMayChoice>[0]

    expect(isMayChoice(unknown)).toBe(false)
    expect(isKnownMayAction('知らない値')).toBe(false)
    expect(isKnownMayAction(undefined)).toBe(false)
    for (const action of MAY_ACTIONS) expect(isKnownMayAction(action)).toBe(true)
  })

  it('テキストの動詞（加える）で、聞く・した・しなかったの言い方になる', () => {
    expect(mayQuestion('手札に加える', ['A'])).toBe('Aを手札に加えますか？')
    expect(mayDoneLine('手札に加える', ['A'], '自分の')).toBe('Aを自分の手札に加えた')
    expect(maySkippedLine('手札に加える', ['A'], '自分の')).toBe('Aを自分の手札に加えなかった')
  })

  it('対象が 2 枚なら「と」でつなぐ（名前の「・」と区別するため）', () => {
    expect(mayQuestion('手札に加える', ['テスト・A', 'B'])).toBe('テスト・AとBを手札に加えますか？')
  })

  it('対象の名前が 1 つも無ければ、聞く文は述語だけ、ログの行は出さない', () => {
    expect(mayQuestion('手札に加える', [])).toBe('手札に加えますか？')
    expect(mayDoneLine('手札に加える', [], '自分の')).toBeUndefined()
    expect(maySkippedLine('手札に加える', [], '自分の')).toBeUndefined()
  })
})

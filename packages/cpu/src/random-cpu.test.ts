import { describe, expect, it } from 'vitest'
import {
  BATTLE_SPACE,
  applyLegalAction,
  areaOf,
  cardsIn,
  defineTrap,
  defineUnit,
  instantiate,
  legalActions,
  perspectiveOf,
  prepareDuel,
  putOnSquare,
  randomChooser,
  randomFromSeed,
} from '@revolution/engine'
import type { Card, ChoiceAnswer, Deck, DuelState, LegalAction, Player, Random, Square, WireChoice } from '@revolution/engine'
import { actionViewOf } from './player.js'
import type { ActionView } from './player.js'
import { ENERGY_TARGET, randomCandidates, randomCpu } from './random-cpu.js'

/**
 * ランダムな CPU が、何を選ぶか（#175）。
 *
 * 合法手からランダムに選ぶだけ（ADR-0005）なので、確認できるのは候補に何を並べるかで
 * ある。引く値そのものは乱数であって、決まりごとではない。
 *
 * CPU が受け取るのは射影した盤面だけである（ADR-0060）。テストでも、組み立てた完全な盤面から
 * `actionViewOf` を通して渡す。
 */

/** 優先権を持っているプレイヤーが受け取るもの。 */
function viewOf(state: DuelState): ActionView {
  return actionViewOf(state, state.turn.priority)
}

/** 候補。優先権を持っているプレイヤーが選ぶ。 */
function candidatesOf(state: DuelState): readonly LegalAction[] {
  return randomCandidates(viewOf(state))
}

const PASS = { kind: '優先権を放棄する' } as const

/**
 * 1 種類のカードだけでできたデッキ。
 *
 * 手札に何が来るかを問わないようにするため、全部同じ種別にする。構築戦では同じカード名を
 * 4 枚までしか入れられない（総合ルール 第3部 第1章 3-1）ので、名前だけを変更した 15 種類にする。
 */
function deckOf(kind: 'ユニット' | 'トラップ'): Deck {
  const cards: readonly Card[] = Array.from({ length: 15 }, (_, index) =>
    kind === 'トラップ'
      ? defineTrap({ name: `テスト・CPUのトラップ${index}`, level: 0, triggerIcon: { kind: '侵入', squares: [] } })
      : defineUnit({ name: `テスト・CPUのユニット${index}`, level: 0, bp: 100, sp: 100, moveIcon: ['上'] }),
  )

  return cards.flatMap((card) => Array.from({ length: 4 }, () => card))
}

/**
 * トラップとしてプレイできるところまで進めた盤面。
 *
 * 放棄しか行わないので、選ばせるものは通らない。トラップとしてプレイできるのは自分のメイン
 * フェイズでバンクが空の時（総合ルール 第2部 第20章 3-1）なので、そこまで放棄で進める。
 */
function untilTrapMayBeSet(state: DuelState): DuelState {
  const { chooser } = randomChooser(randomFromSeed(1))
  let current = state
  for (let step = 0; step < 100; step += 1) {
    if (legalActions(current).some((action) => action.kind === 'トラップとしてプレイする')) return current

    current = applyLegalAction(current, PASS, chooser)
  }
  throw new Error('トラップとしてプレイできるところまで進まなかった')
}

function readyToSetTrap(kind: 'ユニット' | 'トラップ'): DuelState {
  const prepared = prepareDuel({ decks: [deckOf(kind), deckOf(kind)], seed: 20260830 })
  if (prepared.kind !== '準備完了') throw new Error(`デッキが規定を満たしていない: ${JSON.stringify(prepared)}`)

  return untilTrapMayBeSet(prepared.state)
}

/** トラップを 1 枚伏せてから、それを廃棄できるところまで進めた盤面。 */
function readyToDiscardTrap(): DuelState {
  const { chooser } = randomChooser(randomFromSeed(4))
  const ready = readyToSetTrap('トラップ')
  const setting = legalActions(ready).find((action) => action.kind === 'トラップとしてプレイする')
  if (setting === undefined) throw new Error('トラップとしてプレイできるはずだった')

  // 伏せると相手に優先権が移る（`play.ts`）。廃棄できるのは自分のメインフェイズなので、戻るまで放棄で進める。
  let current = applyLegalAction(ready, setting, chooser)
  for (let step = 0; step < 100; step += 1) {
    if (legalActions(current).some((action) => action.kind === 'トラップを廃棄する')) return current

    current = applyLegalAction(current, PASS, chooser)
  }
  throw new Error('トラップを廃棄できるところまで進まなかった')
}

describe('CPU が選ぶ候補', () => {
  /**
   * トラップ以外のカードもトラップとしてプレイできる（総合ルール 第2部 第20章 3-1）が、
   * 発動条件を持たないので置いたら二度と使えない（同 3-6）。ほとんど行われない手なので、
   * 対戦相手としては選ばせない。
   */
  it('トラップ以外のカードは、トラップゾーンに置かない', () => {
    const state = readyToSetTrap('ユニット')

    // 合法手そのものは狭めていない。狭めるのは選ぶ候補だけである（ADR-0005）。
    expect(legalActions(state).some((action) => action.kind === 'トラップとしてプレイする')).toBe(true)
    expect(candidatesOf(state).some((action) => action.kind === 'トラップとしてプレイする')).toBe(false)
  })

  it('トラップは、トラップゾーンに置く', () => {
    const state = readyToSetTrap('トラップ')

    expect(candidatesOf(state).some((action) => action.kind === 'トラップとしてプレイする')).toBe(true)
  })

  /**
   * 捨てるのは置き直すために場所を空ける手である（総合ルール 第2部 第20章 3-12・3-1）。いつ
   * 空けるべきかを見られない以上、ランダムに選ばせると伏せたそばから捨てるだけになる。
   */
  it('伏せてあるトラップを、自分から捨てない', () => {
    const state = readyToDiscardTrap()

    expect(legalActions(state).some((action) => action.kind === 'トラップを廃棄する')).toBe(true)
    expect(candidatesOf(state).some((action) => action.kind === 'トラップを廃棄する')).toBe(false)
  })

  /** 放棄は終わっていない限り必ず合法手にある（`legal-action.ts`）ので、候補が尽きることは無い。 */
  it('放棄は残る', () => {
    const state = readyToSetTrap('ユニット')

    expect(candidatesOf(state)).toContainEqual(PASS)
  })
})

/**
 * ユニットを出せるのは自分の味方エリアと中央エリアだけである（敵エリアには出せない、総合ルール
 * 第2部 第20章 1-3）。空いている中央へ出すと、そのまま相手の登場先になる。
 */
describe('CPU がユニットを登場させる場所', () => {
  /** そのプレイヤーから見て、そのエリアにあるスクエア。 */
  function squaresIn(player: Player, area: '味方エリア' | '中央エリア'): readonly Square[] {
    return BATTLE_SPACE.filter((square) => areaOf(player, square) === area)
  }

  /** 登場先として並んでいるスクエアの件数を、エリアごとに取得する。 */
  function placingIn(state: DuelState, actions: readonly LegalAction[], area: '味方エリア' | '中央エリア'): number {
    return actions.filter(
      (action) =>
        action.kind === 'カードをプレイする' &&
        action.declaration.square !== undefined &&
        areaOf(state.turn.active, action.declaration.square) === area,
    ).length
  }

  /** ユニットを登場させられるところまで進めた盤面。放棄だけで進める。 */
  function readyToPlay(): DuelState {
    const prepared = prepareDuel({ decks: [deckOf('ユニット'), deckOf('ユニット')], seed: 20260905 })
    if (prepared.kind !== '準備完了') throw new Error('デッキが規定を満たしていない')

    const { chooser } = randomChooser(randomFromSeed(5))
    let current = prepared.state
    for (let step = 0; step < 100; step += 1) {
      const placing = legalActions(current).some(
        (action) => action.kind === 'カードをプレイする' && action.declaration.square !== undefined,
      )
      if (placing) return current

      current = applyLegalAction(current, PASS, chooser)
    }
    throw new Error('ユニットを登場させられるところまで進まなかった')
  }

  /** そのスクエアにユニットを置いた盤面。誰のユニットかを指定する。 */
  function withUnitOn(state: DuelState, square: Square, owner: Player, id: string): DuelState {
    const unit = defineUnit({ name: `テスト・置いた${id}`, level: 0, bp: 100, sp: 100 })

    return putOnSquare(state, square, instantiate({ id, card: unit, owner }))
  }

  it('味方エリアが空いているなら、中央エリアには出さない', () => {
    const state = readyToPlay()

    // 合法手そのものには中央エリアも並んでいる。狭めているのは候補だけである。
    expect(placingIn(state, legalActions(state), '中央エリア')).toBeGreaterThan(0)
    expect(placingIn(state, candidatesOf(state), '中央エリア')).toBe(0)
    expect(placingIn(state, candidatesOf(state), '味方エリア')).toBeGreaterThan(0)
  })

  // ADR-0087。「決意」を使用したユニットは中央エリアに残る（総合ルール 第5部 第7章 2）ので、置き先にしてよい。
  it('「決意」を使用する手は、味方エリアが空いていても中央エリアへプレイする', () => {
    const state = readyToPlay()
    const [card] = cardsIn(state, state.turn.active, '手札')
    const [square] = squaresIn(state.turn.active, '中央エリア')
    if (card === undefined || square === undefined) throw new Error('手札か中央エリアのスクエアが無い')
    const use: LegalAction = { kind: 'カードをプレイする', declaration: { card: card.id, square, determination: true } }
    const decline: LegalAction = { kind: 'カードをプレイする', declaration: { card: card.id, square } }

    expect(randomCandidates({ ...viewOf(state), actions: [use, decline] })).toEqual([use])
  })

  /** そこへ出すのは攻め込む手であって、空いた中央へ置きに行く手ではない。 */
  it('敵ユニットがいる中央エリアのスクエアには出す', () => {
    const ready = readyToPlay()
    const enemy = ready.turn.active === '先攻' ? '後攻' : '先攻'
    const [square] = squaresIn(ready.turn.active, '中央エリア')
    if (square === undefined) throw new Error('中央エリアのスクエアが無い')

    const state = withUnitOn(ready, square, enemy, '敵ユニット')

    const placing = candidatesOf(state).filter(
      (action) => action.kind === 'カードをプレイする' && action.declaration.square !== undefined,
    )
    expect(
      placing.some(
        (action) =>
          action.kind === 'カードをプレイする' &&
          action.declaration.square?.row === square.row &&
          action.declaration.square?.column === square.column,
      ),
    ).toBe(true)
  })

  it('味方エリアが埋まっていれば、中央エリアに出す', () => {
    const ready = readyToPlay()
    const player = ready.turn.active
    const state = squaresIn(player, '味方エリア').reduce(
      (filling, square, index) => withUnitOn(filling, square, player, `自分のユニット${index}`),
      ready,
    )

    expect(placingIn(state, candidatesOf(state), '味方エリア')).toBe(0)
    expect(placingIn(state, candidatesOf(state), '中央エリア')).toBeGreaterThan(0)
  })
})

/**
 * カードをプレイできるかはエネルギーゾーンの枚数で決まり（総合ルール 第1部 第2章 3-1）、置ける
 * のはエネルギーフェイズに 1 枚だけである（同 第3部 第7章 1）。置き損ねはそのまま取り返せない。
 */
describe('CPU がエネルギーを置く', () => {
  /** そのプレイヤーのエネルギーゾーンの枚数。 */
  function energyOf(state: DuelState): number {
    return cardsIn(state, state.turn.active, 'エネルギーゾーン').length
  }

  /**
   * エネルギーを置ける場面まで進めた盤面。CPU の選び方で進める。
   *
   * 置けるのは自分のエネルギーフェイズだけなので、そこまではほかに何も行わず放棄で進める。
   * 置ける場面に来たら CPU に選ばせ、`until` 枚に届いたところで、その場面を返す。
   */
  function untilEnergy(until: number): DuelState {
    const prepared = prepareDuel({ decks: [deckOf('ユニット'), deckOf('ユニット')], seed: 20260905 })
    if (prepared.kind !== '準備完了') throw new Error('デッキが規定を満たしていない')

    const { chooser } = randomChooser(randomFromSeed(2))
    let current = prepared.state
    let random = randomFromSeed(3)
    for (let step = 0; step < 400; step += 1) {
      const mayPlace = legalActions(current).some((action) => action.kind === 'エネルギーを置く')
      if (mayPlace && energyOf(current) >= until) return current

      const picked = mayPlace ? randomCpu.pickAction(viewOf(current), random) : undefined
      if (picked === undefined) {
        current = applyLegalAction(current, PASS, chooser)
        continue
      }

      random = picked.random
      current = applyLegalAction(current, picked.action, chooser)
    }
    throw new Error(`エネルギーが ${until} 枚になるまで進まなかった`)
  }

  it('足りていない間は、置く手しか選ばない', () => {
    const state = untilEnergy(0)

    expect(candidatesOf(state)).not.toHaveLength(0)
    expect(candidatesOf(state).every((action) => action.kind === 'エネルギーを置く')).toBe(true)
    // 放棄は合法手のままである。狭めているのは候補だけで、行える手ではない。
    expect(legalActions(state)).toContainEqual(PASS)
  })

  /** 置ける場面が来るたびに置くので、ターンが進めば貯まっていく。 */
  it('置ける場面が来るたびに置く', () => {
    expect(energyOf(untilEnergy(ENERGY_TARGET))).toBe(ENERGY_TARGET)
  })

  /** ここまで貯まれば大抵のカードはレベルを満たせる。以降は貯めることを優先しない。 */
  it('足りていれば、置く以外も選ぶ', () => {
    const state = untilEnergy(ENERGY_TARGET)

    expect(candidatesOf(state)).toContainEqual(PASS)
    expect(candidatesOf(state).some((action) => action.kind === 'エネルギーを置く')).toBe(true)
  })
})

describe('CPU が選択に答える', () => {
  /**
   * 答える時に添える盤面。ランダムな CPU は候補しか参照しないので、どの盤面でもよい。
   */
  const prepared = prepareDuel({ decks: [deckOf('ユニット'), deckOf('ユニット')], seed: 20260905 })
  if (prepared.kind !== '準備完了') throw new Error('デッキが規定を満たしていない')
  const perspective = perspectiveOf(prepared.state, '先攻')

  function answerOf(choice: WireChoice, random: Random): { readonly answer: ChoiceAnswer; readonly random: Random } {
    return randomCpu.answer({ perspective, choice, deck: [] }, random)
  }

  const CHOICE = {
    player: '先攻',
    purpose: '効果の対象',
    mayDecline: false,
    answered: 0,
    mayGoBack: true,
    mayCancel: true,
    candidates: [
      { kind: '見えている', card: 'あ' },
      { kind: '見えている', card: 'い' },
    ],
  } as const

  it('候補の番号で答える', () => {
    const { answer } = answerOf(CHOICE, randomFromSeed(7))

    expect(answer).toBeTypeOf('number')
    expect(answer).toBeGreaterThanOrEqual(0)
    expect(answer).toBeLessThan(CHOICE.candidates.length)
  })

  /**
   * 選ばないことが認められている場面では、それも 1 つの選択肢として引く（`self-play.ts` の
   * `randomChooser` と同じ）。引き方が変わると答えの範囲も変わるので、選ばないが出る
   * シードがあることまで確認する。
   */
  it('選ばないことも選べる場面では、選ばないこともある', () => {
    const declinable = { ...CHOICE, mayDecline: true }
    const answers = Array.from({ length: 30 }, (_, seed) => answerOf(declinable, randomFromSeed(seed)).answer)

    expect(answers).toContain('選ばない')
    expect(answers).toContain(0)
  })

  // ADR-0041。相手の手札を見る確認は候補が「確認した」の 1 つなので、特別扱いなしで答えられる。
  it('相手の手札を見る確認には、確認した（0 番）と答える', () => {
    const confirming = {
      ...CHOICE,
      purpose: '見たカードの確認',
      mayGoBack: false,
      mayCancel: true,
      candidates: [{ kind: '確認' }],
    } as const

    expect(answerOf(confirming, randomFromSeed(7)).answer).toBe(0)
  })

  // ADR-0042。条件に合うカードが無い山札の選択は、候補が 0 枚で、選ばないことだけが答えになる。
  it('山札から選ぶ場面で候補が無ければ、選ばないと答える', () => {
    const noMatch = { ...CHOICE, purpose: '山札から選ぶ', mayDecline: true, mayGoBack: false, mayCancel: true, candidates: [] } as const

    expect(answerOf(noMatch, randomFromSeed(7)).answer).toBe('選ばない')
  })

  it('答えるたびに乱数列が進む', () => {
    const first = answerOf(CHOICE, randomFromSeed(3))
    const second = answerOf(CHOICE, first.random)

    expect(second.random).not.toEqual(first.random)
  })
})

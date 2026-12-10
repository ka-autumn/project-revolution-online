import { describe, expect, it } from 'vitest'
import { indexOfSquare } from '@revolution/engine'
import type { WireChoice, WirePerspective } from '@revolution/engine'
import { initialPhone, reducePhone, settlePhone } from './phone.js'
import type { PhoneAction, PhoneState } from './phone.js'
import { tapOfCard, targetSheetOf } from './phone-target.js'
import { emptyBoard, instance, unitFace } from './test-support.js'

/**
 * スマートフォンで、選ぶのを待たれている間の、押せる表向きのカードを押したあとの動き（ADR-0084、#453）。
 *
 * 押せるカードと答える番号は、届いた候補から作った `choicePicking` だけから取得する（ADR-0010）。
 */

const MIDDLE = indexOfSquare({ row: 1, column: 1 })
const CORNER = indexOfSquare({ row: 0, column: 0 })

/** 真ん中と角のスクエアに相手のユニットが 1 体ずつ。 */
function board(): WirePerspective {
  const base = emptyBoard('先攻')
  const middle = instance('真ん中', '後攻', { card: unitFace('テスト・真ん中') })
  const corner = instance('角', '後攻', { card: unitFace('テスト・角') })

  return { ...base, squares: base.squares.map((each, index) => (index === MIDDLE ? [middle] : index === CORNER ? [corner] : each)) }
}

const choice = (candidates: WireChoice['candidates']): WireChoice => ({
  player: '先攻',
  purpose: '効果の対象',
  mayDecline: false,
  answered: 0,
  mayGoBack: true,
  mayCancel: true,
  candidates,
})

const TARGETS = choice([{ kind: '見えている', card: '角' }, { kind: '見えている', card: '真ん中' }])

describe('押せる表向きのカードを押したあとの動き', () => {
  it('スマートフォンでは、答えずにシートを表示する', () => {
    expect(tapOfCard(true)).toBe('選ぶカードのシートを出す')
  })

  it('PC の並べ方では、今までどおり押したら答える', () => {
    expect(tapOfCard(false)).toBe('答える')
  })
})

describe('「選択する」のシート', () => {
  const open = { card: '真ん中', choice: TARGETS }

  it('押したカードの候補の番号で答える', () => {
    expect(targetSheetOf(open, board(), TARGETS, true, false)).toEqual({ card: '真ん中', answer: 1, sent: false })
  })

  it('送ったかどうかを、そのまま渡す', () => {
    expect(targetSheetOf(open, board(), TARGETS, true, true)?.sent).toBe(true)
  })

  it('繋がりが切れたら表示しない', () => {
    expect(targetSheetOf(open, board(), TARGETS, false, false)).toBeUndefined()
  })

  it('選択が無くなった（答えが受け入れられた）ら表示しない', () => {
    expect(targetSheetOf(open, board(), undefined, true, true)).toBeUndefined()
  })

  it('選択が入れ替わったら、同じカードが候補でも表示しない', () => {
    const next = choice([{ kind: '見えている', card: '真ん中' }])

    expect(targetSheetOf(open, board(), next, true, false)).toBeUndefined()
  })

  it('押したカードが候補でなければ表示しない', () => {
    const onlyCorner = choice([{ kind: '見えている', card: '角' }])

    expect(targetSheetOf({ card: '真ん中', choice: onlyCorner }, board(), onlyCorner, true, false)).toBeUndefined()
  })

  it('開いていなければ表示しない', () => {
    expect(targetSheetOf(undefined, board(), TARGETS, true, false)).toBeUndefined()
  })
})

describe('シートの状態（phone.ts）', () => {
  const opened = (): PhoneState => reducePhone(initialPhone(), { kind: '選ぶカードのシートを開く', card: '真ん中', choice: TARGETS })
  const after = (state: PhoneState, ...actions: PhoneAction[]): PhoneState => actions.reduce(reducePhone, state)

  it('開くと、押したカードと選択を覚え、送っていない状態から始まる', () => {
    expect(opened().targetSheet).toEqual({ card: '真ん中', choice: TARGETS })
    expect(opened().targetSheetSent).toBe(false)
  })

  it('答えを送ったら、閉じるまで送った状態を持つ', () => {
    const sent = after(opened(), { kind: '選ぶカードの答えを送った' })

    expect(sent.targetSheetSent).toBe(true)
    expect(after(sent, { kind: '選ぶカードのシートを閉じる' })).toMatchObject({ targetSheet: undefined, targetSheetSent: false })
  })

  it('送った答えが断られたら、シートを閉じて送った状態も捨てる', () => {
    const refused = after(opened(), { kind: '選ぶカードの答えを送った' }, { kind: '選ぶカードの答えが断られた' })

    expect(refused).toMatchObject({ targetSheet: undefined, targetSheetSent: false })
  })

  it('送っていないシートは、断りでは閉じない（ほかの手の断り）', () => {
    const state = opened()

    expect(reducePhone(state, { kind: '選ぶカードの答えが断られた' })).toBe(state)
  })

  it('対戦画面を離れたら捨てる', () => {
    const sent = after(opened(), { kind: '選ぶカードの答えを送った' })
    const left = settlePhone(sent, { lobby: true, deckList: false, editor: false, duel: false })

    expect(left).toMatchObject({ targetSheet: undefined, targetSheetSent: false })
  })
})

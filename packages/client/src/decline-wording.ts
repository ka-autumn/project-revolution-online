import type { DeclineConsequence } from '@revolution/engine'

/**
 * 選ばない時に失うものがある選択の言い方（ADR-0089）。聞く文と、答えるボタンが、ここから文言を取得する。
 *
 * 結果を書いた文言は、値ごとに丸ごと書く。`satisfies Record<DeclineConsequence, ...>` で、値を追加して行を
 * 書き忘れると、型検査で失敗する（`may-wording.ts` と同じ作り）。
 */
interface DeclineWordingRow {
  /** 聞く文。発生源が分かれば「〈名前〉 の効果で、」に続ける。 */
  readonly ask: string
  /** 聞く文の下の 1 文の述語。「捨てると、〈名前〉」に続ける。 */
  readonly keptNote: string
  /** 「選ばない」のボタン。 */
  readonly declineLabel: string
  /** スマートフォンの、手札を押して開くシートの聞く文。 */
  readonly sheetAsking: string
  /** そのシートの「選択する」のボタン。 */
  readonly sheetChooseLabel: string
}

const DECLINE_WORDING = {
  手札を捨てないなら自身を捨札に置く: {
    ask: '捨てる手札を 1 枚選んでください',
    keptNote: 'はスクエアに残ります',
    declineLabel: '捨てない（捨札に置かれる）',
    sheetAsking: 'このカードを捨てますか',
    sheetChooseLabel: '捨てる（スクエアに残る）',
  },
} as const satisfies Record<DeclineConsequence, DeclineWordingRow>

/** 画面に表示する文言。 */
export interface DeclineWording {
  readonly asking: string
  /** 聞く文の下の 1 文。発生源の名前が取得できなければ `undefined`。 */
  readonly note: string | undefined
  readonly declineLabel: string
  readonly sheetAsking: string
  readonly sheetChooseLabel: string
}

/**
 * この画面が知っている値か。知らない値（新しいサーバが追加した値。ADR-0038）は、値が無い時と同じに表示する。
 */
function isKnownDeclineConsequence(consequence: string | undefined): consequence is DeclineConsequence {
  return consequence !== undefined && Object.hasOwn(DECLINE_WORDING, consequence)
}

/**
 * 値の文言を、発生源の名前を入れて組み立てる。値が無い時と、知らない値の時は `undefined`。
 *
 * 発生源の名前が取得できなければ、名前を作り出さず（#95）、発生源を言わない聞く文にして、下の 1 文は省く。
 */
export function declineWordingOf(consequence: string | undefined, source: string | undefined): DeclineWording | undefined {
  if (!isKnownDeclineConsequence(consequence)) return undefined

  const { ask, keptNote, declineLabel, sheetAsking, sheetChooseLabel } = DECLINE_WORDING[consequence]
  return {
    asking: source === undefined ? ask : `${source} の効果で、${ask}`,
    note: source === undefined ? undefined : `捨てると、${source}${keptNote}`,
    declineLabel,
    sheetAsking,
    sheetChooseLabel,
  }
}

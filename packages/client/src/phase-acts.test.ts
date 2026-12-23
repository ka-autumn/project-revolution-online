import type { Player, WireDuelEvent, WirePerspective } from '@revolution/engine'
import { describe, expect, it } from 'vitest'

import { arrivalOf, cardFlipped, cardRevealed, decided, facedown, judgmentEnded, judgmentStarted, smashed, withEvents } from './act-test-support.js'
import type { FlippedLog } from './act-test-support.js'
import { NO_TIMELINE, animationAt, receiveBoards, skipAnimations } from './animation-clock.js'
import type { AnimationTimeline, BoardArrival } from './animation-clock.js'
import { emptyBoard, instance, strategyFace } from './test-support.js'
import { logLines } from './view-model.js'

/*
 * スマッシュとスマッシュ判定の、場面の割り方と時刻（ADR-0080・ADR-0081）。時刻はミリ秒で、対戦画面の仕様書の
 * 「プレイヤーへのダメージ」と「スマッシュ判定」のとおり。
 */

const UNIT = { ...instance('ユニット', '先攻'), trackingId: 11 }

/** 自分（先攻）のユニットが中央にいて、両者の山札が 30 枚の盤面。 */
function duel(damage: Partial<Record<Player, number>> = {}, unit = UNIT): WirePerspective {
  const board = emptyBoard('先攻')
  const deck = (first: number) => Array.from({ length: 30 }, (_, at) => facedown(first + at))
  return {
    ...board,
    squares: board.squares.map((cards, at) => (at === 4 ? [unit] : cards)),
    zones: { 先攻: { ...board.zones.先攻, 山札: deck(1000) }, 後攻: { ...board.zones.後攻, 山札: deck(2000) } },
    damage: { 先攻: 0, 後攻: 0, ...damage },
  }
}

/** `before` を表示し終えた並びに、メッセージを時刻 0 から `gap` ミリ秒おきに届ける。 */
function playing(before: WirePerspective, arrivals: readonly BoardArrival[], gap = 0): AnimationTimeline {
  const shown = receiveBoards(NO_TIMELINE, { perspective: before, animateFrom: before.log.length }, -1)
  return arrivals.reduce((timeline, arrival, at) => receiveBoards(timeline, arrival, at * gap), shown)
}

const headings = (timeline: AnimationTimeline, now: number): readonly string[] =>
  animationAt(timeline, now)
    .headings.filter(({ pending }) => !pending)
    .map(({ text }) => text)
const actAt = (timeline: AnimationTimeline, now: number): string | undefined => animationAt(timeline, now).act?.act.kind

/** `player` の判定で `round` 枚目にめくるカードの、追跡の識別子。プレイヤーごとに別の値にする（ADR-0079）。 */
const trackingOf = (player: Player, round: number): number => (player === '先攻' ? 100 : 200) + round

/** `player` の判定を、開始から終了まで進めた盤面。1 枚ずつ、めくった盤面と裏返した盤面が並ぶ。 */
function judgmentOf(before: WirePerspective, player: Player): readonly WirePerspective[] {
  const boards = [judgmentStarted(before, player)]
  const { repeats } = boards[0]!.smashJudgments.at(-1)!
  for (let round = 1; round <= repeats; round++) {
    boards.push(cardRevealed(boards.at(-1)!, instance(`${player}のめくった${round}`, player), trackingOf(player, round)))
    boards.push(cardFlipped(boards.at(-1)!))
  }
  return [...boards, judgmentEnded(boards.at(-1)!)]
}

/** 優先権の放棄ごとに、1 段階ずつ別のメッセージで届く形にする。 */
const oneByOne = (before: WirePerspective, boards: readonly WirePerspective[]): readonly BoardArrival[] =>
  boards.map((board, at) => arrivalOf(boards[at - 1] ?? before, board))

describe('スマッシュ判定の場面の並び', () => {
  for (const player of ['先攻', '後攻'] as const) {
    for (const repeats of [1, 3]) {
      it(`${player === '先攻' ? '自分' : '相手'}の ${repeats} 枚の判定は、開始 1.5 秒、1 枚ごとに 1.5 秒、終了 1 秒で並ぶ（総合ルール 第3部 第17章 3）`, () => {
        const before = duel({ [player]: repeats * 1000 + 500 })
        const timeline = playing(before, oneByOne(before, judgmentOf(before, player)))

        expect(headings(timeline, 0)).toEqual(['スマッシュ判定 開始'])
        expect(headings(timeline, 499)).toEqual(['スマッシュ判定 開始'])
        expect(headings(timeline, 500)).toEqual(['スマッシュ判定 開始', `${repeats * 1000} 回復・${repeats} 枚めくる`])
        expect(headings(timeline, 1499)).toHaveLength(2)
        for (let round = 0; round < repeats; round++) {
          const start = 1500 + 1500 * round
          const zone = (now: number) => animationAt(timeline, now).board!.zones[player].スマッシュゾーン
          expect(actAt(timeline, start)).toBe('めくる')
          expect(zone(start)[0]?.kind).toBe('見えている')
          expect(animationAt(timeline, start).actedCards.get(trackingOf(player, round + 1))).toBe('動いている')
          expect(actAt(timeline, start + 1049)).toBe('めくる')
          // 0.15 秒置いて、0.3 秒で裏返す。
          expect(actAt(timeline, start + 1050)).toBe('裏返す')
          expect(animationAt(timeline, start + 1199).actedCards.get(trackingOf(player, round + 1))).toBe('置いた')
          expect(zone(start + 1199)[0]?.kind).toBe('見えている')
          expect(zone(start + 1200)[0]?.kind).toBe('見えていない')
          expect(animationAt(timeline, start + 1499).actedCards.get(trackingOf(player, round + 1))).toBe('動いている')
        }
        const end = 1500 + 1500 * repeats
        expect(headings(timeline, end)).toEqual(['スマッシュ判定 終了'])
        expect(animationAt(timeline, end).act?.act).toEqual({ kind: '判定の終了', player, repeats })
        expect(animationAt(timeline, end).actedCards.size).toBe(0)
        expect(animationAt(timeline, end + 999).caughtUp).toBe(false)
        expect(animationAt(timeline, end + 1000)).toMatchObject({ caughtUp: true, headings: [], act: undefined })
      })
    }
  }

  it('0.5 秒から、枠を緑に光らせて 0.6 秒で回復を数える。それまでは、判定の前の盤面を表示する（総合ルール 第3部 第18章 1）', () => {
    const before = duel({ 先攻: 2500 })
    const timeline = playing(before, [arrivalOf(before, judgmentStarted(before, '先攻'))])

    expect(animationAt(timeline, 499)).toMatchObject({ arrivedBoard: before, board: { damage: { 先攻: 2500 } } })
    expect(animationAt(timeline, 499).playerEffects.size).toBe(0)
    expect(animationAt(timeline, 500).board?.damage.先攻).toBe(500)
    expect(animationAt(timeline, 500).playerEffects.get('先攻')).toEqual({ glow: '回復', number: '数えている' })
    expect(animationAt(timeline, 1100).playerEffects.get('先攻')).toEqual({ glow: '回復', number: undefined })
  })

  it('めくった後に優先権が来たら、ゾーンに置いた所で追いつき、続きが届いたら 0.15 秒置いて裏返す（総合ルール 第3部 第19章 1）', () => {
    const before = judgmentStarted(duel({ 先攻: 1000 }), '先攻')
    const revealed = cardRevealed(before, instance('めくった', '先攻'), 101)
    const waiting = playing(before, [arrivalOf(before, revealed)])

    expect(animationAt(waiting, 1049).caughtUp).toBe(false)
    expect(animationAt(waiting, 1050)).toMatchObject({ caughtUp: true, board: revealed, act: undefined })
    expect(animationAt(waiting, 60_000).actedCards).toEqual(new Map([[101, '置いた']]))

    const flipped = receiveBoards(waiting, arrivalOf(revealed, cardFlipped(revealed)), 60_000)
    expect(animationAt(flipped, 60_149).actedCards).toEqual(new Map([[101, '置いた']]))
    expect(animationAt(flipped, 60_150).actedCards).toEqual(new Map([[101, '動いている']]))
    expect(animationAt(flipped, 60_450)).toMatchObject({ caughtUp: true, act: undefined })
    expect(animationAt(flipped, 60_450).actedCards.size).toBe(0)
  })

  it('めくっている途中に次の盤面が届いても、動き直さず、置いた後に続けて裏返す（総合ルール 第3部 第20章 1）', () => {
    const before = judgmentStarted(duel({ 先攻: 1000 }), '先攻')
    const revealed = cardRevealed(before, instance('めくった', '先攻'), 101)
    const timeline = playing(before, [arrivalOf(before, revealed), arrivalOf(revealed, cardFlipped(revealed))], 400)

    expect(animationAt(timeline, 400).act).toMatchObject({ act: { kind: 'めくる' }, startedAt: 0 })
    expect(animationAt(timeline, 1050).act).toMatchObject({ act: { kind: '裏返す' }, startedAt: 1050 })
  })
})

describe('スマッシュ（総合ルール 第3部 第9章 1）', () => {
  const before = duel({ 後攻: 300 })
  const after = smashed(before, 'ユニット', 500)
  const timeline = playing(before, [arrivalOf(before, after)])

  it('ぶつかる 0.45 秒までは前の盤面で、枠も光らせない。ぶつかってから、枠を赤く光らせる', () => {
    expect(animationAt(timeline, 449).arrivedBoard).toBe(before)
    expect(animationAt(timeline, 449).playerEffects.get('後攻')).toEqual({ glow: undefined, number: '隠す' })
    expect(animationAt(timeline, 450).arrivedBoard).toBe(after)
    expect(animationAt(timeline, 450).playerEffects.get('後攻')?.glow).toBe('ダメージ')
  })

  it('ユニットは、戻り終える 0.85 秒までリリースの向きで隠し、そこから 0.4 秒で回す', () => {
    const shown = (now: number) => {
      const { board, actedCards, rotations } = animationAt(timeline, now)
      return { orientation: board?.squares[4]?.[0]?.orientation, acted: actedCards.get(11), turning: rotations.has(11) }
    }

    expect(shown(0)).toEqual({ orientation: 'リリース', acted: '動いている', turning: false })
    expect(shown(849)).toEqual({ orientation: 'リリース', acted: '動いている', turning: false })
    expect(shown(850)).toEqual({ orientation: 'フリーズ', acted: undefined, turning: true })
    expect(shown(1250)).toEqual({ orientation: 'フリーズ', acted: undefined, turning: false })
  })

  it('合計が 1000 未満なら、数値が元の大きさに戻り終えた 1.98 秒に追いつく', () => {
    expect(animationAt(timeline, 1979)).toMatchObject({ caughtUp: false, board: { damage: { 後攻: 300 } } })
    expect(animationAt(timeline, 1980)).toMatchObject({ caughtUp: true, board: { damage: { 後攻: 800 } }, act: undefined })
    expect(animationAt(timeline, 1980).playerEffects.size).toBe(0)
  })

  it('合計が 1000 以上なら、数え終わってから判定の開始の帯を表示する（総合ルール 第4部 第14章 4-12）', () => {
    const damaged = smashed(before, 'ユニット', 1000)
    const judging = playing(before, [arrivalOf(before, damaged, judgmentStarted(damaged, '後攻'))])

    expect(headings(judging, 1979)).toEqual([])
    expect(headings(judging, 1980)).toEqual(['スマッシュ判定 開始'])
    expect(animationAt(judging, 1980 + 499).board?.damage.後攻).toBe(1300)
    expect(animationAt(judging, 1980 + 500).board?.damage.後攻).toBe(300)
  })

  it('ダメージが 0 なら、枠も数値も変化させず、フリーズの向きに回り終えた 1.25 秒に追いつく', () => {
    const none = playing(before, [arrivalOf(before, smashed(before, 'ユニット', 0))])

    expect([0, 450, 900].map((now) => animationAt(none, now).playerEffects.size)).toEqual([0, 0, 0])
    expect(animationAt(none, 849).actedCards.get(11)).toBe('動いている')
    expect(animationAt(none, 1249)).toMatchObject({ caughtUp: false })
    expect(animationAt(none, 1250)).toMatchObject({ caughtUp: true })
  })

  it('動きを減らす設定では、ユニットを隠さず、始めから枠を光らせて新しい値を表示する。長さは変更しない', () => {
    const reduced = (now: number) => animationAt(timeline, now, { reducedMotion: true })

    expect(reduced(0).board?.damage.後攻).toBe(800)
    expect(reduced(0).board?.squares[4]?.[0]?.orientation).toBe('フリーズ')
    expect(reduced(0).actedCards.size).toBe(0)
    expect(reduced(0).playerEffects.get('後攻')).toEqual({ glow: 'ダメージ', number: undefined })
    expect([reduced(1979).caughtUp, reduced(1980).caughtUp]).toEqual([false, true])
  })
})

/** 支配者が先攻の、解決 1 つ分のログ。 */
const resolved = (via: '希望' | 'プレイ', ...instructions: readonly Extract<WireDuelEvent, { kind: '命令を実行した' }>['instruction'][]): readonly WireDuelEvent[] => [
  { kind: '能力を解決した', controller: '先攻', via, source: undefined },
  ...instructions.map((instruction) => ({ kind: '命令を実行した', controller: '先攻', instruction }) as const),
]

describe('「希望」の解決（総合ルール 第3部 第19章 1）', () => {
  const before = judgmentStarted(duel({ 先攻: 1000 }), '先攻')
  const revealed = cardRevealed(before, { ...instance('めくった', '先攻'), card: strategyFace('テスト・めくった') }, 101)

  it('解決される時は、表向きのまま置いた後に、効果の帯と結果の帯を見せてから裏返す', () => {
    const first = withEvents(revealed, ...resolved('希望', { kind: 'プレイヤーにダメージを与える', player: '後攻', amount: 100 }))
    const hoped = withEvents(first, { kind: '命令を実行した', controller: '先攻', instruction: { kind: 'プレイヤーにダメージを与える', player: '後攻', amount: 200 } })
    const timeline = playing(before, [arrivalOf(before, revealed, first, hoped), arrivalOf(hoped, cardFlipped(hoped))])
    const bands = (now: number) => animationAt(timeline, now).bands.map(({ band }) => band.text)

    expect(bands(1049)).toEqual([])
    expect(bands(1050)).toEqual(['希望！'])
    expect(animationAt(timeline, 1050).actedCards).toEqual(new Map([[101, '置いた']]))
    // 効果のダメージは 1.5 秒ずつ。最後の帯が 0.25 秒で消えてから裏返す。
    expect(bands(2050)).toEqual(['希望！', '相手に100ダメージ'])
    expect(bands(3550)).toEqual(['相手に100ダメージ', '相手に200ダメージ'])
    expect(animationAt(timeline, 5299).actedCards).toEqual(new Map([[101, '置いた']]))
    expect(actAt(timeline, 5299)).toBeUndefined()
    expect(actAt(timeline, 5300)).toBe('裏返す')
    expect(animationAt(timeline, 5300).cutIns).toEqual([])
  })

  it('選択が要る時は、効果の帯の後に追いつき、選んだ後の盤面が届いてから、残りの結果の帯を見せて裏返す', () => {
    const choosing = withEvents(revealed, ...resolved('希望'))
    const waiting = playing(before, [arrivalOf(before, revealed, choosing)])
    expect(animationAt(waiting, 1050).bands.map(({ band }) => band.text)).toEqual(['希望！'])
    expect(animationAt(waiting, 2300)).toMatchObject({ caughtUp: true, bands: [] })

    const chosen = withEvents(choosing, { kind: '命令を実行した', controller: '先攻', instruction: { kind: '破壊する', card: undefined } })
    const answered = receiveBoards(waiting, arrivalOf(choosing, chosen), 9000)
    expect(animationAt(answered, 9000).actedCards).toEqual(new Map([[101, '置いた']]))
    // 続きの帯は、選択を待った後なので、押し上げずにその場で入る。
    expect(animationAt(answered, 9000).bands).toMatchObject([{ band: { text: '破壊した', heading: false }, pushesIn: false }])
    const flipping = receiveBoards(answered, arrivalOf(chosen, cardFlipped(chosen)), 9500)
    expect(actAt(flipping, 10149)).toBeUndefined()
    expect(actAt(flipping, 10150)).toBe('裏返す')
  })

  it('判定の途中で相手の判定が始まったら、相手の判定を終了まで見せてから、元の判定の続きへ戻る（総合ルール 第3部 第17章 2-2）', () => {
    const hoped = { ...withEvents(revealed, ...resolved('希望', { kind: 'プレイヤーにダメージを与える', player: '後攻', amount: 1000 })), damage: { 先攻: 0, 後攻: 1000 } }
    const inner = judgmentOf(hoped, '後攻')
    const resumed = inner.at(-1)!
    const timeline = playing(before, [
      arrivalOf(before, revealed, hoped, inner[0]!),
      ...oneByOne(inner[0]!, inner.slice(1)),
      ...oneByOne(resumed, [cardFlipped(resumed), judgmentEnded(cardFlipped(resumed))]),
    ])

    // 効果の帯の間は効果の前の値で、効果のダメージを数え終えてから増え、相手の判定の開始の 0.5 秒から減る。
    expect(animationAt(timeline, 1050)).toMatchObject({ board: { damage: { 後攻: 0 } } })
    expect(animationAt(timeline, 3550)).toMatchObject({ board: { damage: { 後攻: 1000 } } })
    expect(headings(timeline, 3800)).toEqual(['スマッシュ判定 開始'])
    expect(animationAt(timeline, 3800).board?.smashJudgments).toHaveLength(1)
    expect(animationAt(timeline, 4300)).toMatchObject({ board: { damage: { 後攻: 0 } } })
    // 相手のカードが動いている間も、元の判定でめくったカードは置いたまま。裏返す所も同じ。
    const both = new Map([[101, '置いた'], [201, '動いている']])
    expect(actAt(timeline, 5300)).toBe('めくる')
    expect(animationAt(timeline, 5300).actedCards).toEqual(both)
    expect(actAt(timeline, 6500)).toBe('裏返す')
    expect(animationAt(timeline, 6500).actedCards).toEqual(both)
    expect(animationAt(timeline, 6800).act?.act).toEqual({ kind: '判定の終了', player: '後攻', repeats: 1 })
    expect(animationAt(timeline, 6800).actedCards).toEqual(new Map([[101, '置いた']]))
    expect(animationAt(timeline, 7800).act?.act).toMatchObject({ kind: '裏返す', player: '先攻' })
    expect(animationAt(timeline, 8250).act?.act).toEqual({ kind: '判定の終了', player: '先攻', repeats: 1 })
    expect([3800, 5300, 6800, 7800, 8250, 9250].filter((now) => headings(timeline, now).includes('スマッシュ判定 開始'))).toEqual([3800])
  })
})

describe('決着（総合ルール 第3部 第3章 1）', () => {
  it('7 枚目のスマッシュで決着する時は、裏返り終えてから決着した盤面に切り替える。判定の終了の帯は表示しない', () => {
    const revealed = cardRevealed(judgmentStarted(duel({ 先攻: 2000 }), '先攻'), instance('めくった', '先攻'), 101)
    const flipped = cardFlipped(revealed)
    const timeline = playing(revealed, [arrivalOf(revealed, flipped, decided(flipped, '先攻'))])

    expect([0, 150, 449].map((now) => animationAt(timeline, now).board?.result)).toEqual([undefined, undefined, undefined])
    expect(animationAt(timeline, 450)).toMatchObject({ caughtUp: true, headings: [], board: { result: { kind: '勝利', winner: '後攻' } } })
  })

  /**
   * 裏返した行（#467）は、新しいサーバだけが送る。サーバと画面は別々にデプロイされるので、新旧のどの組み合わせでも
   * 例外にせず、裏返す演出が終わる時刻（0.45 秒）は同じにする。
   *
   * 盤面が裏向きに変化する時刻は、組み合わせで異なる。新しい画面は、裏返した行を「裏返す」の範囲に含め、裏返した後の
   * 途中の盤面を選ぶので、0.15 秒で裏向きになる（古いサーバの形式でも同じ）。古い画面は、裏返した行を知らない種類として
   * 後ろの範囲に置くので、決着の有無によらず、「裏返す」の範囲の盤面が前の盤面になり、演出が終わる 0.45 秒まで
   * 表向きの盤面のままになる。通常の演出では、重ねたカード（`act-motion.ts` の `paintFlip`）が 0.3 秒から裏面を描画する
   * ので見た目の違いは小さいが、動きを減らす設定ではカードを重ねないので、0.45 秒まで表向きに見える。
   */
  describe('裏返した行の、新旧のサーバと画面の組み合わせ', () => {
    /**
     * 裏返した盤面が届いた並び。`decides` なら、裏向きのスマッシュ 6 枚から始め、7 枚目を裏返して決着した盤面も
     * 同じメッセージで届く（総合ルール 第3部 第3章 1）。
     */
    function flippedOnto(shape: FlippedLog, decides: boolean): AnimationTimeline {
      const base = duel({ 先攻: 2000 })
      const smashes = decides ? Array.from({ length: 6 }, (_, at) => facedown(3000 + at)) : []
      const before = { ...base, zones: { ...base.zones, 先攻: { ...base.zones.先攻, スマッシュゾーン: smashes } } }
      const revealed = cardRevealed(judgmentStarted(before, '先攻'), instance('めくった', '先攻'), 101)
      const flipped = cardFlipped(revealed, shape)
      return playing(revealed, [decides ? arrivalOf(revealed, flipped, decided(flipped, '先攻')) : arrivalOf(revealed, flipped)])
    }
    /** その時刻に表示している盤面の、裏返すカード（スマッシュゾーンの 1 番上）が見えているか。描画ではなく盤面の状態。 */
    const boardFaceAt = (timeline: AnimationTimeline, now: number) => animationAt(timeline, now).board?.zones.先攻.スマッシュゾーン[0]?.kind
    const newestLineAt = (timeline: AnimationTimeline, now: number) => logLines(animationAt(timeline, now).board!)[0]?.text

    for (const decides of [false, true]) {
      const ending = decides ? '7 枚目を裏返して決着する時' : '決着しない時'

      for (const shape of ['新しいサーバ', '古いサーバ'] as const) {
        it(`新しい画面に${shape}の形式で届くと、${ending}、盤面は 0.15 秒で裏向きになり、演出は 0.45 秒で終わる（総合ルール 第3部 第20章 1）`, () => {
          const timeline = flippedOnto(shape, decides)

          expect(actAt(timeline, 0)).toBe('裏返す')
          expect(boardFaceAt(timeline, 149)).toBe('見えている')
          expect(boardFaceAt(timeline, 150)).toBe('見えていない')
          expect(animationAt(timeline, 449)).toMatchObject({ act: { act: { kind: '裏返す' } }, board: { result: undefined } })
          expect(animationAt(timeline, 450)).toMatchObject({ caughtUp: true, act: undefined })
          expect(animationAt(timeline, 450).board?.result?.kind).toBe(decides ? '勝利' : undefined)
        })
      }

      it(`古い画面が新しいサーバから受け取ると、${ending}、例外にせず、盤面は演出が終わる 0.45 秒まで表向きのままになる`, () => {
        const timeline = flippedOnto('知らない種類', decides)

        expect(actAt(timeline, 0)).toBe('裏返す')
        expect(boardFaceAt(timeline, 150)).toBe('見えている')
        expect(animationAt(timeline, 449)).toMatchObject({ act: { act: { kind: '裏返す' } }, board: { result: undefined } })
        expect(boardFaceAt(timeline, 449)).toBe('見えている')
        expect(animationAt(timeline, 450)).toMatchObject({ caughtUp: true, act: undefined })
        expect(boardFaceAt(timeline, 450)).toBe('見えていない')
        expect(animationAt(timeline, 450).board?.result?.kind).toBe(decides ? '勝利' : undefined)
        expect(newestLineAt(timeline, 450)).toBe(decides ? '決着：敗北（自分のスマッシュが7枚以上になった）' : '（表示できないログ）')
      })
    }

    // 操作ログは表示している盤面から作成するので、盤面が裏向きになった時に、裏返した行も出力される。決着した盤面に
    // 切り替わるより前に、7 枚目になったことが読める。
    it('新しいサーバの形式では、7 枚目を裏返した行が、決着より先に、盤面が裏向きになった時に操作ログに出力される', () => {
      const timeline = flippedOnto('新しいサーバ', true)

      expect(newestLineAt(timeline, 149)).toBe('テスト・めくったを希望ステップでめくった')
      expect(newestLineAt(timeline, 150)).toBe('テスト・めくったを裏返した。スマッシュが7になった')
      expect(newestLineAt(timeline, 449)).toBe('テスト・めくったを裏返した。スマッシュが7になった')
      expect(newestLineAt(timeline, 450)).toBe('決着：敗北（自分のスマッシュが7枚以上になった）')
    })

    /**
     * スマッシュの数は、裏返した後の裏向きのカードだけである。判定の途中で同じプレイヤーの判定が始まると、待機中の判定が
     * 表向きに置いたカードもスマッシュゾーンにあるが、まだスマッシュではない（総合ルール 第2部 第21章 7-2・第3部 第17章 2-2）。
     */
    it('待機中の判定が表向きに置いたカードは、裏返した後の数に含めない', () => {
      const outer = cardRevealed(judgmentStarted(duel({ 先攻: 1000 }), '先攻'), instance('元の判定', '先攻'), 101)
      const inner = cardRevealed(judgmentStarted({ ...outer, damage: { ...outer.damage, 先攻: 1000 } }, '先攻'), instance('後の判定', '先攻'), 102)
      const innerFlipped = cardFlipped(inner)
      const outerFlipped = cardFlipped(judgmentEnded(innerFlipped))

      expect(logLines(innerFlipped)[0]?.text).toBe('テスト・後の判定を裏返した。スマッシュが1になった')
      expect(logLines(outerFlipped)[0]?.text).toBe('テスト・元の判定を裏返した。スマッシュが2になった')
    })
  })

  it('「希望」の効果で決着する時は、置いてから効果の帯と結果の帯を見せ終えて、決着した盤面に切り替える', () => {
    const before = judgmentStarted(duel({ 先攻: 1000 }), '先攻')
    const revealed = cardRevealed(before, instance('めくった', '先攻'), 101)
    const hoped = withEvents(revealed, ...resolved('希望', { kind: 'プレイヤーにダメージを与える', player: '後攻', amount: 100 }))
    const timeline = playing(before, [arrivalOf(before, revealed, hoped, decided(hoped, '先攻'))])

    expect([0, 1050, 3799].map((now) => animationAt(timeline, now).board?.result)).toEqual([undefined, undefined, undefined])
    expect(animationAt(timeline, 1050).bands).toHaveLength(1)
    expect(animationAt(timeline, 3800)).toMatchObject({ caughtUp: true, board: { result: { winner: '後攻' } } })
  })

  it('効果の後の決着は、効果の帯と結果の帯を見せ終えてから表示する', () => {
    const before = duel()
    const played = withEvents(before, ...resolved('プレイ', { kind: 'プレイヤーにダメージを与える', player: '後攻', amount: 100 }))
    const timeline = playing(before, [arrivalOf(before, played, decided(played, '後攻'))])

    expect(animationAt(timeline, 0).bands).toHaveLength(1)
    expect(animationAt(timeline, 2749).board?.result).toBeUndefined()
    expect(animationAt(timeline, 2750).board?.result).toBeDefined()
  })
})

describe('動きを付けない途中の盤面', () => {
  const before = duel({ 先攻: 500 })
  const lines = Array.from({ length: 4 }, (_, at) => ({ kind: 'プレイヤーにダメージを与える', player: '先攻', amount: 100 + at }) as const)

  it('途中の盤面が省略された盤面（古いサーバ）の効果は、これまでどおり、見出しと本文のカットインを 2 秒表示する', () => {
    const boards = lines.map((_, at) => ({ ...withEvents(before, ...resolved('プレイ', ...lines.slice(0, at + 1))), damage: { 先攻: 600 + at, 後攻: 0 } }))
    const timeline = playing(before, [{ ...arrivalOf(before, ...boards), eventBreaks: undefined }])

    expect(animationAt(timeline, 0).cutIns.map(({ view }) => view.lines)).toEqual([lines.map(({ amount }) => `自分に${amount}ダメージ`)])
    expect(animationAt(timeline, 0)).toMatchObject({ board: boards.at(-1), bands: [] })
    expect(animationAt(timeline, 1999).cutIns).toHaveLength(1)
    expect(animationAt(timeline, 2000)).toMatchObject({ caughtUp: true, cutIns: [] })
  })

  it('効果のダメージで判定が始まる時は、数え終わってから判定の開始の帯を表示する（総合ルール 第4部 第14章 4-12）', () => {
    const played = { ...withEvents(before, ...resolved('プレイ', { ...lines[0]!, amount: 1000 })), damage: { 先攻: 1500, 後攻: 0 } }
    const timeline = playing(before, [arrivalOf(before, played, judgmentStarted(played, '先攻'))])

    // 効果の帯の間は効果の前の値。結果の帯の間も、拡大した数値を数え終えて元の大きさに戻るまで、前の値のまま隠す。
    expect(animationAt(timeline, 0)).toMatchObject({ board: { damage: { 先攻: 500 } }, act: { act: { kind: '効果の帯' } } })
    expect(animationAt(timeline, 2499)).toMatchObject({ board: { damage: { 先攻: 500 } }, playerEffects: new Map([['先攻', { glow: 'ダメージ', number: '隠す' }]]) })
    expect(animationAt(timeline, 2500).board?.damage.先攻).toBe(1500)
    expect(headings(timeline, 2749)).toEqual([])
    expect(headings(timeline, 2750)).toEqual(['スマッシュ判定 開始'])
    expect(animationAt(timeline, 3250).board?.damage.先攻).toBe(500)
  })

  it('途中の盤面が省略された盤面（古いサーバ）は、判定も場面に分けず、届いた時に最後の盤面を表示する', () => {
    const boards = judgmentOf(before.damage.先攻 === 500 ? duel({ 先攻: 1500 }) : before, '先攻')
    const { eventBreaks: _eventBreaks, ...old } = arrivalOf(before, ...boards)
    const timeline = playing(before, [old])

    expect(animationAt(timeline, 0)).toMatchObject({ caughtUp: true, board: boards.at(-1), act: undefined, headings: [], cutIns: [] })
  })
})

describe('演出を打ち切る時（ADR-0083）', () => {
  const before = duel({ 後攻: 500 })
  const damaged = smashed(before, 'ユニット', 1000)
  const started = judgmentStarted(damaged, '後攻')
  const revealed = cardRevealed(started, instance('めくった', '後攻'), 101)
  const flipped = cardFlipped(revealed)
  const timeline = playing(before, [arrivalOf(before, damaged, started), arrivalOf(started, revealed), arrivalOf(revealed, flipped)])

  it.each([
    ['ぶつかる前', 100],
    ['数えている間', 1200],
    ['回復している間', 2600],
    ['めくっている間', 3600],
    ['裏返している間', 4700],
  ])('%s に飛ばすと、動きかけの状態を何も残さず、最後の盤面を表示する', (_, now) => {
    expect(animationAt(timeline, now).act).toBeDefined()
    const skipped = animationAt(skipAnimations(timeline, now), now)

    expect(skipped).toMatchObject({ board: flipped, caughtUp: true, act: undefined, headings: [], nextChangeAt: undefined })
    expect([skipped.actedCards.size, skipped.playerEffects.size, skipped.rotations.size]).toEqual([0, 0, 0])
  })

  it('めくる演出を見せていない盤面でも、表向きに置いてあるカードは「置いた」になる。めくる演出は再生しない（総合ルール 第3部 第19章 1）', () => {
    const rejoined = receiveBoards(NO_TIMELINE, { perspective: revealed, eventBreaks: [], animateFrom: revealed.log.length }, 0)
    const { eventBreaks: _eventBreaks, ...old } = arrivalOf(started, revealed)

    for (const shown of [rejoined, playing(started, [old])]) {
      expect(animationAt(shown, 0)).toMatchObject({ caughtUp: true, act: undefined, actedCards: new Map([[101, '置いた']]) })
    }
  })

  it('ログの先頭が欠けていても、終わる判定のめくる枚数を、直前の盤面から取得する（総合ルール 第3部 第17章 3）', () => {
    const last = cardFlipped(cardRevealed(judgmentStarted(duel({ 先攻: 3000 }), '先攻'), instance('めくった', '先攻'), 101))
    const ending = { ...last, log: [] }
    const ended = playing(ending, [arrivalOf(ending, judgmentEnded(ending))])

    expect(animationAt(ended, 0).act?.act).toEqual({ kind: '判定の終了', player: '先攻', repeats: 3 })
  })

  it('めくったカードが最後の盤面でも表向きなら、飛ばした後も置いたままにする', () => {
    const revealing = playing(started, [arrivalOf(started, revealed)])

    expect(animationAt(skipAnimations(revealing, 300), 300)).toMatchObject({ caughtUp: true, actedCards: new Map([[101, '置いた']]) })
  })

  it('巻き戻した盤面が届いたら、すぐにその盤面を表示する', () => {
    const rewound = animationAt(receiveBoards(timeline, { ...arrivalOf(before, before) }, 1000), 1000)

    expect(rewound).toMatchObject({ board: before, caughtUp: true, act: undefined })
    expect([rewound.actedCards.size, rewound.playerEffects.size, rewound.rotations.size]).toEqual([0, 0, 0])
  })
})

describe('操作ログ', () => {
  it('まだ見せていないできごとの行を、先に表示しない', () => {
    const before = duel({ 後攻: 500 })
    const damaged = smashed(before, 'ユニット', 1000)
    const started = judgmentStarted(damaged, '後攻')
    const timeline = playing(before, [arrivalOf(before, damaged, started)])
    const lines = (now: number) => logLines(animationAt(timeline, now).board!).length

    expect(lines(449)).toBe(0)
    expect(lines(450)).toBe(logLines(damaged).length)
    expect(lines(1980 + 499)).toBe(logLines(damaged).length)
    expect(lines(1980 + 500)).toBe(logLines(started).length)
  })
})

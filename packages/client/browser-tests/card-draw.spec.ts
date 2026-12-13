import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { WireDuelResult, WireLoggedEvent, WirePerspective, WireVisibleCard } from '@revolution/engine'
import { openDuel, show } from './delivered-board.js'
import { releasePlayers } from './players.js'

/*
 * カードを引いた時の移動と光（ADR-0080、対戦画面の仕様書）。位置・傾き・段の送りは本物の並べ方でしか測れないので、
 * 枚数を決定した盤面を画面に届け、画面の時計を止めて、時刻ごとに測る。
 */

test.afterEach(releasePlayers)

const rivalOf = ({ viewer }: WirePerspective): '先攻' | '後攻' => (viewer === '先攻' ? '後攻' : '先攻')

/** 自分の手札を `own` 枚、相手の手札を `opponent` 枚にし、`events` を積んだ盤面。 */
function withHands(board: WirePerspective, own: number, opponent: number, events: readonly WireLoggedEvent['event'][] = []): WirePerspective {
  const face = board.zones[board.viewer].手札.find((card) => card.kind === '見えている')!
  if (face.kind !== '見えている') throw new Error('自分の手札が見えていません')
  const mine = Array.from({ length: own }, (_, index): WireVisibleCard => ({ kind: '見えている', instance: { ...face.instance, id: `手札の見本${index}` } }))
  const theirs = Array.from({ length: opponent }, (_, index): WireVisibleCard => ({ kind: '見えていない', orientation: 'リリース', trackingId: 30_000 + index }))
  const rival = rivalOf(board)
  const zones = {
    ...board.zones,
    [board.viewer]: { ...board.zones[board.viewer], 手札: mine, プランゾーン: [] },
    [rival]: { ...board.zones[rival], 手札: theirs, プランゾーン: [] },
  }
  return { ...board, zones, log: [...board.log, ...events.map((event) => ({ during: [], event }))] }
}

/** ドローフェイズに 1 枚引いたログ。`card` は、自分の手札の何枚目を引いたか。 */
function drawPhase(board: WirePerspective, player: '先攻' | '後攻', card: number | undefined): readonly WireLoggedEvent['event'][] {
  const turn = board.turn.number
  return [
    { kind: '進行が変わった', from: { turn, active: player, phase: 'リリースフェイズ' }, to: { turn, active: player, phase: 'ドローフェイズ' } },
    { kind: 'カードを引いた', player, card: card === undefined ? undefined : `手札の見本${card}` },
  ]
}

/** 効果で、自分の手札の `from` 枚目から `count` 枚を引いたログ。 */
const drawnByEffect = (board: WirePerspective, from: number, count: number): readonly WireLoggedEvent['event'][] => [
  {
    kind: '命令を実行した',
    controller: board.viewer,
    instruction: { kind: 'カードを引く', player: board.viewer, count, cards: Array.from({ length: count }, (_, index) => `手札の見本${from + index}`) },
  },
]

/** `before` を並べ終えてから画面の時計を止め、`after` を届ける。 */
async function draw(page: Page, before: WirePerspective, after: WirePerspective): Promise<void> {
  await show(page, before)
  await expect(page.locator('.hand--自分 > .card')).toHaveCount(before.zones[before.viewer].手札.length)
  await page.clock.pauseAt(new Date(Date.now() + 5000))
  await show(page, after, before.log.length)
}

/** 手札のカードの中心の位置と傾き（度）。`drop` は、手札の段の上端からの位置。 */
const handOf = (page: Page, whose: '自分' | '相手') =>
  page.locator(`.hand--${whose} > .card`).evaluateAll((cards) =>
    cards.map((card) => {
      const box = card.getBoundingClientRect()
      const matrix = new DOMMatrix(getComputedStyle(card).transform)
      return { x: box.left + box.width / 2, y: box.top + box.height / 2, drop: box.top + box.height / 2 - card.parentElement!.getBoundingClientRect().top, tilt: (Math.atan2(matrix.b, matrix.a) * 180) / Math.PI }
    }),
  )

const centerOf = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((node) => {
    const box = node.getBoundingClientRect()
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  })

const unsettled = '.draw-flights, .card--着く前, .card--引いた, .hand--動いている'

for (const { width, height, own } of [{ width: 1280, height: 900, own: 7 }, { width: 375, height: 740, own: 4 }]) {
  test(`幅 ${width}px で、手札が ${own} 枚から ${own + 1} 枚になる間、ほかの手札は飛ばずに寄り、引いたカードは山札から手札の右端へ着く`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, width, height)
    const before = withHands(board, own, 5)
    await show(page, before)
    await expect(page.locator('.hand--自分 > .card')).toHaveCount(own)
    // 盤面を届けた直後は、手札に `transition` が残っている。並べ終わるまで待つ。
    await page.waitForTimeout(300)
    const start = await handOf(page, '自分')

    await draw(page, before, withHands(board, own + 1, 5, drawPhase(board, board.viewer, own)))
    const deck = await centerOf(page, '.zone--山札[data-region="own"] .pile')
    const left = await centerOf(page, '.draw-flights .card')
    expect(Math.hypot(left.x - deck.x, left.y - deck.y)).toBeLessThan(2)

    const steps = [await handOf(page, '自分')]
    let flight = left
    for (let ms = 0; ms < 496; ms += 16) {
      await page.clock.runFor(16)
      steps.push(await handOf(page, '自分'))
      flight = await centerOf(page, '.draw-flights .card')
    }
    await page.clock.runFor(4)
    await expect(page.locator('.draw-flights')).toHaveCount(0)
    steps.push(await handOf(page, '自分'))

    for (let at = 0; at < own; at += 1) {
      const path = steps.map((step) => step[at]!)
      expect(path[0]!.x).toBeCloseTo(start[at]!.x, 0)
      // スマートフォンの段は、演出の間に操作の帯が低くなると下へ動く。段の中での高さを比べる。
      expect(path[0]!.drop).toBeCloseTo(start[at]!.drop, 0)
      expect(path[0]!.tilt).toBeCloseTo(start[at]!.tilt, 1)
      const whole = Math.abs(path.at(-1)!.x - path[0]!.x)
      // 進み方が一番速い所（動き始め）でも、1 コマ（16 ミリ秒）に進むのは全体の 1 割ほどである。
      for (const [index, each] of path.slice(1).entries()) {
        expect(Math.abs(each.x - path[index]!.x)).toBeLessThanOrEqual(whole * 0.12 + 0.5)
        expect(Math.abs(each.tilt - path[index]!.tilt)).toBeLessThanOrEqual(0.5)
      }
    }
    const landed = steps.at(-1)![own]!
    expect(Math.hypot(flight.x - landed.x, flight.y - landed.y)).toBeLessThan(2)
    await page.clock.runFor(1500)
    await expect(page.locator(unsettled)).toHaveCount(0)
  })

  test(`幅 ${width}px で、相手が引いた 1 枚も、ほかの手札が寄って空けた右端へ、裏向きで着く`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, width, height)
    await draw(page, withHands(board, 3, 5), withHands(board, 3, 6, drawPhase(board, rivalOf(board), undefined)))
    const first = await handOf(page, '相手')
    await page.clock.runFor(490)
    const flight = await centerOf(page, '.draw-flights .card--back')
    await page.clock.runFor(10)
    const last = await handOf(page, '相手')

    expect(last[0]!.x).toBeLessThan(first[0]!.x - 1)
    expect(Math.hypot(flight.x - last[5]!.x, flight.y - last[5]!.y)).toBeLessThan(2)
    await expect(page.locator(unsettled)).toHaveCount(0)
  })
}

for (const { width, height, own } of [{ width: 1280, height: 900, own: 4 }, { width: 375, height: 740, own: 4 }, { width: 375, height: 740, own: 12 }]) {
  test(`幅 ${width}px で、${own} 枚の手札に引いたカードは、並びに入らず、持ち上がった位置へ直接動いて、そこで光る`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, width, height)
    await draw(page, withHands(board, own, 5), withHands(board, own + 1, 5, drawPhase(board, board.viewer, own)))
    await page.clock.runFor(496)
    const flight = (await page.locator('.draw-flights .card').boundingBox())!
    await page.clock.runFor(4)

    // 着いた時も、光りきった時も、光が引き始める時も、同じ位置・同じ大きさのままである。
    for (const ms of [0, 100, 300, 480]) {
      await page.clock.runFor(ms)
      const card = (await page.locator('.card--引いた').boundingBox())!
      for (const side of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(card[side] - flight[side])).toBeLessThan(1)
    }
    expect((await handOf(page, '自分'))[own]!.tilt).toBeCloseTo(0, 1)

    await page.clock.runFor(1200)
    await expect(page.locator(unsettled)).toHaveCount(0)
    expect((await handOf(page, '自分'))[own]!.tilt).toBeGreaterThan(1)
  })
}

test('光っているカードは、手札に乗せた時と同じ高さと大きさになり、2 秒に並びへ戻る', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 900)
  await draw(page, withHands(board, 4, 5), withHands(board, 5, 5, drawPhase(board, board.viewer, 4)))
  await page.clock.runFor(700)

  const drawn = page.locator('.card--引いた')
  const glowing = (await drawn.boundingBox())!
  expect((await handOf(page, '自分'))[4]!.tilt).toBeCloseTo(0, 1)
  await page.clock.runFor(1300)
  await expect(page.locator(unsettled)).toHaveCount(0)

  const last = page.locator('.hand--自分 > .card').last()
  await last.hover()
  await page.waitForTimeout(300)
  const hovered = (await last.boundingBox())!
  expect(glowing.y).toBeCloseTo(hovered.y, 0)
  expect(glowing.height).toBeCloseTo(hovered.height, 0)
})

/** 手札の右端のカードの、塗った値・光の濃さ・段の中での中心の高さ。 */
const rightmost = (page: Page) =>
  page.locator('.hand--自分 > .card').last().evaluate((card) => {
    const value = (name: string) => (card as HTMLElement).style.getPropertyValue(name)
    // 一番外まで広がる白い光（PC は 26px、スマートフォンは 14px でぼかす）の濃さを、表示している影から取り出す。
    const halo = /rgba?\(255, 255, 255(?:, ([\d.]+))?\) 0px 0px (?:26|14)px/.exec(getComputedStyle(card, '::before').boxShadow)
    const box = card.getBoundingClientRect()
    return {
      glow: value('--draw-glow'),
      lift: value('--draw-lift'),
      halo: halo === null ? 0 : Number(halo[1] ?? 1),
      // スマートフォンの段は、演出の間に上下へ動くので、段の上端から測る。
      drop: box.top + box.height / 2 - card.parentElement!.getBoundingClientRect().top,
    }
  })

for (const { width, height } of [{ width: 1280, height: 900 }, { width: 375, height: 740 }]) {
  test(`幅 ${width}px で、引いたカードの光は 0.15 秒で最大になり、1.4 秒から 2 秒をかけて並びへ戻る`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, width, height)
    const after = withHands(board, 5, 5, drawPhase(board, board.viewer, 4))
    await draw(page, withHands(board, 4, 5), after)

    await page.clock.runFor(532)
    const landed = await rightmost(page)
    expect(Number(landed.glow)).toBeGreaterThan(0.1)
    expect(Number(landed.glow)).toBeLessThan(0.7)
    expect(landed.halo).toBeGreaterThan(0.1)
    expect(landed.halo).toBeLessThan(0.7)

    // 0.65 秒
    await page.clock.runFor(118)
    const lit = await rightmost(page)
    expect(Number(lit.glow)).toBeGreaterThan(0.99)
    expect(lit.halo).toBeGreaterThan(0.9)
    expect(Number(lit.lift)).toBe(1)

    // 1.55 秒
    await page.clock.runFor(900)
    const falling = await rightmost(page)
    for (const each of [Number(falling.glow), Number(falling.lift), falling.halo]) {
      expect(each).toBeGreaterThan(0.1)
      expect(each).toBeLessThan(0.9)
    }

    await page.clock.runFor(550)
    await expect(page.locator(unsettled)).toHaveCount(0)
    await page.waitForTimeout(300)
    const settled = await rightmost(page)
    expect([settled.glow, settled.lift, settled.halo]).toEqual(['', '', 0])

    // 演出なしで並べた同じ手札の位置を、並びの位置とする。
    await show(page, withHands(board, 4, 5))
    await show(page, withHands(board, 5, 5))
    await page.waitForTimeout(300)
    const plain = await rightmost(page)
    expect(settled.drop).toBeCloseTo(plain.drop, 0)
    expect(plain.drop - lit.drop).toBeGreaterThan(2)
    expect(falling.drop).toBeGreaterThan(lit.drop + 0.5)
    expect(falling.drop).toBeLessThan(plain.drop - 0.5)
  })
}

test('スマートフォンで 12 枚の左端を表示している時に引くと、0.5 秒までに右端まで送り、光るカードが段の中に収まる', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 375, 740)
  await draw(page, withHands(board, 12, 5), withHands(board, 13, 5, drawPhase(board, board.viewer, 12)))
  const row = page.locator('.hand--自分')
  const scrolled = () => row.evaluate((node) => ({ left: node.scrollLeft, end: node.scrollWidth - node.clientWidth }))
  expect((await scrolled()).left).toBe(0)

  await page.clock.runFor(150)
  const halfway = await scrolled()
  expect(halfway.left).toBeGreaterThan(0)
  expect(halfway.left).toBeLessThan(halfway.end - 1)

  await page.clock.runFor(350)
  const arrived = await scrolled()
  expect(arrived.left).toBeCloseTo(arrived.end, 0)

  await page.clock.runFor(300)
  const card = (await page.locator('.card--引いた').boundingBox())!
  const frame = (await row.boundingBox())!
  expect(card.x).toBeGreaterThanOrEqual(frame.x)
  expect(card.x + card.width).toBeLessThanOrEqual(frame.x + frame.width + 0.5)
  expect(card.y).toBeGreaterThanOrEqual(frame.y)

  // 光り終わって傾いた後も、右端のカードの全体が見える。
  await page.clock.runFor(1300)
  await expect(page.locator(unsettled)).toHaveCount(0)
  const settled = await scrolled()
  expect(settled.left).toBeCloseTo(settled.end, 0)
})

test('スマートフォンで、光っている間に指で動かした段は、その位置のままになる', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 375, 740)
  await draw(page, withHands(board, 12, 5), withHands(board, 13, 5, drawPhase(board, board.viewer, 12)))
  const row = page.locator('.hand--自分')
  await page.clock.runFor(800)

  await row.evaluate((node) => (node.scrollLeft = 20))
  await page.clock.runFor(1500)
  expect(await row.evaluate((node) => node.scrollLeft)).toBe(20)
  await expect(page.locator(unsettled)).toHaveCount(0)
})

test('スマートフォンで、段を送っている途中に指で動かした段も、その位置のままになる', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 375, 740)
  await draw(page, withHands(board, 12, 5), withHands(board, 13, 5, drawPhase(board, board.viewer, 12)))
  const row = page.locator('.hand--自分')
  await page.clock.runFor(150)

  await row.evaluate((node) => (node.scrollLeft = 5))
  await page.clock.runFor(2000)
  expect(await row.evaluate((node) => node.scrollLeft)).toBe(5)
  await expect(page.locator(unsettled)).toHaveCount(0)
})

test('スマートフォンで、段を送っている途中に指で動かしてすぐ S を押しても、その位置のままになる', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 375, 740)
  await draw(page, withHands(board, 12, 5), withHands(board, 13, 5, drawPhase(board, board.viewer, 12)))
  const row = page.locator('.hand--自分')
  await page.clock.runFor(150)

  await row.evaluate((node) => {
    node.scrollLeft = 5
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true }))
  })
  await expect(page.locator(unsettled)).toHaveCount(0)
  expect(await row.evaluate((node) => node.scrollLeft)).toBe(5)
})

test('スマートフォンで 12 枚の左端を表示している時に効果で 5 枚引くと、どのカードも、着いた時に段の中に見える', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 375, 740)
  await draw(page, withHands(board, 12, 5), withHands(board, 17, 5, drawnByEffect(board, 12, 5)))
  const row = page.locator('.hand--自分')
  await page.clock.runFor(500)

  for (let at = 12; at < 17; at += 1) {
    const frame = (await row.boundingBox())!
    const { x } = (await handOf(page, '自分'))[at]!
    expect(x).toBeGreaterThan(frame.x)
    expect(x).toBeLessThan(frame.x + frame.width)
    await page.clock.runFor(150)
  }
})

for (const [from, to] of [[1280, 375], [375, 1280]] as const) {
  for (const ms of [200, 900]) {
    test(`引いて ${ms} ミリ秒に幅を ${from}px から ${to}px へ変更しても、最後まで進んで、変更後の幅の並びになる`, async ({ browser }) => {
      const { page, board } = await openDuel(browser, from, 800)
      await draw(page, withHands(board, 4, 5), withHands(board, 5, 5, drawPhase(board, board.viewer, 4)))
      await page.clock.runFor(ms)
      await page.setViewportSize({ width: to, height: 800 })
      await page.clock.runFor(2000 - ms)

      await expect(page.locator(unsettled)).toHaveCount(0)
      await page.waitForTimeout(300)
      const drawn = await handOf(page, '自分')
      // 演出なしで同じ幅に並べた手札と比べる。
      await show(page, withHands(board, 4, 5))
      await show(page, withHands(board, 5, 5))
      await page.waitForTimeout(300)
      const plain = await handOf(page, '自分')
      expect(drawn).toHaveLength(5)
      drawn.forEach((card, at) => {
        expect(card.x).toBeCloseTo(plain[at]!.x, 0)
        expect(card.tilt).toBeCloseTo(plain[at]!.tilt, 1)
      })
    })
  }
}

for (const width of [1280, 375]) {
  test(`幅 ${width}px で、効果の 5 枚が動いている途中に画面の大きさを変更して S を押しても、並べ終わった手札だけが残る`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, width, 800)
    const after = withHands(board, 8, 5, [...drawPhase(board, board.viewer, undefined).slice(0, 1), ...drawnByEffect(board, 3, 5)])
    await draw(page, withHands(board, 3, 5), after)
    await page.clock.runFor(400)
    await expect(page.locator('.draw-flights__card')).toHaveCount(3)
    await page.setViewportSize({ width: width - 15, height: 780 })
    await page.clock.runFor(50)

    await page.keyboard.press('s')
    await expect(page.locator(unsettled)).toHaveCount(0)
    const settled = await handOf(page, '自分')
    await page.clock.runFor(1000)
    await page.waitForTimeout(300)
    const later = await handOf(page, '自分')
    settled.forEach((card, at) => expect(card.x).toBeCloseTo(later[at]!.x, 1))
    await expect(page.locator('.hand--自分 .hand__label')).toHaveText('自分の手札（8）')
  })
}

// 総合ルール 第3部 第3章 2。最後の 1 枚を引いて敗北する時は、カードの移動と決着の帯が重なる。
test('最後の 1 枚を引いて決着しても、決着の帯の下に、動きかけのカードと光が残らない', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 900)
  const result: WireDuelResult = { kind: '勝利', winner: rivalOf(board), defeats: [{ player: board.viewer, conditions: ['山札'] }] }
  const withDeck = (hands: WirePerspective, count: number): WirePerspective => {
    const own = hands.zones[board.viewer]
    return { ...hands, zones: { ...hands.zones, [board.viewer]: { ...own, 山札: own.山札.slice(0, count) } } }
  }
  const drawn = withHands(board, 5, 5, [...drawPhase(board, board.viewer, 4), { kind: '決着した', result }])
  await draw(page, withDeck(withHands(board, 4, 5), 1), { ...withDeck(drawn, 0), result })
  await expect(page.locator('.draw-flights .card')).toHaveCount(1)
  await expect(page.locator('.result--敗北 .result__reason')).toHaveText('自分の山札が 0 枚になった')
  await page.clock.runFor(3000)

  await expect(page.locator('.result--敗北')).toBeVisible()
  await expect(page.locator(unsettled)).toHaveCount(0)
  await expect(page.locator('.hand--自分 > .card')).toHaveCount(5)
})

test('動いているカードは、その下のカードを押す邪魔をしない', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 900)
  await draw(page, withHands(board, 3, 5), withHands(board, 5, 5, drawnByEffect(board, 3, 2)))
  await page.clock.runFor(100)

  const flight = await centerOf(page, '.draw-flights .card')
  const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.draw-flights') === null, flight)
  expect(hit).toBe(true)
})

test('動きを減らす設定の端末では、手札にすぐ並べ、スマートフォンの段は右端へ切り替える', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 375, 740)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await draw(page, withHands(board, 12, 5), withHands(board, 13, 5, drawPhase(board, board.viewer, 12)))

  await expect(page.locator(unsettled)).toHaveCount(0)
  const { left, end } = await page.locator('.hand--自分').evaluate((node) => ({ left: node.scrollLeft, end: node.scrollWidth - node.clientWidth }))
  expect(end).toBeGreaterThan(0)
  expect(left).toBeCloseTo(end, 0)
})

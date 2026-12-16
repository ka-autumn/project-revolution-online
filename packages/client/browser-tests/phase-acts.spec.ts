import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { WirePerspective } from '@revolution/engine'
import { arrivalOf, cardFlipped, cardRevealed, facedown, judgmentEnded, judgmentStarted, smashed } from '../src/act-test-support.js'
import type { BoardArrival } from '../src/animation-clock.js'
import { openDuel, show } from './delivered-board.js'
import { releasePlayers } from './players.js'

/*
 * スマッシュとスマッシュ判定の演出（ADR-0080、対戦画面の仕様書）。位置と大きさは本物の並べ方でしか測れないので、盤面を
 * 画面に届け、画面の時計を止めて、時刻ごとに測る。
 */

test.afterEach(releasePlayers)

type Box = { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** 相手のユニットが中央にいて、自分のスマッシュが `smashes` 枚の盤面と、めくるカード。 */
function readied(board: WirePerspective, smashes = 2): { readonly before: WirePerspective; readonly face: Parameters<typeof cardRevealed>[1] } {
  const card = board.zones[board.viewer].手札.find((each) => each.kind === '見えている')
  if (card?.kind !== '見えている') throw new Error('自分の手札が見えていません')
  const rival = board.viewer === '先攻' ? '後攻' : '先攻'
  const face = { ...card.instance, id: 'めくる見本' }
  const unit = { ...card.instance, id: 'ユニットの見本', owner: rival, controller: rival, orientation: 'リリース', trackingId: 40_000 } as const
  const zones = { ...board.zones, [board.viewer]: { ...board.zones[board.viewer], スマッシュゾーン: Array.from({ length: smashes }, (_, at) => facedown(40_101 + at)) } }
  return { before: { ...board, zones, squares: board.squares.map((_, at) => (at === 4 ? [unit] : [])), damage: { ...board.damage, [board.viewer]: 0 } }, face }
}

const send = (page: Page, arrival: BoardArrival): Promise<void> =>
  page.evaluate((message) => window.deliver(message), { kind: '盤面', ...arrival, actions: [] })

/** `before` を並べ終えてから、画面の時計を止める。 */
async function frozen(page: Page, before: WirePerspective): Promise<void> {
  await show(page, before)
  await expect(page.locator('.zone--スマッシュゾーン').first()).toBeVisible()
  await page.clock.pauseAt(new Date(Date.now() + 5000))
}

const boxOf = async (page: Page, selector: string): Promise<Box> => (await page.locator(selector).first().boundingBox())!
const middleOf = ({ x, y, width, height }: Box): { readonly x: number; readonly y: number } => ({ x: x + width / 2, y: y + height / 2 })
const distance = (a: Box, b: Box): number => Math.hypot(middleOf(a).x - middleOf(b).x, middleOf(a).y - middleOf(b).y)
const overlaps = (a: Box, b: Box): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

const SIZES = [{ width: 1280, height: 800 }, { width: 375, height: 740 }] as const

for (const { width, height } of SIZES) {
  test(`幅 ${width}px で、ユニットは枠の縁で止まってスクエアへ戻り、拡大した数値は元の数値の位置に重なって画面に収まる`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, width, height)
    const { before } = readied(board)
    await frozen(page, before)
    await send(page, arrivalOf(before, smashed(before, 'ユニットの見本', 500)))
    // スマートフォンでは、演出の間は操作の帯が低くなり、盤面の位置が変化する。演出が始まってから測る。
    const square = await boxOf(page, '.square .card--動いている')
    const panel = await boxOf(page, '.player--自分')
    const damage = await boxOf(page, '.player--自分 .player__damage strong')
    expect(distance(await boxOf(page, '[data-act="飛ぶカード"] .card'), square)).toBeLessThan(2)

    await page.clock.runFor(500)
    const struck = await boxOf(page, '[data-act="飛ぶカード"] .card')
    const tally = await boxOf(page, '.tally')
    expect(overlaps(struck, panel)).toBe(true)
    // 枠の縁で止まり、奥の数値まで入らない。スマートフォンの拡大した数値は枠と同じ高さなので、縁の分だけは重なる。
    expect(Math.min(struck.x + struck.width, tally.x + tally.width) - Math.max(struck.x, tally.x) > 0 && struck.y + struck.height - tally.y > 12).toBe(false)
    expect(Math.abs(middleOf(tally).x - middleOf(damage).x)).toBeLessThan(2)
    expect(tally.x).toBeGreaterThanOrEqual(0)
    expect(tally.x + tally.width).toBeLessThanOrEqual(width)

    await page.clock.runFor(345)
    expect(distance(await boxOf(page, '[data-act="飛ぶカード"] .card'), square)).toBeLessThan(2)
    await page.clock.runFor(1200)
    await expect(page.locator('.draw-flights')).toHaveCount(0)
  })

  test(`幅 ${width}px で、めくったカードは山札からゾーンの盤面側へ動き、ゾーンに置いたカードの位置へ入って裏返る。画面の大きさが変化しても、ずれない`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, width, height)
    const { before, face } = readied(board)
    const started = judgmentStarted({ ...before, damage: { ...before.damage, [board.viewer]: 1000 } }, board.viewer)
    await frozen(page, started)
    const revealed = cardRevealed(started, face, 40_003)
    await send(page, arrivalOf(started, revealed))
    const flight = '[data-act="めくるカード"] .card'
    expect(distance(await boxOf(page, flight), await boxOf(page, '.zone--山札[data-region="own"] .pile > .card'))).toBeLessThan(2)

    await page.clock.runFor(500)
    const zone = '.group--自分 .zone--スマッシュゾーン'
    const beside = await boxOf(page, flight)
    expect(beside.y + beside.height).toBeLessThan((await boxOf(page, zone)).y)
    await page.setViewportSize({ width: width + 20, height })
    await page.clock.runFor(16)
    expect(Math.abs(middleOf(await boxOf(page, flight)).x - middleOf(await boxOf(page, zone)).x)).toBeLessThan(width === 375 ? 60 : 2)

    await page.clock.runFor(530)
    expect(distance(await boxOf(page, flight), await boxOf(page, `${zone} .card--動いている`))).toBeLessThan(3)
    await page.clock.runFor(30)
    await expect(page.locator(flight)).toHaveCount(0)
    await expect(page.locator(`${zone} .card--めくった`)).toBeVisible()

    await send(page, arrivalOf(revealed, cardFlipped(revealed)))
    await page.clock.runFor(440)
    expect(distance(await boxOf(page, '[data-act="裏"] .card'), await boxOf(page, `${zone} .card--動いている`))).toBeLessThan(3)
    await page.clock.runFor(20)
    await expect(page.locator('.draw-flights, .card--めくった, .card--動いている')).toHaveCount(0)
  })
}

/** 動かす要素（`data-act`）のうち、見えているものの種類。 */
const visibleParts = (page: Page): Promise<readonly string[]> =>
  page.locator('[data-act]').evaluateAll((nodes) =>
    nodes.filter((node) => getComputedStyle(node).visibility === 'visible' && getComputedStyle(node).opacity !== '0').map((node) => (node as HTMLElement).dataset['act']!),
  )

for (const { width, height } of SIZES) {
  test(`幅 ${width}px で、動かす要素は、動き始めるまで見えない。裏返し始めるまでは、ゾーンに置いたカードだけが見える`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, width, height)
    const { before, face } = readied(board)
    await frozen(page, before)
    const damaged = smashed(before, 'ユニットの見本', 1000)
    const started = judgmentStarted(damaged, board.viewer)
    await send(page, arrivalOf(before, damaged, started))
    expect(await visibleParts(page)).toEqual(['飛ぶカード', '数値'])
    await page.clock.runFor(440)
    expect(await visibleParts(page)).toEqual(['飛ぶカード', '数値'])
    await page.clock.runFor(100)
    expect(await visibleParts(page)).toEqual(['飛ぶカード', '火花', '数値', '増減'])
    await page.clock.runFor(3000)

    const revealed = cardRevealed(started, face, 40_003)
    await send(page, arrivalOf(started, revealed))
    expect(await visibleParts(page)).toEqual(['めくるカード'])
    expect(distance(await boxOf(page, '[data-act="めくるカード"] .card'), await boxOf(page, '.zone--山札[data-region="own"] .pile > .card'))).toBeLessThan(2)
    await page.clock.runFor(1100)

    await send(page, arrivalOf(revealed, cardFlipped(revealed)))
    for (const passed of [0, 70, 70]) {
      await page.clock.runFor(passed)
      expect(await visibleParts(page)).toEqual([])
      await expect(page.locator('.group--自分 .zone--スマッシュゾーン .card--めくった')).toBeVisible()
    }
    await page.clock.runFor(30)
    expect(await visibleParts(page)).toEqual(['表'])
    await page.clock.runFor(150)
    expect(await visibleParts(page)).toEqual(['裏'])
    await page.clock.runFor(150)
    expect(await visibleParts(page)).toEqual([])
  })
}

test('PC で、手順の帯が表示されても非表示になっても、盤面と手札の位置と大きさは変化しない', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 800)
  const { before } = readied(board)
  const damaged = { ...before, damage: { ...before.damage, [board.viewer]: 1000 } }
  const started = judgmentStarted(damaged, board.viewer)
  const measured = () => Promise.all(['.board', '.hand--自分', '.hand--相手', '.controls', '.phases-frame'].map((selector) => boxOf(page, selector)))

  await show(page, before)
  await expect(page.locator('.procedure--出ている')).toHaveCount(0)
  const hidden = await measured()
  await show(page, started)
  await expect(page.locator('.procedure--出ている')).toBeVisible()
  expect(await measured()).toEqual(hidden)
  await show(page, fighting(before))
  await expect(page.locator('.procedure--出ている')).toContainText('バトル中')
  expect(await measured()).toEqual(hidden)
})

/** 中央のユニットが 2 体ともバトルしている盤面。`name` は 2 体の名前。 */
function fighting(board: WirePerspective, name?: string): WirePerspective {
  const unit = board.squares[4]![0]!
  const named = name === undefined ? unit : { ...unit, card: { ...unit.card, name } }
  const rival = { ...named, id: '相手になる見本', owner: board.viewer, controller: board.viewer, trackingId: 40_010 }
  const battle = { square: { row: 1, column: 1 }, step: '第1バトルステップ', attacker: named.id, attacked: rival.id, heldBank: [], heldTriggered: [], startedAt: 0 } as unknown as WirePerspective['battles'][number]
  return { ...board, squares: board.squares.map((cards, at) => (at === 4 ? [named, rival] : cards)), battles: [battle] }
}

// PC では 12 文字なら 1 行に収まるので、折り返す長さでも測る。
for (const [{ width, height }, name] of [[SIZES[0], '長い名前の見本のユニット'], [SIZES[0], 'もっと長い名前を持っている見本のユニット'], [SIZES[1], '長い名前の見本のユニット']] as const) {
  test(`幅 ${width}px で、全角 ${name.length} 文字の名前の 2 体がバトルしても、手順の帯にカード名を含めず、左右にはみ出さず、盤面の位置と大きさは変化しない`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, width, height)
    const { before } = readied(board)
    const named = fighting(before, name)
    await show(page, { ...named, battles: [] })
    await expect(page.locator('.procedure--出ている')).toHaveCount(0)
    const alone = await boxOf(page, '.board')

    await show(page, named)
    const strip = page.locator('.procedure--出ている')
    await expect(strip).toContainText('第1バトルステップ')
    await expect(strip).not.toContainText(name)
    expect(await boxOf(page, '.board')).toEqual(alone)
    const box = (await strip.boundingBox())!
    // PC は真ん中の列、スマートフォンは画面の幅に収める。`.duel__center` は、スマートフォンでは要素の枠を持たない。
    const column = width === 375 ? { x: 0, width } : await boxOf(page, '.duel__center')
    expect(box.x).toBeGreaterThanOrEqual(column.x)
    expect(box.x + box.width).toBeLessThanOrEqual(column.x + column.width)
    expect(await strip.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
  })
}

test('PC で、めくって置いたカードは、重なっている隣のスマッシュより手前に見える', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 800)
  const { before, face } = readied(board, 6)
  const revealed = cardRevealed(judgmentStarted({ ...before, damage: { ...before.damage, [board.viewer]: 1000 } }, board.viewer), face, 40_003)
  await show(page, revealed)
  const zone = '.group--自分 .zone--スマッシュゾーン'
  const placed = await boxOf(page, `${zone} .card--めくった`)
  const beside = await boxOf(page, `${zone} .card--めくった + .card`)
  expect(overlaps(placed, beside)).toBe(true)

  // 2 枚が重なっている所の、上寄りの 1 点で、手前にある要素を調べる。下寄りには自分の手札が重なる。
  const point = { x: (Math.max(placed.x, beside.x) + Math.min(placed.x + placed.width, beside.x + beside.width)) / 2, y: placed.y + 12 }
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.card')?.classList.contains('card--めくった'), point)).toBe(true)
})

test('スマートフォンで、スマッシュが 0 枚の時も、めくって置いたカードは薄くならない', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 375, 740)
  const { before, face } = readied(board, 0)
  const started = judgmentStarted({ ...before, damage: { ...before.damage, [board.viewer]: 1000 } }, board.viewer)
  const opacityOf = (selector: string) =>
    page.locator(selector).first().evaluate((node) => {
      let opacity = 1
      for (let each: Element | null = node; each !== null; each = each.parentElement) opacity *= Number(getComputedStyle(each).opacity)
      return opacity
    })
  const summary = '.group--自分 .zone--スマッシュゾーン .zone__summary'

  await show(page, started)
  expect(await opacityOf(summary)).toBeLessThan(1)
  await show(page, cardRevealed(started, face, 40_003))
  await expect(page.locator(summary)).toBeDisabled()
  expect(await opacityOf(`${summary} .card--めくった`)).toBe(1)
})

test('スマートフォンで、めくったカードは、裏返すまで、左の枚数にも種類ごとの枚数にも含めない', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 375, 740)
  const { before, face } = readied(board, 2)
  const revealed = cardRevealed(judgmentStarted({ ...before, damage: { ...before.damage, [board.viewer]: 1000 } }, board.viewer), face, 40_003)
  const summary = page.locator('.group--自分 .zone--スマッシュゾーン .zone__summary')
  const expectCounted = async (count: number) => {
    await expect(summary.locator('.zone__summary-head strong')).toHaveText(String(count))
    const kinds = await summary.locator('.zone__kind b').allTextContents()
    expect(kinds.reduce((sum, each) => sum + Number(each), 0)).toBe(count)
    await expect(summary).toHaveAttribute('aria-label', new RegExp(`スマッシュゾーン（${count}、`))
  }

  await show(page, revealed)
  await expect(summary.locator('.card--めくった')).toHaveCount(1)
  await expectCounted(2)
  await show(page, cardFlipped(revealed))
  await expectCounted(3)
})

for (const repeats of [1, 3, 5]) {
  test(`${repeats} 枚の判定で、今のステップがいつも一覧の枠の中に見える`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, 1280, 800)
    // 7 枚に届くと決着するので、5 枚めくる時にも届かない枚数から始める（総合ルール 第3部 第3章 1）。
    const { before, face } = readied(board, 1)
    let shown = judgmentStarted({ ...before, damage: { ...before.damage, [board.viewer]: repeats * 1000 } }, board.viewer)
    await frozen(page, shown)
    const frame = await boxOf(page, '.phases--手順')
    const expectCurrentShown = async (text: string) => {
      const current = page.locator('.phases--手順 [aria-current="step"]')
      await expect(current).toContainText(text)
      const box = (await current.boundingBox())!
      // 送る位置は整数に丸められるので、1px までのずれは許す。
      expect(box.y).toBeGreaterThanOrEqual(frame.y - 1)
      expect(box.y + box.height).toBeLessThanOrEqual(frame.y + frame.height + 1)
      expect(await boxOf(page, '.phases--手順')).toEqual(frame)
    }

    await expectCurrentShown('回復ステップ')
    for (let round = 1; round <= repeats; round++) {
      shown = cardRevealed(shown, { ...face, id: `めくる見本${round}` }, 41_000 + round)
      await show(page, shown)
      await expectCurrentShown(`第${round}希望ステップ`)
      shown = cardFlipped(shown)
      await show(page, shown)
      await expectCurrentShown(`第${round}確定ステップ`)
    }
    const ended = judgmentEnded(shown)
    await send(page, arrivalOf(shown, ended))
    await expectCurrentShown('スマッシュ判定 終了')
    await page.clock.runFor(1000)
    await expect(page.locator('.phases--手順')).toHaveCount(0)
    await expect(page.locator('.phases [aria-current="step"]')).toBeVisible()
  })
}

for (const { width, height } of SIZES) {
  test(`幅 ${width}px で、後の見出しが表示されても、先の見出しの位置は動かない`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, width, height)
    const { before } = readied(board)
    const damaged = { ...before, damage: { ...before.damage, [board.viewer]: 1000 } }
    const { turn } = before
    const rival = turn.active === '先攻' ? '後攻' : '先攻'
    const recovery = { turn: turn.number, active: turn.active, phase: 'リカバリーフェイズ' } as const
    const release = { turn: turn.number + 1, active: rival, phase: 'リリースフェイズ' } as const
    const progressed = (from: typeof recovery | typeof release | undefined, to: typeof release | { turn: number; active: typeof rival; phase: 'ドローフェイズ' }, ...rest: readonly WirePerspective['log'][number]['event'][]) => ({
      ...before,
      log: [...before.log, ...[{ kind: '進行が変わった', from, to } as const, ...rest].map((event) => ({ during: [], event }))],
    })
    // 判定の開始・ターンの境目・ドローフェイズ・デュエル開始。デュエル開始は、後半のターンの見出しを測る。
    const scenes: readonly (readonly [WirePerspective, WirePerspective, number])[] = [
      [damaged, judgmentStarted(damaged, board.viewer), 0],
      [before, progressed(recovery, release), 0],
      [before, progressed(release, { ...release, phase: 'ドローフェイズ' }, { kind: 'カードを引いた', player: rival, card: undefined }), 0],
      [before, progressed(undefined, release), 1500],
    ]
    await frozen(page, before)
    for (const [from, to, skip] of scenes) {
      await show(page, from)
      await page.clock.runFor(10)
      await send(page, { perspective: to, phaseBreaks: [], eventBreaks: [], animateFrom: from.log.length })
      if (skip > 0) await page.clock.runFor(skip)
      // 滑り込む動き（CSS の animation）は画面の時計で止まらないので、縦の位置だけを比べる。
      const top = async () => (await boxOf(page, '.transition-banner:not(.transition-banner--後)')).y
      await expect(page.locator('.transition-banner--表示前')).toHaveCount(1)
      const alone = await top()
      await page.clock.runFor(510)
      await expect(page.locator('.transition-banner--後:not(.transition-banner--表示前)')).toHaveCount(1)
      expect(await top()).toBe(alone)
      await page.clock.runFor(4000)
      await expect(page.locator('.transition-banner')).toHaveCount(0)
    }
  })
}

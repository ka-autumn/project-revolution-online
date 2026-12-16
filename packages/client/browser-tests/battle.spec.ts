import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { Square, WireCardInstance, WirePerspective } from '@revolution/engine'
import { arrivalOf, battleDamaged, battleStarted, battleStepped, ruleDiscarded } from '../src/act-test-support.js'
import type { BoardArrival } from '../src/animation-clock.js'
import { openDuel, show } from './delivered-board.js'
import { releasePlayers } from './players.js'

/*
 * バトルの演出（対戦画面の仕様書の「バトル」「捨札に置かれるユニット」）。拡大した枠・手順の帯の位置は本物の並べ方で
 * しか測れないので、盤面を画面に届け、画面の時計を止めて、時刻ごとに測る。
 */

test.afterEach(releasePlayers)

type Box = { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

const LONG_NAME = 'テスト・とても長い名前の、どこまでも続くユニットの見本'

/** 自分と相手のユニットを 1 体ずつ。名前は、帯に含めないことを確認するために長くする。 */
function fighters(board: WirePerspective): { readonly own: WireCardInstance; readonly enemy: WireCardInstance } {
  const card = board.zones[board.viewer].手札.find((each) => each.kind === '見えている' && each.instance.card.type === 'ユニット')
  if (card?.kind !== '見えている') throw new Error('自分の手札にユニットが見えていません')
  const rival = board.viewer === '先攻' ? '後攻' : '先攻'
  const face = { ...card.instance.card, name: LONG_NAME }
  return {
    own: { ...card.instance, card: face, id: 'バトルの自分', owner: board.viewer, controller: board.viewer, orientation: 'リリース', damage: 0, trackingId: 50_001 },
    enemy: { ...card.instance, card: face, id: 'バトルの相手', owner: rival, controller: rival, orientation: 'リリース', damage: 0, trackingId: 50_002 },
  }
}

/** `square` に相手のユニットがいて、自分のユニットは盤面の外（手札の 1 枚と同じもの）にいる盤面。 */
function readied(board: WirePerspective, square: Square, enemy: WireCardInstance): WirePerspective {
  const index = square.row * 3 + square.column
  return { ...board, battles: [], smashJudgments: [], squares: board.squares.map((_, at) => (at === index ? [enemy] : [])) }
}

const send = (page: Page, arrival: BoardArrival): Promise<void> => page.evaluate((message) => window.deliver(message), { kind: '盤面', ...arrival, actions: [] })

/** `before` を並べ終えてから、画面の時計を止める。 */
async function frozen(page: Page, before: WirePerspective): Promise<void> {
  await show(page, before)
  await expect(page.locator('.board')).toBeVisible()
  // 画面の時計は、前に止めた時より先へ進めて止める。
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 5000))
}

const boxOf = async (page: Page, selector: string): Promise<Box> => (await page.locator(selector).first().boundingBox())!
const inside = (inner: Box, outer: Box): boolean =>
  inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5 && inner.y + inner.height <= outer.y + outer.height + 0.5

const SIZES = [{ width: 1280, height: 800 }, { width: 375, height: 740 }] as const
const SQUARES: readonly Square[] = [
  { row: 0, column: 0 },
  { row: 0, column: 2 },
  { row: 1, column: 1 },
  { row: 2, column: 0 },
  { row: 2, column: 2 },
]

for (const { width, height } of SIZES) {
  test(`幅 ${width}px で、どのスクエアのバトルでも、拡大した枠は盤面の中に収まる。手順の帯にカード名を含めず、1 行に収める`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, width, height)
    const { own, enemy } = fighters(board)
    for (const square of SQUARES) {
      const before = readied(board, square, enemy)
      await frozen(page, before)
      await send(page, arrivalOf(before, battleStarted(before, own, enemy, square)))
      await page.clock.runFor(400)
      const stage = await boxOf(page, '.duel > .stage')
      expect(inside(stage, await boxOf(page, '.duel .board'))).toBe(true)

      const band = page.locator('.duel__center > .procedure')
      await expect(band).not.toContainText(LONG_NAME)
      // 札に続く文の、文字の行の上端が 1 種類だけなら、1 行に収まっている。
      const lines = await band.evaluate((node) => {
        const range = document.createRange()
        range.selectNodeContents(node.children[1]!)
        return new Set([...range.getClientRects()].filter(({ width }) => width > 0).map(({ top }) => Math.round(top / 4))).size
      })
      expect(lines).toBe(1)
      expect(await band.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true)
      if (width === 1280) {
        // PC では、拡大した枠のすぐ上に置く。
        const placed = await boxOf(page, '.duel__center > .procedure')
        expect(placed.y + placed.height).toBeLessThanOrEqual(stage.y + 1)
        expect(stage.y - (placed.y + placed.height), JSON.stringify(square)).toBeLessThan(16)
        expect(Math.abs(placed.x + placed.width / 2 - (stage.x + stage.width / 2))).toBeLessThan(2)
        expect(await band.evaluate((node) => (node as HTMLElement).innerText.replace(/\s/g, ''))).toMatch(/^バトル.+・.+・第1バトルステップ$/)
      } else {
        // 場所は表示しない（見えない文字は `innerText` に含まれない）。
        expect(await band.evaluate((node) => (node as HTMLElement).innerText.replace(/\s/g, ''))).toBe('バトル第1バトルステップ')
      }
      await page.clock.resume()
    }
  })

  test(`幅 ${width}px で、手順の帯が表示されても、盤面と手札の位置と大きさは変化しない`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, width, height)
    const { own, enemy } = fighters(board)
    const before = readied(board, { row: 1, column: 1 }, enemy)
    await frozen(page, before)
    const boardBox = await boxOf(page, '.duel .board')
    const handBox = await boxOf(page, '.hand--自分')
    await send(page, arrivalOf(before, battleStarted(before, own, enemy)))
    // スマートフォンでは、演出の間は操作の帯が低くなり、盤面の位置が変化する。演出が終わってから比べる。
    await page.clock.runFor(1000)
    await expect(page.locator('.duel__center > .procedure')).toBeVisible()
    expect(await boxOf(page, '.duel .board')).toEqual(boardBox)
    expect(await boxOf(page, '.hand--自分')).toEqual(handBox)
  })

  test(`幅 ${width}px で、倒れたユニットは数字が消えてから捨札へ動き、着いた時に捨札の枚数が変化する`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, width, height)
    const { own, enemy } = fighters(board)
    const before = readied(board, { row: 1, column: 1 }, enemy)
    await frozen(page, before)
    const started = battleStarted(before, own, enemy)
    const second = battleStepped(battleStepped(started, '第１ダメージステップ'), '第２バトルステップ')
    const damaged = battleDamaged(second, '第２ダメージステップ', [{ from: own.id, amount: 9000 }])
    const discarded = ruleDiscarded(damaged, [enemy.id])
    await send(page, arrivalOf(before, started))
    await send(page, arrivalOf(started, second))
    await send(page, arrivalOf(second, damaged, discarded))

    const pile = width === 1280 ? '.group--相手.group--捨札 .zone--捨札 .pile > :is(.card, .zone__empty)' : '.drawer--相手 .drawer__knob[aria-label^="相手の捨札（"]'
    const pileBox = await boxOf(page, pile)
    const count = () => (width === 1280 ? page.locator('.group--相手.group--捨札 .zone--捨札 .zone__title') : page.locator(pile))
    // ぶつかってから数字を表示する。捨札へ動くのは、数字が消えてから。
    await page.clock.runFor(1200 + 300 + 50)
    await expect(page.locator('[data-act="ダメージ"]')).toBeVisible()
    await expect(page.locator('[data-act="捨札へ"]')).toHaveCount(0)
    await page.clock.runFor(800 - 50 + 250)
    const flying = await boxOf(page, '[data-act="捨札へ"] .card')
    const stage = await boxOf(page, '.duel > .stage')
    // 枠と捨札の間を動いている。
    const middle = { x: flying.x + flying.width / 2, y: flying.y + flying.height / 2 }
    expect(middle.y).toBeLessThan(stage.y + stage.height)
    expect(Math.hypot(middle.x - (pileBox.x + pileBox.width / 2), middle.y - (pileBox.y + pileBox.height / 2))).toBeGreaterThan(5)
    await expect(count()).toContainText('0')
    await page.clock.runFor(260)
    await expect(count()).toContainText('1')
    await expect(page.locator('[data-act="捨札へ"]')).toBeHidden()
  })
}

test('幅 375px で、バトル中に手を選ぶ時、拡大したトラップゾーンは拡大した枠より手前に表示し、枠は盤面の中に収まる', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 375, 740)
  const { own, enemy } = fighters(board)
  const before = readied(board, { row: 1, column: 1 }, enemy)
  const face = { ...own.card, type: 'トラップ' } as unknown as WireCardInstance['card']
  const trap = { ...own, id: 'バトルのトラップ', card: face, trackingId: 50_003 }
  const zones = { ...before.zones, [board.viewer]: { ...before.zones[board.viewer], トラップゾーン: [{ kind: '見えている', instance: trap, trackingId: 50_003 }] } }
  const armed = { ...before, zones } as WirePerspective
  await frozen(page, armed)
  await page.evaluate((message) => window.deliver(message), {
    kind: '盤面',
    ...arrivalOf(armed, battleStarted(armed, own, enemy)),
    actions: [{ kind: 'トラップを発動する', card: trap.id }, { kind: '優先権を放棄する' }],
  })
  await page.clock.runFor(1000)

  const zone = page.locator('.board .zone--使える.zone--大きい')
  await expect(zone).toBeVisible()
  const stage = await boxOf(page, '.duel > .stage')
  expect(inside(stage, await boxOf(page, '.duel .board'))).toBe(true)
  // 重なる所では、トラップゾーンが手前にある。重ならない時も、手前に来る重なり順にしてある。
  const zoneBox = (await zone.boundingBox())!
  const overlap = zoneBox.x + zoneBox.width - stage.x
  if (overlap > 1) {
    const point = { x: stage.x + Math.min(overlap, 4) / 2, y: Math.max(stage.y, zoneBox.y) + 10 }
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.zone') !== null, point)).toBe(true)
  }
  const order = await page.evaluate(() => [
    Number(getComputedStyle(document.querySelector('.board .zone--大きい')!).zIndex),
    Number(getComputedStyle(document.querySelector('.duel > .stage')!).zIndex),
  ])
  expect(order[0]).toBeGreaterThan(order[1]!)
})

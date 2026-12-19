import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { Square, WireCardInstance, WirePerspective } from '@revolution/engine'
import { arrivalOf, battleStarted, effectBegun, effectChose, playerDamaged, ruleDiscarded, statChanged, unitDamaged } from '../src/act-test-support.js'
import type { BoardArrival } from '../src/animation-clock.js'
import { openDuel, show } from './delivered-board.js'
import { releasePlayers } from './players.js'

/*
 * 効果の帯と結果の帯（対戦画面の仕様書の「効果の帯と結果の帯」「数値の変化」「バトル」）。帯の場所は、本物の並べ方で
 * 中央エリアと味方エリアの境目を測らないと確認できないので、盤面を画面に届け、画面の時計を止めて、時刻ごとに測る。
 * 先攻か後攻かで盤面の向きが逆になるので、位置はどちらの向きでも同じに言える形（エリアの境目との差）で確認する。
 */

test.afterEach(releasePlayers)

type Box = { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

const LONG_NAME = 'テスト・とても長い名前の、どこまでも続くユニットの見本'

/** 自分と相手のユニット。名前は、帯の折り返しを確認するために長くする。 */
function units(board: WirePerspective): { readonly own: WireCardInstance; readonly enemy: WireCardInstance } {
  const card = board.zones[board.viewer].手札.find((each) => each.kind === '見えている' && each.instance.card.type === 'ユニット')
  if (card?.kind !== '見えている' || card.instance.card.type !== 'ユニット') throw new Error('自分の手札にユニットが見えていません')
  const rival = board.viewer === '先攻' ? '後攻' : '先攻'
  const face = { ...card.instance.card, name: LONG_NAME, bp: 3000, sp: 1000 }
  return {
    own: { ...card.instance, card: face, id: '効果の自分', owner: board.viewer, controller: board.viewer, orientation: 'リリース', damage: 0, trackingId: 60_001 },
    enemy: { ...card.instance, card: face, id: '効果の相手', owner: rival, controller: rival, orientation: 'リリース', damage: 0, trackingId: 60_002 },
  }
}

/** 自分のユニットが味方エリア・中に、相手のユニットが `enemyAt` にいる盤面。どちらの向きでも、味方エリアは見る人の側。 */
function readied(board: WirePerspective, own: WireCardInstance, enemy: WireCardInstance, enemyAt: Square = { row: 1, column: 1 }): WirePerspective {
  const ownRow = board.viewer === '先攻' ? 0 : 2
  const enemyIndex = enemyAt.row * 3 + enemyAt.column
  return {
    ...board,
    battles: [],
    smashJudgments: [],
    effective: [],
    squares: board.squares.map((_, at) => (at === ownRow * 3 + 1 ? [own] : at === enemyIndex ? [enemy] : [])),
  }
}

const send = (page: Page, arrival: BoardArrival): Promise<void> => page.evaluate((message) => window.deliver(message), { kind: '盤面', ...arrival, actions: [] })

async function frozen(page: Page, before: WirePerspective): Promise<void> {
  await show(page, before)
  await expect(page.locator('.board')).toBeVisible()
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 5000))
}

const boxOf = async (page: Page, selector: string): Promise<Box> => (await page.locator(selector).first().boundingBox())!
const overlaps = (a: Box, b: Box): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/** 中央エリアと味方エリアの境目の高さ。 */
async function borderLine(page: Page): Promise<number> {
  const center = await boxOf(page, '.duel .board .square--中央エリア')
  const own = await boxOf(page, '.duel .board .square--味方エリア')
  return (center.y + center.height + own.y) / 2
}

/** 今の帯（最後に入った帯）。 */
const currentBand = (page: Page) => page.locator('.duel .overlay-layer .effect-band').last()

const SIZES = [{ width: 1280, height: 800 }, { width: 375, height: 740 }] as const

for (const { width, height } of SIZES) {
  test(`幅 ${width}px で、帯は中央エリアと味方エリアの境目に表示し、画面の大きさが変化したら測り直す`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, width, height)
    const { own, enemy } = units(board)
    const before = readied(board, own, enemy)
    await frozen(page, before)
    const begun = effectBegun(before, board.viewer, undefined, 'プレイ')
    await send(page, arrivalOf(before, begun, unitDamaged(begun, board.viewer, enemy.id, 1000)))

    await page.clock.runFor(500)
    const middle = async (): Promise<number> => {
      const band = (await currentBand(page).boundingBox())!
      return band.y + band.height / 2
    }
    await expect(currentBand(page)).toHaveText(/カードをプレイ！/)
    expect(Math.abs((await middle()) - (await borderLine(page)))).toBeLessThan(2)
    await page.clock.runFor(1000)
    await expect(currentBand(page)).toHaveText(`${LONG_NAME}に1000ダメージ`)
    expect(Math.abs((await middle()) - (await borderLine(page)))).toBeLessThan(2)

    // 大きさを変更すると、時計を進めなくても、新しい境目に置き直す。
    await page.setViewportSize({ width, height: height - 120 })
    await expect.poll(async () => Math.abs((await middle()) - (await borderLine(page)))).toBeLessThan(2)
  })

  test(`幅 ${width}px で、BP と SP の拡大した数値は、カードの左右に分かれ、帯にも画面の端にも重ならない`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, width, height)
    const { own, enemy } = units(board)
    const before = readied(board, own, enemy)
    await frozen(page, before)
    const begun = effectBegun(before, board.viewer, undefined, 'プレイ')
    const bp = statChanged(begun, board.viewer, own.id, 'bp', 2000)
    await send(page, arrivalOf(before, begun, bp, statChanged(bp, board.viewer, own.id, 'sp', 500)))

    await page.clock.runFor(1000 + 400)
    await expect(currentBand(page)).toHaveText(`${LONG_NAME}はターンの終わりまでBP+2000、SP+500`)
    const [left, right] = await page.locator('[data-act="数値"]').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON() as Box))
    const band = (await currentBand(page).boundingBox())!
    expect(left!.x + left!.width).toBeLessThanOrEqual(right!.x + 1)
    for (const number of [left!, right!]) {
      expect(overlaps(number, band)).toBe(false)
      expect(number.x).toBeGreaterThanOrEqual(0)
      expect(number.x + number.width).toBeLessThanOrEqual(width)
    }
    // カードの数値は、数え終わるまで隠す。
    await expect(page.locator('.duel .board [data-card-id="効果の自分"] .card__bp')).toBeHidden()
    await page.clock.runFor(1750)
    await expect(page.locator('.duel .board [data-card-id="効果の自分"] .card__bp')).toHaveText(/5000/)
    await expect(page.locator('[data-act="数値"]')).toHaveCount(0)
  })

  test(`幅 ${width}px で、バトル中は、どのスクエアのバトルでも、帯を拡大した枠に重ねない`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, width, height)
    const { own, enemy } = units(board)
    for (const square of [{ row: 0, column: 0 }, { row: 1, column: 1 }, { row: 2, column: 2 }] satisfies Square[]) {
      const before = readied(board, own, enemy, square)
      await frozen(page, before)
      const started = battleStarted(before, own, enemy, square)
      const begun = effectBegun(started, board.viewer, undefined, '発動')
      await send(page, arrivalOf(before, started))
      await send(page, arrivalOf(started, begun, unitDamaged(begun, board.viewer, enemy.id, 1000)))
      await page.clock.runFor(600 + 500)
      const stage = await boxOf(page, '.duel > .stage')
      const band = (await currentBand(page).boundingBox())!
      expect(overlaps(stage, band), JSON.stringify(square)).toBe(false)
      // すぐ下か、収まらなければすぐ上。
      const gap = band.y >= stage.y + stage.height ? band.y - (stage.y + stage.height) : stage.y - (band.y + band.height)
      expect(gap, JSON.stringify(square)).toBeLessThan(width === 1280 ? 60 : 20)
      await page.clock.resume()
    }
  })
}

test('幅 375px で、長い文は 2 行に折り返し、行の長さをそろえる', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 375, 740)
  const { own, enemy } = units(board)
  const before = readied(board, own, enemy)
  await frozen(page, before)
  const begun = effectBegun(before, board.viewer, undefined, 'プレイ')
  await send(page, arrivalOf(before, begun, statChanged(begun, board.viewer, own.id, 'bp', 2000)))
  await page.clock.runFor(1000 + 400)

  const lines = await currentBand(page).evaluate((node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const rows = new Map<number, number>()
    for (const { top, width } of range.getClientRects()) if (width > 0) rows.set(Math.round(top / 4), (rows.get(Math.round(top / 4)) ?? 0) + width)
    return [...rows.values()]
  })
  expect(lines).toHaveLength(2)
  expect(Math.min(...lines) / Math.max(...lines), JSON.stringify(lines)).toBeGreaterThan(0.85)
})

test('飛ばすと、効果の帯の間・結果の帯の間・数え上げの間・捨札へ動く間のどれでも、帯も動く要素も残さない（ADR-0083）', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 800)
  const { own, enemy } = units(board)
  const rival = board.viewer === '先攻' ? '後攻' : '先攻'
  for (const at of [500, 1000 + 400, 1900 + 800, 1900 + 1500 + 500]) {
    const before = readied(board, own, enemy)
    await frozen(page, before)
    const begun = effectBegun(before, board.viewer, undefined, 'プレイ')
    const chose = effectChose(begun, board.viewer, { card: enemy.id })
    const damaged = unitDamaged(chose, board.viewer, enemy.id, 5000)
    const burned = playerDamaged(damaged, board.viewer, rival, 500)
    await send(page, arrivalOf(before, begun, chose, damaged, burned, ruleDiscarded(burned, [enemy.id])))
    await page.clock.runFor(at)
    await expect(page.locator('.skip-animation')).toBeVisible()
    await page.keyboard.press('s')
    await expect(page.locator('.effect-band')).toHaveCount(0)
    await expect(page.locator('[data-act]')).toHaveCount(0)
    await expect(page.locator('.duel .card--光る, .duel .card--倒れる, .duel .card--動いている, .duel .card--BPを数えている')).toHaveCount(0)
    await expect(page.locator(`.duel .player--相手 .player__damage strong`)).toHaveText('500')
    await page.clock.resume()
  }
})

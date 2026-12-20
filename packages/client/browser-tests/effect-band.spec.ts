import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { damageUnit, defineUnit, drawCards, emptyDuelState, instantiate, perspectiveOf, resolveEffect, toWire, trackCards, trackingIdOf } from '@revolution/engine'
import type { DuelState, Square, WireCardInstance, WirePerspective } from '@revolution/engine'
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

for (const { width, height } of SIZES) {
  test(`幅 ${width}px で、バトル中に帯が止まっている間に画面の高さを変更しても、帯を拡大した枠に重ねない`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, width, height)
    const { own, enemy } = units(board)
    const square: Square = { row: 1, column: 1 }
    const before = readied(board, own, enemy, square)
    await frozen(page, before)
    const started = battleStarted(before, own, enemy, square)
    const begun = effectBegun(started, board.viewer, undefined, '発動')
    await send(page, arrivalOf(before, started))
    await send(page, arrivalOf(started, begun, unitDamaged(begun, board.viewer, enemy.id, 1000)))
    // 効果の帯が入り終えて、止まっている間。
    await page.clock.runFor(600 + 500)
    // 時計を止めているので、次のフレームでは測り直さない。大きさの変更を受けて塗った、その時の位置で比べる。
    // `visualViewport` の `resize` を止めて、`window` の `resize` の 1 回だけで塗った位置にする。両方が届くと、2 回目で
    // 測り直されて、塗る順番が逆でも重ならないためである。
    // 画面の `resize` の処理の後に呼ばれるよう、画面より後に受け取り、受け取った回数を記録する。`resize` は次に画面を
    // 描く時に届くので、届くのを待ってから測る。
    await page.evaluate(() => {
      window.quietViewport = true
      Object.assign(window, { resized: 0 })
      window.addEventListener('resize', () => Object.assign(window, { resized: (window as unknown as { resized: number }).resized + 1 }))
    })
    let resized = 0
    for (const shorter of [height - 160, height]) {
      await page.setViewportSize({ width, height: shorter })
      resized += 1
      await expect.poll(() => page.evaluate(() => (window as unknown as { resized: number }).resized)).toBeGreaterThanOrEqual(resized)
      const [stage, band] = [await boxOf(page, '.duel > .stage'), (await currentBand(page).boundingBox())!]
      expect(overlaps(stage, band), `高さ ${shorter}px`).toBe(false)
      // 重ならないだけでなく、枠のすぐ下か、収まらなければすぐ上にある（前の枠の位置から測った所に残っていない）。
      const gap = band.y >= stage.y + stage.height ? band.y - (stage.y + stage.height) : stage.y - (band.y + band.height)
      expect(gap, `高さ ${shorter}px`).toBeLessThan(width === 1280 ? 60 : 20)
    }
  })

  test(`幅 ${width}px で、拡大した数値は、画面の上下の端からはみ出さない`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, width, height)
    const { own, enemy } = units(board)
    const before = readied(board, own, enemy)
    await frozen(page, before)
    const begun = effectBegun(before, board.viewer, undefined, 'プレイ')
    await send(page, arrivalOf(before, begun, statChanged(begun, board.viewer, own.id, 'bp', 2000)))
    // 盤面を縦に送り、自分のユニットを画面の下の端へ寄せてから、数値を測る。
    await page.locator('.duel [data-card-id="効果の自分"]').first().evaluate((node) => node.scrollIntoView({ block: 'end' }))
    await page.clock.runFor(1000 + 400)
    const number = (await page.locator('[data-act="数値"]').first().boundingBox())!
    expect(number.y).toBeGreaterThanOrEqual(0)
    expect(number.y + number.height).toBeLessThanOrEqual(page.viewportSize()!.height)
  })
}

test('SP の拡大した数値は、白いカードでもほかの色のカードでも、そのカードの色の帯を地にする', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 800)
  const { own, enemy } = units(board)
  const white = { ...own, card: { ...own.card, colors: ['白'] } } as WireCardInstance
  const red = { ...enemy, card: { ...enemy.card, colors: ['赤'] } } as WireCardInstance
  const before = readied(board, white, red)
  await frozen(page, before)
  const begun = effectBegun(before, board.viewer, undefined, 'プレイ')
  const first = statChanged(begun, board.viewer, white.id, 'sp', 500)
  await send(page, arrivalOf(before, begun, first, statChanged(first, board.viewer, red.id, 'sp', 500)))
  await page.clock.runFor(1000 + 400)

  const looks = await page.locator('[data-act="数値"]').evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).backgroundImage))
  expect(looks).toHaveLength(2)
  for (const look of looks) expect(look).toContain('gradient')
  expect(looks[0]).not.toBe(looks[1])
})

test('BP が下がる時は、増減の値の縁を青にする', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 800)
  const { own, enemy } = units(board)
  const before = readied(board, own, enemy)
  await frozen(page, before)
  const begun = effectBegun(before, board.viewer, undefined, 'プレイ')
  await send(page, arrivalOf(before, begun, statChanged(begun, board.viewer, own.id, 'bp', -1500)))
  await page.clock.runFor(1000 + 400)

  const gain = page.locator('[data-act="増減"]').first()
  await expect(gain).toHaveText('−1500')
  expect(await gain.evaluate((node) => getComputedStyle(node).webkitTextStrokeColor)).toBe('rgb(21, 83, 200)')
})

test('数え上げの途中と、効果のダメージの値が飛んでいる途中で飛ばしても、拡大した数値も飛ぶ値も残さない（ADR-0083）', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 800)
  const { own, enemy } = units(board)
  const rival = board.viewer === '先攻' ? '後攻' : '先攻'
  for (const at of [1000 + 900, 1000 + 1750 + 300]) {
    const before = readied(board, own, enemy)
    await frozen(page, before)
    const begun = effectBegun(before, board.viewer, undefined, 'プレイ')
    const raised = statChanged(begun, board.viewer, own.id, 'bp', 2000)
    await send(page, arrivalOf(before, begun, raised, playerDamaged(raised, board.viewer, rival, 500)))
    await page.clock.runFor(at)
    await expect(page.locator('[data-act]').first()).toBeVisible()
    await page.keyboard.press('s')
    await expect(page.locator('.effect-band')).toHaveCount(0)
    await expect(page.locator('[data-act]')).toHaveCount(0)
    await expect(page.locator('.duel .board [data-card-id="効果の自分"] .card__bp')).toHaveText(/5000/)
    await expect(page.locator(`.duel .player--相手 .player__damage strong`)).toHaveText('500')
    await page.clock.resume()
  }
})

test('相手だけが知るカードの名前と識別子は、射影を通して届いた後、帯・属性・読み上げの名前・動く要素のどこにも含まない（#95）', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 800)
  const viewer = board.viewer
  const rival = viewer === '先攻' ? '後攻' : '先攻'
  // 相手の手札にある発生源と、相手が引く山札の 1 番上のカード。どちらも見る人には見えていない。
  const secret = { source: 'エンジン上の相手の手札のカード', drawn: 'エンジン上の相手が引くカード', sourceName: 'テスト・相手だけが知る発生源', drawnName: 'テスト・相手だけが知る引いたカード' }
  const face = (name: string) => defineUnit({ name, level: 1, colors: ['赤'], bp: 1000, sp: 1000 })
  const mine = instantiate({ id: '射影の自分', card: face('テスト・射影の自分'), owner: viewer })
  const empty = emptyDuelState()
  const full: DuelState = {
    ...empty,
    squares: empty.squares.map((cards, at) => (at === (viewer === '先攻' ? 0 : 2) * 3 + 1 ? [mine] : cards)),
    zones: {
      ...empty.zones,
      [rival]: {
        ...empty.zones[rival],
        手札: [instantiate({ id: secret.source, card: face(secret.sourceName), owner: rival })],
        山札: [instantiate({ id: secret.drawn, card: face(secret.drawnName), owner: rival })],
      },
    },
  }
  // 相手が、手札のカードの能力を起動し、山札から 1 枚引いて、自分のユニットに 500 ダメージを与える。解決はエンジンが行う。
  const resolved = resolveEffect(
    full,
    function* (duel) {
      yield* drawCards(rival, 1)
      const [target] = duel.enemies()
      if (target !== undefined) yield* damageUnit(target, 500)
    },
    { controller: rival, via: '起動', source: secret.source, chooser: (candidates) => candidates[0] },
  )
  // サーバと同じく、見る人ごとに追跡の識別子を振り、射影してから通信の形にする。
  const tracked = trackCards(undefined, full, viewer)
  const before = toWire(perspectiveOf(full, viewer, trackingIdOf(tracked))) as WirePerspective
  const after = toWire(perspectiveOf(resolved, viewer, trackingIdOf(trackCards(tracked, resolved, viewer)))) as WirePerspective
  await frozen(page, before)
  await send(page, { perspective: after, phaseBreaks: [], eventBreaks: [], animateFrom: before.log.length })

  const leaks = Object.values(secret)
  for (const at of [0, 500, 1000, 900]) {
    await page.clock.runFor(at)
    // 帯・属性（`data-*`・`key` から作成する属性を含む）・読み上げの名前・動く要素は、どれも文書の中にある。
    const html = await page.evaluate(() => document.body.outerHTML)
    for (const leak of leaks) expect(html, `${at} ミリ秒`).not.toContain(leak)
  }
  // 帯は表示している（効果の帯から、結果の帯まで進んでいる）。
  await expect(page.locator('.duel .effect-band')).not.toHaveCount(0)
})

test('筋書きの補助は、`window` と `visualViewport` に登録した同じ関数を、それぞれ外せる', async ({ browser }) => {
  const { page } = await openDuel(browser, 1280, 800)
  const calls = await page.evaluate(() => {
    const called: string[] = []
    const viewport = window.visualViewport!
    const listener = (event: Event): void => {
      called.push(event.currentTarget === window ? 'window' : 'viewport')
    }
    window.addEventListener('resize', listener)
    viewport.addEventListener('resize', listener)
    window.removeEventListener('resize', listener)
    window.dispatchEvent(new Event('resize'))
    viewport.dispatchEvent(new Event('resize'))
    viewport.removeEventListener('resize', listener)
    viewport.dispatchEvent(new Event('resize'))
    return called
  })
  // `window` から外した後は `window` では呼ばれず、`visualViewport` から外す前の 1 回だけ呼ばれる。
  expect(calls).toEqual(['viewport'])
})

import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import type { WireCardInstance, WirePerspective } from '@revolution/engine'
import { arrivalOf, battleStarted, cardRevealed, deckShuffled, effectBegun, judgmentStarted } from '../src/act-test-support.js'
import { openDuel, show } from './delivered-board.js'
import { releasePlayers } from './players.js'

/*
 * 相手を待っている間の「考え中」（対戦画面の仕様書の「相手を待っている間」）。表示し始める時刻は、画面の時計を止めて、
 * 時刻ごとに確認する。届ける盤面は、先攻・後攻のどちらで始まっても、見る人から見て言える形（自分の優先権）にする。
 */

test.afterEach(releasePlayers)

/** 自分の優先権の盤面。バトルとスマッシュ判定は無い。 */
const mineOf = (board: WirePerspective): WirePerspective => ({ ...board, battles: [], smashJudgments: [], turn: { ...board.turn, priority: board.viewer } })

/** 自分の効果で相手が選んでいる間の盤面を届ける。 */
const opponentChoosing = (page: Page, perspective: WirePerspective): Promise<void> =>
  page.evaluate((message) => window.deliver(message), { kind: '盤面', perspective, phaseBreaks: [], eventBreaks: [], animateFrom: perspective.log.length, actions: [], opponentChoosing: true })

/** 手順の帯の左右の端が画面に収まり、文が帯からはみ出して隠れていない。 */
async function expectInsideViewport(page: Page, band: Locator): Promise<void> {
  const box = (await band.boundingBox())!
  const sizes = await band.evaluate((element) => ({ scrollWidth: element.scrollWidth, clientWidth: element.clientWidth, viewport: document.documentElement.clientWidth }))
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(sizes.viewport)
  expect(sizes.scrollWidth).toBeLessThanOrEqual(sizes.clientWidth)
  const thinking = (await band.locator('.procedure__thinking').boundingBox())!
  expect(thinking.x + thinking.width).toBeLessThanOrEqual(sizes.viewport)
}

async function frozen(page: Page, board: WirePerspective): Promise<void> {
  await show(page, board)
  await expect(page.locator('.board')).toBeVisible()
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 5000))
}

test('PC では、待ち始めて 0.5 秒後に相手の枠に「考え中」を重ね、枠の大きさを変更せず、選び終えたら消す', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 800)
  const mine = mineOf(board)
  await frozen(page, mine)
  const frame = page.locator('.player--相手')
  const before = (await frame.boundingBox())!

  await opponentChoosing(page, mine)
  await expect(page.locator('.controls__priority')).toHaveText(/のターン・相手が選択中$/)
  await page.clock.runFor(450)
  await expect(page.locator('.player__thinking')).toHaveCount(0)
  await page.clock.runFor(100)
  await expect(page.locator('.player--相手 .player__thinking')).toHaveText('考え中')
  await expect(frame).toHaveClass(/player--考え中/)
  expect(await frame.boundingBox()).toEqual(before)
  // 画面の中央（演出の層）と手順の帯には表示しない。
  await expect(page.locator('.overlay-layer .effect-band, .procedure__thinking')).toHaveCount(0)

  // 答えて選び終えた盤面（含まれない盤面）が届いたら消す。
  await show(page, mine)
  await expect(page.locator('.player__thinking')).toHaveCount(0)
  await expect(frame).not.toHaveClass(/player--考え中/)
})

test('0.5 秒より早く選び終えた時は、何も表示しない', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 800)
  const mine = mineOf(board)
  await frozen(page, mine)

  await opponentChoosing(page, mine)
  await page.clock.runFor(400)
  await expect(page.locator('.player__thinking')).toHaveCount(0)
  await show(page, mine)
  await page.clock.runFor(1000)
  await expect(page.locator('.player__thinking')).toHaveCount(0)
})

test('演出の間は表示せず、最新の盤面に追いついてから 0.5 秒後に表示する', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 800)
  const mine = mineOf(board)
  await frozen(page, mine)
  const begun = effectBegun(mine, board.viewer, undefined, 'プレイ')
  const shuffled = deckShuffled(begun, board.viewer)

  await page.evaluate((message) => window.deliver(message), { kind: '盤面', ...arrivalOf(mine, begun, shuffled), actions: [], opponentChoosing: true })
  // 効果の帯（1 秒）と結果の帯（0.9 秒）を見せている間は表示しない。
  await page.clock.runFor(1900 + 450)
  await expect(page.locator('.player__thinking')).toHaveCount(0)
  await page.clock.runFor(800)
  await expect(page.locator('.player__thinking')).toHaveText('考え中')
})

test('スマートフォンでは、手順の帯の場所に「相手 考えています」を表示する', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 375, 740)
  const mine = mineOf(board)
  await frozen(page, mine)

  await opponentChoosing(page, mine)
  await page.clock.runFor(600)
  await expect(page.locator('.procedure--考え中')).toHaveText('相手考えています')
  await expect(page.locator('.player__thinking')).toHaveCount(0)
  await expect(page.locator('.controls .actions__none')).toHaveText('相手の選択を待っています')
})

test('スマートフォンでバトルの途中に相手を待つ時は、手順の帯の文に続けて「考え中」を表示し、帯が画面に収まり、盤面と手札の位置と大きさを変更しない', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 375, 740)
  const card = board.zones[board.viewer].手札.find((each) => each.kind === '見えている' && each.instance.card.type === 'ユニット')
  if (card?.kind !== '見えている') throw new Error('自分の手札にユニットが見えていません')
  const rival = board.viewer === '先攻' ? '後攻' : '先攻'
  const fighter = (id: string, controller: WirePerspective['viewer'], trackingId: number): WireCardInstance =>
    ({ ...card.instance, id, owner: controller, controller, orientation: 'リリース', damage: 0, trackingId })
  const own = fighter('考え中の自分', board.viewer, 70_001)
  const enemy = fighter('考え中の相手', rival, 70_002)
  const before: WirePerspective = { ...mineOf(board), squares: board.squares.map((_, at) => (at === 4 ? [enemy] : [])) }
  await frozen(page, before)
  const boardBox = (await page.locator('.duel .board').boundingBox())!
  const handBox = (await page.locator('.hand--自分').boundingBox())!
  const started = battleStarted(before, own, enemy)
  // バトルの中で、相手が優先権を持っている（相手の操作を待つ）。
  const waiting: WirePerspective = { ...started, turn: { ...started.turn, priority: rival } }
  await page.evaluate((message) => window.deliver(message), { kind: '盤面', ...arrivalOf(before, started, waiting), actions: [] })
  // バトルの開始の演出の間は表示しない。
  await page.clock.runFor(200)
  await expect(page.locator('.procedure__thinking')).toHaveCount(0)

  await page.clock.runFor(2000)
  await expect(page.locator('.duel__center > .procedure--バトル')).toBeVisible()
  await expect(page.locator('.procedure--バトル .procedure__thinking')).toHaveText('考え中')
  await expectInsideViewport(page, page.locator('.duel__center > .procedure--バトル'))
  await expect(page.locator('.procedure--考え中')).toHaveCount(0)
  expect(await page.locator('.duel .board').boundingBox()).toEqual(boardBox)
  expect(await page.locator('.hand--自分').boundingBox()).toEqual(handBox)
})

// 幅 375px で、文の長いスマッシュ判定の帯に続けても、帯が画面の幅に収まる（「相手 考えています」では 403.5px になり、
// 左右に約 14px ずつはみ出していた）。かなを全角の幅で表示する字体（CI の Linux の字体）では、「相手のダメージ・」の
// ままだと「考え中」でも 405.7px になり、はみ出していた。
test('スマートフォンでスマッシュ判定の途中に相手を待つ時は、「のダメージ」を外した手順の帯の文に続けて「考え中」を表示し、帯が画面に収まる', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 375, 740)
  const card = board.zones[board.viewer].手札.find((each) => each.kind === '見えている')
  if (card?.kind !== '見えている') throw new Error('自分の手札にカードが見えていません')
  const rival = board.viewer === '先攻' ? '後攻' : '先攻'
  const before: WirePerspective = { ...mineOf(board), damage: { ...board.damage, [rival]: 2000 } }
  await frozen(page, before)
  const boardBox = (await page.locator('.duel .board').boundingBox())!
  const handBox = (await page.locator('.hand--自分').boundingBox())!
  const revealed = cardRevealed(judgmentStarted(before, rival), { ...card.instance, id: '考え中のめくったカード', owner: rival, controller: rival }, 70_101)
  // 相手のスマッシュ判定の希望ステップで、相手が優先権を持っている（相手の操作を待つ）。
  const waiting: WirePerspective = { ...revealed, turn: { ...revealed.turn, priority: rival } }
  await page.evaluate((message) => window.deliver(message), { kind: '盤面', ...arrivalOf(before, waiting), actions: [] })
  await page.clock.runFor(10_000)

  const band = page.locator('.duel__center > .procedure--スマッシュ判定')
  // 隠した要素の文を含めないように、表示されている文（innerText）で比べる。
  await expect(band).toHaveText(/^スマッシュ\s*相手・第1希望ステップ\s*1／2 枚目\s*考え中$/, { useInnerText: true })
  await expect(band.locator('.procedure__thinking')).toHaveText('考え中')
  await expectInsideViewport(page, band)
  expect(await page.locator('.duel .board').boundingBox()).toEqual(boardBox)
  expect(await page.locator('.hand--自分').boundingBox()).toEqual(handBox)
})

// 回復ステップの後は、非アクティブプレイヤーが優先権を獲得する（総合ルール 第3部 第18章 1）。自分のターンに相手が
// ダメージを受けた判定では、回復の直後に相手を待つ。かなを全角の幅で表示する字体（CI の Linux の字体）では、
// 「7000 回復 → 7 枚めくる」のままだと「のダメージ」を外しても 409.3px になり、はみ出していた。
test('スマートフォンで相手の回復ステップに相手を待つ時は、回復する量を外して「7 枚めくる」だけにした手順の帯に続けて「考え中」を表示し、帯が画面に収まる', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 375, 740)
  const rival = board.viewer === '先攻' ? '後攻' : '先攻'
  // 桁と枚数がいちばん長くなる 7000（7 枚めくる）で確かめる。
  const before: WirePerspective = { ...mineOf(board), damage: { ...board.damage, [rival]: 7000 } }
  await frozen(page, before)
  const started = judgmentStarted(before, rival)
  const waiting: WirePerspective = { ...started, turn: { ...started.turn, priority: rival } }
  await page.evaluate((message) => window.deliver(message), { kind: '盤面', ...arrivalOf(before, waiting), actions: [] })
  await page.clock.runFor(10_000)

  const band = page.locator('.duel__center > .procedure--スマッシュ判定')
  await expect(band).toHaveText(/^スマッシュ\s*相手・回復ステップ\s*7 枚めくる\s*考え中$/, { useInnerText: true })
  await expectInsideViewport(page, band)
})

test('PC の回復ステップの手順の帯は、回復する量とめくる枚数の両方を表示する', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 800)
  const rival = board.viewer === '先攻' ? '後攻' : '先攻'
  const before: WirePerspective = { ...mineOf(board), damage: { ...board.damage, [rival]: 2000 } }
  await frozen(page, before)
  const started = judgmentStarted(before, rival)
  await page.evaluate((message) => window.deliver(message), { kind: '盤面', ...arrivalOf(before, started), actions: [] })
  await page.clock.runFor(10_000)

  await expect(page.locator('.procedure--スマッシュ判定').first()).toHaveText(/相手のダメージ・回復ステップ\s*2000 回復 → 2 枚めくる/, { useInnerText: true })
})

/** 相手が優先権を持つ盤面（相手の操作を待つ）を届ける。新しいサーバと同じく、途中の盤面の並びを付ける。 */
const opponentActing = (page: Page, perspective: WirePerspective): Promise<void> =>
  page.evaluate((message) => window.deliver(message), { kind: '盤面', perspective, phaseBreaks: [], eventBreaks: [], animateFrom: perspective.log.length, actions: [] })

const theirsOf = (board: WirePerspective): WirePerspective => {
  const mine = mineOf(board)
  return { ...mine, turn: { ...mine.turn, priority: board.viewer === '先攻' ? '後攻' : '先攻' } }
}

test('待ち続けている間に同じ盤面が 0.4 秒と 0.6 秒に届き直しても、「考え中」は途切れない', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 800)
  await frozen(page, mineOf(board))
  const theirs = theirsOf(board)
  const badge = page.locator('.player--相手 .player__thinking')

  await opponentActing(page, theirs)
  await page.clock.runFor(400)
  await opponentActing(page, theirs)
  await expect(badge).toHaveCount(0)
  await page.clock.runFor(110)
  await expect(badge).toHaveText('考え中')
  await page.clock.runFor(90)
  await opponentActing(page, theirs)
  // 届き直した直後も、その後も、出たままである。
  await expect(badge).toHaveText('考え中')
  await page.clock.runFor(600)
  await expect(badge).toHaveText('考え中')
})

test('ボタンモードでも、自分の効果で相手が選んでいる間は、行える手の欄で相手の選択を待っていると案内する', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 800)
  const mine = mineOf(board)
  await frozen(page, mine)
  await page.getByRole('group', { name: '操作のしかた' }).getByRole('button', { name: 'ボタン' }).click()

  await opponentChoosing(page, mine)
  await expect(page.locator('.controls .actions__none')).toHaveText('相手の選択を待っています')
})

test('動きを減らす設定の端末では、枠を光らせたままにし、点を動かさない', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 800)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await frozen(page, mineOf(board))

  await opponentActing(page, theirsOf(board))
  await page.clock.runFor(600)
  const frame = page.locator('.player--相手')
  await expect(frame).toHaveClass(/player--考え中/)
  const styles = await frame.evaluate((element) => {
    const dot = element.querySelector('.thinking-dots i')
    return { frame: getComputedStyle(element).animationName, shadow: getComputedStyle(element).boxShadow, dot: dot === null ? 'なし' : getComputedStyle(dot).animationName }
  })
  expect(styles.frame).toBe('none')
  expect(styles.shadow).not.toBe('none')
  expect(styles.dot).toBe('none')
})

test('タブを裏に回して時計が飛んだ後、表に戻ると、時計どおりに「考え中」を表示する', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 800)
  await frozen(page, mineOf(board))

  await opponentActing(page, theirsOf(board))
  // 裏に回っている間はタイマーが間引かれる。時計を 2 秒飛ばし（期限の来たタイマーは 1 度だけ動く）、表に戻ったことを知らせる。
  await page.clock.fastForward(2000)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(page.locator('.player--相手 .player__thinking')).toHaveText('考え中')
})

test('演出を飛ばした時は、飛ばした時刻から 0.5 秒後に表示する', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 800)
  const mine = mineOf(board)
  await frozen(page, mine)
  const begun = effectBegun(mine, board.viewer, undefined, 'プレイ')
  const shuffled = deckShuffled(begun, board.viewer)
  const theirs: WirePerspective = { ...shuffled, turn: { ...shuffled.turn, priority: theirsOf(board).turn.priority } }
  const badge = page.locator('.player--相手 .player__thinking')

  await page.evaluate((message) => window.deliver(message), { kind: '盤面', ...arrivalOf(mine, begun, theirs), actions: [] })
  await page.clock.runFor(300)
  await page.keyboard.press('s')
  await page.clock.runFor(450)
  await expect(badge).toHaveCount(0)
  await page.clock.runFor(100)
  await expect(badge).toHaveText('考え中')
})

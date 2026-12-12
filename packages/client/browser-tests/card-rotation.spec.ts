import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { Orientation, WireChoice, WirePerspective } from '@revolution/engine'
import { join, releasePlayers } from './players.js'
import { SCENARIO_SERVER } from './servers.js'

/*
 * 対戦画面のカードの向きの回転と、エネルギー・スマッシュの並び（ADR-0080、対戦画面の仕様書）。枚数と向きを好きに
 * 決定できるように、サーバから届いた盤面を書き換えて、画面に届ける。
 */

test.afterEach(releasePlayers)

declare global {
  interface Window {
    /** 対戦サーバから届いたものとして、メッセージを画面に渡す。 */
    deliver: (message: unknown) => void
    /** 画面が対戦サーバへ送ったメッセージ。 */
    sent: string[]
  }
}

/** CPU 戦を始め、演出が済んでサーバから何も届かなくなった所で、自分の優先権の盤面を返す。 */
async function startDuel(page: Page): Promise<WirePerspective> {
  await page.getByRole('button', { name: 'CPUと対戦する' }).click()
  await expect(page.locator('.duel')).toBeVisible()
  await expect(async () => {
    if ((await page.locator('.skip-animation').count()) > 0) await page.keyboard.press('s')
    await expect(page.locator('.actions__list button').first()).toBeVisible({ timeout: 500 })
  }).toPass()
  const boards = await page.evaluate(() =>
    window.handled.map((data) => JSON.parse(data) as { kind: string; perspective?: unknown }).filter(({ kind }) => kind === '盤面'),
  )

  return boards.at(-1)!.perspective as WirePerspective
}

async function openDuel(browser: Parameters<typeof join>[0], width: number, height: number): Promise<{ page: Page; board: WirePerspective }> {
  const page = await join(browser, SCENARIO_SERVER, {
    viewport: { width, height },
    prepare: async (opened) => {
      // 対戦の途中で画面の時計を差し替えると、経過時間の起点がずれて、済んだ演出が途中に戻る。開く前に差し替える。
      await opened.clock.install()
      await opened.addInitScript(() => {
        const Original = window.WebSocket
        window.sent = []
        window.WebSocket = class extends Original {
          constructor(url: string | URL, protocols?: string | string[]) {
            super(url, protocols)
            // 差し替えた盤面を届けた後は、サーバからの続きを画面に渡さない。元の盤面に戻ってしまうためである。
            let replaced = false
            this.addEventListener('message', (event) => {
              if (replaced && event.isTrusted) event.stopImmediatePropagation()
            })
            window.deliver = (message) => {
              replaced = true
              this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) }))
            }
          }

          override send(data: string): void {
            window.sent.push(data)
            super.send(data)
          }
        }
      })
    },
  })

  return { page, board: await startDuel(page) }
}

/** 両者のエネルギーとスマッシュを、渡した向きの並びに差し替えた盤面。 */
function withOriented(board: WirePerspective, energies: readonly Orientation[], smashes: readonly Orientation[]): WirePerspective {
  const face = board.zones[board.viewer].手札.find((card) => card.kind === '見えている')!
  if (face.kind !== '見えている') throw new Error('自分の手札が見えていません')
  const sideOf = (player: '先攻' | '後攻', base: number): WirePerspective['zones']['先攻'] => ({
    ...board.zones[player],
    エネルギーゾーン: energies.map((orientation, index) => ({
      kind: '見えている',
      instance: { ...face.instance, id: `${player}の見本${index}`, owner: player, controller: player, orientation },
      trackingId: base + index,
    })),
    スマッシュゾーン: smashes.map((orientation, index) => ({ kind: '見えていない', orientation, trackingId: base + 100 + index })),
  })

  return { ...board, zones: { 先攻: sideOf('先攻', 10_000), 後攻: sideOf('後攻', 20_000) } }
}

const all = (count: number, orientation: Orientation): readonly Orientation[] => Array.from({ length: count }, () => orientation)

async function show(page: Page, perspective: WirePerspective, animateFrom = perspective.log.length): Promise<void> {
  await page.evaluate((message) => window.deliver(message), { kind: '盤面', perspective, phaseBreaks: [], animateFrom, actions: [] })
}

/** カードの位置（枠の左端）と、面の左右の端・置き場の枠の左右の端。 */
function layoutOf(page: Page, zone: 'エネルギーゾーン' | 'スマッシュゾーン', whose: '自分' | '相手') {
  return page.locator(`.strip--${whose} .zone--${zone}`).evaluate((node) => {
    const frame = node.getBoundingClientRect()
    const cards = [...node.querySelectorAll<HTMLElement>('.card')]
    const faces = cards.map((card) => card.querySelector('.card__face')!.getBoundingClientRect())
    return {
      lefts: cards.map((card) => card.getBoundingClientRect().left),
      width: cards[0]!.getBoundingClientRect().width,
      faceLeft: Math.min(...faces.map((face) => face.left)),
      faceRight: Math.max(...faces.map((face) => face.right)),
      frameLeft: frame.left,
      frameRight: frame.right,
    }
  })
}

for (const width of [1280, 1440]) {
  test(`幅 ${width}px で、エネルギー・スマッシュのカードは、向きが変化しても位置が変化せず、横向きの面が枠からはみ出さない`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, width, 900)

    for (const { energies, smashes } of [{ energies: 3, smashes: 2 }, { energies: 13, smashes: 6 }]) {
      await show(page, withOriented(board, all(energies, 'リリース'), all(smashes, 'リリース')))
      await expect(page.locator('.strip--自分 .zone--エネルギーゾーン .card')).toHaveCount(energies)
      for (const whose of ['自分', '相手'] as const) {
        const upright = {
          energy: await layoutOf(page, 'エネルギーゾーン', whose),
          smash: await layoutOf(page, 'スマッシュゾーン', whose),
        }
        // 収まる枚数なら、隣のカードとの間隔はカードの幅と同じになる。
        if (energies === 3) expect(upright.energy.lefts[1]! - upright.energy.lefts[0]!).toBeCloseTo(upright.energy.width, 0)

        const oneTurned = withOriented(board, ['リリース', 'フリーズ', ...all(energies - 2, 'リリース')], ['フリーズ', ...all(smashes - 1, 'リリース')])
        for (const turned of [oneTurned, withOriented(board, all(energies, 'フリーズ'), all(smashes, 'フリーズ'))]) {
          await show(page, turned)
          await expect(page.locator('.card--回転中')).toHaveCount(0)
          for (const [zone, before] of [['エネルギーゾーン', upright.energy], ['スマッシュゾーン', upright.smash]] as const) {
            const now = await layoutOf(page, zone, whose)
            now.lefts.forEach((left, index) => expect(left).toBeCloseTo(before.lefts[index]!, 1))
            expect(now.faceLeft).toBeGreaterThanOrEqual(now.frameLeft)
            expect(now.faceRight).toBeLessThanOrEqual(now.frameRight)
          }
        }
        await show(page, withOriented(board, all(energies, 'リリース'), all(smashes, 'リリース')))
        await expect(page.locator('.card--回転中')).toHaveCount(0)
      }
    }
  })
}

/** 自分のエネルギーの面の角度（度）。 */
const anglesOf = (page: Page): Promise<readonly number[]> =>
  page.locator('.strip--自分 .zone--エネルギーゾーン .card__face').evaluateAll((faces) =>
    faces.map((face) => {
      const { transform } = getComputedStyle(face)
      if (transform === 'none') return 0
      const matrix = new DOMMatrix(transform)
      return Math.round((Math.atan2(matrix.b, matrix.a) * 180) / Math.PI)
    }),
  )

/** 回っているカードの `animation` を、回り始めてから `ms` の所で止める。 */
async function holdRotationsAt(page: Page, ms: number): Promise<void> {
  await page.evaluate((time) => {
    for (const animation of document.getAnimations()) {
      if (animation instanceof CSSAnimation && animation.animationName.startsWith('card-')) {
        animation.pause()
        animation.currentTime = time
      }
    }
  }, ms)
}

test('向きが変化したカードの面は、フリーズなら 0 度から 90 度へ、リリースなら 90 度から 0 度へ、同じ道筋を 0.4 秒で回る', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 900)
  await show(page, withOriented(board, ['リリース', 'フリーズ'], []))
  await expect(page.locator('.strip--自分 .zone--エネルギーゾーン .card')).toHaveCount(2)
  expect(await anglesOf(page)).toEqual([0, 90])

  // 画面の時計を止めて、回っている状態のまま測る。
  await page.clock.pauseAt(new Date(Date.now() + 1000))
  await show(page, withOriented(board, ['フリーズ', 'リリース'], []))
  await expect(page.locator('.strip--自分 .card--回転中')).toHaveCount(2)

  const durations = await page
    .locator('.strip--自分 .card--回転中 .card__face')
    .evaluateAll((faces) => faces.map((face) => getComputedStyle(face).animationDuration))
  expect(durations).toEqual(['0.4s', '0.4s'])
  await holdRotationsAt(page, 0)
  expect(await anglesOf(page)).toEqual([0, 90])
  await holdRotationsAt(page, 100)
  const [freezing, releasing] = await anglesOf(page)
  expect(freezing).toBeGreaterThan(0)
  expect(freezing).toBeLessThan(90)
  expect(releasing).toBe(90 - freezing!)
  await holdRotationsAt(page, 399.9)
  expect(await anglesOf(page)).toEqual([90, 0])

  await page.clock.runFor(400)
  await expect(page.locator('.card--回転中')).toHaveCount(0)
  expect(await anglesOf(page)).toEqual([90, 0])
})

test('回っている間に次の 1 枚の向きが変化しても、回りかけのカードの animation は作成し直されない', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 900)
  await show(page, withOriented(board, all(2, 'リリース'), []))
  await expect(page.locator('.strip--自分 .zone--エネルギーゾーン .card')).toHaveCount(2)
  await page.clock.pauseAt(new Date(Date.now() + 1000))
  await show(page, withOriented(board, ['フリーズ', 'リリース'], []))
  const started = await page.locator('.strip--自分 .card--回転中 .card__face').evaluateHandle((face) => face.getAnimations()[0])

  await page.clock.runFor(150)
  await show(page, withOriented(board, all(2, 'フリーズ'), []))

  await expect(page.locator('.strip--自分 .card--回転中')).toHaveCount(2)
  expect(await started.evaluate((animation) => animation === document.querySelector('.strip--自分 .zone--エネルギーゾーン .card__face')!.getAnimations()[0])).toBe(true)
})

test('コストの 1 枚目が回っている間に、2 枚目のエネルギーを押して払える', async ({ browser }) => {
  const { page, board } = await openDuel(browser, 1280, 900)
  await show(page, withOriented(board, all(3, 'リリース'), []))
  await expect(page.locator('.strip--自分 .zone--エネルギーゾーン .card')).toHaveCount(3)
  await page.clock.pauseAt(new Date(Date.now() + 1000))
  await show(page, withOriented(board, ['フリーズ', 'リリース', 'リリース'], []))
  const choice: WireChoice = {
    player: board.viewer,
    purpose: 'プレイのコスト',
    mayDecline: false,
    answered: 1,
    mayGoBack: true,
    mayCancel: true,
    candidates: [1, 2].map((index) => ({ kind: '見えている', card: `${board.viewer}の見本${index}` })),
  }
  await page.evaluate((message) => {
    window.deliver(message)
    window.sent.length = 0
  }, { kind: '選んでほしい', choice })

  // 画面の時計も CSS の animation も止めて、1 枚目が回っている途中で押す。
  await holdRotationsAt(page, 100)
  const [turning] = await anglesOf(page)
  expect(turning).toBeGreaterThan(0)
  expect(turning).toBeLessThan(90)
  await page.locator('.strip--自分 .zone--エネルギーゾーン .card').nth(1).click()

  await expect(page.locator('.strip--自分 .card--回転中')).toHaveCount(1)
  expect(await page.evaluate(() => window.sent.map((data) => JSON.parse(data) as unknown))).toEqual([{ kind: '選ぶ', answer: 0 }])
})

for (const width of [1280, 375]) {
  test(`幅 ${width}px で、リリースフェイズの途中に S を押すと、回りかけの向きも、フリーズの向き・枚数も残らない`, async ({ browser }) => {
    const { page, board } = await openDuel(browser, 1280, 800)
    await page.setViewportSize({ width, height: 800 })
    const { viewer } = board
    const rival = viewer === '先攻' ? '後攻' : '先攻'
    const before = withOriented(board, all(5, 'フリーズ'), all(2, 'フリーズ'))
    await show(page, before)
    const released = withOriented(board, all(5, 'リリース'), all(2, 'リリース'))
    const turn = board.turn.number + 1
    const log: WirePerspective['log'] = [
      ...board.log,
      { during: [], event: { kind: '進行が変わった', from: { turn: turn - 1, active: rival, phase: 'リカバリーフェイズ' }, to: { turn, active: viewer, phase: 'リリースフェイズ' } } },
      { during: [], event: { kind: 'リリースした', player: viewer, released: [{ zone: 'エネルギーゾーン', count: 5, cards: [] }] } },
    ]
    await page.clock.pauseAt(new Date(Date.now() + 1000))
    await show(page, { ...released, zones: { ...released.zones, [rival]: before.zones[rival] }, log }, board.log.length)
    // PC では 7 枚なので 0.1 秒ずつずれ、0.7 秒には 3 枚目が回り始めている。スマートフォンの枚数は 0.5 秒に一度に
    // 切り替わるので、その前に押す。
    await page.clock.runFor(width === 375 ? 400 : 700)

    const zones = ['エネルギーゾーン', 'スマッシュゾーン'].map((zone) => page.locator(`.strip--自分 .zone--${zone}`))
    for (const [at, zone] of zones.entries()) {
      if (width === 375) await expect(zone.locator('.zone__summary')).toHaveAttribute('aria-label', at === 0 ? /うちフリーズ 5/ : /うちフリーズ 2/)
      else await expect(zone.locator('.card--フリーズ')).toHaveCount(2)
    }

    await page.keyboard.press('s')

    await expect(page.locator('.card--回転中')).toHaveCount(0)
    for (const zone of zones) {
      if (width === 375) await expect(zone.locator('.zone__summary')).toHaveAttribute('aria-label', /うちフリーズ 0/)
      else await expect(zone.locator('.card--フリーズ')).toHaveCount(0)
    }
    if (width !== 375) expect(await anglesOf(page)).toEqual([0, 0, 0, 0, 0])
  })
}

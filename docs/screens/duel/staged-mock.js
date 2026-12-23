/*
 * 見本：フェイズの中の演出（仕様書の「効果の帯と結果の帯」から「相手を待っている間」まで）。
 *
 * index.html の本体のスクリプトの後に読み込む。見本は「表示切り替え」の一覧で選ぶ。選ぶとページを開き直すので、
 * 盤面はいつも同じ状態から始まる。URL で直接開く時は `?staged=<見本の名前>` を付ける。
 *
 * - `&still`: 動きを減らす設定の見え方にする（端末の設定を変更せずに見る）
 * - `&at=<ミリ秒>`: その瞬間で止める。手を選ぶ見本は、選ぶところで止まる
 *
 * 長さは、どれもミリ秒。仕様書の値と同じにする。
 */
(() => {
const MS = {
  banner: { start: 1500, count: 500, end: 1000, slide: 300 },
  band: { heading: 1000, result: 900, enter: 250, push: 700, fade: 250 },
  tally: { grow: 200, gain: 720, count: 600, total: 1750, shrink: 180 },
  smash: { back: 180, dash: 270, touch: 70, home: 330, gain: 480, settle: 450 },
  reveal: { move: 300, show: 800, toZone: 250, rest: 150, flip: 300 },
  battle: { zoom: 250, step: 600, quiet: 300, clash: 300, number: 800, none: 1000 },
  fall: { move: 500, step: 120, spread: 500, dim: 300 },
  think: 500,
}
const SIZE = { card: () => (phone.matches ? 19 : 30), player: () => (phone.matches ? 30 : 46) }
const TRAP_SCALE = () => (phone.matches ? 2 : 1.8)
const DAMAGE = '#d81428'
const BATTLE_STEPS = ['第1バトルステップ', '第1ダメージステップ', '第2バトルステップ', '第2ダメージステップ', 'バトル終了ステップ']
const other = (whose) => (whose === '自分' ? '相手' : '自分')

Object.assign(cards, {
  見本・暁の導き手: { lv: 2, color: '白', kind: 'ユニット', bp: 2000, sp: 1000, stars: 1, keywords: ['希望'], traits: '羽人・♀', move: ['上'], text: ['希望（キーワード能力）敵を 1 枚選び、3500 ダメージを与える。'] },
  見本・身代わり人形: { lv: 3, color: '青', kind: 'ユニット', bp: 5000, sp: 500, traits: 'ロボット', move: ['上'], text: ['【自】このユニットがバトルダメージを受けた時、このユニットを捨札に置く。'] },
  見本・返り討ちの罠: { lv: 2, color: '緑', kind: 'トラップ', trigger: { kind: '攻撃' }, text: ['《攻撃された時》攻撃した敵を捨札に置く。'] },
  見本・凍える罠: { lv: 2, color: '青', kind: 'トラップ', trigger: { kind: '攻撃' }, text: ['《攻撃された時》敵を 1 枚選び、フリーズする。'] },
  見本・勇敢な見習い: { lv: 2, color: '黒', kind: 'ユニット', bp: 2500, sp: 1000, keywords: ['勇気'], traits: '騎士・♀', move: ['上'], text: ['勇気－5000（キーワード能力）'] },
})

const params = new URLSearchParams(location.search)
const still = reducedMotion.matches || params.has('still')
const stopAt = params.has('at') ? Number(params.get('at')) : undefined

// ---- 時計 ----
// 予定は時刻の順に 1 つずつ動かす。`now` は、動かしている予定の時刻
let now = 0
let begunAt
let timer
let running = false
const plans = []
const motions = []
const clock = () => performance.now() - begunAt
function at(time, act) {
  const index = plans.findIndex((each) => each.time > time)
  plans.splice(index === -1 ? plans.length : index, 0, { time, act })
  if (!running) wake()
}
function wake() {
  clearTimeout(timer)
  if (begunAt !== undefined && plans.length > 0 && stopAt === undefined) timer = setTimeout(() => runUntil(clock()), Math.max(0, plans[0].time - clock()))
}
function runUntil(time) {
  running = true
  while (plans.length > 0 && plans[0].time <= time) {
    const plan = plans.shift()
    now = plan.time
    if (stopAt !== undefined) holdMotions(now)
    plan.act()
  }
  running = false
  if (stopAt !== undefined) holdMotions(stopAt)
  else wake()
}
function holdMotions(time) {
  for (const { animation, from } of motions) if (animation.playState !== 'idle') animation.currentTime = Math.max(0, time - from)
}
// 手を待っていた後に、押した時刻から続ける
function resume(next) {
  now = clock()
  next(now)
}

// 途中の値を付けた動き。`fade` は、動きを減らす設定でも使う（濃さだけが変化するもの）
function fade(node, frames, duration, options = {}) {
  const animation = node.animate(frames, { duration, fill: 'both', easing: 'cubic-bezier(.2,.7,.3,1)', ...options })
  motions.push({ animation, from: now })
  if (stopAt !== undefined) animation.pause()
  else animation.currentTime = Math.max(0, clock() - now)
  return animation
}
// 場所や大きさが変化する動き。動きを減らす設定では、すぐに最後の状態にする
const glide = (node, frames, duration, options) => fade(node, still ? [frames.at(-1), frames.at(-1)] : frames, still ? 1 : duration, options)
// 行って戻る動き。終わったら何も残さない
function shake(node, frames, duration, options) {
  if (still) return
  const animation = fade(node, frames, duration, options)
  at(now + duration, () => animation.cancel())
}
const shiver = (node) => shake(node, [{ translate: '0 0' }, { translate: '-5px 0' }, { translate: '5px 0' }, { translate: '-3px 0' }, { translate: '0 0' }], 350)

// 段階の並び。段階は、終わる時刻を返す。手を待つ段階は何も返さず、選ばれた時に `next` を呼ぶ
function sequence(steps, time) {
  if (steps.length === 0) return
  const [first, ...rest] = steps
  at(time, () => {
    const end = first(now, (later) => sequence(rest, later))
    if (end !== undefined) sequence(rest, end)
  })
}

// ---- 置き場 ----
const $ = (selector) => document.querySelector(selector)
const make = (tag, className, html = '') => Object.assign(document.createElement(tag), { className, innerHTML: html })
const flights = make('div', 'draw-flights')
const bands = make('div', 'bands')
const strip = $('.procedure')
const phases = $('.phases')
const phasesBefore = phases.innerHTML
const square = (area, line) => document.querySelectorAll(`.board .square--${area}`)['左中右'.indexOf(line)]
const units = (whose) => [...document.querySelectorAll('.board .square > .card')].filter((node) => whose === undefined || node.dataset.whose === whose)
const player = (whose) => $(`.player--${whose}`)
const damageOf = (whose) => player(whose).querySelector('.player__damage strong')
const smashZone = (whose) => $(`.group--${whose} .zone--スマッシュ`)
const deckOf = (whose) => [...document.querySelectorAll('.board .zone--山札')].find((node) => (node === ownDeck) === (whose === '自分'))
const trapZone = (whose) => document.querySelectorAll('.board .zone--トラップ')[whose === '自分' ? 1 : 0]
const discardButton = (whose) => $(`.drawer--${whose} button[aria-label*="捨札（"]`)

function middle(node) {
  const box = node.getBoundingClientRect()
  return { x: box.left + box.width / 2, y: box.top + box.height / 2, w: box.width }
}
function fly(face, width, z = 1) {
  const node = make('div', 'draw-flights__card')
  node.style.setProperty('--flight-width', `${width}px`)
  node.style.zIndex = z
  face.removeAttribute('tabindex')
  face.style.visibility = ''
  node.append(face)
  flights.append(node)
  return node
}
// 中心が (x, y)、幅が w になる変形。`squash` は、裏返す時に横に縮める割合
function pose(node, { x, y, w }, { squash = 1, turn = 0 } = {}) {
  const scale = w / node.offsetWidth
  return { transform: `translate(${x}px, ${y}px) rotate(${turn}deg) scale(${scale * squash}, ${scale}) translate(${-node.offsetWidth / 2}px, ${-node.offsetHeight / 2}px)` }
}
function addCount(zoneNode, delta) {
  const title = zoneNode.querySelector('.zone__title')
  for (const text of title.querySelectorAll('span')) text.textContent = text.textContent.replace(/\d+/, (count) => Number(count) + delta)
}
function setDamage(node, value) {
  node.dataset.damage = value
  node.querySelector('.card__damage')?.remove()
  node.querySelector('.card__face').append(Object.assign(make('span', 'card__damage'), { textContent: `ダメージ ${value}` }))
}
function ring(node, color, duration) {
  node.style.setProperty('--ring', color)
  node.classList.add('card--光る')
  at(now + duration, () => node.classList.remove('card--光る'))
}

// ---- 見出しの帯（橙） ----
// 後の帯も、場所は最初から空けておく（`delay` の間は見えないだけにする）
function banner(text, duration, { small = false, delay = 0 } = {}) {
  const node = Object.assign(make('p', `transition-banner${small ? ' transition-banner--後' : ''}`), { textContent: text })
  bands.append(node)
  const edge = MS.banner.slide / duration
  const away = (x) => ({ opacity: 0, ...(still ? {} : { transform: `translateX(${x}%)` }) })
  const here = { opacity: 1, ...(still ? {} : { transform: 'none' }) }
  fade(node, [{ ...away(60), easing: 'ease-out' }, { ...here, offset: edge }, { ...here, offset: 1 - edge, easing: 'ease-in' }, away(-60)], duration, { easing: 'linear', delay })
  at(now + delay + duration, () => node.remove())
}

// ---- 効果の帯と結果の帯 ----
let currentBand
// 中央エリアと味方エリアの境目。拡大したバトルがある間は、その枠のすぐ下（収まらなければ、すぐ上）
function bandTop(node) {
  const height = node.offsetHeight
  const board = $('.board').getBoundingClientRect()
  if (stage?.open) {
    const frame = stage.frame()
    const below = frame.bottom + 10
    if (below + height <= board.bottom + 60) return below
    return frame.top - height - 10 - (phone.matches ? 0 : strip.offsetHeight + 8)
  }
  const line = (square('中央エリア', '中').getBoundingClientRect().bottom + square('味方エリア', '中').getBoundingClientRect().top) / 2
  const visible = Number.isFinite(line) && line > height / 2 && line < innerHeight - height / 2
  return (visible ? line : innerHeight / 2) - height / 2
}
function dismissBand(up) {
  if (currentBand === undefined) return
  const node = currentBand
  currentBand = undefined
  const duration = up ? MS.band.push : MS.band.fade
  if (up && !still) fade(node, [{ opacity: 1, transform: 'none' }, { opacity: 0.75, transform: `translateY(${-up}px)`, offset: 0.35 }, { opacity: 0, transform: `translateY(${-up - node.offsetHeight * 0.4}px)` }], duration)
  else fade(node, [{ opacity: 1 }, { opacity: 0 }], MS.band.fade)
  at(now + duration, () => node.remove())
}
function band(whose, text, heading = false) {
  const node = make('p', `effect-band effect-band--${whose}${heading ? ' effect-band--見出し' : ''}`)
  if (heading) node.append(Object.assign(make('span', 'effect-band__whose'), { textContent: whose }))
  node.append(text)
  bands.append(node)
  node.style.top = `${bandTop(node)}px`
  const before = currentBand
  dismissBand(before === undefined ? 0 : (before.offsetHeight + node.offsetHeight) / 2 + 4)
  fade(node, [{ opacity: 0, ...(still || before === undefined ? {} : { transform: `translateY(${node.offsetHeight}px)` }) }, { opacity: 1, ...(still || before === undefined ? {} : { transform: 'none' }) }], MS.band.enter)
  currentBand = node
}
addEventListener('resize', () => {
  if (currentBand !== undefined) currentBand.style.top = `${bandTop(currentBand)}px`
})
// 効果 1 つの解決。結果は、帯の文と、その時に起こす動き。倒れるユニットは、全部の結果の後にまとめて動かす
function effect(whose, heading, results, { fallen = () => [], lead = [] } = {}) {
  return [
    (time) => { band(whose, heading, true); return time + MS.band.heading },
    ...lead,
    ...results.map(({ text, act, duration = MS.band.result }, index) => (time) => {
      band(whose, typeof text === 'function' ? text() : text)
      act?.()
      if (index === results.length - 1) at(time + duration, () => dismissBand(0))
      return time + duration
    }),
    (time) => {
      if (results.length === 0) dismissBand(0)
      const nodes = fallen()
      return nodes.length === 0 ? time + MS.band.fade : fall(nodes, time + MS.fall.dim) + 200
    },
  ]
}

// ---- ダメージの数字 ----
// `zoomed` は、拡大したバトルの枠の中のユニットの数字（大きく表示する）
function blow(node, text, { total, lasts = MS.battle.number, zoomed = false, color } = {}) {
  ring(node, color ?? DAMAGE, 450)
  if (total !== undefined) {
    setDamage(node, total)
    const pair = stage?.pairs.find((each) => each.zoomed === node)
    if (pair) setDamage(pair.original, total)
  }
  const { x, y } = middle(node)
  const label = Object.assign(make('div', `blow${zoomed ? ' blow--拡大' : ''}`), { textContent: text })
  label.style.left = `${x}px`
  label.style.top = `${y}px`
  flights.append(label)
  const big = (scale) => (still ? {} : { transform: `scale(${scale})` })
  fade(label, [{ opacity: 0, ...big(1.8) }, { opacity: 1, ...big(1), offset: 0.2 }, { opacity: 1, ...big(1), offset: 0.85 }, { opacity: 0, ...big(0.95) }], lasts)
  shiver(node)
  at(now + lasts, () => label.remove())
}

// ---- 捨札に置かれるユニット ----
// スマートフォンでは捨札の束が盤面に無いので、画面の端の「捨札」のつまみへ動かす
function pileSpot(whose) {
  if (phone.matches) return { ...middle(discardButton(whose)), w: 24 }
  return middle($(`.group--${whose} .zone--捨札 .pile .card, .group--${whose} .zone--捨札 .pile .zone__empty`))
}
function arrive(name, whose) {
  const pileNode = $(`.group--${whose} .zone--捨札 .pile`)
  addCount(pileNode.closest('.zone'), 1)
  const badge = pileNode.querySelector('.pile__count')
  if (badge) badge.textContent = Number(badge.textContent) + 1
  pileNode.querySelector('.card, .zone__empty').replaceWith(card(name, whose))
  const count = discardButton(whose)?.querySelector('strong')
  if (count) count.textContent = Number(count.textContent) + 1
}
// 持ち主ごとに 0.12 秒ずつずらす（ずれの合計は 0.5 秒まで）。同じスクエアから動く 2 枚は、持ち主が違っても必ずずらす
function fallTimes(nodes) {
  const times = new Map()
  const count = { 自分: 0, 相手: 0 }
  const squareOf = (node) => stage?.pairs.find((each) => each.zoomed === node)?.original.parentElement ?? node.parentElement
  for (const node of nodes) {
    const { whose } = node.dataset
    const size = nodes.filter((each) => each.dataset.whose === whose).length
    const own = Math.min(MS.fall.step, MS.fall.spread / Math.max(size - 1, 1)) * count[whose]++
    const beside = nodes.find((each) => times.has(each) && squareOf(each) === squareOf(node))
    times.set(node, beside && Math.abs(times.get(beside) - own) < MS.fall.step / 2 ? times.get(beside) + MS.fall.step / 2 : own)
  }
  return times
}
// `time` から動かす。その 0.3 秒前に暗くする。最後の 1 枚が着く時刻を返す
function fall(nodes, time) {
  at(time - MS.fall.dim, () => { for (const node of nodes) node.classList.add('card--倒れる') })
  const times = fallTimes(nodes)
  for (const [node, wait] of times) {
    at(time + wait, () => {
      const { name, whose } = node.dataset
      const from = middle(node)
      const flight = fly(card(name, whose), Math.max(from.w, 40), 5)
      const turned = node.classList.contains('card--フリーズ') ? 90 : 0
      glide(flight, [pose(flight, from, { turn: turned }), pose(flight, pileSpot(whose))], MS.fall.move)
      // 拡大した枠の中では、残ったカードの位置が動かないように、場所を空けておく
      const pair = stage?.pairs.find((each) => each.zoomed === node)
      if (pair) { pair.gone = true; pair.original.remove(); node.style.visibility = 'hidden' }
      else node.remove()
      at(now + (still ? 0 : MS.fall.move), () => { flight.remove(); arrive(name, whose) })
    })
  }
  return time + Math.max(...times.values()) + MS.fall.move
}

// ---- 数値の変化 ----
// 数値を拡大し、増減の値が重なってから数える。`side` は、BP と SP を左右に分ける時の向き（-1 か 1）。
// `timing` は、ぶつかる演出から呼ぶ時の時刻。`gain` が無ければ、増減の値は表示しない
function tally(target, delta, { size, side, timing = {}, kind = 'カード', settle } = {}) {
  const { gain: gainAt = 0, count = MS.tally.gain, total = MS.tally.total } = timing
  const from = Number.parseInt(target.textContent, 10)
  const to = from + delta
  const finish = () => { target.textContent = `${to}`; settle?.() }
  const box = target.getBoundingClientRect()
  const home = { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  if (still) { finish(); return home }

  const node = Object.assign(make('div', `tally tally--${kind}`), { textContent: `${from}` })
  node.style.fontSize = `${size}px`
  node.style.minWidth = `${Math.max(`${from}`.length, `${to}`.length) * 0.6}em`
  if (target.matches('.card__sp')) {
    const look = getComputedStyle(target)
    node.style.background = `${look.getPropertyValue('--card-art-band-gradient')}, #fff`
    node.style.color = look.getPropertyValue('--card-art-band-ink')
  }
  flights.append(node)
  const { offsetWidth: width, offsetHeight: height } = node
  const center = side === undefined ? home.x : middle(target.closest('.card')).x + side * (width / 2 + 2)
  const x = Math.max(width / 2 + 6, Math.min(innerWidth - width / 2 - 6, center))
  // 増減の値は上に表示する。画面の端と帯に重ならない所まで、数値ごとずらす
  const above = height / 2 + height
  const below = innerHeight - height / 2 - 6
  let y = Math.max(above, home.y)
  if (currentBand !== undefined) {
    const top = currentBand.offsetTop
    const bottom = top + currentBand.offsetHeight
    y = home.y < (top + bottom) / 2 ? Math.max(above, Math.min(y, top - height / 2 - 4)) : Math.max(y, bottom + above)
    // 帯の下に収まらなければ、帯の上へ移す
    if (y > below) y = Math.max(above, top - height / 2 - 4)
  }
  y = Math.min(y, below)
  node.style.left = `${x}px`
  node.style.top = `${y}px`
  const small = { transform: `translate(${home.x - x}px, ${home.y - y}px) scale(${Math.min(box.width, box.height) / height})` }
  const start = now
  target.style.visibility = 'hidden'
  fade(node, [small, { transform: 'none' }], MS.tally.grow)

  if (gainAt !== null) at(start + gainAt, () => {
    const gain = Object.assign(make('div', `gain${delta > 0 ? '' : ' gain--減る'}`), { textContent: `${delta > 0 ? '+' : '−'}${Math.abs(delta)}` })
    gain.style.cssText = `left:${x}px;top:${y}px;font-size:${size * 0.95}px`
    flights.append(gain)
    const spot = (rise, scale) => ({ transform: `translateY(${-height * rise}px) scale(${scale})` })
    fade(gain, [{ opacity: 0, ...spot(1, 1.4) }, { opacity: 1, ...spot(1, 1), offset: 0.32 }, { opacity: 1, ...spot(1, 1), offset: 0.68, easing: 'ease-in' }, { opacity: 1, ...spot(0, 0.9), offset: 0.96 }, { opacity: 0, ...spot(0, 0.7) }], count - gainAt, { easing: 'linear' })
    at(start + count, () => gain.remove())
  })
  at(start + count, () => fade(node, [{ transform: 'none' }, { transform: 'scale(1.16)', offset: 0.4 }, { transform: 'none' }], 190))
  countUp((value) => { node.textContent = value }, from, to, start + count)
  at(start + count + MS.tally.count, () => node.classList.add(delta > 0 ? 'tally--増えた' : 'tally--減った'))
  at(start + total - MS.tally.shrink, () => fade(node, [{ transform: 'none' }, small], MS.tally.shrink))
  at(start + total, () => { finish(); target.style.visibility = ''; node.remove() })
  return { x, y }
}
// 10 ずつの刻みで、新しい値まで変化させる
function countUp(show, from, to, start) {
  const ticks = 24
  for (let tick = 1; tick <= ticks; tick++) at(start + (MS.tally.count * tick) / ticks, () => show(`${tick === ticks ? to : from + Math.round(((to - from) * tick) / ticks / 10) * 10}`))
}
function changeStat(node, part, delta, side) {
  const value = node.querySelector(`.card__${part}`)
  ring(node, delta > 0 ? '#e08a00' : '#2f6fd0', still ? MS.band.result : MS.tally.total)
  tally(value, delta, { size: SIZE.card(), side, settle: () => setStat(node, part, Number(value.textContent)) })
}
function setStat(node, part, value) {
  const base = cards[node.dataset.name][part]
  const target = node.querySelector(`.card__${part}`)
  target.textContent = value
  target.classList.toggle(`card__${part}--上`, value > base)
  target.classList.toggle(`card__${part}--下`, value < base)
  node.dataset[part] = value
}

// ---- プレイヤーへのダメージ ----
function hitPlayer(whose, contact, until) {
  const frame = player(whose)
  frame.classList.add('player--ダメージ')
  const away = whose === '相手' ? -1 : 1
  shake(frame, [{ transform: 'none' }, { transform: `translate(-6px, ${away * 9}px)` }, { transform: `translate(7px, ${away * -4}px)` }, { transform: 'translate(-4px, 0)' }, { transform: 'none' }], 420)
  if (!still) {
    const burst = make('div', 'burst')
    burst.style.left = `${contact.x}px`
    burst.style.top = `${contact.y}px`
    flights.append(burst)
    fade(burst, [{ opacity: 1, transform: 'scale(.3)' }, { opacity: 0.9, transform: 'scale(1)', offset: 0.5 }, { opacity: 0, transform: 'scale(1.35)' }], 380)
    at(now + 380, () => burst.remove())
  }
  at(until, () => frame.classList.remove('player--ダメージ'))
}
// ユニットが、相手のプレイヤーの枠まで飛んでぶつかる
function smash(unit, amount) {
  return (time) => {
    const target = other(unit.dataset.whose)
    const struck = time + MS.smash.back + MS.smash.dash
    const count = struck - time + MS.smash.gain
    const total = count + MS.tally.count + MS.smash.settle
    const box = player(target).getBoundingClientRect()
    const from = middle(unit)
    const aim = middle(player(target))
    const dx = aim.x - from.x
    const dy = aim.y - from.y
    const far = Math.hypot(dx, dy)
    // カードの縁が枠の縁に当たる所で止める。奥まで入ると、拡大した数値の後ろに隠れるため
    const reach = Math.min(box.width / 2 / Math.abs(dx || 1), box.height / 2 / Math.abs(dy || 1))
    const contact = { x: aim.x - dx * reach, y: aim.y - dy * reach }
    if (still) { tally(damageOf(target), amount); hitPlayer(target, contact, time + total); setFrozen(unit, true, false); return time + total }
    tally(damageOf(target), amount, { size: SIZE.player(), kind: 'プレイヤー', timing: { gain: struck - time, count, total } })
    const width = from.w * (phone.matches ? 1.7 : 1.12)
    const half = Math.min(width / 2 / Math.abs(dx / far || 0.001), (width * 0.75) / Math.abs(dy / far || 0.001)) * 0.8
    const flight = fly(card(unit.dataset.name, unit.dataset.whose), from.w, 15)
    const back = { x: from.x - (dx / far) * from.w * 0.35, y: from.y - (dy / far) * from.w * 0.35, w: width }
    const near = { x: contact.x - (dx / far) * half, y: contact.y - (dy / far) * half, w: width }
    unit.style.visibility = 'hidden'
    fade(flight, [{ ...pose(flight, from), easing: 'ease-out' }, { ...pose(flight, back), offset: MS.smash.back / (struck - time), easing: 'cubic-bezier(.6,0,1,.6)' }, pose(flight, near)], struck - time, { easing: 'linear' })
    at(struck, () => hitPlayer(target, contact, time + total))
    at(struck + MS.smash.touch, () => fade(flight, [pose(flight, near), pose(flight, from)], MS.smash.home))
    at(struck + MS.smash.touch + MS.smash.home, () => { flight.remove(); unit.style.visibility = ''; setFrozen(unit, true, stopAt === undefined) })
    return time + total
  }
}

// 効果のダメージ。結果の帯から、値が飛んでぶつかる
function burnPlayer(target, amount) {
  const struck = MS.smash.back + MS.smash.dash
  const total = struck + MS.tally.count + MS.smash.settle
  return {
    text: `${target}に${amount}ダメージ`,
    duration: total,
    act: () => {
      const spot = tally(damageOf(target), amount, { size: SIZE.player(), kind: 'プレイヤー', timing: { gain: null, count: struck, total } })
      const end = now + total
      if (still) { hitPlayer(target, spot, end); return }
      const from = { x: innerWidth / 2, y: currentBand.offsetTop + currentBand.offsetHeight / 2 }
      const shot = Object.assign(make('div', 'shot'), { textContent: amount })
      shot.style.left = `${from.x}px`
      shot.style.top = `${from.y}px`
      flights.append(shot)
      fade(shot, [{ opacity: 0, transform: 'scale(.5)', easing: 'ease-out' }, { opacity: 1, transform: 'scale(1.25)', offset: MS.smash.back / struck, easing: 'cubic-bezier(.6,0,1,.6)' }, { opacity: 1, transform: `translate(${spot.x - from.x}px, ${spot.y - from.y}px) scale(.95)` }], struck, { easing: 'linear' })
      at(now + struck, () => { shot.remove(); hitPlayer(target, spot, end) })
    },
  }
}

// ---- 手順の帯と、左の列のステップの一覧 ----
function showProcedure(kind, html) {
  strip.classList.toggle('procedure--出ている', kind !== undefined)
  if (kind !== undefined) strip.innerHTML = `<span class="procedure__kind">${kind}</span><span>${html}</span>`
}
function showSteps(title, items, current) {
  const height = phases.offsetHeight
  phases.style.height = height === 0 ? '' : `${height}px`
  phases.classList.add('phases--手順')
  phases.innerHTML = `<li class="phases__procedure">${title}</li>` + items.map(({ text, side }, index) => {
    const state = index === current ? ' phases__item--今' : index < current ? ' phases__item--済み' : ''
    return `<li class="phases__item${state}${side ? ` phases__item--${side}` : ''}"${index === current ? ' aria-current="step"' : ''}>${text}</li>`
  }).join('')
  const line = phases.querySelector('.phases__item--今')
  // 収まらない枚数の時は、今のステップと、その次の行が見える位置まで動かす
  phases.scrollTop = line.offsetTop - phases.offsetTop - height + line.offsetHeight * (current === items.length - 1 ? 1 : 2)
}
function hideSteps() {
  showProcedure()
  phases.style.height = ''
  phases.classList.remove('phases--手順')
  phases.innerHTML = phasesBefore
}

// ---- スマッシュ判定 ----
// 帯の文にカード名を入れない。スマートフォンでは「のダメージ」を外して、「相手・第1希望ステップ」にする（`.procedure__damage`）。回復ステップは回復する量も外して「2 枚めくる」だけにする（`.procedure__recovered`）
// `step` は 0 が回復ステップ、1 が希望ステップ、2 が確定ステップ、3 が終了
function showJudgment({ whose, rounds }, step, round = 0) {
  if (step === 3) showProcedure()
  else showProcedure('スマッシュ', step === 0
    ? `${whose}<span class="procedure__damage">のダメージ</span>・回復ステップ<b class="procedure__count"><span class="procedure__recovered">${rounds * 1000} 回復 → </span>${rounds} 枚めくる</b>`
    : `${whose}<span class="procedure__damage">のダメージ</span>・第${round}${step === 1 ? '希望' : '確定'}ステップ<b class="procedure__count">${round}／${rounds} 枚目</b>`)
  const steps = [
    { text: `回復ステップ<b class="phases__recover">${rounds * 1000} 回復</b>`, side: '横いっぱい' },
    ...Array.from({ length: rounds }, (_, index) => [{ text: `第${index + 1}希望ステップ` }, { text: `第${index + 1}確定ステップ`, side: '右' }]).flat(),
    { text: 'スマッシュ判定 終了', side: '横いっぱい' },
  ]
  showSteps(`<span class="procedure__kind">スマッシュ判定</span>${whose}のダメージ`, steps, step === 3 ? steps.length - 1 : step === 0 ? 0 : round * 2 - 2 + step)
}
// 回復の時の、プレイヤーの枠の数値。真ん中の帯と見る場所が分かれないように、拡大せずにその場で減らす
function heal(whose, amount) {
  const number = damageOf(whose)
  const from = Number(number.textContent)
  if (still) number.textContent = from - amount
  else countUp((value) => { number.textContent = value }, from, from - amount, now)
}
function judgmentStart(judgment) {
  const { whose, rounds } = judgment
  return (time) => {
    banner('スマッシュ判定 開始', MS.banner.start)
    banner(`${rounds * 1000} 回復・${rounds} 枚めくる`, MS.banner.start - MS.banner.count, { small: true, delay: MS.banner.count })
    at(time + MS.banner.count, () => {
      showJudgment(judgment, 0)
      player(whose).classList.add('player--回復')
      heal(whose, rounds * 1000)
    })
    at(time + MS.banner.start, () => player(whose).classList.remove('player--回復'))
    return time + MS.banner.start
  }
}
// 1 枚分。`between` は、表向きの間に見せる段階（「希望」の効果や、割り込んだ判定）
function reveal(judgment, round, name, between = []) {
  const { whose, rounds } = judgment
  const zoneNode = smashZone(whose)
  const summary = zoneNode.querySelector('.zone__summary')
  let slot
  let flight
  let spot
  // 表向きの間はスマッシュではない（総合ルール 第2部 第21章 7-2）ので、枚数は裏返し始める時に変更する
  const redraw = () => fillSummary(summary, 'スマッシュ', [...zoneNode.querySelectorAll('.zone__cards .card--back')])
  return [
    (time) => {
      showJudgment(judgment, 1, round)
      const source = middle([...deckOf(whose).querySelectorAll('.card')].find((node) => !node.hidden && node.offsetWidth > 0))
      addCount(deckOf(whose), -1)
      const row = zoneNode.querySelector('.zone__cards')
      slot = card(name, whose)
      slot.style.visibility = 'hidden'
      row.append(slot)
      row.style.setProperty('--n', String(row.children.length))
      spot = phone.matches ? { ...middle(summary), w: 34 } : middle(slot)
      const width = phone.matches ? 125 : 150
      const face = card(name, whose)
      face.classList.add('card--めくった')
      flight = fly(face, width, 3)
      const box = (phone.matches ? summary : zoneNode).getBoundingClientRect()
      const beside = {
        x: Math.max(width / 2 + 8, Math.min(innerWidth - width / 2 - 8, box.left + box.width / 2)),
        // 盤面側。自分のゾーンなら上、相手のゾーンなら下
        y: whose === '自分' ? box.top - flight.offsetHeight / 2 - 10 : box.bottom + flight.offsetHeight / 2 + 10,
        w: width,
      }
      glide(flight, [pose(flight, source), pose(flight, beside)], MS.reveal.move)
      at(time + MS.reveal.show, () => glide(flight, [pose(flight, beside), pose(flight, spot)], MS.reveal.toZone))
      return time + MS.reveal.show + MS.reveal.toZone
    },
    ...between,
    (time) => time + MS.reveal.rest,
    (time) => {
      showJudgment(judgment, 2, round)
      // 裏返し始める時に、裏向きのスマッシュとして枚数に含める。動いている間は、置いた先のカードを隠しておく
      const face = slot
      slot = back()
      slot.style.visibility = 'hidden'
      face.replaceWith(slot)
      addCount(zoneNode, 1)
      redraw()
      const half = MS.reveal.flip / 2
      glide(flight, [pose(flight, spot), pose(flight, spot, { squash: 0 })], half, { easing: 'ease-in' })
      at(time + half, () => {
        const hidden = fly(back(), spot.w, 3)
        flight.remove()
        glide(hidden, [pose(hidden, spot, { squash: 0 }), pose(hidden, spot)], half, { easing: 'ease-out' })
        at(time + MS.reveal.flip, () => { hidden.remove(); slot.style.visibility = '' })
      })
      // 置いたカードが見える所まで済ませてから、次へ進む
      return time + MS.reveal.flip
    },
  ]
}
function judgmentEnd(judgment, outer = hideSteps) {
  return (time) => {
    showJudgment(judgment, 3)
    banner('スマッシュ判定 終了', MS.banner.end)
    // ほかの手順に割り込んだ判定が終わったら、`outer` で元の手順の続きを表示する
    at(time + MS.banner.end, outer)
    return time + MS.banner.end
  }
}
const REVEALED = ['見本・紅葉', '見本・メカナイト', '見本・苦労人の騎士', '見本・大狸', '見本・森の守護者']
function judge(whose, rounds, { names = REVEALED, between = {}, outer, finish } = {}) {
  const judgment = { whose, rounds }
  return [
    judgmentStart(judgment),
    ...Array.from({ length: rounds }, (_, index) => reveal(judgment, index + 1, names[index], between[index + 1])).flat(),
    finish ?? judgmentEnd(judgment, outer),
  ]
}

// ---- バトル ----
let stage
// バトルのスクエアの場所（「中央エリア・中」）
function place() {
  const node = $('.mock-battle')
  const area = [...node.classList].find((name) => /^square--.+エリア$/.test(name)).slice('square--'.length)
  return `${area}・${'左中右'[[...document.querySelectorAll(`.board .square--${area}`)].indexOf(node)]}`
}
// 帯の文にカード名を入れない。スマートフォンでは場所を外して、ステップだけにする（`.procedure__place`）
function showBattle(step) {
  const node = $('.mock-battle')
  node.classList.toggle('square--バトル中', step !== undefined)
  if (step === undefined) {
    node.querySelector('.square__battle')?.remove()
    hideSteps()
    return
  }
  if (!node.querySelector('.square__battle')) node.prepend(Object.assign(make('span', 'square__battle'), { textContent: 'バトル中' }))
  showProcedure('バトル', `<span class="procedure__place">${place()}・</span>${BATTLE_STEPS[step]}`)
  showSteps(`<span class="procedure__kind">バトル</span>${place()}`, BATTLE_STEPS.map((text) => ({ text, side: '横いっぱい' })), step)
}
// 中心はバトルのスクエアに合わせ、盤面の中に収まるように寄せる。自分のトラップゾーン（拡大した大きさ）と、
// 手順の帯の場所と、押したカードの詳細の枠の場所は、最初から空けておく
function openStage() {
  const originals = ['相手', '自分'].map((whose) => $(`.mock-battle .card--${whose}`)).filter(Boolean)
  const node = make('div', 'stage', '<span class="square__battle">バトル中</span>')
  const shade = make('div', 'stage-shade')
  const pairs = originals.map((original) => {
    const zoomed = original.cloneNode(true)
    zoomed.classList.remove('card--詳細中')
    zoomed.addEventListener('mouseenter', () => { if (!phone.matches) renderDetail(original) })
    zoomed.addEventListener('click', () => { if (phone.matches) openCardSheet(original, true) })
    node.append(zoomed)
    return { original, zoomed, gone: false }
  })
  duel.append(shade, node)
  const from = $('.mock-battle').getBoundingClientRect()
  const board = $('.board').getBoundingClientRect()
  const trap = trapZone('自分').getBoundingClientRect()
  const { offsetWidth: width, offsetHeight: height } = node
  const left = trap.right + 6 + trap.width * (TRAP_SCALE() - 1)
  // 盤面の中に収めることを優先する（スマートフォンでは、トラップゾーンの拡大した分を空けると収まらない）
  const placeX = (w) => Math.max(board.left + 6, Math.min(board.right - w - 6, Math.max(left, from.left + from.width / 2 - w / 2)))
  const x = placeX(width)
  const top = board.top + (phone.matches ? 22 : 54)
  const bottom = Math.min(board.bottom - 6, phone.matches ? Infinity : innerHeight - 304)
  const y = Math.max(top, Math.min(bottom - height, from.top + from.height / 2 - height / 2))
  node.style.left = `${x}px`
  node.style.top = `${y}px`
  shade.style.cssText = `left:${board.left}px;top:${board.top}px;width:${board.width}px;height:${board.height}px`
  const small = { opacity: 0, transform: `translate(${from.left + from.width / 2 - x - width / 2}px, ${from.top + from.height / 2 - y - height / 2}px) scale(${from.width / width})` }
  const large = { opacity: 1, transform: 'none' }
  stage = {
    node,
    pairs,
    open: false,
    zoomed: (whose) => pairs.find((each) => each.zoomed.dataset.whose === whose).zoomed,
    frame: () => ({ left: x, right: x + width, top: y, bottom: y + height }),
    grow() {
      stage.open = true
      node.classList.remove('stage--縮めた')
      glide(node, [small, large], MS.battle.zoom)
      fade(shade, [{ opacity: 0 }, { opacity: 1 }], MS.battle.zoom)
      for (const each of pairs) {
        // 拡大をやめている間に変化した向きを合わせる
        each.zoomed.classList.toggle('card--フリーズ', each.original.classList.contains('card--フリーズ'))
        each.original.style.visibility = 'hidden'
      }
      if (phone.matches) return
      strip.classList.add('procedure--拡大')
      strip.style.left = `${x + width / 2}px`
      strip.style.top = `${y}px`
    },
    shrink() {
      stage.open = false
      node.classList.add('stage--縮めた')
      glide(node, [large, small], MS.battle.zoom)
      fade(shade, [{ opacity: 1 }, { opacity: 0 }], MS.battle.zoom)
      for (const each of pairs) if (!each.gone) each.original.style.visibility = ''
      strip.classList.remove('procedure--拡大')
      strip.style.left = strip.style.top = ''
    },
    close() {
      stage.shrink()
      at(now + MS.battle.zoom, () => { node.remove(); shade.remove(); stage = undefined })
    },
  }
  stage.grow()
}
const battleStart = (time) => { showBattle(0); openStage(); return time + MS.battle.step }
const quiet = (step) => (time) => { showBattle(step); return time + MS.battle.quiet }
// 片方だけが与える時は、与える側だけが動く
function strike(step, hits) {
  return (time) => {
    showBattle(step)
    // 動きを減らす設定では、ぶつからずにすぐ数字を表示する。数字が消える時刻は変更しない（場面の長さを変更しない）。
    const clash = still ? 0 : MS.battle.clash
    const gone = time + MS.battle.clash + MS.battle.number
    const reach = hits.length > 1 ? 0.3 : 0.4
    for (const { by, amount, total } of hits) {
      const attacker = stage.zoomed(by)
      const target = stage.zoomed(other(by))
      const dx = middle(target).x - middle(attacker).x
      attacker.style.zIndex = 5
      shake(attacker, [{ translate: '0 0' }, { translate: `${-dx * 0.18}px 0`, offset: 0.4 }, { translate: `${dx * reach}px 0`, offset: 0.72 }, { translate: '0 0' }], clash + 120, { easing: 'ease-in' })
      at(time + clash, () => blow(target, amount, { total, lasts: gone - time - clash, zoomed: true }))
    }
    at(gone, () => { for (const each of stage.pairs) each.zoomed.style.zIndex = '' })
    const dead = hits.filter((hit) => hit.dies).map((hit) => stage.zoomed(other(hit.by)))
    return dead.length === 0 ? gone + 200 : fall(dead, gone) + 200
  }
}
const noDamage = (time) => {
  showBattle(3)
  const frame = stage.frame()
  const node = Object.assign(make('div', 'no-damage'), { textContent: 'バトルダメージなし' })
  node.style.left = `${(frame.left + frame.right) / 2}px`
  node.style.top = `${(frame.top + frame.bottom) / 2 + 12}px`
  flights.append(node)
  fade(node, [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }], MS.battle.none)
  at(time + MS.battle.none, () => node.remove())
  return time + MS.battle.none
}
// 拡大をやめて盤面全体で見せ、終わったら拡大に戻す。バトルのほかのカードに起きることと、割り込んだ判定に使う
const aside = (steps) => [
  (time) => { dismissBand(0); stage.shrink(); return time + MS.battle.zoom },
  ...steps,
  (time) => { stage.grow(); return time + MS.battle.zoom },
]
const battleEnd = [
  (time) => { showBattle(4); return time + MS.battle.step },
  (time) => { stage.close(); return time + MS.battle.zoom },
  (time) => { showBattle(); return time },
]
// 両方が残ったバトルの終わりに、攻撃側のユニットをルールで捨札に置く（総合ルール 第3部 第16章 2-1）。数字は表示せず、
// 暗くしてから捨札へ動かし、その後に枠を縮める
const endWithDiscard = (whose) => [
  (time) => { showBattle(4); return time + MS.battle.step },
  (time) => fall([stage.zoomed(whose)], time + MS.fall.dim) + 200,
  ...battleEnd.slice(1),
]

// ---- バトル中に自分が手を選ぶ（クリックモード） ----
const EXPAND = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 2H14v4.5M14 2 9 7M6.5 14H2V9.5M2 14l5-5"/></svg>'
// 操作パネルを、クリックモードの「行える手」の表示にする。戻り値で、演出中の表示に戻す
function openControls({ guide, reason, pass, count }) {
  duel.classList.remove('duel--演出中')
  const list = $('.controls__list')
  list.innerHTML = `<p class="actions__none">${guide}</p>${pass ? '<button type="button" class="button--primary">優先権を放棄する</button>' : ''}`
  $('.controls__reason').textContent = reason
  $('.phone-priority').textContent = `自分の優先権・${reason}`
  const [click, button] = document.querySelectorAll('.controls .mode button')
  click.className = 'mode--選択中'
  button.className = ''
  const open = $('#actions-open')
  open.hidden = !pass
  open.textContent = `行える手（${count}）`
  return () => duel.classList.add('duel--演出中')
}
function chooseInBattle({ usable, onUse, onPass }) {
  return (time, next) => {
    const zoneNode = trapZone('自分')
    const trap = zoneNode.querySelector('.card')
    const nodes = [...(usable.includes('トラップ') ? [trap] : []), ...document.querySelectorAll('.hand--自分 .card')].filter((node) => node === trap || usable.includes(node.dataset.name))
    const enemy = stage.pairs[0].original.dataset.name
    const closeControls = openControls({ guide: '操作するカードを選択してください', reason: `相手の「${enemy}」とバトル中です`, pass: true, count: nodes.length + 1 })
    for (const node of nodes) node.classList.add('card--押せる', 'card--使える')
    zoneNode.style.setProperty('--trap-scale', TRAP_SCALE())
    if (nodes.includes(trap)) zoneNode.classList.add('zone--使える', 'zone--大きい')
    glide(zoneNode, [{ transform: 'none' }, { transform: `scale(${TRAP_SCALE()})` }], MS.battle.zoom).finished.then((animation) => animation.cancel()).catch(() => {})

    const look = Object.assign(make('button', 'stage__look'), { type: 'button', textContent: '盤面を見る' })
    stage.node.append(look)
    const battleSquare = $('.mock-battle')
    const toggle = () => {
      const away = stage.open
      now = clock()
      if (away) stage.shrink()
      else stage.grow()
      // 盤面を見ている間は、隣のスクエアを隠さないように、トラップゾーンも元の大きさに戻す
      zoneNode.classList.toggle('zone--大きい', !away && nodes.includes(trap))
      look.hidden = away
      strip.classList.toggle('procedure--戻る', away)
      battleSquare.classList.toggle('square--戻る', away)
      strip.querySelector('.procedure__return')?.remove()
      battleSquare.querySelector('.square__expand')?.remove()
      if (!away) return
      strip.append(Object.assign(make('span', 'procedure__return'), { textContent: 'バトルに戻る' }))
      battleSquare.append(make('span', 'square__expand', EXPAND))
    }
    look.addEventListener('click', toggle)

    let dialog
    const finish = (steps) => {
      if (!stage.open) toggle()
      document.removeEventListener('click', press, true)
      dialog?.remove()
      look.remove()
      for (const node of nodes) node.classList.remove('card--押せる', 'card--使える')
      zoneNode.classList.remove('zone--使える', 'zone--大きい')
      closeControls()
      resume((later) => sequence([...steps, (end) => { next(end) }], later + 50))
    }
    const press = (event) => {
      if (dialog?.contains(event.target) || event.target.closest('.mock-switch')) return
      const stop = () => { event.stopPropagation(); event.preventDefault() }
      if (!stage.open && (battleSquare.contains(event.target) || strip.contains(event.target))) { stop(); toggle(); return }
      const node = nodes.includes(trap) && zoneNode.contains(event.target) ? trap : nodes.find((each) => each.contains(event.target))
      if (node) {
        stop()
        dialog?.remove()
        dialog = askToUse(node, node === trap, () => finish(onUse(node)), () => { dialog.remove(); dialog = undefined })
      } else if (event.target.closest('.controls__list .button--primary')) {
        stop()
        finish(onPass)
      }
    }
    document.addEventListener('click', press, true)
  }
}
// カードの詳細と確認を、別々の枠で画面の下に重ねる
function askToUse(node, isTrap, yes, no) {
  const { name } = node.dataset
  const { kind, lv, color, text } = cards[name]
  const box = make('div', 'ask', `
    <div class="ask__detail"><div><b class="ask__name">${name}</b><span class="ask__meta">${kind}　Lv${lv}　${color}</span><p class="ask__text">${text.join('<br>')}</p></div></div>
    <div class="ask__confirm" role="dialog" aria-label="確認"><p>${name}${isTrap ? 'を発動しますか？' : 'の「勇気」を起動しますか？'}</p><button type="button" class="button--primary">${isTrap ? '発動する' : '起動する'}</button><button type="button">やめる</button></div>`)
  box.querySelector('.ask__detail').prepend(card(name, '自分'))
  const board = $('.board').getBoundingClientRect()
  box.style.setProperty('--ask-center', `${phone.matches ? innerWidth / 2 : board.left + board.width / 2}px`)
  const [use, quit] = box.querySelectorAll('button')
  use.addEventListener('click', yes)
  quit.addEventListener('click', no)
  duel.append(box)
  return box
}
// 効果で、盤面のカードを 1 枚選ぶ。`chosen` に、選んだカードを渡す
function chooseOnBoard({ guide, nodes, chosen }) {
  return (time, next) => {
    dismissBand(0)
    const candidates = nodes()
    const closeControls = openControls({ guide, reason: '', pass: false })
    $('.phone-priority').textContent = guide
    for (const node of candidates) node.classList.add('card--押せる')
    const press = (event) => {
      const node = candidates.find((each) => each.contains(event.target))
      if (node === undefined) return
      event.stopPropagation()
      event.preventDefault()
      document.removeEventListener('click', press, true)
      for (const each of candidates) each.classList.remove('card--押せる')
      closeControls()
      chosen(node)
      resume((later) => next(later + 50))
    }
    document.addEventListener('click', press, true)
  }
}

// ---- 相手を待っている間 ----
const DOTS = '<span class="thinking-dots" aria-hidden="true"><i></i><i></i><i></i></span>'
// turn はターンの持ち主、priority は優先権を持つ人。相手が優先権を持つ時は相手の操作を待ち、優先権の 1 行と案内は
// これまでのまま。自分が優先権を持つ時は、自分の効果で相手が選んでいる。
function opponentThinks(duration, { turn = '自分', priority = '自分' } = {}) {
  return (time) => {
    dismissBand(0)
    const choosing = priority === '自分'
    const said = choosing ? '相手の選択を待っています' : '相手の操作を待っています'
    $('.controls__priority').textContent = `${turn}のターン・${choosing ? '相手が選択中' : '相手の優先権'}`
    $('.controls__reason').textContent = $('.phone-priority').textContent = said
    duel.classList.remove('duel--演出中')
    duel.classList.add('duel--相手を待つ')
    const before = strip.innerHTML
    const inProcedure = strip.classList.contains('procedure--出ている')
    const frame = player('相手')
    const badge = make('span', 'player__thinking', `考え中${DOTS}`)
    if (duration > MS.think) at(time + MS.think, () => {
      if (phone.matches) {
        // 手順の帯の文に続ける時は、PC の枠と同じ「考え中…」。帯が画面の幅に収まるようにする（スマッシュ判定の文が長い）
        if (inProcedure) strip.append(make('span', 'procedure__count', `考え中${DOTS}`))
        else showProcedure('相手', `考えています${DOTS}`)
        return
      }
      const face = frame.querySelector('.player__portrait')
      frame.classList.add('player--考え中')
      badge.style.left = `${face.offsetLeft + face.offsetWidth / 2}px`
      badge.style.top = `${face.offsetTop + face.offsetHeight}px`
      frame.append(badge)
      fade(badge, [{ opacity: 0 }, { opacity: 1 }], 250)
    })
    at(time + duration, () => {
      badge.remove()
      frame.classList.remove('player--考え中')
      if (inProcedure) strip.innerHTML = before
      else if (phone.matches) showProcedure()
      duel.classList.remove('duel--相手を待つ')
      duel.classList.add('duel--演出中')
    })
    return time + duration
  }
}

// ---- 見本の盤面 ----
const clearBattle = (...whose) => { for (const side of whose) $(`.mock-battle .card--${side}`)?.remove() }
const setPlayerDamage = (whose, value) => { damageOf(whose).textContent = value }
function setBattle(enemy, own) {
  clearBattle('相手', '自分')
  $('.mock-battle').append(card(enemy, '相手'), card(own, '自分'))
}
// 中央エリア・中のバトルを、ほかのスクエアに移す
function moveBattle(area, line) {
  const from = $('.mock-battle')
  const to = square(area, line)
  const fighters = [...from.querySelectorAll('.card')]
  from.append(...to.querySelectorAll('.card'))
  to.append(...fighters)
  from.classList.remove('mock-battle')
  to.classList.add('mock-battle')
}
function setTrap(name) {
  trapZone('自分').querySelector('.card').replaceWith(card(name, '自分'))
}
function refan(whose) {
  const hand = $(`.hand--${whose}`)
  const nodes = [...hand.querySelectorAll('.card')]
  fan(hand, nodes, whose === '自分' ? 4 : -3)
  const label = hand.querySelector('.hand__label')
  label.textContent = label.textContent.replace(/\d+/, nodes.length)
}
const free = (whose) => units(whose).find((node) => !node.classList.contains('card--フリーズ') && !node.closest('.mock-battle'))
// 拡大した枠の中のユニットには、バトルダメージと同じ大きさの数字を表示する
const damaged = (node, amount) => ({ text: `${node.dataset.name}に${amount}ダメージ`, act: () => blow(node, amount, { total: amount, zoomed: node.closest('.stage') !== null }) })
const allDamaged = (text, nodes, amount) => ({ text, act: () => { for (const node of nodes) blow(node, amount, { total: amount }) } })
function frozen(node) {
  return { text: () => `${node().dataset.name}をフリーズ`, act: () => { ring(node(), '#2f7fd6', MS.band.result); setFrozen(node(), true, !still && stopAt === undefined) } }
}
const statChanged = (text, changes) => ({ text, duration: MS.tally.total, act: () => { for (const change of changes) changeStat(...change) } })
// 効果で破壊した・捨札に置いたユニットは、その結果の帯の中で、0.5 秒光らせてから 0.55 秒に動かす。帯は、着くまで表示する
const leaving = (node, text, color) => ({ text, duration: 550 + MS.fall.move, act: () => { ring(node, color, 500); fall([node], now + 550) } })
const destroyed = (node) => leaving(node, `${node.dataset.name}を破壊した`, DAMAGE)
const ownDraw = {
  text: 'カードを2枚引く',
  duration: MS.band.result,
  act: () => {
    startDraw('show-draw-effect')
    if (stopAt === undefined) return
    drawing.startedAt = performance.now() - (stopAt - now)
    paintDraw()
    cancelAnimationFrame(drawing.frame)
  },
}
const both = [{ by: '自分', amount: 4500, total: 5500, dies: true }, { by: '相手', amount: 5000, total: 5000, dies: true }]
// バトルのほかのカードに結果が起きる効果。見出しの帯の後から、拡大をやめて見せる
const outside = (whose, heading, results, options) => {
  const [first, ...rest] = effect(whose, heading, results, options)
  return [first, ...aside(rest)]
}
const fight = (...middleSteps) => [battleStart, ...middleSteps, ...battleEnd]
const waitInBattle = (usable = ['トラップ']) => fight(
  chooseInBattle({
    usable,
    onUse: (node) => [
      // 「勇気」のコスト。手札から捨てるカードには動きを付けない
      (time) => {
        if (!node.closest('.hand')) return time
        node.remove()
        arrive(node.dataset.name, '自分')
        refan('自分')
        return time
      },
      ...(node.closest('.hand')
        ? outside('自分', '見本・勇敢な見習いの効果、起動！', [damaged(square('中央エリア', '左').querySelector('.card'), 5000)], { fallen: () => [square('中央エリア', '左').querySelector('.card')] })
        : effect('自分', `${node.dataset.name}を発動！`, [leaving(stage.zoomed('相手'), '見本・メカナイトを相手の捨札に置いた', '#ffd23a')])),
      quiet(1), quiet(2), node.closest('.hand') ? strike(3, both) : noDamage,
    ],
    onPass: [quiet(1), quiet(2), strike(3, both)],
  }),
)

// 自分のスマッシュの枚数を変更する
function setSmashes(count) {
  const zoneNode = smashZone('自分')
  const row = zoneNode.querySelector('.zone__cards')
  addCount(zoneNode, count - row.children.length)
  row.replaceChildren(...Array.from({ length: count }, () => back()))
  row.style.setProperty('--n', String(count))
  fillSummary(zoneNode.querySelector('.zone__summary'), 'スマッシュ', [...row.children])
}

// ---- 見本の一覧 ----
// `set` は始まる前の盤面を用意し、`steps` は段階の並びを返す
const SCENES = {
  スマッシュ判定: {
    'judge-1': ['自分の判定（1 枚めくる）', () => setPlayerDamage('自分', 1500), () => judge('自分', 1)],
    'judge-3': ['自分の判定（3 枚めくる）', () => setPlayerDamage('自分', 3500), () => judge('自分', 3)],
    'judge-5': ['自分の判定（5 枚めくる。左の列の一覧が収まらない）', () => { setPlayerDamage('自分', 5500); setSmashes(1) }, () => judge('自分', 5)],
    'judge-opponent': ['相手の判定（2 枚めくる）', () => setPlayerDamage('相手', 2500), () => judge('相手', 2)],
    'judge-hope': ['「希望」が解決される（2 枚のうちの 1 枚目。選択は要らない）', () => setPlayerDamage('自分', 2500), () => judge('自分', 2, {
      names: ['見本・ガルド・ベルンシュタイン', '見本・紅葉'],
      between: { 1: effect('自分', '見本・ガルド・ベルンシュタインの希望！', [{ text: '相手のトラップゾーンのカード1枚を相手の手札に戻した', act: () => { const node = trapZone('相手'); node.querySelector('.card').replaceWith(empty()); addCount(node, -1) } }]) },
    })],
    'judge-hope-none': ['「希望」の条件を満たさない（2 枚のうちの 1 枚目）', () => setPlayerDamage('自分', 2500), () => judge('自分', 2, { names: ['見本・ガルド・ベルンシュタイン', '見本・紅葉'] })],
    'judge-hope-choose': ['「希望」で敵を選ぶ（光っている敵を押すと続く）', () => { clearBattle('相手', '自分'); setPlayerDamage('自分', 2500) }, () => {
      let target
      return judge('自分', 2, {
        names: ['見本・暁の導き手', '見本・紅葉'],
        between: { 1: effect('自分', '見本・暁の導き手の希望！', [{ text: () => `${target.dataset.name}に3500ダメージ`, act: () => blow(target, 3500, { total: 3500 }) }], {
          lead: [chooseOnBoard({ guide: 'ダメージを与える敵を選択してください', nodes: () => units('相手'), chosen: (node) => { target = node } })],
          fallen: () => (cards[target.dataset.name].bp <= 3500 ? [target] : []),
        }) },
      })
    }],
    'judge-nested': ['自分の判定の途中で、相手の判定が始まる', () => { setPlayerDamage('自分', 2500); setPlayerDamage('相手', 500) }, () => {
      const outer = () => showJudgment({ whose: '自分', rounds: 2 }, 1, 1)
      return judge('自分', 2, {
        names: ['見本・ガルド・ベルンシュタイン', '見本・紅葉'],
        between: { 1: [...effect('自分', '見本・ガルド・ベルンシュタインの希望！', [burnPlayer('相手', 1000)]), ...judge('相手', 1, { names: ['見本・森の守護者'], outer })] },
      })
    }],
    'judge-lose': ['7 枚目のスマッシュで決着（2 枚めくるうちの 1 枚目）', () => {
      setPlayerDamage('自分', 2500)
      setSmashes(6)
      $('.result--敗北 .result__reason').textContent = '自分のスマッシュが 7 枚以上になった'
    }, () => [...judge('自分', 2).slice(0, 4), (time) => { hideSteps(); duel.classList.add('show-result-lose'); return time }]],
  },
  バトル: {
    'battle-both': ['両方が倒れる', () => {}, () => fight(quiet(1), quiet(2), strike(3, both))],
    'battle-one': ['片方だけが倒れる', () => setBattle('見本・メカナイト', '見本・霧島透'), () => fight(quiet(1), quiet(2), strike(3, [{ by: '自分', amount: 4500, total: 4500 }, { by: '相手', amount: 5000, total: 5000, dies: true }]))],
    'battle-first': ['「元気」を持つ自分のユニットが、先に倒す', () => {}, () => fight(strike(1, [both[0]]), quiet(2), noDamage)],
    'battle-weak': ['「元気」を持つ自分のユニットの BP が低い', () => setBattle('見本・メカナイト', '見本・苦労人の騎士'), () => fight(strike(1, [{ by: '自分', amount: 3000, total: 3000 }]), quiet(2), strike(3, [both[1]]))],
    'battle-end-discard': ['両方が残り、バトルの終わりに攻撃側のユニットを捨札に置く', () => {}, () => [
      battleStart, quiet(1), quiet(2),
      strike(3, [{ by: '自分', amount: 2000, total: 3000 }, { by: '相手', amount: 3000, total: 3000 }]),
      ...endWithDiscard('自分'),
    ]],
    'battle-corner-enemy': ['盤面の端で起きる（敵エリア・右）', () => moveBattle('敵エリア', '右'), () => fight(quiet(1), quiet(2), strike(3, both))],
    'battle-wait': ['自分が手を選ぶ（トラップを押す、盤面を見る、優先権を放棄する）', () => setTrap('見本・返り討ちの罠'), () => waitInBattle()],
    'battle-wait-hand': ['自分が手を選ぶ（バトル中に敵が置かれて、手札の「勇気」も使える）', () => {
      setTrap('見本・返り討ちの罠')
      square('中央エリア', '左').append(card('見本・突撃兵', '相手'))
      document.querySelectorAll('.hand--自分 .card')[2].replaceWith(card('見本・勇敢な見習い', '自分'))
      refan('自分')
    }, () => waitInBattle(['トラップ', '見本・勇敢な見習い'])],
    'battle-ability': ['受けた時の能力で、自分のユニットが捨札に置かれる（効果の帯は枠のすぐ下）', () => setBattle('見本・霧島透', '見本・身代わり人形'), () => fight(
      quiet(1), quiet(2),
      strike(3, [{ by: '自分', amount: 5000, total: 5000, dies: true }, { by: '相手', amount: 4500, total: 4500 }]),
      ...effect('自分', '見本・身代わり人形の効果、誘発！', [leaving(stage.zoomed('自分'), '見本・身代わり人形を捨札に置いた', '#ffd23a')]),
    )],
    'battle-corner': ['盤面の端で起きる（味方エリア・左）', () => { setBattle('見本・霧島透', '見本・身代わり人形'); moveBattle('味方エリア', '左') }, () => SCENES.バトル['battle-ability'][2]()],
    'battle-choose': ['バトル中に、効果で盤面の敵を選ぶ（拡大をやめて、結果まで見せたら戻る）', () => setTrap('見本・凍える罠'), () => {
      let target
      return fight(
        ...outside('自分', '見本・凍える罠を発動！', [frozen(() => target)], {
          lead: [chooseOnBoard({ guide: 'フリーズする敵を選択してください', nodes: () => units('相手').filter((node) => !node.closest('.mock-battle')), chosen: (node) => { target = node } })],
        }),
        quiet(1), quiet(2), strike(3, both),
      )
    }],
    'battle-judge': ['バトルの途中で、自分の判定が始まる（拡大をやめて、終わったら戻る）', () => setPlayerDamage('自分', 0), () => fight(
      ...effect('相手', '見本・落とし穴を発動！', [burnPlayer('自分', 1000)]),
      ...aside(judge('自分', 1, { outer: () => showBattle(0) })),
      quiet(1), quiet(2), strike(3, both),
    )],
  },
  プレイヤーへのダメージ: {
    'smash-own': ['自分のユニットがスマッシュ（500。判定は始まらない）', () => { clearBattle('相手'); setStat($('.mock-battle .card'), 'sp', 500); setPlayerDamage('相手', 0) }, () => [smash($('.mock-battle .card'), 500)]],
    'smash-opponent': ['相手のユニットがスマッシュ（1000。判定へ続く）', () => { clearBattle('自分'); setPlayerDamage('自分', 500) }, () => [smash($('.mock-battle .card'), 1000), ...judge('自分', 1)]],
    'burn-opponent': ['効果で、相手に500ダメージ', () => { clearBattle('相手', '自分'); setPlayerDamage('相手', 0) }, () => effect('自分', '見本・竜の飛翔をプレイ！', [burnPlayer('相手', 500)])],
    'burn-own': ['相手の効果で、自分に1500ダメージ（判定へ続く）', () => { clearBattle('相手', '自分'); setPlayerDamage('自分', 0) }, () => [...effect('相手', '見本・竜の飛翔をプレイ！', [burnPlayer('自分', 1500)]), ...judge('自分', 1)]],
  },
  効果の帯と結果の帯: {
    'effect-each': ['敵を 2 体選んでダメージ（1 体ずつ順番）', () => clearBattle('自分'), () => {
      const nodes = [$('.mock-battle .card'), square('敵エリア', '左').querySelector('.card')]
      return effect('自分', '見本・竜の飛翔をプレイ！', nodes.map((node) => damaged(node, 5000)), { fallen: () => nodes })
    }],
    'effect-area': ['敵エリアにダメージ（まとめて）', () => clearBattle('相手', '自分'), () => {
      const nodes = units('相手').filter((node) => node.closest('.square--敵エリア'))
      return effect('自分', '見本・竜の飛翔をプレイ！', [allDamaged(`敵エリアの敵${nodes.length}体に5000ダメージ`, nodes, 5000)], { fallen: () => nodes })
    }],
    'effect-all': ['相手の効果で、味方全員にダメージ（中央エリアにもいる）', () => clearBattle('相手'), () => {
      const nodes = units('自分')
      return effect('相手', '見本・竜の飛翔をプレイ！', [allDamaged('味方全員に3000ダメージ', nodes, 3000)], { fallen: () => nodes.filter((node) => Number(node.dataset.bp ?? cards[node.dataset.name].bp) <= 3000) })
    }],
    'effect-long': ['長い文（スマートフォンでは 2 行に折り返す）', () => clearBattle('相手', '自分'), () => {
      const node = square('味方エリア', '中').querySelector('.card')
      return effect('自分', '見本・ガルド・ベルンシュタインの効果、誘発！', [{ text: `${node.dataset.name}はターンの終わりまで「このカードがバトルに勝った時、カードを1枚引く。」を得た`, act: () => ring(node, '#e08a00', MS.band.result) }])
    }],
    'effect-destroy-draw': ['破壊して、カードを引く（結果が 2 つ続く）', () => clearBattle('相手', '自分'), () => effect('自分', '見本・竜の飛翔をプレイ！', [destroyed(free('相手')), ownDraw])],
    'effect-freeze': ['フリーズする', () => clearBattle('相手', '自分'), () => effect('自分', '見本・まるまる砲をプレイ！', [frozen(() => square('敵エリア', '左').querySelector('.card'))])],
    'effect-quiet': ['盤面に動くものが無い結果（山札をシャッフルした）', () => clearBattle('相手', '自分'), () => effect('自分', '見本・紅葉の効果、誘発！', [{ text: '山札をシャッフルした' }])],
  },
  'BP・SP の変化': {
    'stat-bp': ['BP が上がる', () => clearBattle('相手', '自分'), () => effect('自分', '見本・アクアシールドをプレイ！', [statChanged('見本・突撃兵はターンの終わりまでBP+2000', [[square('味方エリア', '中').querySelector('.card'), 'bp', 2000]])])],
    'stat-sp': ['相手の SP が下がる', () => clearBattle('相手', '自分'), () => effect('自分', '見本・アクアシールドをプレイ！', [statChanged('見本・メカナイトはターンの終わりまでSP-500', [[free('相手'), 'sp', -500]])])],
    'stat-both': ['BP と SP が同時に上がる', () => clearBattle('相手', '自分'), () => {
      const node = square('味方エリア', '中').querySelector('.card')
      return effect('自分', '見本・アクアシールドをプレイ！', [statChanged('見本・突撃兵はターンの終わりまでBP+2000、SP+500', [[node, 'bp', 2000, -1], [node, 'sp', 500, 1]])])
    }],
    'stat-all': ['味方全員の BP が上がる', () => clearBattle('相手', '自分'), () => effect('自分', '見本・アクアシールドをプレイ！', [statChanged('味方全員はターンの終わりまでBP+1000', units('自分').map((node) => [node, 'bp', 1000]))])],
    'stat-end': ['ターンの終わりに元へ戻る（拡大せず、一瞬で切り替える）', () => {
      clearBattle('相手', '自分')
      const node = square('味方エリア', '中').querySelector('.card')
      setStat(node, 'bp', 5000)
      setStat(node, 'sp', 1500)
      setStat(square('敵エリア', '左').querySelector('.card'), 'sp', 500)
    }, () => [(time) => {
      banner('リカバリーフェイズ', 1000)
      for (const node of units()) for (const part of ['bp', 'sp']) setStat(node, part, cards[node.dataset.name][part])
      return time + 1000
    }]],
  },
  捨札に置かれるユニット: {
    'fall-4': ['効果のダメージで 4 枚が倒れる', () => clearBattle('相手', '自分'), () => {
      const nodes = units().slice(0, 4)
      return effect('自分', '見本・竜の飛翔をプレイ！', [allDamaged('敵2体と味方2体に5000ダメージ', nodes, 5000)], { fallen: () => nodes })
    }],
    'fall-square': ['同じスクエアの 2 枚が倒れる', () => {}, () => {
      const nodes = [...$('.mock-battle').querySelectorAll('.card')]
      return effect('相手', '見本・竜の飛翔をプレイ！', [allDamaged('中央エリアの敵1体と味方1体に5000ダメージ', nodes, 5000)], { fallen: () => nodes })
    }],
    'fall-bp0': ['BP が 0 になる', () => {
      clearBattle('相手', '自分')
      for (const node of units('相手')) setStat(node, 'bp', 1000)
    }, () => {
      const nodes = units('相手')
      return [...effect('自分', '見本・竜の飛翔をプレイ！', [statChanged('敵全員はターンの終わりまでBP-1000', nodes.map((node) => [node, 'bp', -1000]))]), (time) => {
        for (const node of nodes) blow(node, 'BP 0')
        return fall(nodes, time + MS.battle.number)
      }]
    }],
  },
  相手を待っている間: {
    'think-choice': ['自分の効果で、相手が選ぶ（5 秒）', () => clearBattle('相手', '自分'), () => effect('自分', '見本・紅葉の効果、誘発！', [{ text: '相手が手札を捨てた：見本・メカナイト', act: () => {
      $('.hand--相手 .card').remove()
      refan('相手')
      arrive('見本・メカナイト', '相手')
    } }], { lead: [opponentThinks(5000)] })],
    'think-turn': ['相手のターンに、相手の操作を待つ（5 秒）', () => clearBattle('相手', '自分'), () => [opponentThinks(5000, { turn: '相手', priority: '相手' }), ...effect('相手', '見本・竜の飛翔をプレイ！', [{ text: '山札をシャッフルした' }])]],
    'think-battle': ['バトルの途中で、相手の操作を待つ（5 秒）', () => {}, () => fight(opponentThinks(5000, { priority: '相手' }), quiet(1), quiet(2), strike(3, both))],
    'think-judge': ['相手のスマッシュ判定の途中で、相手の操作を待つ（5 秒）', () => clearBattle('相手', '自分'), () => [(time) => { showJudgment({ whose: '相手', rounds: 2 }, 1, 1); return time }, opponentThinks(5000, { priority: '相手' })]],
    'think-short': ['すぐに終わる（0.4 秒。何も表示しない）', () => clearBattle('相手', '自分'), () => [opponentThinks(400, { turn: '相手', priority: '相手' }), ...effect('相手', '見本・竜の飛翔をプレイ！', [{ text: '山札をシャッフルした' }])]],
  },
}

// ---- 見本を選ぶ ----
const current = params.get('staged')
function go(change) {
  for (const [key, value] of Object.entries(change)) {
    if (value === undefined) params.delete(key)
    else params.set(key, value)
  }
  params.delete('at')
  location.search = params
}
const choice = make('div', 'staged-choice', '<label>フェイズの中の演出：<select><option value="">（見ない）</option></select></label><button type="button">もう一度見る</button><button type="button">動きを減らす設定で見る</button>')
const select = choice.querySelector('select')
for (const [title, scenes] of Object.entries(SCENES)) {
  const group = Object.assign(document.createElement('optgroup'), { label: title })
  for (const [key, [label]] of Object.entries(scenes)) group.append(new Option(label, key, false, key === current))
  select.append(group)
}
select.addEventListener('change', () => go({ staged: select.value || undefined }))
const [again, calm] = choice.querySelectorAll('button')
again.disabled = current === null
again.addEventListener('click', () => go({}))
calm.setAttribute('aria-pressed', String(params.has('still')))
calm.addEventListener('click', () => go({ still: params.has('still') ? undefined : '' }))
$('.mock-switch strong').after(choice)

const scene = Object.values(SCENES).map((scenes) => scenes[current]).find(Boolean)
if (scene === undefined) return
const [, set, steps] = scene
duel.append(flights, bands)
$('.mock-switch').classList.add('mock-switch--演出だけ')
duel.classList.add('duel--演出中')
duel.classList.toggle('duel--動きを減らす', still)
set()
// カードの飾り（card-art-mock.js）は、カードを置いた後に付く。付いてから動かす
addEventListener('load', () => setTimeout(() => {
  begunAt = performance.now()
  sequence([...steps(), (time) => { duel.classList.remove('duel--演出中'); return time }], stopAt === undefined ? 600 : 0)
  if (stopAt !== undefined) runUntil(stopAt)
}, 100))
})()

/*
 * 見本：カードを引いた時の移動と光（仕様書の「カードを引いた時の移動と光」）。
 *
 * index.html の本体のスクリプトより前に読み込む。`startDraw`・`stopDraw` は、見本の切り替え（`apply`）から呼ばれる。
 * 光らせ方・重なりの順番は、画面の部品と共有する hand-layout.css にある。
 */
const DRAW_SCENES = {
  'show-draw': { own: 1, glows: true, plan: true },
  'show-draw-opponent': { opponent: 1, plan: true },
  // プランを置く前に配るので、プランの見本は表示しない
  'show-deal': { own: 5, opponent: 5, opening: true },
  'show-draw-effect': { own: 2, glows: true, plan: true },
}
const DRAW_OWN_NAMES = ['見本・竜の飛翔', '見本・メカナイト']
const DRAW_MOVE_MS = 500
const DRAW_DEAL_STEP_MS = 200
const DRAW_EFFECT_STEP_MS = 200
const DRAW_EFFECT_SPREAD_MS = 600
const DRAW_GLOW_UNTIL_MS = 1400
const DRAW_END_MS = 2000

const drawClamp = (value) => Math.min(1, Math.max(0, value))
// 始めが速く、終わりが遅い
const drawEase = (value) => 1 - (1 - drawClamp(value)) ** 3
const drawMix = (from, to, at) => from + (to - from) * at

let drawing = null

// 見本を 1 つ、引く前の手札から始める
function startDraw(show) {
  const scene = DRAW_SCENES[show]
  const layer = Object.assign(document.createElement('div'), { className: 'draw-flights' })
  layer.setAttribute('aria-hidden', 'true')
  duel.append(layer)
  const opponentDeck = [...document.querySelectorAll('.zone--山札')].find((node) => node !== ownDeck)
  const sides = [
    { hand: document.getElementById('hand-own'), deck: ownDeck, step: 4, count: scene.own ?? 0, own: true },
    { hand: document.getElementById('hand-opponent'), deck: opponentDeck, step: -3, count: scene.opponent ?? 0, own: false },
  ].filter((side) => side.count > 0)
  drawing = { layer, sides: sides.map((side) => prepareDraw(side, scene, layer)), startedAt: performance.now(), frame: 0 }
  paintDraw()
}

// 見本をやめ、引く前の手札と山札に戻す
function stopDraw() {
  if (drawing === null) return
  cancelAnimationFrame(drawing.frame)
  drawing.layer.remove()
  for (const side of drawing.sides) {
    side.hand.classList.remove('hand--動いている')
    for (const node of side.nodes) node.remove()
    for (const node of side.before) {
      node.style.translate = ''
      node.style.removeProperty('--draw-glow')
      node.style.removeProperty('--draw-lift')
    }
    fan(side.hand, side.before, side.step)
    paintDrawCounts(side, side.before.length, side.deckCount, false)
  }
  drawing = null
}

function prepareDraw({ hand, deck: deckZone, step, count, own }, scene, layer) {
  const before = [...hand.querySelectorAll('.card')]
  const pile = deckZone.querySelector('.mock-deck')
  const shownPlan = duel.classList.contains('show-plan') ? pile.querySelector('.card.mock-deck-plan') : null
  const planCard = scene.plan ? shownPlan : null
  const drawn = Array.from({ length: count }, (_, at) => {
    if (!own) return back()
    const node = card(scene.opening ? before[at].dataset.name : (at === 0 && planCard?.dataset.name) || DRAW_OWN_NAMES[at], '自分')
    node.addEventListener('click', () => { if (phone.matches) openCardSheet(node) })
    return node
  })
  const nodes = [...(scene.opening ? [] : before), ...drawn]
  for (const node of before) node.remove()
  fan(hand, nodes, step)
  const spacing = scene.opening
    ? DRAW_DEAL_STEP_MS
    : Math.min(DRAW_EFFECT_STEP_MS, DRAW_EFFECT_SPREAD_MS / Math.max(count - 1, 1))
  const flights = drawn.map((node, at) => {
    const flight = Object.assign(document.createElement('div'), { className: 'draw-flights__card', hidden: true })
    // プランのカードは、相手のものでも表向きのまま動かす。複数枚なら 1 枚目だけである
    const face = planCard === null || at > 0 ? back() : card(planCard.dataset.name, own ? '自分' : '相手')
    face.removeAttribute('tabindex')
    flight.append(face)
    layer.append(flight)
    return { node, flight, startsAt: at * spacing }
  })
  return {
    hand, step, own, before, nodes, flights, shownPlan, pile, deckZone,
    opening: scene.opening === true,
    glows: scene.glows === true && own,
    deckCount: Number(deckZone.querySelector('.zone__title').textContent.match(/\d+/)[0]),
    lefts: new Map(),
    scrollFrom: hand.scrollLeft,
    scrollAt: hand.scrollLeft,
  }
}

// n 枚の手札を並べた時の、1 枚ごとの左端。見えない複製を並べて測る
function drawLefts(side, count) {
  const key = `${count}:${side.hand.clientWidth}`
  if (!side.lefts.has(key)) {
    const ghost = side.hand.cloneNode(false)
    ghost.removeAttribute('id')
    ghost.style.cssText += `;position:absolute;visibility:hidden;pointer-events:none;box-sizing:border-box;width:${side.hand.offsetWidth}px;--n:${count}`
    ghost.append(side.hand.querySelector('.hand__label').cloneNode(true), ...Array.from({ length: count }, () => back()))
    side.hand.after(ghost)
    const { left } = ghost.getBoundingClientRect()
    side.lefts.set(key, [...ghost.querySelectorAll('.card')].map((node) => node.getBoundingClientRect().left - left))
    ghost.remove()
  }
  return side.lefts.get(key)
}

// 枚数が端数の間は、前後の枚数の間の場所にする
function drawLeftAt(side, at, count) {
  const shown = Math.max(count, at + 1)
  const fewer = Math.floor(shown)
  const more = Math.ceil(shown)
  return drawMix(drawLefts(side, fewer)[at], drawLefts(side, more)[at], shown - fewer)
}

function paintDrawCounts({ hand, deckZone, shownPlan, pile }, handCount, deckCount, taken) {
  const label = hand.querySelector('.hand__label')
  label.textContent = label.textContent.replace(/（\d+）/, `（${handCount}）`)
  const title = deckZone.querySelector('.zone__title')
  for (const text of title.childNodes) {
    if (/\d/.test(text.textContent)) text.textContent = text.textContent.replace(/\d+/, deckCount)
  }
  if (shownPlan === null) return
  for (const node of pile.querySelectorAll('.mock-deck-plan')) node.hidden = taken || !duel.classList.contains('show-plan')
  pile.querySelector('.mock-deck-back').hidden = !taken && duel.classList.contains('show-plan')
}

function paintDraw() {
  cancelAnimationFrame(drawing.frame)
  const elapsed = reducedMotion.matches ? Infinity : performance.now() - drawing.startedAt
  let moving = false
  for (const side of drawing.sides) {
    paintDrawSide(side, elapsed)
    moving ||= elapsed < (side.glows ? DRAW_END_MS : side.flights.at(-1).startsAt + DRAW_MOVE_MS)
  }
  if (moving) drawing.frame = requestAnimationFrame(paintDraw)
}

function paintDrawSide(side, elapsed) {
  const { hand, nodes, flights, own, step } = side
  const total = nodes.length
  const progress = flights.map(({ startsAt }) => drawEase((elapsed - startsAt) / DRAW_MOVE_MS))
  const count = total - flights.length + progress.reduce((sum, each) => sum + each, 0)
  const arrived = flights.filter(({ startsAt }) => elapsed >= startsAt + DRAW_MOVE_MS).length
  const left = flights.filter(({ startsAt }) => elapsed >= startsAt).length
  const glowing = side.glows && elapsed < DRAW_END_MS
  paintDrawCounts(side, total - flights.length + arrived, side.deckCount - left, side.opening || left > 0)

  hand.classList.toggle('hand--動いている', arrived < flights.length)
  const settled = drawLefts(side, total)
  nodes.forEach((node, at) => {
    const shown = Math.max(count, at + 1)
    const middle = (shown - 1) / 2
    const offset = (at - middle) * Math.min(1, 2.5 / Math.max(middle, 1))
    node.style.setProperty('--r', `${offset * step}deg`)
    node.style.setProperty('--y', `${offset * offset * 0.12}rem`)
    node.style.translate = `${drawLeftAt(side, at, count) - settled[at]}px 0`
  })
  // スマホ：引いたカードが入る右端が段の外にある時は、1 枚目が動く間に右端まで送る。途中で指で動かしたら、やめる
  const end = hand.scrollWidth - hand.clientWidth
  if (!side.scrolled && Math.abs(hand.scrollLeft - Math.min(side.scrollAt, end)) > 1) side.released = true
  if (own && phone.matches && end > side.scrollFrom && !side.scrolled && !side.released) {
    hand.scrollLeft = drawMix(side.scrollFrom, end, progress[0])
    side.scrollAt = hand.scrollLeft
    side.scrolled = progress[0] === 1
  } else if (side.scrolled && Math.abs(hand.scrollLeft - Math.min(side.end, end)) <= 1) {
    // 光っている間は傾きが戻って段の幅が縮むので、右端にある間は右端に留める
    hand.scrollLeft = end
  }
  side.end = end

  const row = hand.getBoundingClientRect()
  // 山札の位置は、操作の帯の高さなどで変化するので、塗るたびに測る
  const source = [...side.pile.querySelectorAll('.card')].find((node) => !node.hidden).getBoundingClientRect()
  flights.forEach(({ node, flight, startsAt }, at) => {
    const landed = elapsed >= startsAt + DRAW_MOVE_MS
    node.classList.toggle('card--着く前', !landed)
    node.classList.toggle('card--引いた', glowing)
    const rising = drawEase((elapsed - startsAt - DRAW_MOVE_MS) / 150)
    const falling = 1 - drawEase((elapsed - DRAW_GLOW_UNTIL_MS) / (DRAW_END_MS - DRAW_GLOW_UNTIL_MS))
    const glow = glowing && landed ? Math.min(rising, falling) : 0
    node.style.setProperty('--draw-glow', String(glow))
    // PC では持ち上がった位置へ直接動かす。スマホでは着いてから光と一緒に持ち上げる
    node.style.setProperty('--draw-lift', String(phone.matches ? glow : glowing ? falling : 0))
    flight.hidden = elapsed < startsAt || landed
    if (flight.hidden) return
    const width = node.offsetWidth
    const height = node.offsetHeight
    flight.style.setProperty('--flight-width', `${width}px`)
    const target = node.getBoundingClientRect()
    const matrix = new DOMMatrix(getComputedStyle(node).transform)
    const angle = (Math.atan2(matrix.b, matrix.a) * 180) / Math.PI
    const reached = progress[at]
    const inRow = Math.min(Math.max(target.left + target.width / 2, row.left), row.right)
    const x = drawMix(source.left + source.width / 2, phone.matches ? inRow : target.left + target.width / 2, reached)
    const y = drawMix(source.top + source.height / 2, target.top + target.height / 2, reached)
    const scale = drawMix(source.width / width, Math.hypot(matrix.a, matrix.b), reached)
    flight.style.transform = `translate(${x}px, ${y}px) rotate(${angle * reached}deg) scale(${scale}) translate(${-width / 2}px, ${-height / 2}px)`
  })
}

/*
 * 見本：フェイズの中の演出（仕様書の「数値の変化」「プレイヤーへのダメージ」「スマッシュ判定」）。
 *
 * index.html の本体のスクリプトの後に読み込む。見本は「表示切り替え」の一覧で選ぶ。選ぶとページを開き直すので、
 * 盤面はいつも同じ状態から始まる。URL で直接開く時は `?staged=<見本の名前>` を付ける。
 *
 * - `&still`: 動きを減らす設定の見え方にする（端末の設定を変更せずに見る）
 * - `&at=<ミリ秒>`: その瞬間で止める
 *
 * 長さは、どれもミリ秒。仕様書の値と同じにする。
 */
(() => {
const MS = {
  banner: { start: 1500, count: 500, end: 1000, slide: 300 },
  tally: { grow: 200, count: 600, shrink: 180 },
  smash: { back: 180, dash: 270, touch: 70, home: 330, gain: 480, settle: 450 },
  reveal: { move: 300, show: 800, toZone: 250, rest: 150, flip: 300 },
}
const PLAYER_SIZE = () => (phone.matches ? 30 : 46)
const other = (whose) => (whose === '自分' ? '相手' : '自分')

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

// 段階の並び。段階は、終わる時刻を返す
function sequence(steps, time) {
  if (steps.length === 0) return
  const [first, ...rest] = steps
  at(time, () => sequence(rest, first(now)))
}

// ---- 置き場 ----
const $ = (selector) => document.querySelector(selector)
const make = (tag, className, html = '') => Object.assign(document.createElement(tag), { className, innerHTML: html })
const flights = make('div', 'draw-flights')
const bands = make('div', 'bands')
const strip = $('.procedure')
const phases = $('.phases')
const phasesBefore = phases.innerHTML
const player = (whose) => $(`.player--${whose}`)
const damageOf = (whose) => player(whose).querySelector('.player__damage strong')
const smashZone = (whose) => $(`.group--${whose} .zone--スマッシュ`)
const deckOf = (whose) => [...document.querySelectorAll('.board .zone--山札')].find((node) => (node === ownDeck) === (whose === '自分'))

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

// ---- 数値の変化 ----
// 数値を拡大し、増減の値が重なってから数える。`gain`・`count`・`total` は、それぞれの時刻
function tally(target, delta, { size, gain: gainAt, count, total }) {
  const from = Number.parseInt(target.textContent, 10)
  const to = from + delta
  const box = target.getBoundingClientRect()
  const home = { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  const node = Object.assign(make('div', 'tally'), { textContent: `${from}` })
  node.style.fontSize = `${size}px`
  node.style.minWidth = `${Math.max(`${from}`.length, `${to}`.length) * 0.6}em`
  flights.append(node)
  const { offsetWidth: width, offsetHeight: height } = node
  // 増減の値は上に表示する。画面の端に重ならない所まで、数値ごとずらす
  const x = Math.max(width / 2 + 6, Math.min(innerWidth - width / 2 - 6, home.x))
  const y = Math.max(height / 2 + height, home.y)
  node.style.left = `${x}px`
  node.style.top = `${y}px`
  const small = { transform: `translate(${home.x - x}px, ${home.y - y}px) scale(${Math.min(box.width, box.height) / height})` }
  const start = now
  target.style.visibility = 'hidden'
  fade(node, [small, { transform: 'none' }], MS.tally.grow)

  at(start + gainAt, () => {
    const gain = Object.assign(make('div', 'gain'), { textContent: `+${delta}` })
    gain.style.cssText = `left:${x}px;top:${y}px;font-size:${size * 0.95}px`
    flights.append(gain)
    const spot = (rise, scale) => ({ transform: `translateY(${-height * rise}px) scale(${scale})` })
    fade(gain, [{ opacity: 0, ...spot(1, 1.4) }, { opacity: 1, ...spot(1, 1), offset: 0.32 }, { opacity: 1, ...spot(1, 1), offset: 0.68, easing: 'ease-in' }, { opacity: 1, ...spot(0, 0.9), offset: 0.96 }, { opacity: 0, ...spot(0, 0.7) }], count - gainAt, { easing: 'linear' })
    at(start + count, () => gain.remove())
  })
  at(start + count, () => fade(node, [{ transform: 'none' }, { transform: 'scale(1.16)', offset: 0.4 }, { transform: 'none' }], 190))
  countUp((value) => { node.textContent = value }, from, to, start + count)
  at(start + count + MS.tally.count, () => node.classList.add('tally--増えた'))
  at(start + total - MS.tally.shrink, () => fade(node, [{ transform: 'none' }, small], MS.tally.shrink))
  at(start + total, () => { target.textContent = `${to}`; target.style.visibility = ''; node.remove() })
}
// 10 ずつの刻みで、新しい値まで変化させる
function countUp(show, from, to, start) {
  const ticks = 24
  for (let tick = 1; tick <= ticks; tick++) at(start + (MS.tally.count * tick) / ticks, () => show(`${tick === ticks ? to : from + Math.round(((to - from) * tick) / ticks / 10) * 10}`))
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
    if (still) { damageOf(target).textContent = Number(damageOf(target).textContent) + amount; hitPlayer(target, contact, time + total); setFrozen(unit, true, false); return time + total }
    tally(damageOf(target), amount, { size: PLAYER_SIZE(), gain: struck - time, count, total })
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

// ---- 手順の帯と、左の列のステップの一覧 ----
function showProcedure(kind, html) {
  strip.classList.toggle('procedure--出ている', kind !== undefined)
  strip.classList.toggle('procedure--スマッシュ判定', kind === 'スマッシュ')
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
// `step` は 0 が回復ステップ、1 が希望ステップ、2 が確定ステップ、3 が終了
function showJudgment({ whose, rounds }, step, round = 0) {
  if (step === 3) showProcedure()
  else showProcedure('スマッシュ', step === 0
    ? `${whose}のダメージ・回復ステップ<b class="procedure__count">${rounds * 1000} 回復 → ${rounds} 枚めくる</b>`
    : `${whose}のダメージ・第${round}${step === 1 ? '希望' : '確定'}ステップ<b class="procedure__count">${round}／${rounds} 枚目</b>`)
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
// 1 枚分
function reveal(judgment, round, name) {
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
function judgmentEnd(judgment) {
  return (time) => {
    showJudgment(judgment, 3)
    banner('スマッシュ判定 終了', MS.banner.end)
    at(time + MS.banner.end, hideSteps)
    return time + MS.banner.end
  }
}
const REVEALED = ['見本・紅葉', '見本・メカナイト', '見本・苦労人の騎士', '見本・大狸', '見本・森の守護者']
function judge(whose, rounds, names = REVEALED) {
  const judgment = { whose, rounds }
  return [
    judgmentStart(judgment),
    ...Array.from({ length: rounds }, (_, index) => reveal(judgment, index + 1, names[index])).flat(),
    judgmentEnd(judgment),
  ]
}

// ---- 見本の盤面 ----
const clearBattle = (...whose) => { for (const side of whose) $(`.mock-battle .card--${side}`)?.remove() }
const setPlayerDamage = (whose, value) => { damageOf(whose).textContent = value }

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
    'judge-hope-none': ['「希望」の条件を満たさない（2 枚のうちの 1 枚目）', () => setPlayerDamage('自分', 2500), () => judge('自分', 2, ['見本・ガルド・ベルンシュタイン', '見本・紅葉'])],
    'judge-lose': ['7 枚目のスマッシュで決着（2 枚めくるうちの 1 枚目）', () => {
      setPlayerDamage('自分', 2500)
      setSmashes(6)
      $('.result--敗北 .result__reason').textContent = '自分のスマッシュが 7 枚以上になった'
    }, () => [...judge('自分', 2).slice(0, 4), (time) => { hideSteps(); duel.classList.add('show-result-lose'); return time }]],
  },
  プレイヤーへのダメージ: {
    'smash-own': ['自分のユニットがスマッシュ（500。判定は始まらない）', () => { clearBattle('相手'); setStat($('.mock-battle .card'), 'sp', 500); setPlayerDamage('相手', 0) }, () => [smash($('.mock-battle .card'), 500)]],
    'smash-opponent': ['相手のユニットがスマッシュ（1000。判定へ続く）', () => { clearBattle('自分'); setPlayerDamage('自分', 500) }, () => [smash($('.mock-battle .card'), 1000), ...judge('自分', 1)]],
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

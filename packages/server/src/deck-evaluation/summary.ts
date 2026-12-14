import { wilsonInterval } from '@revolution/cpu'
import type { Player } from '@revolution/engine'
import type { Analysis, Result } from './duel.js'
import type { Match } from './input.js'

export interface Finished extends Analysis {
  readonly id: string
  readonly match: Match
}

function positionOf(game: Finished): Player {
  return game.match.seat === game.result.first ? '先攻' : '後攻'
}

function opponentOf(match: Match) {
  return match.decks[match.seat === 0 ? 1 : 0]
}

function median(values: number[]): number | null {
  values.sort((a, b) => a - b)
  const left = values[Math.floor((values.length - 1) / 2)]
  const right = values[Math.floor(values.length / 2)]
  return left === undefined || right === undefined ? null : (left + right) / 2
}

export function tally(results: readonly Result[]) {
  const count = (outcome: Result['outcome']) => results.filter((result) => result.outcome === outcome).length
  const wins = count('勝ち')
  const losses = count('負け')
  const decided = wins + losses
  const reasons = results.filter((result) => result.outcome === '負け').map((result) => result.defeats)
  return {
    total: results.length, wins, losses, draws: count('引き分け'), actionLimit: count('手数上限'),
    answerLimit: count('回答上限'), timeouts: count('時間切れ'), exceptions: count('例外'),
    decided, winRate: decided ? wins / decided : null, wilson95: decided ? wilsonInterval(wins, decided) : null,
    medianActions: median(results.flatMap((result) => result.actions ?? [])),
    defeats: reasons.includes(null) ? null : {
      スマッシュ: reasons.filter((conditions) => conditions?.includes('スマッシュ')).length,
      山札: reasons.filter((conditions) => conditions?.includes('山札')).length,
    },
  }
}

function groups(games: Finished[], keyOf: (game: Finished) => string) {
  const grouped = new Map<string, Finished[]>()
  for (const game of games) {
    const key = keyOf(game)
    const list = grouped.get(key) ?? []
    list.push(game)
    grouped.set(key, list)
  }
  return grouped.values()
}

// 1 回の評価で CPU、上限、禁止／制限リストは共通。シードは照合にだけ使い、集計には含めない。
export function summarize(games: Finished[]) {
  const rows = []
  const pairs = []
  const winsFor = new Map<string, string>()
  for (const group of groups(games, ({ match }) => JSON.stringify([match.variant, opponentOf(match).id]))) {
    const first = group[0]
    if (!first) continue
    const { match } = first
    const target = match.decks[match.seat]
    for (const position of ['全体', '先攻', '後攻'] as const) {
      const results = group.filter((game) => position === '全体' || positionOf(game) === position)
      rows.push({
        variant: match.variant, deck: target.id, size: target.cards.length, opponent: opponentOf(match).id,
        position, ...tally(results.map((game) => game.result)),
      })
    }
  }
  for (const group of groups(games, ({ match }) => JSON.stringify([opponentOf(match).id, match.seat, match.seed]))) {
    const before = group.find(({ match }) => match.variant === '元')
    const after = group.find(({ match }) => match.variant === '差し替え後')
    if (!before || !after) continue
    if (positionOf(before) !== positionOf(after)) throw new Error('差し替え前後で先後が異なります')
    const describe = ({ id, result }: Finished) => ({ id, outcome: result.outcome })
    pairs.push({
      opponent: opponentOf(before.match).id, seat: before.match.seat, position: positionOf(before),
      before: describe(before), after: describe(after),
    })
    if (before.result.outcome === '負け' && after.result.outcome === '勝ち') winsFor.set(before.id, after.id)
    if (after.result.outcome === '負け' && before.result.outcome === '勝ち') winsFor.set(after.id, before.id)
  }
  const reversals = pairs.filter(({ before, after }) => winsFor.get(before.id) === after.id || winsFor.get(after.id) === before.id)

  // 逆転した対を優先する。それ以外は同じデッキ・相手・席・先後の勝ち試合を順番に使う。
  for (const group of groups(games, (game) => JSON.stringify([
    game.match.variant, opponentOf(game.match).id, game.match.seat, positionOf(game),
  ]))) {
    const wins = group.filter((game) => game.result.outcome === '勝ち')
    if (!wins.length) continue
    let next = 0
    for (const game of group) {
      if (game.result.outcome !== '負け' || winsFor.has(game.id)) continue
      const win = wins[next++ % wins.length]
      if (win) winsFor.set(game.id, win.id)
    }
  }
  const examples = games.filter((game) => game.result.outcome === '負け')
    .map((game) => ({ loss: game.id, win: winsFor.get(game.id) ?? null }))
  const used = new Set(examples.flatMap(({ loss, win }) => [loss, win]))
  const scenes = games.filter((game) => used.has(game.id)).flatMap((game) => {
    const { id, match, result } = game
    return game.scenes.map((scene) => ({
      id, variant: match.variant, deck: match.decks[match.seat].id, opponent: opponentOf(match).id,
      position: positionOf(game), outcome: result.outcome, defeats: result.defeats, ...scene,
    }))
  })
  const first = games[0]?.match
  if (!first) throw new Error('集計対象の試合がありません')
  const summary = {
    games: games.length, cpu: first.cpus[first.seat], opponentCpu: first.cpus[first.seat === 0 ? 1 : 0],
    restriction: first.restriction, maxActions: first.maxActions, maxAnswers: first.maxAnswers, timeoutMs: first.timeoutMs,
    denominator: '勝ち＋負け', rows, pairs, reversals, examples,
  }
  return { summary, scenes }
}

export function tableOf(summary: ReturnType<typeof summarize>['summary']): string {
  const percent = (rate: number) => `${(100 * rate).toFixed(1)}%`
  const lines = ['デッキ（枚数） 対 相手  先後  勝 敗 分 手数上限 回答上限 時間切れ 例外  勝率（勝＋敗を分母） Wilson 95%  手数中央値  敗北（スマッシュ／山札）']
  for (const row of summary.rows) {
    const rate = row.winRate === null ? '—' : `${percent(row.winRate)} (${row.wins}/${row.decided})`
    const interval = row.wilson95 ? `${percent(row.wilson95.lower)}〜${percent(row.wilson95.upper)}` : '—'
    const reasons = row.defeats ? `${row.defeats.スマッシュ}／${row.defeats.山札}` : '—'
    lines.push([
      `${row.variant} ${row.deck}（${row.size}） 対 ${row.opponent}`, row.position, row.wins, row.losses, row.draws,
      row.actionLimit, row.answerLimit, row.timeouts, row.exceptions, rate, interval, row.medianActions ?? '—', reasons,
    ].join('  '))
  }
  if (summary.pairs.length) {
    lines.push(`${summary.pairs.length} 組中、勝敗が逆転したのは ${summary.reversals.length} 組`)
    for (const pair of summary.reversals) {
      lines.push(`  対 ${pair.opponent} ${pair.position}  ${pair.before.id} ${pair.before.outcome} → ${pair.after.id} ${pair.after.outcome}`)
    }
  }
  return lines.join('\n')
}

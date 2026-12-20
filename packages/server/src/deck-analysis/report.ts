import type { tally } from '../deck-evaluation/summary.js'
import type { Review } from './proposals.js'

type Counts = ReturnType<typeof tally>

export interface Comparison {
  readonly opponent: string
  readonly before: Counts
  readonly after: Counts
  readonly reversals: { won: number; lost: number } | null
}

export interface Finding {
  readonly review: Review
  readonly comparisons: Comparison[]
}

function escapeMarkdown(text: string) {
  // 理由やキーは入力由来。改行、リンク、HTML、表の区切りをそのまま Markdown に渡さない。
  return text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/[\\`|<>&!#*_[\]()~]/gu, (token) => `&#${token.charCodeAt(0)};`)
}

function formatRate(counts: Counts) {
  const percent = (value: number) => (value * 100).toFixed(1) + '%'
  const { total, wins, losses, winRate, wilson95 } = counts
  const rate = winRate === null || !wilson95 ? '—' :
    `${percent(winRate)}（${percent(wilson95.lower)}〜${percent(wilson95.upper)}）`
  return `${rate} ${wins}勝${losses}敗 / ${total}回`
}

function describeReview(review: Review) {
  if (review.kind === '除外') return ['除外', review.reason]
  if (review.kind === 'deck') {
    const { out, in: added, reason, evidence_scene_ids: evidence } = review.proposal
    return [`デッキ　外す ${out.join('、') || 'なし'} → 入れる ${added.join('、') || 'なし'}`,
      `${reason}（根拠　${evidence.join('、') || '集計'}）`]
  }
  const { scene } = review.decision
  return [`手筋　${scene.scene_id} ${scene.purpose}　${scene.selected} → ${review.proposal.instead}`,
    review.proposal.reason]
}

export function renderReport(findings: Finding[]) {
  const lines = [
    '# 提案ごとの比較', '',
    '勝率の分母は勝ち＋負け。括弧内は各勝率の Wilson 95% 信頼区間です。採用は自動で判定しません。', '',
    '| 案 | 相手 | 元の勝率 | 提案の勝率 | 負→勝 / 勝→負 |',
    '| --- | --- | --- | --- | --- |',
  ]
  const details: string[] = []
  for (const [index, { review, comparisons }] of findings.entries()) {
    const number = index + 1
    const [title, reason] = describeReview(review).map(escapeMarkdown)
    details.push(`## ${number}. ${title}`, '', reason ?? '', '')
    if (!comparisons.length) {
      const status = review.kind === '除外' ? '除外' : '合法手の検査済み・対戦未実施'
      lines.push(`| ${number} | ${status} | — | — | — |`)
    }
    for (const { before, after, opponent, reversals } of comparisons) {
      const changes = reversals ? `${reversals.won} / ${reversals.lost}` : '—'
      lines.push(`| ${number} | ${escapeMarkdown(opponent)} | ${formatRate(before)} | ${formatRate(after)} | ${changes} |`)
    }
  }
  if (!findings.length) lines.push('', '提案はありません。')
  return [...lines, '', ...details].join('\n')
}

export function serializeFindings(findings: Finding[]) {
  // 対応表とデッキの全配列は検証用の原本に残す。人に見せる結果には含めない。
  return JSON.stringify(findings.map(({ review, comparisons }, index) => ({
    number: index + 1, ...(review.kind === '除外' ? review : { proposal: review.proposal }), comparisons,
  })), null, 2) + '\n'
}

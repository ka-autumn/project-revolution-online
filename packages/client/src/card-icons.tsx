import type { MoveDirection, Square, TriggerFilter, TriggerIcon } from '@revolution/engine'

import reverseStarIcon from './assets/reverse-star.svg'
import starIcon from './assets/star.svg'
import { renderDetachedElement } from './detached-render.js'
import { printedSquareLabel, triggerFilterText, triggerIconLabel } from './view-model.js'
import type { FaceFields } from './view-model.js'

/*
 * カードのアイコン（スター・ムーブアイコン・トリガーアイコン）の部品（ADR-0027・ADR-0078）。面の中と、
 * 面の外（カードの詳細・絞り込みなど）の両方で使う。面の外で命令的に組み立てている所は、下の
 * `〜Element` の橋渡しを呼ぶ。
 */

/**
 * スターアイコン。1 個なら ★ だけ、2 個以上は数字入りの ★（ダブルスター、総合ルール
 * 第2部 第7章 4）にする。持たなければ何も描かない。
 */
export function Star({ count, reverse }: { readonly count: number; readonly reverse: boolean }) {
  if (count <= 0) return null

  return (
    <span class={`star${reverse ? ' star--reverse' : ''}`} role="img" aria-label={`${reverse ? 'リバーススター' : 'スター'} ${count}`}>
      <img src={reverse ? reverseStarIcon : starIcon} alt="" />
      {count >= 2 && <span class="">{String(count)}</span>}
    </span>
  )
}

/**
 * ムーブアイコン。動ける向きだけ白く、ほかは暗くする（総合ルール 第2部 第11章）。継続効果が移動方向を置き換えて
 * 失った向き（`lost`、ADR-0071）は、薄い赤の破線で縁取った矢印で残す。
 */
export function MoveIcon({ directions, lost = [], decorativeClass }: {
  readonly directions: readonly MoveDirection[]
  readonly lost?: readonly MoveDirection[] | undefined
  /** 形を見せるだけの所（絞り込みの選択肢）で付ける class。付ければ、読み上げの名前を持たない。 */
  readonly decorativeClass?: string
}) {
  const arrow = (direction: MoveDirection, d: string) => (
    <path
      d={d}
      fill={directions.includes(direction) ? '#fff' : '#4a4a4a'}
      {...(lost.includes(direction)
        ? { stroke: '#ffb3b3', 'stroke-width': '0.55', 'stroke-dasharray': '0.9 0.7', 'stroke-linejoin': 'round' as const }
        : {})}
    />
  )

  return (
    <svg
      class={decorativeClass === undefined ? 'move-icon' : `move-icon ${decorativeClass}`}
      viewBox="0 0 20 20"
      {...(decorativeClass === undefined
        ? { role: 'img', 'aria-label': `ムーブアイコン：${directions.join('・')}${lost.length > 0 ? `（失った向き：${lost.join('・')}）` : ''}` }
        : {})}
    >
      <path d="M10 0.6 19.4 10 10 19.4 0.6 10Z" fill="#2a2a2a" stroke="#fff" stroke-width="0.8" />
      {arrow('上', 'M10 2.6 12.4 6H7.6Z')}
      {arrow('下', 'M10 17.4 12.4 14H7.6Z')}
      {arrow('左', 'M2.6 10 6 7.6V12.4Z')}
      {arrow('右', 'M17.4 10 14 7.6V12.4Z')}
      <circle cx="10" cy="10" r="2.6" fill="#c81c1c" stroke="#fff" stroke-width="0.6" />
    </svg>
  )
}

/** `MoveIcon` の橋渡し。 */
export function moveIconElement(directions: readonly MoveDirection[], lost: readonly MoveDirection[] = []): SVGElement {
  return renderDetachedElement<SVGElement>(<MoveIcon directions={directions} lost={lost} />)
}

/** 角の丸い長方形 1 つ。トリガーアイコンの図を組み立てる時に使う。 */
function iconRect(x: number, y: number, width: number, height: number, attributes: Readonly<Record<string, string>>) {
  return <rect x={String(x)} y={String(y)} width={String(width)} height={String(height)} rx="0.6" {...attributes} />
}

/** トリガーアイコンの図の中に書く文字。幅に収まらなければ、`maxWidth` に詰める。 */
function iconText(text: string, x: number, y: number, size: number, maxWidth: number) {
  // 全角は文字の高さと同じ幅、半角は 6 割として、書いた時の幅を見積もる。
  const natural = [...text].reduce((sum, char) => sum + ((char.codePointAt(0) ?? 0) > 255 ? size : size * 0.6), 0)

  return (
    <text
      x={String(x)}
      y={String(y)}
      font-size={String(size)}
      font-weight="500"
      font-family="sans-serif"
      fill="#fff"
      textLength={String(Math.min(natural, maxWidth))}
      lengthAdjust="spacingAndGlyphs"
    >
      {text}
    </text>
  )
}

/** 暗い地の左上に書く「Attack」「Smash」の文字と、地そのもの。印刷されたアイコンの枠である。 */
function iconBackground(caption: string, captionWidth: number) {
  return [<rect x="0" y="0" width="20.6" height="20.6" rx="1.4" fill="#4a4440" />, iconText(caption, 1, 4, 2.7, captionWidth)]
}

/** 印刷されたカードの絵。縦横どちらにも使う。枠は青、帯は灰色。 */
function iconCard(x: number, y: number, width: number, height: number) {
  return iconRect(x, y, width, height, { fill: '#fff', stroke: '#2a4fb0', 'stroke-width': '0.5' })
}

/** カードの絵の中の帯（カードの下端か上端を示す灰色の筋）。 */
function iconBand(x: number, y: number, width: number, height: number) {
  return <rect x={String(x)} y={String(y)} width={String(width)} height={String(height)} fill="#9a9a9a" />
}

/**
 * 攻撃のトリガーアイコン。印刷をなぞる（ADR-0039）。上の相手のカード（帯が上で、相手の向き）から、
 * 下の味方のカードへ、矢印が下りる。絞り込みは、左下に文字で書く。
 */
function attackIconParts(filter: TriggerFilter | undefined) {
  return [
    ...iconBackground('Attack', 9.6),
    iconCard(11.6, 1.2, 7.8, 8.6),
    iconBand(12.1, 1.7, 6.8, 1.4),
    iconCard(7, 8.2, 9, 11.2),
    iconBand(7.6, 15.2, 7.8, 1.6),
    iconBand(7.6, 17.3, 7.8, 1.2),
    <path d="M12.6 5.6V12" stroke="#f08a1c" stroke-width="1.4" fill="none" />,
    <path d="M9.8 11.2H15.4L12.6 15Z" fill="#e8501a" />,
    filter !== undefined && iconText(triggerFilterText(filter), 1, 18.6, 2.8, 5.6),
  ]
}

/**
 * スマッシュのトリガーアイコン。印刷をなぞる（ADR-0039）。相手の縦向き（リリース状態）のカード
 * （上下逆）から、横向き（フリーズ状態）のカードへ、曲がった矢印が上る。横向きのカードを上に重ねる。
 */
function smashIconParts() {
  return [
    ...iconBackground('Smash', 8.6),
    iconCard(10.6, 6.4, 8.8, 12.8),
    iconBand(11.2, 7, 7.6, 1.2),
    iconBand(11.2, 8.6, 7.6, 1.4),
    iconCard(1.2, 5.2, 12.4, 8.6),
    iconBand(10, 5.8, 1.4, 7.4),
    iconBand(11.8, 5.8, 1.2, 7.4),
    <path d="M14.6 17.6C10.6 17.6 7.6 16.6 7.2 13.6" stroke="#f08a1c" stroke-width="1.3" fill="none" />,
    <path d="M5 14.4H9.4L7.2 11.2Z" fill="#e8501a" />,
  ]
}

/** 色つきの地。プラン・捨札のトリガーアイコンの枠である（印刷では枠の色がそれぞれ違う）。 */
function iconFrame(fill: string) {
  return <rect x="0" y="0" width="20.6" height="20.6" rx="1.4" fill={fill} />
}

/**
 * プランのトリガーアイコン。印刷をなぞる（ADR-0072）。紫がかった暗い枠の右上に「Plan」、左下に
 * 「Unit」。右寄りに、橙の光を背にした、縦向きの重なったカードの山（相手のカードと分かるように、帯が上）。
 */
function planIconParts() {
  return [
    iconFrame('#4a3f58'),
    iconText('Plan', 13.6, 4, 2.7, 6),
    iconText('Unit', 1, 19.4, 2.7, 6),
    <circle cx="12.1" cy="11.2" r="7" fill="#f08a1c" opacity=".55" />,
    <circle cx="12.1" cy="11.2" r="5" fill="#f6b04a" opacity=".8" />,
    iconCard(8, 8.4, 8.2, 10.6),
    iconCard(8, 7, 8.2, 10.6),
    iconCard(8, 5.6, 8.2, 10.6),
    iconBand(8.6, 6.2, 7, 1.4),
    iconBand(8.6, 7.9, 7, 1.2),
  ]
}

/**
 * 捨札のトリガーアイコン。印刷をなぞる（ADR-0072）。青い枠の上に「Opponent's turn」（2 行）。左に
 * 白い縦向きのカード、橙の矢印が右へ伸びて、白いドクロのマーク（クロスボーン）につながる。
 */
function discardIconParts() {
  const eye = (cx: string) => <circle cx={cx} cy="12" r=".6" fill="#244a8c" />

  return [
    iconFrame('#244a8c'),
    iconText("Opponent's", 1, 3.9, 2.4, 18.6),
    iconText('turn', 1, 6.7, 2.4, 5.2),
    iconCard(1.6, 8.6, 6.8, 10.2),
    iconBand(2.2, 14.8, 5.6, 1.4),
    iconBand(2.2, 16.7, 5.6, 1.2),
    <path d="M8.8 13.8H12" stroke="#f08a1c" stroke-width="1.3" fill="none" />,
    <path d="M11.4 11.6V16L14 13.8Z" fill="#e8501a" />,
    <circle cx="16.6" cy="12" r="2.4" fill="#fff" />,
    eye('15.7'),
    eye('17.5'),
    <rect x="15.6" y="13.9" width="2" height="1.1" fill="#fff" />,
    <path d="M14.2 16.4L19 19.2M19 16.4L14.2 19.2" stroke="#fff" stroke-width="1.1" stroke-linecap="round" fill="none" />,
  ]
}

/**
 * 侵入のトリガーアイコン。侵入の対象のスクエアは赤、ほかは濃い灰色にする（総合ルール 第2部
 * 第12章）。図は印刷された向き（支配者の手前を基準にした向き、`printedSquareLabel`）のまま。
 */
function intrusionIconParts(cells: readonly Square[]) {
  const parts = [<rect x="0" y="0" width="20.6" height="20.6" rx="1.4" fill="#4d4d4d" stroke="#222" stroke-width="0.6" />]
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 3; column++) {
      const hit = cells.some((square) => square.row === row && square.column === column)
      // 印刷の行 0 は支配者の味方エリア（手前）なので、図では下段に描く。
      const x = 1 + column * 6.2, y = 1 + (2 - row) * 6.2
      parts.push(iconRect(x, y, 5.6, 5.6, { fill: hit ? '#e8202a' : '#4d4d4d', rx: '.15', stroke: '#b9b6b0', 'stroke-width': '.23' }))
      parts.push(<path d={`M${x+5.37} ${y+.23}H${x+.23}V${y+5.37}`} fill="none" stroke="#000" stroke-opacity=".68" stroke-width=".42" aria-hidden="true" />)
      parts.push(<path d={`M${x+.23} ${y+5.37}H${x+5.37}V${y+.23}`} fill="none" stroke="#fff" stroke-opacity=".58" stroke-width=".32" aria-hidden="true" />)
    }
  }

  return parts
}

/** トリガーアイコンの図の中身。知らない種類は、図を描かない（ADR-0038）。 */
function triggerIconParts(icon: TriggerIcon) {
  switch (icon.kind) {
    case '侵入':
      return intrusionIconParts(icon.squares)
    case '攻撃':
      return attackIconParts(icon.filter)
    case 'スマッシュ':
      return smashIconParts()
    case 'プラン':
      return planIconParts()
    case '捨札':
      return discardIconParts()
    default:
      icon satisfies never
      return null
  }
}

/**
 * トリガーアイコンの図。種類ごとに描き分ける（ADR-0039）。知らない種類は、図を描かず、読めない
 * と言う（ADR-0038）。古いサーバが送るスクエアの並びも、種類を持たないので、ここに落ちる。
 */
function TriggerFigure({ icon }: { readonly icon: TriggerIcon }) {
  return (
    <svg class="trigger-icon" viewBox="0 0 20.6 20.6" role="img" aria-label={`トリガーアイコン：${triggerIconLabel(icon, printedSquareLabel)}`}>
      {triggerIconParts(icon)}
    </svg>
  )
}

type IconFields = Pick<FaceFields, 'moveIcon' | 'triggerIcon'> & { readonly lostMoveIcon?: readonly MoveDirection[] }

/**
 * ムーブアイコン（ユニット）・トリガーアイコン（トラップ）を、枠に入れる。どちらも無ければ
 * 何も描かない。ムーブアイコンは右、トリガーアイコンは印刷と同じくテキストの側の左に置く
 * （`card__icons--trigger`、ADR-0027）。
 */
export function CardIcons({ card }: { readonly card: IconFields }) {
  if (card.moveIcon.length === 0 && card.triggerIcon === undefined) return null
  const moves = card.moveIcon.length > 0

  return (
    <div class={moves ? 'card__icons' : 'card__icons card__icons--trigger'}>
      {moves ? <MoveIcon directions={card.moveIcon} lost={card.lostMoveIcon} /> : <TriggerFigure icon={card.triggerIcon!} />}
    </div>
  )
}

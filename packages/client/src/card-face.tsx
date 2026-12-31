import type { Color, MakerCatalog, PlanKeyword, WireCardFace } from '@revolution/engine'
import type { HTMLAttributes } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'

import blackLevelIcon from './assets/level-icons/黒.svg'
import blueLevelIcon from './assets/level-icons/青.svg'
import greenLevelIcon from './assets/level-icons/緑.svg'
import redLevelIcon from './assets/level-icons/赤.svg'
import whiteLevelIcon from './assets/level-icons/白.svg'
import { applyCardArtwork, artworkOrigin } from './card-art.js'
import { CardIcons, Star } from './card-icons.js'
import { makerLogoUrl, makerNameOf, printedSymbolsOf } from './card-metadata.js'
import { CardTextParagraphs } from './card-text.js'
import { GrantedParagraphs, Keywords } from './granted-keyword.js'
import { appliedMoveIconOf, faceFieldsOf, lostMoveIconOf, primaryColorOf } from './view-model.js'
import type { CardView, FaceFields, GrantedKeyword, ModifiedData } from './view-model.js'

/*
 * カードの面の部品（ADR-0027・ADR-0028・ADR-0078）。盤面とデッキ構築で共有する。
 *
 * 描いた面は残して、差分を当てて描き直せる。面の中の並びは部品が直に描き、絵の当て方
 * （`applyCardArtwork`）は要素に CSS 変数を設定するだけで、並びを変更しない。
 */

/** レベルアイコンの SVG。色ごとに形が違う（開発者が用意した原本をそのまま使う）。 */
export const LEVEL_ICON_URL: Readonly<Record<Color, string>> = {
  赤: redLevelIcon,
  黒: blackLevelIcon,
  青: blueLevelIcon,
  白: whiteLevelIcon,
  緑: greenLevelIcon,
}

/** 面を組み立てるときのオプション。 */
export interface FaceOptions {
  /** 詳細（拡大）として表示するか。テキストの枠が付き、並びが変化する。 */
  readonly big?: boolean
  /** 別に全文がある詳細では false にして、面の本文欄を省く。 */
  readonly showText?: boolean
}

/**
 * 面を組み立てるのに要る項目（ADR-0028）。盤面のカード（`CardView`）と、デッキ構築の
 * プール・デッキのカード（`PoolCardFace`）の両方をここから作成できる。
 */
type FaceCard = FaceFields & {
  readonly modified: ModifiedData | undefined
  readonly damage: number
  /** `keywords` のうち、与えられたもの。盤面のカードだけが持つ（デッキ構築のカードは持たない）。 */
  readonly grantedKeywords?: readonly GrantedKeyword[]
}

/** 面の部品が共通で受け取るもの。 */
type FaceProps = FaceOptions & { readonly makerCatalog: MakerCatalog }

/**
 * ＢＰ・ＳＰ 1 つ。継続効果で元の値から変化していれば、上がった・下がったを色と▲▼で示す。
 * 色だけに頼らないので、読み上げには元の値も伝える（#91）。上がった・下がったは
 * `view-model.ts`（`ModifiedData.bpDirection`）がすでに決定しており、ここでは受け取った値を
 * 描くだけである（#207）。
 */
function Stat({ kind, label, base, modified, direction }: {
  readonly kind: 'bp' | 'sp'
  readonly label: string
  readonly base: number
  readonly modified: number | undefined
  readonly direction: '上' | '下' | undefined
}) {
  const value = modified ?? base
  const valueText = String(value)

  return (
    <span
      class={`card__${kind}${direction === undefined ? '' : ` card__${kind}--${direction}`}`}
      aria-label={`${label} ${value}${direction === undefined ? '' : `（元は ${base}）`}`}
    >
      {kind === 'sp' && valueText.length > 4 ? <span class="" style={{ fontSize: `${400 / valueText.length}%` }}>{valueText}</span> : valueText}
    </span>
  )
}

// 複数のカードが同じロゴを同時に表示する。読み込み済みの画像を保持して、
// 描き直した面でも load を待たずに同じ URL を背景に指定する（#409）。
const loadedBlockLogos = new Map<string, HTMLImageElement>()
const BLOCK_LOGO_LIMIT = 128

function rememberBlockLogo(url: string, image: HTMLImageElement): void {
  loadedBlockLogos.set(url, image)
  if (loadedBlockLogos.size > BLOCK_LOGO_LIMIT) loadedBlockLogos.delete(loadedBlockLogos.keys().next().value!)
}

/** ロゴの画像を読み込んで、読み込めたら `onLoad` を呼ぶ。戻り値を呼ぶと、`onLoad` を呼ばなくする。 */
function loadBlockLogo(url: string, onLoad: (image: HTMLImageElement) => void): () => void {
  let wanted = true
  const image = document.createElement('img')
  image.addEventListener('load', () => {
    if (image.naturalWidth === 0 || image.naturalHeight === 0) return
    // 待っていた要素が無くなっていても、画像は次に描くロゴのために覚える。
    rememberBlockLogo(url, image)
    if (wanted) onLoad(image)
  }, { once: true })
  image.src = url

  return () => {
    wanted = false
  }
}

/**
 * `url` の読み込み済みの画像。読み込めるまでは `undefined`。
 *
 * 一度表示した画像は部品が持ち続ける。覚える件数の上限を超えて忘れても、表示中のロゴは文字に戻らない。
 */
function useBlockLogo(url: string | undefined): HTMLImageElement | undefined {
  const shown = useRef<{ readonly url: string; readonly image: HTMLImageElement } | undefined>(undefined)
  const [, setLoadedUrl] = useState<string>()
  const remembered = url === undefined ? undefined : loadedBlockLogos.get(url)
  if (url !== undefined && remembered !== undefined) shown.current = { url, image: remembered }
  // `useEffect` は描画の後へ遅れるので使わない。要素を組み立てた時点で読み込み始める。
  useLayoutEffect(() => {
    if (url === undefined || shown.current?.url === url) return

    return loadBlockLogo(url, (image) => {
      shown.current = { url, image }
      setLoadedUrl(url)
    })
  }, [url])

  return shown.current?.url === url ? shown.current?.image : undefined
}

/** ブロックのロゴ 1 つ。画像を読み込めるまでは、メーカーシンボルの文字を表示する。 */
function BlockLogo({ symbol, colors, makerCatalog }: { readonly symbol: string; readonly colors: readonly Color[]; readonly makerCatalog: MakerCatalog }) {
  const path = Object.hasOwn(makerCatalog, symbol) ? makerCatalog[symbol]?.logo : undefined
  const image = useBlockLogo(path === undefined ? undefined : makerLogoUrl(path, primaryColorOf(colors), artworkOrigin()))
  const name = makerNameOf(symbol, makerCatalog)

  return (
    <span
      class={image === undefined ? 'block-logo' : 'block-logo block-logo--image'}
      role="img"
      aria-label={`ブロック：${name}`}
      title={name}
      style={image === undefined ? undefined : { width: `${(2.2 * image.naturalWidth) / image.naturalHeight}em`, backgroundImage: 'url(' + JSON.stringify(image.src) + ')' }}
    >
      {image === undefined && <span class="" style={{ '--block-logo-label-length': String(symbol.length) }}>{symbol}</span>}
    </span>
  )
}

/** 面の下段の、属性（継続効果で加わった分は `+` を付ける、#91）とＢＰ・ＳＰ。 */
function TraitsAndStats({ card, makerCatalog }: { readonly card: FaceCard; readonly makerCatalog: MakerCatalog }) {
  const added = (card.modified?.addedAttributes ?? []).map((attribute) => `+${attribute}`)
  const traits = [...card.attributes, ...added]
  const symbols = printedSymbolsOf(card)
  const unit = card.type === 'ユニット'

  const hasStats = unit || symbols.length > 0
  if (traits.length === 0 && !hasStats) return null

  return (
    <div class="card-art-footer">
      {traits.length > 0 && <span class="card__traits">{traits.join(' | ')}</span>}
      {hasStats && (
        <div class="card__stats">
          {unit && card.bp !== undefined && <Stat kind="bp" label="BP" base={card.bp} modified={card.modified?.bp} direction={card.modified?.bpDirection} />}
          <span class="block-logos">
            {symbols.map((symbol) => <BlockLogo symbol={symbol} colors={card.colors} makerCatalog={makerCatalog} />)}
          </span>
          {unit && card.sp !== undefined && <Stat kind="sp" label="SP" base={card.sp} modified={card.modified?.sp} direction={card.modified?.spDirection} />}
        </div>
      )}
    </div>
  )
}

/** レベルの表示（アイコン＋数字）。面を表示しない所（1 行表示）では、`spoken` で読み上げの名前を付ける。 */
export function LevelBadge({ colors, level, spoken }: { readonly colors: readonly Color[]; readonly level: number; readonly spoken?: boolean }) {
  return (
    <span class="card__level" {...(spoken === true ? { role: 'img', 'aria-label': `レベル ${level}` } : {})}>
      <img src={LEVEL_ICON_URL[primaryColorOf(colors)]} alt="" />
      <span class="">{String(level)}</span>
    </span>
  )
}

/** 面の根の要素のクラス。種別と本文の有無で、CSS が絵と枠の置き方を変更する。 */
function faceClassOf(type: FaceFields['type'], showText: boolean | undefined): string {
  return [
    'card__face',
    showText === false ? 'card-art-textless' : '',
    'card-art-face',
    type !== 'ユニット' ? 'card-art-nonunit' : '',
    type === 'トラップ' ? 'card-art-trap' : '',
  ]
    .filter((name) => name !== '')
    .join(' ')
}

/** 表向きの面。盤面（`CardFace`）とデッキ構築（`PoolCardFace`）で共有する（ADR-0028）。 */
function VisibleFace({ card, big, showText, makerCatalog }: FaceProps & { readonly card: FaceCard }) {
  const ref = useRef<HTMLDivElement>(null)
  const artworkPath = card.artwork?.url
  // 子の layout effect（ロゴ）の後に走る。`useEffect` は描画の後へ遅れるので使わない。
  useLayoutEffect(() => {
    applyCardArtwork(ref.current!, card)
  }, [artworkPath])

  // 継続効果が移動方向を変更していれば、変更後の向きで描く（ADR-0071）。
  const icons = <CardIcons card={{ ...card, moveIcon: appliedMoveIconOf(card), lostMoveIcon: lostMoveIconOf(card) }} />
  const keywords = <Keywords keywords={card.keywords} granted={card.grantedKeywords} />
  const flavor = card.artwork?.flavor

  return (
    // 絵が替わる時は、要素ごと作成し直す。`card-art.ts` は、一度置かれた要素の絵を差し替えない。
    <div key={artworkPath ?? ''} ref={ref} class={faceClassOf(card.type, showText)}>
      <div class="card__top">
        <LevelBadge colors={card.colors} level={card.level} />
        <span class="card__kind">{card.type}</span>
      </div>
      <div class="card__bottom">
        <div class="card__title">
          <Star count={card.stars} reverse={false} />
          <Star count={card.reverseStars} reverse />
          <span class="card__name">{card.name}</span>
          {big && keywords}
        </div>
        {big && showText !== false ? (
          <div class="card__text">
            <div class="card__lines">
              {flavor ? <p class="card-art-flavor">{`【${flavor}】`}</p> : null}
              <CardTextParagraphs lines={card.text} />
              <GrantedParagraphs granted={card.grantedKeywords ?? []} />
            </div>
            {icons}
          </div>
        ) : (
          icons
        )}
        <TraitsAndStats card={card} makerCatalog={makerCatalog} />
      </div>
      {card.damage > 0 && <span class="card__damage">{`ダメージ ${card.damage}`}</span>}
    </div>
  )
}

/**
 * 盤面のカードの見える面。詳細の札はこの外側に置く（`board-card.tsx` の `BoardCard`）。
 *
 * フリーズを横倒しにする（総合ルール 第2部 第24章）のはこの要素で、外枠の `card` は回らない。
 * 裏向きなら中身は空にする（裏面の絵柄は CSS が受け持つ）。
 */
export function CardFace({ card, ...props }: FaceProps & { readonly card: CardView }) {
  if (card.kind === '裏') return <div class="card__face" />

  return <VisibleFace card={card} {...props} />
}

/**
 * デッキ構築のプール・デッキの一覧で使う、盤面に関わらないカードの面（ADR-0028）。継続効果・
 * ダメージは盤面でしか起きないので、変更なし・ダメージ 0 として描く。
 */
export function PoolCardFace({ face, ...props }: FaceProps & { readonly face: WireCardFace }) {
  return <VisibleFace card={{ ...faceFieldsOf(face), modified: undefined, damage: 0 }} {...props} />
}

/** カードの面を、盤面に関わらない場所（プール・デッキ・デッキ一覧）で使う枠に入れたもの（ADR-0028）。 */
export function PoolCard({ face, pinned, frame, ...props }: FaceProps & {
  readonly face: WireCardFace
  readonly pinned?: boolean
  /** 枠の要素に付ける属性とイベント。 */
  readonly frame?: HTMLAttributes<HTMLDivElement>
}) {
  const classes = ['card', `card--色-${primaryColorOf(face.colors)}`]
  if (props.big) classes.push('card--拡大')
  if (pinned) classes.push('card--詳細中')

  return (
    <div class={classes.join(' ')} {...frame}>
      <PoolCardFace face={face} {...props} />
    </div>
  )
}

/** カードの裏面。表紙のカードが決定されない時などに表示する。 */
export function BackCard() {
  return (
    <div class="card card--back">
      <div class="card__face" />
    </div>
  )
}

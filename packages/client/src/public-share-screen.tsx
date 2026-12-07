import type { MakerCatalog, PublicShare, PublicShareCard } from '@revolution/engine'

import { Flavor } from './card-notes.js'
import { CardTextParagraphs } from './card-text.js'
import { printedDetailsOf } from './deck-builder.js'
import { publicCardSections } from './recipe.js'
import type { CopyState } from './recipe.js'

/**
 * 公開ページ（`/share/<鍵>`）の部品（ADR-0022・ADR-0078）。
 *
 * ここに判断を置かない。何を表示するかは届いたものがすでに決定していて、ここは並べるだけである（#14）。
 */

/** 読み込んでいる間（`public-share.tsx` の `mountPublicShare`）。 */
export function PublicShareLoading() {
  return <section class="decks public-share">読み込んでいます…</section>
}

/**
 * 開けなかった時（ADR-0022、#197）。取り消された共有と、知らない鍵は同じ形式で表示する——対戦サーバの
 * 返事（404）の時点ですでに見分けが付かない（`serve.ts`）。
 */
export function PublicShareNotFound() {
  return <section class="decks public-share">この共有は見つかりませんでした。取り消されたか、URL が違います。</section>
}

/** カード 1 種の行。`detail` があれば表記の全部を出し、無ければレベル・色だけの要約にする。 */
function PublicShareCardRow({ card, makers }: { readonly card: PublicShareCard; readonly makers: MakerCatalog }) {
  const { detail } = card

  return (
    <div class="decks__row public-share__card">
      <span class="decks__name">{card.name}</span>
      <span class="decks__count">{`${card.count} 枚`}</span>
      {detail !== undefined ? (
        // 能力テキストとその他の表記は、ログインした人にだけ入る（ADR-0022）。`deck-builder.ts`
        // の `printedDetailsOf` と同じ書き出し方に揃える——詳しく表示する形式をここで作成し直さない。
        <div class="public-share__detail">
          <dl class="card__panel-rows">
            {printedDetailsOf(detail, [], makers).map((row) => (
              <>
                <dt class="card__panel-label">{row.label}</dt>
                <dd class="card__panel-value">{row.value}</dd>
              </>
            ))}
          </dl>
          {detail.artwork?.flavor ? <Flavor flavor={detail.artwork.flavor} colors={detail.colors} type={detail.type} /> : null}
          {/* 改行ごとに別の能力になる（総合ルール 第2部 第10章 1、第4部 第1章 3）ので、1 行ずつ表示する。 */}
          {detail.text.length > 0 ? (
            <div class="card__panel-text">
              <CardTextParagraphs lines={detail.text} className="card__panel-line" />
            </div>
          ) : null}
        </div>
      ) : card.type !== undefined ? (
        <span class="public-share__summary">{`Lv.${card.level}・${card.colors.length === 0 ? '無色' : card.colors.join('・')}`}</span>
      ) : null}
    </div>
  )
}

/**
 * 「コピーする」の進み具合（ADR-0022、#197）。
 *
 * 押すまでは `onCopy` を呼ぶだけのボタンで、繋ぐのは呼ぶ側（`public-share.tsx`）の仕事。
 * ここは `CopyState` をそのまま描き分けるだけで、いつ繋ぐかの判断は持たない。
 */
function PublicShareCopy({ copyState, onCopy }: { readonly copyState: CopyState; readonly onCopy: () => void }) {
  switch (copyState.kind) {
    case 'コピーできた':
      return (
        <div class="public-share__copy">
          <p class="public-share__copy-done">コピーしました。自分のデッキに入っています</p>
        </div>
      )
    case '名前が要る':
      // この公開ページの中に名前を決定する場所は作成しない。名前は ADR-0020 の持ち物で、入口を
      // 増やすと決定方法が 2 か所になる。ふだんの画面（`/`）への導線だけを添える。
      return (
        <div class="public-share__copy">
          <p class="public-share__copy-refusal">コピーするには、まず表示名を決めてください</p>
          <a class="public-share__copy-link" href="/">
            ふだんの画面を開く
          </a>
        </div>
      )
    case '行えなかった':
      return (
        <div class="public-share__copy">
          <p class="public-share__copy-refusal">{copyState.reason}</p>
        </div>
      )
    default:
      return (
        <div class="public-share__copy">
          <button class="choice__button" disabled={copyState.kind === '繋いでいます'} onClick={onCopy}>
            {copyState.kind === '繋いでいます' ? '繋いでいます…' : 'コピーする'}
          </button>
        </div>
      )
  }
}

export interface PublicShareViewProps {
  readonly share: PublicShare
  /** 販売元の表。カードの表記の「ブロック」の名前を取得する。 */
  readonly makers: MakerCatalog
  /** 未ログインの人に見せる、ログインへの誘い。 */
  readonly signInUrl: string
  readonly onLogin: () => void
  readonly copyState: CopyState
  readonly onCopy: () => void
}

/**
 * 公開された共有の本体（ADR-0022、#197）。ここだけ、ログインしていなくても開ける。
 *
 * 未ログインでは、名前・枚数・色・レベル・種別と、共有者・解説までしか出ない
 * （`PublicShareCard.detail` が無い）。ログインしていれば、能力テキストとその他の表記まで
 * 表示される——表示してよい量を決定するのは対戦サーバ（`server` の `recipe.ts` の `publicShareOf`）で、
 * ここは届いた形式のまま描くだけである。
 */
export function PublicShareView({ share, makers, signInUrl, onLogin, copyState, onCopy }: PublicShareViewProps) {
  const rules = share.restriction === undefined ? share.format : `${share.format}・${share.restriction.name}`

  return (
    <section class="decks public-share">
      <div class="decks__head">
        <h2 class="decks__title">{share.name}</h2>
      </div>
      <p class="public-share__sharer">{`共有者: ${share.sharer}`}</p>
      {share.description !== '' ? <p class="public-share__description">{share.description}</p> : null}
      <p class="public-share__rules">{`確かめた規定: ${rules}`}</p>
      {!share.authenticated ? (
        <div class="public-share__invite">
          <p class="public-share__invite-text">ログインすると、能力テキストまで見られます</p>
          {/* 移る前に、開いている共有の鍵を預ける（ADR-0022、#197）。既定のナビゲーションは止めない——
              `href` どおりに Google へ移りつつ、`onLogin` は同期で先に済ませる。 */}
          <a class="public-share__invite-link" href={signInUrl} onClick={onLogin}>
            ログインする
          </a>
        </div>
      ) : null}
      {/* 未ログインには表示されない（`share.share` が無い）。「コピーする」はログインした人にだけ表示する。 */}
      {share.share !== undefined ? <PublicShareCopy copyState={copyState} onCopy={onCopy} /> : null}
      {publicCardSections(share.cards).map((section) => (
        <>
          <h3 class="decks__title">{section.type ?? '取り下げられたカード'}</h3>
          <div class="decks__list">
            {section.cards.map((card) => (
              <PublicShareCardRow card={card} makers={makers} />
            ))}
          </div>
        </>
      ))}
    </section>
  )
}

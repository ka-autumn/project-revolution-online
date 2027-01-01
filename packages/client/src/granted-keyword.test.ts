// @vitest-environment happy-dom
import { h } from 'preact'
import { describe, expect, it } from 'vitest'
import type { PlanKeyword } from '@revolution/engine'
import { GrantedAbilitiesBox, GrantedParagraphs, Keyword, Keywords } from './granted-keyword.js'
import { renderDetachedElement, renderDetachedElements } from './test-support.js'
import type { GrantedAbilityView } from './view-model.js'

const grantedParagraphs = (granted: readonly PlanKeyword[]): HTMLParagraphElement[] =>
  renderDetachedElements<HTMLParagraphElement>(h(GrantedParagraphs, { granted }))
const grantedAbilitiesBox = (abilities: readonly GrantedAbilityView[]): HTMLElement => renderDetachedElement(h(GrantedAbilitiesBox, { abilities }))

const keywordElement = (keyword: PlanKeyword, granted = false): HTMLElement => renderDetachedElement(h(Keyword, { keyword, granted }))
/** 持たなければ並びを描かないので、`undefined`。 */
const keywordsElement = (keywords: readonly PlanKeyword[], granted: readonly PlanKeyword[] = []): HTMLElement | undefined =>
  renderDetachedElements<HTMLElement>(h(Keywords, { keywords, granted }))[0]

/** 並びの中のアイコン。 */
const iconsOf = (row: HTMLElement | undefined): readonly Element[] => Array.from(row?.children ?? [])

// ADR-0073。与えられたキーワード能力は、書かれたものと見分けて表示する。読み上げの文は、見た目では気づけないので、ここで確認する。
describe('キーワード能力のアイコン', () => {
  it('書かれたものは、キーワードの名前だけを読み上げ、強調のクラスを付けない', () => {
    const node = keywordElement('夢')

    expect(node.getAttribute('aria-label')).toBe('夢')
    expect(node.className).toBe('keyword keyword--夢')
  })

  it('与えられたものは、「（与えられた能力）」を添えて読み上げ、強調のクラスを付ける', () => {
    const node = keywordElement('夢', true)

    expect(node.getAttribute('aria-label')).toBe('夢（与えられた能力）')
    expect(node.className).toBe('keyword keyword--夢 keyword--与えられた')
    expect(node.getAttribute('role')).toBe('img')
  })

  it('並びのうち、与えられたものだけを強調する', () => {
    const row = keywordsElement(['夢', '希望'], ['夢'])

    expect(iconsOf(row).map((icon) => icon.getAttribute('aria-label'))).toEqual(['夢（与えられた能力）', '希望'])
  })

  it('与えられたものが無ければ、どれも強調しない', () => {
    const row = keywordsElement(['夢', '希望'])

    expect(iconsOf(row).map((icon) => icon.className.includes('keyword--与えられた'))).toEqual([false, false])
  })

  it('持たなければ、並びを作らない', () => {
    expect(keywordsElement([], [])).toBeUndefined()
  })
})

describe('カードの詳細に追加する、与えられたキーワード能力の行', () => {
  it('与えられたものが無ければ、行を作らない', () => {
    expect(grantedParagraphs([])).toEqual([])
  })

  it('1 つにつき 1 行で、「夢」の文は書かれたテキストと同じ文になる', () => {
    const [paragraph, ...rest] = grantedParagraphs(['夢'])

    expect(rest).toEqual([])
    expect(paragraph?.className).toBe('card__granted')
    expect(paragraph?.textContent).toBe('与えられた能力: 夢（プランゾーンからプレイできる）')
  })

  it('行頭の十字は読み上げの対象から外し、「与えられた能力」の注記は、読み上げ専用の要素で伝える', () => {
    const [paragraph] = grantedParagraphs(['夢'])
    const [mark, reading] = paragraph?.children ?? []

    expect(mark?.getAttribute('aria-hidden')).toBe('true')
    expect(mark?.getAttribute('class')).toBe('card__granted-mark')
    expect(reading?.className).toBe('card__granted-reading')
    expect(reading?.textContent).toBe('与えられた能力: ')
  })

  it('「●」は付けない', () => {
    const [paragraph] = grantedParagraphs(['夢'])

    expect(paragraph?.textContent.includes('●')).toBe(false)
  })
})

// ADR-0071。継続効果が与えた誘発型能力は、「与えられた能力」の枠に、能力 1 つにつき 1 行で表示する。
describe('カードの詳細の、与えられた誘発型能力の枠', () => {
  it('見出しと、与えられた能力 1 つにつき 1 行を並べる', () => {
    const box = grantedAbilitiesBox([
      { text: '1 つ目の文', until: 'ターンの終わりまで' },
      { text: '2 つ目の文', until: undefined },
    ])
    const [title, ...lines] = box.children

    expect(box.className).toBe('detail__granted')
    expect(title?.className).toBe('detail__granted-title')
    expect(title?.textContent).toBe('与えられた能力')
    expect(lines.map((line) => line.textContent)).toEqual(['1 つ目の文（ターンの終わりまで）', '2 つ目の文'])
  })

  // ADR-0088。期限の言葉は `view-model.ts` が見る人に合わせて決定し、部品は受け取った言葉を添えるだけである。
  it('期限は、受け取った言葉をそのまま添える', () => {
    const box = grantedAbilitiesBox([
      { text: '1 つ目の文', until: '相手のターンの終わりまで' },
      { text: '2 つ目の文', until: 'こちらのターンの終わりまで' },
    ])
    const [, ...lines] = box.children

    expect(lines.map((line) => line.textContent)).toEqual(['1 つ目の文（相手のターンの終わりまで）', '2 つ目の文（こちらのターンの終わりまで）'])
  })

  it('行頭に十字を付け、読み上げの対象から外す。「●」は付けない', () => {
    const box = grantedAbilitiesBox([{ text: '文', until: 'ターンの終わりまで' }])
    const [, line] = box.children
    const [mark] = line?.children ?? []

    expect(mark?.getAttribute('class')).toBe('card__granted-mark')
    expect(mark?.getAttribute('aria-hidden')).toBe('true')
    expect(line?.textContent.includes('●')).toBe(false)
  })
})

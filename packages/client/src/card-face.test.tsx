// @vitest-environment happy-dom
import { defineUnit, faceOf } from '@revolution/engine'
import type { MakerCatalog } from '@revolution/engine'
import { cleanup, render } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CardFace, PoolCardFace } from './card-face.js'
import { faceFieldsOf } from './view-model.js'
import type { CardView } from './view-model.js'

const face = faceOf(
  defineUnit({ name: '見本', level: 3, bp: 1000, sp: 500, moveIcon: ['上'], attributes: ['架空'], text: ['見本の能力。'] }),
)

const boardCard: CardView = {
  ...faceFieldsOf(face), kind: '表', id: 'sample', controlledBy: '自分', ownedBy: undefined,
  orientation: 'リリース', damage: 0, modified: undefined, grantedKeywords: [], pending: [],
}

const noMakers: MakerCatalog = {}

/** 要素の並びを、クラスの入れ子で表す。属性と文字は、それぞれのテストで確認する。 */
function outline(node: Element): string {
  const own = node.getAttribute('class') || node.tagName.toLowerCase()
  const children = [...node.children].filter((child) => child.tagName !== 'svg' && child.tagName !== 'IMG').map(outline)

  return children.length === 0 ? own : `${own}[${children.join(', ')}]`
}

const faceIn = (container: Element): HTMLElement => container.querySelector<HTMLElement>('.card__face')!

afterEach(() => {
  cleanup()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('カードの面の部品', () => {
  it('表向きの盤面のカードは、名前の行を下段に置き、属性とＢＰ・ＳＰを下段の足もとにまとめる', () => {
    const { container } = render(<CardFace card={boardCard} makerCatalog={noMakers} />)

    expect(outline(faceIn(container))).toBe(
      'card__face card-art-face[card__top[card__level[span], card__kind], ' +
        'card__bottom[card__title[card__name], card__icons, ' +
        'card-art-footer[card__traits, card__stats[card__bp, block-logos, card__sp]]]]',
    )
    expect(faceIn(container).querySelector('.card__level img')!.getAttribute('src')).toBeTruthy()
  })

  it('デッキ構築のカードは、盤面のカードと同じ並びになる', () => {
    const board = render(<CardFace card={boardCard} makerCatalog={noMakers} />)
    const pool = render(<PoolCardFace face={face} makerCatalog={noMakers} />)

    expect(faceIn(pool.container).outerHTML).toBe(faceIn(board.container).outerHTML)
  })

  it('拡大した面は、本文とアイコンを下段のテキストの枠に並べる', () => {
    const { container } = render(<PoolCardFace face={face} big makerCatalog={noMakers} />)

    expect(outline(faceIn(container))).toBe(
      'card__face card-art-face[card__top[card__level[span], card__kind], ' +
        'card__bottom[card__title[card__name], card__text[card__lines[p[span]], card__icons], ' +
        'card-art-footer[card__traits, card__stats[card__bp, block-logos, card__sp]]]]',
    )
    expect(faceIn(container).querySelector('.card__lines')!.textContent).toBe('●見本の能力。')
  })

  it('本文を省く拡大した面は、テキストの枠を持たず、本文を省いたクラスを付ける', () => {
    const { container } = render(<PoolCardFace face={face} big showText={false} makerCatalog={noMakers} />)

    expect(outline(faceIn(container))).toBe(
      'card__face card-art-textless card-art-face[card__top[card__level[span], card__kind], ' +
        'card__bottom[card__title[card__name], card__icons, ' +
        'card-art-footer[card__traits, card__stats[card__bp, block-logos, card__sp]]]]',
    )
  })

  it('裏向きのカードは、中身を持たない', () => {
    const { container } = render(<CardFace card={{ kind: '裏', orientation: 'リリース' } as CardView} makerCatalog={noMakers} />)

    expect(faceIn(container).outerHTML).toBe('<div class="card__face"></div>')
  })

  // #91。色だけに頼らないので、読み上げには元の値も伝える。
  it('継続効果で変化した値は、変更後の値を表示し、読み上げに元の値を添え、加わった属性に + を付ける', () => {
    const changed: CardView = {
      ...boardCard,
      damage: 300,
      modified: {
        bp: 2000, bpDirection: '上', sp: 12345, spDirection: '下',
        addedAttributes: ['追加'], moveIcon: undefined, grantedAbilities: [],
      },
    }
    const { container } = render(<CardFace card={changed} makerCatalog={noMakers} />)
    const node = faceIn(container)

    const bp = node.querySelector('.card__bp')!
    expect(bp.className).toBe('card__bp card__bp--上')
    expect(bp.textContent).toBe('2000')
    expect(bp.getAttribute('aria-label')).toBe('BP 2000（元は 1000）')
    const sp = node.querySelector('.card__sp')!
    expect(sp.textContent).toBe('12345')
    expect(sp.querySelector('span')!.style.fontSize).toBe('80%')
    expect(sp.getAttribute('aria-label')).toBe('SP 12345（元は 500）')
    expect(node.querySelector('.card__traits')!.textContent).toBe('架空 | +追加')
    expect(node.querySelector('.card__damage')!.textContent).toBe('ダメージ 300')
  })

  // #409。
  it('読み込み済みのブロックのロゴは、読み込みを待たずに背景が当たる', async () => {
    const images: HTMLImageElement[] = []
    const create = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag: string, options?: ElementCreationOptions) => {
      const node = create(tag, options)
      if (node instanceof HTMLImageElement) images.push(node)
      return node
    })
    const makers: MakerCatalog = { AA: { name: '見本書房', reading: 'みほんしょぼう', logo: '/maker-logos/AA' } }
    const marked = { ...face, makerSymbols: ['AA'] }
    const logoOf = () => faceIn(render(<PoolCardFace face={marked} makerCatalog={makers} />).container).querySelector<HTMLElement>('.block-logo')!

    const first = logoOf()
    expect(first.textContent).toBe('AA')
    const image = images.find((each) => each.src.includes('/maker-logos/AA'))!
    Object.defineProperties(image, { naturalWidth: { value: 40 }, naturalHeight: { value: 20 } })
    image.dispatchEvent(new Event('load'))
    await vi.waitFor(() => expect(first.classList.contains('block-logo--image')).toBe(true))

    const again = logoOf()
    expect(again.textContent).toBe('')
    expect(again.classList.contains('block-logo--image')).toBe(true)
    expect(again.style.backgroundImage).toContain('/maker-logos/AA')
    expect(again.style.width).toBe('4.4em')
  })
})

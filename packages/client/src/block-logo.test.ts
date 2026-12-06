// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { defineUnit, faceOf } from '@revolution/engine'
import { h } from 'preact'
import { SheetDetail } from './card-detail.js'
import { renderDetachedElement } from './detached-render.js'
import { faceFieldsOf, type CardView } from './view-model.js'

vi.mock('./card-art.js', () => ({
  artworkOrigin: () => 'https://example.test',
  applyCardArtwork: () => {},
}))

afterEach(() => vi.restoreAllMocks())

it('カード詳細を描き直すと、表示済みのロゴは読み込み完了を再び待たず最初から表示される', async () => {
  const images: HTMLImageElement[] = []
  const create = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation((tag: string, options?: ElementCreationOptions) => {
    const node = create(tag, options)
    if (node instanceof HTMLImageElement) images.push(node)
    return node
  })
  const face = faceOf(defineUnit({ name: '見本', level: 1, bp: 100, sp: 100 }))
  const card: CardView = {
    ...faceFieldsOf(face), kind: '表', id: 'sample', controlledBy: '自分', ownedBy: undefined,
    orientation: 'リリース', damage: 0, modified: undefined, grantedKeywords: [], pending: [], makerSymbols: ['AA'],
  }
  const makerCatalog = { AA: { name: '見本書房', reading: 'みほんしょぼう', logo: '/maker-logos/AA' } }

  function redrawLogo(): HTMLElement {
    return renderDetachedElement(h(SheetDetail, { card, makerCatalog })).querySelector<HTMLElement>('.block-logo')!
  }

  const first = redrawLogo()
  expect(first.textContent).toBe('AA')
  const image = images.find((each) => each.src.includes('/maker-logos/AA'))!
  Object.defineProperties(image, { naturalWidth: { value: 40 }, naturalHeight: { value: 20 } })
  image.dispatchEvent(new Event('load'))
  await vi.waitFor(() => expect(first.textContent).toBe(''))
  const redrawn = redrawLogo()
  expect(redrawn.textContent).toBe('')
  expect(redrawn.className).toContain('block-logo--image')
  expect(redrawn.style.backgroundImage).toBe(first.style.backgroundImage)
  expect(redrawn.style.width).toBe('4.4em')
  expect(first.style.backgroundImage).toContain('/maker-logos/AA')
})

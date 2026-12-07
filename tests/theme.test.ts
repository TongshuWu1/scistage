import { describe, expect, it } from 'vitest'
import { parseDeck, serializeDeck } from '@core/schema'
import { sampleDeck } from '@core/sample'
import { duplicateSlide } from '@core/edit'
import { BUILT_IN_THEMES, CLEAN_LIGHT, WARM_PAPER, backgroundCss, colorLabel, resolveColor, resolveFont, sameTheme, themeColorName } from '@core/theme'
import { fixture } from './fixture'

const url = (src: string): string => `asset://local/${src}`

describe('theme', () => {
  it('gives a project saved before themes the Clean Light theme and theme backgrounds', () => {
    expect(fixture.theme).toEqual(CLEAN_LIGHT)
    expect(fixture.slides[0]!.background).toEqual({ kind: 'theme' })
  })

  it('keeps old plain colours exactly as they were', () => {
    const old = { schemaVersion: 1, slides: [{ id: 's', components: [{ id: 't', type: 'text', layout: { x: 0, y: 0, w: 9, h: 9 }, props: { text: 'x', color: '#123456' } }] }] }
    const r = parseDeck(JSON.stringify(old))
    expect(r.ok).toBe(true)
    if (r.ok) expect((r.deck.slides[0]!.components[0] as { props: { color: string } }).props.color).toBe('#123456')
  })

  it('resolves plain colours, theme references and unknown names', () => {
    expect(resolveColor('#ff0000', WARM_PAPER)).toBe('#ff0000')
    expect(resolveColor('theme:accent1', WARM_PAPER)).toBe('#2357d8')
    expect(resolveColor('theme:onAccent', WARM_PAPER)).toBe('#ffffff')
    // An unknown name falls back to the text colour and is reported, so the panel can warn.
    expect(resolveColor('theme:nope', WARM_PAPER)).toBe(WARM_PAPER.colors.text)
    expect(themeColorName('theme:nope')).toBe('unknown')
    expect(themeColorName('#ff0000')).toBeNull()
    expect(colorLabel('theme:accent1')).toBe('Accent 1')
    expect(colorLabel('#ff0000')).toBe('#ff0000')
  })

  it('follows the theme: the same reference gives each theme its own colour', () => {
    const seen = new Set(BUILT_IN_THEMES.map((t) => resolveColor('theme:background', t) + resolveColor('theme:text', t)))
    expect(seen.size).toBe(BUILT_IN_THEMES.length)
  })

  it('has four built-in themes that are valid and survive saving', () => {
    expect(BUILT_IN_THEMES.map((t) => t.name)).toEqual(['Clean Light', 'Clean Dark', 'Warm Paper', 'High Contrast'])
    for (const theme of BUILT_IN_THEMES) {
      const r = parseDeck(serializeDeck({ ...sampleDeck, theme }))
      expect(r.ok).toBe(true)
      if (r.ok) expect(BUILT_IN_THEMES.find((t) => sameTheme(t, r.deck.theme))).toBe(theme)
    }
  })

  it('uses the Warm Paper values from the lecture deck', () => {
    expect(WARM_PAPER.background).toEqual({ kind: 'gradient', from: '#fbf8f3', to: '#eadfcd', angle: 115 })
    expect(WARM_PAPER.headingFont).toBe('serif')
    expect(WARM_PAPER.colors).toMatchObject({ surface: '#fffcf7', text: '#2b1a0c', heading: '#4a2a10', muted: '#7a5a3a', accent2: '#e9a400', accent6: '#6b5644', link: '#2357d8' })
  })

  it('maps font slots through the theme and allows named families', () => {
    expect(resolveFont('sans', CLEAN_LIGHT)).toContain("'Source Sans 3 Variable'")
    expect(resolveFont('heading', CLEAN_LIGHT)).toBe(resolveFont('sans', CLEAN_LIGHT))
    expect(resolveFont('heading', WARM_PAPER)).toBe(resolveFont('serif', WARM_PAPER))
    expect(resolveFont('mono', CLEAN_LIGHT)).toContain('monospace')
    expect(resolveFont('Georgia', CLEAN_LIGHT).startsWith("'Georgia'")).toBe(true)
    const custom = { ...CLEAN_LIGHT, fonts: { ...CLEAN_LIGHT.fonts, sans: 'Calibri' as const } }
    expect(resolveFont('sans', custom).startsWith("'Calibri'")).toBe(true)
  })

  it('rejects fonts outside the allowed list and backgrounds outside assets/', () => {
    const withFont = (font: string): string =>
      JSON.stringify({ schemaVersion: 1, slides: [{ id: 's', components: [{ id: 't', type: 'text', layout: { x: 0, y: 0, w: 9, h: 9 }, props: { content: [], font } }] }] })
    expect(parseDeck(withFont('Georgia')).ok).toBe(true)
    expect(parseDeck(withFont('heading')).ok).toBe(true)
    expect(parseDeck(withFont('Comic Sans MS')).ok).toBe(false)
    const withBg = (background: unknown): string => JSON.stringify({ schemaVersion: 1, slides: [{ id: 's', background, components: [] }] })
    expect(parseDeck(withBg({ kind: 'image', src: 'assets/a.png' })).ok).toBe(true)
    expect(parseDeck(withBg({ kind: 'image', src: '../secret.png' })).ok).toBe(false)
    expect(parseDeck(withBg({ kind: 'image', src: 'https://example.org/a.png' })).ok).toBe(false)
    expect(parseDeck(withBg({ kind: 'stripes' })).ok).toBe(false)
  })

  it('builds the CSS background for each kind', () => {
    expect(backgroundCss({ kind: 'theme' }, CLEAN_LIGHT, url)).toBe('#ffffff')
    expect(backgroundCss({ kind: 'theme' }, WARM_PAPER, url)).toBe('linear-gradient(115deg, #fbf8f3, #eadfcd)')
    expect(backgroundCss({ kind: 'color', color: 'theme:accent2' }, WARM_PAPER, url)).toBe('#e9a400')
    expect(backgroundCss({ kind: 'gradient', from: '#000000', to: 'theme:accent1', angle: 90 }, WARM_PAPER, url)).toBe('linear-gradient(90deg, #000000, #2357d8)')
    expect(backgroundCss({ kind: 'image', src: 'assets/a.png', fit: 'contain' }, CLEAN_LIGHT, url)).toBe('url("asset://local/assets/a.png") center / contain no-repeat, #ffffff')
  })

  it('copies the background when a slide is duplicated', () => {
    const deck = { ...fixture, slides: [{ ...fixture.slides[0]!, background: { kind: 'color' as const, color: '#101010' } }] }
    expect(duplicateSlide(deck, 0).deck.slides[1]!.background).toEqual({ kind: 'color', color: '#101010' })
  })

  it('points new sample content at the theme, not at fixed colours', () => {
    const colors = sampleDeck.slides.flatMap((s) => s.components).map((c) => (c.type === 'text' || c.type === 'latex' ? c.props.color : 'theme:'))
    expect(colors.every((c) => c.startsWith('theme:'))).toBe(true)
  })
})

import { describe, expect, it } from 'vitest'
import { parseDeck, serializeDeck } from '@core/schema'
import { blankDeck, sampleDeck } from '@core/sample'

describe('deck format', () => {
  it('round-trips the sample deck without losing any field', () => {
    const r = parseDeck(serializeDeck(sampleDeck))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.deck).toEqual(sampleDeck)
  })

  it('accepts the built-in example and blank decks', () => {
    expect(parseDeck(serializeDeck(sampleDeck)).ok).toBe(true)
    expect(parseDeck(serializeDeck(blankDeck())).ok).toBe(true)
  })

  it('still opens a version 0.1 project that has no italic, font or slideNumbers fields', () => {
    const old = {
      schemaVersion: 1,
      title: 'Old',
      canvas: { width: 1920, height: 1080 },
      slides: [{ id: 's1', components: [{ id: 't1', type: 'text', layout: { x: 0, y: 0, w: 10, h: 10 }, step: 0, props: { text: 'hi', fontSize: 40, bold: false, color: '#000000', align: 'left' } }] }]
    }
    const r = parseDeck(JSON.stringify(old))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const t = r.deck.slides[0]!.components[0]!
    expect(t.type === 'text' && t.props.italic).toBe(false)
    expect(t.type === 'text' && t.props.font).toBe('sans')
    expect(r.deck.slideNumbers).toBe(true)
  })

  it('fills defaults for optional fields', () => {
    const r = parseDeck(
      JSON.stringify({
        schemaVersion: 1,
        slides: [{ id: 's1', components: [{ id: 'e1', type: 'latex', layout: { x: 0, y: 0, w: 10, h: 10 }, props: { latex: 'x' } }] }]
      })
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.deck.canvas).toEqual({ width: 1920, height: 1080 })
    expect(r.deck.slides[0]!.components[0]!.step).toBe(0)
  })

  it('rejects invalid JSON with a readable message', () => {
    const r = parseDeck('{ not json')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/Not valid JSON/)
  })

  it('rejects an unknown schema version', () => {
    const r = parseDeck(JSON.stringify({ ...sampleDeck, schemaVersion: 2 }))
    expect(r.ok).toBe(false)
  })

  it('rejects unknown component types', () => {
    const bad = structuredClone(sampleDeck) as unknown as { slides: { components: { type: string }[] }[] }
    bad.slides[0]!.components[0]!.type = 'script'
    expect(parseDeck(JSON.stringify(bad)).ok).toBe(false)
  })

  it('rejects negative sizes and fractional steps', () => {
    const neg = structuredClone(sampleDeck)
    ;(neg.slides[0]!.components[0] as { layout: { w: number } }).layout.w = -5
    expect(parseDeck(JSON.stringify(neg)).ok).toBe(false)
    const frac = structuredClone(sampleDeck)
    frac.slides[0]!.components[0]!.step = 1.5
    expect(parseDeck(JSON.stringify(frac)).ok).toBe(false)
  })

  it('rejects duplicate ids', () => {
    const dup = structuredClone(sampleDeck)
    dup.slides[0]!.components[1]!.id = dup.slides[0]!.components[0]!.id
    const r = parseDeck(JSON.stringify(dup))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/Duplicate id/)
  })
})

describe('images and video', () => {
  const deckWith = (component: unknown): string =>
    JSON.stringify({ schemaVersion: 1, slides: [{ id: 's1', components: [component] }] })
  const layout = { x: 0, y: 0, w: 400, h: 300 }

  it('fills in defaults for an image', () => {
    const r = parseDeck(deckWith({ id: 'image-1', type: 'image', layout, props: { src: 'assets/3f9a1c2e-robot.png' } }))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const c = r.deck.slides[0]!.components[0]!
    expect(c.type === 'image' && c.props).toEqual({
      src: 'assets/3f9a1c2e-robot.png',
      alt: '',
      fit: 'cover',
      crop: { l: 0, t: 0, r: 0, b: 0 },
      radius: 0,
      opacity: 1,
      border: { color: '#1b1f24', width: 0 }
    })
  })

  it('fills in defaults for a video', () => {
    const r = parseDeck(deckWith({ id: 'video-1', type: 'video', layout, props: { src: 'assets/aaaaaaaa-run.mp4' } }))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const c = r.deck.slides[0]!.components[0]!
    expect(c.type === 'video' && c.props).toEqual({
      src: 'assets/aaaaaaaa-run.mp4',
      autoplay: true,
      loop: false,
      muted: false,
      start: 0,
      end: null,
      controls: 'hover',
      fit: 'contain',
      radius: 0
    })
  })

  it('rejects a src that points outside the assets folder', () => {
    for (const src of ['../secret.png', 'assets/../project.json', 'C:\\Users\\me\\a.png', '/etc/passwd', 'https://example.com/a.png', 'assets/sub/a.png', 'assets/']) {
      const r = parseDeck(deckWith({ id: 'image-1', type: 'image', layout, props: { src } }))
      expect(r.ok, src).toBe(false)
    }
  })

  it('rejects a crop that removes the whole picture', () => {
    const r = parseDeck(deckWith({ id: 'image-1', type: 'image', layout, props: { src: 'assets/a.png', crop: { l: 0.6, t: 0, r: 0.4, b: 0 } } }))
    expect(r.ok).toBe(false)
  })

  it('still opens a version 0.2 project with only text and equations', () => {
    const r = parseDeck(deckWith({ id: 't1', type: 'text', layout, props: { text: 'hello' } }))
    expect(r.ok).toBe(true)
  })
})

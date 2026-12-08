import { describe, expect, it } from 'vitest'
import { parseDeck, SCHEMA_VERSION, serializeDeck, type Component } from '@core/schema'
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
    expect(r.deck.footer).toEqual({ text: '', number: true, color: 'theme:muted' })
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
    expect(r.deck.slides[0]!.beats).toEqual([])
  })

  it('rejects invalid JSON with a readable message', () => {
    const r = parseDeck('{ not json')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/Not valid JSON/)
  })

  it('opens a format 6 file (clicks as clips, no deck code) as the current format with its clicks unchanged', () => {
    const six = { ...sampleDeck, schemaVersion: 6, slides: sampleDeck.slides.map((sl, i) => (i === 0 ? { ...sl, beats: [{ id: 'c1', items: [{ id: 'i1', target: sl.components[0]!.id, clip: 'fade-in', at: 0 }] }] } : sl)) }
    const r = parseDeck(JSON.stringify(six))
    if (!r.ok) throw new Error(r.error)
    expect(r.deck.schemaVersion).toBe(SCHEMA_VERSION)
    expect(r.deck.slides[0]!.beats).toEqual(six.slides[0]!.beats)
    expect(r.deck.code).toBeUndefined()
  })

  it('says so when the file comes from a newer SciStage', () => {
    const r = parseDeck(JSON.stringify({ ...sampleDeck, schemaVersion: SCHEMA_VERSION + 1 }))
    expect(r).toEqual({ ok: false, kind: 'newer', error: `This presentation was made with a newer SciStage (format ${SCHEMA_VERSION + 1}). Update SciStage to open it.` })
    expect(parseDeck(JSON.stringify({ ...sampleDeck, schemaVersion: 0 })).ok).toBe(false)
    expect(parseDeck(JSON.stringify({ ...sampleDeck, schemaVersion: 'two' })).ok).toBe(false)
  })

  it('opens a format 1 file as the current format, with the new fields at their defaults', () => {
    const old = {
      schemaVersion: 1,
      title: 'Format one',
      slides: [
        {
          id: 's1',
          components: [
            { id: 't', type: 'text', layout: { x: 0, y: 0, w: 100, h: 50 }, props: {} },
            { id: 's', type: 'shape', layout: { x: 0, y: 0, w: 100, h: 50 }, props: {} },
            { id: 'l', type: 'line', props: { points: [[0, 0], [10, 10]] } },
            { id: 'g', type: 'group', layout: { x: 0, y: 0, w: 10, h: 10 }, children: [{ id: 'e', type: 'latex', layout: { x: 0, y: 0, w: 10, h: 10 }, props: { latex: 'x' } }] }
          ]
        }
      ]
    }
    const r = parseDeck(JSON.stringify(old))
    if (!r.ok) throw new Error(r.error)
    expect(r.deck.schemaVersion).toBe(SCHEMA_VERSION)
    expect(r.deck.slides[0]!.layout).toBeNull()
    const [t, sh, l, g] = r.deck.slides[0]!.components as [Component, Component, Component, Component]
    expect(t).toMatchObject({ rotation: 0, locked: false, hidden: false, props: { padding: { t: 0, r: 0, b: 0, l: 0 }, shadow: null } })
    expect('role' in t).toBe(false)
    // Shapes keep the room their text always had.
    expect(sh).toMatchObject({ rotation: 0, locked: false, hidden: false, props: { padding: { t: 12, r: 20, b: 12, l: 20 }, shadow: null } })
    expect(l).toMatchObject({ locked: false, hidden: false, props: { shadow: null } })
    expect('rotation' in l).toBe(false)
    expect(g).toMatchObject({ rotation: 0, locked: false, hidden: false })
    expect(g.type === 'group' && g.children[0]).toMatchObject({ rotation: 0, locked: false, hidden: false })
    // What is written is the current format, and reads back the same.
    const again = parseDeck(serializeDeck(r.deck))
    expect(again.ok && again.deck).toEqual(r.deck)
    expect(JSON.parse(serializeDeck(r.deck)).schemaVersion).toBe(SCHEMA_VERSION)
  })

  it('keeps the angle of a turned object between 0 and 360, to one decimal', () => {
    const at = (rotation: number): number => {
      const r = parseDeck(JSON.stringify({ schemaVersion: 2, slides: [{ id: 's1', components: [{ id: 's', type: 'shape', layout: { x: 0, y: 0, w: 100, h: 50 }, rotation, props: {} }] }] }))
      if (!r.ok) throw new Error(r.error)
      const c = r.deck.slides[0]!.components[0]!
      return c.type === 'shape' ? c.rotation : NaN
    }
    expect([at(-90), at(360), at(12.345), at(725), at(359.96), at(-0.04), at(45)]).toEqual([270, 0, 12.3, 5, 0, 0, 45])
  })

  it('checks shadows and padding', () => {
    const with_ = (props: unknown): boolean => parseDeck(JSON.stringify({ schemaVersion: 2, slides: [{ id: 's1', components: [{ id: 's', type: 'shape', layout: { x: 0, y: 0, w: 100, h: 50 }, props }] }] })).ok
    expect(with_({ shadow: {} })).toBe(true)
    expect(with_({ shadow: { color: 'theme:text', opacity: 0.5, blur: 0, x: -200, y: 200 } })).toBe(true)
    expect(with_({ shadow: { blur: 201 } })).toBe(false)
    expect(with_({ shadow: { opacity: 1.5 } })).toBe(false)
    expect(with_({ padding: { t: 0, r: 0, b: 0, l: 401 } })).toBe(false)
    expect(with_({ padding: { t: 1, r: 2, b: 3, l: 4 } })).toBe(true)
  })

  it('rejects unknown component types', () => {
    const bad = structuredClone(sampleDeck) as unknown as { slides: { components: { type: string }[] }[] }
    bad.slides[0]!.components[0]!.type = 'script'
    expect(parseDeck(JSON.stringify(bad)).ok).toBe(false)
  })

  it('rejects negative sizes and animations that start before the click', () => {
    const neg = structuredClone(sampleDeck)
    ;(neg.slides[0]!.components[0] as { layout: { w: number } }).layout.w = -5
    expect(parseDeck(JSON.stringify(neg)).ok).toBe(false)
    const frac = structuredClone(sampleDeck)
    frac.slides[0]!.beats = [{ id: 'click-1', items: [{ id: 'i', target: frac.slides[0]!.components[0]!.id, clip: 'appear', at: -5 }] }]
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
      border: { color: '#1b1f24', width: 0 },
      shadow: null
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
      radius: 0,
      shadow: null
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

describe('why a file is refused (W9.4)', () => {
  const kindOf = (text: string): string => {
    const r = parseDeck(text)
    return r.ok ? 'ok' : r.kind
  }
  it('not JSON: half a file, an empty file, other text', () => {
    expect(kindOf('{"schemaVersion": 3, "title": "T", "slides": [{"id": "s')).toBe('json')
    expect(kindOf('')).toBe('json')
    expect(kindOf('hello')).toBe('json')
  })
  it('JSON that is not a presentation', () => {
    expect(kindOf('{}')).toBe('format')
    expect(kindOf('[]')).toBe('format')
    expect(kindOf('null')).toBe('format')
    expect(kindOf(JSON.stringify({ schemaVersion: SCHEMA_VERSION, title: 'T', slides: [{ id: 's', components: [{ id: 'c', type: 'hologram' }] }] }))).toBe('format')
  })
  it('a newer format is its own case', () => {
    expect(kindOf(JSON.stringify({ schemaVersion: SCHEMA_VERSION + 1, title: 'T', slides: [] }))).toBe('newer')
  })
})

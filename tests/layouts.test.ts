import { describe, expect, it } from 'vitest'
import { runCommand } from '@core/commands'
import { applyLayout, LAYOUTS, layoutComponents, placeholdersOf, slideTitle } from '@core/layouts'
import { fromPlain, isEmpty } from '@core/richtext'
import { blankDeck, sampleDeck } from '@core/sample'
import { parseDeck, SLIDE_LAYOUTS, type Component, type Deck, type Slide } from '@core/schema'

let n = 0
const idFor = (p: string): string => `${p}-new-${++n}`
const texts = (s: Slide): Extract<Component, { type: 'text' }>[] => s.components.filter((c) => c.type === 'text')
const byRole = (s: Slide, role: string) => texts(s).find((c) => c.role === role)
const write = (s: Slide, role: string, words: string): Slide => ({ ...s, components: s.components.map((c) => (c.type === 'text' && c.role === role ? { ...c, props: { ...c.props, content: fromPlain(words) } } : c)) })
const slideWith = (layout: (typeof SLIDE_LAYOUTS)[number]): Slide => ({ id: 's', background: { kind: 'theme' }, notes: '', layout, showFooter: true, components: layoutComponents(layout, idFor), beats: [] })

describe('slide layouts', () => {
  it('there is one for every id of the format, with the parts the spec lists', () => {
    expect(LAYOUTS.map((l) => l.id)).toEqual([...SLIDE_LAYOUTS])
    expect(Object.fromEntries(LAYOUTS.map((l) => [l.id, l.placeholders.map((p) => p.role)]))).toEqual({ title: ['title', 'subtitle'], content: ['title', 'body'], two: ['title', 'body', 'body2'], section: ['title', 'subtitle'], titleOnly: ['title'], blank: [] })
  })

  it('every box lies inside the slide, and no two boxes of a layout overlap', () => {
    for (const l of LAYOUTS) {
      for (const p of l.placeholders) expect(p.box.x >= 0 && p.box.y >= 0 && p.box.x + p.box.w <= 1920 && p.box.y + p.box.h <= 1080, `${l.id} ${p.role}`).toBe(true)
      for (const a of l.placeholders) for (const b of l.placeholders) if (a !== b) expect(a.box.x + a.box.w <= b.box.x || b.box.x + b.box.w <= a.box.x || a.box.y + a.box.h <= b.box.y || b.box.y + b.box.h <= a.box.y, `${l.id} ${a.role}/${b.role}`).toBe(true)
    }
  })

  it('scales with the slide size', () => {
    const half = placeholdersOf('two', { width: 960, height: 540 })
    expect(half.map((p) => p.box)).toEqual([{ x: 60, y: 40, w: 840, h: 55 }, { x: 60, y: 120, w: 405, h: 350 }, { x: 495, y: 120, w: 405, h: 350 }])
    expect(half.map((p) => p.fontSize)).toEqual([30, 20, 20])
    // A 4:3 slide: boxes follow each side, text follows the smaller one.
    const old = placeholdersOf('content', { width: 1440, height: 1080 })
    expect(old[0]!.box).toEqual({ x: 90, y: 80, w: 1260, h: 110 })
    expect(old[0]!.fontSize).toBe(45)
  })

  it('new boxes are empty, know their part, and shrink their text to fit; body parts start as a bulleted list (W18.2)', () => {
    const made = layoutComponents('two', idFor)
    expect(made.map((c) => (c.type === 'text' ? [c.role, isEmpty(c.props.content), c.props.content.map((p) => p.list), c.props.autofit] : null))).toEqual([
      ['title', true, [], 'shrink'],
      ['body', true, ['bullet'], 'shrink'],
      ['body2', true, ['bullet'], 'shrink']
    ])
  })
})

describe('changing a slide\'s layout', () => {
  it('moves boxes that have a part and keeps their text, size and look', () => {
    let s = write(write(slideWith('content'), 'title', 'Results'), 'body', 'Three findings')
    s = { ...s, components: s.components.map((c) => (c.type === 'text' && c.role === 'body' ? { ...c, rotation: 5, props: { ...c.props, fontSize: 28, color: '#ff0000' } } : c)) }
    const before = byRole(s, 'body')!
    const after = applyLayout(s, 'two', idFor)
    expect(after.layout).toBe('two')
    expect(byRole(after, 'title')!.layout).toEqual({ x: 120, y: 80, w: 1680, h: 110 })
    const body = byRole(after, 'body')!
    expect(body.layout).toEqual({ x: 120, y: 240, w: 810, h: 700 })
    expect({ ...body, layout: null }).toEqual({ ...before, layout: null })
    // The part the slide lacked is added, empty.
    expect(byRole(after, 'body2')!.props.content).toEqual([{ type: 'p', list: 'bullet', level: 0, runs: [] }])
    expect(byRole(after, 'body2')!.layout).toEqual({ x: 990, y: 240, w: 810, h: 700 })
    expect(texts(after)).toHaveLength(3)
  })

  it('an untouched box takes the new layout\'s look; one the person restyled keeps its own', () => {
    const look = (c: { props: { fontSize: number; bold: boolean; weight?: number; font: string; color: string; align: string; valign: string } }) => [c.props.fontSize, c.props.bold, c.props.weight, c.props.font, c.props.color, c.props.align, c.props.valign]
    const title = write(write(slideWith('title'), 'title', 'My talk'), 'subtitle', 'Me')
    // Title slide to Title and content: the 84 pt centred title becomes a 60 pt left one.
    const content = applyLayout(title, 'content', idFor)
    expect(look(byRole(content, 'title')!)).toEqual([60, false, 600, 'heading', 'theme:heading', 'left', 'top'])
    expect(byRole(content, 'title')!.props.content).toEqual(byRole(title, 'title')!.props.content)
    // And on to Section header: larger again, at the bottom of its box. The subtitle had no place in between
    // and still wore the Title slide's look, which counts as untouched, so it follows too.
    const section = applyLayout(content, 'section', idFor)
    expect(look(byRole(section, 'title')!)).toEqual([84, false, 600, 'heading', 'theme:heading', 'left', 'bottom'])
    expect(look(byRole(section, 'subtitle')!)).toEqual([40, false, undefined, 'sans', 'theme:muted', 'left', 'top'])

    // One property changed by hand is enough: the whole look stays.
    for (const patch of [{ fontSize: 70 }, { align: 'right' as const }, { bold: true }, { weight: 500 }, { font: 'serif' }, { color: '#ff0000' }]) {
      const mine = { ...title, components: title.components.map((c) => (c.type === 'text' && c.role === 'title' ? { ...c, props: { ...c.props, ...patch } } : c)) } as Slide
      const after = applyLayout(mine, 'content', idFor)
      expect(look(byRole(after, 'title')!), JSON.stringify(patch)).toEqual(look(byRole(mine, 'title')!))
      expect(byRole(after, 'title')!.layout).toEqual({ x: 120, y: 80, w: 1680, h: 110 })
    }

    // A title made before titles were semibold (bold, no weight) still counts as untouched, and becomes semibold.
    const old = { ...title, components: title.components.map((c) => (c.type === 'text' && c.role === 'title' ? { ...c, props: { ...c.props, bold: true, weight: undefined } } : c)) } as Slide
    expect(look(byRole(applyLayout(old, 'content', idFor), 'title')!)).toEqual([60, false, 600, 'heading', 'theme:heading', 'left', 'top'])

    // A slide whose old layout is not known: a box that still wears a layout's look follows as well.
    const unknown = applyLayout({ ...title, layout: null }, 'content', idFor)
    expect(look(byRole(unknown, 'title')!)).toEqual([60, false, 600, 'heading', 'theme:heading', 'left', 'top'])
  })

  it('removes only empty boxes whose part the new layout lacks; text stays where it is', () => {
    const two = write(slideWith('two'), 'body2', 'Right column')
    const after = applyLayout(two, 'titleOnly', idFor)
    // body was empty: gone. body2 has text: stays, in place, and still knows its part.
    expect(texts(after).map((c) => c.role)).toEqual(['title', 'body2'])
    expect(byRole(after, 'body2')).toEqual(byRole(two, 'body2'))
    // Going back gives the old picture: body2 returns to its place, body is added again.
    const back = applyLayout(after, 'two', idFor)
    expect(texts(back).map((c) => c.role).sort()).toEqual(['body', 'body2', 'title'])
    expect(byRole(back, 'body2')!.props.content).toEqual(byRole(two, 'body2')!.props.content)
  })

  it('never touches objects without a part, whatever they look like', () => {
    const d = parseDeck(JSON.stringify(sampleDeck))
    if (!d.ok) throw new Error(d.error)
    const slide = d.deck.slides[1]!
    const free = slide.components.filter((c) => !(c.type === 'text' && c.role))
    expect(free.length).toBeGreaterThan(0)
    for (const l of SLIDE_LAYOUTS) {
      const after = applyLayout(slide, l, idFor)
      expect(after.components.filter((c) => free.some((f) => f.id === c.id))).toEqual(free)
    }
  })

  it('to Blank: nothing with text is lost', () => {
    const s = write(write(slideWith('content'), 'title', 'Keep me'), 'body', 'And me')
    const after = applyLayout(s, 'blank', idFor)
    expect(after.components).toEqual(s.components)
    expect(applyLayout(slideWith('content'), 'blank', idFor).components).toEqual([])
  })

  it('a slide without parts (made before layouts) only gets boxes added', () => {
    const old: Slide = { ...slideWith('content'), layout: null, components: slideWith('content').components.map((c) => { const { role: _role, ...rest } = c as Component & { role?: string }; return rest as Component }) }
    const after = applyLayout(old, 'content', idFor)
    expect(after.components.slice(0, 2)).toEqual(old.components)
    expect(texts(after).map((c) => c.role)).toEqual([undefined, undefined, 'title', 'body'])
  })

  it('with two boxes of the same part (a copy), the first is the part and the copy is left alone', () => {
    const s = write(slideWith('titleOnly'), 'title', 'One')
    const copy = { ...texts(s)[0]!, id: 'copy', layout: { x: 500, y: 500, w: 300, h: 100 } }
    const after = applyLayout({ ...s, components: [...s.components, copy] }, 'title', idFor)
    expect(after.components.find((c) => c.id === 'copy')).toEqual(copy)
    expect(texts(after)[0]!.layout).toEqual({ x: 160, y: 360, w: 1600, h: 150 })
  })
})

describe('layout commands', () => {
  const deck = (): Deck => blankDeck()

  it('slides.add takes the six layouts and records which one', () => {
    for (const layout of SLIDE_LAYOUTS) {
      const r = runCommand(deck(), 'slides.add', { layout })
      if (!r.ok) throw new Error(r.error)
      const s = r.deck.slides[1]!
      expect(s.layout).toBe(layout)
      expect(texts(s).map((c) => c.role)).toEqual(LAYOUTS.find((l) => l.id === layout)!.placeholders.map((p) => p.role))
    }
    expect(runCommand(deck(), 'slides.add', { layout: 'poster' } as never).ok).toBe(false)
  })

  it('slides.setLayout changes one slide, is named "Change layout", and makes ids that are not taken', () => {
    const d = deck()
    const r = runCommand(d, 'slides.setLayout', { slideId: d.slides[0]!.id, layout: 'two' })
    if (!r.ok) throw new Error(r.error)
    expect(r.title).toBe('Change layout')
    const s = r.deck.slides[0]!
    expect(s.layout).toBe('two')
    // The empty subtitle went, the title stayed, two bodies came.
    expect(texts(s).map((c) => c.role)).toEqual(['title', 'body', 'body2'])
    expect(new Set(s.components.map((c) => c.id)).size).toBe(s.components.length)
    expect(runCommand(d, 'slides.setLayout', { slideId: 'nope', layout: 'two' }).ok).toBe(false)
  })

  it('a new presentation and the sample know their layouts and titles', () => {
    expect(blankDeck().slides[0]!.layout).toBe('title')
    expect(sampleDeck.slides.map((s) => s.layout)).toEqual(['title', 'content', 'content'])
    expect(sampleDeck.slides.map(slideTitle)).toEqual(['Dynamics of a drone–cable system', 'Equation of motion', 'How to use this deck'])
    expect(slideTitle(blankDeck().slides[0]!)).toBeNull()
  })
})

describe('W17.1: only boxes still where a layout put them move (audit L1)', () => {
  const strip = (s: Slide) => ({ ...s, layout: null, components: s.components.map((c) => (c.type === 'text' && c.role && c.props.content.length === 0 ? { ...c, id: '(empty)' } : c)) })
  const through = (s: Slide, layouts: (typeof SLIDE_LAYOUTS)[number][]): Slide => layouts.reduce((x, l) => applyLayout(x, l, idFor), s)

  it('the sample\'s slide 2 through Two columns, Section header, Blank and back is as it was', () => {
    const start = sampleDeck.slides[1]!
    const end = through(start, ['two', 'section', 'blank', 'content'])
    expect(end.layout).toBe('content')
    // The sample's title predates semibold titles (bold, no weight): a layout gives it today's look, as it always did.
    const semibold = (s: Slide): Slide => ({ ...s, components: s.components.map((c) => (c.id === 'text-4' && c.type === 'text' ? { ...c, props: { ...c.props, bold: false, weight: 600 } } : c)) })
    expect(strip(end)).toEqual(strip(semibold(start)))
    // On the way, the one-line body (sized by hand) and the objects without a part never moved.
    for (const l of ['two', 'section', 'blank', 'titleOnly', 'title'] as const) {
      const mid = applyLayout(start, l, idFor)
      for (const c of start.components) if (!(c.type === 'text' && c.role === 'title')) expect([l, ((k) => (k && 'layout' in k ? k.layout : 'removed'))(mid.components.find((k) => k.id === c.id))]).toEqual([l, 'layout' in c ? c.layout : undefined])
    }
  })
  it('a slide made from Title and content, with text in both boxes, goes through every layout and back to its exact places', () => {
    const s = write(write(slideWith('content'), 'title', 'Results'), 'body', 'Three findings')
    for (const l of SLIDE_LAYOUTS) {
      const back = through(s, [l, 'content'])
      expect([l, byRole(back, 'title')!.layout, byRole(back, 'body')!.layout]).toEqual([l, byRole(s, 'title')!.layout, byRole(s, 'body')!.layout])
    }
    expect(strip(through(s, [...SLIDE_LAYOUTS, 'content']))).toEqual(strip(s))
  })
  it('a body resized by hand survives every layout; within 1 px still counts as the layout\'s place', () => {
    const s = write(write(slideWith('content'), 'title', 'Results'), 'body', 'Three findings')
    const hand = { ...s, components: s.components.map((c) => (c.type === 'text' && c.role === 'body' ? { ...c, layout: { x: 120, y: 240, w: 900, h: 300 } } : c)) }
    for (const l of SLIDE_LAYOUTS) expect([l, byRole(applyLayout(hand, l, idFor), 'body')!.layout]).toEqual([l, { x: 120, y: 240, w: 900, h: 300 }])
    const nudged = { ...s, components: s.components.map((c) => (c.type === 'text' && c.role === 'body' ? { ...c, layout: { x: 121, y: 239, w: 1680, h: 700 } } : c)) }
    expect(byRole(applyLayout(nudged, 'two', idFor), 'body')!.layout).toEqual({ x: 120, y: 240, w: 810, h: 700 })
  })
  it('a box whose height follows its text is placed by x, y and width, and keeps its height', () => {
    const s = write(slideWith('content'), 'body', 'Findings')
    const grow = { ...s, components: s.components.map((c) => (c.type === 'text' && c.role === 'body' ? { ...c, layout: { ...c.layout, h: 180 }, props: { ...c.props, autofit: 'grow' as const } } : c)) }
    expect(byRole(applyLayout(grow, 'two', idFor), 'body')!.layout).toEqual({ x: 120, y: 240, w: 810, h: 180 })
  })
  it('by command: one step, the same rules', () => {
    const r = runCommand(sampleDeck, 'slides.setLayout', { slideId: 'slide-2', layout: 'two' })
    if (!r.ok) throw new Error(r.error)
    const text5 = (d: Deck) => d.slides[1]!.components.find((c) => c.id === 'text-5')
    expect(text5(r.deck)).toEqual(text5(sampleDeck))
  })
  it('every part box of the sample is on its slot, except the three placed by hand on purpose', () => {
    const off: string[] = []
    for (const s of sampleDeck.slides)
      for (const c of texts(s)) {
        if (!c.role) continue
        const slot = placeholdersOf(s.layout!, sampleDeck.canvas).find((p) => p.role === c.role)
        if (!slot || JSON.stringify(slot.box) !== JSON.stringify(c.layout)) off.push(c.id)
      }
    expect(off).toEqual(['text-2', 'text-5', 'text-8'])
  })
})

describe('audit P1 on PR 104: no empty part is added over a part placed by hand', () => {
  const handBody = (layout: { x: number; y: number; w: number; h: number }): Slide => {
    const s = slideWith('content')
    return { ...s, components: s.components.map((c) => (c.type === 'text' && c.role === 'body' ? { ...c, layout, props: { ...c.props, content: fromPlain('mine') } } : c)) }
  }
  it('a wide body placed by hand, then Two columns: no right box over it', () => {
    const after = applyLayout(handBody({ x: 100, y: 300, w: 1700, h: 500 }), 'two', idFor)
    expect(byRole(after, 'body2')).toBeUndefined()
    expect(byRole(after, 'body')!.layout).toEqual({ x: 100, y: 300, w: 1700, h: 500 })
  })
  it('a body placed by hand on the left only: the right box is added', () => {
    const after = applyLayout(handBody({ x: 100, y: 300, w: 700, h: 500 }), 'two', idFor)
    expect(byRole(after, 'body2')).toBeDefined()
  })
  it('a body still on its slot: Two columns adds the right box as before', () => {
    expect(byRole(applyLayout(slideWith('content'), 'two', idFor), 'body2')).toBeDefined()
  })
})

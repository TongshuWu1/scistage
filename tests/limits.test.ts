import { describe, expect, it } from 'vitest'
import { runCommand } from '@core/commands'
import { parseDeck, SCHEMA_VERSION, type Deck } from '@core/schema'
import { layoutLimits } from '@core/limits'
import { sampleDeck } from '@core/sample'
import { oldDataStillWorks } from './oldData'

const deck = sampleDeck
const slideId = deck.slides[1]!.id
const lim = layoutLimits(deck.canvas)

describe('W10.5: size and position limits for commands', () => {
  it('are 5 times the longer side, and within 5 slide widths of the slide', () => {
    expect(lim).toEqual({ maxSize: 9600, minPos: -9600, maxPos: 11520 })
  })
  it('a command that makes an object too big is refused with a sentence that names the limit', () => {
    const r = runCommand(deck, 'objects.update', { slideId, ids: ['eq-1'], patch: [{ path: 'layout.h', value: 99999999 }] })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/largest width or height is 9600 px/)
  })
  it('a command that puts an object too far away is refused', () => {
    const r = runCommand(deck, 'objects.update', { slideId, ids: ['eq-1'], patch: [{ path: 'layout.x', value: -99999 }] })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/positions go from -9600 to 11520/)
  })
  it('values at the limit are fine', () => {
    expect(runCommand(deck, 'objects.update', { slideId, ids: ['eq-1'], patch: [{ path: 'layout.w', value: 9600 }, { path: 'layout.x', value: -9600 }] }).ok).toBe(true)
  })
  it('an object already past the limits (an old file) can still be changed in other ways', () => {
    const big = { ...deck, slides: deck.slides.map((s, i) => (i === 1 ? { ...s, components: s.components.map((c) => (c.id === 'eq-1' && 'layout' in c ? { ...c, layout: { ...c.layout, w: 50000 } } : c)) } : s)) }
    expect(runCommand(big, 'objects.update', { slideId, ids: ['eq-1'], patch: [{ path: 'props.fontSize', value: 60 }] }).ok).toBe(true)
    expect(runCommand(big, 'objects.update', { slideId, ids: ['eq-1'], patch: [{ path: 'layout.x', value: 200 }] }).ok).toBe(true)
  })
  describe('copies of what the deck already holds are never refused (design on PR 97)', () => {
    const big = { ...deck, slides: deck.slides.map((s, i) => (i === 1 ? { ...s, components: s.components.map((c) => (c.id === 'eq-1' && 'layout' in c ? { ...c, layout: { ...c.layout, w: 20000, x: 20000 } } : c)) } : s)) }
    const eq = big.slides[1]!.components.find((c) => c.id === 'eq-1')!
    it('Duplicate slide', () => {
      expect(runCommand(big, 'slides.duplicate', { slideId }).ok).toBe(true)
    })
    it('Ctrl+D and paste (objects.add with a copy, unlocked, moved 40 px by the overlap rule)', () => {
      expect(runCommand(big, 'objects.add', { slideId, objects: [{ ...eq, locked: true }] }).ok).toBe(true)
      expect(runCommand(big, 'slides.duplicate', { slideId }).ok && runCommand(big, 'objects.add', { slideId: deck.slides[0]!.id, objects: [eq] }).ok).toBe(true)
    })
    it('but a new wish is still refused: another object made 20000 wide, a new object 20000 wide, a copy of an in-limit object put far away', () => {
      expect(runCommand(big, 'objects.update', { slideId, ids: ['text-5'], patch: [{ path: 'layout.w', value: 20000 }] }).ok).toBe(false)
      expect(runCommand(big, 'objects.add', { slideId, objects: [{ type: 'shape', layout: { x: 0, y: 0, w: 20000, h: 100 }, props: {} }] }).ok).toBe(false)
      const text = big.slides[1]!.components.find((c) => c.id === 'text-5')!
      expect(runCommand(big, 'objects.add', { slideId, objects: [{ ...text, layout: { ...('layout' in text ? text.layout : { w: 100, h: 100 }), x: 50000, y: 0 } }] }).ok).toBe(false)
    })
  })
  describe('G2 (audit on PR 97): a slide holding an object past the limits stays editable by hand', () => {
    const far = { ...deck, slides: deck.slides.map((s, i) => (i === 1 ? { ...s, components: s.components.map((c) => (c.id === 'eq-1' && 'layout' in c ? { ...c, layout: { ...c.layout, x: 30000, w: 12000 } } : c)) } : s)) }
    it('the shared old-data test: Duplicate slide, copies, group and ungroup, select all + arrow, undo and redo', () => {
      oldDataStillWorks(far, slideId)
    })
    it('arrows both ways, and a group with it moved and resized', () => {
      const ids = far.slides[1]!.components.map((c) => c.id)
      for (const dx of [-10, 10, -1]) expect(runCommand(far, 'objects.move', { slideId, ids, dx, dy: 0 }).ok).toBe(true)
      const g = runCommand(far, 'objects.group', { slideId, ids })
      if (!g.ok) throw new Error(g.error)
      const gid = g.deck.slides[1]!.components.find((c) => c.type === 'group')!.id
      expect(runCommand(g.deck, 'objects.move', { slideId, ids: [gid], dx: 0, dy: 10 }).ok).toBe(true)
    })
    it('a fresh request is still refused, in a plain sentence with no command name or id', () => {
      const r = runCommand(far, 'objects.update', { slideId, ids: ['text-5'], patch: [{ path: 'layout.x', value: 30000 }] })
      expect(r.ok ? 'no error' : r.error).toBe('An object would be at x 30000, y ' + String(Math.round((far.slides[1]!.components.find((c) => c.id === 'text-5') as { layout: { y: number } }).layout.y)) + '; positions go from -9600 to 11520 (within 5 slide widths of the slide). Nothing was changed.')
      const two = runCommand(far, 'objects.add', { slideId, objects: [{ type: 'shape', name: 'Wide', layout: { x: 0, y: 0, w: 20000, h: 100 }, props: {} }] })
      expect(two.ok ? 'no error' : two.error).toMatch(/^"Wide" would be 20000 px; the largest width or height is 9600 px/)
    })
  })
})

describe('W17.2: small edges said in plain words (audit F1, F2, M2)', () => {
  const withComp = (c: Record<string, unknown>) => {
    const d = runCommand(deck, 'objects.add', { slideId, avoidOverlap: false, objects: [c] })
    if (!d.ok) throw new Error(d.error)
    // objects.add gives the new object its own id; name it after the one asked for, so the tests can find it.
    const before = new Set(deck.slides[1]!.components.map((x) => x.id))
    return { ...d.deck, slides: d.deck.slides.map((s, i) => (i === 1 ? { ...s, components: s.components.map((x) => (before.has(x.id) ? x : { ...x, id: c.id as string })) } : s)) }
  }
  const shape = (width: number) => ({ id: 'thick', type: 'shape', layout: { x: 100, y: 100, w: 100, h: 100 }, props: { stroke: { width } } })
  const video = (start: number, end: number | null) => ({ id: 'clip', type: 'video', layout: { x: 100, y: 100, w: 160, h: 90 }, props: { src: 'assets/aaaaaaaa-run.mp4', start, end } })
  it('F1: a footer over 200 letters is refused in one plain sentence', () => {
    const r = runCommand(deck, 'deck.set', { footer: { text: 'x'.repeat(201) } })
    expect(r.ok ? 'no error' : r.error).toBe('A footer holds at most 200 letters. Nothing was changed.')
    expect(runCommand(deck, 'deck.set', { footer: { text: 'x'.repeat(200) } }).ok).toBe(true)
  })
  it('F2: a border wider than 200 px is refused, 200 is fine', () => {
    const r = runCommand(deck, 'objects.add', { slideId, objects: [shape(201)] })
    expect(r.ok ? 'no error' : r.error).toBe('A border can be at most 200 px wide (asked for 201). Nothing was changed.')
    expect(runCommand(deck, 'objects.add', { slideId, objects: [shape(200)] }).ok).toBe(true)
    const d = withComp(shape(10))
    expect(runCommand(d, 'objects.update', { slideId, ids: ['thick'], patch: [{ path: 'props.stroke.width', value: 5000 }] }).ok).toBe(false)
  })
  it('M2: a video stop at or before its start is refused; no stop is fine', () => {
    const d = withComp(video(2, null))
    const r = runCommand(d, 'objects.update', { slideId, ids: ['clip'], patch: [{ path: 'props.end', value: 1 }] })
    expect(r.ok ? 'no error' : r.error).toBe("A video's stop time must come after its start time (start 2 s, stop 1 s). Nothing was changed.")
    expect(runCommand(d, 'objects.update', { slideId, ids: ['clip'], patch: [{ path: 'props.end', value: 3 }] }).ok).toBe(true)
  })
  describe('old files that already hold such values stay editable', () => {
    it('a 500 px border: the shared old-data test', () => {
      const parsed = withComp(shape(10))
      const was = { ...parsed, slides: parsed.slides.map((s, i) => (i === 1 ? { ...s, components: s.components.map((c) => (c.id === 'thick' ? { ...c, props: { ...(c as { props: object }).props, stroke: { ...(c as { props: { stroke: object } }).props.stroke, width: 500 } } } as typeof c : c)) } : s)) }
      oldDataStillWorks(was, slideId)
      expect(runCommand(was, 'objects.update', { slideId, ids: ['thick'], patch: [{ path: 'layout.x', value: 300 }] })).toMatchObject({ ok: true })
      expect(runCommand(was, 'objects.update', { slideId, ids: ['text-5'], patch: [{ path: 'layout.x', value: 300 }] }).ok).toBe(true)
    })
    it('a video with its stop before its start: the shared old-data test', () => {
      const parsed = withComp(video(2, 5))
      const was = { ...parsed, slides: parsed.slides.map((s, i) => (i === 1 ? { ...s, components: s.components.map((c) => (c.id === 'clip' && c.type === 'video' ? { ...c, props: { ...c.props, end: 1 } } : c)) } : s)) }
      oldDataStillWorks(was, slideId)
      expect(runCommand(was, 'objects.update', { slideId, ids: ['clip'], patch: [{ path: 'layout.x', value: 300 }] })).toMatchObject({ ok: true })
    })
  })
})

describe('a change on a click is held to the same limits (audit note on PR 97)', () => {
  const box = (id: string, x: number) => ({ id, type: 'shape', layout: { x, y: 300, w: 200, h: 200 }, props: {} })
  const deckWith = (items: unknown[] = []): Deck => {
    const r = parseDeck(JSON.stringify({ schemaVersion: SCHEMA_VERSION, title: 'Far', slides: [{ id: 's', components: [box('card', 100), box('other', 400)], beats: [{ id: 'k1', items }, { id: 'k2', items: [] }] }] }))
    if (!r.ok) throw new Error(r.error)
    return r.deck
  }
  const err = (d: Deck, id: string, p: Record<string, unknown>): string => {
    const r = runCommand(d, id, { slideId: 's', ...p })
    return r.ok ? 'no error' : r.error
  }
  const change = (set: Record<string, unknown>) => ({ target: 'card', clip: 'change', set })
  it('a new place or size past the limits is refused with the limits sentence; at the limit is fine', () => {
    expect(err(deckWith(), 'motion.add', { click: 1, item: change({ 'layout.x': 50000 }) })).toBe('A change would move "card" to x 50000; positions go from -9600 to 11520 (within 5 slide widths of the slide). Nothing was changed.')
    expect(err(deckWith(), 'motion.add', { click: 1, item: change({ 'layout.w': 20000 }) })).toMatch(/^A change would make "card" 20000 px; the largest width or height is 9600 px/)
    expect(err(deckWith(), 'motion.add', { click: 1, item: change({ 'layout.x': 11520, 'layout.w': 9600 }) })).toBe('no error')
    const t = runCommand(deckWith(), 'triggers.setClick', { slideId: 's', objectId: 'other', mode: 'replay', items: [{ target: 'card', clip: 'pulse' }] })
    if (!t.ok) throw new Error(t.error)
    expect(err(t.deck, 'triggers.addItem', { trigger: t.deck.slides[0]!.triggers![0]!.id, item: change({ 'layout.y': -20000 }) })).toMatch(/^A change would move "card" to y -20000/)
  })
  it('an older item that already goes there keeps working, and the shared old-data test passes', () => {
    const old = deckWith([{ id: 'far', ...change({ 'layout.x': 50000 }) }])
    expect(err(old, 'motion.update', { itemId: 'far', patch: { ms: 900 } })).toBe('no error')
    oldDataStillWorks(old, 's')
    expect(err(old, 'motion.update', { itemId: 'far', patch: { set: { 'layout.x': 60000 } } })).toMatch(/^A change would move "card" to x 60000/)
  })
})

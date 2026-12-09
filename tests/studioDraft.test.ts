import { describe, expect, it } from 'vitest'
import { runCommand } from '@core/commands'
import { othersReport, usesOf } from '@core/modules'
import { findObject, objectOpacity } from '@core/motion'
import { parseDeck, SCHEMA_VERSION, type Deck, type Slide } from '@core/schema'
import { blocks, dimmedAt, editDraft, emptySlots, filterBlocks, focusEnds, newDraft, preview, shownKnobs, usesWith } from '../src/renderer/src/studio/draft'
import { moduleDef } from '@core/modules'

// Spec A4b part 4: the gallery's catalog, the drop card's draft (nothing written until Apply), what a Focus dims
// and why the rest is left out, the "Ends" line and the Dimmed mark.

const shape = (id: string, x: number, extra: Record<string, unknown> = {}) => ({ id, name: `Card ${id}`, type: 'shape', layout: { x, y: 300, w: 200, h: 200 }, props: { fill: '#336699' }, ...extra })
function deck(): Deck {
  const r = parseDeck(
    JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      title: 'Draft',
      slides: [
        {
          id: 's',
          components: [
            { id: 'title', type: 'text', role: 'title', layout: { x: 100, y: 40, w: 1700, h: 120 }, props: { content: [{ type: 'p', runs: [{ text: 'Title' }] }] } },
            { id: 'bg', type: 'shape', layout: { x: 0, y: 0, w: 1920, h: 1080 }, props: { fill: '#ffffff' } },
            shape('a', 100),
            shape('b', 400),
            shape('c', 700),
            shape('lock', 1000, { locked: true }),
            shape('late', 1300),
            shape('gone', 1600),
            shape('hand', 1600, { layout: { x: 1600, y: 700, w: 200, h: 200 } })
          ],
          beats: [
            { id: 'k1', items: [{ id: 'gone-out', target: 'gone', clip: 'fade-out', at: 0 }] },
            { id: 'k2', items: [{ id: 'late-in', target: 'late', clip: 'fade-in', at: 0 }, { id: 'hand-o', target: 'hand', clip: 'change', at: 0, set: { 'props.opacity': 0.8 } }] },
            { id: 'k3', items: [] }
          ]
        }
      ]
    })
  )
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const slide = (d: Deck): Slide => d.slides[0]!
const run = (d: Deck, id: string, p: unknown): Deck => {
  const r = runCommand(d, id, p)
  if (!r.ok) throw new Error(r.error)
  return r.deck
}

describe('the gallery', () => {
  it('one catalog: the modules first, then effects; no "change" and no importer-only clip', () => {
    const list = blocks(deck())
    expect(list.slice(0, 3).map((b) => b.id)).toEqual(['reveal', 'focus', 'unfocus'])
    expect(list.some((b) => b.id === 'fade-in' && b.group === 'enter')).toBe(true)
    expect(list.some((b) => b.id === 'change' || b.id === 'classes')).toBe(false)
  })
  it('chips and search narrow it; Mine is the presentation\'s own', () => {
    const list = blocks(deck())
    expect(filterBlocks(list, '', 'attention').map((b) => b.id)).toEqual(expect.arrayContaining(['focus', 'unfocus']))
    expect(filterBlocks(list, '', 'enter').every((b) => b.group === 'enter')).toBe(true)
    expect(filterBlocks(list, 'FOC', 'all').map((b) => b.id)).toEqual(['focus', 'unfocus'])
    expect(filterBlocks(list, 'dims', 'all').map((b) => b.id)).toEqual(['focus'])
    expect(filterBlocks(list, '', 'mine')).toEqual([])
  })
})

describe('the drop card draft', () => {
  it('a module dropped on an object: the object fills its first slot, on the click shown (else its own, else a new one)', () => {
    const d = deck()
    expect(newDraft(d, slide(d), 'focus', { object: 'b', click: null, editStep: 2 })).toMatchObject({ slots: { this: ['b'] }, click: 2, anchor: 'b' })
    expect(newDraft(d, slide(d), 'focus', { object: 'late', click: null, editStep: 0 })!.click).toBe(2)
    expect(newDraft(d, slide(d), 'focus', { object: 'b', click: null, editStep: 0 })!.click).toBe('new')
    expect(newDraft(d, slide(d), 'focus', { object: 'b', click: 3, editStep: 1 })!.click).toBe(3)
    expect(newDraft(d, slide(d), 'reveal', { object: 'b', click: null, editStep: 2 })).toMatchObject({ slots: { clicked: ['b'] }, click: null })
  })
  it('Apply needs the required slots and names the empty ones; preview writes nothing', () => {
    const d = deck()
    const draft = newDraft(d, slide(d), 'reveal', { object: 'b', click: null, editStep: 0 })!
    expect(emptySlots(moduleDef('reveal', d)!, draft)).toEqual(['Shows'])
    expect(preview(d, draft).error).toBe('Pick Shows first.')
    const before = JSON.stringify(d)
    preview(d, { ...draft, slots: { ...draft.slots, shows: ['c'] } })
    expect(JSON.stringify(d)).toBe(before)
  })
  it('Focus on click 2: what it dims, and every other object with its reason', () => {
    const d = deck()
    const p = preview(d, newDraft(d, slide(d), 'focus', { object: 'b', click: null, editStep: 2 })!)
    expect(p.error).toBeNull()
    expect(p.dims).toEqual(['a', 'c'])
    expect(Object.fromEntries(p.leftOut.map((o) => [o.id, o.why]))).toEqual({
      title: "the slide's title",
      bg: 'covers the slide',
      lock: 'locked',
      late: 'comes in on this click',
      gone: 'not on the slide on this click',
      hand: 'animated by hand on this click'
    })
  })
  it('an object ticked out stays listed under Dims (unticked); Apply leaves it out', () => {
    const d = deck()
    const draft = { ...newDraft(d, slide(d), 'focus', { object: 'b', click: null, editStep: 2 })!, except: ['c'] }
    expect(preview(d, draft).dims).toEqual(['a', 'c'])
    const after = run(d, 'modules.apply', { slideId: 's', module: 'focus', slots: draft.slots, knobs: {}, click: 2, except: ['c'] })
    expect(usesOf(slide(after))[0]!.except).toEqual(['c'])
    expect(slide(after).beats[1]!.items.filter((i) => i.use !== undefined && i.target === 'c')).toEqual([])
  })
  it('knobs that do not apply are hidden (Direction only for a Wipe)', () => {
    const def = moduleDef('reveal', deck())!
    expect(shownKnobs(def, {}).map((k) => k.name)).toEqual(['effect', 'duration'])
    expect(shownKnobs(def, { effect: 'wipe' }).map((k) => k.name)).toEqual(['effect', 'direction', 'duration'])
  })
  it('Change objects…: a draft of the use, its except list kept; preview works on that use', () => {
    const d = run(deck(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['b'] }, click: 2, except: ['c'] })
    const u = usesOf(slide(d))[0]!
    const draft = editDraft(slide(d), u, 'b')
    expect(draft).toMatchObject({ editing: u.id, except: ['c'], click: 2, slots: { this: ['b'] } })
    expect(preview(d, { ...draft, slots: { this: ['a', 'b'] } }).dims).toEqual(['c'])
  })
})

describe('the use section and the Dimmed mark', () => {
  const own = (s: Slide) => (id: string): number => { const o = findObject(s.components, id); return o ? objectOpacity(o) : 1 }
  it('Ends: at the Unfocus, at the next Focus, or to the end of the slide', () => {
    let d = run(deck(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['b'] }, click: 2 })
    const focus = usesOf(slide(d))[0]!
    expect(focusEnds(slide(d), focus)).toBe('Stays to the end of the slide')
    d = run(d, 'modules.apply', { slideId: 's', module: 'unfocus', click: 3 })
    expect(focusEnds(slide(d), usesOf(slide(d))[0]!)).toBe('At Unfocus on click 3')
    expect(usesWith(slide(d), 'b').map((u) => u.module)).toEqual(['focus'])
  })
  it('Dimmed: on the objects the Focus dimmed, on its click and after, until the Unfocus; never on its own object', () => {
    let d = run(deck(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['b'] }, click: 2 })
    d = run(d, 'modules.apply', { slideId: 's', module: 'unfocus', click: 'new' })
    const s = slide(d)
    expect([...dimmedAt(s, 1, own(s))]).toEqual([])
    expect([...dimmedAt(s, 2, own(s))].sort()).toEqual(['a', 'c'])
    expect([...dimmedAt(s, 3, own(s))].sort()).toEqual(['a', 'c'])
    expect([...dimmedAt(s, 4, own(s))]).toEqual([])
  })
  it('othersReport is empty for a module without "the other objects"', () => {
    const d = run(deck(), 'modules.apply', { slideId: 's', module: 'reveal', slots: { clicked: ['a'], shows: ['b'] } })
    expect(othersReport(slide(d), usesOf(slide(d))[0]!, d)).toEqual({ dims: [], leftOut: [] })
  })
  it('decision 11: a hand opacity change on the Focus\'s own object on the same click is allowed', () => {
    const d = run(deck(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['b'] }, click: 2 })
    const r = runCommand(d, 'motion.add', { slideId: 's', click: 2, item: { target: 'b', clip: 'change', set: { 'props.opacity': 0.6 } } })
    expect(r.ok ? 'ok' : r.error).toBe('ok')
  })
})

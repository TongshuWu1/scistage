import { describe, expect, it } from 'vitest'
import { runCommand, runCommandAt } from '@core/commands'
import { BUILTIN_MODULES, expandUse, itemsOfUse, moduleDef, settleUses, useMismatches } from '@core/modules'
import { objectOpacity, stateAt } from '@core/motion'
import { parseDeck, SCHEMA_VERSION, type ClipUse, type Deck, type ModuleUse, type Slide } from '@core/schema'
import { checkSlide } from '../src/mcp/check'

// Spec A4a: module uses expand to plain items (2.3), kept equal to their expansion after every command.

const shape = (id: string, x: number, extra: Record<string, unknown> = {}) => ({ id, type: 'shape', layout: { x, y: 300, w: 200, h: 200 }, props: { fill: '#336699' }, ...extra })
function deckWith(slide: Record<string, unknown>): Deck {
  const r = parseDeck(
    JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      title: 'Modules',
      slides: [
        {
          id: 's',
          components: [
            { id: 'title', type: 'text', role: 'title', layout: { x: 100, y: 40, w: 1700, h: 120 }, props: { content: [{ type: 'p', runs: [{ text: 'Title' }] }] } },
            { id: 'bg', type: 'shape', layout: { x: 0, y: 0, w: 1920, h: 1080 }, props: { fill: '#ffffff' } },
            shape('a', 100),
            shape('b', 400, { props: { fill: '#336699', opacity: 0.5 } }),
            shape('c', 700),
            shape('lock', 1000, { locked: true }),
            { id: 'txt', type: 'text', layout: { x: 1300, y: 300, w: 400, h: 200 }, props: { content: [{ type: 'p', runs: [{ text: 'Words' }] }] } },
            shape('late', 1600)
          ],
          beats: [
            { id: 'k1', items: [{ id: 'late-in', target: 'late', clip: 'fade-in', at: 0 }] },
            { id: 'k2', items: [] },
            { id: 'k3', items: [] }
          ],
          ...slide
        }
      ]
    })
  )
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const slideOf = (d: Deck): Slide => d.slides[0]!
const run = (d: Deck, id: string, p: unknown): Deck => {
  const r = runCommand(d, id, p)
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
/** Put uses on the slide and let the command layer settle them, as a command that adds a use will. */
function withUses(d: Deck, uses: ModuleUse[], more: Partial<Slide> = {}): Deck {
  const slide = { ...slideOf(d), uses, ...more }
  return { ...d, slides: [settleUses(slide, d)] }
}
const brief = (items: ClipUse[]) => items.map((i) => [i.id, i.target, i.clip, i.set ?? i.params ?? null])

describe('built-in modules', () => {
  it('are Reveal, Focus and Unfocus, each fitting the own-module schema', () => {
    expect(BUILTIN_MODULES.map((m) => m.id)).toEqual(['reveal', 'focus', 'unfocus'])
    expect(moduleDef('focus', { moduleDefs: [] })?.name).toBe('Focus')
  })
})

describe('Reveal', () => {
  const trigger = { id: 'tr', on: { click: 'a' }, mode: 'toggle', items: [] }
  const use: ModuleUse = { id: 'u-r', module: 'reveal', slots: { clicked: ['a'], shows: ['b', 'c'], hides: ['txt'] }, knobs: {}, at: { trigger: 'tr' } }
  it('fades in what it shows and out what it hides, ids made of use, part and object', () => {
    const d = withUses(deckWith({ triggers: [trigger] }), [use])
    expect(brief(slideOf(d).triggers![0]!.items)).toEqual([
      ['u-r-0-b', 'b', 'fade-in', null],
      ['u-r-0-c', 'c', 'fade-in', null],
      ['u-r-3-txt', 'txt', 'fade-out', null]
    ])
    expect(slideOf(d).triggers![0]!.items.every((i) => i.use === 'u-r' && i.ms === 400)).toBe(true)
  })
  it('a knob picks the effect; wipe passes its direction', () => {
    const d = withUses(deckWith({ triggers: [trigger] }), [{ ...use, knobs: { effect: 'wipe', direction: 'top', duration: 900 } }])
    expect(brief(slideOf(d).triggers![0]!.items)).toEqual([
      ['u-r-1-b', 'b', 'wipe-in', { direction: 'top' }],
      ['u-r-1-c', 'c', 'wipe-in', { direction: 'top' }],
      ['u-r-4-txt', 'txt', 'fade-out', null]
    ])
    expect(slideOf(d).triggers![0]!.items[0]!.ms).toBe(900)
  })
})

describe('Focus and Unfocus', () => {
  const focus = (id: string, beat: string, objects: string[], knobs = {}): ModuleUse => ({ id, module: 'focus', slots: { this: objects }, knobs, at: { beat } })
  it('dims every other object to its own opacity x dim; leaves out locked ones, the title, a full-slide box and what enters on that click', () => {
    const d = withUses(deckWith({}), [focus('u-f', 'k1', ['a'])])
    const items = itemsOfUse(slideOf(d), 'u-f')
    expect(brief(items)).toEqual([
      ['u-f-0-a', 'a', 'change', { 'props.opacity': 1 }],
      ['u-f-1-b', 'b', 'change', { 'props.opacity': 0.175 }],
      ['u-f-1-c', 'c', 'change', { 'props.opacity': 0.35 }],
      ['u-f-1-txt', 'txt', 'change', { 'props.opacity': 0.35 }]
    ])
    // The dim stays on later clicks (a change's set).
    expect(objectOpacity(stateAt(slideOf(d), 3).find((c) => c.id === 'txt')!)).toBe(0.35)
  })
  it('a second Focus moves the spotlight: its own objects back to their opacity, the rest dimmed (design, Q3)', () => {
    const d = withUses(deckWith({}), [focus('u-1', 'k2', ['a']), focus('u-2', 'k3', ['b'])])
    const at = (s: number, id: string): number => objectOpacity(stateAt(slideOf(d), s).find((c) => c.id === id)!)
    expect([at(2, 'a'), at(2, 'b'), at(2, 'c'), at(2, 'late')]).toEqual([1, 0.175, 0.35, 0.35])
    expect([at(3, 'a'), at(3, 'b'), at(3, 'c'), at(3, 'late')]).toEqual([0.35, 0.5, 0.35, 0.35])
  })
  it('Unfocus brings back everything earlier Focus uses touched, to its own opacity', () => {
    const d = withUses(deckWith({}), [focus('u-1', 'k2', ['a']), { id: 'u-3', module: 'unfocus', slots: {}, knobs: {}, at: { beat: 'k3' } }])
    expect(brief(itemsOfUse(slideOf(d), 'u-3')).map(([, target, , set]) => [target, set])).toEqual([
      ['a', { 'props.opacity': 1 }],
      ['b', { 'props.opacity': 0.5 }],
      ['c', { 'props.opacity': 1 }],
      ['txt', { 'props.opacity': 1 }],
      ['late', { 'props.opacity': 1 }]
    ])
    expect(stateAt(slideOf(d), 3).map((c) => objectOpacity(c))).toEqual(stateAt(slideOf(d), 0).map((c) => objectOpacity(c)).concat([1]))
  })
})

describe('settling after commands (rule M3, M6, Q5)', () => {
  const focus: ModuleUse = { id: 'u-f', module: 'focus', slots: { this: ['a', 'c'] }, knobs: {}, at: { beat: 'k2' } }
  const start = (): Deck => withUses(deckWith({}), [focus])
  const ids = (d: Deck) => itemsOfUse(slideOf(d), 'u-f').map((i) => i.target)
  it('deleting one object of a slot writes the use again without it', () => {
    const d = run(start(), 'objects.delete', { slideId: 's', ids: ['c'] })
    expect(slideOf(d).uses![0]!.slots).toEqual({ this: ['a'] })
    expect(ids(d)).toEqual(['a', 'b', 'txt', 'late'])
  })
  it('deleting the last object of a required slot removes the use and all its items', () => {
    const d = run(start(), 'objects.delete', { slideId: 's', ids: ['a', 'c'] })
    expect(slideOf(d).uses).toEqual([])
    expect(slideOf(d).beats.flatMap((b) => b.items).some((i) => i.use !== undefined)).toBe(false)
  })
  it('an object added, locked or unlocked changes what $others is', () => {
    let d = run(start(), 'objects.add', { slideId: 's', avoidOverlap: false, objects: [{ type: 'shape', layout: { x: 50, y: 700, w: 100, h: 100 }, props: {} }] })
    expect(ids(d)).toHaveLength(6)
    d = run(d, 'objects.update', { slideId: 's', ids: ['txt'], patch: [{ path: 'locked', value: true }] })
    expect(ids(d)).not.toContain('txt')
    d = run(d, 'objects.update', { slideId: 's', ids: ['lock'], patch: [{ path: 'locked', value: false }] })
    expect(ids(d)).toContain('lock')
  })
  it("an object's own opacity changed on Start is followed", () => {
    const d = run(start(), 'objects.update', { slideId: 's', ids: ['b'], patch: [{ path: 'props.opacity', value: 0.8 }] })
    expect(itemsOfUse(slideOf(d), 'u-f').find((i) => i.target === 'b')!.set).toEqual({ 'props.opacity': 0.28 })
  })
  it('an edit made with a click selected leaves the use equal to its expansion', () => {
    const r = runCommandAt(start(), { slideId: 's', click: 2 }, 'objects.move', { slideId: 's', ids: ['txt'], dx: 30, dy: 0 })
    if (!r.ok) throw new Error(r.error)
    expect(useMismatches(slideOf(r.deck), r.deck)).toEqual([])
    expect(itemsOfUse(slideOf(r.deck), 'u-f').find((i) => i.target === 'txt')!.set).toEqual({ 'props.opacity': 0.35 })
  })
  it('removing the click that holds a use removes the use (Q5)', () => {
    const d = run(start(), 'beats.remove', { slideId: 's', click: 2 })
    expect(slideOf(d).uses).toEqual([])
    expect(slideOf(d).beats.flatMap((b) => b.items).some((i) => i.use !== undefined)).toBe(false)
  })
  it('removing the trigger that holds a Reveal removes the use', () => {
    const r: ModuleUse = { id: 'u-r', module: 'reveal', slots: { clicked: ['a'], shows: ['b'] }, knobs: {}, at: { trigger: 'tr' } }
    let d = withUses(deckWith({ triggers: [{ id: 'tr', on: { click: 'a' }, mode: 'toggle', items: [] }] }), [r])
    expect(slideOf(d).triggers![0]!.items).toHaveLength(1)
    d = run(d, 'triggers.setClick', { slideId: 's', objectId: 'a', mode: null })
    expect(slideOf(d).uses).toEqual([])
  })
  it('a built-in module\'s use keeps slot and knob keys it does not know (a newer SciStage may have written them)', () => {
    const r: ModuleUse = { id: 'u-r', module: 'reveal', slots: { clicked: ['a'], shows: ['b'], later: ['c'] }, knobs: { someday: 3 }, at: { trigger: 'tr' } }
    const d = withUses(deckWith({ triggers: [{ id: 'tr', on: { click: 'a' }, mode: 'toggle', items: [] }] }), [r])
    expect(slideOf(d).uses![0]!.slots).toEqual({ clicked: ['a'], shows: ['b'], later: ['c'] })
    expect(slideOf(d).uses![0]!.knobs).toEqual({ someday: 3 })
    // The settled slide is stable: settling again changes nothing.
    expect(settleUses(slideOf(d), d)).toBe(slideOf(d))
  })
  it('a slide without uses is left exactly as it was', () => {
    const d = deckWith({})
    expect(settleUses(slideOf(d), d)).toBe(slideOf(d))
    expect('uses' in run(d, 'objects.move', { slideId: 's', ids: ['a'], dx: 5, dy: 0 }).slides[0]!).toBe(false)
  })
})

describe('items that differ from their use (2.3)', () => {
  it('are reported by check_slide, never refused', () => {
    const d = withUses(deckWith({}), [{ id: 'u-f', module: 'focus', slots: { this: ['a'] }, knobs: {}, at: { beat: 'k2' } }])
    const s = slideOf(d)
    const drifted: Deck = { ...d, slides: [{ ...s, beats: s.beats.map((b) => ({ ...b, items: b.items.map((i) => (i.id === 'u-f-1-c' ? { ...i, set: { 'props.opacity': 0.9 } } : i)) })) }] }
    expect(useMismatches(slideOf(drifted), drifted).map((u) => u.id)).toEqual(['u-f'])
    expect(checkSlide(drifted, slideOf(drifted)).filter((p) => p.kind === 'useMismatch').map((p) => p.id)).toEqual(['u-f'])
    // The next command writes it again.
    const after = run(drifted, 'objects.move', { slideId: 's', ids: ['a'], dx: 1, dy: 0 })
    expect(useMismatches(slideOf(after), after)).toEqual([])
  })
  it('expandUse is pure: the same use gives the same items', () => {
    const d = deckWith({})
    const use: ModuleUse = { id: 'u-f', module: 'focus', slots: { this: ['a'] }, knobs: { dim: 50 }, at: { beat: 'k2' } }
    const def = moduleDef('focus', d)!
    expect(expandUse(def, use, slideOf(d), d)).toEqual(expandUse(def, use, slideOf(d), d))
  })
})

describe('Rise in and Pop in (spec A4a: clips, offered only with the Studio switch on)', async () => {
  const { CLIPS, clipDef, NO_LIB } = await import('@core/clips')
  const { keyframesFor } = await import('@core/motion')
  const d = deckWith({})
  const a = slideOf(d).components.find((c) => c.id === 'a')!
  const values = (clip: string, css: string, params?: Record<string, number>) =>
    keyframesFor({ id: 'i', target: 'a', clip, at: 0, ...(params ? { params } : {}) }, clipDef(clip, NO_LIB)!, null, a, NO_LIB)
      .filter((x) => x.css === css)
      .flatMap((x) => x.keyframes.map((k) => k.value))
  it('are marked withModules, and are the only ones', () => {
    expect(CLIPS.filter((c) => c.withModules).map((c) => c.id)).toEqual(['rise-in', 'pop-in'])
  })
  it('Rise in comes up from 40 px below while it fades in; the distance is a knob', () => {
    expect(values('rise-in', 'top')).toEqual(['340px', '300px'])
    expect(values('rise-in', 'top', { distance: 100 })).toEqual(['400px', '300px'])
    expect(values('rise-in', 'opacity')).toEqual([0, 1])
  })
  it('Pop in grows past its size and settles; the overshoot is a knob', () => {
    expect(values('pop-in', 'scale')).toEqual([0.6, 1.08, 1])
    expect(values('pop-in', 'scale', { amount: 1.2 })).toEqual([0.6, 1.2, 1])
  })
})

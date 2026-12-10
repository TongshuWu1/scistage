import { describe, expect, it } from 'vitest'
import { runCommand } from '@core/commands'
import { stateAt } from '@core/motion'
import { stateWithTrigger, triggersOf } from '@core/triggers'
import { parseDeck, SCHEMA_VERSION, type ClipUse, type Deck, type Slide } from '@core/schema'

// Spec A4c PR 3: New module "From the selected animations" (modules.fromItems). The use that replaces the picked
// animations expands to the same animations, so the slide looks and plays the same.

const shape = (id: string, x: number, extra: Record<string, unknown> = {}) => ({ id, type: 'shape', layout: { x, y: 300, w: 200, h: 200 }, props: { fill: '#336699' }, ...extra })
function deckWith(slide: Record<string, unknown>): Deck {
  const r = parseDeck(
    JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      title: 'From',
      slides: [{ id: 's', components: [shape('a', 100, { name: 'Title' }), shape('b', 400), shape('c', 700), shape('d', 1000), shape('e', 1300, { name: 'Button' })], beats: [], ...slide }]
    })
  )
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const slideOf = (d: Deck): Slide => d.slides[0]!
const run = (d: Deck, id: string, p: unknown): { deck: Deck; result: Record<string, unknown> } => {
  const r = runCommand(d, id, p)
  if (!r.ok) throw new Error(r.error)
  return r as { deck: Deck; result: Record<string, unknown> }
}
const error = (d: Deck, id: string, p: unknown): string => {
  const r = runCommand(d, id, p)
  if (r.ok) throw new Error('expected a refusal')
  return r.error
}
/** What an animation does, without its id or the use that made it: the same before and after. */
const plays = (i: ClipUse) => JSON.stringify([i.target, i.clip, i.at, i.ms ?? null, i.ease ?? null, i.params ?? null, i.set ?? null])
const allItems = (s: Slide) => [...s.beats.map((b, n) => b.items.map((i) => `click ${n + 1} ${plays(i)}`)), ...triggersOf(s).map((t) => t.items.map((i) => `${t.id} ${plays(i)}`))].flat().sort()
/** The slide after every click, and with every trigger played, as the show draws it. */
function looks(s: Slide): unknown[] {
  const out: unknown[] = []
  for (let n = 0; n <= s.beats.length; n++) {
    out.push(stateAt(s, n))
    for (const t of triggersOf(s)) out.push(stateWithTrigger(s, n, stateAt(s, n), t))
  }
  return out
}

const clicks = (): Deck =>
  deckWith({
    beats: [
      {
        id: 'k1',
        items: [
          { id: 'i1', target: 'a', clip: 'fade-in', at: 0 },
          { id: 'i2', target: 'c', clip: 'fly-in', at: 100, params: { direction: 'left' } },
          { id: 'i3', target: 'a', clip: 'pulse', at: 600, ms: 400 },
          { id: 'i4', target: 'b', clip: 'change', at: 200, ms: 700, ease: 'speedUp', set: { 'layout.x': 900 } }
        ]
      },
      { id: 'k2', items: [{ id: 'i5', target: 'd', clip: 'fade-in', at: 0 }] }
    ]
  })

describe('modules.fromItems', () => {
  it('makes one slot per object and one effect per animation, and the slide looks and plays the same', () => {
    const before = clicks()
    const frozen = JSON.stringify(before)
    // Not contiguous: i2 (between them) is not picked.
    const { deck, result } = run(before, 'modules.fromItems', { slideId: 's', itemIds: ['i4', 'i1', 'i3'] })
    expect(JSON.stringify(before)).toBe(frozen)
    const def = deck.moduleDefs!.find((m) => m.id === result.moduleId)!
    expect(def.name).toBe('New module')
    expect(def.start).toEqual({ kind: 'step' })
    expect(def.slots.map((s) => [s.name, s.label, s.many, s.optional])).toEqual([
      ['slot-1', 'Title', false, false],
      ['slot-2', 'Rectangle', false, false]
    ])
    // In the order the click lists them.
    expect(def.parts).toEqual([
      { slot: 'slot-1', clip: 'fade-in', at: 0 },
      { slot: 'slot-1', clip: 'pulse', at: 600, ms: 400 },
      { slot: 'slot-2', clip: 'change', at: 200, ms: 700, ease: 'speedUp', set: { 'layout.x': 900 } }
    ])
    const s = slideOf(deck)
    expect(s.uses).toEqual([{ id: result.useId, module: def.id, slots: { 'slot-1': ['a'], 'slot-2': ['b'] }, knobs: {}, at: { beat: 'k1' } }])
    // Every animation, picked or not, plays as before; the use's take the place of the first picked one.
    expect(allItems(s)).toEqual(allItems(slideOf(before)))
    expect(s.beats[0]!.items.map((i) => [i.target, i.clip, i.use ?? null])).toEqual([
      ['a', 'fade-in', result.useId],
      ['a', 'pulse', result.useId],
      ['b', 'change', result.useId],
      ['c', 'fly-in', null]
    ])
    expect(s.beats[1]!.items).toEqual(slideOf(before).beats[1]!.items)
    expect(looks(s)).toEqual(looks(slideOf(before)))
  })
  it('names a module as asked, and two objects with the same name get 2, 3', () => {
    const { deck, result } = run(clicks(), 'modules.fromItems', { slideId: 's', itemIds: ['i2', 'i4'], name: 'Swap in' })
    const def = deck.moduleDefs!.find((m) => m.id === result.moduleId)!
    expect([def.name, def.slots.map((s) => s.label)]).toEqual(['Swap in', ['Rectangle', 'Rectangle 2']])
    // A second one is "New module" again only while that name is free.
    const two = run(run(deck, 'modules.fromItems', { slideId: 's', itemIds: ['i1'] }).deck, 'modules.fromItems', { slideId: 's', itemIds: ['i5'] }).deck
    expect(two.moduleDefs!.map((m) => m.name)).toEqual(['Swap in', 'New module', 'New module 2'])
  })
  it('keeps how a slide-opens trigger loops', () => {
    const before = deckWith({ triggers: [{ id: 'open', on: { open: true }, loop: 3, items: [{ id: 't1', target: 'a', clip: 'pulse', at: 0 }, { id: 't2', target: 'b', clip: 'spin', at: 300 }] }] })
    const { deck, result } = run(before, 'modules.fromItems', { slideId: 's', itemIds: ['t1', 't2'] })
    const def = deck.moduleDefs!.find((m) => m.id === result.moduleId)!
    expect([def.start, def.category]).toEqual([{ kind: 'open', loop: 3 }, 'attention'])
    expect(slideOf(deck).uses![0]!.at).toEqual({ trigger: 'open' })
    expect((slideOf(deck).triggers![0] as { loop: unknown }).loop).toBe(3)
    expect(allItems(slideOf(deck))).toEqual(allItems(slideOf(before)))
    expect(looks(slideOf(deck))).toEqual(looks(slideOf(before)))
  })
  it('makes the clicked object a slot of its own, with no effects, when it has no picked animation', () => {
    const before = deckWith({ triggers: [{ id: 'tc', on: { click: 'e' }, mode: 'replay', items: [{ id: 'c1', target: 'b', clip: 'fade-in', at: 0 }, { id: 'c2', target: 'c', clip: 'fade-in', at: 150 }] }] })
    const { deck, result } = run(before, 'modules.fromItems', { slideId: 's', itemIds: ['c1', 'c2'] })
    const def = deck.moduleDefs!.find((m) => m.id === result.moduleId)!
    expect([def.start, def.category]).toEqual([{ kind: 'clicked', slot: 'clicked', mode: 'replay' }, 'interaction'])
    expect(def.slots.map((s) => [s.name, s.label])).toEqual([
      ['clicked', 'Button'],
      ['slot-2', 'Rectangle'],
      ['slot-3', 'Rectangle 2']
    ])
    expect(def.parts.map((p) => p.slot)).toEqual(['slot-2', 'slot-3'])
    expect(slideOf(deck).uses![0]!.slots).toEqual({ clicked: ['e'], 'slot-2': ['b'], 'slot-3': ['c'] })
    expect(allItems(slideOf(deck))).toEqual(allItems(slideOf(before)))
    expect(looks(slideOf(deck))).toEqual(looks(slideOf(before)))
  })
  it('refuses, naming the animation and the rule, and changes nothing', () => {
    const d = clicks()
    expect(error(d, 'modules.fromItems', { slideId: 's', itemIds: ['i1', 'i5'] })).toBe('Rectangle\'s Fade in is on click 2, the others are on click 1. Pick animations from one click.')
    expect(error(d, 'modules.fromItems', { slideId: 's', itemIds: ['nope'] })).toBe('This slide has no animation with the id "nope".')
    const curved = run(d, 'motion.update', { slideId: 's', itemId: 'i2', patch: { path: { c1: [0.3, 0.4], c2: [0.7, 0.4] } } }).deck
    expect(error(curved, 'modules.fromItems', { slideId: 's', itemIds: ['i1', 'i2'] })).toBe('Rectangle\'s Fly in moves along a curved path. A module can\'t hold a curved path yet. Leave that animation out.')
    const made = run(d, 'modules.fromItems', { slideId: 's', itemIds: ['i1'] })
    const tagged = slideOf(made.deck).beats[0]!.items.find((i) => i.use !== undefined)!
    expect(error(made.deck, 'modules.fromItems', { slideId: 's', itemIds: [tagged.id, 'i2'] })).toBe('Title\'s Fade in is part of the module New module. Pick animations that are not in a module.')
  })
  it('refuses first, naming both, where another module would reach a value the picked animation keeps it off', () => {
    // A hand Change keeps Focus's dimming off Rectangle (the hand item wins). In a module of its own it would not.
    const d = deckWith({ beats: [{ id: 'k1', items: [{ id: 'h', target: 'b', clip: 'change', at: 0, ms: 400, set: { 'props.opacity': 0.5 } }] }, { id: 'k2', items: [] }] })
    const focused = run(d, 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 1 }).deck
    expect(slideOf(focused).beats[0]!.items.some((i) => i.use && i.target === 'b')).toBe(false)
    expect(error(focused, 'modules.fromItems', { slideId: 's', itemIds: ['h'] })).toBe("Rectangle's Change sets its opacity on click 1, and Focus dims it on the same click. Leave that animation out, or take Focus off this click.")
    // Focus on another click reaches nothing the Change sets on click 1: no refusal.
    const later = run(d, 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 2 }).deck
    const made = run(later, 'modules.fromItems', { slideId: 's', itemIds: ['h'] }).deck
    expect(looks(slideOf(made))).toEqual(looks(slideOf(later)))
    // A Change that sets something Focus leaves alone stays allowed beside it.
    const moved = deckWith({ beats: [{ id: 'k1', items: [{ id: 'h', target: 'b', clip: 'change', at: 0, ms: 400, set: { 'layout.x': 900 } }] }] })
    const beside = run(moved, 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 1 }).deck
    expect(runCommand(beside, 'modules.fromItems', { slideId: 's', itemIds: ['h'] }).ok).toBe(true)
  })
  it('cuts a slot label from a long object name at 56 characters, with an ellipsis', () => {
    const long = 'A very long object name that goes on and on past the limit of a label'
    const d = deckWith({ components: [shape('a', 100, { name: long }), shape('b', 400, { name: 'x'.repeat(56) })], beats: [{ id: 'k1', items: [{ id: 'i1', target: 'a', clip: 'fade-in', at: 0 }, { id: 'i2', target: 'b', clip: 'fade-in', at: 0 }] }] })
    const def = run(d, 'modules.fromItems', { slideId: 's', itemIds: ['i1', 'i2'] }).deck.moduleDefs![0]!
    expect(def.slots.map((x) => x.label)).toEqual([`${long.slice(0, 55).trimEnd()}…`, 'x'.repeat(56)])
    expect(def.slots[0]!.label.length).toBeLessThanOrEqual(56)
  })
  it('refuses more objects than a module has room for, with both numbers', () => {
    const many = Array.from({ length: 11 }, (_, i) => shape(`o${i}`, 50 * i))
    const r = parseDeck(JSON.stringify({ schemaVersion: SCHEMA_VERSION, title: 'Many', slides: [{ id: 's', components: many, beats: [{ id: 'k', items: many.map((o, i) => ({ id: `m${i}`, target: o.id, clip: 'fade-in', at: 0 })) }] }] }))
    if (!r.ok) throw new Error(r.error)
    expect(error(r.deck, 'modules.fromItems', { slideId: 's', itemIds: many.map((_, i) => `m${i}`) })).toBe('A module has room for 8 objects. These animations use 11.')
  })
})

describe('modules.separatePart (Make my own, inside a module)', () => {
  it('copies the clip of one effect and points only that effect at the copy; every use plays it', () => {
    const made = run(clicks(), 'modules.fromItems', { slideId: 's', itemIds: ['i1', 'i3', 'i4'] })
    const id = made.result.moduleId as string
    const before = made.deck
    const { deck, result } = run(before, 'modules.separatePart', { id, part: 1 })
    const def = deck.moduleDefs!.find((m) => m.id === id)!
    expect(def.parts.map((p) => p.clip)).toEqual(['fade-in', result.clipId, 'change'])
    expect(deck.clips.map((c) => [c.id, c.from])).toEqual([[result.clipId, 'pulse']])
    // The copy plays as the built-in did, on the slide that uses the module.
    expect(looks(slideOf(deck))).toEqual(looks(slideOf(before)))
    expect(slideOf(deck).beats[0]!.items.filter((i) => i.use).map((i) => i.clip)).toEqual(['fade-in', result.clipId, 'change'])
  })
  it('gives a plain Change one lane per value it sets, from before to after', () => {
    const made = run(clicks(), 'modules.fromItems', { slideId: 's', itemIds: ['i4'] })
    const id = made.result.moduleId as string
    const { deck, result } = run(made.deck, 'modules.separatePart', { id, part: 0 })
    expect(deck.clips.find((c) => c.id === result.clipId)!.tracks).toEqual([{ prop: 'x', keys: [{ t: 0, v: '$from' }, { t: 1, v: '$to' }] }])
    expect(looks(slideOf(deck))).toEqual(looks(slideOf(made.deck)))
  })
  it('refuses a built-in module and an effect that does not exist', () => {
    const made = run(clicks(), 'modules.fromItems', { slideId: 's', itemIds: ['i1'] })
    expect(error(made.deck, 'modules.separatePart', { id: 'reveal', part: 0 })).toContain('Reveal is built in and cannot be changed.')
    expect(error(made.deck, 'modules.separatePart', { id: made.result.moduleId, part: 3 })).toBe('"New module" has no effect 3: its effects are numbered from 0 to 0.')
  })
})

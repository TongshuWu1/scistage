import { describe, expect, it } from 'vitest'
import { runCommand } from '@core/commands'
import { moduleDef, usesOf } from '@core/modules'
import { parseDeck, SCHEMA_VERSION, type Deck, type ModuleDef } from '@core/schema'
import { addPart, addSlot, changedWords, makeKnob, MAX_SLOTS, newlyUnused, removeKnob, removePart, removeSlot, setPart, setPartClip, setSlot, setValue, slotRemoval, slotRemovalWords, fixValue, type Edit } from '../src/renderer/src/studio/edit'
import { barWords } from '../src/renderer/src/studio/model'

// Spec A4c part 2: the Studio's edits of a module of one's own, as patches for modules.updateDef, and the core
// rules they lean on (A4c answers 2 and 3).

const shape = (id: string, x: number) => ({ id, name: id.toUpperCase(), type: 'shape', layout: { x, y: 300, w: 200, h: 200 }, props: { fill: '#336699' } })
function deckWith(slides = 3): Deck {
  const slide = (n: number) => ({ id: `s${n}`, components: [shape(`a${n}`, 100), shape(`b${n}`, 400), shape(`c${n}`, 700)], beats: [{ id: `k${n}`, items: [] }] })
  const r = parseDeck(JSON.stringify({ schemaVersion: SCHEMA_VERSION, title: 'Edit', slides: Array.from({ length: slides }, (_, i) => slide(i + 1)) }))
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const run = (d: Deck, id: string, p: unknown): { deck: Deck; result: Record<string, unknown> } => {
  const r = runCommand(d, id, p)
  if (!r.ok) throw new Error(r.error)
  return r as { deck: Deck; result: Record<string, unknown> }
}
/** A copy of Reveal used on slides 1 and 2 (Wipe, with Hides filled) and 3 (Fade, Hides empty). */
function withCopy(): { deck: Deck; id: string } {
  let d = deckWith()
  const id = run(d, 'modules.copyDef', { module: 'reveal' }).result.moduleId as string
  d = run(d, 'modules.copyDef', { module: 'reveal' }).deck
  d = run(d, 'modules.apply', { slideId: 's1', module: id, slots: { clicked: ['a1'], shows: ['b1'], hides: ['c1'] }, knobs: { effect: 'wipe' } }).deck
  d = run(d, 'modules.apply', { slideId: 's2', module: id, slots: { clicked: ['a2'], shows: ['b2'], hides: ['c2'] }, knobs: { effect: 'wipe' } }).deck
  d = run(d, 'modules.apply', { slideId: 's3', module: id, slots: { clicked: ['a3'], shows: ['b3'] }, knobs: { effect: 'fade' } }).deck
  return { deck: d, id }
}
const own = (d: Deck, id: string): ModuleDef => d.moduleDefs!.find((m) => m.id === id)!
const apply = (d: Deck, id: string, e: Edit): Deck => {
  if ('error' in e) throw new Error(e.error)
  return run(d, 'modules.updateDef', { id, patch: e.patch }).deck
}
const itemsOn = (d: Deck, n: number) => d.slides[n - 1]!.triggers!.flatMap((t) => t.items)

describe('editing a part', () => {
  it('a later start changes the slides whose knob plays that part, and the status line counts them (T1)', () => {
    const { deck, id } = withCopy()
    const wipe = own(deck, id).parts.findIndex((p) => p.clip === 'wipe-in')
    const after = apply(deck, id, setPart(own(deck, id), wipe, { at: 300 }))
    expect(itemsOn(after, 1).find((i) => i.clip === 'wipe-in')!.at).toBe(300)
    expect(itemsOn(after, 3).every((i) => i.at === 0)).toBe(true)
    expect(changedWords(deck, after, id)).toBe('Changed 2 of 3 uses: slides 1 and 2.')
  })
  it('another kind keeps the start, the length and when it plays; params the new clip lacks go', () => {
    const { deck, id } = withCopy()
    const def = own(deck, id)
    const i = def.parts.findIndex((p) => p.clip === 'wipe-in')
    const timed = apply(deck, id, setPart(def, i, { at: 200, ms: 300 }))
    const e = setPartClip(own(timed, id), i, 'fade-in', timed)
    if ('error' in e) throw new Error(e.error)
    const p = e.patch.parts![i]!
    expect([p.clip, p.at, p.ms, p.when?.is, p.params]).toEqual(['fade-in', 200, 300, 'wipe', undefined])
  })
  it('+ Effect adds a part; Delete removes one, but never the last', () => {
    const { deck, id } = withCopy()
    const def = own(deck, id)
    const e = addPart(def, 'shows', 'pulse', deck)
    if ('error' in e) throw new Error(e.error)
    expect(e.patch.parts!.at(-1)).toEqual({ slot: 'shows', clip: 'pulse', at: 0 })
    expect('error' in removePart({ ...def, parts: [def.parts[0]!] }, 0)).toBe(true)
  })
})

describe('knobs', () => {
  it('Make it a knob: the length reads a new knob whose default is the old value; Fix it brings the number back and the knob is no longer used (T6)', () => {
    const { deck, id } = withCopy()
    const def = own(deck, id)
    const i = def.parts.findIndex((p) => p.clip === 'fade-out')
    const fixed = apply(deck, id, setPart(def, i, { ms: 250 }))
    const made = makeKnob(own(fixed, id), i, 'ms', fixed)
    if ('error' in made) throw new Error(made.error)
    const knobbed = apply(fixed, id, made)
    const name = made.knob!
    expect(own(knobbed, id).knobs.find((k) => k.name === name)?.default).toBe(250)
    expect(own(knobbed, id).parts[i]!.ms).toEqual({ $knob: name })
    const back = apply(knobbed, id, fixValue(own(knobbed, id), i, 'ms', 250))
    expect(newlyUnused(own(knobbed, id), own(back, id))).toEqual([own(back, id).knobs.find((k) => k.name === name)!.label])
    expect('error' in removeKnob(own(knobbed, id), name)).toBe(true)
    expect(own(apply(back, id, removeKnob(own(back, id), name)), id).knobs.some((k) => k.name === name)).toBe(false)
  })
  it('a param becomes a knob of the same type, with its choices', () => {
    const { deck, id } = withCopy()
    const def = own(deck, id)
    const i = def.parts.findIndex((p) => p.clip === 'fade-out')
    const swapped = apply(deck, id, setPartClip(def, i, 'fly-out', deck))
    const e = makeKnob(own(swapped, id), i, 'param:direction', swapped)
    if ('error' in e) throw new Error(e.error)
    const k = e.patch.knobs!.at(-1)!
    expect([k.type, k.default, (k.choices ?? []).length > 0]).toEqual(['choice', 'left', true])
  })
})

describe('slots (A4c answer 3)', () => {
  it('removing a slot asks first when uses fill it, naming uses, effects and slides', () => {
    const { deck, id } = withCopy()
    const def = own(deck, id)
    const r = slotRemoval(deck, def, 'hides')
    const n = def.parts.filter((p) => p.slot === 'hides').length
    expect(r).toEqual({ uses: 2, parts: n, slides: [1, 2] })
    expect(slotRemovalWords(def, 'hides', r)).toBe(`2 uses put objects in Hides, and Hides has ${n} effect${n === 1 ? '' : 's'}. Removing it takes both out, on slides 1, 2.`)
  })
  it('removing it drops its parts, and each use loses the slot and its items', () => {
    const { deck, id } = withCopy()
    const after = apply(deck, id, removeSlot(own(deck, id), 'hides'))
    expect(own(after, id).parts.some((p) => p.slot === 'hides')).toBe(false)
    expect(after.slides.every((s) => !('hides' in usesOf(s)[0]!.slots))).toBe(true)
    expect(itemsOn(after, 1).some((i) => i.target === 'c1')).toBe(false)
  })
  it('the clicked slot cannot be removed, nor take many; at most 8 slots', () => {
    const { deck, id } = withCopy()
    const def = own(deck, id)
    expect('error' in removeSlot(def, 'clicked')).toBe(true)
    expect('error' in setSlot(def, 'clicked', { many: true })).toBe(true)
    const full = { ...def, slots: Array.from({ length: MAX_SLOTS }, (_, i) => ({ name: `s${i}`, label: `S${i}`, many: true, optional: true })) }
    expect(addSlot(full)).toEqual({ error: 'A module has 8 slots at most.' })
  })
})

describe('start edits that move nothing (A4c answer 2)', () => {
  it('Click again may change while the module is used: every use\'s trigger follows', () => {
    const { deck, id } = withCopy()
    const def = own(deck, id)
    const after = apply(deck, id, { patch: { start: { ...def.start, mode: 'replay' } as ModuleDef['start'] } })
    expect(after.slides.map((s) => (s.triggers![0] as { mode: string }).mode)).toEqual(['replay', 'replay', 'replay'])
  })
  it('the kind of start, or the clicked slot, still cannot change while it is used', () => {
    const { deck, id } = withCopy()
    const r = runCommand(deck, 'modules.updateDef', { id, patch: { start: { kind: 'step' } } })
    expect(r.ok).toBe(false)
  })
  it('an open module\'s Repeats rewrites the slide-opens trigger of its uses', () => {
    let d = deckWith(1)
    d = run(d, 'modules.define', { def: { name: 'Pulse on open', category: 'attention', description: '', slots: [{ name: 'object', label: 'Object', many: true, optional: false }], knobs: [], start: { kind: 'open', loop: false }, parts: [{ slot: 'object', clip: 'pulse', at: 0 }] } }).deck
    const id = d.moduleDefs![0]!.id
    d = run(d, 'modules.apply', { slideId: 's1', module: id, slots: { object: ['a1'] } }).deck
    const after = run(d, 'modules.updateDef', { id, patch: { start: { kind: 'open', loop: 3 } } }).deck
    expect((after.slides[0]!.triggers![0] as { loop: unknown }).loop).toBe(3)
  })
})

describe('bars say what a change sets (design note 5)', () => {
  it('Focus: "Opacity to its own" and "Opacity to" with the Dim pill', () => {
    const focus = moduleDef('focus', { moduleDefs: [] })!
    const lib = { clips: [], eases: [] }
    expect(barWords(focus, 0, lib)).toEqual({ text: 'Opacity to its own', pill: null })
    expect(barWords(focus, 1, lib)).toEqual({ text: 'Opacity to', pill: 'Dim others to (%)' })
  })
  it('a place or size is named as its lane is: "Position X to 800" (PR 5)', () => {
    const def = { ...moduleDef('focus', { moduleDefs: [] })!, parts: [{ slot: 'this', clip: 'change', at: 0, set: { 'layout.x': 800 } }, { slot: 'this', clip: 'change', at: 0, set: { 'layout.h': 120 } }] }
    const lib = { clips: [], eases: [] }
    expect(barWords(def, 0, lib).text).toBe('Position X to 800')
    expect(barWords(def, 1, lib).text).toBe('Height to 120')
  })
})

describe('refusals in plain words (A4c PR 3, item 4)', () => {
  const error = (d: Deck, id: string, p: unknown): string => {
    const r = runCommand(d, id, p)
    if (r.ok) throw new Error('expected a refusal')
    return r.error
  }
  it('name the field and its limit, never the format', () => {
    const { deck, id } = withCopy()
    const def = own(deck, id)
    expect(error(deck, 'modules.updateDef', { id, patch: { name: '' } })).toBe('A module needs a name.')
    expect(error(deck, 'modules.updateDef', { id, patch: { name: '   ' } })).toBe('A module needs a name.')
    expect(error(deck, 'modules.updateDef', { id, patch: { name: 'x'.repeat(81) } })).toBe('A module name can have 80 characters.')
    expect(error(deck, 'modules.updateDef', { id, patch: { description: 'x'.repeat(401) } })).toBe('A description can have 400 characters.')
    expect(error(deck, 'modules.updateDef', { id, patch: { slots: def.slots.map((s, i) => (i === 1 ? { ...s, label: '' } : s)) } })).toBe('A slot needs a name.')
    expect(error(deck, 'modules.updateDef', { id, patch: { slots: def.slots.map((s, i) => (i === 1 ? { ...s, label: 'x'.repeat(61) } : s)) } })).toBe('A slot name can have 60 characters.')
    expect(error(deck, 'modules.updateDef', { id, patch: { knobs: def.knobs.map((k, i) => (i === 0 ? { ...k, label: '' } : k)) } })).toBe('A knob needs a name.')
    expect(error(deck, 'modules.updateDef', { id, patch: { parts: [] } })).toBe('A module needs at least one effect.')
    // An 80-character name is fine.
    expect(own(run(deck, 'modules.updateDef', { id, patch: { name: 'x'.repeat(80) } }).deck, id).name).toHaveLength(80)
  })
})

describe('values a change sets (A4c PR 3, design answers 7 and 11)', () => {
  const focusCopy = (): { deck: Deck; id: string } => {
    const d = deckWith()
    const r = run(d, 'modules.copyDef', { module: 'focus' })
    return { deck: r.deck, id: r.result.moduleId as string }
  }
  it('"its own opacity" keeps the object\'s opacity and changes only its percent', () => {
    const { deck, id } = focusCopy()
    const def = own(deck, id)
    expect(makeKnob(def, 1, 'set:props.opacity', deck)).toEqual({ error: 'It is a knob already.' })
    const fixed = apply(deck, id, fixValue(def, 1, 'set:props.opacity', 30))
    expect(own(fixed, id).parts[1]!.set).toEqual({ 'props.opacity': { $stored: true, percent: 30 } })
    const again = apply(fixed, id, makeKnob(own(fixed, id), 1, 'set:props.opacity', fixed))
    const knob = own(again, id).knobs.at(-1)!
    expect([knob.label, knob.type, knob.default, knob.min, knob.max]).toEqual(['Opacity', 'number', 30, 0, 100])
    expect(own(again, id).parts[1]!.set).toEqual({ 'props.opacity': { $stored: true, percent: { $knob: knob.name } } })
    // Part 0 has no percent yet: a value sets one.
    expect(own(apply(deck, id, setValue(def, 0, 'props.opacity', 80)), id).parts[0]!.set).toEqual({ 'props.opacity': { $stored: true, percent: 80 } })
  })
  it('a fixed place becomes a knob, and a knob is fixed again', () => {
    const d = run(deckWith(), 'modules.define', { def: { name: 'Park', category: 'change', slots: [{ name: 'o', label: 'Object', many: false, optional: false }], start: { kind: 'step' }, parts: [{ slot: 'o', clip: 'change', set: { 'layout.x': 900, 'props.fill': '#ff0000' } }] } }).deck
    const id = d.moduleDefs![0]!.id
    const x = apply(d, id, makeKnob(own(d, id), 0, 'set:layout.x', d))
    expect(own(x, id).knobs.map((k) => [k.name, k.label, k.type, k.default])).toEqual([['x', 'X', 'number', 900]])
    const fill = apply(x, id, makeKnob(own(x, id), 0, 'set:props.fill', x))
    expect(own(fill, id).knobs.at(-1)).toMatchObject({ label: 'Fill', type: 'color', default: '#ff0000' })
    expect(own(fill, id).parts[0]!.set).toEqual({ 'layout.x': { $knob: 'x' }, 'props.fill': { $knob: 'fill' } })
    expect(own(apply(fill, id, fixValue(own(fill, id), 0, 'set:layout.x', 500)), id).parts[0]!.set!['layout.x']).toBe(500)
  })
})

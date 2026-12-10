import { describe, expect, it } from 'vitest'
import { runCommand, runCommandAt, runCommandInTrigger } from '@core/commands'
import { itemsOfUse, settleUses } from '@core/modules'
import { objectOpacity, stateAt } from '@core/motion'
import { ModuleDef, parseDeck, SCHEMA_VERSION, type Deck, type ModuleUse, type Slide } from '@core/schema'
import { enteringByTrigger, stateWithTrigger } from '@core/triggers'
import { checkSlide } from '../src/mcp/check'

// Spec A4 section 3: one test per rule, named by its id. T3 (moving on closes every trigger, a loop runs until the
// slide is left) is a show behaviour: e2e/triggers.e2e.mjs, the checks named "T3: …". M4, M5, M7 and M9 (the deck's
// own modules) come with their commands in the next part.

const box = (id: string, x: number, extra: Record<string, unknown> = {}) => ({ id, type: 'shape', layout: { x, y: 300, w: 200, h: 200 }, props: { fill: '#336699' }, ...extra })
function deckWith(slide: Record<string, unknown> = {}): Deck {
  const r = parseDeck(
    JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      title: 'Rules',
      slides: [{ id: 's', components: [box('card', 100), box('detail', 400), box('note', 700), box('late', 1000)], beats: [{ id: 'k1', items: [{ id: 'late-in', target: 'late', clip: 'fade-in', at: 0 }] }, { id: 'k2', items: [] }], ...slide }]
    })
  )
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const slideOf = (d: Deck): Slide => d.slides[0]!
const ok = (d: Deck, id: string, p: Record<string, unknown>): Deck => {
  const r = runCommand(d, id, { slideId: 's', ...p })
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const error = (d: Deck, id: string, p: Record<string, unknown>): string => {
  const r = runCommand(d, id, { slideId: 's', ...p })
  return r.ok ? 'no error' : r.error
}
/** Uses put on the slide and settled, as modules.apply will. */
const withUses = (d: Deck, uses: ModuleUse[], more: Partial<Slide> = {}): Deck => ({ ...d, slides: [settleUses({ ...slideOf(d), uses, ...more }, d)] })
const focus = (beat = 'k2', objects = ['card']): ModuleUse => ({ id: 'u-f', module: 'focus', slots: { this: objects }, knobs: {}, at: { beat } })
const reveal: ModuleUse = { id: 'u-r', module: 'reveal', slots: { clicked: ['card'], shows: ['detail'] }, knobs: {}, at: { trigger: 'tr' } }
const cardTrigger = { id: 'tr', on: { click: 'card' }, mode: 'toggle', items: [] }

describe('triggers and states', () => {
  const hiding: ModuleUse = { ...reveal, slots: { ...reveal.slots, hides: ['note'] } }
  it('T1: stateAt ignores triggers', () => {
    const d = withUses(deckWith({ triggers: [cardTrigger] }), [hiding])
    for (const s of [0, 1, 2]) expect(stateAt(slideOf(d), s)).toEqual(stateAt({ ...slideOf(d), triggers: [] }, s))
  })
  it('T2: open is closed plus the end state of the trigger items', () => {
    const d = withUses(deckWith({ triggers: [cardTrigger] }), [hiding])
    const s = slideOf(d)
    const closed = stateAt(s, 0)
    expect(closed.map((c) => c.id)).toEqual(['card', 'detail', 'note'])
    expect(stateWithTrigger(s, 0, closed, s.triggers![0]!).map((c) => c.id)).toEqual(['card', 'detail'])
  })
  it('T4: what only a trigger brings in waits hidden in the show; thumbnails and PDF (stateAt) leave it out of the closed state', () => {
    const d = withUses(deckWith({ triggers: [cardTrigger] }), [reveal])
    expect(enteringByTrigger(slideOf(d), 0)).toEqual(['detail'])
  })
  it('T5: one click trigger per object, one open trigger per slide', () => {
    const two = deckWith({ triggers: [cardTrigger, { ...cardTrigger, id: 'tr2' }] })
    expect(error(two, 'objects.move', { ids: ['note'], dx: 1, dy: 0 })).toMatch(/already has something that plays when it is clicked/)
    const opens = deckWith({ triggers: [{ id: 'o1', on: { open: true }, items: [] }, { id: 'o2', on: { open: true }, items: [] }] })
    expect(error(opens, 'objects.move', { ids: ['note'], dx: 1, dy: 0 })).toMatch(/at most one "When the slide opens"/)
  })
})

describe('modules', () => {
  it('M1: a command cannot add a second animation of one property of an object in one click; a loaded deck that has one opens and is reported', () => {
    const d = ok(deckWith(), 'motion.add', { click: 2, item: { target: 'card', clip: 'change', set: { 'layout.x': 300 } } })
    expect(error(d, 'motion.add', { click: 2, item: { target: 'card', clip: 'change', at: 700, set: { 'layout.x': 500 } } })).toMatch(/^On click 2, "Change" \(card-change\) and "Change" \(card-change-2\) would both change the position of Rectangle\. One property has one animation per click or trigger/)
    // Another property of the same object is fine (own set, decision 2).
    expect(error(d, 'motion.add', { click: 2, item: { target: 'card', clip: 'change', at: 700, set: { 'props.fill': '#ff0000' } } })).toBe('no error')
    const old = deckWith({ beats: [{ id: 'k1', items: [{ id: 'a', target: 'card', clip: 'pulse', at: 0 }, { id: 'b', target: 'card', clip: 'pulse', at: 900 }] }] })
    expect(checkSlide(old, slideOf(old)).some((p) => p.kind === 'motionClash')).toBe(true)
    expect(error(old, 'objects.move', { ids: ['note'], dx: 5, dy: 0 })).toBe('no error')
  })
  it('M1: an old clash stays editable on its own property, but the same pair cannot gain a clash on another one', () => {
    const old = deckWith({ beats: [{ id: 'k1', items: [{ id: 'a', target: 'card', clip: 'change', at: 0, set: { 'layout.x': 300, 'layout.w': 300 } }, { id: 'b', target: 'card', clip: 'change', at: 600, set: { 'layout.x': 500 } }] }] })
    expect(error(old, 'motion.update', { itemId: 'b', patch: { ms: 800, set: { 'layout.x': 600 } } })).toBe('no error')
    expect(error(old, 'motion.update', { itemId: 'b', patch: { set: { 'layout.x': 500, 'layout.w': 400 } } })).toMatch(/^On click 1, "Change" \(a\) and "Change" \(b\) would both change the size of Rectangle\./)
  })
  it('M1 in a trigger too, and the message names the module when one side is a module item', () => {
    const d = withUses(deckWith({ triggers: [cardTrigger] }), [reveal])
    expect(error(d, 'triggers.addItem', { trigger: 'tr', item: { target: 'detail', clip: 'fade-out', at: 600 } })).toMatch(/would both change the opacity of Rectangle\. The module Reveal sets this\. Change the module's settings, or unlink it\.$/)
  })
  it('M2: a property is animated by the open trigger or by click steps, never both', () => {
    const d = ok(deckWith(), 'motion.add', { click: 1, item: { target: 'card', clip: 'change', set: { 'layout.x': 300 } } })
    expect(error(d, 'triggers.setOpen', { items: [{ target: 'card', clip: 'change', set: { 'layout.x': 900 } }] })).toMatch(/^The position of Rectangle would be animated both when the slide opens \("Change" \(card-change-2\)\) and on click 1 \("Change" \(card-change\)\)\. A property is animated by the slide's opening or by its clicks, not both: keep one\.$/)
    // Different properties are fine.
    expect(error(d, 'triggers.setOpen', { items: [{ target: 'card', clip: 'change', set: { 'props.fill': '#ff0000' } }] })).toBe('no error')
  })
  it('M3: a use is whole: deleting the object of a required slot removes the use and every item it made', () => {
    const d = ok(withUses(deckWith(), [focus()]), 'objects.delete', { ids: ['card'] })
    expect(slideOf(d).uses).toEqual([])
    expect(slideOf(d).beats.flatMap((b) => b.items).filter((i) => i.use !== undefined)).toEqual([])
  })
  it('M6: $others is live: an object added later is dimmed too', () => {
    const d = ok(withUses(deckWith(), [focus()]), 'objects.add', { avoidOverlap: false, objects: [{ type: 'shape', layout: { x: 1500, y: 700, w: 100, h: 100 }, props: {} }] })
    expect(itemsOfUse(slideOf(d), 'u-f').map((i) => i.target)).toHaveLength(5)
  })
  it('M10: hand edits never touch a module item: commands on it are refused, and a recorded edit makes its own item', () => {
    const d = withUses(deckWith(), [focus()])
    const item = itemsOfUse(slideOf(d), 'u-f').find((i) => i.target === 'note')!
    for (const [id, p] of [
      ['motion.update', { itemId: item.id, patch: { ms: 900 } }],
      ['motion.remove', { itemId: item.id }],
      ['motion.move', { itemId: item.id, toClick: 1 }],
      ['clips.separate', { itemId: item.id }]
    ] as const) expect(error(d, id, p), id).toBe("The module Focus sets this. Change the module's settings, or unlink it.")
    // A move of the dimmed object on that click is its own animation (another property)…
    const moved = runCommandAt(d, { slideId: 's', click: 2 }, 'objects.move', { slideId: 's', ids: ['note'], dx: 50, dy: 0 })
    expect(moved.ok && slideOf(moved.deck).beats[1]!.items.filter((i) => i.target === 'note').map((i) => [i.use ?? 'hand', i.set])).toEqual([
      ['u-f', { 'props.opacity': 0.35 }],
      ['hand', { 'layout.x': 750 }]
    ])
    // …a change of the opacity of an object a Focus put in its slot (here brought back from an earlier Focus's dim), on
    // that click, is refused (M1), naming Focus…
    const moving = withUses(deckWith(), [{ ...focus('k1', ['card']), id: 'u-a' }, focus('k2', ['note'])])
    const own = runCommandAt(moving, { slideId: 's', click: 2 }, 'objects.update', { slideId: 's', ids: ['note'], patch: [{ path: 'props.opacity', value: 0.9 }] })
    expect(own.ok ? 'no error' : own.error).toMatch(/would both change the opacity of Rectangle\. The module Focus sets this\. Change the module's settings, or unlink it\.$/)
    // …while on an object Focus only dims as one of the others, the hand change wins and Focus leaves it out.
    const dimmed = runCommandAt(d, { slideId: 's', click: 2 }, 'objects.update', { slideId: 's', ids: ['note'], patch: [{ path: 'props.opacity', value: 0.9 }] })
    if (!dimmed.ok) throw new Error(dimmed.error)
    expect(itemsOfUse(slideOf(dimmed.deck), 'u-f').map((i) => i.target)).toEqual(['card', 'detail', 'late'])
    expect(objectOpacity(stateAt(slideOf(dimmed.deck), 2).find((c) => c.id === 'note')!)).toBe(0.9)
  })
  it('a re-expansion never causes a refusal: unlocking an object whose opacity a hand change already animates on that click leaves it out of $others', () => {
    let d = deckWith({ components: [box('card', 100), box('detail', 400), box('note', 700, { locked: true }), box('late', 1000)] })
    d = ok(d, 'motion.add', { click: 2, item: { target: 'note', clip: 'change', set: { 'props.opacity': 0.6 } } })
    d = withUses(d, [focus()])
    expect(itemsOfUse(slideOf(d), 'u-f').map((i) => i.target)).toEqual(['card', 'detail', 'late'])
    const unlocked = ok(d, 'objects.update', { ids: ['note'], patch: [{ path: 'locked', value: false }] })
    expect(itemsOfUse(slideOf(unlocked), 'u-f').map((i) => i.target)).toEqual(['card', 'detail', 'late'])
    // Without the hand change, unlocking brings it into $others.
    const plain = ok(withUses(deckWith({ components: [box('card', 100), box('detail', 400), box('note', 700, { locked: true }), box('late', 1000)] }), [focus()]), 'objects.update', { ids: ['note'], patch: [{ path: 'locked', value: false }] })
    expect(itemsOfUse(slideOf(plain), 'u-f').map((i) => i.target)).toEqual(['card', 'detail', 'note', 'late'])
  })
  it('M10: an edit while a trigger is shown open makes its own item and never changes a module item', () => {
    const def = { id: 'm-tint', name: 'Tint', category: 'interaction', slots: [{ name: 'clicked', label: 'Clicked', many: false, optional: false }, { name: 'tinted', label: 'Tinted', many: true, optional: false }], knobs: [], start: { kind: 'clicked', slot: 'clicked', mode: 'toggle' }, parts: [{ slot: 'tinted', clip: 'change', set: { 'props.fill': '#ff0000' } }], custom: true }
    const use: ModuleUse = { id: 'u-t', module: 'm-tint', slots: { clicked: ['card'], tinted: ['detail'] }, knobs: {}, at: { trigger: 'tr' } }
    const base = deckWith({ triggers: [cardTrigger] })
    const d = withUses({ ...base, moduleDefs: [ModuleDef.parse(def)] }, [use])
    const made = slideOf(d).triggers![0]!.items
    expect(made.map((i) => [i.target, i.set, i.use])).toEqual([['detail', { 'props.fill': '#ff0000' }, 'u-t']])
    const r = runCommandInTrigger(d, { slideId: 's', click: 0, triggerId: 'tr' }, 'objects.update', { slideId: 's', ids: ['detail'], patch: [{ path: 'layout.x', value: 900 }] })
    if (!r.ok) throw new Error(r.error)
    const items = slideOf(r.deck).triggers![0]!.items
    expect(items.find((i) => i.use === 'u-t')).toEqual(made[0])
    expect(items.filter((i) => i.use === undefined).map((i) => [i.target, i.clip, i.set])).toEqual([['detail', 'change', { 'layout.x': 900 }]])
  })
  it('M10: a hand change on another click of a dimmed object is allowed and plays after the dim', () => {
    const d = withUses(deckWith({ beats: [{ id: 'k1', items: [] }, { id: 'k2', items: [] }, { id: 'k3', items: [] }] }), [focus('k1')])
    const r = runCommandAt(d, { slideId: 's', click: 3 }, 'objects.update', { slideId: 's', ids: ['note'], patch: [{ path: 'props.opacity', value: 0.8 }] })
    if (!r.ok) throw new Error(r.error)
    const at = (s: number) => objectOpacity(stateAt(slideOf(r.deck), s).find((c) => c.id === 'note')!)
    expect([at(0), at(1), at(3)]).toEqual([1, 0.35, 0.8])
  })
})

describe('starts', () => {
  it("S3: a trigger cannot bring in an object that a click brings in, nor bring one in twice", () => {
    expect(error(deckWith(), 'triggers.setClick', { objectId: 'card', mode: 'toggle', items: [{ target: 'late', clip: 'fade-in' }] })).toBe('Rectangle (late) already comes in on a click, so a trigger cannot bring it in too. An object comes in once.')
    expect(error(deckWith(), 'triggers.setClick', { objectId: 'card', mode: 'toggle', items: [{ target: 'note', clip: 'fade-in' }, { target: 'note', clip: 'zoom-in', at: 500 }] })).toMatch(/^Rectangle \(note\) would come in twice in one trigger\./)
  })
  it("Reveal's trigger: its mode cannot be changed by hand; deleting it removes the use; a hand item may join it", () => {
    const d = withUses(deckWith({ triggers: [cardTrigger] }), [reveal])
    expect(error(d, 'triggers.setClick', { objectId: 'card', mode: 'replay' })).toBe("The module Reveal sets this. Change the module's settings, or unlink it.")
    const joined = ok(d, 'triggers.addItem', { trigger: 'tr', item: { target: 'note', clip: 'pulse' } })
    expect(slideOf(joined).triggers![0]!.items.map((i) => [i.target, i.use ?? 'hand'])).toEqual([['detail', 'u-r'], ['note', 'hand']])
    expect(slideOf(ok(d, 'triggers.setClick', { objectId: 'card', mode: null })).uses).toEqual([])
  })
})

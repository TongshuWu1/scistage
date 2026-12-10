import { describe, expect, it } from 'vitest'
import { runCommand } from '@core/commands'
import { staysWords } from '@core/rules'
import { blocksOf, expandUse, itemsOfUse, moduleDef, useMismatches } from '@core/modules'
import { stateAt } from '@core/motion'
import { triggersOf } from '@core/triggers'
import { parseDeck, SCHEMA_VERSION, serializeDeck, type ClipUse, type Deck, type Slide } from '@core/schema'

// Spec A4a, part 4: the modules.* commands, and the rules they carry (M4, M5, M7, M9, S1, S2), named by rule id.

const shape = (id: string, x: number, extra: Record<string, unknown> = {}) => ({ id, type: 'shape', layout: { x, y: 300, w: 200, h: 200 }, props: { fill: '#336699' }, ...extra })
function deckWith(more: Record<string, unknown> = {}, slides = 1): Deck {
  const slide = (n: number) => ({
    id: n === 0 ? 's' : `s${n + 1}`,
    components: [
      { id: `title${n}`, type: 'text', role: 'title', layout: { x: 100, y: 40, w: 1700, h: 120 }, props: { content: [{ type: 'p', runs: [{ text: 'Title' }] }] } },
      shape(`a${n || ''}`, 100),
      shape(`b${n || ''}`, 400),
      shape(`c${n || ''}`, 700),
      shape(`late${n || ''}`, 1600)
    ],
    beats: [
      { id: 'k1', items: [{ id: 'late-in', target: `late${n || ''}`, clip: 'fade-in', at: 0 }] },
      { id: 'k2', items: [] }
    ]
  })
  const r = parseDeck(JSON.stringify({ schemaVersion: SCHEMA_VERSION, title: 'Modules', slides: Array.from({ length: slides }, (_, i) => slide(i)), ...more }))
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const run = (d: Deck, id: string, p: unknown) => {
  const r = runCommand(d, id, p)
  if (!r.ok) throw new Error(r.error)
  return r as { deck: Deck; result: Record<string, unknown> }
}
const refused = (d: Deck, id: string, p: unknown, why: RegExp) => {
  const r = runCommand(d, id, p)
  expect(r.ok, `${id} should be refused`).toBe(false)
  if (!r.ok) expect(r.error).toMatch(why)
}
const slideOf = (d: Deck, i = 0): Slide => d.slides[i]!
const allItems = (s: Slide): ClipUse[] => [...s.beats.flatMap((b) => b.items), ...triggersOf(s).flatMap((t) => t.items)]
/** Spec A4 2.3: every use is whole and equal to its expansion; no item points at a use that is not there. */
function whole(d: Deck): void {
  for (const s of d.slides) {
    expect(useMismatches(s, d)).toEqual([])
    const ids = new Set((s.uses ?? []).map((u) => u.id))
    for (const i of allItems(s)) if (i.use !== undefined) expect(ids.has(i.use), `${i.id} points at ${i.use}`).toBe(true)
    for (const u of s.uses ?? []) expect(itemsOfUse(s, u.id).length, `${u.id} has items`).toBeGreaterThan(0)
  }
}

describe('modules.apply', () => {
  it('writes a step module on the named click and answers with its use and items', () => {
    const r = run(deckWith(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 2 })
    const s = slideOf(r.deck)
    expect(r.result).toEqual({ useId: 'u-focus-1', itemIds: s.beats[1]!.items.map((i) => i.id), click: 2 })
    expect(s.uses).toEqual([{ id: 'u-focus-1', module: 'focus', slots: { this: ['a'] }, knobs: {}, at: { beat: 'k2' } }])
    expect(s.beats[1]!.items).toEqual(expandUse(moduleDef('focus', r.deck)!, s.uses![0]!, s, r.deck))
    whole(r.deck)
  })
  it('click "new" adds a click at the end', () => {
    const r = run(deckWith(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 'new' })
    expect(r.result['click']).toBe(3)
    expect(slideOf(r.deck).beats).toHaveLength(3)
  })
  it('S2: with no click named, a step module lands on the click its object appears on, else asks for one', () => {
    expect(run(deckWith(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['late'] } }).result['click']).toBe(1)
    refused(deckWith(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] } }, /Say on which click Focus plays/)
  })
  it('a clicked module makes the click trigger on its object, with the module\'s mode', () => {
    const r = run(deckWith(), 'modules.apply', { slideId: 's', module: 'reveal', slots: { clicked: ['a'], shows: ['b', 'c'] }, knobs: { effect: 'zoom' } })
    const [t] = triggersOf(slideOf(r.deck))
    expect(t).toMatchObject({ on: { click: 'a' }, mode: 'toggle' })
    expect(t!.items.map((i) => [i.target, i.clip, i.use])).toEqual([['b', 'zoom-in', 'u-reveal-1'], ['c', 'zoom-in', 'u-reveal-1']])
    expect(r.result).toEqual({ useId: 'u-reveal-1', itemIds: t!.items.map((i) => i.id), triggerId: t!.id })
    whole(r.deck)
  })
  it('S1: an object that already does something when clicked is refused, and nothing changes', () => {
    const d = run(deckWith(), 'triggers.setClick', { slideId: 's', objectId: 'a', mode: 'replay' }).deck
    refused(d, 'modules.apply', { slideId: 's', module: 'reveal', slots: { clicked: ['a'], shows: ['b'] } }, /"a" already does something when clicked/)
  })
  it('checks slots and knobs against the module, in plain words', () => {
    const d = deckWith()
    const apply = (p: Record<string, unknown>) => ({ slideId: 's', module: 'reveal', slots: { clicked: ['a'], shows: ['b'] }, ...p })
    refused(d, 'modules.apply', apply({ module: 'sparkle' }), /no module called "sparkle"/)
    refused(d, 'modules.apply', apply({ slots: { clicked: ['a'] } }), /"Shows" needs an object/)
    refused(d, 'modules.apply', apply({ slots: { clicked: ['a', 'c'], shows: ['b'] } }), /"Clicked object" holds one object/)
    refused(d, 'modules.apply', apply({ slots: { clicked: ['a'], shows: ['a'] } }), /"a" is in two slots/)
    refused(d, 'modules.apply', apply({ slots: { clicked: ['a'], shows: ['nope'] } }), /"nope" is not an object of this slide/)
    refused(d, 'modules.apply', apply({ slots: { clicked: ['a'], shows: ['b'], extra: ['c'] } }), /no slot "extra"/)
    refused(d, 'modules.apply', apply({ knobs: { effect: 'sparkle' } }), /Effect is one of "fade", "wipe", "zoom"/)
    refused(d, 'modules.apply', apply({ knobs: { duration: -5 } }), /Duration goes from 0 to 10000/)
    refused(d, 'modules.apply', apply({ knobs: { speed: 2 } }), /no knob "speed"/)
  })
  it('refuses a module that would animate nothing (an Unfocus with no Focus before it)', () => {
    refused(deckWith(), 'modules.apply', { slideId: 's', module: 'unfocus', click: 2 }, /Unfocus would animate nothing here: there is no Focus on an earlier click/)
    const d = run(deckWith(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 1 }).deck
    const r = run(d, 'modules.apply', { slideId: 's', module: 'unfocus', click: 2 })
    expect(slideOf(r.deck).beats[1]!.items.map((i) => i.target).sort()).toEqual(['a', 'b', 'c'])
    whole(r.deck)
  })
})

describe('changing a use', () => {
  const focused = () => run(deckWith(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 2 }).deck
  const opacityOf = (d: Deck, target: string) => slideOf(d).beats[1]!.items.find((i) => i.target === target)!.set!['props.opacity']
  it('modules.setKnobs writes its animations again; null goes back to the default', () => {
    const d = run(focused(), 'modules.setKnobs', { slideId: 's', use: 'u-focus-1', knobs: { dim: 10 } }).deck
    expect(opacityOf(d, 'b')).toBe(0.1)
    whole(d)
    const back = run(d, 'modules.setKnobs', { slideId: 's', use: 'u-focus-1', knobs: { dim: null } }).deck
    expect(opacityOf(back, 'b')).toBe(0.35)
    expect(slideOf(back).uses![0]!.knobs).toEqual({})
    refused(d, 'modules.setKnobs', { slideId: 's', use: 'u-focus-1', knobs: { dim: 300 } }, /goes from 0 to 100/)
    refused(d, 'modules.setKnobs', { slideId: 's', use: 'u-nope', knobs: {} }, /no animation module with the id "u-nope"/)
  })
  it('modules.setSlots moves the focus; a module that starts on a click keeps its clicked object', () => {
    const d = run(focused(), 'modules.setSlots', { slideId: 's', use: 'u-focus-1', slots: { this: ['b', 'c'] } }).deck
    expect(opacityOf(d, 'a')).toBe(0.35)
    expect(opacityOf(d, 'b')).toBe(1)
    whole(d)
    const r = run(deckWith(), 'modules.apply', { slideId: 's', module: 'reveal', slots: { clicked: ['a'], shows: ['b'] } }).deck
    refused(r, 'modules.setSlots', { slideId: 's', use: 'u-reveal-1', slots: { clicked: ['c'] } }, /starts when "a" is clicked/)
    const hides = run(r, 'modules.setSlots', { slideId: 's', use: 'u-reveal-1', slots: { hides: ['c'] } }).deck
    expect(triggersOf(slideOf(hides))[0]!.items.map((i) => [i.target, i.clip])).toEqual([['b', 'fade-in'], ['c', 'fade-out']])
    expect(slideOf(run(hides, 'modules.setSlots', { slideId: 's', use: 'u-reveal-1', slots: { hides: [] } }).deck).uses![0]!.slots).toEqual({ clicked: ['a'], shows: ['b'] })
  })
  it('modules.remove takes its animations away, and a click trigger left with nothing goes too', () => {
    const d = run(focused(), 'modules.remove', { slideId: 's', use: 'u-focus-1' }).deck
    expect(slideOf(d).uses).toEqual([])
    expect(slideOf(d).beats).toHaveLength(2)
    expect(slideOf(d).beats[1]!.items).toEqual([])
    const r = run(deckWith(), 'modules.apply', { slideId: 's', module: 'reveal', slots: { clicked: ['a'], shows: ['b'] } }).deck
    expect(slideOf(run(r, 'modules.remove', { slideId: 's', use: 'u-reveal-1' }).deck).triggers).toBeUndefined()
  })
  it('M7: modules.unlink keeps the animations as plain ones, which then change by hand', () => {
    const d = focused()
    const before = slideOf(d).beats[1]!.items
    const u = run(d, 'modules.unlink', { slideId: 's', use: 'u-focus-1' }).deck
    expect(slideOf(u).uses).toEqual([])
    expect(slideOf(u).beats[1]!.items).toEqual(before.map(({ use: _u, ...plain }) => plain))
    expect(stateAt(slideOf(u), 2)).toEqual(stateAt(slideOf(d), 2))
    refused(d, 'motion.remove', { slideId: 's', itemId: before[0]!.id }, /^The module Focus sets this\./)
    run(u, 'motion.remove', { slideId: 's', itemId: before[0]!.id })
  })
  it('Appears and Leaves refuse an entrance or exit a module makes, in the module\'s words, and add no click', () => {
    // A module without knobs, made from the hand Fade in of "late" on click 1: only Unlink leads out.
    const made = run(deckWith(), 'modules.fromItems', { slideId: 's', itemIds: ['late-in'] }).deck
    const plain = /^The module New module sets this\. Unlink it to change this animation by hand\.$/
    refused(made, 'motion.appearOn', { slideId: 's', ids: ['late'], click: 2 }, plain)
    refused(made, 'motion.appearOn', { slideId: 's', ids: ['a', 'late'], click: 5 }, plain)
    // Reveal has knobs: its own words say so. It brings b in and takes c out when a is clicked.
    const rev = run(deckWith(), 'modules.apply', { slideId: 's', module: 'reveal', slots: { clicked: ['a'], shows: ['b'], hides: ['c'] } }).deck
    const knobs = /^The module Reveal sets this\. Change the module's settings, or unlink it\.$/
    refused(rev, 'motion.appearOn', { slideId: 's', ids: ['b'], click: 3 }, knobs)
    refused(rev, 'motion.leaveOn', { slideId: 's', ids: ['c'], click: 2 }, knobs)
    // A hand object still changes, and a hand Leaves on an object a module brings in is fine.
    expect(slideOf(run(made, 'motion.appearOn', { slideId: 's', ids: ['a'], click: 2 }).deck).beats[1]!.items.map((i) => i.target)).toEqual(['a'])
    run(made, 'motion.leaveOn', { slideId: 's', ids: ['late'], click: 2 })
  })
  it('a change to a mixed selection says which module kept its animations', () => {
    expect(staysWords('Removed', 2, ['Focus'])).toBe('Removed 2 animations. 1 stays: the module Focus sets it.')
    expect(staysWords('Moved', 1, ['Focus', 'Focus'])).toBe('Moved 1 animation. 2 stay: the module Focus sets them.')
    expect(staysWords('Moved', 3, ['Focus', 'Reveal'])).toBe('Moved 3 animations. 2 stay: the modules Focus, Reveal set them.')
    expect(staysWords('Moved', 2, [])).toBe('Moved 2 animations.')
  })
  it('duplicating a slide gives the copy its own uses, on the copied objects', () => {
    const d = run(focused(), 'slides.duplicate', { slideId: 's' }).deck
    const copy = slideOf(d, 1)
    const a = copy.components[1]!.id
    expect(copy.uses![0]!.slots).toEqual({ this: [a] })
    expect(copy.beats[1]!.items.map((i) => i.target)).toEqual(copy.components.slice(1, 5).map((c) => c.id))
    whole(d)
  })
})

describe('modules of the presentation\'s own', () => {
  const pulseAll = { name: 'Pulse all', category: 'attention', slots: [{ name: 'these', label: 'These', many: true, optional: false }], knobs: [{ name: 'count', label: 'Count', type: 'number', default: 1, min: 1, max: 3 }, { name: 'how', label: 'How', type: 'choice', default: 'pulse', choices: [{ value: 'pulse', label: 'Pulse' }, { value: 'shake', label: 'Shake' }] }], start: { kind: 'step' }, parts: [{ slot: 'these', clip: 'pulse', params: { count: { $knob: 'count' } }, stagger: 100, when: { knob: 'how', is: 'pulse' } }, { slot: 'these', clip: 'shake', when: { knob: 'how', is: 'shake' } }] }
  it('modules.define makes one, with an id from its name; it is then used like a built-in', () => {
    const d = run(deckWith(), 'modules.define', { def: pulseAll })
    expect(d.result).toEqual({ moduleId: 'm-pulse-all' })
    expect(d.deck.moduleDefs![0]).toMatchObject({ id: 'm-pulse-all', custom: true, description: '' })
    const r = run(d.deck, 'modules.apply', { slideId: 's', module: 'm-pulse-all', slots: { these: ['a', 'b'] }, knobs: { count: 2 }, click: 2 })
    expect(slideOf(r.deck).beats[1]!.items.map((i) => [i.target, i.at, i.params])).toEqual([['a', 0, { count: 2 }], ['b', 100, { count: 2 }]])
    expect(blocksOf(r.deck).modules.map((m) => (m as { id: string }).id)).toEqual(['reveal', 'focus', 'unfocus', 'm-pulse-all'])
  })
  it('refuses a module that does not hold together', () => {
    const d = deckWith()
    refused(d, 'modules.define', { def: { ...pulseAll, parts: [{ slot: 'those', clip: 'pulse' }] } }, /Part 1 names the slot "those"/)
    refused(d, 'modules.define', { def: { ...pulseAll, parts: [{ slot: 'these', clip: 'sparkle' }] } }, /"sparkle", which is not a clip/)
    refused(d, 'modules.define', { def: { ...pulseAll, parts: [{ slot: 'these', clip: 'pulse', ms: { $knob: 'speed' } }] } }, /the knob "speed", which the module does not have/)
    refused(d, 'modules.define', { def: { ...pulseAll, parts: [{ slot: 'these', clip: 'pulse', when: { knob: 'how', is: 'spin' } }] } }, /not one of its choices/)
    refused(d, 'modules.define', { def: { ...pulseAll, parts: [{ slot: 'these', clip: 'pulse', set: { 'layout.x': 1 } }] } }, /only a change clip takes/)
    refused(d, 'modules.define', { def: { ...pulseAll, start: { kind: 'clicked', slot: 'these', mode: 'toggle' } } }, /holds exactly one object/)
    refused(d, 'modules.define', { def: { ...pulseAll, name: 'reveal' } }, /already called "reveal"/)
    refused(d, 'modules.define', { def: { ...pulseAll, category: 'sparkles' } }, /category/)
  })
  it('M9: a built-in module cannot be changed or deleted; modules.copyDef makes an own copy', () => {
    const d = deckWith()
    refused(d, 'modules.updateDef', { id: 'reveal', patch: { name: 'Mine' } }, /Reveal is built in and cannot be changed. Make your own copy first: modules.copyDef \{ module: "reveal" \}/)
    refused(d, 'modules.deleteDef', { id: 'focus' }, /Focus is built in/)
    const c = run(d, 'modules.copyDef', { module: 'reveal' })
    expect(c.result).toEqual({ moduleId: 'm-reveal-2' })
    expect(c.deck.moduleDefs![0]).toMatchObject({ id: 'm-reveal-2', name: 'Reveal 2', from: 'reveal', custom: true, start: { kind: 'clicked', slot: 'clicked', mode: 'toggle' } })
    expect(run(c.deck, 'modules.copyDef', { module: 'reveal' }).deck.moduleDefs![1]).toMatchObject({ id: 'm-reveal-3', name: 'Reveal 3' })
  })
  it('M7: modules.copyDef with a use points that use at the copy, and its animations stay as they were', () => {
    const d = run(deckWith(), 'modules.apply', { slideId: 's', module: 'reveal', slots: { clicked: ['a'], shows: ['b'] } }).deck
    const c = run(d, 'modules.copyDef', { slideId: 's', use: 'u-reveal-1' }).deck
    expect(slideOf(c).uses![0]!.module).toBe('m-reveal-2')
    expect(allItems(slideOf(c))).toEqual(allItems(slideOf(d)))
    whole(c)
  })
  it('M4: changing a module writes every use again, on every slide, and lists those slides; a knob value that no longer fits gives the default', () => {
    let d = run(deckWith({}, 2), 'modules.define', { def: pulseAll }).deck
    d = run(d, 'modules.apply', { slideId: 's', module: 'm-pulse-all', slots: { these: ['a', 'b'] }, knobs: { count: 3 }, click: 2 }).deck
    d = run(d, 'modules.apply', { slideId: 's2', module: 'm-pulse-all', slots: { these: ['c1'] }, click: 2 }).deck
    const r = run(d, 'modules.updateDef', { id: 'm-pulse-all', patch: { parts: [{ slot: 'these', clip: 'pulse', ms: 900, params: { count: { $knob: 'count' } } }] } })
    expect(r.result).toEqual({ slideIds: ['s', 's2'] })
    expect(r.deck.slides.map((s) => s.beats[1]!.items.map((i) => [i.target, i.ms, i.at]))).toEqual([[['a', 900, 0], ['b', 900, 0]], [['c1', 900, 0]]])
    whole(r.deck)
    // count 3 is out of the new range: that use plays with the default.
    const narrower = run(r.deck, 'modules.updateDef', { id: 'm-pulse-all', patch: { knobs: [{ name: 'count', label: 'Count', type: 'number', default: 1, min: 1, max: 2 }] } }).deck
    expect(slideOf(narrower).beats[1]!.items[0]!.params).toEqual({ count: 1 })
    expect(slideOf(narrower).uses![0]!.knobs).toEqual({ count: 3 })
    // A slot the uses never filled does not end them.
    const more = run(r.deck, 'modules.updateDef', { id: 'm-pulse-all', patch: { slots: [...pulseAll.slots, { name: 'also', label: 'Also', many: true, optional: false }] } }).deck
    expect(more.slides.map((s) => s.uses!.length)).toEqual([1, 1])
    whole(more)
    refused(r.deck, 'modules.updateDef', { id: 'm-pulse-all', patch: { start: { kind: 'open', loop: false } } }, /used twice, so how it starts cannot change/)
    refused(r.deck, 'modules.updateDef', { id: 'm-pulse-all', patch: { id: 'm-other' } }, /A module's id cannot be changed/)
  })
  it('M5: a module that is used is not deleted, unless its uses are unlinked', () => {
    let d = run(deckWith({}, 2), 'modules.define', { def: pulseAll }).deck
    d = run(d, 'modules.apply', { slideId: 's2', module: 'm-pulse-all', slots: { these: ['c1'] }, click: 2 }).deck
    refused(d, 'modules.deleteDef', { id: 'm-pulse-all' }, /"Pulse all" is used once \(slide 2\)\. Delete it with unlink: true/)
    const r = run(d, 'modules.deleteDef', { id: 'm-pulse-all', unlink: true })
    expect(r.result).toEqual({ unlinked: 1 })
    expect(r.deck.moduleDefs).toEqual([])
    expect(slideOf(r.deck, 1).uses).toEqual([])
    expect(slideOf(r.deck, 1).beats[1]!.items.map((i) => [i.target, i.clip, i.use])).toEqual([['c1', 'pulse', undefined]])
    expect(run(run(deckWith(), 'modules.define', { def: pulseAll }).deck, 'modules.deleteDef', { id: 'm-pulse-all' }).deck.moduleDefs).toEqual([])
  })
})

describe('get_blocks', () => {
  it('lists every effect but the importer\'s own, and every module, each with an example that runs', () => {
    const d = deckWith()
    const b = blocksOf(d) as { effects: { id: string; example: { id: string; params: Record<string, unknown> } }[]; modules: { id: string; example: { id: string; params: Record<string, unknown> } }[] }
    expect(b.effects.map((e) => e.id)).toEqual(expect.arrayContaining(['fade-in', 'change', 'rise-in', 'pop-in']))
    expect(b.effects.some((e) => e.id === 'classes')).toBe(false)
    // Each example, with the placeholders filled in, works (an Unfocus after a Focus).
    let deck = d
    const ids = ['a', 'b', 'c']
    for (const block of [...b.effects.filter((e) => ['fade-in', 'pulse', 'change'].includes(e.id)), ...b.modules]) {
      const fill = (v: unknown): unknown => {
        if (typeof v === 'string') return v === '<slide id>' ? 's' : v.startsWith('<') ? ids[['<object id>', '<clicked object id>', '<shows object id>', '<this object id>'].indexOf(v) % 3] ?? 'a' : v
        if (Array.isArray(v)) return v.map(fill)
        if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)]))
        return v
      }
      const params = fill(block.example.params) as Record<string, unknown>
      if (block.id === 'reveal') params['slots'] = { clicked: ['c'], shows: ['b'] }
      if (block.id === 'fade-in' || block.id === 'change' || block.id === 'pulse') (params['item'] as Record<string, unknown>)['target'] = block.id === 'fade-in' ? 'c' : 'late'
      if (block.example.id === 'motion.add') params['click'] = 'new'
      const r = runCommand(deck, block.example.id, params)
      expect(r.ok ? null : r.error, block.id).toBeNull()
      if (r.ok) deck = r.deck
    }
    whole(deck)
  })
})

describe('a use stays whole through any edit (spec A4 2.3, property test)', () => {
  /** A small seeded random: the same run every time. */
  function rng(seed: number): () => number {
    let s = seed
    return () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648)
  }
  it('random applies, knob changes, deletes, locks, adds and click removals, then undo all and redo all', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const r = rng(seed)
      const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)]!
      const history: Deck[] = [deckWith()]
      let d = history[0]!
      for (let step = 0; step < 30; step++) {
        const s = slideOf(d)
        const objects = s.components.filter((c) => !c.id.startsWith("title")).map((c) => c.id)
        const uses = s.uses ?? []
        const choices: [string, unknown][] = [
          ['modules.apply', { slideId: 's', module: 'focus', slots: { this: [pick(objects)] }, knobs: { dim: Math.round(r() * 100) }, click: pick([1, 2, 'new']) }],
          ['modules.apply', { slideId: 's', module: 'unfocus', click: pick([1, 2, 3]) }],
          ['modules.apply', { slideId: 's', module: 'reveal', slots: { clicked: [pick(objects)], shows: [pick(objects)] }, knobs: { effect: pick(['fade', 'wipe', 'zoom']) } }],
          ['objects.delete', { slideId: 's', ids: [pick(objects)] }],
          ['objects.update', { slideId: 's', ids: [pick(objects)], patch: [{ path: 'locked', value: r() < 0.5 }] }],
          ['objects.update', { slideId: 's', ids: [pick(objects)], patch: [{ path: 'props.opacity', value: Math.round(r() * 10) / 10 }] }],
          ['objects.add', { slideId: 's', objects: [{ type: 'shape', layout: { x: Math.round(r() * 1500), y: 600, w: 100, h: 100 }, props: {} }] }],
          ['beats.remove', { slideId: 's', click: pick([1, 2]) }]
        ]
        if (uses.length > 0) {
          const u = pick(uses)
          choices.push(['modules.setKnobs', { slideId: 's', use: u.id, knobs: u.module === 'focus' ? { dim: Math.round(r() * 100) } : u.module === 'reveal' ? { effect: pick(['fade', 'wipe', 'zoom']) } : { duration: 300 } }])
          choices.push(['modules.remove', { slideId: 's', use: u.id }])
          choices.push(['modules.unlink', { slideId: 's', use: u.id }])
        }
        const [id, params] = pick(choices)
        const out = runCommand(d, id, params)
        if (!out.ok) continue
        d = out.deck
        whole(d)
        // Saved and opened again, every click looks the same.
        const back = parseDeck(serializeDeck(d))
        if (!back.ok) throw new Error(back.error)
        for (let k = 0; k <= slideOf(d).beats.length; k++) expect(stateAt(slideOf(back.deck), k)).toEqual(stateAt(slideOf(d), k))
        history.push(d)
      }
      expect(history.length, `seed ${seed} did something`).toBeGreaterThan(5)
      // Undo all, then redo all: the editor's history holds whole decks, so every one of them must be whole.
      for (const h of [...history].reverse()) whole(h)
      for (const h of history) whole(h)
    }
  })
})

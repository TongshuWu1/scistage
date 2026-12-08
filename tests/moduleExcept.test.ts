import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runCommand } from '@core/commands'
import { BUILTIN_MODULES, blocksOf, expandUse, knobShown, moduleDef, moduleDefProblem, othersOf, settleUses, useMismatches } from '@core/modules'
import { EXCEPT_FORMAT, ModuleDef, ModuleUse, parseDeck, SCHEMA_VERSION, serializeDeck, type Deck, type Slide } from '@core/schema'

// Spec A4b, format 12: a use's `except` list (objects ticked out of $others) and a knob's `shownWhen`.

const format10 = readFileSync(join(__dirname, 'fixtures', 'format10.scistage'), 'utf8')
const shape = (id: string, x: number) => ({ id, type: 'shape', layout: { x, y: 300, w: 200, h: 200 }, props: { fill: '#336699' } })
function deckWith(): Deck {
  const r = parseDeck(
    JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      title: 'Except',
      slides: [{ id: 's', components: [shape('a', 100), shape('b', 400), shape('c', 700), shape('d', 1000)], beats: [{ id: 'k1', items: [] }] }]
    })
  )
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
const slideOf = (d: Deck): Slide => d.slides[0]!
const dimmed = (s: Slide): string[] => s.beats[0]!.items.filter((i) => i.id.startsWith('u-focus-1-1-')).map((i) => i.target)

describe('format 12', () => {
  it('is the current format', () => {
    expect(SCHEMA_VERSION).toBe(EXCEPT_FORMAT)
  })
  it('a format 11 deck opens unchanged, and saved again only its number differs', () => {
    const raw = { ...JSON.parse(format10), schemaVersion: 11 }
    const r = parseDeck(JSON.stringify(raw))
    if (!r.ok) throw new Error(r.error)
    expect(JSON.parse(serializeDeck(r.deck))).toEqual({ ...raw, schemaVersion: 12 })
  })
  it('a use keeps its except list and a module its knob shownWhen through a save', () => {
    const d = run(deckWith(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 1, except: ['c'] }).deck
    const def: ModuleDef = {
      id: 'm-swipe',
      name: 'Swipe',
      description: '',
      category: 'enter',
      slots: [{ name: 'x', label: 'X', many: true, optional: false }],
      knobs: [
        { name: 'how', label: 'How', type: 'choice', default: 'fade', choices: [{ value: 'fade', label: 'Fade' }, { value: 'wipe', label: 'Wipe' }] },
        { name: 'dir', label: 'Direction', type: 'choice', default: 'left', choices: [{ value: 'left', label: 'Left' }], shownWhen: { knob: 'how', is: 'wipe' } }
      ],
      start: { kind: 'step' },
      parts: [{ slot: 'x', clip: 'fade-in', at: 0 }],
      custom: true
    }
    const deck = { ...d, moduleDefs: [def] }
    const back = parseDeck(serializeDeck(deck))
    if (!back.ok) throw new Error(back.error)
    expect(back.deck).toEqual(deck)
    expect(slideOf(back.deck).uses![0]!.except).toEqual(['c'])
  })
  it('refuses a malformed except list', () => {
    const use = { id: 'u-focus-1', module: 'focus', slots: { this: ['a'] }, at: { beat: 'k1' } }
    expect(ModuleUse.safeParse({ ...use, except: ['b'] }).success).toBe(true)
    expect(ModuleUse.safeParse({ ...use, except: [''] }).success).toBe(false)
    expect(ModuleUse.safeParse({ ...use, except: 'b' }).success).toBe(false)
  })
})

describe('except: objects ticked out of $others', () => {
  it('Focus does not dim an object on the list, and dims the rest', () => {
    const plain = run(deckWith(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 1 }).deck
    expect(dimmed(slideOf(plain))).toEqual(['b', 'c', 'd'])
    const d = run(deckWith(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 1, except: ['c', 'c'] }).deck
    const s = slideOf(d)
    expect(s.uses![0]!.except).toEqual(['c'])
    expect(dimmed(s)).toEqual(['b', 'd'])
    expect(othersOf(s, s.uses![0]!, d)).toEqual(['b', 'd'])
    expect(s.beats[0]!.items).toEqual(expandUse(moduleDef('focus', d)!, s.uses![0]!, s, d))
  })
  it('apply refuses an except object that is not on the slide or is in a slot', () => {
    refused(deckWith(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 1, except: ['zz'] }, /"zz" is not an object of this slide/)
    refused(deckWith(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 1, except: ['a'] }, /"a" is in a slot of this use/)
  })
  it('setSlots replaces the list, [] removes it, and an object put into a slot leaves it', () => {
    let d = run(deckWith(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 1 }).deck
    d = run(d, 'modules.setSlots', { slideId: 's', use: 'u-focus-1', except: ['b', 'd'] }).deck
    expect(slideOf(d).uses![0]!.except).toEqual(['b', 'd'])
    expect(dimmed(slideOf(d))).toEqual(['c'])
    d = run(d, 'modules.setSlots', { slideId: 's', use: 'u-focus-1', slots: { this: ['a', 'b'] } }).deck
    expect(slideOf(d).uses![0]!.except).toEqual(['d'])
    expect(dimmed(slideOf(d))).toEqual(['c'])
    d = run(d, 'modules.setSlots', { slideId: 's', use: 'u-focus-1', except: [] }).deck
    expect('except' in slideOf(d).uses![0]!).toBe(false)
    expect(dimmed(slideOf(d))).toEqual(['c', 'd'])
    expect(useMismatches(slideOf(d), d)).toEqual([])
  })
  it('a deleted object leaves the list; the list goes when it is empty', () => {
    let d = run(deckWith(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 1, except: ['c', 'd'] }).deck
    d = run(d, 'objects.delete', { slideId: 's', ids: ['c'] }).deck
    expect(slideOf(d).uses![0]!.except).toEqual(['d'])
    d = run(d, 'objects.delete', { slideId: 's', ids: ['d'] }).deck
    expect('except' in slideOf(d).uses![0]!).toBe(false)
    expect(dimmed(slideOf(d))).toEqual(['b'])
    // settleUses on a settled slide changes nothing.
    expect(settleUses(slideOf(d), d)).toBe(slideOf(d))
  })
})

describe('knob shownWhen', () => {
  const reveal = BUILTIN_MODULES.find((m) => m.id === 'reveal')!
  const direction = reveal.knobs.find((k) => k.name === 'direction')!
  it("Reveal's Direction applies only to a Wipe", () => {
    expect(direction.shownWhen).toEqual({ knob: 'effect', is: 'wipe' })
    expect(knobShown(reveal, { knobs: {} }, direction)).toBe(false) // the default effect is fade
    expect(knobShown(reveal, { knobs: { effect: 'wipe' } }, direction)).toBe(true)
    expect(knobShown(reveal, { knobs: { effect: 'zoom' } }, direction)).toBe(false)
    expect(knobShown(reveal, { knobs: {} }, reveal.knobs.find((k) => k.name === 'duration')!)).toBe(true)
  })
  it('get_blocks tells Claude about it', () => {
    const m = blocksOf({ clips: [], moduleDefs: [] }).modules.find((x) => (x as { id: string }).id === 'reveal') as { knobs: { name: string; shownWhen?: unknown }[] }
    expect(m.knobs.find((k) => k.name === 'direction')!.shownWhen).toEqual({ knob: 'effect', is: 'wipe' })
  })
  it('a module of the deck\'s own must name a choice knob and one of its values', () => {
    const lib = deckWith()
    const def = (shownWhen: { knob: string; is: string }): ModuleDef =>
      ModuleDef.parse({
        id: 'm-k',
        name: 'K',
        category: 'enter',
        slots: [{ name: 'x', label: 'X', many: true, optional: false }],
        knobs: [
          { name: 'how', label: 'How', type: 'choice', default: 'fade', choices: [{ value: 'fade', label: 'Fade' }, { value: 'wipe', label: 'Wipe' }] },
          { name: 'ms', label: 'Duration', type: 'number', default: 300 },
          { name: 'dir', label: 'Direction', type: 'choice', default: 'left', choices: [{ value: 'left', label: 'Left' }], shownWhen }
        ],
        start: { kind: 'step' },
        parts: [{ slot: 'x', clip: 'fade-in', at: 0 }],
        custom: true
      })
    expect(moduleDefProblem(def({ knob: 'how', is: 'wipe' }), lib)).toBeNull()
    expect(moduleDefProblem(def({ knob: 'dir', is: 'left' }), lib)).toMatch(/cannot depend on itself/)
    expect(moduleDefProblem(def({ knob: 'ms', is: '300' }), lib)).toMatch(/not a choice knob/)
    expect(moduleDefProblem(def({ knob: 'nope', is: 'x' }), lib)).toMatch(/not a choice knob/)
    expect(moduleDefProblem(def({ knob: 'how', is: 'spin' }), lib)).toMatch(/not one of its choices/)
    // modules.define refuses it the same way.
    refused(lib, 'modules.define', { def: def({ knob: 'how', is: 'spin' }) }, /not one of its choices/)
  })
})

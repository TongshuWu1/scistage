import { describe, expect, it } from 'vitest'
import { runCommand } from '@core/commands'
import { expandUse, itemsOfUse, moduleDef, removedUses, useMismatches } from '@core/modules'
import { parseDeck, SCHEMA_VERSION, type Deck, type Slide } from '@core/schema'

// Spec A4b part 3: modules.move (a use to another click, checked there), and the uses a command took away.

const shape = (id: string, x: number) => ({ id, name: id.toUpperCase(), type: 'shape', layout: { x, y: 300, w: 200, h: 200 }, props: { fill: '#336699' } })
function deckWith(beats: unknown[] = [{ id: 'k1', items: [] }, { id: 'k2', items: [] }, { id: 'k3', items: [] }]): Deck {
  const r = parseDeck(JSON.stringify({ schemaVersion: SCHEMA_VERSION, title: 'Move', slides: [{ id: 's', components: [shape('a', 100), shape('b', 400), shape('c', 700), shape('card', 1000)], beats }] }))
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const run = (d: Deck, id: string, p: unknown) => {
  const r = runCommand(d, id, p)
  if (!r.ok) throw new Error(r.error)
  return r as { deck: Deck; result: Record<string, unknown>; removedUses?: unknown[] }
}
const refused = (d: Deck, id: string, p: unknown, why: RegExp) => {
  const r = runCommand(d, id, p)
  expect(r.ok, `${id} should be refused`).toBe(false)
  if (!r.ok) expect(r.error).toMatch(why)
}
const slideOf = (d: Deck): Slide => d.slides[0]!
const clickOfItems = (s: Slide, useId: string): number[] => s.beats.map((b, i) => (b.items.some((x) => x.use === useId) ? i + 1 : 0)).filter((n) => n > 0)

describe('modules.move', () => {
  it('moves a Focus with all its animations to another click, written again there', () => {
    let d = run(deckWith(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 1 }).deck
    const r = run(d, 'modules.move', { slideId: 's', use: 'u-focus-1', toClick: 3 })
    d = r.deck
    const s = slideOf(d)
    expect(r.result).toEqual({ click: 3 })
    expect(s.uses![0]!.at).toEqual({ beat: 'k3' })
    expect(clickOfItems(s, 'u-focus-1')).toEqual([3])
    expect(itemsOfUse(s, 'u-focus-1')).toEqual(expandUse(moduleDef('focus', d)!, s.uses![0]!, s, d))
    expect(useMismatches(s, d)).toEqual([])
  })
  it('"new" adds a click after the last', () => {
    const d = run(deckWith(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 1 }).deck
    const r = run(d, 'modules.move', { slideId: 's', use: 'u-focus-1', toClick: 'new' })
    expect(slideOf(r.deck).beats.length).toBe(4)
    expect(clickOfItems(slideOf(r.deck), 'u-focus-1')).toEqual([4])
  })
  it('to its own click changes nothing', () => {
    const d = run(deckWith(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 2 }).deck
    expect(run(d, 'modules.move', { slideId: 's', use: 'u-focus-1', toClick: 2 }).deck).toBe(d)
  })
  it('$others is judged on the new click: an object that comes in on that click is not dimmed there', () => {
    const beats = [{ id: 'k1', items: [] }, { id: 'k2', items: [{ id: 'cin', target: 'c', clip: 'fade-in', at: 0 }] }]
    let d = run(deckWith(beats), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 'new' }).deck
    const dimmed = (x: Deck) => itemsOfUse(slideOf(x), 'u-focus-1').filter((i) => i.id.startsWith('u-focus-1-1-')).map((i) => i.target)
    expect(dimmed(d)).toEqual(['b', 'c', 'card'])
    d = run(d, 'modules.move', { slideId: 's', use: 'u-focus-1', toClick: 2 }).deck
    expect(dimmed(d)).toEqual(['b', 'card'])
  })
  it('M1 on the target: a hand animation there on the same property of a slot object refuses the move, naming both', () => {
    // A Focus on b (click 1) dims a; a second Focus on a brings a back. On click 2 a hand change also sets a's opacity.
    const beats = [{ id: 'k1', items: [] }, { id: 'k2', items: [{ id: 'hand', target: 'a', clip: 'change', set: { 'props.opacity': 0.5 } }] }, { id: 'k3', items: [] }]
    let d = run(deckWith(beats), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['b'] }, click: 1 }).deck
    d = run(d, 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 3 }).deck
    refused(d, 'modules.move', { slideId: 's', use: 'u-focus-2', toClick: 2 }, /On click 2, .* and .* would both change the opacity of "A"/)
  })
  it('a hand animation on an object of $others there leaves that object out (a re-expansion never refuses)', () => {
    const beats = [{ id: 'k1', items: [] }, { id: 'k2', items: [{ id: 'hand', target: 'b', clip: 'change', set: { 'props.opacity': 0.5 } }] }]
    let d = run(deckWith(beats), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 1 }).deck
    d = run(d, 'modules.move', { slideId: 's', use: 'u-focus-1', toClick: 2 }).deck
    expect(itemsOfUse(slideOf(d), 'u-focus-1').map((i) => i.target)).toEqual(['a', 'c', 'card'])
  })
  it('refuses a module that plays when clicked, and a move that would end another use', () => {
    let d = run(deckWith(), 'modules.apply', { slideId: 's', module: 'reveal', slots: { clicked: ['card'], shows: ['c'] } }).deck
    refused(d, 'modules.move', { slideId: 's', use: 'u-reveal-1', toClick: 1 }, /when its object is clicked, not on a click/)
    d = run(deckWith(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 1 }).deck
    d = run(d, 'modules.apply', { slideId: 's', module: 'unfocus', click: 2 }).deck
    // The Focus after its Unfocus would leave the Unfocus with nothing to set back.
    refused(d, 'modules.move', { slideId: 's', use: 'u-focus-1', toClick: 3 }, /would leave Unfocus \(u-unfocus-1\) with nothing to animate/)
    // An Unfocus before any Focus animates nothing.
    refused(d, 'modules.move', { slideId: 's', use: 'u-unfocus-1', toClick: 1 }, /Unfocus would animate nothing on click 1: there is no Focus/)
    refused(d, 'modules.move', { slideId: 's', use: 'u-nope', toClick: 1 }, /no animation module with the id "u-nope"/)
  })
  it('is one undo step: the deck before is untouched', () => {
    const d = run(deckWith(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 1 }).deck
    const json = JSON.stringify(d)
    run(d, 'modules.move', { slideId: 's', use: 'u-focus-1', toClick: 2 })
    expect(JSON.stringify(d)).toBe(json)
  })
})

describe('the uses a command took away (M3 notice)', () => {
  it('deleting the last object of a required slot names the use and where it was', () => {
    const d = run(deckWith(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 2 }).deck
    const r = run(d, 'objects.delete', { slideId: 's', ids: ['a'] })
    expect(r.removedUses).toEqual([{ slideId: 's', useId: 'u-focus-1', module: 'focus', name: 'Focus', where: 'on click 2' }])
  })
  it('a Reveal is named by its object; removing a Focus also names the Unfocus that went with it', () => {
    let d = run(deckWith(), 'modules.apply', { slideId: 's', module: 'reveal', slots: { clicked: ['card'], shows: ['c'] } }).deck
    expect(run(d, 'objects.delete', { slideId: 's', ids: ['c'] }).removedUses).toEqual([{ slideId: 's', useId: 'u-reveal-1', module: 'reveal', name: 'Reveal', where: 'when CARD is clicked' }])
    d = run(deckWith(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 1 }).deck
    d = run(d, 'modules.apply', { slideId: 's', module: 'unfocus', click: 2 }).deck
    const r = run(d, 'modules.remove', { slideId: 's', use: 'u-focus-1' })
    expect(r.removedUses?.map((u) => (u as { useId: string }).useId)).toEqual(['u-focus-1', 'u-unfocus-1'])
  })
  it('a command that removes no use reports nothing', () => {
    const d = run(deckWith(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 2 }).deck
    expect('removedUses' in run(d, 'objects.delete', { slideId: 's', ids: ['b'] })).toBe(false)
    expect(removedUses(d, d)).toEqual([])
  })
  it('deleting the slide reports its uses', () => {
    const base = deckWith()
    const two = { ...base, slides: [...base.slides, { ...base.slides[0]!, id: 's2', components: base.slides[0]!.components.map((c) => ({ ...c, id: `${c.id}2` })), beats: [{ id: 'q1', items: [] }] }] }
    const d = run(two, 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 1 }).deck
    const r = run(d, 'slides.delete', { slideId: 's' })
    expect(r.removedUses?.map((u) => (u as { useId: string }).useId)).toEqual(['u-focus-1'])
  })
})

describe('except and groups (design note, Dec 8)', () => {
  it('grouping an object on the except list drops it from the list: the new group counts among the others and dims', () => {
    let d = run(deckWith(), 'modules.apply', { slideId: 's', module: 'focus', slots: { this: ['a'] }, click: 1, except: ['b'] }).deck
    const r = run(d, 'objects.group', { slideId: 's', ids: ['b', 'c'] })
    d = r.deck
    const s = slideOf(d)
    const group = s.components.find((x) => x.type === 'group')!
    expect(s.uses![0]!.except).toBeUndefined()
    expect(itemsOfUse(s, 'u-focus-1').filter((i) => i.id.startsWith('u-focus-1-1-')).map((i) => i.target)).toContain(group.id)
  })
})

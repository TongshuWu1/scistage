import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { describeCommands, runCommand, runCommandAt } from '@core/commands'
import { ANIMATABLE, editTarget, stateAt } from '@core/motion'
import { parseDeck, SCHEMA_VERSION, type Component, type Deck } from '@core/schema'
import guide from '../src/mcp/guide.md?raw'
import { oldDataStillWorks } from './oldData'

// A change animates only the paths the editor records on a click (animatablePaths in motion.ts). Any other path in
// "set" used to be taken: "style.opacity" did nothing, "props.fontSize" jumped, "props.nonsense" was written into the
// object. Commands now refuse such a path when they add or change it; a saved item that has one still opens and plays.

const box = (id: string, x: number) => ({ id, type: 'shape', layout: { x, y: 300, w: 200, h: 200 }, props: { fill: '#336699' } })
const text = { id: 'label', type: 'text', layout: { x: 900, y: 300, w: 400, h: 100 }, props: { content: [{ runs: [{ text: 'Hi' }] }], fontSize: 32 } }
function deckWith(items: unknown[] = []): Deck {
  const r = parseDeck(JSON.stringify({ schemaVersion: SCHEMA_VERSION, title: 'Paths', slides: [{ id: 's', components: [box('card', 100), box('other', 400), text], beats: [{ id: 'k1', items }, { id: 'k2', items: [] }] }] }))
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const run = (d: Deck, id: string, p: Record<string, unknown>) => runCommand(d, id, { slideId: 's', ...p })
const ok = (d: Deck, id: string, p: Record<string, unknown>): Deck => {
  const r = run(d, id, p)
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const error = (d: Deck, id: string, p: Record<string, unknown>): string => {
  const r = run(d, id, p)
  return r.ok ? 'no error' : r.error
}
const change = (target: string, set: Record<string, unknown>) => ({ target, clip: 'change', set })
const LEGAL = ANIMATABLE.map((p) => `"${p}"`).join(', ')
/** What a change can animate on a shape: every path but a line's end points. */
const ON_SHAPE = ANIMATABLE.filter((p) => p !== 'props.points').map((p) => `"${p}"`).join(', ')

describe('a change sets only paths it can animate', () => {
  it('"style.opacity" (not a path of any object) is refused, naming the paths a change takes', () => {
    expect(error(deckWith(), 'motion.add', { click: 1, item: change('card', { 'style.opacity': 0.3 }) })).toBe(`A change cannot animate "style.opacity" of "card": it animates only ${ON_SHAPE}. To set "style.opacity" on every click, use objects.update.`)
  })
  it('"props.fontSize" (a real property that would jump, not animate) is refused', () => {
    expect(error(deckWith(), 'motion.add', { click: 1, item: change('label', { 'props.fontSize': 60 }) })).toMatch(/^A change cannot animate "props\.fontSize" of "label": it animates only "layout\.x"/)
  })
  it('"props.nonsense" (would be written into the object) is refused, also beside a good path', () => {
    expect(error(deckWith(), 'motion.add', { click: 1, item: change('card', { 'layout.x': 500, 'props.nonsense': 1 }) })).toMatch(/^A change cannot animate "props\.nonsense" of "card"/)
  })
  it('every path of the list is taken, and motion.update, triggers.addItem and editing on a click check the same way', () => {
    for (const p of ANIMATABLE.filter((x) => x !== 'props.points' && x !== 'props.stroke.color' && x !== 'props.color')) {
      expect([p, error(deckWith(), 'motion.add', { click: 1, item: change('card', { [p]: p === 'props.fill' ? '#ff0000' : 50 }) })]).toEqual([p, 'no error'])
    }
    const d = ok(deckWith(), 'motion.add', { click: 1, item: change('card', { 'layout.x': 500 }) })
    expect(error(d, 'motion.update', { itemId: 'card-change', patch: { set: { 'layout.x': 500, 'props.stroke.width': 4 } } })).toMatch(/^A change cannot animate "props\.stroke\.width" of "card"/)
    const t = ok(deckWith(), 'triggers.setClick', { objectId: 'other', mode: 'replay', items: [{ target: 'card', clip: 'pulse' }] })
    const trigger = t.slides[0]!.triggers![0]!.id
    expect(error(t, 'triggers.addItem', { trigger, item: change('card', { 'props.fontSize': 9 }) })).toMatch(/^A change cannot animate "props\.fontSize" of "card"/)
    // The editor records only animatable paths, so a hand edit on a click never meets the refusal.
    const r = runCommandAt(deckWith(), { slideId: 's', click: 1 }, 'objects.update', { slideId: 's', ids: ['label'], patch: [{ path: 'props.fontSize', value: 60 }, { path: 'layout.x', value: 950 }] })
    if (!r.ok) throw new Error(r.error)
    expect(r.deck.slides[0]!.beats[0]!.items.map((i) => i.set)).toEqual([{ 'layout.x': 950 }])
  })
  it('on an object of an imported HTML slide, its colour and opacity are refused (the page draws them); a move is taken', () => {
    const r = parseDeck(readFileSync(join(__dirname, '..', 'e2e', 'fixtures', 'html-deck.scistage'), 'utf8'))
    if (!r.ok) throw new Error(r.error)
    const deck = r.deck
    const slideId = deck.slides[1]!.id
    const add = (set: Record<string, unknown>) => runCommand(deck, 'motion.add', { slideId, click: 1, item: change('h2-2', set) })
    const color = add({ 'props.color': '#ff0000' })
    expect(color.ok ? 'no error' : color.error).toMatch(/^A change cannot animate "props\.color" of "[^"]+": the imported page draws its colour and opacity\. A change on it can animate "layout\.x", "layout\.y", "layout\.w", "layout\.h", "rotation"\.$/)
    const opacity = add({ 'props.opacity': 0.2 })
    expect(opacity.ok).toBe(false)
    expect(add({ 'layout.x': 300 }).ok).toBe(true)
    // The same list the editor records with.
    expect(editTarget(deck.slides[1]!, 'h2-2', 1, ['props.color', 'layout.x']).record).toEqual(['layout.x'])
  })
})

describe('a saved item with a path outside the list', () => {
  const old = () => deckWith([{ id: 'grow', target: 'label', clip: 'change', at: 0, ms: 400, set: { 'props.fontSize': 60 } }])
  const label = (d: Deck, click: number) => stateAt(d.slides[0]!, click).find((c) => c.id === 'label') as Component & { props: { fontSize: number } }
  it('still opens and plays as before: the size jumps on its click', () => {
    const d = old()
    expect([label(d, 0).props.fontSize, label(d, 1).props.fontSize]).toEqual([32, 60])
  })
  it('can still be edited in other ways, moved and removed; other commands on the slide still run', () => {
    const d = old()
    expect(error(d, 'motion.update', { itemId: 'grow', patch: { ms: 800 } })).toBe('no error')
    expect(error(d, 'motion.update', { itemId: 'grow', patch: { set: { 'props.fontSize': 60, 'layout.x': 950 } } })).toBe('no error')
    // A new value for the old path is a change the command makes, so it is refused.
    expect(error(d, 'motion.update', { itemId: 'grow', patch: { set: { 'props.fontSize': 70 } } })).toMatch(/^A change cannot animate "props\.fontSize"/)
    const moved = ok(d, 'motion.move', { itemId: 'grow', toClick: 2 })
    expect(moved.slides[0]!.beats[1]!.items.map((i) => i.id)).toEqual(['grow'])
    expect(ok(d, 'motion.remove', { itemId: 'grow' }).slides[0]!.beats[0]!.items).toEqual([])
    expect(error(d, 'objects.move', { ids: ['card'], dx: 10, dy: 0 })).toBe('no error')
  })
})

describe('copies of what the deck already holds are never refused (audit B1)', () => {
  const old = () => deckWith([{ id: 'grow', target: 'label', clip: 'change', at: 0, ms: 400, set: { 'props.fontSize': 60 } }, { id: 'none', target: 'card', clip: 'change', at: 0, set: {} }])
  it('Duplicate slide (slides.duplicate, the command the slide menu runs too) copies the old items, which still play', () => {
    const r = runCommand(old(), 'slides.duplicate', { slideId: 's' })
    if (!r.ok) throw new Error(r.error)
    const copy = r.deck.slides[1]!
    expect(copy.beats[0]!.items.map((i) => i.set)).toEqual([{ 'props.fontSize': 60 }, {}])
    const grown = stateAt(copy, 1).find((c) => c.type === 'text')!
    expect(grown.type === 'text' && grown.props.fontSize).toBe(60)
  })
  it('editing the copy as usual works; a new wish for the same bad path, even with the same value, is still refused', () => {
    const r = runCommand(old(), 'slides.duplicate', { slideId: 's' })
    if (!r.ok) throw new Error(r.error)
    const slideId = r.deck.slides[1]!.id
    const label = r.deck.slides[1]!.components.find((c) => c.type === 'text')!.id
    expect(runCommand(r.deck, 'objects.move', { slideId, ids: [label], dx: 10, dy: 0 }).ok).toBe(true)
    expect(runCommand(r.deck, 'motion.update', { slideId, itemId: 'grow', patch: { ms: 900 } }).ok).toBe(true)
    const again = runCommand(r.deck, 'motion.add', { slideId, click: 1, item: change(label, { 'props.fontSize': 60 }) })
    expect(again.ok ? 'no error' : again.error).toMatch(/^A change cannot animate "props\.fontSize"/)
  })
  it('old out-of-rule data: Duplicate slide, Duplicate / paste, group and ungroup, select all + arrow, undo and redo still work', () => {
    oldDataStillWorks(old(), 's')
    expect(error(old(), 'motion.add', { click: 2, item: change('label', { 'props.fontSize': 60 }) })).toMatch(/^A change cannot animate "props\.fontSize"/)
  })
  it('a change that sets nothing is refused when added, and a saved one keeps working', () => {
    expect(error(deckWith(), 'motion.add', { click: 1, item: change('card', {}) })).toBe('A change needs at least one value to set, such as { "layout.x": 900 }.')
    expect(error(old(), 'motion.update', { itemId: 'none', patch: { ms: 500 } })).toBe('no error')
    expect(error(old(), 'motion.move', { itemId: 'none', toClick: 2 })).toBe('no error')
  })
  it('"props.points" only on a line', () => {
    expect(error(deckWith(), 'motion.add', { click: 1, item: change('card', { 'props.points': [[0, 0], [10, 10]] }) })).toMatch(/^A change cannot animate "props\.points" of "card"/)
    const withLine = parseDeck(JSON.stringify({ schemaVersion: SCHEMA_VERSION, title: 'L', slides: [{ id: 's', components: [{ id: 'ln', type: 'line', props: { points: [[0, 0], [100, 0]] } }], beats: [{ id: 'k1', items: [] }] }] }))
    if (!withLine.ok) throw new Error(withLine.error)
    expect(error(withLine.deck, 'motion.add', { click: 1, item: change('ln', { 'props.points': [[0, 0], [100, 100]] }) })).toBe('no error')
  })
})

describe('module parts and the words Claude reads', () => {
  const def = { name: 'Grow', category: 'change', slots: [{ name: 'these', label: 'These', many: true, optional: false }], knobs: [], start: { kind: 'step' }, parts: [{ slot: 'these', clip: 'change', set: { 'props.fontSize': 60 } }] }
  it('a part that sets a path outside the list is refused; one inside it is taken', () => {
    expect(error(deckWith(), 'modules.define', { def })).toBe(`Part 1 sets "props.fontSize", which a change cannot animate. A change animates only ${LEGAL}.`)
    expect(error(deckWith(), 'modules.define', { def: { ...def, parts: [{ slot: 'these', clip: 'change', set: { 'props.opacity': 0.3 } }] } })).toBe('no error')
  })
  it('the guide and the motion.add description name exactly the list', () => {
    const line = guide.split('\n').find((l) => l.includes('A change animates only these paths'))!
    const named = [...line.slice(line.indexOf('A change animates only these paths')).split('(')[0]!.matchAll(/`([^`]+)`/g)].map((m) => m[1])
    expect(named).toEqual([...ANIMATABLE])
    expect(JSON.stringify(describeCommands().find((c) => c.id === 'motion.add')!.params)).toContain(LEGAL.replaceAll('"', '\\"'))
  })
})

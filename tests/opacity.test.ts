import { describe, expect, it } from 'vitest'
import { clipDef, NO_LIB } from '@core/clips'
import { runCommand, runCommandAt } from '@core/commands'
import { keyframesFor, objectAt, objectOpacity, stateAt } from '@core/motion'
import { blankDeck } from '@core/sample'
import { parseDeck, serializeDeck, type Component, type Deck } from '@core/schema'

// Format 11: every object SciStage draws has an opacity of the whole object (spec A4: Focus dims through it).
const run = (d: Deck, id: string, p: unknown): Deck => {
  const r = runCommand(d, id, p)
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const step = (d: Deck, id: string, p: unknown): { deck: Deck; result: unknown } => {
  const r = runCommand(d, id, p)
  if (!r.ok) throw new Error(r.error)
  return { deck: r.deck, result: r.result }
}
/** A text box, an equation, a line, and a group of two shapes (one at 50 %), renamed to short ids. */
function deck(): Deck {
  const added = step(blankDeck(), 'objects.add', {
    slideId: 'slide-1',
    avoidOverlap: false,
    objects: [
      { type: 'text', layout: { x: 100, y: 100, w: 400, h: 100 }, props: { content: [{ type: 'p', runs: [{ text: 'Hi' }] }] } },
      { type: 'latex', layout: { x: 100, y: 300, w: 300, h: 100 }, props: { latex: 'E=mc^2' } },
      { type: 'line', props: { points: [[100, 500], [500, 500]] } },
      { type: 'shape', layout: { x: 700, y: 100, w: 100, h: 100 }, props: { opacity: 0.5 } },
      { type: 'shape', layout: { x: 900, y: 100, w: 100, h: 100 }, props: {} }
    ]
  })
  const ids = (added.result as { ids: string[] }).ids
  const grouped = step(added.deck, 'objects.group', { slideId: 'slide-1', ids: ids.slice(3) })
  const names = new Map([[ids[0]!, 'txt'], [ids[1]!, 'eq'], [ids[2]!, 'ln'], [(grouped.result as { id: string }).id, 'grp']])
  const d = grouped.deck
  return { ...d, slides: d.slides.map((s) => ({ ...s, components: s.components.map((c) => ({ ...c, id: names.get(c.id) ?? c.id })) })) }
}
const obj = (d: Deck, id: string): Component => d.slides[0]!.components.find((c) => c.id === id)!

describe('opacity of the whole object (format 11)', () => {
  it('is 1 when left out, and a saved deck without it stays as it was', () => {
    const d = deck()
    for (const id of ['txt', 'eq', 'ln', 'grp']) expect(objectOpacity(obj(d, id))).toBe(1)
    expect(JSON.stringify(obj(d, 'txt'))).not.toContain('opacity')
    const back = parseDeck(serializeDeck(d))
    expect(back.ok && back.deck).toEqual(d)
  })
  it('objects.update sets it on text, an equation, a line and a group (a group as one: its children keep theirs)', () => {
    let d = deck()
    for (const id of ['txt', 'eq', 'ln', 'grp']) d = run(d, 'objects.update', { slideId: 'slide-1', ids: [id], patch: [{ path: 'props.opacity', value: 0.3 }] })
    for (const id of ['txt', 'eq', 'ln', 'grp']) expect(objectOpacity(obj(d, id))).toBe(0.3)
    const g = obj(d, 'grp')
    expect(g.type === 'group' && g.children.map(objectOpacity)).toEqual([0.5, 1])
    const back = parseDeck(serializeDeck(d))
    expect(back.ok && back.deck).toEqual(d)
    expect(runCommand(d, 'objects.update', { slideId: 'slide-1', ids: ['txt'], patch: [{ path: 'props.opacity', value: 1.5 }] }).ok).toBe(false)
  })
  it('changed while click 1 is selected, it is recorded as a change on that click (like a move)', () => {
    let d = deck()
    d = run(d, 'beats.insert', { slideId: 'slide-1', at: 0 })
    const r = runCommandAt(d, { slideId: 'slide-1', click: 1 }, 'objects.update', { slideId: 'slide-1', ids: ['txt'], patch: [{ path: 'props.opacity', value: 0.35 }] })
    if (!r.ok) throw new Error(r.error)
    const s = r.deck.slides[0]!
    expect(s.beats[0]!.items).toEqual([{ id: 'txt-change', target: 'txt', clip: 'change', at: 0, set: { 'props.opacity': 0.35 } }])
    expect(objectOpacity(objectAt(s, 'txt', 0)!)).toBe(1)
    expect(objectOpacity(stateAt(s, 1).find((c) => c.id === 'txt')!)).toBe(0.35)
  })
  it('a change plays it on the box as a filter, so it multiplies with a fade; shapes keep theirs on the look', () => {
    const d = deck()
    const change = clipDef('change', NO_LIB)!
    const use = { id: 'i', target: 'txt', clip: 'change', at: 0 }
    const t = obj(d, 'txt') as Component & { type: 'text' }
    const anims = keyframesFor(use, change, t, { ...t, props: { ...t.props, opacity: 0.35 } }, NO_LIB)
    expect(anims.map((a) => [a.part, a.css, a.keyframes.map((k) => k.value)])).toEqual([['box', 'filter', ['opacity(1)', 'opacity(0.35)']]])
    const g = obj(d, 'grp')
    const shape = g.type === 'group' ? g.children[0]! : g
    const s2 = keyframesFor({ ...use, target: shape.id }, change, shape, { ...shape, props: { ...(shape as { props: object }).props, opacity: 0.35 } } as Component, NO_LIB)
    expect(s2.map((a) => [a.part, a.css, a.keyframes.map((k) => k.value)])).toEqual([['look', 'opacity', [0.5, 0.35]]])
  })
})

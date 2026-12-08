import { describe, expect, it } from 'vitest'
import { runCommand, runCommandAt } from '@core/commands'
import { appearsOn, isVisibleAt, lostAnimations, stateAt, type MotionCopy } from '@core/motion'
import { parseDeck, SCHEMA_VERSION, serializeDeck, type Deck, type Slide } from '@core/schema'
import { copiedMotion } from '@core/triggers'
import { oldDataStillWorks } from './oldData'

// W12 "animations follow their objects": A1 a click a Delete or Cut leaves empty goes too; A2 copies keep their
// click animations; A3 deleting a click says which objects now show from the start.

const box = (id: string, x: number, y = 300) => ({ id, type: 'shape', layout: { x, y, w: 200, h: 200 }, props: { fill: '#336699' } })
const enter = (id: string, target: string, clip = 'fade-in') => ({ id, target, clip, at: 0 })
function deckWith(slides: Record<string, unknown>[]): Deck {
  const r = parseDeck(JSON.stringify({ schemaVersion: SCHEMA_VERSION, title: 'W12', slides }))
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
/** Slide s: a on click 1, b alone on click 2, c on click 3, and an empty click 4 the person added. */
const three = (): Deck =>
  deckWith([
    {
      id: 's',
      components: [box('a', 100), box('b', 400), box('c', 700), box('d', 1000)],
      beats: [
        { id: 'k1', items: [enter('a-in', 'a')] },
        { id: 'k2', items: [enter('b-in', 'b', 'fly-in'), { id: 'b-move', target: 'b', clip: 'change', at: 600, set: { 'layout.x': 900 } }] },
        { id: 'k3', items: [enter('c-in', 'c')] },
        { id: 'k4', items: [] }
      ]
    },
    { id: 't', components: [box('x', 100)], beats: [{ id: 'q1', items: [enter('x-in', 'x')] }] }
  ])
type Result = { ids: string[]; droppedMotion: number; fromStart: string[] }
const run = (d: Deck, id: string, p: Record<string, unknown>): { deck: Deck; result: Result } => {
  const r = runCommand(d, id, p)
  if (!r.ok) throw new Error(r.error)
  return { deck: r.deck, result: r.result as Result }
}
const slide = (d: Deck, id = 's'): Slide => d.slides.find((s) => s.id === id)!
const beatsOf = (s: Slide) => s.beats.map((b) => `${b.id}:${b.items.map((i) => `${i.target}/${i.clip}`).join(',')}`)
/** Paste the clipboard made from `ids` of slide `from` in `src` onto slide `to` of `d`, as the editor does. */
function paste(src: Deck, from: string, ids: string[], d: Deck, to: string, extra: Record<string, unknown> = {}) {
  const s = slide(src, from)
  const objects = ids.map((id) => s.components.find((c) => c.id === id)!)
  const { items } = copiedMotion(s, ids)
  return run(d, 'objects.add', { slideId: to, objects, motion: { sameSlide: from === to, items }, ...extra })
}

describe('A1: a click a Delete or Cut leaves empty is taken out', () => {
  it('deleting the only object of click 2 removes click 2 in the same command; the empty click the person added stays', () => {
    const d = run(three(), 'objects.delete', { slideId: 's', ids: ['b'] }).deck
    expect(beatsOf(slide(d))).toEqual(['k1:a/fade-in', 'k3:c/fade-in', 'k4:'])
    expect(appearsOn(slide(d), 'c')).toBe(2)
  })
  it('a click that keeps another animation stays', () => {
    const d = run(three(), 'objects.delete', { slideId: 's', ids: ['a'] }).deck
    expect(beatsOf(slide(d))).toEqual(['k2:b/fly-in,b/change', 'k3:c/fade-in', 'k4:'])
    const both = deckWith([{ id: 's', components: [box('a', 100), box('b', 400)], beats: [{ id: 'k1', items: [enter('a-in', 'a'), enter('b-in', 'b')] }] }])
    expect(beatsOf(slide(run(both, 'objects.delete', { slideId: 's', ids: ['a'] }).deck))).toEqual(['k1:b/fade-in'])
  })
  it('grouping follows the same rule: the group comes in with the first and leaves with the last; a click emptied by it goes', () => {
    const grouped = run(three(), 'objects.group', { slideId: 's', ids: ['a', 'b'] }).deck
    const g = slide(grouped).components.find((c) => c.type === 'group')!
    // Beta's own fade-in and move went (the group comes in on click 1 with Alpha's), so click 2 is empty and goes.
    expect(beatsOf(slide(grouped))).toEqual([`k1:${g.id}/fade-in`, 'k3:c/fade-in', 'k4:'])
    // Taken apart again: the group's entrance goes to each of its objects; nothing is left to empty a click.
    const apart = run(grouped, 'objects.ungroup', { slideId: 's', ids: [g.id] }).deck
    expect(beatsOf(slide(apart))).toEqual(['k1:a/fade-in,b/fade-in', 'k3:c/fade-in', 'k4:'])
    // What the status bar counts: Beta's two went with the grouping, nothing with the ungrouping.
    expect([lostAnimations(slide(three()), slide(grouped)), lostAnimations(slide(grouped), slide(apart))]).toEqual([2, 0])
  })
  it('a group of objects that all leave leaves with the last of them', () => {
    const d = deckWith([{ id: 's', components: [box('a', 100), box('b', 400)], beats: [{ id: 'k1', items: [{ id: 'a-out', target: 'a', clip: 'fade-out', at: 0 }] }, { id: 'k2', items: [{ id: 'b-out', target: 'b', clip: 'fly-out', at: 0 }] }] }])
    const grouped = run(d, 'objects.group', { slideId: 's', ids: ['a', 'b'] }).deck
    const g = slide(grouped).components.find((c) => c.type === 'group')!
    expect(beatsOf(slide(grouped))).toEqual([`k2:${g.id}/fly-out`])
  })
  it('a group taken apart: its own change goes, and a click it empties goes too', () => {
    const d = deckWith([{ id: 's', components: [{ id: 'g', type: 'group', layout: { x: 0, y: 0, w: 600, h: 300 }, children: [box('a', 0, 0), box('b', 300, 0)] }], beats: [{ id: 'k1', items: [{ id: 'g-move', target: 'g', clip: 'change', at: 0, set: { 'layout.x': 500 } }] }, { id: 'k2', items: [] }] }])
    const apart = slide(run(d, 'objects.ungroup', { slideId: 's', ids: ['g'] }).deck)
    expect(beatsOf(apart)).toEqual(['k2:'])
    expect(lostAnimations(slide(d), apart)).toBe(1)
  })
  it('deleting while a later click is shown (the editor) removes it too', () => {
    const r = runCommandAt(three(), { slideId: 's', click: 3 }, 'objects.delete', { slideId: 's', ids: ['b'] })
    if (!r.ok) throw new Error(r.error)
    expect(slide(r.deck).beats.map((b) => b.id)).toEqual(['k1', 'k3', 'k4'])
  })
})

describe('A2: copies keep their click animations', () => {
  it('duplicate on the same slide: the copy joins its original\'s clicks with the same effect and timing', () => {
    const r = paste(three(), 's', ['b'], three(), 's')
    const copy = r.result.ids[0]!
    const s = slide(r.deck)
    expect(s.beats[1]!.items.map((i) => [i.target, i.clip, i.at])).toEqual([['b', 'fly-in', 0], ['b', 'change', 600], [copy, 'fly-in', 0], [copy, 'change', 600]])
    expect([appearsOn(s, 'b'), appearsOn(s, copy)]).toEqual([2, 2])
    expect(r.result.droppedMotion).toBe(0)
  })
  it('a moved copy does not fly to its original\'s place: a change of place moves with the paste offset', () => {
    const r = paste(three(), 's', ['b'], three(), 's')
    const copy = r.result.ids[0]!
    const s = slide(r.deck)
    const placed = s.components.find((c) => c.id === copy)!
    expect(placed.type === 'shape' && placed.layout.x).toBe(440)
    expect(s.beats[1]!.items.find((i) => i.target === copy && i.clip === 'change')!.set).toEqual({ 'layout.x': 940 })
    const then = stateAt(s, 2).find((c) => c.id === copy)!
    expect(then.type === 'shape' && then.layout.x).toBe(940)
  })
  it('cut and paste on the same slide gives back what was cut, also after the cut took the click out', () => {
    const before = three()
    const cut = run(before, 'objects.delete', { slideId: 's', ids: ['b'] }).deck
    expect(slide(cut).beats.map((b) => b.id)).toEqual(['k1', 'k3', 'k4'])
    const r = paste(before, 's', ['b'], cut, 's')
    const copy = r.result.ids[0]!
    // Bar the copy's new id (and its place on top of the others, as any paste), the file is the same.
    const back = JSON.parse(serializeDeck(r.deck).replaceAll(`"${copy}"`, '"b"'))
    const was = JSON.parse(serializeDeck(before))
    const sort = (d: { slides: { components: { id: string }[] }[] }) => d.slides.forEach((s) => s.components.sort((x, y) => x.id.localeCompare(y.id)))
    sort(back)
    sort(was)
    expect(back).toEqual(was)
  })
  it('paste on another slide: two objects from clicks 1 and 3 bring two new clicks after the last one, in order', () => {
    const d = three()
    const r = paste(d, 's', ['c', 'a'], d, 't')
    const [c, a] = r.result.ids as [string, string]
    const t = slide(r.deck, 't')
    expect(t.beats.length).toBe(3)
    expect(t.beats[1]!.items.map((i) => i.target)).toEqual([a])
    expect(t.beats[2]!.items.map((i) => i.target)).toEqual([c])
    expect([appearsOn(t, 'x'), appearsOn(t, a), appearsOn(t, c)]).toEqual([1, 2, 3])
  })
  it('two objects copied together that shared a click still share one', () => {
    const d = deckWith([
      { id: 's', components: [box('a', 100), box('b', 400)], beats: [{ id: 'k1', items: [enter('a-in', 'a'), enter('b-in', 'b')] }] },
      { id: 't', components: [], beats: [] }
    ])
    const t = slide(paste(d, 's', ['a', 'b'], d, 't').deck, 't')
    expect(t.beats.map((b) => b.items.length)).toEqual([2])
  })
  it('an animation the rules refuse is left out and counted; the paste itself goes through', () => {
    // An older deck with two pulses of one object on one click (M1): the copy would bring a new clash.
    const d = deckWith([
      { id: 's', components: [box('a', 100)], beats: [{ id: 'k1', items: [{ id: 'p1', target: 'a', clip: 'pulse', at: 0 }, { id: 'p2', target: 'a', clip: 'pulse', at: 900 }] }] },
      { id: 't', components: [], beats: [] }
    ])
    const r = paste(d, 's', ['a'], d, 't')
    expect(r.result.droppedMotion).toBe(1)
    expect(slide(r.deck, 't').beats.map((b) => b.items.length)).toEqual([1])
  })
  it('with "click" (pasted while a click is shown), copies without click animations appear on it; the others keep theirs', () => {
    const d = three()
    const s = slide(d)
    const objects = ['b', 'd'].map((id) => s.components.find((c) => c.id === id)!)
    const r = run(d, 'objects.add', { slideId: 's', objects, motion: { sameSlide: true, items: copiedMotion(s, ['b', 'd']).items }, click: 3 })
    const [b2, d2] = r.result.ids as [string, string]
    expect([appearsOn(slide(r.deck), b2), appearsOn(slide(r.deck), d2)]).toEqual([2, 3])
  })
  it('what stays behind: when-clicked animations, what plays on open, and modules the object fills a slot of', () => {
    const d = deckWith([
      {
        id: 's',
        components: [box('a', 100), box('b', 400), box('c', 700)],
        beats: [{ id: 'k1', items: [enter('c-in', 'c')] }, { id: 'k2', items: [] }],
        triggers: [{ id: 'tr', on: { click: 'a' }, mode: 'replay', items: [{ id: 'tp', target: 'a', clip: 'pulse', at: 0 }] }]
      }
    ])
    expect(copiedMotion(slide(d), ['a']).left).toBe('whenClicked')
    expect(copiedMotion(slide(d), ['c'])).toEqual({ items: [{ beatId: 'k1', index: 0, item: slide(d).beats[0]!.items[0] }], left: null })
    const opens = deckWith([{ id: 's', components: [box('a', 100)], beats: [], triggers: [{ id: 'o', on: { open: true }, items: [enter('a-in', 'a')] }] }])
    expect(copiedMotion(slide(opens), ['a']).left).toBe('some')
    const items: MotionCopy[] = [{ beatId: 'k1', index: 0, item: { id: 'u1', target: 'a', clip: 'fade-in', at: 0, use: 'u-x' } }]
    const r = run(three(), 'objects.add', { slideId: 't', objects: [box('a', 100)], motion: { sameSlide: false, items } })
    expect(slide(r.deck, 't').beats.length).toBe(1)
  })
})

describe('copies and old out-of-rule data (PR 96 with W12)', () => {
  // A change written before the path check: it sets a property a change no longer animates (stroke width).
  const old = (): Deck =>
    deckWith([
      { id: 's', components: [box('a', 100), box('b', 400)], beats: [{ id: 'k1', items: [enter('a-in', 'a'), { id: 'a-wide', target: 'a', clip: 'change', at: 0, set: { 'props.stroke.width': 6 } }] }] },
      { id: 't', components: [box('x', 100)], beats: [] }
    ])
  it('copy and paste of its object still pastes, on the same slide and on another, with the old change kept', () => {
    const same = paste(old(), 's', ['a'], old(), 's')
    const copy = same.result.ids[0]!
    expect(slide(same.deck).beats[0]!.items.filter((i) => i.target === copy).map((i) => i.clip)).toEqual(['fade-in', 'change'])
    expect(same.result.droppedMotion).toBe(0)
    const other = paste(old(), 's', ['a'], old(), 't')
    expect(beatsOf(slide(other.deck, 't'))).toEqual([`${slide(other.deck, 't').beats[0]!.id}:${other.result.ids[0]}/fade-in,${other.result.ids[0]}/change`])
  })
  it('the everyday commands still work on its slide, and a fresh request for the same change is still refused', () => {
    oldDataStillWorks(old(), 's')
    const r = runCommand(old(), 'motion.add', { slideId: 's', click: 1, item: { target: 'b', clip: 'change', set: { 'props.stroke.width': 6 } } })
    expect(r.ok ? 'ok' : r.error).toMatch(/^A change cannot animate "props\.stroke\.width"/)
  })
})

describe('A3: deleting a click says which objects now show from the start', () => {
  it('beats.remove answers with the objects that came in on it', () => {
    const r = run(three(), 'beats.remove', { slideId: 's', click: 2 })
    expect(r.result).toEqual({ fromStart: ['b'] })
    expect(isVisibleAt(slide(r.deck), 'b', 0)).toBe(true)
    expect(run(three(), 'beats.remove', { slideId: 's', click: 4 }).result).toEqual({ fromStart: [] })
  })
})

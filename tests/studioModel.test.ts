import { describe, expect, it } from 'vitest'
import { runCommand } from '@core/commands'
import { knobShown, knobUsed, moduleDef, type AnyModule } from '@core/modules'
import { parseDeck, SCHEMA_VERSION, type Deck } from '@core/schema'
import { foldedLine, knobsLine, knobStart, knobValues, lanesOf, moduleToOpen, partSpan, PREVIEW_BEAT, previewOf, sourceFor, startOf, timelineWords, useAt } from '../src/renderer/src/studio/model'

// Spec A4c part 1: what the Animation Studio's preview, timeline and panels show of a module. The preview's slide
// never enters the deck.

const shape = (id: string, x: number) => ({ id, name: id.toUpperCase(), type: 'shape', layout: { x, y: 300, w: 200, h: 200 }, props: { fill: '#336699' } })
function deckWith(slides = 2): Deck {
  const slide = (n: number) => ({ id: `s${n}`, components: [shape(`a${n}`, 100), shape(`b${n}`, 400), shape(`c${n}`, 700)], beats: [{ id: `k${n}`, items: [] }] })
  const r = parseDeck(JSON.stringify({ schemaVersion: SCHEMA_VERSION, title: 'Studio', slides: Array.from({ length: slides }, (_, i) => slide(i)) }))
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const run = (d: Deck, id: string, p: unknown): { deck: Deck; result: Record<string, unknown> } => {
  const r = runCommand(d, id, p)
  if (!r.ok) throw new Error(r.error)
  return r as { deck: Deck; result: Record<string, unknown> }
}
const reveal = moduleDef('reveal', { moduleDefs: [] })!
const focus = moduleDef('focus', { moduleDefs: [] })!

describe('knobUsed (T6)', () => {
  it('a knob is used when a part reads it, or another knob shows only for one of its values', () => {
    expect(reveal.knobs.map((k) => knobUsed(reveal, k.name))).toEqual([true, true, true])
    expect(focus.knobs.map((k) => knobUsed(focus, k.name))).toEqual([true, true])
  })
  it('a knob read only through a part\'s `when`, or only through another knob\'s `shownWhen`, counts as used', () => {
    const onlyWhen: AnyModule = { ...reveal, knobs: reveal.knobs.filter((k) => k.name === 'effect'), parts: [{ slot: 'shows', clip: 'fade-in', at: 0, when: { knob: 'effect', is: 'fade' } }] }
    expect(knobUsed(onlyWhen, 'effect')).toBe(true)
    const onlyShownWhen: AnyModule = { ...reveal, parts: [{ slot: 'shows', clip: 'wipe-in', at: 0, params: { direction: { $knob: 'direction' } } }] }
    expect(knobUsed(onlyShownWhen, 'effect')).toBe(true)
    expect(knobUsed(onlyShownWhen, 'duration')).toBe(false)
  })
  it('a knob no part reads any more is not used, and is hidden on slides', () => {
    const def: AnyModule = { ...reveal, parts: reveal.parts.filter((p) => p.when?.is !== 'wipe') }
    expect(knobUsed(def, 'direction')).toBe(false)
    expect(knobShown(def, { knobs: { effect: 'wipe' } }, def.knobs.find((k) => k.name === 'direction')!)).toBe(false)
    // Effect is still read by the parts' `when`, and Duration by their length.
    expect(knobUsed(def, 'effect')).toBe(true)
    expect(knobUsed(def, 'duration')).toBe(true)
  })
})

describe('lanesOf and foldedLine: one lane per part, grouped by slot', () => {
  it('Reveal at Fade: a muted lane for the clicked object, one lane each for Shows and Hides, four parts folded', () => {
    const { lanes, folded } = lanesOf(reveal, knobValues(reveal, null))
    expect(lanes.map((l) => [l.label, l.part, l.first])).toEqual([
      ['Clicked object', null, true],
      ['Shows', 0, true],
      ['Hides', 3, true]
    ])
    expect(folded).toEqual([1, 2, 4, 5])
    expect(foldedLine(reveal, folded)).toBe('4 more parts play when Effect is Wipe or Zoom.')
  })
  it('unfolded, the other parts are lanes marked off; the slot colour goes by slot order', () => {
    const { lanes } = lanesOf(reveal, { effect: 'wipe', direction: 'left', duration: 400 }, true)
    expect(lanes.filter((l) => l.slot === 'shows').map((l) => [l.part, l.off, l.colour])).toEqual([
      [0, true, 1],
      [1, false, 1],
      [2, true, 1]
    ])
  })
  it('"$others" is named "The other objects", with no slot colour', () => {
    const { lanes } = lanesOf(focus, knobValues(focus, null))
    expect(lanes.map((l) => [l.label, l.colour])).toEqual([
      ['Focus on', 0],
      ['The other objects', null]
    ])
  })
})

describe('the state bar and the timeline heading follow how the module starts', () => {
  it('clicked + toggle: Closed | Open; step: plays on its click', () => {
    expect(startOf(reveal)).toEqual({ kind: 'toggle' })
    expect(startOf(focus)).toEqual({ kind: 'words', text: 'Plays on its click' })
    expect(startOf({ ...reveal, start: { kind: 'clicked', slot: 'clicked', mode: 'replay' } })).toEqual({ kind: 'words', text: 'Plays on a click on its object' })
    expect(startOf({ ...focus, start: { kind: 'open', loop: true } })).toEqual({ kind: 'words', text: 'Plays when the slide opens, loops' })
    expect(timelineWords(reveal)).toBe('Closed → Open · one lane per slot')
  })
})

describe('previewOf: the module alone, as one click, on a slide that never enters the deck', () => {
  it('from a use: that slide, that use\'s knobs, only its items, no triggers or other uses', () => {
    let d = deckWith()
    d = run(d, 'modules.apply', { slideId: 's1', module: 'reveal', slots: { clicked: ['a1'], shows: ['b1'], hides: ['c1'] }, knobs: { effect: 'wipe' } }).deck
    const at = useAt(d, sourceFor(d, 'reveal', 0), 'reveal')!
    expect(at.index).toBe(1)
    const p = previewOf(d, reveal, { slide: at.slide, use: at.use })
    expect(p.slide.beats.map((b) => b.id)).toEqual([PREVIEW_BEAT])
    expect(p.slide.triggers).toBeUndefined()
    expect(p.slide.uses).toBeUndefined()
    expect(p.items.map((i) => [i.target, i.clip])).toEqual([
      ['b1', 'wipe-in'],
      ['c1', 'fade-out']
    ])
    expect(p.length).toBe(400)
    expect(partSpan(reveal, 1, p, d)).toEqual({ at: 0, ms: 400 })
    // The deck itself is not touched.
    expect(d.slides[1]!.beats.some((b) => b.id === PREVIEW_BEAT)).toBe(false)
  })
  it('with stand-ins: one labelled box per slot (and two others when the module has "$others" parts)', () => {
    const d = deckWith()
    const p = previewOf(d, reveal, null)
    expect(p.standIns).toBe(true)
    expect(p.slide.components.map((c) => c.name)).toEqual(['Clicked object', 'Shows', 'Hides'])
    expect(p.items.map((i) => i.target)).toEqual(['standin-shows', 'standin-hides'])
    const f = previewOf(d, focus, null)
    expect(f.slide.components.map((c) => c.name)).toEqual(['Focus on', 'Another object', 'Another object'])
    expect(f.touched.sort()).toEqual(['standin-other-1', 'standin-other-2'])
  })
})

describe('sourceFor (T7): which use the Studio previews when a module is opened from its list', () => {
  it('the slide the person came from when it uses the module, else its first use, else stand-ins', () => {
    let d = deckWith(3)
    expect(sourceFor(d, 'focus', 0)).toBeNull()
    d = run(d, 'modules.apply', { slideId: 's1', module: 'focus', slots: { this: ['a1'] }, click: 1 }).deck
    d = run(d, 'modules.apply', { slideId: 's2', module: 'focus', slots: { this: ['a2'] }, click: 1 }).deck
    expect(sourceFor(d, 'focus', 0)?.slideId).toBe('s1')
    expect(sourceFor(d, 'focus', 2)?.slideId).toBe('s2')
  })
})

describe('the Knobs list (T4)', () => {
  it('each row gives the starting value; the line under it gives the previewed slide\'s values', () => {
    expect(knobStart(reveal, 'effect')).toBe('starts as Fade')
    expect(knobStart(reveal, 'duration')).toBe('starts as 0.4 s')
    expect(knobsLine(reveal, 1, { effect: 'wipe', direction: 'left', duration: 450 })).toBe('Slide 1 uses Wipe, left, 0.45 s. Change that on the slide.')
    // Direction shows only for a Wipe.
    expect(knobsLine(reveal, 4, { effect: 'fade', direction: 'left', duration: 400 })).toBe('Slide 4 uses Fade, 0.4 s. Change that on the slide.')
  })
})

describe('moduleToOpen: the workspace switch', () => {
  it('the module open last, else the first own module, else Reveal', () => {
    const d = deckWith()
    expect(moduleToOpen(d, null)).toBe('reveal')
    expect(moduleToOpen(d, 'focus')).toBe('focus')
    const c = run(d, 'modules.copyDef', { module: 'focus' }).deck
    expect(moduleToOpen(c, null)).toBe(c.moduleDefs![0]!.id)
    expect(moduleToOpen(c, 'm-gone')).toBe(c.moduleDefs![0]!.id)
  })
})

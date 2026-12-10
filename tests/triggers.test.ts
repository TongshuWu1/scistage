import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runCommand, runCommandInTrigger } from '@core/commands'
import { clickEnds, stateAt } from '@core/motion'
import { parseDeck, SCHEMA_VERSION, serializeDeck, type Deck, type Slide } from '@core/schema'
import { clickables, dropEmptyClickTriggers, dropTriggerOrphans, isEmptyClickTrigger, enteringByTrigger, LOOP_REFUSED, motionClashes, stateWithTrigger, triggerEnds, triggerProblem } from '@core/triggers'
import { checkSlide } from '../src/mcp/check'

// Spec A3: triggers. What plays when the slide opens, and when an object is clicked in the show.

function deckWith(slide: Record<string, unknown> = {}): Deck {
  const r = parseDeck(
    JSON.stringify({
      schemaVersion: 6,
      slides: [
        {
          id: 's',
          components: [
            { id: 'card', type: 'shape', layout: { x: 100, y: 100, w: 300, h: 200 }, props: { fill: '#112233' } },
            { id: 'answer', type: 'text', layout: { x: 100, y: 400, w: 400, h: 80 }, props: { content: [{ type: 'p', runs: [{ text: 'Q = 3' }] }] } },
            { id: 'arrow', type: 'line', props: { points: [[300, 150], [500, 150]], endCap: 'arrow' } },
            { id: 'late', type: 'shape', layout: { x: 900, y: 100, w: 100, h: 100 }, props: {} }
          ],
          beats: [{ id: 'c1', items: [{ id: 'late-in', target: 'late', clip: 'appear', at: 0 }] }],
          ...slide
        }
      ]
    })
  )
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const slideOf = (d: Deck): Slide => d.slides[0]!
const run = (d: Deck, id: string, p: Record<string, unknown>): Deck => {
  const r = runCommand(d, id, { slideId: 's', ...p })
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const error = (d: Deck, id: string, p: Record<string, unknown>): string => {
  const r = runCommand(d, id, { slideId: 's', ...p })
  return r.ok ? 'no error' : r.error
}

describe('the trigger model', () => {
  it('a format 6 file opens in the current format, with no triggers', () => {
    const d = deckWith()
    expect(d.schemaVersion).toBe(SCHEMA_VERSION)
    expect(d.slides[0]!.triggers).toBeUndefined()
  })
  it('reads and writes triggers without losing anything', () => {
    const d = deckWith({
      triggers: [
        { id: 'open', on: { open: true }, loop: true, items: [{ id: 'arrow-pulse', target: 'arrow', clip: 'pulse', at: 0 }] },
        { id: 'card-clicked', on: { click: 'card' }, mode: 'toggle', items: [{ id: 'answer-in', target: 'answer', clip: 'fade-in', at: 0 }] }
      ]
    })
    const again = parseDeck(serializeDeck(d))
    expect(again.ok && again.deck).toEqual(d)
  })
  it('stateAt ignores triggers: every click looks the same with or without them', () => {
    const plain = slideOf(deckWith())
    const withT = slideOf(
      run(run(deckWith(), 'triggers.setClick', { objectId: 'card', mode: 'toggle', items: [{ target: 'card', clip: 'change', set: { 'layout.x': 600 } }, { target: 'answer', clip: 'disappear' }] }), 'triggers.setOpen', {
        loop: 3,
        items: [{ target: 'arrow', clip: 'pulse' }]
      })
    )
    for (const s of [0, 1]) expect(stateAt(withT, s)).toEqual(stateAt(plain, s))
  })
})

describe('trigger commands (spec A3 section 4)', () => {
  it('setClick makes a toggle with a short change on the clicked object; replay pulses it; null removes it', () => {
    let d = run(deckWith(), 'triggers.setClick', { objectId: 'card', mode: 'toggle' })
    expect(slideOf(d).triggers).toEqual([{ id: 'card-clicked', on: { click: 'card' }, mode: 'toggle', items: [{ id: 'card-change', target: 'card', clip: 'change', at: 0, ms: 300 }] }])
    d = run(d, 'triggers.setClick', { objectId: 'card', mode: 'replay' })
    expect(slideOf(d).triggers?.[0]).toMatchObject({ mode: 'replay', items: [{ clip: 'change' }] })
    d = run(d, 'triggers.setClick', { objectId: 'answer', mode: 'replay' })
    expect(slideOf(d).triggers?.[1]).toMatchObject({ on: { click: 'answer' }, items: [{ target: 'answer', clip: 'pulse' }] })
    d = run(d, 'triggers.setClick', { objectId: 'card', mode: null })
    d = run(d, 'triggers.setClick', { objectId: 'answer', mode: null })
    expect(slideOf(d).triggers).toBeUndefined()
  })
  it('setOpen creates, keeps items when only the loop changes, and [] removes it', () => {
    let d = run(deckWith(), 'triggers.setOpen', { items: [{ target: 'arrow', clip: 'pulse' }] })
    expect(slideOf(d).triggers).toEqual([{ id: 'slide-opens', on: { open: true }, loop: false, items: [{ id: 'arrow-pulse', target: 'arrow', clip: 'pulse', at: 0 }] }])
    d = run(d, 'triggers.setOpen', { loop: true })
    expect(slideOf(d).triggers?.[0]).toMatchObject({ loop: true, items: [{ id: 'arrow-pulse' }] })
    expect(slideOf(run(d, 'triggers.setOpen', { items: [] })).triggers).toBeUndefined()
  })
  it('cleanup C1.2: an If clicked with nothing in it', () => {
    let d = run(deckWith(), 'triggers.setClick', { objectId: 'card', mode: 'toggle' })
    const t = slideOf(d).triggers![0]!
    // A new "Opens and closes" starts with a change that sets nothing yet: empty.
    expect(isEmptyClickTrigger(t)).toBe(true)
    expect(isEmptyClickTrigger(slideOf(run(d, 'triggers.updateItem', { trigger: t.id, itemId: t.items[0]!.id, patch: { set: { 'layout.y': 50 } } })).triggers![0]!)).toBe(false)
    expect(isEmptyClickTrigger(slideOf(run(deckWith(), 'triggers.setClick', { objectId: 'card', mode: 'replay' })).triggers![0]!)).toBe(false)
    // Swept unless its object is kept (selected or shown).
    expect(dropEmptyClickTriggers(d.slides, () => true)).toBe(d.slides)
    expect(dropEmptyClickTriggers(d.slides, () => false)[0]!.triggers).toBeUndefined()
    // Removing the last animation of a click trigger removes the trigger.
    d = run(deckWith(), 'triggers.setClick', { objectId: 'card', mode: 'replay' })
    const r = slideOf(d).triggers![0]!
    expect(slideOf(run(d, 'triggers.removeItem', { trigger: r.id, itemId: r.items[0]!.id })).triggers).toBeUndefined()
    // The open trigger is left alone by both.
    d = run(deckWith(), 'triggers.setOpen', { items: [{ target: 'card', clip: 'pulse' }, { target: 'late', clip: 'pulse' }] })
    expect(dropEmptyClickTriggers(d.slides, () => false)).toBe(d.slides)
  })
  it('add, change, move and remove items', () => {
    let d = run(deckWith(), 'triggers.setClick', { objectId: 'card', mode: 'toggle', items: [{ target: 'card', clip: 'change', set: { 'layout.y': 50 } }] })
    d = run(d, 'triggers.addItem', { trigger: 'card-clicked', item: { target: 'answer', clip: 'fade-in' } })
    d = run(d, 'triggers.updateItem', { trigger: 'card-clicked', itemId: 'answer-fade-in', patch: { ms: 900, ease: 'linear' } })
    d = run(d, 'triggers.moveItem', { trigger: 'card-clicked', itemId: 'answer-fade-in', toIndex: 0 })
    expect(slideOf(d).triggers?.[0]?.items.map((i) => [i.id, i.ms ?? null])).toEqual([['answer-fade-in', 900], ['card-change', null]])
    d = run(d, 'triggers.removeItem', { trigger: 'card-clicked', itemId: 'card-change' })
    expect(slideOf(d).triggers?.[0]?.items.map((i) => i.id)).toEqual(['answer-fade-in'])
  })
  it('ids never clash with the clicks', () => {
    // (A pulse, not an entrance: since spec A4 rule S3 a trigger cannot bring in what a click brings in.)
    const d = run(deckWith(), 'triggers.setClick', { objectId: 'late', mode: 'toggle', items: [{ target: 'late', clip: 'pulse' }] })
    expect(slideOf(d).triggers?.[0]?.items[0]?.id).toBe('late-pulse')
    expect(slideOf(d).beats[0]?.items[0]?.id).toBe('late-in')
    const d2 = run(deckWith({ beats: [{ id: 'c1', items: [{ id: 'late-in', target: 'late', clip: 'appear', at: 0 }, { id: 'late-pulse', target: 'late', clip: 'pulse', at: 0 }] }] }), 'triggers.setClick', { objectId: 'card', mode: 'toggle', items: [{ target: 'late', clip: 'pulse' }] })
    expect(slideOf(d2).triggers?.[0]?.items[0]?.id).toBe('late-pulse-2')
  })
})

describe('trigger rules (spec A3 1.2), with plain words', () => {
  it('a loop refuses appearing and leaving', () => {
    expect(error(deckWith(), 'triggers.setOpen', { loop: true, items: [{ target: 'arrow', clip: 'fade-in' }] })).toBe(LOOP_REFUSED)
    const once = run(deckWith(), 'triggers.setOpen', { items: [{ target: 'arrow', clip: 'fade-in' }] })
    expect(error(once, 'triggers.setOpen', { loop: 2 })).toBe(LOOP_REFUSED)
  })
  it('the clicked object and the targets must be objects of the slide', () => {
    expect(error(deckWith(), 'triggers.setClick', { objectId: 'nope', mode: 'toggle' })).toMatch(/"nope" is not an object of slide "s"/)
    expect(error(deckWith(), 'triggers.setClick', { objectId: 'card', mode: 'toggle', items: [{ target: 'ghost', clip: 'pulse' }] })).toMatch(/"ghost" is not an object of this slide/)
    expect(error(deckWith(), 'triggers.addItem', { trigger: 'x', item: { target: 'card', clip: 'pulse' } })).toMatch(/no trigger with the id "x"/)
  })
  it('one click trigger per object and one open trigger per slide (also from a file)', () => {
    const two = slideOf(deckWith()) as Slide
    expect(triggerProblem({ ...two, triggers: [{ id: 'a', on: { open: true }, loop: false, items: [] }, { id: 'b', on: { open: true }, loop: false, items: [] }] }, deckWith())).toMatch(/at most one/)
    expect(triggerProblem({ ...two, triggers: [{ id: 'a', on: { click: 'card' }, mode: 'toggle', items: [] }, { id: 'b', on: { click: 'card' }, mode: 'replay', items: [] }] }, deckWith())).toMatch(/already has something/)
  })
  it('deleting an object takes its trigger and every animation of it along, in one step', () => {
    let d = run(deckWith(), 'triggers.setClick', { objectId: 'card', mode: 'toggle', items: [{ target: 'answer', clip: 'fade-in' }, { target: 'card', clip: 'pulse' }] })
    d = run(d, 'triggers.setClick', { objectId: 'arrow', mode: 'replay', items: [{ target: 'answer', clip: 'pulse' }, { target: 'arrow', clip: 'pulse' }] })
    const r = runCommand(d, 'objects.delete', { slideId: 's', ids: ['answer'] })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(slideOf(r.deck).triggers?.map((t) => [t.id, t.items.map((i) => i.target)])).toEqual([['card-clicked', ['card']], ['arrow-clicked', ['arrow']]])
    const r2 = runCommand(r.deck, 'objects.delete', { slideId: 's', ids: ['card'] })
    expect(r2.ok && slideOf(r2.deck).triggers?.map((t) => t.id)).toEqual(['arrow-clicked'])
    expect(dropTriggerOrphans(slideOf(deckWith()))).toEqual(slideOf(deckWith()))
  })
})

describe('what a trigger plays', () => {
  // A trigger that brings in an object that also comes in on click 1 (late). Since spec A4 rule S3 a command can no
  // longer ADD that (see "S3 refusals" below), so the slide is loaded as a file that already has it, as older decks do.
  const card = { id: 'card-clicked', on: { click: 'card' }, mode: 'toggle', items: [{ id: 'card-change', target: 'card', clip: 'change', at: 0, set: { 'layout.x': 600 } }, { id: 'answer-disappear', target: 'answer', clip: 'disappear', at: 0 }, { id: 'late-fade-in', target: 'late', clip: 'fade-in', at: 0 }] }
  const d = run(deckWith({ triggers: [card] }), 'triggers.setClick', {
    objectId: 'arrow',
    mode: 'replay'
  })
  const slide = slideOf(d)
  const t = slide.triggers![0]!
  it('from and to of each item, on the slide as a click leaves it', () => {
    expect(triggerEnds(slide, 0, t.items[0]!).to).toMatchObject({ layout: { x: 600 } })
    expect(triggerEnds(slide, 0, t.items[1]!)).toMatchObject({ to: null })
    expect(triggerEnds(slide, 0, t.items[2]!)).toMatchObject({ from: null, to: { id: 'late' } })
  })
  it('the open state for "Show as: open"', () => {
    const open = stateWithTrigger(slide, 0, stateAt(slide, 0), t)
    expect(open.map((c) => c.id)).toEqual(['card', 'arrow', 'late'])
    expect(open[0]).toMatchObject({ layout: { x: 600 } })
  })
  it('objects a trigger brings in are drawn hidden only while they are not on the slide', () => {
    expect(enteringByTrigger(slide, 0)).toEqual(['late'])
    expect(enteringByTrigger(slide, 1)).toEqual([])
  })
  it('an object only a trigger brings in waits hidden on every click ("click to reveal the answer")', () => {
    const s2 = slideOf(run(deckWith(), 'triggers.setClick', { objectId: 'card', mode: 'toggle', items: [{ target: 'answer', clip: 'fade-in' }] }))
    expect(enteringByTrigger(s2, 0)).toEqual(['answer'])
    expect(enteringByTrigger(s2, 1)).toEqual(['answer'])
  })
  it('the presenter view lists what can be clicked', () => {
    expect(clickables(slide)).toEqual([
      { id: 'card', name: 'Rectangle', verb: 'opens' },
      { id: 'arrow', name: 'Arrow', verb: 'plays' }
    ])
  })
})

describe('editing while a click trigger is shown open (spec A3 3.3)', () => {
  const d = run(deckWith(), 'triggers.setClick', { objectId: 'card', mode: 'toggle', items: [{ target: 'card', clip: 'change', ms: 300, set: { 'layout.h': 260 } }, { target: 'answer', clip: 'fade-in' }] })
  const t = slideOf(d).triggers![0]!
  const inTrigger = (id: string, p: Record<string, unknown>): Deck => {
    const r = runCommandInTrigger(d, { slideId: 's', click: 0, triggerId: t.id }, id, { slideId: 's', ...p })
    if (!r.ok) throw new Error(r.error)
    return r.deck
  }
  it('a move of an object that was there becomes what the trigger changes it to', () => {
    const s = slideOf(inTrigger('objects.update', { ids: ['card'], patch: [{ path: 'layout.x', value: 140 }] }))
    expect(s.components.find((c) => c.id === 'card')).toMatchObject({ layout: { x: 100, h: 200 } })
    expect(s.triggers![0]!.items[0]).toMatchObject({ target: 'card', clip: 'change', set: { 'layout.h': 260, 'layout.x': 140 } })
  })
  it('a colour change of an object without a change yet adds one, 0.3 s', () => {
    const s = slideOf(inTrigger('objects.update', { ids: ['arrow'], patch: [{ path: 'props.stroke.color', value: '#ff0000' }] }))
    expect(s.triggers![0]!.items.at(-1)).toMatchObject({ target: 'arrow', clip: 'change', ms: 300, set: { 'props.stroke.color': '#ff0000' } })
    expect(s.components.find((c) => c.id === 'arrow')).not.toMatchObject({ props: { stroke: { color: '#ff0000' } } })
  })
  it('words, and anything about an object the trigger brings in, change the object itself', () => {
    const s = slideOf(inTrigger('objects.update', { ids: ['answer'], patch: [{ path: 'layout.y', value: 420 }] }))
    expect(s.components.find((c) => c.id === 'answer')).toMatchObject({ layout: { y: 420 } })
    expect(s.triggers![0]!.items).toHaveLength(2)
  })
  it('a new object comes in with the trigger', () => {
    const s = slideOf(inTrigger('objects.add', { objects: [{ type: 'shape', layout: { x: 600, y: 600, w: 100, h: 100 }, props: {} }], avoidOverlap: false }))
    const added = s.components.at(-1)!
    expect(s.triggers![0]!.items.at(-1)).toMatchObject({ target: added.id, clip: 'fade-in' })
    expect(s.beats[0]!.items.map((i) => i.target)).toEqual(['late'])
  })
  it('deleting an object takes its trigger items away too', () => {
    const s = slideOf(inTrigger('objects.delete', { ids: ['answer'] }))
    expect(s.components.map((c) => c.id)).not.toContain('answer')
    expect(s.triggers![0]!.items.map((i) => i.target)).toEqual(['card'])
  })
  it('an object the open trigger takes away stays on the slide, in its place', () => {
    const d2 = run(d, 'triggers.addItem', { trigger: t.id, item: { target: 'late', clip: 'disappear' } })
    const r = runCommandInTrigger(d2, { slideId: 's', click: 1, triggerId: t.id }, 'objects.update', { slideId: 's', ids: ['card'], patch: [{ path: 'layout.x', value: 120 }] })
    expect(r.ok && slideOf(r.deck).components.map((c) => c.id)).toEqual(['card', 'answer', 'arrow', 'late'])
  })
})

describe('imported slides: cards inside their group, opened by a class (spec A3 6, spec I 8)', () => {
  const html = (): Deck => {
    const r = parseDeck(readFileSync(join(__dirname, '..', 'e2e', 'fixtures', 'html-deck.scistage'), 'utf8'))
    if (!r.ok) throw new Error(r.error)
    return r.deck
  }
  const card = { id: 'card-b-clicked', on: { click: 'card-b' }, mode: 'toggle' as const, items: [{ id: 'card-b-open', target: 'card-b', clip: 'classes', at: 0, params: { add: 'open', remove: '' } }] }
  it('a page-drawn object inside a group can be clicked, and its classes change', () => {
    const d = html()
    const s = { ...d.slides[1]!, triggers: [card] }
    expect(triggerProblem(s, d)).toBeNull()
    expect(clickables(s).map((c) => c.id)).toEqual(['card-b'])
    const open = stateWithTrigger(s, 0, stateAt(s, 0), card)
    const grid = open.find((c) => c.id === 'grid-2')
    if (grid?.type !== 'group') throw new Error('the grid stays a group')
    expect(grid.children.map((k) => [k.id, k.html?.classes])).toEqual([['card-a', ['card']], ['card-b', ['card', 'open']], ['card-c', ['card']]])
  })
  it('the same command works through runCommand, and stateAt still ignores it', () => {
    const d = html()
    const r = runCommand(d, 'triggers.setClick', { slideId: d.slides[1]!.id, objectId: 'card-b', mode: 'toggle', items: [{ target: 'card-b', clip: 'classes', at: 0, params: { add: 'open', remove: '' } }] })
    if (!r.ok) throw new Error(r.error)
    const s = r.deck.slides[1]!
    expect(s.triggers?.[0]?.on).toEqual({ click: 'card-b' })
    const grid = stateAt(s, 0).find((c) => c.id === 'grid-2')
    expect(grid?.type === 'group' && grid.children[1]!.html?.classes).toEqual(['card'])
  })
  it('a SciStage group still counts as one: what is inside it cannot be clicked on its own', () => {
    const d = deckWith({ components: [{ id: 'g', type: 'group', layout: { x: 0, y: 0, w: 400, h: 400 }, children: [{ id: 'in', type: 'shape', layout: { x: 0, y: 0, w: 100, h: 100 }, props: {} }] }], beats: [] })
    expect(error(d, 'triggers.setClick', { objectId: 'in', mode: 'replay' })).toMatch(/clicked through their group/)
  })
})

// Spec A4 rule M1, cleanup C3.2: two animations on one property of one object in one click or trigger are reported
// (at the same time or one after the other: playback can do neither, see e2e/sameprop), never refused.
describe('motion clashes (C3.2)', () => {
  const move = (id: string, at: number, x: number) => ({ id, target: 'card', clip: 'change', at, ms: 500, set: { 'layout.x': x } })
  it('two moves of one object at the same time, on one click', () => {
    const d = deckWith({ beats: [{ id: 'c1', items: [move('m1', 0, 300), move('m2', 200, 600)] }] })
    expect(motionClashes(slideOf(d), d)).toEqual([{ where: 'click 1', target: 'card', properties: ['left'], items: ['m1', 'm2'] }])
  })
  it('one after the other too', () => {
    const d = deckWith({ beats: [{ id: 'c1', items: [move('m1', 0, 300), move('m2', 2000, 600)] }] })
    expect(motionClashes(slideOf(d), d)).toEqual([{ where: 'click 1', target: 'card', properties: ['left'], items: ['m1', 'm2'] }])
  })
  it('two objects, and different clicks, are fine', () => {
    const fade = { id: 'f', target: 'late', clip: 'fade-in', at: 0 }
    const one = deckWith({ beats: [{ id: 'c1', items: [move('m1', 0, 300), fade] }] })
    expect(motionClashes(slideOf(one), one)).toEqual([])
    const d = deckWith({ beats: [{ id: 'c1', items: [move('m1', 0, 300)] }, { id: 'c2', items: [move('m2', 0, 600)] }] })
    expect(motionClashes(slideOf(d), d)).toEqual([])
  })
  it('two change items on one object that set different properties are fine: each moves only its own set', () => {
    const colour = { id: 'col', target: 'card', clip: 'change', at: 1000, ms: 500, set: { 'props.fill': '#00ff00' } }
    const d = deckWith({ beats: [{ id: 'c1', items: [move('m1', 0, 300), colour] }] })
    expect(motionClashes(slideOf(d), d)).toEqual([])
  })
  it('in a trigger too', () => {
    const d = deckWith({ triggers: [{ id: 't', on: { open: true }, items: [{ id: 'p1', target: 'card', clip: 'pulse', at: 0 }, { id: 'p2', target: 'card', clip: 'pulse', at: 2000 }] }] })
    const found = motionClashes(slideOf(d), d)
    expect(found.map((k) => [k.where, k.items.join()])).toEqual([['when the slide opens', 'p1,p2']])
  })
  it('check_slide reports it as a problem, once per pair; since spec A4 (rule M1) a command can no longer add one', () => {
    const one = deckWith({ beats: [{ id: 'c1', items: [{ ...move('m1', 0, 300), set: { 'layout.x': 300, 'props.opacity': 0.5 } }] }] })
    const second = { target: 'card', clip: 'change', at: 1000, ms: 500, set: { 'layout.x': 600, 'props.opacity': 0.2 } }
    expect(error(one, 'motion.add', { click: 1, item: second })).toBe('On click 1, "Change" (m1) and "Change" (card-change) would both change the position and opacity of Rectangle. One property has one animation per click or trigger: to change it in several stretches, use one change with keys.')
    // A deck that already has such a pair (an older file) opens, and check_slide names it.
    const d = deckWith({ beats: [{ id: 'c1', items: [{ ...move('m1', 0, 300), set: { 'layout.x': 300, 'props.opacity': 0.5 } }, { id: 'm2', ...second }] }] })
    const p = checkSlide(d, slideOf(d)).filter((x) => x.kind === 'motionClash')
    expect(p.map((x) => [x.id, x.advice ?? false])).toEqual([['card', false]])
    expect(p[0]!.message).toMatch(/^On click 1, two animations \(m1 and .+\) change the position and opacity of the rect shape; only the second plays, from where the click starts\. To change it in several stretches, use one change clip with keys/)
  })
})

// Spec A4, decisions after the builder's review (2): a click's change plays only its own set, as in a trigger.
describe('clickEnds: a change moves what it sets', () => {
  it('two changes of one object on one click: each goes from before the click to its own set', () => {
    const d = deckWith({ beats: [{ id: 'c1', items: [{ id: 'mv', target: 'card', clip: 'change', at: 0, set: { 'layout.x': 300 } }, { id: 'col', target: 'card', clip: 'change', at: 500, set: { 'props.fill': '#00ff00' } }] }] })
    const s = slideOf(d)
    const [mv, col] = s.beats[0]!.items
    const a = clickEnds(s, 1, mv!)
    const b = clickEnds(s, 1, col!)
    expect([a.from?.type === 'shape' && a.from.layout.x, a.to?.type === 'shape' && a.to.layout.x, a.to?.type === 'shape' && a.to.props.fill]).toEqual([100, 300, '#112233'])
    expect([b.to?.type === 'shape' && b.to.layout.x, b.to?.type === 'shape' && b.to.props.fill]).toEqual([100, '#00ff00'])
    // What the slide looks like after the click is unchanged: both sets, in list order.
    const after = stateAt(s, 1).find((c) => c.id === 'card')
    expect([after?.type === 'shape' && after.layout.x, after?.type === 'shape' && after.props.fill]).toEqual([300, '#00ff00'])
  })
  it('an object that comes in on the click plays from nothing to how it is after', () => {
    const d = deckWith()
    const s = slideOf(d)
    expect(clickEnds(s, 1, s.beats[0]!.items[0]!)).toEqual({ from: null, to: stateAt(s, 1).find((c) => c.id === 'late') })
  })
})

// Spec A4 rule S3 (an object has at most one enter and one exit), as triggers behave TODAY. KNOWN GAP, PINNED ON
// PURPOSE: motionProblem enforces S3 for click steps only; triggerProblem lets a trigger bring in an object that also
// comes in on a click step, and lets one trigger bring it in twice. A4 adds the rule; then these become refusals.
describe('S3 today: enters in triggers are not limited', () => {
  const fade = (id: string) => ({ id, target: 'late', clip: 'fade-in', at: 0 })
  it('a click trigger may bring in an object that also appears on click 1', () => {
    const d = deckWith({ triggers: [{ id: 't', on: { click: 'card' }, mode: 'toggle', items: [fade('t-in')] }] })
    expect(triggerProblem(slideOf(d), d)).toBeNull()
    // Before click 1 the trigger is what would bring it in; from click 1 on the click step already has.
    expect(enteringByTrigger(slideOf(d), 0)).toEqual(['late'])
    expect(enteringByTrigger(slideOf(d), 1)).toEqual([])
  })
  it('one trigger may bring the same object in twice', () => {
    const d = deckWith({ triggers: [{ id: 't', on: { click: 'card' }, mode: 'toggle', items: [fade('a'), { ...fade('b'), at: 400 }] }] })
    expect(triggerProblem(slideOf(d), d)).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import { CLIPS, clipDef, EASES, NO_LIB, type ClipDef } from '@core/clips'
import { runCommand, runCommandAt } from '@core/commands'
import { boundsOf } from '@core/geometry'
import {
  appearsOn,
  badgeOf,
  beatLength,
  changedPaths,
  changesOn,
  clickCount,
  delayFor,
  itemLength,
  paragraphEnter,
  startsOf,
  editTarget,
  insertBeat,
  isVisibleAt,
  keyframesFor,
  leavesOn,
  motionProblem,
  moveItem,
  objectAt,
  recordEdits,
  removeBeat,
  setAppears,
  settleMotion,
  stateAt,
  viewAt
} from '@core/motion'
import { getPath } from '@core/paths'
import { parseDeck, SCHEMA_VERSION, serializeDeck, type ClipUse, type Component, type Deck, type Layout, type Slide } from '@core/schema'

/** A deck with one slide: a box, a circle, a label, a line, a picture-less group and a list of four points. */
function deckWith(beats: unknown[], extra: Record<string, unknown> = {}): Deck {
  const r = parseDeck(
    JSON.stringify({
      schemaVersion: 6,
      title: 'Motion',
      slides: [
        {
          id: 's',
          components: [
            { id: 'box', type: 'shape', layout: { x: 100, y: 100, w: 200, h: 100 }, props: { fill: '#112233', stroke: { color: '#000000', width: 4 } } },
            { id: 'dot', type: 'shape', layout: { x: 500, y: 100, w: 100, h: 100 }, props: { shape: 'ellipse' } },
            { id: 'label', type: 'text', layout: { x: 100, y: 400, w: 400, h: 80 }, props: { content: [{ type: 'p', runs: [{ text: 'Agent' }] }] } },
            { id: 'arrow', type: 'line', props: { points: [[300, 150], [500, 150]], endCap: 'arrow' } },
            {
              id: 'pair',
              type: 'group',
              layout: { x: 800, y: 100, w: 300, h: 100 },
              children: [
                { id: 'p1', type: 'shape', layout: { x: 0, y: 0, w: 100, h: 100 }, props: {} },
                { id: 'p2', type: 'shape', layout: { x: 200, y: 0, w: 100, h: 100 }, props: {} }
              ]
            },
            {
              id: 'list',
              type: 'text',
              layout: { x: 100, y: 600, w: 800, h: 300 },
              props: { content: ['one', 'two', 'three', 'four'].map((text) => ({ type: 'p', list: 'bullet', runs: [{ text }] })), ...extra }
            }
          ],
          beats
        }
      ]
    })
  )
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const item = (id: string, target: string, clip: string, more: Partial<ClipUse> = {}): Record<string, unknown> => ({ id, target, clip, ...more })
const slideWith = (beats: unknown[], extra?: Record<string, unknown>): Slide => deckWith(beats, extra).slides[0]!
const ids = (list: Component[]): string[] => list.map((c) => c.id)
const of = (slide: Slide, id: string): Component => slide.components.find((c) => c.id === id)!

describe('the state of a slide after a click', () => {
  const slide = slideWith([
    { id: 'c1', items: [item('i1', 'box', 'fade-in')] },
    { id: 'c2', items: [item('i2', 'dot', 'appear'), item('i3', 'box', 'change', { set: { 'layout.x': 300, 'props.fill': '#ff0000' } })] },
    { id: 'c3', items: [item('i4', 'box', 'change', { set: { 'layout.x': 700 } }), item('i5', 'dot', 'fade-out'), item('i6', 'label', 'pulse')] }
  ])

  it('leaves out what has not appeared yet and what has left', () => {
    expect(ids(stateAt(slide, 0))).toEqual(['label', 'arrow', 'pair', 'list'])
    expect(ids(stateAt(slide, 1))).toEqual(['box', 'label', 'arrow', 'pair', 'list'])
    expect(ids(stateAt(slide, 2))).toEqual(['box', 'dot', 'label', 'arrow', 'pair', 'list'])
    expect(ids(stateAt(slide, 3))).toEqual(['box', 'label', 'arrow', 'pair', 'list'])
    expect(clickCount(slide)).toBe(3)
  })

  it('applies changes in click order, each value replacing the one before', () => {
    const at = (s: number): Component => stateAt(slide, s).find((c) => c.id === 'box')!
    expect(boundsOf(at(1)).x).toBe(100)
    expect(boundsOf(at(2)).x).toBe(300)
    expect(getPath(at(2), 'props.fill')).toBe('#ff0000')
    expect(boundsOf(at(3)).x).toBe(700)
    expect(getPath(at(3), 'props.fill')).toBe('#ff0000')
    // The object itself is untouched.
    expect(boundsOf(of(slide, 'box')).x).toBe(100)
  })

  it('two changes on one click apply in list order', () => {
    const s = slideWith([{ id: 'c1', items: [item('a', 'box', 'change', { set: { 'layout.x': 1 } }), item('b', 'box', 'change', { set: { 'layout.x': 2 } })] }])
    expect(boundsOf(stateAt(s, 1)[0]!).x).toBe(2)
  })

  it('an emphasis changes nothing', () => {
    expect(stateAt(slide, 3).find((c) => c.id === 'label')).toEqual(of(slide, 'label'))
  })

  it('says when an object appears, changes and leaves', () => {
    expect([appearsOn(slide, 'box'), appearsOn(slide, 'dot'), appearsOn(slide, 'label')]).toEqual([1, 2, 0])
    expect([leavesOn(slide, 'box'), leavesOn(slide, 'dot')]).toEqual([null, 3])
    expect(changesOn(slide, 'box')).toEqual([2, 3])
    expect(isVisibleAt(slide, 'dot', 2)).toBe(true)
    expect(isVisibleAt(slide, 'dot', 3)).toBe(false)
    expect(badgeOf(slide, 'box')).toEqual({ appears: 1, later: 3, title: 'Appears on click 1. Changes on click 2, 3' })
    expect(badgeOf(slide, 'dot')).toEqual({ appears: 2, later: 3, title: 'Appears on click 2. Leaves on click 3' })
    expect(badgeOf(slide, 'arrow')).toBeNull()
  })

  it('the editor sees every object, also those not on the slide, as they are after the click', () => {
    const view = viewAt(slide, 2)
    expect(ids(view.components)).toEqual(ids(slide.components))
    expect(boundsOf(of(view, 'box')).x).toBe(300)
    expect(viewAt(slide, 0)).toBe(slide)
  })
})

describe('bullets one by one', () => {
  it('a text box that shows its paragraphs one by one takes one click per paragraph from the click it appears on', () => {
    const s = slideWith([], { reveal: 'paragraphs' })
    expect(clickCount(s)).toBe(3)
    const shown = (n: number): number => (stateAt(s, n).find((c) => c.id === 'list') as { props: { content: unknown[] } }).props.content.length
    expect([0, 1, 2, 3].map(shown)).toEqual([1, 2, 3, 4])
  })

  it('counts from the click the box appears on, and other objects keep their clicks', () => {
    const s = slideWith([{ id: 'c1', items: [item('i', 'box', 'appear')] }, { id: 'c2', items: [item('j', 'list', 'appear')] }], { reveal: 'paragraphs' })
    expect(clickCount(s)).toBe(5)
    expect(ids(stateAt(s, 1))).not.toContain('list')
    const shown = (n: number): number => (stateAt(s, n).find((c) => c.id === 'list') as { props: { content: unknown[] } }).props.content.length
    expect([2, 3, 4, 5].map(shown)).toEqual([1, 2, 3, 4])
    // The editor works on the whole text.
    expect((of(viewAt(s, 2), 'list') as { props: { content: unknown[] } }).props.content.length).toBe(4)
  })

  it('switching it on for a box that is there from Start moves the box to click 1: four paragraphs, four clicks, one undo step', () => {
    const d: Deck = { ...deckWith([]) }
    const r = runCommand(d, 'objects.update', { slideId: 's', ids: ['list'], patch: [{ path: 'props.reveal', value: 'paragraphs' }] })
    if (!r.ok) throw new Error(r.error)
    const s = r.deck.slides[0]!
    expect(appearsOn(s, 'list')).toBe(1)
    expect(clickCount(s)).toBe(4)
    const shown = (n: number): number => (stateAt(s, n).find((c) => c.id === 'list') as { props: { content: unknown[] } } | undefined)?.props.content.length ?? 0
    expect([0, 1, 2, 3, 4].map(shown)).toEqual([0, 1, 2, 3, 4])
    expect(motionProblem(s, NO_LIB)).toBeNull()
    // A box that already comes in on a click keeps it, and switching off moves nothing.
    const on2 = deckWith([{ id: 'c1', items: [] }, { id: 'c2', items: [item('j', 'list', 'fade-in')] }])
    const kept = runCommand(on2, 'objects.update', { slideId: 's', ids: ['list'], patch: [{ path: 'props.reveal', value: 'paragraphs' }] })
    if (!kept.ok) throw new Error(kept.error)
    expect(appearsOn(kept.deck.slides[0]!, 'list')).toBe(2)
    const off = runCommand(r.deck, 'objects.update', { slideId: 's', ids: ['list'], patch: [{ path: 'props.reveal', value: 'all' }] })
    if (!off.ok) throw new Error(off.error)
    expect(appearsOn(off.deck.slides[0]!, 'list')).toBe(1)
  })
})

// Format 3 and format 5 (HTML decks, which only changed the number) both still have `step` on objects. 4 was never used.
describe.each([3, 5])('opening a presentation from before clicks were lists (format %i)', (format) => {
  const old = {
    schemaVersion: format,
    title: 'Old',
    slides: [
      {
        id: 's1',
        components: [
          { id: 'a', type: 'shape', layout: { x: 0, y: 0, w: 10, h: 10 }, step: 0, props: {} },
          { id: 'b', type: 'shape', layout: { x: 0, y: 0, w: 10, h: 10 }, step: 3, props: {} },
          { id: 'c', type: 'shape', layout: { x: 0, y: 0, w: 10, h: 10 }, step: 1, props: {} },
          { id: 'd', type: 'shape', layout: { x: 0, y: 0, w: 10, h: 10 }, step: 3, props: {} },
          { id: 'g', type: 'group', step: 1, layout: { x: 0, y: 0, w: 10, h: 10 }, children: [{ id: 'k', type: 'shape', step: 5, layout: { x: 0, y: 0, w: 10, h: 10 }, props: {} }] }
        ]
      },
      { id: 's2', components: [{ id: 'e', type: 'shape', layout: { x: 0, y: 0, w: 10, h: 10 }, props: {} }] }
    ]
  }

  it('an object with step n appears on click n, and unused numbers become empty clicks', () => {
    const r = parseDeck(JSON.stringify(old))
    if (!r.ok) throw new Error(r.error)
    const s = r.deck.slides[0]!
    expect(r.deck.schemaVersion).toBe(SCHEMA_VERSION)
    expect(s.beats.map((b) => b.items.map((i) => `${i.target}:${i.clip}`))).toEqual([['c:appear', 'g:appear'], [], ['b:appear', 'd:appear']])
    expect(s.components.every((c) => !('step' in c))).toBe(true)
    expect(r.deck.slides[1]!.beats).toEqual([])
    expect(r.deck.clips).toEqual([])
    expect(motionProblem(s, NO_LIB)).toBeNull()
  })

  it('shows exactly what it showed before on every click', () => {
    const r = parseDeck(JSON.stringify(old))
    if (!r.ok) throw new Error(r.error)
    const s = r.deck.slides[0]!
    const before = (n: number): string[] => old.slides[0]!.components.filter((c) => ((c as { step?: number }).step ?? 0) <= n).map((c) => c.id)
    for (let n = 0; n <= 3; n++) expect(ids(stateAt(s, n))).toEqual(before(n))
    expect(clickCount(s)).toBe(3)
  })

  it('is written as format 6 and reads back the same', () => {
    const r = parseDeck(JSON.stringify(old))
    if (!r.ok) throw new Error(r.error)
    const again = parseDeck(serializeDeck(r.deck))
    expect(again).toEqual(r)
    expect(serializeDeck(r.deck)).not.toContain('"step"')
  })
})

describe('adding, removing and moving clicks', () => {
  const slide = slideWith([
    { id: 'c1', items: [item('i1', 'box', 'change', { set: { 'layout.x': 300 } })] },
    { id: 'c2', items: [item('i2', 'box', 'change', { set: { 'layout.y': 500, 'layout.x': 400 } }), item('i3', 'dot', 'appear'), item('i4', 'label', 'pulse')] },
    { id: 'c3', items: [item('i5', 'box', 'change', { set: { 'props.fill': '#00ff00' } })] }
  ])

  it('a new click is empty and pushes the later ones back', () => {
    const s = insertBeat(slide, 1, 'new')
    expect(s.beats.map((b) => b.id)).toEqual(['c1', 'new', 'c2', 'c3'])
    expect(stateAt(s, 2)).toEqual(stateAt(slide, 1))
    expect(stateAt(s, 4)).toEqual(stateAt(slide, 3))
    expect(insertBeat(slide, 99, 'end').beats.at(-1)!.id).toBe('end')
  })

  it('removing a click moves what it changed to the click before, so later clicks end the same', () => {
    const s = removeBeat(slide, 1)
    expect(s.beats.map((b) => b.id)).toEqual(['c1', 'c3'])
    // One change item on click 1 now, with both sets merged; the later value wins.
    expect(s.beats[0]!.items).toHaveLength(1)
    expect(s.beats[0]!.items[0]!.set).toEqual({ 'layout.x': 400, 'layout.y': 500 })
    const box = (x: Slide, n: number): Component => stateAt(x, n).find((c) => c.id === 'box')!
    expect(box(s, 1)).toEqual(box(slide, 2))
    expect(box(s, 2)).toEqual(box(slide, 3))
    // Its other animations go: the dot is there from the start now.
    expect(appearsOn(s, 'dot')).toBe(0)
    expect(motionProblem(s, NO_LIB)).toBeNull()
  })

  it('removing the first click writes what it changed onto the object', () => {
    const s = removeBeat(slide, 0)
    expect(boundsOf(of(s, 'box')).x).toBe(300)
    expect(stateAt(s, 1).find((c) => c.id === 'box')).toEqual(stateAt(slide, 2).find((c) => c.id === 'box'))
    expect(removeBeat(slide, 7)).toBe(slide)
  })

  it('a change moves to a click without one as it is', () => {
    const s = removeBeat(insertBeat(slide, 1, 'gap'), 2)
    expect(s.beats[1]!.items.map((i) => i.id)).toEqual(['i2'])
  })

  it('moves an animation to another click and place', () => {
    const s = moveItem(slide, 'i4', 1, 0)
    expect(s.beats[0]!.items.map((i) => i.id)).toEqual(['i4', 'i1'])
    expect(s.beats[1]!.items.map((i) => i.id)).toEqual(['i2', 'i3'])
    expect(moveItem(slide, 'i4', 9, 0)).toBe(slide)
    expect(moveItem(slide, 'nope', 1, 0)).toBe(slide)
  })

  it('setting when objects appear moves their entrance, adds clicks, and drops a click left empty at the end', () => {
    let s = setAppears(slideWith([]), ['box', 'dot'], 2)
    expect(s.beats.map((b) => b.items.map((i) => i.target))).toEqual([[], ['box', 'dot']])
    s = setAppears(s, ['box'], 1)
    expect([appearsOn(s, 'box'), appearsOn(s, 'dot'), s.beats.length]).toEqual([1, 2, 2])
    s = setAppears(s, ['dot'], 1)
    expect(s.beats).toHaveLength(1)
    s = setAppears(s, ['box', 'dot'], 0)
    expect(s.beats).toEqual([])
    // An entrance keeps its animation when it moves.
    const fly = setAppears(slideWith([{ id: 'c1', items: [item('f', 'box', 'fly-in', { params: { direction: 'top' } })] }]), ['box'], 3)
    expect(fly.beats[2]!.items[0]).toMatchObject({ id: 'f', clip: 'fly-in', params: { direction: 'top' } })
  })
})

describe('where an edit goes while a click is selected', () => {
  const slide = slideWith([{ id: 'c1', items: [item('i1', 'box', 'appear')] }, { id: 'c2', items: [item('i2', 'dot', 'appear')] }, { id: 'c3', items: [item('i3', 'label', 'disappear')] }])
  const all = ['layout.x', 'layout.y', 'layout.w', 'layout.h', 'rotation', 'props.opacity', 'props.fill', 'props.stroke.color', 'props.color', 'props.points']
  const other = ['props.content', 'props.fontSize', 'props.shape', 'props.padding', 'props.stroke.width', 'name', 'locked', 'hidden']

  it('with Start selected everything belongs to the object', () => {
    expect(editTarget(slide, 'label', 0, [...all, ...other])).toEqual({ base: [...all, ...other], record: [] })
  })
  it('an object that is not on the slide at that click (a ghost) is edited itself', () => {
    expect(editTarget(slide, 'dot', 1, all)).toEqual({ base: all, record: [] })
    expect(editTarget(slide, 'label', 3, all)).toEqual({ base: all, record: [] })
  })
  it('an object that appears on that click is edited itself', () => {
    expect(editTarget(slide, 'dot', 2, all)).toEqual({ base: all, record: [] })
  })
  it('an object that was already there: what can animate is recorded on the click, the rest belongs to the object', () => {
    // Only a line has end points, so on a box "props.points" belongs to the object (it never changes there).
    expect(editTarget(slide, 'box', 2, [...all, ...other])).toEqual({ base: ['props.points', ...other], record: all.filter((p) => p !== 'props.points') })
    expect(editTarget(slide, 'label', 1, ['layout.x', 'props.content'])).toEqual({ base: ['props.content'], record: ['layout.x'] })
  })

  it('finds what differs between two versions of an object', () => {
    const box = of(slide, 'box') as Component & { type: 'shape' }
    const moved = { ...box, layout: { ...box.layout, x: 5 }, rotation: 20, props: { ...(box as { props: Record<string, unknown> }).props, fill: '#fff', stroke: { color: '#f00', width: 4, dash: 'solid' } } } as Component
    expect(changedPaths(box, moved).sort()).toEqual(['layout.x', 'props.fill', 'props.stroke.color', 'rotation'])
    expect(changedPaths(box, box)).toEqual([])
    const arrow = of(slide, 'arrow') as Component & { props: { points: number[][] } }
    const shifted = { ...arrow, props: { ...arrow.props, points: [[310, 170], [510, 170]] } } as Component
    expect(changedPaths(arrow, shifted).sort()).toEqual(['layout.x', 'layout.y'])
    const flipped = { ...arrow, props: { ...arrow.props, points: [[500, 150], [300, 150]] } } as Component
    expect(changedPaths(arrow, flipped)).toEqual(['props.points'])
  })
})

describe('editing with a click selected (recordEdits and runCommandAt)', () => {
  const deck = deckWith([{ id: 'c1', items: [item('i1', 'dot', 'appear')] }, { id: 'c2', items: [] }])
  const at2 = { slideId: 's', click: 2 }
  const run = (d: Deck, at: { slideId: string; click: number }, id: string, params: unknown): Deck => {
    const r = runCommandAt(d, at, id, params)
    if (!r.ok) throw new Error(r.error)
    return r.deck
  }

  it('moving an object that was already there becomes a change on that click', () => {
    const d = run(deck, at2, 'objects.move', { slideId: 's', ids: ['box'], dx: 50, dy: 0 })
    const s = d.slides[0]!
    expect(boundsOf(of(s, 'box')).x).toBe(100)
    expect(s.beats[1]!.items).toEqual([{ id: 'box-change', target: 'box', clip: 'change', at: 0, set: { 'layout.x': 150 } }])
    expect(boundsOf(stateAt(s, 1).find((c) => c.id === 'box')!).x).toBe(100)
    expect(boundsOf(stateAt(s, 2).find((c) => c.id === 'box')!).x).toBe(150)
  })

  it('a second edit on the same click goes into the same change, and starts from what the click shows', () => {
    let d = run(deck, at2, 'objects.move', { slideId: 's', ids: ['box'], dx: 50, dy: 0 })
    d = run(d, at2, 'objects.move', { slideId: 's', ids: ['box'], dx: 50, dy: 30 })
    d = run(d, at2, 'objects.update', { slideId: 's', ids: ['box'], patch: [{ path: 'props.fill', value: '#ffaa00' }] })
    expect(d.slides[0]!.beats[1]!.items).toEqual([{ id: 'box-change', target: 'box', clip: 'change', at: 0, set: { 'layout.x': 200, 'layout.y': 130, 'props.fill': '#ffaa00' } }])
  })

  it('words and style belong to the object on every click, also when a position is recorded in the same edit', () => {
    const d = run(deck, at2, 'objects.update', { slideId: 's', ids: ['label'], patch: [{ path: 'props.fontSize', value: 64 }, { path: 'layout.y', value: 450 }] })
    const s = d.slides[0]!
    expect(getPath(of(s, 'label'), 'props.fontSize')).toBe(64)
    expect(boundsOf(of(s, 'label')).y).toBe(400)
    expect(s.beats[1]!.items[0]!.set).toEqual({ 'layout.y': 450 })
  })

  it('G1: the height of a box that grows with its text is never recorded on a click; a drag that turns growing off is', () => {
    const grow = run(deck, { slideId: 's', click: 0 }, 'objects.update', { slideId: 's', ids: ['label'], patch: [{ path: 'props.autofit', value: 'grow' }] })
    const h0 = boundsOf(of(grow.slides[0]!, 'label')).h
    // Typing three lines on click 2: the box is taller on every click, and click 2 has nothing.
    const typed = run(grow, at2, 'objects.update', { slideId: 's', ids: ['label'], patch: [{ path: 'layout.h', value: h0 + 120 }] })
    let s = typed.slides[0]!
    expect(boundsOf(of(s, 'label')).h).toBe(h0 + 120)
    expect(s.beats[1]!.items).toEqual([])
    for (const k of [0, 1, 2]) expect(boundsOf(stateAt(s, k).find((c) => c.id === 'label')!).h).toBe(h0 + 120)
    // A side-handle resize on click 2: the width is recorded, the height that follows the text is not.
    const wider = run(typed, at2, 'objects.update', { slideId: 's', ids: ['label'], patch: [{ path: 'layout.w', value: 500 }, { path: 'layout.h', value: h0 + 60 }] })
    s = wider.slides[0]!
    expect(s.beats[1]!.items.map((i) => i.set)).toEqual([{ 'layout.w': 500 }])
    expect(boundsOf(of(s, 'label')).h).toBe(h0 + 60)
    // A top/bottom drag turns growing off (on every click) and its height is recorded as before.
    const dragged = run(typed, at2, 'objects.update', { slideId: 's', ids: ['label'], patch: [{ path: 'props.autofit', value: 'none' }, { path: 'layout.h', value: h0 + 300 }] })
    s = dragged.slides[0]!
    expect(getPath(of(s, 'label'), 'props.autofit')).toBe('none')
    expect(s.beats[1]!.items.map((i) => i.set)).toEqual([{ 'layout.h': h0 + 300 }])
  })

  it('an object that appears on that click, or is not there yet, is changed itself', () => {
    const on1 = run(deck, { slideId: 's', click: 1 }, 'objects.move', { slideId: 's', ids: ['dot'], dx: 10, dy: 0 })
    expect(boundsOf(of(on1.slides[0]!, 'dot')).x).toBe(510)
    expect(on1.slides[0]!.beats[0]!.items).toHaveLength(1)
    const later = deckWith([{ id: 'c1', items: [] }, { id: 'c2', items: [item('i', 'dot', 'appear')] }])
    const ghost = run(later, { slideId: 's', click: 1 }, 'objects.move', { slideId: 's', ids: ['dot'], dx: 10, dy: 0 })
    expect(boundsOf(of(ghost.slides[0]!, 'dot')).x).toBe(510)
    expect(ghost.slides[0]!.beats[0]!.items).toEqual([])
  })

  it('a group moves as one, and resizing it is recorded without touching its children', () => {
    const d = run(deck, at2, 'objects.update', { slideId: 's', ids: ['pair'], patch: [{ path: 'layout.w', value: 600 }] })
    const s = d.slides[0]!
    expect(of(s, 'pair')).toEqual(of(deck.slides[0]!, 'pair'))
    expect(s.beats[1]!.items[0]!.set).toEqual({ 'layout.w': 600 })
    const shown = stateAt(s, 2).find((c) => c.id === 'pair') as Component & { children: Component[] }
    expect(boundsOf(shown.children[1]!)).toEqual({ x: 400, y: 0, w: 200, h: 100 })
  })

  it('new objects appear on that click', () => {
    const r = runCommandAt(deck, at2, 'objects.add', { slideId: 's', objects: [{ type: 'shape', layout: { x: 0, y: 0, w: 50, h: 50 }, props: {} }] })
    if (!r.ok) throw new Error(r.error)
    const id = (r.result as { ids: string[] }).ids[0]!
    expect(appearsOn(r.deck.slides[0]!, id)).toBe(2)
    expect(motionProblem(r.deck.slides[0]!, NO_LIB)).toBeNull()
  })

  it('deleting takes the animations along, and stacking order is kept', () => {
    let d = run(deck, at2, 'objects.delete', { slideId: 's', ids: ['dot'] })
    expect(d.slides[0]!.beats[0]!.items).toEqual([])
    d = run(d, at2, 'objects.reorder', { slideId: 's', ids: ['box'], to: 'front' })
    expect(ids(d.slides[0]!.components).at(-1)).toBe('box')
    expect(d.slides[0]!.beats[1]!.items).toEqual([])
  })

  it('with Start selected, on another slide or inside a group the command runs as usual', () => {
    const plain = runCommand(deck, 'objects.move', { slideId: 's', ids: ['box'], dx: 50, dy: 0 })
    expect(runCommandAt(deck, { slideId: 's', click: 0 }, 'objects.move', { slideId: 's', ids: ['box'], dx: 50, dy: 0 })).toEqual(plain)
    expect(runCommandAt(deck, { slideId: 'other', click: 2 }, 'objects.move', { slideId: 's', ids: ['box'], dx: 50, dy: 0 })).toEqual(plain)
  })

  it('an edit inside a group changes the group itself on every click, and records nothing', () => {
    const plain = runCommand(deck, 'objects.move', { slideId: 's', groupId: 'pair', ids: ['p1'], dx: 0, dy: 10 })
    expect(runCommandAt(deck, at2, 'objects.move', { slideId: 's', groupId: 'pair', ids: ['p1'], dx: 0, dy: 10 })).toEqual(plain)
  })

  it('inside a group that a click made twice as wide, an object lands where it was put on that click', () => {
    // On click 2 the group is 600 wide instead of 300, so what is inside is drawn twice as wide.
    const wide = run(deck, at2, 'objects.update', { slideId: 's', ids: ['pair'], patch: [{ path: 'layout.w', value: 600 }] })
    const kids = (sl: Slide, click: number): Layout[] => (stateAt(sl, click).find((c) => c.id === 'pair') as Component & { children: Component[] }).children.map(boundsOf)
    expect(kids(wide.slides[0]!, 2)).toEqual([{ x: 0, y: 0, w: 200, h: 100 }, { x: 400, y: 0, w: 200, h: 100 }])
    // Move the first object 100 to the right as shown on click 2: half of that in the group as it is stored.
    const moved = run(wide, at2, 'objects.move', { slideId: 's', groupId: 'pair', ids: ['p1'], dx: 100, dy: 0 })
    const s = moved.slides[0]!
    expect(kids(s, 2)).toEqual([{ x: 0, y: 0, w: 200, h: 100 }, { x: 300, y: 0, w: 200, h: 100 }])
    expect(kids(s, 0)).toEqual([{ x: 0, y: 0, w: 100, h: 100 }, { x: 150, y: 0, w: 100, h: 100 }])
    // The group's box follows what is inside it, at its stored size and on the click.
    expect(boundsOf(of(s, 'pair'))).toEqual({ x: 850, y: 100, w: 250, h: 100 })
    expect(boundsOf(stateAt(s, 2).find((c) => c.id === 'pair')!)).toEqual({ x: 900, y: 100, w: 500, h: 100 })
    expect(motionProblem(s, NO_LIB)).toBeNull()
    // Typing a position for an object inside works the same way.
    const typed = run(wide, at2, 'objects.update', { slideId: 's', groupId: 'pair', ids: ['p2'], patch: [{ path: 'layout.y', value: 50 }] })
    expect(kids(typed.slides[0]!, 2)[1]).toEqual({ x: 400, y: 50, w: 200, h: 100 })
    expect(kids(typed.slides[0]!, 0)[1]).toEqual({ x: 200, y: 50, w: 100, h: 100 })
  })

  it('an edit that changes nothing changes nothing', () => {
    const s = deck.slides[0]!
    expect(recordEdits(s, 2, viewAt(s, 2))).toEqual(s)
  })
})

describe('clicks follow the objects', () => {
  const deck = deckWith([
    { id: 'c1', items: [item('i1', 'box', 'fade-in'), item('i2', 'pair', 'fly-in')] },
    { id: 'c2', items: [item('i3', 'dot', 'zoom-in'), item('i4', 'box', 'pulse'), item('i5', 'pair', 'fade-out')] }
  ])
  const run = (d: Deck, id: string, params: unknown): Deck => {
    const r = runCommand(d, id, params)
    if (!r.ok) throw new Error(r.error)
    return r.deck
  }

  it('a group appears when its earliest member did, with that member’s animation; the members’ other animations go', () => {
    const s = run(deck, 'objects.group', { slideId: 's', ids: ['box', 'dot'] }).slides[0]!
    const g = s.components.find((c) => c.type === 'group' && c.id !== 'pair')!
    expect(s.beats[0]!.items[0]).toMatchObject({ id: 'i1', target: g.id, clip: 'fade-in' })
    expect(s.beats.flatMap((b) => b.items).map((i) => i.id)).toEqual(['i1', 'i2', 'i5'])
    expect(motionProblem(s, NO_LIB)).toBeNull()
  })

  it('a group with a member that is there from the start is there from the start', () => {
    const s = run(deck, 'objects.group', { slideId: 's', ids: ['box', 'label'] }).slides[0]!
    const g = s.components.find((c) => c.type === 'group' && c.id !== 'pair')!
    expect(appearsOn(s, g.id)).toBe(0)
    expect(s.beats.flatMap((b) => b.items).map((i) => i.id)).toEqual(['i2', 'i3', 'i5'])
  })

  it('the objects of a group that is taken apart appear and leave as the group did', () => {
    const s = run(deck, 'objects.ungroup', { slideId: 's', ids: ['pair'] }).slides[0]!
    expect([appearsOn(s, 'p1'), appearsOn(s, 'p2'), leavesOn(s, 'p1'), leavesOn(s, 'p2')]).toEqual([1, 1, 2, 2])
    expect(s.beats[0]!.items.map((i) => `${i.target}:${i.clip}`)).toEqual(['box:fade-in', 'p1:fly-in', 'p2:fly-in'])
    expect(new Set(s.beats.flatMap((b) => b.items).map((i) => i.id)).size).toBe(7)
    expect(motionProblem(s, NO_LIB)).toBeNull()
  })

  it('deleting an object removes its animations', () => {
    const s = run(deck, 'objects.delete', { slideId: 's', ids: ['box'] }).slides[0]!
    expect(s.beats.flatMap((b) => b.items).map((i) => i.id)).toEqual(['i2', 'i3', 'i5'])
  })

  it('a copy of a slide plays the same clicks on its own objects', () => {
    const d = run(deck, 'slides.duplicate', { slideId: 's' })
    const [a, b] = d.slides as [Slide, Slide]
    expect(b.beats.map((x) => x.items.map((i) => i.clip))).toEqual(a.beats.map((x) => x.items.map((i) => i.clip)))
    const mine = new Set(ids(b.components))
    expect(b.beats.every((x) => x.items.every((i) => mine.has(i.target)))).toBe(true)
    expect(ids(stateAt(b, 1)).length).toBe(ids(stateAt(a, 1)).length)
  })

  it('settleMotion leaves a slide alone when nothing it animates went away', () => {
    const s = deck.slides[0]!
    const same = { ...s, components: [...s.components] }
    expect(settleMotion(s, same)).toBe(same)
  })
})

describe('the rules, through the commands', () => {
  const deck = deckWith([{ id: 'c1', items: [item('i1', 'box', 'fade-in')] }, { id: 'c2', items: [] }, { id: 'c3', items: [item('i2', 'box', 'fade-out')] }])
  const add = (click: number | 'new', it: Record<string, unknown>, d = deck): ReturnType<typeof runCommand> => runCommand(d, 'motion.add', { slideId: 's', click, item: it })
  const error = (r: ReturnType<typeof runCommand>): string => (r.ok ? 'no error' : r.error)

  it('adds an animation, on a click that exists or on a new one', () => {
    const r = add(2, { target: 'dot', clip: 'fly-in', params: { direction: 'left' } })
    if (!r.ok) throw new Error(r.error)
    expect(r.result).toEqual({ itemId: 'dot-fly-in', click: 2 })
    expect(r.deck.slides[0]!.beats[1]!.items[0]).toEqual({ id: 'dot-fly-in', target: 'dot', clip: 'fly-in', at: 0, params: { direction: 'left' } })
    const n = add('new', { target: 'label', clip: 'pulse' })
    if (!n.ok) throw new Error(n.error)
    expect(n.result).toEqual({ itemId: 'label-pulse', click: 4 })
    expect(n.deck.slides[0]!.beats).toHaveLength(4)
  })

  it('an object appears only once and leaves only once', () => {
    expect(error(add(2, { target: 'box', clip: 'appear' }))).toBe('"box" appears twice (on clicks 1 and 2). An object can appear only once.')
    expect(error(add(2, { target: 'box', clip: 'disappear' }))).toBe('"box" leaves twice (on clicks 2 and 3). An object can leave only once.')
  })

  it('it appears before it leaves', () => {
    expect(error(add(1, { target: 'dot', clip: 'fade-out' }, runCommand(deck, 'motion.appearOn', { slideId: 's', ids: ['dot'], click: 2 }).ok ? (runCommand(deck, 'motion.appearOn', { slideId: 's', ids: ['dot'], click: 2 }) as { deck: Deck }).deck : deck))).toBe(
      '"dot" would leave on click 1, before or as it appears on click 2. Make it appear first.'
    )
  })

  it('it changes or draws attention only while it is on the slide', () => {
    const moved = runCommand(deck, 'motion.move', { slideId: 's', itemId: 'i1', toClick: 2 })
    if (!moved.ok) throw new Error(moved.error)
    expect(error(add(1, { target: 'box', clip: 'pulse' }, moved.deck))).toBe('"box" is not on the slide yet on click 1: it appears on click 2.')
    expect(error(add(3, { target: 'box', clip: 'change', set: { 'layout.x': 5 } }))).toBe('"box" has left the slide by click 3: it leaves on click 3.')
    expect(add(2, { target: 'box', clip: 'change', set: { 'layout.x': 5 } }).ok).toBe(true)
  })

  it('refuses clips, clicks and objects that do not exist, in plain words', () => {
    expect(error(add(2, { target: 'box', clip: 'explode' }))).toBe('There is no clip called "explode".')
    expect(error(add(9, { target: 'dot', clip: 'appear' }))).toBe('Slide "s" has 3 clicks, so there is no click 9. Use click: "new" to add one at the end.')
    expect(error(add(2, { target: 'p1', clip: 'appear' }))).toContain('Objects inside a group are animated as one, through their group.')
    expect(error(add(2, { target: 'dot', clip: 'pulse', set: { 'layout.x': 1 } }))).toBe('Only the "change" animation can set new values ("Pulse" on click 2 has some).')
  })

  it('changes, moves and removes an animation', () => {
    let r = runCommand(deck, 'motion.update', { slideId: 's', itemId: 'i1', patch: { clip: 'fly-in', ms: 800, ease: 'bounce', at: 200, params: { direction: 'top' } } })
    if (!r.ok) throw new Error(r.error)
    expect(r.deck.slides[0]!.beats[0]!.items[0]).toEqual({ id: 'i1', target: 'box', clip: 'fly-in', at: 200, ms: 800, ease: 'bounce', params: { direction: 'top' } })
    r = runCommand(r.deck, 'motion.update', { slideId: 's', itemId: 'i1', patch: { ms: null, ease: null } })
    if (!r.ok) throw new Error(r.error)
    expect(r.deck.slides[0]!.beats[0]!.items[0]).toEqual({ id: 'i1', target: 'box', clip: 'fly-in', at: 200, params: { direction: 'top' } })
    expect(error(runCommand(deck, 'motion.update', { slideId: 's', itemId: 'i1', patch: { ease: 'wobbly' } }))).toContain('ease')
    expect(error(runCommand(deck, 'motion.update', { slideId: 's', itemId: 'i1', patch: { target: 'dot' } }))).toContain('cannot be changed')
    expect(error(runCommand(deck, 'motion.update', { slideId: 's', itemId: 'i1', patch: { clip: 'fade-out' } }))).toContain('leaves twice')
    const gone = runCommand(deck, 'motion.remove', { slideId: 's', itemId: 'i2' })
    if (!gone.ok) throw new Error(gone.error)
    expect(leavesOn(gone.deck.slides[0]!, 'box')).toBeNull()
    expect(error(runCommand(deck, 'motion.remove', { slideId: 's', itemId: 'zz' }))).toBe('Slide "s" has no animation with the id "zz".')
  })

  it('adds and deletes clicks', () => {
    const r = runCommand(deck, 'beats.insert', { slideId: 's', at: 0 })
    if (!r.ok) throw new Error(r.error)
    expect(r.result).toEqual({ click: 1 })
    expect([appearsOn(r.deck.slides[0]!, 'box'), leavesOn(r.deck.slides[0]!, 'box')]).toEqual([2, 4])
    const d = runCommand(deck, 'beats.remove', { slideId: 's', click: 2 })
    if (!d.ok) throw new Error(d.error)
    expect(d.deck.slides[0]!.beats.map((b) => b.id)).toEqual(['c1', 'c3'])
    expect(error(runCommand(deck, 'beats.remove', { slideId: 's', click: 4 }))).toContain('there is no click 4')
  })

  it('objects.add can make the new objects appear on a click', () => {
    const r = runCommand(deck, 'objects.add', { slideId: 's', click: 2, objects: [{ type: 'shape', layout: { x: 0, y: 0, w: 50, h: 50 }, props: {} }] })
    if (!r.ok) throw new Error(r.error)
    expect(appearsOn(r.deck.slides[0]!, (r.result as { ids: string[] }).ids[0]!)).toBe(2)
  })
})

describe('what a click plays', () => {
  const slide = slideWith([{ id: 'c1', items: [] }])
  const box = of(slide, 'box') as Component & { type: 'shape' }
  const arrow = of(slide, 'arrow')
  const label = of(slide, 'label')

  it('a group that changes size takes what is inside it along', () => {
    const d = runCommandAt(deckWith([{ id: 'c1', items: [] }, { id: 'c2', items: [] }]), { slideId: 's', click: 2 }, 'objects.update', { slideId: 's', ids: ['pair'], patch: [{ path: 'layout.w', value: 600 }] })
    if (!d.ok) throw new Error(d.error)
    const s2 = d.deck.slides[0]!
    const use = s2.beats[1]!.items.find((i) => i.target === 'pair')!
    const anims = keyframesFor(use, CLIPS.find((c) => c.id === 'change')!, objectAt(s2, 'pair', 1), objectAt(s2, 'pair', 2), NO_LIB)
    expect(anims.map((a) => [a.inside?.join('/') ?? '', a.css, a.keyframes.map((k) => k.value).join(' > ')])).toEqual([
      ['', 'width', '300px > 600px'],
      ['p1', 'width', '100px > 200px'],
      ['p2', 'left', '200px > 400px'],
      ['p2', 'width', '100px > 200px']
    ])
  })

  it('Pulse and Flash color run their curve once out and once back, so the peak is in the middle', () => {
    for (const id of ['pulse', 'flash-color']) {
      const def = CLIPS.find((c) => c.id === id)!
      for (const a of keyframesFor({ id: 'i', target: 'box', clip: id, at: 0, ease: 'slowDown' }, def, box, box, NO_LIB)) {
        expect(a.easing).toBe('linear')
        expect(a.keyframes.map((k) => [k.offset, k.easing])).toEqual([[0, EASES.slowDown.css], [0.5, EASES.slowDown.css], [1, undefined]])
      }
    }
  })

  it('every built-in clip, on a shape with a fill and an outline', () => {
    for (const def of CLIPS) {
      const use: ClipUse = { id: 'i', target: 'box', clip: def.id, at: 0 }
      const after = def.kind === 'change' ? ({ ...box, layout: { ...box.layout, x: 400, w: 300 }, rotation: 45, props: { ...(box as { props: object }).props, fill: 'theme:accent3', opacity: 0.5 } } as Component) : box
      const from = def.kind === 'enter' ? null : box
      const to = def.kind === 'exit' ? null : after
      expect(keyframesFor(use, def, from, to, NO_LIB)).toMatchSnapshot(def.id)
    }
  })

  it('a key is reached at its own time: the curve shapes each stretch between keys, not the clip as a whole', () => {
    // A clip of one's own with three keys and the Smooth curve: up 80 at 75% of the clip, then back.
    const hop = { id: 'c-emphasis-1', name: 'Hop', kind: 'emphasis', ms: 1000, ease: 'smooth', params: [], custom: true, tracks: [{ prop: 'y', keys: [{ t: 0, v: '$from' }, { t: 0.75, v: { $from: true, add: -80 } }, { t: 1, v: '$from' }] }] } as unknown as ClipDef
    const [a] = keyframesFor({ id: 'i', target: 'box', clip: hop.id, at: 0 }, hop, box, box, NO_LIB)
    const smooth = 'cubic-bezier(.4,0,.2,1)'
    expect(a!.easing).toBe('linear')
    expect(a!.keyframes).toEqual([{ offset: 0, value: '100px', easing: smooth }, { offset: 0.75, value: '20px', easing: smooth }, { offset: 1, value: '100px' }])
    // Played as a browser plays keyframes: where is the object at a share of the clip's time?
    const bezier = (css: string, x: number): number => {
      if (css === 'linear') return x
      const [x1, y1, x2, y2] = css.match(/-?[\d.]+/g)!.map(Number) as [number, number, number, number]
      let [lo, hi] = [0, 1]
      for (let n = 0; n < 60; n++) {
        const s = (lo + hi) / 2
        if (3 * (1 - s) ** 2 * s * x1 + 3 * (1 - s) * s * s * x2 + s ** 3 < x) lo = s
        else hi = s
      }
      const s = (lo + hi) / 2
      return 3 * (1 - s) ** 2 * s * y1 + 3 * (1 - s) * s * s * y2 + s ** 3
    }
    const topAt = (time: number): number => {
      const progress = bezier(a!.easing, time)
      let i = 0
      a!.keyframes.forEach((k, n) => { if (k.offset <= progress) i = n })
      const [k0, k1] = [a!.keyframes[i]!, a!.keyframes[Math.min(i + 1, a!.keyframes.length - 1)]!]
      if (k0 === k1) return parseFloat(String(k0.value))
      const local = bezier(k0.easing ?? 'linear', (progress - k0.offset) / (k1.offset - k0.offset))
      return parseFloat(String(k0.value)) + (parseFloat(String(k1.value)) - parseFloat(String(k0.value))) * local
    }
    expect(topAt(0.75)).toBeCloseTo(20, 6)
    expect(topAt(0)).toBeCloseTo(100, 6)
    expect(topAt(1)).toBeCloseTo(100, 6)
    // Halfway through the time of the first stretch, the object is as far as Smooth is at half its time.
    expect(topAt(0.375)).toBeCloseTo(100 - 80 * bezier(smooth, 0.5), 6)
    // With one curve over the whole clip (how it was), 75% of the time would be 96% of the way: far past the key.
    expect(bezier(smooth, 0.75)).toBeGreaterThan(0.95)
  })
  it('knobs, length, delay and curve of one use', () => {
    const fly = clipDef('fly-in', NO_LIB)!
    const a = keyframesFor({ id: 'i', target: 'box', clip: 'fly-in', at: 300, ms: 1000, ease: 'bounce', params: { direction: 'bottom', distance: 50 } }, fly, null, box, NO_LIB)
    expect(a.map((x) => x.css)).toEqual(['top', 'opacity'])
    // The curve of the use (Bounce) shapes the stretch from the first key to the last; the clip as a whole runs evenly.
    expect(a[0]!.keyframes).toEqual([{ offset: 0, value: '150px', easing: expect.stringMatching(/^linear\(/) }, { offset: 1, value: '100px' }])
    expect(a[0]).toMatchObject({ delay: 300, duration: 1000, iterations: 1, easing: 'linear' })
    // A knob with a value it cannot have falls back to the clip's own.
    expect(keyframesFor({ id: 'i', target: 'box', clip: 'fly-in', at: 0, params: { direction: 'up' } }, fly, null, box, NO_LIB)[0]!.css).toBe('left')
    const pulse = keyframesFor({ id: 'i', target: 'box', clip: 'pulse', at: 0, params: { count: 3 } }, clipDef('pulse', NO_LIB)!, box, box, NO_LIB)
    expect(pulse[0]!.iterations).toBe(3)
  })

  it('Draw runs along a line or an outline, and fades in what has neither', () => {
    const draw = clipDef('draw', NO_LIB)!
    const use: ClipUse = { id: 'i', target: 'x', clip: 'draw', at: 0 }
    expect(keyframesFor(use, draw, null, arrow, NO_LIB).map((a) => `${a.part}:${a.css}`)).toEqual(['outline:strokeDashoffset'])
    expect(keyframesFor(use, draw, null, box, NO_LIB).map((a) => `${a.part}:${a.css}`)).toEqual(['outline:strokeDashoffset'])
    expect(keyframesFor(use, draw, null, label, NO_LIB).map((a) => `${a.part}:${a.css}`)).toEqual(['box:opacity'])
  })

  it('Flash color uses whatever colour the object has', () => {
    const flash = clipDef('flash-color', NO_LIB)!
    const use: ClipUse = { id: 'i', target: 'x', clip: 'flash-color', at: 0 }
    expect(keyframesFor(use, flash, label, label, NO_LIB).map((a) => a.part)).toEqual(['text'])
    expect(keyframesFor(use, flash, arrow, arrow, NO_LIB).map((a) => a.part)).toEqual(['stroke'])
    expect(keyframesFor(use, flash, label, label, NO_LIB)[0]!.keyframes[1]!.value).toBe('theme:accent3')
  })

  it('Change animates only what differs', () => {
    const change = clipDef('change', NO_LIB)!
    const use: ClipUse = { id: 'i', target: 'box', clip: 'change', at: 0 }
    expect(keyframesFor(use, change, box, box, NO_LIB)).toEqual([])
    const moved = { ...box, layout: { ...box.layout, y: 300 } } as Component
    expect(keyframesFor(use, change, box, moved, NO_LIB)).toEqual([{ part: 'box', css: 'top', keyframes: [{ offset: 0, value: '100px' }, { offset: 1, value: '300px' }], delay: 0, duration: 600, easing: 'cubic-bezier(.4,0,.2,1)', iterations: 1 }])
  })

  it('Appear and Disappear play nothing, but wait for their moment when they start late', () => {
    expect(keyframesFor({ id: 'i', target: 'box', clip: 'appear', at: 0 }, clipDef('appear', NO_LIB)!, null, box, NO_LIB)).toEqual([])
    const late = keyframesFor({ id: 'i', target: 'box', clip: 'appear', at: 400 }, clipDef('appear', NO_LIB)!, null, box, NO_LIB)
    expect(late).toEqual([{ part: 'box', css: 'opacity', keyframes: [{ offset: 0, value: 0 }, { offset: 1, value: 1 }], delay: 400, duration: 0, easing: 'linear', iterations: 1 }])
    expect(keyframesFor({ id: 'i', target: 'box', clip: 'disappear', at: 400 }, clipDef('disappear', NO_LIB)!, box, null, NO_LIB)[0]!.keyframes.map((k) => k.value)).toEqual([1, 0])
  })

  it('a click lasts until its last animation ends', () => {
    const s = slideWith([{ id: 'c1', items: [item('a', 'box', 'fade-in'), item('b', 'dot', 'pulse', { at: 200, params: { count: 3 } }), item('c', 'label', 'appear')] }])
    expect(beatLength(s, 1, NO_LIB)).toBe(1700)
    expect(beatLength(s, 2, NO_LIB)).toBe(0)
  })

  it('an object that is not on the slide before and after plays nothing', () => {
    expect(keyframesFor({ id: 'i', target: 'box', clip: 'fade-in', at: 0 }, clipDef('fade-in', NO_LIB)!, null, null, NO_LIB)).toEqual([])
  })

  it('objectAt gives one object at a click whether it is on the slide or not', () => {
    const s = slideWith([{ id: 'c1', items: [item('a', 'box', 'appear')] }])
    expect(objectAt(s, 'box', 0)).toEqual(of(s, 'box'))
    expect(objectAt(s, 'nope', 0)).toBeNull()
  })
})

describe('part 2: leaving, the build order, paragraphs and lines', () => {
  const ok = (r: ReturnType<typeof runCommand>): Deck => {
    if (!r.ok) throw new Error(r.error)
    return r.deck
  }
  const error = (r: ReturnType<typeof runCommand>): string => (r.ok ? 'no error' : r.error)

  it('objects leave on a click, move to another one, and stay again; an object keeps its way of leaving', () => {
    const d = deckWith([{ id: 'c1', items: [] }])
    let s = ok(runCommand(d, 'motion.leaveOn', { slideId: 's', ids: ['box', 'dot'], click: 2, clip: 'fade-out' })).slides[0]!
    expect([leavesOn(s, 'box'), leavesOn(s, 'dot'), s.beats.length]).toEqual([2, 2, 2])
    expect(s.beats[1]!.items.map((i) => i.clip)).toEqual(['fade-out', 'fade-out'])
    expect(ids(stateAt(s, 2))).not.toContain('box')
    const moved = ok(runCommand({ ...d, slides: [s] }, 'motion.leaveOn', { slideId: 's', ids: ['box'], click: 1 }))
    s = moved.slides[0]!
    expect([leavesOn(s, 'box'), s.beats[0]!.items[0]!.clip]).toEqual([1, 'fade-out'])
    s = ok(runCommand(moved, 'motion.leaveOn', { slideId: 's', ids: ['box', 'dot'], click: null })).slides[0]!
    // The click that is left empty at the end goes; the first one was there before.
    expect([leavesOn(s, 'box'), leavesOn(s, 'dot'), s.beats.length]).toEqual([null, null, 1])
    expect(motionProblem(s, NO_LIB)).toBeNull()
  })

  it('leaving is refused before or on the click an object appears, and with a clip that is not a way of leaving', () => {
    const d = deckWith([{ id: 'c1', items: [] }, { id: 'c2', items: [item('i', 'dot', 'appear')] }])
    expect(error(runCommand(d, 'motion.leaveOn', { slideId: 's', ids: ['dot'], click: 2 }))).toContain('would leave on click 2')
    expect(error(runCommand(d, 'motion.leaveOn', { slideId: 's', ids: ['dot'], click: 1 }))).toContain('would leave on click 1')
    expect(error(runCommand(d, 'motion.leaveOn', { slideId: 's', ids: ['dot'], click: 3, clip: 'pulse' }))).toContain('is not a way of leaving')
    expect(runCommand(d, 'motion.leaveOn', { slideId: 's', ids: ['dot'], click: 3 }).ok).toBe(true)
  })

  it('says how each animation of a click starts, and gives the delay for "with" and "after"', () => {
    const s = slideWith([{ id: 'c1', items: [item('a', 'box', 'fade-in'), item('b', 'dot', 'fade-in'), item('c', 'label', 'pulse', { at: 500, params: { count: 2 } }), item('d', 'arrow', 'draw', { at: 1500 }), item('e', 'pair', 'fade-in', { at: 1700 })] }])
    const beat = s.beats[0]!
    expect([0, 1, 2, 3, 4].map((i) => startsOf(beat, i, NO_LIB))).toEqual(['with', 'with', 'after', 'after', 'delay'])
    expect([delayFor(beat, 0, 'after', NO_LIB), delayFor(beat, 3, 'with', NO_LIB), delayFor(beat, 3, 'after', NO_LIB), delayFor(beat, 4, 'after', NO_LIB)]).toEqual([0, 500, 1500, 2000])
    expect(itemLength(beat.items[2]!, NO_LIB)).toBe(1000)
  })

  it('stagger: the picked animations of one click start one after the other, in the order of the list', () => {
    const d = deckWith([{ id: 'c1', items: [item('a', 'box', 'fade-in', { at: 200 }), item('b', 'dot', 'fade-in'), item('c', 'label', 'pulse')] }, { id: 'c2', items: [item('z', 'arrow', 'draw')] }])
    const s = ok(runCommand(d, 'motion.stagger', { slideId: 's', itemIds: ['c', 'a'], gap: 100 })).slides[0]!
    expect(s.beats[0]!.items.map((i) => i.at)).toEqual([200, 0, 300])
    expect(error(runCommand(d, 'motion.stagger', { slideId: 's', itemIds: ['a', 'z'], gap: 100 }))).toContain('one click')
  })

  it('a paragraph that comes on a later click comes in the way its box did, and the click lasts as long', () => {
    const s = slideWith([{ id: 'c1', items: [item('j', 'list', 'fly-in', { at: 300, ms: 400 })] }], { reveal: 'paragraphs' })
    const list = of(s, 'list')
    expect(paragraphEnter(s, list, 1, NO_LIB)).toBeNull()
    expect(paragraphEnter(s, list, 2, NO_LIB)).toEqual({ item: { id: 'j', target: 'list', clip: 'fly-in', at: 0, ms: 400 }, paragraph: 1 })
    expect(paragraphEnter(s, list, 4, NO_LIB)?.paragraph).toBe(3)
    expect(paragraphEnter(s, list, 5, NO_LIB)).toBeNull()
    expect([beatLength(s, 1, NO_LIB), beatLength(s, 2, NO_LIB), beatLength(s, 5, NO_LIB)]).toEqual([700, 400, 0])
    // A box that just appears: its paragraphs just appear.
    const plain = slideWith([{ id: 'c1', items: [item('j', 'list', 'appear')] }], { reveal: 'paragraphs' })
    expect(paragraphEnter(plain, of(plain, 'list'), 2, NO_LIB)).toBeNull()
  })

  it('a line that turns or grows carries its ends; a line that only moves goes as a box does', () => {
    const def = CLIPS.find((c) => c.id === 'change')!
    const s = slideWith([{ id: 'c1', items: [] }])
    const arrow = of(s, 'arrow') as Component & { type: 'line' }
    const use: ClipUse = { id: 'i', target: 'arrow', clip: 'change', at: 0 }
    const turned = { ...arrow, props: { ...arrow.props, points: [[300, 150], [500, 400]] } } as Component
    expect(keyframesFor(use, def, arrow, turned, NO_LIB).map((a) => [a.part, a.css, a.keyframes.map((k) => k.value)])).toEqual([['line', 'points', ['[[300,150],[500,150]]', '[[300,150],[500,400]]']]])
    const moved = { ...arrow, props: { ...arrow.props, points: [[350, 250], [550, 250]] } } as Component
    expect(keyframesFor(use, def, arrow, moved, NO_LIB).map((a) => [a.part, a.css])).toEqual([['box', 'left'], ['box', 'top']])
  })

  it('a group resized on two clicks stays whole on every click after an edit inside it', () => {
    const at = (click: number): { slideId: string; click: number } => ({ slideId: 's', click })
    const run = (d: Deck, click: number, id: string, params: unknown): Deck => {
      const r = runCommandAt(d, at(click), id, params)
      if (!r.ok) throw new Error(r.error)
      return r.deck
    }
    // The pair is 300 wide; click 1 makes it 600 wide, click 2 makes it 900 wide and moves it to x 100.
    let d = deckWith([{ id: 'c1', items: [] }, { id: 'c2', items: [] }])
    d = run(d, 1, 'objects.update', { slideId: 's', ids: ['pair'], patch: [{ path: 'layout.w', value: 600 }] })
    d = run(d, 2, 'objects.update', { slideId: 's', ids: ['pair'], patch: [{ path: 'layout.w', value: 900 }, { path: 'layout.x', value: 100 }] })
    // On click 1, move the second object 200 to the right as drawn: the group gets wider.
    d = run(d, 1, 'objects.move', { slideId: 's', groupId: 'pair', ids: ['p2'], dx: 200, dy: 0 })
    const s = d.slides[0]!
    const group = (click: number): Component & { children: Component[] } => stateAt(s, click).find((c) => c.id === 'pair') as Component & { children: Component[] }
    /** The box of the group wraps what is inside it, exactly. */
    const whole = (click: number): boolean => {
      const g = group(click)
      const kids = g.children.map(boundsOf)
      return Math.min(...kids.map((k) => k.x)) === 0 && Math.max(...kids.map((k) => k.x + k.w)) === boundsOf(g).w
    }
    expect([0, 1, 2].map(whole)).toEqual([true, true, true])
    // Stored: 400 wide. Click 1 still doubles it and click 2 still triples it.
    expect([0, 1, 2].map((n) => boundsOf(group(n)).w)).toEqual([400, 800, 1200])
    expect(group(1).children.map((k) => boundsOf(k).x)).toEqual([0, 600])
    expect(boundsOf(group(2)).x).toBe(100)
    expect(motionProblem(s, NO_LIB)).toBeNull()
  })
})

describe('a format 5 file written for the HTML deck release', () => {
  it('opens in the current format: the object with a step appears on that click, and no step number is left at any depth', async () => {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const text = readFileSync(join(__dirname, '..', 'e2e', 'fixtures', 'html-deck.scistage'), 'utf8')
    const raw = JSON.parse(text) as { schemaVersion: number; slides: { components: { id: string; step?: number }[] }[] }
    // The file itself is format 5 and still has steps: arrow-2 comes on click 1.
    expect(raw.schemaVersion).toBe(5)
    expect(raw.slides[1]!.components.filter((c) => (c.step ?? 0) > 0).map((c) => [c.id, c.step])).toEqual([['arrow-2', 1]])
    const r = parseDeck(text)
    if (!r.ok) throw new Error(r.error)
    expect(r.deck.schemaVersion).toBe(SCHEMA_VERSION)
    expect(r.deck.slides.map((s) => s.beats.map((b) => b.items.map((i) => `${i.target}:${i.clip}`)))).toEqual([[], [['arrow-2:appear']]])
    expect(serializeDeck(r.deck)).not.toContain('"step"')
    const s = r.deck.slides[1]!
    expect([isVisibleAt(s, 'arrow-2', 0), isVisibleAt(s, 'arrow-2', 1), isVisibleAt(s, 'tbl-2', 0), clickCount(s)]).toEqual([false, true, true, 1])
    expect(motionProblem(s, NO_LIB)).toBeNull()
    // The HTML parts of the file come through unchanged.
    expect(r.deck.styles?.css.length).toBeGreaterThan(0)
    expect(s.root).toBeDefined()
  })

  it('on a click, a colour change of an imported element belongs to every click (the page draws its colour, nothing would animate); a move is still recorded', async () => {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const r = parseDeck(readFileSync(join(__dirname, '..', 'e2e', 'fixtures', 'html-deck.scistage'), 'utf8'))
    if (!r.ok) throw new Error(r.error)
    const s = r.deck.slides[1]!
    // Click 1 exists (the arrow appears on it); the heading was there before it.
    expect(editTarget(s, 'h2-2', 1, ['props.color', 'props.opacity', 'layout.x', 'rotation', 'props.content'])).toEqual({ base: ['props.color', 'props.opacity', 'props.content'], record: ['layout.x', 'rotation'] })
    // Through the whole path: recolour and move the heading while click 1 is shown.
    const view = viewAt(s, 1)
    const edited = { ...view, components: view.components.map((c) => (c.id === 'h2-2' && c.type === 'text' ? { ...c, layout: { ...c.layout, x: c.layout.x + 50 }, props: { ...c.props, color: '#ff0000' } } : c)) }
    const out = recordEdits(s, 1, edited)
    const h2 = out.components.find((c) => c.id === 'h2-2')!
    expect(h2.type === 'text' && h2.props.color).toBe('#ff0000')
    expect(out.beats[0]!.items.find((i) => i.target === 'h2-2')?.set).toEqual({ 'layout.x': 162 })
    // A SciStage shape on the same slide still records its colour.
    const own = slideWith([{ id: 'c1', items: [] }])
    expect(editTarget(own, 'label', 1, ['props.color', 'props.content'])).toEqual({ base: ['props.content'], record: ['props.color'] })
  })
})

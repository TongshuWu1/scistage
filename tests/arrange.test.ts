import { describe, expect, it } from 'vitest'
import { Component, parseDeck, type Component as C, type Deck } from '@core/schema'
import { boundsOf, hasMedia, moveBy, setBounds, snapAngle } from '@core/geometry'
import { align, distribute, groupChildren, makeGroup, refitGroup } from '@core/arrange'
import { groupItems, pasteItems, removeItems, reorderItems, scopeItems, setScopeItems, ungroupItems } from '@core/edit'

const canvas = { width: 1920, height: 1080 }
const shape = (id: string, x: number, y: number, w = 100, h = 60): C => Component.parse({ id, type: 'shape', layout: { x, y, w, h }, props: {} })
const line = (id: string, x1: number, y1: number, x2: number, y2: number): C => Component.parse({ id, type: 'line', props: { points: [[x1, y1], [x2, y2]] } })
const image = (id: string): C => Component.parse({ id, type: 'image', layout: { x: 0, y: 0, w: 10, h: 10 }, props: { src: 'assets/a.png' } })
const deckOf = (components: C[]): Deck => {
  const r = parseDeck(JSON.stringify({ schemaVersion: 1, slides: [{ id: 'slide-1', components }] }))
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const xs = (list: C[]): number[] => list.map((c) => boundsOf(c).x)

describe('lines', () => {
  it('a flat line is valid and has a 1 px high box', () => {
    const l = line('line-1', 100, 200, 400, 200)
    expect(boundsOf(l)).toEqual({ x: 100, y: 200, w: 300, h: 1 })
  })

  it('the box does not depend on which end is which', () => {
    expect(boundsOf(line('l', 400, 50, 100, 200))).toEqual({ x: 100, y: 50, w: 300, h: 150 })
  })

  it('moves both end points', () => {
    const m = moveBy(line('l', 0, 0, 10, 20), 5, -5)
    expect(m.type === 'line' && m.props.points).toEqual([[5, -5], [15, 15]])
  })

  it('setBounds scales the end points and keeps the direction', () => {
    const m = setBounds(line('l', 400, 50, 100, 200), { x: 0, y: 0, w: 600, h: 300 })
    expect(m.type === 'line' && m.props.points).toEqual([[600, 0], [0, 300]])
  })

  it('setBounds keeps a flat line flat', () => {
    const m = setBounds(line('l', 100, 200, 400, 200), { x: 0, y: 50, w: 150, h: 80 })
    expect(m.type === 'line' && m.props.points).toEqual([[0, 50], [150, 50]])
  })

  it('snapAngle goes to the nearest 45 degrees and keeps the length', () => {
    expect(snapAngle([0, 0], [100, 8])).toEqual([100, 0])
    expect(snapAngle([0, 0], [3, -100])).toEqual([0, -100])
    const d = snapAngle([10, 10], [110, 100])
    expect(d[0] - 10).toBe(d[1] - 10)
  })
})

describe('align', () => {
  const items = [shape('a', 100, 100), shape('b', 300, 400, 200, 100), line('c', 500, 50, 700, 50)]

  it('aligns several objects to the box around them', () => {
    expect(xs(align(items, 'left', canvas))).toEqual([100, 100, 100])
    expect(align(items, 'right', canvas).map((c) => boundsOf(c).x + boundsOf(c).w)).toEqual([700, 700, 700])
    expect(align(items, 'center', canvas).map((c) => boundsOf(c).x + boundsOf(c).w / 2)).toEqual([400, 400, 400])
    expect(align(items, 'top', canvas).map((c) => boundsOf(c).y)).toEqual([50, 50, 50])
    expect(align(items, 'bottom', canvas).map((c) => boundsOf(c).y + boundsOf(c).h)).toEqual([500, 500, 500])
  })

  it('aligns one object to the slide', () => {
    const [c] = align([shape('a', 100, 100)], 'center', canvas)
    expect(boundsOf(c!).x).toBe(910)
    const [m] = align([shape('a', 100, 100)], 'bottom', canvas)
    expect(boundsOf(m!).y).toBe(1020)
  })

  it('changes only the asked direction, and not the size', () => {
    const out = align(items, 'left', canvas)
    expect(out.map((c) => boundsOf(c).y)).toEqual(items.map((c) => boundsOf(c).y))
    expect(out.map((c) => boundsOf(c).w)).toEqual(items.map((c) => boundsOf(c).w))
  })
})

describe('distribute', () => {
  it('makes the gaps equal and leaves the outer two where they are', () => {
    const items = [shape('a', 0, 0, 100), shape('b', 120, 0, 100), shape('c', 600, 0, 100)]
    expect(xs(distribute(items, 'horizontal'))).toEqual([0, 300, 600])
  })

  it('works whatever the order of the list, and returns it in the same order', () => {
    const items = [shape('c', 600, 0, 100), shape('a', 0, 0, 100), shape('b', 120, 0, 100)]
    const out = distribute(items, 'horizontal')
    expect(out.map((c) => c.id)).toEqual(['c', 'a', 'b'])
    expect(xs(out)).toEqual([600, 0, 300])
  })

  it('handles different sizes: gaps, not centres, are equal', () => {
    const items = [shape('a', 0, 0, 100, 50), shape('b', 0, 60, 100, 200), shape('c', 0, 500, 100, 100)]
    const ys = distribute(items, 'vertical').map((c) => boundsOf(c))
    expect(ys[1]!.y - (ys[0]!.y + ys[0]!.h)).toBe(ys[2]!.y - (ys[1]!.y + ys[1]!.h))
  })

  it('needs three objects', () => {
    const two = [shape('a', 0, 0), shape('b', 500, 0)]
    expect(distribute(two, 'horizontal')).toBe(two)
  })
})

describe('groups', () => {
  const a = shape('a', 100, 100, 100, 100)
  const b = { ...shape('b', 300, 200, 100, 100), step: 2 }
  const l = { ...line('l', 200, 150, 300, 250), step: 1 }

  it('grouping keeps every object where it was, and ungrouping restores it', () => {
    const g = makeGroup('group-1', [a, l, b])
    expect(g.layout).toEqual({ x: 100, y: 100, w: 300, h: 200 })
    expect(boundsOf(g.children[0]!)).toEqual({ x: 0, y: 0, w: 100, h: 100 })
    const back = groupChildren(g)
    expect(back.map(boundsOf)).toEqual([a, l, b].map(boundsOf))
  })

  it('a group has one click step, the earliest of its members, and gives it back on ungroup', () => {
    const g = makeGroup('group-1', [l, b])
    expect(g.step).toBe(1)
    expect(g.children.map((c) => c.step)).toEqual([0, 0])
    expect(groupChildren(g).map((c) => c.step)).toEqual([1, 1])
  })

  it('moving a group moves what is inside it', () => {
    const g = moveBy(makeGroup('group-1', [a, b]), 50, 10)
    expect(groupChildren(g).map(boundsOf)).toEqual([moveBy(a, 50, 10), moveBy(b, 50, 10)].map(boundsOf))
  })

  it('resizing a group scales the boxes of its children in proportion', () => {
    const g = setBounds(makeGroup('group-1', [a, b]), { x: 0, y: 0, w: 600, h: 100 })
    expect(groupChildren(g).map(boundsOf)).toEqual([
      { x: 0, y: 0, w: 200, h: 50 },
      { x: 400, y: 50, w: 200, h: 50 }
    ])
  })

  it('resizing does not change font sizes', () => {
    const g = setBounds(makeGroup('group-1', [a, b]), { x: 0, y: 0, w: 600, h: 400 })
    expect(g.children.map((c) => c.type === 'shape' && c.props.fontSize)).toEqual([32, 32])
  })

  it('refitGroup makes the box fit again after a child moved, without moving the others', () => {
    const g = makeGroup('group-1', [a, b])
    const edited = refitGroup({ ...g, children: [moveBy(g.children[0]!, -50, -20), g.children[1]!] })
    expect(edited.layout).toEqual({ x: 50, y: 80, w: 350, h: 220 })
    expect(boundsOf(groupChildren(edited)[1]!)).toEqual(boundsOf(b))
  })

  it('hasMedia looks inside groups', () => {
    expect(hasMedia(makeGroup('g', [a, b]))).toBe(false)
    expect(hasMedia(makeGroup('g', [a, makeGroup('g2', [b, image('i')])]))).toBe(true)
  })
})

describe('editing several objects', () => {
  const list = [shape('a', 0, 0), shape('b', 10, 10), shape('c', 20, 20), shape('d', 30, 30)]
  const ids = (l: C[]): string => l.map((c) => c.id).join('')

  it('reorders one step or all the way, keeping the selection in order', () => {
    expect(ids(reorderItems(list, ['a', 'b'], 'front'))).toBe('cdab')
    expect(ids(reorderItems(list, ['c', 'd'], 'back'))).toBe('cdab')
    expect(ids(reorderItems(list, ['a', 'b'], 'forward'))).toBe('cabd')
    expect(ids(reorderItems(list, ['b', 'd'], 'backward'))).toBe('badc')
    expect(ids(reorderItems(list, ['d'], 'forward'))).toBe('abcd')
    expect(ids(reorderItems(list, ['a'], 'backward'))).toBe('abcd')
  })

  it('removes several at once', () => {
    expect(ids(removeItems(list, ['a', 'c']))).toBe('bd')
  })

  it('groups in place of the topmost object, and ungroups back to the same objects', () => {
    const deck = deckOf(list)
    const g = groupItems(deck, list, ['a', 'c'])
    expect(g.id).toBe('group-1')
    expect(ids(g.items)).toBe('bgroup-1d')
    const u = ungroupItems(g.items, ['group-1'])
    expect(ids(u.items)).toBe('bacd')
    expect(u.ids).toEqual(['a', 'c'])
    expect(u.items.find((c) => c.id === 'c')).toEqual(list[2])
  })

  it('does not group a single object', () => {
    expect(groupItems(deckOf(list), list, ['a']).id).toBeNull()
  })

  it('paste gives new ids to everything, including children of groups, and shifts the set together', () => {
    const g = makeGroup('group-1', [list[0]!, list[1]!])
    const items = [g, list[2]!]
    const deck = deckOf(items)
    const r = pasteItems(deck, items, [g, list[2]!])
    expect(r.items).toHaveLength(4)
    const copies = r.items.slice(2)
    const all = parseDeck(JSON.stringify({ ...deck, slides: [{ id: 'slide-1', components: r.items }] }))
    expect(all.ok, all.ok ? '' : all.error).toBe(true)
    expect(boundsOf(copies[0]!).x - boundsOf(g).x).toBe(40)
    expect(boundsOf(copies[1]!).x - boundsOf(list[2]!).x).toBe(40)
    expect(boundsOf(copies[1]!).y - boundsOf(list[2]!).y).toBe(40)
  })

  it('edits inside a group through its scope, and removes a group left empty', () => {
    const g = makeGroup('group-1', [list[0]!, list[1]!])
    const deck = deckOf([g, list[2]!])
    const slide = deck.slides[0]!
    expect(ids(scopeItems(slide, 'group-1'))).toBe('ab')
    const kept = setScopeItems(deck, 'slide-1', 'group-1', removeItems(scopeItems(slide, 'group-1'), ['a']))
    const g2 = kept.slides[0]!.components[0]!
    expect(g2.type === 'group' && ids(g2.children)).toBe('b')
    expect(boundsOf(g2)).toEqual(boundsOf(list[1]!))
    const emptied = setScopeItems(deck, 'slide-1', 'group-1', [])
    expect(ids(emptied.slides[0]!.components)).toBe('c')
  })
})

describe('file format for shapes, lines and groups', () => {
  const wrap = (components: unknown[]): string => JSON.stringify({ schemaVersion: 1, slides: [{ id: 's1', components }] })
  const box = { x: 0, y: 0, w: 100, h: 50 }

  it('fills in defaults for a shape and a line', () => {
    const r = parseDeck(wrap([{ id: 'shape-1', type: 'shape', layout: box, props: {} }, { id: 'line-1', type: 'line', props: { points: [[0, 0], [10, 0]] } }]))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const s = r.deck.slides[0]!.components[0]!
    const l = r.deck.slides[0]!.components[1]!
    expect(s.type === 'shape' && s.props).toMatchObject({ shape: 'rect', stroke: { color: '#1b1f24', width: 2, dash: 'solid' }, opacity: 1, content: [], valign: 'middle', align: 'center' })
    expect(l.type === 'line' && l.props).toMatchObject({ stroke: { width: 4, dash: 'solid' }, startCap: 'none', endCap: 'none' })
    expect(l).not.toHaveProperty('layout')
  })

  it('accepts groups inside groups', () => {
    const inner = { id: 'group-2', type: 'group', layout: box, children: [{ id: 'shape-1', type: 'shape', layout: box, props: {} }] }
    const r = parseDeck(wrap([{ id: 'group-1', type: 'group', layout: box, children: [inner, { id: 'line-1', type: 'line', props: { points: [[0, 0], [5, 5]] } }] }]))
    expect(r.ok, r.ok ? '' : r.error).toBe(true)
  })

  it('finds duplicate ids inside groups', () => {
    const r = parseDeck(wrap([{ id: 'shape-1', type: 'shape', layout: box, props: {} }, { id: 'group-1', type: 'group', layout: box, children: [{ id: 'shape-1', type: 'shape', layout: box, props: {} }] }]))
    expect(r).toEqual({ ok: false, error: 'Duplicate id "shape-1"' })
  })

  it('says where the problem is when a child of a group is wrong', () => {
    const r = parseDeck(wrap([{ id: 'group-1', type: 'group', layout: box, children: [{ id: 'shape-1', type: 'shape', layout: box, props: { shape: 'hexagon' } }] }]))
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain('slides.0.components.0.children.0.props.shape')
  })

  it('rejects an empty group and an unknown type', () => {
    expect(parseDeck(wrap([{ id: 'group-1', type: 'group', layout: box, children: [] }])).ok).toBe(false)
    expect(parseDeck(wrap([{ id: 'x', type: 'star', layout: box, props: {} }])).ok).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'
import { Component as ComponentSchema, type Component, type GroupComponent, type Layout } from '@core/schema'
import { boundsOf, cornersOf, hasRotation, intoGroup, outOfGroup, resize, resizeRotated, rotationOf, toLocal, visualBounds, type Handle } from '@core/geometry'
import { align, groupChildren, makeGroup, refitGroup } from '@core/arrange'
import { ungroupItems } from '@core/edit'

const shape = (id: string, layout: Layout, rotation = 0): Component => ComponentSchema.parse({ id, type: 'shape', layout, rotation, props: {} })
const line = (id: string, points: [[number, number], [number, number]]): Component => ComponentSchema.parse({ id, type: 'line', props: { points } })

/** Where a handle of a turned box is on the slide. */
function handlePoint(box: Layout, r: number, h: Handle): [number, number] {
  const fx = h.includes('e') ? 1 : h.includes('w') ? 0 : 0.5
  const fy = h.includes('s') ? 1 : h.includes('n') ? 0 : 0.5
  const [tl, tr, , bl] = cornersOf(box, r) as [[number, number], [number, number], [number, number], [number, number]]
  return [tl[0] + (tr[0] - tl[0]) * fx + (bl[0] - tl[0]) * fy, tl[1] + (tr[1] - tl[1]) * fx + (bl[1] - tl[1]) * fy]
}
const OPPOSITE: Record<Handle, Handle> = { n: 's', s: 'n', e: 'w', w: 'e', ne: 'sw', sw: 'ne', nw: 'se', se: 'nw' }

/** The corner points of everything that is drawn, on the slide, in drawing order. Groups are opened up. */
function drawnCorners(c: Component): [number, number][] {
  if (c.type === 'line') return c.props.points.map(([x, y]) => [x, y] as [number, number])
  if (c.type === 'group') return c.children.flatMap((k) => drawnCorners(outOfGroup(c, k)))
  return cornersOf(c.layout, c.rotation)
}
const close = (a: [number, number][], b: [number, number][], digits = 1): void => {
  expect(a.length).toBe(b.length)
  a.forEach((p, i) => {
    expect(p[0]).toBeCloseTo(b[i]![0], digits)
    expect(p[1]).toBeCloseTo(b[i]![1], digits)
  })
}

describe('toLocal', () => {
  it('turns a movement into the frame of a turned object', () => {
    // An object turned a quarter to the right sees a move to the right as a move up its own y axis.
    const a = toLocal(10, 0, 90)
    expect(a.dx).toBeCloseTo(0)
    expect(a.dy).toBeCloseTo(-10)
    expect(toLocal(3, 4, 0)).toEqual({ dx: 3, dy: 4 })
    const b = toLocal(3, 4, 37)
    expect(Math.hypot(b.dx, b.dy)).toBeCloseTo(5)
  })
})

describe('visualBounds', () => {
  const box = { x: 100, y: 200, w: 300, h: 100 }
  it('is the stored box when nothing is turned', () => {
    expect(visualBounds(shape('a', box))).toEqual(box)
    expect(visualBounds(line('l', [[10, 50], [200, 20]]))).toEqual(boundsOf(line('l', [[10, 50], [200, 20]])))
  })
  it('swaps width and height at a quarter turn, around the same centre', () => {
    expect(visualBounds(shape('a', box, 90))).toEqual({ x: 200, y: 100, w: 100, h: 300 })
    expect(visualBounds(shape('a', box, 180))).toEqual(box)
  })
  it('wraps the turned corners at any angle', () => {
    const v = visualBounds(shape('a', box, 30))
    const w = 300 * Math.cos(Math.PI / 6) + 100 * Math.sin(Math.PI / 6)
    const h = 300 * Math.sin(Math.PI / 6) + 100 * Math.cos(Math.PI / 6)
    expect(v.w).toBeCloseTo(w, 1)
    expect(v.h).toBeCloseTo(h, 1)
    expect(v.x + v.w / 2).toBeCloseTo(250, 1)
    expect(v.y + v.h / 2).toBeCloseTo(250, 1)
  })
  it('covers every child of a turned group', () => {
    const g: GroupComponent = { ...makeGroup('g', [shape('a', { x: 100, y: 100, w: 200, h: 80 }, 20), shape('b', { x: 400, y: 300, w: 120, h: 120 }), line('l', [[150, 400], [380, 250]])]), rotation: 40 }
    const v = visualBounds(g)
    for (const [x, y] of drawnCorners(g)) {
      expect(x).toBeGreaterThanOrEqual(v.x - 0.02)
      expect(x).toBeLessThanOrEqual(v.x + v.w + 0.02)
      expect(y).toBeGreaterThanOrEqual(v.y - 0.02)
      expect(y).toBeLessThanOrEqual(v.y + v.h + 0.02)
    }
  })
})

describe('resizeRotated', () => {
  const box = { x: 300, y: 200, w: 240, h: 120 }
  const handles: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
  it('is plain resize when the box is upright', () => {
    for (const h of handles) expect(resizeRotated(box, 0, h, 37, -21)).toEqual(resize(box, h, 37, -21))
  })
  for (const r of [0, 37, 90, 180, 300]) {
    it(`keeps the opposite handle where it is on the slide at ${r}°`, () => {
      for (const h of handles) {
        for (const keep of [false, true]) {
          const next = resizeRotated(box, r, h, 55, 31, keep)
          const before = handlePoint(box, r, OPPOSITE[h])
          const after = handlePoint(next, r, OPPOSITE[h])
          expect(after[0]).toBeCloseTo(before[0], 1)
          expect(after[1]).toBeCloseTo(before[1], 1)
        }
      }
    })
  }
  it('follows the pointer in the frame of the box', () => {
    // Turned a quarter to the right, the right edge points down: dragging it down by 50 makes the box 50 wider.
    const next = resizeRotated(box, 90, 'e', 0, 50)
    expect(next.w).toBe(290)
    expect(next.h).toBe(120)
    // An edge handle changes one side only, whatever the direction of the drag.
    expect(resizeRotated(box, 37, 'n', 80, -10).w).toBe(240)
  })
  it('keeps the shape from a corner when asked', () => {
    const next = resizeRotated(box, 37, 'se', 90, 10, true)
    expect(next.w / next.h).toBeCloseTo(2, 1)
  })
})

describe('groups and rotation', () => {
  const a = shape('a', { x: 100, y: 100, w: 200, h: 80 }, 30)
  const b = shape('b', { x: 400, y: 300, w: 120, h: 120 })
  const l = line('l', [[150, 400], [380, 250]])

  it('a new group is upright, wraps what you see, and its children keep their own turn', () => {
    const g = makeGroup('g', [a, b, l])
    expect(g.rotation).toBe(0)
    const va = visualBounds(a)
    expect(g.layout.x).toBeCloseTo(Math.min(va.x, 150), 2)
    expect(g.layout.y).toBeCloseTo(va.y, 2)
    expect(rotationOf(g.children[0]!)).toBe(30)
    close(drawnCorners(g), [a, b, l].flatMap(drawnCorners))
  })

  it('ungrouping a turned group leaves the same picture', () => {
    for (const r of [0, 25, 90, 213.5]) {
      const g: GroupComponent = { ...makeGroup('g', [a, b, l]), rotation: r, step: 2 }
      const { items, ids } = ungroupItems([g], ['g'])
      expect(ids).toEqual(['a', 'b', 'l'])
      close(items.flatMap(drawnCorners), drawnCorners(g))
      expect(rotationOf(items[0]!)).toBeCloseTo((30 + r) % 360, 5)
      expect(rotationOf(items[1]!)).toBeCloseTo(r % 360, 5)
      expect(items.every((c) => c.step === 2)).toBe(true)
    }
  })

  it('a group in a turned group comes out turned, with its own children untouched', () => {
    const inner = makeGroup('inner', [a, b])
    const outer: GroupComponent = { ...makeGroup('outer', [inner, l]), rotation: 60 }
    const kids = groupChildren(outer)
    expect(rotationOf(kids[0]!)).toBe(60)
    close(kids.flatMap(drawnCorners), drawnCorners(outer))
  })

  it('intoGroup undoes outOfGroup', () => {
    const g = { layout: { x: 50, y: 80, w: 400, h: 300 }, rotation: 72 }
    for (const c of [a, b, l]) close(drawnCorners(intoGroup(g, outOfGroup(g, c))), drawnCorners(c))
  })

  it('refitting a turned group after a child moved does not move anything on the slide', () => {
    const g: GroupComponent = { ...makeGroup('g', [a, b]), rotation: 50 }
    const moved: GroupComponent = { ...g, children: [g.children[0]!, { ...g.children[1]!, layout: { x: 700, y: 520, w: 120, h: 120 } } as Component] }
    const fitted = refitGroup(moved)
    expect(fitted.layout.w).toBeGreaterThan(g.layout.w)
    close(drawnCorners(fitted), drawnCorners(moved))
  })

  it('knows when anything inside is turned', () => {
    expect(hasRotation(b)).toBe(false)
    expect(hasRotation(a)).toBe(true)
    expect(hasRotation(makeGroup('g', [b, l]))).toBe(false)
    expect(hasRotation(makeGroup('g', [a, b]))).toBe(true)
    expect(hasRotation({ ...makeGroup('g', [b, l]), rotation: 10 })).toBe(true)
  })

  it('aligns by the box you see', () => {
    const [x, y] = align([a, b], 'left', { width: 1920, height: 1080 })
    expect(visualBounds(x!).x).toBeCloseTo(visualBounds(y!).x, 2)
    expect(visualBounds(x!).x).toBeCloseTo(Math.min(visualBounds(a).x, visualBounds(b).x), 2)
  })
})

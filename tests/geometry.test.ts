import { describe, expect, it } from 'vitest'
import { boundsOf, moveBy, resize, setBounds, snapMove, unionBox } from '@core/geometry'
import { fixture as sampleDeck } from './fixture'

const box = { x: 100, y: 100, w: 200, h: 100 }
const canvas = { width: 1920, height: 1080 }

describe('resize', () => {
  it('moves only the dragged edges', () => {
    expect(resize(box, 'se', 50, 20)).toEqual({ x: 100, y: 100, w: 250, h: 120 })
    expect(resize(box, 'nw', 50, 20)).toEqual({ x: 150, y: 120, w: 150, h: 80 })
    expect(resize(box, 'e', 50, 999)).toEqual({ x: 100, y: 100, w: 250, h: 100 })
    expect(resize(box, 'n', 999, -30)).toEqual({ x: 100, y: 70, w: 200, h: 130 })
  })

  it('never shrinks below the minimum and keeps the opposite edge fixed', () => {
    const r = resize(box, 'w', 5000, 0)
    expect(r.w).toBe(20)
    expect(r.x + r.w).toBe(box.x + box.w)
    const s = resize(box, 'n', 0, 5000)
    expect(s.h).toBe(20)
    expect(s.y + s.h).toBe(box.y + box.h)
  })
})

describe('snapMove', () => {
  it('snaps the box centre to the slide centre', () => {
    const r = snapMove({ x: 857, y: 487, w: 200, h: 100 }, [], canvas, 8)
    expect(r.layout.x + 100).toBe(960)
    expect(r.layout.y + 50).toBe(540)
    expect(r.guidesX).toEqual([960])
    expect(r.guidesY).toEqual([540])
  })

  it("snaps to another object's left edge", () => {
    const r = snapMove({ x: 305, y: 700, w: 200, h: 100 }, [{ x: 300, y: 200, w: 400, h: 100 }], canvas, 8)
    expect(r.layout.x).toBe(300)
    expect(r.guidesX).toEqual([300])
  })

  it('leaves the box alone when nothing is within the threshold', () => {
    const l = { x: 333, y: 777, w: 200, h: 100 }
    const r = snapMove(l, [], canvas, 8)
    expect(r.layout).toEqual(l)
    expect(r.guidesX).toEqual([])
    expect(r.guidesY).toEqual([])
  })
})

describe('resize with aspect lock (pictures and video)', () => {
  const orig = { x: 100, y: 100, w: 400, h: 200 }

  it('corner handles keep the 2:1 shape and the opposite corner fixed', () => {
    expect(resize(orig, 'se', 200, 0, true)).toEqual({ x: 100, y: 100, w: 600, h: 300 })
    expect(resize(orig, 'se', 0, 100, true)).toEqual({ x: 100, y: 100, w: 600, h: 300 })
    expect(resize(orig, 'nw', -200, -10, true)).toEqual({ x: -100, y: 0, w: 600, h: 300 })
    expect(resize(orig, 'ne', -200, 0, true)).toEqual({ x: 100, y: 200, w: 200, h: 100 })
  })

  it('edge handles still change one side only', () => {
    expect(resize(orig, 'e', 200, 0, true)).toEqual({ x: 100, y: 100, w: 600, h: 200 })
  })

  it('never shrinks below the minimum size or flips', () => {
    const r = resize(orig, 'se', -5000, -5000, true)
    expect(r.w).toBe(40)
    expect(r.h).toBe(20)
  })

  it('without the lock, a corner moves freely as before', () => {
    expect(resize(orig, 'se', 200, 0)).toEqual({ x: 100, y: 100, w: 600, h: 200 })
  })
})

describe('boundsOf, moveBy, setBounds, unionBox', () => {
  const c = sampleDeck.slides[0]!.components[0]!

  it('reads, moves and resizes a box object without touching the original', () => {
    const before = { ...boundsOf(c) }
    const moved = moveBy(c, 10, -5)
    expect(boundsOf(moved)).toEqual({ ...before, x: before.x + 10, y: before.y - 5 })
    expect(boundsOf(setBounds(c, { x: 1, y: 2, w: 30, h: 40 }))).toEqual({ x: 1, y: 2, w: 30, h: 40 })
    expect(boundsOf(c)).toEqual(before)
    expect(moveBy(c, 0, 0)).toBe(c)
  })

  it('unionBox covers all boxes', () => {
    expect(unionBox([{ x: 10, y: 10, w: 10, h: 10 }, { x: 50, y: 0, w: 20, h: 100 }])).toEqual({ x: 10, y: 0, w: 60, h: 100 })
  })
})

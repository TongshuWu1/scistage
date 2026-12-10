import { describe, expect, it } from 'vitest'
import { CLIPS, type ClipDef } from '@core/clips'
import { besideBox, figureOf } from '../src/renderer/src/studio/draft'

// A4b polish: each gallery tile draws what its effect does, read from the clip; the drop card goes beside its
// object on the side with room and never over it.

const clip = (id: string): ClipDef => CLIPS.find((c) => c.id === id)!

describe('figureOf: a drawing for each built-in effect', () => {
  it('reads the motion from the tracks', () => {
    expect(figureOf(clip('appear'))).toEqual({ motion: 'appear', exit: false })
    expect(figureOf(clip('fade-in'))).toEqual({ motion: 'fade', exit: false })
    expect(figureOf(clip('fly-in'))).toEqual({ motion: 'fly', exit: false, side: 'left' })
    expect(figureOf(clip('rise-in'))).toEqual({ motion: 'fly', exit: false, side: 'bottom' })
    expect(figureOf(clip('zoom-in'))).toEqual({ motion: 'zoom', exit: false })
    expect(figureOf(clip('pop-in'))).toEqual({ motion: 'pop', exit: false })
    expect(figureOf(clip('wipe-in'))).toEqual({ motion: 'wipe', exit: false, side: 'left' })
    expect(figureOf(clip('draw'))).toEqual({ motion: 'draw', exit: false })
    expect(figureOf(clip('disappear'))).toEqual({ motion: 'appear', exit: true })
    expect(figureOf(clip('fade-out'))).toEqual({ motion: 'fade', exit: true })
    expect(figureOf(clip('fly-out'))).toEqual({ motion: 'fly', exit: true, side: 'left' })
    expect(figureOf(clip('zoom-out'))).toEqual({ motion: 'zoom', exit: true })
    expect(figureOf(clip('pulse'))).toEqual({ motion: 'pulse', exit: false })
    expect(figureOf(clip('flash-color'))).toEqual({ motion: 'color', exit: false })
    expect(figureOf(clip('spin'))).toEqual({ motion: 'spin', exit: false })
    expect(figureOf(clip('shake'))).toEqual({ motion: 'shake', exit: false })
  })
  it("an own copy of Fly in set to come from the right draws from the right", () => {
    const own: ClipDef = { ...clip('fly-in'), id: 'c-enter-x', custom: true, params: clip('fly-in').params.map((p) => (p.name === 'direction' ? { ...p, default: 'right' } : p)) }
    expect(figureOf(own)).toEqual({ motion: 'fly', exit: false, side: 'right' })
  })
})

describe('besideBox: the drop card beside its object', () => {
  const area = { left: 0, top: 0, right: 1000, bottom: 700 }
  const at = (left: number, top: number, w: number, h: number) => ({ left, top, right: left + w, bottom: top + h })
  it('right when there is room, else left, below, above', () => {
    expect(besideBox(at(100, 200, 200, 200), 300, 300, [area])?.side).toBe('right')
    expect(besideBox(at(650, 200, 300, 200), 300, 300, [area])?.side).toBe('left')
    expect(besideBox(at(50, 20, 900, 150), 300, 300, [area])?.side).toBe('below')
    expect(besideBox(at(50, 500, 900, 150), 300, 300, [area])?.side).toBe('above')
  })
  it('never over the object: no side fits in the area, the next area is tried, then none', () => {
    const big = at(20, 20, 960, 660)
    expect(besideBox(big, 300, 300, [area])).toBeNull()
    const wide = { left: -400, top: 0, right: 1400, bottom: 700 }
    const r = besideBox(big, 300, 300, [area, wide])!
    expect(r.left + 300 <= big.left || r.left >= big.right).toBe(true)
  })
})

import { describe, expect, it } from 'vitest'
import { placementShift } from '../src/core/placement'
import { Component } from '../src/core/schema'

const canvas = { width: 1920, height: 1080 }
const box = (x: number, y: number, w: number, h: number, id = `s${x}-${y}-${w}`): Component => Component.parse({ id, type: 'shape', layout: { x, y, w, h }, props: {} })

describe('placementShift (W10.3)', () => {
  it('leaves a free spot alone', () => {
    expect(placementShift([box(0, 0, 100, 100)], [box(500, 500, 100, 100)], canvas)).toBe(0)
  })
  it('moves off a matching corner (the old rule)', () => {
    expect(placementShift([box(100, 100, 300, 300)], [box(100, 100, 50, 50)], canvas)).toBe(40)
  })
  it('moves off a centre within 20 px, though no corner matches (centred pictures of different sizes)', () => {
    // centres (960, 540) and (965, 545): 7 px apart
    expect(placementShift([box(760, 440, 400, 200)], [box(865, 495, 200, 100)], canvas)).toBe(40)
  })
  it('a centre 21 px or more away is free', () => {
    expect(placementShift([box(760, 440, 400, 200)], [box(860 + 21, 490, 200, 100)], canvas)).toBe(0)
  })
  it('keeps stepping while each step is taken', () => {
    const there = [box(100, 100, 50, 50), box(140, 140, 50, 50), box(180, 180, 50, 50)]
    expect(placementShift(there, [box(100, 100, 50, 50, 'n')], canvas)).toBe(120)
  })
  it('never more than 10 steps: if all are taken, the first spot is used', () => {
    const there = Array.from({ length: 11 }, (_, i) => box(100 + 40 * i, 100 + 40 * i, 50, 50))
    expect(placementShift(there, [box(100, 100, 50, 50, 'n')], canvas)).toBe(0)
  })
  it('never off the slide: when the next step leaves it, the first spot is used', () => {
    expect(placementShift([box(1800, 960, 100, 100)], [box(1800, 960, 100, 100, 'n')], canvas)).toBe(0)
    // one step fits, so it is taken
    expect(placementShift([box(1760, 920, 100, 100)], [box(1760, 920, 100, 100, 'n')], canvas)).toBe(40)
  })
  it('a big background does not push a small object (no area test)', () => {
    expect(placementShift([box(0, 0, 1920, 1080)], [box(100, 100, 300, 200)], canvas)).toBe(0)
  })
  it('several new objects move together, checked each', () => {
    expect(placementShift([box(600, 600, 100, 100)], [box(100, 100, 50, 50, 'a'), box(600, 600, 100, 100, 'b')], canvas)).toBe(40)
  })
})

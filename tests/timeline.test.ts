import { describe, expect, it } from 'vitest'
import { NO_LIB } from '../src/core/clips'
import { clipTitle, fitHeight, fitScale, inSeconds, isTimed, SNAP_MS, snapEdge, snapMove, tickLabel, tickStep, timesOf } from '../src/core/timeline'
import type { ClipUse } from '../src/core/schema'

const use = (clip: string, extra: Partial<ClipUse> = {}): ClipUse => ({ id: 'i1', target: 'a', clip, at: 0, ...extra })

describe('the timeline ruler', () => {
  it('fits a click into the width, with room after its end', () => {
    const scale = fitScale(1400, 700)
    expect(1400 * scale).toBeLessThan(700)
    expect(1400 * scale).toBeGreaterThan(700 * 0.7)
  })
  it('does not blow a very short click up over the whole width', () => {
    expect(fitScale(100, 1000)).toBe(fitScale(0, 1000))
    expect(200 * fitScale(200, 1000)).toBeLessThanOrEqual(250)
  })
  it('labels every 100, 200 or 500 ms, then seconds, at least 56 px apart', () => {
    expect(tickStep(1)).toBe(100)
    expect(tickStep(0.35)).toBe(200)
    expect(tickStep(0.2)).toBe(500)
    expect(tickStep(0.1)).toBe(1000)
    expect(tickStep(0.03)).toBe(2000)
    for (const s of [2, 0.7, 0.33, 0.05, 0.021]) expect(tickStep(s) * s).toBeGreaterThanOrEqual(56)
  })
  it('writes times in seconds', () => {
    expect(tickLabel(0)).toBe('0')
    expect(tickLabel(200)).toBe('0.2')
    expect(tickLabel(1000)).toBe('1.0')
    expect(tickLabel(12500)).toBe('12.5')
    expect(inSeconds(620)).toBe('0.62 s')
    expect(inSeconds(1400)).toBe('1.40 s')
  })
})

describe('the drawer\'s first height', () => {
  it('fits its rows, three at least', () => {
    expect(fitHeight(1, 800)).toBe(34 + 24 + 3 * 26 + 14)
    expect(fitHeight(3, 800)).toBe(fitHeight(0, 800))
    expect(fitHeight(5, 800)).toBe(34 + 24 + 5 * 26 + 14)
  })
  it('takes at most 40% of the room, but still shows three rows', () => {
    expect(fitHeight(30, 800)).toBe(320)
    expect(fitHeight(30, 300)).toBe(fitHeight(3, 300))
  })
})

describe('where a dragged edge comes to rest', () => {
  it('goes to the 50 ms grid', () => {
    expect(snapEdge(212, [], 0.5, true)).toEqual({ ms: 200, guide: null })
    expect(snapEdge(226, [], 0.5, true)).toEqual({ ms: 250, guide: null })
    expect(SNAP_MS).toBe(50)
  })
  it('goes to another block\'s edge within 6 px, and says which', () => {
    // At 0.5 px per ms, 6 px are 12 ms.
    expect(snapEdge(330, [320, 700], 0.5, true)).toEqual({ ms: 320, guide: 320 })
    expect(snapEdge(334, [320, 700], 0.5, true)).toEqual({ ms: 350, guide: null })
  })
  it('takes the nearest of two edges in reach', () => {
    expect(snapEdge(326, [320, 330], 0.5, true).ms).toBe(330)
  })
  it('stays where it is with snapping off, and never before the click', () => {
    expect(snapEdge(212.4, [210], 0.5, false)).toEqual({ ms: 212, guide: null })
    expect(snapEdge(-40, [], 0.5, true).ms).toBe(0)
  })
})

describe('how far a dragged block moves', () => {
  it('puts its start on the grid', () => {
    expect(snapMove(100, 400, 130, [], 0.5, true)).toEqual({ delta: 150, guide: null })
  })
  it('lets its end meet another block\'s edge when that is nearer than any for its start', () => {
    // Start 100, 400 long, dragged by 95: its end (595) is 5 ms from the edge at 600.
    expect(snapMove(100, 400, 95, [600], 0.5, true)).toEqual({ delta: 100, guide: 600 })
    // 330 long: the end would be at 527, 3 ms from the edge at 530, and the start then is off the grid.
    expect(snapMove(100, 330, 97, [530], 0.5, true)).toEqual({ delta: 100, guide: 530 })
  })
  it('prefers the nearer of start and end', () => {
    // Start would be 203 (edge at 200: 3 ms), end 603 (edge at 610: 7 ms).
    expect(snapMove(100, 400, 103, [200, 610], 0.5, true)).toEqual({ delta: 100, guide: 200 })
  })
  it('does not start before the click, also for the earliest of several blocks', () => {
    expect(snapMove(100, 400, -300, [], 0.5, true).delta).toBe(-100)
    // Dragged by the block at 300, while another selected block starts at 100.
    expect(snapMove(300, 400, -280, [], 0.5, true, 100).delta).toBe(-100)
    expect(snapMove(300, 400, -280, [], 0.5, false, 100).delta).toBe(-100)
  })
  it('moves to the millisecond with snapping off', () => {
    expect(snapMove(100, 400, 33.4, [130], 0.5, false)).toEqual({ delta: 33, guide: null })
  })
})

describe('what a block says', () => {
  it('names the clip, with how many times it plays', () => {
    expect(clipTitle(use('fade-in'), NO_LIB)).toBe('Fade in')
    expect(clipTitle(use('pulse', { params: { count: 2 } }), NO_LIB)).toBe('Pulse x2')
    expect(timesOf(use('pulse', { params: { count: 3 } }), NO_LIB)).toBe(3)
    expect(timesOf(use('fade-in'), NO_LIB)).toBe(1)
    expect(clipTitle(use('gone'), NO_LIB)).toBe('gone')
  })
  it('knows which animations take no time', () => {
    expect(isTimed(use('appear'), NO_LIB)).toBe(false)
    expect(isTimed(use('fade-in'), NO_LIB)).toBe(true)
  })
})

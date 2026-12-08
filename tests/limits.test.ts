import { describe, expect, it } from 'vitest'
import { runCommand } from '@core/commands'
import { layoutLimits } from '@core/limits'
import { sampleDeck } from '@core/sample'

const deck = sampleDeck
const slideId = deck.slides[1]!.id
const lim = layoutLimits(deck.canvas)

describe('W10.5: size and position limits for commands', () => {
  it('are 5 times the longer side, and within 5 slide widths of the slide', () => {
    expect(lim).toEqual({ maxSize: 9600, minPos: -9600, maxPos: 11520 })
  })
  it('a command that makes an object too big is refused with a sentence that names the limit', () => {
    const r = runCommand(deck, 'objects.update', { slideId, ids: ['eq-1'], patch: [{ path: 'layout.h', value: 99999999 }] })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/largest width or height is 9600 px/)
  })
  it('a command that puts an object too far away is refused', () => {
    const r = runCommand(deck, 'objects.update', { slideId, ids: ['eq-1'], patch: [{ path: 'layout.x', value: -99999 }] })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/positions go from -9600 to 11520/)
  })
  it('values at the limit are fine', () => {
    expect(runCommand(deck, 'objects.update', { slideId, ids: ['eq-1'], patch: [{ path: 'layout.w', value: 9600 }, { path: 'layout.x', value: -9600 }] }).ok).toBe(true)
  })
  it('an object already past the limits (an old file) can still be changed in other ways', () => {
    const big = { ...deck, slides: deck.slides.map((s, i) => (i === 1 ? { ...s, components: s.components.map((c) => (c.id === 'eq-1' && 'layout' in c ? { ...c, layout: { ...c.layout, w: 50000 } } : c)) } : s)) }
    expect(runCommand(big, 'objects.update', { slideId, ids: ['eq-1'], patch: [{ path: 'props.fontSize', value: 60 }] }).ok).toBe(true)
    expect(runCommand(big, 'objects.update', { slideId, ids: ['eq-1'], patch: [{ path: 'layout.x', value: 200 }] }).ok).toBe(true)
  })
})

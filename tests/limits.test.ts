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
  describe('copies of what the deck already holds are never refused (design on PR 97)', () => {
    const big = { ...deck, slides: deck.slides.map((s, i) => (i === 1 ? { ...s, components: s.components.map((c) => (c.id === 'eq-1' && 'layout' in c ? { ...c, layout: { ...c.layout, w: 20000, x: 20000 } } : c)) } : s)) }
    const eq = big.slides[1]!.components.find((c) => c.id === 'eq-1')!
    it('Duplicate slide', () => {
      expect(runCommand(big, 'slides.duplicate', { slideId }).ok).toBe(true)
    })
    it('Ctrl+D and paste (objects.add with a copy, unlocked, moved 40 px by the overlap rule)', () => {
      expect(runCommand(big, 'objects.add', { slideId, objects: [{ ...eq, locked: true }] }).ok).toBe(true)
      expect(runCommand(big, 'slides.duplicate', { slideId }).ok && runCommand(big, 'objects.add', { slideId: deck.slides[0]!.id, objects: [eq] }).ok).toBe(true)
    })
    it('but a new wish is still refused: another object made 20000 wide, a new object 20000 wide, a copy of an in-limit object put far away', () => {
      expect(runCommand(big, 'objects.update', { slideId, ids: ['text-5'], patch: [{ path: 'layout.w', value: 20000 }] }).ok).toBe(false)
      expect(runCommand(big, 'objects.add', { slideId, objects: [{ type: 'shape', layout: { x: 0, y: 0, w: 20000, h: 100 }, props: {} }] }).ok).toBe(false)
      const text = big.slides[1]!.components.find((c) => c.id === 'text-5')!
      expect(runCommand(big, 'objects.add', { slideId, objects: [{ ...text, layout: { ...('layout' in text ? text.layout : { w: 100, h: 100 }), x: 50000, y: 0 } }] }).ok).toBe(false)
    })
  })
})

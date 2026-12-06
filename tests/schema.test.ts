import { describe, expect, it } from 'vitest'
import { parseDeck, serializeDeck } from '@core/schema'
import { sampleDeck } from '@core/sample'

describe('deck format', () => {
  it('round-trips the sample deck without losing any field', () => {
    const r = parseDeck(serializeDeck(sampleDeck))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.deck).toEqual(sampleDeck)
  })

  it('fills defaults for optional fields', () => {
    const r = parseDeck(
      JSON.stringify({
        schemaVersion: 1,
        slides: [{ id: 's1', components: [{ id: 'e1', type: 'latex', layout: { x: 0, y: 0, w: 10, h: 10 }, props: { latex: 'x' } }] }]
      })
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.deck.canvas).toEqual({ width: 1920, height: 1080 })
    expect(r.deck.slides[0]!.components[0]!.step).toBe(0)
  })

  it('rejects invalid JSON with a readable message', () => {
    const r = parseDeck('{ not json')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/Not valid JSON/)
  })

  it('rejects an unknown schema version', () => {
    const r = parseDeck(JSON.stringify({ ...sampleDeck, schemaVersion: 2 }))
    expect(r.ok).toBe(false)
  })

  it('rejects unknown component types', () => {
    const bad = structuredClone(sampleDeck) as unknown as { slides: { components: { type: string }[] }[] }
    bad.slides[0]!.components[0]!.type = 'script'
    expect(parseDeck(JSON.stringify(bad)).ok).toBe(false)
  })

  it('rejects negative sizes and fractional steps', () => {
    const neg = structuredClone(sampleDeck)
    neg.slides[0]!.components[0]!.layout.w = -5
    expect(parseDeck(JSON.stringify(neg)).ok).toBe(false)
    const frac = structuredClone(sampleDeck)
    frac.slides[0]!.components[0]!.step = 1.5
    expect(parseDeck(JSON.stringify(frac)).ok).toBe(false)
  })

  it('rejects duplicate ids', () => {
    const dup = structuredClone(sampleDeck)
    dup.slides[0]!.components[1]!.id = dup.slides[0]!.components[0]!.id
    const r = parseDeck(JSON.stringify(dup))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/Duplicate id/)
  })
})

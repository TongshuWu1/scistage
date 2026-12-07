import { describe, expect, it } from 'vitest'
import { hasSteps, pageInches, pngName, printPages, safeFileName } from '../src/core/print'
import { sampleDeck } from '../src/core/sample'

describe('print pages', () => {
  const deck = sampleDeck
  const steps = deck.slides.map((s) => s.components.reduce((m, c) => Math.max(m, c.step), 0))

  it('final: one page per slide, showing every click step', () => {
    expect(printPages(deck, 'final')).toEqual(steps.map((step, slide) => ({ slide, step })))
  })

  it('all: one page per click step, in order', () => {
    const pages = printPages(deck, 'all')
    expect(pages.length).toBe(steps.reduce((n, s) => n + s + 1, 0))
    expect(pages[0]).toEqual({ slide: 0, step: 0 })
    const withSteps = steps.findIndex((s) => s > 0)
    expect(withSteps).toBeGreaterThanOrEqual(0)
    expect(pages.filter((p) => p.slide === withSteps).map((p) => p.step)).toEqual(Array.from({ length: steps[withSteps]! + 1 }, (_, i) => i))
    expect(hasSteps(deck)).toBe(true)
  })

  it('a deck without click steps has the same pages either way', () => {
    const flat = { ...deck, slides: deck.slides.map((s) => ({ ...s, components: s.components.map((c) => ({ ...c, step: 0 })) })) }
    expect(hasSteps(flat)).toBe(false)
    expect(printPages(flat, 'all')).toEqual(printPages(flat, 'final'))
  })

  it('page size in inches matches the canvas', () => {
    expect(pageInches(deck)).toEqual({ width: 20, height: 11.25 })
  })
})

describe('file names', () => {
  it('numbers files so that they sort in slide order', () => {
    expect(pngName('My talk', 0, 9)).toBe('My talk-01.png')
    expect(pngName('My talk', 11, 12)).toBe('My talk-12.png')
    expect(pngName('My talk', 4, 120)).toBe('My talk-005.png')
  })

  it('removes what Windows does not allow in a file name', () => {
    expect(safeFileName('Q-learning: a/b <draft>?')).toBe('Q-learning a b draft')
    expect(safeFileName('ends with dots...')).toBe('ends with dots')
    expect(safeFileName(' \t ')).toBe('presentation')
  })
})

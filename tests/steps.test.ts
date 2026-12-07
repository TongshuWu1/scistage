import { describe, expect, it } from 'vitest'
import { isVisible as visibleOn, maxStep, next, prev, type Position } from '@core/steps'
import { addSlide } from '@core/edit'
import { fixture as sampleDeck } from './fixture'

const deck = addSlide(sampleDeck, 0, 'blank').deck // slide 1 has steps 0..2, slide 2 is empty

describe('click steps', () => {
  it('computes the highest step on a slide', () => {
    expect(maxStep(deck.slides[0]!)).toBe(2)
    expect(maxStep(deck.slides[1]!)).toBe(0)
  })

  it('walks forward through steps, then slides, and stops at the end', () => {
    const seen: Position[] = []
    let p: Position = { slide: 0, step: 0 }
    for (let i = 0; i < 6; i++) {
      seen.push(p)
      p = next(deck, p)
    }
    expect(seen).toEqual([
      { slide: 0, step: 0 },
      { slide: 0, step: 1 },
      { slide: 0, step: 2 },
      { slide: 1, step: 0 },
      { slide: 1, step: 0 },
      { slide: 1, step: 0 }
    ])
  })

  it('prev undoes next at every position', () => {
    let p: Position = { slide: 0, step: 0 }
    for (let i = 0; i < 3; i++) {
      const n = next(deck, p)
      expect(prev(deck, n)).toEqual(p)
      p = n
    }
  })

  it('visibility depends only on the step, so jumping matches stepping', () => {
    const slide = deck.slides[0]!
    const comps = slide.components
    const isVisible = (c: (typeof comps)[number], step: number): boolean => visibleOn(slide, c, step)
    const direct = comps.map((c) => isVisible(c, 2))
    let p: Position = { slide: 0, step: 0 }
    p = next(deck, next(deck, p))
    expect(comps.map((c) => isVisible(c, p.step))).toEqual(direct)
    expect(direct).toEqual([true, true, true])
    expect(comps.map((c) => isVisible(c, 0))).toEqual([true, false, false])
  })
})

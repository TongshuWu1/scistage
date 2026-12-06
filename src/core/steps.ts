import type { Component, Deck, Slide } from './schema'

/** Highest click step used on a slide (0 when everything shows at once). */
export function maxStep(slide: Slide): number {
  return slide.components.reduce((m, c) => Math.max(m, c.step), 0)
}

/** Visibility is a pure function of (component, current step): no hidden state. */
export function isVisible(component: Component, step: number): boolean {
  return component.step <= step
}

export interface Position {
  slide: number
  step: number
}

/** Advance one click: next step on this slide, else first step of the next slide. */
export function next(deck: Deck, pos: Position): Position {
  const slide = deck.slides[pos.slide]
  if (!slide) return { slide: 0, step: 0 }
  if (pos.step < maxStep(slide)) return { slide: pos.slide, step: pos.step + 1 }
  if (pos.slide < deck.slides.length - 1) return { slide: pos.slide + 1, step: 0 }
  return pos
}

/** Go back one click: previous step, else the last step of the previous slide. */
export function prev(deck: Deck, pos: Position): Position {
  if (pos.step > 0) return { slide: pos.slide, step: pos.step - 1 }
  if (pos.slide > 0) {
    const before = deck.slides[pos.slide - 1]!
    return { slide: pos.slide - 1, step: maxStep(before) }
  }
  return pos
}

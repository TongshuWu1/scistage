import { clickCount, isVisibleAt } from './motion'
import type { Component, Deck, Slide } from './schema'

// The older names for what motion.ts answers, kept so that their callers read the same.

/** How many clicks a slide takes (0 when everything shows at once). */
export function maxStep(slide: Slide): number {
  return clickCount(slide)
}

/** Is the object on the slide after this click? */
export function isVisible(slide: Slide, component: Component, step: number): boolean {
  return isVisibleAt(slide, component.id, step)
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

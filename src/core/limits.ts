/**
 * W10.5: how big and how far off the slide an object may be. One rule for the number fields (a larger value is
 * cut to the limit) and for the commands Claude uses (refused with a sentence naming the limit). Files are never
 * changed or refused for this, and animation key values are not touched.
 */
import { boundsOf } from './geometry'
import type { Component, Deck } from './schema'

export interface LayoutLimits {
  /** Largest width or height: 5 times the slide's longer side. */
  maxSize: number
  /** Position (x and y) from minPos to maxPos: within 5 slide widths of the slide. */
  minPos: number
  maxPos: number
}

export function layoutLimits(canvas: { width: number; height: number }): LayoutLimits {
  return { maxSize: 5 * Math.max(canvas.width, canvas.height), minPos: -5 * canvas.width, maxPos: 6 * canvas.width }
}

/** The first object a command made bigger or farther than the limits, in words; objects it did not change are never checked. */
export function layoutLimitProblem(before: Deck, after: Deck): string | null {
  const lim = layoutLimits(after.canvas)
  const old = new Map<string, Component>()
  const index = (list: Component[]): void => list.forEach((c) => (old.set(c.id, c), c.type === 'group' && index(c.children)))
  before.slides.forEach((s) => index(s.components))
  const check = (list: Component[]): string | null => {
    for (const c of list) {
      const was = old.get(c.id)
      if (was !== c) {
        const { x, y, w, h } = boundsOf(c)
        // A value the command did not change is left alone: an old file past the limits stays editable.
        const o = was ? boundsOf(was) : null
        const moved = !o || o.x !== x || o.y !== y
        const sized = !o || o.w !== w || o.h !== h
        if (sized && (w > lim.maxSize || h > lim.maxSize)) return `${c.id} would be ${Math.round(Math.max(w, h))} px; the largest width or height is ${lim.maxSize} px (5 times the slide's longer side).`
        if (moved && [x, y].some((v) => v < lim.minPos || v > lim.maxPos)) return `${c.id} would be at x ${Math.round(x)}, y ${Math.round(y)}; positions go from ${lim.minPos} to ${lim.maxPos} (within 5 slide widths of the slide).`
      }
      if (c.type === 'group') {
        const inner = check(c.children)
        if (inner) return inner
      }
    }
    return null
  }
  for (const s of after.slides) {
    const p = check(s.components)
    if (p) return p
  }
  return null
}

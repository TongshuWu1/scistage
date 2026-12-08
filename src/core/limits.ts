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

/** What an object is apart from its id (and its children's ids), its place, lock and hiding: a copy has the same key. */
function copyKey(c: Component): string {
  // Paste and Ctrl+D also unlock and show the copy.
  const strip = (k: Component): unknown => ({ ...k, id: '', locked: false, hidden: false, ...(k.type === 'group' ? { children: k.children.map(strip) } : {}) })
  const b = boundsOf(c)
  return JSON.stringify([strip(c), b.w, b.h], (key, v) => (key === 'layout' || key === 'points' ? undefined : v))
}

/**
 * The first object a command made bigger or farther than the limits, in words. Only a NEW wish is refused: a value
 * the command did not change is left alone (an old file past the limits stays editable), and so is a copy of an
 * object the deck already holds (Duplicate slide, Ctrl+D, paste), as long as the copy breaks no limit its original
 * did not already break.
 */
export function layoutLimitProblem(before: Deck, after: Deck): string | null {
  const lim = layoutLimits(after.canvas)
  const old = new Map<string, Component>()
  /** Objects already in the deck, by what they are apart from id and place: what a new object may be a copy of. */
  const originals = new Map<string, Component[]>()
  const index = (list: Component[]): void =>
    list.forEach((c) => {
      old.set(c.id, c)
      const k = copyKey(c)
      originals.set(k, [...(originals.get(k) ?? []), c])
      if (c.type === 'group') index(c.children)
    })
  before.slides.forEach((s) => index(s.components))
  const tooBig = (b: { w: number; h: number }): boolean => b.w > lim.maxSize || b.h > lim.maxSize
  const tooFar = (b: { x: number; y: number }): boolean => [b.x, b.y].some((v) => v < lim.minPos || v > lim.maxPos)
  const check = (list: Component[]): string | null => {
    for (const c of list) {
      const was = old.get(c.id)
      if (was !== c) {
        const b = boundsOf(c)
        const { x, y, w, h } = b
        const o = was ? boundsOf(was) : null
        const moved = !o || o.x !== x || o.y !== y
        const sized = !o || o.w !== w || o.h !== h
        // A new object that is a copy may keep what its original already had.
        const of = was ? [] : (originals.get(copyKey(c)) ?? []).map(boundsOf)
        const bigOk = of.some(tooBig)
        const farOk = of.some(tooFar)
        if (sized && tooBig(b) && !bigOk) return `${c.id} would be ${Math.round(Math.max(w, h))} px; the largest width or height is ${lim.maxSize} px (5 times the slide's longer side).`
        if (moved && tooFar(b) && !farOk) return `${c.id} would be at x ${Math.round(x)}, y ${Math.round(y)}; positions go from ${lim.minPos} to ${lim.maxPos} (within 5 slide widths of the slide).`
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

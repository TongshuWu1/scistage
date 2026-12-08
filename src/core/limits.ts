/**
 * W10.5: how big and how far off the slide an object may be. One rule for the number fields (a larger value is
 * cut to the limit) and for the commands Claude uses (refused with a sentence naming the limit). Files are never
 * changed or refused for this, and animation key values are not touched.
 */
import { boundsOf, outOfGroup } from './geometry'
import type { Component, Deck, Layout } from './schema'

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

/** Every object of a slide that is not a group, with its box on the slide (children of groups are stored inside their group). */
function leaves(list: Component[], out: Map<string, { c: Component; b: Layout }> = new Map(), parent?: Component): Map<string, { c: Component; b: Layout }> {
  for (const k of list) {
    const c = parent ? outOfGroup(parent as { layout: Layout; rotation: number }, k) : k
    if (c.type === 'group') leaves(c.children, out, c)
    else out.set(c.id, { c, b: boundsOf(c) })
  }
  return out
}

/**
 * The first object a command made bigger or farther than the limits, as a plain sentence (people can meet it by
 * hand, so it names no command and no id). Only a NEW wish is refused:
 * - an object that already broke a limit may keep breaking it, however it is moved or sized (an old file past
 *   the limits stays editable: select all + arrow, undo, Claude changing something else);
 * - a copy of an object the deck already holds (Duplicate slide, Ctrl+D, paste) may break what its original broke;
 * - groups are not measured themselves: their objects are, on the slide, so making or taking apart a group
 *   never trips a limit its objects did not.
 */
export function layoutLimitProblem(before: Deck, after: Deck): string | null {
  const lim = layoutLimits(after.canvas)
  const tooBig = (b: { w: number; h: number }): boolean => b.w > lim.maxSize || b.h > lim.maxSize
  const tooFar = (b: { x: number; y: number }): boolean => [b.x, b.y].some((v) => v < lim.minPos || v > lim.maxPos)
  const old = new Map<string, Map<string, { c: Component; b: Layout }>>()
  /** Objects already in the deck, by what they are apart from id and place: what a new object may be a copy of. */
  const originals = new Map<string, Layout[]>()
  for (const s of before.slides) {
    const l = leaves(s.components)
    old.set(s.id, l)
    for (const { c, b } of l.values()) {
      const k = copyKey(c)
      originals.set(k, [...(originals.get(k) ?? []), b])
    }
  }
  const named = (c: Component): string => (c.name ? `"${c.name}"` : 'An object')
  for (const s of after.slides) {
    const was = old.get(s.id)
    for (const { c, b } of leaves(s.components).values()) {
      const o = was?.get(c.id)?.b
      if (o && o.x === b.x && o.y === b.y && o.w === b.w && o.h === b.h) continue
      const of = o ? [o] : (originals.get(copyKey(c)) ?? [])
      if (tooBig(b) && !of.some(tooBig)) return `${named(c)} would be ${Math.round(Math.max(b.w, b.h))} px; the largest width or height is ${lim.maxSize} px (5 times the slide's longer side). Nothing was changed.`
      if (tooFar(b) && !of.some(tooFar)) return `${named(c)} would be at x ${Math.round(b.x)}, y ${Math.round(b.y)}; positions go from ${lim.minPos} to ${lim.maxPos} (within 5 slide widths of the slide). Nothing was changed.`
    }
  }
  return null
}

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
  const prior = new Map(before.slides.map((s) => [s.id, s]))
  /** Objects already in the deck, by what they are apart from id and place: what a new object may be a copy of. Built only when needed. */
  let originals: Map<string, Layout[]> | null = null
  const copiesOf = (c: Component): Layout[] => {
    if (!originals) {
      originals = new Map()
      for (const s of before.slides)
        for (const { c: o, b } of leaves(s.components).values()) {
          const k = copyKey(o)
          originals.set(k, [...(originals.get(k) ?? []), b])
        }
    }
    return originals.get(copyKey(c)) ?? []
  }
  const named = (c: Component): string => (c.name ? `"${c.name}"` : 'An object')
  for (const s of after.slides) {
    const was = prior.get(s.id)
    // A slide the command did not touch is the same object as before.
    if (was === s || (was && was.components === s.components)) continue
    const old = was ? leaves(was.components) : null
    for (const { c, b } of leaves(s.components).values()) {
      const big = tooBig(b)
      const far = tooFar(b)
      if (!big && !far) continue
      const o = old?.get(c.id)?.b
      if (o && o.x === b.x && o.y === b.y && o.w === b.w && o.h === b.h) continue
      const of = o ? [o] : copiesOf(c)
      if (big && !of.some(tooBig)) return `${named(c)} would be ${Math.round(Math.max(b.w, b.h))} px; the largest width or height is ${lim.maxSize} px (5 times the slide's longer side). Nothing was changed.`
      if (far && !of.some(tooFar)) return `${named(c)} would be at x ${Math.round(b.x)}, y ${Math.round(b.y)}; positions go from ${lim.minPos} to ${lim.maxPos} (within 5 slide widths of the slide). Nothing was changed.`
    }
  }
  return null
}

/** The widest border (stroke) an object can have, in slide pixels (audit F2). */
export const MAX_BORDER = 200

/** What is wrong with one object's own values, as a sentence, and the value that is wrong (to spot copies). */
function valueProblem(c: Component): { text: string; value: string } | null {
  const p = (c as { props?: { stroke?: { width?: number }; start?: number; end?: number | null } }).props
  const w = p?.stroke?.width
  if (typeof w === 'number' && w > MAX_BORDER) return { text: `A border can be at most ${MAX_BORDER} px wide (asked for ${Math.round(w)}). Nothing was changed.`, value: `border ${w}` }
  if (c.type === 'video' && c.props.end !== null && c.props.end <= c.props.start) {
    return { text: `A video's stop time must come after its start time (start ${c.props.start} s, stop ${c.props.end} s). Nothing was changed.`, value: `trim ${c.props.src} ${c.props.start} ${c.props.end}` }
  }
  return null
}

/**
 * The first border wider than MAX_BORDER or video stop at or before its start (audit F2, M2) that a command newly
 * asks for, in words. As with layoutLimitProblem, only a new wish is refused: an object that already had such a
 * value keeps working, and a copy of one may keep it. A stop past the end of the file cannot be seen here (the
 * file's length is not in the deck); the Stop field keeps to it.
 */
export function valueLimitProblem(before: Deck, after: Deck): string | null {
  const prior = new Map(before.slides.map((s) => [s.id, s]))
  let known: Set<string> | null = null
  const existing = (value: string): boolean => {
    if (!known) {
      known = new Set()
      for (const s of before.slides) for (const { c } of leaves(s.components).values()) { const v = valueProblem(c); if (v) known.add(v.value) }
    }
    return known.has(value)
  }
  for (const s of after.slides) {
    const was = prior.get(s.id)
    if (was === s || (was && was.components === s.components)) continue
    const old = was ? leaves(was.components) : null
    for (const { c } of leaves(s.components).values()) {
      const bad = valueProblem(c)
      if (!bad) continue
      const o = old?.get(c.id)?.c
      if (o ? valueProblem(o) !== null : existing(bad.value)) continue
      return bad.text
    }
  }
  return null
}

/**
 * A value a change sets on a click, held to the same limits as a stored place (design on PR 97's audit note): a NEW
 * "layout.x", "layout.y", "layout.w" or "layout.h" past them, in words naming `who`. A value the item already had
 * is never refused, so an older item keeps playing.
 */
export function setLimitProblem(who: string, set: Record<string, unknown>, before: Record<string, unknown> | undefined, canvas: { width: number; height: number }): string | null {
  const lim = layoutLimits(canvas)
  for (const [path, v] of Object.entries(set)) {
    if (typeof v !== 'number' || (before && before[path] === v)) continue
    if ((path === 'layout.w' || path === 'layout.h') && v > lim.maxSize) return `A change would make ${who} ${Math.round(v)} px; the largest width or height is ${lim.maxSize} px (5 times the slide's longer side). Nothing was changed.`
    if ((path === 'layout.x' || path === 'layout.y') && (v < lim.minPos || v > lim.maxPos)) return `A change would move ${who} to ${path.slice(-1)} ${Math.round(v)}; positions go from ${lim.minPos} to ${lim.maxPos} (within 5 slide widths of the slide). Nothing was changed.`
  }
  return null
}

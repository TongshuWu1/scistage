// The arithmetic of the timeline drawer (spec A2, section 2): how wide a millisecond is, where the ruler
// has labels, and where a dragged edge comes to rest. Pure, so it can be tested without a window.

import { clipDef, paramOf, type MotionLib } from './clips'
import type { ClipUse } from './schema'

/** The name of what a row animates, such as "Pulse x2" for a pulse that plays twice. */
export function clipTitle(item: ClipUse, lib: MotionLib): string {
  const def = clipDef(item.clip, lib)
  if (!def) return item.clip
  const times = timesOf(item, lib)
  return times > 1 ? `${def.name} x${times}` : def.name
}

/** How many times in a row an animation plays (Pulse x2 = 2). */
export function timesOf(item: ClipUse, lib: MotionLib): number {
  const def = clipDef(item.clip, lib)
  return def?.repeat ? Math.max(1, Math.round(Number(paramOf(def, item.params, def.repeat.$param)))) : 1
}

/** Can its length be changed? Appear and Disappear take no time. */
export function isTimed(item: ClipUse, lib: MotionLib): boolean {
  const def = clipDef(item.clip, lib)
  return !!def && (def.tracks === 'auto' || def.tracks.length > 0)
}

/** Edges come to rest on multiples of this many milliseconds. */
export const SNAP_MS = 50
/** An edge within this many pixels of another block's start or end goes to it. */
export const SNAP_PX = 6
/** The shortest stretch of time the ruler shows, so that a click of 0.2 s is not blown up over the whole width. */
const MIN_SPAN_MS = 1000

/** The drawer's header, its ruler and one row, in pixels (as in timeline.css). */
const HEAD_PX = 34
const RULER_PX = 24
export const ROW_PX = 26
/** Room under the last row, so that it does not sit on the drawer's edge. */
const PAD_PX = 14
/**
 * How high the drawer is until someone drags its edge: as high as its rows need (three at least), and
 * never over 40% of the room it shares with the slide, so that a click with few animations leaves the slide large.
 */
export function fitHeight(rows: number, room: number): number {
  const need = (n: number): number => HEAD_PX + RULER_PX + n * ROW_PX + PAD_PX
  return Math.round(Math.max(need(3), Math.min(need(rows), room * 0.4)))
}

/** Pixels per millisecond at which a click of `total` ms fits in `width` px, with some room after its end. */
export function fitScale(total: number, width: number): number {
  return Math.max(1, width) / (Math.max(total, MIN_SPAN_MS / 1.25) * 1.25)
}

/** How far apart the ruler's labels are, in milliseconds: 100, 200 or 500 (then 1, 2, 5 s…), at least 56 px apart. */
export function tickStep(pxPerMs: number): number {
  for (let unit = 100; ; unit *= 10) {
    for (const n of [1, 2, 5]) if (n * unit * pxPerMs >= 56) return n * unit
  }
}

/** A ruler label: "0", "0.2", "1.0", "12.5". */
export function tickLabel(ms: number): string {
  return ms === 0 ? '0' : (ms / 1000).toFixed(ms % 1000 === 0 ? 1 : ms % 100 === 0 ? 1 : 2)
}

/** A time in the words of the drawer: "0.62 s". */
export const inSeconds = (ms: number): string => `${(Math.round(ms) / 1000).toFixed(2)} s`

export interface Snapped {
  /** Where the edge comes to rest. */
  ms: number
  /** The other block's edge it went to, for the guide line; null when it only went to the grid, or snapping is off. */
  guide: number | null
}

/**
 * Where an edge dragged to `ms` comes to rest: on another block's start or end when one is within reach,
 * otherwise on the 50 ms grid. With snapping off (Alt) it stays where it is, to the millisecond.
 */
export function snapEdge(ms: number, edges: readonly number[], pxPerMs: number, on: boolean): Snapped {
  const at = Math.max(0, ms)
  if (!on) return { ms: Math.round(at), guide: null }
  let best: number | null = null
  for (const e of edges) if (Math.abs(e - at) * pxPerMs <= SNAP_PX && (best === null || Math.abs(e - at) < Math.abs(best - at))) best = e
  if (best !== null) return { ms: best, guide: best }
  return { ms: Math.round(at / SNAP_MS) * SNAP_MS, guide: null }
}

/**
 * How far a block (or several, dragged together) really moves when dragged by `delta` ms. Its start or
 * its end may go to another block's edge, whichever is nearer; otherwise its start goes to the grid.
 * Nothing starts before the click.
 */
export function snapMove(start: number, length: number, delta: number, edges: readonly number[], pxPerMs: number, on: boolean, earliest = start): { delta: number; guide: number | null } {
  // The earliest block of those dragged may not start before 0.
  const least = -earliest
  const wanted = Math.max(least, delta)
  if (!on) return { delta: Math.round(wanted), guide: null }
  const a = snapEdge(start + wanted, edges, pxPerMs, true)
  const b = length > 0 ? snapEdge(start + length + wanted, edges, pxPerMs, true) : { ms: 0, guide: null }
  const byStart = a.guide !== null ? Math.abs(a.ms - (start + wanted)) : Infinity
  const byEnd = b.guide !== null ? Math.abs(b.ms - (start + length + wanted)) : Infinity
  if (byEnd < byStart && b.ms - length - start >= least) return { delta: b.ms - length - start, guide: b.guide }
  return { delta: Math.max(least, a.ms - start), guide: a.guide }
}

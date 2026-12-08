import type { Component, Layout } from './schema'
import { boundsOf, setBounds } from './geometry'

/**
 * Properties by path, such as "layout.x" or "props.stroke.width". The Properties panel's rows and
 * the `objects.update` command both use these, so anything a row can change a command can change too.
 *
 * Paths that exist: `layout.x|y|w|h` (the box around any object, lines and groups included),
 * `name`, `rotation` (degrees clockwise; lines have none), `locked`, `hidden`, and `props.…`. An object's id, type and children are not properties.
 */

const LAYOUT_KEYS = ['x', 'y', 'w', 'h'] as const
type LayoutKey = (typeof LAYOUT_KEYS)[number]
const isLayoutKey = (k: string): k is LayoutKey => (LAYOUT_KEYS as readonly string[]).includes(k)
/** Properties that sit beside layout and props. */
const TOP_LEVEL = ['name', 'rotation', 'locked', 'hidden']
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Why a path cannot be used, or null when it is fine. */
export function pathProblem(path: string): string | null {
  const parts = path.split('.')
  if (parts.some((p) => p === '' || p === '__proto__' || p === 'constructor' || p === 'prototype')) return `"${path}" is not a property path.`
  const [head, ...rest] = parts
  if (head === 'layout') return rest.length === 1 && isLayoutKey(rest[0]!) ? null : `"${path}" is not a property path. The layout has x, y, w and h.`
  if (TOP_LEVEL.includes(head!)) return rest.length === 0 ? null : `"${path}" is not a property path.`
  if (head === 'props') return rest.length >= 1 ? null : `"props" cannot be replaced as a whole. Name one property, such as "props.fill".`
  return `"${path}" is not a property path. Paths start with layout, props, name, rotation, locked or hidden.`
}

/** The value at a path, or undefined when the object has no such property. */
export function getPath(c: Component, path: string): unknown {
  if (pathProblem(path)) return undefined
  const parts = path.split('.')
  if (parts[0] === 'layout') return boundsOf(c)[parts[1] as LayoutKey]
  let at: unknown = c
  for (const p of parts) {
    if (!isRecord(at) || !Object.hasOwn(at, p)) return undefined
    at = at[p]
  }
  return at
}

function setIn(obj: Record<string, unknown>, parts: string[], value: unknown): Record<string, unknown> | null {
  const [head, ...rest] = parts
  if (rest.length === 0) return { ...obj, [head!]: value }
  const child = obj[head!]
  // Only the last step may be a property the object does not have yet.
  if (!isRecord(child)) return null
  const next = setIn(child, rest, value)
  return next && { ...obj, [head!]: next }
}

/**
 * A copy of the object with one property changed, or null when the object has nowhere to put it
 * (for example "props.stroke.width" on a text box). The result is not checked against the format:
 * callers validate it, as the `objects.update` command does.
 */
export function setPath(c: Component, path: string, value: unknown): Component | null {
  if (pathProblem(path)) return null
  const parts = path.split('.')
  if (parts[0] === 'layout') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return null
    const box: Layout = { ...boundsOf(c), [parts[1] as LayoutKey]: value }
    return setBounds(c, box)
  }
  // A group stored without props (free placement) gets them when its opacity is set (format 11).
  if (path === 'props.opacity' && c.type === 'group' && !c.props) return setIn({ ...c, props: { arrange: 'free' } } as unknown as Record<string, unknown>, parts, value) as Component | null
  if (parts[0] === 'props' && !('props' in c)) return null
  // A line is turned by moving its ends.
  if (parts[0] === 'rotation' && c.type === 'line') return null
  return setIn(c as unknown as Record<string, unknown>, parts, value) as Component | null
}

/** Are two property values the same? Values are plain JSON, so their text can be compared. */
export const sameValue = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b)

/** What several objects have at a path: the value they share, or "mixed" when they differ. */
export function sharedValue(items: Component[], path: string): { mixed: false; value: unknown } | { mixed: true } {
  if (items.length === 0) return { mixed: false, value: undefined }
  const first = getPath(items[0]!, path)
  return items.every((c) => sameValue(getPath(c, path), first)) ? { mixed: false, value: first } : { mixed: true }
}

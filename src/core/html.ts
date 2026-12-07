import { z } from 'zod'

/**
 * HTML identity (spec I, format 5): an object that came from an HTML deck keeps the element it was,
 * so the deck's own stylesheet still matches it. Objects without it are SciStage's own and draw as before.
 *
 * This file is free of DOM globals, so the model, the commands and the tests can use it anywhere.
 */

/** Element names: lower case letters, digits and dashes, starting with a letter. */
const TAG = /^[a-z][a-z0-9-]*$/
/** A class name as CSS reads it, without spaces. */
const CLASS = /^[^\s"'<>]+$/

/**
 * Attributes an object may keep: data-*, aria-* and a short list of plain ones. Never an event handler
 * (on*), never style (that is `style` below), class or id (their own fields), and nothing that loads
 * or runs anything (src and href live in the object's own properties, where SciStage can check them).
 */
const PLAIN_ATTRS = new Set(['role', 'title', 'alt', 'lang', 'dir', 'tabindex', 'colspan', 'rowspan', 'headers', 'scope', 'start', 'reversed', 'type', 'value', 'width', 'height', 'viewbox', 'for', 'name', 'hidden', 'draggable', 'translate', 'spellcheck', 'open'])
export function isKeptAttr(name: string): boolean {
  const n = name.toLowerCase()
  if (n.startsWith('on')) return false
  if (/^(data|aria)-[a-z0-9_.:-]+$/.test(n)) return true
  return PLAIN_ATTRS.has(n)
}

/** A CSS property name: plain (font-size) or a custom property (--accent). */
const CSS_PROP = /^(--[A-Za-z0-9_-]+|-?[a-z][a-z0-9-]*)$/
export const isCssProperty = (p: string): boolean => CSS_PROP.test(p)

/** Values may not close the declaration or the block they sit in. */
const cssValue = z.string().refine((v) => !/[;{}]/.test(v.replace(/"[^"]*"|'[^']*'/g, '')), 'a CSS value cannot contain ; { or }')

export const HtmlIdentity = z.object({
  /** The element: 'h2', 'div', 'li', 'section'… Left out: the default for the object's type. */
  tag: z.string().regex(TAG, 'must be an element name such as "div" or "h2"').optional(),
  /** Kept in order; the deck's CSS matches them. */
  classes: z.array(z.string().regex(CLASS, 'a class has no spaces or quotes')).optional(),
  /** The original id, which the deck's CSS and code use. Not SciStage's object id. */
  id: z.string().regex(/^[^\s"'<>]+$/, 'an id has no spaces or quotes').optional(),
  /** Kept attributes: data-*, aria-*, role, title, alt… never on*, style, class or id. */
  attrs: z
    .record(z.string(), z.string())
    .refine((a) => Object.keys(a).every(isKeptAttr), 'only data-*, aria-* and plain attributes such as title or role can be kept (never on… or style)')
    .optional(),
  /** Inline style by property, such as { "grid-column": "span 2" }: the overrides. */
  style: z
    .record(z.string(), cssValue)
    .refine((s) => Object.keys(s).every(isCssProperty), 'style keys are CSS properties such as "font-size"')
    .optional()
})
export type HtmlIdentity = z.infer<typeof HtmlIdentity>

/**
 * A styled span on a run of rich text (spec I 3.5): `<span class="hl">`, `<code class="hljs-string">`.
 * It is never merged with a neighbour, even an equal one, because the deck's CSS may draw each one as a box.
 */
export const SpanMark = z.object({
  tag: z.string().regex(TAG).default('span'),
  classes: z.array(z.string().regex(CLASS)).optional(),
  style: z.record(z.string(), cssValue).refine((s) => Object.keys(s).every(isCssProperty)).optional(),
  id: z.string().regex(/^[^\s"'<>]+$/).optional()
})
export type SpanMark = z.infer<typeof SpanMark>

/** How a group places what is in it: by x/y (free, as always), or by the CSS of the group (flow: flex, grid, normal flow). */
export const Arrange = z.enum(['free', 'flow'])
export type Arrange = z.infer<typeof Arrange>

/** The default element for each kind of object, when its identity does not name one. */
export const DEFAULT_TAG: Record<string, string> = {
  text: 'div',
  latex: 'div',
  image: 'img',
  video: 'video',
  shape: 'div',
  line: 'div',
  group: 'div',
  html: 'div',
  vector: 'div',
  table: 'table',
  canvas: 'canvas'
}

/** Elements that cannot hold children: drawn without content. */
export const VOID_TAGS = new Set(['img', 'br', 'hr', 'input', 'wbr', 'area', 'col', 'embed', 'source', 'track'])

/** Inline style as CSS text: "font-size: 40px; color: red". */
export const styleText = (style: Record<string, string> | undefined): string =>
  style
    ? Object.entries(style)
        .map(([k, v]) => `${k}: ${v}`)
        .join('; ')
    : ''

/** Set or remove overrides. A null removes the property, so the class style shows again. Empty results become undefined. */
export function patchStyle(style: Record<string, string> | undefined, set: Record<string, string | null>): Record<string, string> | undefined {
  const next: Record<string, string> = { ...(style ?? {}) }
  for (const [k, v] of Object.entries(set)) {
    if (v === null || v === '') delete next[k]
    else next[k] = v
  }
  return Object.keys(next).length > 0 ? next : undefined
}

/** Leave out the fields of an identity that are empty, so the file stays small. */
export function tidyIdentity(h: HtmlIdentity): HtmlIdentity {
  const out: HtmlIdentity = {}
  if (h.tag) out.tag = h.tag
  if (h.classes && h.classes.length > 0) out.classes = h.classes
  if (h.id) out.id = h.id
  if (h.attrs && Object.keys(h.attrs).length > 0) out.attrs = h.attrs
  if (h.style && Object.keys(h.style).length > 0) out.style = h.style
  return out
}

// ---- trees of objects ----------------------------------------------------------
// Imported slides are trees: flow groups inside flow groups. These helpers find and change an
// object at any depth by its id. They work on anything with an id and optional children.

interface Node {
  id: string
  type: string
  children?: Node[]
}

/** The object with this id and the groups around it, outermost first. Null when it is not there. */
export function findInTree<T extends Node>(items: T[], id: string): { node: T; ancestors: T[] } | null {
  for (const c of items) {
    if (c.id === id) return { node: c, ancestors: [] }
    if (c.children) {
      const found = findInTree(c.children as T[], id)
      if (found) return { node: found.node, ancestors: [c, ...found.ancestors] }
    }
  }
  return null
}

/** A copy of the tree with the object of this id replaced by what `fn` returns (an empty list removes it). */
export function mapInTree<T extends Node>(items: T[], id: string, fn: (node: T) => T[]): T[] {
  let changed = false
  const out = items.flatMap((c) => {
    if (c.id === id) {
      changed = true
      return fn(c)
    }
    if (c.children) {
      const children = mapInTree(c.children as T[], id, fn)
      if (children !== c.children) {
        changed = true
        return [{ ...c, children } as T]
      }
    }
    return [c]
  })
  return changed ? out : items
}

/** Every object in the tree, parents before children. */
export function walkTree<T extends Node>(items: T[]): T[] {
  return items.flatMap((c) => [c, ...(c.children ? walkTree(c.children as T[]) : [])])
}

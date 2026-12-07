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

/** The attribute on an object the deck's code made (spec I 9): the exported page shows it without script, and drops it before the code runs. */
export const MADE_BY_CODE = 'data-ss-made-by-code'

/**
 * Drawn or made by the imported deck's own code (cleanup C2.4): a canvas (only code draws on one) or an
 * element the code made, kept as the import found it. SciStage shows these as "Original code", so they are
 * not taken for something SciStage made or can edit like its own objects.
 */
export const isOriginalCode = (c: { type: string; html?: HtmlIdentity | undefined }): boolean => (c.type === 'canvas' && !!c.html) || c.html?.attrs?.[MADE_BY_CODE] !== undefined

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

// ---- flow layouts by hand (spec I section 4) ---------------------------------------------
// How a flow group lays out its children, and the CSS that the Layout panel and the size rows
// write as overrides. Pure, so the same rules serve the editor, the AI connection and the tests.

/** Row and Column are flex boxes, Grid a CSS grid, Stack the normal flow of blocks. */
export type FlowKind = 'row' | 'column' | 'grid' | 'stack'

/** The kind of layout from the computed display and flex-direction of the group. */
export function flowKind(display: string | null | undefined, flexDirection?: string | null): FlowKind {
  const d = display ?? ''
  if (d.includes('grid')) return 'grid'
  if (d.includes('flex')) return (flexDirection ?? '').startsWith('column') ? 'column' : 'row'
  return 'stack'
}

/** The overrides that make a group a row, column, grid or stack. A grid without columns gets `columns` equal ones. */
export function directionStyle(kind: FlowKind, columns = 2): Record<string, string | null> {
  switch (kind) {
    case 'row':
      return { display: 'flex', 'flex-direction': 'row' }
    case 'column':
      return { display: 'flex', 'flex-direction': 'column' }
    case 'grid':
      return { display: 'grid', 'flex-direction': null, 'grid-template-columns': equalColumns(columns) }
    case 'stack':
      return { display: 'block', 'flex-direction': null }
  }
}

export const equalColumns = (n: number): string => `repeat(${Math.max(1, Math.round(n))}, minmax(0, 1fr))`

/** Column choices of the Layout panel: n equal, or two columns in a ratio. */
export const COLUMN_CHOICES: { value: string; label: string; parts: number[] }[] = [
  ...[1, 2, 3, 4, 5, 6].map((n) => ({ value: `eq${n}`, label: `${n} equal`, parts: Array<number>(n).fill(1) })),
  { value: '2:1', label: '2 : 1', parts: [2, 1] },
  { value: '1:2', label: '1 : 2', parts: [1, 2] },
  { value: '3:1', label: '3 : 1', parts: [3, 1] }
]

export function columnsCss(choice: string): string {
  const c = COLUMN_CHOICES.find((x) => x.value === choice) ?? COLUMN_CHOICES[1]!
  return c.parts.every((p) => p === 1) ? equalColumns(c.parts.length) : c.parts.map((p) => `minmax(0, ${p}fr)`).join(' ')
}

/** Which column choice computed track sizes ("432px 432px 432px") are, or null for anything else. */
export function columnsChoice(tracks: string | null | undefined): string | null {
  const px = (tracks ?? '').trim().split(/\s+/).map((t) => parseFloat(t)).filter((n) => Number.isFinite(n) && n > 0)
  if (px.length === 0) return null
  const min = Math.min(...px)
  const ratio = px.map((n) => n / min)
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.04 * b + 0.02
  for (const c of COLUMN_CHOICES) {
    if (c.parts.length !== px.length) continue
    const cmin = Math.min(...c.parts)
    if (c.parts.every((p, i) => near(ratio[i]!, p / cmin))) return c.value
  }
  return null
}

/** Places on the 3 x 3 align box, across and down. */
export type Place = 'start' | 'center' | 'end'

/** Where the items sit, from computed values, as across/down places plus whether they stretch. */
export function alignOf(kind: FlowKind, cs: Record<string, string | null | undefined>): { x: Place; y: Place; stretch: boolean } {
  const place = (v: string | null | undefined): Place => {
    const s = v ?? ''
    if (/center/.test(s)) return 'center'
    if (/(^|-)end|right|bottom|flex-end/.test(s)) return 'end'
    return 'start'
  }
  const items = cs['align-items'] ?? 'normal'
  const stretch = items === 'normal' || items === 'stretch'
  if (kind === 'row') return { x: place(cs['justify-content']), y: stretch ? 'start' : place(items), stretch }
  if (kind === 'column') return { x: stretch ? 'start' : place(items), y: place(cs['justify-content']), stretch }
  if (kind === 'grid') return { x: stretch ? place(cs['justify-content']) : place(cs['justify-items']), y: stretch ? place(cs['align-content']) : place(items), stretch }
  return { x: 'start', y: 'start', stretch: true }
}

/** The overrides for a place on the align box. Stretch makes the items fill across the row (or down the column). */
export function alignStyle(kind: FlowKind, x: Place, y: Place, stretch: boolean): Record<string, string | null> {
  if (kind === 'row') return { 'justify-content': x, 'align-items': stretch ? 'stretch' : y }
  if (kind === 'column') return { 'justify-content': y, 'align-items': stretch ? 'stretch' : x }
  if (kind === 'grid') return stretch ? { 'justify-content': x, 'align-content': y, 'justify-items': 'stretch', 'align-items': 'stretch' } : { 'justify-content': null, 'align-content': null, 'justify-items': x, 'align-items': y }
  return {}
}

/** Width or height of an item in a flow layout: as wide as its content, filling the room, or a fixed size. */
export type SizeMode = 'fit' | 'fill' | 'fixed'

/** Is this dimension the one a row or column lays items along? Then flex decides it. */
const isMain = (dim: 'width' | 'height', parent: FlowKind): boolean => (parent === 'row' && dim === 'width') || (parent === 'column' && dim === 'height')

/** Can this dimension fill? Everything can, except height in a stack: blocks stack down without a height to share. */
export const canFill = (dim: 'width' | 'height', parent: FlowKind): boolean => !(parent === 'stack' && dim === 'height')

/**
 * The overrides for a size mode. Every mode also clears what the other modes write, so switching
 * leaves nothing behind. Fixed sizes count the border and padding (border-box), as the handles show them.
 */
export function sizeStyle(dim: 'width' | 'height', mode: SizeMode, parent: FlowKind, px?: number): Record<string, string | null> {
  const self = parent === 'grid' && dim === 'width' ? 'justify-self' : 'align-self'
  const main = isMain(dim, parent)
  const clear: Record<string, string | null> = { [dim]: null, [`min-${dim}`]: null, ...(main ? { flex: null } : parent === 'stack' ? {} : { [self]: null }) }
  if (mode === 'fixed') return { ...clear, [dim]: `${Math.round((px ?? 0) * 10) / 10}px`, 'box-sizing': 'border-box', ...(main ? { flex: '0 0 auto' } : {}) }
  if (mode === 'fit') return { ...clear, [dim]: 'fit-content', ...(main ? { flex: '0 0 auto' } : {}) }
  if (main) return { ...clear, flex: '1 1 0', [`min-${dim}`]: '0' }
  if (parent === 'stack') return { ...clear, [dim]: '100%', 'box-sizing': 'border-box' }
  return { ...clear, [self]: 'stretch' }
}

/** Which mode an item's own overrides set, or null when its size comes from the stylesheet. */
export function sizeModeOf(style: Record<string, string> | undefined, dim: 'width' | 'height', parent: FlowKind): SizeMode | null {
  const s = style ?? {}
  const v = s[dim]
  if (v === 'fit-content') return 'fit'
  if (v === '100%' && parent === 'stack') return 'fill'
  if (v !== undefined && /^-?[\d.]+px$/.test(v)) return 'fixed'
  if (isMain(dim, parent)) return s['flex'] !== undefined && /^[1-9]/.test(s['flex']) ? 'fill' : null
  const self = parent === 'grid' && dim === 'width' ? 'justify-self' : 'align-self'
  return s[self] === 'stretch' ? 'fill' : null
}

/**
 * A nudge (cleanup C2.2): an item of a flow layout drawn a few pixels from its place, without changing the
 * layout. A box moves with `translate`; an inline box, which `translate` does not move, with position:
 * relative and left/top. One with its own position (absolute, fixed, sticky) is not nudged: Place freely is for that.
 */
export interface NudgeBase {
  display: string
  position: string
  translate: string
  left: string
  top: string
}

export const NUDGE_REFUSED = 'This one has its own position. Use Place freely in Properties to move it.'

const pxOf = (v: string | undefined): number | null => {
  if (v === undefined || v === '' || v === 'auto' || v === 'none') return 0
  const m = /^(-?[\d.]+)px$/.exec(v.trim())
  return m ? parseFloat(m[1]!) : null
}
const round1 = (n: number): number => Math.round(n * 10) / 10

/** Where an item is nudged to, from its inline style; null when it is not nudged. */
export function nudgeOf(style: Record<string, string> | undefined): { x: number; y: number; by: 'translate' | 'offset' } | null {
  const t = style?.['translate']
  if (t) {
    const [a, b] = t.trim().split(/\s+/)
    const x = pxOf(a)
    const y = pxOf(b ?? '0px')
    if (x !== null && y !== null && (x !== 0 || y !== 0)) return { x, y, by: 'translate' }
  }
  if (style?.['position'] === 'relative' && (style['left'] || style['top'])) {
    const x = pxOf(style['left'])
    const y = pxOf(style['top'])
    if (x !== null && y !== null && (x !== 0 || y !== 0)) return { x, y, by: 'offset' }
  }
  return null
}

/** The style overrides that nudge an item by dx, dy slide pixels more, from what it shows now (its computed style). */
export function nudgeStyle(now: NudgeBase, dx: number, dy: number): Record<string, string | null> | { refused: string } {
  if (now.position === 'absolute' || now.position === 'fixed' || now.position === 'sticky' || now.display === 'contents' || now.display === 'none') return { refused: NUDGE_REFUSED }
  if (now.display === 'inline') {
    const rel = now.position === 'relative'
    const x = rel ? pxOf(now.left) : 0
    const y = rel ? pxOf(now.top) : 0
    if (x === null || y === null) return { refused: NUDGE_REFUSED }
    const nx = round1(x + dx)
    const ny = round1(y + dy)
    return nx === 0 && ny === 0 ? { left: null, top: null } : { position: 'relative', left: `${nx}px`, top: `${ny}px` }
  }
  const [a, b] = now.translate.trim().split(/\s+/)
  const x = pxOf(a)
  const y = pxOf(now.translate === 'none' ? '0px' : (b ?? '0px'))
  if (x === null || y === null) return { refused: 'Its move is not in pixels, so it cannot be nudged here. Change it in Properties.' }
  const nx = round1(x + dx)
  const ny = round1(y + dy)
  return nx === 0 && ny === 0 ? { translate: null } : { translate: `${nx}px ${ny}px` }
}

/** The overrides that take a nudge away. */
export const unnudge = (by: 'translate' | 'offset'): Record<string, null> => (by === 'translate' ? { translate: null } : { left: null, top: null })

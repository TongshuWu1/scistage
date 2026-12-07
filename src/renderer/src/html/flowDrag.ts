import { findInTree, flowKind, type FlowKind } from '@core/html'
import type { Component, Slide } from '@core/schema'
import { editedElement } from './computed'

/**
 * Where a dragged object would go in a flow layout (spec I 4): the flow group (or flow slide) under the
 * pointer, its place among the items there, and what to draw for it (the insertion line, the gap it
 * falls in). Reads the drawn elements in the slide's shadow root; the model says which are flow groups.
 * Rectangles are in client pixels; the editor's layer turns them into slide pixels.
 */

export interface Rect {
  left: number
  top: number
  width: number
  height: number
}

export interface DropTarget {
  /** The flow group, or null for the flow slide itself. */
  parent: string | null
  /** The place among the objects there, counted as they are once the dragged one was taken out. */
  index: number
  /** The same place counted among the items one sees (1 = first), for the hint. */
  place: number
  kind: FlowKind
  /** Number of grid columns, for the group's tag. */
  columns: number
  container: Rect
  /** The insertion line. Vertical in a row or grid, flat in a column or stack. */
  line: Rect
  vertical: boolean
  /** The gap the line sits in, and its size in slide pixels, when there is one between two items. */
  gap: { rect: Rect; size: number } | null
}

const rectOf = (el: Element): Rect => {
  const r = el.getBoundingClientRect()
  return { left: r.left, top: r.top, width: r.width, height: r.height }
}

/** The model children of a flow container, in order. */
function childrenOf(slide: Slide, parent: string | null): Component[] {
  if (parent === null) return slide.components
  const g = findInTree(slide.components, parent)?.node
  return g?.type === 'group' ? g.children : []
}

/** Is this element a flow container: the flow slide's root, or a flow group? Returns its id (null for the slide) or undefined. */
function flowIdOf(el: Element, slide: Slide): string | null | undefined {
  if (el.hasAttribute('data-ss-root')) return slide.root?.arrange === 'flow' ? null : undefined
  const id = el.getAttribute('data-ss-id')
  if (!id) return undefined
  const c = findInTree(slide.components, id)?.node
  return c?.type === 'group' && c.props?.arrange === 'flow' ? id : undefined
}

/** The drawn element of an object, or of the slide root. */
export function elementOf(root: ShadowRoot, id: string | null): HTMLElement | null {
  return id === null ? root.querySelector<HTMLElement>('[data-ss-root]') : root.querySelector<HTMLElement>(`[data-ss-id="${CSS.escape(id)}"]`)
}

/** An object placed freely sits outside the flow, so it is not one of the places to drop between. */
const isPlaced = (c: Component): boolean => c.html?.style?.['position'] === 'absolute'

/**
 * The flow container under the point, for an object being dragged. The deepest one wins, but a flow group
 * that is itself an item of the one around it (a card in a grid) is only entered when the pointer is well
 * inside it: near its edges, the drop is a reorder among the cards, as in Figma.
 */
function containerAt(root: ShadowRoot, slide: Slide, x: number, y: number, dragId: string): { id: string | null; el: Element } | null {
  const dragEl = elementOf(root, dragId)
  const stack = root.elementsFromPoint(x, y)
  const found: { id: string | null; el: Element }[] = []
  for (const hit of stack) {
    for (let el: Element | null = hit; el; el = el.parentElement) {
      if (dragEl && (el === dragEl || dragEl.contains(el))) continue
      const id = flowIdOf(el, slide)
      if (id !== undefined && !found.some((f) => f.el === el)) found.push({ id, el })
      if (el.hasAttribute('data-ss-root')) break
    }
  }
  // Deepest first: the hit list runs from the top element down, and each walk goes outwards.
  found.sort((a, b) => (a.el.contains(b.el) ? 1 : b.el.contains(a.el) ? -1 : 0))
  for (let i = 0; i < found.length; i++) {
    const f = found[i]!
    const outer = found[i + 1]
    // The layout the object is in now is always a place to drop; another one only when the pointer is inside it.
    const holdsIt = dragEl !== null && f.el.contains(dragEl)
    if (!holdsIt && outer && f.el.parentElement === outer.el) {
      const r = rectOf(f.el)
      const mx = r.width * 0.25
      const my = r.height * 0.25
      if (x < r.left + mx || x > r.left + r.width - mx || y < r.top + my || y > r.top + r.height - my) continue
    }
    return f
  }
  return null
}

export function dropTargetAt(root: ShadowRoot, slide: Slide, x: number, y: number, dragId: string, scale: number): DropTarget | null {
  const at = containerAt(root, slide, x, y, dragId)
  if (!at) return null
  const cs = getComputedStyle(at.el)
  const kind = flowKind(cs.display, cs.flexDirection)
  const columns = kind === 'grid' ? cs.gridTemplateColumns.split(/\s+/).filter((t) => t && t !== 'none').length : 0
  const all = childrenOf(slide, at.id).filter((c) => c.id !== dragId)
  // The items one can drop between: drawn, in the flow, with a size.
  const items = all.flatMap((c, i) => {
    if (isPlaced(c)) return []
    const el = elementOf(root, c.id)
    if (!el || el.parentElement !== at.el) return []
    const r = rectOf(el)
    return r.width === 0 && r.height === 0 ? [] : [{ i, r }]
  })
  const container = rectOf(at.el)
  const vertical = kind === 'row' || kind === 'grid'
  if (items.length === 0) {
    const pad = 4
    const line = vertical ? { left: container.left + pad, top: container.top + pad, width: 3, height: Math.max(12, container.height - 2 * pad) } : { left: container.left + pad, top: container.top + pad, width: Math.max(12, container.width - 2 * pad), height: 3 }
    return { parent: at.id, index: all.length, place: 1, kind, columns, container, line, vertical, gap: null }
  }
  // The item nearest the pointer; before or after it along the line of items.
  const dist = (r: Rect): number => {
    const dx = Math.max(r.left - x, 0, x - (r.left + r.width))
    const dy = Math.max(r.top - y, 0, y - (r.top + r.height))
    return Math.hypot(dx, dy)
  }
  let k = 0
  for (let j = 1; j < items.length; j++) if (dist(items[j]!.r) < dist(items[k]!.r)) k = j
  const near = items[k]!
  const after = vertical ? x > near.r.left + near.r.width / 2 : y > near.r.top + near.r.height / 2
  const index = after ? near.i + 1 : near.i
  const place = (after ? k + 1 : k) + 1
  // The line sits in the middle of the gap between the two items, or just outside the end item.
  const prev = after ? near : items[k - 1]
  const next = after ? items[k + 1] : near
  const sameLine = (a: Rect, b: Rect): boolean => (vertical ? a.top < b.top + b.height && b.top < a.top + a.height : true)
  let gap: DropTarget['gap'] = null
  let line: Rect
  if (vertical) {
    const ref = (after ? prev : next)!.r
    const a = prev && next && sameLine(prev.r, next.r) ? prev.r.left + prev.r.width : null
    const b = prev && next && sameLine(prev.r, next.r) ? next.r.left : null
    const mid = a !== null && b !== null ? (a + b) / 2 : after ? ref.left + ref.width + 3 : ref.left - 3
    if (a !== null && b !== null && b > a) gap = { rect: { left: a, top: ref.top, width: b - a, height: ref.height }, size: Math.round((b - a) / scale) }
    line = { left: mid - 1.5, top: ref.top, width: 3, height: ref.height }
  } else {
    const ref = (after ? prev : next)!.r
    const a = prev && next ? prev.r.top + prev.r.height : null
    const b = prev && next ? next.r.top : null
    const mid = a !== null && b !== null ? (a + b) / 2 : after ? ref.top + ref.height + 3 : ref.top - 3
    if (a !== null && b !== null && b > a) gap = { rect: { left: ref.left, top: a, width: ref.width, height: b - a }, size: Math.round((b - a) / scale) }
    line = { left: ref.left, top: mid - 1.5, width: ref.width, height: 3 }
  }
  return { parent: at.id, index, place, kind, columns, container, line, vertical, gap }
}

/** The element that `left` and `top` count from once the object is placed freely: its nearest positioned ancestor. */
export function containingBlock(el: Element): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p.hasAttribute('data-ss-root')) return p
    if (getComputedStyle(p).position !== 'static') return p
  }
  return null
}

/** Where an element shows, relative to its containing block's padding edge, in slide pixels, border-box size. */
export function boxInBlock(el: Element, scale: number): { x: number; y: number; w: number; h: number } | null {
  const block = containingBlock(el)
  if (!block) return null
  const r = el.getBoundingClientRect()
  const b = block.getBoundingClientRect()
  const round = (v: number): number => Math.round(v * 10) / 10
  return { x: round((r.left - b.left) / scale - block.clientLeft), y: round((r.top - b.top) / scale - block.clientTop), w: round(r.width / scale), h: round(r.height / scale) }
}

/** Words for the group's tag while dragging: "Grid · 3 columns". */
export function kindLabel(t: Pick<DropTarget, 'kind' | 'columns' | 'parent'>): string {
  const name = { row: 'Row', column: 'Column', grid: 'Grid', stack: 'Stack' }[t.kind]
  const what = t.parent === null ? 'Slide' : name
  return t.kind === 'grid' ? `${what === 'Slide' ? 'Slide · grid' : what} · ${t.columns} column${t.columns === 1 ? '' : 's'}` : t.parent === null ? `Slide · ${name.toLowerCase()}` : name
}

/**
 * The flow layout under the middle of one of SciStage's own objects on an imported slide, and its place
 * there, for "Add to this group". Null when the slide is not drawn here or nothing is under it.
 */
export function flowTargetUnder(slide: Slide, c: Component): { parent: string | null; index: number } | null {
  const rootEl = editedElement(':root')
  const sh = rootEl?.getRootNode()
  const comp = document.querySelector(`main.canvas .comp[data-id="${CSS.escape(c.id)}"]`)
  if (!rootEl || !(sh instanceof ShadowRoot) || !comp) return null
  const r = comp.getBoundingClientRect()
  const scale = rootEl.offsetWidth > 0 ? rootEl.getBoundingClientRect().width / rootEl.offsetWidth : 1
  const t = dropTargetAt(sh, slide, r.left + r.width / 2, r.top + r.height / 2, c.id, scale)
  return t ? { parent: t.parent, index: t.index } : null
}

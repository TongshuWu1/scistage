import type { Component, GroupComponent, Layout } from './schema'
import { moveBy, outOfGroup, turn, unionBox, visualBounds } from './geometry'

export type AlignMode = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'

/**
 * Align objects. Two or more are aligned to each other (to the box around them all);
 * a single object is aligned to the slide. Returns the moved objects in the same order.
 */
export function align(items: Component[], mode: AlignMode, canvas: { width: number; height: number }): Component[] {
  if (items.length === 0) return items
  const frame: Layout = items.length === 1 ? { x: 0, y: 0, w: canvas.width, h: canvas.height } : unionBox(items.map(visualBounds))
  return items.map((c) => {
    const b = visualBounds(c)
    switch (mode) {
      case 'left':
        return moveBy(c, frame.x - b.x, 0)
      case 'center':
        return moveBy(c, Math.round(frame.x + frame.w / 2 - (b.x + b.w / 2)), 0)
      case 'right':
        return moveBy(c, frame.x + frame.w - (b.x + b.w), 0)
      case 'top':
        return moveBy(c, 0, frame.y - b.y)
      case 'middle':
        return moveBy(c, 0, Math.round(frame.y + frame.h / 2 - (b.y + b.h / 2)))
      case 'bottom':
        return moveBy(c, 0, frame.y + frame.h - (b.y + b.h))
    }
  })
}

/**
 * Space three or more objects evenly: the outermost two stay put and the gaps between
 * neighbours become equal. Returns the objects in their original order.
 */
export function distribute(items: Component[], axis: 'horizontal' | 'vertical'): Component[] {
  if (items.length < 3) return items
  const start = (b: Layout): number => (axis === 'horizontal' ? b.x : b.y)
  const size = (b: Layout): number => (axis === 'horizontal' ? b.w : b.h)
  const sorted = [...items].sort((a, b) => start(visualBounds(a)) - start(visualBounds(b)) || a.id.localeCompare(b.id))
  const first = visualBounds(sorted[0]!)
  const last = visualBounds(sorted.at(-1)!)
  const total = sorted.reduce((sum, c) => sum + size(visualBounds(c)), 0)
  const gap = (start(last) + size(last) - start(first) - total) / (sorted.length - 1)
  const moved = new Map<string, Component>()
  let at = start(first)
  for (const c of sorted) {
    const b = visualBounds(c)
    const d = Math.round(at - start(b))
    moved.set(c.id, axis === 'horizontal' ? moveBy(c, d, 0) : moveBy(c, 0, d))
    at += size(b) + gap
  }
  return items.map((c) => moved.get(c.id)!)
}

/** Wrap objects in a group. Their positions become relative to the group's top-left corner. */
export function makeGroup(id: string, items: Component[]): GroupComponent {
  const box = unionBox(items.map(visualBounds))
  return {
    id,
    type: 'group',
    layout: box,
    rotation: 0,
    locked: false,
    hidden: false,
    // One click step for the whole group: it appears when its earliest member would have.
    step: Math.min(...items.map((c) => c.step)),
    children: items.map((c) => ({ ...moveBy(c, -box.x, -box.y), step: 0 }))
  }
}

/**
 * The group's children, back in the coordinates the group itself is in. They take over its click step,
 * and a turned group hands its angle to each of them, so the slide looks the same.
 */
export function groupChildren(g: GroupComponent): Component[] {
  return g.children.map((c) => ({ ...outOfGroup(g, c), step: g.step }))
}

/** After children were edited: make the group's box fit them again without moving them on the slide. */
export function refitGroup(g: GroupComponent): GroupComponent {
  const inner = unionBox(g.children.map(visualBounds))
  if (inner.x === 0 && inner.y === 0 && inner.w === g.layout.w && inner.h === g.layout.h) return g
  // A turned group turns around the centre of its box. The box changes, so its corner is placed
  // such that the new centre lands where the children's centre already is on the slide.
  const [sx, sy] = turn(inner.x + inner.w / 2 - g.layout.w / 2, inner.y + inner.h / 2 - g.layout.h / 2, g.rotation)
  const round = (v: number): number => Math.round(v * 100) / 100
  return {
    ...g,
    layout: { x: round(g.layout.x + g.layout.w / 2 + sx - inner.w / 2), y: round(g.layout.y + g.layout.h / 2 + sy - inner.h / 2), w: inner.w, h: inner.h },
    children: g.children.map((c) => moveBy(c, -inner.x, -inner.y))
  }
}

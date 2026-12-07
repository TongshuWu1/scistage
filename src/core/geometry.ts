import { normalizeRotation, type Component, type Layout } from './schema'

/** Which edges a resize handle moves, e.g. 'nw' = top-left corner, 'e' = right edge. */
export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
export const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

const MIN = 20

/**
 * New layout after dragging a resize handle by (dx, dy) slide pixels.
 * With keepAspect, corner handles keep the width-to-height ratio (used for pictures and video);
 * edge handles always change one side only.
 */
export function resize(orig: Layout, handle: Handle, dx: number, dy: number, keepAspect = false): Layout {
  if (keepAspect && handle.length === 2) {
    const fx = (orig.w + (handle.includes('e') ? dx : -dx)) / orig.w
    const fy = (orig.h + (handle.includes('s') ? dy : -dy)) / orig.h
    // Follow whichever direction the pointer moved further, and never go below the minimum size.
    const f = Math.max(Math.abs(fx - 1) >= Math.abs(fy - 1) ? fx : fy, MIN / orig.w, MIN / orig.h)
    const w = Math.round(orig.w * f)
    const h = Math.round(orig.h * f)
    return {
      x: handle.includes('w') ? orig.x + orig.w - w : orig.x,
      y: handle.includes('n') ? orig.y + orig.h - h : orig.y,
      w,
      h
    }
  }
  let { x, y, w, h } = orig
  if (handle.includes('e')) w = Math.max(MIN, orig.w + dx)
  if (handle.includes('s')) h = Math.max(MIN, orig.h + dy)
  if (handle.includes('w')) {
    w = Math.max(MIN, orig.w - dx)
    x = orig.x + orig.w - w
  }
  if (handle.includes('n')) {
    h = Math.max(MIN, orig.h - dy)
    y = orig.y + orig.h - h
  }
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) }
}

export interface SnapResult {
  layout: Layout
  /** Guide lines to draw: vertical lines at these x, horizontal lines at these y. */
  guidesX: number[]
  guidesY: number[]
}

/**
 * Snap a moving box to the slide (edges, centre) and to other objects (edges, centres),
 * like the smart guides in PowerPoint and Google Slides.
 */
export function snapMove(layout: Layout, others: Layout[], canvas: { width: number; height: number }, threshold: number): SnapResult {
  const targetsX = [0, canvas.width / 2, canvas.width, ...others.flatMap((o) => [o.x, o.x + o.w / 2, o.x + o.w])]
  const targetsY = [0, canvas.height / 2, canvas.height, ...others.flatMap((o) => [o.y, o.y + o.h / 2, o.y + o.h])]

  const best = (pos: number, size: number, targets: number[]): { delta: number; guide: number } | null => {
    let found: { delta: number; guide: number } | null = null
    for (const t of targets) {
      for (const anchor of [pos, pos + size / 2, pos + size]) {
        const d = t - anchor
        if (Math.abs(d) <= threshold && (!found || Math.abs(d) < Math.abs(found.delta))) found = { delta: d, guide: t }
      }
    }
    return found
  }

  const sx = best(layout.x, layout.w, targetsX)
  const sy = best(layout.y, layout.h, targetsY)
  return {
    layout: { ...layout, x: Math.round(layout.x + (sx?.delta ?? 0)), y: Math.round(layout.y + (sy?.delta ?? 0)) },
    guidesX: sx ? [sx.guide] : [],
    guidesY: sy ? [sy.guide] : []
  }
}

// ---- one way to ask "where is this object?" ----------------------------------
// Boxes, lines and groups store their position differently. Everything outside this
// file goes through these three helpers instead of reading a component's fields.

/** The box an object occupies on its slide (or inside its group). A line's box is at least 1 px each way. */
export function boundsOf(c: Component): Layout {
  if (c.type !== 'line') return c.layout
  const [[x1, y1], [x2, y2]] = c.props.points
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.max(1, Math.abs(x2 - x1)), h: Math.max(1, Math.abs(y2 - y1)) }
}

/** The same object, moved by (dx, dy). Children of a group move with it, because they are stored relative to it. */
export function moveBy<T extends Component>(c: T, dx: number, dy: number): T {
  if (dx === 0 && dy === 0) return c
  if (c.type === 'line') {
    const [[x1, y1], [x2, y2]] = c.props.points
    return { ...c, props: { ...c.props, points: [[x1 + dx, y1 + dy], [x2 + dx, y2 + dy]] } }
  }
  return { ...c, layout: { ...c.layout, x: c.layout.x + dx, y: c.layout.y + dy } }
}

/**
 * The same object, placed and sized to fill box. A line's end points and a group's
 * children are scaled in proportion; font sizes and line widths are not changed.
 */
export function setBounds<T extends Component>(c: T, box: Layout): T {
  if (c.type === 'line') {
    const [[x1, y1], [x2, y2]] = c.props.points
    const x0 = Math.min(x1, x2)
    const y0 = Math.min(y1, y2)
    const sx = x1 === x2 ? 0 : box.w / Math.abs(x2 - x1)
    const sy = y1 === y2 ? 0 : box.h / Math.abs(y2 - y1)
    const map = (x: number, y: number): [number, number] => [box.x + (x - x0) * sx, box.y + (y - y0) * sy]
    return { ...c, props: { ...c.props, points: [map(x1, y1), map(x2, y2)] } }
  }
  if (c.type === 'group') {
    const sx = box.w / c.layout.w
    const sy = box.h / c.layout.h
    const children =
      sx === 1 && sy === 1
        ? c.children
        : c.children.map((k) => {
            const b = boundsOf(k)
            // A flat line stays flat: its 1 px minimum box is not a real size to scale.
            return setBounds(k, { x: b.x * sx, y: b.y * sy, w: Math.max(1, b.w * sx), h: Math.max(1, b.h * sy) })
          })
    return { ...c, layout: { ...box }, children }
  }
  return { ...c, layout: { ...box } }
}

// ---- rotation -------------------------------------------------------------------
// layout is always the upright box; an object turns clockwise around the centre of that box.

const rad = (deg: number): number => (deg * Math.PI) / 180
const round2 = (v: number): number => Math.round(v * 100) / 100

/** How far an object is turned, in degrees. Lines have no rotation: they are turned by moving an end. */
export const rotationOf = (c: Component): number => (c.type === 'line' ? 0 : c.rotation)

/** The vector (x, y) turned clockwise by deg degrees (y points down, as on a slide). */
export function turn(x: number, y: number, deg: number): [number, number] {
  if (deg === 0) return [x, y]
  const cos = Math.cos(rad(deg))
  const sin = Math.sin(rad(deg))
  return [x * cos - y * sin, x * sin + y * cos]
}

/** A movement on the slide, as seen from inside a frame turned by r degrees. */
export function toLocal(dx: number, dy: number, r: number): { dx: number; dy: number } {
  const [x, y] = turn(dx, dy, -r)
  return { dx: x, dy: y }
}

/** The four corners of a box turned by r degrees around its centre: top-left, top-right, bottom-right, bottom-left. */
export function cornersOf(box: Layout, r: number): [number, number][] {
  const cx = box.x + box.w / 2
  const cy = box.y + box.h / 2
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([sx, sy]) => {
    const [x, y] = turn((sx * box.w) / 2, (sy * box.h) / 2, r)
    return [cx + x, cy + y]
  })
}

/**
 * The upright box around the object as it is seen, turned. boundsOf stays the stored, unturned box.
 * A group's box wraps its children (makeGroup and refitGroup keep it so), so turning that box covers them.
 */
export function visualBounds(c: Component): Layout {
  const b = boundsOf(c)
  const r = rotationOf(c)
  if (r === 0) return b
  const pts = cornersOf(b, r)
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => p[1])
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x: round2(x), y: round2(y), w: round2(Math.max(...xs) - x), h: round2(Math.max(...ys) - y) }
}

/** True when the object is turned, or is a group with anything turned inside. Such groups only resize in proportion. */
export function hasRotation(c: Component): boolean {
  return rotationOf(c) !== 0 || (c.type === 'group' && c.children.some(hasRotation))
}

/**
 * resize() for a box turned by r degrees. (dx, dy) is the pointer movement on the slide.
 * The handle opposite the dragged one stays where it is on the slide.
 */
export function resizeRotated(orig: Layout, r: number, handle: Handle, dx: number, dy: number, keepAspect = false): Layout {
  if (r === 0) return resize(orig, handle, dx, dy, keepAspect)
  const local = toLocal(dx, dy, r)
  const next = resize(orig, handle, local.dx, local.dy, keepAspect)
  // Where the fixed point sits in the box: 0 = left or top, 1 = right or bottom, 0.5 = the middle of that side.
  const ax = handle.includes('e') ? 0 : handle.includes('w') ? 1 : 0.5
  const ay = handle.includes('s') ? 0 : handle.includes('n') ? 1 : 0.5
  const [fx, fy] = turn((ax - 0.5) * orig.w, (ay - 0.5) * orig.h, r)
  const [nx, ny] = turn((ax - 0.5) * next.w, (ay - 0.5) * next.h, r)
  const cx = orig.x + orig.w / 2 + fx - nx
  const cy = orig.y + orig.h / 2 + fy - ny
  return { x: round2(cx - next.w / 2), y: round2(cy - next.h / 2), w: next.w, h: next.h }
}

/**
 * A child of a group as it sits outside the group: its centre is carried around the group's centre
 * by the group's angle, and it takes that angle on top of its own. Nothing changes on screen.
 */
export function outOfGroup<T extends Component>(group: { layout: Layout; rotation: number }, child: T): T {
  const g = group.layout
  const r = group.rotation
  if (r === 0) return moveBy(child, g.x, g.y)
  const gx = g.x + g.w / 2
  const gy = g.y + g.h / 2
  /** A point inside the group, on the slide. */
  const place = (x: number, y: number): [number, number] => {
    const [tx, ty] = turn(x - g.w / 2, y - g.h / 2, r)
    return [round2(gx + tx), round2(gy + ty)]
  }
  if (child.type === 'line') {
    const [[x1, y1], [x2, y2]] = child.props.points
    return { ...child, props: { ...child.props, points: [place(x1, y1), place(x2, y2)] } }
  }
  const l = child.layout
  const [cx, cy] = place(l.x + l.w / 2, l.y + l.h / 2)
  return { ...child, layout: { ...l, x: round2(cx - l.w / 2), y: round2(cy - l.h / 2) }, rotation: normalizeRotation(r + child.rotation) }
}

/** The opposite of outOfGroup: an object on the slide, as a child of the group. */
export function intoGroup<T extends Component>(group: { layout: Layout; rotation: number }, c: T): T {
  const g = group.layout
  const r = group.rotation
  if (r === 0) return moveBy(c, -g.x, -g.y)
  const place = (x: number, y: number): [number, number] => {
    const [tx, ty] = turn(x - (g.x + g.w / 2), y - (g.y + g.h / 2), -r)
    return [round2(g.w / 2 + tx), round2(g.h / 2 + ty)]
  }
  if (c.type === 'line') {
    const [[x1, y1], [x2, y2]] = c.props.points
    return { ...c, props: { ...c.props, points: [place(x1, y1), place(x2, y2)] } }
  }
  const l = c.layout
  const [cx, cy] = place(l.x + l.w / 2, l.y + l.h / 2)
  return { ...c, layout: { ...l, x: round2(cx - l.w / 2), y: round2(cy - l.h / 2) }, rotation: normalizeRotation(c.rotation - r) }
}

/** True for pictures and video, and for groups that contain any: these keep their shape when resized by a corner. */
export function hasMedia(c: Component): boolean {
  return c.type === 'image' || c.type === 'video' || (c.type === 'group' && c.children.some(hasMedia))
}

export const intersects = (a: Layout, b: Layout): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
export const contains = (b: Layout, x: number, y: number): boolean => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h

/** Snap the direction from one point to another to the nearest 45 degrees, keeping the length. */
export function snapAngle(from: [number, number], to: [number, number]): [number, number] {
  const dx = to[0] - from[0]
  const dy = to[1] - from[1]
  const len = Math.hypot(dx, dy)
  const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4)
  return [Math.round(from[0] + len * Math.cos(a)), Math.round(from[1] + len * Math.sin(a))]
}

/** Smallest box that contains all the given boxes. */
export function unionBox(boxes: Layout[]): Layout {
  if (boxes.length === 0) return { x: 0, y: 0, w: 1, h: 1 }
  const x = Math.min(...boxes.map((b) => b.x))
  const y = Math.min(...boxes.map((b) => b.y))
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y }
}

/**
 * Resize several objects together, as if they were one group: the box around them (`from`) becomes `to`, and every
 * object is scaled and moved with it, the same maths as resizing a group. Each object's centre keeps its place in the
 * box. Turned objects need the same scale both ways (the caller keeps the shape), otherwise they would be skewed.
 */
export function resizeTogether<T extends Component>(items: T[], from: Layout, to: Layout): T[] {
  const sx = from.w > 0 ? to.w / from.w : 1
  const sy = from.h > 0 ? to.h / from.h : 1
  return items.map((c) => {
    const b = boundsOf(c)
    const cx = to.x + (b.x + b.w / 2 - from.x) * sx
    const cy = to.y + (b.y + b.h / 2 - from.y) * sy
    // A flat line stays flat: its 1 px minimum box is not a real size to scale.
    const w = Math.max(1, b.w * sx)
    const h = Math.max(1, b.h * sy)
    return setBounds(c, { x: round2(cx - w / 2), y: round2(cy - h / 2), w: round2(w), h: round2(h) })
  })
}

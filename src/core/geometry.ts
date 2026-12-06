import type { Layout } from './schema'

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

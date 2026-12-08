/**
 * W10.3: new objects do not land exactly on each other. They move together, 40 px right and down at a time, while any
 * of them has its top-left corner on another object's corner, or its centre within 20 px of another object's centre.
 * At most 10 steps, and only while they all stay inside the slide; when no step is free they stay where they were
 * asked to go. There is no area test on purpose: a background picture would otherwise push everything to the edge.
 */
import { boundsOf } from './geometry'
import type { Component } from './schema'

export const PLACE_STEP = 40
export const PLACE_STEPS = 10
export const CENTRE_NEAR = 20

/** How far (the same in x and y) to move the new objects so that none hides on top of one already there. */
export function placementShift(existing: Component[], fresh: Component[], canvas: { width: number; height: number }): number {
  const old = existing.map(boundsOf)
  const boxes = fresh.map(boundsOf)
  const taken = (d: number): boolean =>
    boxes.some((f) =>
      old.some((c) => (c.x === f.x + d && c.y === f.y + d) || Math.hypot(c.x + c.w / 2 - (f.x + d + f.w / 2), c.y + c.h / 2 - (f.y + d + f.h / 2)) <= CENTRE_NEAR)
    )
  const inside = (d: number): boolean => boxes.every((f) => f.x + d + f.w <= canvas.width && f.y + d + f.h <= canvas.height)
  for (let i = 0; i <= PLACE_STEPS; i++) {
    const d = i * PLACE_STEP
    if (i > 0 && !inside(d)) break
    if (!taken(d)) return d
  }
  return 0
}

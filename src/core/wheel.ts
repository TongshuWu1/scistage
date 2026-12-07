// The quick wheel has eight slots around the point where the right mouse button went down.

/** Nearer to the middle than this (in pixels), letting go cancels. */
export const WHEEL_DEAD = 40

/** Which of the eight slots lies in the direction (dx, dy) from the middle: 0 is up, then clockwise. Null in the middle. */
export function slotAt(dx: number, dy: number): number | null {
  if (Math.hypot(dx, dy) < WHEEL_DEAD) return null
  const deg = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360
  return Math.round(deg / 45) % 8
}

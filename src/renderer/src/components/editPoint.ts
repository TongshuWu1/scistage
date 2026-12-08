/**
 * Where on the screen the double-click that opens a text box was, so the editor can put the caret
 * there instead of at the end (by-hand trial). Kept for one opening only and for a short time, so
 * opening by typing or by Enter still starts at the end.
 */
let point: { x: number; y: number; at: number } | null = null

export function noteEditPoint(x: number, y: number): void {
  point = { x, y, at: performance.now() }
}

/** The point, if a double-click asked for this opening, once. */
export function takeEditPoint(): { x: number; y: number } | null {
  const p = point
  point = null
  return p && performance.now() - p.at < 1500 ? { x: p.x, y: p.y } : null
}

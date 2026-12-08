/**
 * Where on the screen the double-click that opens a text box was, so the editor can put the caret
 * there instead of at the end (by-hand trial). It lasts until the person's next key or press, and at
 * most 1.5 s, so opening by typing or by Enter still starts at the end.
 *
 * Reading it does not use it up: the editor's mount effect may run twice (React StrictMode, or a real
 * remount of the same opening), and each run must find the same point. Before, the first run took the
 * point and the second put the caret at the end (strict e2e, PR 72).
 */
let point: { x: number; y: number; at: number } | null = null
let listening = false

const forget = (): void => {
  point = null
}

export function noteEditPoint(x: number, y: number): void {
  point = { x, y, at: performance.now() }
  if (!listening && typeof window !== 'undefined') {
    listening = true
    // Capture phase, so the editor's own handlers cannot stop it.
    window.addEventListener('keydown', forget, true)
    window.addEventListener('pointerdown', forget, true)
  }
}

/** The point of the double-click that opened this box, if it is still the latest thing the person did. */
export function editPoint(): { x: number; y: number } | null {
  return point && performance.now() - point.at < 1500 ? { x: point.x, y: point.y } : null
}

// One drag is one undo step. A widget that changes a value many times during a drag (a number
// being dragged, the colour wheel) says when the drag starts and ends; while it lasts, App's
// `execute` adds every change with the same key to the step the drag began, however long it takes.

let held = false
let first = false

/** A drag begins: its first change starts an undo step as usual. */
export function beginGesture(): void {
  held = true
  first = true
}
export function endGesture(): void {
  held = false
  first = false
}
/**
 * Asked by `execute` for each change. 'first': the drag's first change, which begins a step of its own even
 * right after another drag of the same value. 'later': it joins the step the drag began, even after a pause.
 */
export function gestureChange(): 'none' | 'first' | 'later' {
  if (!held) return 'none'
  if (first) return (first = false), 'first'
  return 'later'
}

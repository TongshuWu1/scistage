/**
 * The folder question (spec M2, 1.2): when it may be asked, and the line that says how long Claude waits.
 * Plain functions, so that they can be tested without the app.
 */

/** Why the question can't be asked now, or null if it can. Never during a slide show; one question at a time. */
export function consentRefusal(s: { presenting: boolean; asking: boolean }): 'presenting' | 'busy' | null {
  if (s.presenting) return 'presenting'
  if (s.asking) return 'busy'
  return null
}

/** "Claude waits 50 s for your answer", counting down in the last 10 seconds. */
export function waitText(totalMs: number, leftMs: number): string {
  const left = Math.max(0, Math.ceil(leftMs / 1000))
  if (left <= 10) return `Claude stops waiting in ${left} s`
  return `Claude waits ${Math.round(totalMs / 1000)} s for your answer`
}

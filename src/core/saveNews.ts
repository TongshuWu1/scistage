/**
 * What the screen reader is told about saving (UI audit K6). The app saves after every change, so the routine
 * "Saving…" and "Saved" stay silent; only what needs the person is said: "Not saved", the first "Saved" after it,
 * and "Read-only" when such a presentation opens.
 */
export type SaveShown = 'readOnly' | 'saved' | 'saving' | 'failed' | 'outside'

/** `bad` is whether the last thing said was a problem. Returns what to say now (null: nothing) and the new `bad`. */
export function saveNews(now: SaveShown, bad: boolean): { say: string | null; bad: boolean } {
  if (now === 'readOnly') return { say: 'Read-only', bad: false }
  if (now === 'failed' || now === 'outside') return { say: 'Not saved', bad: true }
  if (now === 'saved' && bad) return { say: 'Saved', bad: false }
  return { say: null, bad }
}

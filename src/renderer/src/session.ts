/**
 * Closing the window, and stopping autosave after an error.
 * Kept outside React on purpose: it must still work when the page's own code has failed.
 */

let stopped = false
/** Writes the last changes. Resolves true when the window may close, false when the page is asking the user first. */
let beforeClose: (() => Promise<boolean>) | null = null

/** After an error on the page nothing more is written, so a broken state never reaches the file. */
export const stopAutosave = (): void => {
  stopped = true
  beforeClose = null
}
export const autosaveStopped = (): boolean => stopped

export const setBeforeClose = (fn: (() => Promise<boolean>) | null): void => {
  if (!stopped) beforeClose = fn
}

// The component gallery can be opened as a plain page, without the app around it: then there is nothing to listen to.
window.scistage?.onCloseRequest(() => {
  const ask = beforeClose
  if (!ask) return window.scistage.closeReady(true)
  void ask().then(
    (ok) => window.scistage.closeReady(ok),
    () => window.scistage.closeReady(true)
  )
})

import { useCallback, useEffect, useRef } from 'react'
import { flushSync } from 'react-dom'
import { serializeDeck, type Deck } from '@core/schema'
import { retryDelayMs } from '@core/library'
import { fileErrorSentence } from '@core/fileErrors'
import { replaceItems, setScopeItems } from '@core/edit'
import { commitActiveEditor, onEditorChange, peekActiveEditor } from '../components/RichEditor'
import { autosaveStopped, setBeforeClose } from '../session'
import { withText } from './shared'
import type { DocCtx } from './useDocument'

/** App wiring and autosave: every change is written a moment later; flush() writes now, settle() before leaving. */
export function useAutosave(c: DocCtx) {
  const { deck, live, pres, previewRef, setAsk, setPres, setSaveDetail, setSaveError, setSaveState, setSaveStuck, setStatus, setToast, toast, view } = c
  // ---- autosave --------------------------------------------------------------
  // Every change is written to the presentation's file a moment later: 0.8 s after the last
  // edit, and at least every 5 s while edits keep coming. There is no Save command.

  const auto = useRef({
    /** The deck that is on disk, and the text of an open text box that was written with it. */
    saved: null as Deck | null,
    draft: null as string | null,
    timer: null as ReturnType<typeof setTimeout> | null,
    /** When the oldest change that is not on disk yet was made. */
    since: 0,
    attempt: 0,
    retrying: false,
    /** The banner about a save that keeps failing is showing. */
    stuck: false,
    /** Writing waits for the user's answer: the file changed outside SciStage. */
    blocked: false,
    writing: null as Promise<boolean> | null,
    /** The number given to the presentation that is open, at the moment it was loaded. See History.owner. */
    owner: 0,
    /** The deck a Restore just put in place, with an empty undo list: Ctrl+Z then says why it does nothing (audit I5). */
    restored: null as Deck | null
  })

  /** The deck as it should be on disk: with the text of a text box that is still open, so typing is saved too. */
  const deckToWrite = (): { deck: Deck; base: Deck; draft: string | null } => {
    const l = live.current
    const r = l.editingId ? peekActiveEditor() : null
    // The objects as they are saved, not as a selected click shows them: words belong to the object on every click.
    const c = r ? l.savedItems.find((x) => x.id === l.editingId) : undefined
    if (!r || !c) return { deck: l.deck, base: l.deck, draft: null }
    return { deck: setScopeItems(l.deck, l.slideId, l.entered, replaceItems(l.savedItems, [withText(c, r)])), base: l.deck, draft: JSON.stringify(r) }
  }

  /** The write did not happen: keep the work in memory, say so, and try again after 1, 2, 5, then every 10 seconds. */
  const failed = (error: string, detail: string): void => {
    const a = auto.current
    // A save problem needs the person: a window in the tray comes back (spec M4, R8). Once, not at every retry.
    if (!a.retrying) window.scistage.needPerson()
    setSaveState('failed')
    setSaveError(error)
    setSaveDetail(detail)
    // The first retry failed too: the chip alone is easy to miss, so a banner says it (W9.1).
    if (a.retrying && !a.stuck) {
      a.stuck = true
      setSaveStuck(true)
    }
    a.retrying = true
    if (a.timer) clearTimeout(a.timer)
    a.timer = setTimeout(() => void flushRef.current(), retryDelayMs(a.attempt++))
  }
  const flushRef = useRef<() => Promise<boolean>>(() => Promise.resolve(true))

  /**
   * "Keep mine" could not be written (W9.6): the main process remembers the choice, and from here it is a failed save
   * like any other, with the chip, the retries and the banner. It finishes by itself once the folder can be written.
   */
  const keepMineFailed = (error: string, detail: string): void => {
    const a = auto.current
    a.blocked = false
    // Whatever was on disk before, ours is not: the next try writes.
    a.saved = null
    a.draft = null
    failed(error, detail)
  }

  /** Write now. Resolves true when everything is on disk. */
  const flush = useCallback(async (): Promise<boolean> => {
    const a = auto.current
    if (a.timer) clearTimeout(a.timer)
    a.timer = null
    if (a.writing) await a.writing
    const l = live.current
    // While an old version is being looked at there is nothing to write: the working copy is untouched.
    if (autosaveStopped() || !l.pres || previewRef.current) return true
    // The one place that writes checks whose deck it holds. A deck that was not loaded from this presentation
    // (the empty one behind Home, a version being looked at) is never written over it, whatever path led here.
    if (l.owner !== a.owner) {
      console.error(`Autosave skipped: the deck on screen (owner ${String(l.owner)}) does not belong to the open presentation (owner ${a.owner}).`)
      return true
    }
    const next = deckToWrite()
    if (next.base === a.saved && next.draft === a.draft) {
      // Nothing is owed after all (a write was planned for a deck that "Load their version" then replaced): the chip
      // must not stay on "Saving…".
      setSaveState((st) => (st === 'saving' ? 'saved' : st))
      return true
    }
    if (l.pres.readOnly || a.blocked) return false
    // A retry is not shown as "Saving…": while a streak of failures lasts, the chip stays "Not saved" and the banner
    // stays where it is, so nothing under it jumps at every try.
    if (!a.retrying) setSaveState('saving')
    /** The streak of failed writes is over, by a save or because another state takes over (changed outside, read-only). */
    const endStreak = (): boolean => {
      const was = a.stuck
      a.attempt = 0
      a.retrying = false
      a.stuck = false
      if (was) setSaveStuck(false)
      return was
    }
    a.writing = window.scistage.writePresentation(serializeDeck(next.deck)).then(
      (r) => {
        a.writing = null
        if (r.ok) {
          a.saved = next.base
          a.draft = next.draft
          a.since = 0
          if (endStreak()) setStatus({ kind: 'info', text: 'Saved again' })
          const now = deckToWrite()
          if (now.base !== a.saved || now.draft !== a.draft) scheduleRef.current()
          else setSaveState('saved')
          return true
        }
        if (r.reason === 'outside') {
          // Their own banners take over. The streak ends here, so that writing starts again once this is settled.
          endStreak()
          a.blocked = true
          setSaveState('outside')
        } else if (r.reason === 'readonly') {
          endStreak()
          setPres((p) => (p ? { ...p, readOnly: true } : p))
          setSaveState('saved')
        } else {
          failed(r.error, r.detail ?? '')
        }
        return false
      },
      (err: unknown) => {
        // The call itself failed (the main process threw, or was not there to answer). It is a failed write like
        // any other: before W9.3 nothing was set here, and the chip said "Saving…" for ever.
        a.writing = null
        const detail = err instanceof Error ? err.message : String(err)
        // The main process could not log this one itself. Once per streak, as it does.
        if (!a.retrying) console.error(`Saving the presentation failed: the save call did not answer: ${detail}`)
        failed(fileErrorSentence('', 'write'), detail)
        return false
      }
    )
    return a.writing
  }, [])

  flushRef.current = flush

  /** Something changed: write soon. */
  const schedule = (): void => {
    const a = auto.current
    const l = live.current
    if (autosaveStopped() || previewRef.current || l.view !== 'editor' || !l.pres || l.pres.readOnly || a.blocked || a.retrying) return
    const next = deckToWrite()
    if (next.base === a.saved && next.draft === a.draft) return
    const now = Date.now()
    if (!a.since) a.since = now
    if (a.timer) clearTimeout(a.timer)
    a.timer = setTimeout(() => void flush(), Math.max(0, Math.min(800, a.since + 5000 - now)))
    setSaveState((st) => (st === 'saved' ? 'saving' : st))
  }
  const scheduleRef = useRef(schedule)
  scheduleRef.current = schedule

  useEffect(() => scheduleRef.current(), [deck, view, pres])
  useEffect(() => onEditorChange(() => scheduleRef.current()), [])
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 10000)
    return () => clearTimeout(t)
  }, [toast])
  // Leaving the window is a good moment to write: another program may be about to read the file.
  useEffect(() => {
    const onBlur = (): void => void flush()
    window.addEventListener('blur', onBlur)
    return () => window.removeEventListener('blur', onBlur)
  }, [flush])

  /** Close an open text box and take its text into the deck right now, not on the next tick. */
  const commitText = (): void => flushSync(() => commitActiveEditor())

  /** Close open text, write, and say whether everything is on disk. */
  const settle = async (): Promise<boolean> => {
    commitText()
    const ok = await flush()
    if (ok) return true
    const l = live.current
    // A read-only presentation that was not changed has nothing to lose.
    return !!l.pres?.readOnly && l.deck === auto.current.saved
  }

  // The window is closing: write the last changes first. Only if that fails is the user asked.
  useEffect(() => {
    setBeforeClose(async () => {
      if (live.current.view !== 'editor' || (await settle())) return true
      setAsk({ kind: 'leave', go: () => window.scistage.closeReady(true) })
      return false
    })
    return () => setBeforeClose(null)
  }, [])

  return { auto, deckToWrite, flush, schedule, scheduleRef, commitText, settle, keepMineFailed }
}

export type AutosaveCtx = DocCtx & ReturnType<typeof useAutosave>

import { serializeDeck } from '@core/schema'
import { initHistory } from '@core/history'
import type { VersionEntry } from '@core/versions'
import type { AutosaveCtx } from './useAutosave'

/** Versions: save a numbered one, look at an old one, restore, save a copy, and the outside-change choice. */
export function useVersions(c: AutosaveCtx) {
  const {
    auto, commitText, flush, histRef, keepMineFailed, setFailNote, live, previewRef, scheduleRef, setAsk, setEnteredGroupId, setHist, setJustSaved, setLatest,
    setPreview, setSaveState, setSelectedIds, setSlideIndex, setStatus, setToast, setTool, setVersionDeck
  } = c
  // ---- versions ----

  /** Something the person just asked for did not work: the status line says why, and a note in the danger tone too (W9.6). */
  const failedAsk = (text: string): void => {
    setStatus({ kind: 'error', text })
    setFailNote(text)
  }

  /** Ctrl+S: keep the presentation as it is now as the next numbered version. */
  const saveVersion = (): void => {
    if (previewRef.current || !live.current.pres) return
    if (live.current.pres.readOnly) return setStatus({ kind: 'error', text: 'This presentation is read-only here, so versions cannot be saved. Save a copy first.', lasting: true })
    commitText()
    const a = auto.current
    if (a.timer) clearTimeout(a.timer)
    a.timer = null
    const deckNow = live.current.deck
    void (a.writing ?? Promise.resolve(true))
      .then(() => window.scistage.saveVersion(serializeDeck(deckNow)))
      .then((r) => {
        if (!r.ok) return failedAsk(r.error)
        // Saving a version writes the working copy too.
        a.saved = deckNow
        a.draft = null
        a.since = 0
        setLatest(r.n)
        setVersionDeck(deckNow)
        if (live.current.deck === deckNow) setSaveState('saved')
        else scheduleRef.current()
        if (r.unchanged) setToast(`No changes since V${r.n}`)
        else {
          setToast(null)
          setJustSaved({ n: r.n, file: r.file })
        }
      })
  }

  /** Look at an old version without changing anything. */
  const previewVersion = (file: string): void => {
    commitText()
    void flush().then(() =>
      window.scistage.readVersion(file).then((r) => {
        if (!r.ok) return setStatus({ kind: 'error', text: r.error })
        const back = histRef.current
        setPreview((p) => ({ entry: r.entry, back: p?.back ?? back, backSlide: p?.backSlide ?? Math.min(live.current.index, back.present.slides.length - 1) }))
        setHist(initHistory(r.deck))
        setSlideIndex(0)
        setSelectedIds([])
        setEnteredGroupId(null)
        setTool(null)
        setStatus(null)
      })
    )
  }
  const backToCurrent = (): void => {
    const p = previewRef.current
    if (!p) return
    setPreview(null)
    setHist(p.back)
    setSlideIndex(p.backSlide)
    setSelectedIds([])
    setEnteredGroupId(null)
  }
  /** Restore: the old version becomes the working copy and a new version on top. What was current is kept as an automatic version. */
  const restoreVersion = (v: VersionEntry): void => {
    commitText()
    const current = previewRef.current ? previewRef.current.back.present : live.current.deck
    void flush().then(() =>
      window.scistage.restoreVersion(v.file, serializeDeck(current)).then((r) => {
        if (!r.ok) return failedAsk(r.error)
        const a = auto.current
        a.saved = r.deck
        a.draft = null
        a.since = 0
        setPreview(null)
        a.restored = r.deck
        setHist(initHistory(r.deck, a.owner))
        setSlideIndex(0)
        setSelectedIds([])
        setEnteredGroupId(null)
        setLatest(r.n)
        setVersionDeck(r.deck)
        setSaveState('saved')
        setStatus({ kind: 'info', text: `Restored ${v.kind === 'manual' ? `V${v.n}` : 'the automatic version'} as V${r.n}. What you had before is kept as an automatic version.` })
      })
    )
  }
  const saveVersionAsNew = (file: string): void =>
    void window.scistage.saveVersionAsNew(file).then((r) => {
      if (r.ok) setAsk({ kind: 'copied', path: r.path, name: r.name })
      else if ('error' in r) failedAsk(r.error)
    })

  /** File > Save a Copy…, and "Save a copy" on the read-only and not-saved messages. */
  const saveCopy = (where: 'ask' | 'library'): void => {
    commitText()
    void window.scistage.saveCopy(serializeDeck(live.current.deck), where).then((r) => {
      if (r.ok) setAsk({ kind: 'copied', path: r.path, name: r.name })
      else if ('error' in r) failedAsk(r.error)
    })
  }

  /** The file was changed outside SciStage: take their version or keep ours. The other side is kept as an automatic version. */
  const resolveOutside = (choice: 'theirs' | 'mine'): void => {
    commitText()
    {
      const mine = live.current.deck
      void window.scistage.resolveOutside(choice, serializeDeck(mine)).then((r) => {
        if (!r.ok) {
          // "Keep mine" that cannot be written now is a failed save from here on: chip, retries, banner. It needs no
          // note of its own. Anything else that failed stays the person's to decide again, and is said twice.
          if (r.retry) {
            setStatus(null)
            return keepMineFailed(r.error, r.detail ?? '')
          }
          return failedAsk(r.error)
        }
        const a = auto.current
        a.blocked = false
        a.since = 0
        if (r.deck) {
          a.saved = r.deck
          a.draft = null
          setHist(initHistory(r.deck, a.owner))
          setSlideIndex(0)
          setSelectedIds([])
          setEnteredGroupId(null)
          setStatus({ kind: 'info', text: 'Loaded the changed presentation. Your version was kept as an automatic version.' })
        } else {
          a.saved = mine
          a.draft = null
          setStatus({ kind: 'info', text: 'Kept your version. The other one was kept as an automatic version.' })
        }
        setSaveState('saved')
        scheduleRef.current()
      })
    }
  }

  return { saveVersion, previewVersion, backToCurrent, restoreVersion, saveVersionAsNew, saveCopy, resolveOutside }
}

export type VersionsCtx = AutosaveCtx & ReturnType<typeof useVersions>

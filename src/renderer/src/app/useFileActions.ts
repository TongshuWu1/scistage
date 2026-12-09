import { useEffect, useRef } from 'react'
import { serializeDeck } from '@core/schema'
import { blankDeck } from '@core/sample'
import { nameNote, type DamagedInfo, type OpenResult } from '@core/library'
import { initHistory } from '@core/history'
import { deckAssets } from '@core/exportHtml'
import { commitActiveEditor } from '../components/RichEditor'
import { staticSlide } from '../html/staticSlide'
import { dateAndTime } from './shared'
import type { VersionsCtx } from './useVersions'

/** Export, open, new, Home and rename, and picking up the presentation that is open when the page starts. */
export function useFileActions(c: VersionsCtx) {
  const {
    auto, deck, execute, histRef, live, previewVersion, setAsk, setCroppingId, setDockDot, setDockTab, setEditingId, setEnteredGroupId,
    setDamaged, setExportNote, setFailNote, setHist, setHomeError, setJustSaved, setLatest, setMissing, setMissingBar, setOpening, setPres, setPreview, setPreviewId, setRenaming,
    setSaveState, setSaveStuck, setSelectedId, setUnreadable, setSlideIndex, setStarting, setStatus, setToast, setTool, setVersionDeck, setView, settle
  } = c
  // ---- file actions --------------------------------------------------------

  /** File > Export > Single HTML File…: one web page with everything inside, for sending to anyone. */
  const exportHtml = (): void => {
    commitActiveEditor()
    // The next tick, so that text just committed above is part of what is exported.
    setTimeout(() => {
      setStatus({ kind: 'info', text: 'Exporting…', lasting: true })
      const deck = live.current.deck
      // An imported HTML deck is exported as the deck's own page (spec I 9): its slides drawn as markup here, by the editor's own components.
      // If that ever fails, the export falls back to the earlier player rather than failing.
      let slides: { id: string; markup: string; hashes: Record<string, string> }[] | undefined
      try {
        slides = deck.styles ? deck.slides.map((s) => staticSlide(deck, s)) : undefined
      } catch (e) {
        console.warn('static slide markup failed; exporting with the earlier player', e)
      }
      void window.scistage.exportHtml(serializeDeck(deck), slides).then((r) => {
        if (r.ok) {
          const size = r.bytes >= 1024 * 1024 ? `${(r.bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(r.bytes / 1024))} KB`
          setStatus({ kind: r.missing.length > 0 ? 'error' : 'info', text: `Exported ${r.kind === 'folder' ? 'a folder' : 'one file'} (${size}): ${r.path}.${leftOut(r.missing)}` })
          // In the same note (W14.3): the notes travel with the page, and whoever gets the file can read them.
          exportedNote(r.kind === 'folder' ? folderOf(r.path) : r.path, r.path, r.notes ? ' Speaker notes are included. Anyone with the file can read them.' : '')
        } else exportFailed(r)
      })
    }, 0)
  }

  /** The folder a file is in, whichever way the system writes paths. */
  const folderOf = (path: string): string => path.replace(/[\\/][^\\/]*$/, '')
  /** "Exported NAME." with Show in folder (W18.8). `named`: the file or folder to name; `path`: what the result calls it. */
  const exportedNote = (named: string, path: string, more = ''): void => {
    setFailNote(null)
    // One line is read in 8 seconds; with the sentence about the notes it stays 12.
    setExportNote({ text: `Exported ${named.split(/[\\/]/).pop() ?? named}.${more}`, path, ms: more ? 12000 : 8000 })
  }

  /** The sentence every export adds when pictures or videos are not on disk (W14.4). */
  const leftOut = (missing: string[]): string => (missing.length > 0 ? ` ${missing.length} missing picture or video file${missing.length > 1 ? 's were' : ' was'} left out.` : '')

  /** A failed export says so twice (W14.5): the status line, and a danger note that does not go unseen. */
  const exportFailed = (r: { ok: false; error: string } | { ok: false; canceled: true }): void => {
    if (!('error' in r)) return setStatus(null)
    setStatus({ kind: 'error', text: r.error })
    setExportNote(null)
    setFailNote(r.error)
  }

  /** File > Export > PDF… and PNG Images…: the main process draws the slides in a window of its own. */
  const exportPrint = (kind: 'pdf' | 'png'): void => {
    commitActiveEditor()
    setTimeout(() => {
      setStatus({ kind: 'info', text: 'Exporting…', lasting: true })
      const json = serializeDeck(live.current.deck)
      const done = (text: string, missing: string[], path: string): void => {
        setStatus({ kind: missing.length > 0 ? 'error' : 'info', text: `${text}${leftOut(missing)}` })
        exportedNote(path, path)
      }
      if (kind === 'pdf') void window.scistage.exportPdf(json).then((r) => (r.ok ? done(`Exported a PDF with ${r.pages} page${r.pages === 1 ? '' : 's'}: ${r.path}.`, r.missing, r.path) : exportFailed(r)))
      else void window.scistage.exportPng(json).then((r) => (r.ok ? done(`Exported ${r.files} picture${r.files === 1 ? '' : 's'} to ${r.path}.`, r.missing, r.path) : exportFailed(r)))
    }, 0)
  }

  /** Show a presentation that the main process has opened. */
  const load = (r: Extract<OpenResult, { ok: true }>, isNew = false): void => {
    const a = auto.current
    if (a.timer) clearTimeout(a.timer)
    Object.assign(a, { saved: r.deck, draft: null, timer: null, since: 0, attempt: 0, retrying: false, stuck: false, blocked: false, owner: a.owner + 1 })
    // The ref is set here too, not only at the next draw: a milestone opened from Home starts its preview right
    // after this, and "Back to current" must return to this presentation, never to the empty one Home left behind.
    const opened = initHistory(r.deck, a.owner)
    histRef.current = opened
    setHist(opened)
    setPres(r.info)
    setView('editor')
    setSaveState('saved')
    setSaveStuck(false)
    setFailNote(null)
    setExportNote(null)
    setHomeError(null)
    setRenaming(isNew ? r.deck.title : null)
    setLatest(r.latest)
    setVersionDeck(r.edited ? null : r.deck)
    setPreview(null)
    setJustSaved(null)
    setToast(r.crashed ? 'SciStage closed unexpectedly last time. Your work was autosaved.' : null)
    setSlideIndex(0)
    setSelectedId(null)
    setEnteredGroupId(null)
    setTool(null)
    setEditingId(null)
    setCroppingId(null)
    setPreviewId(null)
    setStatus(
      r.recovered
        ? { kind: 'info', text: `Opened the version from ${dateAndTime(r.recovered.at)}. The damaged file was kept in this presentation's .scistage folder.` }
        : r.migrated
          ? { kind: 'info', text: `This older project now uses the file "${r.info.name}.scistage". The old project.json was kept as project.json.old.` }
          : null
    )
    // Pictures and videos that are not on disk any more: one bar says how many, and Relink… on each fixes it.
    setMissing([])
    setUnreadable([])
    setMissingBar(true)
    const owner = a.owner
    void window.scistage.missingMedia(deckAssets(r.deck)).then((m) => {
      if (auto.current.owner === owner) setMissing((prev) => [...new Set([...prev, ...m])])
    })
  }

  /** Run something that leaves the open presentation, once its last changes are on disk. */
  const leaving = (go: () => void): void => {
    if (live.current.view !== 'editor') return go()
    void settle().then((ok) => (ok ? go() : setAsk({ kind: 'leave', go })))
  }

  /** Open through the main process: a file dialog, a new folder, or a listed presentation. */
  const openWith = (request: () => Promise<OpenResult>, isNew = false, then?: () => void): void =>
    leaving(() => {
      setOpening(true)
      void request()
        .then((r) => {
          if (r.ok) {
            load(r, isNew)
            then?.()
          }
          else if ('damaged' in r) setDamaged(r.damaged)
          else if ('error' in r) {
            if (live.current.view === 'editor') setStatus({ kind: 'error', text: r.error })
            else setHomeError(r.error)
          }
        })
        .finally(() => setOpening(false))
    })
  /** "Open that version" in the dialog about a damaged file. If it cannot be done the dialog stays and says why. */
  const recoverDamaged = (was: DamagedInfo): void =>
    leaving(() => {
      setOpening(true)
      void window.scistage
        .recoverPresentation(was.path)
        .then((r) => {
          if (r.ok) {
            setDamaged(null)
            load(r)
          } else if ('damaged' in r) setDamaged(r.damaged)
          else if ('error' in r) setDamaged({ ...was, error: r.error })
        })
        .finally(() => setOpening(false))
    })
  const open = (): void => openWith(() => window.scistage.openPresentation())
  const newPresentation = (kind: 'blank' | 'sample' = 'blank', folder: string | null = null): void => openWith(() => window.scistage.newPresentation(kind, folder), kind === 'blank')
  const openDropped = (files: File[]): void => openWith(() => window.scistage.openDropped(files))
  /** `version`: go straight to looking at that version (a milestone picked on Home). */
  const openListed = (path: string, version?: string): void => openWith(() => window.scistage.openListed(path), false, version ? () => previewVersion(version) : undefined)

  const goHome = (): void =>
    leaving(() => {
      // Home shows at once; the main process finishes with the presentation (its thumbnail, its folder name) meanwhile.
      void window.scistage.closePresentation()
      setPreview(null)
      setDockTab('properties')
      setDockDot(false)
      setJustSaved(null)
      setPres(null)
      setView('home')
      setHist(initHistory(blankDeck()))
      setStatus(null)
      setToast(null)
    })

  /** The title was typed in the top bar: the deck's title changes, and the folder and file are renamed to match. */
  const commitTitle = (text: string): void => {
    setRenaming(null)
    const title = text.replace(/\s+/g, ' ').trim()
    if (!title || title === deck.title) return
    if (!execute('deck.set', { title }, { key: 'title' }).ok) return
    void window.scistage.renamePresentation(title).then((info) => {
      if (!info) return
      setPres(info)
      // A name already taken: the title takes the same number as the folder, in the same undo step, and says so (audit I2).
      const note = nameNote(title, info.name, false)
      if (!note) return
      setStatus({ kind: 'info', text: note.text })
      if (note.title && execute('deck.set', { title: note.title }, { key: 'title' }).ok) void window.scistage.renamePresentation(note.title).then((i) => i && setPres(i))
    })
  }

  // When the page starts (or reloads after an error), pick up the presentation that is open, if any.
  useEffect(() => {
    // A presentation that arrives after this effect was cleaned up is not loaded: React may mount the page twice
    // (StrictMode does), and a second load() landing late would undo what the person did since the first (slide,
    // selection, edits). The mount that is kept asks again and loads it. An error is still shown: the main process
    // gives it only once (a file the app was started with that cannot be opened).
    let gone = false
    // A file the app was started with comes the same way; if it cannot be opened, Home says why.
    void window.scistage
      .currentPresentation()
      .then((r) => {
        if (r?.ok) {
          if (!gone) load(r)
        } else if (r && 'damaged' in r) setDamaged(r.damaged)
        else if (r && 'error' in r) setHomeError(r.error)
      })
      .finally(() => setStarting(false))
    const offOpen = window.scistage.onOpenRequest((path) => openListedRef.current(path))
    return () => {
      gone = true
      offOpen()
    }
  }, [])
  const openListedRef = useRef(openListed)
  openListedRef.current = openListed

  return { exportHtml, exportPrint, load, leaving, openWith, open, newPresentation, openDropped, openListed, recoverDamaged, goHome, commitTitle, openListedRef }
}

export type FileCtx = VersionsCtx & ReturnType<typeof useFileActions>

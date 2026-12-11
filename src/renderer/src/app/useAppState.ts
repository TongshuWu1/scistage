import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { type Component, type Deck } from '@core/schema'
import { blankDeck } from '@core/sample'
import { type DamagedInfo, type PresInfo } from '@core/library'
import { type MotionCopy } from '@core/motion'
import { type Position } from '@core/steps'
import { type Moment } from '../components/Timeline'
import { initHistory, type History } from '@core/history'
import type { PresentBroadcast, UpdateStatus } from '../env'
import { type Tool } from '../components/Stage'
import { storedDockWidth, type DockTab } from '../properties/Dock'
import type { TabId, TriggerView } from '../properties/types'
import { type TriggerRun } from '../motion/play'
import type { VersionEntry } from '@core/versions'
import type { ImportPicked } from '../env'
import { MODULES_ON } from '../features'
import type { DropDraft } from '../studio/draft'
import type { StudioState } from '../studio/model'
import { MINI_KEY, LEFT_TAB_KEY, TIMELINE_KEY, WHEEL_KEY, wheelUses, WHEEL_HINT, STATUS_MS } from './shared'
import type { Status } from './shared'
import type { LiveNow } from './useMenus'

/** The tabs of the left panel. Animations (the gallery of spec A4b) only with the Studio switch on. */
export type LeftTab = 'slides' | 'objects' | 'animations'

/**
 * What Copy and Cut keep. `from` is the presentation (its folder) and slide the objects came from: a paste there
 * puts their animations on the clicks they had; anywhere else the clicks are added after the last one.
 */
export interface AppClip {
  objects: Component[]
  from: { doc: string; slideId: string } | null
  motion: MotionCopy[]
  left: 'whenClicked' | 'some' | null
}

/** The window's state: what is open, panels, selection, dialogs, the show. Plain useState and refs, in their old order. */
/** Under this page width the editor starts with the right panel folded to its rail. */
export const DOCK_FOLD_BELOW = 1100
const DOCK_OPEN_KEY = 'scistage.dock.open'

export function useAppState() {
  // The window shows either the Home screen or one presentation. Until one is opened, `hist` holds an empty deck that is never shown.
  const [view, setView] = useState<'home' | 'editor'>('home')
  const [pres, setPres] = useState<PresInfo | null>(null)
  const [hist, setHist] = useState<History>(() => initHistory(blankDeck()))
  /** Where the copy on disk stands: written, being written, or not written (with the reason). */
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'failed' | 'outside'>('saved')
  const [saveError, setSaveError] = useState('')
  /** Something the person just asked for (Save a copy, Save version, Restore…) failed: a note in the danger tone says so, beside the status line (W9.6). */
  const [failNote, setFailNote] = useState<string | null>(null)
  useEffect(() => {
    if (!failNote) return
    const t = setTimeout(() => setFailNote(null), 10000)
    return () => clearTimeout(t)
  }, [failNote])
  /** An export just finished (W18.8): a note names what was written and offers to show it, for 8 seconds. */
  const [exportNote, setExportNote] = useState<{ text: string; path: string; ms: number } | null>(null)
  /** The pointer is over the note, or its button has the focus: it stays, and its time starts again afterwards. */
  // Two reasons, kept apart: the pointer leaving must not let go of a note whose button still has the focus.
  const [exportNoteHeld, setExportNoteHeldState] = useState({ pointer: false, focus: false })
  const setExportNoteHeld = useCallback((why: 'pointer' | 'focus', on: boolean) => setExportNoteHeldState((h) => (h[why] === on ? h : { ...h, [why]: on })), [])
  const held = exportNoteHeld.pointer || exportNoteHeld.focus
  useEffect(() => {
    if (!exportNote || held) return
    const t = setTimeout(() => setExportNote(null), exportNote.ms)
    return () => clearTimeout(t)
  }, [exportNote, held])
  useEffect(() => {
    if (!exportNote) setExportNoteHeldState({ pointer: false, focus: false })
  }, [exportNote])
  /** What the system said about the failed save, word for word: shown under Details. */
  const [saveDetail, setSaveDetail] = useState('')
  /** Saving has failed twice in a row: the banner over the slide says so until a save succeeds (W9.1). */
  const [saveStuck, setSaveStuck] = useState(false)
  const [opening, setOpening] = useState(false)
  const [homeError, setHomeError] = useState<string | null>(null)
  /** A presentation that could not be opened because its file is damaged: a dialog offers a way forward (W9.4). `error`: why bringing a version back failed. */
  const [damaged, setDamaged] = useState<(DamagedInfo & { error?: string }) | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  /** "Deleted X. Undo" after a delete (W1). `deck` is the deck the delete made: Undo only undoes that delete. */
  const [undoNote, setUndoNote] = useState<{ text: string; deck: Deck } | null>(null)
  /** The left panel shows the slides or the objects of the current slide. The choice is remembered. */
  const [leftTab, setLeftTab] = useState<LeftTab>(() => {
    const kept = localStorage.getItem(LEFT_TAB_KEY)
    return kept === 'objects' || (kept === 'animations' && MODULES_ON) ? kept : 'slides'
  })
  /** A module being put on the slide (spec A4b drop card): a draft until Apply, nothing written before. */
  const [drop, setDrop] = useState<DropDraft | null>(null)
  /** The Animation Studio (spec A4c) while it is open: the second workspace of the editor. */
  const [studio, setStudio] = useState<StudioState | null>(null)
  /** The module the Studio showed last: the workspace switch opens it again. */
  const lastModule = useRef<string | null>(null)
  /** Opens the Studio on a use ("Edit in Studio" in the Animation tab): set by useStudio, which comes later. */
  const studioOnUse = useRef<((slideId: string, useId: string) => void) | null>(null)
  /** Back from a Studio opened from a timeline block: that block is selected and focused again, once. */
  const blockBack = useRef<string | null>(null)
  /** The Properties tabs of Edit, kept while the Studio is open so that Back finds them as they were (A4c PR 6). */
  const propsTabs = useRef<{ objectTab: TabId | null; pageTab: TabId } | null>(null)
  const pickLeftTab = (t: LeftTab): void => {
    setLeftTab(t)
    try {
      localStorage.setItem(LEFT_TAB_KEY, t)
    } catch {
      // The choice is then only kept until the app closes.
    }
  }
  /** Until the main process has said what is open, so that Home does not flash before a presentation. */
  const [starting, setStarting] = useState(true)
  // ---- versions: the newest numbered one, the deck it holds (while known), the panel, and a version being looked at ----
  const [latest, setLatest] = useState<number | null>(null)
  /** The deck object that equals the newest version, or null when the working copy is known to differ. */
  const [versionDeck, setVersionDeck] = useState<Deck | null>(null)
  // The right dock shows Properties or Versions, never both.
  // Folded or open is remembered; a narrow window (page px, so it follows the interface size) starts folded (W6).
  const [dockOpen, setDockOpenState] = useState(() => window.innerWidth >= DOCK_FOLD_BELOW && localStorage.getItem(DOCK_OPEN_KEY) !== '0')
  // Folded by the width rule, not by the person (audit W1): narrowing a running window past 1100 folds the panel once,
  // and widening back reopens it, unless the person opened or closed it since. Never saved as the person's choice.
  const autoFolded = useRef(window.innerWidth < DOCK_FOLD_BELOW && localStorage.getItem(DOCK_OPEN_KEY) !== '0')
  const wide = useRef(window.innerWidth >= DOCK_FOLD_BELOW)
  const dockOpenNow = useRef(dockOpen)
  dockOpenNow.current = dockOpen
  useEffect(() => {
    const onResize = (): void => {
      const now = window.innerWidth >= DOCK_FOLD_BELOW
      if (now === wide.current) return
      wide.current = now
      if (!now && dockOpenNow.current) {
        autoFolded.current = true
        setDockOpenState(false)
      } else if (now && autoFolded.current) {
        autoFolded.current = false
        setDockOpenState(true)
      }
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  /** The person opens or folds the panel: remembered, and it ends any fold made by the width rule. */
  const setDockOpen = (open: boolean): void => {
    autoFolded.current = false
    setDockOpenState(open)
    try {
      localStorage.setItem(DOCK_OPEN_KEY, open ? '1' : '0')
    } catch {
      // The choice is then only kept until the app closes.
    }
  }
  const [dockTab, setDockTab] = useState<DockTab>('properties')
  const [dockWidth, setDockWidth] = useState(storedDockWidth)
  /** The selection changed while Versions was showing: a dot on the Properties tab says so. */
  const [dockDot, setDockDot] = useState(false)
  const versionsOpen = dockOpen && dockTab === 'versions'
  /** The chip and File > Versions: show the versions, or go back to Properties when they are showing. */
  const toggleVersions = (): void => {
    if (versionsOpen) return setDockTab('properties'), setDockDot(false)
    setDockOpen(true)
    setDockTab('versions')
  }
  const [justSaved, setJustSaved] = useState<{ n: number; file: string } | null>(null)
  /** Looking at an old version, read-only. `back` is the editing state to return to. */
  const [preview, setPreview] = useState<{ entry: VersionEntry; back: History; backSlide: number } | null>(null)
  const previewRef = useRef(preview)
  previewRef.current = preview
  /** A question in the middle of the window. `leave` holds what to do if the user goes on without saving. */
  const [ask, setAsk] = useState<{ kind: 'leave'; go: () => void } | { kind: 'notSaved' } | { kind: 'copied'; path: string; name: string } | null>(null)
  const [slideIndex, setSlideIndex] = useState(0)
  /** Media files of the open presentation that were not on disk when it opened (and have not been relinked since). */
  const [missing, setMissing] = useState<string[]>([])
  const missingSet = useMemo(() => new Set(missing), [missing])
  /** A picture or video failed to load while editing: it gets Relink… too (the bar is only for what was missing on open). */
  /** Those of `missing` that are on disk all the same: their contents cannot be read (W9.5). */
  const [unreadable, setUnreadable] = useState<string[]>([])
  const unreadableSet = useMemo(() => new Set(unreadable), [unreadable])
  const reportMissing = useCallback((src: string) => {
    setMissing((m) => (m.includes(src) ? m : [...m, src]))
    // It did not load. If the file is there, it is not missing: it cannot be read, and the bar says that.
    void window.scistage.missingMedia([src]).then((gone) => {
      if (gone.length === 0) setUnreadable((u) => (u.includes(src) ? u : [...u, src]))
    })
  }, [])
  /** The bar was dismissed: the placeholders stay, the bar does not come back until the next open. */
  const [missingBar, setMissingBar] = useState(true)
  /** Help > Keyboard Shortcuts (F1) or Help > About. */
  const [sheet, setSheet] = useState<'shortcuts' | 'about' | null>(null)
  // The HTML import dialog (spec I2), from Home or File > Import HTML…
  const [importing, setImporting] = useState<ImportPicked | null>(null)
  const importHtml = (): void => {
    void window.scistage.importPick().then((p) => p && setImporting(p))
  }
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [enteredGroupId, setEnteredGroupId] = useState<string | null>(null)
  const [tool, setTool] = useState<Tool | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingSeed, setEditingSeed] = useState('')
  const setSelectedId = (id: string | null): void => setSelectedIds(id ? [id] : [])
  const [focusToken, setFocusToken] = useState(0)
  /** The Design button asks the Properties dock for its Theme tab. */
  const [showPage, setShowPage] = useState<{ tab: TabId; token: number }>({ tab: 'deck', token: 0 })
  /** Something is being dragged on the slide: the mini toolbar stays out of the way. */
  const [stageBusy, setStageBusy] = useState(false)
  // Alt+drag places an object freely; the main process keeps that Alt from focusing the Windows menu bar.
  useEffect(() => window.scistage.stageDragging(stageBusy), [stageBusy])
  /** The quick wheel, centred where the right mouse button went down. */
  const [wheel, setWheel] = useState<{ x: number; y: number; held: boolean } | null>(null)
  const closeWheel = useCallback(() => {
    setWheel(null)
    setToast((t) => (t === WHEEL_HINT ? null : t))
  }, [])
  /** While the right button is held on an object: a small ring that fills until the wheel opens. */
  const [holdRing, setHoldRing] = useState<{ x: number; y: number } | null>(null)
  const wheelUsed = useCallback(() => localStorage.setItem(WHEEL_KEY, String(wheelUses() + 1)), [])
  /** View > Mini Toolbar. */
  const [miniOn, setMiniOn] = useState(() => localStorage.getItem(MINI_KEY) !== 'off')
  const [croppingId, setCroppingId] = useState<string | null>(null)
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [dropping, setDropping] = useState(false)
  /** A running slide show, as reported by the main process, which owns its position. */
  const [show, setShow] = useState<PresentBroadcast | null>(null)
  const presenting: Position | null = show?.state ?? null
  const [status, setStatus] = useState<Status>(null)
  // A one-off status line clears on the next change to the deck, of slide or of selection, or after STATUS_MS
  // (design, Dec 8: audit PR 100 N1, PR 103 V2). What it saw when it was shown is kept here; the line is set in the
  // same render as the change it reports, so it compares from the render that showed it.
  const statusSeen = useRef<{ line: Status; deck: Deck; slide: number; sel: string } | null>(null)
  const selKey = selectedIds.join(',')
  useEffect(() => {
    if (!status || status.lasting) return void (statusSeen.current = null)
    statusSeen.current = { line: status, deck: hist.present, slide: slideIndex, sel: selKey }
    const timer = setTimeout(() => setStatus((st) => (st === status ? null : st)), STATUS_MS)
    return () => clearTimeout(timer)
    // Only a new line starts this; the others are read as they are then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status])
  useEffect(() => {
    const seen = statusSeen.current
    if (!seen || (seen.deck === hist.present && seen.slide === slideIndex && seen.sel === selKey)) return
    statusSeen.current = null
    setStatus((st) => (st === seen.line ? null : st))
  }, [hist.present, slideIndex, selKey])
  const [version, setVersion] = useState('')
  const [update, setUpdate] = useState<UpdateStatus>({ state: 'idle' })
  // The menu stores only what was clicked. Its items are built during render, so they
  // always act on the current selection and deck, never on a stale snapshot.
  const [menu, setMenu] = useState<{ x: number; y: number; kind: 'object' | 'canvas' | 'layouts' | 'arrange' | 'shapes' | 'more' } | { x: number; y: number; kind: 'slide'; slide: number } | { x: number; y: number; kind: 'click'; click: number } | null>(null)
  /** Sections folded in the slide list, by the id of their first slide. Not saved: only this window's view. */
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set())
  /** The "Start a section here" / "Rename section" dialog. */
  const [sectionAsk, setSectionAsk] = useState<{ slide: number; initial: string; rename: boolean } | null>(null)
  /** The custom controls editor is open. */
  const [skinOpen, setSkinOpen] = useState(false)
  /** The click being edited on a slide (0 = Start). It belongs to one slide: on any other slide it counts as Start. */
  const [edit, setEdit] = useState<{ slideId: string; click: number }>({ slideId: '', click: 0 })
  /** Leave out the objects that are not on the slide at the click being edited, instead of drawing them faint. */
  const [hideGhosts, setHideGhosts] = useState(false)
  /** A click playing on the editor's slide, as a preview. */
  const [playingClick, setPlayingClick] = useState<{ slideId: string; click: number; token: number } | null>(null)
  /** The timeline drawer under the slide (spec A2). Remembered, like the left panel's tab. */
  const [timelineOpen, setTimelineOpen] = useState(() => localStorage.getItem(TIMELINE_KEY) === '1')
  /** A change to a built-in animation's keys that waits for the answer to "Make your own version?". */
  /** The animation whose clip is open in the timeline (spec A2, section 3). */
  /** The moment of the click that the timeline's playhead shows on the slide. null = the click's end state, which can be edited. */
  const [moment, setMoment] = useState<Moment | null>(null)
  /** The click whose chip the pointer is over: its objects are outlined. */
  const [hoverClick, setHoverClick] = useState<number | null>(null)
  /** The trigger the editor is looking at (spec A3). It belongs to one slide, like `edit`. */
  const [trig, setTrig] = useState<(TriggerView & { slideId: string }) | null>(null)
  /** The object whose hand badge the pointer is over: the targets of its trigger are outlined. */
  const [hoverHand, setHoverHand] = useState<string | null>(null)
  /** A trigger playing on the editor's slide, as a preview. */
  const trigRun = useRef<{ run: TriggerRun; timer: ReturnType<typeof setTimeout> | null } | null>(null)
  /** Objects copied inside the app, in slide coordinates, with their click animations (W12 A2). */
  const clipboard = useRef<AppClip>({ objects: [], from: null, motion: [], left: null })

  /** What the long-lived listeners read: set further down (useMenus), each draw. Created here so that autosave and the file actions, which come first, can read it too. */
  const live = useRef<LiveNow>(null!)
  return {
    view, setView, pres, setPres, hist, setHist, saveState, setSaveState, saveError, setSaveError, failNote, setFailNote, exportNote, setExportNote, setExportNoteHeld, saveDetail, setSaveDetail, saveStuck, setSaveStuck, opening, setOpening, homeError, damaged, setDamaged,
    setHomeError, renaming, setRenaming, toast, setToast, undoNote, setUndoNote, leftTab, setLeftTab, pickLeftTab, drop, setDrop, studio, setStudio, lastModule, studioOnUse, blockBack, propsTabs, starting, setStarting, latest, setLatest,
    versionDeck, setVersionDeck, dockOpen, setDockOpen, dockTab, setDockTab, dockWidth, setDockWidth, dockDot, setDockDot, versionsOpen,
    toggleVersions, justSaved, setJustSaved, preview, setPreview, previewRef, ask, setAsk, slideIndex, setSlideIndex, missing, setMissing, unreadable, unreadableSet, setUnreadable,
    missingSet, reportMissing, missingBar, setMissingBar, sheet, setSheet, importing, setImporting, importHtml, selectedIds, setSelectedIds,
    enteredGroupId, setEnteredGroupId, tool, setTool, editingId, setEditingId, editingSeed, setEditingSeed, setSelectedId, focusToken,
    setFocusToken, showPage, setShowPage, stageBusy, setStageBusy, wheel, setWheel, closeWheel, holdRing, setHoldRing, wheelUsed, miniOn,
    setMiniOn, croppingId, setCroppingId, previewId, setPreviewId, dropping, setDropping, show, setShow, presenting, status, setStatus,
    version, setVersion, update, setUpdate, menu, setMenu, folded, setFolded, sectionAsk, setSectionAsk, skinOpen, setSkinOpen, edit,
    setEdit, hideGhosts, setHideGhosts, playingClick, setPlayingClick, timelineOpen, setTimelineOpen,
    moment, setMoment, hoverClick, setHoverClick, trig, setTrig, hoverHand, setHoverHand, trigRun, clipboard, live
  }
}

export type AppState = ReturnType<typeof useAppState>

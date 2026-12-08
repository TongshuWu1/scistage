import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { serializeDeck, type ClipUse, type Component, type Deck, type Layout } from '@core/schema'
import { blankDeck } from '@core/sample'
import { LAYOUTS, type SlideLayout } from '@core/layouts'
import { LayoutPopover } from './components/LayoutGrid'
import { retryDelayMs, UNTITLED, type OpenResult, type PresInfo } from '@core/library'
import { next, prev, maxStep, type Position } from '@core/steps'
import { badgeOf, beatLength, changeLanes, changedPaths, clickCount, findObject, isVisibleAt, appearsOn, itemLength, objectAt, viewAt } from '@core/motion'
import { clipMoment, clipTitle, lanesOf, recordedValue, timesOf, whenForNewLane, withLaneWhen } from '@core/timeline'
import { STUDIO_IN_EDITOR } from './features'
import { StepStrip } from './components/StepStrip'
import { Timeline, type ClipEdit, type Moment } from './components/Timeline'
import { clipDef, type ClipTrack } from '@core/clips'
import { customClip, usesOfEase } from '@core/clipEdit'
import { commit, dropLastStep, initHistory, redo, redoLabel, undo, undoLabel, type History } from '@core/history'
import { boundsOf, intoGroup, moveBy, outOfGroup, setBounds, turn } from '@core/geometry'
import type { AlignMode } from '@core/arrange'
import { runCommandAt, runCommandInTrigger, type CommandId, type CommandOutcome, type ParamsOf, type ResultOf } from '@core/commands'
import { Component as ComponentSchema, normalizeRotation, SHAPES } from '@core/schema'
import { cropFromBox, fitInsideSlide, uncroppedFrame } from '@core/assets'
import { COLOR_LABELS, THEME_COLORS, themeRef } from '@core/theme'
import { setPath } from '@core/paths'
import { sectionAt, sectionLabel } from '@core/controls'
import { distinctColors } from '@core/color'
import { ThemeContext } from './components/Theme'
import { groupPath, replaceItems, scopeItems, setScopeItems, slidesUsing, starterObject } from '@core/edit'
import { deckAssets } from '@core/exportHtml'
import { MissingMediaContext, ReportMissingContext } from './components/Media'
import type { ImportedAsset, MenuAction, PresentBroadcast, UpdateStatus } from './env'
import type { Intent } from '@core/present'
import { NotesPane } from './components/Notes'
import { NameDialog } from './components/NameDialog'
import { SkinDialog } from './components/SkinDialog'
import { AudienceView, PresenterView, hasCode, useCodeFrame, usePresentKeys } from './components/Present'
import { Stage, type Box, type Drawn, type EditMode, type StageEditing, type Tool } from './components/Stage'
import { Dock, storedDockWidth, type DockTab } from './properties/Dock'
import { rowLabel } from './properties/panels/animation'
import { kindOf, Properties } from './properties/Properties'
import { ObjectsList } from './components/ObjectsList'
import type { MediaActions, PropsCtx, TabId, TriggerView } from './properties/types'
import { clickTrigger, dropEmptyClickTriggers, isOpen, openTrigger, triggerEnds, triggersOf, viewWithTrigger } from '@core/triggers'
import { clipKind } from '@core/clips'
import { playTrigger, type TriggerRun } from './motion/play'
import { MiniToolbar } from './components/MiniToolbar'
import { QuickWheel, type WheelColor, type WheelSlot } from './components/QuickWheel'
import { captureVideoFrame, measureMedia } from './mediaTools'
import { AiActivityDialog, AiChip, AiConnectDialog, AiConsentDialog, AiTrayReturn, useAi } from './ai/Ai'
import { activeEditor, commitActiveEditor, onEditorChange, peekActiveEditor, RichEditor, type Committed } from './components/RichEditor'
import { HtmlTextEditor } from './html/HtmlTextEditor'
import { isHtmlSlide } from './html/HtmlSlide'
import { staticSlide } from './html/staticSlide'
import { editedElement } from './html/computed'
import { nudgeBaseOf } from './html/HtmlEditing'
import { nudgeStyle } from '@core/html'
import { boxInBlock, flowTargetUnder } from './html/flowDrag'
import { flowParentOf, isPlaced } from './properties/panels/flow'
import { clearMark } from '@core/richtext'
import { FormatBar } from './components/FormatBar'
import { ContextMenu, type MenuItem, type QuickItem } from './ui'
import { gestureChange } from './gesture'
import { UpdateBanner } from './components/UpdateBanner'
import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalDistributeCenter, AlignStartHorizontal, AlignStartVertical, AlignVerticalDistributeCenter, ArrowDown, ArrowRightLeft, ArrowUp, ArrowUpRight, BoxSelect, BringToFront, Check, ChevronDown, ChevronRight, Circle, CircleDot, ClipboardPaste, Copy, CopyPlus, Crop, Diamond, Group, Image, Eye, EyeOff, Layers, Lock, LockOpen, LoaderCircle, Maximize, Palette, Play, Replace, RotateCcw, RotateCw, Scissors, SendToBack, Shapes, Sigma, Sparkles, Slash, Square, SquareRoundCorner, Trash2, Triangle, Type, Ungroup, Video, type LucideIcon } from 'lucide-react'
import { AppMark, Home } from './components/Home'
import { SavedVersion, VersionsPanel, versionName } from './components/Versions'
import type { VersionEntry } from '@core/versions'
import { autosaveStopped, setBeforeClose } from './session'
import { keyOf, matchShortcut } from '@core/shortcuts'
import { AboutSheet, ShortcutsSheet } from './components/HelpSheets'
import { ImportHtml } from './components/ImportHtml'
import type { ImportPicked } from './env'
import { IconArrange, IconArrow, IconChevron, IconEquation, IconImage, IconLine, IconOpen, IconPlay, IconRedo, IconShape, IconSlide, IconText, IconUndo, IconVideo } from './components/Icons'
import { Banner, Button, Chip, Dialog, Icon, IconButton, Thumbnail, Toast, Toasts, Tooltip } from './ui'

type Status = { kind: 'info' | 'error'; text: string } | null

const isTextField = (el: Element | null): boolean =>
  el instanceof HTMLTextAreaElement ||
  (el instanceof HTMLInputElement && !['checkbox', 'color', 'button'].includes(el.type)) ||
  (el instanceof HTMLElement && el.isContentEditable)

/** What the breadcrumb calls a group: its name, or "Group 2" for the id group-2. */
const groupLabel = (g: Component): string => g.name ?? (/^group-(\d+)$/.test(g.id) ? `Group ${g.id.slice(6)}` : 'Group')

/** A text box or shape with the text from its editor. */
function withText(c: Component, r: Committed): Component {
  if (c.type !== 'text' && c.type !== 'shape') return c
  const next = { ...c, props: { ...c.props, content: r.content, bold: r.bold, italic: r.italic } } as Component
  // "Resize box to fit text": the box becomes as tall as its text.
  return c.type === 'text' && c.props.autofit === 'grow' && r.height > 0 ? setBounds(next, { ...boundsOf(c), h: Math.max(20, Math.ceil(r.height + c.props.padding.t + c.props.padding.b)) }) : next
}

/** Set once the note "Text and style edits apply to every click" has been shown. */
const EVERY_CLICK_KEY = 'scistage.everyClickTold'
const MINI_KEY = 'scistage.miniToolbar'
const LEFT_TAB_KEY = 'scistage.leftTab'
const TIMELINE_KEY = 'scistage.timeline'
/** How often the quick wheel was used on this computer. The right-click list stops pointing to it after three times. */
const WHEEL_KEY = 'scistage.wheel.uses'
/** Holding the right button still on an object this long opens the quick wheel; the ring that shows the hold starts earlier. */
const WHEEL_HOLD_MS = 350
const WHEEL_HOLD_RING_MS = 150
const wheelUses = (): number => Number(localStorage.getItem(WHEEL_KEY)) || 0
/** How often the quick wheel has opened: its first three times bring a one-line hint (spec V8). */
const WHEEL_OPENS_KEY = 'scistage.wheel.opens'
const WHEEL_HINT = 'Let go, then pick'

export function App(): React.JSX.Element {
  // The window shows either the Home screen or one presentation. Until one is opened, `hist` holds an empty deck that is never shown.
  const [view, setView] = useState<'home' | 'editor'>('home')
  const [pres, setPres] = useState<PresInfo | null>(null)
  const [hist, setHist] = useState<History>(() => initHistory(blankDeck()))
  /** Where the copy on disk stands: written, being written, or not written (with the reason). */
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'failed' | 'outside'>('saved')
  const [saveError, setSaveError] = useState('')
  const [opening, setOpening] = useState(false)
  const [homeError, setHomeError] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  /** The left panel shows the slides or the objects of the current slide. The choice is remembered. */
  const [leftTab, setLeftTab] = useState<'slides' | 'objects'>(() => (localStorage.getItem(LEFT_TAB_KEY) === 'objects' ? 'objects' : 'slides'))
  const pickLeftTab = (t: 'slides' | 'objects'): void => {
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
  const [dockOpen, setDockOpen] = useState(true)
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
  const reportMissing = useCallback((src: string) => setMissing((m) => (m.includes(src) ? m : [...m, src])), [])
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
  const [version, setVersion] = useState('')
  const [update, setUpdate] = useState<UpdateStatus>({ state: 'idle' })
  // The menu stores only what was clicked. Its items are built during render, so they
  // always act on the current selection and deck, never on a stale snapshot.
  const [menu, setMenu] = useState<{ x: number; y: number; kind: 'object' | 'canvas' | 'layouts' | 'arrange' | 'shapes' } | { x: number; y: number; kind: 'slide'; slide: number } | { x: number; y: number; kind: 'click'; click: number } | null>(null)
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
  const [openClip, setOpenClip] = useState<string | null>(null)
  const [ownClip, setOwnClip] = useState<{ itemId: string; edits: ClipEdit[]; label: string } | null>(null)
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
  /** Objects copied inside the app, in slide coordinates. */
  const clipboard = useRef<Component[]>([])

  const deck = hist.present
  const histRef = useRef(hist)
  histRef.current = hist
  const index = Math.min(slideIndex, deck.slides.length - 1)
  /** The slide as it is saved. */
  const realSlide = deck.slides[index]!
  const editStep = edit.slideId === realSlide.id ? Math.min(edit.click, clickCount(realSlide)) : 0
  /**
   * The slide as the editor shows it: with a click selected, every object as it is after that click.
   * Everything below reads this, and every change goes through `execute`, which sorts out what belongs
   * to the click and what to the object on every click (runCommandAt).
   */
  /** The trigger view on this slide, if its trigger is still there. */
  const trigView: TriggerView | null = trig && trig.slideId === realSlide.id && (trig.kind === 'open' || clickTrigger(realSlide, trig.objectId)) ? trig : null
  /** A click trigger shown open: the slide is drawn as it is once that object is clicked, and edits go into the trigger. */
  const shownOpen = trigView?.kind === 'click' && trigView.open ? clickTrigger(realSlide, trigView.objectId) : null
  const slide = useMemo(() => (shownOpen ? viewWithTrigger(realSlide, editStep, shownOpen) : viewAt(realSlide, editStep)), [realSlide, editStep, shownOpen])
  const editAt = useRef<{ slideId: string; click: number; triggerId?: string }>({ slideId: realSlide.id, click: editStep })
  editAt.current = { slideId: realSlide.id, click: editStep, ...(shownOpen ? { triggerId: shownOpen.id } : {}) }
  // A trigger preview stops when the slide, the click or the chip changes, or "Show as" flips.
  const previewKey = `${realSlide.id}:${editStep}:${trigView?.kind ?? ''}:${trigView?.kind === 'click' ? `${trigView.objectId}:${trigView.open}` : ''}`
  useEffect(
    () => () => {
      const r = trigRun.current
      if (r?.timer) clearTimeout(r.timer)
      r?.run.cancel()
      trigRun.current = null
    },
    [previewKey]
  )
  // Selecting an object with a click trigger makes it the trigger being edited ("Add to" then names it), unless
  // another click trigger of this slide is already being edited: then the person may be adding this object to it.
  const oneSelected = selectedIds.length === 1 ? selectedIds[0]! : null
  const ownTrigger = oneSelected && clickTrigger(realSlide, oneSelected) ? oneSelected : null
  useEffect(() => {
    if (ownTrigger) setTrig((t) => (t?.kind === 'click' && t.slideId === realSlide.id && clickTrigger(realSlide, t.objectId) ? t : { kind: 'click', objectId: ownTrigger, open: false, slideId: realSlide.id }))
    // realSlide changes with every edit; only a new selection or another slide picks the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownTrigger, realSlide.id])
  // Shown open is a view of one visit to the slide: another slide closes it, so coming back shows the slide closed (C2.1).
  useEffect(() => setTrig((t) => (t && t.slideId !== realSlide.id ? null : t)), [realSlide.id])
  // An "If clicked" that was chosen and left with nothing in it is not kept once its object is no longer
  // selected or shown (cleanup C1.2): when the person's latest step did only that, the step is taken away.
  // Anything else (an older deck, a step that did more, Claude's step, nothing to undo) is left as it is.
  const keepTriggerOf = trigView?.kind === 'click' ? trigView.objectId : null
  useEffect(() => {
    const h = histRef.current
    if (previewRef.current) return
    // The trigger shown in the editor is kept while something else is selected: that object may be added to it.
    const keep = (slideId: string, objectId: string): boolean => slideId === realSlide.id && (selectedIds.includes(objectId) || (objectId === keepTriggerOf && selectedIds.length > 0))
    const slides = dropEmptyClickTriggers(h.present.slides, keep)
    if (slides === h.present.slides) return
    const next = dropLastStep(h, { ...h.present, slides }, (a, b) => JSON.stringify(a) === JSON.stringify(b), (label) => !(label ?? '').startsWith('Claude: '))
    if (next === h) return
    histRef.current = next
    setHist(next)
    // Only a new selection, another trigger shown or another slide: not every edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIds.join(' '), keepTriggerOf, realSlide.id])
  /** A click trigger shown closed: what only it brings in is not on the slide yet, so it is drawn as a ghost (spec A3). */
  const closedTrigger = trigView?.kind === 'click' && !trigView.open ? clickTrigger(realSlide, trigView.objectId) : null
  // With the timeline open on an object's click trigger (shown closed) at Start, the slide is framed and labelled
  // as that trigger, so it is clear what the drawer edits. On a click, the click's own frame stays: edits on the slide go there.
  const closedInDrawer = STUDIO_IN_EDITOR && closedTrigger && timelineOpen && editStep === 0 ? closedTrigger : null
  /**
   * What the timeline drawer shows instead of the click: the trigger picked under the slide or in the Animation tab.
   * Triggers in the drawer are part of the in-editor Studio (cleanup C1.1): with the switch off it shows the click, as before.
   */
  const drawerView = STUDIO_IN_EDITOR ? trigView : null
  const drawerTrigger = drawerView ? (drawerView.kind === 'open' ? openTrigger(realSlide) : clickTrigger(realSlide, drawerView.objectId)) : null
  /** The animations in the drawer: the trigger's, or the click's. */
  const drawerItems = drawerView ? (drawerTrigger?.items ?? []) : (realSlide.beats[editStep - 1]?.items ?? [])
  /** An object before and after one of the drawer's animations. */
  const drawerEnds = (item: ClipUse): { from: Component | null; to: Component | null } => (drawerView ? triggerEnds(realSlide, editStep, item) : { from: objectAt(realSlide, item.target, editStep - 1), to: objectAt(realSlide, item.target, editStep) })
  /** What only the trigger shown closed brings in: drawn as dashed ghosts (C2.1). */
  const triggerGhostIds = useMemo(
    () => (closedTrigger ? closedTrigger.items.filter((i) => clipKind(i.clip) === 'enter' && appearsOn(realSlide, i.target) === 0).map((i) => i.target) : []),
    [realSlide, closedTrigger]
  )
  /** Imported objects of the trigger shown closed whose hidden parts the click shows (RL's cards): peeked into as ghosts (C2.1). */
  const peekIds = useMemo(() => (closedTrigger ? [...new Set([closedTrigger.on.click, ...closedTrigger.items.filter((i) => i.clip === 'classes').map((i) => i.target)])] : []), [closedTrigger])
  const ghostIds = useMemo(() => {
    const later = editStep > 0 ? realSlide.components.filter((c) => !isVisibleAt(realSlide, c.id, editStep)).map((c) => c.id) : []
    if (!closedTrigger) return later
    return [...new Set([...later, ...triggerGhostIds])]
  }, [realSlide, editStep, closedTrigger, triggerGhostIds])
  // A click played as a preview ends by itself. (Hooks stay up here: further down the slide show returns early.)
  const playingNow = playingClick && playingClick.slideId === realSlide.id && playingClick.click <= clickCount(realSlide) ? playingClick : null
  const playLength = playingNow ? beatLength(realSlide, playingNow.click, deck) : 0
  const playToken = playingNow?.token ?? 0
  useEffect(() => {
    if (playToken === 0) return
    const t = setTimeout(() => setPlayingClick(null), playLength + 250)
    return () => clearTimeout(t)
  }, [playToken, playLength])
  // The playhead belongs to one click of one slide: anywhere else, and with the drawer closed, the slide shows the end state again.
  useEffect(() => setMoment(null), [realSlide.id, editStep, timelineOpen])
  // After a change (a block dragged while the playhead is held), the held animations are made again from the new slide.
  // The same when a clip or a curve of the presentation's own changed: the click plays them.
  const heldRev = useRef({ slide: realSlide, clips: deck.clips, eases: deck.eases, n: 0 })
  if (heldRev.current.slide !== realSlide || heldRev.current.clips !== deck.clips || heldRev.current.eases !== deck.eases) heldRev.current = { slide: realSlide, clips: deck.clips, eases: deck.eases, n: heldRev.current.n + 1 }
  const held = timelineOpen && editStep > 0 && !drawerView && !playingNow ? moment : null
  // "Scope" is what the user is editing: the slide's objects, or the children of the group they double-clicked into.
  // Groups can sit inside groups: double-click goes one level deeper, Esc one level up. scopePath is the chain, outermost first.
  const scopePath = groupPath(slide, enteredGroupId)
  const entered = scopePath.length > 0 ? scopePath[scopePath.length - 1]!.id : null
  /** Objects of the scope given as they sit on the slide, and the other way round. They differ only inside a group. */
  const toSlide = (list: Component[]): Component[] => list.map((c) => scopePath.reduceRight<Component>((k, g) => outOfGroup(g, k), c))
  const toScope = <T extends Component>(c: T): T => scopePath.reduce<T>((k, g) => intoGroup(g, k), c)
  const items = scopeItems(slide, entered)
  const selectedItems = items.filter((c) => selectedIds.includes(c.id))
  /** The one selected object, or null when none or several are selected. */
  const selected = selectedItems.length === 1 ? selectedItems[0]! : null

  // ---- the AI connection (spec M1): Claude's edits arrive through the main process ----
  const [aiDialog, setAiDialog] = useState<'connect' | 'activity' | null>(null)
  const ai = useAi({
    view,
    folder: pres?.folder ?? null,
    readOnly: !!pres?.readOnly,
    viewingMessage: preview ? `Viewing ${preview.entry.kind === 'manual' ? `V${preview.entry.n}` : 'an automatic version'}. Restore it to edit.` : null,
    histRef,
    setHist,
    slideIndex: index,
    selectedIds,
    groupId: entered,
    busy: stageBusy || editingId !== null || croppingId !== null,
    presenting: presenting !== null,
    notify: (text) => setToast(text),
    flush: () => flush(),
    goTo: (i, ids) => {
      setSlideIndex(i)
      setEnteredGroupId(null)
      setSelectedIds(ids)
    }
  })

  /**
   * The one way the deck changes: run a command from src/core/commands.ts. The command is checked, run,
   * and its result checked again; then it becomes one undo step, and autosave picks it up.
   * If anything is wrong nothing changes, and the status bar says why.
   * `key`: commands with the same key within a second (typing, nudging, dragging a number) are one undo step.
   */
  const execute = useCallback(<K extends CommandId>(id: K, params: ParamsOf<K>, opts: { source?: 'user' | 'ai' | 'script'; label?: string; key?: string | null } = {}): CommandOutcome<ResultOf<K>> => {
    // A version that is only being looked at cannot be changed.
    const viewing = previewRef.current
    const r: CommandOutcome<ResultOf<K>> = viewing ? { ok: false, error: `Viewing ${viewing.entry.kind === 'manual' ? `V${viewing.entry.n}` : 'an automatic version'}. Restore it to edit.` } : ((editAt.current.triggerId ? runCommandInTrigger(histRef.current.present, { ...editAt.current, triggerId: editAt.current.triggerId }, id, params) : runCommandAt(histRef.current.present, editAt.current, id, params)) as CommandOutcome<ResultOf<K>>)
    if (!r.ok) {
      setStatus({ kind: viewing ? 'info' : 'error', text: r.error })
      return r
    }
    // Kept in the ref at once, so that a second command in the same moment builds on this one.
    // Inside one drag (a number, the colour wheel) changes join the step the drag began, even after a pause.
    const key = opts.key ?? null
    // A new drag is a new step, also when it follows another drag of the same value within a second.
    const drag = gestureChange()
    const from = drag === 'first' ? { ...histRef.current, lastKey: null } : histRef.current
    const now = drag === 'later' && key !== null && key === from.lastKey ? from.lastTime : Date.now()
    const next = commit(from, r.deck, key, now, opts.label ?? r.title)
    // The first time a change made on a click lands on the object itself (words, font, style), say that it shows on every click.
    const at = editAt.current
    if (at.click > 0 && (id === 'objects.update' || id === 'objects.replace') && localStorage.getItem(EVERY_CLICK_KEY) === null) {
      const before = histRef.current.present.slides.find((x) => x.id === at.slideId)
      const after = r.deck.slides.find((x) => x.id === at.slideId)
      const told = before?.components.some((c) => {
        const now = after?.components.find((x) => x.id === c.id)
        return now !== undefined && now !== c && appearsOn(before, c.id) < at.click && isVisibleAt(before, c.id, at.click) && changedPaths(c, now).some((p) => p.startsWith('props.'))
      })
      if (told) {
        localStorage.setItem(EVERY_CLICK_KEY, '1')
        setStatus({ kind: 'info', text: `Moves and resizes are recorded on click ${at.click}. Text and style edits apply to every click.` })
      }
    }
    histRef.current = next
    setHist(next)
    return r
  }, [])

  /** What every command here is told: the slide, and the group being edited if there is one. */
  const scope = { slideId: slide.id, ...(entered ? { groupId: entered } : {}) }
  /** Swap in changed versions of some objects in scope. */
  const changeItems = (changed: Component[], key: string | null = null): void => {
    if (changed.length > 0) execute('objects.replace', { ...scope, objects: changed }, { key })
  }

  // ---- app-level wiring ----------------------------------------------------

  useEffect(() => {
    void window.scistage.getVersion().then(setVersion)
    return window.scistage.onUpdateStatus((s) => {
      setUpdate(s)
      if (s.state === 'checking') setStatus({ kind: 'info', text: 'Checking for updates…' })
      else if (s.state === 'none') setStatus({ kind: 'info', text: 'SciStage is up to date.' })
    })
  }, [])

  useEffect(() => {
    window.scistage.setState({ editing: view === 'editor', title: deck.title })
  }, [view, deck.title])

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
    /** Writing waits for the user's answer: the file changed outside SciStage. */
    blocked: false,
    writing: null as Promise<boolean> | null,
    /** The number given to the presentation that is open, at the moment it was loaded. See History.owner. */
    owner: 0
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
    if (next.base === a.saved && next.draft === a.draft) return true
    if (l.pres.readOnly || a.blocked) return false
    setSaveState('saving')
    a.writing = window.scistage.writePresentation(serializeDeck(next.deck)).then(
      (r) => {
        a.writing = null
        if (r.ok) {
          a.saved = next.base
          a.draft = next.draft
          a.attempt = 0
          a.retrying = false
          a.since = 0
          const now = deckToWrite()
          if (now.base !== a.saved || now.draft !== a.draft) scheduleRef.current()
          else setSaveState('saved')
          return true
        }
        if (r.reason === 'outside') {
          a.blocked = true
          setSaveState('outside')
        } else if (r.reason === 'readonly') {
          setPres((p) => (p ? { ...p, readOnly: true } : p))
          setSaveState('saved')
        } else {
          // Keep the work in memory and try again after 1, 2, 5, then every 10 seconds.
          // A save problem needs the person: a window in the tray comes back (spec M4, R8). Once, not at every retry.
          if (!a.retrying) window.scistage.needPerson()
          setSaveState('failed')
          setSaveError(r.error)
          a.retrying = true
          a.timer = setTimeout(() => void flush(), retryDelayMs(a.attempt++))
        }
        return false
      },
      () => {
        a.writing = null
        return false
      }
    )
    return a.writing
  }, [])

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

  // ---- file actions --------------------------------------------------------

  /** File > Export > Single HTML File…: one web page with everything inside, for sending to anyone. */
  const exportHtml = (): void => {
    commitActiveEditor()
    // The next tick, so that text just committed above is part of what is exported.
    setTimeout(() => {
      setStatus({ kind: 'info', text: 'Exporting…' })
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
          const lost = r.missing.length > 0 ? ` ${r.missing.length} missing picture or video file${r.missing.length > 1 ? 's were' : ' was'} left out.` : ''
          setStatus({ kind: r.missing.length > 0 ? 'error' : 'info', text: `Exported ${r.kind === 'folder' ? 'a folder' : 'one file'} (${size}): ${r.path}.${lost}` })
        } else setStatus('error' in r ? { kind: 'error', text: r.error } : null)
      })
    }, 0)
  }

  /** File > Export > PDF… and PNG Images…: the main process draws the slides in a window of its own. */
  const exportPrint = (kind: 'pdf' | 'png'): void => {
    commitActiveEditor()
    setTimeout(() => {
      setStatus({ kind: 'info', text: 'Exporting…' })
      const json = serializeDeck(live.current.deck)
      const fail = (r: { ok: false; error: string } | { ok: false; canceled: true }): void => setStatus('error' in r ? { kind: 'error', text: r.error } : null)
      if (kind === 'pdf')
        void window.scistage.exportPdf(json).then((r) => (r.ok ? setStatus({ kind: 'info', text: `Exported a PDF with ${r.pages} page${r.pages === 1 ? '' : 's'}: ${r.path}.` }) : fail(r)))
      else void window.scistage.exportPng(json).then((r) => (r.ok ? setStatus({ kind: 'info', text: `Exported ${r.files} picture${r.files === 1 ? '' : 's'} to ${r.path}.` }) : fail(r)))
    }, 0)
  }

  /** Show a presentation that the main process has opened. */
  const load = (r: Extract<OpenResult, { ok: true }>, isNew = false): void => {
    const a = auto.current
    if (a.timer) clearTimeout(a.timer)
    Object.assign(a, { saved: r.deck, draft: null, timer: null, since: 0, attempt: 0, retrying: false, blocked: false, owner: a.owner + 1 })
    // The ref is set here too, not only at the next draw: a milestone opened from Home starts its preview right
    // after this, and "Back to current" must return to this presentation, never to the empty one Home left behind.
    const opened = initHistory(r.deck, a.owner)
    histRef.current = opened
    setHist(opened)
    setPres(r.info)
    setView('editor')
    setSaveState('saved')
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
    setStatus(r.migrated ? { kind: 'info', text: `This older project now uses the file "${r.info.name}.scistage". The old project.json was kept as project.json.old.` } : null)
    // Pictures and videos that are not on disk any more: one bar says how many, and Relink… on each fixes it.
    setMissing([])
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
          else if ('error' in r) {
            if (live.current.view === 'editor') setStatus({ kind: 'error', text: r.error })
            else setHomeError(r.error)
          }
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
    if (!execute('deck.set', { title }).ok) return
    void window.scistage.renamePresentation(title).then((info) => info && setPres(info))
  }

  // ---- versions ----

  /** Ctrl+S: keep the presentation as it is now as the next numbered version. */
  const saveVersion = (): void => {
    if (previewRef.current || !live.current.pres) return
    if (live.current.pres.readOnly) return setStatus({ kind: 'error', text: 'This presentation is read-only here, so versions cannot be saved. Save a copy first.' })
    commitText()
    const a = auto.current
    if (a.timer) clearTimeout(a.timer)
    a.timer = null
    const deckNow = live.current.deck
    void (a.writing ?? Promise.resolve(true))
      .then(() => window.scistage.saveVersion(serializeDeck(deckNow)))
      .then((r) => {
        if (!r.ok) return setStatus({ kind: 'error', text: r.error })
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
        if (!r.ok) return setStatus({ kind: 'error', text: r.error })
        const a = auto.current
        a.saved = r.deck
        a.draft = null
        a.since = 0
        setPreview(null)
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
      else if ('error' in r) setStatus({ kind: 'error', text: r.error })
    })

  /** File > Save a Copy…, and "Save a copy" on the read-only and not-saved messages. */
  const saveCopy = (where: 'ask' | 'library'): void => {
    commitText()
    void window.scistage.saveCopy(serializeDeck(live.current.deck), where).then((r) => {
      if (r.ok) setAsk({ kind: 'copied', path: r.path, name: r.name })
      else if ('error' in r) setStatus({ kind: 'error', text: r.error })
    })
  }

  /** The file was changed outside SciStage: take their version or keep ours. The other side is kept as an automatic version. */
  const resolveOutside = (choice: 'theirs' | 'mine'): void => {
    commitText()
    {
      const mine = live.current.deck
      void window.scistage.resolveOutside(choice, serializeDeck(mine)).then((r) => {
        if (!r.ok) return setStatus({ kind: 'error', text: r.error })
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

  // When the page starts (or reloads after an error), pick up the presentation that is open, if any.
  useEffect(() => {
    // A file the app was started with comes the same way; if it cannot be opened, Home says why.
    void window.scistage
      .currentPresentation()
      .then((r) => {
        if (r?.ok) load(r)
        else if (r && 'error' in r) setHomeError(r.error)
      })
      .finally(() => setStarting(false))
    return window.scistage.onOpenRequest((path) => openListedRef.current(path))
  }, [])
  const openListedRef = useRef(openListed)
  openListedRef.current = openListed

  // ---- editing actions -----------------------------------------------------

  const goToSlide = (i: number): void => {
    // Only clamp at zero here: the deck may have just gained a slide in the same event.
    // The upper bound is applied where the index is read.
    setSlideIndex(Math.max(0, i))
    // Every slide opens at Start.
    setEdit({ slideId: '', click: 0 })
    setSelectedId(null)
    setEnteredGroupId(null)
    setTool(null)
    setEditingId(null)
    setCroppingId(null)
    setPreviewId(null)
  }

  const insert = (type: 'text' | 'latex'): void => {
    const r = execute('objects.add', { slideId: slide.id, objects: [starterObject(type)] }, { label: type === 'text' ? 'Add text' : 'Add equation' })
    if (!r.ok) return
    setEnteredGroupId(null)
    setSelectedId(r.result.ids[0]!)
    setEditingSeed('')
    if (type === 'text') setEditingId(r.result.ids[0]!)
    else setFocusToken((t) => t + 1)
  }

  // ---- pictures and video ----

  type AssetResult = Awaited<ReturnType<typeof window.scistage.pickMedia>>

  /** Put imported files on the current slide: natural shape, at most 80% of the slide, centred. One undo step. */
  const placeMedia = async (assets: ImportedAsset[]): Promise<void> => {
    const slideId = slide.id
    const sizes = await Promise.all(assets.map((a) => measureMedia(a.kind, a.src)))
    // The deck may have changed while the files were being read.
    const d = live.current.deck
    if (!d.slides.some((s) => s.id === slideId)) return
    // Several files of the same shape would land exactly on each other, so each steps a little further.
    const boxes: Layout[] = []
    for (const size of sizes) {
      const box = fitInsideSlide(size, d.canvas)
      while (boxes.some((b) => b.x === box.x && b.y === box.y)) {
        box.x += 40
        box.y += 40
      }
      boxes.push(box)
    }
    const r = execute('objects.add', { slideId, objects: assets.map((a, i) => ({ type: a.kind, layout: boxes[i]!, props: { src: a.src } })) }, { label: assets.length === 1 ? `Add ${assets[0]!.kind === 'image' ? 'picture' : 'video'}` : 'Add media' })
    if (!r.ok) return
    setEnteredGroupId(null)
    setSelectedId(r.result.ids.at(-1) ?? null)
  }

  /** Returns true if something was inserted. Errors go to the status bar; a cancelled dialog is silent. */
  const insertFrom = async (result: Promise<AssetResult>): Promise<boolean> => {
    const r = await result
    if (r.ok) {
      await placeMedia(r.assets)
      return true
    }
    if ('error' in r) setStatus({ kind: 'error', text: r.error })
    return false
  }

  /** Relink… on a missing picture or video: pick the file again, and every use of the old one points at it. One undo step. */
  const relink = async (src: string): Promise<void> => {
    const r = await window.scistage.relinkMedia(src)
    if (!r.ok) {
      if ('error' in r) setStatus({ kind: 'error', text: r.error })
      return
    }
    const done = execute('assets.relink', { from: src, to: r.assets[0]!.src }, { label: 'Relink' })
    if (!done.ok) return
    setMissing((m) => m.filter((x) => x !== src))
    setStatus({ kind: 'info', text: done.result.count === 1 ? 'Relinked.' : `Relinked in ${done.result.count} places.` })
  }
  /** The bar's Show: the next slide that uses a missing file, with those objects selected. */
  const showMissing = (): void => {
    const on = slidesUsing(deck, missing)
    if (on.length === 0) return setMissing([])
    const to = on.find((i) => i > index) ?? on[0]!
    const uses = (c: Component): boolean => (c.type === 'image' || c.type === 'video') && (missing.includes(c.props.src) || (c.type === 'video' && c.props.poster !== undefined && missing.includes(c.props.poster)))
    goToSlide(to)
    setSelectedIds(deck.slides[to]!.components.filter(uses).map((c) => c.id))
  }

  /** Choose a picture for a background. It is copied into the project like any other picture. */
  const pickBackgroundImage = async (): Promise<string | null> => {
    const r = await window.scistage.pickMedia('image', false)
    if (r.ok) return r.assets[0]?.src ?? null
    if ('error' in r) setStatus({ kind: 'error', text: r.error })
    return null
  }

  const replaceMedia = async (): Promise<void> => {
    if (selected?.type !== 'image' && selected?.type !== 'video') return
    const target = selected
    const r = await window.scistage.pickMedia(target.type, false)
    if (!r.ok) {
      if ('error' in r) setStatus({ kind: 'error', text: r.error })
      return
    }
    const src = r.assets[0]!.src
    // Same box on the slide; a crop made for the old picture no longer applies.
    const next: Component =
      target.type === 'image'
        ? { ...target, props: { ...target.props, src, crop: { l: 0, t: 0, r: 0, b: 0 } } }
        : { ...target, props: { ...target.props, src, poster: undefined } }
    live.current.changeItems([next])
  }

  const resetCrop = (): void => {
    if (selected?.type !== 'image') return
    const f = uncroppedFrame(selected.layout, selected.props.crop)
    const layout = { x: Math.round(f.x), y: Math.round(f.y), w: Math.round(f.w), h: Math.round(f.h) }
    changeItems([{ ...selected, layout, props: { ...selected.props, crop: { l: 0, t: 0, r: 0, b: 0 } } }])
  }

  /** Back to the picture's own shape and insert size, around the same centre. */
  const resetSize = async (): Promise<void> => {
    if (selected?.type !== 'image') return
    const target = selected
    const natural = await measureMedia('image', target.props.src)
    const { l, t, r, b } = target.props.crop
    const fitted = fitInsideSlide({ width: natural.width * (1 - l - r), height: natural.height * (1 - t - b) }, deck.canvas)
    const box = boundsOf(target)
    const layout = {
      x: Math.round(box.x + box.w / 2 - fitted.w / 2),
      y: Math.round(box.y + box.h / 2 - fitted.h / 2),
      w: fitted.w,
      h: fitted.h
    }
    live.current.changeItems([setBounds(target, layout)])
  }

  const applyCrop = (id: string, box: { x: number; y: number; w: number; h: number }, frame: { x: number; y: number; w: number; h: number }): void => {
    setCroppingId(null)
    const c = items.find((x) => x.id === id)
    if (c?.type !== 'image') return
    const crop = cropFromBox(frame, box)
    if (crop.l + crop.r >= 1 || crop.t + crop.b >= 1) return
    const layout = { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.w), h: Math.round(box.h) }
    if (c.rotation !== 0) {
      // A turned picture turns around the centre of its box. The kept part has another centre, so the box
      // is placed such that this part stays where it is on the slide.
      const [sx, sy] = turn(box.x + box.w / 2 - (c.layout.x + c.layout.w / 2), box.y + box.h / 2 - (c.layout.y + c.layout.h / 2), c.rotation)
      layout.x = Math.round((c.layout.x + c.layout.w / 2 + sx - layout.w / 2) * 100) / 100
      layout.y = Math.round((c.layout.y + c.layout.h / 2 + sy - layout.h / 2) * 100) / 100
    }
    const same = layout.x === c.layout.x && layout.y === c.layout.y && layout.w === c.layout.w && layout.h === c.layout.h
    if (!same) changeItems([{ ...c, layout, props: { ...c.props, crop } }])
  }

  /** "Use current frame as poster": save the frame the selected video shows now as a picture in the project. */
  const setPoster = async (): Promise<void> => {
    if (selected?.type !== 'video') return
    const target = selected
    const shown = document.querySelector<HTMLVideoElement>(`main.canvas [data-id="${CSS.escape(target.id)}"] video`)
    try {
      const png = await captureVideoFrame(target.props.src, shown?.currentTime ?? target.props.start)
      const r = await window.scistage.savePoster(png)
      if (!r.ok) {
        if ('error' in r) setStatus({ kind: 'error', text: r.error })
        return
      }
      // The video may have been edited while the frame was being saved, so change the latest version of it.
      const latest = live.current.items.find((c) => c.id === target.id)
      if (latest?.type !== 'video') return
      live.current.changeItems([{ ...latest, props: { ...latest.props, poster: r.assets[0]!.src } }])
      setStatus({ kind: 'info', text: 'Poster set. It is shown before the video plays.' })
    } catch (err) {
      setStatus({ kind: 'error', text: `Could not make a poster: ${(err as Error).message}` })
    }
  }

  const mediaActions: MediaActions = {
    cropping: croppingId !== null && croppingId === selected?.id,
    startCrop: () => selected?.type === 'image' && setCroppingId(selected.id),
    replace: () => void replaceMedia(),
    resetCrop,
    resetSize: () => void resetSize(),
    previewing: previewId !== null && previewId === selected?.id,
    togglePreview: () => setPreviewId((p) => (selected && p !== selected.id ? selected.id : null)),
    setPoster: () => void setPoster(),
    clearPoster: () => {
      if (selected?.type !== 'video') return
      const { poster: _removed, ...rest } = selected.props
      changeItems([{ ...selected, props: rest }])
    }
  }

  /** Change a slide's layout: its title and text boxes move, nothing with text is removed. */
  const setLayout = (i: number, layout: SlideLayout): void => {
    const s = deck.slides[i]
    if (s) execute('slides.setLayout', { slideId: s.id, layout })
  }
  const insertSlide = (layout: SlideLayout = 'content'): void => {
    const r = execute('slides.add', { afterSlideId: slide.id, layout })
    if (r.ok) goToSlide(r.result.index)
  }

  /**
   * The selected objects that may be moved or removed by hand. Locked ones are left alone, and a short
   * message says so. Lock is a guard for the mouse and keyboard only: commands still change locked objects.
   */
  const unlocked = (): Component[] => {
    const free = selectedItems.filter((c) => !c.locked)
    const kept = selectedItems.length - free.length
    if (kept > 0) setToast(free.length === 0 ? 'Locked. Unlock it first (Ctrl+Shift+L)' : kept === 1 ? '1 locked object was kept' : `${kept} locked objects were kept`)
    return free
  }
  /** Set `locked` or `hidden` on objects of the scope being edited, or of another one (the Objects list reaches into groups). One undo step. */
  const setFlag = (flag: 'locked' | 'hidden', ids: string[], on: boolean, groupId: string | null = entered): void => {
    if (ids.length === 0) return
    const label = flag === 'locked' ? (on ? 'Lock' : 'Unlock') : on ? 'Hide' : 'Show'
    execute('objects.update', { slideId: slide.id, ...(groupId ? { groupId } : {}), ids, patch: [{ path: flag, value: on }] }, { label })
  }
  /** Ctrl+Shift+L: lock the selection, or unlock it when all of it is locked. */
  const toggleLock = (): void => setFlag('locked', selectedItems.map((c) => c.id), !selectedItems.every((c) => c.locked))
  const toggleHidden = (): void => setFlag('hidden', selectedItems.map((c) => c.id), !selectedItems.every((c) => c.hidden))
  const hiddenHere = items.filter((c) => c.hidden)
  const showAll = (): void => setFlag('hidden', hiddenHere.map((c) => c.id), false)

  /** Everything selected is locked: the Delete buttons are greyed. The Delete key still answers with a message. */
  const allLocked = selectedItems.length > 0 && selectedItems.every((c) => c.locked)
  const deleteSelected = (): void => {
    if (selectedItems.length === 0) return
    const free = unlocked()
    if (free.length > 0 && execute('objects.delete', { ...scope, ids: free.map((c) => c.id) }).ok) setSelectedIds(selectedIds.filter((id) => !free.some((c) => c.id === id)))
  }
  const copySelected = (list: Component[] = selectedItems): void => {
    if (list.length === 0) return
    clipboard.current = toSlide(list)
    // Otherwise an older screenshot still on the Windows clipboard would win at the next paste.
    window.scistage.clearClipboard()
  }
  /** Add copies of objects given in slide coordinates. They get new ids and are shifted together. */
  const paste = (sources: Component[] = clipboard.current): void => {
    if (sources.length === 0) return
    // A copy starts unlocked, like the copies PowerPoint makes.
    const r = execute('objects.add', { ...scope, objects: sources.map((c) => ({ ...toScope(c), locked: false, hidden: false })) }, { label: sources === clipboard.current ? 'Paste' : 'Duplicate' })
    if (r.ok) setSelectedIds(r.result.ids)
  }
  /** A picture or media file on the system clipboard comes first; otherwise the objects copied inside SciStage. */
  const pasteAny = async (): Promise<void> => {
    if (!(await insertFrom(window.scistage.pasteMedia()))) live.current.paste()
  }
  /**
   * Ctrl+V. Files copied in Explorer come with the browser's paste event, as files whose place on disk the
   * preload script can look up; they are inserted like files dragged in. Anything else goes the usual way.
   */
  const pasteFromEvent = async (files: File[]): Promise<void> => {
    if (files.length > 0) {
      const r = await window.scistage.importPasted(files)
      if (r.ok) return void (await placeMedia(r.assets))
      if ('error' in r) return setStatus({ kind: 'error', text: r.error })
    }
    await pasteAny()
  }
  const reorder = (to: 'front' | 'back' | 'forward' | 'backward'): void => {
    if (selectedItems.length > 0) execute('objects.reorder', { ...scope, ids: selectedItems.map((c) => c.id), to })
  }
  const nudge = (dx: number, dy: number): void => {
    if (selectedItems.length === 0) return
    const free = unlocked()
    const key = `${selectedIds.join(',')}:nudge`
    // Items of a flow layout (imported decks) are nudged by their style; the layout stays as it is (C2.2).
    const inFlow = free.filter((c) => c.html && c.html.style?.['position'] !== 'absolute' && flowParentOf(slide, c))
    const rest = free.filter((c) => !inFlow.includes(c))
    for (const c of inFlow) {
      const el = editedElement(c.id)
      if (!el) continue
      const set = nudgeStyle(nudgeBaseOf(el), dx, dy)
      if ('refused' in set) {
        setToast(set.refused as string)
        continue
      }
      execute('html.setStyle', { slideId: slide.id, ids: [c.id], set }, { label: 'Nudge', key })
    }
    if (rest.length > 0) execute('objects.move', { ...scope, ids: rest.map((c) => c.id), dx, dy }, { key })
  }
  const toggleText = (key: 'bold' | 'italic'): void => {
    const texts = selectedItems.filter((c) => c.type === 'text' || c.type === 'shape')
    if (texts.length === 0) return
    const on = !texts.every((c) => c.props[key])
    // Whole-box bold or italic replaces any word-level setting, as in PowerPoint.
    changeItems(texts.map((c) => ({ ...c, props: { ...c.props, [key]: on, content: clearMark(c.props.content, key) } }) as Component))
  }

  // ---- arrange: align, distribute, group, select all ----

  /** One object is aligned to the slide, several to each other. */
  const alignSelected = (mode: AlignMode): void => {
    if (selectedItems.length === 0) return
    const free = unlocked()
    if (free.length > 0) execute('objects.align', { ...scope, ids: free.map((c) => c.id), mode })
  }
  const distributeSelected = (axis: 'horizontal' | 'vertical'): void => {
    if (selectedItems.length < 3) return
    const free = unlocked()
    if (free.length >= 3) execute('objects.distribute', { ...scope, ids: free.map((c) => c.id), axis })
  }
  const canGroup = entered === null && selectedItems.length >= 2
  const canUngroup = entered === null && selectedItems.some((c) => c.type === 'group')
  const groupSelected = (): void => {
    if (!canGroup) return
    const r = execute('objects.group', { slideId: slide.id, ids: selectedItems.map((c) => c.id) })
    if (r.ok) setSelectedId(r.result.id)
  }
  const ungroupSelected = (): void => {
    if (!canUngroup) return
    const groups = selectedItems.filter((c) => c.type === 'group').map((c) => c.id)
    const r = execute('objects.ungroup', { slideId: slide.id, ids: groups })
    if (r.ok) setSelectedIds([...selectedIds.filter((id) => !groups.includes(id)), ...r.result.ids])
  }
  /** Ctrl+A passes over locked and hidden objects, like the selection box. */
  const selectAll = (): void => setSelectedIds(items.filter((c) => !c.locked && !c.hidden).map((c) => c.id))

  // A dot on the Properties tab when the selection changes behind the Versions list.
  const selectionKey = selectedIds.join(',')
  useEffect(() => {
    if (dockTab === 'versions' && selectionKey !== '') setDockDot(true)
    // Only a change of selection counts, not switching tabs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionKey])

  /** Everything the Properties panels may read or do. */
  const propsCtx: PropsCtx = {
    deck,
    slide,
    slideIndex: index,
    items: selectedItems,
    inGroup: entered !== null,
    disabled: preview !== null,
    editingText: editingId !== null,
    click: editStep,
    select: (ids) => {
      if (editingId !== null) commitText()
      setCroppingId(null)
      setEnteredGroupId(null)
      setSelectedIds(ids)
    },
    // Declared further down; this runs only on a click, long after.
    playClick: (n) => playClickNow(n),
    trigger: trigView,
    setTrigger: (v) => (v?.kind === 'open' ? pickOpens() : setTrig(v ? { ...v, slideId: realSlide.id } : null)),
    playTrigger: (id) => playTriggerNow(id),
    kind: kindOf,
    update: (targets, patch, key, label) => {
      if (targets.length > 0) execute('objects.update', { ...scope, ids: targets.map((c) => c.id), patch }, label ? { key, label } : { key })
    },
    replace: (changed, key) => changeItems(changed, key),
    execute,
    act: {
      reorder,
      align: alignSelected,
      distribute: distributeSelected,
      group: groupSelected,
      ungroup: ungroupSelected,
      duplicate: () => paste(toSlide(selectedItems)),
      remove: deleteSelected,
      openNotes: () => document.querySelector<HTMLTextAreaElement>('.notes-pane textarea')?.focus(),
      // present is declared further down; this runs only on a click, long after.
      presentHere: () => present(index),
      editSkin: () => setSkinOpen(true)
    },
    media: mediaActions,
    pickImage: pickBackgroundImage,
    focusToken
  }

  /** Insert > Shape or Line: the next drag on the slide draws it. */
  const pickTool = (t: Tool): void => {
    setEditingId(null)
    setCroppingId(null)
    setTool(t)
    setStatus({ kind: 'info', text: t.kind === 'shape' ? 'Drag on the slide to draw the shape. Hold Shift for a square or circle. Esc cancels.' : 'Drag on the slide to draw the line. Hold Shift for 45° steps. Esc cancels.' })
  }
  const draw = (d: Drawn): void => {
    setTool(null)
    setStatus(null)
    // The id here is only a stand-in so that the drawing can be checked and moved; the command gives the real one.
    const base = d.kind === 'shape' ? { id: 'new', type: 'shape', layout: d.box, props: { shape: d.shape, fill: themeRef('accent1'), color: themeRef('onAccent'), stroke: { color: themeRef('text'), width: 0 } } } : { id: 'new', type: 'line', props: { points: d.points, endCap: d.arrow ? 'arrow' : 'none', stroke: { color: themeRef('text') } } }
    const comp = toScope(ComponentSchema.parse(base))
    const r = execute('objects.add', { ...scope, objects: [comp], avoidOverlap: false }, { label: d.kind === 'shape' ? 'Draw shape' : d.arrow ? 'Draw arrow' : 'Draw line' })
    if (r.ok) setSelectedId(r.result.ids[0]!)
  }
  const startEdit = (id: string, seed = ''): void => {
    const c = items.find((x) => x.id === id)
    setSelectedId(id)
    setEditingSeed(seed)
    if (c?.type === 'text' || c?.type === 'shape') setEditingId(id)
    else if (c?.type === 'image') setCroppingId(id)
    else if (c?.type === 'video') setPreviewId((p) => (p === id ? null : id))
    else setFocusToken((t) => t + 1)
  }

  const doUndo = (): void => {
    setHist(undo)
    setEditingId(null)
    setCroppingId(null)
  }
  const doRedo = (): void => {
    setHist(redo)
    setEditingId(null)
    setCroppingId(null)
  }

  const slideDuplicate = (i: number): void => {
    const s = deck.slides[i]
    const r = s && execute('slides.duplicate', { slideId: s.id })
    if (r?.ok) goToSlide(r.result.index)
  }
  const slideDelete = (i: number): void => {
    const s = deck.slides[i]
    if (!s || deck.slides.length <= 1) return
    const r = execute('slides.delete', { slideId: s.id })
    if (r.ok) goToSlide(r.result.index)
  }
  const slideMove = (i: number, to: number): void => {
    const s = deck.slides[i]
    if (!s || to === i || to < 0 || to >= deck.slides.length) return
    const r = execute('slides.move', { slideId: s.id, toIndex: to })
    if (r.ok) goToSlide(r.result.index)
  }

  const present = (from: number): void => {
    commitActiveEditor()
    setEditingId(null)
    setCroppingId(null)
    setPreviewId(null)
    setTool(null)
    // The next tick, so that text just committed above is part of the deck that is shown.
    setTimeout(() => {
      void window.scistage.startPresenting(serializeDeck(live.current.deck), from).then((r) => {
        if (!r.ok) setStatus({ kind: 'error', text: r.error })
      })
    }, 0)
  }
  const sendIntent = useCallback((intent: Intent): void => window.scistage.presentIntent(intent), [])
  const stopPresenting = (): void => sendIntent({ type: 'exit' })
  const presentDigits = usePresentKeys(show !== null, sendIntent)
  const showCode = useCodeFrame(deck, show?.role === 'audience')

  // The main process says where the slide show is, and when it has ended.
  useEffect(
    () =>
      window.scistage.onPresentState((s) => {
        setShow((before) => {
          // Back in the editor, stay on the slide the show ended on.
          if (!s && before) setSlideIndex(before.state.slide)
          return s
        })
        if (!s && document.fullscreenElement) void document.exitFullscreen()
      }),
    []
  )
  // With one screen this window shows the slides itself, full screen. With two it becomes the presenter view.
  useEffect(() => {
    if (show?.role === 'audience' && !document.fullscreenElement) void document.documentElement.requestFullscreen?.().catch(() => undefined)
  }, [show?.role])

  // ---- menus and keyboard --------------------------------------------------

  /** Clipboard and undo commands go to the focused text box when there is one, like any desktop app. */
  const textOr = (command: string, fn: () => void) => (): void => {
    const ed = activeEditor()
    // The in-box text editor keeps its own undo history while it is open.
    if (ed && command === 'undo') ed.chain().focus().undo().run()
    else if (ed && command === 'redo') ed.chain().focus().redo().run()
    else if (ed && command === 'selectAll') ed.chain().focus().selectAll().run()
    else if (ed || isTextField(document.activeElement)) document.execCommand(command)
    else fn()
  }

  const actions: Record<MenuAction, () => void> = {
    shortcuts: () => setSheet('shortcuts'),
    about: () => setSheet('about'),
    new: () => newPresentation(),
    open: () => open(),
    importHtml: () => importHtml(),
    home: () => goHome(),
    saveCopy: () => saveCopy('ask'),
    saveVersion: () => saveVersion(),
    versions: toggleVersions,
    miniToolbarOn: () => (localStorage.setItem(MINI_KEY, 'on'), setMiniOn(true)),
    miniToolbarOff: () => (localStorage.setItem(MINI_KEY, 'off'), setMiniOn(false)),
    toggleProperties: () => {
      if (dockOpen && dockTab === 'properties') return setDockOpen(false)
      setDockOpen(true)
      setDockTab('properties')
      setDockDot(false)
    },
    exportHtml: () => exportHtml(),
    exportPdf: () => exportPrint('pdf'),
    exportPng: () => exportPrint('png'),
    undo: textOr('undo', doUndo),
    redo: textOr('redo', doRedo),
    cut: textOr('cut', () => {
      // Locked objects stay, so they are not on the clipboard either.
      copySelected(selectedItems.filter((c) => !c.locked))
      deleteSelected()
    }),
    copy: textOr('copy', () => copySelected()),
    paste: textOr('paste', () => void pasteAny()),
    selectAll: textOr('selectAll', selectAll),
    duplicate: () => paste(toSlide(selectedItems)),
    delete: textOr('delete', deleteSelected),
    bringFront: () => reorder('front'),
    sendBack: () => reorder('back'),
    bringForward: () => reorder('forward'),
    sendBackward: () => reorder('backward'),
    alignLeft: () => alignSelected('left'),
    alignCenter: () => alignSelected('center'),
    alignRight: () => alignSelected('right'),
    alignTop: () => alignSelected('top'),
    alignMiddle: () => alignSelected('middle'),
    alignBottom: () => alignSelected('bottom'),
    distributeH: () => distributeSelected('horizontal'),
    distributeV: () => distributeSelected('vertical'),
    group: groupSelected,
    ungroup: ungroupSelected,
    addRect: () => pickTool({ kind: 'shape', shape: 'rect' }),
    addRoundRect: () => pickTool({ kind: 'shape', shape: 'roundRect' }),
    addEllipse: () => pickTool({ kind: 'shape', shape: 'ellipse' }),
    addTriangle: () => pickTool({ kind: 'shape', shape: 'triangle' }),
    addDiamond: () => pickTool({ kind: 'shape', shape: 'diamond' }),
    addChevron: () => pickTool({ kind: 'shape', shape: 'chevron' }),
    addLine: () => pickTool({ kind: 'line', arrow: false }),
    addArrow: () => pickTool({ kind: 'line', arrow: true }),
    addText: () => insert('text'),
    addEquation: () => insert('latex'),
    addImage: () => void insertFrom(window.scistage.pickMedia('image', true)),
    addVideo: () => void insertFrom(window.scistage.pickMedia('video', false)),
    addSlide: () => insertSlide(),
    duplicateSlide: () => slideDuplicate(index),
    deleteSlide: () => slideDelete(index),
    slideUp: () => slideMove(index, index - 1),
    slideDown: () => slideMove(index, index + 1),
    present: () => present(0),
    presentCurrent: () => present(index),
    aiConnect: () => setAiDialog('connect'),
    aiActivity: () => setAiDialog('activity')
  }

  // Refs let the long-lived listeners below always call the latest handlers.
  // Anything that is not a text command first closes an open text editor, so its text is
  // saved, and then runs after the app has taken in that text.
  const TEXT_COMMANDS: MenuAction[] = ['undo', 'redo', 'cut', 'copy', 'paste', 'delete', 'selectAll']
  for (const k of Object.keys(actions) as MenuAction[]) {
    if (TEXT_COMMANDS.includes(k)) continue
    const run = actions[k]
    actions[k] = () => {
      if (!activeEditor()) return run()
      commitActiveEditor()
      setTimeout(() => actionsRef.current[k](), 0)
    }
  }
  const actionsRef = useRef(actions)
  actionsRef.current = actions
  /** The breadcrumb: go back up to this group (null = the slide), with the group just left selected. */
  const leaveTo = (groupId: string | null): void => {
    if (editingId !== null) commitText()
    const i = groupId === null ? -1 : scopePath.findIndex((g) => g.id === groupId)
    const left = scopePath[i + 1]
    setCroppingId(null)
    setEnteredGroupId(groupId)
    setSelectedIds(left ? [left.id] : [])
  }
  /** Changes to the keys of one of the presentation's own animations, as one undo step (the same key joins them). */
  const editClip = (clipId: string, edits: ClipEdit[], label: string, key: string): void => {
    for (const e of edits) {
      if (e.op === 'params') {
        // Typing a knob's name is one undo step: the same key within a second.
        if (!execute('clips.update', { clipId, patch: { params: e.params } }, { key: `knobs:${clipId}`, label }).ok) break
        continue
      }
      if (e.op === 'when') {
        // The clip as it is now: an edit before this one in the same step may have changed it.
        const now = customClip(histRef.current.present, clipId)
        if (!now || now.tracks === 'auto') break
        let tracks: ClipTrack[]
        try {
          tracks = withLaneWhen(now.tracks, e.prop, e.from, e.to)
        } catch (err) {
          setStatus({ kind: 'info', text: err instanceof Error ? err.message : String(err) })
          break
        }
        if (!execute('clips.update', { clipId, patch: { tracks } }, { key, label }).ok) break
        continue
      }
      if (e.op === 'name') {
        if (!execute('clips.update', { clipId, patch: { name: e.name } }, { label }).ok) break
        continue
      }
      const where = { clipId, prop: e.prop, t: e.t, ...(e.when ? { when: e.when } : {}) }
      const r = e.op === 'remove' ? execute('clips.removeKey', where, { key, label }) : execute('clips.setKey', { ...where, ...(e.value !== undefined ? { value: e.value } : {}), ...(e.ease !== undefined ? { ease: e.ease } : {}) }, { key, label })
      if (!r.ok) break
    }
  }
  /** Changes to the keys of the clip an animation of this click plays. A built-in animation is never changed: the first change asks to make one's own version of it. */
  const clipEdits = (itemId: string, edits: ClipEdit[], label: string): void => {
    const item = drawerItems.find((i) => i.id === itemId)
    if (!item) return
    const own = customClip(deck, item.clip)
    if (!own) return setOwnClip({ itemId, edits, label })
    const key = `clip:${Date.now()}`
    // An own copy of a plain Change that has no lanes yet gets the lanes the drawer shows for it, in the same undo step.
    if (own.tracks === 'auto' && !execute('clips.update', { clipId: own.id, patch: { tracks: changeLanes(drawerEnds(item).from, drawerEnds(item).to) } }, { key, label }).ok) return
    editClip(item.clip, edits, label, key)
  }
  // The open clip, while it is still there: on this click or in this trigger, with the timeline open (in-editor Studio only, C1.1).
  const openItem = STUDIO_IN_EDITOR && timelineOpen ? (drawerItems.find((i) => i.id === openClip) ?? null) : null
  const openDef = openItem ? clipDef(openItem.clip, deck) : undefined
  /** The moment of the open clip that the playhead holds: there, moving the object writes keys. */
  const recordAt = openItem && openDef && openDef.tracks !== 'auto' && held && !held.run && preview === null ? clipMoment(held.ms, openItem.at, itemLength(openItem, deck) / timesOf(openItem, deck)) : null
  /** The object was moved or resized at the playhead: keys for where and how big it is now, written relative to the object (the recording rule). */
  const recordChange = (offset: Box, by: Box): void => {
    if (!openItem || !openDef || recordAt === null) return
    const lanes = lanesOf(openDef, openItem) ?? []
    const [before, after] = [objectAt(realSlide, openItem.target, editStep - 1), objectAt(realSlide, openItem.target, editStep)]
    const edits: ClipEdit[] = []
    for (const prop of ['x', 'y', 'w', 'h'] as const) {
      const lane = lanes.find((l) => l.prop === prop)
      // What was not changed gets a key only where the clip already animates it, so that the pose is whole.
      if (by[prop] === 0 && !lane) continue
      const travel = before && after && before.type !== 'line' && after.type !== 'line' ? after.layout[prop] - before.layout[prop] : 0
      // A new lane beside lanes for other choices of a knob is the lane for this animation's choice.
      const when = lane ? (lane.when ?? null) : whenForNewLane(openDef, openItem, prop)
      edits.push({ op: 'set', prop, t: recordAt, value: recordedValue(openDef.kind, lane, recordAt, offset[prop] + by[prop], travel), ...(when ? { when } : {}) })
    }
    if (edits.length > 0) clipEdits(openItem.id, edits, 'Record key')
  }

  const toggleTimeline = (): void => {
    const open = !timelineOpen
    setTimelineOpen(open)
    try {
      localStorage.setItem(TIMELINE_KEY, open ? '1' : '0')
    } catch {
      // Forgetting it is harmless.
    }
  }
  const escape = (): void => {
    // Esc first lets go of the timeline's playhead: the slide shows the click's end state again.
    // Esc closes the open clip (and with it recording) before it lets go of the held moment.
    if (openItem) return setOpenClip(null)
    if (held) return setMoment(null)
    if (tool) {
      setTool(null)
      setStatus(null)
    } else if (entered) {
      // Leave the group, one level up, and keep it selected.
      setEnteredGroupId(scopePath.length > 1 ? scopePath[scopePath.length - 2]!.id : null)
      setSelectedId(entered)
    } else if (selectedIds.length > 0) setSelectedIds([])
    // A click trigger shown open closes first (spec A3).
    else if (shownOpen) setTrig((t) => (t && t.kind === 'click' ? { ...t, open: false } : t))
    // With nothing else to leave, Esc goes back from a click to Start.
    else if (editStep > 0) setEdit({ slideId: realSlide.id, click: 0 })
    else if (trigView?.kind === 'open') setTrig(null)
  }
  const liveNow = { savedItems: scopeItems(realSlide, entered), openShortcuts: () => setSheet('shortcuts'), pasteFromEvent, toggleLock, owner: hist.owner, view, pres, editingId, entered, slideId: slide.id, presenting, showRole: show?.role ?? null, timelineOpen, editStep, toggleTimeline, items, deck, selected, selectedItems, nudge, toggleText, stopPresenting, goToSlide, index, startEdit, changeItems, paste, escape }
  const live = useRef(liveNow)
  live.current = liveNow

  useEffect(
    () =>
      window.scistage.onMenuAction((a) => {
        // On the Home screen only New and Open mean anything.
        if (!live.current.presenting && (live.current.view === 'editor' || a === 'new' || a === 'open' || a === 'importHtml' || a === 'shortcuts' || a === 'about' || a === 'aiConnect')) actionsRef.current[a]?.()
      }),
    []
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const s = live.current
      const run = actionsRef.current
      const ctrl = e.ctrlKey || e.metaKey

      // Slide show keys are handled by usePresentKeys.
      if (s.presenting) return
      // F1 works on the Home screen too.
      if (s.view !== 'editor') {
        if (e.key === 'F1') return void (e.preventDefault(), s.openShortcuts())
        return
      }

      // What each key means comes from the shortcut table in core/shortcuts.ts, which the F1 sheet shows too.
      const typing = isTextField(document.activeElement)
      const sc = matchShortcut(e, { slideshow: false, typing, selection: s.selectedItems.length > 0 })

      const handled = ((): boolean => {
        if (!sc) {
          // Typing on a selected shape starts writing its text, as in PowerPoint.
          if (!typing && s.selected?.type === 'shape' && !ctrl && !e.altKey && e.key.length === 1) return s.startEdit(s.selected.id, e.key), true
          return false
        }
        // Ctrl+V is left to the browser, which then sends a paste event: only that event carries files copied in Explorer. See onPaste.
        if (sc.id === 'paste') return false
        const d = sc.id.endsWith('1') ? 1 : 10
        switch (sc.id) {
          case 'contextMenu': {
            // The Menu key and Shift+F10 open the right-click list for the selection (or for the slide).
            const sel = document.querySelector('main.canvas .overlay .selection')?.getBoundingClientRect()
            const box = sel ?? document.querySelector('main.canvas .stage')?.getBoundingClientRect()
            if (box) setMenu({ x: Math.round(box.left + Math.min(24, box.width / 2)), y: Math.round(box.top + Math.min(24, box.height / 2)), kind: sel ? 'object' : 'canvas' })
            return true
          }
          case 'toggleLock':
            return s.selectedItems.length > 0 && s.toggleLock(), true
          case 'bold':
          case 'italic':
            return s.toggleText(sc.id), true
          case 'escape':
            return s.escape(), true
          case 'nextSlide':
          case 'nextSlideArrow':
            return s.goToSlide(Math.min(s.index + 1, s.deck.slides.length - 1)), true
          case 'prevSlide':
          case 'prevSlideArrow':
            return s.goToSlide(s.index - 1), true
          case 'nudgeLeft':
          case 'nudgeLeft1':
            return s.nudge(-d, 0), true
          case 'nudgeRight':
          case 'nudgeRight1':
            return s.nudge(d, 0), true
          case 'nudgeUp':
          case 'nudgeUp1':
            return s.nudge(0, -d), true
          case 'nudgeDown':
          case 'nudgeDown1':
            return s.nudge(0, d), true
          case 'editText':
            return s.selected && s.selected.type !== 'group' ? (s.startEdit(s.selected.id), true) : false
          case 'shortcuts':
            return s.openShortcuts(), true
          case 'timeline':
            // T opens it on a click; on Start it would have nothing to show (and closes it anywhere).
            if (!s.timelineOpen && s.editStep === 0) return false
            return s.toggleTimeline(), true
        }
        const act = run[sc.id as keyof typeof run] as (() => void) | undefined
        if (!act) return false
        act()
        return true
      })()
      if (handled) e.preventDefault()
    }
    // Ctrl+V and Edit > Paste from the browser's own menu: see pasteFromEvent. In a text box the browser pastes the text itself.
    const onPaste = (e: ClipboardEvent): void => {
      const s = live.current
      if (s.presenting || s.view !== 'editor' || isTextField(document.activeElement)) return
      e.preventDefault()
      const files = Array.from(e.clipboardData?.files ?? [])
      void s.pasteFromEvent(files)
    }
    window.addEventListener('keydown', onKey)
    document.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('paste', onPaste)
    }
  }, [])

  // Leaving fullscreen by other means also ends the presentation.
  useEffect(() => {
    const onFs = (): void => {
      if (!document.fullscreenElement && live.current.showRole === 'audience') window.scistage.presentIntent({ type: 'exit' })
    }
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  const closeMenu = useCallback(() => setMenu(null), [])

  // ---- the right mouse button on the slide: click for the list, hold or drag for the quick wheel ----
  const rightPress = useRef<{ x: number; y: number; onObject: boolean; wheel: boolean } | null>(null)
  const holdTimers = useRef<number[]>([])
  const rightLive = useRef({ selectedIds, canWheel: false })
  rightLive.current = { selectedIds, canWheel: view === 'editor' && !show && !preview && editingId === null && croppingId === null && tool === null }
  useEffect(() => {
    const stopHold = (): void => {
      holdTimers.current.forEach((t) => window.clearTimeout(t))
      holdTimers.current = []
      setHoldRing(null)
    }
    const open = (p: { x: number; y: number; wheel: boolean }, held: boolean): void => {
      stopHold()
      p.wheel = true
      setMenu(null)
      setWheel({ x: p.x, y: p.y, held })
      const opens = Number(localStorage.getItem(WHEEL_OPENS_KEY)) || 0
      if (opens < 3) {
        localStorage.setItem(WHEEL_OPENS_KEY, String(opens + 1))
        setToast(WHEEL_HINT)
      }
    }
    const down = (e: PointerEvent): void => {
      rightPress.current = null
      stopHold()
      if (e.button !== 2 || !(e.target instanceof Element) || !e.target.closest('main.canvas .stage-outer')) return
      // Inside a text box that is being typed in, the right button belongs to the text.
      if (e.target.closest('[contenteditable=true]')) return
      // The way an object takes on a click has a right-click list of its own (Straighten, Turn along path).
      if (e.target.closest('.motion-paths')) return
      const id = e.target.closest<HTMLElement>('.comp.editable')?.dataset['id'] ?? null
      if (id && !rightLive.current.selectedIds.includes(id)) setSelectedIds([id])
      // On an imported slide the objects are in a shadow root: its editing layer selects the one pressed.
      const onHtml = e.target.closest('.html-host') !== null && e.composedPath().some((n) => n instanceof Element && n.hasAttribute('data-ss-id'))
      const p = { x: e.clientX, y: e.clientY, onObject: id !== null || onHtml, wheel: false }
      rightPress.current = p
      // Holding still opens the wheel too: a drag is hard to discover. A plain click is over long before.
      if (p.onObject && rightLive.current.canWheel) {
        holdTimers.current = [
          window.setTimeout(() => rightPress.current === p && setHoldRing({ x: p.x, y: p.y }), WHEEL_HOLD_RING_MS),
          window.setTimeout(() => rightPress.current === p && !p.wheel && rightLive.current.canWheel && open(p, true), WHEEL_HOLD_MS)
        ]
      }
    }
    const move = (e: PointerEvent): void => {
      const p = rightPress.current
      if (!p || p.wheel || !p.onObject || !rightLive.current.canWheel || Math.hypot(e.clientX - p.x, e.clientY - p.y) <= 8) return
      open(p, false)
    }
    const up = (e: PointerEvent): void => {
      const p = rightPress.current
      if (e.button !== 2 || !p) return
      rightPress.current = null
      stopHold()
      // The wheel handles its own release.
      if (!p.wheel) setMenu({ x: e.clientX, y: e.clientY, kind: p.onObject ? 'object' : 'canvas' })
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      stopHold()
    }
  }, [])

  // Going to a slide inside a folded section (arrow keys, undo, a link) unfolds that section.
  const openSection = sectionAt(deck, index)
  const openSectionId = openSection ? deck.slides[openSection.start]!.id : null
  useEffect(() => {
    if (openSectionId && folded.has(openSectionId)) setFolded((f) => { const n = new Set(f); n.delete(openSectionId); return n })
  }, [openSectionId, folded])

  // ---- presenting ----------------------------------------------------------

  if (show) {
    return (
      <ThemeContext.Provider value={deck.theme}>
        {show.role === 'audience' ? (
          // The notice that code runs (spec I 7.3): here only with no presenter view open, as a chip in the controls.
          <AudienceView deck={deck} state={show.state} send={sendIntent} digits={presentDigits} code={showCode} codeNotice={!show.presenterWindow} />
        ) : (
          <PresenterView deck={deck} state={show.state} send={sendIntent} digits={presentDigits} codeErrors={show.codeErrors} codeNotice={hasCode(deck)} />
        )}
      </ThemeContext.Provider>
    )
  }

  // ---- editor --------------------------------------------------------------

  const n = selectedItems.length
  const mi = (of: LucideIcon): React.JSX.Element => <Icon of={of} size={16} />
  const alignItems: MenuItem[] = [
    { label: n === 1 ? 'Align left on slide' : 'Align left', icon: mi(AlignStartVertical), disabled: n === 0, onClick: actions.alignLeft },
    { label: n === 1 ? 'Align center on slide' : 'Align center', icon: mi(AlignCenterVertical), disabled: n === 0, onClick: actions.alignCenter },
    { label: n === 1 ? 'Align right on slide' : 'Align right', icon: mi(AlignEndVertical), disabled: n === 0, onClick: actions.alignRight },
    { label: n === 1 ? 'Align top on slide' : 'Align top', icon: mi(AlignStartHorizontal), separatorBefore: true, disabled: n === 0, onClick: actions.alignTop },
    { label: n === 1 ? 'Align middle on slide' : 'Align middle', icon: mi(AlignCenterHorizontal), disabled: n === 0, onClick: actions.alignMiddle },
    { label: n === 1 ? 'Align bottom on slide' : 'Align bottom', icon: mi(AlignEndHorizontal), disabled: n === 0, onClick: actions.alignBottom },
    { label: 'Distribute horizontally', icon: mi(AlignHorizontalDistributeCenter), separatorBefore: true, disabled: n < 3, onClick: actions.distributeH },
    { label: 'Distribute vertically', icon: mi(AlignVerticalDistributeCenter), disabled: n < 3, onClick: actions.distributeV }
  ]
  const orderItems: MenuItem[] = [
    { label: 'Bring to front', icon: mi(BringToFront), shortcut: keyOf('bringFront'), onClick: () => reorder('front') },
    { label: 'Bring forward', icon: mi(ArrowUp), shortcut: keyOf('bringForward'), onClick: () => reorder('forward') },
    { label: 'Send backward', icon: mi(ArrowDown), shortcut: keyOf('sendBackward'), onClick: () => reorder('backward') },
    { label: 'Send to back', icon: mi(SendToBack), shortcut: keyOf('sendBack'), onClick: () => reorder('back') }
  ]
  const SHAPE_LABELS: Record<(typeof SHAPES)[number], string> = { rect: 'Rectangle', roundRect: 'Rounded rectangle', ellipse: 'Ellipse', triangle: 'Triangle', diamond: 'Diamond', chevron: 'Chevron' }
  const SHAPE_ICONS: Record<(typeof SHAPES)[number], LucideIcon> = { rect: Square, roundRect: SquareRoundCorner, ellipse: Circle, triangle: Triangle, diamond: Diamond, chevron: ChevronRight }
  // The shape pictures share one 1.5 px stroke at 16 px, so the list reads as one set (spec V8).
  const shapeIcon = (Glyph: LucideIcon): React.JSX.Element => <Glyph size={16} strokeWidth={1.5} aria-hidden />
  const shapesMenu: MenuItem[] = SHAPES.map((shape) => ({ label: SHAPE_LABELS[shape], icon: shapeIcon(SHAPE_ICONS[shape]), onClick: () => pickTool({ kind: 'shape', shape }) }))

  /** The icon row at the top of the right-click list. The buttons keep their places; those that cannot be used are greyed. */
  const quickRow = (hasObject: boolean): QuickItem[] => [
    { label: 'Cut', icon: mi(Scissors), shortcut: keyOf('cut'), disabled: !hasObject, onClick: actions.cut },
    { label: 'Copy', icon: mi(Copy), shortcut: keyOf('copy'), disabled: !hasObject, onClick: actions.copy },
    { label: 'Paste', icon: mi(ClipboardPaste), shortcut: keyOf('paste'), onClick: () => void pasteAny() },
    { label: 'Duplicate', icon: mi(CopyPlus), shortcut: keyOf('duplicate'), disabled: !hasObject, onClick: actions.duplicate },
    { label: allLocked ? 'Delete (locked)' : 'Delete', icon: mi(Trash2), shortcut: keyOf('delete'), danger: true, disabled: !hasObject || allLocked, onClick: deleteSelected }
  ]
  /** The rows under it: what is special about this object first, so it is nearest the pointer. */
  /** Turn each selected object around its own centre. One undo step. */
  const rotateSelected = (to: (r: number) => number): void => {
    const turnable = selectedItems.filter((c) => c.type !== 'line')
    if (turnable.length > 0) execute('objects.replace', { ...scope, objects: turnable.map((c) => ({ ...c, rotation: normalizeRotation(to(c.rotation)) })) }, { label: 'Rotate' })
  }
  /** Spec I5: on an imported slide, taking an object out of its flow layout, or putting one into it. */
  const flowMenu = (): MenuItem[] => {
    if (!selected || !isHtmlSlide(deck, slide) || selected.type === 'line' || selected.type === 'shape') return []
    const c = selected
    if (c.html && isPlaced(c)) return [{ label: 'Put back in flow', icon: mi(ArrowRightLeft), separatorBefore: true, onClick: () => execute('objects.setArrange', { slideId: slide.id, id: c.id, arrange: 'flow' }, { label: 'Put back in flow' }) }]
    if (c.html && flowParentOf(slide, c)) return [{ label: 'Place freely', icon: mi(ArrowRightLeft), separatorBefore: true, onClick: () => placeFreely(c) }]
    // A free object (SciStage's own, on the slide itself): into the flow group under its middle.
    const into = c.html ? null : flowTargetUnder(slide, c)
    return into ? [{ label: into.parent === null ? 'Add to the slide’s layout' : 'Add to this group', icon: mi(ArrowRightLeft), separatorBefore: true, onClick: () => {
            // The selection follows it into the group it went into.
            if (execute('objects.moveInFlow', { slideId: slide.id, id: c.id, parent: into.parent, index: into.index }, { label: 'Add to layout' }).ok) editing.onEnterGroup(into.parent, [c.id])
          } }] : []
  }
  const placeFreely = (c: Component): void => {
    const el = editedElement(c.id)
    const sc = el && el.offsetWidth > 0 ? el.getBoundingClientRect().width / el.offsetWidth : 1
    const at = el ? boxInBlock(el, sc) : null
    execute('objects.setArrange', { slideId: slide.id, id: c.id, arrange: 'free', ...(at ? { at } : {}) }, { label: 'Place freely' })
  }
  const objectMenu = (hasObject: boolean): MenuItem[] =>
    hasObject
      ? [
          ...(selected?.type === 'image'
            ? [
                { label: 'Crop', icon: mi(Crop), onClick: mediaActions.startCrop },
                { label: 'Replace image…', icon: mi(Replace), onClick: mediaActions.replace },
                { label: 'Reset crop', icon: mi(RotateCcw), onClick: mediaActions.resetCrop },
                { label: 'Reset size', icon: mi(Maximize), onClick: mediaActions.resetSize }
              ]
            : selected?.type === 'video'
              ? [
                  { label: mediaActions.previewing ? 'Stop preview' : 'Play preview', icon: mi(mediaActions.previewing ? Square : Play), onClick: mediaActions.togglePreview },
                  { label: 'Replace video…', icon: mi(Replace), onClick: mediaActions.replace }
                ]
              : []),
          ...flowMenu(),
          // Group and Ungroup are listed only when they can be used, to keep the list short.
          ...(canGroup ? [{ label: 'Group', icon: mi(Group), shortcut: keyOf('group'), separatorBefore: true, onClick: groupSelected }] : []),
          ...(canUngroup ? [{ label: 'Ungroup', icon: mi(Ungroup), shortcut: keyOf('ungroup'), separatorBefore: !canGroup, onClick: ungroupSelected }] : []),
          { label: 'Align', icon: mi(AlignStartVertical), separatorBefore: true, submenu: alignItems },
          { label: 'Order', icon: mi(Layers), submenu: orderItems },
          // Lines have no angle of their own: they are turned by moving an end.
          ...(selectedItems.some((c) => c.type !== 'line')
            ? [
                {
                  label: 'Rotate',
                  icon: mi(RotateCw),
                  submenu: [
                    { label: 'Rotate 90° left', icon: mi(RotateCcw), onClick: () => rotateSelected((r) => r - 90) },
                    { label: 'Rotate 90° right', icon: mi(RotateCw), onClick: () => rotateSelected((r) => r + 90) },
                    { label: 'Reset rotation', disabled: selectedItems.every((c) => c.type === 'line' || c.rotation === 0), onClick: () => rotateSelected(() => 0) }
                  ]
                }
              ]
            : []),
          { label: selectedItems.every((c) => c.locked) ? 'Unlock' : 'Lock', icon: mi(selectedItems.every((c) => c.locked) ? LockOpen : Lock), shortcut: keyOf('toggleLock'), separatorBefore: true, onClick: toggleLock },
          { label: selectedItems.every((c) => c.hidden) ? 'Show while editing' : 'Hide while editing', icon: mi(selectedItems.every((c) => c.hidden) ? Eye : EyeOff), onClick: toggleHidden }
        ]
      : [
          { label: 'Select all', icon: mi(BoxSelect), shortcut: keyOf('selectAll'), onClick: selectAll },
          { label: 'Add text box', icon: mi(Type), separatorBefore: true, onClick: () => insert('text') },
          { label: 'Add equation', icon: mi(Sigma), onClick: () => insert('latex') },
          { label: 'Add image…', icon: mi(Image), onClick: actions.addImage },
          { label: 'Add video…', icon: mi(Video), onClick: actions.addVideo },
          { label: 'Add shape', icon: mi(Shapes), submenu: shapesMenu },
          { label: 'Add line', icon: mi(Slash), onClick: actions.addLine },
          { label: 'Add arrow', icon: mi(ArrowUpRight), onClick: actions.addArrow }
        ]

  /** What the Color slot of the quick wheel changes: the fill of shapes, the colour of text and equations, the line of lines. */
  const wheelColorPath = (c: Component): string | null => (c.type === 'shape' ? 'props.fill' : c.type === 'text' || c.type === 'latex' ? 'props.color' : c.type === 'line' ? 'props.stroke.color' : null)
  const colorable = selectedItems.filter((c) => wheelColorPath(c) !== null)
  const groupSlot: WheelSlot = canUngroup && !canGroup ? { label: 'Ungroup', icon: Ungroup, run: ungroupSelected } : { label: 'Group', icon: Group, disabled: !canGroup, why: 'Select two or more objects to group them', run: groupSelected }
  /** The eight slots of the quick wheel, clockwise from the top. Their places never change. */
  const wheelSlots: WheelSlot[] = [
    { label: 'Copy', icon: Copy, run: actions.copy },
    { label: 'Duplicate', icon: CopyPlus, run: actions.duplicate },
    { label: 'Bring forward', icon: ArrowUp, run: () => reorder('forward') },
    groupSlot,
    { label: 'Delete', icon: Trash2, danger: true, disabled: allLocked, why: 'Locked', run: deleteSelected },
    { label: 'Send backward', icon: ArrowDown, run: () => reorder('backward') },
    { label: 'Color', icon: Palette, colors: true, disabled: colorable.length === 0, why: 'This object has no color to change' },
    { label: 'Animate', icon: Sparkles, disabled: true, why: 'Coming with animations' }
  ]
  // Theme colours that look the same (the text and heading colours of most themes) take one place in the ring.
  const wheelColors: WheelColor[] = distinctColors(THEME_COLORS.filter((n) => n !== 'background' && n !== 'surface'), (n) => deck.theme.colors[n]).map((n) => ({
    label: COLOR_LABELS[n],
    css: deck.theme.colors[n],
    pick: () => {
      // One command, so one undo step, even when shapes and text are selected together.
      const changed = colorable.flatMap((c) => setPath(c, wheelColorPath(c)!, themeRef(n)) ?? [])
      changeItems(changed)
    }
  }))

  /** The toolbar's Arrange button: the same commands in one list. */
  const arrangeMenu: MenuItem[] = [
    ...alignItems,
    { label: 'Group', icon: mi(Group), shortcut: keyOf('group'), separatorBefore: true, disabled: !canGroup, onClick: groupSelected },
    { label: 'Ungroup', icon: mi(Ungroup), shortcut: keyOf('ungroup'), disabled: !canUngroup, onClick: ungroupSelected }
  ]

  const setSection = (i: number, name: string | null): void => {
    const s = deck.slides[i]
    if (!s) return
    execute('slides.set', { slideId: s.id, section: name }, { label: name === null ? 'Remove section' : s.section === undefined ? 'Start section' : 'Rename section' })
  }

  const slideMenu = (i: number): MenuItem[] => [
    { label: 'New slide', shortcut: keyOf('addSlide'), onClick: () => insertSlide() },
    { label: 'Duplicate slide', shortcut: keyOf('duplicateSlide'), onClick: () => slideDuplicate(i) },
    {
      label: 'Layout',
      separatorBefore: true,
      submenu: LAYOUTS.map((l) => ({ label: l.name, disabled: deck.slides[i]?.layout === l.id, onClick: () => setLayout(i, l.id) }))
    },
    ...(deck.slides[i]?.section === undefined
      ? [{ label: 'Start a section here…', separatorBefore: true, onClick: () => setSectionAsk({ slide: i, initial: '', rename: false }) }]
      : [
          { label: 'Rename section…', separatorBefore: true, onClick: () => setSectionAsk({ slide: i, initial: deck.slides[i]?.section ?? '', rename: true }) },
          { label: 'Remove section', onClick: () => setSection(i, null) }
        ]),
    { label: 'Move up', separatorBefore: true, disabled: i === 0, onClick: () => slideMove(i, i - 1) },
    { label: 'Move down', disabled: i === deck.slides.length - 1, onClick: () => slideMove(i, i + 1) },
    { label: 'Delete slide', danger: true, separatorBefore: true, disabled: deck.slides.length <= 1, onClick: () => slideDelete(i) }
  ]


  /**
   * The mode that changes what an edit means, for the banner over the slide (cleanup C1.3). Every one of them
   * is left with "Back to normal" or Esc. The playhead's held moment has its own, on the held stage.
   */
  const editModeNow = (): EditMode | undefined => shownOpen
    ? { kind: 'trigger', name: `Shown open: ${triggerName(shownOpen.on.click)} clicked`, says: 'changes you make here happen when it is clicked', backLabel: 'Show closed', backTip: 'Show it as it is before the click', back: () => showTrigger(shownOpen.on.click, false) }
    : trigView?.kind === 'open'
      ? { kind: 'trigger', name: 'When the slide opens', says: 'what plays by itself when the slide opens', backLabel: 'Back to Start', backTip: 'Back to Start, where edits change the slide itself', back: () => setTrig(null) }
      : closedInDrawer
        ? { kind: 'trigger', name: `When ${triggerName(closedInDrawer.on.click)} is clicked`, says: 'the timeline shows what the click plays', backLabel: 'Close the timeline', backTip: 'Close the timeline, back to the slide at Start', back: () => toggleTimeline() }
        : editStep > 0
        ? { kind: 'click', name: `Click ${editStep}`, says: 'changes you make here happen on this click', backLabel: 'Back to Start', backTip: 'Back to Start, where edits change the slide itself', back: () => pickClick(0) }
        : undefined
  /**
   * Show a click trigger closed or open: the banner's "Show closed", the pill on the object and the Animation
   * tab's Show as are this one action (C2.1).
   */
  const showTrigger = (objectId: string, open: boolean): void => {
    if (editingId !== null) commitText()
    setTrig({ kind: 'click', objectId, open, slideId: realSlide.id })
  }
  /** Select a click of this slide to edit (0 = Start). Open text is closed first, and what is selected stays selected. */
  const pickClick = (click: number): void => {
    if (editingId !== null) commitText()
    setCroppingId(null)
    setEnteredGroupId(null)
    setEdit({ slideId: realSlide.id, click })
    // A click chip leaves the Opens chip; a click trigger shown open closes.
    setTrig((t) => (t && t.kind === 'click' ? { ...t, open: false } : null))
  }
  /** An object's name for the trigger labels, the same as its row in the build list and the timeline: its own name, its first words, or what it is. */
  // At any depth: an imported card inside its grid can be the clicked object (spec A3 6).
  const triggerName = (id: string): string => rowLabel(findObject(realSlide.components, id) ?? undefined, id, (c) => kindOf(c).label)
  /** The "Opens" chip: the slide's open trigger is edited and played (spec A3 3.3). */
  const pickOpens = (): void => {
    pickClick(0)
    setTrig({ kind: 'open', slideId: realSlide.id })
  }
  /** Play a trigger on the editor's slide: once, or, for an open trigger that loops, until another chip is picked. */
  const stopTrigger = (): void => {
    const r = trigRun.current
    if (!r) return
    if (r.timer) clearTimeout(r.timer)
    r.run.cancel()
    trigRun.current = null
  }
  const playTriggerNow = (id: string): void => {
    const t = triggersOf(realSlide).find((x) => x.id === id)
    const stageEl = document.querySelector<HTMLElement>('main.canvas .canvas-stage .stage')
    if (!t || !stageEl) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setStatus({ kind: 'info', text: 'Animations are turned off in the system settings, so the preview has nothing to play. The slide show still plays them.' })
      return
    }
    if (editingId !== null) commitText()
    stopTrigger()
    const loops = isOpen(t) && t.loop !== false ? (t.loop === true ? Infinity : t.loop) : 1
    const run = playTrigger(stageEl, slide, editStep, t.items, deck.theme, deck, loops)
    const length = Math.max(0, ...t.items.map((i) => i.at + itemLength(i, deck)))
    // Held at the end for a moment, then the slide is as the editor draws it again.
    const timer = loops === Infinity ? null : setTimeout(stopTrigger, length * loops * (isOpen(t) && t.items.some((i) => clipKind(i.clip) === 'change') ? 2 : 1) + 600)
    trigRun.current = { run, timer }
  }
  /** Play one click on the editor's slide, from the click before it. Nothing moves when the system asks for reduced motion. */
  const playClickNow = (click: number): void => {
    if (click < 1) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setStatus({ kind: 'info', text: 'Animations are turned off in the system settings, so the preview has nothing to play. The slide show still plays them.' })
      return
    }
    if (editingId !== null) commitText()
    setPlayingClick({ slideId: realSlide.id, click, token: Date.now() })
  }
  const clickMenu = (click: number): MenuItem[] => [
    {
      label: 'Insert click before',
      onClick: () => {
        const r = execute('beats.insert', { slideId: realSlide.id, at: click - 1 })
        if (r.ok) pickClick(click)
      }
    },
    { label: 'Play this click', icon: <Play size={14} />, onClick: () => playClickNow(click) },
    // A click that only a "one by one" text box uses has nothing of its own to delete.
    { label: 'Delete click', danger: true, separatorBefore: true, disabled: click > realSlide.beats.length, onClick: () => execute('beats.remove', { slideId: realSlide.id, click }) }
  ]

  const editing: StageEditing = {
    selectedIds,
    enteredGroupId: entered,
    editingId,
    editingSeed,
    Editor: RichEditor,
    HtmlEditor: HtmlTextEditor,
    tool,
    // Text being edited is committed by the text box losing focus, not here.
    onSelect: setSelectedIds,
    onEnterGroup: (groupId, ids) => {
      setEnteredGroupId(groupId)
      setSelectedIds(ids)
      setEditingId(null)
      setCroppingId(null)
    },
    onChange: (changed, label) => {
      if (changed.length > 0) execute('objects.replace', { ...scope, objects: changed }, label ? { label } : {})
    },
    onDraw: draw,
    onUnlock: (id) => setFlag('locked', [id], false),
    onStartEdit: (id) => startEdit(id),
    onCommitText: (id, r) => {
      setEditingId(null)
      setEditingSeed('')
      const c = items.find((x) => x.id === id)
      if (!c) return
      const next = withText(c, r)
      if (JSON.stringify(next) !== JSON.stringify(c)) changeItems([next])
    },
    onBusy: setStageBusy,
    // The right mouse button is followed from press to release (see the effect above): a plain click
    // opens the list, a drag opens the quick wheel. Windows sends this event on release, other systems
    // on press, so it is not used for either.
    onContextMenu: (e) => e.preventDefault(),
    croppingId,
    onCropApply: applyCrop,
    onCropCancel: () => setCroppingId(null),
    ghostIds,
    hideGhosts,
    markIds:
      hoverHand !== null
        ? (clickTrigger(realSlide, hoverHand)?.items.map((i) => i.target) ?? [])
        : hoverClick !== null
          ? (realSlide.beats[hoverClick - 1]?.items.map((i) => i.target) ?? [])
          : [],
    onHandHover: setHoverHand,
    // The pill is on selected objects with a click trigger, and on the one shown open while it is (C2.1).
    statePill: { ids: [...selectedIds.filter((id) => clickTrigger(realSlide, id)), ...(shownOpen ? [shownOpen.on.click] : [])], openId: shownOpen?.on.click ?? null, onShow: showTrigger },
    triggerGhostIds,
    peekIds,
    // The ways objects take on the click being edited; bending one is one undo step. Not while a trigger is shown instead of the click.
    paths: editStep > 0 && preview === null && !shownOpen && !trigView ? { click: editStep, onPath: (itemId, path, label) => void execute('motion.update', { slideId: realSlide.id, itemId, patch: { path } }, { label }) } : undefined,
    previewId,
    onPreviewEnd: () => setPreviewId(null),
    onRelink: preview ? undefined : (src) => void relink(src),
    onCommand: (id, params, opts) => execute(id, params as never, opts ?? {}).ok
  }

  const importDialog = importing && <ImportHtml key={importing.id} job={importing} onClose={() => setImporting(null)} />
  const sheets = sheet === 'shortcuts' ? <ShortcutsSheet onClose={() => setSheet(null)} /> : sheet === 'about' ? <AboutSheet onClose={() => setSheet(null)} /> : null
  const dialogs = ask && (
    <Dialog
      title={ask.kind === 'copied' ? 'Copy saved' : ask.kind === 'leave' ? 'Your latest changes aren’t saved' : 'Not saved'}
      onClose={() => setAsk(null)}
      actions={
        ask.kind === 'copied' ? (
          <>
            <Button onClick={() => setAsk(null)}>Stay here</Button>
            <Button
              variant="primary"
              onClick={() => {
                const path = ask.path
                setAsk(null)
                // The copy holds everything, so there is nothing to lose by leaving this one.
                auto.current.saved = live.current.deck
                openListed(path)
              }}
            >
              Open the copy
            </Button>
          </>
        ) : (
          <>
            <Button
              onClick={() => {
                setAsk(null)
                saveCopy(pres?.readOnly ? 'library' : 'ask')
              }}
            >
              Save a copy…
            </Button>
            {ask.kind === 'leave' && (
              <Button
                variant="danger"
                onClick={() => {
                  const go = ask.go
                  setAsk(null)
                  // Nothing more is written for this presentation.
                  auto.current.saved = live.current.deck
                  auto.current.draft = null
                  go()
                }}
              >
                Close anyway
              </Button>
            )}
            <Button variant="primary" onClick={() => setAsk(null)}>
              {ask.kind === 'leave' ? 'Keep editing' : 'OK'}
            </Button>
          </>
        )
      }
    >
      {ask.kind === 'copied' ? (
        <p>“{ask.name}” was saved. Open the copy?</p>
      ) : pres?.readOnly ? (
        <p>This presentation is read-only here, so your changes are only in this window. Save a copy to keep them.</p>
      ) : (
        <p>
          SciStage could not write the presentation’s file{saveError ? `: ${saveError}` : '.'} {ask.kind === 'leave' ? 'Close anyway?' : 'It keeps trying. Your work stays in this window meanwhile.'}
        </p>
      )}
    </Dialog>
  )

  const aiDialogs = (
    <>
      {aiDialog === 'connect' ? (
        <AiConnectDialog onClose={() => setAiDialog(null)} onState={ai.setState} />
      ) : aiDialog === 'activity' ? (
        <AiActivityDialog ai={ai} onClose={() => setAiDialog(null)} />
      ) : null}
      <AiConsentDialog ai={ai} />
      <AiTrayReturn ai={ai} />
    </>
  )

  if (starting) return <div className="app" />

  if (view === 'home')
    return (
      <>
        <UpdateBanner status={update} onDismiss={() => setUpdate({ state: 'idle' })} />
        <Home version={version} busy={opening} error={homeError} onNew={newPresentation} onOpen={open} onImport={importHtml} onOpenItem={openListed} onOpenDropped={openDropped} onConnectAi={() => setAiDialog('connect')} />
        {dialogs}
        {sheets}
        {aiDialogs}
        {importDialog}
      </>
    )

  const unsaved = saveState === 'failed' || saveState === 'outside' || (!!pres?.readOnly && deck !== auto.current.saved)
  return (
    <ThemeContext.Provider value={deck.theme}>
    <MissingMediaContext.Provider value={missingSet}>
    <ReportMissingContext.Provider value={reportMissing}>
    <div className="app">
      <div className="topbar">
        <Tooltip text="Home" shortcut={keyOf('home')}>
          <button type="button" className="home-link" aria-label="Home" onClick={goHome}>
            <AppMark />
          </button>
        </Tooltip>
        {renaming !== null ? (
          <input
            className="deck-title-edit"
            aria-label="Presentation name"
            autoFocus
            defaultValue={renaming}
            maxLength={80}
            spellCheck={false}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => commitTitle(e.currentTarget.value)}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') {
                e.currentTarget.value = deck.title
                e.currentTarget.blur()
              }
            }}
          />
        ) : (
          <button type="button" className="deck-title" title={pres?.readOnly || preview ? deck.title : 'Rename'} disabled={!!pres?.readOnly || !!preview} onClick={() => setRenaming(deck.title)}>
            {deck.title || UNTITLED}
          </button>
        )}
        {pres?.parent && <span className="deck-folder">{pres.parent}</span>}
        {/* The workspace tabs come back when there is a second workspace (the Animation Studio). */}
        <div className="center" />
        <div className="right">
          <AiChip ai={ai} onActivity={() => setAiDialog('activity')} onSettings={() => setAiDialog('connect')} />
          {pres?.readOnly ? (
            <Chip tone="warning" icon={<Icon of={Lock} size={14} />} title={pres.folder}>
              {unsaved ? 'Read-only · changes not saved' : 'Read-only'}
            </Chip>
          ) : saveState === 'failed' || saveState === 'outside' ? (
            <button type="button" className="chip-button" title="Why?" onClick={() => saveState === 'failed' && setAsk({ kind: 'notSaved' })}>
              <Chip tone="warning" icon={<Icon of={CircleDot} size={14} />}>
                Not saved
              </Chip>
            </button>
          ) : (
            <span className="chip-anchor">
              <button type="button" className="chip-button" title="Versions" aria-expanded={versionsOpen} onClick={toggleVersions}>
                {preview ? (
                  <Chip icon={<Icon of={Lock} size={14} />}>Viewing {preview.entry.kind === 'manual' ? `V${preview.entry.n}` : 'an automatic version'}</Chip>
                ) : (
                  <Chip tone={saveState === 'saving' ? 'info' : 'success'} icon={<Icon of={saveState === 'saving' ? LoaderCircle : Check} size={14} />} title={pres?.folder}>
                    {latest === null ? (saveState === 'saving' ? 'Saving…' : 'Saved') : `V${latest}${deck !== versionDeck ? ' · edited' : ''}`}
                  </Chip>
                )}
              </button>
              {justSaved && <SavedVersion key={justSaved.file} n={justSaved.n} file={justSaved.file} onClose={() => setJustSaved(null)} />}
            </span>
          )}
          <Button variant="primary" size={32} icon={<IconPlay />} tooltip="Present from this slide" shortcut={keyOf('presentCurrent')} onClick={() => present(index)}>
            Present
          </Button>
        </div>
      </div>

      <header className="toolbar">
        <IconButton size={32} label="Open" shortcut={keyOf('open')} icon={<IconOpen />} onClick={actions.open} />
        <span className="sep" />
        <div className="split">
          <Button size={32} icon={<IconSlide />} tooltip="New slide" shortcut={keyOf('addSlide')} onClick={() => insertSlide()}>
            New slide
          </Button>
          <Button
            size={32}
            className="split-arrow"
            tooltip="Choose a slide layout"
            aria-label="Choose a slide layout"
            icon={<IconChevron />}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              // The tooltip wraps each button, so the pair's own box is found by its class.
              const r = (e.currentTarget.closest('.split') ?? e.currentTarget).getBoundingClientRect()
              setMenu({ x: r.left, y: r.bottom + 2, kind: 'layouts' })
            }}
          />
        </div>
        <span className="sep" />
        <Button size={32} icon={<IconText />} tooltip="Add a text box" onClick={() => insert('text')}>
          Text
        </Button>
        <Button size={32} icon={<IconEquation />} tooltip="Add a LaTeX equation" onClick={() => insert('latex')}>
          Equation
        </Button>
        <Button size={32} icon={<IconImage />} tooltip="Add an image from your computer" onClick={actions.addImage}>
          Image
        </Button>
        <Button size={32} icon={<IconVideo />} tooltip="Add a video (mp4 or webm)" onClick={actions.addVideo}>
          Video
        </Button>
        <Button
          size={32}
          icon={<IconShape />}
          selected={tool?.kind === 'shape' ? true : undefined}
          tooltip="Draw a shape"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            setMenu({ x: r.left, y: r.bottom + 2, kind: 'shapes' })
          }}
        >
          Shape
          <IconChevron />
        </Button>
        <IconButton size={32} label="Draw a line" icon={<IconLine />} selected={tool?.kind === 'line' && !tool.arrow} onClick={actions.addLine} />
        <IconButton size={32} label="Draw an arrow" icon={<IconArrow />} selected={tool?.kind === 'line' && tool.arrow} onClick={actions.addArrow} />
        <span className="sep" />
        <IconButton size={32} label={undoLabel(hist) ? `Undo: ${undoLabel(hist)}` : 'Undo'} shortcut={keyOf('undo')} icon={<IconUndo />} disabled={hist.past.length === 0} onClick={doUndo} />
        <IconButton size={32} label={redoLabel(hist) ? `Redo: ${redoLabel(hist)}` : 'Redo'} shortcut={keyOf('redo')} icon={<IconRedo />} disabled={hist.future.length === 0} onClick={doRedo} />
        <span className="sep" />
        <Button
          size={32}
          icon={<Icon of={Palette} />}
          tooltip="The theme: colors and fonts, in the panel on the right"
          onClick={() => {
            commitActiveEditor()
            setEditingId(null)
            setCroppingId(null)
            setEnteredGroupId(null)
            setSelectedId(null)
            setDockOpen(true)
            setDockTab('properties')
            setDockDot(false)
            setShowPage((p) => ({ tab: 'theme', token: p.token + 1 }))
          }}
        >
          Design
        </Button>
        <Button
          size={32}
          icon={<IconArrange />}
          tooltip="Align, distribute and group"
          disabled={selectedItems.length === 0}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            setMenu({ x: r.left, y: r.bottom + 2, kind: 'arrange' })
          }}
        >
          Arrange
          <IconChevron />
        </Button>
      </header>

      <UpdateBanner status={update} onDismiss={() => setUpdate({ state: 'idle' })} />
      {preview && (
        <Banner
          actions={
            <>
              <Button disabled={!!pres?.readOnly} onClick={() => restoreVersion(preview.entry)}>
                Restore this version
              </Button>
              <Button onClick={() => saveVersionAsNew(preview.entry.file)}>Save as new presentation…</Button>
              <Button variant="primary" onClick={backToCurrent}>
                Back to current
              </Button>
            </>
          }
        >
          Viewing {versionName(preview.entry)}, read-only.
        </Banner>
      )}
      {saveState === 'outside' && (
        <Banner
          tone="warning"
          actions={
            <>
              <Button onClick={() => resolveOutside('theirs')}>Load their version</Button>
              <Button onClick={() => resolveOutside('mine')}>Keep mine</Button>
            </>
          }
        >
          This presentation was changed outside SciStage.
        </Banner>
      )}
      {pres?.readOnly && (
        <Banner tone="warning" actions={<Button onClick={() => saveCopy('library')}>Save a copy to Documents\SciStage</Button>}>
          This presentation is read-only here.
        </Banner>
      )}

      {missing.length > 0 && missingBar && !preview && (
        <Banner tone="warning" actions={<><Button onClick={showMissing}>Show</Button><Button onClick={() => setMissingBar(false)}>Dismiss</Button></>}>
          {missing.length === 1 ? '1 media file is missing.' : `${missing.length} media files are missing.`} Use Relink… on each one to find it again.
        </Banner>
      )}

      <div className="workspace">
        <aside className="left-panel">
          <div className="left-head" role="tablist" aria-label="Left panel">
            <button type="button" role="tab" aria-selected={leftTab === 'slides'} onClick={() => pickLeftTab('slides')}>
              Slides
            </button>
            <button type="button" role="tab" aria-selected={leftTab === 'objects'} onClick={() => pickLeftTab('objects')}>
              Objects
            </button>
          </div>
          {leftTab === 'objects' ? (
            <ObjectsList
              items={slide.components}
              badgeOf={(id) => badgeOf(realSlide, id)}
              selectedIds={selectedIds}
              enteredGroupId={entered}
              disabled={preview !== null}
              kindOf={kindOf}
              onSelect={(ids, groupId) => {
                if (editingId !== null) commitText()
                setCroppingId(null)
                setEnteredGroupId(groupId)
                setSelectedIds(ids)
              }}
              onRename={(id, name, groupId) => execute('objects.update', { slideId: slide.id, ...(groupId ? { groupId } : {}), ids: [id], patch: [{ path: 'name', value: name === '' ? undefined : name }] }, { label: 'Rename' })}
              onFlag={(flag, id, on, groupId) => setFlag(flag, [id], on, groupId)}
              onReorder={(id, toIndex, groupId) => execute('objects.reorder', { slideId: slide.id, ...(groupId ? { groupId } : {}), ids: [id], toIndex })}
              onDelete={deleteSelected}
              onLeave={() => (document.activeElement as HTMLElement | null)?.blur()}
            />
          ) : (
          <div className="slides" role="listbox" aria-label="Slides">
          {deck.slides.map((s, i) => {
            const sec = sectionAt(deck, i)
            const isFolded = sec !== null && folded.has(deck.slides[sec.start]!.id)
            const head = s.section !== undefined && sec && (
              <button
                key={`section-${s.id}`}
                type="button"
                className={'section-head' + (isFolded ? ' folded' : '')}
                aria-expanded={!isFolded}
                title={isFolded ? 'Show the slides of this section' : 'Fold this section'}
                onClick={() => setFolded((f) => { const n = new Set(f); if (n.has(s.id)) n.delete(s.id); else n.add(s.id); return n })}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setMenu({ x: e.clientX, y: e.clientY, kind: 'slide', slide: i })
                }}
              >
                <ChevronDown size={14} aria-hidden />
                <span className="section-name">{sectionLabel(s.section)}</span>
                <span className="section-count">{sec.count}</span>
              </button>
            )
            if (isFolded) return head || null
            return [head, (
            <Thumbnail
              key={s.id}
              number={i + 1}
              selected={i === index}
              className={'thumb' + (i === index ? ' active' : '')}
              onClick={() => goToSlide(i)}
              onContextMenu={(e) => {
                e.preventDefault()
                goToSlide(i)
                setMenu({ x: e.clientX, y: e.clientY, kind: 'slide', slide: i })
              }}
            >
              <Stage deck={deck} slide={s} number={i + 1} step={null} />
            </Thumbnail>
            )]
          })}
          </div>
          )}
        </aside>

        <main
          className={'canvas' + (dropping ? ' drop-target' : '')}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes('Files')) return
            e.preventDefault()
            e.dataTransfer.dropEffect = 'copy'
            setDropping(true)
          }}
          onDragLeave={() => setDropping(false)}
          onDrop={(e) => {
            setDropping(false)
            const files = [...e.dataTransfer.files]
            if (files.length === 0) return
            e.preventDefault()
            void insertFrom(window.scistage.importDropped(files))
          }}
        >
          {/* The text format row shows only while a text box is open. It floats in room that is always kept
              above the slide, so the slide never jumps when it comes and goes (a jump on the first click
              of a double-click used to make the second click miss the box). */}
          {editingId !== null && (
            <div className="toolbar format-row" role="toolbar" aria-label="Text format">
              <FormatBar comps={selectedItems} slides={deck.slides.map((x) => x.id)} onChange={(changed, key) => changeItems(changed, key)} />
            </div>
          )}
          <div className={'canvas-stage' + (shownOpen || trigView?.kind === 'open' || closedInDrawer ? ' at-trigger' : editStep > 0 ? ' at-click' : '')}>
            {held ? (
              <Stage key={`held:${editStep}:${heldRev.current.n}`} deck={deck} slide={realSlide} number={index + 1} step={editStep}
                fromStep={editStep - 1}
                moment={held}
                stillVideos
                record={recordAt !== null && openItem ? { id: openItem.target, onChange: recordChange } : undefined}
                // While the playhead holds a moment the slide is a picture of that moment: it says so, and how to get back.
                mode={{
                  kind: 'held',
                  lead: recordAt !== null && openItem ? (
                    <>
                      <i className="rec-dot" aria-hidden="true" />
                      <span data-testid="recording">Recording into {clipTitle(openItem, deck)}</span>
                    </>
                  ) : undefined,
                  name: `Click ${editStep} at ${(Math.round(held.ms) / 1000).toFixed(2)} s`,
                  says: recordAt !== null && openItem ? 'drag the dashed frame to write a key here' : 'a picture of this moment · can’t be edited',
                  backLabel: `Back to the end of click ${editStep}`,
                  backTip: 'Show the end of the click again, where objects can be edited',
                  back: () => setMoment(null)
                }}
              />
            ) : playingNow ? (
              <Stage key={playingNow.token} deck={deck} slide={realSlide} number={index + 1} step={playingNow.click} fromStep={playingNow.click - 1} stillVideos />
            ) : (
              <Stage deck={deck} slide={slide} home={realSlide} number={index + 1} step={null} editing={editing} mode={editModeNow()} />
            )}
            {hiddenHere.length > 0 && !preview && !held && (
              <div className="hidden-chip" role="status">
                {hiddenHere.length} hidden
                <button type="button" onClick={showAll} title="Hidden objects still show in the slide show and in exports">
                  Show all
                </button>
              </div>
            )}
          </div>
          <StepStrip
            slide={realSlide}
            step={editStep}
            disabled={preview !== null}
            hideGhosts={hideGhosts}
            onPick={pickClick}
            // The Opens chip shows once the slide has something that plays as it opens, or while one is being made.
            opens={openTrigger(realSlide) || trigView?.kind === 'open' ? { selected: trigView?.kind === 'open', count: openTrigger(realSlide)?.items.length ?? 0, loop: openTrigger(realSlide)?.loop ?? false } : undefined}
            onPickOpens={pickOpens}
            play={
              trigView?.kind === 'open'
                ? { label: 'Play “when the slide opens”', disabled: !openTrigger(realSlide)?.items.length, onPlay: () => { const t = openTrigger(realSlide); if (t) playTriggerNow(t.id) } }
                : shownOpen ?? closedTrigger
                  ? { label: 'Play “when clicked”', disabled: (shownOpen ?? closedTrigger)!.items.length === 0, onPlay: () => playTriggerNow((shownOpen ?? closedTrigger)!.id) }
                  : undefined
            }
            onAdd={() => {
              const r = execute('beats.insert', { slideId: realSlide.id })
              if (r.ok) pickClick(r.result.click)
            }}
            onPlay={playClickNow}
            onToggleGhosts={() => setHideGhosts((v) => !v)}
            timeline={timelineOpen}
            onTimeline={toggleTimeline}
            onHover={setHoverClick}
            onMenu={(click, at) => setMenu({ x: at.x, y: at.y, kind: 'click', click })}
          />
          {timelineOpen && (
            <Timeline
              deck={deck}
              slide={realSlide}
              click={editStep}
              trigger={
                drawerView
                  ? {
                      title: drawerView.kind === 'open' ? 'When the slide opens' : `When ${triggerName(drawerView.objectId)} is clicked`,
                      items: drawerItems,
                      loops: drawerTrigger && isOpen(drawerTrigger) && drawerTrigger.loop !== false ? (drawerTrigger.loop === true ? 'loops forever' : `loops ${drawerTrigger.loop}×`) : null,
                      ends: drawerEnds,
                      onPlay: () => drawerTrigger && playTriggerNow(drawerTrigger.id)
                    }
                  : null
              }
              disabled={preview !== null}
              selectedIds={selectedIds}
              onSelect={(ids) => propsCtx.select(ids)}
              kindOf={kindOf}
              moment={held}
              onMoment={(m) => {
                if (m?.run && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                  setStatus({ kind: 'info', text: 'Animations are turned off in the system settings, so the preview has nothing to play. The slide show still plays them.' })
                  return
                }
                if (m && editingId !== null) commitText()
                if (m) setPlayingClick(null)
                setMoment(m)
              }}
              onChange={(changes, label) => {
                // One gesture, one undo step: the same key joins the changes.
                const key = `timeline:${Date.now()}`
                for (const c of changes) {
                  const r = drawerTrigger ? execute('triggers.updateItem', { slideId: realSlide.id, trigger: drawerTrigger.id, itemId: c.itemId, patch: c.patch }, { key, label }) : execute('motion.update', { slideId: realSlide.id, itemId: c.itemId, patch: c.patch }, { key, label })
                  if (!r.ok) break
                }
              }}
              onStagger={(itemIds, gap, order) => execute('motion.stagger', { slideId: realSlide.id, itemIds, gap, order }, { label: 'Stagger animations' })}
              openId={openItem?.id ?? null}
              onOpen={setOpenClip}
              onClipEdit={clipEdits}
              onSeparate={(itemId) => execute('clips.separate', { slideId: realSlide.id, itemId }, { label: 'Make separate copy' })}
              curves={{
                save: (name, bezier) => {
                  const r = execute('eases.save', { name, bezier }, { label: 'Save curve' })
                  return r.ok ? r.result.easeId : null
                },
                rename: (easeId, name) => execute('eases.rename', { easeId, name }).ok,
                remove: (easeId) => void execute('eases.remove', { easeId }),
                uses: (easeId) => usesOfEase(deck, easeId)
              }}
              onClose={toggleTimeline}
            />
          )}
          {ownClip && (
            <Dialog
              title={`Make your own version of ${clipDef(drawerItems.find((i) => i.id === ownClip.itemId)?.clip ?? '', deck)?.name ?? 'this animation'}?`}
              onClose={() => setOwnClip(null)}
              actions={
                <>
                  <Button onClick={() => setOwnClip(null)}>Cancel</Button>
                  <Button
                    variant="primary"
                    onClick={() => {
                      const { itemId, edits, label } = ownClip
                      setOwnClip(null)
                      // The copy and the change that asked for it are one undo step.
                      const key = `clip:${Date.now()}`
                      const made = execute('clips.separate', { slideId: realSlide.id, itemId }, { key, label })
                      if (made.ok) editClip(made.result.clipId, edits, label, key)
                    }}
                  >
                    Make my own
                  </Button>
                </>
              }
            >
              <p>It is saved in this presentation, and this animation plays it from now on. The built-in one stays as it is for every other animation.</p>
            </Dialog>
          )}
          <NotesPane
            value={slide.notes}
            onChange={(notes) => execute('slides.set', { slideId: slide.id, notes }, { key: `${slide.id}:notes`, label: 'Edit notes' })}
          />
        </main>

        {dockOpen && (
          <Dock
            tab={dockTab}
            width={dockWidth}
            onWidth={setDockWidth}
            propertiesDot={dockDot}
            onClose={() => setDockOpen(false)}
            onTab={(t) => {
              setDockTab(t)
              if (t === 'properties') setDockDot(false)
            }}
          >
            {dockTab === 'versions' ? (
              <VersionsPanel
                tick={`${saveState}:${latest}:${preview?.entry.file ?? ''}`}
                readOnly={!!pres?.readOnly}
                previewing={preview?.entry.file ?? null}
                onPreview={previewVersion}
                onRestore={restoreVersion}
                onSaveAsNew={saveVersionAsNew}
                onBack={backToCurrent}
              />
            ) : (
              <Properties ctx={propsCtx} show={showPage} locked={preview ? { reason: `Viewing ${preview.entry.kind === 'manual' ? `V${preview.entry.n}` : 'an automatic version'}. Restore it to edit.` } : null} />
            )}
          </Dock>
        )}
      </div>

      <footer className="status">
        {scopePath.length === 0 ? (
          <span>
            Slide {index + 1} of {deck.slides.length}
          </span>
        ) : (
          // Inside a group: where you are, and a way back up to any level.
          <nav className="breadcrumb" aria-label="Where you are editing">
            <button type="button" onClick={() => leaveTo(null)}>
              Slide {index + 1}
            </button>
            {scopePath.map((g, i) => (
              <span key={g.id} className="crumb">
                <span className="crumb-sep" aria-hidden="true">
                  ›
                </span>
                {i === scopePath.length - 1 ? (
                  <span aria-current="location">{groupLabel(g)}</span>
                ) : (
                  <button type="button" onClick={() => leaveTo(g.id)}>
                    {groupLabel(g)}
                  </button>
                )}
              </span>
            ))}
          </nav>
        )}
        <span className={status?.kind ?? ''}>{status?.text ?? ''}</span>
        <span className="spacer" />
        <span>v{version}</span>
      </footer>

      {toast && (
        <Toasts>
          <Toast>{toast}</Toast>
        </Toasts>
      )}
      {dialogs}
      {sheets}
      {aiDialogs}
      {importDialog}

      {miniOn && !wheel && selectedItems.length > 0 && !stageBusy && editingId === null && croppingId === null && tool === null && !preview && (
        <MiniToolbar
          ctx={propsCtx}
          onMore={(x, y) => setMenu({ x, y, kind: 'object' })}
          onAlignMenu={(x, y) => setMenu({ x, y, kind: 'arrange' })}
          onShowMedia={() => {
            setDockOpen(true)
            setDockTab('properties')
            setDockDot(false)
            setShowPage((p) => ({ tab: 'media', token: p.token + 1 }))
          }}
        />
      )}
      {holdRing && !wheel && (
        <svg className="hold-ring" style={{ left: holdRing.x, top: holdRing.y, ['--hold-ms' as string]: `${WHEEL_HOLD_MS - WHEEL_HOLD_RING_MS}ms` }} viewBox="0 0 36 36" width="36" height="36" aria-hidden="true">
          <circle className="under" cx="18" cy="18" r="14" pathLength="100" />
          <circle cx="18" cy="18" r="14" pathLength="100" />
        </svg>
      )}
      {wheel && <QuickWheel key={`${wheel.x},${wheel.y}`} x={wheel.x} y={wheel.y} held={wheel.held} slots={wheelSlots} colors={wheelColors} onUsed={wheelUsed} onClose={closeWheel} />}
      {skinOpen && (
        <SkinDialog
          deck={deck}
          slide={index}
          onSave={(custom) => {
            execute('deck.set', { controls: { style: 'custom', custom } }, { label: 'Change controls' })
            setSkinOpen(false)
          }}
          onClose={() => setSkinOpen(false)}
        />
      )}
      {sectionAsk && (
        <NameDialog
          title={sectionAsk.rename ? 'Rename section' : 'Start a section here'}
          label="Section name"
          initial={sectionAsk.initial}
          action={sectionAsk.rename ? 'Rename' : 'Start section'}
          placeholder="e.g. Background"
          onSubmit={(name) => {
            setSection(sectionAsk.slide, name)
            setSectionAsk(null)
          }}
          onClose={() => setSectionAsk(null)}
        />
      )}
      {menu?.kind === 'layouts' && <LayoutPopover x={menu.x} y={menu.y} title="New slide" onPick={insertSlide} onClose={closeMenu} />}
      {menu && menu.kind !== 'layouts' && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={
            menu.kind === 'slide'
              ? slideMenu(menu.slide)
              : menu.kind === 'click'
                ? clickMenu(menu.click)
              : menu.kind === 'arrange'
                  ? arrangeMenu
                  : menu.kind === 'shapes'
                    ? shapesMenu
                    : objectMenu(menu.kind === 'object' && selectedItems.length > 0)
          }
          quick={menu.kind === 'object' || menu.kind === 'canvas' ? quickRow(menu.kind === 'object' && selectedItems.length > 0) : undefined}
          footer={(menu.kind === 'object' || menu.kind === 'canvas') && wheelUses() < 3 ? 'Tip: hold the right mouse button for the quick wheel' : undefined}
          onClose={closeMenu}
        />
      )}
    </div>
    </ReportMissingContext.Provider>
    </MissingMediaContext.Provider>
    </ThemeContext.Provider>
  )
}

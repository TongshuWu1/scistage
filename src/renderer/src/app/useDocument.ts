import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { type ClipUse, type Component } from '@core/schema'
import { beatLength, changedBy, changedPaths, clickCount, isVisibleAt, appearsOn, objectAt, viewAt } from '@core/motion'
import { STUDIO_IN_EDITOR } from '../features'
import { commit, dropLastStep } from '@core/history'
import { intoGroup, outOfGroup } from '@core/geometry'
import { runCommand, runCommandAt, runCommandInTrigger, type CommandId, type CommandOutcome, type ParamsOf, type ResultOf } from '@core/commands'
import { groupPath, scopeItems } from '@core/edit'
import type { TriggerView } from '../properties/types'
import { clickTrigger, dropEmptyClickTriggers, openTrigger, triggerEnds, viewWithTrigger } from '@core/triggers'
import { clipKind } from '@core/clips'
import { useAi } from '../ai/Ai'
import { gestureChange } from '../gesture'
import { EVERY_CLICK_KEY } from './shared'
import type { AppState } from './useAppState'

/** The presentation as it is edited: the slide and click shown, triggers, ghosts, the AI connection, and execute(), the one way the deck changes. */
export function useDocument(c: AppState) {
  const {
    croppingId, edit, editingId, enteredGroupId, hist, live, moment, playingClick, pres, presenting, preview, previewRef, selectedIds,
    setEnteredGroupId, setHist, setMoment, setPlayingClick, setSelectedIds, setSlideIndex, setStatus, setToast, setTrig, setUpdate,
    setVersion, slideIndex, stageBusy, timelineOpen, trig, trigRun, view
  } = c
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
  /** An object before and after one of the click's animations in the drawer: a change moves only its own set (as clickEnds). */
  const drawerClickEnds = (item: ClipUse): { from: Component | null; to: Component | null } => {
    const from = objectAt(realSlide, item.target, editStep - 1)
    return { from, to: (from && changedBy(from, item)) ?? objectAt(realSlide, item.target, editStep) }
  }
  /** An object before and after one of the drawer's animations. */
  const drawerEnds = (item: ClipUse): { from: Component | null; to: Component | null } => (drawerView ? triggerEnds(realSlide, editStep, item) : drawerClickEnds(item))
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
    // Autosave's flush is set up after this hook (useAutosave), so it is reached through the live ref, like paste and changeItems.
    flush: () => live.current.flush(),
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
  const execute = useCallback(<K extends CommandId>(id: K, params: ParamsOf<K>, opts: { source?: 'user' | 'ai' | 'script'; label?: string; key?: string | null; stored?: boolean } = {}): CommandOutcome<ResultOf<K>> => {
    // A version that is only being looked at cannot be changed.
    const viewing = previewRef.current
    const r: CommandOutcome<ResultOf<K>> = viewing ? { ok: false, error: `Viewing ${viewing.entry.kind === 'manual' ? `V${viewing.entry.n}` : 'an automatic version'}. Restore it to edit.` } : ((opts.stored ? runCommand(histRef.current.present, id, params) : editAt.current.triggerId ? runCommandInTrigger(histRef.current.present, { ...editAt.current, triggerId: editAt.current.triggerId }, id, params) : runCommandAt(histRef.current.present, editAt.current, id, params)) as CommandOutcome<ResultOf<K>>)
    if (!r.ok) {
      setStatus({ kind: viewing ? 'info' : 'error', text: r.error, ...(viewing ? { lasting: true } : {}) })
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
      if (s.state === 'checking') setStatus({ kind: 'info', text: 'Checking for updates…', lasting: true })
      else if (s.state === 'none') setStatus({ kind: 'info', text: 'SciStage is up to date.' })
    })
  }, [])

  useEffect(() => {
    window.scistage.setState({ editing: view === 'editor', title: deck.title })
  }, [view, deck.title])

  return {
    deck, histRef, index, realSlide, editStep, trigView, shownOpen, slide, editAt, previewKey, oneSelected, ownTrigger, keepTriggerOf,
    closedTrigger, closedInDrawer, drawerView, drawerTrigger, drawerItems, drawerEnds, triggerGhostIds, peekIds, ghostIds, playingNow,
    playLength, playToken, heldRev, held, scopePath, entered, toSlide, toScope, items, selectedItems, selected, aiDialog, setAiDialog, ai,
    execute, scope, changeItems
  }
}

export type DocCtx = AppState & ReturnType<typeof useDocument>

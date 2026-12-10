import { useCallback, useEffect, useRef } from 'react'
import { type Component, type Deck } from '@core/schema'
import { type PresInfo } from '@core/library'
import { type Position } from '@core/steps'
import { changeLanes, itemLength, objectAt } from '@core/motion'
import { clipMoment, lanesOf, recordedValue, timesOf, whenForNewLane, withLaneWhen } from '@core/timeline'
import { STUDIO_IN_EDITOR } from '../features'
import { type ClipEdit } from '../components/Timeline'
import { clipDef, type ClipTrack } from '@core/clips'
import { customClip } from '@core/clipEdit'
import { scopeItems } from '@core/edit'
import type { MenuAction, PresentBroadcast } from '../env'
import { type Box } from '../components/Stage'
import { activeEditor, commitActiveEditor } from '../components/RichEditor'
import { matchShortcut } from '@core/shortcuts'
import { isTextField, keysActOnObjects, keysReachSelection, MINI_KEY, showFullscreen, TIMELINE_KEY } from './shared'

import type { EditCtx } from './useEditActions'

/** Shortcuts that delete, duplicate, group or move the selected objects. */
/**
 * What still works from the keyboard and the menu bar while the Animation Studio is open (spec A4c): nothing that
 * acts on slides or objects, which the Studio does not show. Its own keys (Esc, Space, the timeline's) are its own.
 */
const STUDIO_ACTIONS = new Set(['new', 'open', 'home', 'saveCopy', 'saveVersion', 'versions', 'toggleProperties', 'exportHtml', 'exportPdf', 'exportPng', 'undo', 'redo', 'present', 'presentCurrent', 'shortcuts', 'about', 'importHtml', 'aiConnect', 'aiActivity', 'miniToolbarOn', 'miniToolbarOff'])
const ON_OBJECTS = new Set(['delete', 'cut', 'duplicate', 'group', 'ungroup', 'nudgeLeft', 'nudgeRight', 'nudgeUp', 'nudgeDown', 'nudgeLeft1', 'nudgeRight1', 'nudgeUp1', 'nudgeDown1'])

/** What the long-lived listeners (keyboard, menus, paste, autosave) read through the `live` ref: the latest values of each draw. */
export interface LiveNow {
  savedItems: Component[]
  openShortcuts: () => void
  pasteFromEvent: (files: File[]) => Promise<void>
  toggleLock: () => void
  owner: number | null
  view: 'home' | 'editor'
  pres: PresInfo | null
  editingId: string | null
  entered: string | null
  slideId: string
  presenting: Position | null
  showRole: PresentBroadcast['role'] | null
  timelineOpen: boolean
  editStep: number
  toggleTimeline: () => void
  items: Component[]
  deck: Deck
  selected: Component | null
  selectedItems: Component[]
  nudge: (dx: number, dy: number) => void
  toggleText: (key: 'bold' | 'italic') => void
  stopPresenting: () => void
  goToSlide: (i: number) => void
  index: number
  startEdit: (id: string, seed?: string) => void
  changeItems: (changed: Component[], key?: string | null) => void
  paste: () => void
  escape: () => void
  /** Autosave: write now (Claude's duplicate_presentation writes the original first). */
  flush: () => Promise<boolean>
  /** The Animation Studio is open: only the keys and menu items of STUDIO_ACTIONS reach the window's handler. */
  studio: boolean
}

/** Menus and keyboard: the action table the main process menu calls, timeline clip edits, Esc, and the live ref the listeners read. */
export function useMenus(c: EditCtx) {
  const {
    alignSelected, changeItems, commitText, copySelected, deck, deleteSelected, distributeSelected, doRedo, doUndo, dockOpen, dockTab,
    drawerEnds, drawerItems, editStep, editingId, entered, execute, exportHtml, exportPrint, flush, goHome, goToSlide, groupSelected, held,
    hist, histRef, importHtml, index, insert, insertFrom, insertSlide, items, live, newPresentation, nudge, open, openClip, paste, duplicateSelected, pasteAny,
    pasteFromEvent, pickTool, pres, present, presenting, preview, realSlide, reorder, saveCopy, saveVersion, scopePath, selectAll, selected,
    selectedIds, selectedItems, setAiDialog, setCroppingId, setDockDot, setDockOpen, setDockTab, setEdit, setEnteredGroupId, setMenu,
    setMiniOn, setMoment, setOpenClip, setOwnClip, setSelectedId, setSelectedIds, setSheet, setStatus, setTimelineOpen, setTool, setTrig,
    show, shownOpen, slide, slideDelete, slideDuplicate, slideMove, startEdit, stopPresenting, timelineOpen, toSlide, toggleLock,
    studio, toggleText, toggleVersions, tool, trigView, ungroupSelected, view
  } = c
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
      deleteSelected({ quiet: true })
    }),
    copy: textOr('copy', () => copySelected()),
    paste: textOr('paste', () => void pasteAny()),
    selectAll: textOr('selectAll', selectAll),
    duplicate: duplicateSelected,
    delete: textOr('delete', () => deleteSelected()),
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
  const liveNow = { savedItems: scopeItems(realSlide, entered), openShortcuts: () => setSheet('shortcuts'), pasteFromEvent, toggleLock, owner: hist.owner, view, pres, editingId, entered, slideId: slide.id, presenting, showRole: show?.role ?? null, timelineOpen, editStep, toggleTimeline, items, deck, selected, selectedItems, nudge, toggleText, stopPresenting, goToSlide, index, startEdit, changeItems, paste, escape, flush, studio: studio !== null }
  live.current = liveNow

  useEffect(
    () =>
      window.scistage.onMenuAction((a) => {
        // On the Home screen only New and Open mean anything.
        if (live.current.studio && !STUDIO_ACTIONS.has(a)) return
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
      // Type-to-edit and Enter-to-edit only from the slide or the page, never from a focused control.
      const onSelection = keysReachSelection(document.activeElement)
      if (s.studio && (!sc || !STUDIO_ACTIONS.has(sc.id))) return

      const handled = ((): boolean => {
        if (!sc) {
          // Typing on a selected shape or text box starts writing its text, as in PowerPoint (W18.1): the letter is the
          // first letter of an empty box, or goes at the end of the words already there. Never lost.
          if (!typing && onSelection && (s.selected?.type === 'shape' || s.selected?.type === 'text') && !ctrl && !e.altKey && e.key.length === 1) return s.startEdit(s.selected.id, e.key), true
          return false
        }
        // Ctrl+V is left to the browser, which then sends a paste event: only that event carries files copied in Explorer. See onPaste.
        if (sc.id === 'paste') return false
        // Keys that delete, duplicate, group or move the selected objects act only from the slide, the page or the Objects list (audit J2).
        if (ON_OBJECTS.has(sc.id) && !keysActOnObjects(document.activeElement)) return false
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
            return onSelection && s.selected && s.selected.type !== 'group' ? (s.startEdit(s.selected.id), true) : false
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
      if (s.presenting || s.view !== 'editor' || s.studio || isTextField(document.activeElement)) return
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
      if (document.fullscreenElement) return
      // The app's own leaving at the end of a show: a show started meanwhile stays, and goes full screen now.
      if (showFullscreen.leaving) {
        showFullscreen.leaving = false
        if (live.current.showRole === 'audience') void document.documentElement.requestFullscreen?.().catch(() => undefined)
        return
      }
      if (live.current.showRole === 'audience') window.scistage.presentIntent({ type: 'exit' })
    }
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  const closeMenu = useCallback(() => setMenu(null), [])

  return {
    textOr, actions, TEXT_COMMANDS, actionsRef, leaveTo, editClip, clipEdits, openItem, openDef, recordAt, recordChange, toggleTimeline,
    escape, liveNow, closeMenu
  }
}

export type MenusCtx = EditCtx & ReturnType<typeof useMenus>

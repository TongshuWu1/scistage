import { useCallback, useEffect, useRef } from 'react'
import { STUDIO_IN_EDITOR } from '../features'
import { serializeDeck, type Component, type Deck, type Layout } from '@core/schema'
import { mediaPlaces, slideTitle, type SlideLayout } from '@core/layouts'
import { emptyClicksRemoved, findObject, itemLength, lostAnimations } from '@core/motion'
import { dropLastStep, foldLastStep, redo, redoLabel, undo, undoLabel } from '@core/history'
import { viewAfterStep } from '@core/undoView'
import { boundsOf, setBounds, turn } from '@core/geometry'
import type { AlignMode } from '@core/arrange'
import { Component as ComponentSchema } from '@core/schema'
import { cropFromBox, fitInsideSlide, uncroppedFrame } from '@core/assets'
import { themeRef } from '@core/theme'
import { slidesUsing, starterObject } from '@core/edit'
import type { ImportedAsset } from '../env'
import type { Intent } from '@core/present'
import { useCodeFrame, usePresentKeys } from '../components/Present'
import { type Drawn, type Tool } from '../components/Stage'
import { rowLabel } from '../properties/panels/animation'
import { kindOf } from '../properties/Properties'
import type { MediaActions, PropsCtx } from '../properties/types'
import { copiedMotion, isOpen, triggersOf } from '@core/triggers'
import type { AppClip } from './useAppState'
import { clipKind } from '@core/clips'
import { playTrigger } from '../motion/play'
import { captureVideoFrame, measureMedia } from '../mediaTools'
import { commitActiveEditor, type Committed } from '../components/RichEditor'
import { editedElement } from '../html/computed'
import { nudgeBaseOf } from '../html/HtmlEditing'
import { nudgeStyle } from '@core/html'
import { flowParentOf } from '../properties/panels/flow'
import { clearMark, isEmpty } from '@core/richtext'
import type { FileCtx } from './useFileActions'
import { showFullscreen, withText } from './shared'
import { removedUses, usesOf } from '@core/modules'
import { editDraft } from '../studio/draft'

/** Editing actions: slides, pictures and video, arrange, the Properties context, drawing, undo, the show, and clicks and triggers played as previews. */
export function useEditActions(c: FileCtx) {
  const {
    changeItems, clipboard, commitText, croppingId, deck, dockTab, editStep, editingId, entered, execute, focusToken, index, items, live,
    missing, preview, previewId, realSlide, scope, selected, selectedIds, selectedItems, setCroppingId, setDockDot, setEdit, setEditingId,
    setEditingSeed, setEnteredGroupId, setFocusToken, setHist, setMissing, setPlayingClick, setPreviewId, setSelectedId, setSelectedIds,
    setDrop, setShow, setSkinOpen, setSlideIndex, setStatus, setToast, setTool, setUndoNote, setTrig, show, slide, toScope, toSlide, trigRun, trigView, pres, shownOpen
  } = c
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

  /** A text box just made with the Text tool, and the deck right after it was made (W10.2). */
  const freshText = useRef<{ id: string; deck: Deck } | null>(null)
  /**
   * The text editor closed. A box made with the Text tool whose first edit ends empty goes away and leaves no undo
   * step; when its first edit has words, making it and the words are one step ("Add text"). Layout placeholders and
   * boxes emptied later stay.
   */
  const finishTextEdit = (id: string, r: Committed): void => {
    setEditingId(null)
    setEditingSeed('')
    const f = freshText.current
    freshText.current = null
    const fresh = f?.id === id && c.histRef.current.present === f.deck
    const comp = items.find((x) => x.id === id)
    if (!comp) return
    // Empty also when its one paragraph is an empty bullet (Bullets pressed, nothing typed).
    if (fresh && isEmpty(r.content)) {
      const h = c.histRef.current
      const back = dropLastStep(h, h.past.at(-1)!, (a, b) => a === b)
      if (back !== h) {
        c.histRef.current = back
        setHist(back)
        setSelectedId(null)
      }
      return
    }
    const next = withText(comp, r)
    if (JSON.stringify(next) === JSON.stringify(comp)) return
    changeItems([next])
    if (fresh) {
      const folded = foldLastStep(c.histRef.current)
      c.histRef.current = folded
      setHist(folded)
    }
  }

  const insert = (type: 'text' | 'latex'): void => {
    const s = starterObject(type)
    // A box made with the Text tool follows its text (W10.1); Claude's and the layouts' boxes keep their own setting.
    const made = s.type === 'text' ? { ...s, props: { ...s.props, autofit: 'grow' as const } } : s
    // An equation takes the slide's empty body part, as a picture does (W18 S3): its own size, centred in the part's
    // box, and the part goes in the same undo step. Only at the slide's top level; Claude's commands are unchanged.
    const place = type === 'latex' && !entered ? mediaPlaces(slide, [{ width: made.layout.w, height: made.layout.h }], deck.canvas)[0] : undefined
    const takes = place?.takes ?? null
    const label = type === 'text' ? 'Add text' : 'Add equation'
    const r = execute('objects.add', { slideId: slide.id, objects: [takes && place ? { ...made, layout: place.box } : made], ...(takes ? { avoidOverlap: false } : {}) }, { label })
    if (!r.ok) return
    if (takes && execute('objects.delete', { slideId: slide.id, ids: [takes] }, { label }).ok) {
      const folded = foldLastStep(c.histRef.current)
      c.histRef.current = folded
      setHist(folded)
    }
    if (type === 'text') freshText.current = { id: r.result.ids[0]!, deck: c.histRef.current.present }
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
    const slideNow = d.slides.find((s) => s.id === slideId)!
    // W18.3: each file takes the next empty body part (fitted inside its box, which then goes), else under the title.
    const places = mediaPlaces(slideNow, sizes, d.canvas)
    // Several files of the same shape would land exactly on each other, so each steps a little further.
    const boxes: Layout[] = []
    for (const { box, takes } of places) {
      while (!takes && boxes.some((b) => b.x === box.x && b.y === box.y)) {
        box.x += 40
        box.y += 40
      }
      boxes.push(box)
    }
    const taken = places.flatMap((p) => (p.takes ? [p.takes] : []))
    const label = assets.length === 1 ? `Add ${assets[0]!.kind === 'image' ? 'picture' : 'video'}` : 'Add media'
    const r = execute('objects.add', { slideId, objects: assets.map((a, i) => ({ type: a.kind, layout: boxes[i]!, props: { src: a.src } })), ...(taken.length > 0 ? { avoidOverlap: false } : {}) }, { label })
    if (!r.ok) return
    // The empty parts the media took go in the same undo step.
    if (taken.length > 0 && execute('objects.delete', { slideId, ids: taken }, { label }).ok) {
      const folded = foldLastStep(c.histRef.current)
      c.histRef.current = folded
      setHist(folded)
    }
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
    execute('objects.replace', { ...scope, objects: [{ ...selected, layout, props: { ...selected.props, crop: { l: 0, t: 0, r: 0, b: 0 } } }] }, { label: 'Reset crop' })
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
    // Named for what the hand did (audit C1).
    if (!same) execute('objects.replace', { ...scope, objects: [{ ...c, layout, props: { ...c.props, crop } }] }, { label: 'Crop' })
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
  // The "Deleted X. Undo" note goes after about 6 s, and at once when the deck changes in any other way
  // (Ctrl+Z, a new edit): its Undo would then undo something else.
  useEffect(() => {
    if (!c.undoNote) return
    if (c.undoNote.deck !== deck) return setUndoNote(null)
    const t = setTimeout(() => setUndoNote(null), 6000)
    return () => clearTimeout(t)
  }, [c.undoNote, deck, setUndoNote])
  /** An object as the Objects list names it: its own name, else its kind and first words. */
  const nameOf = (c: Component): string => {
    const kind = kindOf(c).label
    const label = rowLabel(c, c.id, () => kind)
    if (c.name || label === kind) return label
    return `${kind} “${label.length > 28 ? label.slice(0, 27) + '…' : label}”`
  }
  /** Delete the selection. Every delete says what went and offers Undo (W1); Cut says nothing, since Paste brings it back. */
  const deleteSelected = (opts: { quiet?: boolean } = {}): void => {
    if (selectedItems.length === 0) return
    // Cut, or everything locked: the usual short message about locked objects.
    if (opts.quiet || selectedItems.every((c) => c.locked)) {
      if (unlocked().length === 0) return
    }
    const free = selectedItems.filter((c) => !c.locked)
    const kept = selectedItems.length - free.length
    const r = execute('objects.delete', { ...scope, ids: free.map((c) => c.id) })
    if (!r.ok) return
    setSelectedIds(selectedIds.filter((id) => !free.some((c) => c.id === id)))
    // One note says both what went and what stayed (the two used to race for the same place).
    const keptText = kept === 0 ? '' : kept === 1 ? ' 1 locked object was kept.' : ` ${kept} locked objects were kept.`
    // Audit Q2 on PR 102: a module use that went with them is named too ("Deleted Card: boat and its Focus.").
    const uses = removedUses(deck, r.deck).filter((u) => u.slideId === realSlide.id).map((u) => u.name)
    const own = free.length === 1 ? 'its' : 'their'
    const usesText = uses.length === 0 ? '' : uses.length <= 2 ? ` and ${own} ${uses.join(' and ')}` : ` and ${own} ${uses.length} animation modules`
    if (!opts.quiet) setUndoNote({ text: `Deleted ${free.length === 1 ? nameOf(free[0]!) : `${free.length} objects`}${usesText}.${keptText}`, deck: r.deck })
  }
  /**
   * What a copy of these objects is, with their click animations (W12 A2). Objects of the slide itself are taken as
   * stored, not as the click shown draws them: their animations make the rest. Inside a group, objects have none.
   */
  const clipOf = (list: Component[]): AppClip => {
    if (entered || shownOpen) return { objects: toSlide(list), from: null, motion: [], left: null }
    const stored = list.map((c) => realSlide.components.find((k) => k.id === c.id) ?? c)
    const { items, left } = copiedMotion(realSlide, stored.map((c) => c.id))
    return { objects: stored, from: { doc: pres?.folder ?? '', slideId: realSlide.id }, motion: items, left }
  }
  const copySelected = (list: Component[] = selectedItems): void => {
    if (list.length === 0) return
    clipboard.current = clipOf(list)
    // Otherwise an older screenshot still on the Windows clipboard would win at the next paste.
    window.scistage.clearClipboard()
  }
  /** Add copies of objects given in slide coordinates. They get new ids and are shifted together; they keep their click animations. */
  const paste = (clip: AppClip = clipboard.current, label = 'Paste'): void => {
    if (clip.objects.length === 0) return
    const sameSlide = clip.from !== null && clip.from.doc === (pres?.folder ?? '') && clip.from.slideId === realSlide.id
    // Animations go only onto the slide's own objects, not into a group or an open trigger.
    const carried = clip.motion.length > 0 && !entered && !shownOpen
    // A copy that brings click animations goes onto the slide as stored (its animations make the rest), so it is placed
    // next to its original as saved; the copies that bring none appear on the click shown, as any new object does.
    const motion = carried ? { motion: { sameSlide, items: clip.motion }, ...(editStep > 0 ? { click: editStep } : {}) } : {}
    // A copy starts unlocked, like the copies PowerPoint makes.
    const r = execute('objects.add', { ...scope, objects: clip.objects.map((c) => ({ ...toScope(c), locked: false, hidden: false })), ...motion }, { label, stored: carried })
    if (!r.ok) return
    setSelectedIds(r.result.ids)
    const what = label === 'Paste' ? 'Pasted' : 'Duplicated'
    if (r.result.droppedMotion > 0 || clip.left === 'some') setStatus({ kind: 'info', text: `${what} without some of its animations.` })
    else if (clip.left === 'whenClicked') setStatus({ kind: 'info', text: `${what} without its when-clicked animations.` })
  }
  /** Ctrl+D and the mini toolbar: a copy on the same slide, the way a paste there makes one. */
  const duplicateSelected = (): void => paste(clipOf(selectedItems), 'Duplicate')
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
    if (!r.ok) return
    setSelectedId(r.result.id)
    sayLost('Grouping', r.deck)
  }
  /** W12: grouping and ungrouping say how many click animations went, since only Undo brings them back. */
  const sayLost = (what: string, after: typeof deck): void => {
    const now = after.slides.find((s) => s.id === realSlide.id)
    const n = now ? lostAnimations(realSlide, now) : 0
    if (n > 0) setStatus({ kind: 'info', text: `${what} removed ${n === 1 ? '1 animation' : `${n} animations`}. Undo brings ${n === 1 ? 'it' : 'them'} back.` })
  }
  const ungroupSelected = (): void => {
    if (!canUngroup) return
    const groups = selectedItems.filter((c) => c.type === 'group').map((c) => c.id)
    const r = execute('objects.ungroup', { slideId: slide.id, ids: groups })
    if (!r.ok) return
    setSelectedIds([...selectedIds.filter((id) => !groups.includes(id)), ...r.result.ids])
    sayLost('Ungrouping', r.deck)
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
    dropEmptied: (id) => {
      const h = c.histRef.current
      const c0 = items.find((x) => x.id === id)
      if (c0?.type !== 'latex' || c0.props.latex.trim() !== '') return
      const emptied = h.lastKey === `${id}:latex`
      if (!execute('objects.delete', { ...scope, ids: [id] }).ok) return
      if (emptied) {
        const folded = foldLastStep(c.histRef.current)
        c.histRef.current = folded
        setHist(folded)
      }
      setSelectedIds([])
    },
    // Declared further down; this runs only on a click, long after.
    playClick: (n) => playClickNow(n),
    trigger: trigView,
    setTrigger: (v) => (v?.kind === 'open' ? pickOpens() : setTrig(v ? { ...v, slideId: realSlide.id } : null)),
    playTrigger: (id) => playTriggerNow(id),
    kind: kindOf,
    update: (targets, patch, key, label) => {
      if (targets.length === 0) return
      const r = execute('objects.update', { ...scope, ids: targets.map((c) => c.id), patch }, label ? { key, label } : { key })
      // X1: back to "All at once", the empty clicks the list used are gone in the same step; say so.
      const now = r.ok && patch.some((p) => p.path === 'props.reveal') ? r.deck.slides.find((s) => s.id === realSlide.id) : undefined
      const n = now ? emptyClicksRemoved(realSlide, now) : 0
      if (n > 0) setStatus({ kind: 'info', text: `Removed ${n === 1 ? '1 empty click' : `${n} empty clicks`} the list used.` })
    },
    replace: (changed, key) => changeItems(changed, key),
    execute,
    act: {
      reorder,
      align: alignSelected,
      distribute: distributeSelected,
      group: groupSelected,
      ungroup: ungroupSelected,
      duplicate: duplicateSelected,
      remove: () => deleteSelected(),
      openNotes: () => document.querySelector<HTMLTextAreaElement>('.notes-pane textarea')?.focus(),
      // present is declared further down; this runs only on a click, long after.
      presentHere: () => present(index),
      editSkin: () => setSkinOpen(true)
    },
    media: mediaActions,
    pickImage: pickBackgroundImage,
    focusToken,
    // Spec A4b "Change objects…": the drop card again, as a draft of the use, until its Apply.
    editUse: (useId) => {
      const u = usesOf(realSlide).find((x) => x.id === useId)
      if (u) setDrop(editDraft(realSlide, u, selectedIds[0] ?? null))
    },
    ...(STUDIO_IN_EDITOR ? { studioUse: (useId: string) => c.studioOnUse.current?.(realSlide.id, useId) } : {})
  }

  /** Insert > Shape or Line: the next drag on the slide draws it. */
  const pickTool = (t: Tool): void => {
    setEditingId(null)
    setCroppingId(null)
    setTool(t)
    setStatus({ kind: 'info', text: t.kind === 'shape' ? 'Drag on the slide to draw the shape. Hold Shift for a square or circle. Esc cancels.' : 'Drag on the slide to draw the line. Hold Shift for 45° steps. Esc cancels.', lasting: true })
  }
  const draw = (d: Drawn): void => {
    setTool(null)
    setStatus(null)
    // The id here is only a stand-in so that the drawing can be checked and moved; the command gives the real one.
    const base = d.kind === 'shape' ? { id: 'new', type: 'shape', layout: d.box, props: { shape: d.shape, fill: themeRef('accent1'), color: themeRef('onAccent'), stroke: { color: themeRef('text'), width: 0 } } } : { id: 'new', type: 'line', props: { points: d.points, endCap: d.arrow ? 'arrow' : 'none', stroke: { color: themeRef('text') } } }
    const comp = toScope(ComponentSchema.parse(base))
    // A drawn box goes where it was drawn; a shape placed by a click moves off one already there (W10.3).
    const r = execute('objects.add', { ...scope, objects: [comp], avoidOverlap: d.kind === 'shape' && d.click === true }, { label: d.kind === 'shape' ? 'Draw shape' : d.arrow ? 'Draw arrow' : 'Draw line' })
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

  /**
   * The person's own Undo and Redo (W8): the editor follows the change. It goes to the slide that changed (unless the
   * current one did, or none), keeps the current slide by id otherwise, selects what changed or came back, and the
   * status bar says what was undone. Claude's undo and an undo inside an open text box do not come here.
   */
  // Many presses can arrive before React renders (a held Ctrl+Z sends one menu message per repeat; the closure here
  // is the last render's). So each press starts from histRef, which every change keeps current at once (as commands
  // do), and from the slide and group the previous press went to, kept in a ref that each render resets.
  const rendered = { slideId: realSlide.id, entered }
  const view = useRef({ rendered, latest: rendered })
  if (view.current.rendered.slideId !== rendered.slideId || view.current.rendered.entered !== rendered.entered) view.current = { rendered, latest: rendered }
  const historyStep = (back: boolean): void => {
    const from = view.current.latest
    const before = c.histRef.current
    const next = back ? undo(before) : redo(before)
    // Right after Restore there is nothing to undo; say so, and where the state before it went (audit I5).
    if (back && before.past.length === 0 && before.present === c.auto.current.restored) return void setStatus({ kind: 'info', text: 'Restore is not an undo step. The state before it is kept in Versions.' })
    if (next === before) return
    const label = back ? undoLabel(before) : redoLabel(before)
    c.histRef.current = next
    setHist(next)
    setEditingId(null)
    setCroppingId(null)
    const v = viewAfterStep(before.present, next.present, from.slideId, from.entered)
    view.current.latest = v ? { slideId: v.slideId, entered: v.groupId } : from
    if (v) {
      const i = next.present.slides.findIndex((s) => s.id === v.slideId)
      if (v.jump) {
        goToSlide(i)
        // The list shows the slide it went to.
        requestAnimationFrame(() => document.querySelector('.slides .thumb.active')?.scrollIntoView({ block: 'nearest' }))
      } else {
        setSlideIndex(i)
        if (v.groupId !== from.entered) setEnteredGroupId(v.groupId)
      }
      // In the Animation Studio nothing of the slide is selected (spec A4c).
      if (v.select && !c.studio) setSelectedIds(v.select)
    }
    // In the Studio, a step that the open module does not show names its slide (design, A4c PR 2): "Undid: Move Title, on slide 2".
    let where = ''
    if (c.studio) {
      const mod = (d: typeof before.present): string => JSON.stringify((d.moduleDefs ?? []).find((m) => m.id === c.studio!.module) ?? null)
      if (mod(before.present) === mod(next.present)) {
        const n = next.present.slides.findIndex((s) => before.present.slides.find((x) => x.id === s.id) !== s)
        if (n >= 0) where = `, on slide ${n + 1}`
      }
    }
    const text = `${back ? 'Undid' : 'Redid'}: ${label ?? 'the last change'}${where}`
    setStatus({ kind: 'info', text })
    setTimeout(() => setStatus((st) => (st?.text === text ? null : st)), 4000)
  }
  const doUndo = (): void => historyStep(true)
  const doRedo = (): void => historyStep(false)

  const slideDuplicate = (i: number): void => {
    const s = deck.slides[i]
    const r = s && execute('slides.duplicate', { slideId: s.id })
    if (r?.ok) goToSlide(r.result.index)
  }
  const slideDelete = (i: number): void => {
    const s = deck.slides[i]
    if (!s || deck.slides.length <= 1) return
    const r = execute('slides.delete', { slideId: s.id })
    if (!r.ok) return
    goToSlide(r.result.index)
    const title = slideTitle(s)
    setUndoNote({ text: `Deleted slide ${i + 1}${title ? ` “${title.length > 28 ? title.slice(0, 27) + '…' : title}”` : ''}.`, deck: r.deck })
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
        if (!s && document.fullscreenElement) {
          showFullscreen.leaving = true
          void document.exitFullscreen().catch(() => (showFullscreen.leaving = false))
        }
      }),
    []
  )
  // With one screen this window shows the slides itself, full screen. With two it becomes the presenter view.
  useEffect(() => {
    // While the last show is still leaving full screen, its end (useMenus) asks again for this one.
    if (show?.role === 'audience' && !document.fullscreenElement && !showFullscreen.leaving) void document.documentElement.requestFullscreen?.().catch(() => undefined)
  }, [show?.role])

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
  return {
    finishTextEdit, objectName: nameOf, goToSlide, insert, placeMedia, insertFrom, relink, showMissing, pickBackgroundImage, replaceMedia, resetCrop, resetSize, applyCrop,
    setPoster, mediaActions, setLayout, insertSlide, unlocked, setFlag, toggleLock, toggleHidden, hiddenHere, showAll, allLocked,
    deleteSelected, copySelected, paste, duplicateSelected, pasteAny, pasteFromEvent, reorder, nudge, toggleText, alignSelected, distributeSelected, canGroup,
    canUngroup, groupSelected, ungroupSelected, selectAll, selectionKey, propsCtx, pickTool, draw, startEdit, doUndo, doRedo,
    slideDuplicate, slideDelete, slideMove, present, sendIntent, stopPresenting, presentDigits, showCode, showTrigger, pickClick,
    triggerName, pickOpens, stopTrigger, playTriggerNow, playClickNow
  }
}

export type EditCtx = FileCtx & ReturnType<typeof useEditActions>

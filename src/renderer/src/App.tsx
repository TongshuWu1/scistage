import { useCallback, useEffect, useRef, useState } from 'react'
import { serializeDeck, type Component, type Deck } from '@core/schema'
import { blankDeck, sampleDeck, type SlideLayout } from '@core/sample'
import { next, prev, maxStep, type Position } from '@core/steps'
import { commit, initHistory, redo, undo, type History } from '@core/history'
import { cropFromBox, fitInsideSlide, uncroppedFrame } from '@core/assets'
import {
  addComponent,
  addMedia,
  addSlide,
  duplicateSlide,
  moveSlide,
  pasteComponent,
  removeComponent,
  removeSlide,
  reorderComponent,
  setLayout,
  updateComponent
} from '@core/edit'
import type { ImportedAsset, MenuAction, UpdateStatus } from './env'
import { Stage, type StageEditing } from './components/Stage'
import { DeckPanel, Inspector, type MediaActions } from './components/Inspector'
import { measureMedia } from './components/Media'
import { FormatBar } from './components/FormatBar'
import { ContextMenu, type MenuItem } from './components/ContextMenu'
import { UpdateBanner } from './components/UpdateBanner'
import { IconChevron, IconEquation, IconImage, IconOpen, IconPlay, IconRedo, IconSave, IconSlide, IconText, IconUndo, IconVideo } from './components/Icons'

type Status = { kind: 'info' | 'error'; text: string } | null

const isTextField = (el: Element | null): boolean =>
  el instanceof HTMLTextAreaElement ||
  (el instanceof HTMLInputElement && !['checkbox', 'color', 'button'].includes(el.type)) ||
  (el instanceof HTMLElement && el.isContentEditable)

export function App(): React.JSX.Element {
  const [hist, setHist] = useState<History>(() => initHistory(sampleDeck))
  const [saved, setSaved] = useState<Deck>(sampleDeck)
  const [slideIndex, setSlideIndex] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [focusToken, setFocusToken] = useState(0)
  const [croppingId, setCroppingId] = useState<string | null>(null)
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [dropping, setDropping] = useState(false)
  const [presenting, setPresenting] = useState<Position | null>(null)
  const [folder, setFolder] = useState<string | null>(null)
  const [status, setStatus] = useState<Status>(null)
  const [version, setVersion] = useState('')
  const [update, setUpdate] = useState<UpdateStatus>({ state: 'idle' })
  // The menu stores only what was clicked. Its items are built during render, so they
  // always act on the current selection and deck, never on a stale snapshot.
  const [menu, setMenu] = useState<{ x: number; y: number; kind: 'object' | 'canvas' | 'layouts' } | { x: number; y: number; kind: 'slide'; slide: number } | null>(null)
  const clipboard = useRef<Component | null>(null)

  const deck = hist.present
  const dirty = deck !== saved
  const index = Math.min(slideIndex, deck.slides.length - 1)
  const slide = deck.slides[index]!
  const selected = slide.components.find((c) => c.id === selectedId) ?? null

  /** Apply an edit. Edits sharing a key within a second (typing, nudging) merge into one undo step. */
  const edit = useCallback((d: Deck, key: string | null = null): void => setHist((h) => commit(h, d, key)), [])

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
    window.scistage.setState({ dirty, title: deck.title })
  }, [dirty, deck.title])

  // ---- file actions --------------------------------------------------------

  const save = async (asNew: boolean): Promise<void> => {
    const r = asNew ? await window.scistage.saveProjectAs(serializeDeck(deck)) : await window.scistage.saveProject(serializeDeck(deck))
    if (r.ok) {
      setFolder(r.folder)
      setSaved(deck)
      setStatus({ kind: 'info', text: 'Saved' })
    } else if ('error' in r) {
      setStatus({ kind: 'error', text: r.error })
    }
  }

  const load = (d: Deck, f: string | null, message: string): void => {
    setHist(initHistory(d))
    setSaved(d)
    setFolder(f)
    setSlideIndex(0)
    setSelectedId(null)
    setEditingId(null)
    setCroppingId(null)
    setPreviewId(null)
    setStatus({ kind: 'info', text: message })
  }

  const open = async (): Promise<void> => {
    if (dirty && !confirm('Discard unsaved changes?')) return
    const r = await window.scistage.openProject()
    if (r.ok) load(r.deck, r.folder, 'Opened')
    else if ('error' in r) setStatus({ kind: 'error', text: r.error })
  }

  const newProject = async (): Promise<void> => {
    if (dirty && !confirm('Discard unsaved changes?')) return
    await window.scistage.newProject()
    load(blankDeck(), null, 'New presentation')
  }

  // ---- editing actions -----------------------------------------------------

  const goToSlide = (i: number): void => {
    // Only clamp at zero here: the deck may have just gained a slide in the same event.
    // The upper bound is applied where the index is read.
    setSlideIndex(Math.max(0, i))
    setSelectedId(null)
    setEditingId(null)
    setCroppingId(null)
    setPreviewId(null)
  }

  const insert = (type: 'text' | 'latex'): void => {
    const r = addComponent(deck, slide.id, type)
    edit(r.deck)
    setSelectedId(r.id)
    if (type === 'text') setEditingId(r.id)
    else setFocusToken((t) => t + 1)
  }

  // ---- pictures and video ----

  type AssetResult = Awaited<ReturnType<typeof window.scistage.pickMedia>>

  /** Put imported files on the current slide: natural shape, at most 80% of the slide, centred. One undo step. */
  const placeMedia = async (assets: ImportedAsset[]): Promise<void> => {
    const slideId = slide.id
    const sizes = await Promise.all(assets.map((a) => measureMedia(a.kind, a.src)))
    // The deck may have changed while the files were being read.
    let d = live.current.deck
    if (!d.slides.some((s) => s.id === slideId)) return
    let lastId: string | null = null
    assets.forEach((a, i) => {
      const r = addMedia(d, slideId, a.kind, a.src, fitInsideSlide(sizes[i]!, d.canvas))
      d = r.deck
      lastId = r.id
    })
    edit(d)
    setSelectedId(lastId)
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

  const replaceMedia = async (): Promise<void> => {
    if (selected?.type !== 'image' && selected?.type !== 'video') return
    const target = selected
    const slideId = slide.id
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
    edit(updateComponent(live.current.deck, slideId, next))
  }

  const resetCrop = (): void => {
    if (selected?.type !== 'image') return
    const f = uncroppedFrame(selected.layout, selected.props.crop)
    const layout = { x: Math.round(f.x), y: Math.round(f.y), w: Math.round(f.w), h: Math.round(f.h) }
    edit(updateComponent(deck, slide.id, { ...selected, layout, props: { ...selected.props, crop: { l: 0, t: 0, r: 0, b: 0 } } }))
  }

  /** Back to the picture's own shape and insert size, around the same centre. */
  const resetSize = async (): Promise<void> => {
    if (selected?.type !== 'image') return
    const target = selected
    const slideId = slide.id
    const natural = await measureMedia('image', target.props.src)
    const { l, t, r, b } = target.props.crop
    const fitted = fitInsideSlide({ width: natural.width * (1 - l - r), height: natural.height * (1 - t - b) }, deck.canvas)
    const layout = {
      x: Math.round(target.layout.x + target.layout.w / 2 - fitted.w / 2),
      y: Math.round(target.layout.y + target.layout.h / 2 - fitted.h / 2),
      w: fitted.w,
      h: fitted.h
    }
    edit(setLayout(live.current.deck, slideId, target.id, layout))
  }

  const applyCrop = (id: string, box: { x: number; y: number; w: number; h: number }, frame: { x: number; y: number; w: number; h: number }): void => {
    setCroppingId(null)
    const c = slide.components.find((x) => x.id === id)
    if (c?.type !== 'image') return
    const crop = cropFromBox(frame, box)
    if (crop.l + crop.r >= 1 || crop.t + crop.b >= 1) return
    const layout = { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.w), h: Math.round(box.h) }
    const same = layout.x === c.layout.x && layout.y === c.layout.y && layout.w === c.layout.w && layout.h === c.layout.h
    if (!same) edit(updateComponent(deck, slide.id, { ...c, layout, props: { ...c.props, crop } }))
  }

  const mediaActions: MediaActions = {
    cropping: croppingId !== null && croppingId === selected?.id,
    startCrop: () => selected?.type === 'image' && setCroppingId(selected.id),
    replace: () => void replaceMedia(),
    resetCrop,
    resetSize: () => void resetSize(),
    previewing: previewId !== null && previewId === selected?.id,
    togglePreview: () => setPreviewId((p) => (selected && p !== selected.id ? selected.id : null))
  }

  const insertSlide = (layout: SlideLayout = 'content'): void => {
    const r = addSlide(deck, index, layout)
    edit(r.deck)
    goToSlide(r.index)
  }

  const deleteSelected = (): void => {
    if (!selected) return
    edit(removeComponent(deck, slide.id, selected.id))
    setSelectedId(null)
  }
  const copySelected = (): void => {
    if (!selected) return
    clipboard.current = selected
    // Otherwise an older screenshot still on the Windows clipboard would win at the next paste.
    window.scistage.clearClipboard()
  }
  /** A picture or media file on the system clipboard comes first; otherwise the object copied inside SciStage. */
  const pasteAny = async (): Promise<void> => {
    if (!(await insertFrom(window.scistage.pasteMedia()))) paste(clipboard.current)
  }
  const paste = (source: Component | null = clipboard.current): void => {
    if (!source) return
    const r = pasteComponent(deck, slide.id, source)
    edit(r.deck)
    setSelectedId(r.id)
  }
  const reorder = (to: 'front' | 'back'): void => {
    if (selected) edit(reorderComponent(deck, slide.id, selected.id, to))
  }
  const nudge = (dx: number, dy: number): void => {
    if (!selected) return
    const l = selected.layout
    edit(setLayout(deck, slide.id, selected.id, { ...l, x: l.x + dx, y: l.y + dy }), `${selected.id}:nudge`)
  }
  const toggleText = (key: 'bold' | 'italic'): void => {
    if (selected?.type !== 'text') return
    edit(updateComponent(deck, slide.id, { ...selected, props: { ...selected.props, [key]: !selected.props[key] } }))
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
    const r = duplicateSlide(deck, i)
    edit(r.deck)
    goToSlide(r.index)
  }
  const slideDelete = (i: number): void => {
    if (deck.slides.length <= 1) return
    edit(removeSlide(deck, i))
    goToSlide(Math.max(0, i - 1))
  }
  const slideMove = (i: number, to: number): void => {
    const r = moveSlide(deck, i, to)
    edit(r.deck)
    goToSlide(r.index)
  }

  const present = (from: number): void => {
    setEditingId(null)
    setCroppingId(null)
    setPreviewId(null)
    setPresenting({ slide: from, step: 0 })
    void document.documentElement.requestFullscreen?.().catch(() => undefined)
  }
  const stopPresenting = (): void => {
    if (presenting) setSlideIndex(presenting.slide)
    setPresenting(null)
    if (document.fullscreenElement) void document.exitFullscreen()
  }

  // ---- menus and keyboard --------------------------------------------------

  /** Clipboard and undo commands go to the focused text box when there is one, like any desktop app. */
  const textOr = (command: string, fn: () => void) => (): void => {
    if (isTextField(document.activeElement)) document.execCommand(command)
    else fn()
  }

  const actions: Record<MenuAction, () => void> = {
    new: () => void newProject(),
    open: () => void open(),
    save: () => void save(false),
    saveAs: () => void save(true),
    undo: textOr('undo', doUndo),
    redo: textOr('redo', doRedo),
    cut: textOr('cut', () => {
      copySelected()
      deleteSelected()
    }),
    copy: textOr('copy', copySelected),
    paste: textOr('paste', () => void pasteAny()),
    duplicate: () => paste(selected),
    delete: textOr('delete', deleteSelected),
    bringFront: () => reorder('front'),
    sendBack: () => reorder('back'),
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
    presentCurrent: () => present(index)
  }

  // Refs let the long-lived listeners below always call the latest handlers.
  const actionsRef = useRef(actions)
  actionsRef.current = actions
  const live = useRef({ presenting, deck, selected, nudge, toggleText, stopPresenting, goToSlide, index, setEditingId, setFocusToken })
  live.current = { presenting, deck, selected, nudge, toggleText, stopPresenting, goToSlide, index, setEditingId, setFocusToken }

  useEffect(
    () =>
      window.scistage.onMenuAction((a) => {
        if (!live.current.presenting) actionsRef.current[a]?.()
      }),
    []
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const s = live.current
      const run = actionsRef.current
      const ctrl = e.ctrlKey || e.metaKey
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key

      if (s.presenting) {
        if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter', 'n'].includes(k)) setPresenting(next(s.deck, s.presenting))
        else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p'].includes(k)) setPresenting(prev(s.deck, s.presenting))
        else if (k === 'Home') setPresenting({ slide: 0, step: 0 })
        else if (k === 'End') setPresenting({ slide: s.deck.slides.length - 1, step: 0 })
        else if (k === 'Escape') s.stopPresenting()
        e.preventDefault()
        return
      }

      // Shortcuts that work everywhere, including inside text boxes.
      if (ctrl && k === 's') return void (e.preventDefault(), e.shiftKey ? run.saveAs() : run.save())
      if (k === 'F5') return void (e.preventDefault(), e.shiftKey ? run.presentCurrent() : run.present())
      if (ctrl && k === 'm') return void (e.preventDefault(), run.addSlide())

      // Everything below would interfere with typing.
      if (isTextField(document.activeElement)) return

      const handled = ((): boolean => {
        if (ctrl && k === 'z') return e.shiftKey ? (run.redo(), true) : (run.undo(), true)
        if (ctrl && k === 'y') return run.redo(), true
        if (ctrl && k === 'c') return run.copy(), true
        if (ctrl && k === 'x') return run.cut(), true
        if (ctrl && k === 'v') return run.paste(), true
        if (ctrl && k === 'd') return e.shiftKey ? (run.duplicateSlide(), true) : (run.duplicate(), true)
        if (ctrl && k === 'b') return s.toggleText('bold'), true
        if (ctrl && k === 'i') return s.toggleText('italic'), true
        if (k === 'Delete' || k === 'Backspace') return run.delete(), true
        if (k === 'Escape') return setSelectedId(null), true
        if (k === 'PageDown') return s.goToSlide(Math.min(s.index + 1, s.deck.slides.length - 1)), true
        if (k === 'PageUp') return s.goToSlide(s.index - 1), true
        if (s.selected) {
          // Arrow keys nudge the selection; hold Shift for single-pixel steps.
          const d = e.shiftKey ? 1 : 10
          if (k === 'ArrowLeft') return s.nudge(-d, 0), true
          if (k === 'ArrowRight') return s.nudge(d, 0), true
          if (k === 'ArrowUp') return s.nudge(0, -d), true
          if (k === 'ArrowDown') return s.nudge(0, d), true
          if (k === 'Enter' || k === 'F2') {
            if (s.selected.type === 'text') s.setEditingId(s.selected.id)
            else s.setFocusToken((t) => t + 1)
            return true
          }
        } else {
          if (k === 'ArrowDown') return s.goToSlide(Math.min(s.index + 1, s.deck.slides.length - 1)), true
          if (k === 'ArrowUp') return s.goToSlide(s.index - 1), true
        }
        return false
      })()
      if (handled) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Leaving fullscreen by other means also ends the presentation.
  useEffect(() => {
    const onFs = (): void => {
      if (!document.fullscreenElement) setPresenting(null)
    }
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  const closeMenu = useCallback(() => setMenu(null), [])

  // ---- presenting ----------------------------------------------------------

  if (presenting) {
    const s = deck.slides[presenting.slide]!
    return (
      <div
        className="presenter"
        onClick={() => setPresenting(next(deck, presenting))}
        onContextMenu={(e) => {
          e.preventDefault()
          setPresenting(prev(deck, presenting))
        }}
      >
        <Stage deck={deck} slide={s} number={presenting.slide + 1} step={presenting.step} />
        <div className="presenter-hud">
          Slide {presenting.slide + 1} of {deck.slides.length}
          {maxStep(s) > 0 ? ` · click ${presenting.step} of ${maxStep(s)}` : ''} · Esc to exit
        </div>
      </div>
    )
  }

  // ---- editor --------------------------------------------------------------

  const objectMenu = (hasObject: boolean): MenuItem[] => [
    { label: 'Cut', shortcut: 'Ctrl+X', disabled: !hasObject, onClick: actions.cut },
    { label: 'Copy', shortcut: 'Ctrl+C', disabled: !hasObject, onClick: actions.copy },
    { label: 'Paste', shortcut: 'Ctrl+V', onClick: () => void pasteAny() },
    { label: 'Duplicate', shortcut: 'Ctrl+D', disabled: !hasObject, onClick: actions.duplicate },
    ...(selected?.type === 'image' && hasObject
      ? [
          { label: 'Crop', separatorBefore: true, onClick: mediaActions.startCrop },
          { label: 'Replace image…', onClick: mediaActions.replace },
          { label: 'Reset crop', onClick: mediaActions.resetCrop },
          { label: 'Reset size', onClick: mediaActions.resetSize }
        ]
      : selected?.type === 'video' && hasObject
        ? [
            { label: mediaActions.previewing ? 'Stop preview' : 'Play preview', separatorBefore: true, onClick: mediaActions.togglePreview },
            { label: 'Replace video…', onClick: mediaActions.replace }
          ]
        : []),
    ...(hasObject
      ? [
          { label: 'Bring to front', separatorBefore: true, onClick: () => reorder('front') },
          { label: 'Send to back', onClick: () => reorder('back') },
          { label: 'Delete', shortcut: 'Del', danger: true, separatorBefore: true, onClick: deleteSelected }
        ]
      : [
          { label: 'Add text box', separatorBefore: true, onClick: () => insert('text') },
          { label: 'Add equation', onClick: () => insert('latex') },
          { label: 'Add image…', onClick: actions.addImage },
          { label: 'Add video…', onClick: actions.addVideo }
        ])
  ]

  const slideMenu = (i: number): MenuItem[] => [
    { label: 'New slide', shortcut: 'Ctrl+M', onClick: () => insertSlide() },
    { label: 'Duplicate slide', shortcut: 'Ctrl+Shift+D', onClick: () => slideDuplicate(i) },
    { label: 'Move up', separatorBefore: true, disabled: i === 0, onClick: () => slideMove(i, i - 1) },
    { label: 'Move down', disabled: i === deck.slides.length - 1, onClick: () => slideMove(i, i + 1) },
    { label: 'Delete slide', danger: true, separatorBefore: true, disabled: deck.slides.length <= 1, onClick: () => slideDelete(i) }
  ]

  const layoutMenu: MenuItem[] = [
    { label: 'Title slide', onClick: () => insertSlide('title') },
    { label: 'Title and content', onClick: () => insertSlide('content') },
    { label: 'Blank', onClick: () => insertSlide('blank') }
  ]

  const editing: StageEditing = {
    selectedId,
    editingId,
    // Text being edited is committed by the text box losing focus, not here.
    onSelect: setSelectedId,
    onLayout: (id, layout) => edit(setLayout(deck, slide.id, id, layout)),
    onStartTextEdit: (id) => {
      const c = slide.components.find((x) => x.id === id)
      setSelectedId(id)
      if (c?.type === 'text') setEditingId(id)
      else if (c?.type === 'image') setCroppingId(id)
      else if (c?.type === 'video') setPreviewId((p) => (p === id ? null : id))
      else setFocusToken((t) => t + 1)
    },
    onCommitText: (id, text) => {
      setEditingId(null)
      const c = slide.components.find((x) => x.id === id)
      if (c?.type === 'text' && c.props.text !== text) edit(updateComponent(deck, slide.id, { ...c, props: { ...c.props, text } }))
    },
    onContextMenu: (e, id) => {
      e.preventDefault()
      setMenu({ x: e.clientX, y: e.clientY, kind: id !== null ? 'object' : 'canvas' })
    },
    croppingId,
    onCropApply: applyCrop,
    onCropCancel: () => setCroppingId(null),
    previewId,
    onPreviewEnd: () => setPreviewId(null)
  }

  return (
    <div className="app">
      <header className="toolbar">
        <div className="group">
          <button className="icon-btn" title="Open (Ctrl+O)" aria-label="Open" onClick={actions.open}>
            <IconOpen />
          </button>
          <button className="icon-btn" title="Save (Ctrl+S)" aria-label="Save" onClick={actions.save}>
            <IconSave />
          </button>
          <button className="icon-btn" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={hist.past.length === 0} onClick={doUndo}>
            <IconUndo />
          </button>
          <button className="icon-btn" title="Redo (Ctrl+Y)" aria-label="Redo" disabled={hist.future.length === 0} onClick={doRedo}>
            <IconRedo />
          </button>
        </div>
        <div className="group">
          <div className="split">
            <button title="New slide (Ctrl+M)" onClick={() => insertSlide()}>
              <IconSlide />
              New slide
            </button>
            <button
              className="split-arrow"
              title="Choose a slide layout"
              aria-label="Choose a slide layout"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                const r = e.currentTarget.parentElement!.getBoundingClientRect()
                setMenu({ x: r.left, y: r.bottom + 2, kind: 'layouts' })
              }}
            >
              <IconChevron />
            </button>
          </div>
        </div>
        <div className="group">
          <button title="Add a text box" onClick={() => insert('text')}>
            <IconText />
            Text
          </button>
          <button title="Add a LaTeX equation" onClick={() => insert('latex')}>
            <IconEquation />
            Equation
          </button>
          <button title="Add an image from your computer" onClick={actions.addImage}>
            <IconImage />
            Image
          </button>
          <button title="Add a video (mp4 or webm)" onClick={actions.addVideo}>
            <IconVideo />
            Video
          </button>
        </div>
        <FormatBar comp={selected} onChange={(c, key) => edit(updateComponent(deck, slide.id, c), key)} />
        <span className="spacer" />
        <button className="primary" title="Present from this slide (Shift+F5). F5 starts from the first slide." onClick={() => present(index)}>
          <IconPlay />
          Present
        </button>
      </header>

      <UpdateBanner status={update} onDismiss={() => setUpdate({ state: 'idle' })} />

      <div className="workspace">
        <aside className="slides" aria-label="Slides">
          {deck.slides.map((s, i) => (
            <div
              key={s.id}
              className={'thumb' + (i === index ? ' active' : '')}
              onClick={() => goToSlide(i)}
              onContextMenu={(e) => {
                e.preventDefault()
                goToSlide(i)
                setMenu({ x: e.clientX, y: e.clientY, kind: 'slide', slide: i })
              }}
            >
              <span className="num">{i + 1}</span>
              <div className="thumb-frame">
                <Stage deck={deck} slide={s} number={i + 1} step={null} />
              </div>
            </div>
          ))}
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
          <Stage deck={deck} slide={slide} number={index + 1} step={null} editing={editing} />
        </main>

        <aside className="panel" aria-label="Format">
          <div className="pane-title">Format</div>
          {selected ? (
            <Inspector comp={selected} slide={slide} focusToken={focusToken} media={mediaActions} onChange={(c, key) => edit(updateComponent(deck, slide.id, c), key)} />
          ) : (
            <DeckPanel deck={deck} onChange={(d, key) => edit(d, key)} />
          )}
        </aside>
      </div>

      <footer className="status">
        <span>
          Slide {index + 1} of {deck.slides.length}
        </span>
        <span className={status?.kind ?? ''}>{status?.text ?? ''}</span>
        <span className="spacer" />
        <span title={folder ?? undefined}>{folder ?? 'Not saved to a folder yet'}</span>
        {(dirty || folder) && <span>{dirty ? 'Unsaved changes' : 'All changes saved'}</span>}
        <span>v{version}</span>
      </footer>

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menu.kind === 'slide' ? slideMenu(menu.slide) : menu.kind === 'layouts' ? layoutMenu : objectMenu(menu.kind === 'object' && selected !== null)}
          onClose={closeMenu}
        />
      )}
    </div>
  )
}

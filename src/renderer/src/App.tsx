import { useCallback, useEffect, useRef, useState } from 'react'
import { serializeDeck, type Component, type Deck } from '@core/schema'
import { blankDeck, sampleDeck, type SlideLayout } from '@core/sample'
import { next, prev, maxStep, type Position } from '@core/steps'
import { commit, initHistory, redo, undo, type History } from '@core/history'
import { boundsOf, moveBy, setBounds } from '@core/geometry'
import { align, distribute, type AlignMode } from '@core/arrange'
import { Component as ComponentSchema, SHAPES } from '@core/schema'
import { cropFromBox, fitInsideSlide, uncroppedFrame } from '@core/assets'
import { themeRef } from '@core/theme'
import { ThemeContext } from './components/Theme'
import {
  addComponent,
  addMedia,
  groupItems,
  newId,
  pasteItems,
  removeItems,
  reorderItems,
  replaceItems,
  scopeItems,
  setScopeItems,
  ungroupItems,
  addSlide,
  duplicateSlide,
  moveSlide,
  removeSlide
} from '@core/edit'
import type { ImportedAsset, MenuAction, PresentBroadcast, UpdateStatus } from './env'
import type { Intent } from '@core/present'
import { NotesPane } from './components/Notes'
import { AudienceView, PresenterView, usePresentKeys } from './components/Present'
import { Stage, type Drawn, type StageEditing, type Tool } from './components/Stage'
import { DeckPanel, Inspector, MultiPanel, type MediaActions } from './components/Inspector'
import { captureVideoFrame, measureMedia } from './mediaTools'
import { activeEditor, commitActiveEditor, RichEditor } from './components/RichEditor'
import { clearMark } from '@core/richtext'
import { FormatBar } from './components/FormatBar'
import { ContextMenu, type MenuItem } from './components/ContextMenu'
import { UpdateBanner } from './components/UpdateBanner'
import { Check, CircleDot, Palette } from 'lucide-react'
import { IconArrange, IconArrow, IconChevron, IconEquation, IconImage, IconLine, IconOpen, IconPlay, IconRedo, IconSave, IconShape, IconSlide, IconText, IconUndo, IconVideo } from './components/Icons'
import { Button, Chip, Icon, IconButton, Tabs, Thumbnail } from './ui'

type Status = { kind: 'info' | 'error'; text: string } | null

const isTextField = (el: Element | null): boolean =>
  el instanceof HTMLTextAreaElement ||
  (el instanceof HTMLInputElement && !['checkbox', 'color', 'button'].includes(el.type)) ||
  (el instanceof HTMLElement && el.isContentEditable)

export function App(): React.JSX.Element {
  const [hist, setHist] = useState<History>(() => initHistory(sampleDeck))
  const [saved, setSaved] = useState<Deck>(sampleDeck)
  const [slideIndex, setSlideIndex] = useState(0)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [enteredGroupId, setEnteredGroupId] = useState<string | null>(null)
  const [tool, setTool] = useState<Tool | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingSeed, setEditingSeed] = useState('')
  const setSelectedId = (id: string | null): void => setSelectedIds(id ? [id] : [])
  const [focusToken, setFocusToken] = useState(0)
  const [croppingId, setCroppingId] = useState<string | null>(null)
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [dropping, setDropping] = useState(false)
  /** A running slide show, as reported by the main process, which owns its position. */
  const [show, setShow] = useState<PresentBroadcast | null>(null)
  const presenting: Position | null = show?.state ?? null
  const [folder, setFolder] = useState<string | null>(null)
  const [status, setStatus] = useState<Status>(null)
  const [version, setVersion] = useState('')
  const [update, setUpdate] = useState<UpdateStatus>({ state: 'idle' })
  // The menu stores only what was clicked. Its items are built during render, so they
  // always act on the current selection and deck, never on a stale snapshot.
  const [menu, setMenu] = useState<{ x: number; y: number; kind: 'object' | 'canvas' | 'layouts' | 'arrange' | 'shapes' } | { x: number; y: number; kind: 'slide'; slide: number } | null>(null)
  /** Objects copied inside the app, in slide coordinates. */
  const clipboard = useRef<Component[]>([])

  const deck = hist.present
  const dirty = deck !== saved
  const index = Math.min(slideIndex, deck.slides.length - 1)
  const slide = deck.slides[index]!
  // "Scope" is what the user is editing: the slide's objects, or the children of the group they double-clicked into.
  const enteredGroup = slide.components.find((c) => c.id === enteredGroupId && c.type === 'group')
  const entered = enteredGroup ? enteredGroup.id : null
  const origin = enteredGroup ? { x: boundsOf(enteredGroup).x, y: boundsOf(enteredGroup).y } : { x: 0, y: 0 }
  const items = scopeItems(slide, entered)
  const selectedItems = items.filter((c) => selectedIds.includes(c.id))
  /** The one selected object, or null when none or several are selected. */
  const selected = selectedItems.length === 1 ? selectedItems[0]! : null

  /** Apply an edit. Edits sharing a key within a second (typing, nudging) merge into one undo step. */
  const edit = useCallback((d: Deck, key: string | null = null): void => setHist((h) => commit(h, d, key)), [])

  /** Replace the objects in scope. */
  const commitItems = (next: Component[], key: string | null = null): void => edit(setScopeItems(deck, slide.id, entered, next), key)
  /** Swap in changed versions of some objects in scope. */
  const changeItems = (changed: Component[], key: string | null = null): void => commitItems(replaceItems(items, changed), key)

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

  /** File > Export > Single HTML File…: one web page with everything inside, for sending to anyone. */
  const exportHtml = (): void => {
    commitActiveEditor()
    // The next tick, so that text just committed above is part of what is exported.
    setTimeout(() => {
      setStatus({ kind: 'info', text: 'Exporting…' })
      void window.scistage.exportHtml(serializeDeck(live.current.deck)).then((r) => {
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

  const load = (d: Deck, f: string | null, message: string): void => {
    setHist(initHistory(d))
    setSaved(d)
    setFolder(f)
    setSlideIndex(0)
    setSelectedId(null)
    setEnteredGroupId(null)
    setTool(null)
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
    setEnteredGroupId(null)
    setTool(null)
    setEditingId(null)
    setCroppingId(null)
    setPreviewId(null)
  }

  const insert = (type: 'text' | 'latex'): void => {
    const r = addComponent(deck, slide.id, type)
    edit(r.deck)
    setEnteredGroupId(null)
    setSelectedId(r.id)
    setEditingSeed('')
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
    setEnteredGroupId(null)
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

  const insertSlide = (layout: SlideLayout = 'content'): void => {
    const r = addSlide(deck, index, layout)
    edit(r.deck)
    goToSlide(r.index)
  }

  const deleteSelected = (): void => {
    if (selectedItems.length === 0) return
    commitItems(removeItems(items, selectedIds))
    setSelectedIds([])
  }
  const toSlide = (list: Component[]): Component[] => list.map((c) => moveBy(c, origin.x, origin.y))
  const copySelected = (): void => {
    if (selectedItems.length === 0) return
    clipboard.current = toSlide(selectedItems)
    // Otherwise an older screenshot still on the Windows clipboard would win at the next paste.
    window.scistage.clearClipboard()
  }
  /** Add copies of objects given in slide coordinates. They get new ids and are shifted together. */
  const paste = (sources: Component[] = clipboard.current): void => {
    if (sources.length === 0) return
    const r = pasteItems(deck, items, sources.map((c) => moveBy(c, -origin.x, -origin.y)))
    commitItems(r.items)
    setSelectedIds(r.ids)
  }
  /** A picture or media file on the system clipboard comes first; otherwise the objects copied inside SciStage. */
  const pasteAny = async (): Promise<void> => {
    if (!(await insertFrom(window.scistage.pasteMedia()))) live.current.paste()
  }
  const reorder = (to: 'front' | 'back' | 'forward' | 'backward'): void => {
    if (selectedItems.length > 0) commitItems(reorderItems(items, selectedIds, to))
  }
  const nudge = (dx: number, dy: number): void => {
    if (selectedItems.length === 0) return
    changeItems(selectedItems.map((c) => moveBy(c, dx, dy)), `${selectedIds.join(',')}:nudge`)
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
    const moved = align(toSlide(selectedItems), mode, deck.canvas).map((c) => moveBy(c, -origin.x, -origin.y))
    changeItems(moved)
  }
  const distributeSelected = (axis: 'horizontal' | 'vertical'): void => {
    if (selectedItems.length >= 3) changeItems(distribute(selectedItems, axis))
  }
  const canGroup = entered === null && selectedItems.length >= 2
  const canUngroup = entered === null && selectedItems.some((c) => c.type === 'group')
  const groupSelected = (): void => {
    if (!canGroup) return
    const r = groupItems(deck, items, selectedIds)
    commitItems(r.items)
    setSelectedId(r.id)
  }
  const ungroupSelected = (): void => {
    if (!canUngroup) return
    const r = ungroupItems(items, selectedIds)
    commitItems(r.items)
    setSelectedIds([...selectedIds.filter((id) => r.items.some((c) => c.id === id)), ...r.ids])
  }
  const selectAll = (): void => setSelectedIds(items.map((c) => c.id))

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
    const base = d.kind === 'shape' ? { id: newId('shape', deck), type: 'shape', layout: d.box, props: { shape: d.shape, fill: themeRef('accent1'), color: themeRef('onAccent'), stroke: { color: themeRef('text'), width: 0 } } } : { id: newId('line', deck), type: 'line', props: { points: d.points, endCap: d.arrow ? 'arrow' : 'none', stroke: { color: themeRef('text') } } }
    const comp = moveBy(ComponentSchema.parse(base), -origin.x, -origin.y)
    commitItems([...items, comp])
    setSelectedId(comp.id)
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
    new: () => void newProject(),
    open: () => void open(),
    save: () => void save(false),
    saveAs: () => void save(true),
    exportHtml: () => exportHtml(),
    exportPdf: () => exportPrint('pdf'),
    exportPng: () => exportPrint('png'),
    undo: textOr('undo', doUndo),
    redo: textOr('redo', doRedo),
    cut: textOr('cut', () => {
      copySelected()
      deleteSelected()
    }),
    copy: textOr('copy', copySelected),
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
    presentCurrent: () => present(index)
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
  const escape = (): void => {
    if (tool) {
      setTool(null)
      setStatus(null)
    } else if (entered) {
      // Leave the group and keep it selected.
      setEnteredGroupId(null)
      setSelectedId(entered)
    } else setSelectedIds([])
  }
  const liveNow = { presenting, showRole: show?.role ?? null, items, deck, selected, selectedItems, nudge, toggleText, stopPresenting, goToSlide, index, startEdit, changeItems, paste, escape }
  const live = useRef(liveNow)
  live.current = liveNow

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

      // Slide show keys are handled by usePresentKeys.
      if (s.presenting) return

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
        if (ctrl && k === 'a') return run.selectAll(), true
        if (ctrl && k === 'g') return e.shiftKey ? (run.ungroup(), true) : (run.group(), true)
        // Ctrl+] and Ctrl+[ move one step in the stacking order; with Shift, all the way.
        if (ctrl && (e.code === 'BracketRight' || e.code === 'BracketLeft')) {
          const up = e.code === 'BracketRight'
          return (e.shiftKey ? (up ? run.bringFront : run.sendBack) : up ? run.bringForward : run.sendBackward)(), true
        }
        if (ctrl && k === 'd') return e.shiftKey ? (run.duplicateSlide(), true) : (run.duplicate(), true)
        if (ctrl && k === 'b') return s.toggleText('bold'), true
        if (ctrl && k === 'i') return s.toggleText('italic'), true
        if (k === 'Delete' || k === 'Backspace') return run.delete(), true
        if (k === 'Escape') return s.escape(), true
        if (k === 'PageDown') return s.goToSlide(Math.min(s.index + 1, s.deck.slides.length - 1)), true
        if (k === 'PageUp') return s.goToSlide(s.index - 1), true
        if (s.selectedItems.length > 0) {
          // Arrow keys nudge the selection; hold Shift for single-pixel steps.
          const d = e.shiftKey ? 1 : 10
          if (k === 'ArrowLeft') return s.nudge(-d, 0), true
          if (k === 'ArrowRight') return s.nudge(d, 0), true
          if (k === 'ArrowUp') return s.nudge(0, -d), true
          if (k === 'ArrowDown') return s.nudge(0, d), true
          if (s.selected && s.selected.type !== 'group' && (k === 'Enter' || k === 'F2')) return s.startEdit(s.selected.id), true
          // Typing on a selected shape starts writing its text, as in PowerPoint.
          if (s.selected?.type === 'shape' && !ctrl && !e.altKey && e.key.length === 1) return s.startEdit(s.selected.id, e.key), true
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
      if (!document.fullscreenElement && live.current.showRole === 'audience') window.scistage.presentIntent({ type: 'exit' })
    }
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  const closeMenu = useCallback(() => setMenu(null), [])

  // ---- presenting ----------------------------------------------------------

  if (show) {
    return (
      <ThemeContext.Provider value={deck.theme}>
        {show.role === 'audience' ? (
          <AudienceView deck={deck} state={show.state} send={sendIntent} digits={presentDigits} />
        ) : (
          <PresenterView deck={deck} state={show.state} send={sendIntent} digits={presentDigits} />
        )}
      </ThemeContext.Provider>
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
          { label: 'Group', shortcut: 'Ctrl+G', separatorBefore: true, disabled: !canGroup, onClick: groupSelected },
          { label: 'Ungroup', shortcut: 'Ctrl+Shift+G', disabled: !canUngroup, onClick: ungroupSelected },
          { label: 'Align and distribute…', onClick: () => setMenu((m) => (m ? { x: m.x, y: m.y, kind: 'arrange' } : m)) },
          { label: 'Bring to front', shortcut: 'Ctrl+Shift+]', separatorBefore: true, onClick: () => reorder('front') },
          { label: 'Bring forward', shortcut: 'Ctrl+]', onClick: () => reorder('forward') },
          { label: 'Send backward', shortcut: 'Ctrl+[', onClick: () => reorder('backward') },
          { label: 'Send to back', shortcut: 'Ctrl+Shift+[', onClick: () => reorder('back') },
          { label: 'Delete', shortcut: 'Del', danger: true, separatorBefore: true, onClick: deleteSelected }
        ]
      : [
          { label: 'Select all', shortcut: 'Ctrl+A', separatorBefore: true, onClick: selectAll },
          { label: 'Add text box', separatorBefore: true, onClick: () => insert('text') },
          { label: 'Add equation', onClick: () => insert('latex') },
          { label: 'Add image…', onClick: actions.addImage },
          { label: 'Add video…', onClick: actions.addVideo },
          { label: 'Add shape…', onClick: () => setMenu((m) => (m ? { x: m.x, y: m.y, kind: 'shapes' } : m)) },
          { label: 'Add line', onClick: actions.addLine },
          { label: 'Add arrow', onClick: actions.addArrow }
        ])
  ]

  const n = selectedItems.length
  const arrangeMenu: MenuItem[] = [
    { label: n === 1 ? 'Align left on slide' : 'Align left', disabled: n === 0, onClick: actions.alignLeft },
    { label: n === 1 ? 'Align center on slide' : 'Align center', disabled: n === 0, onClick: actions.alignCenter },
    { label: n === 1 ? 'Align right on slide' : 'Align right', disabled: n === 0, onClick: actions.alignRight },
    { label: n === 1 ? 'Align top on slide' : 'Align top', separatorBefore: true, disabled: n === 0, onClick: actions.alignTop },
    { label: n === 1 ? 'Align middle on slide' : 'Align middle', disabled: n === 0, onClick: actions.alignMiddle },
    { label: n === 1 ? 'Align bottom on slide' : 'Align bottom', disabled: n === 0, onClick: actions.alignBottom },
    { label: 'Distribute horizontally', separatorBefore: true, disabled: n < 3, onClick: actions.distributeH },
    { label: 'Distribute vertically', disabled: n < 3, onClick: actions.distributeV },
    { label: 'Group', shortcut: 'Ctrl+G', separatorBefore: true, disabled: !canGroup, onClick: groupSelected },
    { label: 'Ungroup', shortcut: 'Ctrl+Shift+G', disabled: !canUngroup, onClick: ungroupSelected }
  ]

  const SHAPE_LABELS: Record<(typeof SHAPES)[number], string> = { rect: 'Rectangle', roundRect: 'Rounded rectangle', ellipse: 'Ellipse', triangle: 'Triangle', diamond: 'Diamond', chevron: 'Chevron' }
  const shapesMenu: MenuItem[] = SHAPES.map((shape) => ({ label: SHAPE_LABELS[shape], onClick: () => pickTool({ kind: 'shape', shape }) }))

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
    selectedIds,
    enteredGroupId: entered,
    editingId,
    editingSeed,
    Editor: RichEditor,
    tool,
    // Text being edited is committed by the text box losing focus, not here.
    onSelect: setSelectedIds,
    onEnterGroup: (groupId, ids) => {
      setEnteredGroupId(groupId)
      setSelectedIds(ids)
      setEditingId(null)
      setCroppingId(null)
    },
    onChange: (changed) => changeItems(changed),
    onDraw: draw,
    onStartEdit: (id) => startEdit(id),
    onCommitText: (id, r) => {
      setEditingId(null)
      setEditingSeed('')
      const c = items.find((x) => x.id === id)
      if (c?.type !== 'text' && c?.type !== 'shape') return
      let next = { ...c, props: { ...c.props, content: r.content, bold: r.bold, italic: r.italic } } as Component
      // "Resize box to fit text": the box becomes as tall as its text.
      if (c.type === 'text' && c.props.autofit === 'grow' && r.height > 0) next = setBounds(next, { ...boundsOf(c), h: Math.max(20, Math.ceil(r.height)) })
      if (JSON.stringify(next) !== JSON.stringify(c)) changeItems([next])
    },
    onContextMenu: (e, onObject) => {
      e.preventDefault()
      setMenu({ x: e.clientX, y: e.clientY, kind: onObject ? 'object' : 'canvas' })
    },
    croppingId,
    onCropApply: applyCrop,
    onCropCancel: () => setCroppingId(null),
    previewId,
    onPreviewEnd: () => setPreviewId(null)
  }

  return (
    <ThemeContext.Provider value={deck.theme}>
    <div className="app">
      <div className="topbar">
        <svg className="app-mark" role="img" aria-label="SciStage" width="22" height="22" viewBox="0 0 24 24">
          <rect width="24" height="24" rx="6" fill="currentColor" />
          <path className="mark-line" d="M5 14c3 0 3-7 6-7s3 9 6 9 2-3 3-3" fill="none" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <span className="wordmark">SciStage</span>
        <span className="deck-title" title={deck.title}>
          {deck.title}
        </span>
        <div className="center">
          {/* Only workspaces that exist are listed. More tabs come with the Animation Studio. */}
          <Tabs label="Workspace" value="slides" tabs={[{ id: 'slides', label: 'Slides' }]} onChange={() => undefined} />
        </div>
        <div className="right">
          {dirty ? (
            <Chip tone="warning" icon={<Icon of={CircleDot} size={14} />} title={folder ?? 'Not saved to a folder yet'}>
              Unsaved changes
            </Chip>
          ) : folder ? (
            <Chip tone="success" icon={<Icon of={Check} size={14} />} title={folder}>
              Saved
            </Chip>
          ) : null}
          <Button variant="primary" size={32} icon={<IconPlay />} tooltip="Present from this slide" shortcut="Shift+F5" onClick={() => present(index)}>
            Present
          </Button>
        </div>
      </div>

      <header className="toolbar">
        <IconButton size={32} label="Open" shortcut="Ctrl+O" icon={<IconOpen />} onClick={actions.open} />
        <IconButton size={32} label="Save" shortcut="Ctrl+S" icon={<IconSave />} onClick={actions.save} />
        <span className="sep" />
        <div className="split">
          <Button size={32} icon={<IconSlide />} tooltip="New slide" shortcut="Ctrl+M" onClick={() => insertSlide()}>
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
              const r = e.currentTarget.parentElement!.getBoundingClientRect()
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
        <IconButton size={32} label="Undo" shortcut="Ctrl+Z" icon={<IconUndo />} disabled={hist.past.length === 0} onClick={doUndo} />
        <IconButton size={32} label="Redo" shortcut="Ctrl+Y" icon={<IconRedo />} disabled={hist.future.length === 0} onClick={doRedo} />
        <span className="sep" />
        <Button
          size={32}
          icon={<Icon of={Palette} />}
          tooltip="Themes and slide backgrounds, in the panel on the right"
          onClick={() => {
            commitActiveEditor()
            setEditingId(null)
            setCroppingId(null)
            setEnteredGroupId(null)
            setSelectedId(null)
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
      {/* The text format row is always there, with its controls greyed out when no text is selected.
          Showing it only for text made the slide jump down on the first click of a double-click,
          so the second click missed the text box. */}
      <div className="toolbar format-row" role="toolbar" aria-label="Text format">
        <FormatBar comps={selectedItems} slides={deck.slides.map((x) => x.id)} onChange={(changed, key) => changeItems(changed, key)} />
      </div>

      <UpdateBanner status={update} onDismiss={() => setUpdate({ state: 'idle' })} />

      <div className="workspace">
        <aside className="slides" role="listbox" aria-label="Slides">
          {deck.slides.map((s, i) => (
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
          <div className="canvas-stage">
            <Stage deck={deck} slide={slide} number={index + 1} step={null} editing={editing} />
          </div>
          <NotesPane
            value={slide.notes}
            onChange={(notes) => edit({ ...deck, slides: deck.slides.map((x) => (x.id === slide.id ? { ...x, notes } : x)) }, `${slide.id}:notes`)}
          />
        </main>

        <aside className="panel" aria-label="Format">
          <div className="pane-title">Format</div>
          {selected ? (
            <Inspector
              comp={selected}
              slide={slide}
              inGroup={entered !== null}
              focusToken={focusToken}
              media={mediaActions}
              onUngroup={ungroupSelected}
              onChange={(c, key) => changeItems([c], key)}
            />
          ) : selectedItems.length > 1 ? (
            <MultiPanel comps={selectedItems} slide={slide} inGroup={entered !== null} onChange={(changed, key) => changeItems(changed, key)} />
          ) : (
            <DeckPanel deck={deck} slide={slide} onChange={(d, key) => edit(d, key)} pickImage={pickBackgroundImage} />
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
        <span>v{version}</span>
      </footer>

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={
            menu.kind === 'slide'
              ? slideMenu(menu.slide)
              : menu.kind === 'layouts'
                ? layoutMenu
                : menu.kind === 'arrange'
                  ? arrangeMenu
                  : menu.kind === 'shapes'
                    ? shapesMenu
                    : objectMenu(menu.kind === 'object' && selectedItems.length > 0)
          }
          onClose={closeMenu}
        />
      )}
    </div>
    </ThemeContext.Provider>
  )
}

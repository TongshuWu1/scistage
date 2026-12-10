import { useEffect, useRef, useState } from 'react'
import { type Component } from '@core/schema'
import { mediaBarText } from '@core/assets'
import { LAYOUTS } from '@core/layouts'
import { LayoutPopover } from '../components/LayoutGrid'
import { redoLabel, undoLabel } from '@core/history'
import { normalizeRotation, SHAPES } from '@core/schema'
import { COLOR_LABELS, THEME_COLORS, themeRef } from '@core/theme'
import { setPath } from '@core/paths'
import { distinctColors } from '@core/color'
import { ThemeContext } from '../components/Theme'
import { MissingMediaContext, ReportMissingContext, UnreadableMediaContext } from '../components/Media'
import { NameDialog } from '../components/NameDialog'
import { SkinDialog } from '../components/SkinDialog'
import { type StageEditing } from '../components/Stage'
import { clickTrigger } from '@core/triggers'
import { findObject, objectOpacity } from '@core/motion'
import { MODULES_ON } from '../features'
import { dimmedAt } from '../studio/draft'
import { MiniToolbar } from '../components/MiniToolbar'
import { wordsOf } from '../components/ObjectsList'
import { kindOf } from '../properties/Properties'
import { QuickWheel, type WheelColor, type WheelSlot } from '../components/QuickWheel'
import { commitActiveEditor, RichEditor } from '../components/RichEditor'
import { HtmlTextEditor } from '../html/HtmlTextEditor'
import { isHtmlSlide } from '../html/HtmlSlide'
import { editedElement } from '../html/computed'
import { boxInBlock, flowTargetUnder } from '../html/flowDrag'
import { flowParentOf, isPlaced } from '../properties/panels/flow'
import { ContextMenu, type MenuItem, type QuickItem } from '../ui'
import { UpdateBanner } from '../components/UpdateBanner'
import { ToolbarOverflow, type Tool } from './editor/ToolbarOverflow'
import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalDistributeCenter, AlignStartHorizontal, AlignStartVertical, AlignVerticalDistributeCenter, ArrowDown, ArrowRightLeft, ArrowUp, ArrowUpRight, BoxSelect, BringToFront, ChevronRight, Circle, ClipboardPaste, Copy, CopyPlus, Crop, Diamond, Group, Image, Eye, EyeOff, Layers, Lock, LockOpen, Maximize, Palette, Play, Replace, RotateCcw, RotateCw, Scissors, SendToBack, Shapes, Sigma, Sparkles, Slash, Square, SquareRoundCorner, Trash2, Triangle, Type, Ungroup, Video, type LucideIcon } from 'lucide-react'
import { versionName } from '../components/Versions'
import { keyOf } from '@core/shortcuts'
import { IconArrange, IconArrow, IconChevron, IconEquation, IconImage, IconLine, IconOpen, IconRedo, IconShape, IconSlide, IconText, IconUndo, IconVideo } from '../components/Icons'
import { Banner, Button, Icon, IconButton, Toast, Toasts } from '../ui'
import { groupLabel, WHEEL_HOLD_MS, WHEEL_HOLD_RING_MS, wheelUses } from '../app/shared'
import type { AppCtx } from '../app/useApp'
import { sharedDialogs } from '../app/dialogs'
import { TopBar, type Workspace } from './editor/TopBar'
import { SlidesWorkspace } from './editor/SlidesWorkspace'
import { StudioBody } from '../studio/Studio'

/** Which toolbar tools move into More first when the window is narrow (W6): from the right. */
const TOOL_MOVE_ORDER = ['arrange', 'design', 'arrow', 'line', 'shape', 'video', 'image', 'equation', 'text', 'open'] as const
/** What the status bar says while the slide has keyboard focus (W5). */
const STAGE_KEYS = 'Tab: next object. Enter: edit. Esc: deselect.'

/** The editor of one presentation: top bar, toolbar, banners, the workspace, the status bar and what floats over them. */
/**
 * The "Deleted …. Undo" note. The keyboard comes back to where it was when the note appeared (the slide or the slide
 * list) after its Undo, and also when the note goes away by itself while its button had the focus (W11, K3). A mouse
 * press on the button leaves the focus where it is.
 */
function UndoNote({ text, onUndo }: { text: string; onUndo: () => void }): React.JSX.Element {
  const from = useRef<{ stage: boolean } | null>(null)
  const held = useRef(false)
  const back = (): void => {
    const f = from.current
    if (!f) return
    // The slide list's thumbnails are drawn again after an undo, so the one to focus is looked up afresh.
    const to = f.stage ? document.querySelector<HTMLElement>('main.canvas .stage-outer') : document.querySelector<HTMLElement>('.slides .thumb.active')
    to?.focus()
  }
  useEffect(() => {
    const pick = (): void => {
      const a = document.activeElement
      from.current = a?.matches('main.canvas .stage-outer') ? { stage: true } : a?.closest('.slides .thumb') ? { stage: false } : null
    }
    pick()
    // A slide deleted from the list: the list gives the focus to the next slide a frame later.
    if (!from.current) requestAnimationFrame(() => requestAnimationFrame(pick))
    return () => {
      // Gone while its button had the focus: the focus would be left on the page.
      if (held.current) requestAnimationFrame(() => document.activeElement === document.body && back())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- where the focus was when this note appeared
  }, [text])
  return (
    <Toast>
      {text}{' '}
      <Button
        variant="outline"
        className="toast-action"
        onMouseDown={(e) => e.preventDefault()}
        onFocus={() => void (held.current = true)}
        onBlur={(e) => {
          // A blur because the note went away leaves `held` set, for the clean-up above.
          const el = e.currentTarget
          setTimeout(() => el.isConnected && (held.current = false), 0)
        }}
        onClick={() => {
          const wasHeld = held.current
          held.current = false
          onUndo()
          if (wasHeld || document.activeElement === document.body) requestAnimationFrame(back)
        }}
      >
        Undo
      </Button>
    </Toast>
  )
}

export function EditorMode({ c }: { c: AppCtx }): React.JSX.Element {
  const {
    actions, allLocked, finishTextEdit, applyCrop, backToCurrent, canGroup, canUngroup, changeItems, closeMenu, closeWheel, croppingId, deck,
    deleteSelected, doRedo, doUndo, draw, drop, editStep, exportNote, failNote, setExportNoteHeld, editingId, editingSeed, entered, execute, ghostIds, groupSelected, hideGhosts, hist,
    holdRing, hoverClick, hoverHand, index, insert, insertSlide, items, leaveTo, mediaActions, menu, miniOn, missing, missingBar,
    missingSet, pasteAny, peekIds, pickClick, pickTool, playClickNow, pres, preview, previewId, propsCtx, realSlide, relink, reorder,
    reportMissing, resolveOutside, restoreVersion, saveCopy, saveState, saveStuck, saveVersionAsNew, scope, scopePath, sectionAsk, selectAll, selected,
    selectedIds, selectedItems, setAsk, setCroppingId, setDockDot, setDockOpen, setDockTab, setEditingId, setEditingSeed, setEnteredGroupId,
    setFlag, setHoverHand, setLayout, setMenu, setMissingBar, setPreviewId, setSectionAsk, setSelectedId, setSelectedIds, setShowPage,
    setSkinOpen, setStageBusy, setUndoNote, setUpdate, showMissing, showTrigger, shownOpen, skinOpen, slide, slideDelete, slideDuplicate, slideMove,
    setStatus, stageBusy, startEdit, status, toast, toggleHidden, undoNote, toggleLock, tool, trigView, triggerGhostIds, ungroupSelected, unreadable, unreadableSet, update, version, wheel,
    wheelUsed, studio
  } = c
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
    { label: allLocked ? 'Delete (locked)' : 'Delete', icon: mi(Trash2), shortcut: keyOf('delete'), danger: true, disabled: !hasObject || allLocked, onClick: () => deleteSelected() }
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
    { label: 'Delete', icon: Trash2, danger: true, disabled: allLocked, why: 'Locked', run: () => deleteSelected() },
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

  /** The Design button: the theme, in the Properties panel. */
  const openDesign = (): void => {
    commitActiveEditor()
    setEditingId(null)
    setCroppingId(null)
    setEnteredGroupId(null)
    setSelectedId(null)
    setDockOpen(true)
    setDockTab('properties')
    setDockDot(false)
    setShowPage((p) => ({ tab: 'theme', token: p.token + 1 }))
  }
  /** The toolbar (W6): tools that do not fit move, from the right, into More. New slide, Undo and Redo stay. */
  const tools: Tool[] = [
    { key: 'open', group: 'file', node: <IconButton size={32} label="Open" shortcut={keyOf('open')} icon={<IconOpen />} onClick={actions.open} /> },
    {
      key: 'newSlide',
      group: 'slide',
      stays: true,
      node: (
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
      )
    },
    { key: 'text', group: 'add', node: <Button size={32} icon={<IconText />} tooltip="Add a text box" onClick={() => insert('text')}>Text</Button> },
    { key: 'equation', group: 'add', node: <Button size={32} icon={<IconEquation />} tooltip="Add a LaTeX equation" onClick={() => insert('latex')}>Equation</Button> },
    { key: 'image', group: 'add', node: <Button size={32} icon={<IconImage />} tooltip="Add an image from your computer" onClick={actions.addImage}>Image</Button> },
    { key: 'video', group: 'add', node: <Button size={32} icon={<IconVideo />} tooltip="Add a video (mp4 or webm)" onClick={actions.addVideo}>Video</Button> },
    {
      key: 'shape',
      group: 'add',
      node: (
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
      )
    },
    { key: 'line', group: 'add', node: <IconButton size={32} label="Draw a line" icon={<IconLine />} selected={tool?.kind === 'line' && !tool.arrow} onClick={actions.addLine} /> },
    { key: 'arrow', group: 'add', node: <IconButton size={32} label="Draw an arrow" icon={<IconArrow />} selected={tool?.kind === 'line' && tool.arrow} onClick={actions.addArrow} /> },
    { key: 'undo', group: 'history', stays: true, node: <IconButton size={32} label={undoLabel(hist) ? `Undo: ${undoLabel(hist)}` : 'Undo'} shortcut={keyOf('undo')} icon={<IconUndo />} disabled={hist.past.length === 0} onClick={doUndo} /> },
    { key: 'redo', group: 'history', stays: true, node: <IconButton size={32} label={redoLabel(hist) ? `Redo: ${redoLabel(hist)}` : 'Redo'} shortcut={keyOf('redo')} icon={<IconRedo />} disabled={hist.future.length === 0} onClick={doRedo} /> },
    { key: 'design', group: 'look', node: <Button size={32} icon={<Icon of={Palette} />} tooltip="The theme: colors and fonts, in the panel on the right" onClick={openDesign}>Design</Button> },
    {
      key: 'arrange',
      group: 'look',
      node: (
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
      )
    }
  ]
  const [movedTools, setMovedTools] = useState<string[]>([])
  /** The More menu: the tools that did not fit, in the toolbar's order, with the same names. */
  const moreItems: MenuItem[] = (
    [
      ['open', { label: 'Open', icon: <IconOpen />, shortcut: keyOf('open'), onClick: actions.open }],
      ['text', { label: 'Text', icon: <IconText />, onClick: () => insert('text') }],
      ['equation', { label: 'Equation', icon: <IconEquation />, onClick: () => insert('latex') }],
      ['image', { label: 'Image', icon: <IconImage />, onClick: actions.addImage }],
      ['video', { label: 'Video', icon: <IconVideo />, onClick: actions.addVideo }],
      ['shape', { label: 'Shape', icon: <IconShape />, submenu: shapesMenu }],
      ['line', { label: 'Draw a line', icon: <IconLine />, onClick: actions.addLine }],
      ['arrow', { label: 'Draw an arrow', icon: <IconArrow />, onClick: actions.addArrow }],
      ['design', { label: 'Design', icon: <Icon of={Palette} />, onClick: openDesign }],
      ['arrange', { label: 'Arrange', icon: <IconArrange />, disabled: selectedItems.length === 0, submenu: selectedItems.length === 0 ? undefined : arrangeMenu }]
    ] as [string, MenuItem][]
  )
    .filter(([k]) => movedTools.includes(k))
    .map(([, item]) => item)

  const setSection = (i: number, name: string | null): void => {
    const s = deck.slides[i]
    if (!s) return
    execute('slides.set', { slideId: s.id, section: name }, { label: name === null ? 'Remove section' : s.section === undefined ? 'Start section' : 'Rename section' })
  }

  /** The slide's right-click list. A version being looked at cannot be changed: every item is greyed (audit I4). */
  const slideMenu = (i: number): MenuItem[] => {
    const ro = preview !== null
    return [
    { label: 'New slide', shortcut: keyOf('addSlide'), disabled: ro, onClick: () => insertSlide() },
    { label: 'Duplicate slide', shortcut: keyOf('duplicateSlide'), disabled: ro, onClick: () => slideDuplicate(i) },
    {
      label: 'Layout',
      separatorBefore: true,
      disabled: ro,
      submenu: LAYOUTS.map((l) => ({ label: l.name, disabled: deck.slides[i]?.layout === l.id, onClick: () => setLayout(i, l.id) }))
    },
    ...(deck.slides[i]?.section === undefined
      ? [{ label: 'Start a section here…', separatorBefore: true, disabled: ro, onClick: () => setSectionAsk({ slide: i, initial: '', rename: false }) }]
      : [
          { label: 'Rename section…', separatorBefore: true, disabled: ro, onClick: () => setSectionAsk({ slide: i, initial: deck.slides[i]?.section ?? '', rename: true }) },
          { label: 'Remove section', disabled: ro, onClick: () => setSection(i, null) }
        ]),
    { label: 'Move up', separatorBefore: true, disabled: ro || i === 0, onClick: () => slideMove(i, i - 1) },
    { label: 'Move down', disabled: ro || i === deck.slides.length - 1, onClick: () => slideMove(i, i + 1) },
    { label: 'Delete slide', danger: true, separatorBefore: true, disabled: ro || deck.slides.length <= 1, onClick: () => slideDelete(i) }
  ]
  }


  /** W12 A3: when the objects that came in on the click are there from the start now, the status bar says so. */
  const deleteClick = (click: number): void => {
    const r = execute('beats.remove', { slideId: realSlide.id, click })
    const n = r.ok ? r.result.fromStart.length : 0
    if (n > 0) c.setStatus({ kind: 'info', text: `Click ${click} removed. ${n === 1 ? 'Its object now shows' : `Its ${n} objects now show`} from the start.` })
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
    { label: 'Delete click', danger: true, separatorBefore: true, disabled: click > realSlide.beats.length, onClick: () => deleteClick(click) }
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
    onCommitText: finishTextEdit,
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
    // Spec A4b: what a Focus dims on the click being edited is marked (never in the show, exports or thumbnails).
    dimmedIds: MODULES_ON && editStep > 0 && !shownOpen && !trigView ? [...dimmedAt(realSlide, editStep, (id) => { const o = findObject(realSlide.components, id); return o ? objectOpacity(o) : 1 })] : undefined,
    // The ways objects take on the click being edited; bending one is one undo step. Not while a trigger is shown instead of the click.
    paths: editStep > 0 && preview === null && !shownOpen && !trigView ? { click: editStep, onPath: (itemId, path, label) => void execute('motion.update', { slideId: realSlide.id, itemId, patch: { path } }, { label }) } : undefined,
    previewId,
    onPreviewEnd: () => setPreviewId(null),
    onRelink: preview ? undefined : (src) => void relink(src),
    onCommand: (id, params, opts) => execute(id, params as never, opts ?? {}).ok,
    // W5: how a screen reader names the stage and each object. Words are never hidden behind role=img.
    slideLabel: `Slide ${index + 1}`,
    nameOf: (c) => {
      const kind = kindOf(c).label
      const words = wordsOf(c)
      const named = c.name ?? (words ? `${kind}: ${words}` : kind)
      if (c.type === 'image') return { role: 'img', label: c.name ?? (c.props.alt.trim() || 'Picture') }
      if (c.type === 'latex') return { role: 'img', label: `Equation ${c.props.latex}` }
      if (c.type === 'video') return { role: 'group', label: c.name ?? 'Video' }
      if (c.type === 'line' || c.type === 'vector' || (c.type === 'shape' && !words)) return { role: 'img', label: named }
      return { role: 'group', label: named }
    },
    onKeyFocus: (on) => setStatus((s) => (on ? { kind: 'info', text: STAGE_KEYS, lasting: true } : s?.text === STAGE_KEYS ? null : s))
  }

  const { dialogs, sheets, aiDialogs, importDialog } = sharedDialogs(c)
  // Edit or the Animation Studio (spec A4c): the Studio takes the toolbar's row, the workspace and the status bar.
  const workspace: Workspace = studio ? 'studio' : 'slides'
  const banners = (
    <>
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
      {saveStuck && saveState === 'failed' && !pres?.readOnly && (
        <Banner
          tone="warning"
          alert
          actions={
            <>
              <Button onClick={() => saveCopy('ask')}>Save a copy…</Button>
              <Button onClick={() => setAsk({ kind: 'notSaved' })}>Details</Button>
            </>
          }
        >
          SciStage cannot save this presentation. Your work is kept while the app stays open, and SciStage keeps trying.
        </Banner>
      )}
      {pres?.readOnly && (
        <Banner tone="warning" actions={<Button onClick={() => saveCopy('library')}>Save a copy to Documents\SciStage</Button>}>
          This presentation is read-only here.
        </Banner>
      )}

      {missing.length > 0 && missingBar && !preview && (
        <Banner tone="warning" actions={<><Button onClick={showMissing}>Show</Button><Button onClick={() => setMissingBar(false)}>Dismiss</Button></>}>
          {mediaBarText(missing, unreadable)}
        </Banner>
      )}
    </>
  )
  return (
    <ThemeContext.Provider value={deck.theme}>
    <MissingMediaContext.Provider value={missingSet}>
    <UnreadableMediaContext.Provider value={unreadableSet}>
    <ReportMissingContext.Provider value={reportMissing}>
    <div className="app">
      <TopBar c={c} workspace={workspace} />

      {workspace === 'studio' ? (
        <StudioBody c={c} banners={banners} />
      ) : (
      <>
      <header className="toolbar">
        <ToolbarOverflow tools={tools} order={TOOL_MOVE_ORDER} onMoved={setMovedTools} onMore={(x, y) => setMenu({ x, y, kind: 'more' })} />
      </header>

      {banners}
      <SlidesWorkspace c={c} editing={editing} />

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
      </>
      )}

      {/* One message region, always on the page, so screen readers read what is added to it (UI audit K6). */}
      <Toasts>
        {toast && <Toast>{toast}</Toast>}
        {failNote && <Toast tone="danger">{failNote}</Toast>}
        {exportNote && (
          <div className="toast-hold" onMouseEnter={() => setExportNoteHeld('pointer', true)} onMouseLeave={() => setExportNoteHeld('pointer', false)} onFocus={() => setExportNoteHeld('focus', true)} onBlur={() => setExportNoteHeld('focus', false)}>
            <Toast>
              {exportNote.text}{' '}
              <Button variant="outline" className="toast-action" onClick={() => void window.scistage.showExported(exportNote.path)}>
                Show in folder
              </Button>
            </Toast>
          </div>
        )}
        {undoNote && (
          <UndoNote
            text={undoNote.text}
            onUndo={() => {
              if (hist.present === undoNote.deck) doUndo()
              setUndoNote(null)
            }}
          />
        )}
      </Toasts>
      {dialogs}
      {sheets}
      {aiDialogs}
      {importDialog}

      {/* The drop card open (Studio switch): no mini toolbar, it would sit beside the card's object too. */}
      {miniOn && !wheel && !drop && selectedItems.length > 0 && !stageBusy && editingId === null && croppingId === null && tool === null && !preview && (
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
              : menu.kind === 'more'
                ? moreItems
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
    </UnreadableMediaContext.Provider>
    </MissingMediaContext.Provider>
    </ThemeContext.Provider>
  )
}

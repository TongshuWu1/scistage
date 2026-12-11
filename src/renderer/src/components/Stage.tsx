import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import katex from 'katex'
import { allIds, normalizeRotation, SHAPES, type ClipUse, type Component, type Deck, type Layout, type Slide } from '@core/schema'
import { clipKind } from '@core/clips'
import { badgeOf, clickCount, isVisibleAt, itemLength, leavesOn, objectAt, objectOpacity, opacityFilter, opacityOnBox, stateAt, viewAt } from '@core/motion'
import { playClick, playTrigger, type Playing, type TriggerRun } from '../motion/play'
import { clickables, clickTrigger, enteringByTrigger, openTrigger } from '@core/triggers'
import { MotionPaths } from './MotionPaths'
import { groupPath } from '@core/groups'
import { boundsOf, contains, HANDLES, hasMedia, hasRotation, intersects, moveBy, outOfGroup, resize, resizeRotated, resizeTogether, rotationOf, setBounds, snapAngle, snapMove, toLocal, unionBox, visualBounds, type Handle } from '@core/geometry'
import { CropOverlay, ImageView, MissingMediaContext, VIDEO_HELD, VideoView, VideoWaitContext, type VideoMode } from './Media'
import { LineView, ShapeView } from './Shapes'
import { RichTextView } from './RichText'
import type { Committed, RichEditor } from './RichEditor'
import { noteEditPoint } from './editPoint'
import { backgroundCss, resolveColor, resolveFont, type Background, type Theme } from '@core/theme'
import { ThemeContext, useAssetUrl, useTheme } from './Theme'
import { drawnAsHtml, HtmlSlide, isHtmlSlide } from '../html/HtmlSlide'
import { pageStateAt } from '@core/pageState'
import { HtmlEditLayer, LightHtmlObject } from '../html/HtmlEditing'
import type { HtmlTextEditor } from '../html/HtmlTextEditor'
import type { CommandId } from '@core/commands'

/** A drawing tool picked from Insert > Shape or Line: the next drag on the slide draws it. */
export type Tool = { kind: 'shape'; shape: (typeof SHAPES)[number] } | { kind: 'line'; arrow: boolean }
export type Drawn = { kind: 'shape'; shape: (typeof SHAPES)[number]; box: Layout; click?: boolean } | { kind: 'line'; arrow: boolean; points: [[number, number], [number, number]] }

/** Editing callbacks. When absent, the stage is display-only (thumbnails, presenting). */
export interface StageEditing {
  selectedIds: string[]
  /** The group the user double-clicked into, if any. Its children are then the objects being edited. */
  enteredGroupId: string | null
  editingId: string | null
  /** Characters typed on a selected shape that started text editing; added to its text. */
  editingSeed: string
  /** The in-box text editor. Passed in rather than imported, so that a display-only build (the exported player) does not contain it. */
  Editor: typeof RichEditor
  /** The text editor for text of an imported HTML deck, mounted in the text's own element. */
  HtmlEditor: typeof HtmlTextEditor
  tool: Tool | null
  onSelect: (ids: string[]) => void
  onEnterGroup: (groupId: string | null, selectIds: string[]) => void
  /** Called once when a drag or resize ends, so it is one undo step. */
  onChange: (changed: Component[], label?: string) => void
  onDraw: (drawn: Drawn) => void
  /** Double-click on anything that is not a group. */
  onStartEdit: (id: string) => void
  /** The in-box text editor closed. */
  onCommitText: (id: string, result: Committed) => void
  onContextMenu: (e: React.MouseEvent, onObject: boolean) => void
  /** The small lock on a locked selection was clicked. */
  onUnlock: (id: string) => void
  /** Something is being dragged, resized, drawn or rubber-banded on the slide (true), or that ended (false). */
  onBusy?: (busy: boolean) => void
  /** Image being cropped, if any. */
  croppingId: string | null
  /** Crop finished: box is the part to keep, frame is where the whole picture sits. */
  onCropApply: (id: string, box: Layout, frame: Layout) => void
  onCropCancel: () => void
  /** Video playing as a preview in the editor, if any. */
  previewId: string | null
  /** View > Pause Animations: CSS animations of an imported HTML deck stand still while editing. */
  pauseAnimations?: boolean
  /** Relink… on a missing picture or video. Missing files come from MissingMediaContext. */
  onRelink?: (src: string) => void
  onPreviewEnd: () => void
  /** Objects that are not on the slide at the click being edited. They are drawn faint, and can still be selected. */
  ghostIds?: string[]
  /** Leave those objects out instead. */
  hideGhosts?: boolean
  /** Objects to outline for a moment (those a click animates, while the pointer is over that click). */
  markIds?: string[]
  /** While a click is being edited: draw the ways its objects take, and let the selected one's be bent (spec A2). */
  paths?: { click: number; onPath: (itemId: string, path: NonNullable<ClipUse['path']> | null, label: string) => void }
  /**
   * Run a command on the deck (spec I: objects of an imported deck are changed by their HTML identity).
   * Commands with the same key in one gesture are one undo step. Returns whether it worked.
   */
  onCommand?: (id: CommandId, params: unknown, opts?: { label?: string; key?: string }) => boolean
  /** How a screen reader names an object (W5): its role and the name the Objects list gives it. */
  nameOf?: (c: Component) => { role: 'img' | 'group'; label: string }
  /** The slide as a screen reader names the stage, such as "Slide 2". */
  slideLabel?: string
  /** The stage got (true) or lost keyboard focus; focus from a mouse click does not count. */
  onKeyFocus?: (on: boolean) => void
  /** The pointer is over (or left: null) the hand badge of an object with a click trigger (spec A3). */
  onHandHover?: (id: string | null) => void
  /**
   * The Closed | Open pill (cleanup C2.1, spec A4 5.5): on these objects with a click trigger the hand badge
   * becomes a switch between the slide before and after the click. `openId`: the object shown open, if any.
   */
  statePill?: StatePillProps
  /** Ghosts that only the trigger shown closed brings in: drawn dashed as well as faint (C2.1). */
  triggerGhostIds?: string[]
  /** Objects a Focus has dimmed on the click being edited: a "Dimmed" mark on them (spec A4b, editor only). */
  dimmedIds?: string[]
  /** Imported objects whose hidden parts (shown when clicked) are drawn as dashed ghosts while closed (C2.1). */
  peekIds?: string[]
}

export interface StatePillProps {
  ids: string[]
  openId: string | null
  onShow: (id: string, open: boolean) => void
}

/**
 * A press on a mark drawn over an object (the pill, a hand badge) that moves on is a press on the object: the
 * same gesture starts there (a move, or a nudge in an imported layout), from where the press began. The marks
 * would otherwise make the part of a small object under them impossible to grab (C2.1, RL's cards).
 */
export function passPress(e: React.PointerEvent, target: () => Element | null, onClick?: (at: EventTarget | null) => void): void {
  if (e.button !== 0) return
  e.stopPropagation()
  e.preventDefault()
  const [x0, y0, pointerId, pointerType, pressed] = [e.clientX, e.clientY, e.pointerId, e.pointerType, e.target]
  const done = (): void => {
    window.removeEventListener('pointermove', move, true)
    window.removeEventListener('pointerup', up, true)
    window.removeEventListener('pointercancel', done, true)
  }
  const move = (m: PointerEvent): void => {
    if (Math.hypot(m.clientX - x0, m.clientY - y0) < 3) return
    done()
    const el = target()
    if (!el) return
    const init = { bubbles: true, composed: true, cancelable: true, clientX: x0, clientY: y0, screenX: m.screenX - (m.clientX - x0), screenY: m.screenY - (m.clientY - y0), button: 0, buttons: 1, pointerId, pointerType, isPrimary: true }
    el.dispatchEvent(new PointerEvent('pointerdown', init))
    // Where the pointer is now, so the object follows at once.
    el.dispatchEvent(new PointerEvent('pointermove', { ...init, clientX: m.clientX, clientY: m.clientY, screenX: m.screenX, screenY: m.screenY }))
  }
  const up = (u: PointerEvent): void => {
    done()
    if (Math.hypot(u.clientX - x0, u.clientY - y0) < 3) onClick?.(pressed)
  }
  window.addEventListener('pointermove', move, true)
  window.addEventListener('pointerup', up, true)
  window.addEventListener('pointercancel', done, true)
}

/**
 * Closed | Open on an object with a click trigger (C2.1): the same switch as Show as in the Animation tab. A press
 * that moves drags the object (passPress). On an object narrower than the pill it shows only the state it is in,
 * and a click switches it.
 */
export function StatePill({ id, pill, onHover, target }: { id: string; pill: StatePillProps; onHover?: (id: string | null) => void; target?: () => Element | null }): React.JSX.Element {
  const open = pill.openId === id
  const ref = useRef<HTMLSpanElement>(null)
  /** 0: hand, Closed and Open; 1: the hand and the state it is in; 2: the state alone. The widths seen for each. */
  const [level, setLevel] = useState(0)
  const widths = useRef<number[]>([])
  useLayoutEffect(() => {
    const el = ref.current
    const room = (el?.parentElement?.getBoundingClientRect().width ?? 0) - 8
    if (!el || room <= 0) return
    widths.current[level] = el.getBoundingClientRect().width
    if (widths.current[level]! > room && level < 2) setLevel(level + 1)
    else if (level > 0 && (widths.current[level - 1] ?? Infinity) <= room) setLevel(level - 1)
  })
  const small = level > 0
  const stop = (e: React.SyntheticEvent): void => e.stopPropagation()
  const choose = (want: boolean) => (e: React.MouseEvent) => {
    // The pointer is handled by passPress; this is the keyboard's Enter or Space.
    if (e.detail === 0) pill.onShow(id, want)
  }
  const pressed = (at: EventTarget | null): void => {
    const b = at instanceof Element ? at.closest('button[data-show]') : null
    if (small) pill.onShow(id, !open)
    else if (b) pill.onShow(id, b.getAttribute('data-show') === 'open')
  }
  return (
    <span ref={ref} className={'state-pill' + (open ? ' is-open' : '') + (small ? ' small' : '')} role="group" aria-label="Show as" onPointerDown={(e) => passPress(e, target ?? (() => ref.current?.parentElement ?? null), pressed)} onPointerUp={stop} onDoubleClick={stop} onContextMenu={stop}>
      {level < 2 && (
        <span className="sp-hand" title="Clickable in the show. Point here to see what it plays." onPointerEnter={() => onHover?.(id)} onPointerLeave={() => onHover?.(null)}>
          <HandIcon />
        </span>
      )}
      {small ? (
        <button type="button" className="on" data-show={open ? 'open' : 'closed'} title={open ? 'Shown open: click to show it closed' : 'Shown closed: click to show it open'} onClick={(e) => e.detail === 0 && pill.onShow(id, !open)}>
          {open ? 'Open' : 'Closed'}
        </button>
      ) : (
        <>
          <button type="button" className={open ? '' : 'on'} data-show="closed" aria-pressed={!open} title="Show it as it is before the click (Esc)" onClick={choose(false)}>
            Closed
          </button>
          <button type="button" className={open ? 'on' : ''} data-show="open" aria-pressed={open} title="Show it as it is after the click: changes you make then happen when it is clicked" onClick={choose(true)}>
            Open
          </button>
        </>
      )}
    </span>
  )
}

interface Drag {
  /** move = the whole selection; a handle = resize one object; p0/p1 = one end of a line; rotate = turn one object. */
  mode: 'move' | Handle | 'p0' | 'p1' | 'rotate'
  startX: number
  startY: number
  origs: Component[]
  cur: Component[]
  moved: boolean
  guidesX: number[]
  guidesY: number[]
  /** While rotating: the object's centre on the slide and the direction from it to the pointer at the start, in degrees. */
  pivot?: { x: number; y: number; angle: number }
  /** While rotating: the angle shown next to the pointer. */
  label?: { x: number; y: number; text: string }
  /** Resizing several objects at once: the box around them when the drag began. */
  together?: Layout
}

/** The CSS for an object's turn. A property of its own, so it does not fight with translate or scale. */
const turned = (c: Component): React.CSSProperties => (rotationOf(c) === 0 ? {} : { rotate: `${rotationOf(c)}deg` })
/** An object's own opacity, for every object but shapes and images (which draw theirs on their look): see objectOpacity. */
const dimmed = (c: Component): React.CSSProperties => (opacityOnBox(c) && objectOpacity(c) < 1 ? { filter: opacityFilter(objectOpacity(c)) } : {})

/** A place and size on the slide, or a change of one. */
export interface Box { x: number; y: number; w: number; h: number }
/** The smallest the recording frame gets, in slide pixels. */
const RECORD_MIN = 8

/** The right button inside a text box being typed in belongs to the text. */
const inEditedText = (t: EventTarget): boolean => t instanceof Element && t.closest('[contenteditable=true]') !== null

/** Which way each resize handle points, clockwise from straight up. */
const HANDLE_ANGLE: Record<Handle, number> = { n: 0, ne: 45, e: 90, se: 135, s: 180, sw: 225, w: 270, nw: 315 }
const RESIZE_CURSORS = ['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize'] as const
/** The resize cursor for a handle on an object turned by r degrees. */
export const handleCursor = (h: Handle, r: number): string => RESIZE_CURSORS[(((Math.round((HANDLE_ANGLE[h] + r) / 45) % 4) + 4) % 4)]!

interface Rubber {
  x0: number
  y0: number
  x1: number
  y1: number
  shift: boolean
}

const boxOf = (r: Rubber): Layout => ({ x: Math.min(r.x0, r.x1), y: Math.min(r.y0, r.y1), w: Math.abs(r.x1 - r.x0), h: Math.abs(r.y1 - r.y0) })

/** A plain colour that stands for a slide's background: its colour, a gradient's first colour, or the theme's background. */
function paperOf(own: Background, theme: Theme): string {
  const bg = own.kind === 'theme' ? theme.background : own
  return bg.kind === 'color' ? resolveColor(bg.color, theme) : bg.kind === 'gradient' ? resolveColor(bg.from, theme) : theme.colors.background
}

/**
 * Renders one slide on a fixed logical canvas (e.g. 1920x1080), scaled to fit
 * its container. The same component is used for editing, thumbnails and presenting.
 */
/** The corner of an object, for the ring around it when it can be clicked in the show (spec A3). */
function ringRadius(c: Component): string {
  if (c.type === 'shape' && c.props.shape === 'ellipse') return '50%'
  if (c.type === 'shape' && c.props.shape === 'roundRect') return `${Math.min(c.props.radius, c.layout.w / 2, c.layout.h / 2)}px`
  if (c.type === 'image' || c.type === 'video') return `${c.props.radius}px`
  return '0'
}

/** The small hand next to an object with a click trigger (spec A3): it can be clicked in the show. */
export function HandBadge(): React.JSX.Element {
  return (
    <span className="hand-badge" title="Clickable in the show" aria-hidden="true">
      <HandIcon />
    </span>
  )
}

/** The hand drawn in the badge. */
export function HandIcon(): React.JSX.Element {
  return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M22 14a8 8 0 0 1-8 8" />
        <path d="M18 11v-1a2 2 0 0 0-2-2a2 2 0 0 0-2 2" />
        <path d="M14 10V9a2 2 0 0 0-2-2a2 2 0 0 0-2 2v1" />
        <path d="M10 9.5V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v10" />
        <path d="M18 11a2 2 0 1 1 4 0v3a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />
      </svg>
  )
}

/** A mode of the editor that changes what an edit means, for the banner over the slide. */
export interface EditMode {
  /** Which mode: its colour follows the frame around the slide (blue for a click, violet for a trigger). */
  kind: 'click' | 'trigger' | 'held'
  /** Shown before the name, such as the recording note while a clip is open at a held moment. */
  lead?: React.ReactNode
  /** "Click 2", "Shown open: Card clicked". */
  name: string
  /** What an edit does here, in a few words. */
  says?: string
  /** The button, saying where it goes: "Back to Start", "Show closed". */
  backLabel: string
  /** More about where it goes, for its tooltip. */
  backTip: string
  back: () => void
}

export function Stage(props: {
  deck: Deck
  slide: Slide
  /** 1-based number shown in the footer when deck.footer.number is on. */
  number: number
  /** The click the slide is shown after (0 = as it opens); null = the editor, or the slide after its last click (thumbnails). */
  step: number | null
  /** The click shown just before, when the show moved forward by one click on this slide: the animations of `step` then play. */
  fromStep?: number | null
  /** The saved slide, when `slide` is the view of a click in the editor (objects as they are after that click). */
  home?: Slide
  /**
   * With `fromStep`: instead of simply playing the click, hold its animations at `ms` after the click
   * (the timeline's playhead), or let them run on from there. A new token asks again for the same moment.
   */
  moment?: { ms: number; run: boolean; token: number }
  /** Shown on the top-left corner of the slide, where the editor has its click label: what a display-only stage is showing, and the way back. */
  /**
   * A mode that changes what an edit means (a click, a trigger shown open, the playhead holding a moment):
   * a banner on the slide's top-left corner names it and offers the way back (cleanup C1.3).
   */
  mode?: EditMode
  /**
   * Recording (spec A2, 3.2), while a moment is held: this object can be moved where it is at that moment.
   * `onMove` gets how far the object is from where the slide draws it without its animation, and how far
   * it was moved, both in slide pixels.
   */
  record?: { id: string; onChange: (offset: Box, by: Box) => void }
  editing?: StageEditing
  /** Show videos as a still picture even in a slide show. Used by the presenter view; only the audience screen plays them. */
  stillVideos?: boolean
  /** The audience's slide in a show (spec A3): objects with a click trigger can be clicked, and the slide's open trigger plays. */
  triggers?: boolean
  /**
   * With `triggers`, in a show's windows (spec A3, W13): the presses of click triggers on this click, in order,
   * shared by every window. A press here goes to `onPress` and plays when it comes back in `presses`, so the
   * presenter's Now and the audience agree. Mounted with presses already made, the stage shows where they ended.
   */
  presses?: readonly string[]
  onPress?: (id: string) => void
  /** Mark objects with a click trigger with a small hand (the presenter view's current slide). */
  handBadges?: boolean
  /** Draw objects that only a click trigger brings in hidden, as the audience sees them (the presenter's next-slide preview). */
  asInShow?: boolean
  /**
   * A picture of the slide as the audience sees it, drawn in place of the objects (the presenter's Now on a deck
   * with code, cleanup C3.3). The objects stay, unseen, so the hand badges keep their places.
   */
  live?: React.ReactNode
}): React.JSX.Element {
  const { deck, slide, editing, number } = props
  const step = editing ? null : (props.step ?? clickCount(slide))
  const playing = step !== null && step > 0 && props.fromStep === step - 1
  const { width, height } = deck.canvas
  const theme = deck.theme
  const assetUrl = useAssetUrl()
  const outer = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  /** Esc with nothing selected lets the next Tab leave the stage (W5). Any other key or a click takes it back. */
  const [released, setReleased] = useState(false)
  /**
   * Text editing was started from the keyboard on the stage (Enter, F2, or a letter typed on a shape): when it ends,
   * focus comes back to the stage. A key on the stage just before editing starts is what says so.
   */
  const returnFocus = useRef(false)
  const lastStageKey = useRef(0)
  const editingNow = editing?.editingId ?? null
  useEffect(() => {
    if (editingNow !== null) returnFocus.current = performance.now() - lastStageKey.current < 500
    else if (returnFocus.current) {
      returnFocus.current = false
      outer.current?.focus()
    }
  }, [editingNow])
  const [scale, setScale] = useState(0.5)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [marquee, setMarquee] = useState<Rubber | null>(null)
  /** W10.1: while a "grow" text box is typed in, its height follows the text (the deck gets it when the edit ends). */
  const [liveHeight, setLiveHeight] = useState<{ id: string; h: number } | null>(null)
  const editingId = editing?.editingId ?? null
  useEffect(() => setLiveHeight(null), [editingId])
  const [drawing, setDrawing] = useState<Rubber | null>(null)
  /** A locked object was pressed: a click selects it, a drag from it draws a selection box as if the slide were empty there. */
  const pressedLocked = useRef<string | null>(null)
  /** The last plain click on a locked object, to tell a double-click (see finishMarquee). */
  const lockedClick = useRef<{ id: string; at: number } | null>(null)
  const missingMedia = useContext(MissingMediaContext)
  /** Objects that left on the click being played and whose leaving is over. */
  const [left, setLeft] = useState<{ key: string; ids: string[] }>({ key: '', ids: [] })
  const playKey = `${slide.id}:${step}`
  const busy = drag !== null || marquee !== null || drawing !== null
  const onBusy = editing?.onBusy
  useEffect(() => onBusy?.(busy), [busy, onBusy])

  useLayoutEffect(() => {
    const el = outer.current
    if (!el) return
    const fit = (): void => setScale(Math.max(0.01, Math.min(el.clientWidth / width, el.clientHeight / height)))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [width, height])

  // Play the click. React has drawn the slide as it is after it; the animations lead there.
  const themeRef = useRef(theme)
  themeRef.current = theme
  const slideRef = useRef(slide)
  slideRef.current = slide
  const libRef = useRef(deck)
  libRef.current = deck
  const moment = useRef(props.moment)
  moment.current = props.moment
  const playingRef = useRef<Playing | null>(null)
  // The objects of an imported HTML slide are drawn one step after the stage itself; the click plays once they are there.
  const pageMode = isHtmlSlide(deck, slide)
  const [pageDrawn, setPageDrawn] = useState(false)
  const onPageDrawn = useCallback(() => setPageDrawn(true), [])
  useLayoutEffect(() => {
    if (!playing || step === null || !stageRef.current || (pageMode && !pageDrawn)) return
    setLeft({ key: playKey, ids: [] })
    // Held by the timeline's playhead, a leaving object stays drawn: the playhead may go back.
    const held = moment.current !== undefined
    const now = playClick(stageRef.current, slideRef.current, step, themeRef.current, libRef.current, (id, atOnce) => (!held || atOnce) && setLeft((l) => (l.key === playKey ? { key: playKey, ids: [...l.ids, id] } : l)))
    playingRef.current = now
    const m = moment.current
    if (m) (m.run ? now.runFrom : now.hold)(m.ms)
    return () => {
      playingRef.current = null
      now.stop()
    }
  }, [playing, playKey, step, pageMode, pageDrawn])
  // The timeline's playhead: hold the click's animations at a moment, or let them run on from it.
  useLayoutEffect(() => {
    const m = moment.current
    if (m && playingRef.current) (m.run ? playingRef.current.runFrom : playingRef.current.hold)(m.ms)
  }, [props.moment?.ms, props.moment?.run, props.moment?.token])

  // Recording: a frame around the object where the held moment draws it, to move it by.
  // `offset` = how far the animation has its place and size from the object's own; `k` = how much it is scaled;
  // `sized` = it can be resized here (not a line, and not turned at this moment).
  const [recFrame, setRecFrame] = useState<(Box & { offset: Box; k: { x: number; y: number }; sized: boolean }) | null>(null)
  const recDrag = useRef<{ x: number; y: number; handle: Handle | 'move' } | null>(null)
  const [recDragging, setRecDragging] = useState(false)
  // Esc during a recording drag cancels it and writes nothing, as a drag on the slide does. Undo and redo are held
  // back until the drag ends (they cancel it too), so no key is written on top of an undone step.
  useEffect(() => {
    if (!recDragging) return
    const onKey = (e: KeyboardEvent): void => {
      const undoRedo = (e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key)
      if (e.key !== 'Escape' && !undoRedo) return
      e.preventDefault()
      e.stopPropagation()
      recDrag.current = null
      setRecBy(null)
      setRecDragging(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [recDragging])
  /** The drag so far, as a change of the frame. */
  const [recBy, setRecBy] = useState<Box | null>(null)
  const recordId = props.record?.id
  useLayoutEffect(() => {
    if (!recordId || !props.moment || props.moment.run) return setRecFrame(null)
    // Measured a frame later: the animations are made and held in the effects above.
    const frame = requestAnimationFrame(() => {
      const stage = stageRef.current
      const el = stage?.querySelector<HTMLElement>(`:scope > .comp[data-id="${CSS.escape(recordId)}"]`)
      if (!stage || !el) return setRecFrame(null)
      const [r, s0] = [el.getBoundingClientRect(), stage.getBoundingClientRect()]
      const k = s0.width / stage.offsetWidth
      const box = { x: (r.left - s0.left) / k, y: (r.top - s0.top) / k, w: r.width / k, h: r.height / k }
      // Where the slide draws it without the animation: the object's own place. Not read from the element,
      // whose left and top are themselves animated by a move.
      const drawn = shownRef.current.find((c) => c.id === recordId)
      if (!drawn) return setRecFrame(null)
      const b = boundsOf(drawn)
      // Its width and height as animated, before any scaling or turning (both happen around its middle).
      const cs = getComputedStyle(el)
      const [w, h] = [parseFloat(cs.width), parseFloat(cs.height)]
      const [kx = 1, ky = kx] = cs.scale === 'none' ? [] : cs.scale.split(' ').map(Number)
      const offset = { x: box.x + box.w / 2 - w / 2 - b.x, y: box.y + box.h / 2 - h / 2 - b.y, w: w - b.w, h: h - b.h }
      const sized = drawn.type !== 'line' && (cs.rotate === 'none' || parseFloat(cs.rotate) % 180 === 0) && kx > 0 && ky > 0
      setRecFrame({ ...box, offset, k: { x: kx, y: ky }, sized })
    })
    return () => cancelAnimationFrame(frame)
  }, [recordId, props.moment?.ms, props.moment?.run, props.moment?.token, playKey, pageDrawn])

  const [htmlHost, setHtmlHost] = useState<HTMLDivElement | null>(null)

  // ---- triggers in the show (spec A3)
  const interactiveTriggers = !editing && !!props.triggers && step !== null
  /** Objects with a click trigger on this click, and objects a trigger brings in (drawn hidden until then). */
  const clickIds = interactiveTriggers || (!editing && props.handBadges && step !== null) ? clickables(slide, step ?? 0).map((c) => c.id) : []
  const clickKey = clickIds.join(' ')
  const waiting = interactiveTriggers || (!editing && props.asInShow && step !== null) ? enteringByTrigger(slide, step!) : []
  /**
   * Videos a trigger brings in start when their entrance is over, as on a click (cleanup D7). They waited paused
   * (VIDEO_HELD) since the slide was drawn. The answer stops them again: the trigger closed or was cancelled.
   */
  const startEntering = (items: readonly ClipUse[], now = false): (() => void) => {
    const timers: ReturnType<typeof setTimeout>[] = []
    const videos: HTMLVideoElement[] = []
    for (const item of items) {
      const c = slideRef.current.components.find((x) => x.id === item.target)
      if (c?.type !== 'video' || clipKind(item.clip) !== 'enter') continue
      const v = stageRef.current?.querySelector<HTMLVideoElement>(`.comp[data-id="${CSS.escape(c.id)}"] video`)
      if (!v) continue
      videos.push(v)
      v.currentTime = c.props.start
      if (c.props.autoplay) timers.push(setTimeout(() => void v.play().catch(() => undefined), now ? 0 : item.at + itemLength(item, libRef.current)))
    }
    return () => {
      for (const t of timers) clearTimeout(t)
      for (const v of videos) v.pause()
    }
  }
  const runs = useRef(new Map<string, { run: TriggerRun; open: boolean; videos: () => void }>())
  const reduced = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  // Another click, or another slide: every click trigger closes at once, with no animation.
  useLayoutEffect(() => {
    const all = runs.current
    return () => {
      for (const r of all.values()) {
        r.run.cancel()
        r.videos()
      }
      all.clear()
    }
  }, [playKey])
  // The slide's open trigger plays when the slide opens, and loops across its clicks until the slide is left.
  const opener = interactiveTriggers ? openTrigger(slide) : null
  useLayoutEffect(() => {
    if (!opener || !stageRef.current || (pageMode && !pageDrawn)) return
    const loops = reduced() || opener.loop === false ? 1 : opener.loop === true ? Infinity : opener.loop
    const run = playTrigger(stageRef.current, slideRef.current, step ?? 0, opener.items, themeRef.current, libRef.current, loops)
    const videos = startEntering(opener.items)
    return () => {
      run.cancel()
      videos()
    }
    // Keyed on the slide, not the click: a loop keeps going while the presenter clicks through the slide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opener?.id, slide.id, pageMode, pageDrawn])
  /** The presenter clicked (or pressed Enter on) an object with a click trigger. */
  const pressTrigger = (id: string, instant = false): void => {
    const t = clickTrigger(slide, id)
    const stageEl = stageRef.current
    if (!t || !stageEl || step === null) return
    const atOnce = instant || reduced()
    const had = runs.current.get(id)
    if (t.mode === 'toggle' && had) {
      // Open → close, closing → open again: from wherever it is now, never queued.
      had.open = !had.open
      if (atOnce) {
        if (had.open) {
          had.run.finishNow()
          had.videos = startEntering(t.items, true)
        } else {
          had.run.cancel()
          had.videos()
          runs.current.delete(id)
        }
        return
      }
      followRing()
      // Closing: its videos stop at once; opening again: they start again when they are in.
      had.videos()
      if (had.open) had.videos = startEntering(t.items)
      void had.run.reverse().then(() => {
        if (runs.current.get(id) === had && !had.open) {
          had.run.cancel()
          runs.current.delete(id)
          measureRing()
        }
      })
      return
    }
    had?.run.cancel()
    had?.videos()
    const run = playTrigger(stageEl, slide, step, t.items, theme, deck)
    if (atOnce) run.finishNow()
    runs.current.set(id, { run, open: true, videos: startEntering(t.items, atOnce) })
    followRing()
  }
  /** Shared presses (W13): how many of this click's presses this stage has played. A new click starts again at 0. */
  const played = useRef<{ key: string; n: number } | null>(null)
  const presses = props.presses
  useLayoutEffect(() => {
    if (!interactiveTriggers || !stageRef.current || (pageMode && !pageDrawn)) return
    const list = presses ?? []
    const first = played.current?.key !== playKey
    if (!first && list.length < played.current!.n) {
      // Cleared without a move (back from the end page): every trigger closes at once, as on a move.
      for (const r of runs.current.values()) {
        r.run.cancel()
        r.videos()
      }
      runs.current.clear()
    }
    if (first || list.length < played.current!.n) played.current = { key: playKey, n: 0 }
    const from = played.current!.n
    // Presses made before this stage was drawn: straight to where they ended. Later ones play.
    for (let i = from; i < list.length; i++) pressTrigger(list[i]!, first)
    played.current!.n = list.length
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presses, playKey, pageMode, pageDrawn, interactiveTriggers])
  /** The trigger object under a click or key press, in SciStage's layer or in an imported slide's page. */
  const triggerOf = (e: React.SyntheticEvent): string | null => {
    for (const n of e.nativeEvent.composedPath()) {
      if (!(n instanceof Element)) continue
      const id = n.getAttribute('data-trigger') ?? (n.hasAttribute('data-ss-trigger') ? n.getAttribute('data-ss-id') : null)
      if (id && clickIds.includes(id)) return id
      if (n === stageRef.current) break
    }
    return null
  }
  /**
   * The ring around a clickable object of an imported slide's page, under the pointer or with keyboard focus.
   * Drawn over the page, never on the deck's own element, so the deck's shadow and outline stay its own.
   */
  const [pageRing, setPageRing] = useState<{ x: number; y: number; w: number; h: number; r: string } | null>(null)
  /** The page element the ring is around. Only one at a time, so following it is cheap. */
  const ringEl = useRef<Element | null>(null)
  const measureRing = useCallback((): void => {
    const el = ringEl.current
    const stageEl = stageRef.current
    if (!el || !stageEl || !el.isConnected) return
    const a = el.getBoundingClientRect()
    const b = stageEl.getBoundingClientRect()
    const k = width / b.width
    const next = { x: (a.left - b.left) * k, y: (a.top - b.top) * k, w: a.width * k, h: a.height * k, r: getComputedStyle(el).borderRadius }
    setPageRing((p) => (p && p.x === next.x && p.y === next.y && p.w === next.w && p.h === next.h && p.r === next.r ? p : next))
  }, [width])
  /** Follow the element frame by frame while something animates it (a transform fires no ResizeObserver). */
  const ringLoop = useRef(0)
  const followRing = useCallback((): void => {
    if (ringLoop.current) return
    const step = (): void => {
      measureRing()
      const el = ringEl.current
      const moving = !!el && el.isConnected && el.getAnimations().some((a) => a.playState === 'running')
      ringLoop.current = moving ? requestAnimationFrame(step) : 0
    }
    ringLoop.current = requestAnimationFrame(step)
  }, [measureRing])
  const ringFor = (e: React.SyntheticEvent): void => {
    if (!pageMode || !interactiveTriggers) return
    const el = e.nativeEvent.composedPath().find((n): n is Element => n instanceof Element && n.hasAttribute('data-ss-trigger')) ?? null
    if (el === ringEl.current) return
    ringEl.current = el
    if (!el) return setPageRing(null)
    measureRing()
    followRing()
  }
  const dropRing = (): void => {
    ringEl.current = null
    setPageRing(null)
  }
  const ringShown = pageRing !== null
  // While the ring shows, its element may change size (a card that opens under the pointer).
  useEffect(() => {
    const el = ringEl.current
    if (!ringShown || !el) return
    const ro = new ResizeObserver(() => {
      measureRing()
      followRing()
    })
    ro.observe(el)
    return () => {
      ro.disconnect()
      cancelAnimationFrame(ringLoop.current)
      ringLoop.current = 0
    }
  }, [ringShown, measureRing, followRing])
  // Objects of an imported slide are drawn by the page: mark the clickable ones there.
  useLayoutEffect(() => {
    const root = htmlHost?.shadowRoot
    if (!root || clickIds.length === 0 || !interactiveTriggers) return
    // The deck's own tabindex and role (an imported card may already be a button) are put back afterwards.
    const marked: { el: Element; had: (string | null)[] }[] = []
    const attrs = ['data-ss-trigger', 'tabindex', 'role']
    for (const id of clickIds) {
      const el = root.querySelector(`[data-ss-id="${CSS.escape(id)}"]`)
      if (!el) continue
      marked.push({ el, had: attrs.map((a) => el.getAttribute(a)) })
      el.setAttribute('data-ss-trigger', '')
      el.setAttribute('tabindex', '0')
      el.setAttribute('role', 'button')
    }
    return () => {
      for (const { el, had } of marked) attrs.forEach((a, i) => (had[i] === null ? el.removeAttribute(a) : el.setAttribute(a, had[i]!)))
    }
    // Only when what can be clicked changes: taking tabindex off for a moment would take keyboard focus away.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [htmlHost, clickKey, interactiveTriggers, pageDrawn, slide.id, step])

  /** Is this object on its way out: it leaves on the click being played, and its leaving is not over yet? */
  const leaving = (id: string): boolean => playing && step !== null && leavesOn(slide, id) === step && isVisibleAt(slide, id, step - 1) && !(left.key === playKey && left.ids.includes(id))
  /** What a display-only stage draws: the objects after the click, and while a click plays also those that are leaving. */
  const shown: Component[] =
    step === null
      ? slide.components
      : !playing
        ? stateAt(slide, step)
        : slide.components.flatMap((c) => {
            if (isVisibleAt(slide, c.id, step)) return [objectAt(slide, c.id, step)!]
            return leaving(c.id) ? [objectAt(slide, c.id, step - 1)!] : []
          })
  const shownRef = useRef(shown)
  shownRef.current = shown

  /** With triggers: objects a trigger brings in are drawn too (hidden), in the slide's order, as they will be once in. */
  const drawnList: Component[] =
    waiting.length === 0
      ? shown
      : slide.components.flatMap((c) => {
          const s = shown.find((x) => x.id === c.id)
          if (s) return [s]
          return waiting.includes(c.id) ? [objectAt(slide, c.id, step!) ?? c] : []
        })

  // Inside a group, positions are relative to the group's corner: "origin" converts to slide positions.
  /** Slides of an imported HTML deck are drawn in a shadow root (spec I); SciStage's own objects on them are drawn on top. */
  const htmlMode = pageMode
  /** What the HTML layer draws at this click (shared with the exported page's player). */
  const page = htmlMode ? pageStateAt(slide, step, { leaving, waiting, home: props.home ?? slide }) : null
  const htmlView = page?.view ?? slide
  // Groups can sit inside groups; `path` is the chain from the slide down to the group being edited.
  // A group drawn by the HTML layer is edited there, so SciStage's own layer stays at slide level.
  const entered = editing?.enteredGroupId ? groupPath(slide, editing.enteredGroupId) : []
  const path = htmlMode && entered.some((g) => drawnAsHtml(g)) ? [] : entered
  const scope = path.length > 0 ? path[path.length - 1]! : null
  const origin = path.reduce((o, g) => ({ x: o.x + g.layout.x, y: o.y + g.layout.y }), { x: 0, y: 0 })
  /** Inside a turned group everything is drawn and dragged in the group's own, turned frame. */
  const scopeTurn = path.reduce((r, g) => r + g.rotation, 0)
  /** An object of the current scope as it sits on the slide. */
  const onSlide = (c: Component): Component => path.reduceRight<Component>((k, g) => outOfGroup(g, k), c)
  const items = (scope ? scope.children : slide.components).filter((c) => !htmlMode || !drawnAsHtml(c))
  const selectedIds = editing?.selectedIds ?? []
  /** The objects Tab visits, in Objects-list order (top first): those a click can select now. */
  const tabOrder = editing ? [...items].reverse().filter((c) => !c.hidden && c.id !== editing.croppingId && !(!scope && editing.hideGhosts && editing.ghostIds?.includes(c.id))) : []
  /**
   * Keys on the stage itself (W5): Tab and Shift+Tab step through the objects and select them, and leave the stage
   * after the last (or before the first) one; Esc with nothing selected lets the next Tab leave; Enter goes into a group.
   * Everything else (Delete, arrows, Enter on text, Ctrl+C…) is the window's, as before.
   */
  const stageKey = (e: React.KeyboardEvent): void => {
    if (!editing || e.target !== outer.current) return
    lastStageKey.current = performance.now()
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (released) return
      const last = selectedIds[selectedIds.length - 1]
      const at = last === undefined ? -1 : tabOrder.findIndex((c) => c.id === last)
      const next = at === -1 ? (e.shiftKey ? tabOrder.length - 1 : 0) : at + (e.shiftKey ? -1 : 1)
      const c = tabOrder[next]
      if (!c) return
      e.preventDefault()
      e.stopPropagation()
      editing.onSelect([c.id])
      return
    }
    if (e.key === 'Escape') {
      setReleased(selectedIds.length === 0)
      return
    }
    setReleased(false)
    const one = selectedIds.length === 1 ? items.find((c) => c.id === selectedIds[0]) : undefined
    if (e.key === 'Enter' && !e.ctrlKey && !e.altKey && !e.shiftKey && one?.type === 'group') {
      e.preventDefault()
      e.stopPropagation()
      editing.onEnterGroup(one.id, [])
      return
    }
  }
  const describedBy = 'Tab moves between objects. Esc, then Tab, leaves.'

  /** Pointer position in slide pixels. */
  const slidePoint = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const r = stageRef.current!.getBoundingClientRect()
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale }
  }

  const begin = (e: React.PointerEvent, c: Component, mode: Drag['mode']): void => {
    if (!editing || e.button !== 0) return
    if (mode === 'move' && c.locked) {
      // Not stopped here: the press goes on to the slide, which starts a selection box. See finishMarquee.
      pressedLocked.current = c.id
      return
    }
    e.stopPropagation()
    let origs = [c]
    if (mode === 'move') {
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        // Shift- or Ctrl-click adds to the selection, or takes it out again.
        editing.onSelect(selectedIds.includes(c.id) ? selectedIds.filter((id) => id !== c.id) : [...selectedIds, c.id])
        return
      }
      // Locked objects in the selection stay where they are.
      if (selectedIds.includes(c.id)) origs = items.filter((i) => selectedIds.includes(i.id) && !i.locked)
      else editing.onSelect([c.id])
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    let pivot: Drag['pivot']
    if (mode === 'rotate') {
      const b = boundsOf(onSlide(c))
      const p = slidePoint(e)
      const x = b.x + b.w / 2
      const y = b.y + b.h / 2
      pivot = { x, y, angle: (Math.atan2(p.y - y, p.x - x) * 180) / Math.PI }
    }
    setDrag({ mode, startX: e.clientX, startY: e.clientY, origs, cur: origs, moved: false, guidesX: [], guidesY: [], pivot })
  }

  const move = (e: React.PointerEvent): void => {
    if (!drag) return
    const sx = (e.clientX - drag.startX) / scale
    const sy = (e.clientY - drag.startY) / scale
    // Ignore tiny movements so a plain click does not shift the object.
    if (!drag.moved && Math.hypot(sx, sy) * scale < 3) return
    // The movement as the scope sees it: the same as on the slide unless the user is inside a turned group.
    const { dx, dy } = toLocal(sx, sy, scopeTurn)
    const first = drag.origs[0]!
    if (drag.mode === 'move') {
      const mx = Math.round(dx)
      const my = Math.round(dy)
      // Hold Alt to move freely without snapping. Inside a turned group the guides would not line up with anything, so there are none.
      if (e.altKey || scopeTurn !== 0) {
        setDrag({ ...drag, moved: true, cur: drag.origs.map((o) => moveBy(o, mx, my)), guidesX: [], guidesY: [] })
        return
      }
      // The selection moves as one box (the box you see, also for turned objects), which snaps to the slide and to the objects that are not moving.
      const u = unionBox(drag.origs.map(visualBounds))
      const raw = { x: u.x + origin.x + mx, y: u.y + origin.y + my, w: u.w, h: u.h }
      const ids = drag.origs.map((o) => o.id)
      const others = items.filter((c) => !ids.includes(c.id)).map((c) => ({ ...visualBounds(c), x: visualBounds(c).x + origin.x, y: visualBounds(c).y + origin.y }))
      const snapped = snapMove(raw, others, deck.canvas, 8 / scale)
      // Only a direction that snapped takes the snapped position, so that an unsnapped move stays on whole pixels.
      const tx = snapped.guidesX.length > 0 ? Math.round((snapped.layout.x - (u.x + origin.x)) * 100) / 100 : mx
      const ty = snapped.guidesY.length > 0 ? Math.round((snapped.layout.y - (u.y + origin.y)) * 100) / 100 : my
      setDrag({ ...drag, moved: true, cur: drag.origs.map((o) => moveBy(o, tx, ty)), guidesX: snapped.guidesX, guidesY: snapped.guidesY })
    } else if (drag.mode === 'rotate') {
      if (first.type === 'line' || !drag.pivot) return
      const p = slidePoint(e)
      const raw = first.rotation + (Math.atan2(p.y - drag.pivot.y, p.x - drag.pivot.x) * 180) / Math.PI - drag.pivot.angle
      let r = normalizeRotation(Math.round(raw))
      // Shift turns in steps of 15 degrees. Otherwise the angle sticks to upright and the quarter turns; Alt turns sticking off.
      if (e.shiftKey) r = normalizeRotation(Math.round(raw / 15) * 15)
      else if (!e.altKey) for (const t of [0, 90, 180, 270, 360]) if (Math.abs(r - t) <= 3) r = t % 360
      setDrag({ ...drag, moved: true, cur: [{ ...first, rotation: r }], guidesX: [], guidesY: [], label: { x: p.x, y: p.y, text: `${r}°` } })
    } else if (drag.mode === 'p0' || drag.mode === 'p1') {
      if (first.type !== 'line') return
      const i = drag.mode === 'p0' ? 0 : 1
      const fixed = first.props.points[1 - i]!
      let p: [number, number] = [Math.round(first.props.points[i]![0] + dx), Math.round(first.props.points[i]![1] + dy)]
      // Shift keeps the line at a multiple of 45 degrees.
      if (e.shiftKey) p = snapAngle(fixed, p)
      const points: [[number, number], [number, number]] = i === 0 ? [p, fixed] : [fixed, p]
      setDrag({ ...drag, moved: true, cur: [{ ...first, props: { ...first.props, points } }] })
    } else if (drag.together) {
      // Several objects: the box around them is resized and everything in it scales along, as in a group.
      // Turned objects only scale in proportion (corners only); pictures and video keep their shape unless Shift is held.
      const keep = drag.origs.some(hasRotation) ? true : drag.origs.some(hasMedia) ? !e.shiftKey : e.shiftKey
      const to = resize(drag.together, drag.mode as Handle, dx, dy, keep)
      setDrag({ ...drag, moved: true, cur: resizeTogether(drag.origs, drag.together, to), guidesX: [], guidesY: [] })
    } else {
      // Pictures and video keep their shape unless Shift is held; for everything else Shift keeps it.
      // A group with anything turned in it always keeps its shape: stretching it one way would skew what is inside.
      const keep = proportionalOnly(first) ? true : hasMedia(first) ? !e.shiftKey : e.shiftKey
      setDrag({ ...drag, moved: true, cur: [setBounds(first, resizeRotated(boundsOf(first), rotationOf(first), drag.mode, dx, dy, keep))], guidesX: [], guidesY: [] })
    }
  }

  /** A handle of the box around several selected objects was pressed. */
  const beginTogether = (e: React.PointerEvent, handle: Handle, origs: Component[]): void => {
    if (!editing || e.button !== 0) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    setDrag({ mode: handle, startX: e.clientX, startY: e.clientY, origs, cur: origs, moved: false, guidesX: [], guidesY: [], together: unionBox(origs.map(visualBounds)) })
  }

  /**
   * W10.1, a text box that follows its text ("grow"): a top or bottom handle sets a height the person chose, so the box
   * stops following ("Do nothing", in the same undo step); a side handle keeps it, and the height fits the new width.
   */
  const afterResize = (c: Component, handle: Handle): Component => {
    if (c.type !== 'text' || c.props.autofit !== 'grow') return c
    if (handle.includes('n') || handle.includes('s')) return { ...c, props: { ...c.props, autofit: 'none' } }
    // The text is drawn at the new width while the handle is held, so its height there is the one to take.
    const rt = outer.current?.querySelector<HTMLElement>(`.comp[data-id="${CSS.escape(c.id)}"] .rt`)
    return rt ? setBounds(c, { ...boundsOf(c), h: Math.max(20, Math.ceil(rt.scrollHeight + c.props.padding.t + c.props.padding.b)) }) : c
  }
  const end = (): void => {
    if (!drag) return
    const resized = drag.mode !== 'move' && drag.mode !== 'rotate' && drag.mode !== 'p0' && drag.mode !== 'p1'
    const cur = resized ? drag.cur.map((c) => afterResize(c, drag.mode as Handle)) : drag.cur
    // Named for what the hand did, in the undo list and in Claude's answers ("Move", not "Change objects").
    if (drag.moved) editing?.onChange(cur, drag.mode === 'rotate' ? 'Rotate' : drag.mode === 'move' ? 'Move' : drag.mode === 'p0' || drag.mode === 'p1' ? undefined : 'Resize')
    setDrag(null)
  }

  const proportionalOnly = (c: Component): boolean => c.type === 'group' && hasRotation(c)

  /** The object as it should be drawn right now: mid-drag if it is being dragged, as tall as its text while typed in. */
  const live = (c: Component): Component => {
    const d = drag?.cur.find((x) => x.id === c.id) ?? c
    return liveHeight && d.id === liveHeight.id && d.id === editingId ? setBounds(d, { ...boundsOf(d), h: liveHeight.h }) : d
  }
  const inv = 1 / scale
  const cropping = editing ? items.find((c) => c.id === editing.croppingId && c.type === 'image') : undefined
  const videoMode = (c: Component): VideoMode => (!editing && props.step !== null && !props.stillVideos ? 'present' : editing?.previewId === c.id ? 'preview' : 'still')

  /** An object the user can click, drag and edit. */
  const interactive = (orig: Component): React.JSX.Element | null => {
    if (!editing) return null
    if (cropping?.id === orig.id) return null
    // Hidden while editing: not drawn and not clickable here. It still shows in the slide show and in exports.
    if (orig.hidden) return null
    const ghost = !scope && (editing.ghostIds?.includes(orig.id) ?? false)
    if (ghost && editing.hideGhosts) return null
    const badge = scope ? null : badgeOf(slide, orig.id)
    /** It can be clicked in the show (spec A3): a hand next to its click badge. */
    const hand = !scope && clickTrigger(slide, orig.id) !== null
    const c = live(orig)
    const l = boundsOf(c)
    const isEditingText = editing.editingId === c.id && (c.type === 'text' || c.type === 'shape')
    const commit = (r: Committed): void => editing.onCommitText(c.id, r)
    return (
      <div
        key={c.id}
        data-id={c.id}
        id={`obj-${c.id}`}
        {...(editing.nameOf ? ((n) => ({ role: n.role, 'aria-label': n.label }))(editing.nameOf(orig)) : {})}
        className={`comp editable type-${c.type}` + (hand ? ' has-trigger' : '') + (c.locked ? ' locked' : '') + (ghost ? ' ghost' + (editing.triggerGhostIds?.includes(orig.id) ? ' trigger-ghost' : '') : '') + (!scope && editing.markIds?.includes(orig.id) ? ' marked' : '') + (drag?.mode === 'move' && drag.moved && drag.cur.some((d) => d.id === c.id) ? ' dragging' : '')}
        style={{ left: l.x, top: l.y, width: l.w, height: l.h, ...turned(c), ...dimmed(c) }}
        onPointerDown={(e) => !isEditingText && begin(e, orig, 'move')}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onDoubleClick={(e) => {
          e.stopPropagation()
          if (c.type === 'group') {
            // Double-click goes into the group (inside a group, into the group within it) and picks the child under the pointer.
            const p = slidePoint(e)
            const hit = [...c.children].reverse().find((k) => contains(visualBounds(onSlide(outOfGroup(c, k))), p.x, p.y))
            editing.onEnterGroup(c.id, hit ? [hit.id] : [])
          } else {
            if (c.type === 'text' || c.type === 'shape') noteEditPoint(e.clientX, e.clientY)
            editing.onStartEdit(c.id)
          }
        }}
        onContextMenu={(e) => {
          // In text that is being typed, the right button is the browser's: spelling suggestions, cut, copy and paste.
          if (inEditedText(e.target)) return
          e.stopPropagation()
          if (!selectedIds.includes(c.id)) editing.onSelect([c.id])
          editing.onContextMenu(e, true)
        }}
      >
        {isEditingText && c.type === 'text' ? (
          <editing.Editor
            content={c.props.content}
            box={c.props}
            theme={theme}
            seed={editing.editingSeed}
            shrink={c.props.autofit === 'shrink'}
            onCommit={commit}
            onHeight={c.props.autofit === 'grow' ? (h) => {
              const next = Math.max(20, Math.ceil(h + c.props.padding.t + c.props.padding.b))
              setLiveHeight((was) => (was?.id === c.id && was.h === next ? was : { id: c.id, h: next }))
            } : undefined}
          />
        ) : isEditingText && c.type === 'shape' ? (
          <>
            <ShadowLayer c={c} turn={scopeTurn + rotationOf(c)} />
            <ShapeView c={c} editor={<editing.Editor content={c.props.content} box={c.props} theme={theme} seed={editing.editingSeed} shrink={false} onCommit={commit} />} />
          </>
        ) : (
          <Node c={c} turn={scopeTurn + rotationOf(c)} showPlaceholder videoMode={videoMode(c)} onPreviewEnd={editing.onPreviewEnd} />
        )}
        {hand && editing.statePill?.ids.includes(orig.id) ? (
          <StatePill id={orig.id} pill={editing.statePill} onHover={editing.onHandHover} />
        ) : hand && (
          <span
            className="hand-badge editor"
            title="Clickable in the show. Point here to see what it plays."
            onPointerEnter={() => editing.onHandHover?.(orig.id)}
            onPointerLeave={() => editing.onHandHover?.(null)}
          >
            <HandIcon />
          </span>
        )}
        {!scope && editing.dimmedIds?.includes(orig.id) && (
          <span className="dimmed-mark" title="Dimmed by a Focus on this click">
            Dimmed
          </span>
        )}
        {badge && (
          <span className="step-badge" title={badge.title}>
            {badge.appears > 0 ? badge.appears : ''}
            {badge.later !== null ? `→${badge.later}` : ''}
          </span>
        )}
      </div>
    )
  }

  /** A video that comes in on the click being played starts when its entrance is over. */
  const videoWait = (c: Component): number => {
    // One a trigger brings in waits, paused, until the trigger plays (cleanup D7): startEntering starts it.
    if (c.type === 'video' && interactiveTriggers && waiting.includes(c.id)) return VIDEO_HELD
    if (!playing || step === null || c.type !== 'video') return 0
    const enter = slide.beats[step - 1]?.items.find((i) => i.target === c.id && clipKind(i.clip) === 'enter')
    return enter ? enter.at + itemLength(enter, deck) : 0
  }
  /** An object that is only shown. `base`: how far the groups around it are turned. */
  const still = (c: Component, extra = '', base = 0, trigger = false): React.JSX.Element => {
    const l = boundsOf(c)
    const clickable = trigger && interactiveTriggers
    return (
      <div
        key={c.id}
        data-id={c.id}
        className={`comp type-${c.type}${extra}`}
        style={{ left: l.x, top: l.y, width: l.w, height: l.h, ...turned(c), ...dimmed(c), ...(clickable ? { ['--trigger-radius' as string]: ringRadius(c) } : {}) }}
        {...(clickable ? { 'data-trigger': c.id, tabIndex: 0, role: 'button', 'aria-label': `${c.name ?? c.type}: click to ${clickTrigger(slide, c.id)?.mode === 'toggle' ? 'open or close' : 'play'}` } : {})}
      >
        {trigger && props.handBadges && <HandBadge />}
        <VideoWaitContext.Provider value={videoWait(c)}>
          <Node c={c} turn={base + rotationOf(c)} showPlaceholder={false} videoMode={videoMode(c)} />
        </VideoWaitContext.Provider>
      </div>
    )
  }

  /**
   * One object while editing, `depth` groups down the path. Inside a group its children are editable, and the rest
   * of the slide (and of each group around it) is faded and inert. `base`: how far the groups around it are turned.
   */
  const inScope = (c: Component, depth: number, base: number): React.JSX.Element | null => {
    if (depth === path.length) return interactive(c)
    const g = path[depth]!
    if (c.id !== g.id) return still(c, ' outside-group', base)
    return (
      <div key={c.id} className="comp entered-group" data-group={g.id} style={{ left: g.layout.x, top: g.layout.y, width: g.layout.w, height: g.layout.h, ...turned(g), ...dimmed(g) }}>
        {g.children.map((k) => inScope(k, depth + 1, base + g.rotation))}
      </div>
    )
  }
  /** The frame the overlay is drawn in: the innermost group's own box, inside every group around it. */
  const framed = (inner: React.ReactNode): React.JSX.Element => {
    if (path.length === 0) return <div className="overlay">{inner}</div>
    return path.reduceRight<React.ReactNode>(
      (child, g, i) => (
        <div className={i === 0 ? 'overlay' : 'overlay-frame'} style={{ left: g.layout.x, top: g.layout.y, width: g.layout.w, height: g.layout.h, ...turned(g) }}>
          {child}
        </div>
      ),
      inner
    ) as React.JSX.Element
  }

  const selected = items.filter((c) => selectedIds.includes(c.id)).map(live)
  // A selected object at the slide's top edge has its turn handle where the banner is: the banner moves up,
  // clear of the handle, so the handle covers none of its words (C2.1, design's look point on C1.3).
  const clearOfHandle = selected.length === 1 && visualBounds(onSlide(selected[0]!)).y * scale < 36
  const single = selected.length === 1 && editing?.editingId !== selected[0]!.id && cropping?.id !== selected[0]!.id ? selected[0]! : null
  /** Handles are for objects that can be moved: not for locked ones, and not for hidden ones, which only show where they are. */
  const handled = single && !single.locked && !single.hidden ? single : null
  const orig = (id: string): Component => items.find((c) => c.id === id)!
  /** Several objects selected, none locked or hidden: one box with resize handles around them all. */
  const together = selected.length > 1 && !selected.some((c) => c.locked || c.hidden || c.id === editing?.editingId || c.id === cropping?.id) ? selected : null
  const togetherBox = together ? unionBox(together.map(visualBounds)) : null
  const togetherTurned = together ? together.some(hasRotation) : false
  const dragHandlers = { onPointerMove: move, onPointerUp: end, onPointerCancel: end }

  // ---- dragging on empty space: select with a box, or draw a new shape or line ----

  const rubberStart = (e: React.PointerEvent, set: (r: Rubber) => void): void => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    const p = slidePoint(e)
    set({ x0: p.x, y0: p.y, x1: p.x, y1: p.y, shift: e.shiftKey })
  }
  const rubberMove = (e: React.PointerEvent, r: Rubber | null, set: (r: Rubber) => void): void => {
    if (!r) return
    const p = slidePoint(e)
    set({ ...r, x1: p.x, y1: p.y, shift: e.shiftKey })
  }

  const finishMarquee = (): void => {
    if (!marquee || !editing) return
    setMarquee(null)
    const box = boxOf(marquee)
    const locked = pressedLocked.current
    pressedLocked.current = null
    if (Math.hypot(box.w, box.h) * scale < 4 && locked) {
      // A second click on the same locked text box or shape soon after: a double-click, which edits its words (W18
      // follow-up; Lock guards place and size, not the words, spec K section 3). The press went to the slide, so the
      // browser's own double-click never reaches the object.
      const now = performance.now()
      const twice = lockedClick.current?.id === locked && now - lockedClick.current.at < 500 && !marquee.shift
      lockedClick.current = twice ? null : { id: locked, at: now }
      const target = items.find((x) => x.id === locked)
      if (twice && (target?.type === 'text' || target?.type === 'shape')) {
        const r = stageRef.current?.getBoundingClientRect()
        if (r) noteEditPoint(r.left + marquee.x0 * scale, r.top + marquee.y0 * scale)
        editing.onStartEdit(locked)
        return
      }
      // A plain click on a locked object selects it, so that its look can be changed and it can be unlocked.
      if (marquee.shift) editing.onSelect(selectedIds.includes(locked) ? selectedIds.filter((id) => id !== locked) : [...selectedIds, locked])
      else editing.onSelect([locked])
      return
    }
    if (Math.hypot(box.w, box.h) * scale < 4) {
      // A plain click on empty space: leave the group (one level) if inside one, otherwise clear the selection.
      if (scope) editing.onEnterGroup(path.length > 1 ? path[path.length - 2]!.id : null, [scope.id])
      else editing.onSelect([])
      return
    }
    // What the box touches is judged by the boxes you see on the slide, also for turned objects.
    // Locked and hidden objects are passed over: lock a full-slide picture, then box-select what lies on it.
    const hit = items.filter((c) => !c.locked && !c.hidden && !(editing.hideGhosts && !scope && editing.ghostIds?.includes(c.id)) && intersects(visualBounds(onSlide(c)), box)).map((c) => c.id)
    editing.onSelect(marquee.shift ? [...new Set([...selectedIds, ...hit])] : hit)
  }

  /** What the current drawing drag would create. */
  const drawnFrom = (r: Rubber, tool: Tool): Drawn => {
    const round = (v: number): number => Math.round(v)
    const click = Math.hypot(r.x1 - r.x0, r.y1 - r.y0) * scale < 5
    if (tool.kind === 'line') {
      const from: [number, number] = [round(r.x0), round(r.y0)]
      let to: [number, number] = click ? [round(r.x0) + 300, round(r.y0)] : [round(r.x1), round(r.y1)]
      if (r.shift && !click) to = snapAngle(from, to)
      return { kind: 'line', arrow: tool.arrow, points: [from, to] }
    }
    // A plain click places a default-sized shape centred on the click.
    if (click) return { kind: 'shape', shape: tool.shape, box: { x: round(r.x0 - 160), y: round(r.y0 - 100), w: 320, h: 200 }, click: true }
    let w = Math.abs(r.x1 - r.x0)
    let h = Math.abs(r.y1 - r.y0)
    // Shift draws a square or circle.
    if (r.shift) w = h = Math.max(w, h)
    return {
      kind: 'shape',
      shape: tool.shape,
      box: { x: round(r.x1 < r.x0 ? r.x0 - w : r.x0), y: round(r.y1 < r.y0 ? r.y0 - h : r.y0), w: Math.max(20, round(w)), h: Math.max(20, round(h)) }
    }
  }
  const preview = drawing && editing?.tool ? drawnFrom(drawing, editing.tool) : null

  return (
    <div
      className="stage-outer"
      ref={outer}
      {...(editing
        ? {
            tabIndex: 0,
            role: 'group',
            'aria-label': `${editing.slideLabel ?? 'Slide'}, ${tabOrder.length === 1 ? '1 object' : `${tabOrder.length} objects`}`,
            'aria-description': describedBy,
            'aria-activedescendant': selectedIds.length === 1 && tabOrder.some((c) => c.id === selectedIds[0]) ? `obj-${selectedIds[0]}` : undefined,
            onKeyDown: stageKey,
            onFocus: (e: React.FocusEvent<HTMLDivElement>) => e.target === e.currentTarget && e.currentTarget.matches(':focus-visible') && editing.onKeyFocus?.(true),
            onBlur: (e: React.FocusEvent<HTMLDivElement>) => {
              if (e.target !== e.currentTarget) return
              setReleased(false)
              editing.onKeyFocus?.(false)
            }
          }
        : {})}
      onPointerDown={(e) => {
        setReleased(false)
        if (editing) rubberStart(e, setMarquee)
      }}
      onPointerMove={(e) => rubberMove(e, marquee, setMarquee)}
      onPointerUp={finishMarquee}
      onPointerCancel={() => setMarquee(null)}
      onContextMenu={(e) => !inEditedText(e.target) && editing?.onContextMenu(e, false)}
    >
      <ThemeContext.Provider value={theme}>
      <div
        ref={stageRef}
        className={'stage' + (props.live ? ' live' : '')}
        onClickCapture={
          interactiveTriggers && clickIds.length > 0
            ? (e) => {
                const id = triggerOf(e)
                if (!id) return
                // A click on a trigger object plays it, and never moves the show on.
                e.stopPropagation()
                if (props.onPress) props.onPress(id)
                else pressTrigger(id)
              }
            : undefined
        }
        onPointerOver={pageMode && interactiveTriggers && clickIds.length > 0 ? ringFor : undefined}
        onPointerLeave={pageRing ? dropRing : undefined}
        onFocusCapture={pageMode && interactiveTriggers && clickIds.length > 0 ? ringFor : undefined}
        onBlurCapture={pageRing ? dropRing : undefined}
        onKeyDownCapture={
          interactiveTriggers && clickIds.length > 0
            ? (e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return
                const id = triggerOf(e)
                if (!id) return
                e.preventDefault()
                e.stopPropagation()
                if (props.onPress) props.onPress(id)
                else pressTrigger(id)
              }
            : undefined
        }
        style={{
          width,
          height,
          transform: `scale(${scale})`,
          background: backgroundCss(slide.background, theme, assetUrl),
          ['--inv' as string]: inv,
          // One solid colour of this slide's background: the gap inside the text-editing ring (spec V8).
          ['--sc-paper' as string]: paperOf(slide.background, theme),
          // A few theme values for the stylesheet (links, code, slide number). They come from this deck, not from the app.
          ['--sc-link' as string]: theme.colors.link,
          ['--sc-muted' as string]: theme.colors.muted,
          ['--sc-text' as string]: theme.colors.text,
          ['--sc-sans' as string]: resolveFont('sans', theme),
          ['--sc-mono' as string]: resolveFont('mono', theme),
          // The ring around a clickable object on hover and keyboard focus (spec A3). Inherited by an imported slide's page.
          ['--ss-trigger-ring' as string]: 'var(--accent-text)',
          ['--ss-trigger-glow' as string]: 'color-mix(in srgb, var(--accent-text) 25%, transparent)'
        }}
      >
        {props.live}
        {htmlMode && (
          <HtmlSlide
            deck={deck}
            // Objects are drawn as they are after this click. Those not on the slide then are hidden in place; one that is leaving stays until its animation is over.
            slide={htmlView}
            hostRef={setHtmlHost}
            onDrawn={onPageDrawn}
            paused={editing?.pauseAnimations}
            state={{
              step,
              // At any depth: an imported object inside a group can appear and leave on its own (spec I 8).
              hidden: page?.hidden ?? [],
              waiting,
              ghosts: editing?.ghostIds && editing.ghostIds.length > 0 ? { ids: editing.ghostIds, hide: !!editing.hideGhosts } : undefined,
              offsets: page?.offsets ?? {},
              paragraphs: page?.paragraphs ?? {},
              editing: !!editing,
              playVideos: !editing && step !== null && !props.stillVideos,
              editingId: editing?.editingId ?? null,
              renderEditor: editing
                ? (c, el) => <editing.HtmlEditor key={c.id} c={c} el={el} theme={theme} seed={editing.editingSeed} onCommit={(r: Committed) => editing.onCommitText(c.id, r)} />
                : undefined
            }}
          />
        )}
        {pageRing && interactiveTriggers && (
          <div className="trigger-ring" aria-hidden="true" style={{ left: pageRing.x, top: pageRing.y, width: pageRing.w, height: pageRing.h, ['--ring-radius' as string]: /^[\d.]+px$/.test(pageRing.r) ? `calc(${pageRing.r} + 4px * var(--inv, 1))` : pageRing.r }} />
        )}
        {drawnList.map((c) => {
          if (htmlMode && drawnAsHtml(c)) return null
          if (!editing) return still(c, (waiting.includes(c.id) ? ' trigger-waiting' : '') + (clickIds.includes(c.id) ? ' has-trigger' : ''), 0, clickIds.includes(c.id))
          return inScope(c, 0, 0)
        })}

        {slide.showFooter && (deck.footer.text.trim() !== '' || deck.footer.number) && (
          // The footer belongs to the slide: it prints, and click steps never hide it.
          <div className="slide-footer" style={{ color: resolveColor(deck.footer.color, theme) }}>
            {deck.footer.text.trim() !== '' && <div className="footer-text">{deck.footer.text}</div>}
            {deck.footer.number && <div className="slide-number">{number}</div>}
          </div>
        )}

        {!editing && props.record && recFrame && (
          <div
            className={'record-frame' + (recBy ? ' moving' : '')}
            data-record={props.record.id}
            style={{ left: recFrame.x + (recBy?.x ?? 0), top: recFrame.y + (recBy?.y ?? 0), width: recFrame.w + (recBy?.w ?? 0), height: recFrame.h + (recBy?.h ?? 0) }}
            title="Drag to move the object at this moment, or a handle to resize it: a key is written at the playhead"
            onPointerDown={(e) => {
              if (e.button !== 0) return
              e.stopPropagation()
              e.currentTarget.setPointerCapture(e.pointerId)
              const handle = e.target instanceof HTMLElement ? (e.target.dataset.handle as Handle | undefined) : undefined
              recDrag.current = { ...slidePoint(e), handle: handle ?? 'move' }
              setRecDragging(true)
            }}
            onPointerMove={(e) => {
              const from = recDrag.current
              if (!from) return
              const p = slidePoint(e)
              let [dx, dy] = [p.x - from.x, p.y - from.y]
              const by = { x: 0, y: 0, w: 0, h: 0 }
              if (from.handle === 'move') {
                // Shift keeps the move level or upright.
                if (e.shiftKey) Math.abs(dx) >= Math.abs(dy) ? (dy = 0) : (dx = 0)
                Object.assign(by, { x: dx, y: dy })
              } else {
                // A handle moves its own edges; the frame never gets smaller than a few pixels.
                const [west, north] = [from.handle.includes('w'), from.handle.includes('n')]
                if (west || from.handle.includes('e')) by.w = Math.max(RECORD_MIN - recFrame.w, west ? -dx : dx)
                if (north || from.handle.includes('s')) by.h = Math.max(RECORD_MIN - recFrame.h, north ? -dy : dy)
                // Shift on a corner keeps the proportions.
                if (e.shiftKey && from.handle.length === 2) {
                  const f = Math.max((recFrame.w + by.w) / recFrame.w, (recFrame.h + by.h) / recFrame.h)
                  Object.assign(by, { w: recFrame.w * (f - 1), h: recFrame.h * (f - 1) })
                }
                if (west) by.x = -by.w
                if (north) by.y = -by.h
              }
              if (recBy || Math.hypot(dx, dy) * scale >= 3) setRecBy(by)
            }}
            onPointerCancel={() => {
              recDrag.current = null
              setRecBy(null)
              setRecDragging(false)
            }}
            onPointerUp={() => {
              setRecDragging(false)
              // A drag that Esc cancelled writes nothing.
              if (!recDrag.current) return setRecBy(null)
              recDrag.current = null
              const by = recBy
              setRecBy(null)
              if (!by || !recFrame) return
              // From the frame, which is drawn scaled, to the object's own width and left edge.
              const [w, h] = [by.w / recFrame.k.x, by.h / recFrame.k.y]
              props.record!.onChange(recFrame.offset, { x: Math.round(by.x + (by.w - w) / 2), y: Math.round(by.y + (by.h - h) / 2), w: Math.round(w), h: Math.round(h) })
            }}
          >
            {recFrame.sized && HANDLES.map((h) => <span key={h} className={`handle h-${h}`} data-handle={h} />)}
          </div>
        )}
        {props.mode && (
          <div className={`click-label mode-banner mode-${props.mode.kind}${props.mode.kind === 'held' ? ' held-chip' : ''}${clearOfHandle ? ' over-handle' : ''}`} role="status" onPointerDown={(e) => e.stopPropagation()}>
            {props.mode.lead}
            <b className="mode-name">{props.mode.name}</b>
            {props.mode.says && <span className="mode-says">{props.mode.says}</span>}
            <button type="button" className="mode-back" onClick={props.mode.back} title={`${props.mode.backTip} (Esc)`}>
              {props.mode.backLabel}
            </button>
          </div>
        )}
        {editing?.paths && props.home && !editing.editingId && scope === null && (
          <MotionPaths slide={props.home} click={editing.paths.click} lib={deck} selectedIds={editing.selectedIds} slidePoint={slidePoint} onPath={editing.paths.onPath} />
        )}
        {editing && htmlMode && <HtmlEditLayer host={htmlHost} stage={stageRef.current} scale={scale} slide={slide} editing={editing} height={deck.canvas.height} />}

        {editing && (
          framed(<>
            {scope && <div className="group-frame" style={{ left: 0, top: 0, width: scope.layout.w, height: scope.layout.h }} />}

            {cropping?.type === 'image' && (
              // A turned picture is cropped in its own frame: the whole crop view turns around the picture's centre.
              <div className="crop-turn" style={{ transformOrigin: `${cropping.layout.x + cropping.layout.w / 2}px ${cropping.layout.y + cropping.layout.h / 2}px`, ...turned(cropping) }}>
                <CropOverlay
                  key={cropping.id}
                  c={cropping}
                  scale={scale}
                  turn={scopeTurn + cropping.rotation}
                  onApply={(box, frame) => editing.onCropApply(cropping.id, box, frame)}
                  onCancel={editing.onCropCancel}
                />
              </div>
            )}

            {selected.map((c) => {
              if (c.id === cropping?.id) return null
              const b = boundsOf(c)
              // A single line shows only its two end handles; a box around it would just be clutter.
              if (c.type === 'line' && handled) return null
              return <div key={c.id} className={'selection' + (c.id === editing?.editingId ? ' editing-ring' : '') + (selected.length > 1 ? ' multi' : '') + (c.locked ? ' locked' : '') + (c.hidden ? ' hidden-object' : '')} style={{ left: b.x, top: b.y, width: b.w, height: b.h, ...turned(c) }} />
            })}

            {single?.locked && !single.hidden && (
              // A locked selection has no handles. The small lock at its corner unlocks it.
              <div className="selection lock-corner" style={{ left: boundsOf(single).x, top: boundsOf(single).y, width: boundsOf(single).w, height: boundsOf(single).h, ...turned(single) }}>
                <button type="button" className="unlock-button" title="Locked. Click to unlock (Ctrl+Shift+L)" aria-label="Unlock" onPointerDown={(e) => e.stopPropagation()} onClick={() => editing.onUnlock(single.id)}>
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="3" y="11" width="18" height="11" rx="2" />
                    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                  </svg>
                </button>
              </div>
            )}

            {handled && handled.type !== 'line' && (
              <div className="selection handles" style={{ left: boundsOf(handled).x, top: boundsOf(handled).y, width: boundsOf(handled).w, height: boundsOf(handled).h, ...turned(handled) }}>
                {/* A group with something turned in it has corner handles only: it resizes in proportion. */}
                {HANDLES.filter((h) => h.length === 2 || !proportionalOnly(handled)).map((h) => (
                  <span key={h} className={`handle h-${h}`} style={{ cursor: handleCursor(h, scopeTurn + rotationOf(handled)) }} onPointerDown={(e) => begin(e, orig(handled.id), h)} {...dragHandlers} />
                ))}
                <span className="handle rotate-handle" title="Rotate (Shift: 15° steps)" data-testid="rotate-handle" onPointerDown={(e) => begin(e, orig(handled.id), 'rotate')} {...dragHandlers} />
              </div>
            )}

            {together && togetherBox && (
              <div className="selection handles together" data-testid="together-box" style={{ left: togetherBox.x, top: togetherBox.y, width: togetherBox.w, height: togetherBox.h }}>
                {/* With anything turned in the selection, corners only: it resizes in proportion. */}
                {HANDLES.filter((h) => h.length === 2 || !togetherTurned).map((h) => (
                  <span key={h} className={`handle h-${h}`} style={{ cursor: handleCursor(h, scopeTurn) }} onPointerDown={(e) => beginTogether(e, h, together.map((c) => orig(c.id)))} {...dragHandlers} />
                ))}
              </div>
            )}

            {editing.onRelink &&
              // One button per missing file, on the front-most object that uses it: relinking fixes every use at once.
              [...items].reverse().filter((c, i, list) => (c.type === 'image' || c.type === 'video') && list.findIndex((o) => (o.type === 'image' || o.type === 'video') && !o.hidden && o.props.src === c.props.src) === i).map((c) => {
                // A missing picture or video: a Relink… button at screen size, centred on its placeholder. Part of the editor, never of the slide.
                if ((c.type !== 'image' && c.type !== 'video') || c.hidden || !missingMedia.has(c.props.src) || c.id === cropping?.id) return null
                const b = boundsOf(live(c))
                const src = c.props.src
                return (
                  <button
                    key={`relink-${c.id}`}
                    type="button"
                    className="ui-btn outline relink-overlay"
                    style={{ left: b.x + b.w / 2, top: b.y + b.h / 2 }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onClick={() => editing.onRelink?.(src)}
                  >
                    Relink…
                  </button>
                )
              })}

            {handled?.type === 'line' &&
              handled.props.points.map(([x, y], i) => (
                <span
                  key={i}
                  className={`handle line-handle p${i}`}
                  style={{ left: x, top: y }}
                  onPointerDown={(e) => begin(e, orig(handled.id), i === 0 ? 'p0' : 'p1')}
                  {...dragHandlers}
                />
              ))}
          </>)
        )}

        {drag?.label && (
          <div className="angle-label" style={{ left: drag.label.x, top: drag.label.y }}>
            {drag.label.text}
          </div>
        )}

        {drag?.guidesX.map((x) => <div key={`gx${x}`} className="guide guide-v" style={{ left: x }} />)}
        {drag?.guidesY.map((y) => <div key={`gy${y}`} className="guide guide-h" style={{ top: y }} />)}

        {marquee && <div className="marquee" style={{ left: boxOf(marquee).x, top: boxOf(marquee).y, width: boxOf(marquee).w, height: boxOf(marquee).h }} />}

        {editing?.tool && (
          <div
            className="draw-layer"
            onPointerDown={(e) => rubberStart(e, setDrawing)}
            onPointerMove={(e) => rubberMove(e, drawing, setDrawing)}
            onPointerUp={() => {
              if (preview) editing.onDraw(preview)
              setDrawing(null)
            }}
            onPointerCancel={() => setDrawing(null)}
            onContextMenu={(e) => e.preventDefault()}
          >
            {preview?.kind === 'shape' && <div className="draw-preview" style={{ left: preview.box.x, top: preview.box.y, width: preview.box.w, height: preview.box.h }} />}
            {preview?.kind === 'line' && (
              <svg className="draw-preview-line" width={width} height={height}>
                <line x1={preview.points[0][0]} y1={preview.points[0][1]} x2={preview.points[1][0]} y2={preview.points[1][1]} />
              </svg>
            )}
          </div>
        )}
      </div>
      </ThemeContext.Provider>
    </div>
  )
}

/** Draws one object. Groups draw their children, so this is also what thumbnails and the slide show use. */
function Node(props: { c: Component; turn: number; showPlaceholder: boolean; videoMode: VideoMode; onPreviewEnd?: () => void }): React.JSX.Element {
  return (
    <>
      <ShadowLayer c={props.c} turn={props.turn} />
      <Body {...props} />
    </>
  )
}

/**
 * The shadow of an object: its outline in the shadow colour, blurred and shifted, drawn behind it.
 * It is a layer of its own on purpose. A filter on the object itself would turn its text into a
 * picture in PDF export, and text-shadow writes every word twice. This layer always has a filter,
 * so it is the only part that becomes a picture.
 * turn = how far the object is turned on the slide: the shadow falls in slide directions, so the offset is turned back.
 */
function ShadowLayer({ c, turn }: { c: Component; turn: number }): React.JSX.Element | null {
  const theme = useTheme()
  if (c.type === 'latex' || c.type === 'group' || c.type === 'html' || c.type === 'vector' || c.type === 'table' || c.type === 'canvas' || !c.props.shadow) return null
  const s = c.props.shadow
  const color = resolveColor(s.color, theme)
  const o = toLocal(s.x, s.y, turn)
  const body = (): React.JSX.Element => {
    switch (c.type) {
      case 'text':
        return <RichTextView content={c.props.content} box={c.props} shrink={c.props.autofit === 'shrink'} />
      case 'shape':
        // Without a fill, only the outline and the text cast a shadow.
        return <ShapeView c={{ ...c, props: { ...c.props, fill: hasFill(c.props.fill) ? color : c.props.fill, stroke: { ...c.props.stroke, color } } }} />
      case 'line':
        return <LineView c={{ ...c, props: { ...c.props, stroke: { ...c.props.stroke, color } } }} />
      case 'image':
      case 'video':
        return <div style={{ width: '100%', height: '100%', borderRadius: c.props.radius, background: color }} />
    }
  }
  return (
    <div className="shadow-layer" aria-hidden="true" style={{ filter: `blur(${s.blur / 2}px)`, opacity: s.opacity, translate: `${o.dx}px ${o.dy}px`, ['--shadow-ink' as string]: color }}>
      {body()}
    </div>
  )
}

const hasFill = (fill: string): boolean => fill !== 'none' && fill !== 'transparent'

function Body({ c, turn, showPlaceholder, videoMode, onPreviewEnd }: { c: Component; turn: number; showPlaceholder: boolean; videoMode: VideoMode; onPreviewEnd?: () => void }): React.JSX.Element {
  const theme = useTheme()
  switch (c.type) {
    case 'text':
      return <RichTextView content={c.props.content} box={c.props} shrink={c.props.autofit === 'shrink'} placeholder={showPlaceholder ? 'Double-click to add text' : undefined} />
    case 'latex': {
      // trust:false blocks \href and similar; throwOnError:false shows errors inline in red.
      const html = katex.renderToString(c.props.latex, {
        displayMode: true,
        throwOnError: false,
        trust: false,
        output: 'html'
      })
      return (
        <div
          className="latex"
          style={{ fontSize: c.props.fontSize, color: resolveColor(c.props.color, theme) }}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      )
    }
    case 'image':
      return <ImageView c={c} />
    case 'video':
      return <VideoView c={c} mode={videoMode} onPreviewEnd={onPreviewEnd} />
    case 'shape':
      return <ShapeView c={c} />
    case 'line':
      return <LineView c={c} />
    case 'html':
    case 'vector':
    case 'table':
    case 'canvas':
      // Such an object without HTML identity (made by hand or by an AI) is drawn in its box like any other.
      return <LightHtmlObject c={c} />
    case 'group':
      return (
        <>
          {c.children.map((k) => {
            const l = boundsOf(k)
            return (
              <div key={k.id} data-id={k.id} className={`comp type-${k.type}`} style={{ left: l.x, top: l.y, width: l.w, height: l.h, ...turned(k), ...dimmed(k) }}>
                <Node c={k} turn={turn + rotationOf(k)} showPlaceholder={false} videoMode={videoMode === 'preview' ? 'still' : videoMode} />
              </div>
            )
          })}
        </>
      )
  }
}

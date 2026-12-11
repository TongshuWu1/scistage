import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link2, Pause, Play, Repeat, Shapes, X, type LucideIcon } from 'lucide-react'
import { bezierOf, clipDef, EASES, type ClipParam, type EaseId, type MotionLib, type TrackProp, type Value } from '@core/clips'
import { usesOfClip } from '@core/clipEdit'
import { beatLength, itemLength, objectAt, type StaggerOrder } from '@core/motion'
import { madeBy } from '@core/modules'
import { moduleSetsThis, staysWords } from '@core/rules'
import type { ClipUse, Component, Deck, Slide } from '@core/schema'
import { type LaneWhen, clipTitle, fitHeight, fitScale, inSeconds, isTimed, ROW_PX as ROW, SNAP_MS, snapEdge, snapMove, tickLabel, tickStep, timesOf } from '@core/timeline'
import { Button, ContextMenu, Field, IconButton, Select, type MenuItem } from '../ui'
import { CURVE_PATHS } from '../properties/widgets'
import { rowLabel } from '../properties/panels/animation'
import { STUDIO_IN_EDITOR } from '../features'
import './timeline.css'

const HEIGHT_KEY = 'scistage.timelineHeight'
const MIN_H = 160
const MAX_H = 480
/** The names column. */
const NAMES = 200
/** Room at both ends of the time area, so that a key or a block's edge at 0 s is never under the names column. */
const PAD = 8
const MIN_SCALE = 0.02
const MAX_SCALE = 2
/** A block is never drawn narrower than this, so that Appear (no time at all) can still be seen and taken. */
const MIN_BLOCK = 10
/** The room the key panel needs: its title, two rows, the curves and a line under them. */
/** The moment the canvas shows instead of the click's end: held there, or running on from there. */
export interface Moment {
  ms: number
  run: boolean
  token: number
}

/**
 * What plays without the presenter's click (spec A3), shown in the drawer instead of a click: when the slide
 * opens, or when an object is clicked. Its blocks and their clips are edited as a click's are. It has no
 * playhead yet: Play plays it on the slide.
 */
export interface TimelineTrigger {
  /** "When the slide opens", "When Agent is clicked". */
  title: string
  items: ClipUse[]
  /** "loops 3×", "loops forever", or null. The drawer shows one pass. */
  loops: string | null
  /** The object before and after one of its animations. */
  ends: (item: ClipUse) => { from: Component | null; to: Component | null }
  onPlay: () => void
}

/** One change to a key of the clip an animation plays. A key is moved by taking it away and setting it at its new moment. */
export type ClipEdit =
  | { op: 'set'; prop: TrackProp; t: number; value?: Value; ease?: string | null; when?: { param: string; is: string } }
  | { op: 'remove'; prop: TrackProp; t: number; when?: { param: string; is: string } }
  /** The clip's knobs, all of them. */
  | { op: 'params'; params: ClipParam[] }
  /** The clip's name. */
  | { op: 'name'; name: string }
  /** When a lane plays: always (null), or only for one choice of a knob. */
  | { op: 'when'; prop: TrackProp; from: LaneWhen; to: LaneWhen }


export interface TimelineChange {
  itemId: string
  patch: Record<string, unknown>
}

/** The height the user gave the drawer by dragging its top edge, if they ever did. */
const savedHeight = (): number | null => {
  const n = Number(localStorage.getItem(HEIGHT_KEY))
  return Number.isFinite(n) && n >= MIN_H && n <= MAX_H ? n : null
}
/** The small drawing of a curve on a block: time runs to the right, the amount of change goes up. */
function CurveGlyph({ ease, lib }: { ease: string; lib: MotionLib }): React.JSX.Element {
  const saved = lib.eases.find((e) => e.id === ease)?.bezier ?? bezierOf(ease)
  // The picker's drawings are 22 by 18: from (2, 16) to (20, 2).
  const d = ease in EASES ? CURVE_PATHS[ease as EaseId] : saved ? `M2 16 C ${2 + saved[0] * 18} ${16 - saved[1] * 14}, ${2 + saved[2] * 18} ${16 - saved[3] * 14}, 20 2` : CURVE_PATHS.smooth
  return (
    <svg className="tl-glyph" width="14" height="11" viewBox="0 0 22 18" aria-hidden="true">
      <path d={d} />
    </svg>
  )
}

type Drag =
  | { kind: 'move'; ids: string[]; /** Picked blocks a module makes: they stay. */ held: string[]; x: number; moved: boolean; delta: number; guide: number | null; /** The block that was pressed, and whether Shift was down. */ id: string; shift: boolean }
  | { kind: 'length'; id: string; x: number; moved: boolean; ms: number; guide: number | null }
  | { kind: 'box'; x0: number; y0: number; x1: number; y1: number; moved: boolean }
  | { kind: 'head' }

/**
 * The timeline of one click (spec A2, section 2), under the slide: one row per animation, in the build
 * order, with a block from its start to its end. Blocks are dragged to change when an animation starts
 * and how long it takes; the playhead on the ruler shows any moment of the click on the slide.
 * It only reads the slide and asks for changes: the commands run in App.
 */
export function Timeline(props: {
  deck: Deck
  /** The slide as it is saved. */
  slide: Slide
  /** The click it shows. 0 = Start: nothing to show. */
  click: number
  /** Shown instead of the click's animations. */
  trigger?: TimelineTrigger | null
  disabled?: boolean
  /** The objects selected on the slide: their rows are lit. */
  selectedIds: string[]
  onSelect: (ids: string[]) => void
  kindOf: (c: Component) => { label: string; icon: LucideIcon }
  /** What the slide shows now: null = the click's end state. */
  moment: Moment | null
  onMoment: (m: Moment | null) => void
  /** Several animations changed at once, as one undo step. */
  onChange: (changes: TimelineChange[], label: string) => void
  onStagger: (itemIds: string[], gap: number, order: StaggerOrder) => void
  /** Delete or Backspace on a block: remove these animations, as one undo step. Never the object (design, Dec 10). */
  onRemove: (itemIds: string[]) => void
  /** A line for the status bar: a module's animation that stayed where the others moved (design, Dec 10). */
  onStatus: (text: string, kind: 'info' | 'error') => void
  /** New module "From the selected animations" (A4c PR 3, behind the Studio switch): absent where it is off. */
  onMakeModule?: (itemIds: string[]) => void
  /** Double-click or Enter on a block, or "Open in Studio" in its menu (A4c PR 6, behind the Studio switch): the clip view of its clip. */
  onOpenStudio?: (itemId: string, clipId: string) => void
  /** Back from the Studio: this block is selected again and has the keyboard, once. */
  focusItem?: string | null
  /** The block was given back: what Back asked for is used up, so a later opening of the drawer keeps the person's pick. */
  onFocusUsed?: () => void
  onClose: () => void
}): React.JSX.Element {
  const { deck, slide, click, disabled = false } = props
  const trig = props.trigger ?? null
  // A trigger has no playhead: the slide shows its end, and Play plays it.
  const moment = trig ? null : props.moment
  const beat = click > 0 ? slide.beats[click - 1] : undefined
  const items = useMemo(() => trig?.items ?? beat?.items ?? [], [trig?.items, beat])
  const total = trig ? Math.max(0, ...trig.items.map((i) => i.at + itemLength(i, deck))) : click > 0 ? beatLength(slide, click, deck) : 0
  /** There is something to show: a click, or a trigger. */
  const shows = trig !== null || click > 0

  const [dragged, setDragged] = useState(savedHeight)
  const [room, setRoom] = useState(600)
  const section = useRef<HTMLElement>(null)
  // The room it shares with the slide: the height of what it sits in.
  useLayoutEffect(() => {
    const parent = section.current?.parentElement
    if (!parent) return
    const measure = (): void => setRoom(parent.clientHeight)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(parent)
    return () => ro.disconnect()
  }, [])
  const height = dragged ?? fitHeight(items.length, room)
  const setHeight = setDragged
  const resize = useRef<{ y: number; h: number } | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [zoom, setZoom] = useState<number | null>(null)
  const [width, setWidth] = useState(600)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [loop, setLoop] = useState(false)
  const [clock, setClock] = useState(0)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [stagger, setStagger] = useState<{ gap: string; order: StaggerOrder } | null>(null)
  // The scrolling part is another element when the drawer has nothing to show, so it is kept as state: the effects follow it.
  const [scroll, setScroll] = useState<HTMLDivElement | null>(null)
  const lanes = useRef<HTMLDivElement>(null)

  // Back from the Studio: the block it was opened from is selected and focused again.
  useLayoutEffect(() => {
    const id = props.focusItem
    if (id) props.onFocusUsed?.()
    if (!id || !items.some((i) => i.id === id)) return
    setPicked([id])
    section.current?.querySelector<HTMLElement>(`.tl-block[data-item="${CSS.escape(id)}"]`)?.focus({ preventScroll: false })
    // Once only: later renders keep what the person does.
  }, [])

  // Only animations that are still there stay selected (after an undo, or on another click).
  const selected = picked.filter((id) => items.some((i) => i.id === id))
  const laneWidth = Math.max(100, width - NAMES - 2 * PAD)
  const scale = zoom ?? fitScale(total, laneWidth - 12)
  const trackWidth = Math.max(laneWidth, Math.ceil(total * 1.25 * scale))

  useLayoutEffect(() => {
    const el = scroll
    if (!el) return
    const measure = (): void => setWidth(el.clientWidth)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [scroll])

  // Ctrl + wheel zooms the ruler around the pointer. (React's wheel handler cannot stop the page from zooming too.)
  const zoomRef = useRef({ scale, setZoom })
  zoomRef.current = { scale, setZoom }
  useEffect(() => {
    const el = scroll
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const now = zoomRef.current.scale
      const next = Math.max(MIN_SCALE, Math.min(MAX_SCALE, now * (e.deltaY < 0 ? 1.2 : 1 / 1.2)))
      const x = e.clientX - el.getBoundingClientRect().left - NAMES - PAD
      const at = (el.scrollLeft + x) / now
      zoomRef.current.setZoom(next)
      requestAnimationFrame(() => (el.scrollLeft = Math.max(0, at * next - x)))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [scroll])

  // While the click runs, the playhead follows a clock of its own; the slide's animations run by themselves.
  const run = moment?.run ? moment : null
  const live = useRef({ total, loop, onMoment: props.onMoment })
  live.current = { total, loop, onMoment: props.onMoment }
  useEffect(() => {
    if (!run) return
    const began = performance.now()
    let frame = 0
    const tick = (): void => {
      const t = run.ms + performance.now() - began
      const s = live.current
      // A little after the end, so that the last frame is seen before it loops or goes back.
      if (t >= s.total + 120) return s.onMoment(s.loop ? { ms: 0, run: true, token: run.token + 1 } : null)
      setClock(t)
      frame = requestAnimationFrame(tick)
    }
    setClock(run.ms)
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [run?.token, run?.ms])
  /** Where the playhead is: at the click's end while the slide shows the end state. */
  const head = Math.min(total, moment ? (moment.run ? clock : moment.ms) : total)

  const playFrom = (ms: number): void => props.onMoment({ ms: ms >= total ? 0 : ms, run: true, token: (moment?.token ?? 0) + 1 })
  const hold = (ms: number): void => props.onMoment({ ms: Math.max(0, Math.min(total, Math.round(ms))), run: false, token: (moment?.token ?? 0) + 1 })
  const toggle = (): void => (trig ? trig.onPlay() : moment?.run ? hold(clock) : playFrom(moment ? moment.ms : 0))

  // Space plays from the playhead, or pauses. Not while a field or a button has the keyboard.
  const keys = useRef({ toggle, usable: shows && items.length > 0 })
  keys.current = { toggle, usable: shows && items.length > 0 }
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== ' ' || e.ctrlKey || e.metaKey || e.altKey || e.repeat || !keys.current.usable) return
      const el = document.activeElement
      if (el instanceof HTMLElement && (el.isContentEditable || el.matches('input, textarea, select, button, a, [role="tab"], [role="menuitem"], [role="radio"], [role="switch"]'))) return
      // Before the editor's own keys: there, a key typed with a shape selected starts writing in it.
      e.preventDefault()
      e.stopPropagation()
      keys.current.toggle()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const length = (i: ClipUse): number => itemLength(i, deck)
  const byId = (id: string): ClipUse | undefined => items.find((i) => i.id === id)
  /** The starts and ends an edge can come to rest on: those of the blocks that are not being dragged. */
  const edgesWithout = (ids: string[]): number[] => [...new Set(items.filter((i) => !ids.includes(i.id)).flatMap((i) => [i.at, i.at + length(i)]))]
  const pick = (ids: string[]): void => {
    setPicked(ids)
    props.onSelect([...new Set(ids.map((id) => byId(id)?.target).filter((t): t is string => !!t))])
  }

  /** Where a block is drawn now: while it is dragged, where it would come to rest. */
  const shown = (i: ClipUse): { at: number; len: number } => {
    if (drag?.kind === 'move' && drag.moved && drag.ids.includes(i.id)) return { at: i.at + drag.delta, len: length(i) }
    if (drag?.kind === 'length' && drag.moved && drag.id === i.id) return { at: i.at, len: drag.ms * timesOf(i, deck) }
    return { at: i.at, len: length(i) }
  }

  const change = (list: TimelineChange[], label: string): void => {
    if (list.length > 0) props.onChange(list, label)
  }
  /** The picked blocks a module makes (they stay) and the others. */
  const heldIn = (ids: string[]): string[] => ids.filter((id) => byId(id)?.use !== undefined)
  const moduleName = (id: string): string => { const i = byId(id); return (i && madeBy(slide, i, deck)?.name) ?? 'a module' }
  /** After a move: who stayed, or, when nothing could move, the module's own refusal. */
  const sayHeld = (verb: string, moved: number, held: string[]): void => {
    if (held.length === 0) return
    if (moved === 0) {
      const i = byId(held[0]!)
      props.onStatus(moduleSetsThis((i && madeBy(slide, i, deck)?.def) ?? null), 'error')
    } else props.onStatus(staysWords(verb, moved, held.map(moduleName)), 'info')
  }
  const alignStarts = (): void => {
    const mine = items.filter((i) => selected.includes(i.id))
    const at = Math.min(...mine.map((i) => i.at))
    change(mine.filter((i) => i.at !== at).map((i) => ({ itemId: i.id, patch: { at } })), 'Align starts')
  }
  const sameLength = (): void => {
    const mine = items.filter((i) => selected.includes(i.id) && isTimed(i, deck))
    const longest = Math.max(...mine.map(length))
    change(mine.filter((i) => length(i) !== longest).map((i) => ({ itemId: i.id, patch: { ms: Math.round(longest / timesOf(i, deck)) } })), 'Same length')
  }
  const applyStagger = (): void => {
    if (!stagger) return
    const gap = Math.max(0, Math.min(60000, Math.round(Number(stagger.gap))))
    if (Number.isFinite(gap)) props.onStagger(items.filter((i) => selected.includes(i.id)).map((i) => i.id), gap, stagger.order)
    setStagger(null)
  }
  const several = selected.length >= 2 && !disabled
  const timedPicked = items.filter((i) => selected.includes(i.id) && isTimed(i, deck)).length
  /** Why an animation has nothing to open in the Studio: no time, so no keys (Appear, Disappear). A module's opens the module. */
  const noKeys = (item: ClipUse): string | null => (item.use !== undefined || isTimed(item, deck) ? null : `${clipTitle(item, deck)} has no time, so it has no keys to shape.`)
  /** Double-click or Enter: the animation's clip in the Animation Studio (hidden for now, see features.ts). */
  const openInStudio = (item: ClipUse): void => {
    if (!STUDIO_IN_EDITOR || !props.onOpenStudio || noKeys(item)) return
    pick([item.id])
    props.onOpenStudio(item.id, item.clip)
  }
  const menuItems: MenuItem[] = [
    { label: 'Space out starts…', disabled: !several, onClick: () => setStagger({ gap: '100', order: 'build' }) },
    { label: 'Align starts', disabled: !several, onClick: alignStarts },
    { label: 'Same length', disabled: disabled || timedPicked < 2, onClick: sameLength },
    ...(STUDIO_IN_EDITOR && props.onOpenStudio
      ? (() => {
          const one = selected.length === 1 ? byId(selected[0]!) : undefined
          const why = one ? noKeys(one) : 'Select one animation to open it.'
          return [{ label: 'Open in Studio', separatorBefore: true, disabled: why !== null, ...(why ? { title: why } : {}), onClick: () => one && openInStudio(one) }]
        })()
      : []),
    ...(props.onMakeModule ? [{ label: 'Make a module from these', separatorBefore: true, disabled: disabled || selected.length === 0, onClick: () => props.onMakeModule!(selected) }] : [])
  ]

  // ---- pointer work on the lanes -----------------------------------------------------------

  const lanesX = (clientX: number): number => clientX - (lanes.current?.getBoundingClientRect().left ?? 0)
  const lanesY = (clientY: number): number => clientY - (lanes.current?.getBoundingClientRect().top ?? 0)

  const onBlockDown = (e: React.PointerEvent, item: ClipUse, edge: boolean): void => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    if (edge && !disabled) {
      if (!selected.includes(item.id)) pick([item.id])
      setDrag({ kind: 'length', id: item.id, x: e.clientX, moved: false, ms: item.ms ?? clipDef(item.clip, deck)?.ms ?? 0, guide: null })
      return
    }
    const ids = e.shiftKey ? (selected.includes(item.id) ? selected.filter((x) => x !== item.id) : [...selected, item.id]) : selected.includes(item.id) ? selected : [item.id]
    pick(ids)
    // Blocks a module makes stay where they are; the others move (design, Dec 10).
    const held = heldIn(ids)
    if (!disabled && ids.includes(item.id)) setDrag({ kind: 'move', ids: ids.filter((id) => !held.includes(id)), held, x: e.clientX, moved: false, delta: 0, guide: null, id: item.id, shift: e.shiftKey })
  }
  const onBlockMove = (e: React.PointerEvent, item: ClipUse): void => {
    if (!drag || (drag.kind !== 'move' && drag.kind !== 'length')) return
    const dx = e.clientX - drag.x
    // Under 3 px it is a click, as on the slide.
    if (!drag.moved && Math.abs(dx) < 3) return
    if (drag.kind === 'move') {
      const earliest = drag.ids.length > 0 ? Math.min(...drag.ids.map((id) => byId(id)?.at ?? 0)) : item.at
      const r = snapMove(item.at, length(item), dx / scale, [0, ...edgesWithout(drag.ids)], scale, !e.altKey, earliest)
      setDrag({ ...drag, moved: true, delta: r.delta, guide: r.guide })
    } else {
      const times = timesOf(item, deck)
      const r = snapEdge(item.at + length(item) + dx / scale, edgesWithout([item.id]), scale, !e.altKey)
      const least = e.altKey ? 10 : SNAP_MS
      setDrag({ ...drag, moved: true, ms: Math.max(Math.round(least / times), Math.round((r.ms - item.at) / times)), guide: r.ms - item.at >= least ? r.guide : null })
    }
  }
  const onBlockUp = (): void => {
    if (!drag) return
    if (drag.kind === 'move' && drag.moved && drag.delta !== 0) {
      change(drag.ids.flatMap((id) => (byId(id) ? [{ itemId: id, patch: { at: byId(id)!.at + drag.delta } }] : [])), drag.ids.length > 1 ? 'Move animations in time' : 'Move animation in time')
      sayHeld('Moved', drag.ids.length, drag.held)
    } else if (drag.kind === 'move' && !drag.moved && !drag.shift && drag.ids.length + drag.held.length > 1) {
      // A plain click on one of several selected blocks leaves only that one selected.
      pick([drag.id])
    } else if (drag.kind === 'length' && drag.moved) {
      const item = byId(drag.id)
      if (item && (item.ms ?? clipDef(item.clip, deck)?.ms) !== drag.ms) change([{ itemId: drag.id, patch: { ms: drag.ms } }], 'Change animation length')
    }
    setDrag(null)
  }
  /** The arrow keys move a block by one grid step; with Shift they change its length. */
  const onBlockKey = (e: React.KeyboardEvent, item: ClipUse): void => {
    // Delete and Backspace remove the selected animations, never the object: the key stops here.
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      e.stopPropagation()
      if (!disabled) props.onRemove(selected.includes(item.id) ? selected : [item.id])
      return
    }
    if (e.key === 'Enter' && STUDIO_IN_EDITOR && props.onOpenStudio) {
      e.preventDefault()
      e.stopPropagation()
      return openInStudio(item)
    }
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    e.stopPropagation()
    if (disabled) return
    const step = (e.key === 'ArrowLeft' ? -1 : 1) * (e.altKey ? 10 : SNAP_MS)
    if (e.shiftKey) {
      if (!isTimed(item, deck)) return
      if (item.use !== undefined) return sayHeld('Changed', 0, [item.id])
      const times = timesOf(item, deck)
      change([{ itemId: item.id, patch: { ms: Math.max(10, Math.round((length(item) + step) / times)) } }], 'Change animation length')
    } else {
      const picked = selected.includes(item.id) ? selected : [item.id]
      const held = heldIn(picked)
      const ids = picked.filter((id) => !held.includes(id))
      if (ids.length === 0) return sayHeld('Moved', 0, held)
      const least = Math.min(...ids.map((id) => byId(id)?.at ?? 0))
      const delta = Math.max(-least, step)
      if (delta !== 0) {
        change(ids.flatMap((id) => (byId(id) ? [{ itemId: id, patch: { at: byId(id)!.at + delta } }] : [])), 'Move animation in time')
        sayHeld('Moved', ids.length, held)
      }
    }
  }

  // An empty part of the lanes: a box that selects the blocks it touches. A click there selects nothing.
  const onLanesDown = (e: React.PointerEvent): void => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const [x, y] = [lanesX(e.clientX), lanesY(e.clientY)]
    setDrag({ kind: 'box', x0: x, y0: y, x1: x, y1: y, moved: false })
  }
  const onLanesMove = (e: React.PointerEvent): void => {
    if (drag?.kind !== 'box') return
    const [x, y] = [lanesX(e.clientX), lanesY(e.clientY)]
    setDrag({ ...drag, x1: x, y1: y, moved: drag.moved || Math.abs(x - drag.x0) > 3 || Math.abs(y - drag.y0) > 3 })
  }
  const onLanesUp = (): void => {
    if (drag?.kind !== 'box') return
    if (!drag.moved) pick([])
    else {
      const [l, r, t, b] = [Math.min(drag.x0, drag.x1), Math.max(drag.x0, drag.x1), Math.min(drag.y0, drag.y1), Math.max(drag.y0, drag.y1)]
      pick(
        items
          .filter((i, row) => {
            const [bl, br] = [PAD + i.at * scale, PAD + i.at * scale + Math.max(MIN_BLOCK, length(i) * scale)]
            const [bt, bb] = [row * ROW + 4, row * ROW + ROW - 2]
            return bl <= r && br >= l && bt <= b && bb >= t
          })
          .map((i) => i.id)
      )
    }
    setDrag(null)
  }

  // The playhead: pressed or dragged on the ruler, the slide shows that moment.
  const headAt = (e: React.PointerEvent): void => hold((lanesX(e.clientX) - PAD) / scale)
  const onRulerDown = (e: React.PointerEvent): void => {
    if (e.button !== 0 || total === 0 || trig) return
    e.currentTarget.setPointerCapture(e.pointerId)
    setDrag({ kind: 'head' })
    headAt(e)
  }

  // ---- drawing --------------------------------------------------------------------------------

  const step = tickStep(scale)
  const ticks: number[] = []
  for (let t = 0; t * scale <= trackWidth; t += step) ticks.push(t)
  const guide = drag && (drag.kind === 'move' || drag.kind === 'length') && drag.moved ? drag.guide : null
  const summary = `${trig ? trig.title : click === 0 ? 'Start' : `Click ${click}`}${shows ? ` · ${items.length} animation${items.length === 1 ? '' : 's'} · ${inSeconds(total)}` : ''}`
  const playable = shows && items.length > 0 && (trig !== null || total > 0)

  return (
    <section className="timeline" ref={section} style={{ height }} aria-label="Timeline">
      <div
        className="tl-grip"
        title="Drag to resize the timeline"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          resize.current = { y: e.clientY, h: height }
        }}
        onPointerMove={(e) => {
          if (resize.current) setHeight(Math.max(MIN_H, Math.min(MAX_H, resize.current.h + resize.current.y - e.clientY)))
        }}
        onPointerUp={() => {
          if (!resize.current) return
          resize.current = null
          try {
            localStorage.setItem(HEIGHT_KEY, String(height))
          } catch {
            // Forgetting the height is harmless.
          }
        }}
      />
      <header className="tl-head">
        <span className="tl-title" data-testid="timeline-summary">
          {summary}
        </span>
        {trig?.loops && <span className="tl-loops">{trig.loops}</span>}
        <span className="tl-tools">
          {/* Staggering a trigger's animations comes with its playhead. */}
          {!trig && (
            <Button className="tl-btn" disabled={!several} tooltip="Start the selected animations one after the other" aria-expanded={stagger !== null} onClick={() => setStagger(stagger ? null : { gap: '100', order: 'build' })}>
              Space out starts…
            </Button>
          )}
          <Button className="tl-btn" disabled={!several} tooltip="Start the selected animations at the same moment, the earliest of them" onClick={alignStarts}>
            Align starts
          </Button>
          <Button className="tl-btn" disabled={disabled || timedPicked < 2} tooltip="Make the selected animations as long as the longest of them" onClick={sameLength}>
            Same length
          </Button>
          {stagger && several && (
            <form
              className="tl-stagger"
              role="group"
              aria-label="Space out starts"
              onSubmit={(e) => {
                e.preventDefault()
                applyStagger()
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation()
                  setStagger(null)
                }
              }}
            >
              <span>Each one later by</span>
              <Field aria-label="Milliseconds between starts" unit="ms" inputMode="numeric" value={stagger.gap} autoFocus onChange={(e) => setStagger({ ...stagger, gap: e.target.value.replace(/[^0-9]/g, '') })} />
              <span>in</span>
              <Select aria-label="Order" value={stagger.order} onChange={(e) => setStagger({ ...stagger, order: e.target.value as StaggerOrder })}>
                <option value="build">list order</option>
                <option value="leftToRight">left to right</option>
                <option value="topToBottom">top to bottom</option>
              </Select>
              <Button className="tl-btn" variant="primary" type="submit">
                Apply
              </Button>
            </form>
          )}
        </span>
        <span className="tl-space" />
        {trig && items.length > 0 && <span className="tl-playhint">Press Play to see it</span>}
        <Button className="tl-btn" icon={moment?.run ? <Pause size={12} /> : <Play size={12} />} disabled={!playable} tooltip={trig ? 'Play it on the slide' : moment?.run ? 'Pause' : 'Play this click from its start'} shortcut="Space" onClick={() => (trig ? trig.onPlay() : moment?.run ? hold(clock) : playFrom(0))}>
          {moment?.run ? 'Pause' : 'Play'}
        </Button>
        {!trig && <IconButton label="Play again and again" icon={<Repeat size={13} />} className="tl-btn" selected={loop} onClick={() => setLoop(!loop)} />}
        <Button className="tl-btn" selected={zoom === null} tooltip="Show the whole click. Ctrl + wheel zooms." onClick={() => setZoom(null)}>
          Fit
        </Button>
        <IconButton label="Close the timeline" shortcut="T" icon={<X size={14} />} className="tl-btn" onClick={props.onClose} />
      </header>
      {!shows || items.length === 0 ? (
        <div className="tl-empty" ref={setScroll}>
          {trig ? `Nothing plays ${trig.title.charAt(0).toLowerCase()}${trig.title.slice(1)} yet. Add an animation for it in the Animation tab.` : click === 0 ? 'Pick a click under the slide to see what happens on it, and when.' : `Nothing happens on click ${click} yet. Draw something now and it appears on this click.`}
        </div>
      ) : (
        <div className="tl-main">
        <div className="tl-scroll" ref={setScroll}>
          <div className="tl-grid" style={{ width: NAMES + trackWidth + 2 * PAD }}>
            <div className="tl-corner">Object</div>
            <div className="tl-ruler">
              <div className="tl-ticks" role="slider" aria-label="Playhead" aria-valuemin={0} aria-valuemax={Math.round(total)} aria-valuenow={Math.round(head)} aria-valuetext={inSeconds(head)} onPointerDown={onRulerDown} onPointerMove={(e) => drag?.kind === 'head' && headAt(e)} onPointerUp={() => drag?.kind === 'head' && setDrag(null)}>
                {ticks.map((t) => (
                  <span key={t} className="tl-tick" style={{ left: PAD + t * scale }}>
                    {tickLabel(t)}
                  </span>
                ))}
              </div>
            </div>
            <div className="tl-rows">
              <div className="tl-names">
                {items.map((item) => {
                  const c = objectAt(slide, item.target, click) ?? slide.components.find((x) => x.id === item.target)
                  const kind = c ? props.kindOf(c) : null
                  const KindIcon = kind?.icon
                  const name = rowLabel(c, item.target, (x) => props.kindOf(x).label)
                  return (
                    <button key={item.id} type="button" className={'tl-name' + (props.selectedIds.includes(item.target) ? ' selrow' : '')} title={`Select ${name}`} onClick={() => pick([item.id])}>
                        {KindIcon && <KindIcon size={14} strokeWidth={1.75} aria-hidden />}
                        <span>{name}</span>
                      </button>
                  )
                })}
              </div>
              <div
                className="tl-lanes"
                ref={lanes}
                onPointerDown={onLanesDown}
                onPointerMove={onLanesMove}
                onPointerUp={onLanesUp}
                onContextMenu={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  if (selected.length > 0) setMenu({ x: e.clientX, y: e.clientY })
                }}
              >
                {items.map((item) => {
                  const def = clipDef(item.clip, deck)
                  const { at, len } = shown(item)
                  const c = objectAt(slide, item.target, click) ?? slide.components.find((x) => x.id === item.target)
                  const name = rowLabel(c, item.target, (x) => props.kindOf(x).label)
                  const on = selected.includes(item.id)
                  const timed = isTimed(item, deck)
                  const uses = def?.custom ? usesOfClip(deck, item.clip).length : 0
                  const made = madeBy(slide, item, deck)
                  return (
                    <div key={item.id} className="tl-lane">
                      <div
                        className={'tl-block' + (on ? ' sel' : '') + (timed ? '' : ' instant') + (made ? ' made' : '')}
                        title={made ? `Set by the module ${made.name}` : undefined}
                        style={{ left: PAD + at * scale, width: Math.max(MIN_BLOCK, len * scale) }}
                        role="button"
                        tabIndex={0}
                        aria-pressed={on}
                        aria-label={`${name}, ${clipTitle(item, deck)}: starts at ${inSeconds(at)}${timed ? `, takes ${inSeconds(len)}` : ''}${made ? `, set by the module ${made.name}` : ''}`}
                        data-item={item.id}
                        data-at={Math.round(at)}
                        data-length={Math.round(len)}
                        // Switch off, the block keeps the attribute it had before PR 6 (it never opened); switch on, it opens the Studio instead of growing.
                        {...(STUDIO_IN_EDITOR ? {} : { 'aria-expanded': false })}
                        onPointerDown={(e) => onBlockDown(e, item, false)}
                        onPointerMove={(e) => onBlockMove(e, item)}
                        onPointerUp={onBlockUp}
                        onKeyDown={(e) => onBlockKey(e, item)}
                        onDoubleClick={() => openInStudio(item)}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          e.stopPropagation()
                          if (!selected.includes(item.id)) pick([item.id])
                          setMenu({ x: e.clientX, y: e.clientY })
                        }}
                      >
                        {made ? <Shapes className="tl-made" size={11} aria-hidden /> : timed && <CurveGlyph ease={item.ease ?? def?.ease ?? 'smooth'} lib={deck} />}
                        <span className="tl-label">{clipTitle(item, deck)}</span>
                        {def?.custom && (
                          <span className="tl-link" title={`Your own animation, used ${uses === 1 ? 'once' : `${uses} times`}`}>
                            <Link2 size={11} aria-hidden />
                            {uses}
                          </span>
                        )}
                        {timed && !disabled && !made && <span className="tl-edge" data-edge={item.id} onPointerDown={(e) => onBlockDown(e, item, true)} />}
                      </div>
                    </div>
                  )
                })}
                {drag?.kind === 'box' && drag.moved && <div className="tl-box" style={{ left: Math.min(drag.x0, drag.x1), top: Math.min(drag.y0, drag.y1), width: Math.abs(drag.x1 - drag.x0), height: Math.abs(drag.y1 - drag.y0) }} />}
              </div>
            </div>
            {guide !== null && <div className="tl-guide" style={{ left: NAMES + PAD + guide * scale }} />}
            {!trig && (
              <div className={'tl-playhead' + (moment ? ' held' : '')} style={{ left: NAMES + PAD + head * scale }} data-ms={Math.round(head)}>
                <b style={{ marginLeft: -Math.min(25, head * scale + 1) }}>{inSeconds(head)}</b>
              </div>
            )}
          </div>
        </div>
        </div>
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />}
    </section>
  )
}

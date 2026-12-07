import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { findInTree, flowKind, sizeStyle, walkTree, type FlowKind } from '@core/html'
import type { CommandId } from '@core/commands'
import { badgeOf } from '@core/motion'
import { clickTrigger } from '@core/triggers'
import { boxInBlock, dropTargetAt, elementOf, kindLabel, type DropTarget, type Rect } from './flowDrag'
import type { Component, Layout, Slide } from '@core/schema'
import { HandIcon, passPress, StatePill, type StageEditing } from '../components/Stage'
import { drawnAsHtml, IsolatedObject } from './HtmlSlide'
import { setEditedHost } from './computed'
import { useClassPreview } from './sheets'

/**
 * Clicking, selecting and outlining objects of an imported HTML slide (spec I 3.6). The objects are drawn in
 * a shadow root; selection, hover outlines and badges stay in the editor's own layer above it, placed from
 * each object's element rectangle.
 *
 * A click selects the outermost object under the pointer at the current level; a double click goes one
 * level deeper (into a flow group) or edits the text; Esc goes up, as with groups.
 */

/** The ids of the objects under the pointer, outermost first. */
function idsAt(e: Event): string[] {
  return e
    .composedPath()
    .filter((n): n is Element => n instanceof Element && n.hasAttribute('data-ss-id'))
    .map((el) => el.getAttribute('data-ss-id')!)
    .reverse()
}

export type Pick = { kind: 'hit'; id: string; next: string | null } | { kind: 'level' } | { kind: 'outside'; top: string } | { kind: 'none' }

/**
 * What a press at this point means at the current level (the group the user is in, or the slide).
 * hit = the object of this level under the pointer (and the one inside it, for a double click);
 * level = the background of the group the user is in; outside = an object outside that group.
 */
export function pickAt(chain: string[], level: string | null): Pick {
  if (chain.length === 0) return { kind: 'none' }
  if (level === null) return { kind: 'hit', id: chain[0]!, next: chain[1] ?? null }
  const at = chain.indexOf(level)
  if (at < 0) return { kind: 'outside', top: chain[0]! }
  const id = chain[at + 1]
  return id ? { kind: 'hit', id, next: chain[at + 2] ?? null } : { kind: 'level' }
}

interface Box extends Layout {
  id: string
}

/** Element rectangles in slide pixels. */
/** Marks the parts inside `el` that the page keeps out of sight, the topmost of each, as dashed ghosts (C2.1). */
function markHidden(el: Element): void {
  for (const child of el.children) {
    if (child.hasAttribute('data-ss-peek')) continue
    const cs = getComputedStyle(child)
    if (cs.display === 'none' || cs.display === 'contents') {
      if (cs.display === 'contents') markHidden(child)
      continue
    }
    const r = child.getBoundingClientRect()
    if ((Number(cs.opacity) < 0.05 || cs.visibility === 'hidden') && r.width > 0 && r.height > 0) child.setAttribute('data-ss-peek', '')
    else markHidden(child)
  }
}

function measure(host: HTMLDivElement, stage: HTMLElement, scale: number, ids: string[]): Box[] {
  const root = host.shadowRoot
  if (!root) return []
  const s = stage.getBoundingClientRect()
  return ids.flatMap((id) => {
    const el = root.querySelector(`[data-ss-id="${CSS.escape(id)}"]`)
    if (!el) return []
    const r = el.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) return []
    const round = (v: number): number => Math.round(v * 10) / 10
    return [{ id, x: round((r.left - s.left) / scale), y: round((r.top - s.top) / scale), w: round(r.width / scale), h: round(r.height / scale) }]
  })
}

const same = (a: Box[], b: Box[]): boolean => a.length === b.length && a.every((x, i) => x.id === b[i]!.id && x.x === b[i]!.x && x.y === b[i]!.y && x.w === b[i]!.w && x.h === b[i]!.h)

/** A drag or resize of one object of the slide, from the press to the release. */
interface Gesture {
  kind: 'drag' | 'resize'
  id: string
  x0: number
  y0: number
  started: boolean
  /** abs = placed freely (left/top); layout = in a free group (x/y); flow = in a flow layout. */
  mode: 'abs' | 'layout' | 'flow'
  el: HTMLElement
  /** Where the element was on screen at the press. */
  r0: DOMRect
  handle?: 'e' | 's' | 'se'
  clone?: HTMLElement
  /** The flow layout the object sits in, for resizing: which sizes flex decides. */
  parentKind?: FlowKind
}

/** What the layer draws while dragging. */
interface DragView {
  target: DropTarget | null
  alt: boolean
  mode: Gesture['mode']
}

const HANDLES_HTML = ['e', 's', 'se'] as const

export function HtmlEditLayer({ host, stage, scale, slide, editing, height }: { host: HTMLDivElement | null; stage: HTMLElement | null; scale: number; slide: Slide; editing: StageEditing; height: number }): React.JSX.Element | null {
  const [hover, setHover] = useState<string | null>(null)
  const [boxes, setBoxes] = useState<{ sel: Box[]; level: Box[]; hover: Box[]; live: Box[]; frames: Box[] }>({ sel: [], level: [], hover: [], live: [], frames: [] })
  const [drag, setDrag] = useState<DragView | null>(null)
  const level = editing.enteredGroupId && findInTree(slide.components, editing.enteredGroupId) ? editing.enteredGroupId : null
  const latest = useRef({ slide, editing, level, scale })
  latest.current = { slide, editing, level, scale }
  const gesture = useRef<Gesture | null>(null)
  /** Ends a drag or resize as Esc does (set while the host's pointer handling is in place). */
  const cancel = useRef<() => void>(() => undefined)

  // The Properties panel reads computed styles from the slide being edited.
  useEffect(() => {
    setEditedHost(host)
    return () => setEditedHost(null)
  }, [host])

  /** Slide pixels of a client rectangle. */
  const toSlide = useCallback(
    (r: Rect): Box & { id: string } => {
      const s = stage?.getBoundingClientRect()
      const sc = latest.current.scale
      return { id: '', x: (r.left - (s?.left ?? 0)) / sc, y: (r.top - (s?.top ?? 0)) / sc, w: r.width / sc, h: r.height / sc }
    },
    [stage]
  )

  // Pointer handling on the host, before the stage's own (which would start a selection box).
  useEffect(() => {
    if (!host) return
    const root = (): ShadowRoot | null => host.shadowRoot

    /** Undo what a drag showed on the slide. */
    const unshow = (g: Gesture): void => {
      g.el.style.removeProperty('translate')
      g.el.removeAttribute('data-ss-lifted')
      g.clone?.remove()
      if (g.kind === 'resize') {
        g.el.style.removeProperty('width')
        g.el.style.removeProperty('height')
      }
    }
    const end = (): void => {
      const g = gesture.current
      gesture.current = null
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', interrupted, true)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('blur', interrupted)
      document.removeEventListener('visibilitychange', interrupted)
      if (g) unshow(g)
      setDrag(null)
      if (g?.started) latest.current.editing.onBusy?.(false)
    }
    /**
     * Anything that takes the pointer away mid-drag ends it as Esc does, with nothing changed: the pointer
     * cancelled, the window losing focus (a screenshot tool, Alt+Tab), the window hidden. Without it the
     * pointer's release never arrives here, and the lifted copy stays on the slide.
     */
    const interrupted = (e: Event): void => {
      if (e.type === 'visibilitychange' && document.visibilityState !== 'hidden') return
      if (gesture.current) end()
    }
    /** Follow the pointer for a drag or a resize, until it is released or the gesture is interrupted. */
    const follow = (): void => {
      window.addEventListener('pointermove', move, true)
      window.addEventListener('pointerup', up, true)
      window.addEventListener('pointercancel', interrupted, true)
      window.addEventListener('keydown', key, true)
      window.addEventListener('blur', interrupted)
      document.addEventListener('visibilitychange', interrupted)
    }
    cancel.current = end
    const run = (id: CommandId, params: unknown, label: string): void => {
      latest.current.editing.onCommand?.(id, params, { label })
    }

    /** Start following a press on an object, for a drag. */
    const begin = (e: PointerEvent, id: string): void => {
      const { slide, editing } = latest.current
      const found = findInTree(slide.components, id)
      const sh = root()
      if (!found || !sh || found.node.locked || !editing.onCommand) return
      const el = elementOf(sh, id)
      if (!el) return
      const c = found.node
      const parent = found.ancestors.at(-1)
      const arrange = parent ? (parent.type === 'group' ? (parent.props?.arrange ?? 'free') : 'free') : (slide.root?.arrange ?? 'free')
      const mode: Gesture['mode'] = c.html?.style?.['position'] === 'absolute' ? 'abs' : arrange === 'free' ? 'layout' : 'flow'
      // A gesture still open (its release never came) ends first, so its copy does not stay behind.
      if (gesture.current) end()
      gesture.current = { kind: 'drag', id, x0: e.clientX, y0: e.clientY, started: false, mode, el, r0: el.getBoundingClientRect() }
      follow()
    }

    const move = (e: PointerEvent): void => {
      const g = gesture.current
      const sh = root()
      if (!g || !sh) return
      const sc = latest.current.scale
      const dx = e.clientX - g.x0
      const dy = e.clientY - g.y0
      if (!g.started) {
        if (Math.hypot(dx, dy) < 3) return
        g.started = true
        latest.current.editing.onBusy?.(true)
        host.ownerDocument.getSelection()?.removeAllRanges()
        if (g.kind === 'drag' && g.mode === 'flow') {
          // The card lifts off: a copy follows the pointer, its place stays faint.
          const clone = g.el.cloneNode(true) as HTMLElement
          clone.removeAttribute('data-ss-id')
          clone.querySelectorAll('[data-ss-id]').forEach((n) => n.removeAttribute('data-ss-id'))
          clone.setAttribute('data-ss-ghost', '')
          clone.style.width = `${g.r0.width / sc}px`
          clone.style.height = `${g.r0.height / sc}px`
          g.el.after(clone)
          g.clone = clone
          g.el.setAttribute('data-ss-lifted', '')
        }
      }
      if (g.kind === 'resize') {
        const w = g.handle !== 's' ? Math.max(8, (g.r0.width + dx) / sc) : null
        const h = g.handle !== 'e' ? Math.max(8, (g.r0.height + dy) / sc) : null
        g.el.style.boxSizing = 'border-box'
        if (w !== null) g.el.style.width = `${Math.round(w)}px`
        if (h !== null) g.el.style.height = `${Math.round(h)}px`
        return
      }
      if (g.mode !== 'flow') {
        g.el.style.translate = `${dx / sc}px ${dy / sc}px`
        setDrag({ target: null, alt: false, mode: g.mode })
        return
      }
      // The copy sits where the pointer carries it: placed at 0,0 first, then moved by what is left.
      const clone = g.clone!
      clone.style.translate = '0px 0px'
      const at = clone.getBoundingClientRect()
      clone.style.translate = `${(g.r0.left + dx - at.left) / sc}px ${(g.r0.top + dy - at.top) / sc}px`
      const target = e.altKey ? null : dropTargetAt(sh, latest.current.slide, e.clientX, e.clientY, g.id, sc)
      setDrag({ target, alt: e.altKey, mode: 'flow' })
    }

    const up = (e: PointerEvent): void => {
      const g = gesture.current
      const sh = root()
      if (!g || !g.started || !sh) return end()
      const { slide } = latest.current
      const sc = latest.current.scale
      const dx = (e.clientX - g.x0) / sc
      const dy = (e.clientY - g.y0) / sc
      const found = findInTree(slide.components, g.id)
      const c = found?.node
      if (!c) return end()
      if (g.kind === 'resize') {
        const w = g.el.style.width
        const h = g.el.style.height
        end()
        const pk = g.parentKind
        const set: Record<string, string | null> = {}
        if (g.mode === 'layout') {
          const box = { w: g.handle !== 's' ? parseFloat(w) : c.type === 'line' ? 0 : c.layout.w, h: g.handle !== 'e' ? parseFloat(h) : c.type === 'line' ? 0 : c.layout.h }
          const parent = found.ancestors.at(-1)
          run('objects.update', { slideId: slide.id, ...(parent ? { groupId: parent.id } : {}), ids: [c.id], patch: [{ path: 'layout.w', value: box.w }, { path: 'layout.h', value: box.h }] }, 'Resize')
          return
        }
        if (g.handle !== 's') Object.assign(set, pk ? sizeStyle('width', 'fixed', pk, parseFloat(w)) : { width: w, 'box-sizing': 'border-box' })
        if (g.handle !== 'e') Object.assign(set, pk ? sizeStyle('height', 'fixed', pk, parseFloat(h)) : { height: h, 'box-sizing': 'border-box' })
        run('html.setStyle', { slideId: slide.id, ids: [c.id], set }, 'Resize')
        return
      }
      if (g.mode === 'abs') {
        // Measured without the drag's offset, which end() takes away.
        end()
        const block = boxInBlock(g.el, sc)
        if (block) run('html.setStyle', { slideId: slide.id, ids: [c.id], set: { left: px(block.x + dx), top: px(block.y + dy) } }, 'Move')
        return
      }
      if (g.mode === 'layout') {
        end()
        const parent = found.ancestors.at(-1)
        run('objects.move', { slideId: slide.id, ...(parent ? { groupId: parent.id } : {}), ids: [c.id], dx, dy }, 'Move')
        return
      }
      // In a flow: Alt places it freely where it was dropped; otherwise it goes to the place the line shows.
      g.el.removeAttribute('data-ss-lifted')
      const block = boxInBlock(g.el, sc)
      const target = e.altKey ? null : dropTargetAt(sh, slide, e.clientX, e.clientY, g.id, sc)
      end()
      if (e.altKey) {
        if (block) run('objects.setArrange', { slideId: slide.id, id: c.id, arrange: 'free', at: { ...block, x: block.x + dx, y: block.y + dy } }, 'Place freely')
        return
      }
      if (!target) return
      const parentNow = found.ancestors.at(-1)?.id ?? null
      const siblings = parentNow === null ? slide.components : (found.ancestors.at(-1) as Extract<Component, { type: 'group' }>).children
      const now = siblings.findIndex((k) => k.id === c.id)
      if (target.parent === parentNow && target.index === now) return
      run('objects.moveInFlow', { slideId: slide.id, id: c.id, parent: target.parent, index: target.index }, 'Move in layout')
      // Moved into another group: the selection goes with it.
      if (target.parent !== parentNow) latest.current.editing.onEnterGroup(target.parent, [c.id])
    }

    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && gesture.current) {
        e.stopPropagation()
        e.preventDefault()
        end()
      }
    }

    const down = (e: PointerEvent): void => {
      if (e.button === 2) {
        // The right button selects what it is on (at this level) before the list opens, as on the stage.
        const p = pickAt(idsAt(e), latest.current.level)
        if (p.kind === 'hit' && !latest.current.editing.selectedIds.includes(p.id)) latest.current.editing.onSelect([p.id])
        return
      }
      if (e.button !== 0) return
      const { editing, level, slide } = latest.current
      // While words are edited, presses in the text belong to the editor.
      if (editing.editingId && e.composedPath().some((n) => n instanceof Element && n.hasAttribute('data-ss-editing'))) return
      const p = pickAt(idsAt(e), level)
      if (p.kind === 'none') return
      if (p.kind === 'outside') return editing.onEnterGroup(null, [p.top])
      if (p.kind === 'level') {
        // A click on the group's own background: one level up, with the group selected, as with groups.
        const up = findInTree(slide.components, level!)?.ancestors.at(-1)?.id ?? null
        return editing.onEnterGroup(up, [level!])
      }
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        const ids = editing.selectedIds
        editing.onSelect(ids.includes(p.id) ? ids.filter((x) => x !== p.id) : [...ids, p.id])
        return
      }
      if (!editing.selectedIds.includes(p.id)) editing.onSelect([p.id])
      // Keep the browser from selecting the slide's words while the object is dragged.
      e.preventDefault()
      begin(e, p.id)
    }
    const dbl = (e: MouseEvent): void => {
      const { editing, level, slide } = latest.current
      if (editing.editingId) return
      const p = pickAt(idsAt(e), level)
      if (p.kind !== 'hit') return
      e.preventDefault()
      const c = findInTree(slide.components, p.id)?.node
      if (c?.type === 'group') editing.onEnterGroup(c.id, p.next ? [p.next] : [])
      else if (c) editing.onStartEdit(c.id)
    }
    const hoverMove = (e: PointerEvent): void => {
      if (gesture.current?.started) return setHover(null)
      const p = pickAt(idsAt(e), latest.current.level)
      setHover(p.kind === 'hit' ? p.id : null)
    }
    const leave = (): void => setHover(null)
    const menu = (e: MouseEvent): void => {
      const { editing, level } = latest.current
      const p = pickAt(idsAt(e), level)
      if (p.kind !== 'hit') return
      if (!editing.selectedIds.includes(p.id)) editing.onSelect([p.id])
    }
    /** A press on a resize handle of the selection (in the editor's layer, outside the shadow root). */
    const handleDown = (e: Event): void => {
      const pe = e as CustomEvent<{ id: string; handle: 'e' | 's' | 'se'; x: number; y: number }>
      const { slide } = latest.current
      const sh = root()
      const found = findInTree(slide.components, pe.detail.id)
      if (!sh || !found || found.node.locked) return
      const el = elementOf(sh, pe.detail.id)
      if (!el) return
      const c = found.node
      const parent = found.ancestors.at(-1)
      const arrange = parent ? (parent.type === 'group' ? (parent.props?.arrange ?? 'free') : 'free') : (slide.root?.arrange ?? 'free')
      const placed = c.html?.style?.['position'] === 'absolute'
      const mode: Gesture['mode'] = placed ? 'abs' : arrange === 'free' ? 'layout' : 'flow'
      let parentKind: FlowKind | undefined
      if (mode === 'flow') {
        const pel = elementOf(sh, parent?.id ?? null)
        if (pel) {
          const cs = getComputedStyle(pel)
          parentKind = flowKind(cs.display, cs.flexDirection)
        }
      }
      if (gesture.current) end()
      gesture.current = { kind: 'resize', id: c.id, x0: pe.detail.x, y0: pe.detail.y, started: false, mode, el, r0: el.getBoundingClientRect(), handle: pe.detail.handle, ...(parentKind ? { parentKind } : {}) }
      follow()
    }
    // In the capture phase, and on the host: an event from inside a shadow root does not reach the
    // elements around it, so the stage never sees these presses, and nothing has to be stopped here.
    const cap = { capture: true }
    host.addEventListener('pointerdown', down, cap)
    host.addEventListener('dblclick', dbl, cap)
    host.addEventListener('pointermove', hoverMove, cap)
    host.addEventListener('pointerleave', leave)
    host.addEventListener('contextmenu', menu, cap)
    host.addEventListener('ss-resize', handleDown)
    return () => {
      end()
      cancel.current = () => undefined
      host.removeEventListener('pointerdown', down, cap)
      host.removeEventListener('dblclick', dbl, cap)
      host.removeEventListener('pointermove', hoverMove, cap)
      host.removeEventListener('pointerleave', leave)
      host.removeEventListener('contextmenu', menu, cap)
      host.removeEventListener('ss-resize', handleDown)
    }
  }, [host])

  // Another slide (or another deck) ends a drag in progress: what it lifted belongs to the slide it started on.
  useEffect(() => () => cancel.current(), [slide.id])
  // Safety net: with no drag going on, no lifted copy and no faint original are left in the slide. (The slide's
  // elements are React's and are kept from slide to slide; a copy added by hand would stay on every slide.)
  useLayoutEffect(() => {
    if (gesture.current) return
    const sh = host?.shadowRoot
    if (!sh) return
    for (const el of sh.querySelectorAll('[data-ss-ghost]')) el.remove()
    for (const el of sh.querySelectorAll('[data-ss-lifted]')) el.removeAttribute('data-ss-lifted')
  })

  // What a click trigger shows when clicked, while it is shown closed: the parts of its objects the page keeps
  // out of sight (opacity 0 or visibility hidden, as RL's card answers) are drawn as dashed ghosts (C2.1).
  // They are found once the page's own transitions have ended, and kept while the same objects are peeked
  // into: taking the mark off would start the page's fade, and the next look would see it half way.
  const peekKey = editing.hideGhosts ? '' : (editing.peekIds ?? []).join(' ')
  const peekedFor = useRef<string | null>(null)
  useEffect(() => {
    const root = host?.shadowRoot
    if (!root) return
    if (peekedFor.current !== peekKey) {
      for (const el of root.querySelectorAll('[data-ss-peek]')) el.removeAttribute('data-ss-peek')
      peekedFor.current = peekKey
    }
    if (peekKey === '') return
    let gone = false
    const ids = peekKey.split(' ')
    const look = (): void => {
      if (gone) return
      for (const id of ids) {
        const top = root.querySelector(`[data-ss-id="${CSS.escape(id)}"]`)
        if (top) markHidden(top)
      }
    }
    const fading = root.getAnimations().filter((a) => a instanceof CSSTransition)
    if (fading.length === 0) look()
    else void Promise.allSettled(fading.map((a) => a.finished)).then(look)
    return () => {
      gone = true
    }
  }, [host, peekKey, slide])

  // Rectangles follow the layout every frame: fonts arrive, text reflows, a style edit moves things.
  const all = walkTree(slide.components)
  const liveIds = all.filter((c) => c.type === 'canvas' && drawnAsHtml(c)).map((c) => c.id)
  const selIds = editing.selectedIds.filter((id) => all.some((c) => c.id === id && drawnAsHtml(c)))
  const hoverIds = hover && !selIds.includes(hover) && !editing.editingId && !drag ? [hover] : []
  // Click badges, the dashed frame of objects that are not on the slide at the picked click, and the
  // frame around what a click animates (while its chip is pointed at): as on SciStage's own objects.
  const top = level === null ? slide.components.filter((c) => drawnAsHtml(c) && !c.hidden) : []
  const ghostIds = top.filter((c) => editing.ghostIds?.includes(c.id)).map((c) => c.id)
  const badges = top.flatMap((c) => {
    const badge = editing.hideGhosts && ghostIds.includes(c.id) ? null : badgeOf(slide, c.id)
    return badge ? [{ id: c.id, badge }] : []
  })
  /** Objects with a click trigger (spec A3): a hand next to their click badge. */
  // At any depth: an imported card inside its grid can be clicked on its own (spec A3 6).
  const hands = all.filter((c) => drawnAsHtml(c) && !c.hidden && clickTrigger(slide, c.id)).map((c) => c.id)
  const frameIds = [...new Set([...hands, ...badges.map((b) => b.id), ...(editing.hideGhosts ? [] : ghostIds), ...top.filter((c) => editing.markIds?.includes(c.id)).map((c) => c.id)])]
  const want = useRef({ selIds, level, hoverIds, liveIds, frameIds })
  want.current = { selIds, level, hoverIds, liveIds, frameIds }
  useEffect(() => {
    if (!host || !stage) return
    let frame = 0
    const tick = (): void => {
      const w = want.current
      const next = { sel: measure(host, stage, scale, w.selIds), level: measure(host, stage, scale, w.level ? [w.level] : []), hover: measure(host, stage, scale, w.hoverIds), live: measure(host, stage, scale, w.liveIds), frames: measure(host, stage, scale, w.frameIds) }
      setBoxes((b) => (same(b.sel, next.sel) && same(b.level, next.level) && same(b.hover, next.hover) && same(b.live, next.live) && same(b.frames, next.frames) ? b : next))
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [host, stage, scale])

  /** The page's own element of an object, for a press on a mark over it that turns into a drag. */
  const pageEl = (id: string): Element | null => host?.shadowRoot?.querySelector(`[data-ss-id="${CSS.escape(id)}"]`) ?? null
  const at = (b: Layout): React.CSSProperties => ({ left: b.x, top: b.y, width: b.w, height: b.h })
  const lockedOrHidden = (id: string): string => {
    const c = all.find((x) => x.id === id)
    return (c?.locked ? ' locked' : '') + (c?.hidden ? ' hidden-object' : '')
  }
  const one = boxes.sel.length === 1 && editing.editingId === null && !drag ? boxes.sel[0]! : null
  const oneNode = one ? all.find((c) => c.id === one.id) : undefined
  const resizable = one && oneNode && !oneNode.locked && oneNode.type !== 'line' && editing.onCommand
  const t = drag?.target ?? null
  const preview = useClassPreview()
  const hint = drag?.mode === 'flow' ? (drag.alt ? 'Drop to place it here, outside the layout' : t ? `Drop to move it to place ${t.place}` : 'Move over a layout to put it there') : null
  return (
    <div className="overlay html-overlay">
      {boxes.level.map((b) => (
        <div key={`l${b.id}`} className="group-frame" style={at(b)} />
      ))}
      {boxes.hover.map((b) => (
        <div key={`h${b.id}`} className="html-hover" style={at(b)} />
      ))}
      {boxes.live.map((b) => (
        <div key={`c${b.id}`} className="live-badge" style={{ left: b.x + b.w, top: b.y }}>
          Live in the show
        </div>
      ))}
      {boxes.frames.map((b) => {
        const badge = badges.find((x) => x.id === b.id)?.badge
        const ghost = !editing.hideGhosts && ghostIds.includes(b.id)
        return (
          <div key={`m${b.id}`} className={'html-mark' + (ghost ? ' ghost' + (editing.triggerGhostIds?.includes(b.id) ? ' trigger-ghost' : '') : '') + (editing.markIds?.includes(b.id) ? ' marked' : '') + (hands.includes(b.id) ? ' has-trigger' : '') + (hands.includes(b.id) && !slide.components.some((c) => c.id === b.id) ? ' nested' : '')} style={at(b)} data-html-mark={b.id}>
            {hands.includes(b.id) && editing.statePill?.ids.includes(b.id) ? (
              <StatePill id={b.id} pill={editing.statePill} onHover={editing.onHandHover} target={() => pageEl(b.id)} />
            ) : hands.includes(b.id) && (
              <span className="hand-badge editor" title="Clickable in the show. Point here to see what it plays." onPointerDown={(e) => passPress(e, () => pageEl(b.id))} onPointerEnter={() => editing.onHandHover?.(b.id)} onPointerLeave={() => editing.onHandHover?.(null)}>
                <HandIcon />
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
      })}
      {editing.editingId === null &&
        !(drag?.mode === 'flow') &&
        boxes.sel.map((b) => (
          <div key={`s${b.id}`} className={'selection' + (boxes.sel.length > 1 ? ' multi' : '') + lockedOrHidden(b.id)} style={at(b)} data-html-selection={b.id}>
            {resizable && one.id === b.id &&
              HANDLES_HTML.map((h) => (
                <div
                  key={h}
                  className={`handle h-${h}`}
                  data-html-handle={h}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return
                    e.stopPropagation()
                    e.preventDefault()
                    host?.dispatchEvent(new CustomEvent('ss-resize', { detail: { id: b.id, handle: h, x: e.clientX, y: e.clientY } }))
                  }}
                />
              ))}
          </div>
        ))}
      {t && (
        <>
          <div className="flow-target" style={at(toSlide(t.container))} />
          <div className="flow-tag" style={{ left: toSlide(t.container).x, top: toSlide(t.container).y }}>
            {kindLabel(t)}
          </div>
          {t.gap && (
            <>
              <div className="flow-gap" style={at(toSlide(t.gap.rect))} />
              <div className="flow-gap-size" style={t.vertical ? { left: toSlide(t.gap.rect).x + toSlide(t.gap.rect).w / 2, top: toSlide(t.container).y + toSlide(t.container).h } : { left: toSlide(t.container).x + toSlide(t.container).w, top: toSlide(t.gap.rect).y + toSlide(t.gap.rect).h / 2 }}>
                {t.gap.size}
              </div>
            </>
          )}
          <div className={'flow-line' + (t.vertical ? ' vertical' : '')} style={at(toSlide(t.line))} data-flow-line="" />
        </>
      )}
      {preview && !hint && (
        <div className="flow-hint class-preview" data-class-preview="" style={{ top: height }}>
          {preview.caption}
        </div>
      )}
      {hint && (
        <div className="flow-hint" data-flow-hint="" style={{ top: height }}>
          {hint}
          {!drag?.alt && (
            <>
              {' · hold '}
              <kbd>Alt</kbd>
              {' to place it freely'}
            </>
          )}
        </div>
      )}
    </div>
  )
}

const px = (n: number): string => `${Math.round(n * 10) / 10}px`

/** An html, vector, table or canvas object without HTML identity, in its box on any slide. */
export function LightHtmlObject({ c }: { c: Component }): React.JSX.Element {
  return <IsolatedObject c={c} state={{ step: null, editing: false, playVideos: false, editingId: null }} />
}

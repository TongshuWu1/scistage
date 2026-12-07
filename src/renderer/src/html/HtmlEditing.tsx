import { useEffect, useRef, useState } from 'react'
import { findInTree, walkTree } from '@core/html'
import { badgeOf } from '@core/motion'
import type { Component, Layout, Slide } from '@core/schema'
import type { StageEditing } from '../components/Stage'
import { drawnAsHtml, IsolatedObject } from './HtmlSlide'
import { setEditedHost } from './computed'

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

export function HtmlEditLayer({ host, stage, scale, slide, editing }: { host: HTMLDivElement | null; stage: HTMLElement | null; scale: number; slide: Slide; editing: StageEditing }): React.JSX.Element | null {
  const [hover, setHover] = useState<string | null>(null)
  const [boxes, setBoxes] = useState<{ sel: Box[]; level: Box[]; hover: Box[]; live: Box[]; frames: Box[] }>({ sel: [], level: [], hover: [], live: [], frames: [] })
  const level = editing.enteredGroupId && findInTree(slide.components, editing.enteredGroupId) ? editing.enteredGroupId : null
  const latest = useRef({ slide, editing, level })
  latest.current = { slide, editing, level }

  // The Properties panel reads computed styles from the slide being edited.
  useEffect(() => {
    setEditedHost(host)
    return () => setEditedHost(null)
  }, [host])

  // Pointer handling on the host, before the stage's own (which would start a selection box).
  useEffect(() => {
    if (!host) return
    const down = (e: PointerEvent): void => {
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
      } else editing.onSelect([p.id])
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
    const move = (e: PointerEvent): void => {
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
    // In the capture phase, and on the host: an event from inside a shadow root does not reach the
    // elements around it, so the stage never sees these presses, and nothing has to be stopped here.
    const cap = { capture: true }
    host.addEventListener('pointerdown', down, cap)
    host.addEventListener('dblclick', dbl, cap)
    host.addEventListener('pointermove', move, cap)
    host.addEventListener('pointerleave', leave)
    host.addEventListener('contextmenu', menu, cap)
    return () => {
      host.removeEventListener('pointerdown', down, cap)
      host.removeEventListener('dblclick', dbl, cap)
      host.removeEventListener('pointermove', move, cap)
      host.removeEventListener('pointerleave', leave)
      host.removeEventListener('contextmenu', menu, cap)
    }
  }, [host])

  // Rectangles follow the layout every frame: fonts arrive, text reflows, a style edit moves things.
  const all = walkTree(slide.components)
  const liveIds = all.filter((c) => c.type === 'canvas' && drawnAsHtml(c)).map((c) => c.id)
  const selIds = editing.selectedIds.filter((id) => all.some((c) => c.id === id && drawnAsHtml(c)))
  const hoverIds = hover && !selIds.includes(hover) && !editing.editingId ? [hover] : []
  // Click badges, the dashed frame of objects that are not on the slide at the picked click, and the
  // frame around what a click animates (while its chip is pointed at): as on SciStage's own objects.
  const top = level === null ? slide.components.filter((c) => drawnAsHtml(c) && !c.hidden) : []
  const ghostIds = top.filter((c) => editing.ghostIds?.includes(c.id)).map((c) => c.id)
  const badges = top.flatMap((c) => {
    const badge = editing.hideGhosts && ghostIds.includes(c.id) ? null : badgeOf(slide, c.id)
    return badge ? [{ id: c.id, badge }] : []
  })
  const frameIds = [...new Set([...badges.map((b) => b.id), ...(editing.hideGhosts ? [] : ghostIds), ...top.filter((c) => editing.markIds?.includes(c.id)).map((c) => c.id)])]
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

  const at = (b: Box): React.CSSProperties => ({ left: b.x, top: b.y, width: b.w, height: b.h })
  const lockedOrHidden = (id: string): string => {
    const c = all.find((x) => x.id === id)
    return (c?.locked ? ' locked' : '') + (c?.hidden ? ' hidden-object' : '')
  }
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
          <div key={`m${b.id}`} className={'html-mark' + (ghost ? ' ghost' : '') + (editing.markIds?.includes(b.id) ? ' marked' : '')} style={at(b)} data-html-mark={b.id}>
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
        boxes.sel.map((b) => (
          <div key={`s${b.id}`} className={'selection' + (boxes.sel.length > 1 ? ' multi' : '') + lockedOrHidden(b.id)} style={at(b)} data-html-selection={b.id} />
        ))}
    </div>
  )
}

/** An html, vector, table or canvas object without HTML identity, in its box on any slide. */
export function LightHtmlObject({ c }: { c: Component }): React.JSX.Element {
  return <IsolatedObject c={c} state={{ step: null, editing: false, playVideos: false, editingId: null }} />
}

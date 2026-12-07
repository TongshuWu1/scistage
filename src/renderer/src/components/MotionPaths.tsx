import { useState } from 'react'
import { easeAt, clipDef, type MotionLib } from '@core/clips'
import { inPathFrame, trailOf, type Trail } from '@core/motion'
import type { ClipUse, Slide } from '@core/schema'
import { ContextMenu, type MenuItem } from '../ui'
import './motion-paths.css'

type Path = NonNullable<ClipUse['path']>
type Point = { x: number; y: number }

/** How many dots mark the time along a way: one for every twelfth of the animation's length. */
const DOTS = 12

interface Drag {
  itemId: string
  /** The whole line (both handles together), or one handle. */
  what: 'line' | 'c1' | 'c2'
  x: number
  y: number
  moved: boolean
  /** The path as it was when the drag began; null for a straight way. */
  from: Path | null
  path: Path | null
}

/**
 * The ways objects take on the click being edited (spec A2, section 4): a dashed line from where an
 * object is before the click to where it is after it, with dots that are closer together where it is
 * slower. The way of a selected object can be bent: drag the line, then its two handles.
 * Part of the editor only; it never shows in the show or an export.
 */
export function MotionPaths(props: {
  /** The slide as it is saved. */
  slide: Slide
  click: number
  lib: MotionLib
  selectedIds: string[]
  /** Pointer position in slide pixels. */
  slidePoint: (e: { clientX: number; clientY: number }) => Point
  /** The path of an animation changed (null: straight again). Called once when a drag ends. */
  onPath: (itemId: string, path: Path | null, label: string) => void
}): React.JSX.Element | null {
  const { slide, click, lib } = props
  const [drag, setDrag] = useState<Drag | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; itemId: string } | null>(null)
  const items = slide.beats[click - 1]?.items ?? []
  const trails = items.flatMap((item) => {
    const shown: ClipUse = drag?.itemId === item.id && drag.moved ? { ...item, path: drag.path ?? undefined } : item
    const trail = trailOf(slide, shown, click, lib)
    return trail ? [{ item: shown, saved: item, trail }] : []
  })
  if (trails.length === 0) return null

  const mid = (t: Trail, p: Point): Point => ({ x: p.x + t.size.w / 2, y: p.y + t.size.h / 2 })
  const line = (t: Trail): string => t.points.map((p, i) => `${i === 0 ? 'M' : 'L'}${mid(t, p).x} ${mid(t, p).y}`).join(' ')
  /** The part of the line that can be taken hold of: not where it runs under the object itself, which is dragged there. */
  const reach = (t: Trail): string => {
    const inBox = (p: Point): boolean => p.x >= t.end.x && p.x <= t.end.x + t.size.w && p.y >= t.end.y && p.y <= t.end.y + t.size.h
    let pen = false
    return t.points
      .map((p) => {
        const m = mid(t, p)
        if (inBox(m)) return ((pen = false), '')
        const d = `${pen ? 'L' : 'M'}${m.x} ${m.y}`
        pen = true
        return d
      })
      .join(' ')
  }
  /** Where the object is when `progress` of the way is done (past 1 for an overshoot). */
  const along = (t: Trail, progress: number): Point => {
    const at = Math.max(0, Math.min(t.points.length - 1, progress * (t.points.length - 1)))
    const [a, b] = [t.points[Math.floor(at)]!, t.points[Math.ceil(at)]!]
    return mid(t, { x: a.x + (b.x - a.x) * (at - Math.floor(at)), y: a.y + (b.y - a.y) * (at - Math.floor(at)) })
  }
  const dots = (t: Trail, item: ClipUse): Point[] => {
    const ease = item.ease ?? clipDef(item.clip, lib)?.ease ?? 'linear'
    return Array.from({ length: DOTS - 1 }, (_, i) => along(t, easeAt(ease, lib, (i + 1) / DOTS)))
  }

  const begin = (e: React.PointerEvent, item: ClipUse, what: Drag['what']): void => {
    // Also for the right button: the slide's own right-click list must not open over the path's.
    e.stopPropagation()
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const p = props.slidePoint(e)
    setDrag({ itemId: item.id, what, x: p.x, y: p.y, moved: false, from: item.path ?? null, path: item.path ?? null })
  }
  const move = (e: React.PointerEvent, t: Trail): void => {
    if (!drag) return
    const p = props.slidePoint(e)
    // Under 3 px it is a click, as everywhere on the slide.
    if (!drag.moved && Math.hypot(p.x - drag.x, p.y - drag.y) * 1 < 3) return
    // The path lives in the frame of the box's corner: the pointer is on the line through the box's middle.
    const corner = (q: Point): Point => ({ x: q.x - t.size.w / 2, y: q.y - t.size.h / 2 })
    const here = inPathFrame(t.start, t.end, corner(p))
    const turn = drag.from?.turn ? { turn: true } : {}
    let path: Path
    if (drag.what === 'line') {
      if (!drag.from) path = { c1: here, c2: here }
      else {
        // An already bent way is carried along: both handles move as the pointer does.
        const began = inPathFrame(t.start, t.end, corner({ x: drag.x, y: drag.y }))
        const by: [number, number] = [here[0] - began[0], here[1] - began[1]]
        path = { c1: [drag.from.c1[0] + by[0], drag.from.c1[1] + by[1]], c2: [drag.from.c2[0] + by[0], drag.from.c2[1] + by[1]], ...turn }
      }
    } else path = { ...(drag.from ?? { c1: here, c2: here }), [drag.what]: here, ...turn }
    const fit = (v: number): number => Math.round(Math.max(-20, Math.min(20, v)) * 1000) / 1000
    setDrag({ ...drag, moved: true, path: { ...path, c1: [fit(path.c1[0]), fit(path.c1[1])], c2: [fit(path.c2[0]), fit(path.c2[1])] } })
  }
  const end = (): void => {
    if (drag?.moved && drag.path) props.onPath(drag.itemId, drag.path, drag.what === 'line' ? 'Bend path' : 'Move path handle')
    setDrag(null)
  }

  const menuItem = menu ? items.find((i) => i.id === menu.itemId) : undefined
  const menuItems: MenuItem[] = menuItem
    ? [
        { label: 'Straighten', disabled: !menuItem.path, onClick: () => props.onPath(menuItem.id, null, 'Straighten path') },
        {
          label: menuItem.path?.turn ? 'Stop turning along the path' : 'Turn along path',
          onClick: () => {
            // A straight way has no turn to follow; it becomes a path with its handles on the line.
            const base = menuItem.path ?? { c1: [1 / 3, 0] as [number, number], c2: [2 / 3, 0] as [number, number] }
            const { turn: _was, ...plain } = base
            props.onPath(menuItem.id, menuItem.path?.turn ? plain : { ...plain, turn: true }, menuItem.path?.turn ? 'Stop turning along the path' : 'Turn along path')
          }
        }
      ]
    : []

  return (
    <>
      <svg className={'motion-paths' + (drag?.moved ? ' dragging' : '')} aria-hidden="true">
        {trails.map(({ item, saved, trail }) => {
          const on = props.selectedIds.includes(item.target)
          const [c1, c2, a, b] = [mid(trail, trail.c1), mid(trail, trail.c2), mid(trail, trail.start), mid(trail, trail.end)]
          const handlers = { onPointerMove: (e: React.PointerEvent) => move(e, trail), onPointerUp: end, onPointerCancel: end }
          return (
            <g key={item.id} className={'motion-path' + (on ? ' on' : '') + (trail.bent ? ' bent' : '')} data-path={item.id} data-target={item.target}>
              {/* Where the object is before the click: the slide itself shows it as it is after. */}
              {on && <rect className="mp-ghost" x={trail.start.x} y={trail.start.y} width={trail.size.w} height={trail.size.h} rx="6" />}
              <path className="mp-line" d={line(trail)} />
              {dots(trail, item).map((p, i) => (
                <circle key={i} className="mp-dot" cx={p.x} cy={p.y} r="2.5" />
              ))}
              <circle className="mp-end" cx={a.x} cy={a.y} r="4" />
              {on && (
                <>
                  <path
                    className="mp-hit"
                    d={reach(trail)}
                    data-path-line={item.id}
                    onPointerDown={(e) => begin(e, saved, 'line')}
                    {...handlers}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      setMenu({ x: e.clientX, y: e.clientY, itemId: item.id })
                    }}
                  >
                    <title>Drag to bend the path. Right-click for more.</title>
                  </path>
                  {trail.bent && (
                    <>
                      <line className="mp-arm" x1={a.x} y1={a.y} x2={c1.x} y2={c1.y} />
                      <line className="mp-arm" x1={b.x} y1={b.y} x2={c2.x} y2={c2.y} />
                      <circle className="mp-handle" cx={c1.x} cy={c1.y} r="6" data-path-handle="c1" onPointerDown={(e) => begin(e, saved, 'c1')} {...handlers} />
                      <circle className="mp-handle" cx={c2.x} cy={c2.y} r="6" data-path-handle="c2" onPointerDown={(e) => begin(e, saved, 'c2')} {...handlers} />
                    </>
                  )}
                </>
              )}
            </g>
          )
        })}
      </svg>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />}
    </>
  )
}

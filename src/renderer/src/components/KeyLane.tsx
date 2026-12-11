import { useEffect, useState, type MutableRefObject } from 'react'
import type { ClipDef, ClipTrack, TrackProp, Value } from '@core/clips'
import { isLockedKey } from '@core/clipEdit'
import { keyRoom, LANE_NAMES, valueBetween, valueWords } from '@core/timeline'
import type { ClipEdit } from './Timeline'

/** A key in an open clip: its lane and its moment. */
export interface KeyAt {
  prop: TrackProp
  when?: { param: string; is: string }
  t: number
}
export const sameLane = (a: { prop: TrackProp; when?: { param: string; is: string } }, b: { prop: TrackProp; when?: { param: string; is: string } }): boolean => a.prop === b.prop && a.when?.param === b.when?.param && a.when?.is === b.when?.is
const hundredth = (t: number): number => Math.round(t * 100) / 100
/** A copied key (Ctrl+C on a key): pasted into a lane of the same property. */
export type CopiedKey = { prop: TrackProp; v: Value; ease?: string } | null

/**
 * One lane of an open clip: its keys as diamonds on the clip's own time, inside the span the animation takes
 * (spec A2, section 3). Shared by the slide's timeline drawer and the Animation Studio (A4c PR 3): it only asks
 * for changes (onEdit); the caller decides what a change of a built-in clip does.
 */
export function KeyLane(props: {
  def: ClipDef
  track: ClipTrack
  /** Where the span starts in the lanes and how wide it is, in px. */
  left: number
  span: number
  plays: boolean
  disabled: boolean
  sel: KeyAt | null
  onSelect: (k: KeyAt | null) => void
  onEdit: (edits: ClipEdit[], label: string) => void
  copied: MutableRefObject<CopiedKey>
  /** Where a pasted key goes: the playhead's moment inside the clip, or null (then halfway to the next key). */
  pasteAt: number | null
  /** Enter on a focused key: the Studio takes the keyboard to its panel in the dock (A4c PR 7). */
  onEnter?: () => void
}): React.JSX.Element {
  const { def, track, span, disabled, sel, copied } = props
  const [keyDrag, setKeyDrag] = useState<(KeyAt & { x: number; span: number; to: number; moved: boolean }) | null>(null)
  const lane: KeyAt = { prop: track.prop, ...(track.when ? { when: track.when } : {}), t: 0 }
  const edit = props.onEdit
  // Esc while a key is dragged cancels the drag only (A4c PR 7, N-127b): the key goes back, nothing is written, and
  // nothing else hears the Esc (the Studio would deselect the effect).
  const dragging = keyDrag !== null
  useEffect(() => {
    if (!dragging) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      setKeyDrag(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [dragging])
  const moveKey = (index: number, to: number): void => {
    const k = track.keys[index]!
    const room = keyRoom(track, index)
    const t = hundredth(Math.max(room.min, Math.min(room.max, to)))
    if (t === k.t) return
    edit([{ op: 'remove', prop: track.prop, t: k.t, ...(track.when ? { when: track.when } : {}) }, { op: 'set', prop: track.prop, t, value: k.v, ...(k.ease !== undefined ? { ease: k.ease } : {}), ...(track.when ? { when: track.when } : {}) }], 'Move key')
    props.onSelect({ ...lane, t })
  }
  return (
    <div
      className={'tl-lane keylane' + (props.plays ? '' : ' dim')}
      data-lane={track.prop}
      data-when={track.when?.is}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        if (disabled || (e.target as Element).closest('.tl-key')) return
        const r = e.currentTarget.querySelector('.tl-keyspan')!.getBoundingClientRect()
        const t = hundredth((e.clientX - r.left) / r.width)
        if (t <= 0 || t >= 1 || track.keys.some((k) => Math.abs(k.t - t) < 0.01)) return
        edit([{ op: 'set', prop: track.prop, t, value: valueBetween(track, t, def.kind), ...(track.when ? { when: track.when } : {}) }], 'Add key')
        props.onSelect({ ...lane, t })
      }}
    >
      <div className="tl-keyspan" style={{ left: props.left, width: span }}>
        {track.keys.map((k, i) => {
          const locked = isLockedKey(def.kind, track, i)
          const end = i === 0 || i === track.keys.length - 1
          const dragging = keyDrag && sameLane(keyDrag, track) && keyDrag.t === k.t && keyDrag.moved
          const t = dragging ? keyDrag.to : k.t
          const on = sel !== null && sameLane(sel, track) && sel.t === k.t
          return (
            <button
              key={i}
              type="button"
              className={'tl-key' + (locked ? ' locked' : '') + (on ? ' sel' : '')}
              style={{ left: `${t * 100}%` }}
              data-prop={track.prop}
              data-t={k.t}
              aria-pressed={on}
              aria-label={`${LANE_NAMES[track.prop]} key at ${Math.round(k.t * 100)}%: ${valueWords(k.v, def)}${locked ? ', fixed' : ''}`}
              title={locked ? `Fixed: ${def.kind === 'enter' ? 'an object that comes in ends as it is on the slide' : def.kind === 'exit' ? 'an object that leaves starts as it is on the slide' : def.kind === 'change' ? 'a change starts as the object was and ends as it is after the click' : 'an emphasis starts and ends as the object is'}` : valueWords(k.v, def)}
              onPointerDown={(e) => {
                e.stopPropagation()
                props.onSelect({ ...lane, t: k.t })
                if (disabled || end) return
                e.currentTarget.setPointerCapture(e.pointerId)
                setKeyDrag({ ...lane, t: k.t, x: e.clientX, span, to: k.t, moved: false })
              }}
              onPointerMove={(e) => {
                if (!keyDrag || !sameLane(keyDrag, track) || keyDrag.t !== k.t) return
                if (!keyDrag.moved && Math.abs(e.clientX - keyDrag.x) < 3) return
                const room = keyRoom(track, i)
                setKeyDrag({ ...keyDrag, moved: true, to: hundredth(Math.max(room.min, Math.min(room.max, k.t + (e.clientX - keyDrag.x) / keyDrag.span))) })
              }}
              onPointerUp={() => {
                if (!keyDrag) return
                const d = keyDrag
                setKeyDrag(null)
                if (d.moved && sameLane(d, track) && d.t === k.t) moveKey(i, d.to)
              }}
              onDoubleClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                const mod = (e.ctrlKey || e.metaKey) && !e.altKey
                if (mod && e.key.toLowerCase() === 'c') {
                  e.preventDefault()
                  e.stopPropagation()
                  copied.current = { prop: track.prop, v: k.v, ...(k.ease !== undefined ? { ease: k.ease } : {}) }
                } else if (mod && e.key.toLowerCase() === 'v') {
                  // Always handled here, so that the slide does not paste objects while a key has the keyboard.
                  e.preventDefault()
                  e.stopPropagation()
                  const c = copied.current
                  if (disabled || !c || c.prop !== track.prop) return
                  // At the playhead when it is inside the clip, else halfway to the next key (or back to the one before).
                  const near = track.keys[i + 1] ?? track.keys[i - 1]!
                  const to = props.pasteAt ?? hundredth((k.t + near.t) / 2)
                  if (to <= 0 || to >= 1) return
                  edit([{ op: 'set', prop: track.prop, t: to, value: c.v, ...(c.ease !== undefined ? { ease: c.ease } : {}), ...(track.when ? { when: track.when } : {}) }], 'Paste key')
                  props.onSelect({ ...lane, t: to })
                } else if (e.key === 'Delete' || e.key === 'Backspace') {
                  e.preventDefault()
                  e.stopPropagation()
                  if (disabled || end) return
                  edit([{ op: 'remove', prop: track.prop, t: k.t, ...(track.when ? { when: track.when } : {}) }], 'Delete key')
                  props.onSelect(null)
                } else if (e.key === 'Enter' && props.onEnter) {
                  // A key reached by Tab is not selected yet: Enter selects it too (audit F-128a).
                  e.preventDefault()
                  e.stopPropagation()
                  if (!on) props.onSelect({ ...lane, t: k.t })
                  props.onEnter()
                } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  e.preventDefault()
                  e.stopPropagation()
                  if (!disabled && !end) moveKey(i, k.t + (e.key === 'ArrowLeft' ? -0.01 : 0.01) * (e.shiftKey ? 10 : 1))
                }
              }}
            />
          )
        })}
      </div>
    </div>
  )
}

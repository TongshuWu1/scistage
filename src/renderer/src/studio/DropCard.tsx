import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Crosshair, Focus, MousePointerClick, Shapes } from 'lucide-react'
import { moduleDef, OTHERS } from '@core/modules'
import { targetsOf } from '@core/motion'
import type { Deck, Slide } from '@core/schema'
import { Button, Checkbox } from '../ui'
import { Row } from '../properties/widgets'
import { nameOf } from './actions'
import { besideBox, preview, type DropDraft } from './draft'
import { KnobRows } from './KnobRows'
import { isTextField } from '../app/shared'

/** The object's box on screen, to put the card beside it. */
const boxOf = (id: string | null): DOMRect | null => (id ? (document.querySelector(`.canvas-stage .comp[data-id="${CSS.escape(id)}"]`)?.getBoundingClientRect() ?? null) : null)

/**
 * The drop card (spec A4b, frames B and C of the v3 mockup): a module put on an object, as a draft. Its knobs,
 * the objects of its slots (picked on the slide), and for a module that dims the other objects, which it dims and
 * why the rest are left out. Nothing is in the presentation until Apply; Cancel and Esc leave it as it was.
 */
export function DropCard({ deck, slide, draft, selectedIds, onChange, onApply, onCancel, onPickStart }: {
  deck: Deck
  slide: Slide
  draft: DropDraft
  selectedIds: string[]
  onChange: (d: DropDraft) => void
  /** Returns the refusal in words, or null when it went in. */
  onApply: () => string | null
  onCancel: () => void
  /** Picking starts: the selection is cleared, so that a click picks the object under it (not the one selected). */
  onPickStart: () => void
}): React.JSX.Element | null {
  const def = moduleDef(draft.module, deck)
  const card = useRef<HTMLDivElement>(null)
  const back = useRef<Element | null>(document.activeElement)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  const placedFor = useRef<string | null>(null)
  const p = useMemo(() => preview(deck, draft), [deck, draft])
  const picking = draft.picking
  const slot = def?.slots.find((s) => s.name === picking)

  // While a slot is being picked, what is selected on the slide fills it.
  const latest = useRef(draft)
  latest.current = draft
  const lastSel = useRef(selectedIds)
  useEffect(() => {
    if (lastSel.current === selectedIds) return
    lastSel.current = selectedIds
    const d = latest.current
    if (!d.picking || !slot || selectedIds.length === 0) return
    // An object inside a group is animated with its group, so it cannot fill a slot by itself (audit, PR 102).
    const inside = selectedIds.find((id) => !targetsOf(slide).has(id))
    if (inside) {
      onChange({ ...d, error: `${nameOf(slide, inside)} is inside a group, and a group is animated as one. Pick the group, or ungroup it first.` })
      return
    }
    onChange({ ...d, slots: { ...d.slots, [d.picking]: slot.many ? [...selectedIds] : [selectedIds[0]!] }, picking: slot.many ? d.picking : null, error: null })
  }, [selectedIds, slot, slide, onChange])

  // While the card is open it owns the keyboard (audit Q1 on PR 102): Delete, Backspace, the arrows, Cut and
  // Duplicate do nothing to the slide; in any text field they keep their own meaning. Esc stops picking
  // first, else Cancel. All caught before the slide's own keys.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      // Q4: any text field keeps its keys (the card's own, the speaker notes, the Properties search, text being edited).
      const inField = e.target instanceof Element && (isTextField(e.target) || e.target.tagName === 'SELECT')
      const mod = e.ctrlKey || e.metaKey
      const slideKey = ['Delete', 'Backspace', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) || (mod && ['x', 'd', 'X', 'D'].includes(e.key))
      if (slideKey) {
        if (inField) return
        // The card's own buttons keep Left/Right (a choice of words) only inside the card.
        if (card.current?.contains(e.target as Node) && e.key.startsWith('Arrow')) return
        e.preventDefault()
        e.stopPropagation()
        return
      }
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      if (latest.current.picking) onChange({ ...latest.current, picking: null })
      else onCancel()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onChange, onCancel])

  // Focus goes into the card once it is placed (hidden until then), and back where it was when it closes.
  const placed = at !== null
  useEffect(() => {
    if (placed) card.current?.querySelector<HTMLElement>('button:not([disabled]), input, select')?.focus()
  }, [placed])
  useEffect(() => {
    const was = back.current
    return () => {
      const obj = draft.anchor ? document.querySelector<HTMLElement>(`.object-row[data-id="${CSS.escape(draft.anchor)}"]`) : null
      const to = was instanceof HTMLElement && was.isConnected ? was : obj
      to?.focus()
    }
    // Only on open and close.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Beside the object, on the side with room, never over it (design, A4b polish): right, left, below, above,
  // first within the slide's area, then within the window. Else at the top right of the slide, as before.
  useLayoutEffect(() => {
    const el = card.current
    if (!el) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    const own = boxOf(draft.anchor) ?? boxOf(draft.slots[def?.slots[0]?.name ?? '']?.[0] ?? null)
    // Placed once for where its object is: a click on another object while it is open does not move it.
    const key = own ? `${Math.round(own.left)},${Math.round(own.top)},${Math.round(own.width)},${Math.round(own.height)},${window.innerWidth},${window.innerHeight}` : 'none'
    if (placedFor.current === key) return
    placedFor.current = key
    const box = own
    const stage = document.querySelector('.canvas-stage')?.getBoundingClientRect()
    const area = document.querySelector('main.canvas')?.getBoundingClientRect()
    const win = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }
    const spot = box ? besideBox(box, w, h, area ? [area, win] : [win]) : null
    let left = spot?.left ?? (stage?.right ?? window.innerWidth) - w - 24
    let top = spot?.top ?? (stage?.top ?? 80) + 24
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8))
    top = Math.max(8, Math.min(top, window.innerHeight - h - 8))
    setAt((old) => (old && Math.abs(old.left - left) < 1 && Math.abs(old.top - top) < 1 ? old : { left, top }))
  })

  if (!def) return null
  const others = def.parts.some((x) => x.slot === OTHERS)
  const first = def.slots[0]
  const on = first ? (draft.slots[first.name] ?? []) : []
  const title = `${def.name}${on.length > 0 ? ` on ${on.map((id) => nameOf(slide, id)).join(', ')}` : ''}${typeof draft.click === 'number' ? ` · click ${draft.click}` : draft.click === 'new' ? ' · new click' : ''}`
  const IconOf = def.id === 'focus' ? Focus : def.start.kind === 'clicked' ? MousePointerClick : Shapes
  const lockedStart = draft.editing !== null && def.start.kind === 'clicked' ? def.start.slot : null
  const set = (d: Partial<DropDraft>): void => onChange({ ...draft, error: null, ...d })
  const apply = (): void => {
    const error = onApply()
    if (error) set({ error })
  }
  return (
    <div
      ref={card}
      className="drop-card"
      role="dialog"
      aria-label={title}
      style={at ? { left: at.left, top: at.top } : { visibility: 'hidden' }}
      onKeyDown={(e) => {
        // Enter in a field applies, as in a dialog; not on a button (it presses itself).
        if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT' && (e.target as HTMLInputElement).type !== 'checkbox') {
          e.preventDefault()
          ;(e.target as HTMLInputElement).blur()
          setTimeout(apply)
        }
      }}
    >
      <h2 className="drop-card-title">
        <IconOf size={14} aria-hidden="true" />
        <span>{title}</span>
      </h2>
      <div className="drop-card-body">
        {def.slots.map((s) => {
          const ids = draft.slots[s.name] ?? []
          const isPicking = picking === s.name
          const names = ids.map((id) => nameOf(slide, id)).join(', ')
          return (
            <Row key={s.name} label={s.label} keywords="slot objects">
              <button
                type="button"
                className={'drop-pick' + (isPicking ? ' picking' : '') + (ids.length === 0 ? ' empty' : '')}
                aria-pressed={isPicking}
                aria-label={`${s.label}: ${ids.length === 0 ? 'none yet' : names}. ${isPicking ? 'Click objects on the slide; press again when done.' : 'Press, then click objects on the slide.'}`}
                disabled={lockedStart === s.name}
                title={lockedStart === s.name ? `${def.name} starts when this object is clicked. To start it from another object, remove it and put it on again.` : s.hint}
                onClick={() => {
                  if (!isPicking) onPickStart()
                  set({ picking: isPicking ? null : s.name })
                }}
              >
                <span className="drop-pick-text">{ids.length > 0 ? names : isPicking ? (s.many ? 'Click objects on the slide…' : 'Click an object on the slide…') : s.optional ? 'None' : 'Pick on the slide…'}</span>
                <Crosshair size={13} aria-hidden="true" />
              </button>
            </Row>
          )
        })}
        <KnobRows def={def} knobs={draft.knobs} of={` of ${def.name}`} onSet={(name, value) => set({ knobs: { ...draft.knobs, [name]: value } })} />
        {others && p.use && (
          <>
            <div className="drop-list-head">
              <h3>Dims</h3>
              <span>{p.dims.filter((id) => !draft.except.includes(id)).length} of {p.dims.length} object{p.dims.length === 1 ? '' : 's'}</span>
            </div>
            {p.dims.length === 0 ? (
              <p className="drop-none">Nothing else on the slide to dim on this click.</p>
            ) : (
              <ul className="drop-list" aria-label="Dims">
                {p.dims.map((id) => (
                  <li key={id}>
                    <Checkbox checked={!draft.except.includes(id)} onChange={(v) => set({ except: v ? draft.except.filter((x) => x !== id) : [...draft.except, id] })}>
                      {nameOf(slide, id)}
                    </Checkbox>
                  </li>
                ))}
              </ul>
            )}
            {p.leftOut.length > 0 && (
              <>
                <div className="drop-list-head">
                  <h3>Left out</h3>
                  <span>not dimmed</span>
                </div>
                <ul className="drop-list left-out" aria-label="Left out">
                  {p.leftOut.map((o) => (
                    <li key={o.id}>
                      <span className="drop-out-name">{nameOf(slide, o.id)}</span>
                      <span className="drop-out-why">{o.why}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
        {(draft.error ?? (p.error && !p.error.startsWith('Pick ') ? p.error : null)) && (
          <p className="drop-error" role="alert">
            {draft.error ?? p.error}
          </p>
        )}
      </div>
      <div className="drop-card-actions">
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="primary" onClick={apply}>
          Apply
        </Button>
      </div>
    </div>
  )
}

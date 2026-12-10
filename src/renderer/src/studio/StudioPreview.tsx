import { useLayoutEffect, useRef, useState } from 'react'
import { boundsOf } from '@core/geometry'
import { findObject } from '@core/motion'
import type { AnyModule } from '@core/modules'
import type { Deck } from '@core/schema'
import { Stage, type Box } from '../components/Stage'
import { slotColour, startOf, type Preview } from './model'

interface Frame {
  id: string
  slot: number
  label: string
  left: number
  top: number
  width: number
  height: number
  /** The tag goes on the first frame of a slot only. */
  tag: boolean
}

/** Drawn smaller than this (%), the slot labels would cover the slide: they show on hover or focus only (PR 4, design). */
const SMALL_FIT = 20

/**
 * The Studio's preview (spec A4c, 5): the slide, read only for objects, holding the module's click at `ms`. Each
 * slot's objects get a 2 px frame in the slot's colour, with a tag naming the slot on the first; the objects the
 * module does not touch are dimmed. The state bar above follows how the module starts.
 */
export function StudioPreview(props: {
  deck: Deck
  def: AnyModule
  preview: Preview
  /** The slide's number when previewing a use, for the stage's footer. */
  number: number
  ms: number
  /** A new value draws the stage again from scratch (the module or the preview changed). */
  stageKey: string
  caption: string
  onState: (open: boolean) => void
  /** An object in a slot was clicked: its slot's first lane is selected. */
  onSlot: (slot: string) => void
  /** Recording (A4c PR 4): the object of the effect whose keys are open can be moved or resized at the held playhead. */
  record?: { id: string; onChange: (offset: Box, by: Box) => void }
  /** What the line under the preview says about recording: where keys go (and for how many objects), or why recording is off here. */
  recording?: { on: true; clip: string; all: string | null } | { on: false; why: string }
  /** An object outside the module was clicked. */
  onOther: () => void
}): React.JSX.Element {
  const { deck, def, preview, ms } = props
  const host = useRef<HTMLDivElement>(null)
  const [frames, setFrames] = useState<Frame[]>([])
  const [fit, setFit] = useState<number | null>(null)
  const start = startOf(def)
  const atEnd = preview.length > 0 && ms >= preview.length - 0.5
  const atStart = ms <= 0.5
  const inSlots = new Set(Object.values(preview.slots).flat())
  const lit = new Set([...inSlots, ...preview.touched])
  const slotKey = JSON.stringify(preview.slots)

  // Frames are measured from where the stage is drawn: again when the window or the panels change size.
  useLayoutEffect(() => {
    const el = host.current
    if (!el) return
    const measure = (): void => {
      const stage = el.querySelector<HTMLElement>('.stage')
      if (!stage) return
      const r = stage.getBoundingClientRect()
      const h = el.getBoundingClientRect()
      const k = r.width / deck.canvas.width
      setFit(Math.round(k * 100))
      const out: Frame[] = []
      def.slots.forEach((s, i) => {
        ;(preview.slots[s.name] ?? []).forEach((id, n) => {
          const c = findObject(preview.slide.components, id)
          if (!c) return
          const b = boundsOf(c)
          out.push({ id, slot: i, label: s.label, left: r.left - h.left + b.x * k, top: r.top - h.top + b.y * k, width: b.w * k, height: b.h * k, tag: n === 0 })
        })
      })
      setFrames(out)
    }
    measure()
    // The stage scales itself after its box changes (and by a transform, which no observer sees): measure again
    // over the next two frames, so the frames never stay where the old size put them.
    let frame = 0
    const again = (): void => {
      measure()
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        measure()
        frame = requestAnimationFrame(measure)
      })
    }
    const ro = new ResizeObserver(again)
    ro.observe(el)
    const stage = el.querySelector<HTMLElement>('.stage')
    if (stage) ro.observe(stage)
    return () => {
      ro.disconnect()
      cancelAnimationFrame(frame)
    }
    // The frames follow the objects, the slots and the stage's size.
  }, [props.stageKey, slotKey, preview.slide, def, deck.canvas.width])

  // Objects the module does not touch are dimmed: by their element, so the module's own opacity animations stay untouched.
  useLayoutEffect(() => {
    const el = host.current
    if (!el) return
    for (const c of el.querySelectorAll<HTMLElement>('.stage > .comp[data-id]')) c.classList.toggle('studio-dim', !lit.has(c.dataset['id'] ?? ''))
  })

  return (
    <div className="studio-preview">
      <div className="studio-statebar" role="group" aria-label="How it starts">
        <span className="studio-swatch" aria-hidden="true" />
        <b title={def.name}>{def.name}</b>
        {start.kind === 'toggle' ? (
          <>
            <span className="studio-muted">State</span>
            <div className="studio-seg" role="radiogroup" aria-label="State">
              <button type="button" role="radio" aria-checked={atStart} onClick={() => props.onState(false)}>
                Closed
              </button>
              <button type="button" role="radio" aria-checked={atEnd} onClick={() => props.onState(true)}>
                Open
              </button>
            </div>
          </>
        ) : (
          <span className="studio-muted">{start.text}</span>
        )}
      </div>
      <div
        ref={host}
        className={'canvas-stage studio-stage' + (fit !== null && fit < SMALL_FIT ? ' small' : '')}
        onClick={(e) => {
          const id = (e.target as HTMLElement).closest<HTMLElement>('.stage > .comp[data-id]')?.dataset['id']
          if (!id) return
          const slot = def.slots.find((s) => (preview.slots[s.name] ?? []).includes(id))
          if (slot) props.onSlot(slot.name)
          else if (!lit.has(id)) props.onOther()
        }}
      >
        <Stage key={props.stageKey} deck={deck} slide={preview.slide} number={props.number} step={1} fromStep={0} moment={{ ms, run: false, token: 0 }} stillVideos record={props.record} />
        <div className="studio-frames" aria-hidden="true">
          {frames.map((f) => (
            <div key={f.id} className={'studio-frame' + (preview.standIns ? ' stand-in' : '')} style={{ left: f.left, top: f.top, width: f.width, height: f.height, ['--slot' as string]: slotColour(f.slot) }}>
              {f.tag && <span className="studio-tag">{f.label}</span>}
            </div>
          ))}
        </div>
      </div>
      <div className="studio-foot">
        {props.recording?.on ? (
          <span className="studio-rec" data-testid="recording">
            <span className="rec-dot" aria-hidden="true" />
            Recording into {props.recording.clip}
            {props.recording.all ? ` ${props.recording.all}` : ''} · drag the dashed frame to write a key here
          </span>
        ) : props.recording ? (
          <span className="studio-rec-off" data-testid="recording-off" title={props.recording.why}>
            {props.recording.why}
          </span>
        ) : (
          <span title={props.caption}>{props.caption}</span>
        )}
        <span className="spacer" />
        <span>
          {!preview.standIns && lit.size < preview.slide.components.length ? 'Other objects dimmed · ' : ''}Fit {fit ?? '–'}%
        </span>
      </div>
    </div>
  )
}

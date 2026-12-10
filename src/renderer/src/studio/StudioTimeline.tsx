import { useLayoutEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { CLIPS } from '@core/clips'
import type { AnyModule } from '@core/modules'
import type { Deck, ModuleDef } from '@core/schema'
import { ContextMenu, type MenuItem } from '../ui'
import { addPart, removePart, setPart } from './edit'
import type { OnEdit } from './StudioPanels'
import { inSeconds, tickLabel, tickStep } from '@core/timeline'
import { barWords, emptyLaneWords, foldedLine, lanesOf, partKnobs, partName, partSpan, slotColour, timelineWords, type Preview } from './model'

/** The names column. */
const NAMES = 210
/** Room at both ends of the time area. */
const PAD = 10

/**
 * The Studio's timeline (spec A4c, 6): one lane per part, grouped by slot, with the slot's colour dot and name on
 * its first lane. Parts whose "plays when" does not match the previewed values fold into one line. A4c part 1
 * shows it: bars are picked, not dragged, and the ruler moves the playhead.
 */
export function StudioTimeline(props: {
  deck: Deck
  def: AnyModule
  preview: Preview
  values: Record<string, unknown>
  ms: number
  onMs: (ms: number) => void
  part: number | null
  onPart: (part: number | null) => void
  unfold: boolean
  onUnfold: () => void
  /** A module of one's own: bars drag, keys move and delete them, "+ Effect" adds one (A4c part 2). */
  onEdit: OnEdit | null
  onStatus: (text: string) => void
}): React.JSX.Element {
  const own = props.onEdit ? (props.def as ModuleDef) : null
  const edit: OnEdit = props.onEdit ?? (() => false)
  const [adding, setAdding] = useState<{ x: number; y: number } | null>(null)
  /** The keyboard moved in the timeline last (the ring shows), not the mouse (design note 3). */
  const [kb, setKb] = useState(false)
  /** The bar being dragged: what moves, from where. */
  const drag = useRef<{ part: number; what: 'body' | 'end'; x: number; at: number; ms: number; key: string; moved: boolean } | null>(null)
  const { deck, def, preview, values, ms, part } = props
  const { lanes, folded } = lanesOf(def, values, props.unfold)
  const fold = props.unfold ? null : foldedLine(def, folded)
  const area = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(600)
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])
  // Fit: the whole module in the time area, with a little room after its end.
  const total = Math.max(preview.length, 100) * 1.25
  const span = Math.max(50, width - NAMES - 2 * PAD)
  const scale = span / total
  const x = (t: number): number => NAMES + PAD + t * scale
  const step = tickStep(scale)
  const ticks: number[] = []
  // Design note 2: labels are never cut, so a tick whose label would pass the right edge is left out.
  for (let t = 0; t <= total; t += step) if (x(t) + 8 * tickLabel(t).length + 6 <= width) ticks.push(t)
  const fromX = (clientX: number): number => {
    const r = area.current!.getBoundingClientRect()
    return Math.max(0, Math.min(preview.length, (clientX - r.left - NAMES - PAD) / scale))
  }
  const bars = lanes.filter((l) => l.part !== null).map((l) => l.part!)
  const moveSel = (d: number): void => {
    if (bars.length === 0) return
    const at = part === null ? -1 : bars.indexOf(part)
    const next = bars[Math.max(0, Math.min(bars.length - 1, at === -1 ? 0 : at + d))]
    if (next !== undefined) props.onPart(next)
  }
  return (
    <section className="studio-timeline" aria-label="Timeline">
      <div className="studio-tl-head">
        <b>Timeline</b>
        <span className="studio-muted">{timelineWords(def)}</span>
        {own && (
          <button
            type="button"
            className="studio-tl-add"
            aria-haspopup="menu"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              setAdding({ x: r.left, y: r.bottom + 4 })
            }}
          >
            <Plus size={14} aria-hidden="true" />
            Effect
          </button>
        )}
      </div>
      {adding && own && (
        <ContextMenu
          x={adding.x}
          y={adding.y}
          items={clipMenu(deck, (clip) => {
            // On the selected effect's slot, else the first slot (or the other objects for a module without slots).
            const slot = (part !== null ? def.parts[part]?.slot : undefined) ?? def.slots[0]?.name ?? def.parts[0]!.slot
            if (edit(addPart(own, slot, clip, deck), 'Add effect')) props.onPart(own.parts.length)
          })}
          onClose={() => setAdding(null)}
        />
      )}
      <div
        ref={area}
        className={'studio-tl-rows' + (kb ? ' kb' : '')}
        onPointerDownCapture={() => setKb(false)}
        onKeyDownCapture={(e) => e.key !== ' ' && setKb(true)}
        role="listbox"
        aria-label="Effects of the module"
        tabIndex={0}
        aria-activedescendant={part !== null ? `studio-bar-${part}` : undefined}
        onKeyDown={(e) => {
          if (own && part !== null && e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
            // Alt+Left/Right: the selected bar earlier or later by 10 ms, 100 ms with Shift (spec A4c 10).
            const p = def.parts[part]
            if (p) edit(setPart(own, part, { at: Math.max(0, p.at + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 100 : 10)) }), `Move ${partName(def, part, deck)}`, `nudge:${def.id}:${part}`)
          } else if (own && part !== null && (e.key === 'Delete' || e.key === 'Backspace')) {
            const name = partName(def, part, deck)
            if (edit(removePart(own, part), `Delete ${name}`)) {
              props.onPart(null)
              props.onStatus(`Deleted ${name}. Ctrl+Z brings it back.`)
            }
          } else if (e.altKey) return
          else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') moveSel(1)
          else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') moveSel(-1)
          else return
          e.preventDefault()
          e.stopPropagation()
        }}
      >
        <div
          className="studio-tl-ruler"
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.currentTarget.setPointerCapture(e.pointerId)
            props.onMs(fromX(e.clientX))
          }}
          onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && props.onMs(fromX(e.clientX))}
        >
          <span className="studio-tl-name studio-muted">
            {def.name} · {inSeconds(preview.length)}
          </span>
          {ticks.map((t) => (
            <span key={t} className="studio-tick" style={{ left: x(t) }}>
              {tickLabel(t)}
            </span>
          ))}
          <span className="studio-ph-label" style={{ left: x(ms) }}>
            {inSeconds(ms)}
          </span>
        </div>
        {lanes.map((l) => {
          const name = (
            <span className="studio-tl-name">
              {l.first && <i className="studio-dot" style={l.colour !== null ? { ['--slot' as string]: slotColour(l.colour) } : undefined} aria-hidden="true" />}
              <span className={l.first ? '' : 'studio-muted'}>{l.label}</span>
              {l.part !== null && def.parts[l.part]?.when && <span className="studio-cond">{whenWords(def, l.part)}</span>}
            </span>
          )
          if (l.part === null)
            return (
              <div key={l.key} className="studio-lane empty">
                {name}
                <span className="studio-lane-note" style={{ left: x(0) }}>
                  {emptyLaneWords(def, l.slot)}
                </span>
              </div>
            )
          const p = l.part
          const s = partSpan(def, p, preview, deck)
          const pills = partKnobs(def, p)
          const label = partName(def, p, deck)
          const bar = barWords(def, p, deck)
          return (
            <div key={l.key} className="studio-lane">
              {name}
              <div
                id={`studio-bar-${p}`}
                role="option"
                aria-selected={part === p}
                aria-label={`${label} on ${l.label}${l.off ? ' (plays on other slides)' : ''}`}
                className={'studio-bar' + (part === p ? ' sel' : '') + (l.off ? ' off' : '')}
                style={{ left: x(s.at), width: Math.max(12, s.ms * scale) }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return
                  props.onPart(p)
                  const q = def.parts[p]
                  if (!own || !q) return
                  const r = e.currentTarget.getBoundingClientRect()
                  // An 8 px grab zone at the end changes the length (spec A4c S1); a knob's length has none (C2).
                  const atEnd = r.right - e.clientX <= 8
                  if (atEnd && typeof q.ms === 'object') {
                    props.onStatus(`Length comes from the ${knobLabel(def, q.ms)} knob. Pick a fixed length in Properties to drag it.`)
                    return
                  }
                  e.currentTarget.setPointerCapture(e.pointerId)
                  drag.current = { part: p, what: atEnd ? 'end' : 'body', x: e.clientX, at: q.at, ms: s.ms, key: `drag:${def.id}:${p}:${Date.now()}`, moved: false }
                }}
                onPointerMove={(e) => {
                  const d = drag.current
                  if (!d || !own || !e.currentTarget.hasPointerCapture(e.pointerId)) return
                  const dt = Math.round((e.clientX - d.x) / scale / 10) * 10
                  if (!d.moved && Math.abs(e.clientX - d.x) < 3) return
                  d.moved = true
                  const name = partName(def, d.part, deck)
                  if (d.what === 'body') edit(setPart(own, d.part, { at: Math.max(0, d.at + dt) }), `Move ${name}`, d.key)
                  else edit(setPart(own, d.part, { ms: Math.max(0, d.ms + dt) }), `Change length of ${name}`, d.key)
                }}
                onPointerUp={() => (drag.current = null)}
                onPointerCancel={() => (drag.current = null)}
              >
                {own && typeof def.parts[p]?.ms !== 'object' && <span className="studio-bar-end" aria-hidden="true" />}
                <span className="studio-bar-name">{bar.text}</span>
                {(bar.pill ? [bar.pill, ...pills.filter((x) => x !== bar.pill)] : pills).map((k) => (
                  <span key={k} className="studio-pill">
                    {k}
                  </span>
                ))}
              </div>
            </div>
          )
        })}
        {fold && (
          <div className="studio-lane fold">
            <span className="studio-tl-name" />
            <span className="studio-lane-note" style={{ left: x(0) }}>
              {fold}{' '}
              <button type="button" className="studio-link" onClick={props.onUnfold}>
                Show them
              </button>
            </span>
          </div>
        )}
        <div className="studio-ph" style={{ left: x(ms) }} aria-hidden="true" />
      </div>
    </section>
  )
}

/** "Effect = Wipe": the knob and the value a part plays for. */
function whenWords(def: AnyModule, i: number): string {
  const w = def.parts[i]?.when
  if (!w) return ''
  const k = def.knobs.find((x) => x.name === w.knob)
  return `${k?.label ?? w.knob} = ${k?.choices?.find((c) => c.value === w.is)?.label ?? w.is}`
}

const KIND_GROUPS: [string, string][] = [['enter', 'Comes in'], ['exit', 'Goes out'], ['emphasis', 'Attention'], ['change', 'Change']]

/** "+ Effect": the clips by group, built-in then the presentation's own. */
function clipMenu(deck: Deck, pick: (clip: string) => void): MenuItem[] {
  const all = [...CLIPS.filter((c) => !c.importOnly), ...deck.clips]
  return KIND_GROUPS.map(([kind, group]) => ({ label: group, submenu: all.filter((c) => c.kind === kind).map((c) => ({ label: c.name, onClick: () => pick(c.id) })) })).filter((g) => g.submenu.length > 0)
}

/** The label of the knob a value reads. */
function knobLabel(def: AnyModule, v: { $knob: string }): string {
  return def.knobs.find((k) => k.name === v.$knob)?.label ?? v.$knob
}

import { useLayoutEffect, useRef, useState } from 'react'
import type { AnyModule } from '@core/modules'
import type { Deck } from '@core/schema'
import { inSeconds, tickLabel, tickStep } from '@core/timeline'
import { emptyLaneWords, foldedLine, lanesOf, partKnobs, partName, partSpan, slotColour, timelineWords, type Preview } from './model'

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
}): React.JSX.Element {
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
  for (let t = 0; t <= total; t += step) ticks.push(t)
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
      </div>
      <div
        ref={area}
        className="studio-tl-rows"
        role="listbox"
        aria-label="Effects of the module"
        tabIndex={0}
        aria-activedescendant={part !== null ? `studio-bar-${part}` : undefined}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowRight') moveSel(1)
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
                onClick={() => props.onPart(p)}
              >
                <span className="studio-bar-name">{label}</span>
                {pills.map((k) => (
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

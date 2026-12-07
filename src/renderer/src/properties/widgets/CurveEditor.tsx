import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { bezierOf, EASES, easeCss, type EaseId, type MotionLib } from '@core/clips'
import { beginGesture, endGesture } from '../../gesture'

type Bezier = [number, number, number, number]

// The graph: time runs to the right from 0 to 1, progress goes up from -0.5 to 1.5, so that a curve
// can dip below its start (anticipation) and rise past its end (overshoot).
const W = 228
const H = 228
const PAD = 14
const [Y_MIN, Y_MAX] = [-0.5, 1.5]
const px = (t: number): number => PAD + t * (W - 2 * PAD)
const py = (v: number): number => H - PAD - ((v - Y_MIN) / (Y_MAX - Y_MIN)) * (H - 2 * PAD)
const round = (v: number): number => Math.round(v * 100) / 100

/** The presets that are one cubic curve, and so can be the start of one's own. Bounce and Jump at the end are not. */
const STARTS: EaseId[] = ['smooth', 'slowDown', 'speedUp', 'linear', 'overshoot']
export const bezierText = (b: readonly number[]): string => `cubic-bezier(${b.map(round).join(', ')})`
/** The curve to start from: the one in use when it is a cubic curve, else Smooth. */
export function startBezier(ease: string, lib: MotionLib): Bezier {
  const css = easeCss(ease, lib)
  return css === 'linear' ? [0, 0, 1, 1] : (bezierOf(css) ?? bezierOf(EASES.smooth.css)!)
}

/**
 * The curve editor (spec A2, 3.3): a graph with two round handles, the presets to start from, a dot that
 * shows the curve as movement, the curve as text (it can be pasted), and "Save as" for My curves.
 * Every change is the animation's new curve at once; one drag is one undo step. It floats over the window
 * and stays open while one plays the click, until Done, Close or Esc.
 */
export function CurveEditor(props: {
  value: string
  lib: MotionLib
  label: string
  /** The row of curves it belongs to: the editor floats beside the panel at that height, 260 px wide, inside the window. */
  anchor: HTMLElement
  onChange: (ease: string) => void
  /** Keep the curve under a name in the presentation. Gives the saved curve's id, or null when it could not be saved. */
  onSave: (name: string, bezier: Bezier) => string | null
  onClose: () => void
}): React.JSX.Element {
  const { lib } = props
  const b = startBezier(props.value, lib)
  const saved = lib.eases.find((e) => e.id === props.value)
  const [text, setText] = useState<string | null>(null)
  const [name, setName] = useState<string | null>(null)
  const svg = useRef<SVGSVGElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const el = box.current!
    const row = props.anchor.getBoundingClientRect()
    // Beside the panel, level with the row of curves, so that the row and the rest of the panel stay in view.
    const panel = props.anchor.closest('.dock')?.getBoundingClientRect()
    const beside = (panel?.left ?? row.left) - el.offsetWidth - 8
    const left = Math.max(8, Math.min(window.innerWidth - el.offsetWidth - 8, beside))
    const top = Math.max(8, Math.min(window.innerHeight - el.offsetHeight - 8, row.top + row.height / 2 - el.offsetHeight / 2))
    setPlace({ left, top })
    el.querySelector<SVGElement>('.curve-handle')?.focus({ preventScroll: true })
  }, [props.anchor])
  const dragging = useRef<0 | 1 | null>(null)
  const set = (next: Bezier): void => props.onChange(bezierText(next))

  const at = (e: React.PointerEvent): [number, number] => {
    const r = svg.current!.getBoundingClientRect()
    const t = (e.clientX - r.left - PAD) / (W - 2 * PAD)
    const v = Y_MIN + ((H - PAD - (e.clientY - r.top)) / (H - 2 * PAD)) * (Y_MAX - Y_MIN)
    return [round(Math.max(0, Math.min(1, t))), round(Math.max(Y_MIN, Math.min(Y_MAX, v)))]
  }
  const handle = (i: 0 | 1): React.JSX.Element => {
    const [t, v] = [b[i * 2]!, b[i * 2 + 1]!]
    return (
      <circle
        className="curve-handle"
        cx={px(t)}
        cy={py(v)}
        r="7"
        tabIndex={0}
        role="slider"
        aria-label={i === 0 ? 'First handle' : 'Second handle'}
        aria-valuetext={`time ${t}, progress ${v}`}
        aria-valuenow={v}
        data-handle={i + 1}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          dragging.current = i
          beginGesture()
        }}
        onPointerMove={(e) => {
          if (dragging.current !== i) return
          const [nt, nv] = at(e)
          set(i === 0 ? [nt, nv, b[2], b[3]] : [b[0], b[1], nt, nv])
        }}
        onPointerUp={() => {
          if (dragging.current === null) return
          dragging.current = null
          endGesture()
        }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 0.1 : 0.01
          const by: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }
          const d = by[e.key]
          if (!d) return
          e.preventDefault()
          e.stopPropagation()
          const [nt, nv] = [round(Math.max(0, Math.min(1, t + d[0]))), round(Math.max(Y_MIN, Math.min(Y_MAX, v + d[1])))]
          set(i === 0 ? [nt, nv, b[2], b[3]] : [b[0], b[1], nt, nv])
        }}
      />
    )
  }
  const typed = text !== null ? bezierOf(text) : null
  const bad = text !== null && text.trim() !== '' && (!typed || typed[1] < -2 || typed[1] > 3 || typed[3] < -2 || typed[3] > 3)
  const commitText = (): void => {
    if (text === null) return
    if (typed && !bad) set(typed)
    if (!bad) setText(null)
  }
  const css = `cubic-bezier(${b.join(',')})`

  return createPortal(
    <div
      ref={box}
      className="curve-editor"
      role="group"
      aria-label={props.label}
      style={place ? { left: place.left, top: place.top } : { left: 0, top: 0, visibility: 'hidden' }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        props.onClose()
      }}
    >
      <div className="curve-starts" role="group" aria-label="Start from">
        {STARTS.map((id) => (
          <button key={id} type="button" className="curve-start" onClick={() => props.onChange(id)} aria-pressed={props.value === id}>
            {EASES[id].name}
          </button>
        ))}
      </div>
      {/* The curve as movement: the dot crosses in the animation's own rhythm, again and again. */}
      <div className="curve-run" aria-hidden="true">
        <span key={css} className="curve-dot" style={{ animationTimingFunction: css }} />
      </div>
      <svg ref={svg} className="curve-graph" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="The curve: time runs to the right, progress goes up">
        <rect className="curve-unit" x={px(0)} y={py(1)} width={px(1) - px(0)} height={py(0) - py(1)} />
        <line className="curve-even" x1={px(0)} y1={py(0)} x2={px(1)} y2={py(1)} />
        <line className="curve-arm" x1={px(0)} y1={py(0)} x2={px(b[0])} y2={py(b[1])} />
        <line className="curve-arm" x1={px(1)} y1={py(1)} x2={px(b[2])} y2={py(b[3])} />
        <path className="curve-line" d={`M${px(0)} ${py(0)} C ${px(b[0])} ${py(b[1])}, ${px(b[2])} ${py(b[3])}, ${px(1)} ${py(1)}`} />
        {handle(0)}
        {handle(1)}
      </svg>
      <input
        className={'curve-text' + (bad ? ' invalid' : '')}
        aria-label="The curve as text"
        aria-invalid={bad || undefined}
        spellCheck={false}
        value={text ?? bezierText(b)}
        onChange={(e) => setText(e.target.value)}
        onBlur={commitText}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commitText()
          if (e.key === 'Escape') setText(null)
          e.stopPropagation()
        }}
      />
      {bad && <div className="curve-problem">Write cubic-bezier(a, b, c, d), with a and c between 0 and 1.</div>}
      {name === null ? (
        <div className="curve-actions">
          <button type="button" className="curve-btn" onClick={() => setName(saved?.name ?? '')}>
            Save as…
          </button>
          <button type="button" className="curve-btn" onClick={props.onClose}>
            Done
          </button>
        </div>
      ) : (
        <form
          className="curve-actions"
          onSubmit={(e) => {
            e.preventDefault()
            const given = name.trim()
            if (given === '') return
            const id = props.onSave(given, b)
            if (id) {
              props.onChange(id)
              setName(null)
            }
          }}
        >
          <input className="curve-text" aria-label="Name of the curve" placeholder="Name, such as Snappy" autoFocus maxLength={80} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => (e.key === 'Escape' ? setName(null) : undefined, e.stopPropagation())} />
          <button type="submit" className="curve-btn primary" disabled={name.trim() === ''}>
            Save
          </button>
        </form>
      )}
      {name !== null && lib.eases.some((e) => e.name === name.trim()) && <div className="curve-note">A curve with this name exists: saving changes it everywhere it is used.</div>}
    </div>,
    document.body
  )
}

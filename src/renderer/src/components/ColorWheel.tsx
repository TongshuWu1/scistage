import { useEffect, useRef, useState } from 'react'
import { hexToHsv, hsvToHex, hueAt, type Hsv } from '@core/color'
import { beginGesture, endGesture } from '../gesture'

const SIZE = 184
const RING = 18
/** The square sits inside the ring, with a little air around its corners. */
const SQUARE = Math.floor(((SIZE / 2 - RING - 6) * 2) / Math.SQRT2)

/**
 * Any colour: a ring for the hue, and inside it a square for how strong (left to right) and how
 * bright (bottom to top) the colour is. Drag either, or use the arrow keys (Shift: bigger steps).
 * `onChange` is called while dragging, so the slide shows the colour at once.
 */
export function ColorWheel({ value, onChange }: { value: string | null; onChange: (hex: string) => void }): React.JSX.Element {
  // Hue and strength are kept here: black has no hue of its own, and the knobs must not jump when the colour passes through it.
  const [hsv, setHsv] = useState<Hsv>(() => (value && hexToHsv(value)) || { h: 215, s: 0.8, v: 0.9 })
  const sent = useRef<string | null>(null)
  useEffect(() => {
    if (!value || value.toLowerCase() === sent.current) return
    const next = hexToHsv(value)
    if (next) setHsv((old) => (hsvToHex(old) === value.toLowerCase() ? old : { h: next.s === 0 || next.v === 0 ? old.h : next.h, s: next.v === 0 ? old.s : next.s, v: next.v }))
  }, [value])
  const set = (next: Hsv): void => {
    setHsv(next)
    const hex = hsvToHex(next)
    if (hex === sent.current) return
    sent.current = hex
    onChange(hex)
  }
  const ring = useRef<HTMLDivElement>(null)
  const square = useRef<HTMLDivElement>(null)
  const hueFrom = (e: React.PointerEvent): void => {
    const b = ring.current!.getBoundingClientRect()
    set({ ...hsv, h: Math.round(hueAt(e.clientX - (b.left + b.width / 2), e.clientY - (b.top + b.height / 2))) % 360 })
  }
  const svFrom = (e: React.PointerEvent): void => {
    const b = square.current!.getBoundingClientRect()
    const unit = (n: number): number => Math.round(Math.min(1, Math.max(0, n)) * 100) / 100
    set({ ...hsv, s: unit((e.clientX - b.left) / b.width), v: unit(1 - (e.clientY - b.top) / b.height) })
  }
  /** Pointer handlers for one of the two parts: a press sets the value, and so does every move until release. */
  const drag = (from: (e: React.PointerEvent) => void): React.HTMLAttributes<HTMLDivElement> => ({
    onPointerDown: (e) => {
      if (e.button !== 0) return
      e.currentTarget.setPointerCapture(e.pointerId)
      e.currentTarget.focus({ preventScroll: true })
      beginGesture()
      from(e)
    },
    onPointerMove: (e) => e.currentTarget.hasPointerCapture(e.pointerId) && from(e),
    onPointerUp: endGesture,
    onPointerCancel: endGesture,
    onLostPointerCapture: endGesture
  })
  const angle = (hsv.h * Math.PI) / 180
  const r = SIZE / 2 - RING / 2
  const pure = hsvToHex({ h: hsv.h, s: 1, v: 1 })
  return (
    <div className="color-wheel" style={{ width: SIZE, height: SIZE }}>
      <div
        ref={ring}
        className="color-ring"
        role="slider"
        tabIndex={0}
        aria-label="Hue"
        aria-valuemin={0}
        aria-valuemax={359}
        aria-valuenow={Math.round(hsv.h)}
        style={{ ['--ring' as string]: `${RING}px` }}
        {...drag(hueFrom)}
        onKeyDown={(e) => {
          const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0
          if (d === 0) return
          e.preventDefault()
          e.stopPropagation()
          set({ ...hsv, h: (Math.round(hsv.h) + d * (e.shiftKey ? 10 : 1) + 360) % 360 })
        }}
      />
      <span className="color-knob" style={{ left: SIZE / 2 + r * Math.sin(angle), top: SIZE / 2 - r * Math.cos(angle), background: pure }} />
      <div
        ref={square}
        className="color-square"
        role="group"
        tabIndex={0}
        aria-label={`Strength ${Math.round(hsv.s * 100)} percent, brightness ${Math.round(hsv.v * 100)} percent`}
        style={{ width: SQUARE, height: SQUARE, backgroundColor: pure }}
        {...drag(svFrom)}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 0.1 : 0.01
          const [ds, dv] = e.key === 'ArrowRight' ? [step, 0] : e.key === 'ArrowLeft' ? [-step, 0] : e.key === 'ArrowUp' ? [0, step] : e.key === 'ArrowDown' ? [0, -step] : [0, 0]
          if (ds === 0 && dv === 0) return
          e.preventDefault()
          e.stopPropagation()
          const unit = (n: number): number => Math.round(Math.min(1, Math.max(0, n)) * 100) / 100
          set({ ...hsv, s: unit(hsv.s + ds), v: unit(hsv.v + dv) })
        }}
      >
        <span className="color-knob" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: hsvToHex(hsv) }} />
      </div>
    </div>
  )
}

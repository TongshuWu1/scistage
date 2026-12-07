import { useEffect, useRef, useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import { slotAt } from '@core/wheel'
import { Icon } from '../ui'

export interface WheelSlot {
  label: string
  icon: LucideIcon
  disabled?: boolean
  /** Shown in the middle in place of the label while the slot cannot be used. */
  why?: string
  danger?: boolean
  /** Opens the ring of colours in place of running something. */
  colors?: boolean
  run?: () => void
}
export interface WheelColor {
  label: string
  css: string
  pick: () => void
}

const RADIUS = 120
const BUTTON = 56
/**
 * The quick wheel: eight commands around the point where the right mouse button went down.
 * It opens while that button is held, so letting go over a slot runs it. Letting go in the middle
 * cancels after a drag; after a hold (`held`) the wheel stays open instead, and a click on a slot
 * runs it while a click elsewhere closes it. The slots never move, so a direction always means the
 * same command. Keys 1 to 8 pick a slot too, and Esc cancels. Everything here is also in the
 * right-click list.
 */
export function QuickWheel(props: { x: number; y: number; held?: boolean; slots: WheelSlot[]; colors: WheelColor[]; onUsed: () => void; onClose: () => void }): React.JSX.Element {
  const { slots, colors, onClose, onUsed, held } = props
  // Keep the whole wheel inside the window.
  const reach = RADIUS + BUTTON / 2 + 6
  const cx = Math.min(Math.max(props.x, reach), window.innerWidth - reach)
  const cy = Math.min(Math.max(props.y, reach), window.innerHeight - reach)
  const [hover, setHover] = useState<number | null>(null)
  /** After "Color" was chosen the ring shows colours, and waits for a click. */
  const [picking, setPicking] = useState(false)
  const [hoverColor, setHoverColor] = useState<number | null>(null)
  /** The right button was let go in the middle after a hold: the wheel waits for a click or a key. */
  const [resting, setResting] = useState(false)
  const state = useRef({ hover, picking, resting })
  state.current = { hover, picking, resting }

  useEffect(() => {
    const choose = (i: number | null): void => {
      const slot = i === null ? null : slots[i]
      if (!slot || slot.disabled) return onClose()
      if (slot.colors) return (setPicking(true), setHover(null))
      onUsed()
      onClose()
      slot.run?.()
    }
    /** While the wheel rests, only a pointer on the ring itself means a slot: a click farther out closes it. */
    const slotUnder = (e: PointerEvent): number | null => {
      const dx = e.clientX - cx
      const dy = e.clientY - cy
      return state.current.resting && Math.hypot(dx, dy) > reach ? null : slotAt(dx, dy)
    }
    const move = (e: PointerEvent): void => {
      if (!state.current.picking) setHover(slotUnder(e))
    }
    const up = (e: PointerEvent): void => {
      if (state.current.picking || state.current.resting || e.button !== 2) return
      e.preventDefault()
      const slot = slotAt(e.clientX - cx, e.clientY - cy)
      if (slot === null && held) return setResting(true)
      choose(slot)
    }
    const down = (e: PointerEvent): void => {
      // While colours are shown, a press anywhere else closes the wheel.
      if (state.current.picking) {
        if (!(e.target instanceof Element && e.target.closest('.quick-wheel button'))) onClose()
      } else if (state.current.resting) {
        e.preventDefault()
        e.stopPropagation()
        choose(e.button === 0 ? slotUnder(e) : null)
      }
    }
    const key = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') return onClose()
      if (!state.current.picking && /^[1-8]$/.test(e.key)) choose(Number(e.key) - 1)
    }
    const menu = (e: Event): void => e.preventDefault()
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    window.addEventListener('contextmenu', menu, true)
    window.addEventListener('blur', onClose)
    return () => {
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('contextmenu', menu, true)
      window.removeEventListener('blur', onClose)
    }
  }, [cx, cy, reach, held, slots, onClose, onUsed])

  const place = (i: number, n: number): React.CSSProperties => {
    const a = (i / n) * 2 * Math.PI
    return { left: RADIUS * Math.sin(a), top: -RADIUS * Math.cos(a) }
  }
  const over = hover === null ? null : slots[hover]
  const middle = picking ? (hoverColor === null ? 'Pick a color' : colors[hoverColor]!.label) : over ? (over.disabled ? (over.why ?? over.label) : over.label) : resting ? 'Click a command' : held ? 'Let go, then pick' : 'Let go to cancel'

  return (
    <div className={'quick-wheel' + (picking ? ' picking' : '')} style={{ left: cx, top: cy }} role="menu" aria-label="Quick wheel" onContextMenu={(e) => e.preventDefault()}>
      <div className={'quick-wheel-middle' + (over?.disabled ? ' off' : '')} aria-live="polite">
        {middle}
      </div>
      {!picking &&
        slots.map((s, i) => (
          <button key={i} type="button" role="menuitem" tabIndex={-1} aria-label={s.label} aria-disabled={s.disabled} data-slot={i + 1} className={(hover === i ? 'on' : '') + (s.disabled ? ' off' : '') + (s.danger ? ' danger' : '')} style={place(i, 8)}>
            <Icon of={s.icon} size={20} />
          </button>
        ))}
      {picking &&
        colors.map((c, i) => (
          <button
            key={c.label}
            type="button"
            className="color"
            aria-label={c.label}
            style={{ ...place(i, colors.length), background: c.css }}
            onPointerEnter={() => setHoverColor(i)}
            onPointerLeave={() => setHoverColor((h) => (h === i ? null : h))}
            onClick={() => {
              onUsed()
              onClose()
              c.pick()
            }}
          />
        ))}
    </div>
  )
}

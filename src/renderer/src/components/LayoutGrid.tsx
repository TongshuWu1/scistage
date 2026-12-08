import { useEffect, useRef } from 'react'
import { LAYOUTS, type SlideLayout } from '@core/layouts'
import './layout-grid.css'
import { useReturnFocus } from '../ui'

/** A small drawing of a layout: a bar for a title, lines for text. Drawn from the layout's own boxes. */
export function LayoutPreview({ layout }: { layout: SlideLayout }): React.JSX.Element {
  const parts = LAYOUTS.find((l) => l.id === layout)!.placeholders
  return (
    <svg className="layout-preview" viewBox="0 0 1920 1080" aria-hidden="true">
      {parts.map((p) => {
        const { x, y, w, h } = p.box
        if (p.role === 'title' || p.role === 'subtitle') {
          // One bar, as long as a few words, at the side the text is aligned to and at the box's baseline.
          const thick = p.role === 'title' ? 70 : 36
          const len = w * (p.role === 'title' ? 0.6 : 0.4)
          const bx = p.align === 'center' ? x + (w - len) / 2 : x
          const by = p.valign === 'bottom' ? y + h - thick : y + (h - thick) / 2
          return <rect key={p.role} className={p.role} x={bx} y={by} width={len} height={thick} rx={thick / 2} />
        }
        // Body text: a few lines, the last one shorter.
        const lines = Math.max(2, Math.min(5, Math.floor(h / 130)))
        return (
          <g key={p.role} className="body">
            {Array.from({ length: lines }, (_, i) => (
              <rect key={i} x={x} y={y + 30 + i * 120} width={w * (i === lines - 1 ? 0.55 : 1)} height={36} rx={18} />
            ))}
          </g>
        )
      })}
    </svg>
  )
}

const COLUMNS = 3

/**
 * The six layouts as a 3 × 2 grid of previews. Used by the New slide dropdown and by the Layout
 * panel of the Slide tab. The arrow keys move between them, Enter or a click picks one.
 */
export function LayoutGrid(props: { value?: SlideLayout | null; label: string; disabled?: boolean; autoFocus?: boolean; onPick: (layout: SlideLayout) => void }): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (props.autoFocus) root.current?.querySelector<HTMLButtonElement>('button[aria-checked=true], button')?.focus()
  }, [props.autoFocus])
  const onKey = (e: React.KeyboardEvent): void => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' ? COLUMNS : e.key === 'ArrowUp' ? -COLUMNS : 0
    if (step === 0) return
    const buttons = [...(root.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
    const next = buttons[buttons.indexOf(document.activeElement as HTMLButtonElement) + step]
    if (next) next.focus()
    e.preventDefault()
    e.stopPropagation()
  }
  return (
    <div ref={root} className="layout-grid" role="radiogroup" aria-label={props.label} onKeyDown={onKey}>
      {LAYOUTS.map((l) => (
        <button key={l.id} type="button" role="radio" aria-checked={props.value === l.id} data-layout={l.id} disabled={props.disabled} className={props.value === l.id ? 'on' : undefined} onClick={() => props.onPick(l.id)}>
          <LayoutPreview layout={l.id} />
          <span>{l.name}</span>
        </button>
      ))}
    </div>
  )
}

/** The grid in a small window under a button. Closes on a pick, a press elsewhere, Escape, or when the app loses focus. */
export function LayoutPopover(props: { x: number; y: number; title: string; onPick: (layout: SlideLayout) => void; onClose: () => void }): React.JSX.Element {
  const { onClose } = props
  useReturnFocus()
  useEffect(() => {
    const press = (e: PointerEvent): void => {
      if (!(e.target instanceof Element && e.target.closest('.layout-popover'))) onClose()
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
    }
    window.addEventListener('pointerdown', press, true)
    window.addEventListener('keydown', key, true)
    window.addEventListener('blur', onClose)
    return () => {
      window.removeEventListener('pointerdown', press, true)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('blur', onClose)
    }
  }, [onClose])
  return (
    <div className="layout-popover" style={{ left: props.x, top: props.y }} role="dialog" aria-label={props.title}>
      <div className="layout-popover-title">{props.title}</div>
      <LayoutGrid
        label={props.title}
        autoFocus
        onPick={(l) => {
          onClose()
          props.onPick(l)
        }}
      />
    </div>
  )
}

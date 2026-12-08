import { useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { Icon, IconButton } from '../ui'

export type DockTab = 'properties' | 'versions'
// The panel beside the rail (W6): the rail has its own 60 px column, so these are the old widths without the old 44 px rail.
export const DOCK_MIN = 236
export const DOCK_MAX = 436
export const DOCK_DEFAULT = 256
const WIDTH_KEY = 'scistage.dock.panelWidth'
/** The width kept before W6, rail included. */
const OLD_WIDTH_KEY = 'scistage.dock.width'

/** The width the dock had last time, inside its limits. */
export function storedDockWidth(): number {
  const kept = localStorage.getItem(WIDTH_KEY)
  const old = localStorage.getItem(OLD_WIDTH_KEY)
  const n = kept !== null ? Number(kept) : old !== null ? Number(old) - 44 : NaN
  return Number.isFinite(n) && n >= DOCK_MIN && n <= DOCK_MAX ? Math.round(n) : DOCK_DEFAULT
}

/**
 * The one dock on the right edge. It shows Properties or Versions, never both, so the slide keeps its room.
 * Drag its left edge to resize it (236 to 436 px); the width is remembered.
 */
export function Dock(props: {
  tab: DockTab
  /** Folded to the rail (W6): kept on the page, unseen, so what it holds keeps its state. */
  folded?: boolean
  onTab: (t: DockTab) => void
  onClose: () => void
  width: number
  onWidth: (w: number) => void
  /** A dot on the Properties tab: the selection changed while Versions was showing. */
  propertiesDot: boolean
  children: ReactNode
}): React.JSX.Element {
  const { tab, onTab, width, onWidth } = props
  const drag = useRef<{ x: number; w: number } | null>(null)
  const clamp = (w: number): number => Math.max(DOCK_MIN, Math.min(DOCK_MAX, Math.round(w)))
  const set = (w: number): void => {
    const next = clamp(w)
    onWidth(next)
    localStorage.setItem(WIDTH_KEY, String(next))
  }
  return (
    <aside
      className="dock"
      hidden={props.folded}
      style={{ width }}
      aria-label={tab === 'properties' ? 'Properties' : 'Versions'}
      onKeyDown={(e) => {
        // Esc folds the panel to the rail, unless a field or a menu inside takes it.
        const t = e.target as HTMLElement
        if (e.key !== 'Escape' || e.defaultPrevented || t.closest('input, textarea, select, [contenteditable=true], [role=dialog], [role=menu]')) return
        e.stopPropagation()
        props.onClose()
      }}
    >
      <div
        className="dock-grip"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the panel"
        aria-valuemin={DOCK_MIN}
        aria-valuemax={DOCK_MAX}
        aria-valuenow={width}
        tabIndex={0}
        onPointerDown={(e) => {
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { x: e.clientX, w: width }
        }}
        onPointerMove={(e) => drag.current && set(drag.current.w + (drag.current.x - e.clientX))}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onDoubleClick={() => set(DOCK_DEFAULT)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') set(width + 20)
          if (e.key === 'ArrowRight') set(width - 20)
        }}
      />
      <div className="dock-head" role="tablist" aria-label="Panel">
        <button type="button" role="tab" aria-selected={tab === 'properties'} onClick={() => onTab('properties')}>
          Properties
          {props.propertiesDot && tab !== 'properties' && <i className="dock-dot" title="The selection changed" />}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'versions'} onClick={() => onTab('versions')}>
          Versions
        </button>
        <span className="dock-fill" />
        <IconButton label="Close the panel" icon={<Icon of={X} />} onClick={props.onClose} />
      </div>
      <div className="dock-body">{props.children}</div>
    </aside>
  )
}

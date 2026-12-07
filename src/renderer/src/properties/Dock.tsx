import { useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { Icon, IconButton } from '../ui'

export type DockTab = 'properties' | 'versions'
export const DOCK_MIN = 280
export const DOCK_MAX = 480
export const DOCK_DEFAULT = 300
const WIDTH_KEY = 'scistage.dock.width'

/** The width the dock had last time, inside its limits. */
export function storedDockWidth(): number {
  const n = Number(localStorage.getItem(WIDTH_KEY))
  return Number.isFinite(n) && n >= DOCK_MIN && n <= DOCK_MAX ? Math.round(n) : DOCK_DEFAULT
}

/**
 * The one dock on the right edge. It shows Properties or Versions, never both, so the slide keeps its room.
 * Drag its left edge to resize it (280 to 480 px); the width is remembered.
 */
export function Dock(props: {
  tab: DockTab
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
    <aside className="dock" style={{ width }} aria-label={tab === 'properties' ? 'Properties' : 'Versions'}>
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
        onDoubleClick={() => set(300)}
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

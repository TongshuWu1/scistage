import { useContext, useSyncExternalStore, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { matchesQuery } from '@core/library'
import { PropsUi } from './widgets'

/**
 * Which panels are folded, remembered between sessions. Only what the user changed is stored,
 * so a panel's own default still applies until it is touched.
 */
const KEY = 'scistage.properties.panels'
let state: Record<string, boolean> = (() => {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === 'boolean')) : {}
  } catch {
    return {}
  }
})()
const listeners = new Set<() => void>()
function setState(next: Record<string, boolean>): void {
  state = next
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch {
    // Storage may be full or off; the panels still fold for this session.
  }
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

/**
 * A foldable panel: chevron, title, and something optional at the right of its header.
 * Click the header to fold it; Ctrl+click folds every other panel of the tab instead (`siblings`).
 * A panel with no rows to show (nothing applies, or the search hides them all) is not drawn: see properties.css.
 */
export function PropPanel({ id, title, defaultOpen = true, siblings = [], extra, children }: { id: string; title: string; defaultOpen?: boolean; siblings?: string[]; extra?: ReactNode; children: ReactNode }): React.JSX.Element {
  const stored = useSyncExternalStore(subscribe, () => state[id])
  const { query } = useContext(PropsUi)
  // While searching, every panel is open so that matches cannot hide in a folded one.
  const open = query.trim() !== '' || (stored ?? defaultOpen)
  return (
    <section className={'prop-panel' + (open ? '' : ' closed')} data-panel={id}>
      <div className="prop-panel-head">
        <button
          type="button"
          className="prop-panel-title"
          aria-expanded={open}
          onClick={(e) => {
            if (e.ctrlKey || e.metaKey) setState({ ...state, ...Object.fromEntries(siblings.map((s) => [s, false])), [id]: true })
            else setState({ ...state, [id]: !open })
          }}
        >
          <ChevronDown size={14} strokeWidth={1.75} aria-hidden />
          {title}
        </button>
        {/* While searching, the header item shows only when the panel itself is what was searched for. */}
        {extra && (query.trim() === '' || matchesQuery(title, query)) && <span className="prop-panel-extra">{extra}</span>}
      </div>
      {/* The body stays in the page while folded, so that folding can be animated; `inert` keeps it out of reach. */}
      <div className="prop-panel-fold" inert={!open}>
        <div className="prop-panel-body">{children}</div>
      </div>
    </section>
  )
}

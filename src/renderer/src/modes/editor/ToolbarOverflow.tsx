import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { Button } from '../../ui'
import { toolsToMove, type MoveOrder } from '@core/toolbar'

/** One tool of the toolbar. `stays`: never moves into More (Undo, Redo, New slide). */
export interface Tool {
  key: string
  node: ReactNode
  stays?: boolean
  /** Its group: a separator between two groups goes when either group is all in More. */
  group: string
}

/**
 * The toolbar's tools, with those that do not fit moved, from the right, into a "More" menu (W6): a tool is whole
 * in the bar or in More, never cut. `onMore` opens the menu at a point with the moved tools' keys.
 */
export function ToolbarOverflow({ tools, order, onMore, onMoved }: { tools: Tool[]; order: MoveOrder; onMore: (x: number, y: number) => void; onMoved: (keys: string[]) => void }): React.JSX.Element {
  const bar = useRef<HTMLDivElement>(null)
  const widths = useRef(new Map<string, number>())
  const sepWidth = useRef(0)
  const moreWidth = useRef(0)
  const [moved, setMoved] = useState<string[]>([])
  const fit = (): void => {
    const el = bar.current
    if (!el) return
    // Widths of what is drawn now; those in More keep the width they had (CSS pixels do not change with zoom).
    for (const item of el.querySelectorAll<HTMLElement>(':scope > [data-tool]')) widths.current.set(item.dataset.tool!, item.getBoundingClientRect().width)
    const sep = el.querySelector<HTMLElement>(':scope > .sep')
    if (sep) {
      const cs = getComputedStyle(sep)
      sepWidth.current = sep.getBoundingClientRect().width + parseFloat(cs.marginLeft) + parseFloat(cs.marginRight)
    }
    const more = el.querySelector<HTMLElement>(':scope > [data-more]')
    if (more) moreWidth.current = more.getBoundingClientRect().width
    const gap = parseFloat(getComputedStyle(el).columnGap) || 0
    if (tools.some((t) => !widths.current.has(t.key))) return
    const next = toolsToMove(
      tools.map((t) => ({ key: t.key, group: t.group, stays: t.stays, width: widths.current.get(t.key)! + gap })),
      sepWidth.current + gap,
      order,
      el.clientWidth,
      moreWidth.current + gap
    )
    setMoved((m) => (m.join() === next.join() ? m : next))
  }
  // One watcher for the bar's life (design review of PR 109): it refits when the bar or a drawn tool changes size.
  const fitNow = useRef(fit)
  fitNow.current = fit
  const watch = useRef<ResizeObserver | null>(null)
  useLayoutEffect(() => {
    const w = new ResizeObserver(() => fitNow.current())
    watch.current = w
    if (bar.current) w.observe(bar.current)
    return () => w.disconnect()
  }, [])
  // When the tools or what is drawn change: measure again, and watch only the bar and the tools drawn now, so moved
  // and unmounted tools are let go (the observer would otherwise keep them alive).
  const keys = tools.map((t) => t.key).join()
  useLayoutEffect(() => {
    fitNow.current()
    const w = watch.current
    if (!w || !bar.current) return
    w.disconnect()
    w.observe(bar.current)
    for (const item of bar.current.querySelectorAll<HTMLElement>(':scope > [data-tool]')) w.observe(item)
  }, [keys, moved.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => onMoved(moved), [moved.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  const gone = new Set(moved)
  const shown = tools.filter((t) => !gone.has(t.key))
  const out: ReactNode[] = []
  shown.forEach((t, i) => {
    if (i > 0 && shown[i - 1]!.group !== t.group) out.push(<span key={`sep-${t.key}`} className="sep" />)
    out.push(
      <div key={t.key} className="tb-tool" data-tool={t.key}>
        {t.node}
      </div>
    )
  })
  return (
    <div ref={bar} className="tb-tools">
      {out}
      {/* Always drawn (to know its width); seen only when something is in it. */}
      <div className={'tb-more' + (moved.length ? '' : ' unused')} data-more="" aria-hidden={moved.length ? undefined : true}>
        <Button
          size={32}
          tooltip="More tools"
          aria-haspopup="menu"
          tabIndex={moved.length ? undefined : -1}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            onMore(r.right, r.bottom + 2)
          }}
        >
          More
          <ChevronDown size={14} aria-hidden />
        </Button>
      </div>
    </div>
  )
}

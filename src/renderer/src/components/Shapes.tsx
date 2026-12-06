import { FONT_STACKS, type LineComponent, type ShapeComponent, type Stroke } from '@core/schema'
import { boundsOf } from '@core/geometry'

/** SVG dash pattern for a stroke of the given width. */
function dashArray(stroke: Stroke): string | undefined {
  const w = Math.max(1, stroke.width)
  if (stroke.dash === 'dash') return `${w * 4} ${w * 3}`
  if (stroke.dash === 'dot') return `0 ${w * 2.2}`
  return undefined
}

/** Outline of a shape as SVG path data, inset by half the stroke so the outline stays inside the box. */
export function shapePath(shape: ShapeComponent['props']['shape'], w: number, h: number, inset: number, radius: number): string {
  const l = inset
  const t = inset
  const r = Math.max(l, w - inset)
  const b = Math.max(t, h - inset)
  const cx = w / 2
  const cy = h / 2
  switch (shape) {
    case 'rect':
      return `M${l} ${t}H${r}V${b}H${l}Z`
    case 'roundRect': {
      const q = Math.max(0, Math.min(radius, (r - l) / 2, (b - t) / 2))
      return `M${l + q} ${t}H${r - q}A${q} ${q} 0 0 1 ${r} ${t + q}V${b - q}A${q} ${q} 0 0 1 ${r - q} ${b}H${l + q}A${q} ${q} 0 0 1 ${l} ${b - q}V${t + q}A${q} ${q} 0 0 1 ${l + q} ${t}Z`
    }
    case 'ellipse': {
      const rx = (r - l) / 2
      const ry = (b - t) / 2
      return `M${l} ${cy}A${rx} ${ry} 0 1 1 ${r} ${cy}A${rx} ${ry} 0 1 1 ${l} ${cy}Z`
    }
    case 'triangle':
      return `M${cx} ${t}L${r} ${b}H${l}Z`
    case 'diamond':
      return `M${cx} ${t}L${r} ${cy}L${cx} ${b}L${l} ${cy}Z`
    case 'chevron': {
      const d = Math.min((b - t) / 2, (r - l) / 3)
      return `M${l} ${t}H${r - d}L${r} ${cy}L${r - d} ${b}H${l}L${l + d} ${cy}Z`
    }
  }
}

export function shapeTextStyle(c: ShapeComponent): React.CSSProperties {
  const p = c.props
  return {
    fontSize: p.fontSize,
    fontWeight: p.bold ? 700 : 400,
    fontStyle: p.italic ? 'italic' : 'normal',
    fontFamily: FONT_STACKS[p.font],
    color: p.color,
    textAlign: p.align
  }
}

/** A shape with optional centred text. While its text is being edited, editor replaces the text. */
export function ShapeView({ c, editor }: { c: ShapeComponent; editor?: React.ReactNode }): React.JSX.Element {
  const p = c.props
  const { w, h } = c.layout
  const sw = p.stroke.width
  return (
    <div className="shape" style={{ opacity: p.opacity }}>
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
        <path
          d={shapePath(p.shape, w, h, sw / 2, p.radius)}
          fill={p.fill}
          stroke={sw > 0 ? p.stroke.color : 'none'}
          strokeWidth={sw}
          strokeDasharray={dashArray(p.stroke)}
          strokeLinecap={p.stroke.dash === 'dot' ? 'round' : 'butt'}
          strokeLinejoin="round"
        />
      </svg>
      <div className="shape-text" style={shapeTextStyle(c)}>
        {editor ?? <div className="shape-text-inner">{p.text}</div>}
      </div>
    </div>
  )
}

/** A line or arrow, drawn relative to the top-left corner of its bounding box. */
export function LineView({ c }: { c: LineComponent }): React.JSX.Element {
  const b = boundsOf(c)
  const p = c.props
  const sw = Math.max(1, p.stroke.width)
  const [a, z] = p.points.map(([x, y]) => [x - b.x, y - b.y] as const) as [readonly [number, number], readonly [number, number]]
  const len = Math.hypot(z[0] - a[0], z[1] - a[1]) || 1
  const ux = (z[0] - a[0]) / len
  const uy = (z[1] - a[1]) / len
  const head = Math.max(18, sw * 5)
  // The shaft stops inside an arrow head, so its square end does not poke out of the tip.
  const pull = (cap: string): number => (cap === 'arrow' ? Math.min(head * 0.8, len / 2) : 0)
  const s0 = [a[0] + ux * pull(p.startCap), a[1] + uy * pull(p.startCap)]
  const s1 = [z[0] - ux * pull(p.endCap), z[1] - uy * pull(p.endCap)]
  const cap = (kind: string, tip: readonly [number, number], dir: 1 | -1): React.JSX.Element | null => {
    if (kind === 'dot') return <circle cx={tip[0]} cy={tip[1]} r={Math.max(5, sw * 1.8)} fill={p.stroke.color} />
    if (kind !== 'arrow') return null
    const bx = tip[0] - dir * ux * head
    const by = tip[1] - dir * uy * head
    const hw = head * 0.42
    return <polygon points={`${tip[0]},${tip[1]} ${bx - uy * hw},${by + ux * hw} ${bx + uy * hw},${by - ux * hw}`} fill={p.stroke.color} />
  }
  return (
    <svg className="line" width={b.w} height={b.h} style={{ overflow: 'visible' }}>
      {/* Wide invisible stroke: makes a thin line easy to click. */}
      <line className="line-hit" x1={a[0]} y1={a[1]} x2={z[0]} y2={z[1]} stroke="transparent" strokeWidth={Math.max(18, sw + 12)} />
      <line
        x1={s0[0]}
        y1={s0[1]}
        x2={s1[0]}
        y2={s1[1]}
        stroke={p.stroke.color}
        strokeWidth={sw}
        strokeDasharray={dashArray(p.stroke)}
        strokeLinecap={p.stroke.dash === 'dot' ? 'round' : 'butt'}
      />
      {cap(p.startCap, a, -1)}
      {cap(p.endCap, z, 1)}
    </svg>
  )
}

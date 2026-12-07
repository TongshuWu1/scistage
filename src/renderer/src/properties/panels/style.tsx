import { DEFAULT_SHAPE_FILL } from '@core/theme'
import { SHAPES } from '@core/schema'
import { CapArrow, CapDot, CapPlain, LineDash, LineDot, LineSolid } from '../icons'
import type { PanelDef, RowDef } from '../types'

export const SHAPE_NAMES: Record<(typeof SHAPES)[number], string> = { rect: 'Rectangle', roundRect: 'Rounded rectangle', ellipse: 'Ellipse', triangle: 'Triangle', diamond: 'Diamond', chevron: 'Chevron' }

const DASHES = [
  { value: 'solid', icon: LineSolid, title: 'Solid' },
  { value: 'dash', icon: LineDash, title: 'Dashed' },
  { value: 'dot', icon: LineDot, title: 'Dotted' }
]
const CAPS = [
  { value: 'none', icon: CapPlain, title: 'Plain' },
  { value: 'arrow', icon: CapArrow, title: 'Arrow' },
  { value: 'dot', icon: CapDot, title: 'Dot' }
]

export const shapePanel: PanelDef = {
  id: 'style.shape',
  tab: 'style',
  title: 'Shape',
  kinds: ['shape'],
  rows: [{ label: 'Kind', keywords: 'rectangle ellipse circle triangle diamond chevron', widget: 'select', path: 'props.shape', options: SHAPES.map((k) => ({ value: k, label: SHAPE_NAMES[k] })) }]
}

export const fillPanel: PanelDef = {
  id: 'style.fill',
  tab: 'style',
  title: 'Fill',
  kinds: ['shape'],
  rows: [{ label: 'Color', keywords: 'fill background no fill', widget: 'color', path: 'props.fill', none: { value: 'transparent', back: DEFAULT_SHAPE_FILL }, reset: DEFAULT_SHAPE_FILL }]
}

const strokeRows: RowDef[] = [
  { label: 'Color', keywords: 'outline line stroke border', widget: 'color', path: 'props.stroke.color' },
  { label: 'Width', keywords: 'outline line stroke thickness', widget: 'number', path: 'props.stroke.width', rules: { min: 0, step: 1, decimals: 1 } },
  { label: 'Dash', keywords: 'outline line style solid dashed dotted', widget: 'segmented', path: 'props.stroke.dash', options: DASHES, reset: 'solid' }
]

/** The outline of shapes, and the line itself for lines and arrows: the same three settings. */
export const outlinePanel: PanelDef = {
  id: 'style.outline',
  tab: 'style',
  title: (ctx) => (ctx.items.length > 0 && ctx.items.every((c) => c.type === 'line') ? 'Line' : 'Outline'),
  kinds: ['shape', 'line'],
  rows: strokeRows
}

export const endsPanel: PanelDef = {
  id: 'style.ends',
  tab: 'style',
  title: 'Ends',
  kinds: ['line'],
  rows: [
    { label: 'Start', keywords: 'arrow head cap', widget: 'segmented', path: 'props.startCap', options: CAPS, reset: 'none' },
    { label: 'End', keywords: 'arrow head cap', widget: 'segmented', path: 'props.endCap', options: CAPS, reset: 'none' }
  ]
}

export const borderPanel: PanelDef = {
  id: 'style.border',
  tab: 'style',
  title: 'Border',
  kinds: ['image'],
  rows: [
    { label: 'Color', keywords: 'border frame', widget: 'color', path: 'props.border.color' },
    { label: 'Width', keywords: 'border frame thickness', widget: 'number', path: 'props.border.width', rules: { min: 0, step: 1, decimals: 1 }, reset: 0 }
  ]
}

export const cornersPanel: PanelDef = {
  id: 'style.corners',
  tab: 'style',
  title: 'Corners',
  kinds: ['shape', 'image', 'video'],
  rows: [
    {
      label: 'Radius',
      keywords: 'rounded corners round',
      widget: 'number',
      path: 'props.radius',
      rules: { min: 0, step: 1 },
      // Only the rounded rectangle uses its radius; other shapes keep theirs unused.
      applies: (c) => c.type !== 'shape' || c.props.shape === 'roundRect'
    }
  ]
}

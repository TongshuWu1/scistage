import { MAX_BORDER } from '@core/limits'
import { DEFAULT_SHAPE_FILL, SHADOW_BLACK } from '@core/theme'
import { SHADOW_PRESETS, SHAPES, shadowPresetOf, type Component, type Shadow, type ShadowPreset } from '@core/schema'
import { CapArrow, CapDot, CapPlain, LineDash, LineDot, LineSolid } from '../icons'
import { DataRows } from '../rows'
import type { PanelDef, PropsCtx, RowDef } from '../types'
import { Row, SelectField, SwitchField } from '../widgets'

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
  rows: [{ label: 'Shape', keywords: 'kind rectangle ellipse circle triangle diamond chevron', widget: 'select', path: 'props.shape', options: SHAPES.map((k) => ({ value: k, label: SHAPE_NAMES[k] })) }]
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
  { label: 'Width', keywords: 'outline line stroke thickness', widget: 'number', path: 'props.stroke.width', rules: { min: 0, max: MAX_BORDER, step: 1, decimals: 1 } },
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

// ---- shadow ----

type WithShadow = Extract<Component, { props: { shadow: Shadow | null } }>
const canShadow = (c: Component): c is WithShadow => c.type !== 'latex' && c.type !== 'group'
const shadowKey = (targets: Component[], what: string): string => `${targets.map((c) => c.id).join(',')}:shadow.${what}`
const PRESET_NAMES: Record<ShadowPreset, string> = { soft: 'Soft', lifted: 'Lifted', hard: 'Hard' }

/** The switch in the header of the Shadow panel. On gives the Soft shadow, which is what the format starts a shadow with. */
function ShadowSwitch({ ctx }: { ctx: PropsCtx }): React.JSX.Element {
  const targets = ctx.items.filter(canShadow)
  const on = targets.filter((c) => c.props.shadow !== null).length
  const value = on === 0 ? false : on === targets.length ? true : null
  return <SwitchField label="Show a shadow" text="Show a shadow" value={value} onChange={(v) => ctx.update(targets, [{ path: 'props.shadow', value: v ? {} : null }], shadowKey(targets, 'on'))} />
}

/** Soft, Lifted, Hard, or Custom once a number was changed by hand. Picking one sets the four numbers and keeps the colour. */
function ShadowStyleRow({ ctx }: { ctx: PropsCtx }): React.JSX.Element | null {
  const targets = ctx.items.filter(canShadow).filter((c) => c.props.shadow !== null)
  if (targets.length === 0) return null
  const kinds = targets.map((c) => shadowPresetOf(c.props.shadow!) ?? 'custom')
  const value = kinds.every((k) => k === kinds[0]) ? kinds[0]! : null
  const pick = (k: string): void => {
    if (!(k in SHADOW_PRESETS)) return
    const p = SHADOW_PRESETS[k as ShadowPreset]
    ctx.update(targets, (['x', 'y', 'blur', 'opacity'] as const).map((f) => ({ path: `props.shadow.${f}`, value: p[f] })), shadowKey(targets, 'style'))
  }
  return (
    <Row label="Style" keywords="shadow preset soft lifted hard custom">
      <SelectField
        label="Shadow style"
        value={value}
        onChange={pick}
        options={[...(Object.keys(SHADOW_PRESETS) as ShadowPreset[]).map((k) => ({ value: k as string, label: PRESET_NAMES[k] })), ...(value === 'custom' || value === null ? [{ value: 'custom', label: 'Custom' }] : [])]}
      />
    </Row>
  )
}

const shadowRows: RowDef[] = [
  { label: 'Color', keywords: 'shadow colour', widget: 'color', path: 'props.shadow.color', first: { label: 'Black', value: SHADOW_BLACK }, reset: SHADOW_BLACK },
  { label: 'Opacity', keywords: 'shadow strength transparent', widget: 'slider', path: 'props.shadow.opacity', reset: SHADOW_PRESETS.soft.opacity },
  { label: 'Blur', keywords: 'shadow soft sharp', widget: 'number', path: 'props.shadow.blur', rules: { min: 0, max: 200, step: 1 }, reset: SHADOW_PRESETS.soft.blur },
  { label: 'Offset', keywords: 'shadow distance direction x y', widget: 'vec2', paths: ['props.shadow.x', 'props.shadow.y'], inner: ['X', 'Y'], rules: () => ({ min: -200, max: 200 }), resetTo: () => [SHADOW_PRESETS.soft.x, SHADOW_PRESETS.soft.y] }
]

/** A shadow behind text, shapes, pictures, video and lines. The rows show once it is switched on in the header. */
export const shadowPanel: PanelDef = {
  id: 'style.shadow',
  tab: 'style',
  title: 'Shadow',
  kinds: ['text', 'shape', 'image', 'video', 'line'],
  extra: (ctx) => <ShadowSwitch ctx={ctx} />,
  render: (ctx) => (
    <>
      <ShadowStyleRow ctx={ctx} />
      <DataRows ctx={ctx} rows={shadowRows} />
    </>
  )
}

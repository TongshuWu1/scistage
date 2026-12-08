import { useState } from 'react'
import { AlignJustify, ArrowRightLeft, Columns2, Grid2x2, RotateCcw, Rows2, type LucideIcon } from 'lucide-react'
import type { Component, Slide } from '@core/schema'
import { alignOf, alignStyle, canFill, COLUMN_CHOICES, columnsChoice, columnsCss, directionStyle, findInTree, flowKind, nudgeOf, sizeModeOf, unnudge, sizeStyle, type FlowKind, type Place, type SizeMode } from '@core/html'
import type { PanelDef, PropsCtx } from '../types'
import { ChoiceField, Hint, NumberField, Row, RowButton, SelectField } from '../widgets'
import { Icon, RadioGroup } from '../../ui'
import { editedElement, isOverride, useComputed } from '../../html/computed'
import { boxInBlock } from '../../html/flowDrag'

/**
 * Editing flow layouts by hand (spec I 4, look-mockups/flow-layout-i5.html): the Layout panel of a flow
 * group, the size of the items in it (Fit / Fill / Fixed), and where an object sits (in the flow or placed
 * freely). Every value shown is the computed one; a value the person changed is an override on this
 * object, marked by an accent edge, and a right-click on its row takes it back to the class style.
 */

/** The one selected object of an imported deck. */
const only = (ctx: PropsCtx): Component | null => (ctx.items.length === 1 && ctx.items[0]!.html ? ctx.items[0]! : null)

const isFlowGroup = (c: Component | null | undefined): c is Extract<Component, { type: 'group' }> => c?.type === 'group' && c.props?.arrange === 'flow'

/** The flow container an object sits in: a flow group, the flow slide (id null), or none. */
export function flowParentOf(slide: Slide, c: Component): { id: string | null } | null {
  const found = findInTree(slide.components, c.id)
  if (!found) return null
  const parent = found.ancestors.at(-1)
  if (parent) return isFlowGroup(parent) ? { id: parent.id } : null
  return slide.root?.arrange === 'flow' ? { id: null } : null
}

export const isPlaced = (c: Component): boolean => c.html?.style?.['position'] === 'absolute'

/** Is this object laid out by a flow (or placed freely inside one), so its x/y/w/h are not what places it? */
export const placedByHtml = (slide: Slide, c: Component): boolean => c.html !== undefined && c.type !== 'shape' && c.type !== 'line' && (flowParentOf(slide, c) !== null || isPlaced(c))

/** The element id useComputed reads for a container: the slide root has none of its own. */
const elId = (id: string | null): string => id ?? ':root'

/** A field, with an accent edge on its left when the value is this object's own. */
function Own({ own, children }: { own: boolean; children: React.ReactNode }): React.JSX.Element {
  return <div className={'flow-own' + (own ? ' own' : '')}>{children}</div>
}

const px = (v: string | null | undefined): number | undefined => {
  const n = parseFloat(v ?? '')
  return Number.isFinite(n) ? Math.round(n * 10) / 10 : undefined
}

// ---- Layout ---------------------------------------------------------------------

const DIRECTIONS: { value: FlowKind; label: string; icon: LucideIcon }[] = [
  { value: 'row', label: 'Row', icon: Columns2 },
  { value: 'column', label: 'Column', icon: Rows2 },
  { value: 'grid', label: 'Grid', icon: Grid2x2 },
  { value: 'stack', label: 'Stack', icon: AlignJustify }
]

/** Row, column, grid or stack, as icons; the chosen one also says its name. */
function DirectionField({ value, onChange, disabled }: { value: FlowKind; onChange: (k: FlowKind) => void; disabled: boolean }): React.JSX.Element {
  return (
    <RadioGroup className="prop-seg flow-direction" label="Direction">
      {DIRECTIONS.map((d) => (
        <button key={d.value} type="button" role="radio" aria-checked={d.value === value} aria-label={d.label} title={d.label} disabled={disabled} onClick={() => d.value !== value && onChange(d.value)}>
          <Icon of={d.icon} size={15} />
          {d.value === value && <span>{d.label}</span>}
        </button>
      ))}
    </RadioGroup>
  )
}

const PLACES: Place[] = ['start', 'center', 'end']
const PLACE_WORDS: Record<Place, [string, string]> = { start: ['Top', 'left'], center: ['Middle', 'center'], end: ['Bottom', 'right'] }

/** The 3 x 3 align box: where the items sit in the group. When they stretch, a bar shows it. */
function AlignBox({ x, y, stretch, kind, onChange, disabled }: { x: Place; y: Place; stretch: boolean; kind: FlowKind; onChange: (x: Place, y: Place) => void; disabled: boolean }): React.JSX.Element {
  return (
    <RadioGroup className="flow-align" label="Align" columns={3}>
      {PLACES.map((py) =>
        PLACES.map((pxx) => {
          const on = pxx === x && py === y
          const words = `${PLACE_WORDS[py][0]} ${PLACE_WORDS[pxx][1]}`.replace('Middle center', 'Center')
          return (
            <button key={`${pxx}${py}`} type="button" role="radio" aria-checked={on} aria-label={words} title={words} disabled={disabled} onClick={() => !on && onChange(pxx, py)}>
              <span className={on ? (stretch ? (kind === 'column' ? 'bar tall' : 'bar') : 'mark') : 'dot'} />
            </button>
          )
        })
      )}
    </RadioGroup>
  )
}

/** The little picture of the columns next to their choice. */
function ColumnsPreview({ parts }: { parts: number[] }): React.JSX.Element {
  return (
    <span className="flow-cols" aria-hidden>
      {parts.map((p, i) => (
        <span key={i} style={{ flexGrow: p }} />
      ))}
    </span>
  )
}

const LAYOUT_PROPS = ['display', 'flex-direction', 'flex-wrap', 'grid-template-columns', 'column-gap', 'row-gap', 'padding-left', 'padding-right', 'padding-top', 'padding-bottom', 'justify-content', 'align-items', 'justify-items', 'align-content']

/** Is any of these properties this group's own? */
const ownAny = (c: Component, props: string[]): boolean => props.some((p) => isOverride(c.html, p))

function LayoutRows({ ctx }: { ctx: PropsCtx }): React.JSX.Element | null {
  const c = only(ctx)
  const cs = useComputed(c?.id ?? null, LAYOUT_PROPS, `${JSON.stringify(c?.html)}|${ctx.deck.styles?.css.length ?? 0}|${ctx.slide.id}`)
  // While items stretch, CSS keeps no place across; the cell clicked last is remembered for Pack.
  const [across, setAcross] = useState<{ id: string; place: Place } | null>(null)
  if (!c || !isFlowGroup(c)) return null
  const kind = flowKind(cs['display'], cs['flex-direction'])
  const set = (values: Record<string, string | null>, label: string, key?: string): void => {
    ctx.execute('html.setStyle', { slideId: ctx.slide.id, ids: [c.id], set: values }, { label, ...(key ? { key: `flow:${c.id}:${key}` } : {}) })
  }
  const reset = (props: string[], label: string): { label: string; disabled: boolean; onClick: () => void }[] => [
    { label: 'Reset to class style', disabled: ctx.disabled || !ownAny(c, props), onClick: () => set(Object.fromEntries(props.map((p) => [p, null])), label) }
  ]
  const read = alignOf(kind, cs)
  const kept = across?.id === c.id ? across.place : null
  const align = read.stretch && kept && kind !== 'grid' ? (kind === 'row' ? { ...read, y: kept } : { ...read, x: kept }) : read
  const remember = (x: Place, y: Place): void => setAcross({ id: c.id, place: kind === 'row' ? y : x })
  const choice = columnsChoice(cs['grid-template-columns'])
  const parts = COLUMN_CHOICES.find((x) => x.value === choice)?.parts ?? (cs['grid-template-columns'] ?? '').split(/\s+/).filter(Boolean).map(() => 1)
  const items = c.children.filter((k) => k.html && !isPlaced(k)).length
  const placeWords = `${PLACE_WORDS[align.y][0]} ${PLACE_WORDS[align.x][1]}`.replace('Middle center', 'Center')
  const crossWord = kind === 'column' ? 'column’s width' : 'row’s height'
  const alignSays = kind === 'stack' ? '' : align.stretch ? `${placeWords}. Items stretch to the ${crossWord}.` : `${placeWords}. Items keep their own size.`
  return (
    <>
      <Row label="Direction" keywords="row column grid stack flex direction" menu={reset(['display', 'flex-direction', 'grid-template-columns'], 'Reset direction')}>
        <Own own={ownAny(c, ['display', 'flex-direction'])}>
          <DirectionField value={kind} disabled={ctx.disabled} onChange={(k) => set(directionStyle(k, Math.min(Math.max(items, 1), 4)), 'Change direction')} />
        </Own>
      </Row>
      {kind === 'grid' && (
        <Row label="Columns" keywords="grid columns tracks equal ratio" menu={reset(['grid-template-columns'], 'Reset columns')}>
          <Own own={ownAny(c, ['grid-template-columns'])}>
            <SelectField label="Columns" value={choice ?? 'custom'} options={[...COLUMN_CHOICES.map((x) => ({ value: x.value, label: x.label })), ...(choice === null ? [{ value: 'custom', label: 'From the style sheet' }] : [])]} disabled={ctx.disabled} onChange={(v) => v !== 'custom' && set({ 'grid-template-columns': columnsCss(v) }, 'Change columns')} />
          </Own>
          <ColumnsPreview parts={parts.length > 0 ? parts : [1]} />
        </Row>
      )}
      <Row label="Gap" keywords="gap spacing between gutter" menu={reset(['column-gap', 'row-gap', 'gap'], 'Reset gap')}>
        <Own own={ownAny(c, ['column-gap', 'gap'])}>
          <NumberField label="Gap across" inner="↔" unit="px" value={px(cs['column-gap']) ?? 0} rules={{ min: 0 }} onChange={(v) => set({ 'column-gap': `${v}px` }, 'Change gap', 'cgap')} />
        </Own>
        <Own own={ownAny(c, ['row-gap', 'gap'])}>
          <NumberField label="Gap down" inner="↕" unit="px" value={px(cs['row-gap']) ?? 0} rules={{ min: 0 }} onChange={(v) => set({ 'row-gap': `${v}px` }, 'Change gap', 'rgap')} />
        </Own>
      </Row>
      <Row label="Padding" keywords="padding inside room space" menu={reset(['padding', 'padding-left', 'padding-right', 'padding-top', 'padding-bottom'], 'Reset padding')}>
        <Own own={ownAny(c, ['padding', 'padding-left', 'padding-right'])}>
          <NumberField label="Padding across" inner="↔" unit="px" value={px(cs['padding-left']) ?? 0} rules={{ min: 0 }} onChange={(v) => set({ 'padding-left': `${v}px`, 'padding-right': `${v}px` }, 'Change padding', 'padx')} />
        </Own>
        <Own own={ownAny(c, ['padding', 'padding-top', 'padding-bottom'])}>
          <NumberField label="Padding down" inner="↕" unit="px" value={px(cs['padding-top']) ?? 0} rules={{ min: 0 }} onChange={(v) => set({ 'padding-top': `${v}px`, 'padding-bottom': `${v}px` }, 'Change padding', 'pady')} />
        </Own>
      </Row>
      {kind !== 'stack' && (
        <>
          <Row label="Align" keywords="align justify place center start end stretch pack" menu={reset(['justify-content', 'align-items', 'justify-items', 'align-content'], 'Reset align')}>
            <Own own={ownAny(c, ['justify-content', 'align-items', 'justify-items', 'align-content'])}>
              <AlignBox x={align.x} y={align.y} stretch={align.stretch} kind={kind} disabled={ctx.disabled} onChange={(x, y) => {
                  remember(x, y)
                  set(alignStyle(kind, x, y, align.stretch), 'Change align')
                }} />
            </Own>
            <div className="flow-align-side">
              <ChoiceField
                label="Stretch or pack"
                value={align.stretch ? 'stretch' : 'pack'}
                options={[
                  { value: 'stretch', label: 'Stretch', title: `Items fill the ${crossWord}` },
                  { value: 'pack', label: 'Pack', title: 'Items keep their own size' }
                ]}
                onChange={(v) => set(alignStyle(kind, align.x, align.y, v === 'stretch'), v === 'stretch' ? 'Stretch items' : 'Pack items')}
              />
              <p className="flow-align-says">{alignSays}</p>
            </div>
          </Row>
          {kind !== 'grid' && (
            <Row label="Wrap" keywords="wrap lines overflow next line" menu={reset(['flex-wrap'], 'Reset wrap')}>
              <Own own={ownAny(c, ['flex-wrap'])}>
                <ChoiceField
                  label="Wrap"
                  value={(cs['flex-wrap'] ?? 'nowrap').startsWith('wrap') ? 'on' : 'off'}
                  options={[
                    { value: 'off', label: 'Off', title: 'One line; items shrink to fit' },
                    { value: 'on', label: 'On', title: 'Items go on to a new line when there is no room' }
                  ]}
                  onChange={(v) => set({ 'flex-wrap': v === 'on' ? 'wrap' : 'nowrap' }, 'Change wrap')}
                />
              </Own>
            </Row>
          )}
        </>
      )}
      <Hint>A value you change is kept on this group only (blue edge). Right-click a row: “Reset to class style”.</Hint>
    </>
  )
}

export const layoutPanel: PanelDef = {
  id: 'object.flowLayout',
  tab: 'object',
  title: 'Layout',
  defaultOpen: true,
  when: (ctx) => isFlowGroup(only(ctx)),
  extra: (ctx) => {
    const c = only(ctx)
    return c && !ownAny(c, [...LAYOUT_PROPS, 'gap', 'padding']) ? <span className="flow-note">from the style sheet</span> : null
  },
  render: (ctx) => <LayoutRows ctx={ctx} />
}

// ---- Size: Fit / Fill / Fixed -------------------------------------------------------

const MODES: { value: SizeMode; label: string; title: string }[] = [
  { value: 'fit', label: 'Fit', title: 'As big as what is inside' },
  { value: 'fill', label: 'Fill', title: 'Fills the room the layout gives it' },
  { value: 'fixed', label: 'Fixed', title: 'A size you choose' }
]

/** Width and height rows for some items of one flow container. */
function SizeRows({ ctx, targets, parentId }: { ctx: PropsCtx; targets: Component[]; parentId: string | null }): React.JSX.Element | null {
  const parentCs = useComputed(elId(parentId), ['display', 'flex-direction'], `${ctx.deck.styles?.css.length ?? 0}|${ctx.slide.id}|${JSON.stringify(findInTree(ctx.slide.components, parentId ?? '')?.node.html ?? ctx.slide.root?.html)}`)
  const first = targets[0]
  const cs = useComputed(first?.id ?? null, ['width', 'height'], JSON.stringify(first?.html))
  if (!first) return null
  const kind = flowKind(parentCs['display'], parentCs['flex-direction'])
  const ids = targets.map((t) => t.id)
  const row = (dim: 'width' | 'height'): React.JSX.Element => {
    const modes = targets.map((t) => sizeModeOf(t.html?.style, dim, kind))
    const mode = modes.every((m) => m === modes[0]) ? modes[0]! : null
    const label = dim === 'width' ? 'Width' : 'Height'
    const set = (m: SizeMode, n?: number): void => {
      // Fixed starts at the size it shows now, so nothing jumps.
      const size = n ?? px(cs[dim]) ?? 100
      ctx.execute('html.setStyle', { slideId: ctx.slide.id, ids, set: sizeStyle(dim, m, kind, size) }, { label: `${label}: ${MODES.find((x) => x.value === m)!.label}`, ...(n !== undefined ? { key: `size:${ids.join()}:${dim}` } : {}) })
    }
    const owned = targets.some((t) => mode !== null || sizeModeOf(t.html?.style, dim, kind) !== null)
    return (
      <Row
        label={label}
        keywords={`${dim} size fit fill fixed hug stretch`}
        menu={[{ label: 'Reset to class style', disabled: ctx.disabled || !owned, onClick: () => ctx.execute('html.setStyle', { slideId: ctx.slide.id, ids, set: Object.fromEntries(Object.entries(sizeStyle(dim, 'fit', kind)).map(([k]) => [k, null])) }, { label: `Reset ${dim}` }) }]}
      >
        <Own own={mode !== null}>
          <ChoiceField label={label} value={mode} options={MODES.map((m) => ({ ...m, ...(m.value === 'fill' && !canFill(dim, kind) ? { disabled: true, title: 'In a stack, things are as tall as what is inside them' } : {}) }))} onChange={(m) => set(m)} />
        </Own>
        {mode === 'fixed' && <NumberField label={`${label} in pixels`} unit="px" value={targets.length === 1 ? px(first.html?.style?.[dim]) : null} rules={{ min: 1 }} onChange={(v) => set('fixed', v)} />}
      </Row>
    )
  }
  return (
    <>
      {row('width')}
      {row('height')}
    </>
  )
}

/** "Each card's size": the class the items share names them, else "item". */
function itemWord(items: Component[]): string {
  const sets = items.map((k) => new Set(k.html?.classes ?? []))
  const shared = [...(sets[0] ?? [])].find((cls) => sets.every((s) => s.has(cls)) && /^[a-z][a-z-]{1,14}$/.test(cls))
  return shared ? shared.replace(/-/g, ' ') : 'item'
}

const flowItems = (g: Extract<Component, { type: 'group' }>): Component[] => g.children.filter((k) => k.html && k.type !== 'shape' && k.type !== 'line' && !isPlaced(k))

/** The size of every item in the selected flow group. */
export const itemsSizePanel: PanelDef = {
  id: 'object.flowItems',
  tab: 'object',
  title: (ctx) => `Each ${itemWord(flowItems(only(ctx) as Extract<Component, { type: 'group' }>))}’s size`,
  defaultOpen: true,
  when: (ctx) => isFlowGroup(only(ctx)) && flowItems(only(ctx) as Extract<Component, { type: 'group' }>).length > 0,
  render: (ctx) => {
    const g = only(ctx) as Extract<Component, { type: 'group' }>
    return <SizeRows ctx={ctx} targets={flowItems(g)} parentId={g.id} />
  }
}

/** The size of one object in a flow. */
export const flowSizePanel: PanelDef = {
  id: 'object.flowSize',
  tab: 'object',
  title: (ctx) => (ctx.items[0]?.type === 'group' ? 'This group’s size' : 'Size'),
  defaultOpen: true,
  when: (ctx) => {
    const c = only(ctx)
    return c !== null && c.type !== 'line' && c.type !== 'shape' && !isPlaced(c) && flowParentOf(ctx.slide, c) !== null
  },
  render: (ctx) => {
    const c = only(ctx)!
    return <SizeRows ctx={ctx} targets={[c]} parentId={flowParentOf(ctx.slide, c)!.id} />
  }
}

// ---- Placement ----------------------------------------------------------------------

function PlacementRows({ ctx }: { ctx: PropsCtx }): React.JSX.Element | null {
  const c = only(ctx)
  if (!c || c.type === 'line') return null
  const placed = isPlaced(c)
  const inFlow = flowParentOf(ctx.slide, c) !== null
  const nudged = nudgeOf(c.html?.style)
  const scale = (): number => {
    const el = editedElement(c.id)
    return el && el.offsetWidth > 0 ? el.getBoundingClientRect().width / el.offsetWidth : 1
  }
  const placeFreely = (): void => {
    const el = editedElement(c.id)
    const at = el ? boxInBlock(el, scale()) : null
    ctx.execute('objects.setArrange', { slideId: ctx.slide.id, id: c.id, arrange: 'free', ...(at ? { at } : {}) }, { label: 'Place freely' })
  }
  const set = (prop: 'left' | 'top', v: number): void => {
    ctx.execute('html.setStyle', { slideId: ctx.slide.id, ids: [c.id], set: { [prop]: `${v}px` } }, { label: 'Move', key: `place:${c.id}:${prop}` })
  }
  return (
    <>
      {placed && (
        <Row label="Position" keywords="left top x y place free">
          <NumberField label="Left" inner="X" value={px(c.html?.style?.['left'])} onChange={(v) => set('left', v)} />
          <NumberField label="Top" inner="Y" value={px(c.html?.style?.['top'])} onChange={(v) => set('top', v)} />
        </Row>
      )}
      {inFlow && !placed && nudged && (
        <Row label="Nudged" keywords="nudge offset translate moved reset">
          <span className="prop-static prop-half" style={{ whiteSpace: 'nowrap' }} title={`${nudged.x} px across, ${nudged.y} px down`} data-nudged="">{`${Math.round(nudged.x)}, ${Math.round(nudged.y)}`}</span>
          <RowButton icon={RotateCcw} disabled={ctx.disabled} title="Back to the place the layout gives it" onClick={() => ctx.execute('html.setStyle', { slideId: ctx.slide.id, ids: [c.id], set: unnudge(nudged.by) }, { label: 'Reset nudge' })}>
            Reset
          </RowButton>
        </Row>
      )}
      {(placed || inFlow) && (
        <Row label="Placement" keywords="free flow absolute position layout">
          <RowButton icon={ArrowRightLeft} disabled={ctx.disabled} title={placed ? 'Let the layout place it again' : 'Keep it where it is now, outside the layout'} onClick={() => (placed ? ctx.execute('objects.setArrange', { slideId: ctx.slide.id, id: c.id, arrange: 'flow' }, { label: 'Put back in flow' }) : placeFreely())}>
            {placed ? 'Put back in flow' : 'Place freely'}
          </RowButton>
        </Row>
      )}
      <Hint>{placed ? 'Placed freely: it sits where you put it, and the layout leaves room for nothing.' : 'Drag it to nudge it; hold Alt while you drag to move it to another slot.'}</Hint>
    </>
  )
}

export const placementPanel: PanelDef = {
  id: 'object.placement',
  tab: 'object',
  title: 'Placement',
  defaultOpen: true,
  when: (ctx) => {
    const c = only(ctx)
    return c !== null && c.type !== 'line' && c.type !== 'shape' && (isPlaced(c) || flowParentOf(ctx.slide, c) !== null)
  },
  render: (ctx) => <PlacementRows ctx={ctx} />
}

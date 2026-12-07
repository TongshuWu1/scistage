import { useState } from 'react'
import { Code, Columns3, Pilcrow, RotateCcw, Rows3, Square } from 'lucide-react'
import type { Component } from '@core/schema'
import { styleText } from '@core/html'
import type { PanelDef, PropsCtx } from '../types'
import { ActionsField, Hint, Row, RowButton, SelectField, TextField } from '../widgets'
import { isOverride, useComputed } from '../../html/computed'

/**
 * Properties of an object that came from an HTML deck (spec I 3.1). What is shown is the **computed** value,
 * read from the drawn element, so it is what the deck's stylesheet, the object's classes and its own
 * overrides add up to. Typing a value writes an override on the object (html.setStyle); "Reset to class
 * style" takes the override away, so the class shows again. Nothing here changes the stylesheet: that is
 * "Edit class style", which comes with I5.
 */

const imported = (c: Component): boolean => c.html !== undefined

/** The one selected imported object, or null (these rows are about one element). */
const only = (ctx: PropsCtx): Component | null => (ctx.items.length === 1 && ctx.items[0]!.html ? ctx.items[0]! : null)

/** The properties the panel shows, in order. */
/** Colour rows get a swatch, and a fully transparent colour reads "None". */
const COLOR_PROPS = new Set(['color', 'background-color'])
const NONE = 'None'
function isClear(v: string): boolean {
  const t = v.trim().toLowerCase()
  return t === 'transparent' || /^rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*0(\.0+)?\s*\)$/.test(t) || /^rgb\(\s*\d+\s+\d+\s+\d+\s*\/\s*0(\.0+)?%?\s*\)$/.test(t)
}
export const shownColor = (v: string): string => (isClear(v) ? NONE : v)

const SHOWN: { prop: string; label: string; keywords: string }[] = [
  { prop: 'font-size', label: 'Font size', keywords: 'text size type scale' },
  { prop: 'font-weight', label: 'Font weight', keywords: 'bold light semibold' },
  { prop: 'color', label: 'Text color', keywords: 'colour foreground' },
  { prop: 'background-color', label: 'Background', keywords: 'colour fill' },
  { prop: 'padding', label: 'Padding', keywords: 'room inside space' },
  { prop: 'margin', label: 'Margin', keywords: 'space around gap' },
  { prop: 'text-align', label: 'Align', keywords: 'left center right text' },
  { prop: 'border-radius', label: 'Corners', keywords: 'rounded radius' }
]

function StyleRows({ ctx, c }: { ctx: PropsCtx; c: Component }): React.JSX.Element {
  // The values are read again whenever the object or the stylesheet changes.
  const computed = useComputed(
    c.id,
    SHOWN.map((s) => s.prop),
    `${JSON.stringify(c.html)}|${ctx.deck.styles?.css.length ?? 0}|${ctx.slide.id}`
  )
  const set = (prop: string, value: string | null): void => {
    ctx.execute('html.setStyle', { slideId: ctx.slide.id, ids: [c.id], set: { [prop]: value } }, { label: 'Change style', key: `html:${c.id}:${prop}` })
  }
  return (
    <>
      {SHOWN.map(({ prop, label, keywords }) => {
        const own = isOverride(c.html, prop)
        const raw = own ? c.html!.style![prop]! : (computed[prop] ?? '')
        const color = COLOR_PROPS.has(prop)
        const value = color && raw !== '' ? shownColor(raw) : raw
        return (
          <Row
            key={prop}
            label={label}
            keywords={`${keywords} css ${prop}`}
            menu={[{ label: 'Reset to class style', disabled: ctx.disabled || !own, onClick: () => set(prop, null) }]}
          >
            <TextField
              label={label}
              value={value}
              placeholder="from the style sheet"
              disabled={ctx.disabled}
              lead={color ? <span className={'html-swatch' + (isClear(raw) || raw === '' ? ' clear' : '')} style={{ background: isClear(raw) ? undefined : raw }} aria-hidden /> : undefined}
              onChange={(v) => {
                const t = v.trim()
                set(prop, t === '' ? null : color && t.toLowerCase() === 'none' ? 'transparent' : t)
              }}
            />
            {own && (
              <ActionsField
                label="Reset"
                actions={[{ icon: RotateCcw, title: `Reset ${label.toLowerCase()} to the class style`, onClick: () => set(prop, null), disabled: ctx.disabled }]}
              />
            )}
          </Row>
        )
      })}
    </>
  )
}

/** Font size, colours and spacing of an imported element, with its own values marked. */
export const htmlStylePanel: PanelDef = {
  id: 'style.html',
  tab: 'style',
  title: 'HTML style',
  defaultOpen: true,
  when: (ctx) => only(ctx) !== null,
  render: (ctx) => {
    const c = only(ctx)!
    const own = Object.keys(c.html?.style ?? {}).length
    return (
      <>
        <StyleRows ctx={ctx} c={c} />
        <Hint>
          {own === 0
            ? 'These values come from the presentation’s own style sheet. A value you type here is kept on this object only.'
            : `${own === 1 ? 'One value is' : `${own} values are`} set on this object and win over its style sheet. Right-click a line for “Reset to class style”.`}
        </Hint>
      </>
    )
  }
}

/** What element the object is, and which classes the stylesheet matches it by. */
export const htmlElementPanel: PanelDef = {
  id: 'object.html',
  tab: 'object',
  title: 'Element',
  when: (ctx) => ctx.items.length > 0 && ctx.items.every(imported),
  render: (ctx) => {
    const c = only(ctx)
    if (!c) {
      return (
        <div className="prop-free">
          <Hint>{ctx.items.length} elements of the imported presentation. Select one to see what it is.</Hint>
        </div>
      )
    }
    const h = c.html!
    const classes = h.classes ?? []
    return (
      <>
        <Row label="Tag" keywords="element html tag kind">
          <TextField label="Tag" value={`<${h.tag ?? 'div'}>`} disabled onChange={() => undefined} />
        </Row>
        <Row label="Classes" keywords="class css style name">
          <TextField label="Classes" value={classes.length > 0 ? classes.join(' ') : ''} placeholder="none" disabled onChange={() => undefined} />
        </Row>
        {h.id && (
          <Row label="Id" keywords="id anchor link">
            <TextField label="Id" value={h.id} disabled onChange={() => undefined} />
          </Row>
        )}
        {h.style && (
          <Row label="Own style" keywords="override inline style">
            <TextField label="Own style" value={styleText(h.style)} disabled onChange={() => undefined} />
          </Row>
        )}
        <Hint>Classes come from the presentation's style sheet. The Style tab changes this object only.</Hint>
      </>
    )
  }
}

/** How a flow group places what is in it, and how a child sits in its flow. Read-only in I1: the Layout panel comes with I5. */
export const flowPanel: PanelDef = {
  id: 'object.flow',
  tab: 'object',
  title: 'Layout',
  when: (ctx) => only(ctx) !== null && (only(ctx)!.type === 'group' || ctx.slide.root?.arrange === 'flow'),
  // A component of its own: `render` is called from inside the panel, and these rows use hooks.
  render: (ctx) => <FlowRows ctx={ctx} />
}

function FlowRows({ ctx }: { ctx: PropsCtx }): React.JSX.Element | null {
  const c = only(ctx)
  const computed = useComputed(c?.id ?? null, ['display', 'flex-direction', 'gap', 'grid-template-columns'], `${JSON.stringify(c?.html)}|${ctx.deck.styles?.css.length ?? 0}`)
  if (!c) return null
  const group = c.type === 'group' ? c : null
  const display = computed['display'] ?? ''
  const kind = display.includes('grid') ? 'Grid' : display.includes('flex') ? (computed['flex-direction']?.startsWith('column') ? 'Column' : 'Row') : 'Stack'
  const free = c.html?.style?.['position'] === 'absolute'
  const setArrange = (arrange: 'free' | 'flow'): void => {
    const box = c.type === 'line' ? null : c.layout
    ctx.execute('objects.setArrange', { slideId: ctx.slide.id, id: c.id, arrange, ...(arrange === 'free' && box ? { at: box } : {}) }, { label: arrange === 'free' ? 'Place freely' : 'Put back in flow' })
  }
  return (
    <>
      {group?.props?.arrange === 'flow' && (
        <Row label="Layout" keywords="flow arrangement row column grid auto gap">
          <SelectField label="Layout" value={kind} options={[{ value: kind, label: kind }]} disabled onChange={() => undefined} />
          <ActionsField label="Gap" actions={[{ icon: kind === 'Column' ? Rows3 : kind === 'Stack' ? Pilcrow : Columns3, title: `${kind}${computed['gap'] && computed['gap'] !== 'normal' ? `, gap ${computed['gap']}` : ''}`, onClick: () => undefined, disabled: true }]} />
        </Row>
      )}
      {group && group.props?.arrange !== 'flow' && <Hint>A free group: what is in it sits where it was put.</Hint>}
      {c.type !== 'line' && (
        <Row label="Placement" keywords="free flow absolute position">
          <RowButton icon={free ? Square : Code} onClick={() => setArrange(free ? 'flow' : 'free')} disabled={ctx.disabled} title={free ? 'Let the layout place it again' : 'Keep it where it is now, outside the layout'}>
            {free ? 'Put back in the layout' : 'Place freely'}
          </RowButton>
        </Row>
      )}
      {group?.props?.arrange === 'flow' && <Hint>The presentation's own layout places these elements.</Hint>}
    </>
  )
}


/** The code of an html block or a vector graphic, edited as code (spec I 3.5). */
export const htmlCodePanel: PanelDef = {
  id: 'object.code',
  tab: 'object',
  title: (ctx) => (ctx.items[0]?.type === 'vector' ? 'SVG' : 'HTML'),
  kinds: ['html', 'vector'],
  when: (ctx) => ctx.items.length === 1,
  render: (ctx) => <CodeBox ctx={ctx} />
}

function CodeBox({ ctx }: { ctx: PropsCtx }): React.JSX.Element | null {
  const c = ctx.items[0]
  if (!c || (c.type !== 'html' && c.type !== 'vector')) return null
  const stored = c.type === 'html' ? c.props.code : c.props.svg
  const [text, setText] = useState(stored)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  // While not being typed in, the box follows the object (undo, an AI edit, another selection).
  if (!editing && text !== stored) setText(stored)
  const apply = (): void => {
    setEditing(false)
    if (text === stored) return setError(null)
    const r = ctx.execute('html.setCode', { slideId: ctx.slide.id, id: c.id, ...(c.type === 'html' ? { html: text } : { svg: text }) }, { label: 'Change code' })
    setError(r.ok ? null : r.error)
  }
  return (
    <div className="prop-free">
      <label className="skin-code">
        <span>{c.type === 'vector' ? 'The <svg> element' : 'What is inside the element'}</span>
        <textarea
          aria-label={c.type === 'vector' ? 'SVG' : 'HTML'}
          spellCheck={false}
          value={text}
          disabled={ctx.disabled}
          onChange={(e) => {
            setEditing(true)
            setText(e.target.value)
          }}
          onKeyDown={(e) => e.stopPropagation()}
          onBlur={apply}
        />
      </label>
      {error !== null && <Hint>{error}</Hint>}
      <Hint>Scripts, event handlers and addresses outside the presentation are left out when it is drawn. The deck’s own code runs in the slide show only.</Hint>
    </div>
  )
}

/** A canvas the deck's code draws: in the editor it shows the picture taken at import. */
export const canvasPanel: PanelDef = {
  id: 'object.canvas',
  tab: 'object',
  title: 'Live canvas',
  kinds: ['canvas'],
  render: (ctx) => {
    const c = ctx.items.find((x) => x.type === 'canvas')
    if (c?.type !== 'canvas') return null
    return (
      <>
        <Row label="Drawn by" keywords="module code script live">
          <TextField label="Drawn by" value={c.props.module ?? 'the presentation’s code'} disabled onChange={() => undefined} />
        </Row>
        <Row label="Size" keywords="canvas width height pixels">
          <TextField label="Size" value={`${c.props.width ?? 300} × ${c.props.height ?? 150}`} disabled onChange={() => undefined} />
        </Row>
        <Hint>
          {c.props.poster ? 'The editor shows the picture taken when this presentation was imported. It runs for real in the slide show.' : 'No picture was taken for this canvas, so the editor shows it empty. It runs for real in the slide show.'}
        </Hint>
      </>
    )
  }
}

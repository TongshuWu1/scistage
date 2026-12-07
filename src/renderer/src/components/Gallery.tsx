import { useLayoutEffect, useState, type ReactNode } from 'react'
import { Bold, Check, CircleAlert, CircleDot, Copy, Download, Image as ImageIcon, Info, Layers, Palette, Play, Sparkles, Square, Trash2, Type, Undo2 } from 'lucide-react'
import { Component as ComponentSchema, type Component } from '@core/schema'
import { sampleDeck } from '@core/sample'
import { themeRef } from '@core/theme'
import { kindOf, Properties } from '../properties/Properties'
import type { PropsCtx, TabId } from '../properties/types'
import { Banner, Button, Checkbox, Chip, ColorSwatch, Field, Icon, IconButton, Menu, Panel, Segmented, Select, Slider, StepPill, TabRail, Tabs, Thumbnail, Toast, Toggle, type MenuItem } from '../ui'

/**
 * A gallery cannot hold the mouse over ten buttons at once. So every rule that styles a state
 * the pointer or keyboard causes (:hover, :active, :focus-visible, :focus-within) is copied for a
 * class the gallery can set: .force-hover, .force-active, .force-focus. Only this page does that.
 */
function mirrorStateRules(): () => void {
  const css: string[] = []
  const swaps: [RegExp, string][] = [
    [/:hover/g, '.force-hover'],
    [/:active/g, '.force-active'],
    [/:focus-visible/g, '.force-focus'],
    [/:focus-within/g, '.force-focus']
  ]
  for (const sheet of [...document.styleSheets]) {
    let rules: CSSRuleList
    try {
      rules = sheet.cssRules
    } catch {
      continue
    }
    for (const rule of [...rules]) {
      if (!(rule instanceof CSSStyleRule) || !/:(hover|active|focus-visible|focus-within)/.test(rule.selectorText)) continue
      let selector = rule.selectorText
      for (const [from, to] of swaps) selector = selector.replace(from, to)
      css.push(`${selector} { ${rule.style.cssText} }`)
    }
  }
  const el = document.createElement('style')
  el.textContent = css.join('\n')
  document.head.append(el)
  return () => el.remove()
}

const STATES = ['rest', 'hover', 'pressed', 'focus', 'disabled'] as const
type State = (typeof STATES)[number]
const force = (s: State): string => (s === 'hover' ? 'force-hover' : s === 'pressed' ? 'force-hover force-active' : s === 'focus' ? 'force-focus' : '')

function Row({ name, children }: { name: string; children: ReactNode }): React.JSX.Element {
  return (
    <div className="g-row">
      <span className="g-name">{name}</span>
      <div className="g-cells">{children}</div>
    </div>
  )
}
/** One control in each state, with the state's name under it. */
function States({ name, extra = [], render }: { name: string; extra?: string[]; render: (state: State | 'selected', cls: string, disabled: boolean) => ReactNode }): React.JSX.Element {
  return (
    <Row name={name}>
      {[...STATES, ...(extra as 'selected'[])].map((s) => (
        <div className="g-cell" key={s}>
          {render(s, s === 'selected' ? '' : force(s), s === 'disabled')}
          <span className="g-state">{s}</span>
        </div>
      ))}
    </Row>
  )
}

const MENU: MenuItem[] = [
  { label: 'Copy', icon: <Icon of={Copy} />, shortcut: 'Ctrl+C', onClick: () => undefined },
  { label: 'Duplicate', icon: <Icon of={Layers} />, shortcut: 'Ctrl+D', onClick: () => undefined },
  { label: 'Bring to front', icon: <Icon of={Square} />, disabled: true, onClick: () => undefined },
  { label: 'Align', icon: <Icon of={Layers} />, submenu: [{ label: 'Align left', onClick: () => undefined }] },
  { label: 'Delete', icon: <Icon of={Trash2} />, shortcut: 'Del', danger: true, separatorBefore: true, onClick: () => undefined }
]

/** A Properties context that shows values and changes nothing: the gallery is for looking. */
function lookCtx(items: Component[]): PropsCtx {
  const nothing = (): void => undefined
  return {
    deck: sampleDeck,
    slide: sampleDeck.slides[0]!,
    slideIndex: 0,
    items,
    inGroup: false,
    disabled: false,
    editingText: false,
    click: 0,
    select: nothing,
    playClick: nothing,
    trigger: null,
    setTrigger: nothing,
    playTrigger: nothing,
    kind: kindOf,
    update: nothing,
    replace: nothing,
    execute: () => ({ ok: false, error: 'The gallery changes nothing.' }),
    act: { reorder: nothing, align: nothing, distribute: nothing, group: nothing, ungroup: nothing, duplicate: nothing, remove: nothing, openNotes: nothing, presentHere: nothing, editSkin: nothing },
    media: { cropping: false, startCrop: nothing, replace: nothing, resetCrop: nothing, resetSize: nothing, previewing: false, togglePreview: nothing, setPoster: nothing, clearPoster: nothing },
    pickImage: async () => null,
    focusToken: 0
  }
}
const SHAPE = ComponentSchema.parse({ id: 'shape-1', type: 'shape', layout: { x: 1300, y: 700, w: 400, h: 200 }, props: { shape: 'roundRect', fill: themeRef('accent1'), color: themeRef('onAccent'), stroke: { color: themeRef('text'), width: 0 } } })
const TITLE = sampleDeck.slides[0]!.components[0]!
/** The four states spec P asks to review: shape on Object, shape on Style, text on Text, nothing selected on Slide. */
const PROPERTY_STATES: { name: string; items: Component[]; tab: TabId }[] = [
  { name: 'Shape, Object', items: [SHAPE], tab: 'object' },
  { name: 'Shape, Style', items: [SHAPE], tab: 'style' },
  { name: 'Text, Text', items: [TITLE], tab: 'text' },
  { name: 'Nothing selected, Slide', items: [], tab: 'slide' }
]

function Board(): React.JSX.Element {
  const [seg, setSeg] = useState('left')
  const [tab, setTab] = useState('slides')
  const [rail, setRail] = useState('object')
  const [slider, setSlider] = useState(60)
  const [on, setOn] = useState(true)
  return (
    <div className="g-board">
      <h2>Shared components</h2>

      <h3>Button</h3>
      <States name="default" extra={['selected']} render={(s, cls, d) => <Button className={cls} disabled={d} selected={s === 'selected' ? true : undefined} icon={<Icon of={Type} />}>Text</Button>} />
      <States name="primary" render={(_s, cls, d) => <Button variant="primary" className={cls} disabled={d} icon={<Icon of={Play} />}>Present</Button>} />
      <States name="outline" render={(_s, cls, d) => <Button variant="outline" className={cls} disabled={d}>Replace…</Button>} />
      <States name="danger" render={(_s, cls, d) => <Button variant="danger" className={cls} disabled={d} icon={<Icon of={Trash2} />}>Delete</Button>} />
      <States name="32 px (top bars)" render={(_s, cls, d) => <Button size={32} className={cls} disabled={d} icon={<Icon of={ImageIcon} />}>Image</Button>} />

      <h3>IconButton</h3>
      <States name="28 px" extra={['selected']} render={(s, cls, d) => <IconButton label="Bold" shortcut="Ctrl+B" className={cls} disabled={d} selected={s === 'selected'} icon={<Icon of={Bold} />} />} />
      <States name="32 px" extra={['selected']} render={(s, cls, d) => <IconButton size={32} label="Undo" shortcut="Ctrl+Z" className={cls} disabled={d} selected={s === 'selected'} icon={<Icon of={Undo2} />} />} />

      <h3>Field</h3>
      <States name="number" render={(_s, cls, d) => <span className={`g-wrap ${cls}`}><Field label="W" unit="px" type="number" defaultValue={640} disabled={d} /></span>} />
      <Row name="text, invalid">
        <div className="g-cell wide"><Field label="Name" defaultValue="Agent box" /></div>
        <div className="g-cell wide"><Field label="Size" unit="pt" defaultValue="abc" invalid="Type a number between 6 and 400." /></div>
      </Row>

      <h3>Select, Segmented, Toggle, Checkbox, Slider</h3>
      <States name="Select" render={(_s, cls, d) => <Select className={cls} disabled={d} defaultValue="sans"><option value="sans">Source Sans</option><option value="serif">Source Serif</option></Select>} />
      <Row name="Segmented">
        <div className="g-cell wide"><Segmented label="Align" value={seg} onChange={setSeg} options={[{ value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }, { value: 'right', label: 'Right' }]} /></div>
        <div className="g-cell wide"><Segmented label="Align (disabled)" value="left" disabled onChange={() => undefined} options={[{ value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }]} /></div>
      </Row>
      <Row name="Toggle">
        <div className="g-cell"><Toggle checked={on} onChange={setOn}>Loop</Toggle></div>
        <div className="g-cell"><Toggle checked={false} onChange={() => undefined}>Off</Toggle></div>
        <div className="g-cell"><Toggle checked disabled onChange={() => undefined}>Disabled</Toggle></div>
        <div className="g-cell"><Toggle checked={false} disabled onChange={() => undefined}>Disabled</Toggle></div>
      </Row>
      <Row name="Checkbox">
        <div className="g-cell"><Checkbox checked={on} onChange={setOn}>Slide numbers</Checkbox></div>
        <div className="g-cell"><Checkbox checked={false} onChange={() => undefined}>Off</Checkbox></div>
        <div className="g-cell"><Checkbox checked disabled onChange={() => undefined}>Disabled</Checkbox></div>
        <div className="g-cell"><Checkbox checked={false} disabled onChange={() => undefined}>Disabled</Checkbox></div>
      </Row>
      <Row name="Slider">
        <div className="g-cell wide"><Slider label="Opacity" unit="%" value={slider} onChange={setSlider} /></div>
        <div className="g-cell wide force-focus-child"><span className="g-wrap force-focus"><Slider label="Focus" unit="%" value={35} onChange={() => undefined} /></span></div>
        <div className="g-cell wide"><Slider label="Disabled" unit="%" value={80} disabled onChange={() => undefined} /></div>
      </Row>

      <h3>Tabs</h3>
      <Row name="Workspace">
        <div className="g-cell wide"><Tabs label="Workspace" value={tab} onChange={setTab} tabs={[{ id: 'slides', label: 'Slides' }, { id: 'animate', label: 'Animate' }, { id: 'code', label: 'Code', disabled: true }]} /></div>
      </Row>
      <Row name="Property rail">
        <div className="g-cell"><TabRail label="Properties" value={rail} onChange={setRail} tabs={[{ id: 'object', label: 'Object', icon: <Icon of={Square} size={18} /> }, { id: 'style', label: 'Style', icon: <Icon of={Palette} size={18} /> }, { id: 'text', label: 'Text', icon: <Icon of={Type} size={18} /> }, { id: 'anim', label: 'Animation', icon: <Icon of={Sparkles} size={18} />, disabled: true }]} /></div>
      </Row>

      <h3>Panel</h3>
      <div className="g-surface">
        <Panel title="Position and size">
          <div className="g-two"><Field label="X" unit="px" type="number" defaultValue={96} /><Field label="Y" unit="px" type="number" defaultValue={176} /></div>
        </Panel>
        <Panel title="Border" defaultOpen={false}>
          <span>hidden</span>
        </Panel>
      </div>

      <h3>Menu and ContextMenu</h3>
      <Row name="rest / hover row">
        <div className="g-cell wide"><Menu items={MENU} quick={MENU.filter((m) => !m.submenu).map((m) => ({ label: m.label, icon: m.icon, disabled: m.disabled, danger: m.danger, onClick: () => undefined }))} footer="Tip: a line of help can go here" onClose={() => undefined} autoFocus={false} /></div>
      </Row>

      <h3>Tooltip</h3>
      <Row name="after 500 ms">
        <div className="g-cell"><div className="ui-tooltip g-static" role="tooltip"><span>Bold</span><kbd>Ctrl+B</kbd></div></div>
      </Row>

      <h3>Dialog</h3>
      <div className="ui-dialog g-static" role="dialog" aria-label="Example dialog">
        <h2 className="ui-dialog-title">Replace pictures?</h2>
        <div className="ui-dialog-body">This folder already has 3 pictures with the same names.</div>
        <div className="ui-dialog-actions">
          <Button variant="outline">Cancel</Button>
          <Button variant="primary">Replace</Button>
        </div>
      </div>

      <h3>Toast and Banner</h3>
      <div className="g-stack">
        <Toast tone="success" icon={<Icon of={Check} />}>Exported a PDF with 12 pages.</Toast>
        <Toast tone="danger" icon={<Icon of={CircleAlert} />}>Could not save: the folder is read-only.</Toast>
        <Banner icon={<Icon of={Download} />} actions={<><Button>Later</Button><Button variant="primary">Download update</Button></>}><strong>SciStage 1.0.0</strong> is available.</Banner>
        <Banner tone="warning" icon={<Icon of={Info} />} actions={<Button>Open it</Button>}>A newer copy of this presentation was found.</Banner>
        <Banner tone="danger" icon={<Icon of={CircleAlert} />} actions={<Button>Dismiss</Button>}>Update: no connection.</Banner>
      </div>

      <h3>Chip, ColorSwatch, StepPill</h3>
      <Row name="Chip">
        <div className="g-cell"><Chip tone="success" icon={<Icon of={Check} size={14} />}>Saved</Chip></div>
        <div className="g-cell"><Chip tone="warning" icon={<Icon of={CircleDot} size={14} />}>Unsaved changes</Chip></div>
        <div className="g-cell"><Chip icon={<Icon of={Sparkles} size={14} />}>Claude connected</Chip></div>
      </Row>
      <States name="ColorSwatch" extra={['selected']} render={(s, cls, d) => <span className={`g-wrap ${cls}`}><ColorSwatch color="var(--deck-link)" label="Accent" selected={s === 'selected'} disabled={d} /></span>} />
      <States name="StepPill" extra={['selected']} render={(s, cls, d) => <span className={`g-wrap ${cls}`}><StepPill selected={s === 'selected'} disabled={d}>{s === 'rest' ? 'Start' : '1'}</StepPill></span>} />

      <h3>Thumbnail</h3>
      <div className="g-surface g-thumbs">
        <Thumbnail number={1}><div className="g-slide">Rest</div></Thumbnail>
        <Thumbnail number={2} className="force-hover"><div className="g-slide">Hover</div></Thumbnail>
        <Thumbnail number={3} selected><div className="g-slide">Selected</div></Thumbnail>
      </div>

      <h3>Properties</h3>
      <div className="g-props">
        {PROPERTY_STATES.map((p) => (
          <figure key={p.name} data-state={p.name}>
            <figcaption>{p.name}</figcaption>
            <div className="g-surface g-dock"><Properties ctx={lookCtx(p.items)} initialTab={p.tab} /></div>
          </figure>
        ))}
      </div>
    </div>
  )
}

/** `?mode=gallery`: every shared component in every state, light and dark side by side. For review, not for users. */
export function Gallery(): React.JSX.Element {
  const [ready, setReady] = useState(false)
  useLayoutEffect(() => {
    const undo = mirrorStateRules()
    setReady(true)
    return undo
  }, [])
  return (
    <div className="gallery" data-ready={ready}>
      <Board />
    </div>
  )
}

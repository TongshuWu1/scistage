import { keyOf } from '@core/shortcuts'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { matchesQuery } from '@core/library'
import { Activity, ArrowUpRight, Circle, Diamond, Ellipsis, Group, Image, Layers, MousePointer2, Palette, Presentation, Search, Sigma, Slash, Square, Triangle, Type, Video, X, ChevronRight, GalleryVerticalEnd, Code, PenTool, Table, MonitorPlay, SwatchBook, type LucideIcon } from 'lucide-react'
import { toPlain } from '@core/richtext'
import type { Component } from '@core/schema'
import { ContextMenu, Icon, IconButton, TabRail, Tooltip, type MenuItem } from '../ui'
import { PropPanel } from './Panel'
import { PANELS, isPageTab, panelApplies, tabToShow, tabsFor } from './registry'
import { DataRows } from './rows'
import { kindLabel } from '@core/names'
import type { PanelDef, PropsCtx, TabId } from './types'
import { PropsUi } from './widgets'
import { keepKeysOnPress } from '../app/shared'
import './properties.css'

const TAB_LABELS: Record<TabId, string> = { object: 'Object', style: 'Style', text: 'Text', media: 'Media', equation: 'Equation', animation: 'Animation', slide: 'Slide', theme: 'Theme', show: 'Slide show', deck: 'Presentation' }
const TAB_ICONS: Record<TabId, LucideIcon> = { object: MousePointer2, style: Palette, text: Type, media: Image, equation: Sigma, animation: Activity, slide: Presentation, theme: SwatchBook, show: MonitorPlay, deck: GalleryVerticalEnd }
const SHAPE_ICONS: Record<string, LucideIcon> = { rect: Square, roundRect: Square, ellipse: Circle, triangle: Triangle, diamond: Diamond, chevron: ChevronRight }

/** What an object is called when it has no name of its own, and its icon. */
export function kindOf(c: Component): { label: string; icon: LucideIcon } {
  return { label: kindLabel(c), icon: iconOf(c) }
}
function iconOf(c: Component): LucideIcon {
  switch (c.type) {
    case 'shape':
      return SHAPE_ICONS[c.props.shape] ?? Square
    case 'line':
      return c.props.startCap === 'arrow' || c.props.endCap === 'arrow' ? ArrowUpRight : Slash
    case 'text':
      return Type
    case 'latex':
      return Sigma
    case 'image':
      return Image
    case 'video':
      return Video
    case 'group':
      return Group
    case 'html':
      return Code
    case 'vector':
      return PenTool
    case 'table':
      return Table
    case 'canvas':
      return MonitorPlay
  }
}

/** A slide has no title of its own, so its first words stand in for one. */
function slideTitle(ctx: PropsCtx): string {
  for (const c of ctx.slide.components) {
    if (c.type !== 'text') continue
    const text = toPlain(c.props.content).replace(/\s+/g, ' ').trim()
    if (text) return text
  }
  return `Slide ${ctx.slideIndex + 1}`
}

/** The name of the selected object: click it to type a new one. An empty name shows the kind again. */
function NameField({ ctx, target }: { ctx: PropsCtx; target: Component }): React.JSX.Element {
  const kind = kindOf(target).label
  const [text, setText] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (text !== null) input.current?.select()
    // Only when the field opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text === null])
  const commit = (): void => {
    const next = (text ?? '').replace(/\s+/g, ' ').trim()
    if (text !== null && next !== (target.name ?? '')) ctx.update([target], [{ path: 'name', value: next }], `${target.id}:name`)
    setText(null)
  }
  if (text === null || ctx.disabled)
    return (
      <button type="button" className="props-name" title={ctx.disabled ? undefined : 'Rename'} disabled={ctx.disabled} onClick={() => setText(target.name ?? '')}>
        {target.name || kind}
      </button>
    )
  return (
    <input
      ref={input}
      className="props-name editing"
      aria-label="Name"
      maxLength={80}
      placeholder={kind}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') commit()
        if (e.key === 'Escape') setText(null)
      }}
    />
  )
}

function Header({ ctx }: { ctx: PropsCtx }): React.JSX.Element {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const n = ctx.items.length
  const one = n === 1 ? ctx.items[0]! : null
  const where = `slide ${ctx.slideIndex + 1}`
  const items: MenuItem[] = [
    { label: 'Duplicate', shortcut: keyOf('duplicate'), disabled: ctx.disabled, onClick: ctx.act.duplicate },
    { label: 'Bring to front', separatorBefore: true, disabled: ctx.disabled, onClick: () => ctx.act.reorder('front') },
    { label: 'Send to back', disabled: ctx.disabled, onClick: () => ctx.act.reorder('back') },
    { label: 'Delete', shortcut: keyOf('delete'), separatorBefore: true, danger: true, disabled: ctx.disabled, onClick: ctx.act.remove }
  ]
  return (
    <div className="props-header">
      <span className="props-tile">
        <Icon of={one ? kindOf(one).icon : n > 1 ? Layers : Presentation} size={18} />
      </span>
      <div className="props-who">
        {one ? <NameField key={one.id} ctx={ctx} target={one} /> : <span className="props-name plain">{n > 1 ? `${n} objects` : slideTitle(ctx)}</span>}
        <span className="props-sub">{one ? (one.name ? `${kindOf(one).label} · ${where}` : `On ${where}`) : n > 1 ? `On ${where}` : `Slide ${ctx.slideIndex + 1} of ${ctx.deck.slides.length}`}</span>
      </div>
      {n > 0 && (
        <IconButton
          label="More"
          icon={<Icon of={Ellipsis} />}
          onClick={(e) => {
            const b = e.currentTarget.getBoundingClientRect()
            setMenu({ x: b.right - 180, y: b.bottom + 4 })
          }}
        />
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={items} onClose={() => setMenu(null)} />}
    </div>
  )
}

/** What the user reads at the top of a tab while nothing can be changed. */
export interface Locked {
  /** Such as "Viewing V3. Restore it to edit." */
  reason: string
}

/**
 * The Properties side of the right dock: a rail of tabs, the selected object's name, a search
 * box, and the panels of the current tab. Which panels exist is decided by registry.ts.
 */
export function Properties({ ctx, locked, panels = PANELS, initialTab, show, rail, keep }: {
  ctx: PropsCtx
  locked?: Locked | null
  panels?: PanelDef[]
  initialTab?: TabId
  /** Asks for a tab from outside (the Design button, Trim in the mini toolbar); a new token asks again. */
  show?: { tab: TabId; token: number }
  /**
   * The rail in its own column, outside the panel (W6): drawn into `host`, there while the panel is folded
   * (`folded`: only the rail is drawn). `onPress` says a tab was pressed: the panel opens on it (X folds it).
   */
  rail?: { host: HTMLElement | null; open: boolean; folded: boolean; onPress: (t: TabId) => void }
  /** Kept outside while the panel is away (the Animation Studio, A4c PR 6): the tabs come back as they were. */
  keep?: React.MutableRefObject<{ objectTab: TabId | null; pageTab: TabId } | null>
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  /** The tab the user chose for objects, and a look at Slide or Presentation while something is selected. */
  const [objectTab, setObjectTab] = useState<TabId | null>(keep?.current ? keep.current.objectTab : initialTab && !isPageTab(initialTab) ? initialTab : null)
  const [pageTab, setPageTab] = useState<TabId>(keep?.current ? keep.current.pageTab : initialTab && isPageTab(initialTab) ? initialTab : 'slide')
  useEffect(() => {
    if (keep) keep.current = { objectTab, pageTab }
  }, [keep, objectTab, pageTab])
  const [peek, setPeek] = useState<TabId | null>(null)
  const ids = ctx.items.map((c) => c.id).join(',')
  // A new selection ends the look at Slide or Presentation: the panel is about the object again.
  useEffect(() => setPeek(null), [ids])
  // A request already answered before the panel went away (the Studio) is not answered again over the kept tabs.
  const answered = useRef(keep?.current ? show?.token : undefined)
  useEffect(() => {
    if (!show || show.token === 0 || show.token === answered.current) return
    if (isPageTab(show.tab)) setPageTab(show.tab)
    else setObjectTab(show.tab)
    setPeek(null)
    // Only when asked again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show?.token])

  const tabs = useMemo(() => tabsFor(ctx, panels), [ctx, panels])
  // Double-clicking an equation asks for its LaTeX box (focusToken), which lives on the Equation tab:
  // go there, so the box is drawn and takes the keyboard, whatever tab was open (by-hand trial).
  useEffect(() => {
    if (ctx.focusToken > 0 && tabs.includes('equation')) {
      setPeek(null)
      setObjectTab('equation')
    }
    // Only when asked again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.focusToken])
  const has = ctx.items.length > 0
  const tab = has ? (peek ?? tabToShow(objectTab, tabs, true)) : tabToShow(pageTab, tabs, false)
  // Someone working on the Animation tab stays on it when the selection goes away: the build order of the click is still there.
  const lastTab = useRef(tab)
  // Before the screen is drawn, so that the Slide tab does not flash by.
  useLayoutEffect(() => {
    if (!has && lastTab.current === 'animation') setPageTab('animation')
    // Only when the selection comes or goes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [has])
  useEffect(() => {
    lastTab.current = tab
  }, [tab])
  const shown = panels.filter((p) => p.tab === tab && panelApplies(p, ctx))
  const pick = (t: TabId): void => {
    if (isPageTab(t)) {
      if (has) setPeek(t)
      else setPageTab(t)
    } else {
      setPeek(null)
      setObjectTab(t)
      // With nothing selected the Animation tab shows the build order of the selected click.
      if (!has && t === 'animation') setPageTab(t)
    }
  }
  const ui = useMemo(() => ({ query, disabled: ctx.disabled }), [query, ctx.disabled])
  // While searching: how many rows of this tab match, counted from what is drawn (rows hide themselves).
  const panelsRef = useRef<HTMLDivElement>(null)
  const [matches, setMatches] = useState<number | null>(null)
  const q = query.trim()
  useLayoutEffect(() => {
    const el = panelsRef.current
    if (!el || q === '') {
      setMatches(null)
      return
    }
    const rows = el.querySelectorAll('.prop-row').length
    const free = [...el.querySelectorAll<HTMLElement>('.prop-free[data-row]')].filter((f) => matchesQuery(f.dataset.row ?? '', q)).length
    setMatches(rows + free)
  })

  const railed =
    rail?.host &&
    createPortal(
      <PropsRail
        tabs={tabs}
        value={rail.open ? tab : null}
        onPress={(t) => {
          rail.onPress(t)
          pick(t)
        }}
      />,
      rail.host
    )
  if (rail?.folded) return <>{railed}</>
  return (
    <div className="props" onMouseDown={keepKeysOnPress}>
      {railed || <TabRail label="Properties tabs" value={tab} onChange={pick} tabs={tabs.map((t) => ({ id: t, label: TAB_LABELS[t], icon: <Icon of={TAB_ICONS[t]} size={18} /> }))} />}
      <div className="props-main">
        <Header ctx={ctx} />
        <label className="props-search">
          <Icon of={Search} size={14} />
          <input type="text" aria-label="Search properties" placeholder="Search properties" spellCheck={false} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => (e.stopPropagation(), e.key === 'Escape' && setQuery(''))} />
          {matches !== null && matches > 0 && <span className="props-count">{matches === 1 ? '1 match' : `${matches} matches`}</span>}
          {query !== '' && (
            <button type="button" aria-label="Clear the search" onClick={() => setQuery('')}>
              <Icon of={X} size={14} />
            </button>
          )}
        </label>
        <div className="props-tabname">{TAB_LABELS[tab]}</div>
        {locked && <p className="props-locked">{locked.reason}</p>}
        {!has && tab === 'animation' && <p className="props-hint">Select an object to animate it.</p>}
        <PropsUi.Provider value={ui}>
          <div ref={panelsRef} id="props-panel" className={'props-panels' + (matches === 0 ? ' no-match' : '')} role="tabpanel" aria-label={TAB_LABELS[tab]}>
            {shown.map((p) => (
              <PropPanel key={p.id} id={p.id} title={typeof p.title === 'function' ? p.title(ctx) : p.title} defaultOpen={p.defaultOpen} siblings={shown.map((s) => s.id)} extra={p.extra?.(ctx)}>
                {p.frozen?.(ctx) ? (
                  <PropsUi.Provider value={{ ...ui, disabled: true }}>
                    {p.rows && <DataRows rows={p.rows} ctx={ctx} />}
                    {p.render?.(ctx)}
                  </PropsUi.Provider>
                ) : (
                  <>
                    {p.rows && <DataRows rows={p.rows} ctx={ctx} />}
                    {p.render?.(ctx)}
                  </>
                )}
              </PropPanel>
            ))}
            <p className="props-none">{query.trim() === '' ? 'Nothing to set here.' : `No property matches “${q}”`}</p>
          </div>
        </PropsUi.Provider>
      </div>
    </div>
  )
}

/** The rail's three blocks (W6): what is selected, this slide, all slides. The lower two sit at the bottom. */
const RAIL_GROUPS: { title: string; tabs: TabId[] }[] = [
  { title: 'Selected', tabs: ['object', 'style', 'text', 'media', 'equation'] },
  { title: 'This slide', tabs: ['animation', 'slide'] },
  { title: 'All slides', tabs: ['theme', 'show', 'deck'] }
]
/** Short names under the rail's icons; the tab keeps its full name for screen readers and tests. */
const RAIL_NAMES: Partial<Record<TabId, string>> = { animation: 'Animate', show: 'Show', deck: 'Setup' }

/**
 * The Properties rail in its own column (W6), 60 px, icon and name per tab. A tab that does not apply to the
 * selection stays in its place, off, so the rail never shifts. `value` null: the panel is folded or shows Versions.
 */
function PropsRail({ tabs, value, onPress }: { tabs: TabId[]; value: TabId | null; onPress: (t: TabId) => void }): React.JSX.Element {
  return (
    <div className="props-rail" role="tablist" aria-orientation="vertical" aria-label="Properties tabs" onMouseDown={keepKeysOnPress}>
      {RAIL_GROUPS.map((g) => (
        <div key={g.title} className="props-rail-group" role="group" aria-label={g.title}>
          <div className="props-rail-title" aria-hidden="true">
            {g.title}
          </div>
          {g.tabs.map((t) => (
            <Tooltip key={t} text={TAB_LABELS[t]} side="left">
              <button type="button" role="tab" aria-label={TAB_LABELS[t]} aria-selected={t === value} aria-controls={t === value ? 'props-panel' : undefined} disabled={!tabs.includes(t)} onClick={() => onPress(t)}>
                <Icon of={TAB_ICONS[t]} size={18} />
                <span className="props-rail-name" aria-hidden="true">
                  {RAIL_NAMES[t] ?? TAB_LABELS[t]}
                </span>
              </button>
            </Tooltip>
          ))}
        </div>
      ))}
    </div>
  )
}

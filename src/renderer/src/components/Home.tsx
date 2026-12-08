import { useCallback, useEffect, useRef, useState } from 'react'
import { Bot, ChevronDown, ChevronRight, FileCode, Flag, Folder, FolderOpen, FolderPlus, House, LayoutGrid, Library, List, Monitor, MoreHorizontal, Pin, Plus, Search, SearchX } from 'lucide-react'
import { matchesQuery, nameNote, timeAgo, type FolderNode, type FolderView, type HomeData, type HomeItem, type HomeResult } from '@core/library'
import { sampleDeck } from '@core/sample'
import { keyOf } from '@core/shortcuts'
import { Banner, Button, ContextMenu, Dialog, Icon, IconButton, Segmented, Toast, Toasts, type MenuItem } from '../ui'
import { NameDialog } from './NameDialog'
import { Stage } from './Stage'
import { ThemeContext } from './Theme'

/** The SciStage mark: a rounded square with a curve. */
export function AppMark({ size = 22 }: { size?: number }): React.JSX.Element {
  return (
    <svg className="app-mark" role="img" aria-label="SciStage" width={size} height={size} viewBox="0 0 24 24">
      <rect width="24" height="24" rx="6" fill="currentColor" />
      <path className="mark-line" d="M5 14c3 0 3-7 6-7s3 9 6 9 2-3 3-3" fill="none" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

/** What a dragged card carries, so a sidebar folder knows it is a presentation and not a file from Explorer. */
const CARD_TYPE = 'application/x-scistage-card'
const LAYOUT_KEY = 'scistage.homeLayout'
type Layout = 'grid' | 'list'

interface CardActions {
  open: (item: HomeItem) => void
  menu: (item: HomeItem, x: number, y: number) => void
  remove: (item: HomeItem) => void
  locate: (item: HomeItem) => void
  trash: (item: HomeItem) => void
}

const editedLine = (item: HomeItem, now: Date, withFolder: boolean): string => `Edited ${timeAgo(item.editedAt, now)}${withFolder && item.parent ? ` · ${item.parent}` : ''}`

/** Arrow keys move between the cards of one grid, by where they are on screen. */
function moveFocus(from: HTMLElement, key: string): boolean {
  const cards = [...(from.parentElement?.querySelectorAll<HTMLElement>(':scope > [data-card]') ?? [])]
  const i = cards.indexOf(from)
  if (i < 0) return false
  const top = from.offsetTop
  const perRow = cards.filter((c) => c.offsetTop === top).length || 1
  const to = key === 'ArrowLeft' ? i - 1 : key === 'ArrowRight' ? i + 1 : key === 'ArrowUp' ? i - perRow : key === 'ArrowDown' ? i + perRow : -1
  const target = cards[to]
  if (!target) return false
  target.focus()
  return true
}

function Card({ item, now, withFolder, act }: { item: HomeItem; now: Date; withFolder: boolean; act: CardActions }): React.JSX.Element {
  if (item.missing) {
    return (
      <div className="home-card missing" data-name={item.name}>
        <div className="home-thumb">
          <Icon of={SearchX} size={20} />
          <span>Can’t find this presentation</span>
        </div>
        <div className="home-card-name" title={item.path}>
          {item.name}
        </div>
        <div className="home-card-line">
          <Button onClick={() => act.locate(item)}>Locate…</Button>
          <Button onClick={() => act.remove(item)}>Remove from list</Button>
        </div>
      </div>
    )
  }
  return (
    <div
      className="home-card"
      data-card
      data-name={item.name}
      role="button"
      tabIndex={0}
      aria-label={`Open ${item.name}`}
      title={item.path}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(CARD_TYPE, item.path)
        e.dataTransfer.effectAllowed = 'move'
      }}
      onClick={() => act.open(item)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (e.key === 'Enter' || e.key === ' ') act.open(item)
        else if (e.key === 'Delete') act.trash(item)
        else if (!moveFocus(e.currentTarget, e.key)) return
        e.preventDefault()
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        act.menu(item, e.clientX, e.clientY)
      }}
    >
      <div className="home-thumb">{item.thumb && <img src={item.thumb} alt="" draggable={false} />}</div>
      <div className="home-card-name">
        {item.pinned && <Icon of={Pin} size={12} />}
        <span>{item.name}</span>
      </div>
      <div className="home-card-line">
        <span>{editedLine(item, now, withFolder)}</span>
      </div>
      {item.milestones[0] && (
        <span className="home-flag" title={`Milestone: V${item.milestones[0].n}`}>
          <Icon of={Flag} size={12} />
          {item.milestones[0].name}
        </span>
      )}
      <span className="home-card-more" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <IconButton
          label="More"
          icon={<Icon of={MoreHorizontal} />}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            act.menu(item, r.left, r.bottom + 2)
          }}
        />
      </span>
    </div>
  )
}

function Rows({ items, now, act }: { items: HomeItem[]; now: Date; act: CardActions }): React.JSX.Element {
  return (
    <table className="home-list">
      <thead>
        <tr>
          <th>Name</th>
          <th>Folder</th>
          <th>Edited</th>
          <th>Latest version</th>
          <th>Milestone</th>
          <th aria-label="More" />
        </tr>
      </thead>
      <tbody>
        {items.map((item) => (
          <tr
            key={item.path}
            data-name={item.name}
            className={item.missing ? 'missing' : undefined}
            tabIndex={item.missing ? -1 : 0}
            title={item.path}
            onClick={() => !item.missing && act.open(item)}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return
              if (e.key === 'Enter') act.open(item)
              else if (e.key === 'Delete') act.trash(item)
              else if (e.key === 'ArrowDown') (e.currentTarget.nextElementSibling as HTMLElement | null)?.focus()
              else if (e.key === 'ArrowUp') (e.currentTarget.previousElementSibling as HTMLElement | null)?.focus()
              else return
              e.preventDefault()
            }}
            onContextMenu={(e) => {
              if (item.missing) return
              e.preventDefault()
              act.menu(item, e.clientX, e.clientY)
            }}
          >
            <td className="name">
              {item.pinned && <Icon of={Pin} size={12} />}
              <span>{item.name}</span>
            </td>
            <td>{item.parent || 'Library'}</td>
            <td>{item.missing ? 'Can’t find this presentation' : timeAgo(item.editedAt, now)}</td>
            <td>{item.latest ? `V${item.latest}` : ''}</td>
            <td>{item.milestones[0]?.name ?? ''}</td>
            <td className="more" onClick={(e) => e.stopPropagation()}>
              {item.missing ? (
                <>
                  <Button onClick={() => act.locate(item)}>Locate…</Button>
                  <Button onClick={() => act.remove(item)}>Remove</Button>
                </>
              ) : (
                <IconButton
                  label="More"
                  icon={<Icon of={MoreHorizontal} />}
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect()
                    act.menu(item, r.left, r.bottom + 2)
                  }}
                />
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** One folder of the library in the sidebar, with the folders inside it. A card can be dropped on it. */
function TreeRow(props: { node: FolderNode; depth: number; place: string | null; open: Set<string>; toggle: (path: string) => void; go: (path: string) => void; menu: (node: FolderNode, x: number, y: number) => void; drop: (card: string, folder: string) => void }): React.JSX.Element {
  const { node, depth, place, open } = props
  const [over, setOver] = useState(false)
  const expanded = open.has(node.path)
  return (
    <>
      <div
        className={'home-nav' + (place === node.path ? ' active' : '') + (over ? ' drop' : '')}
        data-folder={node.name}
        role="treeitem"
        aria-expanded={node.children.length > 0 ? expanded : undefined}
        aria-selected={place === node.path}
        tabIndex={0}
        style={{ paddingLeft: 8 + depth * 14 }}
        onClick={() => props.go(node.path)}
        onKeyDown={(e) => e.key === 'Enter' && props.go(node.path)}
        onContextMenu={(e) => {
          e.preventDefault()
          props.menu(node, e.clientX, e.clientY)
        }}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(CARD_TYPE)) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          setOver(false)
          const card = e.dataTransfer.getData(CARD_TYPE)
          if (!card) return
          e.preventDefault()
          e.stopPropagation()
          props.drop(card, node.path)
        }}
      >
        <span
          className="twist"
          onClick={(e) => {
            e.stopPropagation()
            props.toggle(node.path)
          }}
        >
          {node.children.length > 0 && <Icon of={expanded ? ChevronDown : ChevronRight} size={14} />}
        </span>
        <Icon of={Folder} />
        <span className="label">{node.name}</span>
      </div>
      {expanded && node.children.map((c) => <TreeRow key={c.path} {...props} node={c} depth={depth + 1} />)}
    </>
  )
}

const flatten = (nodes: FolderNode[], depth = 0): { node: FolderNode; depth: number }[] => nodes.flatMap((n) => [{ node: n, depth }, ...flatten(n.children, depth + 1)])

type Ask =
  | { kind: 'newFolder'; parent: string | null }
  | { kind: 'renameFolder'; node: { name: string; path: string } }
  | { kind: 'rename'; item: HomeItem }
  | { kind: 'move'; item: HomeItem }

/**
 * The start screen: make a presentation, pick up a recent one, or browse the library folder.
 * `busy` is true while one is being opened, so a second click cannot open two.
 */
export function Home(props: {
  version: string
  busy: boolean
  error: string | null
  onNew: (kind: 'blank' | 'sample', folder: string | null) => void
  onOpen: () => void
  /** Import an HTML deck (spec I2). */
  onImport: () => void
  /** `version`: a version file to look at right away (a milestone). */
  onOpenItem: (path: string, version?: string) => void
  onOpenDropped: (files: File[]) => void
  /** Help > Connect an AI App…, also offered here (spec M1). */
  onConnectAi?: () => void
}): React.JSX.Element {
  const [data, setData] = useState<HomeData | null>(null)
  const [tree, setTree] = useState<FolderNode[]>([])
  /** null is Home (recent and pinned); otherwise the library folder being shown. */
  const [place, setPlace] = useState<string | null>(null)
  const [view, setView] = useState<FolderView | null>(null)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [query, setQuery] = useState('')
  const [layout, setLayout] = useState<Layout>(() => (localStorage.getItem(LAYOUT_KEY) === 'list' ? 'list' : 'grid'))
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [rootOver, setRootOver] = useState(false)
  const placeRef = useRef(place)
  placeRef.current = place

  const refresh = useCallback(() => {
    void window.scistage.homeList().then(setData)
    void window.scistage.homeOp('tree').then(setTree)
    const at = placeRef.current
    if (at !== null)
      void window.scistage.homeOp('folder', at).then((v) => {
        if (placeRef.current !== at) return
        // The folder is gone (renamed, moved or deleted outside SciStage): back to Home.
        if (v) setView(v)
        else setPlace(null)
      })
  }, [])
  useEffect(() => {
    refresh()
    // A presentation that was just closed gets its final name and thumbnail a moment later.
    return window.scistage.onHomeChanged(refresh)
  }, [refresh, place])
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 5000)
    return () => clearTimeout(t)
  }, [toast])

  /** Run a change, show what went wrong if anything, and show the result. */
  const run = (work: Promise<HomeResult>, done?: (r: Extract<HomeResult, { ok: true }>) => void): void => {
    setError(null)
    void work.then((r) => {
      if (r.ok) done?.(r)
      else if ('error' in r) setError(r.error)
      refresh()
    })
  }
  const go = (path: string | null): void => {
    setQuery('')
    setError(null)
    if (path) setOpen((o) => new Set(o).add(path))
    // The place already shown: load it again, keeping what is on screen until the new list is in (audit I1).
    if (path === placeRef.current) return refresh()
    setView(null)
    setPlace(path)
  }
  // File > Home goes to Home from any Home view too (audit I1).
  // eslint-disable-next-line react-hooks/exhaustive-deps -- go uses only setters, refs and the stable refresh
  useEffect(() => window.scistage.onMenuAction((a) => void (a === 'home' && go(null))), [])
  const toggle = (path: string): void =>
    setOpen((o) => {
      const next = new Set(o)
      if (!next.delete(path)) next.add(path)
      return next
    })
  const drop = (card: string, folder: string | null): void => run(window.scistage.homeOp('move', card, folder), () => setToast('Moved.'))

  const act: CardActions = {
    open: (item) => !props.busy && props.onOpenItem(item.path),
    remove: (item) => void window.scistage.homeRemove(item.path).then(refresh),
    locate: (item) => run(window.scistage.homeOp('locate', item.path)),
    trash: (item) => run(window.scistage.homeOp('trash', item.path), () => setToast(`“${item.name}” was moved to the Recycle Bin.`)),
    menu: (item, x, y) =>
      setMenu({
        x,
        y,
        items: [
          { label: 'Open', onClick: () => act.open(item) },
          // Milestones open straight into a read-only preview of that version.
          ...item.milestones.slice(0, 6).map((m) => ({ label: `Open milestone “${m.name}” (V${m.n})`, onClick: () => !props.busy && props.onOpenItem(item.path, m.file) })),
          { label: item.pinned ? 'Unpin' : 'Pin', separatorBefore: item.milestones.length > 0, onClick: () => void window.scistage.homePin(item.path, !item.pinned).then(refresh) },
          { label: 'Rename', separatorBefore: true, onClick: () => setAsk({ kind: 'rename', item }) },
          { label: 'Duplicate', onClick: () => run(window.scistage.homeOp('duplicate', item.path)) },
          { label: 'Move to folder…', onClick: () => setAsk({ kind: 'move', item }) },
          { label: 'Show in Explorer', onClick: () => run(window.scistage.homeOp('show', item.path)) },
          // Only what was opened before is in the recent list. Pinning needs it there too.
          ...(item.openedAt ? [{ label: 'Remove from Recent', separatorBefore: true, onClick: () => act.remove(item) }] : []),
          { label: 'Move to Recycle Bin', danger: true, separatorBefore: !item.openedAt, onClick: () => act.trash(item) }
        ]
      })
  }
  const folderMenu = (node: { name: string; path: string } | null, x: number, y: number): void =>
    setMenu({
      x,
      y,
      items: [
        { label: 'New folder', onClick: () => setAsk({ kind: 'newFolder', parent: node?.path ?? null }) },
        ...(node ? [{ label: 'Rename', onClick: () => setAsk({ kind: 'renameFolder', node }) }] : []),
        { label: 'Show in Explorer', onClick: () => run(window.scistage.homeOp('show', node?.path ?? data?.libraryDir ?? '')) },
        ...(node
          ? [
              {
                label: 'Move to Recycle Bin',
                danger: true,
                separatorBefore: true,
                onClick: () =>
                  run(window.scistage.homeOp('trashFolder', node.path), () => {
                    setToast(`The folder “${node.name}” was moved to the Recycle Bin.`)
                    if (placeRef.current && placeRef.current.startsWith(node.path)) go(null)
                  })
              }
            ]
          : [])
      ]
    })

  const now = new Date()
  const filter = (items: HomeItem[]): HomeItem[] => (query.trim() ? items.filter((i) => matchesQuery(i.name, query)) : items)
  const recent = filter(data?.recent ?? [])
  const pinned = recent.filter((r) => r.pinned && !r.missing)
  const others = recent.filter((r) => !r.pinned || r.missing)
  const inFolder = place !== null
  const folderItems = filter(view?.items ?? [])
  const subfolders = (view?.folders ?? []).filter((f) => !query.trim() || matchesQuery(f.name, query))
  const searching = query.trim() !== ''
  const show = (items: HomeItem[], withFolder: boolean): React.JSX.Element =>
    layout === 'list' ? (
      <Rows items={items} now={now} act={act} />
    ) : (
      <div className="home-grid">
        {items.map((item) => (
          <Card key={item.path} item={item} now={now} withFolder={withFolder} act={act} />
        ))}
      </div>
    )
  const libraryRoot = data?.libraryDir ?? null
  /** Blank and the sample: under the recent ones, or alone in the middle while nothing has been made yet. */
  const startTiles = (
    <div className="home-grid">
      <button type="button" className="home-card home-start" data-start="blank" disabled={props.busy} onClick={() => props.onNew('blank', null)}>
        <div className="home-thumb blank">
          <Plus size={32} strokeWidth={1.5} aria-hidden />
        </div>
        <div className="home-card-name">Blank presentation</div>
        <div className="home-card-line">16:9</div>
      </button>
      <button type="button" className="home-card home-start" data-start="sample" disabled={props.busy} onClick={() => props.onNew('sample', null)}>
        <div className="home-thumb paper">
          <ThemeContext.Provider value={sampleDeck.theme}>
            <Stage deck={sampleDeck} slide={sampleDeck.slides[0]!} number={1} step={null} />
          </ThemeContext.Provider>
        </div>
        <div className="home-card-name">Sample: {sampleDeck.title}</div>
        <div className="home-card-line">Opens as a new copy</div>
      </button>
    </div>
  )

  return (
    <div
      className="home"
      onDragOver={(e) => {
        // A .scistage file from Explorer, dropped anywhere on Home, is opened.
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
      }}
      onDrop={(e) => {
        const files = [...e.dataTransfer.files]
        if (files.length === 0) return
        e.preventDefault()
        props.onOpenDropped(files)
      }}
    >
      <aside className="home-side">
        <div className="home-brand">
          <AppMark />
          <span className="wordmark">SciStage</span>
        </div>
        <nav aria-label="Places" role="tree">
          <div className={'home-nav' + (!inFolder ? ' active' : '')} data-place="home" role="treeitem" aria-selected={!inFolder} tabIndex={0} onClick={() => go(null)} onKeyDown={(e) => e.key === 'Enter' && go(null)}>
            <span className="twist" />
            <Icon of={House} />
            <span className="label">Home</span>
          </div>
          <div
            className={'home-nav' + (inFolder && place === libraryRoot ? ' active' : '') + (rootOver ? ' drop' : '')}
            data-place="library"
            role="treeitem"
            aria-selected={inFolder && place === libraryRoot}
            tabIndex={0}
            onClick={() => libraryRoot && go(libraryRoot)}
            onKeyDown={(e) => e.key === 'Enter' && libraryRoot && go(libraryRoot)}
            onContextMenu={(e) => {
              e.preventDefault()
              folderMenu(null, e.clientX, e.clientY)
            }}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes(CARD_TYPE)) return
              e.preventDefault()
              setRootOver(true)
            }}
            onDragLeave={() => setRootOver(false)}
            onDrop={(e) => {
              setRootOver(false)
              const card = e.dataTransfer.getData(CARD_TYPE)
              if (!card) return
              e.preventDefault()
              e.stopPropagation()
              drop(card, null)
            }}
          >
            <span className="twist" />
            <Icon of={Library} />
            <span className="label">Library</span>
          </div>
          {tree.map((n) => (
            <TreeRow key={n.path} node={n} depth={1} place={place} open={open} toggle={toggle} go={go} menu={folderMenu} drop={drop} />
          ))}
        </nav>
        <span className="spacer" />
        {props.onConnectAi && (
          <button type="button" className="home-nav home-ai" onClick={props.onConnectAi}>
            <span className="twist" />
            <Icon of={Bot} />
            <span className="label">Connect an AI app…</span>
          </button>
        )}
        <div className="home-version">Version {props.version}</div>
      </aside>

      <main className="home-main">
        {(props.error || error) && <Banner tone="danger">{error ?? props.error}</Banner>}
        <div className="home-content">
          <header className="home-header">
            {inFolder && view ? (
              <h1 className="crumbs">
                {view.crumbs.map((c, i) =>
                  i === view.crumbs.length - 1 ? (
                    <span key={c.path}>{c.name}</span>
                  ) : (
                    <span key={c.path}>
                      <button type="button" className="crumb" onClick={() => go(c.path)}>
                        {c.name}
                      </button>
                      <span className="crumb-sep">›</span>
                    </span>
                  )
                )}
              </h1>
            ) : (
              <h1>{inFolder ? '' : 'Home'}</h1>
            )}
            <label className="home-search ui-field">
              <Icon of={Search} size={14} />
              <input type="search" aria-label="Search by name" placeholder="Search" value={query} spellCheck={false} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQuery('')} />
            </label>
            <Segmented
              label="View"
              value={layout}
              onChange={(v) => {
                setLayout(v)
                localStorage.setItem(LAYOUT_KEY, v)
              }}
              options={[
                { value: 'grid', label: <Icon of={LayoutGrid} />, title: 'Grid' },
                { value: 'list', label: <Icon of={List} />, title: 'List' }
              ]}
            />
            {inFolder && <IconButton size={32} label="New folder" icon={<Icon of={FolderPlus} />} onClick={() => setAsk({ kind: 'newFolder', parent: place })} />}
            <Button variant="outline" size={32} icon={<Icon of={FolderOpen} />} tooltip="Open a presentation from anywhere on this computer" shortcut={keyOf('open')} disabled={props.busy} onClick={props.onOpen}>
              Open…
            </Button>
            <Button variant="outline" size={32} icon={<Icon of={FileCode} />} tooltip="Make a SciStage presentation from an HTML slide deck" disabled={props.busy} onClick={props.onImport}>
              Import HTML…
            </Button>
            <Button variant="primary" size={32} icon={<Icon of={Plus} />} tooltip={inFolder ? 'New presentation in this folder' : 'New presentation'} shortcut={keyOf('new')} disabled={props.busy} onClick={() => props.onNew('blank', place)}>
              New presentation
            </Button>
          </header>

          {!inFolder && (
            <>
              {data && data.recent.length === 0 && !searching ? (
                // Nothing made yet: a welcome in the middle of the page, with the two ways to start under it.
                <section className="home-first" aria-label="Start">
                  <span className="home-first-mark">
                    <Icon of={Monitor} size={20} />
                  </span>
                  <h2>Make your first presentation</h2>
                  <p>Start from blank, or open the sample to see what a presentation looks like.</p>
                  {startTiles}
                  <button type="button" className="home-first-import" disabled={props.busy} onClick={props.onImport}>
                    or import an HTML deck…
                  </button>
                </section>
              ) : (
                <>
                  {pinned.length > 0 && (
                    <section aria-label="Pinned">
                      <h2>Pinned</h2>
                      {show(pinned, true)}
                    </section>
                  )}
                  {others.length > 0 && (
                    <section aria-label="Recent">
                      <h2>Recent</h2>
                      {show(others, true)}
                    </section>
                  )}
                  {!searching && (
                    <section aria-label="Start">
                      <h2>Start</h2>
                      {startTiles}
                    </section>
                  )}
                </>
              )}
              {searching && recent.length === 0 && <p className="home-empty">No recent presentation has “{query.trim()}” in its name.</p>}
            </>
          )}

          {inFolder && view && (
            <>
              {subfolders.length > 0 && (
                <section aria-label="Folders">
                  <h2>Folders</h2>
                  <div className="home-folders">
                    {subfolders.map((f) => (
                      <button
                        key={f.path}
                        type="button"
                        className="home-folder"
                        data-folder-tile={f.name}
                        onClick={() => go(f.path)}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          folderMenu(f, e.clientX, e.clientY)
                        }}
                      >
                        <Icon of={Folder} size={18} />
                        <span>{f.name}</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
              {folderItems.length > 0 && (
                <section aria-label="Presentations">
                  <h2>Presentations</h2>
                  {show(folderItems, false)}
                </section>
              )}
              {subfolders.length === 0 && folderItems.length === 0 && <p className="home-empty">{searching ? `Nothing here has “${query.trim()}” in its name.` : 'This folder is empty.'}</p>}
            </>
          )}
        </div>
      </main>

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}

      {ask?.kind === 'newFolder' && (
        <NameDialog
          title="New folder"
          label="Folder name"
          initial="New folder"
          action="Create"
          onClose={() => setAsk(null)}
          onSubmit={(name) => {
            const parent = ask.parent
            setAsk(null)
            run(window.scistage.homeOp('newFolder', parent, name), (r) => {
              if (parent) setOpen((o) => new Set(o).add(parent))
              if (r.path) go(r.path)
            })
          }}
        />
      )}
      {ask?.kind === 'renameFolder' && (
        <NameDialog
          title="Rename folder"
          label="Folder name"
          initial={ask.node.name}
          action="Rename"
          onClose={() => setAsk(null)}
          onSubmit={(name) => {
            const node = ask.node
            setAsk(null)
            run(window.scistage.homeOp('renameFolder', node.path, name), (r) => {
              if (r.path && placeRef.current === node.path) go(r.path)
            })
          }}
        />
      )}
      {ask?.kind === 'rename' && (
        <NameDialog
          title="Rename presentation"
          label="Presentation name"
          initial={ask.item.name}
          action="Rename"
          onClose={() => setAsk(null)}
          onSubmit={(name) => {
            const item = ask.item
            setAsk(null)
            run(window.scistage.homeOp('rename', item.path, name), (r) => {
              // A name changed on its way to disk is said (audit I2).
              const note = r.path ? nameNote(name, r.path.split(/[\\/]/).pop()!.replace(/\.scistage$/i, '')) : null
              if (note) setToast(note.text)
            })
          }}
        />
      )}
      {ask?.kind === 'move' && (
        <Dialog title={`Move “${ask.item.name}” to`} onClose={() => setAsk(null)} actions={<Button onClick={() => setAsk(null)}>Cancel</Button>}>
          <div className="home-move" role="listbox" aria-label="Folders">
            {[{ node: { name: 'Library', path: '', children: [] } as FolderNode, depth: 0 }, ...flatten(tree, 1)].map(({ node, depth }) => (
              <button
                key={node.path}
                type="button"
                role="option"
                aria-selected={false}
                style={{ paddingLeft: 8 + depth * 16 }}
                onClick={() => {
                  const item = ask.item
                  setAsk(null)
                  drop(item.path, node.path || null)
                }}
              >
                <Icon of={node.path ? Folder : Library} />
                {node.name}
              </button>
            ))}
          </div>
        </Dialog>
      )}

      {toast && (
        <Toasts>
          <Toast>{toast}</Toast>
        </Toasts>
      )}
    </div>
  )
}

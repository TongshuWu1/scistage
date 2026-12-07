import { useCallback, useEffect, useState } from 'react'
import { FolderOpen, House, MoreHorizontal, Pin, Plus, SearchX } from 'lucide-react'
import { timeAgo, type HomeData, type HomeItem } from '@core/library'
import { sampleDeck } from '@core/sample'
import { Banner, Button, ContextMenu, Icon, IconButton, type MenuItem } from '../ui'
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

function Card({ item, now, onOpen, onMenu, onRemove }: { item: HomeItem; now: Date; onOpen: () => void; onMenu: (x: number, y: number) => void; onRemove: () => void }): React.JSX.Element {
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
          <Button onClick={onRemove}>Remove from list</Button>
        </div>
      </div>
    )
  }
  return (
    <div
      className="home-card"
      data-name={item.name}
      role="button"
      tabIndex={0}
      aria-label={`Open ${item.name}`}
      title={item.path}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen()
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        onMenu(e.clientX, e.clientY)
      }}
    >
      <div className="home-thumb">{item.thumb && <img src={item.thumb} alt="" draggable={false} />}</div>
      <div className="home-card-name">
        {item.pinned && <Icon of={Pin} size={12} />}
        <span>{item.name}</span>
      </div>
      <div className="home-card-line">
        <span>
          Edited {timeAgo(item.editedAt, now)}
          {item.parent ? ` · ${item.parent}` : ''}
        </span>
      </div>
      <span className="home-card-more" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <IconButton
          label="More"
          icon={<Icon of={MoreHorizontal} />}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            onMenu(r.left, r.bottom + 2)
          }}
        />
      </span>
    </div>
  )
}

/**
 * The start screen: make a presentation, or pick up a recent one.
 * `busy` is true while one is being opened, so a second click cannot open two.
 */
export function Home(props: { version: string; busy: boolean; error: string | null; onNew: (kind: 'blank' | 'sample') => void; onOpen: () => void; onOpenItem: (path: string) => void }): React.JSX.Element {
  const [data, setData] = useState<HomeData | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; item: HomeItem } | null>(null)
  const refresh = useCallback(() => void window.scistage.homeList().then(setData), [])
  useEffect(() => {
    refresh()
    // A presentation that was just closed gets its final name and thumbnail a moment later.
    return window.scistage.onHomeChanged(refresh)
  }, [refresh])

  const now = new Date()
  const recent = data?.recent ?? []
  const pinned = recent.filter((r) => r.pinned && !r.missing)
  const others = recent.filter((r) => !r.pinned || r.missing)
  const remove = (item: HomeItem): void => void window.scistage.homeRemove(item.path).then(refresh)
  const menuItems = (item: HomeItem): MenuItem[] => [
    { label: 'Open', onClick: () => props.onOpenItem(item.path) },
    { label: item.pinned ? 'Unpin' : 'Pin', onClick: () => void window.scistage.homePin(item.path, !item.pinned).then(refresh) },
    { label: 'Remove from Recent', separatorBefore: true, onClick: () => remove(item) }
  ]
  const grid = (items: HomeItem[]): React.JSX.Element => (
    <div className="home-grid">
      {items.map((item) => (
        <Card key={item.path} item={item} now={now} onOpen={() => !props.busy && props.onOpenItem(item.path)} onMenu={(x, y) => setMenu({ x, y, item })} onRemove={() => remove(item)} />
      ))}
    </div>
  )

  return (
    <div className="home">
      <aside className="home-side">
        <div className="home-brand">
          <AppMark />
          <span className="wordmark">SciStage</span>
        </div>
        <nav aria-label="Places">
          <div className="home-nav active" aria-current="page">
            <Icon of={House} />
            Home
          </div>
        </nav>
        <span className="spacer" />
        <div className="home-version">Version {props.version}</div>
      </aside>

      <main className="home-main">
        {props.error && <Banner tone="danger">{props.error}</Banner>}
        <div className="home-content">
          <header className="home-header">
            <h1>Home</h1>
            <Button variant="outline" size={32} icon={<Icon of={FolderOpen} />} tooltip="Open a presentation from anywhere on this computer" shortcut="Ctrl+O" disabled={props.busy} onClick={props.onOpen}>
              Open…
            </Button>
            <Button variant="primary" size={32} icon={<Icon of={Plus} />} tooltip="New presentation" shortcut="Ctrl+N" disabled={props.busy} onClick={() => props.onNew('blank')}>
              New presentation
            </Button>
          </header>

          {data && recent.length === 0 && <p className="home-welcome">Make your first presentation.</p>}

          <section aria-label="Start">
            <div className="home-grid">
              <button type="button" className="home-card home-start" data-start="blank" disabled={props.busy} onClick={() => props.onNew('blank')}>
                <div className="home-thumb paper">
                  <Icon of={Plus} size={28} />
                </div>
                <div className="home-card-name">Blank presentation</div>
                <div className="home-card-line">16:9</div>
              </button>
              <button type="button" className="home-card home-start" data-start="sample" disabled={props.busy} onClick={() => props.onNew('sample')}>
                <div className="home-thumb paper">
                  <ThemeContext.Provider value={sampleDeck.theme}>
                    <Stage deck={sampleDeck} slide={sampleDeck.slides[0]!} number={1} step={null} />
                  </ThemeContext.Provider>
                </div>
                <div className="home-card-name">Sample: {sampleDeck.title}</div>
                <div className="home-card-line">Opens as a new copy</div>
              </button>
            </div>
          </section>

          {pinned.length > 0 && (
            <section aria-label="Pinned">
              <h2>Pinned</h2>
              {grid(pinned)}
            </section>
          )}
          {others.length > 0 && (
            <section aria-label="Recent">
              <h2>Recent</h2>
              {grid(others)}
            </section>
          )}
        </div>
      </main>

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.item)} onClose={() => setMenu(null)} />}
    </div>
  )
}

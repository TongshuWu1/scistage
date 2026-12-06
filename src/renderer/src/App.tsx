import { useCallback, useEffect, useRef, useState } from 'react'
import { serializeDeck, type Deck } from '@core/schema'
import { blankDeck, sampleDeck } from '@core/sample'
import { next, prev, maxStep, type Position } from '@core/steps'
import { addComponent, addSlide, removeComponent, removeSlide, updateComponent } from '@core/edit'
import type { MenuAction, UpdateStatus } from './env'
import { Stage } from './components/Stage'
import { Inspector } from './components/Inspector'
import { UpdateBanner } from './components/UpdateBanner'
import { IconEquation, IconNew, IconOpen, IconPlay, IconSave, IconSlide, IconText, IconTrash } from './components/Icons'

type Status = { kind: 'info' | 'error'; text: string } | null

export function App(): React.JSX.Element {
  const [deck, setDeck] = useState<Deck>(sampleDeck)
  const [slideIndex, setSlideIndex] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [presenting, setPresenting] = useState<Position | null>(null)
  const [folder, setFolder] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [status, setStatus] = useState<Status>(null)
  const [version, setVersion] = useState('')
  const [update, setUpdate] = useState<UpdateStatus>({ state: 'idle' })

  const index = Math.min(slideIndex, deck.slides.length - 1)
  const slide = deck.slides[index]!
  const selected = slide.components.find((c) => c.id === selectedId) ?? null

  const edit = useCallback((d: Deck): void => {
    setDeck(d)
    setDirty(true)
  }, [])

  // App version and update reminders from the main process.
  useEffect(() => {
    void window.scistage.getVersion().then(setVersion)
    return window.scistage.onUpdateStatus((s) => {
      setUpdate(s)
      if (s.state === 'checking') setStatus({ kind: 'info', text: 'Checking for updates…' })
      else if (s.state === 'none') setStatus({ kind: 'info', text: 'SciStage is up to date.' })
    })
  }, [])

  // Keep the window title and the close-confirmation in sync.
  useEffect(() => {
    window.scistage.setState({ dirty, title: deck.title })
  }, [dirty, deck.title])

  const save = useCallback(
    async (asNew: boolean) => {
      const json = serializeDeck(deck)
      const r = asNew ? await window.scistage.saveProjectAs(json) : await window.scistage.saveProject(json)
      if (r.ok) {
        setFolder(r.folder)
        setDirty(false)
        setStatus({ kind: 'info', text: `Saved to ${r.folder}` })
      } else if ('error' in r) {
        setStatus({ kind: 'error', text: r.error })
      }
    },
    [deck]
  )

  const load = (d: Deck, f: string | null, message: string): void => {
    setDeck(d)
    setFolder(f)
    setSlideIndex(0)
    setSelectedId(null)
    setDirty(false)
    setStatus({ kind: 'info', text: message })
  }

  const open = useCallback(async (): Promise<void> => {
    if (dirty && !confirm('Discard unsaved changes?')) return
    const r = await window.scistage.openProject()
    if (r.ok) load(r.deck, r.folder, `Opened ${r.folder}`)
    else if ('error' in r) setStatus({ kind: 'error', text: r.error })
  }, [dirty])

  const newProject = useCallback(async (): Promise<void> => {
    if (dirty && !confirm('Discard unsaved changes?')) return
    await window.scistage.newProject()
    load(blankDeck(), null, 'New project')
  }, [dirty])

  const insert = useCallback(
    (type: 'text' | 'latex') => {
      const r = addComponent(deck, slide.id, type)
      edit(r.deck)
      setSelectedId(r.id)
    },
    [deck, slide.id, edit]
  )

  const insertSlide = useCallback(() => {
    const r = addSlide(deck, index)
    edit(r.deck)
    setSlideIndex(r.index)
    setSelectedId(null)
  }, [deck, index, edit])

  const startPresenting = useCallback(() => {
    setPresenting({ slide: index, step: 0 })
    void document.documentElement.requestFullscreen?.().catch(() => undefined)
  }, [index])

  const stopPresenting = useCallback(() => {
    setPresenting(null)
    if (document.fullscreenElement) void document.exitFullscreen()
  }, [])

  // Menu bar actions. A ref keeps the listener stable while always calling the latest handlers.
  const actions = useRef<Record<MenuAction, () => void>>(null!)
  actions.current = {
    new: () => void newProject(),
    open: () => void open(),
    save: () => void save(false),
    saveAs: () => void save(true),
    present: startPresenting,
    addText: () => insert('text'),
    addEquation: () => insert('latex'),
    addSlide: insertSlide
  }
  const presentingRef = useRef(false)
  presentingRef.current = presenting !== null
  useEffect(
    () =>
      window.scistage.onMenuAction((a) => {
        if (!presentingRef.current) actions.current[a]?.()
      }),
    []
  )

  // Keyboard: presenter navigation, plus Ctrl+S and F5 while editing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (presenting) {
        if (['ArrowRight', 'PageDown', ' ', 'Enter'].includes(e.key)) setPresenting(next(deck, presenting))
        else if (['ArrowLeft', 'PageUp', 'Backspace'].includes(e.key)) setPresenting(prev(deck, presenting))
        else if (e.key === 'Escape') stopPresenting()
        e.preventDefault()
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void save(e.shiftKey)
      } else if (e.key === 'F5') {
        e.preventDefault()
        startPresenting()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [presenting, deck, save, startPresenting, stopPresenting])

  // Leaving fullscreen by other means also ends the presentation.
  useEffect(() => {
    const onFs = (): void => {
      if (!document.fullscreenElement) setPresenting(null)
    }
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  if (presenting) {
    const s = deck.slides[presenting.slide]!
    return (
      <div className="presenter" onClick={() => setPresenting(next(deck, presenting))}>
        <Stage deck={deck} slide={s} step={presenting.step} />
        <div className="presenter-hud">
          {presenting.slide + 1}/{deck.slides.length} · click {presenting.step}/{maxStep(s)} · Esc to exit
        </div>
      </div>
    )
  }

  return (
    <div className="app">
      <header className="toolbar">
        <div className="group">
          <button title="New project (Ctrl+N)" onClick={() => void newProject()}>
            <IconNew />
            New
          </button>
          <button title="Open project (Ctrl+O)" onClick={() => void open()}>
            <IconOpen />
            Open
          </button>
          <button title="Save (Ctrl+S)" onClick={() => void save(false)}>
            <IconSave />
            Save
          </button>
        </div>
        <div className="group">
          <button title="Add a text box" onClick={() => insert('text')}>
            <IconText />
            Text
          </button>
          <button title="Add a LaTeX equation" onClick={() => insert('latex')}>
            <IconEquation />
            Equation
          </button>
          <button title="Add a slide (Ctrl+M)" onClick={insertSlide}>
            <IconSlide />
            Slide
          </button>
        </div>
        <input
          className="deck-title"
          aria-label="Presentation title"
          value={deck.title}
          onChange={(e) => edit({ ...deck, title: e.target.value })}
        />
        <button className="primary present" title="Present from this slide (F5)" onClick={startPresenting}>
          <IconPlay />
          Present
        </button>
      </header>

      <UpdateBanner status={update} onDismiss={() => setUpdate({ state: 'idle' })} />

      <div className="workspace">
        <aside className="slides">
          <div className="pane-title">Slides</div>
          {deck.slides.map((s, i) => (
            <div
              key={s.id}
              className={'thumb' + (i === index ? ' active' : '')}
              onClick={() => {
                setSlideIndex(i)
                setSelectedId(null)
              }}
            >
              <span className="num">{i + 1}</span>
              <div className="thumb-frame">
                <Stage deck={deck} slide={s} step={null} />
              </div>
            </div>
          ))}
          <button className="add-slide" onClick={insertSlide}>
            + New slide
          </button>
          {deck.slides.length > 1 && (
            <button
              className="ghost danger"
              onClick={() => {
                edit(removeSlide(deck, index))
                setSlideIndex(Math.max(0, index - 1))
                setSelectedId(null)
              }}
            >
              <IconTrash />
              Delete slide
            </button>
          )}
        </aside>

        <main className="canvas">
          <Stage deck={deck} slide={slide} step={null} selectedId={selectedId} onSelect={setSelectedId} />
        </main>

        <aside className="panel">
          <div className="pane-title">Properties</div>
          {selected ? (
            <Inspector
              comp={selected}
              onChange={(c) => edit(updateComponent(deck, slide.id, c))}
              onDelete={() => {
                edit(removeComponent(deck, slide.id, selected.id))
                setSelectedId(null)
              }}
            />
          ) : (
            <div className="empty">
              <p>Select an object on the slide to edit it.</p>
              <p>Use <strong>Text</strong> or <strong>Equation</strong> in the toolbar to add one.</p>
            </div>
          )}
        </aside>
      </div>

      <footer className="status">
        <span className={status?.kind ?? ''}>{status?.text ?? 'Ready'}</span>
        <span className="spacer" />
        <span title={folder ?? undefined}>{folder ? folder : 'Not saved yet'}</span>
        <span>
          Slide {index + 1} of {deck.slides.length}
        </span>
        <span>v{version}</span>
      </footer>
    </div>
  )
}

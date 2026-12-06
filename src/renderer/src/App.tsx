import { useCallback, useEffect, useState } from 'react'
import { serializeDeck, type Deck } from '@core/schema'
import { sampleDeck } from '@core/sample'
import { next, prev, maxStep, type Position } from '@core/steps'
import { addComponent, addSlide, removeComponent, removeSlide, updateComponent } from '@core/edit'
import { Stage } from './components/Stage'
import { Inspector } from './components/Inspector'

type Status = { kind: 'info' | 'error'; text: string } | null

export function App(): React.JSX.Element {
  const [deck, setDeck] = useState<Deck>(sampleDeck)
  const [slideIndex, setSlideIndex] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [presenting, setPresenting] = useState<Position | null>(null)
  const [folder, setFolder] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [status, setStatus] = useState<Status>(null)

  const slide = deck.slides[Math.min(slideIndex, deck.slides.length - 1)]!
  const selected = slide.components.find((c) => c.id === selectedId) ?? null

  const edit = (d: Deck): void => {
    setDeck(d)
    setDirty(true)
  }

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

  const open = async (): Promise<void> => {
    if (dirty && !confirm('Discard unsaved changes?')) return
    const r = await window.scistage.openProject()
    if (r.ok) {
      setDeck(r.deck)
      setFolder(r.folder)
      setSlideIndex(0)
      setSelectedId(null)
      setDirty(false)
      setStatus({ kind: 'info', text: `Opened ${r.folder}` })
    } else if ('error' in r) {
      setStatus({ kind: 'error', text: r.error })
    }
  }

  const startPresenting = useCallback(() => {
    setPresenting({ slide: slideIndex, step: 0 })
    void document.documentElement.requestFullscreen?.().catch(() => undefined)
  }, [slideIndex])

  const stopPresenting = useCallback(() => {
    setPresenting(null)
    if (document.fullscreenElement) void document.exitFullscreen()
  }, [])

  // Keyboard: presenter navigation, plus Ctrl+S and F5 while editing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (presenting) {
        if (['ArrowRight', 'PageDown', ' ', 'Enter'].includes(e.key)) setPresenting(next(deck, presenting))
        else if (['ArrowLeft', 'PageUp', 'Backspace'].includes(e.key)) setPresenting(prev(deck, presenting))
        else if (e.key === 'Escape') stopPresenting()
        else return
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

  // Leaving fullscreen with the browser's own Esc handling also ends the presentation.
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
        <strong className="brand">SciStage</strong>
        <button onClick={() => void open()}>Open…</button>
        <button onClick={() => void save(false)}>Save</button>
        <button onClick={() => void save(true)}>Save as…</button>
        <span className="sep" />
        <button onClick={() => edit(addComponent(deck, slide.id, 'text').deck)}>+ Text</button>
        <button
          onClick={() => {
            const r = addComponent(deck, slide.id, 'latex')
            edit(r.deck)
            setSelectedId(r.id)
          }}
        >
          + Equation
        </button>
        <span className="sep" />
        <button className="primary" onClick={startPresenting}>
          Present (F5)
        </button>
        <span className="title">
          {deck.title}
          {dirty ? ' •' : ''} {folder ? <span className="muted">— {folder}</span> : null}
        </span>
      </header>

      <aside className="slides">
        {deck.slides.map((s, i) => (
          <div
            key={s.id}
            className={'thumb' + (i === slideIndex ? ' active' : '')}
            onClick={() => {
              setSlideIndex(i)
              setSelectedId(null)
            }}
          >
            <span className="num">{i + 1}</span>
            <Stage deck={deck} slide={s} step={null} />
          </div>
        ))}
        <button
          onClick={() => {
            const r = addSlide(deck, slideIndex)
            edit(r.deck)
            setSlideIndex(r.index)
          }}
        >
          + New slide
        </button>
        {deck.slides.length > 1 && (
          <button
            className="danger"
            onClick={() => {
              edit(removeSlide(deck, slideIndex))
              setSlideIndex(Math.max(0, slideIndex - 1))
            }}
          >
            Delete slide
          </button>
        )}
      </aside>

      <main className="canvas">
        <Stage deck={deck} slide={slide} step={null} selectedId={selectedId} onSelect={setSelectedId} />
      </main>

      <aside className="panel">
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
          <p className="muted">Select an object on the slide to edit it.</p>
        )}
      </aside>

      <footer className={'status ' + (status?.kind ?? '')}>{status?.text ?? 'Ready'}</footer>
    </div>
  )
}

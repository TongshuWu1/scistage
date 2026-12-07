import { StrictMode, useEffect, useReducer, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../renderer/src/theme/deck.css'
import '../renderer/src/stage.css'
import './player.css'
import { parseDeck, type Deck } from '@core/schema'
import { applyIntent, type Intent, type PresentState } from '@core/present'
import { AudienceView, usePresentKeys } from '../renderer/src/components/Present'
import { AssetUrlContext } from '../renderer/src/components/Theme'

/**
 * The player inside an exported presentation. Everything it needs is in the same file:
 * the deck as JSON, and pictures and video as base64 text. It never loads anything
 * from the network, and it contains no editor.
 */

/** Pictures and video embedded in the page, turned into addresses the page can show. */
function embeddedAssets(): (src: string) => string {
  const urls = new Map<string, string>()
  for (const el of document.querySelectorAll<HTMLScriptElement>('script[data-asset]')) {
    const name = el.dataset['asset']
    if (!name) continue
    urls.set(name, toBlobUrl(el.textContent ?? '', el.dataset['mime'] ?? 'application/octet-stream'))
    // The text copy is no longer needed once the binary copy exists.
    el.textContent = ''
  }
  // Not embedded = next to this file, as in "export as folder".
  return (src) => urls.get(src) ?? src
}

/** Decode base64 in pieces, so a large video does not need one giant intermediate string. */
function toBlobUrl(base64: string, mime: string): string {
  const text = base64.trim()
  const PIECE = 4 * 256 * 1024
  const parts: Uint8Array<ArrayBuffer>[] = []
  for (let i = 0; i < text.length; i += PIECE) {
    const bin = atob(text.slice(i, i + PIECE))
    const bytes = new Uint8Array(bin.length)
    for (let j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j)
    parts.push(bytes)
  }
  return URL.createObjectURL(new Blob(parts, { type: mime }))
}

/** "#7" = slide 7, "#slide-id" = the slide with that id. */
function slideFromHash(deck: Deck): number | null {
  const h = decodeURIComponent(location.hash.slice(1))
  if (h === '') return null
  if (/^\d+$/.test(h)) return Math.max(0, Math.min(deck.slides.length - 1, Number(h) - 1))
  const i = deck.slides.findIndex((s) => s.id === h)
  return i >= 0 ? i : null
}

function Player({ deck }: { deck: Deck }): React.JSX.Element {
  const [state, dispatch] = useReducer(
    (s: PresentState, intent: Intent) => applyIntent(deck, s, intent),
    null,
    (): PresentState => ({ slide: slideFromHash(deck) ?? 0, step: 0, black: null })
  )
  const [notes, setNotes] = useState(false)
  const send = (intent: Intent): void => {
    // There is nothing to exit to; Esc only leaves full screen.
    if (intent.type === 'exit') {
      if (document.fullscreenElement) void document.exitFullscreen()
      return
    }
    dispatch(intent)
  }
  const digits = usePresentKeys(true, send)

  // F = full screen, N = speaker notes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const k = e.key.toLowerCase()
      if (k === 'f') {
        if (document.fullscreenElement) void document.exitFullscreen()
        else void document.documentElement.requestFullscreen?.().catch(() => undefined)
      } else if (k === 'n') setNotes((v) => !v)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // The address follows the slide, so a link to "#7" opens slide 7, and Back/Forward work.
  useEffect(() => {
    const want = `#${state.slide + 1}`
    if (location.hash !== want) history.replaceState(null, '', want)
  }, [state.slide])
  useEffect(() => {
    const onHash = (): void => {
      const to = slideFromHash(deck)
      if (to !== null) dispatch({ type: 'goto', slide: to })
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [deck])

  const slide = deck.slides[state.slide]!
  return (
    <div className="player">
      <AudienceView deck={deck} state={state} send={send} digits={digits} hint="F full screen · N notes" />
      {notes && (
        <div className="player-notes" data-notes>
          <span className="label">Notes</span>
          {slide.notes.trim() ? slide.notes : <span className="empty">No notes for this slide.</span>}
        </div>
      )}
    </div>
  )
}

function start(): void {
  const root = createRoot(document.getElementById('root')!)
  const parsed = parseDeck(document.getElementById('deck')?.textContent ?? '')
  if (!parsed.ok) {
    root.render(<div className="player-error">This presentation could not be opened.{'\n\n' + parsed.error}</div>)
    return
  }
  document.title = parsed.deck.title
  const urlOf = embeddedAssets()
  root.render(
    <StrictMode>
      <AssetUrlContext.Provider value={urlOf}>
        <Player deck={parsed.deck} />
      </AssetUrlContext.Provider>
    </StrictMode>
  )
}

start()

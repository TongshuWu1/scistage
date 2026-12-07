import { useEffect, useRef, useState } from 'react'
import { parseDeck, type Deck } from '@core/schema'
import { maxStep, next } from '@core/steps'
import { presentKey, type Intent, type PresentState } from '@core/present'
import type { PresentBroadcast } from '../env'
import { clickables } from '@core/triggers'
import { Stage } from './Stage'
import { Controls, useMouseActivity, type PlayerButtons } from './Controls'

type Send = (intent: Intent) => void

/** Slide show keys, the same in every window. Returns the digits typed so far for "number, then Enter". */
export function usePresentKeys(active: boolean, send: Send): string {
  const [digits, setDigits] = useState('')
  const buffer = useRef('')
  const sendRef = useRef(send)
  sendRef.current = send
  useEffect(() => {
    if (!active) return
    buffer.current = ''
    setDigits('')
    const onKey = (e: KeyboardEvent): void => {
      // Enter or Space on a focused control presses that control, as everywhere else.
      // composedPath also looks inside a custom skin's shadow root.
      const path = e.composedPath().filter((n): n is Element => n instanceof Element)
      if ((e.key === 'Enter' || e.key === ' ') && !buffer.current && path.some((n) => n.localName === 'button' || n.hasAttribute('data-action')) && path.some((n) => n.hasAttribute('data-controls'))) return
      // Enter or Space on an object with a click trigger plays it (spec A3), and does not move the show on.
      if ((e.key === 'Enter' || e.key === ' ') && !buffer.current && path.some((n) => n.hasAttribute('data-trigger') || n.hasAttribute('data-ss-trigger'))) return
      const r = presentKey(e, buffer.current)
      if (!r.handled) return
      e.preventDefault()
      e.stopPropagation()
      buffer.current = r.digits
      setDigits(r.digits)
      if (r.intent) sendRef.current(r.intent)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [active])
  return digits
}

/**
 * The slides as the audience sees them: one slide filling the window, and the deck's controls over it.
 * Click = forward, right-click = back. `player` brings the buttons only the exported file has.
 */
export function AudienceView({ deck, state, send, digits, player, countTitle = 'Esc ends the show', children }: { deck: Deck; state: PresentState; send: Send; digits: string; player?: PlayerButtons; countTitle?: string; children?: React.ReactNode }): React.JSX.Element {
  const slide = deck.slides[state.slide] ?? deck.slides[0]!
  const { active, hold } = useMouseActivity()
  // Animations play only when the show moves forward by one click on the same slide. Going back, jumping and a new slide show the result at once.
  const last = useRef<{ slide: number; step: number; from: number | null }>({ slide: state.slide, step: state.step, from: null })
  if (last.current.slide !== state.slide || last.current.step !== state.step) {
    last.current = { slide: state.slide, step: state.step, from: last.current.slide === state.slide && state.step === last.current.step + 1 ? last.current.step : null }
  }
  return (
    <div
      className={'presenter audience' + (active ? ' pointer-on' : '')}
      data-slide={state.slide + 1}
      data-step={state.step}
      onClick={(e) => {
        // A click on a link follows it: "#slide-id" jumps to that slide, web links open in the browser.
        const link = e.target instanceof Element ? e.target.closest('a[data-href]') : null
        const href = link?.getAttribute('data-href')
        if (href?.startsWith('#')) {
          e.preventDefault()
          const to = deck.slides.findIndex((x) => x.id === href.slice(1))
          if (to >= 0) send({ type: 'goto', slide: to })
          return
        }
        if (href) return
        send({ type: 'next' })
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        send({ type: 'prev' })
      }}
    >
      <Stage deck={deck} slide={slide} number={state.slide + 1} step={state.step} fromStep={last.current.from} triggers />
      {/* Things of the player's own, such as the notes panel: under the controls, above the slide. */}
      {children}
      <Controls deck={deck} state={state} send={send} active={active} hold={hold} player={player} countTitle={countTitle} />
      {digits && (
        <div className="sc-goto" data-theme="dark" role="status">
          Go to slide {digits} · Enter
        </div>
      )}
      {state.black && <div className="blank-screen" data-blank={state.black} />}
    </div>
  )
}

const two = (n: number): string => String(n).padStart(2, '0')
const clock = (d: Date): string => `${d.getHours()}:${two(d.getMinutes())}`
function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  return `${h > 0 ? `${h}:` : ''}${h > 0 ? two(Math.floor(s / 60) % 60) : Math.floor(s / 60)}:${two(s % 60)}`
}

/** What the speaker looks at: this slide, what comes next, the notes, a timer and the clock. */
export function PresenterView({ deck, state, send, digits }: { deck: Deck; state: PresentState; send: Send; digits: string }): React.JSX.Element {
  const [now, setNow] = useState(() => Date.now())
  const [startedAt, setStartedAt] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [])
  const slide = deck.slides[state.slide] ?? deck.slides[0]!
  const after = next(deck, state)
  const atEnd = after.slide === state.slide && after.step === state.step
  const nextSlide = deck.slides[after.slide]!
  const steps = maxStep(slide)
  /** What the speaker can click on the audience's slide now (spec A3). */
  const clickable = clickables(slide, state.step)
  return (
    <div className="presenter-view">
      <div className="pv-main">
        <div className="pv-current" title="Click for the next step" onClick={() => send({ type: 'next' })}>
          <div className="pv-label">
            Now{steps > 0 ? ` · click ${state.step} of ${steps}` : ''}
            {state.black ? ` · the audience sees a ${state.black} screen` : ''}
          </div>
          <div className="pv-stage">
            <Stage deck={deck} slide={slide} number={state.slide + 1} step={state.step} stillVideos handBadges />
          </div>
        </div>
        <div className="pv-side">
          <div className="pv-next">
            <div className="pv-label">{atEnd ? 'Next' : after.slide === state.slide ? 'Next click' : 'Next slide'}</div>
            <div className="pv-stage">{atEnd ? <div className="pv-end">End of the presentation</div> : <Stage deck={deck} slide={nextSlide} number={after.slide + 1} step={after.step} stillVideos asInShow />}</div>
          </div>
          <div className="pv-notes">
            <div className="pv-label">Notes</div>
            {clickable.length > 0 && (
              <div className="pv-clickable">
                <span className="pv-clickable-label">Clickable:</span> {clickable.map((c) => `${c.name} (${c.verb})`).join(', ')}
              </div>
            )}
            <div className="pv-notes-text">{slide.notes.trim() ? slide.notes : <span className="pv-empty">No notes for this slide.</span>}</div>
          </div>
        </div>
      </div>
      <div className="pv-bar">
        <span className="pv-timer" title="Time since the slide show started">
          {elapsed(now - startedAt)}
        </span>
        <button type="button" onClick={() => setStartedAt(Date.now())}>
          Reset timer
        </button>
        <span className="pv-count">{digits ? `Go to slide ${digits}, then Enter` : `${state.slide + 1} / ${deck.slides.length}`}</span>
        <span className="spacer" />
        <button type="button" title="Previous (Left arrow)" onClick={() => send({ type: 'prev' })}>
          ◀ Previous
        </button>
        <button type="button" title="Next (Right arrow or Space)" onClick={() => send({ type: 'next' })}>
          Next ▶
        </button>
        <button type="button" className={state.black === 'black' ? 'on' : ''} title="Black screen for the audience (B)" onClick={() => send({ type: 'black', value: 'black' })}>
          Black screen
        </button>
        <button type="button" title="End the slide show (Esc)" onClick={() => send({ type: 'exit' })}>
          End show
        </button>
        <span className="spacer" />
        <span className="pv-clock">{clock(new Date(now))}</span>
      </div>
    </div>
  )
}

/**
 * The page of an extra slide show window: the audience window on a second screen, or the
 * presenter window opened with Alt+P. It gets the deck once and then follows the position.
 */
export function PresentWindow(): React.JSX.Element {
  const [deck, setDeck] = useState<Deck | null>(null)
  const [live, setLive] = useState<PresentBroadcast | null>(null)
  const send: Send = (intent) => window.scistage.presentIntent(intent)
  const digits = usePresentKeys(true, send)
  useEffect(() => {
    const off = window.scistage.onPresentState((s) => setLive(s))
    void window.scistage.presentInfo().then((info) => {
      if (!info) return
      const parsed = parseDeck(info.deckJson)
      if (!parsed.ok) return
      setDeck(parsed.deck)
      setLive((cur) => cur ?? { state: info.state, role: info.role, presenterWindow: false })
    })
    return off
  }, [])
  if (!deck || !live) return <div className="presenter audience" />
  return live.role === 'audience' ? <AudienceView deck={deck} state={live.state} send={send} digits={digits} /> : <PresenterView deck={deck} state={live.state} send={send} digits={digits} />
}

import { useEffect, useRef, useState } from 'react'
import { Braces } from 'lucide-react'
import { parseDeck, type Deck } from '@core/schema'
import { maxStep, next } from '@core/steps'
import { presentKey, type Intent, type PresentState } from '@core/present'
import type { CodeProblem, RuntimeMessage } from '@core/deckRuntime'
import type { PresentBroadcast } from '../env'
import { clickables } from '@core/triggers'
import { SHORTCUTS } from '@core/shortcuts'
import { Stage } from './Stage'
import { Controls, useMouseActivity, type PlayerButtons } from './Controls'

type Send = (intent: Intent) => void

/** Slide show keys, the same in every window. Returns the digits typed so far for "number, then Enter". */
export function usePresentKeys(active: boolean, send: Send, app = true): string {
  const [digits, setDigits] = useState('')
  const buffer = useRef('')
  const sendRef = useRef(send)
  sendRef.current = send
  useEffect(() => {
    if (!active) return
    buffer.current = ''
    setDigits('')
    // Was the focused element reached with the keyboard (Tab), or by a click? (Chromium gives a clicked button
    // :focus-visible as soon as a key is pressed on it, so that cannot tell.)
    let keys = false
    let byKeys = false
    // Leaving the window counts as a click too: the focus that comes back on return is neither Tab nor a key.
    const onPointer = (): void => {
      keys = false
    }
    const onFocus = (): void => {
      byKeys = keys
    }
    const onKey = (e: KeyboardEvent): void => {
      keys = true
      // Enter or Space on a focused control presses that control, as everywhere else: the show's own controls,
      // and any button reached with the keyboard (the presenter view's bar). A button clicked with the mouse keeps
      // the focus, but Space after that click still moves the show on.
      // composedPath also looks inside a custom skin's shadow root.
      const path = e.composedPath().filter((n): n is Element => n instanceof Element)
      // The presenter's key list has its own keys (Esc or ? closes it).
      if (path.some((n) => n.hasAttribute('data-show-keys'))) return
      const button = path.find((n) => n.localName === 'button' || n.hasAttribute('data-action'))
      if ((e.key === 'Enter' || e.key === ' ') && !buffer.current && button && (path.some((n) => n.hasAttribute('data-controls')) || byKeys)) return
      // Enter or Space on an object with a click trigger plays it (spec A3), and does not move the show on.
      if ((e.key === 'Enter' || e.key === ' ') && !buffer.current && path.some((n) => n.hasAttribute('data-trigger') || n.hasAttribute('data-ss-trigger'))) return
      const r = presentKey(e, buffer.current, app)
      if (!r.handled) return
      e.preventDefault()
      e.stopPropagation()
      buffer.current = r.digits
      setDigits(r.digits)
      if (r.intent) sendRef.current(r.intent)
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onPointer, true)
    window.addEventListener('focusin', onFocus, true)
    window.addEventListener('blur', onPointer)
    return () => {
      window.removeEventListener('blur', onPointer)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onPointer, true)
      window.removeEventListener('focusin', onFocus, true)
    }
  }, [active, app])
  return digits
}

/**
 * Where this deck's code runs during the show (spec I 7.4): a player:// page for decks with code, asked from
 * the main process. Only the app's windows call this; the exported file draws its slides itself.
 */
export function useCodeFrame(deck: Deck | null, active: boolean): CodeFrameInfo | null {
  const [url, setUrl] = useState<string | null>(null)
  const hasCode = active && (deck?.code?.length ?? 0) > 0
  useEffect(() => {
    setUrl(null)
    if (!hasCode) return
    let live = true
    // The page is drawn from the slides as this window draws them (spec I 9), every object showing; the player hides and reveals by click.
    // Loaded here, not at the top: the exported file's player shares this module and needs none of it.
    void import('../html/staticSlide')
      .then(({ staticSlideMarkup }) => (deck?.styles ? deck.slides.map((sl) => ({ id: sl.id, markup: staticSlideMarkup(deck, sl) })) : []))
      .then((slides) => window.scistage.presentPlayer(slides))
      .then((u) => {
        if (live) setUrl(u)
      })
    return () => {
      live = false
    }
  }, [hasCode])
  return url ? { url, onError: (problem) => window.scistage.presentCodeError(problem) } : null
}

/** A deck page to show in the frame, and where its errors go. */
export interface CodeFrameInfo {
  url: string
  onError: (problem: CodeProblem) => void
}

/**
 * The deck drawn by its own page, with its code running, in a sandboxed frame (spec I 7.4): no preload, no
 * access to this page. It shows the position it is told; keys, clicks and pointer moves inside it come back
 * here, because a focused frame would keep them, and SciStage owns navigation.
 */
function CodeFrame({ url, state, send, onReady, onError }: { url: string; state: PresentState; send: Send; onReady: () => void; onError: (problem: CodeProblem) => void }): React.JSX.Element {
  const ref = useRef<HTMLIFrameElement>(null)
  const [ready, setReady] = useState(false)
  const latest = useRef({ send, onReady, onError })
  latest.current = { send, onReady, onError }
  useEffect(() => {
    const onMessage = (e: MessageEvent): void => {
      if (!ref.current || e.source !== ref.current.contentWindow) return
      const m = e.data as RuntimeMessage | null
      if (!m || typeof m !== 'object') return
      switch (m.type) {
        case 'ss:ready':
          setReady(true)
          latest.current.onReady()
          break
        case 'ss:key':
          // Handled as if pressed here: usePresentKeys listens on this window.
          window.dispatchEvent(new KeyboardEvent('keydown', { key: m.key, code: m.code, shiftKey: m.shift, ctrlKey: m.ctrl, altKey: m.alt, metaKey: m.meta, bubbles: true, cancelable: true }))
          break
        case 'ss:wheel':
          window.dispatchEvent(new WheelEvent('wheel', { deltaY: m.deltaY, bubbles: true, cancelable: true }))
          break
        case 'ss:move':
          window.dispatchEvent(new MouseEvent('mousemove', { screenX: m.screenX, screenY: m.screenY }))
          break
        case 'ss:click':
          latest.current.send({ type: m.button === 'left' ? 'next' : 'prev' })
          break
        case 'ss:error':
          latest.current.onError({ kind: m.kind, message: m.message, where: m.where, slide: m.slide })
          break
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])
  useEffect(() => {
    if (ready) ref.current?.contentWindow?.postMessage({ type: 'ss:goto', slide: state.slide, step: state.step }, '*')
  }, [ready, state.slide, state.step])
  // Presses made in the presenter's Now (W13) play on the deck's page; the page's own clicks it plays itself.
  const sentPresses = useRef<{ at: string; n: number }>({ at: '', n: 0 })
  useEffect(() => {
    if (!ready) return
    const at = `${state.slide}:${state.step}`
    const list = state.presses ?? []
    if (sentPresses.current.at !== at || list.length < sentPresses.current.n) sentPresses.current = { at, n: 0 }
    for (let i = sentPresses.current.n; i < list.length; i++) ref.current?.contentWindow?.postMessage({ type: 'press', id: list[i] }, '*')
    sentPresses.current.n = list.length
  }, [ready, state.slide, state.step, state.presses])
  return <iframe ref={ref} className={'code-frame' + (ready ? ' ready' : '')} src={url} sandbox="allow-scripts" allow="autoplay; fullscreen" title="Slides" />
}

/**
 * The slides as the audience sees them: one slide filling the window, and the deck's controls over it.
 * Click = forward, right-click = back. `player` brings the buttons only the exported file has.
 */
export function AudienceView({ deck, state, send, digits, player, countTitle = 'Esc ends the show', code = null, codeNotice = false, children }: { deck: Deck; state: PresentState; send: Send; digits: string; player?: PlayerButtons; countTitle?: string; code?: CodeFrameInfo | null; codeNotice?: boolean; children?: React.ReactNode }): React.JSX.Element {
  const slide = deck.slides[state.slide] ?? deck.slides[0]!
  const { active, hold } = useMouseActivity()
  const codeUrl = code?.url ?? null
  // Single screen: the notice that code runs is a chip in the controls (a custom skin has no place for it).
  const notice = useCodeNotice(deck, codeNotice && !!codeUrl && deck.controls.style !== 'none' && deck.controls.style !== 'custom', `${state.slide}:${state.step}`)
  // The slides are drawn as usual until the deck's page has loaded and its code has run.
  const [codeReady, setCodeReady] = useState(false)
  // Animations play only when the show moves forward by one click on the same slide. Going back, jumping and a new slide show the result at once.
  const last = useRef<{ slide: number; step: number; from: number | null }>({ slide: state.slide, step: state.step, from: null })
  if (last.current.slide !== state.slide || last.current.step !== state.step) {
    last.current = { slide: state.slide, step: state.step, from: last.current.slide === state.slide && state.step === last.current.step + 1 ? last.current.step : null }
  }
  return (
    <div
      className={'presenter audience' + (active ? ' pointer-on' : '')}
      data-code={codeUrl ? (codeReady ? 'running' : 'loading') : undefined}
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
      {!codeReady && <Stage deck={deck} slide={slide} number={state.slide + 1} step={state.step} fromStep={last.current.from} triggers presses={state.presses} onPress={(id) => send({ type: 'press', id })} />}
      {code && <CodeFrame key={code.url} url={code.url} state={state} send={send} onReady={() => setCodeReady(true)} onError={code.onError} />}
      {/* Things of the player's own, such as the notes panel: under the controls, above the slide. */}
      {children}
      <Controls
        deck={deck}
        state={state}
        send={send}
        active={active}
        hold={hold}
        player={player}
        countTitle={countTitle}
        notice={
          notice && (
            <span className={notice + ' sc-notice'} role="status" title={CODE_NOTICE} aria-label={CODE_NOTICE}>
              <Braces size={13} aria-hidden />
              Runs the deck's own code
            </span>
          )
        }
      />
      {digits && (
        <div className="sc-goto" data-theme="dark" role="status">
          Go to slide {digits} · Enter
        </div>
      )}
      {/* In the app Next leaves from here (W18.9); the exported player stays on the page, so it says nothing more. */}
      {state.end && <EndPage hint={player ? undefined : 'Click or press Space to leave'} />}
      {state.black && <div className="blank-screen" data-blank={state.black} />}
    </div>
  )
}

/** Past the last click of the last slide (W13): black, as in PowerPoint. Back returns to the last slide; in the app Next leaves. */
function EndPage({ presenter = false, ratio, hint }: { presenter?: boolean; ratio?: number; hint?: string }): React.JSX.Element {
  return (
    <div className={'show-end' + (presenter ? ' in-preview' : '')} data-theme="dark" role="status" style={ratio ? { ['--ratio' as string]: ratio } : undefined}>
      <span>End of slide show</span>
      {hint && <span className="show-end-hint">{hint}</span>}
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

/**
 * The presenter's Now on a deck with code (cleanup C3.3): pictures of the audience's own slide, sent by the main
 * process at most 30 a second and no larger than the preview, so what the deck's code draws shows here too and no
 * second copy of the code runs. Null until the first picture comes; `paused` when the audience's window stopped
 * painting and could not be asked for a picture.
 */
function useMirror(on: boolean, box: React.RefObject<HTMLDivElement | null>): { url: string | null; paused: boolean } {
  const [url, setUrl] = useState<string | null>(null)
  const [paused, setPaused] = useState(false)
  useEffect(() => {
    if (!on) return
    // A JPEG picture as a data: address (the window's content rules allow data: pictures).
    const off = window.scistage.onPresentMirror((frame, p) => {
      if (!frame) return setPaused(p)
      if (frame.startsWith('data:image/jpeg;base64,')) setUrl(frame)
      setPaused(false)
    })
    let width = 0
    const ask = (): void => {
      const w = Math.round((box.current?.clientWidth ?? 0) * devicePixelRatio)
      if (w > 0 && Math.abs(w - width) > 8) {
        width = w
        window.scistage.presentMirror(w)
      }
    }
    ask()
    const watch = new ResizeObserver(ask)
    if (box.current) watch.observe(box.current)
    return () => {
      watch.disconnect()
      off()
      window.scistage.presentMirror(0)
      setUrl(null)
    }
  }, [on, box])
  return { url, paused }
}

/** What the speaker looks at: this slide, what comes next, the notes, a timer and the clock. */
export function PresenterView({ deck, state, send, digits, codeErrors = [], codeNotice = false }: { deck: Deck; state: PresentState; send: Send; digits: string; codeErrors?: CodeProblem[]; codeNotice?: boolean }): React.JSX.Element {
  // The audience never sees the notice that code runs while a presenter view is open: it is said here.
  const notice = useCodeNotice(deck, codeNotice, `${state.slide}:${state.step}`)
  const nowBox = useRef<HTMLDivElement>(null)
  const mirror = useMirror(hasCode(deck), nowBox)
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
  // A toggle pressed an odd number of times on this click is open now: pressing it closes it.
  const pressed = (id: string): number => (state.presses ?? []).filter((x) => x === id).length
  const clickable = clickables(slide, state.step).map((c) => (c.verb === 'opens' && pressed(c.id) % 2 === 1 ? { ...c, verb: 'closes' } : c))
  // "?" lists the show's keys (W13).
  const [keysOpen, setKeysOpen] = useState(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        setKeysOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <div className="presenter-view">
      {keysOpen && <ShowKeys onClose={() => setKeysOpen(false)} />}
      <div className="pv-main">
        <div className="pv-current" title="Click for the next step" onClick={() => send({ type: 'next' })}>
          <div className="pv-label">
            Now{state.end ? ' · end of slide show' : steps > 0 ? ` · click ${state.step} of ${steps}` : ''}
            {state.black ? ` · the audience sees a ${state.black} screen` : ''}
          </div>
          <div className="pv-stage" ref={nowBox}>
            <Stage
              deck={deck}
              slide={slide}
              number={state.slide + 1}
              step={state.step}
              stillVideos
              handBadges
              triggers
              presses={state.presses}
              onPress={(id) => send({ type: 'press', id })}
              live={mirror.url ? <img className={'stage-live' + (mirror.paused ? ' paused' : '')} src={mirror.url} alt="" draggable={false} /> : undefined}
            />
            {state.end && <EndPage presenter ratio={deck.canvas.width / deck.canvas.height} hint="Next or Esc leaves the show" />}
            {mirror.paused && (
              <div className="pv-paused" role="status">
                Preview paused: the audience&apos;s window isn&apos;t drawing
              </div>
            )}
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
        <button type="button" className={state.black === 'black' ? 'on' : ''} aria-pressed={state.black === 'black'} title="Black screen for the audience (B)" onClick={() => send({ type: 'black', value: 'black' })}>
          Black screen
        </button>
        <button type="button" title="End the slide show (Esc)" onClick={() => send({ type: 'exit' })}>
          End show
        </button>
        <span className="spacer" />
        {notice && (
          <span className={notice + ' pv-notice'} role="status">
            {CODE_NOTICE}
          </span>
        )}
        {codeErrors.length > 0 && <CodeErrors errors={codeErrors} />}
        <span className="pv-clock">{clock(new Date(now))}</span>
      </div>
    </div>
  )
}

/** The slide show's keys, over the presenter view: from the table the key handlers use. Esc, ? or a click closes it. */
function ShowKeys({ onClose }: { onClose: () => void }): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    box.current?.focus()
    return () => before?.focus?.()
  }, [])
  const rows = SHORTCUTS.filter((sc) => sc.group === 'Slide show')
  return (
    <div className="pv-keys-backdrop" onClick={onClose}>
      <div
        ref={box}
        className="pv-keys"
        role="dialog"
        aria-modal="true"
        aria-label="Slide show keys"
        tabIndex={-1}
        data-show-keys=""
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape' || e.key === '?') {
            e.preventDefault()
            e.stopPropagation()
            onClose()
          }
          // Modal: nothing in it takes focus, so Tab stays on the list.
          if (e.key === 'Tab') e.preventDefault()
        }}
      >
        <div className="pv-keys-head">Slide show keys</div>
        <dl>
          {rows.map((sc) => (
            <div key={sc.id} className="pv-keys-row">
              <dt>{sc.label}</dt>
              <dd>{sc.keys.join(', ')}</dd>
            </div>
          ))}
          <div className="pv-keys-row">
            <dt>Press a clickable object (hand) on Now</dt>
            <dd>Click</dd>
          </div>
        </dl>
        <div className="pv-keys-foot">Esc or ? closes this list</div>
      </div>
    </div>
  )
}

/** Errors in the deck's code, in the corner of the presenter view: a small count that opens the list. Never a dialog during a talk. */
function CodeErrors({ errors }: { errors: CodeProblem[] }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <span className="pv-code-errors">
      <button type="button" className="pv-code-errors-count" aria-expanded={open} title="Problems in the presentation's own code" onClick={() => setOpen((o) => !o)}>
        {errors.length === 1 ? '1 code problem' : `${errors.length} code problems`}
      </button>
      {open && (
        <div className="pv-code-errors-panel" role="dialog" aria-label="Code problems">
          <div className="pv-code-errors-head">
            <span>Code problems</span>
            <button type="button" className="pv-code-errors-close" aria-label="Close" title="Close" onClick={() => setOpen(false)}>
              ×
            </button>
          </div>
          <ul className="pv-code-errors-list" role="list">
            {errors.map((p, i) => (
              <li key={i}>
                <span className="pv-code-errors-slide">{p.slide >= 0 ? `Slide ${p.slide + 1}` : 'On load'}</span>
                {p.kind === 'missing' ? (
                  <span>
                    The deck's code looked for <code>#{p.message}</code>, which this presentation does not have.
                  </span>
                ) : (
                  <span>
                    <code>{p.message}</code>
                    {p.where && (
                      <>
                        {' '}
                        in <code>{p.where}</code>
                      </>
                    )}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </span>
  )
}

const NOTICE_KEY = 'scistage.codeNotice'
/** The deck has code that the show runs on its own page (an imported HTML deck). */
export const hasCode = (deck: Deck): boolean => (deck.code?.length ?? 0) > 0 && !!deck.styles
const noticeId = (deck: Deck): string => (deck.code ?? []).map((c) => c.id).join(',')

export const CODE_NOTICE = 'This presentation contains code from its original HTML. It runs in the slide show like in a web browser.'

/**
 * Said once per deck, the first time a deck with code is shown (spec I 7.3), never over the audience's slide:
 * in the presenter view's bar when there is one, else as a chip in the show's controls. It fades after
 * 4 seconds, or at once on the first key, click or move of the show (`at` changes), whichever comes first.
 * Returns the notice's class while it shows ('code-notice' or 'code-notice fading'), else null.
 */
export function useCodeNotice(deck: Deck, on: boolean, at: string): string | null {
  const id = on ? noticeId(deck) : ''
  const [show, setShow] = useState(false)
  useEffect(() => {
    if (!id) return
    try {
      const seen = JSON.parse(localStorage.getItem(NOTICE_KEY) ?? '[]') as unknown
      const list = Array.isArray(seen) ? seen.filter((x): x is string => typeof x === 'string') : []
      if (list.includes(id)) return
      localStorage.setItem(NOTICE_KEY, JSON.stringify([...list, id].slice(-200)))
    } catch {
      /* no storage: say it anyway */
    }
    setShow(true)
  }, [id])
  const [fading, setFading] = useState(false)
  const [gone, setGone] = useState(false)
  const first = useRef<string | null>(null)
  useEffect(() => {
    if (!show) return
    first.current = at
    const fade = (): void => setFading(true)
    const t = setTimeout(fade, 4000)
    window.addEventListener('keydown', fade, true)
    window.addEventListener('pointerdown', fade, true)
    return () => {
      clearTimeout(t)
      window.removeEventListener('keydown', fade, true)
      window.removeEventListener('pointerdown', fade, true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show])
  // A click inside the deck's frame reaches this window only as a move of the show.
  useEffect(() => {
    if (show && first.current !== null && at !== first.current) setFading(true)
  }, [at, show])
  useEffect(() => {
    if (!fading) return
    const t = setTimeout(() => setGone(true), 300)
    return () => clearTimeout(t)
  }, [fading])
  // Off again (a presenter view opened): gone from here at once.
  if (!on || !show || gone) return null
  return 'code-notice' + (fading ? ' fading' : '')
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
  const code = useCodeFrame(deck, live?.role === 'audience')
  useEffect(() => {
    const off = window.scistage.onPresentState((s) => setLive(s))
    void window.scistage.presentInfo().then((info) => {
      if (!info) return
      const parsed = parseDeck(info.deckJson)
      if (!parsed.ok) return
      setDeck(parsed.deck)
      setLive((cur) => cur ?? { state: info.state, role: info.role, presenterWindow: false, codeErrors: info.codeErrors })
    })
    return off
  }, [])
  // The two windows can be told apart in the taskbar and Alt+Tab (the page's own title would say only "SciStage").
  const role = live?.role
  useEffect(() => {
    if (deck && role) document.title = `${deck.title} — ${role === 'audience' ? 'Slide show' : 'Presenter view'}`
  }, [deck, role])
  if (!deck || !live) return <div className="presenter audience" />
  // An extra audience window exists only beside a presenter view (two screens): the notice is said there, never here.
  return live.role === 'audience' ? <AudienceView deck={deck} state={live.state} send={send} digits={digits} code={code} /> : <PresenterView deck={deck} state={live.state} send={send} digits={digits} codeErrors={live.codeErrors} codeNotice={hasCode(deck)} />
}

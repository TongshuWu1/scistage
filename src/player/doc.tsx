import { StrictMode, useEffect, useReducer, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { rewriteDeckCss } from '@core/css'
import { applyIntent, presentKey, type Intent, type PresentState } from '@core/present'
import { parseDeck, type Deck } from '@core/schema'
import { resolveColor } from '@core/theme'
import { Controls, useMouseActivity } from '../renderer/src/components/Controls'
import tokensCss from '../renderer/src/theme/tokens.css?inline'
import controlsCss from '../renderer/src/components/controls.css?inline'
import { PageShow } from './docShow'
import { listenAlways } from '@core/deckRuntime'
import { CODE_RAN, fontFaceFamilies, runDeckScripts, waitForFonts } from '@core/codeLoader'

/**
 * The player of an exported HTML deck (spec I 9 and 7.4). The page is the deck itself: its <html>, <body>,
 * frame elements and every slide root, written as readable markup with the deck CSS in the author's form.
 * This script makes it a slide show:
 * - the deck CSS goes to the container form (spec I 3.3), so the slide is a fixed-size stage that fits any window;
 * - the real <html> and <body> become the frame (no wrappers), zoomed to fit and centred;
 * - one slide root shows at a time, and objects come and go by click (core/motion, as in the app);
 * - the deck's chosen controls draw in a shadow root on <ss-ui>, so the deck CSS and the player CSS never meet.
 * When the page is framed (the in-app show, spec I 7.4) the app owns navigation: it says where the show is through the
 * deck runtime (its ss:goto), or with { type: 'goto', slide, step } by postMessage, and the page draws no controls.
 */

const FIX = (w: number, h: number, rem: number): string => `
html.ss-html.ss-frame { position: relative !important; left: var(--ss-left, 0px) !important; top: var(--ss-top, 0px) !important; zoom: var(--ss-zoom, 1) !important; }
.ss-frame { display: block !important; position: relative !important; inset: auto !important; width: ${w}px !important; height: ${h}px !important; min-width: 0 !important; min-height: 0 !important; max-width: none !important; max-height: none !important; transform: none !important; translate: none !important; scale: none !important; margin: 0 !important; padding: 0 !important; overflow: hidden !important; zoom: 1 !important; }
.ss-html { container: ss / size; --ss-rem: ${rem}px; }
:root { background: #000 !important; }
[data-ss-root] { box-sizing: border-box !important; position: absolute !important; left: var(--ss-x) !important; top: var(--ss-y) !important; width: var(--ss-w) !important; height: var(--ss-h) !important; margin: 0 !important; transform: none !important; translate: none !important; scale: none !important; opacity: 1 !important; visibility: visible !important; transition: none !important; }
/* Decks turn pointer-events off on hidden slides and back on with a class (.active) the frozen root does not get: the slide showing takes it back. */
[data-ss-root][data-ss-current] { pointer-events: auto !important; }
[data-ss-root][data-ss-display] { display: var(--ss-display) !important; }
[data-ss-root]:not([data-ss-current]) { display: none !important; }
[data-ss-free] { box-sizing: border-box; margin: 0 !important; }
:where([data-ss-freebox]) { position: relative; }
[data-ss-hidden] { visibility: hidden !important; }
[data-ss-waiting] { visibility: hidden; }
[data-ss-trigger] { cursor: pointer; }
[data-ss-trigger]:focus { outline: none; }
ss-ui { display: contents; }`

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

/**
 * A one-file export carries its pictures, videos and fonts as base64 blocks. The markup and CSS keep their
 * readable addresses (assets/…); here they are pointed at the embedded copies. A folder export has none.
 */
function pointAtEmbeddedFiles(): Map<string, string> {
  const urls = new Map<string, string>()
  for (const el of document.querySelectorAll<HTMLScriptElement>('script[data-asset]')) {
    const name = el.dataset['asset']
    if (name) urls.set(name, toBlobUrl(el.textContent ?? '', el.dataset['mime'] ?? 'application/octet-stream'))
    el.textContent = ''
  }
  // Files a one-file export wrote straight into the markup, as data: URLs that carry their name.
  for (const el of document.querySelectorAll('[src^="data:"], [poster^="data:"], [data-ss-poster^="data:"]')) {
    for (const a of ['src', 'poster', 'data-ss-poster']) {
      const m = /^data:[^;,]*;name=([^;,]+);base64,/.exec(el.getAttribute(a) ?? '')
      if (m) urls.set(decodeURIComponent(m[1]!), el.getAttribute(a)!)
    }
  }
  if (urls.size === 0) return urls
  const swap = (v: string): string => urls.get(v) ?? v
  const inCss = (css: string): string => css.replace(/url\(\s*(["']?)(assets\/[^"')]+)\1\s*\)/g, (all, _q: string, src: string) => (urls.has(src) ? `url("${urls.get(src)!}")` : all))
  for (const el of document.querySelectorAll<HTMLElement>('[src^="assets/"], [poster^="assets/"], [data-ss-poster^="assets/"], [href^="assets/"]')) {
    for (const a of ['src', 'poster', 'data-ss-poster', 'href']) {
      const v = el.getAttribute(a)
      if (v?.startsWith('assets/')) el.setAttribute(a, swap(v))
    }
  }
  for (const el of document.querySelectorAll<HTMLElement>('[style*="assets/"]')) el.setAttribute('style', inCss(el.getAttribute('style') ?? ''))
  for (const el of document.querySelectorAll('style')) if (el.textContent?.includes('assets/')) el.textContent = inCss(el.textContent)
  return urls
}

/** The deck CSS to its container form, the frame classes on, and the fit to the window. Done once. */
const KEEP_SPACE = new Set(['PRE', 'TEXTAREA', 'SCRIPT', 'STYLE'])

/** The export indents the slides so the source reads well. Those line breaks are not the
 *  deck's: take every whitespace-only text node with a line break out again, except where
 *  whitespace is content (pre, textarea, white-space: pre*), so the page draws like the editor. */
export function stripIndentation(root: Element): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const drop: Text[] = []
  const kept = new Map<Element, boolean>()
  const keeps = (el: Element | null): boolean => {
    if (!el) return false
    let v = kept.get(el)
    if (v === undefined) {
      v = KEEP_SPACE.has(el.tagName.toUpperCase()) || !!el.closest('pre,textarea') || getComputedStyle(el).whiteSpace.startsWith('pre') || getComputedStyle(el).whiteSpace === 'break-spaces'
      kept.set(el, v)
    }
    return v
  }
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n as Text
    if (t.data.includes('\n') && t.data.trim() === '' && !keeps(t.parentElement)) drop.push(t)
  }
  for (const t of drop) t.remove()
}

/** Nothing drawn on the canvas yet (every pixel transparent). */
function blank(c: HTMLCanvasElement, x: CanvasRenderingContext2D): boolean {
  if (c.width === 0 || c.height === 0) return true
  let data: ImageData
  try {
    data = x.getImageData(0, 0, c.width, c.height)
  } catch {
    return false // tainted: the code drew a picture from another origin on it
  }
  const px = new Uint32Array(data.data.buffer)
  for (let i = 0; i < px.length; i++) if (px[i] !== 0) return false
  return true
}

/** One step of the boot, as the page recorded it (window.__ssBoot; docs/export-load-order.md). */
export interface BootStep {
  step: 'css' | 'indent' | 'fonts' | 'made-by-code' | 'code' | 'load-listeners' | 'posters' | 'show' | 'ready'
  /** What held when the step started, for tests: the order is checked by what each step finds. */
  facts: Record<string, unknown>
}

/**
 * The exported page's boot, in this order and nowhere else (docs/export-load-order.md says the same in words).
 * The deck runtime (script#ss-runtime) has run while the page was parsed; the deck's own scripts were written
 * inert, so nothing of the deck's has run yet.
 *  1. css: the deck CSS to its container form, embedded files pointed at, the frame classes, the fit.
 *  2. indent: the export's indentation out of the slides.
 *  3. fonts: the deck's own @font-face families, at most 1.5 s.
 *  4. made-by-code: the kept copies of what the deck's code makes, out (the code makes them again).
 *  5. code: the deck's scripts, in the browser's order (core/codeLoader).
 *  6. load-listeners: the DOMContentLoaded and load listeners the code added.
 *  7. posters: canvases still blank get their poster.
 *  8. show: the first position (data-ss-current, the click state), and the runtime's ss:enter.
 *  9. ready: window gets ss:code-ran.
 */
async function boot(deck: Deck): Promise<{ urls: Map<string, string>; show: PageShow }> {
  const log: BootStep[] = []
  Object.defineProperty(window, '__ssBoot', { value: log, configurable: true })
  const step = (name: BootStep['step'], facts: Record<string, unknown> = {}): void => {
    log.push({ step: name, facts })
  }
  const madeByCode = (): number => document.querySelectorAll('[data-ss-made-by-code]').length
  const families = fontFaceFamilies(`${deck.styles?.docCss ?? ''}\n${deck.styles?.css ?? ''}`)
  const fontsReady = (): boolean => families.every((f) => document.fonts.check(`16px "${f.replace(/"/g, '\\"')}"`))
  const sheet = document.getElementById('ss-deck-css')

  // 1.
  step('css')
  const { width: W, height: H } = deck.canvas
  if (sheet) sheet.textContent = rewriteDeckCss(sheet.textContent ?? '', { size: deck.canvas }).css
  const urls = pointAtEmbeddedFiles()
  const fix = document.createElement('style')
  fix.id = 'ss-player-fix'
  fix.textContent = FIX(W, H, deck.styles?.rem ?? 16)
  document.head.append(fix)
  document.documentElement.classList.add('ss-html', 'ss-frame')
  document.body.classList.add('ss-body', 'ss-frame')
  for (const el of document.querySelectorAll('[data-ss-frame]')) el.classList.add('ss-frame')
  const fit = (): void => {
    const k = Math.min(innerWidth / W, innerHeight / H)
    const st = document.documentElement.style
    st.setProperty('--ss-zoom', String(k))
    st.setProperty('--ss-left', `${(innerWidth / k - W) / 2}px`)
    st.setProperty('--ss-top', `${(innerHeight / k - H) / 2}px`)
  }
  fit()
  addEventListener('resize', fit)
  // The ring around an object that can be clicked (spec A3) is in the colour of the deck's controls.
  const ring = resolveColor(deck.controls.color, deck.theme)
  document.documentElement.style.setProperty('--ss-trigger-ring', ring)
  document.documentElement.style.setProperty('--ss-trigger-glow', `color-mix(in srgb, ${ring} 25%, transparent)`)

  // 2.
  step('indent')
  stripIndentation(document.body)

  // 3.
  step('fonts', { families })
  await waitForFonts(document, families)

  // 4. to 6. A page with the code off (the presenter's Next picture: <html data-ss-code="off"> or ?code=off)
  // runs none of it and keeps the kept copies, so no second live copy of the deck's code runs.
  const codeOff = document.documentElement.dataset['ssCode'] === 'off' || new URLSearchParams(location.search).get('code') === 'off'
  step('made-by-code', { fontsReady: fontsReady(), madeByCode: madeByCode(), codeOff })
  if (!codeOff) for (const e of document.querySelectorAll('[data-ss-made-by-code]')) e.remove()
  step('code', { fontsReady: fontsReady(), madeByCode: madeByCode(), containerCss: !!sheet?.textContent?.includes('.ss-html') || !sheet, codeOff })
  const run = codeOff ? { ran: [], problems: [] } : await runDeckScripts(window, (p) => console.warn('Deck code:', p), () => step('load-listeners'))
  if (!log.some((x) => x.step === 'load-listeners')) step('load-listeners')

  // 7.
  const canvases = Array.from(document.querySelectorAll<HTMLCanvasElement>('canvas[data-ss-poster]'))
  step('posters', { ran: run.ran, canvases: canvases.length })
  await Promise.all(canvases.map((c) => posterOn(c)))

  // 8.
  const show = new PageShow(deck, (src) => urls.get(src) ?? src)
  step('show')
  show.go({ slide: slideFromHash(deck) ?? 0, step: 0 })

  // 9.
  step('ready', { current: document.querySelector<HTMLElement>('[data-ss-root][data-ss-current]')?.dataset['ssSlide'] ?? null })
  dispatchEvent(new Event(CODE_RAN))
  return { urls, show }
}

const POSTER_WAIT_MS = 1500

/** A canvas still blank after the deck's code ran gets its poster, filling its pixels whatever transform its context has. */
async function posterOn(c: HTMLCanvasElement): Promise<void> {
  const src = c.dataset['ssPoster']
  if (!src) return
  // Wait for the load event, never img.decode(): in the app's show frame decode() can stay pending forever
  // although the picture has loaded, and the boot would stop here (slide 15's demo of the RL deck never started).
  // A poster that takes longer than POSTER_WAIT_MS is left out rather than holding up the show.
  const img = new Image()
  const loaded = await new Promise<boolean>((done) => {
    const t = setTimeout(() => done(false), POSTER_WAIT_MS)
    img.onload = () => (clearTimeout(t), done(true))
    img.onerror = () => (clearTimeout(t), done(false))
    img.src = src
  })
  if (!loaded) return
  const x = c.getContext('2d')
  if (!x || !blank(c, x)) return
  x.save()
  x.setTransform(1, 0, 0, 1, 0, 0)
  x.drawImage(img, 0, 0, c.width, c.height)
  x.restore()
}

/** "#7" = slide 7, "#slide-id" = the slide with that id. */
function slideFromHash(deck: Deck): number | null {
  const h = decodeURIComponent(location.hash.slice(1))
  if (h === '') return null
  if (/^\d+$/.test(h)) return Math.max(0, Math.min(deck.slides.length - 1, Number(h) - 1))
  const i = deck.slides.findIndex((s) => s.id === h)
  return i >= 0 ? i : null
}

/** Shown inside the app's slide show (spec I 7.4) rather than opened as a file. */
const framed = window.parent !== window

type Action = Intent | { type: 'at'; slide: number; step: number }

function Player({ deck, show }: { deck: Deck; show: PageShow }): React.JSX.Element {
  const [state, dispatch] = useReducer(
    (s: PresentState, a: Action): PresentState => {
      if (a.type !== 'at') return applyIntent(deck, s, a)
      const slide = Math.max(0, Math.min(deck.slides.length - 1, Math.trunc(a.slide)))
      return { slide, step: Math.max(0, Math.trunc(a.step)), black: null }
    },
    null,
    (): PresentState => ({ slide: slideFromHash(deck) ?? 0, step: 0, black: null })
  )
  const [fullscreen, setFullscreen] = useState(false)
  const { active, hold } = useMouseActivity()
  const send = (intent: Intent): void => {
    if (intent.type === 'exit') {
      if (document.fullscreenElement) void document.exitFullscreen()
      return
    }
    dispatch(intent)
  }
  const toggleFullscreen = (): void => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void document.documentElement.requestFullscreen?.().catch(() => undefined)
  }

  // On its own (a file opened in a browser) the page follows its own state. Framed, it never does: there every move
  // comes from the app through at() below, which moves the page at once. Following the state too would replay a
  // move late (effects run after paint), after a newer one, and leave the page and the deck's code on the wrong slide.
  useEffect(() => {
    if (!framed) show.go({ slide: state.slide, step: state.step })
  }, [show, state.slide, state.step])
  useEffect(() => {
    const on = (): void => setFullscreen(document.fullscreenElement !== null)
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [])
  // Keys: the slide show's own (arrows, clickers, numbers then Enter), F for full screen.
  useEffect(() => {
    // Framed, the app owns navigation: the deck runtime passes keys and clicks up to it (spec I 7.4).
    if (framed) return
    let digits = ''
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented) return
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'f') return toggleFullscreen()
      const r = presentKey(e, digits)
      digits = r.digits
      if (r.handled) e.preventDefault()
      if (r.intent) send(r.intent)
    }
    return listenAlways(window, 'keydown', onKey as EventListener)
  }, [])
  // A click on the slide is the next click; a right click goes back. Links inside the deck keep working.
  useEffect(() => {
    if (framed) return
    const onClick = (e: MouseEvent): void => {
      if (e.defaultPrevented || e.button !== 0) return
      const t = e.target instanceof Element ? e.target : null
      if (t?.closest('a[href], button, input, select, textarea, label, [contenteditable], ss-ui')) return
      send({ type: 'next' })
    }
    const onMenu = (e: MouseEvent): void => {
      if (e.target instanceof Element && e.target.closest('ss-ui')) return
      e.preventDefault()
      send({ type: 'prev' })
    }
    // Past the deck runtime's guard (it drops the deck's own click listeners on the document).
    const off = [listenAlways(document, 'click', onClick as EventListener), listenAlways(document, 'contextmenu', onMenu as EventListener)]
    return () => off.forEach((f) => f())
  }, [])
  // The address follows the slide; "#7" opens slide 7.
  useEffect(() => {
    if (framed) return
    const want = `#${state.slide + 1}`
    if (location.hash !== want) history.replaceState(null, '', want)
  }, [state.slide])
  useEffect(() => {
    const onHash = (): void => {
      const to = slideFromHash(deck)
      if (to !== null) dispatch({ type: 'goto', slide: to })
    }
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [deck])
  // Framed by the in-app show (spec I 7.4): it says where the show is, as { type: 'goto' } by postMessage, or
  // through the deck runtime, which gets the app's { type: 'ss:goto' } and tells the page with a window event
  // after the deck's own enter code. The page is drawn there and then, so the two never disagree.
  useEffect(() => {
    if (!framed) return
    const at = (slide: unknown, step: unknown): void => {
      if (typeof slide !== 'number') return
      const to = { slide: Math.max(0, Math.min(deck.slides.length - 1, Math.trunc(slide))), step: typeof step === 'number' ? Math.max(0, Math.trunc(step)) : 0 }
      show.go(to)
      dispatch({ type: 'at', ...to })
    }
    const onMessage = (e: MessageEvent): void => {
      if (e.source !== window.parent) return
      const d = e.data as { type?: unknown; slide?: unknown; step?: unknown; id?: unknown }
      if (d?.type === 'goto') at(d.slide, d.step)
      // A click trigger pressed in the presenter's Now (W13).
      else if (d?.type === 'press' && typeof d.id === 'string') show.press(d.id)
    }
    const onGoto = (e: Event): void => {
      const d = (e as CustomEvent<{ slide?: unknown; step?: unknown } | null>).detail
      at(d?.slide, d?.step)
    }
    addEventListener('message', onMessage)
    addEventListener('ss:goto', onGoto)
    return () => {
      removeEventListener('message', onMessage)
      removeEventListener('ss:goto', onGoto)
    }
  }, [deck, show])

  // Framed, the in-app show draws its own controls over the frame.
  if (framed) return <></>
  // Speaker notes stay in the deck JSON; the audience never sees them, so the controls offer no notes button.
  const shownDeck: Deck = { ...deck, controls: { ...deck.controls, buttons: { ...deck.controls.buttons, notes: false } } }
  return (
    <div className="ss-ui-root" data-theme="dark" style={{ ['--sc-accent' as string]: resolveColor(deck.controls.color, deck.theme) }}>
      <Controls deck={shownDeck} state={state} send={send} active={active} hold={hold} player={{ notesOpen: false, toggleNotes: () => undefined, fullscreen, toggleFullscreen }} countTitle="F full screen" />
      {state.black && <div className="blank-screen" data-blank={state.black} />}
    </div>
  )
}

const UI_CSS = `
:host { all: initial; }
.ss-ui-root { position: fixed; inset: 0; pointer-events: none; zoom: calc(1 / var(--ss-zoom, 1)); z-index: 2147483000; }
.ss-ui-root > * { pointer-events: auto; }
.blank-screen { position: fixed; inset: 0; background: #000; }
.blank-screen[data-blank='white'] { background: #fff; }`

async function start(): Promise<void> {
  const parsed = parseDeck(document.getElementById('ss-deck')?.textContent ?? '')
  if (!parsed.ok) {
    console.error('SciStage: this presentation could not be read.', parsed.error)
    return
  }
  const deck = parsed.deck
  const { show } = await boot(deck)
  const host = document.createElement('ss-ui')
  document.documentElement.append(host)
  const shadow = host.attachShadow({ mode: 'open' })
  const sheets = [tokensCss.replace(/:root\b/g, ':host'), controlsCss, UI_CSS].map((t) => {
    const s = new CSSStyleSheet()
    s.replaceSync(t)
    return s
  })
  shadow.adoptedStyleSheets = sheets
  const mount = document.createElement('div')
  shadow.append(mount)
  createRoot(mount).render(
    <StrictMode>
      <Player deck={deck} show={show} />
    </StrictMode>
  )
}

void start()

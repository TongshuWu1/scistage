/**
 * Spec I 6.1 to 6.3, the capture half of the HTML deck importer.
 *
 * It opens an .html deck in a hidden, sandboxed window, drives it like a presenter, and writes down
 * everything an import needs: the slides at their last step, their steps, the frame chain, all of the
 * CSS after the deck's scripts ran, posters for canvases and videos, and copies of every resource.
 *
 * What it writes is a plain "CapturedDeck" JSON (src/core/htmlCapture.ts) plus an import report. Turning
 * that into SciStage objects (6.5) and the pixel check (6.3 step 8) come after the format 5 model (I1),
 * so nothing here knows about decks, slides or objects as SciStage stores them.
 */
import { BrowserWindow, nativeImage, net, session } from 'electron'
import { promises as fs } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  assetName,
  chooseSize,
  diffStates,
  isEmptyDiff,
  isStep,
  reportHtml,
  resourceKind,
  foundHow,
  DEFAULT_DESIGN_SIZE,
  DESIGN_SIZES,
  type ImportEvent,
  type ImportStep,
  type CapturedDeck,
  type CapturedResource,
  type CapturedScript,
  type CapturedElementNode,
  type CapturedNode,
  type CapturedSlide,
  type ElementState,
  type FrameElement,
  type ImportReport,
  type ClickInteraction,
  type StepDiff,
  type TransitionRan
} from '../../core/htmlCapture'
import { mapUrls, rewriteDeckCss, rewriteUnits } from '../../core/css'
import PAGE_SCRIPT from './page.js?raw'

/** How long the deck's own code may take to settle before we look at the page. */
const SETTLE_MS = 8000
/** How many presses of Next one slide may take before we stop. */
const MAX_PRESSES = 40
/** After this many presses that change nothing, the slide has no more steps. */
const DEAD_PRESSES = 3
/** A data URL bigger than this becomes a file of its own (6.3 step 6). */
const DATA_URL_LIMIT = 200_000

export interface ImportOptions {
  /** Where the capture is written (the deck folder). Made if it is not there. */
  outDir: string
  /** The window a deck that follows the window is captured at (6.2). */
  design?: { width: number; height: number }
  /** Said as each part of the import starts, for a progress line. */
  onProgress?: (what: string) => void
  /** The named steps, counts and slide pictures, for the import dialog. */
  onEvent?: (e: ImportEvent) => void
  /** Stops the import: the hidden window is closed and the import ends with an error. */
  signal?: AbortSignal
  /** Spec I 9: the page's text (without embedded files) when it is a SciStage export, to read its elements as written. */
  sourceText?: string
  /** Walk the deck twice, as before 0.24 (record the clicks, then capture): kept for one release, to compare. */
  twoWalks?: boolean
}

/** What an import stopped by the person ends with. */
export const CANCELED = 'The import was canceled.'

export type ImportResult = { ok: true; deck: CapturedDeck; jsonFile: string; reportFile: string } | { ok: false; error: string }

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
/** How long a slide may keep moving (a fade, a build-up) before it is read anyway. */
const QUIET_MS = 1500
/** Files read at the same time while copying a deck's pictures, fonts and code. */
const READ_AHEAD = 6

/** The window the deck is opened in: hidden, sandboxed, no Node, no preload, nothing it may navigate to. */
interface Hidden {
  win: BrowserWindow
  js: <T>(expression: string) => Promise<T>
  cdp: (method: string, params?: Record<string, unknown>) => Promise<unknown>
  errors: string[]
  close: () => void
}

async function openHidden(size: { width: number; height: number }, url: string): Promise<Hidden> {
  const part = session.fromPartition(`scistage-import-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  part.setPermissionRequestHandler((_c, _p, cb) => cb(false))
  part.setPermissionCheckHandler(() => false)
  part.on('will-download', (e) => e.preventDefault())
  const win = new BrowserWindow({
    width: Math.min(size.width, 1200),
    height: Math.min(size.height, 800),
    useContentSize: true,
    show: false,
    frame: false,
    skipTaskbar: true,
    webPreferences: {
      session: part,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      backgroundThrottling: false,
      offscreen: { deviceScaleFactor: 1 }
    }
  })
  const contents = win.webContents
  const errors: string[] = []
  contents.setAudioMuted(true)
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', (e, to) => {
    if (to !== url) e.preventDefault()
  })
  contents.on('console-message', (d) => {
    if (d.level === 'error' && errors.length < 50) errors.push(`${d.message} (${d.sourceId}:${d.lineNumber})`)
  })

  const ready = new Promise<void>((resolve, reject) => {
    contents.once('dom-ready', () => {
      try {
        contents.debugger.attach('1.3')
      } catch (err) {
        return reject(err as Error)
      }
      resolve()
    })
    contents.once('did-fail-load', (_e, code, desc) => reject(new Error(`${desc} (${code})`)))
  })
  const loaded = contents.loadURL(url)
  await ready
  // A browser dialog would stop everything, so every dialog is dismissed (6.1).
  contents.debugger.on('message', (_e, method, params) => {
    if (method === 'Page.javascriptDialogOpening') {
      void contents.debugger.sendCommand('Page.handleJavaScriptDialog', { accept: false }).catch(() => undefined)
      errors.push(`The deck opened a dialog: ${String((params as { message?: string }).message ?? '')}`)
    }
  })
  await contents.debugger.sendCommand('Page.enable')
  // Tests only: a fixed Math.random, so decks with random demos draw the same in the picture and the poster.
  const seed = process.env['SCISTAGE_TEST_RANDOM_SEED']
  if (seed) await contents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { let a = ${Number(seed) >>> 0}; Math.random = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } })()` })
  // The window cannot be bigger than the screen, so the page is told its size directly.
  await contents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: 1, mobile: false })
  await loaded.catch(() => undefined)

  return {
    win,
    js: <T>(expression: string): Promise<T> => contents.executeJavaScript(expression, true) as Promise<T>,
    cdp: (method, params = {}) => contents.debugger.sendCommand(method, params),
    errors,
    close: () => {
      try {
        if (contents.debugger.isAttached()) contents.debugger.detach()
      } catch {
        /* already gone */
      }
      if (!win.isDestroyed()) win.destroy()
      void part.clearStorageData().catch(() => undefined)
    }
  }
}

/**
 * Scrollbars take room from the page: a deck of scrolled pages would be captured narrower than the
 * import size. A user stylesheet (not in document.styleSheets, so never captured) hides them.
 */
const HIDE_SCROLLBARS = 'html, body { scrollbar-width: none !important; } ::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }'

/** Wait until the deck's own code has stopped changing the page, then a moment more (6.3 step 1). */
async function settle(h: Hidden): Promise<void> {
  await h.win.webContents.insertCSS(HIDE_SCROLLBARS, { cssOrigin: 'user' }).catch(() => undefined)
  await h.js('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true').catch(() => undefined)
  let last = ''
  const until = Date.now() + SETTLE_MS
  let quiet = 0
  while (Date.now() < until && quiet < 2) {
    const now = await h
      .js<string>('[document.documentElement.scrollHeight, document.querySelectorAll("*").length, document.body ? document.body.innerHTML.length : 0].join("/")')
      .catch(() => '')
    quiet = now === last ? quiet + 1 : 0
    last = now
    await sleep(250)
  }
  await sleep(250)
}

const KEYS: Record<string, { key: string; code: string; vk: number; text?: string }> = {
  Space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 }
}

async function press(h: Hidden, name: string): Promise<void> {
  const k = KEYS[name]!
  await h.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk, ...(k.text ? { text: k.text } : {}) })
  await h.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk })
}

/** Elements a deck's code reacts to by themselves; clicking them would run demos, not open or close things. */
const NOT_POKED = new Set(['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'A', 'CANVAS', 'VIDEO', 'AUDIO', 'IFRAME', 'LABEL'])
/** At most this many elements are clicked per slide, to keep the import quick. */
const MAX_CLICKS = 12

/**
 * Spec I4: the elements of slide i that listen for clicks, each clicked once (and once more, to see if it
 * toggles back). Found through the debugger's list of event listeners, so a card whose code added its
 * listener is found too. A click does not bubble, so a deck that moves on when clicked stays.
 */
async function clickInteractions(h: Hidden, i: number, states: () => Promise<ElementState[]>, quiet: () => Promise<number>): Promise<ClickInteraction[]> {
  const slide = (await h.cdp('Runtime.evaluate', { expression: `window.__ss.els[${i}]` })) as { result: { objectId?: string } }
  if (!slide.result.objectId) return []
  await h.cdp('DOM.getDocument', { depth: 0 })
  const found = (await h.cdp('DOMDebugger.getEventListeners', { objectId: slide.result.objectId, depth: -1 })) as { listeners: { type: string; backendNodeId?: number }[] }
  const nodes = [...new Set(found.listeners.filter((l) => l.type === 'click' && l.backendNodeId).map((l) => l.backendNodeId!))]
  const paths: string[] = []
  for (const backendNodeId of nodes) {
    const node = (await h.cdp('DOM.resolveNode', { backendNodeId })) as { object: { objectId?: string } }
    if (!node.object.objectId) continue
    const r = (await h.cdp('Runtime.callFunctionOn', { objectId: node.object.objectId, functionDeclaration: `function () { return ${JSON.stringify([...NOT_POKED])}.includes(this.tagName) ? null : window.__ss.pathIn(${i}, this) }`, returnByValue: true })) as { result: { value?: string | null } }
    const p = r.result.value
    if (typeof p === 'string' && p !== '') paths.push(p)
  }
  const out: ClickInteraction[] = []
  for (const path of paths.slice(0, MAX_CLICKS)) {
    const before = await states()
    if (!(await h.js<boolean>(`window.__ss.poke(${i}, ${JSON.stringify(path)})`))) continue
    await quiet()
    const after = await states()
    const diff = diffStates(before, after)
    if (!isStep(diff)) continue
    await h.js<boolean>(`window.__ss.poke(${i}, ${JSON.stringify(path)})`)
    await quiet()
    const back = diffStates(before, await states())
    out.push({ path, diff, toggles: isEmptyDiff(back) || !isStep(back) })
  }
  return out
}

/** Whether slide i has an element (not a button, link, form field or medium) with a click handler of its own. Looked up, never clicked. */
async function slideHasClickHandlers(h: Hidden, i: number): Promise<boolean> {
  try {
    await h.cdp('DOM.getDocument', { depth: 0 })
    const slide = (await h.cdp('Runtime.evaluate', { expression: `window.__ss.els[${i}]` })) as { result: { objectId?: string } }
    if (!slide.result.objectId) return false
    const found = (await h.cdp('DOMDebugger.getEventListeners', { objectId: slide.result.objectId, depth: -1 })) as { listeners: { type: string; backendNodeId?: number }[] }
    for (const backendNodeId of new Set(found.listeners.filter((l) => l.type === 'click' && l.backendNodeId).map((l) => l.backendNodeId!))) {
      const node = (await h.cdp('DOM.resolveNode', { backendNodeId })) as { object: { objectId?: string } }
      if (!node.object.objectId) continue
      const r = (await h.cdp('Runtime.callFunctionOn', { objectId: node.object.objectId, functionDeclaration: `function () { return !${JSON.stringify([...NOT_POKED])}.includes(this.tagName) && !!window.__ss.pathIn(${i}, this) }`, returnByValue: true })) as { result: { value?: boolean } }
      if (r.result.value) return true
    }
  } catch {
    // Unknown: treated as none, so the slide is not probed.
  }
  return false
}

/** Whether any slide has such a handler (the import dialog's quick look). */
async function hasClickHandlers(h: Hidden, slides: number): Promise<boolean> {
  for (let i = 0; i < slides; i++) if (await slideHasClickHandlers(h, i)) return true
  return false
}

interface PageSlide {
  index: number
  tag: string
  id?: string
  display: string
  box: { x: number; y: number; w: number; h: number }
  html: string
  tree: CapturedElementNode
  frame: FrameElement[]
  elements: CapturedSlide['elements']
  posters: { path: string; kind: 'canvas' | 'video' | 'frame'; data: string | null }[]
  posterBoxes: { path: string; screen: { x: number; y: number; w: number; h: number } }[]
  notes: string
  urls: string[]
  screen: { x: number; y: number; w: number; h: number }
  background: { color: string; image: string; gradient: string; own: string }
}

/** Read a resource, whatever it is addressed by. The page's network is on during an import (6.1). */
async function readUrl(url: string): Promise<{ bytes: Buffer; type: string }> {
  if (url.startsWith('file:')) return { bytes: await fs.readFile(fileURLToPath(url)), type: '' }
  if (url.startsWith('data:')) {
    const comma = url.indexOf(',')
    const head = url.slice(5, comma)
    const body = url.slice(comma + 1)
    return { bytes: head.endsWith(';base64') ? Buffer.from(decodeURIComponent(body), 'base64') : Buffer.from(decodeURIComponent(body), 'utf8'), type: head.replace(/;base64$/, '') }
  }
  const res = await net.fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return { bytes: Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type') ?? '' }
}

/** A tidy URL for the deck's own text: no query, no fragment, for a name only. */
const nameHint = (url: string): string => url.split(/[?#]/)[0]!

export async function captureHtmlDeck(file: string, o: ImportOptions): Promise<ImportResult> {
  const started = Date.now()
  const progress = o.onProgress ?? ((): void => undefined)
  // Where the time goes, by part of the import, for the report (measure before speeding anything up).
  const timings: Record<string, number> = {}
  let part = ''
  let partStart = Date.now()
  const begin = (name: string): void => {
    if (part) timings[part] = Math.round(((timings[part] ?? 0) + (Date.now() - partStart) / 1000) * 10) / 10
    part = name
    partStart = Date.now()
  }
  const say = (what: string): void => progress(what)
  const emit = o.onEvent ?? ((): void => undefined)
  const stepStart = new Map<ImportStep, number>()
  const start = (step: ImportStep): void => {
    stepStart.set(step, Date.now())
    emit({ kind: 'step', step, state: 'start' })
  }
  const done = (step: ImportStep, note?: string): void => {
    const t = stepStart.has(step) ? `${((Date.now() - stepStart.get(step)!) / 1000).toFixed(1)} s` : undefined
    emit({ kind: 'step', step, state: 'done', note: note ?? t })
  }
  const stopped = (): void => {
    if (o.signal?.aborted) throw new Error(CANCELED)
  }
  const design = o.design ?? DEFAULT_DESIGN_SIZE
  const url = pathToFileURL(file).href
  const outDir = o.outDir
  const importDir = join(outDir, '.scistage', 'import')
  const assetsDir = join(outDir, 'assets')

  let h: Hidden | null = null
  // Cancel closes the hidden window at once: whatever the import waits on then fails and it ends.
  const onAbort = (): void => h?.close()
  o.signal?.addEventListener('abort', onAbort)
  try {
    stopped()
    await fs.mkdir(importDir, { recursive: true })
    await fs.mkdir(assetsDir, { recursive: true })

    // ---- step 1 and 2 at the design size: find the slides and decide the size ----
    begin('opening and sizing')
    say('Opening the deck')
    start('open')
    h = await openHidden(design, url)
    await settle(h)
    await h.js(PAGE_SCRIPT)
    done('open')
    start('find')
    let found = await h.js<{ how: string; n: number }>('window.__ss.find()')
    if (found.n === 0) return { ok: false, error: 'No slides could be found in this file. It may not be a slide deck.' }
    const info = await h.js<{ title: string; hasGo: boolean; rem: number }>('window.__ss.info()')
    const atDesign = await h.js<{ framework: { width: number; height: number } | null; layout: { width: number; height: number } }>('window.__ss.size()')
    // A second window size tells a fixed stage (same layout size) from a deck that follows the window.
    const other = design.width === 1280 ? { width: 1600, height: 900 } : { width: 1280, height: 720 }
    await h.cdp('Emulation.setDeviceMetricsOverride', { width: other.width, height: other.height, deviceScaleFactor: 1, mobile: false })
    await sleep(500)
    await h.js('window.__ss.find()')
    const atOther = await h.js<{ layout: { width: number; height: number } }>('window.__ss.size()')
    const { size, responsive } = chooseSize({ framework: atDesign.framework, atDesign: atDesign.layout, atOther: atOther.layout }, design)
    h.close()
    h = null

    // ---- a clean start at the chosen size ----
    say(`Reading the deck at ${size.width} × ${size.height}`)
    h = await openHidden(size, url)
    await settle(h)
    await h.js(PAGE_SCRIPT)
    found = await h.js<{ how: string; n: number }>('window.__ss.find()')
    // Spec I 9: a SciStage export's elements as written, read before the deck's code or our walk changes anything.
    const sourceElements = o.sourceText !== undefined ? await h.js<{ elements: Record<string, string>; roots?: Record<string, string[]> }>(`window.__ss.sourceElements(${JSON.stringify(o.sourceText)})`) : undefined
    await h.js('window.__ss.prep()')
    await sleep(300)
    let source = await h.js<{ ok: boolean; error?: string }>(`window.__ss.readSource(${o.sourceText !== undefined ? JSON.stringify(o.sourceText) : ''})`)
    const n = found.n
    done('find', `${n} slides · ${foundHow(found.how)}`)
    stopped()

    /**
     * Load the deck again from the beginning. A deck keeps its own counter, and pressing Next moves it:
     * after trying the keys, and after walking the whole deck once, only a fresh load puts the deck and
     * what we know about it back in step.
     */
    const restart = async (): Promise<void> => {
      // loadURL, not reload: a deck that writes the slide number into the address (reveal's hash, and
      // hand-written decks that do the same) would otherwise come back on the slide it ended on.
      await h!.win.webContents.loadURL(url)
      // The size the page is told is set on the window's page, so it has to be set again after a load.
      await h!.cdp('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: 1, mobile: false })
      await settle(h!)
      await h!.js(PAGE_SCRIPT)
      await h!.js('window.__ss.find()')
      await h!.js('window.__ss.prep()')
      await sleep(300)
      source = await h!.js<{ ok: boolean; error?: string }>(`window.__ss.readSource(${o.sourceText !== undefined ? JSON.stringify(o.sourceText) : ''})`)
    }

    const states = async (i: number): Promise<ElementState[]> => JSON.parse(await h!.js<string>(`JSON.stringify(window.__ss.states(${i}, ${size.width}, ${size.height}))`)) as ElementState[]
    const current = (): Promise<number> => h!.js<number>('window.__ss.current()')
    /** Wait until the deck has stopped moving, so what is read is what the slide settles on. */
    const quiet = (): Promise<number> => h!.js<number>(`window.__ss.quiet(${QUIET_MS})`)

    // ---- which key moves the deck on (6.3 step 3) ----
    const twoWalks = o.twoWalks ?? process.env['SCISTAGE_IMPORT_TWO_WALKS'] === '1'
    begin('finding the key')
    say('Looking for the clicks of the deck')
    start('capture')
    let driven = 'direct'
    if (twoWalks) {
      await h.js('window.__ss.goto(0)')
      await quiet()
      for (const key of ['Space', 'ArrowRight']) {
        const before = await states(0)
        await press(h, key)
        await sleep(400)
        const at = await current()
        const after = await states(at < 0 ? 0 : at)
        if (at !== 0 || isStep(diffStates(before, after))) {
          driven = key
          break
        }
      }
    }

    const steps: (StepDiff[] | null)[] = new Array<StepDiff[] | null>(n).fill(null)
    const pageSlides: PageSlide[] = []
    const shots: Buffer[] = []
    const clicks: ClickInteraction[][] = []
    const noSteps: number[] = []
    /** Slides whose click interactions were not looked at: the deck did something else the second time. */
    const notProbed: number[] = []
    /** The slide at this moment: its HTML, styles and posters, and its picture (the whole window, which is the slide's frame at the import size). */
    const take = async (i: number): Promise<void> => {
      pageSlides[i] = JSON.parse(await h!.js<string>(`JSON.stringify(window.__ss.capture(${i}, ${size.width}, ${size.height}))`)) as PageSlide
      // Fixed parts outside the slide (counters, progress bars, hints) are hidden for the picture only:
      // they become SciStage's own controls, not part of the slide (6.4).
      await h!.js(`window.__ss.hideChrome(${i})`)
      // The clip is in page coordinates, so a deck that scrolls from slide to slide needs its scroll position.
      const at = await h!.js<{ x: number; y: number }>('({ x: window.scrollX, y: window.scrollY })')
      const clip = { x: at.x, y: at.y, width: size.width, height: size.height, scale: 1 }
      // optimizeForSpeed: still lossless PNG, about 3× quicker to make, about 2× bigger; only for the check.
      const shot = (await h!.cdp('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, clip, captureBeyondViewport: false })) as { data: string }
      await h!.js('window.__ss.showChrome()')
      shots[i] = Buffer.from(shot.data, 'base64')
      if (o.onEvent) {
        const small = nativeImage.createFromBuffer(shots[i]!).resize({ width: 192, quality: 'good' })
        emit({ kind: 'thumb', index: i, total: n, png: small.toDataURL() })
      }
    }

    if (twoWalks) {
      // The way before one walk (kept for one release, to compare): record the clicks, then walk again to capture.
      /**
       * Steps, by walking the deck as a presenter does: press Next and watch. A deck is not asked to jump
       * to a slide, because a deck that keeps its own counter (every hand-written one does) would then
       * show one slide while counting another.
       */
      if (driven === 'direct') {
        // No key moves this deck on (a scrolling page): every slide is shown at once, so there are no steps.
        for (let i = 0; i < n; i++) steps[i] = []
      } else {
        begin('recording clicks')
        say('Following the clicks of the deck')
        await restart()
        await h.js('window.__ss.goto(0)')
        await quiet()
        let at = await current()
        if (at < 0) at = 0
        steps[at] = []
        let before = await states(at)
        let dead = 0
        for (let p = 0; p < MAX_PRESSES * n; p++) {
          await press(h, driven)
          // How things came in (spec I 8), read while the transitions run, alongside the wait for them to end.
          const [ran] = await Promise.all([
            h.js<string>(`window.__ss.transitions(${at}).then((r) => JSON.stringify(r))`).then((t) => JSON.parse(t) as Record<string, TransitionRan>).catch((): Record<string, TransitionRan> => ({})),
            quiet()
          ])
          const now = await current()
          if (now !== at && now >= 0) {
            at = now
            steps[at] = steps[at] ?? []
            before = await states(at)
            dead = 0
            continue
          }
          const after = await states(at)
          const d = diffStates(before, after)
          before = after
          if (isStep(d)) {
            // Only for what the press showed or hid: a transition elsewhere (a hover, a clock) says nothing.
            const mine = Object.fromEntries(Object.entries(ran).filter(([path]) => d.shown.includes(path) || d.hidden.includes(path)))
            if (Object.keys(mine).length > 0) d.ran = mine
            steps[at]!.push(d)
            dead = 0
          } else if (++dead >= DEAD_PRESSES) break
          stopped()
        }
      }

      begin('capturing slides')
      // ---- step 4: capture every slide at its last step, walking the deck again from the start ----
      if (driven !== 'direct') {
        await restart()
        await h.js('window.__ss.goto(0)')
        await quiet()
      }
      for (let i = 0; i < n; i++) {
        stopped()
        say(`Reading slide ${i + 1} of ${n}`)
        emit({ kind: 'count', step: 'capture', done: i, total: n })
        const want = steps[i]
        if (want === null) noSteps.push(i)
        if (driven === 'direct') {
          await h.js(`window.__ss.goto(${i})`)
          await quiet()
          await h.js(`window.__ss.showAll(${i})`)
          await quiet()
        } else {
          if ((await current()) !== i) {
            // The walk and the deck disagree (a deck that jumps, or a slide it never showed):
            // ask it for the slide and reveal its steps by hand.
            await h.js(`window.__ss.goto(${i})`)
            await quiet()
          }
          if (want && want.length > 0) {
            for (let p = 0; p < want.length; p++) {
              await press(h, driven)
              await quiet()
            }
          }
          if ((await current()) !== i) {
            await h.js(`window.__ss.goto(${i})`)
            await quiet()
            await h.js(`window.__ss.showAll(${i})`)
            await quiet()
          } else if (want === null) {
            await h.js(`window.__ss.showAll(${i})`)
            await quiet()
          }
        }
        const cap = JSON.parse(await h.js<string>(`JSON.stringify(window.__ss.capture(${i}, ${size.width}, ${size.height}))`)) as PageSlide
        pageSlides.push(cap)
        // The whole window, which is the slide's frame at the import size: what the check compares against.
        // Fixed parts outside the slide (counters, progress bars, hints) are hidden for the picture only:
        // they become SciStage's own controls, not part of the slide (6.4).
        await h.js(`window.__ss.hideChrome(${i})`)
        // The clip is in page coordinates, so a deck that scrolls from slide to slide needs its scroll position.
        const at = await h.js<{ x: number; y: number }>('({ x: window.scrollX, y: window.scrollY })')
        const clip = { x: at.x, y: at.y, width: size.width, height: size.height, scale: 1 }
        // optimizeForSpeed: still lossless PNG, about 3× quicker to make, about 2× bigger.
        const shot = (await h.cdp('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, clip, captureBeyondViewport: false })) as { data: string }
        await h.js('window.__ss.showChrome()')
        shots.push(Buffer.from(shot.data, 'base64'))
        if (o.onEvent) {
          const small = nativeImage.createFromBuffer(shots[shots.length - 1]!).resize({ width: 192, quality: 'good' })
          emit({ kind: 'thumb', index: i, total: n, png: small.toDataURL() })
        }
        // Spec I4: what clicking things on the slide does (recorded for A3 triggers), after its picture is taken.
        clicks[i] = await clickInteractions(h, i, () => states(i), quiet).catch(() => [])
        // One more press moves on to the next slide, as a presenter would.
        if (driven !== 'direct' && i < n - 1) {
          for (let p = 0; p < 3 && (await current()) === i; p++) {
            await press(h, driven)
            await quiet()
          }
        }
      }

    } else {
      /**
       * One walk, as a presenter does: press Next and watch. A deck is not asked to jump to a slide,
       * because a deck that keeps its own counter (every hand-written one does) would then show one
       * slide while counting another. Each slide is taken on arrival and again after every press that
       * changes it, so the last picture is its last step: only the next press says that it was the last.
       * The walk starts on the page as it was loaded, and its first presses find the key (6.3 step 3).
       */
      await h.js('window.__ss.goto(0)')
      await quiet()
      let at = await current()
      if (at < 0) at = 0
      /** Slides with something that reacts to a click (looked up, not clicked): probed in a second pass. */
      const withHandlers: number[] = []
      const arrive = async (i: number): Promise<void> => {
        say(`Reading slide ${i + 1} of ${n}`)
        emit({ kind: 'count', step: 'capture', done: i, total: n })
        steps[i] = steps[i] ?? []
        if (!pageSlides[i]) {
          await take(i)
          if (await slideHasClickHandlers(h!, i)) withHandlers.push(i)
        }
      }
      await arrive(at)
      let before = await states(at)
      /** One press: did it move to another slide, show or hide something on this one (a step), or nothing? */
      const pressOnce = async (key: string): Promise<'moved' | 'step' | 'none'> => {
        await press(h!, key)
        // How things came in (spec I 8), read while the transitions run, alongside the wait for them to end.
        const [ran] = await Promise.all([
          h!.js<string>(`window.__ss.transitions(${at}).then((r) => JSON.stringify(r))`).then((t) => JSON.parse(t) as Record<string, TransitionRan>).catch((): Record<string, TransitionRan> => ({})),
          quiet()
        ])
        const now = await current()
        if (now !== at && now >= 0) {
          at = now
          await arrive(at)
          before = await states(at)
          return 'moved'
        }
        const after = await states(at)
        const d = diffStates(before, after)
        before = after
        if (!isStep(d)) return 'none'
        // Only for what the press showed or hid: a transition elsewhere (a hover, a clock) says nothing.
        const mine = Object.fromEntries(Object.entries(ran).filter(([path]) => d.shown.includes(path) || d.hidden.includes(path)))
        if (Object.keys(mine).length > 0) d.ran = mine
        steps[at]!.push(d)
        await take(at)
        return 'step'
      }
      for (const key of ['Space', 'ArrowRight']) {
        if ((await pressOnce(key)) !== 'none') {
          driven = key
          break
        }
      }
      begin('capturing slides')
      if (driven === 'direct') {
        // No key moves this deck on (a scrolling page): every slide is shown at once, so there are no steps.
        for (let i = 0; i < n; i++) {
          stopped()
          say(`Reading slide ${i + 1} of ${n}`)
          emit({ kind: 'count', step: 'capture', done: i, total: n })
          steps[i] = []
          await h.js(`window.__ss.goto(${i})`)
          await quiet()
          await h.js(`window.__ss.showAll(${i})`)
          await quiet()
          await take(i)
          clicks[i] = await clickInteractions(h, i, () => states(i), quiet).catch(() => [])
        }
      } else {
        say('Reading the slides and their clicks')
        let dead = 0
        for (let p = 0; p < MAX_PRESSES * n; p++) {
          if ((await pressOnce(driven)) !== 'none') dead = 0
          else if (++dead >= DEAD_PRESSES) break
          stopped()
        }
      }

      // Slides the walk never reached (a deck that jumps): asked for directly, with their steps revealed by hand.
      for (let i = 0; i < n; i++) {
        if (pageSlides[i]) continue
        noSteps.push(i)
        await h.js(`window.__ss.goto(${i})`)
        await quiet()
        await h.js(`window.__ss.showAll(${i})`)
        await quiet()
        await take(i)
        if (await slideHasClickHandlers(h, i)) withHandlers.push(i)
      }

      // Spec I4: what clicking things does, probed last, at each slide's last step, in a second pass
      // only for the slides that have click handlers (probing can leave things changed).
      if (driven !== 'direct' && withHandlers.length > 0) {
        say('Trying what clicks on slide objects do')
        await restart()
        await h.js('window.__ss.goto(0)')
        await quiet()
        const wanted = new Set(withHandlers)
        let i = await current()
        let guard = MAX_PRESSES * n
        while (wanted.size > 0 && i >= 0 && guard-- > 0) {
          stopped()
          const k = steps[i]?.length ?? 0
          let same = true
          for (let s = 0; s < k; s++) {
            await press(h, driven)
            await quiet()
            if ((await current()) !== i) {
              same = false
              break
            }
          }
          if (wanted.has(i)) {
            wanted.delete(i)
            if (same) clicks[i] = await clickInteractions(h, i, () => states(i), quiet).catch(() => [])
            else notProbed.push(i)
            if (wanted.size === 0) break
          }
          if (!same) {
            i = await current()
            continue
          }
          // On to the next slide; a press that still changes this one means the deck has more steps this time.
          const was = await states(i)
          await press(h, driven)
          await quiet()
          const now = await current()
          if (now === i) {
            if (clicks[i] && isStep(diffStates(was, await states(i)))) {
              delete clicks[i]
              notProbed.push(i)
            }
            for (let p = 0; p < 3 && (await current()) === i; p++) {
              await press(h, driven)
              await quiet()
            }
          }
          i = await current()
        }
        notProbed.push(...wanted)
      }
    }
    const pressCount = steps.reduce((t, s) => t + (s?.length ?? 0), 0)
    emit({ kind: 'count', step: 'capture', done: n, total: n })
    done('capture', `${n} slides · ${pressCount} ${pressCount === 1 ? 'click' : 'clicks'}`)

    // ---- the CSS, after the scripts ran (3.3) ----
    emit({ kind: 'count', step: 'capture', done: n, total: n })
    done('capture')
    start('copy')
    begin('stylesheets')
    say('Reading the stylesheets')
    const sheets = (await h.js<{ sheets: { href: string; media: string; text: string | null; owner: string }[]; rem: number; base: string }>('window.__ss.css()')) as { sheets: { href: string; media: string; text: string | null; owner: string }[]; rem: number; base: string }
    const scriptList = await h.js<{ src: string | null; id: string | null; type: string; text: string | null }[]>('window.__ss.scripts()')
    const removedIds = await h.js<string[]>('window.__ss.removedIds()')
    const pageErrors = [...h.errors]
    h.close()
    h = null

    // ---- resources: every address becomes a file in the deck folder (6.3 step 6) ----
    const resources: CapturedResource[] = []
    const copied = new Map<string, string>()
    const taken = new Set<string>()
    /** `always`: a data: address on an element (img src, video poster) becomes a file however small, so it can be a picture object. */
    /** Files read ahead, several at a time; bring() still names and writes them one by one, in order, so names stay the same. */
    const prefetched = new Map<string, ReturnType<typeof readUrl>>()
    async function bring(rawUrl: string, kindHint?: CapturedResource['kind'], always = false): Promise<string | null> {
      const key = rawUrl
      if (copied.has(key)) return copied.get(key)!
      const isData = rawUrl.startsWith('data:')
      if (isData && !always && rawUrl.length <= DATA_URL_LIMIT) return null // small enough to stay where it is
      const dataType = isData ? (/^data:([^;,]*)/.exec(rawUrl)?.[1] ?? '') : ''
      const kind = kindHint ?? (isData ? (dataType.startsWith('image/') ? 'image' : dataType.startsWith('font/') ? 'font' : /^(video|audio)\//.test(dataType) ? 'media' : 'other') : resourceKind(nameHint(rawUrl)))
      // Flat in assets/: an asset reference in a deck is a file directly inside assets/ (AssetRef).
      const folder = ''
      try {
        const { bytes, type } = await (prefetched.get(rawUrl) ?? readUrl(rawUrl))
        const ext = rawUrl.startsWith('data:') ? `.${(type.split('/')[1] ?? 'bin').replace(/[^\w]/g, '')}` : ''
        const name = assetName(rawUrl.startsWith('data:') ? `inline${ext}` : nameHint(rawUrl), taken, `file${ext}`)
        const rel = posix.join('assets', folder, name)
        await fs.mkdir(join(outDir, dirname(rel)), { recursive: true })
        await fs.writeFile(join(outDir, rel), bytes)
        resources.push({ url: rawUrl, file: rel, kind, bytes: bytes.length })
        copied.set(key, rel)
        return rel
      } catch (err) {
        resources.push({ url: rawUrl, file: null, kind, bytes: 0, error: (err as Error).message })
        copied.set(key, rawUrl)
        return null
      }
    }

    // ---- stylesheets, one by one, each rewritten against its own address (rule 4) ----
    const cssParts: string[] = []
    const docParts: string[] = []
    const sheetsRead = sheets.sheets.filter((s) => s.text !== null).length
    const fetched: string[] = []
    const sheetFailed: { url: string; error: string }[] = []
    const cssUrls = new Set<string>()

    const resolveAgainst = (base: string) => (u: string): string => {
      try {
        return new URL(u, base).href
      } catch {
        return u
      }
    }
    async function addSheet(text: string, base: string, media: string, depth: number): Promise<void> {
      const r = rewriteDeckCss(text, { size, resolveUrl: resolveAgainst(base) })
      for (const u of r.urls) cssUrls.add(u)
      // @import first, as CSS orders it, each against its own address.
      for (const imp of r.imports) {
        if (depth >= 3) continue
        const abs = resolveAgainst(base)(imp)
        try {
          const { bytes } = await readUrl(abs)
          fetched.push(abs)
          await addSheet(bytes.toString('utf8'), abs, '', depth + 1)
        } catch (err) {
          sheetFailed.push({ url: abs, error: (err as Error).message })
        }
      }
      if (r.docCss.trim() !== '') docParts.push(r.docCss)
      if (r.css.trim() === '') return
      // A sheet with its own media attribute keeps it, unless it depends on the size (decided already).
      cssParts.push(media && !/\b(width|height|aspect-ratio|orientation|resolution)\b/i.test(media) && !/^(all|screen)$/i.test(media.trim()) ? `@media ${media} {\n${r.css}}\n` : r.css)
    }
    for (const sh of sheets.sheets) {
      const base = sh.href || url
      if (sh.text !== null) {
        await addSheet(sh.text, base, sh.media, 0)
        continue
      }
      try {
        const { bytes } = await readUrl(sh.href)
        fetched.push(sh.href)
        await addSheet(bytes.toString('utf8'), base, sh.media, 0)
      } catch (err) {
        sheetFailed.push({ url: sh.href, error: (err as Error).message })
      }
    }

    begin('copying resources')
    say('Copying pictures, fonts and code')
    const ahead = [...new Set([...cssUrls, ...pageSlides.flatMap((p) => p.urls)])].filter((u) => !u.startsWith('data:'))
    let next = 0
    const reader = async (): Promise<void> => {
      while (next < ahead.length) {
        const u = ahead[next++]!
        const p = readUrl(u)
        p.catch(() => undefined)
        prefetched.set(u, p)
        await p.catch(() => undefined)
      }
    }
    void Promise.all(Array.from({ length: READ_AHEAD }, reader))
    for (const u of cssUrls) await bring(u)
    for (const s of pageSlides) for (const u of s.urls) await bring(u, undefined, u.startsWith('data:'))

    /** Every address that was copied, longest first, so a shorter one never cuts a longer one in half. */
    const intoAssets = (text: string): string => {
      let out = text
      for (const u of [...copied.keys()].sort((a, b) => b.length - a.length)) {
        const rel = copied.get(u)!
        if (rel === u || !out.includes(u)) continue
        out = out.split(u).join(rel)
      }
      return out
    }

    const scripts: CapturedScript[] = []
    for (const s of scriptList) {
      if (s.src) {
        const rel = await bring(s.src, 'script')
        scripts.push({ file: rel, src: s.src, type: s.type || undefined, ...(s.id ? { id: s.id } : {}) })
      } else scripts.push({ file: null, text: s.text ?? '', type: s.type || undefined, ...(s.id ? { id: s.id } : {}) })
    }

    // ---- posters, and the addresses inside each slide's HTML ----
    const frames: FrameElement[][] = []
    const frameKey = new Map<string, number>()
    const slides: CapturedSlide[] = []
    for (let i = 0; i < pageSlides.length; i++) {
      const p = pageSlides[i]!
      const shotName = `slide-${String(i + 1).padStart(2, '0')}.png`
      await fs.writeFile(join(importDir, shotName), shots[i]!)
      const whole = nativeImage.createFromBuffer(shots[i]!)

      const posters: CapturedSlide['posters'] = []
      for (const poster of p.posters) {
        const box = p.posterBoxes.find((b) => b.path === poster.path)
        const name = assetName(`poster-${i + 1}-${poster.path.replace(/\//g, '-') || '0'}.png`, taken)
        const rel = posix.join('assets', name)
        try {
          if (poster.data) {
            await fs.writeFile(join(outDir, rel), Buffer.from(poster.data.slice(poster.data.indexOf(',') + 1), 'base64'))
          } else if (box) {
            // Not readable (a tainted canvas, a video that would not draw, an embedded page): cut it out of the screenshot.
            const cut = whole.crop({ x: Math.max(0, Math.round(box.screen.x)), y: Math.max(0, Math.round(box.screen.y)), width: Math.max(1, Math.round(box.screen.w)), height: Math.max(1, Math.round(box.screen.h)) })
            await fs.writeFile(join(outDir, rel), cut.toPNG())
          } else continue
          posters.push({ path: poster.path, kind: poster.kind, file: rel })
        } catch (err) {
          resources.push({ url: `poster ${poster.kind} on slide ${i + 1}`, file: null, kind: 'image', bytes: 0, error: (err as Error).message })
        }
      }

      // Addresses point into assets/ (6.3 step 6).
      let html = intoAssets(p.html)
      // Inline styles get the same unit rewrite as the stylesheet (3.3 rule 2). DOM serialization always
      // quotes attributes with ", and escapes any " inside, so this matches whole values.
      html = html.replace(/style="([^"]*)"/g, (_all, value: string) => `style="${rewriteUnits(mapUrls(value, (u) => copied.get(u) ?? u))}"`)
      // The posters have no address of their own yet: give each the file written above.
      html = html.replace(/<img\b[^>]*>/g, (tag) => {
        const m = /data-ss-path="([^"]*)"/.exec(tag)
        if (!m) return tag
        const poster = posters.find((x) => x.path === m[1])
        return poster ? tag.replace(/^<img/, `<img src="${poster.file}"`) : tag
      })

      // The tree gets the same addresses and posters as the HTML.
      const fixTree = (n: CapturedNode): CapturedNode => {
        if (typeof n === 'string') return n
        const attrs: Record<string, string> = {}
        for (const [k, v] of Object.entries(n.attrs)) attrs[k] = k === 'style' ? rewriteUnits(mapUrls(intoAssets(v), (u) => u)) : intoAssets(v)
        const poster = n.tag === 'img' && attrs['data-ss-path'] !== undefined ? posters.find((x) => x.path === attrs['data-ss-path']) : undefined
        if (poster) attrs['src'] = poster.file
        return { ...n, attrs, ...(n.outer ? { outer: intoAssets(n.outer) } : {}), children: n.children.map(fixTree) }
      }
      const tree = fixTree(p.tree) as CapturedElementNode
      const frame = p.frame.map((f) => (f.style ? { ...f, style: rewriteUnits(mapUrls(intoAssets(f.style), (u) => u)) } : f))
      const key = JSON.stringify(frame)
      if (!frameKey.has(key)) {
        frameKey.set(key, frames.length)
        frames.push(frame)
      }
      slides.push({
        index: i,
        html,
        tree,
        tag: p.tag,
        ...(p.id ? { id: p.id } : {}),
        display: p.display,
        box: p.box,
        frame: frameKey.get(key)!,
        steps: steps[i] ?? null,
        ...(clicks[i] && clicks[i]!.length > 0 ? { clicks: clicks[i] } : {}),
        elements: p.elements,
        notes: p.notes,
        screenshot: posix.join('.scistage', 'import', shotName),
        posters
      })
    }

    begin('')
    done('copy', `${resources.filter((r) => r.file !== null).length} files`)
    // ---- the whole thing, plus the report ----
    const report: ImportReport = {
      slides: slides.length,
      steps: slides.reduce((t, s) => t + (s.steps?.length ?? 0), 0),
      slidesWithoutSteps: noSteps,
      ...(notProbed.length > 0 ? { clicksNotProbed: [...new Set(notProbed)].sort((a, b) => a - b) } : {}),
      elements: slides.reduce((t, s) => t + s.elements.length, 0),
      madeByCode: slides.reduce((t, s) => t + s.elements.filter((e) => e.madeByCode).length, 0),
      canvases: slides.reduce((t, s) => t + s.posters.filter((x) => x.kind === 'canvas').length, 0),
      videos: slides.reduce((t, s) => t + s.posters.filter((x) => x.kind === 'video').length, 0),
      iframes: slides.reduce((t, s) => t + s.elements.filter((e) => e.tag === 'iframe' || e.tag === 'embed' || e.tag === 'object').length, 0),
      resources: { copied: resources.filter((r) => r.file !== null).length, failed: resources.filter((r) => r.file === null).map((r) => ({ url: r.url, error: r.error ?? 'unknown' })) },
      stylesheets: { read: sheetsRead, fetched, failed: sheetFailed },
      scripts: scripts.length,
      notes: slides.filter((s) => s.notes !== '').length,
      pageErrors: source.ok ? pageErrors : [...pageErrors, `The file could not be read a second time to tell apart what the deck's code made: ${source.error ?? ''}`],
      seconds: (Date.now() - started) / 1000,
      timings
    }
    const deck: CapturedDeck = {
      format: 'scistage-captured-deck',
      version: 1,
      source: { file, title: info.title || 'Imported deck', how: found.how, driven },
      size,
      responsive,
      rem: sheets.rem || info.rem,
      frames,
      slides,
      css: { slide: intoAssets(cssParts.join('\n')), doc: intoAssets(docParts.join('\n')) },
      scripts,
      removedIds,
      ...(sourceElements ? { sourceElements } : {}),
      resources,
      report
    }

    await fs.copyFile(file, join(importDir, 'original.html')).catch(() => undefined)
    const jsonFile = join(importDir, 'captured.json')
    await fs.writeFile(jsonFile, JSON.stringify(deck, null, 1))
    const reportFile = join(outDir, '.scistage', 'import-report.html')
    await fs.writeFile(reportFile, reportHtml(deck))
    say('Done')
    return { ok: true, deck, jsonFile, reportFile }
  } catch (err) {
    return { ok: false, error: o.signal?.aborted ? CANCELED : (err as Error).message }
  } finally {
    o.signal?.removeEventListener('abort', onAbort)
    h?.close()
  }
}

// ---- before the import: what is in the file, and how it looks at each window size ----------------

export type ProbeResult =
  | {
      ok: true
      title: string
      slides: number
      /** How the slides were found, in words. */
      how: string
      /** Elements that look like build-ups (fragments, steps): the deck probably has clicks. */
      clicks: boolean
      /** Something on a slide (not a button, link or form field) has a click handler: it may open or change when clicked. */
      pressable: boolean
      canvases: number
      videos: number
      /** The slides follow the window, so a design size has to be picked. */
      responsive: boolean
      /** A fixed deck's own size, or the recommended one. */
      size: { width: number; height: number }
      /** For a responsive deck: slide 1 at each offered size (PNG data URL) and how many slides overflow there. */
      previews: { width: number; height: number; png: string; overflow: number }[]
    }
  | { ok: false; error: string }

/**
 * A quick look at a deck for the import dialog (a few seconds): open it once in the same closed window as
 * the import, find the slides, tell a fixed stage from a deck that fills the window, and for the latter
 * draw slide 1 at each offered size and count the slides whose content runs out of the slide there.
 */
export async function probeHtmlDeck(file: string, signal?: AbortSignal): Promise<ProbeResult> {
  const url = pathToFileURL(file).href
  let h: Hidden | null = null
  const onAbort = (): void => h?.close()
  signal?.addEventListener('abort', onAbort)
  try {
    const design = DEFAULT_DESIGN_SIZE
    h = await openHidden(design, url)
    await settle(h)
    await h.js(PAGE_SCRIPT)
    const found = await h.js<{ how: string; n: number }>('window.__ss.find()')
    if (found.n === 0) return { ok: false, error: 'No slides could be found in this file. It may not be a slide deck.' }
    const info = await h.js<{ title: string }>('window.__ss.info()')
    const kinds = await h.js<{ canvases: number; videos: number; clicks: boolean }>('window.__ss.probe()')
    const pressable = await hasClickHandlers(h, found.n)
    const atDesign = await h.js<{ framework: { width: number; height: number } | null; layout: { width: number; height: number } }>('window.__ss.size()')
    const sizeAt = async (w: { width: number; height: number }): Promise<void> => {
      await h!.cdp('Emulation.setDeviceMetricsOverride', { width: w.width, height: w.height, deviceScaleFactor: 1, mobile: false })
      await sleep(500)
      await h!.js('window.__ss.find()')
      await h!.js(`window.__ss.quiet(${QUIET_MS})`)
    }
    await sizeAt({ width: 1280, height: 720 })
    const atOther = await h.js<{ layout: { width: number; height: number } }>('window.__ss.size()')
    const { size, responsive } = chooseSize({ framework: atDesign.framework, atDesign: atDesign.layout, atOther: atOther.layout }, design)
    const previews: { width: number; height: number; png: string; overflow: number }[] = []
    if (responsive) {
      for (const d of DESIGN_SIZES) {
        if (signal?.aborted) throw new Error(CANCELED)
        await sizeAt(d)
        const shot = (await h.cdp('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: d.width, height: d.height, scale: 1 }, captureBeyondViewport: false })) as { data: string }
        const png = nativeImage.createFromBuffer(Buffer.from(shot.data, 'base64')).resize({ width: 400, quality: 'good' }).toDataURL()
        const overflow = await h.js<number>('window.__ss.overflow()')
        previews.push({ width: d.width, height: d.height, png, overflow })
      }
    }
    return { ok: true, title: info.title || '', slides: found.n, how: foundHow(found.how), clicks: kinds.clicks, pressable, canvases: kinds.canvases, videos: kinds.videos, responsive, size, previews }
  } catch (err) {
    return { ok: false, error: signal?.aborted ? CANCELED : (err as Error).message }
  } finally {
    signal?.removeEventListener('abort', onAbort)
    h?.close()
  }
}

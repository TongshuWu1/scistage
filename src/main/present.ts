import { BrowserWindow, ipcMain, screen, shell, type NativeImage, type WebContents } from 'electron'
import log from 'electron-log/main'
import { join } from 'node:path'
import { parseDeck, type Deck } from '../core/schema'
import { applyIntent, parseIntent, type PresentState } from '../core/present'
import { closePlayerDocument, fixtureDocument, openPlayerDocument } from './player'
import { parseCodeProblem, type CodeProblem } from '../core/deckRuntime'
import { showPage, type SlideMarkup } from './exportHtml'
import { isExternalLink } from '../core/links'

/** What a window shows during a slide show: the slides for the audience, or the presenter's view with notes. */
export type PresentRole = 'audience' | 'presenter'

interface Session {
  deck: Deck
  /** The deck as text, handed once to each extra window when it opens. It does not change while presenting. */
  json: string
  state: PresentState
  /** What the main (editor) window shows. With two screens it is the presenter view. */
  mainRole: PresentRole
  /** Extra windows: the audience window on the second screen, or the presenter window opened with Alt+P. */
  audience: BrowserWindow | null
  presenter: BrowserWindow | null
  /** Frames opened for the deck's code (spec I3), closed when the show ends. */
  players: string[]
  /** What went wrong in the deck's code during this show, newest last, for the presenter view's corner. */
  codeErrors: CodeProblem[]
  /** The presenter's Now, drawn from the audience's own pictures (cleanup C3.3). */
  mirror: Mirror | null
}

/**
 * The presenter's "Now" on a deck with code (cleanup C3.3): pictures of the audience's window, so the speaker sees
 * what the deck's code draws without a second live copy of it running. Frames come only when the audience's page
 * paints; when nothing has come for a while, the page is asked for one picture, and when even that fails (a window
 * that doesn't paint, such as one fully covered on some systems), the presenter view says the preview is paused.
 */
interface Mirror {
  from: WebContents
  to: WebContents
  /** Width of the presenter's preview, in device pixels: frames are made this small before they cross processes. */
  width: number
  lastSent: number
  lastFrame: number
  pending: NativeImage | null
  timer: ReturnType<typeof setTimeout> | null
  watch: ReturnType<typeof setInterval>
  /** For the log: frames sent since the last line, and how many of those were asked for. */
  count: { painted: number; asked: number; paused: number; since: number }
  paused: boolean
  /** Where the slide is in the audience's window (CSS pixels), measured again every half second. */
  rect: { x: number; y: number; w: number; h: number; vw: number } | null
  /** The audience page's animation frames so far, for the log: shows whether the preview slows the show down. */
  raf: number | null
}

/** At most this many pictures a second go to the presenter view. */
const MIRROR_FPS = 15
/** After this long with no frame, the audience's page is asked for one picture. */
const MIRROR_STILL_MS = 1000

/**
 * The page a deck's code runs in: the exported page of spec I6 (one frame chain, light DOM), built from the
 * slides as the show window's renderer drew them. Tests may swap in a fixture (SCISTAGE_PLAYER_FIXTURE).
 * Null: no page could be built; then the show draws the deck as usual, with posters on canvases, and the code does not run.
 */
async function playerDocument(deck: Deck, slides: unknown): Promise<string | null> {
  return (await fixtureDocument()) ?? (await showPage(deck, slides as SlideMarkup[]))
}

/**
 * The slide show's position lives here, in the main process. Windows send what the
 * person asked for ("next", "black screen"); the new position goes back to all of them,
 * so the audience screen and the presenter view can never disagree.
 */
export function setupPresenting(getMain: () => BrowserWindow | null, appBackground: () => string | undefined): { end: () => void; active: () => boolean } {
  let session: Session | null = null

  const extraWindow = (role: PresentRole, options: Electron.BrowserWindowConstructorOptions): BrowserWindow => {
    const win = new BrowserWindow({
      ...options,
      show: false,
      title: role === 'audience' ? 'SciStage slide show' : 'SciStage presenter view',
      icon: join(__dirname, '../../build/icon.png'),
      // The audience screen is black around the slide whatever the app's look; the presenter view follows the app.
      backgroundColor: role === 'audience' ? '#000000' : appBackground(),
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false
      }
    })
    win.removeMenu()
    win.once('ready-to-show', () => win.show())
    win.webContents.on('will-navigate', (e) => e.preventDefault())
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (isExternalLink(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })
    if (process.env['ELECTRON_RENDERER_URL']) void win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}?mode=${role}`)
    else void win.loadFile(join(__dirname, '../renderer/index.html'), { query: { mode: role } })
    return win
  }

  const send = (win: BrowserWindow | null, role: PresentRole): void => {
    if (!win || win.isDestroyed() || !session) return
    win.webContents.send('present:state', { state: session.state, role, presenterWindow: session.presenter !== null, codeErrors: session.codeErrors })
  }
  const broadcast = (): void => {
    if (!session) return
    send(getMain(), session.mainRole)
    send(session.audience, 'audience')
    send(session.presenter, 'presenter')
  }

  // ---- the presenter's Now on a deck with code (cleanup C3.3) ----

  /** The window that shows the audience's slides: the second screen's window, or this one on a single screen. */
  const audienceContents = (): WebContents | null => {
    if (!session) return null
    const w = session.audience ?? (session.mainRole === 'audience' ? getMain() : null)
    return w && !w.isDestroyed() ? w.webContents : null
  }
  /**
   * Where the slide is in the audience's window, in CSS pixels: the deck's page fills the code frame and
   * fits the slide in it, centred (src/player/doc.tsx). Measured in the window, so a frame that isn't the
   * whole window or a zoomed page still crops right; vw is the window's width in CSS pixels.
   */
  const measureSlide = async (m: Mirror): Promise<void> => {
    if (!session) return
    const r = (await m.from
      .executeJavaScript(`(() => { const f = document.querySelector('.code-frame'); if (!f) return null; const r = f.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, vw: innerWidth } })()`, false)
      .catch(() => null)) as { x: number; y: number; w: number; h: number; vw: number } | null
    if (!r || !session || r.w <= 0 || r.h <= 0 || r.vw <= 0) return
    const { width: W, height: H } = session.deck.canvas
    const k = Math.min(r.w / W, r.h / H)
    m.rect = { x: r.x + (r.w - W * k) / 2, y: r.y + (r.h - H * k) / 2, w: W * k, h: H * k, vw: r.vw }
  }
  /** The slide's part of a picture of the whole window. Picture pixels per CSS pixel differ by screen (mixed DPI). */
  const slideOf = (image: NativeImage, m: Mirror): Electron.Rectangle | null => {
    const r = m.rect
    if (!r) return null
    const size = image.getSize()
    const s = size.width / r.vw
    const x = Math.max(0, Math.round(r.x * s))
    const y = Math.max(0, Math.round(r.y * s))
    return { x, y, width: Math.min(size.width - x, Math.round(r.w * s)), height: Math.min(size.height - y, Math.round(r.h * s)) }
  }
  const stopMirror = (): void => {
    const m = session?.mirror
    if (!m || !session) return
    session.mirror = null
    if (m.timer) clearTimeout(m.timer)
    clearInterval(m.watch)
    try {
      if (!m.from.isDestroyed()) {
        m.from.endFrameSubscription()
        // Back to the default, so the editor in the background saves power again.
        m.from.setBackgroundThrottling(true)
      }
    } catch {
      // The window went away first.
    }
    logMirror(m, true)
  }
  /**
   * How many animation frames the audience's page has run (a counter it keeps from the first ask on), or null
   * without a page. Logged next to the preview's frames, so a test on a real machine shows both.
   */
  const audienceFrames = async (m: Mirror): Promise<number | null> => {
    const f = m.from.isDestroyed() ? null : m.from.mainFrame.framesInSubtree.find((x) => x.url.startsWith('player://'))
    if (!f) return null
    const n = (await f
      .executeJavaScript(`(() => { if (typeof window.__ssFrames !== 'number') { window.__ssFrames = 0; const t = () => { window.__ssFrames++; requestAnimationFrame(t) }; requestAnimationFrame(t) } return window.__ssFrames })()`)
      .catch(() => null)) as unknown
    return typeof n === 'number' ? n : null
  }
  const logMirror = (m: Mirror, last = false, frames: number | null = null): void => {
    const secs = Math.max(1, Math.round((Date.now() - m.count.since) / 1000))
    const audience = frames !== null && m.raf !== null ? `; audience ${Math.round(((frames - m.raf) / secs) * 10) / 10} frames/s` : ''
    if (m.count.painted + m.count.asked + m.count.paused > 0 || last)
      log.info(`Presenter preview: ${m.count.painted} painted + ${m.count.asked} asked-for frames in ${secs} s${m.count.paused ? `, paused ${m.count.paused} times` : ''}${audience}${last ? ' (stopped)' : ''}`)
    if (frames !== null) m.raf = frames
    m.count = { painted: 0, asked: 0, paused: 0, since: Date.now() }
  }
  const sendFrame = (m: Mirror, image: NativeImage, asked: boolean): void => {
    if (!session) return
    if (m.to.isDestroyed()) return stopMirror()
    if (image.isEmpty()) return
    const crop = slideOf(image, m)
    if (!crop || crop.width <= 0 || crop.height <= 0) return
    const part = image.crop(crop)
    const small = part.getSize().width > m.width ? part.resize({ width: m.width, quality: 'good' }) : part
    m.to.send('present:mirrorFrame', `data:image/jpeg;base64,${small.toJPEG(85).toString('base64')}`)
    m.lastSent = Date.now()
    m.lastFrame = m.lastSent
    if (asked) m.count.asked++
    else m.count.painted++
    if (m.paused) {
      m.paused = false
      m.to.send('present:mirrorPaused', false)
    }
  }
  const startMirror = (to: WebContents, width: number): void => {
    stopMirror()
    const from = audienceContents()
    if (!session || !from || from === to) return
    // A covered or minimised audience window must keep painting, or the speaker's Now stops.
    from.setBackgroundThrottling(false)
    const m: Mirror = { from, to, width, lastSent: 0, lastFrame: Date.now(), pending: null, timer: null, watch: setInterval(() => void still(), MIRROR_STILL_MS / 2), count: { painted: 0, asked: 0, paused: 0, since: Date.now() }, paused: false, rect: null, raf: null }
    session.mirror = m
    let logged = Date.now()
    const still = async (): Promise<void> => {
      if (session?.mirror !== m) return
      await measureSlide(m)
      if (session?.mirror !== m) return
      if (m.raf === null) m.raf = await audienceFrames(m)
      if (Date.now() - logged >= 10_000) {
        const frames = await audienceFrames(m)
        if (session?.mirror !== m) return
        logMirror(m, false, frames)
        logged = Date.now()
      }
      if (Date.now() - m.lastFrame < MIRROR_STILL_MS) return
      // Nothing painted for a while: a still slide, or a window that stopped painting. Ask for a picture.
      const image = await from.capturePage(undefined, { stayHidden: true }).catch(() => null)
      if (session?.mirror !== m) return
      if (image && !image.isEmpty()) return sendFrame(m, image, true)
      if (!m.paused) {
        m.paused = true
        m.count.paused++
        if (!m.to.isDestroyed()) m.to.send('present:mirrorPaused', true)
      }
    }
    from.beginFrameSubscription(false, (image) => {
      if (session?.mirror !== m) return
      m.lastFrame = Date.now()
      const wait = 1000 / MIRROR_FPS - (Date.now() - m.lastSent)
      if (wait <= 0) return sendFrame(m, image, false)
      // Too soon: keep the newest, so the last picture of a movement always arrives.
      m.pending = image
      m.timer ??= setTimeout(() => {
        m.timer = null
        const p = m.pending
        m.pending = null
        if (p && session?.mirror === m) sendFrame(m, p, false)
      }, wait)
    })
    void still()
  }

  const end = (): void => {
    if (!session) return
    stopMirror()
    const { audience, presenter, players } = session
    session = null
    for (const url of players) closePlayerDocument(url)
    for (const w of [audience, presenter]) if (w && !w.isDestroyed()) w.close()
    const main = getMain()
    if (main && !main.isDestroyed()) {
      main.webContents.send('present:state', null)
      main.focus()
    }
  }

  /** A screen other than the one the editor window is on, if there is one. */
  const secondDisplay = (main: BrowserWindow): Electron.Display | null => {
    const here = screen.getDisplayMatching(main.getBounds())
    return screen.getAllDisplays().find((d) => d.id !== here.id) ?? null
  }

  ipcMain.handle('present:start', (e, deckJson: unknown, slide: unknown): { ok: true } | { ok: false; error: string } => {
    const main = getMain()
    if (!main || e.sender !== main.webContents) return { ok: false, error: 'Only the editor window can start a slide show.' }
    if (typeof deckJson !== 'string') return { ok: false, error: 'Bad request.' }
    const parsed = parseDeck(deckJson)
    if (!parsed.ok) return { ok: false, error: parsed.error }
    end()
    const from = typeof slide === 'number' && Number.isFinite(slide) ? Math.max(0, Math.min(parsed.deck.slides.length - 1, Math.trunc(slide))) : 0
    const other = secondDisplay(main)
    session = { deck: parsed.deck, json: deckJson, state: { slide: from, step: 0, black: null }, mainRole: other ? 'presenter' : 'audience', audience: null, presenter: null, players: [], codeErrors: [], mirror: null }
    if (other) {
      // Two screens: the slides fill the other screen, and this window becomes the presenter view.
      const win = extraWindow('audience', { ...other.bounds, frame: false, fullscreen: true })
      session.audience = win
      win.on('closed', () => {
        if (session?.audience === win) end()
      })
    }
    broadcast()
    return { ok: true }
  })

  /** An extra window asks for the deck and the current position when it has loaded. */
  ipcMain.handle('present:info', (e): { deckJson: string; state: PresentState; role: PresentRole; codeErrors: CodeProblem[] } | null => {
    if (!session) return null
    if (e.sender === session.audience?.webContents) return { deckJson: session.json, state: session.state, role: 'audience', codeErrors: session.codeErrors }
    if (e.sender === session.presenter?.webContents) return { deckJson: session.json, state: session.state, role: 'presenter', codeErrors: session.codeErrors }
    return null
  })

  const fromShow = (sender: Electron.WebContents): boolean => !!session && [getMain(), session.audience, session.presenter].some((w) => w && !w.isDestroyed() && w.webContents === sender)

  /** A window that shows the slides asks where the deck's code runs. Null: the deck has no code, or no page can be built yet. */
  ipcMain.handle('present:player', async (e, slides: unknown): Promise<string | null> => {
    if (!session || !fromShow(e.sender) || !session.deck.code?.length) return null
    const s = session
    const html = await playerDocument(s.deck, slides)
    if (html === null || session !== s) return null
    const url = openPlayerDocument(html, s.deck.codeStubs ?? [])
    s.players.push(url)
    return url
  })

  /**
   * The presenter view asks for pictures of the audience's slide for its Now (cleanup C3.3), `width` device pixels
   * wide; 0 stops them. Only the window that shows the presenter view may ask.
   */
  ipcMain.on('present:mirror', (e, width: unknown) => {
    if (!session) return
    const presenterContents = session.presenter?.webContents ?? (session.mainRole === 'presenter' ? getMain()?.webContents : null)
    if (e.sender !== presenterContents) return
    if (typeof width === 'number' && width > 0 && Number.isFinite(width)) startMirror(e.sender, Math.min(4096, Math.round(width)))
    else if (session.mirror?.to === e.sender) stopMirror()
  })

  /** Something went wrong in the deck's code: shown in the presenter view's corner, never as a dialog. */
  ipcMain.on('present:codeError', (e, raw: unknown) => {
    const problem = parseCodeProblem(raw)
    if (!session || !fromShow(e.sender) || !problem) return
    // The same problem on the same slide counts once.
    const same = (p: CodeProblem): boolean => p.kind === problem.kind && p.message === problem.message && p.where === problem.where && p.slide === problem.slide
    if (session.codeErrors.some(same)) return
    session.codeErrors = [...session.codeErrors, problem].slice(-20)
    broadcast()
  })

  ipcMain.on('present:intent', (e, raw: unknown) => {
    if (!session) return
    const senders = [getMain(), session.audience, session.presenter].filter((w) => w && !w.isDestroyed()).map((w) => w!.webContents)
    if (!senders.includes(e.sender)) return
    const intent = parseIntent(raw)
    if (!intent) return
    if (intent.type === 'exit') return end()
    if (intent.type === 'togglePresenter') {
      // One screen only: Alt+P shows or hides the presenter view in a window of its own.
      if (session.mainRole !== 'audience') return
      if (session.presenter) {
        session.presenter.close()
        return
      }
      const win = extraWindow('presenter', { width: 1100, height: 720, minWidth: 700, minHeight: 450 })
      session.presenter = win
      win.on('closed', () => {
        if (session?.presenter === win) {
          // The presenter window took the preview's receiver with it.
          if (session.mirror?.to.isDestroyed()) stopMirror()
          session.presenter = null
          broadcast()
        }
      })
      broadcast()
      return
    }
    // On the end page Next leaves the show, as in PowerPoint (W18.9). Only in the app: the exported page stays on it.
    if (session.state.end && intent.type === 'next') return end()
    session.state = applyIntent(session.deck, session.state, intent, { endPage: true })
    broadcast()
  })

  return { end, active: () => session !== null }
}

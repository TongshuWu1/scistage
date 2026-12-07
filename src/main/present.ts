import { BrowserWindow, ipcMain, screen, shell } from 'electron'
import { join } from 'node:path'
import { parseDeck, type Deck } from '../core/schema'
import { applyIntent, parseIntent, type PresentState } from '../core/present'
import { closePlayerDocument, fixtureDocument, openPlayerDocument } from './player'
import { parseCodeProblem, type CodeProblem } from '../core/deckRuntime'
import { showPage, type SlideMarkup } from './exportHtml'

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
}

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
      if (url.startsWith('https://')) void shell.openExternal(url)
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

  const end = (): void => {
    if (!session) return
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
    session = { deck: parsed.deck, json: deckJson, state: { slide: from, step: 0, black: null }, mainRole: other ? 'presenter' : 'audience', audience: null, presenter: null, players: [], codeErrors: [] }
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
          session.presenter = null
          broadcast()
        }
      })
      broadcast()
      return
    }
    session.state = applyIntent(session.deck, session.state, intent)
    broadcast()
  })

  return { end, active: () => session !== null }
}

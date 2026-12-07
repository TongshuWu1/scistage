import { BrowserWindow, ipcMain, screen, shell } from 'electron'
import { join } from 'node:path'
import { parseDeck, type Deck } from '../core/schema'
import { applyIntent, parseIntent, type PresentState } from '../core/present'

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
    win.webContents.send('present:state', { state: session.state, role, presenterWindow: session.presenter !== null })
  }
  const broadcast = (): void => {
    if (!session) return
    send(getMain(), session.mainRole)
    send(session.audience, 'audience')
    send(session.presenter, 'presenter')
  }

  const end = (): void => {
    if (!session) return
    const { audience, presenter } = session
    session = null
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
    session = { deck: parsed.deck, json: deckJson, state: { slide: from, step: 0, black: null }, mainRole: other ? 'presenter' : 'audience', audience: null, presenter: null }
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
  ipcMain.handle('present:info', (e): { deckJson: string; state: PresentState; role: PresentRole } | null => {
    if (!session) return null
    if (e.sender === session.audience?.webContents) return { deckJson: session.json, state: session.state, role: 'audience' }
    if (e.sender === session.presenter?.webContents) return { deckJson: session.json, state: session.state, role: 'presenter' }
    return null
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

import { app, BrowserWindow, dialog, ipcMain, Menu, shell, type MenuItemConstructorOptions } from 'electron'
import { promises as fs, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseDeck, serializeDeck, type Deck } from '../core/schema'
import { setupUpdater } from './updater'

const PROJECT_FILE = 'project.json'
const REPO_URL = 'https://github.com/TongshuWu1/scistage'

/**
 * The renderer never sends file paths. The main process remembers the project
 * folder the user picked in a native dialog and only reads/writes project.json
 * inside it.
 */
let projectDir: string | null = null
let mainWindow: BrowserWindow | null = null
let dirty = false

const updater = setupUpdater(() => mainWindow)

// ---- window ---------------------------------------------------------------

interface Bounds {
  width: number
  height: number
  x?: number
  y?: number
  maximized?: boolean
}
const boundsFile = (): string => join(app.getPath('userData'), 'window.json')

function loadBounds(): Bounds {
  try {
    const b = JSON.parse(readFileSync(boundsFile(), 'utf8')) as Bounds
    if (typeof b.width === 'number' && typeof b.height === 'number' && b.width >= 600 && b.height >= 400) return b
  } catch {
    /* first run */
  }
  return { width: 1400, height: 900 }
}

function saveBounds(win: BrowserWindow): void {
  try {
    writeFileSync(boundsFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }))
  } catch {
    /* not critical */
  }
}

function createWindow(): BrowserWindow {
  const b = loadBounds()
  const win = new BrowserWindow({
    width: b.width,
    height: b.height,
    x: b.x,
    y: b.y,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'SciStage',
    icon: join(__dirname, '../../build/icon.png'),
    backgroundColor: '#f3f4f6',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
  if (b.maximized) win.maximize()
  win.once('ready-to-show', () => win.show())

  // Block navigation away from the app and open external links in the system browser.
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })

  win.on('close', (e) => {
    saveBounds(win)
    if (!dirty) return
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['Discard changes', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: 'Unsaved changes',
      message: 'This project has unsaved changes.',
      detail: 'Close SciStage and discard them?'
    })
    if (choice === 1) e.preventDefault()
  })
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
  return win
}

// ---- menu -----------------------------------------------------------------

import type { MenuAction } from '../renderer/src/env'

function buildMenu(): void {
  const act = (a: MenuAction) => (): void => mainWindow?.webContents.send('menu:action', a)
  // Editing shortcuts are shown in the menu but handled by the page, so that
  // Ctrl+Z, Ctrl+C, Delete etc. keep their normal meaning while typing in a text box.
  const shown = (label: string, accelerator: string, a: MenuAction): MenuItemConstructorOptions => ({
    label,
    accelerator,
    registerAccelerator: false,
    click: act(a)
  })
  const template: MenuItemConstructorOptions[] = [
    {
      label: '&File',
      submenu: [
        { label: 'New Presentation', accelerator: 'CmdOrCtrl+N', click: act('new') },
        { label: 'Open…', accelerator: 'CmdOrCtrl+O', click: act('open') },
        { type: 'separator' },
        shown('Save', 'CmdOrCtrl+S', 'save'),
        shown('Save As…', 'CmdOrCtrl+Shift+S', 'saveAs'),
        { type: 'separator' },
        { role: 'quit', label: 'Exit' }
      ]
    },
    {
      label: '&Edit',
      submenu: [
        shown('Undo', 'CmdOrCtrl+Z', 'undo'),
        shown('Redo', 'CmdOrCtrl+Y', 'redo'),
        { type: 'separator' },
        shown('Cut', 'CmdOrCtrl+X', 'cut'),
        shown('Copy', 'CmdOrCtrl+C', 'copy'),
        shown('Paste', 'CmdOrCtrl+V', 'paste'),
        shown('Duplicate', 'CmdOrCtrl+D', 'duplicate'),
        shown('Delete', 'Delete', 'delete'),
        { type: 'separator' },
        { label: 'Bring to Front', click: act('bringFront') },
        { label: 'Send to Back', click: act('sendBack') }
      ]
    },
    {
      label: '&Insert',
      submenu: [
        { label: 'Text Box', click: act('addText') },
        { label: 'Equation', click: act('addEquation') }
      ]
    },
    {
      label: '&Slide',
      submenu: [
        shown('New Slide', 'CmdOrCtrl+M', 'addSlide'),
        shown('Duplicate Slide', 'CmdOrCtrl+Shift+D', 'duplicateSlide'),
        { label: 'Delete Slide', click: act('deleteSlide') },
        { type: 'separator' },
        { label: 'Move Slide Up', click: act('slideUp') },
        { label: 'Move Slide Down', click: act('slideDown') }
      ]
    },
    {
      label: 'Slide Sho&w',
      submenu: [
        shown('From Beginning', 'F5', 'present'),
        shown('From Current Slide', 'Shift+F5', 'presentCurrent')
      ]
    },
    {
      label: '&View',
      submenu: [
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : ([{ role: 'reload' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[]))
      ]
    },
    {
      label: '&Help',
      submenu: [
        { label: 'Check for Updates…', click: () => updater.check(true) },
        { label: 'SciStage on GitHub', click: () => void shell.openExternal(REPO_URL) },
        { type: 'separator' },
        {
          label: 'About SciStage',
          click: () => {
            if (!mainWindow) return
            void dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: 'About SciStage',
              message: `SciStage ${app.getVersion()}`,
              detail: `A desktop studio for interactive scientific presentations.\n\nElectron ${process.versions.electron} · Chromium ${process.versions.chrome}\n${REPO_URL}`
            })
          }
        }
      ]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

// ---- project files --------------------------------------------------------

/** Write to a temp file, then rename, so a crash mid-save never leaves a half-written project. */
async function atomicWrite(file: string, text: string): Promise<void> {
  const tmp = `${file}.tmp-${process.pid}`
  await fs.writeFile(tmp, text, 'utf8')
  await fs.rename(tmp, file)
}

async function pickFolder(win: BrowserWindow, title: string): Promise<string | null> {
  const r = await dialog.showOpenDialog(win, { title, properties: ['openDirectory', 'createDirectory'] })
  return r.canceled || r.filePaths.length === 0 ? null : r.filePaths[0]!
}

type OpenResult = { ok: true; deck: Deck; folder: string } | { ok: false; error: string } | { ok: false; canceled: true }
type SaveResult = { ok: true; folder: string } | { ok: false; error: string } | { ok: false; canceled: true }

ipcMain.handle('project:open', async (e): Promise<OpenResult> => {
  const win = BrowserWindow.fromWebContents(e.sender)!
  const dir = await pickFolder(win, 'Open a SciStage project folder')
  if (!dir) return { ok: false, canceled: true }
  let text: string
  try {
    text = await fs.readFile(join(dir, PROJECT_FILE), 'utf8')
  } catch {
    return { ok: false, error: `No ${PROJECT_FILE} found in that folder.` }
  }
  const parsed = parseDeck(text)
  if (!parsed.ok) return { ok: false, error: parsed.error }
  projectDir = dir
  return { ok: true, deck: parsed.deck, folder: dir }
})

async function saveTo(dir: string, deckJson: string): Promise<SaveResult> {
  // Re-validate in the trusted process: never write something we could not open again.
  const parsed = parseDeck(deckJson)
  if (!parsed.ok) return { ok: false, error: parsed.error }
  try {
    await fs.mkdir(join(dir, 'assets'), { recursive: true })
    await atomicWrite(join(dir, PROJECT_FILE), serializeDeck(parsed.deck))
  } catch (err) {
    return { ok: false, error: `Could not save: ${(err as Error).message}` }
  }
  projectDir = dir
  return { ok: true, folder: dir }
}

ipcMain.handle('project:save', async (e, deckJson: unknown): Promise<SaveResult> => {
  if (typeof deckJson !== 'string') return { ok: false, error: 'Bad save request.' }
  if (projectDir) return saveTo(projectDir, deckJson)
  const win = BrowserWindow.fromWebContents(e.sender)!
  const dir = await pickFolder(win, 'Choose a folder for this project')
  return dir ? saveTo(dir, deckJson) : { ok: false, canceled: true }
})

ipcMain.handle('project:saveAs', async (e, deckJson: unknown): Promise<SaveResult> => {
  if (typeof deckJson !== 'string') return { ok: false, error: 'Bad save request.' }
  const win = BrowserWindow.fromWebContents(e.sender)!
  const dir = await pickFolder(win, 'Choose a folder for this project')
  return dir ? saveTo(dir, deckJson) : { ok: false, canceled: true }
})

/** The renderer started a blank project: forget the old folder so Save asks where to put it. */
ipcMain.handle('project:new', () => {
  projectDir = null
})

ipcMain.on('app:state', (_e, state: unknown) => {
  if (typeof state !== 'object' || state === null) return
  const s = state as { dirty?: unknown; title?: unknown }
  dirty = s.dirty === true
  const name = typeof s.title === 'string' ? s.title.slice(0, 120) : 'Untitled'
  mainWindow?.setTitle(`${dirty ? '● ' : ''}${name} — SciStage`)
})

ipcMain.handle('app:version', () => app.getVersion())
ipcMain.on('update:check', () => updater.check(true))
ipcMain.on('update:download', () => updater.download())
ipcMain.on('update:install', () => {
  dirty = false
  updater.install()
})

// ---- lifecycle ------------------------------------------------------------

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  void app.whenReady().then(() => {
    app.setAppUserModelId('io.github.tongshuwu1.scistage')
    buildMenu()
    mainWindow = createWindow()
    // Quiet background check a few seconds after launch.
    setTimeout(() => updater.check(false), 5000)
  })

  app.on('window-all-closed', () => app.quit())
}

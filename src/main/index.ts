import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, shell, type MenuItemConstructorOptions } from 'electron'
import { promises as fs, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseDeck, serializeDeck, type Deck } from '../core/schema'
import { IMAGE_EXTENSIONS, VIDEO_EXTENSIONS, extensionForMime, kindOf } from '../core/assets'
import {
  cleanupTempAssets,
  handleAssetProtocol,
  importBytes,
  importFile,
  moveAssetsTo,
  registerAssetScheme,
  resetAssets,
  useProjectAssets,
  type ImportedAsset
} from './assets'
import { setupUpdater } from './updater'
import { setupPresenting } from './present'
import { setupHtmlExport } from './exportHtml'
import { setupPrintExport } from './exportPrint'
import { setupAppearance } from './appearance'
import { APPEARANCES } from '../core/appearance'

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
let appearance: ReturnType<typeof setupAppearance> | null = null
const presenting = setupPresenting(
  () => mainWindow,
  () => appearance?.background()
)
setupHtmlExport()
setupPrintExport()

registerAssetScheme()
// Videos set to autoplay must start when their slide appears, without a click on the video itself.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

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
    backgroundColor: appearance?.background(),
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
    // The slide show's other windows go with the editor window.
    presenting.end()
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
        {
          label: 'Export',
          submenu: [
            { label: 'PDF…', click: act('exportPdf') },
            { label: 'Single HTML File…', click: act('exportHtml') },
            { label: 'PNG Images…', click: act('exportPng') }
          ]
        },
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
        shown('Select All', 'CmdOrCtrl+A', 'selectAll')
      ]
    },
    {
      label: '&Insert',
      submenu: [
        { label: 'Text Box', click: act('addText') },
        { label: 'Equation', click: act('addEquation') },
        { type: 'separator' },
        { label: 'Image…', click: act('addImage') },
        { label: 'Video…', click: act('addVideo') },
        { type: 'separator' },
        {
          label: 'Shape',
          submenu: [
            { label: 'Rectangle', click: act('addRect') },
            { label: 'Rounded Rectangle', click: act('addRoundRect') },
            { label: 'Ellipse', click: act('addEllipse') },
            { label: 'Triangle', click: act('addTriangle') },
            { label: 'Diamond', click: act('addDiamond') },
            { label: 'Chevron', click: act('addChevron') }
          ]
        },
        { label: 'Line', click: act('addLine') },
        { label: 'Arrow', click: act('addArrow') }
      ]
    },
    {
      label: '&Arrange',
      submenu: [
        {
          label: 'Align',
          submenu: [
            { label: 'Left', click: act('alignLeft') },
            { label: 'Center', click: act('alignCenter') },
            { label: 'Right', click: act('alignRight') },
            { type: 'separator' },
            { label: 'Top', click: act('alignTop') },
            { label: 'Middle', click: act('alignMiddle') },
            { label: 'Bottom', click: act('alignBottom') }
          ]
        },
        { label: 'Distribute Horizontally', click: act('distributeH') },
        { label: 'Distribute Vertically', click: act('distributeV') },
        { type: 'separator' },
        shown('Group', 'CmdOrCtrl+G', 'group'),
        shown('Ungroup', 'CmdOrCtrl+Shift+G', 'ungroup'),
        { type: 'separator' },
        shown('Bring to Front', 'CmdOrCtrl+Shift+]', 'bringFront'),
        shown('Bring Forward', 'CmdOrCtrl+]', 'bringForward'),
        shown('Send Backward', 'CmdOrCtrl+[', 'sendBackward'),
        shown('Send to Back', 'CmdOrCtrl+Shift+[', 'sendBack')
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
        {
          label: 'Appearance',
          submenu: APPEARANCES.map((a) => ({ label: a.label, type: 'radio' as const, checked: appearance?.get() === a.value, click: () => appearance?.set(a.value) }))
        },
        { type: 'separator' },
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
  useProjectAssets(dir)
  return { ok: true, deck: parsed.deck, folder: dir }
})

async function saveTo(dir: string, deckJson: string): Promise<SaveResult> {
  // Re-validate in the trusted process: never write something we could not open again.
  const parsed = parseDeck(deckJson)
  if (!parsed.ok) return { ok: false, error: parsed.error }
  try {
    // Pictures and video go first, so the saved project never points at files that are not there.
    await moveAssetsTo(dir)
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
  resetAssets()
})

// ---- pictures and video ---------------------------------------------------

type AssetResult = { ok: true; assets: ImportedAsset[] } | { ok: false; error: string } | { ok: false; canceled: true }

async function importAll(paths: string[]): Promise<AssetResult> {
  try {
    const assets: ImportedAsset[] = []
    for (const p of paths) assets.push(await importFile(p))
    return { ok: true, assets }
  } catch (err) {
    return { ok: false, error: (err as Error).message }
  }
}

/** Insert > Image… / Video…: the user picks files in a native dialog. */
ipcMain.handle('asset:pick', async (e, kind: unknown, multiple: unknown): Promise<AssetResult> => {
  const win = BrowserWindow.fromWebContents(e.sender)!
  const video = kind === 'video'
  const r = await dialog.showOpenDialog(win, {
    title: video ? 'Insert video' : 'Insert image',
    properties: multiple === true ? ['openFile', 'multiSelections'] : ['openFile'],
    filters: [video ? { name: 'Video', extensions: [...VIDEO_EXTENSIONS] } : { name: 'Images', extensions: [...IMAGE_EXTENSIONS] }]
  })
  if (r.canceled || r.filePaths.length === 0) return { ok: false, canceled: true }
  return importAll(r.filePaths)
})

/**
 * Files dragged in from Explorer. The preload script turns each dropped File into its
 * path (the page itself cannot make one up), and only images and video are accepted.
 */
ipcMain.handle('asset:importPaths', async (_e, paths: unknown): Promise<AssetResult> => {
  if (!Array.isArray(paths) || paths.some((p) => typeof p !== 'string' || p === '')) return { ok: false, error: 'Bad import request.' }
  const usable = (paths as string[]).filter((p) => kindOf(p) !== null)
  if (usable.length === 0) return { ok: false, error: 'Only images (png, jpg, gif, svg, webp) and video (mp4, webm) can be dropped onto a slide.' }
  return importAll(usable)
})

/** Paste: a picture on the clipboard, such as a screenshot or "Copy image" from a browser. */
ipcMain.handle('asset:paste', async (): Promise<AssetResult> => {
  try {
    for (const item of await clipboard.read()) {
      const type = item.types.find((t) => t === 'image/png') ?? item.types.find((t) => extensionForMime(t) !== null && t.startsWith('image/'))
      if (!type) continue
      const blob = await item.getType(type)
      if (!(blob instanceof Blob) || blob.size === 0) continue
      const data = new Uint8Array(await blob.arrayBuffer())
      return { ok: true, assets: [await importBytes(`pasted-image.${extensionForMime(type)}`, data)] }
    }
  } catch (err) {
    return { ok: false, error: `Could not paste: ${(err as Error).message}` }
  }
  return { ok: false, canceled: true }
})

/** A still frame of a video, drawn by the page: kept as a picture in the project and shown before the video plays. */
ipcMain.handle('asset:savePoster', async (_e, data: unknown): Promise<AssetResult> => {
  const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (!(data instanceof Uint8Array) || data.length > 40 * 1024 * 1024 || PNG.some((b, i) => data[i] !== b)) return { ok: false, error: 'Could not save the video frame.' }
  try {
    return { ok: true, assets: [await importBytes('poster.png', data)] }
  } catch (err) {
    return { ok: false, error: (err as Error).message }
  }
})

/** An object was copied inside SciStage: clear the system clipboard so an older screenshot is not pasted instead. */
ipcMain.on('clipboard:clear', () => clipboard.clear())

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
    handleAssetProtocol()
    appearance = setupAppearance(() => {
      // The radio mark in View > Appearance, and the colour behind the page while it redraws.
      buildMenu()
      const bg = appearance?.background()
      if (bg && mainWindow && !mainWindow.isDestroyed()) mainWindow.setBackgroundColor(bg)
    })
    buildMenu()
    mainWindow = createWindow()
    // Quiet background check a few seconds after launch.
    setTimeout(() => updater.check(false), 5000)
  })

  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', () => void cleanupTempAssets())
}

import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, shell, type MenuItemConstructorOptions } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { IMAGE_EXTENSIONS, VIDEO_EXTENSIONS, extensionForMime, kindOf } from '../core/assets'
import {
  cleanupTempAssets,
  handleAssetProtocol,
  importBytes,
  importFile,
  registerAssetScheme,
  type ImportedAsset
} from './assets'
import { setupUpdater } from './updater'
import { setupPresenting } from './present'
import { setupHtmlExport } from './exportHtml'
import { setupPrintExport } from './exportPrint'
import { setupAppearance } from './appearance'
import { deckArg } from '../core/library'
import { setupPresentations } from './presentation'
import { setupMcp } from './mcp'

const REPO_URL = 'https://github.com/TongshuWu1/scistage'

let mainWindow: BrowserWindow | null = null
/** True while the page shows a presentation (not the Home screen): the editing menus follow it. */
let editing = false

const updater = setupUpdater(() => mainWindow)
let appearance: ReturnType<typeof setupAppearance> | null = null
const presenting = setupPresenting(
  () => mainWindow,
  () => appearance?.background()
)
setupHtmlExport()
const printing = setupPrintExport()
/**
 * Presentations on disk. The page never makes up file paths: it opens what the user picked in a
 * native dialog, or what the app itself listed (recent presentations).
 */
const presentations = setupPresentations({
  getMain: () => mainWindow,
  thumbnail: printing.thumbnail,
  onChange: () => {
    if (app.isReady()) buildMenu()
  }
})

/** The AI connection (spec M1). Set up once the app is ready, because it needs the app's data folder. */
let mcp: ReturnType<typeof setupMcp> | null = null

// ---- closing ----------------------------------------------------------------
// Work is saved as you go, so closing never asks. The page gets a moment to write its last
// changes; only if that write fails does it ask (in the page) before the window closes.
let allowClose = false
let closeTimer: ReturnType<typeof setTimeout> | null = null
let afterClose: (() => void) | null = null

function requestClose(): void {
  if (closeTimer || !mainWindow) return
  mainWindow.webContents.send('app:closeRequest')
  // A page that no longer answers must not keep the window open. Everything up to the last autosave is on disk.
  closeTimer = setTimeout(() => void finishClose(), 5000)
}
async function finishClose(): Promise<void> {
  if (closeTimer) clearTimeout(closeTimer)
  closeTimer = null
  // The window goes away at once; drawing the last thumbnail may take a second.
  if (!afterClose) mainWindow?.hide()
  await presentations.closeCurrent().catch(() => undefined)
  allowClose = true
  if (afterClose) afterClose()
  else mainWindow?.close()
}
ipcMain.on('app:closeReady', (_e, ok: unknown) => {
  if (ok === true) return void finishClose()
  // The page is asking the user; it answers again if they choose to close anyway.
  if (closeTimer) clearTimeout(closeTimer)
  closeTimer = null
  afterClose = null
})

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
    if (allowClose || !presentations.isOpen()) return
    e.preventDefault()
    requestClose()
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
  const recent = presentations.recent().slice(0, 10)
  const template: MenuItemConstructorOptions[] = [
    {
      label: '&File',
      submenu: [
        { label: 'New Presentation', accelerator: 'CmdOrCtrl+N', click: act('new') },
        { label: 'Open…', accelerator: 'CmdOrCtrl+O', click: act('open') },
        {
          label: 'Open Recent',
          enabled: recent.length > 0,
          submenu: recent.map((r) => ({ label: r.name.replace(/&/g, '&&'), sublabel: r.path, click: () => presentations.requestOpen(r.path) }))
        },
        { label: 'Home', accelerator: 'CmdOrCtrl+Shift+H', enabled: editing, click: act('home') },
        { label: 'Close Presentation', accelerator: 'CmdOrCtrl+W', enabled: editing, click: act('home') },
        { type: 'separator' },
        { ...shown('Save Version', 'CmdOrCtrl+S', 'saveVersion'), enabled: editing },
        { label: 'Versions…', enabled: editing, click: act('versions') },
        { label: 'Save a Copy…', enabled: editing, click: act('saveCopy') },
        { type: 'separator' },
        {
          label: 'Export',
          enabled: editing,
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
      enabled: editing,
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
      enabled: editing,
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
      enabled: editing,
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
      enabled: editing,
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
      enabled: editing,
      submenu: [
        shown('From Beginning', 'F5', 'present'),
        shown('From Current Slide', 'Shift+F5', 'presentCurrent')
      ]
    },
    {
      label: '&View',
      submenu: [
        { label: 'Properties', enabled: editing, click: act('toggleProperties') },
        { label: 'Versions', enabled: editing, click: act('versions') },
        { label: 'AI Activity', enabled: editing, click: act('aiActivity') },
        {
          label: 'Mini Toolbar',
          type: 'checkbox',
          checked: appearance?.miniToolbar() ?? true,
          click: (item) => {
            appearance?.setMiniToolbar(item.checked)
            act(item.checked ? 'miniToolbarOn' : 'miniToolbarOff')()
          }
        },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : ([{ role: 'reload' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[]))
      ]
    },
    {
      label: '&Help',
      submenu: [
        { label: 'Connect an AI App…', click: act('aiConnect') },
        { type: 'separator' },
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

/** The page says what it shows: a presentation (its title goes in the window title) or the Home screen. */
ipcMain.on('app:state', (_e, state: unknown) => {
  if (typeof state !== 'object' || state === null) return
  const s = state as { editing?: unknown; title?: unknown }
  const name = s.editing === true && typeof s.title === 'string' ? s.title.slice(0, 120) : ''
  mainWindow?.setTitle(name ? `${name} — SciStage` : 'SciStage')
  if (editing !== (s.editing === true)) {
    editing = s.editing === true
    buildMenu()
  }
})
/** "Reload" after the page hit an error: it starts again and reads the presentation from disk. */
ipcMain.on('app:reload', () => mainWindow?.webContents.reload())

ipcMain.handle('app:version', () => app.getVersion())
ipcMain.on('update:check', () => updater.check(true))
ipcMain.on('update:download', () => updater.download())
ipcMain.on('update:install', () => {
  // Write the last changes first, then let the installer take over.
  afterClose = () => updater.install()
  requestClose()
})

// ---- lifecycle ------------------------------------------------------------

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  // A second start (a file double-clicked in Explorer, the jump list) only hands its file to this one.
  app.on('second-instance', (_e, argv, cwd) => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
    const file = deckArg(argv)
    if (!file) return
    // The page switches to it after writing its last changes. A page that is still starting picks it up when it asks.
    if (mainWindow.webContents.isLoading()) presentations.openAtStart(resolve(cwd, file))
    else presentations.requestOpen(resolve(cwd, file))
  })

  void app.whenReady().then(() => {
    app.setAppUserModelId('io.github.tongshuwu1.scistage')
    handleAssetProtocol()
    appearance = setupAppearance()
    const settings = appearance
    mcp = setupMcp({
      getMain: () => mainWindow,
      presentations,
      lookAt: printing.lookAt,
      setting: () => settings.aiAccess(),
      setSetting: (on) => settings.setAiAccess(on),
      onChange: () => undefined
    })
    mcp.start()
    buildMenu()
    const file = deckArg(process.argv)
    if (file) presentations.openAtStart(resolve(file))
    mainWindow = createWindow()
    // Quiet background check a few seconds after launch.
    setTimeout(() => updater.check(false), 5000)
  })

  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', () => {
    mcp?.quit()
    void cleanupTempAssets()
  })
}

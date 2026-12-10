import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, Notification, screen, shell, type MenuItemConstructorOptions, type WebContents } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { fileErrorCode, fileErrorSentence } from '../core/fileErrors'
import { IMAGE_EXTENSIONS, VIDEO_EXTENSIONS, extensionForMime, filePathsFromUriList, kindOf } from '../core/assets'
import { isExternalLink } from '../core/links'
import {
  assetFile,
  cleanupTempAssets,
  handleAssetProtocol,
  importBytes,
  discardWritten,
  importFile,
  importFileForInsert,
  registerAssetScheme,
  type ImportedAsset
} from './assets'
import { handlePlayerProtocol } from './player'
import { altGuard } from './altGuard'
import { setupUpdater } from './updater'
import { setupPresenting } from './present'
import { setupHtmlExport } from './exportHtml'
import { setupPrintExport } from './exportPrint'
import { setupAppearance } from './appearance'
import { minContentSize, UI_SIZES } from '../core/appearance'
import { deckArg } from '../core/library'
import { setupPresentations } from './presentation'
import { setupMcp } from './mcp'
import { devImportShown, runDevImport, setupHtmlImport } from './htmlImport'
import { setupHelp } from './help'
import { acceleratorFor } from '../core/shortcuts'
import { openLogFolder, setupLogging } from './logging'
import { setupTray } from './tray'
import { closeAction, FIRST_HIDE_NOTICE, trayModeActive } from '../core/tray'

// First, so that anything that fails from here on is written to the log.
const log = setupLogging()

const REPO_URL = 'https://github.com/TongshuWu1/scistage'

let mainWindow: BrowserWindow | null = null
/** True while the page shows a presentation (not the Home screen): the editing menus follow it. */
let editing = false

const updater = setupUpdater(
  () => mainWindow,
  // An update the person asked for that is ready needs them (spec M4, R8).
  () => needPerson(),
  // "Download updates automatically" (About SciStage), on by default.
  () => appearance?.autoUpdate() ?? true
)
let appearance: ReturnType<typeof setupAppearance> | null = null
const presenting = setupPresenting(
  () => mainWindow,
  () => appearance?.background()
)
setupHtmlExport()
setupHelp()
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

// The HTML import dialog's calls (spec I2): the import draws its slides with the print window for the check.
setupHtmlImport({ render: printing.renderSlides, open: (f) => presentations.requestOpen(f) })

/** The AI connection (spec M1). Set up once the app is ready, because it needs the app's data folder. */
let mcp: ReturnType<typeof setupMcp> | null = null

// ---- closing ----------------------------------------------------------------
// Work is saved as you go, so closing never asks. The page gets a moment to write its last
// changes; only if that write fails does it ask (in the page) before the window closes.
let allowClose = false
let closeTimer: ReturnType<typeof setTimeout> | null = null
let afterClose: (() => void) | null = null
/**
 * Spec M4: set by every way of really quitting (R6), so the window's X never just hides then. Windows' shutdown and
 * sign-out send no before-quit, so the window's session-end events set it too.
 */
let quitting = false
/** The page is writing its last changes because the window goes to the tray, not away (R4). */
let hiding = false

function requestClose(): void {
  if (closeTimer || !mainWindow) return
  hiding = false
  mainWindow.webContents.send('app:closeRequest')
  // A page that no longer answers must not keep the window open. Everything up to the last autosave is on disk.
  closeTimer = setTimeout(() => void finishClose(), 5000)
}
/** R4: the same handshake as closing (open text committed, autosave flushed), then the window hides; the deck stays open. */
function requestHide(): void {
  if (closeTimer || !mainWindow) return
  if (!presentations.isOpen()) return hideNow()
  hiding = true
  mainWindow.webContents.send('app:closeRequest')
  closeTimer = setTimeout(() => hideNow(), 5000)
}
function hideNow(): void {
  if (closeTimer) clearTimeout(closeTimer)
  closeTimer = null
  hiding = false
  const win = mainWindow
  if (!win || !win.isVisible()) return
  win.hide()
  win.webContents.send('tray:event', 'hidden')
  trayView.hidden = true
  trayView.changes = 0
  tray.refresh()
  // R10: once per install, say where SciStage went.
  if (appearance && !appearance.trayNoticeShown()) {
    appearance.setTrayNoticeShown()
    trayTest.notices.push(FIRST_HIDE_NOTICE)
    if (Notification.isSupported()) new Notification({ title: 'SciStage', body: FIRST_HIDE_NOTICE }).show()
  }
}
/** R5: every way back shows and focuses the same window. */
function showMain(): void {
  const win = mainWindow
  if (!win) return
  const wasHidden = !win.isVisible()
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  if (wasHidden) {
    trayView.hidden = false
    trayView.changes = 0
    win.webContents.send('tray:event', 'shown')
    tray.refresh()
  }
}
/** R8: something needs the person. A window in the tray comes back; one that is not in front flashes. */
function needPerson(): void {
  const win = mainWindow
  if (!win) return
  if (!win.isVisible()) showMain()
  if (!win.isFocused()) {
    win.flashFrame(true)
    win.once('focus', () => win.flashFrame(false))
  }
}
/** R6: a real quit, from anywhere (the tray menu, File > Exit, an update). */
function quitApp(): void {
  quitting = true
  app.quit()
}
async function finishClose(): Promise<void> {
  if (closeTimer) clearTimeout(closeTimer)
  closeTimer = null
  // A real quit that came during a hide's handshake (an update, the tray's Quit) wins over the hide.
  if (hiding && !quitting) return hideNow()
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
  // The window stays in view for that question, also when it was going to the tray (R4), and nothing quits yet.
  if (closeTimer) clearTimeout(closeTimer)
  closeTimer = null
  afterClose = null
  quitting = false
  // A question nobody can see would leave SciStage neither quitting nor shown (a quit from the tray, say).
  if (!mainWindow?.isVisible()) needPerson()
})
ipcMain.on('app:needPerson', () => needPerson())
ipcMain.on('tray:changes', (_e, n: unknown) => {
  trayView.changes = typeof n === 'number' && n >= 0 ? n : 0
  tray.refresh()
})

// ---- the tray (spec M4) ------------------------------------------------------

const trayView: { hidden: boolean; changes: number } = { hidden: false, changes: 0 }
const trayActive = (): boolean => !!appearance && trayModeActive({ aiAccess: appearance.aiAccess(), keepInTray: appearance.keepInTray() })
const tray = setupTray({
  active: trayActive,
  view: () => ({ kinds: mcp?.state().apps ?? [], ...trayView }),
  open: () => showMain(),
  quit: () => quitApp()
})
/** For the end-to-end tests, which have no tray to click under Xvfb: the same functions the tray calls. */
const trayTest = {
  notices: [] as string[],
  labels: () => tray.labels(),
  open: () => showMain(),
  quit: () => quitApp(),
  hidden: () => trayView.hidden
}
;(globalThis as { __scistageTray?: typeof trayTest }).__scistageTray = trayTest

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

/**
 * The window's smallest size follows the interface size (W6): the page never gets less than 720 x 480 px, and
 * never less than the old 900 x 600 window, capped at the screen's work area. A smaller window grows to it.
 * The limit is on the content (the page); the frame and menu bar come on top.
 */
function fitMinimumSize(win: BrowserWindow, factor: number): void {
  const [ww = 0, wh = 0] = win.getSize()
  const [cw = 0, ch = 0] = win.getContentSize()
  const frame = { width: Math.max(0, ww - cw), height: Math.max(0, wh - ch) }
  const work = screen.getDisplayMatching(win.getBounds()).workAreaSize
  const min = minContentSize(factor, { width: work.width - frame.width, height: work.height - frame.height })
  win.setMinimumSize(min.width + frame.width, min.height + frame.height)
  if (!win.isMaximized() && !win.isFullScreen() && (cw < min.width || ch < min.height)) win.setContentSize(Math.max(cw, min.width), Math.max(ch, min.height))
}

function createWindow(): BrowserWindow {
  const b = loadBounds()
  const win = new BrowserWindow({
    width: b.width,
    height: b.height,
    x: b.x,
    y: b.y,
    // The smallest size follows the interface size: fitMinimumSize, below.
    show: false,
    title: 'SciStage',
    icon: join(__dirname, '../../build/icon.png'),
    backgroundColor: appearance?.background(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // View > Interface size. Only this window: the unseen windows (thumbnails, PDF and PNG export, print) and the
      // slide show windows load the same page but keep 100 % (e2e/uisize checks that exports come out the same).
      zoomFactor: appearance?.uiSize() ?? 1
    }
  })
  if (b.maximized) win.maximize()
  fitMinimumSize(win, appearance?.uiSize() ?? 1)
  win.once('ready-to-show', () => win.show())

  // Alt+drag on the stage must not leave the menu bar focused on Windows (see altGuard).
  const alt = altGuard()
  win.webContents.on('ipc-message', (_e, channel, on: unknown) => {
    if (channel === 'stage:dragging') alt.setDragging(on === true)
  })
  win.webContents.on('before-input-event', (e, input) => {
    if (alt.swallow(input)) e.preventDefault()
  })

  // Block navigation away from the app and open external links in the system browser.
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternalLink(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  // Spelling in text boxes and fields: English (US). Right-click on a word underlined in red offers corrections.
  // The page leaves the right button to the browser only inside text that is being edited.
  try {
    win.webContents.session.setSpellCheckerLanguages(['en-US'])
  } catch (err) {
    log.warn(`Spell-check language not set: ${(err as Error).message}`)
  }
  win.webContents.on('context-menu', (_e, params) => {
    if (!params.isEditable) return
    const items: MenuItemConstructorOptions[] = []
    if (params.misspelledWord) {
      for (const word of params.dictionarySuggestions.slice(0, 6)) items.push({ label: word, click: () => win.webContents.replaceMisspelling(word) })
      if (items.length === 0) items.push({ label: 'No suggestions', enabled: false })
      items.push({ label: 'Add to Dictionary', click: () => win.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord) })
      items.push({ type: 'separator' })
    }
    items.push({ role: 'cut', enabled: params.editFlags.canCut }, { role: 'copy', enabled: params.editFlags.canCopy }, { role: 'paste', enabled: params.editFlags.canPaste }, { type: 'separator' }, { role: 'selectAll' })
    Menu.buildFromTemplate(items).popup({ window: win })
  })

  win.on('close', (e) => {
    saveBounds(win)
    // Spec M4: in tray mode the X hides the window and SciStage keeps running for the AI app (R2), unless this is a
    // real quit (R6) or a slide show is running (R7).
    if (!allowClose && closeAction({ trayMode: trayActive(), quitting, presenting: presenting.active() }) === 'hide') {
      e.preventDefault()
      requestHide()
      return
    }
    if (allowClose || !presentations.isOpen()) return
    e.preventDefault()
    requestClose()
  })
  // Windows' shutdown and sign-out: no before-quit comes, so this is the only sign that the close is for real (R6).
  win.on('query-session-end', () => {
    quitting = true
  })
  win.on('session-end', () => {
    quitting = true
    mcp?.quit()
    tray.destroy()
  })
  win.on('closed', () => {
    // The slide show's other windows go with the editor window.
    presenting.end()
    if (mainWindow === win) mainWindow = null
  })

  // Editing inside an animation is hidden until the Animation Studio exists; tests turn it on. The module library is
  // on unless SCISTAGE_MODULES=0 (see renderer features.ts).
  const query: Record<string, string> = {
    ...(process.env['SCISTAGE_STUDIO_IN_EDITOR'] === '1' ? { studio: '1' } : {}),
    ...(process.env['SCISTAGE_MODULES'] === '0' ? { modules: '0' } : {})
  }
  const search = new URLSearchParams(query).toString()
  if (process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}${search ? `?${search}` : ''}`)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), search ? { query } : undefined)
  }
  return win
}

// ---- menu -----------------------------------------------------------------

import type { MenuAction } from '../renderer/src/env'

function buildMenu(): void {
  const act = (a: MenuAction) => (): void => mainWindow?.webContents.send('menu:action', a)
  // Editing shortcuts are shown in the menu but handled by the page, so that
  // Ctrl+Z, Ctrl+C, Delete etc. keep their normal meaning while typing in a text box.
  // The key shown comes from the shortcut table in core/shortcuts.ts, which the page's key handler uses too.
  const shown = (label: string, a: MenuAction & string, id: string = a): MenuItemConstructorOptions => ({
    label,
    accelerator: acceleratorFor(id),
    registerAccelerator: false,
    click: act(a)
  })
  const recent = presentations.recent().slice(0, 10)
  const template: MenuItemConstructorOptions[] = [
    {
      label: '&File',
      submenu: [
        { label: 'New Presentation', accelerator: acceleratorFor('new'), click: act('new') },
        { label: 'Open…', accelerator: acceleratorFor('open'), click: act('open') },
        { label: 'Import HTML…', click: act('importHtml') },
        {
          label: 'Open Recent',
          enabled: recent.length > 0,
          submenu: recent.map((r) => ({ label: r.name.replace(/&/g, '&&'), sublabel: r.path, click: () => presentations.requestOpen(r.path) }))
        },
        { label: 'Home', accelerator: acceleratorFor('home'), enabled: editing, click: act('home') },
        { label: 'Close Presentation', accelerator: 'CmdOrCtrl+W', enabled: editing, click: act('home') },
        { type: 'separator' },
        { ...shown('Save Version', 'saveVersion'), enabled: editing },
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
        shown('Undo', 'undo'),
        shown('Redo', 'redo'),
        { type: 'separator' },
        shown('Cut', 'cut'),
        shown('Copy', 'copy'),
        shown('Paste', 'paste'),
        shown('Duplicate', 'duplicate'),
        shown('Delete', 'delete'),
        { type: 'separator' },
        shown('Select All', 'selectAll')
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
        shown('Group', 'group'),
        shown('Ungroup', 'ungroup'),
        { type: 'separator' },
        shown('Bring to Front', 'bringFront'),
        shown('Bring Forward', 'bringForward'),
        shown('Send Backward', 'sendBackward'),
        shown('Send to Back', 'sendBack')
      ]
    },
    {
      label: '&Slide',
      enabled: editing,
      submenu: [
        shown('New Slide', 'addSlide'),
        shown('Duplicate Slide', 'duplicateSlide'),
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
        shown('From Beginning', 'present'),
        shown('From Current Slide', 'presentCurrent')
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
        {
          label: 'Interface Size',
          submenu: UI_SIZES.map((f) => ({
            label: `${Math.round(f * 100)}%`,
            type: 'radio' as const,
            checked: (appearance?.uiSize() ?? 1) === f,
            click: () => {
              appearance?.setUiSize(f)
              mainWindow?.webContents.setZoomFactor(f)
              if (mainWindow) fitMinimumSize(mainWindow, f)
            }
          }))
        },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : ([{ role: 'reload' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[]))
      ]
    },
    {
      label: '&Help',
      submenu: [
        { label: 'Keyboard Shortcuts', accelerator: 'F1', registerAccelerator: false, click: act('shortcuts') },
        { label: 'Connect an AI App…', click: act('aiConnect') },
        { type: 'separator' },
        { label: 'Check for Updates…', click: () => updater.check(true) },
        { label: 'SciStage on GitHub', click: () => void shell.openExternal(REPO_URL) },
        { label: 'Open Log Folder', click: () => void openLogFolder() },
        // The HTML import without its dialog, for tests and scripts (SCISTAGE_DEV_IMPORT=1).
        ...(devImportShown() ? ([{ label: 'Import HTML (developer)…', click: () => void runDevImport(mainWindow, { render: printing.renderSlides, open: (f) => presentations.requestOpen(f) }) }] as MenuItemConstructorOptions[]) : []),
        { type: 'separator' },
        { label: 'About SciStage', click: act('about') }
      ]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

// ---- pictures and video ---------------------------------------------------

type AssetResult = { ok: true; assets: ImportedAsset[] } | { ok: false; error: string } | { ok: false; canceled: true }

/**
 * Does the page manage to draw this picture? Asked of the page itself, because what Chromium can decode is the only
 * thing that counts for a slide (W9.5). When the page cannot be asked, or does not answer, the file is taken as before.
 */
async function pictureDecodes(page: WebContents, src: string): Promise<boolean> {
  const js = `new Promise((done) => { const i = new Image(); i.onload = () => done(true); i.onerror = () => done(false); i.src = ${JSON.stringify(`asset://local/${src}`)} })`
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const slow = new Promise<boolean>((done) => (timer = setTimeout(() => done(true), 15_000)))
    return (await Promise.race([page.executeJavaScript(js, true) as Promise<unknown>, slow])) !== false
  } catch {
    return true
  } finally {
    clearTimeout(timer)
  }
}

async function importAll(paths: string[], page: WebContents): Promise<AssetResult> {
  const assets: ImportedAsset[] = []
  // The files THIS insert wrote into assets/. A refused pick places nothing, so all of them are taken back (audit of
  // PR 103, V1), and only them: a file that was already there (an earlier insert, a paste, Claude's picture, a
  // poster) stays, even when the same content was picked again now.
  const wrote: string[] = []
  const refuse = async (error: string): Promise<AssetResult> => {
    for (const src of wrote) await discardWritten(src)
    return { ok: false, error }
  }
  for (const p of paths) {
    try {
      const { asset, written } = await importFileForInsert(p)
      if (written) wrote.push(asset.src)
      if (asset.kind === 'image' && !(await pictureDecodes(page, asset.src))) {
        log.warn(`Import refused: ${basename(p)} does not decode as a picture`)
        return refuse(`${basename(p)} is not a picture SciStage can read.`)
      }
      assets.push(asset)
    } catch (err) {
      log.warn(`Import failed: ${(err as Error).message}`)
      // What the file system said is put in plain words, without the path (W9.2). The app's own refusals
      // ("… is not a supported image or video") have no error code and are shown as they are.
      const code = fileErrorCode(err)
      return refuse(code ? fileErrorSentence(code, 'read', basename(p)) : (err as Error).message)
    }
  }
  return { ok: true, assets }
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
  return importAll(r.filePaths, e.sender)
})

/**
 * Files dragged in from Explorer. The preload script turns each dropped File into its
 * path (the page itself cannot make one up), and only images and video are accepted.
 */
ipcMain.handle('asset:importPaths', async (e, paths: unknown): Promise<AssetResult> => {
  if (!Array.isArray(paths) || paths.some((p) => typeof p !== 'string' || p === '')) return { ok: false, error: 'Bad import request.' }
  const usable = (paths as string[]).filter((p) => kindOf(p) !== null)
  if (usable.length === 0) return { ok: false, error: 'Only images (png, jpg, gif, svg, webp) and video (mp4, webm) can be dropped onto a slide.' }
  return importAll(usable, e.sender)
})

/**
 * Paste: a picture on the clipboard (a screenshot, "Copy image" in a browser), or picture and video files
 * copied in Explorer. Files usually arrive with the page's paste event instead (see pasteFromEvent in App.tsx);
 * this is for Edit > Paste in the menu bar, which has no paste event.
 */
ipcMain.handle('asset:paste', async (e): Promise<AssetResult> => {
  try {
    const items = await clipboard.read()
    for (const item of items) {
      const type = item.types.find((t) => t === 'image/png') ?? item.types.find((t) => extensionForMime(t) !== null && t.startsWith('image/'))
      if (!type) continue
      const blob = await item.getType(type)
      if (!(blob instanceof Blob) || blob.size === 0) continue
      const data = new Uint8Array(await blob.arrayBuffer())
      return { ok: true, assets: [await importBytes(`pasted-image.${extensionForMime(type)}`, data)] }
    }
    const files = await clipboardFiles(items)
    if (files.paths.length > 0) {
      const usable = files.paths.filter((p) => kindOf(p) !== null)
      if (usable.length === 0) return { ok: false, error: 'Only pictures (png, jpg, gif, svg, webp) and video (mp4, webm) can be pasted onto a slide.' }
      return importAll(usable, e.sender)
    }
    if (files.unreadable) return { ok: false, error: 'To insert a file, drag it in or use Insert > Image.' }
  } catch (err) {
    log.warn(`Paste failed: ${(err as Error).message}`)
    return { ok: false, error: `Could not paste: ${(err as Error).message}` }
  }
  return { ok: false, canceled: true }
})

/**
 * Files on the system clipboard. Chromium lists files copied in a file manager as text/uri-list (file:// addresses).
 * Windows also keeps the first file's path in its own "FileNameW" format, which Electron reaches through a raw format.
 * `unreadable`: the clipboard says it holds files, but their paths could not be read.
 */
async function clipboardFiles(items: Electron.ClipboardItem[]): Promise<{ paths: string[]; unreadable: boolean }> {
  const paths: string[] = []
  let saw = false
  for (const item of items) {
    if (item.types.includes('text/uri-list')) {
      saw = true
      const blob = await item.getType('text/uri-list').catch(() => null)
      const text = blob instanceof Blob ? await blob.text() : ''
      paths.push(...filePathsFromUriList(text))
    }
  }
  if (paths.length === 0 && process.platform === 'win32') {
    const raw = 'electron application/osclipboard;format="FileNameW"'
    if (await clipboard.has(raw).catch(() => false)) {
      saw = true
      for (const item of items) {
        const blob = await item.getType(raw).catch(() => null)
        if (!(blob instanceof Blob)) continue
        const path = Buffer.from(await blob.arrayBuffer()).toString('utf16le').replace(/\0[\s\S]*$/, '')
        if (path) paths.push(path)
      }
    }
  }
  return { paths, unreadable: saw && paths.length === 0 }
}

/** Relink… on a missing picture or video: pick the file again. It is copied into the project like any import. */
ipcMain.handle('asset:relink', async (e, src: unknown): Promise<AssetResult> => {
  const win = BrowserWindow.fromWebContents(e.sender)!
  const kind = typeof src === 'string' ? kindOf(src) : null
  if (!kind) return { ok: false, error: 'Bad relink request.' }
  const name = (src as string).replace(/^assets\/[0-9a-f]{8}-/, '')
  const r = await dialog.showOpenDialog(win, {
    title: `Find ${name}`,
    properties: ['openFile'],
    filters: [kind === 'video' ? { name: 'Video', extensions: [...VIDEO_EXTENSIONS] } : { name: 'Images', extensions: [...IMAGE_EXTENSIONS] }]
  })
  if (r.canceled || r.filePaths.length === 0) return { ok: false, canceled: true }
  if (kindOf(r.filePaths[0]!) !== kind) return { ok: false, error: `Pick a ${kind === 'video' ? 'video' : 'picture'} file.` }
  return importAll(r.filePaths.slice(0, 1), e.sender)
})

/** Which of these media files of the open presentation are not on disk. Used once when a presentation opens. */
ipcMain.handle('asset:missing', async (_e, srcs: unknown): Promise<string[]> => {
  if (!Array.isArray(srcs)) return []
  const missing: string[] = []
  for (const src of srcs.slice(0, 5000)) {
    if (typeof src !== 'string') continue
    const file = assetFile(src)
    if (!file || !(await stat(file).then((st) => st.isFile()).catch(() => false))) missing.push(src)
  }
  if (missing.length > 0) log.warn(`${missing.length} media file(s) missing in the open presentation`)
  return missing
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
ipcMain.handle('update:getAuto', () => appearance?.autoUpdate() ?? true)
ipcMain.handle('update:setAuto', (_e, on: unknown) => {
  if (typeof on === 'boolean') appearance?.setAutoUpdate(on)
  return appearance?.autoUpdate() ?? true
})
ipcMain.on('update:install', () => {
  // Write the last changes first, then let the installer take over.
  afterClose = () => updater.install()
  // A real quit: the tray must not keep SciStage running instead (spec M4, R6).
  quitting = true
  requestClose()
})

// ---- lifecycle ------------------------------------------------------------

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  // A second start (a file double-clicked in Explorer, the jump list) only hands its file to this one.
  app.on('second-instance', (_e, argv, cwd) => {
    if (!mainWindow) return
    // Also from the tray (spec M4, R5): the same window, the same presentation.
    showMain()
    const file = deckArg(argv)
    if (!file) return
    // The page switches to it after writing its last changes. A page that is still starting picks it up when it asks.
    if (mainWindow.webContents.isLoading()) presentations.openAtStart(resolve(cwd, file))
    else presentations.requestOpen(resolve(cwd, file))
  })

  void app.whenReady().then(() => {
    app.setAppUserModelId('io.github.tongshuwu1.scistage')
    handleAssetProtocol()
    handlePlayerProtocol()
    appearance = setupAppearance()
    const settings = appearance
    mcp = setupMcp({
      getMain: () => mainWindow,
      presentations,
      lookAt: printing.lookAt,
      setting: () => settings.aiAccess(),
      setSetting: (on) => settings.setAiAccess(on),
      folders: () => settings.aiFolders(),
      setFolders: (list) => settings.setAiFolders(list),
      keepInTray: () => settings.keepInTray(),
      setKeepInTray: (on) => settings.setKeepInTray(on),
      needPerson: () => needPerson(),
      // R1 is read live: turning AI access or the tray setting off removes the icon at once.
      onChange: () => tray.refresh()
    })
    mcp.start()
    tray.refresh()
    buildMenu()
    const file = deckArg(process.argv)
    if (file) presentations.openAtStart(resolve(file))
    mainWindow = createWindow()
    // Quiet background check a few seconds after launch.
    setTimeout(() => updater.check(false), 5000)
  })

  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', () => {
    quitting = true
  })
  app.on('will-quit', () => {
    tray.destroy()
    mcp?.quit()
    void cleanupTempAssets()
  })
}

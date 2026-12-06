import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { parseDeck, serializeDeck, type Deck } from '../core/schema'

const PROJECT_FILE = 'project.json'

/**
 * The renderer never sends file paths. The main process remembers the project
 * folder the user picked in a native dialog and only reads/writes project.json
 * inside it.
 */
let projectDir: string | null = null

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    title: 'SciStage',
    backgroundColor: '#f6f8fa',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })

  // Block navigation away from the app and open external links in the system browser.
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
  return win
}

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
  await fs.mkdir(join(dir, 'assets'), { recursive: true })
  await atomicWrite(join(dir, PROJECT_FILE), serializeDeck(parsed.deck))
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

void app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

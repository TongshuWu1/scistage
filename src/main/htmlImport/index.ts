/**
 * The HTML deck importer's way in (spec I2, design look-mockups/html-import-i2.html): File > Import HTML…
 * and the Home button ask for a file here, a quick look fills the import dialog, the import sends its
 * steps to the dialog as it goes, and its summary fills the report sheet. Cancel leaves nothing behind.
 *
 * Help > Import HTML (developer)… stays for tests and scripts only (SCISTAGE_DEV_IMPORT=1): it runs the
 * same import with system dialogs and no screen of its own.
 */
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { promises as fs } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { importHtmlDeck } from './importDeck'
import { probeHtmlDeck, CANCELED } from './capture'
import { PIXEL_LIMIT } from '../../core/pixels'
import { DEFAULT_DESIGN_SIZE, type ImportEvent, type ImportSummary } from '../../core/htmlCapture'

const libraryDir = (): string => process.env['SCISTAGE_LIBRARY_DIR'] || join(app.getPath('documents'), 'SciStage')

/** Is the developer import offered in the Help menu? Only when a test or script asks for it. */
export const devImportShown = (): boolean => process.env['SCISTAGE_DEV_IMPORT'] === '1'

/** A folder of its own for each import: Imports/<name>, then <name>-2 and so on. */
async function freeFolder(name: string): Promise<string> {
  const parent = join(libraryDir(), 'Imports')
  await fs.mkdir(parent, { recursive: true })
  const stem = name.replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '-').slice(0, 60) || 'deck'
  for (let n = 1; n < 200; n++) {
    const dir = join(parent, n === 1 ? stem : `${stem}-${n}`)
    try {
      await fs.mkdir(dir)
      return dir
    } catch {
      /* taken: try the next name */
    }
  }
  throw new Error('No free folder for the import.')
}

export interface DevImportDeps {
  /** Draws a deck's slides with SciStage's renderer, for the check against the original. */
  render: (deckJson: string, assetsDir: string) => Promise<Buffer[]>
  /** Opens a presentation in the main window. */
  open: (deckFile: string) => void
}

const OPEN_HTML = { properties: ['openFile'] as Electron.OpenDialogOptions['properties'], filters: [{ name: 'HTML decks', extensions: ['html', 'htm'] }] }

/** Help > Import HTML (developer)…: pick an .html deck, import it, say what came out, and offer to open it. */
export async function runDevImport(owner: BrowserWindow | null, deps: DevImportDeps): Promise<void> {
  const open = { title: 'Import an HTML deck (developer)', ...OPEN_HTML }
  const picked = owner ? await dialog.showOpenDialog(owner, open) : await dialog.showOpenDialog(open)
  if (picked.canceled || !picked.filePaths[0]) return
  const file = picked.filePaths[0]
  const outDir = await freeFolder(basename(file, extname(file)))
  const say = (o: Electron.MessageBoxOptions): Promise<Electron.MessageBoxReturnValue> => (owner ? dialog.showMessageBox(owner, o) : dialog.showMessageBox(o))
  const title = owner?.getTitle()
  const result = await importHtmlDeck(file, { outDir, design: DEFAULT_DESIGN_SIZE, render: deps.render, onProgress: (what) => owner?.setTitle(`Importing: ${what}`) })
  if (owner && title !== undefined) owner.setTitle(title)
  if (!result.ok) {
    await say({ type: 'error', title: 'Import HTML', message: 'The deck could not be read.', detail: result.error, buttons: ['OK'] })
    return
  }
  const cap = result.captured
  const m = result.mapping
  const check = result.pixels ? `${result.pixels.filter((p) => p.differs <= PIXEL_LIMIT).length} of ${result.pixels.length} slides match the original` : 'Not checked against the original'
  const sum = result.summary
  const choice = await say({
    type: 'info',
    title: 'Import HTML (developer)',
    message: `${sum.slides} slides, ${sum.editable} editable objects, ${sum.keptAsHtml} kept as HTML.`,
    detail:
      cap && m
        ? `${check}.\nFound by: ${cap.source.how}\nSize: ${cap.size.width} × ${cap.size.height}${cap.responsive ? ' (follows the window)' : ''}\nResources copied: ${cap.report.resources.copied}, failed: ${cap.report.resources.failed.length}\nTook ${cap.report.seconds.toFixed(1)} s${sum.roundTrip ? `\n\n${sum.roundTrip.lines.slice(0, 12).join('\n')}` : ''}\n\nWritten to ${outDir}`
        : `${sum.roundTrip?.lines.join('\n') ?? ''}\nTook ${sum.seconds} s\n\nWritten to ${outDir}`,
    buttons: ['Open the deck', 'Open the report', 'Close'],
    defaultId: 0,
    cancelId: 2
  })
  if (choice.response === 0) deps.open(result.deckFile)
  if (choice.response === 1) await shell.openPath(result.reportFile)
}

// ---- the import dialog's side ------------------------------------------------------------

interface Job {
  file: string
  /** Stops whatever runs now: the quick look or the import. */
  abort: AbortController | null
  outDir: string | null
  deckFile: string | null
  reportFile: string | null
}

export type ImportStartResult = { ok: true; summary: ImportSummary } | { ok: false; canceled: boolean; error: string }

/**
 * The import dialog's calls. The page never handles paths: a job id stands for the file the person picked,
 * and for the folder and report the import wrote.
 */
export function setupHtmlImport(deps: DevImportDeps): void {
  const jobs = new Map<string, Job>()
  let nextId = 1

  ipcMain.handle('import:pick', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const o = { title: 'Import an HTML deck', ...OPEN_HTML }
    const picked = win ? await dialog.showOpenDialog(win, o) : await dialog.showOpenDialog(o)
    const file = picked.filePaths[0]
    if (picked.canceled || !file) return null
    const st = await fs.stat(file)
    const id = `j${nextId++}`
    jobs.set(id, { file, abort: null, outDir: null, deckFile: null, reportFile: null })
    return { id, name: basename(file), folder: dirname(file), bytes: st.size }
  })

  ipcMain.handle('import:probe', async (_e, id: string) => {
    const job = jobs.get(id)
    if (!job) return { ok: false, error: 'Unknown import.' }
    job.abort = new AbortController()
    const r = await probeHtmlDeck(job.file, job.abort.signal)
    job.abort = null
    return r
  })

  ipcMain.handle('import:start', async (e, id: string, size: { width: number; height: number } | null): Promise<ImportStartResult> => {
    const job = jobs.get(id)
    if (!job) return { ok: false, canceled: false, error: 'Unknown import.' }
    const abort = new AbortController()
    job.abort = abort
    const send = (ev: ImportEvent): void => {
      if (!e.sender.isDestroyed()) e.sender.send('import:event', id, ev)
    }
    const outDir = await freeFolder(basename(job.file, extname(job.file)))
    job.outDir = outDir
    const design = size && size.width > 0 && size.height > 0 ? { width: Math.round(size.width), height: Math.round(size.height) } : DEFAULT_DESIGN_SIZE
    const r = await importHtmlDeck(job.file, { outDir, design, render: deps.render, onEvent: send, signal: abort.signal })
    job.abort = null
    if (!r.ok || abort.signal.aborted) {
      // Nothing is left behind: not a half-written deck, and not an empty folder in the library.
      await fs.rm(outDir, { recursive: true, force: true }).catch(() => undefined)
      job.outDir = null
      const canceled = abort.signal.aborted || (!r.ok && r.error === CANCELED)
      return { ok: false, canceled, error: canceled ? CANCELED : r.ok ? CANCELED : r.error }
    }
    job.deckFile = r.deckFile
    job.reportFile = r.reportFile
    return { ok: true, summary: { ...r.summary, folder: displayFolder(outDir) } }
  })

  ipcMain.handle('import:cancel', (_e, id: string) => {
    const job = jobs.get(id)
    job?.abort?.abort()
    return true
  })

  ipcMain.handle('import:openReport', async (_e, id: string) => {
    const f = jobs.get(id)?.reportFile
    if (f) await shell.openPath(f)
  })

  ipcMain.handle('import:edit', (_e, id: string) => {
    const f = jobs.get(id)?.deckFile
    if (f) deps.open(f)
    jobs.delete(id)
  })

  ipcMain.handle('import:close', (_e, id: string) => {
    jobs.get(id)?.abort?.abort()
    jobs.delete(id)
  })
}

/** "Documents\SciStage\Imports" rather than the whole path, when the deck is in the library. */
function displayFolder(outDir: string): string {
  const parent = dirname(outDir)
  const docs = app.getPath('documents')
  return parent.startsWith(docs) ? `Documents${parent.slice(docs.length)}` : parent
}

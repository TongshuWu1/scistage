/**
 * The developer entry to the HTML deck importer (spec I2). There is no real import UI yet: mapping a
 * captured deck to SciStage objects (6.5) comes with the format 5 model, so this only runs the capture
 * and says where it wrote it.
 */
import { app, BrowserWindow, dialog, shell } from 'electron'
import { promises as fs } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { importHtmlDeck } from './importDeck'
import { PIXEL_LIMIT } from '../../core/pixels'
import { DEFAULT_DESIGN_SIZE } from '../../core/htmlCapture'

const libraryDir = (): string => process.env['SCISTAGE_LIBRARY_DIR'] || join(app.getPath('documents'), 'SciStage')

/** Is the developer import offered in the menu? Not in a release, unless it is asked for. */
export const devImportShown = (): boolean => !app.isPackaged || process.env['SCISTAGE_DEV_IMPORT'] === '1'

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

/** Help > Import HTML (developer)…: pick an .html deck, import it, say what came out, and offer to open it. */
export async function runDevImport(owner: BrowserWindow | null, deps: DevImportDeps): Promise<void> {
  const open = { title: 'Import an HTML deck (developer)', properties: ['openFile'] as Electron.OpenDialogOptions['properties'], filters: [{ name: 'HTML decks', extensions: ['html', 'htm'] }] }
  const picked = owner ? await dialog.showOpenDialog(owner, open) : await dialog.showOpenDialog(open)
  if (picked.canceled || !picked.filePaths[0]) return
  const file = picked.filePaths[0]
  const outDir = await freeFolder(basename(file, extname(file)))
  const say = (o: Electron.MessageBoxOptions): Promise<Electron.MessageBoxReturnValue> => (owner ? dialog.showMessageBox(owner, o) : dialog.showMessageBox(o))
  // The title bar says how far it got, so a long import never looks frozen.
  const title = owner?.getTitle()
  const result = await importHtmlDeck(file, { outDir, design: DEFAULT_DESIGN_SIZE, render: deps.render, onProgress: (what) => owner?.setTitle(`Importing: ${what}`) })
  if (owner && title !== undefined) owner.setTitle(title)
  if (!result.ok) {
    await say({ type: 'error', title: 'Import HTML', message: 'The deck could not be read.', detail: result.error, buttons: ['OK'] })
    return
  }
  const r = result.captured.report
  const m = result.mapping
  const check = result.pixels ? `${result.pixels.filter((p) => p.differs <= PIXEL_LIMIT).length} of ${result.pixels.length} slides match the original` : 'Not checked against the original'
  const choice = await say({
    type: 'info',
    title: 'Import HTML (developer)',
    message: `${r.slides} slides, ${m.editable} editable objects, ${m.keptAsHtml} kept as HTML.`,
    detail: `${check}.\nFound by: ${result.captured.source.how}\nSize: ${result.captured.size.width} × ${result.captured.size.height}${result.captured.responsive ? ' (follows the window)' : ''}\nResources copied: ${r.resources.copied}, failed: ${r.resources.failed.length}\nTook ${r.seconds.toFixed(1)} s\n\nWritten to ${outDir}`,
    buttons: ['Open the deck', 'Open the report', 'Close'],
    defaultId: 0,
    cancelId: 2
  })
  if (choice.response === 0) deps.open(result.deckFile)
  if (choice.response === 1) await shell.openPath(result.reportFile)
}

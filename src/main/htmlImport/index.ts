/**
 * The developer entry to the HTML deck importer (spec I2). There is no real import UI yet: mapping a
 * captured deck to SciStage objects (6.5) comes with the format 5 model, so this only runs the capture
 * and says where it wrote it.
 */
import { app, BrowserWindow, dialog, shell } from 'electron'
import { promises as fs } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { captureHtmlDeck } from './capture'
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

/** Help > Import HTML (developer)…: pick an .html deck, capture it, and say what came out. */
export async function runDevImport(owner: BrowserWindow | null): Promise<void> {
  const open = { title: 'Import an HTML deck (developer)', properties: ['openFile'] as Electron.OpenDialogOptions['properties'], filters: [{ name: 'HTML decks', extensions: ['html', 'htm'] }] }
  const picked = owner ? await dialog.showOpenDialog(owner, open) : await dialog.showOpenDialog(open)
  if (picked.canceled || !picked.filePaths[0]) return
  const file = picked.filePaths[0]
  const outDir = await freeFolder(basename(file, extname(file)))
  const say = (o: Electron.MessageBoxOptions): Promise<Electron.MessageBoxReturnValue> => (owner ? dialog.showMessageBox(owner, o) : dialog.showMessageBox(o))
  const result = await captureHtmlDeck(file, { outDir, design: DEFAULT_DESIGN_SIZE })
  if (!result.ok) {
    await say({ type: 'error', title: 'Import HTML', message: 'The deck could not be read.', detail: result.error, buttons: ['OK'] })
    return
  }
  const r = result.deck.report
  const choice = await say({
    type: 'info',
    title: 'Import HTML (developer)',
    message: `${r.slides} slides, ${r.steps} clicks, ${r.elements} elements.`,
    detail: `Found by: ${result.deck.source.how}\nMoved on with: ${result.deck.source.driven}\nSize: ${result.deck.size.width} × ${result.deck.size.height}${result.deck.responsive ? ' (follows the window)' : ''}\nResources copied: ${r.resources.copied}, failed: ${r.resources.failed.length}\nTook ${r.seconds.toFixed(1)} s\n\nWritten to ${outDir}`,
    buttons: ['Open the report', 'Close'],
    defaultId: 0,
    cancelId: 1
  })
  if (choice.response === 0) await shell.openPath(result.reportFile)
}

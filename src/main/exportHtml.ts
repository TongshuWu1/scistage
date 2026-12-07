import { BrowserWindow, dialog, ipcMain } from 'electron'
import { createWriteStream, promises as fs } from 'node:fs'
import { basename, join } from 'node:path'
import { once } from 'node:events'
import { parseDeck, type Deck } from '../core/schema'
import { deckAssets, fontFaceCss, playerHtmlParts, selfContainedProblems, type FontFile } from '../core/exportHtml'
import { assetFile } from './assets'

/** The built player and its fonts (see vite.player.config.ts and scripts/player-resources.mjs). */
const PLAYER_DIR = join(__dirname, '../player')

/** Above this size one file gets unwieldy (mostly because of video), and a folder is offered instead. */
const limitBytes = (): number => {
  // Lets the automated test reach the "too large" path without a 100 MB video.
  const mb = Number(process.env['SCISTAGE_EXPORT_LIMIT_MB'])
  return (Number.isFinite(mb) && mb > 0 ? mb : 100) * 1024 * 1024
}

export type ExportResult = { ok: true; path: string; kind: 'file' | 'folder'; bytes: number; missing: string[] } | { ok: false; error: string } | { ok: false; canceled: true }

interface Found {
  src: string
  file: string
  size: number
}

const safeName = (title: string): string => title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'presentation'

async function playerResources(): Promise<{ template: string; fonts: FontFile[]; katexCss: string }> {
  const [template, fontsJson, katexCss] = await Promise.all([fs.readFile(join(PLAYER_DIR, 'player.html'), 'utf8'), fs.readFile(join(PLAYER_DIR, 'fonts.json'), 'utf8'), fs.readFile(join(PLAYER_DIR, 'katex.css'), 'utf8')])
  return { template, fonts: JSON.parse(fontsJson) as FontFile[], katexCss }
}

/** The deck's pictures and videos on disk. Files that have gone missing are listed, not fatal. */
async function findAssets(deck: Deck): Promise<{ found: Found[]; missing: string[] }> {
  const found: Found[] = []
  const missing: string[] = []
  for (const src of deckAssets(deck)) {
    const file = assetFile(src)
    try {
      const st = file ? await fs.stat(file) : null
      if (file && st?.isFile()) found.push({ src, file, size: st.size })
      else missing.push(src)
    } catch {
      missing.push(src)
    }
  }
  return { found, missing }
}

/** Append a file to the stream as base64 text, a piece at a time. */
async function writeBase64(out: NodeJS.WritableStream, file: string): Promise<void> {
  const handle = await fs.open(file, 'r')
  try {
    // A multiple of 3 bytes, so each piece encodes without padding in the middle.
    const buffer = Buffer.alloc(3 * 256 * 1024)
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null)
      if (bytesRead === 0) break
      if (!out.write(buffer.subarray(0, bytesRead).toString('base64'))) await once(out, 'drain')
    }
  } finally {
    await handle.close()
  }
}

async function writeSingleFile(target: string, deck: Deck, found: Found[]): Promise<number> {
  const { template, fonts, katexCss } = await playerResources()
  const fontData = new Map<string, string>()
  for (const f of fonts) fontData.set(f.file, (await fs.readFile(join(PLAYER_DIR, 'fonts', f.file))).toString('base64'))
  const parts = playerHtmlParts({ template, deck, fontCss: fontFaceCss(fonts, (f) => `data:font/woff2;base64,${fontData.get(f)!}`), katexCss, singleFile: true })
  // Last line of defence: never write a "works anywhere" file that would need the network or SciStage.
  const problems = selfContainedProblems(parts.before + parts.after, { singleFile: true })
  if (problems.length > 0) throw new Error(`The page would not be self-contained (${problems[0]}).`)

  const tmp = `${target}.tmp-${process.pid}`
  const out = createWriteStream(tmp, { encoding: 'utf8' })
  try {
    out.write(parts.before)
    for (const a of found) {
      out.write(parts.assetOpen(a.src))
      await writeBase64(out, a.file)
      out.write(parts.assetClose)
    }
    out.end(parts.after)
    await once(out, 'finish')
    await fs.rename(tmp, target)
  } catch (err) {
    out.destroy()
    await fs.rm(tmp, { force: true }).catch(() => undefined)
    throw err
  }
  return (await fs.stat(target)).size
}

async function writeFolder(dir: string, deck: Deck, found: Found[]): Promise<number> {
  const { template, fonts, katexCss } = await playerResources()
  const parts = playerHtmlParts({ template, deck, fontCss: fontFaceCss(fonts, (f) => `fonts/${f}`), katexCss, singleFile: false })
  const problems = selfContainedProblems(parts.before + parts.after, { singleFile: false })
  if (problems.length > 0) throw new Error(`The page would not be self-contained (${problems[0]}).`)
  await fs.mkdir(join(dir, 'fonts'), { recursive: true })
  await fs.mkdir(join(dir, 'assets'), { recursive: true })
  let bytes = 0
  for (const f of fonts) await fs.copyFile(join(PLAYER_DIR, 'fonts', f.file), join(dir, 'fonts', f.file))
  for (const a of found) {
    await fs.copyFile(a.file, join(dir, 'assets', basename(a.file)))
    bytes += a.size
  }
  const html = parts.before + parts.after
  await fs.writeFile(join(dir, 'index.html'), html, 'utf8')
  return bytes + Buffer.byteLength(html)
}

/** File > Export > Single HTML File… */
export function setupHtmlExport(): void {
  ipcMain.handle('export:html', async (e, deckJson: unknown): Promise<ExportResult> => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win || typeof deckJson !== 'string') return { ok: false, error: 'Bad export request.' }
    const parsed = parseDeck(deckJson)
    if (!parsed.ok) return { ok: false, error: parsed.error }
    const deck = parsed.deck
    try {
      const { found, missing } = await findAssets(deck)
      // base64 makes embedded files a third larger; the player and fonts add about 2 MB.
      const estimate = Math.ceil((found.reduce((n, a) => n + a.size, 0) * 4) / 3) + 2 * 1024 * 1024
      let asFolder = false
      if (estimate > limitBytes()) {
        const mb = Math.round(estimate / 1024 / 1024)
        const choice = await dialog.showMessageBox(win, {
          type: 'question',
          title: 'Large presentation',
          message: `As one file this presentation would be about ${mb} MB.`,
          detail: 'Files that large can be slow to open and hard to send. A folder keeps the pictures and video as separate files next to index.html; send the whole folder (for example zipped).',
          buttons: ['Export as folder', 'Export one file anyway', 'Cancel'],
          defaultId: 0,
          cancelId: 2
        })
        if (choice.response === 2) return { ok: false, canceled: true }
        asFolder = choice.response === 0
      }

      if (asFolder) {
        const r = await dialog.showOpenDialog(win, { title: 'Choose an empty folder for the exported presentation', properties: ['openDirectory', 'createDirectory'] })
        if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true }
        const dir = r.filePaths[0]
        const bytes = await writeFolder(dir, deck, found)
        return { ok: true, path: join(dir, 'index.html'), kind: 'folder', bytes, missing }
      }
      const r = await dialog.showSaveDialog(win, { title: 'Export as a single HTML file', defaultPath: `${safeName(deck.title)}.html`, filters: [{ name: 'Web page', extensions: ['html'] }] })
      if (r.canceled || !r.filePath) return { ok: false, canceled: true }
      const target = /\.html?$/i.test(r.filePath) ? r.filePath : `${r.filePath}.html`
      const bytes = await writeSingleFile(target, deck, found)
      return { ok: true, path: target, kind: 'file', bytes, missing }
    } catch (err) {
      return { ok: false, error: `Could not export: ${(err as Error).message}` }
    }
  })
}

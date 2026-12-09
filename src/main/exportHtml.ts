import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import log from 'electron-log/main'
import { createWriteStream, promises as fs } from 'node:fs'
import { basename, join } from 'node:path'
import { once } from 'node:events'
import { finished } from 'node:stream/promises'
import type { Writable } from 'node:stream'
import { parseDeck, type Deck } from '../core/schema'
import { SINGLE_FILE_CSP, deckAssets, fontFaceCss, mimeOf, playerHtmlParts, selfContainedProblems, type FontFile } from '../core/exportHtml'
import { ASSETS_MARK, assetDataUrl, buildPlayerDocument } from '../core/playerDoc'
import { deckPageRuntimeScript, deckRuntimeScript } from '../core/deckRuntime'
import { safeFileName } from '../core/print'
import { describeFileError, fileErrorCode } from '../core/fileErrors'
import { assetFile, codeAssetFile } from './assets'

/** The built player and its fonts (see vite.player.config.ts and scripts/player-resources.mjs). */
const PLAYER_DIR = join(__dirname, '../player')
/** The player of an exported HTML deck (vite.playerdoc.config.ts). */
const PLAYER_DOC = join(__dirname, '../player-doc/player-doc.js')

/** Above this size one file gets unwieldy (mostly because of video), and a folder is offered instead. */
const limitBytes = (): number => {
  // Lets the automated test reach the "too large" path without a 100 MB video.
  const mb = Number(process.env['SCISTAGE_EXPORT_LIMIT_MB'])
  return (Number.isFinite(mb) && mb > 0 ? mb : 100) * 1024 * 1024
}

/** `notes`: speaker notes are inside the page (the deck has some, and its Speaker notes button is on). */
export type ExportResult = { ok: true; path: string; kind: 'file' | 'folder'; bytes: number; missing: string[]; notes: boolean } | { ok: false; error: string } | { ok: false; canceled: true }

interface Found {
  src: string
  file: string
  size: number
}

async function playerResources(): Promise<{ template: string; fonts: FontFile[]; katexCss: string }> {
  const [template, fontsJson, katexCss] = await Promise.all([fs.readFile(join(PLAYER_DIR, 'player.html'), 'utf8'), fs.readFile(join(PLAYER_DIR, 'fonts.json'), 'utf8'), fs.readFile(join(PLAYER_DIR, 'katex.css'), 'utf8')])
  return { template, fonts: JSON.parse(fontsJson) as FontFile[], katexCss }
}

/** The deck's pictures and videos on disk. Files that have gone missing are listed, not fatal. */
export async function findAssets(deck: Deck): Promise<{ found: Found[]; missing: string[] }> {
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

/** Append a file to the stream as base64 text, a piece at a time. `closed` settles when the stream ends or fails. */
async function writeBase64(out: Writable, file: string, closed: Promise<void>): Promise<void> {
  const handle = await fs.open(file, 'r')
  try {
    // A multiple of 3 bytes, so each piece encodes without padding in the middle.
    const buffer = Buffer.alloc(3 * 256 * 1024)
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null)
      if (bytesRead === 0) break
      // A stream that failed never drains: waiting for it alone would wait for ever (W14.1).
      if (out.destroyed) return
      if (!out.write(buffer.subarray(0, bytesRead).toString('base64'))) await Promise.race([once(out, 'drain'), closed])
    }
  } finally {
    await handle.close()
  }
}

/**
 * Write `target` through a temporary file as a stream, then rename. The stream is listened to from the moment it is
 * opened: a place that cannot be written says so while the pictures are still being read, and before W14.1 nobody
 * was listening then, so the export never ended and the error went to the log as an uncaught one.
 */
async function writeStreamed(target: string, body: (out: Writable, closed: Promise<void>) => Promise<void>): Promise<void> {
  const tmp = `${target}.tmp-${process.pid}`
  const out = createWriteStream(tmp, { encoding: 'utf8' })
  const closed = finished(out)
  // Its failure is reported below, by whichever await meets it first; this only keeps it from being "unhandled".
  closed.catch(() => undefined)
  try {
    await Promise.race([body(out, closed), closed])
    await closed
    await fs.rename(tmp, target)
  } catch (err) {
    out.destroy()
    await fs.rm(tmp, { force: true }).catch(() => undefined)
    throw err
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

  await writeStreamed(target, async (out, closed) => {
    out.write(parts.before)
    for (const a of found) {
      out.write(parts.assetOpen(a.src))
      await writeBase64(out, a.file, closed)
      out.write(parts.assetClose)
    }
    out.end(parts.after)
  })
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

// ---- an imported HTML deck: the page is the deck itself (spec I 9) ----------------------------------

/** Slides of an imported deck, drawn by the renderer as markup. */
export interface SlideMarkup {
  id: string
  markup: string
  hashes?: Record<string, string>
}
const isHashes = (h: unknown): boolean => h === undefined || (typeof h === 'object' && h !== null && Object.values(h).every((v) => typeof v === 'string'))
const isSlideMarkup = (v: unknown): v is SlideMarkup[] => Array.isArray(v) && v.every((x) => typeof x === 'object' && x !== null && typeof (x as SlideMarkup).id === 'string' && typeof (x as SlideMarkup).markup === 'string' && isHashes((x as SlideMarkup).hashes))

/** The deck's code files (assets/code/…) on disk. */
async function codeFiles(deck: Deck): Promise<{ src: string; file: string }[]> {
  const out: { src: string; file: string }[] = []
  for (const c of deck.code ?? []) {
    // (assets/code/… is a folder of its own: assetFile knows plain asset names only.)
    const file = c.file ? codeAssetFile(c.file) : null
    if (c.file && file && (await fs.stat(file).catch(() => null))?.isFile()) out.push({ src: c.file, file })
  }
  return out
}

async function docPage(deck: Deck, slides: SlideMarkup[], o: { singleFile: boolean; fontUrl: (f: string) => string; codeText?: Record<string, string>; inlineAsset?: (src: string) => string | null; runtime?: string }): Promise<string> {
  const { fonts, katexCss } = await playerResources()
  const player = await fs.readFile(PLAYER_DOC, 'utf8')
  // The deck's code runs as in the app's slide show: the same runtime first (frame stubs, navigation kept by SciStage).
  // In the app's slide show (showPage) it is the framed one, which also talks to the app: still one runtime per page.
  const runtime = (deck.code ?? []).length > 0 ? (o.runtime ?? deckPageRuntimeScript(deck.codeStubs ?? [])) : undefined
  return buildPlayerDocument({ deck, slides, fontCss: fontFaceCss(fonts, o.fontUrl), katexCss, player, ...(runtime ? { runtime } : {}), ...(o.codeText ? { codeText: o.codeText } : {}), assetsMark: o.singleFile, ...(o.singleFile ? { csp: SINGLE_FILE_CSP } : {}), ...(o.inlineAsset ? { inlineAsset: o.inlineAsset } : {}) })
}

/**
 * The page the in-app slide show runs a deck's code in (spec I 7.4): the same page as the folder export, served
 * at player://show/<token>/ (see main/player.ts). Its fonts are at fonts/…, the deck's files at assets/….
 * Null when the page's player was not built (then the show draws the deck itself, and the code does not run).
 */
export async function showPage(deck: Deck, slides: SlideMarkup[]): Promise<string | null> {
  if (!deck.styles || !isSlideMarkup(slides)) return null
  try {
    return await docPage(deck, slides, { singleFile: false, fontUrl: (f) => `fonts/${f}`, runtime: deckRuntimeScript(deck.codeStubs ?? []) })
  } catch (err) {
    console.error('SciStage: the show page could not be built', err)
    return null
  }
}

/** One of the player's own font files on disk, by name (fonts/<name> on the show page). */
export const playerFontFile = (name: string): string => join(PLAYER_DIR, 'fonts', name)

async function writeDocSingleFile(target: string, deck: Deck, found: Found[], slides: SlideMarkup[]): Promise<number> {
  const { fonts } = await playerResources()
  const fontData = new Map<string, string>()
  for (const f of fonts) fontData.set(f.file, (await fs.readFile(join(PLAYER_DIR, 'fonts', f.file))).toString('base64'))
  const codeText: Record<string, string> = {}
  for (const c of await codeFiles(deck)) codeText[c.src] = await fs.readFile(c.file, 'utf8')
  // The pictures, videos and fonts the slides and the CSS point at are written there as data: URLs (each
  // with its name), so they show at once, also without script, and nothing asks the network. Files only the
  // deck's code asks for go in as embedded blocks that the player turns into addresses.
  const byName = new Map(found.map((a) => [a.src, a]))
  const dataUrls = new Map<string, string>()
  for (const a of found) dataUrls.set(a.src, assetDataUrl(a.src, mimeOf(a.src), (await fs.readFile(a.file)).toString('base64')))
  const inlined = new Set<string>()
  const inlineAsset = (src: string): string | null => {
    const url = dataUrls.get(src)
    if (url) inlined.add(src)
    return url ?? null
  }
  const page = await docPage(deck, slides, { singleFile: true, fontUrl: (f) => `data:font/woff2;base64,${fontData.get(f)!}`, codeText, inlineAsset })
  dataUrls.clear()
  const rest = [...byName.values()].filter((a) => !inlined.has(a.src))
  const at = page.indexOf(ASSETS_MARK)
  await writeStreamed(target, async (out, closed) => {
    out.write(page.slice(0, at))
    // The pictures and videos go in as base64 text; the player turns them into addresses at load.
    for (const a of rest) {
      out.write(`<script type="application/octet-stream" data-asset="${a.src}" data-mime="${mimeOf(a.src)}">`)
      await writeBase64(out, a.file, closed)
      out.write('</script>')
    }
    // With no blocks the mark stays: the hash was taken with it in place, so the page reads as unchanged on re-import.
    if (rest.length === 0) out.write(ASSETS_MARK)
    out.end(page.slice(at + ASSETS_MARK.length))
  })
  return (await fs.stat(target)).size
}

async function writeDocFolder(dir: string, deck: Deck, found: Found[], slides: SlideMarkup[]): Promise<number> {
  const { fonts } = await playerResources()
  const page = await docPage(deck, slides, { singleFile: false, fontUrl: (f) => `fonts/${f}` })
  await fs.mkdir(join(dir, 'fonts'), { recursive: true })
  await fs.mkdir(join(dir, 'assets', 'code'), { recursive: true })
  let bytes = 0
  for (const f of fonts) await fs.copyFile(join(PLAYER_DIR, 'fonts', f.file), join(dir, 'fonts', f.file))
  for (const a of [...found, ...(await codeFiles(deck))]) {
    // Keep each file at the address the page uses (assets/… or assets/code/…).
    await fs.copyFile(a.file, join(dir, a.src))
    bytes += (await fs.stat(a.file)).size
  }
  await fs.writeFile(join(dir, 'index.html'), page, 'utf8')
  return bytes + Buffer.byteLength(page)
}

/**
 * What the person reads when an export fails (W14.5): a plain sentence for what the file system said, the app's own
 * reason as it is ("drawing the slides took too long"). What was thrown goes to the log word for word.
 */
/** True when DIR holds an index.html that SciStage wrote (the generator mark every exported page carries). */
export async function isSciStageExport(dir: string): Promise<boolean> {
  const fh = await fs.open(join(dir, 'index.html'), 'r').catch(() => null)
  if (!fh) return false
  try {
    const buf = Buffer.alloc(65536)
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    return /<meta name="generator" content="SciStage"/.test(buf.toString('utf8', 0, bytesRead))
  } finally {
    await fh.close()
  }
}

export function exportFailure(what: string, err: unknown): string {
  const d = describeFileError(err, 'write')
  log.warn(`${what}: ${d.detail}`)
  return fileErrorCode(err) ? `${what}. ${d.error}` : `${what}: ${d.detail}`
}

/**
 * What was exported in this run of the app, by the path the result names, and the file to show for it. "Show in
 * folder" on the note after an export (W18.8) opens only these: the page cannot ask for any other place.
 */
const exported = new Map<string, string>()
export const noteExported = (path: string, item = path): void => void exported.set(path, item)

/** File > Export > Single HTML File… */
export function setupHtmlExport(): void {
  ipcMain.handle('export:show', (_e, path: unknown): void => {
    const item = typeof path === 'string' ? exported.get(path) : undefined
    if (item) shell.showItemInFolder(item)
  })
  ipcMain.handle('export:html', async (e, deckJson: unknown, slidesRaw?: unknown): Promise<ExportResult> => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win || typeof deckJson !== 'string') return { ok: false, error: 'Bad export request.' }
    const parsed = parseDeck(deckJson)
    if (!parsed.ok) return { ok: false, error: parsed.error }
    // Speaker notes switched off in the slide show controls: the notes are not in the page at all (W14.3). The page
    // gets a copy of the deck without them; the presentation itself is not touched.
    const notesOn = parsed.deck.controls.buttons.notes
    const deck: Deck = notesOn ? parsed.deck : { ...parsed.deck, slides: parsed.deck.slides.map((sl) => (sl.notes ? { ...sl, notes: '' } : sl)) }
    const notes = notesOn && deck.slides.some((sl) => sl.notes.trim() !== '')
    // An imported HTML deck comes with its slides drawn as markup: its page is the deck itself.
    // An imported deck is exported as its own readable page (spec I 9); without the slides' markup, the earlier player.
    const slides = isSlideMarkup(slidesRaw) && deck.styles ? slidesRaw : null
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
        const r = await dialog.showOpenDialog(win, { title: 'Choose a folder for the exported presentation', properties: ['openDirectory', 'createDirectory'] })
        if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true }
        // Nothing is written among the person's other files (W14.2): a folder that holds anything gets a new folder
        // inside it, named after the presentation. Only if that one is there already is replacing asked about.
        // A folder that is itself an earlier SciStage export (its index.html carries the generator mark) is written
        // into after the same question, never nested (audit N-115a).
        let dir = r.filePaths[0]
        const askReplace = async (message: string): Promise<boolean> => {
          const choice = await dialog.showMessageBox(win, {
            type: 'warning',
            title: 'Replace the exported presentation?',
            message,
            detail: 'Replace writes the exported presentation over the files of the same names there. Other files in it are left alone.',
            buttons: ['Replace', 'Cancel'],
            defaultId: 1,
            cancelId: 1
          })
          return choice.response === 0
        }
        if ((await fs.readdir(dir)).length > 0) {
          if (await isSciStageExport(dir)) {
            if (!(await askReplace(`The folder "${basename(dir)}" already has an exported presentation in it.`))) return { ok: false, canceled: true }
          } else {
            dir = join(dir, safeFileName(deck.title))
            const there = await fs.readdir(dir).catch(() => null)
            if (there && there.length > 0 && !(await askReplace(`This folder already has a folder "${basename(dir)}" with files in it.`))) {
              return { ok: false, canceled: true }
            }
            await fs.mkdir(dir, { recursive: true })
          }
        }
        const bytes = slides ? await writeDocFolder(dir, deck, found, slides) : await writeFolder(dir, deck, found)
        noteExported(join(dir, 'index.html'))
        return { ok: true, path: join(dir, 'index.html'), kind: 'folder', bytes, missing, notes }
      }
      const r = await dialog.showSaveDialog(win, { title: 'Export as a single HTML file', defaultPath: `${safeFileName(deck.title)}.html`, filters: [{ name: 'Web page', extensions: ['html'] }] })
      if (r.canceled || !r.filePath) return { ok: false, canceled: true }
      const target = /\.html?$/i.test(r.filePath) ? r.filePath : `${r.filePath}.html`
      const bytes = slides ? await writeDocSingleFile(target, deck, found, slides) : await writeSingleFile(target, deck, found)
      noteExported(target)
      return { ok: true, path: target, kind: 'file', bytes, missing, notes }
    } catch (err) {
      return { ok: false, error: exportFailure('Could not export', err) }
    }
  })
}

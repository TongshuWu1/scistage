import { BrowserWindow, dialog, ipcMain } from 'electron'
import { createWriteStream, promises as fs } from 'node:fs'
import { basename, join } from 'node:path'
import { once } from 'node:events'
import { parseDeck, type Deck } from '../core/schema'
import { SINGLE_FILE_CSP, deckAssets, fontFaceCss, mimeOf, playerHtmlParts, selfContainedProblems, type FontFile } from '../core/exportHtml'
import { LAYER_KATEX } from '../core/playerDoc'
import { ASSETS_MARK, assetDataUrl, buildPlayerDocument } from '../core/playerDoc'
import { deckPageRuntimeScript, deckRuntimeScript } from '../core/deckRuntime'
import { safeFileName } from '../core/print'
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

export type ExportResult = { ok: true; path: string; kind: 'file' | 'folder'; bytes: number; missing: string[] } | { ok: false; error: string } | { ok: false; canceled: true }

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
  // KaTeX's rules for layers of SciStage objects that show math (step 4): one stylesheet, referenced by each such layer.
  if (slides.some((x) => x.markup.includes(LAYER_KATEX))) {
    const { katexCss } = await playerResources()
    dataUrls.set(LAYER_KATEX, assetDataUrl(LAYER_KATEX, 'text/css', Buffer.from(katexCss).toString('base64')))
  }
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
  const tmp = `${target}.tmp-${process.pid}`
  const out = createWriteStream(tmp, { encoding: 'utf8' })
  try {
    out.write(page.slice(0, at))
    // The pictures and videos go in as base64 text; the player turns them into addresses at load.
    for (const a of rest) {
      out.write(`<script type="application/octet-stream" data-asset="${a.src}" data-mime="${mimeOf(a.src)}">`)
      await writeBase64(out, a.file)
      out.write('</script>')
    }
    // With no blocks the mark stays: the hash was taken with it in place, so the page reads as unchanged on re-import.
    if (rest.length === 0) out.write(ASSETS_MARK)
    out.end(page.slice(at + ASSETS_MARK.length))
    await once(out, 'finish')
    await fs.rename(tmp, target)
  } catch (err) {
    out.destroy()
    await fs.rm(tmp, { force: true }).catch(() => undefined)
    throw err
  }
  return (await fs.stat(target)).size
}

async function writeDocFolder(dir: string, deck: Deck, found: Found[], slides: SlideMarkup[]): Promise<number> {
  const { fonts } = await playerResources()
  const page = await docPage(deck, slides, { singleFile: false, fontUrl: (f) => `fonts/${f}` })
  // KaTeX's rules for layers of SciStage objects that show math (step 4), once, next to the deck's files.
  if (slides.some((x) => x.markup.includes(LAYER_KATEX))) {
    await fs.mkdir(join(dir, 'assets'), { recursive: true })
    await fs.writeFile(join(dir, LAYER_KATEX), (await playerResources()).katexCss)
  }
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

/** File > Export > Single HTML File… */
/** Decks made in SciStage are exported as a readable page too (N1). Off until it matches the earlier player. */
export const nativePage = (): boolean => process.env['SCISTAGE_NATIVE_PAGE'] === '1'

export function setupHtmlExport(): void {
  ipcMain.handle('export:html', async (e, deckJson: unknown, slidesRaw?: unknown): Promise<ExportResult> => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win || typeof deckJson !== 'string') return { ok: false, error: 'Bad export request.' }
    const parsed = parseDeck(deckJson)
    if (!parsed.ok) return { ok: false, error: parsed.error }
    const deck = parsed.deck
    // An imported HTML deck comes with its slides drawn as markup: its page is the deck itself.
    // An imported deck is exported as its own readable page (spec I 9); without the slides' markup, the earlier player.
    // A deck made in SciStage goes through the same page only with SCISTAGE_NATIVE_PAGE=1 (N1, being checked against the earlier player).
    const slides = isSlideMarkup(slidesRaw) && (deck.styles || nativePage()) ? slidesRaw : null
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
        const bytes = slides ? await writeDocFolder(dir, deck, found, slides) : await writeFolder(dir, deck, found)
        return { ok: true, path: join(dir, 'index.html'), kind: 'folder', bytes, missing }
      }
      const r = await dialog.showSaveDialog(win, { title: 'Export as a single HTML file', defaultPath: `${safeFileName(deck.title)}.html`, filters: [{ name: 'Web page', extensions: ['html'] }] })
      if (r.canceled || !r.filePath) return { ok: false, canceled: true }
      const target = /\.html?$/i.test(r.filePath) ? r.filePath : `${r.filePath}.html`
      const bytes = slides ? await writeDocSingleFile(target, deck, found, slides) : await writeSingleFile(target, deck, found)
      return { ok: true, path: target, kind: 'file', bytes, missing }
    } catch (err) {
      return { ok: false, error: `Could not export: ${(err as Error).message}` }
    }
  })
}

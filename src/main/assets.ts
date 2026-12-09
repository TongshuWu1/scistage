import { app, protocol } from 'electron'
import { createHash } from 'node:crypto'
import { createReadStream, promises as fs } from 'node:fs'
import { basename, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { assetFileName, assetNameFromUrlPath, extensionOf, kindOf, MIME, parseRange, type MediaKind } from '../core/assets'

export interface ImportedAsset {
  /** Value to store in a component, e.g. "assets/3f9a1c2e-robot.png". */
  src: string
  kind: MediaKind
}

/**
 * Where the current project's media lives. A saved project uses <project>/assets.
 * A project that has never been saved uses a temp folder, copied over on first save.
 */
let assetDir: string | null = null
const tempDirs: string[] = []

async function ensureDir(): Promise<string> {
  if (assetDir) return assetDir
  assetDir = await fs.mkdtemp(join(app.getPath('temp'), 'scistage-assets-'))
  tempDirs.push(assetDir)
  return assetDir
}

/** Where a file of the current project is on disk ("assets/<name>"), or null if the name is not a plain asset name. */
export function assetFile(src: string): string | null {
  const name = assetNameFromUrlPath('/' + src)
  return name && assetDir ? join(assetDir, name) : null
}

/** Where a file of the deck's code is on disk ("assets/code/<name>" or "assets/<name>", spec I 7.1), or null. */
export function codeAssetFile(src: string): string | null {
  const m = /^assets\/code\/([A-Za-z0-9_-][A-Za-z0-9._-]*)$/.exec(src)
  if (m) return assetDir ? join(assetDir, 'code', m[1]!) : null
  return assetFile(src)
}

/** A project folder was opened: serve its assets. */
export function useProjectAssets(projectDir: string): void {
  assetDir = join(projectDir, 'assets')
}

/** New unsaved project: start with an empty temp store on first import. */
export function resetAssets(): void {
  assetDir = null
}

/** The project is being saved into projectDir: bring every asset along. Nothing is deleted. */
export async function moveAssetsTo(projectDir: string): Promise<void> {
  const target = join(projectDir, 'assets')
  await fs.mkdir(target, { recursive: true })
  if (assetDir && assetDir !== target) {
    for (const name of await fs.readdir(assetDir).catch(() => [] as string[])) {
      const dest = join(target, name)
      // Names start with the content hash, so an existing file with that name is the same file.
      await fs.copyFile(join(assetDir, name), dest, fs.constants.COPYFILE_EXCL).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'EEXIST') throw e
      })
    }
  }
  assetDir = target
}

export async function cleanupTempAssets(): Promise<void> {
  for (const dir of tempDirs) await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined)
}

async function hashFile(path: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash)
  return hash.digest('hex')
}

/**
 * Rule: SciStage never deletes a file in assets/ by itself. Saved versions are copies of the deck
 * JSON only, so an old version may still point at any file here. A future "clean up unused media"
 * command must keep every asset that any version refers to.
 */
async function store(hashHex: string, originalName: string, write: (dest: string) => Promise<void>): Promise<ImportedAsset & { written: boolean }> {
  const kind = kindOf(originalName)
  if (!kind) throw new Error(`"${originalName}" is not a supported image or video (png, jpg, gif, svg, webp, mp4, webm).`)
  const dir = await ensureDir()
  await fs.mkdir(dir, { recursive: true })
  // The same content inserted twice is stored once, whatever it was called the second time.
  const prefix = hashHex.slice(0, 8) + '-'
  const ext = extensionOf(originalName)
  const existing = (await fs.readdir(dir)).find((n) => n.startsWith(prefix) && extensionOf(n) === ext)
  const name = existing ?? assetFileName(hashHex, originalName)
  if (!existing) await write(join(dir, name))
  return { src: `assets/${name}`, kind, written: !existing }
}

/**
 * Take back a file that an insert copied in itself and then refused (W9.5). The caller passes only files that this
 * very insert wrote (`importFileForInsert` says so); a file that was already in assets/ is never given here, whatever
 * it holds, because a slide or a saved version may point at it (see the rule above).
 */
export async function discardWritten(src: string): Promise<void> {
  const file = assetFile(src)
  if (file) await fs.rm(file, { force: true }).catch(() => undefined)
}

/** As `importFile`, and whether this call wrote the file (false: the same content was already in assets/). */
export async function importFileForInsert(path: string): Promise<{ asset: ImportedAsset; written: boolean }> {
  const { written, ...asset } = await store(await hashFile(path), basename(path), (dest) => fs.copyFile(path, dest))
  return { asset, written }
}

/** Copy a file the user chose (dialog or drag-in) into the asset store. */
export async function importFile(path: string): Promise<ImportedAsset> {
  return (await importFileForInsert(path)).asset
}

/** Store pasted bytes (e.g. a screenshot from the clipboard). */
export async function importBytes(name: string, data: Uint8Array): Promise<ImportedAsset> {
  const hashHex = createHash('sha256').update(data).digest('hex')
  const { written: _written, ...asset } = await store(hashHex, name, (dest) => fs.writeFile(dest, data))
  return asset
}

/** Must run before app 'ready'. */
export function registerAssetScheme(): void {
  protocol.registerSchemesAsPrivileged([
    // corsEnabled lets the app read a video frame back ("Use current frame as poster").
    { scheme: 'asset', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
    // The slide show's frame for decks with code (spec I 7.4, main/player.ts): a page with its own URL and CSP.
    { scheme: 'player', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
  ])
}

/**
 * asset://local/assets/<name> serves one file from the current project's assets folder
 * and nothing else. Range requests are supported so that video can seek.
 */
export function handleAssetProtocol(): void {
  protocol.handle('asset', (request) => assetResponse(request, assetDir))
}

/**
 * The answer to one asset: request, from the given assets folder. Also used by windows of their own
 * session that draw a deck which is not the open one (the HTML import's check against the original).
 */
export function assetResponse(request: Request, dir: string | null): Promise<Response> {
  return serveAsset(assetNameFromUrlPath(new URL(request.url).pathname), request, dir)
}

/** One file of an assets folder (the open project's by default), by its name there. Also used by the slide show's frame (player.ts). */
export async function serveAsset(name: string | null, request: Request, dir: string | null = assetDir): Promise<Response> {
  if (!name || !dir) return new Response('Not found', { status: 404 })
  const file = join(dir, name)
  let size: number
  try {
    const st = await fs.stat(file)
    if (!st.isFile()) return new Response('Not found', { status: 404 })
    size = st.size
  } catch {
    return new Response('Not found', { status: 404 })
  }
  const headers = new Headers({
    'Content-Type': MIME[extensionOf(name)] ?? 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    // Only this app can reach the asset: scheme at all; this lets its own pages read pixels from its own files.
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-cache',
    // SVG files are only ever shown through <img>, which never runs their scripts; this is a second lock.
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
    'X-Content-Type-Options': 'nosniff'
  })
  const rangeHeader = request.headers.get('Range')
  const range = parseRange(rangeHeader, size)
  if (rangeHeader && !range) {
    headers.set('Content-Range', `bytes */${size}`)
    return new Response(null, { status: 416, headers })
  }
  const start = range?.start ?? 0
  const end = range?.end ?? size - 1
  headers.set('Content-Length', String(size === 0 ? 0 : end - start + 1))
  if (range) headers.set('Content-Range', `bytes ${start}-${end}/${size}`)
  if (size === 0) return new Response(null, { status: 200, headers })
  const body = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream
  return new Response(body, { status: range ? 206 : 200, headers })
}

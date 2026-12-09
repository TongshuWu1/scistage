import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import log from 'electron-log/main'
import { promises as fs } from 'node:fs'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { parseDeck, serializeDeck, type Deck } from '../core/schema'
import { describeFileError, type FileDoing } from '../core/fileErrors'
import { atomicWrite } from './atomicWrite'
import { deckAssets } from '../core/exportHtml'
import { latestManual, milestones, parseIndex } from '../core/versions'
import {
  DECK_EXT,
  isInside,
  META_DIR,
  moveRecent,
  nameNote,
  rebase,
  removeRecent,
  safeFileName,
  uniqueName,
  type FolderNode,
  type FolderView,
  type HomeData,
  type HomeItem,
  type HomeOps,
  type HomeResult,
  type RecentEntry
} from '../core/library'

/** What the system calls its bin, for messages. */
const BIN = process.platform === 'win32' ? 'Recycle Bin' : 'Trash'

const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()
const isDeckFile = (name: string): boolean => extname(name).toLowerCase() === DECK_EXT
const exists = (path: string): Promise<boolean> => fs.access(path).then(() => true, () => false)
/** True when the folder is named after the file: then the folder is the presentation. */
export const ownsFolder = (file: string): boolean => sameName(basename(dirname(file)), basename(file, extname(file)))
/** What stands for the presentation on disk: its folder, or only the file when it sits in a folder of another name. */
const unitOf = (file: string): string => (ownsFolder(file) ? dirname(file) : file)

export { atomicWrite }

/**
 * What the person reads when a file was read but is not a presentation SciStage can open (W9.7): never the parser's
 * own words ("Not valid JSON: Expected property name…"), which go to the log. A file from a newer SciStage keeps
 * its sentence, which says what to do.
 */
export function damagedFailure(what: string, parsed: { kind: 'json' | 'newer' | 'format'; error: string }): string {
  log.warn(`${what}: ${parsed.error}`)
  return parsed.kind === 'newer' ? `${what}. ${parsed.error}` : `${what}. Its file is damaged.`
}

/** "<what>. <plain sentence>" for the person (W9.2); what the system said word for word goes to the log. */
export function plainFailure(what: string, err: unknown, doing: FileDoing = 'write', name?: string): string {
  const d = describeFileError(err, doing, name)
  log.warn(`${what}: ${d.detail}`)
  return `${what}. ${d.error}`
}

/**
 * A new presentation folder holding `deck`, with only the pictures and video it uses (taken from
 * `assetsFrom`) and no version history. Used by Save a copy and by Duplicate.
 */
export async function copyPresentation(deck: Deck, assetsFrom: string, outer: string, wanted: string): Promise<{ file: string; name: string }> {
  await fs.mkdir(outer, { recursive: true })
  const name = uniqueName(wanted, await fs.readdir(outer))
  const dir = join(outer, name)
  await fs.mkdir(dir)
  await fs.mkdir(join(dir, 'assets'))
  for (const src of deckAssets(deck)) {
    // A picture that is already missing stays missing in the copy.
    await fs.copyFile(join(assetsFrom, basename(src)), join(dir, 'assets', basename(src))).catch(() => undefined)
  }
  const file = join(dir, name + DECK_EXT)
  // The deck's own title when the folder could take it as it is, apart from what a file name cannot hold (a ':').
  await atomicWrite(file, serializeDeck({ ...deck, title: safeFileName(deck.title) === name ? deck.title.trim().slice(0, 80) || name : name }), { flush: true })
  return { file, name }
}

export interface LibraryContext {
  libraryDir(): string
  serial<T>(fn: () => Promise<T>): Promise<T>
  loadRecent(): Promise<RecentEntry[]>
  setRecent(next: RecentEntry[]): Promise<void>
  /** Let the page open this path. */
  offer(path: string): void
  /** The file of the presentation that is open, if any: it is not renamed, moved or deleted from Home. */
  openFile(): string | null
}

/** The Home screen's view of the disk: recent presentations, the library's folders, and what can be done with them. */
export function setupHomeLibrary(ctx: LibraryContext): void {
  const lib = (): string => resolve(ctx.libraryDir())
  const inLibrary = (path: string): boolean => isInside(lib(), resolve(path), sep)
  const parentName = (file: string): string => {
    const outer = dirname(unitOf(file))
    return sameName(resolve(outer), lib()) ? '' : basename(outer)
  }

  async function itemFor(base: RecentEntry): Promise<HomeItem> {
    const st = await fs.stat(base.path).catch(() => null)
    const png = st ? await fs.readFile(join(dirname(base.path), META_DIR, 'thumb.png')).catch(() => null) : null
    const index = st ? parseIndex(await fs.readFile(join(dirname(base.path), META_DIR, 'versions', 'index.json'), 'utf8').catch(() => null)) : null
    return {
      ...base,
      missing: !st,
      editedAt: st ? st.mtime.toISOString() : '',
      parent: parentName(base.path),
      thumb: png ? `data:image/png;base64,${png.toString('base64')}` : null,
      latest: index ? (latestManual(index)?.n ?? null) : null,
      milestones: index ? milestones(index).map((v) => ({ n: v.n, name: v.milestone!.name, file: v.file })) : []
    }
  }

  /** The page may act on a presentation it was shown: one in the recent list, or a .scistage file inside the library. */
  async function known(path: unknown): Promise<string | null> {
    if (typeof path !== 'string' || !isDeckFile(path)) return null
    if ((await ctx.loadRecent()).some((r) => r.path === path)) return path
    return inLibrary(path) ? resolve(path) : null
  }
  /** A folder of the library (not the library itself unless `allowRoot`), or null. */
  function folderIn(path: unknown, allowRoot = false): string | null {
    if (path === null && allowRoot) return lib()
    if (typeof path !== 'string' || !inLibrary(path)) return null
    const p = resolve(path)
    return !allowRoot && sameName(p, lib()) ? null : p
  }

  /** Folders that are not presentations, and the presentations, directly inside `dir`. */
  async function scan(dir: string): Promise<{ folders: string[]; files: string[] }> {
    const folders: string[] = []
    const files: string[] = []
    for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (e.name.startsWith('.')) continue
      if (e.isFile() && isDeckFile(e.name)) files.push(join(dir, e.name))
      else if (e.isDirectory()) {
        const own = join(dir, e.name, e.name + DECK_EXT)
        if (await exists(own)) files.push(own)
        else folders.push(join(dir, e.name))
      }
    }
    // By name without the extension, so "Talk" comes before "Talk copy"; numbers in their natural order.
    const byName = (a: string, b: string): number => basename(a, extname(a)).localeCompare(basename(b, extname(b)), undefined, { numeric: true, sensitivity: 'base' })
    return { folders: folders.sort(byName), files: files.sort(byName) }
  }
  async function tree(dir: string, depth: number): Promise<FolderNode[]> {
    if (depth > 6) return []
    const out: FolderNode[] = []
    for (const f of (await scan(dir)).folders) out.push({ name: basename(f), path: f, children: await tree(f, depth + 1) })
    return out
  }

  const busy = (file: string): HomeResult | null => (ctx.openFile() && sameName(ctx.openFile()!, file) ? { ok: false, error: 'Close this presentation first.' } : null)
  const fail = (what: string, err: unknown): HomeResult => ({ ok: false, error: plainFailure(what, err) })

  const ops: { [K in keyof HomeOps]: (...args: unknown[]) => ReturnType<HomeOps[K]> } = {
    tree: () => tree(lib(), 0),

    async folder(path) {
      const dir = folderIn(path, true)
      if (!dir || !(await exists(dir))) return null
      const { folders, files } = await scan(dir)
      const recent = await ctx.loadRecent()
      const items: HomeItem[] = []
      for (const f of files) {
        const r = recent.find((x) => sameName(x.path, f))
        items.push(await itemFor({ path: f, name: basename(f, extname(f)), openedAt: r?.openedAt ?? '', pinned: r?.pinned ?? false }))
      }
      const crumbs = [{ name: 'Library', path: lib() }]
      let at = lib()
      for (const part of dir.slice(lib().length).split(sep).filter(Boolean)) {
        at = join(at, part)
        crumbs.push({ name: part, path: at })
      }
      const view: FolderView = { path: dir, crumbs, folders: folders.map((f) => ({ name: basename(f), path: f })), items }
      return view
    },

    async newFolder(parent, name) {
      const outer = folderIn(parent, true)
      if (!outer || typeof name !== 'string' || !name.trim()) return { ok: false, error: 'Bad request.' }
      try {
        await fs.mkdir(outer, { recursive: true })
        const dir = join(outer, uniqueName(safeFileName(name), await fs.readdir(outer)))
        await fs.mkdir(dir)
        return { ok: true, path: dir }
      } catch (err) {
        return fail('Could not make the folder', err)
      }
    },

    async renameFolder(path, name) {
      const dir = folderIn(path)
      if (!dir || typeof name !== 'string' || !name.trim()) return { ok: false, error: 'Bad request.' }
      const open = ctx.openFile()
      if (open && isInside(dir, open, sep)) return { ok: false, error: 'Close the presentation in this folder first.' }
      try {
        const outer = dirname(dir)
        const next = join(outer, uniqueName(safeFileName(name), (await fs.readdir(outer)).filter((n) => !sameName(n, basename(dir)))))
        if (next === dir) return { ok: true, path: dir }
        await fs.rename(dir, next)
        await ctx.setRecent((await ctx.loadRecent()).map((r) => ({ ...r, path: rebase(r.path, dir, next, sep) ?? r.path })))
        return { ok: true, path: next }
      } catch (err) {
        return fail('Could not rename the folder', err)
      }
    },

    async trashFolder(path) {
      const dir = folderIn(path)
      if (!dir) return { ok: false, error: 'Bad request.' }
      const open = ctx.openFile()
      if (open && isInside(dir, open, sep)) return { ok: false, error: 'Close the presentation in this folder first.' }
      try {
        await shell.trashItem(dir)
        await ctx.setRecent((await ctx.loadRecent()).filter((r) => !isInside(dir, r.path, sep)))
        return { ok: true }
      } catch (err) {
        return fail(`Could not move the folder to the ${BIN}`, err)
      }
    },

    async show(path) {
      const target = folderIn(path, true) ?? (await known(path))
      if (!target) return { ok: false, error: 'Bad request.' }
      shell.showItemInFolder(target)
      return { ok: true }
    },

    async rename(path, name) {
      const file = await known(path)
      if (!file || typeof name !== 'string' || !name.trim()) return { ok: false, error: 'Bad request.' }
      const stop = busy(file)
      if (stop) return stop
      try {
        const want = safeFileName(name)
        let next: string
        if (ownsFolder(file)) {
          const dir = dirname(file)
          const outer = dirname(dir)
          const unique = uniqueName(want, (await fs.readdir(outer)).filter((n) => !sameName(n, basename(dir))))
          const nextDir = join(outer, unique)
          if (nextDir !== dir) await fs.rename(dir, nextDir)
          next = join(nextDir, unique + DECK_EXT)
          await fs.rename(join(nextDir, basename(file)), next)
        } else {
          const dir = dirname(file)
          const unique = uniqueName(want, (await fs.readdir(dir)).filter((n) => isDeckFile(n) && !sameName(n, basename(file))).map((n) => basename(n, extname(n))))
          next = join(dir, unique + DECK_EXT)
          if (next !== file) await fs.rename(file, next)
        }
        // The title inside the file follows, so the name is the same everywhere.
        const parsed = parseDeck(await fs.readFile(next, 'utf8'))
        if (parsed.ok) await atomicWrite(next, serializeDeck({ ...parsed.deck, title: nameNote(name, basename(next, extname(next)))?.title ?? name.replace(/\s+/g, ' ').trim() }), { flush: true })
        await ctx.setRecent(moveRecent(await ctx.loadRecent(), file, next, basename(next, extname(next))))
        return { ok: true, path: next }
      } catch (err) {
        return fail('Could not rename the presentation', err)
      }
    },

    async duplicate(path) {
      const file = await known(path)
      if (!file) return { ok: false, error: 'Bad request.' }
      try {
        const parsed = parseDeck(await fs.readFile(file, 'utf8'))
        if (!parsed.ok) return { ok: false, error: damagedFailure('This presentation cannot be copied', parsed) }
        const copy = await copyPresentation(parsed.deck, join(dirname(file), 'assets'), dirname(unitOf(file)), `${basename(file, extname(file))} copy`)
        await fs.mkdir(join(dirname(copy.file), META_DIR), { recursive: true })
        await fs.copyFile(join(dirname(file), META_DIR, 'thumb.png'), join(dirname(copy.file), META_DIR, 'thumb.png')).catch(() => undefined)
        ctx.offer(copy.file)
        return { ok: true, path: copy.file }
      } catch (err) {
        return fail('Could not duplicate the presentation', err)
      }
    },

    async move(path, folder) {
      const file = await known(path)
      const dest = folderIn(folder, true)
      if (!file || !dest) return { ok: false, error: 'Bad request.' }
      const stop = busy(file)
      if (stop) return stop
      try {
        const unit = unitOf(file)
        if (sameName(resolve(dirname(unit)), dest)) return { ok: true, path: file }
        const owns = ownsFolder(file)
        const taken = await fs.readdir(dest)
        let next: string
        if (owns) {
          const name = uniqueName(basename(unit), taken)
          await fs.rename(unit, join(dest, name))
          next = join(dest, name, name + DECK_EXT)
          if (name !== basename(unit)) await fs.rename(join(dest, name, basename(file)), next)
        } else {
          const name = uniqueName(basename(file, extname(file)), taken.filter(isDeckFile).map((n) => basename(n, extname(n))))
          next = join(dest, name + DECK_EXT)
          await fs.rename(file, next)
        }
        await ctx.setRecent(moveRecent(await ctx.loadRecent(), file, next, basename(next, extname(next))))
        return { ok: true, path: next }
      } catch (err) {
        return fail('Could not move the presentation', err)
      }
    },

    async trash(path) {
      const file = await known(path)
      if (!file) return { ok: false, error: 'Bad request.' }
      const stop = busy(file)
      if (stop) return stop
      try {
        // The Recycle Bin, so it can be brought back in Windows. Nothing is ever deleted for good from here.
        await shell.trashItem(unitOf(file))
        await ctx.setRecent(removeRecent(await ctx.loadRecent(), file))
        return { ok: true }
      } catch (err) {
        return fail(`Could not move the presentation to the ${BIN}`, err)
      }
    },

    async locate(path) {
      const list = await ctx.loadRecent()
      const old = typeof path === 'string' ? list.find((r) => r.path === path) : undefined
      const win = BrowserWindow.getFocusedWindow()
      if (!old || !win) return { ok: false, error: 'Bad request.' }
      const r = await dialog.showOpenDialog(win, { title: `Locate “${old.name}”`, properties: ['openFile'], filters: [{ name: 'SciStage presentations', extensions: [DECK_EXT.slice(1)] }] })
      if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true }
      const next = r.filePaths[0]
      await ctx.setRecent(moveRecent(removeRecent(list, next), old.path, next, basename(next, extname(next))))
      return { ok: true, path: next }
    }
  }

  ipcMain.handle('home:list', async (): Promise<HomeData> => {
    const recent: HomeItem[] = []
    for (const r of await ctx.loadRecent()) recent.push(await itemFor(r))
    return { libraryDir: lib(), recent }
  })
  // Every change to files waits its turn behind saves and other changes.
  const READ_ONLY = new Set(['tree', 'folder', 'show', 'locate'])
  ipcMain.handle('home:op', (_e, op: unknown, args: unknown) => {
    if (typeof op !== 'string' || !Object.hasOwn(ops, op) || !Array.isArray(args)) return { ok: false, error: 'Bad request.' }
    const run = (): Promise<unknown> => (ops as Record<string, (...a: unknown[]) => Promise<unknown>>)[op]!(...(args as unknown[]))
    return READ_ONLY.has(op) ? run() : ctx.serial(run)
  })
}

import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { parseDeck, serializeDeck, type Deck } from '../core/schema'
import { blankDeck, sampleDeck } from '../core/sample'
import { deckAssets } from '../core/exportHtml'
import {
  autoVersionName,
  changedOutside,
  DECK_EXT,
  LEGACY_FILE,
  META_DIR,
  moveRecent,
  parseRecent,
  pinRecent,
  removeRecent,
  safeFileName,
  touchRecent,
  uniqueName,
  UNTITLED,
  type CopyResult,
  type FileStamp,
  type HomeData,
  type HomeItem,
  type OpenResult,
  type PresInfo,
  type RecentEntry,
  type WriteResult
} from '../core/library'
import { assetFile, resetAssets, useProjectAssets } from './assets'

/** The presentation that is open. One at a time for now; everything about it lives here, so several windows stay a small change. */
interface Presentation {
  dir: string
  file: string
  readOnly: boolean
  /** The deck file as we last saw it: after opening it, and after each of our own writes. */
  stamp: FileStamp | null
  /** The text we last read or wrote, to tell a real outside change from a sync tool touching the file. */
  text: string
  /** The title in that text, and the title the folder name was last matched to. */
  title: string
  syncedTitle: string
  thumbDirty: boolean
  thumbAt: number
  /** The thumbnail being drawn right now, if any. */
  thumbJob: Promise<void> | null
}

/** Holds the title a folder still has to be renamed to, when Windows refused the rename. */
const RENAME_NOTE = 'rename-to.txt'
const THUMB_WIDTH = 480
const THUMB_EVERY_MS = 60_000

/** Write to a temp file, then rename, so a crash mid-save never leaves a half-written file. */
export async function atomicWrite(file: string, data: string | Uint8Array): Promise<void> {
  const tmp = `${file}.tmp-${process.pid}`
  try {
    await fs.writeFile(tmp, data)
    await fs.rename(tmp, file)
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => undefined)
    throw err
  }
}

const stampOf = async (file: string): Promise<FileStamp | null> => {
  try {
    const s = await fs.stat(file)
    return { mtimeMs: s.mtimeMs, size: s.size }
  } catch {
    return null
  }
}
const exists = (path: string): Promise<boolean> => fs.access(path).then(() => true, () => false)
const pidRuns = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    // EPERM: the process exists but belongs to someone else.
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}
const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

export interface Presentations {
  /** True while a presentation is open. */
  isOpen(): boolean
  /** Finish with the open presentation: thumbnail, folder name, session mark. Call before quitting. */
  closeCurrent(): Promise<void>
  /** Ask the page to open this file, as if the user had picked it. */
  requestOpen(path: string): void
  recent(): RecentEntry[]
}

export function setupPresentations(o: {
  getMain: () => BrowserWindow | null
  thumbnail: (deckJson: string, width: number) => Promise<Buffer>
  /** The open presentation or the recent list changed: menus and the window title follow. */
  onChange: () => void
}): Presentations {
  let current: Presentation | null = null
  let recent: RecentEntry[] | null = null
  /** Paths the page may ask to open: the recent list, plus files the main process itself offered. */
  const offered = new Set<string>()

  // One file operation at a time, so a rename can never run in the middle of a write.
  let chain: Promise<unknown> = Promise.resolve()
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.then(fn, fn)
    chain = next.catch(() => undefined)
    return next
  }

  const libraryDir = (): string => process.env['SCISTAGE_LIBRARY_DIR'] || join(app.getPath('documents'), 'SciStage')

  // ---- recent list ----

  const recentFile = (): string => join(app.getPath('userData'), 'recent.json')
  async function loadRecent(): Promise<RecentEntry[]> {
    if (!recent) recent = parseRecent(await fs.readFile(recentFile(), 'utf8').catch(() => null))
    return recent
  }
  async function setRecent(next: RecentEntry[]): Promise<void> {
    recent = next
    await atomicWrite(recentFile(), JSON.stringify(next, null, 2)).catch(() => undefined)
    o.onChange()
  }

  // ---- helpers ----

  const metaDir = (p: Presentation | string): string => join(typeof p === 'string' ? p : p.dir, META_DIR)
  /** True when the folder is named after its file: then the folder is the presentation, and is renamed with it. */
  const ownsFolder = (p: Presentation): boolean => sameName(basename(p.dir), basename(p.file, extname(p.file)))
  const infoOf = (p: Presentation): PresInfo => {
    const outer = ownsFolder(p) ? dirname(p.dir) : p.dir
    return {
      name: basename(p.file) === LEGACY_FILE ? basename(p.dir) : basename(p.file, extname(p.file)),
      folder: p.dir,
      parent: sameName(resolve(outer), resolve(libraryDir())) ? '' : basename(outer),
      readOnly: p.readOnly
    }
  }

  /** SciStage's own folder inside a presentation, hidden in Explorer. Returns false if it cannot be made. */
  async function ensureMeta(dir: string): Promise<boolean> {
    const meta = metaDir(dir)
    try {
      if (await exists(meta)) return true
      await fs.mkdir(meta, { recursive: true })
      if (process.platform === 'win32') execFile('attrib', ['+h', meta], () => undefined)
      return true
    } catch {
      return false
    }
  }

  /** Keep a copy of a deck file as an automatic version (a whole-file copy, whatever it contains). */
  async function keepAutoVersion(p: Presentation, text: string): Promise<void> {
    const dir = join(metaDir(p), 'versions')
    await fs.mkdir(dir, { recursive: true })
    const now = new Date()
    for (let n = 0; ; n++) {
      const file = join(dir, autoVersionName(now, n))
      if (await exists(file)) continue
      await fs.writeFile(file, text, { encoding: 'utf8', flag: 'wx' })
      return
    }
  }

  function renderThumb(p: Presentation): Promise<void> {
    if (p.readOnly) return Promise.resolve()
    p.thumbDirty = false
    p.thumbAt = Date.now()
    const job = o
      .thumbnail(p.text, THUMB_WIDTH)
      // The folder may have been renamed while the picture was drawn, so its place is looked up only now.
      .then((png) => {
        if (process.env['SCISTAGE_DEBUG']) console.error(`thumbnail drawn in ${Date.now() - p.thumbAt} ms`)
        return atomicWrite(join(metaDir(p.dir), 'thumb.png'), png)
      })
      .catch((err) => {
        p.thumbDirty = true
        // Try again with a later save, but not at once.
        p.thumbAt = Date.now() - THUMB_EVERY_MS + 10_000
        if (process.env['SCISTAGE_DEBUG']) console.error('thumbnail failed:', err)
      })
      .finally(() => {
        if (p.thumbJob === job) p.thumbJob = null
      })
    p.thumbJob = job
    return job
  }

  /** Give the folder and file the name of the title. Quietly does nothing if Windows refuses; it is tried again on close. */
  async function matchName(p: Presentation, title: string): Promise<void> {
    if (p.readOnly || basename(p.file) === LEGACY_FILE) return
    const want = safeFileName(title)
    const oldName = basename(p.file, extname(p.file))
    const from = p.file
    try {
      if (ownsFolder(p)) {
        const outer = dirname(p.dir)
        const name = uniqueName(want, (await fs.readdir(outer)).filter((n) => !sameName(n, basename(p.dir))))
        if (name === oldName && name === basename(p.dir)) {
          p.syncedTitle = title
          return
        }
        const dir = join(outer, name)
        // The folder first: it is the step Windows may refuse (a video of it is playing, OneDrive is busy).
        await fs.rename(p.dir, dir)
        p.dir = dir
        p.file = join(dir, basename(from))
        useProjectAssets(dir)
        const file = join(dir, name + DECK_EXT)
        await fs.rename(p.file, file).then(() => (p.file = file), () => undefined)
      } else {
        // A .scistage file that someone put in a folder of their own: only the file is renamed.
        const name = uniqueName(want, (await fs.readdir(p.dir)).filter((n) => extname(n).toLowerCase() === DECK_EXT && !sameName(n, basename(p.file))).map((n) => basename(n, extname(n))))
        if (name !== oldName) {
          const file = join(p.dir, name + DECK_EXT)
          await fs.rename(p.file, file)
          p.file = file
        }
      }
      p.syncedTitle = title
      await fs.rm(join(metaDir(p), RENAME_NOTE), { force: true }).catch(() => undefined)
      if (p.file !== from) await setRecent(moveRecent(await loadRecent(), from, p.file, basename(p.file, extname(p.file))))
    } catch {
      // Windows refused (a file in the folder is in use, or a sync tool is busy). It is tried again when the
      // presentation closes, and a note makes sure it is tried when it is next opened, too.
      await fs.writeFile(join(metaDir(p), RENAME_NOTE), title, 'utf8').catch(() => undefined)
    }
  }

  async function closeNow(): Promise<void> {
    const p = current
    if (!p) return
    if (!p.readOnly) {
      // Home should show the presentation as it was left, but closing never waits long for a picture.
      const wait = (job: Promise<void>): Promise<unknown> => Promise.race([job, new Promise((r) => setTimeout(r, 4000))])
      if (p.thumbJob) await wait(p.thumbJob)
      if (p.thumbDirty) await wait(renderThumb(p))
      if (p.title !== p.syncedTitle) await matchName(p, p.title)
      await fs.rm(join(metaDir(p), 'session.lock'), { force: true }).catch(() => undefined)
    }
    current = null
    resetAssets()
    o.onChange()
    // The Home screen may already be showing: its card and thumbnail are up to date only now.
    o.getMain()?.webContents.send('home:changed')
  }

  /** Find the deck file for what was picked: a .scistage file, an old project.json, or a folder holding one. */
  async function deckFileFor(path: string): Promise<string | null> {
    const st = await fs.stat(path).catch(() => null)
    if (!st) return null
    if (st.isFile()) return path
    const names = await fs.readdir(path)
    const own = names.find((n) => sameName(n, basename(path) + DECK_EXT)) ?? names.find((n) => extname(n).toLowerCase() === DECK_EXT) ?? names.find((n) => n === LEGACY_FILE)
    return own ? join(path, own) : null
  }

  async function openPath(picked: string): Promise<OpenResult> {
    let file = await deckFileFor(resolve(picked))
    if (!file) return { ok: false, error: `Can't find this presentation: ${picked}` }
    let text: string
    try {
      text = await fs.readFile(file, 'utf8')
    } catch (err) {
      return { ok: false, error: `Could not open the presentation: ${(err as Error).message}` }
    }
    const parsed = parseDeck(text)
    if (!parsed.ok) return { ok: false, error: parsed.error }
    const dir = dirname(file)

    // An older project: the deck moves to "<folder name>.scistage" and project.json is kept as project.json.old.
    let migrated = false
    if (basename(file) === LEGACY_FILE) {
      try {
        const name = uniqueName(safeFileName(basename(dir)), (await fs.readdir(dir)).filter((n) => extname(n).toLowerCase() === DECK_EXT).map((n) => basename(n, extname(n))))
        const target = join(dir, name + DECK_EXT)
        await atomicWrite(target, text)
        await fs.rename(file, `${file}.old`)
        file = target
        migrated = true
      } catch {
        // A folder that cannot be written: opened as it is, read-only.
      }
    }

    // Only now is the presentation that was open let go.
    await closeNow()

    // Can we write here? Windows only tells for sure when we try, so the session mark doubles as the test.
    let crashed = false
    let readOnly = basename(file) === LEGACY_FILE
    if (!readOnly) {
      const lock = join(metaDir(dir), 'session.lock')
      const before = Number((await fs.readFile(lock, 'utf8').catch(() => '')).trim())
      crashed = Number.isInteger(before) && before > 0 && before !== process.pid && !pidRuns(before)
      try {
        if (!(await ensureMeta(dir))) throw new Error('no folder')
        await fs.writeFile(lock, String(process.pid), 'utf8')
        await fs.access(file, fs.constants.W_OK)
      } catch {
        readOnly = true
        crashed = false
      }
    }

    const p: Presentation = { dir, file, readOnly, stamp: await stampOf(file), text, title: parsed.deck.title, syncedTitle: parsed.deck.title, thumbDirty: false, thumbAt: 0, thumbJob: null }
    p.thumbDirty = !readOnly && !(await exists(join(metaDir(dir), 'thumb.png')))
    // A rename that Windows refused last time is done now, before anything in the folder is in use.
    if (!readOnly && (await fs.readFile(join(metaDir(dir), RENAME_NOTE), 'utf8').catch(() => null)) === p.title) await matchName(p, p.title)
    current = p
    useProjectAssets(p.dir)
    const info = infoOf(p)
    await setRecent(touchRecent(await loadRecent(), p.file, info.name, new Date().toISOString()))
    // The taskbar's jump list on Windows.
    app.addRecentDocument(p.file)
    if (p.thumbDirty) void renderThumb(p)
    return { ok: true, deck: parsed.deck, info, crashed, migrated }
  }

  /** Make a new presentation folder next to the others and open it. */
  async function createIn(outer: string, deck: Deck): Promise<OpenResult> {
    try {
      await fs.mkdir(outer, { recursive: true })
      const name = uniqueName(safeFileName(deck.title), await fs.readdir(outer))
      const dir = join(outer, name)
      await fs.mkdir(dir)
      await fs.mkdir(join(dir, 'assets'))
      const file = join(dir, name + DECK_EXT)
      await atomicWrite(file, serializeDeck({ ...deck, title: name }))
      return await openPath(file)
    } catch (err) {
      return { ok: false, error: `Could not make a new presentation in ${outer}: ${(err as Error).message}` }
    }
  }

  // ---- what the page can ask for ----

  ipcMain.handle('pres:new', (_e, kind: unknown): Promise<OpenResult> => serial(() => createIn(libraryDir(), kind === 'sample' ? sampleDeck : { ...blankDeck(), title: UNTITLED })))

  ipcMain.handle('pres:open', async (e): Promise<OpenResult> => {
    const win = BrowserWindow.fromWebContents(e.sender)!
    const lib = libraryDir()
    const r = await dialog.showOpenDialog(win, {
      title: 'Open a presentation',
      defaultPath: (await exists(lib)) ? lib : undefined,
      properties: ['openFile'],
      filters: [
        { name: 'SciStage presentations', extensions: [DECK_EXT.slice(1)] },
        { name: 'Older projects (project.json)', extensions: ['json'] }
      ]
    })
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true }
    return serial(() => openPath(r.filePaths[0]!))
  })

  /** Open from the Home screen or the Open recent menu. Only paths the app itself listed are accepted. */
  ipcMain.handle('pres:openListed', async (_e, path: unknown): Promise<OpenResult> => {
    if (typeof path !== 'string') return { ok: false, error: 'Bad open request.' }
    const known = offered.has(path) || (await loadRecent()).some((r) => r.path === path)
    if (!known) return { ok: false, error: 'Bad open request.' }
    return serial(() => openPath(path))
  })

  /** The presentation that is open, read again from disk: used when the page starts or reloads. */
  ipcMain.handle('pres:current', (): Promise<OpenResult | null> =>
    serial(async () => {
      const p = current
      if (!p) return null
      // The name is matched first, so that the path we open is the final one.
      if (p.title !== p.syncedTitle) await matchName(p, p.title)
      return openPath(p.file)
    })
  )

  ipcMain.handle('pres:write', (_e, deckJson: unknown): Promise<WriteResult> =>
    serial(async () => {
      const p = current
      if (!p || typeof deckJson !== 'string') return { ok: false, reason: 'error', error: 'No presentation is open.' }
      // Re-validate in the trusted process: never write something we could not open again.
      const parsed = parseDeck(deckJson)
      if (!parsed.ok) return { ok: false, reason: 'error', error: parsed.error }
      if (p.readOnly) return { ok: false, reason: 'readonly', error: 'This presentation is read-only here.' }
      const text = serializeDeck(parsed.deck)
      try {
        if (!(await exists(p.dir))) return { ok: false, reason: 'error', error: `The folder of this presentation is gone: ${p.dir}` }
        const now = await stampOf(p.file)
        // A deleted file with its folder still there is simply written again.
        if (now && changedOutside(p.stamp, now) && (await fs.readFile(p.file, 'utf8')) !== p.text) return { ok: false, reason: 'outside', error: 'This presentation was changed outside SciStage.' }
        await atomicWrite(p.file, text)
        p.stamp = await stampOf(p.file)
        p.text = text
        p.title = parsed.deck.title
        p.thumbDirty = true
        if (Date.now() - p.thumbAt > THUMB_EVERY_MS) void renderThumb(p)
        return { ok: true }
      } catch (err) {
        return { ok: false, reason: 'error', error: (err as Error).message }
      }
    })
  )

  /**
   * The file changed outside SciStage and the user chose a side. The other side is first kept as an
   * automatic version, so nothing is lost either way.
   */
  ipcMain.handle('pres:resolveOutside', (_e, choice: unknown, deckJson: unknown): Promise<{ ok: true; deck: Deck | null } | { ok: false; error: string }> =>
    serial(async () => {
      const p = current
      if (!p || typeof deckJson !== 'string') return { ok: false, error: 'No presentation is open.' }
      const mine = parseDeck(deckJson)
      if (!mine.ok) return { ok: false, error: mine.error }
      try {
        const theirs = await fs.readFile(p.file, 'utf8').catch(() => null)
        if (choice === 'theirs') {
          const parsed = theirs === null ? null : parseDeck(theirs)
          if (!parsed?.ok) return { ok: false, error: `Their version cannot be opened${parsed ? `: ${parsed.error}` : ''}. Keep yours instead.` }
          await keepAutoVersion(p, serializeDeck(mine.deck))
          p.stamp = await stampOf(p.file)
          p.text = theirs!
          p.title = parsed.deck.title
          p.thumbDirty = true
          return { ok: true, deck: parsed.deck }
        }
        if (theirs !== null) await keepAutoVersion(p, theirs)
        const text = serializeDeck(mine.deck)
        await atomicWrite(p.file, text)
        p.stamp = await stampOf(p.file)
        p.text = text
        p.title = mine.deck.title
        p.thumbDirty = true
        return { ok: true, deck: null }
      } catch (err) {
        return { ok: false, error: (err as Error).message }
      }
    })
  )

  /** The title was changed in the top bar: the folder and file follow. */
  ipcMain.handle('pres:rename', (_e, title: unknown): Promise<PresInfo | null> =>
    serial(async () => {
      const p = current
      if (!p) return null
      if (typeof title === 'string' && title.trim()) {
        p.title = title
        await matchName(p, title)
        o.onChange()
      }
      return infoOf(p)
    })
  )

  ipcMain.handle('pres:close', (): Promise<void> => serial(closeNow))

  /**
   * Save a copy…: the presentation with only the pictures and video it uses, and no version history.
   * `where` is 'ask' (a dialog picks the place and name) or 'library' (straight into the library folder).
   */
  ipcMain.handle('pres:saveCopy', async (e, deckJson: unknown, where: unknown): Promise<CopyResult> => {
    if (typeof deckJson !== 'string') return { ok: false, error: 'Bad request.' }
    const parsed = parseDeck(deckJson)
    if (!parsed.ok) return { ok: false, error: parsed.error }
    const lib = libraryDir()
    let outer = lib
    let wanted = safeFileName(parsed.deck.title)
    if (where !== 'library') {
      const win = BrowserWindow.fromWebContents(e.sender)!
      await fs.mkdir(lib, { recursive: true }).catch(() => undefined)
      const r = await dialog.showSaveDialog(win, {
        title: 'Save a copy',
        buttonLabel: 'Save copy',
        defaultPath: join(lib, `${wanted} copy${DECK_EXT}`),
        filters: [{ name: 'SciStage presentations', extensions: [DECK_EXT.slice(1)] }]
      })
      if (r.canceled || !r.filePath) return { ok: false, canceled: true }
      outer = dirname(r.filePath)
      wanted = safeFileName(basename(r.filePath).replace(/\.scistage$/i, ''))
    }
    return serial(async () => {
      try {
        await fs.mkdir(outer, { recursive: true })
        const name = uniqueName(wanted, await fs.readdir(outer))
        const dir = join(outer, name)
        await fs.mkdir(dir)
        await fs.mkdir(join(dir, 'assets'))
        for (const src of deckAssets(parsed.deck)) {
          const from = assetFile(src)
          // A picture that is already missing stays missing in the copy.
          if (from) await fs.copyFile(from, join(dir, src)).catch(() => undefined)
        }
        const file = join(dir, name + DECK_EXT)
        await atomicWrite(file, serializeDeck({ ...parsed.deck, title: name }))
        offered.add(file)
        return { ok: true, path: file, name }
      } catch (err) {
        return { ok: false, error: `Could not save the copy: ${(err as Error).message}` }
      }
    })
  })

  // ---- Home ----

  ipcMain.handle('home:list', async (): Promise<HomeData> => {
    const lib = libraryDir()
    const items: HomeItem[] = []
    for (const r of await loadRecent()) {
      const st = await fs.stat(r.path).catch(() => null)
      const dir = dirname(r.path)
      const outer = sameName(basename(dir), basename(r.path, extname(r.path))) ? dirname(dir) : dir
      const png = st ? await fs.readFile(join(dir, META_DIR, 'thumb.png')).catch(() => null) : null
      items.push({
        ...r,
        missing: !st,
        editedAt: st ? st.mtime.toISOString() : '',
        parent: sameName(resolve(outer), resolve(lib)) ? '' : basename(outer),
        thumb: png ? `data:image/png;base64,${png.toString('base64')}` : null
      })
    }
    return { libraryDir: lib, recent: items }
  })
  ipcMain.handle('home:remove', async (_e, path: unknown) => {
    if (typeof path === 'string') await setRecent(removeRecent(await loadRecent(), path))
  })
  ipcMain.handle('home:pin', async (_e, path: unknown, pinned: unknown) => {
    if (typeof path === 'string') await setRecent(pinRecent(await loadRecent(), path, pinned === true))
  })

  void loadRecent().then(() => o.onChange())

  return {
    isOpen: () => current !== null,
    closeCurrent: () => serial(closeNow),
    requestOpen: (path) => {
      offered.add(path)
      o.getMain()?.webContents.send('pres:openRequest', path)
    },
    recent: () => recent ?? []
  }
}

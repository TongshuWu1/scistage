import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import log from 'electron-log/main'
import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { parseDeck, serializeDeck, type Deck } from '../core/schema'
import { blankDeck, sampleDeck } from '../core/sample'
import { describeFileError, fileErrorSentence } from '../core/fileErrors'
import { deckAssets } from '../core/exportHtml'
import {
  autoVersionName,
  changedOutside,
  damagedFileName,
  DECK_EXT,
  isInside,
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
  type DamagedInfo,
  type FileStamp,
  type HomeData,
  type HomeItem,
  type OpenResult,
  type OutsideResult,
  type PresInfo,
  type RecentEntry,
  type WriteResult
} from '../core/library'
import { resetAssets, useProjectAssets } from './assets'
import { atomicWrite, copyPresentation, damagedFailure, plainFailure, setupHomeLibrary } from './homeLibrary'
import { writeNewFlushed } from './atomicWrite'
import {
  addAuto,
  addManual,
  editVersion,
  emptyIndex,
  latestManual,
  parseIndex,
  reconcile,
  thin,
  thumbFile,
  type SaveVersionResult,
  type VersionEntry,
  type VersionIndex,
  type VersionList,
  type VersionRow,
  hasContent
} from '../core/versions'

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
  /** The file as it was when opened. Kept as an automatic version at the first change of this session, then null. */
  openedText: string | null
  /** When the last automatic version was made. */
  autoAt: number
  /**
   * The file was changed outside and the person chose "Keep mine", but that write has not happened yet (W9.6):
   * `theirs` is the outside text they decided about (null: the file was gone). Until our write succeeds, a file that
   * still holds exactly that text is not a new outside change, and it is kept as an automatic version before ours
   * is written over it.
   */
  keepMine: { theirs: string | null; kept: boolean } | null
  /** How many writes in a row have failed. The log gets one line when such a streak starts and one when it ends. */
  failed: number
}

/** Holds the title a folder still has to be renamed to, when Windows refused the rename. */
const RENAME_NOTE = 'rename-to.txt'
const THUMB_WIDTH = 480
const VERSION_THUMB_WIDTH = 320
/** While editing, an automatic version is kept this often. */
const AUTO_EVERY_MS = 15 * 60_000
const THUMB_EVERY_MS = 60_000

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
  /**
   * Make a new presentation folder in the library from this deck (never overwriting) and ask the page to open it,
   * as if the user had picked it: the page first writes the last changes of what is open. Used by the AI connection.
   */
  createAndOpen(deck: Deck): Promise<{ ok: true; file: string; name: string } | { ok: false; error: string }>
  /** duplicate_presentation: a copy of the open presentation (pictures and video it uses, no versions) in the library, then opened. */
  duplicateAndOpen(deckJson: string, title: string): Promise<{ ok: true; file: string; name: string; title: string } | { ok: false; error: string }>
  /** Open this file when the page first asks what is open: the app was started with a file. */
  openAtStart(path: string): void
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
  /** A file the app was started with, until the page has asked for it. */
  let atStart: string | null = null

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

  // ---- versions (spec T5): whole copies of the deck file in .scistage/versions, with an index ----

  const versionsDir = (p: Presentation | string): string => join(metaDir(p), 'versions')

  /** The index, checked against the files that are really there. A lost or broken index is made again from them. */
  async function loadIndex(p: Presentation | string): Promise<VersionIndex> {
    const dir = versionsDir(p)
    const files: { name: string; mtime: string }[] = []
    for (const name of await fs.readdir(dir).catch(() => [] as string[])) {
      if (!/^(v\d{4,}|a-[\dT-]+)\.json$/.test(name)) continue
      const st = await fs.stat(join(dir, name)).catch(() => null)
      if (st) files.push({ name, mtime: st.mtime.toISOString() })
    }
    return reconcile(parseIndex(await fs.readFile(join(dir, 'index.json'), 'utf8').catch(() => null)) ?? emptyIndex(), files)
  }
  async function saveIndex(p: Presentation, index: VersionIndex): Promise<void> {
    await atomicWrite(join(versionsDir(p), 'index.json'), JSON.stringify(index, null, 2))
    o.getMain()?.webContents.send('ver:changed')
  }
  /** A small picture of a version's first slide, drawn in the background. */
  function drawVersionThumb(p: Presentation, file: string, text: string): void {
    void o
      .thumbnail(text, VERSION_THUMB_WIDTH)
      .then((png) => atomicWrite(join(versionsDir(p), thumbFile(file)), png))
      .then(() => o.getMain()?.webContents.send('ver:changed'))
      .catch(() => undefined)
  }
  const newestText = async (p: Presentation, index: VersionIndex): Promise<string | null> => (index.versions[0] ? fs.readFile(join(versionsDir(p), index.versions[0].file), 'utf8').catch(() => null) : null)

  /** Keep `text` as an automatic version. Skipped when it is the same as the newest version there is. Old ones are thinned out. */
  async function keepAutoVersion(p: Presentation, text: string, reason: string): Promise<void> {
    const dir = versionsDir(p)
    await fs.mkdir(dir, { recursive: true })
    let index = await loadIndex(p)
    if ((await newestText(p, index)) === text) return
    const now = new Date()
    let file = ''
    for (let n = 0; ; n++) {
      file = autoVersionName(now, n)
      if (!(await exists(join(dir, file)))) break
    }
    await writeNewFlushed(join(dir, file), text)
    const thinned = thin(addAuto(index, now.toISOString(), file, reason), now)
    index = thinned.index
    for (const f of thinned.remove) {
      await fs.rm(join(dir, f), { force: true }).catch(() => undefined)
      await fs.rm(join(dir, thumbFile(f)), { force: true }).catch(() => undefined)
    }
    await saveIndex(p, index)
    p.autoAt = Date.now()
    if (index.versions.some((v) => v.file === file)) drawVersionThumb(p, file, text)
  }

  /** Keep `text` as the next numbered version. */
  async function keepManualVersion(p: Presentation, text: string, opts: { description?: string; restoredFrom?: number } = {}): Promise<VersionEntry> {
    const dir = versionsDir(p)
    await fs.mkdir(dir, { recursive: true })
    const added = addManual(await loadIndex(p), new Date().toISOString(), opts)
    await atomicWrite(join(dir, added.entry.file), text, { flush: true })
    await saveIndex(p, added.index)
    drawVersionThumb(p, added.entry.file, text)
    return added.entry
  }

  /**
   * A write did not happen, for a reason that is not the person's choice. The log gets one line when a streak of
   * such failures starts, with what the system said, and one when it ends (noteSaved): not one per retry.
   */
  function noteFailed(p: Presentation, detail: string): void {
    if (p.failed++ === 0) log.error(`Saving the presentation failed: ${detail}`)
  }
  function noteSaved(p: Presentation): void {
    if (p.failed > 0) log.info(`Saving the presentation works again, after ${p.failed} failed ${p.failed === 1 ? 'try' : 'tries'}`)
    p.failed = 0
  }

  /** Write the working copy. Shared by autosave, Save version and Restore. */
  async function writeDeck(p: Presentation, deck: Deck): Promise<WriteResult> {
    const r = await writeDeckNow(p, deck)
    if (r.ok) noteSaved(p)
    else if (r.reason === 'error') noteFailed(p, r.detail ?? r.error)
    return r
  }

  async function writeDeckNow(p: Presentation, deck: Deck): Promise<WriteResult> {
    if (p.readOnly) return { ok: false, reason: 'readonly', error: 'This presentation is read-only here.' }
    const text = serializeDeck(deck)
    try {
      if (!(await exists(p.dir))) return { ok: false, reason: 'error', error: fileErrorSentence('ENOENT', 'write'), detail: `The folder of this presentation is gone: ${p.dir}` }
      const now = await stampOf(p.file)
      // A deleted file with its folder still there is simply written again.
      if (now && changedOutside(p.stamp, now)) {
        const onDisk = await fs.readFile(p.file, 'utf8')
        if (onDisk !== p.text && !(p.keepMine && onDisk === p.keepMine.theirs)) {
          // Changed again since the person chose: that is a new decision. What they had decided about is no longer
          // on disk, so it is kept now if it was not yet (it would be lost otherwise).
          const old = p.keepMine
          p.keepMine = null
          if (old && old.theirs !== null && !old.kept) await keepAutoVersion(p, old.theirs, 'changed outside SciStage').catch(() => undefined)
          return { ok: false, reason: 'outside', error: 'This presentation was changed outside SciStage.' }
        }
      }
      if (text === p.text && now && !p.keepMine) return { ok: true }
      // "Keep mine" is still owed: their version is kept first, and ours is written only if that worked.
      if (p.keepMine && p.keepMine.theirs !== null && !p.keepMine.kept) {
        p.openedText = null
        await keepAutoVersion(p, p.keepMine.theirs, 'changed outside SciStage')
        p.keepMine.kept = true
      }
      // The first change of a session: what was there when it was opened is kept as an automatic version.
      if (p.openedText !== null) {
        const opened = p.openedText
        p.openedText = null
        await keepAutoVersion(p, opened, 'opened').catch(() => undefined)
      } else if (p.text && !hasContent(deck)) {
        // A second net under autosave: when a presentation with content is about to become an empty one,
        // what it held is kept as an automatic version first, however that came about.
        const before = parseDeck(p.text)
        if (before.ok && hasContent(before.deck)) await keepAutoVersion(p, p.text, 'before everything was removed').catch(() => undefined)
      }
      await atomicWrite(p.file, text, { flush: true })
      p.keepMine = null
      p.stamp = await stampOf(p.file)
      p.text = text
      p.title = deck.title
      p.thumbDirty = true
      if (Date.now() - p.thumbAt > THUMB_EVERY_MS) void renderThumb(p)
      if (Date.now() - p.autoAt > AUTO_EVERY_MS) await keepAutoVersion(p, text, 'editing').catch(() => undefined)
      return { ok: true }
    } catch (err) {
      return { ok: false, reason: 'error', ...describeFileError(err, 'write') }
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
      return { ok: false, error: plainFailure('Could not open the presentation', err, 'read', basename(file)) }
    }
    const parsed = parseDeck(text)
    if (!parsed.ok) {
      // A file from a newer SciStage is whole: it keeps its own message. Anything else is a damaged file (W9.4).
      if (parsed.kind === 'newer') return { ok: false, error: parsed.error }
      return { ok: false, damaged: await damagedInfo(file, parsed.kind, parsed.error) }
    }
    const dir = dirname(file)

    // An older project: the deck moves to "<folder name>.scistage" and project.json is kept as project.json.old.
    let migrated = false
    if (basename(file) === LEGACY_FILE) {
      try {
        const name = uniqueName(safeFileName(basename(dir)), (await fs.readdir(dir)).filter((n) => extname(n).toLowerCase() === DECK_EXT).map((n) => basename(n, extname(n))))
        const target = join(dir, name + DECK_EXT)
        await atomicWrite(target, text, { flush: true })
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

    const p: Presentation = { dir, file, readOnly, stamp: await stampOf(file), text, title: parsed.deck.title, syncedTitle: parsed.deck.title, thumbDirty: false, thumbAt: 0, thumbJob: null, openedText: readOnly ? null : text, autoAt: Date.now(), failed: 0, keepMine: null }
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
    const index = await loadIndex(p)
    const latest = latestManual(index)
    const edited = latest ? (await fs.readFile(join(versionsDir(p), latest.file), 'utf8').catch(() => null)) !== p.text : true
    return { ok: true, deck: parsed.deck, info, crashed, migrated, latest: latest?.n ?? null, edited }
  }

  // ---- a damaged presentation file (W9.4) ----

  /** Files this session found damaged and told the page about: the only ones it may ask to bring back or to show. */
  const damagedSeen = new Set<string>()

  /**
   * Are the versions in this folder surely this file's? The versions folder belongs to the folder, so a loose file
   * that shares its folder with other presentations is not offered a version: it could be another one's.
   */
  async function versionsAreOf(file: string): Promise<boolean> {
    if (basename(file) === LEGACY_FILE) return false
    if (sameName(basename(dirname(file)), basename(file, extname(file)))) return true
    const decks = (await fs.readdir(dirname(file)).catch(() => [] as string[])).filter((n) => extname(n).toLowerCase() === DECK_EXT)
    return decks.length === 1
  }

  /** The newest version in the presentation's versions folder that opens the way any presentation does, or null. */
  async function newestGoodVersion(file: string): Promise<{ entry: VersionEntry; text: string } | null> {
    if (!(await versionsAreOf(file))) return null
    const dir = dirname(file)
    const index = await loadIndex(dir).catch(() => emptyIndex())
    for (const entry of [...index.versions].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))) {
      const text = await fs.readFile(join(versionsDir(dir), entry.file), 'utf8').catch(() => null)
      // The same check as opening: older formats are brought up to date, then the format is checked.
      if (text !== null && parseDeck(text).ok) return { entry, text }
    }
    return null
  }

  async function damagedInfo(file: string, kind: 'json' | 'format', detail: string): Promise<DamagedInfo> {
    log.warn(`A presentation file could not be read (${kind}): ${detail.slice(0, 600)}`)
    damagedSeen.add(file)
    const good = await newestGoodVersion(file)
    const dir = dirname(file)
    // Windows only tells for sure when we try; this catches the plain cases, and a failed try says the rest.
    const canWrite = await Promise.all([fs.access(dir, fs.constants.W_OK), fs.access(file, fs.constants.W_OK)]).then(() => true, () => false)
    return {
      path: file,
      name: basename(file) === LEGACY_FILE ? basename(dir) : basename(file, extname(file)),
      kind,
      detail,
      version: good ? { at: good.entry.at, kind: good.entry.kind, n: good.entry.n } : null,
      canWrite,
      modified: await fs.stat(file).then((st) => st.mtime.toISOString(), () => null)
    }
  }

  /**
   * "Open that version": the damaged file is first copied into the presentation's own .scistage/damaged folder and
   * pushed to the disk; only then does the version take its place (temp file, then rename), so there is no moment
   * without a working file. Nothing is deleted. If the copy cannot be made, nothing is changed.
   */
  async function recover(file: string): Promise<OpenResult> {
    let bytes: Buffer
    try {
      bytes = await fs.readFile(file)
    } catch (err) {
      return { ok: false, error: plainFailure('Could not open the presentation', err, 'read', basename(file)) }
    }
    const now = parseDeck(bytes.toString('utf8'))
    // Someone put a good file back meanwhile: it is simply opened.
    if (now.ok || now.kind === 'newer') return openPath(file)
    const good = await newestGoodVersion(file)
    if (!good) return { ok: false, damaged: await damagedInfo(file, now.kind, now.error) }
    const dir = dirname(file)
    let kept = ''
    try {
      if (!(await ensureMeta(dir))) throw Object.assign(new Error(`The folder ${META_DIR} could not be made`), { code: 'EACCES' })
      const aside = join(metaDir(dir), 'damaged')
      await fs.mkdir(aside, { recursive: true })
      const at = new Date()
      for (let n = 0; ; n++) {
        kept = join(aside, damagedFileName(basename(file), at, n))
        const handle = await fs.open(kept, 'wx').catch((e: NodeJS.ErrnoException) => {
          if (e.code === 'EEXIST' && n < 100) return null
          throw e
        })
        if (!handle) continue
        try {
          await handle.writeFile(bytes)
          await handle.sync()
        } finally {
          await handle.close()
        }
        break
      }
    } catch (err) {
      const d = describeFileError(err, 'write')
      log.error(`A damaged presentation file could not be set aside: ${d.detail}`)
      return { ok: false, error: `The damaged file could not be set aside, so nothing was changed. ${d.error}` }
    }
    try {
      await atomicWrite(file, good.text, { flush: true })
    } catch (err) {
      const d = describeFileError(err, 'write')
      log.error(`The version could not take the place of a damaged presentation file: ${d.detail}`)
      return { ok: false, error: `That version could not be written, so the presentation's file was not changed. ${d.error}` }
    }
    log.info(`A damaged presentation file was kept as ${META_DIR}/damaged/${basename(kept)} and the version of ${good.entry.at} was opened in its place`)
    damagedSeen.delete(file)
    const r = await openPath(file)
    return r.ok ? { ...r, recovered: { at: good.entry.at } } : r
  }

  /** Make a new presentation folder next to the others and open it. */
  /** Write a new presentation folder (never over an existing one) and return its file. */
  async function makeFolder(outer: string, deck: Deck): Promise<string> {
    await fs.mkdir(outer, { recursive: true })
    const want = safeFileName(deck.title)
    const name = uniqueName(want, await fs.readdir(outer))
    const dir = join(outer, name)
    await fs.mkdir(dir)
    await fs.mkdir(join(dir, 'assets'))
    const file = join(dir, name + DECK_EXT)
    // The title keeps what a file name cannot hold (a ':' from Claude's create_presentation); only a number added to
    // tell it from another presentation ("Untitled 2") goes into the title too.
    await atomicWrite(file, serializeDeck({ ...deck, title: name === want ? deck.title.trim().slice(0, 80) || name : name }), { flush: true })
    return file
  }

  async function createIn(outer: string, deck: Deck): Promise<OpenResult> {
    try {
      return await openPath(await makeFolder(outer, deck))
    } catch (err) {
      return { ok: false, error: plainFailure('Could not make a new presentation', err) }
    }
  }

  // ---- what the page can ask for ----

  ipcMain.handle('pres:new', (_e, kind: unknown, folder: unknown): Promise<OpenResult> => {
    // A new presentation goes into the library folder that Home is showing, never anywhere else.
    const lib = resolve(libraryDir())
    const outer = typeof folder === 'string' && isInside(lib, resolve(folder), sep) ? resolve(folder) : lib
    return serial(() => createIn(outer, kind === 'sample' ? sampleDeck : { ...blankDeck(), title: UNTITLED }))
  })

  /** A .scistage file dropped onto the window. The preload script looked up its path. */
  ipcMain.handle('pres:openDropped', (_e, path: unknown): Promise<OpenResult> => {
    if (typeof path !== 'string' || extname(path).toLowerCase() !== DECK_EXT) return Promise.resolve({ ok: false, error: 'Only SciStage presentations (.scistage) can be opened by dropping them here.' })
    return serial(() => openPath(path))
  })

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
    // …that is: a recent one, one the main process offered, or a .scistage file inside the library folder.
    const inLibrary = extname(path).toLowerCase() === DECK_EXT && isInside(resolve(libraryDir()), resolve(path), sep)
    const known = offered.has(path) || inLibrary || (await loadRecent()).some((r) => r.path === path)
    if (!known) return { ok: false, error: 'Bad open request.' }
    return serial(() => openPath(path))
  })

  /** The presentation that is open, read again from disk: used when the page starts or reloads. */
  ipcMain.handle('pres:current', (): Promise<OpenResult | null> =>
    serial(async () => {
      if (atStart) {
        // Started by double-clicking a file: it opens instead of the Home screen.
        const path = atStart
        atStart = null
        return openPath(path)
      }
      const p = current
      if (!p) return null
      // The name is matched first, so that the path we open is the final one.
      if (p.title !== p.syncedTitle) await matchName(p, p.title)
      return openPath(p.file)
    })
  )

  /** "Open that version" in the dialog about a damaged file. Only for a file this session itself reported as damaged. */
  ipcMain.handle('pres:recover', (_e, path: unknown): Promise<OpenResult> => {
    if (typeof path !== 'string' || !damagedSeen.has(path)) return Promise.resolve({ ok: false, error: 'Bad open request.' })
    return serial(() => recover(path))
  })
  /** "Show in folder" in that dialog. */
  ipcMain.handle('pres:showDamaged', (_e, path: unknown): void => {
    if (typeof path === 'string' && damagedSeen.has(path)) shell.showItemInFolder(path)
  })

  ipcMain.handle('pres:write', (_e, deckJson: unknown): Promise<WriteResult> =>
    serial(async () => {
      const p = current
      if (!p || typeof deckJson !== 'string') return { ok: false, reason: 'error', error: 'No presentation is open.' }
      // Re-validate in the trusted process: never write something we could not open again.
      const parsed = parseDeck(deckJson)
      if (!parsed.ok) {
        // Not a problem of the disk: the page sent something that would not open again. The person gets the plain
        // sentence; what was wrong with it is for Details and the log.
        noteFailed(p, parsed.error)
        return { ok: false, reason: 'error', error: fileErrorSentence('', 'write'), detail: parsed.error }
      }
      return writeDeck(p, parsed.deck)
    })
  )

  // ---- versions and milestones ----

  /** A version file name that is in the index, or null. The page only ever names files this way. */
  const versionNamed = async (p: Presentation, file: unknown): Promise<VersionEntry | null> => (typeof file === 'string' ? ((await loadIndex(p)).versions.find((v) => v.file === file) ?? null) : null)

  ipcMain.handle('ver:list', (): Promise<VersionList | null> =>
    serial(async () => {
      const p = current
      if (!p) return null
      const index = await loadIndex(p)
      const latest = latestManual(index)
      const latestText = latest ? await fs.readFile(join(versionsDir(p), latest.file), 'utf8').catch(() => null) : null
      const versions: VersionRow[] = []
      for (const v of index.versions) {
        const png = versions.length < 80 ? await fs.readFile(join(versionsDir(p), thumbFile(v.file))).catch(() => null) : null
        versions.push({ ...v, thumb: png ? `data:image/png;base64,${png.toString('base64')}` : null })
      }
      const st = await fs.stat(p.file).catch(() => null)
      return { versions, latest: latest?.n ?? null, edited: latestText !== p.text, currentAt: (st?.mtime ?? new Date()).toISOString() }
    })
  )

  /** Ctrl+S: write the working copy, then keep it as the next numbered version, unless nothing changed since the last one. */
  ipcMain.handle('ver:save', (_e, deckJson: unknown): Promise<SaveVersionResult> =>
    serial(async () => {
      const p = current
      if (!p || typeof deckJson !== 'string') return { ok: false, error: 'No presentation is open.' }
      const parsed = parseDeck(deckJson)
      if (!parsed.ok) return { ok: false, error: parsed.error }
      const w = await writeDeck(p, parsed.deck)
      if (!w.ok) return { ok: false, error: w.error }
      try {
        const latest = latestManual(await loadIndex(p))
        if (latest && (await fs.readFile(join(versionsDir(p), latest.file), 'utf8').catch(() => null)) === p.text) return { ok: true, n: latest.n, file: latest.file, unchanged: true }
        const entry = await keepManualVersion(p, p.text)
        return { ok: true, n: entry.n, file: entry.file, unchanged: false }
      } catch (err) {
        return { ok: false, error: plainFailure('Could not save the version', err) }
      }
    })
  )

  ipcMain.handle('ver:edit', (_e, file: unknown, change: unknown): Promise<boolean> =>
    serial(async () => {
      const p = current
      const entry = p && !p.readOnly ? await versionNamed(p, file) : null
      if (!p || !entry || typeof change !== 'object' || change === null) return false
      const c = change as { description?: unknown; milestone?: unknown }
      const m = c.milestone as { name?: unknown } | null | undefined
      await saveIndex(
        p,
        editVersion(await loadIndex(p), entry.file, {
          ...(typeof c.description === 'string' ? { description: c.description } : {}),
          ...(m === null ? { milestone: null } : m && typeof m.name === 'string' ? { milestone: { name: m.name } } : {})
        })
      )
      return true
    })
  )

  /** A version's deck, to look at without changing anything. */
  ipcMain.handle('ver:read', (_e, file: unknown): Promise<{ ok: true; deck: Deck; entry: VersionEntry } | { ok: false; error: string }> =>
    serial(async () => {
      const p = current
      const entry = p ? await versionNamed(p, file) : null
      if (!p || !entry) return { ok: false, error: 'This version is no longer there.' }
      const parsed = parseDeck(await fs.readFile(join(versionsDir(p), entry.file), 'utf8').catch(() => ''))
      return parsed.ok ? { ok: true, deck: parsed.deck, entry } : { ok: false, error: damagedFailure('This version cannot be opened', parsed) }
    })
  )

  /**
   * Restore: the current state is kept as an automatic version, the old version becomes the working
   * copy, and that is kept as a new numbered version. History only grows.
   */
  ipcMain.handle('ver:restore', (_e, file: unknown, deckJson: unknown): Promise<{ ok: true; deck: Deck; n: number } | { ok: false; error: string }> =>
    serial(async () => {
      const p = current
      const entry = p ? await versionNamed(p, file) : null
      if (!p || !entry || typeof deckJson !== 'string') return { ok: false, error: 'This version is no longer there.' }
      if (p.readOnly) return { ok: false, error: 'This presentation is read-only here.' }
      const mine = parseDeck(deckJson)
      if (!mine.ok) return { ok: false, error: mine.error }
      try {
        const text = await fs.readFile(join(versionsDir(p), entry.file), 'utf8')
        const parsed = parseDeck(text)
        if (!parsed.ok) return { ok: false, error: damagedFailure('This version cannot be opened', parsed) }
        const name = entry.kind === 'manual' ? `V${entry.n}` : 'an automatic version'
        p.openedText = null
        await keepAutoVersion(p, serializeDeck(mine.deck), `before restoring ${name}`)
        const w = await writeDeck(p, parsed.deck)
        if (!w.ok) return { ok: false, error: w.error }
        const made = await keepManualVersion(p, p.text, entry.kind === 'manual' ? { restoredFrom: entry.n } : { description: 'Restored from an automatic version' })
        return { ok: true, deck: parsed.deck, n: made.n }
      } catch (err) {
        return { ok: false, error: plainFailure('Could not restore the version', err) }
      }
    })
  )

  /** Save as new presentation…: a version becomes a presentation of its own, without history. */
  ipcMain.handle('ver:saveAsNew', async (e, file: unknown): Promise<CopyResult> => {
    const p = current
    const entry = p ? await versionNamed(p, file) : null
    if (!p || !entry) return { ok: false, error: 'This version is no longer there.' }
    const parsed = parseDeck(await fs.readFile(join(versionsDir(p), entry.file), 'utf8').catch(() => ''))
    if (!parsed.ok) return { ok: false, error: parsed.error }
    const lib = libraryDir()
    await fs.mkdir(lib, { recursive: true }).catch(() => undefined)
    const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender)!, {
      title: 'Save as new presentation',
      buttonLabel: 'Save',
      defaultPath: join(lib, `${safeFileName(parsed.deck.title)} ${entry.kind === 'manual' ? `V${entry.n}` : 'earlier'}${DECK_EXT}`),
      filters: [{ name: 'SciStage presentations', extensions: [DECK_EXT.slice(1)] }]
    })
    if (r.canceled || !r.filePath) return { ok: false, canceled: true }
    return serial(async () => {
      try {
        const copy = await copyPresentation(parsed.deck, join(p.dir, 'assets'), dirname(r.filePath), safeFileName(basename(r.filePath).replace(/\.scistage$/i, '')))
        offered.add(copy.file)
        return { ok: true, path: copy.file, name: copy.name }
      } catch (err) {
        return { ok: false, error: plainFailure('Could not save it', err) }
      }
    })
  })

  /**
   * The file changed outside SciStage and the user chose a side. The other side is first kept as an
   * automatic version, so nothing is lost either way.
   */
  ipcMain.handle('pres:resolveOutside', (_e, choice: unknown, deckJson: unknown): Promise<OutsideResult> =>
    serial(async () => {
      const p = current
      if (!p || typeof deckJson !== 'string') return { ok: false, error: 'No presentation is open.' }
      const mine = parseDeck(deckJson)
      if (!mine.ok) return { ok: false, error: mine.error }
      try {
        const theirs = await fs.readFile(p.file, 'utf8').catch(() => null)
        if (choice === 'theirs') {
          const parsed = theirs === null ? null : parseDeck(theirs)
          if (!parsed?.ok) return { ok: false, error: `${parsed ? damagedFailure('Their version cannot be opened', parsed) : 'Their version cannot be opened. The file is no longer there.'} Keep yours instead.` }
          p.openedText = null
          p.keepMine = null
          await keepAutoVersion(p, serializeDeck(mine.deck), 'before loading a change made outside SciStage')
          p.stamp = await stampOf(p.file)
          p.text = theirs!
          p.title = parsed.deck.title
          p.thumbDirty = true
          return { ok: true, deck: parsed.deck }
        }
        // "Keep mine" is an ordinary save from here on (W9.6): their version is kept first, then ours is written. If
        // that cannot be done now, the choice is remembered and the page retries it as it retries any failed save.
        p.openedText = null
        p.keepMine = { theirs, kept: false }
        const w = await writeDeck(p, mine.deck)
        if (w.ok) return { ok: true, deck: null }
        if (w.reason === 'error') return { ok: false, retry: true, error: w.error, detail: w.detail ?? '' }
        return { ok: false, error: w.error }
      } catch (err) {
        return { ok: false, error: plainFailure('Could not write the presentation', err) }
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
        const copy = await copyPresentation(parsed.deck, join(current?.dir ?? outer, 'assets'), outer, wanted)
        offered.add(copy.file)
        return { ok: true, path: copy.file, name: copy.name }
      } catch (err) {
        return { ok: false, error: plainFailure('Could not save the copy', err) }
      }
    })
  })

  // ---- Home ----

  setupHomeLibrary({ libraryDir, serial, loadRecent, setRecent, offer: (path) => void offered.add(path), openFile: () => current?.file ?? null })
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
    createAndOpen: (deck) =>
      serial(async () => {
        try {
          const file = await makeFolder(resolve(libraryDir()), deck)
          offered.add(file)
          o.getMain()?.webContents.send('pres:openRequest', file)
          return { ok: true as const, file, name: basename(file, DECK_EXT) }
        } catch (err) {
          return { ok: false as const, error: `Could not make a new presentation in ${libraryDir()}: ${(err as Error).message}` }
        }
      }),
    duplicateAndOpen: (deckJson, title) =>
      serial(async () => {
        const parsed = parseDeck(deckJson)
        if (!parsed.ok) return { ok: false as const, error: parsed.error }
        if (!current) return { ok: false as const, error: 'No presentation is open in SciStage.' }
        try {
          const copy = await copyPresentation({ ...parsed.deck, title }, join(current.dir, 'assets'), resolve(libraryDir()), safeFileName(title))
          offered.add(copy.file)
          o.getMain()?.webContents.send('pres:openRequest', copy.file)
          const written = parseDeck(await fs.readFile(copy.file, 'utf8'))
          return { ok: true as const, file: copy.file, name: copy.name, title: written.ok ? written.deck.title : copy.name }
        } catch (err) {
          return { ok: false as const, error: `Could not copy the presentation into ${libraryDir()}: ${(err as Error).message}` }
        }
      }),
    openAtStart: (path) => {
      atStart = path
    },
    recent: () => recent ?? []
  }
}

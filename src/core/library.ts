/**
 * Presentations on disk (spec T). A presentation is a folder:
 *   <name>/<name>.scistage   the deck (the same JSON as the old project.json)
 *   <name>/assets/           pictures and video
 *   <name>/.scistage/        SciStage's own files: versions, thumbnail, session lock
 * Everything here is plain logic, without files, so it can be tested directly.
 */

export const DECK_EXT = '.scistage'
/** Projects made before v0.11 kept the deck in this file. */
export const LEGACY_FILE = 'project.json'
/** The hidden folder inside a presentation for SciStage's own files. */
export const META_DIR = '.scistage'
export const UNTITLED = 'Untitled presentation'

/** A name that Windows accepts for a file or folder. */
export function safeFileName(title: string): string {
  const cleaned = title
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 80)
    .trim()
  // Windows also refuses a few old device names, whatever the extension.
  return !cleaned || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(cleaned) ? 'presentation' : cleaned
}

/** `base`, or "base 2", "base 3"… if that is taken. Windows names ignore upper and lower case. */
export function uniqueName(base: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((n) => n.toLowerCase()))
  if (!used.has(base.toLowerCase())) return base
  for (let n = 2; ; n++) {
    const name = `${base} ${n}`
    if (!used.has(name.toLowerCase())) return name
  }
}

/**
 * What to tell a person whose name was changed on its way to disk (audit I2): `wanted` is what they typed, `used`
 * the file name SciStage gave it. A name already taken: "Named "Talk 2" because "Talk" already exists.", and `title`
 * is the typed title with the same number, so title and Home name end the same. A name Windows refuses or changes
 * (a device name such as CON, characters it does not allow, a trailing dot, more than 80 letters): "That name
 * cannot be used on Windows; named "presentation".". `filename` false (a title typed in the editor) says only the
 * first, and the second for a device name: a title keeps characters a file name cannot hold.
 */
export function nameNote(wanted: string, used: string, filename = true): { text: string; title?: string } | null {
  const typed = wanted.replace(/\s+/g, ' ').trim()
  const safe = safeFileName(typed)
  if (used.toLowerCase() !== safe.toLowerCase() && used.toLowerCase().startsWith(safe.toLowerCase() + ' ')) {
    return { text: `Named “${used}” because “${safe}” already exists.`, title: typed + used.slice(safe.length) }
  }
  const refused = safe === 'presentation' && typed.toLowerCase() !== 'presentation'
  if (used !== typed && (filename || refused)) return { text: `That name cannot be used on Windows; named “${used}”.` }
  return null
}

/** One line of the recent list (userData/recent.json). */
export interface RecentEntry {
  /** Full path of the .scistage file. */
  path: string
  name: string
  /** ISO time of the last open. */
  openedAt: string
  pinned: boolean
}

export const MAX_RECENT = 50
const samePath = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** Reads recent.json. Anything unreadable gives an empty list; broken entries are dropped. */
export function parseRecent(text: string | null): RecentEntry[] {
  try {
    const raw: unknown = text ? JSON.parse(text) : []
    if (!Array.isArray(raw)) return []
    const out: RecentEntry[] = []
    for (const r of raw as unknown[]) {
      if (!r || typeof r !== 'object') continue
      const e = r as Record<string, unknown>
      if (typeof e['path'] !== 'string' || !e['path'] || typeof e['name'] !== 'string') continue
      if (out.some((o) => samePath(o.path, e['path'] as string))) continue
      out.push({ path: e['path'], name: e['name'], openedAt: typeof e['openedAt'] === 'string' ? e['openedAt'] : '', pinned: e['pinned'] === true })
    }
    return out.slice(0, MAX_RECENT)
  } catch {
    return []
  }
}

/** A presentation was opened: it goes to the top. A pin is kept. At most 50 are remembered; pinned ones are dropped last. */
export function touchRecent(list: RecentEntry[], path: string, name: string, now: string): RecentEntry[] {
  const old = list.find((e) => samePath(e.path, path))
  const next = [{ path, name, openedAt: now, pinned: old?.pinned ?? false }, ...list.filter((e) => !samePath(e.path, path))]
  if (next.length <= MAX_RECENT) return next
  const keep = new Set([...next.filter((e) => e.pinned), ...next.filter((e) => !e.pinned)].slice(0, MAX_RECENT))
  return next.filter((e) => keep.has(e))
}

export const removeRecent = (list: RecentEntry[], path: string): RecentEntry[] => list.filter((e) => !samePath(e.path, path))

/** The presentation moved or was renamed: keep its place, pin and time. */
export const moveRecent = (list: RecentEntry[], from: string, to: string, name: string): RecentEntry[] => list.map((e) => (samePath(e.path, from) ? { ...e, path: to, name } : e))

export const pinRecent = (list: RecentEntry[], path: string, pinned: boolean): RecentEntry[] => list.map((e) => (samePath(e.path, path) ? { ...e, pinned } : e))

/** What we know about a file right after writing it. */
export interface FileStamp {
  mtimeMs: number
  size: number
}

/**
 * Did something other than SciStage change the deck file since we last wrote it?
 * `last` is what we saw after our own write, `now` is the file at this moment (null = it is gone).
 * Before our first write (`last` null) nothing can have been overwritten.
 */
export function changedOutside(last: FileStamp | null, now: FileStamp | null): boolean {
  if (!last) return false
  if (!now) return true
  return now.size !== last.size || Math.abs(now.mtimeMs - last.mtimeMs) > 1
}

/** "2 hours ago", "yesterday", "Dec 5"… for cards on the Home screen. */
export function timeAgo(iso: string, now: Date): string {
  const then = new Date(iso)
  if (!iso || Number.isNaN(then.getTime())) return ''
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`
  const days = Math.floor(hours / 24)
  if (days === 1) return 'yesterday'
  if (days < 7) return `${days} days ago`
  return then.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(then.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })
}

/** How long to wait before trying a failed save again: 1, 2, 5, then every 10 seconds. */
export const retryDelayMs = (attempt: number): number => [1000, 2000, 5000][attempt] ?? 10000

// ---- what the main process tells the page ----------------------------------

import type { Deck } from './schema'

/** The presentation that is open. */
export interface PresInfo {
  /** The name of its file, without ".scistage". */
  name: string
  /** Its folder on disk, shown in tooltips. */
  folder: string
  /** The name of the folder it sits in, or '' directly in the library folder. */
  parent: string
  /** It cannot be written here (a read-only share, a zip, an email attachment folder). */
  readOnly: boolean
}

type Fail = { ok: false; error: string } | { ok: false; canceled: true }

/**
 * A presentation whose file cannot be read as one (W9.4): cut off, empty, or not in a form this version reads.
 * The file itself is never changed by finding this out.
 */
export interface DamagedInfo {
  /** The file, to name it again to the main process. Never shown. */
  path: string
  /** The presentation's name, for the dialog's title. */
  name: string
  /** 'json': the file is not JSON at all. 'format': it is, but it is not a presentation this version can read. */
  kind: 'json' | 'format'
  /** What the reader said, for Details. */
  detail: string
  /** The newest version in the presentation's own versions folder that opens, if there is one. */
  version: { at: string; kind: 'manual' | 'auto'; n: number } | null
  /** False when the folder cannot be written to: then that version cannot be brought back here. */
  canWrite: boolean
  /** When the damaged file itself was last written (ISO), so the gap after the version shows; null if it cannot be read. */
  modified: string | null
}

/** The name of the file a damaged presentation file is kept under, inside .scistage/damaged. `n` tells two of the same second apart. */
export const damagedFileName = (fileName: string, at: Date, n = 0): string => `${fileName}.${at.toISOString().replace(/[-:]/g, '').slice(0, 15)}${n ? `-${n}` : ''}.damaged`

export type OpenResult =
  | {
      ok: true
      /** It was opened from an earlier version, after its file was found damaged: when that version was made. */
      recovered?: { at: string }
      deck: Deck
      info: PresInfo
      /** SciStage did not close properly last time. */
      crashed: boolean
      /** An older project.json was converted. */
      migrated: boolean
      /** The newest numbered version (the 7 of "V7"), or null; and whether the deck differs from it. */
      latest: number | null
      edited: boolean
    }
  | { ok: false; damaged: DamagedInfo }
  | Fail
/** `error` is a sentence for the person; `detail` is what the system said word for word, for Details and the log. */
export type WriteResult = { ok: true } | { ok: false; reason: 'outside' | 'readonly' | 'error'; error: string; detail?: string }
/**
 * The answer to "Load their version" / "Keep mine". `retry`: "Keep mine" could not be written now; the choice is
 * remembered and the page goes on as after any failed save (`error` is the sentence, `detail` the raw text).
 */
export type OutsideResult = { ok: true; deck: Deck | null } | { ok: false; error: string; retry?: true; detail?: string }
export type CopyResult = { ok: true; path: string; name: string } | Fail

/** One card on the Home screen. */
export interface HomeItem extends RecentEntry {
  /** The file is no longer where it was. */
  missing: boolean
  /** ISO time of the last change to the file, '' if missing. */
  editedAt: string
  /** The name of the folder the presentation sits in, '' directly in the library folder. */
  parent: string
  /** The first slide as a data: URL, or null if there is no thumbnail yet. */
  thumb: string | null
  /** The newest numbered version (the 7 of "V7"), or null if none was saved yet. */
  latest: number | null
  /** Its milestones, newest first: the name, and the version file to preview. */
  milestones: { n: number; name: string; file: string }[]
}
export interface HomeData {
  libraryDir: string
  recent: HomeItem[]
}

/** The file name of an automatic version: a-20261207T190000.json (UTC). */
export const autoVersionName = (at: Date, n = 0): string => `a-${at.toISOString().replace(/[-:]/g, '').slice(0, 15)}${n ? `-${n}` : ''}.json`

/**
 * The presentation named on a command line, if any: the last argument that is a `.scistage` file and
 * not a switch. Windows passes it when a file is double-clicked in Explorer or picked from the jump list.
 */
export function deckArg(argv: readonly string[]): string | null {
  for (let i = argv.length - 1; i >= 1; i--) {
    const a = argv[i] ?? ''
    if (!a.startsWith('-') && a.toLowerCase().endsWith(DECK_EXT) && a.length > DECK_EXT.length) return a
  }
  return null
}

// ---- the library folder on the Home screen ----------------------------------

/** Is `path` the folder `root` itself or something inside it? Both must be absolute and already normalised. */
export function isInside(root: string, path: string, sep: string): boolean {
  const r = root.endsWith(sep) ? root.slice(0, -1) : root
  if (path.length < r.length) return false
  const head = path.slice(0, r.length)
  return head.toLowerCase() === r.toLowerCase() && (path.length === r.length || path[r.length] === sep)
}

/** The search field: every word typed must be somewhere in the name, upper or lower case alike. */
export function matchesQuery(name: string, query: string): boolean {
  const n = name.toLowerCase()
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => n.includes(w))
}

/** A recent entry whose file sat inside a folder that was renamed or moved: its new path, or null if it was elsewhere. */
export function rebase(path: string, from: string, to: string, sep: string): string | null {
  return isInside(from, path, sep) && path.length > from.length ? to + path.slice(from.length) : null
}

/** A folder of the library in the sidebar. Folders that are presentations are left out. */
export interface FolderNode {
  name: string
  path: string
  children: FolderNode[]
}
/** What the main area shows for one library folder. */
export interface FolderView {
  path: string
  /** From the library folder down to this one. The first is the library itself. */
  crumbs: { name: string; path: string }[]
  folders: { name: string; path: string }[]
  items: HomeItem[]
}
export type HomeResult = { ok: true; path?: string } | { ok: false; error: string } | { ok: false; canceled: true }

/** Everything the Home screen can ask the main process to do with folders and presentations. */
export interface HomeOps {
  tree(): Promise<FolderNode[]>
  folder(path: string | null): Promise<FolderView | null>
  newFolder(parent: string | null, name: string): Promise<HomeResult>
  renameFolder(path: string, name: string): Promise<HomeResult>
  trashFolder(path: string): Promise<HomeResult>
  show(path: string): Promise<HomeResult>
  rename(path: string, name: string): Promise<HomeResult>
  duplicate(path: string): Promise<HomeResult>
  move(path: string, folder: string | null): Promise<HomeResult>
  trash(path: string): Promise<HomeResult>
  locate(path: string): Promise<HomeResult>
}

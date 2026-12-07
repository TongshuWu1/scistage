/**
 * Versions and milestones of a presentation (spec T5), modelled on Fusion 360.
 * A version is a whole copy of the deck file, kept in <presentation>/.scistage/versions/ with a
 * small index. Manual versions are numbered (V1, V2…) and never removed. Automatic ones are safety
 * copies and are thinned out. Everything here is plain logic, without files.
 */

import { isEmpty } from './richtext'
import type { Component, Deck } from './schema'

export interface VersionEntry {
  /** V-number of a manual version; 0 for an automatic one. */
  n: number
  /** File name inside versions/: v0007.json or a-20261207T190000.json. */
  file: string
  /** ISO time it was made. */
  at: string
  kind: 'manual' | 'auto'
  description: string
  milestone: { name: string } | null
  /** Empty for now: the hook for working together later. */
  author: string
  /** Automatic versions: why it was made ("opened", "editing", "before restoring V3"…). */
  reason?: string
  /** A manual version made by Restore: the number it was restored from. */
  restoredFrom?: number
}
export interface VersionIndex {
  /** The number the next manual version gets. */
  next: number
  /** Newest first. */
  versions: VersionEntry[]
}

export const emptyIndex = (): VersionIndex => ({ next: 1, versions: [] })
export const manualFile = (n: number): string => `v${String(n).padStart(4, '0')}.json`
export const versionLabel = (v: VersionEntry): string => (v.kind === 'manual' ? `V${v.n}` : 'Automatic')
/** The picture that goes with a version file. */
export const thumbFile = (file: string): string => file.replace(/\.json$/, '.png')

const byNewest = (a: VersionEntry, b: VersionEntry): number => (a.at < b.at ? 1 : a.at > b.at ? -1 : b.n - a.n)

/** Reads index.json. Returns null when it cannot be trusted, so the caller rebuilds it from the files. */
export function parseIndex(text: string | null): VersionIndex | null {
  if (!text) return null
  try {
    const raw = JSON.parse(text) as { next?: unknown; versions?: unknown }
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.versions)) return null
    const versions: VersionEntry[] = []
    for (const r of raw.versions as Record<string, unknown>[]) {
      if (!r || typeof r !== 'object' || typeof r['file'] !== 'string' || !/^[\w-]+\.json$/.test(r['file']) || typeof r['at'] !== 'string') return null
      const kind = r['kind'] === 'manual' ? 'manual' : 'auto'
      const m = r['milestone'] as { name?: unknown } | null | undefined
      versions.push({
        n: kind === 'manual' && typeof r['n'] === 'number' && r['n'] > 0 ? Math.floor(r['n']) : 0,
        file: r['file'],
        at: r['at'],
        kind,
        description: typeof r['description'] === 'string' ? r['description'] : '',
        milestone: m && typeof m === 'object' && typeof m.name === 'string' ? { name: m.name } : null,
        author: typeof r['author'] === 'string' ? r['author'] : '',
        ...(typeof r['reason'] === 'string' ? { reason: r['reason'] } : {}),
        ...(typeof r['restoredFrom'] === 'number' ? { restoredFrom: r['restoredFrom'] } : {})
      })
    }
    if (versions.some((v) => v.kind === 'manual' && v.n === 0)) return null
    const top = Math.max(0, ...versions.map((v) => v.n))
    return { next: Math.max(top + 1, typeof raw.next === 'number' ? Math.floor(raw.next) : 1), versions: versions.sort(byNewest) }
  } catch {
    return null
  }
}

/** A lost or broken index, made again from the files in the folder. Descriptions and milestones cannot be recovered. */
export function rebuildIndex(files: { name: string; mtime: string }[]): VersionIndex {
  const versions: VersionEntry[] = []
  for (const f of files) {
    const manual = /^v(\d{4,})\.json$/.exec(f.name)
    const auto = /^a-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(?:-\d+)?\.json$/.exec(f.name)
    if (manual) versions.push({ n: Number(manual[1]), file: f.name, at: f.mtime, kind: 'manual', description: '', milestone: null, author: '' })
    else if (auto) versions.push({ n: 0, file: f.name, at: `${auto[1]}-${auto[2]}-${auto[3]}T${auto[4]}:${auto[5]}:${auto[6]}.000Z`, kind: 'auto', description: '', milestone: null, author: '', reason: 'recovered' })
  }
  return { next: Math.max(0, ...versions.map((v) => v.n)) + 1, versions: versions.sort(byNewest) }
}

/** The files in the folder win over the index: entries without a file go, files without an entry are added. */
export function reconcile(index: VersionIndex, files: { name: string; mtime: string }[]): VersionIndex {
  const present = new Set(files.map((f) => f.name))
  const listed = new Set(index.versions.map((v) => v.file))
  const extra = rebuildIndex(files.filter((f) => !listed.has(f.name))).versions
  const versions = [...index.versions.filter((v) => present.has(v.file)), ...extra].sort(byNewest)
  return { next: Math.max(index.next, ...versions.map((v) => v.n + 1)), versions }
}

export function addManual(index: VersionIndex, at: string, o: { description?: string; restoredFrom?: number } = {}): { index: VersionIndex; entry: VersionEntry } {
  const n = index.next
  const entry: VersionEntry = { n, file: manualFile(n), at, kind: 'manual', description: o.description ?? '', milestone: null, author: '', ...(o.restoredFrom ? { restoredFrom: o.restoredFrom } : {}) }
  return { index: { next: n + 1, versions: [entry, ...index.versions].sort(byNewest) }, entry }
}

export function addAuto(index: VersionIndex, at: string, file: string, reason: string): VersionIndex {
  const entry: VersionEntry = { n: 0, file, at, kind: 'auto', description: '', milestone: null, author: '', reason }
  return { ...index, versions: [entry, ...index.versions].sort(byNewest) }
}

/** Change the description or the milestone of one version. `milestone` undefined leaves it as it is. Only numbered versions can be milestones. */
export function editVersion(index: VersionIndex, file: string, change: { description?: string; milestone?: { name: string } | null }): VersionIndex {
  return {
    ...index,
    versions: index.versions.map((v) =>
      v.file !== file ? v : { ...v, ...(change.description !== undefined ? { description: change.description.trim().slice(0, 500) } : {}), ...(change.milestone !== undefined && v.kind === 'manual' ? { milestone: change.milestone && change.milestone.name.trim() ? { name: change.milestone.name.trim().slice(0, 80) } : null } : {}) }
    )
  }
}

export const latestManual = (index: VersionIndex): VersionEntry | null => index.versions.filter((v) => v.kind === 'manual').sort((a, b) => b.n - a.n)[0] ?? null
/** Milestones, newest first. */
export const milestones = (index: VersionIndex): VersionEntry[] => index.versions.filter((v) => v.milestone)

export const KEEP_AUTO = 20
export const KEEP_DAYS = 30

/**
 * Which automatic versions to remove: all but the newest 20, plus the newest of each day for
 * the last 30 days. Manual versions and milestones are never removed.
 */
export function thin(index: VersionIndex, now: Date): { index: VersionIndex; remove: string[] } {
  const autos = index.versions.filter((v) => v.kind === 'auto' && !v.milestone).sort(byNewest)
  const keep = new Set(autos.slice(0, KEEP_AUTO).map((v) => v.file))
  const oldest = now.getTime() - KEEP_DAYS * 86_400_000
  const days = new Set<string>()
  for (const v of autos) {
    const day = v.at.slice(0, 10)
    if (new Date(v.at).getTime() >= oldest && !days.has(day)) {
      days.add(day)
      keep.add(v.file)
    }
  }
  const remove = autos.filter((v) => !keep.has(v.file)).map((v) => v.file)
  const gone = new Set(remove)
  return { index: { ...index, versions: index.versions.filter((v) => !gone.has(v.file)) }, remove }
}

/** Versions in groups by local day, newest day first, for the panel. */
export function groupByDay<T extends VersionEntry>(versions: T[], dayOf: (iso: string) => string): { day: string; versions: T[] }[] {
  const out: { day: string; versions: T[] }[] = []
  for (const v of versions) {
    const day = dayOf(v.at)
    const last = out[out.length - 1]
    if (last && last.day === day) last.versions.push(v)
    else out.push({ day, versions: [v] })
  }
  return out
}

// ---- what the main process tells the page ----

export interface VersionRow extends VersionEntry {
  /** A small picture of its first slide as a data: URL, or null while it is still being drawn. */
  thumb: string | null
}
export interface VersionList {
  versions: VersionRow[]
  /** The newest manual version's number, or null before the first one. */
  latest: number | null
  /** True when the working copy differs from that version (or there is none yet). */
  edited: boolean
  /** ISO time the working copy was last written. */
  currentAt: string
}
export type SaveVersionResult = { ok: true; n: number; file: string; unchanged: boolean } | { ok: false; error: string }

/** Does the presentation hold anything a person made: any object other than a text box that was never typed in? */
export function hasContent(deck: Deck): boolean {
  const real = (c: Component): boolean => (c.type === 'text' ? !isEmpty(c.props.content) : c.type === 'group' ? c.children.some(real) : true)
  return deck.slides.some((s) => s.components.some(real) || s.notes.trim() !== '')
}

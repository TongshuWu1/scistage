import { execFile } from 'node:child_process'
import { existsSync, promises as fs } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * Spec M3: SciStage adds itself to Claude Desktop's own settings file (claude_desktop_config.json, mcpServers),
 * so connecting needs no file association and no extension install.
 *
 * Where that file is on Windows is not documented by Anthropic (its docs name only %APPDATA%\Claude), and it has
 * moved between builds. Reports from people who looked (claude-code issues 25579 and 26073, and the layouts read
 * from the app's own code in seanthegeek/doubleagent issue 73 and TGoodhew/GPIB-MCP issue 175, Oct-Nov 2026):
 * - Store builds, package family Claude_pzs8sxrjxfjjc or AnthropicPBC.Claude_fnn82j28hfe8t (so: searched, not fixed):
 *   %LOCALAPPDATA%\Claude-Data\<family, lower case> in newer builds (the old folder then holds a
 *   .user-data-left.<family> mark), else %LOCALAPPDATA%\Packages\<family>\LocalCache\Roaming\Claude;
 * - builds for other clouds: %LOCALAPPDATA%\Claude-3p;
 * - the classic installer: %APPDATA%\Claude (the one Claude Desktop's own "Edit config" opens);
 * - a running Claude Desktop names its folder in its command line (--user-data-dir=…), and CLAUDE_USER_DATA_DIR moves it.
 * So SciStage writes the folder it sees in use, the Store folder of every Store package, and every settings file that
 * already exists; a file the app doesn't read does no harm. A real connection is what proves it worked.
 *
 * Nothing here imports Electron, so the unit tests can run it with a made-up file system and process list.
 */

export const SERVER_KEY = 'scistage'
export const MSIX_FAMILY = 'Claude_pzs8sxrjxfjjc'
export const CONFIG_NAME = 'claude_desktop_config.json'
export const BACKUP_SUFFIX = '.scistage-backup'
/** The bridge tells SciStage it was started from this route, so only these bridges count as "Claude Desktop connected". */
export const ROUTE_ENV = 'SCISTAGE_MCP_ROUTE'
export const DESKTOP_ROUTE = 'claude-desktop-config'

export type Install = 'msix' | 'classic' | 'both' | 'none'

export interface Places {
  /** %LOCALAPPDATA% (Windows only; empty elsewhere). */
  localAppData: string
  /** %APPDATA% on Windows, ~/Library/Application Support on macOS. */
  appData: string
}

/** What the finding needs to know about the disk; the tests give a made-up one. */
export interface Look {
  exists(path: string): boolean
  /** The names in a folder (none if it isn't there). */
  list(dir: string): string[]
  /** When a file was last changed (ms), or null. */
  mtime(path: string): number | null
}

/** Store package families of Claude Desktop: Claude_pzs8sxrjxfjjc, AnthropicPBC.Claude_fnn82j28hfe8t, and any like them. */
export const PACKAGE_FAMILY = /^(?:AnthropicPBC\.)?Claude_[a-z0-9]{10,16}$/i

export const classicFolder = (p: Places): string => join(p.appData, 'Claude')
/** The Store package's virtualised folder (older builds read their settings here). */
export const cacheFolder = (p: Places, family: string): string => join(p.localAppData, 'Packages', family, 'LocalCache', 'Roaming', 'Claude')
/** The folder newer Store builds use. */
export const dataFolder = (p: Places, family: string): string => join(p.localAppData, 'Claude-Data', family.toLowerCase())

/** The Store packages of Claude Desktop on this PC. */
export const storeFamilies = (p: Places, look: Look): string[] => (p.localAppData ? look.list(join(p.localAppData, 'Packages')).filter((n) => PACKAGE_FAMILY.test(n)) : [])

/** Where each Store package keeps its settings: the newer Claude-Data folder once it is in use, else the package's own. */
export function storeFolder(p: Places, family: string, look: Look): string {
  const cache = cacheFolder(p, family)
  const moved = look.exists(dataFolder(p, family)) || look.list(cache).some((n) => n.toLowerCase() === `.user-data-left.${family.toLowerCase()}`)
  return moved ? dataFolder(p, family) : cache
}

/** Every folder Claude Desktop may keep its settings in, most likely first. Each once. */
export function claudeFolders(p: Places, look: Look): string[] {
  const out: string[] = []
  for (const f of storeFamilies(p, look)) out.push(storeFolder(p, f, look), dataFolder(p, f), cacheFolder(p, f))
  if (p.localAppData) out.push(join(p.localAppData, 'Claude-3p'))
  out.push(classicFolder(p))
  return [...new Set(out)]
}

/** The folder a running Claude Desktop was started with (--user-data-dir=…), from its command line. */
export function userDataDirOf(commandLine: string): string | null {
  const m = /--user-data-dir=(?:"([^"]+)"|(\S+))/i.exec(commandLine)
  return m ? (m[1] ?? m[2] ?? null) : null
}

/**
 * The folder Claude Desktop uses: the one a running Claude Desktop names, else CLAUDE_USER_DATA_DIR, else the
 * candidate whose own files (Local State, config.json, the settings) changed last. Null when none is seen.
 */
export function liveFolder(p: Places, look: Look, running: string | null, envDir: string | null): { folder: string; how: string } | null {
  if (running) return { folder: running, how: 'named by the running Claude Desktop' }
  if (envDir) return { folder: envDir, how: 'named by CLAUDE_USER_DATA_DIR' }
  let best: { folder: string; at: number } | null = null
  for (const f of claudeFolders(p, look)) {
    for (const n of ['Local State', 'config.json', CONFIG_NAME]) {
      const at = look.mtime(join(f, n))
      if (at !== null && (!best || at > best.at)) best = { folder: f, at }
    }
  }
  return best ? { folder: best.folder, how: `its files changed last (${new Date(best.at).toISOString()})` } : null
}

/**
 * Is the SciStage extension installed in Claude Desktop? Claude Desktop unpacks extensions into "Claude Extensions"
 * in its folder (Tony's PC: …\Claude Extensions\local.mcpb.tongshu-wu.scistage).
 */
export function extensionInstalled(p: Places, look: Look, live: string | null = null): boolean {
  const folders = [...(live ? [live] : []), ...claudeFolders(p, look)]
  return folders.some((f) => look.list(join(f, 'Claude Extensions')).some((n) => /(^|\.)scistage$/i.test(n)))
}

/** Which Claude Desktop is installed, and which settings files SciStage would write. */
export interface Detected {
  install: Install
  /** The files to write. */
  targets: string[]
  /** Every settings file Claude Desktop may read (for Remove and the log). */
  candidates: string[]
}

export function detect(p: Places, look: Look, live: string | null = null): Detected {
  const families = storeFamilies(p, look)
  // The classic (non-Store) installer puts the app in %LOCALAPPDATA%\AnthropicClaude; its settings live in %APPDATA%\Claude.
  const classic = look.exists(classicFolder(p)) || (!!p.localAppData && look.exists(join(p.localAppData, 'AnthropicClaude')))
  const install: Install = families.length > 0 && classic ? 'both' : families.length > 0 ? 'msix' : classic ? 'classic' : 'none'
  const folders = claudeFolders(p, look)
  const candidates = [...new Set([...(live ? [live] : []), ...folders].map((f) => join(f, CONFIG_NAME)))]
  const want = new Set<string>()
  if (live) want.add(join(live, CONFIG_NAME))
  for (const f of families) want.add(join(storeFolder(p, f, look), CONFIG_NAME))
  if (classic) want.add(join(classicFolder(p), CONFIG_NAME))
  for (const c of candidates) if (look.exists(c)) want.add(c)
  // Nothing found ("connect anyway"): where a Store build and the classic one would read.
  if (want.size === 0) {
    want.add(join(p.localAppData ? cacheFolder(p, 'Claude_pzs8sxrjxfjjc') : classicFolder(p), CONFIG_NAME))
    want.add(join(classicFolder(p), CONFIG_NAME))
  }
  return { install, targets: [...want], candidates: [...new Set([...candidates, ...want])] }
}

/** The entry SciStage adds: the same launch as the Claude Code line, SciStage's own program acting as Node. */
export function serverEntry(exe: string, bridge: string): Record<string, unknown> {
  return { command: exe, args: [bridge], env: { ELECTRON_RUN_AS_NODE: '1', [ROUTE_ENV]: DESKTOP_ROUTE } }
}

/** The indentation the file already uses (Claude Desktop writes two spaces), so a merge changes only our lines. */
function indentOf(text: string): string | number {
  const m = /\n([ \t]+)\S/.exec(text)
  return m ? m[1]! : 2
}

export type Merge = { ok: true; text: string } | { ok: false; error: 'invalid' }

/** Parse the settings file; an empty or missing file is an empty object. Anything else that isn't a JSON object is refused. */
function parse(text: string | null): Record<string, unknown> | null {
  if (text === null || text.trim() === '') return {}
  try {
    const v: unknown = JSON.parse(text.replace(/^﻿/, ''))
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Add (or replace) only SciStage's entry under mcpServers; every other key stays as it was. */
export function mergeConfig(text: string | null, entry: Record<string, unknown>): Merge {
  const v = parse(text)
  if (!v) return { ok: false, error: 'invalid' }
  const servers = v['mcpServers']
  if (servers !== undefined && (typeof servers !== 'object' || servers === null || Array.isArray(servers))) return { ok: false, error: 'invalid' }
  const out = { ...v, mcpServers: { ...(servers as Record<string, unknown> | undefined), [SERVER_KEY]: entry } }
  return { ok: true, text: JSON.stringify(out, null, text ? indentOf(text) : 2) + '\n' }
}

/** Take out only SciStage's entry. Returns null when there is nothing to take out (or the file can't be read). */
export function removeFromConfig(text: string | null): string | null {
  const v = parse(text)
  const servers = v?.['mcpServers']
  if (!v || typeof servers !== 'object' || servers === null || !(SERVER_KEY in servers)) return null
  const rest = { ...(servers as Record<string, unknown>) }
  delete rest[SERVER_KEY]
  return JSON.stringify({ ...v, mcpServers: rest }, null, indentOf(text!)) + '\n'
}

export const hasEntry = (text: string | null): boolean => {
  const s = parse(text)?.['mcpServers']
  return typeof s === 'object' && s !== null && SERVER_KEY in s
}

// ---- files ----

export interface Files {
  read(path: string): Promise<string | null>
  write(path: string, text: string): Promise<void>
  exists(path: string): boolean
  copy(from: string, to: string): Promise<void>
  remove(path: string): Promise<void>
}

export const realFiles: Files = {
  read: (p) => fs.readFile(p, 'utf8').catch(() => null),
  /** Atomic: a temp file next to it, then a rename, so Claude Desktop never reads half a file. */
  async write(p, text) {
    await fs.mkdir(dirname(p), { recursive: true })
    const tmp = `${p}.scistage-tmp`
    await fs.writeFile(tmp, text, 'utf8')
    await fs.rename(tmp, p)
  },
  exists: existsSync,
  copy: (a, b) => fs.copyFile(a, b),
  remove: (p) => fs.rm(p, { force: true })
}

export type WriteResult = { ok: true; written: string[] } | { ok: false; error: 'invalid' | 'failed'; path: string; written: string[]; message?: string }

/**
 * Add SciStage to each target file. A file that isn't valid JSON is never touched (and nothing after it is written);
 * an existing file gets one backup, kept from before SciStage's first change. A missing file is created with its
 * folders (no backup: that is how Remove knows SciStage made it). Each file is read again just before it is written,
 * so one that Claude Desktop wrote in between is merged, not replaced; and read once more after, so "written" means
 * the entry is really there.
 */
export async function addToConfigs(targets: string[], entry: Record<string, unknown>, f: Files): Promise<WriteResult> {
  const written: string[] = []
  // Check every file first: an invalid one stops everything, so no file is left half-connected.
  for (const t of targets) if (!mergeConfig(await f.read(t), entry).ok) return { ok: false, error: 'invalid', path: t, written }
  for (const t of targets) {
    try {
      const now = await f.read(t)
      const m = mergeConfig(now, entry)
      if (!m.ok) return { ok: false, error: 'invalid', path: t, written }
      if (now !== null && !f.exists(t + BACKUP_SUFFIX)) await f.copy(t, t + BACKUP_SUFFIX)
      await f.write(t, m.text)
      if (!hasEntry(await f.read(t))) return { ok: false, error: 'failed', path: t, written, message: 'the entry is not in the file after writing it' }
      written.push(t)
    } catch (e) {
      return { ok: false, error: 'failed', path: t, written, message: (e as Error).message }
    }
  }
  return { ok: true, written }
}

/** A settings object with nothing in it but an empty mcpServers: what a file SciStage created is after Remove. */
const isEmptyConfig = (text: string): boolean => {
  const v = parse(text)
  if (!v) return false
  const keys = Object.keys(v)
  const s = v['mcpServers']
  return keys.every((k) => k === 'mcpServers') && (s === undefined || (typeof s === 'object' && s !== null && Object.keys(s).length === 0))
}

/**
 * Remove SciStage from every file that has it. The backup stays. A file SciStage created (it has no backup) that
 * would be left empty is deleted instead, so Remove leaves Claude Desktop's folders as they were. The backup made at
 * the first write stays. Returns the files where the entry is checked to be gone.
 */
export async function removeFromConfigs(paths: string[], f: Files): Promise<string[]> {
  const changed: string[] = []
  for (const p of paths) {
    const next = removeFromConfig(await f.read(p))
    if (next === null) continue
    if (!f.exists(p + BACKUP_SUFFIX) && isEmptyConfig(next)) await f.remove(p)
    else await f.write(p, next)
    // Checked like a write: the entry must really be gone.
    if (hasEntry(await f.read(p))) continue
    changed.push(p)
  }
  return changed
}

// ---- is Claude Desktop running? ----

export interface Proc {
  pid: number
  path: string
  /** The Store package the process runs from (from tasklist /apps), when known. */
  pkg?: string
  /** Its command line, when known. */
  cmd?: string
}

/**
 * Claude Desktop's processes. The Claude Code command line tool is also claude.exe, so the name is not enough:
 * the Store build runs from WindowsApps\Claude_… (package Claude_…), the classic one from %LOCALAPPDATA%\AnthropicClaude.
 */
export function desktopPids(procs: Proc[]): number[] {
  const ids = procs
    .filter((p) => /[\\/]WindowsApps[\\/](?:AnthropicPBC\.)?Claude_[^\\/]*[\\/]/i.test(p.path) || /[\\/]AnthropicClaude[\\/]/i.test(p.path) || /^(?:AnthropicPBC\.)?Claude_/i.test(p.pkg ?? ''))
    .map((p) => p.pid)
  return [...new Set(ids)]
}

/** What a look at the running processes found, with the raw answers for the log. */
export interface ProcessLook {
  procs: Proc[]
  /** One line for the log: what each way of looking answered. */
  note: string
}

const run = (file: string, args: string[]): Promise<{ out: string; err: string | null; ms: number }> => {
  const t = Date.now()
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 15_000 }, (err, out) => resolve({ out: String(out ?? ''), err: err ? err.message.split('\n')[0]! : null, ms: Date.now() - t }))
  })
}

/**
 * Every claude.exe with its full path (PowerShell, about a second, longer on a cold start), and the Store apps'
 * processes with their package name (tasklist /apps), which needs no path. Windows only; elsewhere, none.
 */
export async function listClaudeProcesses(): Promise<ProcessLook> {
  if (process.platform !== 'win32') return { procs: [], note: 'not Windows' }
  const script = `Get-CimInstance Win32_Process -Filter "Name='claude.exe'" | ForEach-Object { "$($_.ProcessId)|$($_.ExecutablePath)|$($_.CommandLine)" }`
  const [ps, tl] = await Promise.all([run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]), run('tasklist.exe', ['/apps', '/fo', 'csv', '/nh'])])
  const procs = [...parseProcesses(ps.out), ...parseTasklistApps(tl.out)]
  const said = (name: string, r: { out: string; err: string | null; ms: number }): string =>
    `${name} ${r.err ? `failed (${r.err})` : JSON.stringify(r.out.trim().split(/\r?\n/).filter((l) => /claude/i.test(l)).slice(0, 6))} in ${r.ms} ms`
  return { procs, note: `${said('PowerShell', ps)}; ${said('tasklist /apps', tl)}` }
}

/** tasklist /apps /fo csv /nh lines: "Image","PID","Memory","Package". Only claude.exe rows are kept. */
export function parseTasklistApps(out: string): Proc[] {
  const procs: Proc[] = []
  for (const line of out.split(/\r?\n/)) {
    const cells = [...line.matchAll(/"([^"]*)"/g)].map((m) => m[1]!)
    if (cells.length < 4 || !/^claude\.exe$/i.test(cells[0]!) || !/^\d+$/.test(cells[1]!)) continue
    procs.push({ pid: Number(cells[1]), path: '', pkg: cells[cells.length - 1] })
  }
  return procs
}

export function parseProcesses(out: string): Proc[] {
  return out
    .split(/\r?\n/)
    .map((l) => /^(\d+)\|([^|]*)(?:\|(.*))?$/.exec(l.trim()))
    .filter((m): m is RegExpExecArray => !!m && m[2]!.length > 0)
    .map((m) => ({ pid: Number(m[1]), path: m[2]!, ...(m[3] ? { cmd: m[3] } : {}) }))
}

/** The client names Claude Desktop gives in MCP's initialize. */
export const isDesktopClient = (name: string | undefined): boolean => !!name && /^claude-ai$|claude desktop/i.test(name)

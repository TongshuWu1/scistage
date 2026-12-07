import { execFile } from 'node:child_process'
import { existsSync, promises as fs } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * Spec M3: SciStage adds itself to Claude Desktop's own settings file (claude_desktop_config.json, mcpServers),
 * so connecting needs no file association and no extension install.
 *
 * Where that file is on Windows is not documented by Anthropic. Third-party reports (claude-code issue 26073,
 * Dec 2026 still open) say the Microsoft Store (MSIX) build reads a copy inside its package folder, but an install
 * that found %APPDATA%\Claude already there keeps reading that one. So SciStage writes its entry into every settings
 * file that exists, and creates one only where the detected install reads. A real connection (the bridge reports
 * Claude Desktop as its client) is what proves it worked.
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

export const msixConfig = (p: Places): string => join(p.localAppData, 'Packages', MSIX_FAMILY, 'LocalCache', 'Roaming', 'Claude', CONFIG_NAME)
export const classicConfig = (p: Places): string => join(p.appData, 'Claude', CONFIG_NAME)

/** Which Claude Desktop is installed, and which settings files SciStage would write. */
export interface Detected {
  install: Install
  /** The files to write: every one that exists, else where the detected install reads (both when unsure). */
  targets: string[]
}

export function detect(p: Places, exists: (path: string) => boolean): Detected {
  const msix = !!p.localAppData && exists(join(p.localAppData, 'Packages', MSIX_FAMILY))
  // The classic (non-Store) installer puts the app in %LOCALAPPDATA%\AnthropicClaude; its settings live in %APPDATA%\Claude.
  const classic = exists(join(p.appData, 'Claude')) || (!!p.localAppData && exists(join(p.localAppData, 'AnthropicClaude')))
  const install: Install = msix && classic ? 'both' : msix ? 'msix' : classic ? 'classic' : 'none'
  const both = [...(p.localAppData ? [msixConfig(p)] : []), classicConfig(p)]
  const present = both.filter(exists)
  const targets = present.length > 0 ? present : install === 'msix' ? [msixConfig(p)] : install === 'classic' ? [classicConfig(p)] : both
  return { install, targets }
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
  copy: (a, b) => fs.copyFile(a, b)
}

export type WriteResult = { ok: true; written: string[] } | { ok: false; error: 'invalid' | 'failed'; path: string; written: string[]; message?: string }

/**
 * Add SciStage to each target file. A file that isn't valid JSON is never touched (and nothing after it is written);
 * an existing file gets one backup, kept from before SciStage's first change.
 */
export async function addToConfigs(targets: string[], entry: Record<string, unknown>, f: Files): Promise<WriteResult> {
  const written: string[] = []
  // Check every file first: an invalid one stops everything, so no file is left half-connected.
  const texts: (string | null)[] = []
  for (const t of targets) {
    const text = await f.read(t)
    if (!mergeConfig(text, entry).ok) return { ok: false, error: 'invalid', path: t, written }
    texts.push(text)
  }
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i]!
    const m = mergeConfig(texts[i]!, entry) as { ok: true; text: string }
    try {
      if (texts[i] !== null && !f.exists(t + BACKUP_SUFFIX)) await f.copy(t, t + BACKUP_SUFFIX)
      await f.write(t, m.text)
      written.push(t)
    } catch (e) {
      return { ok: false, error: 'failed', path: t, written, message: (e as Error).message }
    }
  }
  return { ok: true, written }
}

/** Remove SciStage from every file that has it. The backup stays. Returns the files changed. */
export async function removeFromConfigs(paths: string[], f: Files): Promise<string[]> {
  const changed: string[] = []
  for (const p of paths) {
    const next = removeFromConfig(await f.read(p))
    if (next === null) continue
    await f.write(p, next)
    changed.push(p)
  }
  return changed
}

// ---- is Claude Desktop running? ----

export interface Proc {
  pid: number
  path: string
}

/**
 * Claude Desktop's processes. The Claude Code command line tool is also claude.exe, so the name is not enough:
 * the Store build runs from WindowsApps\Claude_…, the classic one from %LOCALAPPDATA%\AnthropicClaude.
 */
export function desktopPids(procs: Proc[]): number[] {
  return procs.filter((p) => /[\\/]WindowsApps[\\/]Claude_[^\\/]*[\\/]/i.test(p.path) || /[\\/]AnthropicClaude[\\/]/i.test(p.path)).map((p) => p.pid)
}

/** One PowerShell call (about a second): every claude.exe with its full path. Windows only; elsewhere, none. */
export function listClaudeProcesses(): Promise<Proc[]> {
  if (process.platform !== 'win32') return Promise.resolve([])
  const script = `Get-CimInstance Win32_Process -Filter "Name='claude.exe'" | ForEach-Object { "$($_.ProcessId)|$($_.ExecutablePath)" }`
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 8000 }, (err, out) => {
      if (err) return resolve([])
      resolve(parseProcesses(out))
    })
  })
}

export function parseProcesses(out: string): Proc[] {
  return out
    .split(/\r?\n/)
    .map((l) => /^(\d+)\|(.*)$/.exec(l.trim()))
    .filter((m): m is RegExpExecArray => !!m && m[2]!.length > 0)
    .map((m) => ({ pid: Number(m[1]), path: m[2]! }))
}

/** The client names Claude Desktop gives in MCP's initialize. */
export const isDesktopClient = (name: string | undefined): boolean => !!name && /^claude-ai$|claude desktop/i.test(name)

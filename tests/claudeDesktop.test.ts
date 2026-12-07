import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  addToConfigs,
  BACKUP_SUFFIX,
  classicConfig,
  desktopPids,
  detect,
  hasEntry,
  isDesktopClient,
  mergeConfig,
  msixConfig,
  parseProcesses,
  removeFromConfig,
  removeFromConfigs,
  serverEntry,
  type Files
} from '../src/main/claudeDesktop'
import { parseHelloMeta } from '../src/mcp/protocol'

const entry = serverEntry('C:\\Apps\\SciStage\\SciStage.exe', 'C:\\Apps\\SciStage\\resources\\mcp\\scistage-mcp.js')

describe('the settings file merge (spec M3)', () => {
  it('no file: a new one with only SciStage', () => {
    const r = mergeConfig(null, entry)
    expect(r.ok && JSON.parse(r.text)).toEqual({ mcpServers: { scistage: entry } })
  })
  it('an empty file counts as no settings', () => {
    const r = mergeConfig('  \n', entry)
    expect(r.ok && JSON.parse(r.text)).toEqual({ mcpServers: { scistage: entry } })
  })
  it('keeps every other server and setting, and the file\'s own indentation', () => {
    const text = '{\n    "globalShortcut": "Ctrl+Space",\n    "mcpServers": {\n        "files": { "command": "npx", "args": ["fs"] }\n    }\n}\n'
    const r = mergeConfig(text, entry)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(JSON.parse(r.text)).toEqual({ globalShortcut: 'Ctrl+Space', mcpServers: { files: { command: 'npx', args: ['fs'] }, scistage: entry } })
    expect(r.text).toMatch(/^\{\n {4}"globalShortcut"/)
  })
  it('replaces an older SciStage entry', () => {
    const r = mergeConfig(JSON.stringify({ mcpServers: { scistage: { command: 'old.exe' }, other: { command: 'x' } } }), entry)
    expect(r.ok && JSON.parse(r.text).mcpServers).toEqual({ scistage: entry, other: { command: 'x' } })
  })
  it('refuses a file that is not valid JSON, or not an object, or with a strange mcpServers', () => {
    expect(mergeConfig('{ "mcpServers": { ', entry)).toEqual({ ok: false, error: 'invalid' })
    expect(mergeConfig('[]', entry)).toEqual({ ok: false, error: 'invalid' })
    expect(mergeConfig('{"mcpServers": []}', entry)).toEqual({ ok: false, error: 'invalid' })
  })
  it('reads a file that starts with a byte-order mark', () => {
    expect(mergeConfig('\uFEFF{"a":1}', entry).ok).toBe(true)
  })
  it('remove takes out only SciStage', () => {
    const text = JSON.stringify({ x: 1, mcpServers: { scistage: entry, other: { command: 'x' } } }, null, 2)
    expect(JSON.parse(removeFromConfig(text)!)).toEqual({ x: 1, mcpServers: { other: { command: 'x' } } })
    expect(removeFromConfig(JSON.stringify({ mcpServers: { other: {} } }))).toBeNull()
    expect(removeFromConfig('not json')).toBeNull()
    expect(hasEntry(text)).toBe(true)
    expect(hasEntry(removeFromConfig(text))).toBe(false)
  })
})

/** A made-up file system. */
function memFiles(start: Record<string, string>): Files & { all: Record<string, string>; writes: string[] } {
  const all = { ...start }
  const writes: string[] = []
  return {
    all,
    writes,
    read: async (p) => all[p] ?? null,
    write: async (p, t) => {
      writes.push(p)
      all[p] = t
    },
    exists: (p) => p in all,
    copy: async (a, b) => {
      all[b] = all[a]!
    }
  }
}

describe('writing the settings files', () => {
  it('keeps one backup, from before the first change only', async () => {
    const f = memFiles({ '/c.json': '{"keep":true}' })
    expect(await addToConfigs(['/c.json'], entry, f)).toEqual({ ok: true, written: ['/c.json'] })
    expect(f.all['/c.json' + BACKUP_SUFFIX]).toBe('{"keep":true}')
    await addToConfigs(['/c.json'], serverEntry('other.exe', 'b.js'), f)
    expect(f.all['/c.json' + BACKUP_SUFFIX]).toBe('{"keep":true}')
  })
  it('a new file gets no backup', async () => {
    const f = memFiles({})
    await addToConfigs(['/new.json'], entry, f)
    expect(Object.keys(f.all)).toEqual(['/new.json'])
  })
  it('an invalid file stops everything: no file is written', async () => {
    const f = memFiles({ '/a.json': '{}', '/b.json': '{oops' })
    expect(await addToConfigs(['/a.json', '/b.json'], entry, f)).toEqual({ ok: false, error: 'invalid', path: '/b.json', written: [] })
    expect(f.writes).toEqual([])
    expect(f.all['/a.json']).toBe('{}')
  })
  it('remove changes only the files that have SciStage, and keeps the backups', async () => {
    const f = memFiles({ '/a.json': JSON.stringify({ mcpServers: { scistage: entry } }), '/b.json': '{}', '/a.json.scistage-backup': '{}' })
    expect(await removeFromConfigs(['/a.json', '/b.json', '/missing.json'], f)).toEqual(['/a.json'])
    expect(JSON.parse(f.all['/a.json']!)).toEqual({ mcpServers: {} })
    expect(f.all['/a.json.scistage-backup']).toBe('{}')
  })
  it('the real writer is atomic (a temp file, then a rename)', () => {
    const src = readFileSync(join(__dirname, '..', 'src', 'main', 'claudeDesktop.ts'), 'utf8')
    expect(src).toMatch(/fs\.writeFile\(tmp[\s\S]*fs\.rename\(tmp, p\)/)
  })
})

describe('finding Claude Desktop (spec M3)', () => {
  const places = { localAppData: 'L', appData: 'R' }
  const msixDir = join('L', 'Packages', 'Claude_pzs8sxrjxfjjc')
  const has = (...paths: string[]) => (p: string) => paths.includes(p)
  it('the Store build: writes where it reads', () => {
    expect(detect(places, has(msixDir))).toEqual({ install: 'msix', targets: [msixConfig(places)] })
  })
  it('the classic build', () => {
    expect(detect(places, has(join('R', 'Claude')))).toEqual({ install: 'classic', targets: [classicConfig(places)] })
    expect(detect(places, has(join('L', 'AnthropicClaude'))).install).toBe('classic')
  })
  it('both, with no settings file yet: both get one', () => {
    expect(detect(places, has(msixDir, join('R', 'Claude')))).toEqual({ install: 'both', targets: [msixConfig(places), classicConfig(places)] })
  })
  it('the Store build reading the old %APPDATA% file: every file that exists is written', () => {
    expect(detect(places, has(msixDir, join('R', 'Claude'), classicConfig(places))).targets).toEqual([classicConfig(places)])
    expect(detect(places, has(msixDir, msixConfig(places), classicConfig(places))).targets).toEqual([msixConfig(places), classicConfig(places)])
  })
  it('none found: "connect anyway" writes both', () => {
    expect(detect(places, has())).toEqual({ install: 'none', targets: [msixConfig(places), classicConfig(places)] })
  })
  it('running: Claude Desktop by its path, never the Claude Code command line tool (also claude.exe)', () => {
    const procs = parseProcesses(
      [
        '101|C:\\Program Files\\WindowsApps\\Claude_1.0.2339.0_x64__pzs8sxrjxfjjc\\app\\claude.exe',
        '102|C:\\Users\\tony\\AppData\\Local\\AnthropicClaude\\app-0.13.1\\claude.exe',
        '103|C:\\Users\\tony\\.local\\bin\\claude.exe',
        '104|',
        'garbage'
      ].join('\r\n')
    )
    expect(procs.map((p) => p.pid)).toEqual([101, 102, 103])
    expect(desktopPids(procs)).toEqual([101, 102])
    expect(desktopPids([{ pid: 9, path: 'C:\\Users\\tony\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\claude.exe' }])).toEqual([])
  })
  it('the client name Claude Desktop gives', () => {
    expect(isDesktopClient('claude-ai')).toBe(true)
    expect(isDesktopClient('claude-code')).toBe(false)
    expect(isDesktopClient(undefined)).toBe(false)
  })
  it('a greeting says which app and route; an old one says nothing', () => {
    expect(parseHelloMeta(JSON.stringify({ hello: 1, token: 't', client: 'scistage-mcp 1', mcpClient: 'claude-ai', route: 'claude-desktop-config' }))).toEqual({ client: 'scistage-mcp 1', mcpClient: 'claude-ai', route: 'claude-desktop-config' })
    expect(parseHelloMeta(JSON.stringify({ hello: 1, token: 't' }))).toEqual({ client: undefined, mcpClient: undefined, route: undefined })
  })
})

describe('the build keeps ELECTRON_RUN_AS_NODE working (the Claude Desktop and Claude Code entries need it)', () => {
  // Electron ships with RunAsNode on; only electron-builder's electronFuses setting turns it off at packaging.
  it('the RunAsNode fuse is not turned off', () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as { build?: { electronFuses?: Record<string, unknown> } }
    expect(pkg.build?.electronFuses?.['runAsNode']).not.toBe(false)
  })
})

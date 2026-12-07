import { readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  addToConfigs,
  liveFolder,
  userDataDirOf,
  type Look,
  parseTasklistApps,
  BACKUP_SUFFIX,
  desktopPids,
  detect,
  hasEntry,
  isDesktopClient,
  mergeConfig,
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
    },
    remove: async (p) => {
      delete all[p]
    }
  }
}

describe('writing the settings files', () => {
  it('a file Claude Desktop writes between the check and the write is merged, not replaced', async () => {
    const f = memFiles({})
    let reads = 0
    const racing: Files = { ...f, read: async (p) => (++reads === 2 ? ((f.all[p] = '{"theirs":1}'), f.all[p]) : f.read(p)) }
    expect((await addToConfigs(['/c.json'], entry, racing)).ok).toBe(true)
    expect(JSON.parse(f.all['/c.json']!)).toEqual({ theirs: 1, mcpServers: { scistage: entry } })
  })
  it('a removal that does not stick is not reported as done', async () => {
    const f = memFiles({ '/c.json': JSON.stringify({ theme: 1, mcpServers: { scistage: entry } }), '/c.json.scistage-backup': '{}' })
    expect(await removeFromConfigs(['/c.json'], { ...f, write: async () => {} })).toEqual([])
  })
  it('a write that does not stick is reported, not called done', async () => {
    const f = memFiles({})
    const lost: Files = { ...f, write: async () => {} }
    expect(await addToConfigs(['/c.json'], entry, lost)).toMatchObject({ ok: false, error: 'failed', path: '/c.json', written: [] })
  })
  it("Remove deletes a file SciStage created when it would be left empty, and keeps one with anything else in it", async () => {
    const f = memFiles({ '/old.json': '{"theme":"dark"}' })
    await addToConfigs(['/new/c.json', '/old.json'], entry, f)
    expect(await removeFromConfigs(['/new/c.json', '/old.json'], f)).toEqual(['/new/c.json', '/old.json'])
    expect('/new/c.json' in f.all).toBe(false)
    expect(JSON.parse(f.all['/old.json']!)).toEqual({ theme: 'dark', mcpServers: {} })
    // Claude Desktop added its own setting to the file SciStage made: the file stays.
    await addToConfigs(['/new/c.json'], entry, f)
    f.all['/new/c.json'] = JSON.stringify({ ...JSON.parse(f.all['/new/c.json']!), globalShortcut: 'Ctrl+Space' })
    await removeFromConfigs(['/new/c.json'], f)
    expect(JSON.parse(f.all['/new/c.json']!)).toEqual({ globalShortcut: 'Ctrl+Space', mcpServers: {} })
  })
  it('an install folder with spaces survives into the settings file exactly', async () => {
    const f = memFiles({})
    const spaced = serverEntry('C:\\Program Files\\Sci Stage\\SciStage.exe', 'C:\\Program Files\\Sci Stage\\resources\\mcp\\scistage-mcp.js')
    await addToConfigs(['/c.json'], spaced, f)
    const back = JSON.parse(f.all['/c.json']!).mcpServers.scistage
    expect(back.command).toBe('C:\\Program Files\\Sci Stage\\SciStage.exe')
    expect(back.args).toEqual(['C:\\Program Files\\Sci Stage\\resources\\mcp\\scistage-mcp.js'])
  })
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
  /** A made-up disk: the paths given exist, with their folders; times[path] is a file's last change. */
  const disk = (paths: string[], times: Record<string, number> = {}): Look => ({
    exists: (p) => paths.some((x) => x === p || x.startsWith(p + sep)),
    list: (dir) => [...new Set(paths.filter((x) => x.startsWith(dir + sep)).map((x) => x.slice(dir.length + 1).split(sep)[0]!))],
    mtime: (p) => times[p] ?? null
  })
  const OLD = 'Claude_pzs8sxrjxfjjc'
  const NEW = 'AnthropicPBC.Claude_fnn82j28hfe8t'
  const cfg = (...parts: string[]): string => join(...parts, 'claude_desktop_config.json')
  const pkg = (f: string): string => join('L', 'Packages', f, 'AC')
  const cache = (f: string): string => join('L', 'Packages', f, 'LocalCache', 'Roaming', 'Claude')
  const data = (f: string): string => join('L', 'Claude-Data', f.toLowerCase())
  const classic = join('R', 'Claude')
  it('Store build, older layout: writes the package folder it reads', () => {
    expect(detect(places, disk([pkg(OLD)]))).toMatchObject({ install: 'msix', targets: [cfg(cache(OLD))] })
  })
  it("Store build, newer layout (Tony's PC, Dec 7): the AnthropicPBC package and its Claude-Data folder", () => {
    const d = detect(places, disk([pkg(NEW), join(data(NEW), 'Local State'), cfg(classic)]))
    expect(d.install).toBe('both')
    expect(d.targets).toEqual([cfg(data(NEW)), cfg(classic)])
  })
  it('Store build whose old folder holds the "moved" mark: the Claude-Data folder, even before it exists', () => {
    expect(detect(places, disk([join(cache(OLD), `.user-data-left.${OLD.toLowerCase()}`)])).targets).toEqual([cfg(data(OLD))])
  })
  it("Store build with only %APPDATA%'s file (Edit config's): the Store file is written too", () => {
    expect(detect(places, disk([pkg(OLD), cfg(classic)])).targets).toEqual([cfg(cache(OLD)), cfg(classic)])
  })
  it('the Store file is only made when a Store package is there', () => {
    expect(detect(places, disk([cfg(classic)]))).toMatchObject({ install: 'classic', targets: [cfg(classic)] })
    expect(detect(places, disk([join('L', 'AnthropicClaude', 'x')])).install).toBe('classic')
  })
  it('the folder Claude Desktop is seen using is always written, first', () => {
    expect(detect(places, disk([pkg(OLD)]), join('X', 'Claude Data')).targets).toEqual([cfg('X', 'Claude Data'), cfg(cache(OLD))])
  })
  it('none found: "connect anyway" writes where a Store build and the classic one would read', () => {
    expect(detect(places, disk([]))).toMatchObject({ install: 'none', targets: [cfg(cache(OLD)), cfg(classic)] })
  })
  it('Remove looks in every candidate folder', () => {
    const c = detect(places, disk([pkg(NEW)])).candidates
    for (const f of [cfg(data(NEW)), cfg(cache(NEW)), cfg('L', 'Claude-3p'), cfg(classic)]) expect(c).toContain(f)
  })
  it('the live folder: the running Claude Desktop says, else CLAUDE_USER_DATA_DIR, else the newest of its own files', () => {
    const d = disk([pkg(NEW), join(data(NEW), 'Local State'), join(classic, 'config.json')], { [join(data(NEW), 'Local State')]: 900, [join(classic, 'config.json')]: 100 })
    expect(liveFolder(places, d, 'C:\\run', 'C:\\env')?.folder).toBe('C:\\run')
    expect(liveFolder(places, d, null, 'C:\\env')?.folder).toBe('C:\\env')
    expect(liveFolder(places, d, null, null)?.folder).toBe(data(NEW))
    expect(liveFolder(places, disk([]), null, null)).toBeNull()
  })
  it("the folder from a running Claude Desktop's command line", () => {
    expect(userDataDirOf('"C:\\Program Files\\WindowsApps\\AnthropicPBC.Claude_2.1_x64__fnn82j28hfe8t\\app\\Claude.exe" --user-data-dir=C:\\Users\\t\\AppData\\Local\\Claude-Data\\anthropicpbc.claude_fnn82j28hfe8t --flag')).toBe('C:\\Users\\t\\AppData\\Local\\Claude-Data\\anthropicpbc.claude_fnn82j28hfe8t')
    expect(userDataDirOf('Claude.exe --user-data-dir="C:\\Users\\A B\\Data" --x')).toBe('C:\\Users\\A B\\Data')
    expect(userDataDirOf('Claude.exe --type=gpu')).toBeNull()
  })
  it('running: Claude Desktop by its path, never the Claude Code command line tool (also claude.exe)', () => {
    const procs = parseProcesses(
      [
        '101|C:\\Program Files\\WindowsApps\\Claude_1.0.2339.0_x64__pzs8sxrjxfjjc\\app\\claude.exe',
        '102|C:\\Users\\tony\\AppData\\Local\\AnthropicClaude\\app-0.13.1\\claude.exe',
        '103|C:\\Users\\tony\\.local\\bin\\claude.exe',
        '105|C:\\Program Files\\WindowsApps\\AnthropicPBC.Claude_2.37337.1.0_x64__fnn82j28hfe8t\\app\\Claude.exe|"C:\\Program Files\\WindowsApps\\AnthropicPBC.Claude_2.37337.1.0_x64__fnn82j28hfe8t\\app\\Claude.exe" --user-data-dir=C:\\D',
        '104|',
        'garbage'
      ].join('\r\n')
    )
    expect(procs.map((p) => p.pid)).toEqual([101, 102, 103, 105])
    expect(procs[3]!.cmd).toMatch(/--user-data-dir=C:\\D$/)
    // tasklist /apps: Store apps by package name, with no path needed; the same process found twice counts once.
    const apps = parseTasklistApps(['"Claude.exe","101","210,400 K","Claude_1.1.3189.0_x64__pzs8sxrjxfjjc"', '"claude.exe","301","20,000 K","Other_1.0_x64__abc"', '"Photos.exe","9","1 K","Microsoft.Windows.Photos_1"', ''].join('\r\n'))
    expect(apps.map((p) => p.pid)).toEqual([101, 301])
    expect(desktopPids([...procs, ...apps])).toEqual([101, 102, 105])
    expect(desktopPids(apps)).toEqual([101])
    expect(desktopPids(procs)).toEqual([101, 102, 105])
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

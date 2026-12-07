// Connect Claude Desktop in one click (spec M3). Claude Desktop's folders are made-up ones in a test folder
// (SCISTAGE_CLAUDE_HOME), its running processes a file the test rewrites (SCISTAGE_CLAUDE_PROCS), and Claude Desktop
// itself is played by a real MCP client that starts the bridge exactly as SciStage wrote it into the settings file,
// and calls itself "claude-ai" the way Claude Desktop does.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { checker, launchApp, outputDir, root } from './helpers.mjs'
const createRequireElectron = () => createRequire(import.meta.url)('electron')

const t = checker('desktopConnect')
const until = async (fn, ms = 8000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const home = mkdtempSync(join(tmpdir(), 'scistage-claude-'))
const procs = join(home, 'processes.txt')
const msixDir = join(home, 'Local', 'Packages', 'Claude_pzs8sxrjxfjjc')
const config = join(msixDir, 'LocalCache', 'Roaming', 'Claude', 'claude_desktop_config.json')
const classic = join(home, 'Roaming', 'Claude', 'claude_desktop_config.json')
mkdirSync(join(config, '..'), { recursive: true })
const theirs = '{\n    "globalShortcut": "Ctrl+Space",\n    "mcpServers": {\n        "files": {\n            "command": "npx",\n            "args": ["fs"]\n        }\n    }\n}\n'
writeFileSync(config, theirs)
const STORE = 'C:\\Program Files\\WindowsApps\\Claude_1.0.2339.0_x64__pzs8sxrjxfjjc\\app\\claude.exe'
// Claude Desktop is running from before; the Claude Code command line tool is running too (also claude.exe).
writeFileSync(procs, `500|${STORE}\n501|C:\\Users\\t\\.local\\bin\\claude.exe\n`)
const userData = mkdtempSync(join(tmpdir(), 'scistage-userdata-'))
const mcpDir = join(userData, 'mcp')
const env = { SCISTAGE_CLAUDE_HOME: home, SCISTAGE_CLAUDE_PROCS: procs, SCISTAGE_DESKTOP_WAIT_MS: '15000' }

const s = await launchApp(env, { userData })
const { win } = s
const card = win.locator('.ai-desktop')
const phase = () => card.getAttribute('data-phase')
/** A sharp picture of the dialog (device scale 2), for the design review. */
async function dialogShot(w, name) {
  const cdp = await w.context().newCDPSession(w)
  const { width, height } = await w.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false })
  await w.waitForTimeout(300)
  const b = await w.locator('.ui-dialog').boundingBox()
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: b.x - 8, y: b.y - 8, width: b.width + 16, height: b.height + 16, scale: 1 } })
  writeFileSync(join(outputDir, name), Buffer.from(data, 'base64'))
  await cdp.send('Emulation.clearDeviceMetricsOverride')
}
const shot = (name) => dialogShot(win, name)
await s.app.evaluate(({ shell }) => {
  globalThis.__shown = []
  shell.showItemInFolder = (p) => globalThis.__shown.push(['folder', p])
  shell.openExternal = async (u) => void globalThis.__shown.push(['web', u])
  shell.openPath = async (p) => (globalThis.__shown.push(['open', p]), '')
})
const shown = () => s.app.evaluate(() => globalThis.__shown)

await s.menu('aiConnect')
await win.waitForSelector('.ai-connect')
await win.locator('.ai-connect .ui-toggle').click()
t.ok('frame 1: Claude Desktop found, one button', await until(async () => (await phase()) === 'ready'))
t.equal('frame 1: says found', await card.locator('.ai-status').innerText(), 'Found on this PC')
t.equal('frame 1: Claude Code and the folders are folded rows', await win.locator('.ai-row-head[aria-expanded="false"]').count(), 2)
await shot('m3-1-ready.png')

// ---------- Connect: SciStage's entry goes into Claude Desktop's settings, and only it
await card.getByRole('button', { name: 'Connect Claude Desktop' }).click()
t.ok('frame 2: waiting', await until(async () => (await phase()) === 'waiting'))
const written = JSON.parse(readFileSync(config, 'utf8'))
t.equal('their settings are kept', [written.globalShortcut, written.mcpServers.files], ['Ctrl+Space', { command: 'npx', args: ['fs'] }])
const entry = written.mcpServers.scistage
t.ok('our entry: SciStage acting as Node, running the bridge', entry && /scistage-mcp\.js$/.test(entry.args[0]) && entry.env.ELECTRON_RUN_AS_NODE === '1' && entry.env.SCISTAGE_MCP_ROUTE === 'claude-desktop-config', JSON.stringify(entry))
t.match("the file's own indentation is kept", readFileSync(config, 'utf8'), /^\{\n {4}"globalShortcut"/)
t.equal('a copy of the old settings was kept', readFileSync(config + '.scistage-backup', 'utf8'), theirs)
t.equal('only the file Claude Desktop reads was written (no classic one made)', existsSync(classic), false)
t.ok('frame 2: Claude Desktop is still running from before: the yellow note', await until(() => card.locator('.ai-warn').isVisible()))
t.ok('frame 2: the extension can be dragged in from the start', await card.locator('.ai-alt .ai-chip-file[draggable="true"]').isVisible())
t.ok("frame 2: step 1 says what happened, not that it's done", /wrote its entry/.test(await card.locator('.ai-steps li.done').innerText()))
await shot('m3-2-waiting.png')
t.equal('the .mcpb is never opened', (await shown()).filter((x) => x[0] === 'open'), [])

// Claude Desktop quits and opens again: the note goes, and then it connects.
writeFileSync(procs, `501|C:\\Users\\t\\.local\\bin\\claude.exe\n`)
t.ok('after quitting: the note goes', await until(async () => (await card.locator('.ai-warn').count()) === 0, 8000))
writeFileSync(procs, `600|${STORE}\n`)
const desktop = await startDesktop(entry)
t.ok('frame 3: connected, once the bridge from the settings connects as Claude Desktop', await until(async () => (await phase()) === 'connected'))
t.equal('frame 3: says connected', await card.locator('.ai-status').innerText(), 'Connected')
t.equal('frame 3: a question to try', await card.locator('.ai-try').innerText(), 'What is on slide 1 of my open SciStage presentation?')
await shot('m3-3-connected.png')
t.equal('the bridge connected without any tool call', (await desktop.listTools()).tools.length > 0, true)

// ---------- Remove: only our entry goes, the backup stays, and the card starts over
await card.getByRole('button', { name: 'Remove from Claude Desktop' }).click()
t.ok('remove: back to frame 1', await until(async () => (await phase()) === 'ready'))
const after = JSON.parse(readFileSync(config, 'utf8'))
t.equal('remove: only our entry is gone', [after.globalShortcut, Object.keys(after.mcpServers)], ['Ctrl+Space', ['files']])
t.ok('remove: the backup stays', existsSync(config + '.scistage-backup'))
await desktop.close()

// ---------- It doesn't connect: after Claude Desktop starts again and the wait runs out, the extension instead
await card.getByRole('button', { name: 'Connect Claude Desktop' }).click()
t.ok('connect again: waiting', await until(async () => (await phase()) === 'waiting'))
t.equal('connect again: the backup is still the first one', readFileSync(config + '.scistage-backup', 'utf8'), theirs)
// The running check sees no Claude Desktop at all (as on Tony's PC, Dec 7): the wait still ends, from the click.
writeFileSync(procs, '')
const clicked = Date.now()
t.ok('frame 4: offered the extension after the wait, even when Claude Desktop is never seen', await until(async () => (await phase()) === 'fallback', 30000))
t.ok('frame 4: about the wait after the click, not sooner', Date.now() - clicked > 12000, String(Date.now() - clicked))
t.equal('frame 4: says not connected yet', await card.locator('.ai-status').innerText(), 'Not connected yet')
t.ok('frame 4: a chip to drag', await card.locator('.ai-chip-file[draggable="true"]').isVisible())
await shot('m3-4-fallback.png')
await card.getByRole('button', { name: 'Show the file' }).click()
t.ok('Show the file: the extension file, shown in its folder', await until(async () => (await shown()).some((x) => x[0] === 'folder' && /scistage\.mcpb$/.test(x[1]))), JSON.stringify(await shown()))
await card.getByRole('button', { name: /What went wrong/ }).click()
await card.getByRole('button', { name: 'Undo: remove SciStage from Claude Desktop' }).count()
await card.getByRole('button', { name: 'Check again' }).click()
t.ok('Check again: waits again', await until(async () => (await phase()) === 'waiting'))
await card.getByRole('button', { name: 'Undo: remove SciStage from Claude Desktop' }).click()
t.ok('Undo: back to frame 1, our entry gone', await until(async () => (await phase()) === 'ready' && !('scistage' in JSON.parse(readFileSync(config, 'utf8')).mcpServers)))

// ---------- A settings file SciStage won't touch
writeFileSync(config, '{ "mcpServers": { "files": ')
await card.getByRole('button', { name: 'Connect Claude Desktop' }).click()
t.ok('invalid settings: straight to the extension', await until(async () => (await phase()) === 'fallback'))
t.equal('invalid settings: says so', await card.locator('.ai-warn-text').innerText(), "Claude Desktop's settings file has an error SciStage won't touch.")
t.equal('invalid settings: the file is left alone', readFileSync(config, 'utf8'), '{ "mcpServers": { "files": ')
await win.getByRole('button', { name: 'Done' }).click()
t.equal('no errors in the app', s.errors, [])
const log = readFileSync(join(userData, 'logs', 'main.log'), 'utf8')
t.match('the log says where SciStage wrote', log, /Claude Desktop: added SciStage to .*claude_desktop_config\.json/)
t.match('the log says what it found', log, /Claude Desktop check: msix install/)
t.match('the log lists every settings file it considered', log, /Claude Desktop settings file .*claude_desktop_config\.json: exists/)
t.match('the log says which folder Claude Desktop uses', log, /Claude Desktop uses .*LocalCache.Roaming.Claude: its files changed last/)
t.match('the log has the running check', log, /Claude Desktop running check: running \(500\); test list/)
t.match('the log names the connection', log, /AI connection: scistage-mcp .* for claude-ai \(claude-desktop-config\)/)
await s.close()

// ---------- Tony's PC (Dec 7): the AnthropicPBC Store package, its Claude-Data folder, and an old %APPDATA% file
{
  const tony = mkdtempSync(join(tmpdir(), 'scistage-claude-pbc-'))
  const family = 'AnthropicPBC.Claude_fnn82j28hfe8t'
  const dataDir = join(tony, 'Local', 'Claude-Data', family.toLowerCase())
  mkdirSync(join(tony, 'Local', 'Packages', family, 'AC'), { recursive: true })
  mkdirSync(dataDir, { recursive: true })
  writeFileSync(join(dataDir, 'Local State'), '{}')
  mkdirSync(join(tony, 'Roaming', 'Claude'), { recursive: true })
  const oldFile = join(tony, 'Roaming', 'Claude', 'claude_desktop_config.json')
  writeFileSync(oldFile, '{}')
  const tonyProcs = join(tony, 'processes.txt')
  const exe = 'C:\\Program Files\\WindowsApps\\AnthropicPBC.Claude_2.37337.1.0_x64__fnn82j28hfe8t\\app\\Claude.exe'
  writeFileSync(tonyProcs, `800|${exe}|"${exe}" --user-data-dir=${dataDir}\n`)
  const tu = mkdtempSync(join(tmpdir(), 'scistage-userdata-'))
  const k = await launchApp({ ...env, SCISTAGE_CLAUDE_HOME: tony, SCISTAGE_CLAUDE_PROCS: tonyProcs }, { userData: tu })
  await k.menu('aiConnect')
  await k.win.waitForSelector('.ai-connect')
  await k.win.locator('.ai-connect .ui-toggle').click()
  await k.win.waitForSelector('.ai-desktop[data-phase="ready"]')
  await k.win.getByRole('button', { name: 'Connect Claude Desktop' }).click()
  const newFile = join(dataDir, 'claude_desktop_config.json')
  t.ok("Tony's layout: written where his Claude Desktop reads (Claude-Data), made new", await until(() => existsSync(newFile) && 'scistage' in JSON.parse(readFileSync(newFile, 'utf8')).mcpServers))
  t.ok("Tony's layout: the old %APPDATA% file gets it too", await until(() => 'scistage' in (JSON.parse(readFileSync(oldFile, 'utf8')).mcpServers ?? {})), readFileSync(oldFile, 'utf8'))
  t.ok("Tony's layout: the running Store build is seen (the yellow note)", await until(() => k.win.locator('.ai-desktop .ai-warn').isVisible()))
  // Claude Desktop restarts and its bridge says another name: the route alone says it came from the settings.
  writeFileSync(tonyProcs, `801|${exe}|"${exe}" --user-data-dir=${dataDir}\n`)
  const kEntry = JSON.parse(readFileSync(newFile, 'utf8')).mcpServers.scistage
  const kd = await startDesktop(kEntry, join(tu, 'mcp'), 'Claude Desktop 2')
  t.ok("Tony's layout: connected", await until(async () => (await k.win.locator('.ai-desktop').getAttribute('data-phase')) === 'connected'))
  await kd.close()
  const klog = readFileSync(join(tu, 'logs', 'main.log'), 'utf8')
  t.match("Tony's layout: the log names the folder from the running Claude Desktop", klog, /Claude Desktop uses .*claude-data.anthropicpbc\.claude_fnn82j28hfe8t: named by the running Claude Desktop/i)
  // Remove: our entry goes from both; the file SciStage made (nothing else in it) goes too, the old file stays.
  await k.win.getByRole('button', { name: 'Remove from Claude Desktop' }).click()
  t.ok("Tony's layout: Remove deletes the file SciStage made", await until(() => !existsSync(newFile)))
  t.ok("Tony's layout: Remove leaves the old file, without our entry", await until(() => JSON.stringify(JSON.parse(readFileSync(oldFile, 'utf8'))) === '{"mcpServers":{}}'), readFileSync(oldFile, 'utf8'))
  t.equal('no errors in the app', k.errors, [])
  await k.close()
}

// ---------- The extension is installed (Tony, after dragging it in): never a settings entry too
{
  const ext = mkdtempSync(join(tmpdir(), 'scistage-claude-ext-'))
  const claudeDir = join(ext, 'Roaming', 'Claude')
  mkdirSync(join(claudeDir, 'Claude Extensions', 'local.mcpb.tongshu-wu.scistage'), { recursive: true })
  const settingsFile = join(claudeDir, 'claude_desktop_config.json')
  // An entry from an earlier Connect is still there.
  writeFileSync(settingsFile, JSON.stringify({ mcpServers: { scistage: { command: 'old.exe', args: [] } } }))
  const eu = mkdtempSync(join(tmpdir(), 'scistage-userdata-'))
  const x = await launchApp({ ...env, SCISTAGE_CLAUDE_HOME: ext, SCISTAGE_CLAUDE_PROCS: join(ext, 'none.txt') }, { userData: eu })
  await x.menu('aiConnect')
  await x.win.waitForSelector('.ai-connect')
  await x.win.locator('.ai-connect .ui-toggle').click()
  const xcard = x.win.locator('.ai-desktop')
  t.ok('extension installed: the card says so', await until(async () => (await xcard.getAttribute('data-phase')) === 'extension'))
  t.equal('extension installed: no Connect button (it would add every tool twice)', await xcard.getByRole('button', { name: 'Connect Claude Desktop' }).count(), 0)
  t.match('extension installed: says where to remove it', await xcard.innerText(), /Extensions, then SciStage.s ⋯ menu › Uninstall/)
  await dialogShot(x.win, 'm3-6-extension.png')
  // Claude Desktop starts the extension's bridge.
  const xd = await startDesktop({ command: createRequireElectron(), args: [join(root, 'resources', 'mcp', 'scistage-mcp.js')], env: { ELECTRON_RUN_AS_NODE: '1', SCISTAGE_MCP_ROUTE: 'claude-desktop-extension' } }, join(eu, 'mcp'))
  t.ok('extension: connected', await until(async () => (await xcard.getAttribute('data-phase')) === 'connected'))
  t.equal('extension: no Remove button that would claim to remove it', await xcard.getByRole('button', { name: 'Remove from Claude Desktop' }).count(), 0)
  t.ok("extension: SciStage's old settings entry is taken out (two would show every tool twice)", await until(() => !existsSync(settingsFile) || !('scistage' in JSON.parse(readFileSync(settingsFile, 'utf8')).mcpServers)))
  t.equal("extension with this version's bridge: no note about an older extension", await xcard.locator('.ai-old-extension').count(), 0)
  await xd.close()
  // An extension installed from an older SciStage: its bridge greets the way v0.23.x bridges do (no "relay"), so it
  // keeps its own tool list. The card says so once, with the extension to drag in again (N2, thin bridge).
  const info = JSON.parse(readFileSync(join(eu, 'mcp', 'connection.json'), 'utf8'))
  const old = connect(info.pipe)
  await new Promise((r) => old.once('connect', r))
  old.write(JSON.stringify({ hello: 1, token: info.token, client: 'scistage-mcp 0.23.22', mcpClient: 'claude-ai' }) + '\n')
  t.ok('older extension: the card asks to drag the extension in again', await until(async () => /from an older version\. Drag this in again to update it\./.test(await xcard.innerText())))
  t.equal('older extension: with the extension chip under it', await xcard.locator('.ai-old-extension + .ai-chip-file').count(), 1)
  await dialogShot(x.win, 'n2-old-extension.png')
  old.destroy()
  t.equal('no errors in the app', x.errors, [])
  await x.close()
}

// ---------- Frame 5: no Claude Desktop on this PC
{
  const empty = mkdtempSync(join(tmpdir(), 'scistage-claude-none-'))
  const n = await launchApp({ ...env, SCISTAGE_CLAUDE_HOME: empty }, { userData })
  await n.app.evaluate(({ shell }) => {
    globalThis.__shown = []
    shell.openExternal = async (u) => void globalThis.__shown.push(['web', u])
  })
  await n.menu('aiConnect')
  await n.win.waitForSelector('.ai-desktop[data-phase="none"]')
  t.equal('frame 5: says not found', await n.win.locator('.ai-desktop .ai-status').innerText(), 'Not found on this PC')
  await dialogShot(n.win, 'm3-5-not-found.png')
  await n.win.getByRole('button', { name: 'Get Claude Desktop' }).click()
  t.ok('Get Claude Desktop: opens the download page', await until(async () => (await n.app.evaluate(() => globalThis.__shown)).some((x) => x[1] === 'https://claude.ai/download')))
  await n.win.getByRole('button', { name: 'I have it, connect anyway' }).click()
  t.ok('connect anyway: writes where either build reads', await until(() => existsSync(join(empty, 'Local', 'Packages', 'Claude_pzs8sxrjxfjjc', 'LocalCache', 'Roaming', 'Claude', 'claude_desktop_config.json')) && existsSync(join(empty, 'Roaming', 'Claude', 'claude_desktop_config.json'))))
  t.ok('connect anyway: then waits', await until(async () => (await n.win.locator('.ai-desktop').getAttribute('data-phase')) === 'waiting'))
  t.equal('no errors in the app', n.errors, [])
  await n.close()
}
t.finish()

/** Claude Desktop starting SciStage's bridge from its settings entry. */
async function startDesktop(e, dir = mcpDir, name = 'claude-ai') {
  const transport = new StdioClientTransport({ command: e.command, args: e.args, env: { ...process.env, ...e.env, SCISTAGE_MCP_DIR: dir }, stderr: 'inherit' })
  const client = new Client({ name, version: '0.14.0' })
  await client.connect(transport)
  return client
}

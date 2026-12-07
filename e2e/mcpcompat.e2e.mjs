// Mixed versions of the AI connection (N2). Claude Desktop runs its own copy of the bridge, unpacked from the
// extension when it was installed, and a SciStage update does not replace it. So an old bridge meets a new app,
// and (after a downgrade) a new bridge meets an old app. Opt-in, because it needs a second build:
//   old bridge + this app:  SCISTAGE_COMPAT=old-bridge SCISTAGE_BRIDGE=<old scistage-mcp.js> node e2e/mcpcompat.e2e.mjs
//   this bridge + old app:  copy this file into an old checkout's e2e/ (built), then
//                           SCISTAGE_COMPAT=old-app SCISTAGE_BRIDGE=<new scistage-mcp.js> node e2e/mcpcompat.e2e.mjs
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, fixture, launchApp } from './helpers.mjs'

const mode = process.env.SCISTAGE_COMPAT
const bridge = process.env.SCISTAGE_BRIDGE
if (!['old-bridge', 'old-app'].includes(mode ?? '') || !bridge || !existsSync(bridge)) {
  console.log('mcpcompat: skipped (set SCISTAGE_COMPAT=old-bridge|old-app and SCISTAGE_BRIDGE)')
  process.exit(0)
}
const t = checker(`mcpcompat-${mode}`)
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-userdata-'))
const mcpDir = join(userData, 'mcp')
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const textOf = (r) => r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n')
const SECTION = '## Presentations imported from HTML'
const NATIVE = ['get_guide', 'get_deck', 'get_slide', 'get_selection', 'screenshot_slide', 'check_slide', 'list_commands', 'run_commands', 'create_presentation', 'add_image', 'add_video', 'replace_media', 'list_media', 'select']
const ALL = [...NATIVE.slice(0, 3), 'get_styles', ...NATIVE.slice(3)]

const s = await launchApp({}, { library, userData })
const { win } = s
await s.menu('aiConnect')
await win.waitForSelector('.ai-connect')
await win.locator('.ai-connect .ui-toggle').click()
t.ok('on: the connection file appears', await until(() => existsSync(join(mcpDir, 'connection.json'))))
await win.keyboard.press('Escape')

const client = new Client({ name: 'scistage-compat', version: '1.0.0' })
let changed = 0
client.setNotificationHandler(ToolListChangedNotificationSchema, () => { changed++ })
await client.connect(new StdioClientTransport({ command: createRequire(import.meta.url)('electron'), args: [bridge], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SCISTAGE_MCP_DIR: mcpDir }, stderr: 'inherit' }))
const call = (name, args = {}) => client.callTool({ name, arguments: args })
const file = join(library, 'Example presentation', 'Example presentation.scistage')
const read = () => JSON.parse(readFileSync(file, 'utf8'))

// ---------- a deck made in SciStage
let r = await call('get_deck')
t.ok('native: get_deck works', !r.isError, textOf(r).slice(0, 200))
const slideId = JSON.parse(textOf(r)).slides[0].id
let at = Date.now()
const toolsNative = (await client.listTools()).tools.map((x) => x.name)
const listMs = Date.now() - at
// The old bridge has its own fixed list; the new bridge asks the app, and an old app doesn't know the question.
t.equal('native: the tools listed', toolsNative, mode === 'old-bridge' ? ALL : NATIVE)
t.ok(`native: the list comes quickly (${listMs} ms)`, listMs < 1500)
const guide = textOf(await call('get_guide'))
t.ok(mode === 'old-bridge' ? 'native: the guide (from the app) leaves out imported decks' : 'native: the old app sends its whole guide', mode === 'old-bridge' ? !guide.includes(SECTION) : guide.includes(SECTION))
const cmds = JSON.parse(textOf(await call('list_commands'))).map((c) => c.id)
t.ok(mode === 'old-bridge' ? 'native: list_commands (from the app) has no html.* or css.*' : 'native: the old app lists html.* too', mode === 'old-bridge' ? !cmds.some((c) => /^(html|css)\./.test(c)) : cmds.includes('html.setStyle'))
r = await call('run_commands', { label: 'Compat box', commands: [{ id: 'objects.add', params: { slideId, objects: [{ type: 'text', name: 'Compat', layout: { x: 100, y: 300, w: 400, h: 120 }, props: { content: [{ runs: [{ text: 'Compat' }] }], fontSize: 40 } }] } }] })
t.ok('native: run_commands changes the deck', !r.isError && (await until(() => JSON.stringify(read()).includes('"Compat"'))), textOf(r).slice(0, 300))
r = await call('get_styles', { selector: '.card' })
t.ok('native: get_styles (still callable) says plainly there is no stylesheet', r.isError === true || /no (style ?sheet|stylesheet)|not imported/i.test(textOf(r)), textOf(r).slice(0, 200))
console.log('  native get_styles answer:', textOf(r).slice(0, 160))
r = await call('run_commands', { label: 'Style on native', commands: [{ id: 'html.setStyle', params: { slideId, ids: [read().slides[0].components[0].id], set: { color: 'red' } } }] })
t.ok('native: html.setStyle on a native object is refused with a reason', r.isError === true, textOf(r).slice(0, 200))
console.log('  native html.setStyle answer:', textOf(r).slice(0, 160))

// ---------- an imported HTML deck
const htmlDir = join(library, 'HTML deck')
mkdirSync(join(htmlDir, 'assets'), { recursive: true })
const htmlFile = join(htmlDir, 'HTML deck.scistage')
copyFileSync(fixture('html-deck.scistage'), htmlFile)
await s.stubOpen([htmlFile])
await s.menu('open')
t.ok('the imported deck is open', await until(async () => (await win.locator('main.canvas .html-host').count()) > 0, 15000))
r = await call('get_deck')
t.ok('imported: the bridge still answers after the app switched decks', !r.isError, textOf(r).slice(0, 200))
await new Promise((res) => setTimeout(res, 500))
t.ok(mode === 'old-bridge' ? 'imported: the old bridge does not tell the AI app (it has nothing to tell)' : 'imported: the old app sends no tools-changed, so the AI app is not told', changed === 0)
const toolsHtml = (await client.listTools()).tools.map((x) => x.name)
t.equal('imported: the tools listed', toolsHtml, mode === 'old-bridge' ? ALL : NATIVE)
t.ok('imported: the guide has the imported-deck section', textOf(await call('get_guide')).includes(SECTION))
t.ok('imported: list_commands has html.* and css.*', JSON.parse(textOf(await call('list_commands'))).some((c) => c.id === 'css.setRule'))
r = await call('run_commands', { label: 'Red kicker', commands: [{ id: 'html.setStyle', params: { slideId: 'slide-1', ids: ['kicker-1'], set: { color: 'red' } } }] })
t.ok('imported: html.setStyle works', !r.isError && (await until(() => /"color":\s*"red"/.test(readFileSync(htmlFile, 'utf8')))), textOf(r).slice(0, 200))
r = await call('get_styles', { selector: '.card' })
t.ok(mode === 'old-bridge' ? 'imported: get_styles works' : 'imported: get_styles works though not listed', !r.isError && /card/.test(textOf(r)), textOf(r).slice(0, 200))
await client.close()

// ---------- Claude Desktop through its extension (no route): an old copy is pointed out in the Connect dialog
if (mode === 'old-bridge') {
  const asDesktop = async (path) => {
    const d = new Client({ name: 'claude-ai', version: '1.0.0' })
    await d.connect(new StdioClientTransport({ command: createRequire(import.meta.url)('electron'), args: [path], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SCISTAGE_MCP_DIR: mcpDir }, stderr: 'inherit' }))
    await d.callTool({ name: 'get_deck', arguments: {} })
    return d
  }
  const info = () => win.evaluate(() => window.scistage.mcpInfo())
  const d1 = await asDesktop(bridge)
  t.ok('old extension bridge: the app marks Claude Desktop\'s extension as old', await until(async () => { const i = await info(); return i.desktop === 'extension' && i.desktopOld === true }))
  await d1.close()
  const d2 = await asDesktop(join(process.cwd(), 'resources', 'mcp', 'scistage-mcp.js'))
  t.ok('extension installed again (this bridge): no longer old', await until(async () => (await info()).desktopOld === false))
  await d2.close()
}
t.equal('no errors in the page', s.errors, [])
await s.close()
t.finish()

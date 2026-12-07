// Claude keeps working while SciStage is minimised or hidden (Tony, Dec 7). The MCP tools reach the page through
// IPC; a hidden page has its timers slowed and no animation frames, so nothing on that path may wait for either.
// What this proves: minimising or hiding the window breaks no call and adds no wait. What it cannot prove under
// Xvfb: the page stays "visible" there (no window manager), so Chromium's throttling of a hidden page is not reached;
// that, and Windows' occlusion of a covered window, need a real Windows run.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp, root } from './helpers.mjs'

const t = checker('mcpHidden')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-userdata-'))
mkdirSync(userData, { recursive: true })
// AI access on from the start, as for someone who turned it on before.
writeFileSync(join(userData, 'settings.json'), JSON.stringify({ aiAccess: true }))
const textOf = (r) => r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n')

const s = await launchApp({}, { library, userData })
const { win, app } = s
const transport = new StdioClientTransport({ command: createRequire(import.meta.url)('electron'), args: [join(root, 'resources', 'mcp', 'scistage-mcp.js')], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SCISTAGE_MCP_DIR: join(userData, 'mcp') }, stderr: 'inherit' })
const client = new Client({ name: 'scistage-e2e', version: '1.0.0' })
await client.connect(transport)
const call = (name, args = {}) => client.callTool({ name, arguments: args })

const box = (x, i) => ({ type: 'text', layout: { x, y: 300 + (i % 5) * 20, w: 200, h: 80 }, props: { content: [{ runs: [{ text: `Box ${i}` }] }], fontSize: 24 } })
/** The four calls Tony's Claude makes most, timed. */
async function round(label) {
  const t0 = Date.now()
  const deck = JSON.parse(textOf(await call('get_deck')))
  const slideId = deck.slides[1].id
  const slide = await call('get_slide', { slideId })
  const commands = Array.from({ length: 20 }, (_, i) => ({ id: 'objects.add', params: { slideId, objects: [box(50 + i * 80, i)] } }))
  const run = await call('run_commands', { label: `${label}: 20 boxes`, commands })
  const shot = await call('screenshot_slide', { slideId })
  const ms = Date.now() - t0
  return { ok: !slide.isError && !run.isError && !shot.isError && shot.content.some((c) => c.type === 'image'), ms, errors: [slide, run, shot].filter((r) => r.isError).map(textOf) }
}

await win.waitForSelector('.canvas-stage')
const shown = await round('shown')
t.ok('shown: all four calls answer', shown.ok, JSON.stringify(shown.errors))
console.log(`  shown: ${shown.ms} ms`)

for (const how of ['minimize', 'hide']) {
  await app.evaluate(({ BrowserWindow }, h) => BrowserWindow.getAllWindows()[0][h](), how)
  await new Promise((r) => setTimeout(r, 1500))
  const state = await win.evaluate(() => document.visibilityState)
  const r = await round(how)
  console.log(`  ${how}: ${r.ms} ms, page ${state}`)
  t.ok(`${how}: all four calls answer`, r.ok, JSON.stringify(r.errors))
  // About as fast as shown: within 2 s more (a slowed timer on the path would add a second per wait).
  t.ok(`${how}: about as fast as when shown`, r.ms < shown.ms + 2000, `${r.ms} ms against ${shown.ms} ms shown`)
  // Under Xvfb (no window manager) the page stays "visible" even when hidden, so this run does not reach Chromium's
  // throttled state; the log line says which state it was in. On Windows it would be "hidden".
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]
    w.restore()
    w.show()
  })
  await new Promise((r) => setTimeout(r, 800))
}
t.equal('no errors in the app', s.errors, [])
await client.close()
await s.close()
t.finish()

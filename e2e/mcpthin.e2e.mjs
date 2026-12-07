// The bridge relays (N2, thin bridge): its tool list and instructions come from the running app, so a copy that
// Claude Desktop installed from an older extension still offers what the app has now. Here a stand-in app on the
// pipe offers a tool the bridge has never heard of; the real built bridge must list it, call it and pass on the
// app's instructions, without any change to the bridge. Needs only `npm run build` (no app window).
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, root } from './helpers.mjs'

const t = checker('mcpthin')
const bridge = join(root, 'resources', 'mcp', 'scistage-mcp.js')
t.ok('the bridge was built', existsSync(bridge))
const dir = mkdtempSync(join(tmpdir(), 'scistage-thin-'))
const pipe = process.platform === 'win32' ? `\\\\.\\pipe\\scistage-thin-${process.pid}` : join(dir, 's.sock')
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const textOf = (r) => r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n')

/** A stand-in SciStage: speaks the pipe protocol and offers one tool no bridge was built with. */
const NEW_TOOL = { name: 'brand_new_tool', title: 'A tool added in the app', description: 'Only the app knows this one.', inputSchema: { type: 'object', properties: { n: { type: 'number' } } } }
const hellos = []
const calls = []
const open = new Set()
let server = null
const startApp = () => new Promise((resolve) => {
  server = createServer((s) => {
    s.setEncoding('utf8')
    open.add(s)
    s.on('close', () => open.delete(s))
    let buf = ''
    let greeted = false
    s.on('data', (chunk) => {
      buf += chunk
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        const msg = JSON.parse(buf.slice(0, i))
        buf = buf.slice(i + 1)
        if (!greeted) { greeted = true; hellos.push(msg); s.write(JSON.stringify({ ok: true, protocol: 1, app: '9.9.9' }) + '\n'); continue }
        calls.push(msg.tool)
        const answer =
          msg.tool === '__tools' ? { content: [{ type: 'text', text: JSON.stringify({ tools: [{ name: 'get_guide', inputSchema: { type: 'object', properties: {} } }, NEW_TOOL], instructions: 'Instructions sent by the app.' }) }] }
          : msg.tool === 'brand_new_tool' ? { content: [{ type: 'text', text: `the app ran it with n=${msg.args.n}` }] }
          : { isError: true, content: [{ type: 'text', text: `SciStage has no tool called "${msg.tool}".` }] }
        s.write(JSON.stringify({ id: msg.id, ...answer }) + '\n')
      }
    })
    s.on('error', () => undefined)
  })
  if (process.platform !== 'win32') rmSync(pipe, { force: true })
  server.listen(pipe, () => {
    writeFileSync(join(dir, 'connection.json'), JSON.stringify({ pipe, token: 'tok', pid: process.pid, protocol: 1 }))
    resolve()
  })
})
async function newClient() {
  const client = new Client({ name: 'claude-ai', version: '1.0.0' })
  const changed = { n: 0 }
  client.setNotificationHandler(ToolListChangedNotificationSchema, () => { changed.n++ })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [bridge], env: { ...process.env, SCISTAGE_MCP_DIR: dir }, stderr: 'inherit' }))
  return { client, changed }
}

// ---------- SciStage not running: the copy built into the bridge
const a = await newClient()
const builtIn = (await a.client.listTools()).tools.map((x) => x.name)
t.ok('no app: the built-in list (a deck made in SciStage)', builtIn.includes('get_guide') && builtIn.includes('run_commands') && !builtIn.includes('get_styles') && !builtIn.includes('brand_new_tool'), builtIn.join(' '))
t.ok('no app: the built-in instructions', /Call get_guide first/.test(a.client.getInstructions() ?? ''))
let r = await a.client.callTool({ name: 'get_deck', arguments: {} })
t.ok('no app: a call says SciStage is not reachable', r.isError && /not reachable/.test(textOf(r)), textOf(r))

// ---------- SciStage starts later: the bridge finds it and tells the AI app to ask again
await startApp()
t.ok('app started: the bridge connects by itself and the AI app is told the list changed', await until(() => a.changed.n > 0, 15000))
const later = (await a.client.listTools()).tools.map((x) => x.name)
t.equal('app started: the list is now the app\'s, with a tool the bridge was never built with', later, ['get_guide', 'brand_new_tool'])
await a.client.close()

// ---------- SciStage running when the AI app starts
const b = await newClient()
t.equal("the instructions are the app's", b.client.getInstructions(), 'Instructions sent by the app.')
const tools = (await b.client.listTools()).tools
t.equal('the list is the app\'s', tools.map((x) => x.name), ['get_guide', 'brand_new_tool'])
t.equal('with the schema the app gave', tools[1].inputSchema, NEW_TOOL.inputSchema)
r = await b.client.callTool({ name: 'brand_new_tool', arguments: { n: 7 } })
t.ok('the new tool is called through the bridge', !r.isError && textOf(r) === 'the app ran it with n=7', textOf(r))
r = await b.client.callTool({ name: 'no_such_tool', arguments: {} })
t.ok('any name goes to the app, which answers for its own tools', r.isError && /no tool called "no_such_tool"/.test(textOf(r)) && calls.includes('no_such_tool'))
const hello = hellos.at(-1)
t.ok('the greeting says the bridge relays, names its version and the AI app', hello.relay === 1 && /^scistage-mcp \d+\.\d+\.\d+/.test(hello.client) && hello.mcpClient === 'claude-ai', JSON.stringify({ ...hello, token: undefined }))
await b.client.close()

// ---------- SciStage closes: the last list it gave stays (not the bridge's own copy)
const c = await newClient()
await c.client.listTools()
server.close()
for (const s of open) s.destroy()
await new Promise((res) => setTimeout(res, 300))
const after = (await c.client.listTools()).tools.map((x) => x.name)
t.equal('app gone: the last list the app gave', after, ['get_guide', 'brand_new_tool'])
await c.client.close()
rmSync(dir, { recursive: true, force: true })
t.finish()

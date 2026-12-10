// Spec A4a/A4b: Claude uses animation modules through the real bridge, with the module library on (the default). get_blocks gives
// every module with one example run_commands entry; each example, with its placeholders filled in, works as given.
// (With SCISTAGE_MODULES=0, mcp.e2e checks that none of this is offered.)
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp, outputDir, root } from './helpers.mjs'

const t = checker('mcpmodules')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-userdata-'))
writeFileSync(join(userData, 'settings.json'), JSON.stringify({ aiAccess: true }))
const textOf = (r) => r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n')
const json = (r) => JSON.parse(r.content[0].text)
const file = join(library, 'Example presentation', 'Example presentation.scistage')
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}

// Defaults: the module library is on (SCISTAGE_MODULES=0 turns it off; mcp.e2e checks that).
const s = await launchApp({}, { library, userData })
const { win } = s
await win.waitForSelector('.canvas-stage')
const transport = new StdioClientTransport({ command: createRequire(import.meta.url)('electron'), args: [join(root, 'resources', 'mcp', 'scistage-mcp.js')], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SCISTAGE_MCP_DIR: join(userData, 'mcp') }, stderr: 'inherit' })
const client = new Client({ name: 'scistage-e2e', version: '1.0.0' })
await client.connect(transport)
const call = (name, args = {}) => client.callTool({ name, arguments: args })

let r = await call('get_deck')
t.ok('connected', !r.isError, textOf(r))
t.ok('get_blocks is offered', (await client.listTools()).tools.some((x) => x.name === 'get_blocks'))
const guide = textOf(await call('get_guide'))
t.ok('the guide has its modules section', guide.includes('## Animation modules'))
const known = json(await call('list_commands')).map((c) => c.id)
t.equal('list_commands has the module commands', known.filter((id) => id.startsWith('modules.')), ['modules.apply', 'modules.setKnobs', 'modules.setSlots', 'modules.separatePart', 'modules.fromItems', 'modules.remove', 'modules.move', 'modules.unlink', 'modules.define', 'modules.updateDef', 'modules.deleteDef', 'modules.copyDef'])
const named = [...new Set([...guide.matchAll(/`(modules\.[A-Za-z]+)/g)].map((m) => m[1]))]
t.equal('every module command the guide names exists', named.filter((n) => !known.includes(n)), [])

// A slide of four shapes to work on.
const shape = (x) => ({ type: 'shape', layout: { x, y: 400, w: 300, h: 300 }, props: {} })
r = await call('run_commands', { label: 'Four shapes', commands: [{ id: 'slides.add', params: { layout: 'blank' } }, { id: 'objects.add', params: { slideId: '$1.slideId', objects: [shape(100), shape(550), shape(1000), shape(1450)] } }] })
t.ok('a new slide with four shapes', !r.isError, textOf(r))
const slideId = json(r).results[0].slideId
const [a, b, c, d] = json(r).results[1].ids
const objectFor = { '<clicked object id>': a, '<shows object id>': b, '<this object id>': c, '<object id>': d }

const blocks = json(await call('get_blocks'))
t.equal('get_blocks: the modules', blocks.modules.map((m) => m.id), ['reveal', 'focus', 'unfocus'])
t.ok('get_blocks: effects with an example each, Rise in and Pop in among them', ['fade-in', 'rise-in', 'pop-in', 'change'].every((id) => blocks.effects.some((e) => e.id === id && e.example?.id === 'motion.add')))
t.ok('get_blocks: no importer-only clip', !blocks.effects.some((e) => e.id === 'classes'))
const fill = (v) => {
  if (typeof v === 'string') return v === '<slide id>' ? slideId : (objectFor[v] ?? v)
  if (Array.isArray(v)) return v.map(fill)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)]))
  return v
}
for (const m of blocks.modules) {
  r = await call('run_commands', { label: m.name, commands: [fill(m.example)] })
  t.ok(`${m.name}: its own example works`, !r.isError, textOf(r))
}
const rise = blocks.effects.find((e) => e.id === 'rise-in')
r = await call('run_commands', { label: 'Rise in', commands: [fill(rise.example)] })
t.ok('Rise in: its own example works', !r.isError, textOf(r))

const slide = json(await call('get_slide', { slideId }))
t.equal('get_slide: the uses, with their module names', slide.uses.map((u) => [u.module, u.moduleName]), [['reveal', 'Reveal'], ['focus', 'Focus'], ['unfocus', 'Unfocus']])
t.ok('get_slide: their animations carry their use', slide.uses.every((u) => [...slide.beats.flatMap((x) => x.items), ...(slide.triggers ?? []).flatMap((x) => x.items)].some((i) => i.use === u.id)))
const saved = () => JSON.parse(readFileSync(file, 'utf8')).slides.find((x) => x.id === slideId)
t.ok('saved with its uses', await until(() => saved()?.uses?.length === 3))
const check = textOf(await call('check_slide', { slideId }))
t.ok('check_slide: no clash and no use out of step', !/useMismatch|differ from its settings|both change/.test(check), check)
r = await call('run_commands', { label: 'Change by hand', commands: [{ id: 'motion.remove', params: { slideId, itemId: slide.beats[0].items[0].id } }] })
t.ok('a module\'s animation is not changed by hand', r.isError && /The module Focus sets this\. Change the module's settings, or unlink it\.$/.test(textOf(r)), textOf(r))
const shot = await call('screenshot_slide', { slideId, step: 1 })
const image = shot.content.find((x) => x.type === 'image')
t.ok('screenshot after the Focus click', !!image)
if (image) writeFileSync(join(outputDir, 'mcpmodules-focus.png'), Buffer.from(image.data, 'base64'))

// One undo takes back the last batch (Rise in), the next the Unfocus.
await call('undo')
await call('undo')
t.ok('undo: the Unfocus goes with its animations', await until(() => saved()?.uses?.length === 2 && !JSON.stringify(saved()).includes('u-unfocus-1')))

// A4b part 3: move the Focus to a new click; then delete its object, and the answer names the use that went with it.
const focusUse = saved().uses.find((u) => u.module === 'focus')
r = await call('run_commands', { label: 'Move Focus', commands: [{ id: 'modules.move', params: { slideId, use: focusUse.id, toClick: 'new' } }] })
t.ok('modules.move works through the bridge', !r.isError, textOf(r))
const moved = json(r).results[0].click
t.ok('the Focus is saved on its new click', await until(() => { const x = saved(); return x.uses.find((u) => u.id === focusUse.id).at.beat === x.beats[moved - 1].id }))
r = await call('run_commands', { label: 'Delete', commands: [{ id: 'objects.delete', params: { slideId, ids: [c] } }] })
t.equal('deleting the object of a Focus: the answer names it', json(r).modulesRemoved, [{ slideId, use: focusUse.id, what: `Focus on click ${moved}` }])

await client.close()
t.equal('no errors in the page', s.errors, [])
await s.close()
t.finish()

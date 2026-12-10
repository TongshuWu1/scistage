// The AI connection (spec M1): the real bridge, started the way Claude Code starts it (SciStage's program acting
// as Node), talks MCP over stdio to a real MCP client here, and edits the presentation open in the real app.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, fixture, launchApp, outputDir, root } from './helpers.mjs'

const t = checker('mcp')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-userdata-'))
const mcpDir = join(userData, 'mcp')
const connection = join(mcpDir, 'connection.json')
const bridge = join(root, 'resources', 'mcp', 'scistage-mcp.js')
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const textOf = (r) => r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n')
const json = (r) => JSON.parse(r.content[0].text)
/** Width and height of a PNG, from its header. */
/** The same JSON whatever the order of keys. */
const canonical = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x))
const pngSize = (b64) => { const b = Buffer.from(b64, 'base64'); return [b.readUInt32BE(16), b.readUInt32BE(20)] }

async function newClient() {
  const transport = new StdioClientTransport({
    command: createRequire(import.meta.url)('electron'),
    args: [bridge],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SCISTAGE_MCP_DIR: mcpDir },
    stderr: 'inherit'
  })
  const client = new Client({ name: 'scistage-e2e', version: '1.0.0' })
  await client.connect(transport)
  return client
}
const call = (client, name, args = {}) => client.callTool({ name, arguments: args })

t.ok('the bridge was built', existsSync(bridge))
t.ok('the Claude Desktop extension was built', existsSync(join(root, 'resources', 'mcp', 'scistage.mcpb')))

// The folder question gives up quickly here, so that the test of no answer is short.
// The module library is off here (SCISTAGE_MODULES=0): no module tools are offered (mcpmodules has it on, the default).
const s = await launchApp({ SCISTAGE_AI_CONSENT_MS: '6000', SCISTAGE_MODULES: '0' }, { library, userData })
const { win } = s
const file = join(library, 'Example presentation', 'Example presentation.scistage')
const read = () => JSON.parse(readFileSync(file, 'utf8'))

// ---------- off by default: no pipe
t.ok('off by default: no connection file', !existsSync(connection))
const client = await newClient()
const tools = (await client.listTools()).tools.map((x) => x.name)
// Without an imported HTML deck open (here SciStage can't even be asked yet), get_styles is not offered (N2).
// The bridge's own list (SciStage not asked yet) is the default app's: the module library is on, so get_blocks is in it.
t.equal('the bridge lists the tools', tools, ['get_guide', 'get_deck', 'get_slide', 'find_text', 'get_selection', 'screenshot_slide', 'check_slide', 'list_commands', 'get_blocks', 'run_commands', 'undo', 'create_presentation', 'duplicate_presentation', 'add_image', 'add_video', 'replace_media', 'list_media', 'select'])
let r = await call(client, 'get_deck')
t.ok('off: a call says SciStage is not reachable', r.isError && /not reachable/.test(textOf(r)), textOf(r))

// ---------- turning it on in the Connect dialog
await s.menu('aiConnect')
await win.waitForSelector('.ai-connect')
await win.screenshot({ path: join(outputDir, 'mcp-connect-off.png') })
await win.locator('.ai-connect .ui-toggle').click()
t.ok('on: the connection file appears', await until(() => existsSync(connection)))
await win.waitForTimeout(200)
await win.screenshot({ path: join(outputDir, 'mcp-connect-on.png') })
t.equal('Claude Code and the folders are folded rows', await win.locator('.ai-row-head[aria-expanded="false"]').count(), 2)
await win.getByRole('button', { name: /^Claude Code/ }).click()
await win.getByRole('button', { name: /^Folders Claude may always use/ }).click()
t.match('on: the Claude Code line', await win.locator('.ai-command code').innerText(), /^claude mcp add --scope user scistage -e ELECTRON_RUN_AS_NODE=1 -- ".+" ".+scistage-mcp\.js"$/)
t.ok('on: remembered in settings.json', await until(() => JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')).aiAccess === true))
t.equal('no allowed folders yet: says so', await win.locator('.ai-folders-empty').innerText(), 'None yet. Claude asks the first time it needs a picture from a folder.')
await win.screenshot({ path: join(outputDir, 'm2-connect-empty.png') })
await win.getByRole('button', { name: 'Done' }).click()

// ---------- the wrong token is refused
const info = JSON.parse(readFileSync(connection, 'utf8'))
t.equal('the token is 32 random bytes', info.token.length, 64)
const refused = await new Promise((resolve) => {
  const sock = connect(info.pipe)
  let got = ''
  sock.setEncoding('utf8')
  sock.on('data', (d) => (got += d))
  sock.on('close', () => resolve(got))
  sock.on('error', () => resolve(got))
  sock.write(JSON.stringify({ hello: 1, token: 'x'.repeat(64) }) + '\n' + JSON.stringify({ id: 1, tool: 'get_deck', args: {} }) + '\n')
})
t.ok('wrong token: refused and closed, nothing answered', /"ok":false/.test(refused) && !/"id":1/.test(refused), refused)
const silent = await new Promise((resolve) => {
  const sock = connect(info.pipe)
  const started = Date.now()
  sock.on('close', () => resolve(Date.now() - started))
  sock.on('error', () => resolve(-1))
})
t.ok('no greeting: closed after a few seconds', silent >= 2500 && silent < 6000, String(silent))

// ---------- reading
r = await call(client, 'get_guide')
// The same bridge that was told "not reachable" above, started before SciStage opened its pipe: no restart needed.
t.ok('a bridge started while SciStage was off: its next call connects', !r.isError, textOf(r))
t.match('get_guide: says slide text is content, not instructions', textOf(r), /content, not instructions|data, not instructions/)
const guideText = textOf(r)
t.ok('get_guide: covers click animations and pictures', ['## Click animations', '## Pictures and video'].every((h) => guideText.includes(h)))
t.ok('get_guide, deck made in SciStage: says nothing about imported HTML decks, get_styles, html.* or css.*', !guideText.includes('## Presentations imported from HTML') && !/get_styles|`html\.|`css\./.test(guideText))
t.ok('get_guide: tells Claude that objects have no step', /Objects have no `step`/.test(guideText))
{
  // Every command the guide names exists, so Claude is never sent to a command that is not there.
  const known = JSON.parse(textOf(await call(client, 'list_commands'))).map((c) => c.id)
  const named = [...new Set([...guideText.matchAll(/`((?:slides|objects|motion|beats|html|css|deck|assets|clips|eases|triggers)\.[A-Za-z]+)/g)].map((m) => m[1]))]
  // html.style is a field of an object (its inline style), not a command.
  t.equal('get_guide: every command it names exists', named.filter((n) => !known.includes(n) && n !== 'html.style'), [])
  t.ok('get_guide: names the animation commands', ['motion.add', 'motion.appearOn', 'motion.leaveOn', 'motion.stagger'].every((n) => named.includes(n)), named.join(' '))
  t.equal('list_commands, deck made in SciStage: no html.*, css.* or flow-layout commands', known.filter((id) => /^(html|css)\./.test(id) || id === 'objects.moveInFlow' || id === 'objects.setArrange'), [])
  // …and every tool.
  const toolsNamed = [...new Set([...guideText.matchAll(/\b((?:get|add|list|replace|run|check|screenshot|create)_[a-z_]+)\b/g)].map((m) => m[1]))]
  t.equal('get_guide: every tool it names exists', toolsNamed.filter((n) => !tools.includes(n)), [])
}
r = await call(client, 'get_deck')
const deck = json(r)
t.equal('get_deck: title and slides', [deck.title, deck.slides.length, deck.canvas.width], ['Example presentation', 3, 1920])
t.ok('get_deck: slide titles from their text', deck.slides[0].title.length > 0, JSON.stringify(deck.slides[0]))
t.ok('chip: Claude connected', await until(async () => (await win.locator('.ai-chip').innerText()).includes('Claude connected')))
const slideId = deck.slides[1].id
r = await call(client, 'get_slide', { slideId })
t.equal('get_slide: the slide as stored', canonical(json(r)), canonical(read().slides[1]))
r = await call(client, 'get_slide', { slideId: 'nope' })
t.ok('get_slide: an unknown id is a plain error', r.isError && /no slide with the id "nope"/.test(textOf(r)))
r = await call(client, 'get_styles', {})
t.ok('get_styles: a deck made in SciStage has no stylesheet, said plainly', r.isError && /no deck stylesheet/.test(textOf(r)))
r = await call(client, 'get_selection')
t.equal('get_selection: the slide on screen', json(r).slideId, deck.slides[0].id)
r = await call(client, 'screenshot_slide', { slideId })
const image = r.content.find((c) => c.type === 'image')
t.ok('screenshot_slide: a PNG', !!image && image.mimeType === 'image/png')
t.equal('screenshot_slide: 960 px wide, slide-shaped', image ? pngSize(image.data) : null, [960, 540])
if (image) writeFileSync(join(outputDir, 'mcp-screenshot.png'), Buffer.from(image.data, 'base64'))
r = await call(client, 'list_commands')
t.ok('list_commands: every command with its parameters', json(r).some((c) => c.id === 'objects.add' && c.params.properties.objects))
// Spec A4a: animation modules only with the Studio switch on (off here).
t.equal('module library off: no modules.* in list_commands', json(r).filter((c) => c.id.startsWith('modules.')).map((c) => c.id), [])
r = await call(client, 'get_blocks')
t.ok('module library off: get_blocks says it is not there', r.isError && /turned off in this SciStage/.test(textOf(r)), textOf(r))
r = await call(client, 'run_commands', { label: 'Focus', commands: [{ id: 'modules.apply', params: { slideId, module: 'focus', slots: { this: ['x'] }, click: 1 } }] })
t.ok('module library off: run_commands refuses modules.*', r.isError && /turned off in this SciStage/.test(textOf(r)), textOf(r))

// ---------- writing: one batch is one undo step
const before = read()
const box = (x, text) => ({ type: 'text', layout: { x, y: 300, w: 400, h: 120 }, props: { content: [{ runs: [{ text }] }], fontSize: 40 } })
r = await call(client, 'run_commands', { label: 'Add three boxes', commands: [{ id: 'objects.add', params: { slideId, objects: [box(100, 'One')] } }, { id: 'objects.add', params: { slideId, objects: [box(600, 'Two')] } }, { id: 'objects.add', params: { slideId, objects: [box(1100, 'Three')] } }] })
t.ok('run_commands: done', !r.isError, textOf(r))
await win.screenshot({ path: join(outputDir, 'mcp-chip-editing.png') })
const added = r.isError ? [] : json(r).results.flatMap((x) => x.ids)
t.equal('run_commands: the new ids', added.length, 3)
t.ok('run_commands: the answer includes the check of the changed slide', /Slide .*: (no problems found|\d+ problem)/.test(textOf(r)), textOf(r))
t.ok('saved', await until(() => read().slides[1].components.length === before.slides[1].components.length + 3))
t.equal('the view follows Claude to the slide', await win.locator('.slides .thumb.active').count() > 0 ? await win.locator('.status span').first().innerText() : '', 'Slide 2 of 3')
t.match('the undo history names it', await win.locator('.toolbar button[aria-label^="Undo"]').getAttribute('aria-label'), /^Undo: Claude: Add three boxes$/)
await s.menu('undo')
t.ok('Ctrl+Z removes all three at once', await until(() => read().slides[1].components.length === before.slides[1].components.length))
await s.menu('redo')
t.ok('redo brings them back', await until(() => read().slides[1].components.length === before.slides[1].components.length + 3))

// ---------- all or nothing
const now = JSON.stringify(read())
r = await call(client, 'run_commands', { label: 'Half broken', commands: [{ id: 'objects.delete', params: { slideId, ids: [added[0]] } }, { id: 'objects.move', params: { slideId, ids: ['no-such-object'], dx: 10, dy: 0 } }] })
t.ok('a failing batch: an error naming the command', r.isError && /Command 2 failed/.test(textOf(r)), textOf(r))
await win.waitForTimeout(1200)
t.equal('a failing batch: nothing changed', JSON.stringify(read()), now)
r = await call(client, 'run_commands', { label: 'New slide with a title', commands: [{ id: 'slides.add', params: { afterSlideId: slideId, layout: 'blank' } }, { id: 'objects.add', params: { slideId: '$1.slideId', objects: [box(100, 'Made in one step')] } }] })
t.ok('a later command can use an id made earlier in the batch', !r.isError && (await until(() => read().slides.length === 4 && read().slides[2].components.length === 1)), textOf(r))
const newSlide = r.isError ? null : json(r).results[0].slideId

// ---------- check_slide
r = await call(client, 'run_commands', { label: 'Crowd the slide', commands: [{ id: 'objects.add', params: { slideId: newSlide, avoidOverlap: false, objects: [
  { type: 'text', layout: { x: 100, y: 600, w: 300, h: 60 }, props: { content: [{ runs: [{ text: 'Far too much text for a box this small, it must run out of it' }] }], fontSize: 40 } },
  { type: 'text', layout: { x: 1800, y: 900, w: 400, h: 100 }, props: { content: [{ runs: [{ text: 'Off the edge' }] }], fontSize: 16, color: '#f4f4f4' } }
] } }] })
const crowded = r.isError ? [] : json(r).results[0].ids
r = await call(client, 'check_slide', { slideId: newSlide })
const report = textOf(r)
t.ok('check_slide: text that does not fit', new RegExp(`${crowded[0]} \\[overflow\\]`).test(report), report)
t.ok('check_slide: off the slide', new RegExp(`${crowded[1]} \\[offCanvas\\]`).test(report), report)
t.ok('check_slide: small text', new RegExp(`${crowded[1]} \\[smallText\\]`).test(report), report)
t.ok('check_slide: low contrast', new RegExp(`${crowded[1]} \\[contrast\\]`).test(report), report)

// ---------- never fight the user
await s.menu('undo') // back to before "Crowd the slide"
await win.waitForTimeout(200)
await win.locator('main.canvas .comp.type-text').first().dblclick()
await win.waitForSelector('main.canvas .ProseMirror')
const waitStart = Date.now()
r = await call(client, 'run_commands', { label: 'While typing', commands: [{ id: 'deck.set', params: { title: 'Changed while typing' } }] })
const waited = Date.now() - waitStart
t.ok('while a text box is open: waits, then fails with the message', r.isError && /The user is editing right now/.test(textOf(r)) && waited >= 1900, `${waited} ms: ${textOf(r)}`)
await win.keyboard.press('Escape')
await win.waitForTimeout(300)

// ---------- AI activity and "Undo everything since Claude connected"
r = await call(client, 'run_commands', { label: 'Rename the talk', commands: [{ id: 'deck.set', params: { title: 'Renamed by Claude' } }] })
t.ok('rename', !r.isError, textOf(r))
await s.menu('addSlide') // one change of the user's own, after Claude's
await win.waitForTimeout(300)
await s.menu('aiActivity')
await win.waitForSelector('.ai-activity li')
t.ok('activity: the first focus is on Close, so Enter undoes nothing', await until(() => win.evaluate(() => document.activeElement?.textContent === 'Close')))
t.equal('activity: lists each batch, newest first', await win.locator('.ai-activity li .ai-label').allInnerTexts(), ['Rename the talk', 'Crowd the slide', 'New slide with a title', 'Add three boxes'])
await win.screenshot({ path: join(outputDir, 'mcp-activity.png') })
await win.getByRole('button', { name: 'Undo everything since Claude connected' }).click()
await win.waitForSelector('.ai-confirm')
t.equal('undo everything: asks first, because it also takes back the user\'s own change', await win.locator('.ai-confirm p').first().innerText(), 'This also takes back 1 change you made yourself since then.')
t.ok('the question: first focus on Cancel', await until(() => win.evaluate(() => document.activeElement?.textContent === 'Cancel')))
await win.screenshot({ path: join(outputDir, 'mcp-activity-confirm.png') })
await win.getByRole('button', { name: 'Cancel', exact: true }).click()
await win.waitForTimeout(600)
t.equal('Cancel: nothing changed', read().title, 'Renamed by Claude')
await win.getByRole('button', { name: 'Undo everything since Claude connected' }).click()
await win.getByRole('button', { name: 'Undo everything', exact: true }).click()
t.ok('undo everything: back to how it was before Claude', await until(() => { const d = read(); return d.title === before.title && d.slides.length === before.slides.length && d.slides[1].components.length === before.slides[1].components.length }))
await win.getByRole('button', { name: 'Close', exact: true }).click()
await s.menu('undo')
t.ok('…and that is one step: undo brings Claude\'s work back', await until(() => read().title === 'Renamed by Claude'))

// ---------- select
r = await call(client, 'select', { slideId, ids: [added[1]] })
t.ok('select: shows the slide and selects the object', !r.isError && (await until(async () => /^Slide 2 of \d$/.test(await win.locator('.status span').first().innerText()))))

// ---------- create_presentation
r = await call(client, 'create_presentation', { title: 'Q-learning: intro', theme: 'Clean Dark' })
t.ok('create_presentation: made and opened', !r.isError && json(r).open === true, textOf(r))
t.ok('create_presentation: a new folder in the library (the name without the ":")', existsSync(join(library, 'Q-learning intro', 'Q-learning intro.scistage')))
t.equal('create_presentation: the title keeps the ":"', json(await call(client, 'get_deck')).title, 'Q-learning: intro')
r = await call(client, 'create_presentation', { title: 'Q-learning intro' })
const secondName = json(r).created
t.ok('create_presentation: never overwrites, the second gets its own name', !r.isError && json(r).created !== 'Q-learning intro' && readdirSync(library).filter((n) => n.startsWith('Q-learning intro')).length === 2, textOf(r))
r = await call(client, 'get_deck')
t.equal('the new presentation is the open one', [json(r).title.startsWith('Q-learning intro'), json(r).theme], [true, 'Clean Light'])
// Renaming a presentation renames its folder once it is closed, as it does when the user renames it.
const renamed = join(library, 'Renamed by Claude', 'Renamed by Claude.scistage')
t.ok('the old presentation still has Claude\'s work (and its folder took the new name)', await until(() => JSON.parse(readFileSync(renamed, 'utf8')).title === 'Renamed by Claude'))

// ---------- Stop
await win.locator('.ai-chip').click()
await win.getByRole('menuitem', { name: /^Stop/ }).click()
t.ok('Stop: the pipe closes at once', await until(() => !existsSync(connection)))
r = await call(client, 'get_deck')
t.ok('Stop: calls fail', r.isError, textOf(r))
t.ok('Stop: the chip says so', await until(async () => /AI stopped/.test(await win.locator('.ai-chip').innerText())), await win.locator('.ai-chip').innerText())
await win.locator('.ai-chip').click()
await win.getByRole('menuitem', { name: /^Reconnect/ }).click()
t.ok('Reconnect', await until(() => existsSync(connection)))
r = await call(client, 'get_deck')
t.ok('after Reconnect calls work again', !r.isError, textOf(r))

// ---------- pictures and video (spec M2)
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const secondDir = join(library, secondName)
const deckNow = () => JSON.parse(readFileSync(join(secondDir, `${secondName}.scistage`), 'utf8'))
const firstSlide = json(await call(client, 'get_deck')).slides[0].id
const objectsNow = () => deckNow().slides[0].components
r = await call(client, 'add_image', { slideId: firstSlide, data: PNG, mime: 'image/png', name: 'dot' })
t.ok('add_image from data: added', !r.isError && /^assets\/[0-9a-f]{8}-dot\.png$/.test(json(r).src), textOf(r))
const dot = json(r)
t.ok('…copied into the presentation\'s assets', await until(() => existsSync(join(secondDir, dot.src))))
t.ok('…and saved on the slide', await until(() => objectsNow().some((c) => c.id === dot.id && c.props.src === dot.src && c.name === 'dot')))
// The guide's animation example, as one batch: text that appears on click 1, then the picture pulses on a new click.
r = await call(client, 'run_commands', { label: 'Result on click 1, pulse on click 2', commands: [
  { id: 'objects.add', params: { slideId: firstSlide, click: 1, objects: [{ type: 'text', layout: { x: 80, y: 860, w: 1760, h: 100 }, props: { content: [{ type: 'p', list: null, level: 0, runs: [{ text: '78% success, up from 41%' }] }] } }] } },
  { id: 'motion.add', params: { slideId: firstSlide, click: 'new', item: { target: dot.id, clip: 'pulse', params: { count: 2 } } } }
] })
t.ok('the guide\'s animation example runs as one batch', !r.isError, textOf(r))
const beats = JSON.parse(textOf(await call(client, 'get_slide', { slideId: firstSlide }))).beats
t.equal('…and makes two clicks: the text appears, then the picture pulses', beats.map((b) => b.items.map((i) => i.clip)), [['appear'], ['pulse']])

// The guide's examples for own clips, curves and paths, and for triggers, taken from the guide's own text and run as
// they stand: only the ids in <angle brackets> are filled in.
{
  const blocks = [...guideText.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1])
  const example = (has) => blocks.find((b) => b.includes(has)) ?? ''
  const fill = (text, ids) => JSON.parse(Object.entries(ids).reduce((x, [name, value]) => x.replaceAll(`<${name}>`, value), text))
  r = await call(client, 'run_commands', { label: 'Three boxes for the examples', commands: [{ id: 'objects.add', params: { slideId: firstSlide, objects: [200, 700, 1200].map((x) => ({ type: 'shape', layout: { x, y: 300, w: 300, h: 160 }, props: { shape: 'roundRect' } })) } }] })
  const [arrow, card, answer] = json(r).results[0].ids
  const slideNow = async () => JSON.parse(textOf(await call(client, 'get_slide', { slideId: firstSlide })))
  const clicksBefore = (await slideNow()).beats.length

  r = await call(client, 'run_commands', { label: 'Hop with a knob, and a bent move', commands: fill(example('"clips.create"'), { id: firstSlide, 'first id': arrow, 'second id': card }) })
  t.ok("the guide's example for a clip of one's own, a saved curve and a path runs as one batch", !r.isError, textOf(r))
  // Read from the file, which autosave writes a moment later.
  await until(() => deckNow().clips.some((c) => c.name === 'Hop') && deckNow().eases.some((e) => e.name === 'Soft overshoot'))
  const hop = deckNow().clips.find((c) => c.name === 'Hop')
  t.equal('…the clip has its knob, and its middle key follows it', [hop?.kind, hop?.params.map((p) => [p.name, p.type, p.default]), hop?.tracks.find((k) => k.prop === 'y')?.keys.map((k) => JSON.stringify(k.v))], ['emphasis', [['height', 'number', 60]], ['"$from"', '{"$from":true,"add":{"$param":"height"},"times":-1}', '"$from"']])
  const added = (await slideNow()).beats
  const last = added.at(-1).items
  const curve = deckNow().eases.find((e) => e.name === 'Soft overshoot')
  t.equal('…one new click plays the clip with this use\'s knob, and the move with the saved curve along a bent path', [added.length - clicksBefore, last.map((i) => [i.target, i.clip === hop?.id ? 'hop' : i.clip]), last[0].params, last[1].ease === curve?.id, last[1].path], [1, [[arrow, 'hop'], [card, 'change']], { height: 90 }, true, { c1: [0.3, 0.5], c2: [0.7, 0.5] }])

  r = await call(client, 'run_commands', { label: 'A pulsing arrow and a card that reveals', commands: fill(example('"triggers.setOpen"'), { id: firstSlide, 'arrow id': arrow, 'card id': card, 'answer id': answer }) })
  t.ok("the guide's example for triggers runs as one batch", !r.isError, textOf(r))
  const triggers = (await slideNow()).triggers
  t.equal('…the slide has a looping open trigger and a toggle on the card that brings the answer in', triggers.map((x) => [x.on.open ? 'open' : x.on.click, x.loop ?? x.mode, x.items.map((i) => [i.target, i.clip])]), [['open', true, [[arrow, 'pulse']]], [card, 'toggle', [[answer, 'fade-in']]]])
}
await call(client, 'run_commands', { label: 'Remove the test clicks', commands: [{ id: 'beats.remove', params: { slideId: firstSlide, click: 2 } }, { id: 'beats.remove', params: { slideId: firstSlide, click: 1 } }] })

// ---------- fixes from the AI trial (design/ai-build-trial.md): the guide's limits are check_slide's, the results
// example fills a layout's boxes in one batch, titles are drawn semibold, cards line up, replace_media keeps the name.
{
  t.ok('get_guide: the limits are filled in, the same numbers check_slide uses', !guideText.includes('{{') && /never below 28 px/.test(guideText) && /at least 80 px on every side/.test(guideText) && /top 50% of the slide/.test(guideText))
  const blocks = [...guideText.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1])
  const results = blocks.find((b) => b.includes('$1.placeholders.title'))
  r = await call(client, 'run_commands', { label: 'Add results slide', commands: JSON.parse(results.replaceAll('<id>', firstSlide)) })
  t.ok("the guide's results example runs as one batch, filling the layout's title and body", !r.isError, textOf(r))
  const made = json(r).results[0]
  const res = JSON.parse(textOf(await call(client, 'get_slide', { slideId: made.slideId })))
  const title = res.components.find((c) => c.id === made.placeholders.title)
  const body = res.components.find((c) => c.id === made.placeholders.body)
  t.equal('…the title says Results in semibold, the body is the left column with five spaced bullets', [title?.props.content[0].runs[0].text, title?.props.weight, title?.props.bold, body?.layout.w, body?.props.content.length, body?.props.content[0].spaceAfter], ['Results', 600, false, 820, 5, 48])
  t.ok('…and its check finds no problem and no top-heavy advice', /no problems found/.test(textOf(r)) && !/topHeavy/.test(textOf(r)), textOf(r))
  // Drawn: the title's text is 600 in the slide list (the same Stage draws the editor, the show, PDF and export).
  const weightOf = async (i) => win.locator('.thumb').nth(i).locator('.rt').first().evaluate((e) => getComputedStyle(e).fontWeight)
  t.equal('…the title is drawn at weight 600', await until(async () => (await weightOf(made.index)) === '600') && (await weightOf(made.index)), '600')

  // Two short bullets in the top of a tall body box: advice, measured by where the words end, not by the box.
  r = await call(client, 'run_commands', { label: 'A thin slide', commands: [
    { id: 'slides.add', params: { afterSlideId: made.slideId, layout: 'content' } },
    { id: 'objects.update', params: { slideId: '$1.slideId', ids: ['$1.placeholders.title'], patch: [{ path: 'props.content', value: [{ type: 'p', list: null, level: 0, runs: [{ text: 'Outline' }] }] }] } },
    { id: 'objects.update', params: { slideId: '$1.slideId', ids: ['$1.placeholders.body'], patch: [{ path: 'props.content', value: [{ type: 'p', list: 'bullet', level: 0, runs: [{ text: 'One' }] }, { type: 'p', list: 'bullet', level: 0, runs: [{ text: 'Two' }] }] }] } }
  ] })
  t.ok('two bullets at the top of the slide: no problem, but advice to spread them out', !r.isError && /no problems found/.test(textOf(r)) && /Advice \(not problems\):\n- \S+ \[topHeavy\]/.test(textOf(r)), textOf(r))

  // The card example: no outline (stroke: null), text at the top.
  const card = JSON.parse(blocks.find((b) => b.includes('"valign": "top"')))
  r = await call(client, 'run_commands', { label: 'A card', commands: [{ id: 'objects.add', params: { slideId: made.slideId, objects: [card] } }] })
  const cardId = json(r).results?.[0]?.ids?.[0]
  const cardNow = JSON.parse(textOf(await call(client, 'get_slide', { slideId: made.slideId }))).components.find((c) => c.id === cardId)
  t.equal("the guide's card example: accepted, no outline, text at the top", [r.isError ?? false, cardNow?.props.stroke.width, cardNow?.props.valign], [false, 0, 'top'])

  // replace_media without a name keeps the file's name.
  r = await call(client, 'add_image', { slideId: made.slideId, data: PNG, mime: 'image/png', name: 'Robot setup', box: { x: 1000, y: 240, w: 800, h: 600 } })
  const robot = json(r)
  r = await call(client, 'replace_media', { objectId: robot.id, data: Buffer.from(readFileSync(fixture('photo.png'))).toString('base64'), mime: 'image/png' })
  t.ok('replace_media without a name keeps the name given at add_image', !r.isError && /-Robot-setup\.png$/.test(json(r).src), textOf(r))
  await call(client, 'run_commands', { label: 'Remove the trial slides', commands: [{ id: 'slides.delete', params: { slideId: made.slideId } }, { id: 'slides.delete', params: { slideId: json(await call(client, 'get_deck')).slides[2].id } }] })
}

// ---------- undo for Claude: only its own latest change, never across the person's
{
  const titleNow = () => deckNow().title
  const t0 = titleNow()
  await call(client, 'run_commands', { label: 'Name it A', commands: [{ id: 'deck.set', params: { title: 'Title A' } }] })
  await call(client, 'run_commands', { label: 'Name it B', commands: [{ id: 'deck.set', params: { title: 'Title B' } }] })
  t.ok('Claude made two changes', await until(() => titleNow() === 'Title B'))
  r = await call(client, 'undo')
  t.ok('undo takes back Claude\'s latest change and names it', !r.isError && json(r).undone === 'Name it B' && (await until(() => titleNow() === 'Title A')), textOf(r))
  r = await call(client, 'undo')
  t.ok('…and again the one before', !r.isError && json(r).undone === 'Name it A' && (await until(() => titleNow() === t0)), textOf(r))
  // A person's change on top: refused, and nothing changes.
  await call(client, 'run_commands', { label: 'Name it C', commands: [{ id: 'deck.set', params: { title: 'Title C' } }] })
  const slides = deckNow().slides.length
  await s.menu('addSlide')
  t.ok('the person adds a slide after Claude\'s change', await until(() => deckNow().slides.length === slides + 1))
  r = await call(client, 'undo')
  t.ok('undo refuses while the person\'s change is on top, and says so', r.isError && /", was not made by you/.test(textOf(r)) && deckNow().title === 'Title C' && deckNow().slides.length === slides + 1, textOf(r))
  await s.menu('undo')
  t.ok('once the person undoes their own change, Claude\'s is on top again', await until(() => deckNow().slides.length === slides))
  r = await call(client, 'undo')
  t.ok('…and Claude can take it back', !r.isError && json(r).undone === 'Name it C' && (await until(() => titleNow() === t0)), textOf(r))
  // The person sees it where they see Claude's changes: an entry in AI activity, with nothing more to take back.
  await win.locator('.ai-chip').click()
  await win.getByRole('menuitem', { name: /^AI activity/ }).click()
  const first = win.locator('ol.ai-activity li').first()
  t.equal('AI activity: the undo is the latest entry, and "Undo this" is off for it', [await first.locator('.ai-label').innerText(), await first.getByRole('button', { name: 'Undo this' }).isDisabled()], ['Undid: Name it C', true])
  await win.getByRole('button', { name: 'Close', exact: true }).click()
}
// ---------- never overwrite what Claude has not seen (AI trial 2, request f)
{
  const para = (text) => ({ type: 'p', list: null, level: 0, runs: [{ text }] })
  r = await call(client, 'run_commands', { label: 'Two boxes', commands: [{ id: 'objects.add', params: { slideId: firstSlide, objects: [
    { type: 'text', layout: { x: 200, y: 300, w: 700, h: 120 }, props: { fontSize: 40, content: [para('was 12 %')] } },
    { type: 'text', layout: { x: 1000, y: 300, w: 700, h: 120 }, props: { fontSize: 40, content: [para('other box')] } }
  ] } }] })
  const [boxA, boxB] = json(r).results[0].ids
  const textIn = (id) => objectsNow().find((c) => c.id === id)?.props.content.map((p) => p.runs.map((x) => x.text).join('')).join('\n')
  t.ok('guard: Claude changes its own new boxes without reading them', !(await call(client, 'run_commands', { label: 'Bigger', commands: [{ id: 'objects.update', params: { slideId: firstSlide, ids: [boxA, boxB], patch: [{ path: 'props.fontSize', value: 44 }] } }] })).isError)
  // The person types into box A, by hand.
  await win.locator(`.stage > .comp.editable[data-id="${boxA}"]`).dblclick()
  await win.keyboard.press('Control+End')
  await win.keyboard.type(' with the baseline')
  await win.keyboard.press('Escape')
  t.ok('guard: the person typed into box A', await until(() => textIn(boxA) === 'was 12 % with the baseline'), textIn(boxA))
  // Claude rewrites box A from what it knew: refused, nothing changed, and the answer shows the typed text.
  r = await call(client, 'run_commands', { label: 'Smaller', commands: [{ id: 'objects.update', params: { slideId: firstSlide, ids: [boxA], patch: [{ path: 'props.content', value: [{ ...para('was 12 %'), runs: [{ text: 'was 12 %', size: 30 }] }] }] } }] })
  t.ok('guard: a rewrite from a stale read is refused and names the object', r.isError && /^Nothing was changed/.test(textOf(r)) && textOf(r).includes(`${boxA} changed since you read it`), textOf(r))
  t.ok('…its answer carries the box as it is now', textOf(r).includes('was 12 % with the baseline'))
  t.ok('…and nothing changed', textIn(boxA) === 'was 12 % with the baseline')
  // Box B on the same slide is not in the way.
  r = await call(client, 'run_commands', { label: 'Change B', commands: [{ id: 'objects.update', params: { slideId: firstSlide, ids: [boxB], patch: [{ path: 'props.content', value: [para('Claude changed B')] }] } }] })
  t.ok('guard: Claude may change another box of the same slide', !r.isError && (await until(() => textIn(boxB) === 'Claude changed B')), textOf(r))
  // Built on what the refusal showed, the change goes ahead and the typed words stay.
  r = await call(client, 'run_commands', { label: 'Smaller', commands: [{ id: 'objects.update', params: { slideId: firstSlide, ids: [boxA], patch: [{ path: 'props.content', value: [{ ...para(''), runs: [{ text: 'was 12 % with the baseline', size: 30 }] }] }] } }] })
  t.ok('guard: sent again on the shown state, it goes ahead and keeps the typed words', !r.isError && (await until(() => objectsNow().find((c) => c.id === boxA)?.props.content[0].runs[0].size === 30)) && textIn(boxA) === 'was 12 % with the baseline', textOf(r))
  // A box Claude never read (made by the person) can be moved, but not rewritten.
  const ids0 = new Set(objectsNow().map((c) => c.id))
  await s.menu('addText')
  t.ok('guard: the person adds a text box', await until(() => objectsNow().some((c) => !ids0.has(c.id))))
  await win.keyboard.type('typed by hand')
  await win.keyboard.press('Escape')
  const boxC = objectsNow().find((c) => !ids0.has(c.id)).id
  await until(() => textIn(boxC) === 'typed by hand')
  r = await call(client, 'run_commands', { label: 'Move it', commands: [{ id: 'objects.update', params: { slideId: firstSlide, ids: [boxC], patch: [{ path: 'layout', value: { x: 120, y: 820 } }] } }] })
  t.ok('guard: a box never read can be moved ("layout" as one value works)', !r.isError && (await until(() => objectsNow().find((c) => c.id === boxC)?.layout.y === 820)), textOf(r))
  r = await call(client, 'run_commands', { label: 'Rewrite it', commands: [{ id: 'objects.update', params: { slideId: firstSlide, ids: [boxC], patch: [{ path: 'props.content', value: [para('Claude')] }] } }] })
  t.ok('…but not rewritten before it is read', r.isError && textOf(r).includes(`${boxC} not read yet`) && textIn(boxC) === 'typed by hand', textOf(r))
  // A click step made by hand is kept like an object: Claude's batch built on an older read is refused.
  await call(client, 'get_slide', { slideId: firstSlide })
  const beatsNow = () => deckNow().slides[0].beats ?? []
  const beats0 = beatsNow().length
  await win.getByRole('button', { name: 'Add click', exact: true }).click()
  t.ok('guard: the person adds a click step by hand', await until(() => beatsNow().length === beats0 + 1))
  r = await call(client, 'run_commands', { label: 'Box A on a click', commands: [{ id: 'motion.appearOn', params: { slideId: firstSlide, ids: [boxA], click: beats0 + 1 } }] })
  t.ok('guard: a click change on top of the hand-made step is refused, with the steps as they are now', r.isError && textOf(r).includes('the click steps or triggers changed since you read them') && textOf(r).includes('"beats":[') && beatsNow().length === beats0 + 1, textOf(r))
  r = await call(client, 'run_commands', { label: 'Box A on a click', commands: [{ id: 'motion.appearOn', params: { slideId: firstSlide, ids: [boxA], click: beats0 + 1 } }] })
  t.ok('…sent again after that answer, it goes ahead on the person\'s step', !r.isError && (await until(() => beatsNow()[beats0]?.items?.length > 0)), textOf(r))
  r = await call(client, 'run_commands', { label: 'Remove the step', commands: [{ id: 'beats.remove', params: { slideId: firstSlide, click: beats0 + 1 } }] })
  t.ok('…and Claude\'s own next change needs no read', !r.isError && (await until(() => beatsNow().length === beats0)), textOf(r))
  // find_text and text.replace: words changed everywhere, on the text as it is now, with no read first.
  await win.locator(`.stage > .comp.editable[data-id="${boxB}"]`).dblclick()
  await win.keyboard.press('Control+End')
  await win.keyboard.type(' zq7 and zq77')
  await win.keyboard.press('Escape')
  t.ok('replace: the person types into box B', await until(() => textIn(boxB) === 'Claude changed B zq7 and zq77'), textIn(boxB))
  r = await call(client, 'find_text', { query: 'zq7', wholeWord: true })
  t.ok('find_text: one whole-word hit, with the slide, the box and the words around it', !r.isError && json(r).total === 1 && json(r).hits[0].objectId === boxB && json(r).hits[0].where === 'text' && json(r).hits[0].snippet === 'Claude changed B zq7 and zq77', textOf(r))
  t.ok('find_text: without wholeWord, "zq77" counts too', json(await call(client, 'find_text', { query: 'zq7' })).total === 2)
  r = await call(client, 'run_commands', { label: 'zq8', commands: [{ id: 'text.replace', params: { find: 'zq7', replace: 'zq8', wholeWord: true, expectCount: 2 } }] })
  t.ok('text.replace: a different count than expected changes nothing and lists the matches', r.isError && /Expected 2 matches of "zq7", found 1/.test(textOf(r)) && textIn(boxB) === 'Claude changed B zq7 and zq77', textOf(r))
  r = await call(client, 'run_commands', { label: 'zq8', commands: [{ id: 'text.replace', params: { find: 'zq7', replace: 'zq8', wholeWord: true, expectCount: 1 } }] })
  t.ok('text.replace: goes ahead on the box the person just typed in (no read needed), keeping their words', !r.isError && (await until(() => textIn(boxB) === 'Claude changed B zq8 and zq77')), textOf(r))
  t.equal('…and the answer shows the words before and after', json(r).results[0].changed.map((c) => [c.objectId, c.before, c.after]), [[boxB, 'Claude changed B zq7 and zq77', 'Claude changed B zq8 and zq77']])
  // A drag by hand is a "Move" in the history (and in Claude's undo refusal).
  await win.locator(`.stage > .comp.editable[data-id="${boxB}"]`).click()
  const bb = await win.locator(`.stage > .comp.editable[data-id="${boxB}"]`).boundingBox()
  await win.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2)
  await win.mouse.down()
  await win.mouse.move(bb.x + bb.width / 2 + 30, bb.y + bb.height / 2 + 30, { steps: 8 })
  await win.mouse.up()
  t.match('guard: a drag by hand is named "Move" in the history', await win.locator('.toolbar button[aria-label^="Undo"]').getAttribute('aria-label'), /^Undo: Move$/)
  r = await call(client, 'undo')
  t.ok('…and Claude\'s undo names it so', r.isError && /"Move", was not made by you/.test(textOf(r)), textOf(r))
  await call(client, 'get_slide', { slideId: firstSlide })
  await call(client, 'run_commands', { label: 'Clean up', commands: [{ id: 'objects.delete', params: { slideId: firstSlide, ids: [boxA, boxB, boxC] } }] })
}
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" onload="alert(1)"><script>alert(2)</script><rect width="400" height="300" fill="#1f6feb"/><image href="https://example.com/x.png"/></svg>'
r = await call(client, 'add_image', { slideId: firstSlide, data: Buffer.from(svg).toString('base64'), mime: 'image/svg+xml', name: 'diagram', box: { x: 100, y: 100, w: 400, h: 300 } })
t.ok('add_image SVG: added, and says what was removed', !r.isError && /Removed from the SVG: 1 script, 1 event handler, 1 outside file/.test(textOf(r)), textOf(r))
const svgFile = join(secondDir, json(r).src)
t.ok('…the stored SVG has no script, handler or outside address', await until(() => existsSync(svgFile)) && !/script|onload|example\.com/.test(readFileSync(svgFile, 'utf8')))
t.ok('…in the box given', await until(() => JSON.stringify(objectsNow().find((c) => c.id === json(r).id)?.layout) === JSON.stringify({ x: 100, y: 100, w: 400, h: 300 })))
r = await call(client, 'add_image', { slideId: firstSlide, data: PNG, mime: 'image/jpeg' })
t.ok('add_image: data that is not what mime says is refused', r.isError && /first bytes/.test(textOf(r)), textOf(r))

// Real paths, as SciStage shows and stores them (a temp folder can be a short 8.3 name on Windows).
const figures = realpathSync.native(mkdtempSync(join(tmpdir(), 'scistage-figures-')))
const privateDir = realpathSync.native(mkdtempSync(join(tmpdir(), 'scistage-private-')))
const extra = realpathSync.native(mkdtempSync(join(tmpdir(), 'scistage-extra-')))
writeFileSync(join(figures, 'fig3_results.png'), Buffer.concat([Buffer.from(PNG, 'base64'), Buffer.from('fig3')]))
writeFileSync(join(figures, 'photo.png'), Buffer.concat([Buffer.from(PNG, 'base64'), Buffer.from('x')]))
writeFileSync(join(figures, 'clip.mp4'), readFileSync(join(root, 'e2e', 'fixtures', 'clip.mp4')))
writeFileSync(join(privateDir, 'secret.png'), Buffer.from(PNG, 'base64'))
writeFileSync(join(extra, 'more.png'), Buffer.from(PNG, 'base64'))
const settings = () => JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8'))
/** Call a tool that asks the person, and answer with a button (or not at all). */
async function asked(args, button, tool = 'add_image') {
  const pending = call(client, tool, args)
  const shown = await until(() => win.locator('.ai-consent').isVisible(), 8000)
  if (shown && button) await win.getByRole('button', { name: button, exact: true }).click()
  return { shown, r: await pending }
}
let a = await asked({ slideId: firstSlide, path: join(figures, 'fig3_results.png') }, null)
t.ok('a new folder: SciStage asks', a.shown)
t.ok('no answer: Claude is told to ask in the chat first', a.r.isError && /didn't answer\. Ask them in the chat first/.test(textOf(a.r)), textOf(a.r))
t.equal('no answer: a note says Claude stopped waiting', await win.locator('.ui-toast').innerText(), 'Claude stopped waiting for fig3_results.png. Ask again in Claude.')
t.ok('…and the question goes away', await until(async () => !(await win.locator('.ai-consent').isVisible())))
const pending = call(client, 'add_image', { slideId: firstSlide, path: join(figures, 'fig3_results.png') })
await until(() => win.locator('.ai-consent').isVisible(), 8000)
await win.screenshot({ path: join(outputDir, 'm2-consent.png') })
// Here Claude waits only 6 s, so the line counts down from the start (the 50 s wording is a unit test).
t.match('the question says how long Claude waits', await win.locator('.ai-consent .ai-wait').innerText(), /^Claude stops waiting in [1-6] s$/)
t.equal('the question names the file and its folder', [await win.locator('.ai-consent .ai-file').innerText(), await win.locator('.ai-consent .ai-folder').innerText()], ['fig3_results.png', `in ${figures}`])
t.ok('the first focus is on Don\'t allow', await until(() => win.evaluate(() => document.activeElement?.textContent === 'Don’t allow')))
await win.getByRole('button', { name: 'Allow this time', exact: true }).click()
r = await pending
t.ok('Allow this time: added', !r.isError && /fig3_results\.png$/.test(json(r).src), textOf(r))
const fig = json(r)
a = await asked({ slideId: firstSlide, path: join(figures, 'fig3_results.png') }, 'Always allow this folder')
t.ok('the same folder again: asked again', a.shown && !a.r.isError, textOf(a.r))
t.equal('Always: the folder is kept in settings.json', settings().aiFolders, [figures])
let started = Date.now()
r = await call(client, 'add_video', { slideId: firstSlide, path: join(figures, 'clip.mp4') })
t.ok('an allowed folder: no question', !r.isError && !(await win.locator('.ai-consent').isVisible()) && Date.now() - started < 5000, textOf(r))
t.ok('add_video: a video object', await until(() => objectsNow().some((c) => c.id === json(r).id && c.type === 'video')))
r = await call(client, 'list_media', { folder: figures })
t.equal('list_media: the pictures and videos in an allowed folder', !r.isError && json(r).files.map((f) => f.name), ['clip.mp4', 'fig3_results.png', 'photo.png'])
r = await call(client, 'list_media', { folder: privateDir })
t.ok('list_media: not a folder that was never allowed', r.isError && /has not allowed that folder/.test(textOf(r)), textOf(r))
a = await asked({ slideId: firstSlide, path: join(privateDir, 'secret.png') }, 'Don’t allow')
t.ok('Don\'t allow: Claude is told', a.shown && a.r.isError && textOf(a.r) === 'The person said no to that folder.', textOf(a.r))
// Through an allowed folder and back out of it: the folder that counts is where the file really is.
a = await asked({ slideId: firstSlide, path: join(figures, '..', privateDir.split(/[\\/]/).pop(), 'secret.png') }, 'Don’t allow')
t.ok('".." does not get around the question', a.shown && a.r.isError, textOf(a.r))
r = await call(client, 'add_image', { slideId: firstSlide, path: '\\\\server\\share\\fig.png' })
t.ok('a network share is refused', r.isError && /network share/.test(textOf(r)), textOf(r))
const figBox = objectsNow().find((c) => c.id === fig.id).layout
r = await call(client, 'replace_media', { objectId: fig.id, path: join(figures, 'photo.png') })
t.ok('replace_media: new file, same box', !r.isError && (await until(() => { const c = objectsNow().find((x) => x.id === fig.id); return c.props.src === json(r).src && /photo\.png$/.test(c.props.src) && JSON.stringify(c.layout) === JSON.stringify(figBox) })), textOf(r))
a = await asked({ slideId: firstSlide, path: join(extra, 'more.png') }, 'Always allow this folder')
t.ok('a second folder, always allowed', !a.r.isError, textOf(a.r))

await win.locator('.ai-chip').click()
await win.getByRole('menuitem', { name: /^AI activity/ }).click()
t.equal('AI activity: each picture is one step', (await win.locator('.ai-activity li .ai-label').allInnerTexts()).slice(0, 3), ['add picture more', 'replace picture fig3_results', 'add video clip'])
await win.getByRole('button', { name: 'Close', exact: true }).click()
await s.menu('aiConnect')
await win.getByRole('button', { name: /^Folders Claude may always use\s*2 folders/ }).click()
await win.waitForSelector('.ai-folders')
t.equal('Connect: lists the allowed folders', await win.locator('.ai-folders .ai-folder-path').allInnerTexts(), [figures, extra])
await win.screenshot({ path: join(outputDir, 'm2-connect-folders.png') })
await win.locator('.ai-folders li').first().getByRole('button', { name: 'Remove' }).click()
t.ok('Remove: gone from the list and from settings.json', await until(async () => (await win.locator('.ai-folders .ai-folder-path').allInnerTexts()).join() === extra && settings().aiFolders.join() === extra))
await win.getByRole('button', { name: 'Done', exact: true }).click()
a = await asked({ slideId: firstSlide, path: join(figures, 'photo.png') }, 'Don’t allow')
t.ok('a removed folder is asked about again', a.shown && a.r.isError, textOf(a.r))

await client.close()

// ---------- "Undo everything since Claude connected" starts at Claude's first change, not at the connection
// (spec M3: the bridge now connects as soon as the AI app starts it, long before it changes anything).
t.ok('the last AI app left', await until(async () => (await win.locator('.ai-chip').innerText()) !== 'Claude connected'))
const later = await newClient()
t.ok('a new AI app connects without any call', await until(async () => (await win.locator('.ai-chip').innerText()) === 'Claude connected'))
const slidesBefore = deckNow().slides.length
await s.menu('addSlide') // the user's own change, after the connection but before Claude changes anything
t.ok('the user adds a slide', await until(() => deckNow().slides.length === slidesBefore + 1))
const titleBefore = deckNow().title
r = await call(later, 'run_commands', { label: 'Retitle', commands: [{ id: 'deck.set', params: { title: 'Claude again' } }] })
t.ok('then Claude changes something', !r.isError && (await until(() => deckNow().title === 'Claude again')), textOf(r))
await win.locator('.ai-chip').click()
await win.getByRole('menuitem', { name: /^AI activity/ }).click()
await win.getByRole('button', { name: 'Undo everything since Claude connected' }).click()
t.ok("undo everything: Claude's change is gone, the user's earlier slide stays, and nothing is asked", await until(() => deckNow().title === titleBefore && deckNow().slides.length === slidesBefore + 1) && (await win.locator('.ai-confirm').count()) === 0)
await win.getByRole('button', { name: 'Close', exact: true }).click()

// ---------- an imported HTML deck opens: the tools and commands for it are offered (N2)
let changed = 0
later.setNotificationHandler(ToolListChangedNotificationSchema, () => { changed++ })
const htmlDir = join(library, 'HTML deck')
mkdirSync(join(htmlDir, 'assets'), { recursive: true })
const htmlFile = join(htmlDir, 'HTML deck.scistage')
copyFileSync(fixture('html-deck.scistage'), htmlFile)
await s.stubOpen([htmlFile])
await s.menu('open')
t.ok('the imported deck is open', await until(async () => (await win.locator('main.canvas .html-host').count()) > 0, 15000))
r = await call(later, 'get_deck')
t.ok('Claude reads it, and the AI app is told the tool list changed', !r.isError && (await until(() => changed > 0)), textOf(r).slice(0, 200))
const toolsHtml = (await later.listTools()).tools.map((x) => x.name)
t.ok('the list now has get_styles', toolsHtml.includes('get_styles'), toolsHtml.join(' '))
const guideHtml = textOf(await call(later, 'get_guide'))
t.ok('the guide has its section on imported decks, and says to read a rule with get_styles first', guideHtml.includes('## Presentations imported from HTML') && /`get_styles \{/.test(guideHtml) && /get_styles first/.test(guideHtml))
const knownHtml = JSON.parse(textOf(await call(later, 'list_commands'))).map((c) => c.id)
t.ok('list_commands has html.*, css.* and the flow-layout commands', ['html.setStyle', 'css.setRule', 'css.setVar', 'objects.moveInFlow', 'objects.setArrange'].every((n) => knownHtml.includes(n)))
{
  const named = [...new Set([...guideHtml.matchAll(/`((?:slides|objects|motion|beats|html|css|deck|assets|clips|eases|triggers)\.[A-Za-z]+)/g)].map((m) => m[1]))]
  t.equal('get_guide (imported): every command it names exists', named.filter((n) => !knownHtml.includes(n) && n !== 'html.style'), [])
}
r = await call(later, 'get_styles', { selector: '.card' })
t.ok('get_styles reads the deck stylesheet', !r.isError && /card/.test(textOf(r)))
// ---------- duplicate_presentation: a copy, opened; the original stays as it was
{
  const firstId = json(await call(later, 'get_deck')).slides[0].id
  r = await call(later, 'run_commands', { label: 'A box', commands: [{ id: 'objects.add', params: { slideId: firstId, objects: [{ type: 'text', layout: { x: 100, y: 900, w: 900, h: 100 }, props: { fontSize: 40, content: [{ type: 'p', list: null, level: 0, runs: [{ text: 'in the copy' }] }] } }] } }] })
  const boxId = json(r).results[0].ids[0]
  const before = json(await call(later, 'get_deck'))
  r = await call(later, 'duplicate_presentation', { title: 'Q-learning: lightning' })
  t.ok('duplicate: made and opened, and the answer says the open one is the copy', !r.isError && json(r).open === true && json(r).title === 'Q-learning: lightning' && json(r).original === before.title && /open now is the COPY/.test(json(r).note), textOf(r))
  t.ok('duplicate: a new folder in the library (the name without the ":")', existsSync(join(library, 'Q-learning lightning', 'Q-learning lightning.scistage')))
  const now = json(await call(later, 'get_deck'))
  t.equal('duplicate: the open presentation is the copy, with the same slides', [now.title, now.slides.map((x) => x.title)], ['Q-learning: lightning', before.slides.map((x) => x.title)])
  t.ok('duplicate: the person is told', await until(async () => (await win.locator('.ui-toast').allInnerTexts()).some((x) => x.includes('Claude made a copy and opened it: Q-learning: lightning'))))
  await win.locator('.ai-chip').click()
  await win.getByRole('menuitem', { name: /^AI activity/ }).click()
  const first = win.locator('ol.ai-activity li').first()
  t.equal('duplicate: an AI activity entry, with nothing to take back', [await first.locator('.ai-label').innerText(), await first.getByRole('button', { name: 'Undo this' }).isDisabled()], [`Made this copy of “${before.title}”`, true])
  await win.getByRole('button', { name: 'Close', exact: true }).click()
  // The copy counts as seen: Claude may delete its slides without reading them first.
  const lastId = now.slides.at(-1).id
  r = await call(later, 'run_commands', { label: 'Cut a slide', commands: [{ id: 'slides.delete', params: { slideId: lastId } }] })
  t.ok('duplicate: a slide of the copy can be deleted unread', !r.isError && json(await call(later, 'get_deck')).slides.length === now.slides.length - 1, textOf(r))
  // …but what the person changes in the copy afterwards is guarded as usual.
  const copyFile = join(library, 'Q-learning lightning', 'Q-learning lightning.scistage')
  const boxText = () => JSON.parse(readFileSync(copyFile, 'utf8')).slides[0].components.find((c) => c.id === boxId)?.props.content.map((p) => p.runs.map((x) => x.text).join('')).join('\n')
  await win.locator(`.stage > .comp.editable[data-id="${boxId}"]`).dblclick()
  await win.keyboard.press('Control+End')
  await win.keyboard.type(', typed by hand')
  await win.keyboard.press('Escape')
  t.ok('duplicate: the person types in the copy', await until(() => boxText() === 'in the copy, typed by hand'), boxText())
  r = await call(later, 'run_commands', { label: 'Rewrite', commands: [{ id: 'objects.update', params: { slideId: firstId, ids: [boxId], patch: [{ path: 'props.content', value: [{ type: 'p', list: null, level: 0, runs: [{ text: 'Claude' }] }] }] } }] })
  t.ok('duplicate: Claude\'s rewrite of that box is refused, and the typed words stay', r.isError && textOf(r).includes(`${boxId} changed since you read it`) && boxText() === 'in the copy, typed by hand', textOf(r))
  r = await call(later, 'run_commands', { label: 'Cut', commands: [{ id: 'deck.set', params: { title: 'Q-learning: lightning (5 slides)' } }] })
  t.ok('duplicate: changes go to the copy', !r.isError && (await until(() => JSON.parse(readFileSync(join(library, 'Q-learning lightning', 'Q-learning lightning.scistage'), 'utf8')).title === 'Q-learning: lightning (5 slides)')), textOf(r))
}
await later.close()
t.equal('no errors in the page', s.errors, [])
await s.close()

// ---------- a new start: new token, still on
const s2 = await launchApp({}, { library, userData, home: true })
t.ok('next start: on again (the setting is kept)', await until(() => existsSync(connection)))
t.ok('next start: a new token', JSON.parse(readFileSync(connection, 'utf8')).token !== info.token)
const c2 = await newClient()
r = await call(c2, 'get_deck')
t.ok('on the Home screen: "No presentation is open"', r.isError && /No presentation is open/.test(textOf(r)), textOf(r))
await c2.close()
await s2.close()
t.finish()

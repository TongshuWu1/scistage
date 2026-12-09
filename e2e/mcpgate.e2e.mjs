// W15: Claude never pulls the presentation from under the person. The real bridge calls the tools while the app is
// used by hand: typing, dragging, a slide show. And the links Claude's commands may make.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp, root } from './helpers.mjs'

const t = checker('mcpgate')
const library = mkdtempSync(join(tmpdir(), 'scistage-gate-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-gate-data-'))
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
const json = (r) => JSON.parse(r.content[0].text)
const EDITING = 'The user is editing right now, try again in a moment.'
const SHOW = 'A slide show is running. Try again when it has ended.'
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

const s = await launchApp({}, { library, userData })
const { win } = s
await s.menu('aiConnect')
await win.waitForSelector('.ai-connect')
await win.locator('.ai-connect .ui-toggle').click()
t.ok('the connection is on', await until(() => existsSync(join(mcpDir, 'connection.json'))))
await win.keyboard.press('Escape')
await win.waitForTimeout(300)
const transport = new StdioClientTransport({ command: createRequire(import.meta.url)('electron'), args: [join(root, 'resources', 'mcp', 'scistage-mcp.js')], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SCISTAGE_MCP_DIR: mcpDir }, stderr: 'inherit' })
const client = new Client({ name: 'scistage-e2e', version: '1.0.0' })
await client.connect(transport)
const call = (name, args = {}) => client.callTool({ name, arguments: args })
const timed = async (name, args) => { const at = Date.now(); const r = await call(name, args); return { r, ms: Date.now() - at } }
const folders = () => readdirSync(library).sort()
const openTitle = async () => json(await call('get_deck')).title
const box = (text, link) => ({ type: 'text', layout: { x: 100, y: 300, w: 600, h: 120 }, props: { content: [{ runs: [{ text, ...(link ? { link } : {}) }] }], fontSize: 40 } })

try {
  const slideId = json(await call('get_deck')).slides[0].id
  await call('get_slide', { slideId })
  const before = folders()
  t.equal('at the start: the sample is open', [await openTitle(), before], ['Example presentation', ['Example presentation']])
  /** Both tools that put another presentation on screen are refused, after the wait, and nothing was made or swapped. */
  const bothRefused = async (when, sentence, waits) => {
    for (const [tool, args] of [['create_presentation', { title: 'Made while busy' }], ['duplicate_presentation', { title: 'Copy while busy' }]]) {
      const { r, ms } = await timed(tool, args)
      t.equal(`${when}: ${tool} is refused`, [r.isError === true, textOf(r)], [true, sentence])
      if (waits) t.ok(`${when}: ${tool} waited for the person first`, ms >= 1900, `${ms} ms`)
      else t.ok(`${when}: ${tool} is refused at once`, ms < 1500, `${ms} ms`)
    }
    t.equal(`${when}: the same presentation is open, nothing was made`, [await openTitle(), folders()], ['Example presentation', before])
  }

  // ---------- typing in a text box on the slide
  await win.locator('main.canvas .comp.type-text').first().dblclick()
  await win.waitForSelector('main.canvas .ProseMirror')
  await win.keyboard.type('half a wo')
  await bothRefused('typing in a text box', EDITING, true)
  t.ok('typing in a text box: the box is still open, with the caret in it', await win.evaluate(() => !!document.activeElement?.closest('.ProseMirror')))
  await win.keyboard.type('rd')
  await win.keyboard.press('Escape'); await win.waitForTimeout(300)

  // ---------- typing in a field (the notes)
  t.equal('the page has the keyboard (the test can tell typing in a field)', await win.evaluate(() => document.hasFocus()), true)
  await win.locator('.notes-pane textarea').click()
  await win.keyboard.type('a note, half wri')
  await bothRefused('typing in the notes', EDITING, true)
  t.equal('typing in the notes: the caret is still there', await win.evaluate(() => document.activeElement?.tagName), 'TEXTAREA')
  // A change on the slide does not take the notes away: as before, it goes through.
  let r = await call('run_commands', { label: 'While the notes have the caret', commands: [{ id: 'objects.add', params: { slideId, objects: [box('Added while typing notes')] } }] })
  t.ok('typing in the notes: run_commands still works (unchanged)', !r.isError, textOf(r))
  await win.keyboard.type('tten')
  t.equal('typing in the notes: every key arrived', await win.locator('.notes-pane textarea').inputValue(), 'a note, half written')
  await win.locator('main.canvas').click({ position: { x: 8, y: 8 } }); await win.waitForTimeout(300)

  // ---------- in the middle of a drag
  const target = await win.locator('main.canvas .comp.editable').first().boundingBox()
  await win.mouse.move(target.x + target.width / 2, target.y + target.height / 2)
  await win.mouse.down()
  await win.mouse.move(target.x + target.width / 2 + 40, target.y + target.height / 2 + 30, { steps: 4 })
  await bothRefused('in the middle of a drag', EDITING, true)
  await win.mouse.up(); await win.waitForTimeout(300)

  // ---------- a slide show is running
  await s.menu('presentCurrent')
  await win.waitForSelector('.presenter .stage'); await win.waitForTimeout(400)
  const shown = () => win.evaluate(() => document.querySelector('.presenter .stage')?.textContent ?? '')
  const showBefore = await shown()
  await bothRefused('during a slide show', SHOW, false)
  const changes = [
    ['run_commands', { label: 'During the show', commands: [{ id: 'objects.add', params: { slideId, objects: [box('ADDED-DURING-SHOW')] } }] }],
    ['undo', {}],
    ['add_image', { slideId, data: PNG, mime: 'image/png', name: 'dot' }],
    ['select', { slideId, ids: [] }]
  ]
  for (const [tool, args] of changes) {
    r = await call(tool, args)
    t.equal(`during a slide show: ${tool} is refused`, [r.isError === true, textOf(r)], [true, SHOW])
  }
  await win.waitForTimeout(500)
  t.equal('during a slide show: the audience sees what it saw', await shown(), showBefore)
  for (const tool of ['get_deck', 'get_selection', 'list_commands']) t.ok(`during a slide show: ${tool} (reading) still works`, !(await call(tool)).isError)
  t.ok('during a slide show: get_slide (reading) still works', !(await call('get_slide', { slideId })).isError)
  await win.keyboard.press('Escape')
  t.ok('the show ends', await until(async () => (await win.locator('.presenter .stage').count()) === 0))
  await win.waitForTimeout(400)
  r = await call('run_commands', { label: 'After the show', commands: [{ id: 'objects.add', params: { slideId, objects: [box('Added after the show')] } }] })
  t.ok('after the show: run_commands works again', !r.isError, textOf(r))

  // ---------- links (W15.3)
  await call('get_slide', { slideId })
  for (const link of ['javascript:alert(1)', 'data:text/html,<b>x</b>', 'file:///C:/Windows/win.ini']) {
    r = await call('run_commands', { label: 'A link', commands: [{ id: 'objects.add', params: { slideId, objects: [box('click me', link)] } }] })
    t.equal(`a ${link.split(':')[0]}: link is refused`, [r.isError === true, textOf(r)], [true, `Nothing was changed. Command 1 failed: A link can go to a web page (http or https), an e-mail address (mailto:) or a slide of this presentation ("#" and the slide's id). "${link}" is none of these.`])
  }
  r = await call('run_commands', { label: 'Good links', commands: [{ id: 'objects.add', params: { slideId, objects: [box('web', 'https://example.org'), box('mail', 'mailto:someone@example.org'), box('slide', `#${slideId}`)] } }] })
  t.ok('web, mail and slide links are accepted', !r.isError, textOf(r))

  // ---------- nothing is in the way once the person is not busy
  r = await call('duplicate_presentation', { title: 'A copy' })
  t.ok('not busy: duplicate_presentation works', !r.isError && json(r).open === true, textOf(r))
  r = await call('create_presentation', { title: 'A new one' })
  t.ok('not busy: create_presentation works', !r.isError && json(r).open === true, textOf(r))
  const sample = JSON.parse(readFileSync(join(library, 'Example presentation', 'Example presentation.scistage'), 'utf8'))
  t.ok('the first presentation kept what was typed (the word and the note)', JSON.stringify(sample).includes('half a word') && sample.slides[0].notes === 'a note, half written')

  // ---------- old out-of-rule data: a presentation that already holds such a link goes on working
  const oldDir = join(library, 'Old links')
  mkdirSync(join(oldDir, 'assets'), { recursive: true })
  const oldFile = join(oldDir, 'Old links.scistage')
  const BAD = 'javascript:alert(1)'
  const old = { ...sample, title: 'Old links', slides: [{ ...sample.slides[0], notes: '', components: [{ ...box('old link', BAD), id: 'old-1', rotation: 0, locked: false, hidden: false }, { ...box('plain'), id: 'old-2', layout: { x: 100, y: 600, w: 600, h: 120 }, rotation: 0, locked: false, hidden: false }], beats: [], triggers: [], uses: [] }] }
  writeFileSync(oldFile, JSON.stringify(old))
  await s.stubOpen([oldFile]); await s.menu('open')
  t.ok('a file with an old javascript: link opens', await until(async () => (await openTitle()) === 'Old links', 10000))
  const onDisk = () => JSON.parse(readFileSync(oldFile, 'utf8'))
  const badLinks = (d) => (JSON.stringify(d).match(/javascript:alert\(1\)/g) ?? []).length
  const d0 = json(await call('get_deck'))
  const oldSlide = d0.slides[0].id
  await call('get_slide', { slideId: oldSlide })
  t.equal('opening changed nothing about the link', badLinks(json(await call('get_slide', { slideId: oldSlide }))), 1)
  // By command.
  const steps = [
    ['duplicate the slide', [{ id: 'slides.duplicate', params: { slideId: oldSlide } }]],
    ['move it', [{ id: 'objects.move', params: { slideId: oldSlide, ids: ['old-1'], dx: 20, dy: 0 } }]],
    ['change its size of type', [{ id: 'objects.update', params: { slideId: oldSlide, ids: ['old-1'], patch: [{ path: 'props.fontSize', value: 30 }] } }]],
    ['add it again (copy and paste)', [{ id: 'objects.add', params: { slideId: oldSlide, objects: [box('old link', BAD)] } }]],
    ['group and ungroup', [{ id: 'objects.group', params: { slideId: oldSlide, ids: ['old-1', 'old-2'] } }, { id: 'objects.ungroup', params: { slideId: oldSlide, ids: ['$1.id'] } }]]
  ]
  for (const [name, commands] of steps) {
    await call('get_slide', { slideId: oldSlide })
    r = await call('run_commands', { label: name, commands })
    t.ok(`old link, by command: ${name}`, !r.isError, textOf(r))
  }
  r = await call('undo')
  t.ok('old link, by command: undo', !r.isError, textOf(r))
  await call('get_slide', { slideId: oldSlide })
  r = await call('run_commands', { label: 'A new one', commands: [{ id: 'objects.add', params: { slideId: oldSlide, objects: [box('new', 'javascript:alert(2)')] } }] })
  t.ok('old link: a fresh request for another such link is still refused', r.isError === true && /is none of these/.test(textOf(r)), textOf(r))
  // By hand: none of it goes through Claude's door, and nothing may have changed for it.
  const count = async () => { await win.waitForTimeout(1500); return badLinks(onDisk()) }
  const n0 = await count()
  await win.locator('.thumb').first().click(); await win.waitForTimeout(200)
  // An empty spot of the slide area, so that the keys go to the slide.
  await win.locator('main.canvas').click({ position: { x: 8, y: 8 } }); await win.waitForTimeout(150)
  await win.keyboard.press('Control+a'); await win.keyboard.press('Control+d'); await win.waitForTimeout(200)
  const n1 = await count()
  t.ok('old link, by hand: select all and Ctrl+D copies the objects, links and all', n1 > n0, `${n0} -> ${n1}`)
  await win.keyboard.press('Control+a'); await win.keyboard.press('ArrowRight'); await win.keyboard.press('Control+g'); await win.waitForTimeout(200)
  await win.keyboard.press('Control+Shift+g'); await win.waitForTimeout(200)
  t.equal('old link, by hand: select all, arrow key, group, ungroup keep them', await count(), n1)
  await s.menu('duplicateSlide'); await win.waitForTimeout(300)
  const n2 = await count()
  t.ok('old link, by hand: Duplicate slide', n2 > n1, `${n1} -> ${n2}`)
  await s.menu('undo'); await win.waitForTimeout(200)
  t.equal('old link, by hand: undo', await count(), n1)
  await s.menu('redo'); await win.waitForTimeout(200)
  t.equal('old link, by hand: redo', await count(), n2)
  t.equal('no errors in the editor', s.errors, [])
} finally {
  await client.close().catch(() => undefined)
  await s.close()
}
t.finish()

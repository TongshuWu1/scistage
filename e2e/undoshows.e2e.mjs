// W8 (design/fixes-area-1.md, audit F1): the person's own Undo and Redo show what they changed. After a step the
// editor is on the slide that changed (not when the current one changed, or none) with what came back selected,
// the current slide is followed by id, and the status bar says "Undid: …" / "Redid: …". Claude's undo tool does
// not move the person's view.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp, root } from './helpers.mjs'

const t = checker('undoshows')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-undoshows-'))
writeFileSync(join(userData, 'settings.json'), JSON.stringify({ aiAccess: true }))
const s = await launchApp({}, { library, userData })
const { win } = s
const file = join(library, 'Example presentation', 'Example presentation.scistage')
const read = () => JSON.parse(readFileSync(file, 'utf8'))
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const wait = (ms) => win.waitForTimeout(ms)
const thumb = (i) => win.locator('.thumb').nth(i)
/** The slide shown, by its title (ids do not show on screen). */
const shown = () => win.locator('.thumb.active').getAttribute('aria-label')
const selectedIds = () => win.locator('main.canvas .comp.editable').evaluateAll((els) => {
  const boxes = [...document.querySelectorAll('main.canvas .overlay .selection:not(.handles)')].map((b) => b.getBoundingClientRect())
  return els.filter((e) => { const r = e.getBoundingClientRect(); return boxes.some((b) => Math.abs(b.left - r.left) < 2 && Math.abs(b.top - r.top) < 2 && Math.abs(b.width - r.width) < 2) }).map((e) => e.dataset.id)
})
const status = () => win.locator('footer.status').innerText()
const centre = async (sel) => { const b = await win.locator(sel).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2] }
const slideIds = () => read().slides.map((x) => x.id)

// ---------- delete on slide 2, go to slide 3, undo: back on slide 2 with the equation selected
await thumb(1).click(); await wait(300)
await win.mouse.click(...(await centre('main.canvas .comp[data-id="eq-1"]'))); await wait(150)
await win.keyboard.press('Delete')
await until(() => !read().slides[1].components.some((c) => c.id === 'eq-1'))
await thumb(2).click(); await wait(300)
await win.keyboard.press('Control+z')
t.ok('undo: the equation is back', await until(() => read().slides[1].components.some((c) => c.id === 'eq-1')))
t.equal('undo: the editor went to slide 2 and selected it', [await shown(), await selectedIds()], ['Slide 2', ['eq-1']])
t.match('undo: the status bar says what was undone', await status(), /Undid: Delete/)
await thumb(2).click(); await wait(300)
await win.keyboard.press('Control+y')
t.ok('redo: deleted again', await until(() => !read().slides[1].components.some((c) => c.id === 'eq-1')))
t.equal('redo: the editor shows slide 2, with nothing to select', [await shown(), await selectedIds()], ['Slide 2', []])
t.match('redo: the status bar says what was redone', await status(), /Redid: Delete/)
await win.keyboard.press('Control+z'); await until(() => read().slides[1].components.some((c) => c.id === 'eq-1'))

// ---------- two objects come back: both selected; a change on the current slide does not jump
await win.keyboard.press('Escape')
await win.mouse.click(...(await centre('main.canvas .comp[data-id="eq-1"]')))
await win.keyboard.down('Shift'); await win.mouse.click(...(await centre('main.canvas .comp[data-id="text-6"]'))); await win.keyboard.up('Shift')
await win.keyboard.press('Delete')
await until(() => read().slides[1].components.length === 2)
await win.keyboard.press('Control+z')
t.ok('two objects back', await until(() => read().slides[1].components.length === 4))
t.equal('…both selected, still on slide 2', [await shown(), (await selectedIds()).sort()], ['Slide 2', ['eq-1', 'text-6']])

// ---------- a slide delete: undo lands on the restored slide; redo shows where it was
const ids = slideIds()
await thumb(1).click({ button: 'right' }); await wait(200)
await win.getByRole('menuitem', { name: 'Delete slide' }).click()
await until(() => read().slides.length === 2)
await thumb(0).click(); await wait(300)
await win.keyboard.press('Control+z')
t.ok('undo of Delete slide: the slide is back', await until(() => read().slides.length === 3))
t.equal('…and the editor is on it', await shown(), 'Slide 2')
t.equal('…with nothing selected', await selectedIds(), [])

// ---------- a slide move then undo: the editor stays on the same slide (by id), wherever it went
await thumb(0).click({ button: 'right' }); await wait(200)
await win.getByRole('menuitem', { name: 'Move down' }).click()
t.ok('slide 1 moved down: the editor follows it to place 2', await until(async () => read().slides[1].id === ids[0] && (await shown()) === 'Slide 2'))
await win.keyboard.press('Control+z')
t.ok('undo of the move: the order is back', await until(() => read().slides[0].id === ids[0]))
t.equal('…and the editor is still on that slide, now at place 1 (not on whatever is at place 2)', await shown(), 'Slide 1')

// ---------- a deck-wide change does not jump
await thumb(2).click(); await wait(300)
await win.locator('.props [role=tablist]').getByRole('tab', { name: 'Presentation', exact: true }).click()
await win.getByLabel('Footer text').fill('Robotics'); await wait(300)
await until(() => read().footer.text === 'Robotics')
await win.locator('main.canvas').click({ position: { x: 5, y: 5 } }); await wait(100)
await win.keyboard.press('Control+z')
t.ok('undo of a footer change', await until(() => read().footer.text !== 'Robotics'))
t.equal('…stays on slide 3', await shown(), 'Slide 3')

// ---------- undo inside an open text box never jumps
await thumb(1).click(); await wait(300)
await win.mouse.dblclick(...(await centre('main.canvas .comp[data-id="text-5"]'))); await wait(300)
await win.keyboard.type(' x')
await win.keyboard.press('Control+z'); await wait(200)
t.equal('Ctrl+Z while typing undoes the typing, the view stays', [await shown(), await win.evaluate(() => document.activeElement?.isContentEditable === true)], ['Slide 2', true])
await win.keyboard.press('Escape'); await wait(300)

// ---------- Claude's undo tool does not move the person's view
const transport = new StdioClientTransport({ command: createRequire(import.meta.url)('electron'), args: [join(root, 'resources', 'mcp', 'scistage-mcp.js')], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SCISTAGE_MCP_DIR: join(userData, 'mcp') }, stderr: 'inherit' })
const client = new Client({ name: 'scistage-e2e', version: '1.0.0' })
await client.connect(transport)
const call = (name, args = {}) => client.callTool({ name, arguments: args })
const s1 = read().slides[0].id
let r = await call('run_commands', { label: 'Retitle', commands: [{ id: 'slides.set', params: { slideId: s1, notes: 'From Claude' } }] })
t.ok('Claude changes slide 1', !r.isError && (await until(() => read().slides[0].notes === 'From Claude')))
await thumb(2).click(); await wait(300)
r = await call('undo')
t.ok('Claude undoes it', !r.isError && (await until(() => read().slides[0].notes !== 'From Claude')))
await wait(300)
t.equal('…and the person is still on slide 3', await shown(), 'Slide 3')
await client.close()

// ---------- many undos at once: each press undoes exactly one step (design check on PR 91). The menu sends one
// IPC message per press; 20 sent in one go all arrive before React renders, which is the held-key case.
const comps = () => win.locator('main.canvas .comp').count()
await win.locator('main.canvas .comp').first().click(); await wait(200)
const base = await comps()
const footerBefore = read().footer.text
for (let i = 1; i <= 20; i++) { await win.keyboard.press('Control+d'); await until(async () => (await comps()) === base + i, 2000) }
t.equal('20 duplicates made', await comps(), base + 20)
const burst = (action) => s.app.evaluate(({ BrowserWindow }, a) => { const w = BrowserWindow.getAllWindows()[0]; for (let i = 0; i < 20; i++) w.webContents.send('menu:action', a) }, action)
await burst('undo'); await wait(1500)
t.equal('20 undos sent at once undo exactly the 20 duplicates', [await comps(), read().footer.text], [base, footerBefore])
await burst('redo'); await wait(1500)
t.equal('20 redos sent at once redo exactly 20', await comps(), base + 20)
for (let i = 0; i < 20; i++) await win.keyboard.press('Control+z')
await wait(1500)
t.equal('20 Ctrl+Z pressed with no waits undo exactly 20', [await comps(), read().footer.text], [base, footerBefore])
for (let i = 0; i < 20; i++) await win.keyboard.press('Control+y')
await wait(1500)
t.equal('20 Ctrl+Y pressed with no waits redo exactly 20', await comps(), base + 20)

t.equal('no errors in the console', s.errors, [])
await s.close()
t.finish()

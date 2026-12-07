// Presentations on disk (spec T, stage 1): the Home screen, New without a folder dialog, renaming,
// autosave, changes made outside SciStage, read-only folders, older projects and closing.
import { execFileSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, fixture, launchApp, outputDir } from './helpers.mjs'

const t = checker('home')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-home-'))
const start = (opts = {}) => launchApp({}, { userData, library, home: true, ...opts })
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
/** Wait until `fn` holds, at most `ms`. Returns whether it did. */
const until = async (fn, ms = 2500) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const cards = (win) => win.locator('.home-card:not(.home-start)').evaluateAll((els) => els.map((e) => e.dataset.name))
const chip = (win) => win.locator('.topbar .ui-chip').innerText()

let s = await start()
let { win } = s

// ---------- 1. first run
t.equal('first run: no presentations listed', await cards(win), [])
t.match('first run: a welcome in the middle that says what to do', await win.locator('.home-first h2').innerText(), /Make your first presentation/)
t.match('wordmark font is Space Grotesk', await win.evaluate(() => getComputedStyle(document.querySelector('.wordmark')).fontFamily), /Space Grotesk/)
t.equal('first run: nothing on disk yet', readdirSync(library), [])
t.equal('window title on Home', await s.title(), 'SciStage')
await win.screenshot({ path: join(outputDir, 'home-first-run.png') })

// ---------- 2. New presentation: a folder at once, no dialog, and the title ready to type
await win.getByRole('button', { name: 'New presentation' }).click()
await win.waitForSelector('.thumb')
const untitled = join(library, 'Untitled presentation')
t.ok('new: folder and file exist', existsSync(join(untitled, 'Untitled presentation.scistage')))
t.ok('new: assets folder exists', existsSync(join(untitled, 'assets')))
t.equal('new: title is selected for typing', await win.evaluate(() => { const el = document.activeElement; return [el.className, el.value, el.selectionStart, el.selectionEnd] }), ['deck-title-edit', 'Untitled presentation', 0, 21])
await win.keyboard.type('RL guest: lecture?')
await win.keyboard.press('Enter')
const dir = join(library, 'RL guest lecture')
const file = join(dir, 'RL guest lecture.scistage')
t.ok('rename: folder and file follow the title, without characters Windows refuses', await until(() => existsSync(file)))
t.ok('rename: the old folder is gone', !existsSync(untitled))
t.ok('rename: the title is written to the file', await until(() => read(file).title === 'RL guest: lecture?'))
t.equal('window title', await s.title(), 'RL guest: lecture? — SciStage')

// ---------- 3. autosave: nothing is pressed
const before = readFileSync(file, 'utf8')
await s.menu('addText')
await win.waitForSelector('.rt-mount .rt')
await win.waitForTimeout(300)
await win.keyboard.type('typed and still open')
t.ok('autosave: text is on disk within 2 s while its box is still open', await until(() => readFileSync(file, 'utf8').includes('typed and still open'), 2000))
t.ok('autosave: the box is still being edited', await win.locator('.rt-mount .rt').count() === 1)
t.ok('autosave: the file changed', readFileSync(file, 'utf8') !== before)
await win.keyboard.press('Escape')
t.ok('chip says Saved', await until(async () => (await chip(win)) === 'Saved'))
await s.stubOpen([fixture('photo.png')]); await s.menu('addImage'); await win.waitForSelector('main.canvas .comp img')
t.ok('a picture goes straight into the presentation folder', await until(() => readdirSync(join(dir, 'assets')).length === 1))
t.ok('the picture is in the file within 2 s', await until(() => readFileSync(file, 'utf8').includes('assets/'), 2000))
t.ok('a thumbnail for Home is drawn', await until(() => existsSync(join(dir, '.scistage', 'thumb.png')), 15000))
const thumb = await s.pixels(join(dir, '.scistage', 'thumb.png'), [[5, 5]])
t.equal('thumbnail size', [thumb.width, thumb.height], [480, 270])
t.ok('a session mark is kept while open', readFileSync(join(dir, '.scistage', 'session.lock'), 'utf8') === String(await s.app.evaluate(() => process.pid)))
t.equal('nothing was put in a temp asset folder or asked', await s.asked(), [])

// ---------- 8. changed outside SciStage
const versions = join(dir, '.scistage', 'versions')
/** The automatic versions, newest first: why each was kept, and the text of its file. */
const autos = () => read(join(versions, 'index.json')).versions.filter((v) => v.kind === 'auto').map((v) => ({ reason: v.reason, text: readFileSync(join(versions, v.file), 'utf8') }))
const outside = (marker) => { const d = read(file); d.slides[0].notes = marker; writeFileSync(file, JSON.stringify(d, null, 2)) }
await win.waitForTimeout(1100)
outside('THEIR NOTES 1')
await s.menu('addEquation'); await win.waitForTimeout(200); await win.keyboard.press('Escape')
t.ok('outside change: a banner asks', await until(async () => /changed outside SciStage/.test(await win.locator('.ui-banner').innerText())))
t.equal('outside change: their file is not overwritten', read(file).slides[0].notes, 'THEIR NOTES 1')
t.equal('outside change: chip', await chip(win), 'Not saved')
await win.getByRole('button', { name: 'Keep mine' }).click()
t.ok('keep mine: my deck is written', await until(() => read(file).slides[0].notes !== 'THEIR NOTES 1' && read(file).slides[0].components.some((c) => c.type === 'latex')))
t.equal('keep mine: their version was kept', autos().filter((v) => v.reason === 'changed outside SciStage').map((v) => JSON.parse(v.text).slides[0].notes), ['THEIR NOTES 1'])
t.ok('keep mine: banner gone, saved', await until(async () => (await win.locator('.ui-banner').count()) === 0 && (await chip(win)) === 'Saved'))
const mineCount = read(file).slides[0].components.length
await win.waitForTimeout(1100)
outside('THEIR NOTES 2')
await s.menu('addText'); await win.waitForSelector('.rt-mount .rt'); await win.waitForTimeout(300); await win.keyboard.type('MINE ONLY'); await win.keyboard.press('Escape')
await win.getByRole('button', { name: 'Load their version' }).waitFor()
await win.getByRole('button', { name: 'Load their version' }).click()
t.ok('load theirs: the editor shows their notes', await until(async () => (await win.locator('.notes-pane textarea').inputValue()) === 'THEIR NOTES 2'))
t.equal('load theirs: the file is theirs', [read(file).slides[0].notes, read(file).slides[0].components.length], ['THEIR NOTES 2', mineCount])
t.ok('load theirs: my version was kept', autos().some((v) => v.reason === 'before loading a change made outside SciStage' && v.text.includes('MINE ONLY')))
t.equal('automatic versions so far, newest first', autos().map((v) => v.reason), ['before loading a change made outside SciStage', 'changed outside SciStage', 'opened'])
t.ok('the first one is the presentation as it was when opened', JSON.parse(autos().at(-1).text).title === 'Untitled presentation')

// ---------- closing writes the last changes, without asking
await s.menu('addText'); await win.waitForSelector('.rt-mount .rt'); await win.waitForTimeout(300); await win.keyboard.type('LAST WORDS')
const exited = new Promise((r) => s.app.process().once('exit', r))
await s.closeWindow()
await exited
t.ok('close: text typed just before closing is in the file', readFileSync(file, 'utf8').includes('LAST WORDS'))
t.ok('close: the session mark is removed', !existsSync(join(dir, '.scistage', 'session.lock')))
t.ok('close: no leftover temp files', readdirSync(dir).every((n) => !n.includes('.tmp-')))

// ---------- Home lists it; a second presentation; missing ones
s = await start(); win = s.win
t.equal('home: the presentation is listed', await cards(win), ['RL guest lecture'])
t.ok('home: its card shows the thumbnail', await win.locator('.home-card[data-name="RL guest lecture"] img').count() === 1)
t.match('home: card line', await win.locator('.home-card[data-name="RL guest lecture"] .home-card-line').innerText(), /^Edited (just now|\d+ minutes? ago)$/)
await win.click('[data-start="sample"]'); await win.waitForSelector('.thumb')
t.ok('sample: opened as a new copy on disk', existsSync(join(library, 'Example presentation', 'Example presentation.scistage')))
t.equal('sample: the title is not put in rename mode', await win.locator('.deck-title-edit').count(), 0)
await s.clickMenu(['File', 'Close Presentation'])
await win.waitForSelector('.home')
t.equal('close presentation: back on Home, newest first', await cards(win), ['Example presentation', 'RL guest lecture'])
t.equal('open recent menu lists both', await s.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items[0].submenu.items.find((i) => i.label === 'Open Recent').submenu.items.map((i) => i.label)), ['Example presentation', 'RL guest lecture'])
// pin
await win.locator('.home-card[data-name="RL guest lecture"]').click({ button: 'right' })
await win.getByRole('menuitem', { name: 'Pin' }).click()
t.ok('pin: a Pinned section holds it', await until(async () => (await win.locator('section[aria-label="Pinned"] .home-card').evaluateAll((els) => els.map((e) => e.dataset.name))).join() === 'RL guest lecture'))
await win.screenshot({ path: join(outputDir, 'home-recent.png') })
// 10. missing
rmSync(join(library, 'Example presentation'), { recursive: true })
await s.close()
s = await start(); win = s.win
t.match('missing: the card says so', await win.locator('.home-card.missing').innerText(), /Can.t find this presentation/)
await win.locator('.home-card.missing').getByRole('button', { name: 'Remove from list' }).click()
t.ok('missing: removed from the list', await until(async () => (await cards(win)).join() === 'RL guest lecture'))

// ---------- crash check: the app is ended without closing
await win.locator('.home-card[data-name="RL guest lecture"]').click(); await win.waitForSelector('.thumb')
t.equal('normal reopen: no crash message', await win.locator('.ui-toast').count(), 0)
await s.menu('addText'); await win.waitForSelector('.rt-mount .rt'); await win.waitForTimeout(300); await win.keyboard.type('BEFORE THE CRASH')
await until(() => readFileSync(file, 'utf8').includes('BEFORE THE CRASH'))
s.app.process().kill('SIGKILL')
await new Promise((r) => setTimeout(r, 500))
s = await start(); win = s.win
await win.locator('.home-card[data-name="RL guest lecture"]').click(); await win.waitForSelector('.thumb')
t.match('after a crash: a message says the work was autosaved', await win.locator('.ui-toast').innerText().catch(() => ''), /closed unexpectedly last time/)
t.ok('after a crash: the text typed before it is there', await win.locator('.thumb').first().innerText().then(() => readFileSync(file, 'utf8').includes('BEFORE THE CRASH')))

// ---------- a rename that the system refuses: the title changes now, the folder follows later
{
  // Nothing can be renamed inside a folder that cannot be written (for root: one marked immutable).
  const refuse = (on) => { if (process.getuid?.() === 0) { try { execFileSync('chattr', [on ? '+i' : '-i', library]) } catch { /* no chattr here */ } } else chmodSync(library, on ? 0o555 : 0o755) }
  refuse(true)
  try {
    await win.locator('.deck-title').click(); await win.keyboard.type('Renamed later'); await win.keyboard.press('Enter')
    t.ok('refused rename: the title changes and is saved', await until(() => read(file).title === 'Renamed later'))
    t.ok('refused rename: no error is shown, the folder keeps its name', existsSync(file) && !(await win.locator('.status .error').count()))
    s.app.process().kill('SIGKILL'); await new Promise((r) => setTimeout(r, 500))
  } finally {
    refuse(false)
  }
  s = await start(); win = s.win
  await win.locator('.home-card[data-name="RL guest lecture"]').click(); await win.waitForSelector('.thumb')
  const later = join(library, 'Renamed later', 'Renamed later.scistage')
  t.ok('refused rename: done when the presentation is next opened', existsSync(later) && !existsSync(dir))
  t.ok('refused rename: its picture still shows', await until(() => win.evaluate(() => { const i = document.querySelector('main.canvas .comp img'); return !!i && i.naturalWidth > 0 })))
  // Back to the old name, for the rest of this test.
  await win.locator('.deck-title').click(); await win.keyboard.type('RL guest: lecture?'); await win.keyboard.press('Enter')
  t.ok('rename back', await until(() => existsSync(file) && read(file).title === 'RL guest: lecture?'))
}

// ---------- 11. an older project.json folder
const old = join(library, 'Old talk')
mkdirSync(old)
cpSync(file, join(old, 'project.json'))
cpSync(join(dir, 'assets'), join(old, 'assets'), { recursive: true })
await s.stubOpen([join(old, 'project.json')]); await s.menu('open')
t.ok('older project: opens', await until(async () => (await s.title()).length > 0 && existsSync(join(old, 'Old talk.scistage')), 8000))
t.equal('older project: project.json is kept under another name', readdirSync(old).filter((n) => n.startsWith('project')), ['project.json.old'])
t.ok('older project: the status bar explains', await until(async () => /Old talk\.scistage/.test(await s.status()), 8000))
t.ok('older project: its picture shows', await until(() => win.evaluate(() => { const i = document.querySelector('main.canvas .comp img'); return !!i && i.naturalWidth > 0 })))

// ---------- 9. a read-only folder
const ro = join(library, 'Read only talk')
mkdirSync(ro)
cpSync(file, join(ro, 'Read only talk.scistage'))
cpSync(join(dir, 'assets'), join(ro, 'assets'), { recursive: true })
const roFile = join(ro, 'Read only talk.scistage')
// Tests may run as root, which ignores file permissions; there the "immutable" mark does the same job.
const immutable = (on) => { if (process.getuid?.() === 0) for (const p of [roFile, ro]) { try { execFileSync('chattr', [on ? '+i' : '-i', p]) } catch { /* no chattr here */ } } }
const lock = (on) => {
  if (!on) immutable(false)
  chmodSync(roFile, on ? 0o444 : 0o644)
  chmodSync(ro, on ? 0o555 : 0o755)
  if (on) immutable(true)
}
lock(true)
try {
  await s.stubOpen([join(ro, 'Read only talk.scistage')]); await s.menu('open')
  t.ok('read-only: a banner says so', await until(async () => /read-only here/.test(await win.locator('.ui-banner').innerText()), 8000))
  t.equal('read-only: chip', await chip(win), 'Read-only')
  await s.menu('addText'); await win.waitForSelector('.rt-mount .rt'); await win.waitForTimeout(300); await win.keyboard.type('ONLY IN THE COPY'); await win.keyboard.press('Escape')
  t.ok('read-only: editing is allowed, and the chip says it is not saved', await until(async () => /changes not saved/.test(await chip(win))))
  t.equal('read-only: nothing was written into the folder', readdirSync(ro).sort(), ['Read only talk.scistage', 'assets'])
  await win.getByRole('button', { name: /Save a copy to Documents/ }).click()
  await win.getByRole('button', { name: 'Open the copy' }).click()
  // The copy is named after the presentation's title, and that name is taken, so it gets a 2.
  const copy = join(library, 'RL guest lecture 2', 'RL guest lecture 2.scistage')
  t.ok('read-only: the copy is made in the library and opened', await until(async () => existsSync(copy) && (await win.locator('.ui-banner').count()) === 0, 8000))
  t.ok('read-only: the copy has the edit and its picture', readFileSync(copy, 'utf8').includes('ONLY IN THE COPY') && readdirSync(join(library, 'RL guest lecture 2', 'assets')).length === 1)
  t.ok('read-only: the copy has no version history', !existsSync(join(library, 'RL guest lecture 2', '.scistage', 'versions')))
} finally {
  lock(false)
}

// ---------- a write that fails: the work stays, the chip warns, closing asks
const copyDir = join(library, 'RL guest lecture 2')
await win.waitForTimeout(300)
const moved = copyDir + ' moved'
cpSync(copyDir, moved, { recursive: true }); rmSync(copyDir, { recursive: true })
await s.menu('addEquation'); await win.waitForTimeout(200); await win.keyboard.press('Escape')
t.ok('failed write: chip says Not saved', await until(async () => (await chip(win)) === 'Not saved', 4000))
await s.closeWindow()
t.ok('failed write: closing asks in the page', await until(async () => /aren.t saved/.test(await win.locator('.ui-dialog').innerText())))
t.equal('failed write: the choices', await win.locator('.ui-dialog-actions button').allInnerTexts(), ['Save a copy…', 'Close anyway', 'Keep editing'])
await win.getByRole('button', { name: 'Keep editing' }).click()
t.ok('failed write: the window stays open', await win.locator('.thumb').count() > 0)
// The folder comes back: the next try succeeds by itself.
cpSync(moved, copyDir, { recursive: true })
t.ok('failed write: it keeps trying and recovers', await until(async () => (await chip(win)) === 'Saved', 15000))
t.ok('failed write: the equation is in the file', readFileSync(join(copyDir, 'RL guest lecture 2.scistage'), 'utf8').includes('"latex"'))

t.equal('no errors on the page', s.errors, [])

// ---------- an error on the page: a plain message, nothing more is written, Reload brings the work back
const live = join(copyDir, 'RL guest lecture 2.scistage')
const good = readFileSync(live, 'utf8')
// Break the page's own code on its next redraw, the way a bug would: drawing the slide list (a callback that takes the slide and its number) fails.
await win.evaluate(() => { const map = Array.prototype.map; Array.prototype.map = function (...a) { if (this.length && this[0]?.components && a[0]?.length === 2) throw new Error("test: broken redraw"); return map.apply(this, a) } })
await s.menu('addEquation')
t.ok('error: a message is shown instead of a blank window', await until(async () => /Something went wrong\. Your work up to a few seconds ago is saved\./.test((await win.locator('.crash').innerText()).replace(/\s+/g, ' '))))
await win.waitForTimeout(1500)
t.ok('error: nothing is written after it', readFileSync(live, 'utf8') === good)
await win.getByRole('button', { name: 'Reload' }).click()
t.ok('error: Reload returns to the presentation', await until(async () => (await win.locator('.thumb').count()) > 0 && (await win.locator('.deck-title').innerText()) === 'RL guest lecture 2', 8000))
await s.menu('addEquation'); await win.waitForTimeout(200); await win.keyboard.press('Escape')
t.ok('error: after Reload, autosave works again', await until(() => readFileSync(live, 'utf8') !== good, 3000))
const closed = new Promise((r) => s.app.process().once('exit', r))
await s.closeWindow()
t.ok('after Reload the window still closes normally', await Promise.race([closed.then(() => true), new Promise((r) => setTimeout(() => r(false), 8000))]))
await s.close()
t.finish()

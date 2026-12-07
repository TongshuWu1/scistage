// Starting with a file (spec T1): what a double-click in Explorer or the jump list does.
// The app opens that presentation instead of Home, and a second start hands its file to the running app.
import { spawn } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp, root } from './helpers.mjs'

const t = checker('launch')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-launchdata-'))
const until = async (fn, ms = 6000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
/** Start the program a second time, as Windows does for a double-clicked file, and wait until that start has ended. */
const startAgain = (args, cwd = root) =>
  new Promise((done) => {
    const packed = process.env.SCISTAGE_APP
    const exe = packed ?? createRequire(import.meta.url)('electron')
    const all = [...(packed ? [] : [root]), '--no-sandbox', `--user-data-dir=${userData}`, ...args]
    const child = spawn(exe, all, { cwd, env: { ...process.env, SCISTAGE_LIBRARY_DIR: library }, stdio: 'ignore' })
    const timer = setTimeout(() => { child.kill('SIGKILL'); done('still running') }, 15000)
    child.on('exit', () => { clearTimeout(timer); done('ended') })
  })

// Two presentations on disk: the sample, and a copy of it with another name, outside the library.
let s = await launchApp({}, { userData, library })
await s.win.waitForTimeout(300)
await s.closeWindow()
await s.app.waitForEvent('close').catch(() => undefined)
const first = join(library, 'Example presentation', 'Example presentation.scistage')
const elsewhere = mkdtempSync(join(tmpdir(), 'scistage-usb-'))
cpSync(join(library, 'Example presentation'), join(elsewhere, 'Other talk'), { recursive: true })
renameSync(join(elsewhere, 'Other talk', 'Example presentation.scistage'), join(elsewhere, 'Other talk', 'Other talk.scistage'))
const second = join(elsewhere, 'Other talk', 'Other talk.scistage')
writeFileSync(second, readFileSync(second, 'utf8').replace('"title": "Example presentation"', '"title": "Other talk"'))
t.ok('setup: the copy has its own title', readFileSync(second, 'utf8').includes('"title": "Other talk"'))

// ---------- started with a file: it opens, Home is not shown
s = await launchApp({}, { userData, library, home: true, args: [first] })
let { win } = s
t.ok('start with a file: the editor shows, not Home', (await win.locator('.thumb').count()) > 0 && (await win.locator('.home').count()) === 0)
t.equal('start with a file: the right presentation', await win.locator('.deck-title').innerText(), 'Example presentation')
t.match('start with a file: window title', await s.title(), /^Example presentation — SciStage$/)

// ---------- a second start with another file: the running app switches to it, after saving
await s.menu('addText'); await win.waitForSelector('.rt-mount .rt'); await win.waitForTimeout(300); await win.keyboard.type('TYPED JUST BEFORE')
t.equal('second start: that start ends by itself', await startAgain([second]), 'ended')
t.ok('second start: the running app shows the other presentation', await until(async () => (await win.locator('.deck-title').innerText()) === 'Other talk'))
t.ok('second start: what was being typed in the first one is on disk', await until(() => readFileSync(first, 'utf8').includes('TYPED JUST BEFORE')))
t.ok('second start: the other file is unchanged by it', !readFileSync(second, 'utf8').includes('TYPED JUST BEFORE'))
const windows = await s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length)
t.equal('second start: still one window', windows, 1)

// ---------- a relative path is read from the folder the second start ran in
t.equal('relative path: that start ends', await startAgain(['Example presentation.scistage'], join(library, 'Example presentation')), 'ended')
t.ok('relative path: opens', await until(async () => (await win.locator('.deck-title').innerText()) === 'Example presentation'))
t.ok('relative path: the text typed earlier is there', (await win.locator('main.canvas .canvas-stage').innerText()).includes('TYPED JUST BEFORE'))

// ---------- a second start without a file changes nothing
t.equal('no file: that start ends', await startAgain([]), 'ended')
await win.waitForTimeout(500)
t.equal('no file: the same presentation stays open', await win.locator('.deck-title').innerText(), 'Example presentation')

// ---------- a file that is not there: the running app says so and keeps what is open
t.equal('missing file: that start ends', await startAgain([join(elsewhere, 'Gone', 'Gone.scistage')]), 'ended')
t.ok('missing file: an error in the status bar', await until(async () => /Can't find this presentation/.test(await s.status())))
t.equal('missing file: the open presentation stays', await win.locator('.deck-title').innerText(), 'Example presentation')
t.equal('no errors in the page', s.errors, [])
await s.closeWindow()
await s.app.waitForEvent('close').catch(() => undefined)

// ---------- started with a file that is not there: Home, with the reason
s = await launchApp({}, { userData, library, home: true, args: [join(elsewhere, 'Gone', 'Gone.scistage')] })
win = s.win
t.ok('start with a missing file: Home shows', (await win.locator('.home').count()) === 1)
t.match('start with a missing file: Home says why', await win.locator('.home').innerText(), /Can't find this presentation/)
// The recent list has both, the one outside the library too.
t.ok('recent: both presentations are listed', await until(async () => (await win.locator('.home-card[data-name="Other talk"]').count()) === 1 && (await win.locator('.home-card[data-name="Example presentation"]').count()) === 1))
await s.close()
t.finish()

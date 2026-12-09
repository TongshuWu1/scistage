// The Home screen's library (spec T, stage 2): folders, search, list view, rename, duplicate, move,
// the Recycle Bin, and presentations that went missing.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp, outputDir } from './helpers.mjs'

const t = checker('library')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-libdata-'))
const bin = mkdtempSync(join(tmpdir(), 'scistage-bin-'))
const until = async (fn, ms = 4000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const start = async () => {
  const s = await launchApp({}, { userData, library, home: true })
  // The Recycle Bin and Explorer are the system's: here a folder stands in for the bin, and "show" is only noted.
  await s.app.evaluate(({ shell }, bin) => {
    const fs = process.mainModule.require('node:fs'), path = process.mainModule.require('node:path')
    globalThis.__shown = []
    shell.trashItem = async (p) => fs.renameSync(p, path.join(bin, path.basename(p)))
    shell.showItemInFolder = (p) => void globalThis.__shown.push(p)
  }, bin)
  return s
}
let s = await start()
let { win } = s
const cards = (scope = '') => win.locator(`${scope} .home-card:not(.home-start)`).evaluateAll((els) => els.map((e) => e.dataset.name))
const tree = () => win.locator('.home-side [data-folder]').evaluateAll((els) => els.map((e) => e.dataset.folder))
const menuClick = (name) => win.getByRole('menuitem', { name, exact: true }).click()
const nameDialog = async (text, button) => { await win.locator('.ui-dialog input').fill(text); await win.getByRole('button', { name: button, exact: true }).click() }
const toHome = async () => { await s.clickMenu(['File', 'Home']); await win.waitForSelector('.home') }

// ---------- folders
t.match('first run: the welcome stands in for the Start heading, above the tiles', await win.locator('section[aria-label="Start"] h2').innerText(), /^Make your first presentation$/)
await win.locator('[data-place="library"]').click({ button: 'right' }); await menuClick('New folder'); await nameDialog('Teaching', 'Create')
t.ok('new folder: on disk', await until(() => existsSync(join(library, 'Teaching'))))
t.ok('new folder: in the sidebar, and shown', await until(async () => (await tree()).join() === 'Teaching' && /Teaching/.test(await win.locator('.home-header h1').innerText())))
t.match('empty folder says so', await win.locator('.home-empty').innerText(), /This folder is empty/)

// ---------- New presentation goes into the folder being shown
await win.getByRole('button', { name: 'New presentation' }).click(); await win.waitForSelector('.thumb')
await win.keyboard.type('Lecture 1'); await win.keyboard.press('Enter')
const lecture = join(library, 'Teaching', 'Lecture 1', 'Lecture 1.scistage')
t.ok('new in folder: made inside it', await until(() => existsSync(lecture)))
t.equal('top bar shows the folder', await win.locator('.deck-folder').innerText(), 'Teaching')
await toHome()
await win.click('[data-start="sample"]'); await win.waitForSelector('.thumb'); await toHome()
t.ok('recent lists both, newest first', await until(async () => (await cards()).join() === 'Example presentation,Lecture 1'))
t.match('card names its folder', await win.locator('.home-card[data-name="Lecture 1"] .home-card-line').innerText(), /· Teaching$/)

// ---------- search and list view
await win.locator('.home-search input').fill('LECT')
t.equal('search: by name, any case', await cards(), ['Lecture 1'])
t.equal('search: the Start tiles step aside', await win.locator('section[aria-label="Start"]').count(), 0)
await win.locator('.home-search input').fill('zzz')
t.match('search: nothing found', await win.locator('.home-empty').innerText(), /zzz/)
await win.locator('.home-search input').fill('')
await win.getByRole('radio', { name: 'List' }).click()
t.equal('list view: one row each, with folder', await win.locator('.home-list tbody tr').evaluateAll((rows) => rows.map((r) => [...r.querySelectorAll('td')].slice(0, 2).map((c) => c.innerText.trim()))), [['Example presentation', 'Library'], ['Lecture 1', 'Teaching']])
await win.screenshot({ path: join(outputDir, 'home-list.png') })
await s.close(); s = await start(); win = s.win
t.equal('list view is remembered', await win.locator('.home-list').count(), 1)
await win.getByRole('radio', { name: 'Grid' }).click()

// ---------- rename, duplicate, show
await win.locator('.home-card[data-name="Lecture 1"]').click({ button: 'right' }); await menuClick('Rename'); await nameDialog('Lecture: one', 'Rename')
const one = join(library, 'Teaching', 'Lecture one', 'Lecture one.scistage')
t.ok('rename: folder and file', await until(() => existsSync(one) && !existsSync(lecture)))
// The folder and file are renamed first and the title is written after that, so wait for the title rather than read it once.
const titleOf = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')).title } catch { return null } }
await until(() => titleOf(one) === 'Lecture: one')
t.equal('rename: the title in the file follows', titleOf(one), 'Lecture: one')
t.ok('rename: the card follows', await until(async () => (await cards()).includes('Lecture one')))
await win.locator('.home-card[data-name="Lecture one"]').click({ button: 'right' }); await menuClick('Duplicate')
const copy = join(library, 'Teaching', 'Lecture one copy')
t.ok('duplicate: next to the original', await until(() => existsSync(join(copy, 'Lecture one copy.scistage'))))
t.ok('duplicate: no version history, no session mark', !existsSync(join(copy, '.scistage', 'versions')) && !existsSync(join(copy, '.scistage', 'session.lock')))
await win.locator('.home-card[data-name="Lecture one"]').click({ button: 'right' }); await menuClick(process.platform === 'win32' ? 'Show in Explorer' : 'Show in folder')
t.ok('show in Explorer: the file', await until(async () => (await s.app.evaluate(() => globalThis.__shown)).join() === one))

// ---------- the folder view
await win.locator('[data-folder="Teaching"]').click()
t.ok('folder view: its presentations, by name', await until(async () => (await cards()).join() === 'Lecture one,Lecture one copy'))
await win.locator('.home-header').getByRole('button', { name: 'New folder' }).click(); await nameDialog('2026', 'Create')
t.ok('subfolder: on disk and opened', await until(async () => existsSync(join(library, 'Teaching', '2026')) && /Library\s*›\s*Teaching\s*›\s*2026/.test(await win.locator('.home-header h1').innerText())))
await win.locator('.home-header .crumb', { hasText: 'Teaching' }).click()
t.ok('breadcrumb goes up; the subfolder is a tile', await until(async () => (await win.locator('[data-folder-tile]').evaluateAll((els) => els.map((e) => e.dataset.folderTile))).join() === '2026'))
await win.screenshot({ path: join(outputDir, 'home-folder.png') })

// ---------- move: by the menu, and by dragging onto a sidebar folder
await win.locator('.home-card[data-name="Lecture one copy"]').click({ button: 'right' }); await menuClick('Move to folder…')
await win.locator('.home-move').getByRole('option', { name: '2026' }).click()
t.ok('move by menu', await until(() => existsSync(join(library, 'Teaching', '2026', 'Lecture one copy', 'Lecture one copy.scistage')) && !existsSync(copy)))
await win.locator('.home-card[data-name="Lecture one"]').dragTo(win.locator('[data-place="library"]'))
t.ok('move by dragging onto the sidebar', await until(() => existsSync(join(library, 'Lecture one', 'Lecture one.scistage'))))
await win.locator('[data-place="home"]').click()
t.ok('moved presentations stay in Recent, not missing', await until(async () => (await cards()).includes('Lecture one') && (await win.locator('.home-card.missing').count()) === 0))
await win.locator('.home-card[data-name="Lecture one"]').click(); await win.waitForSelector('.thumb')
t.equal('a moved presentation opens', await win.locator('.deck-title').innerText(), 'Lecture: one')
await toHome()

// ---------- renaming a folder keeps what is inside it findable
await win.locator('[data-folder="Teaching"]').click(); await win.locator('[data-folder-tile="2026"]').click()
await win.locator('.home-card[data-name="Lecture one copy"]').click(); await win.waitForSelector('.thumb'); await toHome()
await win.locator('[data-folder="Teaching"]').click({ button: 'right' }); await menuClick('Rename'); await nameDialog('Courses', 'Rename')
t.ok('rename folder: on disk', await until(() => existsSync(join(library, 'Courses', '2026', 'Lecture one copy')) && !existsSync(join(library, 'Teaching'))))
await win.locator('[data-place="home"]').click()
t.ok('rename folder: recent presentations inside it are not lost', await until(async () => (await cards()).includes('Lecture one copy') && (await win.locator('.home-card.missing').count()) === 0))

// ---------- keyboard: arrows, Delete to the Recycle Bin
await win.locator('.home-card[data-name="Lecture one copy"]').focus()
await win.keyboard.press('ArrowRight')
const focused = await win.evaluate(() => document.activeElement?.dataset.name)
t.ok('arrow keys move between cards', focused && focused !== 'Lecture one copy', String(focused))
await win.locator('.home-card[data-name="Example presentation"]').focus(); await win.keyboard.press('Delete')
t.ok('Delete: moved to the Recycle Bin, not deleted', await until(() => existsSync(join(bin, 'Example presentation', 'Example presentation.scistage')) && !existsSync(join(library, 'Example presentation'))))
t.ok('Delete: gone from the list, and a message says where it went', await until(async () => !(await cards()).includes('Example presentation') && (process.platform === 'win32' ? /Recycle Bin/ : /Trash/).test(await win.locator('.ui-toast').innerText())))
await win.locator('[data-folder="Courses"]').click({ button: 'right' }); await menuClick(process.platform === 'win32' ? 'Move to Recycle Bin' : 'Move to Trash')
t.ok('folder to the Recycle Bin, with what is in it', await until(() => existsSync(join(bin, 'Courses', '2026')) && !existsSync(join(library, 'Courses'))))
t.ok('its presentations leave Recent', await until(async () => (await cards()).join() === 'Lecture one'))

// ---------- a presentation that was moved outside SciStage: Locate…
const elsewhere = mkdtempSync(join(tmpdir(), 'scistage-else-'))
renameSync(join(library, 'Lecture one'), join(elsewhere, 'Lecture one'))
await s.close(); s = await start(); win = s.win
t.equal('missing: marked', await win.locator('.home-card.missing').count(), 1)
await s.stubOpen([join(elsewhere, 'Lecture one', 'Lecture one.scistage')])
await win.locator('.home-card.missing').getByRole('button', { name: 'Locate…' }).click()
t.ok('locate: found again', await until(async () => (await win.locator('.home-card.missing').count()) === 0 && (await cards()).join() === 'Lecture one'))
await win.locator('.home-card[data-name="Lecture one"]').click(); await win.waitForSelector('.thumb')
t.equal('locate: it opens from its new place', await win.locator('.deck-title').innerText(), 'Lecture: one')

// ---------- the page cannot reach outside the library
const outside = mkdtempSync(join(tmpdir(), 'scistage-out-'))
mkdirSync(join(outside, 'keep'))
const refused = await win.evaluate(async (p) => [await window.scistage.homeOp('trashFolder', p), await window.scistage.homeOp('newFolder', p, 'x'), await window.scistage.homeOp('trash', p + '/keep/a.scistage'), await window.scistage.homeOp('folder', p)], outside)
t.equal('requests about folders outside the library are refused', refused.map((r) => r?.ok ?? null), [false, false, false, null])
t.equal('and nothing happened there', readdirSync(outside), ['keep'])

t.equal('no errors on the page', s.errors, [])
await s.close()
t.finish()

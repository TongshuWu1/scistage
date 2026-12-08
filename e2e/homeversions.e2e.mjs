// W16 Home and versions (design/fixes-area-1.md; audit design/audit/area-6-home-versions.md).
// I1: clicking the place already shown reloads it and never blanks the view; File > Home works from every Home view.
// I2: a name changed on its way to disk is said, and a clashing title ends the same as its Home name.
// I4: in a version preview the slide's right-click list is greyed. I5: Ctrl+Z right after Restore says why it does nothing.
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp } from './helpers.mjs'

const t = checker('homeversions')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-hv-'))
const s = await launchApp({}, { userData, library })
const { win } = s
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const menuItem = (name) => win.getByRole('menuitem', { name, exact: true })
const typeText = async (text) => { await s.menu('addText'); await win.waitForSelector('.rt-mount .rt'); await win.waitForTimeout(300); await win.keyboard.type(text); await win.keyboard.press('Escape') }
const cards = () => win.locator('.home-card:not(.home-start)').evaluateAll((els) => els.map((e) => e.dataset.name))
const toHome = async () => { await s.clickMenu(['File', 'Home']); await win.waitForSelector('.home') }
const titleIn = (name) => { try { return JSON.parse(readFileSync(join(library, name, `${name}.scistage`), 'utf8')).title } catch { return null } }

// ---------- I4: in a version preview, the slide's right-click list is greyed
await win.keyboard.press('Control+s'); await win.waitForSelector('.saved-version'); await win.keyboard.press('Escape')
await typeText('AFTER V1')
await win.keyboard.press('Control+s'); await win.waitForSelector('.saved-version'); await win.keyboard.press('Escape')
await win.locator('.topbar .chip-button').click(); await win.waitForSelector('.version-row[data-version="V1"]')
await win.locator('.version-row[data-version="V1"]').click()
await until(async () => /^Viewing V1/.test(await win.locator('.ui-banner').innerText()))
await win.locator('.thumb').first().click({ button: 'right' })
await win.waitForSelector('[role=menuitem]')
const greyed = await win.locator('[role=menu] [role=menuitem]').evaluateAll((els) => els.map((e) => [e.textContent.trim().split(/Ctrl/)[0].trim(), e.getAttribute('aria-disabled') === 'true' || e.hasAttribute('disabled')]))
t.ok('I4: previewing V1, every item of the slide list is greyed, Duplicate slide included', greyed.length > 3 && greyed.every(([, off]) => off) && greyed.some(([n]) => n === 'Duplicate slide'), JSON.stringify(greyed))
await win.keyboard.press('Escape')
await win.getByRole('button', { name: 'Back to current' }).click(); await win.waitForTimeout(300)

// ---------- I5: Ctrl+Z right after Restore
await win.locator('.version-row[data-version="V1"]').click({ button: 'right' }); await menuItem('Restore this version').click()
await until(async () => /Restored V1 as V3/.test(await s.status()))
await win.locator('main.canvas .stage').first().click({ position: { x: 5, y: 5 } })
await win.keyboard.press('Control+z')
t.ok('I5: Ctrl+Z right after Restore says why it does nothing', await until(async () => (await s.status()) === 'Restore is not an undo step. The state before it is kept in Versions.'), await s.status())

// ---------- I2 in the editor: a new presentation given the title of an existing one
await toHome()
await win.getByRole('button', { name: 'New presentation' }).click(); await win.waitForSelector('.thumb')
await win.keyboard.type('Example presentation'); await win.keyboard.press('Enter')
t.ok('I2: a title that is taken: the status line says which name was used', await until(async () => (await s.status()) === 'Named “Example presentation 2” because “Example presentation” already exists.'), await s.status())
t.ok('I2: …and the title ends the same as the Home name, in the editor and in the file', await until(async () => (await win.locator('.topbar .deck-title').innerText()).trim() === 'Example presentation 2' && titleIn('Example presentation 2') === 'Example presentation 2'), JSON.stringify([await win.locator('.topbar .deck-title').innerText(), titleIn('Example presentation 2')]))

// ---------- I2 on Home: rename to a name Windows refuses, then to a name that is taken
await toHome()
const rename = async (from, to) => { await win.locator(`.home-card[data-name="${from}"]`).click({ button: 'right' }); await menuItem('Rename').click(); await win.locator('.ui-dialog input').fill(to); await win.getByRole('button', { name: 'Rename', exact: true }).click() }
await until(async () => (await cards()).includes('Example presentation 2'))
await rename('Example presentation 2', 'CON')
t.ok('I2: Home rename to "CON": said in one line', await until(async () => (await win.locator('.ui-toast').innerText()) === 'That name cannot be used on Windows; named “presentation”.'))
await until(async () => (await cards()).includes('presentation'))
await rename('presentation', 'example PRESENTATION')
t.ok('I2: Home rename to a name that is taken (any case): said, and the title in the file takes the same number', await until(async () => (await win.locator('.ui-toast').innerText()) === 'Named “example PRESENTATION 2” because “example PRESENTATION” already exists.' && titleIn('example PRESENTATION 2') === 'example PRESENTATION 2'), JSON.stringify([await win.locator('.ui-toast').innerText().catch(() => ''), titleIn('example PRESENTATION 2')]))

// ---------- I1: the place already shown, clicked again, reloads it
await win.locator('[data-place="library"]').click()
await until(async () => (await cards()).length === 2)
await win.locator('[data-place="library"]').click(); await win.waitForTimeout(600)
t.equal('I1: Library clicked twice: the presentations are still listed', (await cards()).length, 2)
await win.locator('[data-place="library"]').click(); await win.waitForTimeout(600)
t.match('I1: …and a third time, with its heading', await win.locator('.home-header h1').innerText(), /Library/)
await win.locator('[data-place="library"]').click({ button: 'right' }); await menuItem('New folder').click()
await win.locator('.ui-dialog input').fill('Talks'); await win.getByRole('button', { name: 'Create', exact: true }).click()
await until(async () => /Talks/.test(await win.locator('.home-header h1').innerText()))
await win.locator('[data-folder="Talks"]').click(); await win.waitForTimeout(600)
t.match('I1: a folder clicked again still shows itself', [await win.locator('.home-header h1').innerText(), await win.locator('.home-empty').innerText()].join(' | '), /Talks.*\| .*empty/s)
await s.clickMenu(['File', 'Home']); await win.waitForTimeout(400)
t.equal('I1: File > Home from a folder view goes to Home', await win.locator('section[aria-label="Start"]').count(), 1)
await win.locator('[data-place="library"]').click(); await win.waitForTimeout(400)
await s.clickMenu(['File', 'Home']); await win.waitForTimeout(400)
t.equal('I1: …and from the Library view', await win.locator('section[aria-label="Start"]').count(), 1)
t.ok('nothing was lost on disk', existsSync(join(library, 'Example presentation', 'Example presentation.scistage')) && existsSync(join(library, 'example PRESENTATION 2')))

t.equal('no errors in the console', s.errors, [])
await s.close()
t.finish()

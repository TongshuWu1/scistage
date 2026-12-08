// Spec C2: custom control skins. HTML and CSS written by hand, cleaned of anything that could run
// or load, previewed live, and used in the app's slide show and in the exported HTML player.
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checker, launchApp, launchBrowser, outputDir } from './helpers.mjs'

const t = checker('skin')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const outDir = mkdtempSync(join(tmpdir(), 'scistage-skin-'))
const s = await launchApp({}, { library })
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
await s.clickMenu(['View', 'Appearance', 'Dark']).catch(() => undefined)

const HTML = `<div class="k">
  <button data-action="prev">Back</button>
  <span data-show="count"></span>
  <button data-action="next">Forward</button>
  <button data-action="notes">My notes</button>
  <span class="t" data-show="title"></span>
</div>
<script>window.skinRan = 1</script>
<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" onerror="window.skinRan = 2">`
const CSS = `.k { position: fixed; left: 12px; top: 12px; display: flex; gap: 8px; align-items: center; padding: 6px 10px; border-radius: 10px; background: var(--sc-accent); color: white; font: 14px system-ui; }
.sc-hidden .k { opacity: 0; }
@import "https://example.com/x.css";`

// ---------- the dialog
await win.getByRole('tab', { name: 'Slide show', exact: true }).click()
const openCustom = () => win.getByRole('button', { name: /^Custom(…| skin| controls|: edit)/ }).click()
const dialog = win.getByRole('dialog', { name: 'Custom controls' })
const asking = win.getByRole('dialog', { name: 'Discard your changes to the controls?' })
// Closing with nothing changed: no question. With changed code: a question first, so typed code is not lost silently.
await openCustom(); await dialog.waitFor()
await dialog.getByRole('button', { name: 'Cancel' }).click()
t.ok('closing with nothing changed: no question', (await dialog.count()) === 0 && (await asking.count()) === 0)
await openCustom(); await dialog.waitFor()
await dialog.getByLabel('CSS', { exact: true }).fill('.typed { color: red; }')
await dialog.getByRole('button', { name: 'Cancel' }).click()
t.ok('Cancel with changed code asks first', await asking.isVisible())
await asking.getByRole('button', { name: 'Keep editing' }).click()
t.ok('Keep editing: back in the dialog with the typed code', (await asking.count()) === 0 && (await dialog.getByLabel('CSS', { exact: true }).inputValue()) === '.typed { color: red; }')
await win.locator('.ui-scrim').first().click({ position: { x: 3, y: 3 } })
t.ok('a press beside the dialog asks too', await asking.isVisible())
await asking.getByRole('button', { name: 'Discard changes' }).click()
t.ok('Discard changes: the dialog closes and the deck keeps its controls', (await dialog.count()) === 0 && !(existsSync(file) && read().controls?.custom))
await openCustom(); await dialog.waitFor()
t.match('dialog: starts from the Bar style, so the box is not empty', await dialog.getByLabel('HTML', { exact: true }).inputValue(), /data-show="sections"/)
await wait(200); await dialog.screenshot({ path: join(outputDir, 'skin-dialog-bar.png') })
await dialog.getByLabel('HTML', { exact: true }).fill(HTML)
await dialog.getByLabel('CSS', { exact: true }).fill(CSS)
await wait(200)
const said = await dialog.locator('.skin-removed li').allInnerTexts()
t.ok('dialog: says the script was removed', said.includes('Removed 1 script: skins cannot run code'), said.join(' | '))
t.ok('dialog: says the handler was removed', said.some((x) => /event handler/.test(x)), said.join(' | '))
t.ok('dialog: says the @import was removed', said.some((x) => /@import/.test(x)), said.join(' | '))
const preview = dialog.locator('.skin-preview')
t.equal('preview: the skin shows the count', await preview.locator('[data-show="count"]').innerText(), '1 / 3')
t.equal('preview: and the deck title', await preview.locator('[data-show="title"]').innerText(), 'Example presentation')
await preview.getByRole('button', { name: 'Forward' }).click(); await wait(100)
t.equal('preview: its controls work', await preview.locator('[data-show="count"]').innerText(), '2 / 3')
t.equal('preview: the notes button is hidden in the app', await preview.getByRole('button', { name: 'My notes' }).isVisible(), false)
await dialog.screenshot({ path: join(outputDir, 'skin-dialog.png') })
await dialog.getByRole('button', { name: 'Save' }).click()
t.ok('save: the deck uses the custom skin', await until(() => read().controls.style === 'custom'))
const saved = read().controls.custom
t.ok('save: no script, handler or @import in the file', !/script|onerror|@import/i.test(saved.html + saved.css), JSON.stringify(saved))
t.ok('save: the rest of the skin is kept', saved.html.includes('data-action="next"') && saved.css.includes('.sc-hidden .k'))
t.match('save: one undo step', await win.locator('.toolbar button[aria-label^="Undo"]').getAttribute('aria-label'), /Change controls/)

// ---------- the slide show
await win.locator('.thumb').nth(0).click(); await wait(100)
await s.menu('presentCurrent'); await win.waitForSelector('.presenter .stage'); await wait(200)
const size = await win.evaluate(() => [innerWidth, innerHeight])
const where = () => win.locator('.presenter').evaluate((p) => [Number(p.dataset.slide), Number(p.dataset.step)])
t.equal('show: hidden until the mouse moves', await win.locator('[data-controls="custom"] .sc-skin').evaluate((e) => e.classList.contains('sc-hidden')), true)
await win.mouse.move(size[0] / 2, size[1] / 2); await win.mouse.move(size[0] / 2 + 30, size[1] / 2, { steps: 3 }); await wait(250)
t.equal('show: the mouse moves, the skin shows', await win.locator('[data-controls="custom"] .sc-skin').evaluate((e) => e.classList.contains('sc-hidden')), false)
await win.screenshot({ path: join(outputDir, 'skin-show.png') })
await win.locator('[data-controls="custom"]').getByRole('button', { name: 'Forward' }).click(); await wait(200)
t.equal('show: data-action="next" goes one step, not two', await where(), [2, 0])
t.equal('show: data-show="count" follows', await win.locator('[data-controls="custom"] [data-show="count"]').innerText(), '2 / 3')
await win.locator('[data-controls="custom"]').getByRole('button', { name: 'Back' }).click(); await wait(200)
t.equal('show: data-action="prev"', await where(), [1, 0])
t.equal('show: the script never ran', await win.evaluate(() => window.skinRan ?? null), null)
t.equal('show: the slide does not take the skin\'s CSS', await win.locator('.presenter .stage .rt').first().evaluate((e) => getComputedStyle(e).position), 'static')
await win.keyboard.press('Escape'); await win.waitForSelector('.presenter', { state: 'detached' })

// ---------- the exported player
const html = join(outDir, 'talk.html')
await s.stubSave(html); await s.menu('exportHtml')
t.ok('export: written', await until(() => existsSync(html), 30000))
const { browser, context } = await launchBrowser()
const page = await context.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
await page.goto(pathToFileURL(html).href); await page.waitForSelector('.presenter .stage')
await page.mouse.move(600, 300); await page.mouse.move(640, 320, { steps: 3 }); await page.waitForTimeout(250)
await page.locator('[data-controls="custom"]').getByRole('button', { name: 'Forward' }).click(); await page.waitForTimeout(200)
t.equal('player: data-action="next" is one step', await page.evaluate(() => location.hash), '#2')
t.equal('player: the notes button shows here', await page.getByRole('button', { name: 'My notes' }).isVisible(), true)
await page.getByRole('button', { name: 'My notes' }).click(); await page.waitForTimeout(100)
t.equal('player: and opens the notes', await page.locator('[data-notes]').count(), 1)
t.equal('player: the script never ran', await page.evaluate(() => window.skinRan ?? null), null)
await page.screenshot({ path: join(outputDir, 'skin-player.png') })
t.equal('player: no errors', errors, [])
await browser.close()

t.equal('no errors in the app', s.errors, [])
await s.app.close()
t.finish()

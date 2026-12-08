// The HTML import dialog (spec I2, look: design/look-mockups/html-import-i2.html): Import HTML… on Home,
// what was found and the design size, the import's steps as it runs, Cancel leaving nothing behind,
// the report sheet, and Start editing. Dark screenshots of each stage go to the output folder.
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { checker, fixture, launchApp, outputDir } from './helpers.mjs'

const c = checker('import dialog')
const deck = fixture(join('html', 'steps-deck.html'))
const app = await launchApp({}, { home: true })
const { win } = app
const imports = join(app.library, 'Imports')
const until = async (fn, ms = 60_000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 100))
  }
}
const folders = () => (existsSync(imports) ? readdirSync(imports) : [])

try {
  await win.setViewportSize({ width: 1440, height: 880 })
  c.ok('File > Import HTML… is in the menu', await app.app.evaluate(({ Menu }) => !!Menu.getApplicationMenu()?.items.find((i) => i.label.replace('&', '') === 'File')?.submenu?.items.find((i) => i.label === 'Import HTML…')))
  c.ok('the developer item is gone from Help', await app.app.evaluate(({ Menu }) => !Menu.getApplicationMenu()?.items.find((i) => i.label.replace('&', '') === 'Help')?.submenu?.items.some((i) => /developer/.test(i.label))))

  // ---- 1. start: what was found, and the size ----
  await app.stubOpen([deck])
  c.equal('W18.10: no Import HTML button in the Home header', await win.locator('.home header').getByRole('button', { name: 'Import HTML…' }).count(), 0)
  await app.clickMenu(['File', 'Import HTML…'])
  await win.waitForSelector('.imp', { timeout: 10_000 })
  c.match('the dialog names the file and says it is never changed', await win.locator('.imp-head').innerText(), /Import “steps-deck\.html”[\s\S]*the file is never changed/)
  c.ok('the quick look finishes', await until(() => win.locator('.imp-pill').count().then((n) => n > 0), 30_000))
  const pills = await win.locator('.imp-pill').allInnerTexts()
  c.ok('it found four slides, in words', pills.some((p) => /4 slides\s*· sections of the page/.test(p)), JSON.stringify(pills))
  c.equal('build-ups found, so no "open or change when clicked" pill', pills.filter((p) => /open or change when clicked/.test(p)).length, 0)
  c.ok('it saw the clicks and the live demo', pills.some((p) => /Clicks inside slides/.test(p)) && pills.some((p) => /1 live demo \(canvas\)/.test(p)), JSON.stringify(pills))
  c.ok('a deck that fills the window asks for a size', pills.some((p) => /Fills the window: pick a size/.test(p)), JSON.stringify(pills))
  const cards = await win.locator('.imp-size').allInnerTexts()
  c.equal('three size cards', cards.length, 3)
  c.ok('1600 × 900 is recommended and picked', /1600 × 900[\s\S]*recommended/.test(cards[1] ?? '') && (await win.locator('.imp-size.on').innerText()).includes('1600'), JSON.stringify(cards))
  c.ok('each card shows slide 1', (await win.locator('.imp-size img').count()) === 3)
  c.match('the footer says how long it takes', await win.locator('.imp-foot').innerText(), /Takes about \d+ s for 4 slides/)
  await win.screenshot({ path: join(outputDir, 'import-1-start.png') })

  // ---- Cancel while it runs leaves nothing behind ----
  await win.locator('.imp-size').nth(0).click()
  c.ok('another size can be picked', (await win.locator('.imp-size.on').innerText()).includes('1280'))
  await win.locator('.imp-size').nth(1).click()
  await win.getByRole('button', { name: 'Import', exact: true }).click()
  c.ok('the steps show while it runs', await until(() => win.locator('.imp-step.now').count().then((n) => n === 1), 10_000))
  c.ok('the open step finishes with its time', await until(() => win.locator('.imp-step.done[data-step="open"] .imp-right').innerText().then((t) => /\d+\.\d s/.test(t)), 30_000))
  await win.getByRole('button', { name: 'Cancel import' }).click()
  c.ok('Cancel closes the dialog', await until(() => win.locator('.imp').count().then((n) => n === 0), 30_000))
  c.equal('Cancel leaves nothing in the library', folders(), [])

  // ---- 2. a whole import ----
  await app.stubOpen([deck])
  await app.clickMenu(['File', 'Import HTML…'])
  await win.waitForSelector('.imp-size', { timeout: 30_000 })
  await win.getByRole('button', { name: 'Import', exact: true }).click()
  c.ok('slides are captured one by one', await until(() => win.locator('.imp-step.now[data-step="capture"]').innerText().then((t) => /Reading slides and clicks — slide \d of 4/.test(t)), 60_000))
  c.equal('six named steps', await win.locator('.imp-step').count(), 6)
  c.ok('their pictures fill in', await until(() => win.locator('.imp-thumb img').count().then((n) => n >= 1), 60_000))
  await win.screenshot({ path: join(outputDir, 'import-2-progress.png') })
  c.ok('the report comes up', await until(() => win.locator('.imp-kpi').count().then((n) => n === 4), 120_000))
  const kpis = await win.locator('.imp-kpi').allInnerTexts()
  c.match('slides that look the same', kpis[0], /\d \/ 4[\s\S]*slides look the same/)
  c.match('editable objects, and what was kept as HTML', kpis[1], /\d+[\s\S]*objects you can edit by clicking[\s\S]*2 kept as HTML/)
  c.match('clicks found, and they play in the show', kpis[2], /3[\s\S]*clicks inside slides[\s\S]*(each plays in the slide show|\d play in the slide show)/)
  c.match('one file copied (singular), none missing', kpis[3], /^1\s*file copied in[\s\S]*0 missing/)
  c.match('the head says where it was saved', await win.locator('.imp-head').innerText(), /Imported 4 slides from “Steps Deck — import fixture”[\s\S]*saved in [\s\S]*Imports/)
  const sections = await win.locator('.imp-sec-head').allInnerTexts()
  c.ok('made by code, kept as HTML and scripts are listed', ['Made by the deck', 'Kept as HTML, and why', 'Scripts kept and dropped'].every((t) => sections.some((s) => s.includes(t))), JSON.stringify(sections))
  await win.locator('.imp-sec-head', { hasText: 'Kept as HTML' }).click()
  c.match('a section opens to say why', await win.locator('.imp-sec.open').last().innerText(), /made by the deck’s code\s*1/)
  await win.locator('.imp-sec-head', { hasText: 'Kept as HTML' }).click()
  c.match('the scripts count is what the deck keeps', await win.locator('.imp-sec-head', { hasText: 'Scripts kept and dropped' }).innerText(), /1 kept · 0 dropped/)
  await win.locator('.imp-sec-head', { hasText: 'Scripts kept and dropped' }).click()
  c.match('it says the code is kept and runs in the slide show', await win.locator('.imp-sec.open').last().innerText(), /kept with the deck[\s\S]*runs in the slide show, never in the editor/)
  await win.screenshot({ path: join(outputDir, 'import-4-scripts.png') })
  await win.locator('.imp-sec-head', { hasText: 'Scripts kept and dropped' }).click()
  await win.screenshot({ path: join(outputDir, 'import-3-report.png') })
  c.equal('the import has one folder in the library', folders(), ['steps-deck'])

  // ---- 3. Start editing opens the deck ----
  await win.getByRole('button', { name: 'Start editing' }).click()
  c.ok('the deck opens in the editor', await until(() => win.locator('.thumb').count().then((n) => n === 4), 30_000))
  c.equal('the dialog is gone', await win.locator('.imp').count(), 0)
  c.equal('no errors in the app window', app.errors, [])
} finally {
  await app.close()
}
c.finish()

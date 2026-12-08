// Spec C1: sections in the slide list, the footer, and the four built-in control styles,
// in the app's slide show, in the exported HTML player and (for the footer) in the PDF.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checker, launchApp, launchBrowser, outputDir } from './helpers.mjs'

const t = checker('controls')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const outDir = mkdtempSync(join(tmpdir(), 'scistage-controls-'))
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
// The app's look is dark (the screenshots below are for the design review).
await s.clickMenu(['View', 'Appearance', 'Dark']).catch(() => undefined)
/** Switches are drawn by their label; the checkbox itself is not visible. */
const flip = (label) => win.getByLabel(label).locator('xpath=..').click()
const tab = (name) => win.getByRole('tab', { name, exact: true }).click()

// ---------- sections from the slide list's right-click menu
const startSection = async (thumb, name) => {
  await win.locator('.thumb').nth(thumb).click({ button: 'right' })
  await win.getByRole('menuitem', { name: /^Start a section here/ }).click()
  await win.getByLabel('Section name').fill(name)
  await win.keyboard.press('Enter'); await wait(100)
}
await startSection(1, 'Model')
await startSection(2, 'Usage')
t.equal('sections: two headers in the slide list', await win.locator('.section-head .section-name').allInnerTexts(), ['Model', 'Usage'])
t.ok('sections: saved as markers on the slides', await until(() => read().slides[1].section === 'Model' && read().slides[2].section === 'Usage'))
t.equal('sections: each header counts its slides', await win.locator('.section-head .section-count').allInnerTexts(), ['1', '1'])
await win.locator('.slides').screenshot({ path: join(outputDir, 'controls-slide-list.png') })
await win.locator('.section-head', { hasText: 'Model' }).click()
t.equal('fold: the section\'s slides are hidden', await win.locator('.thumb').count(), 2)
await win.locator('.section-head', { hasText: 'Model' }).click()
t.equal('unfold: shown again', await win.locator('.thumb').count(), 3)
await win.locator('.thumb').nth(2).click({ button: 'right' })
await win.getByRole('menuitem', { name: /^Rename section/ }).click()
await win.getByLabel('Section name').fill('Using it'); await win.keyboard.press('Enter')
t.ok('rename section', await until(() => read().slides[2].section === 'Using it'))
await startSection(0, 'Intro')

// ---------- the Slide tab: Section and Footer rows
await win.locator('.thumb').nth(1).click(); await wait(100)
await tab('Slide')
t.equal('slide tab: the section field shows the section that starts here', await win.getByLabel('Section that starts here').inputValue(), 'Model')

// ---------- the footer, from the Presentation tab
await tab('Presentation')
await win.getByLabel('Footer text').fill('Intro to Robotics · Reinforcement learning')
t.ok('footer: text saved', await until(() => read().footer.text === 'Intro to Robotics · Reinforcement learning'))
t.equal('footer: drawn on slide 2 in the editor', await win.locator('main.canvas .slide-footer .footer-text').innerText(), 'Intro to Robotics · Reinforcement learning')
t.equal('footer: with the slide number', await win.locator('main.canvas .slide-footer .slide-number').innerText(), '2')
t.equal('footer: the title slide of the example has none', await win.locator('.thumb').nth(0).locator('.slide-footer').count(), 0)
await win.locator('.thumb').nth(2).click(); await wait(100)
await tab('Slide')
await flip('Show the footer on this slide')
t.ok('footer: hidden on slide 3', await until(() => read().slides[2].showFooter === false))
t.equal('footer: not drawn there', await win.locator('main.canvas .slide-footer').count(), 0)
await win.locator('main.canvas').screenshot({ path: join(outputDir, 'controls-footer.png') })
await flip('Show the footer on this slide')
await until(() => read().slides[2].showFooter === true)

// ---------- the Controls panel, on the Slide show tab
await tab('Slide show')
const pick = async (style) => { await tab('Slide show'); await win.locator('.ctl-styles').getByRole('radio', { name: style, exact: true }).click(); await until(() => read().controls.style === style.toLowerCase()) }
const panel = win.locator('.prop-panel', { hasText: 'Controls while presenting' })
await panel.scrollIntoViewIfNeeded()
await panel.screenshot({ path: join(outputDir, 'controls-panel.png') })
await win.screenshot({ path: join(outputDir, 'controls-app.png') })
// The narrowest panel (236 px beside the rail): every word in the panel still fits.
await win.evaluate(() => localStorage.setItem('scistage.dock.panelWidth', '236'))
await s.menu('presentCurrent'); await win.waitForSelector('.presenter .stage'); await win.keyboard.press('Escape'); await win.waitForSelector('.presenter', { state: 'detached' })
await tab('Slide show'); await panel.scrollIntoViewIfNeeded()
await panel.screenshot({ path: join(outputDir, 'controls-panel-280.png') })
t.equal('panel at 280 px: no choice is cut off', await panel.locator('.prop-seg.words button, .ctl-tile').evaluateAll((bs) => bs.filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent)), [])
t.equal('panel: Minimal is the default', await win.locator('.ctl-styles').getByRole('radio', { name: 'Minimal', exact: true }).getAttribute('aria-checked'), 'true')

const present = async (from = 0) => {
  await win.locator('.thumb').nth(from).click(); await wait(100)
  await s.menu('presentCurrent'); await win.waitForSelector('.presenter .stage'); await wait(200)
}
const endShow = async () => { await win.keyboard.press('Escape'); await win.waitForSelector('.presenter', { state: 'detached' }) }
const where = () => win.locator('.presenter').evaluate((p) => [Number(p.dataset.slide), Number(p.dataset.step)])
const idle = (sel) => win.locator(sel).evaluate((e) => e.classList.contains('sc-idle'))
const size = await win.evaluate(() => [innerWidth, innerHeight])

// Minimal: shows on mouse move, hides after 2 s still; a click on › is one step, not two.
await present(0)
t.equal('minimal: hidden at the start', await idle('[data-controls="minimal"]'), true)
await win.mouse.move(size[0] / 2, size[1] / 2); await win.mouse.move(size[0] / 2 + 20, size[1] / 2 + 10, { steps: 3 }); await wait(250)
t.equal('minimal: the mouse moves, the pill shows', await idle('[data-controls="minimal"]'), false)
t.equal('minimal: the pointer shows too', await win.locator('.presenter.pointer-on').count(), 1)
await win.screenshot({ path: join(outputDir, 'controls-minimal.png') })
await wait(2300)
t.equal('minimal: hidden after 2 s still', await idle('[data-controls="minimal"]'), true)
t.equal('minimal: and the pointer with it', await win.locator('.presenter.pointer-on').count(), 0)
await win.mouse.move(size[0] / 2, size[1] / 2, { steps: 3 }); await wait(200)
await win.getByRole('button', { name: 'Next', exact: true }).click(); await wait(200)
t.equal('minimal: › goes one step, and is not also a slide click', await where(), [2, 0])
await win.getByRole('button', { name: 'Previous', exact: true }).click(); await wait(200)
t.equal('minimal: ‹ goes back', await where(), [1, 0])
t.equal('minimal: the count', await win.locator('.sc-count').innerText(), '1 / 3')
t.equal('app: no notes or full screen buttons in the app\'s show', await win.getByRole('button', { name: 'Speaker notes' }).count(), 0)
await endShow()

// Bar with sections: three segments; a click on the third goes to its first slide.
await pick('Bar')
await win.getByLabel('Progress', { exact: true }).selectOption('sections')
await flip('Show the section name')
t.ok('bar: saved', await until(() => read().controls.progress === 'sections' && read().controls.sectionName === true))
await present(0)
await win.mouse.move(size[0] / 2, size[1] / 2); await win.mouse.move(size[0] / 2 + 30, size[1] / 2, { steps: 3 }); await wait(250)
t.equal('bar: one segment per section', await win.locator('.sc-bar .sc-seg').count(), 3)
t.equal('bar: section name', await win.locator('.sc-bar .sc-section').innerText(), 'Intro')
await win.screenshot({ path: join(outputDir, 'controls-bar.png') })
await win.locator('.sc-bar .sc-seg').nth(2).click(); await wait(200)
t.equal('bar: the third segment goes to the start of "Using it"', await where(), [3, 0])
t.equal('bar: the name follows', await win.locator('.sc-bar .sc-section').innerText(), 'Using it')
t.equal('bar: segments filled up to here', await win.locator('.sc-bar .sc-seg .sc-fill').evaluateAll((f) => f.map((e) => e.style.width)), ['100%', '100%', '100%'])
await endShow()

// Line: always there, its width matches the progress.
await pick('Line')
await win.getByLabel('Progress', { exact: true }).selectOption('slides')
await until(() => read().controls.progress === 'slides')
await present(1)
const lineShare = () => win.locator('.sc-line .sc-progress').evaluate((p) => p.querySelector('.sc-fill').getBoundingClientRect().width / p.getBoundingClientRect().width)
t.ok('line: drawn while the mouse is still', await win.locator('.sc-line').isVisible())
t.ok('line: 2 of 3 slides', Math.abs((await lineShare()) - 2 / 3) < 0.01, String(await lineShare()))
await win.keyboard.press('ArrowRight'); await wait(150); await win.keyboard.press('ArrowRight'); await wait(150); await win.keyboard.press('ArrowRight'); await wait(150)
t.equal('line: the keyboard does not show the pill', await idle('[data-controls="line"]'), true)
await win.mouse.move(size[0] / 2, size[1] / 2); await win.mouse.move(size[0] / 2 + 30, size[1] / 2, { steps: 3 }); await wait(250)
await win.screenshot({ path: join(outputDir, 'controls-line.png') })
t.equal('line: at the end it is full', Math.round((await lineShare()) * 100), 100)
await endShow()

// None: nothing drawn, but digits + Enter still jump, and the read-out shows.
await pick('None')
await present(0)
await win.mouse.move(size[0] / 2, size[1] / 2); await win.mouse.move(size[0] / 2 + 30, size[1] / 2, { steps: 3 }); await wait(250)
t.equal('none: nothing on screen', await win.locator('[data-controls]').count(), 0)
await win.keyboard.press('3'); await wait(100)
t.equal('none: the go-to read-out still shows', await win.locator('.sc-goto').innerText(), 'Go to slide 3 · Enter')
await win.keyboard.press('Enter'); await wait(200)
t.equal('none: 3, Enter jumps', await where(), [3, 0])
await endShow()

// ---------- exported HTML: Minimal with the player's own buttons
await pick('Minimal')
const html = join(outDir, 'talk.html')
await s.stubSave(html); await s.menu('exportHtml')
t.ok('export: written', await until(() => existsSync(html), 30000))
const { browser, context } = await launchBrowser()
const page = await context.newPage()
const pageErrors = []
page.on('pageerror', (e) => pageErrors.push(e.message))
await page.goto(pathToFileURL(html).href); await page.waitForSelector('.presenter .stage')
await page.mouse.move(600, 300); await page.mouse.move(640, 320, { steps: 3 }); await page.waitForTimeout(250)
t.equal('player: notes and full screen buttons', [await page.getByRole('button', { name: 'Speaker notes' }).count(), await page.getByRole('button', { name: 'Full screen' }).count()], [1, 1])
await page.getByRole('button', { name: 'Next', exact: true }).click(); await page.waitForTimeout(200)
t.equal('player: › is one step', await page.evaluate(() => location.hash), '#2')
await page.getByRole('button', { name: 'Speaker notes' }).click(); await page.waitForTimeout(100)
t.equal('player: the notes button opens the notes', await page.locator('[data-notes]').count(), 1)
await page.screenshot({ path: join(outputDir, 'controls-player-notes.png') })
await page.getByRole('button', { name: 'Speaker notes' }).click()
t.equal('player: and closes them', await page.locator('[data-notes]').count(), 0)
t.equal('player: the footer is in the slide', await page.locator('.slide-footer .footer-text').innerText(), 'Intro to Robotics · Reinforcement learning')
t.equal('player: no errors', pageErrors, [])
await browser.close()

// ---------- PDF: the footer prints, the controls never do
const pdf = join(outDir, 'talk.pdf')
await s.stubMessageBox(0); await s.stubSave(pdf); await s.menu('exportPdf')
t.ok('pdf: written', await until(() => existsSync(pdf), 60000))
await wait(500)
const text = spawnSync('pdftotext', ['-layout', pdf, '-'], { encoding: 'utf8' })
if (text.error) console.log('  (pdftotext is not installed: PDF text not checked)')
else {
  const pages = text.stdout.split('\f')
  t.ok('pdf: no footer on the title slide', !pages[0].includes('Intro to Robotics'))
  t.ok('pdf: footer on slide 2', pages[1].includes('Intro to Robotics'))
  t.ok('pdf: no controls', !/\d+ \/ 3/.test(text.stdout))
}

t.equal('no errors in the app', s.errors, [])
await s.app.close()
t.finish()

// W4 plain words (design/ui-audit-dec8.md): panel and row names in plain words, switches whose words say what ON
// does and stay the same in both states, a two-button row for how paragraphs appear, and US spelling.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, fixture, launchApp } from './helpers.mjs'

const t = checker('plainwords')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-plainwords-'))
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
const tab = (name) => win.locator('.props-rail').getByRole('tab', { name, exact: true }).click()
const heads = () => win.locator('.props .prop-panel-head').allInnerTexts().then((l) => l.map((x) => x.trim()))
const rowNames = () => win.locator('.props .prop-row').evaluateAll((els) => els.map((e) => e.dataset.row))
const sw = (label) => win.locator(`.props input[role=switch][aria-label="${label}"]`)
const words = (label) => sw(label).locator('xpath=..').locator('.prop-switch-text').innerText().then((x) => x.replace(/\s+/g, ' ').trim())
/** The words after a switch, then flip it and read them again, then flip it back. */
const bothStates = async (label) => {
  wrapsSeen.push(...(await wrapped()))
  const a = await words(label)
  await sw(label).locator('xpath=..').click(); await wait(250)
  const b = await words(label)
  const on = await sw(label).isChecked()
  await sw(label).locator('xpath=..').click(); await wait(250)
  return [a, b, on !== (await sw(label).isChecked())]
}
/** Switch texts on screen that wrap to a second line at the default panel width. */
const wrapped = () => win.locator('.props .prop-switch-text').evaluateAll((els) => els.filter((e) => { const r = document.createRange(); r.selectNodeContents(e); return new Set([...r.getClientRects()].map((x) => Math.round(x.bottom))).size > 1 }).map((e) => e.textContent))
const wrapsSeen = []
const centre = async (loc) => { const b = await loc.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2] }

// ---------- Object tab: "Position and size", and Hide says what ON does in both states
await win.locator('.thumb').nth(1).click(); await wait(300)
await win.mouse.click(...(await centre(win.locator('main.canvas .comp[data-id="text-5"]')))); await wait(200)
await tab('Object')
const objectHeads = await heads()
t.equal('Object tab: "Position and size", no "Transform"', [objectHeads.some((h) => h.startsWith('Position and size')), objectHeads.some((h) => h.startsWith('Transform'))], [true, false])
t.equal('Hide: "Hide while editing" in both states', await bothStates('Hide while editing'), ['Hide while editing', 'Hide while editing', true])

// ---------- Style tab: the shadow switch
await tab('Style')
t.equal('Shadow: "Show a shadow" in both states', await bothStates('Show a shadow'), ['Show a shadow', 'Show a shadow', true])

// ---------- Text tab: how paragraphs appear, as two named buttons
await tab('Text')
const appear = win.locator('.prop-row[data-row="Appear"]')
t.equal('Text: an "Appear" row (named Paragraphs appear) with All at once | One by one', [await appear.getByRole('radiogroup', { name: 'Paragraphs appear' }).count(), await appear.getByRole('radio').allInnerTexts()], [1, ['All at once', 'One by one']])
t.equal('…All at once is picked', await appear.getByRole('radio', { name: 'All at once' }).getAttribute('aria-checked'), 'true')
t.equal('…no "One by one" switch any more', (await rowNames()).includes('One by one'), false)
await appear.getByRole('radio', { name: 'One by one' }).click()
t.ok('One by one: saved', await until(() => read().slides[1].components.find((c) => c.id === 'text-5').props.reveal === 'paragraphs'))
await win.keyboard.press('Control+z')
t.ok('…one undo takes it back', await until(() => read().slides[1].components.find((c) => c.id === 'text-5').props.reveal === 'all'))

// ---------- Slide tab: the footer
await win.keyboard.press('Escape'); await wait(150)
await tab('Slide')
t.equal('Footer: "Show on this slide" in both states', await bothStates('Show the footer on this slide'), ['Show on this slide', 'Show on this slide', true])

// ---------- Presentation tab: slide numbers
await tab('Presentation')
t.equal('Numbers: "Show on each slide" in both states', await bothStates('Show slide numbers'), ['Show on each slide', 'Show on each slide', true])

// ---------- Slide show tab: count, section name, and the buttons of the exported file
await tab('Slide show')
await win.locator('.ctl-styles').getByRole('radio', { name: 'Bar', exact: true }).click(); await wait(200)
const count = await bothStates('Show the slide count')
t.equal('Count: "Show" in both states, with the muted example "2 / 3"', count, ['Show 2 / 3', 'Show 2 / 3', true])
t.equal('Section: "Show the name" in both states', await bothStates('Show the section name'), ['Show the name', 'Show the name', true])
t.equal('Slide show tab: every switch text fits on one line', await win.locator('.props .prop-switch-text').evaluateAll((els) => els.filter((e) => { const r = document.createRange(); r.selectNodeContents(e); return new Set([...r.getClientRects()].map((x) => Math.round(x.bottom))).size > 1 }).map((e) => e.textContent)), [])
t.equal('Notes: "Show the button" in both states', await bothStates('Show the notes button'), ['Show the button', 'Show the button', true])
t.equal('Full screen: "Show the button" in both states', await bothStates('Show the full screen button'), ['Show the button', 'Show the button', true])

// ---------- a shape: Style > Shape (was "Kind")
await s.menu('addRect'); await wait(150)
const st = await win.locator('main.canvas .stage').boundingBox()
await win.mouse.move(st.x + 60, st.y + st.height - 120); await win.mouse.down(); await win.mouse.move(st.x + 160, st.y + st.height - 40, { steps: 4 }); await win.mouse.up(); await wait(300)
await tab('Style')
const styleRows = await rowNames()
t.equal('Style: the shape row is called "Shape", not "Kind"', [styleRows.includes('Shape'), styleRows.includes('Kind')], [true, false])

// ---------- a video: Autoplay, Loop and Mute say what ON does
await s.stubOpen([fixture('clip.mp4')]); await s.menu('addVideo'); await win.waitForSelector('main.canvas .comp video'); await wait(1000)
await tab('Media')
t.equal('Autoplay: "Start by itself" in both states', await bothStates('Autoplay'), ['Start by itself', 'Start by itself', true])
t.equal('Loop: "Keep repeating" in both states', await bothStates('Loop'), ['Keep repeating', 'Keep repeating', true])
t.equal('Mute: "No sound" in both states', await bothStates('Mute'), ['No sound', 'No sound', true])
t.equal('every switch text met in this test fits on one line (Object, Style, Slide, Presentation, Slide show, Media)', [...new Set(wrapsSeen)], [])

// ---------- search: the old panel name still finds the rows
await tab('Object')
await win.locator('.props input[aria-label="Search properties"]').fill('transform'); await wait(300)
t.equal('search "transform" finds Position, Size and Rotation', (await rowNames()).filter((r) => ['Position', 'Size', 'Rotation'].includes(r)), ['Position', 'Size', 'Rotation'])
await win.locator('.props input[aria-label="Search properties"]').fill('')

// ---------- audit F3: in a narrow window the mini toolbar never pokes over the Properties panel
await win.setViewportSize({ width: 900, height: 600 }); await wait(500)
// Narrowing folds the panel (audit W1); open it again, as a person would.
if (await win.locator('.dock[hidden]').count()) { await win.locator('.props-rail').getByRole('tab', { name: 'Slide', exact: true }).click(); await wait(300) }
await win.locator('.thumb').nth(2).click(); await wait(300)
await s.menu('addRect'); await wait(150)
const st2 = await win.locator('main.canvas .stage').boundingBox()
await win.mouse.move(st2.x + st2.width - 70, st2.y + 60); await win.mouse.down(); await win.mouse.move(st2.x + st2.width - 10, st2.y + 110, { steps: 4 }); await win.mouse.up(); await wait(400)
const barR = await win.locator('.mini-toolbar').boundingBox()
const dockL = await win.locator('.dock').boundingBox()
t.ok(`the mini toolbar ends left of the Properties panel (bar right ${Math.round(barR.x + barR.width)}, panel ${Math.round(dockL.x)})`, barR.x + barR.width <= dockL.x)
await win.setViewportSize({ width: 1440, height: 880 }); await wait(300)

// ---------- US spelling
await win.keyboard.press('Escape'); await wait(150)
await s.clickMenu(['Help', 'About SciStage'])
await until(() => win.locator('.about-sheet').isVisible())
const about = await win.locator('.about-sheet').innerText()
t.equal('About: "license", never "licence"', [/licen[cs]e/i.test(about), /licence/i.test(about)], [true, false])
await win.keyboard.press('Escape')

t.equal('no errors in the console', s.errors, [])
await s.close()
t.finish()

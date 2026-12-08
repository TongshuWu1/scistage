// The Properties dock (spec P, sections 1 to 6): everything is done the way a user does it, with
// the mouse and the keyboard, and checked in the file that autosave writes.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp, outputDir } from './helpers.mjs'

const t = checker('properties')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-props-'))
let s = await launchApp({}, { library, userData })
let { win } = s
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
const stage = () => win.locator('main.canvas .stage').first()
/** A point on the slide given in slide pixels (1920 x 1080), as a place on the screen. */
const at = async (x, y) => { const b = await stage().boundingBox(); return [b.x + (x / 1920) * b.width, b.y + (y / 1080) * b.height] }
const railTabs = () => win.locator('.props-rail [role=tab]:not([disabled])').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? e.textContent.trim()))
const railTab = () => win.locator('.props [role=tabpanel]').getAttribute('aria-label')
const pickTab = async (name) => { const b = win.locator('.props-rail').getByRole('tab', { name, exact: true }); if ((await b.getAttribute('aria-selected')) !== 'true') await b.click() }
const field = (label) => win.locator(`.props input[aria-label="${label}"]`)
const rowsShown = () => win.locator('.props .prop-panel:not(.closed) .prop-row').evaluateAll((els) => els.map((e) => e.dataset.row))
/** Type into a number field and press Enter. */
const type = async (label, text) => { await field(label).click(); await win.keyboard.press('Control+a'); await win.keyboard.type(text); await win.keyboard.press('Enter'); await wait(120) }
/** The shape this test draws, as the file has it. Null until the file shows what `fn` waits for. */
const shape = () => read().slides[0].components.find((c) => c.type === 'shape')
const saved = async (fn) => ((await until(() => fn(shape(), read()))) ? shape() : null)

// ---------- nothing selected
// Animation shows too: with nothing selected it holds the slide's "When the slide opens" (spec A3 3.2).
t.equal('nothing selected: Animation and the four page tabs', await railTabs(), ['Animation', 'Slide', 'Theme', 'Slide show', 'Presentation'])
t.equal('nothing selected: the Slide tab shows', await railTab(), 'Slide')
t.match('nothing selected: the header names the slide', await win.locator('.props-header').innerText(), /Dynamics of a drone.cable system\s+Slide 1 of 3/)

// ---------- a shape: tabs, typed sums, arrow keys
await s.menu('addRoundRect'); await wait(100)
{
  const [x1, y1] = await at(1300, 700); const [x2, y2] = await at(1700, 900)
  await win.mouse.move(x1, y1); await win.mouse.down(); await win.mouse.move(x2, y2, { steps: 5 }); await win.mouse.up()
}
let sh = await saved((c) => !!c)
t.ok('a shape was drawn', !!sh && sh.layout.x === 1300 && sh.layout.w === 400)
t.equal('shape: its tabs', await railTabs(), ['Object', 'Style', 'Text', 'Animation', 'Slide', 'Theme', 'Slide show', 'Presentation'])
t.equal('shape: the Object tab shows', await railTab(), 'Object')
t.match('shape: the header shows its kind and slide', await win.locator('.props-header').innerText(), /Rounded rectangle\s+On slide 1/)
t.equal('shape: X shows the value without a unit', await field('Position X').inputValue(), '1300')

await type('Position X', '1920/2')
sh = await saved((c) => c.layout.x === 960)
t.ok('typed sum: 1920/2 gives 960', !!sh)
await type('Position X', '+40')
sh = await saved((c) => c.layout.x === 1000)
t.ok('typed sum: +40 adds to the value', !!sh)
await type('Position X', 'abc')
await wait(400)
t.ok('typed words: refused, the value stays', shape().layout.x === 1000 && (await field('Position X').inputValue()) === '1000')
await field('Position Y').click(); await win.keyboard.press('ArrowUp'); await win.keyboard.press('Shift+ArrowUp'); await win.keyboard.press('Escape')
sh = await saved((c) => c.layout.y === 711)
t.ok('arrow keys: one step, and ten with Shift', !!sh)

// ---------- drag sideways on the letter to change a number: one undo step
await wait(1100)
{
  const b = await win.locator('.prop-row[data-row="Position"] .prop-number').first().locator('.prop-inner').boundingBox()
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2]
  await win.mouse.move(x, y); await win.mouse.down(); await win.mouse.move(x + 20, y, { steps: 4 }); await win.mouse.move(x + 40, y, { steps: 4 }); await win.mouse.up()
}
sh = await saved((c) => c.layout.x === 1020)
t.ok('scrub: 40 px to the right adds 20', !!sh, `x = ${shape().layout.x}`)
await s.menu('undo')
sh = await saved((c) => c.layout.x === 1000)
t.ok('scrub: the whole drag is one undo step', !!sh, `x = ${shape().layout.x}`)

// ---------- proportions lock
await type('Size W', '800')
sh = await saved((c) => c.layout.w === 800)
t.ok('size: without the lock only the width changes', !!sh && sh.layout.h === 200)
await win.locator('.props button[aria-label="Lock aspect ratio"]').click()
await type('Size W', '400')
sh = await saved((c) => c.layout.w === 400)
t.equal('lock: shown as pressed', await win.locator('.props button[aria-label="Lock aspect ratio"]').getAttribute('aria-pressed'), 'true')
t.ok('size: with the lock the height follows', !!sh && sh.layout.h === 100, `h = ${shape().layout.h}`)

// ---------- search, opacity
await win.locator('.props input[aria-label="Search properties"]').fill('opacity')
t.ok('search "opacity": only the opacity row', await until(async () => (await rowsShown()).join() === 'Opacity'), (await rowsShown()).join())
t.equal('search: panels without a match are gone', await win.locator('.props .prop-panel:visible').count(), 1)
await win.locator('.props input[aria-label="Opacity"]').focus(); await win.keyboard.press('ArrowLeft'); await win.keyboard.press('ArrowLeft')
sh = await saved((c) => c.props.opacity === 0.98)
t.ok('opacity: the slider works from the keyboard', !!sh, `opacity = ${shape().props.opacity}`)
await win.locator('.props input[aria-label="Search properties"]').fill('zzzz')
t.match('search without a match says so', await win.locator('.props-none').innerText(), /No property matches .zzzz/)
await win.locator('.props button[aria-label="Clear the search"]').click()
t.ok('search cleared: the rows are back', (await rowsShown()).includes('Position'))

// ---------- right-click a row
await win.locator('.prop-row[data-row="Opacity"] .prop-label').click({ button: 'right' })
await win.getByRole('menuitem', { name: 'Reset to default' }).click()
sh = await saved((c) => c.props.opacity === 1)
t.ok('right-click: Reset to default', !!sh)

// ---------- Style tab; the tab is kept while it applies
await pickTab('Style')
t.ok('style: fill, outline and corners without scrolling', await win.locator('.props [role=tabpanel]').evaluate((el) => el.scrollHeight <= el.clientHeight) && (await rowsShown()).join() === 'Shape,Color,Color,Width,Dash,Radius', (await rowsShown()).join())
await type('Width', '6')
sh = await saved((c) => c.props.stroke.width === 6)
t.ok('style: outline width', !!sh)
await type('Radius', '40')
sh = await saved((c) => c.props.radius === 40)
t.ok('style: corner radius', !!sh, JSON.stringify(shape().props))
await win.locator('.prop-panel', { hasText: 'Fill' }).locator('.prop-color').click()
t.ok('style: the fill colour opens the colour picker', await until(() => win.locator('.color-popover').isVisible()))
await win.keyboard.press('Escape'); await wait(100)
if (await win.locator('.color-popover').isVisible()) await win.mouse.click(...(await at(960, 1000)))
await win.keyboard.press('Escape')
await win.mouse.click(...(await at(960, 395))); await wait(150)
t.equal('text selected: it has a Style tab too (its shadow), so Style stays', await railTab(), 'Style')
t.equal('text selected: its tabs', await railTabs(), ['Object', 'Style', 'Text', 'Animation', 'Slide', 'Theme', 'Slide show', 'Presentation'])
// An equation has nothing on the Style tab.
await win.locator('.thumb').nth(1).click(); await wait(200)
await win.mouse.click(...(await at(960, 470))); await wait(150)
t.equal('equation selected: Style does not apply, so Object shows', await railTab(), 'Object')
t.equal('equation selected: its tabs', await railTabs(), ['Object', 'Equation', 'Animation', 'Slide', 'Theme', 'Slide show', 'Presentation'])
await win.locator('.thumb').nth(0).click(); await wait(200)
{
  const [x, y] = await at(1100, 750)
  await win.mouse.click(x, y); await wait(150)
}
t.equal('shape selected again: back on Style', await railTab(), 'Style')

// ---------- two objects: values that differ show "Mixed"
await pickTab('Object')
await win.keyboard.down('Shift'); await win.mouse.click(...(await at(960, 395))); await win.keyboard.up('Shift'); await wait(150)
t.match('two objects: the header counts them', await win.locator('.props-header').innerText(), /2 objects\s+On slide 1/)
t.equal('two objects: a value that differs shows Mixed', [await field('Position X').inputValue(), await field('Position X').getAttribute('placeholder')], ['', 'Mixed'])
await type('Position Y', '500')
t.ok('two objects: typing sets the value on both', await until(() => read().slides[0].components.filter((c) => c.layout?.y === 500).length === 2))
await s.menu('undo'); await wait(150)
await win.keyboard.press('Escape')

// ---------- the name
await win.mouse.click(...(await at(1100, 750))); await wait(150)
await win.locator('.props-name').click(); await win.keyboard.type('Box A'); await win.keyboard.press('Enter')
sh = await saved((c) => c.name === 'Box A')
t.ok('name: typed in the header, kept in the file', !!sh)
t.match('name: the header shows it, and the kind below', await win.locator('.props-header').innerText(), /Box A\s+Rounded rectangle · slide 1/)

// ---------- Slide and Presentation
await win.keyboard.press('Escape'); await wait(150)
t.equal('nothing selected again: the Slide tab', await railTab(), 'Slide')
await win.locator('.props select[aria-label="Background type"]').selectOption('color')
t.ok('slide: background set to one colour', await until(() => read().slides[0].background.kind === 'color'))
t.ok('slide: the other slides keep theirs', read().slides[1].background.kind === 'theme')
await win.locator('.props button', { hasText: 'Apply to all slides' }).click()
t.ok('slide: Apply to all slides', await until(() => read().slides.every((x) => x.background.kind === 'color')))
await s.menu('undo'); await s.menu('undo')
t.ok('slide: both changes can be undone', await until(() => read().slides.every((x) => x.background.kind === 'theme')))
await win.locator('header.toolbar button', { hasText: 'Design' }).click()
t.ok('Design button: the Theme tab', await until(async () => (await railTab()) === 'Theme'))
await win.locator('.theme-card', { hasText: 'Clean Dark' }).click()
t.ok('theme tab: the theme', await until(() => read().theme.name === 'Clean Dark'), read().theme.name)
await s.menu('undo')
await pickTab('Presentation')
await win.locator('.props input[aria-label="Presentation title"]').fill('Renamed talk')
t.ok('presentation: the title', await until(() => read().title === 'Renamed talk'))
await pickTab('Theme')
await win.locator('.theme-card', { hasText: 'Clean Dark' }).click()
t.ok('presentation: the theme', await until(() => read().theme.name === 'Clean Dark'), read().theme.name)
await s.menu('undo')

// ---------- panels fold and stay folded; the dock's width is kept
await pickTab('Slide')
await win.locator('.prop-panel-title', { hasText: 'Notes' }).click()
t.ok('fold: a click closes the panel', await until(() => win.locator('.prop-panel.closed', { hasText: 'Notes' }).count().then((n) => n === 1)))
const grip = win.locator('.dock-grip')
await grip.focus(); await win.keyboard.press('ArrowLeft'); await win.keyboard.press('ArrowLeft'); await wait(100)
t.equal('dock: wider by the keyboard', await win.locator('.dock').evaluate((el) => el.getBoundingClientRect().width), 296)
{
  const b = await grip.boundingBox()
  await win.mouse.move(b.x + 3, b.y + 200); await win.mouse.down(); await win.mouse.move(b.x - 400, b.y + 200, { steps: 5 }); await win.mouse.up()
  t.equal('dock: never wider than 436 (480 with the rail)', await win.locator('.dock').evaluate((el) => el.getBoundingClientRect().width), 436)
  const c = await grip.boundingBox()
  await win.mouse.move(c.x + 3, c.y + 200); await win.mouse.down(); await win.mouse.move(c.x + 600, c.y + 200, { steps: 5 }); await win.mouse.up()
  t.equal('dock: never narrower than 236 (280 with the rail)', await win.locator('.dock').evaluate((el) => el.getBoundingClientRect().width), 236)
}
await grip.focus(); await win.keyboard.press('ArrowLeft'); await win.keyboard.press('ArrowLeft'); await wait(100)

// ---------- one dock: Properties or Versions
await win.locator('.topbar .chip-button').click()
t.ok('version chip: the dock shows Versions in place of Properties', await until(async () => (await win.locator('.versions').isVisible()) && !(await win.locator('.props').isVisible())))
t.equal('dock: the same width for both tabs', await win.locator('.dock').evaluate((el) => el.getBoundingClientRect().width), 276)
await win.mouse.click(...(await at(1100, 750))); await wait(200)
t.ok('selecting while Versions shows: the tab stays, Properties gets a dot', (await win.locator('.versions').isVisible()) && (await win.locator('.dock-dot').count()) === 1)
await win.locator('.dock-head').getByRole('tab', { name: 'Properties' }).click()
t.ok('Properties tab: back, without the dot', await until(async () => (await win.locator('.props').isVisible()) && (await win.locator('.dock-dot').count()) === 0))
await win.locator('.dock button[aria-label="Close the panel"]').click()
t.ok('close: the panel folds to its rail (W6)', await until(async () => (await win.locator('.dock[hidden]').count()) === 1 && (await win.locator('.props-rail').isVisible())))
await s.menu('toggleProperties')
t.ok('View > Properties: it is back', await until(() => win.locator('.props').isVisible()))

// ---------- looking at an old version: values shown, nothing can be changed
await win.keyboard.press('Control+s'); await win.waitForSelector('.saved-version'); await win.keyboard.press('Escape')
await type('Position X', '300')
sh = await saved((c) => c.layout.x === 300)
t.ok('a change after V1', !!sh)
await win.locator('.dock-head').getByRole('tab', { name: 'Versions' }).click()
await win.locator('.version-row[data-version="V1"]').click()
await win.waitForSelector('.ui-banner')
await win.locator('.dock-head').getByRole('tab', { name: 'Properties' }).click()
t.ok('preview: the reason is said', await until(async () => (await win.locator('.props-locked').innerText()) === 'Viewing V1. Restore it to edit.'))
await win.mouse.click(...(await at(1100, 730))); await wait(200)
const before = readFileSync(file, 'utf8')
t.equal('preview: the value of V1 is shown', await field('Position X').inputValue().catch(() => 'no field'), '1000')
t.ok('preview: every control is off', await win.locator('.props-panels').evaluate((el) => { const all = [...el.querySelectorAll('input, select, button:not(.prop-panel-title), textarea')]; return all.length >= 10 && all.every((c) => c.disabled) }))
await win.screenshot({ path: join(outputDir, 'properties-preview.png') })
await wait(1500)
t.ok('preview: the file is untouched', readFileSync(file, 'utf8') === before)

t.equal('no errors in the console', s.errors, [])
await s.close()

// ---------- after a restart
s = await launchApp({}, { library, userData, home: true })
win = s.win
await win.locator('.home-card[data-name="Renamed talk"], .home-card[data-name="Example presentation"]').first().click()
await win.waitForSelector('.thumb')
t.ok('restart: the dock has its width', await until(() => win.locator('.dock').evaluate((el) => el.getBoundingClientRect().width === 276)))
t.ok('restart: the folded panel is still folded', (await win.locator('.prop-panel.closed', { hasText: 'Notes' }).count()) === 1 && (await win.locator('.prop-panel:not(.closed)', { hasText: 'Background' }).count()) === 1)
t.equal('restart: no errors in the console', s.errors, [])
await s.close()
t.finish()

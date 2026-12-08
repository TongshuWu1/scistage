// Spec V8, look and polish: Home with recents first and a centred first-run welcome, the 8-tab rail
// (Theme and Slide show tabs), values that show the real thing, one tooltip with shortcuts, and the
// stage rings. Takes the dark screenshots the design review asks for.
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp, outputDir } from './helpers.mjs'

const t = checker('polish')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-userdata-'))
// Twice the pixels, so the screenshots are sharp for the review.
const s = await launchApp({}, { library, userData, home: true })
const { win } = s
const cdp = await win.context().newCDPSession(win)
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const wait = (ms) => win.waitForTimeout(ms)
/** A screenshot at twice the pixels (of the window, or of one element), straight from Chromium. */
const shot = async (name, sel) => {
  const b = sel ? await win.locator(sel).first().boundingBox() : { x: 0, y: 0, width: 1440, height: 880 }
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...b, scale: 2 } })
  writeFileSync(join(outputDir, `v8-${name}.png`), Buffer.from(data, 'base64'))
}
const box = (sel) => win.locator(sel).first().boundingBox()

// ---------- Home, nothing made yet: the welcome is in the middle of the page
await win.waitForSelector('.home-first')
t.equal('first run: the welcome', await win.locator('.home-first h2').innerText(), 'Make your first presentation')
{
  const main = await box('.home-main')
  const first = await box('.home-first .home-grid')
  const mid = first.x + first.width / 2
  t.ok('first run: the tiles are centred in the content area', Math.abs(mid - (main.x + main.width / 2)) < 12, { mid, main })
  t.ok('first run: and well below the header', first.y > main.y + 250, first)
}
const tile = await box('[data-start="blank"] .home-thumb')
t.equal('tiles are 280 × 158', [Math.round(tile.width), Math.round(tile.height)], [280, 158])
t.equal('tile corners: 8 px (--r-lg, spec V9)', await win.locator('[data-start="blank"] .home-thumb').evaluate((e) => getComputedStyle(e).borderRadius), '8px')
t.equal('blank tile: a 32 px plus', await win.locator('[data-start="blank"] .home-thumb svg').evaluate((e) => e.getAttribute('width')), '32')
t.match('wordmark: 15 px Space Grotesk', await win.locator('.home-brand .wordmark').evaluate((e) => `${getComputedStyle(e).fontSize} ${getComputedStyle(e).fontFamily}`), /^15px .*Space Grotesk/)
await win.evaluate(() => document.fonts.ready); await wait(300)
// The welcome's own styles stay out of the sample slide drawn inside it.
t.equal('first run: the sample tile draws its slide at full size', await win.locator('[data-start="sample"] .stage p').first().evaluate((e) => getComputedStyle(e).fontSize), await win.locator('[data-start="sample"] .stage .rt').first().evaluate((e) => getComputedStyle(e).fontSize))
t.equal('sidebar: the selected place has a 2 px accent bar', await win.locator('.home-nav.active').evaluate((e) => getComputedStyle(e, '::before').width), '2px')
await shot('home-empty')

// ---------- make one, come back: recents come first, Start under them
await win.click('[data-start="sample"]')
await win.waitForSelector('.thumb')
await s.menu('home'); await win.waitForSelector('.home')
await win.waitForSelector('section[aria-label="Recent"] .home-card')
t.equal('recents: Recent comes before Start', await win.locator('.home-content section').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label'))), ['Recent', 'Start'])
t.match('recents: the card says when it was edited', await win.locator('section[aria-label="Recent"] .home-card-line').first().innerText(), /edited|just now|ago/i)
const recentTile = await box('section[aria-label="Recent"] .home-thumb')
t.equal('recents: the same 280 × 158 tile', [Math.round(recentTile.width), Math.round(recentTile.height)], [280, 158])
await win.waitForSelector('section[aria-label="Recent"] .home-thumb img', { timeout: 8000 }).catch(() => {})
await win.locator('section[aria-label="Recent"] .home-card').first().hover(); await wait(250)
t.equal('hover: the border turns accent (the line form, --accent-text)', await win.locator('section[aria-label="Recent"] .home-thumb').first().evaluate((e) => getComputedStyle(e).borderColor), await win.evaluate(() => { const d = document.createElement('div'); d.style.color = 'var(--accent-text)'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c }))
await shot('home-recents')

// ---------- the editor: 8 tabs, each opens its own panels
await win.locator('section[aria-label="Recent"] .home-card').first().click()
await win.waitForSelector('.thumb')
const railTabs = () => win.locator('.props-rail [role=tab]:not([disabled])').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
const panelOf = () => win.locator('.props [role=tabpanel]').getAttribute('aria-label')
const panels = () => win.locator('.props .prop-panel').evaluateAll((els) => els.filter((e) => getComputedStyle(e).display !== 'none').map((e) => e.dataset.panel))
const pick = async (name) => { const b = win.locator('.props-rail').getByRole('tab', { name, exact: true }); if ((await b.getAttribute('aria-selected')) !== 'true') await b.click() }
// Animation shows too: with nothing selected it holds the slide's "When the slide opens" (spec A3 3.2).
t.equal('nothing selected: Animation and the four page tabs', await railTabs(), ['Animation', 'Slide', 'Theme', 'Slide show', 'Presentation'])
await win.locator('main.canvas .comp.type-text').first().click(); await wait(150)
const tabs = await railTabs()
t.equal('a text box: 8 tabs', tabs, ['Object', 'Style', 'Text', 'Animation', 'Slide', 'Theme', 'Slide show', 'Presentation'])
const expected = { Theme: ['deck.theme', 'deck.customize'], 'Slide show': ['deck.controls', 'deck.buttons'], Presentation: ['deck.presentation'] }
for (const name of tabs) {
  await pick(name); await wait(80)
  t.equal(`tab ${name}: its panel opens`, await panelOf(), name)
  const shown = await panels()
  t.ok(`tab ${name}: has panels`, shown.length > 0, shown)
  if (expected[name]) t.equal(`tab ${name}: the right panels`, shown, expected[name])
}
t.equal('the selected tab has a 2 px accent bar', await win.locator('.props-rail [aria-selected=true]').evaluate((e) => getComputedStyle(e, '::before').width), '2px')

// ---------- wrong values, put right
await pick('Animation')
// The Animation tab is real now (spec A1b): no promise of a later version, and at Start it says where to go.
{
  const text = await win.locator('.props-panels').innerText()
  t.match('animation hint: says what to do today', text, /To animate it on a click, pick the click first\./)
  t.ok('animation hint: no placeholder left', !/arrive in the next version|will arrive here/.test(text), text)
}
await pick('Slide show')
const slides = JSON.parse(readFileSync(join(library, readdirSync(library)[0], `${readdirSync(library)[0]}.scistage`), 'utf8')).slides.length
t.equal('count preview: the real numbers of this deck', (await win.locator('.prop-row[data-row="Count"]').innerText()).replace(/\s+/g, ' ').trim().replace(/^Count Show /, ''), `1 / ${slides}`)
await shot('rail-slide-show')
await pick('Theme'); await wait(80)
await shot('rail-theme')

// The font select is wide enough for its value.
const fits = () => win.locator('.font-select').evaluate((el) => {
  const c = document.createElement('canvas').getContext('2d')
  const cs = getComputedStyle(el)
  c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
  const text = el.selectedOptions[0]?.textContent ?? ''
  // Room for the text: the width less the padding and about 20 px for the arrow.
  const room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 20
  return { text, width: Math.ceil(c.measureText(text).width), room }
})
await win.locator('main.canvas .comp.type-text').first().dblclick(); await wait(200)
await win.waitForSelector('.font-select')
const theme = await win.locator('.font-select').evaluate((el) => [...el.options].filter((o) => o.parentElement?.getAttribute('label') === 'Follows the theme').map((o) => o.value))
for (const v of theme) {
  await win.locator('.font-select').evaluate((el, value) => { el.value = value }, v)
  const f = await fits()
  t.ok(`font select: "${f.text}" shows in full`, f.width <= f.room, f)
}
await win.keyboard.press('Escape'); await wait(150)

// Properties search: a match count, and an empty state that says what was searched.
await win.locator('main.canvas .comp.type-text').first().click(); await wait(150)
await pick('Text')
// The Properties font field shows its whole value too (spec V8 review): the theme roles are named without the family.
t.equal('properties font field: the value is not cut off', await win.locator('.props select[aria-label="Font family"]').evaluate((el) => {
  const c = document.createElement('canvas').getContext('2d'); const cs = getComputedStyle(el); c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
  return c.measureText(el.selectedOptions[0]?.textContent ?? '').width <= el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 20
}), true)
await win.locator('.props-search input').fill('font')
t.match('search: the number of matches', await win.locator('.props-count').innerText(), /^\d+ match(es)?$/)
await win.locator('.props-search input').fill('zzz')
t.equal('search: no match says so', await win.locator('.props-none').innerText(), 'No property matches “zzz”')
t.equal('search: no match, no count', await win.locator('.props-count').count(), 0)
await win.locator('.props-search input').fill('')

// ---------- one tooltip, with its shortcut, 8 px from its control
await win.mouse.move(5, 5)
await win.locator('header.toolbar button', { hasText: 'New slide' }).hover()
await win.waitForSelector('.ui-tooltip', { timeout: 2000 })
t.equal('tooltip: name and shortcut', await win.locator('.ui-tooltip').evaluate((e) => [e.querySelector('span')?.textContent, e.querySelector('kbd')?.textContent]), ['New slide', 'Ctrl+M'])
{
  const b = await box('header.toolbar button:has-text("New slide")')
  const tip = await box('.ui-tooltip')
  t.ok('tooltip: 8 px under the button', Math.abs(tip.y - (b.y + b.height) - 8) <= 1, { b, tip })
}
t.equal('tooltip: the shortcut in the code font', await win.locator('.ui-tooltip kbd').evaluate((e) => /Cascadia|Consolas|monospace/.test(getComputedStyle(e).fontFamily)), true)
await wait(250); await shot('tooltip')
await win.mouse.move(5, 5); await wait(100)
await win.locator('.props-rail [role=tab][aria-label="Slide show"]').hover()
await win.waitForSelector('.ui-tooltip', { timeout: 2000 })
{
  const b = await box('.props-rail [role=tab][aria-label="Slide show"]')
  const tip = await box('.ui-tooltip')
  // Left of the rail, over the stage's gutter: to the right it would cover the panel it names.
  t.ok('rail tooltip: to the left of the tab, 8 px away', Math.abs(b.x - (tip.x + tip.width) - 8) <= 1, { b, tip })
  t.ok('rail tooltip: centred on the icon', Math.abs(tip.y + tip.height / 2 - (b.y + b.height / 2)) <= 1, { b, tip })
}
await wait(250); await shot('tooltip-rail')
await win.mouse.move(5, 5); await wait(100)
// The mini toolbar's buttons use the same tooltip.
await win.locator('.mini-toolbar [aria-label="Duplicate"]').hover()
await win.waitForSelector('.ui-tooltip', { timeout: 2000 })
t.equal('mini toolbar: the same tooltip, shortcut from the table', await win.locator('.ui-tooltip kbd').innerText(), 'Ctrl+D')
await win.mouse.move(5, 5); await wait(100)
t.equal('no native title on the format bar', await win.locator('.format-bar [title]').count(), 0)

// ---------- the stage: canvas lift, slide ring, selection, text-editing ring
t.match('canvas: a radial lift', await win.locator('main.canvas').evaluate((e) => getComputedStyle(e).backgroundImage), /radial-gradient/)
t.match('selection: accent at 85%', await win.locator('.selection').first().evaluate((e) => getComputedStyle(e).outlineColor), /color\(srgb .* \/ 0\.85\)|rgba\(.*0\.85\)/)
await shot('stage-selection', 'main.canvas')
await win.locator('main.canvas .comp.type-text').first().dblclick(); await wait(250)
t.equal('text editing: the ring is drawn', await win.locator('.selection.editing-ring').count(), 1)
await shot('stage-editing', 'main.canvas')
await win.keyboard.press('Escape'); await wait(100)

// ---------- reduced motion: nothing in the interface moves
await win.emulateMedia({ reducedMotion: 'reduce' })
t.equal('reduced motion: panels fold at once', await win.locator('.prop-panel-fold').first().evaluate((e) => getComputedStyle(e).transitionDuration.split(',').every((d) => parseFloat(d) === 0)), true)
await win.emulateMedia({ reducedMotion: 'no-preference' })

t.equal('no page errors', s.errors.filter((e) => !/Failed to load resource/.test(e)), [])
await s.close()
t.finish()

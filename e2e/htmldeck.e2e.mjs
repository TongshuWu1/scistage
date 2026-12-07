// HTML decks (spec I1): an imported deck, built from the JSON fixture, drawn and edited in the real app.
// It checks the shadow-root renderer, that the look does not depend on the window, clicking and selecting
// inside a flow layout, editing words in place, style overrides, and the exported file.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, fixture, launchApp, launchBrowser, outputDir } from './helpers.mjs'

const t = checker('htmldeck')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-html-'))
// The presentation is a folder with <name>.scistage in it, as the library expects.
const dir = join(library, 'HTML deck')
mkdirSync(join(dir, 'assets'), { recursive: true })
const file = join(dir, 'HTML deck.scistage')
copyFileSync(fixture('html-deck.scistage'), file)

const s = await launchApp({}, { library, userData, home: true })
const { win } = s
const read = () => JSON.parse(readFileSync(file, 'utf8'))
const wait = (ms) => win.waitForTimeout(ms)
const until = async (fn, ms = 6000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
/** Something inside the drawn slide, read from the shadow root. The slide may still be mounting. */
const inSlide = async (fn, arg) => {
  for (let i = 0; i < 60; i++) {
    const ready = await win.evaluate(() => { const h = document.querySelector('main.canvas .html-host'); return !!(h && h.shadowRoot && h.shadowRoot.firstElementChild) })
    if (ready) break
    await wait(50)
  }
  return rawInSlide(fn, arg)
}
const rawInSlide = (fn, arg) => win.evaluate(({ src, arg }) => {
  const host = document.querySelector('main.canvas .html-host')
  const root = host && host.shadowRoot
  const el = (id) => root && root.querySelector(`[data-ss-id="${id}"]`)
  // eslint-disable-next-line no-new-func
  return new Function('root', 'el', 'arg', `return (${src})(root, el, arg)`)(root, el, arg)
}, { src: fn.toString(), arg: arg ?? null })
const style = (id, prop) => inSlide((root, el, a) => { const e = el(a.id); return e ? getComputedStyle(e).getPropertyValue(a.prop) : null }, { id, prop })
/** The middle of an object of the slide, on the screen. */
const middle = async (id) => {
  const r = await inSlide((root, el, a) => { const e = el(a); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height } }, id)
  if (!r) throw new Error(`no object ${id} on the slide`)
  return [r.x + r.w / 2, r.y + r.h / 2]
}
const selected = () => win.locator('main.canvas .html-overlay .selection').evaluateAll((els) => els.map((e) => e.dataset.htmlSelection))
const pickTab = (name) => win.locator('.props [role=tablist]').getByRole('tab', { name, exact: true }).click()
const propValue = (label) => win.locator(`.props input[aria-label="${label}"]`).inputValue()

// ---------- open it
await s.stubOpen([file])
await s.menu('open')
await win.waitForSelector('.thumb')
t.equal('it opens, with its own slide size', await win.locator('.thumb').count(), 2)
t.ok('the slide is drawn in a shadow root', await until(async () => (await rawInSlide((root) => !!root)) === true))

// ---------- the frame and the slide root
const frame = await inSlide((root) => [...root.querySelectorAll('.ss-frame')].map((e) => e.className))
t.equal('the frame chain is drawn around the slide', frame, ['ss-html ss-frame', 'ss-body ss-frame', 'deck ss-frame'])
const rootEl = await inSlide((root) => { const e = root.querySelector('[data-ss-root]'); const cs = getComputedStyle(e); return { cls: e.className, tag: e.localName, display: cs.display, opacity: cs.opacity, w: cs.width, h: cs.height } })
t.equal('the slide element keeps its classes and is frozen where it was measured', [rootEl.tag, rootEl.cls, rootEl.display, rootEl.opacity, rootEl.w, rootEl.h], ['section', 'slide title-slide active', 'flex', '1', '1600px', '900px'])

// ---------- the deck's stylesheet draws it, and the window does not change it
t.equal('the title takes its size from the deck stylesheet (clamp at the slide size)', await style('title-1', 'font-size'), '80px')
t.equal('its colour comes from the deck variable', await style('title-1', 'color'), 'rgb(56, 189, 248)')
await win.setViewportSize({ width: 900, height: 700 })
await wait(400)
t.equal('the look does not depend on the window: the same size in a much smaller window', await style('title-1', 'font-size'), '80px')
await win.setViewportSize({ width: 1440, height: 880 })
await wait(300)

// ---------- the second slide: flow groups, table, canvas, html block, vector
await win.locator('.thumb').nth(1).click()
await wait(400)
t.equal('a flow group is laid out by the deck CSS, not by x/y', await style('grid-2', 'display'), 'grid')
t.equal('its children are in their own elements', await inSlide((root, el) => [...el('grid-2').children].map((e) => e.className)), ['card', 'card', 'card'])
t.equal("a run's styled span keeps its class", await inSlide((root, el) => { const e = el('p-b').querySelector('span.highlight'); return e ? [e.textContent, getComputedStyle(e).fontWeight] : null }), ['binding site', '600'])
t.equal('a table keeps its rows and the class of a row', await inSlide((root, el) => { const tr = el('tbl-2').querySelectorAll('tr'); return [tr.length, tr[1].className, tr[0].children[0].localName] }), [2, 'best', 'th'])
t.equal('an html block is drawn with its markup', await inSlide((root, el) => el('html-2').innerHTML.trim()), 'Figure 1 · <b>noise schedule</b>')
t.equal('a vector keeps its svg markup and class', await inSlide((root, el) => { const e = el('svg-2'); return [e.localName, e.getAttribute('viewBox'), e.querySelectorAll('circle.atom').length] }), ['svg', '0 0 300 300', 2])
t.equal('a canvas is a real canvas at its drawing size', await inSlide((root, el) => { const e = el('canvas-2'); return [e.localName, e.width, e.height] }), ['canvas', 600, 300])
t.equal('everything on the slide fits inside it (nothing pushed out of a centred column)', await inSlide((root, el) => {
  const box = root.querySelector('[data-ss-root]').getBoundingClientRect()
  return ['h2-2', 'grid-2', 'svg-2', 'tbl-2', 'canvas-2', 'html-2'].filter((id) => { const r = el(id).getBoundingClientRect(); return r.height < 1 || r.top < box.top - 0.5 || r.bottom > box.bottom + 0.5 })
}), [])
t.ok('it is marked as the deck’s own code, live in the show (C2.4)', await until(async () => (await win.locator('main.canvas .live-badge').innerText()) === 'Original code · live in the show'))
await win.getByRole('tab', { name: 'Objects', exact: true }).click()
await win.waitForSelector('.objects-list')
t.equal('the Objects list says the same on its row, and only there', await win.locator('.objects-list .object-row').filter({ has: win.locator('.object-code') }).evaluateAll((rows) => rows.map((r) => [r.dataset.object, r.querySelector('.object-code').textContent.trim()])), [['canvas-2', 'Original code']])
await win.screenshot({ path: join(outputDir, 'html-deck-objects.png') })
await win.getByRole('tab', { name: 'Slides', exact: true }).click()
t.equal("SciStage's own object on the slide is drawn by the stage as always", await win.locator('main.canvas .comp.type-line').count(), 1)

// ---------- clicking and selecting inside the layout
await win.mouse.click(...(await middle('h3-a')))
await wait(250)
t.equal('a click selects the outermost object at this level (the whole row of cards)', await selected(), ['grid-2'])
await win.mouse.dblclick(...(await middle('h3-a')))
await wait(300)
t.equal('a double click goes one level deeper and picks what was clicked', await selected(), ['card-a'])
t.equal('the group being edited is outlined', await win.locator('main.canvas .html-overlay .group-frame').count(), 1)
await win.mouse.dblclick(...(await middle('h3-a')))
await wait(300)
t.equal('another double click reaches the heading inside the card', await selected(), ['h3-a'])
await pickTab('Object')
t.ok('Properties says what element it is', await until(async () => (await propValue('Tag')) === '<h3>'))
t.equal('and that it has no classes of its own', [await propValue('Classes'), await win.locator('.props input[aria-label="Classes"]').getAttribute('placeholder')], ['', 'none'])
await win.keyboard.press('Escape')
await wait(250)
t.equal('Esc goes one level up, with the card selected', await selected(), ['card-a'])
await win.keyboard.press('Escape')
await wait(250)
t.equal('and again to the row of cards', await selected(), ['grid-2'])

// ---------- the computed style, and an override
await win.mouse.dblclick(...(await middle('h3-a')))
await wait(250)
await win.mouse.dblclick(...(await middle('h3-a')))
await wait(300)
t.equal('the heading is selected again', await selected(), ['h3-a'])
await pickTab('Style')
t.ok('the HTML style panel shows the computed size, which comes from the stylesheet', await until(async () => /^\d+(\.\d+)?px$/.test(await propValue('Font size'))))
const sizeField = win.locator('.props input[aria-label="Font size"]')
await sizeField.click()
await win.keyboard.press('Control+a')
await win.keyboard.type('44px')
await win.keyboard.press('Enter')
const h3a = () => read().slides[1].components.find((c) => c.id === 'grid-2').children.find((c) => c.id === 'card-a').children.find((c) => c.id === 'h3-a')
t.ok('typing a value writes an override on the object only', await until(() => h3a().html.style['font-size'] === '44px'))
t.ok('and the element really changes', await until(async () => (await style('h3-a', 'font-size')) === '44px'))
t.ok('the other card is untouched', (await style('h3-b', 'font-size')) !== '44px')
await win.locator('.props .prop-row[data-row="Font size"]').click({ button: 'right' })
await win.locator('.ui-menu').getByRole('menuitem', { name: 'Reset to class style' }).click()
t.ok('"Reset to class style" takes the override away', await until(() => h3a().html.style === undefined))

// ---------- editing words in place
await win.mouse.dblclick(...(await middle('h3-a')))
await wait(400)
t.ok('the text editor is mounted inside the element itself', await inSlide((root, el) => !!el('h3-a').querySelector('.ss-text-editor')))
await win.keyboard.press('Control+a')
await win.keyboard.type('Scale up')
await win.keyboard.press('Escape')
t.ok('the new words are saved, and the element is still an h3', await until(() => h3a().props.content[0].runs[0].text === 'Scale up' && h3a().html.tag === 'h3'))
t.equal('and it is drawn as the deck styles it', await inSlide((root, el) => [el('h3-a').localName, el('h3-a').textContent]), ['h3', 'Scale up'])

await win.locator('.thumb').nth(0).click()
await wait(300)

// ---------- dark-only screenshots for the design review
await win.screenshot({ path: join(outputDir, 'html-deck-slide1.png') })
await win.locator('.thumb').nth(1).click()
await wait(400)
await win.mouse.click(...(await middle('h3-b')))
await wait(200)
await pickTab('Object')
await win.screenshot({ path: join(outputDir, 'html-deck-slide2.png') })
await pickTab('Style')
await win.screenshot({ path: join(outputDir, 'html-deck-style.png') })

// ---------- export: the same slide in a plain browser, offline
const out = join(mkdtempSync(join(tmpdir(), 'scistage-exp-')), 'deck.html')
await s.stubSave(out)
await s.menu('exportHtml')
t.ok('exported as one file', await until(async () => /Exported/.test(await s.status().catch(() => '')), 15000))
{
  const { browser, context } = await launchBrowser()
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`file://${out}`)
  // The deck's own page (spec I 9): the slides are in the page itself.
  await page.waitForSelector('[data-ss-root][data-ss-current]')
  await page.waitForTimeout(600)
  const shown = await page.evaluate(() => {
    const title = document.querySelector('[data-ss-current] [data-ss-id="title-1"]')
    return { text: title.textContent, size: getComputedStyle(title).fontSize, color: getComputedStyle(title).color, tag: title.localName }
  })
  t.equal('the exported file draws the imported slide the same way', [shown.tag, shown.size, shown.color], ['h1', '80px', 'rgb(56, 189, 248)'])
  t.match('with its words', shown.text, /Diffusion Models/)
  t.equal('and no errors in the page', errors, [])
  await page.screenshot({ path: join(outputDir, 'html-deck-exported.png') })
  await browser.close()
}

t.equal('no errors in the app', s.errors.filter((e) => !/Autofill|DevTools/.test(e)), [])
await s.close()
t.finish()

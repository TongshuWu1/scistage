// W5 (design/ui-audit-dec8.md): Tab reaches the slide list and the slide, with real key presses.
// Slide list: one Tab stop, Up/Down/Home/End. Slide: one Tab stop; Tab / Shift+Tab step through the objects in
// Objects-list order and leave after the last / before the first; Esc clears, a second Esc lets Tab leave;
// Enter edits and Esc comes back. Objects have roles and names. A mouse click on the slide changes no shortcut.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp, outputDir } from './helpers.mjs'

const t = checker('tabfocus')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-tabfocus-'))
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
const key = async (k) => { await win.keyboard.press(k); await wait(120) }
/** What has focus: a thumbnail's slide number, "stage", or the element's name. */
const focus = () => win.evaluate(() => {
  const a = document.activeElement
  if (!a) return 'none'
  if (a.classList.contains('thumb')) return `thumb ${Number(a.dataset.index) + 1}`
  if (a.classList.contains('stage-outer')) return 'stage'
  if (a.isContentEditable) return 'text editor'
  return a.getAttribute('aria-label') ?? a.textContent.trim().slice(0, 30)
})
const current = () => win.locator('.thumb.active').getAttribute('data-index').then((x) => Number(x) + 1)
const picked = () => win.locator('main.canvas .stage-outer').getAttribute('aria-activedescendant')
const selCount = () => win.locator('main.canvas .overlay .selection:not(.handles)').count()
const statusText = () => win.locator('footer.status').innerText()
const stage = win.locator('main.canvas .stage-outer')
const hint = 'Tab: next object. Enter: edit. Esc: deselect.'

// ---------- the slide list: one Tab stop, arrows move
await win.locator('.thumb').nth(1).click(); await wait(300)
await win.getByRole('button', { name: 'Design' }).focus()
// With the module library on (the default since 0.24.0) the left panel has a third tab, Animations.
await key('Tab'); await key('Tab'); await key('Tab'); await key('Tab')
t.equal('Tab from the toolbar: Slides, Objects, Animations, then the current thumbnail', await focus(), 'thumb 2')
t.equal('only the current thumbnail is a Tab stop', await win.locator('.thumb').evaluateAll((els) => els.map((e) => e.tabIndex)), [-1, 0, -1])
await key('ArrowDown')
t.equal('Down: slide 3, and focus follows', [await current(), await focus()], [3, 'thumb 3'])
await key('Home')
t.equal('Home: slide 1', [await current(), await focus()], [1, 'thumb 1'])
await key('End')
t.equal('End: slide 3', [await current(), await focus()], [3, 'thumb 3'])
await key('ArrowUp')
t.equal('Up: slide 2', [await current(), await focus()], [2, 'thumb 2'])

// ---------- the slide: one Tab stop
await key('Tab')
t.equal('the next Tab reaches the slide, named with its objects', [await focus(), await stage.getAttribute('aria-label'), await stage.getAttribute('role')], ['stage', 'Slide 2, 4 objects', 'group'])
t.equal('nothing is selected yet', await selCount(), 0)
t.equal('the status bar says what the keys do', await statusText().then((x) => x.includes(hint)), true)
t.match('a keyboard focus shows a ring on the slide', await win.locator('main.canvas .stage').evaluate((e) => getComputedStyle(e).outlineStyle), /solid/)
const order = []
for (let i = 0; i < 4; i++) { await key('Tab'); order.push(await picked()) }
t.equal('Tab selects the objects in Objects-list order (top first)', order, ['obj-text-6', 'obj-eq-1', 'obj-text-5', 'obj-text-4'])
t.equal('…one at a time, focus stays on the slide', [await selCount(), await focus()], [1, 'stage'])
await key('Tab')
t.equal('Tab on the last object leaves to the next control (no wrap)', await focus(), 'Start')
await key('Shift+Tab')
t.equal('Shift+Tab comes back to the slide, the selection kept', [await focus(), await picked()], ['stage', 'obj-text-4'])
for (let i = 0; i < 3; i++) await key('Shift+Tab')
t.equal('Shift+Tab steps back to the first object', await picked(), 'obj-text-6')
await key('Shift+Tab')
t.equal('Shift+Tab on the first object leaves to the slide list', await focus(), 'thumb 2')

// ---------- Esc, then Tab, leaves
await key('Tab')
await key('Tab')
t.equal('back on the slide, Tab picks an object', await picked(), 'obj-eq-1')
await key('Escape')
t.equal('Esc clears the selection, focus stays', [await selCount(), await focus()], [0, 'stage'])
await key('Escape')
await key('Tab')
t.equal('a second Esc, then Tab: focus leaves the slide', await focus(), 'Start')

// ---------- Enter edits, Esc comes back to the slide
await key('Shift+Tab')
for (let i = 0; i < 3; i++) await key('Tab')
t.equal('the line of text is selected', await picked(), 'obj-text-5')
await key('Enter')
t.equal('Enter starts editing its text', await until(async () => (await focus()) === 'text editor'), true)
await key('Escape')
t.equal('Esc ends editing: focus back on the slide, the text still selected', await until(async () => (await focus()) === 'stage' && (await picked()) === 'obj-text-5'), true)

// ---------- the ring is whole: all four sides inside the visible area, at a large and a small window (design)
/** The ring's box (an outline drawn just inside the slide's edge) against the area that is not clipped. */
const ringFits = () => win.evaluate(() => {
  const st = document.querySelector('main.canvas .stage')
  const cs = getComputedStyle(st)
  const w = parseFloat(cs.outlineWidth), off = parseFloat(cs.outlineOffset)
  const r = st.getBoundingClientRect()
  // The outline's outer edge, scaled with the slide.
  const k = r.width / st.offsetWidth
  const out = (w + off) * k
  const ring = { l: r.left - out, t: r.top - out, r: r.right + out, b: r.bottom + out }
  const clip = st.closest('.stage-outer').getBoundingClientRect()
  const area = document.querySelector('main.canvas').getBoundingClientRect()
  const vis = { l: Math.max(clip.left, area.left), t: Math.max(clip.top, area.top), r: Math.min(clip.right, area.right), b: Math.min(clip.bottom, area.bottom) }
  return cs.outlineStyle === 'solid' && w > 0 && ring.l >= vis.l - 0.5 && ring.t >= vis.t - 0.5 && ring.r <= vis.r + 0.5 && ring.b <= vis.b + 0.5
})
for (const [w, h] of [[1440, 900], [900, 600]]) {
  await win.setViewportSize({ width: w, height: h }); await wait(400)
  t.equal(`at ${w}x${h} the focus ring shows on all four sides, inside the visible area`, [await focus(), await ringFits()], ['stage', true])
}
await win.setViewportSize({ width: 1440, height: 880 }); await wait(300)

// ---------- roles and names, as a screen reader gets them
const snap = await stage.ariaSnapshot()
writeFileSync(join(outputDir, 'tabfocus-slide2-aria.txt'), snap)
t.match('aria: the slide is a group named by its number and objects', snap, /group "Slide 2, 4 objects"/)
t.match('aria: text is a group with its words (never an image)', snap, /group "Text: The system is modeled|group "Text: The system is modelled/)
t.match('aria: the equation is an image named with its LaTeX', snap, /img "Equation M\\\\ddot\{q\}/)
t.equal('aria: no text object is an image', await win.locator('main.canvas .comp.type-text[role="img"]').count(), 0)

// ---------- a mouse click on the slide: no ring, and every shortcut works as before
await key('Escape'); await key('Escape')
await win.locator('.thumb').nth(2).click(); await wait(300)
const n0 = read().slides[2].components.length
const box = await win.locator('main.canvas .comp[data-id="text-7"]').boundingBox()
await win.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await wait(200)
t.equal('a mouse click focuses the slide without a ring', [await focus(), await win.locator('main.canvas .stage').evaluate((e) => getComputedStyle(e).outlineStyle)], ['stage', 'none'])
t.equal('…and the status bar does not show the keys', await statusText().then((x) => x.includes(hint)), false)
await key('Control+c'); await key('Control+v')
t.ok('after the click: Ctrl+C, Ctrl+V paste a copy', await until(() => read().slides[2].components.length === n0 + 1))
await key('Control+z')
t.ok('Ctrl+Z takes it back', await until(() => read().slides[2].components.length === n0))
await win.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await wait(200)
await key('Control+d')
t.ok('Ctrl+D duplicates', await until(() => read().slides[2].components.length === n0 + 1))
await key('Control+z'); await until(() => read().slides[2].components.length === n0)
await win.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await wait(200)
const x0 = read().slides[2].components.find((c) => c.id === 'text-7').layout.x
await key('ArrowRight')
t.ok('arrows nudge', await until(() => read().slides[2].components.find((c) => c.id === 'text-7').layout.x === x0 + 10))
await key('Delete')
t.ok('Delete deletes', await until(() => !read().slides[2].components.some((c) => c.id === 'text-7')))
await key('Control+z')
t.ok('Ctrl+Z brings it back', await until(() => read().slides[2].components.some((c) => c.id === 'text-7')))
await win.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await wait(200)
await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await win.mouse.down({ button: 'right' })
await win.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 - 40, { steps: 3 }); await win.mouse.move(box.x + box.width / 2 + 85, box.y + box.height / 2 - 85, { steps: 3 }); await wait(150)
t.ok('a right-drag opens the quick wheel', await until(() => win.locator('.quick-wheel').count().then((n) => n === 1), 2000))
await win.mouse.up({ button: 'right' }); await key('Escape')
await win.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await wait(200)
await key('F5')
t.ok('F5 starts the slide show', await until(() => win.locator('.presenter').first().isVisible()))
await win.keyboard.press('Escape'); await win.waitForSelector('.presenter', { state: 'detached' })

// ---------- B3: with the slide list focused, Delete deletes the slide; a click on the slide takes Delete back
const nSlides = read().slides.length
await win.locator('.thumb').nth(2).click(); await wait(300)
t.equal('a click on a thumbnail focuses it', await focus(), 'thumb 3')
await key('Delete')
t.ok('Delete on the focused slide list deletes the slide', await until(() => read().slides.length === nSlides - 1))
const slideNote = win.locator('.ui-toast', { hasText: /^Deleted slide/ })
t.match('…with the note that offers Undo', await slideNote.innerText(), /^Deleted slide 3/)
await slideNote.getByRole('button', { name: 'Undo' }).click()
t.ok('…and Undo brings it back', await until(() => read().slides.length === nSlides))
await win.locator('.thumb').nth(1).click(); await wait(300)
await key('Backspace')
t.ok('Backspace does the same', await until(() => read().slides.length === nSlides - 1))
await win.keyboard.press('Control+z')
await until(() => read().slides.length === nSlides)
await win.locator('.thumb').nth(1).click(); await wait(300)
const eqBox = await win.locator('main.canvas .comp[data-id="eq-1"]').boundingBox()
await win.mouse.click(eqBox.x + eqBox.width / 2, eqBox.y + eqBox.height / 2); await wait(200)
await key('Delete')
t.ok('after a click on the slide, Delete deletes the object, not the slide', await until(() => read().slides.length === nSlides && !read().slides[1].components.some((c) => c.id === 'eq-1')))
await win.keyboard.press('Control+z')
await until(() => read().slides[1].components.some((c) => c.id === 'eq-1'))

t.equal('no errors in the console', s.errors, [])
await s.close()
t.finish()

// W17.2 small edges (design/fixes-area-1.md): picking the theme already in use adds no undo step (T1), a footer too
// long is refused in one plain sentence (F1), an equation emptied in its field goes when the field is left, and one
// undo brings it back (E1), a crop's undo step is named "Crop" (C1), and a video's Start and Stop fields keep to the
// clip: Stop after Start, both inside the clip's length (M2).
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, fixture, FORMAT, launchApp } from './helpers.mjs'

const t = checker('smalledges')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const dir = join(library, 'Edges')
mkdirSync(join(dir, 'assets'), { recursive: true })
copyFileSync(fixture('clip.mp4'), join(dir, 'assets', 'clip.mp4'))
copyFileSync(fixture('photo.png'), join(dir, 'assets', 'photo.png'))
const file = join(dir, 'Edges.scistage')
writeFileSync(file, JSON.stringify({
  schemaVersion: FORMAT,
  title: 'Edges',
  slides: [{
    id: 'one',
    components: [
      { id: 'pic', type: 'image', layout: { x: 100, y: 100, w: 800, h: 600 }, props: { src: 'assets/photo.png' } },
      { id: 'vid', type: 'video', layout: { x: 1100, y: 100, w: 640, h: 360 }, props: { src: 'assets/clip.mp4', muted: true, autoplay: false } },
      // Old data: a border past the new limit (200 px). It stays as it is and can still be moved.
      { id: 'thick', type: 'shape', layout: { x: 1100, y: 600, w: 300, h: 300 }, props: { stroke: { width: 500 } } }
    ]
  }]
}))

const s = await launchApp({}, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')
const read = () => JSON.parse(readFileSync(file, 'utf8'))
const comps = () => read().slides[0].components
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const wait = (ms) => win.waitForTimeout(ms)
const stage = win.locator('main.canvas .stage').first()
const at = async (x, y) => { const b = await stage.boundingBox(); return [b.x + (x / 1920) * b.width, b.y + (y / 1080) * b.height] }
const undoTip = () => win.locator('.toolbar button[aria-label^="Undo"]').getAttribute('aria-label')
const status = () => win.locator('footer.status').innerText()
const pickTab = async (name) => { await win.locator('.props [role=tablist]').getByRole('tab', { name, exact: true }).click(); await wait(200) }
const select = async (x, y) => { await win.keyboard.press('Escape'); await win.keyboard.press('Escape'); await win.mouse.click(...(await at(x, y))); await wait(250) }
const field = (label) => win.locator(`.props [aria-label="${label}"]`).first()
const typeInto = async (label, text) => { await field(label).click(); await win.keyboard.press('Control+a'); await win.keyboard.type(text); await win.keyboard.press('Enter'); await wait(400) }

// ---------- T1: the theme already in use adds no undo step
await select(1500, 1000)
await pickTab('Theme')
const tip0 = await undoTip()
const on = win.locator('.theme-card[aria-pressed=true]')
t.equal('T1: the theme in use is marked', await on.count(), 1)
await on.first().click(); await wait(400)
t.equal('T1: picking the theme already in use adds no undo step', await undoTip(), tip0)

// ---------- F1: a footer over 200 letters is refused in one plain sentence
await pickTab('Presentation')
await win.getByLabel('Footer text').fill('x'.repeat(201)); await wait(400)
t.match('F1: the status line says the limit in plain words', await status(), /^A footer holds at most 200 letters\. Nothing was changed\.$/m)
t.ok('F1: …with no command words', !/deck\.set|footer\.text|Too big/i.test(await status()))
t.equal('F1: …and the file keeps its footer', read().footer?.text ?? '', '')

// ---------- One rule for the status line (design, Dec 8): a one-off line clears on the next change of selection
// (or deck, or slide), or after 10 s; a line describing a lasting state stays.
const FOOTER_LINE = /A footer holds at most 200 letters/
await win.getByLabel('Footer text').fill('y'.repeat(201)); await wait(300)
t.match('status: the refusal shows', await status(), FOOTER_LINE)
await win.mouse.click(...(await at(500, 400))); await wait(300)
t.ok('status: a new selection clears it', !FOOTER_LINE.test(await status()), await status())
await win.keyboard.press('Escape'); await win.keyboard.press('Escape')
await pickTab('Presentation')
await win.getByLabel('Footer text').fill('z'.repeat(201)); await wait(300)
t.match('status: shown again', await status(), FOOTER_LINE)
await wait(10500)
t.ok('status: after 10 s it is gone by itself', !FOOTER_LINE.test(await status()), await status())
await win.getByLabel('Footer text').fill(''); await wait(200)
await s.menu('addRect'); await wait(300)
const TOOL_LINE = /Drag on the slide to draw the shape/
t.match('status: a lasting line (the tool waiting for a drag) shows', await status(), TOOL_LINE)
await wait(10500)
t.match('status: …and is still there after 10 s', await status(), TOOL_LINE)
await win.locator('main.canvas .stage-outer').focus(); await win.keyboard.press('Escape'); await wait(200)
t.ok('status: Esc puts the tool away', !TOOL_LINE.test(await status()), await status())

// ---------- C1: a crop's undo step is named "Crop"
await select(500, 400)
await pickTab('Media')
await win.locator('.props button', { hasText: /^Crop$/ }).first().click(); await wait(300)
const hE = win.locator('.crop-handle.h-e').first()
const b = await hE.boundingBox()
await win.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await win.mouse.down()
await win.mouse.move(b.x + b.width / 2 - 120, b.y + b.height / 2, { steps: 6 }); await win.mouse.up(); await wait(200)
await win.keyboard.press('Enter'); await wait(400)
t.ok('C1: the crop is applied', await until(() => (comps().find((c) => c.id === 'pic')?.props.crop?.r ?? 0) > 0), JSON.stringify(comps().find((c) => c.id === 'pic')?.props.crop))
t.equal('C1: …and the undo step is named "Crop"', await undoTip(), 'Undo: Crop')
await win.locator('.props button', { hasText: /^Crop$/ }).nth(1).click(); await wait(400)
t.equal('C1: Reset crop is named too', await undoTip(), 'Undo: Reset crop')

// ---------- M2: Start and Stop keep to the clip
await select(1400, 250)
await pickTab('Media')
await until(() => win.evaluate(() => Number.isFinite(document.querySelector('main.canvas .comp[data-id="vid"] video')?.duration)))
const vid = () => comps().find((c) => c.id === 'vid').props
await typeInto('Stop at (seconds)', '99')
t.ok('M2: a stop past the end of the 4 s clip is cut to 4', await until(() => vid().end === 4), JSON.stringify(vid()))
await typeInto('Start at (seconds)', '99')
t.ok('M2: a start past the stop is cut to just before it (3.9)', await until(() => vid().start === 3.9), JSON.stringify(vid()))
await typeInto('Start at (seconds)', '2')
await typeInto('Stop at (seconds)', '1')
t.ok('M2: a stop before the start is cut to just after it (2.1)', await until(() => vid().start === 2 && vid().end === 2.1), JSON.stringify(vid()))

// ---------- F2: old data: the 500 px border stays and the shape still moves; the Width field stops at 200
await select(1250, 750)
await win.keyboard.press('ArrowRight'); await wait(300)
t.ok('F2: the shape with an old 500 px border still moves by arrow key', await until(() => comps().find((c) => c.id === 'thick')?.layout.x === 1110), JSON.stringify([comps().find((c) => c.id === 'thick')?.layout, await win.evaluate(() => document.activeElement?.className), await win.locator('main.canvas .selection').count()]))
t.equal('F2: …and keeps its border', comps().find((c) => c.id === 'thick').props.stroke.width, 500)

// ---------- E1: an equation emptied in its field goes when the field is left; one undo brings it back
await win.keyboard.press('Escape'); await win.keyboard.press('Escape')
await s.menu('addEquation'); await wait(300)
const n0 = await until(() => comps().some((c) => c.type === 'latex'))
const eqId = comps().find((c) => c.type === 'latex')?.id
const latex0 = comps().find((c) => c.type === 'latex')?.props.latex
const box = win.locator('.props textarea').first()
await box.click(); await win.keyboard.press('Control+a'); await win.keyboard.press('Backspace'); await wait(300)
t.ok('E1: an equation was added', n0 && !!eqId)
// The window losing focus (Alt+Tab to copy a formula) is not leaving the field: the equation stays (audit on PR 111).
// Under Xvfb there is no window manager, so a real switch to another window never makes document.hasFocus() false
// (tried: a second BrowserWindow focused). The page is told what the browser says then instead: the window has no
// focus, and the field gets the blur that a window switch sends.
await win.evaluate(() => {
  const real = Document.prototype.hasFocus
  document.hasFocus = () => false
  document.querySelector('.props textarea')?.blur()
  setTimeout(() => { document.hasFocus = real }, 500)
})
await wait(700)
t.ok('E1: when the window loses focus, the emptied equation stays', comps().some((c) => c.id === eqId), JSON.stringify(comps().map((c) => c.id)))
await box.focus(); await wait(200)
await win.keyboard.press('Tab'); await wait(400)
t.ok('E1: leaving the emptied field removes the equation', await until(() => !comps().some((c) => c.id === eqId)), JSON.stringify(comps().map((c) => c.id)))
await win.keyboard.press('Escape'); await win.keyboard.press('Escape')
await win.mouse.click(...(await at(1500, 1000))); await wait(200)
await win.keyboard.press('Control+z'); await wait(400)
t.ok('E1: one undo brings it back with its equation', await until(() => comps().find((c) => c.id === eqId)?.props.latex === latex0), JSON.stringify(comps().find((c) => c.id === eqId)?.props))

t.equal('no errors in the console', s.errors, [])
await s.close()
t.finish()

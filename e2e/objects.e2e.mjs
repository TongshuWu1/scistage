// Object basics, part 1 (spec K1): rotation, shadow, text padding and the move to format 2.
// Everything is done with the mouse and the keyboard, and checked in the file that autosave writes.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp, outputDir, FORMAT } from './helpers.mjs'

const t = checker('objects')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-objects-'))
let s = await launchApp({}, { library, userData })
let { win } = s
const dir = join(library, 'Example presentation')
const file = join(dir, 'Example presentation.scistage')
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
const pickTab = async (name) => { const b = win.locator('.props-rail').getByRole('tab', { name, exact: true }); if ((await b.getAttribute('aria-selected')) !== 'true') await b.click() }
const field = (label) => win.locator(`.props input[aria-label="${label}"]`)
const type = async (label, text) => { await field(label).click(); await win.keyboard.press('Control+a'); await win.keyboard.type(text); await win.keyboard.press('Enter'); await wait(120) }
const rowsShown = () => win.locator('.props .prop-panel:not(.closed) .prop-row').evaluateAll((els) => els.map((e) => e.dataset.row))
const undoTip = () => win.locator('.toolbar button[aria-label^="Undo"]').getAttribute('aria-label')
const shape = () => read().slides[2].components.find((c) => c.type === 'shape')
const saved = async (fn) => ((await until(() => fn(shape(), read()))) ? shape() : null)
/** The middle of a handle of the selection, on the screen. */
const handle = async (sel) => { const b = await win.locator(`main.canvas .overlay ${sel}`).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2] }
const drag = async (from, to, keys = []) => {
  await win.mouse.move(...from); await win.mouse.down()
  for (const k of keys) await win.keyboard.down(k)
  await win.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 3 }); await win.mouse.move(...to, { steps: 3 })
  return async () => { await win.mouse.up(); for (const k of keys) await win.keyboard.up(k); await wait(150) }
}

// ---------- a shape with text on the third slide, which has room for it
await win.locator('.thumb').nth(2).click(); await wait(200)
await s.menu('addRect'); await wait(100)
{
  const [x1, y1] = await at(1100, 560); const [x2, y2] = await at(1500, 800)
  await win.mouse.move(x1, y1); await win.mouse.down(); await win.mouse.move(x2, y2, { steps: 5 }); await win.mouse.up()
}
await win.keyboard.type('Shadowword'); await win.keyboard.press('Escape'); await wait(200)
let sh = await saved((c) => !!c && c.props.content.length > 0)
t.ok('a shape was drawn', !!sh && sh.layout.x === 1100 && sh.layout.w === 400)
t.equal('format: the file is the current format and the shape has the fields of format 2', [read().schemaVersion, sh.rotation, sh.locked, sh.hidden, sh.props.shadow, sh.props.padding, read().slides[2].layout], [FORMAT, 0, false, false, null, { t: 12, r: 20, b: 12, l: 20 }, 'content']) // the sample's slides know their layouts

// ---------- the rotate handle
t.equal('rotate handle: one, above the selection', await win.locator('main.canvas [data-testid=rotate-handle]').count(), 1)
{
  const from = await handle('[data-testid=rotate-handle]')
  const release = await drag(from, [from[0] + 83, from[1] + 47], ['Shift'])
  t.match('rotating: a label next to the pointer shows the angle', await win.locator('main.canvas .angle-label').innerText(), /^\d+°$/)
  await win.screenshot({ path: join(outputDir, 'objects-rotating.png') })
  await release()
}
sh = await saved((c) => c.rotation !== 0)
t.ok('rotate handle with Shift: the angle is a multiple of 15°', !!sh && sh.rotation % 15 === 0 && sh.rotation > 0 && sh.rotation < 90)
t.equal('rotate handle: the box itself did not change', sh?.layout, { x: 1100, y: 560, w: 400, h: 240 })
t.equal('rotate handle: one undo step, named', await undoTip(), 'Undo: Rotate')
t.equal('rotating: the label is gone afterwards', await win.locator('main.canvas .angle-label').count(), 0)
await s.menu('undo'); await wait(200)
sh = await saved((c) => c.rotation === 0)
t.ok('undo puts the angle back', !!sh)
{
  // Without a key the angle sticks to upright when it is close: 2° away ends at 0.
  const from = await handle('[data-testid=rotate-handle]')
  const c = await at(1300, 680)
  const r = Math.hypot(from[0] - c[0], from[1] - c[1])
  const a = (2 * Math.PI) / 180
  const near = [c[0] + r * Math.sin(a), c[1] - r * Math.cos(a)]
  // Out to the side first and then back, so that the drag is a real one and not a click.
  const turnTo = async (keys) => {
    await win.mouse.move(...from); await win.mouse.down()
    for (const k of keys) await win.keyboard.down(k)
    await win.mouse.move(from[0] + 60, from[1] + 30, { steps: 3 }); await win.mouse.move(...near, { steps: 3 })
    const label = await win.locator('main.canvas .angle-label').innerText()
    await win.mouse.up(); for (const k of keys) await win.keyboard.up(k)
    return label
  }
  t.equal('rotate handle: sticks to upright within 3°', await turnTo([]), '0°')
  t.equal('rotate handle with Alt: no sticking', await turnTo(['Alt']), '2°')
  sh = await saved((c) => c.rotation === 2)
  t.ok('rotate handle with Alt: the angle is saved', !!sh)
}

// ---------- Rotation in Properties
t.ok('Transform has a Rotation row', (await rowsShown()).includes('Rotation'))
await type('Rotation', '30')
sh = await saved((c) => c.rotation === 30)
t.ok('typed angle', !!sh)
t.match('the object is drawn turned', await win.locator('main.canvas .comp.type-shape').last().evaluate((el) => getComputedStyle(el).rotate), /^30deg$/)
await type('Rotation', '-90')
sh = await saved((c) => c.rotation === 270)
t.ok('typed angle: -90 is kept as 270', !!sh)
await type('Rotation', '30'); await saved((c) => c.rotation === 30)
await wait(1100)
await win.locator('.props button[aria-label="Rotate 90° right"]').click()
sh = await saved((c) => c.rotation === 120)
t.ok('button: Rotate 90° right', !!sh)
await win.locator('.props button[aria-label="Rotate 90° left"]').click()
sh = await saved((c) => c.rotation === 30)
t.ok('button: Rotate 90° left', !!sh)

// ---------- resizing a turned box: the opposite corner stays where it is on the screen
{
  const before = await handle('.handle.h-nw')
  const from = await handle('.handle.h-se')
  await (await drag(from, [from[0] + 70, from[1] + 25]))()
  sh = await saved((c) => c.layout.w !== 400)
  const after = await handle('.handle.h-nw')
  t.ok('resize at 30°: the size changed', !!sh && sh.layout.w > 400 && sh.rotation === 30)
  t.ok(`resize at 30°: the opposite corner stayed in place (moved ${Math.hypot(after[0] - before[0], after[1] - before[1]).toFixed(2)} px)`, Math.hypot(after[0] - before[0], after[1] - before[1]) <= 1)
  const edge = await handle('.handle.h-s')
  const top = await handle('.handle.h-n')
  await (await drag(edge, [edge[0] - 20, edge[1] + 35]))()
  await until(() => shape().layout.h > sh.layout.h)
  const top2 = await handle('.handle.h-n')
  t.ok('resize at 30° by an edge: the opposite edge stayed in place', Math.hypot(top2[0] - top[0], top2[1] - top[1]) <= 1 && shape().layout.w === sh.layout.w && shape().layout.h > sh.layout.h)
  t.equal('resize handles: the pointer turns with the object', await win.locator('main.canvas .overlay .handle.h-n').evaluate((el) => getComputedStyle(el).cursor), 'nesw-resize')
}

// ---------- right-click > Rotate
{
  const p = await at(1300, 680)
  await win.mouse.click(...p, { button: 'right' })
  await win.getByRole('menuitem', { name: 'Rotate', exact: true }).click()
  await win.getByRole('menuitem', { name: 'Reset rotation', exact: true }).click()
  sh = await saved((c) => c.rotation === 0)
  t.ok('right-click > Rotate > Reset rotation', !!sh)
  await s.menu('undo'); await saved((c) => c.rotation === 30)
}

// ---------- a line has no angle
await s.menu('addLine'); await wait(100)
{
  const [x1, y1] = await at(200, 950); const [x2, y2] = await at(500, 1000)
  await win.mouse.move(x1, y1); await win.mouse.down(); await win.mouse.move(x2, y2, { steps: 4 }); await win.mouse.up(); await wait(300)
}
t.ok('line: no Rotation row and no rotate handle', !(await rowsShown()).includes('Rotation') && (await win.locator('main.canvas [data-testid=rotate-handle]').count()) === 0)
t.ok('line: the file has no rotation for it', await until(() => { const l = read().slides[2].components.find((c) => c.type === 'line'); return l && !('rotation' in l) && l.props.shadow === null }))

// ---------- shadow
await win.mouse.click(...(await at(1300, 680))); await wait(200)
await pickTab('Style')
const shadowPanel = win.locator('.props [data-panel="style.shadow"]')
t.equal('shadow off: the panel is only its header with a switch', [await shadowPanel.locator('.prop-row').count(), await shadowPanel.locator('input[role=switch]').isChecked()], [0, false])
await shadowPanel.locator('.prop-switch').click()
sh = await saved((c) => c.props.shadow !== null)
t.equal('shadow on: starts as Soft', sh?.props.shadow, { color: '#000000', opacity: 0.25, blur: 24, x: 0, y: 8 })
t.equal('shadow on: its rows', await shadowPanel.locator('.prop-row').evaluateAll((els) => els.map((e) => e.dataset.row)), ['Style', 'Color', 'Opacity', 'Blur', 'Offset'])
t.equal('shadow: Style says Soft', await shadowPanel.locator('select').inputValue(), 'soft')
{
  const layer = win.locator('main.canvas .comp.type-shape .shadow-layer').last()
  const css = await layer.evaluate((el) => { const c = getComputedStyle(el); return { filter: c.filter, opacity: c.opacity, pointer: c.pointerEvents, hidden: el.getAttribute('aria-hidden'), first: el.parentElement.firstElementChild === el, translate: c.translate } })
  t.equal('shadow layer: behind the object, blurred by half the blur, never clickable or read out', [css.filter, css.opacity, css.pointer, css.hidden, css.first], ['blur(12px)', '0.25', 'none', 'true', true])
  // The shape is turned by 30°, and the shadow still falls straight down on the slide: (0, 8) turned back by 30°.
  const [tx, ty] = css.translate.split(' ').map(parseFloat)
  t.ok('shadow layer: the offset stays in slide directions when the object is turned', Math.abs(tx - 4) < 0.01 && Math.abs(ty - 6.928) < 0.01)
  t.equal('shadow layer: the object itself has no filter', await win.locator('main.canvas .comp.type-shape').last().evaluate((el) => [getComputedStyle(el).filter, getComputedStyle(el.querySelector(':scope > .shape')).filter]), ['none', 'none'])
}
await shadowPanel.locator('select').selectOption('lifted')
sh = await saved((c) => c.props.shadow?.blur === 40)
t.equal('shadow: Lifted', sh?.props.shadow, { color: '#000000', opacity: 0.3, blur: 40, x: 0, y: 18 })
await wait(1100)
await type('Blur', '10')
sh = await saved((c) => c.props.shadow?.blur === 10)
t.ok('shadow: a number changed by hand makes the style Custom', !!sh && (await shadowPanel.locator('select').inputValue()) === 'custom')
await type('Blur', '500')
sh = await saved((c) => c.props.shadow?.blur !== 10)
t.equal('shadow: blur cannot go past 200', sh?.props.shadow.blur, 200)
await shadowPanel.locator('select').selectOption('hard')
sh = await saved((c) => c.props.shadow?.blur === 0)
t.equal('shadow: Hard has no blur, and the layer still has a filter', [sh?.props.shadow, await win.locator('main.canvas .comp.type-shape .shadow-layer').last().evaluate((el) => getComputedStyle(el).filter)], [{ color: '#000000', opacity: 0.35, blur: 0, x: 6, y: 6 }, 'blur(0px)'])
await win.screenshot({ path: join(outputDir, 'objects-shadow.png') })

// ---------- text padding
await pickTab('Text')
t.ok('Text box panel has the padding rows', (await rowsShown()).includes('Padding'))
t.equal('padding: a shape shows the room it always had', [await field('Padding L').inputValue(), await field('Padding R').inputValue(), await field(' T').inputValue(), await field(' B').inputValue()], ['20', '20', '12', '12'])
await type('Padding L', '60')
sh = await saved((c) => c.props.padding.l === 60)
t.ok('padding: typed', !!sh)
t.equal('padding: the text area has it', await win.locator('main.canvas .comp.type-shape > .shape .rt-box').last().evaluate((el) => getComputedStyle(el).padding), '12px 20px 12px 60px')
await win.mouse.dblclick(...(await at(1300, 680))); await win.waitForSelector('main.canvas .rt-mount .rt'); await wait(300)
t.equal('padding: the same while typing, so the text does not jump', await win.locator('main.canvas .rt-box:has(.rt-mount)').evaluate((el) => getComputedStyle(el).padding), '12px 20px 12px 60px')
await win.keyboard.press('Escape'); await wait(200)
await win.locator('.props .prop-row[data-row="Padding"]').click({ button: 'right' }); await win.getByRole('menuitem', { name: 'Reset to default', exact: true }).click()
sh = await saved((c) => c.props.padding.l === 20)
t.ok('padding: reset gives the default of the kind', !!sh)

// A text box: no padding by default, and "resize the box to fit" counts the padding in.
await win.keyboard.press('Escape')
await s.menu('addText'); await win.waitForSelector('main.canvas .rt-mount .rt'); await wait(300)
await win.keyboard.type('Castword'); await win.keyboard.press('Escape'); await wait(300)
const textBox = () => read().slides[2].components.findLast((c) => c.type === 'text')
await until(() => JSON.stringify(textBox().props.content).includes('Castword'))
t.equal('text box: no padding and no shadow to start with', [textBox().props.padding, textBox().props.shadow], [{ t: 0, r: 0, b: 0, l: 0 }, null])
await pickTab('Style')
await shadowPanel.locator('.prop-switch').click()
t.ok('text box: shadow on', await until(() => textBox().props.shadow !== null))
t.equal('text box: the shadow is the letters again, in the shadow colour', await win.locator('main.canvas .comp.type-text .shadow-layer .rt').last().evaluate((el) => [el.textContent, getComputedStyle(el.querySelector('p')).color]), ['Castword', 'rgb(0, 0, 0)'])

// ---------- PDF: text with a shadow is still text, and each word is there once
{
  const pdf = join(mkdtempSync(join(tmpdir(), 'scistage-objects-pdf-')), 'shadows.pdf')
  await s.stubMessageBox(0); await s.stubSave(pdf)
  await win.evaluate(() => { const el = document.querySelector('.status'); if (el) el.setAttribute('data-seen', el.textContent ?? '') })
  await s.menu('exportPdf')
  await win.waitForFunction(() => { const el = document.querySelector('.status'); const text = el?.textContent ?? ''; return /Exported|Could not/.test(text) && text !== el?.getAttribute('data-seen') }, null, { timeout: 60000 })
  t.match('PDF export with shadows', await s.status(), /^Exported a PDF with 3 pages: /)
  // -raw keeps the words of turned text whole: the shape is turned by 30°.
  const out = spawnSync('pdftotext', ['-raw', pdf, '-'])
  if (out.error) console.log('  (pdftotext is not installed: the check of the words in the PDF was skipped)')
  else {
    const text = out.stdout.toString()
    const count = (w) => text.split(w).length - 1
    t.equal('PDF: each word with a shadow is in the text once', [count('Shadowword'), count('Castword')], [1, 1])
  }
}

// ---------- a group with something turned in it resizes in proportion only
await win.keyboard.press('Escape')
await win.keyboard.press('Control+a'); await wait(150)
await win.keyboard.press('Control+g')
t.ok('group made', await until(() => read().slides[2].components.some((c) => c.type === 'group')))
const group = () => read().slides[2].components.find((c) => c.type === 'group')
t.equal('group: upright, with its turned child keeping its angle', [group().rotation, group().children.find((c) => c.type === 'shape').rotation], [0, 30])
t.equal('group with a turned child: corner handles only', await win.locator('main.canvas .overlay .selection.handles .handle:not(.rotate-handle)').count(), 4)
{
  const g0 = group().layout
  const from = await handle('.handle.h-se')
  await (await drag(from, [from[0] + 60, from[1] + 5]))()
  await until(() => group().layout.w !== g0.w)
  const g1 = group().layout
  t.ok('group with a turned child: keeps its shape', g1.w > g0.w && Math.abs(g1.w / g1.h - g0.w / g0.h) < 0.01)
}
// Turn the group, then ungroup: nothing moves on the slide.
await pickTab('Object')
await type('Rotation', '40')
await until(() => group().rotation === 40)
const cornersOnScreen = () => win.locator('main.canvas .stage .comp.type-shape').last().evaluate((el) => { const b = el.getBoundingClientRect(); return [b.x, b.y, b.width, b.height] })
const beforeUngroup = await cornersOnScreen()
await win.keyboard.press('Control+Shift+g')
t.ok('ungrouped', await until(() => !read().slides[2].components.some((c) => c.type === 'group')))
await wait(200)
const afterUngroup = await cornersOnScreen()
t.ok('ungrouping a turned group: the shape stays where it was', beforeUngroup.every((v, i) => Math.abs(v - afterUngroup[i]) <= 1))
t.equal('ungrouping a turned group: the angles add up', shape().rotation, 70)
await s.close()

// ---------- a presentation saved by an older SciStage (format 1), with a version in its history
{
  const lib = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
  s = await launchApp({}, { library: lib, userData: mkdtempSync(join(tmpdir(), 'scistage-objects-')) })
  win = s.win
  const d = join(lib, 'Example presentation')
  const f = join(d, 'Example presentation.scistage')
  const v1 = join(d, '.scistage', 'versions', 'v0001.json')
  await win.keyboard.press('Control+s'); await win.waitForSelector('.saved-version'); await win.keyboard.press('Escape')
  await until(() => readFileSync(v1, 'utf8').length > 0)
  await s.close()
  /** The file as SciStage 0.17 wrote it: format 1, without any of the fields format 2 added. */
  const old = (text) => {
    const deck = JSON.parse(text)
    deck.schemaVersion = 1
    const strip = (c) => { delete c.rotation; delete c.locked; delete c.hidden; if (c.props) { delete c.props.shadow; delete c.props.padding } (c.children ?? []).forEach(strip) }
    for (const sl of deck.slides) { delete sl.layout; sl.components.forEach(strip) }
    return JSON.stringify(deck, null, 2) + '\n'
  }
  writeFileSync(f, old(readFileSync(f, 'utf8')))
  writeFileSync(v1, old(readFileSync(v1, 'utf8')))
  s = await launchApp({}, { library: lib, userData: mkdtempSync(join(tmpdir(), 'scistage-objects-')), home: true, args: [f] })
  win = s.win
  t.ok('format 1: the presentation opens', await until(async () => (await win.locator('.thumb').count()) === 3, 8000))
  t.equal('format 1: opening alone does not rewrite the file', JSON.parse(readFileSync(f, 'utf8')).schemaVersion, 1)
  await win.locator('.topbar .chip-button').click(); await win.waitForSelector('.versions')
  await win.locator('.version-row[data-version="V1"]').click()
  t.ok('format 1: a version from the old format can be looked at', await until(async () => /^Viewing V1 /.test(await win.locator('.ui-banner').innerText())) && (await win.locator('main.canvas .comp').count()) > 0)
  await win.getByRole('button', { name: 'Back to current' }).click(); await wait(300)
  await s.menu('addText'); await win.waitForSelector('main.canvas .rt-mount .rt'); await wait(300)
  await win.keyboard.type('NEW IN FORMAT 2'); await win.keyboard.press('Escape')
  t.ok('format 1: the next save writes the current format with the new fields', await until(() => { const k = JSON.parse(readFileSync(f, 'utf8')); return k.schemaVersion === FORMAT && k.slides.every((sl) => Array.isArray(sl.beats) && sl.components.every((c) => !('step' in c))) && k.footer?.number === true && k.slides[0].layout === null && k.slides.every((sl) => sl.components.every((c) => c.locked === false && c.hidden === false)) && readFileSync(f, 'utf8').includes('NEW IN FORMAT 2') }))
  await win.locator('.version-row[data-version="V1"]').click({ button: 'right' }); await win.getByRole('menuitem', { name: 'Restore this version', exact: true }).click()
  t.ok('format 1: an old version can be restored, and is then the current format', await until(() => { const k = JSON.parse(readFileSync(f, 'utf8')); return k.schemaVersion === FORMAT && !readFileSync(f, 'utf8').includes('NEW IN FORMAT 2') }))
  t.equal('format 1: no errors on the way', s.errors, [])
  await s.close()
}
t.finish()

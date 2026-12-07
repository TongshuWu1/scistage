// How it feels to use (spec V7): the right-click list, the mini toolbar, the quick wheel and the
// colour wheel. Done with the mouse and the keyboard, and checked in the file that autosave writes.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp, outputDir } from './helpers.mjs'

const t = checker('interactions')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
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
const stage = win.locator('main.canvas .stage').first()
const at = async (x, y) => { const b = await stage.boundingBox(); return [b.x + (x / 1920) * b.width, b.y + (y / 1080) * b.height] }
const comps = () => read().slides[0].components
const shape = () => comps().find((c) => c.type === 'shape')
const savedShape = async (fn) => ((await until(() => fn(shape()))) ? shape() : null)
const rows = (menu = '.context-menu > .ui-menu') => win.locator(`${menu} > .ui-menu-row > [role=menuitem]`).evaluateAll((els) => els.map((e) => e.querySelector('.ui-menu-label').textContent))
const undoTip = () => win.locator('.toolbar button[aria-label^="Undo"]').getAttribute('aria-label')
/** Press the right button at a slide point, drag by (dx, dy) screen pixels, and keep holding. */
const rightDrag = async (from, dx, dy, pause = 150) => {
  const [x, y] = await at(...from)
  await win.mouse.move(x, y); await win.mouse.down({ button: 'right' })
  await win.mouse.move(x + dx / 2, y + dy / 2, { steps: 3 }); await win.mouse.move(x + dx, y + dy, { steps: 3 })
  await wait(pause)
}
const release = async () => { await win.mouse.up({ button: 'right' }); await wait(200) }

// A shape to work on, away from the sample's text.
await s.menu('addRoundRect'); await wait(100)
{
  const [x1, y1] = await at(1300, 700); const [x2, y2] = await at(1700, 900)
  await win.mouse.move(x1, y1); await win.mouse.down(); await win.mouse.move(x2, y2, { steps: 5 }); await win.mouse.up()
}
t.ok('a shape to work on', !!(await savedShape((c) => !!c)))
const MID = [1500, 800]

// ---------- the mini toolbar
const mini = win.locator('.mini-toolbar')
t.ok('mini toolbar: shown for the selected shape', await until(() => mini.isVisible()))
{
  const bar = await mini.boundingBox(); const sel = await win.locator('main.canvas .overlay .selection').first().boundingBox()
  // A text box lies just above this shape, so the bar goes below, where it covers nothing.
  t.ok('mini toolbar: 12 px below the selection when another object is above', Math.abs(bar.y - (sel.y + sel.height) - 12) <= 2, `gap ${bar.y - (sel.y + sel.height)}`)
  await win.locator('main.canvas .comp.editable').first().click(); await wait(200)
  const bar2 = await mini.boundingBox(); const sel2 = await win.locator('main.canvas .overlay .selection').first().boundingBox()
  t.ok('mini toolbar: 12 px above the selection when that room is free', Math.abs(sel2.y - (bar2.y + bar2.height) - 12) <= 2, `gap ${sel2.y - (bar2.y + bar2.height)}`)
  await win.mouse.click(...(await at(...MID))); await wait(200)
}
t.equal('mini toolbar: the buttons for a shape', await mini.locator('button, select').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label'))), ['Fill color', 'Text color', 'Bold', 'Font size', 'Duplicate', 'Delete', 'More'])
await mini.getByRole('button', { name: 'Bold' }).click()
t.ok('mini toolbar: Bold', !!(await savedShape((c) => c.props.bold === true)))
t.equal('mini toolbar: one undo step, named', await undoTip(), 'Undo: Change objects')
await mini.locator('select').selectOption('48')
t.ok('mini toolbar: font size', !!(await savedShape((c) => c.props.fontSize === 48)))
{
  // It hides while the shape is dragged, and comes back when the button is let go.
  const [x, y] = await at(...MID)
  await win.mouse.move(x, y); await win.mouse.down(); await win.mouse.move(x + 20, y + 10, { steps: 4 })
  t.equal('mini toolbar: hidden during a drag', await mini.count(), 0)
  await win.mouse.move(x, y, { steps: 4 }); await win.mouse.up()
  t.ok('mini toolbar: back after the drag', await until(() => mini.isVisible()))
}
await mini.getByRole('button', { name: 'More' }).click()
t.ok('mini toolbar: More opens the list', await until(() => win.locator('.context-menu').isVisible()))
await win.keyboard.press('Escape')
await win.mouse.dblclick(...(await at(...MID))); await wait(400)
t.equal('typing: the format row in place of the mini toolbar', [await mini.count(), await win.locator('.format-row').count()], [0, 1])
t.equal('typing: one frame around the box, no second outline around the words', await win.locator('main.canvas .ProseMirror').evaluate((el) => [document.activeElement === el, getComputedStyle(el).outlineStyle]), [true, 'none'])
await win.keyboard.press('Escape'); await wait(200)
t.equal('after typing: the mini toolbar again, no format row', [await mini.count(), await win.locator('.format-row').count()], [1, 0])
await s.clickMenu(['View', 'Mini Toolbar']); await wait(200)
t.equal('View > Mini Toolbar switches it off', await mini.count(), 0)
await s.clickMenu(['View', 'Mini Toolbar']); await wait(200)
t.equal('and on again', await mini.count(), 1)

// ---------- the right-click list
await win.mouse.click(...(await at(...MID)), { button: 'right' })
await win.waitForSelector('.context-menu')
t.equal('list: a quick row of five icon buttons', await win.locator('.context-menu .ui-menu-quick button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label'))), ['Cut', 'Copy', 'Paste', 'Duplicate', 'Delete'])
t.equal('list: the rows for a shape', await rows(), ['Align', 'Order', 'Rotate', 'Lock', 'Hide while editing'])
t.ok('list: every row has an icon', await win.locator('.context-menu > .ui-menu > .ui-menu-row > [role=menuitem]').evaluateAll((els) => els.every((e) => e.querySelector('.ui-menu-icon svg'))))
t.match('list: a tip about the wheel', await win.locator('.context-menu .ui-menu-footer').innerText(), /^Tip: hold the right mouse button for the quick wheel$/)
await win.keyboard.press('ArrowDown')
t.equal('list: Down marks the first row', await win.locator('.context-menu [role=menuitem].active .ui-menu-label').innerText(), 'Align')
await win.keyboard.press('ArrowRight')
t.ok('list: Right arrow opens the submenu', await until(() => win.locator('.ui-submenu').isVisible()))
t.equal('submenu: its rows', (await rows('.ui-submenu > .ui-menu')).slice(0, 3), ['Align left on slide', 'Align center on slide', 'Align right on slide'])
t.equal('submenu: the first row is marked', await win.locator('.ui-submenu [role=menuitem].active .ui-menu-label').innerText(), 'Align left on slide')
await win.screenshot({ path: join(outputDir, 'interactions-menu.png') })
await win.keyboard.press('ArrowLeft')
t.ok('submenu: Left arrow closes it, the list stays', await until(async () => (await win.locator('.ui-submenu').count()) === 0 && (await win.locator('.context-menu').count()) === 1))
await win.keyboard.press('ArrowRight'); await win.keyboard.press('Enter')
t.ok('submenu: Enter runs the command', !!(await savedShape((c) => c.layout.x === 0)))
t.equal('list: closed after the command', await win.locator('.context-menu').count(), 0)
await s.menu('undo'); await wait(200)
// The same by mouse: hover opens the submenu.
await win.mouse.click(...(await at(...MID)), { button: 'right' }); await win.waitForSelector('.context-menu')
await win.locator('.context-menu [role=menuitem]', { hasText: 'Order' }).hover()
t.ok('list: hover opens a submenu', await until(() => win.locator('.ui-submenu [role=menuitem]', { hasText: 'Send to back' }).isVisible()))
await win.locator('.ui-submenu [role=menuitem]', { hasText: 'Send to back' }).click()
t.ok('submenu by mouse: Send to back', await until(() => comps()[0].type === 'shape'))
await s.menu('undo'); await wait(200)
// The keyboard opens the list too, and Up from the first row reaches the quick row.
await win.keyboard.press('Shift+F10')
t.ok('Shift+F10 opens the list for the selection', await until(() => win.locator('.context-menu .ui-menu-quick').isVisible()))
await win.keyboard.press('ArrowDown'); await win.keyboard.press('ArrowUp')
t.equal('list: Up from the first row goes to the quick row', await win.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Cut')
await win.keyboard.press('ArrowRight'); await win.keyboard.press('ArrowRight'); await win.keyboard.press('ArrowRight')
t.equal('quick row: arrows move along it', await win.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Duplicate')
await win.keyboard.press('Enter')
t.ok('quick row: Enter duplicates', await until(() => comps().filter((c) => c.type === 'shape').length === 2))
await s.menu('undo'); await wait(200)
t.ok('one undo takes the copy away', await until(() => comps().filter((c) => c.type === 'shape').length === 1))
// On the empty slide: add things, with shapes in a submenu.
await win.mouse.click(...(await at(300, 950)), { button: 'right' }); await win.waitForSelector('.context-menu')
t.equal('empty slide: its rows', await rows(), ['Select all', 'Add text box', 'Add equation', 'Add image…', 'Add video…', 'Add shape', 'Add line', 'Add arrow'])
t.equal('empty slide: only Paste can be used in the quick row', await win.locator('.context-menu .ui-menu-quick button:not(:disabled)').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label'))), ['Paste'])
await win.keyboard.press('Escape')
t.equal('Escape closes the list', await win.locator('.context-menu').count(), 0)

// ---------- the quick wheel
// Checked at once: holding still for 350 ms opens the wheel too (further down).
await rightDrag(MID, 4, 3, 20)
t.equal('wheel: a small movement does not open it', await win.locator('.quick-wheel').count(), 0)
await release()
t.equal('a plain right-click opens the list', [await win.locator('.context-menu').count(), await win.locator('.quick-wheel').count()], [1, 0])
await win.keyboard.press('Escape')
await rightDrag(MID, 85, -85)
t.equal('wheel: opens on a right-drag', await win.locator('.quick-wheel').count(), 1)
t.equal('wheel: eight slots that keep their places', await win.locator('.quick-wheel button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label'))), ['Copy', 'Duplicate', 'Bring forward', 'Group', 'Delete', 'Send backward', 'Color', 'Animate'])
t.equal('wheel: the slot under the pointer is marked and named in the middle', [await win.locator('.quick-wheel button.on').getAttribute('aria-label'), await win.locator('.quick-wheel-middle').innerText()], ['Duplicate', 'Duplicate'])
t.equal('wheel: the list and the mini toolbar stay away', [await win.locator('.context-menu').count(), await mini.count()], [0, 0])
await win.screenshot({ path: join(outputDir, 'interactions-wheel.png') })
await release()
t.ok('wheel: letting go on Duplicate duplicates', await until(() => comps().filter((c) => c.type === 'shape').length === 2))
t.equal('wheel: gone, and no list opened', [await win.locator('.quick-wheel').count(), await win.locator('.context-menu').count()], [0, 0])
await s.menu('undo'); await wait(200)
t.ok('wheel: the copy was one undo step', await until(() => comps().filter((c) => c.type === 'shape').length === 1))
await win.mouse.click(...(await at(...MID))); await wait(150)
await win.mouse.click(...(await at(...MID)), { button: 'right' })
t.ok('after using the wheel a plain right-click still opens the list', await until(() => win.locator('.context-menu').isVisible()))
await win.keyboard.press('Escape')
// Letting go in the middle cancels; greyed slots do nothing.
await rightDrag(MID, 60, 0); await win.mouse.move(...(await at(...MID)), { steps: 3 }); await wait(100)
t.equal('wheel: back in the middle', await win.locator('.quick-wheel-middle').innerText(), 'Let go to cancel')
const before = readFileSync(file, 'utf8')
await release()
await rightDrag(MID, -70, -70)
t.equal('wheel: Animate is greyed and says why', [await win.locator('.quick-wheel button.on').getAttribute('aria-disabled'), await win.locator('.quick-wheel-middle').innerText()], ['true', 'Coming with animations'])
await release(); await wait(1200)
t.ok('wheel: cancelling and a greyed slot change nothing', readFileSync(file, 'utf8') === before && (await win.locator('.quick-wheel').count()) === 0)
// Number keys pick a slot while the wheel is open.
await rightDrag(MID, 0, 20); await win.keyboard.press('3'); await wait(200)
t.ok('wheel: key 3 is Bring forward (the shape is on top already, so nothing moves)', (await win.locator('.quick-wheel').count()) === 0)
await release(); await win.keyboard.press('Escape')
await rightDrag(MID, 0, 20); await win.keyboard.press('Escape'); await wait(150)
t.equal('wheel: Esc cancels', await win.locator('.quick-wheel').count(), 0)
await release(); await win.keyboard.press('Escape')
// Holding the right button still opens the wheel as well, and then it stays open after letting go.
{
  const [x, y] = await at(...MID)
  const shapes = () => comps().filter((c) => c.type === 'shape').length
  const hold = async () => {
    await win.mouse.move(x, y); await win.mouse.down({ button: 'right' })
    const ring = await until(() => win.locator('.hold-ring').count().then((n) => n === 1), 300)
    const early = await win.locator('.quick-wheel').count()
    await wait(400)
    return { ring, early }
  }
  const h = await hold()
  t.equal('hold: a ring shows first, then the wheel opens without a drag', [h.ring, h.early, await win.locator('.quick-wheel').count(), await win.locator('.hold-ring').count()], [true, 0, 1, 0])
  await release()
  t.equal('hold: letting go in the middle keeps the wheel open', [await win.locator('.quick-wheel').count(), await win.locator('.context-menu').count(), await win.locator('.quick-wheel-middle').innerText()], [1, 0, 'Click a command'])
  await win.keyboard.press('1'); await wait(200)
  t.equal('hold: key 1 runs the first slot (Copy) and closes the wheel', await win.locator('.quick-wheel').count(), 0)
  await win.keyboard.press('Control+v')
  t.ok('hold: Copy really copied', await until(() => shapes() === 2))
  await s.menu('undo'); await until(() => shapes() === 1)
  await win.keyboard.press('Escape'); await win.mouse.click(x, y); await wait(150)

  await hold(); await release()
  await win.locator('.quick-wheel button[aria-label="Duplicate"]').hover()
  t.equal('hold: the slot under the pointer is marked', await win.locator('.quick-wheel button.on').getAttribute('aria-label'), 'Duplicate')
  await win.mouse.down(); await win.mouse.up()
  t.ok('hold: a click on a slot runs it', await until(() => shapes() === 2))
  t.equal('hold: the wheel is gone after the click', await win.locator('.quick-wheel').count(), 0)
  await s.menu('undo'); await until(() => shapes() === 1)
  await win.keyboard.press('Escape'); await win.mouse.click(x, y); await wait(150)

  await hold(); await release()
  const before = readFileSync(file, 'utf8')
  await win.mouse.click(...(await at(300, 1000))); await wait(1200)
  t.ok('hold: a click outside closes the wheel and changes nothing', (await win.locator('.quick-wheel').count()) === 0 && readFileSync(file, 'utf8') === before)
  await win.mouse.click(x, y); await wait(150)

  await win.mouse.click(x, y, { button: 'right', delay: 100 })
  t.ok('a right-click of 100 ms still opens the list', await until(() => win.locator('.context-menu').isVisible()))
  t.equal('a right-click of 100 ms: no wheel, no ring', [await win.locator('.quick-wheel').count(), await win.locator('.hold-ring').count()], [0, 0])
  await win.keyboard.press('Escape')
}
// Color: a ring of the theme's colours.
await rightDrag(MID, -90, 0); await release()
t.ok('wheel: Color opens a ring of theme colours', await until(async () => (await win.locator('.quick-wheel button.color').count()) >= 8))
{
  // Theme colours that look the same (text and heading here) take one place.
  const ring = await win.locator('.quick-wheel button.color').evaluateAll((els) => els.map((e) => [e.getAttribute('aria-label'), getComputedStyle(e).backgroundColor]))
  t.equal('wheel colours: no two look the same', new Set(ring.map((r) => r[1])).size, ring.length)
  t.equal('wheel colours: Text stands for Heading too', [ring.some((r) => r[0] === 'Text'), ring.some((r) => r[0] === 'Heading')], [true, false])
}
await win.screenshot({ path: join(outputDir, 'interactions-wheel-colors.png') })
await win.locator('.quick-wheel button.color[aria-label="Accent 2"]').click()
t.ok('wheel colour: sets the fill of the shape', !!(await savedShape((c) => c.props.fill === 'theme:accent2')))
t.equal('wheel colour: gone after the pick', await win.locator('.quick-wheel').count(), 0)
await s.menu('undo')
t.ok('wheel colour: one undo step', !!(await savedShape((c) => c.props.fill === 'theme:accent1')))
t.equal('the wheel counts its uses', await win.evaluate(() => localStorage.getItem('scistage.wheel.uses')), '5') // three by dragging and the colour ring, two after a hold
await win.mouse.click(...(await at(...MID))); await wait(150)
await win.mouse.click(...(await at(...MID)), { button: 'right' }); await win.waitForSelector('.context-menu')
t.equal('after three uses or more the list stops pointing to the wheel', await win.locator('.context-menu .ui-menu-footer').count(), 0)
await win.keyboard.press('Escape')

// ---------- the colour wheel
await mini.locator('button[aria-label="Fill color"]').click()
await win.waitForSelector('.color-popover .color-wheel')
t.equal('colour picker: theme colours first, then any colour; no system colour dialog', [await win.locator('.color-popover .color-heading').first().innerText(), await win.locator('.color-popover input[type=color]').count()], ['Theme colors', 0])
{
  // Drag along the hue ring, pausing longer than a second in the middle: still one undo step.
  const b = await win.locator('.color-ring').boundingBox()
  const c = [b.x + b.width / 2, b.y + b.height / 2]; const r = b.width / 2 - 9
  await win.mouse.move(c[0], c[1] - r); await win.mouse.down()
  const first = await savedShape((x) => /^#[0-9a-f]{6}$/.test(x.props.fill))
  t.ok('hue ring: a press sets a colour of its own, shown on the slide at once', !!first, shape().props.fill)
  await win.mouse.move(c[0] + r * 0.7, c[1] - r * 0.7, { steps: 4 }); await wait(1300)
  await win.mouse.move(c[0] + r, c[1], { steps: 4 }); await win.mouse.up()
  const last = await savedShape((x) => x.props.fill !== first?.props.fill && /^#[0-9a-f]{6}$/.test(x.props.fill))
  t.ok('hue ring: dragging changes the hue', !!last, shape().props.fill)
  t.equal('hue ring: a quarter turn from the top', await win.locator('.color-ring').getAttribute('aria-valuenow'), '90')
}
{
  const q = await win.locator('.color-square').boundingBox()
  // Dragging past the corner stops at the corner.
  await win.mouse.move(q.x + q.width / 2, q.y + q.height / 2); await win.mouse.down(); await win.mouse.move(q.x + q.width + 12, q.y - 12, { steps: 4 }); await win.mouse.up()
  t.ok('square: the top right corner is the pure colour', !!(await savedShape((x) => x.props.fill === '#80ff00')), shape().props.fill)
  t.equal('the code field follows', await win.locator('.color-custom input').inputValue(), '#80ff00')
  await win.locator('.color-square').focus(); await win.keyboard.press('Shift+ArrowDown')
  t.ok('square: arrow keys change the brightness', !!(await savedShape((x) => x.props.fill === '#73e600')), shape().props.fill)
  await win.locator('.color-ring').focus(); await win.keyboard.press('Shift+ArrowRight')
  t.ok('ring: arrow keys change the hue', !!(await savedShape((x) => x.props.fill === '#4ce600')), shape().props.fill)
}
await win.screenshot({ path: join(outputDir, 'interactions-color.png') })
await win.locator('.color-custom input').fill('#123456')
t.ok('a typed code sets the colour', !!(await savedShape((x) => x.props.fill === '#123456')))
t.equal('and the wheel follows it', await win.locator('.color-ring').getAttribute('aria-valuenow'), '210')
await win.keyboard.press('Escape'); await wait(200)
t.equal('Esc closes the picker', await win.locator('.color-popover').count(), 0)
await mini.locator('button[aria-label="Fill color"]').click(); await win.waitForSelector('.color-popover')
t.ok('the colour is among the recent ones', (await win.locator('.color-popover .swatch-btn[aria-label="#123456"]').count()) === 1)
await win.keyboard.press('Escape')
await wait(1100)
await s.menu('undo')
const afterUndo = await savedShape((x) => !/^#123456$/.test(x.props.fill))
t.ok('undo after the colour wheel goes back a step', !!afterUndo)

t.equal('no errors in the console', s.errors, [])
await s.close()
t.finish()

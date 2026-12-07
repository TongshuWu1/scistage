// The command layer (spec P, section 7): menus, shortcuts and the mouse change the deck through
// commands. Each action is done the way a user does it, and checked in the file that autosave writes.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp } from './helpers.mjs'

const t = checker('commands')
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
/** The deck on disk, once it shows what `fn` waits for. Null if that never happens. */
const saved = async (fn) => ((await until(() => fn(read()))) ? read() : null)
const ids = (d) => d.slides.map((x) => x.id)
const menu = async (a) => { await s.menu(a); await win.waitForTimeout(150) }
const stage = win.locator('main.canvas .stage').first()
/** A point on the slide given in slide pixels (1920 x 1080), as a place on the screen. */
const at = async (x, y) => { const b = await stage.boundingBox(); return [b.x + (x / 1920) * b.width, b.y + (y / 1080) * b.height] }
const drag = async (from, to) => {
  const [x1, y1] = await at(...from); const [x2, y2] = await at(...to)
  await win.mouse.move(x1, y1); await win.mouse.down(); await win.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, { steps: 4 }); await win.mouse.move(x2, y2, { steps: 4 }); await win.mouse.up()
  await win.waitForTimeout(150)
}
const undoTip = () => win.locator('.toolbar button[aria-label^="Undo"]').getAttribute('aria-label')

// ---------- slides
const start = read()
t.equal('start: three slides', ids(start).length, 3)
await menu('addSlide')
let d = await saved((x) => x.slides.length === 4)
t.ok('add slide: after the current one', !!d && d.slides[1].id !== start.slides[1].id && d.slides[2].id === start.slides[1].id)
const added = d.slides[1].id
t.equal('add slide: the tooltip names what Undo takes back', await undoTip(), 'Undo: Add slide')
await menu('duplicateSlide')
d = await saved((x) => x.slides.length === 5)
t.ok('duplicate slide: a copy right after, with ids of its own', !!d && d.slides[1].id === added && d.slides[2].components.length === d.slides[1].components.length && new Set(d.slides.flatMap((x) => [x.id, ...x.components.map((c) => c.id)])).size === d.slides.reduce((n, x) => n + 1 + x.components.length, 0))
const copy = d.slides[2].id
await menu('slideUp')
d = await saved((x) => x.slides[1].id === copy)
t.ok('move slide up', !!d && d.slides[2].id === added)
await menu('slideUp'); await menu('slideUp')
d = await saved((x) => x.slides[0].id === copy)
t.ok('move slide up at the top: stays, and no error', !!d && !/no slide|does not exist/i.test(await s.status()))
await menu('deleteSlide')
d = await saved((x) => x.slides.length === 4)
t.ok('delete slide', !!d && !ids(d).includes(copy))
await menu('undo')
t.ok('undo brings the slide back', !!(await saved((x) => x.slides.length === 5 && x.slides[0].id === copy)))
await menu('redo')
t.ok('redo deletes it again', !!(await saved((x) => x.slides.length === 4)))

// ---------- a blank slide to draw on
await win.locator('.thumb').nth(1).click()
d = read()
const slideId = d.slides[1].id
const here = (x) => x.slides.find((y) => y.id === slideId).components
await menu('selectAll'); await menu('delete')
t.ok('select all, delete: the slide is empty', !!(await saved((x) => here(x).length === 0)))
for (const [i, [x, y]] of [[200, 200], [600, 500], [1300, 700]].entries()) {
  await menu(i === 1 ? 'addEllipse' : 'addRect')
  await drag([x, y], [x + 200 + i * 100, y + 100])
}
d = await saved((x) => here(x).length === 3)
t.ok('draw three shapes', !!d && here(d).every((c) => c.type === 'shape') && here(d)[1].props.shape === 'ellipse')
t.equal('draw: where they were drawn', here(d).map((c) => [c.layout.x, c.layout.y, c.layout.w, c.layout.h].map(Math.round)), [[200, 200, 200, 100], [600, 500, 300, 100], [1300, 700, 400, 100]])
const [a, b, c] = here(d).map((x) => x.id)
t.equal('draw: the tooltip', await undoTip(), 'Undo: Draw shape')
const xs = (x) => here(x).map((o) => o.layout.x)
const order = (x) => here(x).map((o) => o.id)
const byId = (x, id) => here(x).find((o) => o.id === id)

// ---------- arrange
await menu('selectAll'); await menu('alignLeft')
t.ok('align left: several objects line up with each other', !!(await saved((x) => xs(x).every((v) => v === 200))))
await menu('undo')
t.ok('undo align: one step', !!(await saved((x) => xs(x).join() === '200,600,1300')))
await menu('selectAll'); await menu('distributeH')
// 200..400 and 1300..1700 stay: 1500 wide, 900 of it shapes, so two gaps of 300.
t.ok('distribute horizontally: equal gaps', !!(await saved((x) => xs(x).join() === '200,700,1300')))
await menu('group')
d = await saved((x) => here(x).length === 1)
t.ok('group: one group with the three inside', !!d && here(d)[0].type === 'group' && here(d)[0].children.map((o) => o.id).join() === [a, b, c].join())
await menu('ungroup')
d = await saved((x) => here(x).length === 3)
t.ok('ungroup: back as they were', !!d && order(d).join() === [a, b, c].join() && xs(d).join() === '200,700,1300')

// ---------- one object: order, nudge, copy, duplicate, delete
await win.keyboard.press('Escape')
await win.mouse.click(...(await at(300, 250)))
await menu('bringFront')
t.ok('bring to front', !!(await saved((x) => order(x).join() === [b, c, a].join())))
await menu('sendBackward')
t.ok('send backward', !!(await saved((x) => order(x).join() === [b, a, c].join())))
await menu('sendBack')
t.ok('send to back', !!(await saved((x) => order(x).join() === [a, b, c].join())))
await win.keyboard.press('ArrowRight'); await win.keyboard.press('ArrowRight'); await win.keyboard.press('Shift+ArrowDown')
d = await saved((x) => byId(x, a).layout.x === 220 && byId(x, a).layout.y === 201)
t.ok('arrow keys nudge: 10 px, and 1 px with Shift', !!d)
t.equal('nudge: the tooltip', await undoTip(), 'Undo: Move objects')
await menu('undo')
t.ok('nudges made together are one undo step', !!(await saved((x) => byId(x, a).layout.x === 200 && byId(x, a).layout.y === 200)))
await menu('copy'); await menu('paste')
d = await saved((x) => here(x).length === 4)
t.ok('copy and paste: a copy 40 px down and right, with an id of its own', !!d && here(d)[3].layout.x === 240 && here(d)[3].layout.y === 240 && ![a, b, c].includes(here(d)[3].id))
t.equal('paste: the tooltip', await undoTip(), 'Undo: Paste')
await menu('duplicate')
d = await saved((x) => here(x).length === 5)
t.ok('duplicate: the copy of the copy steps on', !!d && here(d)[4].layout.x === 280)
await menu('delete')
t.ok('delete', !!(await saved((x) => here(x).length === 4)))
// Deleting leaves nothing selected. The first copy sticks out at the bottom right of the shape it was made from.
await win.mouse.click(...(await at(430, 330)))
await menu('cut')
t.ok('cut', !!(await saved((x) => here(x).length === 3)))
await menu('paste')
t.ok('paste after cut', !!(await saved((x) => here(x).length === 4)))
await menu('undo')
await saved((x) => here(x).length === 3)

// ---------- the mouse: move and resize are one step each
await win.keyboard.press('Escape')
await drag([300, 250], [500, 450])
d = await saved((x) => byId(x, a).layout.x !== 200)
t.ok('drag to move', !!d && Math.abs(byId(d, a).layout.x - 400) <= 12 && Math.abs(byId(d, a).layout.y - 400) <= 12)
await menu('undo')
t.ok('undo the drag: one step back to where it was', !!(await saved((x) => byId(x, a).layout.x === 200 && byId(x, a).layout.y === 200)))

// ---------- text, notes, title
await menu('addText'); await win.waitForSelector('.rt-mount .rt'); await win.waitForTimeout(300); await win.keyboard.type('Typed text'); await win.keyboard.press('Escape')
d = await saved((x) => JSON.stringify(here(x)).includes('Typed text'))
t.ok('add text and type', !!d && here(d).at(-1).type === 'text')
await menu('addEquation')
t.ok('add equation', !!(await saved((x) => here(x).at(-1).type === 'latex')))
await win.keyboard.press('Escape')
await win.locator('.notes-pane textarea').click(); await win.keyboard.type('Remember to breathe')
t.ok('notes', !!(await saved((x) => x.slides.find((y) => y.id === slideId).notes === 'Remember to breathe')))
await win.locator('.deck-title').click(); await win.locator('.topbar input').fill('Commands talk'); await win.keyboard.press('Enter')
t.ok('title: the deck and its file are renamed', await until(() => JSON.parse(readFileSync(join(library, 'Commands talk', 'Commands talk.scistage'), 'utf8')).title === 'Commands talk'))
const renamed = join(library, 'Commands talk', 'Commands talk.scistage')

// ---------- nothing can be changed while an old version is shown
await win.locator('main.canvas').click({ position: { x: 5, y: 5 } })
await win.keyboard.press('Control+s'); await win.waitForSelector('.saved-version, .chip-anchor'); await win.waitForTimeout(500); await win.keyboard.press('Escape')
await menu('addRect'); await drag([100, 800], [300, 950])
t.ok('setup: six objects on disk before looking at V1', await until(() => JSON.parse(readFileSync(renamed, 'utf8')).slides.find((y) => y.id === slideId).components.length === 6))
const before = readFileSync(renamed, 'utf8')
await menu('versions'); await win.locator('.version-row[data-version="V1"]').click()
await win.waitForSelector('.ui-banner')
await menu('addText'); await win.waitForTimeout(300)
t.match('preview: a command is refused, and the status bar says why', await s.status(), /^Viewing V1\. Restore it to edit\.$/)
await menu('selectAll'); await menu('delete'); await menu('addSlide'); await win.waitForTimeout(1500)
t.ok('preview: nothing was written', readFileSync(renamed, 'utf8') === before)
await win.getByRole('button', { name: 'Back to current' }).click()
t.ok('back to current: the newer shape is there', await until(async () => (await win.locator('main.canvas .comp').count()) === 6))

t.equal('no errors on the page', s.errors, [])
await s.close()
t.finish()

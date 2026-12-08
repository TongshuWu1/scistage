// Slide layouts (spec K3): the New slide dropdown, the Layout panel of the Slide tab and the
// thumbnail's right-click list. Checked in the file that autosave writes.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp, outputDir } from './helpers.mjs'

const t = checker('layouts')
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
const words = (c) => (c.props.content ?? []).map((p) => p.runs.map((r) => r.text ?? r.math).join('')).join('\n')
const parts = (slide) => slide.components.filter((c) => c.type === 'text').map((c) => [c.role ?? null, words(c), c.layout])
const undoTip = () => win.locator('.toolbar button[aria-label^="Undo"]').getAttribute('aria-label')
const NAMES = ['Title slide', 'Title and content', 'Two columns', 'Section header', 'Title only', 'Blank']
const panel = () => win.locator('.props [data-panel="slide.layout"]')
/** Double-click the box of a part on the open slide and type into it. */
const typeInto = async (role, text) => {
  const slide = read().slides[1]
  const c = slide.components.find((x) => x.role === role)
  await win.locator(`main.canvas .comp[data-id="${c.id}"]`).dblclick(); await wait(350)
  await win.keyboard.type(text, { delay: 20 }); await win.keyboard.press('Escape'); await win.keyboard.press('Escape'); await wait(150)
  await until(() => words(read().slides[1].components.find((x) => x.id === c.id)) === text)
}

// ---------- the New slide dropdown
await win.locator('button[aria-label="Choose a slide layout"]').click()
await win.waitForSelector('.layout-popover')
t.equal('New slide dropdown: six layouts with their names', await win.locator('.layout-popover .layout-grid button span').allInnerTexts(), NAMES)
t.equal('New slide dropdown: each has a drawn preview', await win.locator('.layout-popover .layout-grid button svg.layout-preview').count(), 6)
{
  await wait(250) // it grows into place while it opens
  const b = await win.locator('.layout-popover').boundingBox(); const a = await win.locator('.toolbar .split').boundingBox()
  t.ok('New slide dropdown: opens under its button', Math.abs(b.x - a.x) < 2 && b.y >= a.y + a.height && b.y < a.y + a.height + 8, JSON.stringify([a, b]))
}
t.equal('New slide dropdown: the keyboard starts on the first layout', await win.evaluate(() => document.activeElement?.getAttribute('data-layout')), 'title')
await win.keyboard.press('ArrowRight'); await win.keyboard.press('ArrowDown')
t.equal('New slide dropdown: the arrow keys move in the grid', await win.evaluate(() => document.activeElement?.getAttribute('data-layout')), 'titleOnly')
await win.screenshot({ path: join(outputDir, 'layouts-new-slide.png') })
await win.keyboard.press('Escape'); await wait(150)
t.equal('New slide dropdown: Escape closes it and adds nothing', [await win.locator('.layout-popover').count(), read().slides.length], [0, 3])

await win.locator('button[aria-label="Choose a slide layout"]').click()
await win.locator('.layout-popover button[data-layout="two"]').click()
t.ok('picking Two columns adds a slide after the open one', await until(() => read().slides.length === 4 && read().slides[1].layout === 'two'))
t.equal('the new slide has a title and two columns, all empty', parts(read().slides[1]), [['title', '', { x: 120, y: 80, w: 1680, h: 110 }], ['body', '', { x: 120, y: 240, w: 810, h: 700 }], ['body2', '', { x: 990, y: 240, w: 810, h: 700 }]])
t.equal('the dropdown is gone, and the new slide is open', [await win.locator('.layout-popover').count(), await win.locator('.status').innerText().then((x) => /Slide 2 of 4/.test(x))], [0, true])
t.equal('adding it was one undo step', await undoTip(), 'Undo: Add slide')

// ---------- the Layout panel
await win.keyboard.press('Escape')
t.equal('Layout panel: the six layouts, the slide\'s own one marked', [await panel().locator('.layout-grid button').count(), await panel().locator('.layout-grid button[aria-checked=true]').getAttribute('data-layout')], [6, 'two'])
t.equal('Layout panel: first in the Slide tab, above Section and Background', await win.locator('.props .prop-panel').evaluateAll((els) => els.map((e) => e.dataset.panel).slice(0, 3)), ['slide.layout', 'slide.section', 'slide.background'])
await typeInto('title', 'Results')
{
  // Words typed into an empty title have its hint's weight: semibold (600), as the guide makes titles; in the file
  // that is weight 600, not bold.
  const title = read().slides[1].components.find((c) => c.role === 'title')
  const weight = await win.locator(`main.canvas .comp[data-id="${title.id}"] .rt`).evaluate((el) => { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); const n = w.nextNode(); return getComputedStyle(n.parentElement).fontWeight })
  t.equal('text typed into a new slide\'s title is semibold', [weight, title.props.bold, title.props.weight, title.props.content[0].runs.map((r) => r.text).join('')], ['600', false, 600, 'Results'])
}
await typeInto('body', 'Left column words')
t.equal('text typed into the body is not bold', read().slides[1].components.find((c) => c.role === 'body').props.bold, false)
await win.keyboard.press('Escape'); await wait(150)
await win.screenshot({ path: join(outputDir, 'layouts-panel.png') })

const before = readFileSync(file, 'utf8')
await panel().locator('button[data-layout="content"]').click()
t.ok('Title and content: recorded on the slide', await until(() => read().slides[1].layout === 'content'))
t.equal('change layout: the text stays, the body takes the wide place, the empty column goes', parts(read().slides[1]), [['title', 'Results', { x: 120, y: 80, w: 1680, h: 110 }], ['body', 'Left column words', { x: 120, y: 240, w: 1680, h: 700 }]])
t.equal('change layout: one undo step, named', await undoTip(), 'Undo: Change layout')
t.equal('change layout: the panel marks the new one', await panel().locator('.layout-grid button[aria-checked=true]').getAttribute('data-layout'), 'content')
await s.menu('undo')
t.ok('undo brings the two columns back exactly', await until(() => readFileSync(file, 'utf8') === before))
t.equal('undo: the panel marks Two columns again', await panel().locator('.layout-grid button[aria-checked=true]').getAttribute('data-layout'), 'two')

// A layout without a place for text that exists: the text stays where it is.
await panel().locator('button[data-layout="titleOnly"]').click()
await until(() => read().slides[1].layout === 'titleOnly')
t.equal('Title only: the column with text stays in place, the empty one goes', parts(read().slides[1]), [['title', 'Results', { x: 120, y: 80, w: 1680, h: 110 }], ['body', 'Left column words', { x: 120, y: 240, w: 810, h: 700 }]])
await panel().locator('button[data-layout="section"]').click()
await until(() => read().slides[1].layout === 'section')
t.equal('Section header: the title moves down, a subtitle is added, the text still stays', parts(read().slides[1]), [['title', 'Results', { x: 120, y: 560, w: 1680, h: 180 }], ['body', 'Left column words', { x: 120, y: 240, w: 810, h: 700 }], ['subtitle', '', { x: 120, y: 770, w: 1680, h: 80 }]])

// ---------- the thumbnail's right-click list
await win.locator('.thumb').nth(2).click({ button: 'right' })
await win.getByRole('menuitem', { name: 'Layout', exact: true }).hover()
t.ok('thumbnail: Layout opens the six layouts', await until(async () => (await win.locator('.ui-submenu [role=menuitem]').allInnerTexts()).join() === NAMES.join()))
t.equal('thumbnail: the slide\'s own layout cannot be picked again', await win.locator('.ui-submenu [role=menuitem][aria-disabled=true], .ui-submenu [role=menuitem]:disabled').allInnerTexts(), ['Title and content'])
await win.getByRole('menuitem', { name: 'Two columns', exact: true }).click()
t.ok('thumbnail: changes that slide, not the open one', await until(() => read().slides[2].layout === 'two' && read().slides[1].layout === 'section'))
{
  const sl = read().slides[2]
  // Its body is a one-line box placed by hand across the slide: no empty right column is added over it (audit P1 on PR 104).
  t.equal('sample slide: its title and text keep their words, no right column over the hand-placed text, the equation and the list are not touched', [parts(sl).filter((p) => p[0]).map((p) => [p[0], p[1] !== '']), sl.components.find((c) => c.type === 'latex').layout, sl.components.find((c) => c.id === 'text-6').layout], [[['title', true], ['body', true]], { x: 120, y: 360, w: 1680, h: 220 }, { x: 120, y: 640, w: 1680, h: 260 }])
}

// ---------- the plain New slide button and Ctrl+M still give Title and content
await win.keyboard.press('Escape'); await win.locator('.thumb').nth(3).click(); await wait(150)
await win.keyboard.press('Control+m')
t.ok('Ctrl+M: a Title and content slide', await until(() => read().slides.length === 5 && read().slides[4].layout === 'content' && parts(read().slides[4]).map((p) => p[0]).join() === 'title,body'))

// ---------- W17.1 (audit L1): trying layouts on the sample's filled slide 2 moves only boxes still on a layout's place
{
  const at = read().slides.findIndex((x) => x.id === 'slide-2')
  await win.keyboard.press('Escape'); await win.locator('.thumb').nth(at).click(); await wait(200); await win.keyboard.press('Escape')
  const slide2 = () => read().slides.find((x) => x.id === 'slide-2')
  const places = (sl) => sl.components.filter((c) => !(c.type === 'text' && c.role && c.props.content.length === 0)).map((c) => [c.id, c.layout ?? c.props.points])
  // Earlier checks left it on Two columns: start from Title and content, its own layout.
  await panel().locator('button[data-layout="content"]').click(); await until(() => slide2().layout === 'content')
  const start = places(slide2())
  const steps = []
  for (const l of ['two', 'section', 'blank', 'content']) {
    await panel().locator(`button[data-layout="${l}"]`).click()
    const changed = await until(() => slide2().layout === l)
    steps.push(changed ? await undoTip() : `not changed to ${l}`)
    const body = slide2().components.find((c) => c.id === 'text-5')
    t.equal(`W17.1 ${l}: the one-line body sized by hand keeps its place and size`, body.layout, { x: 120, y: 240, w: 1680, h: 70 })
  }
  t.equal('W17.1: Two columns, Section header, Blank, Title and content: every object ends where it started', places(slide2()), start)
  t.equal('W17.1: each change is one undo step, named', steps, ['Undo: Change layout', 'Undo: Change layout', 'Undo: Change layout', 'Undo: Change layout'])
  await s.menu('undo'); await until(() => slide2().layout === 'blank')
  t.equal('W17.1: one undo goes back one layout', slide2().layout, 'blank')
}

t.equal('no errors', s.errors, [])
await s.close()
t.finish()

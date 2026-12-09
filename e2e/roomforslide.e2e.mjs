// UI audit W6, room for the slide: the right panel folds to a rail of tabs in their own column, the toolbar
// moves whole tools into More, the notes fold to one line, and the smallest window grows with the interface size.
// Sizes checked: 1280x680 and 900x600 at 100 %, and 1080x720 at 150 % (720x480 page px, the smallest allowed).
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp, checker, fixture } from './helpers.mjs'

const t = checker('roomforslide')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 3000) => { for (let i = 0; i < ms / 50; i++) { if (await fn().catch(() => false)) return true; await wait(50) } return false }
const userData = mkdtempSync(join(tmpdir(), 'scistage-userdata-'))
let s = await launchApp({}, { userData })
let { win } = s

const size = async (w, h) => {
  await s.app.evaluate(({ BrowserWindow }, [w, h]) => { const b = BrowserWindow.getAllWindows().find((x) => /index\.html$/.test(x.webContents.getURL())); b.setMinimumSize(200, 200); b.setContentSize(w, h) }, [w, h])
  await win.setViewportSize({ width: w, height: h })
  await wait(500)
}
const slideWidth = () => win.locator('.canvas-stage .stage').first().evaluate((e) => Math.round(e.getBoundingClientRect().width))
const noSideScroll = () => win.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth, document.body.scrollWidth, document.body.clientWidth])
const folded = async () => (await win.locator('.dock').getAttribute('hidden')) !== null
const railTab = (name) => win.locator('.props-rail').getByRole('tab', { name, exact: true })
// Every command of the toolbar: a whole button in the toolbar, or an item of More.
const TOOLS = ['Open', 'New slide', 'Text', 'Equation', 'Image', 'Video', 'Shape', 'Draw a line', 'Draw an arrow', 'Undo', 'Redo', 'Design', 'Arrange']
async function toolbar(tag) {
  const r = await win.evaluate(() => {
    const bar = document.querySelector('.tb-tools').getBoundingClientRect()
    const tools = [...document.querySelectorAll('.tb-tools > .tb-tool')].map((el) => { const b = el.getBoundingClientRect(); return { names: [...el.querySelectorAll('button')].map((x) => x.getAttribute('aria-label') || x.textContent.trim()), whole: b.left >= bar.left - 0.5 && b.right <= bar.right + 0.5 && b.width > 0 } })
    return { tools }
  })
  t.equal(`${tag}: no tool is cut in half`, r.tools.filter((x) => !x.whole).map((x) => x.names.join('+')), [])
  const shown = r.tools.flatMap((x) => x.names)
  const more = win.getByRole('button', { name: 'More', exact: true })
  let inMore = []
  if (await more.isVisible()) {
    await more.click()
    await win.waitForSelector('.ui-menu')
    inMore = (await win.locator('.ui-menu [role=menuitem]').allInnerTexts()).map((x) => x.trim())
    await win.keyboard.press('Escape')
  }
  const missing = TOOLS.filter((n) => !shown.some((x) => x.startsWith(n)) && !inMore.some((x) => x.startsWith(n)))
  t.equal(`${tag}: every toolbar command is in the toolbar or in More`, missing, [], JSON.stringify({ shown, inMore }))
  return { shown, inMore }
}

// ---------- 1280x680: the panel open beside the slide
await size(1280, 680)
t.ok('1280x680: the panel is open', !(await folded()))
t.ok(`1280x680: the slide is at least 690 px wide (${await slideWidth()})`, (await slideWidth()) >= 690)
t.equal('1280x680: the left panel is 190 px', await win.locator('.workspace > :first-child').evaluate((e) => Math.round(e.getBoundingClientRect().width)), 190)
{ const [a, b, c, d] = await noSideScroll(); t.ok('1280x680: the page never scrolls sideways', a === b && c === d, `${a}/${b} ${c}/${d}`) }
t.equal('rail: three groups in order', await win.locator('.props-rail .props-rail-title').allInnerTexts(), ['Selected', 'This slide', 'All slides'])
t.equal('rail: tabs keep their full names for screen readers', await win.locator('.props-rail [role=tab]').evaluateAll((b) => b.map((x) => x.getAttribute('aria-label'))), ['Object', 'Style', 'Text', 'Media', 'Equation', 'Animation', 'Slide', 'Theme', 'Slide show', 'Presentation'])
t.equal('rail: with nothing selected the object tabs are there, disabled', await win.locator('.props-rail [role=tab]').evaluateAll((b) => b.filter((x) => x.disabled).map((x) => x.getAttribute('aria-label'))), ['Object', 'Style', 'Text', 'Media', 'Equation'])
await toolbar('1280x680')
// Tabs that do not apply are disabled in place, never removed, whatever is selected.
{
  const ALL = ['Object', 'Style', 'Text', 'Media', 'Equation', 'Animation', 'Slide', 'Theme', 'Slide show', 'Presentation']
  const state = () => win.locator('.props-rail [role=tab]').evaluateAll((b) => ({ all: b.map((x) => x.getAttribute('aria-label')), on: b.filter((x) => !x.disabled).map((x) => x.getAttribute('aria-label')), sel: b.find((x) => x.getAttribute('aria-selected') === 'true')?.disabled ?? false }))
  await win.locator('.thumb').nth(1).click(); await wait(200)
  await s.stubOpen([fixture('photo.png')]); await s.menu('addImage'); await win.waitForSelector('main.canvas .comp img')
  const kinds = { text: 'main.canvas .comp.type-text', picture: 'main.canvas .comp.type-image', equation: 'main.canvas .comp.type-latex' }
  const want = { text: ['Object', 'Style', 'Text'], picture: ['Object', 'Style', 'Media'], equation: ['Object', 'Equation'] }
  for (const [kind, sel] of Object.entries(kinds)) {
    await win.locator(sel).first().click({ force: true, position: { x: 4, y: 4 } }); await wait(200)
    const st = await state()
    t.equal(`rail, ${kind} selected: all ten tabs are there`, st.all, ALL)
    t.ok(`rail, ${kind} selected: its own tabs are on, the open one is not disabled`, want[kind].every((n) => st.on.includes(n)) && st.on.includes('Animation') && !st.sel, JSON.stringify(st.on))
  }
  await win.locator(kinds.text).first().click({ force: true, position: { x: 4, y: 4 } })
  await win.locator(kinds.picture).first().click({ force: true, position: { x: 4, y: 4 }, modifiers: ['Shift'] })
  await win.keyboard.press('Control+g'); await wait(300)
  const g = await state()
  t.equal('rail, group selected: all ten tabs are there', g.all, ALL)
  t.ok('rail, group selected: Object is on, Equation and Media are disabled in place', g.on.includes('Object') && !g.on.includes('Equation') && !g.sel, JSON.stringify(g.on))
  await s.menu('undo'); await s.menu('undo'); await wait(200)
  await win.locator('.canvas-stage').click({ position: { x: 3, y: 3 } }); await wait(200)
  const none = await state()
  t.equal('rail, nothing selected: all ten tabs are there', none.all, ALL)
  await win.locator('.thumb').first().click(); await wait(200)
}

// ---------- a running window narrowed past 1100 px folds the panel once; widened again, it reopens (audit W1)
{
  const stored = () => win.evaluate(() => localStorage.getItem('scistage.dock.open'))
  const before = await stored()
  await size(900, 600)
  t.ok('W1: narrowed to 900x600 with the panel open, it folds', await until(folded))
  t.equal('W1: …and that fold is not saved as the person\'s choice', await stored(), before)
  await size(1280, 680)
  t.ok('W1: widened again, it reopens', await until(async () => !(await folded())))
  // The person's own choice wins: opened while narrow, it stays open when widened; folded while wide, it stays folded.
  await size(900, 600); await until(folded)
  await railTab('Slide').click(); await until(async () => !(await folded()))
  await size(1280, 680); await wait(300)
  t.ok('W1: opened by the person while narrow, it stays open when widened', !(await folded()))
  await win.locator('.dock').getByRole('button', { name: 'Close the panel' }).click(); await until(folded)
  await size(900, 600); await wait(300); await size(1280, 680); await wait(300)
  t.ok('W1: folded by the person, narrowing and widening leave it folded', await folded())
  await railTab('Slide').click(); await until(async () => !(await folded()))
}

// ---------- fold and open
await win.locator('.dock').getByRole('button', { name: 'Close the panel' }).click()
t.ok('X: the panel folds to the rail', await until(folded))
t.ok('X: the rail stays', await win.locator('.props-rail').isVisible())
t.ok('X clicked: no tooltip pops up on the rail', (await win.locator('.ui-tooltip').count()) === 0)
await railTab('Slide').click(); await until(async () => !(await folded()))
await win.locator('.dock').getByRole('button', { name: 'Close the panel' }).focus()
await win.keyboard.press('Enter')
t.ok('X from the keyboard: the panel folds and the keyboard goes to the rail', await until(async () => (await folded()) && (await win.evaluate(() => !!document.activeElement?.closest('.props-rail')))))
await until(async () => (await slideWidth()) > 726)
const wide = await slideWidth()
t.ok(`fold: the slide grows (${wide})`, wide > 726)
await railTab('Slide show').click()
t.ok('rail click: the panel opens', await until(async () => !(await folded())))
t.equal('rail click: on the tab pressed', await win.locator('.props-tabname').innerText(), 'Slide show')
t.ok('rail click: the panel pushes the slide, never covers it', await win.evaluate(() => document.querySelector('.canvas-stage').getBoundingClientRect().right <= document.querySelector('.rail-col').getBoundingClientRect().left + 0.5))
await railTab('Slide show').click()
t.ok('rail: pressing the open tab again keeps the panel open', !(await folded()))
await win.locator('.dock').getByRole('button', { name: 'Close the panel' }).click()
await until(folded)
await railTab('Animation').click()
await until(async () => !(await folded()))
t.equal('Animation with nothing selected: one line says what to do', await win.locator('.props-hint').innerText(), 'Select an object to animate it.')
// Esc keeps its old meanings (leave a group, clear the selection): it never folds the panel.
await win.locator('.dock .prop-panel-title').first().focus()
await win.keyboard.press('Escape')
t.ok('Esc in the panel leaves it open', !(await folded()))
await s.clickMenu(['View', 'Properties'])
t.ok('View > Properties folds it', await until(folded))
await s.clickMenu(['View', 'Properties'])
t.ok('View > Properties opens it', await until(async () => !(await folded())))
await win.locator('.dock').getByRole('button', { name: 'Close the panel' }).click()
await until(folded)
await win.locator('.topbar .chip-button').click()
t.ok('version chip: opens the panel on Versions', await until(async () => !(await folded()) && (await win.locator('.versions').isVisible())))
t.equal('Versions has no rail tab', await win.locator('.props-rail [role=tab]', { hasText: 'Versions' }).count(), 0)
await win.locator('.dock').getByRole('button', { name: 'Close the panel' }).click()
await until(folded)

// ---------- the choice is remembered, and a narrow window starts folded
await win.reload(); await win.waitForSelector('.canvas-stage .stage')
t.ok('folded is remembered', await folded())
await railTab('Slide').click(); await until(async () => !(await folded()))
await win.reload(); await win.waitForSelector('.canvas-stage .stage')
t.ok('open is remembered', !(await folded()))
await size(900, 600)
await win.reload(); await win.waitForSelector('.canvas-stage .stage')
t.ok('under 1100 px the editor starts folded', await folded())

// ---------- 900x600
t.ok(`900x600: folded, the slide is at least 600 px wide (${await slideWidth()})`, (await slideWidth()) >= 600)
{ const [a, b, c, d] = await noSideScroll(); t.ok('900x600: the page never scrolls sideways', a === b && c === d, `${a}/${b} ${c}/${d}`) }
await toolbar('900x600')
const notes = win.locator('.notes-pane')
t.ok('notes: one line when empty', (await notes.evaluate((e) => e.getBoundingClientRect().height)) <= 32)
await railTab('Slide').click(); await until(async () => !(await folded())); await wait(300)
t.ok('notes, panel open: the cut line ends with an ellipsis, 8 px clear of the arrow', await win.evaluate(() => { const l = document.querySelector('.notes-line'); const a = document.querySelector('.notes-toggle').getBoundingClientRect(); const cs = getComputedStyle(l); return cs.textOverflow === 'ellipsis' && l.scrollWidth > l.clientWidth && a.left - (l.getBoundingClientRect().right - parseFloat(cs.paddingRight)) >= 8 }))
await win.locator('.dock').getByRole('button', { name: 'Close the panel' }).click(); await until(folded)
await notes.locator('textarea').click()
t.ok('notes: open while being written in', await until(async () => (await notes.evaluate((e) => e.getBoundingClientRect().height)) > 40))
await win.locator('.canvas-stage').click({ position: { x: 3, y: 3 } })
t.ok('notes: back to one line when left empty', await until(async () => (await notes.evaluate((e) => e.getBoundingClientRect().height)) <= 32))

// ---------- 150 %: the smallest window is 1080x720 (720x480 page px)
await s.clickMenu(['View', 'Interface Size', '150%'])
await wait(400)
const min = await s.app.evaluate(({ BrowserWindow }) => { const b = BrowserWindow.getAllWindows().find((x) => /index\.html$/.test(x.webContents.getURL())); return { content: b.getContentSize(), min: b.getMinimumSize(), frame: [b.getSize()[0] - b.getContentSize()[0], b.getSize()[1] - b.getContentSize()[1]] } })
t.ok('150 %: the window grew to at least 1080x720', min.content[0] >= 1080 && min.content[1] >= 720, JSON.stringify(min))
t.ok('150 %: the smallest window is 1080x720 inside', min.min[0] - min.frame[0] === 1080 && min.min[1] - min.frame[1] === 720, JSON.stringify(min))
await s.app.evaluate(({ BrowserWindow }) => { const b = BrowserWindow.getAllWindows().find((x) => /index\.html$/.test(x.webContents.getURL())); b.setContentSize(1080, 720) })
await win.setViewportSize({ width: 1080, height: 720 }); await wait(500)
t.equal('150 %: the page is 720x480', await win.evaluate(() => [innerWidth, innerHeight]), [720, 480])
{ const [a, b, c, d] = await noSideScroll(); t.ok('720x480 page: the page never scrolls sideways', a === b && c === d, `${a}/${b} ${c}/${d}`) }
await toolbar('720x480 page')
t.ok('720x480 page: every rail tab is whole on screen', await win.evaluate(() => { const col = document.querySelector('.rail-col').getBoundingClientRect(); return [...document.querySelectorAll('.props-rail [role=tab]')].every((b) => { const r = b.getBoundingClientRect(); return r.top >= col.top - 0.5 && r.bottom <= col.bottom + 0.5 && r.height >= 24 }) }))
t.ok('720x480 page: Present is whole on screen', await win.evaluate(() => { const r = [...document.querySelectorAll('.topbar button')].find((b) => b.textContent.trim() === 'Present').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth }))
t.ok('720x480 page: the step strip stays beside the rail', await win.evaluate(() => document.querySelector('.step-strip').getBoundingClientRect().right <= document.querySelector('.rail-col').getBoundingClientRect().left + 0.5))
await railTab('Slide').click()
t.ok('720x480 page: an opened panel still leaves the slide in view', await until(async () => !(await folded()) && (await slideWidth()) > 0))
{ const [a, b, c, d] = await noSideScroll(); t.ok('720x480 page, panel open: no sideways scroll', a === b && c === d, `${a}/${b} ${c}/${d}`) }
await s.clickMenu(['View', 'Interface Size', '100%'])

await s.close()
t.finish()

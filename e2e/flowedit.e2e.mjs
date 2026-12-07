// Editing flow layouts by hand (spec I5) on the HTML deck fixture: reorder, place freely, resize, sizes,
// the Layout panel, class styles, and text that grows its box.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, fixture, launchApp, launchBrowser, outputDir } from './helpers.mjs'

const t = checker('flowedit')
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


const slide2 = () => read().slides[1]
const node = (id, list = slide2().components) => { for (const c of list) { if (c.id === id) return c; if (c.children) { const f = node(id, c.children); if (f) return f } } return null }
const kids = (id) => node(id).children.map((c) => c.id)
const rectOf = (id) => inSlide((root, el, a) => { const b = el(a).getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height } }, id)
/** From the top level: a double click per level down to the object (1 = a card of the grid, 2 = inside a card). */
const pick = async (id, depth) => {
  for (let i = 0; i < 4; i++) { await win.keyboard.press('Escape'); await wait(60) }
  for (let i = 0; i < depth; i++) { await win.mouse.dblclick(...(await middle(id))); await wait(250) }
}
const shot = (name) => win.screenshot({ path: join(outputDir, name) })
/** Press, move in small steps, and either release or call `during` first. */
const dragFrom = async ([x0, y0], [x1, y1], { alt = false, during, steps = 12 } = {}) => {
  await win.mouse.move(x0, y0)
  await win.mouse.down()
  if (alt) await win.keyboard.down('Alt')
  for (let i = 1; i <= steps; i++) { await win.mouse.move(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps); await wait(16) }
  await wait(120)
  if (during) await during()
  await win.mouse.up()
  if (alt) await win.keyboard.up('Alt')
  await wait(300)
}

await s.stubOpen([file])
await s.menu('open')
await win.waitForSelector('.thumb')
await win.locator('.thumb').nth(1).click()
await until(async () => (await rawInSlide((root) => !!root?.querySelector('[data-ss-id="card-c"]'))) === true)
await wait(300)

// ---------- reorder: the cards of the grid
await win.mouse.dblclick(...(await middle('h3-b')))
await wait(300)
t.equal('a double click enters the grid with the card selected', await selected(), ['card-b'])
const a = await rectOf('card-a')
const b = await rectOf('card-b')
let during = {}
await dragFrom([b.x + b.w / 2, b.y + 20], [a.x + 30, a.y + a.h / 2], {
  during: async () => {
    during = {
      line: await win.locator('main.canvas [data-flow-line]').count(),
      tag: await win.locator('main.canvas .flow-tag').innerText().catch(() => ''),
      hint: await win.locator('main.canvas [data-flow-hint]').innerText().catch(() => ''),
      ghost: await rawInSlide((root) => root.querySelectorAll('[data-ss-ghost]').length),
      lifted: await rawInSlide((root) => root.querySelector('[data-ss-lifted]')?.getAttribute('data-ss-id') ?? null)
    }
    await shot('flow-drag.png')
  }
})
t.equal('while dragging: the insertion line shows', during.line, 1)
t.equal('the group says what layout it is', during.tag, 'Grid · 3 columns')
t.match('a hint says where it goes and that Alt places it freely', during.hint, /^Drop to move it to place 1 · hold Alt to place it freely$/)
t.equal('a copy is lifted off and its place stays faint', [during.ghost, during.lifted], [1, 'card-b'])
t.ok('dropping before the first card moves it there', await until(() => kids('grid-2').join() === 'card-b,card-a,card-c'))
t.equal('nothing of the drag is left on the slide', await rawInSlide((root) => root.querySelectorAll('[data-ss-ghost], [data-ss-lifted]').length), 0)
t.ok('and the cards are drawn in the new order', await until(async () => (await rectOf('card-b')).x < (await rectOf('card-a')).x))
await s.menu('undo')
t.ok('undo puts it back in one step', await until(() => kids('grid-2').join() === 'card-a,card-b,card-c'))

// ---------- between groups: a heading from one card into another
await pick('h3-a', 2)
t.equal('two double clicks reach the heading in the first card', await selected(), ['h3-a'])
const pc = await rectOf('p-c')
await dragFrom(await middle('h3-a'), [pc.x + pc.w / 2, pc.y + 4])
t.ok('dragged onto the third card, the heading moves into it, before its text', await until(() => kids('card-c').join() === 'icon-c,h3-c,h3-a,p-c' && kids('card-a').join() === 'icon-a,p-a'))
await s.menu('undo')
t.ok('undo takes it back to its own card', await until(() => kids('card-a').join() === 'icon-a,h3-a,p-a'))

// ---------- Alt: out of the flow, where it was dropped
await pick('h3-c', 1)
t.equal('the third card is selected', await selected(), ['card-c'])
const c0 = await rectOf('card-c')
let altHint = ''
await dragFrom([c0.x + c0.w / 2, c0.y + c0.h / 2], [c0.x + c0.w / 2 - 60, c0.y + c0.h / 2 + 260], { alt: true, during: async () => { altHint = await win.locator('main.canvas [data-flow-hint]').innerText().catch(() => '') } })
t.equal('holding Alt, the hint says it will be placed freely', altHint, 'Drop to place it here, outside the layout')
t.ok('dropped with Alt, it is placed freely (left/top)', await until(() => node('card-c').html.style?.position === 'absolute'))
const c1 = await rectOf('card-c')
t.ok('it shows where it was dropped', Math.abs(c1.x - (c0.x - 60)) < 3 && Math.abs(c1.y - (c0.y + 260)) < 3, JSON.stringify({ c0, c1 }))
t.ok('it keeps its size', Math.abs(c1.w - c0.w) < 1.5 && Math.abs(c1.h - c0.h) < 1.5)
t.ok('the other cards close the gap', await until(async () => (await rectOf('card-a')).x < c0.x))
await shot('flow-placed.png')

// ---------- a placed card moves by left/top
const left0 = parseFloat(node('card-c').html.style.left)
await dragFrom(await middle('card-c'), [(await middle('card-c'))[0] + 80, (await middle('card-c'))[1]])
t.ok('dragging a placed card changes its left', await until(() => Math.abs(parseFloat(node('card-c').html.style.left) - (left0 + 80 / (c0.w / 432 * 1))) < 30))
const c2 = await rectOf('card-c')
t.ok('and it shows there', Math.abs(c2.x - (c1.x + 80)) < 3, JSON.stringify({ c1, c2 }))

// ---------- resize: a flow child gets a fixed width
await win.mouse.click(...(await middle('h3-b')))
await wait(250)
t.equal('a click selects the second card', await selected(), ['card-b'])
const handle = win.locator('main.canvas [data-html-handle="e"]')
t.equal('a selected flow child has resize handles', await handle.count(), 1)
const hb = await handle.boundingBox()
const b0 = await rectOf('card-b')
await dragFrom([hb.x + hb.width / 2, hb.y + hb.height / 2], [hb.x + hb.width / 2 - 100, hb.y + hb.height / 2])
const scale = b0.w / (await inSlide((root, el) => el('card-b').offsetWidth))
t.ok('the width is now fixed, in slide pixels, counting its padding', await until(() => /^\d+(\.\d)?px$/.test(node('card-b').html.style?.width ?? '') && node('card-b').html.style['box-sizing'] === 'border-box'))
const b1 = await rectOf('card-b')
t.ok('and the card is that much narrower', Math.abs(b1.w - (b0.w - 100)) < 3, JSON.stringify({ b0: b0.w, b1: b1.w, scale }))

await s.menu('undo')
await s.menu('undo')
await s.menu('undo')
t.ok('undo three times: the card is back in the grid, unmoved and its own width gone', await until(() => node('card-c').html.style === undefined && node('card-b').html.style === undefined))

// ---------- the Layout panel of a flow group
await pick('h3-a', 0)
await win.mouse.click(...(await middle('h3-a')))
await wait(300)
t.equal('a click selects the grid', await selected(), ['grid-2'])
await pickTab('Object')
const panel = (title) => win.locator('.props .prop-panel').filter({ has: win.locator('.prop-panel-head', { hasText: title }) })
t.ok('the Layout panel shows, from the style sheet', await until(async () => (await panel('Layout').count()) === 1 && /from the style sheet/.test(await panel('Layout').innerText())))
t.equal('Direction names the grid', await win.locator('.props [role=radiogroup][aria-label="Direction"] [aria-checked=true]').getAttribute('aria-label'), 'Grid')
t.equal('Columns says 3 equal', await win.locator('.props select[aria-label="Columns"] option:checked').innerText(), '3 equal')
t.equal('Transform is not shown for a group the layout places', await panel('Transform').count(), 0)
t.ok('the size of the cards is offered as Fit / Fill / Fixed', await until(async () => (await panel('Each card’s size').count()) === 1))
await shot('flow-layout-panel.png')
await win.locator('.props select[aria-label="Columns"]').selectOption('eq2')
t.ok('two equal columns is written as an override on the group', await until(() => node('grid-2').html.style?.['grid-template-columns'] === 'repeat(2, minmax(0, 1fr))'))
t.ok('and the third card goes to a second line', await until(async () => (await rectOf('card-c')).y > (await rectOf('card-a')).y + 20))
t.ok('the field shows it is this group’s own', await win.locator('.props .prop-row[data-row="Columns"] .flow-own.own').count() === 1)
await win.locator('.props .prop-row[data-row="Columns"]').click({ button: 'right' })
await win.locator('.ui-menu').getByRole('menuitem', { name: 'Reset to class style' }).click()
t.ok('Reset to class style takes it back', await until(() => node('grid-2').html.style === undefined))
await win.locator('.props [role=radiogroup][aria-label="Direction"] [aria-label="Row"]').click()
t.ok('Row makes it a flex row', await until(async () => (await style('grid-2', 'display')) === 'flex' && (await style('grid-2', 'flex-direction')) === 'row'))
const gapField = win.locator('.props input[aria-label="Gap across"]')
await gapField.click()
await win.keyboard.press('Control+a')
await win.keyboard.type('40')
await win.keyboard.press('Enter')
t.ok('the gap across is set', await until(async () => (await style('grid-2', 'column-gap')) === '40px'))
const cardsWidth = panel('Each card’s size').locator('.prop-row[data-row="Width"] [role=radiogroup]')
await cardsWidth.getByRole('radio', { name: 'Fill' }).click()
t.ok('Fill on each card’s width: every card shares the row', await until(() => ['card-a', 'card-b', 'card-c'].every((id) => node(id).html.style?.flex === '1 1 0')))
const [ra, rb] = [await rectOf('card-a'), await rectOf('card-b')]
t.ok('and they are as wide as each other', Math.abs(ra.w - rb.w) < 1.5)
await win.locator('.props [role=radiogroup][aria-label="Align"] [aria-label="Center"]').click()
await win.locator('.props [role=radiogroup][aria-label="Stretch or pack"] [role=radio]', { hasText: 'Pack' }).click()
t.ok('Pack with the middle of the box: the cards sit in the middle, at their own height', await until(async () => (await style('grid-2', 'align-items')) === 'center' && (await style('grid-2', 'justify-content')) === 'center'))
await shot('flow-layout-row.png')

for (let i = 0; i < 7; i++) { await s.menu('undo'); await wait(80) }
t.ok('undo takes back every layout change', await until(() => node('grid-2').html.style === undefined && ['card-a', 'card-b', 'card-c'].every((id) => node(id).html.style === undefined)))

// ---------- right-click: place freely, put back
const menuItem = (name) => win.locator('.ui-menu').getByRole('menuitem', { name })
await pick('h3-b', 1)
await win.mouse.click(...(await middle('h3-b')), { button: 'right' })
await wait(250)
t.equal('right-click on a card selects it and lists "Place freely"', [await selected(), await menuItem('Place freely').count()], [['card-b'], 1])
await menuItem('Place freely').click()
t.ok('it is placed freely where it was', await until(() => node('card-b').html.style?.position === 'absolute'))
await win.mouse.click(...(await middle('card-b')), { button: 'right' })
await wait(250)
t.equal('a placed card lists "Put back in flow"', await menuItem('Put back in flow').count(), 1)
await menuItem('Put back in flow').click()
t.ok('and it goes back into the grid', await until(() => node('card-b').html.style === undefined))

// ---------- a text box of SciStage's own, added to the grid
await pick('h3-b', 0)
const sl = await inSlide((root) => { const b = root.querySelector('[data-ss-root]').getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height } })
await win.mouse.click(sl.x + sl.w - 30, sl.y + 30, { button: 'right' })
await wait(250)
await menuItem('Add text box').click()
await wait(300)
await win.keyboard.type('A note of my own')
await win.keyboard.press('Escape')
await wait(400)
const mine = () => slide2().components.find((c) => c.type === 'text' && !c.html && JSON.stringify(c.props.content).includes('A note of my own'))
t.ok('the text box is a free object on top of the slide', await until(() => !!mine()))
const mine0 = mine()
const mineId = mine0.id
// Drag it over the second card, as a person would.
const compBox = await win.locator(`main.canvas .comp[data-id="${mineId}"]`).boundingBox()
const overB = await middle('card-b')
await dragFrom([compBox.x + 20, compBox.y + compBox.height / 2], [overB[0] - compBox.width / 2 + 20 + 40, overB[1]])
await win.locator(`main.canvas .comp[data-id="${mineId}"]`).click({ button: 'right' })
await wait(250)
t.equal('right-click on it lists "Add to this group"', await menuItem('Add to this group').count(), 1)
await menuItem('Add to this group').click()
t.ok('it goes into the card it was over, among its words', await until(() => kids('card-b').includes(mineId) && !slide2().components.some((c) => c.id === mineId)))
t.ok('it is drawn by the HTML layout now, keeping its text size', await until(async () => (await rawInSlide((root, el, id) => !!el(id), mineId)) && (await style(mineId, 'font-size')) === `${mine0.props.fontSize}px`))
const [mr, pr] = [await rectOf(mineId), await rectOf('p-b')]
t.ok('its text fills the card’s width, like the words around it', Math.abs(mr.w - pr.w) < 1.5, JSON.stringify({ mr, pr }))
t.equal('and it is selected, inside the card', await selected(), [mineId])
t.equal('and no longer on top of the slide', await win.locator(`main.canvas .comp[data-id="${mineId}"]`).count(), 0)
await shot('flow-added.png')

await s.close()
t.finish()

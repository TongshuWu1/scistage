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

await s.close()
t.finish()

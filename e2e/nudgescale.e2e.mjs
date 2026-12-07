// A nudge inside a scaled frame (cleanup C2.2, design review of PR 46): `translate` is in the element's own
// space, so when an ancestor carries a transform (a fixed stage scaled to fit, as in sample d), a drag of
// 50 screen pixels must still move the card 50 screen pixels, and Properties shows the value in the card's space.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, fixture, launchApp } from './helpers.mjs'

const t = checker('nudgescale')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const dir = join(library, 'HTML deck')
mkdirSync(join(dir, 'assets'), { recursive: true })
const file = join(dir, 'HTML deck.scistage')
// The fixture, with the grid of cards drawn at half size by its own transform.
const deck = JSON.parse(readFileSync(fixture('html-deck.scistage'), 'utf8'))
const find = (list, id) => { for (const c of list) { if (c.id === id) return c; if (c.children) { const f = find(c.children, id); if (f) return f } } return null }
const grid = find(deck.slides[1].components, 'grid-2')
grid.html.style = { ...(grid.html.style ?? {}), transform: 'scale(0.5)', 'transform-origin': '0 0' }
// The card is a click-trigger target, as the importer writes one (a button-like card that opens with a class, like
// Tony's RL slide 7): its hand badge and trigger must not keep a plain drag from nudging it.
const card = find(deck.slides[1].components, 'card-b')
card.html.attrs = { ...(card.html.attrs ?? {}), role: 'button', tabindex: '0' }
deck.slides[1].triggers = [{ id: 'card-b-clicked', on: { click: 'card-b' }, mode: 'toggle', items: [{ id: 'card-b-clicked-classes', target: 'card-b', clip: 'classes', at: 0, params: { add: 'open', remove: '' } }] }]
writeFileSync(file, JSON.stringify(deck))

const s = await launchApp({}, { library, home: true })
const { win } = s
const wait = (ms) => win.waitForTimeout(ms)
const read = () => JSON.parse(readFileSync(file, 'utf8'))
const node = (id) => find(read().slides[1].components, id)
const until = async (fn, ms = 6000) => { const end = Date.now() + ms; for (;;) { try { if (await fn()) return true } catch { /* not yet */ } if (Date.now() > end) return false; await new Promise((r) => setTimeout(r, 50)) } }
const rectOf = (id) => win.evaluate((id) => { const b = document.querySelector('main.canvas .html-host').shadowRoot.querySelector(`[data-ss-id="${id}"]`).getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height } }, id)

await s.stubOpen([file])
await s.menu('open')
await win.waitForSelector('.thumb')
await win.locator('.thumb').nth(1).click()
await until(async () => (await win.evaluate(() => !!document.querySelector('main.canvas .html-host')?.shadowRoot?.querySelector('[data-ss-id="card-b"]'))))
await wait(400)
const r0 = await rectOf('card-b')
const local = await win.evaluate(() => document.querySelector('main.canvas .html-host').shadowRoot.querySelector('[data-ss-id="card-b"]').offsetWidth)
t.ok('the grid is drawn at half size (the card is half as wide on screen as before the stage scale)', r0.w > 0 && r0.w < local, JSON.stringify({ r0, local }))
const [x0, y0] = [r0.x + r0.w / 2, r0.y + 8]
await win.mouse.click(x0, y0); await wait(250)
await win.mouse.move(x0, y0); await win.mouse.down()
for (let i = 1; i <= 10; i++) { await win.mouse.move(x0 + 5 * i, y0 + 2 * i); await wait(16) }
await wait(120)
const mid = await rectOf('card-b')
await win.mouse.up(); await wait(300)
t.ok('while dragging, the card follows the pointer: 50, 20 screen pixels', Math.abs(mid.x - r0.x - 50) < 1 && Math.abs(mid.y - r0.y - 20) < 1, JSON.stringify({ r0, mid }))
t.ok('a nudge is written', await until(() => !!node('card-b').html.style?.translate))
await wait(300)
const r1 = await rectOf('card-b')
t.ok('after the drop, the card has moved 50, 20 screen pixels', Math.abs(r1.x - r0.x - 50) < 1 && Math.abs(r1.y - r0.y - 20) < 1, JSON.stringify({ r0, r1 }))
const k = r0.w / local // screen pixels per pixel of the card's own space
const [tx, ty] = node('card-b').html.style.translate.split(' ').map(parseFloat)
t.ok('the value is in the card’s own space (screen distance / its scale)', Math.abs(tx - 50 / k) < 1 && Math.abs(ty - 20 / k) < 1, JSON.stringify({ tx, ty, k }))
await win.locator('.props [role=tablist]').getByRole('tab', { name: 'Object', exact: true }).click()
t.ok('Properties shows that local value', await until(async () => (await win.locator('.props [data-nudged]').innerText()) === `${Math.round(tx)}, ${Math.round(ty)}`))
t.ok('the card is still the click trigger’s target, and still a button', read().slides[1].triggers?.[0]?.on.click === 'card-b' && node('card-b').html.attrs?.role === 'button')
t.equal('no errors in the app', s.errors.filter((e) => !/Autofill|DevTools/.test(e)), [])
await s.close()
t.finish()

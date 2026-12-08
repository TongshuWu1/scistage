// The click strip at narrow windows and with many clicks (UI audit of W7): only the chips give way, they scroll,
// and Add click, the eye, Timeline and Play stay whole and clickable. Also: an instant animation's row time in words.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp } from './helpers.mjs'

const t = checker('stripfit')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const shape = (id, x) => ({ id, name: id, type: 'shape', layout: { x, y: 400, w: 200, h: 200 }, props: { shape: 'roundRect', content: [{ type: 'p', runs: [{ text: id }] }] } })
const deck = {
  schemaVersion: 6,
  title: 'Strip',
  slides: [
    {
      id: 'few',
      components: [shape('a', 200), shape('b', 600), shape('spin', 1000)],
      beats: [
        { id: 'k1', items: [{ id: 'i1', target: 'a', clip: 'appear' }, { id: 'i2', target: 'b', clip: 'appear', at: 1200 }] },
        { id: 'k2', items: [] }
      ],
      triggers: [{ id: 'open', on: { open: true }, loop: true, items: [{ id: 'o1', target: 'spin', clip: 'change', set: { 'layout.y': 300 } }] }]
    },
    { id: 'many', components: [shape('c', 200)], beats: Array.from({ length: 12 }, (_, i) => ({ id: `m${i + 1}`, items: [] })) }
  ]
}
const dir = join(library, 'Strip')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Strip.scistage')
writeFileSync(file, JSON.stringify(deck))

const s = await launchApp({}, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')
const read = () => JSON.parse(readFileSync(file, 'utf8'))
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return true
    await win.waitForTimeout(100)
  }
  return false
}
/** Is the control whole inside the strip, and is it what a click at its middle reaches? */
const reachable = (selector) =>
  win.evaluate((sel) => {
    const el = document.querySelector(sel)
    const strip = document.querySelector('.step-strip')
    if (!el || !strip) return 'missing'
    const r = el.getBoundingClientRect()
    const b = strip.getBoundingClientRect()
    if (r.width < 24 || r.left < b.left - 0.5 || r.right > b.right + 0.5) return `outside or squeezed: ${Math.round(r.left)}-${Math.round(r.right)} in ${Math.round(b.left)}-${Math.round(b.right)}`
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return hit && el.contains(hit) ? 'ok' : `covered by ${hit?.className}`
  }, selector)
const controls = ['.step-chip.opens', '.step-add', '.step-eye', '.step-timeline', '.step-play']
const chip = (n) => win.locator(`.step-chip[data-click="${n}"]`)

// ---- 900 x 600 (the smallest window), two clicks and the slide's opening
await win.setViewportSize({ width: 900, height: 600 })
await win.waitForTimeout(400)
for (const c of controls) t.equal(`900x600, 2 clicks: ${c} is whole and reachable`, await reachable(c), 'ok')
t.equal('900x600: Add click shows only its plus, and keeps its name', [await win.locator('.step-add .step-add-text').isVisible(), await win.locator('.step-add').getAttribute('aria-label')], [false, 'Add click'])
t.equal('900x600: the Clicks label has gone first', await win.locator('.step-label').isVisible(), false)
t.equal('900x600: Plays on open and Timeline show only their icons, and keep their names', [await win.locator('.step-chip.opens .step-opens-text').isVisible(), await win.locator('.step-chip.opens').getAttribute('aria-label'), await win.locator('.step-timeline .step-timeline-text').isVisible(), await win.locator('.step-timeline').getAttribute('aria-label')], [false, 'Plays on open', false, 'Timeline'])
await win.locator('.step-add').click()
t.ok('900x600: Add click works', await until(() => read().slides[0].beats.length === 3))
await win.keyboard.press('Control+z')
await until(() => read().slides[0].beats.length === 2)

// ---- the row time of an instant animation
await chip(1).click()
await win.getByRole('tab', { name: 'Animation', exact: true }).click()
await win.waitForTimeout(200)
const times = await win.locator('.ord-time').evaluateAll((els) => els.map((e) => [e.textContent.trim(), e.getAttribute('title')]))
t.equal('an instant animation reads "instant", with or without a delay', times, [
  ['instant', 'Happens at once on the click.'],
  ['instant, after 1.2 s', 'Happens at once, 1.2 s after the click.']
])

// ---- 1280 wide, twelve clicks
await win.setViewportSize({ width: 1280, height: 800 })
await win.locator('.thumb').nth(1).click()
await win.waitForTimeout(400)
const box = () => win.locator('.step-chips').evaluate((e) => ({ scroll: e.scrollLeft, over: e.scrollWidth > e.clientWidth }))
t.equal('1280, 12 clicks: the chips do not all fit (so this test means something)', (await box()).over, true)
t.equal('1280: every word shows again', [await win.locator('.step-add .step-add-text').isVisible(), await win.locator('.step-timeline .step-timeline-text').isVisible()], [true, true])
for (const c of controls.slice(1)) t.equal(`1280, 12 clicks: ${c} is whole and reachable`, await reachable(c), 'ok')
t.equal('1280, 12 clicks, at the start: only the right side fades', await win.locator('.step-chips').evaluate((e) => [e.dataset.left, e.dataset.right]), ['false', 'true'])
// A chip out of view is reached with the mouse wheel over the chips.
const chipsBox = await win.locator('.step-chips').boundingBox()
await win.mouse.move(chipsBox.x + chipsBox.width / 2, chipsBox.y + chipsBox.height / 2)
await win.mouse.wheel(0, 2000)
await win.waitForTimeout(200)
t.equal('the wheel scrolls the chips: click 12 can be clicked', await reachable('.step-chip[data-click="12"]'), 'ok')
await chip(12).click()
t.equal('scrolled to the end: only the left side fades', await win.locator('.step-chips').evaluate((e) => [e.dataset.left, e.dataset.right]), ['true', 'false'])
t.equal('click 12 is selected', await chip(12).getAttribute('aria-selected'), 'true')
t.equal('the selected chip is whole in view', await reachable('.step-chip.selected'), 'ok')

t.equal('no errors', s.errors, [])
await s.close()
t.finish()

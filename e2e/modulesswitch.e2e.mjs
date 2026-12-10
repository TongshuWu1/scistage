// 0.24.0 switch split (design, Dec 10): the module library (MODULES_ON) is on by default and SCISTAGE_MODULES=0 turns it
// off; editing inside a clip stays behind SCISTAGE_STUDIO_IN_EDITOR=1. With defaults: the Animations tab, the drop
// card and Rise in work, and a clip cannot be opened from the timeline drawer. With the library off: no Animations
// tab, no module section, no Dimmed mark, and a deck with a module use still plays it in the show.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, FORMAT, launchApp } from './helpers.mjs'

const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const t = checker('modules switch')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const p = (text) => [{ type: 'p', runs: [{ text }] }]
const card = (id, x) => ({ id, name: `Card ${id}`, type: 'shape', layout: { x, y: 300, w: 400, h: 400 }, props: { shape: 'roundRect', fill: '#fbf7ef', content: p(id), color: '#222222' } })
const deck = {
  schemaVersion: FORMAT,
  title: 'Switch',
  slides: [{
    id: 's',
    components: [card('a', 120), card('b', 760), card('c', 1400)],
    beats: [{ id: 'b1', items: [{ id: 'c-in', target: 'c', clip: 'fade-in', at: 0 }] }, { id: 'b2', items: [] }]
  }]
}
const dir = join(library, 'Switch')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Switch.scistage')
writeFileSync(file, JSON.stringify(deck))
const slide = () => JSON.parse(readFileSync(file, 'utf8')).slides[0]

// ---------- defaults: the library is on, clip editing is not
let s = await launchApp({}, { library, home: true, args: [file] })
let win = s.win
await win.waitForSelector('.thumb')
t.ok('defaults: the Animations tab is there', await win.getByRole('tab', { name: 'Animations' }).isVisible())
// The left panel is 190 px wide at most and at least: its three tabs show their names whole, with room to spare.
const tabsFit = await win.evaluate(() => {
  const head = document.querySelector('.left-head').getBoundingClientRect()
  const tabs = [...document.querySelectorAll('.left-head button[role=tab]')]
  return { whole: tabs.every((b) => b.scrollWidth <= b.clientWidth + 0.5), spare: Math.round(head.right - tabs[tabs.length - 1].getBoundingClientRect().right), width: Math.round(head.width) }
})
t.ok('defaults: Slides, Objects and Animations fit the 190 px panel whole, with at least 6 px to spare', tabsFit.whole && tabsFit.spare >= 6 && tabsFit.width >= 189, JSON.stringify(tabsFit))
await win.getByRole('tab', { name: 'Animations' }).click()
t.ok('defaults: Rise in is offered', (await win.locator('.anim-card .anim-name').allInnerTexts()).includes('Rise in'))
await win.locator('.step-chip[data-click="2"]').click()
await win.locator('.anim-card[data-block="focus"]').dragTo(win.locator('main.canvas .comp[data-id="a"]'))
const card$ = win.locator('.drop-card')
t.ok('defaults: dropping Focus opens the drop card', await until(() => card$.isVisible()))
await card$.getByRole('button', { name: 'Apply' }).click()
t.ok('defaults: Apply writes the Focus on click 2', await until(() => slide().uses?.length === 1 && slide().uses[0].module === 'focus'))
t.ok('defaults: the Dimmed mark shows on click 2', await until(async () => (await win.locator('main.canvas .dimmed-mark').count()) > 0))
// The timeline drawer: a double-click or Enter on a bar does not open the clip (that is the Studio's, still hidden).
await win.locator('.step-chip[data-click="1"]').click()
await win.getByRole('button', { name: 'Timeline' }).click()
const bar = win.locator('.tl-block[data-item="c-in"]')
await until(() => bar.isVisible())
await bar.dblclick()
await bar.focus()
await win.keyboard.press('Enter')
await win.waitForTimeout(300)
t.equal('defaults: a clip cannot be opened from the drawer (no key lanes, no clip crumb)', [await win.locator('.tl-lane.keylane').count(), await win.getByTestId('timeline-clip').count()], [0, 0])
t.equal('defaults: no Animation Studio (no workspace switch, no Edit in Studio)', [await win.locator('.ws-switch').count(), await win.getByRole('button', { name: 'Edit in Studio' }).count()], [0, 0])
t.equal('defaults: no errors', s.errors, [])
await s.close()

// ---------- SCISTAGE_MODULES=0: the library is gone, the deck still plays its Focus
s = await launchApp({ SCISTAGE_MODULES: '0' }, { library, home: true, args: [file] })
win = s.win
await win.waitForSelector('.thumb')
t.equal('off: no Animations tab', await win.getByRole('tab', { name: 'Animations' }).count(), 0)
await win.locator('.step-chip[data-click="2"]').click()
t.equal('off: no Dimmed mark', await win.locator('main.canvas .dimmed-mark').count(), 0)
t.equal('off: no module chip in the strip', await win.locator('.use-chip').count(), 0)
await win.locator('main.canvas .comp[data-id="a"]').click()
await win.getByRole('tab', { name: 'Animation', exact: true }).click().catch(() => undefined)
await win.waitForTimeout(300)
t.equal('off: no module section in the Animation tab', await win.locator('.use-section').count(), 0)
await s.menu('present')
await win.waitForSelector('.presenter .stage')
for (const k of ['ArrowRight', 'ArrowRight']) { await win.keyboard.press(k); await win.waitForTimeout(150) }
await until(async () => Number(await win.locator('.presenter').getAttribute('data-step')) === 2)
await win.evaluate(() => document.getAnimations().forEach((a) => a.finish()))
// A shape's opacity is on its drawing (.shape), as the Focus sets props.opacity.
const op = Number(await win.locator('.presenter .stage > .comp[data-id="b"] .shape').evaluate((e) => getComputedStyle(e).opacity))
t.ok('off: the show still plays the Focus (Card b dimmed on click 2)', op > 0.05 && op < 0.9, String(op))
t.equal('off: no errors', s.errors, [])
await s.close()
t.finish()

// An open trigger and a click step on one property of one object (spec A4 rule M2).
// KNOWN FAULT, PINNED ON PURPOSE: the open trigger's animations hold their end with fill 'both' and a click does not
// cancel them (T3 closes click triggers only), while the click's own animation ends with fill 'backwards'. So after
// the click the trigger's held value covers the click's new value; a looping trigger keeps moving the object.
// Spec A4 (decisions after the builder's review) makes this a refusal instead: a property is owned by the open trigger
// OR by click steps. If playback is ever changed to let the click win, these expectations change with it.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, FORMAT, launchApp } from './helpers.mjs'

const t = checker('trigger owner')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const slide = (p, loop) => ({
  id: `${p}s`,
  components: [{ id: `${p}o`, type: 'shape', layout: { x: 100, y: 300, w: 200, h: 200 }, props: { shape: 'rect', fill: '#ff0000' } }],
  beats: [{ id: `${p}k1`, items: [{ id: `${p}c`, target: `${p}o`, clip: 'change', at: 0, ms: 300, set: { 'layout.x': 900 } }] }],
  triggers: [{ id: `${p}t`, on: { open: true }, loop, items: [{ id: `${p}i`, target: `${p}o`, clip: 'change', at: 0, ms: 300, set: { 'layout.x': 500 } }] }]
})
const deck = { schemaVersion: FORMAT, title: 'Trigger owner', slides: [slide('a', false), slide('b', true)] }
const dir = join(library, 'Trigger owner')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Trigger owner.scistage')
writeFileSync(file, JSON.stringify(deck))

const s = await launchApp({}, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')
await s.menu('present'); await win.waitForSelector('.presenter .stage')
const left = (id) => win.evaluate((id) => Math.round(parseFloat(getComputedStyle(document.querySelector(`.presenter .stage > .comp[data-id="${id}"]`)).left)), id)
const where = () => win.evaluate(() => { const p = document.querySelector('.presenter'); return `${p?.dataset.slide},${p?.dataset.step}` })

// Not looping: the trigger moves the object to 500 and holds it there.
await win.waitForTimeout(800)
t.equal('when the slide opens, the trigger moves it to 500', await left('ao'), 500)
await win.keyboard.press('ArrowRight'); await win.waitForTimeout(1200)
t.equal('on click 1 of slide 1', await where(), '1,1')
t.equal("after click 1 (which sets 900) the trigger's held 500 still shows", await left('ao'), 500)
// Looping: the loop keeps going over the click's value.
await win.keyboard.press('ArrowRight'); await win.waitForTimeout(1200)
await win.keyboard.press('ArrowRight'); await win.waitForTimeout(1200)
t.equal('on click 1 of slide 2', await where(), '2,1')
const a = await left('bo')
await win.waitForTimeout(170)
const b = await left('bo')
t.ok('looping: after click 1 the loop still moves it, never at 900', a !== b && a !== 900 && b !== 900 && a >= 100 && a <= 500 && b >= 100 && b <= 500, `${a}, ${b}`)
t.equal('no errors', s.errors, [])
await s.close()
t.finish()

// Two animations on one object in one click or trigger (cleanup C3.2, spec A4 rule M1).
// Different properties: each item moves only its own set (spec A4, decisions after the builder's review, 2), so both
// show, one after the other.
// Same property, KNOWN FAULT, PINNED ON PURPOSE: every item runs from where the click (or trigger) starts, and the
// later item, filled backwards, covers the earlier one during its wait. So the first move never shows and the second
// does the whole change. check_slide reports such pairs (motionClashes); spec A4 decided to refuse them for new edits
// (M1, forbid), not to chain them, so these expectations stay until that refusal exists.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, FORMAT, launchApp } from './helpers.mjs'

const t = checker('same property')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const box = (id, extra = {}) => ({ id, type: 'shape', layout: { x: 0, y: 300, w: 200, h: 200 }, props: { shape: 'rect', fill: '#ff0000', opacity: 1 }, ...extra })
const items = (p) => [
  { id: `${p}1`, target: `${p}m`, clip: 'change', at: 0, ms: 300, ease: 'linear', set: { 'layout.x': 100, 'props.opacity': 0.6, 'props.fill': '#00ff00' } },
  { id: `${p}2`, target: `${p}m`, clip: 'change', at: 400, ms: 300, ease: 'linear', set: { 'layout.x': 200, 'props.opacity': 0.2, 'props.fill': '#0000ff' } }
]
const deck = {
  schemaVersion: FORMAT,
  title: 'Same property',
  slides: [
    { id: 'clicks', components: [box('c-m')], beats: [{ id: 'k1', items: items('c-') }] },
    { id: 'trig', components: [box('t-m'), box('btn', { name: 'Button', layout: { x: 1500, y: 100, w: 200, h: 100 } })], beats: [], triggers: [{ id: 'tb', on: { click: 'btn' }, mode: 'toggle', items: items('t-') }] },
    { id: 'diff', components: [box('d-m')], beats: [{ id: 'dk1', items: [
      { id: 'd-1', target: 'd-m', clip: 'change', at: 0, ms: 300, ease: 'linear', set: { 'layout.x': 100 } },
      { id: 'd-2', target: 'd-m', clip: 'change', at: 400, ms: 300, ease: 'linear', set: { 'props.fill': '#00ff00' } }
    ] }] }
  ]
}
const dir = join(library, 'Same property')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Same property.scistage')
writeFileSync(file, JSON.stringify(deck))

const s = await launchApp({}, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')

/** The object's left, opacity and fill with every animation on it held at `ms` from the start. */
const at = (id, ms) =>
  win.evaluate(
    ([id, ms]) => {
      const el = document.querySelector(`.presenter .stage > .comp[data-id="${id}"]`)
      const anims = el.getAnimations({ subtree: true })
      for (const a of anims) { a.pause(); a.currentTime = ms }
      // The elements that colour and fade animate on, remembered: once the click is over its animations are gone.
      const seen = (window.__sameprop ??= {})[id] ??= {}
      const filled = (seen.fill ??= anims.find((a) => 'fill' in a.effect.getKeyframes()[0])?.effect.target) ?? el
      const faded = (seen.opacity ??= anims.find((a) => 'opacity' in a.effect.getKeyframes()[0])?.effect.target) ?? el
      return { left: Math.round(parseFloat(getComputedStyle(el).left)), opacity: Math.round(Number(getComputedStyle(faded).opacity) * 100) / 100, fill: getComputedStyle(filled).fill }
    },
    [id, ms]
  )
const check = async (name, id) => {
  t.equal(`${name}: half-way through the first item, it does not show (the second's first frame covers it)`, await at(id, 150), { left: 0, opacity: 1, fill: 'rgb(255, 0, 0)' })
  t.equal(`${name}: between the two, still where the ${name} started`, await at(id, 350), { left: 0, opacity: 1, fill: 'rgb(255, 0, 0)' })
  t.equal(`${name}: half-way through the second, half of the whole change`, await at(id, 550), { left: 100, opacity: 0.6, fill: 'rgb(128, 0, 128)' })
  t.equal(`${name}: at the end, where the ${name} ends`, await at(id, 700), { left: 200, opacity: 0.2, fill: 'rgb(0, 0, 255)' })
}

await s.menu('present'); await win.waitForSelector('.presenter .stage')
await win.keyboard.press('ArrowRight')
await win.waitForFunction(() => (document.querySelector('.presenter .stage > .comp[data-id="c-m"]')?.getAnimations({ subtree: true }).length ?? 0) > 0)
await check('click', 'c-m')
await win.keyboard.press('ArrowRight')
await win.waitForFunction(() => document.querySelector('.presenter')?.dataset.slide === '2')
await win.locator('.presenter .stage > .comp[data-id="btn"]').click()
await win.waitForFunction(() => (document.querySelector('.presenter .stage > .comp[data-id="t-m"]')?.getAnimations({ subtree: true }).length ?? 0) > 0)
await check('trigger', 't-m')

// Different properties on one click: the move, then the colour, each from where it was.
await win.keyboard.press('ArrowRight')
await win.waitForFunction(() => document.querySelector('.presenter')?.dataset.slide === '3')
await win.keyboard.press('ArrowRight')
await win.waitForFunction(() => (document.querySelector('.presenter .stage > .comp[data-id="d-m"]')?.getAnimations({ subtree: true }).length ?? 0) > 0)
t.equal('different properties: half-way through the move, it moves and keeps its colour', [(await at('d-m', 150)).left, (await at('d-m', 150)).fill], [50, 'rgb(255, 0, 0)'])
t.equal('different properties: half-way through the colour, the move is done', [(await at('d-m', 550)).left, (await at('d-m', 550)).fill], [100, 'rgb(128, 128, 0)'])
t.equal('different properties: at the end, both', [(await at('d-m', 700)).left, (await at('d-m', 700)).fill], [100, 'rgb(0, 255, 0)'])
t.equal('no errors', s.errors, [])
await s.close()
t.finish()

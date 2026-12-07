// One playback path (cleanup C3.1): the same items give the same animations whether they sit in a click
// or in a trigger. Only what design decided differs: how long they hold (fill, loops, there and back) and
// the one-by-one paragraphs, which only a click brings in (D2).
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, FORMAT, launchApp } from './helpers.mjs'

const t = checker('play path')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const shape = (id, x, y, text) => ({ id, type: 'shape', layout: { x, y, w: 300, h: 160 }, props: { shape: 'roundRect', fill: '#1f3a5f', stroke: { color: '#5aa7ff', width: 4 }, content: [{ type: 'p', runs: [{ text }] }], color: '#ffffff' } })
const line = (id) => ({ id, type: 'line', props: { points: [[100, 900], [500, 900]], endCap: 'arrow', stroke: { color: '#5aa7ff', width: 6 } } })
const text = (id) => ({ id, type: 'text', layout: { x: 1300, y: 600, w: 500, h: 300 }, props: { reveal: 'paragraphs', content: [{ type: 'p', runs: [{ text: 'One' }] }, { type: 'p', runs: [{ text: 'Two' }] }] } })
// The same objects on two slides: `c-…` play on click 1, `t-…` when the button is clicked.
const objects = (p) => [shape(`${p}a`, 100, 100, 'Comes in'), shape(`${p}b`, 500, 100, 'Leaves'), shape(`${p}c`, 900, 100, 'Moves'), shape(`${p}d`, 100, 400, 'Pulses'), shape(`${p}e`, 500, 400, 'Appears late'), shape(`${p}f`, 900, 400, 'Appears on the click'), line(`${p}l`), text(`${p}p`)]
const items = (p) => [
  { id: `${p}1`, target: `${p}a`, clip: 'fade-in', at: 0 },
  { id: `${p}2`, target: `${p}b`, clip: 'fly-out', at: 100 },
  { id: `${p}3`, target: `${p}c`, clip: 'change', at: 0, set: { 'layout.x': 1300 } },
  { id: `${p}4`, target: `${p}d`, clip: 'pulse', at: 200 },
  { id: `${p}5`, target: `${p}e`, clip: 'appear', at: 300 },
  { id: `${p}8`, target: `${p}f`, clip: 'appear', at: 0 },
  { id: `${p}6`, target: `${p}l`, clip: 'change', at: 0, set: { 'props.points': [[100, 1000], [700, 800]] } }
]
const deck = {
  schemaVersion: FORMAT,
  title: 'Play path',
  slides: [
    { id: 'clicks', components: objects('c-'), beats: [{ id: 'k1', items: [...items('c-'), { id: 'c-7', target: 'c-p', clip: 'fade-in', at: 0 }] }] },
    {
      id: 'trig',
      components: [...objects('t-'), { ...shape('btn', 1500, 100, 'Button'), name: 'Button' }],
      beats: [],
      triggers: [{ id: 'tb', on: { click: 'btn' }, mode: 'toggle', items: [...items('t-'), { id: 't-7', target: 't-p', clip: 'fade-in', at: 0 }] }]
    }
  ]
}
const dir = join(library, 'Play path')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Play path.scistage')
writeFileSync(file, JSON.stringify(deck))

const s = await launchApp({}, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')

/** Every animation on each object (and inside it), as plain data: what it animates, how, and when. Not how long it holds. */
const capture = (prefix) =>
  win.evaluate((prefix) => {
    const out = {}
    for (const el of document.querySelectorAll('.presenter .stage > .comp[data-id]')) {
      const id = el.dataset.id
      if (!id.startsWith(prefix)) continue
      out[id.slice(prefix.length)] = el
        .getAnimations({ subtree: true })
        .map((a) => {
          const timing = a.effect.getTiming()
          const frames = a.effect.getKeyframes().map((k) => Object.fromEntries(Object.entries(k).filter(([key]) => !['computedOffset', 'composite'].includes(key))))
          const where = a.effect.target === el ? 'box' : a.effect.target.closest('.rt > *') ? 'paragraph' : a.effect.target.tagName.toLowerCase()
          return JSON.stringify({ where, frames, delay: timing.delay, duration: timing.duration, easing: timing.easing })
        })
        .sort()
    }
    return out
  }, prefix)

await s.menu('present'); await win.waitForSelector('.presenter .stage')
await win.keyboard.press('ArrowRight')
await win.waitForFunction(() => (document.querySelector('.presenter .stage > .comp[data-id="c-a"]')?.getAnimations({ subtree: true }).length ?? 0) > 0)
const click = await capture('c-')
// Let the click end before the next slide.
await win.waitForTimeout(1500)
// The one-by-one text has a second click for its second paragraph.
for (let i = 0; i < 4 && (await win.locator('.presenter').getAttribute('data-slide')) !== '2'; i++) {
  await win.keyboard.press('ArrowRight'); await win.waitForTimeout(1200)
}
await win.waitForFunction(() => document.querySelector('.presenter')?.dataset.slide === '2')
await win.locator('.presenter .stage > .comp[data-id="btn"]').click()
await win.waitForFunction(() => (document.querySelector('.presenter .stage > .comp[data-id="t-a"]')?.getAnimations({ subtree: true }).length ?? 0) > 0)
const trigger = await capture('t-')

for (const [name, what] of [['a', 'fade in'], ['b', 'fly out'], ['c', 'a move'], ['d', 'a pulse'], ['e', 'appear, late'], ['l', "a line's ends (D1)"]]) {
  t.equal(`${what}: the same animations in a click and in a trigger`, trigger[name], click[name])
}
t.ok("a line's ends move in a trigger too (D1)", (trigger.l ?? []).some((a) => JSON.parse(a).where === 'svg'), JSON.stringify(trigger.l))
t.ok('appear, late: hidden until its time, in both (D4)', [click.e, trigger.e].every((list) => (list ?? []).some((a) => JSON.parse(a).frames.some((f) => f.visibility === 'hidden') && JSON.parse(a).delay === 300)), JSON.stringify([click.e, trigger.e]))
// The rule: an Appear right on a click, with no length, has nothing to hide in between, so the click plays no frame;
// a trigger holds its moments (scrubbing back to before it), so it keeps the frame.
t.equal('appear on the click itself: no frame in a click, the visibility frame in a trigger', [click.f ?? null, (trigger.f ?? []).some((a) => JSON.parse(a).frames.some((f) => f.visibility === 'hidden'))], [[], true])
// (On click 1 a one-by-one text comes in as a box with its first paragraph; its later paragraphs come on later clicks.)
t.ok('one by one: a trigger brings in the whole box, no paragraph of its own (D2)', (trigger.p ?? []).length > 0 && !(trigger.p ?? []).some((a) => JSON.parse(a).where === 'paragraph'), JSON.stringify(trigger.p))
t.equal('no errors', s.errors, [])
await s.close()
t.finish()

// Spec A4c PR 3, behind the Studio switch: the Studio in small windows. At 720 x 480 the timeline gives way (header,
// ruler and two lanes, then the lanes scroll under a ruler that stays), so the preview keeps at least half the height;
// "Show them" is never cut; a long module name wraps in the panel's header and the dock never scrolls sideways.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, FORMAT, launchApp, outputDir } from './helpers.mjs'

const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const t = checker('studio small')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const p = (text) => [{ type: 'p', runs: [{ text }] }]
const card = (id, name, x, y, w, h) => ({ id, name, type: 'shape', layout: { x, y, w, h }, props: { shape: 'roundRect', fill: '#fbf7ef', content: p(name), color: '#222222' } })
// A module of the presentation's own: a card that shows its answer (Wipe or Fade) and hides its hint when clicked.
const module = {
  id: 'm-card',
  name: 'Card reveal',
  description: 'Shows the answer when the card is clicked.',
  category: 'interaction',
  custom: true,
  slots: [
    { name: 'clicked', label: 'Clicked object', many: false, optional: false },
    { name: 'shows', label: 'Shows', many: true, optional: false },
    { name: 'hides', label: 'Hides', many: true, optional: true }
  ],
  knobs: [
    { name: 'effect', label: 'Effect', type: 'choice', default: 'wipe', choices: [{ value: 'fade', label: 'Fade' }, { value: 'wipe', label: 'Wipe' }] },
    { name: 'direction', label: 'Direction', type: 'choice', default: 'left', choices: [{ value: 'left', label: 'From the left' }, { value: 'right', label: 'From the right' }], shownWhen: { knob: 'effect', is: 'wipe' } }
  ],
  start: { kind: 'clicked', slot: 'clicked', mode: 'toggle' },
  parts: [
    { slot: 'shows', clip: 'wipe-in', at: 0, ms: 400, params: { direction: { $knob: 'direction' } }, when: { knob: 'effect', is: 'wipe' } },
    { slot: 'shows', clip: 'fade-in', at: 0, ms: 400, when: { knob: 'effect', is: 'fade' } },
    { slot: 'hides', clip: 'fade-out', at: 0, ms: 400 }
  ]
}
// Slides 1 and 2: Wipe, with a hint. Slide 3: Fade, no hint.
const slideWith = (n, effect, hint) => {
  const u = `u-m-card-${n}`
  const items = effect === 'wipe'
    ? [{ id: `${u}-0-answer${n}`, target: `answer${n}`, clip: 'wipe-in', at: 0, ms: 400, params: { direction: 'left' }, use: u }]
    : [{ id: `${u}-1-answer${n}`, target: `answer${n}`, clip: 'fade-in', at: 0, ms: 400, use: u }]
  if (hint) items.push({ id: `${u}-2-hint${n}`, target: `hint${n}`, clip: 'fade-out', at: 0, ms: 400, use: u })
  return {
    id: `s${n}`,
    components: [
      { id: `title${n}`, name: 'Title', type: 'text', layout: { x: 100, y: 40, w: 1700, h: 120 }, props: { content: p(`Slide ${n}`) } },
      card(`card${n}`, 'Card', 160, 260, 520, 520),
      card(`answer${n}`, 'Answer', 190, 580, 460, 110),
      ...(hint ? [card(`hint${n}`, 'Hint', 190, 710, 300, 50)] : []),
      card(`other${n}`, 'Other', 900, 260, 520, 520)
    ],
    beats: [],
    uses: [{ id: u, module: 'm-card', slots: { clicked: [`card${n}`], shows: [`answer${n}`], ...(hint ? { hides: [`hint${n}`] } : {}) }, knobs: { effect }, at: { trigger: `t-${n}` } }],
    triggers: [{ id: `t-${n}`, on: { click: `card${n}` }, mode: 'toggle', items }]
  }
}
const deck = { schemaVersion: FORMAT, title: 'Small', moduleDefs: [module], slides: [slideWith(1, 'wipe', true), slideWith(2, 'wipe', true), slideWith(3, 'fade', false)] }
const dir = join(library, 'Small')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Small.scistage')
writeFileSync(file, JSON.stringify(deck))
const saved = () => JSON.parse(readFileSync(file, 'utf8'))
const savedUntil = (fn) => until(async () => fn(saved()), 4000)
const def = (d = saved()) => d.moduleDefs.find((m) => m.id === 'm-card')
const items = (d, n) => d.slides[n - 1].triggers[0].items

const s = await launchApp({ SCISTAGE_STUDIO_IN_EDITOR: '1' }, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')
await win.setViewportSize({ width: 1600, height: 900 })
await win.waitForTimeout(500)
const shots = join(outputDir, 'studio-a4c-small')
mkdirSync(shots, { recursive: true })
const shot = (name) => win.screenshot({ path: join(shots, `${name}.png`) })
const bar = win.locator('.studio-modulebar')
const statusText = () => win.locator('footer.status > :nth-child(2)').innerText()
const dock = win.locator('.studio-panel')
const field = (name) => dock.getByRole('textbox', { name, exact: true })
const setField = async (name, v) => {
  const f = field(name)
  await f.click()
  await f.fill(String(v))
  await f.press('Enter')
}
const barOf = (name) => win.locator('.studio-bar', { hasText: name })


// ---- open from a use ----
await win.locator('main.canvas .comp[data-id="card1"]').click()
await win.getByRole('tab', { name: 'Animation', exact: true }).click().catch(() => undefined)
await win.locator('.use-section', { hasText: 'Card reveal' }).getByRole('button', { name: 'Edit in Studio' }).click()
t.ok('the Studio opens on Card reveal', await until(() => bar.isVisible()))

// What the timeline and the preview take of the canvas column, and whether a box's words are cut.
const sizes = () => win.evaluate(() => {
  const box = (s) => document.querySelector(s).getBoundingClientRect()
  const canvas = box('.studio-canvas')
  const tl = box('.studio-timeline')
  const rows = document.querySelector('.studio-tl-rows')
  const ruler = box('.studio-tl-ruler')
  const lanes = [...document.querySelectorAll('.studio-tl-rows > .studio-lane')].map((l) => l.getBoundingClientRect())
  const seen = lanes.filter((l) => l.top >= rows.getBoundingClientRect().top - 0.5 && l.bottom <= rows.getBoundingClientRect().bottom + 0.5).length
  return { canvas: canvas.height, timeline: tl.height, preview: canvas.height - tl.height, rulerTop: ruler.top - rows.getBoundingClientRect().top, seen, scrolls: rows.scrollHeight > rows.clientHeight + 0.5 }
})
const whole = (sel) => win.evaluate((sel) => {
  const el = document.querySelector(sel)
  if (!el) return null
  const r = el.getBoundingClientRect()
  let p = el.parentElement
  while (p && getComputedStyle(p).overflow === 'visible') p = p.parentElement
  const c = p ? p.getBoundingClientRect() : r
  return r.width > 0 && r.left >= c.left - 0.5 && r.right <= c.right + 0.5 && el.scrollWidth <= el.clientWidth + 0.5
}, sel)

// ---- 720 x 480, the smallest page: the timeline gives way ----
await win.setViewportSize({ width: 720, height: 480 })
await win.waitForTimeout(400)
let z = await sizes()
t.ok('720 x 480: the preview keeps at least half the height', z.preview >= z.canvas / 2 - 0.5, JSON.stringify(z))
t.ok('720 x 480: the timeline shows its header, ruler and two lanes', z.seen >= 2, JSON.stringify(z))
t.ok('720 x 480: the "Show them" of the folded parts is whole', await whole('.studio-fold-note .studio-link'))
await shot('small-720')
await win.locator('.studio-tl-rows').evaluate((e) => { e.scrollTop = e.scrollHeight })
await win.waitForTimeout(100)
z = await sizes()
t.ok('the lanes scroll, and the ruler stays at the top', z.scrolls && Math.abs(z.rulerTop) <= 1, JSON.stringify(z))
await shot('small-720-scrolled')
await win.setViewportSize({ width: 1280, height: 720 })
await win.waitForTimeout(400)
z = await sizes()
t.ok('1280 x 720: the timeline keeps its height', z.timeline >= 190, JSON.stringify(z))
t.ok('1280 x 720: "Show them" is whole', await whole('.studio-fold-note .studio-link'))

// ---- a long name: the panel's header wraps, the dock never scrolls sideways ----
await win.getByRole('tab', { name: 'Module', exact: true }).click()
const name = dock.getByRole('textbox', { name: 'Name', exact: true })
const long = 'Reveal the answer card and then hide the hint below it, slowly, on every slide'
await name.click()
await name.fill(long)
await name.press('Enter')
t.ok('the long name is saved', await savedUntil((d) => def(d).name === long))
const wraps = await win.evaluate(() => {
  const b = document.querySelector('.studio-panel .studio-who b')
  const panel = document.querySelector('.studio-panel')
  return { lines: Math.round(b.getBoundingClientRect().height / parseFloat(getComputedStyle(b).lineHeight || '16')), cut: b.scrollWidth > b.clientWidth + 0.5, sideways: panel.scrollWidth > panel.clientWidth + 0.5 }
})
t.ok('the header shows the whole name, on more than one line', !wraps.cut && wraps.lines >= 2, JSON.stringify(wraps))
t.ok('the dock does not scroll sideways', !wraps.sideways, JSON.stringify(wraps))
await name.click()
await name.fill('Supercalifragilisticexpialidociousandmoreandmoreandmoreandmoreandmoreandmore')
await name.press('Enter')
await savedUntil((d) => def(d).name.startsWith('Supercali'))
t.ok('one long word wraps too: the dock does not scroll sideways', await win.evaluate(() => {
  const panel = document.querySelector('.studio-panel')
  return panel.scrollWidth <= panel.clientWidth + 0.5
}))
t.ok('the bar over the preview and the line under it stay inside the preview, their other words whole', await win.evaluate(() => {
  const pv = document.querySelector('.studio-preview').getBoundingClientRect()
  const sb = document.querySelector('.studio-statebar').getBoundingClientRect()
  const foot = document.querySelector('.studio-foot')
  const fit = foot.lastElementChild
  const f = fit.getBoundingClientRect()
  return sb.left >= pv.left - 0.5 && sb.right <= pv.right + 0.5 && fit.scrollWidth <= fit.clientWidth + 0.5 && f.right <= foot.getBoundingClientRect().right + 0.5 && f.left >= foot.firstElementChild.getBoundingClientRect().right - 0.5
}))
await shot('long-name-1280')
await win.setViewportSize({ width: 720, height: 480 })
await win.waitForTimeout(400)
t.ok('720 x 480: the dock does not scroll sideways either', await win.evaluate(() => {
  const panel = document.querySelector('.studio-panel')
  return !panel || panel.scrollWidth <= panel.clientWidth + 0.5
}))
await shot('long-name-720')
// PR 4 (design): the timeline's first row cuts the long name with "…" and always shows the length.
t.ok('the timeline\'s first row: the name ends in "…", the length is whole', await win.evaluate(() => {
  const n = document.querySelector('.studio-tl-total-name')
  const len = document.querySelector('.studio-tl-total-len')
  const row = document.querySelector('.studio-tl-total').getBoundingClientRect()
  const l = len.getBoundingClientRect()
  return getComputedStyle(n).textOverflow === 'ellipsis' && n.scrollWidth > n.clientWidth && /^ · \d+\.\d\d s$/.test(len.textContent) && l.width > 0 && l.right <= row.right + 0.5
}))
// PR 4 (design): drawn under 20 %, the slot labels show only while the pointer is over the preview.
const fitNow = Number((await win.locator('.studio-foot').innerText()).match(/Fit (\d+)%/)[1])
const tagShown = () => win.locator('.studio-tag').first().evaluate((e) => getComputedStyle(e).opacity)
await win.mouse.move(5, 470)
await win.waitForTimeout(300)
t.ok(`drawn at ${fitNow} %, under 20 %: the slot labels are hidden`, fitNow < 20 && (await tagShown()) === '0')
const stage = await win.locator('.studio-stage').boundingBox()
await win.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2)
await win.waitForTimeout(300)
t.ok('with the pointer over the preview they show', (await tagShown()) === '1')
await win.setViewportSize({ width: 1280, height: 720 })
await win.waitForTimeout(400)
await win.mouse.move(5, 700)
await win.waitForTimeout(300)
t.ok('drawn larger, they show without the pointer', (await tagShown()) === '1')

t.equal('no errors in the window', s.errors, [])
await s.close()
t.finish()

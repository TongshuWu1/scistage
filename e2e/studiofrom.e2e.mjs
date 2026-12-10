// Spec A4c PR 3, behind the Studio switch: New module "From the selected animations" in the Edit drawer (its
// menu), which keeps the slide looking and playing the same, and the clip view: "Open in Studio" beside an own
// clip's lanes shows that clip in the Animation Studio as one effect on its object, with its keys, its panel and
// where it plays; nothing is written to the modules.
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
const t = checker('studio from')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const p = (text) => [{ type: 'p', runs: [{ text }] }]
const box = (id, name, x) => ({ id, name, type: 'shape', layout: { x, y: 300, w: 300, h: 200 }, props: { shape: 'rect', fill: '#336699', content: p(name), color: '#ffffff' } })
// An own clip: a hop in from below, played on slides 1 and 2.
const hop = { id: 'c-enter-hop', name: 'Hop in', kind: 'enter', ms: 600, ease: 'smooth', params: [], custom: true, tracks: [{ prop: 'y', keys: [{ t: 0, v: { $from: true, add: 80 } }, { t: 1, v: '$to' }] }, { prop: 'opacity', keys: [{ t: 0, v: 0 }, { t: 1, v: '$to' }] }] }
const deck = {
  schemaVersion: FORMAT,
  title: 'From',
  clips: [hop],
  slides: [
    {
      id: 's1',
      components: [box('a', 'Title', 100), box('b', 'Box', 500), box('c', 'Note', 900)],
      beats: [
        { id: 'k1', items: [{ id: 'i1', target: 'a', clip: 'fade-in', at: 0 }, { id: 'i2', target: 'b', clip: 'c-enter-hop', at: 100 }, { id: 'i3', target: 'c', clip: 'fade-in', at: 300, ms: 400 }] },
        { id: 'k2', items: [{ id: 'i4', target: 'c', clip: 'pulse', at: 0 }] }
      ]
    },
    { id: 's2', components: [box('d', 'Other', 100)], beats: [{ id: 'k3', items: [{ id: 'i5', target: 'd', clip: 'c-enter-hop', at: 0 }] }] }
  ]
}
const dir = join(library, 'From')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'From.scistage')
writeFileSync(file, JSON.stringify(deck))
const saved = () => JSON.parse(readFileSync(file, 'utf8'))
const savedUntil = (fn) => until(async () => fn(saved()), 4000)
const plays = (i) => JSON.stringify([i.target, i.clip, i.at, i.ms ?? null, i.ease ?? null, i.params ?? null, i.set ?? null])
const allPlays = (d) => d.slides.flatMap((s) => s.beats.map((b, n) => b.items.map((i) => `${s.id} ${n} ${plays(i)}`))).flat().sort()

const s = await launchApp({ SCISTAGE_STUDIO_IN_EDITOR: '1' }, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')
await win.setViewportSize({ width: 1600, height: 900 })
await win.waitForTimeout(400)
const shots = join(outputDir, 'studio-a4c-from')
mkdirSync(shots, { recursive: true })
const shot = (name) => win.screenshot({ path: join(shots, `${name}.png`) })
const statusText = () => win.locator('footer.status > :nth-child(2)').innerText()
const block = (id) => win.locator(`.tl-block[data-item="${id}"]`)

await win.locator('.step-chip[data-click="1"]').click()
await win.locator('.step-timeline').click()
await win.waitForTimeout(200)

// ---- Make a module from these: two of three, not next to each other ----
const before = saved()
await block('i1').click()
await block('i3').click({ modifiers: ['Shift'] })
await block('i3').click({ button: 'right' })
const item = win.getByRole('menuitem', { name: 'Make a module from these' })
t.ok('the menu of the picked animations offers to make a module', await item.isEnabled())
await item.click()
t.ok('a module of the presentation is made, with a use in their place', await savedUntil((d) => d.moduleDefs?.length === 1 && d.slides[0].uses?.length === 1))
const after = saved()
const def = after.moduleDefs[0]
t.equal('one slot per object, named after it', def.slots.map((x) => x.label), ['Title', 'Note'])
t.equal('one effect per animation, with its timing', def.parts.map((x) => [x.slot, x.clip, x.at, x.ms ?? null]), [['slot-1', 'fade-in', 0, null], ['slot-2', 'fade-in', 300, 400]])
t.equal('every animation plays as before', allPlays(after), allPlays(before))
t.equal('the one not picked keeps its place after them', after.slides[0].beats[0].items.map((i) => [i.target, i.use ? 'use' : 'hand']), [['a', 'use'], ['c', 'use'], ['b', 'hand']])
t.match('the status line says so', await statusText(), /^Made the module New module from 2 animations\.$/)
t.ok('the Animate tab shows the use, with Edit in Studio', await until(() => win.locator('.use-section', { hasText: 'New module' }).getByRole('button', { name: 'Edit in Studio' }).isVisible()))
await shot('made-module-1600')
await win.keyboard.press('Control+z')
await win.waitForTimeout(800)
t.ok('one undo gives the deck back as it was', await savedUntil((d) => JSON.stringify(d.slides.map((x) => x.beats)) === JSON.stringify(before.slides.map((x) => x.beats)) && d.slides.every((x) => (x.uses ?? []).length === 0) && (d.moduleDefs ?? []).length === 0))
await win.locator('.step-chip[data-click="1"]').click()
await win.waitForTimeout(200)

// ---- the clip view ----
await block('i2').dblclick()
const open = win.getByRole('button', { name: 'Open in Studio' })
t.ok('an own clip\'s lanes offer Open in Studio', await until(() => open.isVisible()))
await open.click()
const bar = win.locator('.studio-modulebar')
t.ok('the Studio opens on the clip', await until(async () => /Clip: Hop in/.test(await bar.innerText())))
t.match('the bar says where it plays', (await bar.innerText()).replace(/\s+/g, ' '), /Used 2 times · on slides 1, 2 · changes apply to all/)
t.ok('the preview shows the animation\'s object on its slide', await until(async () => /Slide 1 · Hop in on “Box”/.test(await win.locator('.studio-canvas').innerText())))
t.ok('its keys are open', (await win.locator('.studio-keyrow').count()) === 2)
t.match('the line over them says how far a change goes', await win.locator('[data-testid="clip-reach"]').innerText(), /Hop in plays 2 times, on slides 1 and 2\. Changes apply to all\.\s*Make a copy for this animation/)
t.match('the panel shows the clip', (await win.locator('.studio-panel').innerText()).replace(/\s+/g, ' '), /Hop in Clip · Used 2 times.*Kind Comes in.*Knobs/)
t.equal('no module of the list is marked: a clip is shown, not a module', await win.locator('.studio-module.on').count(), 0)
t.match('the timeline header says it shows the clip\'s keys', await win.locator('.studio-tl-head').innerText(), /On its click · its keys/)
t.match('the clip panel calls its values knobs', (await win.locator('.studio-panel').innerText()).replace(/\s+/g, ' '), /Knobs No knobs yet\. Select a key and choose Make it a knob\. Each animation that plays this clip can then set it\./)
{
  const ends = await win.evaluate(() => [...document.querySelectorAll('.studio-clip-panel .prop-row .prop-controls')].map((x) => Math.round(x.getBoundingClientRect().right - parseFloat(getComputedStyle(x).paddingRight))))
  const panel = await win.evaluate(() => Math.round(document.querySelector('.studio-clip-panel').getBoundingClientRect().right))
  t.ok('its fields leave the Effect panel\'s room for a … menu on the right', ends.length > 0 && ends.every((e) => panel - e >= 30))
}
// PR 5 (design): at 900 wide the clip bar shortens its chip; Play and Back stay whole; the reach row grows to its words.
await win.setViewportSize({ width: 900, height: 600 })
await win.waitForTimeout(500)
{
  const fits = await win.evaluate(() => {
    const bar = document.querySelector('.studio-modulebar')
    const whole = (el) => { const r = el.getBoundingClientRect(), b = bar.getBoundingClientRect(); return r.width > 0 && r.left >= b.left - 0.5 && r.right <= b.right + 0.5 && el.scrollWidth <= el.clientWidth + 0.5 }
    const byText = (t) => [...bar.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith(t))
    return { bar: bar.scrollWidth <= bar.clientWidth + 1, play: whole(byText('Play')), back: whole(byText('Back to slide')), chip: bar.querySelector('.studio-used').innerText.trim() }
  })
  t.equal('900 wide: the bar fits, Play and Back whole, the chip reads "Used 2×"', fits, { bar: true, play: true, back: true, chip: 'Used 2×' })
  const row = await win.evaluate(() => {
    const r = document.querySelector('[data-testid="clip-reach"]')
    const n = r.querySelector('.studio-reach-note')
    return { h: r.getBoundingClientRect().height, inside: n.getBoundingClientRect().bottom <= r.getBoundingClientRect().bottom + 0.5 && n.getBoundingClientRect().top >= r.getBoundingClientRect().top - 0.5 }
  })
  t.ok('the reach row grows to hold its two lines', row.h > 34 && row.inside, JSON.stringify(row))
  await shot('clip-view-900')
}
await win.setViewportSize({ width: 1600, height: 900 })
await win.waitForTimeout(400)
await shot('clip-view-1600')
await win.setViewportSize({ width: 1280, height: 720 })
await win.waitForTimeout(400)
await shot('clip-view-1280')
await win.setViewportSize({ width: 1600, height: 900 })
await win.waitForTimeout(400)
const len = win.locator('.studio-panel').getByRole('textbox', { name: 'Length', exact: true })
await len.click()
await len.fill('0.8')
await len.press('Enter')
t.ok('its length changes the clip, for every animation that plays it', await savedUntil((d) => d.clips[0].ms === 800))
t.match('and the status line says where', await statusText(), /^Changed Hop in\. It plays 2 times, on slides 1 and 2\.$/)
const lane = win.locator('.studio-keyrow').first()
const span = await lane.locator('.tl-keyspan').boundingBox()
const row = await lane.boundingBox()
await lane.dblclick({ position: { x: span.x - row.x + span.width / 2, y: 15 } })
t.ok('a key added in the clip view changes the clip', await savedUntil((d) => d.clips[0].tracks[0].keys.length === 3))
t.match('the status line names where else it plays', await statusText(), /^Changed Hop in\. It plays 2 times, on slides 1 and 2\.$/)
t.equal('nothing is written to the modules', (saved().moduleDefs ?? []).length, 0)
await win.locator('[data-testid="clip-reach"]').getByRole('button', { name: 'Make a copy for this animation' }).click()
t.ok('Make a copy for this animation: only it plays the copy', await savedUntil((d) => d.clips.length === 2 && d.slides[0].beats[0].items.find((i) => i.id === 'i2').clip !== 'c-enter-hop' && d.slides[1].beats[0].items[0].clip === 'c-enter-hop'))
t.ok('the view follows the copy', await until(async () => /Clip: Hop in copy\s+Used once · on slide 1/.test(await bar.innerText())), await bar.innerText())
await win.locator('.studio-module', { hasText: 'Reveal' }).first().click()
t.ok('a module from the list leaves the clip view', await until(async () => /Reveal/.test(await bar.locator('.studio-picker').innerText())))
await win.getByRole('button', { name: /^Back to slide/ }).click()
t.ok('Back to slide 1', await until(() => win.locator('.thumb').first().isVisible()))

t.equal('no errors in the window', s.errors, [])
await s.close()
t.finish()

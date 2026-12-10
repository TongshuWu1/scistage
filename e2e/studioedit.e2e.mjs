// Spec A4c part 2, behind the Studio switch: editing a module of one's own in the Animation Studio. The Effect panel
// (Starts after, Length, Kind, Make it a knob, Fix it for all slides), bars that drag and keys that move and delete
// them, "+ Effect", the Module panel (name, description that grows, slots with the question before removing one,
// Click again, knobs and "not used"), the status lines that name what changed, Undo naming a slide out of sight,
// and the module bar that folds into More at 900 x 600 and at 720 x 480.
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
const t = checker('studio edit')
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
const deck = { schemaVersion: FORMAT, title: 'Edit', moduleDefs: [module], slides: [slideWith(1, 'wipe', true), slideWith(2, 'wipe', true), slideWith(3, 'fade', false)] }
const dir = join(library, 'Edit')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Edit.scistage')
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
const shots = join(outputDir, 'studio-a4c-edit')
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

// A change of slide 1 made in Edit, before the Studio: Undo in the Studio names its slide (design note 7).
await win.locator('main.canvas .comp[data-id="other1"]').click()
await win.keyboard.press('ArrowRight')
t.ok('a nudge on slide 1, in Edit', await savedUntil((d) => d.slides[0].components.find((c) => c.id === 'other1').layout.x === 910))

// ---- open from a use ----
await win.locator('main.canvas .comp[data-id="card1"]').click()
await win.getByRole('tab', { name: 'Animation', exact: true }).click().catch(() => undefined)
await win.locator('.use-section', { hasText: 'Card reveal' }).getByRole('button', { name: 'Edit in Studio' }).click()
t.ok('Edit in Studio opens the Studio on Card reveal', await until(() => bar.isVisible()) && /Card reveal/.test(await bar.locator('.studio-picker').innerText()))
t.match('its chip says it is used 3 times', (await bar.locator('.studio-used').innerText()).replace(/\s+/g, ' '), /Used 3× · changes apply to all/)
await win.keyboard.press('Control+z')
t.ok('Undo in the Studio steps the one history: the nudge goes', await savedUntil((d) => d.slides[0].components.find((c) => c.id === 'other1').layout.x === 900))
t.match('and the status line names its slide, which the Studio does not show', await statusText(), /^Undid: .+, on slide 1$/)
await win.keyboard.press('Control+y')
await savedUntil((d) => d.slides[0].components.find((c) => c.id === 'other1').layout.x === 910)

// ---- the Effect panel: Starts after ----
await barOf('Wipe in').click()
t.ok('a bar picked: the Effect panel, editable', await until(async () => (await field('Starts after').isEnabled())))
t.equal('no "read only" reason on a module of one\'s own', await dock.locator('.studio-reason').count(), 0)
await setField('Starts after', 0.3)
t.ok('Starts after 0.3 s: the module changes', await savedUntil((d) => def(d).parts[0].at === 300))
const d1 = saved()
t.ok('the Wipe slides (1 and 2) play it 0.3 s later', items(d1, 1)[0].at === 300 && items(d1, 2)[0].at === 300)
t.equal('the Fade slide (3) is the same', items(d1, 3)[0].at, 0)
t.match('the status line names what changed', await statusText(), /^Changed 2 of 3 uses: slides 1 and 2\.$/)
await win.keyboard.press('Control+z')
t.ok('one undo restores the module and every slide', await savedUntil((d) => def(d).parts[0].at === 0 && items(d, 1)[0].at === 0 && items(d, 2)[0].at === 0))
t.match('Undo says what it undid, without a slide (the Studio shows it)', await statusText(), /^Undid: Move Wipe in$/)

// ---- bars drag ----
const rows = win.locator('.studio-tl-rows')
const wipe = barOf('Wipe in')
let b = await wipe.boundingBox()
await win.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
await win.mouse.down()
for (let i = 1; i <= 6; i++) await win.mouse.move(b.x + b.width / 2 + i * 15, b.y + b.height / 2)
await win.mouse.up()
t.ok('dragging the body moves its start', await savedUntil((d) => def(d).parts[0].at > 0))
const movedTo = def().parts[0].at
await win.keyboard.press('Control+z')
t.ok(`one undo takes the whole drag back (it was at ${movedTo} ms)`, await savedUntil((d) => def(d).parts[0].at === 0))
b = await wipe.boundingBox()
await win.mouse.move(b.x + b.width - 3, b.y + b.height / 2)
await win.mouse.down()
for (let i = 1; i <= 6; i++) await win.mouse.move(b.x + b.width - 3 + i * 10, b.y + b.height / 2)
await win.mouse.up()
t.ok('dragging its end makes it longer', await savedUntil((d) => def(d).parts[0].ms > 400 && def(d).parts[0].at === 0))
await win.keyboard.press('Control+z')
await savedUntil((d) => def(d).parts[0].ms === 400)

// ---- keys: Alt+arrows move the bar, the ring shows for the keyboard only ----
await wipe.click()
t.equal('a click on a bar: no keyboard ring', await rows.evaluate((e) => e.classList.contains('kb')), false)
await win.keyboard.press('Alt+ArrowRight')
t.ok('Alt+Right: 10 ms later', await savedUntil((d) => def(d).parts[0].at === 10))
await win.keyboard.press('Alt+Shift+ArrowRight')
t.ok('Alt+Shift+Right: 100 ms more', await savedUntil((d) => def(d).parts[0].at === 110))
t.equal('keys in the timeline: the ring shows', await rows.evaluate((e) => e.classList.contains('kb')), true)
const ring = await win.locator('.studio-bar.sel').evaluate((e) => getComputedStyle(e).outlineStyle)
t.equal('on the bar', ring, 'solid')
await win.keyboard.press('Alt+Shift+ArrowLeft')
await win.keyboard.press('Alt+ArrowLeft')
t.ok('and back to 0', await savedUntil((d) => def(d).parts[0].at === 0))

// ---- Make it a knob, Fix it for all slides, a knob nothing reads ----
await dock.getByRole('button', { name: 'Length options' }).click()
await win.getByRole('menuitem', { name: 'Make it a knob' }).click()
t.ok('Make it a knob: a Duration knob that starts as 0.4 s, read by the part', await savedUntil((d) => { const m = def(d); const k = m.knobs.find((x) => x.name === 'duration'); return k?.default === 400 && m.parts[0].ms?.$knob === 'duration' }))
t.ok('Length is now a pill with the knob\'s name', /Duration/.test(await dock.locator('[data-row="Length"]').innerText()))
t.equal('a bar whose length is a knob has no end handle', await wipe.locator('.studio-bar-end').count(), 0)
b = await wipe.boundingBox()
await win.mouse.click(b.x + b.width - 3, b.y + b.height / 2)
t.match('pressing its end says why it does not drag', await statusText(), /^Length comes from the Duration knob\. Pick a fixed length in Properties to drag it\.$/)
await dock.getByRole('button', { name: 'Length options' }).click()
await win.getByRole('menuitem', { name: 'Fix it for all slides' }).click()
t.ok('Fix it for all slides: a number again', await savedUntil((d) => def(d).parts[0].ms === 400))
t.match('the status line says the knob is no longer used', await statusText(), /Duration is no longer used\. It is hidden on slides\./)
await win.getByRole('tab', { name: 'Module', exact: true }).click()
const knobs = dock.locator('ul[aria-label="Knobs"]')
t.match('the Knobs list marks it "not used"', await knobs.locator('li', { hasText: 'Duration' }).innerText(), /not used/)
await knobs.getByRole('button', { name: 'Remove knob Duration' }).click()
t.ok('Remove takes it out of the module', await savedUntil((d) => !def(d).knobs.some((k) => k.name === 'duration')))

// ---- + Effect, Delete ----
await wipe.click()
await win.locator('.studio-tl-add').click()
await win.getByRole('menuitem', { name: 'Attention' }).hover()
await win.getByRole('menuitem', { name: 'Pulse', exact: true }).click()
t.ok('+ Effect: Pulse on the selected effect\'s slot (Shows)', await savedUntil((d) => def(d).parts.length === 4 && def(d).parts[3].clip === 'pulse' && def(d).parts[3].slot === 'shows'))
t.ok('it plays on every slide that uses the module', await savedUntil((d) => [1, 2, 3].every((n) => items(d, n).some((i) => i.clip === 'pulse'))))
t.ok('and it is selected', await until(async () => (await win.locator('.studio-bar.sel').innerText()).includes('Pulse')))
await rows.focus()
await win.keyboard.press('Delete')
t.ok('Delete removes the selected effect', await savedUntil((d) => def(d).parts.length === 3 && ![1, 2, 3].some((n) => items(d, n).some((i) => i.clip === 'pulse'))))
t.match('and says how to bring it back', await statusText(), /^Deleted Pulse\. Ctrl\+Z brings it back\.$/)

// ---- Kind keeps Starts after and Plays when ----
await wipe.click()
await setField('Starts after', 0.2)
await savedUntil((d) => def(d).parts[0].at === 200)
await dock.getByRole('combobox', { name: 'Kind' }).selectOption('fly-in')
t.ok('another Kind keeps its start and when it plays', await savedUntil((d) => { const q = def(d).parts[0]; return q.clip === 'fly-in' && q.at === 200 && q.when?.is === 'wipe' && q.params?.direction?.$knob === 'direction' }))
await win.keyboard.press('Control+z')
await win.keyboard.press('Control+z')
await savedUntil((d) => def(d).parts[0].clip === 'wipe-in' && def(d).parts[0].at === 0)
await shot('effect-editing-1600')

// ---- Curves: a click sets the selected effect's curve ----
await wipe.click()
await win.getByRole('tab', { name: 'Curves' }).click()
await win.locator('.studio-curve', { hasText: 'Slow down' }).click()
t.ok('a curve clicked with an effect selected becomes its curve', await savedUntil((d) => def(d).parts[0].ease === 'slowDown'))
t.equal('and shows as picked', await win.locator('.studio-curve', { hasText: 'Slow down' }).getAttribute('aria-pressed'), 'true')
await win.keyboard.press('Control+z')
await savedUntil((d) => def(d).parts[0].ease === undefined)
await win.getByRole('tab', { name: 'Modules' }).click()

// ---- the Module panel ----
await win.keyboard.press('Escape')
await win.getByRole('tab', { name: 'Module', exact: true }).click()
const name = dock.getByRole('textbox', { name: 'Name', exact: true })
await name.fill('Card flip')
t.ok('Name: the module is renamed', await savedUntil((d) => def(d).name === 'Card flip'))
t.match('the module bar follows', await bar.locator('.studio-picker').innerText(), /Card flip/)
const desc = dock.getByRole('textbox', { name: 'Description' })
const h0 = (await desc.boundingBox()).height
await desc.fill('Shows the answer when the card is clicked, and hides the hint. It is used for quiz cards in the second half of the talk, where each card asks one question and opens on a click.')
await win.waitForTimeout(200)
const grown = await desc.evaluate((e) => ({ h: e.getBoundingClientRect().height, scroll: e.scrollHeight > e.clientHeight + 1 }))
t.ok(`the description grows with its text (${h0} -> ${grown.h} px), no inner scrolling`, grown.h > h0 && !grown.scroll)
t.ok('and is saved', await savedUntil((d) => def(d).description.startsWith('Shows the answer when the card is clicked, and hides')))

// Click again: replay, on every slide's trigger.
await dock.getByRole('combobox', { name: 'Click again' }).selectOption('replay')
t.ok('Click again = replay: the module and the trigger of every use', await savedUntil((d) => def(d).start.mode === 'replay' && d.slides.every((x) => x.triggers[0].mode === 'replay')))

// Slots: add one, remove Hides with the question.
await dock.getByRole('button', { name: 'Add slot' }).click()
t.ok('Add slot: Slot 4, optional', await savedUntil((d) => def(d).slots.length === 4 && def(d).slots[3].label === 'Slot 4' && def(d).slots[3].optional))
await dock.getByRole('button', { name: 'Remove slot Slot 4' }).click()
t.ok('a slot no slide fills goes without a question', await savedUntil((d) => def(d).slots.length === 3))
await dock.getByRole('button', { name: 'Remove slot Hides' }).click()
const ask = dock.getByRole('alertdialog', { name: 'Remove slot?' })
t.ok('removing Hides asks first', await until(() => ask.isVisible()))
t.equal('naming the uses, its effects and the slides', await ask.locator('p').innerText(), '2 uses put objects in Hides, and Hides has 1 effect. Removing it takes both out, on slides 1, 2.')
await shot('remove-slot-ask-1600')
await ask.getByRole('button', { name: 'Cancel' }).click()
t.ok('Cancel keeps it', (await ask.count()) === 0 && def().slots.length === 3)
await dock.getByRole('button', { name: 'Remove slot Hides' }).click()
await ask.getByRole('button', { name: 'Remove' }).click()
t.ok('Remove takes the slot and its effect out of the module', await savedUntil((d) => def(d).slots.length === 2 && !def(d).parts.some((q) => q.slot === 'hides')))
t.ok('and its objects out of each use', await savedUntil((d) => d.slides.every((x) => !('hides' in x.uses[0].slots) && !items(d, Number(x.id.slice(1))).some((i) => i.target.startsWith('hint')))))
await win.keyboard.press('Control+z')
t.ok('one undo brings slot, effect and objects back', await savedUntil((d) => def(d).slots.length === 3 && d.slides[0].uses[0].slots.hides?.[0] === 'hint1' && items(d, 1).some((i) => i.target === 'hint1')))

// The status line of one module goes when another is shown (design note 6).
await win.locator('.studio-module', { hasText: 'Reveal' }).click()
t.equal('another module shown: the one-off line is gone', await statusText(), '')
await win.locator('.studio-module', { hasText: 'Card flip' }).click()
await shot('module-editing-1600')
// The same at 1280 x 720 (pictures for design, against mockup v4 frame C).
await win.setViewportSize({ width: 1280, height: 720 })
await win.waitForTimeout(400)
await shot('module-editing-1280')
// The slot frames follow the stage when the window changes size (found at 1280 after 1600).
const off = await win.evaluate(() => {
  const f = document.querySelector('.studio-frame').getBoundingClientRect()
  const o = document.querySelector('.studio-stage .stage > .comp[data-id="card1"]').getBoundingClientRect()
  return Math.max(Math.abs(f.left - o.left), Math.abs(f.top - o.top), Math.abs(f.width - o.width))
})
t.ok(`after a resize the Clicked object's frame sits on its object (off by ${off.toFixed(1)} px)`, off < 3)
await barOf('Wipe in').click()
await win.waitForTimeout(200)
await shot('effect-editing-1280')
await win.keyboard.press('Escape')
await win.setViewportSize({ width: 1600, height: 900 })
await win.waitForTimeout(400)

// ---- the ruler's last label is never cut (design note 2) ----
const cut = await win.evaluate(() => {
  const area = document.querySelector('.studio-tl-rows').getBoundingClientRect()
  return [...document.querySelectorAll('.studio-tick')].filter((e) => e.getBoundingClientRect().right > area.right - 1).map((e) => e.textContent)
})
t.equal('no ruler label passes the right edge', cut, [])

// ---- the module bar folds (design note 9) ----
const fits = () => win.evaluate(() => {
  const head = document.querySelector('.studio-modulebar').getBoundingClientRect()
  const whole = (name) => {
    const el = [...document.querySelectorAll('.studio-modulebar button')].find((x) => x.textContent.trim().startsWith(name))
    if (!el) return false
    const r = el.getBoundingClientRect()
    return r.right <= head.right + 0.5 && el.scrollWidth <= el.clientWidth + 0.5
  }
  return { back: whole('Back to slide'), play: whole('Play') || whole('Pause'), more: !!document.querySelector('.studio-modulebar [aria-label="More playing controls"]') }
})
await win.setViewportSize({ width: 900, height: 600 })
await win.waitForTimeout(400)
let f = await fits()
t.ok('900 x 600: Back to slide 1 and Play show whole, the rest is in More', f.back && f.play && f.more, JSON.stringify(f))
await shot('modulebar-900')
await win.getByRole('button', { name: 'More playing controls' }).click()
const moreItems = await win.locator('.context-menu [role=menuitem]').allInnerTexts()
t.ok('More holds what was folded', moreItems.length > 0, JSON.stringify(moreItems))
await win.keyboard.press('Escape')
await win.setViewportSize({ width: 720, height: 480 })
await win.waitForTimeout(400)
f = await fits()
await shot('modulebar-720')
t.ok('720 x 480 (the smallest page): still whole', f.back && f.play && f.more, JSON.stringify(f))
await win.setViewportSize({ width: 1600, height: 900 })
await win.waitForTimeout(400)
t.equal('wide again: nothing in More', await win.locator('.studio-modulebar [aria-label="More playing controls"]').count(), 0)

t.equal('no errors in the window', s.errors, [])
await s.close()
t.finish()

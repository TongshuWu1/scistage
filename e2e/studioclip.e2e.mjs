// Spec A4c PR 3, behind the Studio switch: inside a clip in the Animation Studio. The keys of the clip an effect
// plays open under its bar (Keys, Enter or a double-click); a built-in clip says so and offers Make my own, which
// gives that effect its own copy; a clip that plays elsewhere says how far a change reaches and offers a copy for
// this effect; a key made into a knob becomes a knob of the module, in one undo step. Also the plain-word
// refusals of the Module panel's names (items 4 and 5).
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
const t = checker('studio clip')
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
const shots = join(outputDir, 'studio-a4c-clip')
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

const clips = (d = saved()) => d.clips ?? []
const reach = () => win.locator('[data-testid="clip-reach"]').innerText()
const keysButton = win.locator('.studio-tl-keys')
const keyRows = win.locator('.studio-keyrow')

await win.locator('main.canvas .comp[data-id="card1"]').click()
await win.getByRole('tab', { name: 'Animation', exact: true }).click().catch(() => undefined)
await win.locator('.use-section', { hasText: 'Card reveal' }).getByRole('button', { name: 'Edit in Studio' }).click()
t.ok('the Studio opens on Card reveal', await until(() => bar.isVisible()))
t.ok('Keys waits for a picked effect', await keysButton.isDisabled())

// ---- a built-in clip: shown, not changed ----
await barOf('Wipe in').click()
await keysButton.click()
t.ok('Keys opens the lanes of its clip under the bar', await until(async () => (await keyRows.count()) > 0))
t.equal('Keys is pressed', await keysButton.getAttribute('aria-pressed'), 'true')
t.match('the line over the lanes says the clip is built in', await reach(), /Wipe in is built in: its keys can't change here\.\s*Make my own/)
const before = JSON.stringify(saved())
await keyRows.first().locator('.tl-key').first().click()
await win.keyboard.press('Delete')
await win.waitForTimeout(300)
t.equal('its keys change nothing', JSON.stringify(saved()), before)
await win.keyboard.press('Enter')
t.ok('Enter on a key leaves the lanes open', (await keyRows.count()) > 0)
await win.locator('.studio-tl-rows').focus()
await win.keyboard.press('Enter')
t.ok('Enter on the timeline closes the lanes', await until(async () => (await keyRows.count()) === 0))
await win.keyboard.press('Enter')
t.ok('and opens them again', await until(async () => (await keyRows.count()) > 0))

// ---- Make my own: this effect gets a copy, every use plays it ----
// With a key selected, the same key (same lane, same moment) stays selected in the copy, Key shown, its fields on (F-128b).
await keyRows.first().locator('.tl-key').first().click()
const pickedKey = await keyRows.first().locator('.tl-key').first().evaluate((k) => `.tl-key[data-prop="${k.dataset.prop}"][data-t="${k.dataset.t}"]`)
const selectedKey = () => win.locator(`.studio-keyrow:not(.dim) ${pickedKey}`).getAttribute('aria-pressed').catch(() => null)
const keyFields = () => win.locator('.studio-key-panel').locator('select:not([disabled]), input:not([disabled])').count()
const keyTab = win.getByRole('tab', { name: 'Key', exact: true })
t.equal('a key of the built-in clip selected: Key shown, its fields off', [await selectedKey(), await keyTab.getAttribute('aria-selected'), await keyFields()], ['true', 'true', 0])
await win.locator('[data-testid="clip-reach"]').getByRole('button', { name: 'Make my own' }).click()
t.ok('Make my own points the effect at a copy of Wipe in', await savedUntil((d) => /^c-enter-/.test(def(d).parts[0].clip) && clips(d).length === 1 && clips(d)[0].from === 'wipe-in'))
const own = def().parts[0].clip
t.ok('the slides that use the module play the copy', items(saved(), 1)[0].clip === own && items(saved(), 2)[0].clip === own)
t.equal('the other effects keep their clips', def().parts.slice(1).map((p) => p.clip).join(','), 'fade-in,fade-out')
t.match('the status line says so', await statusText(), /^Wipe in now plays its own copy, Wipe in \(mine\)\. Its keys change only here\.$/)
t.match('the line over the lanes: it plays only here', await reach(), /plays only here\./)
t.ok('the same key is still selected in the copy, Key shown, its fields on', await until(async () => (await selectedKey()) === 'true' && (await keyTab.getAttribute('aria-selected')) === 'true' && (await keyFields()) > 0))
await win.keyboard.press('Control+z')
t.ok('one undo takes the copy away again', await savedUntil((d) => def(d).parts[0].clip === 'wipe-in' && clips(d).length === 0 && items(d, 1)[0].clip === 'wipe-in'))
t.ok('after the undo the key is selected in the built-in again, its fields off', await until(async () => (await selectedKey()) === 'true' && (await keyTab.getAttribute('aria-selected')) === 'true' && (await keyFields()) === 0))
await win.keyboard.press('Control+y')
await savedUntil((d) => def(d).parts[0].clip === own)
t.ok('Redo: the copy again, the key selected, its fields on', await until(async () => (await selectedKey()) === 'true' && (await keyFields()) > 0))
await win.keyboard.press('Escape')

// ---- a key: added, then made a knob of the module ----
await barOf('Fade out').click()
t.ok('the lanes follow the picked effect', await until(async () => (await reach()).includes('Fade out is built in')))
await until(async () => (await reach()).includes('Fade out is built in'))
await win.locator('[data-testid="clip-reach"]').getByRole('button', { name: 'Make my own' }).click()
t.ok('Fade out gets its own copy too', await savedUntil((d) => /^c-exit-/.test(def(d).parts[2].clip)))
const fadeOwn = def().parts[2].clip
const lane = keyRows.first().locator('.tl-keyspan')
const box = await lane.boundingBox()
await keyRows.first().dblclick({ position: { x: box.x - (await keyRows.first().boundingBox()).x + box.width / 2, y: 15 } })
t.ok('a double-click on a lane adds a key halfway', await savedUntil((d) => clips(d).find((c) => c.id === fadeOwn).tracks[0].keys.length === 3))
const panel = win.locator('aside[aria-label="Selected key"]')
t.ok('the new key is picked and its panel shows', await until(() => panel.isVisible()))
await shot('keys-1600')
await win.setViewportSize({ width: 1280, height: 720 })
await win.waitForTimeout(400)
await shot('keys-1280')
await win.setViewportSize({ width: 1600, height: 900 })
await panel.getByRole('button', { name: 'Make it a knob' }).click()
t.ok('Make it a knob: the clip gets a knob the key follows', await savedUntil((d) => {
  const c = clips(d).find((x) => x.id === fadeOwn)
  return c.params.length === 1 && JSON.stringify(c.tracks[0].keys[1].v) === JSON.stringify({ $param: c.params[0].name })
}))
const param = clips().find((x) => x.id === fadeOwn).params[0]
const knob = def().knobs.find((k) => k.label === param.label)
t.ok('and the module a knob of the same name, that the effect passes on', knob !== undefined && JSON.stringify(def().parts[2].params?.[param.name]) === JSON.stringify({ $knob: knob.name }))
t.equal('the knob starts at the key\'s value', knob?.default, param.default)
await win.keyboard.press('Control+z')
t.ok('one undo takes both knobs away', await savedUntil((d) => clips(d).find((x) => x.id === fadeOwn).params.length === 0 && def(d).knobs.length === 2 && def(d).parts[2].params === undefined))
await win.keyboard.press('Control+y')
await savedUntil((d) => def(d).knobs.length === 3)

// ---- a clip that plays elsewhere: the reach, and a copy for this effect ----
// With nothing picked, + Effect puts it on the first slot (the card that is clicked), which nothing animates yet.
// A key is selected: the first Esc lets go of the key, the second of the effect (A4c PR 7).
await win.keyboard.press('Escape')
await win.waitForTimeout(100)
await win.keyboard.press('Escape')
await win.locator('.studio-tl-add', { hasText: 'Effect' }).click()
await win.getByRole('menuitem', { name: 'Goes out' }).hover()
await win.getByRole('menuitem', { name: clips().find((c) => c.id === fadeOwn).name, exact: true }).click()
t.ok('+ Effect adds the own Fade out to the module again, on the card', await savedUntil((d) => def(d).parts.length === 4 && def(d).parts[3].clip === fadeOwn && def(d).parts[3].slot === 'clicked'))
t.match('its line says how far a change reaches', await reach(), /also plays in 1 other effect of this module\. Changes apply to all\.\s*Make a copy for this effect/)
await keyRows.first().locator('.tl-key').nth(1).click()
await win.keyboard.press('ArrowRight')
t.ok('a key moved: the clip changes', await savedUntil((d) => clips(d).find((x) => x.id === fadeOwn).tracks[0].keys[1].t === 0.51))
t.match('and the status line names where else it plays', await statusText(), /^Changed .+\. It also plays in 1 other effect of this module\.$/)
await win.locator('[data-testid="clip-reach"]').getByRole('button', { name: 'Make a copy for this effect' }).click()
t.ok('Make a copy for this effect: only this effect plays the new copy', await savedUntil((d) => def(d).parts[3].clip !== fadeOwn && def(d).parts[2].clip === fadeOwn && clips(d).length === 3))
t.match('which plays only here', await reach(), /plays only here\./)

// ---- names in plain words (items 4 and 5) ----
// Esc lets go of the selected key, then of the effect (A4c PR 7).
await win.keyboard.press('Escape')
await win.waitForTimeout(100)
await win.keyboard.press('Escape')
const nameField = field('Name')
await nameField.click()
await nameField.fill('')
t.equal('an empty name says what it needs', await dock.locator('.studio-field-note').innerText(), 'A module needs a name.')
t.equal('and is not saved', def().name, 'Card reveal')
await win.locator('.studio-tl-rows').click({ position: { x: 5, y: 5 } })
t.equal('left, the field shows the name again', await nameField.inputValue(), 'Card reveal')
await nameField.click()
await nameField.fill('x'.repeat(78))
await win.keyboard.type('yyyy')
t.equal('the field stops at 80 characters', (await nameField.inputValue()).length, 80)
t.equal('and says so', await dock.locator('.studio-field-note').innerText(), 'A name can have 80 characters.')
t.ok('the 80-character name is saved', await savedUntil((d) => def(d).name.length === 80))

// ---- the values a change sets: "its own opacity" with its percent (design answer 7) ----
await win.getByRole('button', { name: /^Focus Attention/ }).click()
await bar.getByRole('button', { name: 'Make a copy', exact: true }).click()
t.ok('a copy of Focus', await savedUntil((d) => d.moduleDefs.some((m) => m.from === 'focus')))
const focusId = () => saved().moduleDefs.find((m) => m.from === 'focus').id
const focus = () => saved().moduleDefs.find((m) => m.from === 'focus')
await win.locator('.studio-bar').nth(1).click()
const opacityRow = dock.locator('.prop-row', { hasText: 'Opacity' })
t.match('the dimming effect shows its Opacity: its own opacity × the knob', (await opacityRow.innerText()).replace(/\s+/g, ' '), /Opacity its own × Dim others to/)
await dock.getByRole('button', { name: 'Opacity options' }).click()
await win.getByRole('menuitem', { name: 'Fix it for all slides' }).click()
t.ok('Fix it for all slides: a percent of its own opacity', await savedUntil((d) => JSON.stringify(d.moduleDefs.find((m) => m.id === focusId()).parts[1].set) === JSON.stringify({ 'props.opacity': { $stored: true, percent: 35 } })))
t.match('the row reads the percent "of its own"', (await opacityRow.innerText()).replace(/\s+/g, ' '), /% of its own/)
const pct = dock.getByRole('textbox', { name: /^Opacity of / })
await pct.click()
await pct.fill('20')
await pct.press('Enter')
t.ok('a new percent is saved', await savedUntil(() => focus().parts[1].set['props.opacity'].percent === 20))
t.equal('the bar says it', await win.locator('.studio-bar').nth(1).locator('.studio-bar-name').innerText(), 'Opacity to 20% of its own')
await shot('set-values-1600')

// ---- a built-in module has no keys to open ----
await win.locator('.studio-module', { hasText: 'Reveal' }).first().click()
t.equal('a built-in module: no Keys button', await keysButton.count(), 0)

t.equal('no errors in the window', s.errors, [])
await s.close()
t.finish()

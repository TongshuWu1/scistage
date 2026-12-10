// Spec A4c part 1, behind the Studio switch: the Animation Studio's shell. Opened from a use ("Edit in Studio"), from
// its list and from the workspace switch; the preview with slot frames, tags and dimmed objects; the state bar; the
// timeline's lanes and the folded-parts line; the Effect and Module panels, read only; a built-in module is read only;
// Make a copy from a use switches only that use; Back returns to the slide, click and selection. Keys of the slide do
// nothing in the Studio. Screenshots at 1600 x 900 and 1280 x 720 against design/look-mockups/animation-studio-a4c-v4.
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
const t = checker('studio shell')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const p = (text) => [{ type: 'p', runs: [{ text }] }]
const card = (id, name, x, y, w, h) => ({ id, name, type: 'shape', layout: { x, y, w, h }, props: { shape: 'roundRect', fill: '#fbf7ef', content: p(name), color: '#222222' } })
// One Reveal on slide 1 and on slide 2, written as the app writes them (uses + a toggle trigger), with Effect = Wipe.
const revealOn = (n, effect) => ({
  id: `s${n}`,
  components: [
    { id: `title${n}`, name: 'Title', type: 'text', layout: { x: 100, y: 40, w: 1700, h: 120 }, props: { content: p(`Slide ${n}`) } },
    card(`card${n}`, 'Card', 160, 260, 520, 520),
    card(`answer${n}`, 'Answer', 190, 580, 460, 110),
    card(`hint${n}`, 'Hint', 190, 710, 300, 50),
    card(`other${n}`, 'Other', 900, 260, 520, 520)
  ],
  beats: [],
  uses: [{ id: `u-reveal-${n}`, module: 'reveal', slots: { clicked: [`card${n}`], shows: [`answer${n}`], hides: [`hint${n}`] }, knobs: { effect }, at: { trigger: `t-reveal-${n}` } }],
  triggers: [{ id: `t-reveal-${n}`, on: { click: `card${n}` }, mode: 'toggle', items: effect === 'wipe'
    ? [{ id: `u-reveal-${n}-1-answer${n}`, target: `answer${n}`, clip: 'wipe-in', at: 0, ms: 400, params: { direction: 'left' }, use: `u-reveal-${n}` }, { id: `u-reveal-${n}-4-hint${n}`, target: `hint${n}`, clip: 'fade-out', at: 0, ms: 400, use: `u-reveal-${n}` }]
    : [{ id: `u-reveal-${n}-0-answer${n}`, target: `answer${n}`, clip: 'fade-in', at: 0, ms: 400, use: `u-reveal-${n}` }, { id: `u-reveal-${n}-3-hint${n}`, target: `hint${n}`, clip: 'fade-out', at: 0, ms: 400, use: `u-reveal-${n}` }] }]
})
const deck = {
  schemaVersion: FORMAT,
  title: 'Studio',
  slides: [revealOn(1, 'wipe'), revealOn(2, 'fade'), { id: 's3', components: [card('plain', 'Plain', 700, 400, 500, 300)], beats: [{ id: 'k1', items: [] }] }]
}
const dir = join(library, 'Studio')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Studio.scistage')
writeFileSync(file, JSON.stringify(deck))
const saved = () => JSON.parse(readFileSync(file, 'utf8'))
const savedUntil = (fn) => until(async () => fn(saved()), 4000)

const s = await launchApp({ SCISTAGE_STUDIO_IN_EDITOR: '1' }, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')
await win.setViewportSize({ width: 1600, height: 900 })
await win.waitForTimeout(500)
t.equal('the deck opened with both uses whole (no mismatch rewrite)', saved().slides.map((x) => (x.uses ?? []).length), [1, 1, 0])
const shots = join(outputDir, 'studio-a4c-shell')
mkdirSync(shots, { recursive: true })
const shot = (name) => win.screenshot({ path: join(shots, `${name}.png`) })
const studioTab = win.getByRole('tab', { name: 'Animation Studio' })
const editTab = win.getByRole('tab', { name: 'Edit', exact: true })
const bar = win.locator('.studio-modulebar')
const status = win.locator('footer.status')
const comp = (id) => win.locator(`.studio-stage .stage > .comp[data-id="${id}"]`)
const opacity = (id) => comp(id).evaluate((e) => Number(getComputedStyle(e).opacity))

t.ok('the top bar has Edit | Animation Studio', (await studioTab.isVisible()) && (await editTab.getAttribute('aria-selected')) === 'true')

// ---- open from a use: Edit in Studio ----
// The preview's slide never enters the deck: from here until the first real edit (Make a copy) the file stays byte for byte.
const untouched = readFileSync(file, 'utf8')
await win.locator('main.canvas .comp[data-id="card1"]').click()
await win.getByRole('tab', { name: 'Animation', exact: true }).click().catch(() => undefined)
const section = win.locator('.use-section', { hasText: 'Reveal' })
await until(() => section.isVisible())
await section.getByRole('button', { name: 'Edit in Studio' }).click()
t.ok('Edit in Studio opens the Studio', await until(() => bar.isVisible()))
t.equal('the switch shows the Studio', await studioTab.getAttribute('aria-selected'), 'true')
t.match('the module bar names the module', await bar.locator('.studio-picker').innerText(), /Reveal/)
t.match('a built-in module is read only: the grey chip, Make a copy for slide 1', (await bar.locator('.studio-used.read-only').innerText()).replace(/\s+/g, ' '), /Built in, read only · Make a copy for slide 1/)
t.equal('Preview with: Slide 1 objects', await bar.getByRole('radio', { name: 'Slide 1 objects' }).getAttribute('aria-checked'), 'true')
t.ok('Back to slide 1', await bar.getByRole('button', { name: 'Back to slide 1' }).isVisible())
t.equal('the slot frames have their tags', await win.locator('.studio-tag').allInnerTexts(), ['Clicked object', 'Shows', 'Hides'])
t.ok('other objects are dimmed, the module\'s are not', await until(async () => (await comp('other1').getAttribute('class')).includes('studio-dim') && !(await comp('card1').getAttribute('class')).includes('studio-dim')))
t.match('the preview says what it shows', await win.locator('.studio-foot').innerText(), /Slide 1 · Reveal on “Card”[\s\S]*Other objects dimmed · Fit \d+%/)
t.match('the state bar follows start: Closed | Open', await win.locator('.studio-statebar').innerText(), /Reveal\s*State\s*Closed\s*Open/)
// Lanes: the clicked object has none of its own; Shows and Hides play the Wipe parts; Fade and Zoom are folded.
const lanes = () => win.locator('.studio-lane').allInnerTexts().then((l) => l.map((x) => x.replace(/\s+/g, ' ').trim()))
t.equal('one lane per part, grouped by slot, folded line last', await lanes(), [
  'Clicked object No effects. Clicking it starts the module.',
  'Shows Effect = Wipe Wipe in Direction Duration',
  'Hides Effect = Wipe Fade out Duration',
  '4 more parts play when Effect is Fade or Zoom. Show them'
])
await shot('from-use-1600')

// ---- Closed and Open ----
await win.locator('.studio-statebar').getByRole('radio', { name: 'Closed' }).click()
t.ok('Closed: Hint shows, Answer does not yet', await until(async () => (await opacity('hint1')) > 0.95))
t.equal('the playhead is at the start', await win.locator('.studio-ph-label').innerText(), '0.00 s')
await win.locator('.studio-statebar').getByRole('radio', { name: 'Open' }).click()
t.ok('Open: Hint has faded out', await until(async () => (await opacity('hint1')) < 0.05))
t.equal('the playhead is at the end', await win.locator('.studio-ph-label').innerText(), '0.40 s')

// ---- Space plays from the start, and ends at the end ----
await win.locator('.studio-statebar').getByRole('radio', { name: 'Closed' }).click()
await win.locator('.studio-tl-rows').focus()
await win.keyboard.press('Space')
t.ok('Space plays: the playhead moves', await until(async () => !['0.00 s'].includes(await win.locator('.studio-ph-label').innerText()), 2000))
t.ok('it stops at the end', await until(async () => (await win.locator('.studio-ph-label').innerText()) === '0.40 s', 3000))

// ---- a part: the Effect panel, read only ----
await win.locator('.studio-bar', { hasText: 'Wipe in' }).click()
t.equal('the rail shows Effect', await win.getByRole('tab', { name: 'Effect', exact: true }).getAttribute('aria-selected'), 'true')
const panel = win.locator('.dock .studio-panel')
t.match('the Effect panel names the part', (await panel.locator('.studio-who').innerText()).replace(/\s+/g, ' '), /Wipe in Part of Reveal · on Shows/)
t.ok('its controls are disabled, with the reason', (await panel.locator('select:not([disabled]), input:not([disabled])').count()) === 0 && (await panel.getAttribute('title')) === 'Built in, read only. Make a copy to change it.')
t.match('Plays when says what other slides play (T1)', await panel.innerText(), /Slides whose Effect is Fade or Zoom play other parts, with their own timing\./)
t.match('the status bar names the part', await status.innerText(), /Wipe in on Shows/)
await shot('effect-selected-1600')
// Clicking the clicked object in the preview selects its slot's first lane; it has none, so the status line says so.
await win.keyboard.press('Escape')
t.equal('Esc clears the part', await win.getByRole('tab', { name: 'Module', exact: true }).getAttribute('aria-selected'), 'true')
await win.keyboard.press('Escape')
t.match('Esc with nothing selected: the hint (T8), and the Studio stays', await status.innerText(), /Esc clears the selection\. Back to slide 1 leaves the Studio\./)
t.ok('still in the Studio', await bar.isVisible())
await comp('answer1').click({ force: true })
t.equal('clicking an object in a slot selects its slot\'s first lane', await win.locator('.studio-bar.sel').innerText().then((x) => x.replace(/\s+/g, ' ').trim()), 'Wipe in Direction Duration')
await comp('other1').click({ force: true })
t.match('clicking a dimmed object: where its slots are filled (T5)', await status.innerText(), /Filled on each slide, in its Animation tab\./)

// ---- the Module panel ----
await win.getByRole('tab', { name: 'Module', exact: true }).click()
const mod = win.locator('.dock .studio-panel')
t.equal('slots with what each takes', await mod.locator('[aria-label="Slots"] li').allInnerTexts().then((l) => l.map((x) => x.replace(/\s+/g, ' ').trim())), ['Clicked object one', 'Shows one or more', 'Hides optional, any number'])
t.equal('knobs with their starting values (T4)', await mod.locator('[aria-label="Knobs"] li').allInnerTexts().then((l) => l.map((x) => x.replace(/\s+/g, ' ').trim())), ['Effect 3 choices starts as Fade', 'Direction if Wipe starts as From the left', 'Duration starts as 0.4 s'])
t.match('the line under them gives slide 1\'s values', await mod.innerText(), /Slide 1 uses Wipe, left, 0\.4 s\. Change that on the slide\./)
t.match('Start is plain text (C1)', await mod.innerText(), /Starts\s*On a click on its object/)

// ---- the slide's keys do nothing here ----
const before = JSON.stringify(saved().slides)
await win.locator('.studio-tl-rows').focus()
await win.keyboard.press('Delete')
await win.keyboard.press('ArrowRight')
await win.waitForTimeout(300)
t.equal('Delete and the arrows leave the slides alone', JSON.stringify(saved().slides), before)

// ---- Show them: the other parts, dashed ----
await win.getByRole('button', { name: 'Show them' }).first().click()
t.equal('unfolded: 6 parts, 4 dashed', [await win.locator('.studio-lane .studio-bar').count(), await win.locator('.studio-lane .studio-bar.off').count()], [6, 4])

t.ok('opening, previewing, playing and picking parts wrote nothing: the file is byte for byte the same', readFileSync(file, 'utf8') === untouched)
await win.keyboard.press('Control+z')
await win.waitForTimeout(400)
t.ok('… and left no undo step: Ctrl+Z changes nothing', readFileSync(file, 'utf8') === untouched)

// ---- Make a copy for slide 1: only that use switches ----
await bar.getByRole('button', { name: 'Make a copy for slide 1' }).click()
t.ok('slide 1 now uses the copy, slide 2 still uses Reveal', await savedUntil((d) => d.moduleDefs?.length === 1 && d.slides[0].uses[0].module === d.moduleDefs[0].id && d.slides[1].uses[0].module === 'reveal'))
t.match('the status line says so (T3)', await status.innerText(), /Slide 1 now uses Reveal 2\./)
t.match('the copy is open, used once, its chip amber', (await bar.innerText()).replace(/\s+/g, ' '), /Reveal 2 Used 1× · changes apply to all · Make a copy for slide 1/)
t.equal('the list has it under In this presentation', await win.locator('ul[aria-label="In this presentation"] .studio-module-name').allInnerTexts(), ['Reveal 2'])
await win.getByRole('tab', { name: 'Module', exact: true }).click()
t.match('the Module panel says what it is based on', await win.locator('.dock .studio-who').innerText(), /based on Reveal/)
await shot('own-module-1600')

// ---- a built-in module from the list: stand-ins, and Make a copy only copies ----
await win.getByRole('button', { name: /^Focus Attention/ }).click()
t.equal('Focus has no use: stand-ins', await bar.getByRole('radio', { name: 'Stand-ins' }).getAttribute('aria-checked'), 'true')
t.ok('… and "Slide objects" is off', await bar.getByRole('radio', { name: 'Slide objects' }).isDisabled())
t.equal('one labelled, dashed box per slot, plus others to dim', [await win.locator('.studio-frame.stand-in').count(), await win.locator('.studio-tag').allInnerTexts()], [1, ['Focus on']])
t.match('the preview says it shows stand-ins', await win.locator('.studio-foot').innerText(), /Stand-ins: one labelled box per slot/)
await shot('built-in-standins-1600')
const usesBefore = JSON.stringify(saved().slides.map((x) => x.uses))
await bar.getByRole('button', { name: 'Make a copy', exact: true }).click()
t.ok('from the list Make a copy only copies, and opens the copy', await savedUntil((d) => d.moduleDefs?.length === 2 && JSON.stringify(d.slides.map((x) => x.uses)) === usesBefore))
t.match('the copy is open', await bar.locator('.studio-picker').innerText(), /Focus 2/)

t.ok('the stand-ins never reach the file', !/standin-|studio-preview/.test(readFileSync(file, 'utf8')))

// ---- Back to slide 1: the slide, click and selection it was opened from ----
await bar.getByRole('button', { name: 'Back to slide 1' }).click()
t.ok('back in Edit', await until(async () => (await editTab.getAttribute('aria-selected')) === 'true' && !(await bar.isVisible())))
t.ok('Card is selected again', await until(async () => (await win.locator('main.canvas .selection').count()) > 0))
t.match('on slide 1', await status.innerText(), /Slide 1 of 3/)

// ---- the switch opens the module shown last ----
await studioTab.click()
t.ok('the workspace switch opens the Studio on the module shown last', await until(async () => /Focus 2/.test(await bar.locator('.studio-picker').innerText())))
// ---- undo in the Studio: the copy goes, the Studio shows another module ----
await win.keyboard.press('Control+z')
t.ok('one undo takes the Focus copy away', await savedUntil((d) => d.moduleDefs?.length === 1))
t.ok('the Studio shows another module, and says why', await until(async () => !/Focus 2/.test(await bar.locator('.studio-picker').innerText()) && /That module is gone/.test(await status.innerText())))

// ---- New module ----
await win.getByRole('button', { name: 'New module' }).click()
t.ok('New module makes an empty module and opens it', await savedUntil((d) => d.moduleDefs?.some((m) => m.name === 'New module' && m.parts.length === 1 && m.parts[0].clip === 'fade-in')))
t.equal('its one slot, with its one effect', await lanes(), ['Object Fade in'])

// ---- 1280 x 720 ----
await win.setViewportSize({ width: 1280, height: 720 })
await win.waitForTimeout(400)
await win.getByRole('button', { name: /^Reveal 2 Interaction/ }).click()
const fits = await win.evaluate(() => [...document.querySelectorAll('.studio-modulebar > *')].every((e) => e.getBoundingClientRect().right <= innerWidth + 0.5))
t.ok('1280 x 720: the module bar fits', fits)
await shot('own-module-1280')
await win.getByRole('button', { name: /^Focus Attention/ }).click()
await shot('built-in-standins-1280')
await win.setViewportSize({ width: 1600, height: 900 })

await editTab.click()
t.ok('the preview\'s slide and its stand-ins never reached the file', !/standin-|studio-preview/.test(readFileSync(file, 'utf8')))
t.ok('the Edit tab leaves the Studio', await until(async () => !(await bar.isVisible())))
t.equal('no errors in the window', s.errors, [])
await s.close()
t.finish()

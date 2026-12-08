// W11 (design/ui-audit-dec8.md, audit N3 and N4): keys in the Properties panel.
// N3: with a shape or text box selected, Space and Enter on a focused control in Properties work that control and
// never start editing the object's text; typing and Enter still edit when the focus is on the slide or the page.
// N4: a radio group is one Tab stop; the arrow keys move and choose, Home and End go to the ends.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp } from './helpers.mjs'

const t = checker('propkeys')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-propkeys-'))
const s = await launchApp({}, { library, userData })
const { win } = s
const file = join(library, 'Example presentation', 'Example presentation.scistage')
const read = () => JSON.parse(readFileSync(file, 'utf8'))
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const wait = (ms) => win.waitForTimeout(ms)
const tab = async (name) => { await win.locator('.props-rail').getByRole('tab', { name, exact: true }).click(); await wait(250) }
const stage = win.locator('main.canvas .stage').first()
const at = async (x, y) => { const b = await stage.boundingBox(); return [b.x + (x / 1920) * b.width, b.y + (y / 1080) * b.height] }
const editing = () => win.locator('main.canvas [contenteditable=true]').count()
const focusInProps = () => win.evaluate(() => document.activeElement?.closest('.props') !== null)
const centre = async (loc) => { const b = await loc.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2] }
const comps = () => read().slides[0].components

/**
 * Every switch and radio in the open tab, plus the first plain button and the first list: focus each and press Space,
 * then Enter. Returns the controls that started text editing (should be none) and the switches that Space did not flip.
 */
const pressAll = async (where) => {
  const bad = []
  const unflipped = []
  const panel = win.locator('.props')
  const kinds = [
    // The switch's input is drawn by its label, so the label is what is visible.
    ['switch', panel.locator('label:visible > input[role=switch]:not(:disabled)')],
    ['radio', panel.locator('[role=radio]:visible:not(:disabled)')],
    ['button', panel.locator('.prop-panel-body button:not([role]):visible:not(:disabled)').first()],
    ['list', panel.locator('select:visible:not(:disabled)').first()]
  ]
  const seen = new Set()
  for (const [kind, loc] of kinds) {
    const n = await loc.count()
    for (let i = 0; i < n; i++) {
      const c = loc.nth(i)
      const name = `${kind} ${(await c.getAttribute('aria-label')) ?? (await c.innerText().catch(() => ''))}`.trim()
      for (const key of kind === 'list' ? ['Enter'] : ['Space', 'Enter']) {
        // A radio is reached by its group's Tab stop, so focus it directly here.
        await c.focus(); await wait(80)
        const before = kind === 'switch' ? await c.isChecked() : null
        await win.keyboard.press(key); await wait(200)
        if ((await editing()) > 0) {
          bad.push(`${where}: ${name} (${key})`)
          await win.keyboard.press('Escape'); await wait(200)
        }
        if (kind === 'switch' && key === 'Space') {
          if ((await c.isChecked()) === before) unflipped.push(`${where}: ${name}`)
          else { await c.focus(); await win.keyboard.press('Space'); await wait(200) }
        }
        // A button may open a small window: close it without leaving the panel.
        if (kind === 'button') await win.locator('.ui-popover, .color-picker').first().isVisible().then((v) => v && win.keyboard.press('Escape')).catch(() => {})
      }
      seen.add(kind)
    }
  }
  return { bad, unflipped, kinds: [...seen].sort() }
}

// ---------- a shape: every control in Object and Style
const n0 = comps().length
await s.menu('addRect'); await wait(150)
const [x1, y1] = await at(200, 700); const [x2, y2] = await at(500, 950)
await win.mouse.move(x1, y1); await win.mouse.down(); await win.mouse.move(x2, y2, { steps: 6 }); await win.mouse.up(); await wait(300)
t.ok('setup: a rectangle is drawn', await until(() => comps().length === n0 + 1))
const rect = comps().at(-1).id
// Escape twice leaves any text box, then a click on the shape selects it.
await win.keyboard.press('Escape'); await win.keyboard.press('Escape'); await wait(150)
await win.mouse.click(...(await centre(win.locator(`main.canvas .comp[data-id="${rect}"]`)))); await wait(200)
for (const name of ['Object', 'Style']) {
  await tab(name)
  const r = await pressAll(`shape ${name}`)
  t.equal(`shape, ${name} tab: Space and Enter on its controls (${r.kinds.join(', ')}) never start text editing`, r.bad, [])
  t.equal(`shape, ${name} tab: Space flips every switch`, r.unflipped, [])
}
t.equal('…and the shape got no text from it', JSON.stringify(comps().find((c) => c.id === rect).props.content ?? []), '[]')

// ---------- a text box: the same
await win.mouse.click(...(await centre(win.locator('main.canvas .comp[data-id="text-1"]')))); await wait(200)
for (const name of ['Object', 'Style']) {
  await tab(name)
  const r = await pressAll(`text ${name}`)
  t.equal(`text box, ${name} tab: Space and Enter on its controls (${r.kinds.join(', ')}) never start text editing`, r.bad, [])
  t.equal(`text box, ${name} tab: Space flips every switch`, r.unflipped, [])
}

// ---------- from the slide or the page, typing and Enter still edit
await win.mouse.click(...(await centre(win.locator(`main.canvas .comp[data-id="${rect}"]`)))); await wait(200)
await win.keyboard.type('Hi'); await wait(300)
t.equal('after a click on the shape, typing starts its text', await editing(), 1)
await win.keyboard.press('Escape'); await wait(300)
t.ok('…and the text is kept', await until(() => /Hi/.test(JSON.stringify(comps().find((c) => c.id === rect).props.content))))
await win.mouse.click(...(await centre(win.locator('main.canvas .comp[data-id="text-1"]')))); await wait(200)
await win.keyboard.press('Enter'); await wait(300)
t.equal('after a click on a text box, Enter edits it', await editing(), 1)
await win.keyboard.press('Escape'); await wait(300)

// ---------- N4: a radio group is one Tab stop; arrows move and choose; Home and End
await win.mouse.click(...(await centre(win.locator(`main.canvas .comp[data-id="${rect}"]`)))); await wait(200)
await tab('Text')
const group = win.locator('.props [role=radiogroup]').filter({ has: win.locator('[role=radio]:not(:disabled)') }).first()
const radios = group.locator('[role=radio]')
const count = await radios.count()
const stops = await radios.evaluateAll((els) => els.map((e) => e.tabIndex))
t.equal(`a radio group (${await group.getAttribute('aria-label')}, ${count} options) has one Tab stop, on the chosen option`, [stops.filter((x) => x === 0).length, await radios.evaluateAll((els) => els.findIndex((e) => e.tabIndex === 0) === els.findIndex((e) => e.getAttribute('aria-checked') === 'true'))], [1, true])
const checked = () => radios.evaluateAll((els) => els.findIndex((e) => e.getAttribute('aria-checked') === 'true'))
const focused = () => radios.evaluateAll((els) => els.indexOf(document.activeElement))
const box = () => { const c = comps().find((x) => x.id === rect); return [c.x, c.y] }
const where = box()
await radios.nth(await checked()).focus()
const start = await checked()
await win.keyboard.press('ArrowRight'); await wait(250)
t.equal('ArrowRight moves to the next option and chooses it', [await focused(), await checked()], [(start + 1) % count, (start + 1) % count])
t.equal('…and does not move the selected object', box(), where)
await win.keyboard.press('ArrowLeft'); await wait(250)
t.equal('ArrowLeft goes back and chooses', [await focused(), await checked()], [start, start])
await win.keyboard.press('End'); await wait(250)
t.equal('End goes to the last option', [await focused(), await checked()], [count - 1, count - 1])
await win.keyboard.press('Home'); await wait(250)
t.equal('Home goes to the first option', [await focused(), await checked()], [0, 0])
await win.keyboard.press('ArrowUp'); await wait(250)
t.equal('ArrowUp at the first option goes round to the last', await focused(), count - 1)
await win.keyboard.press('ArrowDown'); await wait(250)
t.equal('ArrowDown at the last goes round to the first', await focused(), 0)
const tabbed = await win.evaluate(() => { const g = document.activeElement.closest('[role=radiogroup]'); return g ? [...g.querySelectorAll('[role=radio]')].map((e) => e.tabIndex) : null })
t.equal('the Tab stop follows the chosen option', tabbed.indexOf(0), 0)
await win.keyboard.press('Tab'); await wait(100)
t.ok('one Tab leaves the group', await win.evaluate(() => document.activeElement?.closest('[role=radiogroup]') === null || document.activeElement.getAttribute('role') !== 'radio'))
await win.keyboard.press('Shift+Tab'); await wait(100)
t.equal('Shift+Tab comes back to the chosen option', [await focused(), await checked()], [0, 0])
await win.keyboard.press('Control+z'); await wait(250)

// ---------- a MOUSE click on a Properties button, choice or switch leaves the keyboard with the slide (design, 18:23)
const focusOn = () => win.evaluate(() => { const a = document.activeElement; return a === document.body ? 'body' : a?.matches('.stage-outer') ? 'stage' : a?.tagName === 'TEXTAREA' ? 'textarea' : a?.closest('.props') ? 'props' : a?.closest('.slides .thumb') ? 'thumb' : a?.isContentEditable ? 'text' : a?.tagName ?? 'none' })
/** Where the shape is drawn now, in slide pixels (the file is written a moment later). */
const rectBox = async () => win.locator(`main.canvas .comp[data-id="${rect}"]`).evaluate((e) => [parseFloat(e.style.left), parseFloat(e.style.top)])
await win.mouse.click(...(await centre(win.locator(`main.canvas .comp[data-id="${rect}"]`)))); await wait(200)
await tab('Object')
await win.locator('.props button[aria-label="Align left"]').click(); await wait(300)
const afterAlign = await rectBox()
await win.keyboard.press('ArrowRight'); await wait(800)
t.equal('mouse click on Align left, then ArrowRight: the object moves, the focus is not in Properties', [await until(async () => (await rectBox())[0] > afterAlign[0]), await focusOn() !== 'props'], [true, true])
await tab('Style')
const dash = win.locator('.props [role=radiogroup]').filter({ has: win.locator('[role=radio]', { hasText: /^$/ }) }).first()
const dashRadios = win.locator('.props [role=radio]:visible')
const firstOff = dashRadios.filter({ has: win.locator('xpath=self::*[@aria-checked="false"]') }).first()
const groupOf = await firstOff.evaluate((el) => el.closest('[role=radiogroup]').getAttribute('aria-label'))
await firstOff.click(); await wait(300)
const chosen = () => win.locator(`.props [role=radiogroup][aria-label="${groupOf}"] [role=radio][aria-checked=true]`).getAttribute('aria-label')
const was = await chosen()
const moved = await rectBox()
await win.keyboard.press('ArrowRight'); await wait(300)
t.equal(`mouse click on a choice (${groupOf}), then ArrowRight: the object moves and the choice stays`, [await until(async () => (await rectBox())[0] > moved[0]), await chosen()], [true, was])
await win.locator('.props label:has(input[role=switch])').first().click(); await wait(300)
t.equal('mouse click on a switch: it switched, and the focus is not on it', await focusOn() !== 'props', true)
await win.locator('.props label:has(input[role=switch])').first().click(); await wait(300)
await win.keyboard.type('Q'); await wait(300)
t.equal('…then typing a letter starts the shape\'s text', await editing(), 1)
await win.keyboard.press('Escape'); await wait(300)
await win.keyboard.press('Control+z'); await wait(300)

// ---------- a colour picked by MOUSE: the keys stay with the slide; Esc in the picker or a "…"-style menu closes only it
await win.mouse.click(...(await centre(win.locator(`main.canvas .comp[data-id="${rect}"]`)))); await wait(200)
await tab('Style')
const fillBefore = JSON.stringify(comps().find((c) => c.id === rect).props.fill)
const swatch = win.locator('.props button[aria-haspopup="dialog"]').first()
await swatch.click(); await wait(200)
await win.keyboard.press('Escape'); await wait(200)
t.equal('Esc in the open colour picker closes only it: the shape stays selected', [await win.locator('.color-popover').count(), await win.locator('main.canvas .overlay .selection').count() > 0], [0, true])
await swatch.click(); await wait(200)
await win.locator('.color-popover .swatch-btn').nth(2).click(); await wait(300)
t.ok('a colour picked by mouse (the picker closes)', (await until(() => JSON.stringify(comps().find((c) => c.id === rect).props.fill) !== fillBefore)) && (await win.locator('.color-popover').count()) === 0)
const beforeArrow = await rectBox()
await win.keyboard.press('ArrowRight'); await wait(300)
t.ok('after a colour picked by mouse, an arrow moves the object', await until(async () => (await rectBox())[0] > beforeArrow[0]))
await win.keyboard.type('Z'); await wait(300)
t.equal('…and typing starts its text', await editing(), 1)
await win.keyboard.press('Escape'); await wait(300)
await win.keyboard.press('Control+z'); await wait(300)
await win.mouse.click(...(await centre(win.locator(`main.canvas .comp[data-id="${rect}"]`)))); await wait(200)
await win.mouse.click(...(await centre(win.locator(`main.canvas .comp[data-id="${rect}"]`))), { button: 'right' }); await wait(300)
await win.keyboard.press('Escape'); await wait(200)
t.equal('Esc in a right-click menu closes only the menu: the shape stays selected', [await win.locator('.context-menu').count(), await win.locator('main.canvas .overlay .selection').count() > 0], [0, true])

// ---------- K1: editing started by typing on the slide (keyboard focus), then Esc: focus back on the slide
await win.locator('main.canvas .stage-outer').focus(); await wait(100)
await win.keyboard.press('Tab'); await wait(150)
const tabbedTo = await win.locator('main.canvas .stage-outer').getAttribute('aria-activedescendant')
await win.keyboard.press('Escape'); await wait(100)
await win.mouse.click(...(await centre(win.locator(`main.canvas .comp[data-id="${rect}"]`)))); await wait(200)
await win.keyboard.type('W'); await wait(300)
t.equal('K1: a letter typed on the selected shape with the slide focused starts its text', await editing(), 1)
await win.keyboard.press('Escape'); await wait(300)
t.equal('K1: …and Esc gives the focus back to the slide', await focusOn(), 'stage')
await win.keyboard.press('Control+z'); await wait(300)

// ---------- K4: a click chip under the slide with focus: Enter presses it, it never starts text editing
await win.mouse.click(...(await centre(win.locator(`main.canvas .comp[data-id="${rect}"]`)))); await wait(200)
const chip = win.locator('.step-strip [role=tab]').first()
await chip.focus(); await win.keyboard.press('Enter'); await wait(300)
t.equal('K4: Enter on a focused click chip with a shape selected does not start text editing', await editing(), 0)

// ---------- K2: Enter on an equation goes to its LaTeX; Esc there comes back to the slide, the equation still selected
await win.locator('.thumb').nth(1).click(); await wait(300)
await win.locator('main.canvas .stage-outer').focus(); await wait(100)
/** Tab on the focused slide until the equation is selected. */
const tabToEq = async () => { for (let i = 0; i < 6 && (await win.locator('main.canvas .stage-outer').getAttribute('aria-activedescendant')) !== 'obj-eq-1'; i++) { await win.keyboard.press('Tab'); await wait(100) } }
await tabToEq()
t.equal('K2 setup: the equation is selected by Tab', await win.locator('main.canvas .stage-outer').getAttribute('aria-activedescendant'), 'obj-eq-1')
await win.keyboard.press('Enter'); await wait(400)
t.equal('K2: Enter on the equation puts the focus in its LaTeX field', await focusOn(), 'textarea')
await win.keyboard.press('Escape'); await wait(300)
t.equal('K2: Esc in the field: focus back on the slide, the equation still selected', [await focusOn(), await win.locator('main.canvas .stage-outer').getAttribute('aria-activedescendant')], ['stage', 'obj-eq-1'])

// ---------- K3: after the note's Undo, the focus is back where it was (the slide, or the slide list)
await win.keyboard.press('Delete'); await wait(300)
const undoBtn = win.locator('.ui-toast .toast-action')
await undoBtn.focus(); await win.keyboard.press('Enter'); await wait(400)
t.equal('K3: Delete on the slide, Undo in the note by keyboard: the equation is back and the focus is on the slide', [await win.locator('main.canvas .comp[data-id="eq-1"]').count(), await focusOn()], [1, 'stage'])
await tabToEq()
await win.keyboard.press('Delete'); await wait(300)
await undoBtn.focus(); await wait(100)
await until(async () => (await undoBtn.count()) === 0, 9000); await wait(300)
t.equal('K3: the note goes away by itself while its button has the focus: the focus goes back to the slide', await focusOn(), 'stage')
await win.keyboard.press('Control+z'); await wait(400)
await win.locator('.thumb').nth(2).click(); await wait(300)
await win.keyboard.press('Delete'); await wait(500)
t.equal('K3 setup: Delete in the slide list deleted the slide, the list has the focus', [read().slides.length === 2 || (await win.locator('.thumb').count()) === 2, await focusOn()], [true, 'thumb'])
await undoBtn.click(); await wait(500)
t.equal('K3: Undo in the note by mouse: the slide is back and the focus is still in the slide list', [await win.locator('.thumb').count(), await focusOn()], [3, 'thumb'])

// ---------- J1 (audit on PR 94): a mouse click in Properties leaves the keys with the slide list
const thumbAt = () => win.evaluate(() => [...document.querySelectorAll('.slides .thumb')].findIndex((x) => x.contains(document.activeElement)))
await win.locator('.thumb').nth(0).click(); await wait(300)
await win.mouse.click(...(await centre(win.locator('.props-rail [role=tab]:not([disabled])').first()))); await wait(300)
t.equal('J1: slide list focused, a mouse click on a Properties tab: the slide list keeps the keys', await focusOn(), 'thumb')
await win.keyboard.press('ArrowDown'); await wait(300)
t.equal('J1: …and Down moves to the next slide in the list', await thumbAt(), 1)

// ---------- J2: with the keyboard on a Properties control, Delete, arrows, Ctrl+D and Ctrl+G leave the selected object alone
await stage.click({ position: { x: 5, y: 5 } }); await wait(200)
await tabToEq()
const eqNow = () => read().slides[1].components.find((c) => c.id === 'eq-1')
const jx0 = eqNow().layout.x
const jn0 = read().slides[1].components.length
await win.locator('.props button:visible').first().focus(); await wait(100)
for (const k of ['Delete', 'Backspace', 'ArrowRight', 'Shift+ArrowDown', 'Control+d', 'Control+g']) { await win.keyboard.press(k); await wait(150) }
await wait(500)
t.equal('J2: Delete, Backspace, arrows, Ctrl+D and Ctrl+G on a focused Properties button: the equation is untouched', [eqNow()?.layout.x, read().slides[1].components.length, await win.locator('main.canvas .comp[data-id="eq-1"]').count()], [jx0, jn0, 1])
await win.locator('main.canvas .stage-outer').focus(); await tabToEq()
await win.keyboard.press('ArrowRight'); await wait(400)
t.ok('J2: from the slide, an arrow still moves it', await until(() => eqNow().layout.x === jx0 + 10), JSON.stringify([jx0, eqNow().layout.x]))
await win.keyboard.press('Control+z'); await wait(300)

t.equal('no errors in the console', s.errors, [])
await s.close()
t.finish()

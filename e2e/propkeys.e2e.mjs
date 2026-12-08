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
const tab = async (name) => { await win.locator('.props [role=tablist]').getByRole('tab', { name, exact: true }).click(); await wait(250) }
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

t.equal('no errors in the console', s.errors, [])
await s.close()
t.finish()

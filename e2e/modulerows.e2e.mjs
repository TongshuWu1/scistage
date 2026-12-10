// Animations a module makes, as Edit shows them (design, Dec 10), with the Studio switch off: "This object" shows a
// module's entrance as one read-only line and names the module; the click list gives its row the module mark (no grip,
// no drag) and read-only details with Unlink; the timeline gives its block the mark, no end handle and the module's
// name. Delete or Backspace on a block or a click-list row removes the animations (one undo step), never the object;
// a module's animation is refused in the module's words. Undo, Redo and Space still work from a block.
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
const t = checker('module rows')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const box = (id, x, name) => ({ id, ...(name ? { name } : {}), type: 'shape', layout: { x, y: 300, w: 260, h: 200 }, props: { shape: 'rect', fill: '#336699' } })
// A module of the presentation's own, with no knobs: it brings Alpha in on click 1.
const own = { id: 'm-new', name: 'New module', description: '', category: 'enter', custom: true, slots: [{ name: 'slot-1', label: 'Alpha', many: false, optional: false }], knobs: [], start: { kind: 'step' }, parts: [{ slot: 'slot-1', clip: 'fade-in', at: 0 }] }
const deck = {
  schemaVersion: FORMAT,
  title: 'Rows',
  moduleDefs: [own],
  slides: [{
    id: 's1',
    components: [box('a', 80, 'Alpha'), box('b', 420, 'Card'), box('c', 760), box('d', 1100, 'Delta'), box('e', 1440, 'Echo')],
    beats: [{ id: 'k1', items: [
      { id: 'u-m-new-1-0-a', target: 'a', clip: 'fade-in', at: 0, use: 'u-m-new-1' },
      { id: 'h1', target: 'd', clip: 'fade-in', at: 0 },
      { id: 'h2', target: 'e', clip: 'fade-in', at: 200 }
    ] }],
    // Reveal (it has knobs): a click on Card brings c in.
    triggers: [{ id: 't-1', on: { click: 'b' }, mode: 'toggle', items: [{ id: 'u-reveal-1-0-c', target: 'c', clip: 'fade-in', at: 0, ms: 400, use: 'u-reveal-1' }] }],
    uses: [
      { id: 'u-m-new-1', module: 'm-new', slots: { 'slot-1': ['a'] }, knobs: {}, at: { beat: 'k1' } },
      { id: 'u-reveal-1', module: 'reveal', slots: { clicked: ['b'], shows: ['c'] }, knobs: {}, at: { trigger: 't-1' } }
    ]
  }]
}
const dir = join(library, 'Rows')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Rows.scistage')
writeFileSync(file, JSON.stringify(deck))
const saved = () => JSON.parse(readFileSync(file, 'utf8'))
const savedUntil = (fn) => until(async () => fn(saved()), 4000)
const ids = (d) => d.slides[0].beats[0].items.map((i) => i.id)
const objects = (d) => d.slides[0].components.map((c) => c.id)

const s = await launchApp({}, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')
await win.setViewportSize({ width: 1600, height: 900 })
await win.waitForTimeout(400)
const shots = join(outputDir, 'module-rows')
mkdirSync(shots, { recursive: true })
const shot = (name) => win.screenshot({ path: join(shots, `${name}.png`) })
const statusText = () => win.locator('footer.status > :nth-child(2)').innerText()
const dock = win.locator('.dock')

// ---- "This object" ----
await win.locator('.step-chip[data-click="1"]').click()
await win.locator('main.canvas .comp[data-id="a"]').click()
await win.getByRole('tab', { name: 'Animation', exact: true }).click().catch(() => undefined)
const made = dock.locator('[data-made="enter"]')
t.ok('a module\'s entrance is one read-only line in the use\'s words', await until(async () => (await made.innerText()) === 'On click 1 with Fade in, 0.5 s'), await made.innerText().catch(() => ''))
t.ok('and the module is named under it', await dock.getByText('Set by the module New module.', { exact: true }).isVisible())
t.equal('no "Appears with" or Duration is offered for it', await dock.locator('select[aria-label="Appears with"], input[aria-label="Duration"]').count(), 0)
t.ok('Leaves (not made by the module) stays editable', await dock.locator('select[aria-label="Leaves"]').isEnabled())
await shot('this-object-1600')
await win.locator('main.canvas .comp[data-id="c"]').click()
t.match('an entrance a module\'s trigger makes reads as the use does', await dock.locator('[data-made="enter"]').innerText(), /^When Card is clicked, with Fade in, 0\.4 s$/)
t.ok('Reveal is named', await dock.getByText('Set by the module Reveal.', { exact: true }).isVisible())
await win.locator('main.canvas .comp[data-id="a"]').click()
await win.locator('main.canvas .comp[data-id="c"]').click({ modifiers: ['Shift'] })
await win.waitForTimeout(150)
t.ok('two objects from two modules: Appears is off, and both modules are named', !(await dock.locator('select[aria-label="Appears"]').isEnabled()) && (await dock.getByText('Set by modules: New module, Reveal.', { exact: true }).isVisible()))

// ---- the click list ----
await win.locator('main.canvas .comp[data-id="d"]').click()
const row = (id) => dock.locator(`.ord[data-item="${id}"]`)
t.equal('a module\'s row has the mark in place of the grip', [await row('u-m-new-1-0-a').locator('.ord-made').count(), await row('u-m-new-1-0-a').locator('button.ord-grip').count(), await row('h1').locator('button.ord-grip').count()], [1, 0, 1])
await row('u-m-new-1-0-a').locator('.ord-more').focus()
await win.keyboard.press('Enter')
const detail = row('u-m-new-1-0-a').locator('xpath=..').locator('.ord-detail')
t.ok('Enter opens its details: read only, the module named, Unlink', await until(async () => (await detail.innerText()).includes('Set by the module New module.')) && (await detail.getByRole('button', { name: 'Unlink' }).isVisible()))
t.equal('no field and no "Remove this animation" there', [await detail.locator('select, input').count(), await detail.getByRole('button', { name: 'Remove this animation' }).count()], [0, 0])
await shot('click-list-1600')
await win.keyboard.press('Delete')
t.match('Delete on a module\'s row is refused in its words', await statusText(), /^The module New module sets this\. Unlink it to change this animation by hand\.$/)
t.ok('and nothing went: neither the animation nor Alpha', ids(saved()).includes('u-m-new-1-0-a') && objects(saved()).includes('a'))
await row('h1').locator('.ord-more').focus()
await win.keyboard.press('Delete')
t.ok('Delete on a hand row removes that animation', await savedUntil((d) => !ids(d).includes('h1')))
t.ok('and Delta is still on the slide', objects(saved()).includes('d'))
await win.keyboard.press('Control+z')
t.ok('Ctrl+Z from the list brings it back', await savedUntil((d) => ids(d).includes('h1')))

// ---- the timeline ----
await win.locator('.step-timeline').click()
const block = (id) => win.locator(`.tl-block[data-item="${id}"]`)
await until(() => block('h1').isVisible())
t.ok('a module\'s block has the mark, no end handle, and its name in the tooltip', (await block('u-m-new-1-0-a').locator('.tl-made').count()) === 1 && (await block('u-m-new-1-0-a').locator('.tl-edge').count()) === 0 && (await block('u-m-new-1-0-a').getAttribute('title')) === 'Set by the module New module')
const at = await block('u-m-new-1-0-a').getAttribute('data-at')
const bb = await block('u-m-new-1-0-a').boundingBox()
await win.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2)
await win.mouse.down()
await win.mouse.move(bb.x + bb.width / 2 + 80, bb.y + bb.height / 2, { steps: 5 })
await win.mouse.up()
t.ok('it is not dragged', (await block('u-m-new-1-0-a').getAttribute('data-at')) === at && saved().slides[0].beats[0].items[0].at === 0)
t.match('and the status line says why', await statusText(), /^The module New module sets this\. Unlink it to change this animation by hand\.$/)
await shot('timeline-1600')
await block('u-m-new-1-0-a').click()
await win.keyboard.press('Delete')
t.match('Delete on a module\'s block is refused in its words', await statusText(), /^The module New module sets this\. Unlink it to change this animation by hand\.$/)
t.ok('Alpha and its animation stay', ids(saved()).includes('u-m-new-1-0-a') && objects(saved()).includes('a'))
await block('h1').click()
await block('h2').click({ modifiers: ['Shift'] })
await win.keyboard.press('Delete')
t.ok('Delete on two picked blocks removes both animations', await savedUntil((d) => !ids(d).includes('h1') && !ids(d).includes('h2')))
t.ok('never the objects', objects(saved()).includes('d') && objects(saved()).includes('e'))
t.match('"Removed 2 animations."', await statusText(), /^Removed 2 animations\. Ctrl\+Z brings them back\.$/)
await block('u-m-new-1-0-a').focus()
await win.keyboard.press('Control+z')
t.ok('one Ctrl+Z, from a block, brings both back', await savedUntil((d) => ids(d).includes('h1') && ids(d).includes('h2')))
await win.keyboard.press('Control+y')
t.ok('Ctrl+Y from a block removes them again', await savedUntil((d) => !ids(d).includes('h1') && !ids(d).includes('h2')))
await win.keyboard.press('Control+z')
await savedUntil((d) => ids(d).includes('h1'))
await block('h1').click()
await win.keyboard.press('Backspace')
t.ok('Backspace does the same', await savedUntil((d) => !ids(d).includes('h1') && objects(d).includes('d')))
await win.keyboard.press('Control+z')
await savedUntil((d) => ids(d).includes('h1'))
// ---- a mixed selection: the hand animations change, the module's stay and the status line says so ----
const itemAt = (d, id) => d.slides[0].beats[0].items.find((i) => i.id === id)
await block('u-m-new-1-0-a').click()
await block('h1').click({ modifiers: ['Shift'] })
await win.keyboard.press('Delete')
t.ok('Delete on a mixed pick removes the hand animation', await savedUntil((d) => !ids(d).includes('h1') && ids(d).includes('u-m-new-1-0-a')))
t.match('and says what stayed', await statusText(), /^Removed 1 animation\. 1 stays: the module New module sets it\.$/)
await win.keyboard.press('Control+z')
await savedUntil((d) => ids(d).includes('h1'))
await block('h2').click()
await block('u-m-new-1-0-a').click({ modifiers: ['Shift'] })
const h2 = await block('h2').boundingBox()
await win.mouse.move(h2.x + 20, h2.y + h2.height / 2)
await win.mouse.down()
await win.mouse.move(h2.x + 120, h2.y + h2.height / 2, { steps: 6 })
await win.mouse.up()
t.ok('dragging a mixed pick moves the hand block only', await savedUntil((d) => itemAt(d, 'h2').at > 200 && itemAt(d, 'u-m-new-1-0-a').at === 0))
t.match('and says what stayed', await statusText(), /^Moved 1 animation\. 1 stays: the module New module sets it\.$/)
await win.keyboard.press('Control+z')
await savedUntil((d) => itemAt(d, 'h2').at === 200)
await block('h2').focus()
await win.keyboard.press('ArrowRight')
t.ok('the arrow keys do the same', await savedUntil((d) => itemAt(d, 'h2').at > 200 && itemAt(d, 'u-m-new-1-0-a').at === 0))
t.match('with the same words', await statusText(), /^Moved 1 animation\. 1 stays: the module New module sets it\.$/)
await win.keyboard.press('Control+z')
await savedUntil((d) => itemAt(d, 'h2').at === 200)
await shot('mixed-1600')

// Pictures at 1280 x 720 for design.
await win.setViewportSize({ width: 1280, height: 720 })
await win.waitForTimeout(400)
await win.locator('main.canvas .comp[data-id="a"]').click()
await shot('this-object-timeline-1280')

await block('h2').focus()
const before = Number(await win.locator('.tl-playhead').getAttribute('data-ms'))
await win.keyboard.press(' ')
t.ok('Space on a block still plays the click', await until(async () => Number(await win.locator('.tl-playhead').getAttribute('data-ms')) !== before, 2000))

t.equal('no errors in the window', s.errors, [])
await s.close()
t.finish()

// Clip timelines, part 2 (spec A2, 3.3): the curve editor in the Animation tab. Two handles on a graph
// shape the curve of one animation, a preset is a starting point, the curve can be typed or pasted, and
// "Save as" keeps it under a name in the presentation (My curves), where every animation can pick it.
// Checked in the file that autosave writes and in what the slide show plays.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, FORMAT, launchApp, outputDir } from './helpers.mjs'

const t = checker('curves')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const shape = (id, name, x, y, w, h, text) => ({ id, name, type: 'shape', layout: { x, y, w, h }, props: { shape: 'roundRect', content: [{ type: 'p', runs: [{ text }] }] } })
const deck = {
  schemaVersion: FORMAT,
  title: 'Curves',
  eases: [{ id: 'e-1', name: 'Snap', bezier: [0.2, 0, 0, 1] }],
  slides: [
    {
      id: 'one',
      components: [shape('robot', 'Robot', 300, 700, 200, 120, 'Robot'), shape('goal', 'Goal', 1500, 150, 200, 120, 'Goal')],
      beats: [{ id: 'click-1', items: [{ id: 'p1', target: 'robot', clip: 'change', ms: 1000, set: { 'layout.x': 1300 } }, { id: 'p2', target: 'goal', clip: 'fade-in', ease: 'e-1' }] }]
    }
  ]
}
const dir = join(library, 'Curves')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Curves.scistage')
writeFileSync(file, JSON.stringify(deck))

const s = await launchApp({}, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')
const read = () => JSON.parse(readFileSync(file, 'utf8'))
const item = (id) => read().slides[0].beats[0].items.find((x) => x.id === id)
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const wait = (ms) => win.waitForTimeout(ms)
const undo = async () => { const before = readFileSync(file, 'utf8'); await win.keyboard.press('Control+z'); await until(() => readFileSync(file, 'utf8') !== before, 3000) }
const numbers = (ease) => ease.match(/-?[\d.]+/g).map(Number)
const near = (a, b, by = 0.03) => Math.abs(a - b) <= by

await win.locator('.step-chip[data-click="1"]').click(); await wait(150)
await win.getByRole('tab', { name: 'Animation', exact: true }).click(); await wait(150)
await win.getByRole('button', { name: 'Show the details of Robot, Change' }).click(); await wait(150)
const robot = win.getByRole('radiogroup', { name: 'Curve of Robot' })
t.equal('the picker: seven built-in curves, then the presentation\'s own', await robot.getByRole('radio').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label'))), ['Smooth', 'Slow down', 'Speed up', 'Even', 'Overshoot', 'Bounce', 'Jump at the end', 'Snap'])
t.equal('the curve in use is marked and named', [await robot.locator('.prop-curve.on').getAttribute('aria-label'), await robot.locator('.prop-curve-name').innerText()], ['Smooth', 'Smooth'])

// A curve of the presentation's own is picked like any other.
await robot.getByRole('radio', { name: 'Snap' }).click()
t.ok('pick a curve from My curves: the animation uses it by its id', await until(() => item('p1').ease === 'e-1'), String(item('p1').ease))
await undo()

// ============================================================ the editor
await robot.getByRole('button', { name: 'Edit curve…' }).click(); await wait(150)
const editor = win.getByRole('group', { name: 'Curve of Robot: editor' })
await wait(200)
const placed = await editor.boundingBox()
const pickerBox = await robot.boundingBox()
const dockBox = await win.locator('.dock').boundingBox()
t.ok('Edit curve… opens the editor in the panel, under the row of curves', (await editor.count()) === 1 && placed.y >= pickerBox.y + pickerBox.height - 1 && placed.x >= dockBox.x && placed.x + placed.width <= dockBox.x + dockBox.width, JSON.stringify([placed, pickerBox, dockBox]))
{
  const body = await win.locator('.dock-body').boundingBox()
  t.ok('the panel scrolls so that the whole editor is in view (window 880 high)', placed.y >= body.y - 1 && placed.y + placed.height <= body.y + body.height + 1, JSON.stringify([placed, body]))
}
t.ok('the rows below are pushed down, not covered', (await win.getByRole('button', { name: 'Remove this animation' }).boundingBox()).y >= placed.y + placed.height - 1)
t.equal('it starts from the curve in use', await editor.getByLabel('The curve as text').inputValue(), 'cubic-bezier(0.4, 0, 0.2, 1)')
t.equal('nothing is changed by opening it', item('p1').ease, undefined)
await editor.locator('.curve-graph').scrollIntoViewIfNeeded(); await wait(100)
const box = () => editor.locator('.curve-graph').boundingBox()
const graph = await box()
// The drawing is 220 units wide and 308 high: the square from 0 to 1 has a side of 140, 40 from the left and 14 + 70 from the top.
const unit = graph.width / 220
/** A place on the graph: time 0..1 to the right, progress -0.5..1.5 upwards. Measured each time, because the rows above can grow. */
const on = async (time, progress) => { const g = await box(); return [g.x + (40 + time * 140) * unit, g.y + (14 + (1.5 - progress) * 140) * unit] }
{
  const sq = await editor.locator('.curve-unit').boundingBox()
  const fills = [await editor.locator('.curve-unit').evaluate((e) => getComputedStyle(e).fill), await editor.locator('.curve-graph').evaluate((e) => getComputedStyle(e).backgroundColor)]
  t.ok('the graph is as wide as the editor allows, and the square from 0 to 1 is a square', graph.width >= placed.width - 20 && Math.abs(sq.width - sq.height) < 1 && Math.abs(sq.width - 140 * unit) < 1.5, JSON.stringify([graph, sq]))
  t.ok('the room above 1 and below 0 is equally high: half the square each', Math.abs((sq.y - graph.y) - (graph.y + graph.height - sq.y - sq.height)) < 1 && Math.abs(sq.y - graph.y - (14 + 70) * unit) < 1.5, JSON.stringify([graph, sq]))
  t.ok('the square is drawn in another shade than what lies beyond it', fills[0] !== fills[1] && fills[0] !== 'none', JSON.stringify(fills))
  const ends = await editor.locator('.curve-line').evaluate((e) => { const l = e.getTotalLength(); const m = e.getScreenCTM(); const at = (d) => { const p = e.getPointAtLength(d).matrixTransform(m); return [p.x, p.y] }; return [at(0), at(l)] })
  t.ok('the curve starts and ends on the corners of that square', Math.abs(ends[0][0] - sq.x) < 1.5 && Math.abs(ends[0][1] - (sq.y + sq.height)) < 1.5 && Math.abs(ends[1][0] - (sq.x + sq.width)) < 1.5 && Math.abs(ends[1][1] - sq.y) < 1.5, JSON.stringify([ends, sq]))
}
const dragHandle = async (n, to) => {
  const h = await editor.locator(`.curve-handle[data-handle="${n}"]`).boundingBox()
  await win.mouse.move(h.x + h.width / 2, h.y + h.height / 2); await win.mouse.down()
  await win.mouse.move((h.x + to[0]) / 2, (h.y + to[1]) / 2, { steps: 3 }); await win.mouse.move(...to, { steps: 3 }); await win.mouse.up(); await wait(150)
}
await dragHandle(1, await on(0.3, 1.4))
t.ok('drag the first handle above the top of the graph\'s square: an overshoot', await until(() => { const e = item('p1').ease; if (!e) return false; const n = numbers(e); return near(n[0], 0.3) && near(n[1], 1.4) && n[2] === 0.2 && n[3] === 1 }), String(item('p1').ease))
await dragHandle(2, await on(0.6, 0.8))
t.ok('drag the second handle', await until(() => { const n = numbers(item('p1').ease); return near(n[2], 0.6) && near(n[3], 0.8) && near(n[1], 1.4) }), String(item('p1').ease))
await dragHandle(2, [graph.x + graph.width + 200, graph.y - 300])
t.ok('a handle stays inside the graph: time at most 1, progress at most 1.5', await until(() => { const n = numbers(item('p1').ease); return n[2] === 1 && n[3] === 1.5 }), String(item('p1').ease))
await undo()
t.ok('one drag is one undo step', await until(() => near(numbers(item('p1').ease)[2], 0.6)), String(item('p1').ease))
t.equal('the picker shows it as a curve of one\'s own', [await robot.locator('.prop-curve.on').getAttribute('aria-label'), await robot.locator('.prop-curve-name').innerText()], ['Custom curve', 'Custom curve'])
t.equal('the dot above the graph runs with the same curve', numbers(await editor.locator('.curve-dot').evaluate((e) => getComputedStyle(e).animationTimingFunction)).map((v) => Math.round(v * 100) / 100), numbers(item('p1').ease))
await win.screenshot({ path: join(outputDir, 'a2b-curve-editor.png') })

// Typed or pasted.
const text = editor.getByLabel('The curve as text')
await text.fill('cubic-bezier(0.1, -0.3, 0.5, 1.2)'); await text.press('Enter')
t.ok('a curve can be typed or pasted', await until(() => item('p1').ease === 'cubic-bezier(0.1, -0.3, 0.5, 1.2)'), String(item('p1').ease))
await text.fill('cubic-bezier(1.5, 0, 0.5, 1)'); await text.press('Enter'); await wait(150)
t.equal('time cannot run backwards: it says so and changes nothing', [await editor.locator('.curve-problem').count(), item('p1').ease], [1, 'cubic-bezier(0.1, -0.3, 0.5, 1.2)'])
await text.press('Escape'); await wait(100)
t.equal('Esc in the field gives the curve in use back', [await text.inputValue(), await editor.locator('.curve-problem').count()], ['cubic-bezier(0.1, -0.3, 0.5, 1.2)', 0])

// A preset as the starting point.
await editor.getByRole('button', { name: 'Overshoot', exact: true }).click()
t.ok('a preset is a starting point', await until(() => item('p1').ease === 'overshoot'), String(item('p1').ease))
t.equal('the graph shows that preset', await text.inputValue(), 'cubic-bezier(0.34, 1.56, 0.64, 1)')

// ============================================================ My curves
await dragHandle(1, await on(0.25, 1.3))
await until(() => String(item('p1').ease).startsWith('cubic-bezier'))
const mine = item('p1').ease
await editor.getByRole('button', { name: 'Save as…' }).click()
await editor.getByLabel('Name of the curve').fill('Hop'); await editor.getByRole('button', { name: 'Save', exact: true }).click(); await wait(150)
t.ok('Save as: the curve is kept in the presentation under its name, and this animation uses it', await until(() => { const d = read(); const e = d.eases.find((x) => x.name === 'Hop'); return e && item('p1').ease === e.id && e.bezier.join() === numbers(mine).join() }), JSON.stringify([read().eases, item('p1').ease]))
t.equal('it is in the picker of every animation, picked here', [await robot.getByRole('radio').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label'))).then((l) => l.slice(7)), await robot.locator('.prop-curve.on').getAttribute('aria-label')], [['Snap', 'Hop'], 'Hop'])
// Saving under a name that exists changes that curve wherever it is used.
await dragHandle(2, await on(0.7, 0.9))
await editor.getByRole('button', { name: 'Save as…' }).click()
t.equal('a changed curve is no longer the saved one, so the name starts empty', await editor.getByLabel('Name of the curve').inputValue(), '')
await editor.getByLabel('Name of the curve').fill('Snap')
t.equal('a name that exists: it says that saving changes it everywhere', await editor.locator('.curve-note').count(), 1)
await editor.getByRole('button', { name: 'Save', exact: true }).click(); await wait(150)
t.ok('saved over Snap: the Goal\'s fade, which uses Snap, has the new curve too', await until(() => { const e = read().eases.find((x) => x.name === 'Snap'); return near(e.bezier[2], 0.7) && near(e.bezier[3], 0.9) && item('p2').ease === 'e-1' && item('p1').ease === 'e-1' }), JSON.stringify(read().eases))
await editor.getByRole('button', { name: 'Done', exact: true }).click(); await wait(100)
t.equal('Done closes the editor', await editor.count(), 0)

// ============================================================ rename and delete
await robot.getByRole('radio', { name: 'Hop' }).click({ button: 'right' }); await wait(150)
t.equal('right-click a curve of one\'s own: Rename… and Delete', await win.locator('.context-menu [role="menuitem"]').allInnerTexts(), ['Rename…', 'Delete'])
await win.getByRole('menuitem', { name: 'Rename…' }).click(); await wait(100)
const newName = win.getByLabel('New name of the curve')
t.equal('the field starts with the name it has', await newName.inputValue(), 'Hop')
await newName.fill('Snap'); await wait(50)
t.equal('a name another curve has cannot be given', [await win.locator('.prop-curves .curve-problem').count(), await win.getByRole('button', { name: 'Rename', exact: true }).isDisabled()], [1, true])
await newName.fill('Leap'); await newName.press('Enter')
t.ok('renamed in the file, same id', await until(() => read().eases.map((e) => e.name).join() === 'Snap,Leap'), JSON.stringify(read().eases))
t.equal('and in the picker', await robot.getByRole('radio').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')).slice(7)), ['Snap', 'Leap'])
await robot.getByRole('radio', { name: 'Snap' }).click({ button: 'right' }); await wait(150)
await win.getByRole('menuitem', { name: 'Delete' }).click(); await wait(150)
t.equal('a curve that is used is not deleted: it says by how many animations', [await robot.locator('xpath=..').getByRole('status').innerText(), read().eases.length], ['Used by 2 animations. Give them another curve first, then "Snap" can be deleted.', 2])
await robot.getByRole('radio', { name: 'Leap' }).click({ button: 'right' }); await wait(150)
await win.getByRole('menuitem', { name: 'Delete' }).click()
t.ok('a curve nothing uses is deleted', await until(() => read().eases.map((e) => e.name).join() === 'Snap'), JSON.stringify(read().eases))
await undo()
t.ok('and comes back with Undo', await until(() => read().eases.length === 2))
// The same list for the curve in use, from the "…" beside its name.
await robot.getByRole('button', { name: 'More for the curve Snap' }).click(); await wait(150)
t.equal('"…" beside the name opens the same list for the picked curve', await win.locator('.context-menu [role="menuitem"]').allInnerTexts(), ['Rename…', 'Delete'])
await win.keyboard.press('Escape'); await wait(100)
await robot.getByRole('radio', { name: 'Smooth' }).click({ button: 'right' }); await wait(150)
t.equal('a built-in curve has no such list', await win.locator('.context-menu').count(), 0)

// ============================================================ the show plays it
await s.menu('present'); await win.waitForSelector('.presenter .stage')
await win.keyboard.press('ArrowRight')
await until(async () => (await win.locator('.presenter').evaluate((p) => Number(p.dataset.step))) === 1)
const played = await win.evaluate(() => document.getAnimations().filter((a) => a.effect.target.closest('.presenter .stage > .comp') && !('visibility' in a.effect.getKeyframes()[0])).map((a) => [a.effect.target.closest('.comp').dataset.id, a.effect.getKeyframes()[0].easing, a.effect.getTiming().easing]))
const snap = read().eases.find((x) => x.name === 'Snap').bezier
// A plain change (the robot) has the curve over its whole move; an animation with keys (the goal) has it on the
// stretch between its keys, and runs evenly as a whole.
const curveOf = (text) => (text.match(/-?[\d.]+/g) ?? []).map(Number).join()
const where = Object.fromEntries(played.map(([id, between, whole]) => [id, [between === 'linear' ? 'linear' : curveOf(between), whole === 'linear' ? 'linear' : curveOf(whole)]]))
t.equal('the show plays both animations with the saved curve', where, { robot: ['linear', snap.join()], goal: [snap.join(), 'linear'] })
await win.keyboard.press('Escape'); await win.waitForSelector('.presenter', { state: 'detached' })
t.equal('no errors', s.errors, [])
await s.close()
t.finish()

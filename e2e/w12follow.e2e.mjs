// W12 "animations follow their objects", done with the keyboard and the mouse, checked in the file autosave writes
// and through the show: copies keep their click animations (A2), a Cut that empties a click takes it out (A1), and
// deleting a click says which objects now show from the start (A3).
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, FORMAT, launchApp } from './helpers.mjs'

const t = checker('w12 follow')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const box = (id, name, x, y = 300) => ({ id, name, type: 'shape', layout: { x, y, w: 200, h: 200 }, props: { shape: 'rect', fill: '#336699' } })
const deck = {
  schemaVersion: FORMAT,
  title: 'Follow',
  slides: [
    {
      id: 's',
      components: [box('a', 'Alpha', 100), box('b', 'Beta', 400), box('c', 'Gamma', 700, 600)],
      beats: [
        { id: 'k1', items: [{ id: 'a-in', target: 'a', clip: 'fade-in', at: 0, ms: 200 }] },
        { id: 'k2', items: [{ id: 'b-in', target: 'b', clip: 'fade-in', at: 0, ms: 200 }, { id: 'b-move', target: 'b', clip: 'change', at: 200, ms: 200, set: { 'layout.x': 900 } }] },
        { id: 'k3', items: [{ id: 'c-in', target: 'c', clip: 'fade-in', at: 0, ms: 200 }] }
      ]
    },
    { id: 't', components: [box('x', 'Xi', 1500)], beats: [{ id: 'q1', items: [{ id: 'x-in', target: 'x', clip: 'fade-in', at: 0, ms: 200 }] }] }
  ]
}
const dir = join(library, 'Follow')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Follow.scistage')
writeFileSync(file, JSON.stringify(deck))

const s = await launchApp({}, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')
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
const beats = (i) => read().slides[i].beats.map((b) => b.items.map((x) => x.target))
const row = (name) => win.locator('.objects-list .object-row', { hasText: name })
const tab = (name) => win.getByRole('tab', { name, exact: true }).click()
const pick = async (...names) => {
  await tab('Objects')
  await win.keyboard.press('Escape')
  for (const [i, n] of names.entries()) await row(n).first().click({ modifiers: i > 0 ? ['Control'] : [] })
  await wait(100)
}
const thumb = async (i) => { await tab('Slides'); await win.locator('.thumb').nth(i).click(); await wait(200) }

/** In the show, from slide `slide`: which objects are visible after each press, and each one's place once it has settled. */
async function showWalk(slide, presses) {
  await thumb(slide)
  await s.menu('presentCurrent'); await win.waitForSelector('.presenter .stage')
  const out = []
  const look = () => win.evaluate(() => {
    const p = document.querySelector('.presenter')
    for (const a of p.getAnimations({ subtree: true })) a.finish()
    const shown = [...p.querySelectorAll('.stage > .comp')].filter((el) => getComputedStyle(el).visibility !== 'hidden' && Number(getComputedStyle(el).opacity) > 0.5 && !el.closest('.waiting'))
    return { at: [Number(p.dataset.slide), Number(p.dataset.step)], shown: shown.map((el) => [el.dataset.id, Math.round(parseFloat(getComputedStyle(el).left))]) }
  })
  out.push(await look())
  for (let i = 0; i < presses; i++) { await win.keyboard.press('ArrowRight'); await wait(150); out.push(await look()) }
  await win.keyboard.press('Escape'); await win.waitForSelector('.presenter', { state: 'detached' })
  return out
}

// ---- Duplicate: the copy joins click 2 and moves by the same amount ----
await pick('Beta')
await win.keyboard.press('Control+d')
t.ok('duplicate: the copy joins click 2 with both of its animations', await until(() => JSON.stringify(beats(0)) === JSON.stringify([['a'], ['b', 'b', read().slides[0].components[3].id, read().slides[0].components[3].id], ['c']])))
const copy = read().slides[0].components[3]
t.equal('duplicate: placed beside the original as stored', [copy.layout.x, copy.layout.y], [440, 340])
let walk = await showWalk(0, 3)
const ids = (w) => w.shown.map(([id]) => id).sort()
t.equal('duplicate, show: both appear on click 2, not before', walk.map(ids), [[], ['a'], ['a', 'b', copy.id], ['a', 'b', 'c', copy.id]])
t.equal('duplicate, show: after click 2 the copy is 40 px right of the original, not on its place', walk[2].shown.filter(([id]) => id !== 'a').sort().map(([, x]) => x), [900, 940])
await s.menu('undo')
await until(() => read().slides[0].components.length === 3)

// ---- Cut and paste on the same slide: the click goes with the cut and comes back with the paste ----
await pick('Beta')
await wait(1500)
const beforeCut = read()
await win.keyboard.press('Control+x')
t.ok('cut: click 2 is taken out with its only object (one undo step)', await until(() => JSON.stringify(beats(0)) === JSON.stringify([['a'], ['c']])))
walk = await showWalk(0, 3)
t.equal('cut, show: two presses for the two clicks left, the third goes on to the next slide (no dead press)', walk.map((w) => w.at), [[1, 0], [1, 1], [1, 2], [2, 0]])
await thumb(0)
await pick('Alpha')
await win.keyboard.press('Control+v')
const sameAsBefore = () => {
  const now = read()
  const pasted = now.slides[0].components.find((c) => !['a', 'c'].includes(c.id))
  if (!pasted) return false
  const back = JSON.parse(JSON.stringify(now).replaceAll(`"${pasted.id}"`, '"b"'))
  const was = JSON.parse(JSON.stringify(beforeCut))
  for (const d of [back, was]) for (const sl of d.slides) sl.components.sort((p, q) => p.id.localeCompare(q.id))
  return JSON.stringify(back.slides) === JSON.stringify(was.slides)
}
t.ok('cut, paste: the slide is as before, bar the copy\'s id (click 2 back with its id, both animations, same timing)', await until(sameAsBefore))
walk = await showWalk(0, 3)
t.equal('cut, paste, show: Beta comes in on click 2 again', walk.map((w) => w.shown.map(([id]) => id).filter((id) => id !== 'a' && id !== 'c').length), [0, 0, 1, 1])

// ---- Paste on another slide: two objects from clicks 1 and 3 bring two new clicks, in order ----
await thumb(0)
await pick('Gamma', 'Alpha')
await win.keyboard.press('Control+c')
await thumb(1)
await win.keyboard.press('Escape')
await win.keyboard.press('Control+v')
t.ok('paste on another slide: two new clicks after Xi\'s, Alpha first, then Gamma', await until(() => beats(1).length === 3 && beats(1)[0][0] === 'x'))
const t1 = read().slides[1]
const nameOf = (id) => t1.components.find((c) => c.id === id)?.name
t.equal('paste on another slide: the order of the clicks is kept', beats(1).map((b) => b.map(nameOf)), [['Xi'], ['Alpha'], ['Gamma']])
walk = await showWalk(1, 3)
t.equal('paste on another slide, show: Xi, then Alpha, then Gamma', walk.slice(0, 4).map((w) => w.shown.map(([id]) => nameOf(id)).sort()), [[], ['Xi'], ['Alpha', 'Xi'], ['Alpha', 'Gamma', 'Xi']])

// ---- Delete a click: its objects now show from the start, and the status bar says so ----
await thumb(1)
await win.locator('.step-chip[data-click="2"]').click({ button: 'right' })
await win.getByRole('menuitem', { name: 'Delete click' }).click()
t.ok('delete click: one click fewer', await until(() => beats(1).length === 2))
t.equal('delete click: the status bar names what now shows from the start', await s.status(), 'Click 2 removed. Its object now shows from the start.')

// ---- Group: the group comes in with Alpha on click 1; Beta's two animations go, and so does the click they emptied ----
await thumb(0)
await pick('Alpha', 'Beta')
await win.keyboard.press('Control+g')
t.ok('group: click 2, emptied by the grouping, goes in the same step', await until(() => beats(0).length === 2))
t.equal('group: the status bar says what went', await s.status(), 'Grouping removed 2 animations. Undo brings them back.')
await s.menu('undo')
t.ok('group, undo: all three clicks are back', await until(() => beats(0).length === 3))

t.equal('no errors', s.errors, [])
await s.close()
t.finish()

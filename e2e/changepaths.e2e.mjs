// A change sets only paths it can animate (PR 96), done by hand: a slide holding an OLD item with another path
// (saved before the check) can still be duplicated from the slide menu, and the copy still plays it.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, FORMAT, launchApp } from './helpers.mjs'

const t = checker('change paths')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const deck = {
  schemaVersion: FORMAT,
  title: 'Old paths',
  slides: [{
    id: 's',
    components: [
      { id: 'label', type: 'text', layout: { x: 200, y: 300, w: 800, h: 200 }, props: { content: [{ runs: [{ text: 'Grows' }] }], fontSize: 32 } },
      { id: 'card', type: 'shape', layout: { x: 1200, y: 300, w: 300, h: 300 }, props: { shape: 'rect', fill: '#336699' } }
    ],
    beats: [{ id: 'k1', items: [{ id: 'grow', target: 'label', clip: 'change', at: 0, ms: 300, set: { 'props.fontSize': 60 } }, { id: 'none', target: 'card', clip: 'change', at: 0, set: {} }] }]
  }]
}
const dir = join(library, 'Old paths')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Old paths.scistage')
writeFileSync(file, JSON.stringify(deck))
const read = () => JSON.parse(readFileSync(file, 'utf8'))
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}

const s = await launchApp({}, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')
await win.locator('.thumb').first().click({ button: 'right' })
await win.getByRole('menuitem', { name: 'Duplicate slide' }).click()
t.ok('Duplicate slide works on a slide with an old item', await until(() => read().slides.length === 2))
t.equal('the copy keeps the old items', read().slides[1]?.beats[0]?.items.map((i) => i.set), [{ 'props.fontSize': 60 }, {}])
t.equal('no refusal in the status bar', (await s.status()).includes('cannot animate'), false)

// The shared "old out-of-rule data" check, by hand on the first slide: select all + arrow, group, ungroup, duplicate,
// copy and paste, undo and redo. None is refused.
await win.locator('.thumb').first().click(); await win.waitForTimeout(200)
const count = () => read().slides[0].components.length
const refused = async () => (await s.status()).includes('cannot') || (await s.status()).includes('needs at least')
const steps = [
  ['select all + arrow', async () => { await win.keyboard.press('Control+a'); await win.keyboard.press('ArrowRight') }, () => read().slides[0].components[1].layout.x !== 1200],
  ['group', async () => { await win.keyboard.press('Control+a'); await win.keyboard.press('Control+g') }, () => count() === 1],
  ['ungroup', async () => { await win.keyboard.press('Control+Shift+g') }, () => count() === 2],
  ['duplicate', async () => { await win.keyboard.press('Control+a'); await win.keyboard.press('Control+d') }, () => count() === 4],
  ['copy and paste', async () => { await win.keyboard.press('Control+c'); await win.keyboard.press('Control+v') }, () => count() === 6],
  ['undo', async () => { await s.menu('undo') }, () => count() === 4],
  ['redo', async () => { await s.menu('redo') }, () => count() === 6]
]
await win.locator('main.canvas .stage').first().click({ position: { x: 5, y: 5 } })
for (const [name, act, done] of steps) {
  await act()
  t.ok(`old out-of-rule data, by hand: ${name} works`, (await until(done)) && !(await refused()))
}

// The copy still plays it: its text is 60 px after click 1.
await s.menu('present'); await win.waitForSelector('.presenter .stage')
await win.keyboard.press('ArrowRight'); await win.keyboard.press('ArrowRight')
await win.waitForFunction(() => document.querySelector('.presenter')?.dataset.slide === '1')
await win.keyboard.press('ArrowRight')
await win.waitForFunction(() => document.querySelector('.presenter')?.dataset.step === '1')
const size = await win.evaluate(() => {
  const p = document.querySelector('.presenter')
  for (const a of p.getAnimations({ subtree: true })) a.finish()
  const run = p.querySelector('.stage > .comp span, .stage > .comp p')
  return Math.round(parseFloat(getComputedStyle(run).fontSize))
})
t.ok('the copy plays it: bigger text after its click', size > 32)
t.equal('no errors', s.errors, [])
await s.close()
t.finish()

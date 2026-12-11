// Spec A4c PR 4, behind the Studio switch: recording in the Studio preview. With an effect's keys open and the
// playhead held inside it, its object gets a dashed frame: moving it, or dragging a corner, writes keys at that
// moment into the clip, relative to the object, in one undo step each. Not while playing, not into a built-in clip,
// and on stand-ins not into a Change, with the reason in the line under the preview.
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
const t = checker('studio record')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const p = (text) => [{ type: 'p', runs: [{ text }] }]
const box = (id, name, x) => ({ id, name, type: 'shape', layout: { x, y: 300, w: 300, h: 200 }, props: { shape: 'rect', fill: '#336699', content: p(name), color: '#ffffff' } })
// Own clips: a hop in (comes in from 80 below) and a slide over (a Change with an X lane).
const hop = { id: 'c-enter-hop', name: 'Hop in', kind: 'enter', ms: 600, ease: 'linear', params: [], custom: true, tracks: [{ prop: 'y', keys: [{ t: 0, v: { $to: true, add: 80 } }, { t: 1, v: '$to' }] }, { prop: 'opacity', keys: [{ t: 0, v: 0 }, { t: 1, v: '$to' }] }] }
const over = { id: 'c-change-over', name: 'Slide over', kind: 'change', ms: 400, ease: 'linear', params: [], custom: true, tracks: [{ prop: 'x', keys: [{ t: 0, v: '$from' }, { t: 1, v: '$to' }] }] }
// A module of the presentation's own: on its click the object hops in, then the other object slides over.
const pop = {
  id: 'm-pop',
  name: 'Pop',
  description: '',
  category: 'enter',
  custom: true,
  slots: [{ name: 'object', label: 'Object', many: false, optional: false }, { name: 'other', label: 'Other', many: false, optional: false }],
  knobs: [],
  start: { kind: 'step' },
  parts: [
    { slot: 'object', clip: 'c-enter-hop', at: 0, ms: 600 },
    { slot: 'other', clip: 'c-change-over', at: 600, ms: 400, set: { 'layout.x': 800 } }
  ]
}
const u = 'u-m-pop-1'
const deck = {
  schemaVersion: FORMAT,
  title: 'Record',
  clips: [hop, over],
  moduleDefs: [pop],
  slides: [
    {
      id: 's1',
      components: [box('a', 'Box', 200), box('b', 'Other', 1200)],
      beats: [{ id: 'k1', items: [{ id: `${u}-0-a`, target: 'a', clip: 'c-enter-hop', at: 0, ms: 600, use: u }, { id: `${u}-1-b`, target: 'b', clip: 'c-change-over', at: 600, ms: 400, set: { 'layout.x': 800 }, use: u }] }],
      uses: [{ id: u, module: 'm-pop', slots: { object: ['a'], other: ['b'] }, knobs: {}, at: { beat: 'k1' } }]
    }
  ]
}
const dir = join(library, 'Record')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Record.scistage')
writeFileSync(file, JSON.stringify(deck))
const saved = () => JSON.parse(readFileSync(file, 'utf8'))
const savedUntil = (fn) => until(async () => fn(saved()), 4000)
const hopNow = () => saved().clips.find((c) => c.id === 'c-enter-hop')
const keyAt = (prop, at = 0.5) => hopNow().tracks.find((k) => k.prop === prop && !k.when)?.keys.find((k) => k.t === at)

const s = await launchApp({ SCISTAGE_STUDIO_IN_EDITOR: '1' }, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')
await win.setViewportSize({ width: 1600, height: 900 })
await win.waitForTimeout(400)
const bar = win.locator('.studio-modulebar')
const frame = win.locator('.studio-stage .record-frame')
const recLine = win.getByTestId('recording')
const keysButton = win.locator('.studio-tl-keys')
const undo = async () => { await win.keyboard.press('Control+z'); await win.waitForTimeout(300) }

await win.locator('main.canvas .comp[data-id="a"]').click()
await win.getByRole('tab', { name: 'Animation', exact: true }).click().catch(() => undefined)
await win.locator('.use-section', { hasText: 'Pop' }).getByRole('button', { name: 'Edit in Studio' }).click()
t.ok('the Studio opens on Pop, previewing slide 1', await until(() => bar.isVisible()))

/** Hold the playhead at a share of a bar, by the ruler. */
const holdAt = async (name, share) => {
  const b = await (name === 'Slide over' ? win.locator('.studio-bar').nth(1) : win.locator('.studio-bar', { hasText: name })).boundingBox()
  const r = await win.locator('.studio-tl-ruler').boundingBox()
  await win.mouse.click(b.x + b.width * share, r.y + r.height / 2)
  await win.waitForTimeout(400)
}
/** Where Box is drawn in the preview, in slide pixels. */
const place = () => win.evaluate(() => {
  const st = document.querySelector('.studio-stage .stage')
  const c = document.querySelector('.studio-stage .stage > .comp[data-id="a"]').getBoundingClientRect()
  const s0 = st.getBoundingClientRect()
  const k = s0.width / st.offsetWidth
  return [(c.x - s0.x) / k, (c.y - s0.y) / k, c.width / k, c.height / k]
})
const zoom = () => win.evaluate(() => { const st = document.querySelector('.studio-stage .stage'); return st.getBoundingClientRect().width / st.offsetWidth })

// ---- nothing to record until the keys of an effect are open ----
await win.locator('.studio-bar', { hasText: 'Hop in' }).click()
await holdAt('Hop in', 0.5)
t.equal('with an effect picked but its keys shut, there is no frame', [await frame.count(), await recLine.count()], [0, 0])
await keysButton.click()
t.ok('Keys open: the line over the keys says how far a change reaches', await until(async () => /Hop in plays only here\./.test(await win.locator('[data-testid="clip-reach"]').innerText())))
t.ok('with the keys open and the playhead inside the effect, the line under the preview says it is recording', await until(async () => /^Recording into Hop in · drag the dashed frame to write a key here$/.test((await recLine.innerText()).trim())))
t.ok('a dashed frame with the eight resize handles, as in Edit', await until(async () => (await frame.count()) === 1 && (await frame.locator('.handle').count()) === 8))
{
  const [f, obj] = [await frame.boundingBox(), await win.locator('.studio-stage .stage > .comp[data-id="a"]').boundingBox()]
  t.ok('the frame is around Box where it is at that moment', Math.abs(f.x - obj.x) < 2 && Math.abs(f.y - obj.y) < 2 && Math.abs(f.width - obj.width) < 2, JSON.stringify([f, obj]))
}

// ---- move: keys at the playhead, as offsets from where the object ends ----
{
  const was = await place()
  const z = await zoom()
  const f = await frame.boundingBox()
  await win.mouse.move(f.x + f.width / 2, f.y + f.height / 2); await win.mouse.down()
  await win.mouse.move(f.x + f.width / 2 + 30 * z, f.y + f.height / 2 + 20 * z, { steps: 3 }); await win.mouse.move(f.x + f.width / 2 + 60 * z, f.y + f.height / 2 + 45 * z, { steps: 3 }); await win.mouse.up()
  t.ok('move it: X and Y keys at 0.5, written from where Box ends (it comes in)', await savedUntil(() => { const [x, y] = [keyAt('x'), keyAt('y')]; return x && y && x.v.$to === true && Math.abs(x.v.add - 60) <= 2 && y.v.$to === true }), JSON.stringify(hopNow().tracks))
  // Halfway, Hop in has Box 40 below its place; moved 45 further down, so about 85.
  t.ok('Y counts from where Box was at that moment: about 40 + 45', Math.abs(keyAt('y').v.add - 85) <= 3, JSON.stringify(keyAt('y')))
  t.equal('the new X lane keeps the ends of a clip that brings an object in', hopNow().tracks.find((k) => k.prop === 'x').keys.filter((k) => k.t !== 0.5).map((k) => [k.t, JSON.stringify(k.v)]), [[0, '"$to"'], [1, '"$to"']])
  await win.waitForTimeout(400)
  const now = await place()
  t.ok('the preview draws Box where it was put: 60 to the right and 45 down', Math.abs(now[0] - was[0] - 60) < 3 && Math.abs(now[1] - was[1] - 45) < 3, JSON.stringify([was, now]))
  t.ok('the frame follows it', await until(async () => { const [fb, ob] = [await frame.boundingBox(), await win.locator('.studio-stage .stage > .comp[data-id="a"]').boundingBox()]; return Math.abs(fb.x - ob.x) < 2 && Math.abs(fb.y - ob.y) < 2 }))
}

// ---- a corner: width, height and place together; the far corner stays ----
{
  const before = await place()
  const xWas = keyAt('x').v.add
  const z = await zoom()
  const c = await frame.locator('.handle.h-nw').boundingBox()
  await win.mouse.move(c.x + c.width / 2, c.y + c.height / 2); await win.mouse.down()
  await win.mouse.move(c.x + c.width / 2 - 10 * z, c.y + c.height / 2 - 10 * z, { steps: 3 }); await win.mouse.move(c.x + c.width / 2 - 20 * z, c.y + c.height / 2 - 20 * z, { steps: 3 }); await win.mouse.up()
  t.ok('drag the top left corner: Width and Height keys 20 bigger, X 20 to the left', await savedUntil(() => { const [x, w, h] = [keyAt('x'), keyAt('w'), keyAt('h')]; return w && h && Math.abs(w.v.add - 20) <= 2 && Math.abs(h.v.add - 20) <= 2 && Math.abs(x.v.add - (xWas - 20)) <= 2 }), JSON.stringify(hopNow().tracks))
  await win.waitForTimeout(400)
  const after = await place()
  t.ok('the preview draws it 20 bigger each way with its bottom right corner where it was', Math.abs(after[2] - before[2] - 20) < 3 && Math.abs(after[3] - before[3] - 20) < 3 && Math.abs(after[0] + after[2] - before[0] - before[2]) < 3 && Math.abs(after[1] + after[3] - before[1] - before[3]) < 3, JSON.stringify([before, after]))
  t.equal('the module is untouched: recording changes the clip only', saved().moduleDefs[0].parts, pop.parts)
  await win.screenshot({ path: join(outputDir, 'a4c-record.png') })
  await undo()
  t.ok('one resize is one undo step', await savedUntil(() => keyAt('w') === undefined && keyAt('h') === undefined && Math.abs(keyAt('x').v.add - xWas) <= 0.1))
  await undo()
  t.ok('and one move is one undo step', await savedUntil(() => keyAt('x') === undefined && keyAt('y') === undefined && JSON.stringify(hopNow().tracks) === JSON.stringify(hop.tracks)))
}

// ---- Esc, or Ctrl+Z, in the middle of a drag cancels it: nothing is written ----
for (const key of ['Escape', 'Control+z']) {
  const before = JSON.stringify(hopNow().tracks)
  const f = await frame.boundingBox()
  await win.mouse.move(f.x + f.width / 2, f.y + f.height / 2); await win.mouse.down()
  await win.mouse.move(f.x + f.width / 2 + 40, f.y + f.height / 2 + 30, { steps: 4 })
  await win.keyboard.press(key)
  await win.mouse.move(f.x + f.width / 2 + 60, f.y + f.height / 2 + 40, { steps: 2 }); await win.mouse.up()
  await win.waitForTimeout(500)
  t.equal(`${key} during a drag: no key is written and nothing is undone`, JSON.stringify(hopNow().tracks), before)
  t.equal(`${key} during a drag: the Studio stays on Pop with Hop in picked`, [await bar.isVisible(), await frame.count()], [true, 1])
}

// ---- not while playing, not outside the effect ----
await win.locator('.studio-tl-rows').focus()
await win.keyboard.press(' ')
await win.waitForTimeout(80)
t.equal('while it plays there is no frame', await frame.count(), 0)
await until(async () => !(await win.getByRole('button', { name: /Pause/ }).isVisible().catch(() => false)), 3000)
await win.waitForTimeout(300)
t.equal('at the end of the module, outside Hop in, there is none either', [await frame.count(), await recLine.count()], [0, 0])

// ---- stand-ins: an entrance records, a Change does not, and says why ----
await bar.getByRole('radio', { name: 'Stand-ins' }).click()
await win.waitForTimeout(300)
await holdAt('Hop in', 0.5)
t.ok('on stand-ins, Hop in records into the stand-in', await until(async () => (await frame.count()) === 1 && /^Recording into Hop in/.test((await recLine.innerText()).trim())))
await win.locator('.studio-bar').nth(1).click()
await win.waitForTimeout(200)
await holdAt('Slide over', 0.5)
t.ok('the keys of Slide over are open', await until(async () => /Slide over plays only here\./.test(await win.locator('[data-testid="clip-reach"]').innerText())))
t.equal('a Change on stand-ins: no frame', await frame.count(), 0)
t.match('and the line under the preview says why, and what to choose', await win.getByTestId('recording-off').innerText(), /^Recording a Change needs a real slide\. Choose Slide 1 objects\.$/)
await win.screenshot({ path: join(outputDir, 'a4c-record-standins.png') })
await bar.getByRole('radio', { name: /Slide 1/ }).click()
await win.waitForTimeout(300)
await holdAt('Slide over', 0.5)
t.ok('on the slide, Slide over records', await until(async () => (await frame.count()) === 1 && /^Recording into Slide over/.test((await recLine.innerText()).trim())))

t.equal('no errors in the window', s.errors, [])
await s.close()
t.finish()

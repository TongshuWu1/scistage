// Clip timelines, part 3 (spec A2, section 3): inside a clip. A block of the timeline opens into lanes, one
// per property the clip animates, with its keys as diamonds. Keys are added, dragged in time and deleted.
// A built-in animation is never changed: the first change asks to make one's own version of it.
// Checked in the file that autosave writes and in what the slide show plays.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, FORMAT, launchApp, outputDir } from './helpers.mjs'

const t = checker('clip keys')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const shape = (id, name, x, y, w, h, text) => ({ id, name, type: 'shape', layout: { x, y, w, h }, props: { shape: 'roundRect', content: [{ type: 'p', runs: [{ text }] }] } })
const hop = { id: 'c-emphasis-1', name: 'Hop', kind: 'emphasis', ms: 600, ease: 'smooth', params: [], custom: true, tracks: [{ prop: 'y', keys: [{ t: 0, v: '$from' }, { t: 0.5, v: { $from: true, add: -40 } }, { t: 1, v: '$from' }] }] }
const deck = {
  schemaVersion: FORMAT,
  title: 'Keys',
  clips: [hop],
  slides: [
    {
      id: 'one',
      components: [shape('a', 'Agent', 300, 300, 300, 160, 'Agent'), shape('b', 'World', 1100, 300, 300, 160, 'World')],
      beats: [
        { id: 'click-1', items: [{ id: 'i1', target: 'a', clip: 'fly-in', ms: 1000 }, { id: 'i2', target: 'b', clip: 'fly-in', at: 200 }] },
        { id: 'click-2', items: [{ id: 'j1', target: 'a', clip: 'c-emphasis-1' }, { id: 'j2', target: 'b', clip: 'c-emphasis-1' }, { id: 'j3', target: 'b', clip: 'change', set: { 'layout.x': 1200 } }] }
      ]
    }
  ]
}
const dir = join(library, 'Keys')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Keys.scistage')
writeFileSync(file, JSON.stringify(deck))

// Editing inside an animation belongs to the Animation Studio and is hidden in the editor (cleanup C1.1); this suite turns it on.
const s = await launchApp({ SCISTAGE_STUDIO_IN_EDITOR: '1' }, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')
const read = () => JSON.parse(readFileSync(file, 'utf8'))
const item = (id) => read().slides[0].beats.flatMap((b) => b.items).find((x) => x.id === id)
const clip = (id) => read().clips.find((c) => c.id === id)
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
const chip = (n) => win.locator(`.step-chip[data-click="${n}"]`)
const block = (id) => win.locator(`.tl-block[data-item="${id}"]`)
// The lanes the open animation plays. (Lanes for the other choices of a knob are listed after them, dimmed.)
const laneNames = () => win.locator('.tl-name.lane:not(.dim):not(.fold) > span').allInnerTexts()
const otherLanes = () => win.locator('.tl-name.lane.dim').evaluateAll((els) => els.map((e) => `${e.querySelector('span').textContent} · ${e.querySelector('.tl-when')?.textContent ?? ''}`))
const tags = () => win.locator('.tl-name.lane:not(.dim):not(.fold) .tl-when').allInnerTexts()
const keys = (prop) => win.locator(`.tl-lane.keylane:not(.dim)[data-lane="${prop}"] .tl-key`).evaluateAll((els) => els.map((e) => [Number(e.dataset.t), e.classList.contains('locked') ? 'fixed' : 'free'].join(' ')))
const key = (prop, at) => win.locator(`.tl-lane.keylane:not(.dim)[data-lane="${prop}"] .tl-key[data-t="${at}"]`)
const crumb = () => win.getByTestId('timeline-clip').innerText().then((x) => x.replace(/\s+/g, ' ').trim())
/** A point of a lane, at a share of the clip's own time. */
const onLane = async (prop, share) => { const r = await win.locator(`.tl-lane.keylane:not(.dim)[data-lane="${prop}"] .tl-keyspan`).boundingBox(); return [r.x + r.width * share, r.y + r.height / 2] }
const xLane = (c) => c.tracks.find((x) => x.prop === 'x' && x.when?.is === 'left')

await chip(1).click(); await wait(150)
await win.locator('.step-timeline').click(); await wait(200)

// ============================================================ opening
t.equal('closed: no lanes', [await laneNames(), await win.getByTestId('timeline-clip').count()], [[], 0])
await block('i1').dblclick(); await wait(200)
t.equal('double-click a block: its row grows into the lanes this animation plays (it flies in from the left)', await laneNames(), ['Position X', 'Opacity'])
t.equal('the header says which clip is open, and that it is a built-in one', await crumb(), '› Fly in Built in Knobs · 2 Lane')
t.equal('the last key of a lane of an entrance is fixed (the object as it is on the slide), the first is free', [await keys('x'), await keys('opacity')], [['0 free', '1 fixed'], ['0 free', '1 fixed']])
t.ok('a fixed key says why', (await key('x', 1).getAttribute('title')).includes('ends as it is on the slide'))
{
  const [b, lane] = [await block('i1').boundingBox(), await win.locator('.tl-lane.keylane:not(.dim)[data-lane="x"] .tl-keyspan').boundingBox()]
  t.ok('the lanes are drawn on the clip\'s own time, inside the block\'s span', Math.abs(b.x - lane.x) < 1.5 && Math.abs(b.width - lane.width) < 1.5, JSON.stringify([b, lane]))
}
await key('x', 0).click(); await wait(100)
t.equal('a key is selected with a click', [await key('x', 0).getAttribute('aria-pressed'), await key('x', 0).getAttribute('aria-label')], ['true', 'Position X key at 0%: End − knob Distance'])

// ============================================================ a built-in clip is never changed
await win.mouse.dblclick(...(await onLane('x', 0.5))); await wait(200)
const ask = win.getByRole('dialog')
t.equal('double-click the lane of a built-in clip: it asks first', await ask.getByRole('heading').innerText(), 'Make your own version of Fly in?')
await win.screenshot({ path: join(outputDir, 'a2c-make-my-own.png') })
await ask.getByRole('button', { name: 'Cancel' }).click(); await wait(300)
t.equal('Cancel: nothing changed', [read().clips.length, item('i1').clip, await keys('x')], [1, 'fly-in', ['0 free', '1 fixed']])
await win.mouse.dblclick(...(await onLane('x', 0.5))); await wait(200)
await ask.getByRole('button', { name: 'Make my own' }).click()
t.ok('Make my own: a copy is saved in the presentation and this animation plays it', await until(() => item('i1').clip === 'c-enter-1'), String(item('i1').clip))
{
  const mine = clip('c-enter-1')
  t.equal('the copy is called "Fly in (mine)" and knows what it came from', [mine.name, mine.from, mine.kind, mine.custom], ['Fly in (mine)', 'fly-in', 'enter', true])
  t.equal('the key that was asked for is in it, as a copy of the key before it', xLane(mine).keys.map((k) => [k.t, JSON.stringify(k.v)]), [[0, '{"$to":true,"add":{"$param":"distance"},"times":-1}'], [0.5, '{"$to":true,"add":{"$param":"distance"},"times":-1}'], [1, '"$to"']])
  t.equal('the other animation still plays the built-in one', item('i2').clip, 'fly-in')
}
t.equal('the drawer shows the new key, selected, and the clip as one\'s own', [await keys('x'), await key('x', 0.5).getAttribute('aria-pressed'), await crumb()], [['0 free', '0.5 free', '1 fixed'], 'true', '› Fly in (mine) Used once · on slide 1 Knobs · 2 Lane Open in Studio'])
await undo()
t.ok('the copy and the key are one undo step', await until(() => read().clips.length === 1 && item('i1').clip === 'fly-in'), JSON.stringify([read().clips.length, item('i1').clip]))
await win.keyboard.press('Control+y')
t.ok('and come back with Redo', await until(() => item('i1').clip === 'c-enter-1' && xLane(clip('c-enter-1')).keys.length === 3))

// ============================================================ keys of one's own clip
{
  const from = await key('x', 0.5).boundingBox()
  const to = await onLane('x', 0.8)
  await win.mouse.move(from.x + from.width / 2, from.y + from.height / 2); await win.mouse.down()
  await win.mouse.move(to[0] - 20, to[1], { steps: 3 }); await win.mouse.move(to[0], to[1], { steps: 3 }); await win.mouse.up()
  t.ok('drag a key in time: it is at 80% of the clip now, with its value', await until(() => xLane(clip('c-enter-1')).keys.map((k) => k.t).join() === '0,0.8,1'), JSON.stringify(xLane(clip('c-enter-1')).keys))
  t.equal('no question this time: the clip is one\'s own', await ask.count(), 0)
  await undo()
  t.ok('the drag is one undo step', await until(() => xLane(clip('c-enter-1')).keys.map((k) => k.t).join() === '0,0.5,1'))
  await win.keyboard.press('Control+y')
  await until(() => xLane(clip('c-enter-1')).keys.map((k) => k.t).join() === '0,0.8,1')
}
{
  const end = await key('x', 1).boundingBox()
  await win.mouse.move(end.x + end.width / 2, end.y + end.height / 2); await win.mouse.down(); await win.mouse.move(end.x - 80, end.y, { steps: 4 }); await win.mouse.up(); await wait(400)
  t.equal('the first and last key of a lane stay where they are', xLane(clip('c-enter-1')).keys.map((k) => k.t), [0, 0.8, 1])
}
await key('x', 0.8).focus(); await win.keyboard.press('ArrowLeft')
t.ok('Left arrow on a key: a hundredth of the clip earlier', await until(() => xLane(clip('c-enter-1')).keys[1].t === 0.79), JSON.stringify(xLane(clip('c-enter-1')).keys))
await win.mouse.dblclick(...(await onLane('opacity', 0.3)))
t.ok('a new key between two numbers starts as what the lane is there', await until(() => { const k = clip('c-enter-1').tracks.find((x) => x.prop === 'opacity').keys; return k.length === 3 && k[1].t === 0.3 && k[1].v === 0.3 }), JSON.stringify(clip('c-enter-1').tracks.find((x) => x.prop === 'opacity')))
await key('opacity', 0.3).focus(); await win.keyboard.press('Delete')
t.ok('Delete takes the selected key away', await until(() => clip('c-enter-1').tracks.find((x) => x.prop === 'opacity').keys.length === 2))
// Copy and paste: the key lands halfway to the next one while the playhead is not inside the clip, with its value.
await key('opacity', 0).focus(); await win.keyboard.press('Control+c')
await win.keyboard.press('Control+v')
t.ok('Ctrl+C and Ctrl+V on a key: a copy of it, halfway to the next key', await until(() => { const k = clip('c-enter-1').tracks.find((x) => x.prop === 'opacity').keys; return k.length === 3 && k[1].t === 0.5 && k[1].v === 0 }), JSON.stringify(clip('c-enter-1').tracks.find((x) => x.prop === 'opacity').keys))
t.equal('nothing was pasted on the slide', read().slides[0].components.length, 2)
await key('x', 0.79).focus(); await win.keyboard.press('Control+v'); await wait(400)
t.equal('a key is only pasted into a lane of the same property', xLane(clip('c-enter-1')).keys.length, 3)
await key('opacity', 0.5).focus(); await win.keyboard.press('Delete')
await until(() => clip('c-enter-1').tracks.find((x) => x.prop === 'opacity').keys.length === 2)
await key('opacity', 1).focus(); await win.keyboard.press('Delete'); await wait(400)
t.equal('but never the first or last key of a lane', clip('c-enter-1').tracks.find((x) => x.prop === 'opacity').keys.length, 2)

// ============================================================ the key panel
await key('x', 0.79).click(); await wait(150)
const panel = win.getByRole('complementary', { name: 'Selected key' })
const xKey = (at) => xLane(clip('c-enter-1')).keys.find((k) => k.t === at)
t.equal('a selected key has a panel at the right of the drawer: its lane and its moment', (await panel.locator('.tl-kp-title').innerText()).replace(/\s+/g, ' '), 'Position X 79% of the clip')
const form = panel.getByLabel('Value of the Position X key')
const knobOfKey = panel.getByLabel('Knob for the Position X key')
t.equal('a value that follows a knob is shown as the kind of value it is, with its knob and how many times the knob', [await form.inputValue(), await form.locator('option').allInnerTexts(), await knobOfKey.inputValue(), await knobOfKey.locator('option').allInnerTexts(), await panel.getByLabel('Times the knob, for the Position X key').inputValue()], ['toAdd', ['As before', 'As on the slide', 'Before, plus', 'On the slide, plus', 'Exactly'], 'distance', ['None', 'Distance'], '-1'])
const distance = clip('c-enter-1').params.find((p) => p.name === 'distance').default
await knobOfKey.selectOption('')
t.ok('take the knob away: the key keeps what the knob gave by itself, as a plain offset', await until(() => JSON.stringify(xKey(0.79).v) === JSON.stringify({ $to: true, add: -distance })), JSON.stringify(xKey(0.79)))
const plus = panel.getByLabel('Plus of the Position X key')
await plus.fill('-120'); await plus.press('Enter')
t.ok('type the offset: 120 px to the left of where the object ends', await until(() => JSON.stringify(xKey(0.79).v) === '{"$to":true,"add":-120}'), JSON.stringify(xKey(0.79)))
await undo()
t.ok('a typed value is one undo step', await until(() => JSON.stringify(xKey(0.79).v) === JSON.stringify({ $to: true, add: -distance })), JSON.stringify(xKey(0.79)))
await win.keyboard.press('Control+y')
await until(() => JSON.stringify(xKey(0.79).v) === '{"$to":true,"add":-120}')
await wait(150)
t.equal('the key says its value', await key('x', 0.79).getAttribute('aria-label'), 'Position X key at 79%: End − 120')
const curve = panel.getByRole('radiogroup', { name: 'Curve from the Position X key to the next' })
t.equal('the curve to the next key starts as the animation\'s own', [await curve.locator('.prop-curve.on').getAttribute('aria-label'), xKey(0.79).ease], ['Slow down', undefined])
await curve.getByRole('radio', { name: 'Bounce' }).click()
t.ok('pick a curve for the stretch after this key', await until(() => xKey(0.79).ease === 'bounce'), JSON.stringify(xKey(0.79)))
await panel.getByRole('button', { name: 'Use the animation’s curve' }).click()
t.ok('and give it back to the animation\'s curve', await until(() => xKey(0.79).ease === undefined && JSON.stringify(xKey(0.79).v) === '{"$to":true,"add":-120}'), JSON.stringify(xKey(0.79)))
await key('x', 1).click(); await wait(150)
t.equal('a fixed key: the panel says what it is and why, with nothing to change', [(await panel.getByTestId('key-fixed').innerText()).startsWith('As on the slide. This key is fixed: an object that comes in ends as it is on the slide.'), await panel.locator('select').count(), await panel.getByRole('radiogroup').count(), await panel.getByRole('button', { name: 'Delete key' }).count()], [true, 0, 0, 0])
await key('opacity', 0).click(); await wait(150)
const seeThrough = panel.getByLabel('Value of the Opacity key')
t.equal('the first key of the fade is a plain number', [await seeThrough.inputValue(), await seeThrough.locator('option').allInnerTexts()], ['number', ['Exactly', 'As before', 'As on the slide']])
{
  const field = panel.getByLabel('Amount of the Opacity key')
  await field.fill('0.4'); await field.press('Enter')
  t.ok('type a number: the object starts at 40% opacity', await until(() => clip('c-enter-1').tracks.find((x) => x.prop === 'opacity').keys[0].v === 0.4), JSON.stringify(clip('c-enter-1').tracks.find((x) => x.prop === 'opacity').keys))
}
// A built-in clip is copied first here too.
await block('i2').dblclick(); await wait(200)
await key('opacity', 0).click(); await wait(150)
await panel.getByLabel('Value of the Opacity key').selectOption('from'); await wait(200)
t.equal('a change in the panel to a built-in clip asks the same question', await ask.getByRole('heading').innerText(), 'Make your own version of Fly in?')
await ask.getByRole('button', { name: 'Cancel' }).click(); await wait(300)
t.equal('Cancel: World still plays the built-in Fly in', [item('i2').clip, read().clips.length], ['fly-in', 2])
await block('i1').dblclick(); await wait(200)
await key('x', 0.79).click(); await wait(150)
{
  // The small bar over the selection never lies on its own object, also when the slide shrank with the drawer.
  await wait(300)
  const lies = await win.evaluate(() => {
    const bar = document.querySelector('.mini-toolbar')
    if (!bar || getComputedStyle(bar).visibility === 'hidden') return 'hidden'
    const [b, o] = [bar.getBoundingClientRect(), document.querySelector('main.canvas .overlay .selection').getBoundingClientRect()]
    return b.left < o.right && b.right > o.left && b.top < o.bottom && b.bottom > o.top ? 'on its object' : 'clear'
  })
  t.ok('with a key selected the mini toolbar is clear of its object, or out of the way', lies === 'clear' || lies === 'hidden', lies)
  const k0 = await key('x', 0).boundingBox()
  const names = await win.locator('.tl-names').boundingBox()
  t.ok('a key at the very start of the click is in full view, not under the names', k0.x >= names.x + names.width, JSON.stringify([k0, names]))
}
await win.screenshot({ path: join(outputDir, 'a2c-open-clip.png') })
await block('i1').focus(); await win.keyboard.press('Enter'); await wait(150)
t.equal('Enter on the block closes the clip', [await laneNames(), await win.getByTestId('timeline-clip').count()], [[], 0])

// ============================================================ a clip used by several animations
await chip(2).click(); await wait(200)
await block('j1').focus(); await win.keyboard.press('Enter'); await wait(200)
t.equal('Enter opens it too. A clip of one\'s own says how often it is used', [await laneNames(), await crumb()], [['Position Y'], '› Hop Used 2 times · on slide 1 Knobs Lane Make separate copy Open in Studio'])
t.equal('an emphasis starts and ends as the object is: both ends are fixed', await keys('y'), ['0 fixed', '0.5 free', '1 fixed'])
{
  const from = await key('y', 0.5).boundingBox()
  const to = await onLane('y', 0.25)
  await win.mouse.move(from.x + from.width / 2, from.y + from.height / 2); await win.mouse.down(); await win.mouse.move(to[0] + 10, to[1], { steps: 3 }); await win.mouse.move(to[0], to[1], { steps: 3 }); await win.mouse.up()
  t.ok('a change to a linked clip changes it for every animation that plays it', await until(() => clip('c-emphasis-1').tracks[0].keys[1].t === 0.25 && item('j1').clip === 'c-emphasis-1' && item('j2').clip === 'c-emphasis-1'), JSON.stringify(clip('c-emphasis-1').tracks[0].keys))
}
await win.getByRole('button', { name: 'Make separate copy' }).click()
t.ok('Make separate copy: this animation gets a clip of its own, the other keeps the first', await until(() => item('j1').clip === 'c-emphasis-2' && item('j2').clip === 'c-emphasis-1'), JSON.stringify([item('j1').clip, item('j2').clip]))
t.equal('the copy is used once, so the button is gone', await crumb(), '› Hop copy Used once · on slide 1 Knobs Lane Open in Studio')
await block('j3').dblclick(); await wait(200)
t.equal('a plain Change shows a lane for what it changes on this object (the World moves right), with both ends fixed', [await laneNames(), await keys('x'), await crumb()], [['Position X'], ['0 fixed', '1 fixed'], '› Change Built in Knobs Lane'])
await block('j3').dblclick(); await wait(150)

// ============================================================ recording at the playhead
// Hop (the copy the Agent plays on click 2): hold the playhead at 75% of it and move the Agent there.
{
  await block('j1').dblclick(); await wait(200)
  const hopCopy = () => clip('c-emphasis-2')
  const ruler = await win.locator('.tl-ticks').boundingBox()
  const b = await block('j1').boundingBox()
  await win.mouse.click(b.x + b.width * 0.75, ruler.y + ruler.height / 2); await wait(400)
  t.equal('with a clip open and the playhead inside it, the slide says it is recording', [await win.getByTestId('recording').innerText(), await win.locator('.rec-dot').count()], ['Recording into Hop copy', 1])
  const frame = win.locator('.record-frame')
  /** Where the Agent is drawn, in slide pixels: the slide gets smaller when the drawer grows. */
  const place = () => win.evaluate(() => { const [c, st] = [document.querySelector('main.canvas .stage > .comp[data-id="a"]').getBoundingClientRect(), document.querySelector('main.canvas .stage').getBoundingClientRect()]; const k = st.width / document.querySelector('main.canvas .stage').offsetWidth; return [(c.x - st.x) / k, (c.y - st.y) / k] })
  const was = await place()
  const [f, agent] = [await frame.boundingBox(), await win.locator('main.canvas .stage > .comp[data-id="a"]').boundingBox()]
  t.ok('a dashed frame is around the object where it is at that moment', Math.abs(f.x - agent.x) < 2 && Math.abs(f.y - agent.y) < 2 && Math.abs(f.width - agent.width) < 2, JSON.stringify([f, agent]))
  const scale = agent.width / 300
  await win.mouse.move(f.x + f.width / 2, f.y + f.height / 2); await win.mouse.down()
  await win.mouse.move(f.x + f.width / 2 + 30 * scale, f.y + f.height / 2 + 10, { steps: 3 }); await win.mouse.move(f.x + f.width / 2 + 60 * scale, f.y + f.height / 2 + 45 * scale, { steps: 3 }); await win.mouse.up()
  t.ok('move it: keys are written at the playhead, relative to where the object starts', await until(() => { const c = hopCopy(); const [x, y] = ['x', 'y'].map((p) => c.tracks.find((k) => k.prop === p)?.keys.find((k) => k.t === 0.75)); return x && y && x.v.$from === true && Math.abs(x.v.add - 60) <= 2 && y.v.$from === true }), JSON.stringify(hopCopy().tracks))
  const yKey = hopCopy().tracks.find((k) => k.prop === 'y').keys.find((k) => k.t === 0.75)
  // Hop lifts by 40 at 25% and is back at 100%; at 75% the object is somewhere above its place, and was moved 45 down from there.
  t.ok('the offset counts from where the object was at that moment, not from its place on the slide', yKey.v.add > 5 && yKey.v.add < 45, JSON.stringify(yKey))
  t.equal('the new lane has the fixed ends of an emphasis, so the slide after the click is unchanged', hopCopy().tracks.find((k) => k.prop === 'x').keys.map((k) => [k.t, JSON.stringify(k.v)]).filter(([at]) => at !== 0.75), [[0, '"$from"'], [1, '"$from"']])
  t.equal('the drawer shows the new lane and its key', [await laneNames(), await keys('x')], [['Position Y', 'Position X'], ['0 fixed', '0.75 free', '1 fixed']])
  await wait(400)
  const now = await place()
  t.ok('the slide shows the object where it was put: 60 to the right and 45 down', Math.abs(now[0] - was[0] - 60) < 3 && Math.abs(now[1] - was[1] - 45) < 3, JSON.stringify([was, now]))
  // Resize it there: the handle on the right edge, 40 wider.
  const size = () => win.evaluate(() => { const c = getComputedStyle(document.querySelector('main.canvas .stage > .comp[data-id="a"]')); return [parseFloat(c.width), parseFloat(c.height)] })
  const key = (prop) => hopCopy().tracks.find((k) => k.prop === prop)?.keys.find((k) => k.t === 0.75)
  const [sizeWas, xWas] = [await size(), key('x').v.add]
  t.equal('the frame has eight resize handles', await frame.locator('.handle').count(), 8)
  // The drawer grew by a lane, so the slide is drawn smaller than it was for the move.
  const zoom = () => win.evaluate(() => { const st = document.querySelector('main.canvas .stage'); return st.getBoundingClientRect().width / st.offsetWidth })
  let z = await zoom()
  const east = await frame.locator('.handle.h-e').boundingBox()
  await win.mouse.move(east.x + east.width / 2, east.y + east.height / 2); await win.mouse.down()
  await win.mouse.move(east.x + east.width / 2 + 20 * z, east.y + east.height / 2 + 9, { steps: 3 }); await win.mouse.move(east.x + east.width / 2 + 40 * z, east.y + east.height / 2 + 15, { steps: 3 }); await win.mouse.up()
  t.ok('drag the right handle: a Width key at the playhead, as so much more than the object starts with', await until(() => { const w = key('w'); return w && w.v.$from === true && Math.abs(w.v.add - 40) <= 2 }), JSON.stringify(hopCopy().tracks))
  t.equal('only the width changed: no Height lane, and the place keys are as they were', [key('h') === undefined, key('x').v.add, await laneNames()], [true, xWas, ['Position Y', 'Position X', 'Width']])
  t.equal('the Width lane has the fixed ends of an emphasis', hopCopy().tracks.find((k) => k.prop === 'w').keys.map((k) => [k.t, JSON.stringify(k.v)]).filter(([at]) => at !== 0.75), [[0, '"$from"'], [1, '"$from"']])
  await wait(400)
  const [sizeNow, placeNow] = [await size(), await place()]
  t.ok('the slide shows it 40 wider, with its left edge where it was', Math.abs(sizeNow[0] - sizeWas[0] - 40) < 3 && sizeNow[1] === sizeWas[1] && Math.abs(placeNow[0] - now[0]) < 2, JSON.stringify([sizeWas, sizeNow, now, placeNow]))
  // The top left corner, 20 up and 20 to the left: bigger both ways, and the far corner stays.
  z = await zoom()
  const corner = await frame.locator('.handle.h-nw').boundingBox()
  await win.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2); await win.mouse.down()
  await win.mouse.move(corner.x + corner.width / 2 - 10 * z, corner.y + corner.height / 2 - 10 * z, { steps: 3 }); await win.mouse.move(corner.x + corner.width / 2 - 20 * z, corner.y + corner.height / 2 - 20 * z, { steps: 3 }); await win.mouse.up()
  t.ok('drag a corner: width, height and place get keys together', await until(() => { const [x, w, h] = [key('x'), key('w'), key('h')]; return h && Math.abs(h.v.add - 20) <= 2 && Math.abs(w.v.add - 60) <= 3 && Math.abs(x.v.add - (xWas - 20)) <= 2 }), JSON.stringify(hopCopy().tracks))
  await wait(400)
  const [sizeEnd, placeEnd] = [await size(), await place()]
  t.ok('the slide shows it: 20 bigger each way, moved 20 up and left, so its bottom right corner stayed', Math.abs(sizeEnd[0] - sizeNow[0] - 20) < 3 && Math.abs(sizeEnd[1] - sizeNow[1] - 20) < 3 && Math.abs(placeEnd[0] + sizeEnd[0] - placeNow[0] - sizeNow[0]) < 3 && Math.abs(placeEnd[1] + sizeEnd[1] - placeNow[1] - sizeNow[1]) < 3, JSON.stringify([sizeNow, sizeEnd, placeNow, placeEnd]))
  await win.screenshot({ path: join(outputDir, 'a2c-recording.png') })
  await undo()
  t.ok('one resize is one undo step', await until(() => key('h') === undefined && Math.abs(key('w').v.add - 40) <= 2), JSON.stringify(hopCopy().tracks))
  await undo()
  t.ok('and the one before it is the next', await until(() => key('w') === undefined && key('x') !== undefined), JSON.stringify(hopCopy().tracks))
  await undo()
  t.ok('one move is one undo step', await until(() => hopCopy().tracks.length === 1 && hopCopy().tracks[0].keys.length === 3), JSON.stringify(hopCopy().tracks))
  await win.keyboard.press('Escape'); await wait(200)
  t.equal('Esc closes the clip and stops recording; the moment is still held', [await laneNames(), await win.getByTestId('recording').count(), await win.locator('.held-chip').count()], [[], 0, 1])
  await win.keyboard.press('Escape'); await wait(200)
  t.equal('Esc again goes back to editing', await win.locator('.held-chip').count(), 0)
}
await chip(1).click(); await wait(200)
{
  await block('i2').dblclick(); await wait(200)
  const ruler = await win.locator('.tl-ticks').boundingBox()
  const b = await block('i2').boundingBox()
  await win.mouse.click(b.x + b.width * 0.5, ruler.y + ruler.height / 2); await wait(400)
  const f = await win.locator('.record-frame').boundingBox()
  await win.mouse.move(f.x + f.width / 2, f.y + f.height / 2); await win.mouse.down(); await win.mouse.move(f.x + f.width / 2, f.y + f.height / 2 - 20, { steps: 3 }); await win.mouse.move(f.x + f.width / 2, f.y + f.height / 2 - 40, { steps: 3 }); await win.mouse.up(); await wait(300)
  t.equal('recording into a built-in clip asks to make one\'s own first', await ask.getByRole('heading').innerText(), 'Make your own version of Fly in?')
  await ask.getByRole('button', { name: 'Make my own' }).click()
  t.ok('then the key is in the copy: the end place plus an offset, at half of the clip', await until(() => { const c = clip(item('i2').clip); const y = c?.tracks.find((k) => k.prop === 'y' && k.when?.param === 'direction' && k.when.is === 'left')?.keys.find((k) => k.t === 0.5); return c?.custom && y && y.v.$to === true && y.v.add < -20 }), JSON.stringify(clip(item('i2').clip)?.tracks))
  await win.keyboard.press('Escape'); await wait(150); await win.keyboard.press('Escape'); await wait(150)
}

// ============================================================ knobs
// Hop copy (the Agent's, on click 2) gets a Height knob; the key at its top follows it.
await chip(2).click(); await wait(200)
{
  const hopCopy = () => clip('c-emphasis-2')
  await block('j1').dblclick(); await wait(200)
  const knobsButton = win.getByTestId('timeline-clip').getByRole('button', { name: /^Knobs/ })
  t.equal('an open clip has a Knobs button', [await knobsButton.innerText(), await knobsButton.getAttribute('aria-expanded')], ['Knobs', 'false'])
  await knobsButton.click(); await wait(150)
  const knobs = win.getByRole('complementary', { name: 'Knobs' })
  t.ok('it opens the list of knobs, which says what a knob is while there is none', (await knobs.locator('.tl-kp-note').innerText()).startsWith('A knob is a value that each use of this animation sets for itself'))
  await knobs.getByRole('button', { name: 'Number knob' }).click()
  t.ok('add a number knob', await until(() => JSON.stringify(hopCopy().params) === JSON.stringify([{ name: 'amount', label: 'Amount', type: 'number', default: 40 }])), JSON.stringify(hopCopy().params))
  await knobs.getByLabel('Name of the knob Amount').fill('Height')
  t.ok('name it: the name people see changes, the one keys use stays', await until(() => hopCopy().params[0].label === 'Height' && hopCopy().params[0].name === 'amount'), JSON.stringify(hopCopy().params))
  const starts = knobs.getByLabel('What the knob Height starts as')
  await starts.fill('60'); await starts.press('Enter')
  t.ok('what it starts as', await until(() => hopCopy().params[0].default === 60), JSON.stringify(hopCopy().params))
  t.equal('the button counts the knobs', await knobsButton.innerText(), 'Knobs · 1')
  // The key at the top of the hop: 40 above where the object starts.
  const top = hopCopy().tracks.find((k) => k.prop === 'y').keys.find((k) => typeof k.v === 'object')
  t.equal('the hop\'s top key is a plain offset so far', top.v, { $from: true, add: -40 })
  await key('y', top.t).click(); await wait(150)
  const keyPanel = win.getByRole('complementary', { name: 'Selected key' })
  const pick = keyPanel.getByLabel('Knob for the Position Y key')
  t.equal('a key with an offset can follow a number knob', [await pick.inputValue(), await pick.locator('option').allInnerTexts(), await win.getByRole('complementary', { name: 'Knobs' }).count()], ['', ['None', 'Height'], 0])
  await pick.selectOption('amount')
  const topKey = () => hopCopy().tracks.find((k) => k.prop === 'y').keys.find((k) => k.t === top.t)
  t.ok('pick the knob: the key is the start minus the knob (it went up, so the knob counts −1 times)', await until(() => JSON.stringify(topKey().v) === JSON.stringify({ $from: true, add: { $param: 'amount' }, times: -1 })), JSON.stringify(topKey()))
  t.equal('the key says so', await key('y', top.t).getAttribute('aria-label'), `Position Y key at ${Math.round(top.t * 100)}%: Start − knob Height`)
  await wait(200)
  t.equal('the panel says in one short line what the key follows', await keyPanel.locator('.tl-kp-note').first().innerText(), 'Start − Height (set per use in the Animation tab)')
  {
    // The curves of the stretch to the next key are in view without scrolling (the Delete button below them may need it).
    const [whole, row] = [await keyPanel.boundingBox(), await keyPanel.getByRole('radiogroup', { name: 'Curve from the Position Y key to the next' }).locator('.prop-curve').first().boundingBox()]
    t.ok('and the curve row is still in view without scrolling', row.y + row.height <= whole.y + whole.height, JSON.stringify([whole, row]))
  }
  await win.screenshot({ path: join(outputDir, 'a2c-knob-key.png') })
  await knobsButton.click(); await wait(150)
  const del = knobs.getByRole('button', { name: 'Delete the knob Height' })
  t.equal('a knob that a key follows cannot be deleted, and says why', [await del.isDisabled(), await knobs.locator('.tl-knob .tl-kp-note').innerText()], [true, 'Used by 1 key.'])
  await win.screenshot({ path: join(outputDir, 'a2c-knobs.png') })
  // Each use sets the knob for itself, in the Animation tab.
  await win.getByRole('tab', { name: 'Animation', exact: true }).click(); await wait(150)
  await win.getByRole('button', { name: 'Show the details of Agent, Hop copy' }).click(); await wait(150)
  const effect = win.getByLabel('Effect of Agent', { exact: true })
  t.equal('the Effect list names the animation of one\'s own, and offers the presentation\'s own ones of that kind under "My animations"', [await effect.evaluate((x) => x.selectedOptions[0].textContent), await effect.locator('optgroup[label="My animations"] option').allInnerTexts()], ['Hop copy', ['Hop', 'Hop copy']])
  const height = win.getByLabel('Height of Agent', { exact: true })
  t.equal('the Animation tab shows the knob for this use, with what it starts as', await height.inputValue(), '60')
  await height.fill('90'); await height.press('Enter')
  t.ok('set it for this use', await until(() => item('j1').params?.amount === 90), JSON.stringify(item('j1')))
}

// ============================================================ a new lane
// Hop copy is still open (the Agent's, on click 2): it gets a Turn lane.
{
  const hopCopy = () => clip('c-emphasis-2')
  await win.getByRole('tab', { name: 'Animation', exact: true }).click().catch(() => {})
  const laneButton = win.getByTestId('timeline-clip').getByRole('button', { name: 'Lane', exact: true })
  await laneButton.click(); await wait(150)
  t.equal('"Lane" lists what the animation does not animate yet', await win.locator('.context-menu [role="menuitem"]').allInnerTexts(), ['Position X', 'Width', 'Height', 'Size', 'Turn', 'Opacity', 'Fill', 'Text color', 'Outline'])
  await win.getByRole('menuitem', { name: 'Turn', exact: true }).click()
  t.ok('pick Turn: the clip has a Turn lane whose two ends are the object as it is', await until(() => JSON.stringify(hopCopy().tracks.find((k) => k.prop === 'rotate')?.keys) === JSON.stringify([{ t: 0, v: '$from' }, { t: 1, v: '$from' }])), JSON.stringify(hopCopy().tracks))
  t.equal('the drawer shows it, with its fixed ends', [await laneNames(), await keys('rotate')], [['Position Y', 'Turn'], ['0 fixed', '1 fixed']])
  await win.mouse.dblclick(...(await onLane('rotate', 0.5))); await wait(200)
  t.ok('double-click the new lane: a key at half of the clip, as the object is so far', await until(() => { const k = hopCopy().tracks.find((x) => x.prop === 'rotate').keys; return k.length === 3 && k[1].t === 0.5 }), JSON.stringify(hopCopy().tracks))
  const turnPanel = win.getByRole('complementary', { name: 'Selected key' })
  await turnPanel.getByLabel('Value of the Turn key').selectOption('fromAdd')
  const plusTurn = turnPanel.getByLabel('Plus of the Turn key')
  await plusTurn.fill('15'); await plusTurn.press('Enter')
  t.ok('give it a value: 15 degrees more than the object has', await until(() => JSON.stringify(hopCopy().tracks.find((x) => x.prop === 'rotate').keys[1].v) === '{"$from":true,"add":15}'), JSON.stringify(hopCopy().tracks))
  await win.screenshot({ path: join(outputDir, 'a2d-lane.png') })
  await laneButton.click(); await wait(150)
  t.ok('Turn is no longer offered', !(await win.locator('.context-menu [role="menuitem"]').allInnerTexts()).includes('Turn'))
  await win.keyboard.press('Escape'); await wait(100)
}

// ============================================================ a new name
// Hop copy is renamed from the header; the name must be one no other animation has.
{
  const head = win.getByTestId('timeline-clip')
  await win.getByRole('tab', { name: 'Animation', exact: true }).click().catch(() => {})
  // The build list's rows have two lines (object, effect): both fit inside the row, selected or not.
  const rows = await win.locator('.ord').evaluateAll((all) => all.map((r) => { const [row, lines] = [r.getBoundingClientRect(), r.querySelector('.ord-lines').getBoundingClientRect()]; return { sel: r.classList.contains('sel'), fits: lines.top >= row.top && lines.bottom <= row.bottom, row: row.height, lines: lines.height } }))
  t.ok('both lines of every build list row fit inside the row, the selected one too', rows.length >= 2 && rows.some((r) => r.sel) && rows.every((r) => r.fits), JSON.stringify(rows))
  await head.getByRole('button', { name: 'Rename the animation Hop copy' }).click()
  const box = head.getByLabel('Name of the animation')
  t.equal('click the name in the header: it can be typed over', await box.inputValue(), 'Hop copy')
  await box.fill('Hop'); await wait(100)
  t.equal('a name another animation has is refused, and says so', [await box.getAttribute('aria-invalid'), await head.locator('.tl-crumb-problem').innerText()], ['true', 'Another animation is already called that.'])
  await box.press('Enter'); await wait(150)
  t.equal('Enter does not take it', [clip('c-emphasis-2').name, await box.count()], ['Hop copy', 1])
  await box.fill('Pulse'); await wait(100)
  t.equal('the name of a built-in animation is refused too', await box.getAttribute('aria-invalid'), 'true')
  await box.press('Escape'); await wait(150)
  t.equal('Esc leaves the name as it was', [clip('c-emphasis-2').name, await box.count()], ['Hop copy', 0])
  await head.getByRole('button', { name: 'Rename the animation Hop copy' }).click()
  await box.fill('  Big hop '); await box.press('Enter')
  t.ok('a new name is taken with Enter, without the spaces around it', await until(() => clip('c-emphasis-2').name === 'Big hop'), clip('c-emphasis-2').name)
  await wait(150)
  const effect = win.getByLabel('Effect of Agent', { exact: true })
  t.equal('the new name shows at once in the header, on the block, in the build list and in the Effect list', [(await crumb()).startsWith('› Big hop Used once'), await win.locator('.tl-block .tl-label').first().innerText(), await win.locator('.ord.sel .ord-clip').innerText(), await effect.evaluate((x) => x.selectedOptions[0].textContent)], [true, 'Big hop', 'Big hop', 'Big hop'])
  await win.screenshot({ path: join(outputDir, 'a2d-rename.png') })
  await win.keyboard.press('Control+z')
  t.ok('renaming is one undo step', await until(() => clip('c-emphasis-2').name === 'Hop copy'))
  await win.keyboard.press('Control+y')
  await until(() => clip('c-emphasis-2').name === 'Big hop')
}

// ============================================================ lanes for a plain Change
// The World's move on click 2 is a plain Change. A key in its lane makes an own animation of it with that lane.
{
  await block('j3').dblclick(); await wait(200)
  t.equal('open the Change: its lane, and nothing saved for it yet', [await laneNames(), read().clips.filter((c) => c.kind === 'change').length], [['Position X'], 0])
  await win.mouse.dblclick(...(await onLane('x', 0.7))); await wait(200)
  t.equal('a key is asked for: it asks to make an own version of Change first', await ask.locator('h2, .dialog-title').first().innerText(), 'Make your own version of Change?')
  await ask.getByRole('button', { name: 'Make my own' }).click()
  const mine = () => clip('c-change-1')
  t.ok('Make my own: the copy has the lane the drawer showed, with the new key part of the way', await until(() => item('j3').clip === 'c-change-1' && JSON.stringify(mine().tracks) === JSON.stringify([{ prop: 'x', keys: [{ t: 0, v: '$from' }, { t: 0.7, v: { $mix: 0.7 } }, { t: 1, v: '$to' }] }])), JSON.stringify([item('j3')?.clip, mine()?.tracks]))
  await wait(150)
  t.equal('the drawer shows it as one\'s own', [await keys('x'), await crumb()], [['0 fixed', '0.7 free', '1 fixed'], '› Change (mine) Used once · on slide 1 Knobs Lane Open in Studio'])
  const panel = win.getByRole('complementary', { name: 'Selected key' })
  t.equal('the new key is "Part of the way"', await panel.getByLabel('Value of the Position X key').inputValue(), 'mix')
  const share = panel.getByLabel('Part of the Position X key')
  await share.fill('110'); await share.press('Enter')
  t.ok('110%: a little past where the move ends, then back', await until(() => JSON.stringify(mine().tracks[0].keys[1].v) === '{"$mix":1.1}'), JSON.stringify(mine().tracks))
  await win.screenshot({ path: join(outputDir, 'a2d-change-lanes.png') })
  await undo()
  t.ok('Undo takes the 110% back: a typed value is one undo step', await until(() => JSON.stringify(mine()?.tracks[0].keys[1].v) === '{"$mix":0.7}'), JSON.stringify(mine()?.tracks))
  await undo()
  t.ok('the copy and its first key are one undo step', await until(() => item('j3').clip === 'change' && !clip('c-change-1')), JSON.stringify(item('j3')))
  await win.keyboard.press('Control+y'); await until(() => item('j3').clip === 'c-change-1')
  await win.keyboard.press('Control+y'); await until(() => JSON.stringify(mine()?.tracks[0].keys[1].v) === '{"$mix":1.1}')
}

// ============================================================ choice knobs: lanes that play for one choice
{
  const head = win.getByTestId('timeline-clip')
  const menu = () => win.locator('.context-menu [role="menuitem"]').allInnerTexts().then((all) => all.map((x) => x.trim()))
  const bigHop = () => clip('c-emphasis-2')
  // A clip with a choice: the World's own Fly in, from the left. Its Position Y lane was recorded above, beside the
  // lanes Fly in has for "top" and "bottom", so it is the lane for "left". The lanes for the other directions are dimmed.
  await chip(1).click(); await wait(150)
  await block('i2').dblclick(); await wait(200)
  t.equal('a clip with a choice knob: the lanes this animation plays, each with a tag that says when it plays', [await laneNames(), await tags()], [['Position X', 'Opacity', 'Position Y'], ['From the left', 'Always', 'From the left']])
  t.equal('the lanes of the other choices are listed after them, dimmed', [await otherLanes(), await win.locator('.tl-lane.keylane.dim').count()], [['Position X · From the right', 'Position Y · From the top', 'Position Y · From the bottom'], 3])
  await win.screenshot({ path: join(outputDir, 'a2d-choice-lanes.png') })
  // More than three dimmed lanes fold under one row.
  await head.getByRole('button', { name: 'Lane', exact: true }).click(); await wait(150)
  await win.getByRole('menuitem', { name: 'Position X · From the top' }).click()
  t.ok('"+ Lane" adds a Position X lane for "From the top"', await until(() => clip(item('i2').clip).tracks.some((x) => x.prop === 'x' && x.when?.is === 'top')), JSON.stringify(clip(item('i2').clip).tracks.map((x) => [x.prop, x.when?.is])))
  await wait(150)
  const fold = win.locator('.tl-name.lane.fold')
  t.equal('with four lanes for other choices they fold under one row, closed', [await fold.innerText(), await fold.getAttribute('aria-expanded'), await otherLanes(), await laneNames()], ['Other choices (4)', 'false', [], ['Position X', 'Opacity', 'Position Y']])
  await fold.click(); await wait(150)
  t.equal('the row opens in place', [await fold.getAttribute('aria-expanded'), await otherLanes()], ['true', ['Position X · From the right', 'Position Y · From the top', 'Position Y · From the bottom', 'Position X · From the top']])
  await win.screenshot({ path: join(outputDir, 'a2d-choice-fold.png') })
  await block('i2').dblclick(); await wait(150)
  // An own animation gets a choice knob.
  await chip(2).click(); await wait(150)
  await block('j1').dblclick(); await wait(200)
  t.equal('without a choice knob the lanes have no tags', [await laneNames(), await tags()], [['Position Y', 'Turn'], []])
  const knobs = win.getByRole('complementary', { name: 'Knobs' })
  if ((await knobs.count()) === 0) { await head.getByRole('button', { name: /^Knobs/ }).click(); await wait(150) }
  await knobs.getByRole('button', { name: 'Choice knob' }).click()
  t.ok('"Choice knob": a knob with two choices, starting as the first', await until(() => JSON.stringify(bigHop().params.find((p) => p.type === 'choice')) === JSON.stringify({ name: 'choice', label: 'Choice', type: 'choice', default: 'a', choices: [{ value: 'a', label: 'First' }, { value: 'b', label: 'Second' }] })), JSON.stringify(bigHop().params))
  await knobs.getByLabel('Name of the knob Choice').fill('Style')
  await knobs.getByLabel('Name of the choice First').fill('Calm')
  await knobs.getByLabel('Name of the choice Second').fill('Wild')
  t.ok('name the knob and its choices; what lanes refer to stays', await until(() => { const k = bigHop().params.find((p) => p.name === 'choice'); return k?.label === 'Style' && JSON.stringify(k.choices) === JSON.stringify([{ value: 'a', label: 'Calm' }, { value: 'b', label: 'Wild' }]) }), JSON.stringify(bigHop().params))
  t.equal('now every lane has a tag', await tags(), ['Always', 'Always'])
  // The Turn lane plays only for "Wild".
  await win.getByRole('button', { name: 'Turn plays: Always' }).click(); await wait(150)
  t.equal('the tag lists when the lane can play', await menu(), ['Always', 'Only when Style is Calm', 'Only when Style is Wild'])
  await win.getByRole('menuitem', { name: 'Only when Style is Wild' }).click()
  t.ok('pick a choice: the lane plays only for it', await until(() => JSON.stringify(bigHop().tracks.find((x) => x.prop === 'rotate').when) === '{"param":"choice","is":"b"}'), JSON.stringify(bigHop().tracks))
  await wait(150)
  t.equal('this animation is "Calm", so the Turn lane is dimmed now', [await laneNames(), await otherLanes()], [['Position Y'], ['Turn · Wild']])
  const del = (name) => knobs.getByRole('button', { name: `Delete the choice ${name}` })
  t.equal('a choice that a lane plays for, or that the knob starts as, cannot be deleted, and says why', [await del('Wild').isDisabled(), await del('Wild').getAttribute('title'), await del('Calm').isDisabled(), await del('Calm').getAttribute('title')], [true, '1 lane plays only for it.', true, 'It is what the knob starts as.'])
  await knobs.getByRole('button', { name: 'Add a choice to Style' }).click()
  t.ok('"+ Choice": a third choice', await until(() => bigHop().params.find((p) => p.name === 'choice').choices.length === 3))
  await wait(100)
  t.equal('a choice nothing needs can be deleted', await del('Choice 3').isDisabled(), false)
  await del('Choice 3').click()
  t.ok('and is gone', await until(() => bigHop().params.find((p) => p.name === 'choice').choices.length === 2))
  // "+ Lane" offers a Turn lane for the choice that has none; then Turn cannot play always any more.
  await head.getByRole('button', { name: 'Lane', exact: true }).click(); await wait(150)
  t.ok('"+ Lane" offers a Turn lane for "Calm"', (await menu()).includes('Turn · Calm'), JSON.stringify(await menu()))
  await win.getByRole('menuitem', { name: 'Turn · Calm' }).click()
  t.ok('it is added for that choice, with its ends as the object is', await until(() => JSON.stringify(bigHop().tracks.filter((x) => x.prop === 'rotate').map((x) => [x.when.is, x.keys.length])) === '[["b",3],["a",2]]'), JSON.stringify(bigHop().tracks))
  await wait(150)
  await win.getByRole('button', { name: 'Turn plays: Calm' }).click(); await wait(150)
  t.equal('a property with lanes per choice cannot also play always: the list leaves that out and says why', [await menu(), await win.locator('.tl-when-note').innerText()], [['Only when Style is Calm'], 'Turn has lanes for other choices, so it cannot play always.'])
  await win.screenshot({ path: join(outputDir, 'a2d-choice-tag.png') })
  await win.keyboard.press('Escape'); await wait(100)
  // Each use picks its choice in the Animation tab.
  await win.getByRole('tab', { name: 'Animation', exact: true }).click().catch(() => {}); await wait(150)
  const style = win.getByLabel('Style of Agent', { exact: true })
  t.equal('the Animation tab shows the choice for this use', [await style.inputValue(), await style.locator('option').allInnerTexts()], ['a', ['Calm', 'Wild']])
  await style.selectOption('b')
  t.ok('pick "Wild" for this use', await until(() => item('j1').params?.choice === 'b'), JSON.stringify(item('j1')))
  await wait(150)
  t.equal('now the drawer shows the "Wild" Turn lane as played, and the "Calm" one dimmed', [await laneNames(), await tags(), await otherLanes()], [['Position Y', 'Turn'], ['Always', 'Wild'], ['Turn · Calm']])
  t.equal('a choice that an animation picked cannot be deleted', [await del('Wild').isDisabled(), await del('Wild').getAttribute('title')], [true, '1 lane plays only for it.'])
  await win.screenshot({ path: join(outputDir, 'a2d-choice-knob.png') })
}

// ============================================================ the show plays the keys
await s.menu('present'); await win.waitForSelector('.presenter .stage')
await win.keyboard.press('ArrowRight')
await until(async () => (await win.locator('.presenter').evaluate((p) => Number(p.dataset.step))) === 1)
const frames = await win.evaluate(() => document.getAnimations().filter((a) => a.effect.target.closest('.presenter .stage > .comp')?.dataset.id === 'a').map((a) => a.effect.getKeyframes().map((k) => k.offset)))
t.ok('the show plays the Agent\'s entrance with the key at 79%', frames.some((f) => f.includes(0.79)), JSON.stringify(frames))
await win.keyboard.press('ArrowRight')
await until(async () => (await win.locator('.presenter').evaluate((p) => Number(p.dataset.step))) === 2)
const tops = await win.evaluate(() => document.getAnimations().filter((a) => a.effect.target.closest('.presenter .stage > .comp')?.dataset.id === 'a').flatMap((a) => a.effect.getKeyframes().map((k) => k.top)).filter(Boolean))
t.ok('the show plays the hop with this use\'s knob: 90 above the Agent\'s place at the top', tops.includes('210px') && tops.includes('300px'), JSON.stringify(tops))
const lefts = await win.evaluate(() => document.getAnimations().filter((a) => a.effect.target.closest('.presenter .stage > .comp')?.dataset.id === 'b').flatMap((a) => a.effect.getKeyframes().map((k) => k.left)).filter(Boolean))
t.ok('the show plays the World\'s change with its key: past the end at 1210, back to 1200', lefts.join() === '1100px,1210px,1200px', JSON.stringify(lefts))
await win.keyboard.press('Escape'); await win.waitForSelector('.presenter', { state: 'detached' })
t.equal('no errors', s.errors, [])
await s.close()

// ============================================================ the switch off, as users have it
{
  const o = await launchApp({}, { library, home: true, args: [file] })
  const w = o.win
  await w.waitForSelector('.thumb')
  await w.locator('.step-chip[data-click="1"]').click(); await w.waitForTimeout(150)
  if ((await w.locator('.timeline').count()) === 0) { await w.locator('.step-timeline').click(); await w.waitForTimeout(200) }
  const first = w.locator('.tl-block').first()
  t.ok('switch off: the timeline still shows the blocks', (await w.locator('.tl-block').count()) > 0)
  await first.dblclick(); await w.waitForTimeout(250)
  await first.press('Enter'); await w.waitForTimeout(250)
  t.equal('switch off: neither a double-click nor Enter opens the animation: no lanes, no clip header, no Knobs, no Make separate copy', [await w.locator('.tl-name.lane').count(), await w.getByTestId('timeline-clip').count(), await w.getByRole('button', { name: /^Knobs/ }).count(), await w.getByRole('button', { name: 'Make separate copy' }).count()], [0, 0, 0, 0])
  const ruler = await w.locator('.tl-ticks').boundingBox()
  const b = await first.boundingBox()
  await w.mouse.click(b.x + b.width * 0.5, ruler.y + ruler.height / 2); await w.waitForTimeout(300)
  t.equal('switch off: a held playhead never records', [await w.locator('.held-chip').count(), await w.getByTestId('recording').count(), await w.locator('.record-frame').count()], [1, 0, 0])
  await w.keyboard.press('Escape')
  t.equal('switch off: no errors', o.errors, [])
  await o.close()
}
t.finish()

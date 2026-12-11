// Clip timelines, part 3 (spec A2, section 3): inside a clip. Since A4c PR 6 this happens in the Animation Studio:
// a block of Edit's timeline opens its clip there (double-click or Enter), with one lane per property the clip
// animates and its keys as diamonds. Keys are added, dragged in time and deleted. A built-in animation is never
// changed: Make my own gives this animation a copy first. Checked in the file that autosave writes and in what the
// slide show plays. The assertions are the ones the Edit drawer had (PR 6 table: old assertion, new place).
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, FORMAT, launchApp, outputDir } from './helpers.mjs'

const t = checker('clip keys')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const shape = (id, name, x, y, w, h, text) => ({ id, name, type: 'shape', layout: { x, y, w, h }, props: { shape: 'roundRect', content: [{ type: 'p', runs: [{ text }] }] } })
const hop = { id: 'c-emphasis-1', name: 'Hop', kind: 'emphasis', ms: 600, ease: 'smooth', params: [], custom: true, tracks: [{ prop: 'y', keys: [{ t: 0, v: '$from' }, { t: 0.5, v: { $from: true, add: -40 } }, { t: 1, v: '$from' }] }] }
// Slide 2 (design, PR 6): recording into a group, and into an object a click trigger toggles.
const lift = { id: 'c-emphasis-lift', name: 'Lift', kind: 'emphasis', ms: 800, ease: 'smooth', params: [], custom: true, tracks: [{ prop: 'y', keys: [{ t: 0, v: '$from' }, { t: 1, v: '$from' }] }] }
const nudge = { id: 'c-emphasis-nudge', name: 'Nudge', kind: 'emphasis', ms: 800, ease: 'smooth', params: [], custom: true, tracks: [{ prop: 'x', keys: [{ t: 0, v: '$from' }, { t: 1, v: '$from' }] }] }
const group = { id: 'g', name: 'Pair', type: 'group', layout: { x: 200, y: 300, w: 500, h: 160 }, children: [shape('g1', 'Left', 0, 0, 200, 160, 'L'), shape('g2', 'Right', 300, 0, 200, 160, 'R')] }
const deck = {
  schemaVersion: FORMAT,
  title: 'Keys',
  clips: [hop, lift, nudge],
  slides: [
    {
      id: 'one',
      components: [shape('a', 'Agent', 300, 300, 300, 160, 'Agent'), shape('b', 'World', 1100, 300, 300, 160, 'World')],
      beats: [
        { id: 'click-1', items: [{ id: 'i1', target: 'a', clip: 'fly-in', ms: 1000 }, { id: 'i2', target: 'b', clip: 'fly-in', at: 200 }] },
        { id: 'click-2', items: [{ id: 'j1', target: 'a', clip: 'c-emphasis-1' }, { id: 'j2', target: 'b', clip: 'c-emphasis-1' }, { id: 'j3', target: 'b', clip: 'change', set: { 'layout.x': 1200 } }] }
      ]
    },
    {
      id: 'two',
      components: [group, shape('btn', 'Button', 1300, 700, 300, 120, 'Press'), shape('card', 'Card', 1100, 250, 400, 240, 'Card')],
      beats: [{ id: 'k1', items: [{ id: 'l1', target: 'g', clip: 'c-emphasis-lift' }, { id: 'l2', target: 'card', clip: 'appear' }] }],
      triggers: [{ id: 't1', on: { click: 'btn' }, mode: 'toggle', items: [{ id: 'm1', target: 'card', clip: 'c-emphasis-nudge' }] }]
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
await win.setViewportSize({ width: 1600, height: 900 })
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
const bar = win.locator('.studio-modulebar')
const barText = async () => (await bar.innerText()).replace(/\s+/g, ' ').trim()
const reach = async () => (await win.locator('[data-testid="clip-reach"] .studio-reach-note').innerText()).replace(/\s+/g, ' ').trim()
const reachButton = (name) => win.locator('[data-testid="clip-reach"]').getByRole('button', { name, exact: true })
const statusText = () => win.locator('footer.status > :nth-child(2)').innerText()
// The lanes the open animation plays. (Lanes for the other choices of a knob are listed after them, dimmed.)
const laneNames = () => win.locator('.studio-keyrow:not(.dim):not(.studio-fold-lanes) > .studio-tl-name > span:first-child').allInnerTexts()
const otherLanes = () => win.locator('.studio-keyrow.dim > .studio-tl-name > span:first-child').allInnerTexts()
const tags = () => win.locator('.studio-keyrow:not(.dim) .tl-when').allInnerTexts()
const keys = (prop) => win.locator(`.studio-keyrow:not(.dim)[data-lane="${prop}"] .tl-key`).evaluateAll((els) => els.map((e) => [Number(e.dataset.t), e.classList.contains('locked') ? 'fixed' : 'free'].join(' ')))
const key = (prop, at) => win.locator(`.studio-keyrow:not(.dim)[data-lane="${prop}"] .tl-key[data-t="${at}"]`)
/** A point of a lane, at a share of the clip's own time. */
const onLane = async (prop, share) => { const r = await win.locator(`.studio-keyrow:not(.dim)[data-lane="${prop}"] .tl-keyspan`).boundingBox(); return [r.x + r.width * share, r.y + r.height / 2] }
const xLane = (c) => c.tracks.find((x) => x.prop === 'x' && x.when?.is === 'left')
/** Double-click a block of Edit's timeline: the Studio opens on its clip. */
const openBlock = async (id) => {
  await block(id).dblclick()
  await until(() => bar.isVisible())
  await wait(300)
}
const backToSlide = async () => {
  await win.getByRole('button', { name: /^Back to slide/ }).click()
  await until(async () => (await win.locator('.timeline').count()) === 1)
  await wait(200)
}
const dock = win.locator('.studio-panel')
const shots = join(outputDir, 'studio-a4c-pr6')
mkdirSync(shots, { recursive: true })

await chip(1).click(); await wait(150)
await win.locator('.step-timeline').click(); await wait(200)

// ============================================================ opening
t.equal('Edit\'s timeline has no lanes of its own any more: no clip header, no key lanes', [await win.getByTestId('timeline-clip').count(), await win.locator('.timeline .tl-lane.keylane').count()], [0, 0])
await openBlock('i1')
t.equal('double-click a block: the Studio shows its clip, with the lanes this animation plays (it flies in from the left)', await laneNames(), ['Position X', 'Opacity'])
t.equal('the bar says which clip is open, and that it is a built-in one', (await barText()).split(' Slide 1 ')[0], 'Clip: Fly in Built in')
t.equal('the last key of a lane of an entrance is fixed (the object as it is on the slide), the first is free', [await keys('x'), await keys('opacity')], [['0 free', '1 fixed'], ['0 free', '1 fixed']])
t.ok('a fixed key says why', (await key('x', 1).getAttribute('title')).includes('ends as it is on the slide'))
{
  const [b, lane] = [await win.locator('.studio-bar').first().boundingBox(), await win.locator('.studio-keyrow:not(.dim)[data-lane="x"] .tl-keyspan').boundingBox()]
  t.ok('the lanes are drawn on the clip\'s own time, inside the effect bar\'s span', Math.abs(b.x - lane.x) < 2 && Math.abs(b.x + b.width - lane.x - lane.width) < 2, JSON.stringify([b, lane]))
}
// A4c PR 7 (design, audit K-127a): the key's panel is in the dock, so a key press moves nothing in the timeline: the
// keys, the effect bar, the ruler's scale and the reach line stay where they are, at 1600 x 900 and 1280 x 720.
const tlPlace = () => win.evaluate(() => {
  const r = (q) => { const b = document.querySelector(q)?.getBoundingClientRect(); return b ? [Math.round(b.x * 10) / 10, Math.round(b.y * 10) / 10] : null }
  return {
    key0: r('.studio-keyrow:not(.dim)[data-lane="x"] .tl-key[data-t="0"]'),
    key1: r('.studio-keyrow:not(.dim)[data-lane="x"] .tl-key[data-t="1"]'),
    bar: r('.studio-bar'),
    ticks: [...document.querySelectorAll('.studio-tick')].map((e) => Math.round(e.getBoundingClientRect().x * 10) / 10).join(),
    reach: Math.round(document.querySelector('[data-testid="clip-reach"]')?.getBoundingClientRect().height ?? 0),
    timeline: Math.round(document.querySelector('.studio-timeline').getBoundingClientRect().height),
    dock: Math.round(document.querySelector('.studio-panel')?.getBoundingClientRect().width ?? 0)
  }
})
const railKey = win.getByRole('tab', { name: 'Key', exact: true })
t.equal('no key selected: the rail\'s Key entry is there, off', await railKey.isDisabled(), true)
for (const [w, h] of [[1600, 900], [1280, 720]]) {
  await win.setViewportSize({ width: w, height: h }); await wait(400)
  const before = await tlPlace()
  const k = await key('x', 0).boundingBox()
  await win.mouse.move(k.x + k.width / 2, k.y + k.height / 2); await win.mouse.down(); await wait(150)
  t.equal(`${w} x ${h}: while a key press is held, nothing in the timeline moves (keys, bar, ruler, reach line, height)`, await tlPlace(), before)
  await win.mouse.up(); await wait(150)
  t.equal(`${w} x ${h}: after the press, the same`, await tlPlace(), before)
  t.equal(`${w} x ${h}: the key's panel is in the dock, not in the timeline`, [await win.locator('.studio-timeline .tl-keypanel').count(), await win.locator('.studio-key-panel .tl-keypanel').count()], [0, 1])
  t.equal(`${w} x ${h}: the rail shows Key, picked`, [await railKey.isDisabled(), await railKey.getAttribute('aria-selected')], [false, 'true'])
  await win.screenshot({ path: join(shots, `builtin-key-dock-${w}.png`) })
  await win.keyboard.press('Escape'); await wait(150)
  t.equal(`${w} x ${h}: Esc lets go of the key, and nothing moves`, [await key('x', 0).getAttribute('aria-pressed'), await tlPlace()], ['false', before])
  t.equal(`${w} x ${h}: the dock shows Clip again`, await win.getByRole('tab', { name: 'Clip', exact: true }).getAttribute('aria-selected'), 'true')
}
t.equal('720 high: the timeline is 196 px', Math.round((await win.locator('.studio-timeline').boundingBox()).height), 196)
await win.setViewportSize({ width: 1600, height: 900 }); await wait(300)
await key('x', 0).click(); await wait(100)
t.equal('a key is selected with a click', [await key('x', 0).getAttribute('aria-pressed'), await key('x', 0).getAttribute('aria-label')], ['true', 'Position X key at 0%: End − knob Distance'])
t.equal('the Key panel says which key, in words', (await win.locator('.studio-key-panel .tl-kp-title').innerText()).replace(/\s+/g, ' '), 'Position X 0% of the clip')
t.equal('a key of a built-in clip: its fields are off, with one line that says why and offers Make my own', [await win.locator('.studio-key-panel').locator('select:not([disabled]), input:not([disabled])').count(), (await win.getByTestId('key-why').innerText()).trim()], [0, 'Fly in is built in: its keys can\'t change here. Make my own'])
await win.screenshot({ path: join(shots, 'builtin-clip-view-1600.png') })
await win.setViewportSize({ width: 1280, height: 720 }); await wait(400)
await win.screenshot({ path: join(shots, 'builtin-clip-view-1280.png') })
await win.setViewportSize({ width: 1600, height: 900 }); await wait(300)
// Effect (here Clip) in the rail still works with a key selected; a press on that key again shows Key again.
await win.getByRole('tab', { name: 'Clip', exact: true }).click(); await wait(150)
t.equal('the rail\'s Clip entry works with a key selected', [await win.locator('.studio-key-panel').count(), await key('x', 0).getAttribute('aria-pressed')], [0, 'true'])
await key('x', 0).click(); await wait(150)
t.equal('a press on the selected key shows Key again', await win.locator('.studio-key-panel').count(), 1)
// Versions: a key press does not switch the dock; Key shows on the way back to Properties.
await win.getByRole('tab', { name: 'Versions' }).click(); await wait(200)
await key('opacity', 0).click(); await wait(150)
t.equal('with Versions shown, a key press leaves the dock on Versions', await win.locator('.studio-key-panel').count(), 0)
await win.getByRole('tab', { name: 'Properties' }).click(); await wait(200)
t.equal('back on Properties: Key, for the key pressed', (await win.locator('.studio-key-panel .tl-kp-title').innerText()).replace(/\s+/g, ' '), 'Opacity 0% of the clip')
// Keyboard alone (F-128a): a key reached by Tab, never pressed, is selected by Enter, which goes to its panel.
await win.keyboard.press('Escape'); await wait(150)
{
  const sel = () => win.evaluate(() => [...document.querySelectorAll('.studio-timeline .tl-key[aria-pressed="true"]')].map((k) => `${k.dataset.prop}@${k.dataset.t}`))
  t.equal('no key selected before the Tab walk', await sel(), [])
  await win.locator('.studio-tl-rows').focus()
  let reached = false
  for (let n = 0; n < 40 && !reached; n++) {
    await win.keyboard.press('Tab')
    reached = await win.evaluate(() => document.activeElement?.classList.contains('tl-key') ?? false)
  }
  const at = await win.evaluate(() => `${document.activeElement?.dataset.prop}@${document.activeElement?.dataset.t}`)
  t.equal('Tab reaches a key, not selected yet', [reached, await sel()], [true, []])
  await win.keyboard.press('Enter'); await wait(250)
  t.equal('Enter on it: that key is selected, Key shown, the keyboard on its first field', [await sel(), await railKey.getAttribute('aria-selected'), await win.evaluate(() => !!document.activeElement?.closest('.studio-key-panel') && document.activeElement?.matches('select, input, button'))], [[at], 'true', true])
  await win.keyboard.press('Escape'); await wait(250)
  t.equal('Esc: the key has the keyboard, still selected', [await win.evaluate(() => `${document.activeElement?.dataset.prop}@${document.activeElement?.dataset.t}`), await sel()], [at, [at]])
}
// Keyboard: Enter on a focused key takes the keyboard into its panel; Esc there goes back to the key, still selected; Esc again lets go.
await key('x', 0).click(); await wait(100)
await key('x', 0).focus(); await win.keyboard.press('Enter'); await wait(200)
t.ok('Enter on a key: the keyboard is in its panel', await win.evaluate(() => !!document.activeElement?.closest('.studio-key-panel')))
await win.keyboard.press('Escape'); await wait(200)
t.equal('Esc in the panel: back on the key, still selected', [await win.evaluate(() => document.activeElement?.dataset?.t ?? null), await key('x', 0).getAttribute('aria-pressed')], ['0', 'true'])
await win.keyboard.press('Escape'); await wait(150)
t.equal('Esc again lets go of it', await key('x', 0).getAttribute('aria-pressed'), 'false')
// Dock folded: a press opens nothing, Enter (an explicit ask) opens the dock on Key.
await win.getByRole('button', { name: 'Close the panel' }).click(); await wait(250)
const folded = !(await win.locator('.studio-panel').first().isVisible())
await key('x', 0).click(); await wait(150)
t.equal('dock folded: a key press opens nothing, the rail offers Key', [folded, await win.locator('.studio-key-panel').isVisible().catch(() => false), await railKey.isDisabled()], [true, false, false])
await key('x', 0).focus(); await win.keyboard.press('Enter'); await wait(250)
t.equal('Enter on the key opens the dock on Key, with the keyboard in it', [await win.locator('.studio-key-panel').isVisible(), await win.evaluate(() => !!document.activeElement?.closest('.studio-key-panel'))], [true, true])
await win.keyboard.press('Escape'); await wait(150)
await win.keyboard.press('Escape'); await wait(150)

// ============================================================ a built-in clip is never changed
t.equal('the line over the lanes says the clip is built in, with Make my own (Edit asked in a dialog)', await reach(), 'Fly in is built in: its keys can\'t change here. Make my own')
t.match('the panel shows no Name field for a built-in clip', (await dock.innerText()).replace(/\s+/g, ' '), /^Fly in Built in · Comes in Clip Fly in is the same in every presentation\./)
t.equal('no Name field', await dock.getByRole('textbox', { name: 'Name', exact: true }).count(), 0)
{
  const before = readFileSync(file, 'utf8')
  await win.mouse.dblclick(...(await onLane('x', 0.5))); await wait(300)
  await key('x', 0).focus(); await win.keyboard.press('Delete'); await wait(300)
  t.equal('double-click on a lane of a built-in clip, or Delete on a key: nothing changes', [readFileSync(file, 'utf8') === before, await keys('x')], [true, ['0 free', '1 fixed']])
}
// Make my own from the key's own panel: the same key stays selected in the copy, Key stays shown, its fields on (F-128b).
await key('x', 0).click(); await wait(150)
const keyFields = () => win.locator('.studio-key-panel').locator('select:not([disabled]), input:not([disabled])').count()
await win.getByTestId('key-why').getByRole('button', { name: 'Make my own' }).click()
t.ok('Make my own: a copy is saved in the presentation and this animation plays it', await until(() => item('i1').clip === 'c-enter-1'), String(item('i1').clip))
await wait(250)
t.equal('Make my own from the key\'s panel: the same key is selected in the copy, Key shown, its fields on', [await key('x', 0).getAttribute('aria-pressed'), await railKey.getAttribute('aria-selected'), (await keyFields()) > 0, await win.getByTestId('key-why').count()], ['true', 'true', true, 0])
{
  const mine = clip('c-enter-1')
  t.equal('the copy is called "Fly in (mine)" and knows what it came from', [mine.name, mine.from, mine.kind, mine.custom], ['Fly in (mine)', 'fly-in', 'enter', true])
  t.equal('the other animation still plays the built-in one', item('i2').clip, 'fly-in')
}
t.ok('the view follows the copy: the bar names it as one\'s own', await until(async () => (await barText()).startsWith('Clip: Fly in (mine) Used once · on slide 1 · changes apply to all')), await barText())
t.equal('the status line says so', await statusText(), 'This animation now plays its own copy, Fly in (mine). Its keys change only here.')
await undo()
t.ok('Ctrl+Z: the built-in again, the same key selected, its fields off, no stop', await until(async () => item('i1').clip === 'fly-in' && (await key('x', 0).getAttribute('aria-pressed')) === 'true' && (await railKey.getAttribute('aria-selected')) === 'true' && (await keyFields()) === 0 && (await win.getByTestId('key-why').count()) === 1), JSON.stringify([item('i1').clip, s.errors]))
await win.keyboard.press('Control+y')
t.ok('Ctrl+Y: the copy again, the key still selected with its fields on', await until(async () => item('i1').clip === 'c-enter-1' && (await key('x', 0).getAttribute('aria-pressed')) === 'true' && (await keyFields()) > 0))
await win.mouse.dblclick(...(await onLane('x', 0.5))); await wait(200)
t.equal('a key at half of the copy, as a copy of the key before it', await until(() => xLane(clip('c-enter-1')).keys.length === 3) && xLane(clip('c-enter-1')).keys.map((k) => [k.t, JSON.stringify(k.v)]), [[0, '{"$to":true,"add":{"$param":"distance"},"times":-1}'], [0.5, '{"$to":true,"add":{"$param":"distance"},"times":-1}'], [1, '"$to"']])
t.equal('the Studio shows the new key, selected', [await keys('x'), await key('x', 0.5).getAttribute('aria-pressed')], [['0 free', '0.5 free', '1 fixed'], 'true'])
await undo()
t.ok('the key is one undo step', await until(() => xLane(clip('c-enter-1')).keys.length === 2))
await undo()
t.ok('Make my own is the next: the copy is gone and the animation plays Fly in again', await until(() => read().clips.length === 3 && item('i1').clip === 'fly-in'), JSON.stringify([read().clips.length, item('i1').clip]))
t.ok('the view follows back to the built-in clip, without a stop', await until(async () => (await barText()).startsWith('Clip: Fly in Built in')) && (await win.locator('.studio-keyrow').count()) > 0, await barText())
await win.keyboard.press('Control+y')
t.ok('Redo: the copy is back', await until(() => item('i1').clip === 'c-enter-1'))
t.ok('and the view follows forward to it', await until(async () => (await barText()).startsWith('Clip: Fly in (mine)')), await barText())
await win.keyboard.press('Control+y')
t.ok('and the key comes back with Redo', await until(() => xLane(clip('c-enter-1')).keys.length === 3))
t.equal('no error page on the way', [await win.locator('.error-boundary, [data-testid="error-page"]').count(), s.errors], [0, []])

// ============================================================ keys of one's own clip
// A4c PR 7: a key held and dragged moves only itself; Esc mid-drag cancels the drag only (N-127b): the key goes back,
// nothing is written, the key and the effect stay selected.
{
  const before = await tlPlace()
  const saved = JSON.stringify(xLane(clip('c-enter-1')).keys)
  const from = await key('x', 0.5).boundingBox()
  const to = await onLane('x', 0.7)
  await win.mouse.move(from.x + from.width / 2, from.y + from.height / 2); await win.mouse.down(); await wait(100)
  t.equal('a held key of one\'s own clip: nothing in the timeline moves', await tlPlace(), before)
  await win.mouse.move(to[0], to[1], { steps: 4 }); await wait(100)
  t.equal('mid-drag: the other keys, the bar, the ruler and the reach line stay', await tlPlace(), before)
  await win.keyboard.press('Escape'); await wait(100)
  await win.mouse.up(); await wait(200)
  t.equal('Esc mid-drag cancels the drag: nothing is written', JSON.stringify(xLane(clip('c-enter-1')).keys), saved)
  t.equal('the key is back where it was, still selected, and the effect is still selected', [Math.round((await key('x', 0.5).boundingBox()).x), await key('x', 0.5).getAttribute('aria-pressed'), await win.locator('.studio-bar.sel').count(), await win.locator('.studio-key-panel').count()], [Math.round(from.x), 'true', 1, 1])
  t.equal('after Esc, nothing moved', await tlPlace(), before)
  // Keys one after another: the dock and the timeline keep their size.
  const sizes = []
  for (const [prop, at] of [['x', 0], ['x', 0.5], ['opacity', 0], ['x', 1]]) {
    await key(prop, at).click(); await wait(120)
    sizes.push(JSON.stringify([Math.round((await win.locator('.studio-timeline').boundingBox()).height), Math.round((await win.locator('.studio-panel').first().boundingBox()).width)]))
  }
  t.equal('keys picked one after another: the timeline\'s height and the dock\'s width never change', new Set(sizes).size, 1)
  await key('x', 0.5).click(); await wait(120)
}
{
  const from = await key('x', 0.5).boundingBox()
  const to = await onLane('x', 0.8)
  await win.mouse.move(from.x + from.width / 2, from.y + from.height / 2); await win.mouse.down()
  await win.mouse.move(to[0] - 20, to[1], { steps: 3 }); await win.mouse.move(to[0], to[1], { steps: 3 }); await win.mouse.up()
  t.ok('drag a key in time: it is at 80% of the clip now, with its value', await until(() => xLane(clip('c-enter-1')).keys.map((k) => k.t).join() === '0,0.8,1'), JSON.stringify(xLane(clip('c-enter-1')).keys))
  t.equal('no question: the clip is one\'s own', await win.getByRole('dialog').count(), 0)
  t.equal('the moved key is selected, with its panel in the dock', [await key('x', 0.8).getAttribute('aria-pressed'), (await win.locator('.studio-key-panel .tl-kp-title').innerText()).replace(/\s+/g, ' ')], ['true', 'Position X 80% of the clip'])
  await undo()
  t.ok('the drag is one undo step', await until(() => xLane(clip('c-enter-1')).keys.map((k) => k.t).join() === '0,0.5,1'))
  // The key at 80% is gone with the undo: the dock shows the clip's panel (no stop), not a stale key.
  t.equal('undo takes the selected key away: the dock shows Clip, without a stop', [await win.locator('.studio-key-panel').count(), await win.getByRole('tab', { name: 'Clip', exact: true }).getAttribute('aria-selected'), s.errors], [0, 'true', []])
  await win.keyboard.press('Control+y')
  await until(() => xLane(clip('c-enter-1')).keys.map((k) => k.t).join() === '0,0.8,1')
  // A change to a key that stays: undo and redo keep it selected, with Key shown.
  await key('x', 0.8).click(); await wait(120)
  const plus8 = win.locator('.studio-key-panel').getByLabel('Times the knob, for the Position X key')
  const was8 = await plus8.inputValue()
  await plus8.fill('-2'); await plus8.press('Enter'); await wait(200)
  await undo(); await wait(150)
  t.equal('undo of a change to the selected key: the same key stays selected, Key shown', [await key('x', 0.8).getAttribute('aria-pressed'), await win.locator('.studio-key-panel').count(), await plus8.inputValue()], ['true', 1, was8])
  await win.keyboard.press('Control+y'); await wait(200)
  t.equal('and with redo', [await key('x', 0.8).getAttribute('aria-pressed'), await win.locator('.studio-key-panel').count(), await win.locator('.studio-key-panel').getByLabel('Times the knob, for the Position X key').inputValue()], ['true', 1, '-2'])
  await undo(); await wait(150)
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
{
  // The playhead at the clip's end, as Edit's was at the click's end.
  const r = await win.locator('.studio-tl-ruler').boundingBox()
  await win.mouse.click(r.x + r.width - 4, r.y + r.height / 2); await wait(200)
}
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
t.equal('a selected key has a panel beside the lanes: its lane and its moment', (await panel.locator('.tl-kp-title').innerText()).replace(/\s+/g, ' '), 'Position X 79% of the clip')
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
{
  const k0 = await key('x', 0).boundingBox()
  const names = await win.locator('.studio-keyrow[data-lane="x"] > .studio-tl-name').first().boundingBox()
  t.ok('a key at the very start of the clip is in full view, not under the names', k0.x >= names.x + names.width, JSON.stringify([k0, names]))
}
await win.screenshot({ path: join(outputDir, 'a2c-open-clip.png') })
// A built-in clip's panel changes nothing: the World's Fly in.
await backToSlide()
t.equal('Back to slide 1: Edit as it was left, the drawer open on click 1, the block selected and with the keyboard', [await chip(1).getAttribute('aria-selected'), await win.locator('.timeline').count(), await block('i1').getAttribute('aria-pressed'), await win.evaluate(() => document.activeElement?.dataset?.item ?? null)], ['true', 1, 'true', 'i1'])
// Back is used once: another pick survives closing and opening the drawer.
await block('i2').click(); await wait(150)
await win.locator('.step-timeline').click(); await until(async () => (await win.locator('.timeline').count()) === 0)
await win.locator('.step-timeline').click(); await until(async () => (await win.locator('.timeline').count()) === 1); await wait(200)
const after = [await block('i1').getAttribute('aria-pressed'), await block('i2').getAttribute('aria-pressed'), await win.evaluate(() => document.activeElement?.dataset?.item ?? null)]
t.ok('Back, another pick, the drawer closed and opened: the block Back gave is not picked or focused again', after[0] === 'false' && after[2] !== 'i1', JSON.stringify(after))
await block('i2').focus(); await win.keyboard.press('Enter')
await until(() => bar.isVisible()); await wait(300)
t.equal('Enter on a block opens it too', (await barText()).startsWith('Clip: Fly in Built in'), true)
await key('opacity', 0).click(); await wait(150)
t.equal('the panel of a key of a built-in clip has nothing to change', await panel.locator('select:not([disabled]), input:not([disabled])').count(), 0)
t.equal('World still plays the built-in Fly in', [item('i2').clip, read().clips.length], ['fly-in', 4])
await backToSlide()

// ============================================================ a clip used by several animations
await chip(2).click(); await wait(200)
await block('j1').focus(); await win.keyboard.press('Enter')
await until(() => bar.isVisible()); await wait(300)
t.equal('a clip of one\'s own says how often it is used', [await laneNames(), (await barText()).split(' Slide 1 ')[0]], [['Position Y'], 'Clip: Hop Used 2 times · on slide 1 · changes apply to all'])
t.equal('and how far a change goes, with a copy for this animation', await reach(), 'Hop plays 2 times, on slide 1. Changes apply to all. Make a copy for this animation')
t.equal('an emphasis starts and ends as the object is: both ends are fixed', await keys('y'), ['0 fixed', '0.5 free', '1 fixed'])
{
  const from = await key('y', 0.5).boundingBox()
  const to = await onLane('y', 0.25)
  await win.mouse.move(from.x + from.width / 2, from.y + from.height / 2); await win.mouse.down(); await win.mouse.move(to[0] + 10, to[1], { steps: 3 }); await win.mouse.move(to[0], to[1], { steps: 3 }); await win.mouse.up()
  t.ok('a change to a linked clip changes it for every animation that plays it', await until(() => clip('c-emphasis-1').tracks[0].keys[1].t === 0.25 && item('j1').clip === 'c-emphasis-1' && item('j2').clip === 'c-emphasis-1'), JSON.stringify(clip('c-emphasis-1').tracks[0].keys))
}
await reachButton('Make a copy for this animation').click()
t.ok('Make a copy: this animation gets a clip of its own, the other keeps the first', await until(() => item('j1').clip === 'c-emphasis-2' && item('j2').clip === 'c-emphasis-1'), JSON.stringify([item('j1').clip, item('j2').clip]))
t.ok('the copy is used once, so the button is gone', await until(async () => (await reach()) === 'Hop copy plays only here.' && (await barText()).startsWith('Clip: Hop copy Used once · on slide 1')), await reach())
await backToSlide()
await openBlock('j3')
t.equal('the status line names the view as the bar does', await win.locator('footer.status > span').first().innerText(), 'Change: World')
t.equal('a plain Change shows a lane for what it changes on this object (the World moves right), with both ends fixed', [await laneNames(), await keys('x'), (await barText()).split(' Slide 1 ')[0]], [['Position X'], ['0 fixed', '1 fixed'], 'Change: World Built in'])
await win.screenshot({ path: join(shots, 'change-view-1600.png') })
await win.setViewportSize({ width: 1280, height: 720 }); await wait(400)
await win.screenshot({ path: join(shots, 'change-view-1280.png') })
await win.setViewportSize({ width: 1600, height: 900 }); await wait(300)
t.equal('its panel has no Name field until a copy exists', [await dock.getByRole('textbox', { name: 'Name', exact: true }).count(), (await dock.innerText()).replace(/\s+/g, ' ').startsWith('Change: World Built in · Change')], [0, true])
await backToSlide()

// ============================================================ recording at the playhead (in the Studio's preview)
// Hop copy (the Agent's, on click 2): hold the playhead at 75% of it and move the Agent there.
const frame = win.locator('.studio-stage .record-frame')
/** Where an object is drawn in the preview, in slide pixels. */
const place = (id = 'a') => win.evaluate((id) => { const st = document.querySelector('.studio-stage .stage'); const [c, s0] = [document.querySelector(`.studio-stage .stage > .comp[data-id="${id}"]`).getBoundingClientRect(), st.getBoundingClientRect()]; const k = s0.width / st.offsetWidth; return [(c.x - s0.x) / k, (c.y - s0.y) / k] }, id)
const size = (id = 'a') => win.evaluate((id) => { const c = getComputedStyle(document.querySelector(`.studio-stage .stage > .comp[data-id="${id}"]`)); return [parseFloat(c.width), parseFloat(c.height)] }, id)
const zoom = () => win.evaluate(() => { const st = document.querySelector('.studio-stage .stage'); return st.getBoundingClientRect().width / st.offsetWidth })
/** Hold the Studio's playhead at a share of its one effect bar. */
const holdAt = async (share) => {
  const b = await win.locator('.studio-bar').first().boundingBox()
  const r = await win.locator('.studio-tl-ruler').boundingBox()
  await win.mouse.click(b.x + b.width * share, r.y + r.height / 2)
  await wait(400)
}
{
  await openBlock('j1')
  const hopCopy = () => clip('c-emphasis-2')
  await holdAt(0.75)
  t.equal('with the clip open and the playhead inside it, the preview says it is recording', (await win.getByTestId('recording').innerText()).trim(), 'Recording into Hop copy · drag the dashed frame to write a key here')
  const was = await place()
  const [f, agent] = [await frame.boundingBox(), await win.locator('.studio-stage .stage > .comp[data-id="a"]').boundingBox()]
  t.ok('a dashed frame is around the object where it is at that moment', Math.abs(f.x - agent.x) < 2 && Math.abs(f.y - agent.y) < 2 && Math.abs(f.width - agent.width) < 2, JSON.stringify([f, agent]))
  const z = await zoom()
  await win.mouse.move(f.x + f.width / 2, f.y + f.height / 2); await win.mouse.down()
  await win.mouse.move(f.x + f.width / 2 + 30 * z, f.y + f.height / 2 + 10, { steps: 3 }); await win.mouse.move(f.x + f.width / 2 + 60 * z, f.y + f.height / 2 + 45 * z, { steps: 3 }); await win.mouse.up()
  t.ok('move it: keys are written at the playhead, relative to where the object starts', await until(() => { const c = hopCopy(); const [x, y] = ['x', 'y'].map((p) => c.tracks.find((k) => k.prop === p)?.keys.find((k) => k.t === 0.75)); return x && y && x.v.$from === true && Math.abs(x.v.add - 60) <= 2 && y.v.$from === true }), JSON.stringify(hopCopy().tracks))
  const yKey = hopCopy().tracks.find((k) => k.prop === 'y').keys.find((k) => k.t === 0.75)
  // Hop lifts by 40 at 25% and is back at 100%; at 75% the object is somewhere above its place, and was moved 45 down from there.
  t.ok('the offset counts from where the object was at that moment, not from its place on the slide', yKey.v.add > 5 && yKey.v.add < 45, JSON.stringify(yKey))
  t.equal('the new lane has the fixed ends of an emphasis, so the slide after the click is unchanged', hopCopy().tracks.find((k) => k.prop === 'x').keys.map((k) => [k.t, JSON.stringify(k.v)]).filter(([at]) => at !== 0.75), [[0, '"$from"'], [1, '"$from"']])
  t.equal('the Studio shows the new lane and its key', [await laneNames(), await keys('x')], [['Position Y', 'Position X'], ['0 fixed', '0.75 free', '1 fixed']])
  await wait(400)
  const now = await place()
  t.ok('the preview shows the object where it was put: 60 to the right and 45 down', Math.abs(now[0] - was[0] - 60) < 3 && Math.abs(now[1] - was[1] - 45) < 3, JSON.stringify([was, now]))
  const keyAt = (prop) => hopCopy().tracks.find((k) => k.prop === prop)?.keys.find((k) => k.t === 0.75)
  const [sizeWas, xWas] = [await size(), keyAt('x').v.add]
  t.equal('the frame has eight resize handles', await frame.locator('.handle').count(), 8)
  let zz = await zoom()
  const east = await frame.locator('.handle.h-e').boundingBox()
  await win.mouse.move(east.x + east.width / 2, east.y + east.height / 2); await win.mouse.down()
  await win.mouse.move(east.x + east.width / 2 + 20 * zz, east.y + east.height / 2 + 9, { steps: 3 }); await win.mouse.move(east.x + east.width / 2 + 40 * zz, east.y + east.height / 2 + 15, { steps: 3 }); await win.mouse.up()
  t.ok('drag the right handle: a Width key at the playhead, as so much more than the object starts with', await until(() => { const w = keyAt('w'); return w && w.v.$from === true && Math.abs(w.v.add - 40) <= 2 }), JSON.stringify(hopCopy().tracks))
  t.equal('only the width changed: no Height lane, and the place keys are as they were', [keyAt('h') === undefined, keyAt('x').v.add, await laneNames()], [true, xWas, ['Position Y', 'Position X', 'Width']])
  t.equal('the Width lane has the fixed ends of an emphasis', hopCopy().tracks.find((k) => k.prop === 'w').keys.map((k) => [k.t, JSON.stringify(k.v)]).filter(([at]) => at !== 0.75), [[0, '"$from"'], [1, '"$from"']])
  await wait(400)
  const [sizeNow, placeNow] = [await size(), await place()]
  t.ok('the preview shows it 40 wider, with its left edge where it was', Math.abs(sizeNow[0] - sizeWas[0] - 40) < 3 && sizeNow[1] === sizeWas[1] && Math.abs(placeNow[0] - now[0]) < 2, JSON.stringify([sizeWas, sizeNow, now, placeNow]))
  zz = await zoom()
  const corner = await frame.locator('.handle.h-nw').boundingBox()
  await win.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2); await win.mouse.down()
  await win.mouse.move(corner.x + corner.width / 2 - 10 * zz, corner.y + corner.height / 2 - 10 * zz, { steps: 3 }); await win.mouse.move(corner.x + corner.width / 2 - 20 * zz, corner.y + corner.height / 2 - 20 * zz, { steps: 3 }); await win.mouse.up()
  t.ok('drag a corner: width, height and place get keys together', await until(() => { const [x, w, h] = [keyAt('x'), keyAt('w'), keyAt('h')]; return h && Math.abs(h.v.add - 20) <= 2 && Math.abs(w.v.add - 60) <= 3 && Math.abs(x.v.add - (xWas - 20)) <= 2 }), JSON.stringify(hopCopy().tracks))
  await wait(400)
  const [sizeEnd, placeEnd] = [await size(), await place()]
  t.ok('the preview shows it: 20 bigger each way, moved 20 up and left, so its bottom right corner stayed', Math.abs(sizeEnd[0] - sizeNow[0] - 20) < 3 && Math.abs(sizeEnd[1] - sizeNow[1] - 20) < 3 && Math.abs(placeEnd[0] + sizeEnd[0] - placeNow[0] - sizeNow[0]) < 3 && Math.abs(placeEnd[1] + sizeEnd[1] - placeNow[1] - sizeNow[1]) < 3, JSON.stringify([sizeNow, sizeEnd, placeNow, placeEnd]))
  // The other six handles: each writes the keys of the edges it moves, and only those.
  for (const [h, dx, dy, props] of [['h-w', -20, 0, ['x', 'w']], ['h-n', 0, -20, ['y', 'h']], ['h-s', 0, 20, ['h']], ['h-ne', 20, -20, ['y', 'w', 'h']], ['h-sw', -20, 20, ['x', 'w', 'h']], ['h-se', 20, 20, ['w', 'h']]]) {
    const before = JSON.stringify(Object.fromEntries(['x', 'y', 'w', 'h'].map((p) => [p, keyAt(p)?.v.add ?? null])))
    zz = await zoom()
    const hb = await frame.locator(`.handle.${h}`).boundingBox()
    await win.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2); await win.mouse.down()
    await win.mouse.move(hb.x + hb.width / 2 + (dx / 2) * zz, hb.y + hb.height / 2 + (dy / 2) * zz, { steps: 3 }); await win.mouse.move(hb.x + hb.width / 2 + dx * zz, hb.y + hb.height / 2 + dy * zz, { steps: 3 }); await win.mouse.up()
    const ok = await until(() => { const b = JSON.parse(before); return props.every((p) => keyAt(p) && keyAt(p).v.add !== b[p]) && ['x', 'y', 'w', 'h'].filter((p) => !props.includes(p)).every((p) => (keyAt(p)?.v.add ?? null) === b[p]) })
    t.ok(`the ${h.slice(2).toUpperCase()} handle writes ${props.join(', ')} keys and leaves the rest`, ok, JSON.stringify([before, hopCopy().tracks.map((k) => [k.prop, k.keys.find((x) => x.t === 0.75)?.v])]))
    await undo()
  }
  await win.screenshot({ path: join(outputDir, 'a2c-recording.png') })
  await undo()
  t.ok('one resize is one undo step', await until(() => keyAt('h') === undefined && Math.abs(keyAt('w').v.add - 40) <= 2), JSON.stringify(hopCopy().tracks))
  await undo()
  t.ok('and the one before it is the next', await until(() => keyAt('w') === undefined && keyAt('x') !== undefined), JSON.stringify(hopCopy().tracks))
  await undo()
  t.ok('one move is one undo step', await until(() => hopCopy().tracks.length === 1 && hopCopy().tracks[0].keys.length === 3), JSON.stringify(hopCopy().tracks))
  await win.locator('.studio-tl-keys').click(); await wait(200)
  t.equal('Keys shut: no lanes and no recording; the playhead still holds', [await laneNames(), await win.getByTestId('recording').count(), await frame.count()], [[], 0, 0])
  await win.locator('.studio-tl-keys').click(); await wait(200)
  await backToSlide()
}
await chip(1).click(); await wait(200)
{
  await openBlock('i2')
  await holdAt(0.5)
  t.equal('a built-in clip is not recorded into: no frame', [await frame.count(), await win.getByTestId('recording').count()], [0, 0])
  await reachButton('Make my own').click()
  await until(() => clip(item('i2').clip)?.custom)
  await holdAt(0.5)
  const f = await frame.boundingBox()
  await win.mouse.move(f.x + f.width / 2, f.y + f.height / 2); await win.mouse.down(); await win.mouse.move(f.x + f.width / 2, f.y + f.height / 2 - 20, { steps: 3 }); await win.mouse.move(f.x + f.width / 2, f.y + f.height / 2 - 40, { steps: 3 }); await win.mouse.up(); await wait(300)
  t.ok('after Make my own, the key is in the copy: the end place plus an offset, at half of the clip', await until(() => { const c = clip(item('i2').clip); const y = c?.tracks.find((k) => k.prop === 'y' && k.when?.param === 'direction' && k.when.is === 'left')?.keys.find((k) => k.t === 0.5); return c?.custom && y && y.v.$to === true && y.v.add < -20 }), JSON.stringify(clip(item('i2').clip)?.tracks))
  await backToSlide()
}

// ============================================================ knobs
// Hop copy (the Agent's, on click 2) gets a Height knob; the key at its top follows it.
await chip(2).click(); await wait(200)
{
  const hopCopy = () => clip('c-emphasis-2')
  await openBlock('j1')
  const knobs = win.getByRole('complementary', { name: 'Knobs' })
  t.ok('the clip\'s panel lists its knobs, and says what a knob is while there is none', (await dock.innerText()).includes('No knobs yet. Select a key and choose Make it a knob.'))
  await knobs.getByRole('button', { name: 'Number knob' }).click()
  t.ok('add a number knob', await until(() => JSON.stringify(hopCopy().params) === JSON.stringify([{ name: 'amount', label: 'Amount', type: 'number', default: 40 }])), JSON.stringify(hopCopy().params))
  await knobs.getByLabel('Name of the knob Amount').fill('Height')
  t.ok('name it: the name people see changes, the one keys use stays', await until(() => hopCopy().params[0].label === 'Height' && hopCopy().params[0].name === 'amount'), JSON.stringify(hopCopy().params))
  const starts = knobs.getByLabel('What the knob Height starts as')
  await starts.fill('60'); await starts.press('Enter')
  t.ok('what it starts as', await until(() => hopCopy().params[0].default === 60), JSON.stringify(hopCopy().params))
  t.equal('the list shows the one knob', await knobs.locator('.tl-knob').count(), 1)
  const top = hopCopy().tracks.find((k) => k.prop === 'y').keys.find((k) => typeof k.v === 'object')
  t.equal('the hop\'s top key is a plain offset so far', top.v, { $from: true, add: -40 })
  await key('y', top.t).click(); await wait(150)
  const pick = panel.getByLabel('Knob for the Position Y key')
  t.equal('"Make it a knob" is as tall as Delete key (24 px)', [(await panel.getByRole('button', { name: 'Make it a knob' }).boundingBox())?.height, (await panel.getByRole('button', { name: 'Delete key' }).boundingBox())?.height], [24, 24])
  t.equal('a key with an offset can follow a number knob', [await pick.inputValue(), await pick.locator('option').allInnerTexts()], ['', ['None', 'Height']])
  await pick.selectOption('amount')
  const topKey = () => hopCopy().tracks.find((k) => k.prop === 'y').keys.find((k) => k.t === top.t)
  t.ok('pick the knob: the key is the start minus the knob (it went up, so the knob counts −1 times)', await until(() => JSON.stringify(topKey().v) === JSON.stringify({ $from: true, add: { $param: 'amount' }, times: -1 })), JSON.stringify(topKey()))
  t.equal('the key says so', await key('y', top.t).getAttribute('aria-label'), `Position Y key at ${Math.round(top.t * 100)}%: Start − knob Height`)
  await wait(200)
  t.equal('the panel says in one short line what the key follows', await panel.locator('.tl-kp-note').first().innerText(), 'Start − Height (set per use in the Animation tab)')
  for (const [w, h] of [[1600, 900], [1280, 720]]) {
    await win.setViewportSize({ width: w, height: h }); await wait(300)
    const [whole, row, edit] = [await win.locator('.studio-key-panel').boundingBox(), await panel.getByRole('radiogroup', { name: 'Curve from the Position Y key to the next' }).locator('.prop-curve').first().boundingBox(), await panel.getByRole('button', { name: /Edit curve/ }).boundingBox()]
    {
      // The curve's label above its tiles, the seven tiles in one row, the name and Edit curve under them; notes as wide as the rows.
      const box = (l) => l.boundingBox()
      const tiles = await panel.getByRole('radiogroup', { name: 'Curve from the Position Y key to the next' }).locator('.prop-curve').evaluateAll((es) => es.slice(0, 7).map((e) => e.getBoundingClientRect().top))
      const [label, name, value, field] = [await box(panel.locator('.tl-kp-stack > .tl-kp-label')), await box(panel.locator('.prop-curve-name')), await box(panel.locator('.tl-kp-row .tl-kp-label').first()), await box(pick)]
      t.ok(`${w} x ${h}: "Curve to next key" is one line above the tiles, the seven tiles are one row, the name and Edit curve are under them`, label.height < 20 && label.y + label.height <= tiles[0] && tiles.every((y) => y === tiles[0]) && name.y >= tiles[0] + 24 && edit.y >= tiles[0] + 24, JSON.stringify([label, tiles, name, edit]))
      const notes = await panel.locator('.tl-kp-note').evaluateAll((es) => es.map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.right] }))
      t.ok(`${w} x ${h}: the notes run from the labels' left edge to the fields' right edge`, notes.length === 2 && notes.every(([l, r]) => Math.abs(l - value.x) <= 1 && Math.abs(r - (field.x + field.width)) <= 1), JSON.stringify([notes, value, field]))
    }
    t.ok(`${w} x ${h}: the curve row and Edit curve are in view in the dock without scrolling`, row.y + row.height <= whole.y + whole.height && edit.y + edit.height <= whole.y + whole.height && (await win.locator('.studio-key-panel').evaluate((e) => e.scrollTop)) === 0, JSON.stringify([whole, row, edit]))
    if (w === 1280) await win.screenshot({ path: join(shots, 'key-dock-own-1280.png') })
    else await win.screenshot({ path: join(shots, 'key-dock-own-1600.png') })
  }
  await win.setViewportSize({ width: 1600, height: 900 }); await wait(300)
  {
    // Esc in the panel closes what is open there first and keeps the keyboard in the panel; then it goes back to the key.
    const editBtn = panel.locator('.prop-curve-edit')
    const focused = () => win.evaluate(() => { const a = document.activeElement; return a?.classList.contains('prop-curve-edit') ? 'edit curve' : a?.classList.contains('tl-key') ? `key ${a.getAttribute('aria-pressed')}` : a?.closest('.curve-editor') ? 'editor' : a?.tagName ?? null })
    await editBtn.click(); await wait(150)
    await panel.locator('.curve-editor button').first().focus()
    t.equal('Edit curve open, the keyboard in the editor', [await panel.locator('.curve-editor').count(), await focused()], [1, 'editor'])
    await win.keyboard.press('Escape'); await wait(250)
    t.equal('Esc in the curve editor closes it only: the keyboard is on Edit curve, the key stays selected, Key still shown', [await panel.locator('.curve-editor').count(), await focused(), await win.getByRole('tab', { name: 'Key', exact: true }).getAttribute('aria-selected'), await key('y', top.t).getAttribute('aria-pressed')], [0, 'edit curve', 'true', 'true'])
    await editBtn.click(); await wait(150)
    await editBtn.focus()
    t.equal('open again, then the keyboard back on its Close button', [await panel.locator('.curve-editor').count(), await focused()], [1, 'edit curve'])
    await win.keyboard.press('Escape'); await wait(250)
    t.equal('Esc on the button closes the editor only and the keyboard stays', [await panel.locator('.curve-editor').count(), await focused()], [0, 'edit curve'])
    await win.keyboard.press('Escape'); await wait(250)
    t.equal('with nothing open, Esc goes back to the key', [await focused(), await win.getByRole('tab', { name: 'Key', exact: true }).getAttribute('aria-selected')], ['key true', 'true'])
  }
  await win.screenshot({ path: join(outputDir, 'a2c-knob-key.png') })
  await win.getByRole('tab', { name: 'Clip', exact: true }).click(); await wait(200)
  const del = knobs.getByRole('button', { name: 'Delete the knob Height' })
  t.equal('a knob that a key follows cannot be deleted, and says why', [await del.isDisabled(), await knobs.locator('.tl-knob .tl-kp-note').innerText()], [true, 'Used by 1 key.'])
  await win.screenshot({ path: join(outputDir, 'a2c-knobs.png') })
  await backToSlide()
  // Each use sets the knob for itself, in the Animation tab.
  await win.getByRole('tab', { name: 'Animation', exact: true }).click(); await wait(150)
  await win.getByRole('button', { name: 'Show the details of Agent, Hop copy' }).click(); await wait(150)
  const effect = win.getByLabel('Effect of Agent', { exact: true })
  t.equal('the Effect list names the animation of one\'s own, and offers the presentation\'s own ones of that kind under "My animations"', [await effect.evaluate((x) => x.selectedOptions[0].textContent), await effect.locator('optgroup[label="My animations"] option').allInnerTexts()], ['Hop copy', ['Hop', 'Lift', 'Nudge', 'Hop copy']])
  const height = win.getByLabel('Height of Agent', { exact: true })
  t.equal('the Animation tab shows the knob for this use, with what it starts as', await height.inputValue(), '60')
  await height.fill('90'); await height.press('Enter')
  t.ok('set it for this use', await until(() => item('j1').params?.amount === 90), JSON.stringify(item('j1')))
}

// ============================================================ a new lane
// Hop copy (the Agent's, on click 2) gets a Turn lane.
{
  const hopCopy = () => clip('c-emphasis-2')
  await openBlock('j1')
  const laneButton = win.locator('.studio-tl-lane')
  await laneButton.click(); await wait(150)
  t.equal('"+ Lane" lists what the animation does not animate yet', await win.locator('.context-menu [role="menuitem"]').allInnerTexts(), ['Position X', 'Width', 'Height', 'Size', 'Turn', 'Opacity', 'Fill', 'Text color', 'Outline'])
  await win.getByRole('menuitem', { name: 'Turn', exact: true }).click()
  t.ok('pick Turn: the clip has a Turn lane whose two ends are the object as it is', await until(() => JSON.stringify(hopCopy().tracks.find((k) => k.prop === 'rotate')?.keys) === JSON.stringify([{ t: 0, v: '$from' }, { t: 1, v: '$from' }])), JSON.stringify(hopCopy().tracks))
  t.equal('the Studio shows it, with its fixed ends', [await laneNames(), await keys('rotate')], [['Position Y', 'Turn'], ['0 fixed', '1 fixed']])
  await win.mouse.dblclick(...(await onLane('rotate', 0.5))); await wait(200)
  t.ok('double-click the new lane: a key at half of the clip, as the object is so far', await until(() => { const k = hopCopy().tracks.find((x) => x.prop === 'rotate').keys; return k.length === 3 && k[1].t === 0.5 }), JSON.stringify(hopCopy().tracks))
  await panel.getByLabel('Value of the Turn key').selectOption('fromAdd')
  const plusTurn = panel.getByLabel('Plus of the Turn key')
  await plusTurn.fill('15'); await plusTurn.press('Enter')
  t.ok('give it a value: 15 degrees more than the object has', await until(() => JSON.stringify(hopCopy().tracks.find((x) => x.prop === 'rotate').keys[1].v) === '{"$from":true,"add":15}'), JSON.stringify(hopCopy().tracks))
  await win.screenshot({ path: join(outputDir, 'a2d-lane.png') })
  await laneButton.click(); await wait(150)
  t.ok('Turn is no longer offered', !(await win.locator('.context-menu [role="menuitem"]').allInnerTexts()).includes('Turn'))
  await win.keyboard.press('Escape'); await wait(100)
}

// ============================================================ a new name
// Hop copy is renamed in the clip's panel; the name must be one no other animation has.
{
  // A key is still selected, so the dock shows Key: the rail's Clip entry shows the clip's panel (A4c PR 7).
  await win.getByRole('tab', { name: 'Clip', exact: true }).click(); await wait(150)
  const box = dock.getByRole('textbox', { name: 'Name', exact: true })
  await box.click()
  t.equal('the panel\'s Name field has the clip\'s name', await box.inputValue(), 'Hop copy')
  await box.fill('Hop'); await wait(100)
  t.equal('a name another animation has is refused, and says so', [await box.getAttribute('aria-invalid'), await dock.locator('.studio-field-note').innerText()], ['true', 'Another animation is already called that.'])
  await box.press('Enter'); await wait(150)
  t.equal('Enter does not take it', clip('c-emphasis-2').name, 'Hop copy')
  await box.click(); await box.fill('Pulse'); await wait(100)
  t.equal('the name of a built-in animation is refused too', await box.getAttribute('aria-invalid'), 'true')
  await box.press('Escape'); await wait(150)
  t.equal('Esc leaves the name as it was', [clip('c-emphasis-2').name, await box.inputValue()], ['Hop copy', 'Hop copy'])
  await box.click(); await box.fill('  Big hop '); await box.press('Enter')
  t.ok('a new name is taken, without the spaces around it', await until(() => clip('c-emphasis-2').name === 'Big hop'), clip('c-emphasis-2').name)
  await wait(150)
  t.ok('the new name shows at once in the bar', (await barText()).startsWith('Clip: Big hop Used once'))
  await win.screenshot({ path: join(outputDir, 'a2d-rename.png') })
  await backToSlide()
  await win.getByRole('tab', { name: 'Animation', exact: true }).click().catch(() => {})
  // The build list's rows have two lines (object, effect): both fit inside the row, selected or not.
  const rows = await win.locator('.ord').evaluateAll((all) => all.map((r) => { const [row, lines] = [r.getBoundingClientRect(), r.querySelector('.ord-lines').getBoundingClientRect()]; return { sel: r.classList.contains('sel'), fits: lines.top >= row.top && lines.bottom <= row.bottom, row: row.height, lines: lines.height } }))
  t.ok('both lines of every build list row fit inside the row, the selected one too', rows.length >= 2 && rows.some((r) => r.sel) && rows.every((r) => r.fits), JSON.stringify(rows))
  if ((await win.getByLabel('Effect of Agent', { exact: true }).count()) === 0) await win.getByRole('button', { name: 'Show the details of Agent, Big hop' }).click()
  const effect = win.getByLabel('Effect of Agent', { exact: true })
  t.equal('and on the block, in the build list and in the Effect list', [await block('j1').locator('.tl-label').innerText(), await win.locator('.ord.sel .ord-clip').innerText(), await effect.evaluate((x) => x.selectedOptions[0].textContent)], ['Big hop', 'Big hop', 'Big hop'])
  await win.keyboard.press('Control+z')
  t.ok('renaming is one undo step', await until(() => clip('c-emphasis-2').name === 'Hop copy'))
  await win.keyboard.press('Control+y')
  await until(() => clip('c-emphasis-2').name === 'Big hop')
}

// ============================================================ lanes for a plain Change
// The World's move on click 2 is a plain Change. Make my own gives it an own animation with the lane it showed.
{
  const stateBefore = await win.evaluate(() => [...document.querySelectorAll('main.canvas .stage > .comp')].map((c) => [c.dataset.id, getComputedStyle(c).left, getComputedStyle(c).top]))
  await openBlock('j3')
  t.equal('open the Change: its lane, and nothing saved for it yet', [await laneNames(), read().clips.filter((c) => c.kind === 'change').length], [['Position X'], 0])
  await win.mouse.dblclick(...(await onLane('x', 0.7))); await wait(300)
  t.equal('a key asked for on the plain Change writes nothing: it is built in', read().clips.filter((c) => c.kind === 'change').length, 0)
  await reachButton('Make my own').click()
  const mine = () => clip('c-change-1')
  t.ok('Make my own: the copy has the lane the Studio showed', await until(() => item('j3').clip === 'c-change-1' && JSON.stringify(mine().tracks) === JSON.stringify([{ prop: 'x', keys: [{ t: 0, v: '$from' }, { t: 1, v: '$to' }] }])), JSON.stringify([item('j3')?.clip, mine()?.tracks]))
  t.ok('the view follows it: its name, used once', await until(async () => (await barText()).startsWith('Clip: Change (mine) Used once · on slide 1')), await barText())
  await win.screenshot({ path: join(shots, 'change-own-1600.png') })
  await win.setViewportSize({ width: 1280, height: 720 }); await wait(400)
  await win.screenshot({ path: join(shots, 'change-own-1280.png') })
  await win.setViewportSize({ width: 1600, height: 900 }); await wait(300)
  await win.mouse.dblclick(...(await onLane('x', 0.7))); await wait(200)
  t.ok('a key part of the way', await until(() => JSON.stringify(mine().tracks) === JSON.stringify([{ prop: 'x', keys: [{ t: 0, v: '$from' }, { t: 0.7, v: { $mix: 0.7 } }, { t: 1, v: '$to' }] }])), JSON.stringify(mine()?.tracks))
  t.equal('the Studio shows it as one\'s own', [await keys('x'), (await barText()).startsWith('Clip: Change (mine) Used once')], [['0 fixed', '0.7 free', '1 fixed'], true])
  t.equal('the new key is "Part of the way"', await panel.getByLabel('Value of the Position X key').inputValue(), 'mix')
  const share = panel.getByLabel('Part of the Position X key')
  await share.fill('110'); await share.press('Enter')
  t.ok('110%: a little past where the move ends, then back', await until(() => JSON.stringify(mine().tracks[0].keys[1].v) === '{"$mix":1.1}'), JSON.stringify(mine().tracks))
  await win.screenshot({ path: join(outputDir, 'a2d-change-lanes.png') })
  await undo()
  t.ok('Undo takes the 110% back: a typed value is one undo step', await until(() => JSON.stringify(mine()?.tracks[0].keys[1].v) === '{"$mix":0.7}'), JSON.stringify(mine()?.tracks))
  await undo()
  t.ok('the key is the next', await until(() => mine()?.tracks[0].keys.length === 2))
  await undo()
  t.ok('Make my own, with its lane, is one undo step', await until(() => item('j3').clip === 'change' && !clip('c-change-1')), JSON.stringify(item('j3')))
  t.ok('the view follows back to the plain Change', await until(async () => (await barText()).startsWith('Change: World Built in')), await barText())
  for (let n = 0; n < 3; n++) await win.keyboard.press('Control+y')
  t.ok('Redo brings all three back, and the view follows', await until(() => JSON.stringify(mine()?.tracks[0].keys[1]?.v) === '{"$mix":1.1}') && await until(async () => (await barText()).startsWith('Clip: Change (mine)')))
  await backToSlide()
  // Make my own alone plays the same: compared on Edit's slide at the end of click 2, before and after.
  await undo(); await undo(); await wait(300)
  const stateOwn = await win.evaluate(() => [...document.querySelectorAll('main.canvas .stage > .comp')].map((c) => [c.dataset.id, getComputedStyle(c).left, getComputedStyle(c).top]))
  t.equal('with only Make my own done, the slide is the same as with the plain Change', stateOwn, stateBefore)
  await win.keyboard.press('Control+y'); await win.keyboard.press('Control+y')
  await until(() => JSON.stringify(mine()?.tracks[0].keys[1]?.v) === '{"$mix":1.1}')
}

// ============================================================ choice knobs: lanes that play for one choice
{
  const menu = () => win.locator('.context-menu [role="menuitem"]').allInnerTexts().then((all) => all.map((x) => x.trim()))
  const bigHop = () => clip('c-emphasis-2')
  // A clip with a choice: the World's own Fly in, from the left. Its Position Y lane was recorded above, beside the
  // lanes Fly in has for "top" and "bottom", so it is the lane for "left". The lanes for the other directions are dimmed.
  await chip(1).click(); await wait(150)
  await openBlock('i2')
  t.equal('a clip with a choice knob: the lanes this animation plays, each with a tag that says when it plays', [await laneNames(), await tags()], [['Position X', 'Opacity', 'Position Y'], ['From the left', 'Always', 'From the left']])
  t.equal('the lanes of the other choices are listed after them, dimmed', [await otherLanes(), await win.locator('.studio-keyrow.dim').count()], [['Position X · From the right', 'Position Y · From the top', 'Position Y · From the bottom'], 3])
  await win.screenshot({ path: join(outputDir, 'a2d-choice-lanes.png') })
  await win.locator('.studio-tl-lane').click(); await wait(150)
  await win.getByRole('menuitem', { name: 'Position X · From the top' }).click()
  t.ok('"+ Lane" adds a Position X lane for "From the top"', await until(() => clip(item('i2').clip).tracks.some((x) => x.prop === 'x' && x.when?.is === 'top')), JSON.stringify(clip(item('i2').clip).tracks.map((x) => [x.prop, x.when?.is])))
  await wait(150)
  const fold = win.locator('.studio-fold-btn')
  t.equal('with four lanes for other choices they fold under one row, closed', [await fold.innerText(), await fold.getAttribute('aria-expanded'), await otherLanes(), await laneNames()], ['Other choices (4)', 'false', [], ['Position X', 'Opacity', 'Position Y']])
  await fold.click(); await wait(150)
  t.equal('the row opens in place', [await fold.getAttribute('aria-expanded'), await otherLanes()], ['true', ['Position X · From the right', 'Position Y · From the top', 'Position Y · From the bottom', 'Position X · From the top']])
  await win.screenshot({ path: join(outputDir, 'a2d-choice-fold.png') })
  await backToSlide()
  // An own animation gets a choice knob.
  await chip(2).click(); await wait(150)
  await openBlock('j1')
  const knobs = win.getByRole('complementary', { name: 'Knobs' })
  t.equal('without a choice knob the lanes have no tags', [await laneNames(), await tags()], [['Position Y', 'Turn'], []])
  await knobs.getByRole('button', { name: 'Choice knob' }).click()
  t.ok('"Choice knob": a knob with two choices, starting as the first', await until(() => JSON.stringify(bigHop().params.find((p) => p.type === 'choice')) === JSON.stringify({ name: 'choice', label: 'Choice', type: 'choice', default: 'a', choices: [{ value: 'a', label: 'First' }, { value: 'b', label: 'Second' }] })), JSON.stringify(bigHop().params))
  await knobs.getByLabel('Name of the knob Choice').fill('Style')
  await knobs.getByLabel('Name of the choice First').fill('Calm')
  await knobs.getByLabel('Name of the choice Second').fill('Wild')
  t.ok('name the knob and its choices; what lanes refer to stays', await until(() => { const k = bigHop().params.find((p) => p.name === 'choice'); return k?.label === 'Style' && JSON.stringify(k.choices) === JSON.stringify([{ value: 'a', label: 'Calm' }, { value: 'b', label: 'Wild' }]) }), JSON.stringify(bigHop().params))
  t.equal('now every lane has a tag', await tags(), ['Always', 'Always'])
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
  await win.locator('.studio-tl-lane').click(); await wait(150)
  t.ok('"+ Lane" offers a Turn lane for "Calm"', (await menu()).includes('Turn · Calm'), JSON.stringify(await menu()))
  await win.getByRole('menuitem', { name: 'Turn · Calm' }).click()
  t.ok('it is added for that choice, with its ends as the object is', await until(() => JSON.stringify(bigHop().tracks.filter((x) => x.prop === 'rotate').map((x) => [x.when.is, x.keys.length])) === '[["b",3],["a",2]]'), JSON.stringify(bigHop().tracks))
  await wait(150)
  await win.getByRole('button', { name: 'Turn plays: Calm' }).click(); await wait(150)
  t.equal('a property with lanes per choice cannot also play always: the list leaves that out and says why', [await menu(), await win.locator('.tl-when-note').innerText()], [['Only when Style is Calm'], 'Turn has lanes for other choices, so it cannot play always.'])
  await win.screenshot({ path: join(outputDir, 'a2d-choice-tag.png') })
  await win.keyboard.press('Escape'); await wait(100)
  await backToSlide()
  // Each use picks its choice in the Animation tab.
  await win.getByRole('tab', { name: 'Animation', exact: true }).click().catch(() => {}); await wait(150)
  if ((await win.getByLabel('Style of Agent', { exact: true }).count()) === 0) await win.getByRole('button', { name: 'Show the details of Agent, Big hop' }).click()
  const style = win.getByLabel('Style of Agent', { exact: true })
  t.equal('the Animation tab shows the choice for this use', [await style.inputValue(), await style.locator('option').allInnerTexts()], ['a', ['Calm', 'Wild']])
  await style.selectOption('b')
  t.ok('pick "Wild" for this use', await until(() => item('j1').params?.choice === 'b'), JSON.stringify(item('j1')))
  await openBlock('j1')
  t.equal('now the Studio shows the "Wild" Turn lane as played, and the "Calm" one dimmed', [await laneNames(), await tags(), await otherLanes()], [['Position Y', 'Turn'], ['Always', 'Wild'], ['Turn · Calm']])
  t.equal('a choice that an animation picked cannot be deleted', [await del('Wild').isDisabled(), await del('Wild').getAttribute('title')], [true, '1 lane plays only for it.'])
  await win.screenshot({ path: join(outputDir, 'a2d-choice-knob.png') })
  await backToSlide()
}

// ============================================================ the block menu, and blocks with nothing to open
{
  await block('j1').click({ button: 'right' }); await wait(150)
  const item1 = win.getByRole('menuitem', { name: 'Open in Studio' })
  t.equal('a block\'s menu offers Open in Studio', [await item1.count(), await item1.isDisabled()], [1, false])
  await win.screenshot({ path: join(shots, 'block-menu-1600.png') })
  await win.setViewportSize({ width: 1280, height: 720 }); await wait(300)
  await win.keyboard.press('Escape'); await block('j1').click({ button: 'right' }); await wait(150)
  await win.screenshot({ path: join(shots, 'block-menu-1280.png') })
  await win.setViewportSize({ width: 1600, height: 900 }); await wait(300)
  await item1.click()
  t.ok('it opens the clip', await until(async () => (await barText()).startsWith('Clip: Big hop')))
  await backToSlide()
}

// ============================================================ recording into a group, and into an object a trigger toggles
{
  await win.locator('.thumb').nth(1).click(); await wait(300)
  await chip(1).click(); await wait(200)
  if ((await win.locator('.timeline').count()) === 0) { await win.locator('.step-timeline').click(); await wait(200) }
  const two = () => read().slides[1]
  // Appear has no time, so no keys: nothing to open, and the menu says why.
  await block('l2').dblclick(); await wait(300)
  t.equal('a block with no time (Appear): a double-click opens nothing', await bar.count(), 0)
  await block('l2').click({ button: 'right' }); await wait(150)
  const open2 = win.getByRole('menuitem', { name: 'Open in Studio' })
  t.equal('its menu item is off, and says why', [await open2.isDisabled(), await open2.getAttribute('title')], [true, 'Appear has no time, so it has no keys to shape.'])
  await win.keyboard.press('Escape'); await wait(100)
  await openBlock('l1')
  await holdAt(0.5)
  t.ok('a group\'s animation: recording, with a frame around the group', await until(async () => (await frame.count()) === 1 && (await win.getByTestId('recording').count()) === 1))
  const f = await frame.boundingBox()
  const z = await zoom()
  await win.mouse.move(f.x + f.width / 2, f.y + f.height / 2); await win.mouse.down(); await win.mouse.move(f.x + f.width / 2, f.y + f.height / 2 - 20 * z, { steps: 3 }); await win.mouse.move(f.x + f.width / 2, f.y + f.height / 2 - 50 * z, { steps: 3 }); await win.mouse.up()
  t.ok('move the group: a Y key at the playhead, 50 up from where it starts', await until(() => { const y = clip('c-emphasis-lift').tracks.find((k) => k.prop === 'y').keys.find((k) => k.t === 0.5); return y && y.v.$from === true && Math.abs(y.v.add + 50) <= 2 }), JSON.stringify(clip('c-emphasis-lift').tracks))
  t.equal('the group and its parts are where they were on the slide', [two().components[0].layout, two().components[0].children.map((c) => c.layout.x)], [{ x: 200, y: 300, w: 500, h: 160 }, [0, 300]])
  await backToSlide()
  // The Button's click toggles the Card: the trigger's timeline shows its animation; it opens the same way.
  await win.locator('main.canvas .comp[data-id="btn"]').click(); await wait(150)
  await win.locator('.state-pill').first().click().catch(() => {}); await wait(300)
  t.ok('the drawer shows what the Button\'s click plays', await until(async () => (await block('m1').count()) === 1), await win.getByTestId('timeline-summary').innerText().catch(() => ''))
  await openBlock('m1')
  t.ok('the Card\'s Nudge opens in the Studio', (await barText()).startsWith('Clip: Nudge'))
  await holdAt(0.5)
  const g = await frame.boundingBox()
  const z2 = await zoom()
  await win.mouse.move(g.x + g.width / 2, g.y + g.height / 2); await win.mouse.down(); await win.mouse.move(g.x + g.width / 2 + 20 * z2, g.y + g.height / 2, { steps: 3 }); await win.mouse.move(g.x + g.width / 2 + 40 * z2, g.y + g.height / 2, { steps: 3 }); await win.mouse.up()
  t.ok('move the Card: an X key at the playhead, 40 right of where it starts', await until(() => { const x = clip('c-emphasis-nudge').tracks.find((k) => k.prop === 'x').keys.find((k) => k.t === 0.5); return x && x.v.$from === true && Math.abs(x.v.add - 40) <= 2 }), JSON.stringify(clip('c-emphasis-nudge').tracks))
  t.equal('the Card is where it was on the slide', two().components[2].layout, { x: 1100, y: 250, w: 400, h: 240 })
  await backToSlide()
  t.equal('Back: the drawer still shows the Button\'s click, with the Card\'s block selected and focused', [await block('m1').count(), await block('m1').getAttribute('aria-pressed'), await win.evaluate(() => document.activeElement?.dataset?.item ?? null)], [1, 'true', 'm1'])
  await win.locator('.thumb').nth(0).click(); await wait(300)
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
  t.equal('switch off: neither a double-click nor Enter opens anything: no Studio, no lanes, no clip header', [await w.locator('.studio-modulebar').count(), await w.locator('.tl-lane.keylane').count(), await w.getByTestId('timeline-clip').count()], [0, 0, 0])
  await first.click({ button: 'right' }); await w.waitForTimeout(150)
  t.equal('switch off: the block menu has no Open in Studio', await w.getByRole('menuitem', { name: 'Open in Studio' }).count(), 0)
  await w.keyboard.press('Escape')
  const ruler = await w.locator('.tl-ticks').boundingBox()
  const b = await first.boundingBox()
  await w.mouse.click(b.x + b.width * 0.5, ruler.y + ruler.height / 2); await w.waitForTimeout(300)
  t.equal('switch off: a held playhead never records', [await w.locator('.held-chip').count(), await w.getByTestId('recording').count(), await w.locator('.record-frame').count()], [1, 0, 0])
  await w.keyboard.press('Escape')
  t.equal('switch off: no errors', o.errors, [])
  await o.close()
}
t.finish()

// Triggers in the slide show (spec A3): an object the presenter clicks opens and closes a card or
// plays again, without moving the show on; the slide's open trigger loops while the slide is shown.
// Checked in the animations the page really runs and in the step the show is at.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, fixture, FORMAT, launchApp, outputDir } from './helpers.mjs'

const t = checker('triggers')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const shape = (id, x, y, w, h, text, more = {}) => ({ id, name: more.name, type: 'shape', layout: { x, y, w, h }, props: { shape: 'roundRect', fill: '#1f3a5f', stroke: { color: '#5aa7ff', width: 4 }, content: [{ type: 'p', runs: [{ text }] }], color: '#ffffff' } })
const deck = {
  schemaVersion: FORMAT,
  title: 'Triggers',
  slides: [
    {
      id: 'q',
      components: [
        shape('card', 100, 100, 600, 300, 'Q-table', { name: 'Q-table card' }),
        shape('detail', 100, 450, 600, 200, 'Only the square you just left changes.'),
        shape('reward', 1000, 100, 400, 200, 'Reward', { name: 'Reward' }),
        shape('spinner', 1500, 700, 200, 200, 'Loop'),
        shape('later', 1000, 700, 400, 200, 'Comes on click 1')
      ],
      beats: [{ id: 'click-1', items: [{ id: 'b1', target: 'later', clip: 'appear' }] }],
      triggers: [
        { id: 'open', on: { open: true }, loop: true, items: [{ id: 'o1', target: 'spinner', clip: 'change', set: { 'layout.y': 600 } }] },
        { id: 't-card', on: { click: 'card' }, mode: 'toggle', items: [{ id: 'c1', target: 'detail', clip: 'fade-in' }, { id: 'c2', target: 'card', clip: 'change', ms: 300, set: { 'layout.h': 340 } }] },
        { id: 't-reward', on: { click: 'reward' }, mode: 'replay', items: [{ id: 'r1', target: 'reward', clip: 'pulse' }] }
      ]
    },
    { id: 'two', background: { kind: 'color', color: '#10141c' }, components: [shape('x', 200, 300, 600, 300, 'Click me', { name: 'Demo' })], beats: [], triggers: [{ id: 't-x', on: { click: 'x' }, mode: 'replay', items: [{ id: 'x1', target: 'x', clip: 'pulse' }] }] }
  ]
}
const dir = join(library, 'Triggers')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Triggers.scistage')
writeFileSync(file, JSON.stringify(deck))

const s = await launchApp({}, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')
const cdp = await win.context().newCDPSession(win)
/** A screenshot at twice the pixels, straight from Chromium. */
const shot = async (name) => {
  // The window at a fixed 1440 x 880, at twice the pixels. (Going full screen under Xvfb gives the window the
  // screen's size while Playwright's viewport still says 1440 x 880, which leaves a grey strip in a plain capture.)
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 880, deviceScaleFactor: 2, mobile: false })
  await win.waitForTimeout(150)
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(outputDir, `a3-${name}.png`), Buffer.from(data, 'base64'))
  await cdp.send('Emulation.clearDeviceMetricsOverride')
  await win.setViewportSize({ width: 1440, height: 880 })
}

const comp = (id) => win.locator(`.presenter .stage > .comp[data-id="${id}"]`)
const stepOf = () => win.locator('.presenter').evaluate((p) => [Number(p.dataset.slide), Number(p.dataset.step)])
const visibility = (id) => comp(id).evaluate((e) => getComputedStyle(e).visibility)
/** The animations running on an object: [CSS properties, iterations, direction, playState]. */
const animsOn = (id) =>
  win.evaluate((id) => document.getAnimations().filter((a) => a.effect.target.closest('[data-id]')?.dataset.id === id).map((a) => ({
    props: [...new Set(a.effect.getKeyframes().flatMap((k) => Object.keys(k)))].filter((k) => !['offset', 'easing', 'composite', 'computedOffset'].includes(k)).sort().join(),
    iterations: a.effect.getTiming().iterations,
    direction: a.effect.getTiming().direction,
    state: a.playState,
    rate: a.playbackRate
  })), id)
const finish = () => win.evaluate(() => document.getAnimations().forEach((a) => { if (a.effect.getTiming().iterations !== Infinity) a.finish() }))

await s.menu('present'); await win.waitForSelector('.presenter .stage')
await until(async () => (await animsOn('spinner')).length > 0)

// ---------- the open trigger
const spin = await animsOn('spinner')
t.ok('open: the loop plays as the slide opens', spin.length > 0 && spin.every((a) => a.iterations === Infinity && a.direction === 'alternate'), JSON.stringify(spin))
t.equal('open: the show is at the start', await stepOf(), [1, 0])

// ---------- what can be clicked
t.equal('start: the card and reward can be clicked, by mouse and keyboard', await win.locator('.presenter .stage [data-trigger]').evaluateAll((els) => els.map((e) => [e.dataset.trigger, e.tabIndex, e.getAttribute('role')])), [['card', 0, 'button'], ['reward', 0, 'button']])
t.equal('start: the detail the card brings in is drawn, hidden', [await comp('detail').count(), await visibility('detail')], [1, 'hidden'])
t.equal('start: a hand cursor over the card', await comp('card').evaluate((e) => getComputedStyle(e).cursor), 'pointer')
await comp('card').hover(); await win.waitForTimeout(100)
// The ring is 2 px and 4 px out on the screen, whatever the slide is scaled to.
const ring = await comp('card').evaluate((e) => { const c = getComputedStyle(e); const k = e.getBoundingClientRect().width / e.offsetWidth; return [c.outlineStyle, Math.round(parseFloat(c.outlineWidth) * k * 10) / 10, Math.round(parseFloat(c.outlineOffset) * k * 10) / 10, c.borderTopLeftRadius] })
// Chromium snaps outline widths to device pixels, so within half a pixel.
t.ok('hover: a 2 px accent ring 4 px out, round like the card', ring[0] === 'solid' && Math.abs(ring[1] - 2) <= 0.5 && Math.abs(ring[2] - 4) <= 0.5 && ring[3] === '24px', JSON.stringify(ring))
await shot('hover-light')
await win.mouse.move(5, 5)
t.equal('start: no hand badges in the audience view', await win.locator('.presenter .hand-badge').count(), 0)

// ---------- toggle: open, then close
await comp('card').click()
await win.waitForTimeout(100)
t.equal('card click: the show does not move on', await stepOf(), [1, 0])
t.ok('card click: the detail fades in and the card grows', (await animsOn('detail')).some((a) => a.props.includes('opacity')) && (await animsOn('card')).some((a) => a.props.includes('height')))
await shot('card-opening')
await finish()
t.equal('card open: the detail stays shown', await visibility('detail'), 'visible')
t.equal('card open: the card stays grown', await comp('card').evaluate((e) => getComputedStyle(e).height), '340px')

await comp('card').click()
await win.waitForTimeout(50)
t.equal('card click again: the show still does not move on', await stepOf(), [1, 0])
t.ok('card click again: it plays back', (await animsOn('card')).every((a) => a.rate === -1))
await finish()
await until(async () => (await animsOn('card')).length === 0)
t.equal('card closed: its animations are taken away', [(await animsOn('card')).length, (await animsOn('detail')).length], [0, 0])
t.equal('card closed: the detail is hidden again', await visibility('detail'), 'hidden')
t.equal('card closed: the card is back to its size', await comp('card').evaluate((e) => getComputedStyle(e).height), '300px')

// ---------- toggle pressed again while closing opens it again from there
await comp('card').click(); await win.waitForTimeout(80)
await comp('card').click(); await win.waitForTimeout(40)
await comp('card').click(); await win.waitForTimeout(20)
t.ok('card pressed during closing: it plays forward again', (await animsOn('card')).every((a) => a.rate === 1))
await finish(); await win.waitForTimeout(50)
t.equal('card pressed during closing: it ends open', await visibility('detail'), 'visible')

// ---------- replay
await comp('reward').click(); await win.waitForTimeout(50)
const pulse1 = await animsOn('reward')
t.ok('reward click: it pulses', pulse1.length > 0 && pulse1.some((a) => a.props.includes('scale')), JSON.stringify(pulse1))
await finish()
await comp('reward').click(); await win.waitForTimeout(50)
t.ok('reward click again: it pulses again from the start', (await animsOn('reward')).some((a) => a.state === 'running'))
t.equal('reward: the show is still at the start', await stepOf(), [1, 0])
await finish()

// ---------- the keyboard
await comp('card').focus()
await win.keyboard.press('Tab')
t.equal('Tab: focus goes on to the next clickable object', await win.evaluate(() => document.activeElement?.dataset.trigger ?? null), 'reward')
t.equal('Tab: the focused object shows the ring', await comp('reward').evaluate((e) => getComputedStyle(e).outlineStyle), 'solid')
await win.keyboard.press('Shift+Tab')
await win.keyboard.press('Enter'); await win.waitForTimeout(50)
t.equal('Enter on the card: the show does not move on', await stepOf(), [1, 0])
t.ok('Enter on the card: it closes (it was open)', (await animsOn('card')).every((a) => a.rate === -1))
await finish(); await win.waitForTimeout(50)

// ---------- the clicker moves on, and every click trigger closes at once
await comp('card').click(); await finish()
t.equal('before moving on: the card is open', await visibility('detail'), 'visible')
await win.locator('.presenter .stage').click({ position: { x: 20, y: 20 } })
await until(async () => (await stepOf())[1] === 1)
t.equal('a click on the slide: the show moves on', await stepOf(), [1, 1])
t.equal('moved on: the card closed at once', [(await animsOn('card')).length, await visibility('detail')], [0, 'hidden'])
t.ok('moved on: the slide loop keeps going', (await animsOn('spinner')).some((a) => a.iterations === Infinity))
await shot('show-click-1')

await win.keyboard.press('ArrowRight'); await until(async () => (await stepOf())[0] === 2)
await comp('x').hover(); await win.waitForTimeout(100)
await shot('hover-dark')
t.equal('next slide: no loop is left running', (await win.evaluate(() => document.getAnimations().filter((a) => a.effect.getTiming().iterations === Infinity).length)), 0)
await win.keyboard.press('Escape'); await win.waitForSelector('.presenter', { state: 'detached' })

// ============================================================ the editor (spec A3 section 3)
const read = () => JSON.parse(readFileSync(file, 'utf8'))
const trigOf = (id) => read().slides[0].triggers.find((x) => x.id === id || x.on.click === id || (id === 'open' && x.on.open))
const field = (label) => win.getByLabel(label, { exact: true })
const panel = (title) => win.locator('.prop-panel', { hasText: title })
const estage = () => win.locator('main.canvas .stage').first()
const at = async (x, y) => { const b = await estage().boundingBox(); return [b.x + (x / 1920) * b.width, b.y + (y / 1080) * b.height] }
await win.locator('.thumb').first().click(); await win.waitForTimeout(150)
t.equal('editor: the slide has a hand badge on each clickable object', await win.locator('main.canvas .stage > .comp > .hand-badge').evaluateAll((els) => els.map((e) => e.parentElement.dataset.id)), ['card', 'reward'])
t.equal('editor: the strip has the Opens chip before Start, looping', await win.locator('.step-chip').evaluateAll((els) => els.map((e) => e.textContent.trim())), ['⟳Opens', 'Start', '1'])

await win.mouse.click(...(await at(400, 150))); await win.waitForTimeout(150)
await win.getByRole('tab', { name: 'Animation', exact: true }).click(); await win.waitForTimeout(150)
t.equal('card selected: When clicked says Opens and closes', await field('When clicked in the show').inputValue(), 'toggle')
t.equal('card selected: its build list names objects by name or first words', await panel('When Q-table card is clicked').locator('.ord-name').evaluateAll((els) => els.map((e) => e.textContent.trim())), ['Only the square you just… · Fade in', 'Q-table card · Change'])
t.equal('shown closed: what only the card brings in is drawn as a ghost', await win.locator('main.canvas .stage > .comp.ghost').evaluateAll((els) => els.map((e) => e.dataset.id)), ['detail'])
t.equal('shown closed: and faint', await win.locator('main.canvas .stage > .comp.ghost > .shape').evaluate((e) => getComputedStyle(e).filter), 'opacity(0.25)')
t.equal('shown closed: the strip plays the trigger', await win.locator('.step-play').innerText(), 'Play “when clicked”')
await shot('editor-shown-closed')

// Show as: Open
await panel('When Q-table card is clicked').getByRole('radio', { name: 'Open' }).click(); await win.waitForTimeout(150)
t.equal('shown open: the slide is framed in violet and labelled', [await win.locator('.canvas-stage.at-trigger').count(), await win.locator('.click-label').innerText()], [1, '☝ Q-table card clicked · shown open'])
t.equal('shown open: the card is drawn as it is once clicked', await win.locator('main.canvas .stage > .comp[data-id="card"]').evaluate((e) => e.style.height), '340px')
await shot('editor-shown-open')
// A move while shown open becomes part of opening, not of the card itself.
await win.mouse.click(...(await at(400, 150))); await win.waitForTimeout(100)
await win.keyboard.press('Shift+ArrowRight'); await win.waitForTimeout(200)
t.ok('shown open: a nudge is recorded into the trigger', await until(() => { const c = trigOf('card').items.find((i) => i.target === 'card'); return c.set['layout.x'] > 100 && c.set['layout.h'] === 340 && read().slides[0].components[0].layout.x === 100 }))
await win.keyboard.press('Escape'); await win.keyboard.press('Escape'); await win.waitForTimeout(150)
t.equal('Esc: the trigger is shown closed again', await win.locator('.canvas-stage.at-trigger').count(), 0)

// Add another object to the card's list
await win.mouse.click(...(await at(1200, 200))); await win.waitForTimeout(150)
await win.getByRole('button', { name: 'Add to: When Q-table card is clicked' }).click()
t.ok('Add to: the reward pulses when the card is clicked', await until(() => trigOf('card').items.some((i) => i.target === 'reward' && i.clip === 'pulse')))
t.equal('Reward selected: When clicked says Plays each time', await field('When clicked in the show').inputValue(), 'replay')
await field('When clicked in the show').selectOption('none')
t.ok('When clicked: Nothing removes its trigger', await until(() => !read().slides[0].triggers.some((x) => x.on.click === 'reward')))

// The Opens chip and "When the slide opens"
await win.locator('.step-chip.opens').click(); await win.waitForTimeout(150)
t.equal('Opens: the panel and the loop', [await panel('When the slide opens').count() > 0, await field('Loop').inputValue()], [true, 'forever'])
t.equal('Opens: Play plays when the slide opens', await win.locator('.step-play').innerText(), 'Play “when the slide opens”')
await field('Loop').selectOption('times')
t.ok('Loop: N times saves 2', await until(() => trigOf('open').loop === 2))
await shot('editor-opens')
await win.locator('.step-play').click(); await win.waitForTimeout(100)
t.ok('Play: the loop plays in the editor', await win.evaluate(() => document.getAnimations().some((a) => a.effect.target.closest('[data-id]')?.dataset.id === 'spinner')))
await win.locator('.step-chip[data-click="0"]').click(); await win.waitForTimeout(100)
t.equal('Start: picking another chip stops it', await win.evaluate(() => document.getAnimations().filter((a) => a.effect.target.closest?.('[data-id]')?.dataset.id === 'spinner').length), 0)

// ============================================================ a trigger in the timeline drawer (spec A2d)
{
  const summary = () => win.getByTestId('timeline-summary').innerText()
  const blocks = () => win.locator('.tl-block').evaluateAll((els) => els.map((e) => `${e.dataset.item} ${e.querySelector('.tl-label').textContent}`))
  const laneNames = () => win.locator('.tl-name.lane').allInnerTexts()
  const onLane = async (prop, share) => { const r = await win.locator(`.tl-lane.keylane[data-lane="${prop}"] .tl-keyspan`).boundingBox(); return [r.x + r.width * share, r.y + r.height / 2] }
  await win.locator('.step-timeline').click(); await win.waitForTimeout(200)
  t.equal('timeline, Start selected: nothing to show', await summary(), 'Start')
  await win.locator('.step-chip.opens').click(); await win.waitForTimeout(200)
  t.equal('timeline, Opens selected: it shows what plays when the slide opens, one pass, and says that it loops', [await summary(), await win.locator('.tl-loops').innerText(), await blocks()], ['When the slide opens · 1 animation · 0.60 s', 'loops 2×', ['o1 Change']])
  // The playhead on a trigger (part 2): one pass of it, on the slide as the click left it.
  /** Where an object is drawn and how big, in slide pixels (the slide gets smaller when the drawer grows), and how see-through. */
  const drawn = (id) => win.evaluate((id) => { const st = document.querySelector('main.canvas .stage'); const el = st.querySelector(`:scope > .comp[data-id="${id}"]`); const [c, r] = [el.getBoundingClientRect(), st.getBoundingClientRect()]; const k = r.width / st.offsetWidth; const cs = getComputedStyle(el); return { x: (c.x - r.x) / k, y: (c.y - r.y) / k, w: c.width / k, h: c.height / k, opacity: Number(cs.opacity), shown: cs.visibility === 'visible' } }, id)
  const head = () => win.locator('.tl-playhead').evaluate((e) => [Number(e.dataset.ms), e.classList.contains('held')])
  const pressRuler = async (item, share) => { const [ruler, b] = [await win.locator('.tl-ticks').boundingBox(), await win.locator(`.tl-block[data-item="${item}"]`).boundingBox()]; await win.mouse.click(b.x + b.width * share, ruler.y + ruler.height / 2); await win.waitForTimeout(300) }
  t.equal('a trigger has a playhead, at its end until it is moved, and the Stagger button', [await head(), await win.locator('.tl-tools').getByRole('button', { name: 'Stagger' }).count()], [[600, false], 1])
  await pressRuler('o1', 0.5)
  {
    const [ms, held] = await head()
    const mid = await drawn('spinner')
    t.ok('a press on the ruler holds that moment of the trigger: the looping change is part of the way', held && Math.abs(ms - 300) <= 10 && mid.y > 605 && mid.y < 695, JSON.stringify([ms, held, mid]))
    t.match('the slide says which moment of which trigger it shows', await win.locator('.held-chip').innerText(), /^When the slide opens at 0\.(29|30|31) s\s*Back to editing$/)
    await win.mouse.move(700, 300); await win.waitForTimeout(200)
    await shot('timeline-opens-scrub')
    const [ruler, b] = [await win.locator('.tl-ticks').boundingBox(), await win.locator('.tl-block[data-item="o1"]').boundingBox()]
    await win.mouse.move(b.x + b.width / 2, ruler.y + ruler.height / 2); await win.mouse.down(); await win.mouse.move(b.x + 1, ruler.y + 4, { steps: 4 }); await win.waitForTimeout(150)
    const first = await drawn('spinner')
    await win.mouse.move(b.x + b.width + 30, ruler.y + 4, { steps: 4 }); await win.waitForTimeout(150)
    const last = await drawn('spinner')
    await win.mouse.up()
    t.ok('dragged along the ruler the slide follows: where the trigger finds the object at its start, where it leaves it at its end (one pass, the loop is not played)', Math.abs(first.y - 700) < 1.5 && Math.abs(last.y - 600) < 1.5, JSON.stringify([first, last]))
    await win.keyboard.press('Escape'); await win.waitForTimeout(150)
    t.equal('Esc lets go of the playhead: the slide can be edited again', [(await head())[1], await win.locator('.held-chip').count()], [false, 0])
  }
  t.equal('its rows name objects as the build list does: by name or first words', await win.locator('.tl-name:not(.lane) span').allInnerTexts(), ['Loop'])
  await win.mouse.move(700, 400); await win.waitForTimeout(200)
  await shot('timeline-opens')
  // Its blocks are moved as a click's are.
  const b = await win.locator('.tl-block[data-item="o1"]').boundingBox()
  await win.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await win.mouse.down(); await win.mouse.move(b.x + b.width / 2 + 60, b.y + b.height / 2, { steps: 5 }); await win.mouse.up()
  t.ok('drag a block: the animation starts later, in the trigger', await until(() => trigOf('open').items[0].at > 0), JSON.stringify(trigOf('open').items[0]))
  await win.keyboard.press('Control+z')
  t.ok('one undo step', await until(() => trigOf('open').items[0].at === 0))
  await win.locator('.timeline').getByRole('button', { name: 'Play', exact: true }).click(); await win.waitForTimeout(100)
  t.ok('Play in the drawer plays one pass of the trigger on the slide, the playhead running', await win.evaluate(() => document.getAnimations().some((a) => a.playState === 'running' && a.effect.target.closest('[data-id]')?.dataset.id === 'spinner')) && (await win.locator('.held-chip').count()) === 1)
  await win.waitForTimeout(1000)
  t.equal('at the end of the pass the slide is as before', [(await head())[1], await win.locator('.held-chip').count()], [false, 0])
  // The step strip's Play plays the real thing, loops and all, also from a held moment.
  await pressRuler('o1', 0.5)
  await win.locator('.step-play').click(); await win.waitForTimeout(200)
  t.equal('Play “when the slide opens” lets go of the playhead and plays the trigger as the show does', [await win.locator('.held-chip').count(), await win.evaluate(() => document.getAnimations().filter((a) => a.effect.target.closest('[data-id]')?.dataset.id === 'spinner').map((a) => a.effect.getComputedTiming().iterations))], [0, [4]])
  await win.waitForTimeout(200)
  // A block opens into its lanes. The spinner's plain Change moves it up: a key in its lane makes an own animation.
  await win.locator('.tl-block[data-item="o1"]').dblclick(); await win.waitForTimeout(200)
  t.equal('open the block: the lane of what the change changes', await laneNames(), ['Position Y'])
  await win.mouse.dblclick(...(await onLane('y', 0.5))); await win.waitForTimeout(200)
  await win.getByRole('dialog').getByRole('button', { name: 'Make my own' }).click()
  t.ok('Make my own: the trigger\'s animation plays an own copy with that lane and the new key', await until(() => trigOf('open').items[0].clip === 'c-change-1' && JSON.stringify(read().clips[0].tracks) === JSON.stringify([{ prop: 'y', keys: [{ t: 0, v: '$from' }, { t: 0.5, v: { $mix: 0.5 } }, { t: 1, v: '$to' }] }])), JSON.stringify([trigOf('open').items[0], read().clips]))
  await win.waitForTimeout(150)
  t.equal('the drawer still shows the trigger, with the clip open as one\'s own', [await summary(), (await win.getByTestId('timeline-clip').innerText()).replace(/\s+/g, ' ').trim()], ['When the slide opens · 1 animation · 0.60 s', '› Change (mine) Used once · on slide 1 Knobs Lane'])
  // Recording on a trigger: with the playhead inside the open clip, moving the object writes keys there.
  await pressRuler('o1', 0.25)
  {
    t.equal('the slide says it is recording into the trigger\'s clip', (await win.locator('.held-chip').innerText()).replace(/\s+/g, ' '), 'Recording into Change (mine) When the slide opens at 0.15 s Back to editing')
    const was = await drawn('spinner')
    const [f, el] = [await win.locator('.record-frame').boundingBox(), await win.locator('main.canvas .stage > .comp[data-id="spinner"]').boundingBox()]
    t.ok('the dashed frame is around the object where the trigger has it at that moment', Math.abs(f.x - el.x) < 2 && Math.abs(f.y - el.y) < 2 && Math.abs(f.width - el.width) < 2 && was.y < 700 && was.y > 600, JSON.stringify([f, el, was]))
    const k = el.width / 200
    await win.mouse.move(f.x + f.width / 2, f.y + f.height / 2); await win.mouse.down()
    await win.mouse.move(f.x + f.width / 2 - 40 * k, f.y + f.height / 2, { steps: 3 }); await win.mouse.move(f.x + f.width / 2 - 80 * k, f.y + f.height / 2, { steps: 3 }); await win.mouse.up()
    t.ok('moved: keys for its place at the playhead, in the trigger\'s own clip', await until(() => { const tr = read().clips[0].tracks; return tr.some((l) => l.prop === 'x' && l.keys.some((key) => key.t === 0.25)) && tr.find((l) => l.prop === 'y').keys.some((key) => key.t === 0.25) }), JSON.stringify(read().clips[0].tracks))
    await win.waitForTimeout(300)
    const now = await drawn('spinner')
    t.ok('and the object is held where it was put: 80 to the left, as high as it was', Math.abs(now.x - (was.x - 80)) < 2 && Math.abs(now.y - was.y) < 2, JSON.stringify([was, now, read().clips[0].tracks]))
    await win.mouse.move(700, 300); await win.waitForTimeout(200)
    await shot('timeline-trigger-recording')
    await win.keyboard.press('Control+z'); await win.waitForTimeout(200)
    t.ok('one undo step takes the recorded keys away', await until(() => !read().clips[0].tracks.some((l) => l.keys.some((key) => key.t === 0.25))), JSON.stringify(read().clips[0].tracks))
  }
  await win.keyboard.press('Escape'); await win.waitForTimeout(100)
  await win.keyboard.press('Escape'); await win.waitForTimeout(100)
  // An object's "If clicked" trigger.
  await win.locator('.step-chip[data-click="0"]').click(); await win.waitForTimeout(100)
  await win.mouse.click(...(await at(400, 150))); await win.waitForTimeout(200)
  t.equal('timeline, the card selected: it shows what plays when the card is clicked', [await summary(), await blocks(), await win.locator('.tl-loops').count()], ['When Q-table card is clicked · 3 animations · 0.50 s', ['c1 Fade in', 'c2 Change', `${trigOf('card').items[2].id} Pulse`], 0])
  t.equal('with the drawer on the card\'s trigger, the slide is framed and labelled as that trigger', [await win.locator('.canvas-stage.at-trigger').count(), await win.locator('.click-label').innerText()], [1, 'When Q-table card is clicked'])
  await win.locator('.tl-block[data-item="c1"]').dblclick(); await win.waitForTimeout(200)
  t.equal('a block of it opens into its lanes, and the drawer stays on the trigger', [await laneNames(), await summary()], [['Opacity'], 'When Q-table card is clicked · 3 animations · 0.50 s'])
  await shot('timeline-clicked-lanes')
  await win.locator('.tl-block[data-item="c1"]').dblclick(); await win.waitForTimeout(150)
  // Its playhead: the detail fades in over 0.5 s, the card grows in 0.3 s.
  await pressRuler('c1', 0.3)
  {
    const [detail, card] = [await drawn('detail'), await drawn('card')]
    t.ok('held at 0.15 s: the detail is part of the way in, the card part of the way to its new height', detail.shown && detail.opacity > 0.05 && detail.opacity < 0.95 && card.h > 301 && card.h < 339, JSON.stringify([detail, card]))
    t.match('the slide names the trigger and the moment', await win.locator('.held-chip').innerText(), /^When Q-table card is clicked at 0\.1[456] s\s*Back to editing$/)
    await win.keyboard.press('Escape'); await win.waitForTimeout(150)
  }
  // Stagger: the selected animations of the trigger start one after the other.
  {
    const pulse = trigOf('card').items[2].id
    await win.locator('.tl-block[data-item="c1"]').click(); await win.locator('.tl-block[data-item="c2"]').click({ modifiers: ['Shift'] }); await win.locator(`.tl-block[data-item="${pulse}"]`).click({ modifiers: ['Shift'] }); await win.waitForTimeout(150)
    const tl = win.locator('.timeline')
    await tl.getByRole('button', { name: 'Stagger', exact: true }).click()
    await tl.getByLabel('Milliseconds between starts').fill('200')
    await win.mouse.move(700, 300); await win.waitForTimeout(200)
    await shot('timeline-trigger-stagger')
    await tl.getByRole('button', { name: 'Apply', exact: true }).click()
    t.ok('Stagger: 0, 0.2 and 0.4 s after the click on the card, in the trigger', await until(() => JSON.stringify(trigOf('card').items.map((i) => i.at)) === '[0,200,400]'), JSON.stringify(trigOf('card').items))
    t.equal('the drawer shows the longer trigger', await summary(), 'When Q-table card is clicked · 3 animations · 0.90 s')
    await win.keyboard.press('Control+z')
    t.ok('one undo step', await until(() => JSON.stringify(trigOf('card').items.map((i) => i.at ?? 0)) === '[0,0,0]'), JSON.stringify(trigOf('card').items))
    await win.mouse.click(...(await at(400, 150))); await win.waitForTimeout(200)
  }
  await win.locator('.tl-block[data-item="c1"]').dblclick(); await win.waitForTimeout(150)
  // A trigger with nothing in it yet.
  await win.locator('.tl-block[data-item="c1"]').dblclick(); await win.waitForTimeout(150)
  await win.mouse.click(...(await at(1200, 800))); await win.waitForTimeout(200)
  await field('When clicked in the show').selectOption('replay'); await win.waitForTimeout(250)
  // It starts with a pulse; take that away.
  await win.locator('.ord .ord-more').last().click(); await win.waitForTimeout(150)
  await win.getByRole('button', { name: 'Remove this animation' }).click(); await win.waitForTimeout(250)
  t.equal('an empty trigger: the drawer says so, and where to add to it. The object has no name, so it goes by its first words, the same in the drawer, over the slide and in the panel', [await summary(), await win.locator('.tl-empty').innerText(), await win.locator('.click-label').innerText(), await panel('When Comes on click 1 is clicked').count() > 0], ['When Comes on click 1 is clicked · 0 animations · 0.00 s', 'Nothing plays when Comes on click 1 is clicked yet. Add an animation for it in the Animation tab.', 'When Comes on click 1 is clicked', true])
  await win.mouse.move(700, 400); await win.waitForTimeout(200)
  await shot('timeline-empty')
  await field('When clicked in the show').selectOption('none'); await win.waitForTimeout(150)
  await win.locator('.step-timeline').click(); await win.waitForTimeout(150)
}

t.equal('no errors', s.errors, [])
await s.close()

// ============================================================ an imported HTML slide: the page draws the object
const htmlDeck = JSON.parse(readFileSync(fixture('html-deck.scistage'), 'utf8'))
htmlDeck.slides[0].triggers = [
  { id: 't-title', on: { click: 'title-1' }, mode: 'replay', items: [{ id: 'p1', target: 'title-1', clip: 'pulse' }] },
  { id: 't-kicker', on: { click: 'kicker-1' }, mode: 'toggle', items: [{ id: 'k1', target: 'title-1', clip: 'change', set: { 'layout.x': 312 } }] }
]
const hdir = join(library, 'HTML deck')
mkdirSync(join(hdir, 'assets'), { recursive: true })
const hfile = join(hdir, 'HTML deck.scistage')
writeFileSync(hfile, JSON.stringify(htmlDeck))
const h = await launchApp({}, { library, home: true, args: [hfile] })
await h.win.waitForSelector('.thumb')
await h.win.locator('.thumb').first().click(); await h.win.waitForTimeout(300)
t.equal('page, editor: hand badges on the clickable page objects', await h.win.locator('main.canvas .html-mark.has-trigger').evaluateAll((els) => els.map((e) => e.dataset.htmlMark).sort()), ['kicker-1', 'title-1'])
await h.win.locator('main.canvas .html-mark[data-html-mark="kicker-1"] .hand-badge').hover(); await h.win.waitForTimeout(150)
t.equal("page, editor: pointing at the kicker's hand outlines what it plays", await h.win.locator('main.canvas .html-mark.marked').evaluateAll((els) => els.map((e) => e.dataset.htmlMark)), ['title-1'])
await h.win.mouse.move(2, 2)
await h.menu('present'); await h.win.waitForSelector('.presenter .stage .html-host')
const title = h.win.locator('.presenter [data-ss-id="title-1"]')
await title.waitFor()
t.equal('page: the clickable element is marked for the keyboard', await title.evaluate((e) => [e.hasAttribute('data-ss-trigger'), e.tabIndex, e.getAttribute('role')]), [true, 0, 'button'])
const ownOutline = await title.evaluate((e) => getComputedStyle(e).outlineStyle)
await title.hover(); await h.win.waitForTimeout(100)
const ringBox = await h.win.locator('.presenter .trigger-ring').boundingBox()
const elBox = await title.boundingBox()
t.ok('page hover: a ring is drawn over the page, 4 px around the element', ringBox && Math.abs(ringBox.x - (elBox.x - 4)) <= 1.5 && Math.abs(ringBox.width - (elBox.width + 8)) <= 1.5, JSON.stringify([ringBox, elBox]))
t.equal("page hover: the deck's own element is not styled", await title.evaluate((e) => getComputedStyle(e).outlineStyle), ownOutline)
await title.click(); await h.win.waitForTimeout(80)
t.equal('page click: the show stays on the slide', await h.win.locator('.presenter').evaluate((p) => [Number(p.dataset.slide), Number(p.dataset.step)]), [1, 0])
t.ok('page click: the title pulses', await h.win.evaluate(() => document.querySelector('.presenter .html-host').shadowRoot.getAnimations().length > 0))
await h.win.mouse.move(2, 2); await h.win.waitForTimeout(80)
// An object that moves while the ring shows (a transform: no ResizeObserver fires): the ring follows it.
await title.hover(); await h.win.waitForTimeout(80)
const before = await title.boundingBox()
// (Playwright's focus() does not reach into the page's shadow root here; the element's own focus() does.)
await h.win.evaluate(() => document.querySelector('.presenter .html-host').shadowRoot.querySelector('[data-ss-id="kicker-1"]').focus())
await h.win.keyboard.press('Enter'); await h.win.waitForTimeout(40)
t.equal('page: Enter on a clickable element does not move the show on', await h.win.locator('.presenter').evaluate((p) => [Number(p.dataset.slide), Number(p.dataset.step)]), [1, 0])
// Hover the title while it moves (the keyboard focus leaves the kicker first, so the ring is the title's).
await h.win.evaluate(() => document.querySelector('.presenter .html-host').shadowRoot.activeElement?.blur())
await h.win.mouse.move(2, 2)
await title.hover({ position: { x: 5, y: 5 } }); await h.win.waitForTimeout(1000)
const moved = await title.boundingBox()
const ringMoved = await h.win.locator('.presenter .trigger-ring').boundingBox()
t.ok('page move: the title moved when the kicker was pressed', moved.x > before.x + 50, JSON.stringify([before, moved]))
t.ok('page move: the ring followed it', ringMoved && Math.abs(ringMoved.x - (moved.x - 4)) <= 1.5 && Math.abs(ringMoved.width - (moved.width + 8)) <= 1.5, JSON.stringify([ringMoved, moved]))
// A card that grows under the pointer (the deck's own CSS, as when a class opens it): the ring grows with it.
await title.evaluate((e) => { e.style.minHeight = `${e.offsetHeight + 120}px` })
await h.win.waitForTimeout(150)
const grown = await title.boundingBox()
const ringGrown = await h.win.locator('.presenter .trigger-ring').boundingBox()
t.ok('page grow: the ring matches the grown box', ringGrown && grown.height > moved.height + 50 && Math.abs(ringGrown.height - (grown.height + 8)) <= 1.5, JSON.stringify([ringGrown, grown]))
await h.win.mouse.move(2, 2); await h.win.waitForTimeout(80)
t.equal('page: the ring goes when the pointer leaves', await h.win.locator('.presenter .trigger-ring').count(), 0)
t.equal('page: no errors', h.errors, [])
await h.close()
t.finish()

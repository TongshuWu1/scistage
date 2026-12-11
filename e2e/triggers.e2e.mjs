// Triggers in the slide show (spec A3): an object the presenter clicks opens and closes a card or
// plays again, without moving the show on; the slide's open trigger loops while the slide is shown.
// Checked in the animations the page really runs and in the step the show is at.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checker, fixture, FORMAT, launchApp, launchBrowser, outputDir } from './helpers.mjs'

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

// With the in-editor Studio switch on (cleanup C1.1): the drawer opens a trigger's blocks into their lanes (spec A2d).
// clipkeys checks that nothing opens with the switch off.
const s = await launchApp({ SCISTAGE_STUDIO_IN_EDITOR: '1' }, { library, home: true, args: [file] })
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
t.ok('card open: its outline is drawn again at the grown size, not stretched', await until(() => comp('card').evaluate((e) => e.querySelector(':scope > .shape > svg')?.getAttribute('height') === '340')))

await comp('card').click()
await win.waitForTimeout(50)
t.equal('card click again: the show still does not move on', await stepOf(), [1, 0])
t.ok('card click again: it plays back', (await animsOn('card')).every((a) => a.rate === -1))
await finish()
await until(async () => (await animsOn('card')).length === 0)
t.equal('card closed: its animations are taken away', [(await animsOn('card')).length, (await animsOn('detail')).length], [0, 0])
t.equal('card closed: the detail is hidden again', await visibility('detail'), 'hidden')
t.equal('card closed: the card is back to its size', await comp('card').evaluate((e) => getComputedStyle(e).height), '300px')
t.ok('card closed: and so is its outline', await until(() => comp('card').evaluate((e) => e.querySelector(':scope > .shape > svg')?.getAttribute('height') === '300')))

// ---------- toggle pressed again while closing opens it again from there
await comp('card').click(); await win.waitForTimeout(80)
await comp('card').click(); await win.waitForTimeout(40)
await comp('card').click()
// The press arrives through the show's shared state (W13): a moment later, still while closing.
t.ok('card pressed during closing: it plays forward again', await until(async () => { const a = await animsOn('card'); return a.length > 0 && a.every((x) => x.rate === 1) }, 1000))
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
// A press goes through the show's shared state (W13), so it starts a moment after the click.
await comp('card').click(); await until(async () => (await animsOn('card')).length > 0); await finish()
t.equal('before moving on: the card is open', await visibility('detail'), 'visible')
await win.locator('.presenter .stage').click({ position: { x: 20, y: 20 } })
await until(async () => (await stepOf())[1] === 1)
t.equal('a click on the slide: the show moves on', await stepOf(), [1, 1])
t.equal('T3: moved on: the card closed at once', [(await animsOn('card')).length, await visibility('detail')], [0, 'hidden'])
t.ok('T3: moved on: the slide loop keeps going', (await animsOn('spinner')).some((a) => a.iterations === Infinity))
await shot('show-click-1')

await win.keyboard.press('ArrowRight'); await until(async () => (await stepOf())[0] === 2)
await comp('x').hover(); await win.waitForTimeout(100)
await shot('hover-dark')
t.equal('T3: next slide: no loop is left running', (await win.evaluate(() => document.getAnimations().filter((a) => a.effect.getTiming().iterations === Infinity).length)), 0)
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
t.equal('editor: the strip has the Opens chip before Start, looping', await win.locator('.step-chip').evaluateAll((els) => els.map((e) => e.textContent.trim())), ['⟳Plays on open', 'Start', '1'])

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
t.equal('shown open: the slide is framed in violet, with the banner of that mode (C1.3)', [await win.locator('.canvas-stage.at-trigger').count(), await win.locator('.mode-banner.mode-trigger .mode-name').innerText(), await win.locator('.mode-banner .mode-says').innerText()], [1, 'Shown open: Q-table card clicked', 'changes you make here happen when it is clicked'])
t.equal('shown open: the card is drawn as it is once clicked', await win.locator('main.canvas .stage > .comp[data-id="card"]').evaluate((e) => e.style.height), '340px')
await shot('editor-shown-open')
// A move while shown open becomes part of opening, not of the card itself.
await win.mouse.click(...(await at(400, 150))); await win.waitForTimeout(100)
await win.keyboard.press('Shift+ArrowRight'); await win.waitForTimeout(200)
t.ok('shown open: a nudge is recorded into the trigger', await until(() => { const c = trigOf('card').items.find((i) => i.target === 'card'); return c.set['layout.x'] > 100 && c.set['layout.h'] === 340 && read().slides[0].components[0].layout.x === 100 }))
await win.locator('.mode-banner .mode-back').click(); await win.waitForTimeout(150)
t.equal('Show closed: shown closed again, no banner', [await win.locator('.canvas-stage.at-trigger').count(), await win.locator('.mode-banner').count()], [0, 0])
await panel('When Q-table card is clicked').getByRole('radio', { name: 'Open' }).click(); await win.waitForTimeout(150)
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
t.equal('Opens: the banner names it (C1.3)', [await win.locator('.mode-banner.mode-trigger .mode-name').innerText(), await win.locator('.mode-banner .mode-back').innerText()], ['When the slide opens', 'Back to Start'])
await shot('mode-opens')
t.equal('Opens: Play plays when the slide opens', await win.locator('.step-play').innerText(), 'Play on open')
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
  // A block opens in the Animation Studio (A4c PR 6): its lanes there, and Back to slide returns to the drawer.
  const studioBar = win.locator('.studio-modulebar')
  const laneNames = () => win.locator('.studio-keyrow:not(.dim):not(.studio-fold-lanes) > .studio-tl-name > span:first-child').allInnerTexts()
  const onLane = async (prop, share) => { const r = await win.locator(`.studio-keyrow:not(.dim)[data-lane="${prop}"] .tl-keyspan`).boundingBox(); return [r.x + r.width * share, r.y + r.height / 2] }
  const backToSlide = async () => { await win.getByRole('button', { name: /^Back to slide/ }).click(); await until(async () => (await win.locator('.timeline').count()) === 1); await win.waitForTimeout(200) }
  await win.locator('.step-timeline').click(); await win.waitForTimeout(200)
  t.equal('timeline, Start selected: nothing to show', await summary(), 'Start')
  await win.locator('.step-chip.opens').click(); await win.waitForTimeout(200)
  t.equal('timeline, Opens selected: it shows what plays when the slide opens, one pass, and says that it loops', [await summary(), await win.locator('.tl-loops').innerText(), await blocks()], ['When the slide opens · 1 animation · 0.60 s', 'loops 2×', ['o1 Change']])
  t.equal('a trigger has no playhead yet: the drawer says to press Play, and has no Space out starts', [await win.locator('.tl-playhead').count(), await win.locator('.tl-playhint').innerText(), await win.locator('.tl-tools').getByRole('button', { name: 'Space out starts' }).count()], [0, 'Press Play to see it', 0])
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
  t.ok('Play in the drawer plays the trigger on the slide', await win.evaluate(() => document.getAnimations().some((a) => a.effect.target.closest('[data-id]')?.dataset.id === 'spinner')))
  // A block opens into its lanes. The spinner's plain Change moves it up: a key in its lane makes an own animation.
  await win.locator('.tl-block[data-item="o1"]').dblclick()
  await until(() => studioBar.isVisible()); await win.waitForTimeout(300)
  t.match('open the block: the Studio names the plain Change after its object', (await studioBar.innerText()).replace(/\s+/g, ' '), /^Change: Rounded rectangle “Loop” Built in/)
  t.equal('and shows the lane of what the change changes', await laneNames(), ['Position Y'])
  await win.locator('[data-testid="clip-reach"]').getByRole('button', { name: 'Make my own' }).click()
  await until(() => trigOf('open').items[0].clip === 'c-change-1')
  await win.mouse.dblclick(...(await onLane('y', 0.5))); await win.waitForTimeout(200)
  t.ok('Make my own: the trigger\'s animation plays an own copy with that lane, and the new key', await until(() => trigOf('open').items[0].clip === 'c-change-1' && JSON.stringify(read().clips[0].tracks) === JSON.stringify([{ prop: 'y', keys: [{ t: 0, v: '$from' }, { t: 0.5, v: { $mix: 0.5 } }, { t: 1, v: '$to' }] }])), JSON.stringify([trigOf('open').items[0], read().clips]))
  t.ok('the Studio shows the clip as one\'s own', /^Clip: Change \(mine\) Used once · on slide 1/.test((await studioBar.innerText()).replace(/\s+/g, ' ')))
  await backToSlide()
  t.equal('Back: the drawer still shows the trigger, its block now plays the own copy', [await summary(), await blocks(), await win.locator('.tl-block[data-item="o1"]').getAttribute('aria-pressed')], ['When the slide opens · 1 animation · 0.60 s', ['o1 Change (mine)'], 'true'])
  // An object's "If clicked" trigger.
  await win.locator('.step-chip[data-click="0"]').click(); await win.waitForTimeout(100)
  await win.mouse.click(...(await at(400, 150))); await win.waitForTimeout(200)
  t.equal('timeline, the card selected: it shows what plays when the card is clicked', [await summary(), await blocks(), await win.locator('.tl-loops').count()], ['When Q-table card is clicked · 3 animations · 0.50 s', ['c1 Fade in', 'c2 Change', `${trigOf('card').items[2].id} Pulse`], 0])
  t.equal('with the drawer on the card\'s trigger, the slide is framed and labelled as that trigger', [await win.locator('.canvas-stage.at-trigger').count(), await win.locator('.mode-banner .mode-name').innerText()], [1, 'When Q-table card is clicked'])
  await win.locator('.tl-block[data-item="c1"]').dblclick()
  await until(() => studioBar.isVisible()); await win.waitForTimeout(300)
  t.equal('a block of it opens its lanes in the Studio', await laneNames(), ['Opacity'])
  await shot('timeline-clicked-lanes')
  await backToSlide()
  t.equal('and Back returns to the drawer on the trigger', await summary(), 'When Q-table card is clicked · 3 animations · 0.50 s')
  // A trigger with nothing in it yet.
  await win.mouse.click(...(await at(1200, 800))); await win.waitForTimeout(200)
  // Opens and closes starts with nothing in it. (Removing a trigger's last animation removes the trigger: cleanup C1.2.)
  await field('When clicked in the show').selectOption('toggle'); await win.waitForTimeout(250)
  // (A click trigger can no longer be empty in the editor: Opens and closes starts with one plain Change, and taking
  // the last animation away removes the trigger, cleanup C1.2. The drawer's empty message is no longer reachable for it.)
  t.equal('a new trigger: the object has no name, so it goes by its first words, the same in the drawer, over the slide and in the panel', [await summary(), await blocks(), await win.locator('.mode-banner .mode-name').innerText(), await panel('When Comes on click 1 is clicked').count() > 0], ['When Comes on click 1 is clicked · 1 animation · 0.30 s', [`${(await win.locator('.tl-block').first().getAttribute('data-item'))} Change`], 'When Comes on click 1 is clicked', true])
  await win.mouse.move(700, 400); await win.waitForTimeout(200)
  await shot('timeline-new-trigger')
  await field('When clicked in the show').selectOption('none'); await win.waitForTimeout(150)
  await win.locator('.step-timeline').click(); await win.waitForTimeout(150)
}
// An "If clicked" left with nothing in it is not kept (cleanup C1.2).
{
  const undoLabel = () => win.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Undo/.test(b.getAttribute('aria-label') ?? ''))?.getAttribute('aria-label') ?? '')
  const before = await undoLabel()
  await win.mouse.click(...(await at(1200, 200))); await win.waitForTimeout(150)
  await field('When clicked in the show').selectOption('toggle')
  t.ok('Reward: Opens and closes makes a trigger with nothing edited into it yet', await until(() => trigOf('reward')?.mode === 'toggle'))
  await win.mouse.click(...(await at(1000, 1000))); await win.waitForTimeout(300)
  t.ok('select nothing: the empty "If clicked" is gone', await until(() => !(read().slides[0].triggers ?? []).some((x) => x.on.click === 'reward')), JSON.stringify(read().slides[0].triggers))
  t.equal('and its step with it: undo is where it was before', await undoLabel(), before)
  await win.keyboard.press('Control+y'); await win.waitForTimeout(300)
  t.ok('Redo brings nothing back', !(read().slides[0].triggers ?? []).some((x) => x.on.click === 'reward') && (await undoLabel()) === before)
  // Removing the last animation of an "If clicked" removes it, in the same step.
  await win.mouse.click(...(await at(1200, 200))); await win.waitForTimeout(150)
  await field('When clicked in the show').selectOption('replay')
  t.ok('Plays each time: it pulses', await until(() => trigOf('reward')?.items.length === 1))
  await win.locator('.ord .ord-more').last().click(); await win.waitForTimeout(150)
  await win.getByRole('button', { name: 'Remove this animation' }).click(); await win.waitForTimeout(250)
  t.ok('remove its only animation: the trigger is gone from the file', await until(() => !(read().slides[0].triggers ?? []).some((x) => x.on.click === 'reward')), JSON.stringify(read().slides[0].triggers))
  t.equal('If clicked is back to Nothing, no empty panel', [await field('When clicked in the show').inputValue(), await panel('When Reward is clicked').count()], ['none', 0])
  await win.keyboard.press('Control+z')
  t.ok('one undo step brings the pulse back', await until(() => trigOf('reward')?.items.length === 1))
  await field('When clicked in the show').selectOption('none'); await win.waitForTimeout(150)
}

t.equal('no errors', s.errors, [])
await s.close()

// ============================================================ an imported HTML slide: the page draws the object
const htmlDeck = JSON.parse(readFileSync(fixture('html-deck.scistage'), 'utf8'))
htmlDeck.slides[0].triggers = [
  { id: 't-title', on: { click: 'title-1' }, mode: 'replay', items: [{ id: 'p1', target: 'title-1', clip: 'pulse' }] },
  { id: 't-kicker', on: { click: 'kicker-1' }, mode: 'toggle', items: [{ id: 'k1', target: 'title-1', clip: 'change', set: { 'layout.x': 312 } }] }
]
// Slide 2: an imported card inside its grid that opens with a class, as the importer writes it (spec A3 6),
// and its heading pulsing when the slide opens, over and over (checked in the exported page).
htmlDeck.slides[1].triggers = [
  { id: 'card-b-clicked', on: { click: 'card-b' }, mode: 'toggle', items: [{ id: 'card-b-clicked-classes', target: 'card-b', clip: 'classes', at: 0, params: { add: 'open', remove: '' } }] },
  { id: 't-open', on: { open: true }, loop: true, items: [{ id: 'o1', target: 'h3-b', clip: 'pulse' }] }
]
const hdir = join(library, 'HTML deck')
mkdirSync(join(hdir, 'assets'), { recursive: true })
const hfile = join(hdir, 'HTML deck.scistage')
writeFileSync(hfile, JSON.stringify(htmlDeck))
const h = await launchApp({}, { library, home: true, args: [hfile] })
await h.win.waitForSelector('.thumb')
// This window runs with the in-editor Studio switch off (the shipped default): the drawer never shows a trigger (C1.1).
await h.win.locator('.thumb').nth(1).click(); await h.win.waitForTimeout(300)
await h.win.locator('.step-chip.opens').click(); await h.win.waitForTimeout(150)
await h.win.locator('.step-timeline').click(); await h.win.waitForTimeout(250)
t.equal('switch off: with Opens picked, the drawer shows no trigger', [await h.win.getByTestId('timeline-summary').innerText(), await h.win.locator('.tl-loops').count(), await h.win.locator('.tl-block').count()], ['Start', 0, 0])
await h.win.locator('.step-timeline').click(); await h.win.waitForTimeout(150)
await h.win.keyboard.press('Escape'); await h.win.waitForTimeout(100)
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
// ---- the card inside its grid that opens with a class (spec A3 6, imported click interactions)
await h.win.keyboard.press('ArrowRight')
await h.win.waitForFunction(() => document.querySelector('.presenter')?.dataset.slide === '2')
const cardClasses = () => h.win.evaluate(() => [...document.querySelector('.presenter .html-host').shadowRoot.querySelector('[data-ss-id="card-b"]').classList])
const cardB = h.win.locator('.presenter [data-ss-id="card-b"]')
t.equal('class card: the nested card is clickable, the grid is not', await h.win.evaluate(() => { const r = document.querySelector('.presenter .html-host').shadowRoot; return [r.querySelector('[data-ss-id="card-b"]').hasAttribute('data-ss-trigger'), r.querySelector('[data-ss-id="grid-2"]').hasAttribute('data-ss-trigger')] }), [true, false])
await cardB.click(); await h.win.waitForTimeout(150)
t.equal('class card: a click adds the class, and the show stays on the slide', [await cardClasses(), await h.win.locator('.presenter').evaluate((p) => [Number(p.dataset.slide), Number(p.dataset.step)])], [['card', 'open'], [2, 0]])
await cardB.click()
t.ok('class card: a second click takes it away', await until(async () => !(await cardClasses()).includes('open')))
await cardB.click(); await h.win.waitForTimeout(150)
await h.win.keyboard.press('ArrowLeft'); await h.win.waitForFunction(() => document.querySelector('.presenter')?.dataset.slide === '1')
await h.win.keyboard.press('ArrowRight'); await h.win.waitForFunction(() => document.querySelector('.presenter')?.dataset.slide === '2')
t.equal('class card: leaving the slide closes it', await cardClasses(), ['card'])
await h.win.keyboard.press('Escape'); await h.win.waitForSelector('.presenter', { state: 'detached' })
await h.win.locator('.thumb').nth(1).click(); await h.win.waitForTimeout(400)
t.equal('class card, editor: the card inside its grid has its hand badge', await h.win.locator('main.canvas .html-mark.has-trigger').evaluateAll((els) => els.map((e) => e.dataset.htmlMark)), ['card-b'])
t.equal('page: no errors', h.errors, [])

// ============================================================ the exported page (spec I 9): the same triggers, played by the page's own player
const out = join(mkdtempSync(join(tmpdir(), 'scistage-trig-')), 'deck.html')
await h.win.keyboard.press('Escape'); await h.win.waitForSelector('.presenter', { state: 'detached' })
await h.stubSave(out); await h.menu('exportHtml')
t.ok('export: one file', await until(async () => /Exported/.test(await h.status().catch(() => ''))))
await h.close()
{
  const { browser, context } = await launchBrowser()
  const page = await context.newPage()
  await page.setViewportSize({ width: 1440, height: 900 })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(pathToFileURL(out).href)
  await page.waitForSelector('[data-ss-current]')
  const at = () => page.evaluate(() => [Number(document.documentElement.dataset.ssSlide), Number(document.documentElement.dataset.ssStep)])
  const el = (id) => page.locator(`[data-ss-current] [data-ss-id="${id}"]`)
  const ring = () => page.locator('ss-ring .trigger-ring:visible').boundingBox().catch(() => null)
  const running = (id) => el(id).evaluate((e) => e.getAnimations().filter((a) => a.playState === 'running').length)
  t.equal('export: the clickable elements are marked for the keyboard', await page.locator('[data-ss-current] [data-ss-trigger]').evaluateAll((els) => els.map((e) => [e.dataset.ssId, e.tabIndex, e.getAttribute('role')]).sort()), [['kicker-1', 0, 'button'], ['title-1', 0, 'button']])
  const own = await el('title-1').evaluate((e) => getComputedStyle(e).outlineStyle)
  await el('title-1').hover(); await page.waitForTimeout(100)
  const [rb, eb] = [await ring(), await el('title-1').boundingBox()]
  t.ok('export hover: a ring is drawn over the page, 4 px around the element', rb && Math.abs(rb.x - (eb.x - 4)) <= 1.5 && Math.abs(rb.width - (eb.width + 8)) <= 1.5, JSON.stringify([rb, eb]))
  t.equal("export hover: the deck's own element is not styled, and the pointer is a hand", [await el('title-1').evaluate((e) => getComputedStyle(e).outlineStyle), await el('title-1').evaluate((e) => getComputedStyle(e).cursor)], [own, 'pointer'])
  await page.screenshot({ path: join(outputDir, 'docexport-trigger-ring.png') })
  await el('title-1').click(); await page.waitForTimeout(80)
  t.equal('export click: the show stays on the slide', await at(), [1, 0])
  t.ok('export click: the title pulses', (await running('title-1')) > 0)
  await page.mouse.move(2, 2); await page.waitForTimeout(80)
  t.equal('export: the ring goes when the pointer leaves', await ring(), null)
  const before = await el('title-1').boundingBox()
  await el('kicker-1').focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(900)
  t.equal('export: Enter on a clickable element does not move the show on', await at(), [1, 0])
  const moved = await el('title-1').boundingBox()
  t.ok('export toggle: pressing the kicker moves the title', moved.x > before.x + 50, JSON.stringify([before, moved]))
  await page.keyboard.press('Enter'); await page.waitForTimeout(900)
  const back = await el('title-1').boundingBox()
  t.ok('export toggle: pressed again, the title goes back', Math.abs(back.x - before.x) < 1.5, JSON.stringify([before, back]))
  await page.keyboard.press('Tab')
  t.equal('export: Tab goes between the clickable objects', await page.evaluate(() => document.activeElement?.dataset.ssId ?? null), 'title-1')
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press('ArrowRight'); await page.waitForTimeout(300)
  t.equal('export: the arrow key goes on to slide 2', (await at())[0], 2)
  t.ok("export: slide 2's open trigger plays, and loops", (await page.evaluate(() => document.querySelector('[data-ss-current] [data-ss-id="h3-b"]').getAnimations().map((a) => a.effect.getTiming().iterations))).includes(Infinity))
  await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(200)
  t.equal('export: leaving the slide stops its loop', await page.evaluate(() => document.querySelector('[data-ss-id="h3-b"]').getAnimations().length), 0)
  t.equal('export: no errors', errors, [])
  await browser.close()
}
t.finish()

// Click animations, part 1 (spec A1a): the step strip, editing on a click, and playing clicks
// in the slide show and in the exported file. Done with the mouse and keyboard, and checked in the
// file that autosave writes and in the animations the page is really running.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checker, launchApp, launchBrowser, outputDir, FORMAT } from './helpers.mjs'

const t = checker('motion')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
let s = await launchApp({}, { library })
let { win } = s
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
const stage = () => win.locator('main.canvas .stage').first()
const at = async (x, y) => { const b = await stage().boundingBox(); return [b.x + (x / 1920) * b.width, b.y + (y / 1080) * b.height] }
const dragMouse = async (from, to) => { await win.mouse.move(...from); await win.mouse.down(); await win.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 3 }); await win.mouse.move(...to, { steps: 3 }); await win.mouse.up(); await wait(150) }
const tab = (name) => win.getByRole('tab', { name, exact: true }).click()

/** What the page is animating right now: the object, the CSS properties, the delay and whether it still runs. */
// Only what plays on the slide: the show's controls fade out on their own 2 s after the mouse last moved
// (.sc-controls, a CSS opacity transition), which a document-wide list caught when a click landed then.
const animsOf = (page) => page.evaluate(() => document.getAnimations().filter((a) => a.effect.target.closest('.presenter .stage')).map((a) => ({
  id: a.effect.target.closest('[data-id]')?.dataset.id ?? null,
  props: [...new Set(a.effect.getKeyframes().flatMap((k) => Object.keys(k)))].filter((k) => !['offset', 'easing', 'composite', 'computedOffset'].includes(k)).sort(),
  delay: a.effect.getTiming().delay,
  running: a.playState === 'running'
})))
/** The objects the show draws, in order. */
const shownOf = (page) => page.locator('.presenter .stage > .comp').evaluateAll((els) => els.map((e) => e.dataset.id))
const styleOf = (page, id, prop) => page.locator(`.presenter .stage > .comp[data-id="${id}"]`).evaluate((e, p) => getComputedStyle(e)[p], prop)
const stepOf = (page) => page.locator('.presenter').evaluate((p) => [Number(p.dataset.slide), Number(p.dataset.step)])

// ============================================================ the step strip, in the editor
await win.locator('.thumb').nth(2).click(); await wait(150)
await s.menu('addSlide'); await until(() => read().slides.length === 4)
const slide = () => read().slides[3]
const chips = () => win.locator('.step-chip').evaluateAll((els) => els.map((e) => e.textContent.trim() + (e.classList.contains('selected') ? '*' : '')))
t.equal('strip: a slide without clicks shows Start only', await chips(), ['Start*'])
t.equal('strip: play and ghosts are off at Start', [await win.locator('.step-play').isDisabled(), await win.locator('.click-label').count()], [true, 0])

await win.locator('.step-add').click()
t.ok('strip: + adds a click to the file', await until(() => slide().beats.length === 1 && slide().beats[0].items.length === 0))
t.equal('strip: and selects it', await chips(), ['Start', '1*'])
t.equal('strip: a banner on the slide says which click is being edited, what an edit does there, and the way back (C1.3)', [await win.locator('.mode-banner .mode-name').innerText(), await win.locator('.mode-banner .mode-says').innerText(), await win.locator('.mode-banner .mode-back').innerText()], ['Click 1', 'changes you make here happen on this click', 'Back to Start'])
await win.screenshot({ path: join(outputDir, 'c13-mode-click.png') })
await win.locator('.mode-banner .mode-back').click(); await wait(150)
t.equal('Back to Start: Start, no banner, no frame', [await chips(), await win.locator('.mode-banner').count(), await win.locator('.canvas-stage.at-click').count()], [['Start*', '1'], 0, 0])
await win.locator('.step-chip[data-click="1"]').click(); await wait(150)
await win.keyboard.press('Escape'); await wait(150)
t.equal('Esc with nothing selected leaves the click too', [await chips(), await win.locator('.mode-banner').count()], [['Start*', '1'], 0])
await win.locator('.step-chip[data-click="1"]').click(); await wait(150)
t.equal('strip: the play button names the click', await win.locator('.step-play').innerText(), 'Play click 1')
t.equal('strip: the slide gets a frame', await win.locator('.canvas-stage.at-click').count(), 1)

// ---------- new objects appear on the click that is selected
const shapes = () => slide().components.filter((c) => c.type === 'shape')
const draw = async (action, x1, y1, x2, y2, text) => {
  await s.menu(action); await wait(100)
  await dragMouse(await at(x1, y1), await at(x2, y2))
  if (text) { await win.keyboard.type(text, { delay: 40 }); await win.keyboard.press('Escape'); await wait(150) }
}
await draw('addRect', 200, 500, 500, 700, 'Agent')
t.ok('drawn on click 1: the shape is saved with its text', await until(() => shapes().length === 1 && JSON.stringify(shapes()[0].props.content).includes('Agent')))
const agent = shapes()[0].id
t.equal('drawn on click 1: it appears on click 1', slide().beats[0].items.map((i) => [i.target, i.clip]), [[agent, 'appear']])
t.ok('drawn on click 1: the object itself has no step', !('step' in shapes()[0]))
await win.keyboard.press('Escape'); await wait(100)

await win.locator('.step-add').click(); await until(() => slide().beats.length === 2)
await draw('addEllipse', 1300, 500, 1600, 700, 'World')
t.ok('drawn on click 2: saved', await until(() => shapes().length === 2 && JSON.stringify(shapes()[1].props.content).includes('World')))
const world = shapes()[1].id
t.equal('drawn on click 2: it appears on click 2', slide().beats[1].items.map((i) => [i.target, i.clip]), [[world, 'appear']])
await win.keyboard.press('Escape'); await wait(100)

await win.locator('.step-add').click(); await until(() => slide().beats.length === 3)
await draw('addArrow', 520, 600, 1280, 600)
t.ok('drawn on click 3: the arrow appears on click 3', await until(() => slide().beats[2].items.length === 1 && slide().beats[2].items[0].clip === 'appear'))
const arrow = slide().beats[2].items[0].target
await win.keyboard.press('Escape'); await wait(100)
t.equal('strip: three clicks, the third selected, one dot each', [await chips(), await win.locator('.step-chip .step-dots i').count()], [['Start', '1', '2', '3*'], 3])

// ---------- ghosts: what is not on the slide at the selected click
const ghosts = () => win.locator('main.canvas .comp.ghost').evaluateAll((els) => els.map((e) => e.dataset.id))
await win.locator('.step-chip[data-click="2"]').click(); await wait(150)
t.equal('click 2: the arrow, which comes on click 3, is a ghost', await ghosts(), [arrow])
await win.locator('.step-chip[data-click="1"]').click(); await wait(150)
t.equal('click 1: the ellipse and the arrow are ghosts', (await ghosts()).sort(), [world, arrow].sort())
await win.getByRole('button', { name: 'Show later clicks' }).click(); await wait(100)
t.equal('hide ghosts: they are not drawn', [await ghosts(), await win.locator(`main.canvas .comp[data-id="${world}"]`).count()], [[], 0])
await win.getByRole('button', { name: 'Show later clicks' }).click(); await wait(100)
t.equal('show ghosts again', (await ghosts()).length, 2)
await win.locator('.step-chip[data-click="0"]').click(); await wait(150)
t.equal('Start: everything is drawn in full, with the click it appears on as a badge', [await ghosts(), await win.locator('main.canvas .comp .step-badge').evaluateAll((els) => els.map((e) => e.textContent.trim()))], [[], ['1', '2', '3']])

// ---------- hovering a click outlines what it animates
await win.locator('.step-chip[data-click="2"]').hover(); await wait(100)
t.equal('hover on click 2: its object is outlined', await win.locator('main.canvas .comp.marked').evaluateAll((els) => els.map((e) => e.dataset.id)), [world])
await win.mouse.move(...(await at(960, 900))); await wait(100)

// ---------- a change on a click: move the box and turn it amber on click 2
await win.locator('.step-chip[data-click="2"]').click(); await wait(150)
await dragMouse(await at(350, 600), await at(350, 800))
const item = (click, target, clip) => slide().beats[click - 1].items.find((i) => i.target === target && i.clip === clip)
const comp = (id) => slide().components.find((c) => c.id === id)
t.ok('moved on click 2: recorded as a change on click 2', await until(() => item(2, agent, 'change')?.set['layout.y'] === 700), JSON.stringify(slide().beats[1]))
t.equal('moved on click 2: the object itself stays where it was', comp(agent).layout, { x: 200, y: 500, w: 300, h: 200 })
t.equal('moved on click 2: only what changed is recorded', Object.keys(item(2, agent, 'change').set), ['layout.y'])
const topOf = (id) => win.locator(`main.canvas .comp[data-id="${id}"]`).evaluate((e) => e.style.top)
t.equal('click 2 shows it moved', await topOf(agent), '700px')
await win.locator('.step-chip[data-click="1"]').click(); await wait(150)
t.equal('click 1 shows it where it was', await topOf(agent), '500px')
await win.locator('.step-chip[data-click="2"]').click(); await wait(150)

await win.mouse.click(...(await at(350, 800))); await wait(150)
await tab('Style')
await win.locator('.prop-panel', { hasText: 'Fill' }).locator('.prop-color').click()
await win.getByLabel('Color code').fill('#ffaa00'); await win.keyboard.press('Enter'); await wait(150)
t.ok('recoloured on click 2: joins the same change', await until(() => item(2, agent, 'change')?.set['props.fill']?.toLowerCase() === '#ffaa00' && item(2, agent, 'change').set['layout.y'] === 700), JSON.stringify(slide().beats[1]))
t.ok('recoloured on click 2: the object keeps its own colour', comp(agent).props.fill.toLowerCase() !== '#ffaa00', JSON.stringify([comp(agent).props.fill, slide().beats]))
t.equal('recoloured on click 2: still one change item for the box', slide().beats[1].items.filter((i) => i.target === agent).length, 1)
await win.keyboard.press('Escape'); await wait(100)
if (await win.locator('.color-popover').isVisible()) await win.keyboard.press('Escape')
await win.locator('.step-chip[data-click="0"]').click(); await wait(150)
t.equal('badge: the box appears on 1 and changes on 2', await win.locator(`main.canvas .comp[data-id="${agent}"] .step-badge`).innerText(), '1→2')
await win.locator('.step-chip[data-click="2"]').click(); await wait(150)

// Words and style belong to the object on every click, and the first time the app says so.
await win.mouse.click(...(await at(350, 800))); await wait(150)
await tab('Style')
const outline = win.locator('.prop-panel', { hasText: 'Outline' }).getByLabel('Width', { exact: true })
await outline.fill('9'); await outline.press('Enter'); await wait(150)
t.ok('outline width on click 2: changes the object itself', await until(() => comp(agent).props.stroke.width === 9))
t.equal('outline width on click 2: is not recorded on the click', Object.keys(item(2, agent, 'change').set).sort(), ['layout.y', 'props.fill'])
t.equal('the app says once what is recorded on the click and what applies to every click', await s.status(), 'Moves and resizes are recorded on click 2. Text and style edits apply to every click.')

// With a text box open, autosave writes the words that are being typed. It must write them into the object itself, and nothing else.
await win.mouse.dblclick(...(await at(350, 800))); await wait(300)
await win.keyboard.type('!', { delay: 40 })
t.ok('typing on click 2: autosave writes the words while the box is open', await until(() => JSON.stringify(comp(agent).props.content).includes('!')))
t.equal('typing on click 2: the saved object is still where it starts, in its own colour', [comp(agent).layout.y, comp(agent).props.fill.toLowerCase() === '#ffaa00'], [500, false])
await win.keyboard.press('Escape'); await wait(200)
t.equal('typing on click 2: after closing the box too', [comp(agent).layout.y, comp(agent).props.fill.toLowerCase() === '#ffaa00', Object.keys(item(2, agent, 'change').set).sort()], [500, false, ['layout.y', 'props.fill']])
await win.keyboard.press('Control+z'); await until(() => !JSON.stringify(comp(agent).props.content).includes('!'))

// Undo takes one edit back at a time.
await win.keyboard.press('Escape'); await wait(100)
await win.keyboard.press('Control+z'); await until(() => comp(agent).props.stroke.width !== 9)
await win.keyboard.press('Control+z')
t.ok('undo: the colour change goes, the move stays', await until(() => item(2, agent, 'change') && !('props.fill' in item(2, agent, 'change').set) && item(2, agent, 'change').set['layout.y'] === 700))
await win.keyboard.press('Control+y')
t.ok('redo: the colour is back', await until(() => item(2, agent, 'change')?.set['props.fill']?.toLowerCase() === '#ffaa00'))

// ---------- the Appears list still moves an object to another click
await win.mouse.click(...(await at(1450, 600))); await wait(150)
await tab('Animation')
t.equal('Appears: shows the click', await win.getByLabel('Appears', { exact: true }).inputValue(), '2')
await win.getByLabel('Appears', { exact: true }).selectOption('3')
t.ok('Appears: On click 3 moves its entrance', await until(() => item(3, world, 'appear') && !item(2, world, 'appear')))
await win.getByLabel('Appears', { exact: true }).selectOption('2')
t.ok('Appears: and back', await until(() => item(2, world, 'appear') && slide().beats.length === 3))
await win.keyboard.press('Escape'); await wait(100)

// ---------- screenshot for the design review: click 2 selected, the arrow as a ghost
await win.mouse.click(...(await at(350, 800))); await wait(200)
await win.screenshot({ path: join(outputDir, 'a1a-strip-click2.png') })
await win.keyboard.press('Escape'); await wait(100)

// ---------- insert and delete a click from the chip's menu
await win.locator('.step-chip[data-click="2"]').click({ button: 'right' })
await win.getByRole('menuitem', { name: 'Insert click before' }).click()
t.ok('insert before click 2: an empty click 2, the rest moves back', await until(() => slide().beats.length === 4 && slide().beats[1].items.length === 0 && !!item(3, agent, 'change') && !!item(4, arrow, 'appear')))
t.equal('insert before click 2: the new click is selected', await chips(), ['Start', '1', '2*', '3', '4'])
await win.locator('.step-chip[data-click="2"]').click({ button: 'right' })
await win.getByRole('menuitem', { name: 'Delete click' }).click()
t.ok('delete the empty click: as before', await until(() => slide().beats.length === 3 && !!item(2, agent, 'change') && !!item(3, arrow, 'appear')))
// Deleting click 2 keeps what it changed: with a click before it, the change moves there.
await win.locator('.step-chip[data-click="2"]').click({ button: 'right' })
await win.getByRole('menuitem', { name: 'Delete click' }).click()
t.ok('delete click 2: its change moves to click 1, the ellipse is there from the start', await until(() => slide().beats.length === 2 && item(1, agent, 'change')?.set['layout.y'] === 700 && !slide().beats.some((b) => b.items.some((i) => i.target === world))))
await win.keyboard.press('Control+z')
t.ok('undo brings click 2 back', await until(() => slide().beats.length === 3 && !!item(2, world, 'appear') && !!item(2, agent, 'change')))

// ---------- Esc goes back to Start; another slide is at Start too
await win.locator('.step-chip[data-click="2"]').click(); await wait(100)
await win.mouse.click(...(await at(960, 950))); await wait(100)
await win.keyboard.press('Escape'); await wait(150)
t.equal('Esc with nothing selected goes back to Start', await chips(), ['Start*', '1', '2', '3'])
await win.locator('.step-chip[data-click="3"]').click(); await wait(100)
await win.locator('.thumb').nth(1).click(); await wait(200)
t.equal('another slide: its own clicks, Start selected', await chips(), ['Start*', '1', '2'])
await win.locator('.thumb').nth(3).click(); await wait(200)
t.equal('back on the slide: Start again', await chips(), ['Start*', '1', '2', '3'])

// ---------- play a click in the editor
await win.locator('.step-chip[data-click="2"]').click(); await wait(150)
await win.locator('.step-play').click()
t.ok('play click 2: the box moves and changes colour on the slide', await until(async () => (await win.evaluate(() => document.getAnimations().filter((a) => a.effect.target.closest('main.canvas .stage')).map((a) => Object.keys(a.effect.getKeyframes()[0])).flat())).some((k) => k === 'top'), 1500))
t.ok('play click 2: then the editor is back, on click 2', await until(async () => (await win.locator('main.canvas .comp.editable').count()) >= 3 && (await chips())[2] === '2*', 3000))
t.equal('play click 2: nothing was changed', item(2, agent, 'change').set['layout.y'], 700)

// ============================================================ the slide show plays the clicks
await win.locator('.step-chip[data-click="0"]').click(); await wait(100)
await s.menu('presentCurrent'); await win.waitForSelector('.presenter .stage')
// The new slide has two empty placeholders (title, text); they are there from the start.
const fixed = (await shownOf(win)).filter((id) => ![agent, world, arrow].includes(id))
t.equal('show, start: none of the three objects', (await shownOf(win)).filter((id) => [agent, world, arrow].includes(id)), [])
await win.keyboard.press('ArrowRight'); await until(async () => (await stepOf(win))[1] === 1)
t.equal('show, click 1: the box appears, nothing animates (Appear)', [await shownOf(win), (await animsOf(win)).filter((a) => a.running).length], [[...fixed, agent], 0])
t.equal('show, click 1: the box is where it starts', await styleOf(win, agent, 'top'), '500px')
await win.keyboard.press('ArrowRight'); await until(async () => (await stepOf(win))[1] === 2)
const during = await animsOf(win)
t.equal('show, click 2: exactly its change plays, on the box', during.filter((a) => a.running).map((a) => [a.id, a.props.join()]).sort(), [[agent, 'fill'], [agent, 'top']])
const mid = parseFloat(await styleOf(win, agent, 'top'))
t.ok('show, click 2: the box is on its way', mid >= 500 && mid < 700, String(mid))
await wait(900)
t.equal('show, click 2: it ends moved, with nothing left running', [await styleOf(win, agent, 'top'), (await animsOf(win)).filter((a) => a.running).length], ['700px', 0])
t.ok('show, click 2: and amber', (await win.locator(`.presenter .stage > .comp[data-id="${agent}"] svg path`).first().getAttribute('fill')).toLowerCase() === '#ffaa00')
await win.keyboard.press('ArrowLeft'); await until(async () => (await stepOf(win))[1] === 1)
t.equal('show, back: at once where it was, nothing animates', [await styleOf(win, agent, 'top'), (await animsOf(win)).length, (await shownOf(win)).includes(world)], ['500px', 0, false])
await win.keyboard.press('Escape'); await win.waitForSelector('.presenter', { state: 'detached' })
t.equal('no errors in the editor part', s.errors, [])
await s.close()

// ============================================================ a deck with every kind of clip
// The "agent and environment loop" slide of a reinforcement learning talk, and a list shown one by one.
const shape = (id, x, y, w, h, text, more = {}) => ({ id, type: 'shape', layout: { x, y, w, h }, props: { shape: 'roundRect', fill: '#1f3a5f', stroke: { color: '#5aa7ff', width: 4 }, content: [{ type: 'p', runs: [{ text }] }], color: '#ffffff', ...more } })
const line = (id, x1, y1, x2, y2) => ({ id, type: 'line', props: { points: [[x1, y1], [x2, y2]], endCap: 'arrow', stroke: { color: '#5aa7ff', width: 6 } } })
const loopDeck = {
  schemaVersion: 6,
  title: 'Loop',
  slides: [
    {
      id: 'loop',
      components: [
        shape('agent', 300, 400, 400, 200, 'Agent'),
        shape('env', 1220, 400, 400, 200, 'Environment'),
        line('action', 700, 460, 1220, 460),
        line('reward-line', 1220, 540, 700, 540),
        { id: 'label', type: 'text', layout: { x: 810, y: 580, w: 300, h: 70 }, props: { content: [{ type: 'p', runs: [{ text: 'reward' }] }], align: 'center', color: '#445566' } }
      ],
      beats: [
        { id: 'click-1', items: [{ id: 'i1', target: 'agent', clip: 'fade-in' }] },
        { id: 'click-2', items: [{ id: 'i2', target: 'env', clip: 'fly-in', params: { direction: 'right', distance: 300 } }] },
        { id: 'click-3', items: [{ id: 'i3', target: 'action', clip: 'draw' }, { id: 'i4', target: 'reward-line', clip: 'draw', at: 300 }] },
        { id: 'click-4', items: [{ id: 'i5', target: 'label', clip: 'flash-color', params: { color: '#ffaa00' } }] },
        { id: 'click-5', items: [{ id: 'i6', target: 'agent', clip: 'change', set: { 'layout.y': 200, 'props.fill': '#ffaa00' } }, { id: 'i7', target: 'env', clip: 'fade-out' }] }
      ]
    },
    {
      id: 'points',
      components: [
        { id: 'list', type: 'text', layout: { x: 200, y: 200, w: 1400, h: 600 }, props: { reveal: 'paragraphs', content: ['one', 'two', 'three', 'four'].map((text) => ({ type: 'p', list: 'bullet', runs: [{ text }] })) } }
      ],
      beats: [{ id: 'click-1', items: [{ id: 'j1', target: 'list', clip: 'appear' }] }]
    }
  ]
}
const loopDir = join(library, 'Loop')
mkdirSync(loopDir, { recursive: true })
const loopFile = join(loopDir, 'Loop.scistage')
writeFileSync(loopFile, JSON.stringify(loopDeck))

s = await launchApp({}, { library, home: true, args: [loopFile] })
win = s.win
await win.waitForSelector('.thumb')
t.equal('loop deck: the strip shows its five clicks', await win.locator('.step-chip').count(), 6)

/** Step through the loop slide on a page that shows it (the app's show or the exported file) and check what plays. */
const playLoop = async (page, name) => {
  const key = (k) => page.keyboard.press(k)
  const stepIs = (n) => until(async () => (await stepOf(page))[1] === n)
  const freeze = (ms) => page.evaluate((ms) => document.getAnimations().forEach((a) => { a.pause(); a.currentTime = ms }), ms)
  const finish = () => page.evaluate(() => document.getAnimations().forEach((a) => a.finish()))
  const running = async () => (await animsOf(page)).filter((a) => a.running).map((a) => [a.id, a.props.join()]).sort()
  t.equal(`${name}, start: the label is there, the boxes and arrows are not`, await shownOf(page), ['label'])

  await key('ArrowRight'); await stepIs(1)
  t.equal(`${name}, click 1: Agent fades in (and is hidden until it starts)`, await running(), [['agent', 'opacity'], ['agent', 'visibility']])
  await freeze(250)
  const o = Number(await styleOf(page, 'agent', 'opacity'))
  t.ok(`${name}, click 1: half-way it is half there`, o > 0.05 && o < 0.95, String(o))
  await finish()

  await key('ArrowRight'); await stepIs(2)
  t.equal(`${name}, click 2: Environment flies in`, await running(), [['env', 'left'], ['env', 'opacity'], ['env', 'visibility']])
  await freeze(200)
  const x = parseFloat(await styleOf(page, 'env', 'left'))
  t.ok(`${name}, click 2: it comes from the right`, x > 1220 && x < 1520, String(x))
  if (name === 'show') await page.screenshot({ path: join(outputDir, 'a1a-fly-in-middle.png') })
  await finish()
  t.equal(`${name}, click 2: it lands in its place`, await styleOf(page, 'env', 'left'), '1220px')

  await key('ArrowRight'); await stepIs(3)
  const drawn = (await animsOf(page)).filter((a) => a.props.includes('strokeDashoffset')).map((a) => [a.id, a.delay]).sort()
  t.equal(`${name}, click 3: both arrows are drawn, the second 0.3 s later`, drawn, [['action', 0], ['reward-line', 300]])
  await freeze(250)
  const dash = await page.locator('.presenter .stage > .comp[data-id="action"] svg.line > line:not(.line-hit)').evaluate((e) => [getComputedStyle(e).strokeDashoffset, e.getAttribute('pathLength')])
  t.ok(`${name}, click 3: the first arrow is partly drawn`, parseFloat(dash[0]) > 0 && parseFloat(dash[0]) < 1 && dash[1] === '1', dash.join())
  t.equal(`${name}, click 3: the second has not started`, parseFloat(await page.locator('.presenter .stage > .comp[data-id="reward-line"] svg.line > line:not(.line-hit)').evaluate((e) => getComputedStyle(e).strokeDashoffset)), 1)
  await finish(); await page.waitForTimeout(100)
  t.equal(`${name}, click 3: afterwards the lines are as they were made`, await page.locator('.presenter .stage > .comp[data-id="action"] svg.line > line:not(.line-hit)').evaluate((e) => [e.getAttribute('pathLength'), e.style.strokeDasharray]), [null, ''])

  await key('ArrowRight'); await stepIs(4)
  t.equal(`${name}, click 4: the label flashes`, await running(), [['label', 'color']])
  t.equal(`${name}, click 4: from its own colour to amber and back`, await page.evaluate(() => document.getAnimations().find((a) => a.effect.target.closest('.presenter .stage')).effect.getKeyframes().map((k) => k.color)), ['rgb(68, 85, 102)', 'rgb(255, 170, 0)', 'rgb(68, 85, 102)'])
  await freeze(200)
  const flash = await page.locator('.presenter .stage > .comp[data-id="label"] .rt').evaluate((e) => getComputedStyle(e).color)
  t.ok(`${name}, click 4: on the way it is neither`, flash !== 'rgb(68, 85, 102)' && flash !== 'rgb(255, 170, 0)', flash)
  await finish()
  t.equal(`${name}, click 4: and back to its own colour`, await page.locator('.presenter .stage > .comp[data-id="label"] .rt').evaluate((e) => getComputedStyle(e).color), 'rgb(68, 85, 102)')

  await key('ArrowRight'); await stepIs(5)
  t.equal(`${name}, click 5: Agent moves and recolours, Environment fades out`, await running(), [['agent', 'fill'], ['agent', 'top'], ['env', 'opacity'], ['env', 'visibility']])
  t.ok(`${name}, click 5: Environment is still drawn while it leaves`, (await shownOf(page)).includes('env'))
  t.ok(`${name}, click 5: then it is gone, and Agent is up`, await until(async () => !(await shownOf(page)).includes('env') && (await styleOf(page, 'agent', 'top')) === '200px', 2000))
  // The last hundredths of a move already read as 200px, so give the animations a moment to end.
  t.ok(`${name}, click 5: nothing left running`, await until(async () => (await animsOf(page)).filter((a) => a.running).length === 0, 1000))

  await key('ArrowLeft'); await stepIs(4)
  t.equal(`${name}, back: click 4 shows at once`, [(await shownOf(page)).includes('env'), await styleOf(page, 'agent', 'top'), (await animsOf(page)).length], [true, '400px', 0])

  // Fast clicking: five clicks with no pause end in the right picture.
  await key('Home'); await until(async () => (await stepOf(page)).join() === '1,0')
  for (let i = 0; i < 5; i++) await key('ArrowRight')
  await stepIs(5)
  t.ok(`${name}, fast clicking: ends on click 5 with nothing half-way`, await until(async () => (await animsOf(page)).filter((a) => a.running).length === 0 && !(await shownOf(page)).includes('env'), 3000))
  t.equal(`${name}, fast clicking: the picture is the one of click 5`, [await shownOf(page), await styleOf(page, 'agent', 'top'), await styleOf(page, 'agent', 'opacity'), await styleOf(page, 'action', 'opacity')], [['agent', 'action', 'reward-line', 'label'], '200px', '1', '1'])

  // The list on the next slide: four paragraphs, four clicks.
  await key('ArrowRight'); await until(async () => (await stepOf(page)).join() === '2,0')
  const lines = async () => ((await shownOf(page)).includes('list') ? (await page.locator('.presenter .stage > .comp[data-id="list"]').innerText()).split('\n').filter((l) => l.trim() !== '').length : 0)
  // Paragraphs that are there and not hidden, read by computed style (innerText skips a box hidden at its first frame).
  const drawnParagraphs = () => page.evaluate(() => [...document.querySelectorAll('.presenter .stage > .comp[data-id="list"] .rt > *')].filter((e) => getComputedStyle(e).visibility !== 'hidden').length)
  const seen = [await lines()]
  const early = []
  for (let n = 1; n <= 4; n++) {
    await key('ArrowRight'); await until(async () => (await stepOf(page)).join() === `2,${n}`)
    // Right after the click: nothing past this click's paragraph is drawn yet.
    early.push((await drawnParagraphs()) <= n)
    await finish(); seen.push(await lines())
  }
  t.equal(`${name}, one by one: right after each click no later paragraph shows`, early, [true, true, true, true])
  t.equal(`${name}, one by one: a paragraph more on each of four clicks`, seen, [0, 1, 2, 3, 4])
  await key('ArrowRight'); await page.waitForTimeout(200)
  t.equal(`${name}, one by one: the fifth click has nowhere to go`, (await stepOf(page)).join(), '2,4')
}

await s.menu('present'); await win.waitForSelector('.presenter .stage')
await playLoop(win, 'show')
await win.keyboard.press('Escape'); await win.waitForSelector('.presenter', { state: 'detached' })

// ---------- the exported file plays the same clicks
const outDir = mkdtempSync(join(tmpdir(), 'scistage-motion-'))
const html = join(outDir, 'loop.html')
await s.stubSave(html); await s.menu('exportHtml')
await win.waitForFunction(() => /Exported|Could not/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 30000 }).catch(() => undefined)
t.match('export: one file', await s.status(), /^Exported one file/)
{
  const { browser, context } = await launchBrowser()
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(pathToFileURL(html).href); await page.waitForSelector('.presenter .stage')
  await playLoop(page, 'exported file')
  t.equal('exported file: no errors', errors, [])
  await browser.close()
}

// ---------- PDF: one page per click shows the state after each click
const pdf = join(outDir, 'loop.pdf')
await s.stubMessageBox(1); await s.stubSave(pdf); await s.menu('exportPdf')
await win.waitForFunction(() => /Exported a PDF|Could not/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 60000 }).catch(() => undefined)
t.match('PDF, one page per click: 6 pages for the loop and 5 for the list', await s.status(), /^Exported a PDF with 11 pages: /)
const pages = existsSync(pdf) ? (readFileSync(pdf).toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length : 0
t.equal('PDF: the file has 11 pages', pages, 11)
t.equal('no errors with the loop deck', s.errors, [])
await s.close()

// ============================================================ a presentation from before (format 3, with steps)
const oldDir = join(library, 'Old')
mkdirSync(oldDir, { recursive: true })
const oldFile = join(oldDir, 'Old.scistage')
const oldBox = (id, x, step) => ({ id, type: 'shape', layout: { x, y: 400, w: 200, h: 200 }, step, props: {} })
writeFileSync(oldFile, JSON.stringify({ schemaVersion: 3, title: 'Old', slides: [{ id: 's1', components: [oldBox('a', 200, 0), oldBox('b', 600, 1), oldBox('c', 1000, 3), oldBox('d', 1400, 1)] }] }))
s = await launchApp({}, { library, home: true, args: [oldFile] })
win = s.win
await win.waitForSelector('.thumb')
t.equal('format 3: opens, with the steps as three clicks', await win.locator('.step-chip').evaluateAll((els) => els.map((e) => e.textContent.trim())), ['Start', '1', '2', '3'])
t.equal('format 3: badges as before', await win.locator('main.canvas .comp .step-badge').evaluateAll((els) => els.map((e) => e.textContent.trim())), ['1', '3', '1'])
await s.menu('present'); await win.waitForSelector('.presenter .stage')
const old = [await shownOf(win)]
const frames = []
for (let n = 1; n <= 3; n++) { await win.keyboard.press('ArrowRight'); await until(async () => (await stepOf(win))[1] === n); old.push(await shownOf(win)); const now = await animsOf(win); if (now.length > 0) old.push('animated'); frames.push(now.filter((a) => a.props.includes('visibility')).length) }
t.equal('format 3: presents exactly as before, click by click', old, [['a'], ['a', 'b', 'd'], ['a', 'b', 'd'], ['a', 'b', 'c', 'd']])
// C3.1 rule: an Appear right on the click, with no length, has nothing to hide in between, so no visibility frame plays.
t.equal('format 3: steps that appear on the click play no visibility frame', frames, [0, 0, 0])
await win.keyboard.press('Escape'); await win.waitForSelector('.presenter', { state: 'detached' })
// The first change saves it in the current format.
await win.locator('.step-add').click()
t.ok('format 3: the next save writes the current format, with clicks and without steps', await until(() => { const k = JSON.parse(readFileSync(oldFile, 'utf8')); return k.schemaVersion === FORMAT && k.slides[0].beats.length === 4 && k.slides[0].components.every((c) => !('step' in c)) }))
t.equal('no errors with the old deck', s.errors, [])
await s.close()

// ============================================================ format 5 (HTML decks) still has steps
const fiveDir = join(library, 'Five')
mkdirSync(fiveDir, { recursive: true })
const fiveFile = join(fiveDir, 'Five.scistage')
writeFileSync(fiveFile, JSON.stringify({ schemaVersion: 5, title: 'Five', slides: [{ id: 's1', components: [oldBox('a', 200, 0), oldBox('b', 600, 2), oldBox('c', 1000, 1)] }] }))
s = await launchApp({}, { library, home: true, args: [fiveFile] })
win = s.win
await win.waitForSelector('.thumb')
t.equal('format 5: opens, with the steps as clicks', [await win.locator('.step-chip').evaluateAll((els) => els.map((e) => e.textContent.trim())), await win.locator('main.canvas .comp .step-badge').evaluateAll((els) => els.map((e) => e.textContent.trim()))], [['Start', '1', '2'], ['2', '1']])
await win.locator('.step-add').click()
t.ok('format 5: the next save writes the current format, with clicks and without steps', await until(() => { const k = JSON.parse(readFileSync(fiveFile, 'utf8')); return k.schemaVersion === FORMAT && k.slides[0].beats.length === 3 && k.slides[0].beats[1].items[0].target === 'b' && k.slides[0].components.every((c) => !('step' in c)) }))
t.equal('no errors with the format 5 deck', s.errors, [])
await s.close()

// ============================================================ a group that a click makes twice as wide
const pairDir = join(library, 'Pair')
mkdirSync(pairDir, { recursive: true })
const pairFile = join(pairDir, 'Pair.scistage')
const inPair = (id, x) => ({ id, type: 'shape', layout: { x, y: 0, w: 100, h: 100 }, props: {} })
writeFileSync(pairFile, JSON.stringify({ schemaVersion: 6, title: 'Pair', slides: [{ id: 's1', components: [{ id: 'pair', type: 'group', layout: { x: 400, y: 400, w: 300, h: 100 }, children: [inPair('p1', 0), inPair('p2', 200)] }], beats: [{ id: 'click-1', items: [{ id: 'i1', target: 'pair', clip: 'change', set: { 'layout.w': 600 } }] }] }] }))
s = await launchApp({}, { library, home: true, args: [pairFile] })
win = s.win
await win.waitForSelector('.thumb')
const kid = (id) => JSON.parse(readFileSync(pairFile, 'utf8')).slides[0].components[0].children.find((c) => c.id === id).layout
const drawn = (id) => win.locator(`main.canvas .comp[data-id="pair"] [data-id="${id}"]`).evaluate((e) => [parseFloat(e.style.left), parseFloat(e.style.width)])
await win.locator('.step-chip[data-click="1"]').click(); await wait(150)
t.equal('click 1: what is inside the wider group is drawn twice as wide', [await drawn('p1'), await drawn('p2')], [[0, 200], [400, 200]])
// Go into the group and drag the second object 100 to the left, as it is drawn on click 1.
await win.mouse.dblclick(...(await at(900, 450))); await wait(200)
await dragMouse(await at(900, 450), await at(800, 450))
t.ok('inside the group on click 1: the object is saved at half the distance, in the group as it is stored', await until(() => Math.abs(kid('p2').x - 150) <= 6 && kid('p2').w === 100 && kid('p1').x === 0), JSON.stringify(kid('p2')))
t.ok('inside the group on click 1: the saved deck is sound and the click still makes the group twice as wide', await until(() => { const sl = JSON.parse(readFileSync(pairFile, 'utf8')).slides[0]; const g = sl.components[0]; const set = sl.beats[0].items.find((i) => i.target === 'pair').set; return Math.abs(set['layout.w'] / g.layout.w - 2) < 0.01 }))
await win.keyboard.press('Escape'); await win.keyboard.press('Escape'); await wait(100)
await win.locator('.step-chip[data-click="1"]').click(); await wait(150)
t.ok('inside the group on click 1: and is drawn where it was dropped', Math.abs((await drawn('p2'))[0] - 300) <= 12, JSON.stringify(await drawn('p2')))
// In the show, what is inside moves and grows with the group.
await s.menu('present'); await win.waitForSelector('.presenter .stage')
await win.keyboard.press('ArrowRight'); await until(async () => (await stepOf(win))[1] === 1)
const pairAnims = await win.evaluate(() => document.getAnimations().map((a) => [a.effect.target.dataset.id, Object.keys(a.effect.getKeyframes()[0]).filter((k) => !['offset', 'easing', 'composite', 'computedOffset'].includes(k))[0]].join(':')).sort())
t.equal('show: the group grows, and the objects inside go to their new place and size with it', pairAnims, ['p1:width', 'p2:left', 'p2:width', 'pair:width'])
// Halfway through, a shape is drawn as big as its box is then: its outline is an SVG path, made again as the box grows.
const halfway = await win.evaluate(async () => {
  for (const a of document.getAnimations()) { a.pause(); a.currentTime = Number(a.effect.getComputedTiming().duration) / 2 }
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  const el = document.querySelector('.presenter .comp[data-id="pair"] [data-id="p1"]')
  const [svg, path] = [el.querySelector('svg'), el.querySelector('path')]
  const k = el.getBoundingClientRect().width / parseFloat(getComputedStyle(el).width)
  return { box: parseFloat(getComputedStyle(el).width), svg: Number(svg.getAttribute('width')), path: path.getBoundingClientRect().width / k }
})
t.ok('show: halfway, a shape that grows is drawn at the size its box has then, not at its end size', halfway.box > 110 && halfway.box < 190 && Math.abs(halfway.svg - halfway.box) < 0.5 && Math.abs(halfway.path - halfway.box) < 6, JSON.stringify(halfway))
await win.evaluate(async () => { for (const a of document.getAnimations()) a.finish(); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))) })
t.equal('show: and at its end size when the click is over', await win.evaluate(() => { const el = document.querySelector('.presenter .comp[data-id="pair"] [data-id="p1"]'); return [parseFloat(getComputedStyle(el).width), Number(el.querySelector('svg').getAttribute('width'))] }), [200, 200])
// Leaving the show while the shape is still growing: nothing is drawn for a shape that is no longer there.
await win.keyboard.press('ArrowLeft'); await until(async () => (await stepOf(win))[1] === 0)
await win.keyboard.press('ArrowRight'); await until(async () => (await stepOf(win))[1] === 1)
await win.evaluate(() => { for (const a of document.getAnimations()) a.pause() })
await win.keyboard.press('Escape'); await win.waitForSelector('.presenter', { state: 'detached' })
await win.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
t.equal('no errors with the group, also after leaving the show halfway through the click', s.errors, [])
await s.close()

t.finish()

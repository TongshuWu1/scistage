// Clip timelines, part 1 (spec A2, section 2): the timeline drawer under the slide. Blocks are dragged to
// change when an animation starts and how long it takes (grid, other blocks' edges, Alt), several are
// staggered, aligned and made the same length, each as one undo step; the playhead holds any moment of the
// click on the slide; and a clip of one's own, a saved curve and a bent path play the same in the editor,
// in the show and in the exported file. Checked in the file that autosave writes and in the running page.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checker, FORMAT, launchApp, launchBrowser, outputDir } from './helpers.mjs'

const t = checker('timeline')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const shape = (id, name, x, y, w, h, text) => ({ id, name, type: 'shape', layout: { x, y, w, h }, props: { shape: 'roundRect', content: [{ type: 'p', runs: [{ text }] }] } })
const line = (id, name, x1, y1, x2, y2) => ({ id, name, type: 'line', props: { points: [[x1, y1], [x2, y2]], endCap: 'arrow', stroke: { color: '#5aa7ff', width: 6 } } })
const deck = {
  // Clips and curves of one's own arrive with spec A2's format, which is the current one.
  schemaVersion: FORMAT,
  title: 'Loop',
  clips: [
    { id: 'c-enter-1', name: 'Drop in (mine)', kind: 'enter', ms: 800, ease: 'e-1', params: [], from: 'fly-in', custom: true, tracks: [{ prop: 'y', keys: [{ t: 0, v: { $to: true, add: -300 } }, { t: 1, v: '$to' }] }, { prop: 'opacity', keys: [{ t: 0, v: 0 }, { t: 1, v: 1 }] }] }
  ],
  eases: [{ id: 'e-1', name: 'Snap', bezier: [0.2, 0, 0, 1] }],
  slides: [
    {
      id: 'loop',
      components: [
        shape('agent', 'Agent', 300, 400, 400, 200, 'Agent'),
        shape('env', 'Environment', 1220, 400, 400, 200, 'Environment'),
        line('action', 'Action', 700, 460, 1220, 460),
        line('reward', 'Reward', 1220, 540, 700, 540),
        { id: 'label', name: 'Reward label', type: 'text', layout: { x: 810, y: 620, w: 300, h: 70 }, props: { content: [{ type: 'p', runs: [{ text: 'reward' }] }], align: 'center' } }
      ],
      beats: [
        { id: 'click-1', items: [{ id: 'i1', target: 'env', clip: 'fly-in', ease: 'linear', params: { direction: 'right', distance: 300 } }] },
        { id: 'click-2', items: [{ id: 'i3', target: 'action', clip: 'draw' }, { id: 'i4', target: 'reward', clip: 'draw', at: 500 }, { id: 'i5', target: 'label', clip: 'fade-in', at: 800 }, { id: 'i6', target: 'env', clip: 'pulse', at: 1000, params: { count: 2 } }] }
      ]
    },
    {
      id: 'path',
      components: [shape('robot', 'Robot', 300, 700, 200, 120, 'Robot'), shape('goal', 'Goal', 1500, 200, 200, 120, 'Goal'), shape('tag', 'Tag', 900, 800, 200, 120, 'Tag'), shape('flag', 'Flag', 100, 100, 200, 120, 'Flag'), shape('note', 'Note', 100, 300, 200, 120, 'Note')],
      beats: [
        {
          id: 'click-1',
          items: [
            // Along a path that bends upwards: half-way it is at x 800, and 375 px above the straight line.
            { id: 'p1', target: 'robot', clip: 'change', ms: 1000, ease: 'linear', set: { 'layout.x': 1300 }, path: { c1: [0.3, 0.5], c2: [0.7, 0.5] } },
            { id: 'p2', target: 'goal', clip: 'c-enter-1' },
            { id: 'p3', target: 'tag', clip: 'appear', at: 400 },
            // Two that leave without taking time: one on the click itself, one 0.6 s after it.
            { id: 'p4', target: 'flag', clip: 'disappear' },
            { id: 'p5', target: 'note', clip: 'disappear', at: 600 }
          ]
        }
      ]
    }
  ]
}
const dir = join(library, 'Loop')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Loop.scistage')
writeFileSync(file, JSON.stringify(deck))

const s = await launchApp({}, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')
const read = () => JSON.parse(readFileSync(file, 'utf8'))
const item = (id, slide = 0) => read().slides[slide].beats.flatMap((b) => b.items).find((x) => x.id === id)
const ats = (ids, slide = 0) => ids.map((id) => item(id, slide).at ?? 0)
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const wait = (ms) => win.waitForTimeout(ms)
const chip = (n) => win.locator(`.step-chip[data-click="${n}"]`)
const block = (id) => win.locator(`.tl-block[data-item="${id}"]`)
const blocks = () => win.locator('.tl-block').evaluateAll((els) => els.map((e) => [e.dataset.item, Number(e.dataset.at), Number(e.dataset.length), e.classList.contains('sel')]))
const picked = async () => (await blocks()).filter((b) => b[3]).map((b) => b[0])
const box = async (id) => block(id).boundingBox()
/** Pixels per millisecond of the ruler, read from a block's width and its length. */
const scaleNow = async () => (await box('i3')).width / Number(await block('i3').getAttribute('data-length'))
const lanesLeft = async () => (await win.locator('.tl-lanes').boundingBox()).x
/** Drag from a point by dx pixels. `keep` leaves the button down, to look at the drag. */
const dragBy = async (x, y, dx, { alt = false, keep = false } = {}) => {
  await win.mouse.move(x, y); await win.mouse.down()
  if (alt) await win.keyboard.down('Alt')
  await win.mouse.move(x + dx / 2, y, { steps: 3 }); await win.mouse.move(x + dx, y, { steps: 3 })
  if (keep) return
  await win.mouse.up()
  if (alt) await win.keyboard.up('Alt')
  await wait(150)
}
const middle = async (id) => { const b = await box(id); return [b.x + b.width / 2, b.y + b.height / 2] }
const comp = (id) => win.locator(`main.canvas .stage > .comp[data-id="${id}"]`)
const place = (page, sel) => page.locator(sel).evaluate((e) => { const c = getComputedStyle(e); return [parseFloat(c.left), parseFloat(c.top), Number(c.opacity)] })
/** Is the object drawn, and can it be seen? Gone from the page and fully see-through both count as not seen. */
const seen = async (page, sel) => (await page.locator(sel).count()) > 0 && (await place(page, sel))[2] > 0
const head = () => win.locator('.tl-playhead').evaluate((e) => [Number(e.dataset.ms), e.classList.contains('held')])
const tl = win.locator('.timeline')
/** Undo, and wait until autosave has written it (it takes over 400 ms). */
const undo = async () => { const before = readFileSync(file, 'utf8'); await win.keyboard.press('Control+z'); await until(() => readFileSync(file, 'utf8') !== before, 3000) }

// ============================================================ opening
t.equal('the drawer is closed at first', await win.locator('.timeline').count(), 0)
await chip(2).click(); await wait(150)
await win.keyboard.press('t'); await win.waitForSelector('.timeline')
t.equal('T opens it on a click', await win.locator('.timeline').count(), 1)
t.equal('the Timeline button is lit', await win.locator('.step-timeline').getAttribute('aria-pressed'), 'true')
t.equal('header: the click, how many animations and how long', (await win.getByTestId('timeline-summary').innerText()).trim(), 'Click 2 · 4 animations · 2.00 s')
t.equal('one row per animation, in the build order', await win.locator('.tl-name').allInnerTexts(), ['Action', 'Reward', 'Reward label', 'Environment'])
t.equal('a block from each start to each end', (await blocks()).map((b) => b.slice(0, 3)), [['i3', 0, 500], ['i4', 500, 500], ['i5', 800, 500], ['i6', 1000, 1000]])
t.equal('blocks say what plays', await win.locator('.tl-block .tl-label').allInnerTexts(), ['Draw', 'Draw', 'Fade in', 'Pulse x2'])
{
  const scale = await scaleNow()
  const [a, b] = [await box('i4'), await box('i6')]
  t.ok('a block is as wide as its time', Math.abs(a.width - 500 * scale) < 1.5 && Math.abs(b.width - 1000 * scale) < 1.5, `${a.width} ${b.width} at ${scale}`)
  t.ok('the whole click fits in the drawer', b.x + b.width < (await win.locator('.tl-scroll').boundingBox()).x + (await win.locator('.tl-scroll').boundingBox()).width)
  // Labels every 100, 200 or 500 ms, whichever is the first to be at least 56 px apart.
  const step = [100, 200, 500, 1000].find((ms) => ms * scale >= 56)
  t.equal('the ruler is labelled in seconds, at least 56 px apart', (await win.locator('.tl-tick').allInnerTexts()).slice(0, 3), ['0', (step / 1000).toFixed(1), ((2 * step) / 1000).toFixed(1)])
}
await win.keyboard.press('t'); await wait(150)
t.equal('T closes it again', await win.locator('.timeline').count(), 0)
await win.locator('.step-timeline').click(); await win.waitForSelector('.timeline')
await win.screenshot({ path: join(outputDir, 'a2a-timeline-open.png') })
{
  // Until it is dragged the drawer is as high as its rows need: header 34, ruler 24, 26 a row, 14 below.
  const h = async () => Math.round((await tl.boundingBox()).height)
  t.equal('first height: fits the four rows', await h(), 34 + 24 + 4 * 26 + 14)
  await chip(1).click(); await wait(150)
  t.equal('first height: three rows at least, for a click with one animation', await h(), 34 + 24 + 3 * 26 + 14)
  t.equal('fitted to the width: nothing to scroll sideways', await win.locator('.tl-scroll').evaluate((e) => e.scrollWidth - e.clientWidth), 0)
  const stageH = (await win.locator('main.canvas .stage').first().boundingBox()).height
  const centre = (await win.locator('main.canvas').boundingBox()).height
  t.ok('the slide keeps most of the room', stageH > centre * 0.4, `${stageH} of ${centre}`)
  await chip(2).click(); await wait(150)
}

// ============================================================ dragging a block
{
  const scale = await scaleNow()
  const [x, y] = await middle('i5')
  // 130 ms to the right: it comes to rest on the 50 ms grid.
  await dragBy(x, y, 130 * scale)
  t.ok('drag a block: the animation starts later, on the 50 ms grid', await until(() => item('i5').at === 950), String(item('i5').at))
  t.equal('drag a block: it is selected, and so is its object', [await picked(), await win.locator('.tl-name.selrow').allInnerTexts()], [['i5'], ['Reward label']])
  t.equal('the header follows', (await win.getByTestId('timeline-summary').innerText()).trim(), 'Click 2 · 4 animations · 2.00 s')
  // The slide really plays it later.
  await win.locator('.step-play').click()
  t.ok('played on the slide, the label now waits 0.95 s', await until(async () => (await win.evaluate(() => document.getAnimations().filter((a) => a.effect.target.closest('main.canvas .stage > .comp[data-id="label"]')).map((a) => a.effect.getTiming().delay))).includes(950), 2000))
  await until(async () => (await win.locator('main.canvas .overlay').count()) > 0, 5000)
  await undo()
  t.ok('one undo puts it back', await until(() => item('i5').at === 800), String(item('i5').at))

  // Near another block's start it goes there, and a guide line shows where.
  const [x2, y2] = await middle('i5')
  await dragBy(x2, y2, 190 * scale + 3, { keep: true })
  t.equal('near another block\'s start: it goes there while dragging', (await blocks()).find((b) => b[0] === 'i5')[1], 1000)
  const guide = await win.locator('.tl-guide').boundingBox()
  t.ok('a guide line shows the edge it went to', guide !== null && Math.abs(guide.x - (await box('i6')).x) < 1.5, JSON.stringify(guide))
  t.equal('nothing is saved before the button is let go', item('i5').at, 800)
  await win.mouse.up(); await wait(150)
  t.ok('let go: saved at the other block\'s start', await until(() => item('i5').at === 1000), String(item('i5').at))
  t.equal('the guide line is gone', await win.locator('.tl-guide').count(), 0)
  await undo()

  // Its end meets another block's end.
  const [x3, y3] = await middle('i4')
  await dragBy(x3, y3, 290 * scale + 2)
  t.ok('its end goes to another block\'s end', await until(() => item('i4').at === 800), String(item('i4').at))
  await undo()

  // Alt: no snapping.
  const [x4, y4] = await middle('i5')
  await dragBy(x4, y4, 133 * scale, { alt: true })
  t.ok('with Alt it stays where it is put', await until(() => Math.abs(item('i5').at - 933) <= 3 && item('i5').at % 50 !== 0), String(item('i5').at))
  await undo()

  // Never before the click.
  const [x5, y5] = await middle('i4')
  await dragBy(x5, y5, -900 * scale)
  t.ok('a block cannot start before the click', await until(() => (item('i4').at ?? 0) === 0), String(item('i4').at))
  await undo()
  t.ok('back to the starts of the file', await until(() => ats(['i3', 'i4', 'i5', 'i6']).join() === '0,500,800,1000'), ats(['i3', 'i4', 'i5', 'i6']).join())
}

// ============================================================ dragging the right edge
{
  const scale = await scaleNow()
  await block('i5').hover()
  const e = await win.locator('.tl-edge[data-edge="i5"]').boundingBox()
  await dragBy(e.x + e.width / 2, e.y + e.height / 2, 180 * scale)
  t.ok('drag the right edge: it takes longer, on the grid', await until(() => item('i5').ms === 700), String(item('i5').ms))
  t.equal('its start stays', item('i5').at, 800)
  await undo()
  t.ok('one undo puts the length back', await until(() => item('i5').ms === undefined), String(item('i5').ms))
  // A pulse that plays twice: the block is two pulses long, and the saved length is that of one.
  await block('i6').hover()
  const p = await win.locator('.tl-edge[data-edge="i6"]').boundingBox()
  await dragBy(p.x + p.width / 2, p.y + p.height / 2, -400 * scale)
  t.ok('a pulse x2 made 0.4 s shorter: each pulse is 0.2 s shorter', await until(() => item('i6').ms === 300), String(item('i6').ms))
  await undo()
  t.equal('Appear takes no time, so it has no edge to drag', await win.locator('.tl-block.instant .tl-edge').count(), 0)
}

// ============================================================ several blocks
{
  await block('i3').click(); await block('i4').click({ modifiers: ['Shift'] }); await block('i5').click({ modifiers: ['Shift'] }); await wait(100)
  t.equal('Shift-click selects several', await picked(), ['i3', 'i4', 'i5'])
  t.equal('their objects are selected on the slide', (await win.locator('.tl-name.selrow').allInnerTexts()).length, 3)
  await tl.getByRole('button', { name: 'Space starts apart', exact: true }).click()
  t.equal('Stagger asks how far apart and in which order', [await tl.getByLabel('Milliseconds between starts').inputValue(), await tl.getByLabel('Order').inputValue()], ['100', 'build'])
  await tl.getByLabel('Milliseconds between starts').fill('150'); await tl.getByRole('button', { name: 'Apply', exact: true }).click(); await wait(150)
  t.ok('stagger three: each one 0.15 s later', await until(() => ats(['i3', 'i4', 'i5']).join() === '0,150,300'), ats(['i3', 'i4', 'i5']).join())
  t.equal('the fourth keeps its start', item('i6').at, 1000)
  t.equal('the blocks moved', (await blocks()).map((b) => b[1]), [0, 150, 300, 1000])
  await undo()
  t.ok('stagger is one undo step', await until(() => ats(['i3', 'i4', 'i5']).join() === '0,500,800'), ats(['i3', 'i4', 'i5']).join())

  // By place: Action is highest on the slide, then Reward, then the label.
  await tl.getByRole('button', { name: 'Space starts apart', exact: true }).click()
  await tl.getByLabel('Order').selectOption('topToBottom'); await tl.getByLabel('Milliseconds between starts').fill('200'); await win.keyboard.press('Enter'); await wait(150)
  t.ok('stagger from top to bottom: by where the objects are', await until(() => ats(['i3', 'i4', 'i5']).join() === '0,200,400'), ats(['i3', 'i4', 'i5']).join())
  await undo()

  // Dragging one of several moves them together.
  const scale = await scaleNow()
  const [x, y] = await middle('i4')
  await dragBy(x, y, 100 * scale)
  t.ok('dragging one of the selected moves them all', await until(() => ats(['i3', 'i4', 'i5']).join() === '100,600,900'), ats(['i3', 'i4', 'i5']).join())
  await undo()
  t.ok('and it is one undo step', await until(() => ats(['i3', 'i4', 'i5']).join() === '0,500,800'), ats(['i3', 'i4', 'i5']).join())

  await tl.getByRole('button', { name: 'Align starts', exact: true }).click(); await wait(150)
  t.ok('Align starts: all at the earliest start', await until(() => ats(['i3', 'i4', 'i5']).join() === '0,0,0'), ats(['i3', 'i4', 'i5']).join())
  await undo()
  t.ok('Align starts is one undo step', await until(() => ats(['i3', 'i4', 'i5']).join() === '0,500,800'))

  await block('i5').click(); await block('i6').click({ modifiers: ['Shift'] })
  await tl.getByRole('button', { name: 'Same length', exact: true }).click(); await wait(150)
  t.ok('Same length: as long as the longest (the pulse x2 stays, the fade takes 1 s)', await until(() => item('i5').ms === 1000 && item('i6').ms === undefined), `${item('i5').ms} ${item('i6').ms}`)
  await undo()

  // A box drawn over the lanes selects what it touches.
  const lanes = await win.locator('.tl-lanes').boundingBox()
  const [b3, b4] = [await box('i3'), await box('i4')]
  await win.mouse.move(lanes.x + lanes.width - 8, b3.y - 1); await win.mouse.down()
  await win.mouse.move(b4.x + 20, b4.y + 10, { steps: 4 }); await win.mouse.move(b3.x + b3.width - 10, b4.y + b4.height - 4, { steps: 4 })
  t.equal('a box is drawn while dragging over the lanes', await win.locator('.tl-box').count(), 1)
  await win.mouse.up(); await wait(100)
  t.equal('it selects the blocks it touches', await picked(), ['i3', 'i4'])
  await win.locator('.timeline').screenshot({ path: join(outputDir, 'a2a-timeline-two-selected.png') })
  await win.screenshot({ path: join(outputDir, 'a2a-timeline-window.png') })

  // Right-click offers the same three.
  await block('i4').click({ button: 'right' }); await wait(150)
  t.equal('right-click on a selected block: the same three commands', await win.locator('.context-menu [role="menuitem"]').allInnerTexts(), ['Space starts apart…', 'Align starts', 'Same length'])
  await win.keyboard.press('Escape'); await wait(100)
  t.equal('the selection is kept', await picked(), ['i3', 'i4'])
  await win.mouse.click(lanes.x + lanes.width - 8, b3.y + 10); await wait(100)
  t.equal('a click on an empty lane selects nothing', await picked(), [])
  t.equal('with fewer than two selected the three buttons are off', await win.locator('.tl-tools button:disabled').count(), 3)

  // The keyboard moves a block too.
  await block('i5').focus(); await win.keyboard.press('ArrowRight'); await wait(150)
  t.ok('Right arrow on a block: 50 ms later', await until(() => item('i5').at === 850), String(item('i5').at))
  await win.keyboard.press('Shift+ArrowRight'); await wait(150)
  t.ok('Shift + Right arrow: 50 ms longer', await until(() => item('i5').ms === 550), String(item('i5').ms))
  await undo(); await undo()
  t.ok('both undone', await until(() => item('i5').at === 800 && item('i5').ms === undefined))
}

// ============================================================ the playhead
await chip(1).click(); await wait(200)
t.equal('another click: its own animations', (await win.getByTestId('timeline-summary').innerText()).trim(), 'Click 1 · 1 animation · 0.50 s')
{
  const rest = await place(win, 'main.canvas .stage > .comp[data-id="env"]')
  t.equal('at rest the slide shows the end of the click', [rest[0], await head()], [1220, [500, false]])
  const b = await box('i1')
  const ruler = await win.locator('.tl-ticks').boundingBox()
  // Half-way through the fly-in (even speed, 300 px from the right).
  await win.mouse.click(b.x + b.width / 2, ruler.y + ruler.height / 2); await wait(200)
  const [ms, held] = await head()
  t.ok('a press on the ruler holds that moment', held && Math.abs(ms - 250) <= 10, `${ms} ${held}`)
  const mid = await place(win, 'main.canvas .stage > .comp[data-id="env"]')
  t.ok('scrub to the middle: the object is half-way in', Math.abs(mid[0] - (1220 + 300 * (1 - ms / 500))) < 2 && mid[2] > 0.3 && mid[2] < 0.7, mid.join())
  t.match('the slide says which moment it shows, and offers the way back', await win.locator('.held-chip').innerText(), /^Click 1 at 0\.2[45] s\s*a picture of this moment · can’t be edited\s*Back to the end of click 1$/)
  {
    const [chipBox, stageBox] = [await win.locator('.held-chip').boundingBox(), await win.locator('main.canvas .stage').first().boundingBox()]
    t.ok('it sits above the slide, where the click label was', chipBox.y + chipBox.height <= stageBox.y && Math.abs(chipBox.x - stageBox.x) < 20, JSON.stringify([chipBox, stageBox]))
    t.equal('the click label itself is away meanwhile', await win.locator('.click-label:not(.held-chip)').count(), 0)
  }
  await wait(300)
  t.equal('it is held: a moment later it is still there', await place(win, 'main.canvas .stage > .comp[data-id="env"]'), mid)
  await win.screenshot({ path: join(outputDir, 'a2a-timeline-scrub.png') })
  // Dragged along the ruler, the slide follows.
  await win.mouse.move(b.x + b.width / 2, ruler.y + ruler.height / 2); await win.mouse.down(); await win.mouse.move(b.x + b.width * 0.8, ruler.y + 4, { steps: 4 })
  const later = await place(win, 'main.canvas .stage > .comp[data-id="env"]')
  await win.mouse.up(); await wait(100)
  t.ok('dragged along the ruler, the slide follows', later[0] < mid[0] - 40 && later[0] > 1220, later.join())
  await win.mouse.click(b.x + 1, ruler.y + ruler.height / 2); await wait(150)
  const first = await place(win, 'main.canvas .stage > .comp[data-id="env"]')
  t.ok('at the start it is 300 px to the right and not yet seen', Math.abs(first[0] - 1520) < 6 && first[2] < 0.05, first.join())

  // Esc lets go: the end state, which can be edited again.
  await win.mouse.click(b.x + b.width / 2, ruler.y + ruler.height / 2); await wait(150)
  await win.keyboard.press('Escape'); await wait(200)
  t.equal('Esc: back to the end of the click', [(await place(win, 'main.canvas .stage > .comp[data-id="env"]'))[0], await head(), await chip(1).getAttribute('aria-selected')], [1220, [500, false], 'true'])

  await win.mouse.click(b.x + b.width / 2, ruler.y + ruler.height / 2); await wait(150)
  await win.getByRole('button', { name: 'Back to the end of click 1', exact: true }).click(); await wait(150)
  t.equal('Back to the end of click 1 does the same', [(await head())[1], await win.locator('.held-chip').count()], [false, 0])

  // Space plays from the playhead and ends by itself.
  await win.mouse.click(b.x + b.width * 0.4, ruler.y + ruler.height / 2); await wait(150)
  const from = (await head())[0]
  await win.locator('.tl-lanes').focus().catch(() => undefined)
  await win.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur())
  await win.keyboard.press(' ')
  t.ok('Space plays on from the playhead', await until(async () => (await win.evaluate(() => document.getAnimations().filter((a) => a.effect.target.closest('main.canvas .stage > .comp[data-id="env"]')).some((a) => a.playState === 'running'))), 1000))
  t.ok('the playhead runs along', await until(async () => { const h = await head(); return h[1] && h[0] > from + 20 }, 1000))
  t.ok('at the end the slide is back at the end state', await until(async () => !(await head())[1] && (await place(win, 'main.canvas .stage > .comp[data-id="env"]'))[0] === 1220 && (await win.locator('main.canvas .overlay').count()) > 0, 3000))

  // Play starts from the beginning; Pause holds.
  await tl.getByRole('button', { name: 'Play', exact: true }).click()
  t.ok('Play: from the start of the click', await until(async () => (await head())[1], 1000))
  await tl.getByRole('button', { name: 'Pause', exact: true }).click(); await wait(150)
  const paused = await head()
  const where = await place(win, 'main.canvas .stage > .comp[data-id="env"]')
  await wait(300)
  t.equal('Pause holds the moment', [await head(), await place(win, 'main.canvas .stage > .comp[data-id="env"]')], [paused, where])
  t.ok('somewhere on the way', paused[0] > 0 && paused[0] < 500 && where[0] > 1220, `${paused[0]} ${where[0]}`)

  // Loop.
  await tl.getByRole('button', { name: 'Play again and again', exact: true }).click()
  await tl.getByRole('button', { name: 'Play', exact: true }).click()
  const seen = []
  const end = Date.now() + 1800
  while (Date.now() < end) { seen.push((await head())[0]); await wait(40) }
  const restarts = seen.filter((v, i) => i > 0 && v < seen[i - 1] - 100).length
  t.ok('with Loop on it starts again by itself', restarts >= 1, seen.join())
  await tl.getByRole('button', { name: 'Play again and again', exact: true }).click()

  // Another click lets go of the playhead.
  await chip(2).click(); await wait(250)
  t.equal('picking another click lets go of the playhead', [(await head())[1], await win.locator('main.canvas .overlay').count() > 0], [false, true])
  // A block dragged while a moment is held: the held picture is made again from the new timing.
  const b3 = await box('i3')
  const ruler2 = await win.locator('.tl-ticks').boundingBox()
  const scale = await scaleNow()
  await win.mouse.click(b3.x + 900 * scale, ruler2.y + 8); await wait(200)
  const o1 = (await place(win, 'main.canvas .stage > .comp[data-id="label"]'))[2]
  const [x, y] = await middle('i5')
  await dragBy(x, y, 100 * scale); await wait(200)
  const o2 = (await place(win, 'main.canvas .stage > .comp[data-id="label"]'))[2]
  t.ok('held at 0.9 s: the label is partly in; started 0.1 s later, it has not begun', (await head())[1] && o1 > 0.02 && o1 < 0.6 && o2 < 0.02, `${o1} ${o2}`)
  await win.keyboard.press('Escape'); await wait(150)
  await undo()
  t.ok('back to the starts of the file', await until(() => ats(['i3', 'i4', 'i5', 'i6']).join() === '0,500,800,1000'), ats(['i3', 'i4', 'i5', 'i6']).join())
}

// ============================================================ a clip of one's own, a saved curve and a bent path
await win.locator('.thumb').nth(1).click(); await wait(200)
await chip(1).click(); await wait(200)
t.equal('a clip of one\'s own is marked, with how often it is used', [await win.locator('.tl-block .tl-label').allInnerTexts(), (await win.locator('.tl-block[data-item="p2"] .tl-link').innerText()).trim()], [['Change', 'Drop in (mine)', 'Appear', 'Disappear', 'Disappear'], '1'])
t.equal('Appear is a mark at its moment', (await blocks()).map((b) => b.slice(0, 3)), [['p1', 0, 1000], ['p2', 0, 800], ['p3', 400, 0], ['p4', 0, 0], ['p5', 600, 0]])
/** The three objects with the click held at 0.5 s: Robot along the bent path, Goal dropping in, Tag already there. */
let inEditor
{
  const b = await box('p1')
  const ruler = await win.locator('.tl-ticks').boundingBox()
  await win.mouse.click(b.x + b.width / 2, ruler.y + 8); await wait(250)
  const ms = (await head())[0]
  t.ok('the playhead is at about 0.5 s', Math.abs(ms - 500) <= 10, String(ms))
  // Exactly 0.5 s, for the comparison with the show and the exported file.
  await win.evaluate(() => document.getAnimations().filter((a) => a.effect.target.closest('main.canvas .stage')).forEach((a) => { a.currentTime = 500 }))
  const E = (id) => `main.canvas .stage > .comp[data-id="${id}"]`
  inEditor = { robot: await place(win, E('robot')), goal: await place(win, E('goal')), tag: await win.locator(E('tag')).count(), flag: await seen(win, E('flag')), note: await seen(win, E('note')) }
  t.equal('Disappear on the click itself: gone at any held moment; Disappear at 0.6 s: still there at 0.5 s', [inEditor.flag, inEditor.note], [false, true])
  await win.evaluate(() => document.getAnimations().filter((a) => a.effect.target.closest('main.canvas .stage')).forEach((a) => { a.currentTime = 700 }))
  t.equal('at 0.7 s the second one is gone too', await seen(win, E('note')), false)
  await win.evaluate(() => document.getAnimations().filter((a) => a.effect.target.closest('main.canvas .stage')).forEach((a) => { a.currentTime = 500 }))
  t.ok('bent path: half-way the Robot is at x 800, 375 px above the straight line', Math.abs(inEditor.robot[0] - 800) < 1 && Math.abs(inEditor.robot[1] - 325) < 1, inEditor.robot.join())
  t.ok('own clip with a saved curve: Goal is most of the way down, and partly seen', inEditor.goal[1] > -100 + 150 && inEditor.goal[1] < 200 && inEditor.goal[2] > 0.5 && inEditor.goal[2] < 1, inEditor.goal.join())
  await win.screenshot({ path: join(outputDir, 'a2a-timeline-path-held.png') })
  await win.keyboard.press('Escape'); await wait(150)
}
const heldAt = async (page, name) => {
  await page.keyboard.press('ArrowRight')
  await until(async () => (await page.locator('.presenter').evaluate((p) => Number(p.dataset.step))) === 1)
  await page.evaluate(() => document.getAnimations().forEach((a) => { a.pause(); a.currentTime = 500 }))
  const P = (id) => `.presenter .stage > .comp[data-id="${id}"]`
  const got = { robot: await place(page, P('robot')), goal: await place(page, P('goal')), tag: await page.locator(P('tag')).count(), flag: await seen(page, P('flag')), note: await seen(page, P('note')) }
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 0.6)
  t.ok(`${name}: at 0.5 s everything is where the editor's playhead showed it`, near(got.robot, inEditor.robot) && near(got.goal, inEditor.goal) && got.tag === inEditor.tag && got.flag === inEditor.flag && got.note === inEditor.note, JSON.stringify([got, inEditor]))
  await page.evaluate(() => document.getAnimations().forEach((a) => { a.currentTime = 700 }))
  t.equal(`${name}: at 0.7 s the object that leaves at 0.6 s is gone, as under the editor's playhead`, await seen(page, P('note')), false)
  await page.evaluate(() => document.getAnimations().forEach((a) => a.finish()))
  await page.waitForTimeout(150)
  t.equal(`${name}: it ends exactly in place`, [(await place(page, '.presenter .stage > .comp[data-id="robot"]')).slice(0, 2), (await place(page, '.presenter .stage > .comp[data-id="goal"]'))], [[1300, 700], [1500, 200, 1]])
}
await s.menu('presentCurrent'); await win.waitForSelector('.presenter .stage')
await heldAt(win, 'show')
await win.keyboard.press('Escape'); await win.waitForSelector('.presenter', { state: 'detached' })

const outDir = mkdtempSync(join(tmpdir(), 'scistage-timeline-'))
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
  await page.keyboard.press('End'); await page.waitForTimeout(200)
  // The last slide opens at its start when it is reached with a key that goes to a slide.
  if ((await page.locator('.presenter').evaluate((p) => `${p.dataset.slide},${p.dataset.step}`)) !== '2,0') { await page.keyboard.press('Home'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(1500) }
  t.equal('exported file: on the second slide, before its click', await page.locator('.presenter').evaluate((p) => `${p.dataset.slide},${p.dataset.step}`), '2,0')
  await heldAt(page, 'exported file')
  t.equal('exported file: no errors', errors, [])
  await browser.close()
}

// ============================================================ remembered, and what cannot be done
{
  await chip(1).click(); await wait(150)
  const g = await win.locator('.tl-grip').boundingBox()
  await win.mouse.move(g.x + 300, g.y + 3); await win.mouse.down(); await win.mouse.move(g.x + 300, g.y - 97, { steps: 4 }); await win.mouse.up(); await wait(150)
  const dragged = Math.round((await tl.boundingBox()).height)
  t.ok('drag the top edge: the drawer is 100 px higher', Math.abs(dragged - (34 + 24 + 5 * 26 + 14 + 100)) <= 2, String(dragged))
  await win.locator('.thumb').first().click(); await wait(150)
  t.equal('a dragged height is kept on other clicks and slides', Math.round((await tl.boundingBox()).height), dragged)
}
await win.locator('.thumb').first().click(); await wait(200)
t.equal('on Start the drawer says to pick a click', await win.locator('.tl-empty').count(), 1)
await tl.getByRole('button', { name: 'Close the timeline', exact: true }).click(); await wait(100)
t.equal('closed with its own button', await win.locator('.timeline').count(), 0)
await win.keyboard.press('t'); await wait(150)
t.equal('on Start, T does not open it', await win.locator('.timeline').count(), 0)
// The build order of a click with a curve that is not one of the seven built-in ones (here the saved curve of an animation of one's own).
await win.locator('.thumb').nth(1).click(); await wait(200)
await chip(1).click(); await wait(150)
await win.getByRole('tab', { name: 'Animation', exact: true }).click(); await wait(150)
await win.getByRole('button', { name: /^Show the details of Goal/ }).click(); await wait(200)
t.equal('the details of an animation with a saved curve open: it is marked among the curves and named', [await win.getByRole('radiogroup', { name: 'Curve of Goal' }).locator('.prop-curve.on').getAttribute('aria-label'), await win.getByRole('radiogroup', { name: 'Curve of Goal' }).locator('.prop-curve-name').innerText()], ['Snap', 'Snap'])
t.equal('no errors', s.errors, [])
await s.close()
t.finish()

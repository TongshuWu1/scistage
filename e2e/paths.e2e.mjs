// Clip timelines, part 2 (spec A2, section 4): the way an object takes on a click, drawn on the slide.
// A dashed line with timing dots; dragging it bends it, two handles shape it, and the right-click list
// straightens it or turns the object along it. A turned object stays turned after the click, with no
// jump at the end. Checked in the file that autosave writes, in the show and in the exported file.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checker, FORMAT, launchApp, launchBrowser, outputDir } from './helpers.mjs'

const t = checker('paths')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const shape = (id, name, x, y, w, h, text) => ({ id, name, type: 'shape', layout: { x, y, w, h }, props: { shape: 'roundRect', content: [{ type: 'p', runs: [{ text }] }] } })
const deck = {
  schemaVersion: FORMAT,
  title: 'Paths',
  slides: [
    {
      id: 'way',
      components: [shape('robot', 'Robot', 300, 700, 200, 120, 'Robot'), shape('goal', 'Goal', 1500, 150, 200, 120, 'Goal'), shape('still', 'Still', 100, 100, 200, 120, 'Still')],
      beats: [
        {
          id: 'click-1',
          items: [
            { id: 'p1', target: 'robot', clip: 'change', ms: 1000, ease: 'slowDown', set: { 'layout.x': 1300 } },
            { id: 'p2', target: 'goal', clip: 'change', set: { 'layout.y': 400 } },
            { id: 'p3', target: 'still', clip: 'pulse' }
          ]
        }
      ]
    }
  ]
}
const dir = join(library, 'Paths')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Paths.scistage')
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
const stage = () => win.locator('main.canvas .stage').first()
/** A point of the slide (1920 x 1080) on the screen. */
const at = async (x, y) => { const b = await stage().boundingBox(); return [b.x + (x / 1920) * b.width, b.y + (y / 1080) * b.height] }
const drag = async (from, to) => { const [a, b] = [await at(...from), await at(...to)]; await win.mouse.move(...a); await win.mouse.down(); await win.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, { steps: 3 }); await win.mouse.move(...b, { steps: 3 }); await win.mouse.up(); await wait(150) }
const chip = (n) => win.locator(`.step-chip[data-click="${n}"]`)
const undo = async () => { const before = readFileSync(file, 'utf8'); await win.keyboard.press('Control+z'); await until(() => readFileSync(file, 'utf8') !== before, 3000) }
const paths = () => win.locator('.motion-path').evaluateAll((els) => els.map((e) => [e.dataset.path, e.classList.contains('on'), e.classList.contains('bent')]))
const near = (a, b, by) => Math.abs(a - b) <= by

// ============================================================ the way is drawn
t.equal('on Start no way is drawn', await win.locator('.motion-paths').count(), 0)
await chip(1).click(); await wait(200)
t.equal('on the click: one way for each object that moves, faint, none for the pulse', await paths(), [['p1', false, false], ['p2', false, false]])
t.equal('nothing to take hold of while nothing is selected', await win.locator('.mp-hit').count(), 0)
await win.mouse.click(...(await at(1450, 805))); await wait(150)
t.equal('with the Robot selected its way is lit', await paths(), [['p1', true, false], ['p2', false, false]])
{
  // From the middle of where it was to the middle of where it is now.
  const d = await win.locator('.motion-path[data-path="p1"] .mp-line').getAttribute('d')
  const nums = d.match(/-?[\d.]+/g).map(Number)
  t.equal('the line runs from the middle of the box before the click to its middle after it', [nums[0], nums[1], nums.at(-2), nums.at(-1)], [400, 760, 1400, 760])
  const dots = await win.locator('.motion-path[data-path="p1"] .mp-dot').evaluateAll((els) => els.map((e) => Number(e.getAttribute('cx'))))
  const gaps = dots.slice(1).map((x, i) => x - dots[i])
  t.equal('eleven dots mark the twelfths of its time', dots.length, 11)
  t.ok('it slows down, so the dots get closer together', gaps.every((g, i) => i === 0 || g < gaps[i - 1]) && gaps[0] > 3 * gaps.at(-1), gaps.map((g) => Math.round(g)).join())
  t.equal('a straight way has no handles yet', await win.locator('.mp-handle').count(), 0)
}

// ============================================================ bending
await drag([900, 760], [900, 560])
t.ok('drag the line: both handles are where it was dragged to (half-way along, 0.2 of its length to the left)', await until(() => { const p = item('p1').path; return p && near(p.c1[0], 0.5, 0.01) && near(p.c1[1], 0.2, 0.01) && p.c1.join() === p.c2.join() }), JSON.stringify(item('p1').path))
t.equal('the way is bent now, and has two handles', [await paths(), await win.locator('.mp-handle').count()], [[['p1', true, true], ['p2', false, false]], 2])
t.equal('the Robot is still where it was', [item('p1').set, read().slides[0].components[0].layout.x], [{ 'layout.x': 1300 }, 300])
await undo()
t.ok('one undo: straight again', await until(() => item('p1').path === undefined))
await win.keyboard.press('Control+y'); await until(() => item('p1').path !== undefined)

// The handles, one at a time. They are drawn where the path has them: c1 at (800, 560) for the box's corner, plus half the box.
{
  const h = await win.locator('.mp-handle[data-path-handle="c1"]').evaluate((e) => [Number(e.getAttribute('cx')), Number(e.getAttribute('cy'))])
  t.ok('a handle is drawn where the path has it', near(h[0], 900, 3) && near(h[1], 560, 3), h.join())
  // Both lie on one point after the first bend; the one for the end of the way is on top.
  await drag([h[0], h[1]], [1200, 360])
  t.ok('drag a handle: the end\'s handle goes there (0.8 along, 0.4 to the left), the other stays', await until(() => { const p = item('p1').path; return near(p.c2[0], 0.8, 0.01) && near(p.c2[1], 0.4, 0.01) && near(p.c1[0], 0.5, 0.01) && near(p.c1[1], 0.2, 0.01) }), JSON.stringify(item('p1').path))
  await drag([900, 560], [600, 460])
  t.ok('drag the other handle: 0.2 along, 0.3 to the left', await until(() => { const p = item('p1').path; return near(p.c1[0], 0.2, 0.01) && near(p.c1[1], 0.3, 0.01) && near(p.c2[0], 0.8, 0.01) }), JSON.stringify(item('p1').path))
  // The line is carried along when it is dragged again: both handles move by as much.
  const before = item('p1').path
  const onLine = await win.locator('.motion-path[data-path="p1"] .mp-line').evaluate((e) => { const p = e.getPointAtLength(e.getTotalLength() * 0.5); return [p.x, p.y] })
  await drag(onLine, [onLine[0], onLine[1] + 100])
  t.ok('drag the bent line down by 100: both handles go 0.1 to the right of travel', await until(() => { const p = item('p1').path; return near(p.c1[1], before.c1[1] - 0.1, 0.01) && near(p.c2[1], before.c2[1] - 0.1, 0.01) && near(p.c1[0], before.c1[0], 0.01) }), JSON.stringify(item('p1').path))
  // The small bar over the selection keeps off the way and its handles.
  const clear = () => win.evaluate(() => {
    const bar = document.querySelector('.mini-toolbar')?.getBoundingClientRect()
    if (!bar || getComputedStyle(document.querySelector('.mini-toolbar')).visibility === 'hidden') return 'no bar'
    const parts = [...document.querySelectorAll('.motion-path.on :is(.mp-dot, .mp-end, .mp-handle)')].map((e) => e.getBoundingClientRect())
    return parts.length > 0 && parts.every((r) => r.right <= bar.left || r.left >= bar.right || r.bottom <= bar.top || r.top >= bar.bottom)
  })
  await wait(200)
  t.equal('the mini toolbar does not lie on the way or its handles', await clear(), true)
  await win.screenshot({ path: join(outputDir, 'a2b-path-bent.png') })
}
// Dragging the object itself still moves the object, also where the line runs under it.
await drag([1400, 760], [1400, 860])
t.ok('the object is dragged where the line runs under it: it moves, and the bend keeps its shape', await until(() => item('p1').set['layout.y'] === 800), JSON.stringify(item('p1').set))
await undo()

// ============================================================ the right-click list
const mid = await win.locator('.motion-path[data-path="p1"] .mp-line').evaluate((e) => { const p = e.getPointAtLength(e.getTotalLength() * 0.5); return [p.x, p.y] })
await win.mouse.click(...(await at(...mid)), { button: 'right' }); await wait(150)
t.equal('right-click on the line', await win.locator('.context-menu [role="menuitem"]').allInnerTexts(), ['Straighten', 'Turn along path'])
await win.getByRole('menuitem', { name: 'Turn along path' }).click(); await wait(150)
t.ok('Turn along path: the path turns the object, and it stays turned after the click', await until(() => item('p1').path.turn === true && typeof item('p1').set.rotation === 'number'), JSON.stringify(item('p1')))
const heldTurn = item('p1').set.rotation
// It leaves towards (0.2, 0.2): 45 degrees upwards. It arrives from (0.8, 0.3): atan(0.3 / 0.2) = 56.3 degrees downwards.
t.ok('the turn is what the path turns: 45 degrees up at the start, 56.3 down at the end, so 101.3 clockwise', near(heldTurn, 101.3, 0.2), String(heldTurn))
t.ok('on the slide the Robot is drawn turned at this click', near(parseFloat(await win.locator('main.canvas .stage > .comp[data-id="robot"]').evaluate((e) => getComputedStyle(e).rotate)), heldTurn, 0.2))

/** The Robot's turn in the show: at the start, on the way, at the very end of the move, and after it. */
const turnIn = async (page, name) => {
  const R = '.presenter .stage > .comp[data-id="robot"]'
  const rot = async () => { const v = await page.locator(R).evaluate((e) => getComputedStyle(e).rotate); return v === 'none' ? 0 : parseFloat(v) }
  t.equal(`${name}: before the click it is not turned`, await rot(), 0)
  await page.keyboard.press('ArrowRight')
  await until(async () => (await page.locator('.presenter').evaluate((p) => Number(p.dataset.step))) === 1)
  const freeze = (ms) => page.evaluate((ms) => document.getAnimations().forEach((a) => { a.pause(); a.currentTime = ms }), ms)
  await freeze(0)
  const first = await rot()
  await freeze(500)
  const half = await rot()
  await freeze(999)
  const last = await rot()
  await page.evaluate(() => document.getAnimations().forEach((a) => a.finish())); await page.waitForTimeout(150)
  const after = await rot()
  t.ok(`${name}: it starts as it stood, turns on the way, and does not jump back at the end`, near(first, 0, 0.5) && half > 2 && half < heldTurn - 2 && near(last, heldTurn, 1.5) && near(after, heldTurn, 0.2), [first, half, last, after].join())
  t.equal(`${name}: the way itself is never drawn`, await page.locator('.motion-paths').count(), 0)
}
await s.menu('present'); await win.waitForSelector('.presenter .stage')
await turnIn(win, 'show')
await win.keyboard.press('Escape'); await win.waitForSelector('.presenter', { state: 'detached' })
const outDir = mkdtempSync(join(tmpdir(), 'scistage-paths-'))
const html = join(outDir, 'paths.html')
await s.stubSave(html); await s.menu('exportHtml')
await win.waitForFunction(() => /Exported|Could not/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 30000 }).catch(() => undefined)
t.match('export: one file', await s.status(), /^Exported one file/)
{
  const { browser, context } = await launchBrowser()
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(pathToFileURL(html).href); await page.waitForSelector('.presenter .stage')
  await turnIn(page, 'exported file')
  t.equal('exported file: no errors', errors, [])
  await browser.close()
}

// Straighten takes the bend and the turn away.
await chip(1).click(); await wait(200)
await win.mouse.click(...(await at(1450, 805))); await wait(150)
{
  const m = await win.locator('.motion-path[data-path="p1"] .mp-line').evaluate((e) => { const p = e.getPointAtLength(e.getTotalLength() * 0.5); return [p.x, p.y] })
  await win.mouse.click(...(await at(...m)), { button: 'right' }); await wait(150)
  t.equal('with the turn on, the list offers to stop it', await win.locator('.context-menu [role="menuitem"]').allInnerTexts(), ['Straighten', 'Stop turning along the path'])
  await win.getByRole('menuitem', { name: 'Straighten' }).click(); await wait(150)
  t.ok('Straighten: no path, and the Robot keeps its own turn after the click', await until(() => item('p1').path === undefined && JSON.stringify(item('p1').set) === '{"layout.x":1300}'), JSON.stringify(item('p1')))
  await undo()
  t.ok('one undo brings the bend and the turn back', await until(() => item('p1').path?.turn === true && item('p1').set.rotation === heldTurn))
}
t.equal('no errors', s.errors, [])
await s.close()
t.finish()

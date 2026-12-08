// Deck code in the slide show on the real page (spec I3 part 2, I 7.4): the show builds the exported page of
// spec I6 from the slides as the window draws them, and the deck's code runs in it, in the sandboxed player://
// frame. One player: the app says where the show is, the deck runtime runs the deck's enter code, and the page's
// player draws the click steps and plays the triggers. Keys and clicks the page does not take come back to the app.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FORMAT, checker, fixture, launchApp, outputDir } from './helpers.mjs'
const { demoAdapter } = await import('../src/core/deckCode.ts')

const t = checker('showpage')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const dir = join(library, 'Page with code')
mkdirSync(join(dir, 'assets'), { recursive: true })
const file = join(dir, 'Page with code.scistage')
const deck = JSON.parse(readFileSync(fixture('html-deck.scistage'), 'utf8'))
deck.schemaVersion = FORMAT
// Slide 1: the subtitle comes on click 1; the kicker opens and closes the title (a class change, as an import makes).
deck.slides[0].beats = [{ id: 'click-1', items: [{ id: 'b1', target: 'sub-1', clip: 'appear' }] }]
deck.slides[0].triggers = [{ id: 't-kicker', on: { click: 'kicker-1' }, mode: 'toggle', items: [{ id: 'k1', target: 'title-1', clip: 'classes', params: { add: 'opened' } }] }]
// Slide 2: the caption was made by the deck's code (kept as markup at import); the code makes its own again.
const caption = deck.slides[1].components.find((c) => c.id === 'html-2')
caption.html = { ...caption.html, attrs: { ...(caption.html?.attrs ?? {}), 'data-ss-made-by-code': '' } }
deck.code = [
  {
    id: 'code-1',
    name: 'Inline script 1',
    text: [
      'window.entered = [];',
      'scistage.onEnter(function (i) { window.entered.push(i + 1) });',
      // A frame element the import removed, looked up the way decks do: $('#progress').
      "document.querySelector('#progress').style.width = '10%';",
      "var p = document.createElement('p'); p.id = 'by-code'; p.textContent = 'made by code';",
      "document.querySelectorAll('[data-ss-root]')[1].appendChild(p);"
    ].join('\n')
  }
]
// A demo started on entering its slide, the way RL's are (data-demo + a `demos` table; its start() has no guard,
// so a second start makes a second loop). The import adds the adapter that starts and stops it (spec I 7.2).
deck.slides[0].root.html.attrs = { ...deck.slides[0].root.html.attrs, 'data-demo': 'spin' }
deck.code.push({
  id: 'code-2',
  name: 'Inline script 2',
  text: [
    'var demos = {}; window.spinCalls = 0; window.spinStarts = 0;',
    // It also paints a square whose colour turns, so a picture of the slide changes while it runs.
    "var sq = document.createElement('div'); sq.id = 'spin-square'; sq.style.cssText = 'position:absolute;left:1100px;top:60px;width:240px;height:240px';",
    "document.querySelectorAll('[data-ss-root]')[0].appendChild(sq);",
    'demos.spin = { raf: 0, start: function () { var d = this; window.spinStarts++; (function tick() { window.spinCalls++; sq.style.background = "hsl(" + (window.spinCalls * 7 % 360) + ",80%,50%)"; d.raf = requestAnimationFrame(tick) })() }, stop: function () { cancelAnimationFrame(this.raf); this.raf = 0 } };',
    'demos.spin.start();'
  ].join('\n')
})
deck.code.push(demoAdapter(deck.code, 1))
deck.codeStubs = ['progress']
// Slide 2's canvas is not drawn by any code, so the page paints its poster (as RL's demos show before they start).
// The boot must get past the posters in the show frame too: img.decode() stayed pending there and stopped it.
deck.slides[1].components.find((c) => c.id === 'canvas-2').props.poster = 'assets/poster.png'
copyFileSync(fixture('photo.png'), join(dir, 'assets', 'poster.png'))
// As many decks do (sample b): slides take no clicks unless .active, which only the deck's own navigation sets.
deck.styles.css += '\n.slide { pointer-events: none }\n.slide.active { pointer-events: auto }'
writeFileSync(file, JSON.stringify(deck))

const s = await launchApp({}, { library, home: true, args: [file] })
const { win } = s
const until = async (fn, ms = 8000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const frame = () => win.frames().find((f) => f.url().startsWith('player://'))
const inFrame = (fn, arg) => frame().evaluate(fn, arg)
/** [slide, click], slide counted from 1 as the presenter shows it. */
const where = () => win.locator('.presenter').evaluate((p) => [Number(p.dataset.slide), Number(p.dataset.step)])
const pageAt = () => inFrame(() => [Number(document.documentElement.dataset.ssSlide), Number(document.documentElement.dataset.ssStep), document.querySelector('[data-ss-current]')?.dataset.ssSlide])
const visible = (id) => inFrame((i) => getComputedStyle(document.querySelector(`[data-ss-id="${i}"]`)).visibility === 'visible', id)

await win.waitForSelector('.thumb')
await win.locator('.thumb').first().click()
await s.menu('present')
t.ok('the show runs the deck on its page', await until(() => win.locator('.presenter').evaluate((p) => p.dataset.code === 'running'), 20000))
t.equal("it is SciStage's exported page, not a fixture, and it boots as an exported file does (docs/export-load-order.md)", await inFrame(() => [!!document.getElementById('ss-player'), !!document.getElementById('ss-deck'), (window.__ssBoot ?? []).map((x) => x.step).join(' ')]), [true, true, 'css indent fonts made-by-code code load-listeners posters show ready'])
t.equal('one runtime on the page: the one that talks to the app', await inFrame(() => [document.querySelectorAll('script#ss-runtime').length, [...document.scripts].filter((s) => s.textContent.includes('"__ssRuntime", { value:')).length, document.getElementById('ss-runtime').textContent.includes('listen: true')]), [1, 1, true])
t.equal('the notice says the code runs, as a chip in the controls', await win.locator('.sc-controls .sc-notice.code-notice').count(), 1)
const chip = await win.locator('.sc-notice').boundingBox()
const count = await win.locator('.sc-count').boundingBox()
t.ok('the chip sits beside the counter, at the bottom right', chip && count && chip.x + chip.width <= count.x + 1 && Math.abs(chip.y + chip.height / 2 - (count.y + count.height / 2)) < 4, JSON.stringify([chip, count]))
await shootFrame('showpage-notice-chip.png')
t.ok('the boot gets past the posters in the show frame: ready, and the canvas no code draws shows its poster', await until(() => inFrame(() => {
  const c = document.getElementById('sched')
  // The frame's origin is opaque (sandboxed), so a poster drawn on the canvas taints it: tainted = painted.
  let painted
  try { painted = !!c && c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v) => v !== 0) } catch { painted = true }
  return (window.__ssBoot ?? []).some((x) => x.step === 'ready') && painted
}), 5000), JSON.stringify(await inFrame(async () => [(window.__ssBoot ?? []).map((x) => x.step), document.getElementById('sched')?.outerHTML.slice(0, 200)])))
t.equal("the page's own controls are not drawn (the app draws them)", await inFrame(() => document.querySelector('ss-ui')?.shadowRoot?.querySelector('.ss-ui-root') ?? null), null)
t.equal('the code ran: enter code for slide 1, the stub for #progress, its own element', await inFrame(() => [window.entered, document.getElementById('progress')?.hasAttribute('data-ss-stub'), document.querySelectorAll('#by-code').length]), [[1], true, 1])
t.equal('the kept copy of what the code made is gone (the code makes it)', await inFrame(() => document.querySelectorAll('[data-ss-id="html-2"]').length), 0)
t.equal('the page shows slide 1, before click 1', await pageAt(), [1, 0, 'slide-1'])
t.equal('the subtitle waits for click 1', await visible('sub-1'), false)
t.equal("pointer events: hidden slide 2 keeps the deck's own value (off)", await inFrame(() => getComputedStyle(document.querySelector('[data-ss-slide="slide-2"]')).pointerEvents), 'none')

// A click on the slide that nothing takes is the next click: the app moves, the page's player draws it.
await frame().locator('[data-ss-id="title-1"]').click()
t.ok('a click on the page moves the show on', await until(async () => JSON.stringify(await where()) === '[1,1]'))
t.ok('the page draws click 1: the subtitle shows', await until(() => visible('sub-1')))
t.ok('the notice fades out at the first move of the show', await until(async () => (await win.locator('.code-notice').count()) === 0, 1500))
t.equal('page and app agree', await pageAt(), [1, 1, 'slide-1'])

// A trigger is played by the page's player, and never moves the show.
await frame().locator('[data-ss-id="kicker-1"]').click()
t.ok('a click on the kicker opens the title', await until(() => inFrame(() => document.querySelector('[data-ss-id="title-1"]').classList.contains('opened'))))
t.equal('the show stays', await where(), [1, 1])
await frame().locator('[data-ss-id="kicker-1"]').focus()
await win.keyboard.press('Enter')
t.ok('Enter on the kicker closes it again', await until(() => inFrame(() => !document.querySelector('[data-ss-id="title-1"]').classList.contains('opened'))))
await win.waitForTimeout(200)
t.equal('Enter on a clickable object does not move the show', await where(), [1, 1])
await shootFrame('showpage-slide1.png')

// Keys in the frame come back to the app; the runtime runs the enter code, then the page shows the slide.
await frame().locator('[data-ss-id="title-1"]').evaluate((e) => e.ownerDocument.activeElement?.blur())
await win.keyboard.press('PageDown')
t.ok('PageDown in the frame goes to slide 2', await until(async () => (await where())[0] === 2))
t.ok('the page shows slide 2', await until(async () => JSON.stringify(await pageAt()) === '[2,0,"slide-2"]'))
t.equal("slide 2's enter code ran once", await inFrame(() => window.entered), [1, 2])
t.equal("the code's own element shows", await inFrame(() => document.getElementById('by-code').getBoundingClientRect().height > 0), true)
// The deck turns pointer-events off on slides without .active (slide 2's root has none): the slide showing takes them
// back, a hidden slide keeps the deck's own value, and a point on the stage never reaches a hidden slide.
t.equal('pointer events: slide 2 showing takes them back', await inFrame(() => getComputedStyle(document.querySelector('[data-ss-slide="slide-2"]')).pointerEvents), 'auto')
t.equal('a point on the stage is on the slide showing', await inFrame(() => { const r = document.querySelector('[data-ss-current]').getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('[data-ss-root]')?.dataset.ssSlide }), 'slide-2')
await shootFrame('showpage-slide2.png')
await win.keyboard.press('PageUp')
t.ok('back on slide 1, page and app agree', await until(async () => { const [a, b] = await where(); const p = await pageAt(); return a === 1 && p[0] === 1 && p[1] === b }))

// The demo on slide 1 runs while slide 1 shows, stops when it is left, and starts again (one loop) on return.
const spinRate = async () => { const a = await inFrame(() => window.spinCalls); await win.waitForTimeout(500); return (await inFrame(() => window.spinCalls)) - a }
const once = await spinRate()
t.ok('demo: slide 1 animates', once > 5, String(once))
await win.keyboard.press('PageDown')
await until(async () => (await pageAt())[0] === 2)
await win.waitForTimeout(100)
t.equal('demo: it stops when slide 1 is left', await spinRate(), 0)
for (let k = 0; k < 3; k++) {
  await win.keyboard.press('PageUp')
  await until(async () => (await pageAt())[0] === 1)
  await win.keyboard.press('PageDown')
  await until(async () => (await pageAt())[0] === 2)
}
await win.keyboard.press('PageUp')
await until(async () => (await pageAt())[0] === 1)
const again = await spinRate()
// On a failure, say what the page knew: how often the demo started, its frame request, and whether the frame draws.
const demoState = () => inFrame(() => new Promise((res) => { const t0 = performance.now(); let n = 0; const tick = () => { n++; if (performance.now() - t0 < 300) requestAnimationFrame(tick); else res({ starts: window.spinStarts, raf: demos.spin.raf, slide: window.scistage.slide, visibility: document.visibilityState, rafIn300ms: n }) }; requestAnimationFrame(tick); setTimeout(() => res({ starts: window.spinStarts, raf: demos.spin.raf, slide: window.scistage.slide, visibility: document.visibilityState, rafIn300ms: n, timedOut: true }), 1000) }))
t.ok('demo: after three round trips it runs again, as one loop (no doubles)', again > 5 && again < once * 1.5, `${once} then ${again}; ${again > 5 && again < once * 1.5 ? '' : JSON.stringify(await demoState())}`)
t.equal('demo: started once per visit (the start-up one stopped by the show)', await inFrame(() => window.spinStarts), 1 + 1 + 1 + 3 + 1)
t.equal('no errors in the app', s.errors, [])
t.equal('no code problems reported', await win.evaluate(() => window.scistage.presentInfo?.().then((i) => i?.codeErrors ?? []) ?? []), [])
await s.close()

// With a presenter view open the audience's window never shows the notice (it is said in the presenter view).
{
  const pData = mkdtempSync(join(tmpdir(), 'scistage-userdata-'))
  const p = await launchApp({}, { library, home: true, args: [file], userData: pData })
  // Pictures of a window are of the real window, not of Playwright's emulated viewport: make the two the same size.
  await p.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 880))
  await p.win.waitForSelector('.thumb')
  await p.win.locator('.thumb').first().click()
  await p.menu('present')
  await until(() => p.win.locator('.presenter').evaluate((e) => e.dataset.code === 'running'), 20000)
  t.equal('presenter: before it opens, the chip shows', await p.win.locator('.code-notice').count(), 1)
  await p.win.keyboard.press('Alt+P')
  let pv = null
  for (let i = 0; i < 100 && !pv; i++) { pv = p.app.windows().find((w) => w.url().includes('mode=presenter')); if (!pv) await new Promise((r) => setTimeout(r, 100)) }
  t.ok('presenter: the presenter window opens', !!pv)
  t.ok('presenter: the audience window no longer shows the notice', await until(async () => (await p.win.locator('.code-notice').count()) === 0, 2000))

  // Cleanup C3.3: the presenter's Now shows pictures of the audience's own slide, so what the code draws shows there,
  // and no second copy of the deck's code runs.
  await pv.waitForSelector('.pv-current')
  t.ok("presenter Now: the audience's picture", await until(() => pv.locator('.pv-current img.stage-live').isVisible(), 8000))
  const src1 = await pv.locator('.pv-current img.stage-live').getAttribute('src')
  t.ok("presenter Now: moves with the audience's demo", await until(async () => (await pv.locator('.pv-current img.stage-live').getAttribute('src')) !== src1, 3000))
  const [W, H] = [deck.canvas?.width ?? 1920, deck.canvas?.height ?? 1080]
  const colour = await pv.locator('.pv-current img.stage-live').evaluate(async (live, [W, H]) => {
    // A copy of the picture showing now: the live <img> gets a new frame 15 times a second, and decode() on an image
    // whose src changes meanwhile fails ("The source image cannot be decoded").
    const img = new Image()
    img.src = live.src
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.naturalWidth
    c.height = img.naturalHeight
    const x = c.getContext('2d')
    x.drawImage(img, 0, 0)
    // The spinning square sits at (1100..1340, 60..300) of the slide: its middle.
    const d = x.getImageData(Math.round((1220 / W) * c.width), Math.round((180 / H) * c.height), 1, 1).data
    return [d[0], d[1], d[2], c.width, c.height]
  }, [W, H])
  t.ok("presenter Now: the code's square is in the picture, in its place (saturated colour)", Math.max(...colour.slice(0, 3)) - Math.min(...colour.slice(0, 3)) > 80, JSON.stringify(colour))
  t.ok('presenter Now: the picture is no larger than the preview', colour[3] <= Math.ceil((await pv.locator('.pv-current .pv-stage').evaluate((e) => e.clientWidth * devicePixelRatio))) + 1, JSON.stringify(colour))
  t.equal('presenter: no second copy of the code runs (no page frame in the presenter window)', pv.frames().filter((f) => f.url().startsWith('player://')).length, 0)
  t.match('presenter: the notes still list what can be clicked (spec A3)', await pv.locator('.pv-clickable').innerText(), /Clickable:/)
  t.equal("presenter Now: the slide's own objects are not drawn over the picture", await pv.locator('.pv-current .stage.live .comp').evaluateAll((els) => els.filter((e) => getComputedStyle(e).visibility === 'visible').length), 0)
  t.equal("presenter Now: the deck's page drawn by the Stage is hidden under the picture", await pv.locator('.pv-current .stage.live > :not(.stage-live):not(.comp)').evaluateAll((els) => els.filter((e) => getComputedStyle(e).opacity !== '0').length), 0)
  // W13: a press on a hand-badged object in Now plays on the audience's page (the deck's code runs there), once.
  const audFrame = () => p.win.frames().find((f) => f.url().startsWith('player://'))
  const titleOpened = () => audFrame().evaluate(() => document.querySelector('[data-ss-id="title-1"]').classList.contains('opened'))
  t.equal('presenter Now (code deck): the title starts closed', await titleOpened(), false)
  const showAt = () => p.win.locator('.presenter').evaluate((e) => [Number(e.dataset.slide), Number(e.dataset.step)])
  const atBefore = await showAt()
  await pv.locator('.pv-current [data-ss-id="kicker-1"]').click()
  t.ok("presenter Now (code deck): a press on the kicker opens the title on the audience's page", await until(titleOpened, 3000))
  t.equal('presenter Now (code deck): …and the show did not move', await showAt(), atBefore)
  await pv.waitForTimeout(400)
  t.equal('presenter Now (code deck): …and stays open (played once, not twice)', await titleOpened(), true)
  // A press on the audience's page itself is played there once (it is not sent back and played again).
  await audFrame().locator('[data-ss-id="kicker-1"]').click()
  t.ok("audience page (code deck): its own press closes the title", await until(async () => !(await titleOpened()), 3000))
  await p.win.waitForTimeout(400)
  t.equal('audience page (code deck): …once (still closed after a while)', await titleOpened(), false)

  // The presenter window has the focus now: move the show from there, as a speaker would.
  // Slide 1 has a click step: press until the show is on slide 2.
  for (let i = 0; i < 4 && !/2 \/ 2/.test(await pv.locator('.presenter-view').innerText()); i++) {
    await pv.keyboard.press('PageDown')
    await new Promise((r) => setTimeout(r, 300))
  }
  await until(async () => (await pv.locator('.pv-current').evaluate((e) => e.closest('.presenter-view')?.textContent ?? '')).includes('Next'))
  t.ok('presenter Now: follows the show to slide 2', await until(() => pv.locator('.pv-current img.stage-live').evaluate(async (img, [W, H]) => {
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.naturalWidth
    c.height = img.naturalHeight
    const x = c.getContext('2d')
    x.drawImage(img, 0, 0)
    const d = x.getImageData(Math.round((1220 / W) * c.width), Math.round((180 / H) * c.height), 1, 1).data
    return Math.max(d[0], d[1], d[2]) - Math.min(d[0], d[1], d[2]) < 40
  }, [W, H]), 3000))
  await shootWindow(pv, 'showpage-presenter-now.png')
  await pv.close()
  t.ok('presenter closed: the preview stops, and the log counts its frames', await until(() => /Presenter preview: \d+ painted \+ \d+ asked-for frames in \d+ s.*\(stopped\)/.test(readFileSync(join(pData, 'logs', 'main.log'), 'utf8')), 4000))
  await p.close()
}
t.finish()

async function shootWindow(w, name) {
  const cdp = await w.context().newCDPSession(w)
  const { width, height } = await w.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false })
  await w.waitForTimeout(400)
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
  await cdp.send('Emulation.clearDeviceMetricsOverride')
  writeFileSync(join(outputDir, name), Buffer.from(data, 'base64'))
}

async function shootFrame(name) {
  const cdp = await win.context().newCDPSession(win)
  const { width, height } = await win.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false })
  await win.waitForTimeout(400)
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
  await cdp.send('Emulation.clearDeviceMetricsOverride')
  writeFileSync(join(outputDir, name), Buffer.from(data, 'base64'))
}

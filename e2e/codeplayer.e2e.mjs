// Deck code in the slide show (spec I3 part 1): a deck with code is shown in a sandboxed frame loaded from
// player://, where its inline scripts and script files run, its fonts load, its own navigation is ignored,
// and keys, clicks and errors come back to the app. Here the page is a fixture (SCISTAGE_PLAYER_FIXTURE), shown for
// the HTML deck fixture with code added to it; showpage.e2e.mjs checks SciStage's own page.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, fixture, launchApp, outputDir, root } from './helpers.mjs'

const t = checker('codeplayer')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-code-'))
const dir = join(library, 'Deck with code')
mkdirSync(join(dir, 'assets', 'code'), { recursive: true })
const file = join(dir, 'Deck with code.scistage')
const deck = JSON.parse(readFileSync(fixture('html-deck.scistage'), 'utf8'))
writeFileSync(
  file,
  JSON.stringify({
    ...deck,
    schemaVersion: 7,
    code: [
      { id: 'code-inline', name: 'Inline script 1', text: "document.getElementById('inline-ran')" },
      { id: 'code-plot', name: 'plot.js', file: 'assets/code/plot.js' }
    ],
    codeStubs: ['progress']
  })
)
copyFileSync(fixture('player/plot.js'), join(dir, 'assets', 'code', 'plot.js'))
copyFileSync(join(root, 'node_modules/katex/dist/fonts/KaTeX_Main-Regular.woff2'), join(dir, 'assets', 'KaTeX_Main-Regular.woff2'))

const s = await launchApp({ SCISTAGE_PLAYER_FIXTURE: fixture('player/deck-with-code.html') }, { library, userData, home: true })
const { win } = s
const wait = (ms) => win.waitForTimeout(ms)
const until = async (fn, ms = 8000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const codeFrame = () => win.frames().find((f) => f.url().startsWith('player://'))
const inFrame = (fn, arg) => codeFrame().evaluate(fn, arg)
const where = () => win.locator('.presenter').evaluate((p) => [Number(p.dataset.slide), Number(p.dataset.step)])
/**
 * A 2x picture of the window. A clipped Page.captureScreenshot leaves the frame (drawn in its own process)
 * partly unpainted, so the page is drawn at 2x for the picture instead, then set back.
 */
const shoot = async (page, name) => {
  const cdp = await page.context().newCDPSession(page)
  const { width, height } = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false })
  await page.waitForTimeout(400)
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
  await cdp.send('Emulation.clearDeviceMetricsOverride')
  writeFileSync(join(outputDir, name), Buffer.from(data, 'base64'))
}

await s.stubOpen([file])
await s.menu('open')
await win.waitForSelector('.thumb')
t.equal('the deck with code opens (format 7)', await win.locator('.thumb').count(), 2)
t.equal('the editor never runs deck code: no frame', await win.locator('iframe.code-frame').count(), 0)

// ---------- the show
await s.menu('present')
await win.waitForSelector('.presenter')
t.ok('the deck is drawn by its own page in a frame', await until(async () => (await win.locator('.presenter[data-code=running] iframe.code-frame.ready').count()) === 1))
const attrs = await win.locator('iframe.code-frame').evaluate((f) => ({ sandbox: f.getAttribute('sandbox'), src: f.src }))
t.equal('the frame is sandboxed: scripts only, no same origin', attrs.sandbox, 'allow-scripts')
t.ok('it loads from player://, not srcdoc', attrs.src.startsWith('player://show/'))
t.equal('the regular slide drawing is gone once the page is ready', await win.locator('.presenter .stage').count(), 0)
t.equal('the inline script ran', await inFrame(() => document.getElementById('inline-ran').textContent), 'inline script ran')
t.equal('the frame has an opaque origin', await inFrame(() => origin), 'null')
t.equal('the app page is out of reach', await inFrame(() => { try { return String(window.parent.document) } catch { return 'blocked' } }), 'blocked')
t.equal('no SciStage API beyond window.scistage', await inFrame(() => typeof window.require + typeof window.scistage.presentIntent), 'undefinedundefined')
t.ok('the deck font loaded from the project', await until(() => inFrame(async () => { await document.fonts.ready; return document.fonts.check("32px 'Fixture Serif'") && [...document.fonts].some((f) => f.family.includes('Fixture Serif') && f.status === 'loaded') })))
t.equal('the stub stands in for #progress, hidden', await inFrame(() => { const p = document.getElementById('progress'); return [p.hasAttribute('data-ss-stub'), p.style.width, p.getClientRects().length] }), [true, '10%', 0])
t.equal('slide 1 was entered', await inFrame(() => document.body.dataset.entered), '0')
t.equal('the one-time notice shows the first time', await win.locator('.code-notice').count(), 1)

// ---------- navigation belongs to SciStage
await win.locator('iframe.code-frame').focus()
await win.keyboard.press('ArrowRight')
t.ok('a key pressed in the frame moves the show', await until(async () => (await where())[0] === 2))
t.ok('the notice fades out at the first key', await until(async () => (await win.locator('.code-notice').count()) === 0, 1500))
t.equal('the deck page shows slide 2, and its file script drew the canvas', await until(() => inFrame(() => document.body.dataset.entered === '0,1' && document.body.dataset.plotted === 'yes')), true)
t.equal('only one slide root shows', await inFrame(() => [...document.querySelectorAll('[data-ss-root]')].map((r) => getComputedStyle(r).display !== 'none')), [false, true])
t.equal("the deck's own key listener was never called", await inFrame(() => document.body.dataset.deckNav ?? null), null)
await codeFrame().click('#field')
await win.keyboard.type('ab')
await win.keyboard.press('ArrowLeft')
t.equal('typing in a field of the deck stays in the field', await where(), [2, 0])
t.equal('and the field got the letters', await inFrame(() => document.getElementById('field').value), 'type hereab')
await codeFrame().click('section:not([data-ss-off]) h1', { button: 'right' })
t.ok('a right click on the slide goes back', await until(async () => (await where())[0] === 1))
await codeFrame().click('#go')
await codeFrame().click('#go')
t.equal("a click on the deck's button is the demo's, not the show's", [await where(), await inFrame(() => document.getElementById('count').textContent)], [[1, 0], '2'])
t.equal("the deck's window click handler was never called", await inFrame(() => document.body.dataset.deckNav ?? null), null)
await codeFrame().click('section:not([data-ss-off]) h1')
t.ok('a click on the slide goes forward', await until(async () => (await where())[0] === 2))
await win.keyboard.press('Home')
t.ok('Home goes to the first slide', await until(async () => (await where())[0] === 1 && (await inFrame(() => document.body.dataset.entered)) === '0,1,0,1,0'))
await win.mouse.move(400, 300)
await win.mouse.move(420, 320)
t.ok('the pointer over the frame brings the controls', await until(async () => (await win.locator('.presenter.pointer-on').count()) === 1))
await shoot(win, 'codeplayer-show.png')

// ---------- errors go to the presenter view, never a dialog
await win.keyboard.press('Alt+P')
let pv
for (let i = 0; i < 100 && !pv; i++) { pv = s.app.windows().find((w) => w.url().includes('mode=presenter')); if (!pv) await wait(100) }
t.ok('the presenter window opens', !!pv)
await pv.waitForSelector('.presenter-view')
t.ok('code problems are counted in the presenter view', await until(async () => /code problem/.test((await pv.locator('.pv-code-errors-count').textContent().catch(() => '')) ?? '')))
await pv.locator('.pv-code-errors-count').click()
const problems = await pv.locator('.pv-code-errors-list li').allTextContents()
t.ok('the missing id is listed, in words, with the id as code', problems.some((p) => p.includes("The deck's code looked for #no-such-thing, which this presentation does not have.")))
t.equal('the id is the only code part of that row', await pv.locator('.pv-code-errors-list li', { hasText: 'no-such-thing' }).locator('code').allTextContents(), ['#no-such-thing'])
t.ok('an error thrown by a script file is listed, with its message and file:line', problems.some((p) => /Uncaught Error: plot\.js failed on purpose in plot\.js:\d+/.test(p)))
t.ok('each row says on which slide (or on load)', problems.every((p) => /^(Slide \d+|On load)/.test(p)))
t.equal('the list has a header', (await pv.locator('.pv-code-errors-head').textContent()).startsWith('Code problems'), true)
console.log('  problems seen:', JSON.stringify(problems))
await shoot(pv, 'codeplayer-presenter.png')
await pv.getByRole('button', { name: 'Close', exact: true }).click()
t.equal('the close button closes the list, the count stays', [await pv.locator('.pv-code-errors-panel').count(), await pv.locator('.pv-code-errors-count').count()], [0, 1])
await pv.close()

// Back to the show window, as a person would be once the presenter window is gone. Under Xvfb there is no
// window manager to give focus back, and a key sent then once hung until the runner's limit (release thread,
// Dec 7); the step is logged so that, if it ever happens again, the log says where.
await win.bringToFront()
console.log('  presenter window closed; pressing Escape in the show window')
await win.keyboard.press('Escape')
await win.waitForSelector('.presenter', { state: 'detached' })
t.equal('the page is gone after the show', await s.app.evaluate(async ({ net }, u) => (await net.fetch(u).then((r) => r.status).catch(() => 'error')), attrs.src), 404)

// ---------- the second show: no notice again
await s.menu('present')
await win.waitForSelector('.presenter')
await until(async () => (await win.locator('iframe.code-frame.ready').count()) === 1)
t.equal('the notice is said once per deck', await win.locator('.code-notice').count(), 0)
await win.keyboard.press('Escape')
await win.waitForSelector('.presenter', { state: 'detached' })

t.equal('no errors in the app', s.errors.filter((e) => !/Autofill|DevTools|plot\.js failed on purpose/.test(e)), [])
await s.close()

// ---------- with no fixture: the show builds SciStage's own page (spec I3 part 2, see showpage.e2e), so the code runs and the notice says so
{
  const n = await launchApp({}, { library, home: true, args: [file] })
  await n.win.waitForSelector('.thumb')
  await n.menu('present')
  await n.win.waitForSelector('.presenter .stage')
  await n.win.waitForTimeout(1500)
  t.equal('own page: a code frame, and the notice that code runs', [await n.win.locator('iframe.code-frame').count(), await n.win.locator('.code-notice').count()], [1, 1])
  await n.win.waitForTimeout(3000)
  t.equal('with nothing pressed, the notice is gone after about 4 seconds', await n.win.locator('.code-notice').count(), 0)
  await n.close()
}
t.finish()

// The banner of an editing mode (cleanup C1.3): never under the mini toolbar of an object at the slide's top
// edge, and at the narrowest window it shortens its middle words instead of wrapping or losing its button.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, FORMAT, launchApp, outputDir } from './helpers.mjs'

const t = checker('mode banner')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const shape = (id, x, y, w, h, text) => ({ id, type: 'shape', layout: { x, y, w, h }, props: { shape: 'roundRect', fill: '#1f3a5f', content: [{ type: 'p', runs: [{ text }] }], color: '#ffffff' } })
const deck = {
  schemaVersion: FORMAT,
  title: 'Banner',
  slides: [{ id: 's', components: [shape('top', 0, 0, 700, 160, 'Touches the top edge'), shape('b', 900, 600, 400, 200, 'Comes on click 1')], beats: [{ id: 'c1', items: [{ id: 'i1', target: 'b', clip: 'appear' }] }] }]
}
const dir = join(library, 'Banner')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Banner.scistage')
writeFileSync(file, JSON.stringify(deck))

const s = await launchApp({}, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')
const read = () => JSON.parse(readFileSync(file, 'utf8'))
const box = (sel) => win.locator(sel).first().boundingBox()
const overlaps = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y

await win.locator('.step-chip[data-click="1"]').click(); await win.waitForTimeout(200)
// Select the object at the top edge: its mini toolbar would go above it, where the banner is.
const st = await box('main.canvas .stage')
await win.mouse.click(st.x + st.width * 0.1, st.y + st.height * 0.05); await win.waitForTimeout(400)
t.equal('the object at the top edge is selected, on click 1', [await win.locator('.mini-toolbar').count(), await win.locator('.mode-banner .mode-name').innerText()], [1, 'Click 1'])
const [banner, bar] = [await box('.mode-banner'), await box('.mini-toolbar')]
t.ok('the mini toolbar keeps off the banner', !overlaps(banner, bar), JSON.stringify([banner, bar]))
// The turn handle stands above the object, where the banner is: it must be drawn over the banner, so it can still be grabbed.
const covered = await win.locator('main.canvas .overlay .handle').evaluateAll((els) => els.filter((e) => { const r = e.getBoundingClientRect(); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return top !== e && !e.contains(top) }).length)
t.equal('and the banner covers none of the selection handles: each is on top where it is', covered, 0)
t.ok('the banner moves up, clear of the turn handle, so the handle hides none of its words (C2.1)', !overlaps(await box('.mode-banner'), await box('main.canvas .handle.rotate-handle')), JSON.stringify([await box('.mode-banner'), await box('main.canvas .handle.rotate-handle')]))
await win.screenshot({ path: join(outputDir, 'c13-top-edge.png') })

// The narrowest window the app allows.
// The narrowest window the app allows (900 wide): the page is laid out at that width, as Chromium would for a real window.
const cdp = await win.context().newCDPSession(win)
await cdp.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 700, deviceScaleFactor: 1, mobile: false })
await win.waitForTimeout(600)
t.equal('the page is 900 wide now', await win.evaluate(() => window.innerWidth), 900)
const narrow = await win.locator('.mode-banner').evaluate((b) => {
  const says = b.querySelector('.mode-says')
  const back = b.querySelector('.mode-back').getBoundingClientRect()
  const r = b.getBoundingClientRect()
  return { oneLine: r.height < 30, cut: says.scrollWidth > says.clientWidth, buttonInside: back.right <= r.right + 0.5 && back.left >= r.left, stageWidth: document.querySelector('main.canvas .stage').getBoundingClientRect().width, width: r.width }
})
t.ok('at 900 px wide the banner stays on one line, its button whole, and not wider than the slide', narrow.oneLine && narrow.buttonInside && narrow.width <= narrow.stageWidth + 16 * 1.5, JSON.stringify(narrow))
const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
writeFileSync(join(outputDir, 'c13-narrow.png'), Buffer.from(data, 'base64'))
t.ok('the file is untouched by looking', read().slides[0].components.length === 2)
t.equal('no errors', s.errors, [])
await s.close()
t.finish()

// The exported page's boot (docs/export-load-order.md, src/player/doc.tsx boot()), on a page built by the real
// page builder with the real player, in a plain browser:
// - the nine steps run in order, each finding what the steps before it did;
// - the deck's scripts run as a browser runs them: plain scripts in written order, then modules;
//   document.currentScript is the running script; DOMContentLoaded, load and window.onload still fire, in order;
// - document.write puts its markup after the script and never wipes the page;
// - the deck's font is ready when its code runs, and the kept copies of code-made elements stay until then.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createJiti } from 'jiti'
import { checker, fixture, launchBrowser, root } from './helpers.mjs'

const t = checker('code loader')
const jiti = createJiti(import.meta.url)
const { buildPlayerDocument } = await jiti.import('../src/core/playerDoc.ts')
const { deckPageRuntimeScript } = await jiti.import('../src/core/deckRuntime.ts')
const { SCHEMA_VERSION } = await jiti.import('../src/core/schema.ts')
const dir = mkdtempSync(join(tmpdir(), 'scistage-codeloader-'))
mkdirSync(join(dir, 'assets', 'code'), { recursive: true })
copyFileSync(join(root, 'node_modules/katex/dist/fonts/KaTeX_Main-Regular.woff2'), join(dir, 'assets', 'deck-font.woff2'))
const fontNow = "document.fonts.check('16px \"Deck Font\"')"
writeFileSync(join(dir, 'assets', 'code', 'ext.js'), `window.order.push('external:' + (document.currentScript?.getAttribute('src') ?? null))`)

const base = JSON.parse(readFileSync(fixture('html-deck.scistage'), 'utf8'))
const deck = {
  ...base,
  schemaVersion: SCHEMA_VERSION,
  styles: { ...base.styles, docCss: `${base.styles.docCss ?? ''}\n@font-face { font-family: 'Deck Font'; src: url(assets/deck-font.woff2) format('woff2') }` },
  code: [
    { id: 'c1', name: 'first', text: `window.order = ['first:' + ${fontNow} + ':' + document.querySelectorAll('[data-ss-made-by-code]').length + ':' + (document.currentScript?.textContent.includes('first:') ?? false)]
document.addEventListener('DOMContentLoaded', () => window.order.push('DOMContentLoaded'))
window.addEventListener('load', () => window.order.push('load'))
window.onload = () => window.order.push('onload')
document.write('<p id="written">written</p>')` },
    { id: 'c2', name: 'module', text: "window.order.push('module:' + (document.currentScript === null))", type: 'module' },
    { id: 'c3', name: 'ext.js', file: 'assets/code/ext.js' },
    { id: 'c4', name: 'data', text: '{"a": 1}', type: 'application/json', elementId: 'data' },
    { id: 'c5', name: 'last', text: "window.order.push('last:' + document.getElementById('data').type); document.write('<script>window.bad = 1<' + '/script>')" }
  ]
}
const slides = deck.slides.map((s, i) => ({ id: s.id, markup: `<section class="slide" data-ss-root="" data-ss-slide="${s.id}"><h2>Slide ${i + 1}</h2>${i === 0 ? '<p data-ss-id="m" data-ss-made-by-code="">kept copy</p>' : ''}</section>` }))
const page = buildPlayerDocument({ deck, slides, player: readFileSync(join(root, 'out', 'player-doc', 'player-doc.js'), 'utf8'), runtime: deckPageRuntimeScript([]) })
writeFileSync(join(dir, 'index.html'), page)

const { browser, context } = await launchBrowser()
const tab = await context.newPage()
const errors = []
const warnings = []
tab.on('pageerror', (e) => errors.push(e.message))
tab.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); if (m.type() === 'warning') warnings.push(m.text()) })
await tab.goto(pathToFileURL(join(dir, 'index.html')).href)
await tab.waitForFunction(() => window.__ssBoot?.some((s) => s.step === 'ready'), null, { timeout: 8000 }).catch(() => undefined)
const boot = await tab.evaluate(() => window.__ssBoot)
t.equal('the boot runs its nine steps in order', boot?.map((s) => s.step), ['css', 'indent', 'fonts', 'made-by-code', 'code', 'load-listeners', 'posters', 'show', 'ready'])
const at = (name) => boot?.find((s) => s.step === name)?.facts ?? {}
t.equal('the deck\'s families are what the page waits for', at('fonts').families, ['Deck Font'])
t.equal('the kept copies of code-made elements are there until the code is about to run', at('made-by-code').madeByCode, 1)
t.equal('when the code starts: the deck font is ready, the kept copies are gone, the CSS is in its container form', [at('code').fontsReady, at('code').madeByCode, at('code').containerCss], [true, 0, true])
t.equal('scripts in a browser\'s order: plain ones as written, then the module; then DOMContentLoaded, load, onload',
  await tab.evaluate(() => window.order),
  ['first:true:0:true', 'external:assets/code/ext.js', 'last:application/json', 'module:true', 'DOMContentLoaded', 'load', 'onload'])
t.equal('document.write puts its markup after the script, and the slides are still there', await tab.evaluate(() => [document.getElementById('written')?.previousElementSibling?.tagName ?? null, document.querySelectorAll('[data-ss-root]').length > 0, window.bad ?? null]), ['SCRIPT', true, null])
t.ok('a script written with document.write is reported, not run', warnings.some((w) => /document\.write does not run/.test(w)), JSON.stringify(warnings))
t.equal('the code ran once, in the order reported', at('posters').ran, ['inline 1', 'assets/code/ext.js', 'inline 2', 'inline 3'])
t.equal('no inert script is left, the data block is as written', await tab.evaluate(() => [document.querySelectorAll('script[type="text/x-ss-code"]').length, document.getElementById('data').type]), [0, 'application/json'])
t.equal('document.write is the browser\'s own again, and window.onload reads what the code set', await tab.evaluate(() => [Object.prototype.hasOwnProperty.call(document, 'write'), typeof window.onload]), [false, 'function'])
t.equal('the first slide shows after the code ran', at('ready').current, deck.slides[0].id)
// Code off (the presenter's Next picture): the same steps, no deck script runs, the kept copies stay.
await tab.goto(pathToFileURL(join(dir, 'index.html')).href + '?code=off')
await tab.waitForFunction(() => window.__ssBoot?.some((s) => s.step === 'ready'), null, { timeout: 8000 }).catch(() => undefined)
t.equal('code off: the same nine steps, no deck code run, the kept copy still there', await tab.evaluate(() => [window.__ssBoot.map((s) => s.step).length, window.order ?? null, !!document.querySelector('[data-ss-made-by-code]'), document.documentElement.dataset.ssSlide ?? null]), [9, null, true, '1'])
t.equal('no page errors', errors, [])
// A deck script whose file never answers (neither load nor error) is reported after SCRIPT_WAIT_MS and the boot
// goes on: the scripts after it run and the show starts. Served over http, so the file can hang.
const hangDeck = { ...deck, code: [{ id: 'h1', name: 'hang.js', file: 'assets/code/hang.js' }, { id: 'h2', name: 'after', text: "window.after = true" }] }
const hangDir = mkdtempSync(join(tmpdir(), 'scistage-codehang-'))
writeFileSync(join(hangDir, 'index.html'), buildPlayerDocument({ deck: hangDeck, slides, player: readFileSync(join(root, 'out', 'player-doc', 'player-doc.js'), 'utf8'), runtime: deckPageRuntimeScript([]) }))
const server = createServer((req, res) => {
  if (req.url?.includes('hang.js')) return // never answers
  if (req.url !== '/index.html') { res.statusCode = 404; return res.end() }
  res.setHeader('content-type', 'text/html'); res.end(readFileSync(join(hangDir, 'index.html')))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
// Its own context, online but only to this local server (the shared one is offline).
const hangTab = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage()
const hangWarnings = []
hangTab.on('console', (m) => { if (m.type() === 'warning') hangWarnings.push(m.text()) })
const t0 = Date.now()
await hangTab.goto(`http://127.0.0.1:${server.address().port}/index.html`, { waitUntil: 'domcontentloaded' })
await hangTab.waitForFunction(() => window.__ssBoot?.some((s) => s.step === 'ready'), null, { timeout: 20_000 }).catch(() => undefined)
const took = Date.now() - t0
t.equal('a script file that never answers: reported, the next script runs, the boot reaches ready', await hangTab.evaluate(() => [window.after ?? null, window.__ssBoot?.at(-1)?.step]), [true, 'ready'])
t.ok('it waited about SCRIPT_WAIT_MS (10 s) for it, no more', took >= 9_000 && took < 16_000, `${took} ms`)
t.ok('the warning names the file', hangWarnings.some((w) => /hang\.js did not load within 10 s/.test(w)), JSON.stringify(hangWarnings))
server.closeAllConnections?.(); server.close()
await browser.close()
t.finish()

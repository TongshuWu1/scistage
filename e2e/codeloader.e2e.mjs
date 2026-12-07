// Deck code waits for the deck's fonts (core/codeLoader.ts), in a plain browser: the scripts still run in the
// order written (inline, external, module), data blocks stay as written, and listeners for DOMContentLoaded,
// load and window.onload that the code adds still run, in that order, after the last script.
import { copyFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createJiti } from 'jiti'
import { checker, launchBrowser, root } from './helpers.mjs'

const t = checker('code loader')
const { codeLoaderScript, fontFaceFamilies, INERT_CODE } = await createJiti(import.meta.url).import('../src/core/codeLoader.ts')
const dir = mkdtempSync(join(tmpdir(), 'scistage-codeloader-'))
copyFileSync(join(root, 'node_modules/katex/dist/fonts/KaTeX_Main-Regular.woff2'), join(dir, 'deck-font.woff2'))
writeFileSync(join(dir, 'ext.js'), "window.order.push('external:' + document.fonts.check('16px \"Deck Font\"'))")
const css = "@font-face { font-family: 'Deck Font'; src: url(deck-font.woff2) format('woff2') }"
t.equal('the deck\'s families come from its @font-face rules', fontFaceFamilies(css + ' @font-face{font-family:"Other";src:url(x)}'), ['Deck Font', 'Other'])

const inert = (body, extra = '') => `<script type="${INERT_CODE}"${extra}>${body}</script>`
const page = (loader) => `<!doctype html><html><head><style>${css}</style></head><body>
<p id="p">text</p>
<footer id="made" data-ss-made-by-code>page 1</footer>
<script>window.order = []</script>
${loader ? inert("for (const e of document.querySelectorAll('[data-ss-made-by-code]')) e.remove()", ' id="ss-before-code"') : ''}
${(loader ? inert : (b, e = '') => `<script${e.replace(` data-ss-type="module"`, ' type="module"')}>${b}</script>`)(`
  window.order.push('inline:' + document.fonts.check('16px "Deck Font"'))
  document.addEventListener('DOMContentLoaded', () => window.order.push('DOMContentLoaded'))
  window.addEventListener('load', () => window.order.push('load'))
  window.onload = () => window.order.push('onload')
`)}
${loader ? inert('', ' src="ext.js"') : '<script src="ext.js"></script>'}
${(loader ? inert : (b, e = '') => `<script${e.replace(` data-ss-type="module"`, ' type="module"')}>${b}</script>`)("window.order.push('module')", ' data-ss-type="module"')}
<script type="application/json" id="data">{"a": 1}</script>
${(loader ? inert : (b) => `<script>${b}</script>`)("window.order.push('last inline'); window.dataText = document.getElementById('data').textContent")}
${loader ? `<script id="ss-code-loader">${codeLoaderScript(['Deck Font'])}</script>` : ''}
<script>window.madeWhileWaiting = !!document.getElementById('made'); window.addEventListener('ss:code-ran', () => window.order.push('ss:code-ran'))</script>
</body></html>`
writeFileSync(join(dir, 'with.html'), page(true))
writeFileSync(join(dir, 'without.html'), page(false))

const { browser, context } = await launchBrowser()
const tab = await context.newPage()
const errors = []
tab.on('pageerror', (e) => errors.push(e.message))
await tab.goto(pathToFileURL(join(dir, 'with.html')).href)
await tab.waitForFunction(() => window.order?.includes('ss:code-ran'), null, { timeout: 5000 }).catch(() => undefined)
t.equal('with the loader: written order, the deck font ready, then the load listeners, then ss:code-ran', await tab.evaluate(() => window.order), ['inline:true', 'external:true', 'module', 'last inline', 'DOMContentLoaded', 'load', 'onload', 'ss:code-ran'])
t.equal('the kept copies of code-made elements show while the code waits, and go just before it runs', await tab.evaluate(() => [window.madeWhileWaiting, !!document.getElementById('made')]), [true, false])
t.equal('the data block is as written', await tab.evaluate(() => [window.dataText, document.getElementById('data').type]), ['{"a": 1}', 'application/json'])
t.equal('no inert script is left', await tab.evaluate((ty) => document.querySelectorAll(`script[type="${ty}"]`).length, INERT_CODE), 0)
t.equal('window.onload and addEventListener are the browser\'s own again', await tab.evaluate(() => [Object.prototype.hasOwnProperty.call(document, 'addEventListener'), typeof window.onload]), [false, 'function'])
// The same page as a browser runs it without the loader: same order of the code itself (the load listeners fire on their own).
await tab.goto(pathToFileURL(join(dir, 'without.html')).href)
await tab.waitForTimeout(800)
t.equal('without the loader the code runs before the font is ready (what the loader fixes)', await tab.evaluate(() => window.order.slice(0, 1)), ['inline:false'])
t.equal('no page errors', errors, [])
await browser.close()
t.finish()

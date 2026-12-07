// Opt-in (npm run e2e:decks): the exported page's load order (docs/export-load-order.md) on Tony's RL deck.
// Imports the deck, exports it as one file and as a folder, opens each in a plain browser and checks the boot:
// its nine steps in order, each finding what the ones before it did, and no errors from the deck's code.
// Needs SCISTAGE_RL_DECK=/path/to/robots-learning-slide.html; skips without it.
import { existsSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checker, launchApp, launchBrowser } from '../helpers.mjs'

const deck = process.env.SCISTAGE_RL_DECK
if (!deck || !existsSync(deck)) {
  console.log('load order: skipped: set SCISTAGE_RL_DECK=/path/to/robots-learning-slide.html')
  process.exit(0)
}
const t = checker('load order (RL)')
const out = mkdtempSync(join(tmpdir(), 'scistage-loadorder-'))
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const s = await launchApp({ SCISTAGE_DEV_IMPORT: '1', SCISTAGE_EXPORT_LIMIT_MB: '0.001' }, { home: true })
const one = join(out, 'rl.html')
const folder = join(out, 'rl-folder')
mkdirSync(folder)
try {
  await s.stubOpen([deck]); await s.stubMessageBox(0)
  const t0 = Date.now()
  await s.clickMenu(['Help', 'Import HTML (developer)…'])
  while ((await s.asked()).length === 0 && Date.now() - t0 < 300_000) await wait(300)
  await s.win.waitForSelector('.thumb', { timeout: 60_000 }); await wait(1500)
  await s.stubMessageBox(1); await s.stubSave(one); await s.menu('exportHtml')
  for (const t1 = Date.now(); !existsSync(one) && Date.now() - t1 < 180_000;) await wait(300)
  await s.stubMessageBox(0); await s.stubOpen([folder]); await s.menu('exportHtml')
  for (const t1 = Date.now(); !existsSync(join(folder, 'index.html')) && Date.now() - t1 < 180_000;) await wait(300)
  await wait(2000)
  t.ok('RL exports as one file and as a folder', existsSync(one) && readdirSync(folder).includes('index.html'))
} finally { await s.close() }

const { browser, context } = await launchBrowser()
for (const [name, file] of [['one file', one], ['folder', join(folder, 'index.html')]]) {
  const page = await context.newPage()
  await page.setViewportSize({ width: 1600, height: 900 })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)) })
  await page.goto(pathToFileURL(file).href)
  await page.waitForFunction(() => window.__ssBoot?.some((x) => x.step === 'ready'), null, { timeout: 15_000 }).catch(() => undefined)
  const boot = await page.evaluate(() => window.__ssBoot ?? [])
  const at = (step) => boot.find((x) => x.step === step)?.facts ?? {}
  t.equal(`${name}: the nine steps, in order`, boot.map((x) => x.step), ['css', 'indent', 'fonts', 'made-by-code', 'code', 'load-listeners', 'posters', 'show', 'ready'])
  t.ok(`${name}: the deck's own fonts are waited for`, Array.isArray(at('fonts').families) && at('fonts').families.length > 0, JSON.stringify(at('fonts')))
  t.ok(`${name}: the kept copies of code-made elements show until the code is about to run`, at('made-by-code').madeByCode > 0, JSON.stringify(at('made-by-code')))
  t.equal(`${name}: when the code starts, its fonts are in, the copies gone, the CSS in its container form`, [at('code').fontsReady, at('code').madeByCode, at('code').containerCss], [true, 0, true])
  t.ok(`${name}: the deck's code ran`, (at('posters').ran ?? []).length > 0, JSON.stringify(at('posters')))
  t.equal(`${name}: slide 1 shows after the code`, at('ready').current !== null, true)
  t.equal(`${name}: no errors`, errors, [])
  await page.close()
}
await browser.close()
t.finish()

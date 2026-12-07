// One weight rule for text (core/richtext boxWeight): not bold = the box's weight, else 400; bold = at least 700,
// or the box's weight if heavier. A bold word is drawn by `.rt strong { font-weight: max(700, var(--rt-weight)) }`:
// checked here as COMPUTED weights, so a declaration the browser refused would show (bold words drawn regular).
// In the editor, in the editor while the text is being edited, and in the exported page in a plain browser.
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checker, FORMAT, launchApp, launchBrowser } from './helpers.mjs'

const t = checker('text weight')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
// Box weight, then what its plain words and its bold word must be drawn at.
const CASES = [[300, '300', '700'], [600, '600', '700'], [800, '800', '800']]
const box = (w, i) => ({ id: `t${w}`, type: 'text', layout: { x: 120, y: 120 + i * 260, w: 1400, h: 200 }, props: { fontSize: 60, weight: w, content: [{ type: 'p', runs: [{ text: 'Plain ' }, { text: 'Bold', bold: true }] }] } })
const deck = { schemaVersion: FORMAT, title: 'Weights', slides: [{ id: 'one', components: CASES.map(([w], i) => box(w, i)) }] }
const dir = join(library, 'Weights')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Weights.scistage')
writeFileSync(file, JSON.stringify(deck))

/** [plain, bold] computed weights of each box, in a page whose text boxes carry data-id. */
const weights = (root) => CASES.map(([w]) => root.evaluate((doc, id) => {
  const rt = doc.querySelector(`[data-id="${id}"] .rt`)
  const strong = rt?.querySelector('strong')
  return rt && strong ? [getComputedStyle(rt).fontWeight, getComputedStyle(strong).fontWeight] : null
}, `t${w}`))
const expected = CASES.map(([, plain, bold]) => [plain, bold])

const s = await launchApp({}, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('main.canvas .comp')
const inEditor = { evaluate: (fn, arg) => win.evaluate(([f, a]) => new Function('doc', 'id', `return (${f})(doc, id)`)(document.querySelector('main.canvas'), a), [fn.toString(), arg]) }
t.equal('editor: plain words at the box weight, the bold word at max(700, weight)', await Promise.all(weights(inEditor)), expected)
// While editing: the box's bold is carried by the words, the box itself is not bold.
await win.locator('main.canvas .comp[data-id="t300"]').dblclick(); await win.waitForTimeout(400)
const editing = await win.evaluate(() => { const strong = document.querySelector('main.canvas .ProseMirror strong'); return strong ? getComputedStyle(strong).fontWeight : null })
t.equal('editor, while editing (weight 300 box): the bold word is still 700', editing, '700')
await win.keyboard.press('Escape')

const out = join(mkdtempSync(join(tmpdir(), 'scistage-weight-')), 'weights.html')
await s.stubSave(out); await s.menu('exportHtml')
await win.waitForFunction(() => /Exported|Could not/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 30000 }).catch(() => undefined)
t.ok('exported', existsSync(out), await s.status())
t.equal('no errors in the editor', s.errors, [])
await s.close()

const { browser, context } = await launchBrowser()
const page = await context.newPage()
await page.goto(pathToFileURL(out).href); await page.waitForSelector('.presenter .stage')
const inPage = { evaluate: (fn, arg) => page.evaluate(([f, a]) => new Function('doc', 'id', `return (${f})(doc, id)`)(document, a), [fn.toString(), arg]) }
t.equal('exported page: the same weights', await Promise.all(weights(inPage)), expected)
await browser.close()
t.finish()

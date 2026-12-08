// The opacity of a whole object (format 11, spec A4: Focus dims through it), for the kinds that had none: text, an
// equation, a line, a group (dimmed as one: where its two black squares overlap it is no darker) and a video.
// Each sits twice on a white slide, at opacity 1 (top row) and 0.4 (bottom row). On every surface (the editor, the
// thumbnail, the show, the exported page, the PNG export and, where pdftoppm exists, the PDF) the dimmed one must be
// the plain one mixed 40 % with the white: dimmed = 0.4 x plain + 0.6 x 255, in every colour channel.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checker, fixture, FORMAT, launchApp, launchBrowser } from './helpers.mjs'

const t = checker('opacity')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const out = mkdtempSync(join(tmpdir(), 'scistage-opacity-'))
const dir = join(library, 'Opacity')
mkdirSync(join(dir, 'assets'), { recursive: true })
copyFileSync(fixture('clip.mp4'), join(dir, 'assets', 'clip.mp4'))

const DIM = 0.4
const black = '#000000'
/** One of each kind, its box in slide pixels, the row moved down by `dy`, at opacity `o`. */
const row = (dy, o, p) => {
  const op = o === 1 ? {} : { opacity: o }
  const square = (id, x) => ({ id, type: 'shape', layout: { x, y: 60 + dy, w: 150, h: 150 }, props: { shape: 'rect', fill: black, stroke: { width: 0 } } })
  return [
    { id: `${p}text`, type: 'text', layout: { x: 60, y: 40 + dy, w: 420, h: 300 }, props: { content: [{ type: 'p', runs: [{ text: 'WM' }] }], fontSize: 220, bold: true, color: black, ...op } },
    { id: `${p}eq`, type: 'latex', layout: { x: 520, y: 60 + dy, w: 320, h: 260 }, props: { latex: '\\rule{3em}{2em}', fontSize: 80, color: black, ...op } },
    { id: `${p}line`, type: 'line', props: { points: [[880, 180 + dy], [1180, 180 + dy]], stroke: { color: black, width: 60 }, ...op } },
    { id: `${p}grp`, type: 'group', layout: { x: 1220, y: 60 + dy, w: 250, h: 250 }, rotation: 0, ...(o === 1 ? {} : { props: { arrange: 'free', opacity: o } }), children: [{ ...square(`${p}sq1`, 0), layout: { x: 0, y: 0, w: 150, h: 150 } }, { ...square(`${p}sq2`, 0), layout: { x: 100, y: 100, w: 150, h: 150 } }] },
    { id: `${p}vid`, type: 'video', layout: { x: 1520, y: 60 + dy, w: 360, h: 260 }, props: { src: 'assets/clip.mp4', muted: true, autoplay: false, controls: 'none', fit: 'stretch', ...op } }
  ]
}
const deck = {
  schemaVersion: FORMAT,
  title: 'Opacity',
  slides: [{ id: 's1', background: { kind: 'color', color: '#ffffff' }, showFooter: false, components: [...row(0, 1, 'a-'), ...row(500, DIM, 'b-')], beats: [] }]
}
const file = join(dir, 'Opacity.scistage')
writeFileSync(file, JSON.stringify(deck))

/** Regions to read, in slide pixels: [name, x, y, w, h, how]. "dark" = the darkest point, "mean" = the average. */
const REGIONS = [
  ['text', 60, 40, 420, 300, 'dark'],
  ['equation', 520, 60, 320, 260, 'dark'],
  ['line', 900, 160, 260, 40, 'dark'],
  ['group', 1225, 65, 240, 240, 'dark'],
  ['group overlap', 1325, 165, 45, 45, 'mean'],
  ['video', 1560, 100, 280, 180, 'mean']
]
/** Sample points of a region on a picture of the slide `scale` times its size, offset by (ox, oy). */
const points = (x, y, w, h, scale, ox, oy, n = 12) => {
  const pts = []
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) pts.push([Math.round(ox + (x + ((i + 0.5) * w) / n) * scale), Math.round(oy + (y + ((j + 0.5) * h) / n) * scale)])
  return pts
}
const lum = (c) => (c[0] + c[1] + c[2]) / 3
/** Read every region in both rows of one picture of the slide, and check the bottom row against the top. */
async function judge(s, surface, png, scale, ox = 0, oy = 0) {
  for (const [name, x, y, w, h, how] of REGIONS) {
    const read = async (dy) => {
      const p = await s.pixels(png, points(x, y + dy, w, h, scale, ox, oy))
      if (how === 'dark') return p.colors.reduce((a, c) => (lum(c) < lum(a) ? c : a))
      return [0, 1, 2].map((k) => p.colors.reduce((sum, c) => sum + c[k], 0) / p.colors.length)
    }
    const plain = await read(0)
    const dim = await read(500)
    const want = plain.map((v) => DIM * v + (1 - DIM) * 255)
    const off = Math.max(...dim.map((v, k) => Math.abs(v - want[k])))
    // Pictures shrunk to a thumbnail blur edges, so the tolerance follows the scale.
    const tolerance = scale < 0.3 ? 24 : 14
    const label = `${surface}: ${name} at ${DIM} is the plain one mixed with white`
    t.ok(label, off <= tolerance, `plain ${JSON.stringify(plain.map(Math.round))}, dimmed ${JSON.stringify(dim.map(Math.round))}, wanted ${JSON.stringify(want.map(Math.round))}`)
    if (name === 'text' || name === 'line') t.ok(`${surface}: the plain ${name} is drawn (dark)`, lum(plain) < 90, JSON.stringify(plain))
  }
}
/** A picture of one element, and how many picture pixels a slide pixel is. */
async function shoot(page, selector, name) {
  const el = page.locator(selector).first()
  const box = await el.boundingBox()
  const png = join(out, `${name}.png`)
  await el.screenshot({ path: png })
  return { png, scale: box.width / 1920 }
}

const s = await launchApp({}, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('main.canvas .stage .comp[data-id="b-text"]')
await win.evaluate(() => document.fonts.ready)
await win.waitForTimeout(1500) // the video's first frame
// The new property is stored only where it was given, and drawn on the box as a filter.
t.equal('dimmed objects carry a filter on their box', await win.evaluate(() => ['b-text', 'b-eq', 'b-line', 'b-grp', 'b-vid'].map((id) => getComputedStyle(document.querySelector(`main.canvas .stage .comp[data-id="${id}"]`)).filter)), Array(5).fill('opacity(0.4)'))
t.equal('plain objects have none', await win.evaluate(() => ['a-text', 'a-grp'].map((id) => getComputedStyle(document.querySelector(`main.canvas .stage .comp[data-id="${id}"]`)).filter)), ['none', 'none'])
t.equal('no Opacity row for a text box in Properties', await (async () => { await win.locator('main.canvas .stage .comp[data-id="a-text"]').click(); await win.waitForTimeout(200); return win.locator('.prop-row', { hasText: /^Opacity/ }).count() })(), 0)
await win.keyboard.press('Escape')

let shot = await shoot(win, 'main.canvas .stage', 'editor')
await judge(s, 'editor', shot.png, shot.scale)
shot = await shoot(win, '.thumb .stage', 'thumb')
await judge(s, 'thumbnail', shot.png, shot.scale)

// The show.
await s.menu('present'); await win.waitForSelector('.presenter .stage .comp[data-id="b-vid"]')
await win.waitForTimeout(1500)
shot = await shoot(win, '.presenter .stage', 'show')
await judge(s, 'show', shot.png, shot.scale)
await win.keyboard.press('Escape')
await win.waitForSelector('.presenter', { state: 'detached' }).catch(() => undefined)

// PNG export: the slide at its own size.
const pngDir = mkdtempSync(join(out, 'png-'))
await s.stubMessageBox(1); await s.stubOpen([pngDir]); await s.menu('exportPng')
await win.waitForFunction(() => /Exported|Could not/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 60000 }).catch(() => undefined)
const png = join(pngDir, 'Opacity-01.png')
t.ok('PNG export wrote the slide', existsSync(png))
if (existsSync(png)) await judge(s, 'PNG export', png, 1)

// PDF, drawn back to pixels when poppler's pdftoppm is there (it is in CI).
const pdf = join(out, 'opacity.pdf')
await win.evaluate(() => { const el = document.querySelector('.status'); if (el) el.setAttribute('data-seen', el.textContent ?? '') })
await s.stubMessageBox(0); await s.stubSave(pdf); await s.menu('exportPdf')
await win.waitForFunction(() => { const el = document.querySelector('.status'); const text = el?.textContent ?? ''; return /Exported a PDF|Could not/.test(text) && text !== el?.getAttribute('data-seen') }, null, { timeout: 60000 }).catch(() => undefined)
t.ok('PDF export wrote the file', existsSync(pdf))
if (spawnSync('pdftoppm', ['-v']).error) console.log('  (pdftoppm is not installed: the PDF check was skipped)')
else if (existsSync(pdf)) {
  spawnSync('pdftoppm', ['-r', '96', '-png', pdf, join(out, 'pdf')])
  const page = join(out, 'pdf-1.png')
  t.ok('the PDF page could be drawn', existsSync(page))
  if (existsSync(page)) await judge(s, 'PDF', page, 1)
}

// The exported page, in a plain browser.
const html = join(out, 'opacity.html')
await s.stubSave(html); await s.menu('exportHtml')
await win.waitForFunction(() => /Exported one file|Could not/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 60000 }).catch(() => undefined)
t.equal('no errors in the editor', s.errors, [])
await s.close()
t.ok('the page was exported', existsSync(html))
if (existsSync(html)) {
  const { browser, context } = await launchBrowser()
  const page = await context.newPage()
  await page.goto(pathToFileURL(html).href)
  await page.waitForSelector('.presenter .stage .comp[data-id="b-vid"]')
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(1500)
  shot = await shoot(page, '.presenter .stage', 'page')
  const again = await launchApp({}, { library, home: true })
  await judge(again, 'exported page', shot.png, shot.scale)
  await again.close()
  await browser.close()
}
t.finish()

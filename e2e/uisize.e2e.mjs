// UI audit W3: View > Interface size. Only the app's own window is zoomed: the unseen windows (thumbnails, PDF and
// PNG export, print) and the slide show windows load the same page and must stay at 100 %, because Chromium's zoom can
// be shared by every page of one origin. Exports made at 100 % and at 150 % must come out the same.
import { mkdtempSync, readFileSync, readdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp, checker } from './helpers.mjs'

const t = checker('uisize')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const outDir = mkdtempSync(join(tmpdir(), 'scistage-uisize-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-userdata-'))

let s = await launchApp({}, { userData })
let { win } = s
const exportAndWait = async (action) => {
  await win.evaluate(() => { const el = document.querySelector('.status'); if (el) el.setAttribute('data-seen', el.textContent ?? '') })
  await s.menu(action)
  await win.waitForFunction(() => { const el = document.querySelector('.status'); const text = el?.textContent ?? ''; return /Exported|Could not/.test(text) && text !== el?.getAttribute('data-seen') }, null, { timeout: 90000 }).catch(() => undefined)
  return win.locator('.status').innerText()
}
const sizeItems = () => s.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((i) => i.label.replace('&', '') === 'View').submenu.items.find((i) => i.label === 'Interface Size').submenu.items.map((i) => `${i.label}${i.checked ? ' *' : ''}`))
const mainZoom = () => s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => /index\.html$/.test(w.webContents.getURL())).webContents.getZoomFactor())
// Every other window: its zoom once its page has loaded.
const watchOthers = () => s.app.evaluate(({ app }) => {
  globalThis.__zooms = []
  app.on('browser-window-created', (_e, w) => w.webContents.once('did-finish-load', () => globalThis.__zooms.push({ url: w.webContents.getURL().replace(/^.*\//, ''), zoom: w.webContents.getZoomFactor() })))
})
const others = () => s.app.evaluate(() => globalThis.__zooms)
const pngs = async (dir) => Promise.all(readdirSync(dir).sort().map((n) => s.pixels(join(dir, n), Array.from({ length: 200 }, (_, i) => [(i * 97) % 1920, (i * 53) % 1080]))))
const pdfBody = (file) => readFileSync(file).toString('latin1').replace(/\/(CreationDate|ModDate) *\(D:[^)]*\)/g, '').replace(/\/ID *\[[^\]]*\]/g, '')
async function exports(tag) {
  const pdf = join(outDir, `${tag}.pdf`)
  await s.stubMessageBox(0); await s.stubSave(pdf)
  t.match(`${tag}: PDF exported`, await exportAndWait('exportPdf'), /Exported a PDF with 3 pages/)
  const dir = mkdtempSync(join(outDir, `png-${tag}-`))
  await s.stubMessageBox(1); await s.stubOpen([dir])
  t.match(`${tag}: PNG exported`, await exportAndWait('exportPng'), /Exported 3 pictures/)
  return { pdf: existsSync(pdf) ? pdfBody(pdf) : '', png: await pngs(dir) }
}

// ---------- the menu
t.equal('View > Interface Size: five sizes, 100 % at first', await sizeItems(), ['90%', '100% *', '110%', '125%', '150%'])
const before = await exports('100')
const width100 = await win.evaluate(() => innerWidth)

// ---------- 150 %
await s.clickMenu(['View', 'Interface Size', '150%'])
t.ok('150 %: the window is zoomed', await (async () => { for (let i = 0; i < 40; i++) { if ((await mainZoom()) === 1.5) return true; await wait(50) } return false })())
t.equal('150 %: the page is laid out 1.5 times larger (fewer CSS pixels across)', Math.round(width100 / (await win.evaluate(() => innerWidth)) * 100) / 100, 1.5)
await watchOthers()
const after = await exports('150')
t.ok('150 %: the PDF is the same as at 100 % (dates aside)', before.pdf.length > 1000 && before.pdf === after.pdf, `${before.pdf.length} vs ${after.pdf.length}`)
t.equal('150 %: the PNG pictures are the same as at 100 %', after.png, before.png)
// A slide show opens two more windows of the same page.
await s.menu('present'); await wait(2500)
await win.keyboard.press('Escape'); await wait(800)
const seen = await others()
t.ok('150 %: the unseen and slide show windows that opened all stayed at 100 %', seen.length >= 2 && seen.every((w) => w.zoom === 1), JSON.stringify(seen))
t.equal('150 %: the app window is still at 150 %', await mainZoom(), 1.5)

// ---------- the editor fits itself again when the size changes while it is open (no restart)
const inside = (a, b) => a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.width <= b.x + b.width + 1 && a.y + a.height <= b.y + b.height + 1
for (const z of ['100%', '150%', '90%']) {
  await s.clickMenu(['View', 'Interface Size', z]); await wait(600)
}
await win.locator('.thumb').first().click(); await wait(300)
const area = await win.locator('main.canvas .canvas-stage').boundingBox()
t.ok('100 → 150 → 90 %: the slide lies fully inside its area', inside(await win.locator('main.canvas .stage').first().boundingBox(), area), JSON.stringify(area))
await win.locator('main.canvas .comp.type-text').first().click(); await wait(400)
t.ok('100 → 150 → 90 %: the mini toolbar of a selected object lies inside the slide area', await win.locator('.mini-toolbar').isVisible() && inside(await win.locator('.mini-toolbar').boundingBox(), await win.locator('main.canvas').boundingBox()))
await win.keyboard.press('Escape')

// ---------- the small texts raised to 11 px still fit their badges, with two-digit numbers (at 100 %)
await s.clickMenu(['View', 'Interface Size', '100%']); await wait(600)
await win.locator('.thumb').nth(2).click(); await wait(300)
const stage = () => win.locator('main.canvas .stage').first()
const at = async (x, y) => { const b = await stage().boundingBox(); return [b.x + (x / 1920) * b.width, b.y + (y / 1080) * b.height] }
const drag = async (from, to) => { await win.mouse.move(...from); await win.mouse.down(); await win.mouse.move(...to, { steps: 4 }); await win.mouse.up(); await wait(150) }
for (let i = 0; i < 11; i++) { await win.locator('.step-add').click(); await wait(80) }
await win.locator('.step-chip[data-click="11"]').click(); await wait(150)
for (let i = 0; i < 5; i++) { await s.menu('addRect'); await wait(100); await drag(await at(200 + i * 300, 700), await at(400 + i * 300, 900)); await win.keyboard.press('Escape'); await wait(100) }
await win.getByRole('tab', { name: 'Objects' }).click(); await wait(300)
await win.getByRole('button', { name: /Timeline/ }).click(); await wait(500)
const fits = await win.evaluate(() => [...document.querySelectorAll('.object-step, .step-dots b, .tl-playhead b, .tl-when, .mode-back')].filter((e) => e.getClientRects().length).map((e) => {
  // The playhead's flag hangs off its 1 px line, so it is measured against its own width, with a two-digit time in it.
  if (e.closest('.tl-playhead')) { const text = e.textContent; e.textContent = '10.00 s'; const ok = e.scrollWidth <= e.clientWidth + 1; e.textContent = text; return { cls: 'tl-playhead b', text, ok } }
  const r = e.getBoundingClientRect(); const p = e.parentElement.getBoundingClientRect()
  return { cls: e.className, text: e.textContent, ok: e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 1 && r.left >= p.left - 1 && r.right <= p.right + 1 && r.top >= p.top - 1 && r.bottom <= p.bottom + 1 }
}))
t.ok('two-digit click badge "11" in the Objects list', fits.some((f) => f.cls === 'object-step' && f.text === '11'), JSON.stringify(fits))
t.ok('the "+" of a click with more than 4 animations, the playhead time and Back to Start are there', fits.some((f) => f.text === '+') && fits.some((f) => /s$/.test(f.text)) && fits.some((f) => /mode-back/.test(f.cls)), JSON.stringify(fits.map((f) => f.cls + ':' + f.text)))
t.equal('none of the 11 px texts is cut or spills out of its badge', fits.filter((f) => !f.ok), [])
await win.screenshot({ path: join(outDir, 'badges-11px.png') })
console.log('  picture of the badges:', join(outDir, 'badges-11px.png'))

await s.clickMenu(['View', 'Interface Size', '150%']); await wait(300)

// ---------- remembered
await s.close()
s = await launchApp({}, { userData, home: true }); win = s.win
t.equal('remembered after a restart: 150 % ticked', await sizeItems(), ['90%', '100%', '110%', '125%', '150% *'])
t.ok('remembered after a restart: the window opens at 150 %', await (async () => { for (let i = 0; i < 40; i++) { if ((await mainZoom()) === 1.5) return true; await wait(50) } return false })())
await s.clickMenu(['View', 'Interface Size', '100%'])
t.ok('back to 100 %', await (async () => { for (let i = 0; i < 40; i++) { if ((await mainZoom()) === 1) return true; await wait(50) } return false })())
await s.close()
t.finish()

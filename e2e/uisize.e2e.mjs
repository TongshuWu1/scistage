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

// ---------- remembered
await s.close()
s = await launchApp({}, { userData }); win = s.win
t.equal('remembered after a restart: 150 % ticked', await sizeItems(), ['90%', '100%', '110%', '125%', '150% *'])
t.ok('remembered after a restart: the window opens at 150 %', await (async () => { for (let i = 0; i < 40; i++) { if ((await mainZoom()) === 1.5) return true; await wait(50) } return false })())
await s.clickMenu(['View', 'Interface Size', '100%'])
t.ok('back to 100 %', await (async () => { for (let i = 0; i < 40; i++) { if ((await mainZoom()) === 1) return true; await wait(50) } return false })())
await s.close()
t.finish()

// The RL release gate (first used for PR 35): import RL, step through the in-app slide show, export as one file
// and as a folder, open both in Chromium and step through them, then compare every slide (percent of pixels):
// one file vs folder, export vs show, export vs the original page. Also: no errors anywhere.
// Live slides are judged outside the demo: the canvas or video boxes (grown by 4 px) are left out of the
// comparison, and the demo itself is checked on its own:
//   random: 16 and 20 draw a random simulation when the page shows them (demos start on entry since v0.23.20).
//           Must draw something, and draw something different in the one-file and the folder export (two loads).
//   seeded: 15 computes its plot in steps with a fixed seed, so it must come out the same on every load: it is
//           judged whole against the show and the folder export. Only the original page is compared outside it,
//           because the importer's picture of the original catches it half computed ("Running 4 x 200 runs... 50%").
//           Leave that mask: making the capture wait for it would mean watching every DOM change during import,
//           a cost on every deck for one slide (design decision, Dec 7). The export side of 15 stays fully judged.
//   video:  29 plays two videos. Each must show a picture and play (its time moves on within a second).
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checker, launchApp, launchBrowser } from '../helpers.mjs'
import { rlDeck } from './decks.mjs'
import { comparer } from './pixels.mjs'

const deck = rlDeck('RL gate')
const c = checker('RL gate')
const out = process.env.SCISTAGE_GATE_OUT ?? mkdtempSync(join(tmpdir(), 'scistage-gate-'))
for (const d of ['show', 'file', 'folder', 'orig']) mkdirSync(join(out, d), { recursive: true })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const pad = (n) => String(n).padStart(2, '0')
const LIVE = new Map([[15, 'seeded'], [16, 'random'], [20, 'random'], [29, 'video']])
const live = {} // slide -> boxes of its canvases and videos, in slide units, from the one-file export
const LIMIT = 0.5

const s = await launchApp({ SCISTAGE_DEV_IMPORT: '1', SCISTAGE_EXPORT_LIMIT_MB: '0.001' }, { home: true })
const { win } = s
let sd
try {
  await win.setViewportSize({ width: 1600, height: 900 })
  await s.stubOpen([deck]); await s.stubMessageBox(0)
  const t0 = Date.now()
  await s.clickMenu(['Help', 'Import HTML (developer)…'])
  while ((await s.asked()).length === 0 && Date.now() - t0 < 300_000) await wait(300)
  const lib = join(s.library, 'Imports')
  const folder = join(lib, readdirSync(lib)[0])
  sd = JSON.parse(readFileSync(join(folder, readdirSync(folder).find((f) => f.endsWith('.scistage') && f !== '.scistage')), 'utf8'))
  c.equal('RL imports with 31 slides', sd.slides.length, 31)
  console.log(`  import ${((Date.now() - t0) / 1000).toFixed(1)} s`)
  for (const f of readdirSync(join(folder, '.scistage', 'import'))) if (/^slide-\d+\.png$/.test(f)) copyFileSync(join(folder, '.scistage', 'import', f), join(out, 'orig', f))
  await win.waitForSelector('.thumb', { timeout: 60_000 }); await wait(1500)

  // ---- the in-app slide show, click by click (the code notice fades first) ----
  await s.menu('present')
  await win.waitForSelector('.presenter', { timeout: 20_000 }); await wait(8000)
  for (let i = 0; i < sd.slides.length; i++) {
    for (let k = 0; k <= sd.slides[i].beats.length; k++) {
      await win.mouse.move(1599, 899); await wait(2600)
      const box = await win.evaluate(() => {
        const c = [...document.querySelectorAll('.presenter iframe.code-frame, .presenter .stage-outer, .presenter .stage')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 100)
        c.sort((a, b) => b.width * b.height - a.width * a.height)
        const r = c[0]; return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null
      })
      await win.screenshot({ path: join(out, 'show', `s${pad(i + 1)}-${k}.png`), ...(box ? { clip: box } : {}) })
      await win.keyboard.press('ArrowRight'); await wait(300)
    }
  }
  await win.keyboard.press('Escape'); await wait(1000)

  // ---- export as one file and as a folder ----
  for (const kind of ['file', 'folder']) {
    const page = kind === 'file' ? join(out, 'rl.html') : join(out, 'rl-folder', 'index.html')
    if (kind === 'folder') mkdirSync(join(out, 'rl-folder'), { recursive: true })
    await s.stubMessageBox(kind === 'file' ? 1 : 0)
    if (kind === 'file') await s.stubSave(page); else await s.stubOpen([join(out, 'rl-folder')])
    await s.menu('exportHtml')
    const t = Date.now(); while (!existsSync(page) && Date.now() - t < 180_000) await wait(300)
    await wait(2000)
    c.ok(`exported as ${kind === 'file' ? 'one file' : 'a folder'}`, existsSync(page))
  }
  c.equal('no errors in the app window', s.errors, [])
} finally {
  await s.close()
}

// ---- each export in Chromium, stepped the same way ----
const { browser, context } = await launchBrowser()
for (const kind of ['file', 'folder']) {
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error' || (m.type() === 'warning' && /Deck code/.test(m.text()))) errors.push(m.text().slice(0, 300)) })
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.goto(pathToFileURL(kind === 'file' ? join(out, 'rl.html') : join(out, 'rl-folder', 'index.html')).href); await wait(3000)
  for (let i = 0; i < sd.slides.length; i++) {
    for (let k = 0; k <= sd.slides[i].beats.length; k++) {
      await page.mouse.move(1599, 899); await wait(2600)
      await page.screenshot({ path: join(out, kind, `s${pad(i + 1)}-${k}.png`) })
      if (kind === 'file' && k === 0 && LIVE.has(i + 1)) {
        live[i + 1] = await page.evaluate(() =>
          [...document.querySelectorAll('canvas, video')]
            .filter((e) => e.checkVisibility())
            .map((e) => { const r = e.getBoundingClientRect(); return { video: e.tagName === 'VIDEO', x: r.x - 4, y: r.y - 4, width: r.width + 8, height: r.height + 8 } })
            .filter((r) => r.width > 28 && r.height > 28 && r.x < 1600 && r.y < 900 && r.x + r.width > 0 && r.y + r.height > 0))
        if (live[i + 1].some((r) => r.video)) {
          const times = () => page.evaluate(() => [...document.querySelectorAll('video')].filter((e) => e.checkVisibility()).map((e) => e.currentTime))
          const t0 = await times(); await wait(1000); const t1 = await times()
          live[i + 1].filter((r) => r.video).forEach((r, n) => { r.played = Math.round(((t1[n] ?? 0) - (t0[n] ?? 0)) * 100) / 100 })
        }
      }
      await page.keyboard.press('ArrowRight'); await wait(300)
    }
  }
  c.equal(`the ${kind === 'file' ? 'one-file' : 'folder'} export logs no errors`, errors, [])
  await page.close()
}

// ---- compare ----
const diff = await comparer(context)
console.log('  slide  file~folder  file~show  file~original')
const bad = { folder: [], show: [], orig: [], blank: [], still: [] }
for (let i = 1; i <= sd.slides.length; i++) {
  const f = join(out, 'file', `s${pad(i)}-0.png`)
  const mask = live[i] ?? []
  const kind = LIVE.get(i)
  const whole = kind === 'seeded' ? [] : mask
  const row = { folder: await diff(f, join(out, 'folder', `s${pad(i)}-0.png`), { mask: whole }), show: await diff(join(out, 'show', `s${pad(i)}-0.png`), f, { mask: whole }) }
  const o = join(out, 'orig', `slide-${pad(i)}.png`)
  row.orig = existsSync(o) ? await diff(o, f, { mask }) : null
  let note = ''
  if (kind) {
    if (!mask.length) bad.blank.push(i)
    for (const box of mask) {
      const filled = await diff.blank(f, box)
      if (filled < 2) bad.blank.push(i)
      let runs
      if (box.video) { runs = box.played > 0.2; note += `  video: drawn ${filled} %, played ${box.played} s in 1 s` }
      else {
        const loads = await diff(f, join(out, 'folder', `s${pad(i)}-0.png`), { only: box })
        runs = kind === 'seeded' ? loads === 0 : loads > 0.5
        note += `  canvas: drawn ${filled} %, one file vs folder ${loads} %`
      }
      if (!runs) bad.still.push(i)
    }
    note = kind === 'seeded' ? `   seeded demo, judged whole (original: outside the demo);${note}` : `   judged outside the demo;${note}`
  }
  console.log(`  ${pad(i)}     ${String(row.folder).padStart(6)} %   ${String(row.show).padStart(6)} %   ${String(row.orig).padStart(6)} %${note}`)
  if (row.folder > LIMIT) bad.folder.push(i)
  if (row.show > LIMIT) bad.show.push(i)
  if (row.orig !== null && row.orig > LIMIT) bad.orig.push(i)
}
await browser.close()
c.equal('one file and folder look the same on every slide', bad.folder, [])
c.equal('the export looks like the in-app show', bad.show, [])
c.equal('the export looks like the original page', bad.orig, [])
c.equal('every live demo draws something', [...new Set(bad.blank)], [])
c.equal('every live demo runs (random: differs between loads; seeded: same on every load; video: plays)', [...new Set(bad.still)], [])
console.log(`  pictures: ${out}`)
c.finish()

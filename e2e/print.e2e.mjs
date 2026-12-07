// File > Export > PDF… and PNG Images…: export a deck with a theme, a picture, a video and click steps,
// then check the files themselves: page count and size, embedded fonts, picture size and what is drawn.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, fixture, launchApp } from './helpers.mjs'

const t = checker('print')
const outDir = mkdtempSync(join(tmpdir(), 'scistage-print-'))
const s = await launchApp()
const { win } = s
const wait = (ms) => win.waitForTimeout(ms)
/** Start an export from the menu and wait until the status line reports how it went. */
const exportAndWait = async (action) => {
  await win.evaluate(() => { const el = document.querySelector('.status'); if (el) el.setAttribute('data-seen', el.textContent ?? '') })
  await s.menu(action)
  await win.waitForFunction(() => { const el = document.querySelector('.status'); const text = el?.textContent ?? ''; return /Exported|Could not/.test(text) && text !== el?.getAttribute('data-seen') }, null, { timeout: 90000 }).catch(() => undefined)
  return s.status()
}
const pdfInfo = (file) => {
  const raw = existsSync(file) ? readFileSync(file).toString('latin1') : ''
  return { header: raw.slice(0, 5), pages: (raw.match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length, boxes: [...new Set(raw.match(/\/MediaBox\s*\[[^\]]+\]/g) ?? [])], fonts: [...new Set([...raw.matchAll(/\/FontName\s*\/[A-Z]+\+([A-Za-z0-9_]+)/g)].map((m) => m[1]))] }
}
const saturated = ([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b) > 150
const near = (a, b, tolerance = 6) => a.every((v, i) => Math.abs(v - b[i]) <= tolerance)
const grid = (w, h) => { const pts = []; for (let y = 20; y < h; y += 40) for (let x = 20; x < w; x += 40) pts.push([x, y]); return pts }

// ---------- the deck: Warm Paper (a gradient background), a picture on slide 1, a video on slide 3.
// Slide 2 of the example deck builds up in two clicks.
await win.locator('header.toolbar button', { hasText: 'Design' }).click()
await win.locator('.theme-card', { hasText: 'Warm Paper' }).click()
await win.locator('.thumb').nth(2).click(); await wait(150)
await s.stubOpen([fixture('clip.mp4')]); await s.menu('addVideo'); await win.waitForSelector('main.canvas .comp video'); await wait(1200)
await win.locator('.thumb').nth(0).click(); await wait(150)
await s.stubOpen([fixture('photo.png')]); await s.menu('addImage'); await win.waitForSelector('main.canvas .comp img'); await wait(300)

// ---------- PDF, one page per slide
const pdfSlides = join(outDir, 'slides.pdf')
await s.stubMessageBox(0); await s.stubSave(pdfSlides)
t.match('status after PDF export', await exportAndWait('exportPdf'), /^Exported a PDF with 3 pages: /)
t.equal('asks how to print slides with click steps', (await s.asked()).map((a) => a.buttons), [['One page per slide', 'One page per click', 'Cancel']])
let info = pdfInfo(pdfSlides)
t.equal('is a PDF', info.header, '%PDF-')
t.equal('one page per slide', info.pages, 3)
t.equal('every page is 20 × 11.25 inches', info.boxes, ['/MediaBox [0 0 1440 810]'])
for (const f of ['SourceSans3', 'SourceSerif4', 'KaTeX_Math']) t.ok(`font is embedded: ${f}`, info.fonts.some((n) => n.startsWith(f)), info.fonts.join(', '))

// ---------- PDF, one page per click
const pdfSteps = join(outDir, 'steps.pdf')
await s.stubMessageBox(1); await s.stubSave(pdfSteps)
t.match('status after PDF export per click', await exportAndWait('exportPdf'), /^Exported a PDF with 5 pages: /)
info = pdfInfo(pdfSteps)
t.equal('one page per click step', info.pages, 5)
t.equal('same page size', info.boxes, ['/MediaBox [0 0 1440 810]'])

// ---------- Cancel writes nothing
const pdfNone = join(outDir, 'none.pdf')
await s.stubMessageBox(2); await s.stubSave(pdfNone); await s.menu('exportPdf'); await wait(800)
t.ok('Cancel writes no file', !existsSync(pdfNone))

// ---------- PNG pictures
const pngDir = mkdtempSync(join(outDir, 'png-'))
await s.stubMessageBox(1); await s.stubOpen([pngDir])
t.match('status after PNG export', await exportAndWait('exportPng'), /^Exported 3 pictures to /)
const names = ['Example presentation-01.png', 'Example presentation-02.png', 'Example presentation-03.png']
t.equal('one picture per slide, numbered', readdirSync(pngDir).sort(), names)
t.equal('nothing was asked for an empty folder', await s.asked(), [])
const shots = []
if (names.every((n) => existsSync(join(pngDir, n)))) {
  for (const n of names) shots.push(await s.pixels(join(pngDir, n), [[2, 2], [1917, 1077], ...grid(1920, 1080)]))
  t.equal('pictures are exactly 1920 × 1080', shots.map((p) => [p.width, p.height]), [[1920, 1080], [1920, 1080], [1920, 1080]])
  // Warm Paper's background runs from #fbf8f3 to #eadfd0 (top left to bottom right): it reaches both corners, so nothing is cut off or padded.
  t.ok('background reaches the top left corner', shots.every((p) => near(p.colors[0], [251, 248, 243])), JSON.stringify(shots.map((p) => p.colors[0])))
  t.ok('background reaches the bottom right corner', shots.every((p) => near(p.colors[1], [234, 223, 208], 8)), JSON.stringify(shots.map((p) => p.colors[1])))
  t.ok('slide 1 shows the picture', shots[0].colors.filter(saturated).length > 100, `${shots[0].colors.filter(saturated).length} coloured sample points`)
  t.equal('slide 2 has no picture', shots[1].colors.filter(saturated).length, 0)
  t.ok('slide 3 shows a frame of the video', shots[2].colors.filter(saturated).length > 10, `${shots[2].colors.filter(saturated).length} coloured sample points`)
}

// ---------- exporting to the same folder again asks before replacing
await s.stubMessageBox(1); await s.stubOpen([pngDir]); await s.menu('exportPng'); await wait(1000)
t.equal('asks before replacing pictures', (await s.asked()).map((a) => a.buttons), [['Replace', 'Cancel']])

// ---------- what the PDF pages look like, if poppler's pdftoppm is installed (it is in CI)
const pdftoppm = spawnSync('pdftoppm', ['-v'])
if (pdftoppm.error) console.log('  (pdftoppm is not installed: the check of how PDF pages look was skipped)')
else if (shots.length === 3) {
  for (const [file, pages, label] of [[pdfSlides, [1, 2, 3], 'slides'], [pdfSteps, [1, 5], 'steps']]) {
    spawnSync('pdftoppm', ['-r', '96', '-png', file, join(outDir, label)])
    for (const page of pages) {
      const png = join(outDir, `${label}-${page}.png`)
      if (!existsSync(png)) { t.ok(`PDF page ${page} of ${label} could be drawn`, false); continue }
      const p = await s.pixels(png, [[4, 4], [1915, 1075], ...grid(1920, 1080)])
      t.equal(`PDF page ${page} of ${label} is 1920 × 1080 at 96 dpi`, [p.width, p.height], [1920, 1080])
      t.ok(`PDF page ${page} of ${label}: background reaches both corners (no white edge)`, near(p.colors[0], [251, 248, 243], 8) && near(p.colors[1], [234, 223, 208], 10), JSON.stringify(p.colors.slice(0, 2)))
      // The same slide as a PNG: the same points are coloured (picture and video are in the same place).
      const slide = label === 'slides' ? page - 1 : page === 1 ? 0 : 2
      const same = p.colors.filter((c, i) => saturated(c) === saturated(shots[slide].colors[i])).length / p.colors.length
      t.ok(`PDF page ${page} of ${label} matches the PNG of slide ${slide + 1}`, same > 0.98, `${(same * 100).toFixed(1)} % of sample points agree`)
    }
  }
}
t.equal('no errors in the editor', s.errors, [])
await s.close()
t.finish()

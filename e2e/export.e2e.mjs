// File > Export > Single HTML File: build a deck that uses everything, export it, and open the
// result in an ordinary browser, offline and straight from disk. Then the "too large" path (a folder).
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checker, fixture, launchApp, launchBrowser, outputDir } from './helpers.mjs'

const t = checker('export')
const outDir = mkdtempSync(join(tmpdir(), 'scistage-export-'))
const NOTES = 'Notes for slide two </script> <b>not html</b>'

// ---------- 1. Build the deck in the editor and export one file
let s = await launchApp()
let { win } = s
const wait = (ms) => win.waitForTimeout(ms)
const comps = () => win.locator('main.canvas .comp.editable')

await win.locator('header.toolbar button', { hasText: 'Design' }).click()
await win.locator('.theme-card', { hasText: 'Warm Paper' }).click()
await win.locator('.thumb').nth(1).click(); await wait(150)
// Greek letters, inline maths and italics in a text box (wait before typing: the caret is placed a moment after opening)
await comps().nth(1).dblclick(); await wait(300)
await win.keyboard.press('Control+a'); await win.keyboard.type('Discount γ and π, with $\\gamma^k$ inline. ')
await win.keyboard.press('Control+i'); await win.keyboard.type('Italic'); await win.keyboard.press('Escape')
await win.locator('.notes-pane textarea').click(); await win.keyboard.type(NOTES)
await s.stubOpen([fixture('photo.png')]); await s.menu('addImage'); await win.waitForSelector('main.canvas .comp img')
await win.locator('.thumb').nth(2).click(); await wait(150)
await s.stubOpen([fixture('clip.mp4')]); await s.menu('addVideo'); await win.waitForSelector('main.canvas .comp video'); await wait(1200)
await win.getByRole('tab', { name: 'Media' }).click()
await win.locator('.props button', { hasText: 'Use this frame' }).click(); await wait(1500)
await win.locator('header.toolbar button', { hasText: 'Design' }).click()
await s.stubOpen([fixture('shot.png')])
await win.getByRole('tab', { name: 'Slide', exact: true }).click()
await win.locator('.prop-panel', { hasText: 'Background' }).locator('select[aria-label="Background type"]').selectOption('image'); await wait(900)

// The project has never been saved, so the pictures are still in the temporary store.
const file = join(outDir, 'talk.html')
await s.stubSave(file); await s.menu('exportHtml')
await win.waitForFunction(() => /Exported|Could not/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 30000 }).catch(() => undefined)
t.match('status after export', await s.status(), /^Exported one file \(\d+(\.\d+)? MB\)/)
t.ok('the file exists', existsSync(file))
const html = existsSync(file) ? readFileSync(file, 'utf8') : ''
t.ok('file size is between 1 and 5 MB', html.length > 1e6 && html.length < 5e6, `${html.length} characters`)
t.equal('embedded files (picture, video, poster, background)', [...html.matchAll(/data-mime="([^"]+)"/g)].map((m) => m[1]).sort(), ['image/png', 'image/png', 'image/png', 'video/mp4'])
t.ok('no asset:// address is left', !html.includes('asset://'))
t.ok('has the strict content security policy', html.includes("default-src 'none'"))
// Count real rules, in the page's style elements; the player's own code also spells "@font-face" in a template.
const styles = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n')
t.equal('font rules', (styles.match(/@font-face/g) ?? []).length, 38)
t.ok('notes cannot close the data script early', !html.includes(NOTES))
t.equal('no errors in the editor', s.errors, [])
await s.close()

// ---------- 2. Open it in a plain browser, offline
const { browser, context } = await launchBrowser()
const page = await context.newPage()
const pageErrors = []
const requests = []
page.on('console', (m) => { if (m.type() === 'error') pageErrors.push(m.text()) })
page.on('pageerror', (e) => pageErrors.push('pageerror: ' + e.message))
page.on('request', (r) => { if (!/^(data|blob):/.test(r.url()) && !r.url().includes('talk.html')) requests.push(r.url()) })
const url = pathToFileURL(file).href
await page.goto(url); await page.waitForSelector('.presenter .stage'); await page.evaluate(() => document.fonts.ready)
// The slide count of the controls ("1 / 3"), read as the old HUD's words so the checks below stay readable.
const hud = async () => (await page.locator('.sc-count').textContent()).replace(/^(\d+) \/ (\d+)$/, 'Slide $1 of $2')
const hash = () => page.evaluate(() => location.hash)
const firstFonts = () => page.evaluate(() => [...document.querySelectorAll('.rt')].map((r) => getComputedStyle(r).fontFamily.split(',')[0].replaceAll('"', '')))

t.match('slide 1 is shown', await hud(), /^Slide 1 of 3/)
t.equal('address shows the slide', await hash(), '#1')
t.match('theme background (Warm Paper gradient)', await page.evaluate(() => getComputedStyle(document.querySelector('.stage')).backgroundImage), /^linear-gradient/)
t.equal('theme fonts on slide 1', (await firstFonts()).slice(0, 2), ['Source Serif 4 Variable', 'Source Sans 3 Variable'])
const loaded = await page.evaluate(async () => {
  await Promise.all([document.fonts.load('40px "Source Sans 3 Variable"', 'aγ'), document.fonts.load('italic 40px "Source Sans 3 Variable"'), document.fonts.load('700 60px "Source Serif 4 Variable"'), document.fonts.load('20px KaTeX_Math', 'γ')])
  return [...new Set([...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replaceAll('"', '') + (f.style === 'italic' ? ' italic' : '')))].sort()
})
for (const f of ['KaTeX_Math italic', 'Source Sans 3 Variable', 'Source Sans 3 Variable italic', 'Source Serif 4 Variable']) t.ok(`embedded font loads: ${f}`, loaded.includes(f), loaded.join(', '))
await page.screenshot({ path: join(outputDir, 'export-slide1.png') })

await page.keyboard.press('ArrowRight'); await page.waitForTimeout(200)
t.match('right arrow goes to slide 2', await hud(), /^Slide 2 of 3/)
t.equal('address follows', await hash(), '#2')
t.match('text with Greek and italics', await page.locator('.rt').nth(1).innerText(), /^Discount γ and π, with γ\s*k\s*inline\. Italic$/)
t.equal('inline maths is drawn by KaTeX', await page.locator('.rt .katex').count(), 1)
t.equal('maths uses the embedded KaTeX font', await page.locator('.rt .katex .mathnormal').first().evaluate((e) => getComputedStyle(e).fontFamily.split(',')[0]), 'KaTeX_Math')
t.equal('picture decodes from an embedded copy', await page.locator('.comp img').first().evaluate(async (i) => { await i.decode().catch(() => {}); return [i.naturalWidth, i.src.slice(0, 5)] }), [1600, 'blob:'])
// Greek is drawn with the embedded font, not a fallback: the two have different widths.
const greek = await page.evaluate(() => {
  const width = (ff) => { const el = document.createElement('span'); el.style.cssText = `position:absolute;font:80px ${ff};white-space:nowrap`; el.textContent = 'γπμΩλ'; document.body.append(el); const w = el.getBoundingClientRect().width; el.remove(); return w }
  return { source: width("'Source Sans 3 Variable'"), fallback: width('sans-serif') }
})
t.ok('Greek letters come from the embedded font', Math.abs(greek.source - greek.fallback) > 1, JSON.stringify(greek))
await page.keyboard.press('n')
t.equal('N shows the notes as plain text', (await page.locator('[data-notes]').innerText()).replace(/^NOTES\s*/i, ''), NOTES)
await page.keyboard.press('n')
t.equal('N again hides them', await page.locator('[data-notes]').count(), 0)
await page.screenshot({ path: join(outputDir, 'export-slide2.png') })

for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight')
await page.waitForTimeout(600)
t.match('after the click steps comes slide 3', await hud(), /^Slide 3 of 3/)
t.match('background picture is an embedded copy', await page.evaluate(() => getComputedStyle(document.querySelector('.stage')).backgroundImage), /^url\("blob:/)
const video = await page.locator('video').evaluate(async (v) => { if (v.readyState < 1) await new Promise((r) => v.addEventListener('loadedmetadata', r, { once: true })); return { w: v.videoWidth, src: v.src.slice(0, 5), dur: Math.round(v.duration) } })
t.equal('video loads from an embedded copy', video, { w: 640, src: 'blob:', dur: 4 })
await page.waitForFunction(() => document.querySelector('video').currentTime > 0, null, { timeout: 5000 }).catch(() => undefined)
t.equal('video plays by itself (autoplay is on)', await page.locator('video').evaluate((v) => ({ paused: v.paused, moved: v.currentTime > 0 })), { paused: false, moved: true })
await page.locator('video').click(); await page.waitForTimeout(200)
t.equal('a click pauses it', await page.locator('video').evaluate((v) => v.paused), true)
await page.screenshot({ path: join(outputDir, 'export-slide3.png') })

await page.keyboard.press('1'); await page.keyboard.press('Enter'); await page.waitForTimeout(150)
t.match('1 then Enter jumps to slide 1', await hud(), /^Slide 1 of 3/)
await page.keyboard.press('b')
t.equal('B blacks the screen', await page.locator('.blank-screen').count(), 1)
await page.keyboard.press('b')
await page.locator('.presenter').click({ position: { x: 30, y: 30 } }); await page.waitForTimeout(150)
t.match('a click goes on', await hud(), /^Slide 2 of 3/)
await page.goto(url + '#3'); await page.reload(); await page.waitForSelector('.presenter .stage')
t.match('link to a slide number', await hud(), /^Slide 3 of 3/)
await page.goto(url + '#slide-2'); await page.reload(); await page.waitForSelector('.presenter .stage')
t.match('link to a slide id', await hud(), /^Slide 2 of 3/)
// A slide shown first by a link: the video has not played yet, so its poster covers it.
await page.goto(url + '#3'); await page.reload(); await page.waitForSelector('.presenter .stage'); await page.waitForTimeout(400)
t.ok('video poster or playing video on a direct link', (await page.locator('.video-poster').count()) === 1 || (await page.locator('video').evaluate((v) => !v.paused)))
t.equal('the browser asked for nothing else', requests, [])
t.equal('no errors in the browser', pageErrors, [])
await browser.close()

// ---------- 3. Over the size limit (lowered for the test): "Export as folder"
s = await launchApp({ SCISTAGE_EXPORT_LIMIT_MB: '0.2' })
win = s.win
await s.stubOpen([fixture('photo.png')]); await s.menu('addImage'); await win.waitForSelector('main.canvas .comp img'); await win.waitForTimeout(500)
const folder = mkdtempSync(join(outDir, 'as-folder-'))
await s.stubMessageBox(0); await s.stubOpen([folder]); await s.menu('exportHtml')
await win.waitForFunction(() => /Exported|Could not/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 30000 }).catch(() => undefined)
t.equal('asks what to do with a large presentation', (await s.asked()).map((a) => a.buttons), [['Export as folder', 'Export one file anyway', 'Cancel']])
t.match('status after folder export', await s.status(), /^Exported a folder/)
t.equal('folder contents', readdirSync(folder).sort(), ['assets', 'fonts', 'index.html'])
t.equal('assets in the folder', existsSync(join(folder, 'assets')) ? readdirSync(join(folder, 'assets')).map((n) => n.replace(/^[0-9a-f]{8}-/, '')) : [], ['photo.png'])
t.equal('fonts in the folder', existsSync(join(folder, 'fonts')) ? readdirSync(join(folder, 'fonts')).length : 0, 38)
await s.close()

const index = join(folder, 'index.html')
if (existsSync(index)) {
  const b = await launchBrowser()
  const p = await b.context.newPage()
  const errs = []
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()) })
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message))
  await p.goto(pathToFileURL(index).href); await p.waitForSelector('.presenter .stage'); await p.evaluate(() => document.fonts.ready)
  const fhtml = readFileSync(index, 'utf8')
  t.ok('index.html is small (nothing embedded)', statSync(index).size < 1.2e6 && !fhtml.includes('data-asset="'))
  t.equal('fonts are relative files', (fhtml.match(/url\(fonts\//g) ?? []).length, 38)
  t.match('picture comes from assets/', await p.locator('.comp img').first().evaluate(async (i) => { await i.decode().catch(() => {}); return `${i.naturalWidth} ${i.getAttribute('src')}` }), /^1600 assets\/[0-9a-f]{8}-photo\.png$/)
  t.ok('font loads from fonts/', await p.evaluate(async () => { await document.fonts.load('700 60px "Source Sans 3 Variable"'); return [...document.fonts].some((f) => f.status === 'loaded' && f.family.includes('Source Sans')) }))
  t.equal('no errors in the browser (folder)', errs, [])
  await b.browser.close()
}
t.finish()

// W9.5: a file that is not a picture is refused when it is inserted, and a presentation that already holds such a
// file says it cannot be read (not that it is missing).
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, fixture, launchApp, outputDir } from './helpers.mjs'

const t = checker('notpicture')
const until = async (fn, ms = 4000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const library = mkdtempSync(join(tmpdir(), 'scistage-notpicture-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-notpicture-'))
const pics = mkdtempSync(join(tmpdir(), 'scistage-notpicture-files-'))
const real = readFileSync(fixture('photo.png'))
writeFileSync(join(pics, 'notes.png'), 'These are my notes, saved with the wrong ending.\n')
writeFileSync(join(pics, 'empty.png'), '')
writeFileSync(join(pics, 'broken.png'), Buffer.concat([real.subarray(0, 8), Buffer.from('this is not what follows a PNG signature, at some length, to be sure')]))
writeFileSync(join(pics, 'notes.svg'), 'no drawing here, only words')
writeFileSync(join(pics, 'page.jpg'), '<!doctype html><html><body>a web page saved as .jpg</body></html>')
cpSync(fixture('photo.png'), join(pics, 'good.png'))
// A real picture under another picture ending: Chromium reads it by its contents, so it is taken.
cpSync(fixture('photo.png'), join(pics, 'really-a-png.jpg'))
writeFileSync(join(pics, 'drawing.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>')

const s = await launchApp({}, { userData, library })
const { win } = s
const dir = join(library, 'Example presentation')
const file = join(dir, 'Example presentation.scistage')
const assets = () => (existsSync(join(dir, 'assets')) ? readdirSync(join(dir, 'assets')).sort() : [])
const images = () => win.locator('main.canvas .comp img').count()
const logText = () => { const f = join(userData, 'logs', 'main.log'); return existsSync(f) ? readFileSync(f, 'utf8') : '' }
t.ok('the sample is on disk', await until(() => existsSync(file)))
const assets0 = assets()
const images0 = await images()
const insert = async (...names) => { await s.stubOpen(names.map((n) => join(pics, n))); await s.menu('addImage') }

// ---------- files that are not pictures: refused, by name, and nothing is added anywhere
for (const name of ['notes.png', 'empty.png', 'broken.png', 'notes.svg', 'page.jpg']) {
  await insert(name)
  t.ok(`${name}: refused in plain words`, await until(async () => (await s.status()) === `${name} is not a picture SciStage can read.`), await s.status())
  t.equal(`${name}: no object was added`, await images(), images0)
  t.equal(`${name}: no file was added to the presentation`, assets(), assets0)
}
await win.screenshot({ path: join(outputDir, 'notpicture-refused.png') })
t.ok('the message has no path', !(await s.status()).includes(pics))
t.match('the log says which file', logText(), /Import refused: notes\.png does not decode as a picture/)
await win.waitForTimeout(1200)
t.ok('the presentation file holds none of them', !/notes\.png|empty\.png|broken\.png|notes\.svg|page\.jpg/.test(readFileSync(file, 'utf8')))
t.equal('no bar about media', await win.locator('.ui-banner').count(), 0)

// ---------- real pictures are taken as before
await insert('good.png')
t.ok('good.png: added', await until(async () => (await images()) === images0 + 1 && assets().length === assets0.length + 1))
t.ok('good.png: it shows', await until(() => win.evaluate(() => [...document.querySelectorAll('main.canvas .comp img')].every((i) => i.naturalWidth > 0))))
await insert('drawing.svg')
t.ok('an SVG without a size: added', await until(async () => (await images()) === images0 + 2))
await insert('really-a-png.jpg')
t.ok('a real picture under another picture ending: added (Chromium reads the contents)', await until(async () => (await images()) === images0 + 3))

// ---------- several picked at once, one of them not a picture: none is placed, and no copy made by that pick is kept
const before = { images: await images(), assets: assets() }
writeFileSync(join(pics, 'second.png'), Buffer.concat([real, Buffer.from('x')]))
await insert('second.png', 'notes.png')
t.ok('several: the one that is not a picture is named', await until(async () => (await s.status()) === 'notes.png is not a picture SciStage can read.'), await s.status())
t.equal('several: nothing was placed', await images(), before.images)
t.ok('several: the file that is not a picture was not kept', !assets().some((n) => n.includes('notes')), assets().join(', '))
t.equal('several: the good file\'s copy was taken back too: assets/ is as before', assets().sort(), [...before.assets].sort())

// ---------- the same bytes as a file already in the presentation are never taken away by a refusal
// (A refused insert removes only the copy it made itself.)
{
  const kept = assets().find((n) => n.endsWith('good.png'))
  await insert('good.png')
  t.ok('same picture again: stored once', await until(async () => (await images()) === before.images + 1) && assets().filter((n) => n.endsWith('good.png')).length === 1 && existsSync(join(dir, 'assets', kept)))
  // Picked again together with a file that is not a picture: refused, and the file already there is not taken away.
  await insert('good.png', 'notes.png')
  t.ok('a mixed pick with a picture already there: refused', await until(async () => (await s.status()) === 'notes.png is not a picture SciStage can read.'), await s.status())
  t.ok('…and the picture already there stays', existsSync(join(dir, 'assets', kept)))
}
// A picture stored by another door: the clipboard's picture through Edit > Paste's own call (importBytes; Claude's
// add_image and video posters use the same store). Picked again with a file that is not a picture, the refusal must
// not take that file away (design, PR 108).
{
  const png = readFileSync(fixture('photo.png')).toString('base64')
  await s.app.evaluate(async ({ clipboard, ClipboardItem }, b64) => clipboard.write([new ClipboardItem({ 'image/png': new Blob([Buffer.from(b64, 'base64')], { type: 'image/png' }) })]), png)
  const r = await win.evaluate(() => window.scistage.pasteMedia())
  const pasted = r.ok ? r.assets[0].src.replace(/^assets\//, '') : null
  t.ok('paste: the clipboard\'s picture is stored', !!pasted && existsSync(join(dir, 'assets', pasted)), JSON.stringify(r))
  if (pasted) {
    copyFileSync(join(dir, 'assets', pasted), join(pics, 'same-as-pasted.png'))
    // A bad file of its own name, so that the status line of an earlier refusal cannot pass for this one.
    copyFileSync(join(pics, 'notes.png'), join(pics, 'notes-again.png'))
    await insert('same-as-pasted.png', 'notes-again.png')
    t.ok('pasted, then picked again with a bad file: refused', await until(async () => (await s.status()) === 'notes-again.png is not a picture SciStage can read.'), await s.status())
    t.ok('…and the pasted picture\'s file stays', existsSync(join(dir, 'assets', pasted)))
    t.ok('…and the bad file\'s copy is gone', !assets().some((n) => n.includes('notes')), assets().join(', '))
  }
}
t.equal('no errors on the page', s.errors, [])
await s.close()

// ---------- a presentation that already holds such a file: "cannot be read", not "is missing"
{
  const lib2 = mkdtempSync(join(tmpdir(), 'scistage-notpicture-lib2-'))
  const d = join(lib2, 'Old talk')
  mkdirSync(join(d, 'assets'), { recursive: true })
  writeFileSync(join(d, 'assets', '11111111-notes.png'), 'not a picture')
  cpSync(fixture('photo.png'), join(d, 'assets', '22222222-good.png'))
  const image = (id, src, y) => ({ id, type: 'image', layout: { x: 100, y, w: 400, h: 300 }, step: 0, props: { src } })
  const deck = (srcs) => JSON.stringify({ schemaVersion: 1, title: 'Old talk', slides: [{ id: 's1', components: srcs.map((src, i) => image(`i${i}`, src, 100 + i * 320)) }] })
  writeFileSync(join(d, 'Old talk.scistage'), deck(['assets/11111111-notes.png', 'assets/22222222-good.png']))
  const s2 = await launchApp({}, { library: lib2, home: true })
  await s2.stubOpen([join(d, 'Old talk.scistage')]); await s2.menu('open')
  await s2.win.waitForSelector('.thumb')
  const bar = () => s2.win.locator('.ui-banner').allInnerTexts().then((a) => a.join(' | '))
  t.ok('opened with a file that is not a picture: the bar says it cannot be read', await until(async () => /^1 picture cannot be read\. Use Relink… to choose another file\./.test(await bar()), 8000), await bar())
  t.ok('…and does not say missing', !/missing/.test(await bar()))
  t.ok('the box on the slide says the same, with the file name', await until(async () => (await s2.win.locator('main.canvas .media-missing').first().innerText()).replace(/\s+/g, ' ').trim() === 'This picture cannot be read notes.png'), await s2.win.locator('main.canvas .media-missing').first().innerText().catch(() => 'no box'))
  t.ok('the box has its Relink… button', await until(() => s2.win.locator('main.canvas .relink-overlay').first().isVisible()))
  await s2.win.screenshot({ path: join(outputDir, 'notpicture-bar.png') })
  t.equal('the file was left alone', readFileSync(join(d, 'assets', '11111111-notes.png'), 'utf8'), 'not a picture')
  await s2.close()

  // One that cannot be read and one that is gone.
  writeFileSync(join(d, 'Old talk.scistage'), deck(['assets/11111111-notes.png', 'assets/33333333-gone.png']))
  const s3 = await launchApp({}, { library: lib2, home: true })
  await s3.stubOpen([join(d, 'Old talk.scistage')]); await s3.menu('open')
  await s3.win.waitForSelector('.thumb')
  const bar3 = () => s3.win.locator('.ui-banner').allInnerTexts().then((a) => a.join(' | '))
  t.ok('one gone and one that cannot be read: both are said', await until(async () => /^1 media file is missing and 1 picture cannot be read\. Use Relink… on each one\./.test(await bar3()), 8000), await bar3())
  t.equal('…and each box says which it is', (await s3.win.locator('main.canvas .media-missing').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim()).sort(), ['Missing image gone.png', 'This picture cannot be read notes.png'])
  await s3.close()
}
t.finish()

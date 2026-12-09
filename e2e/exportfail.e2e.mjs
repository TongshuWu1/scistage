// W14: exports fail safely and say what is inside.
// 1. Every export into a folder that cannot be written ends, with a plain sentence and a note in the danger tone,
//    with and without a picture in the deck, and nothing uncaught in the main log.
// 2. A folder export never writes among the person's other files, and asks before it replaces its own earlier one.
// 3. Speaker notes: switched off, the text is not in the exported file; switched on, a note says they are included.
// 4. PDF and pictures report a missing picture as the HTML export does. 5. The PDF's title is the presentation's name.
import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checker, fixture, launchApp, launchBrowser } from './helpers.mjs'

const t = checker('exportfail')
const until = async (fn, ms = 30000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 100))
  }
}
const out = mkdtempSync(join(tmpdir(), 'scistage-exportfail-'))
const library = mkdtempSync(join(tmpdir(), 'scistage-exportfail-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-exportfail-data-'))
const logText = () => { const f = join(userData, 'logs', 'main.log'); return existsSync(f) ? readFileSync(f, 'utf8') : '' }

// A folder that refuses new files, as a read-only or locked folder does.
const isRoot = process.getuid?.() === 0
const lock = (dir, on) => {
  if (isRoot) { try { execFileSync('chattr', [on ? '+i' : '-i', dir]) } catch { /* no chattr here */ } } else chmodSync(dir, on ? 0o555 : 0o755)
}
const locked = join(out, 'locked')
mkdirSync(locked)
const lockedFull = join(out, 'locked-with-files')
mkdirSync(lockedFull); writeFileSync(join(lockedFull, 'mine.txt'), 'mine')
lock(locked, true); lock(lockedFull, true)
let refuses = false
try { writeFileSync(join(locked, 'probe'), 'x'); rmSync(join(locked, 'probe')) } catch { refuses = true }

// The size limit is below any page, so the app asks each time: button 0 = a folder, 1 = one file.
let s = await launchApp({ SCISTAGE_EXPORT_LIMIT_MB: '0.01' }, { userData, library })
let { win } = s
const wait = (ms) => win.waitForTimeout(ms)
const dangerNotes = () => win.locator('.ui-toasts .ui-toast.danger').allInnerTexts()
const exportNotes = () => win.locator('.ui-toasts .ui-toast:not(.danger) > span').allInnerTexts().then((a) => a.map((x) => x.replace(/\s+/g, ' ').trim()).filter((x) => /^Exported /.test(x)))
/** "Show in folder" is pressed; what the app asked the system to show is returned. */
const showInFolder = async () => {
  await s.app.evaluate(({ shell }) => { globalThis.__shown = []; shell.showItemInFolder = (p) => void globalThis.__shown.push(p) })
  await win.locator('.ui-toasts .ui-toast', { hasText: 'Exported ' }).getByRole('button', { name: 'Show in folder' }).click()
  await win.waitForTimeout(200)
  return s.app.evaluate(() => globalThis.__shown)
}
/** Message boxes answer by their title; what was asked is kept. */
const answers = (byTitle) => s.app.evaluate(({ dialog }, m) => { globalThis.__asked = []; dialog.showMessageBox = async (_w, o) => { globalThis.__asked.push({ title: o.title, message: o.message, buttons: o.buttons }); return { response: m[o.title] ?? 0 } } }, byTitle)
/** Start an export and wait until the status line no longer says "Exporting…" (at most 20 s). */
const run = async (action) => {
  await s.menu(action)
  await until(async () => /Exporting/.test(await s.status()), 3000)
  const ended = await until(async () => !/Exporting/.test(await s.status()), 20000)
  return { ended, status: await s.status(), notes: await dangerNotes() }
}

try {
  if (!refuses) {
    console.log('  This machine cannot make a folder refuse new files: the failing exports cannot be tested here.')
    t.ok('a folder can be locked for the test', false)
  } else {
    const SENTENCE = 'The folder cannot be written to. It may be read-only or in use by another program.'
    for (const media of [false, true]) {
      const tag = media ? 'with a picture' : 'no media'
      if (media) { await s.stubOpen([fixture('photo.png')]); await s.menu('addImage'); await win.waitForSelector('main.canvas .comp img'); await wait(500) }
      const cases = [
        ['one HTML file', 'exportHtml', async () => { await answers({ 'Large presentation': 1 }); await s.stubSave(join(locked, 'talk.html')) }, 'Could not export. '],
        ['HTML folder, empty', 'exportHtml', async () => { await answers({ 'Large presentation': 0 }); await s.stubOpen([locked]) }, 'Could not export. '],
        ['HTML folder, with files', 'exportHtml', async () => { await answers({ 'Large presentation': 0 }); await s.stubOpen([lockedFull]) }, 'Could not export. '],
        ['PDF', 'exportPdf', async () => { await answers({}); await s.stubSave(join(locked, 'talk.pdf')) }, 'Could not export the PDF. '],
        ['pictures', 'exportPng', async () => { await answers({}); await s.stubOpen([locked]) }, 'Could not export the pictures. ']
      ]
      for (const [name, action, prepare, start] of cases) {
        await prepare()
        const r = await run(action)
        t.ok(`${name}, ${tag}: the export ends`, r.ended, r.status)
        t.equal(`${name}, ${tag}: status line`, r.status, start + SENTENCE)
        t.equal(`${name}, ${tag}: a note in the danger tone, in the Toasts region`, r.notes, [start + SENTENCE])
      }
    }
    t.equal('nothing was written into the locked folders', [readdirSync(locked), readdirSync(lockedFull)], [[], ['mine.txt']])
    const log = logText()
    t.ok('the raw error is in the log', /Could not export[^\n]*(EACCES|EPERM)/.test(log), log.split('\n').filter((l) => /export/i.test(l)).slice(0, 3).join(' / '))
    t.equal('nothing uncaught or unhandled in the main log', log.split('\n').filter((l) => /uncaught|unhandled/i.test(l)), [])
    // The app goes on: the same deck exports to a good place.
    const good = join(out, 'good.html')
    await answers({ 'Large presentation': 1 }); await s.stubSave(good)
    const r = await run('exportHtml')
    t.match('afterwards an export to a good place works', r.status, /^Exported one file/)
    t.ok('and its file is there', existsSync(good))
    t.equal('and the failure note is gone, the export note is there', [await dangerNotes(), await exportNotes()], [[], ['Exported good.html. Show in folder']])
  }

  // ---------- 2. Folder export: an empty folder is used as it is; a folder with files gets a new folder inside
  const empty = mkdtempSync(join(out, 'empty-'))
  await answers({ 'Large presentation': 0 }); await s.stubOpen([empty])
  let r = await run('exportHtml')
  t.ok('empty folder: status names the folder itself', r.status.startsWith('Exported a folder') && r.status.includes(`${join(empty, 'index.html')}.`), r.status)
  t.equal('empty folder: written straight into it', readdirSync(empty).sort(), ['assets', 'fonts', 'index.html'])
  const base = (p) => p.split('/').pop()
  t.equal('empty folder: the note names the folder, and Show in folder shows its page', [await exportNotes(), await showInFolder()], [[`Exported ${base(empty)}. Show in folder`], [join(empty, 'index.html')]])

  const mine = mkdtempSync(join(out, 'mine-'))
  writeFileSync(join(mine, 'index.html'), 'my own page'); mkdirSync(join(mine, 'assets')); writeFileSync(join(mine, 'assets', 'keep.txt'), 'keep')
  await answers({ 'Large presentation': 0 }); await s.stubOpen([mine])
  r = await run('exportHtml')
  const sub = join(mine, 'Example presentation')
  t.ok('folder with files: status names the folder actually written', r.status.includes(`${join(sub, 'index.html')}.`), r.status)
  t.equal('folder with files: the person\'s files are as they were', [readFileSync(join(mine, 'index.html'), 'utf8'), readdirSync(join(mine, 'assets')), readdirSync(mine).sort()], ['my own page', ['keep.txt'], ['Example presentation', 'assets', 'index.html']])
  t.equal('folder with files: the export is in a folder named after the presentation', existsSync(sub) ? readdirSync(sub).sort() : [], ['assets', 'fonts', 'index.html'])
  t.equal('folder with files: the note names the folder actually written, and Show in folder shows it', [await exportNotes(), await showInFolder()], [['Exported Example presentation. Show in folder'], [join(sub, 'index.html')]])
  t.equal('folder with files: only the size question was asked', (await s.asked()).map((a) => a.title), ['Large presentation'])

  // Again into the same place: asks; Cancel writes nothing, Replace writes over its own files and leaves others.
  writeFileSync(join(sub, 'index.html'), 'earlier export'); writeFileSync(join(sub, 'other.txt'), 'other')
  await answers({ 'Large presentation': 0, 'Replace the exported presentation?': 1 }); await s.stubOpen([mine])
  await s.menu('exportHtml'); await wait(1500)
  t.equal('exported before: asks before replacing', (await s.asked()).slice(1).map((a) => [a.message, a.buttons]), [['This folder already has a folder "Example presentation" with files in it.', ['Replace', 'Cancel']]])
  t.equal('Cancel: nothing changed', readFileSync(join(sub, 'index.html'), 'utf8'), 'earlier export')
  t.ok('Cancel: the status line is not left on "Exporting…"', !/Exporting/.test(await s.status()), await s.status())
  await answers({ 'Large presentation': 0, 'Replace the exported presentation?': 0 }); await s.stubOpen([mine])
  r = await run('exportHtml')
  t.ok('Replace: the page is written again', readFileSync(join(sub, 'index.html'), 'utf8').includes('<html'), r.status)
  t.equal('Replace: another file there is left alone', readFileSync(join(sub, 'other.txt'), 'utf8'), 'other')

  // Picking the earlier export's own folder: it is recognised by its page, asked about by name, and written into (not nested).
  await answers({ 'Large presentation': 0, 'Replace the exported presentation?': 0 }); await s.stubOpen([sub])
  r = await run('exportHtml')
  t.equal('earlier export picked itself: asks naming that folder', (await s.asked()).slice(1).map((a) => [a.message, a.buttons]), [['The folder "Example presentation" already has an exported presentation in it.', ['Replace', 'Cancel']]])
  t.equal('earlier export picked itself: written into it, no nested folder', readdirSync(sub).sort(), ['assets', 'fonts', 'index.html', 'other.txt'])
  t.ok('earlier export picked itself: status names its page', r.status.includes(`${join(sub, 'index.html')}.`), r.status)

  // ---------- 4. A missing picture: PDF and pictures say so, and still finish
  if (!(await win.locator('main.canvas .comp img').count())) { await s.stubOpen([fixture('photo.png')]); await s.menu('addImage'); await win.waitForSelector('main.canvas .comp img'); await wait(500) }
  await until(async () => (await win.locator('.topbar .ui-chip').innerText()) === 'Saved', 8000)
  const assets = join(library, 'Example presentation', 'assets')
  const pics = existsSync(assets) ? readdirSync(assets).filter((n) => n.endsWith('photo.png')) : []
  t.equal('the picture is in the presentation\'s folder', pics.length, 1)
  for (const p of pics) rmSync(join(assets, p))
  const LOST = ' 1 missing picture or video file was left out.'
  const pdf = join(out, 'missing.pdf')
  await answers({}); await s.stubSave(pdf)
  r = await run('exportPdf')
  t.ok('PDF with a missing picture: finished, and says what was left out', r.status.startsWith('Exported a PDF with ') && r.status.endsWith(LOST) && existsSync(pdf), r.status)
  t.equal('PDF: the note names the file, and Show in folder shows it', [await exportNotes(), await showInFolder()], [['Exported missing.pdf. Show in folder'], [pdf]])
  t.equal('PDF with a missing picture: shown as an error line', await win.locator('.status > :nth-child(2)').getAttribute('class'), 'error')
  const pngDir = mkdtempSync(join(out, 'png-'))
  await answers({}); await s.stubOpen([pngDir])
  r = await run('exportPng')
  t.ok('pictures with a missing picture: finished, and says what was left out', /^Exported \d+ pictures to /.test(r.status) && r.status.endsWith(LOST) && readdirSync(pngDir).length > 0, r.status)
  t.equal('pictures: the note names the folder, and Show in folder shows the first picture', [await exportNotes(), await showInFolder()], [[`Exported ${base(pngDir)}. Show in folder`], [join(pngDir, readdirSync(pngDir).sort()[0])]])
  t.equal('a path that was not exported is never shown', await win.evaluate(async () => { await window.scistage.showExported('/etc'); return true }).then(() => s.app.evaluate(() => globalThis.__shown.length)), 1)
  // It stays while the pointer is over it or its button has the focus, then goes after its 8 s.
  await win.locator('.ui-toasts .ui-toast', { hasText: 'Exported ' }).hover()
  await win.waitForTimeout(9000)
  t.equal('the note stays under the pointer', (await exportNotes()).length, 1)
  // The button kept the focus from the click above: the pointer leaving must not let the note go.
  await win.mouse.move(700, 300)
  await win.waitForTimeout(9000)
  t.equal('the note stays while its button has the focus', (await exportNotes()).length, 1)
  await win.evaluate(() => document.activeElement?.blur())
  await win.waitForTimeout(7000)
  t.equal('left alone: still there after 7 s', (await exportNotes()).length, 1)
  await win.waitForTimeout(1500)
  t.equal('left alone: gone after 8 s', await exportNotes(), [])
  const htmlLost = join(out, 'missing.html')
  await answers({ 'Large presentation': 1 }); await s.stubSave(htmlLost)
  r = await run('exportHtml')
  t.ok('HTML says it with the same sentence', r.status.endsWith(LOST), r.status)

  // ---------- 5. The PDF's title
  const pdfText = existsSync(pdf) ? readFileSync(pdf, 'latin1') : ''
  const title = /\/Title \(([^)]*)\)/.exec(pdfText)?.[1] ?? /\/Title <([0-9A-Fa-f]+)>/.exec(pdfText)?.[1]
  const plain = title && /^FEFF/i.test(title) ? Buffer.from(title.slice(4), 'hex').swap16().toString('utf16le') : title?.replace(/\0/g, '').replace(/^þÿ/, '')
  t.equal('the PDF\'s title is the presentation\'s name', plain, 'Example presentation')
  await s.close()

  // ---------- 3. Speaker notes, in a deck made here and in an imported one, switched on and off
  s = await launchApp({}, { userData: mkdtempSync(join(tmpdir(), 'scistage-exportfail-data2-')), library, home: true })
  win = s.win
  const failed404 = []
  win.on('response', (r) => { if (r.status() === 404) failed404.push(r.url()) })
  const NOTE = 'Only-for-the-speaker 4711'
  // The sample as part 4 left it, without the picture whose file was taken away there.
  const sample = JSON.parse(readFileSync(join(library, 'Example presentation', 'Example presentation.scistage'), 'utf8'))
  sample.slides = sample.slides.map((x) => ({ ...x, components: x.components.filter((c) => !JSON.stringify(c).includes('photo.png')) }))
  const imported = JSON.parse(readFileSync(fixture('html-deck.scistage'), 'utf8'))
  const { createJiti } = await import('jiti')
  const { SCHEMA_VERSION } = await createJiti(import.meta.url).import('../src/core/schema.ts')
  let n = 0
  for (const [kind, base] of [['made here', sample], ['imported', imported]]) {
    for (const on of [true, false]) {
      const name = `Notes ${++n}`
      const dir = join(library, name)
      mkdirSync(join(dir, 'assets'), { recursive: true })
      if (kind === 'imported') for (const f of ['photo.png']) copyFileSync(fixture(f), join(dir, 'assets', f))
      const deck = { ...base, schemaVersion: base === imported ? SCHEMA_VERSION : base.schemaVersion, title: name, slides: base.slides.map((x, i) => (i === 0 ? { ...x, notes: NOTE } : x)), controls: { ...base.controls, buttons: { ...base.controls.buttons, notes: on } } }
      const file = join(dir, `${name}.scistage`)
      writeFileSync(file, JSON.stringify(deck))
      await s.stubOpen([file]); await s.menu('open')
      t.ok(`${kind}, notes ${on ? 'on' : 'off'}: opened`, await until(async () => (await s.title())?.includes(name), 10000), await s.title())
      await win.waitForSelector('.thumb'); await win.waitForTimeout(600)
      const target = join(out, `notes-${n}.html`)
      await s.stubMessageBox(1); await s.stubSave(target)
      await s.menu('exportHtml')
      await until(async () => /^Exported|Could not/.test(await s.status()))
      const page = existsSync(target) ? readFileSync(target, 'utf8') : ''
      t.match(`${kind}, notes ${on ? 'on' : 'off'}: exported`, await s.status(), /^Exported one file/)
      t.equal(`${kind}, notes ${on ? 'on' : 'off'}: the notes text is ${on ? '' : 'not '}in the file`, page.includes(NOTE), on)
      t.equal(`${kind}, notes ${on ? 'on' : 'off'}: one note, naming the file${on ? ' and saying the notes are inside' : ''}`, (await win.locator('.ui-toasts .ui-toast:not(.danger) > span').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim()), [`Exported notes-${n}.html.${on ? ' Speaker notes are included. Anyone with the file can read them.' : ''} Show in folder`])
      if (kind === 'made here' && on) {
        await win.mouse.move(700, 300)
        await win.waitForTimeout(9500)
        t.equal('with the notes sentence the note is still there after 9.5 s', await win.locator('.ui-toasts .ui-toast', { hasText: 'Exported ' }).count(), 1)
        await win.waitForTimeout(3000)
        t.equal('and gone after 12 s', await win.locator('.ui-toasts .ui-toast', { hasText: 'Exported ' }).count(), 0)
      }
      t.equal(`${kind}, notes ${on ? 'on' : 'off'}: the presentation keeps its notes`, JSON.parse(readFileSync(file, 'utf8')).slides[0].notes, NOTE)
    }
  }
  t.equal('no errors in the editor', failed404.length ? failed404 : s.errors, [])

  // In a plain browser: the N key follows the Speaker notes button.
  const b = await launchBrowser()
  for (const [file, on] of [['notes-1.html', true], ['notes-2.html', false]]) {
    const p = await b.context.newPage()
    await p.goto(pathToFileURL(join(out, file)).href); await p.waitForSelector('.presenter .stage')
    await p.keyboard.press('n'); await p.waitForTimeout(300)
    t.equal(`exported page, notes ${on ? 'on' : 'off'}: N ${on ? 'shows the notes' : 'does nothing'}`, (await p.locator('.player-notes').allInnerTexts()).map((x) => x.includes(NOTE)), on ? [true] : [])
    t.equal(`exported page, notes ${on ? 'on' : 'off'}: Speaker notes button`, await p.getByRole('button', { name: 'Speaker notes' }).count(), on ? 1 : 0)
    await p.close()
  }
  await b.browser.close()
} finally {
  lock(locked, false); lock(lockedFull, false)
  await s.close()
}
t.finish()

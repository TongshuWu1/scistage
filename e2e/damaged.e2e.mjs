// W9.4: a damaged presentation file gets a dialog and a way forward. The newest version that opens is offered; the
// damaged file is kept in .scistage/damaged; nothing is ever deleted; a failed step changes nothing.
import { execFileSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp, outputDir } from './helpers.mjs'

const t = checker('damaged')
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const library = mkdtempSync(join(tmpdir(), 'scistage-damaged-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-damaged-'))

// ---------- a good presentation text, made by the app itself
let s = await launchApp({}, { userData, library })
const sampleFile = join(library, 'Example presentation', 'Example presentation.scistage')
t.ok('the sample is on disk', await until(() => existsSync(sampleFile)))
const good = readFileSync(sampleFile, 'utf8')
await s.close()
rmSync(join(library, 'Example presentation'), { recursive: true })
const titled = (title) => JSON.stringify({ ...JSON.parse(good), title }, null, 2)
const when = (iso) => { const at = new Date(iso); return at.toLocaleString('en-US', { month: 'short', day: 'numeric', ...(at.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }), hour: 'numeric', minute: '2-digit' }) }

/** A presentation folder written by hand: its file, and version files with the times they were made. */
function make(name, fileText, versions = {}) {
  const dir = join(library, name)
  mkdirSync(join(dir, 'assets'), { recursive: true })
  writeFileSync(join(dir, `${name}.scistage`), fileText)
  if (Object.keys(versions).length > 0) mkdirSync(join(dir, '.scistage', 'versions'), { recursive: true })
  for (const [file, v] of Object.entries(versions)) {
    writeFileSync(join(dir, '.scistage', 'versions', file), v.text)
    utimesSync(join(dir, '.scistage', 'versions', file), new Date(v.at), new Date(v.at))
  }
  return { dir, file: join(dir, `${name}.scistage`), versions: join(dir, '.scistage', 'versions'), damaged: join(dir, '.scistage', 'damaged') }
}
const half = good.slice(0, Math.floor(good.length / 2))
const wrongType = (() => { const d = JSON.parse(good); d.slides[0].components[0].type = 'hologram'; return JSON.stringify(d, null, 2) })()
const oldFormat = JSON.stringify({ schemaVersion: 1, title: 'From an old format', slides: [{ id: 'slide-1', components: [{ id: 'title-1', type: 'text', layout: { x: 120, y: 80, w: 1680, h: 110 }, step: 0, props: { content: [{ type: 'p', list: null, level: 0, runs: [{ text: 'AN OLD FORMAT VERSION' }] }], fontSize: 60, bold: true } }] }] })

const A = make('Half a file', half, {
  'v0001.json': { text: titled('The first version'), at: '2026-11-20T09:15:00Z' },
  'a-20261201T101500.json': { text: titled('The newest version'), at: '2026-12-01T10:15:00Z' }
})
const B = make('Empty file', '', { 'v0001.json': { text: titled('Kept'), at: '2026-11-21T08:00:00Z' } })
const C = make('Wrong type', wrongType, { 'v0002.json': { text: titled('Before the wrong type'), at: '2026-11-22T08:00:00Z' } })
const D = make('No versions', half)
const E = make('Newest is damaged too', half, {
  'v0001.json': { text: titled('The older good one'), at: '2026-11-10T12:00:00Z' },
  'a-20261202T120000.json': { text: half, at: '2026-12-02T12:00:00Z' },
  'a-20261203T120000.json': { text: wrongType, at: '2026-12-03T12:00:00Z' }
})
const F = make('Old format version', half, { 'v0001.json': { text: oldFormat, at: '2025-10-05T16:30:00Z' } })
const G = make('Copy fails', half, { 'v0001.json': { text: titled('Would be brought back'), at: '2026-11-23T08:00:00Z' } })
const H = make('Read only folder', half, { 'v0001.json': { text: titled('Cannot come back here'), at: '2026-11-24T08:00:00Z' } })
// When the damaged files were last written: the dialog says so under the version (T1, audit of PR 108).
const savedAt = { A: '2026-12-03T14:40:00Z', B: '2026-11-21T09:30:00Z', C: '2025-12-24T17:05:00Z', H: '2026-11-24T09:00:00Z' }
utimesSync(H.file, new Date(savedAt.H), new Date(savedAt.H))
utimesSync(A.file, new Date(savedAt.A), new Date(savedAt.A)); utimesSync(B.file, new Date(savedAt.B), new Date(savedAt.B)); utimesSync(C.file, new Date(savedAt.C), new Date(savedAt.C))
const N = make('From the future', JSON.stringify({ ...JSON.parse(good), schemaVersion: 9999 }), { 'v0001.json': { text: titled('Older'), at: '2026-11-25T08:00:00Z' } })
const X = make('All versions damaged', half, { 'v0001.json': { text: half, at: '2026-11-26T08:00:00Z' }, 'a-20261127T080000.json': { text: '', at: '2026-11-27T08:00:00Z' } })

s = await launchApp({}, { userData, library, home: true })
const { win } = s
await win.setViewportSize({ width: 1600, height: 900 })
const dialog = win.locator('.ui-dialog.damaged-dialog')
const text = async () => (await dialog.locator('.ui-dialog-body').innerText()).replace(/\s+/g, ' ').trim()
const paragraphs = () => dialog.locator('.ui-dialog-body > p').allInnerTexts()
const buttons = () => dialog.locator('.ui-dialog-actions button').allInnerTexts()
const title = () => dialog.locator('.ui-dialog-title').innerText()
/** Everything the library lists at its top: presentations and folders. */
const cards = () => win.evaluate(async () => { const v = await window.scistage.homeOp('folder', null); return { presentations: v.items.map((i) => i.name).sort(), folders: v.folders.map((f) => f.name).sort() } })
const logText = () => { const f = join(userData, 'logs', 'main.log'); return existsSync(f) ? readFileSync(f, 'utf8') : '' }
const open = async (p) => { await s.stubOpen([p.file]); await s.menu('open') }
const goHome = async () => { await s.menu('home'); await win.waitForSelector('.home') }
const allCards = await cards()
t.equal('the library lists the ten presentations and no folder', [allCards.presentations.length, allCards.folders], [10, []])

// ---------- half a file: the dialog, not the red bar
await open(A)
t.ok('half: a dialog opens', await until(() => dialog.isVisible()))
t.equal('half: its title names the presentation', await title(), '“Half a file” could not be opened')
t.equal('half: what it says', await paragraphs(), [
  'Its file is damaged, so SciStage cannot read it. The file was not changed.',
  `SciStage kept earlier versions. The newest is from ${when('2026-12-01T10:15:00Z')} (an automatic version). Changes made after that are not in it.`,
  `The damaged file was last saved on ${when(savedAt.A)}.`
])
t.equal('half: the buttons, the main one last', await buttons(), ['Show in folder', 'Close', 'Open that version'])
t.ok('half: the main button is the primary one and has the focus', await dialog.getByRole('button', { name: 'Open that version' }).evaluate((b) => b.classList.contains('primary') && document.activeElement === b))
t.equal('half: no red bar on Home', await win.locator('.home .error, .home-error').count(), 0)
t.ok('half: the technical line is folded away', !(await dialog.locator('.save-details code').isVisible()))
await win.screenshot({ path: join(outputDir, 'damaged-dialog.png') })
// With the keyboard alone: Tab reaches Details, Enter opens it, Space closes it.
{
  const at = () => win.evaluate(() => { const e = document.activeElement; return e ? (e.tagName === 'SUMMARY' ? 'Details' : e.textContent.trim()) : '' })
  const walk = []
  for (let i = 0; i < 4; i++) { walk.push(await at()); await win.keyboard.press('Tab') }
  t.equal('keyboard: Tab walks the main button, Details, the other buttons, and round again', [...walk, await at()], ['Open that version', 'Details', 'Show in folder', 'Close', 'Open that version'])
  await win.keyboard.press('Tab')
  await win.keyboard.press('Enter')
  t.ok('keyboard: Enter on Details opens it', (await at()) === 'Details' && (await dialog.locator('.save-details code').isVisible()))
  await win.keyboard.press('Space')
  t.ok('keyboard: Space closes it again', await until(async () => !(await dialog.locator('.save-details code').isVisible())))
  t.ok('keyboard: the dialog is still open', await dialog.isVisible())
}
await dialog.locator('.save-details summary').click()
t.match('half: the technical line is under Details', await dialog.locator('.save-details code').innerText(), /^Not valid JSON: /)
await win.screenshot({ path: join(outputDir, 'damaged-dialog-details.png') })
t.match('half: and in the log', logText(), /A presentation file could not be read \(json\): Not valid JSON/)
t.ok('half: the file was not changed by looking', readFileSync(A.file, 'utf8') === half && !existsSync(A.damaged))
// Close: nothing happens to anything.
await dialog.getByRole('button', { name: 'Close' }).click()
t.ok('half: Close leaves Home as it was and the file untouched', (await dialog.count()) === 0 && (await win.locator('.home').count()) === 1 && readFileSync(A.file, 'utf8') === half && !existsSync(A.damaged))
// Show in folder asks the system for that file.
await s.app.evaluate(({ shell }) => { globalThis.__shown = []; shell.showItemInFolder = (p) => { globalThis.__shown.push(p) } })
await open(A); await until(() => dialog.isVisible())
await dialog.getByRole('button', { name: 'Show in folder' }).click()
t.equal('half: Show in folder shows the file', await s.app.evaluate(() => globalThis.__shown), [A.file])
t.ok('half: and the dialog stays', await dialog.isVisible())

// ---------- Open that version
const versionsBefore = readdirSync(A.versions).sort()
await dialog.getByRole('button', { name: 'Open that version' }).click()
t.ok('recover: the presentation opens', await until(async () => (await win.locator('.thumb').count()) > 0 && (await dialog.count()) === 0, 8000))
t.equal('recover: it is the newest version', await win.locator('.deck-title').innerText(), 'The newest version')
t.equal('recover: the status line', await s.status(), `Opened the version from ${when('2026-12-01T10:15:00Z')}. The damaged file was kept in this presentation's .scistage folder.`)
t.ok('recover: the status line has no path', !(await s.status()).includes(library))
const keptA = existsSync(A.damaged) ? readdirSync(A.damaged) : []
t.equal('recover: one damaged file was kept', keptA.length, 1)
t.match('recover: under a name that says damaged and when', keptA[0] ?? '', /^Half a file\.scistage\.\d{8}T\d{6}\.damaged$/)
t.ok('recover: the kept file is the damaged file, byte for byte', keptA[0] && readFileSync(join(A.damaged, keptA[0])).equals(Buffer.from(half)))
t.equal('recover: the working file is that version, byte for byte', readFileSync(A.file, 'utf8'), titled('The newest version'))
t.equal('recover: no version file was added, changed or removed', readdirSync(A.versions).filter((n) => /^(v|a-).*\.json$/.test(n)).sort(), versionsBefore)
t.equal('recover: no temp file is left', readdirSync(A.dir).sort(), ['.scistage', 'Half a file.scistage', 'assets'])
const listed = await win.evaluate(() => window.scistage.versions())
t.equal('recover: the kept file is not listed as a version', listed.versions.map((v) => v.file).sort(), versionsBefore)
t.match('recover: the log says what was done', logText(), /A damaged presentation file was kept as \.scistage\/damaged\/Half a file\.scistage\.\d{8}T\d{6}\.damaged and the version of /)
await win.screenshot({ path: join(outputDir, 'damaged-recovered.png') })
// It is an ordinary presentation again: an edit is saved.
await s.menu('addEquation'); await win.waitForTimeout(200); await win.keyboard.press('Escape')
t.ok('recover: editing saves as usual', await until(() => /"type":\s*"latex"/.test(readFileSync(A.file, 'utf8')) && readFileSync(A.file, 'utf8') !== titled('The newest version')))
await goHome()
t.equal('recover: the library lists the same presentations, and no damaged file', await cards(), allCards)
// From its card on Home this time (it is in the recent list now).
t.ok('recover: its card is on Home', await until(() => win.locator('.home-card[data-name="Half a file"]').first().isVisible()))

// ---------- doing it twice keeps two damaged files
writeFileSync(A.file, half + ' ')
await win.locator('.home-card[data-name="Half a file"]').click(); await until(() => dialog.isVisible())
await dialog.getByRole('button', { name: 'Open that version' }).click()
t.ok('twice: opens again', await until(async () => (await win.locator('.thumb').count()) > 0 && (await dialog.count()) === 0, 8000))
const twice = readdirSync(A.damaged).sort()
t.equal('twice: two damaged files are kept', twice.length, 2)
t.equal('twice: each holds what was damaged then', twice.map((n) => readFileSync(join(A.damaged, n), 'utf8')).sort(), [half, half + ' '].sort())
await goHome()

// ---------- an empty file
await open(B); await until(() => dialog.isVisible())
t.equal('empty: title', await title(), '“Empty file” could not be opened')
t.equal('empty: what it says', await paragraphs(), ['Its file is damaged, so SciStage cannot read it. The file was not changed.', `SciStage kept earlier versions. The newest is from ${when('2026-11-21T08:00:00Z')} (V1). Changes made after that are not in it.`, `The damaged file was last saved on ${when(savedAt.B)}.`])
await dialog.getByRole('button', { name: 'Open that version' }).click()
t.ok('empty: V1 opens', await until(async () => (await win.locator('.deck-title').innerText()) === 'Kept', 8000))
t.ok('empty: the empty file was kept too', readdirSync(B.damaged).length === 1 && readFileSync(join(B.damaged, readdirSync(B.damaged)[0])).length === 0)
await goHome()

// ---------- a wrong type deep in a slide: the other sentence
await open(C); await until(() => dialog.isVisible())
t.equal('wrong type: what it says', await paragraphs(), ['Its file is not in a form this version of SciStage can read. The file was not changed.', `SciStage kept earlier versions. The newest is from ${when('2026-11-22T08:00:00Z')} (V2). Changes made after that are not in it.`, `The damaged file was last saved on ${when(savedAt.C)}.`])
t.match('wrong type: the damaged file\'s date of another year carries the year', (await paragraphs())[2], /on Dec 24, 2025, /)
await dialog.locator('.save-details summary').click()
t.match('wrong type: the technical line names the place', await dialog.locator('.save-details code').innerText(), /slides\.0\.components\.0/)
t.ok('wrong type: nothing of that in what is read first', !/slides\.0|JSON/.test((await paragraphs()).join(' ')))
await dialog.getByRole('button', { name: 'Open that version' }).click()
t.ok('wrong type: the version opens', await until(async () => (await win.locator('.deck-title').innerText()) === 'Before the wrong type', 8000))
t.equal('wrong type: the file with the wrong type was kept', readFileSync(join(C.damaged, readdirSync(C.damaged)[0]), 'utf8'), wrongType)
await goHome()

// ---------- no versions: no offer
await open(D); await until(() => dialog.isVisible())
t.equal('no versions: what it says', await paragraphs(), ['Its file is damaged, so SciStage cannot read it. The file was not changed.'])
t.equal('no versions: the buttons', await buttons(), ['Show in folder', 'Close'])
await win.screenshot({ path: join(outputDir, 'damaged-no-versions.png') })
await win.keyboard.press('Escape')
t.ok('no versions: Esc closes, nothing was touched', (await dialog.count()) === 0 && readFileSync(D.file, 'utf8') === half && !existsSync(join(D.dir, '.scistage')))

// ---------- every version damaged as well: no offer either
await open(X); await until(() => dialog.isVisible())
t.equal('all versions damaged: no offer', [await paragraphs(), await buttons()], [['Its file is damaged, so SciStage cannot read it. The file was not changed.'], ['Show in folder', 'Close']])
await dialog.getByRole('button', { name: 'Close' }).click()

// ---------- the newest version is damaged too: the next one that opens is offered
await open(E); await until(() => dialog.isVisible())
t.equal('newest damaged too: the older good one is offered', (await paragraphs())[1], `SciStage kept earlier versions. The newest is from ${when('2026-11-10T12:00:00Z')} (V1). Changes made after that are not in it.`)
await dialog.getByRole('button', { name: 'Open that version' }).click()
t.ok('newest damaged too: it opens', await until(async () => (await win.locator('.deck-title').innerText()) === 'The older good one', 8000))
t.equal('newest damaged too: the damaged versions are still there', readdirSync(E.versions).filter((n) => /^a-/.test(n) && n.endsWith('.json')).sort(), ['a-20261202T120000.json', 'a-20261203T120000.json'])
await goHome()

// ---------- a version in an older format counts as one that opens
await open(F); await until(() => dialog.isVisible())
t.equal('old format version: it is offered', (await paragraphs())[1], `SciStage kept earlier versions. The newest is from ${when('2025-10-05T16:30:00Z')} (V1). Changes made after that are not in it.`)
await dialog.getByRole('button', { name: 'Open that version' }).click()
t.match('old format version: a date of another year carries the year', (await paragraphs())[1], /is from Oct 5, 2025, /)
t.ok('old format version: it opens', await until(async () => (await win.locator('.deck-title').innerText()) === 'From an old format', 8000))
t.ok('old format version: its text is on the slide', await until(async () => (await win.locator('main.canvas').innerText()).includes('AN OLD FORMAT VERSION')))
await goHome()

// ---------- the damaged file cannot be set aside: the dialog stays, and nothing is changed
writeFileSync(join(G.dir, '.scistage', 'damaged'), 'a file where the folder should go')
const gBefore = readFileSync(G.file)
await open(G); await until(() => dialog.isVisible())
t.equal('copy fails: the offer is made as usual', await buttons(), ['Show in folder', 'Close', 'Open that version'])
await dialog.getByRole('button', { name: 'Open that version' }).click()
t.ok('copy fails: the dialog says so, in plain words', await until(async () => /The damaged file could not be set aside, so nothing was changed\. The file could not be written\./.test(await text())), await text())
t.ok('copy fails: the dialog stays open, with its buttons', (await dialog.isVisible()) && (await buttons()).join() === 'Show in folder,Close,Open that version')
t.ok('copy fails: Home is still showing', (await win.locator('.home').count()) === 1 && (await win.locator('.thumb').count()) === 0)
t.ok('copy fails: the working file is the same, byte for byte', readFileSync(G.file).equals(gBefore))
t.equal('copy fails: nothing else in the folder changed', [readdirSync(G.dir).sort(), readFileSync(join(G.dir, '.scistage', 'damaged'), 'utf8'), readdirSync(G.versions).filter((n) => n.endsWith('.json') && n !== 'index.json')], [['.scistage', 'Copy fails.scistage', 'assets'], 'a file where the folder should go', ['v0001.json']])
t.match('copy fails: the raw error is in the log', logText(), /A damaged presentation file could not be set aside: /)
await win.screenshot({ path: join(outputDir, 'damaged-copy-fails.png') })
// The obstacle goes away: the same button now works.
rmSync(join(G.dir, '.scistage', 'damaged'))
await dialog.getByRole('button', { name: 'Open that version' }).click()
t.ok('copy fails: once it can be set aside, the version opens', await until(async () => (await win.locator('.deck-title').innerText().catch(() => '')) === 'Would be brought back', 8000))
await goHome()

// ---------- a folder that cannot be written to: the version is named, but not offered
{
  const root = process.getuid?.() === 0
  const lock = (on) => {
    if (root) { for (const p of [H.file, H.dir]) { try { execFileSync('chattr', [on ? '+i' : '-i', p]) } catch { /* no chattr here */ } } }
    if (!on || !root) { chmodSync(H.file, on ? 0o444 : 0o644); chmodSync(H.dir, on ? 0o555 : 0o755) }
  }
  lock(true)
  let locked = false
  try { writeFileSync(join(H.dir, 'probe'), 'x'); rmSync(join(H.dir, 'probe')) } catch { locked = true }
  try {
    if (!locked) console.log('  (this machine cannot make a folder read-only for the test: the read-only checks are skipped)')
    else {
      await open(H); await until(() => dialog.isVisible())
      t.equal('read-only: what it says', await paragraphs(), [
        'Its file is damaged, so SciStage cannot read it. The file was not changed.',
        `SciStage kept earlier versions. The newest is from ${when('2026-11-24T08:00:00Z')} (V1). Changes made after that are not in it.`,
        `The damaged file was last saved on ${when(savedAt.H)}.`,
        'This folder cannot be written to, so SciStage cannot bring that version back here. Copy the presentation’s folder to a place you can write to, and open it there.'
      ])
      t.equal('read-only: no "Open that version"', await buttons(), ['Show in folder', 'Close'])
      await win.screenshot({ path: join(outputDir, 'damaged-read-only.png') })
      await dialog.getByRole('button', { name: 'Close' }).click()
    }
  } finally {
    lock(false)
  }
  t.ok('read-only: nothing was touched', readFileSync(H.file, 'utf8') === half && !existsSync(H.damaged))
}

// ---------- a file from a newer SciStage keeps its own message
await open(N)
t.ok('newer format: its own message, on Home', await until(async () => /made with a newer SciStage \(format 9999\)/.test(await win.locator('.home').innerText())))
t.equal('newer format: no dialog about damage', await dialog.count(), 0)
t.ok('newer format: nothing was touched', !existsSync(N.damaged))

// ---------- a loose file that shares its folder with another presentation: no version is offered (it could be the other one's)
{
  const shared = join(library, 'Shared folder')
  mkdirSync(join(shared, '.scistage', 'versions'), { recursive: true })
  writeFileSync(join(shared, 'one.scistage'), half)
  writeFileSync(join(shared, 'two.scistage'), titled('Two'))
  writeFileSync(join(shared, '.scistage', 'versions', 'v0001.json'), titled('Whose is this?'))
  await s.stubOpen([join(shared, 'one.scistage')]); await s.menu('open'); await until(() => dialog.isVisible())
  t.equal('shared folder: no version is offered', [await title(), await buttons(), (await paragraphs()).length], ['“one” could not be opened', ['Show in folder', 'Close'], 1])
  await dialog.getByRole('button', { name: 'Close' }).click()
  // W9.7: Duplicate on Home, of a damaged file: a plain sentence.
  const copied = await win.evaluate((p) => window.scistage.homeOp('duplicate', p), join(shared, 'one.scistage'))
  t.equal('Home > Duplicate of a damaged file: a plain sentence', copied, { ok: false, error: 'This presentation cannot be copied. Its file is damaged.' })
}

t.equal('no errors on the page', s.errors, [])
await s.close()
t.finish()

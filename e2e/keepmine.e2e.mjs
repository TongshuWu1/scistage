// W9.6: "Keep mine" that cannot be written becomes an ordinary failed save and finishes by itself (N2); a request of
// the person that fails also shows a note in the danger tone (N3); the failed-save banner is an alert (N4).
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp, outputDir } from './helpers.mjs'

const t = checker('keepmine')
const until = async (fn, ms = 4000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const library = mkdtempSync(join(tmpdir(), 'scistage-keepmine-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-keepmine-'))
const s = await launchApp({}, { userData, library })
const { win } = s
const dir = join(library, 'Example presentation')
const file = join(dir, 'Example presentation.scistage')
const versions = join(dir, '.scistage', 'versions')
const read = () => JSON.parse(readFileSync(file, 'utf8'))
const chip = () => win.locator('.topbar .ui-chip').innerText()
const banners = () => win.locator('.ui-banner').allInnerTexts().then((a) => a.join(' | '))
const equations = (d) => d.slides.flatMap((x) => x.components).filter((c) => c.type === 'latex').length
const logText = () => { const f = join(userData, 'logs', 'main.log'); return existsSync(f) ? readFileSync(f, 'utf8') : '' }
const autos = () => JSON.parse(readFileSync(join(versions, 'index.json'), 'utf8')).versions.filter((v) => v.kind === 'auto').map((v) => ({ reason: v.reason, at: v.at, file: v.file, notes: JSON.parse(readFileSync(join(versions, v.file), 'utf8')).slides[0].notes }))
const outside = (marker) => { const d = read(); d.slides[0].notes = marker; writeFileSync(file, JSON.stringify(d, null, 2)) }
const edit = async () => { await s.menu('addEquation'); await win.waitForTimeout(200); await win.keyboard.press('Escape') }
t.ok('the sample is on disk', await until(() => existsSync(file)))
// A first edit, so the versions folder exists (the "when it was opened" version).
await edit()
t.ok('a first edit is saved', await until(async () => (await chip()) === 'Saved' && existsSync(join(versions, 'index.json'))))
const eq0 = equations(read())

// The folder and its versions folder refuse new files; the presentation file itself can still be written in place
// (so "someone else" can change it), which is what a locked or synced folder does.
const root = process.getuid?.() === 0
const folders = [dir, join(dir, '.scistage'), versions]
const lock = (on) => {
  for (const p of folders) {
    if (root) { try { execFileSync('chattr', [on ? '+i' : '-i', p]) } catch { /* no chattr here */ } } else chmodSync(p, on ? 0o555 : 0o755)
  }
}
lock(true)
let locked = false
try { writeFileSync(join(dir, 'probe'), 'x'); rmSync(join(dir, 'probe')) } catch { locked = true }
lock(false)
if (!locked) {
  console.log('  This machine cannot make a folder refuse new files: the test cannot run here.')
  t.ok('the folder can be locked for the test', false)
  await s.close(); t.finish(); process.exit()
}

try {
  // ---------- changed outside, then the folder locks, then "Keep mine"
  await win.waitForTimeout(1100)
  outside('THEIRS 1')
  await edit()
  t.ok('outside change: the banner asks', await until(async () => /changed outside SciStage/.test(await banners())))
  lock(true)
  const versionsBefore = readdirSync(versions).sort()
  await win.getByRole('button', { name: 'Keep mine' }).click()
  t.ok('keep mine, locked: the chip says Not saved', await until(async () => (await chip()) === 'Not saved'))
  t.ok('keep mine, locked: the outside banner is gone (the choice was taken)', await until(async () => !/changed outside/.test(await banners())))
  t.ok('keep mine, locked: the failed-save banner comes, as for any failed save', await until(async () => /SciStage cannot save this presentation/.test(await banners()), 5000))
  t.equal('N4: that banner is an alert', await win.locator('.ui-banner', { hasText: 'SciStage cannot save this presentation' }).getAttribute('role'), 'alert')
  t.equal('keep mine, locked: no note in the danger tone for it (it is a failed save, not a failed request)', await win.locator('.ui-toast.danger').count(), 0)
  t.ok('keep mine, locked: nothing was written: their file is as they left it', read().slides[0].notes === 'THEIRS 1' && equations(read()) === eq0)
  t.equal('keep mine, locked: no version could be kept yet', readdirSync(versions).sort(), versionsBefore)
  t.match('keep mine, locked: the log has the start of the failure', logText(), /Saving the presentation failed: /)
  await win.locator('.topbar .chip-button').click()
  t.match('keep mine, locked: the box explains in plain words', (await win.locator('.ui-dialog-body').innerText()).replace(/\s+/g, ' '), /The folder cannot be written to\. It may be read-only or in use by another program\. SciStage keeps trying\./)
  await win.getByRole('button', { name: 'OK' }).click()

  // ---------- closing during the retries asks, as a failed save does
  await s.closeWindow()
  t.ok('closing during the retries asks', await until(async () => /aren.t saved/.test(await win.locator('.ui-dialog').innerText())))
  t.equal('closing: the choices', await win.locator('.ui-dialog-actions button').allInnerTexts(), ['Save a copy…', 'Close anyway', 'Keep editing'])
  await win.getByRole('button', { name: 'Keep editing' }).click()
  t.ok('closing: the window stays', (await win.locator('.thumb').count()) > 0)

  // ---------- the folder can be written again: it finishes by itself, theirs kept first, then ours
  lock(false)
  t.ok('unlocked: saved by itself', await until(async () => (await chip()) === 'Saved', 15000))
  t.equal('unlocked: no banner is left', await banners(), '')
  t.equal('unlocked: the status line', await s.status(), 'Saved again')
  t.ok('unlocked: ours is on disk', equations(read()) === eq0 + 1 && read().slides[0].notes !== 'THEIRS 1', `${equations(read())} equations, notes ${read().slides[0].notes}`)
  const kept = autos().filter((v) => v.reason === 'changed outside SciStage')
  t.equal('unlocked: theirs is an automatic version, once', kept.map((v) => v.notes), ['THEIRS 1'])
  t.ok('unlocked: theirs was kept before ours was written', kept[0] && statSync(join(versions, kept[0].file)).mtimeMs <= statSync(file).mtimeMs, kept[0] ? `${statSync(join(versions, kept[0].file)).mtimeMs} vs ${statSync(file).mtimeMs}` : 'no version')
  t.match('unlocked: the log has the end of the failure', logText(), /Saving the presentation works again/)
  // And it is an ordinary presentation again.
  await edit()
  t.ok('afterwards: an edit saves as usual', await until(async () => (await chip()) === 'Saved' && equations(read()) === eq0 + 2, 5000))

  // ---------- a second outside change during the retries: a new decision, and nothing is written
  await win.waitForTimeout(1100)
  outside('THEIRS 2')
  await edit()
  t.ok('second: the outside banner asks', await until(async () => /changed outside SciStage/.test(await banners())))
  lock(true)
  await win.getByRole('button', { name: 'Keep mine' }).click()
  t.ok('second: failing, with the banner', await until(async () => /SciStage cannot save this presentation/.test(await banners()), 5000))
  await win.waitForTimeout(1100)
  outside('THEIRS 3')
  const theirs3 = readFileSync(file, 'utf8')
  lock(false)
  t.ok('second: the outside banner is back', await until(async () => /changed outside SciStage/.test(await banners()) && !/cannot save/.test(await banners()), 15000), await banners())
  await win.waitForTimeout(1500)
  t.ok('second: nothing was written over their newer file', readFileSync(file, 'utf8') === theirs3)
  t.ok('second: what the person had decided about is not lost either', autos().some((v) => v.notes === 'THEIRS 2'))
  await win.screenshot({ path: join(outputDir, 'keepmine-second-change.png') })
  await win.getByRole('button', { name: 'Keep mine' }).click()
  t.ok('second: Keep mine now works at once', await until(async () => (await chip()) === 'Saved' && equations(read()) === eq0 + 3, 5000))
  t.ok('second: and their newest is kept too', autos().some((v) => v.notes === 'THEIRS 3'))

  // ---------- N3: a request that fails shows a note in the danger tone, with the status line's sentence
  lock(true)
  await s.menu('saveVersion')
  const note = win.locator('.ui-toasts .ui-toast.danger')
  t.ok('save version fails: a note in the danger tone', await until(() => note.isVisible()))
  t.equal('save version fails: the note and the status line say the same', await note.innerText(), await s.status())
  t.match('save version fails: in plain words', await s.status(), /^Could not save the version\. The folder cannot be written to\./)
  t.equal('save version fails: one message region holds it', await win.locator('.ui-toasts').count(), 1)
  await win.screenshot({ path: join(outputDir, 'keepmine-danger-note.png') })
  lock(false)

  // Save a copy into a place that cannot be written.
  const nowhere = join(library, 'Locked place')
  mkdirSync(nowhere)
  if (root) execFileSync('chattr', ['+i', nowhere]); else chmodSync(nowhere, 0o555)
  try {
    await s.stubSave(join(nowhere, 'A copy.scistage'))
    await s.menu('saveCopy')
    t.ok('save a copy fails: the note', await until(async () => /^Could not save the copy\. /.test(await note.innerText().catch(() => ''))), await note.innerText().catch(() => 'no note'))
    t.equal('save a copy fails: same as the status line', await note.innerText(), await s.status())
  } finally {
    if (root) execFileSync('chattr', ['-i', nowhere]); else chmodSync(nowhere, 0o755)
  }

  // "Load their version" that cannot keep ours first: stays a decision, and is said in both places.
  await win.waitForTimeout(1100)
  outside('THEIRS 4')
  await edit()
  t.ok('load theirs: the outside banner asks', await until(async () => /changed outside SciStage/.test(await banners())))
  lock(true)
  await win.getByRole('button', { name: 'Load their version' }).click()
  t.ok('load theirs fails: the note', await until(async () => /^Could not write the presentation\. /.test(await note.innerText().catch(() => ''))), await note.innerText().catch(() => 'no note'))
  t.equal('load theirs fails: same as the status line', await note.innerText(), await s.status())
  t.ok('load theirs fails: the decision is still open', /changed outside SciStage/.test(await banners()) && !/cannot save/.test(await banners()))
  lock(false)
  await win.getByRole('button', { name: 'Load their version' }).click()
  t.ok('load theirs: works once the folder can be written', await until(async () => (await chip()) === 'Saved' && /Loaded the changed presentation/.test(await s.status())), `chip ${await chip()} | status ${await s.status()} | banners ${await banners()}`)

  // W9.7: their version is damaged: a plain sentence in both places, the decision stays open, our work is kept.
  await win.waitForTimeout(1100)
  writeFileSync(file, '{ half a file')
  await edit()
  t.ok('damaged theirs: the outside banner asks', await until(async () => /changed outside SciStage/.test(await banners())))
  const eqShown = await win.locator('main.canvas .comp.type-latex').count()
  await win.getByRole('button', { name: 'Load their version' }).click()
  const SENTENCE = 'Their version cannot be opened. Its file is damaged. Keep yours instead.'
  t.ok('damaged theirs: the note is a plain sentence', await until(async () => (await note.innerText().catch(() => '')) === SENTENCE), await note.innerText().catch(() => 'no note'))
  t.equal('damaged theirs: same as the status line', await s.status(), SENTENCE)
  t.ok('damaged theirs: no parser words on the page', !/JSON|property name|position \d/.test(await win.evaluate(() => document.body.innerText)))
  t.ok('damaged theirs: the decision is still open and our work is on screen', /changed outside SciStage/.test(await banners()) && (await win.locator('main.canvas .comp.type-latex').count()) === eqShown)
  t.ok('damaged theirs: the log has the parser\'s words', /Their version cannot be opened: Not valid JSON/.test(logText()))
  await win.getByRole('button', { name: 'Keep mine' }).click()
  t.ok('damaged theirs: Keep mine writes ours', await until(async () => (await chip()) === 'Saved' && equations(read()) > 0), `chip ${await chip()}`)
} finally {
  lock(false)
}
t.equal('no errors on the page', s.errors, [])
await s.close()
t.finish()

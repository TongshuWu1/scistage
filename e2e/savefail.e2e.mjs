// W9.1 to W9.3: a save that fails is loud. The banner after the first retry fails too, plain words with the raw
// text under Details, one log line when a streak of failures starts and one when it ends, and a save call that
// does not answer at all is a failed save like any other.
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp, outputDir } from './helpers.mjs'

const t = checker('savefail')
const library = mkdtempSync(join(tmpdir(), 'scistage-savefail-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-savefail-'))
const until = async (fn, ms = 2500) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const s = await launchApp({}, { userData, library })
const { win } = s
await win.setViewportSize({ width: 1600, height: 900 })
const chip = () => win.locator('.topbar .ui-chip').innerText()
const banner = () => win.locator('.ui-banner').allInnerTexts().then((a) => a.join(' | '))
const logText = () => { const f = join(userData, 'logs', 'main.log'); return existsSync(f) ? readFileSync(f, 'utf8') : '' }
const count = (text, re) => (text.match(re) ?? []).length
const dir = join(library, 'Example presentation')
const file = join(dir, 'Example presentation.scistage')
t.ok('the sample is on disk', await until(() => existsSync(file), 5000))
t.ok('before: Saved, no banner', (await chip()) === 'Saved' && (await win.locator('.ui-banner').count()) === 0)
// Every save call is counted, so the checks below know that retries really happened while they looked.
await s.app.evaluate(({ ipcMain }) => {
  const real = ipcMain._invokeHandlers.get('pres:write')
  if (typeof real !== 'function') throw new Error('test: the pres:write handler was not found')
  globalThis.__writes = 0
  globalThis.__throwNext = false
  ipcMain.removeHandler('pres:write')
  ipcMain.handle('pres:write', (e, ...args) => {
    globalThis.__writes++
    if (globalThis.__throwNext) { globalThis.__throwNext = false; throw new Error('test: the save handler threw') }
    return real(e, ...args)
  })
})
const writes = () => s.app.evaluate(() => globalThis.__writes)
const latex = () => count(readFileSync(file, "utf8"), /"type":\s*"latex"/g)
const latex0 = latex()
const greyChip = await win.locator('.topbar .ui-chip').evaluate((e) => getComputedStyle(e).color)

// ---------- W9.2, reading: a picture that was picked but is no longer there (C2)
await s.stubOpen([join(library, 'pictures', 'robot arm.png')]); await s.menu('addImage')
t.ok('picked file is gone: plain words with its name, no path, no code', await until(async () => (await s.status()) === 'That file is no longer there: robot arm.png.', 4000), await s.status())
t.match('picked file is gone: the raw text is in the log', logText(), /Import failed: ENOENT: no such file or directory/)

// ---------- a single failure that the first retry fixes: chip only, never the banner
{
  const aside = dir + ' aside'
  cpSync(dir, aside, { recursive: true }); rmSync(dir, { recursive: true })
  await s.menu('addEquation'); await win.waitForTimeout(200); await win.keyboard.press('Escape')
  t.ok('one failure: Not saved', await until(async () => (await chip()) === 'Not saved', 4000))
  cpSync(aside, dir, { recursive: true }); rmSync(aside, { recursive: true })
}
let sawBanner = false
t.ok('one failure: saved at the first retry', await until(async () => { sawBanner ||= (await win.locator('.ui-banner').count()) > 0; return (await chip()) === 'Saved' }, 5000))
t.ok('one failure: the banner never showed', !sawBanner)
t.ok('one failure: no "Saved again" either', (await s.status()) !== 'Saved again', await s.status())

t.equal('one failure: the log has its start and its end', [count(logText(), /Saving the presentation failed: /g), count(logText(), /works again, after 1 failed try\b/g)], [1, 1])

// ---------- the folder goes away (a pulled USB stick): the chip at once, the banner when the first retry failed too
const moved = dir + ' moved'
cpSync(dir, moved, { recursive: true }); rmSync(dir, { recursive: true })
const t0 = Date.now()
await s.menu('addEquation'); await win.waitForTimeout(200); await win.keyboard.press('Escape')
t.ok('failed: the chip says Not saved', await until(async () => (await chip()) === 'Not saved', 4000))
const chipAt = Date.now()
t.equal('failed: no banner at the first failure', await banner(), '')
const colors = await win.evaluate(() => {
  const probe = document.createElement('span'); probe.style.color = 'var(--warning)'; document.body.append(probe)
  const warning = getComputedStyle(probe).color; probe.remove()
  return { warning, chip: getComputedStyle(document.querySelector('.topbar .ui-chip')).color }
})
t.equal('failed: the chip is in the warning colour', colors.chip, colors.warning)
t.ok('failed: that is not the grey of "Saved"', colors.chip !== greyChip, greyChip)
t.ok('failed: the banner comes after the first retry', await until(async () => /SciStage cannot save this presentation/.test(await banner()), 4000))
const bannerAfter = Date.now() - chipAt
t.ok('failed: about a second after the first failure', bannerAfter > 500 && bannerAfter < 2500, `${bannerAfter} ms`)
t.equal('failed: the banner text', await win.locator('.ui-banner .ui-banner-text').innerText(), 'SciStage cannot save this presentation. Your work is kept while the app stays open, and SciStage keeps trying.')
t.equal('failed: the banner buttons', await win.locator('.ui-banner button').allInnerTexts(), ['Save a copy…', 'Details'])
await win.screenshot({ path: join(outputDir, 'savefail-banner.png') })

// ---------- Details: the chip's box, with a plain sentence and the raw text folded away
await win.locator('.ui-banner').getByRole('button', { name: 'Details' }).click()
const body = () => win.locator('.ui-dialog-body').innerText()
t.match('details: the plain sentence', (await body()).replace(/\s+/g, ' '), /SciStage could not write the presentation’s file\. The folder is no longer there\. A drive may have been removed\. SciStage keeps trying\. Your work stays in this window meanwhile\./)
t.ok('details: no path and no error code in what is read first', !(await win.locator('.ui-dialog-body p').innerText()).includes(library) && !/ENOENT|EPERM/.test(await win.locator('.ui-dialog-body p').innerText()))
t.ok('details: the raw text is folded away', !(await win.locator('.save-details code').isVisible()))
await win.locator('.save-details summary').click()
t.match('details: the raw text is under Details', await win.locator('.save-details code').innerText(), /The folder of this presentation is gone: /)
await win.screenshot({ path: join(outputDir, 'savefail-details.png') })
t.equal('details: the buttons are as before', await win.locator('.ui-dialog-actions button').allInnerTexts(), ['Save a copy…', 'OK'])
await win.getByRole('button', { name: 'OK' }).click()
// The chip opens the same box.
await win.locator('.topbar .chip-button').click()
t.match('the chip opens the same box', await body(), /could not write/)
// With the keyboard alone (audit of PR 90, N1): Tab reaches Details, Enter opens it, Space closes it, focus stays in the box.
{
  const at = () => win.evaluate(() => { const e = document.activeElement; return e ? (e.tagName === 'SUMMARY' ? 'Details' : e.textContent.trim()) : '' })
  const walk = []
  for (let i = 0; i < 4; i++) { walk.push(await at()); await win.keyboard.press('Tab') }
  t.equal('keyboard: Tab walks OK, Details, Save a copy…, and round again', walk, ['OK', 'Details', 'Save a copy…', 'OK'])
  await win.keyboard.press('Tab')
  t.equal('keyboard: on Details', await at(), 'Details')
  t.ok('keyboard: closed to begin with', !(await win.locator('.save-details code').isVisible()))
  await win.keyboard.press('Enter')
  t.ok('keyboard: Enter opens Details', await win.locator('.save-details code').isVisible())
  await win.keyboard.press('Space')
  t.ok('keyboard: Space closes it again', await until(async () => !(await win.locator('.save-details code').isVisible())))
  t.ok('keyboard: the box is still open', await win.locator('.ui-dialog').isVisible())
}
await win.getByRole('button', { name: 'OK' }).click()

// ---------- through the retries the banner stays, the chip stays, and nothing under the banner moves
{
  const look = () => win.evaluate(() => ({
    banner: [...document.querySelectorAll('.ui-banner')].some((b) => b.textContent.includes('SciStage cannot save this presentation')),
    chip: document.querySelector('.topbar .ui-chip')?.textContent ?? '',
    top: Math.round(document.querySelector('main.canvas').getBoundingClientRect().top * 10) / 10
  }))
  const writes0 = await writes()
  const first = await look()
  const seen = { samples: 0, noBanner: 0, chips: new Set(), tops: new Set() }
  // The tries come 2 s and then 5 s apart from here on: long enough to see two of them.
  const end = Date.now() + 8200
  while (Date.now() < end) {
    const now = await look()
    seen.samples++
    if (!now.banner) seen.noBanner++
    seen.chips.add(now.chip)
    seen.tops.add(now.top)
    await new Promise((r) => setTimeout(r, 25))
  }
  const tries = (await writes()) - writes0
  t.ok('retries: at least two happened while looking', tries >= 2, `${tries} tries, ${seen.samples} looks`)
  t.ok('retries: looked often enough', seen.samples > 100, String(seen.samples))
  t.equal('retries: the banner was there every time', seen.noBanner, 0)
  t.equal('retries: the chip said Not saved every time', [...seen.chips], ['Not saved'])
  t.equal('retries: the top edge of the slide area never moved', [...seen.tops], [first.top])
  // The line screen readers hear (UI audit K6) says the problem once and holds it through the retries.
  t.equal('retries: screen readers were told Not saved', await win.locator('[data-save-live]').innerText(), 'Not saved')
}

// ---------- the log: one line for the streak, however many retries
const during = logText()
t.equal('log: one line when the failures start', count(during, /Saving the presentation failed: /g), 2)
t.match('log: it holds what the system said', during, /Saving the presentation failed: The folder of this presentation is gone/)
t.equal('log: nothing about an end yet', count(during, /works again/g), 1)

// ---------- the folder comes back: saved by itself, the banner leaves, the status line says so once
cpSync(moved, dir, { recursive: true })
t.ok('recovered: the chip says Saved', await until(async () => (await chip()) === 'Saved', 15000))
t.equal('recovered: the banner is gone', await banner(), '')
t.equal('recovered: screen readers are told Saved', await win.locator('[data-save-live]').innerText(), 'Saved')
t.equal('recovered: the status line', await s.status(), 'Saved again')
t.equal('recovered: both equations are in the file', latex(), latex0 + 2)
const after = logText()
t.equal('log: one line when it ends', count(after, /Saving the presentation works again, after \d+ failed tries/g), 1)
t.equal('log: no further start line', count(after, /Saving the presentation failed: /g), 2)
// A later ordinary save says nothing more.
await s.menu('addEquation'); await win.waitForTimeout(200); await win.keyboard.press('Escape')
t.ok('later: saved as usual', await until(async () => (await chip()) === 'Saved' && latex() === latex0 + 3, 5000))
t.equal('later: no banner', await banner(), '')
t.equal('later: the log has no new save lines', count(logText(), /Saving the presentation/g), 4)

// ---------- W9.3: the save call itself does not answer (the main process threw). Once, then it works.
const before = await writes()
await s.app.evaluate(() => { globalThis.__throwNext = true })
const states = []
const watch = setInterval(() => void chip().then((c) => { if (states.at(-1) !== c) states.push(c) }).catch(() => undefined), 40)
await s.menu('addEquation'); await win.waitForTimeout(200); await win.keyboard.press('Escape')
t.ok('rejected call: Not saved', await until(async () => (await chip()) === 'Not saved', 4000))
t.ok('rejected call: then Saved, by the retry', await until(async () => (await chip()) === 'Saved', 5000))
clearInterval(watch)
states.push(await chip())
t.ok('rejected call: the chip went Not saved, then Saved', states.indexOf('Not saved') >= 0 && states.lastIndexOf('Saved') > states.indexOf('Not saved'), states.join(' > '))
t.ok('rejected call: the handler was called again', (await writes()) - before >= 2)
t.ok('rejected call: the work is in the file', await until(() => latex() === latex0 + 4, 3000), String(latex() - latex0))
t.match('rejected call: it is in the log', logText(), /Saving the presentation failed: the save call did not answer: .*test: the save handler threw/)
t.equal('the only errors on the page are the rejected call', s.errors.filter((e) => !/the save call did not answer/.test(e)), [])

await s.close()
t.finish()

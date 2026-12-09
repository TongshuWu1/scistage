// Versions and milestones (spec T5): Ctrl+S saves a numbered version, the Versions panel,
// read-only preview, restore, milestones on Home, and a lost index.
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp, outputDir } from './helpers.mjs'

const t = checker('versions')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-verdata-'))
const until = async (fn, ms = 4000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
let s = await launchApp({}, { userData, library })
let { win } = s
const dir = join(library, 'Example presentation')
const file = join(dir, 'Example presentation.scistage')
const versions = join(dir, '.scistage', 'versions')
const index = () => JSON.parse(readFileSync(join(versions, 'index.json'), 'utf8'))
const manual = () => index().versions.filter((v) => v.kind === 'manual')
const chip = () => win.locator('.topbar .ui-chip').innerText()
const rows = () => win.locator('.versions .version-row').evaluateAll((els) => els.map((e) => e.dataset.version))
const typeText = async (text) => { await s.menu('addText'); await win.waitForSelector('.rt-mount .rt'); await win.waitForTimeout(300); await win.keyboard.type(text); await win.keyboard.press('Escape') }
const slideText = () => win.locator('main.canvas .canvas-stage').innerText()
const menuClick = (name) => win.getByRole('menuitem', { name, exact: true }).click()

// ---------- 4. Ctrl+S saves V1, with a description and a milestone
t.equal('before any version the chip says Saved', await chip(), 'Saved')
await win.keyboard.press('Control+s')
await win.waitForSelector('.saved-version')
t.match('a box says which version was saved', await win.locator('.saved-version-title').innerText(), /^Saved as V1$/)
t.ok('the version exists before anything is typed', existsSync(join(versions, 'v0001.json')) && manual().length === 1)
await win.keyboard.type('First full draft')
await win.locator('.saved-version .ui-check').click()
await win.locator('.saved-version input[aria-label="Milestone name"]').fill('Sent to advisor')
await win.keyboard.press('Enter')
t.ok('description and milestone are in index.json', await until(() => manual()[0].description === 'First full draft' && manual()[0].milestone?.name === 'Sent to advisor'))
t.equal('V1 is a whole copy of the file', readFileSync(join(versions, 'v0001.json'), 'utf8'), readFileSync(file, 'utf8'))
t.equal('index: number, author hook, next', [manual()[0].n, manual()[0].author, index().next], [1, '', 2])
t.equal('chip shows the version', await chip(), 'V1')
await win.keyboard.press('Control+s')
t.ok('nothing changed: only a short message', await until(async () => /No changes since V1/.test(await win.locator('.ui-toast').innerText())))
t.equal('nothing changed: no new version, no box', [manual().length, await win.locator('.saved-version').count()], [1, 0])

// ---------- a second version
await typeText('AFTER V1')
t.ok('chip shows there are changes since V1', await until(async () => (await chip()) === 'V1 · edited'))
await win.keyboard.press('Control+s'); await win.waitForSelector('.saved-version'); await win.keyboard.press('Escape')
t.ok('V2 saved without a description', await until(async () => manual().length === 2 && manual()[0].n === 2 && manual()[0].description === '' && (await chip()) === 'V2'))
t.ok('each version gets a small picture', await until(() => existsSync(join(versions, 'v0001.png')) && existsSync(join(versions, 'v0002.png')), 15000))

// ---------- the Versions panel
await win.locator('.topbar .chip-button').click()
await win.waitForSelector('.versions')
t.ok('panel: current, then versions newest first, then the automatic one from opening', await until(async () => (await rows()).join() === 'current,V2,V1,auto'))
t.match('panel: V1 row shows description and milestone', (await win.locator('.version-row[data-version="V1"]').innerText()).replace(/\s+/g, ' '), /V1 Sent to advisor First full draft \d+:\d\d [AP]M/)
t.match('panel: a version without a description says so', await win.locator('.version-row[data-version="V2"] .version-desc').innerText(), /No description/)
await win.getByRole('radio', { name: 'Milestones' }).click()
t.equal('panel: milestones only', await rows(), ['current', 'V1'])
await win.getByRole('radio', { name: 'Versions' }).click()
t.equal('panel: numbered versions only', await rows(), ['current', 'V2', 'V1'])
await win.getByRole('radio', { name: 'All' }).click()
await win.waitForTimeout(600)
await win.screenshot({ path: join(outputDir, 'versions-panel.png') })

// ---------- 6. preview is read-only
const working = readFileSync(file, 'utf8')
await win.locator('.version-row[data-version="V1"]').click()
t.ok('preview: a banner says what is shown', await until(async () => /^Viewing V1 from \w+ \d+, read-only\./.test(await win.locator('.ui-banner').innerText())))
t.ok('preview: the slide is as it was in V1', !(await slideText()).includes('AFTER V1'))
const count = await win.locator('main.canvas .comp').count()
await s.menu('addText'); await win.waitForTimeout(400); await win.keyboard.type('SHOULD NOT STICK'); await win.keyboard.press('Escape'); await s.menu('addEquation'); await win.waitForTimeout(1500)
t.equal('preview: an edit attempt does nothing', await win.locator('main.canvas .comp').count(), count)
t.ok('preview: the working copy on disk is untouched', readFileSync(file, 'utf8') === working)
await win.keyboard.press('Control+s'); await win.waitForTimeout(400)
t.equal('preview: Ctrl+S saves nothing', manual().length, 2)
await win.screenshot({ path: join(outputDir, 'versions-preview.png') })
await win.getByRole('button', { name: 'Back to current' }).click()
t.ok('back to current: the newer text is there again', await until(async () => (await slideText()).includes('AFTER V1') && (await win.locator('.ui-banner').count()) === 0))
t.ok('back to current: still saved, nothing rewritten', readFileSync(file, 'utf8') === working && (await chip()) === 'V2')

// ---------- 5. restore
await typeText('UNSAVED WORK')
await until(() => readFileSync(file, 'utf8').includes('UNSAVED WORK'))
await win.locator('.version-row[data-version="V1"]').click({ button: 'right' }); await menuClick('Restore this version')
t.ok('restore: the deck matches V1', await until(() => readFileSync(file, 'utf8') === readFileSync(join(versions, 'v0001.json'), 'utf8')))
t.ok('restore: the editor shows it', await until(async () => !(await slideText()).includes('AFTER V1')))
t.ok('restore: a new version on top, "restored from V1"', await until(() => manual().length === 3 && manual()[0].n === 3 && manual()[0].restoredFrom === 1))
t.match('restore: its row says so', await win.locator('.version-row[data-version="V3"] .version-desc').innerText(), /Restored from V1/)
const kept = index().versions.find((v) => v.reason === 'before restoring V1')
t.ok('restore: what was current is kept as an automatic version', !!kept && readFileSync(join(versions, kept.file), 'utf8').includes('UNSAVED WORK'))
t.ok('restore: V1 and V2 are still there, unchanged', readFileSync(join(versions, 'v0002.json'), 'utf8') === working)
t.ok('restore: chip and status', (await chip()) === 'V3' && /Restored V1 as V3/.test(await s.status()))

// ---------- milestones by the row menu; save a version as a new presentation
await win.locator('.version-row[data-version="V2"]').click({ button: 'right' }); await menuClick('Mark as milestone')
await win.locator('.ui-dialog input').fill('Defense rehearsal'); await win.getByRole('button', { name: 'Save', exact: true }).click()
t.ok('mark as milestone from the panel', await until(() => manual().find((v) => v.n === 2).milestone?.name === 'Defense rehearsal'))
await win.locator('.version-row[data-version="V2"]').click({ button: 'right' }); await menuClick('Edit description')
await win.locator('.ui-dialog input').fill('Added the closing remark'); await win.getByRole('button', { name: 'Save', exact: true }).click()
t.ok('edit description from the panel', await until(() => manual().find((v) => v.n === 2).description === 'Added the closing remark'))
await s.stubSave(join(library, 'From V2.scistage'))
await win.locator('.version-row[data-version="V2"]').click({ button: 'right' }); await menuClick('Save as new presentation…')
await win.getByRole('button', { name: 'Stay here' }).click()
t.ok('save as new: a presentation of its own, with that version and no history', readFileSync(join(library, 'From V2', 'From V2.scistage'), 'utf8').includes('AFTER V1') && !existsSync(join(library, 'From V2', '.scistage', 'versions')))

// ---------- Home shows the latest milestone, and opens it
await s.clickMenu(['File', 'Home']); await win.waitForSelector('.home')
t.ok('home: the card carries the latest milestone', await until(async () => (await win.locator('.home-card[data-name="Example presentation"] .home-flag').innerText()).trim() === 'Defense rehearsal'))
await win.waitForTimeout(600)
await win.screenshot({ path: join(outputDir, 'home-milestone.png') })
await win.locator('.home-card[data-name="Example presentation"]').click({ button: 'right' })
await win.getByRole('menuitem', { name: /Open milestone “Sent to advisor”/ }).click()
t.ok('home: a milestone opens as a read-only preview', await until(async () => /^Viewing V1 from/.test(await win.locator('.ui-banner').innerText()), 8000))
await win.getByRole('button', { name: 'Back to current' }).click()
// Up to v0.18.0 this could come back to an empty presentation, which autosave then wrote over the real one.
t.ok('home: back from that preview is the presentation itself', await until(async () => (await win.locator('.thumb').count()) === 3 && (await win.locator('.topbar .deck-title').innerText()).trim() === 'Example presentation'))
await win.waitForTimeout(1500)
t.equal('home: and the file on disk is untouched by it', [existsSync(file), existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).slides.length], [true, 3])

// ---------- a lost index is rebuilt from the files
const before = manual().map((v) => v.n)
await s.clickMenu(['File', 'Home']); await win.waitForSelector('.home'); await win.waitForTimeout(1500)
// This write failed once on GitHub (v0.17.1) because the folder was not there. If it happens again, say what is there instead.
if (!existsSync(versions)) console.log('  the versions folder is missing; the library holds:', JSON.stringify(readdirSync(library, { recursive: true }).slice(0, 120)), 'recent:', existsSync(join(userData, 'recent.json')) ? readFileSync(join(userData, 'recent.json'), 'utf8') : 'none')
writeFileSync(join(versions, 'index.json'), '{ this is not json')
await win.locator('.home-card[data-name="Example presentation"]').click(); await win.waitForSelector('.thumb')
await s.clickMenu(['File', 'Versions…']); await win.waitForSelector('.versions')
t.ok('broken index: the versions are listed again from their files', await until(async () => (await rows()).filter((r) => /^V/.test(r)).join() === 'V3,V2,V1'))
t.equal('broken index: the chip still knows the latest version', await chip(), 'V3')
await typeText('AFTER THE REBUILD'); await win.keyboard.press('Control+s'); await win.waitForSelector('.saved-version'); await win.keyboard.press('Escape')
t.ok('broken index: the next version continues the numbers', await until(() => manual().map((v) => v.n).join() === [4, ...before].join()))

// ---------- a version whose file is damaged (W9.7): a plain sentence, the parser's words go to the log
const v1 = join(versions, manual().find((v) => v.n === 1).file)
writeFileSync(v1, '{ x')
const workingNow = readFileSync(file, 'utf8')
await win.locator('.version-row[data-version="V1"]').click()
t.ok('damaged version: a plain sentence', await until(async () => (await s.status()) === 'This version cannot be opened. Its file is damaged.'), await s.status())
await win.locator('.version-row[data-version="V1"]').click({ button: 'right' }); await menuClick('Restore this version'); await win.waitForTimeout(500)
const pageText = await win.evaluate(() => document.body.innerText)
t.ok('damaged version: Restore says the same, and no parser words are on the page', pageText.includes('This version cannot be opened. Its file is damaged.') && !/JSON|property name|position \d/.test(pageText), await s.status())
t.ok('damaged version: nothing was changed', readFileSync(file, 'utf8') === workingNow)
const mainLog = join(userData, 'logs', 'main.log')
t.ok('damaged version: the log has the parser\'s words', existsSync(mainLog) && /This version cannot be opened: Not valid JSON/.test(readFileSync(mainLog, 'utf8')))

t.equal('no errors on the page', s.errors, [])
await s.close()
t.finish()

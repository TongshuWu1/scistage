// Spec H, the hardening round: the log, the shortcuts sheet (F1), About, spell-check, paste of a file copied in a
// file manager, resizing several objects at once, groups inside groups, and Relink for missing media.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checker, fixture, launchApp, outputDir } from './helpers.mjs'

const t = checker('hardening')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-userdata-'))
const s = await launchApp({}, { library, userData })
const { app, win } = s
const file = join(library, 'Example presentation', 'Example presentation.scistage')
const read = () => JSON.parse(readFileSync(file, 'utf8'))
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const wait = (ms) => win.waitForTimeout(ms)
const stage = () => win.locator('main.canvas .stage').first()
const at = async (x, y) => { const b = await stage().boundingBox(); return [b.x + (x / 1920) * b.width, b.y + (y / 1080) * b.height] }
const comps = () => read().slides[2].components
const all = (list = comps()) => list.flatMap((c) => (c.type === 'group' ? [c, ...all(c.children)] : [c]))
const byText = (text) => all().find((c) => JSON.stringify(c.props?.content ?? '').includes(text))
const draw = async (action, x1, y1, x2, y2, text) => {
  await s.menu(action); await wait(100)
  const a = await at(x1, y1); const b = await at(x2, y2)
  await win.mouse.move(...a); await win.mouse.down(); await win.mouse.move(...b, { steps: 5 }); await win.mouse.up()
  await win.keyboard.type(text, { delay: 40 }); await win.keyboard.press('Escape'); await wait(150)
  await until(() => !!byText(text))
}
const crumbs = () => win.locator('.status .breadcrumb').innerText().then((x) => x.replace(/\s+/g, ' ').trim()).catch(() => '')

// ---------- H3: the log
await win.evaluate(() => console.error('hardening-test: a page error for the log'))
const logFile = join(userData, 'logs', 'main.log')
t.ok('log: userData/logs/main.log is written', await until(() => existsSync(logFile)))
t.ok('log: a page error is in it, with the page it came from', await until(() => /\[editor\] hardening-test: a page error/.test(readFileSync(logFile, 'utf8'))))
t.match('log: it starts with the version', readFileSync(logFile, 'utf8'), /SciStage \d+\.\d+\.\d+ started/)
await app.evaluate(({ shell }) => { globalThis.__opened = []; shell.openPath = async (p) => (globalThis.__opened.push(p), '') })
await s.clickMenu(['Help', 'Open Log Folder'])
t.ok('Help > Open Log Folder opens userData/logs', await until(async () => (await app.evaluate(() => globalThis.__opened))[0] === join(userData, 'logs')))

// ---------- H6: shortcuts sheet, About, spell-check
await win.keyboard.press('F1')
t.ok('F1 opens the shortcuts sheet', await until(() => win.locator('.help-sheet').isVisible()))
t.ok('the sheet lists groups from the shortcut table', (await win.locator('.help-group').count()) >= 8)
t.match('the sheet shows Undo with Ctrl+Z', await win.locator('[data-shortcut="undo"]').innerText(), /Undo\s+Ctrl\s*Z/)
await win.screenshot({ path: join(outputDir, 'hardening-shortcuts.png') })
t.ok('the sheet scrolls as one area, with nothing cut off sideways', await win.locator('.help-groups').evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight > el.clientHeight))
t.ok('the search field has the keyboard, not the dialog', await win.evaluate(() => document.activeElement?.classList.contains('help-search')))
await win.locator('.help-groups').evaluate((el) => { el.scrollTop = el.scrollHeight })
await win.screenshot({ path: join(outputDir, 'hardening-shortcuts-end.png') })
{
  // Five keys do not fit beside "Next step or slide": they go on a line of their own, and the words stay on one line.
  const row = win.locator('[data-shortcut="show.next"]')
  const [dt, dd] = [await row.locator('dt').boundingBox(), await row.locator('dd').boundingBox()]
  t.ok('a long list of keys goes under its label', dd.y >= dt.y + dt.height - 1 && dt.height < 24, JSON.stringify({ dt, dd }))
}
await win.locator('.help-search').fill('group')
t.equal('searching narrows the list', await win.locator('.help-row').evaluateAll((rows) => rows.map((r) => r.dataset.shortcut)), ['group', 'ungroup', 'escape', 'mouse.enter'])
await win.keyboard.press('Escape')
t.ok('Esc closes the sheet', await until(async () => (await win.locator('.help-sheet').count()) === 0))
t.equal('menu shortcuts come from the same table', await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((i) => i.label.replace('&', '') === 'Arrange').submenu.items.find((i) => i.label === 'Bring to Front').accelerator), 'CmdOrCtrl+Shift+]')

await s.clickMenu(['Help', 'About SciStage'])
t.ok('About opens', await until(() => win.locator('.about-sheet').isVisible()))
t.ok('About shows the version', await until(async () => /Version \d+\.\d+\.\d+/.test(await win.locator('.about-version').innerText())))
t.equal('About: Close has the keyboard, not the dialog', await win.evaluate(() => document.activeElement?.textContent), 'Close')
t.ok('About lists the libraries', await until(async () => (await win.locator('.about-libraries li').count()) > 20))
await win.screenshot({ path: join(outputDir, 'hardening-about.png') })
// "Download updates automatically": on by default, saved in settings.json when turned off and on again.
const autoSwitch = win.locator('.about-updates input[role="switch"]')
const settingsAuto = () => { try { return JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')).autoUpdate } catch { return undefined } }
t.ok('About: "Download updates automatically" is on by default', await until(async () => (await win.locator('.about-updates').innerText()).includes('Download updates automatically') && (await autoSwitch.isChecked())))
t.match('About: it says when they install', await win.locator('.about-updates .about-hint').innerText(), /^SciStage installs them when you quit\.$/)
await win.locator('.about-updates .ui-toggle').click()
t.ok('turning it off is saved', await until(() => settingsAuto() === false))
t.equal('main reads it off', await win.evaluate(() => window.scistage.getAutoUpdate()), false)
await win.locator('.about-updates .ui-toggle').click()
t.ok('turning it on again is saved', await until(() => settingsAuto() === true))
await win.locator('.about-sheet').screenshot({ path: join(outputDir, 'about-auto-update.png') })
await win.locator('.about-licence', { hasText: 'OFL-1.1' }).first().click()
t.match('a licence text opens', await win.locator('.about-text pre').innerText(), /SIL OPEN FONT LICENSE/i)
await win.locator('.ui-dialog-actions button', { hasText: 'Back' }).click()
await win.locator('.about-licence', { hasText: 'Show all license texts' }).click()
t.match('all library licence texts', await win.locator('.about-text pre').innerText(), /react[\s\S]*MIT/)
t.ok('the keyboard is in the dialog once the text shows', await win.evaluate(() => !!document.activeElement?.closest('.about-sheet')))
await win.keyboard.press('Escape')
t.ok('Esc closes About', await until(async () => (await win.locator('.about-sheet').count()) === 0))

t.equal('spell-check: English (US)', await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => /index\.html$|^http[^?]*$/.test(w.webContents.getURL())).webContents.session.getSpellCheckerLanguages()), ['en-US'])

// ---------- shapes to work with on slide 3
await win.locator('.thumb').nth(2).click(); await wait(200)
await draw('addRect', 200, 560, 500, 760, 'Alpha')
await draw('addRect', 600, 560, 900, 760, 'Beta')
await draw('addEllipse', 1100, 560, 1400, 860, 'Gamma')
await win.keyboard.press('Escape')

// The text box editor checks spelling.
await win.mouse.dblclick(...(await at(350, 660))); await win.waitForSelector('main.canvas .rt-mount .rt')
t.equal('spell-check is on in text boxes', await win.locator('main.canvas .rt-mount .rt').getAttribute('spellcheck'), 'true')
await win.keyboard.press('Escape'); await win.keyboard.press('Escape'); await wait(150)

// ---------- H4.2: resize handles on a multi-selection
await win.mouse.click(...(await at(750, 600)))
await win.keyboard.down('Shift'); await win.mouse.click(...(await at(1250, 600))); await win.keyboard.up('Shift'); await wait(100)
t.equal('two selected: one box with eight handles around both', [await win.locator('[data-testid="together-box"]').count(), await win.locator('[data-testid="together-box"] .handle').count()], [1, 8])
await win.screenshot({ path: join(outputDir, 'hardening-multi-resize.png') })
{
  const b0 = byText('Beta').layout, g0 = byText('Gamma').layout
  const box = await win.locator('[data-testid="together-box"] .h-e').boundingBox()
  const from = [box.x + box.width / 2, box.y + box.height / 2]
  const scale = (await stage().boundingBox()).width / 1920
  await win.mouse.move(...from); await win.mouse.down(); await win.mouse.move(from[0] + 200 * scale, from[1], { steps: 6 }); await win.mouse.up()
  // The box was 600..1400 (800 wide); dragging its right side 200 px makes it 1000 wide: everything scales by 1.25 from x = 600.
  t.ok('resize together: both objects stretch about the box', await until(() => Math.abs(byText('Gamma').layout.w - g0.w * 1.25) < 2 && Math.abs(byText('Beta').layout.w - b0.w * 1.25) < 2))
  t.equal('resize together: the left side stays, heights unchanged', [byText('Beta').layout.x, byText('Beta').layout.h, byText('Gamma').layout.h], [b0.x, b0.h, g0.h])
  t.ok('resize together: Gamma keeps its place in the box', Math.abs(byText('Gamma').layout.x - (600 + (g0.x - 600) * 1.25)) < 2)
  t.match('resize together: one undo step', await win.locator('.toolbar button[aria-label^="Undo"]').getAttribute('aria-label'), /Undo: Resize/)
  await win.keyboard.press('Control+z')
  t.ok('undo puts both back', await until(() => byText('Gamma').layout.w === g0.w && byText('Beta').layout.w === b0.w))
}

// ---------- H4.3: groups inside groups
// Alpha + Beta → inner group; inner group + Gamma → outer group.
await win.mouse.click(...(await at(350, 600)))
await win.keyboard.down('Shift'); await win.mouse.click(...(await at(750, 600))); await win.keyboard.up('Shift')
await win.keyboard.press('Control+g')
await until(() => comps().some((c) => c.type === 'group' && c.children.some((k) => JSON.stringify(k).includes('Alpha'))))
await win.keyboard.down('Shift'); await win.mouse.click(...(await at(1250, 600))); await win.keyboard.up('Shift')
await win.keyboard.press('Control+g')
const outer = () => comps().find((c) => c.type === 'group' && c.children.some((k) => k.type === 'group'))
t.ok('a group inside a group', await until(() => !!outer()))
await win.keyboard.press('Escape'); await wait(100)

await win.mouse.dblclick(...(await at(350, 600))); await wait(150)
t.match('double-click enters the outer group', await crumbs(), /^Slide 3 › Group \d+$/)
await win.mouse.dblclick(...(await at(350, 600))); await wait(150)
t.match('double-click again enters the group within it', await crumbs(), /^Slide 3 › Group \d+ › Group \d+$/)
await win.screenshot({ path: join(outputDir, 'hardening-nested-group.png') })
t.equal('inside the inner group, Alpha is selected', await win.locator('main.canvas .overlay .selection.handles').count(), 1)
{
  const x0 = byText('Alpha').layout.x
  const onSlide0 = outer().layout.x + outer().children.find((k) => k.type === 'group').layout.x + x0
  await win.keyboard.press('ArrowRight')
  await until(() => {
    const o = outer(); const inner = o.children.find((k) => k.type === 'group')
    return o.layout.x + inner.layout.x + inner.children.find((k) => JSON.stringify(k).includes('Alpha')).layout.x === onSlide0 + 10
  })
  const o = outer(); const inner = o.children.find((k) => k.type === 'group')
  t.equal('nudging inside the inner group moves Alpha 10 px on the slide', o.layout.x + inner.layout.x + inner.children.find((k) => JSON.stringify(k).includes('Alpha')).layout.x, onSlide0 + 10)
}
t.ok('the Objects list unfolds both groups', await (async () => {
  await win.locator('.left-head button', { hasText: 'Objects' }).click(); await wait(150)
  const r = await win.locator('.objects-list .object-row[aria-level="3"]').count()
  await win.locator('.left-head button', { hasText: 'Slides' }).click()
  return r === 2
})())
await win.keyboard.press('Escape'); await wait(100)
t.match('Esc goes up one level', await crumbs(), /^Slide 3 › Group \d+$/)
await win.keyboard.press('Escape'); await wait(100)
t.equal('Esc again leaves the groups', await win.locator('.status .breadcrumb').count(), 0)
// Two levels down again. Each double-click waits for its level: sent back to back, the second one can arrive
// before the app has entered the first group and then reads as more clicks on the same level.
await win.mouse.dblclick(...(await at(350, 600))); await until(async () => /^Slide 3 › Group \d+$/.test(await crumbs()))
await win.mouse.dblclick(...(await at(350, 600))); await until(async () => /› Group \d+ › Group \d+$/.test(await crumbs()))
await win.locator('.status .breadcrumb button', { hasText: 'Slide 3' }).click(); await wait(100)
t.equal('the breadcrumb goes straight back to the slide', await win.locator('.status .breadcrumb').count(), 0)

// ---------- H4.1: paste a file copied in a file manager (the clipboard holds its address as text/uri-list)
await win.keyboard.press('Escape')
const before = all().filter((c) => c.type === 'image').length
await app.evaluate(async ({ clipboard, ClipboardItem }, url) => {
  await clipboard.write([new ClipboardItem({ 'text/uri-list': url + '\r\n' })])
}, pathToFileURL(fixture('photo.png')).href)
await win.locator('main.canvas').click({ position: { x: 5, y: 5 } }).catch(() => undefined)
await win.evaluate(() => document.addEventListener('paste', (e) => { window.__pasteFiles = e.clipboardData?.files.length ?? -1 }, { capture: true, once: true }))
await win.keyboard.press('Control+v')
t.ok('Ctrl+V inserts a picture file copied in a file manager', await until(() => all().filter((c) => c.type === 'image').length === before + 1, 8000))
// Which way it came: with the paste event (files), or read by the main process from text/uri-list. Both are supported.
console.log(`  (info) the paste event carried ${await win.evaluate(() => window.__pasteFiles)} file(s)`)
// Edit > Paste in the menu bar has no paste event: the main process reads the file's address itself.
await s.menu('paste')
t.ok('Edit > Paste inserts it too', await until(() => all().filter((c) => c.type === 'image').length === before + 2, 8000))
// A copied file that is not a picture or video gets a message.
await app.evaluate(async ({ clipboard, ClipboardItem }, url) => {
  await clipboard.write([new ClipboardItem({ 'text/uri-list': url + '\r\n' })])
}, pathToFileURL(fixture('../hardening.e2e.mjs')).href)
await win.keyboard.press('Control+v')
t.match('a copied file of another kind: a message', await until(async () => /Only pictures|Only images/.test(await s.status())) ? await s.status() : await s.status(), /Only (pictures|images)/)

// ---------- H4.4: missing media and Relink
const image = () => all().find((c) => c.type === 'image')
const src = image().props.src
await win.keyboard.press('Escape')
await s.menu('home'); await win.waitForSelector('.home')
rmSync(join(library, 'Example presentation', src))
await s.stubOpen([file]); await s.menu('open'); await win.waitForSelector('.thumb')
t.ok('opening: one bar says a file is missing', await until(async () => /1 media file is missing/.test(await win.locator('.ui-banner').innerText().catch(() => ''))))
await win.screenshot({ path: join(outputDir, 'hardening-missing-bar.png') })
await win.locator('.ui-banner button', { hasText: 'Show' }).click(); await wait(200)
t.ok('Show goes to the slide and shows the placeholder with Relink…', await until(() => win.locator('main.canvas .relink-overlay').first().isVisible()))
t.equal('the thumbnails have no Relink button', await win.locator('.slides .relink-overlay, .slides .relink-button').count(), 0)
await win.screenshot({ path: join(outputDir, 'hardening-relink.png') })
await s.stubOpen([fixture('shot.png')])
await win.locator('main.canvas .relink-overlay').last().click()
t.ok('Relink points every picture that used the file at the new one', await until(() => all().filter((c) => c.type === 'image').every((c) => /shot\.png$/.test(c.props.src))))
t.ok('the new file is in assets/', existsSync(join(library, 'Example presentation', image().props.src)))
t.equal('the bar is gone', await win.locator('.ui-banner', { hasText: 'missing' }).count(), 0)
t.match('Relink is one undo step', await win.locator('.toolbar button[aria-label^="Undo"]').getAttribute('aria-label'), /Undo: Relink/)
t.equal('nothing was deleted from assets/', readdirSync(join(library, 'Example presentation', 'assets')).length >= 1, true)

t.equal('no page errors', s.errors.filter((e) => !e.includes('hardening-test') && !/Failed to load resource/.test(e)), [])
await s.close()
t.finish()

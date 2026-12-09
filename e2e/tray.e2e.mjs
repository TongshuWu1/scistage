// SciStage in the tray (spec M4). Xvfb has no tray to click, so the test drives the same functions the tray icon
// and its menu call (globalThis.__scistageTray in the main process) and checks the window's state, the pipe and the
// file on disk. What only Windows can prove: the icon itself, the notification, real throttling while hidden for
// minutes, and shutdown or sign-out.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp, outputDir, root } from './helpers.mjs'

const t = checker('tray')
const electronPath = createRequire(import.meta.url)('electron')
const textOf = (r) => r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n')
const until = async (fn, ms = 6000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 100))
  }
}
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
/** A fresh settings folder; AI access and the tray setting on unless told otherwise (the tray default is off on Linux). */
function settingsDir(settings = { aiAccess: true, keepInTray: true }) {
  const d = mkdtempSync(join(tmpdir(), 'scistage-userdata-'))
  mkdirSync(d, { recursive: true })
  writeFileSync(join(d, 'settings.json'), JSON.stringify(settings))
  return d
}
const exited = (app) => new Promise((r) => app.process().once('exit', () => r(true)))
const visible = (app) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => /(index\.html|^http[^?]*)$/.test(w.webContents.getURL()))?.isVisible() ?? null)
const tray = (app, fn) => app.evaluate((_e, f) => {
  const s = globalThis.__scistageTray
  return f === 'labels' ? s.labels() : f === 'notices' ? s.notices : f === 'hidden' ? s.hidden() : s[f]()
}, fn)

// ---- 1. tray mode on: X hides, the pipe keeps working, the way back, Undo all, the quit -------------------------
{
  const userData = settingsDir()
  const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
  const s = await launchApp({ SCISTAGE_AI_CONSENT_MS: '4000' }, { library, userData })
  const { app, win } = s
  const file = join(library, 'Example presentation', 'Example presentation.scistage')
  const onDisk = () => JSON.parse(readFileSync(file, 'utf8'))
  const mcpDir = join(userData, 'mcp')
  const transport = new StdioClientTransport({ command: electronPath, args: [join(root, 'resources', 'mcp', 'scistage-mcp.js')], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SCISTAGE_MCP_DIR: mcpDir }, stderr: 'inherit' })
  const client = new Client({ name: 'scistage-e2e', version: '1.0.0' })
  await client.connect(transport)
  const call = (name, args = {}) => client.callTool({ name, arguments: args })

  t.equal('R1/R2: the tray icon is there while the window is visible', await until(async () => (await tray(app, 'labels'))?.[0] === 'Open SciStage'), true)
  // The status line follows the connection (the bridge says hello in its own time).
  await until(async () => (await tray(app, 'labels'))[1] === 'An AI app is connected')
  t.equal('menu: open, status, separator, quit', await tray(app, 'labels'), ['Open SciStage', 'An AI app is connected', '', 'Quit SciStage'])

  // The switch in Connect an AI app (section 3), on by default, shown only while AI access is on.
  await s.menu('aiConnect')
  await win.waitForSelector('.ai-connect')
  const sw = win.locator('.ai-tray input[role=switch]')
  t.ok('the tray switch is in Connect an AI app, on', await until(() => sw.isChecked(), 4000))
  await win.locator('.ai-connect').screenshot({ path: join(outputDir, 'm4-connect-tray-switch.png') })
  await win.screenshot({ path: join(outputDir, 'm4-connect-dialog.png') })
  await win.getByRole('button', { name: 'Done' }).click()

  // R4: an open text box is committed and written before the window hides.
  await win.locator('.thumb').nth(1).click()
  await s.menu('addText')
  await win.waitForSelector('.rt.ProseMirror[contenteditable=true]', { timeout: 4000 }).catch(() => undefined)
  await win.keyboard.type('Written before the tray')
  const deckAtHide = async () => onDisk().slides
  await s.closeWindow()
  t.ok('R2: X hides the window', await until(async () => (await visible(app)) === false))
  t.ok('R2: the app keeps running', !app.process().killed && app.process().exitCode === null)
  t.ok('R4: the open text was written before the hide', readFileSync(file, 'utf8').includes('Written before the tray'))
  t.equal('R10: the first hide says where SciStage went, once', await tray(app, 'notices'), ['SciStage is still running so Claude can keep working. Click the tray icon to open it, right-click to quit.'])
  const atHide = await deckAtHide()

  // R2: the pipe keeps working while hidden; R9: the change is counted.
  const deck = JSON.parse(textOf(await call('get_deck')))
  const slideId = deck.slides[1].id
  const r = await call('add_image', { slideId, data: PNG, mime: 'image/png', name: 'in the tray' })
  t.ok('R2: a tool call while hidden works', !r.isError, textOf(r))
  t.ok('R2: …and reaches disk', await until(() => onDisk().slides[1].components.some((c) => c.name === 'in the tray'), 6000))
  t.ok('R9: the tray menu counts it', await until(async () => (await tray(app, 'labels')).includes('1 change while in the tray')))

  // R5: a second start shows the same window with the same presentation; no second copy stays.
  const second = spawn(electronPath, [root, '--no-sandbox', `--user-data-dir=${userData}`], { env: { ...process.env, SCISTAGE_LIBRARY_DIR: library }, stdio: 'ignore' })
  const secondExit = await new Promise((res) => { second.once('exit', (code) => res(code)); setTimeout(() => res('still running'), 15000) })
  t.ok('R5: the second start ends at once', secondExit !== 'still running', String(secondExit))
  t.ok('R5: …and the window is back', await until(async () => (await visible(app)) === true))
  t.equal('R5: the same presentation', await s.title(), 'Example presentation — SciStage')

  // R9: the toast on return, Undo all as one step, Redo brings it back.
  const toast = win.locator('.ai-tray-return')
  t.ok('R9: a toast says what changed', await until(() => toast.isVisible()))
  t.equal('R9: its words', (await toast.innerText()).split('\n')[0], 'Claude made 1 change while SciStage was in the tray')
  t.equal('R9: the count resets on show', (await tray(app, 'labels')).includes('1 change while in the tray'), false)
  await win.screenshot({ path: join(outputDir, 'm4-back-from-tray.png') })
  await toast.getByRole('button', { name: 'Undo all' }).click()
  t.ok('R9: Undo all restores the deck from the hide exactly (saved file)', await until(() => JSON.stringify(onDisk().slides) === JSON.stringify(atHide), 6000))
  await s.menu('undo')
  t.ok('R9: Undo all is one step: one Undo brings the changes back', await until(() => onDisk().slides[1].components.some((c) => c.name === 'in the tray'), 6000))

  // The note closes itself at the person's own first change (from then on Undo all would take their work too).
  await s.closeWindow()
  await until(async () => (await visible(app)) === false)
  const r2 = await call('add_image', { slideId, data: PNG, mime: 'image/png', name: 'second tray change' })
  t.ok('a second change while hidden', !r2.isError, textOf(r2))
  await tray(app, 'open')
  t.ok('the note is back, with Undo all', await until(async () => (await toast.isVisible()) && (await toast.getByRole('button', { name: 'Undo all' }).isVisible())))
  await s.menu('addSlide')
  t.ok("the person's own change closes the note", await until(async () => !(await toast.isVisible())))

  // Claude changes something while hidden, then takes it back with its undo tool: undo goes back through the
  // history, so the deck on return is the very one from the hide, and the note says so.
  await s.closeWindow()
  await until(async () => (await visible(app)) === false)
  const r3 = await call('add_image', { slideId, data: PNG, mime: 'image/png', name: 'undone in the tray' })
  const u = await call('undo')
  t.ok('in the tray: Claude changes, then undoes its change', !r3.isError && !u.isError && JSON.parse(u.content[0].text).undone === 'add picture undone in the tray', textOf(u))
  await tray(app, 'open')
  t.ok('back: the note says the presentation is as it was before', await until(async () => (await toast.isVisible()) && /The presentation is as it was before\./.test(await toast.innerText())), await toast.innerText().catch(() => ''))

  // R8: a question that needs the person brings the window back.
  const figures = mkdtempSync(join(tmpdir(), 'scistage-figures-'))
  writeFileSync(join(figures, 'fig.png'), Buffer.from(PNG, 'base64'))
  await s.closeWindow()
  await until(async () => (await visible(app)) === false)
  t.equal('a second hide: no second notice', (await tray(app, 'notices')).length, 1)
  const asking = call('add_image', { slideId, path: join(figures, 'fig.png') })
  t.ok('R8: the folder question shows the window', await until(async () => (await visible(app)) === true && (await win.locator('.ai-consent').isVisible())))
  await asking

  // R6: Quit from the tray really quits: the pipe closes and connection.json goes.
  t.ok('connection.json is there while running', existsSync(join(mcpDir, 'connection.json')))
  const gone = exited(app)
  await tray(app, 'quit').catch(() => undefined)
  t.ok('R6: Quit SciStage ends the app', await Promise.race([gone, new Promise((r) => setTimeout(() => r(false), 10000))]))
  t.ok('R6: …and removes connection.json', !existsSync(join(mcpDir, 'connection.json')))
  await client.close().catch(() => undefined)
}

// ---- 1b. Quit from the tray while the last save fails: the question is shown, nothing quits unseen -------------
{
  const userData = settingsDir()
  const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
  const s = await launchApp({}, { library, userData })
  const { app, win } = s
  await win.locator('.thumb').nth(1).click()
  const deckDir = join(library, 'Example presentation')
  // The presentation's folder goes away, so the next write fails (as in home.e2e).
  cpSync(deckDir, deckDir + ' moved', { recursive: true })
  rmSync(deckDir, { recursive: true })
  await s.menu('addEquation')
  await win.keyboard.press('Escape')
  // The write fails once while the window is in view (the page's own warning brings a hidden window back only at
  // the FIRST failure), so what follows tests the quit path alone.
  t.ok('the write fails: Not saved', await until(async () => (await win.locator('.status, .topbar').first().innerText()).includes('Not saved') || (await win.getByText('Not saved').count()) > 0, 6000))
  // Straight to the tray (no handshake), one more change, then Quit from the tray menu.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => /(index\.html|^http[^?]*)$/.test(w.webContents.getURL())).hide())
  await s.menu('addSlide')
  await tray(app, 'quit').catch(() => undefined)
  t.ok('tray Quit with a failing save: the window comes back with the question', await until(async () => (await visible(app)) === true && /aren.t saved/.test(await win.locator('.ui-dialog').innerText()), 8000))
  t.ok('…and SciStage is still running', app.process().exitCode === null)
  const gone = exited(app)
  await win.getByRole('button', { name: 'Close anyway' }).click()
  t.ok('Close anyway then quits', await Promise.race([gone, new Promise((r) => setTimeout(() => r(false), 10000))]))
}

// ---- 2. AI access off: X quits as before (R1) ------------------------------------------------------------------
{
  const s = await launchApp({}, { userData: settingsDir({}) })
  t.equal('R1: AI access off, no tray icon', await s.app.evaluate(() => globalThis.__scistageTray.labels()), null)
  const gone = exited(s.app)
  await s.closeWindow()
  t.ok('R1: AI access off, X quits', await Promise.race([gone, new Promise((r) => setTimeout(() => r(false), 10000))]))
}

// ---- 2b. no stored tray choice: on by default on Windows, off on Linux (many Linux desktops show no tray) ---------
{
  const s = await launchApp({}, { userData: settingsDir({ aiAccess: true }) })
  const linux = process.platform === 'linux'
  t.equal(`default: tray mode ${linux ? 'off on Linux' : 'on'}`, (await s.app.evaluate(() => globalThis.__scistageTray.labels())) !== null, !linux)
  if (linux) {
    await s.menu('aiConnect')
    const hint = s.win.locator('.ai-tray .ai-hint')
    t.ok('Linux: Connect an AI app shows the tray switch', await until(() => hint.isVisible(), 6000))
    t.equal('Linux: the tray switch is off', await s.win.locator('.ai-tray input[role=switch]').isChecked(), false)
    t.ok('Linux: the switch says it needs a tray', (await hint.innerText()).includes('Needs a desktop that shows tray icons.'))
    await s.win.getByRole('button', { name: 'Done' }).click()
    const gone = exited(s.app)
    await s.closeWindow()
    t.ok('Linux default: X quits', await Promise.race([gone, new Promise((r) => setTimeout(() => r(false), 10000))]))
  } else await s.app.close()
}

// ---- 3. the tray setting off: X quits; R1 is live: switching AI access off removes the icon ----------------------
{
  const s = await launchApp({}, { userData: settingsDir() })
  t.ok('tray mode: icon present', (await s.app.evaluate(() => globalThis.__scistageTray.labels())) !== null)
  await s.win.evaluate(() => window.scistage.mcpSetKeepInTray(false))
  t.ok('R1 live: the tray switch off removes the icon', await until(async () => (await s.app.evaluate(() => globalThis.__scistageTray.labels())) === null))
  await s.win.evaluate(() => window.scistage.mcpSetKeepInTray(true))
  t.ok('…and on brings it back', await until(async () => (await s.app.evaluate(() => globalThis.__scistageTray.labels())) !== null))
  await s.win.evaluate(() => window.scistage.mcpSetEnabled(false))
  t.ok('R1 live: AI access off removes the icon', await until(async () => (await s.app.evaluate(() => globalThis.__scistageTray.labels())) === null))
  const gone = exited(s.app)
  await s.closeWindow()
  t.ok('…and X quits again', await Promise.race([gone, new Promise((r) => setTimeout(() => r(false), 10000))]))
}

// ---- 4. R7: X during a slide show is as before; "Restart to update" is not swallowed by the hide (R6) -------------
{
  const s = await launchApp({}, { userData: settingsDir() })
  await s.menu('present')
  t.ok('a show is running', await until(() => s.win.locator('.presenter').isVisible(), 8000))
  const gone = exited(s.app)
  await s.closeWindow()
  t.ok('R7: X during a show quits as before (no hide)', await Promise.race([gone, new Promise((r) => setTimeout(() => r(false), 10000))]))
}
{
  const s = await launchApp({}, { userData: settingsDir() })
  // The page's "Restart to update": the last changes are written, then the installer takes over. In this test there
  // is no downloaded update, so the installer does nothing; what matters is that the window is not hidden instead.
  await s.win.evaluate(() => window.scistage.installUpdate())
  await new Promise((r) => setTimeout(r, 1500))
  t.equal('R6: Restart to update is not swallowed by the hide', await s.app.evaluate(() => globalThis.__scistageTray.hidden()), false)
  const gone = exited(s.app)
  await s.closeWindow()
  t.ok('R6: after Restart to update, a close is a real quit', await Promise.race([gone, new Promise((r) => setTimeout(() => r(false), 10000))]))
}

t.finish()

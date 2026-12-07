// Shared pieces for the end-to-end tests: they start the real app with playwright-core and drive it like a user.
import { _electron as electron, chromium } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = join(dirname(fileURLToPath(import.meta.url)), '..')
export const fixture = (name) => join(root, 'e2e', 'fixtures', name)
export const outputDir = join(root, 'e2e', 'output')
mkdirSync(outputDir, { recursive: true })

/**
 * Start SciStage. By default the built app in out/ (run `npm run build` first);
 * set SCISTAGE_APP to a packaged executable to test that instead.
 */
export async function launchApp(env = {}, { userData } = {}) {
  const packed = process.env.SCISTAGE_APP
  // A fresh settings folder for every start, so tests never see each other's (or a person's) settings.
  const data = `--user-data-dir=${userData ?? mkdtempSync(join(tmpdir(), 'scistage-userdata-'))}`
  const electronPath = createRequire(import.meta.url)('electron')
  const app = await electron.launch(
    packed
      ? { executablePath: packed, args: ['--no-sandbox', data], env: { ...process.env, ...env } }
      : { executablePath: electronPath, args: [root, '--no-sandbox', data], cwd: root, env: { ...process.env, ...env } }
  )
  const win = await app.firstWindow()
  const errors = []
  win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('dialog', (d) => d.accept())
  await win.setViewportSize({ width: 1440, height: 880 })
  await win.waitForSelector('.thumb')
  return {
    app,
    win,
    errors,
    /** What a click on a menu item does. */
    menu: (action) => app.evaluate(({ BrowserWindow }, a) => BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('mode='))?.webContents.send('menu:action', a), action),
    /** The next "Open" dialogs answer with these paths. */
    stubOpen: (paths) => app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: p }) }, paths),
    /** The next "Save" dialogs answer with this path. */
    stubSave: (path) => app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, path),
    /** Message boxes answer with this button, and what they asked is kept for `asked()`. */
    stubMessageBox: (response) => app.evaluate(({ dialog }, r) => { globalThis.__asked = []; dialog.showMessageBox = async (_w, o) => { globalThis.__asked.push({ message: o.message, buttons: o.buttons }); return { response: r } } }, response),
    asked: () => app.evaluate(() => globalThis.__asked ?? []),
    /** The colour [r, g, b] of some pixels of a picture file, and its size. Read by the app itself, so no extra library is needed. */
    pixels: (file, points) =>
      app.evaluate(({ nativeImage }, { file, points }) => {
        const img = nativeImage.createFromPath(file)
        const { width, height } = img.getSize()
        const bmp = img.toBitmap() // BGRA
        return { width, height, colors: points.map(([x, y]) => { const i = (y * width + x) * 4; return [bmp[i + 2], bmp[i + 1], bmp[i]] }) }
      }, { file, points }),
    /** Click an item of the app's menu bar, by its labels, such as ['View', 'Appearance', 'Dark']. */
    clickMenu: (path) =>
      app.evaluate(({ Menu }, path) => {
        let items = Menu.getApplicationMenu()?.items ?? []
        let found = null
        for (const label of path) {
          found = items.find((i) => i.label.replace('&', '') === label) ?? null
          if (!found) throw new Error(`No menu item "${label}" in ${items.map((i) => i.label).join(', ')}`)
          items = found.submenu?.items ?? []
        }
        found.click()
      }, path),
    status: () => win.locator('.status').innerText().then((t) => t.split('\n')[1] ?? t),
    // app.exit, because closing the window would stop at the "unsaved changes" question.
    close: () => app.evaluate(({ app }) => app.exit(0)).catch(() => undefined)
  }
}

/** An ordinary browser, offline, for looking at exported files. Set CHROMIUM_PATH to use an installed Chrome or Chromium. */
export async function launchBrowser() {
  const path = process.env.CHROMIUM_PATH
  if (path && !existsSync(path)) throw new Error(`CHROMIUM_PATH does not exist: ${path}`)
  const browser = await chromium.launch(path ? { executablePath: path, args: ['--no-sandbox'] } : {})
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, offline: true })
  return { browser, context }
}

/** Collects checks so that one run reports every failure, not only the first. */
export function checker(name) {
  const failures = []
  let count = 0
  const fail = (label, detail) => { failures.push(`${label}: ${detail}`); console.log(`  FAIL ${label}: ${detail}`) }
  return {
    equal(label, got, want) {
      count++
      const a = JSON.stringify(got), b = JSON.stringify(want)
      if (a !== b) fail(label, `got ${a}, expected ${b}`)
    },
    ok(label, value, detail = '') {
      count++
      if (!value) fail(label, `expected it to hold${detail ? ` (${detail})` : ''}`)
    },
    match(label, text, re) {
      count++
      if (!re.test(String(text))) fail(label, `${JSON.stringify(text)} does not match ${re}`)
    },
    finish() {
      console.log(`${name}: ${count - failures.length} of ${count} checks passed`)
      if (failures.length > 0) process.exitCode = 1
    }
  }
}

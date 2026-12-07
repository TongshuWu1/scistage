// SciStage's own drawing of a slide (the import's pixel check, PDF/PNG export, the AI's slide pictures) waits until
// the pictures inside HTML slides are drawn: they sit in each slide's shadow root, where document.images does not
// look. A picture that cannot load must not hold the wait: decode() fails at once (and every wait is capped at 10 s).
// A slide's background picture is a CSS background: the PNG export must show it too.
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, fixture, launchApp } from './helpers.mjs'

const c = checker('render wait')
const app = await launchApp({ SCISTAGE_DEV_IMPORT: '1' }, { home: true })
try {
  await app.stubOpen([fixture(join('html', 'broken-picture.html'))])
  await app.stubMessageBox(2)
  await app.app.evaluate(({ dialog }) => { const f = dialog.showMessageBox; dialog.showMessageBox = async (w, o) => { globalThis.__detail = o.detail; return f(w, o) } })
  const t0 = Date.now()
  await app.clickMenu(['Help', 'Import HTML (developer)…'])
  const folder = join(app.library, 'Imports', 'broken-picture')
  const done = join(folder, '.scistage', 'import', 'mapping.json')
  while (!existsSync(done) && Date.now() - t0 < 120_000) await new Promise((r) => setTimeout(r, 300))
  const seconds = (Date.now() - t0) / 1000
  c.ok('the import finishes', existsSync(done), JSON.stringify(await app.asked()) + ' ' + (existsSync(folder) ? readdirSync(folder).join(',') : 'no folder') + ' ' + JSON.stringify(await app.app.evaluate(() => globalThis.__detail ?? null)))
  if (!existsSync(done)) { await app.close(); c.finish() }
  const m = JSON.parse(readFileSync(done, 'utf8'))
  const timings = JSON.parse(readFileSync(join(folder, '.scistage', 'import', 'captured.json'), 'utf8')).report.timings ?? {}
  console.log(`  import ${seconds.toFixed(1)} s`, JSON.stringify(timings))
  // The drawing step would take 10 s or more if the broken picture held the wait.
  c.ok('drawing the slides is not held up by the broken picture', (timings['making objects and checking'] ?? seconds) < 8, JSON.stringify(timings))
  c.equal('every slide was drawn and compared', (m.pixels ?? []).length, 3)
  c.ok('the slide whose picture is there looks the same as the original', (m.pixels ?? [])[1]?.differs <= m.pixelLimit, JSON.stringify(m.pixels))
  c.ok('the deck was written', readdirSync(folder).some((f) => f.endsWith('.scistage') && f !== '.scistage'))
} finally {
  await app.close()
}

// ---- a native slide with a background picture, exported as PNG ----
const s2 = await launchApp()
try {
  const { win } = s2
  await win.locator('header.toolbar button', { hasText: 'Design' }).click()
  await s2.stubOpen([fixture('photo.png')])
  await win.getByRole('tab', { name: 'Slide', exact: true }).click()
  await win.locator('.prop-panel', { hasText: 'Background' }).locator('select[aria-label="Background type"]').selectOption('image')
  await win.waitForTimeout(900)
  const dir = mkdtempSync(join(tmpdir(), 'scistage-renderwait-'))
  await s2.stubMessageBox(1); await s2.stubOpen([dir])
  await s2.menu('exportPng')
  const until = Date.now() + 60_000
  while (readdirSync(dir).length < 3 && Date.now() < until) await new Promise((r) => setTimeout(r, 300))
  await new Promise((r) => setTimeout(r, 1000))
  const first = readdirSync(dir).sort()[0]
  c.ok('the slides were exported as PNG', !!first, readdirSync(dir).join(','))
  if (first) {
    // photo.png drawn with "cover" makes 27 of these points yellow (some are under the slide's text); the
    // theme alone makes none.
    const points = []
    for (let y = 300; y <= 780; y += 60) for (let x = 400; x <= 1520; x += 80) points.push([x, y])
    const p = await s2.pixels(join(dir, first), points)
    const yellow = p.colors.filter(([r, g, b]) => r > 200 && g > 200 && b < 80).length
    c.ok('the background picture is in the exported slide', yellow >= 15, `${yellow} of ${points.length} yellow`)
  }
} finally {
  await s2.close()
}
c.finish()

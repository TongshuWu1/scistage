// SciStage's own drawing of a slide (the import's pixel check, PDF/PNG export, the AI's slide pictures) waits until
// the pictures inside HTML slides are drawn: they sit in each slide's shadow root, where document.images does not
// look. A picture that cannot load must not hold the wait: decode() fails at once (and every wait is capped at 10 s).
import { existsSync, readFileSync, readdirSync } from 'node:fs'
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
c.finish()

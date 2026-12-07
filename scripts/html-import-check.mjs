// Runs the HTML import capture (spec I2) over real decks and prints what came out, for a human to judge.
// The decks are not in the repository (they are big, and they carry third-party libraries), so this takes
// a folder and imports every .html in it:
//   npm run build && CHROMIUM_PATH=/opt/pw-browsers/chromium xvfb-run -a node scripts/html-import-check.mjs <deck.html…>
import { existsSync, readFileSync } from 'node:fs'
import { basename, extname } from 'node:path'
import { join } from 'node:path'
import { launchApp } from '../e2e/helpers.mjs'

const files = process.argv.slice(2)
if (files.length === 0) {
  console.error('Give one or more .html decks.')
  process.exit(1)
}
const app = await launchApp({ SCISTAGE_DEV_IMPORT: '1' }, { home: true })
try {
  for (const file of files) {
    if (!existsSync(file)) {
      console.log(`${file}: not there`)
      continue
    }
    await app.stubOpen([file])
    await app.stubMessageBox(1)
    const name = basename(file, extname(file))
    await app.clickMenu(['Help', 'Import HTML (developer)…'])
    const out = join(app.library, 'Imports', name)
    const jsonFile = join(out, '.scistage', 'import', 'captured.json')
    const until = Date.now() + 300_000
    while (!existsSync(jsonFile) && Date.now() < until) await new Promise((r) => setTimeout(r, 500))
    if (!existsSync(jsonFile)) {
      console.log(`${name}: nothing was written. ${JSON.stringify(await app.asked())}`)
      continue
    }
    const d = JSON.parse(readFileSync(jsonFile, 'utf8'))
    const r = d.report
    console.log(
      [
        `\n== ${name}`,
        `  slides ${r.slides}  steps ${r.steps} ${JSON.stringify(d.slides.map((s) => (s.steps === null ? 'x' : s.steps.length)))}`,
        `  found by ${d.source.how}  moved on with ${d.source.driven}`,
        `  size ${d.size.width}x${d.size.height}${d.responsive ? ' (follows the window)' : ''}  rem ${d.rem}`,
        `  elements ${r.elements} (made by code ${r.madeByCode})  canvases ${r.canvases}  videos ${r.videos}  frames ${r.iframes}  notes ${r.notes}`,
        `  css ${d.css.slide.length} chars, document css ${d.css.doc.length} chars  sheets read ${r.stylesheets.read} fetched ${r.stylesheets.fetched.length} failed ${r.stylesheets.failed.length}`,
        `  resources copied ${r.resources.copied} failed ${r.resources.failed.length}  scripts ${r.scripts}`,
        `  ${r.seconds.toFixed(1)} s  errors in the deck: ${r.pageErrors.length}`,
        r.resources.failed.length > 0 ? `  failed: ${r.resources.failed.slice(0, 5).map((f) => `${f.url} (${f.error})`).join(', ')}` : '',
        r.pageErrors.length > 0 ? `  deck errors: ${r.pageErrors.slice(0, 3).join(' | ')}` : '',
        `  written to ${out}`
      ]
        .filter(Boolean)
        .join('\n')
    )
  }
} finally {
  await app.close()
}

// Spec I2: the HTML deck importer's capture. Imports the fixture deck through the real app
// (Help > Import HTML (developer)…) and checks what the hidden import window wrote down.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { checker, fixture, launchApp } from './helpers.mjs'

const c = checker('html import')
const deck = fixture(join('html', 'steps-deck.html'))
const app = await launchApp({ SCISTAGE_DEV_IMPORT: '1' }, { home: true })

try {
  await app.stubOpen([deck])
  await app.stubMessageBox(1) // the report box: "Close"
  await app.clickMenu(['Help', 'Import HTML (developer)…'])

  const out = join(app.library, 'Imports', 'steps-deck')
  const jsonFile = join(out, '.scistage', 'import', 'captured.json')
  const until = Date.now() + 120_000
  while (!existsSync(jsonFile) && Date.now() < until) await new Promise((r) => setTimeout(r, 500))
  c.ok('the capture was written', existsSync(jsonFile), jsonFile)
  if (!existsSync(jsonFile)) {
    const asked = await app.asked()
    console.log('message boxes:', JSON.stringify(asked))
    throw new Error('no capture')
  }
  const d = JSON.parse(readFileSync(jsonFile, 'utf8'))

  // ---- the deck as a whole ----
  c.equal('four slides', d.slides.length, 4)
  c.equal('the deck follows the window, so it is frozen at the design size', [d.responsive, d.size], [true, { width: 1600, height: 900 }])
  c.match('the slides were found by the generic rule', d.source.how, /generic:SECTION\.slide/)
  c.match('it was moved on with a key', d.source.driven, /Space|ArrowRight/)
  c.equal('the title comes from the page', d.source.title, 'Steps Deck — import fixture')
  c.equal('the frame chain is html > body > #stage', d.frames[0].map((f) => f.tag), ['html', 'body', 'div'])
  c.equal('the frame keeps the classes the CSS needs', [d.frames[0][0].classes, d.frames[0][1].classes, d.frames[0][2].id], [['deck-root'], ['deck-body'], 'stage'])
  c.equal('every slide uses the same frame', [...new Set(d.slides.map((s) => s.frame))], [0])

  // ---- steps (6.3 step 3) ----
  c.equal('clicks per slide', d.slides.map((s) => (s.steps === null ? null : s.steps.length)), [0, 3, 0, 0])
  const second = d.slides[1].steps
  c.ok('each click shows exactly one thing', second.every((s) => s.shown.length >= 1), JSON.stringify(second.map((s) => s.shown)))
  c.ok('the last click shows the list item and the pill', second[2].shown.length === 2, JSON.stringify(second[2].shown))
  c.ok('the class that showed it is recorded', second[0].classes.some((x) => x.added.includes('shown')), JSON.stringify(second[0].classes))

  // ---- what is on the slides ----
  c.equal('the slide box is the whole slide', [d.slides[0].box.w, d.slides[0].box.h], [1600, 900])
  c.equal('notes are read from data-notes', d.slides[0].notes, 'Say hello and name the three parts.')
  const byCode = d.slides[0].elements.filter((e) => e.madeByCode)
  c.equal('the element the script added is marked as made by code', byCode.map((e) => e.tag), ['p'])
  c.ok('elements carry the styles classification needs', d.slides[0].elements.some((e) => e.tag === 'h1' && e.fontSize > 40 && e.w > 100), JSON.stringify(d.slides[0].elements.find((e) => e.tag === 'h1')))

  // ---- posters, pictures, screenshots ----
  const poster = d.slides[3].posters[0]
  c.equal('the canvas became a picture', [d.slides[3].posters.length, poster && poster.kind], [1, 'canvas'])
  c.ok('the poster file is in the deck folder', poster && existsSync(join(out, poster.file)), poster && poster.file)
  c.match('the poster is used in the slide HTML', d.slides[3].html, /<img src="assets\/poster-4[^"]*\.png"/)
  c.ok('the canvas is gone from the slide HTML', !d.slides[3].html.includes('<canvas'), d.slides[3].html.slice(0, 200))
  const svg = d.resources.find((r) => r.url.endsWith('mark.svg'))
  c.ok('the picture was copied into assets/', svg && svg.file === 'assets/mark.svg' && existsSync(join(out, 'assets', 'mark.svg')), JSON.stringify(svg))
  c.match('the slide HTML points at the copy', d.slides[2].html, /src="assets\/mark\.svg"/)
  c.ok('every slide has a screenshot', d.slides.every((s) => existsSync(join(out, s.screenshot))), d.slides[0].screenshot)

  // ---- the stylesheet (3.3) ----
  const css = d.css.slide
  c.match('html became .ss-html', css, /\.ss-html/)
  c.match('body became .ss-body', css, /\.ss-body/)
  c.match('window units became container units', css, /100cqw/)
  c.match('rem became the deck rem', css, /calc\(3\.5 \* var\(--ss-rem\)\)/)
  c.ok('a media query that did not match at this size was dropped', !css.includes('max-width: 400px'), css.slice(0, 300))
  c.match('a query that does not depend on size stays', css, /@media print/)
  c.match('inline window units in the HTML were rewritten too', d.slides[2].html, /30cqw/)
  c.equal('the root font size was recorded', d.rem, 16)

  // ---- the report ----
  c.ok('the report page was written', existsSync(join(out, '.scistage', 'import-report.html')))
  c.ok('the original file was kept', existsSync(join(out, '.scistage', 'import', 'original.html')))
  const report = readFileSync(join(out, '.scistage', 'import-report.html'), 'utf8')
  c.match('the report names the deck', report, /Steps Deck/)
  c.match('the report lists what was made by code, for a person to check', report, /Slide 1: 1 — p at 2/)
  c.ok('the report says where the time went', d.report.timings && d.report.timings['capturing slides'] > 0, JSON.stringify(d.report.timings))
  c.equal('the report counts what was captured', [d.report.slides, d.report.steps, d.report.canvases, d.report.notes], [4, 3, 1, 1])
  c.equal('nothing failed to copy', d.report.resources.failed, [])
  c.equal("the deck's own code logged no errors", d.report.pageErrors, [])
  c.ok('the import took under 60 s', d.report.seconds < 60, `${d.report.seconds} s`)
  c.equal('the import left nothing else in the folder', readdirSync(out).sort(), ['.scistage', 'assets'])

  const asked = await app.asked()
  c.match('the app said what came out', JSON.stringify(asked), /4 slides, 3 clicks/)
  c.equal('no errors in the app window', app.errors, [])
} finally {
  await app.close()
}
c.finish()

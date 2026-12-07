// Spec I2: the HTML deck importer's capture. Imports the fixture deck through the real app
// (Help > Import HTML (developer)…) and checks what the hidden import window wrote down.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { checker, fixture, FORMAT, launchApp } from './helpers.mjs'

const c = checker('html import')
const deck = fixture(join('html', 'steps-deck.html'))
const app = await launchApp({ SCISTAGE_DEV_IMPORT: '1' }, { home: true })

try {
  await app.stubOpen([deck])
  await app.stubMessageBox(2) // the report box: "Close"
  await app.clickMenu(['Help', 'Import HTML (developer)…'])

  const out = join(app.library, 'Imports', 'steps-deck')
  const jsonFile = join(out, '.scistage', 'import', 'captured.json')
  // mapping.json is written last (after the mapping and the pixel check), then the box is shown
  const doneFile = join(out, '.scistage', 'import', 'mapping.json')
  const until = Date.now() + 120_000
  while (!existsSync(doneFile) && Date.now() < until) await new Promise((r) => setTimeout(r, 500))
  let asked = []
  while (asked.length === 0 && Date.now() < until) {
    asked = await app.asked()
    if (asked.length === 0) await new Promise((r) => setTimeout(r, 300))
  }
  c.ok('the capture was written', existsSync(jsonFile), jsonFile)
  if (!existsSync(jsonFile)) {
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
  const pillRan = second[2].ran?.['2']
  c.ok('the transition that showed the pill is recorded (spec I4)', pillRan && pillRan.props.includes('opacity') && pillRan.props.includes('transform') && Math.round(pillRan.ms) === 400, JSON.stringify(second[2].ran))
  c.equal('clicking the pill was recorded, as a toggle', (d.slides[1].clicks ?? []).map((k) => [k.path, k.diff.classes.map((x) => x.added).flat(), k.toggles]), [['2', ['picked'], true]])
  c.equal('no other slide has click interactions', d.slides.filter((s, i) => i !== 1 && s.clicks).length, 0)
  c.match('with where it rose from', pillRan?.from?.transform ?? '', /translateY\(20px\)|matrix\(1, 0, 0, 1, 0, 20\)/)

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
  c.equal('the report counts what was captured', [d.report.slides, d.report.steps, d.report.canvases, d.report.notes], [4, 3, 1, 3])
  c.equal('nothing failed to copy', d.report.resources.failed, [])
  c.equal("the deck's own code logged no errors", d.report.pageErrors, [])
  c.ok('the import took under 60 s', d.report.seconds < 60, `${d.report.seconds} s`)
  c.equal('the import left nothing else in the folder', readdirSync(out).sort(), ['.scistage', 'assets', 'steps-deck.scistage'])

  c.match('the app said what came out', JSON.stringify(asked), /4 slides, \d+ editable objects/)

  // ---- the mapping (6.4, 6.5): a deck in the current format next to the capture ----
  const deckFile = join(out, 'steps-deck.scistage')
  const sd = JSON.parse(readFileSync(deckFile, 'utf8'))
  if (process.env.DUMP_DECK) console.log(JSON.stringify(sd))
  c.equal('the deck is in the current format with four slides', [sd.schemaVersion, sd.slides.length], [FORMAT, 4])
  c.equal('the frame chain went into the deck', sd.frames[0].chain.map((f) => f.tag), ['html', 'body', 'div'])
  c.equal('every slide keeps its root box', sd.slides.map((s) => [s.root.html.tag, s.root.box.w, s.root.box.h, s.frame]), Array(4).fill(['section', 1600, 900, 'f1']))
  c.equal('notes went across', sd.slides[0].notes, 'Say hello and name the three parts.')
  c.equal('a hidden div.note and an aside.notes become notes, not objects', [sd.slides[2].notes, sd.slides[3].notes], ['A hidden note element, as in Tony\'s RL deck.', 'Notes in a reveal.js aside.'])
  const kinds = sd.slides.map((s) => s.components.map((o) => `${o.type}:${o.html?.tag}`))
  c.equal('each element became the right kind of object', kinds, [
    ['text:h1', 'text:p', 'html:p'],
    ['text:h2', 'text:ul', 'text:p'],
    ['text:h2', 'image:img'],
    ['text:h2', 'canvas:canvas'],
  ])
  c.equal('the title text is editable text', sd.slides[0].components[0].props.content[0].runs[0].text, 'Steps Deck')
  c.equal('the list kept its three items', sd.slides[1].components[1].props.content.length, 3)
  // ---- the clicks (spec I4) ----
  const [title, list, pill] = sd.slides[1].components
  c.equal('the list shows its items one by one', list.props.reveal, 'paragraphs')
  c.equal('the clicks of slide 2', sd.slides[1].beats.map((b) => b.items.map((i) => [i.target === list.id ? 'list' : i.target === pill.id ? 'pill' : i.target === title.id ? 'title' : i.target, i.clip, i.params ?? null])), [
    [['list', 'appear', null]],
    [['title', 'classes', { add: 'lit', remove: '' }]],
    [['pill', 'fly-in', { direction: 'bottom', distance: 20 }]]
  ])
  c.equal('the pill rises with the deck’s own timing', [sd.slides[1].beats[2].items[0].ms, sd.slides[1].beats[2].items[0].ease], [400, 'slowDown'])
  c.equal('the pill keeps the classes it has while it shows', pill.html.classes, ['pill', 'later', 'shown'])
  c.equal('the title starts without the class it gets on click 2', title.html.classes ?? [], [])
  const mappingNow = JSON.parse(readFileSync(doneFile, 'utf8'))
  c.equal('the click on the pill becomes a click trigger that toggles its class (spec A3 6)', (sd.slides[1].triggers ?? []).map((t) => [t.on.click === pill.id, t.mode, t.items.map((i) => [i.target === pill.id, i.clip, i.params])]), [[true, 'toggle', [[true, 'classes', { add: 'picked', remove: '' }]]]])
  c.equal('so the report no longer names it', [mappingNow.mapping.clicks.interactions, mappingNow.mapping.clicks.triggers], [[], 1])
  c.equal('the picture points at the copy', sd.slides[2].components[1].props.src, 'assets/mark.svg')
  c.ok('the canvas keeps its poster', existsSync(join(out, sd.slides[3].components[1].props.poster)), sd.slides[3].components[1].props.poster)
  c.equal('what code made stays HTML (with its classes)', sd.slides[0].components[2].html.classes, ['by-code'])
  const mapping = JSON.parse(readFileSync(doneFile, 'utf8'))
  c.ok('the pixel check ran on every slide', Array.isArray(mapping.pixels) && mapping.pixels.length === 4, JSON.stringify(mapping.pixels))
  const close = (mapping.pixels ?? []).filter((p) => p.differs <= mapping.pixelLimit)
  c.ok('at least 3 of 4 slides draw like the original', close.length >= 3, JSON.stringify(mapping.pixels))
  c.match('the report shows the pixel check', readFileSync(join(out, '.scistage', 'import-report.html'), 'utf8'), /pixel/i)
  // ---- the deck's code (spec I3) ----
  c.equal('the capture lists the ids it left out', d.removedIds, ['counter'])
  c.equal("the deck's script is kept, and the left-out id is a stub", [sd.code?.map((x) => [x.id, x.name, typeof x.text]), sd.codeStubs], [[['code-1', 'Inline script 1', 'string']], ['counter']])
  c.match('the report says how many scripts are kept, and that they run in the slide show', readFileSync(join(out, '.scistage', 'import-report.html'), 'utf8'), /1 script is kept with the deck and runs in the slide show \(never in the editor\)\./)
  c.equal('no errors in the app window', app.errors, [])
} finally {
  await app.close()
}
c.finish()

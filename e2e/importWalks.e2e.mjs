// Import speed (0.24): one walk through the deck instead of two (record the clicks, then capture).
// Imports each deck both ways and checks the results are the same: slides, objects, steps, clicks.
// In CI it runs on the fixture deck. With real decks (not in the repository) it runs on those too:
//   SCISTAGE_WALK_DECKS=/path/robots-learning-slide.html:/path/b-artifact.html (';' between paths on Windows) node e2e/run.mjs importWalks
// Tony's RL deck: slide 15 is a canvas demo that runs its own random, timed simulation, so its poster and
// its picture can differ by a few percent from run to run (a fixed Math.random does not help: it is timing).
// That slide is left out of the pixel count; every other slide must look the same, apart from slide 29's video.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, delimiter, extname, join } from 'node:path'
import { checker, fixture, launchApp } from './helpers.mjs'

const c = checker('import walks')
const decks = [fixture(join('html', 'steps-deck.html')), ...(process.env.SCISTAGE_WALK_DECKS ?? '').split(delimiter).filter(Boolean)]

/** Import every deck once, with or without the old two walks, and sum up each result. */
async function importAll(twoWalks) {
  const app = await launchApp({ SCISTAGE_DEV_IMPORT: '1', SCISTAGE_TEST_RANDOM_SEED: '7', ...(twoWalks ? { SCISTAGE_IMPORT_TWO_WALKS: '1' } : { SCISTAGE_IMPORT_TWO_WALKS: '' }) }, { home: true })
  const out = {}
  try {
    for (const deck of decks) {
      const name = basename(deck, extname(deck))
      await app.stubOpen([deck])
      await app.stubMessageBox(2) // also empties the list of boxes asked
      await app.clickMenu(['Help', 'Import HTML (developer)…'])
      const folder = join(app.library, 'Imports', name)
      const done = join(folder, '.scistage', 'import', 'mapping.json')
      const until = Date.now() + 300_000
      while (!existsSync(done) && Date.now() < until) await new Promise((r) => setTimeout(r, 500))
      // The report box comes last: wait for it before the next import.
      while ((await app.asked()).length === 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 300))
      const captured = JSON.parse(readFileSync(join(folder, '.scistage', 'import', 'captured.json'), 'utf8'))
      const m = JSON.parse(readFileSync(done, 'utf8'))
      const sd = JSON.parse(readFileSync(join(folder, readdirSync(folder).find((f) => f.endsWith('.scistage') && f !== '.scistage')), 'utf8'))
      const count = (list) => list.reduce((t, x) => t + 1 + count(x.children ?? []), 0)
      out[name] = {
        summary: {
          slides: sd.slides.length,
          objects: sd.slides.map((s) => count(s.components)),
          beats: sd.slides.map((s) => (s.beats ?? []).length),
          triggers: sd.slides.map((s) => (s.triggers ?? []).length),
          steps: captured.slides.map((s) => (s.steps === null ? null : s.steps.length)),
          clicks: captured.slides.map((s) => (s.clicks ?? []).length),
          kinds: m.mapping.objects,
          notMapped: m.mapping.notMapped
        },
        pixels: (m.pixels ?? []).map((p) => p.differs),
        limit: m.pixelLimit,
        seconds: captured.report.seconds
      }
    }
  } finally {
    await app.close()
  }
  return out
}

const one = await importAll(false)
const two = await importAll(true)
for (const name of Object.keys(one)) {
  c.equal(`${name}: one walk makes the same deck as two walks`, one[name].summary, two[name].summary)
  console.log(`  ${name}: one walk ${one[name].seconds.toFixed(1)} s, two walks ${two[name].seconds.toFixed(1)} s`)
  const px = one[name].pixels
  if (name === 'robots-learning-slide') {
    const counted = px.map((d, i) => ({ d, i })).filter(({ i }) => i !== 14)
    c.equal('RL: every slide but 15 (random demo) and 29 (video) looks the same', counted.filter(({ d }) => d > one[name].limit).map(({ i }) => i + 1), [29])
  } else {
    // Which slides and by how much (percent of pixels; the limit is the importer's), so a failure says where to look.
    const over = px.map((d, i) => ({ d, i })).filter(({ d }) => d > one[name].limit).map(({ d, i }) => `slide ${i + 1}: ${d}`)
    c.equal(`${name}: every slide looks the same (limit ${one[name].limit})`, over, [])
  }
}
c.finish()

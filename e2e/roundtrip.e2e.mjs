// Spec I 9, round trip: import an HTML deck, export it as a SciStage page, and import that page again.
// 1. Unchanged: the deck comes back exactly (read from the JSON inside the page, no capture).
// 2. Edited by a script, as a person or an AI would (a heading changed, an object deleted, a paragraph added):
//    the generic import runs, objects keep their ids, untouched ones come back exactly, and the report says
//    what changed.
// In CI on the fixture deck; on Tony's RL deck too with SCISTAGE_ROUNDTRIP_DECK=/path/robots-learning-slide.html.
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checker, fixture, launchApp, launchBrowser } from './helpers.mjs'

const c = checker('round trip')
const decks = [fixture(join('html', 'steps-deck.html')), ...(process.env.SCISTAGE_ROUNDTRIP_DECK ? [process.env.SCISTAGE_ROUNDTRIP_DECK] : [])]
const work = mkdtempSync(join(tmpdir(), 'scistage-roundtrip-'))
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

const app = await launchApp({ SCISTAGE_DEV_IMPORT: '1', SCISTAGE_DOC_EXPORT: '1' }, { home: true })
const { win } = app

/** Import a file through Help > Import HTML (developer)…, and return the deck folder and its deck. */
async function importFile(file, name, open = false) {
  await app.stubOpen([file])
  await app.stubMessageBox(open ? 0 : 2)
  await app.clickMenu(['Help', 'Import HTML (developer)…'])
  const folder = join(app.library, 'Imports', name)
  const until = Date.now() + 300_000
  while ((await app.asked()).length === 0 && Date.now() < until) await wait(300)
  const asked = await app.asked()
  const deckFile = existsSync(folder) ? readdirSync(folder).find((f) => f.endsWith('.scistage') && f !== '.scistage') : undefined
  if (!deckFile) throw new Error(`nothing imported from ${file}: ${JSON.stringify(asked)}`)
  return { folder, deck: JSON.parse(readFileSync(join(folder, deckFile), 'utf8')), message: asked[0] }
}

const idsOf = (list, out = new Map()) => {
  for (const o of list) {
    out.set(o.id, o)
    if (o.children) idsOf(o.children, out)
  }
  return out
}

try {
  for (const source of decks) {
    const name = basename(source, extname(source))
    // ---- import the original and open it ----
    const first = await importFile(source, name, true)
    await win.waitForSelector('.thumb', { timeout: 30_000 })
    await wait(1500)

    // ---- export it as one HTML page ----
    const page = join(work, `${name}-export.html`)
    await app.stubSave(page)
    await app.menu('exportHtml')
    const exported = await win
      .waitForFunction(() => /Exported|Could not/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 120_000 })
      .then(() => existsSync(page))
      .catch(() => false)
    c.ok(`${name}: exported as a page`, exported, await app.status().catch(() => ''))
    if (!exported) continue
    const text = readFileSync(page, 'utf8')
    c.ok(`${name}: the page carries the deck and the hashes of its elements`, /id="ss-deck"/.test(text) && /id="ss-hashes"/.test(text))

    // ---- 1. import the page as it is ----
    const t0 = Date.now()
    const same = await importFile(page, `${name}-export`)
    const seconds = (Date.now() - t0) / 1000
    c.equal(`${name}: an unchanged page gives back the same deck`, same.deck, first.deck)
    c.ok(`${name}: and quickly (no capture): ${seconds.toFixed(1)} s`, seconds < 15)
    c.match(`${name}: the report says nothing changed`, readFileSync(join(same.folder, '.scistage', 'import-report.html'), 'utf8'), /exactly as SciStage exported it/)

    // ---- 2. edit the page as a person or an AI would, in a browser without its scripts ----
    const { browser } = await launchBrowser()
    const ctx = await browser.newContext({ javaScriptEnabled: false })
    const tab = await ctx.newPage()
    await tab.goto(pathToFileURL(page).href)
    const edit = await tab.evaluate(() => {
      const slides = [...document.querySelectorAll('[data-ss-root][data-ss-slide]')]
      // The slide with the most objects that has a heading.
      const scored = slides
        .map((s) => ({ s, h: s.querySelector('h1[data-ss-id], h2[data-ss-id], h3[data-ss-id]'), n: s.querySelectorAll('[data-ss-id]').length }))
        .filter((x) => x.h)
        .sort((a, b) => b.n - a.n)
      const { s, h } = scored[0]
      const heading = h.getAttribute('data-ss-id')
      h.textContent = 'A heading changed by hand'
      // Delete a card, or else the last object of the slide that is not the heading or around it.
      const pick = [...s.querySelectorAll('.card[data-ss-id]')][0] ?? [...s.querySelectorAll('[data-ss-id]')].reverse().find((e) => !e.contains(h) && !h.contains(e) && !e.matches('.by-code'))
      const deleted = pick.getAttribute('data-ss-id')
      const inside = [...pick.querySelectorAll('[data-ss-id]')].map((e) => e.getAttribute('data-ss-id'))
      pick.remove()
      const p = document.createElement('p')
      p.textContent = 'A paragraph added by a script.'
      ;(h.parentElement ?? s).append(p)
      return { slide: s.getAttribute('data-ss-slide'), heading, deleted, inside, html: '<!doctype html>\n' + document.documentElement.outerHTML }
    })
    await browser.close()
    const edited = join(work, `${name}-edited.html`)
    writeFileSync(edited, edit.html)

    // ---- import the edited page ----
    const back = await importFile(edited, `${name}-edited`)
    const report = readFileSync(join(back.folder, '.scistage', 'import-report.html'), 'utf8')
    const before = new Map(first.deck.slides.map((s) => [s.id, idsOf(s.components)]))
    const after = new Map(back.deck.slides.map((s) => [s.id, idsOf(s.components)]))
    const slideBefore = before.get(edit.slide)
    const slideAfter = after.get(edit.slide)
    c.ok(`${name}: the edited slide is still there, by its id`, !!slideAfter, JSON.stringify([...after.keys()]))
    if (!slideAfter) continue
    c.ok(`${name}: the heading keeps its id and has the new words`, JSON.stringify(slideAfter.get(edit.heading) ?? null).includes('A heading changed by hand'))
    c.ok(`${name}: the deleted object is gone, with what was inside it`, [edit.deleted, ...edit.inside].every((id) => !slideAfter.has(id)))
    const added = [...slideAfter.values()].filter((o) => !slideBefore.has(o.id))
    c.ok(`${name}: the new paragraph is a new object`, added.some((o) => JSON.stringify(o).includes('A paragraph added by a script.')), JSON.stringify(added.map((o) => o.id)))
    // Every slide nobody touched comes back exactly.
    const untouched = first.deck.slides.filter((s) => s.id !== edit.slide)
    const differ = untouched.filter((s) => JSON.stringify(back.deck.slides.find((b) => b.id === s.id)) !== JSON.stringify(s)).map((s) => s.id)
    c.equal(`${name}: the other slides come back exactly`, differ, [])
    // Clicks of the deleted object went with it; the slide's other clicks stayed.
    const gone = new Set([edit.deleted, ...edit.inside])
    const oldSlide = first.deck.slides.find((s) => s.id === edit.slide)
    const newSlide = back.deck.slides.find((s) => s.id === edit.slide)
    const keptItems = oldSlide.beats.flatMap((b) => b.items).filter((i) => !gone.has(i.target)).length
    c.equal(`${name}: the slide keeps its other click animations`, newSlide.beats.flatMap((b) => b.items).length, keptItems)
    c.match(`${name}: the report says the heading was edited`, report, /Edited: Slide \d+: the text “A heading changed by hand”/)
    c.match(`${name}: the report says what was removed`, report, /Removed: Slide \d+:/)
    c.match(`${name}: the report says the paragraph is new`, report, /New: Slide \d+: the text “A paragraph added by a scri/)
    console.log(`  ${name}: unchanged ${seconds.toFixed(1)} s; edited:\n    ${[...report.matchAll(/<li>([^<]*)<\/li>/g)].slice(0, 8).map((m) => m[1]).join('\n    ')}`)
  }
  c.equal('no errors in the app window', app.errors, [])
} finally {
  await app.close()
}
c.finish()

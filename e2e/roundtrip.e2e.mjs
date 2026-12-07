// Spec I 9, round trip: import an HTML deck, export it as a SciStage page, and import that page again.
// 1. Unchanged: the deck comes back exactly (read from the JSON inside the page, no capture).
// 2. Edited by a script, as a person or an AI would (a heading changed, an object deleted, a paragraph added):
//    the generic import runs, objects keep their ids, untouched ones come back exactly, and the report says
//    what changed.
// In CI on the fixture deck; on Tony's RL deck too with SCISTAGE_ROUNDTRIP_DECK=/path/robots-learning-slide.html.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checker, fixture, launchApp, launchBrowser } from './helpers.mjs'

const c = checker('round trip')
const decks = [fixture(join('html', 'steps-deck.html')), ...(process.env.SCISTAGE_ROUNDTRIP_DECK ? [process.env.SCISTAGE_ROUNDTRIP_DECK] : [])]
const work = mkdtempSync(join(tmpdir(), 'scistage-roundtrip-'))
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// A tiny size limit makes every export ask "one file or folder?", so both kinds are tested.
const app = await launchApp({ SCISTAGE_DEV_IMPORT: '1', SCISTAGE_EXPORT_LIMIT_MB: '0.001' }, { home: true })
const { win } = app

/** Import a file through Help > Import HTML (developer)…, and return the deck folder and its deck. */
async function importFile(file, _name, open = false) {
  const imports = join(app.library, 'Imports')
  const before = new Set(existsSync(imports) ? readdirSync(imports) : [])
  await app.stubOpen([file])
  await app.stubMessageBox(open ? 0 : 2)
  await app.clickMenu(['Help', 'Import HTML (developer)…'])
  const until = Date.now() + 300_000
  while ((await app.asked()).length === 0 && Date.now() < until) await wait(300)
  const asked = await app.asked()
  // The import makes a new folder, named after the file (with a number when the name is taken).
  const made = (existsSync(imports) ? readdirSync(imports) : []).filter((f) => !before.has(f))
  const folder = made[0] ? join(imports, made[0]) : ''
  const deckFile = folder ? readdirSync(folder).find((f) => f.endsWith('.scistage') && f !== '.scistage') : undefined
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

    for (const kind of ['file', 'folder']) {
    const tag = `${name} (${kind})`
    // ---- export it as a SciStage page: one file, or a folder with index.html ----
    const dir = join(work, `${name}-${kind}`)
    const page = kind === 'file' ? join(work, `${name}-export.html`) : join(dir, 'index.html')
    if (kind === 'folder') mkdirSync(dir, { recursive: true })
    await app.stubMessageBox(kind === 'file' ? 1 : 0)
    if (kind === 'file') await app.stubSave(page)
    else await app.stubOpen([dir])
    await app.menu('exportHtml')
    const until = Date.now() + 120_000
    while (!existsSync(page) && Date.now() < until) await wait(300)
    await wait(1500)
    const exported = existsSync(page)
    c.ok(`${tag}: exported`, exported, (await app.status().catch(() => '')) + ' ' + JSON.stringify(await app.asked()) + ' ' + page)
    if (!exported) continue
    const text = readFileSync(page, 'utf8')
    c.ok(`${tag}: the page carries the deck and the hashes of its elements`, /id="ss-deck"/.test(text) && /id="ss-hashes"/.test(text))

    // ---- 1. import the page as it is ----
    const t0 = Date.now()
    const same = await importFile(page, `${name}-${kind}-export`)
    const seconds = (Date.now() - t0) / 1000
    c.equal(`${tag}: an unchanged page gives back the same deck`, same.deck, first.deck)
    c.ok(`${tag}: and quickly (no capture): ${seconds.toFixed(1)} s`, seconds < 15)
    c.match(`${tag}: the report says nothing changed`, readFileSync(join(same.folder, '.scistage', 'import-report.html'), 'utf8'), /exactly as SciStage exported it/)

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
    const edited = kind === 'file' ? join(work, `${name}-edited.html`) : join(dir, 'edited.html')
    writeFileSync(edited, edit.html)

    // ---- import the edited page ----
    const back = await importFile(edited, `${name}-${kind}-edited`)
    const report = readFileSync(join(back.folder, '.scistage', 'import-report.html'), 'utf8')
    const before = new Map(first.deck.slides.map((s) => [s.id, idsOf(s.components)]))
    const after = new Map(back.deck.slides.map((s) => [s.id, idsOf(s.components)]))
    const slideBefore = before.get(edit.slide)
    const slideAfter = after.get(edit.slide)
    c.ok(`${tag}: the edited slide is still there, by its id`, !!slideAfter, JSON.stringify([...after.keys()]))
    if (!slideAfter) continue
    c.ok(`${tag}: the heading keeps its id and has the new words`, JSON.stringify(slideAfter.get(edit.heading) ?? null).includes('A heading changed by hand'))
    c.ok(`${tag}: the deleted object is gone, with what was inside it`, [edit.deleted, ...edit.inside].every((id) => !slideAfter.has(id)))
    const added = [...slideAfter.values()].filter((o) => !slideBefore.has(o.id))
    c.ok(`${tag}: the new paragraph is a new object`, added.some((o) => JSON.stringify(o).includes('A paragraph added by a script.')), JSON.stringify(added.map((o) => o.id)))
    // The deck's code comes back with its own types (an export may write it inert as text/x-ss-code).
    const codeTypes = (d) => (d.code ?? []).map((x) => `${x.name}:${x.type ?? ''}`)
    c.equal(`${tag}: the deck's code comes back with its own types`, codeTypes(back.deck), codeTypes(first.deck))
    // Every slide nobody touched comes back exactly.
    const untouched = first.deck.slides.filter((s) => s.id !== edit.slide)
    const differ = untouched.filter((s) => JSON.stringify(back.deck.slides.find((b) => b.id === s.id)) !== JSON.stringify(s)).map((s) => s.id)
    c.equal(`${tag}: the other slides come back exactly`, differ, [])
    // Clicks of the deleted object went with it; the slide's other clicks stayed.
    const gone = new Set([edit.deleted, ...edit.inside])
    const oldSlide = first.deck.slides.find((s) => s.id === edit.slide)
    const newSlide = back.deck.slides.find((s) => s.id === edit.slide)
    const keptItems = oldSlide.beats.flatMap((b) => b.items).filter((i) => !gone.has(i.target)).length
    c.equal(`${tag}: the slide keeps its other click animations`, newSlide.beats.flatMap((b) => b.items).length, keptItems)
    c.match(`${tag}: the report says the heading was edited`, report, /Edited: Slide \d+: the text “A heading changed by hand”/)
    c.match(`${tag}: the report says what was removed`, report, /Removed: Slide \d+:/)
    c.match(`${tag}: the report says the paragraph is new`, report, /New: Slide \d+: the text “A paragraph added by a scri/)
    c.match(`${tag}: the page logs no errors when read`, report, /Errors in the deck’s own code<\/h2>\s*<p class="none">None/)
    console.log(`  ${tag}: unchanged ${seconds.toFixed(1)} s; edited:\n    ${[...report.matchAll(/<li>([^<]*)<\/li>/g)].slice(0, 8).map((m) => m[1]).join('\n    ')}`)
  }
  }
  c.equal('no errors in the app window', app.errors, [])
} finally {
  await app.close()
}
c.finish()

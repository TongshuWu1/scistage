// Spec C1.4: the import dialog says only what was found and kept. For each real deck (RL and the four study
// samples): the start dialog's pills and every figure and line of the report are checked against what the
// import actually made (the deck file and the capture), and nothing promises later work ("yet", "later").
import { readFileSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { checker, launchApp } from '../helpers.mjs'
import { allDecks } from './decks.mjs'

const decks = allDecks('import honesty')
const c = checker('import honesty')
const until = async (fn, ms) => { const end = Date.now() + ms; for (;;) { try { if (await fn()) return true } catch {} if (Date.now() > end) return false; await new Promise((r) => setTimeout(r, 300)) } }
const count = (list, test) => list.reduce((n, o) => n + (test(o) ? 1 : 0) + count(o.children ?? [], test), 0)
const num = (text) => Number(/^\s*(\d+)/.exec(text)?.[1] ?? NaN)

for (const deck of decks) {
  const name = basename(deck, '.html')
  const app = await launchApp({}, { home: true })
  const { win } = app
  try {
    await win.setViewportSize({ width: 1440, height: 900 })
    await app.stubOpen([deck])
    await win.getByRole('button', { name: 'Import HTML…' }).click()
    c.ok(`${name}: the start dialog finds the deck`, await until(() => win.locator('.imp-pill').count().then((n) => n > 0), 90_000))
    const pills = await win.locator('.imp-pill').allInnerTexts()
    const start = await win.locator('.imp').innerText()
    if (await win.locator('.imp-size').count()) await win.locator('.imp-size').nth(1).click()
    await win.getByRole('button', { name: 'Import', exact: true }).click()
    c.ok(`${name}: the report comes up`, await until(() => win.locator('.imp-kpi').count().then((n) => n === 4), 300_000))
    for (let i = 0; i < (await win.locator('.imp-sec-head').count()); i++) {
      const h = win.locator('.imp-sec-head').nth(i)
      if ((await h.getAttribute('aria-expanded')) !== 'true') await h.click().catch(() => {})
    }
    await new Promise((r) => setTimeout(r, 500))
    const kpis = await win.locator('.imp-kpi').allInnerTexts()
    const report = await win.locator('.imp').innerText()
    const lib = join(app.library, 'Imports')
    const folder = join(lib, readdirSync(lib)[0])
    const sd = JSON.parse(readFileSync(join(folder, readdirSync(folder).find((f) => f.endsWith('.scistage') && f !== '.scistage')), 'utf8'))
    const full = readFileSync(join(folder, '.scistage', 'import-report.html'), 'utf8')
    const all = (t) => sd.slides.reduce((n, s) => n + count(s.components, t), 0)
    const beats = sd.slides.reduce((n, s) => n + s.beats.length, 0)
    const triggers = sd.slides.reduce((n, s) => n + (s.triggers ?? []).length, 0)
    const keptVideos = /a video whose file could not be copied\s*(\d+)/.exec(report)?.[1]

    // ---- start dialog ----
    c.match(`${name}: the slide count is the deck's`, pills[0], new RegExp(`^${sd.slides.length} slides?`))
    c.equal(`${name}: "Clicks inside slides" only when the import made click steps`, pills.some((p) => /Clicks inside slides/.test(p)), beats > 0)
    const opens = pills.some((p) => /open or change when clicked/.test(p))
    if (opens) c.ok(`${name}: "open or change when clicked" only when something does (a trigger, or a listed click)`, triggers > 0 || /when clicked/.test(report), `${triggers} triggers`)
    const canvasPill = pills.find((p) => /live demos? \(canvas\)/.test(p))
    c.equal(`${name}: the live demos counted are the canvases kept`, canvasPill ? num(canvasPill) : 0, all((o) => o.type === 'canvas'))
    const videoPill = pills.find((p) => /videos?$/.test(p.trim()))
    c.equal(`${name}: the videos counted are the videos kept (or listed as not copied)`, videoPill ? num(videoPill) : 0, all((o) => o.type === 'video') + Number(keptVideos ?? 0))

    // ---- report ----
    c.equal(`${name}: the objects figure is the deck's`, num(kpis[1]), all((o) => o.type !== 'html' && o.type !== 'canvas'))
    c.match(`${name}: and so is the kept-as-HTML figure`, kpis[1], new RegExp(`${all((o) => o.type === 'html' || o.type === 'canvas')} kept as HTML`))
    c.equal(`${name}: the clicks figure is the click steps made`, num(kpis[2]), beats)
    if (beats === 0) c.match(`${name}: with no click steps it says what clicks do instead`, kpis[2], triggers > 0 ? new RegExp(`${triggers} things? that (opens or changes|open or change) when clicked`) : /every slide shows at once/)
    const scripts = /Scripts kept and dropped\s*(\d+) kept · (\d+) dropped/.exec(report)
    const running = (sd.code ?? []).filter((x) => !/added by SciStage/.test(x.name ?? '')).filter((x) => !x.type || /^(module|text\/javascript|application\/javascript)$/.test(x.type)).length
    c.equal(`${name}: the scripts kept are the deck's running code`, Number(scripts?.[1]), running)
    if (running > 0) c.match(`${name}: the code runs in the show, not the editor`, report, /runs in the slide show, never in the editor/)
    for (const [where, text] of [['start dialog', start], ['report', report], ['full report', full.replace(/<[^>]+>/g, ' ')]]) {
      const promise = /[^.\n]*\b(yet|later|coming|soon)\b[^.\n]*/i.exec(text)
      c.ok(`${name}: the ${where} promises nothing for later`, !promise, promise?.[0])
    }
    c.equal(`${name}: no errors in the app window`, app.errors, [])
  } finally {
    await app.close()
  }
}
c.finish()

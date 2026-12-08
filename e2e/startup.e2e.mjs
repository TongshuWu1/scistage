// The presentation the app was started with is loaded once, and what the person does right after it shows is kept.
// Under `npm run e2e:strict` the page is mounted twice: without the guard in the startup effect (app/useFileActions.ts)
// a second, late load put the editor back on slide 1 and dropped the first edits. In `npm run e2e` it always passes.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, FORMAT, launchApp } from './helpers.mjs'

const t = checker('startup')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const text = (id, words) => ({ id, type: 'text', layout: { x: 100, y: 100, w: 800, h: 120 }, props: { content: [{ type: 'p', runs: [{ text: words }] }] } })
const deck = { schemaVersion: FORMAT, title: 'Startup', slides: [{ id: 's1', components: [text('a', 'One')] }, { id: 's2', components: [text('b', 'Two')] }] }
const dir = join(library, 'Startup')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Startup.scistage')
writeFileSync(file, JSON.stringify(deck))

const s = await launchApp({}, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')
// At once, before any second answer could arrive: go to slide 2 and add a slide after it.
await win.locator('.thumb').nth(1).click()
await win.keyboard.press('Control+M')
// Long enough for a late load to land (it came within about a second when it happened).
await win.waitForTimeout(2500)
const where = await win.locator('footer.status span').first().innerText()
t.equal('the slide picked right after the start is still the one shown', where, 'Slide 3 of 3')
t.equal('the slide added right after the start is still there', await win.locator('.thumb').count(), 3)
await win.waitForTimeout(1500)
t.equal('and it was saved', JSON.parse(readFileSync(file, 'utf8')).slides.length, 3)
t.equal('no errors', s.errors, [])
await s.close()
t.finish()

// W18 first talk basics (design/fixes-area-1.md, audit area 8): typing on a selected text box writes into it (W18.1),
// body parts start as a bulleted list and the Text tab has a List row (W18.2), an inserted picture takes the slide's
// empty body part in one undo step, or else stays under the title (W18.3), and the equation hint speaks plainly with
// an example to click (W18.4).
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, fixture, launchApp } from './helpers.mjs'

const t = checker('firsttalk')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-firsttalk-'))
const s = await launchApp({}, { library, userData })
const { win } = s
const file = join(library, 'Example presentation', 'Example presentation.scistage')
const read = () => JSON.parse(readFileSync(file, 'utf8'))
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const wait = (ms) => win.waitForTimeout(ms)
const stage = win.locator('main.canvas .stage').first()
const at = async (x, y) => { const b = await stage.boundingBox(); return [b.x + (x / 1920) * b.width, b.y + (y / 1080) * b.height] }
const undoTip = () => win.locator('.toolbar button[aria-label^="Undo"]').getAttribute('aria-label')
const pickTab = async (name) => { await win.locator('.props [role=tablist]').getByRole('tab', { name, exact: true }).click(); await wait(200) }
const words = (c) => (c?.props.content ?? []).map((p) => p.runs.map((r) => r.text ?? '').join('')).join('\n')
const lists = (c) => (c?.props.content ?? []).map((p) => p.list)
const clear = async () => { await win.keyboard.press('Escape'); await win.keyboard.press('Escape'); await wait(100) }

/** Adds a slide after the open one and returns its id (a Title and content slide). */
const newSlide = async () => {
  const before = new Set(read().slides.map((x) => x.id))
  await win.waitForSelector('.thumb')
  await s.menu('addSlide')
  let id = null
  const found = await until(() => (id = read().slides.find((x) => !before.has(x.id))?.id ?? null) !== null, 10000)
  if (!found) throw new Error('no new slide in the file: ' + JSON.stringify(s.errors).slice(0, 1500))
  await wait(300)
  return id
}
const slideComps = (id) => read().slides.find((x) => x.id === id)?.components ?? []
const part = (id, role) => slideComps(id).find((c) => c.role === role)

// ---------- W18.2: a new slide's body part is a bulleted list, and its hint shows the bullet
const one = await newSlide()
await until(() => !!part(one, 'body'))
t.equal('W18.2: the new slide\'s body part is stored as one empty bulleted paragraph', part(one, 'body')?.props.content, [{ type: 'p', list: 'bullet', level: 0, runs: [] }], JSON.stringify(slideComps(one)))
t.equal('W18.2: its hint shows a bullet', await win.locator(`main.canvas .comp[data-id="${part(one, 'body').id}"] .rt-placeholder p[data-list="bullet"]`).count(), 1)
t.equal('W18.2: the title is not a list', lists(part(one, 'title')), [])

// ---------- W18.1: typing with one text box selected writes into it
await clear()
await win.mouse.click(...(await at(960, 135))); await wait(200)
await win.keyboard.type('Hello', { delay: 40 }); await clear()
t.ok('W18.1: one click on the empty title, then typing: the title holds the words', await until(() => words(part(one, 'title')) === 'Hello'), JSON.stringify(part(one, 'title')?.props.content))
await win.mouse.click(...(await at(960, 590))); await wait(200)
await win.keyboard.type('First point', { delay: 40 }); await clear()
t.ok('W18.1: one click on the empty body, then typing: the words are there…', await until(() => words(part(one, 'body')) === 'First point'), JSON.stringify(part(one, 'body')?.props.content))
t.equal('W18.2: …and keep the bullet', lists(part(one, 'body')), ['bullet'])
await win.mouse.click(...(await at(300, 260))); await wait(200)
await win.keyboard.type('!', { delay: 40 }); await clear()
t.ok('W18.1: typing on a selected box with words adds at the end', await until(() => words(part(one, 'body')) === 'First point!'), words(part(one, 'body')))

// ---------- W18.2: the List row (None, Bullets, Numbers) sets the whole box
await win.mouse.click(...(await at(300, 260))); await wait(200)
await pickTab('Text')
const listRow = win.locator('.props [role=radiogroup][aria-label="List"]')
t.equal('W18.2: the List row shows Bullets for the bulleted box', await listRow.locator('[aria-checked=true]').innerText(), 'Bullets')
await listRow.getByRole('radio', { name: 'Numbers' }).click()
t.ok('W18.2: Numbers numbers the box', await until(() => lists(part(one, 'body')).every((l) => l === 'number')))
await listRow.getByRole('radio', { name: 'None' }).click()
t.ok('W18.2: None makes it plain', await until(() => lists(part(one, 'body')).every((l) => l === null)))
await clear()

// ---------- W18.3: an inserted picture takes the empty body part, in one undo step
const two = await newSlide()
const body = part(two, 'body')
const n2 = slideComps(two).length
await s.stubOpen([fixture('photo.png')])
await s.menu('addImage')
const pic = () => slideComps(two).find((c) => c.type === 'image')
t.ok('W18.3: the picture is added and the empty body part goes', await until(() => pic() && !part(two, 'body')), JSON.stringify(slideComps(two).map((c) => [c.type, c.role])))
const b = body.layout
const p = pic()?.layout
t.ok(`W18.3: the picture keeps its own shape (4:3) inside the part's box, centred (${JSON.stringify(p)})`, !!p && p.x >= b.x && p.y >= b.y && p.x + p.w <= b.x + b.w + 1 && p.y + p.h <= b.y + b.h + 1 && Math.abs(p.w / p.h - 4 / 3) < 0.01 && Math.abs(p.x + p.w / 2 - (b.x + b.w / 2)) <= 1 && Math.abs(p.y + p.h / 2 - (b.y + b.h / 2)) <= 1)
t.equal('W18.3: one undo step, "Add picture"', await undoTip(), 'Undo: Add picture')
await s.stubOpen([fixture('photo.png')])
await s.menu('addImage')
const pics = () => slideComps(two).filter((c) => c.type === 'image')
t.ok('W18.3: a second picture (no empty part left) is added', await until(() => pics().length === 2))
const q = pics()[1]?.layout
t.ok(`W18.3: …at most 60 % of the slide high, under the title (${JSON.stringify(q)})`, !!q && q.h <= 648 && q.y >= 190)
await clear()
await win.keyboard.press('Control+z'); await wait(300)
await win.keyboard.press('Control+z'); await wait(300)
t.ok('W18.3: two undos: both pictures gone and the empty bulleted part is back where it was', await until(() => pics().length === 0 && JSON.stringify(part(two, 'body')?.layout) === JSON.stringify(b) && slideComps(two).length === n2))

// ---------- W18.4: the equation hint in plain words, with an example to click
await clear()
await s.menu('addEquation'); await wait(300)
const hint = await win.locator('.props .prop-hint', { hasText: 'LaTeX' }).first().innerText()
t.ok(`W18.4: the hint says LaTeX in plain words, not KaTeX (${hint})`, /LaTeX/.test(hint) && !/KaTeX/.test(hint))
await win.locator('.props .prop-example').click(); await wait(400)
t.ok('W18.4: clicking the example puts it in the equation', await until(() => slideComps(two).some((c) => c.type === 'latex' && c.props.latex === '\\frac{a}{b}')))

// ---------- W18 follow-ups (design, after the audit of PR 106)
// A new Text-tool box whose first edit ends as one empty bullet goes away and leaves no undo step.
await clear()
await win.mouse.click(...(await at(960, 1050))); await wait(100)
const three = await newSlide()
const tipBefore = await undoTip()
const n3 = slideComps(three).length
await s.menu('addText'); await wait(300)
await win.keyboard.press('Control+Shift+8'); await wait(150)
await win.keyboard.press('Escape'); await wait(1500)
t.equal('follow-up: a Text-tool box left as one empty bullet goes away', [slideComps(three).length, await win.locator('main.canvas .comp.type-text').count()], [n3, 2])
t.equal('follow-up: …and leaves no undo step', await undoTip(), tipBefore)

// S1: Select all, then Backspace, in a bulleted box keeps the bullet.
await clear()
await win.mouse.click(...(await at(960, 590))); await wait(200)
await win.keyboard.type('one', { delay: 30 }); await win.keyboard.press('Enter'); await win.keyboard.type('two', { delay: 30 })
await win.keyboard.press('Control+a'); await win.keyboard.press('Backspace'); await wait(150)
await clear()
t.ok('S1: Select all + Backspace in a bulleted box of two lines keeps one empty bullet', await until(() => JSON.stringify(part(three, 'body')?.props.content) === JSON.stringify([{ type: 'p', list: 'bullet', level: 0, runs: [] }])), JSON.stringify(part(three, 'body')?.props.content))

await win.mouse.click(...(await at(960, 590))); await wait(200)
await win.keyboard.type('only', { delay: 30 })
await win.keyboard.press('Control+a'); await win.keyboard.press('Backspace'); await wait(150)
await clear()
t.ok('S1: …and of one line', await until(() => JSON.stringify(part(three, 'body')?.props.content) === JSON.stringify([{ type: 'p', list: 'bullet', level: 0, runs: [] }])), JSON.stringify(part(three, 'body')?.props.content))
await win.mouse.click(...(await at(960, 590))); await wait(200)
await win.keyboard.type('x', { delay: 30 }); await win.keyboard.press('Backspace'); await win.keyboard.press('Backspace'); await wait(150)
await clear()
t.ok('S1: Backspace on the empty bullet still makes it plain', await until(() => JSON.stringify(part(three, 'body')?.props.content) === '[]'), JSON.stringify(part(three, 'body')?.props.content))
// The empty part goes back to a bulleted one for the next check, as a new slide's is.
await win.mouse.click(...(await at(960, 590))); await wait(200)
await pickTab('Text')
await win.locator('.props [role=radiogroup][aria-label="List"]').getByRole('radio', { name: 'Bullets' }).click(); await wait(300)
await clear()

// S3: Insert > Equation takes the empty body part: its own size, centred in the part's box, in one undo step.
await clear()
const body3 = part(three, 'body').layout
await s.menu('addEquation'); await wait(400)
const eq3 = () => slideComps(three).find((c) => c.type === 'latex')
t.ok('S3: the equation is added and the empty body part goes', await until(() => !!eq3() && !part(three, 'body')), JSON.stringify(slideComps(three).map((c) => [c.type, c.role])))
const e3 = eq3()?.layout
t.ok(`S3: …at its own size (1000 x 200), centred in the part's box (${JSON.stringify(e3)})`, !!e3 && e3.w === 1000 && e3.h === 200 && Math.abs(e3.x + e3.w / 2 - (body3.x + body3.w / 2)) <= 1 && Math.abs(e3.y + e3.h / 2 - (body3.y + body3.h / 2)) <= 1)
t.equal('S3: one undo step, "Add equation"', await undoTip(), 'Undo: Add equation')
await clear(); await win.mouse.click(...(await at(1800, 1000))); await wait(150)
await win.keyboard.press('Control+z'); await wait(400)
t.ok('S3: one undo brings the empty part back and takes the equation away', await until(() => !eq3() && JSON.stringify(part(three, 'body')?.layout) === JSON.stringify(body3)))

// A double-click on a LOCKED text box edits its words (Lock guards place and size); a drag on it still never moves it.
await clear()
await win.mouse.click(...(await at(600, 135))); await wait(200)
await win.keyboard.type('Locked', { delay: 30 }); await clear()
await until(() => words(part(three, 'title')) === 'Locked')
await win.mouse.click(...(await at(1500, 135))); await wait(200)
await win.keyboard.press('Control+Shift+L')
t.ok('locked: the title is locked', await until(() => part(three, 'title')?.locked === true))
await clear()
const tb = part(three, 'title').layout
await win.mouse.dblclick(...(await at(1500, 135))); await wait(300)
t.equal('locked: a double-click opens it for typing', await win.locator('main.canvas [contenteditable=true]').count(), 1)
await win.keyboard.press('Control+End'); await win.keyboard.type(' title', { delay: 30 }); await clear()
t.ok('locked: …and the words typed land', await until(() => words(part(three, 'title')) === 'Locked title'), words(part(three, 'title')))
const [fx, fy] = await at(1500, 135); const [gx, gy] = await at(1700, 400)
await win.mouse.move(fx, fy); await win.mouse.down(); await win.mouse.move(gx, gy, { steps: 6 }); await win.mouse.up(); await wait(300)
t.equal('locked: a drag on it still does not move it', part(three, 'title').layout, tb)

t.equal('no errors in the console', s.errors, [])
await s.close()
t.finish()

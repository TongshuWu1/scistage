// Click animations on the slides of an imported HTML deck (spec A1c). Those objects are drawn by the page's
// own CSS in a shadow root, so the animations are read from there: effects come and go, a move is a shift
// that leaves the page layout alone, a leaving object stays until its animation is over, and a list comes
// in item by item. Checked in the editor's preview, the slide show and the exported file (the deck's own page, spec I 9).
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checker, fixture, launchApp, launchBrowser, outputDir } from './helpers.mjs'

const t = checker('htmlmotion')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const dir = join(library, 'HTML deck')
mkdirSync(join(dir, 'assets'), { recursive: true })
const file = join(dir, 'HTML deck.scistage')

// The fixture is a format 5 deck (before clicks had animations). Here it gets clicks, as format 6.
const deck = JSON.parse(readFileSync(fixture('html-deck.scistage'), 'utf8'))
const noStep = (c) => { delete c.step; (c.children ?? []).forEach(noStep); return c }
deck.schemaVersion = 6
deck.clips = []
for (const s of deck.slides) { s.components = s.components.filter((c) => c.type !== 'line').map(noStep); s.beats = [] }
const [one, two] = deck.slides
const textLike = one.components.find((c) => c.id === 'sub-1')
one.beats = [
  { id: 'c1', items: [{ id: 'a1', target: 'sub-1', clip: 'fly-in', at: 0, params: { direction: 'left', distance: 300 } }] },
  { id: 'c2', items: [{ id: 'a3', target: 'title-1', clip: 'flash-color', at: 0, params: { color: '#ffaa00' } }, { id: 'a4', target: 'sub-1', clip: 'pulse', at: 0 }, { id: 'a2', target: 'kicker-1', clip: 'fade-in', at: 200 }] },
  // title-1 sits at x 112, y 340 in the file: click 3 moves it 40 right and 60 down.
  { id: 'c3', items: [{ id: 'a5', target: 'title-1', clip: 'change', at: 0, set: { 'layout.x': 152, 'layout.y': 400 } }] },
  { id: 'c4', items: [{ id: 'a6', target: 'kicker-1', clip: 'fade-out', at: 0 }] }
]
// A list that comes in item by item, each the way the list itself came in.
two.components.push({
  ...structuredClone(textLike),
  id: 'list-2',
  name: 'Points',
  layout: { x: 112, y: 800, w: 600, h: 90 },
  html: { tag: 'ul' },
  props: { ...structuredClone(textLike.props), reveal: 'paragraphs', content: ['first', 'second', 'third'].map((text) => ({ type: 'p', list: 'bullet', level: 0, runs: [{ text }] })) }
})
two.beats = [{ id: 'd1', items: [{ id: 'b1', target: 'list-2', clip: 'fade-in', at: 0 }] }]
// A slide without a page root: its object is placed freely, at SciStage's own x/y and size.
deck.slides.push({
  ...structuredClone(one),
  id: 'slide-3',
  root: undefined,
  components: [{ ...structuredClone(textLike), id: 'free-3', layout: { x: 200, y: 300, w: 600, h: 80 } }],
  beats: [{ id: 'e1', items: [{ id: 'f1', target: 'free-3', clip: 'change', at: 0, set: { 'layout.x': 500, 'layout.w': 900 } }] }]
})
delete deck.slides[2].root
writeFileSync(file, JSON.stringify(deck))

const s = await launchApp({}, { library, home: true, args: [file] })
const { win } = s
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
await win.waitForSelector('.thumb')
t.equal('the deck opens with its clicks', [await win.locator('.step-chip').count(), s.errors.filter((e) => !/Autofill|DevTools/.test(e))], [5, []])

/** Read from the shadow root of the slide that `within` shows. `fn` gets the root and helpers; it is sent as text. */
const inPage = (page, within, fn, arg) => page.evaluate(({ within, src, arg }) => {
  // The exported page (spec I 9) holds the slides themselves: the root is the slide that shows.
  const cur = within === 'doc' ? document.querySelector('[data-ss-root][data-ss-current]') : null
  const root = cur ? { querySelector: (q) => cur.querySelector(q), querySelectorAll: (q) => cur.querySelectorAll(q), getAnimations: () => cur.getAnimations({ subtree: true }) } : document.querySelector(`${within} .html-host`).shadowRoot
  const el = (id) => root.querySelector(`[data-ss-id="${id}"]`)
  const names = (a) => [...new Set(a.effect.getKeyframes().flatMap((k) => Object.keys(k)))].filter((k) => !['offset', 'easing', 'composite', 'computedOffset'].includes(k)).sort().join()
  const idOf = (a) => a.effect.target.closest('[data-ss-id]')?.getAttribute('data-ss-id') + (a.effect.target.hasAttribute('data-ss-para') ? '/' + a.effect.target.getAttribute('data-ss-para') : '')
  // eslint-disable-next-line no-new-func
  return new Function('root', 'el', 'names', 'idOf', 'arg', `return (${src})(root, el, names, idOf, arg)`)(root, el, names, idOf, arg)
}, { within, src: fn.toString(), arg })

/** Step through the three slides on a page that shows them (the app's show or the exported file). */
const playAll = async (page, name, doc = false) => {
  const P = doc ? 'doc' : '.presenter'
  const read = (fn, arg) => inPage(page, P, fn, arg)
  const key = (k) => page.keyboard.press(k)
  const at = (slide, step) => until(async () => (await page.locator(doc ? 'html' : P).evaluate((p, doc) => doc ? [Number(p.dataset.ssSlide), Number(p.dataset.ssStep)] : [Number(p.dataset.slide), Number(p.dataset.step)], doc)).join() === `${slide},${step}`)
  const running = () => read((root, el, names, idOf) => root.getAnimations().filter((a) => a.playState === 'running').map((a) => [idOf(a), names(a), a.effect.getTiming().delay, a.effect.composite].join(' ')).sort())
  const freeze = (ms) => read((root, el, names, idOf, ms) => root.getAnimations().forEach((a) => { a.pause(); a.currentTime = ms }), ms)
  const finish = () => read((root) => root.getAnimations().forEach((a) => a.finish()))
  const hidden = () => read((root) => [...root.querySelectorAll('[data-ss-id][data-ss-hidden]')].map((e) => e.getAttribute('data-ss-id')).sort())
  const box = (id) => read((root, el, names, idOf, id) => { const r = el(id).getBoundingClientRect(); const s = el(id).closest('.ss-frame').getBoundingClientRect(); const k = 1600 / s.width; return [r.x - s.x, r.y - s.y, r.width, r.height].map((v) => Math.round(v * k)) }, id)
  const css = (id, prop) => read((root, el, names, idOf, [id, prop]) => getComputedStyle(el(id))[prop], [id, prop])

  await at(1, 0)
  t.equal(`${name}, start: the two that come later are hidden in place`, await hidden(), ['kicker-1', 'sub-1'])
  const home = { title: await box('title-1'), sub: await box('sub-1'), kicker: await box('kicker-1') }
  t.ok(`${name}, start: the page laid the slide out (title below the kicker's room)`, home.title[1] > home.kicker[1] && home.sub[1] > home.title[1], JSON.stringify(home))

  await key('ArrowRight'); await at(1, 1)
  t.equal(`${name}, click 1: the subtitle flies in as a shift`, await running(), ['sub-1 opacity 0 replace', 'sub-1 translate 0 add', 'sub-1 visibility 0 replace'])
  t.equal(`${name}, click 1: it is shown, the kicker not yet`, await hidden(), ['kicker-1'])
  await freeze(150)
  const mid = await box('sub-1')
  t.ok(`${name}, click 1: part-way the subtitle is left of its place`, mid[0] < home.sub[0] && mid[0] > home.sub[0] - 300 && mid[1] === home.sub[1], `${mid} vs ${home.sub}`)
  t.equal(`${name}, click 1: the title did not move`, await box('title-1'), home.title)
  if (name === 'show') await page.screenshot({ path: join(outputDir, 'a1c-fly-in-middle.png') })
  await finish()
  t.equal(`${name}, click 1: the subtitle lands in its place in the page`, [await box('sub-1'), await css('sub-1', 'translate')], [home.sub, 'none'])

  await key('ArrowRight'); await at(1, 2)
  t.equal(`${name}, click 2: the title flashes its colour, the subtitle pulses, the kicker fades in 0.2 s later`, [await running(), await hidden()], [['kicker-1 opacity 200 replace', 'kicker-1 visibility 200 replace', 'sub-1 scale 0 replace', 'title-1 color 0 replace'], []])
  await freeze(100)
  t.equal(`${name}, click 2: the kicker waits unseen for its turn`, await css('kicker-1', 'opacity'), '0')
  t.equal(`${name}, click 2: the flash starts and ends on the page's own colour`, await read((root) => root.getAnimations().find((a) => a.effect.getKeyframes().some((k) => k.color)).effect.getKeyframes().map((k) => k.color ?? null)), [null, 'rgb(255, 170, 0)', null])
  await freeze(250)
  t.equal(`${name}, click 2: half-way the title is amber`, await css('title-1', 'color'), 'rgb(255, 170, 0)')
  await finish()
  t.equal(`${name}, click 2: then its own colour again`, await css('title-1', 'color'), 'rgb(56, 189, 248)')

  await key('ArrowRight'); await at(1, 3)
  t.equal(`${name}, click 3: the title's move plays as two shifts`, await running(), ['title-1 translate 0 add', 'title-1 translate 0 add'])
  await freeze(0)
  t.equal(`${name}, click 3: it starts where it was`, await box('title-1'), home.title)
  await finish()
  t.equal(`${name}, click 3: it ends 40 right and 60 down, by a shift`, [await box('title-1'), await css('title-1', 'translate')], [[home.title[0] + 40, home.title[1] + 60, home.title[2], home.title[3]], '40px 60px'])
  t.equal(`${name}, click 3: the page layout did not change for the others`, [await box('sub-1'), await box('kicker-1')], [home.sub, home.kicker])

  await key('ArrowRight'); await at(1, 4)
  t.equal(`${name}, click 4: the kicker fades out, still shown while it does`, [await running(), await hidden()], [['kicker-1 opacity 0 replace', 'kicker-1 visibility 0 replace'], []])
  await finish()
  t.ok(`${name}, click 4: then it is hidden, and keeps its room`, await until(async () => (await hidden()).join() === 'kicker-1'), (await hidden()).join())
  t.equal(`${name}, click 4: the title stays moved`, await box('title-1'), [home.title[0] + 40, home.title[1] + 60, home.title[2], home.title[3]])
  await key('ArrowLeft'); await at(1, 3)
  t.equal(`${name}, back to click 3: the kicker is there again, nothing plays`, [await hidden(), await running()], [[], []])
  await key('ArrowRight'); await at(1, 4); await finish()

  // ---- slide 2: a list, item by item
  await key('ArrowRight'); await at(2, 0)
  const items = () => read((root, el) => [...el('list-2').querySelectorAll('li')].map((li) => (el('list-2').hasAttribute('data-ss-hidden') || li.hasAttribute('data-ss-hidden') ? '-' : li.textContent)))
  t.equal(`${name}, list: not there at the start`, await items(), ['-', '-', '-'])
  const listBox = await box('list-2')
  await key('ArrowRight'); await at(2, 1)
  t.equal(`${name}, list, click 1: the list fades in with its first item`, [await running(), await items()], [['list-2 opacity 0 replace', 'list-2 visibility 0 replace'], ['first', '-', '-']])
  await finish()
  await key('ArrowRight'); await at(2, 2)
  t.equal(`${name}, list, click 2: the second item fades in by itself`, [await running(), await items()], [['list-2/1 opacity 0 replace'], ['first', 'second', '-']])
  await finish()
  await key('ArrowRight'); await at(2, 3)
  t.equal(`${name}, list, click 3: then the third`, [await running(), await items()], [['list-2/2 opacity 0 replace'], ['first', 'second', 'third']])
  t.equal(`${name}, list: its size never changed (hidden items keep their room)`, await box('list-2'), listBox)
  await finish()

  // ---- slide 3: a freely placed object changes place and size
  await key('ArrowRight'); await at(3, 0)
  t.equal(`${name}, free object: at its x and width`, (await box('free-3')).slice(0, 3), [200, 300, 600])
  await key('ArrowRight'); await at(3, 1)
  t.equal(`${name}, free object, click 1: the move is a shift, the width plays too`, await running(), ['free-3 translate 0 add', 'free-3 width 0 replace'])
  await freeze(0)
  t.equal(`${name}, free object, click 1: it starts where it was`, (await box('free-3')).slice(0, 3), [200, 300, 600])
  await finish()
  t.equal(`${name}, free object, click 1: it ends at the new x and width`, (await box('free-3')).slice(0, 3), [500, 300, 900])
}

// ============================================================ the editor
const E = 'main.canvas'
const chip = (n) => win.locator(`.step-chip[data-click="${n}"]`)
await chip(3).click(); await win.waitForTimeout(200)
t.equal('editor, click 3 selected: the title is drawn moved, as a shift', await inPage(win, E, (root, el) => getComputedStyle(el('title-1')).translate), '40px 60px')
await chip(2).click(); await win.waitForTimeout(200)
t.equal('editor, click 2 selected: the title is in its place', await inPage(win, E, (root, el) => getComputedStyle(el('title-1')).translate), 'none')
// The page's own CSS counts and styles the children of an element, so a text gets nothing extra inside it
// unless it shows its paragraphs one by one (none on this slide does).
t.equal('texts that are not One by one: no paragraph marks and no extra element around plain words', await inPage(win, E, (root) => [root.querySelectorAll('[data-ss-para]').length, [...root.querySelectorAll('[data-ss-id] span')].filter((x) => x.style.display === 'contents' && !x.hasAttribute('data-ss-id')).length]), [0, 0])
// Click badges and faint later-click objects, as on SciStage's own objects, placed from the element rectangles.
const marks = () => win.evaluate(() => {
  const root = document.querySelector('main.canvas .html-host').shadowRoot
  return [...document.querySelectorAll('main.canvas .html-mark')].map((m) => {
    const id = m.getAttribute('data-html-mark')
    const [a, b] = [m.getBoundingClientRect(), root.querySelector(`[data-ss-id="${id}"]`).getBoundingClientRect()]
    const on = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.width - b.width), Math.abs(a.height - b.height)) < 1
    return [id, m.querySelector('.step-badge')?.textContent ?? '', m.classList.contains('ghost') ? 'ghost' : '', m.classList.contains('marked') ? 'marked' : '', on ? 'on its element' : 'OFF'].filter(Boolean).join(' | ')
  }).sort()
})
const look = (id) => inPage(win, E, (root, el, names, idOf, id) => [el(id).hasAttribute('data-ss-later') ? 'ghost' : el(id).hasAttribute('data-ss-hidden') ? 'hidden' : 'shown', getComputedStyle(el(id)).opacity].join(' '), id)
const settle = () => win.waitForTimeout(250)
await chip(1).click(); await win.mouse.move(5, 5); await settle()
t.equal('editor, click 1: each animated element has its badge; the kicker, which comes on click 2, is a ghost', await marks(), ['kicker-1 | 2→4 | ghost | on its element', 'sub-1 | 1 | on its element', 'title-1 | →3 | on its element'])
t.equal('editor, click 1: the kicker is drawn faint by the page', await look('kicker-1'), 'ghost 0.25')
const titleAt = await inPage(win, E, (root, el) => el('title-1').getBoundingClientRect().y)
await win.screenshot({ path: join(outputDir, 'a1c-editor-click-1.png') })
await win.locator('.step-eye').click(); await win.mouse.move(5, 5); await settle()
t.equal('editor, later clicks hidden: the kicker is hidden in place, without badge or frame', [await look('kicker-1'), await marks(), await inPage(win, E, (root, el) => el('title-1').getBoundingClientRect().y)], ['hidden 1', ['sub-1 | 1 | on its element', 'title-1 | →3 | on its element'], titleAt])
await win.locator('.step-eye').click(); await settle()
await chip(2).hover(); await settle()
t.equal('editor, pointing at click 2: what it animates is framed', (await marks()).filter((m) => m.includes('marked')).map((m) => m.split(' | ')[0]), ['kicker-1', 'sub-1', 'title-1'])
await chip(2).click(); await win.mouse.move(5, 5); await settle()
t.equal('editor, click 2: the kicker is there now', [await look('kicker-1'), (await marks()).find((m) => m.startsWith('kicker'))], ['shown 1', 'kicker-1 | 2→4 | on its element'])
await win.screenshot({ path: join(outputDir, 'a1c-editor-click-2.png') })
// Select the title on click 2: the Animation tab says what will not animate.
{
  const r = await inPage(win, E, (root, el) => { const b = el('title-1').getBoundingClientRect(); return [b.x + 40, b.y + 20] })
  await win.mouse.click(r[0], r[1]); await settle()
  await win.getByRole('tab', { name: 'Animation', exact: true }).click(); await settle()
  const hints = await win.locator('.dock .prop-hint, .dock .hint').allInnerTexts()
  t.ok('editor, imported element selected on a click: one line says colour changes do not animate, and nothing offers recolouring', hints.some((h) => h === "Color and see-through changes don't animate on imported elements yet.") && !hints.some((h) => /recolor it now/.test(h)), JSON.stringify(hints))
  await win.keyboard.press('Escape'); await settle()
}
await chip(1).click(); await win.waitForTimeout(150)
await win.locator('.step-play').click()
t.ok('editor, Play click 1: the fly-in plays on the page element', await until(async () => (await inPage(win, E, (root, el, names, idOf) => root.getAnimations().map((a) => idOf(a) + ' ' + names(a)).sort().join('; '))) === 'sub-1 opacity; sub-1 translate; sub-1 visibility', 2000))
t.ok('editor, Play click 1: then the editor is back', await until(async () => (await win.locator('.click-label').count()) === 1 && (await inPage(win, E, (root) => root.getAnimations().length)) === 0, 4000))

// ============================================================ the slide show
await chip(0).click(); await win.waitForTimeout(100)
await s.menu('present'); await win.waitForSelector('.presenter .html-host')
await playAll(win, 'show')
await win.keyboard.press('Escape'); await win.waitForSelector('.presenter', { state: 'detached' })

// ============================================================ the exported file
const html = join(mkdtempSync(join(tmpdir(), 'scistage-htmlmotion-')), 'deck.html')
await s.stubSave(html); await s.menu('exportHtml')
t.ok('exported as one file', await until(async () => /Exported/.test(await s.status().catch(() => '')), 30000))
{
  const { browser, context } = await launchBrowser()
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(pathToFileURL(html).href); await page.waitForSelector('[data-ss-root][data-ss-current]')
  await page.waitForTimeout(400)
  await playAll(page, 'exported file', true)
  t.equal('exported file: no errors', errors, [])
  await browser.close()
}

t.equal('no errors in the app', s.errors.filter((e) => !/Autofill|DevTools/.test(e)), [])
await s.close()
t.finish()

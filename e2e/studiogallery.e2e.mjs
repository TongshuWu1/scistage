// Spec A4b part 4, behind the Studio switch: the Animations tab (gallery), the drop card (a draft until Apply),
// a module's chip in the click strip (drag or Alt+arrow to move it), the module's section in the Animation tab,
// and the "Dimmed" mark. Screenshots for design: frames B (Reveal) and C (Focus) of the v3 mockup.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, FORMAT, launchApp, outputDir } from './helpers.mjs'

const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}

const t = checker('studio gallery')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const p = (text) => [{ type: 'p', runs: [{ text }] }]
const card = (id, x, name, text) => ({ id, name, type: 'shape', layout: { x, y: 300, w: 500, h: 560 }, props: { shape: 'roundRect', fill: '#fbf7ef', content: p(text), color: '#222222' } })
const deck = {
  schemaVersion: FORMAT,
  title: 'Gallery',
  slides: [
    {
      id: 's',
      components: [
        { id: 'title', name: 'Title', type: 'text', role: 'title', layout: { x: 120, y: 60, w: 1400, h: 120 }, props: { content: p('When the reward is wrong') } },
        card('vacuum', 120, 'Card: vacuum', 'vacuum'),
        card('boat', 710, 'Card: boat race', 'boat race'),
        card('game', 1300, 'Card: game', 'game'),
        { id: 'better', name: 'Better reward', type: 'shape', layout: { x: 760, y: 700, w: 400, h: 120 }, props: { shape: 'rect', fill: '#d6e4ff', content: p('Better reward'), color: '#222222' } },
        { id: 'take', name: 'Takeaway', type: 'text', layout: { x: 120, y: 920, w: 1600, h: 80 }, props: { content: p('The agent optimises what you reward, not what you meant.') } }
      ],
      beats: [
        { id: 'b1', items: [{ id: 'v-in', target: 'vacuum', clip: 'fade-in', at: 0 }, { id: 'b-in', target: 'boat', clip: 'fade-in', at: 0 }, { id: 'g-in', target: 'game', clip: 'fade-in', at: 0 }] },
        { id: 'b2', items: [{ id: 't-in', target: 'take', clip: 'fade-in', at: 0 }] }
      ]
    },
    // Audit F1: objects with no name are named by their words, as in the Objects list, never by id.
    {
      id: 'u',
      components: [
        { id: 'text-1', type: 'text', role: 'title', layout: { x: 120, y: 60, w: 1400, h: 120 }, props: { content: p('Unnamed things') } },
        { id: 'text-2', type: 'text', layout: { x: 120, y: 300, w: 700, h: 120 }, props: { content: p('Author Name · Institution') } },
        { id: 'text-3', type: 'text', layout: { x: 120, y: 600, w: 700, h: 120 }, props: { content: p('Results') } },
        { id: 'shape-1', type: 'shape', layout: { x: 1100, y: 500, w: 400, h: 300 }, props: { shape: 'ellipse', fill: '#d6e4ff' } }
      ],
      beats: []
    },
    // Audit F3: nothing else to dim.
    {
      id: 'lone',
      components: [
        { id: 'lt', type: 'text', role: 'title', layout: { x: 120, y: 60, w: 1400, h: 120 }, props: { content: p('Alone') } },
        { id: 'lb', type: 'text', layout: { x: 120, y: 400, w: 1400, h: 200 }, props: { content: p('The only thing here') } }
      ],
      beats: []
    }
  ]
}
const dir = join(library, 'Gallery')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Gallery.scistage')
writeFileSync(file, JSON.stringify(deck))
const read = () => JSON.parse(readFileSync(file, 'utf8'))
const slide = (i = 0) => read().slides[i]

const s = await launchApp({}, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')
const shots = join(outputDir, 'studio-a4b')
mkdirSync(shots, { recursive: true })
const shot = (name) => win.screenshot({ path: join(shots, `${name}.png`) })
const st = await win.locator('main.canvas .stage').first().boundingBox()
const k = st.width / 1920
const at = (x, y, mods) => win.mouse.click(st.x + x * k, st.y + y * k, mods ? { modifiers: mods } : undefined)
const card$ = win.locator('.drop-card')
const saved = async (fn) => until(async () => fn(slide()), 4000)

// ---- the gallery ----
await win.getByRole('tab', { name: 'Animations' }).click()
const names = async () => win.locator('.anim-card .anim-name').allInnerTexts()
t.ok('the gallery has the modules and the effects', ['Reveal', 'Focus', 'Unfocus', 'Fade in'].every((n) => names().then((l) => l.includes(n))) && (await names()).includes('Focus'))
await win.getByRole('button', { name: 'Comes in', exact: true }).click()
t.ok('Comes in: only entrances', !(await names()).includes('Focus') && (await names()).includes('Fade in'))
await win.getByRole('button', { name: 'All', exact: true }).click()
await win.getByRole('searchbox', { name: 'Search animations' }).fill('foc')
t.equal('search "foc": Focus and Unfocus', await names(), ['Focus', 'Unfocus'])
await win.getByRole('searchbox', { name: 'Search animations' }).fill('')
const small = await win.evaluate(() => [...document.querySelectorAll('.anim-tab *, .step-strip *')].filter((e) => e.childNodes.length && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 11).map((e) => e.textContent))
t.equal('nothing under 11 px in the gallery and strip', small, [])
// Design (A4b polish): no tile name is ever cut; a long one wraps, two lines at most.
const tileNames = () => win.locator('.anim-name').evaluateAll((els) => els.map((e) => ({ name: e.textContent, cut: e.scrollWidth > e.clientWidth + 0.5 || e.scrollHeight > e.clientHeight + 0.5, lines: Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight) - 0.4) })))
const names0 = await tileNames()
t.equal('every tile name shows whole', names0.filter((n) => n.cut).map((n) => n.name), [])
t.equal('and in two lines at most', names0.filter((n) => n.lines > 2).map((n) => n.name), [])

// ---- Focus on click 2 (frame C) ----
await win.locator('.step-chip[data-click="2"]').click()
await win.locator('.anim-card[data-block="focus"]').dragTo(win.locator('main.canvas .comp[data-id="boat"]'))
t.ok('dropping Focus on an object opens the drop card', await until(() => card$.isVisible()))
t.match('its title names the object and the click', await card$.locator('.drop-card-title').innerText(), /Focus on Card: boat race · click 2/)
t.equal('Dims: the other objects on the slide at click 2, ticked', await card$.locator('ul[aria-label="Dims"] li').allInnerTexts(), ['Card: vacuum', 'Card: game', 'Better reward'])
t.equal('all ticked', await card$.locator('ul[aria-label="Dims"] input').evaluateAll((l) => l.map((i) => i.checked)), [true, true, true])
const leftOut = (await card$.locator('ul[aria-label="Left out"] li').allInnerTexts()).map((x) => x.replace(/\s+/g, ' '))
t.ok('Left out names why: the title, the takeaway that comes in on this click, the slot object\'s neighbour', leftOut.includes("Title the slide's title") && leftOut.includes('Takeaway comes in on this click'), JSON.stringify(leftOut))
t.equal('nothing is written before Apply', slide().uses ?? [], [])
const focused = await win.evaluate(() => document.activeElement?.closest('.drop-card') !== null)
t.ok('the keyboard is in the card', focused)
await shot('frame-c-focus-card')
await win.keyboard.press('Escape')
t.ok('Esc cancels: the card goes, nothing written', (await until(async () => !(await card$.isVisible()))) && (slide().uses ?? []).length === 0)
t.ok('focus went back out of the card', await win.evaluate(() => !document.activeElement?.closest('.drop-card')))

// The card owns the keyboard (audit Q1): Delete and arrows do nothing to the slide while it is open.
await win.locator('.anim-card[data-block="focus"]').dragTo(win.locator('main.canvas .comp[data-id="boat"]'))
await until(() => card$.isVisible())
await at(1550, 800)
const gameAt = slide().components.find((c) => c.id === 'game').layout.x
await win.keyboard.press('Delete')
await win.keyboard.press('ArrowRight')
await win.waitForTimeout(400)
t.ok('Delete and Right with the card open: nothing deleted or moved, the card stays', slide().components.some((c) => c.id === 'boat') && slide().components.some((c) => c.id === 'game') && slide().components.find((c) => c.id === 'game').layout.x === gameAt && (await card$.isVisible()))
// Audit Q4: text fields outside the card keep their keys while it is open (speaker notes, Properties search).
const notes$ = win.locator('.notes-pane textarea')
await notes$.click()
await win.keyboard.type('abcd')
for (const k of ['Backspace', 'Backspace', 'ArrowLeft']) await win.keyboard.press(k)
await win.keyboard.type('X')
t.equal('speaker notes with the card open: Backspace and Left work', await notes$.inputValue(), 'aXb')
await win.keyboard.press('Control+a')
await win.keyboard.press('Delete')
t.equal('and Delete clears them', await notes$.inputValue(), '')
const search$ = win.getByRole('textbox', { name: 'Search properties' })
await search$.click()
await win.keyboard.type('9')
await win.keyboard.press('Backspace')
t.equal('Properties search with the card open: Backspace works', await search$.inputValue(), '')
t.ok('the card is still open', await card$.isVisible())
// Its object deleted another way (the Edit menu): the card closes and says why.
await at(960, 400)
await s.menu('delete')
t.ok('its object deleted from the menu: the card closes', await until(async () => !(await card$.isVisible())))
t.match('and the status line says why', await s.status(), /The card closed: its object was deleted\./)
await win.keyboard.press('Control+z')
t.ok('undo brings the object back', await saved((sl) => sl.components.some((c) => c.id === 'boat')))

// Again, untick Card: game, Apply.
await win.locator('.anim-card[data-block="focus"]').dragTo(win.locator('main.canvas .comp[data-id="boat"]'))
await until(() => card$.isVisible())
await card$.locator('ul[aria-label="Dims"] label', { hasText: 'Card: game' }).click()
t.equal('a click on its name unticks it', await card$.getByRole('checkbox', { name: 'Card: game' }).isChecked(), false)
await card$.getByRole('button', { name: 'Apply' }).click()
t.ok('Apply writes one Focus on click 2 that leaves out the game card', await saved((sl) => sl.uses?.length === 1 && sl.uses[0].module === 'focus' && sl.uses[0].at.beat === 'b2' && JSON.stringify(sl.uses[0].except) === '["game"]'), JSON.stringify(slide().uses))
t.ok('the card closed', !(await card$.isVisible()))
// Audit F2: an add says what went where, and the Animate tab shows it.
t.match('the status line says what was added and where', await s.status(), /^Focus added on click 2\.$/)
const animateOn = () => win.getByRole('tab', { name: 'Animation', exact: true }).getAttribute('aria-selected')
t.ok('the Animate tab shows it, on its object', (await until(async () => (await animateOn()) === 'true')) && (await win.locator('.use-section', { hasText: 'Focus' }).isVisible()))
t.equal('a Focus chip on click 2', await win.locator('.use-chip').allInnerTexts(), ['Focus'])
await win.locator('.step-chip[data-click="2"]').click()
t.equal('click 2: Dimmed on what it dims, not on the ticked-out game card', await win.locator('main.canvas .comp .dimmed-mark').evaluateAll((l) => l.map((e) => e.closest('.comp').dataset.id).sort()), ['better', 'vacuum'])
await win.locator('.step-chip[data-click="1"]').click()
t.equal('click 1: no Dimmed mark', await win.locator('main.canvas .dimmed-mark').count(), 0)
t.equal('thumbnails never show it', await win.locator('.thumb .dimmed-mark').count(), 0)

// ---- the chip moves ----
await win.locator('.use-chip').dragTo(win.locator('.step-chip[data-click="1"]'))
t.ok('dragging the chip onto click 1 moves the Focus there', await saved((sl) => sl.uses[0].at.beat === 'b1'))
await win.locator('.use-chip').focus()
await win.keyboard.press('Alt+ArrowRight')
t.ok('Alt+Right moves it back to click 2', await saved((sl) => sl.uses[0].at.beat === 'b2'))
// Unfocus dropped on Add click: a new click 3.
await win.locator('.anim-card[data-block="unfocus"]').dragTo(win.locator('.step-add'))
t.ok('Unfocus on Add click opens its card', await until(() => card$.isVisible()))
await card$.getByRole('button', { name: 'Apply' }).click()
t.ok('Unfocus on a new click 3', await saved((sl) => sl.beats.length === 3 && sl.uses.some((u) => u.module === 'unfocus' && u.at.beat === sl.beats[2].id)))

// ---- the module's section ----
await win.getByRole('button', { name: 'Focus, module on click 2' }).click()
await win.getByRole('tab', { name: 'Animation', exact: true }).click().catch(() => undefined)
const section = win.locator('.use-section').first()
t.ok('the Animation tab shows the Focus section', await until(() => section.isVisible()))
t.match('Ends: at the Unfocus', await section.locator('.use-ends').innerText(), /At Unfocus on click 3/)
await shot('frame-c-use-section')
const dim = section.getByRole('textbox', { name: /Dim others to/ })
await dim.fill('20')
await dim.press('Enter')
t.ok('Dim to 20 % changes the use', await saved((sl) => sl.uses.find((u) => u.module === 'focus').knobs.dim === 20))
await section.getByRole('button', { name: 'Change objects…' }).click()
t.ok('Change objects… opens the card on the use', await until(() => card$.isVisible()))
await card$.locator('ul[aria-label="Dims"] label', { hasText: 'Card: game' }).click()
await card$.getByRole('button', { name: 'Apply' }).click()
t.ok('Apply there changes the same use: nothing left out', await saved((sl) => sl.uses.length === 2 && (sl.uses.find((u) => u.module === 'focus').except ?? []).length === 0))
await win.keyboard.press('Control+z')
t.ok('one undo puts the except list back', await saved((sl) => JSON.stringify(sl.uses.find((u) => u.module === 'focus').except) === '["game"]'))

// ---- Reveal at Start (frame B) ----
await win.locator('.step-chip[data-click="0"]').click()
await win.getByRole('tab', { name: 'Animations' }).click()
await win.locator('.anim-card[data-block="reveal"]').dragTo(win.locator('main.canvas .comp[data-id="boat"]'))
t.ok('dropping Reveal at Start opens its card', await until(() => card$.isVisible()))
await card$.getByRole('button', { name: 'Apply' }).click()
t.match('Apply with Shows empty says which', await card$.locator('.drop-error').innerText(), /Pick Shows first/)
await card$.getByRole('button', { name: /^Shows:/ }).click()
await shot('frame-b-reveal-card')
await at(960, 760)
t.ok('clicking an object while picking fills Shows', await until(async () => (await card$.getByRole('button', { name: /^Shows:/ }).innerText()).includes('Better reward')))
await card$.getByRole('button', { name: 'Apply' }).click()
t.ok('Reveal written: the boat card opens Better reward', await saved((sl) => sl.uses.some((u) => u.module === 'reveal' && u.slots.shows[0] === 'better') && sl.triggers?.some((x) => x.on.click === 'boat')))
t.match('the status line says it plays on a click of the boat card', await s.status(), /^Reveal added to play when Card: boat race is clicked\.$/)
// Audit F4: the use's heading says when it plays, never "On click 0".
const revealHead = win.locator('.use-section', { hasText: 'Reveal' }).locator('.use-head-where')
t.ok('the Animate tab shows the Reveal', await until(() => revealHead.isVisible()))
t.equal('its heading: When Card: boat race is clicked', await revealHead.innerText(), 'When Card: boat race is clicked')

// ---- Remove ----
await at(960, 400)
await win.getByRole('tab', { name: 'Animation', exact: true }).click().catch(() => undefined)
const reveal = win.locator('.use-section', { hasText: 'Reveal' })
await until(() => reveal.isVisible())
await reveal.getByRole('button', { name: 'Remove' }).click()
t.ok('Remove takes the Reveal and its trigger away', await saved((sl) => !sl.uses.some((u) => u.module === 'reveal') && !(sl.triggers ?? []).some((x) => x.on.click === 'boat')))

// ---- objects with no name (audit F1), an effect tile click (F2) ----
await win.getByRole('tab', { name: 'Slides', exact: true }).click()
await win.locator('.thumb').nth(1).click()
await win.getByRole('tab', { name: 'Animations' }).click()
await win.locator('.anim-card[data-block="focus"]').dragTo(win.locator('main.canvas .comp[data-id="text-2"]'))
t.ok('Focus on an object with no name opens its card', await until(() => card$.isVisible()))
const cardWords = await card$.innerText()
t.match('the title names it by its words', await card$.locator('.drop-card-title').innerText(), /^Focus on Text “Author Name · Institution” · new click$/)
t.equal('Dims names them by kind and words', await card$.locator('ul[aria-label="Dims"] li').allInnerTexts(), ['Text “Results”', 'Ellipse'])
t.match('Left out names the title by its words', (await card$.locator('ul[aria-label="Left out"] li').allInnerTexts()).join('|').replace(/\s+/g, ' '), /Text “Unnamed things” the slide's title/)
t.match('the slot picker too', await card$.getByRole('button', { name: /^Focus on:/ }).getAttribute('aria-label'), /^Focus on: Text “Author Name · Institution”\./)
t.ok('no id anywhere on the card', !/text-\d|shape-\d/.test(cardWords), cardWords)
await win.keyboard.press('Escape')
await until(async () => !(await card$.isVisible()))
await at(400, 660)
await win.getByRole('tab', { name: 'Object', exact: true }).click()
await win.locator('.anim-card[data-block="fade-in"]').click()
t.ok('a click on the Fade in tile adds it to the selected object on a new click', await until(async () => ((sl) => sl.beats.length === 1 && sl.beats[0].items.some((i) => i.target === 'text-3' && i.clip === 'fade-in'))(slide(1)), 4000))
t.match('and says so', await s.status(), /^Fade in added to Text “Results” on a new click 1\.$/)
t.ok('the Animate tab shows it', await until(async () => (await animateOn()) === 'true'))
// A second entrance tile on the same object swaps the first one: the note says what it does now (design).
await win.getByRole('tab', { name: 'Object', exact: true }).click()
await win.locator('.anim-card[data-block="zoom-in"]').click()
t.ok('a Zoom in tile on it swaps its Fade in, on the same click', await until(async () => ((sl) => sl.beats.length === 1 && sl.beats[0].items.filter((i) => i.target === 'text-3').map((i) => i.clip).join() === 'zoom-in')(slide(1)), 4000), JSON.stringify(slide(1).beats))
t.match('and says it now comes in with Zoom in', await s.status(), /^Text “Results” now comes in with Zoom in on click 1\.$/)

// ---- Focus with nothing to dim (audit F3) ----
await win.getByRole('tab', { name: 'Slides', exact: true }).click()
await win.locator('.thumb').nth(2).click()
await win.getByRole('tab', { name: 'Animations' }).click()
await win.locator('.anim-card[data-block="focus"]').dragTo(win.locator('main.canvas .comp[data-id="lb"]'))
await until(() => card$.isVisible())
await card$.getByRole('button', { name: 'Apply' }).click()
t.match('Apply refuses a Focus that would dim nothing', await card$.locator('.drop-error').innerText(), /^Nothing else on this slide to dim, so a Focus would do nothing here\.$/)
t.ok('and writes nothing', (slide(2).uses ?? []).length === 0 && slide(2).beats.length === 0)
await win.keyboard.press('Escape')

t.equal('no errors in the window', s.errors, [])
await s.close()
t.finish()

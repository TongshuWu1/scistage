// The Closed | Open pill on an object with a click trigger (cleanup C2.1, spec A4 5.5, mockup state-pill-s0):
// it replaces the hand badge on the selected object, Open is the Animation tab's Show as: Open and the
// banner's Show closed is its Closed, and what the click brings in is drawn as a dashed ghost while closed.
// The same on an imported card that opens with a class (RL slide 7): its hidden text is seen, and edited.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, fixture, FORMAT, launchApp, outputDir } from './helpers.mjs'

const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}

const t = checker('state pill')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const shape = (id, x, y, w, h, text, extra = {}) => ({ id, type: 'shape', layout: { x, y, w, h }, props: { shape: 'roundRect', fill: '#1f3a5f', content: [{ type: 'p', runs: [{ text }] }], color: '#ffffff' }, ...extra })
const deck = {
  schemaVersion: FORMAT,
  title: 'Pill',
  slides: [
    {
      id: 's',
      components: [shape('card', 200, 200, 600, 400, 'Vacuum', { name: 'Vacuum card' }), shape('answer', 240, 420, 520, 140, 'It may learn to dump dirt'), shape('other', 1000, 200, 400, 200, 'Plain'), shape('tiny', 1000, 700, 160, 90, 'Tiny')],
      beats: [],
      triggers: [{ id: 'tc', on: { click: 'card' }, mode: 'toggle', items: [{ id: 'i1', target: 'answer', clip: 'fade-in', at: 0 }] }, { id: 'tt', on: { click: 'tiny' }, mode: 'toggle', items: [{ id: 'i2', target: 'tiny', clip: 'change', at: 0, set: { 'layout.y': 760 } }] }]
    },
    { id: 's2', components: [shape('two', 200, 200, 400, 200, 'Slide two')], beats: [] }
  ]
}
const dir = join(library, 'Pill')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Pill.scistage')
writeFileSync(file, JSON.stringify(deck))

const s = await launchApp({}, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')
const read = () => JSON.parse(readFileSync(file, 'utf8'))
const st = await win.locator('main.canvas .stage').first().boundingBox()
const k = st.width / 1920
const at = (x, y) => win.mouse.click(st.x + x * k, st.y + y * k)

t.equal('nothing selected: the card has its hand badge, no pill', [await win.locator('main.canvas [data-id="card"] > .hand-badge').count(), await win.locator('.state-pill').count()], [1, 0])
await at(300, 260); await win.waitForTimeout(300)
t.equal('card selected: the hand badge becomes the pill, Closed chosen', [await win.locator('main.canvas [data-id="card"] > .hand-badge').count(), await win.locator('main.canvas [data-id="card"] > .state-pill button.on').innerText()], [0, 'Closed'])
t.equal('closed: what the click brings in is a ghost, dashed in the trigger colour', await win.locator('main.canvas [data-id="answer"]').evaluate((e) => [e.classList.contains('ghost'), e.classList.contains('trigger-ghost'), getComputedStyle(e).outlineStyle]), [true, true, 'dashed'])
const [pill, card] = [await win.locator('.state-pill').boundingBox(), await win.locator('main.canvas [data-id="card"]').boundingBox()]
t.ok('the pill sits over the top edge, at the right', Math.abs(pill.y + pill.height / 2 - card.y) <= 2 && pill.x + pill.width < card.x + card.width && pill.x + pill.width > card.x + card.width - 40, JSON.stringify([pill, card]))
t.ok('the mini toolbar keeps off the pill', await until(async () => { const [b, p] = [await win.locator('.mini-toolbar').boundingBox(), await win.locator('.state-pill').boundingBox()]; return b && !(b.x < p.x + p.width && b.x + b.width > p.x && b.y < p.y + p.height && b.y + b.height > p.y) }))
await win.screenshot({ path: join(outputDir, 'c21-closed.png') })

await win.locator('.state-pill').getByRole('button', { name: 'Open' }).click(); await win.waitForTimeout(250)
t.equal('Open: shown open, the banner of that mode, the card still selected', [await win.locator('.canvas-stage.at-trigger').count(), await win.locator('.mode-banner .mode-name').innerText(), await win.locator('main.canvas .selection, main.canvas [data-id="card"].selected').count() > 0], [1, 'Shown open: Vacuum card clicked', true])
await win.getByRole('tab', { name: 'Animation', exact: true }).click(); await win.waitForTimeout(150)
const showAs = win.locator('.prop-panel', { hasText: 'When Vacuum card is clicked' })
t.equal('Open: the Animation tab says the same', await showAs.getByRole('radio', { name: 'Open' }).isChecked(), true)
t.equal('Open: the answer is drawn as it is after the click, no ghost', await win.locator('main.canvas [data-id="answer"]').evaluate((e) => e.classList.contains('ghost')), false)
await win.screenshot({ path: join(outputDir, 'c21-open.png') })

// Another object selected while open: it stays open, so a hidden part (an object of its own) can be edited.
await at(1100, 300); await win.waitForTimeout(250)
t.equal('another selection keeps it open; the pill stays on the open card', [await win.locator('.canvas-stage.at-trigger').count(), await win.locator('main.canvas [data-id="card"] > .state-pill button.on').innerText()], [1, 'Open'])
// The banner's Show closed is the pill's Closed.
await win.locator('.mode-banner').getByRole('button', { name: 'Show closed' }).click(); await win.waitForTimeout(250)
t.equal('Show closed on the banner: closed again, no pill left on the card (not selected)', [await win.locator('.canvas-stage.at-trigger').count(), await win.locator('.state-pill').count()], [0, 0])
await at(300, 260); await win.waitForTimeout(250)
await win.locator('.state-pill').getByRole('button', { name: 'Open' }).click(); await win.waitForTimeout(250)
await win.locator('.state-pill').getByRole('button', { name: 'Closed' }).click(); await win.waitForTimeout(250)
t.equal('the Animation tab follows the pill', await showAs.getByRole('radio', { name: 'Closed' }).isChecked(), true)
t.equal('Closed on the pill: the banner goes too', [await win.locator('.canvas-stage.at-trigger').count(), await win.locator('.mode-banner').count(), await win.locator('.state-pill button.on').innerText()], [0, 0, 'Closed'])
await win.locator('.state-pill').getByRole('button', { name: 'Open' }).click(); await win.waitForTimeout(250)
await win.keyboard.press('Escape'); await win.waitForTimeout(150)
await win.keyboard.press('Escape'); await win.waitForTimeout(150)
t.equal('Esc (after leaving the selection) shows it closed', await win.locator('.canvas-stage.at-trigger').count(), 0)
// Open never outlives the slide's view in the editor: thumbnail, slide show, another slide.
const thumbClosed = await win.locator('.thumb').first().innerHTML()
await at(300, 260); await win.waitForTimeout(250)
await win.locator('.state-pill').getByRole('button', { name: 'Open' }).click(); await win.waitForTimeout(400)
t.equal('Open: the slide thumbnail still shows the slide closed', await win.locator('.thumb').first().innerHTML(), thumbClosed)
await s.menu('presentCurrent'); await win.waitForSelector('.presenter .stage')
await win.waitForTimeout(300)
t.equal('Open, then Present: the show starts with the answer out of sight', await win.locator('.presenter .stage').evaluate((st) => { const a = st.querySelector('[data-id="answer"]'); if (!a) return 'absent'; const cs = getComputedStyle(a); return cs.visibility === 'hidden' || Number(cs.opacity) === 0 || cs.display === 'none' ? 'hidden' : 'shown' }).then((v) => v !== 'shown'), true)
await win.keyboard.press('Escape'); await win.waitForSelector('.presenter', { state: 'detached' })
await win.locator('.thumb').nth(1).click(); await win.waitForTimeout(250)
await win.locator('.thumb').first().click(); await win.waitForTimeout(250)
await at(300, 260); await win.waitForTimeout(250)
t.equal('another slide and back: shown closed again, no banner; selecting the card shows Closed', [await win.locator('.canvas-stage.at-trigger').count(), await win.locator('.mode-banner').count(), await win.locator('.state-pill button.on').innerText()], [0, 0, 'Closed'])
// A press on the pill that moves drags the object, and does not switch (design, after RL's small cards).
await at(300, 260); await win.waitForTimeout(250)
{
  const p = await win.locator('.state-pill').getByRole('button', { name: 'Closed' }).boundingBox()
  await win.mouse.move(p.x + p.width / 2, p.y + p.height / 2); await win.mouse.down()
  await win.mouse.move(p.x + p.width / 2 + 40, p.y + p.height / 2 + 30, { steps: 6 }); await win.mouse.up()
  t.ok('a drag that starts on the pill moves the card', await until(() => read().slides[0].components.find((c) => c.id === 'card').layout.x > 230), JSON.stringify(read().slides[0].components.find((c) => c.id === 'card').layout))
  t.equal('and does not switch it', [await win.locator('.canvas-stage.at-trigger').count(), await win.locator('.state-pill button.on').innerText()], [0, 'Closed'])
  await win.keyboard.press('Control+z')
  t.ok('one undo step puts it back', await until(() => read().slides[0].components.find((c) => c.id === 'card').layout.x === 200))
}
// An object narrower than the pill: the hand and its state only, and a click switches it.
await at(1080, 745); await win.waitForTimeout(300)
const small = win.locator('main.canvas [data-id="tiny"] > .state-pill')
t.equal('narrow object: a small pill with the state it is in', [await small.evaluate((e) => e.classList.contains('small')), await small.locator('button').allInnerTexts()], [true, ['Closed']])
const [sp, tiny] = [await small.boundingBox(), await win.locator('main.canvas [data-id="tiny"]').boundingBox()]
t.ok('it is no wider than the object', sp.width <= tiny.width, JSON.stringify([sp, tiny]))
await win.screenshot({ path: join(outputDir, 'c21-small.png') })
await small.locator('button').click(); await win.waitForTimeout(250)
t.equal('a click on it shows the object open', [await win.locator('.canvas-stage.at-trigger').count(), await win.locator('main.canvas [data-id="tiny"] > .state-pill button').allInnerTexts()], [1, ['Open']])
await win.locator('main.canvas [data-id="tiny"] > .state-pill button').click(); await win.waitForTimeout(250)
t.equal('and again closed', await win.locator('.canvas-stage.at-trigger').count(), 0)
await win.keyboard.press('Escape'); await win.waitForTimeout(150)
t.equal('the pill changes no file: Show as is a view', read().slides[0].triggers, deck.slides[0].triggers)
t.equal('no errors', s.errors, [])
await s.close()

// ============================================================ an imported card that opens with a class (RL slide 7)
const htmlDeck = JSON.parse(readFileSync(fixture('html-deck.scistage'), 'utf8'))
// The deck keeps the card's text out of sight until it is opened, as RL's cards keep their answers.
htmlDeck.styles.css += '\n.card p { opacity: 0; transition: opacity .3s }\n.card.open p { opacity: 1 }'
htmlDeck.slides[1].triggers = [{ id: 'card-b-clicked', on: { click: 'card-b' }, mode: 'toggle', items: [{ id: 'card-b-clicked-classes', target: 'card-b', clip: 'classes', at: 0, params: { add: 'open', remove: '' } }] }]
const hdir = join(library, 'HTML deck')
mkdirSync(join(hdir, 'assets'), { recursive: true })
const hfile = join(hdir, 'HTML deck.scistage')
writeFileSync(hfile, JSON.stringify(htmlDeck))
const h = await launchApp({}, { library, home: true, args: [hfile] })
await h.win.waitForSelector('.thumb')
await h.win.locator('.thumb').nth(1).click(); await h.win.waitForTimeout(400)
const page = (fn, arg) => h.win.evaluate(([src, a]) => new Function('root', 'a', `return (${src})(root, a)`)(document.querySelector('main.canvas .html-host').shadowRoot, a), [fn.toString(), arg])
const pOpacity = () => page((root) => getComputedStyle(root.querySelector('[data-ss-id="p-b"]')).opacity)
t.equal('class card, nothing selected: its text is out of sight, no ghost yet', [await pOpacity(), await page((root) => root.querySelectorAll('[data-ss-peek]').length)], ['0', 0])
// Select the card itself: a click on it picks the grid first, a double-click goes in.
const cardBox = await h.win.locator('main.canvas [data-html-mark="card-b"]').boundingBox()
await h.win.mouse.dblclick(cardBox.x + 10, cardBox.y + 10); await h.win.waitForTimeout(300)
const picked = await h.win.locator('main.canvas [data-html-selection]').evaluateAll((els) => els.map((e) => e.dataset.htmlSelection))
if (!picked.includes('card-b')) {
  // In the grid already: one more click on the card's corner.
  await h.win.mouse.click(cardBox.x + 6, cardBox.y + 6); await h.win.waitForTimeout(300)
}
t.equal('class card selected: its pill shows Closed', await h.win.locator('main.canvas [data-html-mark="card-b"] .state-pill button.on').innerText(), 'Closed')
t.ok('closed: the hidden text is a dashed ghost, faint', await until(async () => (await page((root) => root.querySelector('[data-ss-id="p-b"]').hasAttribute('data-ss-peek'))) && (await pOpacity()) === '0.35'))
t.equal('closed: the ghost is dashed', await page((root) => getComputedStyle(root.querySelector('[data-ss-id="p-b"]')).outlineStyle), 'dashed')
await h.win.screenshot({ path: join(outputDir, 'c21-html-closed.png') })
await h.win.locator('main.canvas [data-html-mark="card-b"] .state-pill').getByRole('button', { name: 'Open' }).click()
t.ok('Open: the card has its class, its text is drawn plainly', await until(async () => (await page((root) => [root.querySelector('[data-ss-id="card-b"]').classList.contains('open'), root.querySelectorAll('[data-ss-peek]').length])).join() === 'true,0' && (await pOpacity()) === '1'))
t.match('Open: the banner says so', await h.win.locator('.mode-banner .mode-name').innerText(), /^Shown open: .+ clicked$/)
await h.win.screenshot({ path: join(outputDir, 'c21-html-open.png') })
await h.win.locator('main.canvas [data-html-mark="card-b"] .state-pill').getByRole('button', { name: 'Closed' }).click()
t.ok('Closed again: the ghost comes back once the page has faded the text out', await until(async () => (await page((root) => root.querySelector('[data-ss-id="p-b"]').hasAttribute('data-ss-peek'))) && !(await page((root) => root.querySelector('[data-ss-id="card-b"]').classList.contains('open')))))
await h.win.keyboard.press('Escape'); await h.win.waitForTimeout(150)
await h.win.keyboard.press('Escape'); await h.win.waitForTimeout(150)
t.equal('no errors', h.errors, [])
await h.close()
t.finish()

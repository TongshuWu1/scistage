// The slide show and the presenter view, from the audit of area 3 (W13): bar buttons by keyboard (C1),
// click triggers shared by the presenter's Now and the audience (C2), the end page (C3), window titles (C4),
// links handed to the system (C5), N and P, and "?" for the key list (C8).
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, FORMAT, launchApp, outputDir } from './helpers.mjs'

const t = checker('showkeys')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const shape = (id, x, y, w, h, text, name) => ({ id, name, type: 'shape', layout: { x, y, w, h }, props: { shape: 'roundRect', fill: '#1f3a5f', stroke: { color: '#5aa7ff', width: 4 }, content: [{ type: 'p', runs: [{ text }] }], color: '#ffffff' } })
const link = (id, y, text, href) => ({ id, type: 'text', layout: { x: 100, y, w: 900, h: 80 }, props: { content: [{ type: 'p', runs: [{ text, link: href }] }] } })
const deck = {
  schemaVersion: FORMAT,
  title: 'Show keys',
  slides: [
    {
      id: 'q',
      components: [shape('card', 100, 100, 600, 300, 'Q-table', 'Q-table card'), shape('detail', 100, 450, 600, 200, 'Only the square you just left changes.'), shape('later', 1000, 700, 400, 200, 'Comes on click 1')],
      beats: [{ id: 'click-1', items: [{ id: 'b1', target: 'later', clip: 'appear' }] }],
      triggers: [{ id: 't-card', on: { click: 'card' }, mode: 'toggle', items: [{ id: 'c1', target: 'detail', clip: 'fade-in' }, { id: 'c2', target: 'card', clip: 'change', ms: 300, set: { 'layout.h': 340 } }] }]
    },
    { id: 'links', components: [link('mail', 100, 'Write to us', 'mailto:someone@example.org'), link('web', 250, 'Plain web', 'http://example.org/'), link('file', 400, 'A file', 'file:///C:/Windows/notepad.exe')] },
    { id: 'last', components: [shape('end', 200, 300, 600, 300, 'Last slide')] }
  ]
}
const dir = join(library, 'Show keys')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Show keys.scistage')
writeFileSync(file, JSON.stringify(deck))

const s = await launchApp({}, { library, home: true, args: [file] })
const { win, app } = s
await win.waitForSelector('.thumb')
await app.evaluate(({ shell }) => {
  globalThis.__opened = []
  shell.openExternal = async (u) => void globalThis.__opened.push(u)
})
const opened = () => app.evaluate(() => globalThis.__opened)

const audience = win.locator('.presenter.audience')
const at = () => audience.evaluate((p) => [Number(p.dataset.slide), Number(p.dataset.step)])
const finishAll = (page) => page.evaluate(() => document.getAnimations().forEach((a) => { if (a.effect.getTiming().iterations !== Infinity) a.finish() }))
/** Is the card open in a window: the detail is shown and the card is grown (after its animations end). */
const openIn = async (page, scope) => {
  await finishAll(page)
  return page.locator(`${scope} .stage > .comp[data-id="detail"]`).evaluate((e) => getComputedStyle(e).visibility === 'visible' && getComputedStyle(e.parentElement.querySelector('.comp[data-id="card"]')).height === '340px')
}
const cardState = async (pv) => [await openIn(win, '.presenter.audience'), await openIn(pv, '.pv-current')]

// ---------- the show, then the presenter window (one screen, Alt+P)
await s.menu('present'); await win.waitForSelector('.presenter.audience .stage')
const titles = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.getTitle()).sort())
t.ok('C4: the editor window, during the show, is still named after the presentation', (await titles()).includes('Show keys — SciStage'))

// C2: two presses before the presenter window opens (open, close, open = open)
const audCard = win.locator('.presenter.audience .stage > .comp[data-id="card"]')
await audCard.click(); await win.waitForTimeout(80); await finishAll(win)
await audCard.click(); await win.waitForTimeout(80); await finishAll(win)
await audCard.click(); await win.waitForTimeout(80)
t.equal('C2: a press in the audience does not move the show', await at(), [1, 0])
t.ok('C2: three presses leave the card open in the audience', await until(() => openIn(win, '.presenter.audience')))

await win.keyboard.press('Alt+P')
let pv = null
for (let i = 0; i < 100 && !pv; i++) { pv = app.windows().find((w) => w.url().includes('mode=presenter')); if (!pv) await new Promise((r) => setTimeout(r, 100)) }
t.ok('presenter window opens', !!pv)
await pv.waitForSelector('.pv-current .stage > .comp[data-id="card"]')
t.ok('C4: the presenter window is titled "<presentation> — Presenter view"', await until(async () => (await titles()).includes('Show keys — Presenter view')), JSON.stringify(await titles()))
t.ok('C2: opened after the presses, Now shows the card open, as the audience sees it', await until(async () => JSON.stringify(await cardState(pv)) === '[true,true]'))
t.ok('C2: …and with no animation (it went straight there)', await pv.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect.getTiming().iterations !== Infinity).length === 0))

// A press in Now plays in both windows and does not move the show.
const nowCard = pv.locator('.pv-current .stage > .comp[data-id="card"]')
await nowCard.click()
t.equal('C2: a click on the card in Now does not move the show', await at(), [1, 0])
t.ok('C2: a press in Now closes the card in both windows', await until(async () => JSON.stringify(await cardState(pv)) === '[false,false]'))
await nowCard.click(); await pv.waitForTimeout(60)
t.ok('C2: the press animates in Now', await pv.evaluate(() => document.getAnimations().some((a) => a.effect.target?.closest?.('[data-id]')?.dataset.id === 'card')))
t.ok('C2: pressed again in Now, open in both', await until(async () => JSON.stringify(await cardState(pv)) === '[true,true]'))
await audCard.click()
t.ok('C2: a press in the audience closes it in Now too', await until(async () => JSON.stringify(await cardState(pv)) === '[false,false]'))
await nowCard.click(); await nowCard.click()
t.ok('C2: toggled twice quickly, it ends closed in both', await until(async () => JSON.stringify(await cardState(pv)) === '[false,false]'))
await nowCard.click()
t.ok('C2: open again', await until(async () => JSON.stringify(await cardState(pv)) === '[true,true]'))
// A move closes it everywhere; Back to the start shows it closed.
await pv.keyboard.press('ArrowRight')
await until(async () => JSON.stringify(await at()) === '[1,1]')
await pv.keyboard.press('ArrowLeft')
await until(async () => JSON.stringify(await at()) === '[1,0]')
t.ok('C2: a move clears the presses: closed in both after going away and back', await until(async () => JSON.stringify(await cardState(pv)) === '[false,false]'))
t.equal('C2: the detail is drawn hidden in Now before a press (as the audience sees it)', await pv.locator('.pv-current .stage > .comp[data-id="detail"]').evaluate((e) => getComputedStyle(e).visibility), 'hidden')
t.ok('C2: Now still carries the hand badge', (await pv.locator('.pv-current .hand-badge').count()) >= 1)
// The press reaches the audience through the shared state: closing and reopening the presenter keeps it.
await nowCard.click()
await until(async () => JSON.stringify(await cardState(pv)) === '[true,true]')
await pv.keyboard.press('Alt+P').catch(() => undefined); await until(() => pv.isClosed())
await win.keyboard.press('Alt+P')
pv = null
for (let i = 0; i < 100 && !pv; i++) { pv = app.windows().find((w) => w.url().includes('mode=presenter') && !w.isClosed()); if (!pv) await new Promise((r) => setTimeout(r, 100)) }
await pv.waitForSelector('.pv-current .stage > .comp[data-id="card"]')
t.match('C2: with the card open, the notes say a press closes it', await pv.locator('.pv-clickable').innerText(), /Q-table card \(closes\)/)
t.ok('C2: presenter closed and opened again: both still agree the card is open', await until(async () => JSON.stringify(await cardState(pv)) === '[true,true]'))
await pv.setViewportSize({ width: 1280, height: 720 })
await pv.screenshot({ path: join(outputDir, 'w13-now-card-open.png') })

// ---------- C1: bar buttons by keyboard
const bar = (name) => pv.locator('.pv-bar').getByRole('button', { name, exact: true })
await pv.locator('body').click({ position: { x: 2, y: 2 } }).catch(() => undefined)
const tabTo = async (name) => {
  for (let i = 0; i < 30; i++) {
    await pv.keyboard.press('Tab')
    if (await bar(name).evaluate((b) => b === document.activeElement)) return true
  }
  return false
}
t.ok('C1: Tab reaches Black screen', await tabTo('Black screen'))
t.equal('C1: Black screen starts not pressed', await bar('Black screen').getAttribute('aria-pressed'), 'false')
const before = await at()
await pv.keyboard.press('Space')
t.ok('C1: Space on Black screen blanks the audience and says pressed', await until(async () => (await bar('Black screen').getAttribute('aria-pressed')) === 'true' && (await win.locator('.blank-screen').count()) === 1))
t.equal('C1: …and the show did not move', await at(), before)
await pv.keyboard.press('Enter')
t.ok('C1: Enter on it again brings the slide back', await until(async () => (await bar('Black screen').getAttribute('aria-pressed')) === 'false' && (await win.locator('.blank-screen').count()) === 0))
t.equal('C1: …still not moved', await at(), before)
await pv.keyboard.press('ArrowRight'); await until(async () => JSON.stringify(await at()) === '[1,1]')
t.ok('C1: Tab reaches Previous', await tabTo('◀ Previous'))
await pv.keyboard.press('Space')
t.ok('C1: Space on Previous goes back, not forward', await until(async () => JSON.stringify(await at()) === '[1,0]'))
t.ok('C1: Tab reaches Next', await tabTo('Next ▶'))
await pv.keyboard.press('Enter')
t.ok('C1: Enter on Next goes forward once', await until(async () => JSON.stringify(await at()) === '[1,1]'))
await pv.waitForTimeout(200)
t.equal('C1: …only once', await at(), [1, 1])
t.ok('C1: Tab reaches Reset timer', await tabTo('Reset timer'))
await pv.keyboard.press('Enter'); await pv.waitForTimeout(150)
t.equal('C1: Enter on Reset timer does not move the show', await at(), [1, 1])
// A button pressed with the mouse keeps no visible focus: Space after it still moves the show on (audit: fine as is).
// (Tab away first: a click on the button that already has the keyboard focus leaves it there.)
await pv.keyboard.press('Tab')
await bar('Reset timer').click()
await pv.keyboard.press('Space')
t.ok('C1: after a mouse click on a bar button, Space still moves the show on', await until(async () => JSON.stringify(await at()) === '[2,0]'))
// Audit H2: Previous clicked with the mouse, a key pressed, the window left and come back to (focus returns to the
// button): Space moves the show forward, it does not press Previous.
await bar('◀ Previous').click(); await until(async () => JSON.stringify(await at()) === '[1,1]')
await pv.keyboard.press('ArrowRight'); await until(async () => JSON.stringify(await at()) === '[2,0]')
await pv.evaluate(() => { const b = document.activeElement; window.dispatchEvent(new Event('blur')); b.blur(); b.focus() })
t.equal('H2: focus came back to the clicked Previous button', await pv.evaluate(() => document.activeElement?.textContent), '◀ Previous')
await pv.keyboard.press('Space')
t.ok('H2: after leaving the window and coming back, Space moves the show forward, not back', await until(async () => JSON.stringify(await at()) === '[3,0]'))
await pv.keyboard.press('ArrowLeft'); await until(async () => JSON.stringify(await at()) === '[2,0]')

// ---------- C8: N and P, and "?"
await pv.keyboard.press('p')
t.ok('C8: P goes back', await until(async () => JSON.stringify(await at()) === '[1,1]'))
await pv.keyboard.press('n')
t.ok('C8: N goes forward', await until(async () => JSON.stringify(await at()) === '[2,0]'))
const focusedBefore = await pv.evaluate(() => document.activeElement?.textContent ?? document.activeElement?.tagName)
await pv.keyboard.press('Shift+?')
const keys = pv.getByRole('dialog', { name: 'Slide show keys' })
t.ok('C8: ? in the presenter view lists the keys', await until(async () => (await keys.count()) === 1))
const listText = await keys.innerText()
t.ok('C8: the list has N, P, B, Alt+P and Esc', ['N', 'P', 'B', 'Alt+P', 'Esc', 'Next step or slide'].every((k) => listText.includes(k)), listText)
t.ok('C8: the list has the keyboard', await pv.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'Slide show keys'))
await pv.screenshot({ path: join(outputDir, 'w13-keys.png') })
await pv.keyboard.press('ArrowRight'); await pv.waitForTimeout(150)
t.equal('C8: keys do not move the show while the list is open', await at(), [2, 0])
for (let i = 0; i < 3; i++) await pv.keyboard.press('Tab')
await pv.keyboard.press('Shift+Tab')
t.ok('C8: Tab stays on the list (modal)', await pv.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'Slide show keys'))
await pv.keyboard.press('Escape')
t.ok('H1: ? Tab Esc closes the list and the show goes on', await until(async () => (await keys.count()) === 0) && (await win.locator('.presenter.audience').count()) === 1 && !pv.isClosed())
t.equal('C8: after it closes, the focus is back where it was', await pv.evaluate(() => document.activeElement?.textContent ?? document.activeElement?.tagName), focusedBefore)
await pv.keyboard.press('Shift+?'); await until(async () => (await keys.count()) === 1)
await pv.keyboard.press('Escape')
t.ok('C8: Esc closes the list, not the show', await until(async () => (await keys.count()) === 0) && (await win.locator('.presenter.audience').count()) === 1)
t.equal('C8: after it closes, the focus is back where it was', await pv.evaluate(() => document.activeElement?.textContent ?? document.activeElement?.tagName), focusedBefore)

// ---------- C5: links
t.equal('C5: on the links slide', await at(), [2, 0])
for (const id of ['mail', 'web', 'file']) await win.locator(`.presenter.audience .comp[data-id="${id}"] a`).click()
await win.waitForTimeout(300)
t.equal('C5: mailto and http links go to the system; a file link does not', await opened(), ['mailto:someone@example.org', 'http://example.org/'])
t.equal('C5: following a link does not move the show', await at(), [2, 0])

// ---------- C3: the end page
await pv.keyboard.press('End'); await until(async () => JSON.stringify(await at()) === '[3,0]')
t.equal('C3: no end page before the last Next', await win.locator('.show-end').count(), 0)
await pv.keyboard.press('ArrowRight')
t.ok('C3: Next after the last click shows the end page to the audience', await until(async () => (await win.locator('.show-end').innerText()).trim().startsWith('End of slide show')))
t.ok('W18.9: the audience page says how to leave', (await win.locator('.show-end .show-end-hint').innerText()).trim() === 'Click or press Space to leave')
t.ok('C3: the presenter sees it in Now, with "Next or Esc leaves the show"', await until(async () => (await pv.locator('.pv-current .show-end').innerText()).includes('Next or Esc leaves the show')))
t.ok('C3: the audience page does not say Esc', !(await win.locator('.show-end').innerText()).includes('Esc'))
t.ok('C3: the end page is black', await win.locator('.show-end').evaluate((e) => getComputedStyle(e).backgroundColor === 'rgb(0, 0, 0)'))
await win.setViewportSize({ width: 1440, height: 880 })
await win.screenshot({ path: join(outputDir, 'w13-end-audience.png') })
await pv.screenshot({ path: join(outputDir, 'w13-end-presenter.png') })
await pv.keyboard.press('ArrowLeft')
t.ok('C3: Back returns to the last slide', await until(async () => (await win.locator('.show-end').count()) === 0 && JSON.stringify(await at()) === '[3,0]'))
await pv.keyboard.press('ArrowRight'); await until(async () => (await win.locator('.show-end').count()) === 1)
await audience.click({ button: 'right', position: { x: 300, y: 300 } })
t.ok('C3: right-click on the end page returns too', await until(async () => (await win.locator('.show-end').count()) === 0))

await pv.keyboard.press('ArrowRight'); await until(async () => (await win.locator('.show-end').count()) === 1)
await pv.keyboard.press('ArrowLeft'); await until(async () => (await win.locator('.show-end').count()) === 0)

// ---------- C1: End show by keyboard ends the show
t.ok('C1: Tab reaches End show', await tabTo('End show'))
await pv.keyboard.press('Enter').catch(() => undefined)
t.ok('C1: Enter on End show ends the show', await until(async () => (await win.locator('.presenter').count()) === 0 && pv.isClosed()))

// ---------- W18.9: on the end page Next leaves the show (app only; the exported page stays, see showpage)
for (const [how, go] of [['Space (the key the page names)', () => win.keyboard.press('Space')], ['click', () => win.locator('.presenter.audience').click({ position: { x: 300, y: 300 } })]]) {
  // Right after the last show ended (its full screen still being left): one Present starts a show that stays.
  await s.menu('present')
  t.ok(`W18.9: right after a show ended, one Present starts the next (before the ${how} check)`, await win.locator('.presenter.audience .stage').waitFor({ timeout: 4000 }).then(() => true, () => false))
  await win.waitForTimeout(800)
  t.ok(`W18.9: …and that show stays, in full screen (before the ${how} check)`, (await win.locator('.presenter.audience').count()) === 1 && (await win.evaluate(() => !!document.fullscreenElement)))
  await win.keyboard.press('End'); await win.waitForTimeout(200); await win.keyboard.press('ArrowRight')
  await until(async () => (await win.locator('.show-end').count()) === 1)
  await go()
  t.ok(`W18.9: a ${how} on the end page ends the show`, await until(async () => (await win.locator('.presenter').count()) === 0))
}
// The race behind it (2 of 24 dropped before the fix): the last show's late "left full screen" ended the new one.
{
  let dropped = 0
  for (let k = 0; k < 10; k++) {
    if (!(await win.locator('.presenter.audience .stage').count())) { await s.menu('present'); await win.waitForSelector('.presenter.audience .stage') }
    await win.keyboard.press('End'); await win.waitForTimeout(150); await win.keyboard.press('ArrowRight')
    await win.waitForSelector('.show-end'); await win.keyboard.press('ArrowRight')
    await win.waitForFunction(() => !document.querySelector('.presenter'))
    await s.menu('present'); await win.waitForTimeout(1200)
    if (!(await win.locator('.presenter.audience').count())) dropped++
  }
  t.equal('W18.9: ten times, a Present right after Next left the show starts a show that stays', dropped, 0)
  if (await win.locator('.presenter').count()) { await win.keyboard.press('Escape'); await win.waitForFunction(() => !document.querySelector('.presenter')) }
}
await s.close()
t.finish()

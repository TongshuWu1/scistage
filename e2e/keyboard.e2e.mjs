// UI audit Dec 8, W2: keyboard and contrast. Every dialog takes the keyboard when it opens, keeps Tab inside,
// closes with Esc and gives the keyboard back to what opened it (K1); a menu gives the keyboard back too (E4);
// the notes box and the panel's resize grip show where the keyboard is (K3); no faint text where the audit found
// it (K4); small controls are at least 24 px to click (K5); the save state and messages are read out (K6); the
// "Turn on the switch above first" line sits under its switch (U7).
import { readdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { launchApp, checker, fixture } from './helpers.mjs'

const t = checker('keyboard')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
/** Closes whatever dialogs are still open (a click beside them), so that one failure does not stop the rest. */
const closeAll = async (win, keep = 0) => {
  for (let i = 0; i < 4 && (await win.locator('[role=dialog][aria-modal=true]').count()) > keep; i++) await win.locator('.ui-scrim').last().click({ position: { x: 3, y: 3 } }).catch(() => {})
}
const until = async (fn, ms = 3000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not there yet */ }
    if (Date.now() > end) return false
    await wait(50)
  }
}

/** Opens a dialog and checks the four keyboard rules. `opener` is what has the keyboard before (focused here first). */
async function dialogKeys(win, label, open, { opener, back = 'opener' } = {}) {
  if (opener) await opener.focus()
  await win.evaluate(() => { window.__opener = document.activeElement })
  const dialogs = await win.locator('[role=dialog][aria-modal=true]').count()
  await open()
  t.ok(`${label}: opens`, await until(async () => (await win.locator('[role=dialog][aria-modal=true]').count()) > dialogs))
  t.ok(`${label}: the keyboard is inside the dialog when it opens`, await until(() => win.evaluate(() => !!document.activeElement?.closest('[role=dialog][aria-modal=true]'))), await win.evaluate(() => document.activeElement?.outerHTML.slice(0, 80)))
  // Tab through: it stays inside, and every control Tab can reach is reached before the walk comes round again.
  const stops = await win.evaluate(() => {
    const box = [...document.querySelectorAll('[role=dialog][aria-modal=true]')].pop()
    const list = [...box.querySelectorAll('button, input, select, textarea, a[href], [tabindex]')].filter((el) => el.tabIndex >= 0 && !el.disabled && el.getClientRects().length > 0)
    list.forEach((el, i) => el.setAttribute('data-kt', String(i)))
    return list.length
  })
  const outside = []
  const seen = new Set()
  for (let i = 0; i < Math.max(12, stops * 2 + 6); i++) {
    await win.keyboard.press('Tab')
    const where = await win.evaluate(() => (document.activeElement?.closest('[role=dialog][aria-modal=true]') ? null : (document.activeElement?.outerHTML ?? 'nothing').slice(0, 60)))
    if (where) outside.push(where)
    const k = await win.evaluate(() => document.activeElement?.getAttribute('data-kt'))
    if (k !== null && k !== undefined) seen.add(Number(k))
  }
  t.equal(`${label}: Tab stays inside`, outside, [])
  t.equal(`${label}: Tab reaches all ${stops} controls`, [...Array(stops).keys()].filter((i) => !seen.has(i)), [])
  // In a code box (Custom controls), the first Esc only leaves the box, so typed code is not lost; the next one closes.
  if (await win.evaluate(() => document.activeElement?.tagName === 'TEXTAREA')) await win.keyboard.press('Escape')
  await win.keyboard.press('Escape')
  t.ok(`${label}: Esc closes it`, await until(async () => (await win.locator('[role=dialog][aria-modal=true]').count()) === dialogs))
  await closeAll(win, dialogs)
  if (back === 'opener') t.ok(`${label}: the keyboard goes back to what opened it`, await until(() => win.evaluate(() => document.activeElement === window.__opener)), await win.evaluate(() => document.activeElement?.outerHTML.slice(0, 80)))
  else if (back) t.ok(`${label}: the keyboard goes back to ${back}`, await until(() => win.evaluate((sel) => !!document.activeElement?.closest(sel), back)), await win.evaluate(() => document.activeElement?.outerHTML.slice(0, 80)))
}

// Text that is too faint on its background (WCAG 4.5, 3 for large text), in the app's own interface. Disabled text is exempt.
const faint = (win, scope) =>
  win.evaluate((scope) => {
    const rgba = (s) => { const m = /rgba?\(([^)]+)\)/.exec(s); if (!m) return null; const p = m[1].split(/[,\s/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 } }
    const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 })
    const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b) }
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
    const bgOf = (el) => { const layers = []; for (let e = el; e && e.nodeType === 1; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break } } let base = { r: 0, g: 0, b: 0, a: 1 }; for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], base); return base }
    const opac = (el) => { let o = 1; for (let e = el; e && e.nodeType === 1; e = e.parentElement) o *= +getComputedStyle(e).opacity; return o }
    const seen = (el) => { const r = el.getBoundingClientRect(); return r.width >= 1 && r.height >= 1 && getComputedStyle(el).visibility !== 'hidden' && !el.closest('.sr-only') }
    const bad = []
    const root = document.querySelector(scope)
    if (!root) return ['no ' + scope]
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement
      if (!n.nodeValue.trim() || !el || !seen(el) || el.closest('[disabled], [aria-disabled="true"], .disabled, .stage, .thumb, .home-card-thumb')) continue
      const cs = getComputedStyle(el); const fg0 = rgba(cs.color); const bg = bgOf(el)
      const fg = over({ ...fg0, a: fg0.a * opac(el) }, bg)
      const px = parseFloat(cs.fontSize); const large = px >= 24 || (px >= 18.66 && +cs.fontWeight >= 700)
      const r = ratio(fg, bg)
      if (r < (large ? 3 : 4.5)) bad.push(`${n.nodeValue.trim().slice(0, 30)} (${r.toFixed(2)}, ${el.className})`)
    }
    return bad
  }, scope)

/** How far a control can be clicked, through its middle, across and down (its click area may be larger than its drawing). */
const hitArea = (win, locator) =>
  locator.evaluate((el) => {
    const r = el.getBoundingClientRect(); const cx = r.left + r.width / 2, cy = r.top + r.height / 2
    const on = (x, y) => { const top = document.elementFromPoint(x, y); return !!top && (top === el || el.contains(top)) }
    const reach = (dx, dy) => { let n = 0; while (n < 40 && on(cx + dx * (n + 0.5), cy + dy * (n + 0.5))) n += 0.5; return n }
    return { w: reach(-1, 0) + reach(1, 0), h: reach(0, -1) + reach(0, 1), size: `${Math.round(r.width)}x${Math.round(r.height)}` }
  })
async function target(win, label, locator) {
  const n = await locator.count()
  if (n === 0) return t.ok(`${label}: found`, false)
  const a = await hitArea(win, locator.first())
  t.ok(`${label}: 24 px to click both ways (drawn ${a.size})`, a.w >= 23.5 && a.h >= 23.5, JSON.stringify(a))
}

// ============================================================ editor
{
  const s = await launchApp()
  const { win } = s
  const presentButton = win.locator('.topbar').getByRole('button', { name: 'Present', exact: true })

  // ---------- K1: every dialog
  await dialogKeys(win, 'Connect an AI app (Help menu)', () => s.menu('aiConnect'), { opener: presentButton })
  await dialogKeys(win, 'Keyboard shortcuts', () => s.menu('shortcuts'), { opener: presentButton })
  await dialogKeys(win, 'About', () => s.menu('about'), { opener: presentButton })
  await dialogKeys(win, 'AI activity', () => s.menu('aiActivity'), { opener: presentButton })
  await win.getByRole('tab', { name: 'Slide show', exact: true }).click()
  const custom = win.getByRole('button', { name: /^Custom(…|: edit)/ })
  await dialogKeys(win, 'Custom controls', () => custom.click(), { opener: custom })
  // Custom controls: Esc while typing CSS keeps the dialog and the text; a second Esc asks the
  // discard question (there are typed changes), whose Keep editing keeps them and Discard closes.
  await custom.click()
  const css = win.getByRole('dialog', { name: 'Custom controls' }).getByLabel('CSS', { exact: true })
  await css.click(); await win.keyboard.press('Control+End'); await win.keyboard.type('.typed { color: red; }')
  await win.keyboard.press('Escape'); await wait(200)
  t.ok('Custom controls: Esc in the CSS box keeps the dialog open and the typed text', (await win.locator('.ui-dialog').count()) === 1 && (await css.inputValue()).includes('.typed { color: red; }'))
  t.ok('Custom controls: …and puts the keyboard on the dialog', await win.evaluate(() => document.activeElement?.getAttribute('role') === 'dialog'))
  await win.keyboard.press('Escape')
  const discard = win.getByRole('dialog', { name: 'Discard your changes to the controls?' })
  t.ok('Custom controls: a second Esc asks before discarding the typed CSS', await until(async () => (await discard.count()) === 1))
  t.ok('Custom controls: …with the keyboard inside the question', await win.evaluate(() => !!document.activeElement?.closest('[role=dialog]')?.textContent?.includes('Discarding them cannot be undone')))
  await win.keyboard.press('Escape')
  t.ok('Custom controls: Esc on the question keeps editing, text intact', await until(async () => (await discard.count()) === 0) && (await win.locator('.ui-dialog').count()) === 1 && (await css.inputValue()).includes('.typed { color: red; }'))
  // Every way of asking puts the keyboard on Keep editing (audit S4): Esc, Cancel, and a click beside the dialog.
  const onKeep = () => win.evaluate(() => document.activeElement?.textContent?.trim() === 'Keep editing')
  for (const [how, ask] of [
    ['Esc', () => win.keyboard.press('Escape')],
    ['Cancel', () => win.getByRole('dialog', { name: 'Custom controls' }).getByRole('button', { name: 'Cancel', exact: true }).click()],
    ['a click beside the dialog', () => win.mouse.click(4, 300)]
  ]) {
    await ask()
    t.ok(`Custom controls: the question asked by ${how} has the keyboard on Keep editing`, await until(async () => (await discard.count()) === 1 && (await onKeep())))
    if (how !== 'a click beside the dialog') { await win.keyboard.press('Enter'); await until(async () => (await discard.count()) === 0) }
  }
  await discard.getByRole('button', { name: 'Discard changes' }).click()
  t.ok('Custom controls: Discard changes closes it', await until(async () => (await win.locator('.ui-dialog').count()) === 0))
  // …and with the code unchanged, Esc in the box then Esc on the dialog closes at once.
  await custom.click()
  await css.click(); await win.keyboard.press('Escape'); await wait(200); await win.keyboard.press('Escape')
  t.ok('Custom controls: unchanged code, a second Esc closes it with no question', await until(async () => (await win.locator('.ui-dialog').count()) === 0))

  // About: a licence button hides the list it is in; the keyboard stays in the dialog (Esc still closes it).
  await s.menu('about')
  await win.locator('.about-licence').first().waitFor()
  await win.locator('.about-licence').first().focus()
  await win.keyboard.press('Enter')
  await wait(300)
  t.ok('About: after a licence opens, the keyboard is still in the dialog', await win.evaluate(() => !!document.activeElement?.closest('[role=dialog]')))
  await win.keyboard.press('Escape')
  await until(async () => (await win.locator('.about-sheet').count()) === 0)

  // A version's "Edit description" (a dialog opened from a right-click menu): the keyboard goes back to the row.
  await win.keyboard.press('Control+s')
  await until(() => win.locator('.saved-version').isVisible())
  await win.keyboard.press('Escape')
  if (!(await win.locator('.versions').isVisible())) await s.menu('versions')
  const row = win.locator('.versions .version-row[data-version="V1"]')
  await row.waitFor()
  await dialogKeys(win, 'Edit description (from a menu)', async () => { await row.click({ button: 'right' }); await win.getByRole('menuitem', { name: 'Edit description', exact: true }).click() }, { back: '.version-row[data-version="V1"]' })

  // ---------- K4: the selected version row
  await win.locator('.versions .version-row[data-version="current"]').click()
  t.equal('K4: no faint text in Versions (the selected row too)', await faint(win, '.versions'), [])

  // ---------- K4 + U7: Connect an AI app with the switch off
  await s.menu('aiConnect')
  await win.locator('.ai-connect').waitFor()
  await until(async () => (await win.locator('.ai-desktop .ai-status').count()) > 0)
  t.equal('K4: no faint text in Connect an AI app while the switch is off', await faint(win, '.ui-dialog'), [])
  t.equal('U7: the "Turn on the switch" line comes right after the switch', await win.locator('.ai-connect').evaluate((el) => { const sw = el.querySelector('.ui-toggle'); return [sw?.nextElementSibling?.className, sw?.nextElementSibling?.textContent?.slice(0, 26)] }), ['ai-hint', 'Turn on the switch above f'])
  await win.keyboard.press('Escape')
  await closeAll(win)

  // ---------- E4: a toolbar menu gives the keyboard back to its button
  const shape = win.locator('.toolbar').getByRole('button', { name: /^Shape/ }).first()
  await shape.click()
  await win.locator('.context-menu').waitFor()
  await win.keyboard.press('ArrowDown')
  await win.keyboard.press('Escape')
  t.ok('E4: Esc on the Shape menu puts the keyboard back on the Shape button', await until(() => shape.evaluate((el) => document.activeElement === el)), await win.evaluate(() => document.activeElement?.outerHTML.slice(0, 80)))

  const arrow = win.locator('.split-arrow')
  await arrow.click()
  await win.locator('.layout-popover').waitFor()
  await win.keyboard.press('Escape')
  t.ok('E4: Esc on the layout popup puts the keyboard back on its arrow', await until(() => arrow.evaluate((el) => document.activeElement === el)), await win.evaluate(() => document.activeElement?.outerHTML.slice(0, 80)))

  // ---------- K3: focus rings
  await win.keyboard.press('Tab') // keyboard use, so :focus-visible applies to what gets focus next
  await win.locator('.notes-pane textarea').focus()
  t.ok('K3: the notes box shows a ring while it has the keyboard', await win.locator('.notes-pane').evaluate((el) => { const cs = getComputedStyle(el); return cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2 }))
  await win.locator('.dock-grip').focus()
  t.ok('K3: the panel\'s resize grip shows a ring while it has the keyboard', await win.locator('.dock-grip').evaluate((el) => { const cs = getComputedStyle(el); return cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2 }))
  await win.locator('.dock-grip').blur()

  // ---------- K5: 24 px targets
  await target(win, 'K5: layout arrow next to New slide', win.locator('.split-arrow'))
  await target(win, 'K5: panel resize grip', win.locator('.dock-grip'))
  t.ok('K5: the grip\'s grab area stays off the rail (a press 2 px inside the rail lands on a rail tab)', await win.evaluate(() => { const tab = document.querySelector('.props-rail [role=tab]:not([disabled])').getBoundingClientRect(); const top = document.elementFromPoint(tab.left + 2, tab.top + tab.height / 2); return !!top && !top.closest('.dock-grip') }))
  // The notes' grip is there while the notes are open (W6: one line while empty and not being written in).
  await win.locator('.notes-pane textarea').focus()
  await target(win, 'K5: notes resize grip', win.locator('.notes-grip'))
  await win.locator('.notes-pane textarea').blur()
  // The grip's grab area never covers a button: "Play click" runs up to the panel edge.
  await win.locator('.thumb').nth(1).click(); await wait(200)
  await win.locator('.step-chip[data-click="1"]').click(); await wait(200)
  const play = await win.locator('.step-play').boundingBox()
  const dockWidth = await win.locator('.dock').evaluate((el) => el.getBoundingClientRect().width)
  t.ok('K5: the right edge of "Play click" is the button, not the panel grip', await win.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.step-play'), [play.x + play.width - 2, play.y + play.height / 2]))
  await win.mouse.click(play.x + play.width - 2, play.y + play.height / 2)
  t.ok('K5: a click there plays the click (and does not resize the panel)', await until(() => win.evaluate(() => document.querySelector('main.canvas').getAnimations({ subtree: true }).length > 0), 1500) && (await win.locator('.dock').evaluate((el) => el.getBoundingClientRect().width)) === dockWidth)
  await wait(1500); await win.locator('.thumb').first().click(); await wait(200)
  await target(win, 'K5: Versions filter', win.locator('.versions .ui-segmented button'))
  await s.menu('versions') // back to Properties
  await until(() => win.getByRole('tab', { name: 'Slide show', exact: true }).isVisible())
  await win.getByRole('tab', { name: 'Slide show', exact: true }).click()
  await target(win, 'K5: "Custom…" button', win.locator('.prop-button', { hasText: /^Custom/ }))
  // An object's name, its one-button rows and the colour swatches.
  const box = win.locator('main.canvas .comp.type-text').first()
  await box.click()
  await target(win, 'K5: object name', win.locator('.props-name'))
  await win.locator('.props-rail').getByRole('tab', { name: 'Object', exact: true }).click()
  await target(win, 'K5: a button in a row of buttons (Align left)', win.locator('.prop-seg.actions button[aria-label="Align left"]'))
  for (const tab of ['Style', 'Text']) {
    await win.locator('.props-rail').getByRole('tab', { name: tab, exact: true }).click().catch(() => {})
    if (await win.locator('.props .prop-color:visible').count()) { await win.locator('.props .prop-color:visible').first().click(); break }
  }
  if (await win.locator('.color-popover').count()) await target(win, 'K5: colour swatch', win.locator('.color-popover .swatch-btn').nth(1))
  else t.ok('K5: colour picker found', false)
  await win.keyboard.press('Escape')
  await s.menu('about')
  await win.locator('.about-licence').first().waitFor()
  await target(win, 'K5: licence link in About', win.locator('.about-licence').first())
  await win.keyboard.press('Escape')

  // ---------- K6: the save state and messages are read out
  // Routine autosaves are silent (the full rule is in tests/saveNews.test.ts); a failed save is said.
  t.equal('K6: the save line is a status region, silent after routine saves', await win.locator('[data-save-live]').evaluate((el) => [el.getAttribute('role'), el.textContent]), ['status', ''])
  t.ok('K6: the message area is a status region that is there before any message', await win.locator('.ui-toasts[role=status]').count() === 1)
  await win.keyboard.press('Control+s') // no changes since V1: a message
  t.ok('K6: a message appears inside that region', await until(async () => /No changes/.test(await win.locator('.ui-toasts[role=status] .ui-toast').innerText())))
  const deckDir = readdirSync(s.library).map((n) => join(s.library, n)).find((p) => statSync(p).isDirectory())
  renameSync(deckDir, deckDir + ' moved')
  await s.menu('addEquation'); await wait(200); await win.keyboard.press('Escape')
  t.ok('K6: a save that fails is said: "Not saved"', await until(async () => (await win.locator('[data-save-live]').textContent()) === 'Not saved', 5000))

  await s.close()
}

// ============================================================ Home
{
  const s = await launchApp({}, { home: true })
  const { win } = s
  const ai = win.locator('.home-ai')
  await dialogKeys(win, 'Connect an AI app (Home)', () => ai.click(), { opener: ai })
  const newFolder = win.locator('[data-place="library"]')
  await dialogKeys(win, 'New folder (from a menu)', async () => { await newFolder.click({ button: 'right' }); await win.getByRole('menuitem', { name: 'New folder', exact: true }).click() }, { back: null })
  t.equal('K4: no faint text on Home', await faint(win, '.home'), [])
  // Import HTML is its own modal box; the same rules.
  await s.stubOpen([fixture(join('html', 'steps-deck.html'))])
  // From File > Import HTML… (W18.10: no Import button in the Home header); the keyboard returns to where it was.
  const importButton = win.getByRole('button', { name: 'New presentation', exact: true }).first()
  await dialogKeys(win, 'Import HTML', async () => { await s.clickMenu(['File', 'Import HTML…']); await win.locator('.imp').waitFor({ timeout: 10000 }); await until(() => win.locator('.imp-foot button').count().then((n) => n > 0), 30000) }, { opener: importButton })
  await s.close()
}

t.finish()

// Object basics, part 2 (spec K2): lock, hide while editing, and the Objects list.
// Done with the mouse and the keyboard, and checked in the file that autosave writes.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checker, fixture, launchApp, launchBrowser, outputDir } from './helpers.mjs'

const t = checker('lock')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const s = await launchApp({}, { library })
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
const stage = () => win.locator('main.canvas .stage').first()
const at = async (x, y) => { const b = await stage().boundingBox(); return [b.x + (x / 1920) * b.width, b.y + (y / 1080) * b.height] }
const comps = () => read().slides[2].components
const byText = (text) => comps().find((c) => JSON.stringify(c.props?.content ?? '').includes(text))
const undoTip = () => win.locator('.toolbar button[aria-label^="Undo"]').getAttribute('aria-label')
const toast = () => win.locator('.ui-toast').innerText().catch(() => '')
const selectedOnStage = () => win.locator('main.canvas .overlay .selection:not(.handles):not(.lock-corner)').count()
const draw = async (action, x1, y1, x2, y2, text) => {
  await s.menu(action); await wait(100)
  const a = await at(x1, y1); const b = await at(x2, y2)
  await win.mouse.move(...a); await win.mouse.down(); await win.mouse.move(...b, { steps: 5 }); await win.mouse.up()
  // Typed at a human pace: with no pause at all, a key can arrive while the text box is still opening.
  await win.keyboard.type(text, { delay: 40 }); await win.keyboard.press('Escape'); await wait(150)
  await until(() => !!byText(text))
}
const dragMouse = async (from, to) => { await win.mouse.move(...from); await win.mouse.down(); await win.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 3 }); await win.mouse.move(...to, { steps: 3 }); await win.mouse.up(); await wait(150) }
const row = (text) => win.locator('.objects-list .object-row', { hasText: text })
const rowNames = () => win.locator('.objects-list .object-row .object-name').evaluateAll((els) => els.map((e) => e.textContent.trim()))

// ---------- the third slide gets a big shape "Backdrop" with two small ones on it
await win.locator('.thumb').nth(2).click(); await wait(200)
await draw('addRect', 150, 520, 1750, 1000, 'Backdrop')
await draw('addEllipse', 400, 620, 700, 820, 'Alpha')
await draw('addEllipse', 1100, 620, 1400, 820, 'Beta')
await win.keyboard.press('Escape')

// ---------- lock
await win.mouse.click(...(await at(900, 950))); await wait(150)
await win.keyboard.press('Control+Shift+L')
t.ok('Ctrl+Shift+L locks the selection', await until(() => byText('Backdrop').locked === true))
t.equal('lock: one undo step, named', await undoTip(), 'Undo: Lock')
t.equal('locked selection: dashed outline, a lock at the corner, no handles', [await win.locator('main.canvas .overlay .selection.locked').count(), await win.locator('main.canvas .overlay .unlock-button').count(), await win.locator('main.canvas .overlay .handle').count()], [1, 1, 0])
await win.screenshot({ path: join(outputDir, 'lock-selection.png') })
t.match('locked: Transform says why its rows are off', await win.locator('.props [data-panel="object.transform"]').innerText(), /Locked\. Unlock to move or resize\./)
t.ok('locked: the Transform fields cannot be typed in', await win.locator('.props input[aria-label="Position X"]').isDisabled())

await win.keyboard.press('Escape'); await wait(100)
await win.mouse.click(...(await at(900, 950))); await wait(150)
t.equal('a click on a locked object selects it', [await selectedOnStage(), await win.locator('main.canvas .overlay .selection.locked').count()], [1, 1])
await dragMouse(await at(900, 950), await at(1000, 1000))
await wait(500)
t.equal('dragging a locked object does not move it', byText('Backdrop').layout, { x: 150, y: 520, w: 1600, h: 480 })

// A drag that starts on the locked backdrop draws a selection box, as on an empty slide.
await win.keyboard.press('Escape')
// The box stays below the slide's own text box, which ends at y 760.
await dragMouse(await at(200, 780), await at(1500, 900))
t.equal('box-select over a locked backdrop takes only what lies on it', await win.locator('main.canvas .overlay .selection.multi').count(), 2)
t.equal('box-select: the locked one is not in the selection', await win.locator('main.canvas .overlay .selection.locked').count(), 0)

await win.keyboard.press('Escape'); await win.mouse.click(...(await at(960, 100))); await wait(100)
await win.keyboard.press('Control+a'); await wait(150)
const all = await selectedOnStage()
t.equal('Ctrl+A passes over the locked object', [all, await win.locator('main.canvas .overlay .selection.locked').count()], [comps().length - 1, 0])

// Delete, nudge and Cut leave locked objects alone and say so.
await win.keyboard.press('Escape')
await win.mouse.click(...(await at(900, 950))); await wait(100)
t.equal('locked: Delete is greyed in the mini toolbar', await win.locator('.mini-toolbar button[aria-label="Delete"]').isDisabled(), true)
await win.locator('.mini-toolbar button[aria-label="Delete"]').hover({ force: true })
t.ok('locked: its tooltip says Locked', await until(() => win.locator('.ui-tooltip').innerText().then((x) => x.trim() === 'Locked'), 2000))
await win.mouse.move(...(await at(900, 950)))
await win.keyboard.press('Delete'); await wait(400)
t.ok('Delete on a locked object keeps it', !!byText('Backdrop'))
t.match('Delete on a locked object: a message says how to unlock', await toast(), /^Locked\. Unlock it first \(Ctrl\+Shift\+L\)$/)
await win.keyboard.press('ArrowRight'); await wait(400)
t.equal('arrow keys do not move a locked object', byText('Backdrop').layout.x, 150)
await win.keyboard.down('Shift'); await win.mouse.click(...(await at(550, 720))); await win.keyboard.up('Shift'); await wait(150)
t.equal('Shift+click adds to a locked selection', await selectedOnStage(), 2)
await win.keyboard.press('ArrowRight')
t.ok('nudge with one locked and one free: the free one moves', await until(() => byText('Alpha').layout.x === 410))
t.equal('nudge: the locked one stayed, and a message counts it', [byText('Backdrop').layout.x, await toast()], [150, '1 locked object was kept'])
await win.keyboard.press('Delete')
t.ok('Delete with one locked and one free: only the free one goes', await until(() => !byText('Alpha') && !!byText('Backdrop')))
await s.menu('undo'); await until(() => !!byText('Alpha'))

// Copies are not locked.
await win.keyboard.press('Escape'); await win.mouse.click(...(await at(900, 950))); await wait(100)
await win.keyboard.press('Control+d')
t.ok('a duplicate of a locked object is not locked', await until(() => comps().filter((c) => JSON.stringify(c.props?.content ?? '').includes('Backdrop')).length === 2 && comps().filter((c) => c.locked).length === 1))
await s.menu('undo'); await until(() => comps().filter((c) => JSON.stringify(c.props?.content ?? '').includes('Backdrop')).length === 1)

// The lock at the corner unlocks.
await win.keyboard.press('Escape'); await win.mouse.click(...(await at(900, 950))); await wait(150)
await win.locator('main.canvas .overlay .unlock-button').click()
t.ok('the lock at the corner unlocks', await until(() => byText('Backdrop').locked === false))
t.equal('unlock: named in undo, and the handles are back', [await undoTip(), await win.locator('main.canvas .overlay .handle').count() > 0], ['Undo: Unlock', true])
await win.locator('.props [data-panel="object.transform"] button[aria-label="Lock"]').click()
t.ok('the lock in the Transform header locks', await until(() => byText('Backdrop').locked === true))
{
  await win.mouse.click(...(await at(900, 950)), { button: 'right' })
  await win.getByRole('menuitem', { name: /^Unlock/ }).click()
  t.ok('right-click > Unlock', await until(() => byText('Backdrop').locked === false))
  await s.menu('undo'); await until(() => byText('Backdrop').locked === true)
}

// ---------- the Objects list
await win.keyboard.press('Escape')
await win.getByRole('tab', { name: 'Objects', exact: true }).click()
await win.waitForSelector('.objects-list')
t.equal('Objects list: front-most first, with the kind and the first words', (await rowNames()).slice(0, 3), ['Ellipse Beta', 'Ellipse Alpha', 'Rectangle Backdrop'])
t.equal('Objects list: a locked row shows its lock', await row('Backdrop').locator('.object-flag.on[aria-label="Unlock"]').count(), 1)

// A buried object: put a new shape right over Alpha, then pick Alpha in the list.
await draw('addRect', 380, 600, 720, 840, 'Cover')
await win.keyboard.press('Escape')
await row('Alpha').click(); await wait(150)
t.equal('Objects list: clicking a buried object selects it', [await win.locator('.props-header').innerText().then((x) => /Ellipse/.test(x)), await selectedOnStage(), await row('Alpha').getAttribute('aria-selected')], [true, 1, 'true'])
await win.keyboard.press('F2')
await win.locator('.objects-list input[aria-label="Object name"]').fill('First result'); await win.keyboard.press('Enter')
t.ok('Objects list: F2 renames', await until(() => byText('Alpha').name === 'First result'))
t.equal('Objects list: the row and Properties show the name', [(await rowNames()).includes('First result'), /First result/.test(await win.locator('.props-header').innerText())], [true, true])
await win.keyboard.press('ArrowDown'); await wait(150)
t.equal('Objects list: the arrow keys move the selection', await row('Backdrop').getAttribute('aria-selected'), 'true')

// Selecting on the slide highlights the row.
await win.mouse.click(...(await at(1250, 720))); await wait(150)
t.equal('selecting on the slide highlights the row', await row('Beta').getAttribute('aria-selected'), 'true')

// Drag a row: Cover (front) goes below Beta. One undo step.
const order = () => comps().filter((c) => c.type === 'shape').map((c) => (c.name ?? JSON.stringify(c.props.content).match(/"text":"(\w+)"/)?.[1]))
t.equal('before the drag: stacking order, back first', order(), ['Backdrop', 'First result', 'Beta', 'Cover'])
await wait(1100)
await row('Cover').dragTo(row('First result'), { targetPosition: { x: 60, y: 6 } })
t.ok('Objects list: dragging a row changes the stacking order', await until(() => order().join() === 'Backdrop,First result,Cover,Beta'), order().join())
await s.menu('undo')
t.ok('Objects list: that was one undo step', await until(() => order().join() === 'Backdrop,First result,Beta,Cover'), order().join())

// ---------- hide while editing
await row('Cover').hover()
await row('Cover').getByRole('button', { name: 'Hide while editing' }).click()
t.ok('the eye in the list hides an object', await until(() => byText('Cover').hidden === true))
t.equal('hide: one undo step, named', await undoTip(), 'Undo: Hide')
t.equal('hidden: not drawn in the editor', await win.locator('main.canvas .stage .comp', { hasText: 'Cover' }).count(), 0)
t.match('hidden: a chip on the stage counts it', await win.locator('.hidden-chip').innerText(), /^1 hidden\s*Show all$/)
t.ok('hidden: the thumbnail still shows it', (await win.getByRole('tab', { name: 'Slides', exact: true }).click(), await win.locator('.thumb').nth(2).innerText()).includes('Cover'))
await win.getByRole('tab', { name: 'Objects', exact: true }).click()
t.equal('hidden: its row is greyed', await row('Cover').evaluate((el) => el.classList.contains('is-hidden')), true)
// What was under it can be clicked now.
await win.keyboard.press('Escape'); await win.mouse.click(...(await at(550, 720))); await wait(150)
t.equal('hidden: what lies under it can be clicked', await row('First result').getAttribute('aria-selected'), 'true')
await row('Cover').click(); await wait(150)
t.equal('hidden and selected in the list: only an outline shows where it is', [await win.locator('main.canvas .overlay .selection.hidden-object').count(), await win.locator('main.canvas .overlay .handle').count()], [1, 0])
await win.screenshot({ path: join(outputDir, 'lock-objects-list.png') })
t.equal('Visibility panel: the switch is on', await win.locator('.props [data-panel="object.visibility"] input[role=switch]').isChecked(), true)
// A copy of a hidden object comes out shown: a paste that shows nothing would look broken.
{
  const covers = () => comps().filter((c) => JSON.stringify(c.props?.content ?? '').includes('Cover'))
  await win.keyboard.press('Control+d')
  t.ok('a duplicate of a hidden object is shown', await until(() => covers().length === 2 && covers().filter((c) => c.hidden).length === 1))
  await s.menu('undo'); await until(() => covers().length === 1)
}

// The exported file shows hidden objects: hiding is for editing only.
{
  const out = join(mkdtempSync(join(tmpdir(), 'scistage-lock-')), 'talk.html')
  await s.stubSave(out); await s.menu('exportHtml')
  await win.waitForFunction(() => /Exported|Could not/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 30000 }).catch(() => undefined)
  const { browser, context } = await launchBrowser()
  const page = await context.newPage()
  await page.goto(pathToFileURL(out).href + '#3'); await page.waitForSelector('.presenter .stage')
  t.ok('hidden: present in the exported HTML', (await page.locator('.presenter .stage').first().innerText()).includes('Cover'))
  await browser.close()
}

// So does the slide show.
await s.menu('presentCurrent'); await win.waitForSelector('.presenter .stage')
t.ok('hidden: present in the slide show', (await win.locator('.presenter .stage').first().innerText()).includes('Cover'))
await win.keyboard.press('Escape'); await win.waitForSelector('.presenter', { state: 'detached' })

await win.locator('.hidden-chip button').click()
t.ok('"Show all" brings it back', await until(() => comps().every((c) => c.hidden === false)))
t.equal('show all: named in undo, the chip is gone, the object is drawn', [await undoTip(), await win.locator('.hidden-chip').count(), await win.locator('main.canvas .stage .comp', { hasText: 'Cover' }).count()], ['Undo: Show', 0, 1])

// The switch in Properties and the right-click list do the same.
await win.mouse.click(...(await at(1250, 720))); await wait(150)
await win.locator('.props [data-panel="object.visibility"] .prop-switch').click()
t.ok('Visibility > Hide while editing', await until(() => byText('Beta').hidden === true))
await s.menu('undo'); await until(() => byText('Beta').hidden === false)
await win.mouse.click(...(await at(1250, 720)), { button: 'right' })
await win.getByRole('menuitem', { name: 'Hide while editing', exact: true }).click()
t.ok('right-click > Hide while editing', await until(() => byText('Beta').hidden === true))
await s.menu('undo'); await until(() => byText('Beta').hidden === false)

// ---------- groups in the list
await win.keyboard.press('Escape')
await win.mouse.click(...(await at(550, 720))); await win.keyboard.down('Shift'); await win.mouse.click(...(await at(1250, 720))); await win.keyboard.up('Shift'); await wait(150)
await win.keyboard.press('Control+g')
await until(() => comps().some((c) => c.type === 'group'))
t.equal('a group is one folded row', [(await rowNames()).includes('Group'), (await rowNames()).some((n) => /Beta/.test(n))], [true, false])
await row('Group').locator('button.object-chevron').click(); await wait(150)
t.ok('unfolded: its children show', (await rowNames()).some((n) => /Beta/.test(n)))
await row('Beta').click(); await wait(200)
t.equal('clicking a child goes into the group and selects it', [await win.locator('main.canvas .entered-group').count(), await row('Beta').getAttribute('aria-selected')], [1, 'true'])
await row('Beta').hover(); await row('Beta').getByRole('button', { name: 'Lock', exact: true }).click()
t.ok('lock on a child inside a group', await until(() => comps().find((c) => c.type === 'group').children.some((k) => k.locked)))
await row('Backdrop').click(); await wait(150)
t.equal('clicking a row on the slide leaves the group', await win.locator('main.canvas .entered-group').count(), 0)
await win.keyboard.press('Escape'); await wait(100)
t.ok('Esc gives the keyboard back to the slide', await win.evaluate(() => !document.activeElement?.closest('.objects-list')))

// The choice of tab is remembered.
t.equal('the left tab is remembered', await win.evaluate(() => localStorage.getItem('scistage.leftTab')), 'objects')
t.equal('no errors', s.errors, [])
await s.close()
t.finish()

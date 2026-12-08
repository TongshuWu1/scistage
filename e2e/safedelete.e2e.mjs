// W1 safe delete (design/ui-audit-dec8.md). On sample slide 2 the mini toolbar of the selected equation lay on the
// text line above it, and a click meant for that line hit the toolbar's Delete: the equation was gone with no message.
// Now the toolbar has no Delete, keeps off other objects where it can, and every delete says what went, with Undo.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp } from './helpers.mjs'

const t = checker('safedelete')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-safedelete-'))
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
const hasEq = () => read().slides[1].components.some((c) => c.id === 'eq-1')
const note = win.locator('.ui-toast', { hasText: /^Deleted/ })
const centre = async (loc) => { const b = await loc.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2] }
const overlap = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y

// ---------- the click that deleted the equation (audit screens 31d -> 31e -> 32)
await win.locator('.thumb').nth(1).click(); await wait(400)
await win.locator('.step-chip').nth(1).click(); await wait(300)
const eq = win.locator('main.canvas .comp.type-latex').first()
const line = win.locator('main.canvas .comp[data-id="text-5"]')
await win.mouse.click(...(await centre(eq))); await wait(300)
t.equal('slide 2, click 1: the equation is selected', await win.locator('.props-header').innerText().then((x) => /Equation/.test(x)), true)
const bar = await win.locator('.mini-toolbar').boundingBox()
t.ok('the mini toolbar is shown', bar !== null)
t.equal('the mini toolbar has no Delete', await win.locator('.mini-toolbar [aria-label="Delete"]').count(), 0)
const others = await win.locator('main.canvas .comp.editable').evaluateAll((els) => els.filter((e) => e.dataset.id !== 'eq-1').map((e) => { const b = e.getBoundingClientRect(); return { id: e.dataset.id, x: b.x, y: b.y, width: b.width, height: b.height } }))
t.equal('the mini toolbar lies on no other object', others.filter((o) => overlap(bar, o)).map((o) => o.id), [])
await win.mouse.click(...(await centre(line))); await wait(300)
t.equal('a click on the line above selects that text', await win.locator('.props-header').innerText().then((x) => /^Text/.test(x.trim())), true)
await wait(600)
t.equal('…and the equation is still there', hasEq(), true)

// ---------- Delete key: a note says what went, and its Undo brings it back
await win.mouse.click(...(await centre(eq))); await wait(200)
await win.keyboard.press('Delete')
t.ok('Delete removes the equation', await until(() => !hasEq()))
t.equal('a note says what was deleted', await note.innerText().then((x) => x.replace(/\s+/g, ' ').trim()), 'Deleted Equation. Undo')
t.ok('the note is in a status region (role=status on it or on the Toasts box)', (await note.locator('xpath=ancestor-or-self::*[@role="status"]').count()) >= 1)
await note.getByRole('button', { name: 'Undo' }).click()
t.ok('Undo in the note brings the equation back', await until(() => hasEq()))
t.equal('the note goes after Undo', await note.count(), 0)

// ---------- the note goes by itself after about 6 s
await win.mouse.click(...(await centre(eq))); await wait(200)
await win.keyboard.press('Delete')
t.ok('a second delete shows the note again', await until(() => note.isVisible()))
await wait(4500)
t.equal('…still there after 4.5 s', await note.count(), 1)
t.ok('…and gone after about 6 s', await until(() => note.count().then((n) => n === 0), 3000))
await win.keyboard.press('Control+z')
t.ok('Ctrl+Z brings it back', await until(() => hasEq()))

// ---------- another change takes the note away, so its Undo never undoes something else
await win.mouse.click(...(await centre(eq))); await wait(200)
await win.keyboard.press('Delete')
await until(() => note.isVisible())
await win.keyboard.press('Control+z')
t.ok('Ctrl+Z while the note shows: the equation is back and the note goes', await until(async () => hasEq() && (await note.count()) === 0))

// ---------- the right-click list and the "…" menu still delete, with the note
await win.mouse.click(...(await centre(eq)), { button: 'right' }); await wait(200)
await win.locator('.context-menu .ui-menu-quick [aria-label="Delete"]').click()
t.ok('right-click > Delete removes it, with the note', await until(async () => !hasEq() && (await note.count()) === 1))
await note.getByRole('button', { name: 'Undo' }).click()
t.ok('…and Undo restores it', await until(() => hasEq()))

// ---------- no free spot: an object larger than the whole slide area lies under every candidate. The bar then goes
// above the selection as before W1; a click there can only hit a format button, Duplicate or More, never a delete.
const field = (label) => win.locator(`.props input[aria-label="${label}"]`)
const type = async (label, text) => { await field(label).click(); await win.keyboard.press('Control+a'); await win.keyboard.type(text); await win.keyboard.press('Enter'); await wait(150) }
await win.locator('.thumb').nth(1).click(); await wait(300)
await win.locator('.step-chip').first().click(); await wait(300)
await win.mouse.click(...(await centre(win.locator('main.canvas .comp[data-id="text-4"]')))); await wait(200)
await type('Position X', '-1000'); await type('Position Y', '-1000'); await type('Size W', '4000'); await type('Size H', '3000')
t.ok('the title box now covers more than the slide area', await until(() => { const c = read().slides[1].components.find((x) => x.id === 'text-4'); return c.layout.w === 4000 && c.layout.h === 3000 }))
await win.mouse.click(...(await centre(eq))); await wait(300)
const spot = await win.locator('.mini-toolbar').getAttribute('data-spot')
const [bar2, eqBox] = [await win.locator('.mini-toolbar').boundingBox(), await eq.boundingBox()]
t.equal('no free spot: the bar takes the old place, above the selection', [spot, bar2.y + bar2.height <= eqBox.y], ['fallback', true])
t.equal('…and has no Delete', await win.locator('.mini-toolbar [aria-label="Delete"]').count(), 0)
await win.keyboard.press('Control+z'); await win.keyboard.press('Control+z'); await win.keyboard.press('Control+z'); await win.keyboard.press('Control+z')
t.ok('four undos put the title back', await until(() => read().slides[1].components.find((x) => x.id === 'text-4').layout.w === 1680))

// ---------- one locked object among the selection: one note says what went and what was kept
await win.locator('.thumb').nth(1).click(); await wait(300)
await win.mouse.click(...(await centre(line))); await wait(150)
await win.keyboard.press('Control+Shift+L')
await until(() => read().slides[1].components.find((c) => c.id === 'text-5').locked === true)
await win.mouse.click(...(await centre(eq))); await wait(150)
await win.keyboard.down('Shift'); await win.mouse.click(...(await centre(line))); await win.keyboard.up('Shift'); await wait(150)
await win.keyboard.press('Delete')
t.ok('mixed: the free object goes, the locked one stays', await until(() => !hasEq() && read().slides[1].components.some((c) => c.id === 'text-5')))
t.equal('mixed: one note with both', await note.innerText().then((x) => x.replace(/\s+/g, ' ').trim()), 'Deleted Equation. 1 locked object was kept. Undo')
await note.getByRole('button', { name: 'Undo' }).click()
await until(() => hasEq())
await win.mouse.click(...(await centre(line))); await wait(150)
await win.keyboard.press('Delete'); await wait(300)
t.equal('all locked: the old message, no delete note', [await win.locator('.ui-toast').innerText(), await note.count()], ['Locked. Unlock it first (Ctrl+Shift+L)', 0])
await win.keyboard.press('Control+Shift+L')
await until(() => read().slides[1].components.find((c) => c.id === 'text-5').locked === false)

// ---------- a slide
const slides = read().slides.length
await win.locator('.thumb').nth(1).click({ button: 'right' }); await wait(200)
await win.getByRole('menuitem', { name: 'Delete slide' }).click()
t.ok('Delete slide removes it', await until(() => read().slides.length === slides - 1))
t.equal('the note names the slide', await note.innerText().then((x) => x.replace(/\s+/g, ' ').trim()), 'Deleted slide 2 “Equation of motion”. Undo')
await note.getByRole('button', { name: 'Undo' }).click()
t.ok('Undo brings the slide back', await until(() => read().slides.length === slides && read().slides[1].components.some((c) => c.id === 'eq-1')))

await s.close()
t.finish()

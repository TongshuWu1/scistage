// Bugs found in the by-hand trial (design/by-hand-trial.md), done the way a person does them.
// 1. A box text colour is only the default: a word with its own colour keeps it, and undo brings the old box colour back.
// 2. Double-clicking an equation opens its LaTeX box (the Equation tab), whatever tab was open.
// 3. Double-clicking into text puts the caret where you clicked, not at the end.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp } from './helpers.mjs'

const t = checker('byhandbugs')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-byhand-'))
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
const added = (type) => read().slides[0].components.filter((c) => c.type === type).at(-1)
const pickTab = (name) => win.locator('.props [role=tablist]').getByRole('tab', { name, exact: true }).click()
const railTab = () => win.locator('.props [role=tabpanel]').getAttribute('aria-label')
const runs = (c) => c.props.content.flatMap((p) => p.runs)

// ---------- 1. box colour and a word's own colour
const before = read().slides[0].components.filter((c) => c.type === 'text').length
await s.menu('addText'); await wait(300)
await win.keyboard.type('was 0.17 m')
for (let i = 0; i < 6; i++) await win.keyboard.press('Shift+ArrowLeft')
await win.locator('.format-bar [aria-label="Text color"]').click()
await win.locator('.color-popover [aria-label="Accent 1"]').click()
await win.keyboard.press('Escape'); await wait(300)
t.ok('a text box with one coloured word', await until(() => {
  const c = read().slides[0].components.filter((x) => x.type === 'text')
  return c.length === before + 1 && runs(c.at(-1)).some((r) => r.text === '0.17 m' && r.color === 'theme:accent1')
}))
await pickTab('Text'); await wait(200)
await win.locator('.props [aria-label="Text color"]').click()
await win.locator('.color-popover [aria-label="Accent 2"]').click()
await win.locator('.props-header').click(); await wait(200)
t.ok('box colour: the box takes the new colour', await until(() => added('text').props.color === 'theme:accent2'))
const after = added('text')
t.equal('box colour: the coloured word keeps its own colour', runs(after).find((r) => r.text?.includes('0.17'))?.color, 'theme:accent1')
t.ok('box colour: the other words have no colour of their own (they follow the box)', runs(after).filter((r) => !r.text?.includes('0.17')).every((r) => r.color === undefined))
await win.keyboard.press('Control+z')
t.ok('undo: the box colour is back to what it was', await until(() => added('text').props.color !== 'theme:accent2'))
t.equal('undo: the word still has its colour', runs(added('text')).find((r) => r.text?.includes('0.17'))?.color, 'theme:accent1')

// ---------- 2. double-click on an equation
await win.keyboard.press('Escape')
await s.menu('addEquation'); await wait(300)
await pickTab('Object'); await wait(200)
t.equal('equation: the Object tab is open before the double-click', await railTab(), 'Object')
const eq = win.locator('main.canvas .stage .comp.type-latex').last()
await eq.dblclick(); await wait(300)
t.equal('equation: a double-click opens the Equation tab', await railTab(), 'Equation')
t.ok('equation: the LaTeX box has the keyboard', await win.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'LaTeX'))
await win.keyboard.type('a^2 + b^2 = c^2')
t.ok('equation: what you type becomes the equation', await until(() => added('latex')?.props.latex === 'a^2 + b^2 = c^2'))

// ---------- 3. double-click puts the caret at the click
await win.keyboard.press('Escape'); await win.keyboard.press('Escape'); await wait(200)
await s.menu('addText'); await wait(300)
await win.keyboard.type('alpha one'); await win.keyboard.press('Enter')
await win.keyboard.type('beta two'); await win.keyboard.press('Enter')
await win.keyboard.type('gamma three')
await win.keyboard.press('Escape'); await wait(300)
t.ok('caret: a text box with three lines', await until(() => added('text').props.content.length === 3))
await win.keyboard.press('Escape'); await wait(200)
// The point between "be" and "ta" on the second line, found in the drawn box.
const between = await win.evaluate(() => {
  const comp = [...document.querySelectorAll('main.canvas .stage .comp.type-text')].find((c) => c.textContent.includes('beta two'))
  const walker = document.createTreeWalker(comp, NodeFilter.SHOW_TEXT)
  let n
  while ((n = walker.nextNode())) if (n.textContent.includes('beta')) break
  const i = n.textContent.indexOf('beta') + 2
  const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i)
  const b = r.getBoundingClientRect()
  return { x: b.x, y: b.y + b.height / 2 }
})
await win.mouse.dblclick(between.x, between.y); await wait(300)
await win.keyboard.type('X')
await win.keyboard.press('Escape'); await wait(300)
t.ok('caret: what you type goes where you double-clicked', await until(() => added('text').props.content.map((p) => p.runs.map((r) => r.text).join('')).join('|') === 'alpha one|beXta two|gamma three'), JSON.stringify(added('text').props.content.map((p) => p.runs.map((r) => r.text).join(''))))
// Opening a selected box with Enter (no double-click) still starts at the end.
await win.keyboard.press('Enter'); await wait(200); await win.keyboard.type('Z'); await win.keyboard.press('Escape'); await wait(300)
t.ok('caret: Enter on a selected box still starts at the end', await until(() => /gamma threeZ$/.test(added('text').props.content.map((p) => p.runs.map((r) => r.text).join('')).join('|'))), JSON.stringify(added('text').props.content.map((p) => p.runs.map((r) => r.text).join(''))))

t.equal('no errors in the console', s.errors, [])
await s.close()
t.finish()

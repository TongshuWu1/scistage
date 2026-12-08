// W10 editing basics (design/fixes-area-1.md): a Text-tool box follows its text (W10.1), a new box left empty goes
// away with no undo step (W10.2), a shape placed by a click moves off one already there (W10.3), an equation mistake
// is explained (W10.4), and number fields stop at an upper limit (W10.5).
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, FORMAT, launchApp } from './helpers.mjs'

const t = checker('editbasics')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const userData = mkdtempSync(join(tmpdir(), 'scistage-editbasics-'))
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
const menu = async (a) => { await s.menu(a); await wait(200) }
const stage = win.locator('main.canvas .stage').first()
const at = async (x, y) => { const b = await stage.boundingBox(); return [b.x + (x / 1920) * b.width, b.y + (y / 1080) * b.height] }
const scale = async () => (await stage.boundingBox()).width / 1920
const comps = () => read().slides[0].components
const undoTip = () => win.locator('.toolbar button[aria-label^="Undo"]').getAttribute('aria-label')
/** The height of an object as drawn, in slide pixels. */
const drawnH = async (id) => (await win.locator(`main.canvas .comp[data-id="${id}"]`).boundingBox()).height / (await scale())
const editing = () => win.locator('main.canvas [contenteditable=true]').count()

// ---------- W10.2: a new text box left empty goes away, with no undo step
const n0 = comps().length
const tip0 = await undoTip()
await menu('addText')
t.equal('Text tool: a box opens for typing', await editing(), 1)
await win.keyboard.press('Escape'); await wait(400)
t.ok('…left empty, it is gone: the file has the objects it had', (await until(() => comps().length === n0)) && (await win.locator('main.canvas .comp').count()) === n0)
t.equal('…and the undo list is as it was', await undoTip(), tip0)

// ---------- W10.1: the box follows its text while typing, and shrinks again
await menu('addText')
const id = await win.locator('main.canvas .comp.type-text').last().getAttribute('data-id')
const h0 = await drawnH(id)
await win.keyboard.type('one'); for (const w of ['two words on a line', 'three', 'four', 'five']) { await win.keyboard.press('Enter'); await win.keyboard.type(w) }
await wait(200)
const h5 = await drawnH(id)
t.ok(`typing 5 lines grows the box while typing (${Math.round(h0)} -> ${Math.round(h5)} px)`, h5 > h0 * 3)
for (let i = 0; i < 3; i++) { await win.keyboard.press('Shift+Home'); await win.keyboard.press('Backspace'); await win.keyboard.press('Backspace') }
await wait(200)
const h2 = await drawnH(id)
t.ok(`deleting 3 lines shrinks it again (${Math.round(h5)} -> ${Math.round(h2)} px)`, h2 < h5 * 0.6 && h2 > h0)
await win.keyboard.press('Escape')
t.ok('the file gets the box, set to follow its text, with the height it had while typing', await until(() => { const c = comps().find((x) => x.id === id); return c?.props.autofit === 'grow' && Math.abs(c.layout.h - h2) < 3 }))
t.match('making the box and its words are one step, "Add text"', await undoTip(), /Undo: Add text/)
await win.keyboard.press('Control+z')
t.ok('…so one undo takes the box away', await until(() => comps().length === n0))
await win.keyboard.press('Control+y')
t.ok('…and redo brings it back with its words', await until(() => comps().some((c) => c.id === id && JSON.stringify(c.props.content).includes('two'))))
await wait(300)

// ---------- W10.1: a side handle keeps "grow" and fits the height to the new width; a bottom handle sets "Do nothing"
const box = () => comps().find((c) => c.id === id)
await win.mouse.click(...(await at(box().layout.x + 20, box().layout.y + 10))); await wait(200)
const handle = (h) => win.locator(`main.canvas .overlay .handle.h-${h}`).first()
const dragBy = async (h, dx, dy) => {
  const b = await handle(h).boundingBox()
  const k = await scale()
  await win.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await win.mouse.down()
  await win.mouse.move(b.x + b.width / 2 + (dx * k) / 2, b.y + b.height / 2 + (dy * k) / 2, { steps: 4 })
  await win.mouse.move(b.x + b.width / 2 + dx * k, b.y + b.height / 2 + dy * k, { steps: 4 }); await win.mouse.up(); await wait(400)
}
const before = box()
const wordW = 200 - before.layout.w
await dragBy('e', wordW, 0)
t.ok('a side handle makes the box narrow: it stays "grow" and gets taller to fit its words', await until(() => box().props.autofit === 'grow' && box().layout.w < before.layout.w && box().layout.h > before.layout.h + 10))
const narrowH = box().layout.h
t.ok('…with the height the text takes', Math.abs((await drawnH(id)) - narrowH) < 3)
await dragBy('s', 0, 200)
t.ok('a bottom handle sets a height of its own: the box no longer follows ("Do nothing")', await until(() => box().props.autofit === 'none' && box().layout.h > narrowH + 150))
await win.keyboard.press('Control+z')
t.ok('…one undo gives back both the height and "grow"', await until(() => box().props.autofit === 'grow' && box().layout.h === narrowH))

// ---------- W10.3: a shape placed by a click moves off one already there
await win.keyboard.press('Escape'); await win.keyboard.press('Escape')
const shapes = () => comps().filter((c) => c.type === 'shape')
const s0 = shapes().length
for (let i = 0; i < 2; i++) {
  await menu('addRect')
  const p = await at(960, 760)
  await win.mouse.click(...p); await wait(300)
  await win.keyboard.press('Escape'); await win.keyboard.press('Escape'); await wait(100)
}
t.ok('two shapes placed by a click on the same spot', await until(() => shapes().length === s0 + 2))
const [a, b] = shapes().slice(-2)
t.equal('…the second sits 40 px right and down, not on top of the first', [b.layout.x - a.layout.x, b.layout.y - a.layout.y], [40, 40])
const p0 = shapes().length
await menu('addRect')
const [dx1, dy1] = await at(960 - 160, 760 - 100); const [dx2, dy2] = await at(960 + 160, 760 + 100)
await win.mouse.move(dx1, dy1); await win.mouse.down(); await win.mouse.move(dx2, dy2, { steps: 6 }); await win.mouse.up(); await wait(300)
t.ok('a shape drawn by a drag goes exactly where it was drawn', await until(() => shapes().length === p0 + 1 && Math.abs(shapes().at(-1).layout.x - a.layout.x) <= 2))

// ---------- W10.4: an equation mistake is explained
await win.keyboard.press('Escape'); await win.keyboard.press('Escape')
await menu('addEquation')
const latex = win.locator('.props textarea, .props .code-field [contenteditable=true]').first()
await latex.click(); await win.keyboard.press('Control+a'); await win.keyboard.type('\\frac{a}{'); await wait(400)
t.match('a broken equation: the panel says what is wrong, in plain words', await win.locator('.props .prop-latex-error').innerText(), /expected '}'/)
await win.keyboard.type('b}'); await wait(400)
t.equal('…and the message goes once it is fixed', await win.locator('.props .prop-latex-error').count(), 0)

// ---------- W10.5: number fields stop at the upper limit
await win.mouse.click(...(await at(a.layout.x + 20, a.layout.y + 20))); await wait(200)
await win.locator('.props [role=tablist]').getByRole('tab', { name: 'Object', exact: true }).click(); await wait(200)
const wField = win.locator('.props [aria-label="Size W"]').first()
await wField.click(); await win.keyboard.press('Control+a'); await win.keyboard.type('999999'); await win.keyboard.press('Enter'); await wait(400)
t.ok('a width of 999999 is cut to 5 times the slide\'s longer side (9600)', await until(() => comps().some((c) => c.type === 'shape' && c.layout.w === 9600)), JSON.stringify(comps().filter((c) => c.type === 'shape').map((c) => c.layout.w)))

// ---------- W10.6: pasted web markup is cleaned before it is parsed: no handler is even offered to the page's policy
const logged = []
win.on('console', (m) => logged.push(m.text()))
await win.keyboard.press('Escape'); await win.keyboard.press('Escape')
await menu('addText')
const hostile = (slice) => `<p${slice ? ' data-pm-slice="1 1 []"' : ''}>para <b onclick="window.__pwn=5" style="font-size:90px">bold</b> <img src="https://example.com/x.png" onerror="window.__pwn=1"> <script>window.__pwn=2</script><a href="javascript:window.__pwn=3">link</a></p>`
for (const slice of [false, true]) {
  await s.app.evaluate(async ({ clipboard, ClipboardItem }, html) => clipboard.write([new ClipboardItem({ 'text/plain': 'para bold link', 'text/html': html })]), hostile(slice))
  await win.keyboard.press('Control+v'); await wait(500)
}
await win.keyboard.press('Escape'); await wait(400)
t.equal('pasting markup with handlers (with and without data-pm-slice): nothing ran, nothing was even refused', [logged.filter((m) => /inline event handler/i.test(m)).length, await win.evaluate(() => window.__pwn ?? null)], [0, null])
t.ok('…and the words are kept, bold included', await until(() => { const c = comps().filter((x) => x.type === 'text').at(-1); const j = JSON.stringify(c?.props.content ?? []); return j.includes('para') && j.includes('"bold":true') && !/onclick|onerror|javascript/.test(j) }))

t.equal('no errors in the console', s.errors, [])
await s.close()

// ---------- Audit on PR 97: G1 (a growing box's height is never an animation) and G2 (old out-of-limit decks stay editable)
{
  const lib2 = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
  const p = (text) => ({ type: 'p', runs: [{ text }] })
  const deck = {
    schemaVersion: FORMAT,
    title: 'Old',
    slides: [
      {
        id: 'one',
        components: [
          { id: 'note', type: 'text', layout: { x: 200, y: 200, w: 900, h: 54 }, props: { autofit: 'grow', content: [p('Base text')] } },
          { id: 'dot', type: 'shape', layout: { x: 1400, y: 200, w: 200, h: 200 }, props: {} }
        ],
        beats: [{ id: 'click-1', items: [{ id: 'dot-in', target: 'dot', clip: 'appear' }] }]
      },
      {
        id: 'two',
        components: [
          { id: 'near', type: 'shape', layout: { x: 300, y: 300, w: 200, h: 200 }, props: {} },
          { id: 'faraway', type: 'shape', layout: { x: 30000, y: 300, w: 200, h: 200 }, props: {} }
        ]
      }
    ]
  }
  const dir = join(lib2, 'Old')
  mkdirSync(dir, { recursive: true })
  const f2 = join(dir, 'Old.scistage')
  writeFileSync(f2, JSON.stringify(deck))
  const o = await launchApp({}, { library: lib2, home: true, args: [f2] })
  const w = o.win
  await w.waitForSelector('.thumb')
  const r2 = () => JSON.parse(readFileSync(f2, 'utf8'))
  const st = w.locator('main.canvas .stage').first()
  const k = async () => (await st.boundingBox()).width / 1920
  const pt = async (x, y) => { const b = await st.boundingBox(); return [b.x + (x / 1920) * b.width, b.y + (y / 1080) * b.height] }
  const note = () => r2().slides[0].components.find((c) => c.id === 'note')
  const drawn = async () => (await w.locator('main.canvas .comp[data-id="note"]').boundingBox()).height / (await k())

  // G1: the audit's steps. Click 1 selected, double-click the box, add three lines, Esc.
  await w.locator('.step-chip[data-click="1"]').click(); await w.waitForTimeout(300)
  await w.mouse.dblclick(...(await pt(400, 225))); await w.waitForTimeout(300)
  await w.keyboard.press('Control+End')
  for (const line of ['two', 'three', 'four']) { await w.keyboard.press('Enter'); await w.keyboard.type(line) }
  await w.keyboard.press('Escape'); await w.waitForTimeout(300)
  t.ok('G1: typing lines into a growing box with click 1 selected: the box itself gets taller (all clicks)', await until(() => note().layout.h > 150 && JSON.stringify(note().props.content).includes('four')), JSON.stringify(note()?.layout))
  t.equal('G1: …and click 1 holds no item for it', r2().slides[0].beats[0].items.filter((i) => i.target === 'note').length, 0)
  const fileH = note().layout.h
  const onClick1 = await drawn()
  await w.locator('.step-chip[data-click="0"]').click(); await w.waitForTimeout(300)
  const atStart = await drawn()
  t.ok(`G1: …tall enough at Start and on click 1 (${Math.round(atStart)}, ${Math.round(onClick1)} px; file ${fileH})`, Math.abs(atStart - fileH) < 3 && Math.abs(onClick1 - fileH) < 3)
  await w.keyboard.press('Escape'); await w.keyboard.press('Escape'); await w.waitForTimeout(200)
  await w.mouse.click(...(await pt(400, 200 + fileH - 25))); await w.waitForTimeout(300)
  t.equal('G1: …and a click on its third line selects it', await w.locator('main.canvas .overlay .handle.h-se').count(), 1)

  // G2: slide two holds an object at x 30000 (past the limit of 11520). Everyday actions by hand still work.
  await w.keyboard.press('Escape'); await w.keyboard.press('Escape')
  await w.locator('.thumb').nth(1).click(); await w.waitForTimeout(300)
  const two = () => r2().slides[1]?.components ?? []
  const x = (id) => two().find((c) => c.id === id)?.layout.x
  const status = () => w.locator('footer.status').innerText()
  await w.mouse.click(...(await pt(400, 400))); await w.waitForTimeout(200)
  await w.keyboard.press('Control+a'); await w.keyboard.press('ArrowRight'); await w.waitForTimeout(300)
  t.ok('G2: select all + arrow moves both, the far one too', await until(() => x('near') > 300 && x('near') - 300 === x('faraway') - 30000), JSON.stringify([x('near'), x('faraway'), await status()]))
  await w.keyboard.press('Control+d'); await w.waitForTimeout(300)
  t.ok('G2: Ctrl+D copies both', await until(() => two().length === 4), await status())
  await w.keyboard.press('Control+z'); await w.waitForTimeout(200)
  t.ok('G2: undo takes the copies away', await until(() => two().length === 2))
  await w.keyboard.press('Control+a'); await w.keyboard.press('Control+g'); await w.waitForTimeout(300)
  t.ok('G2: Ctrl+G groups them', await until(() => two().length === 1 && two()[0].type === 'group'), await status())
  await o.menu('ungroup'); await w.waitForTimeout(300)
  t.ok('G2: …and ungrouping gives both back', await until(() => two().length === 2))
  await o.menu('duplicateSlide'); await w.waitForTimeout(300)
  t.ok('G2: Duplicate slide works', await until(() => r2().slides.length === 3), await status())
  t.ok('G2: no refusal on the way', !/would be|objects\.|slides\./.test(await status()), await status())
  t.equal('no errors in the console (old deck)', o.errors, [])
  await o.close()
}
t.finish()

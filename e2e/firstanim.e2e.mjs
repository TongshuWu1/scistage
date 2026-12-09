// W18.5-W18.7 "first animation" (design/fixes-area-1.md): "+ Add click" with objects that are there from the start
// selected makes them appear on the new click; the Appears list names the choice that makes a new click; the text
// box's "Appear: All at once / One by one" is also in the Animation tab; a click with one plain Appear shows no
// time and no "Space starts" button.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, FORMAT, launchApp } from './helpers.mjs'

const until = async (fn, ms = 4000) => {
  const end = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch { /* not yet */ }
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 50))
  }
}
const t = checker('first animation')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const p = (text) => ({ type: 'p', runs: [{ text }] })
const deck = {
  schemaVersion: FORMAT,
  title: 'First',
  slides: [
    {
      id: 's',
      components: [
        { id: 'bullets', name: 'Bullets', type: 'text', layout: { x: 200, y: 200, w: 900, h: 300 }, props: { content: [p('One'), p('Two')] } },
        { id: 'logo', name: 'Logo', type: 'shape', locked: true, layout: { x: 1300, y: 200, w: 300, h: 300 }, props: { fill: '#336699' } },
        { id: 'box', name: 'Box', type: 'shape', layout: { x: 1300, y: 600, w: 300, h: 300 }, props: { fill: '#996633' } }
      ],
      beats: []
    },
    {
      id: 's2',
      components: [
        { id: 'head', name: 'Heading', type: 'text', layout: { x: 120, y: 60, w: 1400, h: 120 }, props: { content: [p('Three points')] } },
        { id: 'list', name: 'List', type: 'text', layout: { x: 200, y: 300, w: 900, h: 400 }, props: { reveal: 'paragraphs', content: [p('One'), p('Two'), p('Three')] } }
      ],
      beats: [{ id: 'k1', items: [{ id: 'list-in', target: 'list', clip: 'appear', at: 0 }] }]
    },
    {
      id: 's3',
      components: [
        { id: 'g', name: 'Group', type: 'group', layout: { x: 200, y: 200, w: 1000, h: 500 }, children: [
          { id: 'gl', name: 'Grouped list', type: 'text', layout: { x: 0, y: 0, w: 1000, h: 300 }, props: { content: [p('One'), p('Two')] } },
          { id: 'gs', name: 'Grouped box', type: 'shape', layout: { x: 0, y: 350, w: 300, h: 150 }, props: { fill: '#336699' } }
        ] }
      ],
      beats: []
    }
  ]
}
const dir = join(library, 'First')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'First.scistage')
writeFileSync(file, JSON.stringify(deck))
const slide = (i = 0) => JSON.parse(readFileSync(file, 'utf8')).slides[i]
const saved = (fn) => until(async () => fn(slide()))

const s = await launchApp({}, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')
const st = await win.locator('main.canvas .stage').first().boundingBox()
const k = st.width / 1920
const at = (x, y, mods) => win.mouse.click(st.x + x * k, st.y + y * k, mods ? { modifiers: mods } : undefined)
const add = () => win.getByRole('button', { name: 'Add click', exact: true }).click()

// Nothing selected: an empty click, as before; then undo.
await at(100, 1000)
await add()
t.ok('nothing selected: Add click makes an empty click', await saved((sl) => sl.beats.length === 1 && sl.beats[0].items.length === 0))
await win.keyboard.press('Control+z')
t.ok('undo takes it away', await saved((sl) => sl.beats.length === 0))

// The text box selected: it appears on the new click, which is picked; one undo step.
await at(400, 300)
await add()
t.ok('Bullets selected: Add click makes it appear on click 1', await saved((sl) => sl.beats.length === 1 && sl.beats[0].items.length === 1 && sl.beats[0].items[0].target === 'bullets' && sl.beats[0].items[0].clip === 'appear'))
t.equal('click 1 is picked', await win.locator('.step-chip.selected').getAttribute('data-click'), '1')
t.match('the status line says so', await s.status(), /Bullets appears on click 1\./)

// The Animation tab, click 1 shown.
await win.getByRole('tab', { name: 'Animation', exact: true }).click()
const appears = win.getByRole('combobox', { name: 'Appears' })
const options = await appears.locator('option').allInnerTexts()
t.ok('Appears names the new click: "On a new click (2)"', options.includes('On click 1') && options.includes('On a new click (2)'), JSON.stringify(options))
t.ok('Bullets is still selected: its Appear control is in the Animation tab', await win.getByRole('radiogroup', { name: 'Paragraphs appear' }).isVisible())
t.equal('a single plain Appear row shows no time', await win.locator('.ord-time').count(), 0)
t.equal('no "Space starts" button under two animations', await win.getByRole('button', { name: 'Space starts 0.1 s apart' }).count(), 0)
await win.getByRole('radio', { name: 'One by one' }).click()
t.ok('One by one from the Animation tab sets the box', await saved((sl) => sl.components[0].props.reveal === 'paragraphs'))

await win.keyboard.press('Control+z')
await win.keyboard.press('Control+z')
t.ok('two undos: the Appear setting, then the whole Add click', await saved((sl) => sl.beats.length === 0 && sl.components[0].props.reveal !== 'paragraphs'))

// The locked logo and the box together: the box appears, the logo stays and is named.
await win.locator('.step-chip[data-click="0"]').click().catch(() => undefined)
await at(1450, 750)
await win.getByRole('tab', { name: 'Objects' }).click()
await win.locator('.object-row', { hasText: 'Box' }).click()
await win.locator('.object-row', { hasText: 'Logo' }).click({ modifiers: ['Control'] })
await add()
t.ok('Box appears on the new click, the locked Logo does not', await saved((sl) => sl.beats.length === 1 && sl.beats[0].items.map((i) => i.target).join() === 'box'))
t.match('the status line names what stayed', await s.status(), /Box appears on click 1\. 1 locked object stays from the start\./)

// An object that already comes in on a click: an empty click, as before.
await win.locator('.object-row', { hasText: 'Box' }).click()
await add()
t.ok('Box already comes in on click 1: Add click makes an empty click 2', await saved((sl) => sl.beats.length === 2 && sl.beats[1].items.length === 0))

// R1: a list whose three bullets come one by one takes clicks 1 to 3; the new click is 4, then 5.
await win.getByRole('tab', { name: 'Slides' }).click()
await win.locator('.thumb').nth(1).click()
await at(100, 1000)
t.equal('the strip shows the 3 clicks of the list', await win.locator('.step-chip[data-click]').count(), 4)
await add()
t.ok('nothing selected: Add click makes click 4, after the bullets', await until(async () => (await win.locator('.step-chip.selected').getAttribute('data-click')) === '4'))
await win.locator('.step-chip[data-click="0"]').click()
await at(400, 120)
await win.getByRole('tab', { name: 'Animation', exact: true }).click()
const opts2 = await win.getByRole('combobox', { name: 'Appears' }).locator('option').allInnerTexts()
t.ok('Appears offers "On a new click (5)"', opts2.includes('On click 4') && opts2.includes('On a new click (5)'), JSON.stringify(opts2))
await add()
t.ok('the heading selected: it appears on click 5', await until(async () => { const sl = slide(1); return sl.beats.length === 5 && sl.beats[4].items.map((i) => i.target).join() === 'head' }))
t.match('and the status line says click 5', await s.status(), /Heading appears on click 5\./)

// X1: the list back to All at once: the empty clicks 2 and 3 its bullets used go in one step; the click added by
// hand (4) stays; the heading moves up to click 3.
await win.getByRole('tab', { name: 'Objects' }).click()
await win.locator('.object-row', { hasText: 'List' }).click()
await win.getByRole('tab', { name: 'Animation', exact: true }).click()
await win.getByRole('radio', { name: 'All at once' }).click()
await win.getByRole('tab', { name: 'Slides' }).click()
t.ok('All at once: the empty clicks of the list go, the heading is on click 3', await until(() => { const sl = slide(1); return sl.beats.length === 3 && sl.beats[2].items.map((i) => i.target).join() === 'head' && sl.beats[1].items.length === 0 }))
t.match('the status line says so', await s.status(), /Removed 2 empty clicks the list used\./)
await win.keyboard.press('Control+z')
t.ok('one undo brings the list and its clicks back', await until(() => { const sl = slide(1); return sl.beats.length === 5 && sl.components.find((c) => c.id === 'list').props.reveal === 'paragraphs' }))

// R2: inside a group a text box with two paragraphs is told how to show them one by one.
await win.getByRole('tab', { name: 'Slides' }).click()
await win.locator('.thumb').nth(2).click()
await at(400, 300)
await win.mouse.dblclick(st.x + 400 * k, st.y + 300 * k)
await win.getByRole('tab', { name: 'Animation', exact: true }).click()
t.match('inside a group: the hint says to ungroup for one by one', await win.locator('.prop-hint', { hasText: 'A group is animated as one' }).innerText(), /To show its paragraphs one by one, ungroup it first\./)

t.equal('no errors', s.errors, [])
await s.close()
t.finish()

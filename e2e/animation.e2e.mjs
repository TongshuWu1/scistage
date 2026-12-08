// Click animations, part 2 (spec A1b): the Animation tab. "This object" (appears, effect, leaves,
// emphasis on the selected click), the build order of a click (select, details, starts, curve, reorder,
// stagger, remove), the "One by one" switch, and in the show: a paragraph that comes in with its box's
// effect and a line whose ends move. Checked in the file that autosave writes and in the running page.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp } from './helpers.mjs'

const t = checker('animation')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const shape = (id, name, x, y, w, h, text) => ({ id, name, type: 'shape', layout: { x, y, w, h }, props: { shape: 'roundRect', content: [{ type: 'p', runs: [{ text }] }] } })
const line = (id, name, x1, y1, x2, y2) => ({ id, name, type: 'line', props: { points: [[x1, y1], [x2, y2]], endCap: 'arrow', stroke: { color: '#5aa7ff', width: 6 } } })
const deck = {
  schemaVersion: 6,
  title: 'Loop',
  slides: [
    {
      id: 'loop',
      components: [
        shape('agent', 'Agent', 300, 400, 400, 200, 'Agent'),
        shape('env', 'Environment', 1220, 400, 400, 200, 'Environment'),
        line('action', 'Action', 700, 460, 1220, 460),
        line('reward', 'Reward', 1220, 540, 700, 540),
        { id: 'label', name: 'Reward label', type: 'text', layout: { x: 810, y: 620, w: 300, h: 70 }, props: { content: [{ type: 'p', runs: [{ text: 'reward' }] }], align: 'center' } }
      ],
      beats: [
        { id: 'click-1', items: [{ id: 'i1', target: 'env', clip: 'fly-in', params: { direction: 'right', distance: 300 } }] },
        { id: 'click-2', items: [{ id: 'i3', target: 'action', clip: 'draw' }, { id: 'i4', target: 'reward', clip: 'draw', at: 500 }, { id: 'i5', target: 'label', clip: 'fade-in', at: 800 }, { id: 'i6', target: 'env', clip: 'pulse', at: 1000, params: { count: 2 } }] }
      ]
    },
    {
      id: 'points',
      components: [
        { id: 'list', name: 'Points', type: 'text', layout: { x: 200, y: 200, w: 1400, h: 500 }, props: { content: ['one', 'two', 'three', 'four'].map((text) => ({ type: 'p', list: 'bullet', runs: [{ text }] })) } },
        line('pointer', 'Pointer', 300, 800, 700, 800)
      ],
      beats: []
    }
  ]
}
const dir = join(library, 'Loop')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Loop.scistage')
writeFileSync(file, JSON.stringify(deck))

const s = await launchApp({}, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')
const read = () => JSON.parse(readFileSync(file, 'utf8'))
const beats = (slide = 0) => read().slides[slide].beats
const find = (id, slide = 0) => beats(slide).flatMap((b, i) => b.items.map((x) => ({ ...x, click: i + 1 }))).find((x) => x.id === id)
const of = (target, kinds, slide = 0) => beats(slide).flatMap((b, i) => b.items.map((x) => ({ ...x, click: i + 1 }))).find((x) => x.target === target && kinds.includes(x.clip))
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
const tab = (name) => win.getByRole('tab', { name, exact: true }).click()
const field = (label) => win.getByLabel(label, { exact: true })
const chip = (n) => win.locator(`.step-chip[data-click="${n}"]`)
const rows = () => win.locator('.ord').evaluateAll((els) => els.map((e) => [e.dataset.item, e.querySelector('.ord-name').textContent.trim(), e.querySelector('.ord-time').textContent.trim()].join(' | ')))
const type = async (label, text) => { const f = field(label); await f.click(); await f.fill(text); await f.press('Enter'); await wait(120) }

// ============================================================ "This object"
await win.mouse.click(...(await at(500, 500))); await wait(150)
await tab('Animation'); await wait(150)
t.equal('this object: an object that is there from the start has no effect rows', [await field('Appears').inputValue(), await field('Leaves').inputValue(), await field('Appears with').count()], ['0', 'never', 0])
t.equal('this object: with Start selected, it says to pick a click first, and there is no build order', [await win.locator('.prop-panel', { hasText: 'This object' }).locator('.prop-hint').innerText(), await win.locator('.ord-list').count()], ['To animate it on a click, pick the click first.', 0])
await win.getByRole('button', { name: 'Show me' }).click()
t.ok('this object: Show me lights up the click strip', await until(() => win.locator('.step-strip.step-flash').count().then((n) => n === 1)))
await field('Appears').selectOption('1')
t.ok('appears on click 1: saved as an entrance on that click', await until(() => of('agent', ['appear'])?.click === 1))
t.equal('appears on click 1: the effect can now be chosen', await field('Appears with').inputValue(), 'appear')
await field('Appears with').selectOption('fly-in')
t.ok('effect: Fly in is saved on the same click', await until(() => of('agent', ['fly-in'])?.click === 1 && !of('agent', ['appear'])))
t.equal('effect: its knobs show with what the clip has by itself', [await field('Direction').inputValue(), await field('Distance').inputValue(), await field('Duration').inputValue()], ['left', '200', '0.5'])
await field('Direction').selectOption('top')
await type('Distance', '350')
await type('Duration', '0.8')
t.ok('effect: direction, distance and duration are saved on the animation', await until(() => { const i = of('agent', ['fly-in']); return i.params.direction === 'top' && i.params.distance === 350 && i.ms === 800 }))
await field('Appears with').selectOption('fade-in')
t.ok('effect: another effect comes with its own length and without the old knobs', await until(() => { const i = of('agent', ['fade-in']); return !!i && i.params === undefined && i.ms === undefined }))
t.equal('effect: Fade in has no direction', await field('Direction').count(), 0)

t.equal('leaves: offers only clicks after the one it appears on', await field('Leaves').locator('option').evaluateAll((els) => els.map((e) => e.value)), ['never', '2', '3'])
await field('Leaves').selectOption('3')
t.ok('leaves on click 3: a new click, on which it disappears', await until(() => beats().length === 3 && of('agent', ['disappear'])?.click === 3))
t.equal('leaves: the strip has the new click', await win.locator('.step-chip').evaluateAll((els) => els.map((e) => e.textContent.trim()[0])), ['S', '1', '2', '3'])
await field('Leaves with').selectOption('fade-out')
await type('Leaving: Duration', '1.5')
t.ok('leaves with Fade out, 1.5 s', await until(() => { const i = of('agent', ['fade-out']); return i?.click === 3 && i.ms === 1500 }))
await field('Leaves').selectOption('2')
t.ok('leaves on click 2 instead: the same animation moves, and the empty last click goes', await until(() => { const i = of('agent', ['fade-out']); return i?.click === 2 && i.ms === 1500 && beats().length === 2 }))
await win.keyboard.press('Control+z')
t.ok('undo: one step back, it leaves on click 3 again', await until(() => of('agent', ['fade-out'])?.click === 3))
await field('Leaves').selectOption('never')
t.ok('leaves never: the animation is gone and so is the click it made', await until(() => !of('agent', ['fade-out', 'disappear']) && beats().length === 2))

// ============================================================ emphasis on the selected click
await chip(2).click(); await wait(200)
t.equal('click 2 selected: the emphasis row is for that click', [await field('Emphasis on click 2').inputValue(), await win.locator('.prop-row[data-row="On click 2"]').count()], ['none', 1])
await field('Emphasis on click 2').selectOption('flash-color')
t.ok('emphasis: Flash color is added on click 2', await until(() => of('agent', ['flash-color'])?.click === 2))
await field('Emphasis on click 2').selectOption('shake')
t.ok('emphasis: choosing another one changes it, it does not add a second', await until(() => of('agent', ['shake'])?.click === 2 && !of('agent', ['flash-color'])))
await field('Emphasis on click 2').selectOption('none')
t.ok('emphasis: Nothing extra removes it', await until(() => !of('agent', ['shake', 'flash-color'])))

// An object that comes later cannot do anything on an earlier click.
await chip(1).click(); await wait(150)
await win.mouse.click(...(await at(960, 460))); await wait(150)
t.match('an object that is not there yet: no emphasis row, and it says why', await win.locator('.prop-panel', { hasText: 'This object' }).locator('.prop-hint').innerText(), /It is not on the slide on click 1/)

// ============================================================ the build order
await chip(2).click(); await wait(200)
t.equal('build order: one row per animation of click 2, with names and times', await rows(), ['i3 | Action · Draw | 0.5 s', 'i4 | Reward · Draw | 0.5 s, after 0.5 s', 'i5 | Reward label · Fade in | 0.5 s, after 0.8 s', 'i6 | Environment · Pulse x2 | 1 s, after 1 s'])
t.equal('build order: a row time says in words how long it takes and when it starts', await win.locator('.ord[data-item="i4"] .ord-time').getAttribute('title'), 'Takes 0.5 s. Starts 0.5 s after the click.')
t.equal('build order: the selected object is marked', await win.locator('.ord.sel').evaluateAll((els) => els.map((e) => e.dataset.item)), ['i3'])
{
  // A row has two lines (the object, its effect): both lie inside the row, selected or not.
  const fit = await win.locator('.ord').evaluateAll((all) => all.map((r) => { const [row, lines] = [r.getBoundingClientRect(), r.querySelector('.ord-lines').getBoundingClientRect()]; return { sel: r.classList.contains('sel'), fits: lines.top >= row.top && lines.bottom <= row.bottom, row: row.height, lines: lines.height } }))
  t.ok('build order: both lines of every row fit inside the row, the selected one too', fit.length === 4 && fit.some((r) => r.sel) && fit.every((r) => r.fits), JSON.stringify(fit))
}
await win.locator('.ord[data-item="i6"] .ord-name').click(); await wait(150)
t.equal('build order: a click on a row selects its object', [await win.locator('.props-header').innerText().then((x) => x.split('\n')[0]), await win.locator('.ord.sel').evaluateAll((els) => els.map((e) => e.dataset.item))], ['Environment', ['i6']])

// The details of a row.
await win.locator('.ord[data-item="i4"] .ord-more').click(); await wait(150)
t.equal('details: effect, length and how it starts', [await field('Effect of Reward').inputValue(), await field('Duration of Reward').inputValue(), await field('Start of Reward').inputValue()], ['draw', '0.5', 'after'])
await field('Start of Reward').selectOption('with')
t.ok('starts with previous: the same start as the row before', await until(() => find('i4').at === 0))
await field('Start of Reward').selectOption('after')
t.ok('starts after previous: when the row before has ended', await until(() => find('i4').at === 500))
await field('Start of Reward').selectOption('delay')
await type('Delay of Reward', '1.2')
t.ok('starts after a delay: the typed seconds', await until(() => find('i4').at === 1200))
t.equal('build order: the row shows the new start', (await rows())[1], 'i4 | Reward · Draw | 0.5 s, after 1.2 s')
await win.getByRole('radiogroup', { name: 'Curve of Reward' }).getByRole('radio', { name: 'Bounce' }).click()
t.ok('curve: Bounce is saved', await until(() => find('i4').ease === 'bounce'))
t.equal('curve: the picked one is marked and named', [await win.locator('.prop-curve.on').getAttribute('aria-label'), await win.locator('.prop-curve-name').innerText(), await win.locator('.prop-curve').count()], ['Bounce', 'Bounce', 7])
await field('Effect of Reward').selectOption('fade-in')
t.ok('details: another effect of the same kind', await until(() => find('i4').clip === 'fade-in' && find('i4').ease === undefined && find('i4').at === 1200))
await win.locator('.ord[data-item="i4"] .ord-more').click(); await wait(100)

// Reorder: with the keyboard, then by dragging.
await win.locator('.ord[data-item="i5"] .ord-grip').focus()
await win.keyboard.press('ArrowUp')
t.ok('reorder: Arrow up moves a row one place up', await until(() => beats()[1].items.map((i) => i.id).join() === 'i3,i5,i4,i6'))
const grip = await win.locator('.ord[data-item="i3"] .ord-grip').boundingBox()
const last = await win.locator('.ord[data-item="i6"]').boundingBox()
await win.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2); await win.mouse.down()
await win.mouse.move(grip.x + grip.width / 2, last.y + last.height - 4, { steps: 6 }); await win.mouse.up()
t.ok('reorder: dragging the first row below the last one puts it last', await until(() => beats()[1].items.map((i) => i.id).join() === 'i5,i4,i6,i3'))
t.equal('reorder: the undo step is named', await win.locator('.toolbar button[aria-label^="Undo"]').getAttribute('aria-label'), 'Undo: Reorder animations')

// Stagger: every row of the click when fewer than two objects are selected.
await win.getByRole('button', { name: 'Space starts 0.1 s apart' }).click()
t.ok('stagger: each animation starts 0.1 s after the one before, from the first one', await until(() => beats()[1].items.map((i) => i.at).join() === '800,900,1000,1100'))
// With two objects selected: only their rows.
await win.mouse.click(...(await at(500, 500))); await win.keyboard.down('Shift'); await win.mouse.click(...(await at(1400, 500))); await win.keyboard.up('Shift'); await wait(150)
await field('Emphasis on click 2').selectOption('pulse'); await wait(300)
t.ok('two objects selected: the emphasis goes on both in one go', await until(() => beats()[1].items.filter((i) => i.clip === 'pulse').length === 2))
await win.keyboard.press('Control+z')
t.ok('two objects: one undo step takes the added one away again', await until(() => beats()[1].items.filter((i) => i.clip === 'pulse').length === 1 && beats()[1].items.length === 4))

// Remove.
await win.locator('.ord[data-item="i6"] .ord-more').click(); await wait(100)
await win.getByRole('button', { name: 'Remove this animation' }).click()
t.ok('remove: the animation is gone from the click', await until(() => !find('i6') && beats()[1].items.length === 3))

// With nothing selected the tab still shows the build order.
await win.mouse.click(...(await at(960, 950))); await wait(200)
t.equal('nothing selected: the Animation tab stays, with the build order of the click', [await win.getByRole('tab', { name: 'Animation', exact: true }).getAttribute('aria-selected'), (await rows()).length, await win.locator('.prop-panel', { hasText: 'This object' }).count()], ['true', 3, 0])
await chip(0).click(); await wait(200)
t.equal('Start selected and nothing selected: no build order, the dock is about the slide', await win.locator('.ord-list').count(), 0)

// ============================================================ one by one
await win.locator('.thumb').nth(1).click(); await wait(200)
await win.mouse.click(...(await at(900, 300))); await wait(150)
await tab('Text'); await wait(150)
await win.locator('.prop-row[data-row="Appear"]').getByRole('radio', { name: 'One by one' }).click()
t.ok('one by one: saved, and a box that was there from Start now comes on click 1', await until(() => read().slides[1].components[0].props.reveal === 'paragraphs' && of('list', ['appear'], 1)?.click === 1))
t.equal('one by one: four paragraphs, four clicks', await win.locator('.step-chip').evaluateAll((els) => els.map((e) => e.textContent.trim()[0])), ['S', '1', '2', '3', '4'])
t.match('one by one: the panel says how it plays', await win.locator('.prop-panel', { hasText: 'Paragraph' }).locator('.prop-hint').last().innerText(), /first paragraph comes on click 1/)
await win.keyboard.press('Control+z')
t.ok('one by one: one undo step takes back the switch and the click', await until(() => read().slides[1].components[0].props.reveal === 'all' && beats(1).length === 0))
await win.keyboard.press('Control+y')
await until(() => of('list', ['appear'], 1)?.click === 1)
await tab('Animation'); await wait(150)
await field('Appears with').selectOption('fade-in')
await until(() => of('list', ['fade-in'], 1)?.click === 1)

// A line that turns on click 2 (set through the Change the editor records: drag its end).
await chip(2).click(); await wait(200)
await win.mouse.click(...(await at(500, 800))); await wait(200)
const endHandle = await at(700, 800)
await win.mouse.move(...endHandle); await win.mouse.down(); await win.mouse.move(...(await at(700, 900)), { steps: 4 }); await win.mouse.move(...(await at(700, 1000)), { steps: 4 }); await win.mouse.up()
t.ok('a line end dragged on click 2: recorded as a change of its ends on that click', await until(() => { const i = of('pointer', ['change'], 1); return i?.click === 2 && Math.abs(i.set['props.points'][1][1] - 1000) <= 6 && read().slides[1].components[1].props.points[1][1] === 800 }), JSON.stringify(of('pointer', ['change'], 1) ?? null))

// ============================================================ in the show
await chip(0).click(); await wait(100)
await s.menu('presentCurrent'); await win.waitForSelector('.presenter .stage')
const stepOf = () => win.locator('.presenter').evaluate((p) => Number(p.dataset.step))
await win.keyboard.press('ArrowRight'); await until(async () => (await stepOf()) === 1)
await win.evaluate(() => document.getAnimations().forEach((a) => a.finish()))
await win.keyboard.press('ArrowRight'); await until(async () => (await stepOf()) === 2)
// Freeze everything half way through click 2.
const mid = await win.evaluate(async () => {
  const all = document.getAnimations()
  for (const a of all) { a.pause(); a.currentTime = Number(a.effect.getTiming().delay) + Number(a.effect.getTiming().duration) / 2 }
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  const para = all.find((a) => a.effect.target.tagName === 'P')
  const lineAnim = all.find((a) => a.effect.target.matches?.('svg.line'))
  const shaft = document.querySelector('.presenter .comp[data-id="pointer"] svg.line line:not(.line-hit)')
  return {
    paragraph: para ? [para.effect.target.textContent, Number(getComputedStyle(para.effect.target).opacity)] : null,
    paragraphs: document.querySelectorAll('.presenter .comp[data-id="list"] .rt > p').length,
    line: lineAnim ? [Number(shaft.getAttribute('y1')), Number(shaft.getAttribute('y2'))] : null,
    box: document.querySelector('.presenter .comp[data-id="pointer"]').style.top
  }
})
t.equal('show, click 2: the second paragraph is there and fades in the way its box did', [mid.paragraphs, mid.paragraph?.[0], mid.paragraph && mid.paragraph[1] > 0.1 && mid.paragraph[1] < 0.9], [2, 'two', true], JSON.stringify(mid))
t.ok('show, click 2: half way, the line end is between where it was and where it goes', !!mid.line && Math.abs(mid.line[0]) < 1 && mid.line[1] > 40 && mid.line[1] < 160, JSON.stringify(mid))
await win.evaluate(() => document.getAnimations().forEach((a) => a.finish())); await wait(150)
const done = await win.evaluate(() => { const l = document.querySelector('.presenter .comp[data-id="pointer"] svg.line line:not(.line-hit)'); return [Number(l.getAttribute('y1')), Number(l.getAttribute('y2')), document.getAnimations().length] })
t.ok('show, click 2: when it ends the line is drawn at its new ends and nothing runs', Math.abs(done[0]) < 1 && done[1] > 150 && done[2] === 0, JSON.stringify(done))
await win.keyboard.press('Escape'); await win.waitForSelector('.presenter', { state: 'detached' })

t.equal('no errors', s.errors, [])
await s.close()
t.finish()

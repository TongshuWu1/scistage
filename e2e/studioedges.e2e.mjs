// A4b polish, behind the Studio switch: the drop card opens beside its object on the side with room, never over it
// (objects near each edge of the slide); a click on another object while it is open shows that object selected
// (audit Q3); an object inside a group cannot fill a slot by itself; Unlink keeps the animations as plain ones;
// Delete names the module use that goes with an object (audit Q2). Screenshots at 1600 x 900. At 1280 x 720 a card
// that grows stays inside the window and off its object, and the card moves by its title row (audit Q5).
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
const t = checker('studio edges')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const p = (text) => [{ type: 'p', runs: [{ text }] }]
const box = (id, name, x, y, w, h) => ({ id, name, type: 'shape', layout: { x, y, w, h }, props: { shape: 'roundRect', fill: '#fbf7ef', content: p(name), color: '#222222' } })
const deck = {
  schemaVersion: FORMAT,
  title: 'Edges',
  slides: [{
    id: 's',
    components: [
      box('top', 'Top', 760, 30, 400, 120),
      box('left', 'Left', 30, 380, 260, 320),
      box('right', 'Right', 1630, 380, 260, 320),
      box('bottom', 'Bottom', 400, 930, 1120, 120),
      box('mid', 'Middle', 760, 420, 400, 240),
      { id: 'grp', name: 'Card group', type: 'group', layout: { x: 340, y: 300, w: 360, h: 300 }, children: [
        box('inner', 'Inner answer', 0, 0, 360, 140),
        box('inner2', 'Inner card', 0, 160, 360, 140)
      ] }
    ],
    beats: [{ id: 'b1', items: [{ id: 'm-in', target: 'mid', clip: 'fade-in', at: 0 }] }]
  }]
}
const dir = join(library, 'Edges')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Edges.scistage')
writeFileSync(file, JSON.stringify(deck))
const slide = () => JSON.parse(readFileSync(file, 'utf8')).slides[0]
const saved = (fn) => until(async () => fn(slide()), 4000)

const s = await launchApp({ SCISTAGE_STUDIO_IN_EDITOR: '1' }, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')
await win.setViewportSize({ width: 1600, height: 900 })
await win.waitForTimeout(600)
const shots = join(outputDir, 'studio-a4b-polish')
mkdirSync(shots, { recursive: true })
const shot = (name) => win.screenshot({ path: join(shots, `${name}.png`) })
const card$ = win.locator('.drop-card')
const rectOf = (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom } })
const overlap = (a, b) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t
const obj = (id) => win.locator(`main.canvas .comp[data-id="${id}"]`)
const st = await win.locator('main.canvas .stage').first().boundingBox()
const k = st.width / 1920
const at = (x, y) => win.mouse.click(st.x + x * k, st.y + y * k)

await win.getByRole('tab', { name: 'Animations' }).click()
await win.waitForTimeout(300)
await shot('gallery-top')
await win.locator('.anim-tab').evaluate((e) => { e.scrollTop = e.scrollHeight })
await win.waitForTimeout(200)
await shot('gallery-end')
await win.locator('.anim-tab').evaluate((e) => { e.scrollTop = 0 })
await win.locator('.step-chip[data-click="1"]').click()

// ---- beside its object, near each edge, never over it ----
for (const id of ['left', 'right', 'top', 'bottom', 'mid']) {
  await win.locator('.anim-card[data-block="focus"]').dragTo(obj(id))
  await until(() => card$.isVisible())
  await until(async () => (await card$.evaluate((e) => e.style.visibility)) !== 'hidden')
  const c = await rectOf(card$)
  const o = await rectOf(obj(id))
  const inside = c.l >= 0 && c.t >= 0 && c.r <= 1600 && c.b <= 900
  t.ok(`Focus dropped on ${id}: the card is beside it, not over it, and inside the window`, !overlap(c, o) && inside, JSON.stringify({ c, o }))
  await shot(`drop-card-${id}`)
  await win.keyboard.press('Escape')
  await until(async () => !(await card$.isVisible()))
}

// ---- Q3: with the card open, a click on another object shows it selected ----
await win.locator('.anim-card[data-block="focus"]').dragTo(obj('mid'))
await until(() => card$.isVisible())
await obj('left').click()
const sel = win.locator('main.canvas .selection').first()
t.ok('Q3: a click on another object with the card open shows its selection outline', await until(async () => {
  const a = await rectOf(sel)
  const o = await rectOf(obj('left'))
  return Math.abs(a.l - o.l) < 3 && Math.abs(a.t - o.t) < 3
}))
await win.keyboard.press('Escape')
await until(async () => !(await card$.isVisible()))

// ---- an object inside a group cannot fill a slot ----
await win.locator('.step-chip[data-click="0"]').click()
await win.locator('.anim-card[data-block="reveal"]').dragTo(obj('mid'))
await until(() => card$.isVisible())
await card$.getByRole('button', { name: /^Shows:/ }).click()
await win.mouse.dblclick(st.x + 520 * k, st.y + 360 * k)
t.match('picking an object inside a group: the card says why it cannot', await card$.locator('.drop-error').innerText().catch(() => ''), /Inner answer is inside a group, and a group is animated as one\. Pick the group, or ungroup it first\./)
await shot('drop-card-group-slot')
await win.keyboard.press('Escape')
await win.keyboard.press('Escape')
await until(async () => !(await card$.isVisible()))
t.equal('nothing written', slide().uses ?? [], [])

// ---- Unlink keeps the animations as plain ones ----
await win.locator('.step-chip[data-click="1"]').click()
await win.locator('.anim-card[data-block="focus"]').dragTo(obj('mid'))
await until(() => card$.isVisible())
await card$.getByRole('button', { name: 'Apply' }).click()
t.ok('Focus applied on Middle at click 1', await saved((sl) => sl.uses?.length === 1))
const items = slide().beats.flatMap((b) => b.items).filter((i) => i.use).map((i) => i.id).sort()
await shot('use-chip')
await win.getByRole('button', { name: /Focus, module on click 1/ }).click()
await win.getByRole('tab', { name: 'Animation', exact: true }).click().catch(() => undefined)
const section = win.locator('.use-section', { hasText: 'Focus' })
await until(() => section.isVisible())
await section.getByRole('button', { name: 'Unlink' }).click()
t.ok('Unlink: the use is gone, its animations stay as plain ones', await saved((sl) => (sl.uses ?? []).length === 0 && items.length > 0 && JSON.stringify(sl.beats.flatMap((b) => b.items).filter((i) => items.includes(i.id) && !i.use).map((i) => i.id).sort()) === JSON.stringify(items)), JSON.stringify(items))
await win.keyboard.press('Control+z')
t.ok('one undo links them again', await saved((sl) => sl.uses?.length === 1))

// ---- Q2: Delete names the module use that goes with the object ----
await win.locator('.step-chip[data-click="0"]').click()
await win.getByRole('tab', { name: 'Objects' }).click()
await win.locator('.object-row', { hasText: 'Middle' }).click()
await win.keyboard.press('Delete')
const note = win.locator('.ui-toast', { hasText: /^Deleted/ })
t.equal('Q2: the note names the Focus that went with it', await note.innerText().then((x) => x.replace(/\s+/g, ' ').trim()).catch(() => ''), 'Deleted Middle and its Focus. Undo')
await note.getByRole('button', { name: 'Undo' }).click()
t.ok('Undo brings the object and its Focus back', await saved((sl) => sl.components.some((c) => c.id === 'mid') && sl.uses?.length === 1))

// ---- PR 119 follow-up, at 1280 x 720: a card that grows stays inside the window and off its object ----
await win.setViewportSize({ width: 1280, height: 720 })
await win.waitForTimeout(600)
await win.locator('.step-chip[data-click="0"]').click()
await win.getByRole('tab', { name: 'Animations' }).click()
const settledCard = async () => { let last = ''; return until(async () => { const r = JSON.stringify(await rectOf(card$)); const same = r === last; last = r; return same }, 3000) }
const fits = async (id) => {
  await win.waitForTimeout(150)
  await settledCard()
  const c = await rectOf(card$)
  const o = await rectOf(obj(id))
  return { ok: c.l >= 0 && c.t >= 0 && c.r <= 1280 && c.b <= 720 && !overlap(c, o), why: JSON.stringify({ c, o }) }
}
for (const id of ['bottom', 'left']) {
  await win.locator('.anim-card[data-block="reveal"]').dragTo(obj(id))
  await until(() => card$.isVisible())
  await until(async () => (await card$.evaluate((e) => e.style.visibility)) !== 'hidden')
  await card$.getByRole('radio', { name: 'Wipe', exact: true }).click()
  let f = await fits(id)
  t.ok(`1280x720, Reveal on ${id}, Wipe picked (the card grows): inside the window, off its object`, f.ok, f.why)
  await card$.getByRole('button', { name: 'Apply' }).click()
  await until(() => card$.locator('.drop-error').isVisible())
  f = await fits(id)
  t.ok(`1280x720, Reveal on ${id}, Apply with Shows empty (the error grows it): inside the window, off its object`, f.ok, f.why)
  await shot(`grow-1280-${id}`)
  await win.keyboard.press('Escape')
  await until(async () => !(await card$.isVisible()))
}

// ---- Q5: the card moves by its title row and stays where it is put; picking a neighbour does not move it ----
await win.locator('.anim-card[data-block="reveal"]').dragTo(obj('mid'))
await until(() => card$.isVisible())
await until(async () => (await card$.evaluate((e) => e.style.visibility)) !== 'hidden')
await settledCard()
const handle = card$.locator('.drop-card-title')
t.equal('the title row is named for moving the card', await handle.getAttribute('aria-label'), 'Move this card: Reveal on Middle')
const before = await rectOf(card$)
const hb = await handle.boundingBox()
await win.mouse.move(hb.x + 40, hb.y + hb.height / 2)
await win.mouse.down()
await win.mouse.move(hb.x + 10, hb.y + hb.height / 2 + 60, { steps: 6 })
await win.mouse.move(hb.x - 20, hb.y + hb.height / 2 + 120, { steps: 6 })
await win.mouse.up()
const dragged = await rectOf(card$)
t.ok('dragging the title row moves the card by the drag', Math.abs(dragged.l - (before.l - 60)) < 2 && Math.abs(dragged.t - (before.t + 120)) < 2, JSON.stringify({ before, dragged }))
await handle.focus()
await win.keyboard.press('ArrowLeft')
await win.keyboard.press('ArrowUp')
const keyed = await rectOf(card$)
t.ok('the arrow keys on the title row move it by 16 px', Math.abs(keyed.l - (dragged.l - 16)) < 1 && Math.abs(keyed.t - (dragged.t - 16)) < 1, JSON.stringify({ dragged, keyed }))
await card$.getByRole('button', { name: /^Shows:/ }).click()
await obj('right').click()
t.ok('picking the neighbour fills Shows', await until(async () => (await card$.getByRole('button', { name: /^Shows:/ }).innerText()).includes('Right')))
await win.waitForTimeout(200)
const picked = await rectOf(card$)
t.ok('the card stays where it was put while picking', Math.abs(picked.l - keyed.l) < 1 && Math.abs(picked.t - keyed.t) < 1, JSON.stringify({ keyed, picked }))
await shot('moved-card-1280')
await card$.getByRole('button', { name: 'Apply' }).click()
t.ok('Apply writes the Reveal: Middle opens Right', await saved((sl) => (sl.uses ?? []).some((u) => u.module === 'reveal' && u.slots.clicked?.[0] === 'mid' && u.slots.shows?.[0] === 'right')))
t.ok('the card closes on Apply', await until(async () => !(await card$.isVisible())))
await win.locator('.anim-card[data-block="reveal"]').dragTo(obj('left'))
await until(() => card$.isVisible())
const reopened = await fits('left')
t.ok('a card opened again is placed beside its object again', reopened.ok, reopened.why)
await win.keyboard.press('Escape')
await until(async () => !(await card$.isVisible()))

t.equal('no errors in the window', s.errors, [])
await s.close()
t.finish()

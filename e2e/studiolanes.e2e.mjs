// Spec A4c PR 5, behind the Studio switch: what the Edit drawer offered inside a clip, now in the Studio, with the
// drawer's assertions (clipkeys.e2e). "+ Lane" beside Keys; lane tags with their menu, lanes of other choices
// dimmed and folded past three; "Open clip" from a module's effect, with Back to the module; the clip view's
// Name refuses a name another clip has; the clip view's Knobs list (add, name, start value, choices, delete).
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
const t = checker('studio lanes')

// PR 6 (design items 1-5): sizes and lines, measured.
const rect = (sel) => win.evaluate((q) => { const r = document.querySelector(q)?.getBoundingClientRect(); return r ? { l: r.left, r: r.right, t: r.top, h: r.height, w: r.width } : null }, sel)
/** Where the words of an element start and end on screen. */
const words = (sel) => win.evaluate((q) => {
  const el = document.querySelector(q)
  if (!el) return null
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  const rs = []
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!n.textContent.trim()) continue
    const rg = document.createRange()
    rg.selectNodeContents(n)
    rs.push(...[...rg.getClientRects()].filter((x) => x.width > 0))
  }
  return rs.length ? { l: Math.min(...rs.map((x) => x.left)), r: Math.max(...rs.map((x) => x.right)) } : null
}, sel)
const near = (a, b) => Math.abs(a - b) <= 1
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const p = (text) => [{ type: 'p', runs: [{ text }] }]
const box = (id, name, x) => ({ id, name, type: 'shape', layout: { x, y: 300, w: 300, h: 200 }, props: { shape: 'rect', fill: '#336699', content: p(name), color: '#ffffff' } })
// Glide comes in from a direction (a choice knob with five choices, an X lane for each) and fades in always.
const dirs = [['a', 'Left'], ['b', 'Right'], ['c', 'Far left'], ['d', 'Far right'], ['e', 'Middle']]
const glide = {
  id: 'c-enter-glide', name: 'Glide', kind: 'enter', ms: 600, ease: 'smooth', custom: true,
  params: [{ name: 'dir', label: 'Dir', type: 'choice', default: 'a', choices: dirs.map(([value, label]) => ({ value, label })) }],
  tracks: [{ prop: 'opacity', keys: [{ t: 0, v: 0 }, { t: 1, v: '$to' }] }, ...dirs.map(([is], n) => ({ prop: 'x', when: { param: 'dir', is }, keys: [{ t: 0, v: { $to: true, add: (n + 1) * -100 } }, { t: 1, v: '$to' }] }))]
}
const hop = { id: 'c-emphasis-hop', name: 'Hop', kind: 'emphasis', ms: 600, ease: 'smooth', params: [], custom: true, tracks: [{ prop: 'y', keys: [{ t: 0, v: '$from' }, { t: 0.5, v: { $from: true, add: -40 } }, { t: 1, v: '$from' }] }] }
const show = {
  id: 'm-show', name: 'Show', description: '', category: 'enter', custom: true,
  slots: [{ name: 'object', label: 'Object', many: false, optional: false }],
  knobs: [], start: { kind: 'step' },
  parts: [{ slot: 'object', clip: 'c-enter-glide', at: 0, ms: 600, params: { dir: 'a' } }, { slot: 'object', clip: 'c-emphasis-hop', at: 600, ms: 600 }]
}
// A second module of one's own, used nowhere: picking it keeps the Keys choice (PR 6 head 3).
const one = { id: 'm-one', name: 'One', description: '', category: 'attention', custom: true, slots: [{ name: 'object', label: 'Object', many: false, optional: false }], knobs: [], start: { kind: 'step' }, parts: [{ slot: 'object', clip: 'pulse', at: 0, ms: 600 }] }
const u = 'u-m-show-1'
const deck = {
  schemaVersion: FORMAT, title: 'Lanes', clips: [glide, hop], moduleDefs: [show, one],
  slides: [{
    id: 's1', components: [box('a', 'Box', 300), box('b', 'Other', 1100)],
    beats: [{ id: 'k1', items: [{ id: `${u}-0-a`, target: 'a', clip: 'c-enter-glide', at: 0, ms: 600, params: { dir: 'a' }, use: u }, { id: `${u}-1-a`, target: 'a', clip: 'c-emphasis-hop', at: 600, ms: 600, use: u }] }],
    uses: [{ id: u, module: 'm-show', slots: { object: ['a'] }, knobs: {}, at: { beat: 'k1' } }]
  }]
}
const dir = join(library, 'Lanes')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'Lanes.scistage')
writeFileSync(file, JSON.stringify(deck))
const saved = () => JSON.parse(readFileSync(file, 'utf8'))
const savedUntil = (fn) => until(async () => fn(saved()), 4000)
const clip = (id) => saved().clips.find((c) => c.id === id)

const s = await launchApp({ SCISTAGE_STUDIO_IN_EDITOR: '1' }, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')
await win.setViewportSize({ width: 1600, height: 900 })
await win.waitForTimeout(400)
const shots = join(outputDir, 'studio-a4c-lanes')
mkdirSync(shots, { recursive: true })
const shot = (name) => win.screenshot({ path: join(shots, `${name}.png`) })
const bar = win.locator('.studio-modulebar')
const keysButton = win.locator('.studio-tl-keys')
const laneButton = win.locator('.studio-tl-lane')
const menuItems = () => win.locator('.context-menu [role="menuitem"]').allInnerTexts()
// As clipkeys reads the drawer: the lanes this effect plays, their tags, and the others (dimmed).
const laneNames = () => win.locator('.studio-keyrow[data-lane]:not(.dim) .studio-tl-name > span').allInnerTexts()
const tags = () => win.locator('.studio-keyrow[data-lane]:not(.dim) .tl-when').allInnerTexts()
const otherLanes = () => win.locator('.studio-keyrow[data-lane].dim .studio-tl-name > span').allInnerTexts()
const fold = win.locator('.studio-fold-btn')
const statusText = () => win.locator('footer.status > :nth-child(2)').innerText()
const undo = async () => { await win.keyboard.press('Control+z'); await win.waitForTimeout(300) }

await win.locator('main.canvas .comp[data-id="a"]').click()
await win.getByRole('tab', { name: 'Animation', exact: true }).click().catch(() => undefined)
await win.locator('.use-section', { hasText: 'Show' }).getByRole('button', { name: 'Edit in Studio' }).click()
t.ok('the Studio opens on Show', await until(() => bar.isVisible()))

// ---- lane tags, and lanes of other choices ----
await win.locator('.studio-bar').nth(0).click()
t.equal('no "+ Lane" until the keys of an effect are open', await laneButton.count(), 0)
await keysButton.click()
t.ok('Keys open Glide\'s lanes', await until(async () => (await laneNames()).length > 0))
t.equal('a clip with a choice knob: the lanes this effect plays, each with a tag that says when it plays', [await laneNames(), await tags()], [['Opacity', 'Position X'], ['Always', 'Left']])
t.equal('with four lanes for other choices they fold under one row, closed', [await fold.innerText(), await fold.getAttribute('aria-expanded'), await otherLanes()], ['Other choices (4)', 'false', []])
await fold.click()
t.equal('the row opens in place, the other lanes dimmed', [await fold.getAttribute('aria-expanded'), await otherLanes()], ['true', ['Position X · Right', 'Position X · Far left', 'Position X · Far right', 'Position X · Middle']])
await shot('lanes-fold-1600')
{
  const tag = await rect('.studio-keyrow[data-lane="opacity"] .tl-when')
  t.ok('item 2: a lane tag can be pressed 24 px tall (its pill is drawn 16 px)', tag.h >= 24 && (await rect('.studio-keyrow[data-lane="opacity"] .tl-when > span')).h === 16, JSON.stringify(tag))
  const foldWords = await words('.studio-fold-lanes .studio-fold-btn')
  const name = await words('.studio-keyrow[data-lane="opacity"] .studio-tl-name > span')
  t.ok('item 3: the "Other choices" words start where the lane names start', near(foldWords.l, name.l), JSON.stringify({ foldWords, name }))
  const chevron = await rect('.studio-fold-lanes .studio-fold-btn > svg')
  t.ok('item 3: its chevron sits in the gutter before them', chevron.r <= name.l, JSON.stringify({ chevron, name }))
  const [rowBg, laneBg] = await win.evaluate(() => [getComputedStyle(document.querySelector('.studio-lane.studio-fold-lanes')).backgroundColor, getComputedStyle(document.querySelector('.studio-keyrow[data-lane="opacity"]')).backgroundColor])
  t.ok('item 3: the row is a box of its own, not the lanes\' colour', rowBg !== laneBg, `${rowBg} ${laneBg}`)
}
await win.locator('.studio-keyrow[data-lane="opacity"] .tl-when').click()
t.equal('the tag lists when the lane can play', await menuItems(), ['Always', 'Only when Dir is Left', 'Only when Dir is Right', 'Only when Dir is Far left', 'Only when Dir is Far right', 'Only when Dir is Middle'])
await win.getByRole('menuitem', { name: 'Only when Dir is Left' }).click()
t.ok('pick a choice: the lane plays only for it', await savedUntil(() => JSON.stringify(clip('c-enter-glide').tracks.find((x) => x.prop === 'opacity').when) === '{"param":"dir","is":"a"}'))
t.equal('now Opacity is tagged Left', await tags(), ['Left', 'Left'])
await win.locator('.studio-keyrow[data-lane="x"]:not(.dim) .tl-when').click()
t.equal('a property with lanes for other choices cannot also play always: the list leaves that out and says why', await win.locator('.context-menu .tl-when-note').innerText(), 'Position X has lanes for other choices, so it cannot play always.')
await win.keyboard.press('Escape')
await undo()
t.ok('the tag change is one undo step', await savedUntil(() => clip('c-enter-glide').tracks.find((x) => x.prop === 'opacity').when === undefined))
// PR 6 (design item 9): a pick made with the keyboard gives the keyboard back to the tag, drawn again for its new choice.
await win.locator('.studio-keyrow[data-lane="opacity"] .tl-when').focus()
await win.keyboard.press('Enter')
await until(async () => (await win.locator('.context-menu').count()) === 1)
await win.keyboard.press('ArrowDown')
await win.keyboard.press('ArrowDown')
await win.keyboard.press('Enter')
t.ok('keyboard pick in a tag\'s menu: the lane plays only for Left', await savedUntil(() => JSON.stringify(clip('c-enter-glide').tracks.find((x) => x.prop === 'opacity').when) === '{"param":"dir","is":"a"}'))
t.ok('and the keyboard is back on that lane\'s tag', await until(() => win.evaluate(() => document.activeElement?.classList.contains('tl-when') && document.activeElement.closest('.studio-keyrow')?.dataset.lane === 'opacity')), await win.evaluate(() => document.activeElement?.outerHTML.slice(0, 120)))
await undo()
await savedUntil(() => clip('c-enter-glide').tracks.find((x) => x.prop === 'opacity').when === undefined)

// ---- + Lane ----
t.ok('"+ Lane" is beside Keys', await until(() => laneButton.isVisible()))
await laneButton.click()
const offered = await menuItems()
t.ok('"Lane" lists what the clip does not animate yet, and leaves out what it does', offered.includes('Position Y') && offered.includes('Turn') && !offered.includes('Opacity') && !offered.includes('Position X'), JSON.stringify(offered))
await win.getByRole('menuitem', { name: 'Turn', exact: true }).click()
t.ok('pick Turn: the clip has a Turn lane whose two ends are the object as it ends', await savedUntil(() => JSON.stringify(clip('c-enter-glide').tracks.find((k) => k.prop === 'rotate')?.keys) === JSON.stringify([{ t: 0, v: '$to' }, { t: 1, v: '$to' }])), JSON.stringify(clip('c-enter-glide').tracks))
t.ok('the Studio shows it', (await laneNames()).includes('Turn'))
await laneButton.click()
t.ok('Turn is no longer offered', !(await menuItems()).includes('Turn'))
await win.keyboard.press('Escape')
// The same for "+ Lane": a keyboard pick gives the keyboard back to it.
await laneButton.focus()
await win.keyboard.press('Enter')
await until(async () => (await win.locator('.context-menu').count()) === 1)
const firstOffered = (await menuItems())[0]
await win.keyboard.press('ArrowDown')
await win.keyboard.press('Enter')
t.ok(`keyboard pick in "+ Lane": ${firstOffered} is added`, await until(async () => (await laneNames()).includes(firstOffered)), JSON.stringify(await laneNames()))
t.ok('and the keyboard is back on "+ Lane"', await until(() => win.evaluate(() => document.activeElement?.classList.contains('studio-tl-lane'))), await win.evaluate(() => document.activeElement?.outerHTML.slice(0, 120)))
await undo()
t.ok('one undo takes it away', await until(async () => !(await laneNames()).includes(firstOffered)))
await shot('lane-added-1600')
await win.setViewportSize({ width: 1280, height: 720 })
await win.waitForTimeout(400)
await shot('lanes-1280')
await win.setViewportSize({ width: 1600, height: 900 })
await win.waitForTimeout(300)

// ---- Open clip from a module, and Back ----
await win.locator('.studio-bar').nth(1).click()
t.ok('Hop\'s keys: the line over them offers Open clip', await until(() => win.locator('[data-testid="clip-reach"]').getByRole('button', { name: 'Open clip' }).isVisible()))
// PR 6 (design item 7): Back to the module gives the effect, its keys and the playhead back as they were.
{
  const b = await win.locator('.studio-bar').nth(1).boundingBox()
  const r = await win.locator('.studio-tl-ruler').boundingBox()
  await win.mouse.click(b.x + b.width * 0.5, r.y + r.height / 2)
  await win.waitForTimeout(300)
}
const heldAt = await win.locator('.studio-ph-label').innerText()
t.ok('the playhead is held inside Hop before Open clip', heldAt !== '1.20 s' && heldAt !== '0.00 s', heldAt)
await win.locator('[data-testid="clip-reach"]').getByRole('button', { name: 'Open clip' }).click()
t.ok('Open clip shows the clip view of Hop', await until(async () => /Clip: Hop/.test(await bar.innerText())))
const back = bar.getByRole('button', { name: 'Back to Show' })
t.ok('its Back returns to the module', await back.isVisible())
t.ok('the line over its keys offers no copy for the module\'s animation (the module would refuse it)', await until(async () => /^Hop plays once, on slide 1, and in 1 module\. Changes apply to all\.$/.test((await win.locator('[data-testid="clip-reach"] .studio-reach-note').innerText()).trim())))
t.match('the clip view shows the slide the module was previewed on', await win.locator('.studio-foot').innerText(), /Slide 1 · Hop/)

// ---- the clip view's Name: a name another clip has is refused ----
const name = win.locator('.studio-clip-panel').getByRole('textbox', { name: 'Name', exact: true })
await name.click()
await name.fill('Glide')
t.equal('a name another clip has is refused, and says so', [await name.getAttribute('aria-invalid'), await win.locator('.studio-clip-panel .studio-field-note').innerText()], ['true', 'Another animation is already called that.'])
await win.waitForTimeout(300)
t.equal('it is not saved', clip('c-emphasis-hop').name, 'Hop')
await name.fill('Fly in')
t.equal('the name of a built-in animation is refused too', await name.getAttribute('aria-invalid'), 'true')
await name.press('Escape')
t.equal('leaving the field shows the name as it was', [clip('c-emphasis-hop').name, await name.inputValue()], ['Hop', 'Hop'])
await name.click()
await name.fill('  Big hop  ')
await name.press('Enter')
t.ok('a new name is taken without the spaces around it', await savedUntil(() => clip('c-emphasis-hop').name === 'Big hop'), clip('c-emphasis-hop').name)
t.ok('the bar shows it', /Clip: Big hop/.test(await bar.innerText()))
await win.locator('.studio-tl-rows').focus()
await undo()
t.ok('renaming is one undo step', await savedUntil(() => clip('c-emphasis-hop').name === 'Hop'))

// ---- the clip view's Knobs ----
const knobs = win.locator('.studio-clip-panel .tl-knobs')
t.match('the Knobs section says what a knob is while there is none', await win.locator('.studio-clip-panel').innerText(), /No knobs yet\. Select a key and choose Make it a knob\./)
await knobs.getByRole('button', { name: 'Number knob' }).click()
t.ok('add a number knob', await savedUntil(() => JSON.stringify(clip('c-emphasis-hop').params) === JSON.stringify([{ name: 'amount', label: 'Amount', type: 'number', default: 40 }])), JSON.stringify(clip('c-emphasis-hop').params))
const knobName = knobs.getByLabel('Name of the knob Amount')
await knobName.fill('Height')
await knobs.getByLabel('Name of the knob Height').press('Enter')
t.ok('name it: the name people see changes, the one keys use stays', await savedUntil(() => clip('c-emphasis-hop').params[0].label === 'Height' && clip('c-emphasis-hop').params[0].name === 'amount'), JSON.stringify(clip('c-emphasis-hop').params))
const starts = knobs.getByLabel('What the knob Height starts as')
await starts.fill('60')
await starts.press('Enter')
t.ok('what it starts as', await savedUntil(() => clip('c-emphasis-hop').params[0].default === 60), JSON.stringify(clip('c-emphasis-hop').params))
{
  t.equal('item 1: the clip\'s Name field is 28 px tall', (await rect('.studio-clip-panel .studio-name > .prop-field')).h, 28)
  const lengthRow = '.studio-clip-panel .prop-row:has([aria-label="Length"])'
  const lenLabel = await rect(`${lengthRow} .prop-label`)
  const lenField = await rect(`${lengthRow} .prop-field`)
  const row = await rect(lengthRow)
  const startsLabel = await words('.tl-knob[data-knob="amount"] .tl-kp-row:has(.tl-kp-label) .tl-kp-label')
  const startsField = await rect('.tl-knob[data-knob="amount"] .tl-kp-row:has(.tl-kp-label) .prop-field')
  const nameField = await rect('.tl-knob[data-knob="amount"] .tl-kp-row:first-child .prop-field')
  const del = await rect('.tl-knob[data-knob="amount"] .tl-kp-icon')
  const kind = await words('.tl-knob[data-knob="amount"] .tl-knob-type')
  t.ok('item 4: a knob\'s words end where Length\'s label ends', near(startsLabel.r, lenLabel.r) && near(kind.r, lenLabel.r), JSON.stringify({ startsLabel, kind, lenLabel }))
  t.ok('item 4: its fields end where the Length field ends', near(startsField.r, lenField.r) && near(nameField.r, lenField.r), JSON.stringify({ startsField, nameField, lenField }))
  t.ok('item 4: its delete button is 24 px, in the column at the row\'s end', del.w === 24 && near(del.r, row.r), JSON.stringify({ del, row }))
}
await knobs.getByRole('button', { name: 'Choice knob' }).click()
t.ok('"Choice knob": a knob with two choices, starting as the first', await savedUntil(() => JSON.stringify(clip('c-emphasis-hop').params.find((x) => x.type === 'choice')) === JSON.stringify({ name: 'choice', label: 'Choice', type: 'choice', default: 'a', choices: [{ value: 'a', label: 'First' }, { value: 'b', label: 'Second' }] })), JSON.stringify(clip('c-emphasis-hop').params))
await knobs.getByRole('button', { name: 'Add a choice to Choice' }).click()
t.ok('"+ Choice": a third choice', await savedUntil(() => clip('c-emphasis-hop').params.find((x) => x.name === 'choice').choices.length === 3))
const del = (label) => knobs.getByRole('button', { name: `Delete the choice ${label}` })
t.equal('the choice the knob starts as cannot be deleted, and says why; one nothing needs can', [await del('First').isDisabled(), await del('Choice 3').isDisabled()], [true, false])
await del('Choice 3').click()
t.ok('and is gone', await savedUntil(() => clip('c-emphasis-hop').params.find((x) => x.name === 'choice').choices.length === 2))
await knobs.getByRole('button', { name: 'Delete the knob Height' }).click()
t.ok('a knob nothing uses can be deleted', await savedUntil(() => !clip('c-emphasis-hop').params.some((x) => x.name === 'amount')))
await shot('clip-knobs-1600')
await win.setViewportSize({ width: 1280, height: 720 })
await win.waitForTimeout(400)
t.ok('1280 x 720: the knob list does not make the dock scroll sideways', await win.evaluate(() => { const p = document.querySelector('.studio-panel'); return p.scrollWidth <= p.clientWidth + 0.5 }))
await shot('clip-knobs-1280')
await win.setViewportSize({ width: 1600, height: 900 })
await win.waitForTimeout(300)

await back.click()
t.ok('Back to Show: the module again, with Hop picked', await until(async () => !/Clip:/.test(await bar.innerText()) && (await win.locator('.studio-bar.sel').innerText()).includes('Hop')))
t.equal('and Hop\'s keys open again', await keysButton.getAttribute('aria-pressed'), 'true')
t.equal('and the playhead where it was held', await win.locator('.studio-ph-label').innerText(), heldAt)
// Design (PR 6 head 3): the timeline's height follows the Keys choice, never the selected effect.
{
  await win.keyboard.press('Escape'); await win.waitForTimeout(200)
  const barY = async () => (await win.locator('.studio-bar').nth(1).boundingBox()).y
  const y0 = await barY()
  const h0 = (await win.locator('.studio-timeline').boundingBox()).height
  await win.locator('.studio-bar').nth(1).click(); await win.waitForTimeout(200)
  t.equal('Keys on, Esc, then a press on an effect bar: the bar does not move', [await barY(), (await win.locator('.studio-timeline').boundingBox()).height], [y0, h0])
  await win.keyboard.press('Escape'); await win.waitForTimeout(200)
  t.equal('and Esc again leaves it where it is', await barY(), y0)
  await win.locator('.studio-module', { hasText: 'One' }).click(); await win.waitForTimeout(400)
  const oneY = (await win.locator('.studio-bar').first().boundingBox()).y
  const oneH = (await win.locator('.studio-timeline').boundingBox()).height
  await win.locator('.studio-bar').first().click(); await win.waitForTimeout(200)
  t.equal('another module, then a press on its first bar: the bar does not move', [(await win.locator('.studio-bar').first().boundingBox()).y, (await win.locator('.studio-timeline').boundingBox()).height], [oneY, oneH])
  await win.locator('.studio-module', { hasText: 'Show' }).click(); await win.waitForTimeout(400)
  await win.locator('.studio-bar').nth(1).click(); await win.waitForTimeout(200)
}
{
  const chip = await rect('.studio-used')
  const text = await words('.studio-used')
  t.ok('item 5: the module bar\'s chip has the same room before and after its words', Math.abs((text.l - chip.l) - (chip.r - text.r)) <= 1.5, JSON.stringify({ chip, text }))
}
t.equal('nothing of the module changed', saved().moduleDefs[0].parts, show.parts)

// PR 6: a block of Edit's timeline that a module makes opens that module, with its effect picked.
await win.getByRole('button', { name: /^Back to slide/ }).click()
await until(async () => (await win.locator('.studio-modulebar').count()) === 0)
await win.locator('.step-chip[data-click="1"]').click()
if ((await win.locator('.timeline').count()) === 0) await win.locator('.step-timeline').click()
await win.waitForTimeout(300)
await win.locator(`.tl-block[data-item="${u}-1-a"]`).dblclick()
t.ok('double-click a module\'s block: the Studio opens on the module, not the clip alone', await until(async () => (await bar.count()) === 1 && /^Show\b/.test((await bar.innerText()).trim())), await bar.innerText().catch(() => ''))
t.ok('with that effect picked: Hop', await until(async () => (await win.locator('.studio-bar.sel').innerText()).includes('Hop')))
await win.getByRole('button', { name: /^Back to slide/ }).click()
t.ok('Back: the block is selected and has the keyboard again', await until(() => win.evaluate((id) => document.activeElement?.dataset?.item === id, `${u}-1-a`)))
// A block with no time has nothing to open: Appear.
await win.locator(`.tl-block[data-item="${u}-1-a"]`).click({ button: 'right' })
t.equal('its menu offers Open in Studio for a module\'s block', await win.getByRole('menuitem', { name: 'Open in Studio' }).isDisabled(), false)
await win.keyboard.press('Escape')

// A4c PR 7: Enter on an effect bar still turns Keys on and off; at 900 x 600 a key press leaves the lanes as wide as
// they were, and the rail has room for Effect, Key and Module.
{
  await win.locator(`.tl-block[data-item="${u}-1-a"]`).dblclick()
  await until(async () => (await bar.count()) === 1)
  await win.locator('.studio-bar').nth(1).click(); await win.waitForTimeout(150)
  const keysOn = await keysButton.getAttribute('aria-pressed')
  await win.locator('.studio-tl-rows').focus(); await win.keyboard.press('Enter'); await win.waitForTimeout(150)
  t.equal('Enter on the selected effect bar turns its keys the other way', await keysButton.getAttribute('aria-pressed'), keysOn === 'true' ? 'false' : 'true')
  if ((await keysButton.getAttribute('aria-pressed')) !== 'true') { await win.keyboard.press('Enter'); await win.waitForTimeout(150) }
  await win.setViewportSize({ width: 900, height: 600 }); await win.waitForTimeout(400)
  // The dock starts folded on a narrow page; open it, as the person would, to measure with it open.
  if (!(await win.locator('.studio-panel').first().isVisible())) { await win.getByRole('tab', { name: 'Effect', exact: true }).click(); await win.waitForTimeout(300) }
  const lanesWidth = () => win.locator('.studio-tl-rows').evaluate((e) => Math.round(e.getBoundingClientRect().width))
  const w0 = await lanesWidth()
  await win.locator('.studio-keyrow:not(.dim) .tl-key').first().click(); await win.waitForTimeout(200)
  const w1 = await lanesWidth()
  t.equal(`900 x 600: a key press leaves the lanes as wide as they were (${w0} px)`, w1, w0)
  console.log(`MEASURE 900x600 lanes area ${w0} px (names column 210 px included), dock open: ${await win.locator('.studio-panel').first().isVisible()}`)
  const rail = await win.evaluate(() => { const r = document.querySelector('.studio-rail').getBoundingClientRect(); const last = [...document.querySelectorAll('.studio-rail [role="tab"]')].at(-1).getBoundingClientRect(); return { rail: Math.round(r.bottom), last: Math.round(last.bottom), tabs: document.querySelectorAll('.studio-rail [role="tab"]').length } })
  t.ok('900 x 600: the rail has room for Effect, Key and Module', rail.tabs === 3 && rail.last <= rail.rail, JSON.stringify(rail))
  const head = await win.evaluate(() => {
    const h = document.querySelector('.studio-tl-head').getBoundingClientRect()
    const kids = [...document.querySelectorAll('.studio-tl-head > button')].map((b) => [b.textContent.trim(), Math.round(b.getBoundingClientRect().right)])
    const words = document.querySelector('.studio-tl-head > .studio-muted')
    const label = document.querySelector('.studio-ph-label').getBoundingClientRect()
    return { right: Math.round(h.right - 12), kids, wordsTitle: words.title, labelHeight: Math.round(label.height) }
  })
  t.ok('900 x 600: + Effect, Keys and + Lane stay inside the timeline header (the grey words give way, their title kept)', head.kids.length === 3 && head.kids.every(([, r]) => r <= head.right) && head.wordsTitle !== '', JSON.stringify(head))
  t.ok('900 x 600: the playhead label is one line', head.labelHeight <= 18, JSON.stringify(head))
  await win.screenshot({ path: join(shots, 'key-dock-900x600.png') })
  await win.keyboard.press('Escape')
  await win.setViewportSize({ width: 1600, height: 900 }); await win.waitForTimeout(300)
  await win.getByRole('button', { name: /^Back to slide/ }).click()
  await until(async () => (await win.locator('.studio-modulebar').count()) === 0)
}

// PR 6 (design item 6): a "+ Effect" that M1 refuses says so in plain words, naming the effects and the slot, no ids.
await win.locator(`.tl-block[data-item="${u}-1-a"]`).dblclick()
await until(async () => (await bar.count()) === 1)
const status = win.locator('footer.status')
let refusal = ''
for (let i = 0; i < 3 && !refusal; i++) {
  const before = JSON.stringify(saved().moduleDefs[0].parts)
  await win.locator('.studio-tl-add').first().click()
  await win.getByRole('menuitem', { name: 'Attention' }).hover()
  await win.getByRole('menuitem', { name: 'Hop', exact: true }).click()
  await win.waitForTimeout(400)
  const words = (await status.locator('span.error').innerText().catch(() => '')).trim()
  if (/would both change/.test(words)) {
    refusal = words
    t.equal('the refused effect is not added', JSON.stringify(saved().moduleDefs[0].parts), before)
  }
}
t.ok('"+ Effect" Hop on a Hop already there: refused in plain words naming both effects, the slot and what they change', /^Two Hop effects would both change the position of Object on its click\. Only one effect can change that on one click\. Give one of them keys for the whole move, or pick an effect that changes something else\.$/.test(refusal), refusal)
t.ok('the words carry no item ids and no "Unlink"', !/u-m-show|Unlink/.test(refusal), refusal)
await win.getByRole('button', { name: /^Back to slide/ }).click()

t.equal('no errors in the window', s.errors, [])
await s.close()
t.finish()

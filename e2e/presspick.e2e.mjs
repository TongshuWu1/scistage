// What a press picks on an imported slide (cleanup C2.2), counted: a grid of points over each slide, and for
// every point on something visible, the object a press there would pick (the editor's own rule, read from
// the host's data-ss-pick after a pointer move). A change to the rule shows up here as a number.
// Always on the HTML deck fixture; on Tony's RL deck too when SCISTAGE_RL_DECK names its .html file.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, fixture, launchApp } from './helpers.mjs'

const t = checker('presspick')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
/** Recorded with the rule as decided (design, 18:14 UTC Dec 7), each pick checked by eye. */
const EXPECTED_FIXTURE = [["kicker-1", "sub-1", "title-1"], ["canvas-2", "card-a", "card-b", "card-c", "h2-2", "html-2", "svg-2", "tbl-2"]]
const EXPECTED_RL_DISTINCT = 284

/** The picks of the slide in the editor, from the top level: { presses, picks: { id: count }, big }. */
const probe = (win) =>
  win.evaluate(() => {
    const host = document.querySelector('main.canvas .html-host')
    const root = host?.shadowRoot
    const slide = root?.querySelector('[data-ss-root]')
    if (!slide) return null
    const rr = slide.getBoundingClientRect()
    const area = (e) => { const b = e.getBoundingClientRect(); return b.width * b.height }
    const clear = (c) => c === 'transparent' || /^rgba\(.*,\s*0(\.0+)?\)$/.test(c)
    const paints = (e) => {
      const s = getComputedStyle(e)
      if (!clear(s.backgroundColor) || s.backgroundImage !== 'none' || s.boxShadow !== 'none') return true
      return ['Top', 'Right', 'Bottom', 'Left'].some((d) => parseFloat(s[`border${d}Width`]) > 0 && s[`border${d}Style`] !== 'none' && !clear(s[`border${d}Color`]))
    }
    const textAt = (e, x, y) => [...e.childNodes].some((n) => {
      if (n.nodeType !== 3 || !n.textContent.trim()) return false
      const r = document.createRange(); r.selectNodeContents(n)
      return [...r.getClientRects()].some((q) => x >= q.left && x <= q.right && y >= q.top && y <= q.bottom)
    })
    const media = (e) => /^(img|svg|canvas|video|iframe|picture)$/i.test(e.tagName) || !!e.closest('svg')
    const out = { presses: 0, picks: {}, big: 0 }
    const NX = 40, NY = 22
    for (let i = 0; i < NX; i++) for (let j = 0; j < NY; j++) {
      const x = rr.left + ((i + 0.5) * rr.width) / NX
      const y = rr.top + ((j + 0.5) * rr.height) / NY
      const hit = root.elementFromPoint(x, y)
      if (!hit || hit === slide || !slide.contains(hit)) continue
      // Only points on something visible: words, a picture, or an element that draws.
      let visible = false
      for (let e = hit; e && e !== slide; e = e.parentElement) if (paints(e) || media(e) || textAt(e, x, y)) { visible = true; break }
      if (!visible) continue
      hit.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, composed: true, clientX: x, clientY: y }))
      const id = host.dataset.ssPick
      if (!id) continue
      out.presses++
      out.picks[id] = (out.picks[id] ?? 0) + 1
      // Too big: more than half the slide, picked by a press on something under a tenth of it.
      const picked = root.querySelector(`[data-ss-id="${CSS.escape(id)}"]`)
      const leaf = hit.closest('[data-ss-id]')
      if (picked && leaf && area(picked) > 0.5 * rr.width * rr.height && area(leaf) < 0.1 * rr.width * rr.height) out.big++
    }
    return out
  })

async function allSlides(s) {
  const { win } = s
  const n = await win.locator('.thumb').count()
  const res = []
  for (let k = 0; k < n; k++) {
    await win.locator('.thumb').nth(k).click()
    for (let i = 0; i < 4; i++) await win.keyboard.press('Escape')
    let r = null
    for (let i = 0; i < 60 && !r; i++) { await wait(100); r = await probe(win) }
    await wait(400) // fonts and pictures settle
    r = await probe(win)
    res.push(r)
  }
  return res
}

// ---------- the fixture
{
  const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
  const dir = join(library, 'HTML deck')
  mkdirSync(join(dir, 'assets'), { recursive: true })
  const file = join(dir, 'HTML deck.scistage')
  copyFileSync(fixture('html-deck.scistage'), file)
  const s = await launchApp({}, { library, home: true })
  await s.stubOpen([file])
  await s.menu('open')
  await s.win.waitForSelector('.thumb')
  const res = await allSlides(s)
  const ids = res.map((r) => Object.keys(r?.picks ?? {}).sort())
  console.log('  fixture picks:', JSON.stringify(res.map((r) => r && { presses: r.presses, big: r.big, picks: r.picks })))
  t.equal('slide 2: a press on a card picks the card, never the grid that only arranges them', ['card-a', 'card-b', 'card-c'].every((c) => ids[1].includes(c)) && !ids[1].includes('grid-2'), true)
  t.equal('slide 2: nothing inside a card is picked by a press (that takes a double click)', ids[1].filter((x) => /^(h3|p|icon)-/.test(x)), [])
  t.equal('no press picks a box over half the slide by pressing on something small', res.map((r) => r.big), res.map(() => 0))
  t.equal('the picks, slide by slide (a change to the rule shows here)', ids, EXPECTED_FIXTURE)
  t.equal('no errors in the app', s.errors.filter((e) => !/Autofill|DevTools/.test(e)), [])
  await s.close()
}

// ---------- Tony's RL deck (opt-in)
const rl = process.env.SCISTAGE_RL_DECK
if (rl) {
  const s = await launchApp({ SCISTAGE_DEV_IMPORT: '1' }, { home: true })
  await s.stubOpen([rl]); await s.stubMessageBox(0)
  const t0 = Date.now()
  await s.clickMenu(['Help', 'Import HTML (developer)…'])
  while ((await s.asked()).length === 0 && Date.now() - t0 < 300_000) await wait(300)
  await s.win.waitForSelector('.thumb', { timeout: 60_000 }); await wait(1500)
  const res = await allSlides(s)
  const total = res.reduce((n, r) => n + (r?.presses ?? 0), 0)
  const big = res.reduce((n, r) => n + (r?.big ?? 0), 0)
  const distinct = res.reduce((n, r) => n + Object.keys(r?.picks ?? {}).length, 0)
  console.log(`  RL: ${total} presses on visible things, ${distinct} distinct picks, ${big} too big`)
  const p2 = Object.keys(res[1]?.picks ?? {})
  t.ok('RL slide 2: a press on the agenda picks a row, not the whole column', ['s2-6', 's2-10', 's2-14', 's2-18', 's2-22', 's2-26'].every((x) => p2.includes(x)) && !p2.includes('s2-28'), JSON.stringify(p2))
  const p31 = Object.keys(res[30]?.picks ?? {})
  t.ok('RL slide 31: a press on "Questions?" picks the heading, not the empty box around it', p31.includes('s31-2') && !p31.includes('s31-3'), JSON.stringify(p31))
  t.equal('RL: no press picks a box over half the slide by pressing on something small', big, 0)
  t.equal('RL: distinct picks over the deck (measured 2026-12-07; a change to the rule shows here)', distinct, EXPECTED_RL_DISTINCT)
  await s.close()
}
t.finish()

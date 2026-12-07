// Spec H4.5: a large presentation stays smooth. 60 slides, 30 different full-size pictures and 3 videos.
// Prints the numbers it measured (see docs/PERFORMANCE.md) and fails only on clearly broken behaviour:
// the limits are loose because CI machines draw without a graphics card.
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { checker, fixture, launchApp, outputDir } from './helpers.mjs'

const t = checker('large-deck')
const SLIDES = 60
const PICTURES = 30
const VIDEOS = 3

// ---------- a PNG writer, so the test needs no image library
const crcTable = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c })
const crc = (buf) => { let c = -1; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0 }
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]) }
/** A 1600×1000 picture: a gradient with a pattern of its own, so each one is decoded separately. */
function png(seed, w = 1600, h = 1000) {
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1)
    raw[row] = 0
    for (let x = 0; x < w; x++) {
      const i = row + 1 + x * 3
      raw[i] = (x * 255 / w + seed * 37) & 255
      raw[i + 1] = (y * 255 / h + ((x * seed) >> 6)) & 255
      raw[i + 2] = ((x ^ y) + seed * 11) & 255
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))])
}

// ---------- the presentation, written as a folder the way SciStage saves it
const library = mkdtempSync(join(tmpdir(), 'scistage-large-'))
const dir = join(library, 'Large talk')
mkdirSync(join(dir, 'assets'), { recursive: true })
const text = (id, x, y, w, h, words, size = 40, bold = false) => ({ id, type: 'text', layout: { x, y, w, h }, step: 0, props: { content: [{ type: 'p', list: null, level: 0, runs: [{ text: words }] }], fontSize: size, bold } })
const slides = []
let pic = 0
for (let i = 0; i < SLIDES; i++) {
  const components = [
    text(`title-${i}`, 120, 80, 1680, 110, `Slide ${i + 1}: results of experiment ${i + 1}`, 60, true),
    text(`body-${i}`, 120, 240, 800, 400, 'Measured trajectories, controller gains and the error over time. '.repeat(4)),
    { id: `eq-${i}`, type: 'latex', layout: { x: 120, y: 700, w: 800, h: 200 }, step: 1, props: { latex: '\\dot x = Ax + Bu,\\quad J = \\int_0^T x^\\top Q x + u^\\top R u\\,dt' } },
    { id: `shape-${i}`, type: 'shape', layout: { x: 1000, y: 900, w: 300, h: 120 }, step: 0, props: { shape: 'roundRect' } }
  ]
  if (i % 2 === 0 && pic < PICTURES) {
    const name = `${String(pic).padStart(8, '0')}-photo${pic}.png`
    writeFileSync(join(dir, 'assets', name), png(pic + 1))
    components.push({ id: `image-${i}`, type: 'image', layout: { x: 1000, y: 240, w: 800, h: 500 }, step: 0, props: { src: `assets/${name}` } })
    pic++
  }
  if (i % 20 === 5) {
    const name = `${String(90 + i).padStart(8, '0')}-clip${i}.mp4`
    copyFileSync(fixture('clip.mp4'), join(dir, 'assets', name))
    components.push({ id: `video-${i}`, type: 'video', layout: { x: 1400, y: 760, w: 400, h: 225 }, step: 0, props: { src: `assets/${name}` } })
  }
  slides.push({ id: `slide-${i + 1}`, components })
}
const file = join(dir, 'Large talk.scistage')
writeFileSync(file, JSON.stringify({ schemaVersion: 1, title: 'Large talk', slides }))
t.equal('generated: slides, pictures, videos', [slides.length, pic, slides.filter((s) => s.components.some((c) => c.type === 'video')).length], [SLIDES, PICTURES, VIDEOS])

const s = await launchApp({}, { library, home: true })
const { win } = s
const numbers = {}
const stats = (list) => {
  const v = [...list].sort((a, b) => a - b)
  const q = (p) => v[Math.min(v.length - 1, Math.floor(p * v.length))]
  return { n: v.length, median: Math.round(q(0.5) * 10) / 10, p95: Math.round(q(0.95) * 10) / 10, max: Math.round(v[v.length - 1] * 10) / 10 }
}
/** Frame times (ms between frames) while `during` runs. */
const frames = async (during) => {
  await win.evaluate(() => { window.__frames = []; let last = performance.now(); const tick = (now) => { window.__frames.push(now - last); last = now; if (window.__frames) window.__raf = requestAnimationFrame(tick) }; window.__raf = requestAnimationFrame(tick) })
  await during()
  const list = await win.evaluate(() => { cancelAnimationFrame(window.__raf); const f = window.__frames.slice(1); window.__frames = null; return f })
  return stats(list)
}

// ---------- open
const t0 = Date.now()
await s.stubOpen([file]); await s.menu('open')
await win.waitForSelector('main.canvas .stage .comp')
numbers.openToFirstSlideMs = Date.now() - t0
await win.waitForFunction((n) => document.querySelectorAll('.slides .thumb').length === n, SLIDES)
numbers.openToAllThumbnailsMs = Date.now() - t0
t.ok(`open: first slide in ${numbers.openToFirstSlideMs} ms (limit 10 s)`, numbers.openToFirstSlideMs < 10000)

// ---------- switching slides: PageDown, time until the next frame is drawn
const switches = []
for (let i = 0; i < 30; i++) {
  switches.push(await win.evaluate(() => new Promise((done) => {
    const start = performance.now()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }))
    requestAnimationFrame(() => requestAnimationFrame(() => done(performance.now() - start)))
  })))
}
numbers.slideSwitchMs = stats(switches)
t.ok(`switching slides: median ${numbers.slideSwitchMs.median} ms (limit 250)`, numbers.slideSwitchMs.median < 250)

// ---------- scrolling the thumbnails
const list = win.locator('.slides')
const lb = await list.boundingBox()
await win.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2)
numbers.thumbnailScrollFrameMs = await frames(async () => {
  for (let i = 0; i < 25; i++) { await win.mouse.wheel(0, 400); await win.waitForTimeout(16) }
  for (let i = 0; i < 25; i++) { await win.mouse.wheel(0, -400); await win.waitForTimeout(16) }
})
t.ok(`scrolling thumbnails: p95 frame ${numbers.thumbnailScrollFrameMs.p95} ms (limit 100)`, numbers.thumbnailScrollFrameMs.p95 < 100)

// ---------- dragging a picture on a slide with a picture
await win.locator('.slides .thumb').nth(2).click(); await win.waitForTimeout(300)
const img = await win.locator('main.canvas .comp.type-image').boundingBox()
const from = [img.x + img.width / 2, img.y + img.height / 2]
numbers.dragFrameMs = await frames(async () => {
  await win.mouse.move(...from); await win.mouse.down()
  for (let i = 1; i <= 60; i++) { await win.mouse.move(from[0] - i * 3, from[1] + Math.sin(i / 5) * 20); await win.waitForTimeout(8) }
  await win.mouse.up()
})
t.ok(`dragging: p95 frame ${numbers.dragFrameMs.p95} ms (limit 100)`, numbers.dragFrameMs.p95 < 100)

// ---------- typing in a text box: time from key press to the next frame
const body = await win.locator('main.canvas .comp.type-text').nth(1).boundingBox()
await win.mouse.dblclick(body.x + 20, body.y + 20); await win.waitForSelector('main.canvas .rt-mount .rt')
await win.keyboard.press('End')
await win.evaluate(() => { window.__keys = []; window.addEventListener('keydown', () => { const s = performance.now(); requestAnimationFrame(() => window.__keys.push(performance.now() - s)) }, true) })
await win.keyboard.type(' The quick brown fox jumps over the lazy dog.', { delay: 40 })
await win.waitForTimeout(200)
numbers.keyToFrameMs = stats(await win.evaluate(() => window.__keys))
t.ok(`typing: p95 key-to-frame ${numbers.keyToFrameMs.p95} ms (limit 100)`, numbers.keyToFrameMs.p95 < 100)
await win.keyboard.press('Escape')

numbers.domNodes = await win.evaluate(() => document.getElementsByTagName('*').length)
numbers.jsHeapMB = await win.evaluate(() => Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1e6))
await win.screenshot({ path: join(outputDir, 'large-deck.png') })
writeFileSync(join(outputDir, 'large-deck.json'), JSON.stringify(numbers, null, 2))
console.log('  numbers:', JSON.stringify(numbers))
t.equal('no page errors', s.errors.filter((e) => !/Failed to load resource/.test(e)), [])
await s.close()
// About 100 MB of pictures: not left behind.
rmSync(library, { recursive: true, force: true })
t.finish()

// A video that a trigger brings in (cleanup D7): it waits paused until the trigger plays, starts when its entrance
// is over (as a video brought in on a click does), and stops when the trigger closes again.
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checker, fixture, FORMAT, launchApp, launchBrowser } from './helpers.mjs'

const t = checker('trigger video')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const dir = join(library, 'Trigger video')
mkdirSync(join(dir, 'assets'), { recursive: true })
copyFileSync(fixture('clip.mp4'), join(dir, 'assets', 'clip.mp4'))
const deck = {
  schemaVersion: FORMAT,
  title: 'Trigger video',
  slides: [
    {
      id: 's1',
      components: [
        { id: 'btn', type: 'shape', name: 'Button', layout: { x: 100, y: 100, w: 300, h: 160 }, props: { shape: 'roundRect', fill: '#1f3a5f' } },
        { id: 'vid', type: 'video', layout: { x: 800, y: 300, w: 640, h: 360 }, props: { src: 'assets/clip.mp4', muted: true, loop: true } }
      ],
      beats: [],
      triggers: [{ id: 'tb', on: { click: 'btn' }, mode: 'toggle', items: [{ id: 'in', target: 'vid', clip: 'fade-in', at: 0, ms: 800 }] }]
    }
  ]
}
const file = join(dir, 'Trigger video.scistage')
writeFileSync(file, JSON.stringify(deck))

const s = await launchApp({}, { library, home: true, args: [file] })
const { win } = s
await win.waitForSelector('.thumb')
/** The checks, on a page that shows the deck: the app's show or the exported file. */
const run = async (page, name) => {
  const sel = '.presenter .stage .comp[data-id="vid"] video'
  const video = () => page.locator(sel).evaluate((v) => ({ paused: v.paused, time: v.currentTime }))
  const plays = () => page.waitForFunction((sel) => { const v = document.querySelector(sel); return v && !v.paused && v.currentTime > 0 }, sel, { timeout: 3000 }).then(() => true, () => false)
  await page.waitForSelector(sel, { state: 'attached' })
  await page.waitForFunction((sel) => (document.querySelector(sel)?.readyState ?? 0) >= 1, sel)
  await page.waitForTimeout(700)
  const before = await video()
  t.equal(`${name}, before the click: the video waits, paused at its start`, [before.paused, before.time], [true, 0])
  await page.locator('.presenter .stage > .comp[data-id="btn"]').click()
  await page.waitForTimeout(300)
  t.equal(`${name}, during its 0.8 s entrance: still paused`, (await video()).paused, true)
  t.ok(`${name}, after its entrance: it plays`, await plays())
  await page.locator('.presenter .stage > .comp[data-id="btn"]').click()
  await page.waitForTimeout(200)
  t.equal(`${name}, closing the trigger stops it`, (await video()).paused, true)
  await page.waitForTimeout(1200)
  await page.locator('.presenter .stage > .comp[data-id="btn"]').click()
  await page.waitForTimeout(300)
  const again = await video()
  t.equal(`${name}, opened again: from its start, paused during the entrance`, [again.paused, again.time], [true, 0])
  t.ok(`${name}, and then it plays again`, await plays())
}

await s.menu('present'); await win.waitForSelector('.presenter .stage')
await run(win, 'show')
await win.keyboard.press('Escape'); await win.waitForSelector('.presenter', { state: 'detached' })

// The exported file draws its slides with the same stage, so it waits the same way.
const html = join(mkdtempSync(join(tmpdir(), 'scistage-trigger-video-')), 'video.html')
await s.stubSave(html); await s.menu('exportHtml')
await win.waitForFunction(() => /Exported|Could not/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 30000 }).catch(() => undefined)
t.match('export: done', await s.status(), /^Exported/)
{
  const { browser, context } = await launchBrowser()
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(pathToFileURL(html).href); await page.waitForSelector('.presenter .stage')
  await run(page, 'exported file')
  t.equal('exported file: no errors', errors, [])
  await browser.close()
}
t.equal('no errors', s.errors, [])
await s.close()
t.finish()

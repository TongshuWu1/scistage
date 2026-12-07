// A video that a trigger brings in (cleanup D7): it waits paused until the trigger plays, starts when its entrance
// is over (as a video brought in on a click does), and stops when the trigger closes again.
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, fixture, FORMAT, launchApp } from './helpers.mjs'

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
await s.menu('present'); await win.waitForSelector('.presenter .stage .comp[data-id="vid"] video', { state: 'attached' })
const video = () => win.locator('.presenter .stage .comp[data-id="vid"] video').evaluate((v) => ({ paused: v.paused, time: v.currentTime, ready: v.readyState }))
await win.waitForFunction(() => (document.querySelector('.presenter .stage .comp[data-id="vid"] video')?.readyState ?? 0) >= 1)
await win.waitForTimeout(700)
const before = await video()
t.equal('before the click: the video waits, paused at its start', [before.paused, before.time], [true, 0])

await win.locator('.presenter .stage > .comp[data-id="btn"]').click()
await win.waitForTimeout(300)
t.equal('during its 0.8 s entrance: still paused', (await video()).paused, true)
t.ok('after its entrance: it plays', await win.waitForFunction(() => { const v = document.querySelector('.presenter .stage .comp[data-id="vid"] video'); return v && !v.paused && v.currentTime > 0 }, null, { timeout: 3000 }).then(() => true, () => false))

await win.locator('.presenter .stage > .comp[data-id="btn"]').click()
await win.waitForTimeout(200)
t.equal('closing the trigger stops it', (await video()).paused, true)
await win.waitForTimeout(1200)
await win.locator('.presenter .stage > .comp[data-id="btn"]').click()
await win.waitForTimeout(300)
const again = await video()
t.equal('opened again: from its start, paused during the entrance', [again.paused, again.time], [true, 0])
t.ok('and then it plays again', await win.waitForFunction(() => { const v = document.querySelector('.presenter .stage .comp[data-id="vid"] video'); return v && !v.paused }, null, { timeout: 3000 }).then(() => true, () => false))
t.equal('no errors', s.errors, [])
await s.close()
t.finish()

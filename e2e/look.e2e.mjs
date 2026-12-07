// The app's look (spec V): the interface is dark, always (an old choice of Light is ignored),
// and the gallery of shared components.
// Screenshots go to e2e/output/ for people to review; nothing fails on how they look.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp, outputDir } from './helpers.mjs'

const t = checker('look')
const userData = mkdtempSync(join(tmpdir(), 'scistage-look-'))
let s = await launchApp({}, { userData })
let { win } = s
const css = (selector, prop) => win.evaluate(([sel, p]) => getComputedStyle(document.querySelector(sel))[p], [selector, prop])
const settle = () => win.waitForTimeout(350)
// ---------- the interface is dark
t.equal('app background', await css('body', 'backgroundColor'), 'rgb(18, 20, 23)')
t.equal('bar background', await css('.topbar', 'backgroundColor'), 'rgb(27, 30, 35)')
t.equal('text colour', await css('.status', 'color'), 'rgb(162, 171, 183)')
t.equal('window background behind the page, so nothing flashes white at the start', await s.background(), '#121417')
t.equal('native menus, dialogs and the title bar are dark too', await s.app.evaluate(({ nativeTheme }) => nativeTheme.themeSource), 'dark')
t.equal('View has no Appearance choice', await s.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((i) => i.label === '&View').submenu.items.some((i) => i.label === 'Appearance')), false)
t.match('interface font is Inter', await css('body', 'fontFamily'), /^"?Inter Variable/)
t.ok('Inter is loaded from the app', await win.evaluate(async () => { await document.fonts.load('500 13px "Inter Variable"'); return [...document.fonts].some((f) => f.family.includes('Inter Variable') && f.status === 'loaded') }))
t.ok('Space Grotesk is loaded from the app', await win.evaluate(async () => { await document.fonts.load('700 15px "Space Grotesk"'); return [...document.fonts].some((f) => f.family.includes('Space Grotesk') && f.status === 'loaded') }))
t.equal('bars have their heights', [await css('.topbar', 'height'), await css('header.toolbar', 'height'), await css('.status', 'height')], ['46px', '44px', '26px'])
await win.locator('.thumb').nth(1).click(); await settle()
// The text format row shows only while text is being typed. Its room above the slide is always kept, so the slide never jumps.
const slideTop = async () => Math.round((await win.locator('.canvas-stage .stage').boundingBox()).y)
const topBefore = await slideTop()
t.equal('text format row: not shown while nothing is selected', await win.locator('.format-row').count(), 0)
await win.screenshot({ path: join(outputDir, 'look-editor-dark.png') })

// With a text box selected the mini toolbar appears, and the panel on the right is readable in dark.
await win.locator('main.canvas .comp.editable').nth(1).click(); await settle()
t.equal('selected text: the mini toolbar, and no format row yet', [await win.locator('.mini-toolbar').count(), await win.locator('.format-row').count()], [1, 0])
t.equal('selecting text does not move the slide', await slideTop(), topBefore)
await win.locator('main.canvas .comp.editable').nth(1).dblclick(); await settle()
t.equal('typing in text: the format row with its controls on, and no mini toolbar', [await win.locator('.format-row select').first().isDisabled(), await win.locator('.mini-toolbar').count()], [false, 0])
t.equal('opening the text does not move the slide', await slideTop(), topBefore)
await win.keyboard.press('Escape'); await settle()
await win.screenshot({ path: join(outputDir, 'look-editor-dark-text.png') })
// A right-click menu, with the keyboard: the first Down arrow marks the first command.
await win.locator('main.canvas .comp.editable').nth(1).click({ button: 'right' }); await win.waitForSelector('.context-menu [role=menuitem]')
await win.keyboard.press('ArrowDown')
t.equal('menu: Down arrow marks the first command', await win.locator('.context-menu [role=menuitem].active').count(), 1)
await win.screenshot({ path: join(outputDir, 'look-menu-dark.png') })
await win.keyboard.press('Escape')
t.equal('menu: Escape closes it', await win.locator('.context-menu').count(), 0)
// Every piece of text in the window must be readable on what is behind it (4.5 to 1).
const unreadable = () => win.evaluate(() => {
  const parse = (c) => { const m = c.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0]; return c.startsWith('color(srgb') ? [m[0] * 255, m[1] * 255, m[2] * 255, m[3] ?? 1] : [m[0], m[1], m[2], m[3] ?? 1] }
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
  const over = (top, under) => { const a = top[3]; return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1] }
  const backdrop = (el) => { const stack = []; for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c[3] > 0) { stack.push(c); if (c[3] === 1) break } } let bg = [255, 255, 255, 1]; for (const c of stack.reverse()) bg = over(c, bg); return bg }
  const bad = []
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement
    if (!n.textContent.trim() || !el || el.closest('.stage, .theme-preview, option')) continue // slide content and theme previews have their own colours
    if (el.closest(':disabled, [aria-disabled=true]')) continue // disabled controls may be fainter
    const st = getComputedStyle(el); const r = el.getBoundingClientRect()
    if (st.visibility === 'hidden' || r.width === 0 || Number(st.opacity) === 0) continue
    const bg = backdrop(el); const fg = over(parse(st.color), bg)
    const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a); const ratio = (hi + 0.05) / (lo + 0.05)
    if (ratio < 4.5) bad.push(`"${n.textContent.trim().slice(0, 24)}" ${ratio.toFixed(2)} in ${el.tagName.toLowerCase()}.${el.className}`)
  }
  return [...new Set(bad)].slice(0, 12)
})
t.equal('no unreadable text (object selected)', await unreadable(), [])
await win.locator('header.toolbar button', { hasText: 'Design' }).click(); await settle()
t.equal('no unreadable text (design panel)', await unreadable(), [])
await win.screenshot({ path: join(outputDir, 'look-editor-dark-design.png') })

await s.close()
// A settings file from the time when there was a light theme: the choice is ignored, the rest is kept.
writeFileSync(join(userData, 'settings.json'), JSON.stringify({ appearance: 'light', miniToolbar: false }))
s = await launchApp({}, { userData }); win = s.win
t.equal('an old choice of Light is ignored', [await css('body', 'backgroundColor'), await s.background(), await s.app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)], ['rgb(18, 20, 23)', '#121417', 'dark'])
t.equal('the other settings in that file still count', await s.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((i) => i.label === '&View').submenu.items.find((i) => i.label === 'Mini Toolbar').checked), false)

t.equal('no unreadable text', await unreadable(), [])
await win.locator('main.canvas .comp.editable').nth(0).click(); await settle()
t.equal('no unreadable text (object selected, after a restart)', await unreadable(), [])

// ---------- the audience screen is black
await win.keyboard.press('Escape'); await win.locator('.thumb').nth(0).click()
await s.menu('present'); await win.waitForSelector('.presenter'); await settle()
t.equal('slide show: black around the slide', await css('.presenter', 'backgroundColor'), 'rgb(0, 0, 0)')
await win.keyboard.press('Escape'); await win.waitForSelector('.presenter', { state: 'detached' })

// ---------- the gallery of shared components
// Other unseen windows may open meanwhile (the Home thumbnail is drawn in one), so the gallery is found by its address.
await s.app.evaluate(({ BrowserWindow }) => {
  const main = BrowserWindow.getAllWindows().find((w) => /index\.html$|^http[^?]*$/.test(w.webContents.getURL()))
  const g = new BrowserWindow({ width: 1500, height: 1000, webPreferences: main.webContents.getLastWebPreferences() })
  const url = new URL(main.webContents.getURL()); url.search = '?mode=gallery'
  void g.loadURL(url.toString())
})
let gallery
for (let i = 0; i < 100 && !gallery; i++) { gallery = s.app.windows().find((w) => w.url().includes('mode=gallery')); if (!gallery) await win.waitForTimeout(100) }
await gallery.waitForSelector('.gallery[data-ready=true]')
await gallery.evaluate(() => document.fonts.ready)
const boards = await gallery.evaluate(() => [...document.querySelectorAll('.g-board')].map((b) => ({ bg: getComputedStyle(b).backgroundColor, text: getComputedStyle(b).color, classes: [...new Set([...b.querySelectorAll('[class*="ui-"]')].flatMap((e) => [...e.classList].filter((c) => /^ui-[a-z]+$/.test(c))))].sort(), controls: b.querySelectorAll('button, input, select').length })))
t.equal('gallery: one board, dark', boards.map((b) => [b.bg, b.text]), [['rgb(27, 30, 35)', 'rgb(233, 236, 240)']])
t.equal('gallery shows every shared component', boards[0]?.classes, ['ui-banner', 'ui-btn', 'ui-check', 'ui-chip', 'ui-dialog', 'ui-field', 'ui-menu', 'ui-panel', 'ui-segmented', 'ui-select', 'ui-slider', 'ui-steppill', 'ui-swatch', 'ui-tabrail', 'ui-tabs', 'ui-thumb', 'ui-toast', 'ui-toggle', 'ui-tooltip'])
// The states the pointer causes are shown for real: a "hover" button differs from one at rest, a "focus" one has the ring.
const states = await gallery.evaluate(() => { const b = document.querySelector('.g-board'); const cells = [...b.querySelectorAll('.g-row')][0].querySelectorAll('.g-cell button'); return [...cells].map((x) => { const c = getComputedStyle(x); return [c.backgroundColor, c.outlineStyle, c.color] }) })
t.ok('gallery: hover differs from rest', states[0][0] !== states[1][0], JSON.stringify(states))
t.ok('gallery: pressed differs from hover', states[1][0] !== states[2][0])
t.equal('gallery: focus shows the ring', states[3][1], 'solid')
t.ok('gallery: disabled is greyed', states[4][2] !== states[0][2])
const size = await gallery.evaluate(() => { const g = document.querySelector('.gallery'); return { w: g.scrollWidth, h: g.scrollHeight } })
await s.app.evaluate(({ BrowserWindow }, h) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('mode=gallery'))?.setContentSize(1500, h), Math.min(size.h, 6000))
await gallery.setViewportSize({ width: 1500, height: Math.min(size.h, 6000) }).catch(() => undefined)
await gallery.waitForTimeout(300)
await gallery.screenshot({ path: join(outputDir, 'look-gallery.png') })
// The four states of the Properties dock that spec P asks to review.
const propStates = await gallery.evaluate(() => [...document.querySelectorAll('.g-board')].map((b) => [...b.querySelectorAll('.g-props figure')].map((f) => `${f.dataset.state}: ${f.querySelector('[role=tabpanel]')?.getAttribute('aria-label')}, ${f.querySelectorAll('.prop-row').length > 0}`)))
t.equal('gallery: four Properties states', propStates, [0].map(() => ['Shape, Object: Object, true', 'Shape, Style: Style, true', 'Text, Text: Text, true', 'Nothing selected, Slide: Slide, true']))
await gallery.locator('.g-board .g-props').screenshot({ path: join(outputDir, 'look-properties.png') })

t.equal('no errors in the editor', s.errors, [])
await s.close()
t.finish()

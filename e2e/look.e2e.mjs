// The app's look (spec V): Light, Dark and Match Windows from View > Appearance, the choice kept
// between starts, the slide unchanged by the app theme, and the gallery of shared components.
// Screenshots go to e2e/output/ for people to review; nothing fails on how they look.
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checker, launchApp, outputDir } from './helpers.mjs'

const t = checker('look')
const userData = mkdtempSync(join(tmpdir(), 'scistage-look-'))
let s = await launchApp({}, { userData })
let { win } = s
const theme = () => win.evaluate(() => document.documentElement.dataset.theme)
const css = (selector, prop) => win.evaluate(([sel, p]) => getComputedStyle(document.querySelector(sel))[p], [selector, prop])
const settle = () => win.waitForTimeout(350)
/**
 * The slide as drawn in the editor, without anything selected. The outermost 3 px are left out:
 * there the slide's edge blends with what is around it, which does change with the app theme.
 */
const stageShot = async () => {
  const b = await win.locator('.canvas-stage .stage').boundingBox()
  return (await win.screenshot({ clip: { x: Math.ceil(b.x) + 3, y: Math.ceil(b.y) + 3, width: Math.floor(b.width) - 7, height: Math.floor(b.height) - 7 } })).toString('base64')
}

// ---------- a first start is Light
t.equal('first start is light', await theme(), 'light')
t.equal('light: app background', await css('body', 'backgroundColor'), 'rgb(236, 238, 242)')
t.equal('light: bar background', await css('.topbar', 'backgroundColor'), 'rgb(255, 255, 255)')
t.match('interface font is Inter', await css('body', 'fontFamily'), /^"?Inter Variable/)
t.ok('Inter is loaded from the app', await win.evaluate(async () => { await document.fonts.load('500 13px "Inter Variable"'); return [...document.fonts].some((f) => f.family.includes('Inter Variable') && f.status === 'loaded') }))
t.ok('Space Grotesk is loaded from the app', await win.evaluate(async () => { await document.fonts.load('700 15px "Space Grotesk"'); return [...document.fonts].some((f) => f.family.includes('Space Grotesk') && f.status === 'loaded') }))
t.equal('bars have their heights', [await css('.topbar', 'height'), await css('header.toolbar', 'height'), await css('.status', 'height')], ['46px', '44px', '26px'])
await win.locator('.thumb').nth(1).click(); await settle()
// The text format row shows only while text is being typed. Its room above the slide is always kept, so the slide never jumps.
const slideTop = async () => Math.round((await win.locator('.canvas-stage .stage').boundingBox()).y)
const topBefore = await slideTop()
t.equal('text format row: not shown while nothing is selected', await win.locator('.format-row').count(), 0)
const lightSlide = await stageShot()
await win.screenshot({ path: join(outputDir, 'look-editor-light.png') })

// ---------- Dark
await s.clickMenu(['View', 'Appearance', 'Dark']); await settle()
t.equal('View > Appearance > Dark', await theme(), 'dark')
t.equal('dark: app background', await css('body', 'backgroundColor'), 'rgb(18, 20, 23)')
t.equal('dark: bar background', await css('.topbar', 'backgroundColor'), 'rgb(27, 30, 35)')
t.equal('dark: text colour', await css('.status', 'color'), 'rgb(162, 171, 183)')
t.equal('dark: window background behind the page', await s.background(), '#121417')
t.equal('native menus and dialogs follow', await s.app.evaluate(({ nativeTheme }) => nativeTheme.themeSource), 'dark')
t.equal('the menu shows which one is on', await s.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((i) => i.label === '&View').submenu.items.find((i) => i.label === 'Appearance').submenu.items.filter((i) => i.checked).map((i) => i.label)), ['Dark'])
const darkSlide = await stageShot()
if (darkSlide !== lightSlide) { writeFileSync(join(outputDir, 'look-slide-light.png'), Buffer.from(lightSlide, 'base64')); writeFileSync(join(outputDir, 'look-slide-dark.png'), Buffer.from(darkSlide, 'base64')) }
t.ok('the slide looks exactly the same in both themes', darkSlide === lightSlide, 'the two screenshots of the slide differ')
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
// Every piece of text in the window must be readable on what is behind it (4.5 to 1), in the theme shown.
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
t.equal('dark: no unreadable text (object selected)', await unreadable(), [])
await win.locator('header.toolbar button', { hasText: 'Design' }).click(); await settle()
t.equal('dark: no unreadable text (design panel)', await unreadable(), [])
await win.screenshot({ path: join(outputDir, 'look-editor-dark-design.png') })

// ---------- the choice is kept, and the next start is dark from the first moment
const settingsFile = join(userData, 'settings.json')
await win.waitForTimeout(300)
t.equal('settings file', existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, 'utf8')).appearance : null, 'dark')
await s.close()
s = await launchApp({}, { userData }); win = s.win
t.equal('next start is dark', await theme(), 'dark')
t.equal('next start: window background before the page draws', await s.background(), '#121417')

// ---------- Match Windows follows the system
await s.clickMenu(['View', 'Appearance', 'Match Windows']); await settle()
const systemDark = await s.app.evaluate(({ nativeTheme }) => nativeTheme.shouldUseDarkColors)
t.equal('Match Windows follows the system', await theme(), systemDark ? 'dark' : 'light')
t.equal('Match Windows hands the choice to the system', await s.app.evaluate(({ nativeTheme }) => nativeTheme.themeSource), 'system')
await s.clickMenu(['View', 'Appearance', 'Light']); await settle()
t.equal('back to Light', await theme(), 'light')
t.equal('light: no unreadable text', await unreadable(), [])
await win.locator('main.canvas .comp.editable').nth(0).click(); await settle()
t.equal('light: no unreadable text (object selected)', await unreadable(), [])
await win.screenshot({ path: join(outputDir, 'look-editor-light-text.png') })

// ---------- the presenter view follows the app theme, the audience screen stays black
await s.clickMenu(['View', 'Appearance', 'Dark']); await settle()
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
const boards = await gallery.evaluate(() => [...document.querySelectorAll('.g-board')].map((b) => ({ theme: b.dataset.board, bg: getComputedStyle(b).backgroundColor, text: getComputedStyle(b).color, classes: [...new Set([...b.querySelectorAll('[class*="ui-"]')].flatMap((e) => [...e.classList].filter((c) => /^ui-[a-z]+$/.test(c))))].sort(), controls: b.querySelectorAll('button, input, select').length })))
t.equal('gallery shows light and dark side by side', boards.map((b) => [b.theme, b.bg, b.text]), [['light', 'rgb(255, 255, 255)', 'rgb(26, 29, 35)'], ['dark', 'rgb(27, 30, 35)', 'rgb(233, 236, 240)']])
t.equal('gallery shows every shared component', boards[0]?.classes, ['ui-banner', 'ui-btn', 'ui-check', 'ui-chip', 'ui-dialog', 'ui-field', 'ui-menu', 'ui-panel', 'ui-segmented', 'ui-select', 'ui-slider', 'ui-steppill', 'ui-swatch', 'ui-tabrail', 'ui-tabs', 'ui-thumb', 'ui-toast', 'ui-toggle', 'ui-tooltip'])
t.equal('both boards show the same things', boards[1]?.classes.join() === boards[0]?.classes.join() && boards[1]?.controls === boards[0]?.controls, true)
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
// The four states of the Properties dock that spec P asks to review, in both themes.
const propStates = await gallery.evaluate(() => [...document.querySelectorAll('.g-board')].map((b) => [...b.querySelectorAll('.g-props figure')].map((f) => `${f.dataset.state}: ${f.querySelector('[role=tabpanel]')?.getAttribute('aria-label')}, ${f.querySelectorAll('.prop-row').length > 0}`)))
t.equal('gallery: four Properties states on each board', propStates, [0, 1].map(() => ['Shape, Object: Object, true', 'Shape, Style: Style, true', 'Text, Text: Text, true', 'Nothing selected, Slide: Slide, true']))
for (const theme of ['light', 'dark']) await gallery.locator(`.g-board[data-board="${theme}"] .g-props`).screenshot({ path: join(outputDir, `look-properties-${theme}.png`) })

t.equal('no errors in the editor', s.errors, [])
await s.close()
t.finish()

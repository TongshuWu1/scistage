// Exporting an imported HTML deck (spec I 9): the page is the deck itself, readable, and plays as a slide show.
// 1. The slides' markup in the page is what the editor draws (the guard against the two drifting apart).
// 2. One file and a folder, opened offline in a plain browser: structure, CSS in the author's form, navigation,
//    the deck's controls in their own shadow root, postMessage when framed.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checker, fixture, launchApp, launchBrowser, outputDir } from './helpers.mjs'

const t = checker('docexport')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const outDir = mkdtempSync(join(tmpdir(), 'scistage-docexport-'))
const dir = join(library, 'HTML deck')
mkdirSync(join(dir, 'assets'), { recursive: true })
const file = join(dir, 'HTML deck.scistage')
copyFileSync(fixture('html-deck.scistage'), file)
const deck = JSON.parse(readFileSync(file, 'utf8'))

// A low size limit, so the app asks each time: one file first, then a folder. The readable page is behind
// SCISTAGE_DOC_EXPORT until it plays click animations (I6 step 3c).
const s = await launchApp({ SCISTAGE_EXPORT_LIMIT_MB: '0.01', SCISTAGE_DOC_EXPORT: '1' }, { library, home: true })
const { win } = s
const wait = (ms) => win.waitForTimeout(ms)
await s.stubOpen([file])
await s.menu('open')
await win.waitForSelector('.thumb')

/**
 * A slide root's markup, made comparable (runs in the browser): parsed, whitespace-only text with a line break
 * dropped, attributes sorted, style text in the browser's own form, the player's own attributes left out, and
 * addresses of the deck's files compared by name (the editor serves them as asset://, the page as assets/ or blob:).
 */
const canon = (html) => {
  const tpl = document.createElement('template')
  tpl.innerHTML = html
  const SKIP = /^data-ss-(slide|current|hidden|poster)$/
  const out = (n) => {
    if (n.nodeType === 3) return /\n/.test(n.data) && n.data.trim() === '' ? '' : n.data
    if (n.nodeType === 8) return ''
    if (n.nodeType !== 1) return ''
    const attrs = [...n.attributes].filter((a) => !SKIP.test(a.name)).map((a) => {
      let v = a.value
      if (a.name === 'style') { const d = document.createElement('div'); d.style.cssText = v; v = d.style.cssText }
      if (/^(src|poster|href)$/.test(a.name)) v = v.replace(/^.*\//, '')
      return `${a.name}="${v}"`
    }).sort()
    const tag = n.tagName.toLowerCase()
    const kids = [...(n instanceof HTMLTemplateElement ? n.content : n).childNodes].map(out).join('')
    return `<${tag}${attrs.length ? ' ' + attrs.join(' ') : ''}>${kids}</${tag}>`
  }
  return [...tpl.content.childNodes].map(out).join('')
}

// ---------- 1. what the editor draws, slide by slide
const editorRoots = []
for (let i = 0; i < deck.slides.length; i++) {
  await win.locator('.thumb').nth(i).click(); await wait(400)
  editorRoots.push(await win.evaluate(() => {
    const sh = document.querySelector('main.canvas .html-host')?.shadowRoot
    const root = sh?.querySelector('[data-ss-root]')
    return root ? root.outerHTML : null
  }))
}
t.equal('the editor draws every slide with a root', editorRoots.filter(Boolean).length, deck.slides.length)

// ---------- 2. one file
const one = join(outDir, 'deck.html')
await s.stubMessageBox(1); await s.stubSave(one); await s.menu('exportHtml')
await win.waitForFunction(() => /Exported|Could not/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 30000 }).catch(() => undefined)
t.match('status after export', await s.status(), /^Exported one file/)
const page = existsSync(one) ? readFileSync(one, 'utf8') : ''
t.ok('it says SciStage wrote it, with a hash', /<meta name="generator" content="SciStage" \/>/.test(page) && /<meta name="scistage-hash" content="[0-9a-f]{16}" \/>/.test(page))
t.ok('the deck CSS is at the top, in the author\'s form', /<style id="ss-deck-css">[\s\S]*:root/.test(page) && !/<style id="ss-deck-css">[^<]*(ss-html|cq[wh]|--ss-rem)/.test(page))
const pageTop = page.slice(0, page.indexOf('id="ss-deck"'))
t.equal('one root per slide, in order', [...pageTop.matchAll(/data-ss-slide="([^"]+)"/g)].map((m) => m[1]), deck.slides.map((x) => x.id))
const ids = [...page.slice(0, page.indexOf('id="ss-deck"')).matchAll(/ id="([^"]+)"/g)].map((m) => m[1])
t.equal('no id is written twice', ids.filter((x, i) => ids.indexOf(x) !== i), [])
t.ok('the markup is indented, one block per line', /\n {4,}<div[^>]*data-ss-id="card-a"[^>]*>\n/.test(page))
t.ok('the deck JSON, then the player, at the bottom', page.indexOf('id="ss-deck"') > page.indexOf('data-ss-slide') && page.indexOf('id="ss-player"') > page.indexOf('id="ss-deck"'))
const hashBlock = /<script type="application\/json" id="ss-hashes">([^<]*)<\/script>/.exec(page)
const pageIds = [...new Set([...pageTop.matchAll(/ data-ss-id="([^"]+)"/g)].map((m) => m[1]))].sort()
t.equal('a hash for every element with an identity, next to the deck JSON', hashBlock ? Object.keys(JSON.parse(hashBlock[1])).sort() : null, pageIds)
t.ok('no asset:// address is left', !page.includes('asset://'))

const folder = mkdtempSync(join(outDir, 'as-folder-'))
await s.stubMessageBox(0); await s.stubOpen([folder]); await s.menu('exportHtml')
await win.waitForFunction(() => /Exported a folder|Could not/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 30000 }).catch(() => undefined)
t.match('status after folder export', await s.status(), /^Exported a folder/)
const folderPage = existsSync(join(folder, 'index.html')) ? readFileSync(join(folder, 'index.html'), 'utf8') : ''
t.ok('the folder\'s page is the same deck, with files beside it', folderPage.includes('id="ss-deck"') && existsSync(join(folder, 'fonts')) && !folderPage.includes('type="application/octet-stream"'))
t.equal('no errors in the editor', s.errors, [])
await s.close()

// ---------- 3. in a plain browser, offline
const { browser, context } = await launchBrowser()
const tab = await context.newPage()
await tab.setViewportSize({ width: 1440, height: 900 })
const errors = []
tab.on('console', (m) => { if (m.type() === 'error' && !/Content Security Policy|Failed to load resource/.test(m.text())) errors.push(m.text()) })
tab.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
await tab.goto(pathToFileURL(one).href)
await tab.waitForFunction(() => document.querySelector('ss-ui')?.shadowRoot?.querySelector('.sc-controls, .sc-line') !== null, null, { timeout: 10000 }).catch(() => undefined)
await tab.evaluate(() => document.fonts.ready)

const pageRoots = await tab.evaluate(() => [...document.querySelectorAll('[data-ss-root]')].map((r) => r.outerHTML))
const blank = await context.newPage() // no CSP there, so the comparison runs outside the page under test
const comparable = (list) => Promise.all(list.map((h) => blank.evaluate(canon, h ?? '')))
const [pageCanon, editorCanon] = [await comparable(pageRoots), await comparable(editorRoots)]
for (let i = 0; i < deck.slides.length; i++) t.equal(`slide ${i + 1}: the page's markup is what the editor draws`, pageCanon[i], editorCanon[i])
t.equal('the player took the indentation out again', await tab.evaluate(() => [...document.querySelectorAll('[data-ss-root]')].some((r) => /\n\s*</.test(r.innerHTML))), false)

const at = () => tab.evaluate(() => [document.documentElement.dataset.ssSlide, document.documentElement.dataset.ssStep, document.querySelector('[data-ss-current]')?.dataset.ssSlide])
t.equal('slide 1 shows, alone', await at(), ['1', '0', deck.slides[0].id])
t.equal('one root is drawn', await tab.evaluate(() => [...document.querySelectorAll('[data-ss-root]')].filter((r) => getComputedStyle(r).display !== 'none').length), 1)
t.equal('the frame is the page itself', await tab.evaluate(() => [document.documentElement.className.includes('ss-html'), document.body.className.includes('ss-body')]), [true, true])
t.ok('the slide fits the window', await tab.evaluate(() => { const r = document.querySelector('[data-ss-current]').getBoundingClientRect(); return r.width <= innerWidth + 1 && r.height <= innerHeight + 1 && r.width > innerWidth * 0.9 }))
t.ok('the deck CSS works in its container form', await tab.evaluate(() => !document.getElementById('ss-deck-css').textContent.includes(':root') && document.getElementById('ss-deck-css').textContent.includes('.ss-html')))
const controls = await tab.evaluate(() => { const sh = document.querySelector('ss-ui')?.shadowRoot; return sh ? [!!sh.querySelector('.sc-controls, .sc-line'), !!sh.querySelector('[aria-label="Speaker notes"]')] : null })
t.equal('the deck\'s controls are in their own shadow root, without a notes button', controls, [true, false])
await tab.mouse.move(700, 450); await tab.waitForTimeout(200)
await tab.screenshot({ path: join(outputDir, 'docexport-slide1.png') })
await tab.keyboard.press('ArrowRight'); await tab.waitForTimeout(200)
while ((await at())[0] === '1') { await tab.keyboard.press('ArrowRight'); await tab.waitForTimeout(100) }
t.equal('the arrow key goes on to slide 2', (await at())[2], deck.slides[1].id)
t.equal('the address follows', await tab.evaluate(() => location.hash), '#2')
await tab.mouse.move(700, 450); await tab.waitForTimeout(200)
await tab.screenshot({ path: join(outputDir, 'docexport-slide2.png') })
await tab.keyboard.press('Home'); await tab.waitForTimeout(200)
t.equal('Home goes back to slide 1', (await at())[0], '1')
t.equal('no errors in the page', errors, [])

// ---------- 4. framed, as the in-app show runs it (spec I 7.4)
const framer = join(outDir, 'framer.html')
writeFileSync(framer, `<!doctype html><iframe id="f" src="deck.html" style="width:1280px;height:720px;border:0"></iframe>`)
await tab.goto(pathToFileURL(framer).href)
const frame = await (await tab.waitForSelector('#f')).contentFrame()
await frame.waitForFunction(() => document.documentElement.dataset.ssSlide === '1')
await tab.evaluate(() => document.getElementById('f').contentWindow.postMessage({ type: 'goto', slide: 1, step: 0 }, '*'))
t.ok('framed: goto by postMessage', await frame.waitForFunction(() => document.documentElement.dataset.ssSlide === '2', null, { timeout: 3000 }).then(() => true).catch(() => false))
t.equal('framed: the show draws its own controls, so the page draws none', await frame.evaluate(() => !!document.querySelector('ss-ui')?.shadowRoot?.querySelector('.sc-controls, .sc-line')), false)

// ---------- 5. the folder, offline
await tab.goto(pathToFileURL(join(folder, 'index.html')).href)
await tab.waitForFunction(() => document.documentElement.dataset.ssSlide === '1', null, { timeout: 10000 }).catch(() => undefined)
const folderRoots = await tab.evaluate(() => [...document.querySelectorAll('[data-ss-root]')].map((r) => r.outerHTML))
t.equal('folder: the markup is what the editor draws', await comparable(folderRoots), editorCanon)
t.ok('folder: the deck\'s controls show', await tab.evaluate(() => !!document.querySelector('ss-ui')?.shadowRoot?.querySelector('.sc-controls, .sc-line')))
t.equal('folder: no errors in the page', errors, [])
await browser.close()

t.finish()

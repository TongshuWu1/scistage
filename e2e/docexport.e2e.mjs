// Exporting an imported HTML deck (spec I 9): the page is the deck itself, readable, and plays as a slide show.
// 1. The slides' markup in the page is what the editor draws (the guard against the two drifting apart).
// 2. One file and a folder, opened offline in a plain browser: structure, CSS in the author's form, navigation,
//    the deck's controls in their own shadow root, postMessage when framed.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createJiti } from 'jiti'
import { checker, fixture, launchApp, launchBrowser, outputDir, root } from './helpers.mjs'

const { unchangedExport } = await createJiti(import.meta.url).import('../src/core/playerDoc.ts')

const t = checker('docexport')
const library = mkdtempSync(join(tmpdir(), 'scistage-lib-'))
const outDir = mkdtempSync(join(tmpdir(), 'scistage-docexport-'))
const dir = join(library, 'HTML deck')
mkdirSync(join(dir, 'assets'), { recursive: true })
const file = join(dir, 'HTML deck.scistage')
// SciStage's own objects on an imported slide (step 4): a shape on slide 1 from the start; slide 2 has its own arrow on click 1.
const deck = JSON.parse(readFileSync(fixture('html-deck.scistage'), 'utf8'))
deck.slides[0].components.push({ id: 'note-1', type: 'shape', layout: { x: 1200, y: 80, w: 300, h: 120 }, props: { shape: 'roundRect', fill: '#1f3a5f', stroke: { color: '#5aa7ff', width: 4 }, content: [{ type: 'p', runs: [{ text: 'SciStage note' }] }], color: '#ffffff' } })
// …and an equation of SciStage's own (KaTeX in the layer, spec I 9 step 4).
deck.slides[0].components.push({ id: 'eq-1', type: 'latex', layout: { x: 1200, y: 260, w: 300, h: 120 }, props: { latex: '\\frac{a}{b} = \\sqrt{x}', fontSize: 48, color: '#ffffff' } })
writeFileSync(file, JSON.stringify(deck))

// The same deck with code, as an import of Tony's RL deck has: the code looks up ids the import took out of
// the frame (codeStubs: #parts, #count), adds what it makes to them and to a slide, and listens for keys on the
// document, which SciStage keeps for itself.
const codeDir = join(library, 'Deck with code')
mkdirSync(join(codeDir, 'assets'), { recursive: true })
const codeFile = join(codeDir, 'Deck with code.scistage')
const { SCHEMA_VERSION } = await createJiti(import.meta.url).import('../src/core/schema.ts')
const deckCode = [
  "const parts = document.getElementById('parts')",
  "const made = document.createElement('div'); made.id = 'code-made-part'; parts.appendChild(made)",
  "document.getElementById('count').textContent = '2'",
  // RL looks its frame up with querySelector too: the stub answers that as well.
  "document.querySelector('#prev').dataset.seen = 'yes'",
  "const card = document.querySelector('[data-ss-id=\"card-a\"]')",
  "const mark = document.createElement('span'); mark.id = 'code-made'; mark.textContent = ' (made by code)'; card.appendChild(mark)",
  "document.addEventListener('keydown', () => { window.deckKeys = (window.deckKeys || 0) + 1 })",
  "window.entered = []; scistage.onEnter((n) => window.entered.push(n))",
  // A canvas drawn as RL draws its demos: twice the pixels, a scaled context, drawn at load.
  "const cx = document.getElementById('cv-test').getContext('2d'); cx.setTransform(2, 0, 0, 2, 0, 0); cx.fillStyle = 'rgb(255, 0, 0)'; cx.fillRect(0, 0, 200, 100)",
  // One it draws only when its demo starts: blank at load, so it shows its poster.
  "document.getElementById('cv-later').getContext('2d').setTransform(2, 0, 0, 2, 0, 0)",
  // The deck has a font of its own: the code runs once it is ready (core/codeLoader), as a canvas drawn at load needs.
  "window.fontAtLoad = document.fonts.check('16px \"Deck Font\"')"
].join('\n')
const canvas = { id: 'cv-1', layout: { x: 0, y: 0, w: 200, h: 100 }, step: 0, rotation: 0, locked: false, hidden: false, html: { tag: 'canvas', id: 'cv-test', style: { width: '200px', height: '100px', display: 'block' } }, type: 'canvas', props: { poster: 'assets/photo.png', width: 400, height: 200 } }
const later = { ...canvas, id: 'cv-2', html: { ...canvas.html, id: 'cv-later' } }
const codeSlides = deck.slides.map((x, i) => (i === 0 ? { ...x, components: [...x.components, canvas, later] } : x))
copyFileSync(fixture('photo.png'), join(codeDir, 'assets', 'photo.png'))
// An external code file: a folder export opened from disk (file://) must run it too.
mkdirSync(join(codeDir, 'assets', 'code'), { recursive: true })
writeFileSync(join(codeDir, 'assets', 'code', 'extra.js'), "window.extraRan = (window.extraRan ?? 0) + 1")
copyFileSync(join(root, 'node_modules/katex/dist/fonts/KaTeX_Main-Regular.woff2'), join(codeDir, 'assets', 'deck-font.woff2'))
const deckFont = "@font-face { font-family: 'Deck Font'; src: url(assets/deck-font.woff2) format('woff2') }"
const codeStyles = { ...deck.styles, docCss: `${deck.styles.docCss ?? ''}\n${deckFont}` }
writeFileSync(codeFile, JSON.stringify({ ...deck, styles: codeStyles, slides: codeSlides, schemaVersion: SCHEMA_VERSION, title: 'Deck with code', code: [{ id: 'code-1', name: 'Inline script 1', text: deckCode }, { id: 'code-2', name: 'extra.js', file: 'assets/code/extra.js' }], codeStubs: ['parts', 'count', 'prev', 'next'] }))
for (const f of ['photo.png', 'clip.mp4']) if (existsSync(join(dir, 'assets', f))) copyFileSync(join(dir, 'assets', f), join(codeDir, 'assets', f))

// A low size limit, so the app asks each time: one file first, then a folder.
const s = await launchApp({ SCISTAGE_EXPORT_LIMIT_MB: '0.01' }, { library, home: true })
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
      if (/^(src|poster|href)$/.test(a.name)) {
        const named = /^data:[^;,]*;name=([^;,]+);base64,/.exec(v)
        v = (named ? decodeURIComponent(named[1]) : v).replace(/^.*\//, '')
      }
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
// SciStage's own object as the app's slide show draws it at the start of slide 1.
await win.locator('.thumb').nth(0).click(); await wait(300)
await s.menu('present'); await win.waitForSelector('.presenter .stage .comp[data-id="note-1"]')
const showNote = await win.locator('.presenter .stage .comp[data-id="note-1"]').evaluate((e) => e.outerHTML)
await win.keyboard.press('Escape'); await win.waitForSelector('.presenter', { state: 'detached' })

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
t.ok('folder: the layer points at one KaTeX stylesheet next to the page', existsSync(join(folder, 'assets', 'ss-katex.css')) && folderPage.includes('href="assets/ss-katex.css"'))
t.ok('the folder\'s page is the same deck, with files beside it', folderPage.includes('id="ss-deck"') && existsSync(join(folder, 'fonts')) && !folderPage.includes('type="application/octet-stream"'))
t.ok('one file with every file inline: the page reads as unchanged on re-import', !page.includes('type="application/octet-stream"') && unchangedExport(page))
t.equal('an edited page does not', unchangedExport(page.replace('data-ss-id="card-a"', 'data-ss-id="card-a" title="edited"')), false)

// The deck with code: one file and a folder.
await s.stubOpen([codeFile]); await s.menu('open')
await win.waitForFunction(() => document.title.includes('Deck with code') || !!document.querySelector('.thumb'), null, { timeout: 10000 }).catch(() => undefined)
await wait(800)
const codeOne = join(outDir, 'code.html')
await s.stubMessageBox(1); await s.stubSave(codeOne); await s.menu('exportHtml')
await win.waitForFunction(() => /Exported one|Could not/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 30000 }).catch(() => undefined)
const codePage = existsSync(codeOne) ? readFileSync(codeOne, 'utf8') : ''
const order = ['id="ss-player"', 'id="ss-runtime"', "getElementById('parts')"].map((x) => codePage.lastIndexOf(x))
t.ok('code deck: the runtime comes before the deck\'s code', order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1])))
t.ok('code deck: its code is written inert, for the player to run at its place in the boot', /<script type="text\/x-ss-code">[^<]*getElementById\('parts'\)/.test(codePage))
t.ok('code deck: its one file reads as unchanged too', unchangedExport(codePage))
const codeFolder = mkdtempSync(join(outDir, 'code-folder-'))
await s.stubMessageBox(0); await s.stubOpen([codeFolder]); await s.menu('exportHtml')
await win.waitForFunction(() => /Exported a folder/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 30000 }).catch(() => undefined)
const codeFolderPage = existsSync(join(codeFolder, 'index.html')) ? readFileSync(join(codeFolder, 'index.html'), 'utf8') : ''
t.ok('code deck: the folder\'s page has the runtime too', codeFolderPage.includes('id="ss-runtime"'))
t.equal('no errors in the editor', s.errors, [])
await s.close()

// ---------- 3. in a plain browser, offline
const { browser, context } = await launchBrowser()
const tab = await context.newPage()
await tab.setViewportSize({ width: 1440, height: 900 })
const errors = []
tab.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
tab.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
await tab.goto(pathToFileURL(one).href)
await tab.waitForFunction(() => document.querySelector('ss-ui')?.shadowRoot?.querySelector('.sc-controls, .sc-line') !== null, null, { timeout: 10000 }).catch(() => undefined)
await tab.evaluate(() => document.fonts.ready)

const pageRoots = await tab.evaluate(() => [...document.querySelectorAll('[data-ss-root]')].map((r) => r.outerHTML))
const blank = await context.newPage() // no CSP there, so the comparison runs outside the page under test
// ---------- SciStage's own objects (step 4): a layer over the slide, in a declarative shadow root
t.equal('KaTeX rules for the layer: one stylesheet, written in place once per layer that shows math', [...page.matchAll(/data:text\/css;name=assets%2Fss-katex\.css;base64,/g)].length, 1)
t.ok('the page has a layer of SciStage objects for slide 1, as a declarative shadow root', new RegExp(`<ss-layer data-ss-layer="${deck.slides[0].id}">\\s*<template shadowrootmode="open">[\\s\\S]*data-ss-id="note-1"`).test(page))
{
  const noScript = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1600, height: 900 } })
  const ns = await noScript.newPage()
  await ns.goto(pathToFileURL(one).href)
  const drawn = await ns.evaluate(() => {
    const layer = document.querySelector('ss-layer')?.shadowRoot
    const note = layer?.querySelector('[data-ss-id="note-1"]')
    if (!note) return null
    const r = note.getBoundingClientRect()
    const eq = layer.querySelector('[data-ss-id="eq-1"] .katex-html')
    const line = layer.querySelector('[data-ss-id="eq-1"] .frac-line')
    return { text: note.textContent, w: Math.round(r.width), h: Math.round(r.height), shown: getComputedStyle(note).visibility, html: note.outerHTML, arrow: !!document.querySelectorAll('ss-layer')[1]?.shadowRoot?.querySelector('[data-ss-id="arrow-2"]'), math: eq ? [getComputedStyle(eq.querySelector('.mord') ?? eq).fontFamily.includes('KaTeX'), !!line && line.getBoundingClientRect().height > 0 && getComputedStyle(line).borderBottomStyle === 'solid'] : null }
  })
  t.equal('without script: the equation is typeset by KaTeX (its fonts and rules reach the layer)', drawn?.math, [true, true])
  t.equal('without script: the shape is drawn at its start, the arrow (click 1) is not yet', drawn && [drawn.text, drawn.w, drawn.h, drawn.shown, drawn.arrow], ['SciStage note', 300, 120, 'visible', false])
  const [mine, theirs] = await Promise.all([blank.evaluate(canon, drawn?.html ?? ''), blank.evaluate(canon, showNote)])
  // The show measures text that shrinks to fit (--rt-scale, 1 when it fits); the page's markup leaves that to the stylesheet's default.
  t.equal("SciStage's own object: the page's markup is what the app's show draws", mine.replace(/ data-ss-id="note-1"/, ''), theirs.replace(/ --rt-scale: 1;/, ''))
  await noScript.close()
}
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

// The layer with script: drawn live by the show's own stage, over the slide, only on its slide.
await tab.keyboard.press('Home'); await tab.waitForTimeout(300)
const noteBox = () => tab.evaluate(() => {
  const f = document.querySelector('[data-ss-current]').closest('.ss-frame').getBoundingClientRect()
  const n = document.querySelector('ss-layer[data-ss-current]')?.shadowRoot?.querySelector('.comp[data-id="note-1"]')
  if (!n) return null
  const r = n.getBoundingClientRect(); const k = 1600 / f.width
  return [r.x - f.x, r.y - f.y, r.width, r.height].map((v) => Math.round(v * k))
})
t.equal('with script: the shape sits where SciStage put it, over the slide', await noteBox(), [1200, 80, 300, 120])
t.ok('with script: the equation is typeset in the live layer too', await tab.evaluate(() => { const l = document.querySelector('ss-layer[data-ss-current]')?.shadowRoot?.querySelector('.comp[data-id="eq-1"] .frac-line'); return !!l && getComputedStyle(l).borderBottomStyle === 'solid' && l.getBoundingClientRect().width > 10 }))
await tab.mouse.move(700, 450); await tab.waitForTimeout(150)
await tab.screenshot({ path: join(outputDir, 'docexport-own-objects-slide1.png') })
await tab.keyboard.press('ArrowRight'); await tab.waitForTimeout(150)
while ((await at())[0] === '1') { await tab.keyboard.press('ArrowRight'); await tab.waitForTimeout(100) }
const arrow = () => tab.evaluate(() => !!document.querySelector('ss-layer[data-ss-current]')?.shadowRoot?.querySelector('.comp[data-id="arrow-2"]'))
t.equal("slide 2: its own arrow is not there at the start, and slide 1's layer is not shown", [await arrow(), await tab.evaluate(() => document.querySelectorAll('ss-layer[data-ss-current]').length)], [false, 1])
await tab.keyboard.press('ArrowRight'); await tab.waitForTimeout(400)
t.equal('slide 2, click 1: the arrow comes in', [await at(), await arrow()], [['2', '1', deck.slides[1].id], true])
await tab.screenshot({ path: join(outputDir, 'docexport-own-objects.png') })
await tab.keyboard.press('Home'); await tab.waitForTimeout(200)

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

// ---------- 6. the deck's code runs in the page (spec I 7.2): no errors, what it makes is there, navigation is SciStage's
for (const [name, url] of [['one file', pathToFileURL(codeOne).href], ['folder', pathToFileURL(join(codeFolder, 'index.html')).href]]) {
  const codeErrors = []
  const warn = []
  const p = await context.newPage()
  await p.setViewportSize({ width: 1440, height: 900 })
  p.on('pageerror', (e) => codeErrors.push(e.message))
  p.on('console', (m) => { if (m.type() === 'error') codeErrors.push(m.text()); if (m.type() === 'warning') warn.push(m.text()) })
  await p.goto(url)
  await p.waitForFunction(() => document.documentElement.dataset.ssSlide === '1', null, { timeout: 10000 }).catch(() => undefined)
  await p.waitForTimeout(300)
  t.equal(`${name}: no errors from the deck's code`, codeErrors, [])
  t.equal(`${name}: what the code made is there (in a slide, and in stubs found by getElementById or querySelector('#id'))`, await p.evaluate(() => [document.getElementById('code-made')?.closest('[data-ss-root]')?.dataset.ssSlide ?? null, !!document.getElementById('code-made-part'), document.getElementById('count')?.textContent ?? null, document.getElementById('prev')?.dataset.seen ?? null]), [deck.slides.find((x) => JSON.stringify(x).includes('"card-a"')).id, true, '2', 'yes'])
  // What the code drew stays: no poster is painted over it afterwards (RL's demos showed their posters at twice the size).
  t.equal(`${name}: the canvas shows what the code drew`, await p.evaluate(() => { const c = document.getElementById('cv-test'); const x = c.getContext('2d'); return [[5, 5], [395, 195], [200, 100]].map(([a, b]) => [...x.getImageData(a, b, 1, 1).data].join()) }), ['255,0,0,255', '255,0,0,255', '255,0,0,255'])
  // Pixels can only be read back in the one file: in the folder, opened from file://, a poster taints the canvas.
  if (name === 'one file') t.equal(`${name}: a canvas the code has not drawn yet shows its poster, filling it`, await p.evaluate(async () => {
    const c = document.getElementById('cv-later')
    const img = new Image(); img.src = c.dataset.ssPoster ?? c.getAttribute('data-ss-poster'); await img.decode()
    const ref = document.createElement('canvas'); ref.width = c.width; ref.height = c.height
    ref.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
    const at = (cv, a, b) => [...cv.getContext('2d').getImageData(a, b, 1, 1).data]
    return [[20, 20], [200, 100], [380, 180]].every(([a, b]) => at(c, a, b).every((v, i) => Math.abs(v - at(ref, a, b)[i]) <= 2))
  }), true)
  await p.keyboard.press('ArrowRight'); await p.waitForTimeout(150)
  for (let i = 0; i < 10 && (await p.evaluate(() => document.documentElement.dataset.ssSlide)) === '1'; i++) { await p.keyboard.press('ArrowRight'); await p.waitForTimeout(100) }
  t.equal(`${name}: the arrow keys still move the show`, await p.evaluate(() => document.documentElement.dataset.ssSlide), '2')
  t.equal(`${name}: its external code file ran, once (from disk too)`, await p.evaluate(() => window.extraRan ?? 0), 1)
  t.equal(`${name}: the deck's font was ready when its code ran`, await p.evaluate(() => window.fontAtLoad), true)
  t.equal(`${name}: the deck's own key listener on the document is never called, and it hears ss:enter`, await p.evaluate(() => [window.deckKeys ?? 0, window.entered]), [0, [0, 1]])
  await p.keyboard.press('Home'); await p.waitForTimeout(150)
  for (let i = 0; i < 10 && (await p.evaluate(() => document.documentElement.dataset.ssSlide)) === '1'; i++) { await p.mouse.click(700, 450); await p.waitForTimeout(150) }
  t.equal(`${name}: a click still moves the show`, await p.evaluate(() => document.documentElement.dataset.ssSlide), '2')
  t.equal(`${name}: nothing was reported missing`, warn.filter((w) => /Deck code/.test(w)), [])
  await p.close()
}
await browser.close()

t.finish()

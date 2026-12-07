import { describe, expect, it } from 'vitest'
import { buildPlayerDocument, embeddedDeckJson, identityAttrs, unchangedExport } from '@core/playerDoc'
import { parseDeck, type Deck } from '@core/schema'
import { htmlDeck } from './htmlFixture'
import { authorCss } from '@core/css'
import { fontFaceFamilies, runsAsCode } from '@core/codeLoader'

const slides = (deck: Deck): { id: string; markup: string }[] =>
  deck.slides.map((s, i) => ({ id: s.id, markup: `<section class="slide" data-ss-root=""><h2 data-ss-id="t${i}">Slide ${i + 1}</h2><p data-ss-id="p${i}">a <b>b</b></p></section>` }))

describe('the exported page of an imported deck (spec I 9)', () => {
  const deck: Deck = {
    ...htmlDeck,
    frames: [{ id: 'f', chain: [{ tag: 'html', classes: ['dark'] }, { tag: 'body', attrs: { 'data-x': '1' } }, { tag: 'div', id: 'app' }, { tag: 'div', id: 'stage' }] }],
    slides: htmlDeck.slides.map((s) => ({ ...s, frame: 'f' })),
    code: [
      { id: 'c1', name: 'deck.js', file: 'assets/code/deck.js' },
      { id: 'c2', name: 'mod', text: 'import x from "./x.js"; if (a < b) {} // </script>', type: 'module' },
      { id: 'c3', name: 'data', text: '{"n": 1}', type: 'application/json', elementId: 'data' }
    ]
  }
  const page = buildPlayerDocument({ deck, slides: slides(deck), player: 'console.log("player")', runtime: 'window.__rt = 1' })

  it('writes the deck\'s own structure: <html>, <body>, one frame chain, every slide root inside it', () => {
    expect(page).toMatch(/<html class="dark" lang="en">/)
    expect(page).toMatch(/<body data-x="1">/)
    expect(page.match(/id="app"/g)).toHaveLength(1)
    const stage = page.indexOf('id="stage"')
    expect(stage).toBeGreaterThan(page.indexOf('id="app"'))
    expect(page.indexOf('data-ss-id="t0"')).toBeGreaterThan(stage)
    expect(page.indexOf('data-ss-id="t1"')).toBeGreaterThan(page.indexOf('data-ss-id="t0"'))
  })
  it('is indented, one block element per line', () => {
    expect(page).toMatch(/\n {4}<div id="stage" data-ss-frame="">\n {6}<section class="slide" data-ss-root="">\n {8}<h2 data-ss-id="t0">Slide 1<\/h2>\n {8}<p data-ss-id="p0">a <b>b<\/b><\/p>/)
  })
  it('has the deck CSS at the top in the author\'s form, and the theme colours after it', () => {
    const head = page.slice(0, page.indexOf('</head>'))
    expect(head).toMatch(/<style id="ss-deck-css">[\s\S]*:root\s*\{/)
    expect(head).not.toMatch(/ss-html|ss-body|cq[wh]|--ss-rem/)
    expect(head.indexOf('id="ss-theme"')).toBeGreaterThan(head.indexOf('id="ss-deck-css"'))
  })
  it('puts the JSON, the player, the runtime and then the deck code at the bottom, in order', () => {
    const at = (s: string): number => page.indexOf(s)
    expect(at('id="ss-deck"')).toBeLessThan(at('id="ss-player"'))
    expect(at('id="ss-player"')).toBeLessThan(at('id="ss-runtime"'))
    expect(at('id="ss-runtime"')).toBeLessThan(at('src="assets/code/deck.js"'))
    // Running code is written inert: the player runs it at its place in the boot (docs/export-load-order.md).
    expect(page).toContain('<script type="text/x-ss-code" src="assets/code/deck.js" crossorigin></script>')
    expect(page).toContain('<script type="text/x-ss-code" data-ss-type="module">import x from "./x.js"; if (a < b) {} // <\\/script></script>')
    expect(page).toContain('<script type="application/json" id="data">{"n": 1}</script>')
    expect(at('assets/code/deck.js')).toBeLessThan(at('data-ss-type="module">import'))
    expect(at('data-ss-type="module">import')).toBeLessThan(at('id="data"'))
  })
  it('carries the deck, which reads back as the same deck', () => {
    const r = parseDeck(embeddedDeckJson(page)!)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.deck).toEqual(parseDeck(JSON.stringify(deck)).ok && (parseDeck(JSON.stringify(deck)) as { deck: Deck }).deck)
  })
  it('knows whether the page was edited since it was written', () => {
    expect(unchangedExport(page)).toBe(true)
    expect(unchangedExport(page.replace('Slide 1</h2>', 'Slide one</h2>'))).toBe(false)
    expect(unchangedExport(page.replace(':root', ':root '))).toBe(false)
    expect(unchangedExport(page.replace(/\n/g, '\r\n'))).toBe(true)
    expect(unchangedExport('<html></html>')).toBe(false)
  })
  it('one file: code inline, pictures streamed in at the mark, and the hash still holds', () => {
    const one = buildPlayerDocument({ deck, slides: slides(deck), player: 'p()', codeText: { 'assets/code/deck.js': 'go()' }, assetsMark: true })
    expect(one).toContain('<script type="text/x-ss-code" data-ss-file="assets/code/deck.js">go()</script>')
    expect(one).not.toContain('src="assets/code/deck.js"')
    expect(unchangedExport(one)).toBe(true)
    const blocks = '<script type="application/octet-stream" data-asset="assets/a.png" data-mime="image/png">AAAA</script><script type="application/octet-stream" data-asset="assets/b.mp4" data-mime="video/mp4">BBBB</script>'
    const written = one.replace('<!--ss-assets-->', blocks)
    expect(unchangedExport(written)).toBe(true)
    expect(unchangedExport(written.replace('Slide 2<', 'Slide two<'))).toBe(false)
  })
  it('writes identities safely, inline styles in the author\'s units', () => {
    expect(identityAttrs({ id: 'a"b', classes: ['x', 'y'], attrs: { 'data-n': '<1>', hidden: '' }, style: { width: '10cqw', 'font-size': 'calc(2 * var(--ss-rem))' } })).toBe(' id="a&quot;b" class="x y" data-n="&lt;1>" hidden style="width: 10vw; font-size: 2rem"')
  })
})

describe('element hashes (ss-hashes, spec I 9)', () => {
  it('survive the page: indenting, then parsing as the importer does', async () => {
    const { Window } = await import('happy-dom')
    const { elementHashes, indentHtml } = await import('@core/htmlOut')
    const markup =
      '<section data-ss-root="" data-ss-slide="s1" data-ss-id="root"><div class="row" data-ss-id="row"><div class="card" data-ss-id="a"><h3 data-ss-id="a-h">Scale <b>up</b></h3><p data-ss-id="a-p">10^130 possible</p></div><pre data-ss-id="code">  x\n    y</pre><svg data-ss-id="pic" viewBox="0 0 2 2"><g><rect width="1" height="1"></rect></g></svg></div><table data-ss-id="t"><tbody><tr><td>1</td></tr></tbody></table></section>'
    const win = new Window()
    const tpl = win.document.createElement('template')
    tpl.innerHTML = markup
    const before = elementHashes(tpl.content as unknown as ParentNode)
    expect(Object.keys(before).sort()).toEqual(['a', 'a-h', 'a-p', 'code', 'pic', 'root', 'row', 't'])
    const page = `<!doctype html><html><body>\n  ${indentHtml(markup)}\n</body></html>`
    expect(page).toContain('\n') // it was indented
    const parsed = new win.DOMParser().parseFromString(page, 'text/html')
    expect(elementHashes(parsed as unknown as ParentNode)).toEqual(before)
    // An edit by hand changes the hash of that element and the ones around it, not of its neighbours.
    const edited = new win.DOMParser().parseFromString(page.replace('10^130 possible', '10^130 sequences'), 'text/html')
    const after = elementHashes(edited as unknown as ParentNode)
    expect(Object.keys(after).filter((k) => after[k] !== before[k]).sort()).toEqual(['a', 'a-p', 'root', 'row'])
  })
  it('are written next to the deck JSON, inside the page hash', () => {
    const page = buildPlayerDocument({ deck: htmlDeck, slides: htmlDeck.slides.map((s, i) => ({ id: s.id, markup: `<div data-ss-root="" data-ss-slide="${s.id}"></div>`, hashes: { [`x${i}`]: 'abc' } })) })
    const m = /<script type="application\/json" id="ss-deck">[\s\S]*?<\/script>\n?\s*<script type="application\/json" id="ss-hashes">([^<]*)<\/script>/.exec(page)
    expect(m).not.toBeNull()
    expect(Object.keys(JSON.parse(m![1]!))).toContain('x0')
    expect(unchangedExport(page)).toBe(true)
    expect(unchangedExport(page.replace('"abc"', '"abd"'))).toBe(false)
  })
})

describe('what the page writes as it is (round trip, spec I 9)', () => {
  it('never indents inside pre, svg, style or script: they survive byte for byte', () => {
    const pre = '<pre data-ss-id="code">def f(x):\n    return x\n</pre>'
    const svg = '<svg data-ss-id="pic" viewBox="0 0 10 10">\n<g>\n<rect width="1" height="1"></rect>\n</g>\n</svg>'
    const script = 'const t = `line one\n  line two\nline three`\nconsole.log(t)'
    const deck: Deck = { ...htmlDeck, code: [{ id: 'c1', name: 'inline.js', text: script }] }
    const page = buildPlayerDocument({ deck, slides: deck.slides.map((s, i) => ({ id: s.id, markup: `<section data-ss-root="" data-ss-slide="${s.id}"><div><p>a</p>${i === 0 ? pre + svg : ''}</div></section>` })) })
    expect(page).toContain(pre)
    expect(page).toContain(svg)
    expect(page).toContain(`>${script}</script>`)
    // The deck CSS too: its lines are not shifted.
    expect(page).toContain(`<style id="ss-deck-css">\n${authorCss(htmlDeck.styles!.css)}\n</style>`)
  })
})

describe('what the deck code made (spec I 9)', () => {
  it('is in the page as written (the player takes it out right before the code runs)', () => {
    const p = buildPlayerDocument({ deck: { ...htmlDeck, code: [{ id: 'c1', name: 'a.js', text: 'make()' }] }, slides: htmlDeck.slides.map((s) => ({ id: s.id, markup: `<section data-ss-root="" data-ss-slide="${s.id}"><p data-ss-id="m" data-ss-made-by-code>made</p></section>` })) })
    expect(p).toContain('<p data-ss-id="m" data-ss-made-by-code>made</p>')
    expect(p).not.toContain('ss-before-code')
  })
})

describe('one-file pages: files written in place as named data: URLs', () => {
  it('in markup and CSS, with the hash taken over the addresses', async () => {
    const { assetDataUrl, canonicalAssets } = await import('@core/playerDoc')
    const deck: Deck = { ...htmlDeck, styles: { ...htmlDeck.styles!, css: `${htmlDeck.styles!.css}\n.bg { background: url("assets/bg.png") }` } }
    const markup = (id: string) => `<section data-ss-root="" data-ss-slide="${id}"><img data-ss-id="i" src="assets/mark.svg" alt=""><div data-ss-id="d" style="background:url(&quot;assets/bg.png&quot;)"></div></section>`
    const used: string[] = []
    const page = buildPlayerDocument({ deck, slides: deck.slides.map((s) => ({ id: s.id, markup: markup(s.id) })), inlineAsset: (src) => (used.push(src), assetDataUrl(src, src.endsWith('.svg') ? 'image/svg+xml' : 'image/png', 'QUJD')) })
    expect(page).toContain('src="data:image/svg+xml;name=assets%2Fmark.svg;base64,QUJD"')
    expect(page).toContain('url(&quot;data:image/png;name=assets%2Fbg.png;base64,QUJD&quot;)')
    expect(page).toContain('url("data:image/png;name=assets%2Fbg.png;base64,QUJD")')
    expect(page).not.toMatch(/(src="|url\(&quot;|url\(")assets\//)
    expect(new Set(used)).toEqual(new Set(['assets/mark.svg', 'assets/bg.png']))
    expect(canonicalAssets(page)).toContain('src="assets/mark.svg"')
    expect(unchangedExport(page)).toBe(true)
    expect(unchangedExport(page.replace('base64,QUJD"', 'base64,QUJE"'))).toBe(true) // the file's bytes are not part of the hash
    expect(unchangedExport(page.replace('alt=""', 'alt="x"'))).toBe(false)
  })
})

describe('deck code in the page (core/codeLoader)', () => {
  const code: Deck['code'] = [
    { id: 'c1', name: 'deck.js', file: 'assets/code/deck.js' },
    { id: 'c2', name: 'mod', text: 'go()', type: 'module' },
    { id: 'c3', name: 'data', text: '{"n": 1}', type: 'application/json', elementId: 'data' },
    { id: 'c4', name: 'classic', text: 'x()', type: 'text/javascript' }
  ]
  const page = buildPlayerDocument({ deck: { ...htmlDeck, code }, slides: slides(htmlDeck) })

  it('writes running scripts inert, keeping their real type, and data blocks as they are', () => {
    expect(page).toContain('<script type="text/x-ss-code" src="assets/code/deck.js" crossorigin></script>')
    expect(page).toContain('<script type="text/x-ss-code" data-ss-type="module">go()</script>')
    expect(page).toContain('<script type="text/x-ss-code" data-ss-type="text/javascript">x()</script>')
    expect(page).toContain('<script type="application/json" id="data">{"n": 1}</script>')
  })

  it('finds families and running types', () => {
    expect(fontFaceFamilies('@font-face{font-family:"A B";src:url(x)} @font-face { src: url(y); font-family: C }')).toEqual(['A B', 'C'])
    expect([undefined, 'module', 'text/javascript', 'application/ecmascript', 'application/json', 'text/x-template'].map(runsAsCode)).toEqual([true, true, true, true, false, false])
  })
})

describe("SciStage's own objects in a layer (step 4)", () => {
  it('are hashed inside the declarative shadow root, which markup parsing leaves as template content', async () => {
    const { Window } = await import('happy-dom')
    const { elementHashes, indentHtml } = await import('@core/htmlOut')
    const markup = '<section data-ss-root="" data-ss-slide="s1"><p data-ss-id="p">x</p></section><ss-layer data-ss-layer="s1"><template shadowrootmode="open"><style>.comp{position:absolute}</style><div class="stage"><div data-id="n" data-ss-id="n" class="comp type-shape"><svg width="2" height="2"></svg></div></div></template></ss-layer>'
    const win = new Window()
    const tpl = win.document.createElement('template')
    tpl.innerHTML = markup
    const before = elementHashes(tpl.content as unknown as ParentNode)
    expect(Object.keys(before).sort()).toEqual(['n', 'p'])
    const indented = indentHtml(markup)
    expect(indented).toContain('<template shadowrootmode="open"><style>') // the layer's inside is written as it is
    const parsed = new win.DOMParser().parseFromString(`<!doctype html><html><body>${indented}</body></html>`, 'text/html')
    expect(elementHashes(parsed as unknown as ParentNode)).toEqual(before)
  })
})

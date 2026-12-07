import { describe, expect, it } from 'vitest'
import { buildPlayerDocument, embeddedDeckJson, identityAttrs, unchangedExport } from '@core/playerDoc'
import { parseDeck, type Deck } from '@core/schema'
import { htmlDeck } from './htmlFixture'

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
    expect(page).toContain('<script src="assets/code/deck.js" crossorigin></script>')
    expect(page).toContain('<script type="module">import x from "./x.js"; if (a < b) {} // <\\/script></script>')
    expect(page).toContain('<script type="application/json" id="data">{"n": 1}</script>')
    expect(at('assets/code/deck.js')).toBeLessThan(at('type="module">import'))
    expect(at('type="module">import')).toBeLessThan(at('id="data"'))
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
    expect(one).toContain('<script data-ss-file="assets/code/deck.js">go()</script>')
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

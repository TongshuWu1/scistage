import { describe, expect, it } from 'vitest'
import { colorVariables, deckFonts, identityOf, mapCapturedDeck, parseStyle, styledMarkTags } from '../src/core/htmlImport'
import { comparePixels, sideBySide, type Bitmap } from '../src/core/pixels'
import type { CapturedDeck, CapturedElement, CapturedElementNode, CapturedNode } from '../src/core/htmlCapture'
import { SCHEMA_VERSION, type Component } from '../src/core/schema'

// ---- a tiny captured deck builder ------------------------------------------------------

const INLINE = new Set(['span', 'b', 'strong', 'i', 'em', 'a', 'small', 'code', 'sub', 'sup', 'u', 's', 'del', 'br', 'img'])

interface Spec {
  tag: string
  attrs?: Record<string, string>
  kids?: (Spec | string)[]
  display?: string
  madeByCode?: boolean
}
const h = (tag: string, attrs: Record<string, string> = {}, ...kids: (Spec | string)[]): Spec => ({ tag, attrs, kids })

/** Turn specs into a slide tree plus the element list the mapper reads display and boxes from. */
function slideOf(kids: (Spec | string)[], rootAttrs: Record<string, string> = { class: 'slide' }): { tree: CapturedElementNode; elements: CapturedElement[] } {
  const elements: CapturedElement[] = []
  const build = (s: Spec, path: string, depth: number): CapturedElementNode => {
    let i = 0
    const children: CapturedNode[] = (s.kids ?? []).map((k) => (typeof k === 'string' ? k : build(k, path === '' ? String(i++) : `${path}/${i++}`, depth + 1)))
    elements.push({
      path,
      tag: s.tag,
      display: s.display ?? (INLINE.has(s.tag) ? 'inline' : s.tag === 'li' ? 'list-item' : 'block'),
      position: 'static',
      visibility: 'visible',
      opacity: 1,
      fontSize: 20,
      fontWeight: s.tag === 'b' || s.tag === 'strong' || /^h\d$/.test(s.tag) ? 700 : 400,
      color: 'rgb(0, 0, 0)',
      x: 10 * depth,
      y: 10 * elements.length,
      w: 400,
      h: 30,
      ...(s.madeByCode ? { madeByCode: true } : {})
    })
    return { tag: s.tag, path, attrs: s.attrs ?? {}, children }
  }
  const tree = build({ tag: 'section', attrs: rootAttrs, kids }, '', 0)
  return { tree, elements }
}

function deckOf(slides: (Spec | string)[][], css = '', doc = ''): CapturedDeck {
  return {
    format: 'scistage-captured-deck',
    version: 1,
    source: { file: 'deck.html', title: 'Test deck', how: 'generic:SECTION.slide', driven: 'Space' },
    size: { width: 1600, height: 900 },
    responsive: true,
    rem: 16,
    frames: [[{ tag: 'html', classes: [], attrs: {} }, { tag: 'body', classes: [], attrs: {} }]],
    slides: slides.map((kids, index) => {
      const { tree, elements } = slideOf(kids)
      return { index, html: '', tree, tag: 'section', display: 'block', box: { x: 0, y: 0, w: 1600, h: 900 }, frame: 0, steps: [], elements, notes: '', screenshot: '', posters: [] }
    }),
    css: { slide: css, doc },
    scripts: [],
    resources: [],
    report: { slides: slides.length, steps: 0, slidesWithoutSteps: [], elements: 0, madeByCode: 0, canvases: 0, videos: 0, iframes: 0, resources: { copied: 0, failed: [] }, stylesheets: { read: 0, fetched: [], failed: [] }, scripts: 0, notes: 0, pageErrors: [], seconds: 1 }
  } as unknown as CapturedDeck
}

const one = (kids: (Spec | string)[], css = ''): Component[] => mapCapturedDeck(deckOf([kids], css)).deck.slides[0]!.components
const words = (c: Component): string => (c.type === 'text' ? c.props.content.map((p) => p.runs.map((r) => ('text' in r ? r.text : '')).join('')).join('|') : '')

// ---- small helpers -----------------------------------------------------------------------

describe('parseStyle', () => {
  it('splits declarations, keeping semicolons inside brackets and quotes', () => {
    expect(parseStyle('color: red; background: url("a;b.png"); --x: calc(1px + 2px)')).toEqual({ color: 'red', background: 'url("a;b.png")', '--x': 'calc(1px + 2px)' })
  })
  it('drops what the model refuses and returns nothing for nothing', () => {
    expect(parseStyle('not a style; color: a{b}; 9x: red')).toBeUndefined()
    expect(parseStyle('')).toBeUndefined()
  })
})

describe('identityOf', () => {
  it('keeps classes, id, data-/aria- attributes and the style, never handlers', () => {
    const id = identityOf({ tag: 'div', attrs: { class: 'card  hl', id: 'x', 'data-k': '1', onclick: 'go()', style: 'color: red' } })
    expect(id).toMatchObject({ tag: 'div', classes: ['card', 'hl'], id: 'x', attrs: { 'data-k': '1' }, style: { color: 'red' } })
    expect(JSON.stringify(id)).not.toContain('onclick')
  })
})

describe('styledMarkTags', () => {
  it('finds b, i and del named by a selector, not class names that look like them', () => {
    expect([...styledMarkTags('.but b { font: 600 12px mono } .b { x: y } i.note{}')].sort()).toEqual(['b', 'i'])
    expect(styledMarkTags('.x { color: red } @media (min-width: 1px) { .y { } }').size).toBe(0)
  })
})

describe('colorVariables', () => {
  it('offers colour variables on the frame root as theme colours', () => {
    const vars = colorVariables('.ss-html { --accent: #c0392b; --gap: 12px; --title-ink: rgb(1, 2, 3) } .other { --nope: #fff }')
    expect(vars).toEqual([
      { name: 'accent', label: 'Accent', value: '#c0392b', cssVar: '--accent' },
      { name: 'title-ink', label: 'Title ink', value: 'rgb(1, 2, 3)', cssVar: '--title-ink' }
    ])
  })
})

describe('deckFonts', () => {
  it('lists one face per family, weight and style, preferring the file with basic Latin', () => {
    const css = [
      '@font-face { font-family: "Serif X"; font-weight: 400 700; src: url("assets/cyr.woff2"); unicode-range: U+400-45F }',
      '@font-face { font-family: "Serif X"; font-weight: 400 700; src: url("assets/latin.woff2"); unicode-range: U+0000-00FF, U+0131 }',
      '@font-face { font-family: Mono; font-style: italic; src: url(assets/mono.woff2) }',
      '@font-face { font-family: Lost; src: url("https://example.com/x.woff2") }'
    ].join('\n')
    expect(deckFonts(css)).toEqual([
      { family: 'Serif X', weight: '400 700', style: 'normal', file: 'assets/latin.woff2' },
      { family: 'Mono', weight: '400', style: 'italic', file: 'assets/mono.woff2' }
    ])
  })
})

// ---- classification (6.5) ----------------------------------------------------------------

describe('mapCapturedDeck', () => {
  it('makes a deck in the current format with the slide root, frame and notes', () => {
    const d = deckOf([[h('h1', {}, 'Hello')]])
    d.slides[0]!.notes = 'Say hi'
    const { deck, report } = mapCapturedDeck(d)
    expect(deck.schemaVersion).toBe(SCHEMA_VERSION)
    expect(deck.slides[0]).toMatchObject({ id: 'slide-1', notes: 'Say hi', frame: 'f1', root: { html: { tag: 'section', classes: ['slide'] }, arrange: 'flow', box: { w: 1600, h: 900 } } })
    expect(deck.frames![0]!.chain.map((f) => f.tag)).toEqual(['html', 'body'])
    expect(report.objects).toEqual({ text: 1 })
  })

  it("keeps the deck's own code in order, with stubs for the ids the import left out (spec I3)", () => {
    const d = deckOf([[h('h1', {}, 'Hello')]])
    d.scripts = [{ file: 'assets/reveal.js', src: 'file:///x/reveal.js' }, { file: 'assets/chart.umd.js', src: 'file:///x/chart.umd.js' }, { file: null, text: 'draw()' }]
    d.removedIds = ['prev', 'progress']
    const { deck, report } = mapCapturedDeck(d)
    expect(deck.code).toEqual([
      { id: 'code-1', name: 'chart.umd.js', file: 'assets/chart.umd.js' },
      { id: 'code-2', name: 'Inline script 1', text: 'draw()' }
    ])
    expect(deck.codeStubs).toEqual(['prev', 'progress'])
    expect(report.code).toEqual({ kept: 2, data: 0, dropped: [{ name: 'reveal.js', why: 'reveal.js, the presentation framework' }] })
  })
  it('a data block stays with the code that reads it; data alone is no code', () => {
    const d = deckOf([[h('h1', {}, 'Hello')]])
    d.scripts = [{ file: null, text: '[1,2]', type: 'application/json', id: 'pts' }, { file: null, text: 'plot()' }]
    const a = mapCapturedDeck(d)
    expect(a.deck.code?.map((c) => [c.name, c.type ?? null, c.elementId ?? null])).toEqual([['Data #pts', 'application/json', 'pts'], ['Inline script 1', null, null]])
    expect(a.report.code).toMatchObject({ kept: 1, data: 1 })
    d.scripts = [d.scripts[0]!]
    expect(mapCapturedDeck(d).deck.code).toBeUndefined()
  })
  it('a deck whose scripts were all replaced has no code, so its show draws as usual', () => {
    const d = deckOf([[h('h1', {}, 'Hello')]])
    d.scripts = [{ file: 'assets/reveal.js', src: 'file:///x/reveal.js' }]
    d.removedIds = ['controls']
    const { deck } = mapCapturedDeck(d)
    expect([deck.code, deck.codeStubs]).toEqual([undefined, undefined])
  })

  it('turns headings and paragraphs into text, with plain marks, links and styled spans', () => {
    const [h1, p] = one([h('h1', {}, 'Title'), h('p', { class: 'lead' }, 'A ', h('b', {}, 'bold'), ' and ', h('a', { href: 'https://x.org' }, 'link'), ' and ', h('span', { class: 'hl' }, 'marked'), '.')])
    expect([h1!.type, words(h1!)]).toEqual(['text', 'Title'])
    expect(p!.html).toMatchObject({ tag: 'p', classes: ['lead'] })
    const runs = p!.type === 'text' ? p!.props.content[0]!.runs : []
    expect(runs.find((r) => 'text' in r && r.text === 'bold')).toMatchObject({ bold: true })
    expect(runs.find((r) => 'text' in r && r.text === 'link')).toMatchObject({ link: 'https://x.org' })
    expect(runs.find((r) => 'text' in r && r.text === 'marked')).toMatchObject({ span: { tag: 'span', classes: ['hl'] } })
  })

  it('keeps a b the deck styles by name as a b, so the rule still reaches it', () => {
    const [p] = one([h('p', {}, 'a ', h('b', {}, 'TABLE'))], '.ss-body p b { font-family: monospace }')
    const run = p!.type === 'text' ? p!.props.content[0]!.runs.find((r) => 'text' in r && r.text === 'TABLE') : undefined
    expect(run).toMatchObject({ span: { tag: 'b' } })
    expect(run).not.toHaveProperty('bold')
  })

  it('turns a list into list paragraphs that keep each item’s classes', () => {
    const [ul] = one([h('ul', { class: 'clean' }, h('li', { class: 'done' }, 'One'), h('li', {}, 'Two'))])
    expect(ul!.type).toBe('text')
    if (ul!.type !== 'text') return
    expect(ul!.props.content.map((p) => p.list)).toEqual(['bullet', 'bullet'])
    expect(ul!.props.content[0]!.html).toMatchObject({ tag: 'li', classes: ['done'] })
    expect(words(ul!)).toBe('One|Two')
  })

  it('makes a flex row with several children a flow group', () => {
    const [row] = one([{ ...h('div', { class: 'row' }, h('span', {}, 'a'), h('span', {}, 'b')), display: 'flex' }])
    expect(row!.type).toBe('group')
    if (row!.type !== 'group') return
    expect(row!.props?.arrange).toBe('flow')
    expect(row!.children.map((c) => c.html?.tag)).toEqual(['span', 'span'])
  })

  it('makes pictures from copied files, and keeps other addresses as HTML', () => {
    const [mine, remote] = one([h('img', { src: 'assets/a.png', alt: 'A' }), h('img', { src: 'https://x.org/b.png' })])
    expect(mine).toMatchObject({ type: 'image', props: { src: 'assets/a.png' } })
    expect(remote!.type).toBe('html')
  })

  it('keeps what code made, mixed text and boxes, and nested styled spans as HTML blocks', () => {
    const comps = one([
      { ...h('p', { class: 'by-code' }, 'made'), madeByCode: true },
      h('div', {}, 'bare words', h('div', {}, 'a box')),
      h('p', {}, h('span', { class: 'a' }, h('span', { class: 'b' }, 'deep')))
    ])
    expect(comps.map((c) => c.type)).toEqual(['html', 'html', 'html'])
    expect(comps[0]!.html?.classes).toEqual(['by-code'])
    expect(comps[0]!.html?.attrs?.['data-ss-made-by-code']).toBe('')
    expect(comps[1]!.html?.attrs?.['data-ss-made-by-code']).toBeUndefined()
  })

  it('keeps an empty box drawn by its CSS', () => {
    const [bar] = one([h('div', { class: 'bar' })])
    expect(bar).toMatchObject({ type: 'html', html: { classes: ['bar'] } })
  })

  it('reads a canvas poster as a canvas object', () => {
    const [cv] = one([h('img', { src: 'assets/poster-1.png', 'data-ss-poster': 'canvas', 'data-ss-canvas': '800x400' })])
    expect(cv).toMatchObject({ type: 'canvas', props: { poster: 'assets/poster-1.png', width: 800, height: 400 } })
  })

  it('draws a video it could not copy as its picture, in a div that keeps the video’s place', () => {
    const [v] = one([h('img', { src: 'assets/poster-1.png', 'data-ss-poster': 'video', class: 'clip', style: 'position: absolute; left: 10px; width: 300px' })])
    expect(v).toMatchObject({ type: 'html', props: { code: '', poster: 'assets/poster-1.png' }, html: { tag: 'div', classes: ['clip'], attrs: { 'data-ss-kept': 'img' }, style: { position: 'absolute', left: '10px', width: '300px' } } })
  })

  it('takes colour variables and fonts into the deck', () => {
    const d = deckOf([[h('p', {}, 'x')]], '.ss-html { --accent: #123456 }', '@font-face { font-family: A; src: url(assets/a.woff2) }')
    const { deck } = mapCapturedDeck(d)
    expect(deck.theme.extra).toEqual([{ name: 'accent', label: 'Accent', value: '#123456', cssVar: '--accent' }])
    expect(deck.fonts).toEqual([{ family: 'A', weight: '400', style: 'normal', file: 'assets/a.woff2' }])
    expect(deck.styles).toMatchObject({ css: '.ss-html { --accent: #123456 }', rem: 16 })
  })
})

// ---- the pixel check (6.3 step 8) ---------------------------------------------------------

const solid = (width: number, height: number, v: number): Bitmap => ({ width, height, data: new Uint8Array(width * height * 4).fill(v) })

describe('mapCapturedDeck: RL slide 25 text', () => {
  it('keeps no-break, en and em spaces, folding only HTML white space', () => {
    const [c] = one([h('p', {}, 'a \n  b\u00a0c\u2002d\u2003e')])
    expect(words(c!)).toBe('a b\u00a0c\u2002d\u2003e')
  })

  it('keeps a paragraph with nested sub/superscript as HTML, and says why', () => {
    // max_{a_0 … a_{H−1}} from RL slide 25.
    const para = h('p', {}, 'max', h('sub', {}, h('i', {}, 'a'), h('sub', {}, '0'), '…', h('i', {}, 'a'), h('sub', {}, h('i', {}, 'H'), '−1')), ' Σ')
    const { deck, report } = mapCapturedDeck(deckOf([[para]]))
    expect(deck.slides[0]!.components.map((c) => c.type)).toEqual(['html'])
    expect(report.htmlBecause).toEqual({ 'nested sub/superscript': 1 })
  })

  it('still maps a single level of sub and superscript as text', () => {
    const [c] = one([h('p', {}, 's', h('sub', {}, 'i'), ' x', h('sup', {}, '2'))])
    expect(c!.type).toBe('text')
  })
})

describe('comparePixels', () => {
  it('finds nothing between equal pictures, and ignores differences under the tolerance', () => {
    expect(comparePixels(solid(40, 40, 100), solid(40, 40, 100))).toEqual({ differs: 0, boxes: [] })
    expect(comparePixels(solid(40, 40, 100), solid(40, 40, 130)).differs).toBe(0)
  })

  it('measures the share that differs and outlines it', () => {
    const a = solid(64, 64, 0)
    const b = solid(64, 64, 0)
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) b.data.fill(255, (y * 64 + x) * 4, (y * 64 + x) * 4 + 3)
    const d = comparePixels(a, b)
    expect(d.differs).toBeCloseTo(64 / (64 * 64))
    expect(d.boxes).toHaveLength(1)
    expect(d.boxes[0]).toMatchObject({ x: 0, y: 0 })
  })

  it('counts a size mismatch as completely different', () => {
    expect(comparePixels(solid(10, 10, 0), solid(12, 10, 0)).differs).toBe(1)
  })
})

describe('sideBySide', () => {
  it('puts both pictures next to each other with a gap', () => {
    const out = sideBySide(solid(20, 10, 0), solid(20, 12, 0), [])
    expect([out.width, out.height, out.data.length]).toEqual([56, 12, 56 * 12 * 4])
  })
})

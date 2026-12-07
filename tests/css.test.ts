import { describe, expect, it } from 'vitest'
import { authorCss, authorSelector, mediaMatches, originalUnits, parseCss, rewriteDeckCss, rewriteSelector, rewriteUnits, ruleDecls, selectorReachesFrame, serializeCss, setRule, setVar, varValue, type CssNode, type Decl } from '@core/css'
import { htmlDeckCss, rewrittenCss } from './htmlFixture'

const size = { width: 1600, height: 900 }
const rw = (css: string): string => rewriteDeckCss(css, { size }).css

describe('rule 1: selectors', () => {
  it('turns :root, html and body into the frame elements', () => {
    expect(rewriteSelector(':root')).toBe('.ss-html')
    expect(rewriteSelector('html')).toBe('.ss-html')
    expect(rewriteSelector('body')).toBe('.ss-body')
    expect(rewriteSelector('html, body')).toBe('.ss-html, .ss-body')
    expect(rewriteSelector('body.dark > main')).toBe('.ss-body.dark > main')
    expect(rewriteSelector('html[data-theme=dark] body .x')).toBe('.ss-html[data-theme=dark] .ss-body .x')
    expect(rewriteSelector(':is(html) .y')).toBe(':is(.ss-html) .y')
  })
  it('leaves classes, ids, attributes and longer names that contain the word alone', () => {
    expect(rewriteSelector('.body')).toBe('.body')
    expect(rewriteSelector('.card .body p')).toBe('.card .body p')
    expect(rewriteSelector('#html')).toBe('#html')
    expect(rewriteSelector('[data-part=body]')).toBe('[data-part=body]')
    expect(rewriteSelector('[title="html body"]')).toBe('[title="html body"]')
    expect(rewriteSelector('bodyguard')).toBe('bodyguard')
    expect(rewriteSelector('x-body')).toBe('x-body')
  })
})

describe('rule 2: units', () => {
  it('turns window units into container units', () => {
    expect(rewriteUnits('100vw')).toBe('100cqw')
    expect(rewriteUnits('calc(100vh - 2px)')).toBe('calc(100cqh - 2px)')
    expect(rewriteUnits('clamp(1rem, 2.5vw, 3rem)')).toBe('clamp(calc(1 * var(--ss-rem)), 2.5cqw, calc(3 * var(--ss-rem)))')
    expect(rewriteUnits('50dvh 10svh 5lvh 3vmin 4vmax')).toBe('50cqh 10cqh 5cqh 3cqmin 4cqmax')
    expect(rewriteUnits('-2vw')).toBe('-2cqw')
  })
  it('rewrites rem with whole, decimal and leading-dot numbers', () => {
    expect(rewriteUnits('2.25rem')).toBe('calc(2.25 * var(--ss-rem))')
    expect(rewriteUnits('.5rem')).toBe('calc(.5 * var(--ss-rem))')
    expect(rewriteUnits('0.25rem')).toBe('calc(0.25 * var(--ss-rem))')
    expect(rewriteUnits('padding: .25rem 1rem')).toBe('padding: calc(.25 * var(--ss-rem)) calc(1 * var(--ss-rem))')
    expect(rewriteUnits('-0.5rem')).toBe('calc(-0.5 * var(--ss-rem))')
    expect(rewriteUnits('1.2rem/1.4 serif')).toBe('calc(1.2 * var(--ss-rem))/1.4 serif')
  })
  it('does not touch names, strings or addresses', () => {
    expect(rewriteUnits('h1vw')).toBe('h1vw')
    expect(rewriteUnits('"2rem"')).toBe('"2rem"')
    expect(rewriteUnits('url(img-10vw.png)')).toBe('url(img-10vw.png)')
    expect(rewriteUnits('2em 3px 10%')).toBe('2em 3px 10%')
    expect(rewriteUnits('var(--gap-2rem)')).toBe('var(--gap-2rem)')
  })
})

describe('rule 3: media queries decided at the import size', () => {
  it('keeps the rules of a size query that matches, and drops those of one that does not', () => {
    const css = '@media (max-width: 800px) { .a { color: red } }\n@media (min-width: 1200px) { .b { color: blue } }\n.c { color: green }'
    const out = rw(css)
    expect(out).not.toContain('.a')
    expect(out).toContain('.b { color: blue }')
    expect(out).not.toContain('@media')
    expect(out.indexOf('.b')).toBeLessThan(out.indexOf('.c'))
  })
  it('reads lists, and, orientation, aspect ratio and range syntax', () => {
    expect(mediaMatches('screen and (max-width: 800px), (max-height: 600px)', size)).toBe(false)
    expect(mediaMatches('screen and (max-width: 800px), (max-height: 1000px)', size)).toBe(true)
    expect(mediaMatches('(orientation: landscape)', size)).toBe(true)
    expect(mediaMatches('(orientation: portrait)', size)).toBe(false)
    expect(mediaMatches('(min-aspect-ratio: 16/9)', size)).toBe(true)
    expect(mediaMatches('(min-aspect-ratio: 2/1)', size)).toBe(false)
    expect(mediaMatches('(width >= 1600px)', size)).toBe(true)
    expect(mediaMatches('(1000px < width < 1500px)', size)).toBe(false)
    expect(mediaMatches('(min-width: 60em)', size)).toBe(true)
    expect(mediaMatches('print and (min-width: 10px)', size)).toBe(false)
    expect(mediaMatches('not screen and (max-width: 800px)', size)).toBe(true)
  })
  it('keeps queries that do not depend on size, with their units rewritten', () => {
    const out = rw('@media (prefers-reduced-motion: reduce) { .x { width: 10vw } }\n@media print { .y { display: none } }')
    expect(out).toContain('@media (prefers-reduced-motion: reduce) {\n  .x { width: 10cqw }\n}')
    expect(out).toContain('@media print')
  })
  it('does not let a broken-looking query swallow the rest of the sheet', () => {
    const out = rw('@media screen and (max-width: 900px) { .a { x: 1 } }\n.after { color: red }')
    expect(out).toContain('.after { color: red }')
  })
})

describe('rule 4 and 5: fonts, @property and @import', () => {
  it('moves @font-face and @property to the document, with addresses resolved against the stylesheet', () => {
    const r = rewriteDeckCss('@font-face { font-family: X; src: url("fonts/x.woff2") format("woff2") }\n@property --p { syntax: "<length>"; inherits: false; initial-value: 0px }\n.a { font-family: X }', {
      size,
      resolveUrl: (u) => `assets/${u.split('/').pop()}`
    })
    expect(r.css).not.toContain('@font-face')
    expect(r.css).not.toContain('@property')
    expect(r.docCss).toContain('url("assets/x.woff2")')
    expect(r.docCss).toContain('@property --p')
    expect(r.urls).toContain('assets/x.woff2')
  })
  it('lists @import addresses and resolves url() in rules', () => {
    const r = rewriteDeckCss('@import url("https://fonts.example/a.css");\n@import "b.css";\n.bg { background: url(img/bg.png) }', { size, resolveUrl: (u) => `assets/${u.split('/').pop()}` })
    expect(r.imports).toEqual(['https://fonts.example/a.css', 'b.css'])
    expect(r.css).toContain('.bg { background: url("assets/bg.png") }')
    expect(r.css).not.toContain('@import')
  })
  it('leaves data: URLs as they are', () => {
    const r = rewriteDeckCss('.a { background: url("data:image/svg+xml;utf8,<svg/>") }', { size })
    expect(r.css).toContain('data:image/svg+xml;utf8,<svg/>')
    expect(r.urls).toEqual([])
  })
})

describe('rule 7: order and readability', () => {
  it('keeps the order of rules, one per line, without comments', () => {
    const out = rw('/* head */ .a{color:red}.b{color:blue}\n\n\n.c   {  margin : 0 ; }')
    expect(out).toBe('.a { color: red }\n.b { color: blue }\n.c { margin: 0 }\n')
  })
  it('keeps keyframes, supports, layers and nested rules', () => {
    const out = rw('@keyframes spin { from { transform: rotate(0) } to { transform: rotate(360deg); left: 10vw } }\n@supports (display: grid) { .g { display: grid } }\n@layer base { .l { color: red } }\n.n { color: red; &:hover { color: blue } }')
    expect(out).toContain('@keyframes spin {\n  from { transform: rotate(0) }\n  to { transform: rotate(360deg); left: 10cqw }\n}')
    expect(out).toContain('@supports (display: grid) {\n  .g { display: grid }\n}')
    expect(out).toContain('@layer base {')
    expect(out).toContain('.n { color: red;\n  &:hover { color: blue }\n}')
  })
  it('keeps !important and strings with braces', () => {
    const out = rw('.q::before { content: "{ ; }" !important }')
    expect(out).toBe('.q::before { content: "{ ; }" !important }\n')
  })
  it('reads back what it writes', () => {
    const once = rw('.a { color: red }\n@media print { .b { color: blue } }')
    expect(serializeCss(parseCss(once))).toBe(once)
  })
})

describe('edits', () => {
  const css = '.ss-html { --accent: #c0392b; --bg: white }\n.title { font-size: 40px; color: var(--accent) }\n.title { font-weight: 700 }\n'
  it('setRule changes the last rule with that selector, removes with null, and adds a rule when there is none', () => {
    const a = setRule(css, '.title', { 'font-size': '48px', 'font-weight': null })
    expect(ruleDecls(a, '.title')).toEqual([{ prop: 'font-size', value: '48px', important: false }])
    expect(a).toContain('.title { font-size: 40px; color: var(--accent) }')
    const b = setRule(css, '.title', { color: 'red' })
    expect(ruleDecls(b, '.title')).toEqual([
      { prop: 'font-weight', value: '700', important: false },
      { prop: 'color', value: 'red', important: false }
    ])
    const c = setRule(css, 'li.done', { opacity: '0.5' })
    expect(c.trim().endsWith('li.done { opacity: 0.5 }')).toBe(true)
  })
  it('setVar changes a variable where the deck sets it, or adds it to the frame root', () => {
    expect(varValue(setVar(css, '--accent', '#2266cc'), '--accent')).toBe('#2266cc')
    expect(varValue(setVar(css, '--new', '4px'), '--new')).toBe('4px')
    expect(varValue(setVar(css, '--bg', null), '--bg')).toBe(null)
  })
  it('knows which selectors would style the frame', () => {
    const frames = [{ tag: 'html' }, { tag: 'body', classes: ['reveal-viewport'] }, { tag: 'div', classes: ['reveal'] }, { tag: 'div', classes: ['slides'] }]
    expect(selectorReachesFrame('.ss-body', frames)).toBe(true)
    expect(selectorReachesFrame('.reveal', frames)).toBe(true)
    expect(selectorReachesFrame('div.slides', frames)).toBe(true)
    expect(selectorReachesFrame('*', frames)).toBe(true)
    expect(selectorReachesFrame('.reveal .slides section h2', frames)).toBe(false)
    expect(selectorReachesFrame('.title, li.done', frames)).toBe(false)
    expect(selectorReachesFrame('.title, .slides', frames)).toBe(true)
  })
})

describe('rule 2 reversed: the units the author wrote (spec I 4, class styles)', () => {
  it('reads container units and --ss-rem back as vw/vh/rem', () => {
    expect(originalUnits('100cqw')).toBe('100vw')
    expect(originalUnits('calc(100cqh - 2px)')).toBe('calc(100vh - 2px)')
    expect(originalUnits('clamp(calc(1 * var(--ss-rem)), 2.5cqw, calc(3 * var(--ss-rem)))')).toBe('clamp(1rem, 2.5vw, 3rem)')
    expect(originalUnits('3cqmin 4cqmax -2cqw')).toBe('3vmin 4vmax -2vw')
    expect(originalUnits('calc(.25 * var(--ss-rem)) calc(1 * var(--ss-rem))')).toBe('.25rem 1rem')
  })
  it('leaves strings, urls, names and a person\'s own calc() alone', () => {
    expect(originalUnits('"100cqw" url(a-2cqh.png) x2cqw')).toBe('"100cqw" url(a-2cqh.png) x2cqw')
    expect(originalUnits('calc(2 * var(--gap))')).toBe('calc(2 * var(--gap))')
  })
  it('round trip: showing then saving a value leaves the stored text unchanged', () => {
    const values = ['100vw', 'calc(100vh - 2px)', 'clamp(1rem, 2.5vw, 3rem)', '3vmin 4vmax', '.25rem 1rem', '-2vw', '2.25rem', '0 0 1.5rem rgba(0, 0, 0, .3)']
    for (const v of values) {
      expect(originalUnits(rewriteUnits(v))).toBe(v)
      expect(rewriteUnits(originalUnits(rewriteUnits(v)))).toBe(rewriteUnits(v))
    }
  })
  it('round trip over every declaration of the fixture deck\'s stylesheet', () => {
    const all = (nodes: CssNode[]): Decl[] => nodes.flatMap((n) => [...n.decls, ...all(n.rules)])
    const original = all(parseCss(htmlDeckCss))
    for (const d of original) expect(originalUnits(rewriteUnits(d.value))).toBe(d.value)
    const stored = all(parseCss(rewrittenCss()))
    for (const d of stored) expect(rewriteUnits(originalUnits(d.value))).toBe(d.value)
    expect(stored.some((d) => d.value.includes('cqh') || d.value.includes('cqw'))).toBe(true)
    expect(stored.some((d) => d.value.includes('--ss-rem'))).toBe(true)
    expect(original.length).toBeGreaterThan(20)
  })
})

describe('the stored stylesheet back in the author\'s form (spec I 9)', () => {
  it('turns the frame selectors back into :root and body', () => {
    expect(authorSelector('.ss-html')).toBe(':root')
    expect(authorSelector('.ss-body.dark > main')).toBe('body.dark > main')
    expect(authorSelector('.ss-html[data-theme=dark] .ss-body .x')).toBe(':root[data-theme=dark] body .x')
    expect(authorSelector('.ss-html, .ss-body')).toBe(':root, body')
    expect(authorSelector('.ss-html-like, [title=".ss-body"]')).toBe('.ss-html-like, [title=".ss-body"]')
    expect(rewriteSelector(authorSelector('.ss-body.dark > main'))).toBe('.ss-body.dark > main')
  })
  it('round trip: the author form rewrites to exactly the stored stylesheet', () => {
    const stored = rewrittenCss()
    const author = authorCss(stored)
    expect(author).not.toMatch(/ss-html|ss-body|cq[wh]|--ss-rem/)
    expect(author).toMatch(/:root\s*\{/)
    expect(author).toMatch(/\d(vw|vh|rem)\b/)
    expect(rw(author)).toBe(stored)
  })
})

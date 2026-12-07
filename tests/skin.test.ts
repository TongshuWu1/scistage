// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { describeRemoved, sanitizeCss, sanitizeHtml, sanitizeSkin, SKIN_TEMPLATES, type Removed } from '@core/skin'

const html = (s: string): { out: string; removed: Removed } => {
  const removed: Removed = {}
  return { out: sanitizeHtml(s, removed), removed }
}
const css = (s: string): { out: string; removed: Removed } => {
  const removed: Removed = {}
  return { out: sanitizeCss(s, removed), removed }
}

describe('skin sanitizer: HTML', () => {
  it('removes scripts, whatever their spelling', () => {
    const r = html('<div>a<ScRiPt>alert(1)</script><script src="x.js"></script></div>')
    expect(r.out).toBe('<div>a</div>')
    expect(r.removed).toEqual({ script: 2 })
  })
  it.each(['iframe', 'object', 'embed', 'link', 'meta', 'base', 'form'])('removes <%s>', (tag) => {
    const r = html(`<p>x</p><${tag}></${tag}>`)
    expect(r.out).toBe('<p>x</p>')
    expect(r.removed).toEqual({ element: 1 })
  })
  it('removes every on* attribute', () => {
    const r = html('<button onclick="x()" ONMOUSEOVER="y()" data-action="next">›</button><img src="data:image/png;base64,AA" onerror="z()">')
    expect(r.out).toBe('<button data-action="next">›</button><img src="data:image/png;base64,AA">')
    expect(r.removed).toEqual({ handler: 3 })
  })
  it('removes javascript: links, also with spaces or tabs inside', () => {
    const r = html('<a href="javascript:alert(1)">a</a><a href=" java\tscript:alert(1)">b</a><svg><a xlink:href="javascript:x()"><text>c</text></a></svg>')
    expect(r.out).not.toMatch(/javascript/i)
    expect(r.removed).toEqual({ jsUrl: 3 })
  })
  it('removes addresses outside the file, keeps data: and #', () => {
    const r = html('<img src="https://example.com/a.png"><img src="logo.png"><img src="data:image/png;base64,AA"><a href="#3">3</a>')
    expect(r.out).toBe('<img><img><img src="data:image/png;base64,AA"><a href="#3">3</a>')
    expect(r.removed).toEqual({ outside: 2 })
  })
  it('cleans style attributes, style elements and SVG url() attributes', () => {
    const r = html('<div style="background: url(https://x/y.png)">a</div><style>@import "x.css"; .a { color: red }</style><svg><rect fill="url(#g)"/><rect filter="url(http://x/f.svg#f)"/></svg>')
    expect(r.out).not.toMatch(/https?:|@import/)
    expect(r.out).toContain('fill="url(#g)"')
    expect(r.out).toContain('.a { color: red }')
    expect(r.removed).toEqual({ outside: 2, import: 1 })
  })
})

describe('skin sanitizer: CSS', () => {
  it('removes @import', () => {
    expect(css('@import url("x.css");\n.a{color:red}')).toEqual({ out: '\n.a{color:red}', removed: { import: 1 } })
  })
  it('removes url() that is not a data: URL, quoted or not', () => {
    const r = css(`.a{background:url(x.png)} .b{background:url( 'https://x/y.png' )} .c{background:url("data:image/png;base64,AA")}`)
    expect(r.out).toBe(`.a{background:none} .b{background:none} .c{background:url("data:image/png;base64,AA")}`)
    expect(r.removed).toEqual({ outside: 2 })
  })
  it('sees through escapes and comments', () => {
    expect(css('.a{background:\\75 rl(http://x/y.png)}').removed).toEqual({ outside: 1 })
    expect(css('.a{background:u\\72l(http://x/y.png)}').removed).toEqual({ outside: 1 })
    expect(css('@\\69mport "x.css";').removed).toEqual({ import: 1 })
    expect(css('.a{background:url/**/(http://x)}').removed).toEqual({})
  })
  it('removes image-set and src() with addresses', () => {
    expect(css('.a{background-image:image-set("x.png" 1x)}')).toEqual({ out: '.a{background-image:none}', removed: { outside: 1 } })
    expect(css('@font-face{font-family:x;src:src("f.woff2")}').removed).toEqual({ outside: 1 })
  })
  it('keeps a skin that does nothing wrong exactly as it was', () => {
    const good = '.pill { position: fixed; right: 12px; }\n.sc-hidden .pill { opacity: 0 }\n.seg::after { width: calc(var(--fill) * 100%); content: "\\2192"; }'
    expect(css(good)).toEqual({ out: good, removed: {} })
  })
})

describe('skins', () => {
  it('the built-in starting points come through untouched', () => {
    for (const t of Object.values(SKIN_TEMPLATES)) {
      const r = sanitizeSkin(t)
      expect(r.removed).toEqual({})
      expect(r.css).toBe(t.css)
      expect(r.html.replace(/\s+/g, ' ')).toBe(t.html.replace(/\s+/g, ' '))
    }
  })
  it('says what was removed in plain words', () => {
    const r = sanitizeSkin({ html: '<script>x</script><button onclick="y()">a</button>', css: '' })
    expect(describeRemoved(r.removed)).toEqual(['Removed 1 script: skins cannot run code', 'Removed 1 event handler (such as onclick): use data-action instead'])
    expect(describeRemoved({})).toEqual([])
  })
})

describe('skin sanitizer: CSS that is fine', () => {
  it('keeps comments and escaped selectors when nothing is removed', () => {
    const good = '/* the bar */ .\\31 0 { color: red } .x::before { content: "\\201C" }'
    expect(css(good)).toEqual({ out: good, removed: {} })
  })
})

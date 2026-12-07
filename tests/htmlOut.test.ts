import { describe, expect, it } from 'vitest'
import { contentHash, indentHtml, stripBetween } from '@core/htmlOut'

describe('readable export markup (spec I 9)', () => {
  it('puts block elements that hold only blocks on their own lines, indented', () => {
    const html = '<section data-ss-slide="s1"><div class="grid"><div class="card" data-ss-id="a"><h3>Scale</h3><p>10<sup>130</sup> sequences</p></div><div class="card"><h3>Speed</h3></div></div></section>'
    expect(indentHtml(html)).toBe(
      [
        '<section data-ss-slide="s1">',
        '  <div class="grid">',
        '    <div class="card" data-ss-id="a">',
        '      <h3>Scale</h3>',
        '      <p>10<sup>130</sup> sequences</p>',
        '    </div>',
        '    <div class="card">',
        '      <h3>Speed</h3>',
        '    </div>',
        '  </div>',
        '</section>'
      ].join('\n')
    )
  })
  it('never changes text, inline content or verbatim elements', () => {
    const html = '<div><p>a <b>b</b> c</p><pre>  x\n    y</pre><svg viewBox="0 0 2 2"><g><rect width="1" height="1"></rect></g></svg><span>i</span></div>'
    const out = indentHtml(html)
    expect(out).toContain('<p>a <b>b</b> c</p>')
    expect(out).toContain('<pre>  x\n    y</pre>')
    expect(out).toContain('<svg viewBox="0 0 2 2"><g><rect width="1" height="1"></rect></g></svg>')
    // A div with inline children (svg, span) keeps them on one line: whitespace there would show.
    expect(out).toBe(html)
  })
  it('only adds whitespace between tags, so stripping it gives the same markup', () => {
    const samples = [
      '<section><div><div class="a"><h1>T</h1></div><ul><li>one</li><li>two <i>x</i></li></ul></div><img src="a.png" alt=""><table><tbody><tr><td>1</td></tr></tbody></table></section>',
      '<div><!-- c --><p>x</p><script>if (a < b && c > d) go("</div>")</script><style>.a > .b { color: red }</style></div>',
      '<div><textarea>  keep\n</textarea><hr><p>z</p></div>'
    ]
    for (const s of samples) expect(stripBetween(indentHtml(s))).toBe(stripBetween(s))
  })
  it('keeps a script that contains markup-like text whole', () => {
    const html = '<div><p>x</p><script>const s = "<p>not a tag</p>"</script></div>'
    expect(indentHtml(html)).toContain('<script>const s = "<p>not a tag</p>"</script>')
  })
  it('hashes text stably, ignoring only line-ending style', () => {
    expect(contentHash('abc')).toMatch(/^[0-9a-f]{16}$/)
    expect(contentHash('abc')).toBe(contentHash('abc'))
    expect(contentHash('a\r\nb')).toBe(contentHash('a\nb'))
    expect(contentHash('<p>a</p>')).not.toBe(contentHash('<p>b</p>'))
    expect(contentHash('ab')).not.toBe(contentHash('ba'))
  })
})

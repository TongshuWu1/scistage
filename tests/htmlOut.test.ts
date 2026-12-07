import { describe, expect, it } from 'vitest'
import { contentHash, forAgent, indentHtml, stripBetween, stylesForAgent } from '@core/htmlOut'
import { walkTree } from '@core/html'
import { sampleDeck } from '@core/sample'
import { htmlDeck } from './htmlFixture'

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
    // The div holds blocks, so it opens; the player strips the added line breaks before showing.
    expect(stripBetween(out)).toBe(stripBetween(html))
  })
  it('keeps an element that holds only inline formatting on one line', () => {
    const html = '<div><span>a</span><b>b</b><i>c</i></div>'
    expect(indentHtml(html)).toBe(html)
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

describe('what an agent reads (spec I 9)', () => {
  it('shows inline styles of identities and spans in the author\'s units, and nothing else changes', () => {
    const slide = {
      id: 's',
      components: [
        { id: 'a', type: 'text', html: { tag: 'h1', style: { 'margin-top': 'calc(1 * var(--ss-rem))', width: '10cqw' } }, props: { style: { width: '10cqw' }, content: [{ runs: [{ text: 'x', span: { tag: 'span', style: { 'font-size': '2cqh' } } }] }] } },
        { id: 'g', type: 'group', children: [{ id: 'b', html: { style: { height: '50cqh' } } }] }
      ]
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const out = forAgent(slide) as any
    expect(out.components[0]!.html.style).toEqual({ 'margin-top': '1rem', width: '10vw' })
    expect(out.components[0]!.props.content[0]!.runs[0]!.span.style).toEqual({ 'font-size': '2vh' })
    expect((out.components[1] as { children: { html: { style: unknown } }[] }).children[0]!.html.style).toEqual({ height: '50vh' })
    // A "style" that is not an HTML identity's is left alone.
    expect(out.components[0]!.props.style).toEqual({ width: '10cqw' })
    expect((slide.components[0] as { html: { style: { width: string } } }).html.style.width).toBe('10cqw')
  })
})

describe('get_styles: the deck stylesheet for an agent (spec I 9)', () => {
  it('gives the whole sheet in the author\'s form', () => {
    const r = stylesForAgent(htmlDeck) as { css: string }
    expect(r.css).toMatch(/:root\s*\{/)
    expect(r.css).not.toMatch(/ss-html|ss-body|cq[wh]|--ss-rem/)
  })
  it('gives the rules that mention a selector, in author units, with how many objects they name', () => {
    const r = stylesForAgent(htmlDeck, '.card') as { rules: { selector: string; css: string; usedBy: number | null; within: string[] }[] }
    const sel = r.rules.map((x) => x.selector)
    expect(sel).toContain('.card')
    expect(sel).toContain('.card h3')
    expect(sel.every((x) => /\.card(?![\w-])/.test(x))).toBe(true)
    const card = r.rules.find((x) => x.selector === '.card')!
    expect(card.css).toMatch(/padding: 2\.5vh 1\.5vw/)
    const cards = htmlDeck.slides.flatMap((s) => walkTree(s.components)).filter((c) => c.html?.classes?.includes('card')).length
    expect(card.usedBy).toBe(cards)
    expect(r.rules.find((x) => x.selector === '.card h3')!.usedBy).toBeNull()
    // ":root" is found in its stored form too.
    expect((stylesForAgent(htmlDeck, ':root') as { rules: { selector: string }[] }).rules[0]!.selector).toBe(':root')
    // A class whose name starts the same is not a match.
    expect((stylesForAgent(htmlDeck, '.car') as { rules: unknown[] }).rules).toEqual([])
  })
  it('says there is no stylesheet for a deck made in SciStage', () => {
    expect(stylesForAgent(sampleDeck)).toBeNull()
  })
})

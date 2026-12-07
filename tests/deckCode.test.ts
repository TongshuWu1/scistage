import { describe, expect, it } from 'vitest'
import { deckCodeFrom, isSetupOnly } from '../src/core/deckCode'
import type { CapturedScript } from '../src/core/htmlCapture'

const file = (src: string, type = ''): CapturedScript => ({ file: `assets/${src.split('/').pop()}`, src: `file:///deck/${src}`, type })
const inline = (text: string, type = ''): CapturedScript => ({ file: null, text, type })

describe('which scripts an import keeps (spec I 7.1)', () => {
  it('the reveal sample: reveal, its notes plugin, KaTeX, auto-render and the setup call all go', () => {
    const r = deckCodeFrom([
      file('lib/reveal.js'),
      file('lib/reveal-notes.js'),
      file('lib/katex.min.js'),
      file('lib/auto-render.min.js'),
      inline(`Reveal.initialize({ hash: true, width: 1280, height: 720, plugins: [RevealNotes] }).then(() => {
  renderMathInElement(document.body, { delimiters: [{left:'$$',right:'$$',display:true},{left:'$',right:'$',display:false}] });
});`)
    ])
    expect(r.code).toEqual([])
    expect(r.dropped.map((d) => d.name)).toEqual(['reveal.js', 'reveal-notes.js', 'katex.min.js', 'auto-render.min.js', 'Inline script 1'])
  })
  it('the Tailwind sample: Tailwind goes, Chart.js and the chart code stay, in order', () => {
    const r = deckCodeFrom([file('lib/tailwind-browser.js'), file('lib/chart.umd.js'), inline("new Chart(document.getElementById('ecs'), {})")])
    expect(r.code).toEqual([
      { id: 'code-1', name: 'chart.umd.js', file: 'assets/chart.umd.js' },
      { id: 'code-2', name: 'Inline script 1', text: "new Chart(document.getElementById('ecs'), {})" }
    ])
    expect(r.dropped).toEqual([{ name: 'tailwind-browser.js', why: 'Tailwind, the CSS generator' }])
  })
  it('a deck that runs itself keeps its script (its navigation is blocked in the player, not here)', () => {
    const own = "const slides = document.querySelectorAll('.slide'); addEventListener('keydown', go)"
    expect(deckCodeFrom([inline(own)]).code).toHaveLength(1)
  })
  it('known addresses on a CDN go too; data scripts and empty ones are not code', () => {
    const r = deckCodeFrom([
      { file: null, src: 'https://cdn.tailwindcss.com/3.4.0', type: '' },
      { file: 'assets/tex-mml-chtml.js', src: 'https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-mml-chtml.js', type: '' },
      file('highlight.min.js'),
      inline('{"points": [1, 2]}', 'application/json'),
      inline('   ')
    ])
    expect(r.code).toEqual([])
    expect(r.dropped.map((d) => d.why)).toEqual(['Tailwind, the CSS generator', 'MathJax, the math renderer', 'a syntax highlighter', 'not code (type application/json)'])
  })
  it("a file named like a reveal plugin is the deck's own when there is no reveal.js", () => {
    expect(deckCodeFrom([file('math.js'), file('search.js')]).code.map((c) => c.name)).toEqual(['math.js', 'search.js'])
    expect(deckCodeFrom([file('reveal.js'), file('plugin/math/math.js')]).code).toEqual([])
  })
  it('modules stay modules; a file that could not be copied is reported', () => {
    const r = deckCodeFrom([file('app.js', 'module'), { file: null, src: 'https://example.org/x.js', type: '' }])
    expect(r.code).toEqual([{ id: 'code-1', name: 'app.js', file: 'assets/app.js', type: 'module' }])
    expect(r.dropped).toEqual([{ name: 'x.js', why: 'its file could not be copied' }])
  })
})

describe('setup-only inline scripts', () => {
  it('recognises library setup calls', () => {
    expect(isSetupOnly('Reveal.initialize({ hash: true })')).toBe(true)
    expect(isSetupOnly("window.MathJax = { tex: { inlineMath: [['$', '$']] } }")).toBe(true)
    expect(isSetupOnly('tailwind.config = { theme: { extend: {} } }')).toBe(true)
    expect(isSetupOnly('hljs.highlightAll()')).toBe(true)
  })
  it('keeps anything that does more', () => {
    expect(isSetupOnly('Reveal.initialize({}); startDemo()')).toBe(false)
    expect(isSetupOnly("Reveal.on('slidechanged', function (e) { draw(e) })")).toBe(false)
    expect(isSetupOnly('Reveal.initialize({}); const x = 1')).toBe(false)
    expect(isSetupOnly('Reveal.initialize({}); window.state = 2')).toBe(false)
    expect(isSetupOnly('drawChart()')).toBe(false)
  })
})

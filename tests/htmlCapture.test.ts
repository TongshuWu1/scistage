import { describe, expect, it } from 'vitest'
import { assetName, chooseSize, diffStates, isStep, outermost, reportHtml, resourceKind, DEFAULT_DESIGN_SIZE, type CapturedDeck, type ElementState } from '../src/core/htmlCapture'

const state = (path: string, o: Partial<ElementState> = {}): ElementState => ({ path, visible: true, classes: '', x: 0, y: 0, w: 100, h: 20, ...o })

describe('outermost', () => {
  it('drops elements that sit inside a listed one', () => {
    expect(outermost(['1', '1/0', '1/0/2', '2'])).toEqual(['1', '2'])
  })
  it('covers everything when the slide itself is listed', () => {
    expect(outermost(['', '0', '3/1'])).toEqual([''])
  })
  it('keeps siblings and sorts them by position', () => {
    expect(outermost(['10', '2', '2/1', '3'])).toEqual(['2', '3', '10'])
  })
})

describe('diffStates', () => {
  it('reports what became visible, outermost only', () => {
    const before = [state('0', { visible: false }), state('0/0', { visible: false })]
    const after = [state('0'), state('0/0')]
    const d = diffStates(before, after)
    expect(d.shown).toEqual(['0'])
    expect(d.hidden).toEqual([])
    expect(isStep(d)).toBe(true)
  })

  it('reports what was hidden and class changes', () => {
    const before = [state('0', { classes: 'card' }), state('1')]
    const after = [state('0', { classes: 'card visible' }), state('1', { visible: false })]
    const d = diffStates(before, after)
    expect(d.classes).toEqual([{ path: '0', added: ['visible'], removed: [] }])
    expect(d.hidden).toEqual(['1'])
  })

  it('reports a move only above the 2 px threshold, and not inside something that just appeared', () => {
    const before = [state('0'), state('1', { visible: false }), state('1/0', { visible: false, y: 0 })]
    const after = [state('0', { x: 1 }), state('1'), state('1/0', { y: 40 })]
    const d = diffStates(before, after)
    expect(d.moved).toEqual([])
    expect(d.shown).toEqual(['1'])

    const moved = diffStates([state('0')], [state('0', { y: 30 })])
    expect(moved.moved).toEqual(['0'])
    // A press that only moved things is an animation, not a step.
    expect(isStep(moved)).toBe(false)
  })

  it('counts an element that was not there before as shown', () => {
    const d = diffStates([state('0')], [state('0'), state('1')])
    expect(d.shown).toEqual(['1'])
  })
})

describe('chooseSize', () => {
  it("takes the framework's own size", () => {
    expect(chooseSize({ framework: { width: 1280, height: 720 }, atDesign: { width: 1600, height: 900 }, atOther: { width: 1280, height: 720 } }, DEFAULT_DESIGN_SIZE)).toEqual({
      size: { width: 1280, height: 720 },
      responsive: false
    })
  })
  it('takes a fixed stage: the same layout size in two windows', () => {
    expect(chooseSize({ framework: null, atDesign: { width: 1920, height: 1080 }, atOther: { width: 1920, height: 1080 } }, DEFAULT_DESIGN_SIZE)).toEqual({
      size: { width: 1920, height: 1080 },
      responsive: false
    })
  })
  it('freezes a deck that follows the window at the design size', () => {
    expect(chooseSize({ framework: null, atDesign: { width: 1600, height: 900 }, atOther: { width: 1280, height: 720 } }, { width: 1600, height: 900 })).toEqual({
      size: { width: 1600, height: 900 },
      responsive: true
    })
  })
})

describe('assetName', () => {
  it('keeps the original name and makes it unique', () => {
    const taken = new Set<string>()
    expect(assetName('file:///decks/figs/pipeline.svg', taken)).toBe('pipeline.svg')
    expect(assetName('https://cdn.example.com/other/pipeline.svg?v=2', taken)).toBe('pipeline-2.svg')
    expect(assetName('https://cdn.example.com/third/pipeline.svg', taken)).toBe('pipeline-3.svg')
  })
  it('cleans names that a file system would refuse', () => {
    const taken = new Set<string>()
    // Everything after ? is a query, not part of the name.
    expect(assetName('https://x/a b*c.woff2?v=3', taken)).toBe('a-b-c.woff2')
    expect(assetName('https://x/', taken, 'file.css')).toBe('file.css')
  })
  it('takes a plain name too, as the posters use', () => {
    const taken = new Set<string>()
    expect(assetName('poster-4-1.png', taken)).toBe('poster-4-1.png')
    expect(assetName('poster-4-1.png', taken)).toBe('poster-4-1-2.png')
  })
})

describe('resourceKind', () => {
  it('reads the kind off the extension, query strings aside', () => {
    expect(resourceKind('https://x/KaTeX_Main.woff2?v=1')).toBe('font')
    expect(resourceKind('file:///a/b.PNG')).toBe('image')
    expect(resourceKind('file:///a/clip.mp4')).toBe('media')
    expect(resourceKind('file:///a/reveal.css')).toBe('css')
    expect(resourceKind('file:///a/chart.umd.js')).toBe('script')
    expect(resourceKind('https://fonts.googleapis.com/css2?family=Inter')).toBe('other')
  })
})

describe('reportHtml', () => {
  const deck: CapturedDeck = {
    format: 'scistage-captured-deck',
    version: 1,
    source: { file: 'C:/decks/<talk>.html', title: 'A & B', how: 'reveal.js', driven: 'Space' },
    size: { width: 1280, height: 720 },
    responsive: false,
    rem: 16,
    frames: [[]],
    slides: [{ index: 0, html: '<section></section>', tag: 'section', display: 'block', box: { x: 0, y: 0, w: 1280, h: 720 }, frame: 0, steps: [], elements: [{ path: '2', tag: 'p', display: 'block', position: 'static', visibility: 'visible', opacity: 1, fontSize: 16, fontWeight: 400, color: 'rgb(0, 0, 0)', x: 0, y: 0, w: 10, h: 10, madeByCode: true }], notes: 'hello', screenshot: 's.png', posters: [] }],
    css: { slide: '', doc: '' },
    scripts: [],
    resources: [],
    report: {
      slides: 1,
      steps: 0,
      slidesWithoutSteps: [],
      elements: 0,
      madeByCode: 0,
      canvases: 0,
      videos: 0,
      iframes: 0,
      resources: { copied: 0, failed: [{ url: 'https://x/a.png', error: 'HTTP 404' }] },
      stylesheets: { read: 2, fetched: [], failed: [] },
      scripts: 0,
      notes: 1,
      pageErrors: [],
      seconds: 1.25,
      timings: { 'recording clicks': 4.5 }
    }
  } as unknown as CapturedDeck

  it('escapes what came out of the deck and lists the failures', () => {
    const html = reportHtml(deck)
    expect(html).toContain('A &amp; B')
    expect(html).toContain('&lt;talk&gt;.html')
    expect(html).toContain('https://x/a.png: HTTP 404')
    expect(html).not.toContain('<talk>')
    // "Made by code" is a guess, so the report lists what it flagged for a person to check.
    expect(html).toContain('Slide 1: 1 — p at 2')
    expect(html).toContain('recording clicks: 4.5 s')
  })
})

describe('import progress', () => {
  it('counts steps done by their weight, and the current step by its count', async () => {
    const { importFraction, IMPORT_STEPS } = await import('../src/core/htmlCapture')
    expect(importFraction(new Set(), null, null)).toBe(0)
    expect(importFraction(new Set(IMPORT_STEPS), null, null)).toBe(1)
    const half = importFraction(new Set(['open', 'find', 'clicks']), 'capture', { done: 0, total: 10 })
    const more = importFraction(new Set(['open', 'find', 'clicks']), 'capture', { done: 5, total: 10 })
    expect(more).toBeGreaterThan(half)
    expect(more).toBeLessThan(1)
  })
  it('says how slides were found in words, never a function name', async () => {
    const { foundHow } = await import('../src/core/htmlCapture')
    expect(foundHow('go(i), generic:SECTION.slide')).toBe("from the deck's own navigation")
    expect(foundHow('reveal.js')).toBe('a reveal.js deck')
    expect(foundHow('generic:DIV.page')).toBe('sections of the page')
  })
})

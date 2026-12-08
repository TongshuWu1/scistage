import { describe, expect, it } from 'vitest'
import { parseDeck, type Deck } from '@core/schema'
import { CLEAN_DARK } from '@core/theme'
import { batchLabel, changedObjects, resolveRefs, runBatch, touchedSlides } from '../src/mcp/batch'
import { checkSlide, contrastRatio, describeProblems, MIN_TEXT_PX, parseColor } from '../src/mcp/check'
import { helloAccepted, LineReader, MAX_LINE_BYTES, parseHello, parseRequest } from '../src/mcp/protocol'
import { TOOLS } from '../src/mcp/tools'

const deckOf = (raw: unknown): Deck => {
  const p = parseDeck(JSON.stringify(raw))
  if (!p.ok) throw new Error(p.error)
  return p.deck
}
const text = (id: string, x: number, y: number, w: number, h: number, more: Record<string, unknown> = {}) => ({ id, type: 'text', layout: { x, y, w, h }, props: { content: [{ runs: [{ text: 'Hello' }] }], fontSize: 40, ...more } })
const base = deckOf({
  schemaVersion: 2,
  title: 'MCP',
  slides: [
    { id: 's1', components: [text('t1', 100, 100, 600, 100)] },
    { id: 's2', components: [] }
  ]
})

describe('the token check', () => {
  const token = 'a'.repeat(64)
  it('accepts only a greeting with the same token', () => {
    expect(helloAccepted(JSON.stringify({ hello: 1, token }), token)).toBe(true)
    expect(helloAccepted(JSON.stringify({ hello: 1, token: 'b'.repeat(64) }), token)).toBe(false)
    expect(helloAccepted(JSON.stringify({ hello: 1, token: token.slice(1) }), token)).toBe(false)
    expect(helloAccepted(JSON.stringify({ hello: 1, token: '' }), token)).toBe(false)
    expect(helloAccepted(JSON.stringify({ token }), token)).toBe(false)
    expect(helloAccepted('not json', token)).toBe(false)
    expect(helloAccepted(JSON.stringify({ id: 1, tool: 'get_deck', args: {} }), token)).toBe(false)
  })
  it('refuses absurd tokens before comparing', () => {
    expect(parseHello(JSON.stringify({ hello: 1, token: 'x'.repeat(10_000) }))).toBe(null)
  })
})

describe('the request format', () => {
  it('reads a well-formed request', () => {
    expect(parseRequest('{"id":3,"tool":"get_slide","args":{"slideId":"s1"}}')).toEqual({ id: 3, tool: 'get_slide', args: { slideId: 's1' } })
    expect(parseRequest('{"id":4,"tool":"get_deck"}')).toEqual({ id: 4, tool: 'get_deck', args: {} })
  })
  it('says what is wrong, with the id when there is one', () => {
    expect(parseRequest('{')).toEqual({ error: 'The request is not valid JSON.', id: null })
    expect(parseRequest('[1]')).toMatchObject({ id: null })
    expect(parseRequest('{"id":1.5,"tool":"x"}')).toMatchObject({ id: null })
    expect(parseRequest('{"id":2}')).toMatchObject({ id: 2, error: expect.stringMatching(/tool/) })
    expect(parseRequest('{"id":2,"tool":"x","args":[1]}')).toMatchObject({ id: 2, error: expect.stringMatching(/args/) })
  })
  it('splits lines across chunks and refuses one that never ends', () => {
    const r = new LineReader()
    expect(r.push('{"a":')).toEqual([])
    expect(r.push('1}\n{"b":2}\r\n\n{"c"')).toEqual(['{"a":1}', '{"b":2}'])
    expect(r.push(':3}\n')).toEqual(['{"c":3}'])
    expect(() => new LineReader().push('x'.repeat(MAX_LINE_BYTES + 1))).toThrow()
  })
})

describe('the tool list', () => {
  it('has the tools of spec M1, each with an object schema', () => {
    expect(TOOLS.map((t) => t.name)).toEqual(['get_guide', 'get_deck', 'get_slide', 'find_text', 'get_styles', 'get_selection', 'screenshot_slide', 'check_slide', 'list_commands', 'get_blocks', 'run_commands', 'undo', 'create_presentation', 'duplicate_presentation', 'add_image', 'add_video', 'replace_media', 'list_media', 'select'])
    for (const t of TOOLS) expect(t.inputSchema.type).toBe('object')
    expect(TOOLS.filter((t) => !t.readOnly).map((t) => t.name)).toEqual(['run_commands', 'undo', 'create_presentation', 'duplicate_presentation', 'add_image', 'add_video', 'replace_media', 'select'])
  })
})

describe('run_commands as one batch', () => {
  it('applies every command and gives their results', () => {
    const r = runBatch(base, [
      { id: 'objects.add', params: { slideId: 's2', objects: [{ type: 'shape', layout: { x: 0, y: 0, w: 10, h: 10 }, props: {} }] } },
      { id: 'objects.add', params: { slideId: 's2', objects: [{ type: 'shape', layout: { x: 50, y: 0, w: 10, h: 10 }, props: {} }] } }
    ])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.deck.slides[1]!.components).toHaveLength(2)
    expect(r.results).toHaveLength(2)
    expect(touchedSlides(base, r.deck)).toEqual(['s2'])
    expect(changedObjects(base, r.deck, 's2')).toEqual(r.deck.slides[1]!.components.map((c) => c.id))
  })
  it('is all or nothing: a failure names the command and changes nothing', () => {
    const r = runBatch(base, [
      { id: 'objects.delete', params: { slideId: 's1', ids: ['t1'] } },
      { id: 'objects.move', params: { slideId: 's1', ids: ['gone'], dx: 1, dy: 0 } }
    ])
    expect(r).toEqual({ ok: false, index: 2, error: expect.stringMatching(/gone/) })
    expect(base.slides[0]!.components).toHaveLength(1)
    expect(runBatch(base, [{ id: 'no.such', params: {} }])).toMatchObject({ ok: false, index: 1, error: expect.stringMatching(/no command/) })
    expect(runBatch(base, [])).toMatchObject({ ok: false })
  })
  it('lets a command use what an earlier one made', () => {
    const r = runBatch(base, [
      { id: 'slides.add', params: { layout: 'blank' } },
      { id: 'objects.add', params: { slideId: '$1.slideId', objects: [{ type: 'shape', layout: { x: 0, y: 0, w: 10, h: 10 }, props: {} }] } },
      { id: 'objects.update', params: { slideId: '$1.slideId', ids: ['$2.ids.0'], patch: [{ path: 'props.fill', value: 'theme:accent1' }] } }
    ])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const added = r.deck.slides[2]!
    expect(added.components[0]).toMatchObject({ type: 'shape', props: { fill: 'theme:accent1' } })
  })
  it('explains a reference that points nowhere', () => {
    expect(() => resolveRefs('$2.slideId', [{ slideId: 'x' }])).toThrow(/only commands 1 to 1/)
    expect(() => resolveRefs('$1.nope', [{ slideId: 'x' }])).toThrow(/has no "nope"/)
    expect(resolveRefs({ a: ['$1.slideId', 'plain $1 text'] }, [{ slideId: 'x' }])).toEqual({ a: ['x', 'plain $1 text'] })
  })
  it('a deck-level change touches no slide but is still a change', () => {
    const r = runBatch(base, [{ id: 'deck.set', params: { title: 'New' } }])
    expect(r.ok && r.deck !== base && touchedSlides(base, r.deck)).toEqual([])
  })
})

describe('labels', () => {
  it('start with "Claude:" and stay short and on one line', () => {
    expect(batchLabel('Add method overview')).toBe('Claude: Add method overview')
    expect(batchLabel('  two\nlines  ')).toBe('Claude: two lines')
    expect(batchLabel('x'.repeat(200))).toHaveLength('Claude: '.length + 80)
    expect(batchLabel(undefined)).toBe('Claude: edit')
    expect(batchLabel(42)).toBe('Claude: edit')
  })
})

describe('check_slide rules', () => {
  const slide = (components: unknown[], extra: Record<string, unknown> = {}) => {
    const d = deckOf({ schemaVersion: 2, slides: [{ id: 's', components, ...extra }] })
    return { d, s: d.slides[0]! }
  }
  const kinds = (components: unknown[], overflow: string[] = [], extra: Record<string, unknown> = {}) => {
    const { d, s } = slide(components, extra)
    return checkSlide(d, s, overflow).filter((p) => !p.advice).map((p) => `${p.id}:${p.kind}`)
  }
  /** The advice only (margins, unused room), with measured text bottoms. */
  const advice = (components: unknown[], textBottom: Record<string, number> = {}) => {
    const { d, s } = slide(components)
    return checkSlide(d, s, [], textBottom).filter((p) => p.advice).map((p) => `${p.id}:${p.kind}`)
  }

  it('a tidy slide has no problems', () => {
    expect(kinds([text('a', 120, 80, 1680, 120, { fontSize: 64 }), text('b', 120, 260, 1680, 600)])).toEqual([])
  })
  it('text that does not fit, as measured', () => {
    expect(kinds([text('a', 120, 80, 600, 40)], ['a'])).toEqual(['a:overflow'])
  })
  it('off the slide, partly or wholly', () => {
    const { d, s } = slide([text('a', 1800, 100, 400, 100), text('b', 2000, 100, 100, 100)])
    const p = checkSlide(d, s).filter((x) => !x.advice)
    expect(p.map((x) => `${x.id}:${x.kind}`)).toEqual(['a:offCanvas', 'b:offCanvas'])
    expect(p[0]!.message).toMatch(/sticks out/)
    expect(p[1]!.message).toMatch(/entirely off/)
  })
  it('a little past the edge from rounding is fine', () => {
    expect(kinds([text('a', -1, 0, 1921, 100)])).toEqual([])
  })
  it('overlaps of more than 20 % of the smaller box', () => {
    expect(kinds([text('a', 100, 100, 400, 100), text('b', 300, 100, 400, 100)])).toEqual(['b:overlap'])
    expect(kinds([text('a', 100, 100, 400, 100), text('b', 450, 100, 400, 100)])).toEqual([])
  })
  it('not for text inside a card, lines, or groups as a whole', () => {
    expect(kinds([{ id: 'card', type: 'shape', layout: { x: 100, y: 100, w: 800, h: 400 }, props: {} }, text('a', 150, 150, 600, 100)])).toEqual([])
    expect(kinds([text('a', 100, 100, 400, 100), { id: 'l', type: 'line', props: { points: [[0, 150], [600, 150]] } }])).toEqual([])
  })
  it('text under MIN_TEXT_PX (28 px, as the guide says), including runs with their own size, and small equations', () => {
    expect(kinds([text('a', 100, 100, 600, 100, { fontSize: 20 })])).toEqual(['a:smallText'])
    expect(kinds([{ ...text('a', 100, 100, 600, 100), props: { content: [{ runs: [{ text: 'big' }, { text: 'tiny', size: 12 }] }], fontSize: 40 } }])).toEqual(['a:smallText'])
    expect(kinds([{ id: 'e', type: 'latex', layout: { x: 100, y: 100, w: 600, h: 100 }, props: { latex: 'x', fontSize: 18 } }])).toEqual(['e:smallText'])
    // An empty placeholder is not text a person sees.
    expect(kinds([{ id: 'p', type: 'text', layout: { x: 100, y: 100, w: 600, h: 100 }, props: { content: [], fontSize: 10 } }])).toEqual([])
  })
  it('low contrast against the slide, against a shape behind, and inside a shape', () => {
    expect(kinds([text('a', 100, 100, 600, 100, { color: '#eeeeee' })])).toEqual(['a:contrast'])
    expect(kinds([text('a', 100, 100, 600, 100, { color: '#eeeeee' })], [], { background: { kind: 'color', color: '#101010' } })).toEqual([])
    expect(kinds([{ id: 'card', type: 'shape', layout: { x: 50, y: 50, w: 800, h: 300 }, props: { fill: '#111111' } }, text('a', 100, 100, 600, 100, { color: '#222222' })])).toEqual(['a:contrast'])
    expect(kinds([{ id: 'sh', type: 'shape', layout: { x: 50, y: 50, w: 800, h: 300 }, props: { fill: 'theme:accent1', color: 'theme:onAccent', content: [{ runs: [{ text: 'OK' }] }] } }])).toEqual([])
  })
  it('theme colours follow the theme', () => {
    const d = deckOf({ schemaVersion: 2, theme: CLEAN_DARK, slides: [{ id: 's', components: [text('a', 100, 100, 600, 100, { color: '#202020' })] }] })
    expect(checkSlide(d, d.slides[0]!).filter((p) => !p.advice).map((p) => p.kind)).toEqual(['contrast'])
  })
  it('skips contrast where the background is a picture or a gradient', () => {
    expect(kinds([text('a', 100, 100, 600, 100, { color: '#eeeeee' })], [], { background: { kind: 'gradient', from: '#ffffff', to: '#000000' } })).toEqual([])
  })
  it('text of 28 px passes, 27 px does not', () => {
    expect(MIN_TEXT_PX).toBe(28)
    expect(kinds([text('a', 100, 100, 600, 100, { fontSize: 28 })])).toEqual([])
    expect(kinds([text('a', 100, 100, 600, 100, { fontSize: 27 })])).toEqual(['a:smallText'])
  })
  it('advice: nearer than 80 px to an edge, except boxes that span the slide that way', () => {
    expect(advice([text('a', 120, 80, 1680, 120), text('b', 120, 260, 1680, 720)])).toEqual([])
    expect(advice([text('a', 120, 80, 1680, 120), text('n', 1700, 980, 200, 60), text('b', 120, 260, 1680, 600)])).toEqual(['n:margin'])
    // A full-slide background and a full-width band are meant to touch the edges.
    expect(advice([{ id: 'bg', type: 'shape', layout: { x: 0, y: 0, w: 1920, h: 1080 }, props: {} }, { id: 'band', type: 'shape', layout: { x: 0, y: 900, w: 1920, h: 100 }, props: {} }, text('b', 120, 260, 1680, 600)])).toEqual([])
    const { d, s } = slide([text('n', 40, 300, 600, 100), text('b', 120, 260, 1680, 600)])
    expect(checkSlide(d, s).find((p) => p.id === 'n')?.message).toMatch(/closer than 80 px to the left edge/)
  })
  it('advice: everything in the top half (TOP_SHARE), by where the words end when measured', () => {
    const title = { ...text('t', 120, 80, 1680, 110), role: 'title' }
    // Bullets in a tall box: the box reaches y 940, but its words end at y 380.
    expect(advice([title, text('b', 120, 240, 1680, 700)], { t: 180, b: 380 })).toEqual(['b:topHeavy'])
    expect(advice([title, text('b', 120, 240, 1680, 700)], { t: 180, b: 700 })).toEqual([])
    // The first AI trial's outline: its words ended at 43 % of the slide (y 464), which 40 % missed.
    expect(advice([title, text('b', 120, 240, 1680, 700)], { t: 180, b: 464 })).toEqual(['b:topHeavy'])
    expect(advice([title, text('b', 120, 240, 1680, 700)], { t: 180, b: 541 })).toEqual([])
    // Unmeasured: the box counts.
    expect(advice([title, text('b', 120, 240, 1680, 700)])).toEqual([])
    // A slide with only its title is not "top-heavy".
    expect(advice([title], { t: 180 })).toEqual([])
  })
  it('describes advice apart from problems', () => {
    expect(describeProblems('s', [{ id: 'n', kind: 'margin', advice: true, message: 'Near.' }])).toBe('Slide s: no problems found.\nAdvice (not problems):\n- n [margin]: Near.')
  })
  it('reads colours, and computes WCAG contrast', () => {
    expect(parseColor('#fff')).toEqual([255, 255, 255])
    expect(parseColor('#1f6feb')).toEqual([31, 111, 235])
    expect(parseColor('rgb(10, 20, 30)')).toEqual([10, 20, 30])
    expect(parseColor('#00000080')).toBe(null)
    expect(parseColor('transparent')).toBe(null)
    expect(contrastRatio([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5)
    expect(contrastRatio([119, 119, 119], [255, 255, 255])).toBeCloseTo(4.48, 1)
  })
  it('describes the problems one per line', () => {
    expect(describeProblems('s', [])).toBe('Slide s: no problems found.')
    expect(describeProblems('s', [{ id: 'a', kind: 'overflow', message: 'Too long.' }])).toBe('Slide s: 1 problem.\n- a [overflow]: Too long.')
  })
})

describe('the guide\'s animation recipes run as written', () => {
  it('three objects fade in one after another on a new click', () => {
    const sh = (id: string) => ({ id, type: 'shape', layout: { x: 0, y: 0, w: 100, h: 100 }, props: {} })
    const p = parseDeck(JSON.stringify({ schemaVersion: 1, title: 'x', slides: [{ id: 's1', components: [sh('a'), sh('b'), sh('c')] }] }))
    if (!p.ok) throw new Error(p.error)
    const r = runBatch(p.deck, [
      { id: 'motion.add', params: { slideId: 's1', click: 'new', item: { target: 'a', clip: 'fade-in' } } },
      { id: 'motion.add', params: { slideId: 's1', click: '$1.click', item: { target: 'b', clip: 'fade-in' } } },
      { id: 'motion.add', params: { slideId: 's1', click: '$1.click', item: { target: 'c', clip: 'fade-in' } } },
      { id: 'motion.stagger', params: { slideId: 's1', itemIds: ['$1.itemId', '$2.itemId', '$3.itemId'], gap: 300 } }
    ])
    if (!r.ok) throw new Error(r.error)
    expect(r.deck.slides[0]!.beats.map((b) => b.items.map((i) => [i.target, i.clip, i.at]))).toEqual([[['a', 'fade-in', 0], ['b', 'fade-in', 300], ['c', 'fade-in', 600]]])
  })
})

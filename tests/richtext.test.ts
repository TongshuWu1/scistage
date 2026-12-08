import { describe, expect, it } from 'vitest'
import { parseDeck, serializeDeck } from '@core/schema'
import {
  boxWeight,
  clearMark,
  contentAfterBoxChange,
  everyRunHas,
  fromDoc,
  fromPastedDom,
  fromPlain,
  isEmpty,
  listNumbers,
  mergeRuns,
  setOnEveryRun,
  setParagraphs,
  toDoc,
  toggleListAll,
  toggleMarkAll,
  toPlain,
  RichText,
  type DomLike,
  type RichText as RT
} from '@core/richtext'

const p = (runs: RT[number]['runs'], extra: Partial<RT[number]> = {}): RT[number] => ({ type: 'p', list: null, level: 0, runs, ...extra })
const wrap = (components: unknown[]): string => JSON.stringify({ schemaVersion: 1, slides: [{ id: 's1', components }] })
const box = { x: 0, y: 0, w: 400, h: 100 }

describe('opening projects saved before rich text', () => {
  it('turns a text box string into one plain paragraph per line', () => {
    const r = parseDeck(wrap([{ id: 't1', type: 'text', layout: box, props: { text: 'Plan for today\n\nSecond line', bold: true } }]))
    expect(r.ok, r.ok ? '' : r.error).toBe(true)
    if (!r.ok) return
    const c = r.deck.slides[0]!.components[0]!
    expect(c.type === 'text' && c.props.content).toEqual([p([{ text: 'Plan for today' }]), p([]), p([{ text: 'Second line' }])])
    expect(c.type === 'text' && c.props).toMatchObject({ bold: true, valign: 'top', autofit: 'none' })
    expect(c.type === 'text' && 'text' in c.props).toBe(false)
  })

  it('does the same for text inside a shape, which stays centred', () => {
    const r = parseDeck(wrap([{ id: 's', type: 'shape', layout: box, props: { text: 'Sense' } }]))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const c = r.deck.slides[0]!.components[0]!
    expect(c.type === 'shape' && c.props.content).toEqual([p([{ text: 'Sense' }])])
    expect(c.type === 'shape' && c.props.valign).toBe('middle')
  })

  it('an empty old string becomes one empty paragraph, which counts as empty', () => {
    expect(isEmpty(fromPlain(''))).toBe(true)
    expect(isEmpty([])).toBe(true)
    expect(isEmpty([p([{ math: 'x' }])])).toBe(false)
  })

  it('a saved rich-text project reads back identically, and content wins over a leftover text field', () => {
    const content = [p([{ text: 'The goal is the ' }, { text: 'most reward', bold: true, color: '#aa0000' }, { math: '\\gamma^k' }]), p([{ text: 'state' }], { list: 'bullet', level: 1 })]
    const r = parseDeck(wrap([{ id: 't1', type: 'text', layout: box, props: { content, text: 'old' } }]))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const again = parseDeck(serializeDeck(r.deck))
    expect(again).toEqual(r)
    const c = r.deck.slides[0]!.components[0]!
    expect(c.type === 'text' && c.props.content).toEqual(content)
  })

  it('rejects bad content with a readable location', () => {
    const r = parseDeck(wrap([{ id: 't1', type: 'text', layout: box, props: { content: [{ runs: [{ text: 'x' }], level: 9 }] } }]))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('props.content.0.level')
  })

  it('fills in paragraph defaults, so hand-written content can be short', () => {
    expect(RichText.parse([{ runs: [{ text: 'hi' }] }])).toEqual([p([{ text: 'hi' }])])
  })
})

describe('run helpers', () => {
  const content = [p([{ text: 'a', bold: true }, { text: 'b', bold: true, italic: true }, { math: 'x' }]), p([{ text: 'c', bold: true }])]

  it('merges neighbours with the same formatting and drops empty runs', () => {
    expect(mergeRuns([{ text: 'a' }, { text: '' , bold: true }, { text: 'b' }, { text: 'c', bold: true }, { math: 'x' }, { text: 'd', bold: true }])).toEqual([
      { text: 'ab' },
      { text: 'c', bold: true },
      { math: 'x' },
      { text: 'd', bold: true }
    ])
  })

  it('clearMark removes one mark everywhere and merges what became equal', () => {
    expect(clearMark(content, 'bold')).toEqual([p([{ text: 'a' }, { text: 'b', italic: true }, { math: 'x' }]), p([{ text: 'c' }])])
    expect(clearMark([p([{ text: 'a', size: 20 }, { text: 'b', size: 30 }])], 'size')).toEqual([p([{ text: 'ab' }])])
  })

  it('folding: everyRunHas ignores math and empty text; setOnEveryRun is its opposite', () => {
    expect(everyRunHas(content, 'bold')).toBe(true)
    expect(everyRunHas(content, 'italic')).toBe(false)
    expect(everyRunHas([p([])], 'bold')).toBe(false)
    expect(everyRunHas(setOnEveryRun(clearMark(content, 'bold'), 'bold'), 'bold')).toBe(true)
  })

  it('toggleMarkAll turns a mark on everywhere unless it already is, then off', () => {
    const on = toggleMarkAll([p([{ text: 'a', underline: true }, { text: 'b' }])], 'underline')
    expect(on).toEqual([p([{ text: 'ab', underline: true }])])
    expect(toggleMarkAll(on, 'underline')).toEqual([p([{ text: 'ab' }])])
  })

  it('toggleListAll and setParagraphs act on every paragraph', () => {
    const two = [p([{ text: 'a' }], { level: 1 }), p([{ text: 'b' }], { list: 'number' })]
    const bullets = toggleListAll(two, 'bullet')
    expect(bullets.map((x) => [x.list, x.level])).toEqual([['bullet', 1], ['bullet', 0]])
    expect(toggleListAll(bullets, 'bullet').map((x) => [x.list, x.level])).toEqual([[null, 0], [null, 0]])
    const spaced = setParagraphs(two, { lineSpacing: 1.5, align: 'center' })
    expect(spaced.every((x) => x.lineSpacing === 1.5 && x.align === 'center')).toBe(true)
    expect(setParagraphs(spaced, { align: undefined }).some((x) => 'align' in x)).toBe(false)
  })

  it('toPlain gives the words, with math as its LaTeX', () => {
    expect(toPlain(content)).toBe('abx\nc')
  })
})

describe('listNumbers', () => {
  const n = (spec: string): (number | null)[] =>
    listNumbers(spec.split(' ').map((s) => ({ list: s[0] === 'n' ? 'number' : s[0] === 'b' ? 'bullet' : null, level: Number(s[1] ?? 0) })))

  it('counts up, and continues across deeper items', () => {
    expect(n('n0 n0 n1 n1 n0')).toEqual([1, 2, 1, 2, 3])
    expect(n('n0 b1 b1 n0')).toEqual([1, null, null, 2])
  })

  it('restarts after a plain paragraph or a bullet at the same level', () => {
    expect(n('n0 n0 p0 n0')).toEqual([1, 2, null, 1])
    expect(n('n0 b0 n0')).toEqual([1, null, 1])
  })

  it('restarts a sub-list under each new parent', () => {
    expect(n('n0 n1 n1 n0 n1')).toEqual([1, 1, 2, 2, 1])
  })
})

describe('conversion to and from the editor document', () => {
  const content: RT = [
    p([{ text: 'The goal is the ' }, { text: 'most reward', bold: true, color: '#aa0000' }, { text: ' in total, ' }, { math: '\\gamma^k' }, { text: '.' }], { align: 'center', lineSpacing: 1.5 }),
    p([{ text: 'state', italic: true, underline: true }, { text: ' H', size: 30 }, { text: '2', subscript: true }, { text: 'O', strike: true, highlight: '#ffff00', font: 'mono' }], { list: 'bullet', level: 1 }),
    p([{ text: 'see ' }, { text: 'slide 2', link: '#slide-2' }, { text: ' x', superscript: true, code: true }], { list: 'number', spaceBefore: 10, spaceAfter: 4 }),
    p([])
  ]

  it('round-trips every mark and paragraph setting', () => {
    expect(fromDoc(toDoc(content))).toEqual(content)
  })

  it('uses the editor node and mark names', () => {
    const doc = toDoc(content)
    expect(doc.content![0]!.type).toBe('paragraph')
    expect(doc.content![0]!.attrs).toMatchObject({ list: null, level: 0, align: 'center', lineSpacing: 1.5 })
    expect(doc.content![0]!.content![1]!.marks).toEqual([{ type: 'bold' }, { type: 'rtStyle', attrs: { color: '#aa0000', size: null, font: null, highlight: null } }])
    expect(doc.content![0]!.content![3]).toMatchObject({ type: 'math', attrs: { latex: '\\gamma^k' } })
  })

  it('an empty text still gives the editor one paragraph, and comes back as one empty paragraph', () => {
    expect(toDoc([]).content).toHaveLength(1)
    expect(isEmpty(fromDoc(toDoc([])))).toBe(true)
  })

  it('ignores editor nodes and attributes it does not know', () => {
    const out = fromDoc({ type: 'doc', content: [{ type: 'paragraph', attrs: { list: 'weird', level: 99 }, content: [{ type: 'image' }, { type: 'text', text: 'ok', marks: [{ type: 'blink' }] }] }] })
    expect(out).toEqual([p([{ text: 'ok' }], { level: 4 })])
  })
})

describe('paste clean-up', () => {
  // A tiny stand-in for DOM nodes, so this runs without a browser.
  const t = (text: string): DomLike => ({ nodeType: 3, nodeName: '#text', textContent: text, childNodes: [] })
  const el = (tag: string, kids: DomLike[], attrs: Record<string, string> = {}, style: DomLike['style'] = {}): DomLike => ({
    nodeType: 1,
    nodeName: tag,
    textContent: null,
    childNodes: kids,
    getAttribute: (n) => attrs[n] ?? null,
    style
  })

  it('keeps paragraphs, bold, italic and safe links; drops styling, images and scripts', () => {
    const body = el('BODY', [
      el('H1', [t('Title')]),
      el('P', [t('Plain '), el('B', [t('bold')]), t(' and '), el('SPAN', [t('big red')], {}, {}), el('EM', [t(' it')]), el('IMG', []), el('SCRIPT', [t('alert(1)')])]),
      el('P', [el('A', [t('site')], { href: 'https://example.org' }), el('A', [t(' bad')], { href: 'javascript:alert(1)' })])
    ])
    expect(fromPastedDom(body)).toEqual([
      p([{ text: 'Title', bold: true }]),
      p([{ text: 'Plain ' }, { text: 'bold', bold: true }, { text: ' and big red' }, { text: ' it', italic: true }]),
      p([{ text: 'site', link: 'https://example.org' }, { text: ' bad' }])
    ])
  })

  it('folds only HTML white space: no-break, en and em spaces are kept', () => {
    const body = el('BODY', [el('P', [t('a \n\t b\u00a0c\u2002d\u2003e')])])
    expect(fromPastedDom(body)).toEqual([p([{ text: 'a b\u00a0c\u2002d\u2003e' }])])
  })

  it('keeps bullet and numbered lists with their nesting', () => {
    const body = el('BODY', [
      el('UL', [el('LI', [t('one'), el('OL', [el('LI', [el('P', [t('sub')])])])]), el('LI', [t('two')])])
    ])
    expect(fromPastedDom(body)).toEqual([p([{ text: 'one' }], { list: 'bullet' }), p([{ text: 'sub' }], { list: 'number', level: 1 }), p([{ text: 'two' }], { list: 'bullet' })])
  })

  it('treats Word-style bold given as a font weight as bold, and <br> as a new paragraph', () => {
    const body = el('BODY', [el('P', [el('SPAN', [t('heavy')], {}, { fontWeight: '700' }), el('BR', []), t('next')])])
    expect(fromPastedDom(body)).toEqual([p([{ text: 'heavy', bold: true }]), p([{ text: 'next' }])])
  })
})

describe('a text box weight (one rule for bold and weight)', () => {
  it('not bold: the weight, else regular; bold: at least 700, or the weight if heavier', () => {
    expect(boxWeight({ bold: false })).toBe(400)
    expect(boxWeight({ bold: true })).toBe(700)
    expect(boxWeight({ bold: false, weight: 600 })).toBe(600)
    expect(boxWeight({ bold: true, weight: 600 })).toBe(700)
    expect(boxWeight({ bold: true, weight: 800 })).toBe(800)
    expect(boxWeight({ bold: false, weight: 300 })).toBe(300)
  })
})

describe('box-wide changes and word marks (by-hand trial)', () => {
  const para = (runs: RichText[number]['runs']): RichText[number] => ({ type: 'p', list: null, level: 0, runs })
  const content: RichText = [para([{ text: 'was ' }, { text: '0.17 m', color: 'theme:accent1', size: 80, bold: true }])]
  it('a box colour replaces word colours, like size, font, bold and italic (deliberate, PowerPoint)', () => {
    expect(contentAfterBoxChange(content, ['color'])).toEqual([para([{ text: 'was ' }, { text: '0.17 m', size: 80, bold: true }])])
  })
  it('a box size, font, bold or italic still replaces the word setting of that kind', () => {
    expect(contentAfterBoxChange(content, ['fontSize'])).toEqual([para([{ text: 'was ' }, { text: '0.17 m', color: 'theme:accent1', bold: true }])])
    expect(contentAfterBoxChange(content, ['bold'])).toEqual([para([{ text: 'was ' }, { text: '0.17 m', color: 'theme:accent1', size: 80 }])])
  })
})

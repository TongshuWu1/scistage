import { afterEach, describe, expect, it } from 'vitest'
import { parseDeck, type Deck } from '@core/schema'
import { findText, replaceInRuns, setLatexCheck } from '@core/textFind'
import { runBatch, type BatchCommand } from '../src/mcp/batch'
import { guardBatch, noteSeen, type Seen } from '../src/mcp/seen'

const deckOf = (slides: unknown[]): Deck => {
  const r = parseDeck(JSON.stringify({ schemaVersion: 2, title: 't', slides }))
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const p = (...runs: unknown[]) => ({ type: 'p', list: null, level: 0, runs })
const deck = (): Deck =>
  deckOf([
    {
      id: 's1',
      notes: 'Say that 3 % is the tracking loss.',
      components: [
        { id: 'card', type: 'shape', layout: { x: 0, y: 0, w: 500, h: 400 }, props: { shape: 'roundRect', content: [p({ text: 'Frames with tracking lost', bold: true }), p({ text: '3 %', size: 80, color: 'theme:accent1' }), p({ text: 'was 12 % in 2012' })] } },
        { id: 'eq', type: 'latex', layout: { x: 0, y: 500, w: 500, h: 100 }, props: { latex: 'w(b) = \\frac{1}{1 + (b/b_0)^2}' } },
        { id: 'g', type: 'group', layout: { x: 600, y: 0, w: 400, h: 200 }, children: [{ id: 'inner', type: 'text', name: 'Loss 3 % label', layout: { x: 600, y: 0, w: 400, h: 100 }, props: { content: [p({ text: 'Lost: ' }, { text: '3 ', bold: true }, { text: '% of frames' })] } }] }
      ]
    },
    { id: 's2', components: [{ id: 'sum', type: 'text', layout: { x: 0, y: 0, w: 900, h: 300 }, props: { content: [p({ text: 'Costs 3 ms; loss 3 % (was 12 %)' }, { math: 'b_0 = 3' })] } }] }
  ])
const run = (d: Deck, commands: BatchCommand[]) => runBatch(d, commands)
const replace = (params: Record<string, unknown>): BatchCommand => ({ id: 'text.replace', params })

afterEach(() => setLatexCheck(null))

describe('find_text', () => {
  it('finds words in text, shapes, groups, notes, equations and names, with the slide and the words around them', () => {
    const hits = findText(deck(), { find: '3 %' })
    expect(hits.map((h) => [h.number, h.objectId, h.where])).toEqual([
      [1, 'card', 'text'],
      [1, 'inner', 'name'],
      [1, 'inner', 'text'],
      [1, null, 'notes'],
      [2, 'sum', 'text']
    ])
    // A match across runs ("3 " bold, then "% of frames") is found, and the snippet reads as one line.
    expect(hits[2]!.snippet).toBe('Lost: 3 % of frames')
    expect(findText(deck(), { find: 'b_0' }).map((h) => [h.objectId, h.where])).toEqual([['eq', 'equation'], ['sum', 'equation']])
  })
  it('wholeWord: "12" misses "2012"; matchCase; slideIds', () => {
    expect(findText(deck(), { find: '12' })).toHaveLength(3)
    expect(findText(deck(), { find: '12', wholeWord: true })).toHaveLength(2)
    expect(findText(deck(), { find: 'costs', matchCase: true })).toHaveLength(0)
    expect(findText(deck(), { find: '3 %' }, ['s2'])).toHaveLength(1)
  })
})

describe('text.replace', () => {
  it('replaces in place and keeps each run\'s formatting, other words and paragraphs', () => {
    const r = run(deck(), [replace({ find: '3 %', replace: '4 %' })])
    if (!r.ok) throw new Error(r.error)
    const card = r.deck.slides[0]!.components[0] as { props: { content: { runs: Record<string, unknown>[] }[] } }
    expect(card.props.content[1]!.runs).toEqual([{ text: '4 %', size: 80, color: 'theme:accent1' }])
    expect(card.props.content[0]!.runs[0]).toEqual({ text: 'Frames with tracking lost', bold: true })
    // Across runs: the new words take the first run's formatting; the rest of the match leaves the next run.
    const inner = (r.deck.slides[0]!.components[2] as { children: { props: { content: { runs: unknown[] }[] }; name?: string }[] }).children[0]!
    expect(inner.props.content[0]!.runs).toEqual([{ text: 'Lost: ' }, { text: '4 %', bold: true }, { text: ' of frames' }])
    // Names are not changed; notes are.
    expect(inner.name).toBe('Loss 3 % label')
    expect(r.deck.slides[0]!.notes).toBe('Say that 4 % is the tracking loss.')
    const result = r.results[0] as { count: number; changed: { slideId: string; objectId: string | null; where: string; before: string; after: string }[] }
    expect(result.count).toBe(4)
    expect(result.changed.map((c) => [c.objectId, c.where])).toEqual([['card', 'text'], ['inner', 'text'], [null, 'notes'], ['sum', 'text']])
    expect(result.changed[3]).toMatchObject({ before: 'Costs 3 ms; loss 3 % (was 12 %)', after: 'Costs 3 ms; loss 4 % (was 12 %)' })
    // Untouched objects and slides stay the very same objects.
    const d0 = deck()
    const one = run(d0, [replace({ find: 'ms;', replace: 'ms,' })])
    expect(one.ok && one.deck.slides[0]).toBe(d0.slides[0])
  })
  it('wholeWord leaves "2012" alone; expectCount refuses a different number and lists the matches', () => {
    const r = run(deck(), [replace({ find: '12', replace: '15', wholeWord: true })])
    expect(r.ok && JSON.stringify(r.deck)).toContain('in 2012')
    const bad = run(deck(), [replace({ find: '12', replace: '15', expectCount: 2 })])
    expect(!bad.ok && bad.error).toMatch(/Expected 2 matches of "12", found 3\. Nothing was replaced/)
    expect(!bad.ok && bad.error).toContain('slide 1 (s1), card, text: "was 12 % in 2012"')
    expect(run(deck(), [replace({ find: '12', replace: '15', expectCount: 2, wholeWord: true })]).ok).toBe(true)
    expect(run(deck(), [replace({ find: 'nowhere', replace: 'x' })])).toMatchObject({ ok: false, error: expect.stringMatching(/No text matches "nowhere"/) })
  })
  it('ids and slideIds limit it (ids leave notes out)', () => {
    const r = run(deck(), [replace({ find: '3 %', replace: '4 %', ids: ['card'] })])
    expect(r.ok && (r.results[0] as { count: number }).count).toBe(1)
    expect(r.ok && r.deck.slides[0]!.notes).toContain('3 %')
  })
  it('an equation that would no longer draw is left out and reported', () => {
    setLatexCheck((tex) => (tex.includes('\\frac{') && !tex.includes('}{') ? 'Expected group' : null))
    const r = run(deck(), [replace({ find: '}{', replace: '}', slideIds: ['s1'] })])
    expect(r.ok).toBe(false)
    expect(!r.ok && r.error).toMatch(/Nothing was replaced: eq on s1: the equation would no longer draw: Expected group/)
    const ok = run(deck(), [replace({ find: 'b_0', replace: 'b_{\\mathrm{half}}' })])
    expect(ok.ok && (ok.results[0] as { changed: { where: string }[] }).changed.map((c) => c.where)).toEqual(['equation', 'equation'])
  })
  it('replaceInRuns: several matches in one run and across runs', () => {
    const r = replaceInRuns([{ text: 'a-b ' }, { text: 'a-', bold: true }, { text: 'b end' }], /a-b/gu, 'X')
    expect(r.runs).toEqual([{ text: 'X ' }, { text: 'X', bold: true }, { text: ' end' }])
    expect(r.count).toBe(2)
  })
})

describe('the guard, step by step through a batch', () => {
  it('steps Claude adds to a slide that had none count as its own for the next command of the batch', () => {
    const d0 = deck()
    const r = run(d0, [
      { id: 'objects.add', params: { slideId: 's2', click: 1, objects: [{ type: 'text', layout: { x: 0, y: 600, w: 400, h: 100 }, props: { content: [p({ text: 'new' })] } }] } },
      { id: 'motion.add', params: { slideId: 's2', click: 'new', item: { target: '$1.ids.0', clip: 'pulse' } } }
    ])
    if (!r.ok) throw new Error(r.error)
    expect(guardBatch(new Map(), r.steps).stale).toEqual([])
  })
})

describe('text.replace never launders a person\'s edit into "seen"', () => {
  const rewrite = (text: string): BatchCommand => ({ id: 'objects.update', params: { slideId: 's1', ids: ['card'], patch: [{ path: 'props.content', value: [p({ text })] }] } })
  const typed = (d: Deck): Deck => {
    const r = run(d, [{ id: 'objects.update', params: { slideId: 's1', ids: ['card'], patch: [{ path: 'props.content', value: [p({ text: '3 % typed by the person' })] }] } }])
    if (!r.ok) throw new Error(r.error)
    return r.deck
  }
  it('in one batch: replace, then a full rewrite of the object the person edited, is refused', () => {
    const d0 = deck()
    const seen: Seen = new Map()
    noteSeen(seen, d0, ['s1'])
    const d1 = typed(d0)
    const r = run(d1, [replace({ find: '3 %', replace: '4 %', ids: ['card'] }), rewrite('from an old read')])
    if (!r.ok) throw new Error(r.error)
    expect(guardBatch(seen, r.steps).stale.map((s) => s.ids)).toEqual([['card']])
  })
  it('across two batches: the replace goes ahead and keeps the words, the rewrite after it is refused', () => {
    const d0 = deck()
    let seen: Seen = new Map()
    noteSeen(seen, d0, ['s1'])
    const d1 = typed(d0)
    const one = run(d1, [replace({ find: '3 %', replace: '4 %', ids: ['card'] })])
    if (!one.ok) throw new Error(one.error)
    const g = guardBatch(seen, one.steps)
    expect(g.stale).toEqual([])
    seen = g.next
    expect(JSON.stringify(one.deck.slides[0]!.components[0])).toContain('4 % typed by the person')
    const two = run(one.deck, [rewrite('from an old read')])
    if (!two.ok) throw new Error(two.error)
    expect(guardBatch(seen, two.steps).stale.map((s) => s.ids)).toEqual([['card']])
  })
  it('an object still as Claude saw it stays seen after a replace', () => {
    const d0 = deck()
    let seen: Seen = new Map()
    noteSeen(seen, d0, ['s1'])
    const one = run(d0, [replace({ find: '3 %', replace: '4 %', ids: ['card'] })])
    if (!one.ok) throw new Error(one.error)
    seen = guardBatch(seen, one.steps).next
    const two = run(one.deck, [rewrite('fine')])
    expect(two.ok && guardBatch(seen, two.steps).stale).toEqual([])
  })
})

describe('the guard lets text.replace through', () => {
  it('needs no read, keeps what it changed unseen, and other commands in the batch are still guarded', () => {
    const d0 = deck()
    const seen: Seen = new Map()
    const r = run(d0, [replace({ find: '3 %', replace: '4 %' })])
    if (!r.ok) throw new Error(r.error)
    expect(guardBatch(seen, r.steps).stale).toEqual([])
    // Rewriting the whole card after it is still refused: Claude has not read it.
    const both = run(d0, [replace({ find: '3 %', replace: '4 %' }), { id: 'objects.update', params: { slideId: 's1', ids: ['card'], patch: [{ path: 'props.fontSize', value: 20 }] } }])
    if (!both.ok) throw new Error(both.error)
    expect(guardBatch(seen, both.steps).stale.map((s) => s.ids)).toEqual([['card']])
    // Seen first: the replace, then a change of the same card in the same batch, both go ahead.
    noteSeen(seen, d0, ['s1'])
    expect(guardBatch(seen, both.steps).stale).toEqual([])
  })
})

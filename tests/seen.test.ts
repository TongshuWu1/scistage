import { describe, expect, it } from 'vitest'
import { parseDeck, type Deck } from '@core/schema'
import { runBatch, type BatchCommand } from '../src/mcp/batch'
import { noteOwn, noteSeen, noteShown, staleChanges, staleText, type Seen } from '../src/mcp/seen'

const para = (text: string) => ({ type: 'p', list: null, level: 0, runs: [{ text }] })
const start = (): Deck => {
  const r = parseDeck(
    JSON.stringify({
      schemaVersion: 2,
      title: 't',
      slides: [
        {
          id: 's1',
          notes: 'say hello',
          components: [
            { id: 'a', type: 'text', layout: { x: 100, y: 100, w: 600, h: 100 }, props: { content: [para('was 12 %')] } },
            { id: 'b', type: 'text', layout: { x: 100, y: 300, w: 600, h: 100 }, props: { content: [para('other')] } }
          ]
        },
        { id: 's2', components: [{ id: 'c', type: 'text', layout: { x: 100, y: 100, w: 600, h: 100 }, props: { content: [para('two')] } }] }
      ]
    })
  )
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const run = (deck: Deck, commands: BatchCommand[]): Deck => {
  const r = runBatch(deck, commands)
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const setText = (id: string, text: string, slideId = 's1'): BatchCommand => ({ id: 'objects.update', params: { slideId, ids: [id], patch: [{ path: 'props.content', value: [para(text)] }] } })
const moveTo = (id: string, x: number, slideId = 's1'): BatchCommand => ({ id: 'objects.update', params: { slideId, ids: [id], patch: [{ path: 'layout.x', value: x }] } })

describe('never overwrite what Claude has not seen', () => {
  it('trial 2 (f): a rewrite of a text the person typed in since Claude read it is refused, then goes ahead on the shown state', () => {
    const seen: Seen = new Map()
    const d0 = start()
    noteSeen(seen, d0, ['s1'])
    // The person types into "a".
    const d1 = run(d0, [setText('a', 'was 12 % with the baseline')])
    // Claude rewrites "a" from its old read.
    const stale = staleChanges(seen, d1, run(d1, [setText('a', 'was 12 %, smaller')]))
    expect(stale).toEqual([{ slideId: 's1', ids: ['a'], unseen: [], notes: false, motion: false }])
    const text = staleText(d1, stale)
    expect(text).toMatch(/^Nothing was changed/)
    expect(text).toContain('- Slide 1 (s1): a changed since you read it.')
    expect(text).toContain('was 12 % with the baseline')
    // The refusal showed it: the same batch, rebuilt on what it showed, goes ahead.
    noteShown(seen, d1, stale)
    const d2 = run(d1, [setText('a', 'was 12 % with the baseline, smaller')])
    expect(staleChanges(seen, d1, d2)).toEqual([])
  })

  it('a person\'s change to another object of the same slide does not stop Claude', () => {
    const seen: Seen = new Map()
    const d0 = start()
    noteSeen(seen, d0, ['s1'])
    const d1 = run(d0, [setText('b', 'typed by hand')])
    expect(staleChanges(seen, d1, run(d1, [setText('a', 'Claude')]))).toEqual([])
  })

  it('Claude\'s own changes, one after another, need no read in between; new objects are its own', () => {
    const seen: Seen = new Map()
    const d0 = start()
    noteSeen(seen, d0, ['s1'])
    const d1 = run(d0, [setText('a', 'one')])
    expect(staleChanges(seen, d0, d1)).toEqual([])
    noteOwn(seen, d0, d1)
    const d2 = run(d1, [setText('a', 'two'), { id: 'objects.add', params: { slideId: 's1', objects: [{ type: 'text', layout: { x: 900, y: 100, w: 400, h: 100 }, props: { content: [para('new')] } }] } }])
    expect(staleChanges(seen, d1, d2)).toEqual([])
    noteOwn(seen, d1, d2)
    const added = d2.slides[0]!.components.find((c) => !['a', 'b'].includes(c.id))!
    const d3 = run(d2, [setText(added.id, 'changed again')])
    expect(staleChanges(seen, d2, d3)).toEqual([])
  })

  it('objects never read: moving them is fine, changing what they hold or deleting them is refused', () => {
    const seen: Seen = new Map()
    const d0 = start()
    expect(staleChanges(seen, d0, run(d0, [moveTo('c', 300, 's2')]))).toEqual([])
    expect(staleChanges(seen, d0, run(d0, [setText('c', 'x', 's2')]))).toEqual([{ slideId: 's2', ids: ['c'], unseen: ['c'], notes: false, motion: false }])
    expect(staleChanges(seen, d0, run(d0, [{ id: 'objects.delete', params: { slideId: 's2', ids: ['c'] } }]))).toEqual([{ slideId: 's2', ids: ['c'], unseen: ['c'], notes: false, motion: false }])
    // Deleting a slide deletes what is on it.
    const gone = staleChanges(seen, d0, run(d0, [{ id: 'slides.delete', params: { slideId: 's2' } }]))
    expect(gone).toEqual([{ slideId: 's2', ids: ['c'], unseen: ['c'], notes: false, motion: false }])
    expect(staleText(d0, gone)).toContain('c not read yet')
    // A move does not make it seen: Claude still does not know what it holds.
    const d1 = run(d0, [moveTo('c', 300, 's2')])
    noteOwn(seen, d0, d1)
    expect(staleChanges(seen, d1, run(d1, [setText('c', 'x', 's2')]))).toHaveLength(1)
  })

  it('a moved object the person moved again is refused too, once Claude had seen it', () => {
    const seen: Seen = new Map()
    const d0 = start()
    noteSeen(seen, d0, ['s1'])
    const d1 = run(d0, [moveTo('a', 150)])
    expect(staleChanges(seen, d1, run(d1, [moveTo('a', 200)]))).toEqual([{ slideId: 's1', ids: ['a'], unseen: [], notes: false, motion: false }])
  })

  it('speaker notes the person typed are kept like objects', () => {
    const seen: Seen = new Map()
    const d0 = start()
    const notes = (text: string): BatchCommand => ({ id: 'slides.set', params: { slideId: 's1', notes: text } })
    // Not read, and not empty: refused, and the answer says it was not read.
    const unread = staleChanges(seen, d0, run(d0, [notes('new')]))
    expect(unread).toEqual([{ slideId: 's1', ids: [], unseen: [], notes: true, motion: false, unread: ['notes'] }])
    expect(staleText(d0, unread)).toContain('the speaker notes not read yet')
    // Empty notes on a slide never read may be written.
    expect(staleChanges(seen, d0, run(d0, [{ id: 'slides.set', params: { slideId: 's2', notes: 'fine' } }]))).toEqual([])
    noteSeen(seen, d0, ['s1'])
    expect(staleChanges(seen, d0, run(d0, [notes('new')]))).toEqual([])
    const d1 = run(d0, [notes('typed by the person')])
    expect(staleChanges(seen, d1, run(d1, [notes('Claude')]))).toEqual([{ slideId: 's1', ids: [], unseen: [], notes: true, motion: false }])
  })

  it('click steps and triggers made by hand are kept like notes', () => {
    const seen: Seen = new Map()
    const d0 = start()
    noteSeen(seen, d0, ['s1'])
    // The person makes "b" appear on a new click, by hand.
    const d1 = run(d0, [{ id: 'motion.appearOn', params: { slideId: 's1', ids: ['b'], click: 1 } }])
    expect(d1.slides[0]!.beats).toHaveLength(1)
    // Claude, from its old read, adds its own click for "a": that would change the steps it has not seen.
    const stale = staleChanges(seen, d1, run(d1, [{ id: 'motion.appearOn', params: { slideId: 's1', ids: ['a'], click: 1 } }]))
    expect(stale).toEqual([{ slideId: 's1', ids: [], unseen: [], notes: false, motion: true }])
    const text = staleText(d1, stale)
    expect(text).toContain('the click steps or triggers changed since you read them')
    expect(text).toContain('"beats":[')
    // Shown, it may go ahead.
    noteShown(seen, d1, stale)
    expect(staleChanges(seen, d1, run(d1, [{ id: 'motion.appearOn', params: { slideId: 's1', ids: ['a'], click: 2 } }]))).toEqual([])
    // A slide never read: steps may be added while it has none, not once it has some.
    const fresh: Seen = new Map()
    expect(staleChanges(fresh, d0, run(d0, [{ id: 'motion.appearOn', params: { slideId: 's2', ids: ['c'], click: 1 } }]))).toEqual([])
    const gone = staleChanges(fresh, d1, run(d1, [{ id: 'slides.delete', params: { slideId: 's1' } }]))
    expect([gone[0]!.motion, gone[0]!.unread]).toEqual([true, ['notes', 'motion']])
    expect(staleText(d1, gone)).toContain('the click steps and triggers not read yet')
    // Claude's own steps need no read in between.
    const own: Seen = new Map()
    noteSeen(own, d0, ['s1'])
    const d2 = run(d0, [{ id: 'motion.appearOn', params: { slideId: 's1', ids: ['a'], click: 1 } }])
    noteOwn(own, d0, d2)
    expect(staleChanges(own, d2, run(d2, [{ id: 'motion.appearOn', params: { slideId: 's1', ids: ['b'], click: 2 } }]))).toEqual([])
  })

  it('compares by value when the deck was read again from its file (no false refusals)', () => {
    const seen: Seen = new Map()
    const d0 = start()
    noteSeen(seen, d0, ['s1'])
    const copy = parseDeck(JSON.stringify(d0))
    if (!copy.ok) throw new Error(copy.error)
    expect(copy.deck.slides[0]!.components[0]).not.toBe(d0.slides[0]!.components[0])
    expect(staleChanges(seen, copy.deck, run(copy.deck, [setText('a', 'fine')]))).toEqual([])
  })

  it('after Claude\'s undo, the restored objects count as seen; a person\'s redo makes them stale again', () => {
    const seen: Seen = new Map()
    const d0 = start()
    noteSeen(seen, d0, ['s1'])
    const d1 = run(d0, [setText('a', 'Claude')])
    noteOwn(seen, d0, d1)
    // Claude's undo: back to d0.
    noteOwn(seen, d1, d0)
    expect(staleChanges(seen, d0, run(d0, [setText('a', 'again')]))).toEqual([])
    // The person presses Ctrl+Y: d1 is back, which Claude no longer counts as what it saw.
    expect(staleChanges(seen, d1, run(d1, [setText('a', 'again')]))).toHaveLength(1)
  })

  it('inside a group: each child is its own object', () => {
    const seen: Seen = new Map()
    const d0 = run(start(), [{ id: 'objects.group', params: { slideId: 's1', ids: ['a', 'b'] } }])
    noteSeen(seen, d0, ['s1'])
    const g = d0.slides[0]!.components[0]!
    const d1 = run(d0, [{ id: 'objects.update', params: { slideId: 's1', groupId: g.id, ids: ['b'], patch: [{ path: 'props.content', value: [para('person')] }] } }])
    // The person changed b: Claude may still change a, in the same group.
    expect(staleChanges(seen, d1, run(d1, [{ id: 'objects.update', params: { slideId: 's1', groupId: g.id, ids: ['a'], patch: [{ path: 'props.content', value: [para('Claude')] }] } }]))).toEqual([])
    expect(staleChanges(seen, d1, run(d1, [{ id: 'objects.update', params: { slideId: 's1', groupId: g.id, ids: ['b'], patch: [{ path: 'props.content', value: [para('Claude')] }] } }]))).toHaveLength(1)
  })
})

describe('objects.update takes "layout" as one value', () => {
  it('sets x, y, w and h, or some of them, and refuses other keys', () => {
    const d = run(start(), [{ id: 'objects.update', params: { slideId: 's1', ids: ['a'], patch: [{ path: 'layout', value: { x: 980, y: 300, w: 820, h: 512 } }] } }])
    expect((d.slides[0]!.components[0] as { layout: unknown }).layout).toEqual({ x: 980, y: 300, w: 820, h: 512 })
    const e = run(start(), [{ id: 'objects.update', params: { slideId: 's1', ids: ['a'], patch: [{ path: 'layout', value: { y: 50 } }] } }])
    expect((e.slides[0]!.components[0] as { layout: unknown }).layout).toEqual({ x: 100, y: 50, w: 600, h: 100 })
    const bad = runBatch(start(), [{ id: 'objects.update', params: { slideId: 's1', ids: ['a'], patch: [{ path: 'layout', value: { z: 1 } }] } }])
    expect(!bad.ok && bad.error).toMatch(/"layout.z" is not a property path/)
  })
})

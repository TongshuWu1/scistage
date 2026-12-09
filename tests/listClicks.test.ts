import { describe, expect, it } from 'vitest'
import { runCommand, runCommandAt } from '@core/commands'
import { commit, initHistory, undo } from '@core/history'
import { appearsOn, clickCount, emptyClicksRemoved } from '@core/motion'
import { parseDeck, SCHEMA_VERSION, type Deck } from '@core/schema'
import { oldDataStillWorks } from './oldData'

// X1 (audit of PR 102, design 23:48 UTC Dec 8): a list set back from "one by one" to "all at once" takes out the
// empty stored clicks in the range its paragraphs used, in the same step; later clicks move up.

const p = (text: string) => ({ type: 'p', runs: [{ text }] })
const text = (id: string, reveal: string, n: number, y = 300) => ({ id, type: 'text', layout: { x: 100, y, w: 1000, h: 200 }, props: { reveal, content: Array.from({ length: n }, (_, i) => p(`${id} ${i + 1}`)) } })
const appear = (id: string, target: string) => ({ id, target, clip: 'appear', at: 0 })
function deck(components: unknown[], beats: unknown[], uses?: unknown[]): Deck {
  const r = parseDeck(JSON.stringify({ schemaVersion: SCHEMA_VERSION, title: 'X1', slides: [{ id: 's', components, beats, ...(uses ? { uses } : {}) }] }))
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const allAtOnce = (d: Deck, ids: string[]) => {
  const r = runCommand(d, 'objects.update', { slideId: 's', ids, patch: [{ path: 'props.reveal', value: 'all' }] })
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const ids = (d: Deck) => d.slides[0]!.beats.map((b) => b.id)

describe('X1: back to all at once removes the empty clicks the list used', () => {
  // Three bullets on click 1, then the title on "a new click" (R1: after the padding).
  const base = () => deck([text('title', 'all', 1, 40), text('list', 'paragraphs', 3)], [{ id: 'k1', items: [appear('in', 'list')] }, { id: 'e2', items: [] }, { id: 'e3', items: [] }, { id: 'k4', items: [appear('t', 'title')] }])

  it('the title comes right after the list, in one undo step', () => {
    const d = base()
    expect(appearsOn(d.slides[0]!, 'title')).toBe(4)
    const after = allAtOnce(d, ['list'])
    expect(ids(after)).toEqual(['k1', 'k4'])
    expect(appearsOn(after.slides[0]!, 'title')).toBe(2)
    expect(clickCount(after.slides[0]!)).toBe(2)
    expect(emptyClicksRemoved(d.slides[0]!, after.slides[0]!)).toBe(2)
    expect(undo(commit(initHistory(d), after)).present).toBe(d)
  })

  it('the same from the editor while it shows a later click (runCommandAt): still just the two', () => {
    const d = base()
    const r = runCommandAt(d, { slideId: 's', click: 4 }, 'objects.update', { slideId: 's', ids: ['list'], patch: [{ path: 'props.reveal', value: 'all' }] })
    expect(r.ok && ids(r.deck)).toEqual(['k1', 'k4'])
  })

  it('a click with animations in that range stays; only the empty ones go', () => {
    const d = deck(
      [text('title', 'all', 1, 40), text('list', 'paragraphs', 3), text('note', 'all', 1, 800)],
      [{ id: 'k1', items: [appear('in', 'list')] }, { id: 'k2', items: [appear('n', 'note')] }, { id: 'e3', items: [] }, { id: 'k4', items: [appear('t', 'title')] }]
    )
    const after = allAtOnce(d, ['list'])
    expect(ids(after)).toEqual(['k1', 'k2', 'k4'])
    expect(emptyClicksRemoved(d.slides[0]!, after.slides[0]!)).toBe(1)
  })

  it('empty clicks after the range, and an empty click another list still uses, stay', () => {
    const d = deck(
      [text('a', 'paragraphs', 3), text('b', 'paragraphs', 4, 600)],
      [{ id: 'k1', items: [appear('ai', 'a'), appear('bi', 'b')] }, { id: 'e2', items: [] }, { id: 'e3', items: [] }, { id: 'e4', items: [] }, { id: 'e5', items: [] }]
    )
    const after = allAtOnce(d, ['a'])
    expect(ids(after)).toEqual(['k1', 'e2', 'e3', 'e4', 'e5'])
  })

  it('an empty click a module use names stays', () => {
    const d = deck(
      [text('list', 'paragraphs', 3), text('x', 'all', 1, 800)],
      [{ id: 'k1', items: [appear('in', 'list')] }, { id: 'e2', items: [] }, { id: 'e3', items: [] }],
      [{ id: 'u-1', module: 'focus', slots: { target: [] }, knobs: {}, at: { beat: 'e2' } }]
    )
    expect(ids(allAtOnce(d, ['list']))).toEqual(['k1', 'e2'])
  })

  it('a list there from the start (old data, paragraphs on clicks 0 to 2) frees clicks 1 and 2', () => {
    const d = deck([text('list', 'paragraphs', 3), text('title', 'all', 1, 40)], [{ id: 'e1', items: [] }, { id: 'e2', items: [] }, { id: 'k3', items: [appear('t', 'title')] }])
    const after = allAtOnce(d, ['list'])
    expect(ids(after)).toEqual(['k3'])
    expect(appearsOn(after.slides[0]!, 'title')).toBe(1)
  })

  it('switching to one by one, or any other edit, removes nothing', () => {
    const d = base()
    const r = runCommand(d, 'objects.update', { slideId: 's', ids: ['title'], patch: [{ path: 'props.reveal', value: 'paragraphs' }] })
    expect(r.ok && ids(r.deck)).toEqual(['k1', 'e2', 'e3', 'k4'])
    const m = runCommand(d, 'objects.move', { slideId: 's', ids: ['list'], dx: 10, dy: 0 })
    expect(m.ok && ids(m.deck)).toEqual(['k1', 'e2', 'e3', 'k4'])
  })

  it('old data: a box already all at once with leftover empty clicks keeps them, and everyday commands work', () => {
    const d = deck([text('title', 'all', 1, 40), text('list', 'all', 3)], [{ id: 'k1', items: [appear('in', 'list')] }, { id: 'e2', items: [] }, { id: 'e3', items: [] }, { id: 'k4', items: [appear('t', 'title')] }])
    oldDataStillWorks(d, 's')
    const m = runCommand(d, 'objects.move', { slideId: 's', ids: ['list', 'title'], dx: 10, dy: 0 })
    expect(m.ok && ids(m.deck)).toEqual(['k1', 'e2', 'e3', 'k4'])
  })
})

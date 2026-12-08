import { describe, expect, it } from 'vitest'
import { runCommand, type CommandId } from '@core/commands'
import { sampleDeck } from '@core/sample'
import type { Deck } from '@core/schema'
import { viewAfterStep } from '@core/undoView'

function run<K extends CommandId>(from: Deck, id: K, params: Parameters<typeof runCommand<K>>[2]): Deck {
  const r = runCommand(from, id, params)
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const deck = sampleDeck
const s = (i: number): string => deck.slides[i]!.id

describe('W8: what the editor shows after the person undoes or redoes', () => {
  it('an undone delete on another slide: go there and select the object that came back', () => {
    const after = run(deck, 'objects.delete', { slideId: s(1), ids: ['eq-1'] })
    // Undo: from `after` back to `deck`, with the person on slide 3.
    expect(viewAfterStep(after, deck, s(2), null)).toEqual({ slideId: s(1), jump: true, groupId: null, select: ['eq-1'] })
    // Redo of the delete: go there, nothing to select.
    expect(viewAfterStep(deck, after, s(2), null)).toEqual({ slideId: s(1), jump: true, groupId: null, select: [] })
  })

  it('two deleted objects come back: both are selected', () => {
    const after = run(deck, 'objects.delete', { slideId: s(1), ids: ['eq-1', 'text-6'] })
    expect(viewAfterStep(after, deck, s(1), null)).toEqual({ slideId: s(1), jump: false, groupId: null, select: ['eq-1', 'text-6'] })
  })

  it('an undone slide delete lands on the restored slide, selecting nothing', () => {
    const after = run(deck, 'slides.delete', { slideId: s(1) })
    expect(viewAfterStep(after, deck, s(0), null)).toEqual({ slideId: s(1), jump: true, groupId: null, select: [] })
  })

  it('a change on the current slide: no jump', () => {
    const after = run(deck, 'objects.delete', { slideId: s(1), ids: ['eq-1'] })
    expect(viewAfterStep(after, deck, s(1), null)?.jump).toBe(false)
  })

  it('a slide move: nothing to jump to, the current slide is followed by id', () => {
    const after = run(deck, 'slides.move', { slideId: s(0), toIndex: 2 })
    expect(viewAfterStep(after, deck, s(1), null)).toEqual({ slideId: s(1), jump: false, groupId: null, select: null })
  })

  it('a deck-wide change (footer): no jump, selection left alone', () => {
    const after = run(deck, 'deck.set', { footer: { number: false } })
    expect(viewAfterStep(after, deck, s(2), null)).toEqual({ slideId: s(2), jump: false, groupId: null, select: null })
  })

  it('notes on another slide: a jump that selects nothing', () => {
    const after = run(deck, 'slides.set', { slideId: s(1), notes: 'Say it slowly' })
    expect(viewAfterStep(after, deck, s(0), null)).toEqual({ slideId: s(1), jump: true, groupId: null, select: [] })
  })

  it('the current slide is gone (an undone Add slide): the editor keeps its old behaviour', () => {
    const after = run(deck, 'slides.add', { afterSlideId: s(0) })
    const added = after.slides[1]!.id
    expect(viewAfterStep(after, deck, added, null)).toBeNull()
  })

  it('inside an entered group: a change to one of its children stays inside and selects it', () => {
    const grouped = run(deck, 'objects.group', { slideId: s(1), ids: ['text-5', 'eq-1'] })
    const g = grouped.slides[1]!.components.find((c) => c.type === 'group')!
    const moved = run(grouped, 'objects.update', { slideId: s(1), groupId: g.id, ids: ['eq-1'], patch: [{ path: 'layout.x', value: 40 }] })
    expect(viewAfterStep(moved, grouped, s(1), g.id)).toEqual({ slideId: s(1), jump: false, groupId: g.id, select: ['eq-1'] })
  })

  it('inside a group, a child moved past the group\'s edge: only that child is selected (audit U1 of PR 91)', () => {
    const grouped = run(deck, 'objects.group', { slideId: s(1), ids: ['text-5', 'eq-1'] })
    const g = grouped.slides[1]!.components.find((c) => c.type === 'group')!
    // Left of the group's box: the box re-fits, and the sibling's place in the group is rewritten although it did not move.
    const moved = run(grouped, 'objects.update', { slideId: s(1), groupId: g.id, ids: ['eq-1'], patch: [{ path: 'layout.x', value: -200 }] })
    const sib = (d: Deck) => (d.slides[1]!.components.find((c) => c.id === g.id) as Extract<Deck['slides'][number]['components'][number], { type: 'group' }>).children.find((c) => c.id === 'text-5')!
    expect(sib(moved)).not.toBe(sib(grouped)) // the cause: the re-fit gave the sibling a new stored place
    expect(viewAfterStep(moved, grouped, s(1), g.id)).toEqual({ slideId: s(1), jump: false, groupId: g.id, select: ['eq-1'] })
    expect(viewAfterStep(grouped, moved, s(1), g.id)).toEqual({ slideId: s(1), jump: false, groupId: g.id, select: ['eq-1'] })
  })

  it('inside a group, a change outside it: leave the group and select at the top level', () => {
    const grouped = run(deck, 'objects.group', { slideId: s(1), ids: ['text-5', 'eq-1'] })
    const g = grouped.slides[1]!.components.find((c) => c.type === 'group')!
    const gone = run(grouped, 'objects.delete', { slideId: s(1), ids: ['text-6'] })
    expect(viewAfterStep(gone, grouped, s(1), g.id)).toEqual({ slideId: s(1), jump: false, groupId: null, select: ['text-6'] })
  })

  it('hidden objects that come back are not selected', () => {
    const hidden = run(deck, 'objects.update', { slideId: s(1), ids: ['eq-1'], patch: [{ path: 'hidden', value: true }] })
    const gone = run(hidden, 'objects.delete', { slideId: s(1), ids: ['eq-1'] })
    expect(viewAfterStep(gone, hidden, s(1), null)?.select).toEqual(null)
  })
})

describe('W8: slide-level steps', () => {
  it('an undone layout change on the current slide selects nothing, so the panel stays on the slide', () => {
    const s1 = sampleDeck.slides[1]!.id
    const r = runCommand(sampleDeck, 'slides.setLayout', { slideId: s1, layout: 'two' })
    if (!r.ok) throw new Error(r.error)
    expect(viewAfterStep(r.deck, sampleDeck, s1, null)).toEqual({ slideId: s1, jump: false, groupId: null, select: null })
  })
})

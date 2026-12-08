import { describe, expect, it } from 'vitest'
import { commit, dropLastStep, foldLastStep, initHistory, redo, redoLabel, undo, undoLabel } from '@core/history'
import { fixture } from './fixture'

const v = (n: number) => ({ ...fixture, title: `v${n}` })

describe('undo history', () => {
  it('undoes and redoes in order', () => {
    const [a, b, c] = [v(1), v(2), v(3)]
    let h = commit(commit(initHistory(a), b), c)
    h = undo(h)
    expect(h.present).toBe(b)
    h = undo(h)
    expect(h.present).toBe(a)
    expect(undo(h)).toBe(h) // nothing left
    h = redo(redo(h))
    expect(h.present).toBe(c)
    expect(redo(h)).toBe(h)
  })

  it('a new edit after undo discards the redo branch', () => {
    let h = commit(commit(initHistory(v(1)), v(2)), v(3))
    h = commit(undo(h), v(4))
    expect(h.future).toHaveLength(0)
    expect(undo(h).present.title).toBe('v2')
  })

  it('merges rapid edits with the same key into one undo step', () => {
    const a = v(1)
    let h = initHistory(a)
    h = commit(h, v(2), 'eq:latex', 1000)
    h = commit(h, v(3), 'eq:latex', 1300)
    h = commit(h, v(4), 'eq:latex', 1600)
    expect(h.past).toHaveLength(1)
    expect(undo(h).present).toBe(a)
  })

  it('does not merge across different keys or after a pause', () => {
    let h = initHistory(v(1))
    h = commit(h, v(2), 'a', 1000)
    h = commit(h, v(3), 'b', 1100)
    h = commit(h, v(4), 'b', 5000)
    expect(h.past).toHaveLength(3)
  })

  it('ignores a commit that changes nothing', () => {
    const h = initHistory(fixture)
    expect(commit(h, fixture)).toBe(h)
  })

  it('remembers what each step was, for the Undo and Redo tooltips', () => {
    let h = commit(initHistory(v(1)), v(2), null, 1000, 'Add slide')
    h = commit(h, v(3), 'k', 2000, 'Move objects')
    h = commit(h, v(4), 'k', 2100, 'Move objects') // merged into the step before
    expect([h.past.length, undoLabel(h), redoLabel(h)]).toEqual([2, 'Move objects', null])
    h = undo(h)
    expect([undoLabel(h), redoLabel(h)]).toEqual(['Add slide', 'Move objects'])
    h = undo(h)
    expect([undoLabel(h), redoLabel(h)]).toEqual([null, 'Add slide'])
    h = redo(h)
    expect([undoLabel(h), redoLabel(h)]).toEqual(['Add slide', 'Move objects'])
    h = commit(h, v(5))
    expect([undoLabel(h), redoLabel(h)]).toEqual([null, null])
    expect(h.pastLabels).toEqual(['Add slide', null])
  })
})

describe('dropLastStep (cleanup C1.2)', () => {
  const same = (x: { title: string }, y: { title: string }): boolean => x.title === y.title
  it('takes the latest step away when the deck is back to the state before it, and leaves nothing to redo', () => {
    let h = commit(commit(initHistory(v(1)), v(2), null, 0, 'two'), v(3), null, 0, 'three')
    h = dropLastStep(h, v(2), same)
    expect([h.past.length, h.present.title, undoLabel(h), h.future.length, redoLabel(h)]).toEqual([1, 'v2', 'two', 0, null])
    expect(redo(h)).toBe(h)
  })
  it('empty history: nothing changes, no step is made', () => {
    const h = initHistory(v(1))
    expect(dropLastStep(h, v(0), same)).toBe(h)
  })
  it('a latest step that did more than that is left as it is', () => {
    const h = commit(commit(initHistory(v(1)), v(2), null, 0, 'two'), v(3), null, 0, 'three')
    expect(dropLastStep(h, v(4), same)).toBe(h)
  })
  it("Claude's step is never taken away", () => {
    const h = commit(initHistory(v(1)), v(2), null, 0, 'Claude: add a trigger')
    expect(dropLastStep(h, v(1), same, (l) => !(l ?? '').startsWith('Claude: '))).toBe(h)
  })
})

describe('foldLastStep (W10.2)', () => {
  it('joins the latest step into the one before, keeping that one\'s name', () => {
    let h = commit(commit(commit(initHistory(v(1)), v(2), null, 0, 'Move'), v(3), null, 0, 'Add text'), v(4), null, 0, 'Change objects')
    h = foldLastStep(h)
    expect([h.past.length, h.present.title, undoLabel(h)]).toEqual([2, 'v4', 'Add text'])
    h = undo(h)
    expect([h.present.title, undoLabel(h), redoLabel(h)]).toEqual(['v2', 'Move', 'Add text'])
    expect(redo(h).present.title).toBe('v4')
  })
  it('with fewer than two steps nothing changes', () => {
    const h = commit(initHistory(v(1)), v(2), null, 0, 'Add text')
    expect(foldLastStep(h)).toBe(h)
  })
})

describe('owner', () => {
  it('stays with the decks through edits, undo and redo, and is null unless given', () => {
    expect(initHistory(v(1)).owner).toBeNull()
    let h = commit(commit(initHistory(v(1), 7), v(2)), v(3))
    expect(h.owner).toBe(7)
    h = undo(h)
    expect(h.owner).toBe(7)
    h = redo(h)
    expect(h.owner).toBe(7)
  })
})

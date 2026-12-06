import { describe, expect, it } from 'vitest'
import { commit, initHistory, redo, undo } from '@core/history'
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
})

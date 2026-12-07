import { describe, expect, it } from 'vitest'
import { commit, initHistory, undo } from '@core/history'
import { parseDeck, type Deck } from '@core/schema'
import { claudeUndo } from '../src/mcp/undo'

const deck = (title: string): Deck => {
  const r = parseDeck(JSON.stringify({ schemaVersion: 2, title, slides: [{ id: 's', components: [] }] }))
  if (!r.ok) throw new Error(r.error)
  return r.deck
}

describe('undo for Claude (only its own latest change)', () => {
  const start = deck('start')
  const a = deck('Claude A')
  const b = deck('Claude B')
  const person = deck('person')

  it('takes back Claude\'s latest change, then the one before, restoring the very same deck objects', () => {
    let h = commit(commit(initHistory(start), a, null, 1, 'Claude: add title'), b, null, 2, 'Claude: add bullets')
    const one = claudeUndo(h, [a, b])
    expect(one.ok).toBe(true)
    if (!one.ok) return
    expect([one.label, one.history.present === a, one.mine]).toEqual(['add bullets', true, [a]])
    h = one.history
    const two = claudeUndo(h, one.mine)
    expect(two.ok && [two.label, two.history.present === start, two.mine.length]).toEqual(['add title', true, 0])
    // Redo brings it back, as Ctrl+Y does after Ctrl+Z.
    expect(two.ok && two.history.future[0] === a).toBe(true)
  })

  it('never takes back or steps across a person\'s change', () => {
    const h = commit(commit(initHistory(start), a, null, 1, 'Claude: add title'), person, null, 2, 'Move objects')
    const r = claudeUndo(h, [a])
    expect(r.ok).toBe(false)
    expect(!r.ok && r.error).toMatch(/"Move objects", was not made by you/)
    // Once the person takes their own change back, Claude's is on top again.
    expect(claudeUndo(undo(h), [a]).ok).toBe(true)
  })

  it('refuses when the person already undid Claude\'s change, when nothing is Claude\'s, and on an empty history', () => {
    const h = commit(initHistory(start), a, null, 1, 'Claude: add title')
    expect(claudeUndo(undo(h), [a]).ok).toBe(false)
    expect(claudeUndo(h, []).ok).toBe(false)
    expect(claudeUndo(initHistory(start), []).ok && 'undid').toBe(false)
    expect(claudeUndo(initHistory(start), []) ).toEqual({ ok: false, error: 'There is nothing to undo.' })
  })
})

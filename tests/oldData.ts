import { expect } from 'vitest'
import { runCommand } from '@core/commands'
import { commit, initHistory, redo, undo } from '@core/history'
import type { Deck } from '@core/schema'

/**
 * The shared "old out-of-rule data" test (design, Dec 8, ui-audit-dec8.md): with something in the file that a new
 * check would refuse, the everyday commands still work on its slide, by command as the editor runs them:
 * Duplicate slide, Duplicate / copy and paste (objects.add of copies), group and ungroup, select all + arrow key
 * (objects.move of everything), and undo / redo. The check itself is tested by the caller: a fresh request for the
 * same thing must still be refused.
 */
export function oldDataStillWorks(deck: Deck, slideId: string): void {
  const slide = deck.slides.find((s) => s.id === slideId)!
  const ids = slide.components.map((c) => c.id)
  const ok = (d: Deck, id: string, p: Record<string, unknown>): Deck => {
    const r = runCommand(d, id, p)
    expect([id, r.ok ? 'ok' : r.error]).toEqual([id, 'ok'])
    return r.ok ? r.deck : d
  }
  ok(deck, 'slides.duplicate', { slideId })
  ok(deck, 'objects.add', { slideId, objects: slide.components.map((c) => ({ ...c, locked: false, hidden: false })) })
  ok(deck, 'objects.move', { slideId, ids, dx: 10, dy: 0 })
  if (ids.length >= 2) {
    const grouped = ok(deck, 'objects.group', { slideId, ids })
    const g = grouped.slides.find((s) => s.id === slideId)!.components.find((c) => c.type === 'group')!
    ok(grouped, 'objects.ungroup', { slideId, ids: [g.id] })
  }
  const moved = ok(deck, 'objects.move', { slideId, ids, dx: 10, dy: 0 })
  const h = commit(initHistory(deck), moved)
  expect(redo(undo(h)).present).toBe(moved)
  expect(undo(h).present).toBe(deck)
}

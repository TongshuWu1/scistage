import { undo, type History } from '../core/history'
import type { Deck } from '../core/schema'

/**
 * The `undo` tool: Claude takes back its own latest change, and only that. `mine` is the deck after each change
 * Claude made in this connection, oldest first. The top undo step is Claude's when the deck now shown is the one
 * its latest change made; anything else (the person changed something since, or already undid it) is refused,
 * so Claude never takes back a person's edit or steps across one. Undoing goes back through the history itself,
 * so the earlier deck comes back as the very same object, and Ctrl+Y (redo) brings the change back.
 */
export function claudeUndo(h: History, mine: readonly Deck[]): { ok: true; history: History; label: string; mine: Deck[] } | { ok: false; error: string } {
  const top = h.pastLabels.at(-1) ?? null
  if (h.past.length === 0) return { ok: false, error: 'There is nothing to undo.' }
  if (mine.length === 0 || mine.at(-1) !== h.present) {
    const what = top ? `"${top}"` : 'the latest change'
    return { ok: false, error: `Nothing was undone: the latest change, ${what}, was not made by you in this connection. Only your own latest change can be undone; ask the user, who can press Ctrl+Z.` }
  }
  return { ok: true, history: undo(h), label: (top ?? 'edit').replace(/^Claude: /, ''), mine: mine.slice(0, -1) }
}

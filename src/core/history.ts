import type { Deck } from './schema'

/** Undo/redo as a list of immutable deck snapshots. */
export interface History {
  past: Deck[]
  present: Deck
  future: Deck[]
  lastKey: string | null
  lastTime: number
}

const LIMIT = 200
/** Edits with the same key within this window merge into one undo step (e.g. typing). */
const MERGE_MS = 1000

export function initHistory(deck: Deck): History {
  return { past: [], present: deck, future: [], lastKey: null, lastTime: 0 }
}

export function commit(h: History, deck: Deck, key: string | null = null, now: number = Date.now()): History {
  if (deck === h.present) return h
  const merge = key !== null && key === h.lastKey && now - h.lastTime < MERGE_MS && h.past.length > 0
  const past = merge ? h.past : [...h.past, h.present].slice(-LIMIT)
  return { past, present: deck, future: [], lastKey: key, lastTime: now }
}

export function undo(h: History): History {
  const prev = h.past[h.past.length - 1]
  if (!prev) return h
  return { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future], lastKey: null, lastTime: 0 }
}

export function redo(h: History): History {
  const next = h.future[0]
  if (!next) return h
  return { past: [...h.past, h.present], present: next, future: h.future.slice(1), lastKey: null, lastTime: 0 }
}

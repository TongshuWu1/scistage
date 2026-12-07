import type { Deck } from './schema'

/** Undo/redo as a list of immutable deck snapshots. */
export interface History {
  past: Deck[]
  present: Deck
  future: Deck[]
  lastKey: string | null
  lastTime: number
  /** What each step was, in plain words ("Move objects"): `pastLabels[i]` is the change made on top of `past[i]`. */
  pastLabels: (string | null)[]
  /** `futureLabels[i]` is the change that redo makes to arrive at `future[i]`. */
  futureLabels: (string | null)[]
}

const LIMIT = 200
/** Edits with the same key within this window merge into one undo step (e.g. typing). */
const MERGE_MS = 1000

export function initHistory(deck: Deck): History {
  return { past: [], present: deck, future: [], lastKey: null, lastTime: 0, pastLabels: [], futureLabels: [] }
}

export function commit(h: History, deck: Deck, key: string | null = null, now: number = Date.now(), label: string | null = null): History {
  if (deck === h.present) return h
  const merge = key !== null && key === h.lastKey && now - h.lastTime < MERGE_MS && h.past.length > 0
  const past = merge ? h.past : [...h.past, h.present].slice(-LIMIT)
  const pastLabels = merge ? h.pastLabels : [...h.pastLabels, label].slice(-LIMIT)
  return { past, present: deck, future: [], lastKey: key, lastTime: now, pastLabels, futureLabels: [] }
}

export function undo(h: History): History {
  const prev = h.past[h.past.length - 1]
  if (!prev) return h
  return {
    past: h.past.slice(0, -1),
    present: prev,
    future: [h.present, ...h.future],
    lastKey: null,
    lastTime: 0,
    pastLabels: h.pastLabels.slice(0, -1),
    futureLabels: [h.pastLabels.at(-1) ?? null, ...h.futureLabels]
  }
}

export function redo(h: History): History {
  const next = h.future[0]
  if (!next) return h
  return {
    past: [...h.past, h.present],
    present: next,
    future: h.future.slice(1),
    lastKey: null,
    lastTime: 0,
    pastLabels: [...h.pastLabels, h.futureLabels[0] ?? null],
    futureLabels: h.futureLabels.slice(1)
  }
}

/** What Undo would take back and what Redo would do again, for tooltips. */
export const undoLabel = (h: History): string | null => (h.past.length > 0 ? (h.pastLabels.at(-1) ?? null) : null)
export const redoLabel = (h: History): string | null => (h.future.length > 0 ? (h.futureLabels[0] ?? null) : null)

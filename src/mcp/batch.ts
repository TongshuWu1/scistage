import { runCommand } from '../core/commands'
import type { Deck } from '../core/schema'
import { newRefusedLinks, refusedLinkText } from './links'

/**
 * run_commands: a list of commands applied as one change. All or nothing: the deck only changes when
 * every command worked. Pure, so the renderer can commit the result as one undo step.
 */

export interface BatchCommand {
  id: string
  params: unknown
}

/** One command of a batch, with the deck before and after it. */
export interface BatchStep {
  id: string
  before: Deck
  after: Deck
}
export type BatchOutcome = { ok: true; deck: Deck; results: unknown[]; steps: BatchStep[] } | { ok: false; index: number; error: string }

/** "$2.ids.0": the result of command 2 (counted from 1), field ids, item 0. */
const REF = /^\$(\d+)\.([A-Za-z0-9_.]+)$/

/** Replace "$n.path" strings in params with values from earlier results. Unknown references are an error. */
export function resolveRefs(value: unknown, results: unknown[]): unknown {
  if (typeof value === 'string') {
    const m = REF.exec(value)
    if (!m) return value
    const n = Number(m[1])
    if (n < 1 || n > results.length) throw new Error(`"${value}" points at command ${n}, but only commands 1 to ${results.length} came before this one.`)
    let v: unknown = results[n - 1]
    for (const key of m[2]!.split('.')) {
      if (v === null || typeof v !== 'object' || !(key in (v as object))) throw new Error(`"${value}": the result of command ${n} has no "${m[2]}".`)
      v = (v as Record<string, unknown>)[key]
    }
    return v
  }
  if (Array.isArray(value)) return value.map((v) => resolveRefs(v, results))
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveRefs(v, results)]))
  return value
}

export function runBatch(deck: Deck, commands: BatchCommand[]): BatchOutcome {
  if (!Array.isArray(commands) || commands.length === 0) return { ok: false, index: 0, error: 'There are no commands to run.' }
  let now = deck
  const results: unknown[] = []
  const steps: BatchStep[] = []
  for (let i = 0; i < commands.length; i++) {
    const c = commands[i]!
    if (typeof c !== 'object' || c === null || typeof c.id !== 'string') return { ok: false, index: i + 1, error: `Command ${i + 1} needs an "id" and "params".` }
    let params: unknown
    try {
      params = resolveRefs(c.params ?? {}, results)
    } catch (e) {
      return { ok: false, index: i + 1, error: (e as Error).message }
    }
    const r = runCommand(now, c.id, params)
    if (!r.ok) return { ok: false, index: i + 1, error: r.error }
    // Only links that can be followed safely are taken from Claude (W15.3); what the presentation held already is left alone.
    const link = newRefusedLinks(deck, now, r.deck)[0]
    if (link !== undefined) return { ok: false, index: i + 1, error: refusedLinkText(link) }
    steps.push({ id: c.id, before: now, after: r.deck })
    now = r.deck
    results.push(r.result)
  }
  return { ok: true, deck: now, results, steps }
}

/** The ids of the slides that are different in `after`, in slide order. Unchanged slides keep their object identity. */
export function touchedSlides(before: Deck, after: Deck): string[] {
  const old = new Map(before.slides.map((s) => [s.id, s]))
  return after.slides.filter((s) => old.get(s.id) !== s).map((s) => s.id)
}

/** The ids of top-level objects on a slide that are new or changed between two versions of it. */
export function changedObjects(before: Deck, after: Deck, slideId: string): string[] {
  const a = before.slides.find((s) => s.id === slideId)
  const b = after.slides.find((s) => s.id === slideId)
  if (!b) return []
  const old = new Map((a?.components ?? []).map((c) => [c.id, c]))
  return b.components.filter((c) => old.get(c.id) !== c).map((c) => c.id)
}

/** "Claude: add method overview" — what the undo history and the activity list call a batch. */
export function batchLabel(label: unknown): string {
  const text = typeof label === 'string' ? label.replace(/\s+/g, ' ').trim().slice(0, 80) : ''
  return `Claude: ${text || 'edit'}`
}

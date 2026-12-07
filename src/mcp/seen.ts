import { forAgent } from '../core/htmlOut'
import { changedPaths } from '../core/motion'
import type { Component, Deck, Slide } from '../core/schema'
import type { BatchStep } from './batch'

/**
 * "Never overwrite what Claude has not seen" (AI trial 2, request f): a person's typing was lost when Claude rewrote
 * a text from what it had read earlier. So, per connection, SciStage remembers the version of each object that Claude
 * last SAW: one it read (get_slide), or one its own change made. A batch that changes or deletes an object that
 * differs from that version now (the person edited it since) is refused as a whole, and the answer carries the
 * object as it is now, so Claude can build on it without another read.
 *
 * Objects Claude never saw: moving or resizing them is fine (layouts, align), but changing what they hold (text,
 * style, any prop) or deleting them is refused the same way. Adding objects is always fine. A slide's speaker notes
 * count as one more object of the slide (key NOTES), and so do its click steps and triggers together (key MOTION), so
 * typed notes and steps made by hand are kept too. Notes or steps nobody has read may be written only while empty.
 *
 * A version is the object itself: decks are never changed in place, so an object nobody touched is the very same
 * object. When it is not (the presentation was read again from its file, say), the two are compared by value, so the
 * guard never refuses because of a copy. A group's version is the group without its children: each child is an
 * object of its own.
 */

/** The key of a slide's speaker notes in a Seen map. */
export const NOTES = '#notes'
/** The key of a slide's click animations and triggers (beats, triggers) in a Seen map. */
export const MOTION = '#motion'
/** What a slide plays: its clicks and its triggers, as one value. */
const motionOf = (slide: Slide): unknown => ({ beats: slide.beats, triggers: slide.triggers ?? [] })
const motionEmpty = (slide: Slide): boolean => slide.beats.length === 0 && (slide.triggers ?? []).length === 0
const sameMotion = (a: Slide, b: Slide): boolean => (a.beats === b.beats && a.triggers === b.triggers) || same(motionOf(a), motionOf(b))
/** For each slide and object (`slideId \u0000 objectId`): the version Claude last saw. */
export type Seen = Map<string, unknown>

const keyOf = (slideId: string, id: string): string => `${slideId}\u0000${id}`

/** Every object of a slide, those inside groups too, by id. */
function itemsOf(slide: Slide | undefined): Map<string, Component> {
  const out = new Map<string, Component>()
  const walk = (cs: readonly Component[]): void => {
    for (const c of cs) {
      out.set(c.id, c)
      if (c.type === 'group') walk(c.children)
    }
  }
  if (slide) walk(slide.components)
  return out
}

/** Object keys in a fixed order, so that two copies of one value give the same text. */
function canon(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x))
}
const selfOf = (c: Component): unknown => (c.type === 'group' ? { ...c, children: undefined } : c)
/** The same version: the same object, or (after a copy) the same value. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  return canon(a) === canon(b)
}
const sameItem = (a: Component, b: Component): boolean => a === b || same(selfOf(a), selfOf(b))

/** Claude read these slides (get_slide): what they hold now is what it has seen. */
export function noteSeen(seen: Seen, deck: Deck, slideIds: readonly string[] | 'all'): void {
  for (const slide of deck.slides) {
    if (slideIds !== 'all' && !slideIds.includes(slide.id)) continue
    for (const [id, c] of itemsOf(slide)) seen.set(keyOf(slide.id, id), selfOf(c))
    seen.set(keyOf(slide.id, NOTES), slide.notes)
    seen.set(keyOf(slide.id, MOTION), motionOf(slide))
  }
}

/** Claude has been shown these objects as they are now (in a refusal). */
export function noteShown(seen: Seen, deck: Deck, stale: readonly Stale[]): void {
  for (const s of stale) {
    const slide = deck.slides.find((x) => x.id === s.slideId)
    const items = itemsOf(slide)
    for (const id of s.ids) {
      const c = items.get(id)
      if (c) seen.set(keyOf(s.slideId, id), selfOf(c))
      else seen.delete(keyOf(s.slideId, id))
    }
    if (s.notes && slide) seen.set(keyOf(s.slideId, NOTES), slide.notes)
    if (s.motion && slide) seen.set(keyOf(s.slideId, MOTION), motionOf(slide))
  }
}

/**
 * Claude's own change (a batch, or its undo) went from `before` to `after`: the objects it made or changed are now
 * seen as they are. An object it had never seen stays unseen, even when the change moved it: Claude still does not
 * know what it holds.
 */
export function noteOwn(seen: Seen, before: Deck, after: Deck, onlyIfCurrent = false): void {
  // onlyIfCurrent (a step that worked on the deck as it is now, text.replace): an object Claude had seen counts as
  // seen afterwards only if it was still the version Claude saw. Otherwise the person's edit in between would be
  // laundered into "seen", and Claude could rewrite it from an old read.
  const current = (k: string, prev: unknown): boolean => !onlyIfCurrent || same(seen.get(k), prev)
  const old = new Map(before.slides.map((s) => [s.id, s]))
  for (const slide of after.slides) {
    const was = old.get(slide.id)
    old.delete(slide.id)
    if (was === slide) continue
    const a = itemsOf(was)
    const b = itemsOf(slide)
    for (const [id, c] of b) {
      const prev = a.get(id)
      if (prev === c) continue
      const k = keyOf(slide.id, id)
      if (!prev || (seen.has(k) && current(k, selfOf(prev)))) seen.set(k, selfOf(c))
    }
    for (const id of a.keys()) if (!b.has(id)) seen.delete(keyOf(slide.id, id))
    const nk = keyOf(slide.id, NOTES)
    // Notes and steps Claude wrote where there were none: it knows all of them.
    if (!was || (was.notes !== slide.notes && ((seen.has(nk) && current(nk, was.notes)) || was.notes.trim() === ''))) seen.set(nk, slide.notes)
    const mk = keyOf(slide.id, MOTION)
    if (!was || (!sameMotion(was, slide) && ((seen.has(mk) && current(mk, motionOf(was))) || motionEmpty(was)))) seen.set(mk, motionOf(slide))
  }
  // Slides that are gone: nothing of them is left to see.
  for (const id of old.keys()) for (const k of [...seen.keys()]) if (k.startsWith(`${id}\u0000`)) seen.delete(k)
}

/** Objects of one slide that a batch may not change: the person changed them since Claude saw them, or Claude never saw them. */
export interface Stale {
  slideId: string
  /** All of them, in slide order. */
  ids: string[]
  /** Those Claude never saw (the rest changed after it saw them). */
  unseen: string[]
  /** The speaker notes are among them. */
  notes: boolean
  /** The slide's click steps and triggers are among them. */
  motion: boolean
  /** Of the notes and the steps, those Claude never read (rather than read and then changed by the person). */
  unread?: ('notes' | 'motion')[]
}

/** What a batch from `before` to `after` would overwrite that Claude has not seen. Empty: the batch may go ahead. */
export function staleChanges(seen: Seen, before: Deck, after: Deck): Stale[] {
  const next = new Map(after.slides.map((s) => [s.id, s]))
  const out: Stale[] = []
  for (const slide of before.slides) {
    const now = next.get(slide.id)
    if (now === slide) continue
    const a = itemsOf(slide)
    const b = itemsOf(now)
    const ids: string[] = []
    const unseen: string[] = []
    for (const [id, c] of a) {
      const d = b.get(id)
      if (d && sameItem(c, d)) continue
      const saw = seen.get(keyOf(slide.id, id))
      if (saw === undefined) {
        // Never seen: moving or resizing it is fine, changing what it holds or deleting it is not.
        if (!d || d.type !== c.type || changedPaths(c, d).some((p) => !p.startsWith('layout.'))) {
          ids.push(id)
          unseen.push(id)
        }
      } else if (!same(saw, selfOf(c))) ids.push(id)
    }
    let notes = false
    const unread: ('notes' | 'motion')[] = []
    const notesAfter = now ? now.notes : ''
    if (notesAfter !== slide.notes || !now) {
      const saw = seen.get(keyOf(slide.id, NOTES))
      notes = saw === undefined ? slide.notes.trim() !== '' : saw !== slide.notes
      if (notes && saw === undefined) unread.push('notes')
    }
    // Click steps and triggers: deleting the slide, or changing them, needs the version Claude saw (or none to lose).
    let motion = false
    if (!now || !sameMotion(slide, now)) {
      const saw = seen.get(keyOf(slide.id, MOTION))
      motion = saw === undefined ? !motionEmpty(slide) : !same(saw, motionOf(slide))
      if (motion && saw === undefined) unread.push('motion')
    }
    if (ids.length > 0 || notes || motion) out.push({ slideId: slide.id, ids, unseen, notes, motion, ...(unread.length > 0 ? { unread } : {}) })
  }
  return out
}

/**
 * The refusal, for Claude: what was in the way, and those objects as they are now (as get_slide shows them), so it
 * can build its change on them and send the batch again without another read.
 */
export function staleText(deck: Deck, stale: readonly Stale[]): string {
  const lines = stale.map((s) => {
    const n = deck.slides.findIndex((x) => x.id === s.slideId) + 1
    const changed = s.ids.filter((id) => !s.unseen.includes(id))
    const parts = [
      ...(changed.length > 0 ? [`${changed.join(', ')} changed since you read ${changed.length === 1 ? 'it' : 'them'}`] : []),
      ...(s.unseen.length > 0 ? [`${s.unseen.join(', ')} not read yet`] : []),
      ...(s.notes ? [s.unread?.includes('notes') ? 'the speaker notes not read yet' : 'the speaker notes changed since you read them'] : []),
      ...(s.motion ? [s.unread?.includes('motion') ? 'the click steps and triggers not read yet' : 'the click steps or triggers changed since you read them'] : [])
    ]
    return `- Slide ${n} (${s.slideId}): ${parts.join('; ')}.`
  })
  const now = stale.map((s) => {
    const slide = deck.slides.find((x) => x.id === s.slideId)
    const items = itemsOf(slide)
    const objects = s.ids.map((id) => items.get(id)).filter((c): c is Component => c !== undefined)
    return { slideId: s.slideId, objects: forAgent(objects), ...(s.notes ? { notes: slide?.notes ?? '' } : {}), ...(s.motion && slide ? { beats: slide.beats, triggers: slide.triggers ?? [] } : {}) }
  })
  return [
    'Nothing was changed. This batch would overwrite objects you have not seen as they are now (the person may have edited them):',
    ...lines,
    'This is how they are now. Build your change on it, so the person\'s edits are kept, and send the whole batch again.',
    JSON.stringify(now)
  ].join('\n')
}

/**
 * Commands that work on the deck as it is now and keep everything they do not change (text.replace): they need no
 * read first, so the guard lets them through. What they change stays as seen (or unseen) as it was.
 */
const WORKS_ON_NOW = new Set(['text.replace'])

/**
 * The guard for a whole batch, step by step: what its commands would overwrite unseen, and the seen map as it will be
 * once the batch is applied (each step's own changes count as seen for the steps after it).
 */
export function guardBatch(seen: Seen, steps: readonly BatchStep[]): { stale: Stale[]; next: Seen } {
  const next: Seen = new Map(seen)
  const found = new Map<string, Stale>()
  for (const step of steps) {
    if (!WORKS_ON_NOW.has(step.id)) {
      for (const s of staleChanges(next, step.before, step.after)) {
        const had = found.get(s.slideId)
        if (!had) found.set(s.slideId, { ...s, ids: [...s.ids], unseen: [...s.unseen] })
        else {
          for (const id of s.ids) if (!had.ids.includes(id)) had.ids.push(id)
          for (const id of s.unseen) if (!had.unseen.includes(id)) had.unseen.push(id)
          had.notes ||= s.notes
          had.motion ||= s.motion
          for (const u of s.unread ?? []) if (!(had.unread ??= []).includes(u)) had.unread.push(u)
        }
      }
    }
    noteOwn(next, step.before, step.after, WORKS_ON_NOW.has(step.id))
  }
  return { stale: [...found.values()], next }
}

/**
 * W8: what the editor shows after an Undo or Redo of the person's own, so the change is never out of sight.
 * History keeps whole decks, and every command shares the slides and objects it does not touch, so comparing the
 * deck before with the deck after (by reference, matched by id) tells what the step changed. No field on the
 * history entry is needed.
 */
import { outOfGroup } from './geometry'
import type { Component, Deck, Slide } from './schema'

export interface UndoView {
  /** The slide to show: the current one (followed by id, as an undone move may shift its place) or the one that changed. */
  slideId: string
  /** Whether that is another slide than the current one. */
  jump: boolean
  /** The group to stay inside: the entered one when every change is inside it, else null (top level). */
  groupId: string | null
  /** Objects to select: those that changed or came back. null leaves the selection as it is. */
  select: string[] | null
}

const SLIDE_SETTINGS = ['layout', 'background', 'notes', 'section', 'showFooter', 'root', 'frame'] as const

/** Objects of `after` that are new or differ from `before` (same id, another object), hidden ones left out. */
function changedIn(before: Component[], after: Component[]): string[] {
  const old = new Map(before.map((c) => [c.id, c]))
  return after.filter((c) => old.get(c.id) !== c && !c.hidden).map((c) => c.id)
}

type Group = Extract<Component, { type: 'group' }>

/** The groups from the top level down to the one with this id (it last), or null. */
function pathTo(list: Component[], id: string): Group[] | null {
  for (const c of list) {
    if (c.type !== 'group') continue
    if (c.id === id) return [c]
    const p = pathTo(c.children, id)
    if (p) return [c, ...p]
  }
  return null
}

/**
 * Children of the group `id` that are new or look different on the slide. A child's stored place is relative to its
 * group's box, and a group's box re-fits around its children after every change inside it, so moving one child also
 * rewrites its siblings' stored places although they did not move. Comparing them as placed on the slide (rounded
 * to 1/100 px, as the re-fit rounds) picks only the child the step changed.
 */
function changedOnSlide(before: Component[], after: Component[], id: string): string[] {
  const a = pathTo(before, id)
  const b = pathTo(after, id)
  if (!a || !b) return []
  const placed = (path: Group[], c: Component): string => JSON.stringify(path.reduceRight<Component>((k, g) => outOfGroup(g, k), c), (_, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v))
  const old = new Map(a.at(-1)!.children.map((c) => [c.id, c]))
  return b.at(-1)!.children
    .filter((c) => {
      const o = old.get(c.id)
      return !c.hidden && (o === undefined || (o !== c && placed(a, o) !== placed(b, c)))
    })
    .map((c) => c.id)
}

/** The group with this id anywhere in the list, and the top-level object that holds it. */
function findGroup(list: Component[], id: string): { group: Extract<Component, { type: 'group' }>; top: Component } | null {
  const walk = (cs: Component[], top: Component | null): { group: Extract<Component, { type: 'group' }>; top: Component } | null => {
    for (const c of cs) {
      if (c.type !== 'group') continue
      const t = top ?? c
      if (c.id === id) return { group: c, top: t }
      const f = walk(c.children, t)
      if (f) return f
    }
    return null
  }
  return walk(list, null)
}

/**
 * After a history step from `before` to `after`, with the person on `currentSlideId` (inside `enteredGroupId`):
 * - the current slide changed, or no slide did (theme, footer, a reorder only): stay on it, by id;
 * - otherwise go to the first changed slide in deck order (for an undone slide delete, the restored slide);
 * - select the top-level objects that changed or came back; inside the entered group when every change is in it.
 * Returns null when the current slide is gone (an undone Add slide): the editor then does what it always did.
 */
export function viewAfterStep(before: Deck, after: Deck, currentSlideId: string, enteredGroupId: string | null): UndoView | null {
  if (!after.slides.some((s) => s.id === currentSlideId)) return null
  const old = new Map(before.slides.map((s) => [s.id, s]))
  const changed = after.slides.filter((s) => old.get(s.id) !== s)
  const target: Slide = changed.some((s) => s.id === currentSlideId) || changed.length === 0 ? after.slides.find((s) => s.id === currentSlideId)! : changed[0]!
  const jump = target.id !== currentSlideId
  const was = old.get(target.id)
  // A slide that came back whole, or one whose objects are all as they were (notes, background): nothing to pick.
  if (!was) return { slideId: target.id, jump, groupId: null, select: jump ? [] : null }
  // A change to the slide's own settings (layout, background, notes, section, footer): a slide-level step. The
  // Properties panel stays on the slide, so nothing is selected, even when objects moved with it (Change layout).
  // Animations (beats, triggers, uses) go with their objects and do not count.
  const slideLevel = SLIDE_SETTINGS.some((k) => was[k] !== target[k])
  if (slideLevel) return { slideId: target.id, jump, groupId: jump ? null : enteredGroupId, select: jump ? [] : null }
  const top = changedIn(was.components, target.components)
  if (!jump && enteredGroupId) {
    const a = findGroup(was.components, enteredGroupId)
    const b = findGroup(target.components, enteredGroupId)
    // Every change is inside the entered group: stay in it and pick its children that changed.
    if (a && b && top.length > 0 && top.every((id) => id === b.top.id) && a.top.id === b.top.id) {
      const inner = changedOnSlide(was.components, target.components, enteredGroupId)
      if (inner.length > 0) return { slideId: target.id, jump, groupId: enteredGroupId, select: inner }
    }
    if (top.length === 0) return { slideId: target.id, jump, groupId: b ? enteredGroupId : null, select: null }
  }
  if (top.length === 0) return { slideId: target.id, jump, groupId: jump ? null : enteredGroupId, select: jump ? [] : null }
  return { slideId: target.id, jump, groupId: null, select: top }
}

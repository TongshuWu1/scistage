/**
 * Spec I section 8 and spec A3 section 6: what clicking an element of an imported slide did (the RL card
 * that opens) becomes an A3 click trigger.
 *
 * - Only toggles are taken: a second click put everything back, so `mode: 'toggle'` replays it exactly.
 * - Each element whose classes changed gets a class change item (the `classes` clip, { add, remove }); the
 *   deck's own CSS transitions then animate it, as for the presses of Next.
 * - What showed, hid or moved inside an element whose classes changed is the deck's CSS drawing that
 *   change, so it needs nothing of its own. Anything else stays as it is, and the report names it.
 *
 * DOM-free, so it runs in the main process and in tests.
 */
import type { CapturedSlide, ClickInteraction } from './htmlCapture'
import type { StepPlace } from './htmlSteps'
import type { ClickTrigger, ClipUse } from './schema'

export interface ClicksResult {
  triggers: ClickTrigger[]
  /** The clicks that did not become triggers: why, and which element (its path, to name it in the report). */
  left: { why: string; path: string; click: ClickInteraction }[]
}

export const ONE_WAY = 'a second click does not put it back'
export const NOT_AN_OBJECT = 'what it changes is not an object of its own'
export const MORE_THAN_CLASSES = 'it does more than change classes'
export const NOTHING_SEEN = 'nothing that SciStage can play changed'
export const TWO_ON_ONE = 'it is inside another clickable element'

/** Is `path` the element `of` or inside it? Paths are "3/0/4"; the slide itself is "". */
const within = (path: string, of: string): boolean => of === '' || path === of || path.startsWith(of + '/')

/**
 * The click triggers of one captured slide. `places` says what each element path became (htmlImport's
 * classify); `taken` are ids the slide already uses (its clicks and their animations).
 */
export function clicksToTriggers(slide: CapturedSlide, places: Map<string, StepPlace>, taken: Iterable<string>): ClicksResult {
  const used = new Set(taken)
  const free = (base: string): string => {
    let id = base
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`
    used.add(id)
    return id
  }
  const out: ClicksResult = { triggers: [], left: [] }
  const clicks = slide.clicks ?? []
  const clicked = new Set<string>()
  for (const c of clicks) {
    const leave = (why: string): void => void out.left.push({ why, path: c.path, click: c })
    const own = places.get(c.path)
    if (!own || own.kind !== 'object') { leave(NOT_AN_OBJECT); continue }
    if (!c.toggles) { leave(ONE_WAY); continue }
    // A card inside a clickable panel: one click would play both. Rare; the outer one wins.
    if (clicks.some((o) => o !== c && o.path !== c.path && within(c.path, o.path))) { leave(TWO_ON_ONE); continue }
    if (clicked.has(own.id)) { leave(TWO_ON_ONE); continue }
    const changed = c.diff.classes.filter((d) => d.added.length > 0 || d.removed.length > 0)
    const covered = (p: string): boolean => changed.some((d) => within(p, d.path))
    const items: ClipUse[] = []
    let ok = true
    for (const d of changed) {
      const place = places.get(d.path)
      if (!place || place.kind !== 'object' || place.fixedClasses) { ok = false; break }
      items.push({ id: free(`${place.id}-clicked-classes`), target: place.id, clip: 'classes', at: 0, params: { add: d.added.join(' '), remove: d.removed.join(' ') } })
    }
    if (!ok) { leave(NOT_AN_OBJECT); continue }
    if ([...c.diff.shown, ...c.diff.hidden, ...c.diff.moved].some((p) => !covered(p))) { leave(MORE_THAN_CLASSES); continue }
    if (items.length === 0) { leave(NOTHING_SEEN); continue }
    clicked.add(own.id)
    out.triggers.push({ id: free(`${own.id}-clicked`), on: { click: own.id }, mode: 'toggle', items })
  }
  return out
}

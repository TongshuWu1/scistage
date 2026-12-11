import { clipKind } from './clips'
import { animatablePaths, clipLabel, drawnByPage, findObject, PAGE_OWNED } from './motion'
import { sameValue } from './paths'
import { setLimitProblem } from './limits'
import { moduleDef } from './modules'
import { objectName } from './names'
import type { ClipUse, Component, Deck, Slide } from './schema'
import { motionClashes, ownerClashes, triggersOf, type MotionClash } from './triggers'

// Spec A4's refusals (M1, M2, S3, and M10's side for items made by modules). Each looks only at what a command
// ADDS: a clash that the slide already had before the command is left alone, so an older deck that breaks a rule
// still opens and can be edited; check_slide reports it. Never part of deckProblem, which judges whole decks.

/** An object as a person names it in a message. */
const nameOf = (slide: Slide, id: string): string => {
  const c: Component | null = findObject(slide.components, id)
  return c?.name ? `"${c.name}"` : `"${id}"`
}
/** Where a clash is, at the start of a sentence: "On click 1", "When the slide opens", "When Rectangle “Card” is clicked". */
const whereWords = (slide: Slide, where: string): string => {
  const clicked = /^when (.+) is clicked$/.exec(where)
  if (clicked) return `When ${wordsFor(slide, clicked[1]!)} is clicked`
  return where.startsWith('when ') ? `W${where.slice(1)}` : `On ${where}`
}
/** The same in the clash sentences: its name, else its kind and first words (core/names), never its id (design, Dec 10). */
const wordsFor = (slide: Slide, id: string): string => {
  const c: Component | null = findObject(slide.components, id)
  return !c ? `"${id}"` : c.name ? `"${c.name}"` : objectName(c)
}
const PLAIN: Record<string, string> = { left: 'position', top: 'position', translate: 'position', width: 'size', height: 'size', scale: 'scale', rotate: 'rotation', opacity: 'opacity', filter: 'opacity', fill: 'fill color', color: 'text color' }
/** "opacity", "position and size": the CSS properties a clash names, in plain words. */
export const plainList = (props: string[]): string => {
  const words = [...new Set(props.map((p) => PLAIN[p] ?? p))]
  return words.length === 1 ? words[0]! : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]!}`
}

/** The items of a slide by id. */
const itemsById = (slide: Slide): Map<string, ClipUse> => new Map([...slide.beats.flatMap((b) => b.items), ...triggersOf(slide).flatMap((t) => t.items)].map((i) => [i.id, i]))

/**
 * "The module Focus sets this. …" for every refusal that touches an item a module made. A module with knobs can be
 * changed through them; one without knobs only by unlinking it (design, Dec 10).
 */
export function moduleSetsThis(def: { name: string; knobs: readonly unknown[] } | null): string {
  const name = def ? `The module ${def.name}` : 'A module'
  return def && def.knobs.length > 0 ? `${name} sets this. Change the module's settings, or unlink it.` : `${name} sets this. Unlink it to change this animation by hand.`
}

/**
 * After a change to several animations where some are a module's (design, Dec 10): "Moved 2 animations. 1 stays: the
 * module Focus sets it." `names`: the modules of the ones that stayed, one per animation.
 */
export function staysWords(verb: string, done: number, names: string[]): string {
  const mods = [...new Set(names)]
  const head = `${verb} ${done} animation${done === 1 ? '' : 's'}.`
  if (names.length === 0) return head
  return `${head} ${names.length} stay${names.length === 1 ? 's' : ''}: the module${mods.length === 1 ? '' : 's'} ${mods.join(', ')} set${mods.length === 1 ? 's' : ''} ${names.length === 1 ? 'it' : 'them'}.`
}

/** The refusal for an item a module made, or null for a hand item. */
export function partOfModule(slide: Slide, item: ClipUse | undefined, deck: Pick<Deck, 'moduleDefs'>): string | null {
  if (!item?.use) return null
  const use = (slide.uses ?? []).find((u) => u.id === item.use)
  return moduleSetsThis(use ? moduleDef(use.module, deck) : null)
}

/**
 * One key per clashing property: where, the two items, and the property. A pair that already clashed on x before a
 * command stays editable; the same pair gaining a clash on y is refused. (A property renamed by the edit counts as
 * new: an old pair clashing on left that now clashes on width is refused.)
 */
const keys = (k: MotionClash): string[] => k.properties.map((p) => `${k.where}|${[...k.items].sort().join('|')}|${p}`)
/** The properties of a clash that the slide did not have before. */
const newProperties = (k: MotionClash, had: Set<string>): string[] => k.properties.filter((_p, i) => !had.has(keys(k)[i]!))

/**
 * A4c PR 6: the M1 clash that a change to a module adds between two of its own effects, for the Studio to say in
 * plain words (design: the two effects and the slot, never item ids; Claude keeps addedProblem's sentence with ids).
 * `parts` are indexes into the module's parts, `props` the plain words of what both change. Null when the refusal is
 * anything else (then the command's own sentence stands).
 */
export function moduleClash(before: Deck, after: Deck, moduleId: string): { parts: [number, number]; props: string } | null {
  const old = new Map(before.slides.map((s) => [s.id, s]))
  for (const slide of after.slides) {
    const was = old.get(slide.id)
    if (was === slide) continue
    const items = itemsById(slide)
    // An item a use makes is `${use.id}-${part}-${object}` (modules.ts expandUse).
    const partOf = (id: string): number | null => {
      const use = (slide.uses ?? []).find((u) => u.id === items.get(id)?.use)
      if (!use || use.module !== moduleId) return null
      const n = Number(id.slice(use.id.length + 1).split('-')[0])
      return Number.isInteger(n) ? n : null
    }
    const had = new Set(was ? motionClashes(was, before).flatMap(keys) : [])
    for (const k of motionClashes(slide, after)) {
      const props = newProperties(k, had)
      const [a, b] = [partOf(k.items[0]), partOf(k.items[1])]
      if (props.length > 0 && a !== null && b !== null) return { parts: a < b ? [a, b] : [b, a], props: plainList(props) }
    }
  }
  return null
}

/** S3: an object a trigger brings in that a click step also brings in, or that one trigger brings in twice. Pairs of item ids. */
function doubleEnters(slide: Slide): { target: string; items: [string, string]; where: string }[] {
  const out: { target: string; items: [string, string]; where: string }[] = []
  const clickEnter = new Map<string, ClipUse>()
  slide.beats.forEach((b) => b.items.forEach((i) => { if (clipKind(i.clip) === 'enter' && !clickEnter.has(i.target)) clickEnter.set(i.target, i) }))
  for (const t of triggersOf(slide)) {
    const seen = new Map<string, ClipUse>()
    for (const i of t.items) {
      if (clipKind(i.clip) !== 'enter') continue
      const before = seen.get(i.target)
      if (before) out.push({ target: i.target, items: [before.id, i.id], where: 'trigger' })
      else seen.set(i.target, i)
      const click = clickEnter.get(i.target)
      if (click) out.push({ target: i.target, items: [click.id, i.id], where: 'click' })
    }
  }
  return out
}

/**
 * What a command would add that spec A4 refuses, in plain words, or null. `before` and `after` are whole decks;
 * only slides that changed are looked at.
 */
export function addedProblem(before: Deck, after: Deck): string | null {
  const old = new Map(before.slides.map((s) => [s.id, s]))
  for (const slide of after.slides) {
    const was = old.get(slide.id)
    if (was === slide) continue
    const items = itemsById(slide)
    const plainLabel = (id: string): string => {
      const i = items.get(id)
      return i ? `"${clipLabel(i, after)}"` : `"${id}"`
    }
    // Two animations with the same name are told apart by their ids.
    let pairIds: readonly string[] = []
    const label = (id: string): string => (pairIds.length === 2 && plainLabel(pairIds[0]!) === plainLabel(pairIds[1]!) ? `${plainLabel(id)} (${id})` : plainLabel(id))
    const module = (ids: readonly string[]): string | null => ids.map((id) => partOfModule(slide, items.get(id), after)).find((m) => m !== null) ?? null
    // S3: an object comes in once, by a click step or by one trigger.
    const twice = new Set(was ? doubleEnters(was).map((d) => [...d.items].sort().join('|')) : [])
    for (const d of doubleEnters(slide)) {
      if (twice.has([...d.items].sort().join('|'))) continue
      // No item id names the object here, so its id follows its words, for Claude (design, Dec 10).
      const who = `${wordsFor(slide, d.target)} (${d.target})`
      const why = d.where === 'click' ? `${who} already comes in on a click, so a trigger cannot bring it in too.` : `${who} would come in twice in one trigger.`
      return `${why} ${module(d.items) ?? 'An object comes in once.'}`
    }
    // M1: one property of an object has one animation per click or trigger.
    const had = new Set(was ? motionClashes(was, before).flatMap(keys) : [])
    for (const k of motionClashes(slide, after)) {
      const props = newProperties(k, had)
      if (props.length === 0) continue
      pairIds = k.items
      const both = `${whereWords(slide, k.where)}, ${label(k.items[0])} and ${label(k.items[1])} would both change the ${plainList(props)} of ${wordsFor(slide, k.target)}.`
      return `${both} ${module(k.items) ?? 'One property has one animation per click or trigger: to change it in several stretches, use one change with keys.'}`
    }
    // M2: a property is animated by the slide's opening or by its clicks, not both.
    const owned = new Set(was ? ownerClashes(was, before).flatMap(keys) : [])
    for (const k of ownerClashes(slide, after)) {
      const props = newProperties(k, owned)
      if (props.length === 0) continue
      pairIds = k.items
      const click = k.where.replace(' and when the slide opens', '')
      const both = `The ${plainList(props)} of ${wordsFor(slide, k.target)} would be animated both when the slide opens (${label(k.items[0])}) and on ${click} (${label(k.items[1])}).`
      return `${both} ${module(k.items) ?? 'A property is animated by the slide\'s opening or by its clicks, not both: keep one.'}`
    }
  }
  return null
}

/**
 * What is wrong with the "set" of the changes a motion.… or triggers.… command adds or edits, or null: a change that
 * sets nothing, or a path a change cannot animate on its object (animatablePaths: anything else would jump or do
 * nothing). Only those commands carry a person's or Claude's new wish for a change; commands that copy what the deck
 * already holds (Duplicate slide, paste) are not checked, and neither is a value an item already had, so an older
 * item keeps playing, moving and going. Runs beside addedProblem, for those commands only.
 */
export function newSetProblem(before: Deck, after: Deck): string | null {
  const old = new Map(before.slides.map((s) => [s.id, s]))
  for (const slide of after.slides) {
    const was = old.get(slide.id)
    if (was === slide) continue
    const wasItems = was ? itemsById(was) : new Map<string, ClipUse>()
    for (const item of itemsById(slide).values()) {
      const bad = badSetPath(slide, item, wasItems.get(item.id), after.canvas)
      if (bad) return `${bad} ${partOfModule(slide, item, after) ?? ''}`.trim()
    }
  }
  return null
}

function badSetPath(slide: Slide, item: ClipUse, before: ClipUse | undefined, canvas: Deck['canvas']): string | null {
  if (!item.set || item.use !== undefined) return null
  if (item.clip === 'change' && Object.keys(item.set).length === 0) {
    return before?.set && Object.keys(before.set).length === 0 ? null : 'A change needs at least one value to set, such as { "layout.x": 900 }.'
  }
  const c = findObject(slide.components, item.target)
  if (!c) return null
  const can = animatablePaths(c)
  for (const [path, value] of Object.entries(item.set)) {
    if (can.includes(path)) continue
    if (before?.set && path in before.set && sameValue(before.set[path], value)) continue
    const legal = can.map((p) => `"${p}"`).join(', ')
    if (drawnByPage(c) && PAGE_OWNED.includes(path)) {
      return `A change cannot animate "${path}" of ${nameOf(slide, item.target)}: the imported page draws its colour and opacity. A change on it can animate ${legal}.`
    }
    return `A change cannot animate "${path}" of ${nameOf(slide, item.target)}: it animates only ${legal}. To set "${path}" on every click, use objects.update.`
  }
  return setLimitProblem(nameOf(slide, item.target), item.set, before?.set, canvas)
}

/** M10: commands that change one animation by id refuse an item made by a module. */
export function moduleItemRefusal(deck: Deck, slideId: unknown, itemIds: unknown[]): string | null {
  const slide = deck.slides.find((s) => s.id === slideId)
  if (!slide) return null
  const items = itemsById(slide)
  for (const id of itemIds) {
    const why = typeof id === 'string' ? partOfModule(slide, items.get(id), deck) : null
    if (why) return why
  }
  return null
}

import { clipDef, clipKind, type ClipKind, type MotionLib } from './clips'
import { ANIMATABLE, appearsOn, changedPaths, clickEnds, drawnByPage, findObject, freeMotionId, isVisibleAt, keyframesFor, leavesOn, objectAt, PAGE_OWNED, parentOf, targetsOf, viewAt } from './motion'
import { getPath, setPath } from './paths'
import type { ClickTrigger, ClipUse, Component, OpenTrigger, Slide, Trigger } from './schema'
import type { MotionCopy } from './motion'

// Triggers (spec A3): what plays when the slide opens, and when an object is clicked in the show.
// They never change what a slide looks like after a click (stateAt in motion.ts ignores them), so
// thumbnails, PDF, going back and the presenter's preview stay as the clicks say.

export const isOpen = (t: Trigger): t is OpenTrigger => 'open' in t.on
export const isClick = (t: Trigger): t is ClickTrigger => 'click' in t.on

export const triggersOf = (slide: Slide): Trigger[] => slide.triggers ?? []
export const openTrigger = (slide: Slide): OpenTrigger | null => triggersOf(slide).find(isOpen) ?? null
export const clickTrigger = (slide: Slide, objectId: string): ClickTrigger | null => triggersOf(slide).find((t): t is ClickTrigger => isClick(t) && t.on.click === objectId) ?? null
export const clickTriggers = (slide: Slide): ClickTrigger[] => triggersOf(slide).filter(isClick)

const kindOf = (item: ClipUse): ClipKind | null => clipKind(item.clip)

export const LOOP_REFUSED = "Looping can't make things appear or leave. Use a click step for that."

/** What is wrong with a slide's triggers, in plain words, or null when all is well (spec A3 1.2). */
export function triggerProblem(slide: Slide, lib: MotionLib): string | null {
  const triggers = triggersOf(slide)
  if (triggers.length === 0) return null
  // Top-level objects, and objects of an imported slide at any depth (spec I 8): the page draws those in place.
  const top = targetsOf(slide)
  const ids = new Set(slide.beats.flatMap((b) => [b.id, ...b.items.map((i) => i.id)]))
  let opens = 0
  const clicked = new Set<string>()
  for (const t of triggers) {
    for (const id of [t.id, ...t.items.map((i) => i.id)]) {
      if (ids.has(id)) return `Two clicks, triggers or animations have the id "${id}".`
      ids.add(id)
    }
    if (isOpen(t)) {
      if (++opens > 1) return 'A slide has at most one "When the slide opens".'
    } else {
      const obj = t.on.click
      if (clicked.has(obj)) return `"${obj}" already has something that plays when it is clicked. An object has one.`
      clicked.add(obj)
      if (!top.has(obj)) return `"${obj}" is not an object of this slide, so it cannot be clicked. Objects inside a group are clicked through their group.`
      const leaves = leavesOn(slide, obj)
      if (leaves !== null && leaves <= appearsOn(slide, obj)) return `"${obj}" is never on the slide long enough to be clicked.`
    }
    for (const item of t.items) {
      const def = clipDef(item.clip, lib)
      if (!def) return `There is no animation called "${item.clip}".`
      if (!top.has(item.target)) return `"${item.target}" is not an object of this slide. Objects inside a group are animated as one, through their group.`
      if (item.set && def.kind !== 'change') return `Only the "change" animation can set new values ("${def.name}" has some).`
      if (isOpen(t) && t.loop !== false && (def.kind === 'enter' || def.kind === 'exit')) return LOOP_REFUSED
      // As on a click: left/top mean nothing in a flow layout.
      const parent = parentOf(slide.components, item.target)
      if (parent && parent.type === 'group' && parent.props?.arrange === 'flow' && Object.keys(item.set ?? {}).some((p) => p.startsWith('layout.'))) {
        return `"${item.target}" is placed by the layout of its group, so a trigger cannot move or resize it.`
      }
    }
  }
  return null
}

/**
 * A click trigger that does nothing yet: no animations, or only the change a new "Opens and closes" starts with
 * before anything was edited into it. It is not kept once its object is no longer selected (cleanup C1.2).
 */
export function isEmptyClickTrigger(t: Trigger): boolean {
  return isClick(t) && t.items.every((i) => i.clip === 'change' && Object.keys(i.set ?? {}).length === 0)
}

/** The slides without empty click triggers, except on the objects in `keep` (selected, or shown in the editor). */
export function dropEmptyClickTriggers(slides: Slide[], keep: (slideId: string, objectId: string) => boolean): Slide[] {
  let changed = false
  const out = slides.map((s) => {
    const all = s.triggers ?? []
    const kept = all.filter((t) => !isEmptyClickTrigger(t) || (isClick(t) && keep(s.id, t.on.click)))
    if (kept.length === all.length) return s
    changed = true
    const { triggers: _, ...rest } = s
    return kept.length > 0 ? { ...s, triggers: kept } : (rest as Slide)
  })
  return changed ? out : slides
}

/** Without triggers on objects that are gone, and without items that animate them (deleting an object takes its trigger along). */
export function dropTriggerOrphans(slide: Slide): Slide {
  const triggers = slide.triggers
  if (!triggers) return slide
  const top = targetsOf(slide)
  if (triggers.every((t) => (!isClick(t) || top.has(t.on.click)) && t.items.every((i) => top.has(i.target)))) return slide
  const kept = triggers.filter((t) => !isClick(t) || top.has(t.on.click)).map((t) => ({ ...t, items: t.items.filter((i) => top.has(i.target)) }))
  return { ...slide, triggers: kept }
}

/** The slide with this trigger in place of the one it replaces (same kind and object), or with it taken out when `t` is null. */
export function withTrigger(slide: Slide, replaces: (t: Trigger) => boolean, t: Trigger | null): Slide {
  const rest = triggersOf(slide).filter((x) => !replaces(x))
  const triggers = t ? [...rest, t] : rest
  const { triggers: _old, ...plain } = slide
  return triggers.length > 0 ? { ...slide, triggers } : (plain as Slide)
}

/** An id the slide does not use yet for a trigger or one of its animations (clicks' ids count too). */
export function freeTriggerId(slide: Slide, base: string, also: string[] = []): string {
  const used = new Set([...slide.beats.flatMap((b) => [b.id, ...b.items.map((i) => i.id)]), ...triggersOf(slide).flatMap((t) => [t.id, ...t.items.map((i) => i.id)]), ...also])
  if (!used.has(base)) return base
  let n = 2
  while (used.has(`${base}-${n}`)) n++
  return `${base}-${n}`
}

/**
 * What an item of a trigger plays from and to, on a slide shown at click s: from = the object as click s
 * leaves it (null when it is not on the slide), to = after the item (null when it leaves).
 */
export function triggerEnds(slide: Slide, s: number, item: ClipUse): { from: Component | null; to: Component | null } {
  const base = isVisibleAt(slide, item.target, s) ? objectAt(slide, item.target, s) : null
  const kind = kindOf(item)
  if (kind === 'enter') return { from: null, to: base ?? objectAt(slide, item.target, s) }
  if (kind === 'exit') return { from: base, to: null }
  if (item.clip === 'classes' && base) return { from: base, to: withClasses(base, item) }
  if (kind === 'change' && base && item.set) return { from: base, to: Object.entries(item.set).reduce<Component>((o, [p, v]) => setPath(o, p, v) ?? o, base) }
  return { from: base, to: base }
}

/** Class names as a list, from a classes clip's knob ("open big"). */
const classList = (v: unknown): string[] => (typeof v === 'string' ? v.split(/\s+/).filter(Boolean) : [])

/** An imported object with a classes item applied (spec I 8): the deck's CSS draws the difference. */
export function withClasses(c: Component, item: ClipUse): Component {
  if (!c.html) return c
  const add = classList(item.params?.['add'])
  const remove = new Set(classList(item.params?.['remove']))
  const classes = [...(c.html.classes ?? []).filter((x) => !remove.has(x) && !add.includes(x)), ...add]
  return { ...c, html: { ...c.html, classes } } as Component
}

/**
 * The objects of the slide at click s with a trigger shown at its end ("Show as: open" in the editor):
 * changes applied, objects that enter shown, those that leave taken away. Order stays the slide's.
 */
export function stateWithTrigger(slide: Slide, s: number, shownAt: Component[], t: Trigger): Component[] {
  const byId = new Map(shownAt.map((c) => [c.id, c]))
  const hidden = new Set<string>()
  for (const item of t.items) {
    const { to } = triggerEnds(slide, s, item)
    if (to) byId.set(item.target, to)
    else hidden.add(item.target)
  }
  // Objects inside a group (an imported slide's card) are replaced where they sit.
  const inner = (c: Component): Component => (c.type === 'group' ? ({ ...c, children: c.children.filter((k) => !hidden.has(k.id)).map(swap) } as Component) : c)
  const swap = (c: Component): Component => {
    const own = byId.get(c.id)
    const mine = own && t.items.some((i) => i.target === c.id) ? own : c
    return inner(mine)
  }
  return slide.components.filter((c) => byId.has(c.id) && !hidden.has(c.id)).map((c) => inner(byId.get(c.id)!))
}

/** Objects that a trigger of the slide makes appear: they are drawn, hidden, so that clicking can bring them in. */
export function enteringByTrigger(slide: Slide, s: number): string[] {
  const out = new Set<string>()
  for (const t of triggersOf(slide)) {
    if (isClick(t) && !isVisibleAt(slide, t.on.click, s)) continue
    // Brought in by the trigger: not on the slide yet at this click, or never brought in by a click step at all
    // (then the trigger is the only way it comes, as in "click to reveal the answer").
    for (const i of t.items) if (kindOf(i) === 'enter' && (!isVisibleAt(slide, i.target, s) || appearsOn(slide, i.target) === 0)) out.add(i.target)
  }
  return [...out]
}

/** "opens" or "plays": what a click on the object does, in the presenter's words. */
export const clickVerb = (t: ClickTrigger): string => (t.mode === 'toggle' ? 'opens' : 'plays')

/** What the presenter can click on the slide at click s, for the presenter view: "Q-table card (opens)". */
export function clickables(slide: Slide, s = 0, nameOf: (c: Component) => string = defaultName): { id: string; name: string; verb: string }[] {
  return clickTriggers(slide)
    .filter((t) => isVisibleAt(slide, t.on.click, s))
    .map((t) => {
      const c = findObject(slide.components, t.on.click)!
      return { id: t.on.click, name: nameOf(c), verb: clickVerb(t) }
    })
}

const SHAPE_NAMES: Record<string, string> = { rect: 'Rectangle', roundRect: 'Rounded rectangle', ellipse: 'Ellipse', triangle: 'Triangle', diamond: 'Diamond', chevron: 'Chevron' }
/** An object's name, or what it is when it has none. */
function defaultName(c: Component): string {
  if (c.name) return c.name
  switch (c.type) {
    case 'shape':
      return SHAPE_NAMES[c.props.shape] ?? 'Shape'
    case 'line':
      return c.props.endCap === 'arrow' || c.props.startCap === 'arrow' ? 'Arrow' : 'Line'
    case 'latex':
      return 'Equation'
    default:
      return c.type.charAt(0).toUpperCase() + c.type.slice(1)
  }
}

/** The slide at click s, as the editor draws it while a trigger is shown open ("Show as: open"). */
export function viewWithTrigger(slide: Slide, s: number, t: Trigger): Slide {
  const view = viewAt(slide, s)
  return { ...view, components: stateWithTrigger(slide, s, view.components, t) }
}

/**
 * Edits made while trigger `triggerId` is shown open (spec A3 3.3). `edited` is `viewWithTrigger` after an
 * objects.… command. Like edits on a selected click: a move, size, turn or colour of an object that was
 * already there becomes what the trigger changes it to; words, font and the rest change the object itself.
 * A new object comes in with the trigger. Objects the open view leaves out (the trigger takes them away) stay.
 */
export function recordTriggerEdits(slide: Slide, s: number, triggerId: string, edited: Slide): Slide {
  const t = triggersOf(slide).find((x) => x.id === triggerId)
  if (!t) return edited
  const view = new Map(viewWithTrigger(slide, s, t).components.map((c) => [c.id, c]))
  const base = new Map(slide.components.map((c) => [c.id, c]))
  const entering = new Set(t.items.filter((i) => kindOf(i) === 'enter').map((i) => i.target))
  let items = [...t.items]
  const out: Component[] = []
  for (const e of edited.components) {
    const b = base.get(e.id)
    const v = view.get(e.id)
    if (!b || !v) {
      out.push(e)
      // Something new: it comes in when the trigger plays.
      if (!b) items.push({ id: freeMotionId({ ...slide, triggers: [{ ...t, items }] }, `${e.id}-in`), target: e.id, clip: 'fade-in', at: 0 })
      continue
    }
    if (e === v) {
      out.push(b)
      continue
    }
    const paths = changedPaths(v, e)
    const there = !entering.has(e.id) && isVisibleAt(slide, e.id, s)
    const can = !there ? [] : drawnByPage(b) ? ANIMATABLE.filter((p) => !PAGE_OWNED.includes(p)) : ANIMATABLE
    const record = paths.filter((p) => can.includes(p))
    let next = b
    for (const p of paths) {
      if (record.includes(p)) continue
      next = p === 'children' ? ({ ...next, children: (e as { children: Component[] }).children } as Component) : (setPath(next, p, getPath(e, p)) ?? next)
    }
    if (record.length > 0) {
      const set = Object.fromEntries(record.map((p) => [p, getPath(e, p)]))
      // Spec A4 M10: an item a module made changes only through the module, so a hand edit makes its own item.
      const mine = items.find((i) => i.target === e.id && kindOf(i) === 'change' && i.use === undefined)
      items = mine
        ? items.map((i) => (i === mine ? { ...i, set: { ...i.set, ...set } } : i))
        : [...items, { id: freeMotionId({ ...slide, triggers: [{ ...t, items }] }, `${e.id}-change`), target: e.id, clip: 'change', at: 0, ms: 300, set }]
    }
    out.push(next)
  }
  // Objects the open view does not draw (the trigger takes them away) keep their places.
  const kept = new Set(out.map((c) => c.id))
  slide.components.forEach((c, i) => {
    if (!view.has(c.id) && !kept.has(c.id)) out.splice(Math.min(i, out.length), 0, c)
  })
  return { ...slide, components: out, triggers: triggersOf(slide).map((x) => (x.id === t.id ? { ...t, items } : x)) }
}

/** Two animations that drive the same properties of one object in one click or one trigger (spec A4 rule M1). */
export interface MotionClash {
  /** Where: "click 2", "when the slide opens" or "when <id> is clicked". */
  where: string
  target: string
  /** The CSS properties both drive, such as "opacity" or "left". */
  properties: string[]
  /** The two animations' ids, in their list's order. */
  items: [string, string]
}

/**
 * Two animations that drive one property of one object in one click or one trigger (spec A4 rule M1, cleanup C3.2),
 * at the same time or one after the other. Playback can't do either: every item runs from where the click starts
 * to where it ends, and the later one covers the earlier (e2e/sameprop pins that). This only reports it, for
 * check_slide; nothing is refused. Several stretches on one property are one change clip with keys.
 */
/**
 * What one item drives: "target part inside css" keys, each with its CSS name. The one key function for the
 * check_slide line and the refusals of spec A4 (M1, M2, M10), so the two can never disagree.
 */
export function drivesOf(item: ClipUse, ends: { from: Component | null; to: Component | null }, lib: MotionLib): Map<string, string> {
  const def = clipDef(item.clip, lib)
  const keys = new Map<string, string>()
  if (!def) return keys
  for (const a of keyframesFor(item, def, ends.from, ends.to, lib)) if (a.duration > 0) keys.set(`${item.target} ${a.part} ${(a.inside ?? []).join('/')} ${a.css}`, a.css)
  return keys
}

export function motionClashes(slide: Slide, lib: MotionLib): MotionClash[] {
  const out: MotionClash[] = []
  const look = (where: string, items: ClipUse[], ends: (item: ClipUse) => { from: Component | null; to: Component | null }): void => {
    const drives = items.map((item) => drivesOf(item, ends(item), lib))
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        if (items[i]!.target !== items[j]!.target) continue
        const shared = [...drives[i]!].filter(([key]) => drives[j]!.has(key)).map(([, css]) => css)
        if (shared.length > 0) out.push({ where, target: items[i]!.target, properties: [...new Set(shared)], items: [items[i]!.id, items[j]!.id] })
      }
    }
  }
  slide.beats.forEach((b, i) => look(`click ${i + 1}`, b.items, (item) => clickEnds(slide, i + 1, item)))
  for (const t of triggersOf(slide)) look(isOpen(t) ? 'when the slide opens' : `when ${t.on.click} is clicked`, t.items, (item) => triggerEnds(slide, 0, item))
  return out
}

/**
 * Spec A4 rule M2 (decisions after the builder's review, 3): a property of an object is driven by the slide's open
 * trigger OR by click steps, never both (a held open trigger would keep overriding the clicks). Every pair of an
 * open-trigger item and a click item on one property of one object.
 */
export function ownerClashes(slide: Slide, lib: MotionLib): MotionClash[] {
  const open = triggersOf(slide).find(isOpen)
  if (!open) return []
  const out: MotionClash[] = []
  const clicks = slide.beats.flatMap((b, i) => b.items.map((item) => ({ item, click: i + 1 })))
  for (const o of open.items) {
    const mine = drivesOf(o, triggerEnds(slide, 0, o), lib)
    for (const { item, click } of clicks) {
      if (item.target !== o.target) continue
      const theirs = drivesOf(item, clickEnds(slide, click, item), lib)
      const shared = [...mine].filter(([key]) => theirs.has(key)).map(([, css]) => css)
      if (shared.length > 0) out.push({ where: `click ${click} and when the slide opens`, target: o.target, properties: [...new Set(shared)], items: [o.id, item.id] })
    }
  }
  return out
}

/**
 * W12 A2: what a copy of these objects takes along (paste, duplicate). Their click animations come with them; their
 * "when clicked" animations, what plays when the slide opens, and the modules they fill a slot of (spec A4) stay behind in this version. A module's dimming of other objects
 * ($others) is the slide's, not the object's: on the same slide the copy is dimmed again by the module itself.
 * `left` says what stayed behind, for the one line the editor shows.
 */
export function copiedMotion(slide: Slide, ids: readonly string[]): { items: MotionCopy[]; left: 'whenClicked' | 'some' | null } {
  const mine = new Set(ids)
  const items = slide.beats.flatMap((b, index) => b.items.filter((i) => mine.has(i.target) && i.use === undefined).map((item) => ({ beatId: b.id, index, item })))
  const clicked = triggersOf(slide).some((t) => isClick(t) && (mine.has(t.on.click) || t.items.some((i) => mine.has(i.target))))
  const opened = triggersOf(slide).some((t) => isOpen(t) && t.items.some((i) => mine.has(i.target)))
  const used = (slide.uses ?? []).some((u) => Object.values(u.slots).some((list) => list.some((id) => mine.has(id))))
  return { items, left: opened || used ? 'some' : clicked ? 'whenClicked' : null }
}

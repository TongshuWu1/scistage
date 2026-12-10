import { clipDef, CLIPS, type ClipDef, type MotionLib } from './clips'
import { boundsOf } from './geometry'
import { ANIMATABLE, appearsOn, clickEnds, drawnByPage, isVisibleAt, leavesOn, objectOpacity, targetsOf } from './motion'
import type { ClipUse, Component, Deck, ModuleDef, ModulePart, ModuleUse, Slide } from './schema'
import { drivesOf, triggerEnds, triggersOf } from './triggers'

// Animation modules (spec A4): a few animations that belong together, with slots for objects and knobs.
// A use of a module on a slide is a record (slide.uses) plus ordinary items in one beat or trigger, each tagged
// with the use's id. expandUse is the only place that turns a use into items; settleUses keeps the stored items
// equal to it after every command. Playback, stateAt, export and PDF see only the items.

/** A built-in module: like an own one, without the `custom` mark. */
export type BuiltinModule = Omit<ModuleDef, 'custom'>
/** A module that the person may use: built-in, or one of the deck's own. */
export type AnyModule = BuiltinModule | ModuleDef

/**
 * Special slots a part can name instead of one of the module's own:
 * - `$others`: every top-level object on the slide at that moment that is in no slot of the use (rule M6), except
 *   locked ones, the slide's title, an object covering 90 % or more of the slide, an object of an imported page
 *   (its page draws its opacity), on a click, an object that comes or goes on that same click, and the objects the
 *   person ticked out (the use's `except`, format 12).
 * - `$focused`: the objects an earlier Focus on the slide touched, that are still there (the built-in Unfocus).
 */
export const OTHERS = '$others'
export const FOCUSED = '$focused'

const duration = (d: number): ModuleDef['knobs'][number] => ({ name: 'duration', label: 'Duration', type: 'number', default: d, min: 0, max: 10000 })
const ms = { $knob: 'duration' }
/** An opacity value in a part's `set`: the object's own stored opacity, times a percentage. */
const stored = (percent?: number | { $knob: string }): Record<string, unknown> => ({ $stored: true, ...(percent === undefined ? {} : { percent }) })

export const BUILTIN_MODULES: BuiltinModule[] = [
  {
    id: 'reveal',
    name: 'Reveal',
    description: 'Clicking an object in the show brings other objects in, and clicking it again takes them away. It can also take objects away when it opens.',
    category: 'interaction',
    slots: [
      { name: 'clicked', label: 'Clicked object', many: false, optional: false, hint: 'What the presenter clicks in the show.' },
      { name: 'shows', label: 'Shows', many: true, optional: false, hint: 'What comes in when it opens.' },
      { name: 'hides', label: 'Hides', many: true, optional: true, hint: 'What goes away when it opens.' }
    ],
    knobs: [
      { name: 'effect', label: 'Effect', type: 'choice', default: 'fade', choices: [{ value: 'fade', label: 'Fade' }, { value: 'wipe', label: 'Wipe' }, { value: 'zoom', label: 'Zoom' }] },
      {
        name: 'direction',
        label: 'Direction',
        type: 'choice',
        default: 'left',
        shownWhen: { knob: 'effect', is: 'wipe' },
        choices: [{ value: 'left', label: 'From the left' }, { value: 'right', label: 'From the right' }, { value: 'top', label: 'From the top' }, { value: 'bottom', label: 'From the bottom' }]
      },
      duration(400)
    ],
    start: { kind: 'clicked', slot: 'clicked', mode: 'toggle' },
    parts: [
      { slot: 'shows', clip: 'fade-in', at: 0, ms, when: { knob: 'effect', is: 'fade' } },
      { slot: 'shows', clip: 'wipe-in', at: 0, ms, params: { direction: { $knob: 'direction' } }, when: { knob: 'effect', is: 'wipe' } },
      { slot: 'shows', clip: 'zoom-in', at: 0, ms, when: { knob: 'effect', is: 'zoom' } },
      { slot: 'hides', clip: 'fade-out', at: 0, ms, when: { knob: 'effect', is: 'fade' } },
      { slot: 'hides', clip: 'fade-out', at: 0, ms, when: { knob: 'effect', is: 'wipe' } },
      { slot: 'hides', clip: 'zoom-out', at: 0, ms, when: { knob: 'effect', is: 'zoom' } }
    ]
  },
  {
    id: 'focus',
    name: 'Focus',
    description: 'On a click, everything else on the slide dims so that the chosen objects stand out. It stays until another Focus or an Unfocus.',
    category: 'attention',
    slots: [{ name: 'this', label: 'Focus on', many: true, optional: false }],
    knobs: [{ name: 'dim', label: 'Dim others to (%)', type: 'number', default: 35, min: 0, max: 100 }, duration(500)],
    start: { kind: 'step' },
    parts: [
      // Its own objects back to their own opacity: an earlier Focus may have dimmed them.
      { slot: 'this', clip: 'change', at: 0, ms, set: { 'props.opacity': stored() } },
      { slot: OTHERS, clip: 'change', at: 0, ms, set: { 'props.opacity': stored({ $knob: 'dim' }) } }
    ]
  },
  {
    id: 'unfocus',
    name: 'Unfocus',
    description: 'On a click, ends a Focus: everything it dimmed comes back to its own opacity.',
    category: 'attention',
    slots: [],
    knobs: [duration(500)],
    start: { kind: 'step' },
    parts: [{ slot: FOCUSED, clip: 'change', at: 0, ms, set: { 'props.opacity': stored() } }]
  }
]

/** What a deck holds that modules need: its own clips and curves, its own modules and its size. */
export type ModuleLib = MotionLib & Pick<Deck, 'moduleDefs' | 'canvas'>

/** A module by id: built-in, or one of the deck's own. */
export function moduleDef(id: string, lib: Pick<Deck, 'moduleDefs'>): AnyModule | null {
  return BUILTIN_MODULES.find((m) => m.id === id) ?? lib.moduleDefs?.find((m) => m.id === id) ?? null
}

/** The uses of a slide. */
export const usesOf = (slide: Slide): ModuleUse[] => slide.uses ?? []

/** The module that made an item, with its use, or null for a hand animation (Edit shows such items read only). */
export function madeBy(slide: Slide, item: { use?: string | undefined }, lib: Pick<Deck, 'moduleDefs'>): { use: ModuleUse; def: AnyModule | null; name: string } | null {
  if (item.use === undefined) return null
  const use = usesOf(slide).find((u) => u.id === item.use)
  if (!use) return null
  const def = moduleDef(use.module, lib)
  return { use, def, name: def?.name ?? 'a module' }
}

type Knob = AnyModule['knobs'][number]
type KnobValue = number | string | boolean

/**
 * Does a knob apply to a use right now? A knob with `shownWhen` applies only while that choice knob has that value
 * (Direction only for a Wipe); the drop card and the use's panel hide the others. Its stored value is kept.
 */
export function knobShown(def: AnyModule, use: Pick<ModuleUse, 'knobs'>, k: Knob): boolean {
  // A knob no part reads any more stays in the module but is hidden on slides (spec A4c, T6).
  if (!knobUsed(def, k.name)) return false
  if (!k.shownWhen) return true
  return String(knobOf(def, use, k.shownWhen.knob)) === k.shownWhen.is
}

/** Why a value does not fit a knob, in plain words, or null. */
export function knobValueProblem(k: Knob, v: unknown): string | null {
  if (k.type === 'number') {
    if (typeof v !== 'number' || !Number.isFinite(v)) return `${k.label} takes a number.`
    if ((k.min !== undefined && v < k.min) || (k.max !== undefined && v > k.max)) return `${k.label} goes from ${k.min ?? '-∞'} to ${k.max ?? '∞'}.`
    return null
  }
  if (k.type === 'choice') {
    const values = (k.choices ?? []).map((c) => c.value)
    return typeof v === 'string' && values.includes(v) ? null : `${k.label} is one of ${values.map((x) => `"${x}"`).join(', ')}.`
  }
  return typeof v === 'string' && v.trim() !== '' ? null : `${k.label} takes a color.`
}

/**
 * A knob's value in a use: what the use says, else the module's default. A value that no longer fits the knob
 * (its module was changed: a choice that is gone, a number out of range) gives the default too (spec A4 M4).
 */
export function knobOf(def: AnyModule, use: Pick<ModuleUse, 'knobs'>, name: string): KnobValue | undefined {
  const k = def.knobs.find((x) => x.name === name)
  if (!k) return undefined
  const v = use.knobs[name]
  return v !== undefined && knobValueProblem(k, v) === null ? v : k.default
}

/** The click a use's items are on (1 = the first), 0 for a trigger (judged as when the slide opens), null when its holder is gone. */
export function clickOfUse(slide: Slide, use: ModuleUse): number | null {
  if ('beat' in use.at) {
    const i = slide.beats.findIndex((b) => b.id === (use.at as { beat: string }).beat)
    return i < 0 ? null : i + 1
  }
  const id = use.at.trigger
  return triggersOf(slide).some((t) => t.id === id) ? 0 : null
}

/** Does an object cover 90 % or more of the slide? Then it is a background, not something to dim. */
function coversSlide(c: Component, canvas: { width: number; height: number }): boolean {
  const b = boundsOf(c)
  const w = Math.max(0, Math.min(b.x + b.w, canvas.width) - Math.max(b.x, 0))
  const h = Math.max(0, Math.min(b.y + b.h, canvas.height) - Math.max(b.y, 0))
  return w * h >= 0.9 * canvas.width * canvas.height
}

/** The objects `$others` stands for in a use (see OTHERS), in slide order. */
export function othersOf(slide: Slide, use: ModuleUse, lib: ModuleLib): string[] {
  const click = clickOfUse(slide, use) ?? 0
  const inSlots = new Set([...Object.values(use.slots).flat(), ...(use.except ?? [])])
  const canvas = lib.canvas ?? { width: 1920, height: 1080 }
  return slide.components
    .filter((c) => !inSlots.has(c.id) && !c.locked && !drawnByPage(c) && !(c.type === 'text' && c.role === 'title') && !coversSlide(c, canvas))
    .filter((c) => isVisibleAt(slide, c.id, click) && (click === 0 || (appearsOn(slide, c.id) !== click && leavesOn(slide, c.id) !== click)))
    .map((c) => c.id)
}

/** The objects `$focused` stands for (see FOCUSED): what Focus uses on earlier clicks touched, still there and staying on this click. */
export function focusedOf(slide: Slide, use: ModuleUse): string[] {
  const click = clickOfUse(slide, use) ?? 0
  const earlier = new Set(usesOf(slide).filter((u) => u.module === 'focus' && u.id !== use.id && (clickOfUse(slide, u) ?? Infinity) < click).map((u) => u.id))
  const touched = new Set(slide.beats.flatMap((b) => b.items).filter((i) => i.use !== undefined && earlier.has(i.use)).map((i) => i.target))
  return slide.components
    .filter((c) => touched.has(c.id) && isVisibleAt(slide, c.id, click) && appearsOn(slide, c.id) !== click && leavesOn(slide, c.id) !== click)
    .map((c) => c.id)
}

/** The objects of one part: its slot's, or what a special slot stands for. */
function objectsOf(part: ModulePart, slide: Slide, use: ModuleUse, lib: ModuleLib): string[] {
  if (part.slot === OTHERS) return othersOf(slide, use, lib)
  if (part.slot === FOCUSED) return focusedOf(slide, use)
  return use.slots[part.slot] ?? []
}

const isKnobRef = (v: unknown): v is { $knob: string } => typeof v === 'object' && v !== null && '$knob' in v
const isStored = (v: unknown): v is { $stored: true; percent?: unknown } => typeof v === 'object' && v !== null && '$stored' in v

/**
 * Does anything in the module read this knob (spec A4c, T6)? Some part's `ms`, `params`, `set` (a percent of a stored
 * value included) or `when` names it, or another knob is shown only for one of its values (`shownWhen`). A knob that
 * nothing reads stays in the module, marked "not used" in the Studio, and is hidden on slides.
 */
export function knobUsed(def: Pick<AnyModule, 'parts' | 'knobs'>, name: string): boolean {
  const names = (v: unknown): boolean => (isKnobRef(v) ? v.$knob === name : isStored(v) ? isKnobRef(v.percent) && v.percent.$knob === name : false)
  return (
    def.parts.some((p) => names(p.ms) || p.when?.knob === name || Object.values(p.params ?? {}).some(names) || Object.values(p.set ?? {}).some(names)) ||
    def.knobs.some((k) => k.name !== name && k.shownWhen?.knob === name)
  )
}

/**
 * The items a use writes, in part order and slot order. Pure: the same use on the same slide gives the same items,
 * ids included (`<use id>-<part index>-<object id>`). Parts whose `when` does not match the knob, or whose clip is
 * unknown, write nothing. Values: { $knob } is the knob's value; in `set`, { $stored, percent } is the object's own
 * stored value at that path (opacity: objectOpacity) times percent / 100.
 */
export function expandUse(def: AnyModule, use: ModuleUse, slide: Slide, lib: ModuleLib): ClipUse[] {
  const knob = (name: string): number | string | boolean | undefined => knobOf(def, use, name)
  const value = (v: unknown): unknown => (isKnobRef(v) ? knob(v.$knob) : v)
  const out: ClipUse[] = []
  def.parts.forEach((part, pi) => {
    if (part.when && String(knob(part.when.knob)) !== part.when.is) return
    if (!clipDef(part.clip, lib)) return
    objectsOf(part, slide, use, lib).forEach((target, oi) => {
      const c = slide.components.find((x) => x.id === target)
      const item: ClipUse = { id: `${use.id}-${pi}-${target}`, target, clip: part.clip, at: part.at + (part.stagger ?? 0) * oi }
      const msValue = value(part.ms)
      if (typeof msValue === 'number') item.ms = msValue
      if (part.ease) item.ease = part.ease
      if (part.params) {
        const params = Object.fromEntries(Object.entries(part.params).map(([k, v]) => [k, value(v)]).filter(([, v]) => v !== undefined)) as ClipUse['params']
        if (params && Object.keys(params).length > 0) item.params = params
      }
      if (part.set) {
        item.set = Object.fromEntries(
          Object.entries(part.set).map(([path, v]) => {
            if (isStored(v)) {
              const own = c && path === 'props.opacity' ? objectOpacity(c) : 1
              const p = value(v.percent)
              return [path, typeof p === 'number' ? Math.round(own * p * 10) / 1000 : own]
            }
            return [path, value(v)]
          })
        )
      }
      item.use = use.id
      out.push(item)
    })
  })
  return withoutHandClashes(out, def, use, slide, lib)
}

/**
 * Design, Dec 8 (a re-expansion never causes a refusal): where an item made for `$others` or `$focused` would drive
 * a property that a hand item in the same click or trigger already drives on that object, the hand item wins and the
 * object is left out. Objects the person put in a slot are never left out: a hand item added there is refused (M1).
 */
function withoutHandClashes(items: ClipUse[], def: AnyModule, use: ModuleUse, slide: Slide, lib: ModuleLib): ClipUse[] {
  const special = new Set(def.parts.map((p, i) => (p.slot === OTHERS || p.slot === FOCUSED ? i : -1)).filter((i) => i >= 0))
  if (special.size === 0) return items
  const click = clickOfUse(slide, use)
  if (click === null) return items
  const holder = 'beat' in use.at ? slide.beats[click - 1]?.items : triggersOf(slide).find((t) => 'trigger' in use.at && t.id === use.at.trigger)?.items
  const hand = (holder ?? []).filter((i) => i.use === undefined)
  if (hand.length === 0) return items
  const ends = (i: ClipUse): { from: Component | null; to: Component | null } => ('beat' in use.at ? clickEnds(slide, click, i) : triggerEnds(slide, 0, i))
  const handKeys = new Set(hand.flatMap((i) => [...drivesOf(i, ends(i), lib).keys()]))
  return items.filter((i) => {
    const part = Number(i.id.slice(use.id.length + 1).split('-')[0])
    if (!special.has(part)) return true
    return ![...drivesOf(i, ends(i), lib).keys()].some((k) => handKeys.has(k))
  })
}

/** The items of a slide that carry this use's id, wherever they are. */
export function itemsOfUse(slide: Slide, useId: string): ClipUse[] {
  return [...slide.beats.flatMap((b) => b.items), ...triggersOf(slide).flatMap((t) => t.items)].filter((i) => i.use === useId)
}

/** Put a use's items in its holder: where its first old item was, else at the end. Its old items anywhere are dropped. */
export function placeItems(slide: Slide, use: ModuleUse, items: ClipUse[]): Slide {
  const put = (list: ClipUse[]): ClipUse[] => {
    const at = list.findIndex((i) => i.use === use.id)
    const rest = list.filter((i) => i.use !== use.id)
    if (at < 0) return [...rest, ...items]
    const before = list.slice(0, at).filter((i) => i.use !== use.id).length
    return [...rest.slice(0, before), ...items, ...rest.slice(before)]
  }
  const strip = (list: ClipUse[]): ClipUse[] => list.filter((i) => i.use !== use.id)
  const holds = (id: string, kind: 'beat' | 'trigger'): boolean => (kind === 'beat' ? 'beat' in use.at && use.at.beat === id : 'trigger' in use.at && use.at.trigger === id)
  return {
    ...slide,
    beats: slide.beats.map((b) => ({ ...b, items: holds(b.id, 'beat') ? put(b.items) : strip(b.items) })),
    ...(slide.triggers ? { triggers: slide.triggers.map((t) => ({ ...t, items: holds(t.id, 'trigger') ? put(t.items) : strip(t.items) })) } : {})
  }
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/**
 * After a command: every use of the slide is whole and equal to its expansion (spec A4 2.3, M3, M6).
 * - A use whose click or trigger is gone, or whose module is unknown, is removed (its items went with the holder,
 *   or lose their tag).
 * - Objects that are gone leave its slots; a required slot left empty removes the use and its items.
 * - Every other use is written again from expandUse, in click order (an Unfocus reads the Focus before it), so a
 *   changed knob, a slot object changed on Start, or an object added, deleted, locked or unlocked ($others) shows.
 * - Items whose use is gone lose nothing but are removed, so no item points at a use that does not exist.
 * Returns the same slide when nothing changed.
 */
export function settleUses(slide: Slide, lib: ModuleLib): Slide {
  const tagged = [...slide.beats.flatMap((b) => b.items), ...triggersOf(slide).flatMap((t) => t.items)].some((i) => i.use !== undefined)
  if (usesOf(slide).length === 0 && !tagged) return slide
  const targets = targetsOf(slide)
  const kept: ModuleUse[] = []
  for (const use of usesOf(slide)) {
    const def = moduleDef(use.module, lib)
    if (!def || clickOfUse(slide, use) === null) continue
    // A slot or knob the presentation's own module no longer has leaves the use (A4c answer 3: removing a slot in
    // the Studio). A built-in module's use keeps keys it does not know: a newer SciStage may have written them.
    const own = 'custom' in def
    const slots = Object.fromEntries(Object.entries(use.slots).filter(([name]) => !own || def.slots.some((s) => s.name === name)).map(([name, ids]) => [name, ids.filter((id) => targets.has(id))]))
    const knobs = !own || Object.keys(use.knobs).every((k) => def.knobs.some((x) => x.name === k)) ? use.knobs : Object.fromEntries(Object.entries(use.knobs).filter(([k]) => def.knobs.some((x) => x.name === k)))
    // A required slot whose last object is gone ends the use (M3). One the use never filled (the module gained it
    // after the use was made) does not: the use keeps working without it (M4).
    if (def.slots.some((s) => !s.optional && (use.slots[s.name]?.length ?? 0) > 0 && (slots[s.name]?.length ?? 0) === 0)) continue
    const except = use.except?.filter((id) => targets.has(id))
    let next = same(slots, use.slots) ? use : { ...use, slots }
    if (knobs !== use.knobs) next = { ...next, knobs }
    if (use.except && !same(except, use.except)) {
      const { except: _old, ...rest } = next
      next = except && except.length > 0 ? { ...rest, except } : rest
    }
    kept.push(next)
  }
  // Items tagged with a use that is no longer there go too.
  const live = new Set(kept.map((u) => u.id))
  const drop = (list: ClipUse[]): ClipUse[] => (list.some((i) => i.use !== undefined && !live.has(i.use)) ? list.filter((i) => i.use === undefined || live.has(i.use)) : list)
  let out: Slide = {
    ...slide,
    uses: kept,
    beats: slide.beats.map((b) => {
      const items = drop(b.items)
      return items === b.items ? b : { ...b, items }
    }),
    ...(slide.triggers ? { triggers: slide.triggers.map((t) => { const items = drop(t.items); return items === t.items ? t : { ...t, items } }) } : {})
  }
  // Click order: uses on earlier clicks first, triggers (judged at 0) before all.
  const order = [...kept].sort((a, b) => (clickOfUse(out, a) ?? 0) - (clickOfUse(out, b) ?? 0))
  for (const use of order) {
    const items = expandUse(moduleDef(use.module, lib)!, use, out, lib)
    // A use with nothing left to animate is no use (an Unfocus whose Focus is gone): it goes, with its items.
    if (items.length === 0) {
      out = placeItems({ ...out, uses: usesOf(out).filter((u) => u.id !== use.id) }, use, [])
      continue
    }
    if (same(items, itemsOfUse(out, use.id))) continue
    out = placeItems(out, use, items)
  }
  // A slide that never had uses keeps no empty list (its file stays as it was).
  if (usesOf(out).length === 0 && slide.uses === undefined) {
    const { uses: _gone, ...rest } = out
    out = rest
  }
  return same(out, slide) ? slide : out
}

/** A use whose stored items differ from its expansion (spec A4 2.3): reported by check_slide, never refused. */
export function useMismatches(slide: Slide, lib: ModuleLib): ModuleUse[] {
  return usesOf(slide).filter((use) => {
    const def = moduleDef(use.module, lib)
    return !def || !same(expandUse(def, use, slide, lib), itemsOfUse(slide, use.id))
  })
}

/** A use that a command took away (spec A4 M3), in words a notice can show: "Focus on click 2". */
export type RemovedUse = { slideId: string; useId: string; module: string; name: string; where: string }

/**
 * The uses that are in `before` and not in `after`, slide by slide: deleted with the last object of a required slot,
 * with their click or trigger, by modules.remove or unlink, or left with nothing to animate. Slides that are gone
 * count too. `where` is "on click N", "when <object> is clicked" or "when the slide opens", as it was before.
 */
export function removedUses(before: Pick<Deck, 'slides' | 'moduleDefs'>, after: Pick<Deck, 'slides'>): RemovedUse[] {
  if (before.slides === after.slides) return []
  const now = new Map(after.slides.map((s) => [s.id, s]))
  const out: RemovedUse[] = []
  for (const slide of before.slides) {
    const uses = usesOf(slide)
    if (uses.length === 0) continue
    const next = now.get(slide.id)
    if (next === slide) continue
    const kept = new Set(next ? usesOf(next).map((u) => u.id) : [])
    for (const use of uses) {
      if (kept.has(use.id)) continue
      const n = clickOfUse(slide, use)
      let where = 'when the slide opens'
      if ('beat' in use.at) where = n === null ? 'on a click' : `on click ${n}`
      else {
        const tid = use.at.trigger
        const t = triggersOf(slide).find((x) => x.id === tid)
        if (t && 'click' in t.on) {
          const objectId = t.on.click
          const o = slide.components.find((c) => c.id === objectId)
          where = `when ${o?.name ?? 'its object'} is clicked`
        }
      }
      out.push({ slideId: slide.id, useId: use.id, module: use.module, name: moduleDef(use.module, before)?.name ?? use.module, where })
    }
  }
  return out
}

/** Every use of a module in the deck, with its slide. */
export function usesOfModule(deck: Pick<Deck, 'slides'>, moduleId: string): { slideId: string; use: ModuleUse }[] {
  return deck.slides.flatMap((s) => usesOf(s).filter((u) => u.module === moduleId).map((use) => ({ slideId: s.id, use })))
}

/** A new use id on a slide: u-<module>-<n>. */
export function freeUseId(slide: Slide, moduleId: string): string {
  let n = 1
  while (usesOf(slide).some((u) => u.id === `u-${moduleId}-${n}`)) n++
  return `u-${moduleId}-${n}`
}

const SPECIAL = new Set([OTHERS, FOCUSED])

/** What is wrong with a module of the deck's own, in plain words, or null (spec A4 2.1). Built-ins are not checked here. */
export function moduleDefProblem(def: ModuleDef, lib: ModuleLib): string | null {
  const slotNames = def.slots.map((s) => s.name)
  if (new Set(slotNames).size !== slotNames.length) return 'Two slots have the same name.'
  const bad = slotNames.find((n) => n.startsWith('$'))
  if (bad) return `A slot's name cannot start with "$" ("${bad}"): $others and $focused are given by SciStage.`
  const knobNames = def.knobs.map((k) => k.name)
  if (new Set(knobNames).size !== knobNames.length) return 'Two knobs have the same name.'
  for (const k of def.knobs) {
    if (k.type === 'choice' && (k.choices ?? []).length === 0) return `The knob "${k.name}" is a choice with no choices.`
    const why = knobValueProblem(k, k.default)
    if (why) return `The default of the knob "${k.name}" does not fit it: ${why}`
  }
  const knob = (name: string): Knob | undefined => def.knobs.find((k) => k.name === name)
  for (const k of def.knobs) {
    if (!k.shownWhen) continue
    const on = knob(k.shownWhen.knob)
    if (k.shownWhen.knob === k.name) return `The knob "${k.name}" cannot depend on itself.`
    if (!on || on.type !== 'choice') return `The knob "${k.name}" shows only when "${k.shownWhen.knob}" has a value, which is not a choice knob of the module.`
    if (!(on.choices ?? []).some((c) => c.value === k.shownWhen!.is)) return `The knob "${k.name}" shows only when "${k.shownWhen.knob}" is "${k.shownWhen.is}", which is not one of its choices.`
  }
  const refs = (v: unknown): string[] => (isKnobRef(v) ? [v.$knob] : isStored(v) && isKnobRef(v.percent) ? [v.percent.$knob] : [])
  for (const [i, part] of def.parts.entries()) {
    const where = `Part ${i + 1}`
    if (!SPECIAL.has(part.slot) && !slotNames.includes(part.slot)) return `${where} names the slot "${part.slot}", which the module does not have.`
    const clip = clipDef(part.clip, lib)
    if (!clip) return `${where} plays "${part.clip}", which is not a clip.`
    if (clip.importOnly) return `${where} plays an imported deck's own styles, which a module cannot use.`
    if (part.set && clip.kind !== 'change') return `${where} has values to set, which only a change clip takes.`
    const bad = Object.keys(part.set ?? {}).find((p) => !ANIMATABLE.includes(p))
    if (bad) return `${where} sets "${bad}", which a change cannot animate. A change animates only ${ANIMATABLE.map((p) => `"${p}"`).join(', ')}.`
    if (part.when) {
      const k = knob(part.when.knob)
      if (!k || k.type !== 'choice') return `${where} depends on "${part.when.knob}", which is not a choice knob of the module.`
      if (!(k.choices ?? []).some((c) => c.value === part.when!.is)) return `${where} depends on "${part.when.knob}" being "${part.when.is}", which is not one of its choices.`
    }
    const named = [...refs(part.ms), ...Object.values(part.params ?? {}).flatMap(refs), ...Object.values(part.set ?? {}).flatMap(refs)]
    const missing = named.find((n) => !knob(n))
    if (missing) return `${where} uses the knob "${missing}", which the module does not have.`
  }
  if (def.start.kind === 'clicked') {
    const start = def.start
    const slot = def.slots.find((s) => s.name === start.slot)
    if (!slot) return `It starts when "${start.slot}" is clicked, but the module has no such slot.`
    if (slot.many || slot.optional) return `It starts when "${slot.label}" is clicked, so that slot holds exactly one object (not many, not optional).`
  }
  return null
}

const KIND_WORDS: Record<ClipDef['kind'], string> = { enter: 'brings an object in', exit: 'takes an object away', change: 'changes an object to the values in "set"', emphasis: 'draws attention to an object and ends as it began' }

/** An example run_commands entry: what get_blocks shows for each block, with <placeholders> for the ids. */
type Example = { id: string; params: Record<string, unknown> }

/**
 * The catalog Claude reads (spec A4 section 7, get_blocks): every effect and every module, built-in and the deck's
 * own, each with what it needs and one example call. Placeholders: "<slide id>", "<object id>", "<slot> object id".
 */
export function blocksOf(deck: Pick<Deck, 'clips' | 'moduleDefs'>): { effects: unknown[]; modules: unknown[] } {
  const effects = [...CLIPS, ...(deck.clips as readonly ClipDef[])]
    .filter((c) => !c.importOnly)
    .map((c) => {
      const example: Example = { id: 'motion.add', params: { slideId: '<slide id>', click: 'new', item: { target: '<object id>', clip: c.id, ...(c.kind === 'change' ? { set: { 'layout.x': 900 } } : {}) } } }
      return { id: c.id, name: c.name, kind: c.kind, does: KIND_WORDS[c.kind], ms: c.ms, ...(c.params.length > 0 ? { knobs: c.params } : {}), ...(c.custom ? { own: true } : {}), example }
    })
  const modules = [...BUILTIN_MODULES, ...(deck.moduleDefs ?? [])].map((m) => {
    const slots = Object.fromEntries(m.slots.filter((s) => !s.optional).map((s) => [s.name, [`<${s.name} object id>`]]))
    const knobs = Object.fromEntries(m.knobs.map((k) => [k.name, k.default]))
    const params: Record<string, unknown> = { slideId: '<slide id>', module: m.id, slots, knobs, ...(m.start.kind === 'step' ? { click: 'new' } : {}) }
    return {
      id: m.id,
      name: m.name,
      description: m.description,
      category: m.category,
      start: m.start,
      slots: m.slots,
      knobs: m.knobs,
      ...('custom' in m ? { own: true } : {}),
      example: { id: 'modules.apply', params } satisfies Example,
      ...(m.id === 'unfocus' ? { note: 'Needs a Focus on an earlier click of the same slide.' } : {})
    }
  })
  return { effects, modules }
}

/**
 * For the drop card (spec A4b): what a use's `$others` part would animate, and why every other object of the slide is
 * left out. `dims` are the objects it would take ticked or not (an object ticked out goes to the use's `except`);
 * `leftOut` names the rest of the slide's objects that are in no slot, each with the reason in plain words.
 * Empty for a module without a `$others` part.
 */
export function othersReport(slide: Slide, use: ModuleUse, lib: ModuleLib): { dims: string[]; leftOut: { id: string; why: string }[] } {
  const def = moduleDef(use.module, lib)
  if (!def) return { dims: [], leftOut: [] }
  const parts = def.parts.map((p, i) => (p.slot === OTHERS ? i : -1)).filter((i) => i >= 0)
  if (parts.length === 0) return { dims: [], leftOut: [] }
  const open: ModuleUse = { ...use, except: [] }
  const candidates = othersOf(slide, open, lib)
  // What the expansion keeps: an object a hand animation already drives on this click is left out (the hand item wins).
  const kept = new Set(expandUse(def, open, slide, lib).filter((i) => parts.some((p) => i.id.startsWith(`${use.id}-${p}-`))).map((i) => i.target))
  const dims = candidates.filter((id) => kept.has(id))
  const inSlots = new Set(Object.values(use.slots).flat())
  const click = clickOfUse(slide, use) ?? 0
  const canvas = lib.canvas ?? { width: 1920, height: 1080 }
  const why = (c: Component): string => {
    if (c.type === 'text' && c.role === 'title') return "the slide's title"
    if (c.locked) return 'locked'
    if (drawnByPage(c)) return 'drawn by its imported page'
    if (coversSlide(c, canvas)) return 'covers the slide'
    if (!isVisibleAt(slide, c.id, click) && leavesOn(slide, c.id) !== click) return 'not on the slide on this click'
    if (click > 0 && appearsOn(slide, c.id) === click) return 'comes in on this click'
    if (click > 0 && leavesOn(slide, c.id) === click) return 'leaves on this click'
    return 'animated by hand on this click'
  }
  const leftOut = slide.components.filter((c) => !inSlots.has(c.id) && !dims.includes(c.id)).map((c) => ({ id: c.id, why: why(c) }))
  return { dims, leftOut }
}

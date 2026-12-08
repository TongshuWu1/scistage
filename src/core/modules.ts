import { clipDef, type MotionLib } from './clips'
import { boundsOf } from './geometry'
import { appearsOn, clickEnds, drawnByPage, isVisibleAt, leavesOn, objectOpacity, targetsOf } from './motion'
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
 *   (its page draws its opacity), and on a click, an object that comes or goes on that same click.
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

/** A knob's value in a use: what the use says, else the module's default. */
export function knobOf(def: AnyModule, use: ModuleUse, name: string): number | string | boolean | undefined {
  return use.knobs[name] ?? def.knobs.find((k) => k.name === name)?.default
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
  const inSlots = new Set(Object.values(use.slots).flat())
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
function placeItems(slide: Slide, use: ModuleUse, items: ClipUse[]): Slide {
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
    const slots = Object.fromEntries(Object.entries(use.slots).map(([name, ids]) => [name, ids.filter((id) => targets.has(id))]))
    if (def.slots.some((s) => !s.optional && (slots[s.name]?.length ?? 0) === 0)) continue
    kept.push(same(slots, use.slots) ? use : { ...use, slots })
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
    if (same(items, itemsOfUse(out, use.id))) continue
    out = placeItems(out, use, items)
  }
  // A slide that never had uses keeps no empty list (its file stays as it was).
  if (kept.length === 0 && slide.uses === undefined) {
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

import { CLIPS, clipDef, type ClipDef, type ClipKind } from '@core/clips'
import { runCommand } from '@core/commands'
import { appearsOn, leavesOn } from '@core/motion'
import { BUILTIN_MODULES, clickOfUse, knobOf, knobShown, moduleDef, othersReport, usesOf, type AnyModule } from '@core/modules'
import type { Deck, ModuleUse, Slide } from '@core/schema'
import { STUDIO_IN_EDITOR } from '../features'

// Spec A4b part 4: the gallery of the Animations tab and the drop card's draft. Pure: the components call these.

/** One card of the gallery: an effect (a clip) or a module. */
export type Block = { kind: 'effect'; id: string; name: string; group: Group; own: boolean; clip: ClipKind } | { kind: 'module'; id: string; name: string; group: Group; own: boolean; description: string }
/** The category chips: All, Comes in, Goes out, Attention, Interaction, Mine. */
export type Group = 'enter' | 'exit' | 'attention' | 'interaction' | 'other'
export const GROUPS: { id: Group | 'all' | 'mine'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'enter', label: 'Comes in' },
  { id: 'exit', label: 'Goes out' },
  { id: 'attention', label: 'Attention' },
  { id: 'interaction', label: 'Interaction' },
  { id: 'mine', label: 'Mine' }
]

const CLIP_GROUP: Record<ClipKind, Group> = { enter: 'enter', exit: 'exit', emphasis: 'attention', change: 'other' }

/**
 * The one catalog the gallery shows (spec A4 5.2): the effects that can be put on an object by themselves (not "change",
 * which needs values, nor an imported deck's own styles) and every module, built in and the presentation's own.
 */
export function blocks(deck: Pick<Deck, 'clips' | 'moduleDefs'>): Block[] {
  const effects = [...CLIPS, ...(deck.clips as readonly ClipDef[])]
    .filter((c) => !c.importOnly && c.kind !== 'change' && (!c.studio || STUDIO_IN_EDITOR))
    .map((c): Block => ({ kind: 'effect', id: c.id, name: c.name, group: CLIP_GROUP[c.kind], own: c.custom === true, clip: c.kind }))
  const modules = [...BUILTIN_MODULES, ...(deck.moduleDefs ?? [])].map(
    (m): Block => ({ kind: 'module', id: m.id, name: m.name, group: m.category === 'enter' || m.category === 'exit' || m.category === 'attention' || m.category === 'interaction' ? m.category : 'other', own: 'custom' in m && m.custom === true, description: m.description })
  )
  return [...modules, ...effects]
}

/** The cards a search and a chip leave: the words are looked for in the name (and a module's description). */
export function filterBlocks(list: Block[], query: string, group: Group | 'all' | 'mine'): Block[] {
  const q = query.trim().toLowerCase()
  return list.filter((b) => (group === 'all' || (group === 'mine' ? b.own : b.group === group)) && (q === '' || b.name.toLowerCase().includes(q) || (b.kind === 'module' && b.description.toLowerCase().includes(q))))
}

/** The drop card's draft: what Apply would write. Nothing is in the deck until then. */
export interface DropDraft {
  slideId: string
  module: string
  /** The object the card was dropped on (focus goes back to it), or null when dropped on a click chip. */
  anchor: string | null
  /** A module that plays on a click: that click, or "new". */
  click: number | 'new' | null
  slots: Record<string, string[]>
  knobs: Record<string, number | string | boolean>
  /** Objects ticked out of `$others`. */
  except: string[]
  /** The slot whose objects are being picked on the slide, if any. */
  picking: string | null
  /** "Change objects…" of a use on the slide: Apply changes that use instead of adding one. */
  editing: string | null
  /** Why Apply said no, shown on the card. */
  error: string | null
}

/** A new draft for a module dropped on an object (or a click chip): the object fills the first slot. */
export function newDraft(deck: Deck, slide: Slide, moduleId: string, at: { object: string | null; click: number | null; editStep: number }): DropDraft | null {
  const def = moduleDef(moduleId, deck)
  if (!def) return null
  const first = def.slots[0]
  const slots: Record<string, string[]> = first && at.object ? { [first.name]: [at.object] } : {}
  let click: DropDraft['click'] = null
  if (def.start.kind === 'step') {
    if (at.click !== null) click = at.click
    else if (at.editStep > 0) click = at.editStep
    else if (at.object && appearsOn(slide, at.object) > 0) click = appearsOn(slide, at.object)
    else click = 'new'
  }
  return { slideId: slide.id, module: def.id, anchor: at.object, click, slots, knobs: {}, except: [], picking: null, editing: null, error: null }
}

/** The draft for "Change objects…" of a use already on the slide. */
export function editDraft(slide: Slide, use: ModuleUse, anchor: string | null): DropDraft {
  const n = clickOfUse(slide, use)
  return { slideId: slide.id, module: use.module, anchor, click: 'beat' in use.at ? n : null, slots: { ...use.slots }, knobs: { ...use.knobs }, except: [...(use.except ?? [])], picking: null, editing: use.id, error: null }
}

/** The modules.apply parameters of a draft. */
export function applyParams(d: DropDraft): { slideId: string; module: string; slots: Record<string, string[]>; knobs: Record<string, number | string | boolean>; except: string[]; click?: number | 'new' } {
  return { slideId: d.slideId, module: d.module, slots: d.slots, knobs: d.knobs, except: d.except, ...(d.click !== null ? { click: d.click } : {}) }
}

/** The required slots a draft leaves empty, by their labels: Apply names them. */
export function emptySlots(def: AnyModule, d: DropDraft): string[] {
  return def.slots.filter((s) => !s.optional && (d.slots[s.name]?.length ?? 0) === 0).map((s) => s.label)
}

/**
 * What the draft would do, worked out on a copy of the deck: the use as it would be, and for a module that dims or
 * moves "the other objects" ($others), which ones it takes and why the rest are left out. `error` is the refusal
 * Apply would get (null when it would go through).
 */
export function preview(deck: Deck, d: DropDraft): { use: ModuleUse | null; dims: string[]; leftOut: { id: string; why: string }[]; error: string | null } {
  const def = moduleDef(d.module, deck)
  if (!def) return { use: null, dims: [], leftOut: [], error: 'This module is gone.' }
  const missing = emptySlots(def, d)
  if (missing.length > 0) return { use: null, dims: [], leftOut: [], error: `Pick ${missing.join(' and ')} first.` }
  // Worked out with nothing ticked out, so every object it could take is listed, ticked or not.
  const r = d.editing
    ? runCommand(deck, 'modules.setSlots', { slideId: d.slideId, use: d.editing, slots: d.slots, except: [] })
    : runCommand(deck, 'modules.apply', { ...applyParams(d), except: [] })
  if (!r.ok) return { use: null, dims: [], leftOut: [], error: r.error }
  const slide = r.deck.slides.find((s) => s.id === d.slideId)!
  const use = d.editing ? usesOf(slide).find((u) => u.id === d.editing)! : usesOf(slide).at(-1)!
  const { dims, leftOut } = othersReport(slide, use, r.deck)
  return { use, dims, leftOut, error: null }
}

/** The knobs a draft shows: those whose shownWhen holds for the values chosen so far. */
export function shownKnobs(def: AnyModule, knobs: DropDraft['knobs']): AnyModule['knobs'] {
  return def.knobs.filter((k) => knobShown(def, { knobs }, k))
}

/** A knob's value in a draft or a use. */
export const knobValue = (def: AnyModule, knobs: DropDraft['knobs'], name: string): number | string | boolean | undefined => knobOf(def, { knobs }, name)

/** "At Unfocus on click 4", "At the next Focus on click 3" or "Stays to the end of the slide": where a Focus ends. */
export function focusEnds(slide: Slide, use: ModuleUse): string | null {
  if (use.module !== 'focus') return null
  const at = clickOfUse(slide, use) ?? 0
  const next = usesOf(slide)
    .filter((u) => (u.module === 'focus' || u.module === 'unfocus') && u.id !== use.id && (clickOfUse(slide, u) ?? 0) > at)
    .sort((a, b) => (clickOfUse(slide, a) ?? 0) - (clickOfUse(slide, b) ?? 0))[0]
  if (!next) return 'Stays to the end of the slide'
  return `${next.module === 'unfocus' ? 'At Unfocus' : 'At the next Focus'} on click ${clickOfUse(slide, next)}`
}

/**
 * The objects a Focus has dimmed on click `click` of the slide (the "Dimmed" mark, spec A4b 7): the last module
 * change of an object's opacity up to that click left it lower than its own. Never drawn in the show or exports.
 */
export function dimmedAt(slide: Slide, click: number, own: (id: string) => number): Set<string> {
  const last = new Map<string, number>()
  slide.beats.slice(0, Math.max(0, click)).forEach((b) => {
    for (const i of b.items) {
      if (i.use === undefined || !i.set || typeof i.set['props.opacity'] !== 'number') continue
      last.set(i.target, i.set['props.opacity'] as number)
    }
  })
  return new Set([...last].filter(([id, o]) => o < own(id) - 0.001 && leavesOn(slide, id) !== click).map(([id]) => id))
}

/** The modules of a slide that hold this object (in a slot, as the clicked object, or dimmed by it), click order. */
export function usesWith(slide: Slide, id: string): ModuleUse[] {
  return usesOf(slide)
    .filter((u) => Object.values(u.slots).some((l) => l.includes(id)))
    .sort((a, b) => (clickOfUse(slide, a) ?? 0) - (clickOfUse(slide, b) ?? 0))
}

/** The effect clip's definition, for the gallery's tooltips. */
export const effectDef = (deck: Deck, id: string): ClipDef | null => clipDef(id, deck)

// ---- where the drop card goes ----

export type Bounds = { left: number; top: number; right: number; bottom: number }
const GAP = 16
const EDGE = 8
/**
 * Where a w x h card goes beside `box`: the first of right, left, below, above that fits inside one of `areas`
 * (tried in order) without covering the box. Null when none does.
 */
export type Side = 'right' | 'left' | 'below' | 'above'
export function besideBox(box: Bounds, w: number, h: number, areas: Bounds[]): { left: number; top: number; side: Side } | null {
  for (const a of areas) {
    const clampTop = (t: number): number => Math.max(a.top + EDGE, Math.min(t, a.bottom - EDGE - h))
    const clampLeft = (l: number): number => Math.max(a.left + EDGE, Math.min(l, a.right - EDGE - w))
    const tries = [
      { side: 'right' as const, left: box.right + GAP, top: clampTop(box.top - 24) },
      { side: 'left' as const, left: box.left - GAP - w, top: clampTop(box.top - 24) },
      { side: 'below' as const, left: clampLeft(box.left), top: box.bottom + GAP },
      { side: 'above' as const, left: clampLeft(box.left), top: box.top - GAP - h }
    ]
    for (const t of tries) {
      const inside = t.left >= a.left + EDGE && t.top >= a.top + EDGE && t.left + w <= a.right - EDGE && t.top + h <= a.bottom - EDGE
      const covers = t.left < box.right && t.left + w > box.left && t.top < box.bottom && t.top + h > box.top
      if (inside && !covers) return t
    }
  }
  return null
}

// ---- the gallery's small drawings ----

/** What a tile draws: the end state, with how it got there hinted. Read from the clip's tracks, so own clips get one too. */
export type Figure =
  | { motion: 'appear' | 'fade' | 'zoom' | 'pop' | 'draw' | 'pulse' | 'color' | 'spin' | 'shake'; exit: boolean }
  | { motion: 'fly' | 'wipe'; exit: boolean; side: 'left' | 'right' | 'top' | 'bottom' }

export function figureOf(def: ClipDef): Figure {
  const exit = def.kind === 'exit'
  const choice = (name: string): string | undefined => {
    const p = def.params.find((x) => x.name === name)
    return p && typeof p.default === 'string' ? p.default : undefined
  }
  const tracks = def.tracks === 'auto' ? [] : def.tracks.filter((t) => !t.when || choice(t.when.param) === t.when.is)
  const has = (...props: string[]): boolean => tracks.some((t) => props.includes(t.prop))
  if (has('draw')) return { motion: 'draw', exit }
  if (has('clip')) {
    const side = choice('direction')
    return { motion: 'wipe', exit, side: side === 'right' || side === 'top' || side === 'bottom' ? side : 'left' }
  }
  if (has('rotate')) return { motion: 'spin', exit }
  if (has('fill', 'color', 'stroke')) return { motion: 'color', exit }
  const moved = tracks.find((t) => t.prop === 'x' || t.prop === 'y')
  if (moved && def.kind === 'emphasis') return { motion: 'shake', exit }
  if (moved) {
    // The key away from the object's own place: the first one coming in, the last one going out.
    const key = exit ? moved.keys[moved.keys.length - 1] : moved.keys[0]
    const v = key?.v
    const times = v && typeof v === 'object' && 'times' in v && typeof v.times === 'number' ? v.times : 1
    const side = moved.prop === 'x' ? (times < 0 ? 'left' : 'right') : times < 0 ? 'top' : 'bottom'
    return { motion: 'fly', exit, side }
  }
  const scale = tracks.find((t) => t.prop === 'scale' || t.prop === 'w' || t.prop === 'h')
  if (scale) {
    if (def.kind === 'emphasis') return { motion: 'pulse', exit }
    const over = scale.keys.some((k) => (typeof k.v === 'number' && k.v > 1) || (typeof k.v === 'object' && k.v !== null && '$param' in k.v))
    return { motion: over ? 'pop' : 'zoom', exit }
  }
  if (has('opacity')) return { motion: 'fade', exit }
  return { motion: def.kind === 'emphasis' ? 'pulse' : 'appear', exit }
}

/** A w x h card at `at`, moved just enough to be inside `win` (8 px from its edges where it fits). */
export function clampInto(at: { left: number; top: number }, w: number, h: number, win: Bounds): { left: number; top: number } {
  return { left: Math.max(win.left + EDGE, Math.min(at.left, win.right - w - EDGE)), top: Math.max(win.top + EDGE, Math.min(at.top, win.bottom - h - EDGE)) }
}

/**
 * The card's place after its size changed (design, PR 119): it keeps its side. Above its object it keeps its bottom
 * edge 16 px over it, so it grows upwards; on the other sides it keeps its top. Then it is kept inside the window.
 * Null when that would cover the object or not fit: the card is placed afresh.
 */
export function refit(at: { left: number; top: number }, side: Side | null, box: Bounds, w: number, h: number, win: Bounds): { left: number; top: number } | null {
  const top = side === 'above' ? box.top - GAP - h : at.top
  const c = clampInto({ left: at.left, top }, w, h, win)
  const inside = c.left >= win.left && c.top >= win.top && c.left + w <= win.right && c.top + h <= win.bottom
  const covers = c.left < box.right && c.left + w > box.left && c.top < box.bottom && c.top + h > box.top
  return inside && !covers ? c : null
}

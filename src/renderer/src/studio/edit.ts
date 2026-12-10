import { clipDef, type MotionLib } from '@core/clips'
import { FOCUSED, knobUsed, OTHERS, usesOfModule } from '@core/modules'
import type { Deck, ModuleDef, ModuleKnob, ModulePart } from '@core/schema'

/**
 * The Studio's edits of a module of one's own (spec A4c part 2), as patches for `modules.updateDef`. Each returns the
 * fields that change, or a sentence saying why it cannot be done (the schema's limits in plain words, spec A4c 9).
 */
export type Edit = { patch: Partial<Pick<ModuleDef, 'name' | 'description' | 'category' | 'slots' | 'knobs' | 'start' | 'parts'>> } | { error: string }

export const MAX_SLOTS = 8
export const MAX_KNOBS = 20
export const MAX_PARTS = 40

/** One part changed. Fields given as undefined are taken away (back to the clip's own). */
export function setPart(def: ModuleDef, i: number, change: Partial<ModulePart>): Edit {
  const p = def.parts[i]
  if (!p) return { error: 'That effect is gone.' }
  const next: Record<string, unknown> = { ...p }
  for (const [k, v] of Object.entries(change)) {
    if (v === undefined) delete next[k]
    else next[k] = v
  }
  return { patch: { parts: def.parts.map((x, j) => (j === i ? (next as ModulePart) : x)) } }
}

/**
 * Another effect for a part (spec A4c 8: changing Kind keeps `at`, `ms` and `when`). Params the new clip does not
 * have go; `set` stays only for a change clip.
 */
export function setPartClip(def: ModuleDef, i: number, clip: string, lib: MotionLib): Edit {
  const p = def.parts[i]
  const c = clipDef(clip, lib)
  if (!p || !c) return { error: 'That effect is gone.' }
  const names = new Set(c.params.map((x) => x.name))
  const params = Object.fromEntries(Object.entries(p.params ?? {}).filter(([k]) => names.has(k)))
  const next: ModulePart = { slot: p.slot, clip, at: p.at }
  if (p.ms !== undefined) next.ms = p.ms
  if (p.ease !== undefined) next.ease = p.ease
  if (Object.keys(params).length > 0) next.params = params
  if (c.kind === 'change' && p.set) next.set = p.set
  if (c.kind === 'change' && !next.set) next.set = { 'props.opacity': 1 }
  if (p.when) next.when = p.when
  if (p.stagger !== undefined) next.stagger = p.stagger
  return { patch: { parts: def.parts.map((x, j) => (j === i ? next : x)) } }
}

/** "+ Effect": a new part on a slot, starting where the slot's last part ends (or at 0). */
export function addPart(def: ModuleDef, slot: string, clip: string, lib: MotionLib): Edit {
  if (def.parts.length >= MAX_PARTS) return { error: `A module holds ${MAX_PARTS} effects at most.` }
  const c = clipDef(clip, lib)
  if (!c) return { error: 'That effect is gone.' }
  const part: ModulePart = { slot, clip, at: 0 }
  if (c.kind === 'change') part.set = { 'props.opacity': 1 }
  return { patch: { parts: [...def.parts, part] } }
}

/** Delete effect. A module keeps at least one (the format needs one). */
export function removePart(def: ModuleDef, i: number): Edit {
  if (!def.parts[i]) return { error: 'That effect is gone.' }
  if (def.parts.length === 1) return { error: 'A module needs at least one effect. Add another one before deleting this one.' }
  return { patch: { parts: def.parts.filter((_, j) => j !== i) } }
}

// ---- slots

/** A free slot name: "slot-2", "slot-3", … */
function freeSlotName(def: ModuleDef): string {
  for (let n = def.slots.length + 1; ; n++) if (!def.slots.some((s) => s.name === `slot-${n}`)) return `slot-${n}`
}

export function addSlot(def: ModuleDef): Edit {
  if (def.slots.length >= MAX_SLOTS) return { error: `A module has ${MAX_SLOTS} slots at most.` }
  const name = freeSlotName(def)
  const label = `Slot ${def.slots.length + 1}`
  // Optional: uses made before it keep working without it (M4).
  return { patch: { slots: [...def.slots, { name, label, many: true, optional: true }] } }
}

export function setSlot(def: ModuleDef, name: string, change: Partial<{ label: string; many: boolean; optional: boolean }>): Edit {
  const s = def.slots.find((x) => x.name === name)
  if (!s) return { error: 'That slot is gone.' }
  if (change.label !== undefined && change.label.trim() === '') return { error: 'A slot needs a name.' }
  if (def.start.kind === 'clicked' && def.start.slot === name && (change.many === true || change.optional === true)) return { error: `${def.name} starts when this slot's object is clicked, so it holds exactly one object.` }
  return { patch: { slots: def.slots.map((x) => (x.name === name ? { ...x, ...change, ...(change.label !== undefined ? { label: change.label.trim().slice(0, 60) } : {}) } : x)) } }
}

/** What removing a slot takes away, for the question before it (A4c answer 3). */
export function slotRemoval(deck: Deck, def: ModuleDef, name: string): { uses: number; parts: number; slides: number[] } {
  const uses = usesOfModule(deck, def.id).filter((u) => (u.use.slots[name]?.length ?? 0) > 0)
  const slides = [...new Set(uses.map((u) => deck.slides.findIndex((s) => s.id === u.slideId) + 1))].sort((a, b) => a - b)
  return { uses: uses.length, parts: def.parts.filter((p) => p.slot === name).length, slides }
}

/** The question's sentence: "3 uses put objects in Hides, and Hides has 2 effects. Removing it takes both out, on slides 1, 4, 9." */
export function slotRemovalWords(def: ModuleDef, name: string, r: { uses: number; parts: number; slides: number[] }): string | null {
  if (r.uses === 0) return null
  const label = def.slots.find((s) => s.name === name)?.label ?? name
  const first = `${r.uses} ${r.uses === 1 ? 'use puts' : 'uses put'} objects in ${label}`
  const where = `on ${r.slides.length === 1 ? 'slide' : 'slides'} ${r.slides.join(', ')}`
  if (r.parts === 0) return `${first}. Removing it takes those objects out of the module, ${where}.`
  return `${first}, and ${label} has ${r.parts} ${r.parts === 1 ? 'effect' : 'effects'}. Removing it takes both out, ${where}.`
}

export function removeSlot(def: ModuleDef, name: string): Edit {
  if (!def.slots.some((s) => s.name === name)) return { error: 'That slot is gone.' }
  if (def.start.kind === 'clicked' && def.start.slot === name) return { error: `${def.name} starts when this slot's object is clicked, so it cannot be removed.` }
  const parts = def.parts.filter((p) => p.slot !== name)
  if (parts.length === 0) return { error: 'Its effects are the only ones of the module, and a module needs at least one. Add an effect on another slot first.' }
  return { patch: { slots: def.slots.filter((s) => s.name !== name), parts } }
}

// ---- values a change sets (A4c PR 3, design answers 7 and 11)

/** What each value a change can set is called in the Effect panel. */
export const SET_LABELS: Record<string, string> = { 'layout.x': 'X', 'layout.y': 'Y', 'layout.w': 'Width', 'layout.h': 'Height', rotation: 'Turn', 'props.opacity': 'Opacity', 'props.fill': 'Fill', 'props.color': 'Text color', 'props.stroke.color': 'Outline' }

/** `{ $stored: true, percent? }`: the object's own opacity, times a percentage (Focus dims by it). */
export const isStored = (v: unknown): v is { $stored: true; percent?: unknown } => typeof v === 'object' && v !== null && '$stored' in v

/**
 * A value of a change part's `set`: a number, a colour or a knob. For "its own opacity" the value is its percent,
 * so the object's own opacity still counts.
 */
export function setValue(def: ModuleDef, i: number, path: string, value: unknown): Edit {
  const p = def.parts[i]
  const old = p?.set?.[path]
  if (!p || old === undefined) return { error: 'That value is gone.' }
  return setPart(def, i, { set: { ...p.set, [path]: isStored(old) ? { ...old, percent: value } : value } })
}

// ---- knobs

const isRef = (v: unknown): v is { $knob: string } => typeof v === 'object' && v !== null && '$knob' in v

/** A free knob name from a label: "duration", "duration-2", … */
function freeKnobName(def: ModuleDef, base: string): string {
  const root = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'knob'
  if (!def.knobs.some((k) => k.name === root)) return root
  for (let n = 2; ; n++) if (!def.knobs.some((k) => k.name === `${root}-${n}`)) return `${root}-${n}`
}

/**
 * "Make it a knob" (spec A4c 7): a part's length or one of its clip's params becomes `{ $knob }`, and the value it
 * had becomes the knob's default. `field` is "ms" or "param:NAME".
 */
export function makeKnob(def: ModuleDef, i: number, field: string, lib: MotionLib): Edit & { knob?: string } {
  const p = def.parts[i]
  if (!p) return { error: 'That effect is gone.' }
  if (def.knobs.length >= MAX_KNOBS) return { error: `A module has ${MAX_KNOBS} knobs at most.` }
  const clip = clipDef(p.clip, lib)
  if (field === 'ms') {
    if (isRef(p.ms)) return { error: 'It is a knob already.' }
    const name = freeKnobName(def, 'duration')
    const ms = typeof p.ms === 'number' ? p.ms : (clip?.ms ?? 500)
    const knob: ModuleKnob = { name, label: name === 'duration' ? 'Duration' : `Duration ${name.split('-').at(-1)}`, type: 'number', default: ms, min: 0, max: 10000 }
    return { knob: name, patch: { knobs: [...def.knobs, knob], parts: def.parts.map((x, j) => (j === i ? { ...x, ms: { $knob: name } } : x)) } }
  }
  if (field.startsWith('set:')) {
    const path = field.slice(4)
    const v = p.set?.[path]
    if (v === undefined) return { error: 'That value is gone.' }
    const stored = isStored(v)
    if (isRef(stored ? v.percent : v)) return { error: 'It is a knob already.' }
    const label = SET_LABELS[path] ?? path
    const name = freeKnobName(def, label)
    const knob: ModuleKnob = stored
      ? { name, label, type: 'number', default: typeof v.percent === 'number' ? v.percent : 100, min: 0, max: 100 }
      : typeof v === 'string'
        ? { name, label, type: 'color', default: v }
        : { name, label, type: 'number', default: Number(v) }
    const now = stored ? { ...v, percent: { $knob: name } } : { $knob: name }
    return { knob: name, patch: { knobs: [...def.knobs, knob], parts: def.parts.map((x, j) => (j === i ? { ...x, set: { ...(x.set ?? {}), [path]: now } } : x)) } }
  }
  const param = clip?.params.find((x) => `param:${x.name}` === field)
  if (!param) return { error: 'That value is gone.' }
  if (isRef(p.params?.[param.name])) return { error: 'It is a knob already.' }
  const name = freeKnobName(def, param.name)
  const value = p.params?.[param.name] ?? param.default
  const knob = { ...param, name, default: value } as ModuleKnob
  return { knob: name, patch: { knobs: [...def.knobs, knob], parts: def.parts.map((x, j) => (j === i ? { ...x, params: { ...(x.params ?? {}), [param.name]: { $knob: name } } } : x)) } }
}

/** A value fixed again for every slide: the knob's reference is replaced by `value` (the knob itself stays, maybe unused). */
export function fixValue(def: ModuleDef, i: number, field: string, value: number | string | boolean): Edit {
  const p = def.parts[i]
  if (!p) return { error: 'That effect is gone.' }
  if (field === 'ms') return setPart(def, i, { ms: Number(value) })
  if (field.startsWith('set:')) return setValue(def, i, field.slice(4), value)
  const name = field.replace(/^param:/, '')
  return setPart(def, i, { params: { ...(p.params ?? {}), [name]: value } })
}

/** The value of a field read from a knob instead: `{ $knob }`. */
export function useKnob(def: ModuleDef, i: number, field: string, knob: string): Edit {
  const p = def.parts[i]
  if (!p) return { error: 'That effect is gone.' }
  if (field === 'ms') return setPart(def, i, { ms: { $knob: knob } })
  if (field.startsWith('set:')) return setValue(def, i, field.slice(4), { $knob: knob })
  const name = field.replace(/^param:/, '')
  return setPart(def, i, { params: { ...(p.params ?? {}), [name]: { $knob: knob } } })
}

export function setKnob(def: ModuleDef, name: string, change: Partial<ModuleKnob>): Edit {
  if (!def.knobs.some((k) => k.name === name)) return { error: 'That knob is gone.' }
  if (change.label !== undefined && change.label.trim() === '') return { error: 'A knob needs a name.' }
  return { patch: { knobs: def.knobs.map((k) => (k.name === name ? ({ ...k, ...change } as ModuleKnob) : k)) } }
}

/** Remove a knob nothing reads any more (T6). One still read is refused, with where it is read. */
export function removeKnob(def: ModuleDef, name: string): Edit {
  const k = def.knobs.find((x) => x.name === name)
  if (!k) return { error: 'That knob is gone.' }
  if (knobUsed(def, name)) return { error: `${k.label} is still used. Fix its values in the effects first.` }
  return { patch: { knobs: def.knobs.filter((x) => x.name !== name) } }
}

/** The knobs that an edit leaves unused, by label (T6: "Direction is no longer used. It is hidden on slides."). */
export function newlyUnused(before: ModuleDef, after: ModuleDef): string[] {
  return after.knobs.filter((k) => before.knobs.some((x) => x.name === k.name) && knobUsed(before, k.name) && !knobUsed(after, k.name)).map((k) => k.label)
}

/** The slots and parts a slot name may hold: its own, or "$others"/"$focused". */
export const isSpecialSlot = (slot: string): boolean => slot === OTHERS || slot === FOCUSED

/** The items a use made, on any slide (its click or its trigger), for comparing before and after an edit. */
function itemsOf(deck: Deck, slideId: string, useId: string): string {
  const s = deck.slides.find((x) => x.id === slideId)
  if (!s) return ''
  return JSON.stringify([...s.beats.flatMap((b) => b.items), ...(s.triggers ?? []).flatMap((t) => t.items)].filter((i) => i.use === useId))
}

/**
 * T1, after every edit of a module: "Changed 2 of 3 uses: slides 1 and 9.", "Changed its only use, on slide 4.",
 * or null when it has no uses. Uses that went (M4) are named by the command's own notice.
 */
export function changedWords(before: Deck, after: Deck, moduleId: string): string | null {
  const uses = usesOfModule(before, moduleId)
  if (uses.length === 0) return null
  const changed = uses.filter((u) => itemsOf(before, u.slideId, u.use.id) !== itemsOf(after, u.slideId, u.use.id))
  const numbers = [...new Set(changed.map((u) => after.slides.findIndex((s) => s.id === u.slideId) + 1))].filter((n) => n > 0).sort((a, b) => a - b)
  const list = numbers.length <= 1 ? numbers.join('') : `${numbers.slice(0, -1).join(', ')} and ${numbers.at(-1)}`
  if (changed.length === 0) return uses.length === 1 ? 'Its use looks the same.' : `None of its ${uses.length} uses look different.`
  if (uses.length === 1) return `Changed its only use, on slide ${list}.`
  return `Changed ${changed.length} of ${uses.length} uses: ${numbers.length === 1 ? 'slide' : 'slides'} ${list}.`
}

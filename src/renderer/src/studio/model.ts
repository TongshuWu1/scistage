// The Animation Studio (spec A4c): what its preview, timeline and panels show of one module. Pure: it reads the deck
// and never changes it. The preview slide made here never enters the deck, its undo history or autosave.
import { clipDef } from '@core/clips'
import { BUILTIN_MODULES, expandUse, FOCUSED, knobOf, knobUsed, moduleDef, OTHERS, usesOf, usesOfModule, type AnyModule } from '@core/modules'
import { changedBy, itemLength, objectAt } from '@core/motion'
import { triggerEnds } from '@core/triggers'
import { LANE_NAMES, SET_LANES } from '@core/timeline'
import { Slide, type ClipUse, type Component, type Deck, type ModuleDef, type ModulePart, type ModuleUse } from '@core/schema'
import { themeRef } from '@core/theme'

/** The beat the preview plays: the module's items, and nothing else of the slide. */
export const PREVIEW_BEAT = 'studio-preview'
const PREVIEW_USE = 'u-studio-preview'
/** How many slot colours there are (--slot-1 … --slot-8 in tokens.css), one per slot in slot order. */
export const SLOT_COLOURS = 8
export const slotColour = (i: number): string => `var(--slot-${(i % SLOT_COLOURS) + 1})`

/** Where the Studio's module is previewed from: one use on one slide, or stand-ins. */
export type Source = { slideId: string; useId: string } | null

export const isBuiltIn = (def: AnyModule): boolean => !('custom' in def)
const CATEGORY: Record<AnyModule['category'], string> = { enter: 'Comes in', exit: 'Goes out', attention: 'Attention', change: 'Change', text: 'Text', interaction: 'Interaction' }
export const categoryLabel = (c: AnyModule['category']): string => CATEGORY[c]
export const CATEGORIES = Object.entries(CATEGORY).map(([value, label]) => ({ value, label }))

/** The line under a module's name in the Studio's list: "Interaction · 3 slots", "Attention · dims the rest". */
export function moduleLine(def: AnyModule): string {
  if (def.id === 'focus') return 'Attention · dims the rest'
  if (def.id === 'unfocus') return 'Attention · ends a Focus'
  const n = def.slots.length
  return `${categoryLabel(def.category)} · ${n === 1 ? '1 slot' : `${n} slots`}`
}

/** The Studio's module list: the presentation's own (with how many uses each has), then the built-in ones. */
export function modulesList(deck: Deck): { own: { def: ModuleDef; uses: number }[]; builtIn: AnyModule[] } {
  return { own: (deck.moduleDefs ?? []).map((def) => ({ def, uses: usesOfModule(deck, def.id).length })), builtIn: BUILTIN_MODULES }
}

/** The slides (1-based, in deck order, each once) that use a module. */
export function slidesUsing(deck: Deck, moduleId: string): number[] {
  return deck.slides.flatMap((s, i) => (usesOf(s).some((u) => u.module === moduleId) ? [i + 1] : []))
}

/**
 * Which use the Studio previews when it opens a module from its list (spec A4c, T7): on the slide the person came
 * from when that slide uses it, else the module's first use, else none (stand-ins).
 */
export function sourceFor(deck: Deck, moduleId: string, fromSlide: number): Source {
  const here = deck.slides[fromSlide]
  const own = here && usesOf(here).find((u) => u.module === moduleId)
  if (here && own) return { slideId: here.id, useId: own.id }
  for (const s of deck.slides) {
    const u = usesOf(s).find((x) => x.module === moduleId)
    if (u) return { slideId: s.id, useId: u.id }
  }
  return null
}

/** The use a source names, while it is still there and still uses this module. */
export function useAt(deck: Deck, source: Source, moduleId: string): { slide: Slide; index: number; use: ModuleUse } | null {
  if (!source) return null
  const index = deck.slides.findIndex((s) => s.id === source.slideId)
  const slide = deck.slides[index]
  const use = slide && usesOf(slide).find((u) => u.id === source.useId && u.module === moduleId)
  return slide && use ? { slide, index, use } : null
}

/** Each knob's value for the preview: the previewed use's, else the module's default. */
export function knobValues(def: AnyModule, use: Pick<ModuleUse, 'knobs'> | null): Record<string, number | string | boolean> {
  const knobs = use?.knobs ?? {}
  return Object.fromEntries(def.knobs.map((k) => [k.name, knobOf(def, { knobs }, k.name) ?? k.default]))
}

const matches = (part: ModulePart, values: Record<string, unknown>): boolean => !part.when || String(values[part.when.knob]) === part.when.is

export interface Preview {
  /** The slide the preview draws: the objects, and one click that plays the module's items. */
  slide: Slide
  items: ClipUse[]
  /** Slot name to the objects in it, as the frames and tags show them. */
  slots: Record<string, string[]>
  /** Objects the module touches through "$others" or "$focused": never dimmed. */
  touched: string[]
  standIns: boolean
  /** The id its items carry: `<useId>-<part>-<object>`. */
  useId: string
  /** The longest item's end, in ms, at the previewed values. */
  length: number
}

/** A dashed, labelled box per slot, laid out in a row in the middle of the slide (spec A4c, 5; answer 6). */
function standInSlide(def: AnyModule, canvas: Deck['canvas']): { slide: Slide; slots: Record<string, string[]> } {
  const others = def.parts.some((p) => p.slot === OTHERS)
  const boxes = [...def.slots.map((s) => ({ id: `standin-${s.name}`, label: s.label, slot: s.name as string | null })), ...(others ? [1, 2].map((n) => ({ id: `standin-other-${n}`, label: 'Another object', slot: null })) : [])]
  const w = 360
  const h = 220
  const gap = 40
  const total = boxes.length * w + Math.max(0, boxes.length - 1) * gap
  const x0 = Math.round((canvas.width - total) / 2)
  const y = Math.round((canvas.height - h) / 2)
  const components = boxes.map((b, i) => ({
    id: b.id,
    name: b.label,
    type: 'shape',
    layout: { x: x0 + i * (w + gap), y, w, h },
    props: { shape: 'roundRect', fill: themeRef('surface'), color: themeRef('muted'), stroke: { color: themeRef('muted'), width: 2, dash: 'dash' }, content: [{ type: 'p', runs: [{ text: b.label }] }] }
  }))
  const slide = Slide.parse({ id: 'studio-standins', components, beats: [] })
  const slots = Object.fromEntries(def.slots.map((s) => [s.name, [`standin-${s.name}`]]))
  return { slide, slots }
}

/**
 * The preview of a module: from a use (that slide's objects, that use's knob values) or with stand-ins. Only the
 * module's own items play, as one click: the slide's other clicks and triggers are left out.
 */
export function previewOf(deck: Deck, def: AnyModule, from: { slide: Slide; use: ModuleUse } | null): Preview {
  const base = from ? { slide: from.slide, slots: from.use.slots } : standInSlide(def, deck.canvas)
  const use: ModuleUse = from ? from.use : { id: PREVIEW_USE, module: def.id, slots: base.slots, knobs: {}, at: { beat: PREVIEW_BEAT } }
  // Expanded against the slide as saved: items for "$others" leave out what the person excepted, and hand items win.
  let items: ClipUse[] = []
  try {
    items = expandUse(def, use, base.slide, deck)
  } catch {
    items = []
  }
  const slide: Slide = { ...base.slide, beats: [{ id: PREVIEW_BEAT, items }], triggers: undefined, uses: undefined }
  const inSlots = new Set(Object.values(base.slots).flat())
  const special = new Set(def.parts.map((p, i) => (p.slot === OTHERS || p.slot === FOCUSED ? i : -1)).filter((i) => i >= 0))
  const touched = [...new Set(items.filter((i) => special.has(Number(i.id.slice(use.id.length + 1).split('-')[0])) && !inSlots.has(i.target)).map((i) => i.target))]
  const length = items.reduce((m, i) => Math.max(m, i.at + itemLength(i, deck)), 0)
  return { slide, items, slots: base.slots, touched, standIns: !from, useId: use.id, length }
}

export interface Lane {
  key: string
  /** The slot's name, or "$others" / "$focused". */
  slot: string
  label: string
  /** Its place in the slot list, for its colour; null for "$others" and "$focused". */
  colour: number | null
  /** The part this lane shows, or null: a slot without parts (one muted lane). */
  part: number | null
  /** The first lane of its slot: it carries the slot's dot and name. */
  first: boolean
  /** Shown unfolded although its `when` does not match the previewed values (dashed). */
  off: boolean
}

const SPECIAL_LABEL: Record<string, string> = { [OTHERS]: 'The other objects', [FOCUSED]: 'The focused objects' }

/**
 * The timeline's lanes (spec A4c, 6): one per part, grouped by slot in slot order, then "$others" and "$focused".
 * A slot without parts gets one muted lane. Parts whose `when` does not match the previewed values are folded into
 * `folded` unless `unfold` is set, when they are lanes marked off.
 */
export function lanesOf(def: AnyModule, values: Record<string, unknown>, unfold = false): { lanes: Lane[]; folded: number[] } {
  const lanes: Lane[] = []
  const folded: number[] = []
  const slots = [...def.slots.map((s, i) => ({ name: s.name, label: s.label, colour: i as number | null })), ...[OTHERS, FOCUSED].filter((x) => def.parts.some((p) => p.slot === x)).map((x) => ({ name: x, label: SPECIAL_LABEL[x]!, colour: null }))]
  for (const s of slots) {
    let first = true
    def.parts.forEach((p, i) => {
      if (p.slot !== s.name) return
      const on = matches(p, values)
      if (!on) folded.push(i)
      if (!on && !unfold) return
      lanes.push({ key: `p${i}`, slot: s.name, label: s.label, colour: s.colour, part: i, first, off: !on })
      first = false
    })
    if (first) lanes.push({ key: `s:${s.name}`, slot: s.name, label: s.label, colour: s.colour, part: null, first: true, off: false })
  }
  return { lanes, folded }
}

/** "4 more parts play when Effect is Fade or Zoom." for the folded parts, or null. */
export function foldedLine(def: AnyModule, folded: number[]): string | null {
  if (folded.length === 0) return null
  const byKnob = new Map<string, Set<string>>()
  for (const i of folded) {
    const w = def.parts[i]?.when
    if (!w) continue
    if (!byKnob.has(w.knob)) byKnob.set(w.knob, new Set())
    byKnob.get(w.knob)!.add(w.is)
  }
  const words = [...byKnob].map(([name, values]) => {
    const k = def.knobs.find((x) => x.name === name)
    const label = (v: string): string => k?.choices?.find((c) => c.value === v)?.label ?? v
    return `${k?.label ?? name} is ${[...values].map(label).join(' or ')}`
  })
  return `${folded.length} more ${folded.length === 1 ? 'part plays' : 'parts play'} when ${words.join(', or ')}.`
}

/** The note under a muted lane of a slot without parts. */
export function emptyLaneWords(def: AnyModule, slot: string): string {
  return def.start.kind === 'clicked' && def.start.slot === slot ? 'No effects. Clicking it starts the module.' : 'No effects.'
}

/** What a part plays, for its bar and its panel: the clip's name. */
export function partName(def: AnyModule, i: number, lib: Pick<Deck, 'clips' | 'eases'>): string {
  const p = def.parts[i]
  if (!p) return ''
  return clipDef(p.clip, lib)?.name ?? p.clip
}

/**
 * What a bar says (design note 5): the clip's name, or for a change what it sets: "Opacity to its own", "Opacity to"
 * with the Dim pill, "Opacity to 50%".
 */
export function barWords(def: AnyModule, i: number, lib: Pick<Deck, 'clips' | 'eases'>): { text: string; pill: string | null } {
  const p = def.parts[i]
  const entries = Object.entries(p?.set ?? {})
  if (!p || entries.length !== 1 || clipDef(p.clip, lib)?.kind !== 'change') return { text: partName(def, i, lib), pill: null }
  const [path, v] = entries[0]!
  // The value in the lanes' words ("Position X", "Opacity"), as the clip's lanes name it (PR 5, design).
  const lane = SET_LANES[path]
  const what = lane ? LANE_NAMES[lane] : path.replace(/^(props|layout)\./, '').replace(/^./, (x) => x.toUpperCase())
  const knob = (x: unknown): string | null => (typeof x === 'object' && x !== null && '$knob' in x ? (def.knobs.find((k) => k.name === (x as { $knob: string }).$knob)?.label ?? (x as { $knob: string }).$knob) : null)
  const k = knob(v)
  if (k) return { text: `${what} to`, pill: k }
  if (typeof v === 'object' && v !== null && '$stored' in v) {
    const pct = knob((v as { percent?: unknown }).percent)
    const n = (v as { percent?: unknown }).percent
    return pct ? { text: `${what} to`, pill: pct } : { text: typeof n === 'number' && n !== 100 ? `${what} to ${n}% of its own` : `${what} to its own`, pill: null }
  }
  return { text: `${what} to ${path === 'props.opacity' && typeof v === 'number' ? `${Math.round(v * 100)}%` : String(v)}`, pill: null }
}

/** The knobs a part reads (its length, its clip's params), by label, for the pills on its bar (spec A4c, W1). */
export function partKnobs(def: AnyModule, i: number): string[] {
  const p = def.parts[i]
  if (!p) return []
  const names: string[] = []
  const add = (v: unknown): void => {
    if (typeof v === 'object' && v !== null && '$knob' in v) names.push(String((v as { $knob: string }).$knob))
  }
  Object.values(p.params ?? {}).forEach(add)
  add(p.ms)
  return [...new Set(names)].map((n) => def.knobs.find((k) => k.name === n)?.label ?? n)
}

/** Where a part's bar is at the previewed values: its start and its length (ms), from the items it wrote. */
export function partSpan(def: AnyModule, i: number, preview: Preview, deck: Deck): { at: number; ms: number } {
  const p = def.parts[i]!
  const own = preview.items.filter((it) => it.id.startsWith(`${preview.useId}-${i}-`))
  if (own.length === 0) {
    const values = Object.fromEntries(def.knobs.map((k) => [k.name, k.default]))
    const ms = typeof p.ms === 'number' ? p.ms : typeof p.ms === 'object' && typeof values[p.ms.$knob] === 'number' ? (values[p.ms.$knob] as number) : itemLength({ id: 'x', target: 'x', clip: p.clip, at: 0 }, deck)
    return { at: p.at, ms }
  }
  const start = Math.min(...own.map((it) => it.at))
  const end = Math.max(...own.map((it) => it.at + itemLength(it, deck)))
  return { at: start, ms: end - start }
}

/** What the state bar says and offers, from how the module starts (spec A4c, 5). */
export function startOf(def: AnyModule): { kind: 'toggle' } | { kind: 'words'; text: string } {
  const s = def.start
  if (s.kind === 'clicked') return s.mode === 'toggle' ? { kind: 'toggle' } : { kind: 'words', text: 'Plays on a click on its object' }
  if (s.kind === 'open') return { kind: 'words', text: s.loop === false ? 'Plays when the slide opens' : 'Plays when the slide opens, loops' }
  return { kind: 'words', text: 'Plays on its click' }
}

/** The timeline's heading after "Timeline". */
export function timelineWords(def: AnyModule): string {
  const s = def.start
  const what = s.kind === 'clicked' ? (s.mode === 'toggle' ? 'Closed → Open' : 'On a click on its object') : s.kind === 'open' ? 'When the slide opens' : 'On its click'
  // The clip view (PR 4, design): one object, and the timeline shows the clip's own keys.
  return def.id === CLIP_VIEW ? `${what} · its keys` : `${what} · one lane per slot`
}

/** How the module starts, as the Module panel shows it (plain text, spec A4c C1). */
export function startWords(def: AnyModule): string {
  const s = def.start
  if (s.kind === 'clicked') {
    const slot = def.slots.find((x) => x.name === s.slot)?.label ?? s.slot
    return `On a click on its ${slot.toLowerCase() === 'clicked object' ? 'object' : slot}`
  }
  return s.kind === 'open' ? 'When the slide opens' : 'On a click'
}

/** "Click again" for a clicked module: what a second click does. */
export const CLICK_AGAIN = [
  { value: 'toggle', label: 'Plays it backwards' },
  { value: 'replay', label: 'Plays it again' }
]

/** "Repeats" for a module that starts when the slide opens. */
export function repeatsWords(loop: boolean | number): string {
  return loop === false ? 'No' : loop === true ? 'Forever' : `${loop} times`
}

/** A knob's starting value, as its row in the Knobs list shows it: "starts as Fade", "starts as 0.4 s". */
export function knobStart(def: AnyModule, name: string): string {
  const k = def.knobs.find((x) => x.name === name)
  if (!k) return ''
  if (k.type === 'choice') return `starts as ${k.choices?.find((c) => c.value === k.default)?.label ?? String(k.default)}`
  if (k.type === 'number' && typeof k.default === 'number' && isLength(def, name)) return `starts as ${seconds(k.default)}`
  return `starts as ${String(k.default)}`
}

/** A knob that some part uses as its length (ms): shown in seconds. */
export function isLength(def: AnyModule, name: string): boolean {
  return def.parts.some((p) => typeof p.ms === 'object' && p.ms !== null && p.ms.$knob === name)
}

export const seconds = (ms: number): string => `${Math.round(ms / 10) / 100} s`

/** The line under the Knobs list (spec A4c, T4): "Slide 1 uses Wipe, left, 0.45 s. Change that on the slide." */
export function knobsLine(def: AnyModule, slideNumber: number, values: Record<string, unknown>): string | null {
  const shown = def.knobs.filter((k) => knobUsed(def, k.name) && (!k.shownWhen || String(values[k.shownWhen.knob]) === k.shownWhen.is))
  if (shown.length === 0) return null
  const words = shown.map((k) => {
    const v = values[k.name]
    if (k.type === 'choice') return (k.choices?.find((c) => c.value === v)?.label ?? String(v)).replace(/^From the /, '').toLowerCase().replace(/^./, (x) => (shown[0] === k ? x.toUpperCase() : x))
    if (typeof v === 'number' && isLength(def, k.name)) return seconds(v)
    return String(v)
  })
  return `Slide ${slideNumber} uses ${words.join(', ')}. Change that on the slide.`
}

/** The module a Studio opened with nothing else asked: the one open last, else the first own module, else Reveal. */
export function moduleToOpen(deck: Deck, last: string | null): string {
  if (last && moduleDef(last, deck)) return last
  return deck.moduleDefs?.[0]?.id ?? 'reveal'
}

/** The Animation Studio while it is open (spec A4c). */
export interface StudioState {
  /** The module shown. */
  module: string
  /** Where "Back to slide N" goes: the slide, click and selection the Studio was opened from, and the timeline block if it was opened from one. */
  from: { slide: number; slideId: string; click: number; selected: string[]; block?: string }
  /** The use previewed, if any. */
  source: Source
  /** Opened with "Edit in Studio" on that use: "Make a copy" then switches that one use to the copy (T3). */
  viaUse: boolean
  /** Preview with stand-ins although a use could be shown. */
  standIns: boolean
  /** The selected part (its index in the module's parts), or null. */
  part: number | null
  /** What the dock shows: the selected effect, the module, or the selected key of the open keys (A4c PR 7). */
  rail: 'effect' | 'module' | 'key'
  /** Parts whose "plays when" does not match are shown, dashed, instead of folded into one line. */
  unfold: boolean
  /**
   * The clip view (A4c PR 3, design answer 3): one clip of the presentation's own, opened from an animation in
   * the Edit drawer (`item`) or on its own. Nothing is written to the modules; picking a module leaves it.
   */
  clip?: { id: string; item: { slideId: string; itemId: string } | null; /** Opened with "Open clip" from this module's effect (PR 5): Back returns there, with its keys open or shut and the playhead where they were (PR 6). */ back?: { part: number; keys: boolean; ms: number } } | null
}

/**
 * The animation one part plays on its first object, as the clip's lanes read it: its start, its length and its
 * knob values on the previewed slide (A4c PR 3, inside a clip).
 */
export function partItem(def: AnyModule, i: number, preview: Preview, values: Record<string, unknown>): ClipUse {
  const first = preview.items.find((it) => it.id.startsWith(`${preview.useId}-${i}-`))
  if (first) return first
  const p = def.parts[i]!
  const value = (v: unknown): unknown => (v !== null && typeof v === 'object' && '$knob' in v ? values[(v as { $knob: string }).$knob] : v)
  const ms = value(p.ms)
  const params = Object.fromEntries(Object.entries(p.params ?? {}).map(([k, v]) => [k, value(v)]).filter(([, v]) => typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean')) as ClipUse['params']
  return { id: `part-${i}`, target: '', clip: p.clip, at: p.at, ...(typeof ms === 'number' ? { ms } : {}), ...(params && Object.keys(params).length > 0 ? { params } : {}) }
}

/** Where else a clip of the presentation's own plays, besides this effect: other effects of this module, other modules, animations on slides made by hand. */
export function clipReach(deck: Deck, clipId: string, moduleId: string, part: number): { effects: number; modules: number; items: number } {
  const own = (deck.moduleDefs ?? []).find((m) => m.id === moduleId)
  const effects = own ? own.parts.filter((p, j) => j !== part && p.clip === clipId).length : 0
  const modules = (deck.moduleDefs ?? []).filter((m) => m.id !== moduleId && m.parts.some((p) => p.clip === clipId)).length
  const items = deck.slides.flatMap((s) => [...s.beats.flatMap((b) => b.items), ...(s.triggers ?? []).flatMap((t) => t.items)]).filter((it) => it.clip === clipId && it.use === undefined).length
  return { effects, modules, items }
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`
/** "2 modules and 3 slide animations", or null when the clip plays nowhere else. */
export function reachList(r: { effects: number; modules: number; items: number }): string | null {
  const parts = [r.effects > 0 ? count(r.effects, 'other effect of this module', 'other effects of this module') : null, r.modules > 0 ? count(r.modules, 'module', 'modules') : null, r.items > 0 ? count(r.items, 'slide animation', 'slide animations') : null].filter((x): x is string => x !== null)
  if (parts.length === 0) return null
  return parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
}

/** The module id the clip view previews with: never a module of the presentation (ids there start with "m-"). */
export const CLIP_VIEW = 'clip-view'
const KIND_CATEGORY = { enter: 'enter', exit: 'exit', emphasis: 'attention', change: 'change' } as const

/**
 * The clip view as a one-slot module that exists only on screen (design answer 3): one effect, the clip, on one
 * object: the animation's object on its slide when opened from one, else a stand-in "Object". It plays as that
 * animation does (its length, curve and knob values).
 */
/** An object before and after one animation of a slide: across its click, or in its trigger seen from click `step` (as Edit's drawer showed). */
export function itemEnds(slide: Slide, item: ClipUse, step: number): { from: Component | null; to: Component | null } {
  const k = slide.beats.findIndex((b) => b.items.some((i) => i.id === item.id))
  if (k < 0) return triggerEnds(slide, step, item)
  const from = objectAt(slide, item.target, k)
  return { from, to: (from && changedBy(from, item)) ?? objectAt(slide, item.target, k + 1) }
}

export function clipView(deck: Deck, v: NonNullable<StudioState['clip']>): { def: AnyModule; from: { slide: Slide; use: ModuleUse } | null; item: ClipUse | null; slideNumber: number | null } | null {
  const clip = clipDef(v.id, deck)
  if (!clip) return null
  const at = v.item ? deck.slides.findIndex((s) => s.id === v.item!.slideId) : -1
  const slide = at >= 0 ? deck.slides[at]! : null
  const item = slide ? ([...slide.beats.flatMap((b) => b.items), ...(slide.triggers ?? []).flatMap((t) => t.items)].find((i) => i.id === v.item!.itemId && i.clip === clip.id) ?? null) : null
  const part: ModulePart = { slot: 'object', clip: clip.id, at: 0, ...(item?.ms !== undefined ? { ms: item.ms } : {}), ...(item?.ease !== undefined ? { ease: item.ease } : {}), ...(item?.params ? { params: item.params } : {}), ...(item?.set ? { set: item.set } : {}) }
  const def: AnyModule = { id: CLIP_VIEW, name: clip.name, description: '', category: KIND_CATEGORY[clip.kind], slots: [{ name: 'object', label: 'Object', many: false, optional: false }], knobs: [], start: { kind: 'step' }, parts: [part] }
  const from = slide && item ? { slide, use: { id: 'u-clip-view', module: CLIP_VIEW, slots: { object: [item.target] }, knobs: {}, at: { beat: PREVIEW_BEAT } } } : null
  return { def, from, item, slideNumber: slide && item ? at + 1 : null }
}

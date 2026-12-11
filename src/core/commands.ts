import { z } from 'zod'
import { replaceText } from './textFind'
import { align, distribute, type AlignMode } from './arrange'
import { addSlide, starterObject, duplicateSlide, groupItems, groupPath, idMaker, setSlideLayout, moveItemsTo, moveSlide, prefixOf, reId, removeItems, removeSlide, reorderItems, replaceAsset, replaceItems, scopeItems, setScopeItems, ungroupItems } from './edit'
import { boundsOf, moveBy, rotationOf } from './geometry'
import { getPath, pathProblem, setPath } from './paths'
import { allIds, ClipUse, Component, CustomClip, Deck, ModuleDef, normalizeRotation, SLIDE_LAYOUTS, type ClickTrigger, type ModuleUse, type OpenTrigger, type Slide, type Trigger } from './schema'
import { bezierOf, clipDef, clipKind, type MotionLib, type TrackProp, type Value } from './clips'
import { SET_LANES } from './timeline'
import { clipNameTaken, clipProblem, customClip, newClip, usesInWords, usesOfClip, usesOfEase, withKey, withoutKey } from './clipEdit'
import { ANIMATABLE, appearsOn, clickCount, changeLanes, copyMotion, dropEmptiedClicks, dropListClicks, type MotionCopy, findObject, freeMotionId, insertBeat, objectAt, oneByOneFromClick, motionProblem, moveItem, newBeatId, pathTurn, recordEdits, removeBeat, setAppears, setLeaves, settleMotion, staggerItems, targetsOf, viewAt, withClicks } from './motion'
import { ControlsPatch, FooterPatch, mergeControls } from './controls'
import { AssetRef, Background, Theme, themeRef } from './theme'
import { htmlCommands, isHtmlCommandError } from './htmlCommands'
import { BUILTIN_MODULES, expandUse, removedUses, type RemovedUse, freeUseId, knobValueProblem, moduleDef, moduleDefProblem, placeItems, settleUses, usesOf, usesOfModule, type AnyModule } from './modules'
import { addedProblem, moduleItemRefusal, moduleSetsThis, newSetProblem, partOfModule } from './rules'
import { moduleFromItems, newModuleName } from './moduleFrom'
import { layoutLimitProblem, valueLimitProblem } from './limits'
import { placementShift } from './placement'
import { clickTrigger, dropTriggerOrphans, freeTriggerId, isClick, isOpen, openTrigger, recordTriggerEdits, triggerEnds, triggerProblem, triggersOf, viewWithTrigger, withTrigger } from './triggers'

/**
 * Deck commands: every change to a presentation, as a named, checked, pure function.
 *
 * Menus, shortcuts and the Properties panel change the deck only through these, and so will
 * anything else later (an AI assistant, a script). A command never looks at "the current selection":
 * it is told which slide and which objects, so that the same call means the same thing for everyone.
 *
 * `runCommand` checks the parameters, runs the command, and checks that the result is still a
 * valid presentation. If anything is wrong, nothing changes and the answer says why in plain words.
 */

/** A mistake in what was asked, with a message a person can act on. */
class CommandError extends Error {}
const fail = (message: string): never => {
  throw new CommandError(message)
}

interface CommandDef<P extends z.ZodType, R> {
  /** What the change is called in the undo history. */
  title: string
  params: P
  run(deck: Deck, params: z.output<P>): { deck: Deck; result: R }
}
const define = <P extends z.ZodType, R>(def: CommandDef<P, R>): CommandDef<P, R> => def

// ---- shared pieces ------------------------------------------------------------

const id = z.string().min(1)
const slideId = id.describe('The id of a slide.')
const groupId = id.optional().describe('Work inside this group on the slide instead of on the slide itself; it may be a group inside another group. Positions are then relative to that group.')
const ids = z.array(id).min(1).describe('The ids of the objects to change.')
const LAYOUT_HELP = 'title = Title slide (title, subtitle); content = Title and content (title, body); two = Two columns (title, body, body2); section = Section header (title, subtitle); titleOnly = Title only; blank = no boxes.'

function slideOf(deck: Deck, slideId: string): Slide {
  return deck.slides.find((s) => s.id === slideId) ?? fail(`There is no slide with the id "${slideId}".`)
}

/** The list a command works in: the slide's objects, or a group's children. */
function scopeOf(deck: Deck, slideId: string, groupId: string | undefined): { slide: Slide; items: Component[]; origin: { x: number; y: number } } {
  const slide = slideOf(deck, slideId)
  if (groupId === undefined) return { slide, items: slide.components, origin: { x: 0, y: 0 } }
  // The group may sit inside other groups: positions are relative to the innermost one.
  const path = groupPath(slide, groupId)
  if (path.length === 0) return fail(`There is no group with the id "${groupId}" on slide "${slideId}".`)
  const origin = path.reduce((o, g) => ({ x: o.x + g.layout.x, y: o.y + g.layout.y }), { x: 0, y: 0 })
  return { slide, items: path[path.length - 1]!.children, origin }
}

/** The objects with these ids, in the order they are stacked. Every id must be there. */
function pick(items: Component[], wanted: string[]): Component[] {
  const missing = wanted.filter((w) => !items.some((c) => c.id === w))
  if (missing.length > 0) fail(`No object with the id ${missing.map((m) => `"${m}"`).join(', ')} here.`)
  return items.filter((c) => wanted.includes(c.id))
}

/** Change one slide. */
const onSlide = (deck: Deck, slideId: string, change: (s: Slide) => Slide): Deck => ({ ...deck, slides: deck.slides.map((s) => (s.id === slideId ? change(s) : s)) })

/** The click with this number on a slide (1 = the first), or a plain-words error. */
function clickOf(slide: Slide, click: number): number {
  if (click > slide.beats.length) fail(slide.beats.length === 0 ? `Slide "${slide.id}" has no clicks yet. Use click: "new" to add the first one.` : `Slide "${slide.id}" has ${slide.beats.length} click${slide.beats.length === 1 ? '' : 's'}, so there is no click ${click}. Use click: "new" to add one at the end.`)
  return click
}

const click = z.number().int().min(1).describe('The number of a click on the slide: 1 is the first click.')
/**
 * "Turn along path" on a change: after the click the object stays turned by as much as the path turns
 * (spec A2: no jump back at the end). The turn is kept in the item's `set`, like every other change of the
 * click, and follows the path when its handles move. Switching the turn off takes it out again, unless
 * the rotation was set to something else meanwhile.
 */
function turnHeld(slide: Slide, old: ClipUse, item: ClipUse, click: number): ClipUse {
  if (clipKind(item.clip) !== 'change') return item
  const before = objectAt(slide, item.target, click - 1)
  if (!before || before.type === 'line') return item
  const held = (path: NonNullable<ClipUse['path']>): number => normalizeRotation(rotationOf(before) + pathTurn(path))
  if (item.path?.turn) return { ...item, set: { ...item.set, rotation: held(item.path) } }
  if (old.path?.turn && item.set && item.set['rotation'] === held(old.path)) {
    const { rotation: _gone, ...rest } = item.set
    return { ...item, set: rest }
  }
  return item
}

const MOTION_HELP =
  'A slide plays in clicks. Each click has a list of animations ("items"); an item plays one clip on one object. ' +
  'Clips: appear, fade-in, fly-in, zoom-in, wipe-in, draw (the object is hidden until that click); disappear, fade-out, fly-out, zoom-out (it is gone from that click on); ' +
  'change (from that click on the object has the values in "set", such as { "layout.x": 900, "props.fill": "theme:accent3" }, and moves or recolours to them; "set" takes only ' +
  ANIMATABLE.map((p) => `"${p}"`).join(', ') +
  ' ("props.points" on a line only), and on an object of an imported HTML slide not its colour or opacity; set anything else with objects.update); ' +
  'pulse, flash-color, spin, shake (it draws attention and ends as it began). ' +
  'Example, "on click 2 the robot flies in from the left": motion.add { slideId, click: 2, item: { target: "robot", clip: "fly-in", params: { direction: "left" } } }. ' +
  'An object appears at most once and leaves at most once, and only top-level objects of a slide (a group counts as one) can be animated. ' +
  'ease is smooth, slowDown, speedUp, linear, overshoot, bounce, hold, the id of a saved curve, or "cubic-bezier(a,b,c,d)". ' +
  'path bends a move (change, fly-in, fly-out): { c1: [u, v], c2: [u, v], turn? }, the two handles of a curve in a frame where the straight way runs from (0,0) to (1,0) and v points to the left of the direction of travel; { c1: [0.3, 0.4], c2: [0.7, 0.4] } is an arc to the left. With turn: true the object turns as the path does, and on a change it stays turned afterwards (motion.update keeps set.rotation in step with the path).'

const CLIPS_HELP =
  'A clip of the presentation\'s own, used like a built-in one: motion.add { …, item: { target, clip: "<clipId>" } }. Every animation that uses it changes when the clip changes. ' +
  'A clip has kind, ms, ease, params (knobs) and tracks: [{ prop, keys: [{ t, v, ease? }] }], t from 0 to 1. prop is opacity, x, y, w, h, scale, rotate, clip, fill, color or stroke. ' +
  'Write positions, sizes and turns relative, so the clip works on any object: { "$from": true, "add": -40 } (40 less than before the click), { "$to": true, "add": 200 }, { "$mix": 1.1 } (a little past the end of a change), { "$from": true, "scale": 1.2 }. ' +
  'The ends are fixed: an enter clip ends at "$to", an exit clip starts at "$from", a change goes from "$from" to "$to", an emphasis starts and ends at "$from". ' +
  'In a change clip the lanes shape what they name; anything the change sets but no lane names moves plainly with the curve. ' +
  'Example, a hop: clips.create { kind: "emphasis", name: "Hop" }, then clips.setKey { clipId, prop: "y", t: 0.5, value: { "$from": true, "add": -60 } }. ' +
  'A knob lets each use set a value: clips.update { clipId, patch: { params: [{ name: "height", label: "Height", type: "number", default: 60 }] } }, then the key value { "$from": true, "add": { "$param": "height" }, "times": -1 }, and motion.add or motion.update with params { "height": 90 } on a use. A colour key can be { "$param": "<a color knob>" }.'

/** Why a command for the presentation's own clips cannot work on this id. */
const builtIn = (deck: Deck, clipId: string): string =>
  clipDef(clipId, deck) ? `"${clipId}" is a built-in clip and cannot be changed. Make a copy first: clips.create { from: "${clipId}" }, or clips.separate for one animation.` : `This presentation has no clip with the id "${clipId}".`

/** Check a clip against the format. */
function fits(raw: unknown): CustomClip {
  const r = CustomClip.safeParse(raw)
  if (r.success) return r.data
  const issue = r.error.issues[0]
  return fail(`The clip would not fit the format: ${issue ? `${issue.path.join('.') || '(clip)'}: ${issue.message}` : 'unknown problem'}`)
}
/** Run a clip edit; what it refuses becomes the command's answer. */
function guarded<T>(edit: () => T): T {
  try {
    return edit()
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e))
  }
}


const TRIGGER_ITEM_HELP = 'Items are clips as in motion.add (target, clip, at, ms, ease, params, set); "at" counts from the moment the trigger plays.'

/** A trigger of the slide by its id, or a plain-words error. */
function triggerOf(slide: Slide, triggerId: string): Trigger {
  return triggersOf(slide).find((t) => t.id === triggerId) ?? fail(`Slide "${slide.id}" has no trigger with the id "${triggerId}". get_slide lists them under triggers.`)
}

/** New items with ids the slide does not use yet. */
/** An animation as a command gives it: no id (one is made) and no `use`, which only a module's expansion writes (spec A4 M10). */
const HandItem = ClipUse.omit({ id: true, use: true })
const USE_BY_HAND = "An animation's use is set by the module that made it and cannot be changed by hand."

function namedItems(slide: Slide, items: Omit<ClipUse, 'id'>[], taken: string[], lib: MotionLib): ClipUse[] {
  const out: ClipUse[] = []
  for (const item of items) {
    const def = clipDef(item.clip, lib) ?? fail(`There is no clip called "${item.clip}".`)
    if (!targetsOf(slide).has(item.target)) fail(`"${item.target}" is not an object of this slide. Objects inside a group are animated as one, through their group.`)
    out.push({ ...item, at: item.at ?? 0, id: freeTriggerId(slide, `${item.target}-${def.id}`, [...taken, ...out.map((o) => o.id)]) } as ClipUse)
  }
  return out
}

const MODULES_HELP =
  'An animation module is a few animations that belong together, with slots for objects and knobs (get_blocks lists them with an example each). ' +
  'A use may leave objects out of "$others" with except: [ids] (modules.apply, modules.setSlots). modules.move moves a use that plays on a click to another click. Its animations are ordinary items of a click or trigger, each with "use" set to the use\'s id; they change only through modules.setKnobs, modules.setSlots, modules.move, modules.remove or modules.unlink. ' +
  'reveal: clicking "clicked" in the show brings in "shows" (and takes away "hides"), clicking again takes them back. focus: on a click everything else dims (knob dim, in %) until another focus or an unfocus. unfocus: on a click, ends the focus before it.'
const MODULE_DEF_HELP =
  'A module of the presentation\'s own. slots: [{ name, label, many, optional }]; knobs: like a clip\'s ({ name, label, type: number | choice | color, default, min, max, choices, shownWhen: { knob, is } to apply only for one choice of another knob }); ' +
  'start: { kind: "step" } (on a click), { kind: "clicked", slot, mode: "toggle" | "replay" } or { kind: "open", loop }; ' +
  'parts: [{ slot, clip, at, ms, ease, params, set, when: { knob, is }, stagger }], where slot may also be "$others" (every other object on the slide) and a value may be { "$knob": "<name>" }. ' +
  'Built-in modules cannot be changed: copy one with modules.copyDef.'

/** A use of the slide by its id, or a plain-words error. */
function useOf(slide: Slide, useId: string): ModuleUse {
  return (slide.uses ?? []).find((u) => u.id === useId) ?? fail(`Slide "${slide.id}" has no animation module with the id "${useId}". get_slide lists them under uses.`)
}
/** The slide with this use in place of its old record (settleUses then writes its items again). */
const withUse = (slide: Slide, use: ModuleUse): Slide => ({ ...slide, uses: (slide.uses ?? []).map((u) => (u.id === use.id ? use : u)) })
/** The slide without this use, its items kept as plain ones (M7). */
function unlinked(slide: Slide, useId: string): Slide {
  const strip = (list: ClipUse[]): ClipUse[] =>
    list.map((i) => {
      if (i.use !== useId) return i
      const { use: _u, ...plain } = i
      return plain
    })
  return {
    ...slide,
    uses: (slide.uses ?? []).filter((u) => u.id !== useId),
    beats: slide.beats.map((b) => ({ ...b, items: strip(b.items) })),
    ...(slide.triggers ? { triggers: slide.triggers.map((t) => ({ ...t, items: strip(t.items) })) } : {})
  }
}
const sameIds = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i])
/**
 * Starts that put the items in the same place (A4c answer 2): the same kind, and for a clicked one the same slot.
 * Toggle or replay, and how an open one repeats, may change while the module is used: its triggers follow.
 */
const sameStart = (a: ModuleDef['start'], b: ModuleDef['start']): boolean => a.kind === b.kind && (a.kind !== 'clicked' || (b.kind === 'clicked' && a.slot === b.slot))
/** Every trigger that holds a use of `moduleId` gets the start's toggle/replay or repeats. */
function withStartOnTriggers(deck: Deck, moduleId: string, start: ModuleDef['start']): Deck {
  if (start.kind === 'step') return deck
  const slides = deck.slides.map((s) => {
    const ids = new Set(usesOf(s).filter((u) => u.module === moduleId && 'trigger' in u.at).map((u) => (u.at as { trigger: string }).trigger))
    if (ids.size === 0 || !s.triggers) return s
    const triggers = s.triggers.map((t) => {
      if (!ids.has(t.id)) return t
      if (start.kind === 'clicked' && 'mode' in t && t.mode !== start.mode) return { ...t, mode: start.mode }
      if (start.kind === 'open' && 'loop' in t && t.loop !== start.loop) return { ...t, loop: start.loop }
      return t
    })
    return triggers.every((t, i) => t === s.triggers![i]) ? s : { ...s, triggers }
  })
  return slides.every((s, i) => s === deck.slides[i]) ? deck : { ...deck, slides }
}
const timesWords = (n: number): string => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`)
const loopWords = (l: boolean | number): string => (l === true ? 'forever' : l === false ? 'not at all' : `${l} times`)
function slideWords(deck: Deck, uses: { slideId: string }[]): string {
  const numbers = [...new Set(uses.map((u) => deck.slides.findIndex((s) => s.id === u.slideId) + 1))].sort((a, b) => a - b)
  return `slide${numbers.length === 1 ? '' : 's'} ${numbers.join(', ')}`
}
/** Why a module cannot be changed here: built-in (M9), or not there. */
const readOnly = (deck: Deck, moduleId: string): string => {
  const m = moduleDef(moduleId, deck)
  return m ? `${m.name} is built in and cannot be changed. Make your own copy first: modules.copyDef { module: "${m.id}" }.` : `This presentation has no module with the id "${moduleId}".`
}
/** A module name no other module has: "Reveal 2", "Reveal 3"… */
function copyName(deck: Deck, name: string): string {
  const taken = (n: string): boolean => moduleNameTaken(deck, n, null)
  let i = 2
  while (taken(`${name} ${i}`)) i++
  return `${name} ${i}`.slice(0, 80)
}
const moduleNameTaken = (deck: Deck, name: string, except: string | null): boolean =>
  [...BUILTIN_MODULES, ...(deck.moduleDefs ?? [])].some((m) => m.id !== except && m.name.trim().toLowerCase() === name.trim().toLowerCase())
/** m-<name>, with a number when taken. */
function freeModuleId(deck: Deck, name: string): string {
  const base = `m-${name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 34) || 'module'}`
  const taken = (x: string): boolean => (deck.moduleDefs ?? []).some((m) => m.id === x)
  if (!taken(base)) return base
  let n = 2
  while (taken(`${base}-${n}`)) n++
  return `${base}-${n}`
}
/** The refusal when a module makes the entrance (or exit) of one of these objects, in a click or a trigger; else null. */
function moduleMade(slide: Slide, ids: string[], kind: 'enter' | 'exit', deck: Deck): string | null {
  const items = [...slide.beats.flatMap((b) => b.items), ...triggersOf(slide).flatMap((t) => t.items)]
  const item = items.find((i) => i.use && ids.includes(i.target) && clipDef(i.clip, deck)?.kind === kind)
  return item ? partOfModule(slide, item, deck) : null
}

/**
 * The presentation's own modules that play a clip, in words, or null. A module may play a clip before any slide
 * uses the module, so the clip's uses on slides do not show it: deleting the clip, or changing its kind (and with
 * it its id), would leave the module pointing at nothing.
 */
function playedByModules(deck: Deck, clip: { id: string; name: string }): string | null {
  const names = (deck.moduleDefs ?? []).filter((m) => m.parts.some((part) => part.clip === clip.id)).map((m) => `"${m.name}"`)
  return names.length === 0 ? null : `"${clip.name}" is played by the module${names.length === 1 ? '' : 's'} ${names.join(', ')}.`
}
/**
 * A module that does not fit the format, in the words the Studio shows (A4c PR 3, item 4): what a person can
 * meet by typing (an empty or too long name, label or description, too many slots, knobs or effects). null for
 * anything else, which then keeps the format's own message (only Claude can meet those).
 */
function plainDefIssue(issue: { code: string; path: PropertyKey[]; maximum?: unknown; minimum?: unknown }): string | null {
  const [top, , field] = issue.path
  const empty = issue.code === 'too_small' && Number(issue.minimum) === 1
  const max = issue.code === 'too_big' ? Number(issue.maximum) : null
  const thing = top === 'name' && issue.path.length === 1 ? 'A module' : top === 'slots' && field === 'label' ? 'A slot' : top === 'knobs' && field === 'label' ? 'A knob' : null
  if (thing && empty) return `${thing} needs a name.`
  if (thing && max !== null) return `${thing === 'A module' ? 'A module name' : thing === 'A slot' ? 'A slot name' : 'A knob name'} can have ${max} characters.`
  if (top === 'description' && max !== null) return `A description can have ${max} characters.`
  if (issue.path.length === 1 && max !== null) {
    if (top === 'slots') return `A module can have ${max} slots.`
    if (top === 'knobs') return `A module can have ${max} knobs.`
    if (top === 'parts') return `A module can have ${max} effects.`
  }
  if (issue.path.length === 1 && top === 'parts' && issue.code === 'too_small') return 'A module needs at least one effect.'
  return null
}
/** The lane that shapes each value a change can set (motion.ts ANIMATABLE, all but a line's points). */
/** A module of the deck's own, checked against the format and spec A4 2.1. */
function checkedDef(deck: Deck, raw: unknown, except: string | null): ModuleDef {
  if (typeof (raw as { name?: unknown }).name === 'string' && (raw as { name: string }).name.trim() === '') fail('A module needs a name.')
  const r = ModuleDef.safeParse(raw)
  if (!r.success) {
    const issue = r.error.issues[0]
    return fail((issue && plainDefIssue(issue)) ?? `The module would not fit the format: ${issue ? `${issue.path.join('.') || '(module)'}: ${issue.message}` : 'unknown problem'}`)
  }
  if ((deck.moduleDefs ?? []).some((m) => m.id === r.data.id && m.id !== except)) fail(`Another module already has the id "${r.data.id}".`)
  if (moduleNameTaken(deck, r.data.name, except)) fail(`Another module is already called "${r.data.name}".`)
  const why = moduleDefProblem(r.data, deck)
  return why ? fail(why) : r.data
}
/** Slot objects checked against the module and the slide. `whole`: every required slot must be filled. */
function checkedSlots(slide: Slide, def: AnyModule, given: Record<string, string[]>, whole: boolean): Record<string, string[]> {
  const targets = targetsOf(slide)
  const seen = new Set<string>()
  for (const [name, list] of Object.entries(given)) {
    const slot = def.slots.find((s) => s.name === name) ?? fail(`${def.name} has no slot "${name}". Its slots: ${def.slots.map((s) => s.name).join(', ') || 'none'}.`)
    if (!slot.many && list.length > 1) fail(`"${slot.label}" holds one object.`)
    if (!slot.optional && list.length === 0) fail(`"${slot.label}" needs an object.`)
    for (const o of list) {
      if (!targets.has(o)) fail(`"${o}" is not an object of this slide. Objects inside a group are animated as one, through their group.`)
      if (seen.has(o)) fail(`"${o}" is in two slots. An object fills one slot.`)
      seen.add(o)
    }
  }
  if (whole) for (const s of def.slots) if (!s.optional && (given[s.name]?.length ?? 0) === 0) fail(`"${s.label}" needs an object: slots: { "${s.name}": ["<object id>"] }.`)
  return Object.fromEntries(Object.entries(given).filter(([, list]) => list.length > 0))
}
/** The objects a use leaves out of "$others" (format 12): top-level objects of the slide, in no slot of the use. */
function checkedExcept(slide: Slide, slots: Record<string, string[]>, given: string[]): string[] {
  const targets = targetsOf(slide)
  const inSlots = new Set(Object.values(slots).flat())
  for (const o of given) {
    if (!targets.has(o)) fail(`"${o}" is not an object of this slide. Objects inside a group are left out as one, through their group.`)
    if (inSlots.has(o)) fail(`"${o}" is in a slot of this use, so "$others" does not hold it anyway.`)
  }
  return [...new Set(given)]
}
/** A use with its except list, written only when it holds something. */
function withExcept(use: ModuleUse, except: string[] | undefined): ModuleUse {
  if (except === undefined) return use
  const { except: _old, ...rest } = use
  return except.length > 0 ? { ...rest, except } : rest
}
/** Knob values checked against the module. */
function checkedKnobs(def: AnyModule, given: Record<string, unknown>): ModuleUse['knobs'] {
  for (const [name, v] of Object.entries(given)) {
    const k = def.knobs.find((x) => x.name === name) ?? fail(`${def.name} has no knob "${name}". Its knobs: ${def.knobs.map((x) => x.name).join(', ') || 'none'}.`)
    const why = knobValueProblem(k, v)
    if (why) fail(why)
  }
  return given as ModuleUse['knobs']
}

const inScope = (deck: Deck, p: { slideId: string; groupId?: string | undefined }, items: Component[]): Deck => setScopeItems(deck, p.slideId, p.groupId ?? null, items)

/** Check one object against the format. The message names the object and the first thing wrong with it. */
function checked(raw: unknown, what: string): Component {
  const r = Component.safeParse(raw)
  if (r.success) return r.data
  const issue = r.error.issues[0]
  return fail(`${what} does not fit the format: ${issue ? `${issue.path.join('.') || '(object)'}: ${issue.message}` : 'unknown problem'}`)
}

const TYPES = ['text', 'latex', 'image', 'video', 'shape', 'line', 'group', 'html', 'vector', 'table', 'canvas'] as const
/** An object as it is written in the file. Its id may be left out: new objects always get new ids. */
const newObject = z.looseObject({ type: z.enum(TYPES) }).describe('An object as in the presentation file: type, layout, props. Ids are assigned by SciStage. Whatever is left out of layout and props gets what Insert gives a new object (text, equations and shapes even get a box); only the content itself is needed, such as a picture\'s src or a line\'s points.')
const wholeObject = z.looseObject({ id, type: z.enum(TYPES) }).describe('A whole object as in the presentation file, with the id of the object it replaces.')

/** Give an object from outside (and everything in its groups) placeholder ids, so that it can be checked before real ids are made. */
function withPlaceholderIds(raw: unknown, n: { next: number }): unknown {
  if (typeof raw !== 'object' || raw === null) return raw
  const o = raw as Record<string, unknown>
  const children = Array.isArray(o.children) ? { children: o.children.map((k) => withPlaceholderIds(k, n)) } : {}
  return { ...o, id: `new-${n.next++}`, ...children }
}

/**
 * What Insert gives a new object of each kind, for whatever an object from outside leaves out (spec M2, 2.1).
 * The content itself (a picture's file, an equation, a line's points…) is never made up: leaving it out is still an error.
 */
const CONTENT_KEYS = new Set(['latex', 'src', 'points', 'code', 'svg', 'rows'])
function insertDefaults(type: unknown): { layout?: { x: number; y: number; w: number; h: number }; props: Record<string, unknown> } | null {
  if (type === 'text' || type === 'latex') {
    const s = starterObject(type)
    return { layout: s.layout, props: s.props as Record<string, unknown> }
  }
  if (type === 'shape') return { layout: { x: 760, y: 440, w: 400, h: 200 }, props: { shape: 'roundRect', fill: themeRef('accent1'), color: themeRef('onAccent'), stroke: { color: themeRef('text'), width: 0 } } }
  if (type === 'line') return { props: { endCap: 'none', stroke: { color: themeRef('text') } } }
  return null
}

/** Fill in what a new object from outside leaves out, the way Insert makes it: missing props, missing fields in props, a missing box. */
function withDefaults(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return raw
  const o = raw as Record<string, unknown>
  const children = Array.isArray(o.children) ? { children: o.children.map(withDefaults) } : {}
  if (o.type === 'group') return { ...o, ...children }
  const given = typeof o.props === 'object' && o.props !== null && !Array.isArray(o.props) ? (o.props as Record<string, unknown>) : o.props === undefined ? {} : o.props
  const d = insertDefaults(o.type)
  if (!d || typeof given !== 'object' || given === null) return { ...o, props: given }
  const base = Object.fromEntries(Object.entries(d.props).filter(([k]) => !CONTENT_KEYS.has(k)))
  return { ...o, ...(o.layout === undefined && d.layout ? { layout: d.layout } : {}), props: { ...base, ...(given as Record<string, unknown>) } }
}

// ---- the commands ---------------------------------------------------------------

export const commands = {
  'slides.add': define({
    title: 'Add slide',
    params: z.object({
      afterSlideId: id.optional().describe('The new slide goes after this one. Left out: at the end.'),
      layout: z.enum(SLIDE_LAYOUTS).default('content').describe(LAYOUT_HELP)
    }),
    run(deck, p) {
      const after = p.afterSlideId === undefined ? deck.slides.length - 1 : deck.slides.findIndex((s) => s.id === p.afterSlideId)
      if (after < 0) fail(`There is no slide with the id "${p.afterSlideId}".`)
      const r = addSlide(deck, after, p.layout)
      const slide = r.deck.slides[r.index]!
      // The layout's empty boxes by their part, so the same batch can fill them: "$1.placeholders.title".
      const placeholders = Object.fromEntries(slide.components.flatMap((c) => (c.type === 'text' && c.role ? [[c.role, c.id]] : [])))
      return { deck: r.deck, result: { slideId: slide.id, index: r.index, placeholders } }
    }
  }),

  'slides.setLayout': define({
    title: 'Change layout',
    params: z.object({
      slideId,
      layout: z.enum(SLIDE_LAYOUTS).describe(
        LAYOUT_HELP +
          ' ' +
          'Changes where the slide\'s title and text boxes go. Text boxes that came from a layout have a "role" (title, subtitle, body, body2): they move to their place in the new layout and keep their text and look, if they still sit where a layout put them; a box moved or resized by hand keeps its place and size. Missing ones are added empty. Boxes whose role the new layout lacks are removed only when empty. Objects without a role are never touched, and no text is ever deleted.'
      )
    }),
    run(deck, p) {
      const index = deck.slides.indexOf(slideOf(deck, p.slideId))
      return { deck: setSlideLayout(deck, index, p.layout), result: { index } }
    }
  }),

  'slides.delete': define({
    title: 'Delete slide',
    params: z.object({ slideId }),
    run(deck, p) {
      const index = deck.slides.indexOf(slideOf(deck, p.slideId))
      if (deck.slides.length <= 1) fail('A presentation needs at least one slide, so the last one cannot be deleted.')
      return { deck: removeSlide(deck, index), result: { index: Math.max(0, index - 1) } }
    }
  }),

  'slides.move': define({
    title: 'Move slide',
    params: z.object({ slideId, toIndex: z.number().int().min(0).describe('The new position, counted from 0.') }),
    run(deck, p) {
      const from = deck.slides.indexOf(slideOf(deck, p.slideId))
      if (p.toIndex >= deck.slides.length) fail(`There are only ${deck.slides.length} slides, so position ${p.toIndex} does not exist.`)
      const r = moveSlide(deck, from, p.toIndex)
      return { deck: r.deck, result: { index: r.index } }
    }
  }),

  'slides.duplicate': define({
    title: 'Duplicate slide',
    params: z.object({ slideId }),
    run(deck, p) {
      const r = duplicateSlide(deck, deck.slides.indexOf(slideOf(deck, p.slideId)))
      return { deck: r.deck, result: { slideId: r.deck.slides[r.index]!.id, index: r.index } }
    }
  }),

  'slides.set': define({
    title: 'Change slide',
    params: z.object({
      slideId,
      background: Background.optional(),
      notes: z.string().optional(),
      section: z.string().max(80).nullable().optional().describe('Start a section with this name at this slide. null or an empty name: the slide starts no section.'),
      showFooter: z.boolean().optional().describe("Draw the deck's footer on this slide."),
      backgroundOnAllSlides: z.boolean().default(false).describe('Give every slide this background (the one given, or else the one this slide has). Notes are never copied.')
    }),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      let next: Slide = { ...slide, ...(p.background !== undefined ? { background: p.background } : {}), ...(p.notes !== undefined ? { notes: p.notes } : {}), ...(p.showFooter !== undefined ? { showFooter: p.showFooter } : {}) }
      if (p.section !== undefined) {
        const { section: _old, ...rest } = next
        const name = p.section?.trim() ?? ''
        next = name === '' ? rest : { ...rest, section: name }
      }
      if (p.backgroundOnAllSlides) {
        const background = p.background ?? slide.background
        return { deck: { ...deck, slides: deck.slides.map((s) => (s === slide ? { ...next, background } : { ...s, background })) }, result: null }
      }
      return { deck: { ...deck, slides: deck.slides.map((s) => (s === slide ? next : s)) }, result: null }
    }
  }),

  'objects.add': define({
    title: 'Add objects',
    params: z.object({
      slideId,
      groupId,
      objects: z.array(newObject).min(1),
      avoidOverlap: z.boolean().default(true).describe('Shift the new objects together, 40 px right and down at a time (at most 10 steps, staying on the slide), until none has its top-left corner on another object\'s corner or its centre within 20 px of another object\'s centre.'),
      click: z.number().int().min(0).optional().describe('The new objects appear on this click (1 = the first click). Left out or 0: they are there when the slide opens. Not for objects inside a group.'),
      motion: z
        .object({
          sameSlide: z.boolean(),
          items: z.array(z.object({ beatId: id, index: z.number().int().min(0), item: ClipUse })).max(1000)
        })
        .optional()
        .describe(
          'Paste and duplicate inside SciStage: the click animations of the copied objects (each with the id and place of its click; item.target = the id the object had in "objects"). On the same slide they join their clicks; otherwise each click becomes a new one after the last. An animation the slide\'s rules refuse is left out (result.droppedMotion). With "click", only the copies that bring no click animations appear on it. Not with "groupId".'
        )
    }),
    run(deck, p) {
      const { items } = scopeOf(deck, p.slideId, p.groupId)
      if (p.motion && p.groupId !== undefined) fail('"motion" cannot be used together with "groupId": objects inside a group are animated through it.')
      const n = { next: 1 }
      let fresh = p.objects.map((o, i) => checked(withPlaceholderIds(withDefaults(o), n), `Object ${i + 1}`))
      let d = 0
      if (p.avoidOverlap) {
        d = placementShift(items, fresh, deck.canvas)
        if (d) fresh = fresh.map((c) => moveBy(c, d, d))
      }
      const make = idMaker(deck)
      fresh = fresh.map((c) => reId(c, make))
      const added = inScope(deck, p, [...items, ...fresh])
      if (p.motion && p.motion.items.length > 0) {
        const ids = new Map(p.objects.flatMap((o, i) => (typeof o['id'] === 'string' ? [[o['id'], fresh[i]!.id] as const] : [])))
        const base = slideOf(added, p.slideId)
        // Never refuse the paste: each animation the rules would refuse (M1, M2, S3) is left out instead.
        const kept: MotionCopy[] = []
        for (const copy of p.motion.items) {
          const trial = onSlide(added, p.slideId, () => copyMotion(base, [...kept, copy], ids, p.motion!.sameSlide, d, d))
          if (addedProblem(added, settled(added, trial)) === null) kept.push(copy)
        }
        const droppedMotion = p.motion.items.filter((c) => ids.has(c.item.target)).length - kept.length
        let slide = copyMotion(base, kept, ids, p.motion.sameSlide, d, d)
        // With "click": the copies that brought no click animations appear on it, as any new object does.
        const animated = new Set(slide.beats.flatMap((b) => b.items.map((i) => i.target)))
        const plain = fresh.map((c) => c.id).filter((id) => !animated.has(id))
        if (p.click && plain.length > 0) slide = setAppears(slide, plain, p.click)
        return { deck: onSlide(added, p.slideId, () => slide), result: { ids: fresh.map((c) => c.id), droppedMotion } }
      }
      if (!p.click) return { deck: added, result: { ids: fresh.map((c) => c.id), droppedMotion: 0 } }
      if (p.groupId !== undefined) fail('Objects inside a group appear with their group, so "click" cannot be used together with "groupId".')
      return { deck: onSlide(added, p.slideId, (sl) => setAppears(sl, fresh.map((c) => c.id), p.click!)), result: { ids: fresh.map((c) => c.id), droppedMotion: 0 } }
    }
  }),

  'objects.update': define({
    title: 'Change objects',
    params: z.object({
      slideId,
      groupId,
      ids,
      patch: z
        .array(z.object({ path: z
            .string()
            .describe(
              'Such as "layout.x", "props.fill" or "props.stroke.width"; "layout" with { x, y, w, h } (all or some) sets the box in one entry. Beside layout and props an object has: "rotation" (degrees, clockwise, around the centre of its box; the box itself stays upright; lines have none and are turned by moving an end), "locked" (the person locked this object to protect it: ask before moving, resizing or deleting it) and "hidden" (not drawn while editing only; it still shows in the slide show and in every export). "props.shadow" is null or { color, opacity 0-1, blur 0-200, x, y -200 to 200 } in slide pixels, on text, shapes, pictures, video and lines; set one part with "props.shadow.blur" and so on once there is a shadow. "props.padding.t|r|b|l" is the room between the box and its text, on text boxes and shapes.'
            ), value: z.unknown() }))
        .min(1)
        .describe('Properties to set, on every object listed.')
    }),
    run(deck, p) {
      const { items } = scopeOf(deck, p.slideId, p.groupId)
      // "layout" as a whole, { x, y, w, h } or some of them: the same as one entry for each.
      const patch = p.patch.flatMap((e) => (e.path === 'layout' && typeof e.value === 'object' && e.value !== null && !Array.isArray(e.value) ? Object.entries(e.value).map(([k, value]) => ({ path: `layout.${k}`, value })) : [e]))
      for (const { path } of patch) {
        const problem = pathProblem(path)
        if (problem) fail(problem)
      }
      const changed = pick(items, p.ids).map((c) => {
        let next = c
        for (const { path, value } of patch) next = setPath(next, path, value) ?? fail(`"${c.id}" (${c.type}) has no property "${path}", or ${JSON.stringify(value)} is not a value it can have.`)
        const ok = checked(next, `"${c.id}" with these changes`)
        // The format drops what it does not know, so a property that did not arrive was not a real one.
        for (const { path, value } of patch) {
          if (value !== undefined && getPath(ok, path) === undefined) fail(`"${c.id}" (${c.type}) has no property "${path}".`)
        }
        return ok
      })
      return { deck: inScope(deck, p, replaceItems(items, changed)), result: null }
    }
  }),

  'objects.replace': define({
    title: 'Change objects',
    params: z.object({ slideId, groupId, objects: z.array(wholeObject).min(1) }),
    run(deck, p) {
      const { items } = scopeOf(deck, p.slideId, p.groupId)
      const changed = p.objects.map((o) => checked(o, `"${o.id}"`))
      const before = pick(items, changed.map((c) => c.id))
      for (const c of changed) {
        const old = before.find((b) => b.id === c.id)!
        if (old.type !== c.type) fail(`"${c.id}" is a ${old.type} and cannot become a ${c.type}.`)
      }
      return { deck: inScope(deck, p, replaceItems(items, changed)), result: null }
    }
  }),

  'objects.move': define({
    title: 'Move objects',
    params: z.object({ slideId, groupId, ids, dx: z.number(), dy: z.number() }),
    run(deck, p) {
      const { items } = scopeOf(deck, p.slideId, p.groupId)
      return { deck: inScope(deck, p, replaceItems(items, pick(items, p.ids).map((c) => moveBy(c, p.dx, p.dy)))), result: null }
    }
  }),

  'objects.delete': define({
    title: 'Delete objects',
    params: z.object({ slideId, groupId, ids }),
    run(deck, p) {
      const { items } = scopeOf(deck, p.slideId, p.groupId)
      pick(items, p.ids)
      return { deck: inScope(deck, p, removeItems(items, p.ids)), result: null }
    }
  }),

  'objects.reorder': define({
    title: 'Change stacking order',
    params: z
      .object({
        slideId,
        groupId,
        ids,
        to: z.enum(['front', 'back', 'forward', 'backward']).optional().describe('One step, or all the way.'),
        toIndex: z.number().int().min(0).optional().describe('Instead of "to": the place among the other objects, counted from the back. 0 = right at the back.')
      })
      .refine((p) => (p.to === undefined) !== (p.toIndex === undefined), 'Give either "to" or "toIndex".'),
    run(deck, p) {
      const { items } = scopeOf(deck, p.slideId, p.groupId)
      pick(items, p.ids)
      return { deck: inScope(deck, p, p.toIndex !== undefined ? moveItemsTo(items, p.ids, p.toIndex) : reorderItems(items, p.ids, p.to!)), result: null }
    }
  }),

  'objects.align': define({
    title: 'Align objects',
    params: z.object({ slideId, groupId, ids, mode: z.enum(['left', 'center', 'right', 'top', 'middle', 'bottom']).describe('One object is aligned to the slide, several to each other.') }),
    run(deck, p) {
      const { items, origin } = scopeOf(deck, p.slideId, p.groupId)
      // In slide coordinates, so that a single object inside a group is aligned to the slide, not to the group.
      const onSlide = pick(items, p.ids).map((c) => moveBy(c, origin.x, origin.y))
      const moved = align(onSlide, p.mode satisfies AlignMode, deck.canvas).map((c) => moveBy(c, -origin.x, -origin.y))
      return { deck: inScope(deck, p, replaceItems(items, moved)), result: null }
    }
  }),

  'objects.distribute': define({
    title: 'Distribute objects',
    params: z.object({ slideId, groupId, ids: z.array(id).min(3).describe('At least three objects.'), axis: z.enum(['horizontal', 'vertical']) }),
    run(deck, p) {
      const { items } = scopeOf(deck, p.slideId, p.groupId)
      return { deck: inScope(deck, p, replaceItems(items, distribute(pick(items, p.ids), p.axis))), result: null }
    }
  }),

  'objects.group': define({
    title: 'Group',
    params: z.object({ slideId, ids: z.array(id).min(2).describe('At least two objects on the slide.') }),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      pick(slide.components, p.ids)
      const r = groupItems(deck, slide.components, p.ids)
      if (r.id === null) fail('Grouping needs at least two different objects.')
      return { deck: inScope(deck, p, r.items), result: { id: r.id! } }
    }
  }),

  'objects.ungroup': define({
    title: 'Ungroup',
    params: z.object({ slideId, ids }),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      if (!pick(slide.components, p.ids).some((c) => c.type === 'group')) fail('None of these objects is a group.')
      const r = ungroupItems(slide.components, p.ids)
      return { deck: inScope(deck, p, r.items), result: { ids: r.ids } }
    }
  }),

  'motion.add': define({
    title: 'Add animation',
    params: z.object({
      slideId,
      click: z.union([click, z.literal('new')]).describe('The click the animation plays on (1 = the first), or "new" for a new click after the last one.'),
      item: HandItem.describe(MOTION_HELP),
      index: z.number().int().min(0).optional().describe("The place in the click's list, counted from 0. Left out: at the end.")
    }),
    run(deck, p) {
      let slide = slideOf(deck, p.slideId)
      const def = clipDef(p.item.clip, deck) ?? fail(`There is no clip called "${p.item.clip}".`)
      const n = p.click === 'new' ? slide.beats.length + 1 : clickOf(slide, p.click)
      slide = withClicks(slide, n)
      const item = { ...p.item, id: freeMotionId(slide, `${p.item.target}-${def.id}`) }
      const beats = slide.beats.map((b, i) => {
        if (i !== n - 1) return b
        const items = [...b.items]
        items.splice(Math.min(p.index ?? items.length, items.length), 0, item)
        return { ...b, items }
      })
      return { deck: onSlide(deck, p.slideId, () => ({ ...slide, beats })), result: { itemId: item.id, click: n } }
    }
  }),

  'motion.update': define({
    title: 'Change animation',
    params: z.object({
      slideId,
      itemId: id,
      patch: z.record(z.string(), z.unknown()).describe('Any of clip, at (milliseconds after the click), ms (how long it takes), ease, params, set and path. null for ms, ease, params, set or path goes back to what the clip has by itself (a straight way, for path).')
    }),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      const old = slide.beats.flatMap((b) => b.items).find((i) => i.id === p.itemId) ?? fail(`Slide "${p.slideId}" has no animation with the id "${p.itemId}".`)
      const merged: Record<string, unknown> = { ...old }
      for (const [k, v] of Object.entries(p.patch)) {
        if (k === 'id' || k === 'target') fail(`An animation's ${k} cannot be changed. Remove it and add a new one.`)
        if (k === 'use') fail(USE_BY_HAND)
        if (v === null || v === undefined) delete merged[k]
        else merged[k] = v
      }
      const parsed = ClipUse.safeParse(merged)
      if (!parsed.success) {
        const issue = parsed.error.issues[0]
        fail(`The animation would not fit the format: ${issue ? `${issue.path.join('.') || '(item)'}: ${issue.message}` : 'unknown problem'}`)
      }
      const click = slide.beats.findIndex((b) => b.items.some((i) => i.id === p.itemId)) + 1
      const item = 'path' in p.patch ? turnHeld(slide, old, parsed.data!, click) : parsed.data!
      return { deck: onSlide(deck, p.slideId, (s) => ({ ...s, beats: s.beats.map((b) => ({ ...b, items: b.items.map((i) => (i.id === p.itemId ? item : i)) })) })), result: null }
    }
  }),

  'motion.remove': define({
    title: 'Remove animation',
    params: z.object({ slideId, itemId: id }),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      if (!slide.beats.some((b) => b.items.some((i) => i.id === p.itemId))) fail(`Slide "${p.slideId}" has no animation with the id "${p.itemId}".`)
      return { deck: onSlide(deck, p.slideId, (s) => ({ ...s, beats: s.beats.map((b) => ({ ...b, items: b.items.filter((i) => i.id !== p.itemId) })) })), result: null }
    }
  }),

  'motion.move': define({
    title: 'Move animation',
    params: z.object({ slideId, itemId: id, toClick: click, toIndex: z.number().int().min(0).optional().describe("The place in that click's list, counted from 0. Left out: at the end.") }),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      if (!slide.beats.some((b) => b.items.some((i) => i.id === p.itemId))) fail(`Slide "${p.slideId}" has no animation with the id "${p.itemId}".`)
      clickOf(slide, p.toClick)
      return { deck: onSlide(deck, p.slideId, (s) => moveItem(s, p.itemId, p.toClick, p.toIndex ?? Number.MAX_SAFE_INTEGER)), result: null }
    }
  }),

  'motion.appearOn': define({
    title: 'Change when objects appear',
    params: z.object({ slideId, ids, click: z.number().int().min(0).describe('0 = with the slide. Otherwise the click on which the objects appear; clicks that are missing are added.') }),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      pick(slide.components, p.ids)
      // An entrance a module makes is the module's: refused before anything changes, so no empty click is added.
      const made = moduleMade(slide, p.ids, 'enter', deck)
      if (made) fail(made)
      return { deck: onSlide(deck, p.slideId, (s) => setAppears(s, p.ids, p.click)), result: null }
    }
  }),

  'motion.leaveOn': define({
    title: 'Change when objects leave',
    params: z.object({
      slideId,
      ids,
      click: z.number().int().min(1).nullable().describe('The click on which the objects leave the slide, or null: they stay. It must be after the click they appear on. Clicks that are missing are added.'),
      clip: z.string().optional().describe('How they leave when they did not leave before: disappear (the default), fade-out, fly-out or zoom-out. An object that already leaves keeps its way of leaving; change that with motion.update.')
    }),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      pick(slide.components, p.ids)
      const made = moduleMade(slide, p.ids, 'exit', deck)
      if (made) fail(made)
      const clip = p.clip ?? 'disappear'
      if (clipDef(clip, deck)?.kind !== 'exit') fail(`"${clip}" is not a way of leaving. Use disappear, fade-out, fly-out or zoom-out.`)
      return { deck: onSlide(deck, p.slideId, (s) => setLeaves(s, p.ids, p.click, clip)), result: null }
    }
  }),

  'motion.stagger': define({
    title: 'Stagger animations',
    params: z.object({
      slideId,
      itemIds: z.array(id).min(2).describe('Animations of one click, which then start one after the other in the order of that click\'s list.'),
      gap: z.number().min(0).max(60000).describe('Milliseconds between one start and the next. The first one keeps its start.'),
      order: z.enum(['build', 'leftToRight', 'topToBottom']).optional().describe('Which one goes first: "build" (the default) is the order of the click\'s list; "leftToRight" and "topToBottom" go by where the objects are on the slide, starting at the earliest start among them.')
    }),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      const beat = slide.beats.find((b) => b.items.some((i) => i.id === p.itemIds[0])) ?? fail(`Slide "${p.slideId}" has no animation with the id "${p.itemIds[0]}".`)
      for (const itemId of p.itemIds) if (!beat.items.some((i) => i.id === itemId)) fail(`"${itemId}" is not an animation of the same click as "${p.itemIds[0]}". Stagger works on the animations of one click.`)
      return { deck: onSlide(deck, p.slideId, (s) => staggerItems(s, p.itemIds, p.gap, p.order ?? 'build')), result: null }
    }
  }),

  'beats.insert': define({
    title: 'Add click',
    params: z.object({ slideId, at: z.number().int().min(0).optional().describe('How many clicks come before the new one: 0 puts it first. Left out: after the last click (counting the clicks of a text box whose paragraphs come one by one).') }),
    run(deck, p) {
      let slide = slideOf(deck, p.slideId)
      // The clicks the slide really has: a "one by one" list can make more than its stored clicks.
      const count = clickCount(slide)
      const at = p.at ?? count
      if (at > count) fail(`Slide "${p.slideId}" has ${count} clicks, so a new one can be put at 0 to ${count}.`)
      if (at > slide.beats.length) slide = withClicks(slide, at)
      return { deck: onSlide(deck, p.slideId, () => insertBeat(slide, at, newBeatId(slide))), result: { click: at + 1 } }
    }
  }),

  'beats.remove': define({
    title: 'Delete click',
    params: z.object({ slideId, click }).describe('What the click changed moves to the click before, so later clicks end as they did. Its other animations are removed: an object that appeared on it is then there from the start.'),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      clickOf(slide, p.click)
      const next = removeBeat(slide, p.click - 1)
      // W12 A3: the objects that came in on it are there from the start now; the editor says so.
      const fromStart = [...targetsOf(slide)].filter((id) => appearsOn(slide, id) === p.click && appearsOn(next, id) === 0)
      return { deck: onSlide(deck, p.slideId, () => next), result: { fromStart } }
    }
  }),

  // ---- triggers (spec A3): what plays when the slide opens, and when an object is clicked in the show
  'triggers.setOpen': define({
    title: 'Change what plays when the slide opens',
    params: z.object({
      slideId,
      loop: z.union([z.boolean(), z.number().int().min(1).max(1000)]).optional().describe('false = once (the default), true = forever, a number = that many times. A loop may hold only emphasis and change clips.'),
      items: z.array(HandItem).optional().describe(`The animations, played when the slide opens. [] removes it. Left out: keep them. ${TRIGGER_ITEM_HELP}`)
    }),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      const old = openTrigger(slide)
      if (p.items && p.items.length === 0) return { deck: onSlide(deck, p.slideId, (s) => withTrigger(s, isOpen, null)), result: null }
      const items = p.items ? namedItems(slide, p.items, [], deck) : (old?.items ?? [])
      const t: OpenTrigger = { id: old?.id ?? freeTriggerId(slide, 'slide-opens', items.map((i) => i.id)), on: { open: true }, loop: p.loop ?? old?.loop ?? false, items }
      return { deck: onSlide(deck, p.slideId, (s) => withTrigger(s, isOpen, t)), result: { triggerId: t.id, itemIds: items.map((i) => i.id) } }
    }
  }),

  'triggers.setClick': define({
    title: 'Change what a click on an object plays',
    params: z.object({
      slideId,
      objectId: id.describe('The object that is clicked in the show (a top-level object, a group counting as one; in an imported HTML slide, an object at any depth).'),
      mode: z.enum(['toggle', 'replay']).nullable().describe('toggle = the first click plays the animations, the next plays them back ("opens and closes"); replay = every click plays them from the start; null removes it.'),
      items: z.array(HandItem).optional().describe(`The animations. They may target any object of the slide, the clicked one too. Left out: keep them, or for a new one, the clicked object pulses (replay) or a short change on it (toggle). ${TRIGGER_ITEM_HELP}`)
    }),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      if (!targetsOf(slide).has(p.objectId)) fail(`"${p.objectId}" is not an object of slide "${p.slideId}". Objects inside a group are clicked through their group.`)
      const mine = (t: Trigger): boolean => isClick(t) && t.on.click === p.objectId
      if (p.mode === null) return { deck: onSlide(deck, p.slideId, (s) => withTrigger(s, mine, null)), result: null }
      const old = clickTrigger(slide, p.objectId)
      // Spec A4: a module that starts on a click owns how its trigger plays (deleting the trigger removes the use).
      const owner = old ? (slide.uses ?? []).find((u) => 'trigger' in u.at && u.at.trigger === old.id) : undefined
      if (old && owner && p.mode !== old.mode) fail(moduleSetsThis(moduleDef(owner.module, deck)))
      const first: Omit<ClipUse, 'id'>[] = p.mode === 'replay' ? [{ target: p.objectId, clip: 'pulse', at: 0 }] : [{ target: p.objectId, clip: 'change', at: 0, ms: 300 }]
      const items = p.items ? namedItems(slide, p.items, [], deck) : old ? old.items : namedItems(slide, first, [], deck)
      const t: ClickTrigger = { id: old?.id ?? freeTriggerId(slide, `${p.objectId}-clicked`, items.map((i) => i.id)), on: { click: p.objectId }, mode: p.mode, items }
      return { deck: onSlide(deck, p.slideId, (s) => withTrigger(s, mine, t)), result: { triggerId: t.id, itemIds: items.map((i) => i.id) } }
    }
  }),

  'triggers.addItem': define({
    title: 'Add animation',
    params: z.object({
      slideId,
      trigger: id.describe('The id of the trigger (from get_slide: triggers[].id).'),
      item: HandItem.describe(TRIGGER_ITEM_HELP),
      index: z.number().int().min(0).optional().describe("The place in the trigger's list, counted from 0. Left out: at the end.")
    }),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      const t = triggerOf(slide, p.trigger)
      const [item] = namedItems(slide, [p.item], [], deck)
      const items = [...t.items]
      items.splice(Math.min(p.index ?? items.length, items.length), 0, item!)
      return { deck: onSlide(deck, p.slideId, (s) => withTrigger(s, (x) => x.id === t.id, { ...t, items })), result: { itemId: item!.id } }
    }
  }),

  'triggers.updateItem': define({
    title: 'Change animation',
    params: z.object({
      slideId,
      trigger: id,
      itemId: id,
      patch: z.record(z.string(), z.unknown()).describe('Any of clip, at, ms, ease, params and set, as for motion.update. null goes back to what the clip has by itself.')
    }),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      const t = triggerOf(slide, p.trigger)
      const old = t.items.find((i) => i.id === p.itemId) ?? fail(`The trigger "${p.trigger}" has no animation with the id "${p.itemId}".`)
      const merged: Record<string, unknown> = { ...old }
      for (const [k, v] of Object.entries(p.patch)) {
        if (k === 'id' || k === 'target') fail(`An animation's ${k} cannot be changed. Remove it and add a new one.`)
        if (k === 'use') fail(USE_BY_HAND)
        if (v === null || v === undefined) delete merged[k]
        else merged[k] = v
      }
      const parsed = ClipUse.safeParse(merged)
      if (!parsed.success) {
        const issue = parsed.error.issues[0]
        fail(`The animation would not fit the format: ${issue ? `${issue.path.join('.') || '(item)'}: ${issue.message}` : 'unknown problem'}`)
      }
      const items = t.items.map((i) => (i.id === p.itemId ? parsed.data! : i))
      return { deck: onSlide(deck, p.slideId, (s) => withTrigger(s, (x) => x.id === t.id, { ...t, items })), result: null }
    }
  }),

  'triggers.removeItem': define({
    title: 'Remove animation',
    params: z.object({ slideId, trigger: id, itemId: id }).describe('Removing the last animation of a click trigger removes the trigger: the object is then no longer clickable.'),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      const t = triggerOf(slide, p.trigger)
      if (!t.items.some((i) => i.id === p.itemId)) fail(`The trigger "${p.trigger}" has no animation with the id "${p.itemId}".`)
      const items = t.items.filter((i) => i.id !== p.itemId)
      // A click with nothing to play is no trigger: the object is no longer clickable (cleanup C1.2).
      return { deck: onSlide(deck, p.slideId, (s) => withTrigger(s, (x) => x.id === t.id, isClick(t) && items.length === 0 ? null : { ...t, items })), result: null }
    }
  }),

  'triggers.moveItem': define({
    title: 'Move animation',
    params: z.object({ slideId, trigger: id, itemId: id, toIndex: z.number().int().min(0).describe("The new place in the trigger's list, counted from 0.") }),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      const t = triggerOf(slide, p.trigger)
      const item = t.items.find((i) => i.id === p.itemId) ?? fail(`The trigger "${p.trigger}" has no animation with the id "${p.itemId}".`)
      const items = t.items.filter((i) => i.id !== p.itemId)
      items.splice(Math.min(p.toIndex, items.length), 0, item)
      return { deck: onSlide(deck, p.slideId, (s) => withTrigger(s, (x) => x.id === t.id, { ...t, items })), result: null }
    }
  }),

  // ---- animation modules (spec A4 section 7): a use writes ordinary items, tagged with its id (settleUses keeps them right)
  'modules.apply': define({
    title: 'Add animation module',
    params: z
      .object({
        slideId,
        module: id.describe('A module from get_blocks: a built-in one ("reveal", "focus", "unfocus") or one of the presentation\'s own.'),
        slots: z.record(z.string(), z.array(id)).default({}).describe('Slot name to object ids, such as { "clicked": ["card"], "shows": ["answer"] }. Top-level objects (a group counts as one). An object fills one slot.'),
        knobs: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])).optional().describe('Knob name to value. Left out: the module\'s defaults.'),
        click: z.union([click, z.literal('new')]).optional().describe('For a module that plays on a click: the click (1 = the first) or "new". Left out: the click on which its first object appears.'),
        except: z.array(id).optional().describe('Objects to leave out of "$others" (for Focus: objects that must not dim). Top-level objects in no slot.')
      })
      .describe(MODULES_HELP),
    run(deck, p) {
      const def = moduleDef(p.module, deck) ?? fail(`There is no module called "${p.module}". get_blocks lists them.`)
      let slide = slideOf(deck, p.slideId)
      const slots = checkedSlots(slide, def, p.slots, true)
      const knobs = checkedKnobs(def, p.knobs ?? {})
      const useId = freeUseId(slide, def.id)
      let at: ModuleUse['at']
      let result: { useId: string; itemIds: string[]; click?: number; triggerId?: string }
      if (def.start.kind === 'step') {
        let n: number
        if (p.click === 'new') n = slide.beats.length + 1
        else if (p.click !== undefined) n = clickOf(slide, p.click)
        else {
          // S2: on the object's own click when it appears later; otherwise the click must be named.
          const first = Object.values(slots).flat().find((o) => appearsOn(slide, o) > 0)
          n = first !== undefined ? appearsOn(slide, first) : fail(`Say on which click ${def.name} plays: click: 1 for the first, or "new".`)
        }
        slide = withClicks(slide, n)
        at = { beat: slide.beats[n - 1]!.id }
        result = { useId, itemIds: [], click: n }
      } else if (def.start.kind === 'clicked') {
        // S1, T5: one click trigger per object, made by the module.
        const object = slots[def.start.slot]![0]!
        const name = findObject(slide.components, object)?.name
        if (clickTrigger(slide, object)) fail(`"${name ?? object}" already does something when clicked. Remove that first (triggers.setClick with mode null), or use another object.`)
        const t: ClickTrigger = { id: freeTriggerId(slide, `${object}-clicked`, []), on: { click: object }, mode: def.start.mode, items: [] }
        slide = withTrigger(slide, () => false, t)
        at = { trigger: t.id }
        result = { useId, itemIds: [], triggerId: t.id }
      } else {
        // T5: one open trigger per slide. A module joins it when it loops the same way.
        const old = openTrigger(slide)
        if (old && old.loop !== def.start.loop) fail(`What plays when this slide opens already loops ${loopWords(old.loop)}, and ${def.name} loops ${loopWords(def.start.loop)}. Change one of them first.`)
        const t: OpenTrigger = old ?? { id: freeTriggerId(slide, 'slide-opens', []), on: { open: true }, loop: def.start.loop, items: [] }
        if (!old) slide = withTrigger(slide, isOpen, t)
        at = { trigger: t.id }
        result = { useId, itemIds: [], triggerId: t.id }
      }
      const use: ModuleUse = withExcept({ id: useId, module: def.id, slots, knobs, at }, p.except === undefined ? undefined : checkedExcept(slide, slots, p.except))
      slide = { ...slide, uses: [...(slide.uses ?? []), use] }
      const items = expandUse(def, use, slide, deck)
      if (items.length === 0) fail(`${def.name} would animate nothing here${def.id === 'unfocus' ? ': there is no Focus on an earlier click' : ''}.`)
      slide = placeItems(slide, use, items)
      return { deck: onSlide(deck, p.slideId, () => slide), result: { ...result, itemIds: items.map((i) => i.id) } }
    }
  }),

  'modules.setKnobs': define({
    title: 'Change animation module',
    params: z.object({ slideId, use: id.describe('The id of the use (get_slide: uses[].id).'), knobs: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()]).nullable()).describe('Knob name to value; null goes back to the module\'s default.') }),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      const use = useOf(slide, p.use)
      const def = moduleDef(use.module, deck) ?? fail(`The module "${use.module}" of this use is missing.`)
      const merged: Record<string, unknown> = { ...use.knobs }
      for (const [k, v] of Object.entries(p.knobs)) {
        if (v === null) delete merged[k]
        else merged[k] = v
      }
      const knobs = checkedKnobs(def, merged)
      return { deck: onSlide(deck, p.slideId, (s) => withUse(s, { ...use, knobs })), result: null }
    }
  }),

  'modules.setSlots': define({
    title: 'Change animation module',
    params: z.object({
      slideId,
      use: id,
      slots: z.record(z.string(), z.array(id)).default({}).describe('Slot name to object ids, replacing what the slot held. [] empties an optional slot. Slots left out keep their objects.'),
      except: z.array(id).optional().describe('Replaces the objects left out of "$others"; [] leaves none out. Left out: unchanged.')
    }),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      const use = useOf(slide, p.use)
      const def = moduleDef(use.module, deck) ?? fail(`The module "${use.module}" of this use is missing.`)
      const start = def.start
      if (start.kind === 'clicked' && p.slots[start.slot] !== undefined && !sameIds(p.slots[start.slot]!, use.slots[start.slot] ?? [])) fail(`${def.name} starts when "${use.slots[start.slot]?.[0] ?? start.slot}" is clicked. To start it from another object, remove it (modules.remove) and apply it again.`)
      const slots = checkedSlots(slide, def, { ...use.slots, ...p.slots }, false)
      // Objects now in a slot leave the except list (they are no longer among "$others").
      const inSlots = new Set(Object.values(slots).flat())
      const except = p.except !== undefined ? checkedExcept(slide, slots, p.except) : use.except?.filter((o) => !inSlots.has(o))
      return { deck: onSlide(deck, p.slideId, (s) => withUse(s, withExcept({ ...use, slots }, except))), result: null }
    }
  }),

  'modules.separatePart': define({
    title: 'Make own clip for module effect',
    params: z.object({ id: id.describe('The id of one of the presentation\'s own modules (m-…).'), part: z.number().int().min(0).describe('The effect: its index in the module\'s parts, from 0.') }).describe('Gives one effect of a module a clip of its own: a copy of the clip it plays (of a built-in one too), so its keys can be changed (clips.setKey). Other effects and animations keep the clip they had. Every use of the module plays the copy.'),
    run(deck, p) {
      const old = (deck.moduleDefs ?? []).find((m) => m.id === p.id) ?? fail(readOnly(deck, p.id))
      const part = old.parts[p.part] ?? fail(`"${old.name}" has no effect ${p.part}: its effects are numbered from 0 to ${old.parts.length - 1}.`)
      const from = clipDef(part.clip, deck) ?? fail(`There is no clip called "${part.clip}".`)
      let clip = newClip(deck, from, from.kind, undefined)
      // A plain Change has no lanes of its own. Its copy gets one for each value the effect sets, from before to after.
      if (clip.tracks === 'auto') {
        const lanes = Object.keys(part.set ?? {}).map((path) => SET_LANES[path] ?? fail(`This effect changes ${path === 'props.points' ? "a line's ends" : path}, which only a plain Change can do. It keeps its clip.`))
        clip = { ...clip, tracks: [...new Set(lanes)].map((prop) => ({ prop, keys: [{ t: 0, v: '$from' as const }, { t: 1, v: '$to' as const }] })) }
      }
      const def = checkedDef({ ...deck, clips: [...deck.clips, clip] }, { ...old, parts: old.parts.map((x, i) => (i === p.part ? { ...x, clip: clip.id } : x)) }, old.id)
      return { deck: { ...deck, clips: [...deck.clips, clip], moduleDefs: (deck.moduleDefs ?? []).map((m) => (m.id === old.id ? def : m)) }, result: { clipId: clip.id } }
    }
  }),

  'modules.fromItems': define({
    title: 'Make module from animations',
    params: z
      .object({
        slideId,
        itemIds: z.array(id).min(1).describe('Animations of ONE click or ONE trigger of the slide, none of them made by a module.'),
        name: z.string().max(80).optional().describe('The new module\'s name. Left out: "New module" (or "New module 2", …).')
      })
      .describe('Makes a module of the presentation\'s own from animations on a slide, and puts a use of it in their place: one slot per object, one effect per animation, the same timing, so the slide looks and plays as before.'),
    run(deck, p) {
      let slide = slideOf(deck, p.slideId)
      const r = moduleFromItems(deck, slide, p.itemIds)
      if ('error' in r) return fail(r.error)
      const name = p.name?.trim() || newModuleName(deck)
      const def = checkedDef(deck, { ...r.def, id: freeModuleId(deck, name), name, custom: true }, null)
      const withDef: Deck = { ...deck, moduleDefs: [...(deck.moduleDefs ?? []), def] }
      const use: ModuleUse = { id: freeUseId(slide, def.id), module: def.id, slots: r.slots, knobs: {}, at: r.at }
      // The picked animations are tagged with the use first, so that its items take the place of the first of them.
      const picked = new Set(r.items.map((i) => i.id))
      const tag = (list: ClipUse[]): ClipUse[] => list.map((i) => (picked.has(i.id) ? { ...i, use: use.id } : i))
      slide = { ...slide, beats: slide.beats.map((b) => ({ ...b, items: tag(b.items) })), ...(slide.triggers ? { triggers: slide.triggers.map((t) => ({ ...t, items: tag(t.items) })) } : {}), uses: [...(slide.uses ?? []), use] }
      const items = expandUse(def, use, slide, withDef)
      slide = placeItems(slide, use, items)
      return { deck: onSlide(withDef, p.slideId, () => slide), result: { moduleId: def.id, useId: use.id, itemIds: items.map((i) => i.id) } }
    }
  }),

  'modules.remove': define({
    title: 'Remove animation module',
    params: z.object({ slideId, use: id }).describe('Removes the use and every animation it made. A click trigger that is left with nothing to play goes too.'),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      const use = useOf(slide, p.use)
      let next = placeItems({ ...slide, uses: (slide.uses ?? []).filter((u) => u.id !== use.id) }, use, [])
      if ('trigger' in use.at) {
        const tid = use.at.trigger
        const t = triggersOf(next).find((x) => x.id === tid)
        if (t && t.items.length === 0) next = withTrigger(next, (x) => x.id === tid, null)
      }
      return { deck: onSlide(deck, p.slideId, () => next), result: null }
    }
  }),

  'modules.move': define({
    title: 'Move animation module',
    params: z
      .object({ slideId, use: id, toClick: z.union([click, z.literal('new')]).describe('The click it moves to (1 = the first), or "new" for a click after the last.') })
      .describe('Moves a use that plays on a click, with all its animations, to another click. Checked there like any new animation: one owner per property per click (M1), opening or clicks (M2).'),
    run(deck, p) {
      let slide = slideOf(deck, p.slideId)
      const use = useOf(slide, p.use)
      const def = moduleDef(use.module, deck) ?? fail(`The module "${use.module}" of this use is missing.`)
      if (!('beat' in use.at)) fail(`${def.name} plays ${def.start.kind === 'clicked' ? 'when its object is clicked' : 'when the slide opens'}, not on a click, so it has no click to move to.`)
      const n = p.toClick === 'new' ? slide.beats.length + 1 : clickOf(slide, p.toClick)
      slide = withClicks(slide, n)
      const beat = slide.beats[n - 1]!
      if ('beat' in use.at && use.at.beat === beat.id) return { deck, result: { click: n } }
      const moved: ModuleUse = { ...use, at: { beat: beat.id } }
      const withMoved: Slide = { ...slide, uses: usesOf(slide).map((u) => (u.id === use.id ? moved : u)) }
      const items = expandUse(def, moved, withMoved, deck)
      if (items.length === 0) fail(`${def.name} would animate nothing on click ${n}${def.id === 'unfocus' ? ': there is no Focus on an earlier click' : ''}.`)
      const placed = placeItems(withMoved, moved, items)
      // Moving must not end another use (an Unfocus left before its Focus): say so instead.
      const after = settleUses(placed, deck)
      const lost = usesOf(placed).filter((u) => !usesOf(after).some((x) => x.id === u.id))
      if (lost.length > 0) fail(`Moving ${def.name} to click ${n} would leave ${lost.map((u) => `${moduleDef(u.module, deck)?.name ?? u.module} (${u.id})`).join(', ')} with nothing to animate. Move or remove that first.`)
      return { deck: onSlide(deck, p.slideId, () => after), result: { click: n } }
    }
  }),

  'modules.unlink': define({
    title: 'Unlink animation module',
    params: z.object({ slideId, use: id }).describe('Keeps the animations as plain ones, which can then be changed one by one, and forgets the module (spec A4 M7). One way: they do not follow the module any more.'),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      const use = useOf(slide, p.use)
      return { deck: onSlide(deck, p.slideId, () => unlinked(slide, use.id)), result: null }
    }
  }),

  'modules.define': define({
    title: 'New animation module',
    params: z.object({ def: z.looseObject({}).describe('A module as get_blocks shows one: name, description, category, slots, knobs, start, parts. Its id is made from its name when left out (m-<name>).') }).describe(MODULE_DEF_HELP),
    run(deck, p) {
      const raw: Record<string, unknown> = { ...(p.def as Record<string, unknown>), custom: true }
      const name = typeof raw['name'] === 'string' ? raw['name'].trim() : ''
      if (raw['id'] === undefined) raw['id'] = freeModuleId(deck, name)
      const def = checkedDef(deck, raw, null)
      return { deck: { ...deck, moduleDefs: [...(deck.moduleDefs ?? []), def] }, result: { moduleId: def.id } }
    }
  }),

  'modules.updateDef': define({
    title: 'Change animation module',
    params: z.object({ id: id.describe('The id of one of the presentation\'s own modules (m-…).'), patch: z.record(z.string(), z.unknown()).describe('Any of name, description, category, slots, knobs, start, parts. Every use of the module, on every slide, is written again (spec A4 M4); the answer lists those slides.') }),
    run(deck, p) {
      const old = (deck.moduleDefs ?? []).find((m) => m.id === p.id) ?? fail(readOnly(deck, p.id))
      const merged: Record<string, unknown> = { ...old }
      for (const [k, v] of Object.entries(p.patch)) {
        if (k === 'id' || k === 'custom' || k === 'from') fail(`A module's ${k} cannot be changed.`)
        if (v === null || v === undefined) delete merged[k]
        else merged[k] = v
      }
      const def = checkedDef(deck, merged, old.id)
      const uses = usesOfModule(deck, old.id)
      if (uses.length > 0 && !sameStart(old.start, def.start)) fail(`"${old.name}" is used ${timesWords(uses.length)}, so how it starts cannot change. Make a new module instead (modules.copyDef).`)
      const next = withStartOnTriggers({ ...deck, moduleDefs: (deck.moduleDefs ?? []).map((m) => (m.id === old.id ? def : m)) }, old.id, def.start)
      return { deck: next, result: { slideIds: [...new Set(uses.map((u) => u.slideId))] } }
    }
  }),

  'modules.deleteDef': define({
    title: 'Delete animation module',
    params: z.object({ id, unlink: z.boolean().optional().describe('true: its uses keep their animations as plain ones (modules.unlink on each). Without it, a module that is used is not deleted (spec A4 M5).') }),
    run(deck, p) {
      const old = (deck.moduleDefs ?? []).find((m) => m.id === p.id) ?? fail(readOnly(deck, p.id))
      const uses = usesOfModule(deck, old.id)
      if (uses.length > 0 && !p.unlink) fail(`"${old.name}" is used ${timesWords(uses.length)} (${slideWords(deck, uses)}). Delete it with unlink: true to keep those animations as plain ones, or remove the uses first.`)
      const slides = deck.slides.map((s) => usesOf(s).filter((u) => u.module === old.id).reduce((acc, u) => unlinked(acc, u.id), s))
      return { deck: { ...deck, slides, moduleDefs: (deck.moduleDefs ?? []).filter((m) => m.id !== old.id) }, result: { unlinked: uses.length } }
    }
  }),

  'modules.copyDef': define({
    title: 'Copy animation module',
    params: z
      .object({
        module: id.optional().describe('The module to copy: a built-in one or one of the presentation\'s own.'),
        slideId: slideId.optional(),
        use: id.optional().describe('With slideId: copy the module of this use and point the use at the copy, so it can change on its own.')
      })
      .describe('A copy of the presentation\'s own, which can then be changed (modules.updateDef). Give module, or slideId and use.'),
    run(deck, p) {
      let target: { slideId: string; use: ModuleUse } | null = null
      if (p.use !== undefined) {
        const slide = slideOf(deck, p.slideId ?? fail('Give the slideId of the use too.'))
        target = { slideId: slide.id, use: useOf(slide, p.use) }
      } else if (p.module === undefined) fail('Give module, or slideId and use.')
      const fromId = target?.use.module ?? p.module!
      const from = moduleDef(fromId, deck) ?? fail(`There is no module called "${fromId}".`)
      const { custom: _c, ...plain } = from as ModuleDef
      const name = copyName(deck, from.name)
      const def = checkedDef(deck, { ...plain, id: freeModuleId(deck, name), name, from: from.id, custom: true }, null)
      const withDef = { ...deck, moduleDefs: [...(deck.moduleDefs ?? []), def] }
      if (!target) return { deck: withDef, result: { moduleId: def.id } }
      const t = target
      return { deck: onSlide(withDef, t.slideId, (s) => withUse(s, { ...t.use, module: def.id })), result: { moduleId: def.id } }
    }
  }),

  'clips.create': define({
    title: 'New clip',
    params: z
      .object({
        from: id.optional().describe('Copy this clip: a built-in one (such as "fly-in") or one of the presentation\'s own. Left out: an empty clip.'),
        kind: z.enum(['enter', 'exit', 'change', 'emphasis']).optional().describe('For an empty clip: enter (brings an object in), exit (takes it away), change, or emphasis (the default). A copy has the kind of what it copies.'),
        name: z.string().min(1).max(80).optional()
      })
      .describe(CLIPS_HELP),
    run(deck, p) {
      const from = p.from === undefined ? null : (clipDef(p.from, deck) ?? fail(`There is no clip called "${p.from}".`))
      // The importer's own clip (classes of an imported element) has knobs a clip of one's own cannot have.
      if (from?.importOnly) fail("This change comes from the imported deck's own styles and can't be saved as your own animation.")
      const clip = newClip(deck, from, p.kind ?? 'emphasis', p.name?.trim() || undefined)
      return { deck: { ...deck, clips: [...deck.clips, clip] }, result: { clipId: clip.id } }
    }
  }),

  'clips.update': define({
    title: 'Change clip',
    params: z.object({
      clipId: id,
      patch: z.record(z.string(), z.unknown()).describe('Any of name (one no other clip has), ms (its own length), ease, params (its knobs), tracks, repeat, easeEachPart, and kind (only while nothing uses the clip; the clip then gets a new id, given in the answer). Every animation that uses the clip changes with it.')
    }),
    run(deck, p) {
      const old = customClip(deck, p.clipId) ?? fail(builtIn(deck, p.clipId))
      const merged: Record<string, unknown> = { ...old }
      for (const [k, v] of Object.entries(p.patch)) {
        if (k === 'id' || k === 'custom' || k === 'from') fail(`A clip's ${k} cannot be changed.`)
        if (v === null || v === undefined) delete merged[k]
        else merged[k] = v
      }
      if (typeof merged['name'] === 'string' && merged['name'] !== old.name) {
        const name = merged['name'].trim()
        if (name === '') fail('A clip needs a name.')
        if (clipNameTaken(deck, name, old.id)) fail(`Another animation is already called "${name}".`)
        merged['name'] = name
      }
      let next = deck
      if (merged['kind'] !== old.kind) {
        const uses = usesOfClip(deck, old.id)
        if (uses.length > 0) fail(`"${old.name}" is in use (${usesInWords(uses).toLowerCase()}), so its kind cannot change. Make a new clip instead.`)
        const why = playedByModules(deck, old)
        if (why) fail(`${why} So its kind cannot change. Make a new clip instead.`)
        // The kind is part of the id, so the clip moves to a new one. Nothing uses it, so nothing else changes.
        next = { ...deck, clips: deck.clips.filter((c) => c.id !== old.id) }
        merged['id'] = newClip(next, null, CustomClip.shape.kind.parse(merged['kind']), undefined).id
      }
      const clip = fits(merged)
      return { deck: { ...next, clips: next === deck ? deck.clips.map((c) => (c.id === old.id ? clip : c)) : [...next.clips, clip] }, result: { clipId: clip.id } }
    }
  }),

  'clips.setKey': define({
    title: 'Set key',
    params: z.object({
      clipId: id,
      prop: z.enum(['opacity', 'x', 'y', 'w', 'h', 'scale', 'rotate', 'clip', 'draw', 'fill', 'color', 'stroke']).describe('The lane: what the key animates. A lane the clip does not have yet is added.'),
      t: z.number().min(0).max(1).describe('The moment in the clip, from 0 (its start) to 1 (its end).'),
      value: z.unknown().optional().describe('The value at that moment. Needed for a new key. A number or colour, "$from", "$to", { "$from": true, "add": 40 }, { "$to": true, "add": -200 }, { "$mix": 1.1 }, { "$from": true, "scale": 1.2 } or { "$param": "<knob>" }.'),
      ease: z.string().nullable().optional().describe('The curve from this key to the next one. null takes it away.'),
      when: z.object({ param: z.string(), is: z.string() }).optional().describe('Only for a lane that plays when a choice knob has this value.')
    }),
    run(deck, p) {
      const old = customClip(deck, p.clipId) ?? fail(builtIn(deck, p.clipId))
      const clip = fits(guarded(() => withKey(old, p.prop as TrackProp, p.t, { ...(p.value !== undefined ? { value: p.value as Value } : {}), ...(p.ease !== undefined ? { ease: p.ease } : {}) }, p.when)))
      return { deck: { ...deck, clips: deck.clips.map((c) => (c.id === old.id ? clip : c)) }, result: null }
    }
  }),

  'clips.removeKey': define({
    title: 'Remove key',
    params: z.object({ clipId: id, prop: z.string(), t: z.number().min(0).max(1), when: z.object({ param: z.string(), is: z.string() }).optional() }),
    run(deck, p) {
      const old = customClip(deck, p.clipId) ?? fail(builtIn(deck, p.clipId))
      const clip = guarded(() => withoutKey(old, p.prop as TrackProp, p.t, p.when))
      return { deck: { ...deck, clips: deck.clips.map((c) => (c.id === old.id ? clip : c)) }, result: null }
    }
  }),

  'clips.separate': define({
    title: 'Make separate copy',
    params: z.object({ slideId, itemId: id }).describe('Gives one animation a clip of its own: a copy of the clip it plays (of a built-in one too). Other animations keep the clip they had. The copy of a plain "change" gets a lane from "$from" to "$to" for each of x, y, w, h, rotate, fill, color and stroke that this animation changes.'),
    run(deck, p) {
      const slide = slideOf(deck, p.slideId)
      // An animation of a click, or of a trigger (when the slide opens, when an object is clicked).
      const inTrigger = triggersOf(slide).find((t) => t.items.some((i) => i.id === p.itemId))
      const item = [...slide.beats.flatMap((b) => b.items), ...(inTrigger?.items ?? [])].find((i) => i.id === p.itemId) ?? fail(`Slide "${p.slideId}" has no animation with the id "${p.itemId}".`)
      const from = clipDef(item.clip, deck) ?? fail(`There is no clip called "${item.clip}".`)
      let clip = newClip(deck, from, from.kind, undefined)
      // A plain Change has no lanes of its own. Its copy gets one for each thing this animation changes, from
      // before to after, so that it plays the same and has keys to shape.
      if (clip.tracks === 'auto') {
        const click = slide.beats.findIndex((b) => b.items.some((i) => i.id === p.itemId)) + 1
        const ends = click > 0 ? { from: objectAt(slide, item.target, click - 1), to: objectAt(slide, item.target, click) } : triggerEnds(slide, 0, item)
        clip = { ...clip, tracks: changeLanes(ends.from, ends.to) }
      }
      const use = (i: ClipUse): ClipUse => (i.id === p.itemId ? { ...i, clip: clip.id } : i)
      const next = onSlide(deck, p.slideId, (s) => ({ ...s, beats: s.beats.map((b) => ({ ...b, items: b.items.map(use) })), ...(s.triggers ? { triggers: s.triggers.map((t) => ({ ...t, items: t.items.map(use) })) } : {}) }))
      return { deck: { ...next, clips: [...deck.clips, clip] }, result: { clipId: clip.id } }
    }
  }),

  'clips.remove': define({
    title: 'Delete clip',
    params: z.object({ clipId: id }),
    run(deck, p) {
      const old = customClip(deck, p.clipId) ?? fail(builtIn(deck, p.clipId))
      const uses = usesOfClip(deck, old.id)
      if (uses.length > 0) fail(`"${old.name}" is still in use (${usesInWords(uses).toLowerCase()}). Remove those animations first, or switch them to another clip with motion.update.`)
      const why = playedByModules(deck, old)
      if (why) fail(`${why} Take it out of the module first, or delete the module.`)
      return { deck: { ...deck, clips: deck.clips.filter((c) => c.id !== old.id) }, result: null }
    }
  }),

  'eases.save': define({
    title: 'Save curve',
    params: z.object({
      name: z.string().min(1).max(80).describe('What the curve is called under "My curves". Saving under a name that exists replaces that curve everywhere it is used.'),
      bezier: z.union([z.tuple([z.number(), z.number(), z.number(), z.number()]), z.string()]).describe('The four numbers of a cubic Bezier, as [a, b, c, d] or "cubic-bezier(a,b,c,d)". a and c lie between 0 and 1; b and d may go below 0 or above 1 for an overshoot.')
    }),
    run(deck, p) {
      const bezier = typeof p.bezier === 'string' ? (bezierOf(p.bezier) ?? fail(`"${p.bezier}" is not a curve. Write "cubic-bezier(a,b,c,d)" with a and c between 0 and 1.`)) : p.bezier
      if (bezier[0] < 0 || bezier[0] > 1 || bezier[2] < 0 || bezier[2] > 1) fail('The first and third number of a curve must lie between 0 and 1 (time cannot run backwards).')
      if (Math.min(bezier[1], bezier[3]) < -2 || Math.max(bezier[1], bezier[3]) > 3) fail('The second and fourth number of a curve must lie between -2 and 3.')
      const old = deck.eases.find((e) => e.name === p.name)
      if (old) return { deck: { ...deck, eases: deck.eases.map((e) => (e === old ? { ...e, bezier } : e)) }, result: { easeId: old.id } }
      let n = 1
      while (deck.eases.some((e) => e.id === `e-${n}`)) n++
      return { deck: { ...deck, eases: [...deck.eases, { id: `e-${n}`, name: p.name, bezier }] }, result: { easeId: `e-${n}` } }
    }
  }),

  'eases.rename': define({
    title: 'Rename curve',
    params: z.object({ easeId: id, name: z.string().min(1).max(80) }),
    run(deck, p) {
      const old = deck.eases.find((e) => e.id === p.easeId) ?? fail(`This presentation has no saved curve with the id "${p.easeId}".`)
      const name = p.name.trim()
      if (name === '') fail('A curve needs a name.')
      if (name === old.name) return { deck, result: null }
      if (deck.eases.some((e) => e !== old && e.name === name)) fail(`Another curve is already called "${name}".`)
      return { deck: { ...deck, eases: deck.eases.map((e) => (e === old ? { ...e, name } : e)) }, result: null }
    }
  }),

  'eases.remove': define({
    title: 'Delete curve',
    params: z.object({ easeId: id }),
    run(deck, p) {
      const old = deck.eases.find((e) => e.id === p.easeId) ?? fail(`This presentation has no saved curve with the id "${p.easeId}".`)
      const uses = usesOfEase(deck, old.id)
      if (uses > 0) fail(`"${old.name}" is still used ${uses === 1 ? 'once' : `${uses} times`}. Give those animations another curve first.`)
      return { deck: { ...deck, eases: deck.eases.filter((e) => e !== old) }, result: null }
    }
  }),

  'deck.setTheme': define({
    title: 'Change theme',
    params: z.object({ theme: Theme.unwrap() }),
    run(deck, p) {
      return { deck: { ...deck, theme: p.theme }, result: null }
    }
  }),

  'text.replace': define({
    title: 'Replace text',
    params: z.object({
      find: z.string().min(1).describe('The words to find, as written (not a pattern).'),
      replace: z.string().describe('What to put in their place. Each replacement takes the formatting of the text where its match starts; everything else in the text stays as it is.'),
      slideIds: z.array(z.string().min(1)).optional().describe('Only on these slides. Left out: the whole presentation.'),
      ids: z.array(z.string().min(1)).optional().describe('Only in these objects (speaker notes are then left out).'),
      matchCase: z.boolean().default(false),
      wholeWord: z.boolean().default(false).describe('Only where the match is not part of a longer word or number: "12" then misses "2012".'),
      expectCount: z.number().int().min(1).optional().describe('How many matches you expect (find_text tells you). If the number differs, nothing is replaced and the answer lists the matches.')
    }).describe('Replace words in text boxes, shapes, table cells, speaker notes and equation source, keeping all formatting. Object names are not changed. A replacement that would stop an equation from drawing is left out and reported.'),
    run(deck, p) {
      const r = replaceText(deck, p)
      if (!r.ok) return fail(r.error)
      return { deck: r.deck, result: { count: r.count, changed: r.changed, ...(r.skipped.length > 0 ? { skipped: r.skipped } : {}) } }
    }
  }),

  'deck.set': define({
    title: 'Change presentation settings',
    params: z.object({
      title: z.string().min(1).optional(),
      footer: FooterPatch.optional().describe('Any of text, number (show slide numbers) and color, merged into the footer.'),
      controls: ControlsPatch.optional().describe('Any part of the slide show controls, merged into what is there.')
    }),
    run(deck, p) {
      return {
        deck: {
          ...deck,
          ...(p.title !== undefined ? { title: p.title } : {}),
          ...(p.footer !== undefined ? { footer: { ...deck.footer, ...Object.fromEntries(Object.entries(p.footer).filter(([, v]) => v !== undefined)) } } : {}),
          ...(p.controls !== undefined ? { controls: mergeControls(deck.controls, p.controls) } : {})
        },
        result: null
      }
    }
  }),

  'assets.relink': define({
    title: 'Relink media',
    params: z.object({
      from: AssetRef.describe('The media file as the presentation names it now, such as "assets/1a2b3c4d-robot.png".'),
      to: AssetRef.describe('The file to use instead. It must already be in assets/.')
    }),
    run(deck, p) {
      const r = replaceAsset(deck, p.from, p.to)
      if (r.count === 0) fail(`Nothing in this presentation uses "${p.from}".`)
      return { deck: r.deck, result: { count: r.count } }
    }
  }),
  // Spec I section 5: objects of imported HTML decks and the deck stylesheet.
  ...htmlCommands
}

export type CommandId = keyof typeof commands
export type ParamsOf<K extends CommandId> = z.input<(typeof commands)[K]['params']>
export type ResultOf<K extends CommandId> = ReturnType<(typeof commands)[K]['run']>['result']
export type CommandOutcome<R> = { ok: true; deck: Deck; result: R; title: string; /** Uses that went with this command (spec A4 M3), for the notice that names them. */ removedUses?: RemovedUse[] } | { ok: false; error: string }

export const COMMAND_IDS = Object.keys(commands) as CommandId[]
export const isCommandId = (id: string): id is CommandId => Object.hasOwn(commands, id)

/** Is the deck still a presentation SciStage can save and open again? Returns what is wrong, or null. */
function deckProblem(deck: Deck): string | null {
  const r = Deck.safeParse(deck)
  if (!r.success) {
    const issue = r.error.issues[0]
    return issue ? `${issue.path.join('.') || '(presentation)'}: ${issue.message}` : 'unknown problem'
  }
  const clipIds = new Set<string>()
  for (const c of deck.clips) {
    if (clipIds.has(c.id) || clipDef(c.id, { clips: [], eases: [] })) return `the clip id "${c.id}" would be used twice`
    clipIds.add(c.id)
    const problem = clipProblem(c, deck)
    if (problem) return problem
  }
  if (new Set(deck.eases.map((e) => e.id)).size !== deck.eases.length) return 'two saved curves would have the same id'
  const seen = new Set<string>()
  for (const s of deck.slides) {
    for (const key of [s.id, ...allIds(s.components)]) {
      if (seen.has(key)) return `the id "${key}" would be used twice`
      seen.add(key)
    }
    const motion = motionProblem(s, deck) ?? triggerProblem(s, deck)
    if (motion) return motion
  }
  return null
}

/** After a command: the clicks of every slide whose objects changed follow them (see settleMotion and oneByOneFromClick). */
function settled(before: Deck, after: Deck, lists = true): Deck {
  // The deck's own modules (or its size, which `$others` reads) changed: every use is written again (spec A4 M4).
  const allUses = before.moduleDefs !== after.moduleDefs || before.canvas !== after.canvas
  if (before.slides === after.slides && !allUses) return after
  const old = new Map(before.slides.map((s) => [s.id, s]))
  let same = true
  const slides = after.slides.map((s) => {
    const b = old.get(s.id)
    if (b === s && !allUses) return s
    // Then the uses of animation modules follow (settleUses): slots, `$others`, knobs.
    const kept = b ? dropEmptiedClicks(b, settleUses(dropTriggerOrphans(oneByOneFromClick(b, settleMotion(b, s))), after)) : settleUses(s, after)
    // X1 on the real slide only: a click's view (runCommandAt) is padded back to its click afterwards.
    const next = b && lists ? dropListClicks(b, kept) : kept
    if (next !== s) same = false
    return next
  })
  return same ? after : { ...after, slides }
}

/** Inside runCommandAt: `lists: false` leaves X1 (dropListClicks) to the run on the real slide. */
type RunOpts = { lists?: boolean }

/**
 * The deck a command would make before the rules judge it (A4c PR 6: the Studio words a refusal from it), or null
 * when the command cannot run at all. Never saved.
 */
export function commandTrial(deck: Deck, id: string, params: unknown): Deck | null {
  if (!isCommandId(id)) return null
  const def = commands[id] as CommandDef<z.ZodType, unknown>
  const parsed = def.params.safeParse(params)
  if (!parsed.success) return null
  try {
    return settled(deck, def.run(deck, parsed.data).deck)
  } catch {
    return null
  }
}

/**
 * Run a command on a deck. Nothing is changed in place: the answer carries the new deck, or the
 * reason nothing was done. `id` and `params` may come from anywhere, so both are checked.
 */
export function runCommand<K extends CommandId>(deck: Deck, id: K, params: ParamsOf<K>): CommandOutcome<ResultOf<K>>
export function runCommand(deck: Deck, id: string, params: unknown, opts?: RunOpts): CommandOutcome<unknown>
export function runCommand(deck: Deck, id: string, params: unknown, opts: RunOpts = {}): CommandOutcome<unknown> {
  if (!isCommandId(id)) return { ok: false, error: `There is no command called "${id}".` }
  const def = commands[id] as CommandDef<z.ZodType, unknown>
  const parsed = def.params.safeParse(params)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    // A limit written as a plain sentence (it ends with a full stop) is said as it is: people meet it by hand too.
    if (issue && /\.$/.test(issue.message)) return { ok: false, error: issue.message }
    return { ok: false, error: `${id}: ${issue ? `${issue.path.join('.') || 'parameters'}: ${issue.message}` : 'the parameters are not right'}` }
  }
  // Spec A4 M10: an animation made by a module changes only through the module.
  const named = parsed.data as { slideId?: unknown; itemId?: unknown; itemIds?: unknown }
  if (/^(motion|triggers|clips)\./.test(id) && (named.itemId !== undefined || Array.isArray(named.itemIds))) {
    const refused = moduleItemRefusal(deck, named.slideId, named.itemId !== undefined ? [named.itemId] : (named.itemIds as unknown[]))
    if (refused) return { ok: false, error: refused }
  }
  try {
    const out = def.run(deck, parsed.data)
    const next = settled(deck, out.deck, opts.lists !== false)
    const problem = deckProblem(next)
    if (problem) return { ok: false, error: /^(motion|beats|triggers|clips|eases)\./.test(id) ? problem : `${id} would break the presentation (${problem}), so nothing was changed.` }
    const added = addedProblem(deck, next) ?? (/^(motion|triggers)\./.test(id) ? newSetProblem(deck, next) : null)
    if (added) return { ok: false, error: added }
    const tooFar = layoutLimitProblem(deck, next) ?? valueLimitProblem(deck, next)
    if (tooFar) return { ok: false, error: tooFar }
    const removed = removedUses(deck, next)
    return { ok: true, deck: next, result: out.result, title: def.title, ...(removed.length > 0 ? { removedUses: removed } : {}) }
  } catch (e) {
    if (e instanceof CommandError || isHtmlCommandError(e)) return { ok: false, error: e.message }
    return { ok: false, error: `${id} failed: ${e instanceof Error ? e.message : String(e)}` }
  }
}

/**
 * Run an `objects.…` command the way the editor does while click `click` of a slide is selected.
 * The command works on the slide as it looks after that click. What it changed is then sorted by
 * editTarget: changes to an object that was already on the slide become what it changes to on that
 * click, the rest belongs to the object on every click, and new objects appear on that click.
 * An edit inside a group changes the group itself, on every click. Commands on another slide, or with
 * Start selected (click 0), run as usual.
 */
export function runCommandAt(deck: Deck, at: { slideId: string; click: number }, id: string, params: unknown): CommandOutcome<unknown> {
  const p = params as { slideId?: unknown; groupId?: unknown } | null
  const slide = deck.slides.find((s) => s.id === at.slideId)
  if (at.click <= 0 || !slide || !id.startsWith('objects.') || p?.slideId !== at.slideId) return runCommand(deck, id, params)
  const out = runCommand({ ...deck, slides: deck.slides.map((s) => (s === slide ? viewAt(slide, at.click) : s)) }, id, params, { lists: false })
  if (!out.ok) return out
  const edited = out.deck.slides.find((s) => s.id === at.slideId)
  if (!edited) return out
  // Settled again on the real slide: uses were written against the click's view inside runCommand.
  const next: Deck = settled(deck, { ...out.deck, slides: out.deck.slides.map((s) => (s === edited ? recordEdits(slide, at.click, edited) : s)) })
  const problem = deckProblem(next)
  if (problem) return { ok: false, error: `${id} would break the presentation (${problem}), so nothing was changed.` }
  const added = addedProblem(deck, next)
  if (added) return { ok: false, error: added }
  return { ...out, deck: next }
}

/**
 * Run a command the way the editor does while a click trigger is shown open on click `click` (spec A3 3.3):
 * `objects.…` commands work on the slide as it looks with the trigger open, and what they change is sorted
 * by recordTriggerEdits. Anything else runs as on that click.
 */
export function runCommandInTrigger(deck: Deck, at: { slideId: string; click: number; triggerId: string }, id: string, params: unknown): CommandOutcome<unknown> {
  const p = params as { slideId?: unknown } | null
  const slide = deck.slides.find((s) => s.id === at.slideId)
  const t = slide ? triggersOf(slide).find((x) => x.id === at.triggerId) : undefined
  if (!slide || !t || !id.startsWith('objects.') || p?.slideId !== at.slideId) return runCommandAt(deck, at, id, params)
  const out = runCommand({ ...deck, slides: deck.slides.map((s) => (s === slide ? viewWithTrigger(slide, at.click, t) : s)) }, id, params, { lists: false })
  if (!out.ok) return out
  const edited = out.deck.slides.find((s) => s.id === at.slideId)
  if (!edited) return out
  const next = settled(deck, { ...out.deck, slides: out.deck.slides.map((s) => (s === edited ? recordTriggerEdits(slide, at.click, t.id, edited) : s)) })
  const problem = deckProblem(next)
  if (problem) return { ok: false, error: `${id} would break the presentation (${problem}), so nothing was changed.` }
  const added = addedProblem(deck, next)
  if (added) return { ok: false, error: added }
  return { ...out, deck: next }
}

/** Every command with its title and the JSON Schema of its parameters, for documentation and tools. */
export function describeCommands(): { id: CommandId; title: string; params: unknown }[] {
  return COMMAND_IDS.map((id) => ({ id, title: commands[id].title, params: z.toJSONSchema(commands[id].params, { io: 'input' }) }))
}

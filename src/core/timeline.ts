// The arithmetic of the timeline drawer (spec A2, section 2): how wide a millisecond is, where the ruler
// has labels, and where a dragged edge comes to rest. Pure, so it can be tested without a window.

import { clipDef, paramOf, type ClipDef, type ClipKind, type ClipParam, type ClipTrack, type MotionLib, type TrackProp, type Value } from './clips'
import { clipLabel } from './motion'
import type { ClipUse } from './schema'

/** The name of what a row animates, such as "Pulse x2" for a pulse that plays twice. */
export function clipTitle(item: ClipUse, lib: MotionLib): string {
  return clipLabel(item, lib)
}

/** How many times in a row an animation plays (Pulse x2 = 2). */
export function timesOf(item: ClipUse, lib: MotionLib): number {
  const def = clipDef(item.clip, lib)
  return def?.repeat ? Math.max(1, Math.round(Number(paramOf(def, item.params, def.repeat.$param)))) : 1
}

/** Can its length be changed? Appear and Disappear take no time. */
export function isTimed(item: ClipUse, lib: MotionLib): boolean {
  const def = clipDef(item.clip, lib)
  return !!def && (def.tracks === 'auto' || def.tracks.length > 0)
}

/** Edges come to rest on multiples of this many milliseconds. */
export const SNAP_MS = 50
/** An edge within this many pixels of another block's start or end goes to it. */
export const SNAP_PX = 6
/** The shortest stretch of time the ruler shows, so that a click of 0.2 s is not blown up over the whole width. */
const MIN_SPAN_MS = 1000

/** The drawer's header, its ruler and one row, in pixels (as in timeline.css). */
const HEAD_PX = 34
const RULER_PX = 24
export const ROW_PX = 26
/** Room under the last row, so that it does not sit on the drawer's edge. */
const PAD_PX = 14
/**
 * How high the drawer is until someone drags its edge: as high as its rows need (three at least), and
 * never over 40% of the room it shares with the slide, so that a click with few animations leaves the slide large.
 */
export function fitHeight(rows: number, room: number): number {
  const need = (n: number): number => HEAD_PX + RULER_PX + n * ROW_PX + PAD_PX
  return Math.round(Math.max(need(3), Math.min(need(rows), room * 0.4)))
}

/** Pixels per millisecond at which a click of `total` ms fits in `width` px, with some room after its end. */
export function fitScale(total: number, width: number): number {
  return Math.max(1, width) / (Math.max(total, MIN_SPAN_MS / 1.25) * 1.25)
}

/** How far apart the ruler's labels are, in milliseconds: 100, 200 or 500 (then 1, 2, 5 s…), at least 56 px apart. */
export function tickStep(pxPerMs: number): number {
  for (let unit = 100; ; unit *= 10) {
    for (const n of [1, 2, 5]) if (n * unit * pxPerMs >= 56) return n * unit
  }
}

/** A ruler label: "0", "0.2", "1.0", "12.5". */
export function tickLabel(ms: number): string {
  return ms === 0 ? '0' : (ms / 1000).toFixed(ms % 1000 === 0 ? 1 : ms % 100 === 0 ? 1 : 2)
}

/** A time in the words of the drawer: "0.62 s". */
export const inSeconds = (ms: number): string => `${(Math.round(ms) / 1000).toFixed(2)} s`

export interface Snapped {
  /** Where the edge comes to rest. */
  ms: number
  /** The other block's edge it went to, for the guide line; null when it only went to the grid, or snapping is off. */
  guide: number | null
}

/**
 * Where an edge dragged to `ms` comes to rest: on another block's start or end when one is within reach,
 * otherwise on the 50 ms grid. With snapping off (Alt) it stays where it is, to the millisecond.
 */
export function snapEdge(ms: number, edges: readonly number[], pxPerMs: number, on: boolean): Snapped {
  const at = Math.max(0, ms)
  if (!on) return { ms: Math.round(at), guide: null }
  let best: number | null = null
  for (const e of edges) if (Math.abs(e - at) * pxPerMs <= SNAP_PX && (best === null || Math.abs(e - at) < Math.abs(best - at))) best = e
  if (best !== null) return { ms: best, guide: best }
  return { ms: Math.round(at / SNAP_MS) * SNAP_MS, guide: null }
}

/**
 * How far a block (or several, dragged together) really moves when dragged by `delta` ms. Its start or
 * its end may go to another block's edge, whichever is nearer; otherwise its start goes to the grid.
 * Nothing starts before the click.
 */
export function snapMove(start: number, length: number, delta: number, edges: readonly number[], pxPerMs: number, on: boolean, earliest = start): { delta: number; guide: number | null } {
  // The earliest block of those dragged may not start before 0.
  const least = -earliest
  const wanted = Math.max(least, delta)
  if (!on) return { delta: Math.round(wanted), guide: null }
  const a = snapEdge(start + wanted, edges, pxPerMs, true)
  const b = length > 0 ? snapEdge(start + length + wanted, edges, pxPerMs, true) : { ms: 0, guide: null }
  const byStart = a.guide !== null ? Math.abs(a.ms - (start + wanted)) : Infinity
  const byEnd = b.guide !== null ? Math.abs(b.ms - (start + length + wanted)) : Infinity
  if (byEnd < byStart && b.ms - length - start >= least) return { delta: b.ms - length - start, guide: b.guide }
  return { delta: Math.max(least, a.ms - start), guide: a.guide }
}

// ---------------------------------------------------------------- inside a clip (spec A2, section 3)

/** What a lane is called in the drawer. */
/** The lane of a clip for a value a plain Change sets (a module part's `set` path). */
export const SET_LANES: Record<string, TrackProp> = { 'layout.x': 'x', 'layout.y': 'y', 'layout.w': 'w', 'layout.h': 'h', rotation: 'rotate', 'props.opacity': 'opacity', 'props.fill': 'fill', 'props.stroke.color': 'stroke', 'props.color': 'color' }

export const LANE_NAMES: Record<TrackProp, string> = {
  x: 'Position X',
  y: 'Position Y',
  w: 'Width',
  h: 'Height',
  scale: 'Size',
  rotate: 'Turn',
  opacity: 'Opacity',
  fill: 'Fill',
  color: 'Text color',
  stroke: 'Outline',
  clip: 'Reveal',
  draw: 'Draw'
}

/**
 * The lanes of the clip an animation plays, as that animation plays them: a lane that belongs to another
 * value of a choice knob (Fly in from the left, while this one comes from the right) is left out.
 * null: the clip works out by itself what changes (a plain Change), so it has no lanes.
 */
export function lanesOf(def: ClipDef, item: ClipUse): ClipTrack[] | null {
  if (def.tracks === 'auto') return null
  return def.tracks.filter((t) => !t.when || paramOf(def, item.params, t.when.param) === t.when.is)
}

const num = (n: number): string => String(Math.round(n * 100) / 100)
const signed = (n: number): string => (n < 0 ? `− ${num(-n)}` : `+ ${num(n)}`)
/** A key's value in plain words: "as on the slide", "start + 40", "110% of the way". */
export function valueWords(v: Value, def: ClipDef): string {
  if (v === '$from') return 'As before'
  if (v === '$to') return 'As on the slide'
  if (typeof v === 'number') return num(v)
  if (typeof v === 'string') return v
  const knob = (name: string): string => def.params.find((p) => p.name === name)?.label ?? name
  if ('$param' in v) return `Knob: ${knob(v.$param)}`
  if ('$mix' in v) return `${num(v.$mix * 100)}% of the way${v.add ? ` ${signed(v.add)}` : ''}`
  if ('scale' in v) return `Start × ${num(v.scale)}`
  const base = v.$to ? 'End' : 'Start'
  if (typeof v.add === 'object') return `${base} ${v.times !== undefined && v.times < 0 ? '−' : '+'} knob ${knob(v.add.$param)}${v.times !== undefined && Math.abs(v.times) !== 1 ? ` × ${num(Math.abs(v.times))}` : ''}`
  return `${base} ${signed(v.add * (v.times ?? 1))}`
}

/**
 * The value a new key gets at moment t of a lane, between the keys around it: halfway between two numbers
 * is their mean, between "start + 40" and "start + 0" it is "start + 20", and in a change between "as
 * before" and "as after" it is that share of the way. Where the two cannot be mixed (a colour, a knob),
 * the new key starts as a copy of the key before it, so that adding it changes nothing.
 */
export function valueBetween(track: ClipTrack, t: number, kind: ClipKind): Value {
  const after = track.keys.findIndex((k) => k.t > t)
  const [a, b] = [track.keys[Math.max(0, after - 1)]!, track.keys[after < 0 ? track.keys.length - 1 : after]!]
  if (after <= 0 || a === b) return a.v
  const f = (t - a.t) / (b.t - a.t)
  const mix = (p: number, q: number): number => Math.round((p + (q - p) * f) * 1000) / 1000
  if (typeof a.v === 'number' && typeof b.v === 'number') return mix(a.v, b.v)
  // An offset from the start or the end, with the token itself as an offset of 0.
  const offset = (v: Value): { base: '$from' | '$to'; add: number } | null => {
    if (v === '$from' || v === '$to') return { base: v, add: 0 }
    if (typeof v === 'object' && 'add' in v && !('$mix' in v) && typeof v.add === 'number') return { base: v.$to ? '$to' : '$from', add: v.add * (v.times ?? 1) }
    return null
  }
  const [oa, ob] = [offset(a.v), offset(b.v)]
  if (oa && ob && oa.base === ob.base) return oa.base === '$to' ? { $to: true, add: mix(oa.add, ob.add) } : { $from: true, add: mix(oa.add, ob.add) }
  // How far along a change: "as before" is 0, "as after" is 1.
  const share = (v: Value): { mix: number; add: number } | null => {
    if (v === '$from') return { mix: 0, add: 0 }
    if (v === '$to') return { mix: 1, add: 0 }
    if (typeof v === 'object' && '$mix' in v) return { mix: v.$mix, add: v.add ?? 0 }
    return null
  }
  const [sa, sb] = [share(a.v), share(b.v)]
  if (kind === 'change' && sa && sb) {
    const add = mix(sa.add, sb.add)
    return { $mix: mix(sa.mix, sb.mix), ...(add !== 0 ? { add } : {}) }
  }
  return a.v
}

/** How far a key may be dragged in time: it stays between its neighbours, a hundredth of the clip away from each. */
export function keyRoom(track: ClipTrack, index: number): { min: number; max: number } {
  const gap = 0.01
  return { min: (track.keys[index - 1]?.t ?? -gap) + gap, max: (track.keys[index + 1]?.t ?? 1 + gap) - gap }
}

/** The ways a key's value can be said in the key panel. */
export type ValueForm = 'from' | 'to' | 'fromAdd' | 'toAdd' | 'mix' | 'scale' | 'number' | 'color' | 'knob' | 'other'
const COLOR_PROPS: readonly TrackProp[] = ['fill', 'color', 'stroke']
const PLACE_PROPS: readonly TrackProp[] = ['x', 'y', 'w', 'h', 'rotate']

/** Which form a value has. A value with a knob in it, or one the panel has no field for, is only shown. */
export function formOf(v: Value, prop: TrackProp): ValueForm {
  if (v === '$from') return 'from'
  if (v === '$to') return 'to'
  if (typeof v === 'number') return 'number'
  if (typeof v === 'string') return COLOR_PROPS.includes(prop) ? 'color' : 'other'
  if ('$param' in v) return 'knob'
  if ('$mix' in v) return 'mix'
  if ('scale' in v) return 'scale'
  if (typeof v.add === 'object') return 'knob'
  return v.$to ? 'toAdd' : 'fromAdd'
}

/** The forms a key of this lane can be given, in the order of the list. Place and size are said relative, so that a clip works on any object. */
export function formsFor(prop: TrackProp, kind: ClipKind): ValueForm[] {
  if (COLOR_PROPS.includes(prop)) return ['from', 'to', 'color']
  if (PLACE_PROPS.includes(prop)) return ['from', 'to', 'fromAdd', 'toAdd', ...(kind === 'change' ? (['mix'] as const) : []), ...(prop === 'w' || prop === 'h' ? (['scale'] as const) : []), 'number']
  if (prop === 'clip') return ['from', 'to']
  return ['number', 'from', 'to']
}

export const FORM_NAMES: Record<ValueForm, string> = {
  from: 'As before',
  to: 'As on the slide',
  fromAdd: 'Before, plus',
  toAdd: 'On the slide, plus',
  mix: 'Part of the way',
  scale: 'Before, times',
  number: 'Exactly',
  color: 'A color',
  knob: 'A knob',
  other: 'Other'
}

/** The number a form carries: the offset, the percentage of the way, the factor, or the value itself. null for forms without one. */
export function amountOf(v: Value): number | null {
  if (typeof v === 'number') return v
  if (typeof v !== 'object') return null
  if ('$mix' in v) return Math.round(v.$mix * 1000) / 10
  if ('scale' in v) return v.scale
  if ('add' in v && typeof v.add === 'number') return v.add * (v.times ?? 1)
  return null
}

/** A value of a form, with its number (or colour). Changing the form keeps the number where it still means something. */
export function valueOfForm(form: ValueForm, amount: number, color: string): Value {
  if (form === 'from') return '$from'
  if (form === 'to') return '$to'
  if (form === 'fromAdd') return { $from: true, add: amount }
  if (form === 'toAdd') return { $to: true, add: amount }
  if (form === 'mix') return { $mix: Math.round(amount * 10) / 1000 }
  if (form === 'scale') return { $from: true, scale: amount }
  if (form === 'color') return color
  return amount
}

/** What a key starts with when its form is changed to one that needs a number or a colour it did not have. */
export function startAmount(form: ValueForm, prop: TrackProp, old: Value): number {
  const had = amountOf(old)
  const fromForm = typeof old === 'object' && ('$mix' in old ? 'mix' : 'scale' in old ? 'scale' : 'add') || 'number'
  // An offset stays an offset (before + 40 to on the slide + 40); other numbers do not carry over.
  if (had !== null && (form === 'fromAdd' || form === 'toAdd') && fromForm === 'add') return had
  if (form === 'mix') return 50
  if (form === 'scale') return 1
  if (form === 'number') return prop === 'opacity' || prop === 'scale' ? 1 : 0
  return 0
}
export const START_KEY_COLOR = '#f5a623'

// ============================================================ a new lane

/** The lanes a "+ Lane" list offers, in its order. Reveal and Draw are left out: their values are not ones a key panel can set. */
const ADDABLE: readonly TrackProp[] = ['x', 'y', 'w', 'h', 'scale', 'rotate', 'opacity', 'fill', 'color', 'stroke']

/**
 * The lanes that can be added to the clip an animation plays: what it does not animate yet. A property that
 * the clip animates only for some choice of a knob (Fly in moves along x from the left, along y from the top)
 * is left out, because a second lane without a choice would play together with that one.
 */
export function lanesToAdd(def: ClipDef): TrackProp[] {
  if (def.tracks === 'auto') return []
  const has = new Set(def.tracks.map((t) => t.prop))
  return ADDABLE.filter((p) => !has.has(p))
}

// ============================================================ choices: lanes that play for one choice of a knob

/** When a lane plays: always, or only for one choice of a choice knob. */
export type LaneWhen = { param: string; is: string } | null
const sameWhen = (a: LaneWhen | undefined, b: LaneWhen | undefined): boolean => (a?.param ?? null) === (b?.param ?? null) && (a?.is ?? null) === (b?.is ?? null)

/** A new choice knob with two choices, with a name no other knob of the clip has. Lanes refer to the name and to the choices' values, which never change; the labels are what people see. */
export function newChoiceKnob(def: ClipDef): ClipParam {
  let name = 'choice'
  for (let n = 2; def.params.some((p) => p.name === name); n++) name = `choice-${n}`
  return { name, label: name === 'choice' ? 'Choice' : `Choice ${name.slice(7)}`, type: 'choice', default: 'a', choices: [{ value: 'a', label: 'First' }, { value: 'b', label: 'Second' }] }
}

/** The knob with one more choice, whose value no other choice of it has. */
export function withChoice(knob: ClipParam): ClipParam {
  const choices = knob.choices ?? []
  let n = choices.length + 1
  while (choices.some((c) => c.value === `c${n}`)) n++
  return { ...knob, choices: [...choices, { value: `c${n}`, label: `Choice ${choices.length + 1}` }] }
}

/**
 * Why a choice of a knob cannot be deleted, or null: lanes play only for it, it is what the knob starts as, or
 * it would be the knob's last but one. (The uses that picked it are counted by the caller, who has the deck.)
 */
export function choiceNeeded(def: ClipDef, knob: ClipParam, value: string): string | null {
  const lanes = def.tracks === 'auto' ? 0 : def.tracks.filter((t) => t.when?.param === knob.name && t.when.is === value).length
  if (lanes > 0) return `${lanes === 1 ? '1 lane plays' : `${lanes} lanes play`} only for it`
  if (knob.default === value) return 'It is what the knob starts as'
  if ((knob.choices ?? []).length <= 2) return 'A choice knob needs two choices'
  return null
}

/**
 * The lanes that can be added beside the ones a property already has for single choices of a knob: one for
 * each choice of that knob that the property has no lane for (Fly in moves along x from the left and from the
 * right: a Position X lane can be added for "From the top").
 */
export function choiceLanesToAdd(def: ClipDef): { prop: TrackProp; when: { param: string; is: string }; label: string }[] {
  if (def.tracks === 'auto') return []
  const tracks = def.tracks
  return ADDABLE.flatMap((prop) => {
    const lanes = tracks.filter((t) => t.prop === prop)
    const knob = def.params.find((p) => p.type === 'choice' && p.name === lanes[0]?.when?.param)
    if (!knob || lanes.some((t) => t.when?.param !== knob.name)) return []
    return (knob.choices ?? []).filter((c) => !lanes.some((t) => t.when?.is === c.value)).map((c) => ({ prop, when: { param: knob.name, is: c.value }, label: `${LANE_NAMES[prop]} · ${c.label}` }))
  })
}

/**
 * When a new lane for a property plays, made for one animation (by recording a move): always, unless the
 * property already has lanes for other choices of a knob. Then it is the lane for this animation's choice,
 * so that it does not play on top of those for an animation with another choice.
 */
export function whenForNewLane(def: ClipDef, item: ClipUse, prop: TrackProp): LaneWhen {
  if (def.tracks === 'auto') return null
  const knob = def.tracks.find((t) => t.prop === prop && t.when)?.when?.param
  return knob === undefined ? null : { param: knob, is: String(paramOf(def, item.params, knob)) }
}

/** What a lane's tag says: "Always", or the choice it plays for. */
export function whenLabel(def: ClipDef, when: LaneWhen | undefined): string {
  if (!when) return 'Always'
  return def.params.find((p) => p.name === when.param)?.choices?.find((c) => c.value === when.is)?.label ?? when.is
}

/**
 * What the tag of a lane offers: "Always", and each choice of each choice knob. A property has either one
 * lane that always plays or lanes for single choices of one knob, never both, because they would play on top
 * of each other. What would break that is left out, and `hidden` says why in one line (or is null).
 */
export function whenOptions(def: ClipDef, track: ClipTrack): { options: { when: LaneWhen; label: string; group: string | null; on: boolean }[]; hidden: string | null } {
  if (def.tracks === 'auto') return { options: [], hidden: null }
  const others = def.tracks.filter((t) => t !== track && t.prop === track.prop)
  const lane = LANE_NAMES[track.prop]
  const options: { when: LaneWhen; label: string; group: string | null; on: boolean }[] = []
  let hidden: string | null = null
  if (others.length === 0) options.push({ when: null, label: 'Always', group: null, on: !track.when })
  else if (others.some((t) => !t.when)) hidden = `${lane} already plays always`
  else hidden = `${lane} has lanes for other choices, so it cannot play always`
  const always = others.some((t) => !t.when)
  // The knob the property's other lanes depend on: this lane can only join them.
  const knobOfOthers = others.find((t) => t.when)?.when?.param ?? null
  for (const p of def.params) {
    if (p.type !== 'choice' || always || (knobOfOthers !== null && knobOfOthers !== p.name)) continue
    for (const c of p.choices ?? []) {
      const when = { param: p.name, is: c.value }
      if (others.some((t) => sameWhen(t.when, when))) continue
      options.push({ when, label: c.label, group: `Only when ${p.label} is`, on: sameWhen(track.when, when) })
    }
  }
  return { options, hidden }
}

/** The clip's lanes with one lane's "when" changed. Throws a plain sentence when that lane does not exist or the new "when" clashes. */
export function withLaneWhen(tracks: ClipTrack[], prop: TrackProp, from: LaneWhen, to: LaneWhen): ClipTrack[] {
  const at = tracks.findIndex((t) => t.prop === prop && sameWhen(t.when, from))
  if (at < 0) throw new Error(`There is no such ${LANE_NAMES[prop]} lane.`)
  if (tracks.some((t, i) => i !== at && t.prop === prop && (!to || !t.when || sameWhen(t.when, to) || t.when.param !== to.param))) throw new Error(`Another ${LANE_NAMES[prop]} lane would play at the same time.`)
  return tracks.map((t, i) => {
    if (i !== at) return t
    const { when: _old, ...rest } = t
    return to ? { ...rest, when: to } : rest
  })
}

/**
 * Every lane of the clip an animation plays, with whether this animation plays it: the lanes of the other
 * choices of a knob are shown too (dimmed), so that all of them can be edited in one place.
 */
export function allLanes(def: ClipDef, item: ClipUse): { track: ClipTrack; plays: boolean }[] | null {
  if (def.tracks === 'auto') return null
  return def.tracks.map((track) => ({ track, plays: !track.when || paramOf(def, item.params, track.when.param) === track.when.is }))
}

/**
 * The key that makes a new lane: one of its two ends, as the object is. The other end is given by the kind,
 * so the lane changes nothing until a key is added in between or a free end is changed.
 */
export function firstKeyOf(kind: ClipKind): { t: number; value: Value } {
  if (kind === 'enter') return { t: 0, value: '$to' }
  if (kind === 'exit') return { t: 1, value: '$from' }
  return { t: 0, value: '$from' }
}

// ============================================================ knobs (spec A2, 3.4)

/** How a value follows a knob: which knob, the form the value has without it, and what an offset is multiplied by. */
export interface KnobUse {
  name: string
  form: 'fromAdd' | 'toAdd' | 'number' | 'color'
  times: number
}

/** The knob a key's value follows, or null. An offset can follow a number knob ("before, plus Height"); a plain value is the knob itself. */
export function knobOf(v: Value, prop: TrackProp): KnobUse | null {
  if (typeof v !== 'object') return null
  if ('$param' in v) return { name: v.$param, form: COLOR_PROPS.includes(prop) ? 'color' : 'number', times: 1 }
  if ('$mix' in v || 'scale' in v) return null
  if (typeof v.add === 'object') return { name: v.add.$param, form: v.$to ? 'toAdd' : 'fromAdd', times: v.times ?? 1 }
  return null
}

/** The value that follows a knob in a form. */
export function knobValue(use: KnobUse): Value {
  if (use.form === 'number' || use.form === 'color') return { $param: use.name }
  return { ...(use.form === 'toAdd' ? { $to: true as const } : { $from: true as const }), add: { $param: use.name }, ...(use.times !== 1 ? { times: use.times } : {}) }
}

/** The knobs of a clip that a value of this form can follow: number knobs for numbers and offsets, colour knobs for colours. */
export function knobsFor(def: ClipDef, form: ValueForm): ClipParam[] {
  const type = form === 'color' ? 'color' : form === 'fromAdd' || form === 'toAdd' || form === 'number' ? 'number' : null
  return type ? def.params.filter((p) => p.type === type) : []
}

/** A new knob for a clip, with a name no other knob of it has. The name is what keys refer to, so it never changes; the label is what people see. */
export function newKnob(def: ClipDef, type: 'number' | 'color'): ClipParam {
  const base = type === 'number' ? 'amount' : 'color'
  let name = base
  for (let n = 2; def.params.some((p) => p.name === name); n++) name = `${base}-${n}`
  const label = (type === 'number' ? 'Amount' : 'Color') + (name === base ? '' : ` ${name.slice(base.length + 1)}`)
  return { name, label, type, default: type === 'number' ? 40 : START_KEY_COLOR }
}

/** How many keys of a clip follow a knob. */
export function usesOfKnob(def: ClipDef, name: string): number {
  if (def.tracks === 'auto') return 0
  return def.tracks.reduce((n, t) => n + t.keys.filter((k) => knobOf(k.v, t.prop)?.name === name).length, 0)
}


// ---------------------------------------------------------------- recording (spec A2, 3.2 and the rule in 1.2)

const tenth = (n: number): number => Math.round(n * 10) / 10
/** How far along a change a lane is at moment t, between the keys around it (0 = as before, 1 = as after). Without a lane: t itself. */
function shareAt(track: ClipTrack | undefined, t: number): number {
  if (!track) return t
  const v = valueBetween(track, t, 'change')
  return v === '$from' ? 0 : v === '$to' ? 1 : typeof v === 'object' && '$mix' in v ? v.$mix : t
}

/**
 * The value of a key that is recorded by moving, resizing or turning the object at the playhead, written
 * relative to the object so that the clip works on another object too:
 * - a clip that brings an object in: the end value plus an offset;
 * - one that takes it away, and an emphasis: the start value plus an offset;
 * - a change: a share of the way from before to after, plus an offset.
 *
 * `offset` is how far the object is, at the playhead, from where the slide draws it without the animation
 * (as it is after the click; for an object that leaves, as it was before), plus how far it was just moved.
 * `travel` is how much the click itself changes the value (after minus before), needed only for a change.
 */
export function recordedValue(kind: ClipKind, track: ClipTrack | undefined, t: number, offset: number, travel = 0): Value {
  if (kind === 'enter') return { $to: true, add: tenth(offset) }
  if (kind === 'exit' || kind === 'emphasis') return { $from: true, add: tenth(offset) }
  const share = Math.round(shareAt(track, t) * 1000) / 1000
  const add = tenth(offset + (1 - share) * travel)
  return { $mix: share, ...(add !== 0 ? { add } : {}) }
}

/** The moment of its clip that the playhead is at, for an animation that starts at `at` and takes `length` ms once: 0..1 in hundredths, or null when the playhead is not inside it. */
export function clipMoment(ms: number, at: number, length: number): number | null {
  if (length <= 0) return null
  const t = Math.round(((ms - at) / length) * 100) / 100
  return t > 0 && t < 1 ? t : null
}

import { EASE_IDS, type SavedEase } from './schema'

/** One of the built-in curves. */
export type EaseId = (typeof EASE_IDS)[number]
/** A curve by reference: a built-in one, the id of a curve saved in the deck, or "cubic-bezier(a,b,c,d)". */
export type EaseRef = string

// Clips: the animations a click can play on an object. The built-in ones are written as data, in the
// shape that clips people make themselves will use later, so that those can simply be opened and changed.

export type ClipKind = 'enter' | 'exit' | 'change' | 'emphasis'

/** The CSS timing function of each easing preset. */
export const EASES: Record<EaseId, { name: string; css: string }> = {
  smooth: { name: 'Smooth', css: 'cubic-bezier(.4,0,.2,1)' },
  slowDown: { name: 'Slow down', css: 'cubic-bezier(0,0,.2,1)' },
  speedUp: { name: 'Speed up', css: 'cubic-bezier(.4,0,1,1)' },
  linear: { name: 'Even', css: 'linear' },
  overshoot: { name: 'Overshoot', css: 'cubic-bezier(.34,1.56,.64,1)' },
  // Falls, then bounces three times, each lower.
  bounce: {
    name: 'Bounce',
    css: 'linear(0, 0.004, 0.016, 0.035, 0.063, 0.098, 0.141 13.6%, 0.25, 0.391, 0.563, 0.765, 1, 0.891 40.9%, 0.848, 0.813, 0.785, 0.766, 0.754, 0.75, 0.754, 0.766, 0.785, 0.813, 0.848, 0.891 68.2%, 1 72.7%, 0.973, 0.953, 0.941, 0.938, 0.941, 0.953, 0.973, 1, 0.988, 0.984, 0.988, 1)'
  },
  hold: { name: 'Jump at the end', css: 'steps(1, end)' }
}

/** What a track animates. Positions and sizes are in slide pixels, rotate in degrees, scale 1 = full size. */
export type TrackProp = 'opacity' | 'x' | 'y' | 'w' | 'h' | 'scale' | 'rotate' | 'clip' | 'draw' | 'fill' | 'color' | 'stroke'

export type ParamRef = { $param: string }
/**
 * A value of a key: a literal, the value before the click ("$from"), the value after it ("$to"),
 * a knob of the clip, or an offset from the value before or after ("fly in from 200 px to the left").
 */
export type Value =
  | number
  | string
  | '$from'
  | '$to'
  | ParamRef
  /** The value before (or after) the click, plus `add` × `times`. */
  | { $from?: true; $to?: true; add: number | ParamRef; times?: number }
  /** The value before the click × `scale`. */
  | { $from: true; scale: number }
  /** `$mix` of the way from the value before to the value after (0 = before, 1 = after, 1.1 = a little past it), plus `add`. */
  | { $mix: number; add?: number }

export interface ClipParam {
  name: string
  label: string
  type: 'number' | 'choice' | 'color' | 'text'
  default: number | string
  min?: number
  max?: number
  choices?: { value: string; label: string }[]
}

export interface ClipTrack {
  prop: TrackProp
  /** Only when a choice knob has this value, such as { param: 'direction', is: 'left' }. */
  when?: { param: string; is: string }
  /** t runs from 0 to 1 over the clip. */
  keys: { t: number; v: Value; ease?: EaseRef }[]
}

export interface ClipDef {
  id: string
  name: string
  kind: ClipKind
  /** Its own length in milliseconds. */
  ms: number
  ease: EaseRef
  params: ClipParam[]
  /** "auto" is the Change clip: one track for every property that differs before and after. */
  tracks: ClipTrack[] | 'auto'
  /** How many times it plays in a row (a knob's name), each taking `ms`. */
  repeat?: ParamRef
  /** Out and back: the curve runs once on each stretch between two keys, so the peak sits in the middle of the time. Every clip plays so now (keyframesFor); the mark is kept for files that have it. */
  easeEachPart?: boolean
  /** A clip saved in the presentation (deck.clips), and what it was copied from. Built-in clips have neither. */
  custom?: true
  from?: string
  /** Made by the HTML importer only, not offered in the list of effects. */
  importOnly?: boolean
  /** Offered in the lists of effects only with the module library on (MODULES_ON, spec A4a/A4b); plays everywhere. */
  withModules?: true
}

/** What is needed to look up clips and curves by name: the presentation's own ones. A Deck is one. */
export interface MotionLib {
  clips: readonly ClipDef[]
  eases: readonly SavedEase[]
}
/** No clips or curves of one's own: only the built-in ones. */
export const NO_LIB: MotionLib = { clips: [], eases: [] }

const DIRECTIONS = [
  { value: 'left', label: 'From the left' },
  { value: 'right', label: 'From the right' },
  { value: 'top', label: 'From the top' },
  { value: 'bottom', label: 'From the bottom' }
]
const OUT_DIRECTIONS = DIRECTIONS.map((d) => ({ value: d.value, label: d.label.replace('From', 'To') }))
const direction = (choices = DIRECTIONS): ClipParam => ({ name: 'direction', label: 'Direction', type: 'choice', default: 'left', choices })
const distance = (d: number, max = 2000): ClipParam => ({ name: 'distance', label: 'Distance', type: 'number', default: d, min: 0, max })
const D: ParamRef = { $param: 'distance' }
const fadeIn: ClipTrack = { prop: 'opacity', keys: [{ t: 0, v: 0 }, { t: 1, v: 1 }] }
const fadeOut: ClipTrack = { prop: 'opacity', keys: [{ t: 0, v: 1 }, { t: 1, v: 0 }] }

/** A track that arrives at the end value from an offset, or leaves the start value towards one, for one direction. */
const fly = (dir: string, out: boolean): ClipTrack => {
  const prop = dir === 'left' || dir === 'right' ? 'x' : 'y'
  const times = dir === 'left' || dir === 'top' ? -1 : 1
  return out
    ? { prop, when: { param: 'direction', is: dir }, keys: [{ t: 0, v: '$from' }, { t: 1, v: { $from: true, add: D, times } }] }
    : { prop, when: { param: 'direction', is: dir }, keys: [{ t: 0, v: { $to: true, add: D, times } }, { t: 1, v: '$to' }] }
}
const SHOWN = 'inset(0 0 0 0)'
const wipe = (dir: string): ClipTrack => ({
  prop: 'clip',
  when: { param: 'direction', is: dir },
  // Coming from the left means the left part shows first: the right side is cut away at the start.
  keys: [{ t: 0, v: dir === 'left' ? 'inset(0 100% 0 0)' : dir === 'right' ? 'inset(0 0 0 100%)' : dir === 'top' ? 'inset(0 0 100% 0)' : 'inset(100% 0 0 0)' }, { t: 1, v: SHOWN }]
})

export const CLIPS: ClipDef[] = [
  // ---- enter
  { id: 'appear', name: 'Appear', kind: 'enter', ms: 0, ease: 'linear', params: [], tracks: [] },
  { id: 'fade-in', name: 'Fade in', kind: 'enter', ms: 500, ease: 'smooth', params: [], tracks: [fadeIn] },
  { id: 'fly-in', name: 'Fly in', kind: 'enter', ms: 500, ease: 'slowDown', params: [direction(), distance(200)], tracks: [...DIRECTIONS.map((d) => fly(d.value, false)), fadeIn] },
  { id: 'zoom-in', name: 'Zoom in', kind: 'enter', ms: 500, ease: 'slowDown', params: [], tracks: [{ prop: 'scale', keys: [{ t: 0, v: 0.6 }, { t: 1, v: 1 }] }, fadeIn] },
  { id: 'wipe-in', name: 'Wipe in', kind: 'enter', ms: 500, ease: 'smooth', params: [direction()], tracks: DIRECTIONS.map((d) => wipe(d.value)) },
  // Spec A4a: two enters in one clip each. Offered with the module library (withModules), played everywhere.
  { id: 'rise-in', name: 'Rise in', kind: 'enter', ms: 500, ease: 'slowDown', params: [distance(40, 400)], tracks: [{ prop: 'y', keys: [{ t: 0, v: { $to: true, add: D } }, { t: 1, v: '$to' }] }, fadeIn], withModules: true },
  {
    id: 'pop-in',
    name: 'Pop in',
    kind: 'enter',
    ms: 450,
    ease: 'smooth',
    params: [{ name: 'amount', label: 'Overshoot', type: 'number', default: 1.08, min: 1, max: 1.5 }],
    tracks: [
      { prop: 'scale', keys: [{ t: 0, v: 0.6 }, { t: 0.7, v: { $param: 'amount' } }, { t: 1, v: 1 }] },
      { prop: 'opacity', keys: [{ t: 0, v: 0 }, { t: 0.4, v: 1 }, { t: 1, v: 1 }] }
    ],
    withModules: true
  },
  // Lines and shape outlines are drawn along their length. Objects without an outline fade in.
  { id: 'draw', name: 'Draw', kind: 'enter', ms: 500, ease: 'smooth', params: [], tracks: [{ prop: 'draw', keys: [{ t: 0, v: 1 }, { t: 1, v: 0 }] }] },
  // ---- exit
  { id: 'disappear', name: 'Disappear', kind: 'exit', ms: 0, ease: 'linear', params: [], tracks: [] },
  { id: 'fade-out', name: 'Fade out', kind: 'exit', ms: 500, ease: 'smooth', params: [], tracks: [fadeOut] },
  { id: 'fly-out', name: 'Fly out', kind: 'exit', ms: 500, ease: 'speedUp', params: [direction(OUT_DIRECTIONS), distance(200)], tracks: [...DIRECTIONS.map((d) => fly(d.value, true)), fadeOut] },
  { id: 'zoom-out', name: 'Zoom out', kind: 'exit', ms: 500, ease: 'speedUp', params: [], tracks: [{ prop: 'scale', keys: [{ t: 0, v: 1 }, { t: 1, v: 0.6 }] }, fadeOut] },
  // ---- change
  { id: 'change', name: 'Change', kind: 'change', ms: 600, ease: 'smooth', params: [], tracks: 'auto' },
  // Spec I 8: an imported element's classes change on a click. Nothing is animated by SciStage: the deck's own
  // CSS transitions play when the classes change. The knobs are class names separated by spaces.
  {
    id: 'classes',
    name: 'Style change',
    kind: 'change',
    ms: 0,
    ease: 'linear',
    params: [
      { name: 'add', label: 'Adds class', type: 'text', default: '' },
      { name: 'remove', label: 'Removes class', type: 'text', default: '' }
    ],
    tracks: [],
    importOnly: true
  },
  // ---- emphasis
  {
    id: 'pulse',
    name: 'Pulse',
    kind: 'emphasis',
    ms: 500,
    ease: 'smooth',
    params: [{ name: 'count', label: 'Times', type: 'number', default: 1, min: 1, max: 3 }],
    tracks: [{ prop: 'scale', keys: [{ t: 0, v: 1 }, { t: 0.5, v: 1.08 }, { t: 1, v: 1 }] }],
    repeat: { $param: 'count' },
    easeEachPart: true
  },
  {
    id: 'flash-color',
    name: 'Flash color',
    kind: 'emphasis',
    ms: 500,
    ease: 'smooth',
    params: [{ name: 'color', label: 'Color', type: 'color', default: 'theme:accent3' }],
    // Whichever of these the object has: a shape's fill, text's colour, a line's colour.
    tracks: (['fill', 'color', 'stroke'] as const).map((prop) => ({ prop, keys: [{ t: 0, v: '$from' }, { t: 0.5, v: { $param: 'color' } }, { t: 1, v: '$from' }] })),
    easeEachPart: true
  },
  {
    id: 'spin',
    name: 'Spin',
    kind: 'emphasis',
    ms: 500,
    ease: 'smooth',
    params: [{ name: 'direction', label: 'Direction', type: 'choice', default: 'cw', choices: [{ value: 'cw', label: 'Clockwise' }, { value: 'ccw', label: 'Counterclockwise' }] }],
    tracks: [
      { prop: 'rotate', when: { param: 'direction', is: 'cw' }, keys: [{ t: 0, v: '$from' }, { t: 1, v: { $from: true, add: 360 } }] },
      { prop: 'rotate', when: { param: 'direction', is: 'ccw' }, keys: [{ t: 0, v: '$from' }, { t: 1, v: { $from: true, add: -360 } }] }
    ]
  },
  {
    id: 'shake',
    name: 'Shake',
    kind: 'emphasis',
    ms: 500,
    ease: 'linear',
    params: [distance(10, 200)],
    tracks: [{ prop: 'x', keys: [0, 1, -1, 1, -1, 0].map((times, i) => ({ t: i / 5, v: times === 0 ? ('$from' as const) : { $from: true as const, add: D, times } })) }]
  }
]

/** A clip by id: one of the presentation's own first, then the built-in ones. */
export const clipDef = (id: string, lib: MotionLib): ClipDef | null => lib.clips.find((c) => c.id === id) ?? CLIPS.find((c) => c.id === id) ?? null
/**
 * What kind of animation a clip id stands for, without the presentation: built-in clips are known, and the
 * id of a clip of one's own starts with "c-<kind>-". So the rules about clicks (when is an object there?)
 * need only the slide.
 */
export const clipKind = (id: string): ClipKind | null => CLIPS.find((c) => c.id === id)?.kind ?? ((/^c-(enter|exit|change|emphasis)-/.exec(id)?.[1] as ClipKind | undefined) ?? null)

const BEZIER = /^cubic-bezier\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)$/
/** The four numbers of "cubic-bezier(a,b,c,d)", or null when the text is not one that CSS accepts (a and c within 0..1). */
export function bezierOf(text: string): [number, number, number, number] | null {
  const m = BEZIER.exec(text.trim())
  if (!m) return null
  const n = m.slice(1, 5).map(Number) as [number, number, number, number]
  return n.every(Number.isFinite) && n[0] >= 0 && n[0] <= 1 && n[2] >= 0 && n[2] <= 1 ? n : null
}
const isPreset = (ease: string): ease is EaseId => (EASE_IDS as readonly string[]).includes(ease)
/** Is this a curve that can be played: a built-in one, one saved in the presentation, or a cubic-bezier? */
export const easeKnown = (ease: EaseRef, lib: MotionLib): boolean => isPreset(ease) || lib.eases.some((e) => e.id === ease) || bezierOf(ease) !== null
/** y of the cubic Bezier through (0,0), (a,b), (c,d), (1,1) at x: the progress of a curve at a moment of its time. */
export function bezierAt([a, b, c, d]: readonly [number, number, number, number], x: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  const xOf = (s: number): number => 3 * (1 - s) * (1 - s) * s * a + 3 * (1 - s) * s * s * c + s * s * s
  // x grows with s (a and c are within 0..1), so halving finds s.
  let [lo, hi] = [0, 1]
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    if (xOf(mid) < x) lo = mid
    else hi = mid
  }
  const s = (lo + hi) / 2
  return 3 * (1 - s) * (1 - s) * s * b + 3 * (1 - s) * s * s * d + s * s * s
}
/** How far a curve has come (0 to 1, past either for an overshoot) when `t` of its time (0 to 1) has passed. */
export function easeAt(ease: EaseRef, lib: MotionLib, t: number): number {
  const css = easeCss(ease, lib)
  if (css === 'linear') return Math.min(1, Math.max(0, t))
  const bezier = bezierOf(css)
  if (bezier) return bezierAt(bezier, t)
  if (css.startsWith('steps(')) return t >= 1 ? 1 : 0
  if (css.startsWith('linear(')) {
    // "linear(0, 0.004, 0.141 13.6%, …)": values at even steps between the ones that say where they are.
    const stops = css.slice(7, -1).split(',').map((part) => part.trim().split(/\s+/))
    const value = stops.map((p) => Number(p[0]))
    const where: (number | null)[] = stops.map((p, i) => (p[1] ? parseFloat(p[1]) / 100 : i === 0 ? 0 : i === stops.length - 1 ? 1 : null))
    for (let i = 0; i < where.length; i++) {
      if (where[i] !== null) continue
      const next = where.findIndex((w, j) => j > i && w !== null)
      const [p, q] = [where[i - 1]!, where[next]!]
      for (let k = i; k < next; k++) where[k] = p + ((q - p) * (k - i + 1)) / (next - i + 1)
    }
    const x = Math.min(1, Math.max(0, t))
    const at = where.findIndex((w) => w! >= x)
    if (at <= 0) return value[0]!
    const [p, q] = [where[at - 1]!, where[at]!]
    return q === p ? value[at]! : value[at - 1]! + ((value[at]! - value[at - 1]!) * (x - p)) / (q - p)
  }
  return t
}
/** The CSS timing function of a curve. A curve that no longer exists plays as Smooth. */
export function easeCss(ease: EaseRef, lib: MotionLib): string {
  if (isPreset(ease)) return EASES[ease].css
  const saved = lib.eases.find((e) => e.id === ease)
  if (saved) return `cubic-bezier(${saved.bezier.join(',')})`
  const b = bezierOf(ease)
  return b ? `cubic-bezier(${b.join(',')})` : EASES.smooth.css
}
/** What a curve is called in the app. */
export function easeName(ease: EaseRef, lib: MotionLib): string {
  if (isPreset(ease)) return EASES[ease].name
  return lib.eases.find((e) => e.id === ease)?.name ?? (bezierOf(ease) ? 'Custom curve' : 'Smooth')
}
/** A knob's value for one use of a clip: the one given if it is of the right kind and in range, otherwise the clip's own. */
export function paramOf(def: ClipDef, params: Record<string, number | string | boolean> | undefined, name: string): number | string {
  const p = def.params.find((x) => x.name === name)
  if (!p) return 0
  const v = params?.[name]
  if (p.type === 'number') return typeof v === 'number' && Number.isFinite(v) ? Math.min(p.max ?? Infinity, Math.max(p.min ?? -Infinity, v)) : p.default
  if (p.type === 'choice') return typeof v === 'string' && p.choices!.some((c) => c.value === v) ? v : p.default
  if (p.type === 'text') return typeof v === 'string' ? v : p.default
  return typeof v === 'string' && v !== '' ? v : p.default
}

import { CLIPS, clipDef, easeKnown, type ClipDef, type ClipKind, type ClipTrack, type MotionLib, type TrackProp, type Value } from './clips'
import { sameValue } from './paths'
import type { CustomClip, Deck } from './schema'

// Clips people make themselves (spec A2): copying, the keys that must stay as they are, and who uses what.
// Pure functions of the deck, used by the commands; the timeline and an AI go through those.

/** What a property is when nothing animates it, for the properties that are the same on every object. */
const REST: Partial<Record<TrackProp, number | string>> = { opacity: 1, scale: 1, clip: 'inset(0 0 0 0)', draw: 0 }

/**
 * Which ends of a clip's tracks are fixed, by kind: an object that comes in ends as it is on the slide, one
 * that leaves starts as it is, a change goes from before to after, and an emphasis starts and ends as the
 * object is. So what the slide looks like after a click never depends on the keys in between.
 */
export function lockedEnds(kind: ClipKind): { first: '$from' | null; last: '$from' | '$to' | null } {
  if (kind === 'enter') return { first: null, last: '$to' }
  if (kind === 'exit') return { first: '$from', last: null }
  if (kind === 'change') return { first: '$from', last: '$to' }
  return { first: '$from', last: '$from' }
}

/** Is this value the object as it is: the token itself, the property's fixed rest value, or (for a turn) whole turns more? */
function isRest(v: Value, prop: TrackProp, token: '$from' | '$to'): boolean {
  if (v === token) return true
  if (REST[prop] !== undefined && v === REST[prop]) return true
  if (prop === 'rotate' && typeof v === 'object' && 'add' in v && !('$mix' in v) && typeof v.add === 'number' && (token === '$from' ? v.$from === true : v.$to === true)) return (v.add * (v.times ?? 1)) % 360 === 0
  return false
}

/** Is the key at this end of a track one that cannot be changed or removed? */
export function isLockedKey(kind: ClipKind, track: ClipTrack, index: number): boolean {
  const ends = lockedEnds(kind)
  return (index === 0 && ends.first !== null) || (index === track.keys.length - 1 && ends.last !== null)
}

/** What is wrong with a clip of one's own, in plain words, or null. */
export function clipProblem(def: ClipDef, lib: MotionLib): string | null {
  if (!easeKnown(def.ease, lib)) return `The clip "${def.name}" uses a curve that does not exist ("${def.ease}").`
  if (def.repeat && !def.params.some((p) => p.name === def.repeat!.$param && p.type === 'number')) return `The clip "${def.name}" repeats by a knob it does not have ("${def.repeat.$param}").`
  if (def.tracks === 'auto') return null
  const ends = lockedEnds(def.kind)
  const knob = (name: string): boolean => def.params.some((p) => p.name === name)
  for (const t of def.tracks) {
    const what = `The ${t.prop} lane of "${def.name}"`
    if (t.when && !knob(t.when.param)) return `${what} depends on a knob the clip does not have ("${t.when.param}").`
    if (t.keys.length < 2 || t.keys[0]!.t !== 0 || t.keys.at(-1)!.t !== 1) return `${what} needs a key at the start (t 0) and one at the end (t 1).`
    for (let i = 1; i < t.keys.length; i++) if (t.keys[i]!.t <= t.keys[i - 1]!.t) return `${what} has two keys at the same moment, or keys out of order.`
    if (ends.first && !isRest(t.keys[0]!.v, t.prop, ends.first)) return `${what} must start as the object is ("$from"): ${def.kind === 'exit' ? 'an object that leaves starts from where it is' : def.kind === 'change' ? 'a change starts from how the object was' : 'an emphasis starts and ends as the object is'}.`
    if (ends.last && !isRest(t.keys.at(-1)!.v, t.prop, ends.last)) return `${what} must end as the object is ("${ends.last}"): ${def.kind === 'enter' ? 'an object that comes in ends where it is on the slide' : def.kind === 'change' ? 'a change ends at how the object is after the click' : 'an emphasis starts and ends as the object is'}.`
    for (const k of t.keys) {
      if (k.ease !== undefined && !easeKnown(k.ease, lib)) return `${what} uses a curve that does not exist ("${k.ease}").`
      const v = k.v
      const named = typeof v === 'object' ? ('$param' in v ? v.$param : 'add' in v && typeof v.add === 'object' ? v.add.$param : null) : null
      if (named !== null && !knob(named)) return `${what} uses a knob the clip does not have ("${named}").`
    }
  }
  return null
}

/** An id for a new clip of this kind that the deck does not use yet: c-enter-1, c-enter-2… */
export function freeClipId(deck: Deck, kind: ClipKind): string {
  for (let n = 1; ; n++) {
    const id = `c-${kind}-${n}`
    if (!deck.clips.some((c) => c.id === id)) return id
  }
}

/** A name the deck's clips do not have yet: "Fly in (mine)", "Fly in (mine) 2"… */
/**
 * A clip name as names are compared (A4c PR 6): trimmed, case ignored, so "Glide" and " glide" are the same name.
 * Only new names and renames are compared; names already in a file are never refused.
 */
export function clipNameKey(name: string): string {
  return name.trim().toLowerCase()
}

function freeName(deck: Deck, wanted: string): string {
  const taken = new Set([...deck.clips.map((c) => c.name), ...CLIPS.map((c) => c.name)].map(clipNameKey))
  if (!taken.has(clipNameKey(wanted))) return wanted
  for (let n = 2; ; n++) if (!taken.has(clipNameKey(`${wanted} ${n}`))) return `${wanted} ${n}`
}

/** Whether another animation, built in or of one's own, already has this name, trimmed and with case ignored. */
export function clipNameTaken(deck: Deck, name: string, exceptId?: string): boolean {
  const key = clipNameKey(name)
  return CLIPS.some((c) => clipNameKey(c.name) === key) || deck.clips.some((c) => c.id !== exceptId && clipNameKey(c.name) === key)
}

/** A new clip of one's own: a copy of a built-in clip or of another clip, or an empty one of a kind. */
export function newClip(deck: Deck, from: ClipDef | null, kind: ClipKind, name: string | undefined): CustomClip {
  if (!from) return { id: freeClipId(deck, kind), name: freeName(deck, name ?? 'My clip'), kind, ms: 500, ease: 'smooth', params: [], tracks: [], custom: true }
  const copy = structuredClone({ ...from }) as ClipDef
  return {
    id: freeClipId(deck, from.kind),
    name: freeName(deck, name ?? (from.custom ? `${from.name} copy` : `${from.name} (mine)`)),
    kind: from.kind,
    ms: copy.ms,
    ease: copy.ease,
    params: copy.params,
    tracks: copy.tracks,
    ...(copy.repeat ? { repeat: copy.repeat } : {}),
    ...(copy.easeEachPart ? { easeEachPart: true } : {}),
    from: from.id,
    custom: true
  } as CustomClip
}

export interface ClipUseAt {
  slide: number
  slideId: string
  /** The click it plays on; 0 for a trigger (spec A3: when the slide opens, or an object is clicked). */
  click: number
  itemId: string
}
/** Every animation in the deck that plays this clip, with its slide (1 = the first) and click. */
export function usesOfClip(deck: Deck, clipId: string): ClipUseAt[] {
  return deck.slides.flatMap((s, i) => [
    ...s.beats.flatMap((b, j) => b.items.filter((x) => x.clip === clipId).map((x) => ({ slide: i + 1, slideId: s.id, click: j + 1, itemId: x.id }))),
    ...(s.triggers ?? []).flatMap((t) => t.items.filter((x) => x.clip === clipId).map((x) => ({ slide: i + 1, slideId: s.id, click: 0, itemId: x.id })))
  ])
}
/** "Used 4 times · on slides 3, 5, 9", or "Not used yet". */
export function usesInWords(uses: ClipUseAt[]): string {
  if (uses.length === 0) return 'Not used yet'
  const slides = [...new Set(uses.map((u) => u.slide))]
  return `Used ${uses.length === 1 ? 'once' : `${uses.length} times`} · on slide${slides.length === 1 ? '' : 's'} ${slides.join(', ')}`
}

/** How many times a saved curve is used: by animations, by clips, and by keys inside clips. */
export function usesOfEase(deck: Deck, easeId: string): number {
  const inUses = deck.slides.flatMap((s) => [...s.beats.flatMap((b) => b.items), ...(s.triggers ?? []).flatMap((t) => t.items)]).filter((i) => i.ease === easeId).length
  const inClips = deck.clips.filter((c) => c.ease === easeId).length
  const inKeys = deck.clips.flatMap((c) => (c.tracks === 'auto' ? [] : c.tracks.flatMap((t) => t.keys))).filter((k) => k.ease === easeId).length
  return inUses + inClips + inKeys
}

/** The keys a new lane starts with, so that its ends are what the kind asks for. */
function endKeys(kind: ClipKind): ClipTrack['keys'] {
  const ends = lockedEnds(kind)
  // An end that is free starts out as the fixed one: the lane then does nothing until a key is changed.
  const first = ends.first ?? ends.last!
  const last = ends.last ?? ends.first!
  return [{ t: 0, v: first }, { t: 1, v: last }]
}

const SAME_T = 1e-6
/**
 * The clip with a key set at moment t (0..1) of a property's lane: a new key, or the one already there
 * with a new value or curve. A lane the clip did not have is added with its two end keys. Throws a plain
 * sentence when the key is one of the fixed ends and its value would change.
 */
export function withKey(def: CustomClip, prop: TrackProp, t: number, patch: { value?: Value; ease?: string | null }, when?: { param: string; is: string }): CustomClip {
  if (def.tracks === 'auto') throw new Error(`"${def.name}" works out by itself what changes (it has no lanes of its own yet).`)
  const same = (x: ClipTrack): boolean => x.prop === prop && sameValue(x.when ?? null, when ?? null)
  const tracks: ClipTrack[] = def.tracks.some(same) ? def.tracks : [...def.tracks, { prop, ...(when ? { when } : {}), keys: endKeys(def.kind) }]
  return {
    ...def,
    tracks: tracks.map((track) => {
      if (!same(track)) return track
      const at = track.keys.findIndex((k) => Math.abs(k.t - t) < SAME_T)
      const old = at >= 0 ? track.keys[at]! : null
      if (old && patch.value !== undefined && isLockedKey(def.kind, track, at) && !sameValue(old.v, patch.value)) {
        throw new Error(`The ${at === 0 ? 'first' : 'last'} key of a lane of ${def.kind === 'enter' ? 'a clip that brings an object in' : def.kind === 'exit' ? 'a clip that takes an object away' : def.kind === 'change' ? 'a change' : 'an emphasis'} is fixed: it is the object as it is on the slide. Add a key next to it instead.`)
      }
      if (!old && patch.value === undefined) throw new Error(`There is no key at ${t} in that lane yet, so it needs a value.`)
      const key = { t: old ? old.t : t, v: patch.value ?? old!.v, ...(patch.ease === null ? {} : patch.ease !== undefined ? { ease: patch.ease } : old?.ease !== undefined ? { ease: old.ease } : {}) }
      const keys = old ? track.keys.map((k, i) => (i === at ? key : k)) : [...track.keys, key].sort((p, q) => p.t - q.t)
      return { ...track, keys }
    })
  }
}

/** The clip without the key at moment t of a lane. The two end keys of a lane stay. */
export function withoutKey(def: CustomClip, prop: TrackProp, t: number, when?: { param: string; is: string }): CustomClip {
  if (def.tracks === 'auto') throw new Error(`"${def.name}" has no lanes of its own.`)
  const track = def.tracks.find((x) => x.prop === prop && sameValue(x.when ?? null, when ?? null))
  const at = track ? track.keys.findIndex((k) => Math.abs(k.t - t) < SAME_T) : -1
  if (!track || at < 0) throw new Error(`There is no key at ${t} in the ${prop} lane of "${def.name}".`)
  if (at === 0 || at === track.keys.length - 1) throw new Error('The first and last key of a lane cannot be removed. To drop the whole lane, change the clip\'s tracks with clips.update.')
  return { ...def, tracks: def.tracks.map((x) => (x === track ? { ...x, keys: x.keys.filter((_, i) => i !== at) } : x)) }
}

/** The clip a use plays, when it is one of the deck's own. */
export const customClip = (deck: Deck, id: string): CustomClip | null => deck.clips.find((c) => c.id === id) ?? null
export { clipDef }

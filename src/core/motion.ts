import { clipDef, clipKind, easeCss, easeKnown, paramOf, type ClipDef, type ClipKind, type ClipTrack, type MotionLib, type TrackProp, type Value } from './clips'
import { boundsOf, rotationOf, setBounds } from './geometry'
import { getPath, sameValue, setPath } from './paths'
import { allIds, type Beat, type ClipUse, type Component, type Slide } from './schema'

// Clicks. A slide's beats say what happens on each click: beats[0] is click 1. Everything here is a
// pure function of the slide, so the editor, the show, thumbnails, PDF and an AI all read the same thing.
// Click 0 is "Start": the slide as it opens.

type Found = { beat: number; index: number; item: ClipUse }

/** Every item with the click it is on (1 = first click). */
function itemsOf(slide: Slide): Found[] {
  return slide.beats.flatMap((b, i) => b.items.map((item, index) => ({ beat: i + 1, index, item })))
}
const kindOf = (item: ClipUse): ClipKind | null => clipKind(item.clip)

/** An object anywhere on the slide, inside groups too (spec I 8: imported objects are animated at any depth). */
export function findObject(components: Component[], id: string): Component | null {
  for (const c of components) {
    if (c.id === id) return c
    if (c.type === 'group') {
      const f = findObject(c.children, id)
      if (f) return f
    }
  }
  return null
}
/** The group an object sits in, or null for a top-level object. */
export function parentOf(components: Component[], id: string, parent: Component | null = null): Component | null | undefined {
  for (const c of components) {
    if (c.id === id) return parent
    if (c.type === 'group') {
      const f = parentOf(c.children, id, c)
      if (f !== undefined) return f
    }
  }
  return undefined
}

/** What a click may animate: the top-level objects, and the objects inside groups that the page of an imported slide draws. */
export function targetsOf(slide: Slide): Set<string> {
  const out = new Set(slide.components.map((c) => c.id))
  const walk = (cs: Component[]): void => {
    for (const c of cs) {
      if (c.type !== 'group') continue
      for (const k of c.children) if (drawnByPage(k)) out.add(k.id)
      walk(c.children)
    }
  }
  walk(slide.components.filter((c) => drawnByPage(c)))
  return out
}

/**
 * What an animation is called in the editor, such as "Pulse x2", or "Style change (open)" for an imported
 * element whose classes change (spec I 8): the classes it gains, else "no longer …" for the ones it loses.
 */
export function clipLabel(item: ClipUse, lib: MotionLib): string {
  const def = clipDef(item.clip, lib)
  if (!def) return item.clip
  if (item.clip === 'classes') {
    const add = classList(item.params?.['add'])
    const remove = classList(item.params?.['remove'])
    const what = add.length > 0 ? add.join(', ') : remove.length > 0 ? `no longer ${remove.join(', ')}` : ''
    return what ? `${def.name} (${what})` : def.name
  }
  const times = def.repeat ? Number(paramOf(def, item.params, def.repeat.$param)) : 1
  return times > 1 ? `${def.name} x${times}` : def.name
}

/** Class names as a list, from a classes clip's knob ("on big"). */
const classList = (v: unknown): string[] => (typeof v === 'string' ? v.split(/\s+/).filter(Boolean) : [])

/** The click on which an object appears. 0 = it is there when the slide opens. */
export function appearsOn(slide: Slide, id: string): number {
  return itemsOf(slide).find((f) => f.item.target === id && kindOf(f.item) === 'enter')?.beat ?? 0
}
/** The click on which an object leaves, or null when it stays. */
export function leavesOn(slide: Slide, id: string): number | null {
  return itemsOf(slide).find((f) => f.item.target === id && kindOf(f.item) === 'exit')?.beat ?? null
}
/** The clicks, after the one it appears on, on which an object changes. */
export function changesOn(slide: Slide, id: string): number[] {
  return [...new Set(itemsOf(slide).filter((f) => f.item.target === id && kindOf(f.item) === 'change').map((f) => f.beat))]
}

/** A text box that shows its paragraphs one by one uses one click per paragraph, starting on the click it appears. */
function paragraphClicks(slide: Slide, c: Component): number {
  if (c.type !== 'text' || c.props.reveal !== 'paragraphs' || c.props.content.length === 0) return 0
  return appearsOn(slide, c.id) + c.props.content.length - 1
}

/** How many clicks the slide takes (0 when everything shows at once). */
export function clickCount(slide: Slide): number {
  return Math.max(slide.beats.length, ...slide.components.map((c) => paragraphClicks(slide, c)))
}

/** Is the object on the slide after click s? */
export function isVisibleAt(slide: Slide, id: string, s: number): boolean {
  const out = leavesOn(slide, id)
  return appearsOn(slide, id) <= s && (out === null || out > s)
}

/**
 * One object after click s, with every change up to that click applied. Does not look at whether it is visible.
 * `whole` keeps all the paragraphs of a text box that shows them one by one (the editor works on the whole text).
 */
function changedAt(slide: Slide, c: Component, s: number, whole = false): Component {
  let out = c
  for (const f of itemsOf(slide)) {
    if (f.beat > s || f.item.target !== c.id || kindOf(f.item) !== 'change') continue
    if (f.item.clip === 'classes' && out.html) {
      // An imported element's classes from this click on (spec I 8); the deck's CSS draws the difference.
      const add = classList(f.item.params?.['add'])
      const remove = new Set(classList(f.item.params?.['remove']))
      const classes = [...(out.html.classes ?? []).filter((x) => !remove.has(x) && !add.includes(x)), ...add]
      out = { ...out, html: { ...out.html, classes } } as Component
      continue
    }
    if (!f.item.set) continue
    for (const [path, value] of Object.entries(f.item.set)) out = setPath(out, path, value) ?? out
  }
  // What is inside a group changes on its own clicks too.
  if (out.type === 'group' && out.children.some((k) => k.type === 'group' || itemsOf(slide).some((f) => f.item.target === k.id))) {
    out = { ...out, children: out.children.map((k) => changedAt(slide, k, s, whole)) } as Component
  }
  if (!whole && out.type === 'text' && out.props.reveal === 'paragraphs') {
    const shown = Math.max(0, s - appearsOn(slide, c.id) + 1)
    if (shown < out.props.content.length) out = { ...out, props: { ...out.props, content: out.props.content.slice(0, shown) } }
  }
  return out
}

/** The objects as they look after click s (0 = when the slide opens). Objects that are not there are left out. */
export function stateAt(slide: Slide, s: number): Component[] {
  return slide.components.filter((c) => isVisibleAt(slide, c.id, s)).map((c) => changedAt(slide, c, s))
}
/** One object as it looks after click s, whether or not it is visible then. Null when the slide has no such object. */
export function objectAt(slide: Slide, id: string, s: number): Component | null {
  const c = findObject(slide.components, id)
  return c ? changedAt(slide, c, s) : null
}

/**
 * What an item of click `step` plays from and to: the object before the click (null when it is not on the slide
 * then) and after it (null when it is not on the slide after). A change plays only its own set from there, as in a
 * trigger (spec A4, decisions after the builder's review, 2): two changes of one object on one click each move what
 * they set, not the whole click's difference.
 */
export function clickEnds(slide: Slide, step: number, item: ClipUse): { from: Component | null; to: Component | null } {
  const from = isVisibleAt(slide, item.target, step - 1) ? objectAt(slide, item.target, step - 1) : null
  const after = isVisibleAt(slide, item.target, step) ? objectAt(slide, item.target, step) : null
  return { from, to: from && after ? (changedBy(from, item) ?? after) : after }
}

/** A change item's own set applied to the object as it was before (null when the item is not a change with a set). */
export function changedBy(before: Component, item: ClipUse): Component | null {
  if (kindOf(item) !== 'change' || item.clip === 'classes' || !item.set) return null
  return Object.entries(item.set).reduce<Component>((o, [p, v]) => setPath(o, p, v) ?? o, before)
}

/**
 * The slide as the editor shows it while click s is selected: every object as it is after that click,
 * with its whole text, including the objects that are not on the slide then (the editor draws those as ghosts).
 */
export function viewAt(slide: Slide, s: number): Slide {
  if (s <= 0) return slide
  return { ...slide, components: slide.components.map((c) => changedAt(slide, c, s, true)) }
}

/**
 * What the small badges on an object say: the click it appears on (0 = with the slide), the last click
 * on which it then changes or leaves (null when it does neither), and the same in words.
 */
export function badgeOf(slide: Slide, id: string): { appears: number; later: number | null; title: string } | null {
  const appears = appearsOn(slide, id)
  const changes = changesOn(slide, id)
  const leaves = leavesOn(slide, id)
  if (appears === 0 && changes.length === 0 && leaves === null) return null
  const words = [
    appears > 0 ? `Appears on click ${appears}` : '',
    changes.length > 0 ? `Changes on click ${changes.join(', ')}` : '',
    leaves !== null ? `Leaves on click ${leaves}` : ''
  ].filter((w) => w !== '')
  return { appears, later: leaves ?? changes.at(-1) ?? null, title: words.join('. ') }
}

// ---- rules ---------------------------------------------------------------------

/**
 * What is wrong with a slide's clicks, in plain words, or null when all is well:
 * an object appears at most once and leaves at most once, appears before it leaves,
 * and changes or is emphasised only on clicks where it is on the slide.
 */
export function motionProblem(slide: Slide, lib: MotionLib): string | null {
  // Top-level objects, and objects of an imported HTML slide at any depth (spec I 8, option a): the page
  // draws those in place. SciStage's own objects inside a group are still animated through their group.
  const top = targetsOf(slide)
  const ids = new Set<string>()
  for (const b of slide.beats) {
    for (const id of [b.id, ...b.items.map((i) => i.id)]) {
      if (ids.has(id)) return `Two clicks or animations have the id "${id}".`
      ids.add(id)
    }
  }
  const all = itemsOf(slide)
  for (const f of all) {
    const def = clipDef(f.item.clip, lib)
    if (!def) return `There is no animation called "${f.item.clip}".`
    if (!top.has(f.item.target)) return `Click ${f.beat} animates "${f.item.target}", which is not an object of this slide. Objects inside a group are animated as one, through their group.`
    if (f.item.set && def.kind !== 'change') return `Only the "change" animation can set new values ("${def.name}" on click ${f.beat} has some).`
    if (f.item.ease !== undefined && !easeKnown(f.item.ease, lib)) return `There is no curve (ease) called "${f.item.ease}". Use smooth, slowDown, speedUp, linear, overshoot, bounce, hold, a curve saved in this presentation, or "cubic-bezier(a,b,c,d)" with a and c between 0 and 1.`
    if (f.item.path && !movesAlong(def)) return `"${def.name}" does not move the object, so it cannot have a path (click ${f.beat}).`
    // left/top mean nothing in a flow layout: moves and size changes are for top-level or freely placed objects.
    const parent = parentOf(slide.components, f.item.target)
    if (parent && parent.type === 'group' && parent.props?.arrange === 'flow' && Object.keys(f.item.set ?? {}).some((p) => p.startsWith('layout.'))) {
      return `Click ${f.beat} moves or resizes "${f.item.target}", which is placed by the layout of its group. Only top-level or freely placed objects can move on a click.`
    }
  }
  for (const id of top) {
    const mine = all.filter((f) => f.item.target === id)
    const enters = mine.filter((f) => kindOf(f.item) === 'enter')
    const exits = mine.filter((f) => kindOf(f.item) === 'exit')
    if (enters.length > 1) return `"${id}" appears twice (on clicks ${enters.map((f) => f.beat).join(' and ')}). An object can appear only once.`
    if (exits.length > 1) return `"${id}" leaves twice (on clicks ${exits.map((f) => f.beat).join(' and ')}). An object can leave only once.`
    const enter = enters[0]?.beat ?? 0
    const exit = exits[0]?.beat ?? null
    if (exit !== null && exit <= enter) return `"${id}" would leave on click ${exit}, before or as it appears on click ${enter}. Make it appear first.`
    for (const f of mine) {
      const kind = kindOf(f.item)
      if (kind !== 'change' && kind !== 'emphasis') continue
      if (f.beat < enter) return `"${id}" is not on the slide yet on click ${f.beat}: it appears on click ${enter}.`
      if (exit !== null && f.beat >= exit) return `"${id}" has left the slide by click ${f.beat}: it leaves on click ${exit}.`
    }
  }
  return null
}

// ---- editing the list of clicks ------------------------------------------------------

const withBeats = (slide: Slide, beats: Beat[]): Slide => ({ ...slide, beats })

/** A new, empty click before the one now at position `at` (0 = before the first click; beats.length = at the end). */
export function insertBeat(slide: Slide, at: number, id: string): Slide {
  const beats = [...slide.beats]
  beats.splice(Math.max(0, Math.min(at, beats.length)), 0, { id, items: [] })
  return withBeats(slide, beats)
}

/**
 * Take out the click at position `at`. What its changes set moves to the click before (or onto the
 * objects themselves when it was the first click), so every later click ends as it did. Its other
 * animations go with it: an object that appeared on it is then there from the click it is on now.
 */
export function removeBeat(slide: Slide, at: number): Slide {
  const gone = slide.beats[at]
  if (!gone) return slide
  let components = slide.components
  const beats = slide.beats.filter((_, i) => i !== at).map((b) => ({ ...b, items: [...b.items] }))
  for (const item of gone.items) {
    if (kindOf(item) !== 'change' || !item.set) continue
    const before = beats[at - 1]
    if (!before) {
      components = components.map((c) => (c.id === item.target ? Object.entries(item.set!).reduce<Component>((o, [p, v]) => setPath(o, p, v) ?? o, c) : c))
      continue
    }
    const same = before.items.findIndex((x) => x.target === item.target && kindOf(x) === 'change')
    if (same >= 0) before.items[same] = { ...before.items[same]!, set: { ...before.items[same]!.set, ...item.set } }
    else before.items.push(item)
  }
  return { ...slide, components, beats }
}

/** Move one animation to another click (1 = first) and place in its list. */
export function moveItem(slide: Slide, itemId: string, toBeat: number, toIndex: number): Slide {
  const found = itemsOf(slide).find((f) => f.item.id === itemId)
  if (!found || toBeat < 1 || toBeat > slide.beats.length) return slide
  const beats = slide.beats.map((b) => ({ ...b, items: b.items.filter((i) => i.id !== itemId) }))
  const list = beats[toBeat - 1]!.items
  list.splice(Math.max(0, Math.min(toIndex, list.length)), 0, found.item)
  return withBeats(slide, beats)
}

/** Without the animations of objects that are no longer top-level objects of the slide (deleted, or put into a group). */
export function dropOrphans(slide: Slide): Slide {
  const top = targetsOf(slide)
  if (itemsOf(slide).every((f) => top.has(f.item.target))) return slide
  return withBeats(slide, slide.beats.map((b) => ({ ...b, items: b.items.filter((i) => top.has(i.target)) })))
}

// ---- editing on a click ----------------------------------------------------------------

/** Properties that a change can animate. Everything else belongs to the object on every click. */
export const ANIMATABLE = ['layout.x', 'layout.y', 'layout.w', 'layout.h', 'rotation', 'props.opacity', 'props.fill', 'props.stroke.color', 'props.color', 'props.points']

/**
 * Where an edit made while click `editStep` is shown goes. `base` paths change the object itself,
 * on every click. `record` paths become what the object changes to on that click.
 * - On Start, for an object that is not on the slide at that click, and for one that appears on it: all base.
 * - For an object that was already there before the click: animatable properties are recorded,
 *   the rest (words, font, shape kind, crop, padding) is base.
 * - For an object of an imported HTML slide, colour and opacity are base too: the page draws those,
 *   and nothing would animate.
 * - For a text box that grows with its text, height is base too (recordableFor). `after` is the edited object.
 */
export function editTarget(slide: Slide, objectId: string, editStep: number, paths: string[], after?: Component): { base: string[]; record: string[] } {
  const there = editStep > 0 && isVisibleAt(slide, objectId, editStep) && appearsOn(slide, objectId) < editStep
  if (!there) return { base: paths, record: [] }
  const can = recordableFor(findObject(slide.components, objectId), after)
  return { base: paths.filter((p) => !can.includes(p)), record: paths.filter((p) => can.includes(p)) }
}

/** A text box set to "Resize the box to fit": its height follows its words. */
export const growsWithText = (c: Component): boolean => c.type === 'text' && c.props.autofit === 'grow'

/**
 * The properties an edit of object `c` (now `after`) may record on a click: animatablePaths (no page colours on an
 * imported object, points only on a line), but never the height of a box that grows with its text: that height is the
 * object's own on every click, so the box is tall enough wherever it shows. A drag of its top or bottom edge
 * turns growing off first (Stage), and that height is recorded as usual.
 */
export function recordableFor(c: Component | null | undefined, after?: Component): readonly string[] {
  const can = animatablePaths(c)
  const now = after ?? c
  return now && growsWithText(now) ? can.filter((p) => p !== 'layout.h') : can
}

/**
 * The properties a change can animate on this object: ANIMATABLE, without colour and opacity on an object
 * an imported page draws, and without "props.points" on anything but a line. The one list for recording edits on a click and for checking a change's "set".
 */
export function animatablePaths(c: Component | null | undefined): readonly string[] {
  if (!c) return ANIMATABLE
  // Only a line has end points.
  return ANIMATABLE.filter((p) => (p !== 'props.points' || c.type === 'line') && !(drawnByPage(c) && PAGE_OWNED.includes(p)))
}

/**
 * Is the object drawn by the page of an imported HTML deck (its own element and CSS)? Shapes and lines
 * are always SciStage's own drawing.
 */
export const drawnByPage = (c: Component): boolean => c.html !== undefined && c.type !== 'shape' && c.type !== 'line'

/**
 * How see-through the whole object is (format 11). Shapes and images keep their own opacity, drawn on their
 * look (.shape, .media); every other object has an optional one, 1 when left out, drawn on its box as
 * `filter: opacity()` (opacityFilter). Its look's opacity and the box's opacity stay free for fades.
 */
export function objectOpacity(c: Component): number {
  if (c.type === 'shape' || c.type === 'image') return c.props.opacity
  const p = (c as { props?: { opacity?: number } }).props
  return p?.opacity ?? 1
}
/** Is the object's opacity drawn on its whole box (everything but shapes and images)? */
export const opacityOnBox = (c: Component): boolean => c.type !== 'shape' && c.type !== 'image'
/** The CSS filter value for an opacity on the box. */
export const opacityFilter = (o: number): string => `opacity(${o})`

/** What the page's CSS gives such an object, so a change of it on a click would not play: it is never recorded on a click. */
export const PAGE_OWNED = ['props.opacity', 'props.fill', 'props.stroke.color', 'props.color']

/** The properties, among those an edit can touch, in which two versions of an object differ. */
export function changedPaths(before: Component, after: Component): string[] {
  const out: string[] = []
  const a = boundsOf(before)
  const b = boundsOf(after)
  // A line's box follows its ends: when the ends moved in any other way than a plain shift or stretch, say so as "props.points".
  for (const k of ['x', 'y', 'w', 'h'] as const) if (a[k] !== b[k]) out.push(`layout.${k}`)
  for (const k of ['rotation', 'name', 'locked', 'hidden'] as const) if (!sameValue((before as Record<string, unknown>)[k], (after as Record<string, unknown>)[k])) out.push(k)
  const pa = ('props' in before ? before.props : {}) as Record<string, unknown>
  const pb = ('props' in after ? after.props : {}) as Record<string, unknown>
  for (const k of new Set([...Object.keys(pa), ...Object.keys(pb)])) {
    if (sameValue(pa[k], pb[k])) continue
    if (k === 'stroke' && typeof pa[k] === 'object' && typeof pb[k] === 'object' && pa[k] && pb[k]) {
      for (const s of new Set([...Object.keys(pa[k] as object), ...Object.keys(pb[k] as object)])) if (!sameValue((pa[k] as Record<string, unknown>)[s], (pb[k] as Record<string, unknown>)[s])) out.push(`props.stroke.${s}`)
    } else if (k === 'points' && out.some((p) => p.startsWith('layout.'))) {
      // The box already says it, unless the line also flipped.
      const moved = setPath(setPath(setPath(setPath(before, 'layout.x', b.x) ?? before, 'layout.y', b.y) ?? before, 'layout.w', b.w) ?? before, 'layout.h', b.h) ?? before
      if (!sameValue((moved as { props: Record<string, unknown> }).props['points'], pb[k])) out.push('props.points')
    } else out.push(`props.${k}`)
  }
  if (before.type === 'group' && after.type === 'group' && !sameValue(before.children, after.children) && out.length === 0) out.push('children')
  return out
}

// ---- playing a click ---------------------------------------------------------------------

/** Which element of the drawn object an animation runs on. */
export type Part = 'box' | 'look' | 'fill' | 'stroke' | 'text' | 'outline' | 'line'

/** One Web Animations call: `element.animate(keyframes, timing)` on a part of the object. Colours may be theme references. */
export interface Anim {
  part: Part
  /** The CSS property the keyframes set. */
  css: string
  /** For an object inside the animated group: the ids that lead to it, outermost first. */
  inside?: string[]
  keyframes: { offset: number; value: string | number; easing?: string }[]
  delay: number
  duration: number
  easing: string
  iterations: number
}

const CSS_OF: Record<TrackProp, { part: Part; css: string; unit?: string }> = {
  opacity: { part: 'box', css: 'opacity' },
  x: { part: 'box', css: 'left', unit: 'px' },
  y: { part: 'box', css: 'top', unit: 'px' },
  w: { part: 'box', css: 'width', unit: 'px' },
  h: { part: 'box', css: 'height', unit: 'px' },
  scale: { part: 'box', css: 'scale' },
  rotate: { part: 'box', css: 'rotate', unit: 'deg' },
  clip: { part: 'box', css: 'clipPath' },
  draw: { part: 'outline', css: 'strokeDashoffset' },
  fill: { part: 'fill', css: 'fill' },
  color: { part: 'text', css: 'color' },
  stroke: { part: 'stroke', css: 'stroke' }
}

/** The value a track's property has on an object, or undefined when the object has no such property. */
function valueOf(c: Component | null, prop: TrackProp): number | string | undefined {
  if (!c) return undefined
  switch (prop) {
    case 'x':
    case 'y':
    case 'w':
    case 'h':
      return boundsOf(c)[prop]
    case 'rotate':
      return rotationOf(c)
    case 'opacity':
    case 'scale':
      return 1
    case 'clip':
      return 'inset(0 0 0 0)'
    case 'draw':
      return 0
    case 'fill':
      return c.type === 'shape' ? c.props.fill : undefined
    case 'color':
      return c.type === 'text' || c.type === 'latex' || c.type === 'shape' ? c.props.color : undefined
    case 'stroke':
      return c.type === 'line' ? c.props.stroke.color : c.type === 'shape' && c.props.stroke.width > 0 ? c.props.stroke.color : undefined
  }
}

/** Has the object a line that can be drawn along its length? */
const hasOutline = (c: Component | null): boolean => c !== null && (c.type === 'line' || (c.type === 'shape' && c.props.stroke.width > 0))

/** A line whose ends move differently between two states (it turns, or gets longer): it is redrawn from its ends. */
function lineTurns(a: Component, b: Component): boolean {
  if (a.type !== 'line' || b.type !== 'line') return false
  const [ba, bb] = [boundsOf(a), boundsOf(b)]
  return !sameValue(a.props.points.map(([x, y]) => [x - ba.x, y - ba.y]), b.props.points.map(([x, y]) => [x - bb.x, y - bb.y]))
}

/** The properties a change can shape with a lane, in the order the lanes are listed. */
const CHANGE_LANES: TrackProp[] = ['x', 'y', 'w', 'h', 'rotate', 'fill', 'color', 'stroke']
/**
 * What a plain Change changes on an object, as lanes: one for each of its place, size, turn and colours that
 * differs between before and after the click, going from the one to the other. These are the lanes an
 * animation of one's own starts with when it is made from a Change. A line that turns has no lanes for its
 * place and size (it is redrawn from its ends), and what is inside a resized group follows without lanes.
 */
export function changeLanes(from: Component | null, to: Component | null): ClipTrack[] {
  if (!from || !to) return []
  const redrawn = lineTurns(from, to)
  return CHANGE_LANES.filter((p) => !(redrawn && (p === 'x' || p === 'y' || p === 'w' || p === 'h')))
    .filter((p) => {
      const [x, y] = [valueOf(from, p), valueOf(to, p)]
      return x !== undefined && y !== undefined && x !== y
    })
    .map((prop) => ({ prop, keys: [{ t: 0, v: '$from' as const }, { t: 1, v: '$to' as const }] }))
}

/**
 * The animations that play one item, as plain data. `from` is the object after the click before,
 * `to` the object after this click; either is null when the object is not on the slide then.
 * React has drawn the `to` state (or, for an object that leaves, still draws `from`); every
 * animation holds its first frame during its delay, so nothing shows early.
 */
export function keyframesFor(item: ClipUse, def: ClipDef, from: Component | null, to: Component | null, lib: MotionLib): Anim[] {
  const duration = Math.max(0, item.ms ?? def.ms)
  const easing = easeCss(item.ease ?? def.ease, lib)
  const iterations = def.repeat ? Math.max(1, Math.round(Number(paramOf(def, item.params, def.repeat.$param)))) : 1
  // What has no keys of its own (a plain Change, a move along a path) runs through its curve as a whole.
  const base = { delay: item.at, duration, easing, iterations }
  const a = from ?? to
  const b = to ?? from
  if (!a || !b) return []
  const bent = (out: Anim[]): Anim[] => (item.path ? alongPath(out, item.path, boundsOf(a), rotationOf(b), base) : out)

  // Change: one animation for every animatable property that differs.
  const plain = (): Anim[] => {
    const out: Anim[] = []
    const two = (part: Part, css: string, x: string | number, y: string | number): void => {
      if (x !== y) out.push({ part, css, keyframes: [{ offset: 0, value: x }, { offset: 1, value: y }], ...base })
    }
    const ba = boundsOf(a)
    const bb = boundsOf(b)
    // A line whose ends move differently (it turns, or gets longer) is redrawn frame by frame between
    // its two pairs of ends; the keyframes carry the ends. A line that only moves goes as a box does.
    if (lineTurns(a, b) && a.type === 'line' && b.type === 'line') {
      out.push({ part: 'line', css: 'points', keyframes: [{ offset: 0, value: JSON.stringify(a.props.points) }, { offset: 1, value: JSON.stringify(b.props.points) }], ...base })
    } else {
      two('box', 'left', `${ba.x}px`, `${bb.x}px`)
      two('box', 'top', `${ba.y}px`, `${bb.y}px`)
      two('box', 'width', `${ba.w}px`, `${bb.w}px`)
      two('box', 'height', `${ba.h}px`, `${bb.h}px`)
    }
    two('box', 'rotate', `${rotationOf(a)}deg`, `${rotationOf(b)}deg`)
    // A group that changes size takes the objects inside it along: each of them goes to its new place and size.
    const inside = (ga: Component, gb: Component, path: string[]): void => {
      if (ga.type !== 'group' || gb.type !== 'group') return
      for (const ka of ga.children) {
        const kb = gb.children.find((k) => k.id === ka.id)
        if (!kb) continue
        const la = boundsOf(ka)
        const lb = boundsOf(kb)
        const at = [...path, ka.id]
        for (const [css, k] of [['left', 'x'], ['top', 'y'], ['width', 'w'], ['height', 'h']] as const) {
          if (la[k] !== lb[k]) out.push({ part: 'box', css, inside: at, keyframes: [{ offset: 0, value: `${la[k]}px` }, { offset: 1, value: `${lb[k]}px` }], ...base })
        }
        inside(ka, kb, at)
      }
    }
    inside(a, b, [])
    // Shapes and images draw their opacity on their look; every other object on its whole box, as a filter
    // so that it multiplies with a fade's opacity instead of fighting it (see objectOpacity).
    if (opacityOnBox(b)) two('box', 'filter', opacityFilter(objectOpacity(a)), opacityFilter(objectOpacity(b)))
    else two('look', 'opacity', objectOpacity(a), objectOpacity(b))
    for (const prop of ['fill', 'color', 'stroke'] as const) {
      const x = valueOf(a, prop)
      const y = valueOf(b, prop)
      if (x !== undefined && y !== undefined) two(CSS_OF[prop].part, CSS_OF[prop].css, x, y)
    }
    return out
  }
  if (def.tracks === 'auto') return bent(plain())

  const resolve = (v: Value, prop: TrackProp): number | string | undefined => {
    if (v === '$from') return valueOf(a, prop)
    if (v === '$to') return valueOf(b, prop)
    if (typeof v === 'number' || typeof v === 'string') return v
    if ('$param' in v) return paramOf(def, item.params, v.$param)
    if ('$mix' in v) {
      const [x, y] = [valueOf(a, prop), valueOf(b, prop)]
      // Numbers are mixed; anything else (a colour) is the one it is nearer to.
      return typeof x === 'number' && typeof y === 'number' ? x + (y - x) * v.$mix + (v.add ?? 0) : v.$mix < 0.5 ? x : y
    }
    if ('scale' in v) {
      const start = valueOf(a, prop)
      return typeof start === 'number' ? start * v.scale : start
    }
    const start = valueOf(v.$from ? a : b, prop)
    const add = typeof v.add === 'number' ? v.add : Number(paramOf(def, item.params, v.add.$param))
    return typeof start === 'number' ? start + add * (v.times ?? 1) : start
  }
  // Draw works on an outline. Without one the object fades in instead.
  const tracks = def.tracks.some((t) => t.prop === 'draw') && !hasOutline(b) ? [{ prop: 'opacity' as const, keys: [{ t: 0, v: 0 }, { t: 1, v: 1 }] }] : def.tracks
  const out: Anim[] = []
  for (const t of tracks) {
    if ('when' in t && t.when && paramOf(def, item.params, t.when.param) !== t.when.is) continue
    const { part, css, unit } = CSS_OF[t.prop]
    const keyframes: Anim['keyframes'] = []
    for (const k of t.keys) {
      const v = resolve(k.v, t.prop)
      if (v === undefined) break
      // The animation's curve shapes each stretch between two keys (unless the key has a curve of its own), and
      // the clip as a whole runs evenly, as the timing function of a CSS animation does. So a key at 75% of the
      // clip is reached at 75% of its time. With two keys this is the same motion as one curve over the whole clip.
      const curve = k.ease ? easeCss(k.ease, lib) : k !== t.keys.at(-1) ? easing : null
      keyframes.push({ offset: k.t, value: typeof v === 'number' && unit ? `${v}${unit}` : v, ...(curve ? { easing: curve } : {}) })
    }
    // A track the object has nothing for (a fill on a text box) is left out.
    if (keyframes.length === t.keys.length && keyframes.length > 0) out.push({ part, css, keyframes, ...base, easing: 'linear' })
  }
  // A change with lanes: the lanes shape what they name, and everything else that changes moves plainly with
  // the animation's curve, as the built-in Change does. A line that turns is redrawn from its ends, so the
  // lanes for its place and size give way to that. (The importer's classes clip plays nothing itself: the page does.)
  if (def.kind === 'change' && !def.importOnly) {
    const rest = plain()
    const redrawn = rest.some((r) => r.part === 'line')
    const shaped = redrawn ? out.filter((o) => !(o.part === 'box' && ['left', 'top', 'width', 'height'].includes(o.css))) : out
    const named = new Set(shaped.map((o) => `${o.part} ${o.css}`))
    return bent([...shaped, ...rest.filter((r) => r.inside !== undefined || !named.has(`${r.part} ${r.css}`))])
  }
  // Appear and Disappear have nothing to play, but when they start late the object must wait for its moment.
  if (out.length === 0 && item.at > 0 && (def.kind === 'enter' || def.kind === 'exit')) {
    const shown = def.kind === 'enter' ? [0, 1] : [1, 0]
    out.push({ part: 'box', css: 'opacity', keyframes: [{ offset: 0, value: shown[0]! }, { offset: 1, value: shown[1]! }], ...base, duration: 0, easing: 'linear', iterations: 1 })
  }
  return bent(out)
}

/** How many straight pieces a curved path is played as. 48 look smooth for moves of several seconds. */
export const PATH_SAMPLES = 48

/** A point on the cubic Bezier from (0,0) to (1,0) with handles c1 and c2, and the direction it runs in there. */
export function pathPoint(path: { c1: [number, number]; c2: [number, number] }, s: number): { u: number; v: number; du: number; dv: number } {
  const [[a, b], [c, d]] = [path.c1, path.c2]
  const r = 1 - s
  return {
    u: 3 * r * r * s * a + 3 * r * s * s * c + s * s * s,
    v: 3 * r * r * s * b + 3 * r * s * s * d,
    du: 3 * r * r * a + 6 * r * s * (c - a) + 3 * s * s * (1 - c),
    dv: 3 * r * r * b + 6 * r * s * (d - b) - 3 * s * s * d
  }
}

/**
 * The same animations with the move bent along the use's path (spec A2, 5.2). The left and top animations
 * are replaced by sampled ones: the straight move says how far along the object is at each moment (so an
 * overshoot stays one), and the curve says where that is. Everything else plays as it was. A move shorter
 * than 4 px is left straight. `home` is where the object is when a clip moves it on one axis only.
 */
function alongPath(out: Anim[], path: NonNullable<ClipUse['path']>, home: { x: number; y: number }, turnBase: number, base: { delay: number; duration: number; easing: string; iterations: number }): Anim[] {
  const own = (css: string): Anim | undefined => out.find((x) => x.part === 'box' && x.css === css && !x.inside)
  const [xs, ys] = [own('left'), own('top')]
  if (!xs && !ys) return out
  /** The value of a list of keyframes at one moment, going straight from key to key. */
  const at = (anim: Anim | undefined, still: number, offset: number): number => {
    if (!anim) return still
    const keys = anim.keyframes.map((k) => ({ t: k.offset, v: parseFloat(String(k.value)) }))
    const next = keys.findIndex((k) => k.t >= offset)
    if (next <= 0) return (next === 0 ? keys[0]! : keys.at(-1)!).v
    const [p, q] = [keys[next - 1]!, keys[next]!]
    return q.t === p.t ? q.v : p.v + ((q.v - p.v) * (offset - p.t)) / (q.t - p.t)
  }
  const start = { x: at(xs, home.x, 0), y: at(ys, home.y, 0) }
  const end = { x: at(xs, home.x, 1), y: at(ys, home.y, 1) }
  const d = { x: end.x - start.x, y: end.y - start.y }
  const length2 = d.x * d.x + d.y * d.y
  if (length2 < 16) return out
  // To the left of the direction of travel, as long as the travel itself (the slide's y points down).
  const n = { x: d.y, y: -d.x }
  const round = (v: number): number => Math.round(v * 100) / 100
  const left: Anim['keyframes'] = []
  const top: Anim['keyframes'] = []
  const turn: Anim['keyframes'] = []
  const turning = own('rotate')
  // With "turn along path" the object turns as much as the path does, from the turn it has before the move,
  // and whatever is left to the turn it has after the move is spread evenly: it starts and ends without a jump.
  const [turnFrom, turnTo] = [at(turning, turnBase, 0), at(turning, turnBase, 1)]
  const net = path.turn ? pathTurn(path) : 0
  let rest = turnTo - turnFrom - net
  rest -= Math.round(rest / 360) * 360
  let last = 0
  let first = 0
  for (let i = 0; i <= PATH_SAMPLES; i++) {
    const offset = i / PATH_SAMPLES
    const p = { x: at(xs, home.x, offset) - start.x, y: at(ys, home.y, offset) - start.y }
    // How far along the straight line the move is at this moment, and how far beside it.
    const along = (p.x * d.x + p.y * d.y) / length2
    const beside = (p.x * n.x + p.y * n.y) / length2
    const b = pathPoint(path, along)
    const dir = pathDirection(path, along)
    left.push({ offset, value: `${round(start.x + b.u * d.x + (b.v + beside) * n.x)}px` })
    top.push({ offset, value: `${round(start.y + b.u * d.y + (b.v + beside) * n.y)}px` })
    if (path.turn) {
      let angle = (Math.atan2(dir.du * d.y + dir.dv * n.y, dir.du * d.x + dir.dv * n.x) * 180) / Math.PI
      // No jump from 179 to -179 degrees: keep to the turn nearest the sample before.
      while (i > 0 && angle - last > 180) angle -= 360
      while (i > 0 && angle - last < -180) angle += 360
      last = angle
      if (i === 0) first = angle
      turn.push({ offset, value: `${round(turnFrom + (angle - first) + rest * offset)}deg` })
    }
  }
  const sampled = (css: string, keyframes: Anim['keyframes']): Anim => ({ part: 'box', css, keyframes, ...base })
  return [...out.filter((x) => x !== xs && x !== ys && !(path.turn && x === turning)), sampled('left', left), sampled('top', top), ...(path.turn ? [sampled('rotate', turn)] : [])]
}

/** The direction of travel at a point of a path. A handle that lies on its end point gives none there: then it is taken just inside. */
function pathDirection(path: { c1: [number, number]; c2: [number, number] }, s: number): { du: number; dv: number } {
  const p = pathPoint(path, s)
  if (Math.abs(p.du) + Math.abs(p.dv) > 1e-9) return p
  return pathPoint(path, Math.min(1 - 1e-4, Math.max(1e-4, s)))
}
/**
 * How far a path turns from its start to its end, in degrees, clockwise as on the slide: an arc to the left
 * and back down turns clockwise. It does not depend on where the move starts and ends, only on the handles.
 */
export function pathTurn(path: { c1: [number, number]; c2: [number, number] }): number {
  let last = 0
  let first = 0
  for (let i = 0; i <= PATH_SAMPLES; i++) {
    const p = pathDirection(path, i / PATH_SAMPLES)
    // v points to the left of travel, which on the slide (y down) is a turn against the clock.
    let angle = (Math.atan2(-p.dv, p.du) * 180) / Math.PI
    while (i > 0 && angle - last > 180) angle -= 360
    while (i > 0 && angle - last < -180) angle += 360
    last = angle
    if (i === 0) first = angle
  }
  return Math.round((last - first) * 100) / 100
}

/**
 * The way an object takes on a click, for drawing it on the slide while editing (spec A2, section 4):
 * where its box is at the start and at the end, the corner points in between exactly as they are played,
 * and where the two handles of its path are. Null when the animation does not move it (or by under 4 px).
 */
export interface Trail {
  start: { x: number; y: number }
  end: { x: number; y: number }
  /** The box's top-left corner along the way, at even steps of the animation's own progress. */
  points: { x: number; y: number }[]
  /** The size of the object's box, to draw the way through its middle. */
  size: { w: number; h: number }
  /** The path's handles on the slide; on the straight way when it has no path. */
  c1: { x: number; y: number }
  c2: { x: number; y: number }
  bent: boolean
}
export function trailOf(slide: Slide, item: ClipUse, click: number, lib: MotionLib): Trail | null {
  const def = clipDef(item.clip, lib)
  if (!def || !movesAlong(def)) return null
  const from = isVisibleAt(slide, item.target, click - 1) ? objectAt(slide, item.target, click - 1) : null
  const to = isVisibleAt(slide, item.target, click) ? objectAt(slide, item.target, click) : null
  const home = from ?? to
  if (!home) return null
  const anims = keyframesFor(item, def, from, to, lib).filter((a) => a.part === 'box' && !a.inside)
  const [xs, ys] = [anims.find((a) => a.css === 'left'), anims.find((a) => a.css === 'top')]
  if (!xs && !ys) return null
  const box = boundsOf(home)
  const valueAt = (anim: Anim | undefined, still: number, offset: number): number => {
    if (!anim) return still
    const keys = anim.keyframes.map((k) => ({ t: k.offset, v: parseFloat(String(k.value)) }))
    const next = keys.findIndex((k) => k.t >= offset)
    if (next <= 0) return (next === 0 ? keys[0]! : keys.at(-1)!).v
    const [p, q] = [keys[next - 1]!, keys[next]!]
    return q.t === p.t ? q.v : p.v + ((q.v - p.v) * (offset - p.t)) / (q.t - p.t)
  }
  const points = Array.from({ length: PATH_SAMPLES + 1 }, (_, i) => ({ x: valueAt(xs, box.x, i / PATH_SAMPLES), y: valueAt(ys, box.y, i / PATH_SAMPLES) }))
  const [start, end] = [points[0]!, points.at(-1)!]
  const d = { x: end.x - start.x, y: end.y - start.y }
  if (d.x * d.x + d.y * d.y < 16) return null
  const onSlide = ([u, v]: [number, number]): { x: number; y: number } => ({ x: start.x + u * d.x + v * d.y, y: start.y + u * d.y - v * d.x })
  return { start, end, points, size: { w: box.w, h: box.h }, c1: onSlide(item.path?.c1 ?? [1 / 3, 0]), c2: onSlide(item.path?.c2 ?? [2 / 3, 0]), bent: !!item.path }
}
/** A point on the slide in the frame of a move: how far along the straight way it is, and how far to its left (both as parts of the way's length). */
export function inPathFrame(start: { x: number; y: number }, end: { x: number; y: number }, p: { x: number; y: number }): [number, number] {
  const d = { x: end.x - start.x, y: end.y - start.y }
  const length2 = d.x * d.x + d.y * d.y
  if (length2 === 0) return [0, 0]
  const q = { x: p.x - start.x, y: p.y - start.y }
  const round = (v: number): number => Math.round(v * 1000) / 1000
  return [round((q.x * d.x + q.y * d.y) / length2), round((q.x * d.y - q.y * d.x) / length2)]
}

/** Does this clip move the object from one place to another, so that its way there can be bent? */
export function movesAlong(def: ClipDef): boolean {
  return (def.kind === 'change' && !def.importOnly) || def.tracks === 'auto' || def.tracks.some((t) => t.prop === 'x' || t.prop === 'y')
}

/**
 * The item a paragraph of a "one by one" text box comes in with on click s: the box's own way of entering,
 * without its delay. Null when no paragraph of that box comes on that click, or the box just appears.
 */
export function paragraphEnter(slide: Slide, c: Component, s: number, lib: MotionLib): { item: ClipUse; paragraph: number } | null {
  if (c.type !== 'text' || c.props.reveal !== 'paragraphs') return null
  const found = itemsOf(slide).find((f) => f.item.target === c.id && kindOf(f.item) === 'enter')
  const first = found?.beat ?? 0
  const paragraph = s - first
  if (!found || paragraph < 1 || paragraph >= c.props.content.length || itemLength(found.item, lib) === 0) return null
  return { item: { ...found.item, at: 0 }, paragraph }
}

/** How long a click's animations take in all, in milliseconds. */
export function beatLength(slide: Slide, s: number, lib: MotionLib): number {
  const beat = slide.beats[s - 1]
  const paragraphs = slide.components.map((c) => paragraphEnter(slide, c, s, lib)).map((p) => (p ? itemLength(p.item, lib) : 0))
  return Math.max(0, ...paragraphs, ...(beat?.items ?? []).map((i) => i.at + itemLength(i, lib)))
}

// ---- ids ---------------------------------------------------------------------------------

/** An id for a new click or animation that the slide does not use yet: `base`, or `base-2`, `base-3`… */
export function freeMotionId(slide: Slide, base: string): string {
  // Triggers (spec A3) share the slide's ids for clicks and animations.
  const used = new Set([...slide.beats, ...(slide.triggers ?? [])].flatMap((b) => [b.id, ...b.items.map((i) => i.id)]))
  if (!used.has(base)) return base
  let n = 2
  while (used.has(`${base}-${n}`)) n++
  return `${base}-${n}`
}
/** The id a new click gets. */
export const newBeatId = (slide: Slide): string => {
  let n = slide.beats.length + 1
  const used = new Set(slide.beats.map((b) => b.id))
  while (used.has(`click-${n}`)) n++
  return freeMotionId(slide, `click-${n}`)
}

/** With empty clicks added until the slide has at least `count`. */
export function withClicks(slide: Slide, count: number): Slide {
  let out = slide
  while (out.beats.length < count) out = insertBeat(out, out.beats.length, newBeatId(out))
  return out
}

// ---- when objects appear -----------------------------------------------------------------

/**
 * Make objects appear on a click (0 = with the slide). An object that already appears on a click keeps
 * its animation and only moves; others get a plain "appear". Missing clicks are added. A click that is
 * left empty at the end of the list is taken away again.
 */
export function setAppears(slide: Slide, ids: string[], click: number): Slide {
  let out = slide
  for (const id of ids) {
    const old = itemsOf(out).find((f) => f.item.target === id && kindOf(f.item) === 'enter')
    if (old && old.beat === click) continue
    let beats = out.beats.map((b) => ({ ...b, items: b.items.filter((i) => i !== old?.item) }))
    if (click > 0) {
      out = withClicks({ ...out, beats }, click)
      const item: ClipUse = old?.item ?? { id: freeMotionId(out, `${id}-appear`), target: id, clip: 'appear', at: 0 }
      beats = out.beats.map((b, i) => (i === click - 1 ? { ...b, items: [...b.items, item] } : b))
    }
    if (old && old.beat === beats.length && beats.at(-1)!.items.length === 0) beats = beats.slice(0, -1)
    out = { ...out, beats }
  }
  return out
}

/**
 * The same slide with these objects leaving on `click` (null = they stay). An object that already leaves
 * keeps its way of leaving (its clip, knobs and timing); otherwise it disappears with `clip`.
 */
export function setLeaves(slide: Slide, ids: string[], click: number | null, clip = 'disappear'): Slide {
  let out = slide
  for (const id of ids) {
    const old = itemsOf(out).find((f) => f.item.target === id && kindOf(f.item) === 'exit')
    if ((old?.beat ?? null) === click) continue
    let beats = out.beats.map((b) => ({ ...b, items: b.items.filter((i) => i !== old?.item) }))
    if (click !== null) {
      out = withClicks({ ...out, beats }, click)
      const item: ClipUse = old?.item ?? { id: freeMotionId(out, `${id}-${clip}`), target: id, clip, at: 0 }
      beats = out.beats.map((b, i) => (i === click - 1 ? { ...b, items: [...b.items, item] } : b))
    }
    if (old && old.beat === beats.length && beats.at(-1)!.items.length === 0) beats = beats.slice(0, -1)
    out = { ...out, beats }
  }
  return out
}

/** How long one item plays, with its repeats, without its delay. */
export function itemLength(item: ClipUse, lib: MotionLib): number {
  const def = clipDef(item.clip, lib)
  if (!def) return 0
  const times = def.repeat ? Math.max(1, Math.round(Number(paramOf(def, item.params, def.repeat.$param)))) : 1
  return Math.max(0, item.ms ?? def.ms) * times
}

export type Starts = 'with' | 'after' | 'delay'
/**
 * When an item of a click starts, in the words of the build order: together with the item before it
 * (the first one: on the click), when the item before it has ended, or after a delay of its own.
 */
export function startsOf(beat: Beat, index: number, lib: MotionLib): Starts {
  const item = beat.items[index]
  const prev = beat.items[index - 1]
  if (!item) return 'with'
  if (item.at === (prev?.at ?? 0)) return 'with'
  if (prev && item.at === prev.at + itemLength(prev, lib)) return 'after'
  return 'delay'
}
/** The delay that makes an item start with, or after, the item before it. */
export function delayFor(beat: Beat, index: number, starts: 'with' | 'after', lib: MotionLib): number {
  const prev = beat.items[index - 1]
  if (!prev) return 0
  return starts === 'with' ? prev.at : prev.at + itemLength(prev, lib)
}

export type StaggerOrder = 'build' | 'leftToRight' | 'topToBottom'
/**
 * The same slide with these items of one click starting one after the other, `gap` milliseconds apart, from
 * the earliest start among them. In the order of the click's list, or of where their objects are on the slide
 * after that click (objects at the same place keep the list's order).
 */
export function staggerItems(slide: Slide, itemIds: string[], gap: number, order: StaggerOrder = 'build'): Slide {
  return {
    ...slide,
    beats: slide.beats.map((b, at) => {
      const listed = b.items.filter((i) => itemIds.includes(i.id))
      if (listed.length < 2) return b
      const place = (i: ClipUse): number => {
        const c = objectAt(slide, i.target, at + 1)
        return c ? boundsOf(c)[order === 'leftToRight' ? 'x' : 'y'] : 0
      }
      const mine = order === 'build' ? listed : [...listed].sort((p, q) => place(p) - place(q))
      const start = order === 'build' ? mine[0]!.at : Math.min(...mine.map((i) => i.at))
      return { ...b, items: b.items.map((i) => (mine.includes(i) ? { ...i, at: start + mine.indexOf(i) * gap } : i)) }
    })
  }
}

// ---- keeping clicks right when objects change ---------------------------------------------

/**
 * A text box that has just been switched to show its paragraphs one by one, and is there from Start,
 * now comes in on click 1 (as in PowerPoint), so that every paragraph has a click of its own:
 * four paragraphs, four clicks. A box that already comes in on a click keeps that click.
 */
export function oneByOneFromClick(before: Slide, after: Slide): Slide {
  if (before.components === after.components) return after
  const was = new Map(before.components.map((c) => [c.id, c]))
  const ids = after.components
    .filter((c) => {
      const b = was.get(c.id)
      return c.type === 'text' && c.props.reveal === 'paragraphs' && b?.type === 'text' && b.props.reveal !== 'paragraphs' && appearsOn(after, c.id) === 0
    })
    .map((c) => c.id)
  return ids.length > 0 ? setAppears(after, ids, 1) : after
}

/**
 * After the objects of a slide changed: the clicks that go with them.
 * - A new group appears when its earliest member did (with the slide if any member did), with that member's animation.
 * - The objects of a group that was taken apart appear and leave as the group did.
 * - Animations of objects that are gone, or now inside a group, are dropped.
 */
export function settleMotion(before: Slide, after: Slide): Slide {
  if (before.components === after.components) return after
  const was = new Map(before.components.map((c) => [c.id, c]))
  const now = new Set(after.components.map((c) => c.id))
  // An object that was already inside a group and still is keeps its animations (spec I 8); one that has
  // just gone into a group is animated through the group, as before.
  const nestedBefore = new Set([...targetsOf(before)].filter((id) => !was.has(id)))
  const nestedNow = targetsOf(after)
  const keeps = (id: string): boolean => now.has(id) || (nestedBefore.has(id) && nestedNow.has(id))
  if (after.beats.every((b) => b.items.every((i) => keeps(i.target)))) return after
  /**
   * The items that become a new group's entrance and exit, by their ids, with the group they then belong to. When
   * every object put into the group comes in, the group comes in with the first of them; when every one leaves, the
   * group leaves with the last of them (W12). The others' entrances and exits go.
   */
  const entrance = new Map<string, string>()
  for (const g of after.components) {
    if (g.type !== 'group' || was.has(g.id)) continue
    const members = g.children.filter((k) => was.has(k.id))
    if (members.length === 0) continue
    for (const kind of ['enter', 'exit'] as const) {
      const found = members.map((k) => itemsOf(after).find((f) => f.item.target === k.id && kindOf(f.item) === kind))
      if (found.some((e) => e === undefined)) continue
      const pick = found.reduce((a, b) => (kind === 'enter' ? (b!.beat < a!.beat ? b : a) : b!.beat > a!.beat ? b : a))!
      entrance.set(pick.item.id, g.id)
    }
  }
  /** The objects that came out of a group, by the group's id. */
  const freed = new Map<string, string[]>()
  for (const g of before.components) {
    if (g.type !== 'group' || now.has(g.id)) continue
    const kids = g.children.filter((k) => now.has(k.id) && !was.has(k.id)).map((k) => k.id)
    if (kids.length > 0) freed.set(g.id, kids)
  }
  let out: Slide = { ...after, beats: after.beats.map((b) => ({ ...b, items: [] as ClipUse[] })) }
  after.beats.forEach((b, bi) => {
    for (const item of b.items) {
      const add = (x: ClipUse): void => {
        out = { ...out, beats: out.beats.map((ob, i) => (i === bi ? { ...ob, items: [...ob.items, x] } : ob)) }
      }
      if (keeps(item.target)) add(item)
      else if (entrance.has(item.id)) add({ ...item, target: entrance.get(item.id)! })
      else if (freed.has(item.target) && (kindOf(item) === 'enter' || kindOf(item) === 'exit')) {
        // Ids are made against the old list as well, so that none is used twice.
        for (const kid of freed.get(item.target)!) add({ ...item, id: freeMotionId({ ...out, beats: [...out.beats, ...after.beats] }, `${kid}-${item.clip}`), target: kid })
      }
    }
  })
  return out
}

/**
 * How many click animations a group or ungroup took away (W12): those of objects that are no longer animated on their
 * own, other than the ones the group took over (they keep their ids) and the entrances and exits of a group taken
 * apart (each of its objects gets them). Animations made by modules are not counted: the module writes them again.
 */
export function lostAnimations(before: Slide, after: Slide): number {
  const now = targetsOf(after)
  const kept = new Set(after.beats.flatMap((b) => b.items.map((i) => i.id)))
  const groups = new Set(before.components.filter((c) => c.type === 'group').map((c) => c.id))
  return before.beats.flatMap((b) => b.items).filter((i) => i.use === undefined && !now.has(i.target) && !kept.has(i.id) && !(groups.has(i.target) && (kindOf(i) === 'enter' || kindOf(i) === 'exit'))).length
}

/** One animation on the clipboard: the click it was on (its id and place, counted from 0) and the item itself. */
export interface MotionCopy {
  beatId: string
  index: number
  item: ClipUse
}

/**
 * W12 A2: the click animations of copied objects, put on their copies. `ids` maps each copied object's id to its
 * copy's. On the same slide an animation joins the click it came from; a click that is gone (a Cut took it out) is
 * made again, with its id, where it was. On another slide each click the animations came from becomes a new click
 * after the last one, in their order. A change's place moves with the copy (dx, dy), so a moved copy does not fly
 * to its original's place. Items made by a module are not copied. An item keeps its id when the slide has it free.
 */
export function copyMotion(slide: Slide, copies: readonly MotionCopy[], ids: ReadonlyMap<string, string>, sameSlide: boolean, dx = 0, dy = 0): Slide {
  const wanted = copies.filter((c) => ids.has(c.item.target) && c.item.use === undefined)
  if (wanted.length === 0) return slide
  let out = slide
  const beatOf = new Map<string, string>()
  const order = [...new Map([...wanted].sort((a, b) => a.index - b.index).map((c) => [c.beatId, c.index])).entries()]
  for (const [beatId, index] of order) {
    if (sameSlide && out.beats.some((b) => b.id === beatId)) beatOf.set(beatId, beatId)
    else if (sameSlide) {
      out = insertBeat(out, index, freeMotionId(out, beatId))
      beatOf.set(beatId, out.beats[Math.min(index, out.beats.length - 1)]!.id)
    } else {
      const id = newBeatId(out)
      out = insertBeat(out, out.beats.length, id)
      beatOf.set(beatId, id)
    }
  }
  const shift = (set: Record<string, unknown>): Record<string, unknown> => {
    const next = { ...set }
    if (typeof next['layout.x'] === 'number') next['layout.x'] += dx
    if (typeof next['layout.y'] === 'number') next['layout.y'] += dy
    const pts = next['props.points']
    if (Array.isArray(pts)) next['props.points'] = pts.map((p) => (Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number' ? [p[0] + dx, p[1] + dy] : p))
    return next
  }
  for (const c of wanted) {
    const target = ids.get(c.item.target)!
    const { use: _use, ...rest } = c.item
    const item: ClipUse = { ...rest, id: freeMotionId(out, c.item.id), target, ...(rest.set ? { set: shift(rest.set) } : {}) }
    const beatId = beatOf.get(c.beatId)!
    out = withBeats(out, out.beats.map((b) => (b.id === beatId ? { ...b, items: [...b.items, item] } : b)))
  }
  return out
}

/**
 * W12 A1: a click that had animations and has none left because their objects were deleted (Delete, Cut, or
 * Claude's objects.delete), put into a group, or taken out of one is taken out, so the show has no dead key
 * press. A click that was empty before (one the person added and has not filled yet) stays.
 */
export function dropEmptiedClicks(before: Slide, after: Slide): Slide {
  if (before.components === after.components || after.beats.every((b) => b.items.length > 0)) return after
  // Only where objects stopped being something a click can animate: deleted, put into a group, or a group taken apart.
  const now = targetsOf(after)
  if ([...targetsOf(before)].every((id) => now.has(id))) return after
  // An empty click that was not there before goes too: the editor adds one when the click shown went (runCommandAt).
  const keep = new Set(before.beats.filter((b) => b.items.length === 0).map((b) => b.id))
  const beats = after.beats.filter((b) => b.items.length > 0 || keep.has(b.id))
  return beats.length === after.beats.length ? after : withBeats(after, beats)
}

/**
 * X1: a text box switched from "one by one" back to "all at once" no longer needs the clicks its paragraphs
 * came on. The stored clicks in that range (after its appear click, up to its old last paragraph click) that are
 * empty go, so what came after the list comes right after it. A click with animations stays, and so does an
 * empty one that another one-by-one box still uses or that a module use names.
 */
export function dropListClicks(before: Slide, after: Slide): Slide {
  if (before.components === after.components) return after
  const now = new Map(after.components.map((c) => [c.id, c]))
  const ranges: [number, number][] = []
  for (const b of before.components) {
    const a = now.get(b.id)
    if (b.type !== 'text' || b.props.reveal !== 'paragraphs' || a?.type !== 'text' || a.props.reveal === 'paragraphs') continue
    const first = appearsOn(before, b.id)
    if (b.props.content.length > 1) ranges.push([first + 1, first + b.props.content.length - 1])
  }
  if (ranges.length === 0) return after
  // Clicks another list still shows a paragraph on, and clicks a module use wrote to, keep their place.
  const lists = after.components.filter((c) => c.type === 'text' && c.props.reveal === 'paragraphs' && c.props.content.length > 1)
  const used = lists.map((c) => [appearsOn(after, c.id) + 1, appearsOn(after, c.id) + (c.type === 'text' ? c.props.content.length : 1) - 1] as const)
  const named = new Set((after.uses ?? []).flatMap((u) => ('beat' in u.at ? [u.at.beat] : [])))
  const inside = (n: number, r: readonly [number, number]): boolean => n >= r[0] && n <= r[1]
  const beats = after.beats.filter((b, i) => b.items.length > 0 || named.has(b.id) || !ranges.some((r) => inside(i + 1, r)) || used.some((r) => inside(i + 1, r)))
  return beats.length === after.beats.length ? after : withBeats(after, beats)
}

/** How many clicks that were empty before an edit are gone after it (for the X1 status line). */
export function emptyClicksRemoved(before: Slide, after: Slide): number {
  const now = new Set(after.beats.map((b) => b.id))
  return before.beats.filter((b) => b.items.length === 0 && !now.has(b.id)).length
}

/**
 * Bring an edit made in the editor's view of click s (see viewAt) back to the real slide.
 * `edited` is that view after the edit. For every object that differs from the view, editTarget says
 * which differences belong to the object on every click and which are what it changes to on click s.
 * Objects that are new (drawn, pasted, added) appear on click s.
 */
export function recordEdits(slide: Slide, s: number, edited: Slide): Slide {
  if (s <= 0) return edited
  const base = new Map(slide.components.map((c) => [c.id, c]))
  const view = new Map(viewAt(slide, s).components.map((c) => [c.id, c]))
  const known = new Set(allIds(slide.components))
  let out: Slide = withClicks({ ...edited, components: [] }, s)
  const fresh: string[] = []
  const components = edited.components.map((e) => {
    const b = base.get(e.id)
    const shown = view.get(e.id)
    if (!b || !shown) {
      // Something new, unless it is made of what was already there (a new group, or the objects of one taken apart).
      if (!allIds([e]).some((id) => known.has(id))) fresh.push(e.id)
      return e
    }
    if (e === shown) return b
    // An edit inside a group (not a plain resize of the whole group) changes the group itself, on every click:
    // objects inside a group are animated as one. The group may be shown larger or smaller than it is stored
    // (a Change resized it), so its edited children are brought back to the stored size.
    const inner = b.type === 'group' && shown.type === 'group' && e.type === 'group' && !sameValue(shown.children, e.children) && !sameValue(setBounds(shown, e.layout).children, e.children)
    const paths = changedPaths(shown, e).filter((p) => p !== 'children' || !inner)
    const where = editTarget(slide, e.id, s, paths, e)
    let next = b
    if (inner && b.type === 'group' && shown.type === 'group' && e.type === 'group') {
      const sx = shown.layout.w / b.layout.w
      const sy = shown.layout.h / b.layout.h
      const box = { x: b.layout.x + (e.layout.x - shown.layout.x) / sx, y: b.layout.y + (e.layout.y - shown.layout.y) / sy, w: e.layout.w / sx, h: e.layout.h / sy }
      next = { ...b, layout: box, children: setBounds(e, box).children }
      // The group is stored with a new box. What it changes to on its clicks is kept in step: a width or
      // height it takes on a click keeps its proportion to the stored one, and a place keeps its distance.
      const fx = box.w / b.layout.w
      const fy = box.h / b.layout.h
      const dx = box.x - b.layout.x
      const dy = box.y - b.layout.y
      out = {
        ...out,
        beats: out.beats.map((beat, bi) => ({
          ...beat,
          items: beat.items.map((i) => {
            // A module's items are written by the module (spec A4 M10), which follows the group's new box itself.
            if (i.target !== e.id || kindOf(i) !== 'change' || !i.set || i.use !== undefined) return i
            const then = boundsOf(changedAt(slide, b, bi + 1, true))
            const set = { ...i.set }
            if (typeof set['layout.w'] === 'number') set['layout.w'] = set['layout.w'] * fx
            if (typeof set['layout.h'] === 'number') set['layout.h'] = set['layout.h'] * fy
            if (typeof set['layout.x'] === 'number') set['layout.x'] = set['layout.x'] + dx * (then.w / b.layout.w)
            if (typeof set['layout.y'] === 'number') set['layout.y'] = set['layout.y'] + dy * (then.h / b.layout.h)
            return sameValue(set, i.set) ? i : { ...i, set }
          })
        }))
      }
    }
    for (const p of where.base) {
      if (inner && p.startsWith('layout.')) continue
      next = p === 'children' ? ({ ...next, children: (e as { children: Component[] }).children } as Component) : (setPath(next, p, getPath(e, p)) ?? next)
    }
    // With the group itself refitted, only what the click still shows differently has to be recorded.
    const record = inner ? where.record.filter((p) => !sameValue(getPath(changedAt({ ...out, components: [next] }, next, s, true), p), getPath(e, p))) : where.record
    if (record.length > 0) {
      const set = Object.fromEntries(record.map((p) => [p, getPath(e, p)]))
      const beat = out.beats[s - 1]!
      // Never a module's item (spec A4 M10): the edit gets its own, and a second animation of the same property is refused (M1).
      const mine = beat.items.find((i) => i.target === e.id && kindOf(i) === 'change' && i.use === undefined)
      const items = mine
        ? beat.items.map((i) => (i === mine ? { ...i, set: { ...i.set, ...set } } : i))
        : [...beat.items, { id: freeMotionId(out, `${e.id}-change`), target: e.id, clip: 'change', at: 0, set }]
      out = { ...out, beats: out.beats.map((x, i) => (i === s - 1 ? { ...x, items } : x)) }
    }
    return next
  })
  out = { ...out, components }
  // A copy that brought its own click animations (paste, duplicate: W12 A2) keeps them.
  const animated = new Set(out.beats.flatMap((b) => b.items.map((i) => i.target)))
  const appear = fresh.filter((id) => !animated.has(id))
  return appear.length > 0 ? setAppears(out, appear, s) : out
}

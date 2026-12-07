/**
 * Spec I4 (spec I section 8): the presses of Next recorded at capture become the slide's clicks (beats).
 *
 * - An element that became visible gets an enter clip, one that stopped being visible an exit clip.
 * - An element whose classes changed gets a class change (the `classes` clip, { add, remove }); the deck's
 *   own CSS transitions then animate it, so the author's motion is kept.
 * - The classes an element keeps as its own are the ones it has while it shows: a class change on the press
 *   that shows or hides it is how the deck shows or hides it, and is folded into the enter or exit clip.
 * - Targets may be objects at any depth (option a). A list whose items come in one per press, in order,
 *   becomes a text box that shows its paragraphs one by one.
 *
 * DOM-free, so it runs in the main process and in tests.
 */
import type { CapturedSlide, StepDiff, TransitionRan } from './htmlCapture'
import type { Beat, ClipUse } from './schema'

/** What an element of the captured slide became. */
export type StepPlace =
  /** An object of its own (top level or inside a group). `classes` = its classes at the last step. */
  | { kind: 'object'; id: string; classes: string[]; fixedClasses?: true }
  /** An item of a list that became a text box: paragraph `index` of `of`. */
  | { kind: 'paragraph'; owner: string; index: number; of: number }

export interface StepsResult {
  beats: Beat[]
  /** The classes each object keeps as its own, where they differ from the ones it had at the last step. */
  classes: Map<string, string[]>
  /** Text boxes that show their paragraphs one by one. */
  oneByOne: Set<string>
  /** What could not become an animation: why, and which element (its path, to name it in the report). */
  left: { why: string; path: string }[]
}

/** Options from the deck as a whole. */
export interface StepsOptions {
  /** A reveal.js deck: its fragment styles say how things come in. */
  reveal: boolean
  /** Whether the deck's CSS draws an element with these classes differently while it is reveal's current item. */
  styledCurrent?: (classes: string[]) => boolean
}

/** reveal.js marks the newest fragment with this; it means nothing to the deck's look. */
const REVEAL_BOOKKEEPING = new Set(['current-fragment'])

type Choice = { clip: string; params?: Record<string, number | string>; ms?: number; ease?: string; at?: number }

/** The SciStage ease closest to a CSS timing function. Kept in one place: once A2a lands, return cubic-bezier text as is. */
export function easeOf(css: string | undefined): ClipUse['ease'] | undefined {
  if (!css) return undefined
  const t = css.trim().toLowerCase()
  if (t === 'linear') return 'linear'
  if (t === 'ease-in') return 'speedUp'
  if (t === 'ease-out') return 'slowDown'
  if (t === 'ease' || t === 'ease-in-out') return 'smooth'
  if (t.startsWith('steps(') || t === 'step-start' || t === 'step-end') return 'hold'
  const m = /^cubic-bezier\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)$/.exec(t)
  if (!m) return undefined
  const [x1, y1, x2, y2] = m.slice(1).map(Number) as [number, number, number, number]
  if (y1 > 1 || y2 > 1) return 'overshoot'
  // Fast start (first handle steep) = slows down; slow start (last handle steep) = speeds up.
  const start = x1 === 0 ? Infinity : y1 / x1
  const end = x2 === 1 ? Infinity : (1 - y2) / (1 - x2)
  if (Math.abs(start - end) < 0.35 || (start > 1 && end > 1)) return start > 1 && end > 1 ? 'smooth' : 'linear'
  return start > end ? 'slowDown' : 'speedUp'
}

/** The offset a CSS transform value moves by, in px: translate(), translateX/Y(), translate3d(), matrix(), matrix3d(). */
export function translateOf(transform: string | undefined): { x: number; y: number } | null {
  if (!transform || transform === 'none') return null
  const px = (v: string | undefined): number => (v === undefined ? 0 : /^-?[\d.]+(px)?$/.test(v.trim()) ? parseFloat(v) : NaN)
  let x = 0
  let y = 0
  let any = false
  for (const m of transform.matchAll(/([a-zA-Z0-9]+)\(([^)]*)\)/g)) {
    const fn = m[1]!.toLowerCase()
    const a = m[2]!.split(',').map((s) => s.trim())
    if (fn === 'translate' || fn === 'translate3d') { x += px(a[0]); y += px(a[1]); any = true }
    else if (fn === 'translatex') { x += px(a[0]); any = true }
    else if (fn === 'translatey') { y += px(a[0]); any = true }
    else if (fn === 'matrix' && a.length === 6) { x += Number(a[4]); y += Number(a[5]); any = true }
    else if (fn === 'matrix3d' && a.length === 16) { x += Number(a[12]); y += Number(a[13]); any = true }
  }
  return any && Number.isFinite(x) && Number.isFinite(y) && (Math.abs(x) > 0.5 || Math.abs(y) > 0.5) ? { x, y } : null
}

/** The side an offset points to: a start below the end comes from the bottom. */
const sideOf = (o: { x: number; y: number }): string => (Math.abs(o.y) >= Math.abs(o.x) ? (o.y > 0 ? 'bottom' : 'top') : o.x > 0 ? 'right' : 'left')
const round = (v: number): number => Math.round(v)

/** reveal.js fragment styles (spec I 8: fade-up / fade-in / grow become rise / fade / zoom). */
const REVEAL_ENTER: Record<string, Choice> = {
  'fade-up': { clip: 'fly-in', params: { direction: 'bottom', distance: 40 } },
  'fade-down': { clip: 'fly-in', params: { direction: 'top', distance: 40 } },
  'fade-left': { clip: 'fly-in', params: { direction: 'right', distance: 40 } },
  'fade-right': { clip: 'fly-in', params: { direction: 'left', distance: 40 } },
  'fade-in': { clip: 'fade-in' },
  grow: { clip: 'zoom-in' }
}
const REVEAL_EXIT: Record<string, Choice> = { 'fade-out': { clip: 'fade-out' }, shrink: { clip: 'zoom-out' } }

/** How an element came in: its reveal style, else the CSS transition that ran (opacity = fade, opacity + move = rise), else appear. */
export function enterChoice(classes: string[], ran: TransitionRan | undefined, reveal: boolean): Choice {
  const timing = ran ? { ms: round(ran.ms), ...(easeOf(ran.ease) ? { ease: easeOf(ran.ease)! } : {}), ...(ran.delay > 0 ? { at: round(ran.delay) } : {}) } : {}
  if (reveal && classes.includes('fragment')) {
    const named = classes.map((c) => REVEAL_ENTER[c]).find(Boolean)
    // A plain reveal fragment fades in.
    return { ...(named ?? { clip: 'fade-in' }), ...timing }
  }
  if (!ran) return { clip: 'appear' }
  const fades = ran.props.includes('opacity')
  const moves = ran.props.some((p) => p === 'transform' || p === 'translate')
  const offset = moves ? translateOf(ran.from.transform ?? ran.from.translate) : null
  if (fades && offset) return { clip: 'fly-in', params: { direction: sideOf(offset), distance: round(Math.hypot(offset.x, offset.y)) }, ...timing }
  if (fades && !moves) return { clip: 'fade-in', ...timing }
  return { clip: 'appear' }
}

/** How an element left: the mirror of enterChoice (fade = fade out, fade + move = fly out towards where it went). */
export function exitChoice(classes: string[], ran: TransitionRan | undefined, reveal: boolean): Choice {
  const timing = ran ? { ms: round(ran.ms), ...(easeOf(ran.ease) ? { ease: easeOf(ran.ease)! } : {}), ...(ran.delay > 0 ? { at: round(ran.delay) } : {}) } : {}
  if (reveal && classes.includes('fragment')) {
    const named = classes.map((c) => REVEAL_EXIT[c]).find(Boolean)
    if (named) return { ...named, ...timing }
  }
  if (!ran) return { clip: 'disappear' }
  const fades = ran.props.includes('opacity')
  const moves = ran.props.some((p) => p === 'transform' || p === 'translate')
  const offset = moves ? translateOf(ran.to.transform ?? ran.to.translate) : null
  if (fades && offset) return { clip: 'fly-out', params: { direction: sideOf(offset), distance: round(Math.hypot(offset.x, offset.y)) }, ...timing }
  if (fades && !moves) return { clip: 'fade-out', ...timing }
  return { clip: 'disappear' }
}

const parentPath = (p: string): string | null => (p === '' ? null : p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')

/**
 * Turn one slide's recorded presses into beats. `places` says what each element path became; a path
 * with no place of its own is inside the nearest ancestor that has one (text inside a text box, say).
 */
export function stepsToBeats(slide: CapturedSlide, slideId: string, places: Map<string, StepPlace>, opts: StepsOptions): StepsResult {
  const { reveal } = opts
  const steps: StepDiff[] = slide.steps ?? []
  const left: StepsResult['left'] = []
  const leave = (why: string, path: string): void => {
    if (!left.some((l) => l.why === why && l.path === path)) left.push({ why, path })
  }
  const result: StepsResult = { beats: [], classes: new Map(), oneByOne: new Set(), left }
  if (steps.length === 0) return result
  const ignored = (c: string): boolean => reveal && REVEAL_BOOKKEEPING.has(c)

  // Where each path ends up: its own place, or "inside" the nearest ancestor's.
  const placeOf = (path: string): { place: StepPlace | null; own: boolean } => {
    const own = places.get(path)
    if (own) return { place: own, own: true }
    for (let p = parentPath(path); p !== null; p = parentPath(p)) {
      const up = places.get(p)
      if (up) return { place: up, own: false }
    }
    return { place: null, own: false }
  }

  // When each element shows and leaves (press numbers from 1; 0 = there from the start).
  const enters = new Map<string, number>()
  const exits = new Map<string, number>()
  const problems = new Set<string>()
  steps.forEach((d, i) => {
    const press = i + 1
    for (const p of d.shown) {
      if (exits.has(p) || enters.has(p)) problems.add(p)
      else enters.set(p, press)
    }
    for (const p of d.hidden) {
      if (exits.has(p)) problems.add(p)
      else exits.set(p, press)
    }
  })
  for (const p of problems) { enters.delete(p); exits.delete(p) }
  for (const p of problems) leave(SHOWS_TWICE, p)

  // Class changes, by object: the states before and after each press.
  type Change = { press: number; added: string[]; removed: string[] }
  const changes = new Map<string, Change[]>()
  steps.forEach((d, i) => {
    for (const c of d.classes) {
      const added = c.added.filter((x) => !ignored(x))
      const removed = c.removed.filter((x) => !ignored(x))
      if (added.length === 0 && removed.length === 0) continue
      const list = changes.get(c.path) ?? []
      list.push({ press: i + 1, added, removed })
      changes.set(c.path, list)
    }
  })

  // ---- items, by press
  const items: ClipUse[][] = steps.map(() => [])
  const used = new Set<string>()
  const itemId = (target: string, clip: string): string => {
    let id = `${target}-${clip}`
    for (let n = 2; used.has(id); n++) id = `${target}-${clip}-${n}`
    used.add(id)
    return id
  }
  const add = (press: number, target: string, c: Choice, extra: Partial<ClipUse> = {}): void => {
    items[press - 1]!.push({
      id: itemId(target, c.clip),
      target,
      clip: c.clip,
      at: c.at ?? 0,
      ...(c.ms !== undefined ? { ms: c.ms } : {}),
      ...(c.ease ? { ease: c.ease as ClipUse['ease'] } : {}),
      ...(c.params ? { params: c.params } : {}),
      ...extra
    })
  }

  // Lists whose items come in one per press, in order, from the press the first one shows.
  const paragraphs = new Map<string, Map<number, string>>()
  for (const [p, place] of places) if (place.kind === 'paragraph') {
    const m = paragraphs.get(place.owner) ?? new Map<number, string>()
    m.set(place.index, p)
    paragraphs.set(place.owner, m)
  }
  const handledParagraph = new Set<string>()
  for (const [owner, byIndex] of paragraphs) {
    const paths = [...byIndex.entries()].sort((a, b) => a[0] - b[0]).map(([, p]) => p)
    const shownAt = paths.map((p) => enters.get(p))
    if (shownAt.every((s) => s === undefined)) continue
    const first = shownAt[0]
    const inOrder = first !== undefined && shownAt.every((s, i) => s === first + i) && paths.every((p) => !exits.has(p))
    const ownerEnter = [...places].find(([, pl]) => pl.kind === 'object' && pl.id === owner)?.[0]
    if (!inOrder || (ownerEnter !== undefined && (enters.has(ownerEnter) || exits.has(ownerEnter)))) {
      leave(LIST_ORDER, paths[0]!.slice(0, paths[0]!.lastIndexOf('/')))
      paths.forEach((p) => handledParagraph.add(p))
      continue
    }
    const choices = paths.map((p, i) => enterChoice(classesAtEnd(slide, p), steps[first + i - 1]!.ran?.[p], reveal))
    add(first, owner, choices[0]!)
    if (choices.some((c) => JSON.stringify(c) !== JSON.stringify(choices[0]))) leave(LIST_EFFECTS, paths[0]!.slice(0, paths[0]!.lastIndexOf('/')))
    result.oneByOne.add(owner)
    paths.forEach((p) => handledParagraph.add(p))
  }

  // Enter and exit clips.
  const objectEnter = new Map<string, number>()
  const objectExit = new Map<string, number>()
  for (const [path, press] of enters) {
    if (handledParagraph.has(path)) continue
    const { place, own } = placeOf(path)
    if (!place || !own || place.kind !== 'object') { leave(whyNot(place, own), path); continue }
    add(press, place.id, enterChoice(place.classes, steps[press - 1]!.ran?.[path], reveal))
    objectEnter.set(path, press)
  }
  for (const [path, press] of exits) {
    if (handledParagraph.has(path)) { leave(ITEM_LEAVES, path); continue }
    const { place, own } = placeOf(path)
    if (!place || !own || place.kind !== 'object') { leave(whyNot(place, own), path); continue }
    add(press, place.id, exitChoice(place.classes, steps[press - 1]!.ran?.[path], reveal))
    objectExit.set(path, press)
  }

  // Class changes: the object keeps the classes it has while it shows; changes in between are clips.
  for (const [path, list] of changes) {
    const { place, own } = placeOf(path)
    const enter = objectEnter.get(path) ?? enters.get(path) ?? 0
    const exit = objectExit.get(path) ?? exits.get(path) ?? Infinity
    const between = list.filter((c) => c.press > enter && c.press < exit)
    // Classes as they were at each press, going back from the last step.
    const end = place?.kind === 'object' && own ? place.classes : classesAtEnd(slide, path)
    const at = (press: number): string[] => {
      let now = [...end]
      for (const c of [...list].reverse()) {
        if (c.press <= press) break
        now = now.filter((x) => !c.added.includes(x))
        for (const r of c.removed) if (!now.includes(r)) now.push(r)
      }
      return now
    }
    if (place?.kind !== 'object' || !own || place.fixedClasses) {
      if (between.length > 0 && !handledParagraph.has(path)) leave(place?.kind === 'object' && own ? KEPT_WHOLE : whyNot(place, own), path)
      continue
    }
    const keep = at(enter === 0 ? 0 : enter).filter((c) => !ignored(c))
    if (keep.join(' ') !== place.classes.join(' ')) result.classes.set(place.id, keep)
    for (const c of between) add(c.press, place.id, { clip: 'classes', params: { add: c.added.join(' '), remove: c.removed.join(' ') } })
  }
  // Objects whose only change is reveal's bookkeeping still lose it.
  for (const place of places.values()) {
    if (place.kind !== 'object' || result.classes.has(place.id)) continue
    const keep = place.classes.filter((c) => !ignored(c))
    if (keep.length !== place.classes.length) result.classes.set(place.id, keep)
  }

  // Moves: in a flow layout they follow from what appears, so they need nothing. A placed element (absolute
  // or fixed) that moved with no class change on it or around it was moved by the deck's code (inline style).
  const byPath = new Map(slide.elements.map((e) => [e.path, e]))
  steps.forEach((d) => {
    const changed = d.classes.filter((c) => c.added.some((x) => !ignored(x)) || c.removed.some((x) => !ignored(x))).map((c) => c.path)
    for (const p of d.moved) {
      const pos = byPath.get(p)?.position
      if (pos !== 'absolute' && pos !== 'fixed') continue
      const covered = changed.some((c) => c === p || c === '' || p.startsWith(c + '/'))
      if (!covered) leave(MOVED_BY_CODE, p)
    }
  })
  // reveal marks the newest item; where the deck's CSS styles that mark, the highlight is lost.
  if (reveal && opts.styledCurrent) {
    for (const d of steps) for (const c of d.classes) if (c.added.includes('current-fragment') && opts.styledCurrent(classesAtEnd(slide, c.path))) leave(CURRENT_HIGHLIGHT, c.path)
  }

  // In the order they sit on the slide.
  const key = (p: string): number[] => (p === '' ? [] : p.split('/').map(Number))
  left.sort((a, b) => {
    const x = key(a.path)
    const y = key(b.path)
    for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i]! - y[i]!
    return x.length - y.length
  })
  result.beats = items.map((list, i) => ({ id: `${slideId}-click-${i + 1}`, items: list }))
  return result
}

/**
 * From the deck's CSS: does a rule style reveal's current item for an element with these classes? Only the
 * part of a selector that names .current-fragment counts, and all its other classes must be on the element.
 */
export function currentFragmentStyler(css: string): (classes: string[]) => boolean {
  const compounds = [...css.matchAll(/[^\s{},>+~()]*\.current-fragment\b[^\s{},>+~()]*/g)].map((m) => [...m[0].matchAll(/\.([\w-]+)/g)].map((c) => c[1]!).filter((c) => c !== 'current-fragment'))
  return (classes) => compounds.some((need) => need.every((c) => classes.includes(c)))
}

export const SHOWS_TWICE = 'shows and hides more than once, so it stays as it is at the end'
export const LIST_ORDER = 'its items come in out of order or not all one by one, so the list shows whole from the start'
export const LIST_EFFECTS = 'its items came in with different effects; all now use the first item’s'
export const ITEM_LEAVES = 'a list item leaves on a click; it stays'
export const KEPT_WHOLE = 'its classes change on a click, but it is kept whole as HTML, so the change is not shown'
export const INSIDE = 'changes on a click inside a text box or HTML block; it shows as it is at the end'
export const ON_SLIDE = 'the slide itself changes on a click; not kept'
export const MOVED_BY_CODE = 'the deck’s code moves it on a click; it stays where it ends'
export const CURRENT_HIGHLIGHT = 'highlight of the current item not kept'

function whyNot(place: StepPlace | null, own: boolean): string {
  if (!place) return ON_SLIDE
  if (place.kind === 'paragraph') return INSIDE
  return own ? KEPT_WHOLE : INSIDE
}

/** A short name for an element in the report: its tag and the start of its text ("the li “Two robots…”"). */
export function nameOf(slide: CapturedSlide, path: string): string {
  type N = NonNullable<CapturedSlide['tree']>
  const find = (n: N): N | null => {
    if (n.path === path) return n
    for (const c of n.children) if (typeof c !== 'string') { const f = find(c); if (f) return f }
    return null
  }
  const n = slide.tree ? find(slide.tree) : null
  if (!n) return 'an element'
  const text = (x: N | string): string => (typeof x === 'string' ? x : x.children.map(text).join(' '))
  const t = text(n).replace(/\s+/g, ' ').trim()
  const words = t.length > 28 ? t.slice(0, 27).trimEnd() + '…' : t
  const what = n.tag === 'ul' || n.tag === 'ol' ? 'list' : n.tag === 'li' ? 'list item' : n.tag === 'img' ? 'picture' : /^h[1-6]$/.test(n.tag) ? 'heading' : n.tag === 'p' ? 'paragraph' : `<${n.tag}>`
  return words ? `the ${what} “${words}”` : `the ${what}`
}

/** The classes of an element at the last step, from the captured tree (each node carries its path). */
function classesAtEnd(slide: CapturedSlide, path: string): string[] {
  type N = NonNullable<CapturedSlide['tree']>
  const find = (n: N): N | null => {
    if (n.path === path) return n
    for (const c of n.children) if (typeof c !== 'string' && (path === c.path || path.startsWith(c.path + '/') || c.path === '')) { const f = find(c); if (f) return f }
    return null
  }
  const n = slide.tree ? find(slide.tree) : null
  return (n?.attrs['class'] ?? '').split(/\s+/).filter(Boolean)
}

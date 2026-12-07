import { clipDef, type MotionLib } from '@core/clips'
import { boundsOf } from '@core/geometry'
import { isVisibleAt, itemLength, keyframesFor, objectAt, paragraphEnter, type Anim } from '@core/motion'
import { triggerEnds } from '@core/triggers'
import type { ClipUse, Component } from '@core/schema'
import { lineParts, shapePath } from '../components/Shapes'
import type { Slide } from '@core/schema'
import { resolveColor, type Theme } from '@core/theme'

// Playing a click with the Web Animations API. motion.ts says what to animate as plain data;
// this file finds the elements and starts the animations. The same code runs in the slide show,
// in the editor's preview and in the exported player.

/** The elements of a drawn object that a part of an animation runs on. */
function partsOf(el: HTMLElement, a: Anim): { el: Element; css: string }[] {
  const one = (sel: string, css = a.css): { el: Element; css: string }[] => [...el.querySelectorAll(sel)].map((x) => ({ el: x, css }))
  switch (a.part) {
    case 'box':
      return [{ el, css: a.css }]
    case 'look':
      return one(':scope > .shape, :scope > .media')
    case 'fill':
      return one(':scope > .shape > svg > path')
    case 'text':
      return one(':scope > .rt-box > .rt, :scope > .latex, :scope > .shape > .shape-text .rt')
    case 'stroke':
      // A line's ends (arrow heads, dots) are filled with the line's colour.
      return [...one(':scope > .shape > svg > path, :scope > svg.line > line:not(.line-hit)'), ...one(':scope > svg.line > polygon, :scope > svg.line > circle', 'fill')]
    case 'outline':
      return one(':scope > .shape > svg > path, :scope > svg.line > line:not(.line-hit)')
    case 'line':
      // Drawn frame by frame (see moveEnds), not by keyframes.
      return []
  }
}

const COLOURED = ['fill', 'stroke', 'color']

/** Start one animation on an object's element. Returns what is running, so that it can be ended early. */
/** How a trigger (spec A3) times its animations instead: held at the end, looped, there and back. */
interface Timing {
  fill?: FillMode
  iterations?: number
  direction?: PlaybackDirection
}

function start(el: HTMLElement, a: Anim, theme: Theme, stay: boolean, t: Timing = {}): Animation[] {
  const out: Animation[] = []
  for (const part of partsOf(el, a)) {
    const frames = a.keyframes.map((k) => ({
      offset: k.offset,
      [part.css]: COLOURED.includes(a.css) && typeof k.value === 'string' ? resolveColor(k.value, theme) : k.value,
      ...(k.easing ? { easing: k.easing } : {})
    }))
    const target = part.el as SVGElement | HTMLElement
    let undo: (() => void) | null = null
    if (a.part === 'outline') {
      // Drawing along the line: its length counts as 1, and one dash of that length slides into place.
      const before = { length: target.getAttribute('pathLength'), dash: target.style.strokeDasharray }
      target.setAttribute('pathLength', '1')
      target.style.strokeDasharray = '1'
      undo = () => {
        if (before.length === null) target.removeAttribute('pathLength')
        else target.setAttribute('pathLength', before.length)
        target.style.strokeDasharray = before.dash
      }
    }
    // "backwards" holds the first frame while the animation waits for its turn, so nothing shows early.
    // An object that leaves keeps its last frame until it is taken away.
    const anim = target.animate(frames, { delay: a.delay, duration: a.duration, easing: a.easing, iterations: t.iterations ?? a.iterations, direction: t.direction ?? 'normal', fill: t.fill ?? (stay ? 'both' : 'backwards') })
    if (undo) {
      const done = undo
      anim.addEventListener('finish', done)
      anim.addEventListener('cancel', done)
    }
    out.push(anim)
  }
  // The ends of a line that is being drawn come in with it.
  if (a.part === 'outline') {
    for (const cap of el.querySelectorAll(':scope > svg.line > polygon, :scope > svg.line > circle')) {
      out.push(cap.animate([{ opacity: 0 }, { opacity: 0, offset: 0.7 }, { opacity: 1 }], { delay: a.delay, duration: a.duration, fill: t.fill ?? 'backwards' }))
    }
  }
  return out
}

/**
 * Start the animations of an object that the HTML layer draws (a slide of an imported deck), on its own
 * element in the slide's shadow root. The page's CSS places that element, so:
 * - a move is a shift from where the element is drawn (`translate`, added to what the page gives it),
 *   never left/top, which mean nothing for an element in the page flow;
 * - a change of size plays only on a freely placed element, whose size is SciStage's;
 * - a colour that stands for "its own colour" is left out of the frame, so the page's colour is used.
 * `drawn` is the object as React has drawn it. `changeOnly` is a Change: only place, size and turn play.
 */
function startHtml(el: Element, anims: Anim[], drawn: Component, theme: Theme, stay: boolean, changeOnly: boolean, t: Timing = {}): Animation[] {
  const free = el.hasAttribute('data-ss-free')
  const at = boundsOf(drawn)
  const own = drawn.type === 'text' || drawn.type === 'latex' ? drawn.props.color : undefined
  const out: Animation[] = []
  for (const a of anims) {
    if (a.inside) continue
    let css = a.css
    let composite: CompositeOperation = 'replace'
    let valueOf = (v: string | number): string | number | undefined => v
    if (a.part === 'box' && (a.css === 'left' || a.css === 'top')) {
      const x = a.css === 'left'
      css = 'translate'
      composite = 'add'
      valueOf = (v) => (x ? `${parseFloat(String(v)) - at.x}px 0px` : `0px ${parseFloat(String(v)) - at.y}px`)
    } else if (a.part === 'box' && (a.css === 'width' || a.css === 'height')) {
      if (!free) continue
    } else if (a.part === 'text' && a.css === 'color' && !changeOnly) {
      valueOf = (v) => (v === own ? undefined : typeof v === 'string' ? resolveColor(v, theme) : v)
    } else if (a.part !== 'box') continue
    const frames = a.keyframes.map((k) => {
      const v = valueOf(k.value)
      return { offset: k.offset, ...(v === undefined ? {} : { [css]: v }), ...(k.easing ? { easing: k.easing } : {}) }
    })
    out.push(el.animate(frames, { delay: a.delay, duration: a.duration, easing: a.easing, iterations: t.iterations ?? a.iterations, direction: t.direction ?? 'normal', fill: t.fill ?? (stay ? 'both' : 'backwards'), composite }))
  }
  return out
}

/**
 * A line going from one pair of ends to another. Its parts are SVG attributes, which keyframes cannot
 * set, so an animation without keyframes keeps the time (delay, length, curve; it ends and is cancelled
 * like the others) and every frame the line is drawn for the moment that animation is at.
 */
function moveEnds(el: HTMLElement, a: Anim, to: Component | null, redraw: (() => void)[]): Animation[] {
  const svg = el.querySelector(':scope > svg.line')
  if (!svg || !to || to.type !== 'line') return []
  const ends = a.keyframes.map((k) => JSON.parse(String(k.value)) as [[number, number], [number, number]])
  const [from, till] = [ends[0]!, ends.at(-1)!]
  const origin = boundsOf(to)
  const timer = svg.animate([], { delay: a.delay, duration: a.duration, easing: a.easing, fill: 'backwards' })
  const set = (node: Element | null, values: Record<string, number | string>): void => {
    if (node) for (const [k, v] of Object.entries(values)) node.setAttribute(k, String(v))
  }
  const draw = (t: number): void => {
    const at = (i: 0 | 1): [number, number] => [from[i][0] + (till[i][0] - from[i][0]) * t - origin.x, from[i][1] + (till[i][1] - from[i][1]) * t - origin.y]
    const [p, q] = [at(0), at(1)]
    const parts = lineParts(p, q, to.props.stroke.width, to.props.startCap, to.props.endCap)
    set(svg.querySelector('line.line-hit'), { x1: p[0], y1: p[1], x2: q[0], y2: q[1] })
    set(svg.querySelector('line:not(.line-hit)'), { x1: parts.shaft[0][0], y1: parts.shaft[0][1], x2: parts.shaft[1][0], y2: parts.shaft[1][1] })
    for (const [name, cap] of [['start', parts.start], ['end', parts.end]] as const) {
      if (cap) set(svg.querySelector(`.cap-${name}`), cap.kind === 'dot' ? { cx: cap.cx, cy: cap.cy } : { points: cap.points })
    }
  }
  let frame = 0
  const tick = (): void => {
    const state = timer.playState
    if (state === 'idle') return draw(1)
    // Held at a moment (the timeline's playhead): draw that moment once. There is no progress once the time is past the end.
    const timing = timer.effect?.getComputedTiming()
    const over = state === 'finished' || Number(timer.currentTime ?? 0) >= Number(timing?.endTime ?? 0)
    draw(over ? 1 : (timing?.progress ?? 0))
    if (state === 'running') frame = requestAnimationFrame(tick)
  }
  // Moved to another moment by hand: draw again, and follow if it runs.
  redraw.push(() => {
    cancelAnimationFrame(frame)
    tick()
  })
  const end = (): void => {
    cancelAnimationFrame(frame)
    draw(1)
  }
  timer.addEventListener('finish', end)
  timer.addEventListener('cancel', end)
  tick()
  return [timer]
}

/** A click that is playing: it can be ended, and (for the timeline) held at a moment or let run from one. */
export interface Playing {
  /** End everything at once. */
  stop(): void
  /** Hold every animation at `ms` after the click. */
  hold(ms: number): void
  /** Let it run on from `ms` after the click. */
  runFrom(ms: number): void
}

/**
 * A shape whose box changes size. Its outline is an SVG path made for one size, and keyframes cannot make
 * it again, so while the size animates the path is made every frame for the size the box has then. Without
 * this the shape is drawn at its end size from the first frame and only its text follows the box.
 */
function followSize(el: HTMLElement, shape: Component | null, sizing: Animation[]): void {
  const svg = el.querySelector(':scope > .shape > svg')
  const path = svg?.querySelector(':scope > path')
  if (!svg || !path || !shape || shape.type !== 'shape' || sizing.length === 0) return
  const draw = (w: number, h: number): void => {
    svg.setAttribute('width', String(w))
    svg.setAttribute('height', String(h))
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`)
    path.setAttribute('d', shapePath(shape.props.shape, w, h, shape.props.stroke.width / 2, shape.props.radius))
  }
  const tick = (): void => {
    // The size the box has now. Once the animations are over or were ended early that is the size the slide
    // gives it, which may already be that of another click, so it is read here and not taken from `shape`.
    // An element that was taken away (the show was closed halfway) or is not drawn has no size to read.
    if (!el.isConnected) return
    const box = getComputedStyle(el)
    const [w, h] = [parseFloat(box.width), parseFloat(box.height)]
    if (Number.isFinite(w) && Number.isFinite(h)) draw(w, h)
    if (sizing.some((a) => a.playState === 'running' || a.playState === 'paused')) requestAnimationFrame(tick)
  }
  tick()
}

/** The object inside a group that `path` leads to, by ids from the group down. */
function insideOf(c: Component | null, path: string[] | undefined): Component | null {
  let at = c
  for (const id of path ?? []) at = at?.type === 'group' ? (at.children.find((k) => k.id === id) ?? null) : null
  return at
}

/**
 * Play click `step` of a slide on a stage that already shows the state after that click (objects that
 * leave on it are still drawn as they were). `onLeft` is called for each leaving object when its
 * animations are over (`atOnce`: it had none). Returns what is playing: to end it, or to hold it at a moment.
 */
export function playClick(stage: HTMLElement, slide: Slide, step: number, theme: Theme, lib: MotionLib, onLeft: (id: string, atOnce: boolean) => void, pageRoot?: ParentNode): Playing {
  const beat = slide.beats[step - 1]
  const running: Animation[] = []
  const redraw: (() => void)[] = []
  let stopped = false
  const ownEl = (id: string): HTMLElement | undefined => [...stage.children].find((x): x is HTMLElement => x instanceof HTMLElement && x.dataset.id === id)
  // The objects of an imported HTML slide are drawn in the shadow root of the slide's HTML layer
  // (or, in an exported page, in the page itself: `pageRoot`).
  const page = pageRoot ?? stage.querySelector(':scope > .html-host')?.shadowRoot ?? null
  const pageEl = (id: string): Element | null => page?.querySelector(`[data-ss-id="${CSS.escape(id)}"]`) ?? null
  for (const item of beat?.items ?? []) {
    const def = clipDef(item.clip, lib)
    const el = ownEl(item.target)
    if (!def) continue
    const from = isVisibleAt(slide, item.target, step - 1) ? objectAt(slide, item.target, step - 1) : null
    const to = isVisibleAt(slide, item.target, step) ? objectAt(slide, item.target, step) : null
    const leaves = def.kind === 'exit'
    /** The element an animation runs on: the object's own, or that of an object inside it when it is a group. */
    const elementOf = (a: Anim): HTMLElement | null => {
      let at: HTMLElement | null = el ?? null
      for (const id of a.inside ?? []) at = at ? ([...at.children].find((x): x is HTMLElement => x instanceof HTMLElement && x.dataset.id === id) ?? null) : null
      return at
    }
    /** The animations of width and height, by the element they run on. */
    const sizing = new Map<HTMLElement, { shape: Component | null; anims: Animation[] }>()
    const mine = el
      ? keyframesFor(item, def, from, to, lib).flatMap((a) => {
          const on = elementOf(a)
          if (!on) return []
          if (a.part === 'line') return moveEnds(on, a, to, redraw)
          const started = start(on, a, theme, leaves)
          if (a.part === 'box' && (a.css === 'width' || a.css === 'height')) {
            const known = sizing.get(on) ?? { shape: insideOf(to ?? from, a.inside), anims: [] }
            known.anims.push(...started)
            sizing.set(on, known)
          }
          return started
        })
      : []
    for (const [on, { shape, anims }] of sizing) followSize(on, shape, anims)
    const inPage = el ? null : pageEl(item.target)
    const drawn = to ?? from
    if (inPage && drawn) mine.push(...startHtml(inPage, keyframesFor(item, def, from, to, lib), drawn, theme, leaves, def.tracks === 'auto'))
    running.push(...mine)
    if (leaves) {
      // With nothing to play (Disappear right on the click) it is gone at once, also while the click is held at a moment.
      const atOnce = mine.length === 0
      void Promise.all(mine.map((a) => a.finished)).then(
        () => !stopped && onLeft(item.target, atOnce),
        () => undefined
      )
    }
  }
  // A text box that shows its paragraphs one by one: the paragraph of this click comes in the way the box did.
  for (const c of slide.components) {
    const enter = paragraphEnter(slide, c, step, lib)
    const def = enter ? clipDef(enter.item.clip, lib) : undefined
    if (!enter || !def) continue
    const shown = objectAt(slide, c.id, step)
    const boxAnims = keyframesFor(enter.item, def, null, shown, lib).filter((a) => a.part === 'box')
    const paragraph = ownEl(c.id)?.querySelectorAll<HTMLElement>(':scope > .rt-box > .rt > *')[enter.paragraph]
    // What moves the whole box (fade, fly, zoom, wipe) moves the paragraph; the rest has no meaning for one paragraph.
    if (paragraph) for (const a of boxAnims) running.push(...start(paragraph, a, theme, false))
    // In an imported HTML slide the paragraph is its own element (a list item, a <p>) and carries its number.
    const inPage = paragraph || !shown ? null : (pageEl(c.id)?.querySelector(`[data-ss-para="${enter.paragraph}"]`) ?? null)
    if (inPage && shown) running.push(...startHtml(inPage, boxAnims, shown, theme, false, false))
  }
  const at = (ms: number, run: boolean): void => {
    for (const a of running) {
      a.pause()
      a.currentTime = ms
      // play() on an animation that is already over would start it again from the beginning.
      const end = Number(a.effect?.getComputedTiming().endTime ?? 0)
      if (run && ms < end) a.play()
    }
    for (const draw of redraw) draw()
  }
  return {
    stop: () => {
      stopped = true
      for (const a of running) a.cancel()
    },
    hold: (ms) => at(ms, false),
    runFrom: (ms) => at(ms, true)
  }
}

// ---- triggers (spec A3) ------------------------------------------------------------------------
// A trigger's items play like a click's, on the slide as React has drawn it for the current click.
// That drawing never includes triggers (stateAt ignores them), so a trigger's animations hold their
// last frame ("open") until they are played back, and are cancelled when the click or slide changes.

/** One animation stretched over the whole period of a looping trigger, so that all items loop together. */
function periodic(a: Anim, period: number): Anim {
  if (period <= 0 || a.keyframes.length === 0) return a
  const keys: Anim['keyframes'] = [{ offset: 0, value: a.keyframes[0]!.value }]
  for (let r = 0; r < a.iterations; r++) {
    for (const k of a.keyframes) keys.push({ offset: Math.min(1, (a.delay + (r + k.offset) * a.duration) / period), value: k.value, easing: k.easing ?? a.easing })
  }
  keys.push({ offset: 1, value: a.keyframes.at(-1)!.value })
  return { ...a, keyframes: keys, delay: 0, duration: period, easing: 'linear', iterations: 1 }
}

/** A class change of a trigger on one element: what it adds and takes away there, and whether it is in place. */
interface ClassOp {
  el: Element
  add: string[]
  remove: string[]
  on: boolean
}

const classWords = (v: unknown): string[] => (typeof v === 'string' ? v.split(/\s+/).filter(Boolean) : [])

function setClasses(op: ClassOp, on: boolean): void {
  if (op.on === on) return
  op.on = on
  for (const c of on ? op.remove : op.add) op.el.classList.remove(c)
  for (const c of on ? op.add : op.remove) op.el.classList.add(c)
}

/** The deck's CSS transitions running on the element and inside it (they start once styles are worked out). */
function transitionsOf(op: ClassOp): Animation[] {
  getComputedStyle(op.el).opacity
  return op.el.getAnimations({ subtree: true }).filter((a) => typeof CSSTransition !== 'undefined' && a instanceof CSSTransition)
}

function transitionsDone(op: ClassOp): Promise<unknown> {
  return Promise.all(transitionsOf(op).map((a) => a.finished))
}

function jumpTransitions(op: ClassOp): void {
  for (const a of transitionsOf(op)) {
    try {
      a.finish()
    } catch {
      // An endless one has no end to jump to.
    }
  }
}

/** What is playing for one trigger. */
export interface TriggerRun {
  /** Play the other way from wherever it is now (toggle: close, or open again). Resolves when it settles at either end. */
  reverse(): Promise<void>
  /** Jump to the end at once (reduced motion). */
  finishNow(): void
  /** Take everything away at once, with no animation: the slide is as React draws it. */
  cancel(): void
}

/**
 * Play a trigger's items on a stage that shows click `step` of the slide. `loops`: how many times an open
 * trigger plays (Infinity = forever); a change then goes there and back each time. Objects that a trigger
 * brings in are drawn hidden by the stage (.trigger-waiting / data-ss-waiting) and shown here.
 */
export function playTrigger(stage: HTMLElement, slide: Slide, step: number, items: ClipUse[], theme: Theme, lib: MotionLib, loops = 1, pageRoot?: ParentNode): TriggerRun {
  const running: Animation[] = []
  const ownEl = (id: string): HTMLElement | undefined => [...stage.children].find((x): x is HTMLElement => x instanceof HTMLElement && x.dataset.id === id)
  const page = pageRoot ?? stage.querySelector(':scope > .html-host')?.shadowRoot ?? null
  const pageEl = (id: string): Element | null => page?.querySelector(`[data-ss-id="${CSS.escape(id)}"]`) ?? null
  const looping = loops > 1 || loops === Infinity
  const period = looping ? Math.max(0, ...items.map((i) => i.at + itemLength(i, lib))) : 0
  // Class changes of an imported element (spec I 8): SciStage only changes the classes, at the item's time,
  // and the deck's own CSS transitions draw the motion. Played back, the classes go back the same way.
  const classOps: ClassOp[] = []
  let forward = true
  /** Shapes whose size animates: followed again each time the trigger turns round. */
  const follows: (() => void)[] = []
  for (const item of items) {
    const def = clipDef(item.clip, lib)
    if (!def) continue
    if (item.clip === 'classes') {
      const el = ownEl(item.target) ?? pageEl(item.target)
      if (!el) continue
      const add = classWords(item.params?.['add']).filter((c) => !el.classList.contains(c))
      const remove = classWords(item.params?.['remove']).filter((c) => el.classList.contains(c))
      const op: ClassOp = { el, add, remove, on: false }
      // A timer for the item's start, so the change waits as long as the item says (and turns back with the rest).
      const timer = el.animate([], { delay: item.at, duration: 1, fill: 'both' })
      timer.addEventListener('finish', () => {
        if (forward) setClasses(op, true)
      })
      running.push(timer)
      classOps.push(op)
      continue
    }
    const { from, to } = triggerEnds(slide, step, item)
    const change = def.kind === 'change'
    const timing = { fill: 'both' as FillMode, iterations: looping ? (change ? loops * 2 : loops) : undefined, direction: (looping && change ? 'alternate' : 'normal') as PlaybackDirection }
    const anims = keyframesFor(item, def, from, to, lib).map((a) => (looping ? periodic(a, period) : a))
    const el = ownEl(item.target)
    const inPage = el ? null : pageEl(item.target)
    const target: Element | null = el ?? inPage
    if (!target) continue
    if (el) {
      // A shape that changes size is drawn again for each size, as on a click (followSize).
      const sizing = new Map<HTMLElement, { shape: Component | null; anims: Animation[] }>()
      for (const a of anims) {
        if (a.part === 'line') continue
        // An object inside the animated group: its own element, found by the ids that lead to it.
        let on: HTMLElement | null = el
        for (const id of a.inside ?? []) on = on ? ([...on.children].find((x): x is HTMLElement => x instanceof HTMLElement && x.dataset.id === id) ?? null) : null
        if (!on) continue
        const started = start(on, a, theme, true, timing)
        running.push(...started)
        if (a.part === 'box' && (a.css === 'width' || a.css === 'height')) {
          const known = sizing.get(on) ?? { shape: insideOf(to ?? from, a.inside), anims: [] }
          known.anims.push(...started)
          sizing.set(on, known)
        }
      }
      for (const [on, { shape, anims: sized }] of sizing) {
        followSize(on, shape, sized)
        follows.push(() => followSize(on, shape, sized))
      }
    // The page draws the object as the click left it (from), so moves are measured from there; one that comes in is drawn where it lands.
    } else if (inPage && (from ?? to)) running.push(...startHtml(inPage, anims, (from ?? to)!, theme, true, def.tracks === 'auto', timing))
    // Coming in and leaving: shown from its start, hidden at its end, whatever the clip's own tracks do.
    if (def.kind === 'enter' || def.kind === 'exit') {
      const frames = def.kind === 'enter' ? [{ visibility: 'hidden' }, { visibility: 'visible' }] : [{ visibility: 'visible' }, { visibility: 'hidden' }]
      running.push(target.animate(frames, { delay: item.at, duration: Math.max(1, itemLength(item, lib)), fill: 'both' }))
    }
  }
  return {
    reverse: () => {
      // Flips direction from wherever each animation is; pressed again while closing, it opens again.
      // The caller decides what to do once it settles (the stage takes a closed trigger away).
      forward = !forward
      for (const a of running) a.reverse()
      for (const f of follows) f()
      // Closing: classes that were changed go back now, and the deck's transitions turn round from where they are.
      if (!forward) for (const op of classOps) if (op.on) setClasses(op, false)
      return Promise.all([...running.map((a) => a.finished), ...classOps.map(transitionsDone)]).then(
        () => undefined,
        () => undefined
      )
    },
    finishNow: () => {
      for (const a of running) {
        try {
          a.finish()
        } catch {
          // A loop that runs forever has no end to jump to.
        }
      }
      for (const op of classOps) {
        setClasses(op, forward)
        jumpTransitions(op)
      }
    },
    cancel: () => {
      for (const a of running) a.cancel()
      // Back to the classes the page draws, at once: the deck's transitions jump to their end.
      for (const op of classOps) {
        if (!op.on) continue
        setClasses(op, false)
        jumpTransitions(op)
      }
    }
  }
}

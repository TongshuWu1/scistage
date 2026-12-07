import { clipDef } from '@core/clips'
import { boundsOf } from '@core/geometry'
import { isVisibleAt, keyframesFor, objectAt, paragraphEnter, type Anim } from '@core/motion'
import type { Component } from '@core/schema'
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
function start(el: HTMLElement, a: Anim, theme: Theme, stay: boolean): Animation[] {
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
    const anim = target.animate(frames, { delay: a.delay, duration: a.duration, easing: a.easing, iterations: a.iterations, fill: stay ? 'both' : 'backwards' })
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
      out.push(cap.animate([{ opacity: 0 }, { opacity: 0, offset: 0.7 }, { opacity: 1 }], { delay: a.delay, duration: a.duration, fill: 'backwards' }))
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
function startHtml(el: Element, anims: Anim[], drawn: Component, theme: Theme, stay: boolean, changeOnly: boolean): Animation[] {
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
    out.push(el.animate(frames, { delay: a.delay, duration: a.duration, easing: a.easing, iterations: a.iterations, fill: stay ? 'both' : 'backwards', composite }))
  }
  return out
}

/**
 * A line going from one pair of ends to another. Its parts are SVG attributes, which keyframes cannot
 * set, so an animation without keyframes keeps the time (delay, length, curve; it ends and is cancelled
 * like the others) and every frame the line is drawn for the moment that animation is at.
 */
function moveEnds(el: HTMLElement, a: Anim, to: Component | null): Animation[] {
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
    if (state === 'idle' || state === 'finished') return draw(1)
    draw(timer.effect?.getComputedTiming().progress ?? 0)
    frame = requestAnimationFrame(tick)
  }
  const end = (): void => {
    cancelAnimationFrame(frame)
    draw(1)
  }
  timer.addEventListener('finish', end)
  timer.addEventListener('cancel', end)
  tick()
  return [timer]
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
    const box = getComputedStyle(el)
    draw(parseFloat(box.width), parseFloat(box.height))
    if (el.isConnected && sizing.some((a) => a.playState === 'running' || a.playState === 'paused')) requestAnimationFrame(tick)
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
 * animations are over. Returns a function that ends everything at once.
 */
export function playClick(stage: HTMLElement, slide: Slide, step: number, theme: Theme, onLeft: (id: string) => void): () => void {
  const beat = slide.beats[step - 1]
  const running: Animation[] = []
  let stopped = false
  const ownEl = (id: string): HTMLElement | undefined => [...stage.children].find((x): x is HTMLElement => x instanceof HTMLElement && x.dataset.id === id)
  // The objects of an imported HTML slide are drawn in the shadow root of the slide's HTML layer.
  const page = stage.querySelector(':scope > .html-host')?.shadowRoot ?? null
  const pageEl = (id: string): Element | null => page?.querySelector(`[data-ss-id="${CSS.escape(id)}"]`) ?? null
  for (const item of beat?.items ?? []) {
    const def = clipDef(item.clip)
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
      ? keyframesFor(item, def, from, to).flatMap((a) => {
          const on = elementOf(a)
          if (!on) return []
          if (a.part === 'line') return moveEnds(on, a, to)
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
    if (inPage && drawn) mine.push(...startHtml(inPage, keyframesFor(item, def, from, to), drawn, theme, leaves, def.tracks === 'auto'))
    running.push(...mine)
    if (leaves) {
      void Promise.all(mine.map((a) => a.finished)).then(
        () => !stopped && onLeft(item.target),
        () => undefined
      )
    }
  }
  // A text box that shows its paragraphs one by one: the paragraph of this click comes in the way the box did.
  for (const c of slide.components) {
    const enter = paragraphEnter(slide, c, step)
    const def = enter ? clipDef(enter.item.clip) : undefined
    if (!enter || !def) continue
    const shown = objectAt(slide, c.id, step)
    const boxAnims = keyframesFor(enter.item, def, null, shown).filter((a) => a.part === 'box')
    const paragraph = ownEl(c.id)?.querySelectorAll<HTMLElement>(':scope > .rt-box > .rt > *')[enter.paragraph]
    // What moves the whole box (fade, fly, zoom, wipe) moves the paragraph; the rest has no meaning for one paragraph.
    if (paragraph) for (const a of boxAnims) running.push(...start(paragraph, a, theme, false))
    // In an imported HTML slide the paragraph is its own element (a list item, a <p>) and carries its number.
    const inPage = paragraph || !shown ? null : (pageEl(c.id)?.querySelector(`[data-ss-para="${enter.paragraph}"]`) ?? null)
    if (inPage && shown) running.push(...startHtml(inPage, boxAnims, shown, theme, false, false))
  }
  return () => {
    stopped = true
    for (const a of running) a.cancel()
  }
}

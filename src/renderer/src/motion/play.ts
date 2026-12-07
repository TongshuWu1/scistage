import { clipDef } from '@core/clips'
import { boundsOf } from '@core/geometry'
import { isVisibleAt, keyframesFor, objectAt, paragraphEnter, type Anim } from '@core/motion'
import type { Component } from '@core/schema'
import { lineParts } from '../components/Shapes'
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
 * Play click `step` of a slide on a stage that already shows the state after that click (objects that
 * leave on it are still drawn as they were). `onLeft` is called for each leaving object when its
 * animations are over. Returns a function that ends everything at once.
 */
export function playClick(stage: HTMLElement, slide: Slide, step: number, theme: Theme, onLeft: (id: string) => void): () => void {
  const beat = slide.beats[step - 1]
  const running: Animation[] = []
  let stopped = false
  for (const item of beat?.items ?? []) {
    const def = clipDef(item.clip)
    const el = [...stage.children].find((x): x is HTMLElement => x instanceof HTMLElement && x.dataset.id === item.target)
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
    const mine = el
      ? keyframesFor(item, def, from, to).flatMap((a) => {
          const on = elementOf(a)
          if (!on) return []
          return a.part === 'line' ? moveEnds(on, a, to) : start(on, a, theme, leaves)
        })
      : []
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
    const el = [...stage.children].find((x): x is HTMLElement => x instanceof HTMLElement && x.dataset.id === c.id)
    const paragraph = el?.querySelectorAll<HTMLElement>(':scope > .rt-box > .rt > *')[enter?.paragraph ?? -1]
    if (!enter || !def || !paragraph) continue
    const shown = objectAt(slide, c.id, step)
    // What moves the whole box (fade, fly, zoom, wipe) moves the paragraph; the rest has no meaning for one paragraph.
    for (const a of keyframesFor(enter.item, def, null, shown)) if (a.part === 'box') running.push(...start(paragraph, a, theme, false))
  }
  return () => {
    stopped = true
    for (const a of running) a.cancel()
  }
}

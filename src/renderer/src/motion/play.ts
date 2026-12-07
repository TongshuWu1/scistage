import { clipDef } from '@core/clips'
import { isVisibleAt, keyframesFor, objectAt, type Anim } from '@core/motion'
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
          return on ? start(on, a, theme, leaves) : []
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
  return () => {
    stopped = true
    for (const a of running) a.cancel()
  }
}

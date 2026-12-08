import { visualBounds } from '../core/geometry'
import type { RichText } from '../core/richtext'
import type { Component, Deck, Layout, Slide } from '../core/schema'
import { findObject } from '../core/motion'
import { moduleDef, useMismatches } from '../core/modules'
import { motionClashes } from '../core/triggers'
import { resolveColor, type Background, type Theme } from '../core/theme'
import { MARGIN_PX, MIN_TEXT_PX, TOP_SHARE } from './tools'

export { limitsInGuide, MARGIN_PX, MIN_TEXT_PX, TOP_SHARE } from './tools'

/**
 * check_slide (spec M1): problems a person would see on a slide, each with the object and one sentence.
 * Pure: whether text fits its box can only be measured in a real layout, so that list comes in from outside.
 */

export type ProblemKind = 'overflow' | 'offCanvas' | 'overlap' | 'smallText' | 'contrast' | 'margin' | 'topHeavy' | 'motionClash' | 'useMismatch'
export interface Problem {
  id: string
  kind: ProblemKind
  message: string
  /** Advice, not a problem: the slide works, but would look better (margins, unused room). */
  advice?: true
}

// The limits the guide states (in src/mcp/tools.ts): get_guide fills them in (limitsInGuide), so the two never differ.
/** WCAG's floor for large text. Slide text is large; below this it is hard to read on a projector. */
export const MIN_CONTRAST = 3
/** Two boxes that share more than this part of the smaller one probably overlap by accident. */
export const OVERLAP_SHARE = 0.2
/** Rounding and anti-aliasing: a box this far past the edge still counts as on the slide. */
const EDGE_SLACK = 2

const area = (b: Layout): number => Math.max(0, b.w) * Math.max(0, b.h)
function intersection(a: Layout, b: Layout): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}
const inside = (inner: Layout, outer: Layout): boolean => inner.x >= outer.x - EDGE_SLACK && inner.y >= outer.y - EDGE_SLACK && inner.x + inner.w <= outer.x + outer.w + EDGE_SLACK && inner.y + inner.h <= outer.y + outer.h + EDGE_SLACK

/** What to call an object in a message: its name, or its kind. */
const what = (c: Component): string => (c.name ? `"${c.name}"` : c.type === 'shape' ? `the ${c.props.shape} shape` : c.type === 'latex' ? 'the equation' : `the ${c.type}`)

/** Text a box really shows: text boxes always, shapes only when they hold text. */
function textOf(c: Component): { content: RichText; fontSize: number; color: string } | null {
  if (c.type === 'text') return c.props.content.some((p) => p.runs.length > 0) ? c.props : null
  if (c.type === 'shape') return c.props.content.some((p) => p.runs.length > 0) ? c.props : null
  return null
}

/** The smallest font size used in some text: the box's size, or a run's own size. */
function smallestSize(t: { content: RichText; fontSize: number }): number {
  let min = Infinity
  for (const p of t.content) for (const r of p.runs) min = Math.min(min, typeof r.size === 'number' ? r.size : t.fontSize)
  return min === Infinity ? t.fontSize : min
}

// ---- colour ----

type Rgb = [number, number, number]

/** #rgb, #rrggbb, #rrggbbaa (alpha ignored), rgb()/rgba(). Anything else (names, transparent) is unknown. */
export function parseColor(css: string): Rgb | null {
  const s = css.trim().toLowerCase()
  let m = /^#([0-9a-f]{3})$/.exec(s)
  if (m) return [...m[1]!].map((h) => parseInt(h + h, 16)) as Rgb
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(s)
  if (m) {
    if (m[2] !== undefined && parseInt(m[2], 16) < 200) return null
    return [0, 2, 4].map((i) => parseInt(m![1]!.slice(i, i + 2), 16)) as Rgb
  }
  m = /^rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)(?:[ ,/]+([\d.]+%?))?\s*\)$/.exec(s)
  if (m) {
    if (m[4] !== undefined && parseFloat(m[4]) / (m[4].endsWith('%') ? 100 : 1) < 0.8) return null
    return [Number(m[1]), Number(m[2]), Number(m[3])]
  }
  return null
}

const channel = (v: number): number => {
  const c = v / 255
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}
const luminance = ([r, g, b]: Rgb): number => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
/** WCAG contrast ratio, 1 to 21. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/** The one colour of a background, or null when it is a picture or a gradient. */
function backgroundColor(bg: Background, theme: Theme): Rgb | null {
  if (bg.kind === 'theme') return theme.background.kind === 'theme' ? parseColor(theme.colors.background) : backgroundColor(theme.background, theme)
  if (bg.kind === 'color') return parseColor(resolveColor(bg.color, theme))
  return null
}

/** What is right behind a box: the topmost solid shape under it that covers it, or the slide. Null when unknown. */
function behind(slide: Slide, index: number, box: Layout, theme: Theme): Rgb | null {
  for (let i = index - 1; i >= 0; i--) {
    const c = slide.components[i]!
    if (c.type === 'shape' && c.props.opacity >= 0.95 && inside(box, visualBounds(c))) return parseColor(resolveColor(c.props.fill, theme))
    if ((c.type === 'image' || c.type === 'video') && intersection(box, visualBounds(c)) > 0) return null
  }
  return backgroundColor(slide.background, theme)
}

// ---- the check ----

/**
 * textBottom: where the words of each text end, measured on the drawn slide (a tall box may hold three lines);
 * without it, the bottom of the box counts.
 */
export function checkSlide(deck: Deck, slide: Slide, overflowIds: readonly string[] = [], textBottom: Readonly<Record<string, number>> = {}): Problem[] {
  const out: Problem[] = []
  const { width, height } = deck.canvas
  const canvas: Layout = { x: 0, y: 0, w: width, h: height }
  const comps = slide.components

  comps.forEach((c, i) => {
    const box = visualBounds(c)
    // Text that does not fit.
    if (overflowIds.includes(c.id)) out.push({ id: c.id, kind: 'overflow', message: `The text of ${what(c)} does not fit its box: make the box bigger, the text shorter or smaller, or set props.autofit to "shrink".` })
    // Off the slide.
    if (!inside(box, canvas)) {
      const shown = intersection(box, canvas) / Math.max(1, area(box))
      out.push({ id: c.id, kind: 'offCanvas', message: shown === 0 ? `${cap(what(c))} is entirely off the slide.` : `${cap(what(c))} sticks out of the slide (${Math.round((1 - shown) * 100)}% of it is outside the ${width}×${height} canvas).` })
    } else if (c.type !== 'line') {
      // Too near an edge. A box that spans the slide in that direction (a background, a band) is meant to.
      const sides: string[] = []
      const acrossX = box.x <= EDGE_SLACK && box.x + box.w >= width - EDGE_SLACK
      const acrossY = box.y <= EDGE_SLACK && box.y + box.h >= height - EDGE_SLACK
      if (!acrossX && box.x < MARGIN_PX) sides.push('left')
      if (!acrossX && box.x + box.w > width - MARGIN_PX) sides.push('right')
      if (!acrossY && box.y < MARGIN_PX) sides.push('top')
      if (!acrossY && box.y + box.h > height - MARGIN_PX) sides.push('bottom')
      if (sides.length > 0) out.push({ id: c.id, kind: 'margin', advice: true, message: `${cap(what(c))} is closer than ${MARGIN_PX} px to the ${sides.join(' and ')} edge${sides.length === 1 ? '' : 's'} of the slide.` })
    }
    // Small text.
    const t = textOf(c)
    if (t) {
      const size = smallestSize(t)
      if (size < MIN_TEXT_PX) out.push({ id: c.id, kind: 'smallText', message: `${cap(what(c))} uses ${size} px text; ${MIN_TEXT_PX} px is the smallest that reads well in a room.` })
    } else if (c.type === 'latex' && c.props.fontSize < MIN_TEXT_PX) out.push({ id: c.id, kind: 'smallText', message: `The equation is ${c.props.fontSize} px; ${MIN_TEXT_PX} px is the smallest that reads well in a room.` })
    // Contrast against what is behind the text.
    const colorOf = t ? t.color : c.type === 'latex' ? c.props.color : null
    if (colorOf !== null) {
      const fg = parseColor(resolveColor(colorOf, deck.theme))
      const bg = c.type === 'shape' ? parseColor(resolveColor(c.props.fill, deck.theme)) : behind(slide, i, box, deck.theme)
      if (fg && bg) {
        const ratio = contrastRatio(fg, bg)
        if (ratio < MIN_CONTRAST) out.push({ id: c.id, kind: 'contrast', message: `The text of ${what(c)} has a contrast of ${ratio.toFixed(1)}:1 against what is behind it; use at least ${MIN_CONTRAST}:1, for example theme:text or theme:heading.` })
      }
    }
  })

  // Overlaps. Lines are left out (arrows touch what they point at), and so is a box lying wholly inside
  // another (text on a card): those are almost always meant. Groups count as one object.
  for (let i = 0; i < comps.length; i++) {
    for (let j = i + 1; j < comps.length; j++) {
      const a = comps[i]!
      const b = comps[j]!
      if (a.type === 'line' || b.type === 'line') continue
      const ba = visualBounds(a)
      const bb = visualBounds(b)
      const shared = intersection(ba, bb)
      if (shared === 0 || inside(ba, bb) || inside(bb, ba)) continue
      if (shared / Math.min(area(ba), area(bb)) > OVERLAP_SHARE)
        out.push({ id: b.id, kind: 'overlap', message: `${cap(what(b))} overlaps ${what(a)} (${a.id}) by ${Math.round((shared / Math.min(area(ba), area(bb))) * 100)}%. Move one, or group them if it is meant.` })
    }
  }
  // Everything in the top part of the slide, the rest empty: usually text that should be spread out.
  // Only slides with more than a title, and only where something is there to spread.
  const content = comps.filter((c) => c.type !== 'line' && !(c.type === 'text' && c.role === 'title'))
  if (content.length > 0) {
    const bottom = Math.max(...comps.filter((c) => c.type !== 'line').map((c) => (c.type === 'text' && textBottom[c.id] !== undefined ? textBottom[c.id]! : visualBounds(c).y + visualBounds(c).h)))
    if (bottom <= height * TOP_SHARE)
      out.push({ id: content[0]!.id, kind: 'topHeavy', advice: true, message: `Everything on the slide sits in its top ${Math.round(TOP_SHARE * 100)}% and the rest is empty: spread the content out (larger text, spaceAfter between bullets, or a picture below).` })
  }
  // Two animations on one property of an object in one click or trigger (spec A4 rule M1, cleanup C3.2): today the
  // second covers the first and runs from where the click starts.
  for (const k of motionClashes(slide, deck)) {
    const c = findObject(slide.components, k.target)
    const props = [...new Set(k.properties.map((p) => PLAIN_PROPERTY[p] ?? p))]
    const list = props.length === 1 ? props[0]! : `${props.slice(0, -1).join(', ')} and ${props[props.length - 1]!}`
    out.push({ id: k.target, kind: 'motionClash', message: `On ${k.where}, two animations (${k.items[0]} and ${k.items[1]}) change the ${list} of ${c ? what(c) : k.target}; only the second plays, from where the ${k.where.startsWith('click') ? 'click' : 'trigger'} starts. To change it in several stretches, use one change clip with keys; otherwise keep one.` })
  }
  // A module's animations that no longer match its settings (spec A4 2.3). Commands write them again; this only
  // shows up in a file changed by something else.
  for (const use of useMismatches(slide, deck)) {
    const def = moduleDef(use.module, deck)
    out.push({ id: use.id, kind: 'useMismatch', message: def ? `The animations of ${def.name} (${use.id}) differ from its settings. Changing any of its settings writes them again; modules.unlink keeps them as they are, as plain animations.` : `${use.id} uses a module "${use.module}" that this presentation does not have.` })
  }
  return out
}

/** A CSS property the way a person says it. */
const PLAIN_PROPERTY: Record<string, string> = { left: 'position', top: 'position', translate: 'position', width: 'size', height: 'size', scale: 'scale', rotate: 'rotation', opacity: 'opacity', filter: 'opacity', fill: 'fill colour', color: 'text colour' }

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** For the answer: one line per problem, or a short all-clear. */
export function describeProblems(slideId: string, found: Problem[]): string {
  const problems = found.filter((p) => !p.advice)
  const advice = found.filter((p) => p.advice)
  const head = problems.length === 0 ? `Slide ${slideId}: no problems found.` : `Slide ${slideId}: ${problems.length} problem${problems.length === 1 ? '' : 's'}.`
  return [
    head,
    ...problems.map((p) => `- ${p.id} [${p.kind}]: ${p.message}`),
    ...(advice.length > 0 ? ['Advice (not problems):', ...advice.map((p) => `- ${p.id} [${p.kind}]: ${p.message}`)] : [])
  ].join('\n')
}

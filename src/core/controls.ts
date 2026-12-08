import { z } from 'zod'
import type { Deck } from './schema'

/**
 * Spec C: the footer printed on every slide, the sections of a presentation, and the look of the
 * controls drawn over the window during a slide show. What the controls do (keys, clicker, steps)
 * lives in present.ts and never depends on any of this.
 */

/** Said to a person or to Claude when a footer is too long (audit F1): a plain sentence, no command words. */
const FOOTER_TOO_LONG = 'A footer holds at most 200 letters. Nothing was changed.'

/** Text at the bottom left of every slide and the slide number at the bottom right. Part of the slide: it prints. */

export const Footer = z.object({
  text: z.string().max(200, FOOTER_TOO_LONG).default(''),
  number: z.boolean().default(true),
  /** A CSS colour or a theme reference such as "theme:muted". */
  color: z.string().default('theme:muted')
})
export type Footer = z.infer<typeof Footer>

export const CONTROL_STYLES = ['minimal', 'bar', 'line', 'none', 'custom'] as const
export type ControlStyle = (typeof CONTROL_STYLES)[number]

/** A skin written by hand (or by import): HTML and CSS, never script. It is cleaned before it is shown. */
export const CustomSkin = z.object({
  html: z.string().max(100_000),
  css: z.string().max(200_000)
})
export type CustomSkin = z.infer<typeof CustomSkin>

/** How the slide show controls look. Drawn over the window, never on the slide, never printed. */
export const Controls = z.object({
  style: z.enum(CONTROL_STYLES).default('minimal'),
  /** move = appear when the mouse moves and hide after 2 s still; always = stay. */
  show: z.enum(['move', 'always']).default('move'),
  position: z.enum(['bottom', 'top']).default('bottom'),
  /** sections needs at least 2 sections, else it acts as slides. */
  progress: z.enum(['none', 'slides', 'sections']).default('none'),
  /** "7 / 31" */
  count: z.boolean().default(true),
  sectionName: z.boolean().default(false),
  /** Buttons of the exported player. The app's own slide show window has neither. */
  buttons: z.object({ notes: z.boolean().default(true), fullscreen: z.boolean().default(true) }).prefault({}),
  /** The accent: a theme reference or a CSS colour. */
  color: z.string().default('theme:accent1'),
  /** Only for style 'custom'. */
  custom: CustomSkin.nullable().default(null)
})
export type Controls = z.infer<typeof Controls>
export const DEFAULT_CONTROLS: Controls = Controls.parse({})
export const DEFAULT_FOOTER: Footer = Footer.parse({})
export const FooterPatch = z.object({ text: z.string().max(200, FOOTER_TOO_LONG).optional(), number: z.boolean().optional(), color: z.string().min(1).optional() })

/** What the controls panel and commands accept: any part of the controls, merged into what is there. */
export const ControlsPatch = z.object({
  style: z.enum(CONTROL_STYLES).optional(),
  show: z.enum(['move', 'always']).optional(),
  position: z.enum(['bottom', 'top']).optional(),
  progress: z.enum(['none', 'slides', 'sections']).optional(),
  count: z.boolean().optional(),
  sectionName: z.boolean().optional(),
  buttons: z.object({ notes: z.boolean().optional(), fullscreen: z.boolean().optional() }).optional(),
  color: z.string().min(1).optional(),
  custom: CustomSkin.nullable().optional()
})
export type ControlsPatch = z.infer<typeof ControlsPatch>

export function mergeControls(c: Controls, p: ControlsPatch): Controls {
  const out: Controls = { ...c, buttons: { ...c.buttons, ...stripUndefined(p.buttons ?? {}) } }
  for (const k of ['style', 'show', 'position', 'progress', 'count', 'sectionName', 'color', 'custom'] as const) {
    if (p[k] !== undefined) (out as Record<string, unknown>)[k] = p[k]
  }
  return out
}

const stripUndefined = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>

// ---- sections -------------------------------------------------------------

/** A run of slides that starts at a slide with a section marker. */
export interface Section {
  name: string
  /** Index of its first slide. */
  start: number
  /** How many slides it has. */
  count: number
}

/** The sections of a deck, in order. Slides before the first marker are in no section. */
export function sectionsOf(deck: Pick<Deck, 'slides'>): Section[] {
  const out: Section[] = []
  deck.slides.forEach((s, i) => {
    if (s.section !== undefined) out.push({ name: s.section, start: i, count: 0 })
    const last = out.at(-1)
    if (last) last.count++
  })
  return out
}

/** The section a slide belongs to, or null for slides before the first marker. */
export function sectionAt(deck: Pick<Deck, 'slides'>, slide: number): Section | null {
  return sectionsOf(deck).filter((s) => s.start <= slide).at(-1) ?? null
}

/** What a section is called where a name is needed. */
export const sectionLabel = (name: string): string => (name.trim() === '' ? 'Untitled section' : name)

/** What the progress actually shows: Line always shows some, and sections need at least two of them. */
export function effectiveProgress(controls: Pick<Controls, 'style' | 'progress'>, deck: Pick<Deck, 'slides'>): 'none' | 'slides' | 'sections' {
  let p = controls.progress
  if (controls.style === 'line' && p === 'none') p = 'slides'
  if (p === 'sections' && sectionsOf(deck).length < 2) p = 'slides'
  return p
}

export interface Segment {
  name: string
  /** The slide a click on the segment goes to. */
  start: number
  count: number
  /** 0 to 1: the share of its slides reached so far (the current slide counts as reached). */
  fill: number
}

/** How far along the show is: one share for the whole deck, and one segment per section. */
export function progressOf(deck: Pick<Deck, 'slides'>, slide: number): { fraction: number; segments: Segment[] } {
  const n = deck.slides.length
  const fraction = n === 0 ? 0 : Math.min(1, Math.max(0, (slide + 1) / n))
  const sections = sectionsOf(deck)
  // Slides before the first marker count as part of the first segment.
  if (sections.length > 0 && sections[0]!.start > 0) {
    const first = sections[0]!
    sections[0] = { ...first, count: first.count + first.start, start: 0 }
  }
  const segments = sections.map((s) => ({ name: s.name, start: s.start, count: s.count, fill: s.count === 0 ? 0 : Math.min(1, Math.max(0, (slide - s.start + 1) / s.count)) }))
  return { fraction, segments }
}
